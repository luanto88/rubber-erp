// Kiểu dữ liệu & hằng số dùng chung cho phân phối Văn bản nội bộ (chuẩn eOffice / Nghị định 30/2020/NĐ-CP).

export const VAN_BAN_DIST_ROLES = ["xu_ly_chinh", "phoi_hop", "xem_de_biet"] as const
export type VanBanDistRole = (typeof VAN_BAN_DIST_ROLES)[number]

export const VAN_BAN_DIST_ROLE_LABEL: Record<VanBanDistRole, string> = {
  xu_ly_chinh: "Xử lý chính",
  phoi_hop: "Phối hợp thực hiện",
  xem_de_biet: "Xem để biết",
}

export const VAN_BAN_DIST_ROLE_DESC: Record<VanBanDistRole, string> = {
  xu_ly_chinh: "Đầu mối chịu trách nhiệm chính triển khai, thực hiện nội dung văn bản",
  phoi_hop: "Tham gia hỗ trợ, phối hợp thực hiện cùng đầu mối xử lý chính",
  xem_de_biet: "Nhận để nắm thông tin, theo dõi, lưu hành nội bộ",
}

export const VAN_BAN_DIST_ROLE_BADGE: Record<VanBanDistRole, string> = {
  xu_ly_chinh: "bg-rose-50 text-rose-700 border border-rose-200",
  phoi_hop: "bg-sky-50 text-sky-700 border border-sky-200",
  xem_de_biet: "bg-slate-100 text-slate-600 border border-slate-200",
}

export function normalizeDistRole(value: unknown): VanBanDistRole {
  if (value === "xu_ly_chinh" || value === "phoi_hop" || value === "xem_de_biet") {
    return value
  }
  return "xem_de_biet"
}

export type DistDepartmentItem = {
  id: string
  code: string
  name: string
}

export type DistUserOption = {
  id: string
  full_name: string
  username: string
  department: string
  department_code: string
  role: string
  /** docId -> vai_tro hiện tại nếu người này đã nhận phân phối văn bản đó */
  alreadyReceivedRoles: Record<string, VanBanDistRole>
  alreadyReceived: string[]
}

export type DistRecipientDetail = {
  id: string
  batch_id: string
  van_ban_document_id: string
  recipient_user_id: string
  full_name: string
  username: string
  department: string
  department_code: string
  vai_tro: VanBanDistRole
  han_xu_ly: string | null
  first_viewed_at: string | null
  first_downloaded_at: string | null
  last_reminded_at: string | null
  remind_count: number
  created_at: string
  distributed_by: string | null
  distributed_by_name: string
  batch_ghi_chu: string | null
}

export type DistDocGroup = {
  docId: string
  ma_van_ban: string | null
  ten_van_ban: string
  loai_van_ban: string | null
  phong_ban: string | null
  ngay_phe_duyet: string | null
  trang_thai: string
  che_do_xem: string
  latest_distributed_at: string
  /** true nếu người đang xem có quyền thao tác Phân phối thêm / Nhắc nhở / Thu hồi trên văn bản này (admin, documents.distribute, hoặc chính người phê duyệt). */
  canManage?: boolean
  /** true nếu chính người đang xem nằm trong danh sách người nhận của văn bản này. */
  isMyReceipt?: boolean
  recipients: DistRecipientDetail[]
}
