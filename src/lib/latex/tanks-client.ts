// Hồ hỗn hợp Mủ nước — đọc / ghi phía trình duyệt. Ghi CHỈ qua RPC (migration 20261251 + 20261252 + 20261255).
import { supabase } from "@/lib/supabase"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { loadDispatchTripsByDateRange, type StorageTripItem } from "@/lib/storage-detail"
import { loadLatestProcessParam, type LatestProcessParam } from "@/lib/process-latest"
import { parseVehicleCode } from "@/app/dashboard/output/_components/output-types"
import { normalizeLotCode, resolveEffectiveQcResults, type QcResultRow } from "@/lib/quality-stats"
import { LINE_MU_NUOC } from "@/lib/storage-status"
import type { LatexDayApproval } from "./f04-model"
import { isCvGrade, type TroughPlan } from "./schedule"
import type { ParemFormicRow, ParemPhRow, ParemVersion } from "./parem"
import {
  DEFAULT_NH3_CAP_LIT,
  DEFAULT_THRESHOLD_VERSION,
  normalizeCsrCode,
  readTscFactors,
  tscFactorColumns,
  type PhDauRuleRow,
  type ThresholdVersion,
} from "./settings-version"
import { lp152CsrCode, lp152NguonCode, visChemCode, type Lp152CsrCode, type Lp152NguonCode, type VisChemCode } from "./regression"
import {
  convertNh3FromStandard,
  convertNh3ToStandard,
  DEFAULT_CHEMICAL_SLOTS,
  round3,
  SLOT_ORDER,
  type ChemicalSlotCode,
  type ChemicalSlotConfig,
  type LatexChemicalConfig,
  type TankChemicalRow,
} from "./chemicals"

export type LatexTank = {
  id: string
  factory_id: string
  ngan_id: string
  ngay_danh_dong: string
  vi_tri: string
  ma_ho: string
  csr_du_kien: string | null
  nguon_goc: string
  chung_nhan?: string | null
  the_tich_lit: number | null
  /** Gam còn lại sau khi đốt 10 g mủ hồ (20261272); NULL = dữ liệu cũ nhập thẳng DRC hồ */
  tsc_ho_g?: number | null
  drc_ho_pct?: number | null
  c_formic_pct?: number | null
  ph_dau: number | null
  ph_co_has: number | null
  mooney_test_nhanh: number | null
  process_param_id: string | null
  nhiet_do_dau_1: number | null
  nhiet_do_dau_2: number | null
  thoi_gian_say: number | null
  cong_suat_tan_gio: number | null
  gio_bat_dau_rot: string | null
  gio_ket_thuc_rot: string | null
  so_muong: number
  gio_can_du_kien_1: string | null
  ghi_chu: string | null
  chem_issue_doc_id?: string | null
  dong_luc: string | null
  hoan_tat_luc: string | null
  created_at: string
  updated_at: string
}

export type LatexTankTruck = {
  id?: string
  trip_ref: string
  ngay: string | null
  so_xe: string | null
  chuyen: number | null
  nguon_goc: string
  khoi_luong_kg: number
  /** Gam còn lại sau khi đốt 10 g mủ (tổ đánh đông, 20261272); DRC NM tự tính theo hệ số */
  tsc_nm_g?: number | null
  drc_nha_may_pct: number | null
  /** DRC QLCL nhập tại hồ — trả về Sản lượng (Mủ nước) */
  drc_qlcl_pct?: number | null
  /** Lượng NH3 (quy 10%, kg) sử dụng cho xe này tại hồ — không vượt NH3 cấp trên Điều xe */
  nh3_cap_xe_kg?: number
  quy_kho_nm_kg?: number | null
  quy_kho_qlcl_kg?: number | null
}

export type LatexTankTrough = Omit<TroughPlan, "tg_thanh_thuc_gio"> & {
  id?: string
  /** Số mương thực tế (vd 7, 12); Bọt được trùng */
  ma_muong?: string | null
  ph_danh_dong: number | null
  gio_can_thuc_te: string | null
  ghi_chu: string | null
}

export type LatexNgan = {
  id: string
  ma_ngan: string
  ten_ngan: string
  loai_nl: string
  chung_nhan?: string | null
  trang_thai: string
  ngay_bd: string | null
  ngay_kt: string | null
  tong_tuoi: number | null
  tong_kho: number | null
  ghi_chu: string | null
  la_ho?: boolean | null
}

export type LatexTankRow = {
  ngan: LatexNgan
  tank: LatexTank | null
  trucks: LatexTankTruck[]
  troughs: LatexTankTrough[]
}

/** Vị trí hồ gợi ý: H{hồ}{lần} — 2 hồ, mỗi hồ tối đa 2 lần/ngày. Cho gõ tay mã khác. */
export const LATEX_TANK_POSITIONS = ["H11", "H12", "H21", "H22"] as const

export type LatexTankOccupancy = {
  /** Hồ khác đã lưu (trừ hồ đang sửa): khoá `ngày|MÃ` để chặn trùng ngay khi nhập. */
  tankKeys: Set<string>
  /** Mã hồ đã từng dùng (gợi ý) ∪ H11/H12/H21/H22, sắp tự nhiên. */
  positions: string[]
  /** Mương thực tế của hồ khác: mã mương → các hồ đang dùng. */
  troughs: Map<string, { maHo: string; ngay: string; trangThai: string }[]>
}

/** Mương còn bận cho hồ ngày `ngay`: hồ khác cùng ngày đánh đông, hoặc hồ khác chưa "Đã sản xuất" (khớp latex_tank_save 20261275). */
export function busyTroughOwner(occ: LatexTankOccupancy | null, ma: string, ngay: string) {
  if (!occ || !ma) return null
  const list = occ.troughs.get(ma.trim().toUpperCase()) || []
  return list.find((x) => x.ngay === ngay || x.trangThai !== "Đã sản xuất") || null
}

/** Tải mã hồ + mương của mọi hồ khác (chặn trùng ngay khi nhập ở form hồ). */
export async function loadLatexTankOccupancy(factoryId: string, excludeTankId?: string | null): Promise<LatexTankOccupancy> {
  type TankLite = { id: string; ma_ho: string | null; vi_tri: string | null; ngay_danh_dong: string; ngans: { trang_thai: string } | { trang_thai: string }[] | null }
  const tanks = await fetchAllPaginated<TankLite>((from, to) =>
    supabase.from("latex_tanks").select("id, ma_ho, vi_tri, ngay_danh_dong, ngans(trang_thai)").eq("factory_id", factoryId)
      .order("ngay_danh_dong", { ascending: false }).order("id").range(from, to),
  )
  const troughRows = await fetchAllPaginated<{ tank_id: string; ma_muong: string | null; la_bot: boolean }>((from, to) =>
    supabase.from("latex_tank_troughs").select("tank_id, ma_muong, la_bot").eq("factory_id", factoryId).order("id").range(from, to),
  )
  const tankKeys = new Set<string>()
  const posSet = new Set<string>(LATEX_TANK_POSITIONS)
  const info = new Map<string, { maHo: string; ngay: string; trangThai: string }>()
  for (const t of tanks) {
    const ma = (t.vi_tri || t.ma_ho || "").trim().toUpperCase()
    if (ma) posSet.add(ma)
    if (t.id === excludeTankId) continue
    const ng = Array.isArray(t.ngans) ? t.ngans[0] : t.ngans
    if (ma) tankKeys.add(`${t.ngay_danh_dong}|${ma}`)
    info.set(t.id, { maHo: ma || "Hồ", ngay: t.ngay_danh_dong, trangThai: ng?.trang_thai || "" })
  }
  const troughs = new Map<string, { maHo: string; ngay: string; trangThai: string }[]>()
  for (const r of troughRows) {
    if (r.la_bot || !r.ma_muong) continue
    const owner = info.get(r.tank_id)
    if (!owner) continue
    const k = r.ma_muong.trim().toUpperCase()
    if (!troughs.has(k)) troughs.set(k, [])
    troughs.get(k)!.push(owner)
  }
  const positions = [...posSet].sort((a, b) => a.localeCompare(b, "vi", { numeric: true }))
  return { tankKeys, positions, troughs }
}

/** Nhãn nguồn gốc: '' ⇒ Nông trường. */
export function nguonGocLabel(note: string | null | undefined): string {
  const v = String(note || "").trim()
  return v || "Nông trường"
}

/** Nhóm nguồn khớp SQL latex_nguon_group: TM… ⇒ tm, GC… ⇒ gc, còn lại ⇒ nt. */
export function nguonGroup(note: string | null | undefined): "nt" | "tm" | "gc" {
  const v = String(note || "").trim().toUpperCase()
  if (v.startsWith("TM")) return "tm"
  if (v.startsWith("GC")) return "gc"
  return "nt"
}

const errMsg = (e: unknown) => {
  const raw = (e as { message?: string } | null)?.message || "Lỗi không xác định"
  if (raw.includes("latex_tanks_check")) {
    return "Giờ kết thúc rót phải sau hoặc bằng giờ bắt đầu rót (kiểm tra lại ngày nếu rót qua 00:00)."
  }
  if (raw.includes("latex_tanks_the_tich_lit_check")) return "Thể tích hồ phải lớn hơn 0."
  if (raw.includes("latex_tanks_so_muong_check")) return "Số mương phải từ 0 đến 60."
  if (raw.includes("latex_tank_trucks_drc_nha_may_pct_check")) return "DRC nhà máy phải lớn hơn 0 và tối đa 100%."
  if (raw.includes("latex_tank_trucks_drc_qlcl_chk")) return "DRC QLCL phải lớn hơn 0 và tối đa 100%."
  return raw
}

