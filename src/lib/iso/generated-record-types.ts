// GĐ5 (2026-12-07) — "Phiếu hệ thống" trong Thực hiện hồ sơ ISO: phần THUẦN (dùng được cả trình duyệt lẫn máy chủ).
// Máy chủ: src/lib/iso/generated-records.ts. Migration 20261248_iso_generated_records.sql.

import { SYSTEM_REPORTS } from "@/lib/system-report-sign/registry"
import { F01_DOC_CODE } from "@/lib/attendance/f01-model"
import { F04_DOC_CODE, F04_TITLE } from "@/lib/latex/f04-model"
import { F14_DOC_CODE, F14_TITLE } from "@/lib/latex/f14-model"
import { DRYER_DOC_CODE, DRYER_DOC_NAME, dryerFormOfRecord, dryerSheetPath } from "@/lib/dryer/sheet-doc"

export type GeneratedRecordLoai = "F09" | "F11" | "F12" | "F01" | "F02" | "F04" | "F14" | "F05" | "F06" | "F07" | "F13"
export type GeneratedRecordModun = "product" | "attendance" | "storage"
export type GeneratedRecordStatus = "chua_gui_ky" | "cho_ky" | "tra_ve" | "da_phe_duyet" | "het_hieu_luc"

export type GeneratedRecordRow = {
  id: string
  factory_id: string
  ma_tai_lieu: string
  iso_document_id: string | null
  phong_ban: string | null
  tieu_de: string
  modun: GeneratedRecordModun
  loai: GeneratedRecordLoai
  ngay: string
  day_chuyen: string | null
  nguon_table: string
  nguon_id: string
  storage_bucket: string
  storage_path: string
  file_name: string | null
  sha256: string | null
  verify_token: string | null
  yeu_cau_ky_id: string | null
  trang_thai: GeneratedRecordStatus
  nguoi_lap_id: string | null
  nguoi_ky_ids: string[]
  nguoi_phe_duyet_ten: string | null
  phe_duyet_luc: string | null
  created_at: string
  updated_at: string
}

/** Dòng API danh sách / chi tiết trả về (đã gắn tên + cờ). */
export type GeneratedRecordView = GeneratedRecordRow & {
  nguoi_lap_ten: string | null
  /** Biểu mẫu trong kho ISO chưa có / hết hiệu lực. */
  mau_thieu: boolean
  /** Người xem đang tới lượt ký (F11 / F12). */
  toi_luot_ky: boolean
}

export const GENERATED_RECORD_TABLE = "iso_generated_records"

/** Mã F09 in trên phiếu (shift-report-pdf.ts dùng lại để không ghi 2 nơi). */
export const F09_DOC_CODE = "NMCB-QT01-F09"
export const F09_TITLE = "Phiếu báo thành phẩm"

/** Mã tài liệu (không kèm lần ban hành) của từng loại phiếu hệ thống. */
export function generatedDocCode(loai: GeneratedRecordLoai): string {
  if (loai === "F09") return F09_DOC_CODE
  if (loai === "F04") return F04_DOC_CODE
  if (loai === "F14") return F14_DOC_CODE
  if (loai === "F05" || loai === "F06" || loai === "F07" || loai === "F13") return DRYER_DOC_CODE[loai]
  if (loai === "F11") return SYSTEM_REPORTS.product_f11.maTaiLieu
  if (loai === "F12") return SYSTEM_REPORTS.product_f12.maTaiLieu
  return F01_DOC_CODE[loai].split(" ")[0]
}

export function generatedDocName(loai: GeneratedRecordLoai): string {
  if (loai === "F09") return F09_TITLE
  if (loai === "F04") return F04_TITLE
  if (loai === "F14") return F14_TITLE
  if (loai === "F05" || loai === "F06" || loai === "F07" || loai === "F13") return DRYER_DOC_NAME[loai]
  if (loai === "F11") return SYSTEM_REPORTS.product_f11.tenPhieu
  if (loai === "F12") return SYSTEM_REPORTS.product_f12.tenPhieu
  return loai === "F01" ? "Thống kê sản xuất Mủ tạp (TKSXMT)" : "Thống kê sản xuất Mủ nước (TKSXMN)"
}

