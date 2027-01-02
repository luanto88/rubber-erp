// Kiểm tra TSC → DRC + tank-completeness (pH đđ) + hậu tố hồ bằng code thật (sau test 2026-12-13).
// Chạy: node --experimental-strip-types scripts/check-latex-tsc.mjs
import { register } from "node:module"
register("./_ts-alias-hook.mjs", import.meta.url)
const { DEFAULT_THRESHOLD_VERSION, pickTscFactor, readTscFactors, tscGroupOf, tscToDrc } = await import("../src/lib/latex/settings-version.ts")
const { tankMissingFields } = await import("../src/lib/latex/tank-completeness.ts")
const { resolveTankSuffix } = await import("../src/lib/lot-source.ts")
const { toFixedInputText } = await import("../src/lib/latex/num.ts")
const { calcMetaKg, tankQkHoKg } = await import("../src/lib/latex/f04-model.ts")

let fail = 0
const ok = (cond, msg) => { console.log(`${cond ? "PASS" : "FAIL"} ${msg}`); if (!cond) fail++ }

ok(tscToDrc(3.28, 0.9) === 29.52, "Xe 17A: 3,28 g × 0,9 = 29,52%")
ok(tscToDrc(3.28, 0.89) === 29.19, "Xe: 3,28 g × 0,89 = 29,19%")
ok(tscToDrc(2.54, 0.882) === 22.4, "Hồ: 2,54 g × 0,882 = 22,40%")
ok(tscToDrc(0, 0.9) === null && tscToDrc(10.5, 0.9) === null && tscToDrc(null, 0.9) === null, "TSC 0 / > 10 g / trống ⇒ null")
ok(tscGroupOf("") === "nt" && tscGroupOf("TM1") === "tm" && tscGroupOf("gctpk") === "gc", "Nhóm nguồn NT / TM / GC")
const v = { ...DEFAULT_THRESHOLD_VERSION, tsc_he_so: readTscFactors({ tsc_he_so_xe_tm: 0.91, tsc_he_so_ho_gc: 0.87 }) }
ok(pickTscFactor(v, "tm", "xe") === 0.91 && pickTscFactor(v, "nt", "xe") === 0.89 && pickTscFactor(v, "gc", "ho") === 0.87, "Hệ số theo nhóm + loại, thiếu cột ⇒ mặc định")

const base = {
  csr: "CSRCV60", isCv: true,
  trucks: [{ so_xe: "17A", chuyen: 1, kl: 1000, nm: 29.52, qc: 29.4 }],
  batDauRot: "x", soMuong: 2, gioCan1: "y", theTich: 5000, drcHo: 22.4, phDau: 7.6, phHas: 7.2, mooney: 80, cFormic: 6,
  troughs: [{ so_muong: "M1", ma: "1", ph: 5.2 }, { so_muong: "M2", ma: "2", ph: 5.3 }, { so_muong: "Bọt", ma: "", la_bot: true, ph: null }],
  chemKg: { acid_formic: 10, has: 5 },
}
ok(tankMissingFields(base).length === 0, "Đủ thông tin ⇒ không thiếu")
const m1 = tankMissingFields({ ...base, troughs: [{ so_muong: "M1", ma: "1", ph: 5.2 }, { so_muong: "M2", ma: "2", ph: null }] })
ok(m1.length === 1 && m1[0] === "pH đđ M2", "Thiếu pH đđ M2 ⇒ chặn đóng hồ")
const m2 = tankMissingFields({ ...base, tscHoMissing: true, trucks: [{ so_xe: "17A", chuyen: 1, kl: 1000, nm: null, qc: 29 }] })
ok(m2.includes("TSC hồ") && m2.includes("TSC xe 17A c1"), "Thiếu TSC xe / hồ")

const S = [
  { code: "cs", name: "Nội tuyển PEFC", nguon: "NT", chung_nhan: "PEFC CS" },
  { code: "", name: "Nội tuyển không CN", nguon: "NT", chung_nhan: "Non PEFC" },
  { code: "m", name: "Thu mua", nguon: "TM", chung_nhan: "" },
  { code: "gctpk", name: "GC Tân Biên KT", nguon: "GC", chung_nhan: "PEFC CS" },
]
const r1 = resolveTankSuffix("", "PEFC CS", S); ok(r1.ok && r1.code === "cs", "Hồ NT · PEFC CS ⇒ cs")
const r2 = resolveTankSuffix("", "Không", S); ok(r2.ok && r2.code === "", "Hồ NT · Không ⇒ trống")
const r3 = resolveTankSuffix("TM", "PEFC CS", S); ok(r3.ok && r3.code === "m", "Hồ TM ⇒ m")
const r4 = resolveTankSuffix("GCTPK", "PEFC CS", S); ok(r4.ok && r4.code === "gctpk", "Hồ GCTPK ⇒ gctpk")
ok(!resolveTankSuffix("GCCPK", "", S).ok, "Mã GC chưa có hậu tố ⇒ lỗi")
ok(!resolveTankSuffix("", "PEFC CS", [...S, { code: "x", nguon: "NT", chung_nhan: "PEFC CS" }]).ok, "2 hậu tố cùng nguồn + chứng nhận ⇒ lỗi")

// Định dạng xx,xx + QK hồ + Meta (2026-12-14)
ok(toFixedInputText(8, 2) === "8,00" && toFixedInputText(29.5, 2) === "29,50" && toFixedInputText(5.3, 2) === "5,30", "Định dạng 8,00 · 29,50 · 5,30")
ok(toFixedInputText(null, 2) === "", "Trống ⇒ chuỗi rỗng")
ok(tankQkHoKg({ theTichLit: 50000, tscHoG: 2.54, drcHoPct: 22.4, heSoLitKg: 0.882 }) === 11200, "QK hồ có TSC = 50.000 × 22,40% = 11.200 (không nhân hệ số lần 2)")
ok(tankQkHoKg({ theTichLit: 50000, tscHoG: null, drcHoPct: 22.4, heSoLitKg: 0.882 }) === 9878.4, "Hồ cũ DRC thẳng = × 0,882 = 9.878,40")
ok(tankQkHoKg({ theTichLit: null, tscHoG: 2.5, drcHoPct: 22, heSoLitKg: 0.882 }) === null, "Thiếu thể tích ⇒ null")
ok(calcMetaKg(0.1, 12000) === 1.2 && calcMetaKg(0, 12000) === 0 && calcMetaKg(0.1, 0) === 0, "Meta 0,1 kg/t × 12 t = 1,20 kg")

console.log(fail === 0 ? "\nTẤT CẢ ĐẠT" : `\n${fail} LỖI`)
process.exit(fail ? 1 : 0)