/** Mọi ngăn Mủ nước (hồ + ngăn cũ) kèm dữ liệu hồ. */
export async function loadLatexTankRows(factoryId: string): Promise<LatexTankRow[]> {
  const ngans = await fetchAllPaginated<LatexNgan>((from, to) =>
    supabase.from("ngans").select("*").eq("factory_id", factoryId).eq("loai_nl", LINE_MU_NUOC)
      .order("ngay_bd", { ascending: false }).order("id").range(from, to),
  )
  const tankIdsByNgan = new Map<string, LatexTank>()
  const tanks = await fetchAllPaginated<LatexTank>((from, to) =>
    supabase.from("latex_tanks").select("*").eq("factory_id", factoryId).order("id").range(from, to),
  )
  for (const t of tanks) tankIdsByNgan.set(t.ngan_id, t)
  const tankIds = tanks.map((t) => t.id)
  const trucks: (LatexTankTruck & { tank_id: string })[] = []
  const troughs: (LatexTankTrough & { tank_id: string })[] = []
  for (let i = 0; i < tankIds.length; i += 200) {
    const chunk = tankIds.slice(i, i + 200)
    const [tr, tg] = await Promise.all([
      supabase.from("latex_tank_trucks").select("*").in("tank_id", chunk).order("sort_order"),
      supabase.from("latex_tank_troughs").select("*").in("tank_id", chunk).order("sort_order"),
    ])
    if (tr.error) throw tr.error
    if (tg.error) throw tg.error
    trucks.push(...((tr.data || []) as (LatexTankTruck & { tank_id: string })[]))
    troughs.push(...((tg.data || []) as (LatexTankTrough & { tank_id: string })[]))
  }
  return ngans.map((ngan) => {
    const tank = tankIdsByNgan.get(ngan.id) || null
    return {
      ngan,
      tank,
      trucks: tank ? trucks.filter((t) => t.tank_id === tank.id) : [],
      troughs: tank ? troughs.filter((t) => t.tank_id === tank.id) : [],
    }
  })
}

export async function loadLatexTankByNgan(factoryId: string, nganId: string): Promise<LatexTankRow | null> {
  const { data: ngan, error } = await supabase.from("ngans").select("*").eq("factory_id", factoryId).eq("id", nganId).maybeSingle()
  if (error) throw error
  if (!ngan) return null
  const { data: tank, error: tErr } = await supabase.from("latex_tanks").select("*").eq("ngan_id", nganId).maybeSingle()
  if (tErr) throw tErr
  if (!tank) return { ngan: ngan as LatexNgan, tank: null, trucks: [], troughs: [] }
  const [tr, tg] = await Promise.all([
    supabase.from("latex_tank_trucks").select("*").eq("tank_id", tank.id).order("sort_order"),
    supabase.from("latex_tank_troughs").select("*").eq("tank_id", tank.id).order("sort_order"),
  ])
  if (tr.error) throw tr.error
  if (tg.error) throw tg.error
  return {
    ngan: ngan as LatexNgan,
    tank: tank as LatexTank,
    trucks: (tr.data || []) as LatexTankTruck[],
    troughs: (tg.data || []) as LatexTankTrough[],
  }
}

export type AvailableTrip = {
  trip: StorageTripItem
  /** KL tươi của chuyến (kg) — ưu tiên Sản lượng, fallback Điều xe */
  freshKg: number
  /** Đã đổ vào hồ khác (kg) */
  usedKg: number
  /** DRC QLCL (%) — ưu tiên Sản lượng, fallback KL khô / tươi trên Điều xe */
  drcQlcl: number | null
  /** Lượng NH3 cấp thực pha trên Điều xe (vd 20 lít 5%) */
  nh3CapRaw: number
  /** Nồng độ NH3 (%) cấp trên Điều xe (vd 5%) */
  nh3CPct: number
  /** Lượng NH3 cấp quy về nồng độ chuẩn 10% (vd 10 kg/lít) */
  nh3Cap10Kg: number
  /** Lượng NH3 (quy 10%) của chuyến này đã dùng ở các hồ khác */
  nh3UsedOtherKg: number
  /** Chuyến có Sản lượng GỐC (file / nhập tay, mn_tu_ho = false) ⇒ KL tối đa = Sản lượng, DRC QLCL khoá theo Sản lượng. */
  prodLocked: boolean
  /** Mã các hồ khác đã nhận chuyến này (vd H11). */
  usedTanks: string[]
}

/**
 * Chuyến thuộc dây chuyền Mủ nước. Dòng / phiếu có dây chuyền ⇒ chỉ nhận "Mủ nước" (phiếu Mủ tạp có KL mủ nước do
 * ghi ngược Sản lượng KHÔNG phải chuyến Mủ nước). Dòng cũ không có dây chuyền ⇒ dự phòng theo KL mủ nước.
 */
export function isLatexTrip(t: StorageTripItem): boolean {
  if (t.day_chuyen) return t.day_chuyen === LINE_MU_NUOC
  return (t.kl_mn || 0) > 0
}

/** Lọc chuyến Mủ nước của 1 ngày: ngày không có phiếu Mủ nước nào (dữ liệu cũ) mới nhận dòng khác có KL mủ nước. */
export function pickLatexTrips(trips: StorageTripItem[]): StorageTripItem[] {
  const strict = trips.filter(isLatexTrip)
  if (strict.some((t) => t.day_chuyen === LINE_MU_NUOC)) return strict
  return trips.filter((t) => isLatexTrip(t) || (t.kl_mn || 0) > 0)
}

/** Khoá nghiệp vụ 1 chuyến: ngày + số xe + chuyến (dùng chặn chọn trùng 1 chuyến ở 2 phiếu). */
export function latexTripBusinessKey(ngay: string | null | undefined, soXe: string | null | undefined, chuyen: number | null | undefined): string {
  return `${String(ngay || "").slice(0, 10)}|${parseVehicleCode(String(soXe || "")).base_xe.toUpperCase()}|${Number(chuyen) || 1}`
}

export type ProductionMnValue = {
  mnTuoi: number
  mnDrc: number | null
  mnKho: number
  /** Có số Mủ nước GỐC (file / nhập tay): dòng mn_tuoi > 0 và mn_tu_ho = false. Số do hồ ghi (mn_tu_ho) ⇒ false. */
  goc: boolean
}

/** Dòng Sản lượng do hồ ghi (chưa có file / nhập tay). Chưa chạy migration 20261273 ⇒ suy theo nguoi_upload. */
export function isMnFromTank(r: { mn_tu_ho?: boolean | null; nguoi_upload?: string | null }): boolean {
  if (typeof r.mn_tu_ho === "boolean") return r.mn_tu_ho
  return (r.nguoi_upload || "") === "Hồ hỗn hợp"
}

/** Tải tổng KL tươi + DRC QLCL Mủ nước từ bảng Sản lượng (production_records) theo ngày, nhóm theo (xe, chuyến). */
export async function loadProductionMnForDate(factoryId: string, ngay: string): Promise<Map<string, ProductionMnValue>> {
  const out = new Map<string, ProductionMnValue>()
  if (!ngay) return out
  const { data, error } = await supabase
    .from("production_records")
    // select("*") để chạy được cả khi chưa có cột mn_tu_ho (migration 20261273)
    .select("*")
    .eq("factory_id", factoryId)
    .eq("ngay", ngay)
  if (error || !data) return out
  const agg = new Map<string, { tuoi: number; kho: number; weightedDrc: number; tuoiWithDrc: number; goc: boolean }>()
  for (const r of data as { so_xe: string | null; chuyen: number | null; mn_tuoi: number | null; mn_drc: number | null; mn_kho: number | null; mn_tu_ho?: boolean | null; nguoi_upload?: string | null }[]) {
    if (!r.so_xe) continue
    const k = `${parseVehicleCode(r.so_xe).base_xe.toUpperCase()}|${Number(r.chuyen) || 1}`
    const g = agg.get(k) || { tuoi: 0, kho: 0, weightedDrc: 0, tuoiWithDrc: 0, goc: false }
    const tuoi = Number(r.mn_tuoi || 0)
    if (tuoi > 0 && !isMnFromTank(r)) g.goc = true
    const drc = Number(r.mn_drc || 0)
    const kho = Number(r.mn_kho || 0)
    g.tuoi += tuoi
    g.kho += kho
    if (tuoi > 0 && drc > 0 && drc <= 100) {
      g.weightedDrc += tuoi * drc
      g.tuoiWithDrc += tuoi
    }
    agg.set(k, g)
  }
  for (const [k, g] of agg.entries()) {
    const drc = g.tuoiWithDrc > 0
      ? Math.round((g.weightedDrc / g.tuoiWithDrc) * 100) / 100
      : g.tuoi > 0 && g.kho > 0
        ? Math.round((g.kho / g.tuoi) * 10000) / 100
        : null
    out.set(k, { mnTuoi: Math.round(g.tuoi * 100) / 100, mnDrc: drc, mnKho: Math.round(g.kho * 100) / 100, goc: g.goc })
  }
  return out
}

/** Mọi chuyến Mủ nước của Điều xe trong ngày (kể cả chưa có KL), kèm KL tươi + DRC QLCL từ Sản lượng và phần đã đổ vào hồ khác. */
export async function loadAvailableLatexTrips(factoryId: string, ngay: string, excludeTankId?: string | null): Promise<AvailableTrip[]> {
  const [rawTrips, prodMap] = await Promise.all([
    loadDispatchTripsByDateRange(factoryId, ngay, ngay),
    loadProductionMnForDate(factoryId, ngay),
  ])
  const trips = pickLatexTrips(rawTrips)
  if (trips.length === 0) return []
  const refs = trips.map((t) => t.ref)
  const used = new Map<string, number>()
  const nh3UsedOther = new Map<string, number>()
  const tankIdsByRef = new Map<string, Set<string>>()
  const noteTank = (ref: string, tankId: string | null | undefined) => {
    if (!tankId) return
    const set = tankIdsByRef.get(ref) || new Set<string>()
    set.add(tankId)
    tankIdsByRef.set(ref, set)
  }
  for (let i = 0; i < refs.length; i += 200) {
    let q = supabase.from("latex_tank_trucks").select("trip_ref,khoi_luong_kg,nh3_cap_xe_kg,tank_id").eq("factory_id", factoryId).in("trip_ref", refs.slice(i, i + 200))
    if (excludeTankId) q = q.neq("tank_id", excludeTankId)
    const { data, error } = await q
    if (error) {
      // Fallback nếu chưa chạy migration 20261256 (chưa có cột nh3_cap_xe_kg)
      let q2 = supabase.from("latex_tank_trucks").select("trip_ref,khoi_luong_kg,tank_id").eq("factory_id", factoryId).in("trip_ref", refs.slice(i, i + 200))
      if (excludeTankId) q2 = q2.neq("tank_id", excludeTankId)
      const fb = await q2
      if (fb.error) throw fb.error
      for (const r of (fb.data || []) as { trip_ref: string; khoi_luong_kg: number; tank_id?: string }[]) {
        used.set(r.trip_ref, (used.get(r.trip_ref) || 0) + Number(r.khoi_luong_kg || 0))
        noteTank(r.trip_ref, r.tank_id)
      }
      continue
    }
    for (const r of (data || []) as { trip_ref: string; khoi_luong_kg: number; nh3_cap_xe_kg?: number | null; tank_id?: string }[]) {
      used.set(r.trip_ref, (used.get(r.trip_ref) || 0) + Number(r.khoi_luong_kg || 0))
      noteTank(r.trip_ref, r.tank_id)
      nh3UsedOther.set(r.trip_ref, round3((nh3UsedOther.get(r.trip_ref) || 0) + Number(r.nh3_cap_xe_kg || 0)))
    }
  }
  // Mã hồ đã nhận chuyến (để ghi "đã đổ Y kg vào H11")
  const tankName = new Map<string, string>()
  const allTankIds = [...new Set([...tankIdsByRef.values()].flatMap((s) => [...s]))]
  for (let i = 0; i < allTankIds.length; i += 200) {
    const { data } = await supabase.from("latex_tanks").select("id,ma_ho").eq("factory_id", factoryId).in("id", allTankIds.slice(i, i + 200))
    for (const r of (data || []) as { id: string; ma_ho: string }[]) tankName.set(r.id, r.ma_ho)
  }
  return trips
    .map((trip) => {
      const pk = `${parseVehicleCode(trip.so_xe).base_xe.toUpperCase()}|${Number(trip.chuyen) || 1}`
      const prod = prodMap.get(pk)
      const freshKg = prod && prod.mnTuoi > 0 ? prod.mnTuoi : Number(trip.kl_mn || 0)
      const drcQlcl = prod?.mnDrc != null
        ? prod.mnDrc
        : trip.kl_mn > 0 && trip.kl_mnk > 0
          ? Math.round((trip.kl_mnk / trip.kl_mn) * 10000) / 100
          : null
      const nh3CapRaw = Number(trip.nh3_cap || 0)
      const nh3CPct = Number(trip.nh3_c_pct || 0) > 0 ? Number(trip.nh3_c_pct) : 5
      const nh3Cap10Kg = convertNh3ToStandard(nh3CapRaw, nh3CPct, 10)
      return {
        trip,
        freshKg,
        usedKg: used.get(trip.ref) || 0,
        drcQlcl,
        nh3CapRaw,
        nh3CPct,
        nh3Cap10Kg,
        nh3UsedOtherKg: nh3UsedOther.get(trip.ref) || 0,
        prodLocked: !!prod?.goc,
        usedTanks: [...(tankIdsByRef.get(trip.ref) || [])].map((id) => tankName.get(id) || "").filter(Boolean).sort(),
      }
    })
    .sort((a, b) => a.trip.so_xe.localeCompare(b.trip.so_xe, "vi", { numeric: true }) || a.trip.chuyen - b.trip.chuyen)
}

