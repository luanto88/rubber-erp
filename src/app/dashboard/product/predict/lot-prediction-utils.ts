// Helper thuần (KHÔNG "use server") tách riêng khỏi actions.ts — dùng trực tiếp trong page.tsx.

import type { PendingCarryLot } from "@/app/dashboard/product/predict/actions";
import {
  computeCarryContinuationKg,
  computeCarryOpenSlots,
  formatCarryOpenSlotsLabel,
  type CarryOpenSlot,
} from "@/lib/product-prediction-3tier";

export type { CarryOpenSlot };

export function getPendingCarryOpenSlots(pending: PendingCarryLot, fallbackMaxPerKien = 36): CarryOpenSlot[] {
  return computeCarryOpenSlots(pending, fallbackMaxPerKien);
}

export function getPendingCarryOpenKienLetters(
  pending: PendingCarryLot,
  fallbackMaxPerKien = 36,
): Array<"A" | "B" | "C" | "D"> {
  return computeCarryOpenSlots(pending, fallbackMaxPerKien).map((s) => s.letter);
}

export function getPendingCarryOpenLabel(pending: PendingCarryLot, fallbackMaxPerKien = 36): string {
  return formatCarryOpenSlotsLabel(computeCarryOpenSlots(pending, fallbackMaxPerKien));
}

export function countPendingCarryOpenKien(pending: PendingCarryLot, fallbackMaxPerKien = 36): number {
  return computeCarryOpenSlots(pending, fallbackMaxPerKien).length;
}

export function getPendingCarryContinuationKg(
  pending: PendingCarryLot,
  loaiBanh: number,
  maxPerKien: number,
  kienWeightKg: number,
): number {
  const slots = computeCarryOpenSlots(pending, maxPerKien);
  return computeCarryContinuationKg(slots, loaiBanh, maxPerKien, kienWeightKg);
}
