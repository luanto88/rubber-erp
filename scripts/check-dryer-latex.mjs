// Kiểm engine lò sấy Mủ nước: nhiều loại bành / thùng, kiện tách 2 hồ, thùng ⇒ mương.
// Chạy tại gốc repo: node --experimental-strip-types scripts/check-dryer-latex.mjs
import assert from "node:assert/strict"
import { register } from "node:module"

register("./_ts-alias-hook.mjs", import.meta.url)
const E = await import("../src/lib/dryer/pacing.ts")
const O = await import("../src/lib/dryer/ops.ts")
const T = await import("../src/lib/dryer/trough.ts")
const P = await import("../src/lib/dryer/pack.ts")

const cfg = { ...E.DEFAULT_DRYER_CONFIG, soThung: 18, capByBale: { 35: 14, 33.33: 15, 20: 24 }, tolByBale: { 20: 0.01 }, mc3: [7.5, 10.5], raoMax: 60 }
const DRY = 600_000
const T0 = Date.UTC(2026, 11, 30)
const at = (k) => T0 + k * DRY
const eq = assert.deepEqual
const start = (p = {}) => E.startState({ firstExit: T0 + DRY, dryMs: DRY, ca: "A", prevCa: "C", ...p })
const kien = (id, loaiBanh, banh, p = {}) => ({
  id, key: `csrcv60|${id.slice(0, -1)}/26`, lo: id.slice(0, -1), kien: id.slice(-1), banh, loaiBanh, ca: "A", shiftIdx: 1, scanShiftIdx: 1, gateAt: T0, ...p,
})
const sl = (s) => s.map((x) => `${x.box}:${x.banh}`).join(" ")
const good = (r) => { assert.equal(r.ok, true, r.error); return r }
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`)

let failed = 0
const test = (name, fn) => {
  try { fn(); console.log(`PASS  ${name}`) } catch (e) { failed++; console.log(`FAIL  ${name}\n      ${e.message}`) }
}

test("1. Mỗi loại bành 1 sức chứa: 14 / 15 / 24, KL/vỉ đúng", () => {
  for (const [loai, banh, slices, kgVi] of [[35, 36, "1:14 2:14 3:8", 17.5], [33.33, 36, "1:15 2:15 3:6", 1500 / 3 / 28], [20, 60, "1:24 2:24 3:12", 480 / 28]]) {
    const ks = [kien("1csA", loai, banh)]
    eq(sl(E.allocate(ks, start(), cfg)[0]), slices)
    near(E.boxFill(1, ks, start(), cfg).kgVi, kgVi)
    eq(E.boxFill(5, ks, start(), cfg).banh, { 35: 14, 33.33: 15, 20: 24 }[loai]) // thùng trống phía sau theo loại đang chạy
  }
})

const mix = [kien("1csD", 35, 36), kien("2csA", 20, 60)]
test("2. Thùng lẫn 35 + 20: 8 + 10 bành, 480 kg", () => {
  const st = start()
  eq(E.allocate(mix, st, cfg).map(sl), ["1:14 2:14 3:8", "3:10 4:24 5:24 6:2"])
  const f = E.boxFill(3, mix, st, cfg)
  eq([f.banh, f.bales, f.loai], [18, [{ loai: 35, banh: 8 }, { loai: 20, banh: 10 }], 20])
  near(f.kgVi, 480 / 28)
})

test("3. F05 thùng lẫn: số bành, từng loại, cân lại theo loại nhiều hơn", () => {
  const st = start()
  const now = at(4) + 1
  const rows = E.f05Rows(st, mix, cfg, {}, E.currentShift(st, now), now)
  eq(rows.map((r) => r.banh), [14, 14, 18, 24])
  eq(rows.map((r) => r.bales), [undefined, undefined, [{ loai: 35, banh: 8 }, { loai: 20, banh: 10 }], [{ loai: 20, banh: 24 }]])
  eq(rows[2].kg, 480)
  assert.ok(Math.abs(rows[2].canLai - 20.04) < 0.011 && !rows[2].canLech)
  assert.ok(E.reweighOff(35.04, cfg, 20) && !E.reweighOff(35.04, cfg))
})

test("4. Sửa số bành thùng lẫn: 18 → 17 ⇒ bớt bành 20 kg, kiện lấy bù thùng sau", () => {
  const r = good(E.setBoxCap(start(), mix, cfg, 3, 17, at(2)))
  eq(E.allocate(mix, r.st, cfg).map(sl), ["1:14 2:14 3:8", "3:9 4:24 5:24 6:3"])
  eq(E.boxBanh(3, mix, r.st, cfg), 17)
  const less = good(E.setBoxCap(start(), mix, cfg, 3, 5, at(2))) // ít hơn cả phần 35 kg
  eq(E.allocate(mix, less.st, cfg).map(sl), ["1:14 2:14 3:5 4:3", "4:18 5:24 6:18"])
  assert.equal(E.setBoxCap(start(), mix, cfg, 3, 17, at(2), true).ok, false)
  assert.match(E.setBoxCap(start(), [mix[1]], cfg, 1, 31, at(0)).error, /30/)
})

test("5. Đặt mặc định 22 bành cho loại 20 kg không đổi thùng 35 kg", () => {
  const r = good(E.setBoxCap(start(), mix, cfg, 4, 22, at(2), true))
  eq([E.capOf(r.st, cfg, 9, 20), E.capOf(r.st, cfg, 9), E.capOf(r.st, cfg, 3, 20)], [22, 14, 24])
})

test("6. Chốt ca giữa thùng lẫn: ca A lấy 12 (8×35 + 4×20), ca B quét lại 56 bành 20 kg vào đúng chỗ", () => {
  const st = start()
  const now = at(3) + 1
  const e = good(E.applyEndShift(st, mix, cfg, { cut: 3, banh: 12, nextCa: "B", now }))
  eq(e.kiens.map((k) => [k.id, k.banh, !!k.sentAt]), [["1csD", 36, true], ["2csA", 4, true]])
  eq(E.heldKiens(e.kiens, e.st, cfg).map((h) => [h.lo, h.kien, h.banh, h.boxes]), [["2cs", "A", 56, [3, 4, 5, 6]]])
  const own = E.f05Rows(e.st, e.kiens, cfg, {}, E.previousShift(e.st), now).at(-1)
  eq([own.banh, own.banhThung, own.kg], [12, 18, 8 * 35 + 4 * 20])
  const b = good(E.receiveShift(e.st, e.kiens, cfg, { ca: "B", halt: null, run: false, now }))
  const again = { ...kien("2csA", 20, 56, { id: "2csA-b", ca: "B", shiftIdx: 2, scanShiftIdx: 2 }) }
  const ks = [...b.kiens, again]
  eq(sl(E.allocate(ks, b.st, cfg).at(-1)), "3:6 4:24 5:24 6:2")
  const bRow = E.f05Rows(b.st, ks, cfg, {}, { shiftIdx: 2, ca: "B", base: 2, to: 4 }, at(4) + 1)
  eq(bRow.map((r) => [r.banh, r.kg]), [[6, 120], [24, 480]])
  eq(E.compact(b.st, ks, cfg).st.splits.length, 1)
})

test("7. Kiện tách 2 hồ: 2 phần cùng tên, ca sau quét lại phần nào vào đúng phần đó", () => {
  const ks = [kien("1csA", 35, 20, { id: "x1", phan: "h1" }), kien("1csA", 35, 16, { id: "x2", phan: "h2" })]
  const now = at(1) + 1
  const e = good(E.applyEndShift(start(), ks, cfg, { cut: 1, banh: 14, nextCa: "B", now }))
  // phần h2 chưa ra bành nào ⇒ bị xoá khỏi lò; phần h1 còn 6 bành chờ
  eq([e.dropped, E.heldKiens(e.kiens, e.st, cfg).map((h) => h.banh)], [["x2"], [6]])
  const st = { ...e.st, wait: null }
  const p2 = { ...ks[1], id: "y2", ca: "B", shiftIdx: 2, scanShiftIdx: 2, gateAt: null }
  const p1 = { ...ks[0], id: "y1", banh: 6, ca: "B", shiftIdx: 2, scanShiftIdx: 2, gateAt: null }
  eq(E.allocate([...e.kiens, p2, p1], st, cfg).slice(-2).map(sl), ["2:8 3:8", "2:6"])
})

test("8. Lô khác 20 kg gán tay vào thùng 35 kg: thùng không quá đầy", () => {
  const st = start()
  const s = { st, kiens: [kien("1csA", 35, 36)] }
  const d = { key: "csrcv60|9cs/26", lo: "9cs", kien: "A", banh: 12, loaiBanh: 20 }
  const r = O.applyOp(s, { t: "manual", id: "m", box: 1 }, { cfg, qc: {}, gates: [], drafts: { m: d } }, at(1) + 1)
  good(r)
  eq(E.kiensInBox(1, r.after.kiens, r.after.st, cfg).map((p) => [p.id, p.banh]), [["1csA", 7], ["m", 12]])
  eq(E.setBoxKiens(st, [...s.kiens, { ...kien("9csA", 20, 60), id: "m" }], cfg, 1, [{ id: "1csA", banh: 10 }, { id: "m", banh: 10 }], at(1)).ok, false)
})

test("8b. Thêm lô khác khi 1 kiện nằm trong thùng thành 2 phần (ghim + tự xếp)", () => {
  const ks = [kien("1csA", 35, 36)]
  const st = { ...start(), pins: { 1: [{ id: "1csA", banh: 5 }] } }
  eq(E.kiensInBox(1, ks, st, cfg).length, 2)
  const r = O.applyOp({ st, kiens: ks }, { t: "manual", id: "m", box: 1 }, { cfg, qc: {}, gates: [], drafts: { m: { key: "x|9cs/26", lo: "9cs", kien: "A", banh: 2 } } }, at(1) + 1)
  good(r)
  eq(E.kiensInBox(1, r.after.kiens, r.after.st, cfg).map((p) => [p.id, p.banh]), [["1csA", 12], ["m", 2]])
})

test("11. Dung sai cân: 35 và 33,33 kg ±20 g, 20 kg ±10 g; KT thiết bị dùng MC3", () => {
  eq([[35.06, 35], [35.07, 35], [33.39, 33.33], [33.4, 33.33], [20.05, 20], [20.06, 20], [20.02, 20]].map(([kg, loai]) => E.reweighOff(kg, cfg, loai)),
    [false, true, false, true, false, true, true])
  for (let b = 1; b < 60; b++) for (const loai of [35, 33.33, 20]) assert.equal(E.reweighOff(E.defaultReweigh(b, cfg, loai), cfg, loai), false)
  const g = { fe: true, nonfe: true, sus: true, kg: 20.01, t1: 125, t2: 123, refT1: 125, refT2: 123, dryMs: DRY, mc3: 9 }
  const op = (gate) => O.applyOp({ st: start(), kiens: [kien("1csA", 20, 60, { gateAt: null })] }, { t: "gate", kienId: "1csA", gate }, { cfg, qc: {}, gates: [] }, at(4))
  const bad = (gate) => Object.entries(E.f13Rows(good(op({ ...g, ...gate })).gates, cfg)[0].bad).filter(([, v]) => v).map(([k]) => k)
  eq([bad({}), bad({ kg: 20.02 }), bad({ mc3: 11 })], [[], ["scale"], ["mc3"]])
})

const tr = (id, k, raoMin = 20) => ({ id, troughId: `t${id}`, ho: "H11", muong: id, at: at(k), mu: 1, mc3: 9, raoMs: raoMin * 60_000 })
test("9. Thùng ⇒ mương: để ráo 20 phút (2 lượt), qua giao ca và lúc lò dừng", () => {
  const st = start()
  const list = [tr("7", 0), tr("8", 5)]
  // thùng #k vào lò lúc at(k − 18): mương 7 từ at(2) ⇒ #20; mương 8 từ at(7) ⇒ #25
  eq([19, 20, 24, 25].map((k) => T.troughOfBox(st, cfg, list, k, at(8))?.muong ?? null), [null, "7", "7", "8"])
  // lò dừng 30 phút lúc at(6): #25 vào lò trễ 30 phút, vẫn mương 8; #24 cũng thành mương 8
  const s1 = good(E.stopNow(st, at(6) - 60_000)).st
  const s2 = good(E.resume(good(E.setStopReason(s1, { reason: "cho_nl" })).st, [], cfg, at(9) - 60_000)).st
  eq([23, 24, 25].map((k) => T.troughOfBox(s2, cfg, list, k, at(12))?.muong), ["7", "8", "8"])
  const rows = E.f05Rows(st, [], cfg, {}, { shiftIdx: 1, ca: "A", base: 23, to: 25 }, at(25))
  eq(T.f06Rows(rows, list).map((r) => r.muong?.muong), ["7", "8"])
})

test("12. Ghi / sửa / xoá mương: chặn trùng, để ráo dưới 1 lượt ra lò hoặc trên 60 phút, ca đã chốt; chốt ca chụp luôn mương", () => {
  const s = { st: start(), kiens: mix }
  const now = at(3) + 1
  const old = { ...tr("6", -20), khoa: true }
  const run = (op, troughs = [old, tr("7", 1)]) => O.applyOp(s, op, { cfg, qc: {}, gates: [], troughs }, now)
  const put = (p) => run({ t: "trough", trough: { ...tr("8", 2), ...p } })
  eq(good(put({})).trough.muong, "8")
  eq(good(run({ t: "trough", trough: { ...tr("7", 1), mu: 3 } })).trough.mu, 3)
  assert.match(put({ troughId: "t7" }).error, /đã ghi/)
  for (const m of [9, 61]) assert.match(put({ raoMs: m * 60_000 }).error, /10 đến 60/)
  good(put({ raoMs: DRY }))
  assert.match(put({ at: now + 1 }).error, /tương lai/)
  assert.match(run({ t: "trough", trough: { ...old, mu: 2 } }).error, /chốt/)
  assert.match(run({ t: "trough_del", id: "6" }).error, /chốt/)
  eq(good(run({ t: "trough_del", id: "7" })).troughDel, "7")
  assert.equal(O.applyOp(s, { t: "trough", trough: tr("8", 2) }, { cfg, qc: {}, gates: [] }, now).ok, false)
  const e = good(run({ t: "end_shift", cut: 3, banh: 18, nextCa: "B", confirmMissing: true }, [{ ...tr("6", 0), at: at(-19) }]))
  eq(e.shift.f05.map((r) => r.muong?.muong ?? null), ["6", "6", "6"])
})

test("10. Gợi ý mương kế: theo thứ tự hồ, bỏ mương đã cán, hết hồ thì sang hồ sau", () => {
  const m = (...xs) => xs.map((x) => ({ troughId: `t${x}`, muong: x, duKien: null }))
  const tanks = [{ ho: "H11", muongs: m("7", "8", "Bọt") }, { ho: "H12", muongs: m("9") }]
  eq(T.nextTrough(tanks, [])?.muong, "7")
  eq(T.nextTrough(tanks, [tr("7", 0)])?.muong, "8")
  eq(T.nextTrough(tanks, [tr("7", 0), tr("8", 1), tr("Bọt", 2)])?.ho, "H12")
  eq(T.nextTrough(tanks, [tr("8", 0)])?.muong, "Bọt") // cán nhảy mương 7
  eq(T.nextTrough(tanks, ["7", "8", "Bọt", "9"].map((x, i) => tr(x, i))), null)
})

test("11. Mủ tạp (không khai theo loại): lô 33,33 vẫn 14 bành/thùng, KL/vỉ theo 33,33", () => {
  const f = E.boxFill(1, [kien("1csA", 33.33, 36)], start(), E.DEFAULT_DRYER_CONFIG)
  eq(f.banh, 14)
  near(f.kgVi, (14 * 100) / 3 / 28)
})

const G = { by: "x", fe: true, nonfe: true, sus: true, kg: 20, t1: 125, t2: 123, refT1: 125, refT2: 123, dryMs: DRY, mc3: 9 }
const EP = { boc: "Bọc 0,04", bocLo: " B12 ", tham: "Mới", thamLo: "T7", dai: 67, ngang: 33, cao: 12, nhiet: 42 }
test("12. Cân ép (F07): thiếu số lô thì không lưu; sửa lại thay lần kiểm cũ, giữ giờ kiểm; ca sau không sửa được", () => {
  const s = { st: start(), kiens: [kien("1csA", 20, 60, { gateAt: null })] }
  const run = (cur, gates, x, k) => O.applyOp(cur, { t: "gate", kienId: "1csA", gate: { ...G, ep: { ...EP, ...x.ep } }, fix: x.fix }, { cfg, qc: {}, gates }, at(k))
  for (const [ep, miss] of [[{ bocLo: " " }, "bocLo"], [{ thamLo: "" }, "thamLo"], [{ nhiet: 0 }, "nhiet"], [{ cao: NaN }, "size"]]) {
    eq(P.packMissing({ ...EP, ...ep }), miss)
    assert.equal(run(s, [], { ep }, 4).ok, false)
  }
  assert.equal(run(s, [], { fix: true }, 4).ok, false) // chưa kiểm thì không có gì để sửa
  const a = good(run(s, [], {}, 4))
  const b = good(run(a.after, a.gates, { fix: true, ep: { bocLo: "B13", cao: 11.5, caoNhap: true } }, 5))
  const rows = E.f13Rows([...a.gates, ...b.gates], cfg)
  eq(rows.length, 1)
  eq(rows.filter((r) => r.ep).map((r) => [r.ep.csr, r.lo.slice(0, r.lo.lastIndexOf("-")), r.ep.loai, r.ep.bocLo, r.ep.cao, r.at]), [["CV60", "1cs", 20, "B13", 11.5, at(4)]])
  eq(E.latestGates([...b.gates, ...a.gates])[0].ep.bocLo, "B13") // không phụ thuộc thứ tự đọc
  const next = { ...a.after, st: { ...a.after.st, shiftIdx: 2 } }
  assert.equal(run(next, a.gates, { fix: true }, 6).ok, false)
  eq(E.f13Rows([{ ...G, key: "k", lo: "1cs", kien: "A", shiftIdx: 1, at: 1 }], cfg).filter((r) => r.ep), []) // lần kiểm cũ chưa có cân ép
})
test("14. Chạy lò: giờ bắt đầu lò và giờ #01 ra tách riêng; mương đầu vào đúng thùng; nhiệt độ điền sẵn", () => {
  const P30 = 30_000, base = { dryMs: DRY, pushMs: P30, ca: "A" }
  // Lò chạy 05:40, bấm trễ: #01 ra sau đúng 1 lượt, #02 sau 2 lượt
  const s = start({ ...base, firstExit: T0 + DRY + P30, startedAt: T0 })
  eq([s.startedAt, E.exitAt(s, 1), E.exitAt(s, 2)], [T0, T0 + DRY + P30, T0 + 2 * (DRY + P30)])
  // Còn mủ: mủ mới vào thay #01, tức là thùng #19 của lò 18 thùng
  eq(E.inAt(s, cfg, 19), E.exitAt(s, 1))
  const m = (cast) => ({ id: "x", troughId: "a:1", ho: "H11", muong: "1", at: cast, mu: 1, mc3: 9, raoMs: 2 * DRY })
  assert.equal(T.troughOfBox(s, cfg, [m(E.exitAt(s, 1) - 2 * DRY)], 19, T0)?.id, "x")
  assert.equal(T.troughOfBox(s, cfg, [m(E.exitAt(s, 1) - 2 * DRY + 1)], 19, T0), null) // chưa ráo đủ
  // Lò trống: #01 vào đúng giờ chạy, ra sau 18 lượt
  const e = E.startEmptyState({ ...base, loadAt: T0 }, cfg)
  eq([e.startedAt, E.inAt(e, cfg, 1), E.exitAt(e, 1)], [T0, T0, T0 + 18 * (DRY + P30)])
  assert.equal(T.troughOfBox(e, cfg, [m(T0 - 2 * DRY)], 1, T0)?.id, "x")
  for (const [latex, a, b] of [[false, 45, 50], [true, 38, 45]]) {
    const v = Array.from({ length: 300 }, (_, i) => P.defaultNhiet(`csr10|${i}cs/26`, latex))
    eq([Math.min(...v), Math.max(...v), P.defaultNhiet("k", latex) === P.defaultNhiet("k", latex)], [a, b, true])
    assert.ok(v.every((x) => x <= P.packMaxTemp(latex)))
  }
})
test("13. Chiều cao điền sẵn 17–20 (bành 20 kg: 11–13), cố định theo lô; gợi ý số lô đúng loại, mới trước", () => {
  for (const [loai, a, b] of [[35, 17, 20], [33.33, 17, 20], [20, 11, 13]]) {
    const v = Array.from({ length: 300 }, (_, i) => P.defaultCao(`csr10|${i}cs/26`, loai))
    eq([Math.min(...v), Math.max(...v), v.every((x) => x * 2 === Math.round(x * 2))], [a, b, true])
  }
  const cao = (c, loai) => P.packBad({ ...EP, cao: c }, loai, true).cao
  eq([[45, true], [46, true], [50, false], [51, false]].map(([nhiet, latex]) => P.packBad({ ...EP, nhiet }, 35, latex).nhiet), [false, true, false, true])
  eq([[17.5, 35], [18, 35], [16.5, 33.33], [16, 33.33], [11.5, 20], [12, 20]].map(([c, l]) => cao(c, l)), [false, true, false, true, false, true])
  assert.equal(P.packMissing({ ...EP, cao: 20 }), null) // lệch vẫn lưu được
  eq(P.defaultCao("k", 35), P.defaultCao("k", 35))
  const r = [{ boc: "A", bocLo: "3" }, { boc: "B", bocLo: "9" }, { boc: "A", bocLo: "3" }, { boc: "A", bocLo: "1" }]
  eq([P.recentLots(r, "boc", "A"), P.recentLots(r, "boc", "C")], [["3", "1"], []])
})

console.log(failed ? `\n${failed} ca LỖI` : "\nTất cả PASS")
process.exit(failed ? 1 : 0)
