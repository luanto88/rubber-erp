// Kiểm thử đơn vị cho:
// 1) Tự động suy diễn Mã nguồn gốc (`resolveAutoOriginCode`)
// 2) Chặn vượt 105% quy khô hồ Mủ nước & điều kiện bật nút Tách hồ (`computeLatexTankScanConstraint`, `pickActiveTankForKienScan`)
// Chạy: node --experimental-strip-types scripts/check-latex-confirm-split.mjs

import assert from "node:assert/strict";
import { register } from "node:module";

register("./_ts-alias-hook.mjs", import.meta.url);
const { resolveAutoOriginCode } = await import("../src/lib/lot-source.ts");
const {
  computeLatexTankScanConstraint,
  pickActiveTankForKienScan,
} = await import("../src/lib/product-prediction-3tier.ts");
const {
  makeOfflineSourceKey,
  pickCsrCandidate,
} = await import("../src/lib/confirm-csr-disambiguation.ts");

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

console.log("Kiểm thử Mã nguồn gốc tự động & Chặn vượt QK hồ / Tách hồ khi quét:");

const SAMPLE_SUFFIXES = [
  { code: "cs", nguon: "NT", name: "Nông trường" },
  { code: "m", nguon: "TM", name: "Thu mua" },
  { code: "gctpk", nguon: "GCTPK", name: "Gia công TPK" },
  { code: "tl", nguon: "TL", name: "Thanh lý" },
];

test("resolveAutoOriginCode: ưu tiên nguồn hồ → ngăn → hậu tố → Nông trường (rỗng)", () => {
  // Hồ Nông trường + hậu tố cs ⇒ ""
  assert.equal(
    resolveAutoOriginCode({ tankNguonGoc: "", nganGhiChu: "", maLo: "02cs/26", suffixes: SAMPLE_SUFFIXES }),
    "",
  );
  // Hồ Thu mua (TM) ưu tiên cao nhất
  assert.equal(
    resolveAutoOriginCode({ tankNguonGoc: "TM", nganGhiChu: "", maLo: "02cs/26", suffixes: SAMPLE_SUFFIXES }),
    "TM",
  );
  // Ngăn Gia công (GCTPK)
  assert.equal(
    resolveAutoOriginCode({ nganGhiChu: "GCTPK", maLo: "10gctpk/26", suffixes: SAMPLE_SUFFIXES }),
    "GCTPK",
  );
  // Ngăn không ghi nguồn ⇒ suy từ hậu tố m → TM, gctpk → GCTPK, tl → TL
  assert.equal(
    resolveAutoOriginCode({ maLo: "4m/26", suffixes: SAMPLE_SUFFIXES }),
    "TM",
  );
  assert.equal(
    resolveAutoOriginCode({ maLo: "8gctpk/26", suffixes: SAMPLE_SUFFIXES }),
    "GCTPK",
  );
  assert.equal(
    resolveAutoOriginCode({ maLo: "1tl/26", suffixes: SAMPLE_SUFFIXES }),
    "TL",
  );
  // Giá trị NT / CS chuẩn hóa thành rỗng (Nông trường)
  assert.equal(
    resolveAutoOriginCode({ tankNguonGoc: "NT", maLo: "02cs/26", suffixes: SAMPLE_SUFFIXES }),
    "",
  );
});

test("Hồ 1/1 (7.013 kg) quét kiện đầu 01cs/26 A: cho đủ 36 bành và KHÔNG hiện nút Tách hồ", () => {
  const c = computeLatexTankScanConstraint({
    dayChuyen: "Mủ nước",
    loaiBanh: 35,
    maxPerKien: 36,
    kienRemainingBanh: 36,
    tankId: "H11",
    tankBalance: { tongKhoKg: 7013, committedKg: 0, pendingDraftKg: 0, remainingPredictedKiens: 6 },
    kienAllocations: null,
    claimedBanhOnTankForKien: 0,
  });
  assert.equal(c.isLatex, true);
  // 2026-12-13: trần hồ Mủ nước = 105% QK ⇒ 7.013 × 1,05 = 7.363,65 kg (210 bành)
  assert.equal(c.tankRemainingKg, 7363.65);
  assert.equal(c.tankRemainingBanh, 210);
  assert.equal(c.maxBanhForTank, 36);
  assert.equal(c.exceedsTankIfFull, false);
  assert.equal(c.canShowSplitTank, false);
});

