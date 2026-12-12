// Sửa dữ liệu 1 lần ngày 10/12/2026 (người dùng yêu cầu 2026-12-12): phiếu Điều xe Mủ nước 10/12 chỉ giữ 12 xe theo bảng
// Sản lượng người dùng cung cấp, NH3 cấp mỗi xe 30 lít 5%, đưa cả 12 xe vào hồ H11 · 10/12.
//   1. Phiếu Mủ nước: giữ dòng 22A, 7A, 13A, 9A; thêm 18A, 15A, 12A, 1A, 4A, 6A, 17A, 3A (chép điểm GN / tài xế / lộ trình từ
//      phiếu Mủ tạp cùng ngày); xoá 12 xe còn lại; KL Mủ nước theo bảng; NH3 30 / 5%.
//   2. Phiếu Mủ tạp cùng ngày: xoá trắng KL Mủ nước của 12 dòng (KHÔNG xoá phiếu — người dùng tự xoá nếu tạo nhầm).
//   3. Sản lượng: thêm 18A, 6A, 7A (thiếu); gắn dispatch_entry_id sang phiếu Mủ nước.
//   4. Hồ H11 · 10/12: đổi 6 xe trỏ phiếu Mủ tạp sang dòng phiếu Mủ nước; thêm 18A, 6A, 7A (DRC NM để trống — nhập ở form);
//      NH3 dùng = 15 (quy 10%) mỗi xe; tính lại tong_tuoi / tong_kho / trips.
// Chạy: node --env-file=.env.local scripts/fix-latex-day-2026-12-10.mjs [--apply]
import { createClient } from "@supabase/supabase-js"
import fs from "node:fs"
import path from "node:path"

const APPLY = process.argv.includes("--apply")
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const NGAY = "2026-12-10"
const MN_ENTRY = "eda9089e-25f6-4cb1-8efb-9724ab59348c"
const TAP_ENTRY = "a7a90e0f-1b72-480e-89bf-b71bfc30fed8"
const TANK_ID = "8fb9c9f1-1364-44cb-bf8b-f4c056586283"
const TANK_NGAN = "12a1f2eb-3758-430a-9c4e-e74ce4134207"
// Bảng Sản lượng người dùng cung cấp: [xe, đội, tươi, DRC, khô]
const TABLE = [
  ["18A", 1, 3250, 32.75, 1064], ["15A", 2, 3655, 30.26, 1106], ["12A", 3, 2250, 26.63, 599], ["1A", 4, 3215, 30.08, 967],
  ["13A", 5, 4025, 30.61, 1232.05], ["4A", 6, 5120, 28.65, 1466.88], ["6A", 7, 3255, 29.19, 950.135], ["7A", 8, 3310, 31.15, 1031.07],
  ["9A", 9, 2560, 28.03, 717.568], ["17A", 10, 4510, 29.63, 1336.31], ["22A", 11, 2840, 32.48, 922.432], ["3A", 12, 2685, 33.82, 908.067],
]
const NH3_CAP = "30", NH3_C = "5", NH3_10 = 15
const TAP_FIELDS = ["kl_ct", "drc_c", "kl_ck", "kl_dct", "drc_dc", "kl_dck", "kl_dkt", "drc_dk", "kl_dkk", "kl_dt", "drc_d", "kl_dk"]

const one = async (q) => { const { data, error } = await q; if (error) throw error; return data }
const [mn] = await one(sb.from("dispatch_entries").select("*").eq("id", MN_ENTRY))
const [tap] = await one(sb.from("dispatch_entries").select("*").eq("id", TAP_ENTRY))
const factoryId = mn.factory_id
const byXe = (rows) => new Map((rows || []).map((r) => [String(r.so_xe).toUpperCase(), r]))
const mnRows = byXe(mn.rows), tapRows = byXe(tap.rows)

const newMnRows = TABLE.map(([xe, , tuoi, drc, kho], i) => {
  const base = mnRows.get(xe) || tapRows.get(xe)
  if (!base) throw new Error(`Không có dòng điều xe nào cho ${xe}`)
  const row = { ...base, day_chuyen: "Mủ nước", _date: NGAY, dispatch_entry_id: MN_ENTRY, sort_order: i + 1,
    kl_mn: String(tuoi), drc_mn: String(drc), kl_mnk: String(kho), nh3_cap: NH3_CAP, nh3_c_pct: NH3_C }
  for (const f of TAP_FIELDS) row[f] = ""
  return { xe, row, from: mnRows.has(xe) ? "giữ" : "chép từ phiếu Mủ tạp" }
})
const removed = (mn.rows || []).filter((r) => !TABLE.some(([xe]) => xe === String(r.so_xe).toUpperCase())).map((r) => r.so_xe)
const refOf = (xe) => `${MN_ENTRY}::${newMnRows.find((x) => x.xe === xe).row.row_id}`
const newTapRows = (tap.rows || []).map((r) => (TABLE.some(([xe]) => xe === String(r.so_xe).toUpperCase()) ? { ...r, kl_mn: "", drc_mn: "", kl_mnk: "" } : r))

// Trip ref của các dòng sắp xoá không được nằm trong hồ / ngăn nào
const removedRefs = (mn.rows || []).filter((r) => removed.includes(r.so_xe)).map((r) => `${MN_ENTRY}::${r.row_id || r.uid}`)
const usedRemoved = await one(sb.from("latex_tank_trucks").select("trip_ref").in("trip_ref", removedRefs))
if (usedRemoved.length) throw new Error(`Dòng sắp xoá đang ở hồ: ${usedRemoved.map((x) => x.trip_ref).join(", ")}`)

