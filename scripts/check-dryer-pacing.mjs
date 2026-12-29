// Kiểm engine lò sấy (src/lib/dryer/pacing.ts) bằng số cụ thể.
// Chạy tại gốc repo: node --experimental-strip-types scripts/check-dryer-pacing.mjs
import assert from "node:assert/strict"
import { register } from "node:module"

register("./_ts-alias-hook.mjs", import.meta.url)
const E = await import("../src/lib/dryer/pacing.ts")
const O = await import("../src/lib/dryer/ops.ts")
const A = await import("../src/lib/dryer/access.ts")
const K = await import("../src/lib/dryer/commit.ts")

const cfg = E.DEFAULT_DRYER_CONFIG // 30 thùng, 14 bành/thùng, bành 35 kg
const MIN = 60_000
const DRY = 9.5 * MIN
const T0 = Date.UTC(2026, 11, 24, 0, 0, 0)
const at = (k) => T0 + k * DRY // giờ ra thùng #k khi không ngưng
const eq = (a, b, m) => assert.deepEqual(a, b, m)

const start = (p = {}) => E.startState({ firstExit: T0 + DRY, dryMs: DRY, ca: "A", prevCa: "C", ...p })
const keyOf = (lo, csr = "CSR10") => E.lotKey(csr, `${lo}/26`)
/** n kiện 36 bành từ 2299cs-A */
const scan = (n, p = {}, from = 0) => Array.from({ length: n }, (_, j) => {
  const i = from + j
  const lo = `${2299 + Math.floor(i / 4)}cs`
  const kien = "ABCD"[i % 4]
  return { id: lo + kien, key: keyOf(lo), lo, kien, banh: 36, ca: "A", shiftIdx: 1, scanShiftIdx: 1, ...p }
})
const gate = (kiens, ids) => kiens.map((k) => (ids.includes(k.id) ? { ...k, gateAt: T0 } : k))
const names = (kiens, idx) => idx.map((i) => kiens[i].id)
const sl = (s) => s.map((x) => `${x.box}:${x.banh}`).join(" ")
const good = (r) => { assert.equal(r.ok, true, r.error); return r }
const bad = (r, re) => { assert.equal(r.ok, false, "phải bị từ chối"); assert.match(r.error, re) }
const REASON = { reason: "cho_nl" }
const pause = (st, kiens, from, to) =>
  good(E.resume(good(E.setStopReason(good(E.stopNow(st, from)).st, REASON)).st, kiens, cfg, to))

let failed = 0
const test = (name, fn) => {
  try { fn(); console.log(`PASS  ${name}`) } catch (e) { failed++; console.log(`FAIL  ${name}\n      ${e.message.replace(/\n/g, "\n      ")}`) }
}

test("1. Phân bổ kiện 36 bành lên thùng 14", () => {
  const A = E.allocate(scan(5), start(), cfg)
  eq(sl(A[0]), "1:14 2:14 3:8")
  eq(sl(A[1]), "3:6 4:14 5:14 6:2")
  eq(sl(A[4]), "11:10 12:14 13:12")
})

test("2. Sửa #03 còn 6 bành trong hạn ⇒ kéo sang #04, thùng kế ra mới gửi", () => {
  const kiens = gate(scan(2), ["2299csA"])
  const st = good(E.setBoxCap(start(), kiens, cfg, 3, 6, at(3) + MIN)).st
  eq(sl(E.allocate(kiens, st, cfg)[0]), "1:14 2:14 3:6 4:2")
  eq(E.kienState(0, kiens, st, cfg, at(3) + MIN), "wait")
  eq(E.kienState(0, kiens, st, cfg, at(4)), "grace")
  eq(E.autoSend(kiens, st, cfg, at(5) - 1).sent, [])
  const r = E.autoSend(kiens, st, cfg, at(5))
  eq(r.sent, [{ id: "2299csA", exitAt: at(4) }])
  bad(E.setBoxCap(st, r.kiens, cfg, 3, 14, at(5)), /khoá/)
  bad(E.setBoxCap(st, kiens, cfg, 6, 19, at(5)), /18/)
})

test("3a. Ngưng 60′ ⇒ mọi thùng sau dời đúng 60′; ngưng đúng lúc ra thì thùng đã ra", () => {
  const st = pause(start(), [], at(10), at(10) + 60 * MIN).st
  eq(E.exitAt(st, 10), at(10))
  for (const k of [11, 12, 40]) eq(E.exitAt(st, k), at(k) + 60 * MIN)
  const open = good(E.stopNow(start(), at(10) + MIN)).st
  eq(E.exitAt(open, 11), Infinity)
  eq(E.exitedCount(open, at(20)), 10)
})

test("3b. Đổi thời gian sấy 9,5′ → 10,5′: đúng lúc thùng ra và giữa lượt", () => {
  const s1 = E.changeDry(start(), 10.5 * MIN, at(20))
  eq([19, 20, 21, 22].map((k) => (E.exitAt(s1, k) - T0) / MIN), [180.5, 190, 200.5, 211])
  const s2 = E.changeDry(start(), 10.5 * MIN, at(19) + 4.75 * MIN) // #20 chạy được nửa lượt
  eq([19, 20, 21].map((k) => (E.exitAt(s2, k) - T0) / MIN), [180.5, 190.5, 201])
})

test("3c. Giờ vào lò gồm cả thời gian ngưng", () => {
  const st = pause(start(), [], at(20), at(20) + 60 * MIN).st
  eq((E.exitAt(st, 40) - E.inAt(st, cfg, 40)) / MIN, 345)
  eq((E.exitAt(st, 60) - E.inAt(st, cfg, 60)) / MIN, 285)
  eq((E.inAt(st, cfg, 1) - T0) / MIN, -275.5)
})

test("3d. phase và exitAt khớp nhau qua ngưng + đổi thời gian sấy", () => {
  const st = E.changeDry(pause(start(), [], at(5) + MIN, at(5) + 40 * MIN).st, 11 * MIN, at(12) + 40 * MIN)
  for (let k = 1; k <= 40; k++) {
    const e = E.exitAt(st, k)
    assert.ok(Math.abs(E.phase(st, e) - k) < 1e-5, `phase #${k}`)
    eq([E.exitedCount(st, e - 2), E.exitedCount(st, e)], [k - 1, k])
  }
})

/** Đã ra #34, 14 kiện; kiểm 2299A / 2300A / 2301A (thùng cuối #24), 2302A chưa kiểm */
const at34 = (now = at(34) + MIN) => ({ now, ...E.autoSend(gate(scan(14), ["2299csA", "2300csA", "2301csA"]), start(), cfg, now) })

test("4a. Ngưng lùi: lò ngưng sau khi #29 ra, app đang tưởng đã ra #34", () => {
  const { st, now, kiens } = at34()
  eq(kiens.filter((k) => k.sentAt).length, 12)
  eq(E.kienState(12, kiens, st, cfg, now), "gate")
  const back = good(E.lateStop(st, kiens, cfg, 29, now)).st
  eq(E.exitedCount(back, now + 30 * MIN), 29)
  eq(E.kienState(12, kiens, back, cfg, now), "wait")
  eq(E.kienState(11, kiens, back, cfg, now), "sent")
  bad(E.resume(back, kiens, cfg, now), /lý do/)
  const R = now + 60 * MIN
  const r = good(E.resume(good(E.setStopReason(back, REASON)).st, kiens, cfg, R))
  eq(r.retimed, [{ id: "2301csD", exitAt: R + 2 * DRY }]) // thùng cuối #31
  eq(sl(E.allocate(r.kiens, r.st, cfg)[11]), "29:10 30:14 31:12")
  eq([29, 30].map((k) => E.exitAt(r.st, k)), [at(29), R + DRY]) // #29 đã ra thật, #30 đủ 1 lượt mới ra
  // Quên bấm dừng ngay sau thùng vừa ra
  eq(E.exitedCount(good(E.lateStop(st, kiens, cfg, 34, now)).st, now + 60 * MIN), 34)
})

test("4b. Ngưng lùi: chặn quá KT đã kiểm (#24), quá mốc ca trước, khi đang dừng", () => {
  const { st, now, kiens } = at34()
  bad(E.lateStop(st, kiens, cfg, 23, now), /đã kiểm/)
  good(E.lateStop(st, kiens, cfg, 24, now))
  bad(E.lateStop(st, kiens, cfg, 35, now), /chưa ra/)
  bad(E.lateStop({ ...st, lockTo: 28 }, kiens, cfg, 28, now), /ca trước/)
  bad(E.lateStop(good(E.stopNow(st, now)).st, kiens, cfg, 30, now), /đang dừng/)
})

test("4c. Ngưng lùi phủ mốc đổi thời gian sấy ⇒ chạy tiếp theo tốc độ mới", () => {
  const s = E.changeDry(start(), 10.5 * MIN, at(32))
  const now = E.exitAt(s, 34) + MIN
  const back = good(E.setStopReason(good(E.lateStop(s, [], cfg, 29, now)).st, REASON)).st
  const R = now + 20 * MIN
  const r = good(E.resume(back, [], cfg, R)).st
  eq([29, 30, 31, 32].map((k) => E.exitAt(r, k)), [at(29), R + 10.5 * MIN, R + 21 * MIN, R + 31.5 * MIN])
})

