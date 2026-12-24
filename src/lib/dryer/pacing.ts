/**
 * Lò sấy Mủ tạp — engine THUẦN tính nhịp thùng / kiện / ca (F05, F13).
 * Không import gì: dùng chung cho trình duyệt và server action. Mọi hàm trả dữ liệu mới, không sửa đầu vào.
 *
 * Quy ước:
 * - Giờ = ms epoch. `now` luôn do nơi gọi truyền vào.
 * - Thùng #k đếm liên tục từ lúc lò chạy (k = 1, 2, …), KHÔNG reset theo ca; số hiển thị theo ca = `boxLabel`.
 * - Danh sách kiện phải đủ mọi kiện từ đầu phiên lò, đúng thứ tự quét (kể cả kiện đã gửi, kiện ca trước).
 * - So ca bằng `shiftIdx` (tăng dần trong phiên lò), chữ A/B/C chỉ để hiển thị.
 */

export type DryerConfig = {
  soThung: number
  banhMacDinh: number
  banhChuan: number
  banhMax: number
  maxCho: number
  soHoc: number
  loaiBanh: number
  bocKg: number
  canDungSai: number
  tempTol: number
  mc2: [number, number]
  mc5: [number, number]
  /** Cỡ mẫu chuẩn máy dò kim loại (mm) */
  mau: { fe: string; nonfe: string; sus: string }
}

export const DEFAULT_DRYER_CONFIG: DryerConfig = {
  soThung: 30,
  banhMacDinh: 14,
  banhChuan: 15,
  banhMax: 18,
  maxCho: 8,
  soHoc: 28,
  loaiBanh: 35,
  bocKg: 0.04,
  canDungSai: 0.02,
  tempTol: 2,
  mc2: [11, 13],
  mc5: [10, 12],
  mau: { fe: "2.0", nonfe: "2.5", sus: "3.0" },
}

/** 10 bành kiểm 1 bành */
const BANH_MOI_LAN_KIEM = 10
/** Ngưng lùi: mốc ngưng đặt ngay trước giờ ra của thùng để thùng đó quay lại lò */
const LATE_STOP_LEAD_MS = 1000

export type DryerStopReason = "hu_may" | "mat_dien" | "cho_nl" | "doi_ca" | "khac"

export type DryerStop = {
  from: number
  to: number | null
  reason: DryerStopReason | null
  assetId?: string | null
  note?: string
  atBox?: number | null
  late?: boolean
  /** Giờ bấm thật (khác `from` khi ngưng lùi) */
  pressedAt?: number
}

/** Từ thời điểm `from`, mỗi thùng cách nhau `dryMs` */
export type DryerDry = { from: number; dryMs: number }

/** Thùng cuối của ca `shiftIdx`: `a` bành ca đó, `b` bành ca kế tiếp */
export type DryerSplit = { box: number; a: number; b: number; shiftIdx: number; caA: string; caB: string }

/** Khoảng bành [from, to) đã xác nhận bỏ trống lúc kết thúc ca (vị trí bành liên tục qua các thùng) */
export type DryerGap = { from: number; to: number }

/** Ca gồm các thùng base+1 … to */
export type DryerShift = { shiftIdx: number; ca: string; base: number; to: number }

export type DryerState = {
  t0: number | null
  dry: DryerDry[]
  stops: DryerStop[]
  caps: Record<number, number>
  /** Thùng ≤ lockTo thuộc ca đã kết thúc: khoá mọi thứ */
  lockTo: number
  base: number
  shiftIdx: number
  ca: string
  /** Ca đã nạp thùng TRƯỚC khi phiên lò này chạy; null = lò rỗng, không có ca trước */
  prevCa: string | null
  splits: DryerSplit[]
  gaps: DryerGap[]
  closed: DryerShift[]
}

export type DryerKien = {
  id: string
  /** Mã lô có hậu tố, không năm: "2300cs" */
  lo: string
  kien: "A" | "B" | "C" | "D"
  banh: number
  ca: string
  shiftIdx: number
  /** Ca đã quét kiện (chỉ ca này được xoá kiện quét dư) */
  scanShiftIdx: number
  gateAt?: number | null
  sentAt?: number | null
  /** Giờ ra lò đã ghi (⇒ lot_transactions.quet_luc) */
  sentExit?: number | null
  /** Một phần của kiện bị chia giữa 2 ca */
  part?: boolean
  /** Phần còn lại của kiện, chuyển từ ca trước sang */
  cont?: boolean
  /** Kiện ĐÃ GỬI bị chuyển (toàn bộ / một phần) sang ca sau */
  reCa?: boolean
}