export async function loadTankProcessParam(factoryId: string, csr: string | null): Promise<LatestProcessParam | null> {
  return loadLatestProcessParam(supabase, factoryId, LINE_MU_NUOC, csr)
}

export type SaveTankPayload = {
  id?: string | null
  ngay_danh_dong: string
  vi_tri: string
  csr_du_kien: string | null
  nguon_goc: string
  chung_nhan?: string | null
  the_tich_lit: number | null
  ph_dau: number | null
  ph_co_has: number | null
  mooney_test_nhanh: number | null
  tsc_ho_g?: number | null
  drc_ho_pct: number | null
  c_formic_pct: number | null
  process_param_id: string | null
  nhiet_do_dau_1: number | null
  nhiet_do_dau_2: number | null
  thoi_gian_say: number | null
  cong_suat_tan_gio: number | null
  gio_bat_dau_rot: string | null
  gio_ket_thuc_rot: string | null
  so_muong: number
  gio_can_du_kien_1: string | null
  ghi_chu: string | null
  trucks: LatexTankTruck[]
  troughs: LatexTankTrough[]
}

export async function saveLatexTank(payload: SaveTankPayload): Promise<string> {
  const { data, error } = await supabase.rpc("latex_tank_save", { p_payload: payload })
  if (error) throw new Error(errMsg(error))
  return String(data)
}

async function callTankRpc(fn: string, tankId: string) {
  const { error } = await supabase.rpc(fn, { p_tank_id: tankId })
  if (error) throw new Error(errMsg(error))
}
export const closeLatexTank = (id: string) => callTankRpc("latex_tank_close", id)
export const reopenLatexTank = (id: string) => callTankRpc("latex_tank_reopen", id)
export const deleteLatexTank = (id: string) => callTankRpc("latex_tank_delete", id)
export const markLatexTankDone = (id: string) => callTankRpc("latex_tank_mark_done", id)

/** Đóng → Đang sản xuất khi tới giờ cán mương 1 − 2 giờ. Lỗi (chưa chạy migration) bỏ qua. */
export async function promoteReadyLatexTanks(factoryId: string): Promise<number> {
  const { data, error } = await supabase.rpc("latex_tanks_promote_ready", { p_factory_id: factoryId })
  if (error) return 0
  return Number(data || 0)
}

/** Tiến độ kiện dự đoán của hồ. */
export async function loadLatexTankProgress(nganId: string): Promise<{ duKien: number; daQuet: number; realKg: number } | null> {
  const [p, r] = await Promise.all([
    supabase.rpc("latex_tank_kien_progress", { p_ngan_id: nganId }),
    supabase.rpc("latex_tank_real_kg", { p_ngan_id: nganId }),
  ])
  if (p.error || r.error) return null
  const row = (Array.isArray(p.data) ? p.data[0] : p.data) as { du_kien?: number; da_quet?: number } | null
  return { duKien: Number(row?.du_kien || 0), daQuet: Number(row?.da_quet || 0), realKg: Number(r.data || 0) }
}

// ─────────────────────────── Cài đặt ngưỡng theo thời gian + Parem cấp 1 ───────────────────────────
export type LatexLineSettings = {
  drc_lech_max: number
  he_so_lit_kg: number
  qk_lech_pct: number
  lp152_dung_sai: number
}
export const DEFAULT_LATEX_SETTINGS: LatexLineSettings = { drc_lech_max: 0.5, he_so_lit_kg: 0.882, qk_lech_pct: 5, lp152_dung_sai: 2 }

/** Cột thêm sau (has_kg_per_tan 20261261, hệ số TSC + NH3 mặc định 20261272) — chưa chạy migration ⇒ ghi bỏ các cột này. */
const NEW_THRESHOLD_COLS_RE = /has_kg_per_tan|tsc_he_so|nh3_cap_mac_dinh|meta_kg_per_tan/i
function stripNewThresholdCols<T extends Record<string, unknown>>(head: T): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(head)) {
    if (k === "has_kg_per_tan" || k.startsWith("tsc_he_so") || k === "nh3_cap_mac_dinh_lit" || k === "meta_kg_per_tan") continue
    out[k] = v
  }
  return out
}

/** Mọi phiên bản ngưỡng kiểm hồ (mới nhất trước) kèm bảng pH đầu. Bảng chưa có ⇒ [DEFAULT_THRESHOLD_VERSION]. */
export async function loadThresholdVersions(factoryId: string): Promise<ThresholdVersion[]> {
  const [v, ph] = await Promise.all([
    supabase.from("latex_threshold_versions").select("*").eq("factory_id", factoryId).order("ap_dung_tu", { ascending: false }),
    supabase.from("latex_ph_dau_rows").select("*").eq("factory_id", factoryId).order("sort_order"),
  ])
  if (v.error || ph.error) return [DEFAULT_THRESHOLD_VERSION]
  const vList = (v.data || []) as Record<string, unknown>[]
  if (vList.length === 0) return [DEFAULT_THRESHOLD_VERSION]
  const phList = (ph.data || []) as Record<string, unknown>[]
  return vList.map((r) => ({
    id: String(r.id),
    ap_dung_tu: String(r.ap_dung_tu),
    ghi_chu: (r.ghi_chu as string) || null,
    drc_lech_max: Number(r.drc_lech_max),
    he_so_lit_kg: Number(r.he_so_lit_kg),
    qk_lech_pct: Number(r.qk_lech_pct),
    lp152_dung_sai: Number(r.lp152_dung_sai),
    has_kg_per_tan: r.has_kg_per_tan == null ? 1.5 : Number(r.has_kg_per_tan),
    meta_kg_per_tan: r.meta_kg_per_tan == null ? 0.1 : Number(r.meta_kg_per_tan),
    tsc_he_so: readTscFactors(r),
    nh3_cap_mac_dinh_lit: r.nh3_cap_mac_dinh_lit == null ? DEFAULT_NH3_CAP_LIT : Number(r.nh3_cap_mac_dinh_lit),
    ph_dau_rows: phList
      .filter((x) => x.version_id === r.id)
      .map((x) => ({
        csr_codes: Array.isArray(x.csr_codes) ? (x.csr_codes as string[]).map(normalizeCsrCode).filter(Boolean) : [],
        ph_min: Number(x.ph_min),
        ph_sau_has_min: x.ph_sau_has_min == null ? null : Number(x.ph_sau_has_min),
        cho_bo_sung_nh3: x.cho_bo_sung_nh3 !== false,
        sort_order: Number(x.sort_order || 0),
      })) as PhDauRuleRow[],
  }))
}

/** Lưu 1 phiên bản ngưỡng kiểm hồ (tạo mới hoặc sửa bản hiện hành): ghi đầu phiên bản rồi thay bảng pH đầu. */
export async function saveThresholdVersion(factoryId: string, v: ThresholdVersion, isNew: boolean, userId: string | null): Promise<string> {
  const head = {
    factory_id: factoryId,
    ap_dung_tu: v.ap_dung_tu,
    ghi_chu: v.ghi_chu,
    drc_lech_max: v.drc_lech_max,
    he_so_lit_kg: v.he_so_lit_kg,
    qk_lech_pct: v.qk_lech_pct,
    lp152_dung_sai: v.lp152_dung_sai,
    has_kg_per_tan: v.has_kg_per_tan,
    meta_kg_per_tan: v.meta_kg_per_tan,
    ...tscFactorColumns(v.tsc_he_so),
    nh3_cap_mac_dinh_lit: v.nh3_cap_mac_dinh_lit,
  }
  let id = v.id
  if (isNew || id === "default") {
    let { data, error } = await supabase.from("latex_threshold_versions").insert({ ...head, created_by: userId }).select("id").single()
    if (error && NEW_THRESHOLD_COLS_RE.test(error.message)) {
      const fallbackHead = stripNewThresholdCols(head)
      const fb = await supabase.from("latex_threshold_versions").insert({ ...fallbackHead, created_by: userId }).select("id").single()
      data = fb.data
      error = fb.error
    }
    if (error) throw new Error(error.message.includes("duplicate") ? "Đã có phiên bản ngưỡng áp dụng từ ngày này." : errMsg(error))
    id = String((data as { id: string }).id)
  } else {
    let { error } = await supabase.from("latex_threshold_versions").update(head).eq("id", id).eq("factory_id", factoryId)
    if (error && NEW_THRESHOLD_COLS_RE.test(error.message)) {
      const fallbackHead = stripNewThresholdCols(head)
      const fb = await supabase.from("latex_threshold_versions").update(fallbackHead).eq("id", id).eq("factory_id", factoryId)
      error = fb.error
    }
    if (error) throw new Error(errMsg(error))
    const { error: delErr } = await supabase.from("latex_ph_dau_rows").delete().eq("version_id", id)
    if (delErr) throw new Error(errMsg(delErr))
  }
  const rows = v.ph_dau_rows
    .map((r, i) => ({
      version_id: id,
      factory_id: factoryId,
      csr_codes: [...new Set(r.csr_codes.map(normalizeCsrCode).filter(Boolean))],
      ph_min: r.ph_min,
      ph_sau_has_min: r.ph_sau_has_min,
      cho_bo_sung_nh3: r.cho_bo_sung_nh3,
      sort_order: i + 1,
    }))
    .filter((r) => r.csr_codes.length > 0)
  if (rows.length) {
    const { error } = await supabase.from("latex_ph_dau_rows").insert(rows)
    if (error) throw new Error(errMsg(error))
  }
  return id
}

