// Kiểu dữ liệu & hằng số dùng chung cho phân phối ISO (Tài liệu ISO, Hồ sơ thực hiện, Phiếu hệ thống)
// Tái sử dụng cùng bộ vai trò eOffice của Văn bản nội bộ để 2 module đồng nhất hoàn toàn.

export {
  VAN_BAN_DIST_ROLES as ISO_DIST_ROLES,
  VAN_BAN_DIST_ROLE_LABEL as ISO_DIST_ROLE_LABEL,
  VAN_BAN_DIST_ROLE_DESC as ISO_DIST_ROLE_DESC,
  VAN_BAN_DIST_ROLE_BADGE as ISO_DIST_ROLE_BADGE,
  normalizeDistRole,
  type VanBanDistRole as IsoDistRole,
  type DistDepartmentItem as IsoDistDepartmentItem,
  type DistUserOption as IsoDistUserOption,
} from "./documents-distribution"

import type { VanBanDistRole } from "./documents-distribution"

export type IsoDistItemType = "document" | "form" | "system"

export type IsoDistRecipientDetail = {
  id: string
  batch_id: string
  item_id: string
  item_type: IsoDistItemType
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

export type IsoDistGroup = {
  itemId: string
  itemType: IsoDistItemType
  ma_tai_lieu: string | null
  ten_tai_lieu: string
  loai_tai_lieu: string | null
  phong_ban: string | null
  trang_thai: string
  ngay_hieu_luc: string | null
  latest_distributed_at: string
  /** true nếu người đang xem có quyền thao tác phân phối / nhắc nhở / thu hồi trên mục này */
  canManage: boolean
  /** true nếu chính người đang xem nằm trong danh sách người nhận của mục này */
  isMyReceipt: boolean
  /** Bản mới thay thế (nếu tài liệu ISO này đã hết hiệu lực) */
  new_doc_id?: string | null
  new_doc_ma?: string | null
  /** Nguồn phiếu hệ thống nếu itemType === 'system' */
  system_modun?: string | null
  recipients: IsoDistRecipientDetail[]
}