test("Hồ 1/1 (7.013 kg) quét kiện cuối 02cs/26 B (dự kiến B=20): gợi ý & khóa cứng ≤ 20 bành, HIỆN nút Tách hồ", () => {
  // Đã quét 01cs ABCD (5.040 kg) + 02cs A (1.260 kg) = 6.300 kg ⇒ còn 713 kg (20 bành)
  const allocs = [
    { ngan_id: "H11", batch_id: "B1", banh: 20, kg: 700 },
    { ngan_id: "H21", batch_id: "B2", banh: 16, kg: 560 },
  ];
  const c = computeLatexTankScanConstraint({
    dayChuyen: "Mủ nước",
    loaiBanh: 35,
    maxPerKien: 36,
    kienRemainingBanh: 36,
    tankId: "H11",
    tankBalance: { tongKhoKg: 7013, committedKg: 5040, pendingDraftKg: 1260, remainingPredictedKiens: 1 },
    kienAllocations: allocs,
    claimedBanhOnTankForKien: 0,
    claimedBanhByNganOnKien: {},
  });
  assert.equal(c.tankRemainingKg, 1063.65);
  assert.equal(c.tankRemainingBanh, 30);
  assert.equal(c.allocBanhForTank, 20);
  assert.equal(c.maxBanhForTank, 20);
  assert.equal(c.canShowSplitTank, true);
  assert.equal(c.suggestedSecondTankId, "H21");
  assert.equal(c.suggestedSecondTankBanh, 16);
});

test("Hồ 1/1 quét 02cs/26 B (B=20) NGAY CẢ KHI chưa quét 01cs ABCD trước: vẫn khóa cứng ≤ 20 theo kien_allocations", () => {
  const allocs = [{ ngan_id: "H11", batch_id: "B1", banh: 20, kg: 700 }];
  const c = computeLatexTankScanConstraint({
    dayChuyen: "Mủ nước",
    loaiBanh: 35,
    maxPerKien: 36,
    kienRemainingBanh: 36,
    tankId: "H11",
    tankBalance: { tongKhoKg: 7013, committedKg: 0, pendingDraftKg: 0, remainingPredictedKiens: 6 },
    kienAllocations: allocs,
    claimedBanhOnTankForKien: 0,
  });
  assert.equal(c.maxBanhForTank, 20);
  assert.equal(c.canShowSplitTank, true);
});

test("Kịch bản sự cố: Hồ 1/1 quét 01cs ABCD (5.040 kg) rồi dừng, 02cs A/B gán sang Hồ 2/1 ⇒ QK còn lại Hồ 1/1 = 2.323,65 kg (66 bành, trần 105%)", () => {
  // Vì 02cs A/B gắn ngan_id = H21 nên committedKg của H11 vẫn đúng 5.040 kg
  const cH11 = computeLatexTankScanConstraint({
    dayChuyen: "Mủ nước",
    loaiBanh: 35,
    maxPerKien: 36,
    kienRemainingBanh: 36,
    tankId: "H11",
    tankBalance: { tongKhoKg: 7013, committedKg: 5040, pendingDraftKg: 0, remainingPredictedKiens: 2 },
    kienAllocations: null,
    claimedBanhOnTankForKien: 0,
  });
  assert.equal(cH11.tankRemainingKg, 2323.65);
  assert.equal(cH11.tankRemainingBanh, 66);
  assert.equal(cH11.maxBanhForTank, 36);
  assert.equal(cH11.canShowSplitTank, false);

  // Chạm trần QK sớm: nếu Hồ 1/1 chỉ còn 960 kg (27 bành) khi quét kiện nguyên 36 bành ⇒ khóa 27 & bật Tách hồ
  const cEarlyCap = computeLatexTankScanConstraint({
    dayChuyen: "Mủ nước",
    loaiBanh: 35,
    maxPerKien: 36,
    kienRemainingBanh: 36,
    tankId: "H11",
    tankBalance: { tongKhoKg: 5800, committedKg: 5040, pendingDraftKg: 0, remainingPredictedKiens: 2 },
    kienAllocations: null,
    claimedBanhOnTankForKien: 0,
  });
  // 5.800 × 1,05 = 6.090 − 5.040 = 1.050 kg (30 bành)
  assert.equal(cEarlyCap.tankRemainingKg, 1050);
  assert.equal(cEarlyCap.tankRemainingBanh, 30);
  assert.equal(cEarlyCap.maxBanhForTank, 30);
  assert.equal(cEarlyCap.exceedsTankIfFull, true);
  assert.equal(cEarlyCap.canShowSplitTank, true);
});

