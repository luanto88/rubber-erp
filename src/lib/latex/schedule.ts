// Dây chuyền Mủ nước — tính giờ rót mương & giờ cán (hàm thuần, dùng chung giao diện + script kiểm).
// Rót: lưu lượng giảm dần khi mực hồ hạ (xả đáy Torricelli, α = 0,25) ⇒ mương sau rót lâu hơn mương trước.
// Cán: bắt đầu từ giờ cán mương 1, mỗi mương mất (quy khô mương / công suất) giờ.

export const POUR_ALPHA = 0.25
/** Hồ tự sang "Đang sản xuất" trước giờ cán mương 1 bao nhiêu giờ. */
export const START_BEFORE_CUT_HOURS = 2
/** Khuấy (CV50/CV60) hoặc lắng (L/3L/5S…): 30 giây / 1.000 lít. */
export const STIR_SECONDS_PER_1000L = 30

const MINUTE = 60_000

/** Thời lượng rót từng mương (phút), tăng dần, tổng đúng bằng `totalMinutes`. */
export function pourDurations(totalMinutes: number, n: number, alpha = POUR_ALPHA): number[] {
  if (!(n >= 1) || !Number.isFinite(totalMinutes) || totalMinutes <= 0) return Array.from({ length: Math.max(0, Math.floor(n)) }, () => 0)
  const N = Math.floor(n)
  const w: number[] = []
  for (let k = 1; k <= N; k++) w.push(Math.sqrt(N - k + 1 + alpha * N) - Math.sqrt(N - k + alpha * N))
  const sum = w.reduce((a, b) => a + b, 0)
  const out = w.map((x) => (totalMinutes * x) / sum)
  // dồn sai số làm tròn vào mương cuối để tổng khớp tuyệt đối
  const diff = totalMinutes - out.reduce((a, b) => a + b, 0)
  out[N - 1] += diff
  return out
}

export type TroughPlan = {
  so_muong: string
  la_bot: boolean
  thoi_luong_rot_phut: number | null
  gio_danh_dong: string | null
  kl_uoc_tinh_kg: number | null
  gio_can_du_kien: string | null
  /** Thời gian thành thục (giờ) = giờ cán dự kiến − giờ đánh đông */
  tg_thanh_thuc_gio: number | null
}

export type TroughScheduleInput = {
  batDauRot: string | null
  ketThucRot: string | null
  soMuong: number
  quyKhoKg: number
  gioCan1: string | null
  congSuatTanGio: number | null
}

const toMs = (iso: string | null) => {
  if (!iso) return null
  const t = new Date(iso).getTime()
  return Number.isFinite(t) ? t : null
}
const toIso = (ms: number) => new Date(Math.round(ms)).toISOString()

/** Lịch mương M1..MN (+ dòng "Bọt" cuối). Thiếu dữ liệu ⇒ các cột giờ để null. */
export function troughSchedule(input: TroughScheduleInput): TroughPlan[] {
  const N = Math.max(0, Math.floor(input.soMuong || 0))
  const start = toMs(input.batDauRot)
  const end = toMs(input.ketThucRot)
  const cut1 = toMs(input.gioCan1)
  const durations = start != null && end != null && end > start ? pourDurations((end - start) / MINUTE, N) : null
  const klMuong = N > 0 && input.quyKhoKg > 0 ? input.quyKhoKg / N : null
  const stepMs = klMuong != null && input.congSuatTanGio && input.congSuatTanGio > 0 ? (klMuong / 1000 / input.congSuatTanGio) * 3_600_000 : null

  const rows: TroughPlan[] = []
  let cursor = start
  for (let k = 1; k <= N; k++) {
    const dur = durations ? durations[k - 1] : null
    const pourAt = durations && cursor != null ? cursor : null
    if (durations && cursor != null && dur != null) cursor += dur * MINUTE
    const cutAt = cut1 != null ? (k === 1 ? cut1 : stepMs != null ? cut1 + (k - 1) * stepMs : null) : null
    rows.push({
      so_muong: `M${k}`,
      la_bot: false,
      thoi_luong_rot_phut: dur != null ? Math.round(dur * 10) / 10 : null,
      gio_danh_dong: pourAt != null ? toIso(pourAt) : null,
      kl_uoc_tinh_kg: klMuong != null ? Math.round(klMuong * 100) / 100 : null,
      gio_can_du_kien: cutAt != null ? toIso(cutAt) : null,
      tg_thanh_thuc_gio: cutAt != null && pourAt != null ? Math.round(((cutAt - pourAt) / 3_600_000) * 100) / 100 : null,
    })
  }
  if (N > 0) {
    rows.push({ so_muong: "Bọt", la_bot: true, thoi_luong_rot_phut: null, gio_danh_dong: null, kl_uoc_tinh_kg: null, gio_can_du_kien: null, tg_thanh_thuc_gio: null })
  }
  return rows
}

/** Thời điểm hồ tự chuyển Đang sản xuất. */
export function productionStartAt(gioCan1: string | null): string | null {
  const t = toMs(gioCan1)
  return t == null ? null : toIso(t - START_BEFORE_CUT_HOURS * 3_600_000)
}

/** Thời gian khuấy / lắng (phút) theo thể tích hồ. */
export function stirMinutes(theTichLit: number | null | undefined): number | null {
  if (!theTichLit || theTichLit <= 0) return null
  return Math.round(((theTichLit / 1000) * STIR_SECONDS_PER_1000L) / 60 * 10) / 10
}

/** CV50/CV60 khuấy; L / 3L / 5 / 5S / 10L lắng. */
export function isCvGrade(csr: string | null | undefined): boolean {
  return /CV\s*\d+/i.test(String(csr || ""))
}
