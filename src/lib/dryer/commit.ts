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
  | "handover" | "undo_handover" | "count" | "just_out" | "push_out" | "undo_push"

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
  /** Kiện dở: nhân bản nháp `from` thành nháp `id` cho ca sau (ghi trước `sends`, vì gửi xong nháp gốc mất) */
  rests?: { id: string; from: string; banh: number; ca: string; ngaySx: string }[]
  /** Kiện chưa gửi chuyển nguyên sang ca sau */
  hands?: { id: string; ca: string; ngaySx: string }[]
  /** Kiện chưa gửi được ghi nhiều hơn số đã quét */
  raises?: { id: string; banh: number }[]
  /** Kiện ĐÃ gửi mà số bành thật khác: sửa giao dịch ở Thành phẩm. 0 = app gửi nhầm (lò đã ngưng), trả về danh sách chưa vào lò */
  fixes?: { id: string; banh: number }[]
  /** Người đứng tên kiện chuyển sang ca sau; null = giữ người quét */
  owner?: string | null
  /** Trả kiện về danh sách chưa vào lò, giữ nháp */
  free?: string[]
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
  free?: string[]
  owner?: string | null
  trough?: DryerTrough
  troughDel?: string
}): { commit: DryerCommit; after: DryerSnapshot } {
  const { before, cfg } = p
  const nextNgaySx = p.nextNgaySx ?? p.ngaySx
  const old = new Map(before.kiens.map((k) => [k.id, k]))
  /** Ca đã giao lò nhưng chờ nhập số có thể thuộc ngày SX trước */
  const pend = before.st.pend
  const dayOf = (k: DryerKien) => (pend && k.shiftIdx === pend.shiftIdx ? pend.ngaySx ?? p.ngaySx : p.ngaySx)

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
  const restRows: NonNullable<DryerCommit["rests"]> = []
  const hands: NonNullable<DryerCommit["hands"]> = []
  const raises: NonNullable<DryerCommit["raises"]> = []
  const fixes: NonNullable<DryerCommit["fixes"]> = []
  const byId = new Map(kiens.map((k) => [k.id, k]))
  kiens.forEach((k, i) => {
    const o = old.get(k.id)
    rows.push({ ...k, thuTu: i, firstBox: A[i][0]?.box ?? null, lastBox: A[i][A[i].length - 1]?.box ?? null })
    if (!o) {
      if (!rests.has(k.id)) attach.push(k.id)
      return
    }
    const restId = restOf.get(k.id) ?? null
    if (k.sentAt && !o.sentAt) {
      sends.push({ id: k.id, banh: k.banh, ca: k.ca, ngaySx: dayOf(k), exitAt: k.sentExit ?? k.sentAt, maxPerKien: p.maxPerKien(k) })
      if (k.banh > o.banh) raises.push({ id: k.id, banh: k.banh })
      const rest = restId && byId.get(restId)
      if (rest) restRows.push({ id: rest.id, from: k.id, banh: rest.banh, ca: rest.ca, ngaySx: nextNgaySx })
    } else if (!k.sentAt && k.shiftIdx !== o.shiftIdx) {
      hands.push({ id: k.id, ca: k.ca, ngaySx: nextNgaySx })
    } else if (k.sentAt) {
      if (restId) moves.push({ id: k.id, restId, keepBanh: k.banh, ca: st.ca, ngaySx: nextNgaySx })
      else if (k.shiftIdx !== o.shiftIdx) moves.push({ id: k.id, restId: null, keepBanh: 0, ca: k.ca, ngaySx: nextNgaySx })
      if (!restId && k.banh !== o.banh) fixes.push({ id: k.id, banh: k.banh })
      if (k.sentExit != null && k.sentExit !== o.sentExit) retimes.push({ id: k.id, exitAt: k.sentExit })
    }
  })
  const left = new Set(kiens.map((k) => k.id))
  for (const k of before.kiens) if (k.sentAt && !left.has(k.id)) fixes.push({ id: k.id, banh: 0 })
  const light = compact(st, kiens, cfg)
  return {
    commit: {
      clientId: p.clientId, clientAt: p.clientAt, kind: p.kind, detail: p.detail ?? {},
      state: light.st, ngaySx: nextNgaySx, attach, kiens: rows,
      deleted: before.kiens.filter((k) => !k.sentAt && !left.has(k.id) && !p.free?.includes(k.id)).map((k) => k.id),
      ...(restRows.length ? { rests: restRows } : {}), ...(hands.length ? { hands } : {}), ...(raises.length ? { raises } : {}), ...(p.free?.length ? { free: p.free } : {}), ...(fixes.length ? { fixes } : {}),
      ...(restRows.length || hands.length ? { owner: p.owner ?? null } : {}),
      sends, retimes, moves, qc: p.qc ?? [], gates: p.gates ?? [],
      shift: p.shift ? { ...p.shift, ngaySx: pend?.shiftIdx === p.shift.shiftIdx ? pend.ngaySx ?? p.ngaySx : p.ngaySx } : null,
      close: p.close ?? false,
      ...(p.trough ? { trough: { ...p.trough, shiftIdx: before.st.shiftIdx } } : {}),
      ...(p.troughDel ? { troughDel: p.troughDel } : {}),
    },
    after: light,
  }
}
