// Logic thuần cho Dự đoán số lô 3 tầng (Số lô · Số kiện · Số bành) cho dây chuyền Mủ nước.
// File THUẦN (không import supabase/server) — dùng chung cho UI, server actions và unit test.

import { banhToKg, effectiveBaleKg } from "@/lib/product-grade"

export type KienLetterLower = "a" | "b" | "c" | "d"
export type KienLetterUpper = "A" | "B" | "C" | "D"

export type KienAllocationEntry = {
  ngan_id: string
  batch_id: string
  banh: number
  kg: number
}

export type KienAllocationsMap = Partial<Record<KienLetterLower, KienAllocationEntry[]>>

/** 2026-12-13 — hồ Mủ nước: dự đoán + quét tối đa 105% quy khô ước tính (QK chỉ là ước tính). Khớp SQL 20261270. */
export const LATEX_TANK_CAP_RATIO = 1.05
export const LATEX_PREDICTION_CAP_RATIO = LATEX_TANK_CAP_RATIO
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
  const rawLoaiBanh = Number(input.loaiBanh) || 35
  const banhKg = Math.max(0.01, effectiveBaleKg(rawLoaiBanh))
  const maxPerKien = Math.max(1, Math.round(Number(input.maxPerKien) || 36))
  const kienW = input.kienWeightKg && input.kienWeightKg > 0 ? input.kienWeightKg : banhToKg(maxPerKien, rawLoaiBanh)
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

  const allocatedKg = r2(fullLots * lotW + trailingKien * kienW + banhToKg(trailingBanh, rawLoaiBanh))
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
      total += banhToKg(s.remainingBanh, loaiBanh)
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

export type LatexTankBalance = {
  tongKhoKg: number
  committedKg: number
  pendingDraftKg: number
  /** Số kiện dự đoán còn lại của hồ chưa có bành nào (committed + draft = 0). */
  remainingPredictedKiens?: number
}

export type LatexTankScanConstraintInput = {
  dayChuyen: string | null | undefined
  loaiBanh: number
  maxPerKien: number
  kienRemainingBanh: number
  tankId: string | null
  tankBalance: LatexTankBalance | null
  kienAllocations?: KienAllocationEntry[] | null
  claimedBanhOnTankForKien: number
  /** Map ngan_id -> số bành đã quét + nháp trên đúng kiện này (để biết hồ kế tiếp trong allocations còn bao nhiêu). */
  claimedBanhByNganOnKien?: Record<string, number>
}

export type LatexTankScanConstraint = {
  isLatex: boolean
  tankRemainingKg: number | null
  tankRemainingBanh: number | null
  allocBanhForTank: number | null
  allocRemainingBanhForTank: number | null
  maxBanhForTank: number
  exceedsTankIfFull: boolean
  isLastOrPartialKien: boolean
  canShowSplitTank: boolean
  suggestedSecondTankId: string | null
  suggestedSecondTankBanh: number | null
}

/**
 * Chọn hồ đang hoạt động khi quét 1 kiện Mủ nước có `kien_allocations` (kiện chia bành):
 * - Nếu hồ đầu đã dùng hết phân bổ dự kiến (hoặc hết QK hồ) thì tự chuyển sang hồ tiếp theo trong `kien_allocations`.
 * - Nếu tất cả hồ trong `kien_allocations` đã dùng hết phân bổ nhưng kiện vẫn còn thiếu bành (`kienRemainingBanh > 0`)
 *   ⇒ trả `tankId = null, needsManualNextTank = true` để màn quét cho chọn Hồ tiếp theo đang sản xuất.
 */
export function pickActiveTankForKienScan(params: {
  fallbackNganId: string | null
  kienAllocations?: KienAllocationEntry[] | null
  claimedBanhByNganOnKien: Record<string, number>
  tankBalances: Record<string, LatexTankBalance>
  loaiBanh: number
  kienRemainingBanh: number
}): { tankId: string | null; needsManualNextTank: boolean } {
  const allocs = Array.isArray(params.kienAllocations) ? params.kienAllocations : []
  const banhKg = Math.max(0.01, effectiveBaleKg(Number(params.loaiBanh) || 35))
  if (allocs.length === 0) {
    return { tankId: params.fallbackNganId, needsManualNextTank: false }
  }
  // Gom phân bổ theo ngan_id theo thứ tự xuất hiện
  const grouped: Array<{ nganId: string; banh: number }> = []
  for (const e of allocs) {
    if (!e.ngan_id || Number(e.banh || 0) <= 0) continue
    const existing = grouped.find((g) => g.nganId === e.ngan_id)
    if (existing) existing.banh += Number(e.banh)
    else grouped.push({ nganId: e.ngan_id, banh: Number(e.banh) })
  }
  if (grouped.length === 0) {
    return { tankId: params.fallbackNganId, needsManualNextTank: false }
  }

  for (const g of grouped) {
    const claimed = Math.max(0, Number(params.claimedBanhByNganOnKien[g.nganId] || 0))
    const allocRem = Math.max(0, g.banh - claimed)
    if (allocRem <= 0) continue
    const bal = params.tankBalances[g.nganId]
    if (bal) {
      const remKg = Math.max(0, r2(bal.tongKhoKg * LATEX_TANK_CAP_RATIO - bal.committedKg - bal.pendingDraftKg))
      const remBanh = Math.floor((remKg + 1e-6) / banhKg)
      if (remBanh <= 0) continue
    }
    return { tankId: g.nganId, needsManualNextTank: false }
  }

  // Mọi hồ trong phân bổ đã chạm trần dự kiến nhưng kiện vẫn thiếu bành ⇒ cần chọn hồ tiếp theo
  if (params.kienRemainingBanh > 0) {
    return { tankId: null, needsManualNextTank: true }
  }
  return { tankId: grouped[grouped.length - 1].nganId, needsManualNextTank: false }
}