export async function deleteThresholdVersion(factoryId: string, id: string): Promise<void> {
  const { error } = await supabase.from("latex_threshold_versions").delete().eq("id", id).eq("factory_id", factoryId)
  if (error) throw new Error(errMsg(error))
}

/** @deprecated Dùng loadThresholdVersions + pickThresholdVersion (Đợt 2A). Giữ tương thích ngược. */
export async function loadLatexSettings(factoryId: string): Promise<LatexLineSettings> {
  const versions = await loadThresholdVersions(factoryId)
  const latest = versions[0] || DEFAULT_THRESHOLD_VERSION
  return {
    drc_lech_max: latest.drc_lech_max,
    he_so_lit_kg: latest.he_so_lit_kg,
    qk_lech_pct: latest.qk_lech_pct,
    lp152_dung_sai: latest.lp152_dung_sai,
  }
}

/** Mọi phiên bản Parem cấp 1 (mới nhất trước) kèm 2 bảng. Bảng chưa có ⇒ []. */
export async function loadParemVersions(factoryId: string): Promise<ParemVersion[]> {
  const [v, ph, fo] = await Promise.all([
    supabase.from("latex_parem_versions").select("*").eq("factory_id", factoryId).order("ap_dung_tu", { ascending: false }),
    supabase.from("latex_parem_ph_rows").select("*").eq("factory_id", factoryId).order("sort_order"),
    supabase.from("latex_parem_formic_rows").select("*").eq("factory_id", factoryId).order("sort_order"),
  ])
  if (v.error || ph.error || fo.error) return []
  const num = (x: unknown) => (x == null ? null : Number(x))
  return ((v.data || []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    ap_dung_tu: String(r.ap_dung_tu),
    ghi_chu: (r.ghi_chu as string) || null,
    drc_muc_tieu_l: Number(r.drc_muc_tieu_l),
    drc_muc_tieu_cv: Number(r.drc_muc_tieu_cv),
    drc_dung_sai: Number(r.drc_dung_sai),
    ph_dung_sai: Number(r.ph_dung_sai),
    tgtt_dung_sai_gio: Number(r.tgtt_dung_sai_gio),
    formic_dung_sai: Number(r.formic_dung_sai),
    ph_rows: ((ph.data || []) as Record<string, unknown>[]).filter((x) => x.version_id === r.id).map((x) => ({
      nhom: x.nhom as ParemPhRow["nhom"], tgtt_tu: Number(x.tgtt_tu), tgtt_den: num(x.tgtt_den), ph_dd: Number(x.ph_dd), sort_order: Number(x.sort_order || 0),
    })),
    formic_rows: ((fo.data || []) as Record<string, unknown>[]).filter((x) => x.version_id === r.id).map((x) => ({
      nhom: x.nhom as ParemFormicRow["nhom"], ph_tu: Number(x.ph_tu), ph_den: num(x.ph_den), c_pct: Number(x.c_pct), sort_order: Number(x.sort_order || 0),
    })),
  }))
}

/** Lưu 1 phiên bản Parem (tạo mới hoặc sửa): ghi đầu phiên bản rồi thay 2 bảng. */
export async function saveParemVersion(factoryId: string, v: ParemVersion, isNew: boolean, userId: string | null): Promise<string> {
  const head = {
    factory_id: factoryId, ap_dung_tu: v.ap_dung_tu, ghi_chu: v.ghi_chu,
    drc_muc_tieu_l: v.drc_muc_tieu_l, drc_muc_tieu_cv: v.drc_muc_tieu_cv, drc_dung_sai: v.drc_dung_sai,
    ph_dung_sai: v.ph_dung_sai, tgtt_dung_sai_gio: v.tgtt_dung_sai_gio, formic_dung_sai: v.formic_dung_sai,
  }
  let id = v.id
  if (isNew) {
    const { data, error } = await supabase.from("latex_parem_versions").insert({ ...head, created_by: userId }).select("id").single()
    if (error) throw new Error(error.message.includes("duplicate") ? "Đã có phiên bản áp dụng từ ngày này." : errMsg(error))
    id = String((data as { id: string }).id)
  } else {
    const { error } = await supabase.from("latex_parem_versions").update(head).eq("id", id).eq("factory_id", factoryId)
    if (error) throw new Error(errMsg(error))
    const [d1, d2] = await Promise.all([
      supabase.from("latex_parem_ph_rows").delete().eq("version_id", id),
      supabase.from("latex_parem_formic_rows").delete().eq("version_id", id),
    ])
    if (d1.error) throw new Error(errMsg(d1.error))
    if (d2.error) throw new Error(errMsg(d2.error))
  }
  const phRows = v.ph_rows.map((r, i) => ({ version_id: id, factory_id: factoryId, nhom: r.nhom, tgtt_tu: r.tgtt_tu, tgtt_den: r.tgtt_den, ph_dd: r.ph_dd, sort_order: i + 1 }))
  const foRows = v.formic_rows.map((r, i) => ({ version_id: id, factory_id: factoryId, nhom: r.nhom, ph_tu: r.ph_tu, ph_den: r.ph_den, c_pct: r.c_pct, sort_order: i + 1 }))
  if (phRows.length) { const { error } = await supabase.from("latex_parem_ph_rows").insert(phRows); if (error) throw new Error(errMsg(error)) }
  if (foRows.length) { const { error } = await supabase.from("latex_parem_formic_rows").insert(foRows); if (error) throw new Error(errMsg(error)) }
  return id
}

export async function deleteParemVersion(factoryId: string, id: string): Promise<void> {
  const { error } = await supabase.from("latex_parem_versions").delete().eq("id", id).eq("factory_id", factoryId)
  if (error) throw new Error(errMsg(error))
}

// ─────────────────────────── LP152 / PR0015 (bí mật — quyền latex.lp152) ───────────────────────────
export type LatexLp152Row = { tank_id: string; chem_code: VisChemCode; mooney: number | null; lp152_g_per_tan: number; updated_at: string }

export async function loadTankLp152(tankId: string): Promise<LatexLp152Row | null> {
  const { data, error } = await supabase.from("latex_tank_lp152").select("*").eq("tank_id", tankId).maybeSingle()
  if (error || !data) return null
  const r = data as Record<string, unknown>
  return {
    tank_id: String(r.tank_id),
    chem_code: visChemCode(r.chem_code as string | null),
    mooney: r.mooney == null ? null : Number(r.mooney),
    lp152_g_per_tan: Number(r.lp152_g_per_tan),
    updated_at: String(r.updated_at || ""),
  }
}

export async function saveTankLp152(tankId: string, lp152: number | null, chemCode: VisChemCode = "LP152"): Promise<void> {
  let { error } = await supabase.rpc("latex_tank_lp152_save", { p_tank_id: tankId, p_lp152: lp152, p_chem_code: chemCode })
  if (error && /p_chem_code|function/i.test(error.message)) {
    const fb = await supabase.rpc("latex_tank_lp152_save", { p_tank_id: tankId, p_lp152: lp152 })
    error = fb.error
  }
  if (error) throw new Error(errMsg(error))
}

export type Lp152SuggestSource = "lich_su" | "tham_khao" | "hoi_quy" | "gan_nhat"
export type Lp152Suggestion = {
  lp152: number
  mooney: number
  maHo: string
  ngay: string | null
  nguonGoiY: Lp152SuggestSource
  r2: number | null
}

/** Liều gợi ý theo chem_code (LP152 / PR0015) + CSR + nguồn (GC ⇒ NT) + Mooney. */
export async function suggestLp152(
  csr: string | null | undefined,
  nguon: string | null | undefined,
  mooney: number | null,
  excludeTankId?: string | null,
  chemCode: VisChemCode = "LP152",
): Promise<Lp152Suggestion | null> {
  if (mooney == null || !lp152CsrCode(csr)) return null
  let { data, error } = await supabase.rpc("latex_lp152_suggest", {
    p_csr: csr || "",
    p_nguon: nguon || "",
    p_mooney: mooney,
    p_exclude_tank: excludeTankId || null,
    p_chem_code: chemCode,
  })
  if (error && /p_chem_code|function/i.test(error.message)) {
    const fb = await supabase.rpc("latex_lp152_suggest", {
      p_csr: csr || "",
      p_nguon: nguon || "",
      p_mooney: mooney,
      p_exclude_tank: excludeTankId || null,
    })
    data = fb.data
    error = fb.error
  }
  if (error) return null
  const r = (Array.isArray(data) ? data[0] : data) as {
    lp152_g_per_tan: number
    mooney: number
    ma_ho: string
    ngay_danh_dong: string | null
    nguon_goi_y: Lp152SuggestSource
    r2: number | null
  } | null
  if (!r) return null
  return {
    lp152: Number(r.lp152_g_per_tan),
    mooney: Number(r.mooney),
    maHo: r.ma_ho,
    ngay: r.ngay_danh_dong || null,
    nguonGoiY: r.nguon_goi_y || "gan_nhat",
    r2: r.r2 == null ? null : Number(r.r2),
  }
}

