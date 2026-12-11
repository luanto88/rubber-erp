// Kiểm tra hồi quy tuyến tính LP152 trên số liệu seed ảnh 60NT (24 điểm, gồm 3 điểm 0) và 60TM (15 điểm).
// Chạy: node --experimental-strip-types scripts/check-latex-regression.mjs
import { fitLinearRegression, lp152CsrCode, lp152NguonCode, visChemCode } from "../src/lib/latex/regression.ts"

let fail = 0
const ok = (cond, msg) => { console.log(`${cond ? "PASS" : "FAIL"} ${msg}`); if (!cond) fail++ }

const seed60NT = [
  [60.0, 0.0], [60.5, 0.0], [61.0, 0.0], [61.5, 40.0], [62.0, 67.5], [62.5, 68.8],
  [63.0, 77.0], [63.5, 85.0], [64.0, 87.2], [64.5, 94.3], [65.0, 100.0], [65.5, 100.0],
  [66.0, 110.8], [66.5, 113.8], [67.0, 120.0], [67.5, 130.0], [68.0, 133.0], [68.5, 145.3],
  [69.0, 140.0], [69.5, 151.3], [70.0, 153.0], [71.0, 167.5], [71.5, 180.0], [72.0, 175.0],
].map(([x, y]) => ({ x, y }))

const seed60TM = [
  [64.5, 85.0], [68.0, 121.0], [68.5, 125.0], [69.0, 131.7], [69.5, 135.3],
  [70.0, 138.9], [70.5, 139.9], [71.0, 143.3], [71.5, 144.0], [72.0, 145.0],
  [72.5, 152.6], [73.0, 156.0], [73.5, 159.3], [74.0, 155.0], [74.5, 162.0],
].map(([x, y]) => ({ x, y }))

const seed50NT = [[60.5, 151.0], [61.5, 165.0]].map(([x, y]) => ({ x, y }))

ok(lp152CsrCode("CSRCV50") === "CV50" && lp152CsrCode("CV60") === "CV60" && lp152CsrCode("CSRL") === null, "lp152CsrCode chuẩn hoá CV50/CV60")
ok(lp152NguonCode("") === "NT" && lp152NguonCode("GC") === "NT" && lp152NguonCode("GC-01") === "NT" && lp152NguonCode("TM12") === "TM", "lp152NguonCode: GC dùng chung NT, TM* ⇒ TM")
ok(visChemCode("PR0015") === "PR0015" && visChemCode("pr0015") === "PR0015" && visChemCode("LP152") === "LP152" && visChemCode(null) === "LP152", "visChemCode tách riêng PR0015 và LP152")

ok(fitLinearRegression(seed50NT) === null, "50NT chỉ có 2 điểm ⇒ chưa đủ 3 điểm để hồi quy")

const r60nt = fitLinearRegression(seed60NT)
ok(r60nt !== null && r60nt.n === 24 && r60nt.a > 12 && r60nt.a < 18 && r60nt.r2 > 0.92, `60NT (24 điểm, giữ điểm 0): ${r60nt?.equation}, R²=${r60nt?.r2.toFixed(4)}`)
ok(r60nt !== null && r60nt.predict(70.5) > 150 && r60nt.predict(70.5) < 175, `60NT dự đoán Mooney 70,5 ⇒ ${r60nt?.predict(70.5)} g/tấn`)
ok(r60nt !== null && r60nt.predict(55) === 0, "dự đoán vùng thấp bị âm ⇒ kẹp về 0 g/tấn")

const r60tm = fitLinearRegression(seed60TM)
ok(r60tm !== null && r60tm.n === 15 && r60tm.a > 5 && r60tm.a < 10 && r60tm.r2 > 0.94, `60TM (15 điểm): ${r60tm?.equation}, R²=${r60tm?.r2.toFixed(4)}`)
ok(r60tm !== null && r60tm.predict(66) > 95 && r60tm.predict(66) < 115, `60TM dự đoán Mooney 66 ⇒ ${r60tm?.predict(66)} g/tấn`)

console.log(fail ? `\n${fail} lỗi` : "\nTất cả PASS")
process.exit(fail ? 1 : 0)
