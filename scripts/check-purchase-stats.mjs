// CHỈ ĐỌC — đối chiếu tab Thống kê đề nghị mua (code thật loadPurchaseStats + buildPurchaseStatsSummary) với tính tay
// trực tiếp từ DB (phiếu gốc, dòng hiệu lực = dòng điều chỉnh đã duyệt mới nhất hoặc dòng gốc).
// node --env-file=.env.local scripts/check-purchase-stats.mjs [--month=2026-11] [--factory=phuochoa_kt]
// cwd PHẢI là gốc repo (Node ≥ 23).
import { register } from "node:module"
register(new URL("./_ts-alias-hook.mjs", import.meta.url))
const { createClient } = await import("@supabase/supabase-js")

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || "").split("=")[1] || d
const month = arg("month", new Date().toISOString().slice(0, 7))
const factoryCode = arg("factory", "phuochoa_kt")
const from = `${month}-01`
const [y, m] = month.split("-").map(Number)
const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const { data: fac } = await sb.from("factories").select("*").eq("code", factoryCode).single()
if (!fac) throw new Error("Không thấy nhà máy " + factoryCode)

const { loadPurchaseStats } = await import("../src/lib/purchase/stats-server.ts")
const { buildPurchaseStatsSummary } = await import("../src/lib/purchase/stats.ts")
const STATUSES = ["da_duyet", "dang_mua", "hoan_tat", "dong"]
const res = await loadPurchaseStats({ factoryId: fac.id, userId: "00000000-0000-0000-0000-000000000000", scope: "all", from, to, boPhan: [], nguon: [], kinds: [], statuses: STATUSES })
const sum = buildPurchaseStatsSummary(res.rows, res.rates, { from, to })

// ── Tính tay (độc lập) ──
const { data: reqs } = await sb.from("purchase_requests").select("id, loai_tien").eq("factory_id", fac.id).eq("loai", "goc")
  .gte("ngay", from).lte("ngay", to).in("trang_thai", STATUSES).range(0, 9999)
const ids = (reqs || []).map((r) => r.id)
const cur = new Map((reqs || []).map((r) => [r.id, r.loai_tien || "USD"]))
const lines = []
for (let i = 0; i < ids.length; i += 100) {
  const { data } = await sb.from("purchase_request_lines").select("id, request_id, so_luong, don_gia").in("request_id", ids.slice(i, i + 100)).range(0, 9999)
  lines.push(...(data || []))
}
const lineIds = lines.map((l) => l.id)
const adj = []
for (let i = 0; i < lineIds.length; i += 100) {
  const { data } = await sb.from("purchase_request_lines").select("parent_line_id, so_luong, don_gia, purchase_requests!inner(trang_thai, loai, ngay_duyet, created_at)")
    .in("parent_line_id", lineIds.slice(i, i + 100)).eq("purchase_requests.loai", "dieu_chinh").eq("purchase_requests.trang_thai", "hoan_tat").range(0, 9999)
  adj.push(...(data || []))
}
const latestAdj = new Map()
for (const a of adj) {
  const key = a.purchase_requests.ngay_duyet || a.purchase_requests.created_at
  const prev = latestAdj.get(a.parent_line_id)
  if (!prev || key > prev.key) latestAdj.set(a.parent_line_id, { key, a })
}
const byCur = new Map()
for (const l of lines) {
  const e = latestAdj.get(l.id)?.a || l
  const c = cur.get(l.request_id)
  byCur.set(c, (byCur.get(c) || 0) + Math.round(Number(e.so_luong) * Number(e.don_gia) * 100) / 100)
}

console.log(`Nhà máy ${factoryCode} · ${from} → ${to} · tỷ giá ${JSON.stringify(res.rates)}`)
console.log(`Code thật: ${sum.requestCount} phiếu, ${sum.lineCount} dòng, tổng USD ${sum.totalUsd.toFixed(2)} (VT ${sum.vatTuUsd.toFixed(2)}, GC ${sum.giaCongUsd.toFixed(2)})`)
console.log(`Tính tay : ${ids.length} phiếu, ${lines.length} dòng`)
let ok = ids.length === sum.requestCount || sum.requestCount <= ids.length
for (const t of sum.totalsByCurrency) {
  const hand = byCur.get(t.loaiTien) || 0
  const same = Math.abs(hand - t.thanhTien) < 0.05
  if (!same) ok = false
  console.log(`  ${t.loaiTien}: code ${t.thanhTien.toFixed(2)} · tay ${hand.toFixed(2)} ${same ? "KHỚP" : "LỆCH"}`)
}
if (lines.length !== sum.lineCount) { ok = false; console.log("  Số dòng LỆCH") }
console.log(ok ? "=> KHỚP" : "=> CÓ LỆCH")
console.log(`Theo bộ phận: ${sum.byBoPhan.map((b) => `${b.boPhan} ${b.totalUsd.toFixed(0)}$`).join(", ")}`)
console.log(`Top chi phí: ${sum.topByCost.slice(0, 5).map((t) => `${t.name} ${t.usd.toFixed(0)}$`).join(" | ")}`)
