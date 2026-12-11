// Kiểm tra hàm thuần Sổ theo dõi hóa chất đánh đông F14 (NMCB-QT01-F14):
// - formatTroughRange: gộp mương liên tiếp + mương đứt đoạn + mương bọt
// - summarizeF14Rows: tổng hợp 17 cột & tự nhận diện PR0015 / LP152 / MIXED / NONE
// - f14CutChemHeaders & formatF14CutChemCell: tiêu đề cột & tiền tố mã khi kỳ có cả 2 loại cắt mạch
// - tên file PDF / Excel & nhãn kỳ
// Chạy: node --experimental-strip-types scripts/check-latex-f14.mjs

import {
  F14_DOC_CODE,
  f14CutChemHeaders,
  f14ExcelFileName,
  f14PdfFileName,
  f14PeriodLabel,
  formatF14CutChemCell,
  formatTroughRange,
  summarizeF14Rows,
} from "../src/lib/latex/f14-model.ts"

let fail = 0
const ok = (cond, msg) => {
  console.log(`${cond ? "PASS" : "FAIL"} ${msg}`)
  if (!cond) fail++
}

// 1. formatTroughRange
const seq = Array.from({ length: 12 }, (_, i) => ({ ma_muong: String(i + 2), la_bot: false }))
ok(
  formatTroughRange([...seq, { ma_muong: "9", la_bot: true }]) === "2-13, 9 bọt",
  "Mương liên tiếp 2..13 + bọt 9 ⇒ '2-13, 9 bọt'",
)
ok(
  formatTroughRange([
    { ma_muong: "2", la_bot: false },
    { ma_muong: "3", la_bot: false },
    { ma_muong: "4", la_bot: false },
    { ma_muong: "5", la_bot: false },
    { ma_muong: "6", la_bot: false },
    { ma_muong: "7", la_bot: false },
    { ma_muong: "8", la_bot: false },
    { ma_muong: "12", la_bot: false },
    { ma_muong: "9", la_bot: true },
  ]) === "2-8, 12, 9 bọt",
  "Mương đứt đoạn 2..8, 12 + bọt 9 ⇒ '2-8, 12, 9 bọt'",
)
ok(
  formatTroughRange([{ so_muong: "5", la_bot: false }, { so_muong: "1", la_bot: true }]) === "5, 1 bọt",
  "Mương đơn lẻ 5 + bọt 1 ⇒ '5, 1 bọt'",
)
ok(formatTroughRange([]) === "", "Không có mương ⇒ chuỗi rỗng")

// 2. summarizeF14Rows — chỉ PR0015
const baseRow = (overrides = {}) => ({
  tank_id: "t1",
  ngan_id: "n1",
  ngay: "2026-12-10",
  ma_ho: "H11",
  vi_tri: "H11",
  nguon_goc: "",
  chung_nhan: "PEFC CS",
  loai_csr: "CV60",
  quy_kho_kg: 7000,
  muong_label: "2-13, 9 bọt",
  ph_dau: 7.6,
  ph_co_has: 7.3,
  ph_sau: 7.3,
  ph_dd: 5.15,
  do_nhot: 59.5,
  cat_mach_code: "PR0015",
  cat_mach_g_per_tan: 90,
  cat_mach_kg: 0.63,
  has_kg: 10.5,
  acid_formic_kg: 42,
  nh3_cap_xe_kg: 20,
  nh3_do_ho_kg: 8,
  meta_kg: 0.7,
  ...overrides,
})

const prOnly = summarizeF14Rows([baseRow(), baseRow({ tank_id: "t2", ma_ho: "H12", quy_kho_kg: 5000, cat_mach_kg: 0.45 })])
ok(prOnly.cat_mach_mode === "PR0015" && prOnly.tong_pr0015_kg === 1.08 && prOnly.tong_lp152_kg === 0, "Kỳ chỉ dùng PR0015 ⇒ mode PR0015, tổng 1,08 kg")
ok(f14CutChemHeaders(prOnly.cat_mach_mode).doseHeader === "PR0015 (g/tấn)" && f14CutChemHeaders(prOnly.cat_mach_mode).kgHeader === "PR0015 (kg)", "Header cột PR0015 tự động")

// 3. summarizeF14Rows — chỉ LP152
const lpOnly = summarizeF14Rows([baseRow({ cat_mach_code: "LP152", cat_mach_g_per_tan: 85, cat_mach_kg: 0.595 })])
ok(lpOnly.cat_mach_mode === "LP152" && lpOnly.tong_lp152_kg === 0.595, "Kỳ chỉ dùng LP152 ⇒ mode LP152")
ok(f14CutChemHeaders(lpOnly.cat_mach_mode).doseHeader === "LP152 (g/tấn)", "Header cột LP152 tự động")

// 4. summarizeF14Rows — MIXED (PR0015 + LP152)
const rPr = baseRow({ tank_id: "t1", cat_mach_code: "PR0015", cat_mach_g_per_tan: 90, cat_mach_kg: 0.63 })
const rLp = baseRow({ tank_id: "t2", cat_mach_code: "LP152", cat_mach_g_per_tan: 85, cat_mach_kg: 0.51 })
const r3l = baseRow({ tank_id: "t3", loai_csr: "3L", cat_mach_code: null, cat_mach_g_per_tan: null, cat_mach_kg: 0, has_kg: 0 })
const mixed = summarizeF14Rows([rPr, rLp, r3l])
ok(
  mixed.cat_mach_mode === "MIXED" && mixed.tong_pr0015_kg === 0.63 && mixed.tong_lp152_kg === 0.51 && mixed.tong_cat_mach_kg === 1.14,
  "Kỳ dùng cả PR0015 và LP152 ⇒ mode MIXED, tách rõ tổng PR0015 (0,63) & LP152 (0,51)",
)
ok(f14CutChemHeaders("MIXED").doseHeader === "Cắt mạch (g/tấn)", "Header MIXED dùng 'Cắt mạch (g/tấn)'")
ok(
  formatF14CutChemCell(rPr, "MIXED", "dose") === "PR0015: 90" && formatF14CutChemCell(rLp, "MIXED", "dose") === "LP152: 85",
  "Chế độ MIXED gắn tiền tố mã cắt mạch vào ô giá trị",
)
ok(formatF14CutChemCell(r3l, "MIXED", "dose") === "" && formatF14CutChemCell(r3l, "MIXED", "kg") === "", "Hồ 3L không dùng cắt mạch ⇒ ô rỗng")

// 5. Tên file & mã tài liệu
ok(F14_DOC_CODE === "NMCB-QT01-F14", "Mã tài liệu chuẩn NMCB-QT01-F14")
ok(
  f14PeriodLabel("2026-12-01", "2026-12-11") === "01/12/2026 – 11/12/2026" &&
    f14PdfFileName("2026-12-01", "2026-12-11") === "NMCB-QT01-F14 01-12-2026 den 11-12-2026.pdf" &&
    f14ExcelFileName("2026-12-01", "2026-12-11") === "NMCB-QT01-F14_01-12-2026_den_11-12-2026.xlsx",
  "Nhãn kỳ, tên file PDF & Excel chuẩn",
)

console.log(fail ? `\n${fail} lỗi` : "\nTất cả PASS")
process.exit(fail ? 1 : 0)
