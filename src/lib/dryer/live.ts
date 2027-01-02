/**
 * Số liệu cho màn Lò sấy trên máy tính (chỉ xem). THUẦN: suy hết từ engine `pacing.ts`, không tính lại quy tắc nào.
 * Vị trí trên dải lô tính theo thùng: thùng #k chiếm đoạn [k − 1, k].
 */
import {
  allocate, isLive, boxLabel, boxFill, caPhaOf, currentShift, defaultQc, dueKien, exitAt, exitedCount, f05Rows, inAt, kiensInBox, manualAdjust,
  pendingGates, qcBad, reweighOff, type BoxQc, type DryerConfig, type DryerGate, type DryerKien, type DryerState, type DryerStop, type F05Row,
} from "./pacing"
import type { BoxSample } from "./sample-plan"
import { banhToTan, effectiveBaleKg } from "@/lib/product-grade"

export type LiveSession = {
  id: string
  ngaySx: string
  st: DryerState
  kiens: DryerKien[]
  qc: Record<number, BoxQc>
  /** Lần KT thiết bị theo lô (`key`) */
  gates: Record<string, DryerGate>
  /** F05 của ca vừa đóng: thùng đã khoá không còn trong `kiens` */
  prev: F05Row[]
  /** Mẫu nóng Po / Mo, mới đo trước */
  samples?: BoxSample[]
}

/** `held` = chờ ca sau quét lại tem; `drop` = xác nhận bỏ trống */
export type LivePart = { kind: "kien" | "held" | "drop"; key: string; lo: string; kien: string; banh: number; red?: boolean }

export type LiveBox = {
  box: number
  label: string
  cap: number
  parts: LivePart[]
  /** Thùng cuối của kiện đang chờ KT thiết bị */
  gate: boolean
  bad: boolean
}

const splitName = (name: string) => {
  const i = name.lastIndexOf("-")
  return { lo: name.slice(0, i), kien: name.slice(i + 1) }
}

/** Các thùng `from` … `to` (bỏ thùng trống đầu mùa, số < 1) */
export function liveBoxes(s: LiveSession, cfg: DryerConfig, from: number, to: number): LiveBox[] {
  const { st, kiens } = s
  const A = allocate(kiens, st, cfg)
  const pending = pendingGates(kiens, st)
  const redIds = new Set(pending.map((i) => kiens[i].id))
  const redBox = new Set(pending.flatMap((i) => A[i].slice(-1).map((x) => x.box)))
  const byId = new Map(kiens.map((k) => [k.id, k]))
  const old = new Map(s.prev.map((r) => [r.box, r]))
  const out: LiveBox[] = []
  for (let box = Math.max(1, from); box <= to; box++) {
    const parts = kiensInBox(box, kiens, st, cfg).map((p): LivePart => {
      const k = p.id ? byId.get(p.id) : undefined
      if (k) return { kind: "kien", key: k.key, lo: k.lo, kien: k.kien, banh: p.banh, red: redIds.has(k.id) }
      return p.due ? { kind: "held", key: p.due, ...dueKien(p.due), banh: p.banh } : { kind: "drop", key: "", lo: "", kien: "", banh: p.banh }
    })
    const row = box <= st.lockTo && !parts.length ? old.get(box) : undefined
    if (row) for (const l of row.lots) parts.push({ kind: "kien", key: l.key, ...splitName(l.lo), banh: l.banh })
    const fill = boxFill(box, kiens, st, cfg)
    out.push({
      box, label: boxLabel(st, box), cap: row?.banhThung ?? fill.banh, parts, gate: redBox.has(box),
      bad: row ? !!(row.catLoi || row.klLoi || row.canLech) : qcBad(s.qc[box] ?? defaultQc(box, cfg, fill.loai), cfg, fill.loai),
    })
  }
  return out
}

/** Một đoạn liền trên dải lô. `none` = chưa quét kiện. */
export type LotSegment = { kind: LivePart["kind"] | "none"; key: string; lo: string; red: boolean; from: number; to: number; kiens: { kien: string; from: number; to: number }[] }

