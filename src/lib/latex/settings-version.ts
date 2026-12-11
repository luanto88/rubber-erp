// Ngưỡng kiểm hồ & pH đầu quy định theo phiên bản ngày áp dụng. Thuần (không import supabase).

export type PhDauRuleRow = {
  csr_codes: string[]
  /** pH đầu tối thiểu quy định (nhỏ hơn ⇒ cảnh báo) */
  ph_min: number
  /** pH sau HAS tối thiểu quy định (chỉ CV50/CV60, vd 7,2; NULL nếu không áp dụng) */
  ph_sau_has_min: number | null
  /** Được phép bổ sung NH3 10% khi pH thấp hơn quy định (L/3L = false; 5S, CV50/60 = true) */
  cho_bo_sung_nh3: boolean
  sort_order?: number
}

export type ThresholdVersion = {
  id: string
  ap_dung_tu: string
  ghi_chu: string | null
  drc_lech_max: number
  he_so_lit_kg: number
  qk_lech_pct: number
  lp152_dung_sai: number
  /** Định mức HAS cho CV50/CV60 (kg / tấn quy khô), đổi được theo mùa qua phiên bản ngày áp dụng. */
  has_kg_per_tan: number
  ph_dau_rows: PhDauRuleRow[]
}

export const DEFAULT_PH_DAU_ROWS: PhDauRuleRow[] = [
  { csr_codes: ["L", "3L"], ph_min: 7.0, ph_sau_has_min: null, cho_bo_sung_nh3: false, sort_order: 1 },
  { csr_codes: ["5S"], ph_min: 7.0, ph_sau_has_min: null, cho_bo_sung_nh3: true, sort_order: 2 },
  { csr_codes: ["CV50", "CV60"], ph_min: 7.5, ph_sau_has_min: 7.2, cho_bo_sung_nh3: true, sort_order: 3 },
]

export const DEFAULT_THRESHOLD_VERSION: ThresholdVersion = {
  id: "default",
  ap_dung_tu: "2023-01-01",
  ghi_chu: "Ngưỡng mặc định",
  drc_lech_max: 0.5,
  he_so_lit_kg: 0.882,
  qk_lech_pct: 5,
  lp152_dung_sai: 2,
  has_kg_per_tan: 1.5,
  ph_dau_rows: DEFAULT_PH_DAU_ROWS,
}

/** Tính lượng HAS gợi ý (kg) cho CV50/CV60 từ định mức (kg/tấn) × quy khô (kg). */
export function calcHasKgFromRate(rateKgPerTon: number | null | undefined, quyKhoKg: number | null | undefined): number {
  const rate = Number(rateKgPerTon ?? 0)
  const qk = Number(quyKhoKg ?? 0)
  if (!(rate > 0) || !(qk > 0) || !Number.isFinite(rate) || !Number.isFinite(qk)) return 0
  return Math.round(rate * (qk / 1000) * 1000) / 1000
}

/** Chuẩn hoá mã chủng loại về dạng ngắn không tiền tố CSR/SVR (vd "CSRCV50" ⇒ "CV50", "CSR3L" ⇒ "3L"). */
export function normalizeCsrCode(csr: string | null | undefined): string {
  const raw = String(csr || "").trim().toUpperCase().replace(/\s+/g, "")
  if (!raw) return ""
  return raw.replace(/^(CSR|SVR)/, "")
}

/** Chọn phiên bản ngưỡng hiệu lực cho ngày đánh đông (ap_dung_tu ≤ ngày, mới nhất; trước bản cũ nhất ⇒ bản cũ nhất). */
export function pickThresholdVersion(versions: ThresholdVersion[], ngay: string): ThresholdVersion {
  if (!versions || versions.length === 0) return DEFAULT_THRESHOLD_VERSION
  let best: ThresholdVersion | null = null
  let earliest: ThresholdVersion = versions[0]
  for (const v of versions) {
    if (v.ap_dung_tu < earliest.ap_dung_tu) earliest = v
    if (ngay && v.ap_dung_tu > ngay) continue
    if (!best || v.ap_dung_tu > best.ap_dung_tu) best = v
  }
  return best ?? earliest
}

/** Tra dòng quy định pH đầu (và pH sau HAS) theo chủng loại. */
export function findPhDauRule(version: ThresholdVersion | null | undefined, csr: string | null | undefined): PhDauRuleRow | null {
  if (!version) return null
  const code = normalizeCsrCode(csr)
  if (!code) return null
  for (const r of version.ph_dau_rows || []) {
    if (r.csr_codes.some((c) => normalizeCsrCode(c) === code)) return r
  }
  return null
}