export type BoxQc = { cut: boolean; cutN: number; kg: number; fe: boolean; nonfe: boolean; sus: boolean; metN: number }

export type DryerGate = {
  lo: string
  kien: string
  shiftIdx: number
  at: number
  by: string
  fe: boolean
  nonfe: boolean
  sus: boolean
  kg: number
  t1: number
  t2: number
  /** Chế độ sấy hiện hành lúc kiểm */
  refT1: number
  refT2: number
  mc2: number
  mc5: number
  dryMs: number
}

export type BoxSlice = { box: number; banh: number }
export type KienState = "sent" | "wait" | "gate" | "grace" | "ready"
export type Fail = { ok: false; error: string }
const fail = (error: string): Fail => ({ ok: false, error })

/* ── Khởi động ───────────────────────────────────────────────────────────── */

/** Giờ ra #01 phải sau giờ thùng cuối ca trước; ca trước báo hư ⇒ phải xác nhận đã sửa. */
export function checkStart(p: {
  firstExit: number
  prevLastExit?: number | null
  prevBroken?: boolean
  fixed?: boolean
}): { ok: true } | Fail {
  if (p.prevLastExit != null && p.firstExit <= p.prevLastExit) {
    return fail("Giờ ra lò thùng #01 phải sau giờ ra thùng cuối của ca trước.")
  }
  if (p.prevBroken && !p.fixed) return fail("Ca trước báo hư máy — xác nhận “Đã sửa xong” trước khi chạy.")
  return { ok: true }
}

/** Trạng thái phiên lò mới. `firstExit` = giờ ra thùng #01. */
export function startState(p: { firstExit: number; dryMs: number; ca: string; prevCa: string | null }): DryerState {
  const t0 = p.firstExit - p.dryMs
  return {
    t0,
    dry: [{ from: t0, dryMs: p.dryMs }],
    stops: [],
    caps: {},
    lockTo: 0,
    base: 0,
    shiftIdx: 1,
    ca: p.ca,
    prevCa: p.prevCa,
    splits: [],
    gaps: [],
    closed: [],
  }
}

/** Đổi thời gian sấy: đổi tốc độ NGAY, phần lượt còn lại của thùng đang chạy theo tốc độ mới. */
export function changeDry(st: DryerState, dryMs: number, now: number): DryerState {
  return { ...st, dry: [...st.dry.filter((d) => d.from < now), { from: now, dryMs }] }
}

/* ── Đồng hồ lò ──────────────────────────────────────────────────────────── */

type RunSegment = { start: number; end: number; dryMs: number }

/** Các đoạn lò CHẠY thật. Đoạn ngưng chồng nhau chỉ tính 1 lần; đang ngưng: coi như chạy lại tại `now`. */
function runSegments(st: DryerState, now?: number): RunSegment[] {
  if (st.t0 == null) return []
  const pauses = st.stops
    .map((s) => ({ from: s.from, to: s.to ?? Math.max(s.from, now ?? Infinity) }))
    .sort((a, b) => a.from - b.from)
  const running: { start: number; end: number }[] = []
  let cur = st.t0
  for (const p of pauses) {
    if (p.from > cur) running.push({ start: cur, end: p.from })
    cur = Math.max(cur, p.to)
  }
  if (cur < Infinity) running.push({ start: cur, end: Infinity })

  const dry = [...st.dry].sort((a, b) => a.from - b.from)
  const out: RunSegment[] = []
  for (const r of running) {
    dry.forEach((d, i) => {
      const start = Math.max(r.start, i === 0 ? -Infinity : d.from)
      const end = Math.min(r.end, dry[i + 1]?.from ?? Infinity)
      if (end > start) out.push({ start, end, dryMs: d.dryMs })
    })
  }
  return out
}

