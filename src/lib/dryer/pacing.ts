/**
 * Lò sấy — engine THUẦN tính nhịp thùng / kiện / ca (F05, F13).
 * Không import gì: dùng chung cho trình duyệt và server action. Mọi hàm trả dữ liệu mới, không sửa đầu vào.
 *
 * Quy ước:
 * - Giờ = ms epoch. `now` luôn do nơi gọi truyền vào.
 * - Thùng #k đếm liên tục từ lúc lò chạy (k = 1, 2, …), KHÔNG reset theo ca; số hiển thị theo ca = `boxLabel`.
 * - Kiện tự xếp lên thùng theo thứ tự quét; trực ca đổi được thùng nào vào kiện nào (`pins`) vì thực tế 2 người vô 2 kiện
 *   song song, hoặc 1 bành trong thùng sang lô ngoại lệ. Một thùng chứa bao nhiêu kiện cũng được, miễn đủ chỗ.
 * - So ca bằng `shiftIdx` (tăng dần trong phiên lò), chữ A/B/C chỉ để hiển thị.
 */

import { effectiveBaleKg } from "@/lib/product-grade"
import type { PackCheck } from "./pack"

export type DryerConfig = {
  soThung: number
  banhMacDinh: number
  banhChuan: number
  banhMax: number
  maxCho: number
  soHoc: number
  /** Loại bành mặc định (kg); kiện có loại riêng ở `DryerKien.loaiBanh` */
  loaiBanh: number
  /** Số bành đầy 1 thùng theo loại bành. Không có = mọi loại đều `banhMacDinh`. */
  capByBale?: Record<string, number>
  bocKg: number
  canDungSai: number
  /** Dung sai cân (kg) riêng của loại bành; loại không có ở đây dùng `canDungSai` */
  tolByBale?: Record<string, number>
  tempTol: number
  /** Mủ nước: bề dày tờ mủ sau máy cán số 3 (mm). Có = KT thiết bị ghi MC3 thay MC2 / MC5 */
  mc3?: [number, number]
  /** Mủ nước: thời gian để ráo tối đa (phút); tối thiểu = thời gian ra lò 1 thùng của chế độ đang chạy */
  raoMax?: number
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
/** Thùng đủ giờ sấy nhờ lúc cúp điện vẫn chừa lại bấy nhiêu, để giờ ra rơi SAU lúc chạy lại chứ không phải lúc ngưng */
const POWER_LEFT_MS = 1

/** `cho_ca` = dừng chờ ca sau nhận lò (app tự ghi). `doi_ca` chỉ còn ở dữ liệu cũ: đổi ca nay là tắt lò (`applyEndShift`, nextCa null). */
export type DryerStopReason = "hu_may" | "mat_dien" | "cho_nl" | "cho_ca" | "doi_ca" | "khac"

export type DryerStop = {
  from: number
  to: number | null
  reason: DryerStopReason | null
  assetId?: string | null
  /** Bản chụp "Mã - Tên" thiết bị hư, in F05 */
  assetName?: string | null
  note?: string
  atBox?: number | null
  late?: boolean
  /** Giờ bấm thật (khác `from` khi ngưng lùi) */
  pressedAt?: number
}

/**
 * Từ thời điểm `from`, mỗi thùng cách nhau 1 LƯỢT = sấy `dryMs` + xích quay đẩy thùng `pushMs` (đồng hồ lò chỉ đếm lại khi xích dừng).
 * Không có `pushMs` = phiên lò cũ, chưa tính giờ xích.
 */
export type DryerDry = { from: number; dryMs: number; pushMs?: number }
/** Xích quay 20–45 giây tuỳ thùng nặng nhẹ; trực ca đổi ở màn lò */
export const DEFAULT_PUSH_MS = 30_000
const PUSH_MAX_MS = 90_000
const pitchOf = (d: DryerDry): number => d.dryMs + (d.pushMs ?? 0)

/**
 * Bù giờ tại thùng `box`: thùng đó và mọi thùng sau ra trễ (+) / sớm (−) `ms`. `dryMs` = 1 lượt lúc bù, để quy ra phần lượt chạy
 * (bù rồi mới ngưng / đổi nhịp vẫn đúng). `power` = phần app tự trừ vì mủ vẫn chín trong lúc cúp điện (`resume`), để riêng với
 * phần trực ca bù tay; 1 thùng có thể có nhiều dòng.
 */
export type DryerAdjust = { box: number; ms: number; dryMs: number; power?: boolean; /** "Cho ra ngay": trực ca đẩy thùng ra trước giờ */ som?: EarlyOut }
export type EarlyReason = "nhao" | "qua_nhiet" | "khac"
export type EarlyOut = { lyDo: EarlyReason; note?: string }

/** Thùng cuối của ca `shiftIdx`: `a` bành ca đó, `b` bành ca kế tiếp */
export type DryerSplit = { box: number; a: number; b: number; shiftIdx: number; caA: string; caB: string }

/**
 * Phần của thùng đã ghim cho 1 kiện; id null = bành ra lò không có kiện, đã xác nhận bỏ trống.
 * id null + `due` = CHỖ GIỮ: phần còn lại của kiện vắt 2 ca, chờ ca sau quét lại đúng kiện đó (`dueOf`).
 */
export type DryerPin = { id: string | null; banh: number; due?: string; /** Loại bành của phần id null, khi khác mặc định */ loai?: number }

/** Ca gồm các thùng base+1 … to */
export type DryerShift = { shiftIdx: number; ca: string; base: number; to: number }

export type DryerLeft = { vao: number; ca: string }

/**
 * Ca trước đã giao lò nhưng CHƯA nhập kiện cuối + số bành (`countShift`). Gồm các thùng base+1 … to. Trong lúc chờ: kiện của ca đó vẫn
 * tự xếp thùng như khi đang chạy, không kiện nào được gửi vào Thành phẩm. `lock` = `lockTo` trước lúc giao.
 */
export type DryerPend = {
  shiftIdx: number; ca: string; base: number; lock: number; to: number; at: number
  /** Ngày SX của ca đó (máy chủ ghi) */
  ngaySx?: string
  /** Tắt lò sau ca này: "keep" = mủ còn trong lò, "empty" = đã ra hết thùng */
  off?: "keep" | "empty"
  /** Tắt lò lùi giờ: các lần dừng / bù giờ trước khi lùi, để hoàn tác */
  back?: Pick<DryerState, "stops" | "adjusts">
}

export type DryerState = {
  /** Giờ thùng `originBox` ra lò; mọi thùng sau tính từ mốc này */
  t0: number | null
  originBox: number
  /** Giờ lò bắt đầu chạy do trực ca nhập (phiên cũ không có); đồng hồ thùng tính từ `t0`, không tính từ đây */
  startedAt?: number
  dry: DryerDry[]
  stops: DryerStop[]
  /** Số bành sửa riêng từng thùng */
  caps: Record<number, number>
  /** Số bành ở `caps` tính theo loại bành nào, khi khác mặc định */
  capLoai?: Record<number, number>
  /** Từ thùng `box` trở đi mặc định `banh` bành (trực ca đặt); thùng sửa riêng vẫn theo `caps`. Xếp theo `box` tăng dần. */
  capFrom?: { box: number; banh: number; loai?: number }[]
  /** Thùng trực ca đã sửa thông số (chỉ để tô khác màu) */
  edited?: number[]
  /** Ca trước đã chốt, ca `ca` CHƯA vào nhận lò: `from` = giờ chốt. Thùng ra trong lúc chờ thuộc ca nhận. */
  wait?: { from: number } | null
  /** Thùng ≤ lockTo thuộc ca đã kết thúc: khoá mọi thứ */
  lockTo: number
  base: number
  shiftIdx: number
  ca: string
  /** Ca đã nạp thùng TRƯỚC khi phiên lò này chạy; null = lò rỗng, không có ca trước */
  prevCa: string | null
  splits: DryerSplit[]
  /** Thùng ⇒ các phần đã ghim (trực ca chọn, kiện đã gửi, ca đã đóng); phần còn lại tự xếp */
  pins: Record<number, DryerPin[]>
  closed: DryerShift[]
  adjusts?: DryerAdjust[]
  /** Mủ phiên trước để lại trong lò (tắt lò đổi ca): thùng #1…#n của phiên này đã vào lò lúc nào, ca nào phả */
  left?: DryerLeft[]
  /** `key` các lô đã KT thiết bị ở lần trước (ca trước / phiên lò trước): mỗi lô chỉ kiểm 1 lần */
  gated?: string[]
  pend?: DryerPend
}

export type DryerKien = {
  id: string
  /** Nhận diện lô: chủng loại + mã lô có năm (`lotKey`). "12cs" của CSR10 và CSR20 là 2 lô khác nhau. */
  key: string
  /** Mã lô có hậu tố, không năm: "2300cs" — chỉ để hiển thị */
  lo: string
  kien: "A" | "B" | "C" | "D"
  banh: number
  /** Loại bành (kg); không có = mặc định của dây chuyền */
  loaiBanh?: number
  /** Kiện lấy mủ từ 2 hồ: mỗi hồ là 1 phần riêng (id hồ), để ca sau quét lại vào đúng chỗ giữ */
  phan?: string | null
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
  /** Kiện ngoại lệ (lô / chủng loại khác): chỉ nhận bành trực ca gán tay, không tự xếp, không KT thiết bị riêng */
  manual?: boolean
  /** Kiện ca trước chuyển (toàn bộ / một phần) sang ca này */
  reCa?: boolean
}

/** `kgManual`: trực ca đã chỉnh số cân; không có ⇒ `kg` chỉ là số điền sẵn */
export type BoxQc = {
  cut: boolean; cutN: number; kg: number; kgManual?: boolean; fe: boolean; nonfe: boolean; sus: boolean; metN: number
  /** Tình trạng cốm: 1 cứng, 2 vừa, 3 mềm. Không có = vừa. */
  com?: number
}
export const COM_VUA = 2

export type DryerGate = {
  key: string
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
  /** Mủ tạp: MC2, MC5; Mủ nước: MC3 */
  mc2?: number
  mc5?: number
  mc3?: number
  /** Loại bành đem cân (Mủ nước); không có = loại mặc định */
  loai?: number
  dryMs: number
  /** Cân ép, bao gói của lô (phiếu F07); lần kiểm trước 2026-12-30 không có */
  ep?: PackCheck
  /** Lúc sửa lại lần kiểm này; `at` vẫn là giờ kiểm */
  fix?: number
  /** Lô ngoại lệ / CSR5 vừa đầy: chỉ có số cân ép, KHÔNG phải lần KT thiết bị (không lên F13) */
  packOnly?: true
}

/** Mỗi lô chỉ lấy lần ghi sau cùng (lần sửa thay lần kiểm) */
export function latestGates(gates: DryerGate[]): DryerGate[] {
  const m = new Map<string, DryerGate>()
  for (const g of gates) {
    const id = `${g.shiftIdx}|${g.key}|${g.lo}|${g.kien}`
    const o = m.get(id)
    if (!o || (g.fix ?? g.at) >= (o.fix ?? o.at)) m.set(id, g)
  }
  return [...m.values()]
}

export type BoxSlice = { box: number; banh: number }
export type KienState = "sent" | "wait" | "gate" | "grace" | "ready"
export type Fail = { ok: false; error: string }
const fail = (error: string): Fail => ({ ok: false, error })

export const stripYear = (maLo: string): string => maLo.replace(/\/\d+$/, "")
export const lotKey = (loaiCsr: string, maLo: string): string => `${loaiCsr.trim()}|${maLo.trim()}`.toLowerCase()
export const dueOf = (k: Pick<DryerKien, "key" | "kien" | "phan">): string => `${k.key}|${k.kien}${k.phan ? `|${k.phan}` : ""}`
/** Chỗ giữ ⇒ tên kiện để hiển thị */
export function dueKien(due: string): { lo: string; kien: string } {
  const [, maLo, kien] = due.split("|")
  return { lo: stripYear(maLo), kien }
}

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

type StartInput = { dryMs: number; pushMs?: number; ca: string; shiftIdx?: number }
const dryOf = (from: number, p: Pick<DryerDry, "dryMs" | "pushMs">): DryerDry => ({ from, dryMs: p.dryMs, ...(p.pushMs != null ? { pushMs: p.pushMs } : {}) })

function newState(t0: number, originBox: number, prevCa: string | null, p: StartInput): DryerState {
  return {
    t0, originBox, prevCa,
    dry: [dryOf(t0, p)],
    stops: [], caps: {}, lockTo: 0, base: 0, shiftIdx: p.shiftIdx ?? 1, ca: p.ca, splits: [], pins: {}, closed: [],
  }
}

/** Phiên mới khi trong lò còn thùng của ca `prevCa`. `firstExit` = giờ ra thùng #01. */
export const startState = (p: StartInput & { firstExit: number; prevCa: string; left?: DryerLeft[]; startedAt?: number }): DryerState => ({
  ...newState(p.firstExit - pitchOf(dryOf(0, p)), 0, p.prevCa, p), ...(p.left?.length ? { left: p.left } : {}), ...(p.startedAt != null ? { startedAt: p.startedAt } : {}),
})

/** Các thùng còn nằm trong lò sau khi phiên `st` tắt (thùng cuối đã chốt là `lockTo`), để phiên sau ghi đúng giờ vào lò và ca phả. */
export const leftInOven = (st: DryerState, cfg: DryerConfig): DryerLeft[] =>
  Array.from({ length: cfg.soThung }, (_, i) => ({ vao: inAt(st, cfg, st.lockTo + 1 + i), ca: caPhaOf(st, cfg, st.lockTo + 1 + i) }))
    .filter((x) => Number.isFinite(x.vao))

/**
 * Phiên mới khi lò TRỐNG (đầu mùa): `loadAt` = lúc đẩy thùng #01 vào. Thùng trống bị đẩy ra không đếm;
 * #01 ra sau đủ 30 lượt, #01–#30 do chính ca này phả.
 */
export const startEmptyState = (p: StartInput & { loadAt: number }, cfg: DryerConfig): DryerState =>
  ({ ...newState(p.loadAt, 1 - cfg.soThung, null, p), startedAt: p.loadAt })

/** Đổi thời gian sấy: đổi tốc độ NGAY, phần lượt còn lại của thùng đang chạy theo tốc độ mới. */
export function changeDry(st: DryerState, dryMs: number, now: number): DryerState {
  return { ...st, dry: [...st.dry.filter((d) => d.from < now), dryOf(now, { dryMs, pushMs: currentDry(st).pushMs })] }
}

/** Đổi thời gian xích từ thùng kế trở đi: tính lại cả lượt đang chạy, thùng đã ra giữ nguyên giờ. */
export function setPush(st: DryerState, ms: number, now: number): { ok: true; st: DryerState } | Fail {
  if (st.t0 == null) return fail("Lò chưa chạy.")
  if (!Number.isInteger(ms) || ms < 0 || ms > PUSH_MAX_MS) return fail(`Thời gian xích phải từ 0 đến ${PUSH_MAX_MS / 1000} giây.`)
  const p = phase(st, now)
  const last = p < 0 ? Math.floor(p + 1e-5) : exitedCount(st, now) // lò trống đầu mùa: thùng trống cũng tính lượt
  const from = Math.max(st.t0, exitAt(st, last, now))
  const dry = [...st.dry].sort((a, b) => a.from - b.from)
  const cur = dry.filter((d) => d.from <= from).pop() ?? dry[0]
  return {
    ok: true,
    st: { ...st, dry: [...dry.filter((d) => d.from < from), dryOf(from, { ...cur, pushMs: ms }), ...dry.filter((d) => d.from > from).map((d) => ({ ...d, pushMs: ms }))] },
  }
}

/* ── Đồng hồ lò ──────────────────────────────────────────────────────────── */

/** `pitch` = 1 lượt (sấy + xích) */
type RunSegment = { start: number; end: number; pitch: number }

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
      if (end > start) out.push({ start, end, pitch: pitchOf(d) })
    })
  }
  return out
}

