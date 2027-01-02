/**
 * Ai thao tác được trên màn Lò sấy. Thuần: màn hình dùng để ẩn nút, máy chủ dùng để chặn — cùng một quy tắc.
 * Sửa thông tin kiện (bọc, pallet…) có quy tắc riêng ở RPC `dryer_edit_kien` / `shift_update_lot_transaction_info`.
 */
import type { DryerOp } from "./ops"
import { previousShift, type DryerState } from "./pacing"

export type DryerAccess = {
  /** Quản trị viên hoặc Giám đốc / Phó giám đốc nhà máy */
  boss: boolean
  /** Các ca người này được phân công trực, hoặc đã quét kiện cho ca đó */
  cas: string[]
  /** Kiện chưa gửi do chính người này quét */
  mine: string[]
}

/** Chưa biết quyền (bản lưu cũ trên máy) ⇒ chỉ xem */
export const NO_ACCESS: DryerAccess = { boss: false, cas: [], mine: [] }

export const canOperate = (a: DryerAccess, ca: string): boolean => a.boss || a.cas.includes(ca)
export const canDelete = (a: DryerAccess, kienId: string): boolean => a.boss || a.mine.includes(kienId)

/** Dừng / chạy / tắt lò trong lúc chờ nhận ca: ca vừa kết thúc còn đứng ở lò cũng bấm được */
const HANDOVER = new Set<DryerOp["t"]>(["stop", "stop_reason", "resume", "just_out", "close_wait"])
export const canStop = (a: DryerAccess, st: DryerState): boolean =>
  canOperate(a, st.ca) || (!!st.wait && canOperate(a, previousShift(st)?.ca ?? st.ca))

/** null = được làm; khác null = lý do từ chối */
export function denyOp(a: DryerAccess, st: DryerState, op: DryerOp): string | null {
  if (op.t === "delete_kien") {
    return canDelete(a, op.id) ? null : "Chỉ người quét kiện, Giám đốc / Phó giám đốc nhà máy hoặc quản trị viên xoá được kiện này."
  }
  const p = st.pend
  // Ca vừa giao lò còn việc của ca mình: nhập số, hoàn tác, KT thiết bị, cân ép, kết quả kiểm tra thùng đã ra
  if (p && (op.t === "count" || op.t === "undo_handover")) return canOperate(a, p.ca) ? null : denyCa(p.ca)
  if (p && (op.t === "gate" || op.t === "pack" || (op.t === "box" && op.box <= p.to)) && canOperate(a, p.ca)) return null
  const ca = op.t === "receive" ? op.ca : st.ca
  return (HANDOVER.has(op.t) ? canStop(a, st) : canOperate(a, ca)) ? null : denyCa(ca)
}

export const denyCa = (ca: string): string =>
  `Chỉ người trực ca ${ca}, Giám đốc / Phó giám đốc nhà máy hoặc quản trị viên thao tác được lò.`
