// CHỈ ĐỌC — đo thời gian tra 1 kiện ở màn quét Thành phẩm bằng code THẬT (resolveKienForConfirm,
// loadActiveNgansForFactory, checkOtherIncompleteLotsForCategory). Đếm số request tới Supabase và thời gian từng
// request để thấy vòng nào tuần tự / chậm.
//
// Chạy (cwd = gốc repo, Node ≥ 23):
//   node --env-file=.env.local scripts/measure-confirm-lookup.mjs [--factory=phuochoa_kt] [--lo=2cs/26 --kien=C --csr=CSRCV60]
// Không truyền --lo ⇒ tự lấy 1 kiện dự đoán gần nhất của mỗi dây chuyền.
import { register } from "node:module"

register(new URL("./_ts-alias-hook.mjs", import.meta.url))

const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=").slice(1).join("=")
const factoryCode = arg("factory") || "phuochoa_kt"

// Đếm request Supabase (PostgREST) — mọi lời gọi đi qua global fetch.
const log = []
const realFetch = globalThis.fetch
let t0 = 0
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input.url
  const start = performance.now()
  const res = await realFetch(input, init)
  const path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0]
  log.push({ path, start: start - t0, ms: performance.now() - start })
  return res
}

const { supabase } = await import("./_service-supabase.mjs")
const actions = await import("../src/app/dashboard/product/confirm/actions.ts")

const { data: factory } = await supabase.from("factories").select("id").eq("code", factoryCode).maybeSingle()
if (!factory) {
  console.error("Không tìm thấy nhà máy", factoryCode)
  process.exit(1)
}

async function pickSamples() {
  if (arg("lo")) return [{ maLo: arg("lo"), kien: (arg("kien") || "A").toUpperCase(), csr: arg("csr") || null, label: "tham số" }]
  const out = []
  for (const dc of ["Mủ tạp", "Mủ nước"]) {
    const { data } = await supabase
      .from("lot_prediction_lots")
      .select("ma_lo,loai_csr,origin_batch_id,lot_prediction_batches!lot_prediction_lots_origin_batch_id_fkey(day_chuyen)")
      .eq("factory_id", factory.id)
      .neq("trang_thai", "Hủy")
      .order("created_at", { ascending: false })
      .limit(80)
    const row = (data || []).find((r) => {
      const d = r.lot_prediction_batches?.day_chuyen || ""
      return dc === "Mủ nước" ? d.includes("nước") : !d.includes("nước")
    })
    if (row) out.push({ maLo: row.ma_lo, kien: "D", csr: row.loai_csr, label: dc })
  }
  return out
}

async function timed(name, fn) {
  log.length = 0
  t0 = performance.now()
  let err = null
  try {
    await fn()
  } catch (e) {
    err = e
  }
  const total = performance.now() - t0
  console.log(`  ${name}: ${Math.round(total)} ms, ${log.length} request${err ? ` — LỖI ${err.message}` : ""}`)
  for (const r of log) console.log(`     +${String(Math.round(r.start)).padStart(5)} ms  ${String(Math.round(r.ms)).padStart(4)} ms  ${r.path}`)
}

const samples = await pickSamples()
for (const s of samples) {
  console.log(`\n== ${s.label}: ${s.maLo} kiện ${s.kien} ${s.csr || ""}`)
  for (let round = 1; round <= 2; round++) {
    console.log(` Lượt ${round}`)
    let dc = null
    await timed("resolveKienForConfirm", async () => {
      const r = await actions.resolveKienForConfirm(factory.id, s.maLo, s.kien, s.csr)
      dc = r.dayChuyen || null
    })
    await timed("loadActiveNgansForFactory", () => actions.loadActiveNgansForFactory(factory.id, dc))
    await timed("checkOtherIncompleteLotsForCategory", () =>
      actions.checkOtherIncompleteLotsForCategory(factory.id, s.csr || "", s.maLo),
    )
  }
}
process.exit(0)
