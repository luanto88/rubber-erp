// Kiểm hàm tính giờ mương Mủ nước (src/lib/latex/schedule.ts) bằng code thật.
// Chạy: node --experimental-strip-types scripts/check-latex-schedule.mjs
import { pourDurations, troughSchedule, productionStartAt, stirMinutes } from "../src/lib/latex/schedule.ts"

let fail = 0
const ok = (cond, msg) => { console.log(`${cond ? "PASS" : "FAIL"} ${msg}`); if (!cond) fail++ }
const close = (a, b, eps = 1e-6) => Math.abs(a - b) < eps

const d = pourDurations(120, 10)
ok(close(d.reduce((a, b) => a + b, 0), 120), "Σ thời lượng rót = 120 phút")
ok(d.every((x, i) => i === 0 || x > d[i - 1]), "thời lượng rót tăng dần")
ok(d[9] / d[0] > 1.6 && d[9] / d[0] < 2.6, `mương cuối ≈ 2 × mương đầu (${(d[9] / d[0]).toFixed(2)})`)

const rows = troughSchedule({
  batDauRot: "2026-12-01T07:00:00.000Z", ketThucRot: "2026-12-01T09:00:00.000Z",
  soMuong: 10, quyKhoKg: 10000, gioCan1: "2026-12-01T22:00:00.000Z", congSuatTanGio: 2,
})
ok(rows.length === 11 && rows[10].la_bot, "10 mương + dòng Bọt")
ok(rows[0].gio_danh_dong === "2026-12-01T07:00:00.000Z", "M1 bắt đầu đúng giờ rót")
const endLast = new Date(rows[9].gio_danh_dong).getTime() + rows[9].thoi_luong_rot_phut * 60000
ok(Math.abs(endLast - new Date("2026-12-01T09:00:00.000Z").getTime()) < 60000, "M10 kết thúc ≈ giờ kết thúc rót")
const step = new Date(rows[1].gio_can_du_kien).getTime() - new Date(rows[0].gio_can_du_kien).getTime()
ok(step === 30 * 60000, "10 t / 10 mương / 2 t/giờ ⇒ bước cán 30 phút")
ok(rows[0].kl_uoc_tinh_kg === 1000, "KL mỗi mương 1.000 kg")
ok(close(rows[0].tg_thanh_thuc_gio, 15), "M1 thành thục 15 giờ")
ok(productionStartAt("2026-12-01T22:00:00.000Z") === "2026-12-01T20:00:00.000Z", "Đang SX lúc giờ cán − 2h")
ok(stirMinutes(10000) === 5, "10.000 lít ⇒ khuấy 5 phút")

const one = troughSchedule({ batDauRot: "2026-12-01T07:00:00.000Z", ketThucRot: "2026-12-01T07:30:00.000Z", soMuong: 1, quyKhoKg: 3000, gioCan1: null, congSuatTanGio: 2 })
ok(one.length === 2 && one[0].thoi_luong_rot_phut === 30 && one[0].gio_can_du_kien === null, "N = 1, thiếu giờ cán")
const zero = troughSchedule({ batDauRot: "2026-12-01T07:00:00.000Z", ketThucRot: "2026-12-01T07:00:00.000Z", soMuong: 3, quyKhoKg: 3000, gioCan1: null, congSuatTanGio: null })
ok(zero.length === 4 && zero[0].gio_danh_dong === null, "D = 0 ⇒ không tính giờ rót")
ok(troughSchedule({ batDauRot: null, ketThucRot: null, soMuong: 0, quyKhoKg: 0, gioCan1: null, congSuatTanGio: null }).length === 0, "N = 0 ⇒ rỗng")

console.log(fail ? `\n${fail} lỗi` : "\nTất cả PASS")
process.exit(fail ? 1 : 0)