/** Dải tên lô: nối các thùng liền nhau cùng lô thành 1 đoạn, theo đúng số bành trong từng thùng. */
export function lotSegments(boxes: LiveBox[]): LotSegment[] {
  const out: LotSegment[] = []
  const add = (p: Pick<LivePart, "key" | "lo" | "kien" | "red"> & { kind: LotSegment["kind"] }, from: number, to: number) => {
    let seg = out[out.length - 1]
    if (!seg || seg.kind !== p.kind || seg.key !== p.key || Math.abs(seg.to - from) > 1e-6) {
      seg = { kind: p.kind, key: p.key, lo: p.lo, red: false, from, to, kiens: [] }
      out.push(seg)
    }
    seg.to = to
    seg.red ||= !!p.red
    const last = seg.kiens[seg.kiens.length - 1]
    if (last?.kien === p.kien) last.to = to
    else if (p.kien) seg.kiens.push({ kien: p.kien, from, to })
  }
  for (const b of boxes) {
    const size = Math.max(b.cap, b.parts.reduce((n, p) => n + p.banh, 0))
    let at = b.box - 1
    for (const p of b.parts) {
      add(p, at, at + p.banh / size)
      at += p.banh / size
    }
    if (b.box - at > 1e-6) add({ kind: "none", key: "", lo: "", kien: "", red: false }, at, b.box)
  }
  return out
}

export type QueueRow = { id: string; name: string; done: number; red: boolean; exit: number }

/** Kiện của ca đang chạy còn bành trong lò, theo thứ tự ra; `done` = phần đã ra (0 … 1) */
export function kienQueue(s: LiveSession, cfg: DryerConfig, now: number): QueueRow[] {
  const { st, kiens } = s
  const ex = exitedCount(st, now)
  const red = new Set(pendingGates(kiens, st))
  return allocate(kiens, st, cfg).flatMap((sl, i) => {
    const k = kiens[i]
    const total = sl.reduce((n, x) => n + x.banh, 0)
    const last = sl[sl.length - 1]?.box ?? 0
    if (k.sentAt || !isLive(k, st) || (last <= ex && !red.has(i))) return []
    return [{
      id: k.id, name: `${k.lo}·${k.kien}`, red: red.has(i), done: sl.reduce((n, x) => n + (x.box <= ex ? x.banh : 0), 0) / k.banh,
      exit: total >= k.banh ? exitAt(st, last, now) : NaN,
    }]
  }).sort((a, b) => (a.exit || Infinity) - (b.exit || Infinity))
}

/** Kiện của ca đang chạy còn ở lò, cho màn quét. `exit` null = chưa biết giờ ra (lò đang dừng, kiện chưa đủ chỗ) */
export type OvenItem = { id: string; name: string; banh: number; from: string; to: string; exit: number | null }
export type OvenBrief = { ca: string; ngaySx: string; waiting: boolean; kiens: OvenItem[] }

/** Mới quét đứng trước. */
export function ovenBrief(s: { ngaySx: string; st: DryerState; kiens: DryerKien[] }, cfg: DryerConfig): OvenBrief {
  const { st, kiens } = s
  const items = allocate(kiens, st, cfg).flatMap((sl, i): OvenItem[] => {
    const k = kiens[i]
    if (k.sentAt || !isLive(k, st) || !sl.length) return []
    const last = sl[sl.length - 1].box
    const exit = sl.reduce((n, x) => n + x.banh, 0) >= k.banh ? exitAt(st, last) : Infinity
    return [{ id: k.id, name: `${k.lo}·${k.kien}`, banh: k.banh, from: boxLabel(st, sl[0].box), to: boxLabel(st, last), exit: Number.isFinite(exit) ? exit : null }]
  })
  return { ca: st.ca, ngaySx: s.ngaySx, waiting: !!st.wait, kiens: items.reverse() }
}

export type LiveDay = {
  ngaySx: string; banh: number; stops: DryerStop[]
  /** Chênh khối lượng (kg) của các ca đã chốt so với tính hết theo loại bành mặc định */
  lechKg?: number
  /** Các ca đã chốt trong ngày */
  shifts?: { ca: string; thung: number; banh: number }[]
}

