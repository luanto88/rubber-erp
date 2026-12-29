// Kiểm thử đơn vị cho Dự đoán số lô 3 tầng (Số lô · Số kiện · Số bành) cho dây chuyền Mủ nước.
// Chạy: node --experimental-strip-types scripts/check-latex-prediction-3tier.mjs

import assert from "node:assert/strict";
import { register } from "node:module";

register("./_ts-alias-hook.mjs", import.meta.url);
const {
  LATEX_PREDICTION_CAP_RATIO,
  CUP_LUMP_PREDICTION_CAP_RATIO,
  isLatexDayChuyen,
  predictionCapRatioForLine,
  computeLatex3TierBreakdown,
  computeCarryOpenSlots,
  formatCarryOpenSlotsLabel,
  computeCarryContinuationKg,
  accumulatePredictionRowKgByNgan,
  format3TierSummary,
} = await import("../src/lib/product-prediction-3tier.ts");

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

console.log("Kiểm thử dự đoán số lô 3 tầng Mủ nước:");

test("Phân biệt dây chuyền Mủ nước (cap 100%) vs Mủ tạp (cap 110%)", () => {
  assert.equal(isLatexDayChuyen("Mủ nước"), true);
  assert.equal(isLatexDayChuyen("mu nuoc"), true);
  assert.equal(isLatexDayChuyen("Mủ tạp"), false);
  assert.equal(predictionCapRatioForLine("Mủ nước"), LATEX_PREDICTION_CAP_RATIO);
  assert.equal(predictionCapRatioForLine("Mủ nước"), 1.0);
  assert.equal(predictionCapRatioForLine("Mủ tạp"), CUP_LUMP_PREDICTION_CAP_RATIO);
  assert.equal(predictionCapRatioForLine("Mủ tạp"), 1.1);
});

test("Ví dụ thực tế hồ H11 ngày 09/12/2026: 7.013 kg, 35 kg/bành, 36 bành/kiện ⇒ 1 lô · 1 kiện · 20 bành (7.000 kg)", () => {
  const bd = computeLatex3TierBreakdown({
    availableKg: 7013,
    loaiBanh: 35,
    maxPerKien: 36,
    kienWeightKg: 1260,
  });
  assert.equal(bd.kienWeightKg, 1260);
  assert.equal(bd.lotWeightKg, 5040);
  assert.equal(bd.maxFullLots, 1);
  assert.equal(bd.fullLots, 1);
  assert.equal(bd.maxTrailingKien, 1);
  assert.equal(bd.trailingKien, 1);
  assert.equal(bd.maxTrailingBanh, 20);
  assert.equal(bd.trailingBanh, 20);
  assert.equal(bd.allocatedKg, 7000);
  assert.equal(bd.remainingKg, 13);
  assert.equal(format3TierSummary(bd.fullLots, bd.trailingKien, bd.trailingBanh), "1 lô · 1 kiện · 20 bành");
});

test("Kẹp giá trị khi người dùng chỉnh tay số lô / số kiện / số bành", () => {
  // Giảm số lô từ 1 xuống 0 ⇒ tối đa 3 kiện (3780 kg), dư 3233 kg ⇒ tối đa 35 bành
  const bd0 = computeLatex3TierBreakdown({
    availableKg: 7013,
    loaiBanh: 35,
    maxPerKien: 36,
    kienWeightKg: 1260,
    requestedLots: 0,
    requestedKien: 3,
    requestedBanh: 99,
  });
  assert.equal(bd0.fullLots, 0);
  assert.equal(bd0.maxTrailingKien, 3);
  assert.equal(bd0.trailingKien, 3);
  assert.equal(bd0.maxTrailingBanh, 35);
  assert.equal(bd0.trailingBanh, 35);
  assert.equal(bd0.allocatedKg, 3 * 1260 + 35 * 35);

  // Giữ 1 lô, 1 kiện, hạ bành lẻ xuống 15 ⇒ 6.825 kg
  const bd1 = computeLatex3TierBreakdown({
    availableKg: 7013,
    loaiBanh: 35,
    maxPerKien: 36,
    kienWeightKg: 1260,
    requestedLots: 1,
    requestedKien: 1,
    requestedBanh: 15,
  });
  assert.equal(bd1.trailingBanh, 15);
  assert.equal(bd1.allocatedKg, 5040 + 1260 + 15 * 35);
  assert.equal(bd1.remainingKg, 7013 - (5040 + 1260 + 525));
});

