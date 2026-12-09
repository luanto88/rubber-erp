// Kiểm tra Parem cấp 1 (src/lib/latex/parem.ts) bằng code thật — các ca biên.
// Chạy: node --experimental-strip-types scripts/check-latex-parem.mjs
import { paremGroup, paremPh, paremFormic, pickParemVersion, paremDrcTarget } from "../src/lib/latex/parem.ts"
import { parseDecimal } from "../src/lib/latex/num.ts"

let fail = 0
const ok = (cond, msg) => { console.log(`${cond ? "PASS" : "FAIL"} ${msg}`); if (!cond) fail++ }

const L = [[4, 5, 4.9], [6, 8, 5.2], [9, 11, 5.3], [12, 14, 5.35], [15, 17, 5.4], [18, 20, 5.45], [21, 23, 5.5], [24, null, 5.55]]
const CV = [[4, 5, 4.7], [6, 8, 4.9], [9, 11, 5.1], [12, 14, 5.2], [15, 17, 5.3], [18, 20, 5.4], [21, 23, 5.45], [24, null, 5.5]]
const v = {
  id: "v1", ap_dung_tu: "2023-06-15", ghi_chu: null,
  drc_muc_tieu_l: 22, drc_muc_tieu_cv: 23, drc_dung_sai: 2, ph_dung_sai: 0.2, tgtt_dung_sai_gio: 1, formic_dung_sai: 0.1,
  ph_rows: [...L.map(([a, b, p]) => ({ nhom: "L", tgtt_tu: a, tgtt_den: b, ph_dd: p })), ...CV.map(([a, b, p]) => ({ nhom: "CV", tgtt_tu: a, tgtt_den: b, ph_dd: p }))],
  formic_rows: [
    { nhom: "CV", ph_tu: 6.5, ph_den: 7.5, c_pct: 0.7 }, { nhom: "CV", ph_tu: 7.5, ph_den: 8.5, c_pct: 0.8 },
    { nhom: "CV", ph_tu: 8.5, ph_den: 9, c_pct: 0.9 }, { nhom: "CV", ph_tu: 9, ph_den: null, c_pct: 1.0 },
    { nhom: "L", ph_tu: 6.5, ph_den: 7.5, c_pct: 0.7 }, { nhom: "L", ph_tu: 7.5, ph_den: 8.5, c_pct: 0.8 },
    { nhom: "L", ph_tu: 8.5, ph_den: 9, c_pct: 0.9 }, { nhom: "L", ph_tu: 9, ph_den: null, c_pct: 0.9 },
  ],
}

ok(paremGroup("CSRCV50") === "CV" && paremGroup("CV60") === "CV", "CV50/CV60 ⇒ nhóm CV")
ok(paremGroup("CSRL") === "L" && paremGroup("3L") === "L" && paremGroup("5S") === "L", "L/3L/5S ⇒ nhóm L")
ok(paremGroup("") === null, "chưa chọn CSR ⇒ null")
ok(paremPh(v, 15, "L") === 5.4, "L 15 giờ ⇒ 5,40")
ok(paremPh(v, 7, "CV") === 4.9, "CV 7 giờ ⇒ 4,90")
ok(paremPh(v, 30, "L") === 5.55, "L ≥ 24 giờ ⇒ 5,55")
ok(paremPh(v, 5.5, "L") === 4.9 || paremPh(v, 5.5, "L") === 5.2, "khe 5,5 giờ ⇒ khoảng gần nhất (trong dung sai 1 giờ)")
ok(paremPh(v, 2.5, "L") === null, "2,5 giờ (cách bảng > 1 giờ) ⇒ không tra được")
ok(paremPh(v, 3.2, "CV") === 4.7, "3,2 giờ (cách 4 giờ 0,8) ⇒ dòng đầu")
ok(paremFormic(v, 7.0, "CV") === 0.7, "pH 7,0 CV ⇒ 0,70%")
ok(paremFormic(v, 7.5, "CV") === 0.8, "biên pH 7,5 ⇒ khoảng sau 0,80%")
ok(paremFormic(v, 9.5, "L") === 0.9, "L pH > 9 ⇒ 0,90%")
ok(paremFormic(v, 9.5, "CV") === 1.0, "CV pH > 9 ⇒ 1,00%")
ok(paremFormic(v, 6.0, "CV") === null, "pH 6,0 ngoài bảng ⇒ null")
ok(pickParemVersion([v, { ...v, id: "v2", ap_dung_tu: "2027-01-01" }], "2026-12-09").id === "v1", "chọn phiên bản theo ngày")
ok(paremDrcTarget(v, "CV").target === 23 && paremDrcTarget(v, "L").target === 22, "DRC mục tiêu L 22 / CV 23")
ok(parseDecimal("34,5") === 34.5 && parseDecimal("34.25") === 34.25 && parseDecimal("1.234,5") === 1234.5, "parseDecimal phẩy / chấm")
ok(parseDecimal("34.") === 34 && parseDecimal("") === null && parseDecimal("abc") === null, "parseDecimal chuỗi dở / rỗng / sai")

console.log(fail ? `\n${fail} lỗi` : "\nTất cả PASS")
process.exit(fail ? 1 : 0)