const prods = await one(sb.from("production_records").select("*").eq("factory_id", factoryId).eq("ngay", NGAY))
const prodXe = new Set(prods.map((p) => String(p.so_xe).toUpperCase()))
const prodInserts = TABLE.filter(([xe]) => !prodXe.has(xe)).map(([xe, doi, tuoi, drc, kho]) => ({
  factory_id: factoryId, ngay: NGAY, doi, so_xe: xe, chuyen: 1, tai_xe: newMnRows.find((x) => x.xe === xe).row.tai_xe || null,
  mn_tuoi: tuoi, mn_drc: drc, mn_kho: kho, ct_tuoi: 0, ct_drc: 0, ct_kho: 0, dct_tuoi: 0, dct_drc: 0, dct_kho: 0,
  dkt_tuoi: 0, dkt_drc: 0, dkt_kho: 0, dt_tuoi: 0, dt_drc: 0, dt_kho: 0, dispatch_entry_id: MN_ENTRY, warn_codes: [],
}))

const trucks = await one(sb.from("latex_tank_trucks").select("*").eq("tank_id", TANK_ID).order("sort_order"))
const truckXe = new Map(trucks.map((t) => [String(t.so_xe).toUpperCase(), t]))
const truckInserts = TABLE.filter(([xe]) => !truckXe.has(xe)).map(([xe, , tuoi, drc]) => ({ xe, tuoi, drc }))

console.log(`${APPLY ? "GHI THẬT" : "CHỈ XEM"} — ngày ${NGAY}`)
console.log("1. Phiếu Mủ nước (12 xe):", newMnRows.map((x) => `${x.xe}(${x.from})`).join(", "))
console.log("   Xoá khỏi phiếu Mủ nước:", removed.join(", "))
console.log("2. Phiếu Mủ tạp: xoá trắng KL Mủ nước 12 dòng (giữ phiếu)")
console.log("3. Sản lượng thêm:", prodInserts.map((p) => p.so_xe).join(", ") || "—")
console.log("4. Hồ: đổi phiếu", trucks.filter((t) => !t.trip_ref.startsWith(MN_ENTRY)).map((t) => t.so_xe).join(", "), "| thêm", truckInserts.map((t) => t.xe).join(", "))
if (!APPLY) process.exit(0)

const dir = path.resolve("..", "rubber-erp-backups"); fs.mkdirSync(dir, { recursive: true })
const file = path.join(dir, `fix-latex-2026-12-10-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`)
const ngan = await one(sb.from("ngans").select("*").eq("id", TANK_NGAN))
fs.writeFileSync(file, JSON.stringify({ mn, tap, prods, trucks, ngan }, null, 2))
console.log("Sao lưu:", file)

await one(sb.from("dispatch_entries").update({ rows: newMnRows.map((x) => x.row), updated_at: new Date().toISOString() }).eq("id", MN_ENTRY).select("id"))
await one(sb.from("dispatch_entries").update({ rows: newTapRows, updated_at: new Date().toISOString() }).eq("id", TAP_ENTRY).select("id"))
for (const p of prods) {
  const t = TABLE.find(([xe]) => xe === String(p.so_xe).toUpperCase())
  if (!t) continue
  await one(sb.from("production_records").update({ dispatch_entry_id: MN_ENTRY, mn_tuoi: t[2], mn_drc: t[3], mn_kho: t[4] }).eq("id", p.id).select("id"))
}
if (prodInserts.length) await one(sb.from("production_records").insert(prodInserts).select("id"))

let sort = trucks.length
for (const t of trucks) {
  const xe = String(t.so_xe).toUpperCase()
  await one(sb.from("latex_tank_trucks").update({ trip_ref: refOf(xe), nh3_cap_xe_kg: NH3_10 }).eq("id", t.id).select("id"))
}
for (const t of truckInserts) {
  sort += 1
  await one(sb.from("latex_tank_trucks").insert({
    factory_id: factoryId, tank_id: TANK_ID, trip_ref: refOf(t.xe), ngay: NGAY, so_xe: t.xe, chuyen: 1,
    nguon_goc: newMnRows.find((x) => x.xe === t.xe).row.ghi_chu || "", khoi_luong_kg: t.tuoi,
    drc_nha_may_pct: null, drc_qlcl_pct: t.drc, nh3_cap_xe_kg: NH3_10, sort_order: sort,
  }).select("id"))
}
const after = await one(sb.from("latex_tank_trucks").select("trip_ref,khoi_luong_kg,quy_kho_nm_kg").eq("tank_id", TANK_ID).order("sort_order"))
const tongTuoi = Math.round(after.reduce((s, r) => s + Number(r.khoi_luong_kg), 0) * 100) / 100
const tongKho = Math.round(after.reduce((s, r) => s + Number(r.quy_kho_nm_kg || 0), 0) * 100) / 100
await one(sb.from("ngans").update({ tong_tuoi: tongTuoi, tong_kho: tongKho, trips: after.map((r) => r.trip_ref) }).eq("id", TANK_NGAN).select("id"))
console.log(`Hồ H11: ${after.length} xe · tươi ${tongTuoi} kg · QK NM ${tongKho} kg (3 xe chưa có DRC NM ⇒ chưa cộng QK)`)
