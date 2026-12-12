// Dọn dữ liệu "lẫn dây chuyền" giữa phiếu Điều xe Mủ tạp và Mủ nước (2026-12-12).
//
// Nguyên nhân: trước bản sửa, ghi ngược Sản lượng → Điều xe không phân biệt dây chuyền ⇒ KL Mủ nước (kl_mn) bị ghi
// vào dòng phiếu MỦ TẠP cùng xe/chuyến; màn chọn xe của hồ coi các dòng đó là chuyến Mủ nước ⇒ hồ chọn nhầm phiếu
// (NH3 = 0) và có xe bị chọn 2 lần.
//
// Việc làm:
//   (a) Xe hồ trỏ dòng phiếu Mủ tạp mà cùng ngày có dòng phiếu Mủ nước cùng xe + chuyến:
//       - dòng Mủ nước đó đã có trong CÙNG hồ ⇒ XOÁ xe trùng (dòng Mủ tạp);
//       - chưa có ⇒ ĐỔI trip_ref sang dòng phiếu Mủ nước.
//       Tính lại ngans.tong_tuoi / tong_kho / trips của hồ (đúng công thức latex_tank_save).
//   (b) Xoá kl_mn / kl_mnk / drc_mn trên dòng phiếu Mủ tạp khi cùng ngày có dòng phiếu Mủ nước cùng xe + chuyến.
//   (c) Liệt kê xe hồ trỏ dòng phiếu Mủ tạp KHÔNG có dòng Mủ nước tương ứng — KHÔNG tự sửa (người dùng quyết).
//
// Chạy:  node --env-file=.env.local scripts/repair-latex-dispatch-line-mix.mjs [--factory=phuochoa_kt] [--apply]
// Sau --apply: mở từng hồ bị sửa ở Kho nguyên liệu → Mủ nước, bấm ↻ "Đồng bộ lại Sản lượng".
import { createClient } from "@supabase/supabase-js"
import fs from "node:fs"
import path from "node:path"

const APPLY = process.argv.includes("--apply")
const FACTORY_CODE = (process.argv.find((a) => a.startsWith("--factory=")) || "--factory=phuochoa_kt").split("=")[1]
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })

async function fetchAll(build) {
  const out = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999)
    if (error) throw error
    out.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return out
}

function isoDate(v) {
  const s = String(v || "").trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : ""
}
function baseXe(raw) {
  const s = String(raw || "").trim().toUpperCase().replace(/^0+(\d)/, "$1")
  const m = s.match(/^(\d+[A-Z]+)(\d+)?$/)
  return m ? m[1] : s
}
const keyOf = (ngay, xe, chuyen) => `${ngay}|${baseXe(xe)}|${Number(chuyen) || 1}`
const lineOf = (entry, row) => {
  const dc = String(row.day_chuyen || entry.day_chuyen || "").trim()
  return dc === "Mủ nước" ? "nuoc" : dc ? "tap" : ""
}

const { data: factory, error: fErr } = await sb.from("factories").select("id,code").eq("code", FACTORY_CODE).single()
if (fErr) throw fErr
const fid = factory.id

const tanks = await fetchAll(() => sb.from("latex_tanks").select("id,ngan_id,ma_ho").eq("factory_id", fid).order("id"))
const tankById = new Map(tanks.map((t) => [t.id, t]))
const trucks = await fetchAll(() => sb.from("latex_tank_trucks").select("*").eq("factory_id", fid).order("id"))
const dates = new Set(trucks.map((t) => String(t.ngay || "").slice(0, 10)).filter(Boolean))

const entries = await fetchAll(() => sb.from("dispatch_entries").select("id,ngay,day_chuyen,rows").eq("factory_id", fid).order("id"))
const dayEntries = entries.filter((e) => (e.rows || []).some((r) => dates.has(isoDate(r._date || e.ngay))))

// Dòng điều xe theo ref + chỉ mục dòng Mủ nước theo khoá chuyến
const rowByRef = new Map()
const nuocRefByKey = new Map()
const nuocKeys = new Set()
for (const e of dayEntries) {
  for (const r of e.rows || []) {
    const ngay = isoDate(r._date || e.ngay)
    const ref = `${e.id}::${r.row_id || r.uid || ""}`
    const line = lineOf(e, r)
    rowByRef.set(ref, { entry: e, row: r, ngay, line })
    if (line === "nuoc") {
      const k = keyOf(ngay, r.so_xe, r.chuyen)
      nuocKeys.add(k)
      if (!nuocRefByKey.has(k)) nuocRefByKey.set(k, ref)
    }
  }
}

const toDelete = []
const toRelink = []
const orphans = []
const refsInTank = new Map()
for (const t of trucks) {
  const set = refsInTank.get(t.tank_id) || new Set()
  set.add(t.trip_ref)
  refsInTank.set(t.tank_id, set)
}
for (const t of trucks) {
  const info = rowByRef.get(t.trip_ref)
  if (!info || info.line !== "tap") continue
  const k = keyOf(String(t.ngay || info.ngay).slice(0, 10), t.so_xe, t.chuyen)
  const nuocRef = nuocRefByKey.get(k)
  const ma = tankById.get(t.tank_id)?.ma_ho || t.tank_id
  if (!nuocRef) { orphans.push({ ma, t }); continue }
  if (refsInTank.get(t.tank_id)?.has(nuocRef)) toDelete.push({ ma, t, nuocRef })
  else toRelink.push({ ma, t, nuocRef })
}