test("pickActiveTankForKienScan: quét lần 2 sau khi Hồ 1/1 đủ 20/20 ⇒ tự chuyển sang Hồ 2/1 (hoặc chọn tay nếu chưa nối tiếp)", () => {
  const balances = {
    H11: { tongKhoKg: 7013, committedKg: 6300, pendingDraftKg: 700 },
    H21: { tongKhoKg: 7013, committedKg: 0, pendingDraftKg: 0 },
  };
  // Đã có dự đoán nối tiếp sang H21 (16b)
  const pick1 = pickActiveTankForKienScan({
    fallbackNganId: "H11",
    kienAllocations: [
      { ngan_id: "H11", batch_id: "B1", banh: 20, kg: 700 },
      { ngan_id: "H21", batch_id: "B2", banh: 16, kg: 560 },
    ],
    claimedBanhByNganOnKien: { H11: 20 },
    tankBalances: balances,
    loaiBanh: 35,
    kienRemainingBanh: 16,
  });
  assert.deepEqual(pick1, { tankId: "H21", needsManualNextTank: false });

  // Chưa có dự đoán nối tiếp (chỉ có H11: 20b) ⇒ needsManualNextTank = true để chọn hồ tiếp theo
  const pick2 = pickActiveTankForKienScan({
    fallbackNganId: "H11",
    kienAllocations: [{ ngan_id: "H11", batch_id: "B1", banh: 20, kg: 700 }],
    claimedBanhByNganOnKien: { H11: 20 },
    tankBalances: balances,
    loaiBanh: 35,
    kienRemainingBanh: 16,
  });
  assert.deepEqual(pick2, { tankId: null, needsManualNextTank: true });
});

test("Mủ tạp: không áp giới hạn 105% QK hồ và không bật nút Tách hồ", () => {
  const c = computeLatexTankScanConstraint({
    dayChuyen: "Mủ tạp",
    loaiBanh: 35,
    maxPerKien: 36,
    kienRemainingBanh: 36,
    tankId: "N1",
    tankBalance: null,
    kienAllocations: null,
    claimedBanhOnTankForKien: 0,
  });
  assert.equal(c.isLatex, false);
  assert.equal(c.maxBanhForTank, 36);
  assert.equal(c.canShowSplitTank, false);
});

test("makeOfflineSourceKey: phân tách tuyệt đối CSR10 1cs/26 và CSRCV60 1cs/26 trong gói offline", () => {
  const k1 = makeOfflineSourceKey("CSR10", "1cs/26");
  const k2 = makeOfflineSourceKey("CSRCV60", "1cs/26");
  assert.notEqual(k1, k2);
  assert.equal(k1, "CSR10::1cs/26");
  assert.equal(k2, "CSRCV60::1cs/26");
  assert.equal(makeOfflineSourceKey("csrcv60 ", " 1CS/26 "), "CSRCV60::1cs/26");
});

test("pickCsrCandidate: QR cũ thiếu &csr= có CSR10 đã xong + CSRCV60 đang dự kiến ⇒ tự mở CSRCV60", () => {
  const csr10Produced = { status: "produced", loaiCsr: "CSR10", nganMa: "N1", dayChuyen: "Mủ tạp" };
  const cv60Predicted = { status: "predicted", loaiCsr: "CSRCV60", nganMa: "H1/1", dayChuyen: "Mủ nước" };
  const picked = pickCsrCandidate(
    [csr10Produced, cv60Predicted],
    () => ({ status: "not_found", loaiCsr: null, nganMa: null, dayChuyen: null }),
    (amb) => ({ status: "ambiguous", loaiCsr: null, nganMa: null, dayChuyen: null, ambiguousCandidates: amb }),
  );
  assert.equal(picked.status, "predicted");
  assert.equal(picked.loaiCsr, "CSRCV60");
  assert.equal(picked.nganMa, "H1/1");
});

test("pickCsrCandidate: QR cũ thiếu &csr= có 2 chủng loại cùng đang mở (CV50 + CV60) ⇒ trả ambiguous để chọn", () => {
  const cv50 = { status: "predicted", loaiCsr: "CSRCV50", nganMa: "H1/2", dayChuyen: "Mủ nước" };
  const cv60 = { status: "partial", loaiCsr: "CSRCV60", nganMa: "H1/1", dayChuyen: "Mủ nước" };
  const picked = pickCsrCandidate(
    [cv50, cv60],
    () => ({ status: "not_found", loaiCsr: null, nganMa: null, dayChuyen: null }),
    (amb) => ({ status: "ambiguous", loaiCsr: null, nganMa: null, dayChuyen: null, ambiguousCandidates: amb }),
  );
  assert.equal(picked.status, "ambiguous");
  assert.equal(picked.ambiguousCandidates?.length, 2);
  assert.deepEqual(
    picked.ambiguousCandidates.map((c) => c.loaiCsr),
    ["CSRCV50", "CSRCV60"],
  );
});

console.log(`\nTất cả ${passed}/${passed} kiểm thử ĐẠT.`);