/** Mọi lần nhập LP152 / PR0015 (thống kê). */
export type Lp152StatRow = {
  tank_id: string
  chem_code: VisChemCode
  ma_ho: string
  ngay_danh_dong: string
  csr: string | null
  csr_code: Lp152CsrCode | null
  nguon_goc: string
  nguon_code: Lp152NguonCode
  mooney: number | null
  lp152: number
}
export async function loadLp152History(factoryId: string): Promise<Lp152StatRow[]> {
  const rows = await fetchAllPaginated<{ tank_id: string; chem_code?: string | null; mooney: number | null; lp152_g_per_tan: number }>((from, to) =>
    supabase.from("latex_tank_lp152").select("*").eq("factory_id", factoryId).order("tank_id").range(from, to),
  )
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.tank_id)
  const tanks = new Map<string, { ma_ho: string; ngay_danh_dong: string; csr_du_kien: string | null; nguon_goc: string }>()
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase.from("latex_tanks").select("id,ma_ho,ngay_danh_dong,csr_du_kien,nguon_goc").in("id", ids.slice(i, i + 200))
    if (error) throw error
    for (const t of (data || []) as { id: string; ma_ho: string; ngay_danh_dong: string; csr_du_kien: string | null; nguon_goc: string }[]) tanks.set(t.id, t)
  }
  return rows.map((r) => {
    const t = tanks.get(r.tank_id)
    const csr = t?.csr_du_kien || null
    const nguon = t?.nguon_goc || ""
    return {
      tank_id: r.tank_id,
      chem_code: visChemCode(r.chem_code),
      ma_ho: t?.ma_ho || "—",
      ngay_danh_dong: t?.ngay_danh_dong || "",
      csr,
      csr_code: lp152CsrCode(csr),
      nguon_goc: nguon,
      nguon_code: lp152NguonCode(nguon),
      mooney: r.mooney == null ? null : Number(r.mooney),
      lp152: Number(r.lp152_g_per_tan),
    }
  }).sort((a, b) => b.ngay_danh_dong.localeCompare(a.ngay_danh_dong))
}

export type Lp152RefRow = {
  id: string
  chem_code: VisChemCode
  csr: Lp152CsrCode
  nguon: Lp152NguonCode
  mooney: number
  lp152_g_per_tan: number
  ghi_chu: string | null
  updated_at: string
}

/** Bảng tham khảo LP152 / PR0015 theo (chem_code, CV50/CV60, NT/TM) — quyền latex.lp152. */
export async function loadLp152References(factoryId: string): Promise<Lp152RefRow[]> {
  const { data, error } = await supabase
    .from("latex_lp152_reference")
    .select("*")
    .eq("factory_id", factoryId)
    .order("csr")
    .order("nguon")
    .order("mooney", { ascending: true })
  if (error || !data) return []
  return (data as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    chem_code: visChemCode(r.chem_code as string | null),
    csr: r.csr as Lp152CsrCode,
    nguon: r.nguon as Lp152NguonCode,
    mooney: Number(r.mooney),
    lp152_g_per_tan: Number(r.lp152_g_per_tan),
    ghi_chu: (r.ghi_chu as string) || null,
    updated_at: String(r.updated_at || ""),
  }))
}

export async function saveLp152Reference(
  factoryId: string,
  row: { id?: string; chem_code?: VisChemCode; csr: Lp152CsrCode; nguon: Lp152NguonCode; mooney: number; lp152_g_per_tan: number; ghi_chu?: string | null },
  userId: string | null,
): Promise<void> {
  const chem = row.chem_code || "LP152"
  const payload = {
    factory_id: factoryId,
    chem_code: chem,
    csr: row.csr,
    nguon: row.nguon,
    mooney: row.mooney,
    lp152_g_per_tan: row.lp152_g_per_tan,
    ghi_chu: row.ghi_chu?.trim() || null,
    updated_by: userId,
    updated_at: new Date().toISOString(),
  }
  if (row.id) {
    const { error } = await supabase.from("latex_lp152_reference").update(payload).eq("id", row.id).eq("factory_id", factoryId)
    if (error) throw new Error(error.message.includes("duplicate") ? "Đã có dòng với mức Mooney này." : errMsg(error))
  } else {
    const { error } = await supabase.from("latex_lp152_reference").upsert(payload, { onConflict: "factory_id,chem_code,csr,nguon,mooney" })
    if (error) throw new Error(errMsg(error))
  }
}

export async function deleteLp152Reference(factoryId: string, id: string): Promise<void> {
  const { error } = await supabase.from("latex_lp152_reference").delete().eq("id", id).eq("factory_id", factoryId)
  if (error) throw new Error(errMsg(error))
}

// ─────────────────────────── Độ nhớt CV: Mooney vào (hồ) vs Mooney ra (KQKN lô) ───────────────────────────
export type LatexMooneyLotItem = {
  lot_id: string
  ma_lo: string
  loai_csr: string
  so_kg: number
  ngay_kn: string | null
  dat_hang: string | null
  mooney_avg: number | null
  mooney_min: number | null
  mooney_max: number | null
  sample_count: number
}

export type LatexMooneyTankRow = {
  tank_id: string
  ngan_id: string
  ma_ho: string
  ngay_danh_dong: string
  csr: string
  csr_code: Lp152CsrCode
  nguon_goc: string
  nguon_code: Lp152NguonCode
  mooney_in: number | null
  mooney_out: number | null
  chenh: number | null
  lots: LatexMooneyLotItem[]
}

function extractMooneyStats(qc: QcResultRow | undefined): { avg: number; min: number; max: number; count: number } | null {
  const raw = qc?.samples?.mooney
  if (!Array.isArray(raw)) return null
  const nums: number[] = []
  for (const v of raw) {
    const n = typeof v === "number" ? v : Number(String(v ?? "").replace(",", "."))
    if (Number.isFinite(n) && n > 0) nums.push(n)
  }
  if (nums.length === 0) return null
  const avg = Math.round((nums.reduce((s, x) => s + x, 0) / nums.length) * 100) / 100
  return { avg, min: Math.min(...nums), max: Math.max(...nums), count: nums.length }
}

/** Toàn bộ hồ CV50/CV60 kèm Mooney đầu vào (test nhanh) và Mooney đầu ra (TB mẫu KQKN mới nhất các lô từ hồ). */
export async function loadLatexMooneyDashboard(factoryId: string): Promise<LatexMooneyTankRow[]> {
  const allTanks = await fetchAllPaginated<{
    id: string
    ngan_id: string
    ma_ho: string
    ngay_danh_dong: string
    csr_du_kien: string | null
    nguon_goc: string | null
    mooney_test_nhanh: number | null
  }>((from, to) =>
    supabase
      .from("latex_tanks")
      .select("id,ngan_id,ma_ho,ngay_danh_dong,csr_du_kien,nguon_goc,mooney_test_nhanh")
      .eq("factory_id", factoryId)
      .order("ngay_danh_dong", { ascending: false })
      .order("id")
      .range(from, to),
  )

  const cvTanks = allTanks.filter((t) => isCvGrade(t.csr_du_kien) && lp152CsrCode(t.csr_du_kien) != null)
  if (cvTanks.length === 0) return []

  const nganIds = [...new Set(cvTanks.map((t) => t.ngan_id))]
  const txRows: { id: string; ngan_id: string; lot_id: string; so_kg: number | null }[] = []
  for (let i = 0; i < nganIds.length; i += 200) {
    const chunk = nganIds.slice(i, i + 200)
    const part = await fetchAllPaginated<{ id: string; ngan_id: string; lot_id: string; so_kg: number | null }>((from, to) =>
      supabase.from("lot_transactions").select("id,ngan_id,lot_id,so_kg").in("ngan_id", chunk).order("id").range(from, to),
    )
    txRows.push(...part)
  }

  const lotsByNgan = new Map<string, Map<string, number>>()
  const allLotIds = new Set<string>()
  for (const tx of txRows) {
    if (!tx.ngan_id || !tx.lot_id) continue
    allLotIds.add(tx.lot_id)
    let m = lotsByNgan.get(tx.ngan_id)
    if (!m) { m = new Map(); lotsByNgan.set(tx.ngan_id, m) }
    m.set(tx.lot_id, (m.get(tx.lot_id) || 0) + Number(tx.so_kg || 0))
  }

  const lotInfo = new Map<string, { id: string; ma_lo: string; loai_csr: string }>()
  const lotIdArr = [...allLotIds]
  for (let i = 0; i < lotIdArr.length; i += 200) {
    const { data, error } = await supabase
      .from("lots")
      .select("id,ma_lo,loai_csr")
      .eq("factory_id", factoryId)
      .in("id", lotIdArr.slice(i, i + 200))
    if (error) throw error
    for (const l of (data || []) as { id: string; ma_lo: string; loai_csr: string }[]) lotInfo.set(l.id, l)
  }

  const qcMap = new Map<string, QcResultRow>()
  const qcCols = "id,factory_id,lot_id,ma_lo,ngay_kn,ngay_sx,loai_csr,chung_loai,tieu_chuan,samples,dat_hang,trang_thai,parent_id,lan,loai_kn,created_at"
  for (let i = 0; i < lotIdArr.length; i += 100) {
    const chunk = lotIdArr.slice(i, i + 100)
    const part = await fetchAllPaginated<QcResultRow>((from, to) =>
      supabase.from("qc_results").select(qcCols).eq("factory_id", factoryId).in("lot_id", chunk).order("id").range(from, to),
    )
    for (const r of part) qcMap.set(r.id, r)
  }
  const missingMaLo = [...lotInfo.values()]
    .filter((l) => ![...qcMap.values()].some((q) => q.lot_id === l.id))
    .map((l) => l.ma_lo)
    .filter(Boolean)
  for (let i = 0; i < missingMaLo.length; i += 100) {
    const chunk = missingMaLo.slice(i, i + 100)
    const part = await fetchAllPaginated<QcResultRow>((from, to) =>
      supabase.from("qc_results").select(qcCols).eq("factory_id", factoryId).in("ma_lo", chunk).order("id").range(from, to),
    )
    for (const r of part) qcMap.set(r.id, r)
  }

  const effectiveQc = resolveEffectiveQcResults([...qcMap.values()])
  const qcByLotId = new Map<string, QcResultRow>()
  const qcByMaLo = new Map<string, QcResultRow>()
  for (const q of effectiveQc) {
    if (q.lot_id) qcByLotId.set(q.lot_id, q)
    if (q.ma_lo) qcByMaLo.set(normalizeLotCode(q.ma_lo), q)
  }

  return cvTanks.map((t) => {
    const lotKgMap = lotsByNgan.get(t.ngan_id) || new Map<string, number>()
    const lots: LatexMooneyLotItem[] = []
    for (const [lotId, soKg] of lotKgMap.entries()) {
      const info = lotInfo.get(lotId)
      if (!info) continue
      const qc = qcByLotId.get(lotId) || qcByMaLo.get(normalizeLotCode(info.ma_lo))
      const st = extractMooneyStats(qc)
      lots.push({
        lot_id: lotId,
        ma_lo: info.ma_lo,
        loai_csr: info.loai_csr,
        so_kg: Math.round(soKg * 100) / 100,
        ngay_kn: qc?.ngay_kn || null,
        dat_hang: qc?.dat_hang || null,
        mooney_avg: st?.avg ?? null,
        mooney_min: st?.min ?? null,
        mooney_max: st?.max ?? null,
        sample_count: st?.count ?? 0,
      })
    }
    lots.sort((a, b) => a.ma_lo.localeCompare(b.ma_lo, "vi", { numeric: true }))
    const validOuts = lots.map((l) => l.mooney_avg).filter((v): v is number => v != null)
    const mooneyIn = t.mooney_test_nhanh == null ? null : Number(t.mooney_test_nhanh)
    const mooneyOut = validOuts.length > 0 ? Math.round((validOuts.reduce((s, v) => s + v, 0) / validOuts.length) * 100) / 100 : null
    const chenh = mooneyIn != null && mooneyOut != null ? Math.round((mooneyOut - mooneyIn) * 100) / 100 : null
    return {
      tank_id: t.id,
      ngan_id: t.ngan_id,
      ma_ho: t.ma_ho,
      ngay_danh_dong: t.ngay_danh_dong,
      csr: t.csr_du_kien || "",
      csr_code: lp152CsrCode(t.csr_du_kien)!,
      nguon_goc: t.nguon_goc || "",
      nguon_code: lp152NguonCode(t.nguon_goc),
      mooney_in: mooneyIn,
      mooney_out: mooneyOut,
      chenh,
      lots,
    }
  })
}