test("Hồ nhỏ dưới 1 kiện (800 kg, 35 kg/bành) ⇒ 0 lô · 0 kiện · 22 bành (770 kg)", () => {
  const bd = computeLatex3TierBreakdown({
    availableKg: 800,
    loaiBanh: 35,
    maxPerKien: 36,
    kienWeightKg: 1260,
  });
  assert.equal(bd.fullLots, 0);
  assert.equal(bd.trailingKien, 0);
  assert.equal(bd.trailingBanh, 22);
  assert.equal(bd.allocatedKg, 770);
  assert.equal(bd.remainingKg, 30);
  assert.equal(format3TierSummary(bd.fullLots, bd.trailingKien, bd.trailingBanh), "22 bành");
});

test("Hồ bành 33.33 kg (36 bành/kiện = 1.200 kg/kiện, 4.800 kg/lô): 7.013 kg ⇒ 1 lô · 1 kiện · 30 bành", () => {
  const bd = computeLatex3TierBreakdown({
    availableKg: 7013,
    loaiBanh: 33.33,
    maxPerKien: 36,
    kienWeightKg: 1200,
  });
  assert.equal(bd.fullLots, 1);
  assert.equal(bd.trailingKien, 1);
  // 7013 - 4800 - 1200 = 1013; floor(1013 / 33.33) = 30 (999.9 kg)
  assert.equal(bd.trailingBanh, 30);
  assert.equal(bd.allocatedKg, 6999.9);
  assert.equal(bd.remainingKg, 13.1);
});

test("Carry-over kiện lẻ bành: Lô 2cs/26 có A đầy (H11) + B 20 bành (H11) ⇒ mở B (16 bành), C, D = 3.080 kg", () => {
  const lot2 = {
    kien_a_ngan_id: "H11",
    kien_b_ngan_id: "H11",
    kien_c_ngan_id: null,
    kien_d_ngan_id: null,
    unassignable_kien: [],
    max_per_kien: 36,
    kien_allocations: {
      b: [{ ngan_id: "H11", batch_id: "B1", banh: 20, kg: 700 }],
    },
  };
  const slots = computeCarryOpenSlots(lot2, 36);
  assert.equal(slots.length, 3);
  assert.deepEqual(slots[0], { letter: "B", remainingBanh: 16, allocatedBanh: 20, isPartial: true });
  assert.deepEqual(slots[1], { letter: "C", remainingBanh: 36, allocatedBanh: 0, isPartial: false });
  assert.deepEqual(slots[2], { letter: "D", remainingBanh: 36, allocatedBanh: 0, isPartial: false });
  assert.equal(formatCarryOpenSlotsLabel(slots), "B (16 bành), C, D");

  const contKg = computeCarryContinuationKg(slots, 35, 36, 1260);
  assert.equal(contKg, 16 * 35 + 1260 + 1260); // 560 + 2520 = 3080 kg
});

test("Cộng dồn kg theo từng hồ khi kiện B chia 2 hồ (H11: 20b/700kg + H12: 16b/560kg)", () => {
  const lot2Continued = {
    kien_a_ngan_id: "H11",
    kien_b_ngan_id: "H11",
    kien_c_ngan_id: "H12",
    kien_d_ngan_id: "H12",
    kien_weight_kg: 1260,
    kien_allocations: {
      b: [
        { ngan_id: "H11", batch_id: "B1", banh: 20, kg: 700 },
        { ngan_id: "H12", batch_id: "B2", banh: 16, kg: 560 },
      ],
    },
  };
  const kgByNgan = {};
  accumulatePredictionRowKgByNgan(lot2Continued, kgByNgan);
  assert.equal(kgByNgan["H11"], 1260 + 700); // 1960 kg
  assert.equal(kgByNgan["H12"], 560 + 1260 + 1260); // 3080 kg

  // Khi đã nối đủ 36 bành ở B + C + D ⇒ không còn slot trống
  const slotsAfter = computeCarryOpenSlots(
    { ...lot2Continued, unassignable_kien: [], max_per_kien: 36 },
    36,
  );
  assert.equal(slotsAfter.length, 0);
});

test("Hồ H12 (7.013 kg) nối tiếp lô 2cs/26 (còn 3.080 kg) ⇒ dư 3.933 kg = 0 lô · 3 kiện · 4 bành", () => {
  const remainingAfterCarry = 7013 - 3080; // 3933 kg
  const bd = computeLatex3TierBreakdown({
    availableKg: remainingAfterCarry,
    loaiBanh: 35,
    maxPerKien: 36,
    kienWeightKg: 1260,
  });
  assert.equal(bd.fullLots, 0);
  assert.equal(bd.trailingKien, 3);
  assert.equal(bd.trailingBanh, 4);
  assert.equal(bd.allocatedKg, 3 * 1260 + 4 * 35); // 3920 kg
  assert.equal(3080 + bd.allocatedKg, 7000); // 99.8% của 7013 kg
});

console.log(`\nTất cả ${passed}/${passed} kiểm thử ĐẠT.`);
