// Logic thuần cho Dự đoán số lô 3 tầng (Số lô · Số kiện · Số bành) cho dây chuyền Mủ nước.
// File THUẦN (không import supabase/server) — dùng chung cho UI, server actions và unit test.

export type KienLetterLower = "a" | "b" | "c" | "d"
export type KienLetterUpper = "A" | "B" | "C" | "D"

export type KienAllocationEntry = {
  ngan_id: string
  batch_id: string
  banh: number
  kg: number
}

export type KienAllocationsMap = Partial<Record<KienLetterLower, KienAllocationEntry[]>>

export const LATEX_PREDICTION_CAP_RATIO = 1.0
export const CUP_LUMP_PREDICTION_CAP_RATIO = 1.1

const r2 = (n: number) => Math.round(n * 100) / 100
const LETTERS_LOWER: KienLetterLower[] = ["a", "b", "c", "d"]

export function isLatexDayChuyen(dayChuyen: string | null | undefined): boolean {
  const s = String(dayChuyen || "").trim().toLowerCase()
  return s.includes("nước") || s.includes("nuoc")
}

/** Hạn mức dự đoán: Mủ nước = 100% QK hồ (1.0), Mủ tạp = 110% (1.1). */
export function predictionCapRatioForLine(dayChuyen: string | null | undefined): number {
  return isLatexDayChuyen(dayChuyen) ? LATEX_PREDICTION_CAP_RATIO : CUP_LUMP_PREDICTION_CAP_RATIO
}

export type ThreeTierBreakdownInput = {
  availableKg: number
  loaiBanh: number
  maxPerKien: number
  kienWeightKg?: number
  requestedLots?: number | null
  requestedKien?: number | null
  requestedBanh?: number | null
}

export type ThreeTierBreakdown = {
  kienWeightKg: number
  lotWeightKg: number
  maxFullLots: number
  fullLots: number
  maxTrailingKien: number
  trailingKien: number
  maxTrailingBanh: number
  trailingBanh: number
  allocatedKg: number
  remainingKg: number
}

/**
 * Chia dung lượng khả dụng (kg) thành 3 tầng: Số lô nguyên (4 kiện) → Số kiện lẻ (0–3) → Số bành lẻ (0–maxPerKien-1).
 * Ví dụ: 7.013 kg, bành 35 kg, 36 bành/kiện ⇒ 1 lô (5.040 kg) · 1 kiện (1.260 kg) · 20 bành (700 kg) = 7.000 kg.
 */
export function computeLatex3TierBreakdown(input: ThreeTierBreakdownInput): ThreeTierBreakdown {
  const avail = Math.max(0, Number(input.availableKg) || 0)
  const banhKg = Math.max(0.01, Number(input.loaiBanh) || 35)
  const maxPerKien = Math.max(1, Math.round(Number(input.maxPerKien) || 36))
  const kienW = input.kienWeightKg && input.kienWeightKg > 0 ? input.kienWeightKg : r2(banhKg * maxPerKien)
  const lotW = r2(kienW * 4)
  const eps = 1e-6

  const maxFullLots = Math.max(0, Math.floor((avail + eps) / lotW))
  const fullLots =
    input.requestedLots == null
      ? maxFullLots
      : Math.min(Math.max(Math.floor(input.requestedLots), 0), maxFullLots)

  const afterLotsKg = Math.max(0, r2(avail - fullLots * lotW))
  const maxTrailingKien = Math.min(3, Math.max(0, Math.floor((afterLotsKg + eps) / kienW)))
  const trailingKien =
    input.requestedKien == null
      ? maxTrailingKien
      : Math.min(Math.max(Math.floor(input.requestedKien), 0), maxTrailingKien)

  const afterKienKg = Math.max(0, r2(afterLotsKg - trailingKien * kienW))
  const maxTrailingBanh = Math.min(maxPerKien - 1, Math.max(0, Math.floor((afterKienKg + eps) / banhKg)))
  const trailingBanh =
    input.requestedBanh == null
      ? maxTrailingBanh
      : Math.min(Math.max(Math.floor(input.requestedBanh), 0), maxTrailingBanh)

  const allocatedKg = r2(fullLots * lotW + trailingKien * kienW + trailingBanh * banhKg)
  const remainingKg = Math.max(0, r2(avail - allocatedKg))

  return {
    kienWeightKg: kienW,
    lotWeightKg: lotW,
    maxFullLots,
    fullLots,
    maxTrailingKien,
    trailingKien,
    maxTrailingBanh,
    trailingBanh,
    allocatedKg,
    remainingKg,
  }
}