/**
 * Giờ thùng #k ra lò. Ngưng đúng lúc thùng ra ⇒ thùng đó đã ra.
 * Lò đang ngưng: có `now` ⇒ giờ dự kiến nếu chạy lại ngay; không có ⇒ Infinity (chưa biết).
 * k ≤ 0: suy lùi trước lúc chạy (dùng cho giờ vào lò).
 */
export function exitAt(st: DryerState, k: number, now?: number): number {
  if (st.t0 == null) return Infinity
  if (k <= 0) return st.t0 + k * firstDryMs(st)
  let need = k
  for (const s of runSegments(st, now)) {
    const end = s.start + need * s.dryMs
    if (end <= s.end + 1e-3) return Math.ceil(end - 1e-3)
    need -= (s.end - s.start) / s.dryMs
  }
  return Infinity
}

function firstDryMs(st: DryerState): number {
  return st.dry.reduce((m, d) => (d.from < m.from ? d : m), st.dry[0]).dryMs
}

/** Giờ thùng #k vào lò = lúc thùng #(k − số thùng trong lò) ra, tức đã gồm thời gian ngưng. */
export function inAt(st: DryerState, cfg: DryerConfig, k: number, now?: number): number {
  return exitAt(st, k - cfg.soThung, now)
}

/** Vị trí liên tục của lò = số thùng đã ra, có phần lẻ (cho chuyển động mượt). */
export function phase(st: DryerState, now: number): number {
  let p = 0
  for (const s of runSegments(st, now)) {
    if (s.start >= now) break
    p += (Math.min(s.end, now) - s.start) / s.dryMs
  }
  return p
}

export function exitedCount(st: DryerState, now: number): number {
  let n = Math.floor(phase(st, now))
  while (exitAt(st, n + 1, now) <= now) n++
  while (n > 0 && exitAt(st, n, now) > now) n--
  return n
}

export const isStopped = (st: DryerState): boolean => st.stops.some((s) => s.to == null)

/* ── Thùng ───────────────────────────────────────────────────────────────── */

export const capOf = (st: DryerState, cfg: DryerConfig, k: number): number => st.caps[k] ?? cfg.banhMacDinh

/** Tổng bành từ thùng #1 tới hết thùng #k */
export function cumTo(st: DryerState, cfg: DryerConfig, k: number): number {
  let n = 0
  for (let i = 1; i <= k; i++) n += capOf(st, cfg, i)
  return n
}

export const kgPerTray = (cfg: DryerConfig, banh: number): number => (banh * cfg.loaiBanh) / cfg.soHoc
export const checkCount = (banh: number): number => Math.ceil(banh / BANH_MOI_LAN_KIEM)

export const currentShift = (st: DryerState, now: number): DryerShift => ({
  shiftIdx: st.shiftIdx,
  ca: st.ca,
  base: st.base,
  to: Math.max(st.base, exitedCount(st, now)),
})
export const previousShift = (st: DryerState): DryerShift | null => st.closed[st.closed.length - 1] ?? null

/** "#01" (ca đang chạy) hoặc "A#12" (thùng của ca đã đóng) */
export function boxLabel(st: DryerState, k: number): string {
  const no = (n: number) => `#${String(n).padStart(2, "0")}`
  if (k > st.base) return no(k - st.base)
  const s = [...st.closed].reverse().find((x) => k > x.base)
  return s ? `${s.ca}${no(k - s.base)}` : no(k)
}

/** Ca phả = ca đang trực lúc thùng vào lò. Lò rỗng khi khởi động (prevCa null) ⇒ ca đầu phiên tự phả. */
export function caPhaOf(st: DryerState, cfg: DryerConfig, k: number): string {
  const j = k - cfg.soThung // thùng #k vào lò khi thùng #j ra
  if (j > st.base) return st.ca
  const s = [...st.closed].reverse().find((x) => j > x.base)
  return s?.ca ?? st.prevCa ?? st.closed[0]?.ca ?? st.ca
}

/* ── Phân bổ kiện ────────────────────────────────────────────────────────── */

type PlacedSlice = BoxSlice & { pos: number }

