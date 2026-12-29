// Kiểm quy tắc mẫu nóng ↔ thùng sấy (src/lib/dryer/sample-plan.ts), không cần DB.
// node --experimental-strip-types scripts/check-dryer-samples.mjs   (cwd = gốc repo)
import { register } from "node:module"
register("./_ts-alias-hook.mjs", import.meta.url)
const E = await import("../src/lib/dryer/pacing.ts")
const S = await import("../src/lib/dryer/sample-plan.ts")
const V = await import("../src/lib/dryer/sample-server.ts")

const MIN = 60_000, DRY = 9.5 * MIN, cfg = E.DEFAULT_DRYER_CONFIG, T = Date.parse("2026-12-29T01:00:00Z")
let bad = 0
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) bad++
  console.log(ok ? "PASS" : "FAIL", name, ok ? "" : `\n  ra   ${JSON.stringify(got)}\n  đúng ${JSON.stringify(want)}`)
}
const key = (n) => E.lotKey("CSR10", `${n}cs/26`)
const kien = (i, x = {}) => ({ id: `k${i}`, key: key(2299 + (i >> 2)), lo: `${2299 + (i >> 2)}cs`, kien: "ABCD"[i % 4], banh: 36, ca: "A", shiftIdx: 1, scanShiftIdx: 1, ...x })
const st0 = E.startState({ firstExit: T, dryMs: DRY, ca: "A", prevCa: "C" })
const at = (n) => T + (n - 1) * DRY + MIN
/** Như máy chủ: ca đã chốt đọc từ F05 */
const closedOf = (sessionId, st, kiens, shifts, now) => {
  const m = new Map()
  for (const sh of shifts) for (const r of E.f05Rows(st, kiens, cfg, {}, sh, now)) for (const l of r.lots) {
    const id = `${l.key}|${l.lo.slice(l.lo.lastIndexOf("-") + 1)}`
    m.set(id, [...(m.get(id) ?? []), { sessionId, box: r.box, so: r.so, ca: sh.ca, ra: r.ra, banh: l.banh, closed: true }])
  }
  return m
}
const find = (oven, closed, k, letter, mau, now, forecast = true) => {
  const r = V.findSampleBox({ cfg, oven, closed: closed ?? new Map() }, { key: k, kien: letter, mau, perKien: 36, forecast }, now)
  return r && [r.nguon, r.at.ca, r.at.so, r.at.chot]
}

// 1. Bảng 14 mẫu
const table = (n) => S.SAMPLE_KIENS.flatMap((k) => S.samplesOfKien(k, n).map((x) => `${k}${x.mau}:${x.lop}:${x.tu}-${x.den}`))
eq("kiện 36 bành", table(36), ["A1:1:1-6", "A2:3:13-18", "A3:5:25-30", "B4:1:1-6", "B5:3:13-18", "B6:5:25-30", "B7:6:31-36", "C8:1:1-6", "C9:3:13-18", "C10:5:25-30", "D11:1:1-6", "D12:3:13-18", "D13:5:25-30", "D14:6:31-36"])
eq("kiện 60 bành", table(60), ["A1:1:1-6", "A2:3:13-18", "A3:6:31-36", "B4:1:1-6", "B5:3:13-18", "B6:6:31-36", "B7:9:49-54", "C8:1:1-6", "C9:3:13-18", "C10:6:31-36", "D11:1:1-6", "D12:3:13-18", "D13:6:31-36", "D14:9:49-54"])
eq("mẫu 7 ở kiện A bị từ chối", S.checkSample("A", 7).ok, false)
eq("mọi số mẫu chỉ hợp lệ ở đúng 1 kiện", Array.from({ length: 16 }, (_, i) => S.SAMPLE_KIENS.filter((k) => S.checkSample(k, i).ok).length), [0, ...Array(14).fill(1), 0])
eq("cỡ kiện lạ: không suy thùng", S.locateSample("A", 1, 40, [{ sessionId: "s", box: 1, so: 1, ca: "A", ra: null, banh: 40, closed: false }]), null)

