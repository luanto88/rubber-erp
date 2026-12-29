/**
 * Dựng gói ghi DB cho RPC `dryer_commit` từ trạng thái TRƯỚC / SAU một thao tác của engine (`pacing.ts`). Thuần, không import server.
 * SQL không tính lại phân bổ hay giờ ra lò — chỉ ghi đúng gói này trong 1 giao dịch.
 *
 * Quy ước: id kiện chưa gửi = id nháp `product_confirm_drafts`; kiện ĐÃ GỬI bị chia 2 ca thì phần ca sau có id mới.
 */
import { allocate, compact, type BoxQc, type DryerConfig, type DryerGate, type DryerKien, type DryerState, type F05Row, type F13Row } from "./pacing"
import type { DryerTrough } from "./trough"

export type DryerSnapshot = { st: DryerState; kiens: DryerKien[] }

export type DryerEventKind =
  | "stop" | "stop_reason" | "resume" | "late_stop" | "change_dry" | "set_cap" | "set_kiens" | "qc" | "gate"
  | "scan" | "manual" | "delete_kien" | "auto_send" | "end_shift" | "close" | "adjust" | "receive" | "edit_kien" | "trough"

export type DryerCommit = {
  clientId: string
  clientAt: number
  kind: DryerEventKind
  detail: Record<string, unknown>
  state: DryerState
  /** Ngày SX của ca đang chạy SAU thao tác */
  ngaySx: string
  attach: string[]
  kiens: (DryerKien & { thuTu: number; firstBox: number | null; lastBox: number | null })[]
  deleted: string[]
  sends: { id: string; banh: number; ca: string; ngaySx: string; exitAt: number; maxPerKien: number }[]
  retimes: { id: string; exitAt: number }[]
  moves: { id: string; restId: string | null; keepBanh: number; ca: string; ngaySx: string }[]
  qc: (BoxQc & { box: number })[]
  gates: (DryerGate & { id: string })[]
  shift: { shiftIdx: number; ca: string; ngaySx: string; base: number; to: number; f05: F05Row[]; f13: F13Row[] } | null
  close: boolean
  /** Mủ nước: lần cán mương vừa ghi / xoá */
  trough?: DryerTrough & { shiftIdx: number }
  troughDel?: string
}

export function buildCommit(p: {
  before: DryerSnapshot
  after: DryerSnapshot
  cfg: DryerConfig
  kind: DryerEventKind
  clientId: string
  clientAt: number
  detail?: Record<string, unknown>
  /** Ngày SX của ca TRƯỚC thao tác / SAU thao tác (khác nhau khi kết thúc ca) */
  ngaySx: string
  nextNgaySx?: string
  newId: () => string
  maxPerKien: (k: DryerKien) => number
  qc?: (BoxQc & { box: number })[]
  gates?: (DryerGate & { id: string })[]
  shift?: Omit<NonNullable<DryerCommit["shift"]>, "ngaySx"> | null
  close?: boolean
  trough?: DryerTrough
  troughDel?: string
}): { commit: DryerCommit; after: DryerSnapshot } {
  const { before, cfg } = p
  const nextNgaySx = p.nextNgaySx ?? p.ngaySx
  const old = new Map(before.kiens.map((k) => [k.id, k]))

  // Phần kiện engine vừa chia mang id tạm "<id gốc>~<ca>" ⇒ cấp id thật
  const ids = new Map<string, string>()
  const restOf = new Map<string, string>()
  for (const k of p.after.kiens) {
    const cut = k.id.lastIndexOf("~")
    if (cut < 0 || old.has(k.id)) continue
    const id = p.newId()
    ids.set(k.id, id)
    restOf.set(k.id.slice(0, cut), id)
  }
  const real = (id: string) => ids.get(id) ?? id
  const kiens = p.after.kiens.map((k) => ({ ...k, id: real(k.id) }))
  const st: DryerState = {
    ...p.after.st,
    pins: Object.fromEntries(
      Object.entries(p.after.st.pins).map(([b, l]) => [b, l.map((x) => (x.id == null ? x : { ...x, id: real(x.id) }))]),
    ),
  }

  const A = allocate(kiens, st, cfg)
  const rests = new Set(ids.values())
  const rows: DryerCommit["kiens"] = []
  const attach: string[] = []
  const sends: DryerCommit["sends"] = []
  const retimes: DryerCommit["retimes"] = []
  const moves: DryerCommit["moves"] = []
  kiens.forEach((k, i) => {
    const o = old.get(k.id)
    rows.push({ ...k, thuTu: i, firstBox: A[i][0]?.box ?? null, lastBox: A[i][A[i].length - 1]?.box ?? null })
    if (!o) {
      if (!rests.has(k.id)) attach.push(k.id)
      return
    }
    const restId = restOf.get(k.id) ?? null
    if (k.sentAt && !o.sentAt) {
      sends.push({ id: k.id, banh: k.banh, ca: k.ca, ngaySx: p.ngaySx, exitAt: k.sentExit ?? k.sentAt, maxPerKien: p.maxPerKien(k) })
    } else if (k.sentAt) {
      if (restId) moves.push({ id: k.id, restId, keepBanh: k.banh, ca: st.ca, ngaySx: nextNgaySx })
      else if (k.shiftIdx !== o.shiftIdx) moves.push({ id: k.id, restId: null, keepBanh: 0, ca: k.ca, ngaySx: nextNgaySx })
      if (k.sentExit != null && k.sentExit !== o.sentExit) retimes.push({ id: k.id, exitAt: k.sentExit })
    }
  })
  const left = new Set(kiens.map((k) => k.id))
  const light = compact(st, kiens, cfg)
  return {
    commit: {
      clientId: p.clientId, clientAt: p.clientAt, kind: p.kind, detail: p.detail ?? {},
      state: light.st, ngaySx: nextNgaySx, attach, kiens: rows,
      deleted: before.kiens.filter((k) => !left.has(k.id)).map((k) => k.id),
      sends, retimes, moves, qc: p.qc ?? [], gates: p.gates ?? [],
      shift: p.shift ? { ...p.shift, ngaySx: p.ngaySx } : null,
      close: p.close ?? false,
      ...(p.trough ? { trough: { ...p.trough, shiftIdx: before.st.shiftIdx } } : {}),
      ...(p.troughDel ? { troughDel: p.troughDel } : {}),
    },
    after: light,
  }
}
