// Phiếu lò sấy Mủ tạp F05 / F13 — phần THUẦN dùng chung trình duyệt + máy chủ. 1 phiếu = 1 ngày SX (05:00 → 05:00 hôm sau), gom mọi ca.
export type DryerSheetForm = "F05" | "F13"

export const DRYER_DOC_CODE: Record<DryerSheetForm, string> = { F05: "NMCB-QT01-F05", F13: "NMCB-QT01-F13" }
export const DRYER_DOC_NAME: Record<DryerSheetForm, string> = {
  F05: "Theo dõi cán sấy CSR 10, 20",
  F13: "Sổ kiểm tra theo dõi thiết bị đo",
}

/** Khoá bản cứng = ngày SX. "2026-12-24_A" là bản lập theo ca trước 2026-12-29: vẫn mở, xác thực được nhưng không còn hiện hành. */
export function parseDryerSheetId(id: string): { ngay: string; oldCa: string | null } | null {
  const m = /^(\d{4}-\d{2}-\d{2})(?:_([A-C]))?$/.exec(id)
  return m ? { ngay: m[1], oldCa: m[2] ?? null } : null
}

/** Ngăn nguồn của 1 kiện trên F05: mã đầy đủ + tình trạng nguyên liệu (T tốt, TB trung bình, D dẻo) */
export type SheetNgan = { ma: string; tt: "T" | "TB" | "D" }

/** `iso_generated_records.day_chuyen` */
export const DRYER_SHEET_LINE = "Mủ tạp"

export const dryerSheetPath = (ngay: string, form: DryerSheetForm) => `/dashboard/product/day/${ngay}?tab=${form}`
