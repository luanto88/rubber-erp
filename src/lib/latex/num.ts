// Số nhập tay trên form hồ: chấp nhận "34,5" / "34.5" / "1.234,5". Thuần, dùng chung client + script.

/** Chuỗi người gõ → số; rỗng / sai ⇒ null. */
export function parseDecimal(v: string | number | null | undefined): number | null {
  if (v == null) return null
  if (typeof v === "number") return Number.isFinite(v) ? v : null
  let s = v.trim().replace(/\s/g, "")
  if (!s) return null
  if (s.includes(",") && s.includes(".")) s = s.replace(/\./g, "").replace(",", ".")
  else if (s.includes(",")) s = s.replace(",", ".")
  if (!/^-?\d*\.?\d*$/.test(s) || s === "." || s === "-") return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

export const round2 = (n: number) => Math.round(n * 100) / 100

/** Số → chuỗi hiển thị trong ô nhập (dấu phẩy thập phân, tối đa `digits` số lẻ). */
export function toInputText(n: number | null | undefined, digits = 2): string {
  if (n == null || !Number.isFinite(n)) return ""
  const f = Math.pow(10, digits)
  return String(Math.round(n * f) / f).replace(".", ",")
}

/** Số → chuỗi hiển thị trong ô nhập cố định đúng `digits` số lẻ (không bỏ số 0 cuối): 28 → "28,00", 3.1 → "3,10". */
export function toFixedInputText(n: number | null | undefined, digits = 2): string {
  if (n == null || !Number.isFinite(n)) return ""
  return n.toFixed(digits).replace(".", ",")
}

/** Hiển thị cố định 2 số lẻ kiểu VN: 34,50. */
export function fmt2(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—"
  return n.toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** Số giờ kiểu "15,0 giờ". */
export function fmtHours(h: number | null | undefined): string {
  if (h == null || !Number.isFinite(h)) return "—"
  return `${h.toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} giờ`
}