/** Mức pH đầu tối thiểu của chủng loại (null nếu không quy định). */
export function phDauMin(version: ThresholdVersion | null | undefined, csr: string | null | undefined): number | null {
  return findPhDauRule(version, csr)?.ph_min ?? null
}

/** Mức pH sau HAS tối thiểu của chủng loại (null nếu không quy định). */
export function phSauHasMin(version: ThresholdVersion | null | undefined, csr: string | null | undefined): number | null {
  return findPhDauRule(version, csr)?.ph_sau_has_min ?? null
}

const fmtPh = (n: number) => n.toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 2 })

export type PhCheckResult = {
  rule: PhDauRuleRow | null
  min: number | null
  warn: boolean
  hint: string | null
  message: string | null
}

/** Đánh giá pH đầu so với ngưỡng tối thiểu: nhỏ hơn ⇒ cảnh báo vàng (không chặn). */
export function checkPhDau(version: ThresholdVersion | null | undefined, csr: string | null | undefined, phDau: number | null): PhCheckResult {
  const rule = findPhDauRule(version, csr)
  if (!rule) return { rule: null, min: null, warn: false, hint: null, message: null }
  const hint = `Quy định ≥ ${fmtPh(rule.ph_min)}${rule.cho_bo_sung_nh3 ? "" : " (không bổ sung NH3)"}`
  if (phDau == null || !Number.isFinite(phDau)) return { rule, min: rule.ph_min, warn: false, hint, message: null }
  const warn = phDau < rule.ph_min - 1e-9
  const message = warn
    ? rule.cho_bo_sung_nh3
      ? `pH đầu < ${fmtPh(rule.ph_min)} — có thể bổ sung NH3 10%`
      : `pH đầu < ${fmtPh(rule.ph_min)} — không bổ sung NH3`
    : null
  return { rule, min: rule.ph_min, warn, hint, message }
}

/** Đánh giá pH sau HAS (chỉ CV50/CV60) so với ngưỡng tối thiểu: nhỏ hơn ⇒ cảnh báo vàng (không chặn). */
export function checkPhSauHas(version: ThresholdVersion | null | undefined, csr: string | null | undefined, phHas: number | null): PhCheckResult {
  const rule = findPhDauRule(version, csr)
  if (!rule || rule.ph_sau_has_min == null) return { rule, min: null, warn: false, hint: null, message: null }
  const min = rule.ph_sau_has_min
  const hint = `Quy định ≥ ${fmtPh(min)}`
  if (phHas == null || !Number.isFinite(phHas)) return { rule, min, warn: false, hint, message: null }
  const warn = phHas < min - 1e-9
  const message = warn
    ? rule.cho_bo_sung_nh3
      ? `pH sau HAS < ${fmtPh(min)} — có thể bổ sung NH3 10%`
      : `pH sau HAS < ${fmtPh(min)} — không bổ sung NH3`
    : null
  return { rule, min, warn, hint, message }
}

export const PH_MIN_VALID = 1
export const PH_MAX_VALID = 14

/** Kiểm tra giá trị pH nằm trong ngưỡng vật lý hợp lệ 1 – 14. */
export function isValidPh(n: number | null | undefined): boolean {
  return n != null && Number.isFinite(n) && n >= PH_MIN_VALID - 1e-9 && n <= PH_MAX_VALID + 1e-9
}

/** Kiểm tra cặp pH đầu / pH sau HAS: đều thuộc 1–14 và pH sau không cao hơn pH đầu. Trả về lỗi tiếng Việt hoặc null. */
export function validatePhPair(phDau: number | null, phSauHas: number | null): string | null {
  if (phDau != null && !isValidPh(phDau)) return "pH đầu phải trong khoảng 1 – 14."
  if (phSauHas != null && !isValidPh(phSauHas)) return "pH có HAS phải trong khoảng 1 – 14."
  if (phDau != null && phSauHas != null && phSauHas > phDau + 1e-9) {
    return "pH có HAS không được cao hơn pH đầu."
  }
  return null
}

/** Kiểm tra trùng chủng loại giữa các dòng pH đầu (trả về danh sách mã bị lặp). */
export function findDuplicatePhDauCsr(rows: PhDauRuleRow[]): string[] {
  const seen = new Set<string>()
  const dups = new Set<string>()
  for (const r of rows) {
    const rowSeen = new Set<string>()
    for (const raw of r.csr_codes) {
      const code = normalizeCsrCode(raw)
      if (!code) continue
      if (seen.has(code) || rowSeen.has(code)) dups.add(code)
      seen.add(code)
      rowSeen.add(code)
    }
  }
  return [...dups]
}