function place(kiens: DryerKien[], st: DryerState, cfg: DryerConfig): PlacedSlice[][] {
  const gaps = [...st.gaps].sort((a, b) => a.from - b.from)
  let box = 1
  let boxEnd = capOf(st, cfg, 1)
  let pos = 0
  return kiens.map((k) => {
    const slices: PlacedSlice[] = []
    let need = k.banh
    while (need > 0) {
      const inGap = gaps.find((g) => pos >= g.from && pos < g.to)
      if (inGap) pos = inGap.to
      while (pos >= boxEnd) boxEnd += capOf(st, cfg, ++box)
      const nextGap = gaps.find((g) => g.from > pos)
      const n = Math.min(need, boxEnd - pos, (nextGap?.from ?? Infinity) - pos)
      const last = slices[slices.length - 1]
      if (last?.box === box) last.banh += n
      else slices.push({ box, banh: n, pos })
      need -= n
      pos += n
    }
    return slices
  })
}

/** Xếp kiện FIFO lên thùng nhỏ nhất còn chỗ; nhảy qua khoảng đã xác nhận bỏ trống. */
export function allocate(kiens: DryerKien[], st: DryerState, cfg: DryerConfig): BoxSlice[][] {
  return place(kiens, st, cfg).map((sl) => sl.map(({ box, banh }) => ({ box, banh })))
}

const lastBoxOf = (sl: BoxSlice[]): number => sl[sl.length - 1]?.box ?? 0

/**
 * Kiện phải KT thiết bị: 1 lô / 1 ca / 1 lần = kiện đầu tiên của lô trong ca (gồm cả kiện đã kiểm).
 * Kiện đã gửi mà không có lần kiểm trong ca này (bị chuyển từ ca trước) không tính, để lô vẫn được kiểm lại.
 */
