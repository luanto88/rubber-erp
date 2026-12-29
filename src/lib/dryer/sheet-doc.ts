// Phiếu lò sấy — phần THUẦN dùng chung trình duyệt + máy chủ. 1 phiếu = 1 dây chuyền + 1 ngày SX (05:00 → 05:00 hôm sau), gom mọi ca.
import type { DryerLine } from "./config"

/** Mỗi lò 3 phiếu. Đuôi `MN` = phiếu của lò Mủ nước dùng chung biểu mẫu với Mủ tạp (2 phiếu riêng) */
export type DryerSheetForm = "F05" | "F06" | "F07" | "F07MN" | "F13" | "F13MN"
export type DryerSheetKind = "dryer_f05" | "dryer_f06" | "dryer_f07" | "dryer_f07_mn" | "dryer_f13" | "dryer_f13_mn"
type DryerSheetLoai = "F05" | "F06" | "F07" | "F13"

const F13_NAME = "Sổ kiểm tra theo dõi thiết bị đo"
export const DRYER_DOC_CODE: Record<DryerSheetLoai, string> = { F05: "NMCB-QT01-F05", F06: "NMCB-QT01-F06", F07: "NMCB-QT01-F07", F13: "NMCB-QT01-F13" }
export const DRYER_DOC_NAME: Record<DryerSheetLoai, string> = { F05: "Theo dõi cán sấy CSR 10, 20", F06: "Theo dõi cán sấy CSR L, 3L, 5, CV50, 60", F07: "Sổ theo dõi cân ép bao gói", F13: F13_NAME }

/** `loai` = loại phiếu hệ thống ISO, `kind` = loại bản cứng, `tab` = nhãn ở trang ngày Thành phẩm */
export const DRYER_SHEETS: Record<DryerSheetForm, { line: DryerLine; loai: DryerSheetLoai; kind: DryerSheetKind; tab: string }> = {
  F05: { line: "Mủ tạp", loai: "F05", kind: "dryer_f05", tab: "F05 Cán sấy" },
  F07: { line: "Mủ tạp", loai: "F07", kind: "dryer_f07", tab: "F07 Cân ép" },
  F13: { line: "Mủ tạp", loai: "F13", kind: "dryer_f13", tab: "F13 Thiết bị đo" },
  F06: { line: "Mủ nước", loai: "F06", kind: "dryer_f06", tab: "F06 Cán sấy" },
  F07MN: { line: "Mủ nước", loai: "F07", kind: "dryer_f07_mn", tab: "F07 Cân ép" },
  F13MN: { line: "Mủ nước", loai: "F13", kind: "dryer_f13_mn", tab: "F13 Thiết bị đo" },
}
export const DRYER_SHEET_FORMS = Object.keys(DRYER_SHEETS) as DryerSheetForm[]
export const isDryerSheetForm = (v: unknown): v is DryerSheetForm => typeof v === "string" && v in DRYER_SHEETS
export const dryerFormOfKind = (kind: string): DryerSheetForm | null => DRYER_SHEET_FORMS.find((f) => DRYER_SHEETS[f].kind === kind) ?? null
/** Phiếu của lò Mủ nước dùng chung biểu mẫu với Mủ tạp ⇒ tên phải ghi thêm dây chuyền */
export const isLatexTwin = (form: DryerSheetForm): boolean => form.endsWith("MN")
/** Phiếu hệ thống ISO ⇒ phiếu lò. F13 lập trước khi có lò Mủ nước là của Mủ tạp */
export const dryerFormOfRecord = (loai: string, dayChuyen: string | null): DryerSheetForm | null =>
  (loai === "F13" || loai === "F07") && dayChuyen === "Mủ nước" ? `${loai}MN` : isDryerSheetForm(loai) ? loai : null

/** Khoá bản cứng = ngày SX. "2026-12-24_A" là bản lập theo ca trước 2026-12-29: vẫn mở, xác thực được nhưng không còn hiện hành. */
export function parseDryerSheetId(id: string): { ngay: string; oldCa: string | null } | null {
  const m = /^(\d{4}-\d{2}-\d{2})(?:_([A-C]))?$/.exec(id)
  return m ? { ngay: m[1], oldCa: m[2] ?? null } : null
}

/** Ngăn nguồn của 1 kiện trên F05: mã đầy đủ + tình trạng nguyên liệu (T tốt, TB trung bình, D dẻo) */
export type SheetNgan = { ma: string; tt: "T" | "TB" | "D" }

export const dryerSheetPath = (ngay: string, form: DryerSheetForm) => `/dashboard/product/day/${ngay}?tab=${form}`
