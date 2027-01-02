// Mô hình dữ liệu & tính Cân đối thành phẩm cho Phiếu tiếp nhận đánh đông F04 (NMCB-QT01-F04).
// File THUẦN (không import server/supabase) — dùng chung cho server action, PDF và UI.

import { sameMainGrade } from "@/lib/ngoai-le"
import type { ChemicalSlotCode } from "./chemicals"

const normCsr = (csr: string | null | undefined): string =>
  String(csr || "").trim().toUpperCase().replace(/\s+/g, "").replace(/^(CSR|SVR)/, "")

export const isCvCsr = (csr: string | null | undefined): boolean => {
  const c = normCsr(csr)
  return c === "CV50" || c === "CV60"
}

export const F04_DOC_CODE = "NMCB-QT01-F04"
export const F04_TITLE = "Phiếu tiếp nhận đánh đông"

export type LatexDayApprovalStatus = "chua_duyet" | "da_duyet_tiep_nhan" | "da_chot_can_doi"

export type LatexDayApproval = {
  id: string
  factory_id: string
  ngay: string
  trang_thai: LatexDayApprovalStatus
  tiep_nhan_by: string | null
  tiep_nhan_ten: string | null
  tiep_nhan_luc: string | null
  can_doi_by: string | null
  can_doi_ten: string | null
  can_doi_luc: string | null
  updated_at: string
}

export type LatexDayApprovalLog = {
  id: string
  ngay: string
  hanh_dong: "duyet_tiep_nhan" | "chot_can_doi" | "huy_tiep_nhan" | "huy_can_doi"
  actor_ten: string
  ly_do: string | null
  created_at: string
}

export type F04TruckItem = {
  so_xe: string
  chuyen: number
  nguon_goc: string
  doi: number[]
  khoi_luong_kg: number
  /** Gam còn lại sau đốt 10 g (NULL = dữ liệu cũ nhập thẳng DRC). */
  tsc_nm_g: number | null
  drc_nha_may_pct: number | null
  drc_qlcl_pct: number | null
  quy_kho_nm_kg: number
  quy_kho_qlcl_kg: number
  nh3_cap_xe_kg: number
}

export type F04TroughItem = {
  so_muong: string
  ma_muong: string | null
  la_bot: boolean
  ph_danh_dong: number | null
  gio_danh_dong: string | null
  tg_thanh_thuc_gio: number | null
  gio_can_du_kien: string | null
  gio_can_thuc_te: string | null
  kl_uoc_tinh_kg: number | null
  ghi_chu: string | null
}

export type F04ChemicalItem = {
  slot_code: ChemicalSlotCode
  item_code: string
  item_name: string
  c_pct: number | null
  cap_xe_kg: number
  do_ho_kg: number
  su_dung_kg: number
  lo_hc: string | null
  bq_kg_per_tan: number | null
}

export type F04TankData = {
  tank_id: string
  ngan_id: string
  ma_ho: string
  vi_tri: string
  ngay_danh_dong: string
  trang_thai: string
  csr_du_kien: string | null
  nguon_goc: string
  chung_nhan: string | null
  the_tich_lit: number | null
  /** Gam còn lại sau đốt 10 g mủ hồ (NULL = dữ liệu cũ). */
  tsc_ho_g: number | null
  drc_ho_pct: number | null
  c_formic_pct: number | null
  ph_dau: number | null
  ph_co_has: number | null
  tg_khuay_phut: number | null
  tg_lang_phut: number | null
  mooney_test_nhanh: number | null
  /** Hóa chất cắt mạch (PR0015 / LP152) — in đầy đủ trên bản cứng ISO F04 (Phương án A). */
  cat_mach_code: "LP152" | "PR0015"
  cat_mach_g_per_tan: number | null
  nhiet_do_dau_1: number | null
  nhiet_do_dau_2: number | null
  thoi_gian_say_phut: number | null
  ghi_chu: string | null
  he_so_lit_kg: number
  quy_kho_ho_kg: number
  tong_tuoi_kg: number
  quy_kho_nm_kg: number
  quy_kho_qlcl_kg: number
  drc_nm_bq: number | null
  drc_qlcl_bq: number | null
  trucks: F04TruckItem[]
  troughs: F04TroughItem[]
  chemicals: F04ChemicalItem[]
}