/** Tổng bù từng thùng (phần lượt chạy), theo thứ tự thùng */
function adjustsOf(st: DryerState): { box: number; u: number }[] {
  const sum = new Map<number, number>()
  for (const a of st.adjusts ?? []) sum.set(a.box, (sum.get(a.box) ?? 0) + a.ms / a.dryMs)
  return [...sum].map(([box, u]) => ({ box, u })).sort((a, b) => a.box - b.box)
}
/** Phần trực ca bù tay ở thùng `box` */
export const manualAdjust = (st: DryerState, box: number): DryerAdjust | undefined => st.adjusts?.find((a) => a.box === box && !a.power && !a.som)
export const earlyOut = (st: DryerState, box: number): EarlyOut | undefined => st.adjusts?.find((a) => a.box === box && a.som)?.som
const currentDry = (st: DryerState): DryerDry => st.dry.reduce((m, d) => (d.from >= m.from ? d : m), st.dry[0])
/** Thời gian sấy / thời gian xích / cả lượt đang áp dụng */
export const currentDryMs = (st: DryerState): number => currentDry(st).dryMs
export const currentPushMs = (st: DryerState): number => currentDry(st).pushMs ?? 0
export const currentPitch = (st: DryerState): number => pitchOf(currentDry(st))

/**
 * Giờ thùng #k ra lò. Ngưng đúng lúc thùng ra ⇒ thùng đó đã ra.
 * Lò đang ngưng: có `now` ⇒ giờ dự kiến nếu chạy lại ngay; không có ⇒ Infinity (chưa biết).
 * Thùng trước mốc `originBox`: suy lùi theo thời gian sấy đầu phiên (dùng cho giờ vào lò).
 */
export function exitAt(st: DryerState, k: number, now?: number): number {
  if (st.t0 == null) return Infinity
  let need = k - st.originBox
  if (need <= 0) return st.t0 + need * firstPitch(st)
  for (const a of st.adjusts ?? []) if (a.box <= k) need += a.ms / a.dryMs
  for (const s of runSegments(st, now)) {
    const end = s.start + need * s.pitch
    if (end <= s.end + 1e-3) return Math.ceil(end - 1e-3)
    need -= (s.end - s.start) / s.pitch
  }
  return Infinity
}

function firstPitch(st: DryerState): number {
  return pitchOf(st.dry.reduce((m, d) => (d.from < m.from ? d : m), st.dry[0]))
}

/** Giờ thùng #k vào lò = lúc thùng #(k − số thùng trong lò) ra, tức đã gồm thời gian ngưng. */
export function inAt(st: DryerState, cfg: DryerConfig, k: number, now?: number): number {
  return st.left?.[k - 1]?.vao ?? exitAt(st, k - cfg.soThung, now)
}

/** Vị trí liên tục của lò = số thùng đã ra, có phần lẻ (cho chuyển động mượt). Âm khi lò trống mới bắt đầu nạp. */
export function phase(st: DryerState, now: number): number {
  let p = st.originBox
  for (const s of runSegments(st, now)) {
    if (s.start >= now) break
    p += (Math.min(s.end, now) - s.start) / s.pitch
  }
  // Lượt của thùng được bù dài / ngắn hơn 1 lượt thường ⇒ xe chạy chậm / nhanh hơn trong đúng lượt đó
  for (const a of adjustsOf(st)) {
    const from = a.box - 1
    if (p <= from) break
    p = p < a.box + a.u ? from + (p - from) / (1 + a.u) : p - a.u
  }
  return p
}

/** Xích quay quá ngắn vẫn cho hình chạy ít nhất từng này, mắt mới kịp thấy */
const SHOW_PUSH_MS = 5000

/** Vị trí để VẼ: đứng yên suốt lúc sấy, xích quay thì cả hàng chạy dần đúng 1 thùng và tới nơi lúc thùng ra lò. */
export function stepPhase(st: DryerState, now: number): number {
  const p = phase(st, now)
  const n = Math.floor(p + 1e-6)
  const part = Math.min(1, Math.max(currentPushMs(st), SHOW_PUSH_MS) / currentPitch(st))
  return n + Math.min(1, Math.max(0, (p - n - (1 - part)) / part))
}

export function exitedCount(st: DryerState, now: number): number {
  if (st.t0 == null) return 0
  let n = Math.max(0, Math.floor(phase(st, now)))
  while (exitAt(st, n + 1, now) <= now) n++
  while (n > 0 && exitAt(st, n, now) > now) n--
  return n
}

export const isStopped = (st: DryerState): boolean => st.stops.some((s) => s.to == null)

/* ── Thùng ───────────────────────────────────────────────────────────────── */

/*
 * Thùng chứa được nhiều loại bành: mỗi loại có số bành đầy thùng riêng, bành loại nào chiếm 1 / số đó. Vd 8 bành 35 kg (đầy = 14) và
 * 10 bành 20 kg (đầy = 24) vừa 1 thùng. Dây chuyền không khai `capByBale` ⇒ mọi loại như nhau, tức chỉ đếm số bành.
 */
const EPS = 1e-6
export const baleOf = (k: Pick<DryerKien, "loaiBanh">, cfg: DryerConfig): number => k.loaiBanh ?? cfg.loaiBanh
const capGroup = (cfg: DryerConfig, loai: number): number => (cfg.capByBale ? loai : cfg.loaiBanh)
const fullCap = (cfg: DryerConfig, loai: number): number => cfg.capByBale?.[String(loai)] ?? cfg.banhMacDinh
/** 14,5 bành / thùng = 1 bành vắt 2 thùng; số bành của kiện luôn nguyên */
const isHalf = (n: number): boolean => !Number.isInteger(n) && Number.isInteger(n * 2)
const isBanh = (n: number): boolean => Number.isInteger(n * 2)
const loaiTag = (cfg: DryerConfig, loai: number) => (loai === cfg.loaiBanh ? {} : { loai })

/** Số bành mặc định của thùng #k khi không sửa riêng, nếu chỉ chứa bành loại `loai` */
export const defaultCap = (st: DryerState, cfg: DryerConfig, k: number, loai = cfg.loaiBanh): number =>
  st.capFrom?.filter((x) => x.box <= k && (x.loai ?? cfg.loaiBanh) === capGroup(cfg, loai)).pop()?.banh ?? fullCap(cfg, loai)
/** Số bành loại `loai` đầy thùng #k, có thể lẻ khi thùng được sửa theo loại khác */
function rawCap(st: DryerState, cfg: DryerConfig, k: number, loai: number): number {
  if (st.caps[k] == null) return defaultCap(st, cfg, k, loai)
  const own = st.capLoai?.[k] ?? cfg.loaiBanh
  return own === capGroup(cfg, loai) ? st.caps[k] : (st.caps[k] * fullCap(cfg, loai)) / fullCap(cfg, own)
}
/** Số bành đầy thùng #k nếu chỉ chứa 1 loại bành. Số bành THẬT của thùng (có thể lẫn loại): `boxBanh`. */
export const capOf = (st: DryerState, cfg: DryerConfig, k: number, loai = cfg.loaiBanh): number => {
  const raw = rawCap(st, cfg, k, loai)
  return isHalf(raw) ? raw : Math.floor(raw + EPS)
}
/** Phần thùng đã chiếm (1 = đầy) */
const shareOf = (st: DryerState, cfg: DryerConfig, k: number, xs: { banh: number; loai: number }[]): number =>
  xs.reduce((n, x) => n + x.banh / rawCap(st, cfg, k, x.loai), 0)
/** Còn chỗ cho bao nhiêu bành loại `loai` khi thùng đã có `xs` */
export const boxRoom = (st: DryerState, cfg: DryerConfig, k: number, xs: { banh: number; loai: number }[], loai: number): number => {
  const raw = rawCap(st, cfg, k, loai)
  const q = isHalf(raw) || xs.some((x) => isHalf(x.banh)) ? 2 : 1
  return Math.max(0, Math.floor(raw * (1 - shareOf(st, cfg, k, xs)) * q + EPS) / q)
}
/** Đánh dấu thùng đã sửa thông số */
export const markEdited = (st: DryerState, box: number): DryerState =>
  st.edited?.includes(box) ? st : { ...st, edited: [...(st.edited ?? []), box] }

export const kgPerTray = (cfg: DryerConfig, banh: number, loai = cfg.loaiBanh): number => (banh * effectiveBaleKg(loai)) / cfg.soHoc
/** Số bành phải kiểm ở một thùng, cộng dồn trong ca: `before` = bành ca này đã ra trước thùng đó. 4 thùng 14 bành ⇒ 2, 1, 2, 1. */
export const checkCount = (before: number, banh: number): number =>
  Math.ceil((before + banh) / BANH_MOI_LAN_KIEM) - Math.ceil(before / BANH_MOI_LAN_KIEM)
/** Như trên cho thùng `box` đang mở ở màn lò; `cap` = số bành đang nhập (chưa lưu) */
export function boxCheckCount(st: DryerState, cfg: DryerConfig, box: number, cap?: number, kiens: DryerKien[] = []): number {
  const L = layout(kiens, st, cfg)
  const sh = box > st.base ? null : [...st.closed].reverse().find((x) => box > x.base)
  const own = (b: number, n: number) => {
    const s = st.splits.find((x) => x.box === b)
    return !s ? n : s.shiftIdx === (sh?.shiftIdx ?? st.shiftIdx) ? s.a : s.b
  }
  let before = 0
  for (let b = (sh?.base ?? st.base) + 1; b < box; b++) before += own(b, L.total(b))
  return checkCount(before, own(box, cap ?? L.total(box)))
}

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

/**
 * Ca phả = ca đang trực lúc thùng vào lò — tự suy, không hỏi. VD ca A để lại 30 thùng, ca B hư máy chỉ ra 15 thùng rồi về,
 * hôm sau ca A quay lại: 15 thùng đầu là của chính ca A, 15 thùng sau của ca B. Lò trống đầu mùa ⇒ ca đầu tự phả.
 */
export function caPhaOf(st: DryerState, cfg: DryerConfig, k: number): string {
  if (st.left?.[k - 1]) return st.left[k - 1].ca
  const j = k - cfg.soThung // thùng #k vào lò khi thùng #j ra
  if (j > st.base) return st.ca
  const s = [...st.closed].reverse().find((x) => j > x.base)
  return s?.ca ?? st.prevCa ?? st.closed[0]?.ca ?? st.ca
}

/* ── Phân bổ kiện ────────────────────────────────────────────────────────── */

/** Một phần của thùng. `due` = lấy từ chỗ giữ: `i` null là chưa ai quét, khác null là kiện đã quét lại nhận chỗ. */
type Entry = { i: number | null; banh: number; loai: number; pinned?: boolean; due?: string }
type Layout = {
  kien: BoxSlice[][]
  box: Map<number, Entry[]>
  /** Loại bành của chỗ còn trống trong thùng: theo phần cuối của thùng, thùng trống thì theo thùng có kiện gần nhất phía trước */
  main: (box: number) => number
  /** Số bành thùng `box` khi đầy = phần đã xếp + chỗ trống */
  total: (box: number) => number
}

const sumBanh = (xs: { banh: number }[]) => xs.reduce((n, x) => n + x.banh, 0)

/**
 * Phần ghim trước → kiện quét lại nhận đúng chỗ giữ của nó → chỗ còn trống xếp lần lượt: kiện đã gửi đang thiếu bành
 * (vừa bị đổi thùng), rồi kiện theo thứ tự quét. Kiện ca đã đóng và kiện ngoại lệ không tự xếp.
 */
/** Kiện của ca đang chạy, hoặc của ca trước đang chờ nhập số */
export const isLive = (k: Pick<DryerKien, "shiftIdx">, st: DryerState): boolean => k.shiftIdx === st.shiftIdx || k.shiftIdx === st.pend?.shiftIdx
const firstOpen = (st: DryerState): number => st.pend?.lock ?? st.lockTo