test("4d. Ngưng lùi phủ lần ngưng cũ ⇒ không cộng 2 lần", () => {
  const s = pause(start(), [], at(32) + MIN, at(32) + 11 * MIN).st
  const now = at(34) + 15 * MIN
  eq(E.exitedCount(s, now), 34)
  const back = good(E.setStopReason(good(E.lateStop(s, [], cfg, 29, now)).st, REASON)).st
  const r = good(E.resume(back, [], cfg, now + 5 * MIN)).st
  eq(E.exitAt(r, 30), now + 5 * MIN + DRY)
  eq(E.exitAt(r, 31), now + 5 * MIN + 2 * DRY)
})

test("4e. Ngưng lùi qua kiện đã gửi: thùng kiện đã gửi khoá, kiện chưa gửi sửa / xoá không làm kiện đã gửi xê dịch", () => {
  const now = at(37)
  // 2302A chưa kiểm (#31–#34), 2302B đã gửi (#34–#36)
  const { kiens, st } = E.autoSend(gate(scan(14), ["2299csA", "2300csA", "2301csA"]), start(), cfg, now)
  assert.ok(kiens[13].sentAt && !kiens[12].sentAt)
  const before = sl(E.allocate(kiens, st, cfg)[13])
  const back = good(E.lateStop(st, kiens, cfg, 30, now)).st
  eq([32, 35, 37].map((b) => E.editableBox(b, kiens, back, cfg, now)), [true, false, true])
  eq(E.canDeleteKien(12, kiens, back, cfg, now), true)
  const less = kiens.filter((_, i) => i !== 12)
  eq(sl(E.allocate(less, good(E.setBoxCap(back, less, cfg, 32, 10, now)).st, cfg)[12]), before)
})

test("5. KT thiết bị đúng 1 lô / 1 lần xuyên ca; xoá kiện đầu lô", () => {
  const kiens = scan(8)
  eq(names(kiens, E.pendingGates(kiens, start())), ["2299csA", "2300csA"])
  eq(E.canDeleteKien(4, kiens, start(), cfg, at(10)), true)
  eq(E.canDeleteKien(4, kiens, start(), cfg, at(11)), false) // #11 đã ra
  const less = kiens.filter((k) => k.id !== "2300csA")
  eq(names(less, E.pendingGates(less, start())), ["2299csA", "2300csB"])
  const r = endAt12()
  eq(E.pendingGates(r.kiens, r.st), []) // 2300 kiểm ở ca A ⇒ phần chia sang ca B không kiểm lại
  // Kiện ca A bị bỏ khỏi bộ nhớ (rút gọn / tải lại) vẫn nhớ nhờ st.gated
  const later = { ca: "B", shiftIdx: 2, scanShiftIdx: 2 }
  eq(names(scan(5, later, 5), E.pendingGates(scan(5, later, 5), r.st)), ["2301csA"]) // chỉ lô mới mới kiểm
  eq(r.st.gated, [keyOf("2299cs"), keyOf("2300cs")])
})

function endAt12(n = 7, p = {}) {
  const st = start()
  const now = at(12) + MIN
  const s = E.autoSend(gate(scan(n), ["2299csA", "2300csA"]), st, cfg, now)
  return good(E.applyEndShift(s.st, s.kiens, cfg, { cut: 12, banh: 10, nextCa: "B", now, ...p }))
}

/** Ca B (ca 2) quét lại phần còn lại của kiện */
const again = (id, banh, p = {}) => ({
  ...scan(8).find((k) => k.id === id), id: `${id}'`, banh, ca: "B", shiftIdx: 2, scanShiftIdx: 2, ...p,
})

test("6. Kết thúc ca tại #12, 10 bành ca A", () => {
  const now = at(12) + MIN
  const r = endAt12()
  eq(r.kiens.map((k) => `${k.id} ${k.ca} ${k.banh}`), [
    "2299csA A 36", "2299csB A 36", "2299csC A 36", "2299csD A 36", "2300csA A 20",
  ])
  eq(E.heldKiens(r.kiens, r.st, cfg), [{ due: `${keyOf("2300cs")}|A`, lo: "2300cs", kien: "A", banh: 16, boxes: [12, 13] }])
  eq(r.plan.b.map((x) => [x.i, x.banh, x.rescan]), [[4, 16, true]])
  eq(r.dropped, ["2300csB", "2300csC"])
  eq([r.st.base, r.st.lockTo, r.st.ca, r.st.shiftIdx, r.plan.missing], [11, 12, "B", 2, 0])
  eq(r.kiens.map((k) => k.sentExit ?? null), [at(3), at(6), at(8), at(11), at(12)])
  const kiens = [...r.kiens, again("2300csA", 16)] // ca B quét lại tem
  const a = E.f05Rows(r.st, kiens, cfg, {}, E.previousShift(r.st), now)
  const b = E.f05Rows(r.st, kiens, cfg, {}, E.currentShift(r.st, now), now)
  eq([a.length, a[11].so, a[11].banh, a[11].banhThung, a[11].lots], [12, 12, 10, 14, [{ lo: "2300cs-A", key: keyOf("2300cs"), banh: 10 }]])
  eq([b.length, b[0].so, b[0].banh, b[0].banhThung, b[0].lots], [1, 1, 4, 14, [{ lo: "2300cs-A", key: keyOf("2300cs"), banh: 4 }]])
  eq([E.boxLabel(r.st, 12), E.boxLabel(r.st, 11)], ["#01", "A#11"])
  // Chưa KT thiết bị ⇒ chặn
  bad(E.applyEndShift(start(), scan(7), cfg, { cut: 12, banh: 10, nextCa: "B", now }), /2299cs-A, 2300cs-A/)
  bad(E.applyEndShift(start(), scan(7), cfg, { cut: 13, banh: 10, nextCa: "B", now }), /đã ra lò/)
})

test("6b. Thùng cuối của ca phải có ≥ 1 bành ca này; chốt trọn #11 thì #12 của ca sau sửa được", () => {
  const now = at(12) + MIN
  const s = E.autoSend(gate(scan(7), ["2299csA", "2300csA"]), start(), cfg, now)
  const end = (cut, banh) => E.applyEndShift(s.st, s.kiens, cfg, { cut, banh, nextCa: "B", now })
  bad(end(12, 0), /từ 1 đến 14/)
  bad(end(12, 15), /từ 1 đến 14/)
  good(end(12, 1))
  const r = good(end(11, 14))
  eq([r.st.base, r.st.lockTo, E.boxLabel(r.st, 12), E.canEditQc(12, r.st, now)], [11, 11, "#01", true])
  good(E.setBoxKiens(r.st, [...r.kiens, again("2300csA", 26)], cfg, 12, [{ id: "2300csA'", banh: 5 }], now))
  eq(E.f05Rows(r.st, r.kiens, cfg, {}, E.previousShift(r.st), now).length, 11)
})

test("7. Kiện đã gửi vắt qua mốc ⇒ tách 2 phần đã gửi", () => {
  const now = at(14) + MIN
  const { st, kiens } = E.autoSend(gate(scan(5), ["2299csA", "2300csA"]), start(), cfg, now)
  assert.ok(kiens[4].sentAt)
  const r = good(E.applyEndShift(st, kiens, cfg, { cut: 12, banh: 10, nextCa: "B", now }))
  const [a, b] = r.kiens.slice(4)
  eq([a.banh, a.ca, a.sentExit, !!a.reCa, a.sentAt], [20, "A", at(12), false, now])
  eq([b.banh, b.ca, b.sentExit, b.reCa, b.sentAt, b.gateAt], [16, "B", at(13), true, now, null])
  // Lô 2300 đã kiểm ở ca A ⇒ kiện chưa gửi kế tiếp của ca B không kiểm lại
  const more = [...r.kiens, ...scan(2, { ca: "B", shiftIdx: 2, scanShiftIdx: 2 }, 5)]
  eq(E.pendingGates(more, r.st), [])
})

test("7b. Còn bành chưa có kiện ⇒ phải xác nhận; kiện ca B bắt đầu từ #13", () => {
  const now = at(12) + MIN
  const { st, kiens } = E.autoSend(gate(scan(4), ["2299csA"]), start(), cfg, now) // 144 bành, hết ở #11
  eq(E.emptyBoxWarning(kiens, st, cfg, now), { kind: "out", from: 12, to: 12 })
  const p = { cut: 12, banh: 14, nextCa: "B", now }
  bad(E.applyEndShift(st, kiens, cfg, p), /24 bành/)
  const r = good(E.applyEndShift(st, kiens, cfg, { ...p, confirmMissing: true }))
  eq([r.st.pins[11], r.st.pins[12]], [[{ id: "2299csD", banh: 4 }, { id: null, banh: 10 }], [{ id: null, banh: 14 }]])
  const all = [...r.kiens, ...scan(1, { ca: "B", shiftIdx: 2, scanShiftIdx: 2 }, 4)]
  eq(sl(E.allocate(all, r.st, cfg)[4]), "13:14 14:14 15:8")
  eq(E.f05Rows(r.st, all, cfg, {}, E.previousShift(r.st), now).map((x) => x.lots.length), [1, 1, 2, 1, 1, 2, 1, 2, 1, 1, 1, 0])
  eq(E.endShiftPlan(15, 14, all, r.st, cfg, at(15)).missing, 6) // không đếm lại 24 bành cũ
})