export type F04BalanceRow = {
  tank_id: string
  ngan_id: string
  ma_ho: string
  csr_du_kien: string | null
  nguon_goc: string
  chung_nhan: string | null
  trang_thai: string
  qk_nm_kg: number
  qk_qlcl_kg: number
  drc_nm_bq: number | null
  drc_qlcl_bq: number | null
  chenh_drc: number | null
  tp_chinh_pham_kg: number
  tp_ha_cap_kg: number
  tp_tong_kg: number
  thu_hoi_nm_pct: number | null
  thu_hoi_qlcl_pct: number | null
  cho_ra_lo: boolean
  lot_codes: string[]
}

export type F04BalanceTotals = {
  qk_nm_kg: number
  qk_qlcl_kg: number
  tp_chinh_pham_kg: number
  tp_ha_cap_kg: number
  tp_tong_kg: number
  thu_hoi_nm_pct: number | null
  thu_hoi_qlcl_pct: number | null
}

export type F04DayData = {
  ngay: string
  factoryName: string
  tanks: F04TankData[]
  balances: F04BalanceRow[]
  totals: F04BalanceTotals
  approval: LatexDayApproval | null
  logs: LatexDayApprovalLog[]
  allClosed: boolean
  allProduced: boolean
}

const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * Phân loại lô thành phẩm của hồ là Chính phẩm hay Hạ cấp/bọt (Phương án A):
 * - Ghi chú lô có "bọt" / "bot" ⇒ Hạ cấp / bọt
 * - Có KQKN rớt hạng (đạt hạng kết thúc RH hoặc không đạt hoặc khác hạng dự kiến) ⇒ Hạ cấp / bọt
 * - Chủng loại lô khác dòng với `csr_du_kien` của hồ, hoặc CSR5 / ngoại lệ ⇒ Hạ cấp / bọt. L ↔ 3L, CV50 ↔ CV60 đều là chính phẩm
 */