function layout(kiens: DryerKien[], st: DryerState, cfg: DryerConfig): Layout {
  const index = new Map(kiens.map((k, i) => [k.id, i]))
  const box: Layout["box"] = new Map()
  for (const [b, pins] of Object.entries(st.pins)) {
    box.set(Number(b), pins.flatMap((p): Entry[] => {
      if (p.id == null) return [{ i: null, banh: p.banh, loai: p.loai ?? cfg.loaiBanh, due: p.due }]
      const i = index.get(p.id)
      return i === undefined ? [] : [{ i, banh: p.banh, loai: baleOf(kiens[i], cfg), pinned: true }]
    }))
  }
  const pinned = kiens.map(() => 0)
  for (const list of box.values()) for (const x of list) if (x.i != null) pinned[x.i] += x.banh
  const open = kiens
    .map((k, i) => ({ i, sent: !!k.sentAt, need: (k.shiftIdx < st.shiftIdx && !isLive(k, st)) || k.manual ? 0 : k.banh - pinned[i] }))
    .filter((x) => x.need > 0)
    .sort((a, b) => Number(b.sent) - Number(a.sent) || a.i - b.i)
  const boxes = [...box.keys()].sort((a, b) => a - b)
  for (const x of open) {
    const due = dueOf(kiens[x.i])
    const loai = baleOf(kiens[x.i], cfg)
    for (const b of boxes) {
      box.set(b, box.get(b)!.flatMap((e): Entry[] => {
        const n = e.i == null && e.due === due ? Math.min(x.need, e.banh) : 0
        if (!n) return [e]
        x.need -= n
        return [{ ...e, i: x.i, banh: n, loai }, ...(e.banh > n ? [{ ...e, banh: e.banh - n }] : [])]
      }))
    }
  }
  let b = Math.max(1, firstOpen(st))
  for (const x of open) {
    const loai = baleOf(kiens[x.i], cfg)
    while (x.need > 0) {
      const list = box.get(b) ?? []
      const n = Math.min(x.need, boxRoom(st, cfg, b, list, loai))
      if (n > 0) {
        box.set(b, [...list, { i: x.i, banh: n, loai }])
        x.need -= n
      }
      if (x.need > 0) b++
    }
  }
  const kien: Layout["kien"] = kiens.map(() => [])
  for (const [b, list] of [...box].sort((p, q) => p[0] - q[0])) {
    for (const x of list) {
      if (x.i == null) continue
      const same = kien[x.i].find((sl) => sl.box === b)
      if (same) same.banh += x.banh
      else kien[x.i].push({ box: b, banh: x.banh })
    }
  }
  const used = [...box].flatMap(([b, list]) => (list.length ? [b] : [])).sort((p, q) => p - q)
  const main = (k: number) => {
    const near = box.get(k)?.length ? k : used.filter((b) => b < k).pop() ?? used[0]
    return near == null ? cfg.loaiBanh : box.get(near)![near < k || near === k ? box.get(near)!.length - 1 : 0].loai
  }
  const total = (k: number) => {
    const list = box.get(k) ?? []
    return sumBanh(list) + boxRoom(st, cfg, k, list, main(k))
  }
  return { kien, box, main, total }
}

/** Các loại bành trong thùng #k khi đầy, loại vào trước đứng trước */
export type BoxBale = { loai: number; banh: number }
function balesOf(L: Layout, k: number): BoxBale[] {
  const out: BoxBale[] = []
  const list = L.box.get(k) ?? []
  for (const x of [...list, { loai: L.main(k), banh: L.total(k) - sumBanh(list) }]) {
    const same = out.find((y) => y.loai === x.loai)
    if (same) same.banh += x.banh
    else if (x.banh > 0) out.push({ loai: x.loai, banh: x.banh })
  }
  return out
}
/** Khối lượng `n` bành của thùng #k tính từ bành thứ `skip` + 1 */
function partKg(L: Layout, k: number, skip: number, n: number): number {
  const list = L.box.get(k) ?? []
  let from = skip
  let left = n
  return [...list, { loai: L.main(k), banh: L.total(k) - sumBanh(list) }].reduce((kg, x) => {
    const pass = Math.min(from, x.banh)
    from -= pass
    const take = Math.min(left, x.banh - pass)
    left -= take
    return kg + take * effectiveBaleKg(x.loai)
  }, 0)
}
/** Loại nhiều bành nhất: bành cân lại lấy theo loại này */
export const topBale = (bales: BoxBale[], cfg: DryerConfig): number => bales.reduce((m, x) => (x.banh > m.banh ? x : m), { loai: cfg.loaiBanh, banh: 0 }).loai
export const balesKg = (bales: BoxBale[]): number => bales.reduce((n, x) => n + x.banh * effectiveBaleKg(x.loai), 0)

export type BoxFill = { banh: number; bales: BoxBale[]; kgVi: number; /** Loại bành để so số cân lại */ loai: number }
/** Thùng #k chứa gì khi đầy */
export function boxFill(k: number, kiens: DryerKien[], st: DryerState, cfg: DryerConfig): BoxFill {
  const L = layout(kiens, st, cfg)
  const bales = balesOf(L, k)
  return { banh: L.total(k), bales, kgVi: balesKg(bales) / cfg.soHoc, loai: topBale(bales, cfg) }
}
/** Số bành của thùng #k khi đầy */
export const boxBanh = (k: number, kiens: DryerKien[], st: DryerState, cfg: DryerConfig): number => layout(kiens, st, cfg).total(k)
/** Nhiều bành nhất cho phép nếu thùng chỉ chứa loại `loai` */
export const maxBanh = (cfg: DryerConfig, loai = cfg.loaiBanh): number => Math.floor((cfg.banhMax * fullCap(cfg, loai)) / cfg.banhMacDinh + EPS)

/** Lát thùng của từng kiện. */
export function allocate(kiens: DryerKien[], st: DryerState, cfg: DryerConfig): BoxSlice[][] {
  return layout(kiens, st, cfg).kien
}

/** Các kiện trong 1 thùng (để vẽ tấm Thùng); `due` chỉ còn ở phần chưa ai quét lại. */
export function kiensInBox(box: number, kiens: DryerKien[], st: DryerState, cfg: DryerConfig): DryerPin[] {
  return (layout(kiens, st, cfg).box.get(box) ?? []).map((x) =>
    x.i != null ? { id: kiens[x.i].id, banh: x.banh } : { id: null, banh: x.banh, ...(x.due ? { due: x.due } : {}) })
}

export type HeldKien = { due: string; lo: string; kien: string; banh: number; boxes: number[] }

/** Kiện ca trước để dở, ca này phải quét lại: còn thiếu bao nhiêu bành, ở các thùng nào. */
export function heldKiens(kiens: DryerKien[], st: DryerState, cfg: DryerConfig): HeldKien[] {
  const out = new Map<string, HeldKien>()
  for (const [box, list] of [...layout(kiens, st, cfg).box].sort((a, b) => a[0] - b[0])) {
    for (const x of list) {
      if (x.i != null || !x.due) continue
      const h = out.get(x.due) ?? { due: x.due, ...dueKien(x.due), banh: 0, boxes: [] }
      h.banh += x.banh
      h.boxes.push(box)
      out.set(x.due, h)
    }
  }
  return [...out.values()]
}

const lastBoxOf = (sl: BoxSlice[]): number => sl[sl.length - 1]?.box ?? 0

/**
 * Kiện phải KT thiết bị: ĐÚNG 1 lần / 1 lô, xuyên ca = kiện đầu tiên của lô (gồm cả kiện đã kiểm). Lô đã kiểm ở ca trước
 * (`st.gated` hoặc còn kiện mang `gateAt`) thì ca sau không kiểm lại, kể cả kiện vắt qua 2 ca.
 */
export function needsGate(kiens: DryerKien[], st: Pick<DryerState, "gated">): boolean[] {
  const seen = new Set(st.gated)
  for (const k of kiens) if (k.gateAt) seen.add(k.key)
  return kiens.map((k) => {
    if (k.gateAt) return true
    if (k.manual || k.sentAt || seen.has(k.key)) return false
    seen.add(k.key)
    return true
  })
}

/** Vị trí các kiện còn chờ KT thiết bị (= số trên nút KIỂM TRA). */
export function pendingGates(kiens: DryerKien[], st: Pick<DryerState, "gated">): number[] {
  const need = needsGate(kiens, st)
  return kiens.flatMap((k, i) => (need[i] && !k.gateAt && !k.sentAt ? [i] : []))
}

/**
 * KT thiết bị sớm khi kiện chưa ra hết: đã ra ≥ nửa kiện, tức ca này có thể là ca ra nhiều bành hơn (bằng nhau ⇒ ca trước).
 * Chỉ dùng trong tấm Kết thúc ca.
 */
export function canGateEarly(i: number, kiens: DryerKien[], st: DryerState, cfg: DryerConfig, now: number): boolean {
  const k = kiens[i]
  if (!needsGate(kiens, st)[i] || k.gateAt || k.sentAt) return false
  const ex = exitedCount(st, now)
  return isMajority(k, sumBanh(allocate(kiens, st, cfg)[i].filter((x) => x.box <= ex)))
}
const isMajority = (k: DryerKien, banh: number) => banh * 2 >= k.banh

/** Thùng cuối của kiện; Infinity khi chưa đủ bành (kiện ngoại lệ chưa gán hết). */
const doneBox = (k: DryerKien, sl: BoxSlice[]): number => (sumBanh(sl) < k.banh ? Infinity : lastBoxOf(sl))

function stateOf(k: DryerKien, need: boolean, done: number, exited: number, lockTo: number): KienState {
  if (k.sentAt) return "sent"
  if (done > exited) return "wait"
  if (need && !k.gateAt) return "gate"
  if (done === exited && done > lockTo) return "grace" // chờ hết hạn sửa bành thùng cuối
  return "ready"
}

export function kienState(i: number, kiens: DryerKien[], st: DryerState, cfg: DryerConfig, now: number): KienState {
  const A = allocate(kiens, st, cfg)
  return held(st, stateOf(kiens[i], needsGate(kiens, st)[i], doneBox(kiens[i], A[i]), exitedCount(st, now), firstOpen(st)))
}
/** Ca trước chưa nhập số ⇒ chưa biết kiện nào của ca nào; ca sau chưa nhận lò ⇒ chưa chắc lò có chạy thật: không gửi kiện nào */
const held = (st: DryerState, x: KienState): KienState => ((st.pend || st.wait) && (x === "ready" || x === "grace") ? "wait" : x)

/** Ghim toàn bộ thùng của các kiện `ids` (kiện đã gửi không bao giờ tự xê dịch); chỗ giữ các kiện đó đã nhận thì hết. */
function pinAll(kiens: DryerKien[], st: DryerState, cfg: DryerConfig, ids: Set<string>): DryerState {
  if (!ids.size) return st
  const pins: DryerState["pins"] = {}
  for (const [b, list] of layout(kiens, st, cfg).box) {
    pins[b] = list.flatMap((x): DryerPin[] => {
      if (x.i != null && (x.pinned || ids.has(kiens[x.i].id))) return [{ id: kiens[x.i].id, banh: x.banh }]
      return x.i == null || x.due ? [emptyPin(x, cfg)] : []
    })
  }
  return { ...st, pins }
}
const emptyPin = (x: { banh: number; loai: number; due?: string }, cfg: DryerConfig): DryerPin =>
  ({ id: null, banh: x.banh, ...(x.due ? { due: x.due } : {}), ...loaiTag(cfg, x.loai) })

/**
 * Bỏ các kiện đã gửi mà giao dịch bên Thành phẩm đã bị xoá. Các kiện còn lại giữ nguyên thùng (không dồn lên), chỗ trống chờ
 * quét lại. Kiện của ca đã đóng không đụng tới.
 */
export function dropKiens(st: DryerState, kiens: DryerKien[], cfg: DryerConfig, ids: Set<string>): { st: DryerState; kiens: DryerKien[] } {
  const gone = new Set(kiens.filter((k) => isLive(k, st) && ids.has(k.id)).map((k) => k.id))
  if (!gone.size) return { st, kiens }
  const left = kiens.filter((k) => !gone.has(k.id))
  // Bỏ rồi (đã ghi lại phiên lò) thì các kiện khác lại tự xếp như thường
  if (!Object.values(st.pins).some((l) => l.some((p) => p.id != null && gone.has(p.id)))) return { st, kiens: left }
  const s = pinAll(kiens, st, cfg, new Set(left.filter((k) => isLive(k, st)).map((k) => k.id)))
  const pins = Object.fromEntries(Object.entries(s.pins).map(([b, l]) => [b, l.filter((p) => p.id == null || !gone.has(p.id))]))
  return { st: { ...s, pins }, kiens: left }
}

export type Retimed = { id: string; exitAt: number }[]

/** Tính lại giờ ra lò các kiện đã gửi của ca đang chạy. */
function retime(kiens: DryerKien[], st: DryerState, cfg: DryerConfig, now: number) {
  const A = allocate(kiens, st, cfg)
  const retimed: Retimed = []
  const out = kiens.map((k, i) => {
    if (!k.sentAt || k.shiftIdx !== st.shiftIdx) return k
    const at = exitAt(st, lastBoxOf(A[i]), now)
    if (at === k.sentExit) return k
    retimed.push({ id: k.id, exitAt: at })
    return { ...k, sentExit: at }
  })
  return { kiens: out, retimed }
}

/** Gửi mọi kiện đã sẵn sàng (hoặc chỉ các kiện `only`). `sent` = các kiện vừa gửi kèm giờ ra lò (⇒ quet_luc). */
export function autoSend(kiens: DryerKien[], st: DryerState, cfg: DryerConfig, now: number, only?: Set<string>) {
  const A = allocate(kiens, st, cfg)
  const need = needsGate(kiens, st)
  const ex = exitedCount(st, now)
  const sent: { id: string; exitAt: number }[] = []
  const next = kiens.map((k, i) => {
    const last = doneBox(k, A[i])
    if ((only && !only.has(k.id)) || held(st, stateOf(k, need[i], last, ex, firstOpen(st))) !== "ready") return k
    const at = exitAt(st, last, now)
    sent.push({ id: k.id, exitAt: at })
    return { ...k, sentAt: now, sentExit: at }
  })
  return { kiens: next, st: pinAll(kiens, st, cfg, new Set(sent.map((x) => x.id))), sent }
}

