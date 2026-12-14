// CHỈ ĐỌC — đối chiếu Hồ Mủ nước ↔ Sản lượng ↔ Điều xe (Sản lượng là gốc, 2026-12-14).
// node --env-file=.env.local scripts/check-latex-production-sync.mjs --from=2026-12-01 --to=2026-12-31 [--factory=phuochoa_kt]
// Liệt kê:
//  [1] Chuyến có Sản lượng gốc mà Σ KL các hồ ≠ Sản lượng (lệch > 0,5 kg)
//  [2] Chuyến Mủ nước còn trong Điều xe nhưng Sản lượng Mủ nước = 0 / chưa có (vd ngày 16 bị hồ ghi 0)
//  [3] Dòng Sản lượng do hồ ghi (mn_tu_ho = true) — chưa có file / nhập tay
// Không sửa dữ liệu. Sửa: tải lại file Sản lượng của ngày đó (file thắng, tự cập nhật sang hồ) hoặc sửa KL ở hồ.
import { createClient } from "@supabase/supabase-js"

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || "").split("=")[1] || d
const factoryCode = arg("factory", "phuochoa_kt")
const from = arg("from", "")
const to = arg("to", "")
if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
  console.error("Cần --from=YYYY-MM-DD --to=YYYY-MM-DD")
  process.exit(1)
}
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const { data: fac, error: fErr } = await sb.from("factories").select("id").eq("code", factoryCode).single()
if (fErr || !fac) throw new Error("Không thấy nhà máy " + factoryCode)

async function fetchAll(table, select, apply) {
  const out = []
  for (let off = 0; ; off += 1000) {
    let q = sb.from(table).select(select).eq("factory_id", fac.id)
    q = apply(q).order("id").range(off, off + 999)
    const { data, error } = await q
    if (error) throw error
    out.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return out
}
const isoOf = (s) => {
  if (!s) return null
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s)
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null
}
const xeOf = (s) => String(s || "").trim().toUpperCase().replace(/^0+(\d)/, "$1")
const keyOf = (ngay, xe, chuyen) => `${ngay}|${xeOf(xe)}|${Number(chuyen) || 1}`
const r2 = (n) => Math.round(n * 100) / 100

// Điều xe: chuyến Mủ nước trong kỳ
const entries = await fetchAll("dispatch_entries", "id,ngay,day_chuyen,rows", (q) => q)
const trips = new Map() // ref → { key, ngay, xe, chuyen }
for (const e of entries) {
  const ngay = isoOf(e.ngay)
  if (!ngay || ngay < from || ngay > to) continue
  for (const r of Array.isArray(e.rows) ? e.rows : []) {
    const dc = r.day_chuyen || e.day_chuyen || ""
    if (dc ? dc !== "Mủ nước" : !(Number(r.kl_mn || 0) > 0)) continue
    const rowId = r.row_id || r.uid
    if (!rowId || !r.so_xe) continue
    trips.set(`${e.id}::${rowId}`, { key: keyOf(ngay, r.so_xe, r.chuyen), ngay, xe: r.so_xe, chuyen: Number(r.chuyen) || 1 })
  }
}

// Sản lượng
const prod = await fetchAll("production_records", "*", (q) => q.gte("ngay", from).lte("ngay", to))
const hasFlag = prod.length === 0 || "mn_tu_ho" in prod[0]
const prodByKey = new Map()
const tuHoRows = []
for (const p of prod) {
  const k = keyOf(String(p.ngay).slice(0, 10), p.so_xe, p.chuyen)
  const g = prodByKey.get(k) || { tuoi: 0, goc: false }
  const tuoi = Number(p.mn_tuoi || 0)
  const fromTank = hasFlag ? !!p.mn_tu_ho : (p.nguoi_upload || "") === "Hồ hỗn hợp"
  g.tuoi += tuoi
  if (tuoi > 0 && !fromTank) g.goc = true
  prodByKey.set(k, g)
  if (fromTank && tuoi > 0) tuHoRows.push(p)
}

// Hồ
const trucks = await fetchAll("latex_tank_trucks", "trip_ref,tank_id,khoi_luong_kg,ngay,so_xe,chuyen", (q) => q.gte("ngay", from).lte("ngay", to))
const tankIds = [...new Set(trucks.map((t) => t.tank_id))]
const tankName = new Map()
for (let i = 0; i < tankIds.length; i += 200) {
  const { data, error } = await sb.from("latex_tanks").select("id,ma_ho").in("id", tankIds.slice(i, i + 200))
  if (error) throw error
  for (const t of data || []) tankName.set(t.id, t.ma_ho)
}
const tankByRef = new Map()
for (const t of trucks) {
  const g = tankByRef.get(t.trip_ref) || { kg: 0, hos: [], ngay: t.ngay, xe: t.so_xe, chuyen: t.chuyen }
  g.kg += Number(t.khoi_luong_kg || 0)
  g.hos.push(tankName.get(t.tank_id) || "?")
  tankByRef.set(t.trip_ref, g)
}

console.log(`Kỳ ${from} → ${to} · ${trips.size} chuyến Mủ nước (Điều xe) · ${prod.length} dòng Sản lượng · ${trucks.length} dòng xe trong hồ${hasFlag ? "" : " · (chưa có cột mn_tu_ho — suy theo nguoi_upload)"}`)

console.log("\n[1] Chuyến có Sản lượng gốc, Σ hồ ≠ Sản lượng:")
let n1 = 0
for (const [ref, g] of tankByRef) {
  const t = trips.get(ref)
  const k = t ? t.key : keyOf(String(g.ngay || "").slice(0, 10), g.xe, g.chuyen)
  const p = prodByKey.get(k)
  if (!p || !p.goc || Math.abs(g.kg - p.tuoi) <= 0.5) continue
  n1++
  console.log(`  ${k.replace(/\|/g, " · ")}: Σ hồ ${g.hos.join(" + ")} ${r2(g.kg)} kg ≠ Sản lượng ${r2(p.tuoi)} kg`)
}
if (!n1) console.log("  (không có)")

console.log("\n[2] Chuyến Mủ nước trong Điều xe nhưng Sản lượng Mủ nước = 0 / chưa có:")
let n2 = 0
for (const [ref, t] of trips) {
  const p = prodByKey.get(t.key)
  if (p && p.tuoi > 0) continue
  n2++
  const ho = tankByRef.get(ref)
  console.log(`  ${t.ngay} · xe ${t.xe} c${t.chuyen}${ho ? ` · đang ở hồ ${ho.hos.join(", ")} (${r2(ho.kg)} kg)` : " · chưa vào hồ"}${p ? " · có dòng Sản lượng (Mủ nước 0)" : " · chưa có dòng Sản lượng"}`)
}
if (!n2) console.log("  (không có)")

console.log(`\n[3] Dòng Sản lượng do hồ ghi (mn_tu_ho) — ${tuHoRows.length} dòng:`)
for (const p of tuHoRows.slice(0, 50)) console.log(`  ${p.ngay} · đội ${p.doi} · xe ${p.so_xe} c${p.chuyen}: ${p.mn_tuoi} kg, DRC ${p.mn_drc}`)
if (tuHoRows.length > 50) console.log(`  … và ${tuHoRows.length - 50} dòng nữa`)

console.log(`\nTóm tắt: [1] ${n1} · [2] ${n2} · [3] ${tuHoRows.length}`)