// ─────────────────────────── Sản lượng ↔ Hồ ───────────────────────────
export type LatexTripLink = { refs: string[]; maHo: string[] }
const tripKey = (ngay: string, soXe: string, chuyen: number) => `${ngay}|${String(soXe || "").trim().toUpperCase()}|${Number(chuyen) || 1}`
export { tripKey as latexTripKey }

/** Chuyến (ngày + xe + chuyến) đã vào hồ trong khoảng ngày ⇒ Mủ nước của chuyến lấy từ hồ. Lỗi / chưa có bảng ⇒ rỗng. */
export async function loadLatexTripLinks(factoryId: string, from: string, to: string): Promise<Map<string, LatexTripLink>> {
  const out = new Map<string, LatexTripLink>()
  if (!from || !to) return out
  const { data, error } = await supabase.from("latex_tank_trucks")
    .select("trip_ref,ngay,so_xe,chuyen,latex_tanks(ma_ho)")
    .eq("factory_id", factoryId).gte("ngay", from).lte("ngay", to).limit(5000)
  if (error) return out
  for (const r of (data || []) as unknown as { trip_ref: string; ngay: string | null; so_xe: string | null; chuyen: number | null; latex_tanks: { ma_ho: string } | { ma_ho: string }[] | null }[]) {
    if (!r.ngay || !r.so_xe) continue
    const k = tripKey(r.ngay, r.so_xe, r.chuyen ?? 1)
    const link = out.get(k) || { refs: [], maHo: [] }
    if (!link.refs.includes(r.trip_ref)) link.refs.push(r.trip_ref)
    const t = Array.isArray(r.latex_tanks) ? r.latex_tanks[0] : r.latex_tanks
    if (t?.ma_ho && !link.maHo.includes(t.ma_ho)) link.maHo.push(t.ma_ho)
    out.set(k, link)
  }
  return out
}

// ─────────────────────────── Hóa chất tổ đánh đông (Đợt 2B) ───────────────────────────
export type InvWarehouseLite = { id: string; code: string; name: string }
export type InvItemLite = { id: string; code: string; name: string; unit: string; specification: string | null }

export async function loadInventoryWarehousesAndItems(factoryId: string): Promise<{
  warehouses: InvWarehouseLite[]
  items: InvItemLite[]
}> {
  const [whRes, items] = await Promise.all([
    supabase.from("inventory_warehouses").select("id,code,name").eq("factory_id", factoryId).order("code"),
    fetchAllPaginated<InvItemLite>((from, to) =>
      supabase.from("inventory_items").select("id,code,name,unit,specification").eq("factory_id", factoryId).order("code").range(from, to),
    ),
  ])
  if (whRes.error) throw whRes.error
  return { warehouses: (whRes.data || []) as InvWarehouseLite[], items }
}

/** Cấu hình kho tổ KDD + 5 khe hóa chất. Bảng chưa có ⇒ mặc định rỗng. */
export async function loadLatexChemicalConfig(factoryId: string): Promise<LatexChemicalConfig> {
  const [cfgRes, slotRes] = await Promise.all([
    supabase.from("latex_chemical_config").select("chem_warehouse_id").eq("factory_id", factoryId).maybeSingle(),
    supabase.from("latex_chemical_slots").select("*").eq("factory_id", factoryId).order("sort_order"),
  ])
  if (cfgRes.error || slotRes.error) {
    return {
      chem_warehouse_id: null,
      slots: DEFAULT_CHEMICAL_SLOTS.map((s) => ({ ...s, id: s.slot_code })),
    }
  }
  const byCode = new Map<ChemicalSlotCode, ChemicalSlotConfig>()
  for (const r of (slotRes.data || []) as Record<string, unknown>[]) {
    const code = r.slot_code as ChemicalSlotCode
    byCode.set(code, {
      id: String(r.id),
      slot_code: code,
      label: String(r.label || code),
      default_item_id: (r.default_item_id as string) || null,
      alt_item_ids: Array.isArray(r.alt_item_ids) ? (r.alt_item_ids as string[]) : [],
      default_c_pct: r.default_c_pct == null ? null : Number(r.default_c_pct),
      default_open: Boolean(r.default_open),
      cv_only: Boolean(r.cv_only),
      sort_order: Number(r.sort_order || 0),
    })
  }
  const slots = SLOT_ORDER.map((code, i) => {
    const found = byCode.get(code)
    if (found) return found
    const def = DEFAULT_CHEMICAL_SLOTS[i]
    return { ...def, id: code }
  })
  return {
    chem_warehouse_id: ((cfgRes.data as { chem_warehouse_id?: string | null } | null)?.chem_warehouse_id) ?? null,
    slots,
  }
}

export async function saveLatexChemicalConfig(
  factoryId: string,
  config: LatexChemicalConfig,
  userId: string | null,
): Promise<void> {
  const now = new Date().toISOString()
  const { error: cfgErr } = await supabase.from("latex_chemical_config").upsert(
    { factory_id: factoryId, chem_warehouse_id: config.chem_warehouse_id || null, updated_by: userId, updated_at: now },
    { onConflict: "factory_id" },
  )
  if (cfgErr) throw new Error(errMsg(cfgErr))
  const rows = config.slots.map((s, idx) => ({
    factory_id: factoryId,
    slot_code: s.slot_code,
    label: s.label.trim() || s.slot_code,
    default_item_id: s.default_item_id || null,
    alt_item_ids: [...new Set((s.alt_item_ids || []).filter((id) => id && id !== s.default_item_id))],
    default_c_pct: s.default_c_pct,
    default_open: Boolean(s.default_open),
    cv_only: Boolean(s.cv_only),
    sort_order: idx + 1,
    updated_by: userId,
    updated_at: now,
  }))
  const { error: slotErr } = await supabase.from("latex_chemical_slots").upsert(rows, { onConflict: "factory_id,slot_code" })
  if (slotErr) throw new Error(errMsg(slotErr))
}

/** Danh sách hóa chất đã lưu của 1 hồ. */
/** kg Acid formic + HAS đã dùng theo hồ (để kiểm "đủ thông tin hồ" ở danh sách). Lỗi / chưa có bảng ⇒ Map rỗng. */
export async function loadTankChemicalKgMap(factoryId: string, tankIds: string[]): Promise<Map<string, { acid_formic: number; has: number }>> {
  const out = new Map<string, { acid_formic: number; has: number }>()
  for (let i = 0; i < tankIds.length; i += 200) {
    const { data, error } = await supabase
      .from("latex_tank_chemicals")
      .select("tank_id,slot_code,su_dung_kg")
      .eq("factory_id", factoryId)
      .in("tank_id", tankIds.slice(i, i + 200))
    if (error) return new Map()
    for (const r of (data || []) as { tank_id: string; slot_code: string; su_dung_kg: number | null }[]) {
      const cur = out.get(r.tank_id) || { acid_formic: 0, has: 0 }
      if (r.slot_code === "acid_formic") cur.acid_formic += Number(r.su_dung_kg || 0)
      if (r.slot_code === "has") cur.has += Number(r.su_dung_kg || 0)
      out.set(r.tank_id, cur)
    }
  }
  return out
}

export async function loadTankChemicals(tankId: string): Promise<TankChemicalRow[]> {
  const { data, error } = await supabase
    .from("latex_tank_chemicals")
    .select("*")
    .eq("tank_id", tankId)
    .order("sort_order")
  if (error || !data) return []
  return (data as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    slot_code: r.slot_code as ChemicalSlotCode,
    item_id: String(r.item_id),
    c_pct: r.c_pct == null ? null : Number(r.c_pct),
    su_dung_kg: Number(r.su_dung_kg || 0),
    do_ho_kg: Number(r.do_ho_kg || 0),
    cap_xe_kg: Number(r.cap_xe_kg || 0),
    lo_hc: (r.lo_hc as string) || null,
    issue_doc_id: (r.issue_doc_id as string) || null,
    sort_order: Number(r.sort_order || 0),
  }))
}

/** Tồn kho hiện tại tại kho tổ KDD theo item_id. */
export async function loadKddStockBalances(factoryId: string, warehouseId: string | null): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (!warehouseId) return out
  const rows = await fetchAllPaginated<{ item_id: string; on_hand: number | null }>((from, to) =>
    supabase
      .from("inventory_stock_balances")
      .select("item_id,on_hand")
      .eq("factory_id", factoryId)
      .eq("warehouse_id", warehouseId)
      .order("item_id")
      .range(from, to),
  )
  for (const r of rows) out.set(r.item_id, Number(r.on_hand || 0))
  return out
}

export type KddLotStock = { lot_no: string; expiry_date: string | null; on_hand: number }

