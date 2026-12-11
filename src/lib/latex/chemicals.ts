// Hóa chất tổ đánh đông & quy đổi NH3 cấp xe (thuần — không import supabase).

export type ChemicalSlotCode = "acid_formic" | "nh3_10" | "meta_10" | "has" | "lp152"

export type ChemicalSlotConfig = {
  id: string
  slot_code: ChemicalSlotCode
  label: string
  default_item_id: string | null
  alt_item_ids: string[]
  default_c_pct: number | null
  default_open: boolean
  cv_only: boolean
  sort_order: number
}

export type LatexChemicalConfig = {
  chem_warehouse_id: string | null
  slots: ChemicalSlotConfig[]
}

export type TankChemicalRow = {
  id?: string
  slot_code: ChemicalSlotCode
  item_id: string
  c_pct: number | null
  su_dung_kg: number
  do_ho_kg: number
  cap_xe_kg: number
  lo_hc: string | null
  issue_doc_id?: string | null
  sort_order?: number
}

export const SLOT_ORDER: ChemicalSlotCode[] = ["acid_formic", "nh3_10", "meta_10", "has", "lp152"]

export const DEFAULT_CHEMICAL_SLOTS: Omit<ChemicalSlotConfig, "id">[] = [
  { slot_code: "acid_formic", label: "Acid formic", default_item_id: null, alt_item_ids: [], default_c_pct: null, default_open: true, cv_only: false, sort_order: 1 },
  { slot_code: "nh3_10", label: "Amoniac NH3 10%", default_item_id: null, alt_item_ids: [], default_c_pct: 10, default_open: true, cv_only: false, sort_order: 2 },
  { slot_code: "meta_10", label: "Metabisulfit (Meta) 10%", default_item_id: null, alt_item_ids: [], default_c_pct: 10, default_open: true, cv_only: false, sort_order: 3 },
  { slot_code: "has", label: "HAS", default_item_id: null, alt_item_ids: [], default_c_pct: null, default_open: true, cv_only: true, sort_order: 4 },
  { slot_code: "lp152", label: "Ổn định độ nhớt", default_item_id: null, alt_item_ids: [], default_c_pct: null, default_open: false, cv_only: true, sort_order: 5 },
]

export const round3 = (n: number) => Math.round(n * 1000) / 1000

/**
 * Quy đổi lượng NH3 cấp cho xe (ở nồng độ cPct%) về nồng độ chuẩn (mặc định 10%).
 * Ví dụ: 20 (lít/kg) × 5% / 10% = 10 (quy 10%).
 */
export function convertNh3ToStandard(qty: number | null | undefined, cPct: number | null | undefined, stdCPct = 10): number {
  const q = Number(qty || 0)
  if (!(q > 0) || !Number.isFinite(q)) return 0
  const std = stdCPct > 0 ? stdCPct : 10
  const c = cPct != null && Number.isFinite(cPct) && cPct > 0 ? cPct : std
  return round3((q * c) / std)
}

/**
 * Quy ngược lượng NH3 quy chuẩn (10%) về lượng dung dịch thực ở nồng độ cPct% (dùng cho cột Trả lại theo C% cấp).
 * Ví dụ: dư 2 (quy 10%) ở C% cấp 5% ⇒ 4 (lít/kg 5%).
 */
export function convertNh3FromStandard(stdQty: number | null | undefined, cPct: number | null | undefined, stdCPct = 10): number {
  const q = Number(stdQty || 0)
  if (!(q > 0) || !Number.isFinite(q)) return 0
  const std = stdCPct > 0 ? stdCPct : 10
  const c = cPct != null && Number.isFinite(cPct) && cPct > 0 ? cPct : std
  return round3((q * std) / c)
}

/** Tính lượng LP152 (kg) từ liều g/tấn × QK hồ (kg): (g/tấn × QK_kg / 1000) / 1000 = g/tấn × QK_kg / 1_000_000. */
export function lp152KgFromDose(doseGPerTon: number | null | undefined, quyKhoKg: number | null | undefined): number {
  const d = Number(doseGPerTon || 0)
  const qk = Number(quyKhoKg || 0)
  if (!(d > 0) || !(qk > 0) || !Number.isFinite(d) || !Number.isFinite(qk)) return 0
  return round3((d * (qk / 1000)) / 1000)
}

/** Lượng LP152 theo đơn vị gam (để hiển thị trực quan cạnh kg). */
export function lp152GramFromDose(doseGPerTon: number | null | undefined, quyKhoKg: number | null | undefined): number {
  const d = Number(doseGPerTon || 0)
  const qk = Number(quyKhoKg || 0)
  if (!(d > 0) || !(qk > 0) || !Number.isFinite(d) || !Number.isFinite(qk)) return 0
  return Math.round(d * (qk / 1000) * 10) / 10
}

/** Bình quân tiêu hao hóa chất (kg / tấn QK). */
export function chemAvgKgPerTon(usedKg: number, quyKhoKg: number): number | null {
  if (!(usedKg > 0) || !(quyKhoKg > 0)) return null
  return Math.round((usedKg / (quyKhoKg / 1000)) * 1000) / 1000
}

/**
 * Kiểm tra nhu cầu cộng dồn theo mã vật tư so với tồn khả dụng tại KDD
 * (đã cộng hoàn lại phần phiếu X-HO cũ của chính hồ nếu đang sửa).
 */
export function findChemicalShortages(
  lines: { item_id: string; su_dung_kg: number; label?: string }[],
  availableByItem: Map<string, number>,
): { item_id: string; need: number; available: number }[] {
  const needMap = new Map<string, number>()
  for (const l of lines) {
    if (!l.item_id || !(l.su_dung_kg > 0)) continue
    needMap.set(l.item_id, round3((needMap.get(l.item_id) || 0) + l.su_dung_kg))
  }
  const shortages: { item_id: string; need: number; available: number }[] = []
  for (const [item_id, need] of needMap.entries()) {
    const available = round3(availableByItem.get(item_id) || 0)
    if (need > available + 1e-6) shortages.push({ item_id, need, available })
  }
  return shortages
}