/** Thùng còn sửa được số bành: chưa ra hoặc vừa ra (tới khi thùng kế ra), không chứa kiện đã gửi. */
export function editableBox(k: number, kiens: DryerKien[], st: DryerState, cfg: DryerConfig, now: number): boolean {
  if (k <= st.lockTo || k < exitedCount(st, now)) return false
  return !(layout(kiens, st, cfg).box.get(k) ?? []).some((x) => x.i != null && kiens[x.i].sentAt)
}

/**
 * Sửa số bành thùng. Bành bỏ ra phế phẩm = giảm số này (KL/vỉ giảm theo, kiện tự lấy bù từ thùng sau).
 * `rest`: các thùng sau cũng mặc định số này, trừ thùng đã sửa riêng.
 */
export function setBoxCap(
  st: DryerState, kiens: DryerKien[], cfg: DryerConfig, k: number, banh: number, now: number, rest = false,
): { ok: true; st: DryerState } | Fail {
  // Thùng lẫn loại: giữ `banh` bành đầu của thùng, quy ra phần chiếm chỗ `full` (1 = thùng đầy theo mặc định)
  const L = layout(kiens, st, cfg)
  const parts: BoxBale[] = []
  let need = banh
  for (const x of [...(L.box.get(k) ?? []), { loai: L.main(k), banh: Infinity }]) {
    const n = Math.min(x.banh, need)
    if (n > 0) parts.push({ loai: capGroup(cfg, x.loai), banh: n })
    need -= n
  }
  const loai = parts[parts.length - 1]?.loai ?? cfg.loaiBanh
  const mixed = parts.some((x) => x.loai !== loai)
  const full = parts.reduce((n, x) => n + x.banh / fullCap(cfg, x.loai), 0)
  if (!isBanh(banh) || banh < 1 || (mixed ? full > cfg.banhMax / cfg.banhMacDinh + EPS : banh > maxBanh(cfg, loai))) {
    return fail(mixed ? "Số bành vượt sức chứa của thùng." : `Số bành phải từ 1 đến ${maxBanh(cfg, loai)}.`)
  }
  if (rest && mixed) return fail("Thùng lẫn 2 loại bành: chỉ sửa được riêng thùng này.")
  if (!editableBox(k, kiens, st, cfg, now)) return fail("Thùng đã khoá, không sửa được số bành.")
  // Giảm bành dưới phần đã gán ⇒ bớt từ kiện chính trước, lô khác sau (lô khác mất bành thì không tự lấy bù được)
  const manual = new Set(kiens.filter((x) => x.manual).map((x) => x.id))
  const old = st.pins[k] ?? []
  let over = sumBanh(old) - banh
  const cut = new Map<DryerPin, number>()
  for (const p of [...old].reverse().sort((a, b) => Number(manual.has(a.id ?? "")) - Number(manual.has(b.id ?? "")))) {
    const n = Math.min(p.banh, Math.max(0, over))
    cut.set(p, n)
    over -= n
  }
  const pins = old.flatMap((p) => (p.banh > cut.get(p)! ? [{ ...p, banh: p.banh - cut.get(p)! }] : []))
  const capLoai = { ...st.capLoai }
  delete capLoai[k]
  if (loai !== cfg.loaiBanh) capLoai[k] = loai
  const next: DryerState = {
    ...st, caps: { ...st.caps, [k]: mixed ? full * fullCap(cfg, loai) : banh }, pins: { ...st.pins, [k]: pins },
    ...(st.capLoai || Object.keys(capLoai).length ? { capLoai } : {}),
  }
  if (!rest) return { ok: true, st: next }
  // Thùng sau đã gán tay nhiều hơn số mới ⇒ giữ nguyên số bành cũ của thùng đó
  const sameLoai = (x: { loai?: number }) => (x.loai ?? cfg.loaiBanh) === loai
  const after = { ...next, capFrom: [...(st.capFrom ?? []).filter((x) => x.box < k || !sameLoai(x)), { box: k, banh, ...loaiTag(cfg, loai) }] }
  for (const [key, list] of L.box) {
    const pinned = list.filter((x) => x.pinned || x.i == null)
    if (key <= k || after.caps[key] != null || shareOf(after, cfg, key, pinned) <= 1 + EPS) continue
    after.caps[key] = defaultCap(st, cfg, key, loai)
    if (after.capLoai) after.capLoai[key] = loai
  }
  return { ok: true, st: after }
}

/** Sửa số bành của kiện CHƯA gửi (quét nhầm số). Phần nằm ở thùng ca trước đã khoá thì giữ. */
export function setKienBanh(
  st: DryerState, kiens: DryerKien[], cfg: DryerConfig, id: string, banh: number,
): { ok: true; st: DryerState; kiens: DryerKien[] } | Fail {
  const i = kiens.findIndex((k) => k.id === id)
  const k = kiens[i]
  if (!k || !isLive(k, st)) return fail("Không tìm thấy kiện trong ca này.")
  if (k.sentAt) return fail("Kiện đã gửi vào Thành phẩm, không sửa được số bành.")
  const locked = sumBanh(allocate(kiens, st, cfg)[i].filter((x) => x.box <= firstOpen(st)))
  if (!Number.isInteger(banh) || banh < Math.max(1, locked)) return fail(`Số bành phải từ ${Math.max(1, locked)}.`)
  const pins = { ...st.pins }
  let over = Object.values(pins).flat().reduce((n, x) => n + (x.id === id ? x.banh : 0), 0) - banh
  for (const b of Object.keys(pins).map(Number).filter((b) => b > st.lockTo).sort((x, y) => y - x)) {
    if (over <= 0) break
    pins[b] = pins[b].flatMap((x) => {
      if (x.id !== id) return [x]
      const n = Math.min(over, x.banh)
      over -= n
      return x.banh > n ? [{ ...x, banh: x.banh - n }] : []
    })
  }
  return { ok: true, st: { ...st, pins }, kiens: kiens.map((x) => (x === k ? { ...x, banh } : x)) }
}

/**
 * Gán bành trong thùng cho đúng kiện thực tế: 2 người vô 2 kiện song song, 1 bành sang lô ngoại lệ, quét nhầm kiện.
 * `parts` = phần trực ca chọn; bành còn lại của thùng vẫn tự xếp. Làm được tới khi kết thúc ca, kể cả thùng của kiện
 * đã gửi (kiện đó lấy bù thùng khác, chỉ đổi giờ ra lò ⇒ `retimed`).
 */
export function setBoxKiens(
  st: DryerState, kiens: DryerKien[], cfg: DryerConfig, box: number, parts: { id: string; banh: number }[], now: number,
): { ok: true; st: DryerState; kiens: DryerKien[]; retimed: Retimed } | Fail {
  if (box <= st.lockTo) return fail("Thùng thuộc ca đã kết thúc.")
  if (parts.some((p) => !isBanh(p.banh) || p.banh <= 0)) return fail("Số bành phải từ 1.")
  const byId = new Map(kiens.map((k) => [k.id, k]))
  const mine = parts.map((p) => ({ banh: p.banh, loai: byId.has(p.id) ? baleOf(byId.get(p.id)!, cfg) : cfg.loaiBanh }))
  if (shareOf(st, cfg, box, mine) > 1 + EPS) {
    return fail(new Set(mine.map((x) => x.loai)).size > 1 ? "Thùng không đủ chỗ cho số bành này." : `Thùng chỉ có ${capOf(st, cfg, box, mine[0].loai)} bành.`)
  }
  if (new Set(parts.map((p) => p.id)).size !== parts.length) return fail("Kiện bị chọn 2 lần.")
  // Chỗ giữ trong thùng chỉ còn khi kiện của nó chưa ai quét, và thùng còn chỗ
  const scanned = new Set(kiens.filter((k) => k.shiftIdx === st.shiftIdx).map(dueOf))
  const held = (st.pins[box] ?? []).flatMap((p) => {
    const loai = p.loai ?? cfg.loaiBanh
    const n = p.due && !scanned.has(p.due) ? Math.min(p.banh, boxRoom(st, cfg, box, mine, loai)) : 0
    mine.push({ banh: n, loai })
    return n > 0 ? [{ ...p, banh: n }] : []
  })
  const pins = { ...st.pins, [box]: [...parts.map((p): DryerPin => ({ id: p.id, banh: p.banh })), ...held] }
  for (const p of parts) {
    const k = kiens.find((x) => x.id === p.id)
    if (!k || k.shiftIdx !== st.shiftIdx) return fail("Không tìm thấy kiện trong ca này.")
    // Kiện nhận thêm bành ở thùng này thì nhả bớt phần đã ghim ở thùng khác, từ thùng sau cùng
    let over = Object.values(pins).flat().reduce((n, x) => n + (x.id === p.id ? x.banh : 0), 0) - k.banh
    if (p.banh > k.banh) return fail(`Kiện ${k.lo}-${k.kien} chỉ có ${k.banh} bành.`)
    for (const b of Object.keys(pins).map(Number).filter((b) => b !== box && b > st.lockTo).sort((x, y) => y - x)) {
      if (over <= 0) break
      pins[b] = pins[b].flatMap((x) => {
        if (x.id !== p.id) return [x]
        const n = Math.min(over, x.banh)
        over -= n
        return x.banh > n ? [{ ...x, banh: x.banh - n }] : []
      })
    }
    if (over > 0) return fail(`Kiện ${k.lo}-${k.kien} đã đủ bành ở ca trước.`)
  }
  const moved = { ...st, pins }
  const next = pinAll(kiens, moved, cfg, new Set(kiens.filter((k) => k.sentAt && k.shiftIdx === st.shiftIdx).map((k) => k.id)))
  return { ok: true, st: next, ...retime(kiens, next, cfg, now) }
}

/** Kiểm tra chất lượng thùng (cắt / cân / dò KL) sửa được từ khi ra lò tới khi kết thúc ca. */
export const canEditQc = (k: number, st: DryerState, now: number): boolean => k > firstOpen(st) && k <= exitedCount(st, now)

/** Xoá kiện quét dư: chưa ra bành nào, chưa gửi, do chính ca đang chạy quét. Kiện ca trước chuyển sang thì lúc nào cũng xoá được. */
export function canDeleteKien(i: number, kiens: DryerKien[], st: DryerState, cfg: DryerConfig, now: number): boolean {
  const k = kiens[i]
  if (!k || k.sentAt || k.scanShiftIdx !== st.shiftIdx) return false
  if (k.reCa) return true
  const first = allocate(kiens, st, cfg)[i][0]
  return !first || first.box > exitedCount(st, now)
}

export type EmptyWarning = { kind: "out"; from: number; to: number } | { kind: "soon"; box: number; inMs: number }

/** Thùng đã ra chưa có kiện (đỏ) / thùng sắp ra chưa có kiện (vàng). */
export function emptyBoxWarning(
  kiens: DryerKien[], st: DryerState, cfg: DryerConfig, now: number,
): EmptyWarning | null {
  if (st.t0 == null) return null
  const L = layout(kiens, st, cfg)
  const empty = (b: number) => !L.box.get(b)?.some((x) => x.i != null || !x.due)
  const ex = exitedCount(st, now)
  const out: number[] = []
  for (let b = st.lockTo + 1; b <= ex; b++) if (empty(b)) out.push(b)
  if (out.length) return { kind: "out", from: out[0], to: out[out.length - 1] }
  if (!isStopped(st) && empty(ex + 1)) return { kind: "soon", box: ex + 1, inMs: exitAt(st, ex + 1, now) - now }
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
  st: DryerState, r: Pick<DryerStop, "reason" | "assetId" | "assetName" | "note">,
): { ok: true; st: DryerState } | Fail {
  if (!isStopped(st)) return fail("Lò không dừng.")
  const c = checkStopReason(r)
  if (!c.ok) return c
  return { ok: true, st: { ...st, stops: st.stops.map((s) => (s.to == null ? { ...s, ...r } : s)) } }
}

/**
 * Ngưng lùi (quên bấm dừng): lò ngưng ngay SAU khi thùng `box` ra; các thùng sau về lại lò, chạy lại thì thùng kế ra sau đủ 1 lượt.
 * Được đi qua kiện đã gửi (chỉ tính lại giờ khi chạy tiếp), không được đưa kiện KT thiết bị đã kiểm trở lại lò, không quá mốc ca trước.
 */
export function lateStop(
  st: DryerState, kiens: DryerKien[], cfg: DryerConfig, box: number, now: number,
): { ok: true; st: DryerState } | Fail {
  if (st.t0 == null) return fail("Lò chưa chạy.")
  if (isStopped(st)) return fail("Lò đang dừng.")
  if (box < 1 || box > exitedCount(st, now)) return fail("Thùng chưa ra lò.")
  if (box <= st.lockTo) return fail("Không lùi quá mốc kết thúc ca trước.")
  const A = allocate(kiens, st, cfg)
  const ex = exitedCount(st, now)
  // Kiện KT sớm (chưa ra hết) chỉ giữ tới thùng đã ra đủ nửa kiện
  const gateBox = (k: DryerKien, sl: BoxSlice[]) => {
    if (lastBoxOf(sl) <= ex) return lastBoxOf(sl)
    let n = 0
    return sl.find((x) => isMajority(k, (n += x.banh)))?.box ?? 0
  }
  const lastGate = kiens.reduce((m, k, i) => (k.gateAt ? Math.max(m, gateBox(k, A[i])) : m), 0)
  if (box < lastGate) return fail("Không lùi quá kiện KT thiết bị đã kiểm.")
  const stop: DryerStop = {
    from: exitAt(st, box), to: null, reason: null, atBox: box, late: true, pressedAt: now,
  }
  return { ok: true, st: { ...st, stops: [...st.stops, stop] } }
}

export type PowerBack = {
  /** Thùng sắp ra (< 1 = thùng trống đang bị đẩy ra lúc lò mới nạp đầu mùa) */
  box: number
  /** Đã sấy trước lúc cúp điện (gồm lần cúp trước trong cùng lượt) / đã nằm chờ lúc cúp / cần đủ */
  dried: number
  paused: number
  need: number
  /** Còn thiếu sau khi tính cả lúc cúp điện; 0 = đủ giờ, cho ra ngay */
  left: number
}