const entryPatches = []
for (const e of dayEntries) {
  let changed = 0
  const nextRows = (e.rows || []).map((r) => {
    const ngay = isoDate(r._date || e.ngay)
    if (!dates.has(ngay) || lineOf(e, r) !== "tap") return r
    if (!nuocKeys.has(keyOf(ngay, r.so_xe, r.chuyen))) return r
    if (!(Number(String(r.kl_mn || "").replace(",", ".")) > 0) && !String(r.kl_mnk || "").trim()) return r
    changed++
    return { ...r, kl_mn: "", kl_mnk: "", drc_mn: "" }
  })
  if (changed) entryPatches.push({ e, nextRows, changed })
}

console.log(`Nhà máy ${FACTORY_CODE} — ${APPLY ? "GHI THẬT" : "CHỈ XEM"}`)
console.log(`\n(a1) Xoá xe trùng trong hồ: ${toDelete.length}`)
for (const x of toDelete) console.log(`   ${x.ma}: ${x.t.so_xe} c${x.t.chuyen} ${x.t.ngay} ${x.t.khoi_luong_kg} kg (dòng Mủ tạp, hồ đã có dòng Mủ nước)`)
console.log(`\n(a2) Đổi sang dòng phiếu Mủ nước: ${toRelink.length}`)
for (const x of toRelink) console.log(`   ${x.ma}: ${x.t.so_xe} c${x.t.chuyen} ${x.t.ngay} → ${x.nuocRef}`)
console.log(`\n(b) Xoá KL Mủ nước trên dòng phiếu Mủ tạp: ${entryPatches.reduce((s, p) => s + p.changed, 0)} dòng / ${entryPatches.length} phiếu`)
for (const p of entryPatches) console.log(`   phiếu ${p.e.id} (${p.e.ngay}): ${p.changed} dòng`)
console.log(`\n(c) Cần anh quyết — xe hồ lấy từ phiếu Mủ tạp, không có trong phiếu Mủ nước: ${orphans.length}`)
for (const x of orphans) console.log(`   ${x.ma}: ${x.t.so_xe} c${x.t.chuyen} ${x.t.ngay} ${x.t.khoi_luong_kg} kg`)

const touchedTanks = new Set([...toDelete, ...toRelink].map((x) => x.t.tank_id))
if (!APPLY) {
  console.log(`\nHồ sẽ tính lại: ${[...touchedTanks].map((id) => tankById.get(id)?.ma_ho || id).join(", ") || "—"}`)
  console.log("Chạy lại với --apply để ghi.")
  process.exit(0)
}

const backupDir = path.resolve("..", "rubber-erp-backups")
fs.mkdirSync(backupDir, { recursive: true })
const backupFile = path.join(backupDir, `latex-line-mix-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`)
fs.writeFileSync(backupFile, JSON.stringify({
  trucks: trucks.filter((t) => touchedTanks.has(t.tank_id)),
  ngans: (await sb.from("ngans").select("id,tong_tuoi,tong_kho,trips").in("id", [...touchedTanks].map((id) => tankById.get(id).ngan_id))).data,
  entries: entryPatches.map((p) => ({ id: p.e.id, rows: p.e.rows })),
}, null, 2))
console.log(`\nĐã sao lưu: ${backupFile}`)

for (const x of toDelete) {
  const { error } = await sb.from("latex_tank_trucks").delete().eq("id", x.t.id)
  if (error) throw error
}
for (const x of toRelink) {
  const { error } = await sb.from("latex_tank_trucks").update({ trip_ref: x.nuocRef }).eq("id", x.t.id)
  if (error) throw error
}
for (const p of entryPatches) {
  const { error } = await sb.from("dispatch_entries").update({ rows: p.nextRows }).eq("id", p.e.id)
  if (error) throw error
}
for (const tankId of touchedTanks) {
  const { data: rows, error } = await sb.from("latex_tank_trucks").select("trip_ref,khoi_luong_kg,quy_kho_nm_kg,sort_order").eq("tank_id", tankId).order("sort_order")
  if (error) throw error
  const tongTuoi = Math.round(rows.reduce((s, r) => s + Number(r.khoi_luong_kg || 0), 0) * 100) / 100
  const tongKho = Math.round(rows.reduce((s, r) => s + Number(r.quy_kho_nm_kg || 0), 0) * 100) / 100
  const t = tankById.get(tankId)
  const { error: uErr } = await sb.from("ngans").update({ tong_tuoi: tongTuoi, tong_kho: tongKho, trips: rows.map((r) => r.trip_ref) }).eq("id", t.ngan_id)
  if (uErr) throw uErr
  console.log(`   ${t.ma_ho}: ${rows.length} xe · tươi ${tongTuoi} kg · QK NM ${tongKho} kg`)
}
console.log("\nXong. Mở hồ ở Kho nguyên liệu → Mủ nước, bấm ↻ 'Đồng bộ lại Sản lượng' cho các hồ trên.")