export type CarryOpenSlot = {
  letter: KienLetterUpper
  remainingBanh: number
  allocatedBanh: number
  isPartial: boolean
}

/** Danh sách kiện còn trống (hoặc mới gán 1 phần bành) trên 1 lô dự đoán. */
export function computeCarryOpenSlots(
  lot: {
    kien_a_ngan_id: string | null
    kien_b_ngan_id: string | null
    kien_c_ngan_id: string | null
    kien_d_ngan_id: string | null
    unassignable_kien?: string[] | null
    kien_allocations?: KienAllocationsMap | null
    max_per_kien?: number | null
  },
  fallbackMaxPerKien = 36,
): CarryOpenSlot[] {
  const maxPerKien = Math.max(1, Number(lot.max_per_kien || fallbackMaxPerKien || 36))
  const unassign = new Set((lot.unassignable_kien || []).map((x) => x.toLowerCase()))
  const allocs = lot.kien_allocations || {}
  const slots: CarryOpenSlot[] = []

  for (const l of LETTERS_LOWER) {
    if (unassign.has(l)) continue
    const list = Array.isArray(allocs[l]) ? allocs[l]! : []
    const nganId = (lot as Record<string, unknown>)[`kien_${l}_ngan_id`] as string | null
    let allocatedBanh = 0
    if (list.length > 0) {
      allocatedBanh = list.reduce((s, e) => s + Math.max(0, Number(e.banh || 0)), 0)
    } else if (nganId) {
      allocatedBanh = maxPerKien
    }
    const remainingBanh = Math.max(0, maxPerKien - allocatedBanh)
    if (remainingBanh > 0) {
      slots.push({
        letter: l.toUpperCase() as KienLetterUpper,
        remainingBanh,
        allocatedBanh,
        isPartial: allocatedBanh > 0 && remainingBanh < maxPerKien,
      })
    }
  }
  return slots
}

/** Chuỗi mô tả kiện còn trống trên banner nối tiếp, vd "B (16 bành), C, D" hoặc "C, D". */
export function formatCarryOpenSlotsLabel(slots: CarryOpenSlot[]): string {
  return slots
    .map((s) => (s.isPartial ? `${s.letter} (${s.remainingBanh} bành)` : s.letter))
    .join(", ")
}

/** Tổng khối lượng (kg) cần để nối tiếp hết các kiện/bành còn trống của lô dở dang. */
export function computeCarryContinuationKg(
  slots: CarryOpenSlot[],
  loaiBanh: number,
  maxPerKien: number,
  kienWeightKg: number,
): number {
  let total = 0
  for (const s of slots) {
    if (!s.isPartial && s.remainingBanh >= maxPerKien) {
      total += kienWeightKg
    } else {
      total += r2(s.remainingBanh * loaiBanh)
    }
  }
  return r2(total)
}

/** Tính kg dự kiến mà 1 dòng lot_prediction_lots chiếm trên từng ngăn (hỗ trợ cả kiện nguyên lẫn kiện chia bành). */
export function accumulatePredictionRowKgByNgan(
  row: {
    kien_a_ngan_id: string | null
    kien_b_ngan_id: string | null
    kien_c_ngan_id: string | null
    kien_d_ngan_id: string | null
    kien_weight_kg: number
    kien_allocations?: KienAllocationsMap | null
  },
  targetMap: Record<string, number>,
): void {
  const fullW = Number(row.kien_weight_kg || 0)
  const allocs = row.kien_allocations || {}
  for (const l of LETTERS_LOWER) {
    const list = Array.isArray(allocs[l]) ? allocs[l]! : []
    if (list.length > 0) {
      for (const e of list) {
        if (e.ngan_id && Number(e.kg || 0) > 0) {
          targetMap[e.ngan_id] = r2((targetMap[e.ngan_id] || 0) + Number(e.kg))
        }
      }
    } else {
      const nganId = (row as Record<string, unknown>)[`kien_${l}_ngan_id`] as string | null
      if (nganId) {
        targetMap[nganId] = r2((targetMap[nganId] || 0) + fullW)
      }
    }
  }
}

/** Format tóm tắt 3 tầng gọn gàng, vd "1 lô · 1 kiện · 20 bành". */
export function format3TierSummary(fullLots: number, trailingKien: number, trailingBanh: number): string {
  const parts: string[] = []
  if (fullLots > 0) parts.push(`${fullLots} lô`)
  if (trailingKien > 0) parts.push(`${trailingKien} kiện`)
  if (trailingBanh > 0) parts.push(`${trailingBanh} bành`)
  return parts.length > 0 ? parts.join(" · ") : "0 lô"
}
