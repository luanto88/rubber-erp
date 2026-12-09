// Parem cấp 1 — tra pH đánh đông theo thời gian thành thục, C% acid formic theo pH hồ. Thuần (không import supabase).

export type ParemGroup = "L" | "CV"

export type ParemPhRow = { nhom: ParemGroup; tgtt_tu: number; tgtt_den: number | null; ph_dd: number; sort_order?: number }
export type ParemFormicRow = { nhom: ParemGroup; ph_tu: number; ph_den: number | null; c_pct: number; sort_order?: number }

export type ParemVersion = {
  id: string
  ap_dung_tu: string
  ghi_chu: string | null
  drc_muc_tieu_l: number
  drc_muc_tieu_cv: number
  drc_dung_sai: number
  ph_dung_sai: number
  tgtt_dung_sai_gio: number
  formic_dung_sai: number
  ph_rows: ParemPhRow[]
  formic_rows: ParemFormicRow[]
}

/** CV50/CV60 ⇒ CV; L, 3L, 5, 5S và còn lại ⇒ L. Chưa chọn CSR ⇒ null. */
export function paremGroup(csr: string | null | undefined): ParemGroup | null {
  if (!csr || !String(csr).trim()) return null
  return /CV\s*\d+/i.test(String(csr)) ? "CV" : "L"
}

/** Phiên bản hiệu lực cho ngày đánh đông (áp dụng từ ≤ ngày, mới nhất). */
export function pickParemVersion(versions: ParemVersion[], ngay: string): ParemVersion | null {
  let best: ParemVersion | null = null
  for (const v of versions) {
    if (v.ap_dung_tu > ngay) continue
    if (!best || v.ap_dung_tu > best.ap_dung_tu) best = v
  }
  return best
}

/**
 * pH đánh đông dự kiến theo thời gian thành thục (giờ). Nằm trong khoảng ⇒ đúng dòng; rơi vào khe giữa 2 khoảng
 * (vd 5,5 giờ giữa 4–5 và 6–8) ⇒ khoảng gần nhất nếu cách ≤ dung sai TGTT; ngoài bảng xa hơn ⇒ null.
 */
export function paremPh(version: ParemVersion | null, tgttGio: number | null, group: ParemGroup | null): number | null {
  if (!version || !group || tgttGio == null || !Number.isFinite(tgttGio)) return null
  const rows = version.ph_rows.filter((r) => r.nhom === group)
  let best: { d: number; ph: number } | null = null
  for (const r of rows) {
    const hi = r.tgtt_den ?? Infinity
    const d = tgttGio < r.tgtt_tu ? r.tgtt_tu - tgttGio : tgttGio > hi ? tgttGio - hi : 0
    if (d === 0) return r.ph_dd
    if (!best || d < best.d) best = { d, ph: r.ph_dd }
  }
  return best && best.d <= version.tgtt_dung_sai_gio ? best.ph : null
}

/** C% acid formic 85% theo pH hồ trước đánh đông (CV: pH có HAS, nhóm L: pH đầu). Biên thuộc khoảng sau. */
export function paremFormic(version: ParemVersion | null, ph: number | null, group: ParemGroup | null): number | null {
  if (!version || !group || ph == null || !Number.isFinite(ph)) return null
  for (const r of version.formic_rows.filter((x) => x.nhom === group)) {
    if (ph >= r.ph_tu && (r.ph_den == null || ph < r.ph_den)) return r.c_pct
  }
  return null
}

/** DRC hồ mục tiêu theo nhóm. */
export function paremDrcTarget(version: ParemVersion | null, group: ParemGroup | null): { target: number; tol: number } | null {
  if (!version || !group) return null
  return { target: group === "CV" ? version.drc_muc_tieu_cv : version.drc_muc_tieu_l, tol: version.drc_dung_sai }
}

/** Lệch quá dung sai? (null khi thiếu số). */
export function outOfTol(actual: number | null, expected: number | null, tol: number): boolean | null {
  if (actual == null || expected == null) return null
  return Math.abs(actual - expected) > tol + 1e-9
}
