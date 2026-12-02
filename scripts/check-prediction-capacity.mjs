// CHỈ ĐỌC — đối chiếu sức chứa ngăn tính bằng JS (computeNganCapacities, predict/prediction-server.ts)
// với SQL lot_prediction_ngans_used_kg (migration 20261236). Phải khớp ⇒ kiểm 110% trong RPC chuyển ngăn
// ra đúng con số màn Dự đoán hiển thị.
//
// Chạy (cwd = gốc repo, Node ≥ 23, SAU khi chạy migration 20261236):
//   node --env-file=.env.local scripts/check-prediction-capacity.mjs [--factory=phuochoa_kt]
import { register } from "node:module"

register(new URL("./_ts-alias-hook.mjs", import.meta.url))

const { getSupabaseAdmin } = await import("../src/lib/supabase-admin.ts")
const { computeNganCapacities, loadActiveProductionNgans } = await import(
  "../src/app/dashboard/product/predict/prediction-server.ts"
)

const arg = process.argv.find((a) => a.startsWith("--factory="))
const factoryCode = arg ? arg.split("=")[1] : "phuochoa_kt"
const supabase = getSupabaseAdmin()
const { data: factory, error: fErr } = await supabase.from("factories").select("id,code").eq("code", factoryCode).maybeSingle()
if (fErr || !factory) {
  console.error("Không tìm thấy nhà máy", factoryCode, fErr?.message || "")
  process.exit(1)
}

const ngans = await loadActiveProductionNgans(factory.id)
const js = await computeNganCapacities(factory.id, ngans)
const { data: sql, error } = await supabase.rpc("lot_prediction_ngans_used_kg", {
  p_factory_id: factory.id,
  p_ngan_ids: ngans.map((n) => n.id),
})
if (error) {
  console.error("Lỗi gọi SQL (đã chạy migration 20261236 chưa?):", error.message)
  process.exit(1)
}
const sqlById = new Map((sql || []).map((r) => [r.ngan_id, Number(r.real_kg) + Number(r.predicted_kg) + Number(r.reserved_kg)]))

let bad = 0
console.log(`Nhà máy ${factory.code}: ${ngans.length} ngăn Chờ/Đang SX`)
console.log("Ngăn".padEnd(28), "JS kg".padStart(12), "SQL kg".padStart(12), "Lệch".padStart(10))
for (const r of js) {
  const s = sqlById.get(r.ngan.id) ?? 0
  const diff = Math.round((r.usedKg - s) * 100) / 100
  if (Math.abs(diff) > 0.5) bad++
  console.log(
    String(r.ngan.ma_ngan).slice(0, 28).padEnd(28),
    r.usedKg.toFixed(2).padStart(12),
    s.toFixed(2).padStart(12),
    (Math.abs(diff) > 0.5 ? `${diff}  ⚠` : "0").padStart(10),
  )
}
console.log(bad === 0 ? "\nKHỚP toàn bộ." : `\n${bad} ngăn LỆCH > 0,5 kg — kiểm lại công thức.`)
process.exit(bad === 0 ? 0 : 2)
