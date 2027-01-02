// Mủ ngoại lệ (NL) — module THUẦN. Luôn bành 35 kg, bọc không nhãn, mọi chủng loại chung 1 lô, chỉ tách theo dây chuyền + hậu tố nguồn.
// Mã lô: số + hậu tố nguồn (trống, m, …) + NLT (Mủ tạp) | NLN (Mủ nước): 01NLT/27, 01mNLN/27.

import { NGOAI_LE_CSR } from "@/lib/product-grade"

export const NL_BANH = 35
export const NL_MAX = 36
const TAG = { "Mủ tạp": "NLT", "Mủ nước": "NLN" } as const
export type NlLine = keyof typeof TAG

export const isNgoaiLe = (loaiCsr: string | null | undefined): boolean => String(loaiCsr ?? "").trim().toLowerCase() === NGOAI_LE_CSR.toLowerCase()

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
/** 1 lô ngoại lệ đã dự kiến; `so` = số bành đã có của từng kiện (đã gửi + đang ở lò) */
export type NlLot = { maLo: string; num: number; year: string; suffix: string; boc: string; tham: string; so: Record<NlKien, number> }

export const nlTotal = (x: Pick<NlLot, "so">): number => KIENS.reduce((n, k) => n + x.so[k], 0)
/** Kiện đang nhận bành: kiện đang dở trước, rồi kiện trống kế tiếp. null = lô đã đầy */
export function nlOpenKien(x: Pick<NlLot, "so">): { kien: NlKien; con: number } | null {
  const kien = KIENS.find((k) => x.so[k] > 0 && x.so[k] < NL_MAX) ?? KIENS.find((k) => x.so[k] < NL_MAX)
  return kien ? { kien, con: NL_MAX - x.so[kien] } : null
}
/** Lô cho chọn ở thùng: lô đầy ẩn đi; mỗi dãy hậu tố chỉ hiện các lô đang dở, chưa có thì lô trống đầu tiên. Lô đang dở đứng trên, cũ trước mới sau. */
export function nlPickable<T extends NlLot>(lots: T[]): T[] {
  const open = lots.filter(nlOpenKien).sort((a, b) => a.year.localeCompare(b.year) || a.num - b.num)
  return [...new Set(open.map((x) => x.suffix))].flatMap((s) => {
    const row = open.filter((x) => x.suffix === s)
    const dang = row.filter((x) => nlTotal(x) > 0)
    return dang.length ? dang : row.slice(0, 1)
  }).sort((a, b) => Number(nlTotal(b) > 0) - Number(nlTotal(a) > 0))
}