/**
 * Đang dừng vì MẤT ĐIỆN: lò vẫn nóng nên thời gian nằm chờ tính là thời gian sấy của thùng sắp ra. Bộ đếm của máy về 0 nên
 * trực ca phải tự bấm cho thùng đó ra. null = không dừng vì mất điện.
 */
export function powerBack(st: DryerState, now: number): PowerBack | null {
  const open = st.stops.find((s) => s.to == null)
  if (open?.reason !== "mat_dien" || st.t0 == null) return null
  const p = phase(st, now)
  const box = (p < 0 ? Math.floor(p + 1e-5) : exitedCount(st, now)) + 1
  const run = exitAt(st, box, now) - now
  const manual = manualAdjust(st, box)
  const need = currentPitch(st) * (1 + (manual ? manual.ms / manual.dryMs : 0))
  const paused = Math.max(0, now - open.from)
  return { box, dried: Math.max(0, need - run), paused, need, left: Math.max(0, run - paused) }
}

/** Thùng sắp ra đang chờ trực ca bấm tay (vừa có điện lại, bộ đếm máy chưa tới giờ). */
export const pushByHand = (st: DryerState, now: number): number | null => {
  const box = exitedCount(st, now) + 1
  return !isStopped(st) && st.adjusts?.some((a) => a.box === box && a.power) ? box : null
}

/** CHẠY TIẾP. `retimed` = kiện đã gửi đổi giờ ra lò (⇒ tính lại quet_luc). Sau cúp điện: thùng đã đủ giờ ra ngay lúc bấm. */
export function resume(
  st: DryerState, kiens: DryerKien[], cfg: DryerConfig, now: number,
): { ok: true; st: DryerState; kiens: DryerKien[]; retimed: Retimed } | Fail {
  const open = st.stops.find((s) => s.to == null)
  if (!open) return fail("Lò không dừng.")
  const c = checkStopReason(open)
  if (!c.ok) return c
  const next: DryerState = { ...st, stops: st.stops.map((s) => (s === open ? { ...s, to: now } : s)) }
  const pb = powerBack(st, now)
  if (pb) {
    const off = Math.min(pb.paused, exitAt(st, pb.box, now) - now - POWER_LEFT_MS)
    if (off > 0) next.adjusts = [...(st.adjusts ?? []), { box: pb.box, ms: -off, dryMs: currentPitch(st), power: true }]
  }
  return { ok: true, st: next, ...retime(kiens, next, cfg, now) }
}

/* ── Bù giờ ──────────────────────────────────────────────────────────────── */

/** Mỗi thùng bù tối đa 5 phút (và không quá nửa lượt sấy) */
const ADJUST_MAX_MS = 5 * 60_000

/**
 * Lò đẩy thùng nhanh / chậm hơn giờ cài: bù `ms` (±) từ thùng `box` trở đi. Chỉ thùng vừa ra hoặc sắp ra; thùng trước đó và
 * kiện đã chốt giữ nguyên giờ.
 */
export function adjustTime(
  st: DryerState, kiens: DryerKien[], cfg: DryerConfig, box: number, ms: number, now: number,
): { ok: true; st: DryerState; kiens: DryerKien[]; retimed: Retimed } | Fail {
  if (st.t0 == null) return fail("Lò chưa chạy.")
  if (isStopped(st)) return fail("Lò đang dừng — chạy tiếp rồi mới bù giờ.")
  const ex = exitedCount(st, now)
  if (box > ex + 1 || !editableBox(box, kiens, st, cfg, now)) return fail("Chỉ bù giờ được ở thùng vừa ra hoặc sắp ra.")
  if (!Number.isInteger(ms) || ms === 0) return fail("Nhập số giây cần bù.")
  const dryMs = currentPitch(st)
  const cur = manualAdjust(st, box)
  const next: DryerAdjust = { box, ms: (cur?.ms ?? 0) + ms, dryMs: cur?.dryMs ?? dryMs }
  const max = Math.min(ADJUST_MAX_MS, next.dryMs / 2)
  if (Math.abs(next.ms) > max) return fail(`Mỗi thùng chỉ bù tối đa ±${Math.floor(max / 1000)} giây.`)
  const s = { ...st, adjusts: [...(st.adjusts ?? []).filter((a) => a !== cur), ...(next.ms ? [next] : [])] }
  return { ok: true, st: s, ...retime(kiens, s, cfg, now) }
}

/** Lùi / tiến giờ ra của thùng `box` để nó ra đúng lúc `now` */
function exitNow(st: DryerState, box: number, now: number, tag: Partial<DryerAdjust>): DryerState {
  const dryMs = currentPitch(st)
  const rest = (st.adjusts ?? []).filter((a) => tag.som || a.box !== box || a.power || a.som)
  const cur = tag.som ? undefined : manualAdjust(st, box)
  const base = (cur?.ms ?? 0) * (dryMs / (cur?.dryMs ?? dryMs))
  for (let ms = base + now - exitAt(st, box, now); ; ms--) {
    const s = { ...st, adjusts: [...rest, { box, ms, dryMs, ...tag }] }
    if (exitAt(s, box, now) <= now) return s
  }
}

/** Nút "Thùng vừa ra": lò thật vừa đẩy thùng ngay lúc này ⇒ lấy giờ bấm cho thùng gần nhất, các thùng sau đếm tiếp từ đó. */
export function justOut(st: DryerState, kiens: DryerKien[], cfg: DryerConfig, now: number): (ReturnType<typeof retime> & { ok: true; st: DryerState; box: number }) | Fail {
  if (st.t0 == null) return fail("Lò chưa chạy.")
  if (isStopped(st)) return fail("Lò đang dừng.")
  const ex = exitedCount(st, now)
  const late = now - exitAt(st, ex, now)
  const early = exitAt(st, ex + 1, now) - now
  const box = late < early && editableBox(ex, kiens, st, cfg, now) ? ex : ex + 1
  const max = Math.min(ADJUST_MAX_MS, currentPitch(st) / 2)
  if ((box === ex ? late : early) > max) {
    return fail(`Thùng ${boxLabel(st, ex + 1)} còn ${Math.ceil(early / 60_000)} phút nữa mới tới giờ. Nếu đẩy ra sớm thật thì bấm “Cho ra ngay”.`)
  }
  const s = exitNow(st, box, now, {})
  return { ok: true, st: s, box, ...retime(kiens, s, cfg, now) }
}

/** Nút "Cho ra ngay": mỗi lần bấm đẩy 1 thùng, nhịp đếm lại từ lúc bấm. */
export function pushOut(st: DryerState, kiens: DryerKien[], cfg: DryerConfig, som: EarlyOut, now: number): (ReturnType<typeof retime> & { ok: true; st: DryerState; box: number }) | Fail {
  if (st.t0 == null) return fail("Lò chưa chạy.")
  if (isStopped(st)) return fail("Lò đang dừng — chạy tiếp rồi mới cho thùng ra.")
  if (som.lyDo === "khac" && !som.note?.trim()) return fail("Nhập lý do cho thùng ra sớm.")
  const ex = exitedCount(st, now)
  if (phase(st, now) < 0) return fail("Thùng trống đầu mùa, không cần cho ra.")
  if (now - exitAt(st, ex, now) < 1000) return fail("Thùng trước vừa ra, chờ 1 giây.")
  const s = exitNow(st, ex + 1, now, { som: { lyDo: som.lyDo, ...(som.note?.trim() ? { note: som.note.trim() } : {}) } })
  return { ok: true, st: s, box: ex + 1, ...retime(kiens, s, cfg, now) }
}

/** Bỏ lần "Cho ra ngay" vừa bấm nhầm: thùng quay lại lò theo giờ cũ. Chỉ khi chưa có thùng nào ra sau nó. */
export function undoPushOut(st: DryerState, kiens: DryerKien[], cfg: DryerConfig, box: number, now: number): { ok: true; st: DryerState; kiens: DryerKien[]; retimed: Retimed } | Fail {
  if (!earlyOut(st, box)) return fail("Thùng này không có lần cho ra sớm.")
  if (box !== exitedCount(st, now) || !editableBox(box, kiens, st, cfg, now)) return fail("Đã có thùng ra sau, không hoàn tác được.")
  const s = { ...st, adjusts: st.adjusts!.filter((a) => a.box !== box || !a.som) }
  return { ok: true, st: s, ...retime(kiens, s, cfg, now) }
}

/* ── Giao ca: giao lò trước, nhập số sau ─────────────────────────────────── */

/** Thùng kế chưa ra theo app nhưng lò thật đã đẩy ra: nhận nếu lệch không quá mức này */
export const handOverEarlyMax = (st: DryerState): number => Math.min(ADJUST_MAX_MS, currentPitch(st) / 2)

export type HandOver = {
  cut: number
  nextCa: string
  /** Dừng lò trong lúc chờ ca sau nhận */
  stop?: boolean
  off?: DryerPend["off"]
  /** `cut` là thùng kế, trực ca xác nhận lò thật đã đẩy ra rồi */
  out?: boolean
}

/** Lò thật đã ngưng sau thùng `box` mà không ai bấm: bỏ các thùng app đếm dư cùng mọi lần dừng / bù giờ sau mốc đó. */
function haltAfter(st: DryerState, box: number, now: number): Pick<DryerState, "stops" | "adjusts"> {
  const from = exitAt(st, box)
  return {
    stops: [...st.stops.filter((x) => x.from < from && x.to != null), { from, to: null, reason: "doi_ca", atBox: box, late: true, pressedAt: now }],
    adjusts: (st.adjusts ?? []).filter((a) => a.box <= box),
  }
}

/**
 * Ca sau không nhận lò mà nghỉ luôn: lò thật đã ngưng ngay sau thùng cuối của ca trước. Ca trước nhập số rồi ⇒ `close` tắt ngay; chưa nhập ⇒
 * chờ nhập xong mới tắt. Kiện đã sang tên ca sau trở về danh sách chưa vào lò.
 */
export function closeWait(
  st: DryerState, kiens: DryerKien[], now: number,
): { ok: true; st: DryerState; kiens: DryerKien[]; close: boolean; free: string[] } | Fail {
  if (!st.wait) return fail(`Ca ${st.ca} đã nhận lò — dùng Giao ca rồi chọn Tắt lò.`)
  if (st.t0 == null) return fail("Lò chưa chạy.")
  const own = kiens.filter((k) => k.shiftIdx === st.shiftIdx)
  const pins = Object.fromEntries(Object.entries(st.pins).map(([b, l]) => [b, Number(b) > st.lockTo ? l.filter((x) => !own.some((k) => k.id === x.id)) : l]))
  const next: DryerState = {
    ...st, ...haltAfter(st, st.lockTo, now), pins,
    ...(st.pend ? { pend: { ...st.pend, off: "keep" as const, back: { stops: st.stops, adjusts: st.adjusts } } } : {}),
  }
  return { ok: true, st: next, kiens: kiens.filter((k) => !own.includes(k)), close: !st.pend, free: own.filter((k) => !k.sentAt).map((k) => k.id) }
}

/** Giao lò tại thùng `cut` (trọn thùng): thùng sau đó là #01 của ca sau ngay lập tức. Kiện và số bành ca này nhập sau ở `countShift`. */
export function handOver(st: DryerState, kiens: DryerKien[], cfg: DryerConfig, p: HandOver & { now: number }): { ok: true; st: DryerState; kiens: DryerKien[] } | Fail {
  if (st.t0 == null) return fail("Lò chưa chạy.")
  if (st.pend) return fail(`Ca ${st.pend.ca} chưa nhập kiện cuối và số bành — nhập xong mới giao ca tiếp được.`)
  const ex = exitedCount(st, p.now)
  let cur = st
  if (p.cut === ex + 1 && p.out) {
    if (isStopped(st)) return fail("Lò đang dừng.")
    const early = exitAt(st, p.cut, p.now) - p.now
    if (early > handOverEarlyMax(st)) {
      return fail(`Thùng ${boxLabel(st, p.cut)} còn ${Math.ceil(early / 60_000)} phút nữa mới ra. Giao ca tại ${boxLabel(st, ex)}; lò thật đã đẩy ra sớm thì bấm “Cho ra ngay” trước.`)
    }
    cur = exitNow(st, p.cut, p.now, {})
  } else if (p.cut <= st.lockTo || p.cut > ex) return fail("Thùng giao ca phải là thùng đã ra lò trong ca này.")
  // Tắt lò trễ: app còn đếm thêm thùng nhưng lò thật đã ngưng sau thùng `cut`
  const late = !!p.off && p.cut < exitedCount(cur, p.now)
  if (!p.off && p.nextCa === st.ca) return fail("Ca nhận phải khác ca đang giao.")
  const halt = p.off ? "doi_ca" : p.stop ? "cho_ca" : null
  return {
    ok: true,
    kiens: retime(kiens, cur, cfg, p.now).kiens,
    st: {
      ...cur,
      wait: { from: p.now },
      stops: halt && !isStopped(cur) ? [...cur.stops, { from: p.now, to: null, reason: halt, pressedAt: p.now }] : cur.stops,
      ...(late ? haltAfter(cur, p.cut, p.now) : {}),
      lockTo: p.cut, base: p.cut, shiftIdx: st.shiftIdx + 1, ca: p.off ? st.ca : p.nextCa,
      closed: [...st.closed, { shiftIdx: st.shiftIdx, ca: st.ca, base: st.base, to: p.cut }],
      pend: { shiftIdx: st.shiftIdx, ca: st.ca, base: st.base, lock: st.lockTo, to: p.cut, at: p.now, ...(p.off ? { off: p.off } : {}), ...(late ? { back: { stops: st.stops, adjusts: st.adjusts } } : {}) },
    },
  }
}