/** Loại phiếu có nhiều bản trong 1 ngày ⇒ tên phải kèm dây chuyền / ca. */
const LINE_IN_NAME: GeneratedRecordLoai[] = ["F01", "F02", "F05", "F06", "F07", "F13"]

/** Phòng ban = tiền tố mã tài liệu (NMCB-QT01-F11 ⇒ NMCB). */
export function phongBanOfCode(ma: string): string | null {
  const p = (ma || "").split("-")[0]?.trim()
  return p || null
}

export function formatIsoDayVN(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "")
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso
}

export function generatedDefaultTitle(loai: GeneratedRecordLoai, ngay: string, dayChuyen?: string | null): string {
  if (loai === "F14") {
    return dayChuyen ? `${generatedDocName(loai)} (${dayChuyen})` : `${generatedDocName(loai)} ngày ${formatIsoDayVN(ngay)}`
  }
  const dc = dayChuyen && LINE_IN_NAME.includes(loai) ? ` · ${dayChuyen}` : ""
  return `${generatedDocName(loai)} ngày ${formatIsoDayVN(ngay)}${dc}`
}

export const GENERATED_STATUS_LABEL: Record<GeneratedRecordStatus, string> = {
  chua_gui_ky: "Chưa gửi ký",
  cho_ky: "Đang ký",
  tra_ve: "Bị trả về",
  da_phe_duyet: "Đã phê duyệt",
  het_hieu_luc: "Hết hiệu lực",
}

export const GENERATED_STATUS_TONE: Record<GeneratedRecordStatus, "draft" | "pending" | "returned" | "valid" | "danger"> = {
  chua_gui_ky: "draft",
  cho_ky: "pending",
  tra_ve: "returned",
  da_phe_duyet: "valid",
  het_hieu_luc: "danger",
}

export const GENERATED_SOURCE_LABEL: Record<GeneratedRecordModun, string> = {
  product: "Từ Thành phẩm",
  attendance: "Từ Chấm công",
  storage: "Từ Kho nguyên liệu",
}

/** Trang nguồn trong app (xem / ký / sửa ở module gốc). */
export function generatedSourceHref(r: Pick<GeneratedRecordRow, "modun" | "loai" | "ngay" | "nguon_id" | "day_chuyen">, sheetId?: string | null): string {
  if (r.modun === "storage") {
    if (r.loai === "F14") return "/dashboard/storage?line=mu_nuoc&tab=chemicals&subtab=f14"
    return `/dashboard/storage/f04/${r.ngay}`
  }
  if (r.modun === "product") {
    const form = dryerFormOfRecord(r.loai, r.day_chuyen)
    if (form) return dryerSheetPath(r.ngay, form)
    const tab = r.loai === "F09" ? "" : `?tab=${r.loai}`
    return `/dashboard/product/day/${r.ngay}${tab}`
  }
  return sheetId ? `/dashboard/attendance/sheet/${sheetId}` : "/dashboard/attendance?tab=sheets"
}

export function generatedFileBaseName(r: Pick<GeneratedRecordRow, "ma_tai_lieu" | "ngay" | "day_chuyen" | "loai">): string {
  if (r.loai === "F14" && r.day_chuyen) {
    return `${r.ma_tai_lieu} ${r.day_chuyen.replace(/\//g, "-").replace(/\s*[–-]\s*/g, " den ")}`
  }
  const dc = r.day_chuyen && LINE_IN_NAME.includes(r.loai) ? ` ${r.day_chuyen.replace(" · ", " ")}` : ""
  return `${r.ma_tai_lieu} ngày ${formatIsoDayVN(r.ngay).replace(/\//g, "-")}${dc}`
}
