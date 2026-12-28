// Kiểm phần tính của màn Lò sấy máy tính (src/lib/dryer/live.ts), không cần DB.
// node --experimental-strip-types scripts/check-dryer-live.mjs
import { register } from "node:module"
register("./_ts-alias-hook.mjs", import.meta.url)
const E = await import("../src/lib/dryer/pacing.ts")
const L = await import("../src/lib/dryer/live.ts")

const MIN = 60_000, DRY = 9.5 * MIN, cfg = E.DEFAULT_DRYER_CONFIG, T = Date.parse("2026-12-28T01:00:00Z")
let bad = 0
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) bad++
  console.log(ok ? "PASS" : "FAIL", name, ok ? "" : `\n  ra   ${JSON.stringify(got)}\n  đúng ${JSON.stringify(want)}`)
}
const kien = (i, x = {}) => ({ id: `k${i}`, key: E.lotKey("CSR10", `${2299 + (i >> 2)}cs/26`), lo: `${2299 + (i >> 2)}cs`, kien: "ABCD"[i % 4], banh: 36, ca: "A", shiftIdx: 1, scanShiftIdx: 1, ...x })
const st0 = E.startState({ firstExit: T, dryMs: DRY, ca: "A", prevCa: "C" })
const live = (st, kiens, x = {}) => ({ id: "s", ngaySx: "2026-12-28", st, kiens, qc: {}, gates: {}, prev: [], ...x })
const day = (x = {}) => ({ ngaySx: "2026-12-28", banh: 0, stops: [], ...x })
const names = (b) => b.parts.map((p) => `${p.kind === "kien" ? "" : p.kind + ":"}${p.lo}${p.kien}:${p.banh}`)

// 1. Kiện trong thùng + dải lô theo đúng số bành
{
  const s = live(st0, [0, 1, 2, 3, 4].map((i) => kien(i)))
  const boxes = L.liveBoxes(s, cfg, -2, 14)
  eq("bỏ thùng số < 1", boxes[0].box, 1)
  eq("thùng 3 chia 2 kiện", names(boxes[2]), ["2299csA:8", "2299csB:6"])
  eq("thùng đỏ = thùng cuối kiện chờ KT", boxes.filter((b) => b.gate).map((b) => b.box), [3, 13])
  const seg = L.lotSegments(boxes)
  const r = (v) => Math.round(v * 14 * 100) / 100
  eq("dải lô nối liền, đúng bành", seg.map((x) => [x.kind, x.lo, r(x.from), r(x.to), x.red]), [["kien", "2299cs", 0, 144, true], ["kien", "2300cs", 144, 180, true], ["none", "", 180, 196, false]])
  eq("chia kiện trong lô", seg[0].kiens.map((k) => [k.kien, r(k.from), r(k.to)]), [["A", 0, 36], ["B", 36, 72], ["C", 72, 108], ["D", 108, 144]])
}
// 2. Thùng sửa bành riêng: vẫn khít 1 thùng
{
  const c = E.setBoxCap(st0, [kien(0)], cfg, 2, 10, T - MIN)
  const seg = L.lotSegments(L.liveBoxes(live(c.st, [kien(0)]), cfg, 1, 4))
  eq("thùng 10 bành vẫn chiếm 1 ô", seg.map((x) => [x.kind, Math.round(x.from * 1000), Math.round(x.to * 1000)]), [["kien", 0, 2857], ["none", 2857, 4000]])
}
// 3. Kiện ở lò
{
  const now = T + 2.5 * DRY // #01…#03 đã ra
  const q = L.kienQueue(live(st0, [kien(0, { gateAt: 1, sentAt: 1 }), kien(1), kien(2)]), cfg, now)
  eq("bỏ kiện đã gửi, phần đã ra của B", q.map((x) => [x.name, Math.round(x.done * 36), (x.exit - T) / DRY]), [["2299cs·B", 6, 5], ["2299cs·C", 0, 7]])
}
// 4. Hôm nay: ca đã chốt + ca đang chạy, không đếm trùng lần ngưng
{
  const stop = { from: T + 2.2 * DRY, to: null, reason: "hu_may", assetId: "x" }
  const st = { ...st0, stops: [stop] }
  const now = stop.from + 5 * MIN
  const d = L.dayTotals(day({ banh: 100, stops: [{ from: T - 99 * MIN, to: T - 89 * MIN, reason: "khac" }] }), live(st, [kien(0)]), cfg, now)
  eq("bành, tấn, phút ngưng", [d.banh, d.tan, Math.round(d.stopMs / MIN), d.stops.length], [142, 4.97, 15, 2])
  eq("lò tắt: chỉ ca đã chốt", L.dayTotals(day({ banh: 100 }), null, cfg, now).banh, 100)
}
// 5. Giao ca chia thùng, chốt lúc lò đang dừng, kiện phải quét lại
{
  const kiens = [0, 1].map((i) => kien(i, i ? {} : { gateAt: 1 }))
  const stop = { from: T + 3.1 * DRY, to: null, reason: "hu_may", assetId: "x" }
  const before = { ...st0, stops: [stop] }
  const at = stop.from + 5 * MIN // #04 vừa ra
  const e = E.applyEndShift(before, kiens, cfg, { cut: 4, banh: 10, nextCa: "B", now: at })
  eq("chốt ca được", e.ok, true)
  const f05 = E.f05Rows(e.st, e.kiens, cfg, {}, e.st.closed.at(-1), at)
  const c = E.compact(e.st, e.kiens, cfg)
  const s = live({ ...c.st, stops: c.st.stops.map((x) => ({ ...x, to: at + 5 * MIN })) }, c.kiens, { prev: f05 })
  const boxes = L.liveBoxes(s, cfg, 1, 5)
  eq("thùng ca trước lấy từ F05", names(boxes[0]), ["2299csA:14"])
  eq("nhãn thùng", boxes.map((b) => b.label), ["A#01", "A#02", "A#03", "#01", "#02"])
  eq("phần chờ quét lại", names(boxes[3]).at(-1), "held:2299csB:4")
  const frozen = f05.flatMap((r) => r.stops).map((x) => ({ ...x, to: x.to ?? at }))
  const d = L.dayTotals(day({ banh: f05.reduce((n, r) => n + r.banh, 0), stops: frozen }), s, cfg, at + 6 * MIN)
  eq("bành thùng chia đếm 1 lần, ngưng đủ 10 phút", [d.banh, d.stops.length, d.stopMs / MIN], [56, 1, 10])
  const x = L.boxDetail(s, cfg, boxes[1], at + 6 * MIN)
  eq("chi tiết thùng ca trước", [x.ra, x.caPha, !!x.qc], [T + DRY, "C", true])
}
// 6. Lò trống đầu mùa
{
  const st = E.startEmptyState({ loadAt: T, dryMs: DRY, ca: "A" }, cfg)
  const s = live(st, [kien(0)]), now = T + 3 * DRY
  eq("chưa thùng nào ra", [L.dayTotals(day(), s, cfg, now).banh, L.liveBoxes(s, cfg, -2, 2).length], [0, 2])
  eq("chưa ra thì chưa có kết quả kiểm", L.boxDetail(s, cfg, L.liveBoxes(s, cfg, 1, 1)[0], now).qc, null)
}
console.log(bad ? `${bad} FAIL` : "Tất cả PASS")
process.exit(bad ? 1 : 0)