/** Chạm nhầm thùng / nhầm ca: lò về lại ca trước như chưa giao. Chỉ khi ca sau chưa nhận lò và chưa quét kiện nào. */
export function undoHandOver(st: DryerState, kiens: DryerKien[]): { ok: true; st: DryerState } | Fail {
  const { pend: p, ...rest } = st
  if (!p) return fail("Không có lần giao ca nào để hoàn tác.")
  if (!st.wait) return fail(`Ca ${st.ca} đã nhận lò, không hoàn tác được.`)
  if (kiens.some((k) => k.shiftIdx === st.shiftIdx)) return fail(`Ca ${st.ca} đã quét kiện, không hoàn tác được.`)
  return {
    ok: true,
    st: {
      ...rest, wait: null, lockTo: p.lock, base: p.base, shiftIdx: p.shiftIdx, ca: p.ca, closed: st.closed.slice(0, -1),
      stops: st.stops.filter((x) => !(x.from === p.at && x.pressedAt === p.at && (x.reason === "cho_ca" || x.reason === "doi_ca"))),
      ...(p.back ?? {}),
    },
  }
}

/** `own` = số bành thùng này do trực ca tự đặt: chỉ đổi khi các thùng khác không gánh hết */
export type SpreadBox = { banh: number; max: number; min: number; own?: boolean; lots: { id: string; banh: number; fixed?: boolean }[] }
/**
 * Chia lại số bành khi số thật khác số lò đếm: mỗi thùng thêm / bớt 1 bành, từ thùng cuối lùi dần, hết lượt thì quay lại ⇒ các thùng luôn
 * gần bằng nhau. Thùng trước chỗ thay đổi đầu tiên giữ nguyên kiện. `target` = số bành thật của từng kiện theo thứ tự ra lò. `fill` = bành chưa có kiện cũng được nhận kiện.
 * null = các thùng không chứa nổi.
 */
export function respread(boxes: SpreadBox[], target: Map<string, number>, fill: boolean): SpreadBox[] | null {
  const out = boxes.map((b) => ({ ...b, lots: b.lots.map((l) => ({ ...l })) }))
  const now = new Map<string, number>()
  for (const b of boxes) for (const l of b.lots) now.set(l.id, (now.get(l.id) ?? 0) + l.banh)
  const gap = boxes.map((b) => (fill ? 0 : b.banh - sumBanh(b.lots)))
  const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0)
  let d = sum(target) - (fill ? sumBanh(boxes) : sum(now))
  const sign = Math.sign(d)
  const back = [...out].reverse()
  for (const group of [back.filter((b) => !b.own), back.filter((b) => b.own)]) {
    for (let moved = true; moved && Math.abs(d) > EPS;) {
      moved = false
      for (const b of group) {
        const m = Math.min(1, Math.abs(d), sign > 0 ? b.max - b.banh : b.banh - b.min)
        if (m <= EPS) continue
        b.banh += sign * m
        d -= sign * m
        moved = true
      }
    }
  }
  if (Math.abs(d) > EPS) return null
  const changed = new Set([...new Set([...now.keys(), ...target.keys()])].filter((id) => (now.get(id) ?? 0) !== (target.get(id) ?? 0)))
  let from = out.findIndex((b, i) => b.banh !== boxes[i].banh || b.lots.some((l) => changed.has(l.id)) || (fill && sumBanh(b.lots) !== b.banh))
  if (from < 0) return out
  // Kiện mới thêm số mà chưa nằm ở thùng nào thì xếp vào sau cùng
  from = Math.max(0, from)
  const need = new Map(target)
  out.forEach((b, i) => { for (const l of b.lots) if (i < from || l.fixed) need.set(l.id, (need.get(l.id) ?? 0) - l.banh) })
  const queue = [...need].filter(([, n]) => n > 0)
  for (let i = from; i < out.length; i++) {
    const b = out[i]
    b.lots = b.lots.filter((l) => l.fixed)
    let room = b.banh - gap[i] - sumBanh(b.lots)
    while (room > 0 && queue.length) {
      const n = Math.min(room, queue[0][1])
      b.lots.push({ id: queue[0][0], banh: n })
      room -= n
      if ((queue[0][1] -= n) <= 0) queue.shift()
    }
  }
  return out
}

/** Nhiều / ít hơn mức này (1 kiện) thì hỏi lại 1 lần */
export const COUNT_ASK_BANH = 36

export type CountPlan = {
  /** Từng kiện: lò đếm được bao nhiêu, trực ca nhập bao nhiêu. `id` null = bành đã ra lò chưa có kiện */
  rows: { id: string | null; name: string; dem: number; nhap: number }[]
  /** Tổng lệch: dương = thừa so với lò đếm, âm = thiếu */
  lech: number
  /** Kiện phải KT thiết bị trước khi ghi */
  gate: string[]
  /** Kiện (phần kiện) tự chuyển sang ca sau */
  next: { id: string; name: string; banh: number }[]
  /** Tắt lò: kiện chưa ra bành nào, trở về danh sách chưa vào lò (kể cả kiện app đã tự gửi vì đếm dư thùng) */
  back: string[]
  /** Chỗ trong thùng đã ra mà chưa có kiện nào */
  free: { box: number; banh: number }[]
  /** Thùng bị chia lại số bành (`by` dương = thêm, âm = bớt) */
  moved: { box: number; by: number }[]
}
type Count = { id: string | null; banh: number; /** Số bành còn nhận được của kiện chưa gửi (36 trừ phần đã ghi chỗ khác) */ full?: Record<string, number> }

/** Kiện chọn được làm kiện cuối ca, theo thứ tự quét */
export const pendKiens = (st: DryerState, kiens: DryerKien[]): DryerKien[] => kiens.filter((k) => k.shiftIdx === st.pend?.shiftIdx && !k.manual)
/** Kiện + số bành mà lò đếm là kiện cuối của ca đang chờ nhập số */
export function expectedLast(st: DryerState, kiens: DryerKien[], cfg: DryerConfig): { id: string; banh: number } | null {
  const p = st.pend
  if (!p) return null
  const A = allocate(kiens, st, cfg)
  const own = pendKiens(st, kiens).map((k) => ({ id: k.id, banh: sumBanh(A[kiens.indexOf(k)].filter((x) => x.box <= p.to)) }))
  return own.filter((x) => x.banh > 0).pop() ?? null
}

/**
 * Mỗi kiện nhận được tối đa bao nhiêu bành nếu nó là kiện cuối ca: kiện quét trước phải đủ rồi mới tới nó, và cả ca không quá sức chứa của
 * số thùng đã ra. 0 = chưa tới kiện đó.
 */
export function lastKienMax(st: DryerState, kiens: DryerKien[], cfg: DryerConfig, full?: Record<string, number>): Map<string, number> {
  const own = pendKiens(st, kiens)
  const r = own.length ? counting(st, kiens, cfg, { id: own[0].id, banh: 1, full }, false) : null
  let room = r?.ok ? r.most - [...r.target].reduce((n, [id, x]) => n + (id === own[0].id ? 0 : x), 0) : 0
  return new Map(own.map((k) => {
    const most = Math.max(k.banh, full?.[k.id] ?? 0)
    const n = Math.max(0, Math.min(most, Math.floor(room)))
    room -= k.sentAt ? k.banh : most
    return [k.id, n]
  }))
}

function counting(st: DryerState, kiens: DryerKien[], cfg: DryerConfig, c: Count, check = true) {
  const p = st.pend
  if (!p) return fail("Ca trước đã nhập số rồi.")
  const L = layout(kiens, st, cfg)
  const own = pendKiens(st, kiens)
  const at = own.findIndex((k) => k.id === c.id)
  if (at < 0 && (c.id != null || own.length)) return fail("Chọn kiện cuối của ca.")
  const split = st.splits.find((x) => x.box === p.base + 1)
  const mine = new Map(kiens.filter((k) => k.shiftIdx === p.shiftIdx).map((k) => [k.id, k]))
  /** Phần đầu thùng đầu ca thuộc ca trước nữa (dữ liệu cũ chia đôi thùng) */
  const before = split?.a ?? 0
  const boxes: SpreadBox[] = []
  const main: number[] = []
  for (let b = p.base + 1; b <= p.to; b++) {
    let skip = b === p.base + 1 ? before : 0
    const lots: SpreadBox["lots"] = []
    for (const x of L.box.get(b) ?? []) {
      const pass = Math.min(skip, x.banh)
      skip -= pass
      const k = x.i == null ? undefined : mine.get(kiens[x.i].id)
      if (k && x.banh > pass) lots.push({ id: k.id, banh: x.banh - pass, ...(k.manual ? { fixed: true } : {}) })
    }
    const head = b === p.base + 1 ? before : 0
    main.push(L.main(b))
    boxes.push({ banh: L.total(b) - head, ...(st.caps[b] != null ? { own: true } : {}), max: maxBanh(cfg, L.main(b)) - head, min: Math.max(1, sumBanh(lots.filter((l) => l.fixed))), lots })
  }
  const dem = new Map<string, number>()
  for (const b of boxes) for (const l of b.lots) dem.set(l.id, (dem.get(l.id) ?? 0) + l.banh)
  const target = new Map<string, number>()
  for (const k of mine.values()) if (k.manual && dem.get(k.id)) target.set(k.id, dem.get(k.id)!)
  for (const [i, k] of own.entries()) {
    if (i > at) break
    const most = Math.max(k.banh, c.full?.[k.id] ?? 0)
    if (i < at) {
      target.set(k.id, k.sentAt ? k.banh : most)
      continue
    }
    if (!Number.isInteger(c.banh) || c.banh < 1) return fail("Nhập số bành của kiện cuối.")
    if (c.banh > most) return fail(`Kiện ${k.lo}-${k.kien} chỉ nhận tối đa ${most} bành.`)
    target.set(k.id, c.banh)
  }
  const nameOf = (k: DryerKien) => `${k.lo}-${k.kien}`
  const most = boxes.reduce((n, b) => n + Math.max(b.banh, b.max), 0)
  const sum = [...target.values()].reduce((a, b) => a + b, 0)
  if (check && own.length) {
    const n = p.to - p.base
    const first = at > 0 ? `${nameOf(own[at - 1])}${at > 1 ? " và các kiện trước nó" : ""}` : ""
    if (sum > most) return fail(`Ca ${p.ca} chỉ ra ${n} thùng, chứa nhiều nhất ${Math.floor(most)} bành.${first ? ` Muốn tới ${nameOf(own[at])} thì ${first} phải đủ trước, cộng lại là ${sum} bành.` : ""}`)
    if (sum < boxes.reduce((x, b) => x + b.min, 0)) return fail(`Ca ${p.ca} ra ${n} thùng mà chỉ có ${sum} bành — kiểm tra lại kiện cuối và số bành.`)
  }
  const rest = [...mine.values()].flatMap((k) => {
    const n = k.banh - (target.get(k.id) ?? 0)
    return n > 0 ? [{ k, n }] : []
  })
  const need = needsGate(kiens, st)
  const empty = sumBanh(boxes) - [...dem.values()].reduce((a, b) => a + b, 0)
  const rows: CountPlan["rows"] = [...mine.values()].map((k) => ({ id: k.id, name: nameOf(k), dem: dem.get(k.id) ?? 0, nhap: target.get(k.id) ?? 0 }))
  if (empty > 0 && own.length) rows.push({ id: null, name: "", dem: empty, nhap: 0 })
  const plan: CountPlan = {
    rows, lech: rows.reduce((n, x) => n + x.nhap - x.dem, 0),
    gate: kiens.flatMap((k, i) => {
      const n = mine.has(k.id) ? target.get(k.id) ?? 0 : 0
      return n > 0 && need[i] && !k.gateAt && !k.sentAt && n * 2 >= Math.max(n, k.banh) ? [k.id] : []
    }),
    next: p.off ? [] : rest.map(({ k, n }) => ({ id: k.id, name: nameOf(k), banh: n })),
    back: p.off ? rest.filter((x) => !target.get(x.k.id)).map((x) => nameOf(x.k)) : [],
    free: boxes.flatMap((b, i) => {
      const n = b.banh - sumBanh(b.lots)
      return n > EPS ? [{ box: p.base + 1 + i, banh: n }] : []
    }),
    moved: (own.length ? respread(boxes, target, true) ?? [] : []).flatMap((b, i) => {
      const by = b.banh - boxes[i].banh
      return Math.abs(by) > EPS ? [{ box: p.base + 1 + i, by }] : []
    }),
  }
  return { ok: true as const, p, L, boxes, main, target, rest, plan, before, own, most }
}

/** Xem trước lần nhập số (để màn hình hỏi lại khi lệch lớn) */
export function countPlan(st: DryerState, kiens: DryerKien[], cfg: DryerConfig, c: Count): { ok: true; plan: CountPlan } | Fail {
  const r = counting(st, kiens, cfg, c)
  return r.ok ? { ok: true, plan: r.plan } : r
}

/**
 * Ca trước nhập kiện cuối + số bành: các kiện trước đó thành đủ, số lệch rải ngược từ thùng cuối, mọi kiện của ca đó gửi vào Thành phẩm.
 * Phần còn lại của kiện dở và kiện quét dư chuyển sang đầu hàng chờ ca sau, không phải quét lại. Tắt lò: phần đó không giữ (`free` = kiện
 * quét dư trả về danh sách chưa vào lò).
 */