test("7c. Ca giữa chia cả 2 đầu; ca A lặp lại không lẫn nhờ shiftIdx", () => {
  let { st, kiens } = endAt12()
  kiens = [...kiens, again("2300csA", 16), ...scan(3, { ca: "B", shiftIdx: 2, scanShiftIdx: 2 }, 5)]
  const now = at(20) + MIN
  ;({ st, kiens } = E.autoSend(kiens, st, cfg, now)) // hết bành ở #21 (288)
  const r = good(E.applyEndShift(st, kiens, cfg, { cut: 20, banh: 5, nextCa: "A", now }))
  const B = E.f05Rows(r.st, r.kiens, cfg, {}, E.previousShift(r.st), now)
  eq([B.length, B[0].banh, B[1].banh, B[8].banh], [9, 4, 14, 5])
  eq([r.st.ca, r.st.shiftIdx, r.st.base], ["A", 3, 19])
  const tail = r.kiens[r.kiens.length - 1]
  eq([tail.id, tail.ca, tail.shiftIdx, tail.banh], ["2300csD", "B", 2, 19])
  eq(E.heldKiens(r.kiens, r.st, cfg).map((h) => [h.lo + h.kien, h.banh, h.boxes]), [["2300csD", 17, [20, 21]]])
  eq(E.pendingGates(r.kiens, r.st), []) // lô 2300 đã kiểm ở ca A trước
  const A1 = E.f05Rows(r.st, r.kiens, cfg, {}, r.st.closed[0], now)
  eq([A1.length, A1[11].banh], [12, 10])
  eq(E.canDeleteKien(r.kiens.length - 1, r.kiens, r.st, cfg, at(12)), false)
})

test("8. Cân lại điền sẵn ∈ {35,02; 35,04; 35,06}, cố định; 35,08 ⇒ lỗi", () => {
  const seen = new Set()
  for (let k = 1; k <= 300; k++) {
    seen.add(E.defaultReweigh(k, cfg))
    eq(E.defaultReweigh(k, cfg), E.defaultReweigh(k, cfg))
    eq(E.qcBad(E.defaultQc(k, cfg), cfg), false)
  }
  eq([...seen].sort(), [35.02, 35.04, 35.06])
  const q = E.defaultQc(1, cfg)
  eq([35.08, 35.0].map((kg) => E.qcBad({ ...q, kg }, cfg)), [true, true])
  eq([E.qcBad({ ...q, cut: false }, cfg), E.qcBad({ ...q, sus: false }, cfg)], [true, true])
})

test("9. Ca phả #01–#30 = ca trước, #31 = ca hiện tại; lò rỗng; KL/vỉ", () => {
  eq([1, 30, 31].map((k) => E.caPhaOf(start(), cfg, k)), ["C", "C", "A"])
  eq([1, 30, 31].map((k) => E.caPhaOf(E.startEmptyState({ loadAt: T0, dryMs: DRY, ca: "A" }, cfg), cfg, k)), ["A", "A", "A"])
  const st = { ...start(), base: 50, shiftIdx: 2, ca: "B", closed: [{ shiftIdx: 1, ca: "A", base: 0, to: 50 }] }
  eq([51, 80, 81].map((k) => E.caPhaOf(st, cfg, k)), ["A", "A", "B"])
  eq(E.kgPerTray(cfg, 14), 17.5)
})

test("9b. Số bành kiểm 10% cộng dồn theo ca, không dưới 10%", () => {
  const per = (st, from, n) => Array.from({ length: n }, (_, i) => E.boxCheckCount(st, cfg, from + i))
  const sum = (xs) => xs.reduce((a, b) => a + b, 0)
  eq(per(start(), 1, 5), [2, 1, 2, 1, 1]) // 70 bành = 7
  eq([sum(per(start(), 1, 4)), sum(per(start(), 1, 10))], [6, 14]) // 56 bành = 6; 140 = 14
  eq(E.boxCheckCount(start(), cfg, 2, 18), 2) // đang nhập 18 bành: 14 + 18 = 32 ⇒ 4 − 2
  // Ca A chốt 10/14 bành của thùng 4 ⇒ ca B bắt đầu đếm lại từ 4 bành còn lại của thùng đó
  const e = good(E.applyEndShift(start(), [], cfg, { cut: 4, banh: 10, nextCa: "B", now: at(4) + MIN, confirmMissing: true }))
  eq(per(e.st, 4, 3), [1, 1, 2]) // 4, 18, 32 bành ⇒ 1, 2, 4
  eq(E.boxCheckCount(e.st, cfg, 3), 2) // thùng ca A giữ số của ca A
})