export function needsGate(kiens: DryerKien[]): boolean[] {
  const seen = new Set<string>()
  return kiens.map((k) => {
    if (k.sentAt && !k.gateAt) return false
    const key = `${k.lo}|${k.shiftIdx}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Vị trí các kiện còn chờ KT thiết bị (= số trên nút KIỂM TRA). */
export function pendingGates(kiens: DryerKien[]): number[] {
  const need = needsGate(kiens)
  return kiens.flatMap((k, i) => (need[i] && !k.gateAt && !k.sentAt ? [i] : []))
}

function stateOf(k: DryerKien, need: boolean, last: number, exited: number, lockTo: number): KienState {
  if (k.sentAt) return "sent"
  if (last > exited) return "wait"
  if (need && !k.gateAt) return "gate"
  if (last === exited && last > lockTo) return "grace" // chờ hết hạn sửa bành thùng cuối
  return "ready"
}

export function kienState(i: number, kiens: DryerKien[], st: DryerState, cfg: DryerConfig, now: number): KienState {
  const A = allocate(kiens, st, cfg)
  return stateOf(kiens[i], needsGate(kiens)[i], lastBoxOf(A[i]), exitedCount(st, now), st.lockTo)
}

/** Gửi mọi kiện đã sẵn sàng. `sent` = các kiện vừa gửi kèm giờ ra lò (⇒ quet_luc). */
export function autoSend(kiens: DryerKien[], st: DryerState, cfg: DryerConfig, now: number) {
  const A = allocate(kiens, st, cfg)
  const need = needsGate(kiens)
  const ex = exitedCount(st, now)
  const sent: { id: string; exitAt: number }[] = []
  const next = kiens.map((k, i) => {
    const last = lastBoxOf(A[i])
    if (stateOf(k, need[i], last, ex, st.lockTo) !== "ready") return k
    const at = exitAt(st, last, now)
    sent.push({ id: k.id, exitAt: at })
    return { ...k, sentAt: now, sentExit: at }
  })
  return { kiens: next, sent }
}

/** Thùng còn sửa được số bành: chưa ra hoặc vừa ra (tới khi thùng kế ra), và không làm xê dịch kiện đã gửi. */
export function editableBox(k: number, kiens: DryerKien[], st: DryerState, cfg: DryerConfig, now: number): boolean {
  if (k <= st.lockTo || k < exitedCount(st, now)) return false
  const A = allocate(kiens, st, cfg)
  return !kiens.some((x, i) => x.sentAt && lastBoxOf(A[i]) >= k)
}

export function setBoxCap(
  st: DryerState, kiens: DryerKien[], cfg: DryerConfig, k: number, banh: number, now: number,
): { ok: true; st: DryerState } | Fail {
  if (!Number.isInteger(banh) || banh < 1 || banh > cfg.banhMax) return fail(`Số bành phải từ 1 đến ${cfg.banhMax}.`)
  if (!editableBox(k, kiens, st, cfg, now)) return fail("Thùng đã khoá, không sửa được số bành.")
  return { ok: true, st: { ...st, caps: { ...st.caps, [k]: banh } } }
}

/** Kiểm tra chất lượng thùng (cắt / cân / dò KL) sửa được từ khi ra lò tới khi kết thúc ca. */
export const canEditQc = (k: number, st: DryerState, now: number): boolean => k > st.lockTo && k <= exitedCount(st, now)

/** Xoá kiện quét dư: chưa ra bành nào, chưa gửi, do chính ca đang chạy quét, không có kiện đã gửi đứng sau. */
export function canDeleteKien(i: number, kiens: DryerKien[], st: DryerState, cfg: DryerConfig, now: number): boolean {
  const k = kiens[i]
  if (!k || k.sentAt || k.cont || k.scanShiftIdx !== st.shiftIdx) return false
  if (kiens.some((x, j) => j > i && x.sentAt)) return false
  return allocate(kiens, st, cfg)[i][0].box > exitedCount(st, now)
}

export type EmptyWarning = { kind: "out"; from: number; to: number } | { kind: "soon"; box: number; inMs: number }

/** Thùng đã ra chưa có kiện (đỏ) / thùng sắp ra chưa có kiện (vàng). */
export function emptyBoxWarning(
  kiens: DryerKien[], st: DryerState, cfg: DryerConfig, now: number,
): EmptyWarning | null {
  if (st.t0 == null) return null
  const A = allocate(kiens, st, cfg)
  const covered = Math.max(st.lockTo, A.length ? lastBoxOf(A[A.length - 1]) : 0)
  const ex = exitedCount(st, now)
  if (ex > covered) return { kind: "out", from: covered + 1, to: ex }
  if (!isStopped(st) && ex + 1 > covered) return { kind: "soon", box: ex + 1, inMs: exitAt(st, ex + 1, now) - now }
  return null
}

/* ── Dừng / chạy tiếp ────────────────────────────────────────────────────── */

export function checkStopReason(s: Pick<DryerStop, "reason" | "assetId" | "note">): { ok: true } | Fail {
  if (!s.reason) return fail("Chọn lý do dừng lò.")
  if (s.reason === "hu_may" && !s.assetId) return fail("Chọn thiết bị hư.")
  if (s.reason === "khac" && !s.note?.trim()) return fail("Nhập nội dung lý do dừng.")
  return { ok: true }
}

/** DỪNG: lò ngưng ngay, lý do chọn sau. */
export function stopNow(st: DryerState, now: number): { ok: true; st: DryerState } | Fail {
  if (st.t0 == null) return fail("Lò chưa chạy.")
  if (isStopped(st)) return fail("Lò đang dừng.")
  return { ok: true, st: { ...st, stops: [...st.stops, { from: now, to: null, reason: null, pressedAt: now }] } }
}

/** Ghi lý do cho lần dừng đang mở. */
export function setStopReason(
  st: DryerState, r: Pick<DryerStop, "reason" | "assetId" | "note">,
): { ok: true; st: DryerState } | Fail {
  if (!isStopped(st)) return fail("Lò không dừng.")
  const c = checkStopReason(r)
  if (!c.ok) return c
  return { ok: true, st: { ...st, stops: st.stops.map((s) => (s.to == null ? { ...s, ...r } : s)) } }
}

/**
 * Ngưng lùi (quên bấm dừng): thùng `box` trở đi về lại lò. Được đi qua kiện đã gửi (chỉ tính lại giờ khi chạy tiếp),
 * không được lùi quá thùng cuối của kiện KT thiết bị đã kiểm và mốc kết thúc ca trước.
 */
export function lateStop(
  st: DryerState, kiens: DryerKien[], cfg: DryerConfig, box: number, now: number,
): { ok: true; st: DryerState } | Fail {
  if (st.t0 == null) return fail("Lò chưa chạy.")
  if (isStopped(st)) return fail("Lò đang dừng.")
  if (box < 1 || box > exitedCount(st, now)) return fail("Thùng chưa ra lò.")
  if (box <= st.lockTo) return fail("Không lùi quá mốc kết thúc ca trước.")
  const A = allocate(kiens, st, cfg)
  const lastGate = kiens.reduce((m, k, i) => (k.gateAt ? Math.max(m, lastBoxOf(A[i])) : m), 0)
  if (box <= lastGate) return fail("Không lùi quá kiện KT thiết bị đã kiểm.")
  const stop: DryerStop = {
    from: exitAt(st, box) - LATE_STOP_LEAD_MS, to: null, reason: null, atBox: box, late: true, pressedAt: now,
  }
  return { ok: true, st: { ...st, stops: [...st.stops, stop] } }
}

/** CHẠY TIẾP. `retimed` = kiện đã gửi đổi giờ ra lò (⇒ tính lại quet_luc). */
export function resume(
  st: DryerState, kiens: DryerKien[], cfg: DryerConfig, now: number,
): { ok: true; st: DryerState; kiens: DryerKien[]; retimed: { id: string; exitAt: number }[] } | Fail {
  const open = st.stops.find((s) => s.to == null)
  if (!open) return fail("Lò không dừng.")
  const c = checkStopReason(open)
  if (!c.ok) return c
  const next = { ...st, stops: st.stops.map((s) => (s === open ? { ...s, to: now } : s)) }
  const A = allocate(kiens, next, cfg)
  const retimed: { id: string; exitAt: number }[] = []
  const out = kiens.map((k, i) => {
    if (!k.sentAt) return k
    const at = exitAt(next, lastBoxOf(A[i]))
    if (at === k.sentExit) return k
    retimed.push({ id: k.id, exitAt: at })
    return { ...k, sentExit: at }
  })
  return { ok: true, st: next, kiens: out, retimed }
}

/* ── Kết thúc ca ─────────────────────────────────────────────────────────── */

export type EndShiftPlan = {
  /** Phần kiện thuộc ca này / ca sau: vị trí kiện + số bành */
  a: { i: number; banh: number }[]
  b: { i: number; banh: number }[]
  /** Kiện quét trước chưa ra bành nào ⇒ xoá */
  drop: number[]
  /** Kiện của ca này còn chờ KT thiết bị ⇒ chưa kết thúc được */
  gate: number[]
  /** Số bành của ca này đã ra lò mà chưa có kiện */
  missing: number
}

/** Mốc `p` = vị trí bành liên tục (hết `p` bành đầu thuộc ca này); xem `endShiftPos`. */
export function endShiftPlan(
  p: number, kiens: DryerKien[], st: DryerState, cfg: DryerConfig, now: number,
): EndShiftPlan {
  const out = cumTo(st, cfg, exitedCount(st, now))
  const need = needsGate(kiens)
  const plan: EndShiftPlan = { a: [], b: [], drop: [], gate: [], missing: 0 }
  let covered = st.gaps.reduce((n, g) => n + Math.max(0, Math.min(g.to, p) - g.from), 0)
  place(kiens, st, cfg).forEach((sl, i) => {
    const k = kiens[i]
    const na = sl.reduce((n, s) => n + Math.max(0, Math.min(s.pos + s.banh, p) - s.pos), 0)
    const nb = k.banh - na
    covered += na
    if (k.sentAt && k.shiftIdx !== st.shiftIdx) return // ca cũ đã chốt
    if (!k.sentAt && na > 0 && need[i] && !k.gateAt) plan.gate.push(i)
    if (na > 0) plan.a.push({ i, banh: na })
    if (nb === 0) return
    if (na > 0 || k.sentAt || sl[0].pos < out) plan.b.push({ i, banh: nb })
    else plan.drop.push(i)
  })
  plan.missing = Math.max(0, p - covered)
  return plan
}

export const endShiftPos = (st: DryerState, cfg: DryerConfig, cut: number, banh: number): number =>
  cumTo(st, cfg, cut - 1) + banh

export type EndShiftResult = {
  ok: true
  st: DryerState
  kiens: DryerKien[]
  plan: EndShiftPlan
  /** id kiện bị xoá */
  dropped: string[]
}

/** Kết thúc ca (lò không dừng): thùng cuối `cut`, ca này lấy `banh` bành trong thùng đó, phần còn lại là ca sau. */
export function applyEndShift(
  st: DryerState, kiens: DryerKien[], cfg: DryerConfig,
  p: { cut: number; banh: number; nextCa: string; now: number; confirmMissing?: boolean },
): EndShiftResult | Fail {
  const cap = capOf(st, cfg, p.cut)
  if (p.cut <= st.lockTo || p.cut > exitedCount(st, p.now)) return fail("Thùng cuối của ca phải là thùng đã ra lò trong ca này.")
  if (!Number.isInteger(p.banh) || p.banh < 0 || p.banh > cap) return fail(`Số bành phải từ 0 đến ${cap}.`)
  if (p.nextCa === st.ca) return fail("Ca nhận phải khác ca đang kết thúc.")
  const pos = endShiftPos(st, cfg, p.cut, p.banh)
  const plan = endShiftPlan(pos, kiens, st, cfg, p.now)
  if (plan.gate.length) {
    return fail(`Chưa KT thiết bị: ${plan.gate.map((i) => `${kiens[i].lo}-${kiens[i].kien}`).join(", ")}.`)
  }
  if (plan.missing > 0 && !p.confirmMissing) {
    return fail(`Còn ${plan.missing} bành đã ra lò chưa có kiện — quét bù, lùi mốc hoặc xác nhận bỏ trống.`)
  }

  const shiftIdx = st.shiftIdx + 1
  const next: DryerState = {
    ...st,
    lockTo: p.cut,
    base: p.banh === cap ? p.cut : p.cut - 1,
    shiftIdx,
    ca: p.nextCa,
    splits: [...st.splits, { box: p.cut, a: p.banh, b: cap - p.banh, shiftIdx: st.shiftIdx, caA: st.ca, caB: p.nextCa }],
    gaps: plan.missing > 0 ? [...st.gaps, { from: pos - plan.missing, to: pos }] : st.gaps,
    closed: [...st.closed, { shiftIdx: st.shiftIdx, ca: st.ca, base: st.base, to: p.banh > 0 ? p.cut : p.cut - 1 }],
  }

  const aN = new Map(plan.a.map((x) => [x.i, x.banh]))
  const bN = new Map(plan.b.map((x) => [x.i, x.banh]))
  const drop = new Set(plan.drop)
  const out: DryerKien[] = []
  kiens.forEach((k, i) => {
    if (drop.has(i)) return
    const na = aN.get(i) ?? 0
    const nb = bN.get(i) ?? 0
    if (!na && !nb) return void out.push(k)
    if (na > 0) out.push({ ...k, banh: na, sentAt: k.sentAt ?? p.now, part: nb > 0 || k.part })
    if (nb > 0) {
      const moved = { ...k, id: na > 0 ? `${k.id}~${shiftIdx}` : k.id, banh: nb, ca: p.nextCa, shiftIdx, gateAt: null, part: na > 0 || k.part }
      out.push(k.sentAt ? { ...moved, reCa: true } : { ...moved, cont: na > 0 || k.cont })
    }
  })
  // Giờ ra lò của phần thuộc ca này = thùng cuối của CHÍNH phần đó
  const A = allocate(out, next, cfg)
  const done = out.map((k, i) => (k.shiftIdx === st.shiftIdx ? { ...k, sentExit: exitAt(next, lastBoxOf(A[i]), p.now) } : k))
  return { ok: true, st: next, kiens: done, plan, dropped: plan.drop.map((i) => kiens[i].id) }
}

/* ── Kiểm tra chất lượng ─────────────────────────────────────────────────── */

const r2 = (v: number) => Math.round(v * 100) / 100
const off = (v: number, ref: number, tol: number) => Math.abs(v - ref) > tol + 1e-9
const outOf = (v: number, r: [number, number]) => v < r[0] || v > r[1]

/** Số cân lại điền sẵn (bành + bọc, lệch −/0/+ dung sai), cố định theo thùng. KHÔNG phải số cân thật. */
export function defaultReweigh(box: number, cfg: DryerConfig): number {
  const step = (((box * 2654435761) >>> 0) % 3) - 1
  return r2(cfg.loaiBanh + cfg.bocKg + step * cfg.canDungSai)
}

export const defaultQc = (box: number, cfg: DryerConfig): BoxQc => ({
  cut: true, cutN: 1, kg: defaultReweigh(box, cfg), fe: true, nonfe: true, sus: true, metN: 1,
})

export const reweighOff = (kg: number, cfg: DryerConfig): boolean => off(kg, cfg.loaiBanh + cfg.bocKg, cfg.canDungSai)
export const qcBad = (q: BoxQc, cfg: DryerConfig): boolean => !q.cut || reweighOff(q.kg, cfg) || !(q.fe && q.nonfe && q.sus)

/** Các mục KT thiết bị sai (chỉ tô đỏ, không chặn). */
export function gateBad(g: DryerGate, cfg: DryerConfig) {
  return {
    metal: !(g.fe && g.nonfe && g.sus),
    scale: off(g.kg, cfg.loaiBanh, cfg.canDungSai),
    t1: off(g.t1, g.refT1, cfg.tempTol),
    t2: off(g.t2, g.refT2, cfg.tempTol),
    mc2: outOf(g.mc2, cfg.mc2),
    mc5: outOf(g.mc5, cfg.mc5),
  }
}

/* ── Dòng phiếu F05 / F13 ────────────────────────────────────────────────── */

export type F05Row = {
  /** Số thùng trong ca (từ 1) và số thùng liên tục của lò */
  so: number
  box: number
  vao: number
  ra: number
  kgVi: number
  /** Số bành của ca này; khác `banhThung` khi thùng chia đôi giữa 2 ca */
  banh: number
  banhThung: number
  soKiem: number
  canLai: number
  /** true = số điền sẵn, trực ca chưa nhập */
  canDienSan: boolean
  canLech: boolean
  /** Số bành lỗi; 0 = Đạt */
  catLoi: number
  klLoi: number
  klMau: ("Fe" | "Non-Fe" | "SUS")[]
  lots: string[]
  stops: DryerStop[]
}

export function f05Rows(
  st: DryerState, kiens: DryerKien[], cfg: DryerConfig, qc: Record<number, BoxQc>, shift: DryerShift, now: number,
): F05Row[] {
  const A = allocate(kiens, st, cfg)
  const rows: F05Row[] = []
  for (let box = shift.base + 1; box <= shift.to; box++) {
    const cap = capOf(st, cfg, box)
    const ra = exitAt(st, box, now)
    const raTruoc = exitAt(st, box - 1, now)
    const split = st.splits.find((s) => s.box === box)
    const q = qc[box] ?? defaultQc(box, cfg)
    const klMau: F05Row["klMau"] = []
    if (!q.fe) klMau.push("Fe")
    if (!q.nonfe) klMau.push("Non-Fe")
    if (!q.sus) klMau.push("SUS")
    rows.push({
      so: box - shift.base,
      box,
      vao: inAt(st, cfg, box, now),
      ra,
      kgVi: kgPerTray(cfg, cap),
      banh: !split ? cap : split.shiftIdx === shift.shiftIdx ? split.a : split.b,
      banhThung: cap,
      soKiem: checkCount(cap),
      canLai: q.kg,
      canDienSan: !qc[box],
      canLech: reweighOff(q.kg, cfg),
      catLoi: q.cut ? 0 : q.cutN,
      klLoi: klMau.length ? q.metN : 0,
      klMau,
      lots: kiens.filter((k, i) => k.shiftIdx === shift.shiftIdx && A[i].some((s) => s.box === box)).map((k) => `${k.lo}-${k.kien}`),
      stops: st.stops.filter((s) => s.from >= raTruoc && s.from < ra),
    })
  }
  return rows
}

export type F13Row = {
  at: number
  lo: string
  fe: boolean
  nonfe: boolean
  sus: boolean
  kg: number
  t1: number
  t2: number
  dryMs: number
  by: string
  bad: ReturnType<typeof gateBad>
}

/** 1 dòng / lần KT thiết bị, theo giờ kiểm. */
export function f13Rows(gates: DryerGate[], cfg: DryerConfig): F13Row[] {
  return [...gates].sort((a, b) => a.at - b.at).map((g) => ({
    at: g.at, lo: `${g.lo}-${g.kien}`, fe: g.fe, nonfe: g.nonfe, sus: g.sus, kg: g.kg, t1: g.t1, t2: g.t2,
    dryMs: g.dryMs, by: g.by, bad: gateBad(g, cfg),
  }))
}
