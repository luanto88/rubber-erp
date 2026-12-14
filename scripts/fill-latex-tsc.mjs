// Điền TSC (g) còn trống cho xe mủ + hồ Mủ nước từ DRC đã nhập thẳng (dữ liệu trước 20261272).
// TSC = DRC ÷ 100 × 10 ÷ hệ số (latex_tsc_factor theo ngày đánh đông + nhóm nguồn hồ), làm tròn 2 số lẻ;
// DRC tính lại = TSC ÷ 10 × 100 × hệ số (làm tròn 2) — khớp latex_tank_save. Tính lại ngans.tong_kho của hồ có xe đổi.
// Mặc định CHỈ XEM; `--apply` mới ghi (sao lưu trước vào ../rubber-erp-backups/).
//   node --env-file=.env.local scripts/fill-latex-tsc.mjs [--apply]
import { createClient } from "@supabase/supabase-js"
import fs from "node:fs"
import path from "node:path"

const APPLY = process.argv.includes("--apply")
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})
const r2 = (n) => Math.round(n * 100) / 100
const group = (note) => {
  const s = String(note || "").trim().toUpperCase()
  return s.startsWith("TM") ? "tm" : s.startsWith("GC") ? "gc" : "nt"
}

async function fetchAll(table, cols) {
  let all = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select(cols).order("id").range(from, from + 999)
    if (error) throw error
    all = all.concat(data || [])
    if (!data || data.length < 1000) break
  }
  return all
}

const tanks = await fetchAll("latex_tanks", "id, factory_id, ngan_id, ma_ho, ngay_danh_dong, nguon_goc, tsc_ho_g, drc_ho_pct")
const trucks = await fetchAll("latex_tank_trucks", "id, tank_id, so_xe, chuyen, khoi_luong_kg, tsc_nm_g, drc_nha_may_pct")
const tankById = new Map(tanks.map((t) => [t.id, t]))
const factorCache = new Map()
async function factor(t, kind) {
  const g = group(t.nguon_goc)
  const k = `${t.factory_id}|${t.ngay_danh_dong}|${g}|${kind}`
  if (!factorCache.has(k)) {
    const { data, error } = await sb.rpc("latex_tsc_factor", { p_factory: t.factory_id, p_ngay: t.ngay_danh_dong, p_group: g, p_kind: kind })
    if (error) throw error
    factorCache.set(k, Number(data))
  }
  return factorCache.get(k)
}

const tankUpd = []
for (const t of tanks) {
  if (t.tsc_ho_g != null || t.drc_ho_pct == null) continue
  const he = await factor(t, "ho")
  const tsc = r2(Number(t.drc_ho_pct) / 100 * 10 / he)
  tankUpd.push({ t, tsc, drc: r2(tsc / 10 * 100 * he), he })
}
const truckUpd = []
for (const x of trucks) {
  if (x.tsc_nm_g != null || x.drc_nha_may_pct == null) continue
  const t = tankById.get(x.tank_id)
  if (!t) continue
  const he = await factor(t, "xe")
  const tsc = r2(Number(x.drc_nha_may_pct) / 100 * 10 / he)
  truckUpd.push({ x, t, tsc, drc: r2(tsc / 10 * 100 * he), he })
}

console.log(`Hồ cần điền TSC: ${tankUpd.length}`)
for (const u of tankUpd) console.log(`  ${u.t.ngay_danh_dong} ${u.t.ma_ho}: DRC ${u.t.drc_ho_pct} ⇒ TSC ${u.tsc} g ⇒ DRC ${u.drc} (hệ số ${u.he})`)
console.log(`Xe cần điền TSC: ${truckUpd.length}`)
for (const u of truckUpd) console.log(`  ${u.t.ngay_danh_dong} ${u.t.ma_ho} xe ${u.x.so_xe} c${u.x.chuyen}: DRC ${u.x.drc_nha_may_pct} ⇒ TSC ${u.tsc} g ⇒ DRC ${u.drc} (hệ số ${u.he})`)

// QK NM mới của hồ có xe đổi
const touched = new Set(truckUpd.map((u) => u.x.tank_id))
const newDrc = new Map(truckUpd.map((u) => [u.x.id, u.drc]))
const nganUpd = []
for (const id of touched) {
  const t = tankById.get(id)
  const list = trucks.filter((x) => x.tank_id === id)
  const tongKho = r2(list.reduce((s, x) => s + r2(Number(x.khoi_luong_kg) * Number(newDrc.get(x.id) ?? x.drc_nha_may_pct ?? 0) / 100), 0))
  nganUpd.push({ t, tongKho })
}
const { data: ngans, error: ne } = await sb.from("ngans").select("id, tong_kho").in("id", nganUpd.map((u) => u.t.ngan_id).concat(["00000000-0000-0000-0000-000000000000"]))
if (ne) throw ne
for (const u of nganUpd) {
  const old = ngans.find((n) => n.id === u.t.ngan_id)?.tong_kho
  console.log(`  QK NM ${u.t.ngay_danh_dong} ${u.t.ma_ho}: ${old} ⇒ ${u.tongKho} kg`)
}

if (!APPLY) { console.log("\nCHỈ XEM — thêm --apply để ghi."); process.exit(0) }

const dir = path.resolve(process.cwd(), "..", "rubber-erp-backups")
fs.mkdirSync(dir, { recursive: true })
const bk = path.join(dir, `fill-latex-tsc-${new Date().toISOString().replace(/[:.]/g, "-")}.json`)
fs.writeFileSync(bk, JSON.stringify({ tanks: tankUpd.map((u) => u.t), trucks: truckUpd.map((u) => u.x), ngans }, null, 2))
console.log(`\nĐã sao lưu: ${bk}`)

for (const u of tankUpd) {
  const { error } = await sb.from("latex_tanks").update({ tsc_ho_g: u.tsc, drc_ho_pct: u.drc }).eq("id", u.t.id).is("tsc_ho_g", null)
  if (error) throw error
}
for (const u of truckUpd) {
  const { error } = await sb.from("latex_tank_trucks").update({ tsc_nm_g: u.tsc, drc_nha_may_pct: u.drc }).eq("id", u.x.id).is("tsc_nm_g", null)
  if (error) throw error
}
for (const u of nganUpd) {
  const { error } = await sb.from("ngans").update({ tong_kho: u.tongKho }).eq("id", u.t.ngan_id)
  if (error) throw error
}
console.log(`Đã ghi: ${tankUpd.length} hồ, ${truckUpd.length} xe, ${nganUpd.length} ngăn.`)