test("10. Bắt đầu chạy: giờ ra #01 phải sau thùng cuối ca trước", () => {
  bad(E.checkStart({ firstExit: T0, prevLastExit: T0 }), /#01/)
  bad(E.checkStart({ firstExit: T0 - 1, prevLastExit: T0 }), /#01/)
  good(E.checkStart({ firstExit: T0 + 1, prevLastExit: T0 }))
  good(E.checkStart({ firstExit: T0, prevLastExit: null }))
  bad(E.checkStart({ firstExit: T0 + 1, prevLastExit: T0, prevBroken: true }), /sửa xong/)
  good(E.checkStart({ firstExit: T0 + 1, prevLastExit: T0, prevBroken: true, fixed: true }))
})

test("11. Lý do dừng", () => {
  bad(E.checkStopReason({ reason: "hu_may" }), /thiết bị/)
  bad(E.checkStopReason({ reason: "khac", note: "  " }), /nội dung/)
  good(E.checkStopReason({ reason: "hu_may", assetId: "x" }))
  good(E.checkStopReason({ reason: "doi_ca" }))
})

test("12. Dòng F05: giờ, cân điền sẵn / đã nhập, lỗi, ngưng", () => {
  const st = pause(start(), [], at(2) + MIN, at(2) + 11 * MIN).st
  const now = at(3) + 11 * MIN
  // #1 chỉ báo lỗi cắt, không chỉnh cân ⇒ số cân vẫn là điền sẵn
  const qc = { 1: { ...E.defaultQc(1, cfg), cut: false }, 2: { ...E.defaultQc(2, cfg), kg: 35.08, kgManual: true, cut: false, cutN: 2, sus: false, metN: 3 } }
  const rows = E.f05Rows(st, scan(1), cfg, qc, E.currentShift(st, now), now)
  eq(rows.map((r) => (r.ra - T0) / MIN), [9.5, 19, 38.5])
  eq(rows.map((r) => [r.canDienSan, r.canLech, r.catLoi, r.klLoi, r.klMau]), [
    [true, false, 1, 0, []], [false, true, 2, 3, ["SUS"]], [true, false, 0, 0, []],
  ])
  eq(rows.map((r) => r.stops.map((s) => s.reason)), [[], [], ["cho_nl"]])
  eq(rows.map((r) => r.com), [2, 2, 2])
  eq(E.f05Rows(st, [], cfg, { 1: { ...E.defaultQc(1, cfg), com: 3 } }, E.currentShift(st, now), now)[0].com, 3)
  eq(rows.map((r) => [r.kgVi, r.banh, r.lots]), [14, 14, 8].map((banh) => [17.5, 14, [{ lo: "2299cs-A", key: keyOf("2299cs"), banh }]]))
})

test("13. Dòng F13: 1 dòng / lần KT, xếp theo giờ, tô lỗi", () => {
  const g = { key: keyOf("2299cs"), lo: "2299cs", kien: "A", shiftIdx: 1, at: T0, by: "Trực ca A", fe: true, nonfe: true, sus: true, kg: 35,
    t1: 117, t2: 112, refT1: 115, refT2: 112, mc2: 12, mc5: 11, dryMs: DRY }
  const rows = E.f13Rows([{ ...g, lo: "2300cs", at: T0 + MIN, nonfe: false, t1: 118, kg: 35.04, mc2: 14 }, g], cfg)
  eq(rows.map((r) => r.lo), ["2299cs-A", "2300cs-A"])
  eq(rows.map((r) => [r.mc2, r.mc5]), [[12, 11], [14, 11]])
  eq(rows[0].bad, { metal: false, scale: false, t1: false, t2: false, mc2: false, mc5: false })
  eq(rows[1].bad, { metal: true, scale: true, t1: true, t2: false, mc2: true, mc5: false })
})

test("14. Hai người vô 2 kiện song song: #01 của kiện B, #02 của kiện A", () => {
  const kiens = scan(2)
  const r = good(E.setBoxKiens(start(), kiens, cfg, 1, [{ id: "2299csB", banh: 14 }], at(1) + MIN))
  const A = E.allocate(kiens, r.st, cfg)
  eq([sl(A[0]), sl(A[1])], ["2:14 3:14 4:8", "1:14 4:6 5:14 6:2"])
  // Một thùng 3 kiện, không vượt số bành của thùng
  const k3 = scan(3)
  const m = good(E.setBoxKiens(start(), k3, cfg, 2, [{ id: "2299csB", banh: 5 }, { id: "2299csC", banh: 4 }], at(1)))
  eq(E.kiensInBox(2, k3, m.st, cfg), [{ id: "2299csB", banh: 5 }, { id: "2299csC", banh: 4 }, { id: "2299csA", banh: 5 }])
  eq(E.allocate(k3, m.st, cfg).map((x) => x.reduce((n, y) => n + y.banh, 0)), [36, 36, 36])
  bad(E.setBoxKiens(start(), k3, cfg, 2, [{ id: "2299csB", banh: 10 }, { id: "2299csC", banh: 5 }], at(1)), /14 bành/)
})

test("14b. Đổi thùng của kiện ĐÃ GỬI: không chặn, kiện lấy bù thùng khác, chỉ đổi giờ ra lò", () => {
  const now = at(6) + MIN
  const s = E.autoSend(gate(scan(2), ["2299csA"]), start(), cfg, now)
  eq(s.sent.map((x) => x.id), ["2299csA"])
  const r = good(E.setBoxKiens(s.st, s.kiens, cfg, 1, [{ id: "2299csB", banh: 14 }], now))
  const A = E.allocate(r.kiens, r.st, cfg)
  eq([sl(A[0]), sl(A[1])], ["2:14 3:14 4:8", "1:14 4:6 5:14 6:2"])
  eq(r.retimed, [{ id: "2299csA", exitAt: at(4) }])
})

test("14c. Quét nhầm kiện đã ra bành: quét kiện đúng, gán lại thùng, kiện nhầm xoá được", () => {
  const kiens = scan(2) // 2299A quét nhầm, đúng ra là 2299B
  const now = at(2) + MIN
  eq(E.canDeleteKien(0, kiens, start(), cfg, now), false)
  let st = good(E.setBoxKiens(start(), kiens, cfg, 1, [{ id: "2299csB", banh: 14 }], now)).st
  st = good(E.setBoxKiens(st, kiens, cfg, 2, [{ id: "2299csB", banh: 14 }], now)).st
  eq(E.canDeleteKien(0, kiens, st, cfg, now), true)
  eq(sl(E.allocate([kiens[1]], st, cfg)[0]), "1:14 2:14 3:8")
})

test("15. Bành loại: 1 bành sang lô ngoại lệ (thùng vẫn 14); bỏ phế phẩm thì giảm bành + KL/vỉ", () => {
  const ngoaiLe = { ...scan(1)[0], id: "NL", key: keyOf("12nl"), lo: "12nl", banh: 1, manual: true }
  const kiens = [...gate(scan(2), ["2299csA"]), ngoaiLe]
  const now = at(3)
  eq(E.kienState(2, kiens, start(), cfg, now), "wait") // chưa gán thì không tự lấy bành
  eq(names(kiens, E.pendingGates(kiens, start())), [])
  const r = good(E.setBoxKiens(start(), kiens, cfg, 2, [{ id: "NL", banh: 1 }], now))
  eq(E.kiensInBox(2, kiens, r.st, cfg), [{ id: "NL", banh: 1 }, { id: "2299csA", banh: 13 }])
  eq(sl(E.allocate(kiens, r.st, cfg)[0]), "1:14 2:13 3:9")
  const row = E.f05Rows(r.st, kiens, cfg, {}, E.currentShift(r.st, now), now)[1]
  eq([row.banh, row.lots.map((l) => [l.lo, l.banh])], [14, [["2299cs-A", 13], ["12nl-A", 1]]])
  eq(E.autoSend(kiens, r.st, cfg, now).sent, [{ id: "NL", exitAt: at(2) }])
  const scrap = good(E.setBoxCap(start(), kiens, cfg, 3, 13, now)).st
  const x = E.f05Rows(scrap, kiens, cfg, {}, E.currentShift(scrap, now), now)[2]
  eq([x.banh, x.kgVi], [13, 16.25])
})

test("16. Ca A để 30 thùng, ca B hư máy chỉ ra 15 rồi về, hôm sau ca A quay lại", () => {
  let st = start()
  let kiens = gate(scan(12), ["2299csA", "2300csA", "2301csA"])
  let now = at(30) + MIN
  ;({ st, kiens } = E.autoSend(kiens, st, cfg, now))
  let r = good(E.applyEndShift(st, kiens, cfg, { cut: 30, banh: 14, nextCa: "B", now }))
  now = at(45) + MIN
  good(E.applyEndShift(r.st, r.kiens, cfg, { cut: 45, banh: 14, nextCa: "A", now, confirmMissing: true })) // lô vắt ca: không bắt kiểm lại
  const stop = good(E.setStopReason(good(E.stopNow(r.st, now)).st, { reason: "hu_may", assetId: "MCC-2" })).st
  r = good(E.applyEndShift(stop, r.kiens, cfg, { cut: 45, banh: 14, nextCa: "A", now, confirmMissing: true }))
  const run = good(E.resume(r.st, r.kiens, cfg, now + 12 * 60 * MIN))
  const c = E.compact(run.st, run.kiens, cfg)
  for (const s of [run.st, c.st]) eq([46, 60, 61, 75, 76].map((k) => E.caPhaOf(s, cfg, k)), ["A", "A", "B", "B", "A"])
  eq([E.boxLabel(c.st, 46), E.boxLabel(c.st, 45)], ["#01", "B#15"])
})

test("17. Lò trống đầu mùa: ca A đẩy #01 vào, thùng trống ra không đếm, #01 ra sau đủ 30 lượt", () => {
  const st = E.startEmptyState({ loadAt: T0, dryMs: DRY, ca: "A" }, cfg)
  eq([(E.exitAt(st, 1) - T0) / MIN, E.inAt(st, cfg, 1), E.exitedCount(st, T0 + 200 * MIN)], [285, T0, 0])
  eq(E.emptyBoxWarning([], st, cfg, T0 + 100 * MIN).kind, "soon")
  const p = pause(st, [], T0 + 100 * MIN, T0 + 130 * MIN).st // ngưng lúc đang nạp cũng dời giờ ra
  eq((E.exitAt(p, 1) - T0) / MIN, 315)
})

test("18. Tắt lò hết mùa: gửi phần đã ra, bỏ phần chưa ra", () => {
  const now = at(12) + MIN
  const s = E.autoSend(gate(scan(7), ["2299csA", "2300csA"]), start(), cfg, now)
  const r = good(E.applyEndShift(s.st, s.kiens, cfg, { cut: 12, banh: 14, nextCa: null, now }))
  eq(r.kiens.map((k) => k.banh), [36, 36, 36, 36, 24])
  eq(r.kiens.every((k) => k.sentAt), true)
  eq(r.dropped, ["2300csB", "2300csC"])
})

test("19. Rút gọn lịch sử qua nhiều ca không đổi giờ, nhãn, ca phả, phân bổ", () => {
  let st = start()
  let kiens = []
  let n = 0
  const cas = ["B", "C", "A", "B"]
  for (let c = 0; c < 4; c++) {
    const end = 40 * (c + 1)
    if (c === 1) ({ st, kiens } = pause(st, kiens, at(50), at(50) + 60 * MIN))
    if (c === 2) st = E.changeDry(st, 10 * MIN, E.exitAt(st, 95))
    const m = Math.ceil((end * 14 - n * 36) / 36) + 1
    const p = { ca: st.ca, shiftIdx: st.shiftIdx, scanShiftIdx: st.shiftIdx }
    kiens = [...kiens, ...scan(m, p, n)]
    n += m
    kiens = kiens.map((k) => (k.gateAt ? k : { ...k, gateAt: T0 }))
    st = good(E.adjustTime(st, kiens, cfg, end - 5, c % 2 ? -20_000 : 30_000, E.exitAt(st, end - 6) + MIN)).st
    const now = E.exitAt(st, end)
    ;({ st, kiens } = E.autoSend(kiens, st, cfg, now))
    const r = good(E.applyEndShift(st, kiens, cfg, { cut: end, banh: 9, nextCa: cas[c], now }))
    n -= r.dropped.length
    ;({ st, kiens } = r)
    // Ca sau quét lại phần kiện vắt
    const back = E.heldKiens(kiens, st, cfg).map((h) => ({
      id: `${h.lo}${h.kien}~${c}`, key: keyOf(h.lo), lo: h.lo, kien: h.kien, banh: h.banh, ca: st.ca, shiftIdx: st.shiftIdx, scanShiftIdx: st.shiftIdx, gateAt: T0,
    }))
    assert.equal(back.length, 1)
    if (c < 3) kiens = [...kiens, ...back]
  }
  const c = E.compact(st, kiens, cfg)
  assert.ok(c.kiens.length < kiens.length / 2, "phải nhẹ đi")
  const see = (s, k) => [160, 161, 175, 190, 200].map((b) => [E.exitAt(s, b), E.inAt(s, cfg, b), E.boxLabel(s, b), E.caPhaOf(s, cfg, b), E.kiensInBox(b, k, s, cfg)])
  eq(see(c.st, c.kiens), see(st, kiens))
  eq(E.previousShift(c.st), E.previousShift(st))
  eq(E.phase(c.st, E.exitAt(st, 170)).toFixed(4), "170.0000")
})

test("20. Thùng nhiều chủng loại: 10 CSR10 + 2 CSR20 + 2 ngoại lệ, mỗi kiện chỉ tính đúng bành của nó", () => {
  const base = scan(2)
  const other = (lo, banh) => ({ key: keyOf(lo, "CSR20"), lo, kien: "A", banh })
  const drafts = { c20: other("12cs", 2), nl: other("7nl", 2), x: other("8nl", 1) }
  let s = { st: start(), kiens: base }
  const ctx = { cfg, qc: {}, gates: [], drafts }
  for (const id of ["c20", "nl"]) s = good(O.applyOp(s, { t: "manual", id, box: 1 }, ctx, at(1))).after
  const inBox = () => Object.fromEntries(E.kiensInBox(1, s.kiens, s.st, cfg).map((x) => [x.id, x.banh]))
  eq(inBox(), { "2299csA": 10, c20: 2, nl: 2 })
  eq(sl(E.allocate(s.kiens, s.st, cfg)[0]), "1:10 2:14 3:12") // 4 bành còn lại tự sang thùng sau
  eq(sl(E.allocate(s.kiens, s.st, cfg)[1]), "3:2 4:14 5:14 6:6")
  const row = E.f05Rows(s.st, s.kiens, cfg, {}, E.currentShift(s.st, at(1)), at(1))[0]
  eq([row.banh, row.kgVi, row.lots.length, row.lots.reduce((n, x) => n + x.banh, 0)], [14, 17.5, 3, 14])
  eq(E.autoSend(s.kiens, s.st, cfg, at(2)).sent.map((x) => x.id), ["c20", "nl"])
  // Lô thứ 4 trong cùng thùng; giảm bành thùng thì bớt kiện chính, không bớt lô khác
  s = good(O.applyOp(s, { t: "manual", id: "x", box: 1 }, ctx, at(1))).after
  eq(inBox(), { "2299csA": 9, c20: 2, nl: 2, x: 1 })
  s = good(O.applyOp(s, { t: "box", box: 1, cap: 12 }, ctx, at(1))).after
  eq(inBox(), { "2299csA": 7, c20: 2, nl: 2, x: 1 })
})

test("21a. Bù giờ +30″ / −20″ tại #15: thùng trước đứng yên, thùng sau tịnh tiến, giờ vào lò theo", () => {
  const adj = (st, box, ms, now) => E.adjustTime(st, [], cfg, box, ms, now)
  for (const ms of [30_000, -20_000]) {
    const { st } = good(adj(start(), 15, ms, at(14) + MIN))
    eq([1, 14, 15, 16, 40].map((k) => E.exitAt(st, k) - at(k)), [0, 0, ms, ms, ms])
    eq([E.inAt(st, cfg, 44) - at(14), E.inAt(st, cfg, 45) - at(15)], [0, ms])
    for (let k = 10; k <= 20; k++) {
      const e = E.exitAt(st, k)
      assert.ok(Math.abs(E.phase(st, e) - k) < 1e-5, `phase #${k}`)
      eq([E.exitedCount(st, e - 2), E.exitedCount(st, e)], [k - 1, k])
    }
    const mid = E.phase(st, E.exitAt(st, 14) + (DRY + ms) / 2)
    assert.ok(Math.abs(mid - 14.5) < 1e-5, "xe chạy đều trong lượt được bù")
  }
  // Bù tại thùng vừa ra: cộng dồn, về 0 thì bỏ
  const now = at(15) + MIN
  let { st } = good(adj(start(), 15, 30_000, now))
  ;({ st } = good(adj(st, 15, -10_000, now)))
  eq(E.exitAt(st, 16) - at(16), 20_000)
  eq(good(adj(st, 15, -20_000, now)).st.adjusts, [])
  // Hai mốc cộng nhau; ghi vào F05 đúng dòng
  st = good(adj(st, 16, -5_000, now)).st
  eq([15, 16, 17].map((k) => E.exitAt(st, k) - at(k)), [20_000, 15_000, 15_000])
  eq(E.f05Rows(st, [], cfg, {}, { shiftIdx: 1, ca: "A", base: 0, to: 17 }, at(18)).slice(13).map((r) => r.buGiay), [undefined, 20, -5, undefined])
})

test("21b. Bù giờ: chặn thùng cũ, thùng xa, quá mức, lò dừng; ngưng / đổi nhịp sau đó vẫn đúng", () => {
  const now = at(15) + MIN
  bad(E.adjustTime(start(), [], cfg, 14, 1000, now), /vừa ra hoặc sắp ra/)
  bad(E.adjustTime(start(), [], cfg, 17, 1000, now), /vừa ra hoặc sắp ra/)
  bad(E.adjustTime(start(), [], cfg, 16, 290_000, now), /±285/)
  bad(E.adjustTime(good(E.stopNow(start(), now)).st, [], cfg, 16, 1000, now), /đang dừng/)
  const st = good(E.adjustTime(start(), [], cfg, 16, 30_000, now)).st
  const p = pause(st, [], now + MIN, now + 11 * MIN).st
  eq([15, 16, 20].map((k) => E.exitAt(p, k) - at(k)), [0, 10 * MIN + 30_000, 10 * MIN + 30_000])
  const c = E.changeDry(st, 10 * MIN, E.exitAt(st, 20))
  eq([20, 21].map((k) => E.exitAt(c, k)), [at(20) + 30_000, at(20) + 30_000 + 10 * MIN])
  // Kiện đã gửi trước đó không đổi giờ
  const s = E.autoSend(gate(scan(5), ["2299csA", "2300csA"]), start(), cfg, now)
  eq(good(E.adjustTime(s.st, s.kiens, cfg, 16, -30_000, now)).retimed, [])
})

test("22. Huỷ ca bật nhầm: chỉ khi chưa có thùng ra, chưa gửi, không giữ bành ca trước", () => {
  const empty = E.startEmptyState({ loadAt: T0, dryMs: DRY, ca: "A" }, cfg)
  good(E.canCancelShift(scan(2), empty, T0 + 60 * MIN))
  bad(E.canCancelShift([], start(), at(1)), /đã có thùng/)
  bad(E.canCancelShift([{ ...scan(1)[0], sentAt: T0 }], start(), T0), /đã có kiện gửi/)
  const r = endAt12()
  bad(E.canCancelShift(r.kiens, r.st, at(12) + MIN), /chia từ ca trước/)
})

/** Lò tới lúc thùng #15 ra: 2299A–D (hết ở #11), 2300A #11:10 #12:14 #13:12, 2300B #13:2 #14:14 #15:14 #16:6 */
function endAt15(banh, n = 6, gates = ["2299csA", "2300csA"]) {
  const now = at(15) + MIN
  const s = E.autoSend(gate(scan(n), gates), start(), cfg, now)
  return { now, ...good(E.applyEndShift(s.st, s.kiens, cfg, { cut: 15, banh, nextCa: "B", now })) }
}

test("23. Chốt ca giữa thùng #15 (12 + 2): ca A chỉ gửi phần mình, ca B quét lại đúng 2 bành vào #15", () => {
  const { st, kiens, now, dropped } = endAt15(12)
  const b = kiens.find((k) => k.id === "2300csB")
  eq([b.banh, b.ca, !!b.sentAt, kiens.some((k) => k.shiftIdx === 2)], [28, "A", true, false])
  eq(dropped, ["2300csC"].filter((id) => scan(6).some((k) => k.id === id)))
  eq(E.heldKiens(kiens, st, cfg).map((h) => [h.banh, h.boxes]), [[8, [15, 16]]])
  eq(E.kiensInBox(15, kiens, st, cfg).pop(), { id: null, banh: 2, due: `${keyOf("2300cs")}|B` })
  const r = again("2300csB", 8)
  eq(sl(E.allocate([...kiens, r], st, cfg).pop()), "15:2 16:6")
  eq(E.heldKiens([...kiens, r], st, cfg), [])
  // Phần còn lại trọn trong #15 thì quét xong là gửi được ngay
  const full = endAt15(12, 6)
  const only = { ...again("2300csB", 2) }
  eq(E.kienState(full.kiens.length, [...full.kiens, only], full.st, cfg, now), "ready")
  const sent = E.autoSend([...full.kiens, only], full.st, cfg, now)
  eq(sent.sent, [{ id: "2300csB'", exitAt: at(15) }])
  eq(E.kiensInBox(15, sent.kiens, sent.st, cfg).map((x) => [x.id, x.banh]), [["2300csB", 12], ["2300csB'", 2]])
  eq(E.kiensInBox(16, sent.kiens, sent.st, cfg), [{ id: null, banh: 6, due: `${keyOf("2300cs")}|B` }])
})

test("24. Quét lại MUỘN, sau kiện khác, vẫn vào đúng chỗ; kiện khác không chiếm chỗ giữ", () => {
  const { st, kiens } = endAt15(12)
  const c = { ca: "B", shiftIdx: 2, scanShiftIdx: 2 }
  const list = [...kiens, ...scan(2, c, 6), again("2300csB", 8)]
  const A = E.allocate(list, st, cfg)
  eq([sl(A[A.length - 3]), sl(A[A.length - 1])], ["16:8 17:14 18:14", "15:2 16:6"])
  // Đổi thùng #16 bằng tay khi chưa quét lại: chỗ giữ chỉ còn phần vừa thùng
  const early = [...kiens, ...scan(1, c, 6)]
  const r = good(E.setBoxKiens(st, early, cfg, 16, [{ id: "2300csC", banh: 12 }], at(16)))
  eq(E.kiensInBox(16, r.kiens, r.st, cfg), [{ id: "2300csC", banh: 12 }, { id: null, banh: 2, due: `${keyOf("2300cs")}|B` }])
})

test("25. Ca B không quét lại: chốt ca B báo thiếu bành; xác nhận ⇒ bỏ trống, phần sau mốc còn giữ cho ca C", () => {
  const { st, kiens } = endAt15(12)
  const now = at(16) + MIN
  const c = { ca: "B", shiftIdx: 2, scanShiftIdx: 2 }
  const list = [...kiens, ...scan(1, c, 6)] // 2300C: #16:8 #17:14 #18:14
  eq(E.endShiftPlan(16, 14, list, st, cfg, now).missing, 8)
  eq(E.endShiftPlan(15, 14, list, st, cfg, now).missing, 2)
  const p = { cut: 15, banh: 14, nextCa: "C", now }
  bad(E.applyEndShift(st, list, cfg, { ...p, cut: 16, banh: 10 }), /8 bành/)
  const r = good(E.applyEndShift(st, list, cfg, { ...p, cut: 16, banh: 14, confirmMissing: true }))
  eq(r.st.pins[15].map((x) => [x.id, x.banh, x.due]), [["2300csB", 12, undefined], [null, 2, undefined]])
  eq(E.heldKiens(r.kiens, r.st, cfg).map((h) => [h.lo + h.kien, h.banh, h.boxes]), [["2300csC", 28, [17, 18]]])
})

test("26. KT kiện đầu lô vắt 2 ca theo số nhiều: 24/12 và 18/18 ca trước kiểm (kiểm sớm được), 12/24 ca sau kiểm", () => {
  // 2300A: #11:10 #12:14 #13:12 — chốt #12 lấy n bành ⇒ ca A có 10 + n
  const now = at(12) + MIN
  const s = E.autoSend(gate(scan(5), ["2299csA"]), start(), cfg, now)
  const end = (cut, banh) => E.applyEndShift(s.st, s.kiens, cfg, { cut, banh, nextCa: "B", now })
  bad(end(12, 14), /2300cs-A/) // 24 / 12
  bad(end(12, 8), /2300cs-A/) // 18 / 18
  const less = good(end(12, 2)) // 12 / 24
  const list = [...less.kiens, again("2300csA", 24)]
  eq(names(list, E.pendingGates(list, less.st)), ["2300csA'"])
  // Kiểm sớm khi kiện chưa ra hết
  const G = { by: "x", fe: true, nonfe: true, sus: true, kg: 35, t1: 115, t2: 112, refT1: 115, refT2: 112, mc2: 12, mc5: 11, dryMs: DRY }
  const op = { t: "gate", kienId: "2300csA", gate: G }
  const ctx = { cfg, qc: {}, gates: [] }
  eq(E.kienState(4, s.kiens, s.st, cfg, now), "wait")
  bad(O.applyOp(s, op, ctx, at(11) + MIN), /không còn chờ/) // mới ra 10 / 36
  const g = good(O.applyOp(s, op, ctx, now))
  eq([g.gates[0].key, g.gates[0].kien], [keyOf("2300cs"), "A"])
  const r = good(E.applyEndShift(g.after.st, g.after.kiens, cfg, { cut: 12, banh: 14, nextCa: "B", now }))
  const next = [...r.kiens, again("2300csA", 12)]
  eq(E.pendingGates(next, r.st), [])
  // Đã kiểm sớm: ngưng lùi được qua các thùng sau mốc nửa kiện, không lùi về trước đó. 2299B: #03:6 #04:14 #05:14 #06:2
  const early = gate(scan(2), ["2299csB"])
  bad(E.lateStop(start(), early, cfg, 3, at(5) + MIN), /đã kiểm/)
  good(E.lateStop(start(), early, cfg, 4, at(5) + MIN))
})

test("27. 12cs CSR10 và 12cs CSR20 là 2 lô: mỗi lô KT 1 lần, chỗ giữ không lẫn", () => {
  const k = (csr, id, p = {}) => ({ ...scan(1)[0], id, key: keyOf("12cs", csr), lo: "12cs", ...p })
  const list = [k("CSR10", "a"), k("CSR20", "b"), k("CSR10", "c", { kien: "B" })]
  eq(names(list, E.pendingGates(list, start())), ["a", "b"])
  eq(names(list, E.pendingGates(list, { gated: [keyOf("12cs")] })), ["b"])
  eq(E.lotKey(" CSR10 ", "12CS/26"), E.lotKey("csr10", "12cs/26"))
  assert.notEqual(E.lotKey("CSR10", "12cs/26"), E.lotKey("CSR10", "12cs/25"))
  const st = { ...start(), pins: { 1: [{ id: null, banh: 5, due: `${keyOf("12cs")}|A` }] } }
  eq(E.allocate([list[1]], st, cfg)[0][0], { box: 1, banh: 9 })
  eq(E.allocate([list[1], list[0]], st, cfg)[1][0], { box: 1, banh: 5 })
})

test("28. Chốt MUỘN: kiện đã ra lò trọn sau mốc (chưa gửi) vẫn chuyển sang ca sau, không phải quét lại", () => {
  const now = at(16) + MIN
  const s = E.autoSend(gate(scan(6), ["2299csA"]), start(), cfg, now) // 2300A chưa KT nên chưa gửi, 2300B hết ở #16
  const r = good(E.applyEndShift(s.st, s.kiens, cfg, { cut: 11, banh: 4, nextCa: "B", now }))
  eq(r.plan.b.map((x) => [s.kiens[x.i].id, x.banh, x.rescan]), [["2300csA", 36, false], ["2300csB", 36, false]])
  eq(E.heldKiens(r.kiens, r.st, cfg), [])
  eq(names(r.kiens, E.pendingGates(r.kiens, r.st)), ["2300csA"])
})

const ctxOf = () => ({ cfg, qc: {}, gates: [] })

test("29. Số bành mặc định từ thùng #3 trở đi: 15; thùng sửa riêng và thùng trước giữ nguyên; qua ca sau vẫn áp", () => {
  const s = { st: { ...start(), caps: { 6: 12 } }, kiens: scan(2) }
  const now = at(3) + MIN
  const r = good(O.applyOp(s, { t: "box", box: 3, cap: 15, rest: true }, ctxOf(), now)).after
  eq([1, 2, 3, 4, 5, 6, 7, 99].map((b) => E.capOf(r.st, cfg, b)), [14, 14, 15, 15, 15, 12, 15, 15])
  eq(r.st.edited, [3])
  // Đặt lại từ #5: 13, mốc #3 vẫn còn cho #4
  const r2 = good(O.applyOp(r, { t: "box", box: 5, cap: 13, rest: true }, ctxOf(), at(4) + MIN)).after
  eq([3, 4, 5, 7].map((b) => E.capOf(r2.st, cfg, b)), [15, 15, 13, 13])
  // Bấm "áp dụng" mà không đổi số vẫn thành mặc định
  const r3 = good(O.applyOp({ st: { ...start(), caps: { 3: 15 } }, kiens: [] }, { t: "box", box: 3, cap: 15, rest: true }, ctxOf(), now)).after
  eq(E.capOf(r3.st, cfg, 4), 15)
  bad(O.applyOp(s, { t: "box", box: 2, cap: 15, rest: true }, ctxOf(), now), /khoá/)
  // Thùng sau đã gán tay 14 bành, đặt mặc định 10 ⇒ thùng đó giữ 14
  const p = { ...start(), pins: { 5: [{ id: "2299csA", banh: 14 }] } }
  const r4 = good(E.setBoxCap(p, scan(1), cfg, 3, 10, now, true)).st
  eq([3, 4, 5, 6].map((b) => E.capOf(r4, cfg, b)), [10, 10, 14, 10])
  // Rút gọn lịch sử: mốc đang áp dụng không mất
  const old = { ...r2.st, lockTo: 45, base: 45, shiftIdx: 3, closed: [{ shiftIdx: 1, ca: "A", base: 0, to: 10 }, { shiftIdx: 2, ca: "B", base: 10, to: 45 }] }
  const c = E.compact(old, [], cfg).st
  eq([c.originBox, c.capFrom, E.capOf(c, cfg, 11), E.capOf(c, cfg, 50)], [10, [{ box: 5, banh: 13 }], 13, 13])
})

test("30. Chốt ca xong lò chờ ca sau NHẬN: chưa nhận thì chỉ dừng / chạy được", () => {
  const { st, kiens, now } = endAt15(12)
  eq([st.ca, st.wait, E.isStopped(st)], ["B", { from: now }, false])
  const s = { st, kiens }
  bad(O.applyOp(s, { t: "box", box: 16, cap: 13 }, ctxOf(), now), /chưa nhận lò/)
  bad(O.applyOp(s, { t: "end_shift", cut: 16, banh: 14, nextCa: "C", confirmMissing: true }, ctxOf(), at(16) + MIN), /chưa nhận lò/)
  // Lò chạy suốt lúc chờ: thùng #16, #17 ra lò thuộc ca B, nhận xong mới thao tác
  const t2 = at(17) + MIN
  const r = good(O.applyOp(s, { t: "receive", ca: "B", halt: null, run: true }, ctxOf(), t2)).after
  eq([r.st.wait, E.exitedCount(r.st, t2), E.exitAt(r.st, 17)], [null, 17, at(17)])
  good(O.applyOp(r, { t: "box", box: 17, cap: 13 }, ctxOf(), t2))
  bad(O.applyOp(r, { t: "receive", ca: "B", halt: null, run: true }, ctxOf(), t2), /đã nhận/)
  // Ca khác vào nhận: được khi chưa có kiện, không được là ca vừa chốt
  const c = good(E.receiveShift(st, kiens, cfg, { ca: "C", halt: null, run: true, now: t2 })).st
  eq([c.ca, c.splits.at(-1).caB, E.boxLabel(c, 16)], ["C", "C", "#02"])
  bad(E.receiveShift(st, kiens, cfg, { ca: "A", halt: null, run: true, now: t2 }), /khác ca/)
  bad(E.receiveShift(st, [...kiens, again("2300csB", 8)], cfg, { ca: "C", halt: null, run: true, now: t2 }), /đã có kiện/)
})

test("31. Dừng lò lúc giao ca, hoặc lò đã ngưng mà không ai bấm: giờ ra lò dời đúng khoảng nghỉ", () => {
  const now = at(15) + MIN
  const s = E.autoSend(gate(scan(6), ["2299csA", "2300csA"]), start(), cfg, now)
  const e = good(E.applyEndShift(s.st, s.kiens, cfg, { cut: 15, banh: 14, nextCa: "B", now, stop: true }))
  const back = now + 40 * MIN
  eq([E.isStopped(e.st), E.exitedCount(e.st, back), e.st.stops.at(-1).reason], [true, 15, "cho_ca"])
  const r = good(E.receiveShift(e.st, e.kiens, cfg, { ca: "B", halt: null, run: true, now: back })).st
  eq([E.isStopped(r), E.exitAt(r, 16)], [false, at(16) + 40 * MIN])
  // Nhận ca nhưng chưa chạy
  eq(E.isStopped(good(E.receiveShift(e.st, e.kiens, cfg, { ca: "B", halt: null, run: false, now: back })).st), true)
  // Không ai bấm dừng: app tưởng đã ra tới #19
  const f = good(E.applyEndShift(s.st, s.kiens, cfg, { cut: 15, banh: 14, nextCa: "B", now }))
  const all = good(E.receiveShift(f.st, f.kiens, cfg, { ca: "B", halt: "all", run: true, now: back })).st
  eq([E.exitedCount(all, back), E.exitAt(all, 16)], [15, at(16) + 40 * MIN])
  const from17 = good(E.receiveShift(f.st, f.kiens, cfg, { ca: "B", halt: 17, run: true, now: back })).st
  eq([E.exitedCount(from17, back), E.exitAt(from17, 17), E.exitAt(from17, 18) - back], [17, at(17), DRY])
  // Lò ngưng ngay sau giao ca, chưa thùng nào ra: #16 vẫn nằm trong lò dù mạng chậm vài giây
  eq(E.exitedCount(all, back + 5000), 15)
  bad(E.receiveShift(f.st, f.kiens, cfg, { ca: "B", halt: 15, run: true, now: back }), /ca trước/)
  // Tắt lò hết mùa: không chờ ai
  eq(good(E.applyEndShift(s.st, s.kiens, cfg, { cut: 15, banh: 14, nextCa: null, now })).st.wait, null)
  bad(E.applyEndShift(s.st, s.kiens, cfg, { cut: 14, banh: 14, nextCa: null, now }), /vừa ra/)
  bad(E.applyEndShift(s.st, s.kiens, cfg, { cut: 15, banh: 10, nextCa: null, now }), /vừa ra/)
})

test("37. Đổi ca, tắt lò: 30 thùng nằm lại giữ đúng giờ vào lò và ca phả ở phiên sau", () => {
  const now = at(15) + MIN
  const s = E.autoSend(gate(scan(6), ["2299csA", "2300csA"]), start(), cfg, now)
  const r = good(O.applyOp(s, { t: "end_shift", cut: 15, banh: 14, nextCa: null, confirmMissing: true, keep: true }, { cfg, qc: {}, gates: [] }, now))
  eq([r.close, r.kind], [true, "close"])
  const { commit } = K.buildCommit({ before: s, after: r.after, cfg, ngaySx: "2026-12-28", newId: () => "n", maxPerKien: () => 36, kind: r.kind, clientId: "c", clientAt: now, shift: r.shift, close: r.close })
  const left = E.leftInOven(commit.state, cfg)
  eq(left.length, cfg.soThung)
  eq(left.map((x) => x.vao), left.map((_, i) => E.inAt(s.st, cfg, 16 + i)))
  eq([left[0].ca, left[14].ca, left[15].ca, left[29].ca], [E.caPhaOf(s.st, cfg, 16), E.caPhaOf(s.st, cfg, 30), "A", "A"])
  const first = now + 24 * 60 * MIN
  const n = E.startState({ firstExit: first, dryMs: DRY, ca: "B", prevCa: "A", left })
  eq([E.exitedCount(n, first - 1), E.exitedCount(n, first), E.boxLabel(n, 1)], [0, 1, "#01"])
  eq([E.inAt(n, cfg, 1), E.inAt(n, cfg, 30), E.inAt(n, cfg, 31)], [left[0].vao, left[29].vao, first])
  eq([E.caPhaOf(n, cfg, 30), E.caPhaOf(n, cfg, 31)], ["A", "B"])
})

test("32. Sửa số bành kiện chưa gửi: kiện sau tự dồn / lùi; kiện đã gửi bị chặn", () => {
  const kiens = scan(3)
  const r = good(E.setKienBanh(start(), kiens, cfg, "2299csA", 30))
  eq(E.allocate(r.kiens, r.st, cfg).slice(0, 2).map(sl), ["1:14 2:14 3:2", "3:12 4:14 5:10"])
  const pinned = good(E.setBoxKiens(start(), kiens, cfg, 1, [{ id: "2299csC", banh: 14 }], at(1)))
  const p = good(E.setKienBanh(pinned.st, pinned.kiens, cfg, "2299csC", 6))
  eq(E.kiensInBox(1, p.kiens, p.st, cfg).map((x) => [x.id, x.banh]), [["2299csC", 6], ["2299csA", 8]])
  bad(E.setKienBanh(start(), kiens, cfg, "2299csA", 0), /từ 1/)
  bad(E.setKienBanh(start(), [{ ...kiens[0], sentAt: 1 }], cfg, "2299csA", 30), /đã gửi/)
})

/* ── Cúp điện ── */
const cut = (st, from) => good(E.setStopReason(good(E.stopNow(st, from)).st, { reason: "mat_dien" })).st
const RUN = 6.5 * MIN // #6 đã chạy 6:30 thì cúp

test("33. Cúp điện 3′ khi thùng đã sấy 6:30 ⇒ đủ 9:30: ra ngay lúc bấm, thùng sau đủ 1 lượt", () => {
  const kiens = scan(3)
  const from = at(5) + RUN
  const st = cut(start(), from)
  const R = from + 3 * MIN
  eq(E.powerBack(st, R), { box: 6, dried: RUN, paused: 3 * MIN, need: DRY, left: 0 })
  eq(E.powerBack(st, from + 2 * MIN).left, MIN)
  eq(E.powerBack(good(E.setStopReason(st, REASON)).st, R), null)
  const r = good(E.resume(st, kiens, cfg, R)).st
  eq([5, 6, 7].map((k) => E.exitAt(r, k)), [at(5), R + 1, R + 1 + DRY])
  eq([E.exitedCount(r, R + 500), E.pushByHand(r, R + 500)], [6, null])
  assert.ok(Math.abs(E.phase(r, R + 1 + DRY / 2) - 6.5) < 1e-4)
  // Cúp 5 giờ, hoặc cúp đúng lúc thùng trước vừa ra: vẫn chỉ 1 thùng ra
  for (const f of [from, at(5)]) {
    const late = good(E.resume(cut(start(), f), kiens, cfg, f + 300 * MIN)).st
    eq([6, 7].map((k) => E.exitAt(late, k) - f - 300 * MIN), [1, 1 + DRY])
  }
  const f05 = E.f05Rows(r, kiens, cfg, {}, { shiftIdx: 1, ca: "A", base: 0, to: 7 }, R + 2 * DRY)
  eq([f05[5].buGiay, f05[5].stops.length, f05[6].stops.length], [undefined, 1, 0])
})

test("34. Cúp ngắn: còn thiếu bao nhiêu thì đếm tiếp bấy nhiêu, nhắc bấm tay; cúp lần 2 cộng dồn", () => {
  const from = at(5) + RUN
  const R = from + MIN
  const r = good(E.resume(cut(start(), from), [], cfg, R)).st
  eq([E.exitAt(r, 6), E.pushByHand(r, R), E.pushByHand(r, R + 2 * MIN)], [R + 2 * MIN, 6, null])
  let last = 0
  for (let x = at(5); x <= at(8); x += 5000) { const p = E.phase(r, x); assert.ok(p >= last - 1e-9); last = p }
  // Chạy thêm 30″ lại cúp 45″
  const c2 = cut(r, R + 0.5 * MIN)
  const R2 = R + 1.25 * MIN
  const pb = E.powerBack(c2, R2)
  eq([Math.round(pb.dried), pb.paused, Math.round(pb.left)], [8 * MIN, 0.75 * MIN, 0.75 * MIN])
  const r2 = good(E.resume(c2, [], cfg, R2)).st
  eq([E.exitAt(r2, 6), E.exitAt(r2, 7)], [R2 + 0.75 * MIN, R2 + 0.75 * MIN + DRY])
  // Bù tay sau đó không bị giới hạn bởi phần cúp điện, F05 chỉ in phần bù tay
  const long = good(E.resume(cut(start(), at(5) + MIN), [], cfg, at(5) + 8 * MIN)).st
  const a = good(E.adjustTime(long, [], cfg, 6, 30_000, at(5) + 8 * MIN)).st
  eq(E.exitAt(a, 6), at(6) + 30_000)
  eq(E.f05Rows(a, [], cfg, {}, { shiftIdx: 1, ca: "A", base: 0, to: 6 }, at(7))[5].buGiay, 30)
})

test("35. Cúp điện: đổi thời gian sấy, kiện đã gửi tính lại giờ, lò trống đầu mùa, mất mạng gửi lại", () => {
  const slow = E.changeDry(start(), 12 * MIN, at(5)) // #6 cần 12′
  const from = at(5) + 6 * MIN
  const r = good(E.resume(cut(slow, from), [], cfg, from + 2 * MIN)).st
  eq(E.exitAt(r, 6), from + 6 * MIN)
  const { st, now, kiens } = at34()
  const back = good(E.setStopReason(good(E.lateStop(st, kiens, cfg, 30, now)).st, { reason: "mat_dien" })).st
  const R = now + 30 * MIN
  eq(good(E.resume(back, kiens, cfg, R)).retimed, [{ id: "2301csD", exitAt: R + 1 }]) // #31 nằm chờ đủ giờ
  const empty = E.startEmptyState({ loadAt: T0, dryMs: DRY, ca: "A" }, cfg)
  const e = cut(empty, T0 + 2.5 * DRY)
  eq(E.powerBack(e, T0 + 2.5 * DRY + MIN).box, -26)
  const er = good(E.resume(e, [], cfg, T0 + 2.5 * DRY + MIN)).st
  assert.ok(Math.abs(E.exitAt(er, 1) - (T0 + 30 * DRY)) <= 1) // cúp 1′, bù đúng 1′
  // Điện thoại áp trước, máy chủ áp lại cùng giờ bấm ⇒ cùng kết quả
  const s = { st: cut(start(), at(5) + RUN), kiens: [] }
  const c = { cfg, qc: {}, gates: [] }
  eq(O.applyOp(s, { t: "resume" }, c, at(6)), O.applyOp(JSON.parse(JSON.stringify(s)), { t: "resume" }, c, at(6)))
})

test("36. Quyền: trực ca / người quét / ban giám đốc / người ngoài", () => {
  const st = start()
  const out = A.NO_ACCESS
  const truc = { boss: false, cas: ["A"], mine: ["k1"] }
  const boss = { boss: true, cas: [], mine: [] }
  for (const op of [{ t: "stop" }, { t: "resume" }, { t: "box", box: 1 }, { t: "adjust", box: 1, ms: 1000 }, { t: "end_shift" }, { t: "gate" }, { t: "late_stop", box: 1 }]) {
    eq([out, truc, boss, { ...truc, cas: ["B"] }].map((a) => A.denyOp(a, st, op) == null), [false, true, true, false], op.t)
  }
  eq([out, truc, boss].map((a) => A.denyOp(a, st, { t: "delete_kien", id: "k1" }) == null), [false, true, true])
  eq(A.denyOp(truc, st, { t: "delete_kien", id: "k2" }) == null, false) // trực ca nhưng không quét kiện này
  // Chờ ca B nhận: ca A chỉ còn dừng / chạy, ca B nhận
  const w = { ...st, ca: "B", shiftIdx: 2, wait: { from: T0 }, closed: [{ shiftIdx: 1, ca: "A", base: 0, to: 5 }] }
  const b = { boss: false, cas: ["B"], mine: [] }
  eq([A.denyOp(truc, w, { t: "stop" }), A.denyOp(b, w, { t: "stop" }), A.denyOp(b, w, { t: "receive", ca: "B" })], [null, null, null])
  eq([A.denyOp(truc, w, { t: "receive", ca: "B" }), A.denyOp(b, w, { t: "receive", ca: "C" })].map(Boolean), [true, true])
})

test("37. Thời gian xích: không có = y hệt cũ; 30″ cộng vào mọi lượt; thời gian sấy in ra không đổi", () => {
  const p0 = start({ pushMs: 0 })
  eq([1, 2, 70].map((k) => E.exitAt(p0, k)), [1, 2, 70].map(at))
  const P = 30_000
  const s = E.startState({ firstExit: T0 + DRY + P, dryMs: DRY, pushMs: P, ca: "A", prevCa: "C" })
  eq([1, 70].map((k) => E.exitAt(s, k)), [T0 + DRY + P, T0 + 70 * (DRY + P)])
  eq([E.currentDryMs(s), E.currentPushMs(s), E.currentPitch(s)], [DRY, P, DRY + P])
  eq(E.exitedCount(s, T0 + 10 * DRY), 9) // cũ tính là 10
  eq(E.exitAt(E.changeDry(s, 12 * MIN, E.exitAt(s, 5)), 6), E.exitAt(s, 5) + 12 * MIN + P) // đổi giờ sấy giữ giờ xích
  const e = E.startEmptyState({ loadAt: T0, dryMs: DRY, pushMs: P, ca: "A" }, cfg)
  eq(E.exitAt(e, 1), T0 + 30 * (DRY + P))
})

test("38. Đổi thời gian xích giữa ca: áp từ thùng kế, thùng đã ra đứng yên, qua lần dừng / cúp điện / bù giờ / gọn lịch sử", () => {
  const s = start({ pushMs: 0 })
  const now = at(5) + 3 * MIN
  const r = good(E.setPush(s, 45_000, now)).st
  eq([5, 6, 7].map((k) => E.exitAt(r, k)), [at(5), at(6) + 45_000, at(7) + 90_000])
  const r2 = good(E.setPush(r, 20_000, now + MIN)).st
  eq([5, 6].map((k) => E.exitAt(r2, k)), [at(5), at(6) + 20_000])
  eq(r2.dry.length, 2)
  const slow = good(E.setPush(E.changeDry(s, 12 * MIN, at(5) + MIN), 30_000, now)).st // giờ sấy vừa đổi trong lượt này
  assert.ok(E.exitAt(slow, 7) - E.exitAt(slow, 6) === 12 * MIN + 30_000)
  const paused = pause(r, [], now, now + 10 * MIN).st
  eq(E.exitAt(paused, 6), at(6) + 45_000 + 10 * MIN)
  const adj = good(E.adjustTime(r, [], cfg, 6, 20_000, now)).st
  eq(E.exitAt(adj, 6), at(6) + 65_000)
  let last = 0
  for (let x = at(4); x <= at(9); x += 7000) { const p = E.phase(r, x); assert.ok(p >= last - 1e-9); last = p }
  for (const v of [-1, 90_001, 1.5]) bad(E.setPush(s, v, now), /Thời gian xích/)
  const e = E.startEmptyState({ loadAt: T0, dryMs: DRY, pushMs: 0, ca: "A" }, cfg)
  assert.ok(Math.abs(E.exitAt(good(E.setPush(e, 30_000, T0 + 2.5 * DRY)).st, 1) - (T0 + 30 * DRY + 28 * 30_000)) <= 2)
  const op = O.applyOp({ st: s, kiens: [] }, { t: "push", ms: 30_000 }, { cfg, qc: {}, gates: [] }, now)
  eq([op.ok, op.kind], [true, "adjust"])
})

test("39. Xoá kiện đã gửi ở Thành phẩm: kiện khác giữ nguyên thùng, quét lại vào đúng chỗ trống; huỷ ca theo quyền", () => {
  const now = at(6) + MIN
  const g = gate(scan(4), ["2299csA"])
  const s = E.autoSend(g, start(), cfg, now)
  eq(s.kiens.filter((k) => k.sentAt).map((k) => k.id), ["2299csA"])
  const before = E.allocate(s.kiens, s.st, cfg).map(sl)
  const d = E.dropKiens(s.st, s.kiens, cfg, new Set(["2299csA"]))
  eq(d.kiens.map((k) => k.id), ["2299csB", "2299csC", "2299csD"])
  eq(E.allocate(d.kiens, d.st, cfg).map(sl), before.slice(1))
  const again = [...d.kiens, { ...scan(1)[0], id: "moi" }]
  eq(sl(E.allocate(again, d.st, cfg)[3]), before[0])
  eq(E.dropKiens(d.st, again, cfg, new Set(["2299csA"])), { st: d.st, kiens: again }) // dấu cũ trong DB không ảnh hưởng nữa
  eq(E.dropKiens(s.st, s.kiens, cfg, new Set()), { st: s.st, kiens: s.kiens })
  bad(E.canCancelShift(s.kiens, s.st, now, true), /đã có thùng ra lò/)
  bad(E.canCancelShift([], s.st, now), /đã có thùng ra lò/)
  good(E.canCancelShift([], s.st, now, true))
})

console.log(failed ? `\n${failed} ca FAIL` : "\nTất cả PASS")
process.exit(failed ? 1 : 0)