export function classifyTankLotGrade(input: {
  csrDuKien: string | null | undefined
  lotCsr: string | null | undefined
  lotGhiChu?: string | null
  qcDatHang?: string | null
  qcTrangThai?: string | null
}): "chinh_pham" | "ha_cap" {
  const note = String(input.lotGhiChu || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
  if (/\bbot\b/.test(note) || note.includes("ha cap")) return "ha_cap"

  const expected = normCsr(input.csrDuKien)
  const qcDat = String(input.qcDatHang || "").trim().toUpperCase()
  const qcSt = String(input.qcTrangThai || "").trim().toLowerCase()
  if (qcDat.endsWith("RH") || qcSt === "khong_dat") return "ha_cap"
  if (qcDat && expected) {
    const qcNorm = normCsr(qcDat)
    if (qcNorm && qcNorm !== expected && !sameMainGrade(qcNorm, expected)) return "ha_cap"
  }

  const lotNorm = normCsr(input.lotCsr)
  if (expected && lotNorm && lotNorm !== expected && !sameMainGrade(lotNorm, expected)) return "ha_cap"

  return "chinh_pham"
}

/** Tính thời gian khuấy (CV) hoặc lắng (L/3L/5S) từ thể tích hồ (30 giây / 1.000 lít). */
export function tankStirRestMinutes(csr: string | null | undefined, theTichLit: number | null | undefined): {
  khuay: number | null
  lang: number | null
} {
  const v = Number(theTichLit)
  if (!(v > 0) || !Number.isFinite(v)) return { khuay: null, lang: null }
  const m = Math.round((v / 1000) * 0.5 * 10) / 10
  return isCvCsr(csr) ? { khuay: m, lang: null } : { khuay: null, lang: m }
}

/**
 * Quy khô hồ (kg) — nguồn DUY NHẤT (form, F04, F14, PDF):
 * - Hồ có TSC: DRC hồ đã nhân hệ số hồ (0,882) ⇒ QK = lít × DRC / 100 (không nhân hệ số lít → kg lần 2).
 * - Hồ cũ nhập thẳng DRC (không TSC): QK = lít × DRC / 100 × hệ số lít → kg.
 * Thiếu thể tích / DRC ⇒ null.
 */
export function tankQkHoKg(input: {
  theTichLit: number | null | undefined
  tscHoG: number | null | undefined
  drcHoPct: number | null | undefined
  heSoLitKg: number | null | undefined
}): number | null {
  const v = Number(input.theTichLit)
  const drc = Number(input.drcHoPct)
  if (input.theTichLit == null || input.drcHoPct == null || !(v > 0) || !(drc > 0) || !Number.isFinite(v) || !Number.isFinite(drc)) return null
  const hasTsc = input.tscHoG != null && Number(input.tscHoG) > 0
  if (hasTsc) return r2((v * drc) / 100)
  const k = Number(input.heSoLitKg)
  return r2(((v * drc) / 100) * (Number.isFinite(k) && k > 0 ? k : 1))
}

/** Lượng Meta 10% tự tính (kg) = định mức kg/tấn × QK (kg) / 1000. */
export function calcMetaKg(rateKgPerTan: number | null | undefined, qkKg: number | null | undefined): number {
  const rate = Number(rateKgPerTan ?? 0)
  const qk = Number(qkKg ?? 0)
  if (!(rate > 0) || !(qk > 0) || !Number.isFinite(rate) || !Number.isFinite(qk)) return 0
  return Math.round(rate * (qk / 1000) * 1000) / 1000
}

/**
 * @deprecated Dùng tankQkHoKg. Tính Quy khô hồ (kg) = Thể tích (lít) × DRC hồ (%) / 100 × hệ số lít/kg;
 * nếu chưa nhập thể tích hoặc DRC hồ thì fallback về QK NM (tổng các xe).
 */
export function calcTankQkHoKg(
  theTichLit: number | null | undefined,
  drcHoPct: number | null | undefined,
  heSoLitKg: number | null | undefined,
  fallbackQkNmKg: number,
): number {
  const v = Number(theTichLit)
  const drc = Number(drcHoPct)
  const k = Number(heSoLitKg)
  if (Number.isFinite(v) && v > 0 && Number.isFinite(drc) && drc > 0 && Number.isFinite(k) && k > 0) {
    return r2(v * (drc / 100) * k)
  }
  return r2(fallbackQkNmKg || 0)
}

/**
 * Nhãn cột Nguồn gốc từng xe mủ trên phiếu F04:
 * - Thu mua (TM* hoặc doi chỉ gồm 0): "TM" (hoặc đúng mã TM...)
 * - Gia công (GC*): giữ đúng mã nguồn gốc chuyến (vd "GCTBK")
 * - Nông trường: in số Đội của xe (vd "1", "2", "1, 2")
 */
export function formatF04TruckOrigin(input: { nguon_goc?: string | null; doi?: number[] | null }): string {
  const raw = String(input.nguon_goc || "").trim()
  const upper = raw.toUpperCase()
  if (upper.startsWith("TM")) return raw
  if (upper.startsWith("GC")) return raw

  const doiList = Array.isArray(input.doi)
    ? input.doi.map((d) => Number(d)).filter((d) => Number.isFinite(d))
    : []
  const teams = [...new Set(doiList.filter((d) => d > 0))].sort((a, b) => a - b)
  if (doiList.length > 0 && teams.length === 0 && doiList.includes(0) && (!raw || upper === "NT")) {
    return "TM"
  }
  if (teams.length > 0) return teams.join(", ")
  if (raw) return raw
  return "NT"
}

/** Tổng hợp bảng Cân đối thành phẩm cho 1 ngày đánh đông. */
export function summarizeF04Balances(rows: F04BalanceRow[]): F04BalanceTotals {
  const qk_nm_kg = r2(rows.reduce((s, r) => s + r.qk_nm_kg, 0))
  const qk_qlcl_kg = r2(rows.reduce((s, r) => s + r.qk_qlcl_kg, 0))
  const tp_chinh_pham_kg = r2(rows.reduce((s, r) => s + r.tp_chinh_pham_kg, 0))
  const tp_ha_cap_kg = r2(rows.reduce((s, r) => s + r.tp_ha_cap_kg, 0))
  const tp_tong_kg = r2(tp_chinh_pham_kg + tp_ha_cap_kg)
  return {
    qk_nm_kg,
    qk_qlcl_kg,
    tp_chinh_pham_kg,
    tp_ha_cap_kg,
    tp_tong_kg,
    thu_hoi_nm_pct: qk_nm_kg > 0 ? r2((tp_tong_kg / qk_nm_kg) * 100) : null,
    thu_hoi_qlcl_pct: qk_qlcl_kg > 0 ? r2((tp_tong_kg / qk_qlcl_kg) * 100) : null,
  }
}

export function f04PdfFileName(ngay: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ngay)
  const d = m ? `${m[3]}-${m[2]}-${m[1]}` : ngay
  return `${F04_DOC_CODE} ngay ${d}.pdf`
}

export function f04CodeForDay(ngay: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ngay)
  return m ? `F04-${m[3]}${m[2]}${m[1].slice(-2)}` : `F04-${ngay}`
}
