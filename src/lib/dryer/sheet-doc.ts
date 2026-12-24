// Phiếu lò sấy Mủ tạp F05 / F13 — phần THUẦN dùng chung trình duyệt + máy chủ. 1 phiếu = 1 (ngày SX, ca).
export type DryerSheetForm = "F05" | "F13"

export const DRYER_DOC_CODE: Record<DryerSheetForm, string> = { F05: "NMCB-QT01-F05", F13: "NMCB-QT01-F13" }
export const DRYER_DOC_NAME: Record<DryerSheetForm, string> = {
  F05: "Theo dõi cán sấy CSR 10, 20",
  F13: "Sổ kiểm tra theo dõi thiết bị đo",
}

/** Khoá bản cứng: "2026-12-24_A" */
export const dryerSheetId = (ngay: string, ca: string) => `${ngay}_${ca}`
export function parseDryerSheetId(id: string): { ngay: string; ca: string } | null {
  const m = /^(\d{4}-\d{2}-\d{2})_([A-C])$/.exec(id)
  return m ? { ngay: m[1], ca: m[2] } : null
}

/** `iso_generated_records.day_chuyen` — có ca để phiếu ca B không làm phiếu ca A hết hiệu lực. */
export const dryerSheetLine = (ca: string) => `Mủ tạp · Ca ${ca}`
export const caOfDryerSheetLine = (line: string | null | undefined) => /Ca ([A-C])$/.exec(line ?? "")?.[1] ?? null

export const dryerSheetPath = (ngay: string, form: DryerSheetForm, ca: string | null) =>
  `/dashboard/product/day/${ngay}?tab=${form}${ca ? `&ca=${ca}` : ""}`
