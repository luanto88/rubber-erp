// Bản cứng + dấu bảo chứng cho phiếu KHÔNG ký số nhưng có thao tác Duyệt / Ghi sổ (migration 20261249).
// File THUẦN (không import server) — dùng chung client + server.

export type ApprovalSnapshotKind =
  | "dispatch"
  | "output_day"
  | "export_order"
  | "inventory_receipt"
  | "inventory_issue"
  | "inventory_transfer"
  | "latex_f04"
  | "dryer_f05"
  | "dryer_f13"
  | "dryer_f06"
  | "dryer_f13_mn"
  | "dryer_f07"
  | "dryer_f07_mn"

export const APPROVAL_SNAPSHOT_KINDS: ApprovalSnapshotKind[] = [
  "dispatch",
  "output_day",
  "export_order",
  "inventory_receipt",
  "inventory_issue",
  "inventory_transfer",
  "latex_f04",
  "dryer_f05",
  "dryer_f13",
  "dryer_f06",
  "dryer_f13_mn",
  "dryer_f07",
  "dryer_f07_mn",
]

export const APPROVAL_SNAPSHOT_BUCKET = "approval-snapshots"
export const APPROVAL_SNAPSHOT_TABLE = "approval_snapshots"

export type ApprovalEventKind = "ghi_so" | "duyet" | "duyet_tiep_nhan" | "chot_can_doi"
/** 1 thao tác đã thực hiện trên phiếu — in thành dấu bảo chứng. `luc` = ISO timestamp. */
export type ApprovalEvent = { kind: ApprovalEventKind; ten: string; luc: string }

export const APPROVAL_SNAPSHOT_LABEL: Record<ApprovalSnapshotKind, string> = {
  dispatch: "Phiếu điều xe",
  output_day: "Sản lượng ngày",
  export_order: "Biên bản xuất hàng",
  inventory_receipt: "Phiếu nhập kho",
  inventory_issue: "Phiếu xuất kho",
  inventory_transfer: "Phiếu chuyển kho",
  latex_f04: "Phiếu tiếp nhận đánh đông (F04)",
  dryer_f05: "Theo dõi cán sấy (F05)",
  dryer_f13: "Sổ kiểm tra theo dõi thiết bị đo (F13)",
  dryer_f06: "Theo dõi cán sấy Mủ nước (F06)",
  dryer_f13_mn: "Sổ kiểm tra theo dõi thiết bị đo Mủ nước (F13)",
  dryer_f07: "Sổ theo dõi cân ép bao gói (F07)",
  dryer_f07_mn: "Sổ theo dõi cân ép bao gói Mủ nước (F07)",
}

// Như phiếu F09: người xem Thành phẩm hoặc người lập / phê duyệt ca.
const DRYER_SHEET_PERMISSIONS = ["product.view", "product.create", "product.confirm_scan", "product.approve_shift"]

/** Quyền xem (và sinh bản cứng lần đầu) theo loại phiếu. */
export const APPROVAL_SNAPSHOT_VIEW_PERMISSIONS: Record<ApprovalSnapshotKind, string[]> = {
  dispatch: ["dispatch.view"],
  output_day: ["output.view"],
  export_order: ["export.view"],
  inventory_receipt: ["inventory.view"],
  inventory_issue: ["inventory.view"],
  inventory_transfer: ["inventory.view"],
  latex_f04: ["storage.view", "storage.create", "storage.edit", "storage.latex_f04_approve", "iso.view_library", "iso.forms.view_all"],
  dryer_f05: DRYER_SHEET_PERMISSIONS,
  dryer_f13: DRYER_SHEET_PERMISSIONS,
  dryer_f06: DRYER_SHEET_PERMISSIONS,
  dryer_f13_mn: DRYER_SHEET_PERMISSIONS,
  dryer_f07: DRYER_SHEET_PERMISSIONS,
  dryer_f07_mn: DRYER_SHEET_PERMISSIONS,
}

export const APPROVAL_EVENT_VERB: Record<ApprovalEventKind, string> = {
  ghi_so: "đã ghi sổ vào lúc",
  duyet: "đã duyệt vào lúc",
  duyet_tiep_nhan: "đã duyệt tiếp nhận vào lúc",
  chot_can_doi: "đã chốt cân đối vào lúc",
}

export function isApprovalSnapshotKind(v: unknown): v is ApprovalSnapshotKind {
  return typeof v === "string" && (APPROVAL_SNAPSHOT_KINDS as string[]).includes(v)
}

export function eventOf(events: ApprovalEvent[] | null | undefined, kind: ApprovalEventKind): ApprovalEvent | null {
  return (events || []).find((e) => e.kind === kind) ?? null
}

/** Trạng thái phiếu + bản cứng hiện hành, do server tính (client không tự suy). */
export type ApprovalPdfState = {
  /** Bảng / bucket chưa có (migration 20261249 chưa chạy) ⇒ dựng PDF sống như cũ, không link. */
  unavailable: boolean
  /** Đủ điều kiện lưu bản cứng (đã duyệt / chuyển kho đã ghi sổ). */
  eligible: boolean
  events: ApprovalEvent[]
  approvalKey: string | null
  current: ApprovalSnapshotInfo | null
}

export type ApprovalSnapshotInfo = {
  id: string
  fileName: string
  createdAt: string
  createdByName: string
  sha256: string
  verifyToken: string | null
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