export function countShift(
  st: DryerState, kiens: DryerKien[], cfg: DryerConfig, c: Count & { now: number; ok?: boolean },
): { ok: true; st: DryerState; kiens: DryerKien[]; plan: CountPlan; free: string[] } | Fail {
  const r = counting(st, kiens, cfg, c)
  if (!r.ok) return r
  const { p, L, target, rest, plan } = r
  if (plan.gate.length) return fail(`Chưa KT thiết bị: ${plan.gate.map((id) => plan.rows.find((x) => x.id === id)!.name).join(", ")}.`)
  if (Math.abs(plan.lech) > COUNT_ASK_BANH && !c.ok) return fail(`${plan.lech > 0 ? "Thừa" : "Thiếu"} ${Math.abs(plan.lech)} bành so với lò đếm — kiểm tra rồi xác nhận lại.`)
  const boxes = r.own.length ? respread(r.boxes, target, true) : r.boxes
  if (!boxes) return fail(plan.lech > 0 ? "Nhiều hơn sức chứa của mọi thùng trong ca — kiểm tra lại kiện cuối và số bành." : "Ít hơn 1 bành / thùng — kiểm tra lại kiện cuối và số bành.")

  const restOf = new Map(rest.map((x) => [x.k.id, x.n]))
  const idB = (id: string) => (target.get(id) ? `${id}~${st.shiftIdx}` : id)
  const pins: DryerState["pins"] = {}
  for (const [key, list] of Object.entries(st.pins)) {
    const b = Number(key)
    if (b <= p.base) pins[b] = list
    else if (b > p.to) pins[b] = list.flatMap((x) => (x.id == null || !target.has(x.id) && !restOf.has(x.id) ? [x] : restOf.has(x.id) && !p.off ? [{ ...x, id: idB(x.id) }] : []))
  }
  const caps = { ...st.caps }
  const capLoai = { ...st.capLoai }
  const loaiOf = new Map(kiens.map((k) => [k.id, baleOf(k, cfg)]))
  boxes.forEach((b, i) => {
    const k = p.base + 1 + i
    const head: DryerPin[] = []
    let skip = i ? 0 : r.before
    for (const x of L.box.get(k) ?? []) {
      const n = Math.min(skip, x.banh)
      skip -= n
      if (n > 0) head.push(x.i == null ? emptyPin({ banh: n, loai: x.loai }, cfg) : { id: kiens[x.i].id, banh: n })
    }
    const free = b.banh - sumBanh(b.lots)
    pins[k] = [...head, ...b.lots.map((l) => ({ id: l.id, banh: l.banh })), ...(free > 0 ? [emptyPin({ banh: free, loai: r.main[i] }, cfg)] : [])]
    if (b.banh === r.boxes[i].banh) return
    // Lẫn 2 loại bành: quy cả thùng ra loại cuối thùng
    const all = pins[k].map((x) => ({ banh: x.banh, loai: x.id == null ? x.loai ?? cfg.loaiBanh : loaiOf.get(x.id)! }))
    const loai = capGroup(cfg, all[all.length - 1].loai)
    caps[k] = all.reduce((n, x) => n + x.banh / fullCap(cfg, x.loai), 0) * fullCap(cfg, loai)
    if (all.every((x) => capGroup(cfg, x.loai) === loai)) caps[k] = sumBanh(all)
    delete capLoai[k]
    if (loai !== cfg.loaiBanh) capLoai[k] = loai
  })

  const bare = { ...st }
  delete bare.pend
  const next: DryerState = {
    ...bare, pins, caps, ...(st.capLoai || Object.keys(capLoai).length ? { capLoai } : {}),
    edited: [...new Set([...(st.edited ?? []), ...boxes.flatMap((b, i) => (b.banh !== r.boxes[i].banh ? [p.base + 1 + i] : []))])],
    gated: [...new Set([...(st.gated ?? []), ...kiens.filter((k) => k.gateAt).map((k) => k.key)])],
  }
  const isMine = (k: DryerKien) => k.shiftIdx === p.shiftIdx
  const done = kiens.filter(isMine).flatMap((k): DryerKien[] => {
    const n = target.get(k.id)
    return n ? [{ ...k, banh: n, sentAt: k.sentAt ?? c.now, part: restOf.has(k.id) || k.part }] : []
  })
  const moved = p.off ? [] : rest.map(({ k, n }): DryerKien => ({
    ...k, id: idB(k.id), banh: n, ca: st.ca, shiftIdx: st.shiftIdx, scanShiftIdx: st.shiftIdx, gateAt: null, reCa: true, part: !!target.get(k.id) || k.part,
  }))
  const out = [...kiens.filter((k) => k.shiftIdx < p.shiftIdx), ...done, ...moved, ...kiens.filter((k) => k.shiftIdx === st.shiftIdx)]
  const A = allocate(out, next, cfg)
  return {
    ok: true, st: next, plan, free: p.off ? rest.filter((x) => !target.get(x.k.id) && !x.k.sentAt).map((x) => x.k.id) : [],
    kiens: out.map((k, i) => (k.sentAt && isLive(k, st) ? { ...k, sentExit: exitAt(next, lastBoxOf(A[i]), c.now) } : k)),
  }
}

/* ── Kết thúc ca kiểu cũ (giao + chia bành cùng lúc): máy còn mở bản trước vẫn gửi, dữ liệu cũ vẫn đọc được ───── */

export type EndShiftPlan = {
  /** Phần kiện thuộc ca này / ca sau: vị trí kiện + số bành */
  a: { i: number; banh: number }[]
  /** `rescan`: không tự chuyển, ca sau phải quét lại tem kiện */
  b: { i: number; banh: number; rescan: boolean }[]
  /** Kiện quét trước chưa ra bành nào ⇒ xoá */
  drop: number[]
  /** Kiện ca này phải KT thiết bị trước khi chốt: ra trọn, hoặc vắt mà ca này ra ≥ nửa kiện. Ít hơn ⇒ ca sau kiểm. */
  gate: number[]
  /** Số bành của ca này đã ra lò mà chưa có kiện (gồm chỗ giữ chưa ai quét lại) */
  missing: number
}

/** Mốc: hết `banh` bành đầu của thùng `cut` thuộc ca này, phần còn lại và các thùng sau thuộc ca sau. */
export function endShiftPlan(
  cut: number, banh: number, kiens: DryerKien[], st: DryerState, cfg: DryerConfig, now: number,
): EndShiftPlan {
  const ex = exitedCount(st, now)
  const need = needsGate(kiens, st)
  const L = layout(kiens, st, cfg)
  const plan: EndShiftPlan = { a: [], b: [], drop: [], gate: [], missing: 0 }
  const na = kiens.map(() => 0)
  for (let b = Math.max(1, st.lockTo); b <= cut; b++) {
    // Thùng chia đôi ở đầu ca: phần ca trước đã ghim trọn nên chỗ trống còn lại là của ca này
    const list = L.box.get(b) ?? []
    let left = b === cut ? banh : L.total(b)
    for (const x of list) {
      const n = Math.min(x.banh, left)
      left -= n
      if (x.i != null) na[x.i] += n
      else if (x.due) plan.missing += n
    }
    plan.missing += left
  }
  kiens.forEach((k, i) => {
    if (k.shiftIdx !== st.shiftIdx) return // ca cũ đã chốt
    const nb = k.banh - na[i]
    if (!k.sentAt && na[i] > 0 && isMajority(k, na[i]) && need[i] && !k.gateAt) plan.gate.push(i)
    if (na[i] > 0) plan.a.push({ i, banh: na[i] })
    if (nb === 0) return
    const first = L.kien[i][0]
    // Chốt muộn: kiện đã gửi, hoặc đã ra lò trọn sau mốc ⇒ chuyển luôn sang ca sau, không bắt quét lại
    if (k.sentAt || na[i] > 0 || (first && first.box <= ex)) plan.b.push({ i, banh: nb, rescan: na[i] > 0 && !k.sentAt })
    else plan.drop.push(i)
  })
  return plan
}

export type EndShiftResult = {
  ok: true
  st: DryerState
  kiens: DryerKien[]
  plan: EndShiftPlan
  /** id kiện bị xoá */
  dropped: string[]
}

/**
 * Kết thúc ca (lò không dừng): thùng cuối `cut`, ca này lấy `banh` (≥ 1) bành trong thùng đó, phần còn lại là ca sau.
 * Ca nào chốt phần ca đó: kiện chưa gửi bị vắt chỉ gửi phần ca này, phần còn lại thành CHỖ GIỮ chờ ca sau quét lại tem.
 * Ca sau phải NHẬN LÒ (`receiveShift`) mới thao tác tiếp được; `stop` = dừng lò trong lúc chờ.
 * `nextCa: null` = TẮT LÒ, chốt trọn thùng vừa ra: đổi ca (chạy nguội, còn thùng mủ trong lò) hoặc đã ra hết thùng. Phần kiện chưa
 * ra không giữ lại, lần chạy sau quét nối như lô dở dang.
 */
export function applyEndShift(
  st: DryerState, kiens: DryerKien[], cfg: DryerConfig,
  p: { cut: number; banh: number; nextCa: string | null; now: number; confirmMissing?: boolean; stop?: boolean },
): EndShiftResult | Fail {
  if (st.pend) return fail(`Ca ${st.pend.ca} chưa nhập kiện cuối và số bành — nhập xong mới kết thúc ca được.`)
  const L = layout(kiens, st, cfg)
  const cap = L.total(p.cut)
  if (p.cut <= st.lockTo || p.cut > exitedCount(st, p.now)) return fail("Thùng cuối của ca phải là thùng đã ra lò trong ca này.")
  if (!Number.isInteger(p.banh) || p.banh < 1 || p.banh > cap) return fail(`Số bành phải từ 1 đến ${cap}.`)
  if (p.nextCa === st.ca) return fail("Ca nhận phải khác ca đang kết thúc.")
  const plan = endShiftPlan(p.cut, p.banh, kiens, st, cfg, p.now)
  if (plan.gate.length) {
    return fail(`Chưa KT thiết bị: ${plan.gate.map((i) => `${kiens[i].lo}-${kiens[i].kien}`).join(", ")}.`)
  }
  if (plan.missing > 0 && !p.confirmMissing) {
    return fail(`Còn ${plan.missing} bành đã ra lò chưa có kiện — quét bù, lùi mốc hoặc xác nhận bỏ trống.`)
  }
  if (p.nextCa == null && (p.cut !== exitedCount(st, p.now) || p.banh !== cap)) return fail("Tắt lò: phải chốt trọn thùng vừa ra sau cùng.")

  const shiftIdx = st.shiftIdx + 1
  const nextCa = p.nextCa ?? st.ca
  const aN = new Map(plan.a.map((x) => [x.i, x.banh]))
  const bN = new Map(plan.b.flatMap((x) => (x.rescan ? [] : [[x.i, x.banh] as const])))
  const rescan = new Set(plan.b.filter((x) => x.rescan).map((x) => x.i))
  const idB = (i: number) => (aN.has(i) ? `${kiens[i].id}~${shiftIdx}` : kiens[i].id)
  const dropped = new Set(plan.drop.map((i) => kiens[i].id))
  const out: DryerKien[] = []
  kiens.forEach((k, i) => {
    if (dropped.has(k.id)) return
    const na = aN.get(i) ?? 0
    const nb = bN.get(i) ?? 0
    if (!na && !nb) return void out.push(k)
    if (na > 0) out.push({ ...k, banh: na, sentAt: k.sentAt ?? p.now, part: nb > 0 || rescan.has(i) || k.part })
    if (nb > 0 && p.nextCa != null) {
      const moved = { ...k, id: idB(i), banh: nb, ca: nextCa, shiftIdx, gateAt: null, part: na > 0 || k.part }
      out.push(k.sentAt ? { ...moved, reCa: true } : moved)
    }
  })

  // Ghim cứng mọi thùng tới mốc: phần ca này, bành bỏ trống, rồi phần ca sau trong thùng chia đôi
  const pins: DryerState["pins"] = {}
  /** Phần của thùng sau mốc: kiện vắt / chỗ chưa ai nhận ⇒ chỗ giữ; kiện chuyển sang ca sau ⇒ ghim (trong thùng mốc luôn ghim) */
  const later = (x: Entry, banh: number, cutBox: boolean): DryerPin[] => {
    if (p.nextCa == null || banh <= 0) return []
    if (x.i != null && rescan.has(x.i)) return [emptyPin({ banh, loai: x.loai, due: dueOf(kiens[x.i]) }, cfg)]
    if (x.i != null && bN.has(x.i)) return cutBox || x.pinned || x.due ? [{ id: idB(x.i), banh }] : []
    return x.due || (x.i == null && !cutBox) ? [emptyPin({ banh, loai: x.loai, due: x.due }, cfg)] : []
  }
  for (const [b, list] of L.box) {
    if (b < st.lockTo) pins[b] = st.pins[b]
    else if (b > p.cut) {
      const keep = list.flatMap((x) => later(x, x.banh, false))
      if (keep.length) pins[b] = keep
    }
  }
  for (let b = Math.max(1, st.lockTo); b <= p.cut; b++) {
    let left = b === p.cut ? p.banh : L.total(b)
    const mine: DryerPin[] = []
    const theirs: DryerPin[] = []
    for (const x of L.box.get(b) ?? []) {
      const n = Math.min(x.banh, left)
      left -= n
      if (n > 0) mine.push(x.i == null ? emptyPin({ banh: n, loai: x.loai }, cfg) : { id: kiens[x.i].id, banh: n })
      theirs.push(...later(x, x.banh - n, true))
    }
    if (left > 0) mine.push(emptyPin({ banh: left, loai: L.main(b) }, cfg))
    pins[b] = [...mine, ...theirs]
  }

  const next: DryerState = {
    ...st,
    pins,
    wait: p.nextCa == null ? null : { from: p.now },
    // Dừng lò lúc giao ca: ca sau nhận lò rồi mới chạy tiếp
    stops: p.nextCa != null && p.stop && !isStopped(st) ? [...st.stops, { from: p.now, to: null, reason: "cho_ca", pressedAt: p.now }] : st.stops,
    lockTo: p.cut,
    base: p.banh === cap ? p.cut : p.cut - 1,
    shiftIdx,
    ca: nextCa,
    splits: [...st.splits, { box: p.cut, a: p.banh, b: cap - p.banh, shiftIdx: st.shiftIdx, caA: st.ca, caB: nextCa }],
    closed: [...st.closed, { shiftIdx: st.shiftIdx, ca: st.ca, base: st.base, to: p.cut }],
    gated: [...new Set([...(st.gated ?? []), ...kiens.filter((k) => k.gateAt).map((k) => k.key)])],
  }
  // Giờ ra lò của phần thuộc ca này = thùng cuối của CHÍNH phần đó
  const A = allocate(out, next, cfg)
  const done = out.map((k, i) => (k.shiftIdx === st.shiftIdx ? { ...k, sentExit: exitAt(next, lastBoxOf(A[i]), p.now) } : k))
  return { ok: true, st: next, kiens: done, plan, dropped: [...dropped] }
}

/**
 * Ca sau nhận lò. `halt` = trong lúc chờ lò đã ngưng mà không ai bấm: "all" từ lúc giao ca, số = từ thùng đó (thùng đó và các thùng
 * sau quay lại lò). `run` = chạy tiếp ngay (khi lò đang dừng). Đổi được ca nhận khi ca đó chưa có kiện nào.
 */