// 2. Lớp nằm ở 2 thùng
const parts = (...n) => n.map((banh, i) => ({ sessionId: "s", box: i + 1, so: i + 1, ca: "A", ra: null, banh, closed: false }))
eq("lớp 13–18, thùng 14 bành: 2–4 ⇒ thùng 2", S.locateSample("A", 2, 36, parts(14, 14, 8)).so, 2)
eq("3–3 ⇒ thùng ra trước", S.locateSample("A", 2, 36, parts(15, 14, 7)).so, 1)
eq("4–2 ⇒ thùng trước", S.locateSample("A", 2, 36, parts(16, 14, 6)).so, 1)
eq("thùng chia 2 ca tính là 1 thùng, ghi ca nhiều bành hơn", (({ box, ca, so }) => [box, ca, so])(S.locateSample("A", 2, 36, [
  { sessionId: "s", box: 1, so: 1, ca: "A", ra: null, banh: 12, closed: true }, { sessionId: "s", box: 2, so: 2, ca: "A", ra: null, banh: 2, closed: true },
  { sessionId: "s", box: 2, so: 1, ca: "B", ra: null, banh: 4, closed: false }])), [2, "B", 1])

// 3. Thật, dự kiến
{
  const k3 = [0, 1, 2].map((i) => kien(i)), now = at(3)
  const oven = { id: "s", st: st0, kiens: k3 }
  eq("kiện đã vào lò", [1, 2, 3].map((m) => find(oven, null, key(2299), "A", m, now)), [["that", "A", 1, false], ["that", "A", 2, false], ["that", "A", 2, false]])
  const before = find(oven, null, key(2299), "D", 12, now)
  const skip = find(oven, null, key(2300), "B", 5, now)
  const full = { id: "s", st: st0, kiens: [0, 1, 2, 3, 4, 5].map((i) => kien(i)) }
  eq("kiện kế chưa quét = dự kiến đúng thùng sẽ có", [before[0], before[2]], ["du_kien", find(full, null, key(2299), "D", 12, now)[2]])
  eq("bỏ cách 2 kiện chưa quét vẫn đúng", [skip[0], skip[2]], ["du_kien", find(full, null, key(2300), "B", 5, now)[2]])
  eq("quét rồi ⇒ thật", find(full, null, key(2300), "B", 5, now)[0], "that")
  eq("lô quá xa / lô loại khác: không suy", [find(oven, null, key(2400), "A", 1, now), find(oven, null, E.lotKey("CSR20", "2300cs/26"), "A", 1, now)], [null, null])
  eq("hết hạn dự kiến", find(oven, null, key(2299), "D", 12, now, false), null)
  // Đổi thùng: thùng 1 chỉ còn 6 bành ⇒ mẫu 2 (bành 13–18) sang thùng 2, mẫu 3 (25–30) sang thùng 3 (21–34)
  const cut = E.setBoxCap(st0, k3, cfg, 1, 6, T - MIN)
  eq("trực ca sửa số bành thùng", [2, 3].map((m) => find({ id: "s", st: cut.st, kiens: k3 }, null, key(2299), "A", m, T - MIN)[2]), [2, 3])
}

// 4. Kiện vắt 2 ca + chỗ giữ
{
  const k2 = [kien(0, { gateAt: T }), kien(1)], now = at(4)
  // Thùng 4 = bành 43–56; kiện B = bành 37–72. Ca A chốt ở thùng 4 lấy 10 bành ⇒ kiện B ca A có 16 bành (37–52)
  const r = E.applyEndShift(st0, k2, cfg, { cut: 4, banh: 10, nextCa: "B", now })
  eq("chốt ca được", r.ok, true)
  const closed = closedOf("s", r.st, r.kiens, [r.st.closed[0]], now)
  const st = E.receiveShift(r.st, r.kiens, cfg, { ca: "B", halt: null, run: false, now }).st
  const oven = { id: "s", st, kiens: r.kiens }
  eq("mẫu trọn trong ca đã chốt ⇒ chốt thùng", find(oven, closed, key(2299), "B", 4, now), ["that", "A", 3, true])
  // Mẫu 5 = bành 13–18 của B: 13–16 ca A (thùng 4), 17–18 ca B (cùng thùng 4)
  eq("mẫu vắt mốc ca: cùng thùng, ghi ca A, chưa chốt", find(oven, closed, key(2299), "B", 5, now), ["that", "A", 4, false])
  const d = find(oven, closed, key(2299), "B", 7, now)
  eq("phần còn lại chưa quét ⇒ dự kiến theo chỗ giữ", d.slice(0, 2), ["du_kien", "B"])
  const again = { ...oven, kiens: [...r.kiens, kien(1, { id: "k1b", banh: 20, ca: "B", shiftIdx: 2, scanShiftIdx: 2 })] }
  eq("quét lại tem ⇒ thật, đúng thùng đã dự kiến", find(again, closed, key(2299), "B", 7, now), ["that", "B", d[2], false])
  eq("thùng của ca B đếm từ #01", d[2] <= 3, true)
}

