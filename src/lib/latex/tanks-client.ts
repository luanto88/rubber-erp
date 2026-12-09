// Hồ hỗn hợp Mủ nước — đọc / ghi phía trình duyệt. Ghi CHỈ qua RPC (migration 20261251 + 20261252).
import { supabase } from "@/lib/supabase"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { loadDispatchTripsByDateRange, type StorageTripItem } from "@/lib/storage-detail"
import { loadLatestProcessParam, type LatestProcessParam } from "@/lib/process-latest"
import { LINE_MU_NUOC } from "@/lib/storage-status"
import type { TroughPlan } from "./schedule"
import type { ParemFormicRow, ParemPhRow, ParemVersion } from "./parem"

export type LatexTank = {
  id: string
  factory_id: string
  ngan_id: string
  ngay_danh_dong: string
  vi_tri: string
  ma_ho: string
  csr_du_kien: string | null
  nguon_goc: string
  the_tich_lit: number | null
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
  drc_nha_may_pct: number | null
  /** DRC QLCL nhập tại hồ — trả về Sản lượng (Mủ nước) */
  drc_qlcl_pct?: number | null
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
  /** KL tươi của chuyến (kg) */
  freshKg: number
  /** Đã đổ vào hồ khác (kg) */
  usedKg: number
  /** DRC QLCL (%) suy từ KL khô / tươi của chuyến (Sản lượng ghi ngược) */
  drcQlcl: number | null
}

/** Chuyến thuộc dây chuyền Mủ nước (theo dòng / phiếu Điều xe, hoặc đã có KL mủ nước). */
export function isLatexTrip(t: StorageTripItem): boolean {
  return t.day_chuyen === LINE_MU_NUOC || (t.kl_mn || 0) > 0
}