export function receiveShift(
  st: DryerState, kiens: DryerKien[], cfg: DryerConfig, p: { ca: string; halt: "all" | number | null; run: boolean; now: number },
): { ok: true; st: DryerState; kiens: DryerKien[]; retimed: Retimed } | Fail {
  if (!st.wait) return fail("Ca này đã nhận lò rồi.")
  if (st.pend?.off) return fail("Lò đã tắt, chờ ca trước nhập số bành.")
  let cur: DryerState = { ...st, wait: null }
  if (p.ca !== st.ca) {
    if (p.ca === previousShift(st)?.ca) return fail("Ca nhận phải khác ca vừa kết thúc.")
    if (kiens.some((k) => k.shiftIdx === st.shiftIdx)) return fail(`Lò đã có kiện của Ca ${st.ca}, không đổi ca nhận được.`)
    cur = { ...cur, ca: p.ca, splits: st.splits.map((x) => (x.shiftIdx === st.shiftIdx - 1 ? { ...x, caB: p.ca } : x)) }
  }
  if (p.halt != null && !isStopped(cur)) {
    if (p.halt === "all") {
      cur = { ...cur, stops: [...cur.stops, { from: st.wait.from, to: null, reason: "cho_ca", late: true, pressedAt: p.now }] }
    } else {
      const r = lateStop(cur, kiens, cfg, p.halt, p.now)
      if (!r.ok) return r
      cur = r.st
    }
  }
  cur = { ...cur, stops: cur.stops.map((x) => (x.to == null && !x.reason ? { ...x, reason: "cho_ca" } : x)) }
  if (isStopped(cur) && p.run) return resume(cur, kiens, cfg, p.now)
  return { ok: true, st: cur, kiens, retimed: [] }
}

/** Huỷ ca vừa bật nhầm: ca này chưa có thùng nào ra lò, chưa kiện nào gửi, không giữ phần thùng chia từ ca trước (bành thật phải có trong F05). */
export function canCancelShift(kiens: DryerKien[], st: DryerState, now: number, boss = false): { ok: true } | Fail {
  if (st.pend) return fail(`Ca ${st.pend.ca} chưa nhập số bành — nhập số hoặc hoàn tác giao ca trước.`)
  // Ca không còn kiện nào (chạy thử, đã xoá hết): ban giám đốc / quản trị viên huỷ được dù đã ra thùng, không lưu F05
  const empty = boss && !kiens.some((k) => k.shiftIdx === st.shiftIdx)
  if (!empty && exitedCount(st, now) > st.lockTo) return fail("Ca này đã có thùng ra lò — dùng Kết thúc ca.")
  if (kiens.some((k) => k.shiftIdx === st.shiftIdx && k.sentAt)) return fail("Ca này đã có kiện gửi vào Thành phẩm.")
  if (st.base < st.lockTo) return fail("Ca này đang giữ phần bành chia từ ca trước — chờ thùng kế ra rồi Kết thúc ca.")
  return { ok: true }
}

/**
 * Bỏ bớt lịch sử sau khi đã lưu F05 của ca vừa đóng, để phiên lò chạy cả mùa vẫn nhẹ. Giữ các ca đã phả thùng còn trong lò.
 * Số thùng KHÔNG đổi, chỉ dời mốc tính giờ (`originBox`).
 */
export function compact(st: DryerState, kiens: DryerKien[], cfg: DryerConfig): { st: DryerState; kiens: DryerKien[] } {
  const keep = st.closed.filter((s) => s.to > st.base - cfg.soThung)
  const origin = keep[0]?.base ?? st.base
  if (st.t0 == null || origin <= Math.max(0, st.originBox)) return { st, kiens }
  const t0 = exitAt(st, origin)
  if (t0 === Infinity) return { st, kiens }
  const after = <T,>(r: Record<number, T>) =>
    Object.fromEntries(Object.entries(r).filter(([b]) => Number(b) > origin)) as Record<number, T>
  const dry = [...st.dry].sort((a, b) => a.from - b.from)
  const cur = dry.filter((d) => d.from <= t0).pop() ?? dry[0]
  const pins = after(st.pins)
  const used = new Set(Object.values(pins).flat().map((p) => p.id))
  return {
    st: {
      ...st, t0, originBox: origin, pins, caps: after(st.caps), ...(st.capLoai ? { capLoai: after(st.capLoai) } : {}),
      // Giữ mốc mặc định đang áp dụng cho thùng `origin` trở đi
      capFrom: (st.capFrom ?? []).filter((x, i, xs) => !xs.some((y, j) => j > i && y.loai === x.loai && y.box <= origin + 1)),
      edited: (st.edited ?? []).filter((b) => b > origin),
      dry: [dryOf(t0, cur), ...dry.filter((d) => d.from > t0)],
      stops: st.stops.filter((s) => s.to == null || s.to > t0),
      splits: st.splits.filter((s) => s.box > origin),
      adjusts: (st.adjusts ?? []).filter((a) => a.box > origin),
      closed: keep,
      prevCa: st.closed.filter((s) => s.to <= origin).pop()?.ca ?? st.prevCa,
    },
    kiens: kiens.filter((k) => k.shiftIdx >= st.shiftIdx || isLive(k, st) || used.has(k.id)),
  }
}

/* ── Kiểm tra chất lượng ─────────────────────────────────────────────────── */

const r2 = (v: number) => Math.round(v * 100) / 100
const off = (v: number, ref: number, tol: number) => Math.abs(v - ref) > tol + 1e-9
const outOf = (v: number, r: [number, number]) => v < r[0] || v > r[1]

/** Số cân lại điền sẵn (bành + bọc, lệch −/0/+ dung sai), cố định theo thùng. KHÔNG phải số cân thật. */
export function defaultReweigh(box: number, cfg: DryerConfig, loai = cfg.loaiBanh): number {
  const step = (((box * 2654435761) >>> 0) % 3) - 1
  return r2(loai + cfg.bocKg + step * weighTol(cfg, loai))
}

/** Dung sai cân 1 bành (kg) */
export const weighTol = (cfg: DryerConfig, loai = cfg.loaiBanh): number => cfg.tolByBale?.[loai] ?? cfg.canDungSai

export const defaultQc = (box: number, cfg: DryerConfig, loai = cfg.loaiBanh): BoxQc => ({
  cut: true, cutN: 1, kg: defaultReweigh(box, cfg, loai), fe: true, nonfe: true, sus: true, metN: 1,
})

export const reweighOff = (kg: number, cfg: DryerConfig, loai = cfg.loaiBanh): boolean => off(kg, loai + cfg.bocKg, weighTol(cfg, loai))
export const qcBad = (q: BoxQc, cfg: DryerConfig, loai = cfg.loaiBanh): boolean => !q.cut || reweighOff(q.kg, cfg, loai) || !(q.fe && q.nonfe && q.sus)

/** Các mục KT thiết bị sai (chỉ tô đỏ, không chặn). */
type GateBad = Record<"metal" | "scale" | "t1" | "t2" | "mc2" | "mc5", boolean> & { mc3?: boolean }
export function gateBad(g: Omit<DryerGate, "key" | "lo" | "kien" | "shiftIdx" | "at" | "by">, cfg: DryerConfig): GateBad {
  return {
    metal: !(g.fe && g.nonfe && g.sus),
    scale: off(g.kg, g.loai ?? cfg.loaiBanh, weighTol(cfg, g.loai)),
    t1: off(g.t1, g.refT1, cfg.tempTol),
    t2: off(g.t2, g.refT2, cfg.tempTol),
    ...(cfg.mc3
      ? { mc2: false, mc5: false, mc3: g.mc3 == null || outOf(g.mc3, cfg.mc3) }
      : { mc2: outOf(g.mc2 ?? 0, cfg.mc2), mc5: outOf(g.mc5 ?? 0, cfg.mc5) }),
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
  /** Có khi thùng chứa bành khác loại mặc định: số bành từng loại của cả thùng */
  bales?: BoxBale[]
  /** Khối lượng phần ca này (kg); chỉ có cùng `bales` */
  kg?: number
  canLai: number
  /** true = số điền sẵn, trực ca chưa nhập */
  canDienSan: boolean
  canLech: boolean
  /** Số bành lỗi; 0 = Đạt */
  catLoi: number
  klLoi: number
  klMau: ("Fe" | "Non-Fe" | "SUS")[]
  /** Tình trạng cốm (xem `BoxQc.com`); phiếu cũ không có */
  com?: number
  /** Kiện của ca này trong thùng + số bành từng kiện; `key` = lô đầy đủ (chủng loại + năm) */
  lots: { lo: string; key: string; banh: number }[]
  stops: DryerStop[]
  /** Bù giờ tại thùng này (giây, ±) */
  buGiay?: number
  /** Trực ca bấm "Cho ra ngay" */
  som?: EarlyOut
}

export function f05Rows(
  st: DryerState, kiens: DryerKien[], cfg: DryerConfig, qc: Record<number, BoxQc>, shift: DryerShift, now: number,
): F05Row[] {
  const L = layout(kiens, st, cfg)
  const A = L.kien
  const rows: F05Row[] = []
  for (let box = shift.base + 1; box <= shift.to; box++) {
    const cap = L.total(box)
    const bales = balesOf(L, box)
    const loai = topBale(bales, cfg)
    const ra = exitAt(st, box, now)
    const raTruoc = exitAt(st, box - 1, now)
    const split = st.splits.find((s) => s.box === box)
    const own = !split ? cap : split.shiftIdx === shift.shiftIdx ? split.a : split.b
    const q = qc[box] ?? defaultQc(box, cfg, loai)
    const bu = manualAdjust(st, box)
    const klMau: F05Row["klMau"] = []
    if (!q.fe) klMau.push("Fe")
    if (!q.nonfe) klMau.push("Non-Fe")
    if (!q.sus) klMau.push("SUS")
    rows.push({
      so: box - shift.base,
      box,
      vao: inAt(st, cfg, box, now),
      ra,
      kgVi: balesKg(bales) / cfg.soHoc,
      banh: own,
      banhThung: cap,
      ...(bales.some((x) => x.loai !== cfg.loaiBanh) ? { bales, kg: partKg(L, box, split && split.shiftIdx !== shift.shiftIdx ? split.a : 0, own) } : {}),
      canLai: q.kg,
      canDienSan: !q.kgManual,
      canLech: reweighOff(q.kg, cfg, loai),
      catLoi: q.cut ? 0 : q.cutN,
      klLoi: klMau.length ? q.metN : 0,
      klMau,
      com: q.com ?? COM_VUA,
      lots: kiens.flatMap((k, i) => {
        const x = k.shiftIdx === shift.shiftIdx ? A[i].find((s) => s.box === box) : undefined
        return x ? [{ lo: `${k.lo}-${k.kien}`, key: k.key, banh: x.banh }] : []
      }),
      stops: st.stops.filter((s) => s.from >= raTruoc && s.from < ra),
      ...(bu ? { buGiay: Math.round(bu.ms / 1000) } : {}),
      ...(earlyOut(st, box) ? { som: earlyOut(st, box) } : {}),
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
  /** Bề dày tờ mủ sau máy cán 2 / 5 (mm); bản chụp cũ không có */
  mc2?: number
  mc5?: number
  mc3?: number
  by: string
  bad: ReturnType<typeof gateBad>
  ep?: PackCheck
}

/** 1 dòng / lần KT thiết bị, theo giờ kiểm. */
export function f13Rows(gates: DryerGate[], cfg: DryerConfig): F13Row[] {
  return latestGates(gates).filter((g) => !g.packOnly).sort((a, b) => a.at - b.at).map((g) => ({
    at: g.at, lo: `${g.lo}-${g.kien}`, fe: g.fe, nonfe: g.nonfe, sus: g.sus, kg: g.kg, t1: g.t1, t2: g.t2,
    dryMs: g.dryMs, mc2: g.mc2, mc5: g.mc5, ...(g.mc3 == null ? {} : { mc3: g.mc3 }), by: g.by, bad: gateBad(g, cfg),
    ...(g.ep ? { ep: g.ep } : {}),
  }))
}

/**
 * Quản trị viên sửa số bành ở Thành phẩm sau khi ca đã chốt ⇒ phiếu lò đi theo. `real` = số bành đang ghi ở Thành phẩm theo `<key>|<lô-kiện>`.
 * Bản chụp gốc trong DB không đổi. Kiện không có trong `real` (đã xoá) giữ số cũ. Không chia lại được thì trả bản gốc.
 */
export function followProduct(rows: F05Row[], real: Map<string, number>, cfg: DryerConfig): F05Row[] {
  const id = (l: F05Row["lots"][number]) => `${l.key}|${l.lo}`
  const names = new Map(rows.flatMap((r) => r.lots.map((l) => [id(l), l] as const)))
  const now = new Map<string, number>()
  for (const r of rows) for (const l of r.lots) now.set(id(l), (now.get(id(l)) ?? 0) + l.banh)
  const target = new Map([...now].map(([k, n]) => [k, real.get(k) || n]))
  if ([...now].every(([k, n]) => target.get(k) === n)) return rows
  const main = (r: F05Row) => (r.bales ? topBale(r.bales, cfg) : cfg.loaiBanh)
  const boxes = respread(rows.map((r) => ({
    banh: r.banh, max: maxBanh(cfg, main(r)) - (r.banhThung - r.banh), min: 1, lots: r.lots.map((l) => ({ id: id(l), banh: l.banh })),
  })), target, false)
  if (!boxes) return rows
  return rows.map((r, i) => {
    const d = boxes[i].banh - r.banh
    const lots = boxes[i].lots.map((l) => ({ ...names.get(l.id)!, banh: l.banh }))
    if (!d) return { ...r, lots }
    const kg = effectiveBaleKg(main(r))
    return {
      ...r, lots, banh: r.banh + d, banhThung: r.banhThung + d, kgVi: r.kgVi + (d * kg) / cfg.soHoc,
      ...(r.bales ? { bales: r.bales.map((x) => (x.loai === main(r) ? { ...x, banh: x.banh + d } : x)), kg: (r.kg ?? 0) + d * kg } : {}),
    }
  })
}
