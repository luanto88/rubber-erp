// Kiểm tra định mức HAS theo mùa và tính Cân đối thành phẩm Phiếu F04.
// Chạy: node --experimental-strip-types scripts/check-latex-f04.mjs
import { register } from "node:module"
register("./_ts-alias-hook.mjs", import.meta.url)
const { calcHasKgFromRate } = await import("../src/lib/latex/settings-version.ts")
const {
  calcTankQkHoKg,
  classifyTankLotGrade,
  f04CodeForDay,
  f04PdfFileName,
  formatF04TruckOrigin,
  isCvCsr,
  summarizeF04Balances,
  tankStirRestMinutes,
} = await import("../src/lib/latex/f04-model.ts")

let fail = 0
const ok = (cond, msg) => { console.log(`${cond ? "PASS" : "FAIL"} ${msg}`); if (!cond) fail++ }

ok(calcHasKgFromRate(1.5, 10_000) === 15, "HAS 1,5 kg/tấn × 10 tấn QK ⇒ 15 kg")
ok(calcHasKgFromRate(1.5, 7_030.11) === 10.545, "HAS 1,5 kg/tấn × 7,03011 tấn QK ⇒ 10,545 kg")
ok(calcHasKgFromRate(1.8, 5_000) === 9, "HAS đổi mùa 1,8 kg/tấn × 5 tấn ⇒ 9 kg")
ok(calcHasKgFromRate(0, 10_000) === 0 && calcHasKgFromRate(1.5, 0) === 0, "HAS = 0 khi định mức hoặc QK = 0")

ok(classifyTankLotGrade({ csrDuKien: "CSRCV60", lotCsr: "CV60", qcDatHang: "CV60", qcTrangThai: "dat" }) === "chinh_pham", "CV60 đạt CV60 ⇒ chính phẩm")
ok(classifyTankLotGrade({ csrDuKien: "CSRCV60", lotCsr: "CSRCV60", qcDatHang: "CV60RH", qcTrangThai: "khong_dat" }) === "ha_cap", "KQKN rớt hạng (RH) ⇒ hạ cấp")
ok(classifyTankLotGrade({ csrDuKien: "CSRCV60", lotCsr: "CSR10" }) === "ha_cap", "Lô khác chủng loại dự kiến ⇒ hạ cấp")
ok(classifyTankLotGrade({ csrDuKien: "CSRL", lotCsr: "CSRL", lotGhiChu: "Mủ bọt hồ H11" }) === "ha_cap", "Lô ghi chú bọt ⇒ hạ cấp/bọt")

const tot = summarizeF04Balances([
  { tank_id: "1", ngan_id: "n1", ma_ho: "H11", csr_du_kien: "CSRCV60", nguon_goc: "", chung_nhan: "PEFC CS", trang_thai: "Đã sản xuất", qk_nm_kg: 10000, qk_qlcl_kg: 9900, drc_nm_bq: 33.5, drc_qlcl_bq: 33.2, chenh_drc: 0.3, tp_chinh_pham_kg: 9800, tp_ha_cap_kg: 200, tp_tong_kg: 10000, thu_hoi_nm_pct: 100, thu_hoi_qlcl_pct: 101.01, cho_ra_lo: false, lot_codes: ["101cs/26"] },
  { tank_id: "2", ngan_id: "n2", ma_ho: "H12", csr_du_kien: "CSRCV60", nguon_goc: "TM", chung_nhan: "Không", trang_thai: "Đã sản xuất", qk_nm_kg: 5000, qk_qlcl_kg: 5100, drc_nm_bq: 32, drc_qlcl_bq: 32.6, chenh_drc: -0.6, tp_chinh_pham_kg: 4950, tp_ha_cap_kg: 150, tp_tong_kg: 5100, thu_hoi_nm_pct: 102, thu_hoi_qlcl_pct: 100, cho_ra_lo: false, lot_codes: ["102m/26"] },
])
ok(tot.qk_nm_kg === 15000 && tot.tp_tong_kg === 15100 && tot.tp_chinh_pham_kg === 14750 && tot.tp_ha_cap_kg === 350, "Tổng cân đối ngày tính đúng QK & TP")
ok(tot.thu_hoi_nm_pct === 100.67 && tot.thu_hoi_qlcl_pct === 100.67, "Tỷ lệ thu hồi /NM và /QLCL = 100,67%")
ok(f04CodeForDay("2026-12-11") === "F04-111226" && f04PdfFileName("2026-12-11") === "NMCB-QT01-F04 ngay 11-12-2026.pdf", "Mã phiếu & tên file F04 chuẩn")

// Kiểm tra chuẩn mẫu F04 mới: QK hồ, nguồn gốc xe (số Đội / TM / GCTBK), TG khuấy/lắng theo CSR
ok(calcTankQkHoKg(20_000, 32.5, 0.882, 5000) === 5733, "QK hồ = 20.000 × 32,5% × 0,882 = 5.733 kg")
ok(calcTankQkHoKg(null, 32.5, 0.882, 7313) === 7313, "Chưa nhập thể tích hồ ⇒ fallback QK NM = 7.313 kg")
ok(formatF04TruckOrigin({ nguon_goc: "", doi: [2] }) === "2", "Xe Nông trường Đội 2 ⇒ in '2'")
ok(formatF04TruckOrigin({ nguon_goc: "", doi: [3, 1, 3] }) === "1, 3", "Xe Nông trường ghép Đội 3 & 1 ⇒ in '1, 3'")
ok(formatF04TruckOrigin({ nguon_goc: "", doi: [0] }) === "TM", "Xe doi = 0 ⇒ in 'TM'")
ok(formatF04TruckOrigin({ nguon_goc: "TM", doi: [0] }) === "TM", "Xe Thu mua TM ⇒ in 'TM'")
ok(formatF04TruckOrigin({ nguon_goc: "GCTBK", doi: [] }) === "GCTBK", "Xe Gia công GCTBK ⇒ giữ đúng 'GCTBK'")
ok(isCvCsr("CSRCV60") && !isCvCsr("CSR3L"), "Phân biệt CV50/60 với L/3L/5S")
const cvStir = tankStirRestMinutes("CV60", 18_000)
const lRest = tankStirRestMinutes("CSR3L", 18_000)
ok(cvStir.khuay === 9 && cvStir.lang === null && lRest.khuay === null && lRest.lang === 9, "Gộp TG khuấy (CV) / TG lắng (3L) theo CSR")

console.log(fail ? `\n${fail} lỗi` : "\nTất cả PASS")
process.exit(fail ? 1 : 0)