/** Mọi chuyến Mủ nước của Điều xe trong ngày (kể cả chưa có KL), kèm phần đã đổ vào hồ khác. */
export async function loadAvailableLatexTrips(factoryId: string, ngay: string, excludeTankId?: string | null): Promise<AvailableTrip[]> {
  const trips = (await loadDispatchTripsByDateRange(factoryId, ngay, ngay)).filter(isLatexTrip)
  if (trips.length === 0) return []
  const refs = trips.map((t) => t.ref)
  const used = new Map<string, number>()
  for (let i = 0; i < refs.length; i += 200) {
    let q = supabase.from("latex_tank_trucks").select("trip_ref,khoi_luong_kg,tank_id").eq("factory_id", factoryId).in("trip_ref", refs.slice(i, i + 200))
    if (excludeTankId) q = q.neq("tank_id", excludeTankId)
    const { data, error } = await q
    if (error) throw error
    for (const r of (data || []) as { trip_ref: string; khoi_luong_kg: number }[]) {
      used.set(r.trip_ref, (used.get(r.trip_ref) || 0) + Number(r.khoi_luong_kg || 0))
    }
  }
  return trips
    .map((trip) => ({
      trip,
      freshKg: Number(trip.kl_mn || 0),
      usedKg: used.get(trip.ref) || 0,
      drcQlcl: trip.kl_mn > 0 && trip.kl_mnk > 0 ? Math.round((trip.kl_mnk / trip.kl_mn) * 10000) / 100 : null,
    }))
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
  the_tich_lit: number | null
  ph_dau: number | null
  ph_co_has: number | null
  mooney_test_nhanh: number | null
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

// ─────────────────────────── Cài đặt + Parem cấp 1 ───────────────────────────
export type LatexLineSettings = {
  drc_lech_max: number
  he_so_lit_kg: number
  qk_lech_pct: number
  lp152_dung_sai: number
}
export const DEFAULT_LATEX_SETTINGS: LatexLineSettings = { drc_lech_max: 0.5, he_so_lit_kg: 0.882, qk_lech_pct: 5, lp152_dung_sai: 2 }

/** Cài đặt ngưỡng của nhà máy; bảng chưa có / chưa có dòng ⇒ mặc định. */
export async function loadLatexSettings(factoryId: string): Promise<LatexLineSettings> {
  const { data, error } = await supabase.from("latex_line_settings").select("*").eq("factory_id", factoryId).maybeSingle()
  if (error || !data) return DEFAULT_LATEX_SETTINGS
  const r = data as Record<string, unknown>
  const n = (k: keyof LatexLineSettings) => (r[k] != null && Number.isFinite(Number(r[k])) ? Number(r[k]) : DEFAULT_LATEX_SETTINGS[k])
  return { drc_lech_max: n("drc_lech_max"), he_so_lit_kg: n("he_so_lit_kg"), qk_lech_pct: n("qk_lech_pct"), lp152_dung_sai: n("lp152_dung_sai") }
}

export async function saveLatexSettings(factoryId: string, s: LatexLineSettings, userId: string | null): Promise<void> {
  const { error } = await supabase.from("latex_line_settings").upsert(
    { factory_id: factoryId, ...s, updated_by: userId, updated_at: new Date().toISOString() },
    { onConflict: "factory_id" },
  )
  if (error) throw new Error(errMsg(error))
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

// ─────────────────────────── LP152 (bí mật — quyền latex.lp152) ───────────────────────────
export type LatexLp152Row = { tank_id: string; mooney: number | null; lp152_g_per_tan: number; updated_at: string }

export async function loadTankLp152(tankId: string): Promise<LatexLp152Row | null> {
  const { data, error } = await supabase.from("latex_tank_lp152").select("tank_id,mooney,lp152_g_per_tan,updated_at").eq("tank_id", tankId).maybeSingle()
  if (error || !data) return null
  const r = data as LatexLp152Row
  return { ...r, mooney: r.mooney == null ? null : Number(r.mooney), lp152_g_per_tan: Number(r.lp152_g_per_tan) }
}

export async function saveTankLp152(tankId: string, lp152: number | null): Promise<void> {
  const { error } = await supabase.rpc("latex_tank_lp152_save", { p_tank_id: tankId, p_lp152: lp152 })
  if (error) throw new Error(errMsg(error))
}

export type Lp152Suggestion = { lp152: number; mooney: number; maHo: string; ngay: string }

/** Liều gợi ý theo Mooney: lần gần nhất cùng Mooney, không có ⇒ Mooney gần nhất. */
export async function suggestLp152(mooney: number | null, excludeTankId?: string | null): Promise<Lp152Suggestion | null> {
  if (mooney == null) return null
  const { data, error } = await supabase.rpc("latex_lp152_suggest", { p_mooney: mooney, p_exclude_tank: excludeTankId || null })
  if (error) return null
  const r = (Array.isArray(data) ? data[0] : data) as { lp152_g_per_tan: number; mooney: number; ma_ho: string; ngay_danh_dong: string } | null
  if (!r) return null
  return { lp152: Number(r.lp152_g_per_tan), mooney: Number(r.mooney), maHo: r.ma_ho, ngay: r.ngay_danh_dong }
}

/** Mọi lần nhập LP152 (thống kê). */
export type Lp152StatRow = { tank_id: string; ma_ho: string; ngay_danh_dong: string; csr: string | null; mooney: number | null; lp152: number }
export async function loadLp152History(factoryId: string): Promise<Lp152StatRow[]> {
  const rows = await fetchAllPaginated<{ tank_id: string; mooney: number | null; lp152_g_per_tan: number }>((from, to) =>
    supabase.from("latex_tank_lp152").select("tank_id,mooney,lp152_g_per_tan").eq("factory_id", factoryId).order("tank_id").range(from, to),
  )
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.tank_id)
  const tanks = new Map<string, { ma_ho: string; ngay_danh_dong: string; csr_du_kien: string | null }>()
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase.from("latex_tanks").select("id,ma_ho,ngay_danh_dong,csr_du_kien").in("id", ids.slice(i, i + 200))
    if (error) throw error
    for (const t of (data || []) as { id: string; ma_ho: string; ngay_danh_dong: string; csr_du_kien: string | null }[]) tanks.set(t.id, t)
  }
  return rows.map((r) => {
    const t = tanks.get(r.tank_id)
    return { tank_id: r.tank_id, ma_ho: t?.ma_ho || "—", ngay_danh_dong: t?.ngay_danh_dong || "", csr: t?.csr_du_kien || null,
      mooney: r.mooney == null ? null : Number(r.mooney), lp152: Number(r.lp152_g_per_tan) }
  }).sort((a, b) => b.ngay_danh_dong.localeCompare(a.ngay_danh_dong))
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
