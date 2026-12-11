// Kiểm tra ngưỡng kiểm hồ theo phiên bản & quy định pH đầu / pH sau HAS (src/lib/latex/settings-version.ts).
// Chạy: node --experimental-strip-types scripts/check-latex-settings-version.mjs
import {
  DEFAULT_THRESHOLD_VERSION,
  checkPhDau,
  checkPhSauHas,
  findDuplicatePhDauCsr,
  isValidPh,
  normalizeCsrCode,
  phDauMin,
  phSauHasMin,
  pickThresholdVersion,
  validatePhPair,
} from "../src/lib/latex/settings-version.ts"

let fail = 0
const ok = (cond, msg) => { console.log(`${cond ? "PASS" : "FAIL"} ${msg}`); if (!cond) fail++ }

const v1 = { ...DEFAULT_THRESHOLD_VERSION, id: "v1", ap_dung_tu: "2023-01-01", drc_lech_max: 0.5 }
const v2 = {
  ...DEFAULT_THRESHOLD_VERSION,
  id: "v2",
  ap_dung_tu: "2026-12-01",
  drc_lech_max: 0.4,
  ph_dau_rows: [
    { csr_codes: ["L", "3L"], ph_min: 7.0, ph_sau_has_min: null, cho_bo_sung_nh3: false },
    { csr_codes: ["5S"], ph_min: 7.0, ph_sau_has_min: null, cho_bo_sung_nh3: true },
    { csr_codes: ["CV50", "CV60"], ph_min: 7.5, ph_sau_has_min: 7.2, cho_bo_sung_nh3: true },
  ],
}

ok(normalizeCsrCode("CSRL") === "L" && normalizeCsrCode("SVR3L") === "3L" && normalizeCsrCode("CSR CV60") === "CV60", "normalizeCsrCode bỏ tiền tố CSR/SVR và khoảng trắng")
ok(pickThresholdVersion([v2, v1], "2026-11-30").id === "v1", "ngày trước v2 ⇒ chọn v1")
ok(pickThresholdVersion([v2, v1], "2026-12-01").id === "v2", "đúng ngày áp dụng v2 ⇒ chọn v2")
ok(pickThresholdVersion([v2, v1], "2026-12-10").id === "v2", "sau ngày áp dụng v2 ⇒ chọn v2")
ok(pickThresholdVersion([v2, v1], "2022-05-01").id === "v1", "trước bản cũ nhất ⇒ fallback bản cũ nhất")
ok(pickThresholdVersion([], "2026-12-10").id === "default", "danh sách rỗng ⇒ DEFAULT_THRESHOLD_VERSION")

ok(phDauMin(v2, "CSRL") === 7.0 && phDauMin(v2, "CSR3L") === 7.0 && phDauMin(v2, "5S") === 7.0, "L, 3L, 5S ⇒ pH đầu tối thiểu 7,0")
ok(phDauMin(v2, "CSRCV50") === 7.5 && phDauMin(v2, "CV60") === 7.5, "CV50/CV60 ⇒ pH đầu tối thiểu 7,5")
ok(phSauHasMin(v2, "CSRCV60") === 7.2 && phSauHasMin(v2, "CSRL") === null, "pH sau HAS tối thiểu 7,2 chỉ áp dụng CV50/CV60")

const cL = checkPhDau(v2, "CSRL", 6.9)
ok(cL.warn === true && cL.message?.includes("không bổ sung NH3"), "L pH đầu 6,9 ⇒ cảnh báo không bổ sung NH3")
const cLPass = checkPhDau(v2, "CSR3L", 7.0)
ok(cLPass.warn === false, "3L pH đầu 7,0 ⇒ đạt (không cảnh báo)")

const c5s = checkPhDau(v2, "5S", 6.8)
ok(c5s.warn === true && c5s.message?.includes("bổ sung NH3"), "5S pH đầu 6,8 ⇒ cảnh báo có thể bổ sung NH3")

const cCv = checkPhDau(v2, "CSRCV50", 7.4)
ok(cCv.warn === true && cCv.message?.includes("bổ sung NH3"), "CV50 pH đầu 7,4 < 7,5 ⇒ cảnh báo có thể bổ sung NH3")
const cCvHas = checkPhSauHas(v2, "CSRCV60", 7.1)
ok(cCvHas.warn === true && cCvHas.message?.includes("7,2"), "CV60 pH sau HAS 7,1 < 7,2 ⇒ cảnh báo có thể bổ sung NH3")
ok(checkPhSauHas(v2, "CSRCV60", 7.2).warn === false, "CV60 pH sau HAS 7,2 ⇒ đạt")

const dups = findDuplicatePhDauCsr([
  { csr_codes: ["L", "3L"], ph_min: 7.0, ph_sau_has_min: null, cho_bo_sung_nh3: false },
  { csr_codes: ["3L", "5S"], ph_min: 7.0, ph_sau_has_min: null, cho_bo_sung_nh3: true },
])
ok(dups.length === 1 && dups[0] === "3L", "chặn 1 mã chủng loại thuộc 2 dòng pH đầu")

ok(isValidPh(1) && isValidPh(7.2) && isValidPh(14), "pH 1..14 hợp lệ")
ok(!isValidPh(0.9) && !isValidPh(0) && !isValidPh(14.1) && !isValidPh(-2), "pH ngoài 1..14 không hợp lệ")
ok(validatePhPair(7.5, 7.2) === null && validatePhPair(7.2, 7.2) === null, "pH sau ≤ pH đầu hợp lệ")
ok(validatePhPair(7.2, 7.5) !== null, "pH sau > pH đầu ⇒ báo lỗi chặn")
ok(validatePhPair(0.5, 7.0) !== null && validatePhPair(7.5, 14.5) !== null, "pH đầu hoặc pH sau ngoài 1–14 ⇒ báo lỗi chặn")

console.log(fail ? `\n${fail} lỗi` : "\nTất cả PASS")
process.exit(fail ? 1 : 0)