/**
 * Tính trần số bành hợp lệ và điều kiện bật nút "Tách hồ" cho 1 kiện Mủ nước tại màn quét:
 * - Trần 100% quy khô hồ: `tankRemainingBanh = floor((tongKho - committedKg - pendingDraftKg) / loaiBanh)`.
 * - Nếu kiện có phân bổ bành lẻ trong `kien_allocations` cho hồ đang quét: khóa tiếp theo `allocRemainingBanhForTank`.
 * - Nút "Tách hồ" CHỈ hiện khi đang quét đến kiện cuối / kiện chia bành của hồ HOẶC gán trọn kiện sẽ vượt QK hồ.
 */
export function computeLatexTankScanConstraint(input: LatexTankScanConstraintInput): LatexTankScanConstraint {
  const isLatex = isLatexDayChuyen(input.dayChuyen)
  const kienRem = Math.max(0, Math.floor(Number(input.kienRemainingBanh) || 0))
  const maxPerKien = Math.max(1, Math.floor(Number(input.maxPerKien) || 36))
  const banhKg = Math.max(0.01, effectiveBaleKg(Number(input.loaiBanh) || 35))

  if (!isLatex) {
    return {
      isLatex: false,
      tankRemainingKg: null,
      tankRemainingBanh: null,
      allocBanhForTank: null,
      allocRemainingBanhForTank: null,
      maxBanhForTank: kienRem,
      exceedsTankIfFull: false,
      isLastOrPartialKien: false,
      canShowSplitTank: false,
      suggestedSecondTankId: null,
      suggestedSecondTankBanh: null,
    }
  }

  const tankRemainingKg = input.tankBalance
    ? Math.max(0, r2(input.tankBalance.tongKhoKg * LATEX_TANK_CAP_RATIO - input.tankBalance.committedKg - input.tankBalance.pendingDraftKg))
    : null
  const tankRemainingBanh =
    tankRemainingKg !== null ? Math.max(0, Math.floor((tankRemainingKg + 1e-6) / banhKg)) : null

  const allocs = Array.isArray(input.kienAllocations) ? input.kienAllocations : []
  let allocBanhForTank: number | null = null
  if (input.tankId && allocs.length > 0) {
    const sum = allocs
      .filter((e) => e.ngan_id === input.tankId)
      .reduce((s, e) => s + Math.max(0, Math.floor(Number(e.banh || 0))), 0)
    if (sum > 0) allocBanhForTank = sum
  }
  const allocRemainingBanhForTank =
    allocBanhForTank !== null
      ? Math.max(0, allocBanhForTank - Math.max(0, Math.floor(Number(input.claimedBanhOnTankForKien) || 0)))
      : null

  let maxBanhForTank = kienRem
  if (tankRemainingBanh !== null) maxBanhForTank = Math.min(maxBanhForTank, tankRemainingBanh)
  if (allocRemainingBanhForTank !== null) maxBanhForTank = Math.min(maxBanhForTank, allocRemainingBanhForTank)
  maxBanhForTank = Math.max(0, maxBanhForTank)

  const exceedsTankIfFull = tankRemainingBanh !== null && tankRemainingBanh < kienRem
  const hasPartialAlloc = allocBanhForTank !== null && allocBanhForTank < maxPerKien
  const isLastByCount =
    input.tankBalance?.remainingPredictedKiens !== undefined && input.tankBalance.remainingPredictedKiens <= 1
  const isLastOrPartialKien = hasPartialAlloc || isLastByCount

  // Tìm hồ nối tiếp sẵn trong kien_allocations (nếu có) để gợi ý ngay khi bấm "Tách hồ"
  let suggestedSecondTankId: string | null = null
  let suggestedSecondTankBanh: number | null = null
  if (allocs.length > 0) {
    const claimedMap = input.claimedBanhByNganOnKien || {}
    for (const e of allocs) {
      if (!e.ngan_id || e.ngan_id === input.tankId) continue
      const alloc = Math.max(0, Math.floor(Number(e.banh || 0)))
      const rem = Math.max(0, alloc - Math.max(0, Math.floor(Number(claimedMap[e.ngan_id] || 0))))
      if (rem > 0) {
        suggestedSecondTankId = e.ngan_id
        suggestedSecondTankBanh = rem
        break
      }
    }
  }

  const canShowSplitTank = isLatex && kienRem > 0 && (isLastOrPartialKien || exceedsTankIfFull)

  return {
    isLatex: true,
    tankRemainingKg,
    tankRemainingBanh,
    allocBanhForTank,
    allocRemainingBanhForTank,
    maxBanhForTank,
    exceedsTankIfFull,
    isLastOrPartialKien,
    canShowSplitTank,
    suggestedSecondTankId,
    suggestedSecondTankBanh,
  }
}