/** Bành khác loại mặc định nặng hơn (+) / nhẹ hơn (−) bao nhiêu kg */
export const rowsLechKg = (rows: Pick<F05Row, "banh" | "kg">[], cfg: DryerConfig): number =>
  rows.reduce((n, r) => n + (r.kg == null ? 0 : r.kg - r.banh * effectiveBaleKg(cfg.loaiBanh)), 0)

/** Cộng ca đang chạy vào các ca đã chốt trong ngày sản xuất */
export function dayTotals(day: LiveDay, s: LiveSession | null, cfg: DryerConfig, now: number) {
  let banh = day.banh
  let lechKg = day.lechKg ?? 0
  const stops = new Map(day.stops.map((x) => [x.from, x]))
  if (s) {
    const { st } = s
    const wait = st.closed.find((x) => x.shiftIdx === st.pend?.shiftIdx)
    const rows = [...(wait ? f05Rows(st, s.kiens, cfg, s.qc, wait, now) : []), ...f05Rows(st, s.kiens, cfg, s.qc, currentShift(st, now), now)]
    banh += rows.reduce((n, r) => n + r.banh, 0)
    lechKg += rowsLechKg(rows, cfg)
    // Lần ngưng của ca trước: chỉ lấy giờ chạy lại mới nhất (chốt ca lúc lò đang dừng)
    const since = st.closed.length ? exitAt(st, st.base, now) : -Infinity
    for (const x of st.stops) if (x.from >= since || stops.has(x.from)) stops.set(x.from, x)
  }
  const list = [...stops.values()].sort((a, b) => a.from - b.from)
  return { banh, tan: banhToTan(banh, cfg.loaiBanh) + lechKg / 1000, stops: list, stopMs: list.reduce((n, x) => n + Math.max(0, (x.to ?? now) - x.from), 0) }
}

export type BoxDetail = {
  kgVi: number
  vao: number
  ra: number
  caPha: string
  buGiay: number
  stops: DryerStop[]
  /** null = thùng chưa ra lò */
  qc: null | { cutBad: number; kg: number; kgBad: boolean; kgAuto: boolean; metal: string[]; metalN: number }
  gates: { lo: string; gate: DryerGate | null }[]
}

export function boxDetail(s: LiveSession, cfg: DryerConfig, b: LiveBox, now: number): BoxDetail {
  const { st } = s
  const row = b.box <= st.lockTo ? s.prev.find((r) => r.box === b.box) : undefined
  const out = b.box <= exitedCount(st, now)
  const fill = boxFill(b.box, s.kiens, st, cfg)
  const q = s.qc[b.box] ?? defaultQc(b.box, cfg, fill.loai)
  const ra = row?.ra ?? exitAt(st, b.box, now)
  const seen = new Map<string, { lo: string; gate: DryerGate | null }>()
  for (const p of b.parts) if (p.kind === "kien" && (p.red || s.gates[p.key])) seen.set(p.key, { lo: p.lo, gate: s.gates[p.key] ?? null })
  return {
    kgVi: row?.kgVi ?? fill.kgVi,
    vao: row?.vao ?? inAt(st, cfg, b.box, now),
    ra,
    caPha: caPhaOf(st, cfg, b.box),
    buGiay: row ? row.buGiay ?? 0 : Math.round((manualAdjust(st, b.box)?.ms ?? 0) / 1000),
    stops: row?.stops ?? st.stops.filter((x) => x.from >= exitAt(st, b.box - 1, now) && x.from < ra),
    qc: !out ? null : row
      ? { cutBad: row.catLoi, kg: row.canLai, kgBad: row.canLech, kgAuto: row.canDienSan, metal: row.klMau, metalN: row.klLoi }
      : {
        cutBad: q.cut ? 0 : q.cutN, kg: q.kg, kgBad: reweighOff(q.kg, cfg, fill.loai), kgAuto: !q.kgManual,
        metal: [!q.fe && "Fe", !q.nonfe && "Non-Fe", !q.sus && "SUS"].filter((x): x is string => !!x), metalN: q.metN,
      },
    gates: [...seen.values()],
  }
}