/** Danh sách số lô còn tồn (> 0) tại kho tổ KDD theo từng item_id (ưu tiên inventory_lot_balances, fallback movements có lot_no). */
export async function loadKddLotBalances(factoryId: string, warehouseId: string | null): Promise<Map<string, KddLotStock[]>> {
  const out = new Map<string, KddLotStock[]>()
  if (!warehouseId) return out

  const lotRows = await fetchAllPaginated<{ item_id: string; lot_no: string; expiry_date: string | null; on_hand: number | null }>((from, to) =>
    supabase
      .from("inventory_lot_balances")
      .select("item_id,lot_no,expiry_date,on_hand")
      .eq("factory_id", factoryId)
      .eq("warehouse_id", warehouseId)
      .gt("on_hand", 0)
      .order("expiry_date", { ascending: true, nullsFirst: false })
      .order("lot_no", { ascending: true })
      .range(from, to),
  )

  const byItemLot = new Map<string, Map<string, KddLotStock>>()
  for (const r of lotRows) {
    const lot = String(r.lot_no || "").trim()
    if (!r.item_id || !lot) continue
    let m = byItemLot.get(r.item_id)
    if (!m) { m = new Map(); byItemLot.set(r.item_id, m) }
    const prev = m.get(lot)
    m.set(lot, {
      lot_no: lot,
      expiry_date: prev?.expiry_date || r.expiry_date || null,
      on_hand: round3((prev?.on_hand || 0) + Number(r.on_hand || 0)),
    })
  }

  // Fallback cho vật tư không bật manages_lot nhưng phiếu chuyển kho về KDD có ghi số lô (lot_no)
  const mvRows = await fetchAllPaginated<{ id: string; item_id: string; lot_no: string | null; expiry_date: string | null; quantity_in: number | null; quantity_out: number | null }>((from, to) =>
    supabase
      .from("inventory_stock_movements")
      .select("id,item_id,lot_no,expiry_date,quantity_in,quantity_out")
      .eq("factory_id", factoryId)
      .eq("warehouse_id", warehouseId)
      .not("lot_no", "is", null)
      .order("id", { ascending: true })
      .range(from, to),
  )
  const mvAgg = new Map<string, Map<string, KddLotStock>>()
  for (const m of mvRows) {
    const lot = String(m.lot_no || "").trim()
    if (!m.item_id || !lot || byItemLot.has(m.item_id)) continue
    let itemMap = mvAgg.get(m.item_id)
    if (!itemMap) { itemMap = new Map(); mvAgg.set(m.item_id, itemMap) }
    const prev = itemMap.get(lot)
    const chg = Number(m.quantity_in || 0) - Number(m.quantity_out || 0)
    itemMap.set(lot, {
      lot_no: lot,
      expiry_date: prev?.expiry_date || m.expiry_date || null,
      on_hand: round3((prev?.on_hand || 0) + chg),
    })
  }
  for (const [itemId, lotMap] of mvAgg.entries()) {
    const pos = [...lotMap.values()].filter((x) => x.on_hand > 0.0001)
    if (pos.length) byItemLot.set(itemId, new Map(pos.map((x) => [x.lot_no, x])))
  }

  for (const [itemId, lotMap] of byItemLot.entries()) {
    out.set(
      itemId,
      [...lotMap.values()].sort((a, b) => (a.expiry_date || "9999").localeCompare(b.expiry_date || "9999") || a.lot_no.localeCompare(b.lot_no, "vi", { numeric: true })),
    )
  }
  return out
}

// ─────────────────────────── Sổ hóa chất KDD theo kỳ & Báo cáo NH3 cấp xe ───────────────────────────
export type ChemLedgerItemSummary = {
  item_id: string
  item_code: string
  item_name: string
  unit: string
  opening: number
  received: number
  issued: number
  closing: number
  avg_per_ton_qk: number | null
}

export type ChemTankUsageRow = {
  tank_id: string
  ngan_id: string
  ma_ho: string
  ngay_danh_dong: string
  csr: string | null
  nguon_goc: string
  quy_kho_kg: number
  issue_doc_code: string | null
  items: {
    slot_code: ChemicalSlotCode
    item_code: string
    item_name: string
    c_pct: number | null
    cap_xe_kg: number
    do_ho_kg: number
    su_dung_kg: number
    lo_hc: string | null
    avg_per_ton: number | null
  }[]
}

export type LatexChemicalsLedgerData = {
  warehouse: InvWarehouseLite | null
  totalQkTon: number
  summary: ChemLedgerItemSummary[]
  tankUsages: ChemTankUsageRow[]
}

