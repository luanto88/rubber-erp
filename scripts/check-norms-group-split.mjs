// CHỈ ĐỌC — Đợt 5A: kiểm đối soát định mức tách phạm vi NT / TM / GC / Chung bằng code THẬT
// (loadReconcile + computeReconciliationScopes). Bất biến: Σ 4 phạm vi = toàn nhà máy (cho phép + thực tế từng chỉ tiêu).
//
// Chạy (cwd = gốc repo, Node ≥ 23):
//   node --env-file=.env.local scripts/check-norms-group-split.mjs [--month=2026-10] [--factory=phuochoa_kt] [--draft]
//   --draft: dùng khung Nháp khi kỳ chưa có khung áp dụng. Thoát mã 1 khi có lệch.
import { register } from "node:module"

// Hook đăng ký SAU chạy TRƯỚC ⇒ service hook phải đăng ký sau alias hook.
register(new URL("./_ts-alias-hook.mjs", import.meta.url))
register(new URL("./_norms-service-hook.mjs", import.meta.url))

const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1]
const month = arg("month") || "2026-10"
const factoryCode = arg("factory") || "phuochoa_kt"
const useDraft = process.argv.includes("--draft")

const { supabase } = await import("./_service-supabase.mjs")
const { loadReconcile } = await import("../src/lib/norms/reconcile-loader.ts")

const { data: factory, error: fErr } = await supabase.from("factories").select("id,code").eq("code", factoryCode).maybeSingle()
if (fErr || !factory) {
  console.error("Không tìm thấy nhà máy", factoryCode, fErr?.message || "")
  process.exit(1)
}
const [y, m] = month.split("-").map(Number)
const from = `${month}-01`
const to = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`

const bundle = await loadReconcile(factory.id, { from, to, materials: [], notes: [], meterFrom: null, meterTo: null, useDraft })
const { scopes, result, input } = bundle
const f3 = (v) => (v === null || v === undefined ? "—" : Number(v).toLocaleString("vi-VN", { maximumFractionDigits: 3 }))
const grp = (arr) => arr.reduce((a, d) => ((a[d.group ?? "nt"] = (a[d.group ?? "nt"] || 0) + 1), a), {})

console.log(`Nhà máy ${factory.code} · kỳ ${from} → ${to} · khung: ${result.versionsUsed.join(", ") || "(không có)"}${bundle.draftUsed ? " (Nháp)" : ""}`)
console.log(`TP ${f3(result.totals.tpTons)} t · NL khô ${f3(result.totals.nlKhoTons)} t · Thay bọc ${f3(result.totals.thayBocTons)} t`)
console.log("Số dòng theo nhóm — TP", grp(input.tp), "NL", grp(input.nl), "Km", grp(input.km), "Xuất kho", grp(input.exports))
for (const g of ["nt", "tm", "gc"]) console.log(`  ${g.toUpperCase()}: TP ${f3(scopes[g].totals.tpTons)} t · NL khô ${f3(scopes[g].totals.nlKhoTons)} t`)

const sums = (res) => {
  const mm = new Map()
  for (const l of res.lines) {
    const c = mm.get(l.itemId) || { allowed: 0, actual: 0 }
    c.allowed += l.allowed
    c.actual += l.actual ?? 0
    mm.set(l.itemId, c)
  }
  for (const o of res.outside) if (o.kind === "khong_dinh_muc") {
    const id = o.key.split("|")[1]
    const c = mm.get(id) || { allowed: 0, actual: 0 }
    c.actual += o.qty ?? 0
    mm.set(id, c)
  }
  return mm
}
const cols = ["all", "nt", "tm", "gc", "chung"]
const maps = Object.fromEntries(cols.map((c) => [c, sums(c === "all" ? result : scopes[c])]))
const ids = [...new Set(cols.flatMap((c) => [...maps[c].keys()]))]
const nameOf = new Map(input.items.map((i) => [i.id, `${i.code} ${i.name}`]))
console.log("\nChỉ tiêu".padEnd(34), ...cols.map((c) => `${c.toUpperCase()} cho phép/thực tế`.padStart(26)))
for (const id of ids) {
  console.log(
    (nameOf.get(id) || id).slice(0, 33).padEnd(34),
    ...cols.map((c) => {
      const v = maps[c].get(id)
      return (v ? `${f3(v.allowed)} / ${f3(v.actual)}` : "").padStart(26)
    }),
  )
}
if (scopes.checks.length) {
  console.log(`\n✗ LỆCH ${scopes.checks.length}:`)
  for (const c of scopes.checks) console.log(`  ${c.itemName} · ${c.field}: toàn NM ${f3(c.all)} ≠ Σ phạm vi ${f3(c.scopes)}`)
  process.exit(1)
}
console.log("\n✓ Σ 4 phạm vi = toàn nhà máy (cho phép + thực tế mọi chỉ tiêu).")