// 5. Đổi ca, tắt lò rồi chạy lại: số thùng về #01, 1 ngày có 2 thùng cùng số
{
  const k2 = [kien(0, { gateAt: T }), kien(1)], now = at(4)
  const r = E.applyEndShift(st0, k2, cfg, { cut: 4, banh: 14, nextCa: null, now })
  const closed = closedOf("s1", r.st, r.kiens, [r.st.closed[0]], now) // kiện B đã ra 20 bành
  const T2 = now + 3 * 3600_000
  const st = E.startState({ firstExit: T2, dryMs: DRY, ca: "A", prevCa: "A" })
  const rest = kien(1, { id: "x1", banh: 16 })
  const oven = { id: "s2", st, kiens: [rest] }
  const f = (m) => V.findSampleBox({ cfg, oven, closed }, { key: key(2299), kien: "B", mau: m, perKien: 36, forecast: true }, T2 + MIN).at
  eq("mẫu 4 ở phiên cũ, mẫu 6 ở phiên mới", [4, 6].map((m) => [f(m).sessionId, f(m).so, f(m).chot]), [["s1", 3, true], ["s2", 1, false]])
  const a1 = V.findSampleBox({ cfg, oven, closed }, { key: key(2299), kien: "A", mau: 1, perKien: 36, forecast: true }, T2 + MIN).at
  eq("2 thùng #01 cùng ca A trong ngày phân biệt bằng phiên + giờ ra", [a1.so, f(6).so, a1.ca, f(6).ca, a1.sessionId !== f(6).sessionId, f(6).ra - a1.ra > 3600_000], [1, 1, "A", "A", true, true])
  eq("lò tắt: đọc được thùng đã chốt, kiện chưa vào lò để trống", [find(null, closed, key(2299), "B", 4, T2), find(null, closed, key(2300), "A", 1, T2)], [["that", "A", 3, true], null])
}

// 6. Đối chiếu phiếu thật 24/12: 2348 mẫu 10 ở thùng 43, 2349 mẫu 2 ở thùng 47
{
  const ks = Array.from({ length: 8 }, (_, i) => kien(i, { key: key(2348 + (i >> 2)), lo: `${2348 + (i >> 2)}cs` }))
  const oven = { id: "s", st: st0, kiens: ks }
  eq("cách nhau 4 thùng như phiếu thật", find(oven, null, key(2349), "A", 2, at(1))[2] - find(oven, null, key(2348), "C", 10, at(1))[2], 47 - 43)
}