export async function loadLatexChemicalsLedger(
  factoryId: string,
  fromDate: string,
  toDate: string,
): Promise<LatexChemicalsLedgerData> {
  const cfg = await loadLatexChemicalConfig(factoryId)
  if (!cfg.chem_warehouse_id) {
    return { warehouse: null, totalQkTon: 0, summary: [], tankUsages: [] }
  }
  const [{ data: wh }, allItems, balances, movements, tankRows] = await Promise.all([
    supabase.from("inventory_warehouses").select("id,code,name").eq("id", cfg.chem_warehouse_id).maybeSingle(),
    fetchAllPaginated<InvItemLite>((from, to) =>
      supabase.from("inventory_items").select("id,code,name,unit,specification").eq("factory_id", factoryId).order("code").range(from, to),
    ),
    loadKddStockBalances(factoryId, cfg.chem_warehouse_id),
    fetchAllPaginated<{
      id: string
      item_id: string
      movement_type: string
      quantity_in: number | null
      quantity_out: number | null
      movement_date: string
      created_at: string
    }>((from, to) =>
      supabase
        .from("inventory_stock_movements")
        .select("id,item_id,movement_type,quantity_in,quantity_out,movement_date,created_at")
        .eq("factory_id", factoryId)
        .eq("warehouse_id", cfg.chem_warehouse_id!)
        .order("movement_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
    fetchAllPaginated<{
      id: string
      ngan_id: string
      ma_ho: string
      ngay_danh_dong: string
      csr_du_kien: string | null
      nguon_goc: string | null
      chem_issue_doc_id: string | null
    }>((from, to) =>
      supabase
        .from("latex_tanks")
        .select("id,ngan_id,ma_ho,ngay_danh_dong,csr_du_kien,nguon_goc,chem_issue_doc_id")
        .eq("factory_id", factoryId)
        .gte("ngay_danh_dong", fromDate)
        .lte("ngay_danh_dong", toDate)
        .order("ngay_danh_dong", { ascending: false })
        .order("id")
        .range(from, to),
    ),
  ])

  const itemMap = new Map(allItems.map((i) => [i.id, i]))
  const tankIds = tankRows.map((t) => t.id)
  const nganIds = tankRows.map((t) => t.ngan_id)
  const docIds = [...new Set(tankRows.map((t) => t.chem_issue_doc_id).filter((v): v is string => !!v))]

  const tankChems: (TankChemicalRow & { tank_id: string })[] = []
  const nganQk = new Map<string, number>()
  const docCodeMap = new Map<string, string>()

  for (let i = 0; i < tankIds.length; i += 200) {
    const { data, error } = await supabase
      .from("latex_tank_chemicals")
      .select("*")
      .in("tank_id", tankIds.slice(i, i + 200))
      .order("sort_order")
    if (!error && data) {
      for (const r of data as Record<string, unknown>[]) {
        tankChems.push({
          id: String(r.id),
          tank_id: String(r.tank_id),
          slot_code: r.slot_code as ChemicalSlotCode,
          item_id: String(r.item_id),
          c_pct: r.c_pct == null ? null : Number(r.c_pct),
          su_dung_kg: Number(r.su_dung_kg || 0),
          do_ho_kg: Number(r.do_ho_kg || 0),
          cap_xe_kg: Number(r.cap_xe_kg || 0),
          lo_hc: (r.lo_hc as string) || null,
          issue_doc_id: (r.issue_doc_id as string) || null,
        })
      }
    }
  }
  for (let i = 0; i < nganIds.length; i += 200) {
    const { data } = await supabase.from("ngans").select("id,tong_kho").in("id", nganIds.slice(i, i + 200))
    for (const r of (data || []) as { id: string; tong_kho: number | null }[]) nganQk.set(r.id, Number(r.tong_kho || 0))
  }
  for (let i = 0; i < docIds.length; i += 200) {
    const { data } = await supabase.from("inventory_documents").select("id,document_code").in("id", docIds.slice(i, i + 200))
    for (const r of (data || []) as { id: string; document_code: string }[]) docCodeMap.set(r.id, r.document_code)
  }

  const totalQkKg = tankRows.reduce((s, t) => s + (nganQk.get(t.ngan_id) || 0), 0)
  const totalQkTon = Math.round((totalQkKg / 1000) * 1000) / 1000

  // Tính tồn đầu + ứng (vào KDD) − dùng (xuất từ KDD) = tồn cuối theo từng item có phát sinh / tồn / cấu hình
  const configuredItemIds = new Set<string>()
  for (const s of cfg.slots) {
    if (s.default_item_id) configuredItemIds.add(s.default_item_id)
    for (const a of s.alt_item_ids) configuredItemIds.add(a)
  }
  const relevantIds = new Set<string>([...configuredItemIds, ...balances.keys(), ...movements.map((m) => m.item_id)])
  const byItem = new Map<string, { opening: number; received: number; issued: number; after: number }>()
  for (const id of relevantIds) byItem.set(id, { opening: 0, received: 0, issued: 0, after: 0 })

  for (const m of movements) {
    const d = String(m.movement_date || m.created_at || "").slice(0, 10)
    const qIn = Number(m.quantity_in || 0)
    const qOut = Number(m.quantity_out || 0)
    const chg = qIn - qOut
    const agg = byItem.get(m.item_id)
    if (!agg) continue
    if (d < fromDate) {
      agg.opening = round3(agg.opening + chg)
    } else if (d <= toDate) {
      if (qIn > 0) agg.received = round3(agg.received + qIn)
      if (qOut > 0) agg.issued = round3(agg.issued + qOut)
    } else {
      agg.after = round3(agg.after + chg)
    }
  }

  const summary: ChemLedgerItemSummary[] = []
  for (const [itemId, agg] of byItem.entries()) {
    const item = itemMap.get(itemId)
    if (!item) continue
    const closing = round3(agg.opening + agg.received - agg.issued)
    if (agg.opening === 0 && agg.received === 0 && agg.issued === 0 && closing === 0 && !configuredItemIds.has(itemId)) continue
    summary.push({
      item_id: itemId,
      item_code: item.code,
      item_name: item.name,
      unit: item.unit,
      opening: agg.opening,
      received: agg.received,
      issued: agg.issued,
      closing,
      avg_per_ton_qk: totalQkTon > 0 && agg.issued > 0 ? round3(agg.issued / totalQkTon) : null,
    })
  }
  summary.sort((a, b) => a.item_code.localeCompare(b.item_code, "vi", { numeric: true }))

  const tankUsages: ChemTankUsageRow[] = tankRows
    .map((t) => {
      const qkKg = nganQk.get(t.ngan_id) || 0
      const qkTon = qkKg / 1000
      const list = tankChems.filter((c) => c.tank_id === t.id)
      return {
        tank_id: t.id,
        ngan_id: t.ngan_id,
        ma_ho: t.ma_ho,
        ngay_danh_dong: t.ngay_danh_dong,
        csr: t.csr_du_kien,
        nguon_goc: t.nguon_goc || "",
        quy_kho_kg: qkKg,
        issue_doc_code: t.chem_issue_doc_id ? docCodeMap.get(t.chem_issue_doc_id) || null : null,
        items: list.map((c) => {
          const it = itemMap.get(c.item_id)
          return {
            slot_code: c.slot_code,
            item_code: it?.code || "—",
            item_name: it?.name || "—",
            c_pct: c.c_pct,
            cap_xe_kg: c.cap_xe_kg,
            do_ho_kg: c.do_ho_kg,
            su_dung_kg: c.su_dung_kg,
            lo_hc: c.lo_hc,
            avg_per_ton: qkTon > 0 && c.su_dung_kg > 0 ? round3(c.su_dung_kg / qkTon) : null,
          }
        }),
      }
    })
    .filter((t) => t.items.length > 0)

  return {
    warehouse: (wh as InvWarehouseLite | null) ?? null,
    totalQkTon,
    summary,
    tankUsages,
  }
}

export type Nh3VehicleReportRow = {
  trip_ref: string
  ngay: string
  so_xe: string
  chuyen: number
  tai_xe: string
  nguon_goc: string
  nh3_cap_raw: number
  nh3_c_pct: number
  nh3_cap_10_kg: number
  nh3_su_dung_10_kg: number
  nh3_tra_lai_10_kg: number
  nh3_tra_lai_raw: number
  ma_ho_list: string[]
}

/** Báo cáo NH3 cấp xe theo ngày: lượng cấp, nồng độ C%, quy 10%, lượng sử dụng tại hồ, lượng dư / trả lại. */
export async function loadNh3VehicleReport(
  factoryId: string,
  fromDate: string,
  toDate: string,
): Promise<Nh3VehicleReportRow[]> {
  const trips = (await loadDispatchTripsByDateRange(factoryId, fromDate, toDate)).filter(isLatexTrip)
  if (trips.length === 0) return []
  const refs = trips.map((t) => t.ref)
  const usedMap = new Map<string, { kg: number; hos: Set<string> }>()
  for (let i = 0; i < refs.length; i += 200) {
    const { data, error } = await supabase
      .from("latex_tank_trucks")
      .select("trip_ref,nh3_cap_xe_kg,latex_tanks(ma_ho)")
      .eq("factory_id", factoryId)
      .in("trip_ref", refs.slice(i, i + 200))
    if (error) break
    for (const r of (data || []) as unknown as {
      trip_ref: string
      nh3_cap_xe_kg: number | null
      latex_tanks: { ma_ho: string } | { ma_ho: string }[] | null
    }[]) {
      const cur = usedMap.get(r.trip_ref) || { kg: 0, hos: new Set<string>() }
      cur.kg = round3(cur.kg + Number(r.nh3_cap_xe_kg || 0))
      const t = Array.isArray(r.latex_tanks) ? r.latex_tanks[0] : r.latex_tanks
      if (t?.ma_ho) cur.hos.add(t.ma_ho)
      usedMap.set(r.trip_ref, cur)
    }
  }

  return trips
    .map((trip) => {
      const raw = Number(trip.nh3_cap || 0)
      const cPct = Number(trip.nh3_c_pct || 0) > 0 ? Number(trip.nh3_c_pct) : 5
      const cap10 = convertNh3ToStandard(raw, cPct, 10)
      const u = usedMap.get(trip.ref)
      const used10 = u?.kg || 0
      const remain10 = round3(Math.max(0, cap10 - used10))
      const remainRaw = convertNh3FromStandard(remain10, cPct, 10)
      return {
        trip_ref: trip.ref,
        ngay: trip._date,
        so_xe: trip.so_xe,
        chuyen: trip.chuyen,
        tai_xe: trip.tai_xe || "",
        nguon_goc: trip.ghi_chu || "",
        nh3_cap_raw: raw,
        nh3_c_pct: cPct,
        nh3_cap_10_kg: cap10,
        nh3_su_dung_10_kg: used10,
        nh3_tra_lai_10_kg: remain10,
        nh3_tra_lai_raw: remainRaw,
        ma_ho_list: u ? [...u.hos].sort() : [],
      }
    })
    .filter((r) => r.nh3_cap_raw > 0 || r.nh3_su_dung_10_kg > 0)
    .sort((a, b) => b.ngay.localeCompare(a.ngay) || a.so_xe.localeCompare(b.so_xe, "vi", { numeric: true }) || a.chuyen - b.chuyen)
}

// ─────────────────────────── Duyệt 2 lần Phiếu F04 theo ngày đánh đông (Đợt 2C) ───────────────────────────

export async function loadLatexDayApprovals(
  factoryId: string,
  fromDate?: string,
  toDate?: string,
): Promise<Map<string, LatexDayApproval>> {
  const out = new Map<string, LatexDayApproval>()
  let q = supabase.from("latex_day_approvals").select("*").eq("factory_id", factoryId)
  if (fromDate) q = q.gte("ngay", fromDate)
  if (toDate) q = q.lte("ngay", toDate)
  const { data, error } = await q.order("ngay", { ascending: false }).limit(500)
  if (error || !data) return out
  for (const r of data as LatexDayApproval[]) {
    out.set(String(r.ngay).slice(0, 10), r)
  }
  return out
}

export async function approveLatexF04TiepNhan(ngay: string): Promise<LatexDayApproval> {
  const { data, error } = await supabase.rpc("latex_f04_approve_tiep_nhan", { p_ngay: ngay })
  if (error) throw new Error(errMsg(error))
  return data as LatexDayApproval
}

export async function approveLatexF04CanDoi(ngay: string): Promise<LatexDayApproval> {
  const { data, error } = await supabase.rpc("latex_f04_approve_can_doi", { p_ngay: ngay })
  if (error) throw new Error(errMsg(error))
  return data as LatexDayApproval
}

export async function unapproveLatexF04(ngay: string, stage: "tiep_nhan" | "can_doi", lyDo: string): Promise<LatexDayApproval> {
  const { data, error } = await supabase.rpc("latex_f04_unapprove", { p_ngay: ngay, p_stage: stage, p_ly_do: lyDo })
  if (error) throw new Error(errMsg(error))
  return data as LatexDayApproval
}

// ─── NH3 dư mang sang theo xe (20261272) ───
export type Nh3XeBalance = { so_xe: string; du_quy10: number; da_tra_quy10: number }

/** Dư NH3 (quy 10%) mang sang ĐẦU ngày `ngay` của từng xe. Chưa chạy migration / lỗi ⇒ Map rỗng (coi như không dư). */
export async function loadNh3XeBalances(ngay: string, soXes: string[]): Promise<Map<string, Nh3XeBalance>> {
  const out = new Map<string, Nh3XeBalance>()
  const xes = [...new Set(soXes.map((x) => String(x || "").trim().toUpperCase()).filter(Boolean))]
  if (!ngay || xes.length === 0) return out
  const { data, error } = await supabase.rpc("latex_nh3_xe_balances", { p_ngay: ngay, p_so_xes: xes })
  if (error) return out
  for (const r of (data || []) as Array<{ so_xe: string; du_quy10: number | string; da_tra_quy10: number | string }>) {
    out.set(String(r.so_xe).trim().toUpperCase(), {
      so_xe: String(r.so_xe).trim().toUpperCase(),
      du_quy10: Number(r.du_quy10) || 0,
      da_tra_quy10: Number(r.da_tra_quy10) || 0,
    })
  }
  return out
}

export type Nh3XePool = { so_xe: string; cap10: number; du_quy10: number; used_other: number }

/**
 * Bể NH3 (quy 10%) của xe trong ngày đúng công thức máy chủ (latex_tank_save): cấp trong ngày + dư mang sang − đã dùng ở hồ
 * khác (trừ hồ đang sửa). Chưa chạy migration 20261274 / lỗi ⇒ null (form dùng cách tính cũ).
 */
export async function loadNh3XePools(ngay: string, soXes: string[], excludeTankId?: string | null): Promise<Map<string, Nh3XePool> | null> {
  const out = new Map<string, Nh3XePool>()
  const xes = [...new Set(soXes.map((x) => String(x || "").trim().toUpperCase()).filter(Boolean))]
  if (!ngay || xes.length === 0) return out
  const { data, error } = await supabase.rpc("latex_nh3_xe_pools", { p_ngay: ngay, p_so_xes: xes, p_exclude_tank: excludeTankId || null })
  if (error) return null
  for (const r of (data || []) as Array<{ so_xe: string; cap10: number | string; du_quy10: number | string; used_other: number | string }>) {
    const xe = String(r.so_xe).trim().toUpperCase()
    out.set(xe, { so_xe: xe, cap10: Number(r.cap10) || 0, du_quy10: Number(r.du_quy10) || 0, used_other: Number(r.used_other) || 0 })
  }
  return out
}

/** "Đã trả": ghi trả toàn bộ NH3 dư mang sang ngày `ngay` của xe. Trả về lượng đã trả (quy 10%). */
export async function confirmNh3Return(soXe: string, ngay: string): Promise<number> {
  const { data, error } = await supabase.rpc("latex_nh3_return_confirm", { p_so_xe: soXe, p_ngay: ngay })
  if (error) throw new Error(errMsg(error))
  return Number(data) || 0
}

export type Nh3ReturnRow = { id: string; so_xe: string; ngay: string; luong_quy10: number; xac_nhan_luc: string }

/** Các lần xác nhận "Đã trả" NH3 dư trong kỳ. Chưa chạy migration ⇒ rỗng. */
export async function loadNh3Returns(factoryId: string, from: string, to: string): Promise<Nh3ReturnRow[]> {
  const { data, error } = await supabase
    .from("latex_nh3_returns")
    .select("id,so_xe,ngay,luong_quy10,xac_nhan_luc")
    .eq("factory_id", factoryId)
    .gte("ngay", from)
    .lte("ngay", to)
    .order("ngay", { ascending: true })
  if (error) return []
  return ((data || []) as Array<Record<string, unknown>>).map((r) => ({
    id: String(r.id), so_xe: String(r.so_xe), ngay: String(r.ngay), luong_quy10: Number(r.luong_quy10) || 0, xac_nhan_luc: String(r.xac_nhan_luc),
  }))
}
