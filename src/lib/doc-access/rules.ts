// Quy tắc thống nhất "ai xem được gì" cho ISO + Văn bản nội bộ (2026-12-15).
// File THUẦN (không import supabase / server) — dùng được ở client, route server và script kiểm.
// Áp cho mọi vai trò (admin / manager / user) như nhau; vai trò chỉ khác ở quyền được tick.
//
// - Toàn nhà máy: admin | iso.forms.view_all (hồ sơ ISO) | Ban TỔNG giám đốc (TGĐ, Phó TGĐ).
//   GĐ / Phó GĐ nhà máy = cấp lãnh đạo phòng ban (như Trưởng / Phó phòng), KHÔNG xem toàn nhà máy.
// - Hồ sơ đã điền (phiếu hệ thống + hồ sơ thực hiện lập tay) và Văn bản công khai: cùng phòng ban với hồ sơ |
//   tham gia (lập / ký / xem xét / phê duyệt / bước ký) | được phân phối.
// - Văn bản Giới hạn: chỉ tham gia | được phân phối | admin | Ban TGĐ.
// - Tài liệu ISO gốc (quy trình, biểu mẫu): `canSeeIsoDocInLibrary` (iso-access.ts) + được phân phối luôn xem được.
// SQL phải khớp: migration 20261276_doc_access_unified.sql.

export const TOP_BOARD_TITLES = ["tổng giám đốc", "phó tổng giám đốc"] as const
export const DEPT_LEADER_TITLES = [
  ...TOP_BOARD_TITLES,
  "giám đốc",
  "phó giám đốc",
  "trưởng phòng",
  "phó phòng",
] as const

const norm = (t: string | null | undefined) => (t || "").trim().toLowerCase()
export const isTopBoardTitle = (t: string | null | undefined) =>
  (TOP_BOARD_TITLES as readonly string[]).includes(norm(t))
export const isDeptLeaderTitle = (t: string | null | undefined) =>
  (DEPT_LEADER_TITLES as readonly string[]).includes(norm(t))

export type DocViewer = {
  userId: string
  isAdmin: boolean
  /** Mã phòng ban (departments.code) của người xem. */
  deptCode: string | null
  /** Ban Tổng giám đốc (TGĐ / Phó TGĐ). */
  isTopBoard: boolean
  /** Có quyền xem toàn bộ hồ sơ của loại đang xét (vd iso.forms.view_all). */
  hasViewAllPerm?: boolean
}

/** Xem hồ sơ của MỌI phòng ban. */
export function viewerSeesAllRecords(v: DocViewer): boolean {
  return v.isAdmin || v.isTopBoard || !!v.hasViewAllPerm
}

export type RecordAccessInput = {
  phong_ban?: string | null
  /** Người lập / ký / xem xét / phê duyệt / có tên ở bước ký. */
  participantIds?: Array<string | null | undefined>
  /** Người xem có tên trong danh sách được phân phối. */
  distributed?: boolean
}

const sameDept = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.trim().toUpperCase() === b.trim().toUpperCase()

/** Hồ sơ đã điền (phiếu hệ thống, hồ sơ thực hiện lập tay). */
export function canViewDeptRecord(row: RecordAccessInput, v: DocViewer): boolean {
  if (viewerSeesAllRecords(v)) return true
  if (row.distributed) return true
  if ((row.participantIds || []).some((id) => !!id && id === v.userId)) return true
  return sameDept(row.phong_ban, v.deptCode)
}

/** Văn bản nội bộ — khớp RLS van_ban_documents_select. */
export function canViewVanBan(
  row: RecordAccessInput & { che_do_xem?: string | null },
  v: Pick<DocViewer, "userId" | "isAdmin" | "deptCode" | "isTopBoard">,
): boolean {
  if (v.isAdmin || v.isTopBoard) return true
  if (row.distributed) return true
  if ((row.participantIds || []).some((id) => !!id && id === v.userId)) return true
  if (row.che_do_xem === "gioi_han") return false
  return sameDept(row.phong_ban, v.deptCode)
}

/**
 * Được MỞ / TẢI file tài liệu ISO gốc (quy tắc thống nhất 2026-12-15, src/lib/doc-access/rules.ts) — dùng ở máy chủ
 * (`api/iso/documents/[id]/file-url`). Thuần: người gọi tự tính sẵn các cờ.
 * - Admin, người tham gia (cả bộ cha/con), người được phân phối (tài liệu hoặc tài liệu cha): luôn mở được.
 * - Có hiệu lực: cần quyền kho `iso.view_library`.
 * - Hết hiệu lực: cần `iso.view_het_hieu_luc`.
 * - Nháp / đang luân chuyển: chỉ người tham gia.
 */
export function canOpenIsoDocFile(input: {
  trangThai: string | null | undefined
  isAdmin: boolean
  isParticipant: boolean
  isDistributed: boolean
  hasLibrary: boolean
  hasExpired: boolean
}): boolean {
  if (input.isAdmin || input.isParticipant || input.isDistributed) return true
  if (input.trangThai === "co_hieu_luc") return input.hasLibrary
  if (input.trangThai === "het_hieu_luc") return input.hasExpired
  return false
}
