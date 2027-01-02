// Mủ ngoại lệ (NL) — module THUẦN. Luôn bành 35 kg, bọc không nhãn, mọi chủng loại chung 1 lô, chỉ tách theo dây chuyền + hậu tố nguồn.
// Mã lô: số + hậu tố nguồn (trống, m, …) + NLT (Mủ tạp) | NLN (Mủ nước): 01NLT/27, 01mNLN/27.
// CSR5 (thứ phẩm của L, 3L) dự kiến và ghi bành y như ngoại lệ, chỉ khác: mã lô thường (01/27), chỉ ở Mủ nước.

import { NGOAI_LE_CSR } from "@/lib/product-grade"

export const NL_BANH = 35
export const NL_MAX = 36
const TAG = { "Mủ tạp": "NLT", "Mủ nước": "NLN" } as const
export type NlLine = keyof typeof TAG

export const isNgoaiLe = (loaiCsr: string | null | undefined): boolean => String(loaiCsr ?? "").trim().toLowerCase() === NGOAI_LE_CSR.toLowerCase()

export const isCsr5 = (loaiCsr: string | null | undefined): boolean => /^(CSR|SVR)?5$/i.test(String(loaiCsr ?? "").replace(/\s+/g, ""))
/** Lô thứ phẩm: gom bành từ nhiều thùng, không gắn ngăn / hồ, không KT thiết bị */
export const isThuPham = (loaiCsr: string | null | undefined): boolean => isNgoaiLe(loaiCsr) || isCsr5(loaiCsr)

/** Mủ nước có 2 dòng: L (L, 3L, thứ phẩm 5) và CV (CV50, CV60). Chủng loại khác ⇒ chính nó */
export function csrFamily(loaiCsr: string | null | undefined): string {
  const c = String(loaiCsr ?? "").replace(/\s+/g, "").toUpperCase().replace(/^(CSR|SVR)/, "")
  return c === "L" || c === "3L" || c === "5" ? "L" : c === "CV50" || c === "CV60" ? "CV" : c
}
/** Cùng là chính phẩm của 1 dòng: L ↔ 3L, CV50 ↔ CV60 */
export const sameMainGrade = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !isThuPham(a) && !isThuPham(b) && csrFamily(a) === csrFamily(b)
/** Thùng đang ra `main` có thể ra thứ phẩm `csr` không */
export const thuPhamOf = (csr: string, main: string): boolean => isNgoaiLe(csr) || (isCsr5(csr) && csrFamily(main) === "L")

export const nlSuffix = (base: string, line: NlLine): string => base.trim() + TAG[line]
/** "mNLT" ⇒ "m"; "NLN" ⇒ ""; hậu tố thường giữ nguyên */
export const nlBaseSuffix = (suffix: string | null | undefined): string => String(suffix ?? "").trim().replace(/nl[tn]$/i, "")
/** Dây chuyền đọc từ mã lô ("01mNLN/27") hoặc hậu tố; null = không phải lô ngoại lệ */
export function nlLineOf(maLoOrSuffix: string | null | undefined): NlLine | null {
  const m = /nl([tn])(?:\/\d+)?$/i.exec(String(maLoOrSuffix ?? "").trim())
  return m ? (m[1].toLowerCase() === "n" ? "Mủ nước" : "Mủ tạp") : null
}

const KIENS = ["A", "B", "C", "D"] as const
export type NlKien = (typeof KIENS)[number]
/** 1 lô ngoại lệ / CSR5 đã dự kiến; `so` = số bành đã có của từng kiện (đã gửi + đang ở lò) */
export type NlLot = { csr: string; maLo: string; num: number; year: string; suffix: string; boc: string; tham: string; so: Record<NlKien, number> }

export const nlTotal = (x: Pick<NlLot, "so">): number => KIENS.reduce((n, k) => n + x.so[k], 0)
/** Kiện đang nhận bành: kiện đang dở trước, rồi kiện trống kế tiếp. null = lô đã đầy */
export function nlOpenKien(x: Pick<NlLot, "so">): { kien: NlKien; con: number } | null {
  const kien = KIENS.find((k) => x.so[k] > 0 && x.so[k] < NL_MAX) ?? KIENS.find((k) => x.so[k] < NL_MAX)
  return kien ? { kien, con: NL_MAX - x.so[kien] } : null
}
/** Lô cho chọn ở thùng: lô đầy ẩn đi; mỗi dãy chủng loại + hậu tố chỉ hiện các lô đang dở, chưa có thì lô trống đầu tiên. Lô đang dở đứng trên, cũ trước mới sau. */
export function nlPickable<T extends NlLot>(lots: T[]): T[] {
  const open = lots.filter(nlOpenKien).sort((a, b) => a.year.localeCompare(b.year) || a.num - b.num)
  const dayOf = (x: T) => `${x.csr}|${x.suffix}`
  return [...new Set(open.map(dayOf))].flatMap((s) => {
    const row = open.filter((x) => dayOf(x) === s)
    const dang = row.filter((x) => nlTotal(x) > 0)
    return dang.length ? dang : row.slice(0, 1)
  }).sort((a, b) => Number(nlTotal(b) > 0) - Number(nlTotal(a) > 0))
}
