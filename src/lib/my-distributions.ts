// Kiểu dùng chung cho "Được phân phối cho tôi" (ISO + Văn bản nội bộ) — 2026-12-15.
import type { VanBanDistRole } from "./documents-distribution"

export type MyDistItemType = "iso_document" | "iso_form" | "iso_system" | "van_ban"

export const MY_DIST_TYPE_LABEL: Record<MyDistItemType, string> = {
  iso_document: "Tài liệu ISO",
  iso_form: "Hồ sơ thực hiện",
  iso_system: "Phiếu hệ thống",
  van_ban: "Văn bản nội bộ",
}

export type MyDistItem = {
  /** Khoá dòng phân phối (recipient id). */
  id: string
  itemType: MyDistItemType
  itemId: string
  ma: string | null
  ten: string
  phong_ban: string | null
  trang_thai: string | null
  link: string
  distributed_by_name: string
  distributed_at: string
  ghi_chu: string | null
  vai_tro: VanBanDistRole
  han_xu_ly: string | null
  first_viewed_at: string | null
  first_downloaded_at: string | null
}