// 7. Đồng bộ DB: dòng sửa tay không bị đè (giả lập supabase)
{
  const rows = (x) => ({ id: "r", factory_id: "f", lo_key: key(2299), kien: "A", mau_so: 2, do_luc: new Date().toISOString(), thung: "9", ca_sx: "Ca C", thung_that: null, thung_ra: null, thung_chot: false, dryer_session_id: null, dryer_box: null, ...x })
  const base = Date.now() - 5 * DRY
  const st = E.startState({ firstExit: base, dryMs: DRY, ca: "A", prevCa: "C" })
  const fakeDb = (row) => {
    const log = []
    const from = (table) => {
      let patch = null
      const q = new Proxy({}, { get: (_, m) => {
        if (m === "then") {
          const data = table === "quick_measurement_rows" ? (patch ? (log.push(patch), [{ id: "r" }]) : [row])
            : table === "dryer_sessions" ? { id: "s", state: st }
            : table === "dryer_kiens" ? [{ id: "k0", session_id: "s", lo_key: key(2299), lo: "2299cs", kien: "A", banh: 36, ca: "A", shift_idx: 1, scan_shift_idx: 1 }] : table === "dryer_line_configs" ? null : []
          return (ok) => ok({ data, error: null })
        }
        return (a) => { if (m === "update") patch = a; return q }
      } })
      return q
    }
    return { db: { from }, log }
  }
  const run = async (row, opt) => {
    const f = fakeDb(row)
    const ch = await V.syncSamples(f.db, "f", opt)
    return [ch.map((c) => [c.tu, c.sang]), f.log.map((p) => [p.thung, p.ca_sx, p.thung_nguon, p.thung_that, p.dryer_box])]
  }
  process.env.NEXT_PUBLIC_SUPABASE_URL ||= "http://127.0.0.1:1"
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= "x"
  eq("dự kiến → thật: đổi thùng + ca", await run(rows({ thung_nguon: "du_kien" })), [[["9", "2"]], [["2", "Ca A", "that", "2", 2]]])
  eq("sửa tay: giữ thùng + ca, chỉ ghi thùng app tính", await run(rows({ thung_nguon: "tay" })), [[], [[undefined, undefined, undefined, "2", 2]]])
  eq("sửa tay + Dùng thùng thật", await run(rows({ thung_nguon: "tay" }), { sheetId: "x", useReal: ["r"] }), [[["9", "2"]], [["2", "Ca A", "that", "2", 2]]])
  eq("đã chốt: không tính lại", await run(rows({ thung_nguon: "that", thung_chot: true }), { sheetId: "x" }), [[], []])
  eq("Mủ nước: không đụng", await run(rows({ thung_nguon: "tay", lo_key: "csrcv60|01cs/26" })), [[], []])
}
eq("chip 1 mẫu", S.sampleChip([{ po: 36.5, mo: 78 }]), "36,5/78")
eq("chip 3 mẫu: mẫu mới nhất + số còn lại", S.sampleChip([{ po: 36, mo: 77 }, { po: 38, mo: 80 }, { po: 1, mo: 1 }]), "36/77 +2")
{
  // Kiện đã gửi mà giao dịch không còn = đã xoá ở Thành phẩm: ca đang chạy gỡ khỏi lò, ca đã chốt không lấy thùng của nó
  const C = await import("../src/lib/dryer/config.ts")
  const iso = new Date(at(4)).toISOString()
  const row = (i, x = {}) => ({ id: `k${i}`, lo_key: key(2299), lo: "2299cs", kien: "ABCD"[i], banh: 36, ca: "A", session_id: "s1", shift_idx: 1, scan_shift_idx: 1, sent_at: null, transaction_id: null, ...x })
  const live = C.ovenKiens({ ...st0, pins: { 1: [{ id: "k0", banh: 14 }], 2: [{ id: "k0", banh: 14 }], 3: [{ id: "k0", banh: 8 }] } }, [row(0, { sent_at: iso }), row(1)], cfg)
  eq("gỡ kiện đã xoá, kiện sau đứng yên", [live.kiens.map((k) => k.id), E.allocate(live.kiens, live.st, cfg)[0][0]], [["k1"], { box: 3, banh: 6 }])
  const f05 = E.f05Rows(st0, [kien(0), kien(1)], cfg, {}, { shiftIdx: 1, ca: "A", base: 0, to: 6 }, at(8))
  const fake = (rows) => ({ from: (t) => {
    const q = { data: t === "dryer_kiens" ? rows : t === "dryer_shifts" ? [{ session_id: "s1", shift_idx: 1, ca: "A", f05 }] : null, error: null }
    return new Proxy(q, { get: (o, k, p) => (k === "then" ? undefined : k in o ? o[k] : () => (k === "limit" || k === "maybeSingle" ? Promise.resolve(o) : p)) })
  } })
  const keys = async (rows) => [...(await V.loadOvenFacts(fake(rows), "f", [key(2299)])).closed.keys()].map((x) => x.slice(-1))
  eq("ca đã chốt: bỏ thùng của kiện đã xoá", await keys([row(0, { sent_at: iso }), row(1, { sent_at: iso, transaction_id: "t" })]), ["B"])
}
console.log(bad ? `\n${bad} LỖI` : "\nTất cả PASS")
process.exit(bad ? 1 : 0)
