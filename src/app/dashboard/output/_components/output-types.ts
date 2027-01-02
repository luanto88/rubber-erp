import { buildDispatchTripRef, getKLFromTrip, loadDispatchTripsByUids } from "@/lib/storage-detail"
import { formatDateDisplay, getFactoryTodayISO, normalizeDateInput } from "@/lib/date-utils"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { resolveTmVehicle } from "@/lib/tm-vehicle-code"

export type WarnCode =
  | "NO_DISPATCH_DATE"
  | "VEHICLE_NOT_FOUND"
  | "CHUYEN_NOT_FOUND"
  | "DOI_MISMATCH"
  | "ZERO_KL"
  | "DUPLICATE_IN_FILE"
  | "DUPLICATE_IN_SYSTEM"
  | "UNKNOWN_NOTE"
  | "DRC_INVALID"
  | "MN_FROM_HO"

export interface ProductionRecord {
  id: string
  factory_id: string
  ngay: string
  doi: number | null
  so_xe: string
  chuyen: number
  tai_xe: string | null
  mn_tuoi: number; mn_drc: number; mn_kho: number
  ct_tuoi: number; ct_drc: number; ct_kho: number
  dct_tuoi: number; dct_drc: number; dct_kho: number
  dkt_tuoi: number; dkt_drc: number; dkt_kho: number
  dt_tuoi: number; dt_drc: number; dt_kho: number
  dispatch_entry_id: string | null
  warn_codes: WarnCode[]
  import_batch_id: string | null
  ghi_chu: string | null
  ghi_chu_tu_do?: string | null
  ma_nguon?: string | null
  created_by: string | null
  nguoi_upload: string | null
  created_at: string
  updated_at: string
}

export interface ParsedSlRow {
  row_index: number
  ngay: string
  doi: number | null
  ma_nguon?: string
  base_xe: string
  chuyen: number
  /** false = file không có cột Chuyến (mẫu SLRpt) — chuyến được ghép tự động từ Điều xe. */
  chuyen_tu_file?: boolean
  /** Mã xe đúng như ghi trong file (vd "TM12") — đọc lại theo Điều xe trong matchRows. */
  so_xe_raw?: string
  /** true khi mã trong file đã được tách xe + chuyến (vd "TM12" → TM1 chuyến 2). */
  xe_tach_chuyen?: boolean
  ghi_chu: string
  ghi_chu_tu_do?: string
  mn_tuoi: number; mn_drc: number; mn_kho: number
  ct_tuoi: number; ct_drc: number; ct_kho: number
  dct_tuoi: number; dct_drc: number; dct_kho: number
  dkt_tuoi: number; dkt_drc: number; dkt_kho: number
  dt_tuoi: number; dt_drc: number; dt_kho: number
}

export interface MatchedSlRow extends ParsedSlRow {
  dispatch_entry_id: string | null
  tai_xe: string | null
  warn_codes: WarnCode[]
}

export type ProductionRecordInsert = Omit<ProductionRecord, "id" | "created_at" | "updated_at">

export interface OutputSummary {
  doi: number | null
  ma_nguon?: string | null
  so_xe: string
  chuyen: number
  tai_xe: string | null
  tong_tuoi: number
  tong_kho: number
  so_ban_ghi: number
}

export interface OutputFormData {
  ngay: string
  doi: number | ""
  ma_nguon: string
  so_xe: string
  chuyen: number | ""
  tai_xe: string
  mn_tuoi: string; mn_drc: string; mn_kho: string
  ct_tuoi: string; ct_drc: string; ct_kho: string
  dct_tuoi: string; dct_drc: string; dct_kho: string
  dkt_tuoi: string; dkt_drc: string; dkt_kho: string
  dt_tuoi: string; dt_drc: string; dt_kho: string
  ghi_chu: string
  ghi_chu_tu_do: string
}

export type OutputFormState = OutputFormData

export function emptyOutputForm(): OutputFormData {
  return {
    ngay: getFactoryTodayISO(),
    doi: "",
    ma_nguon: "cs",
    so_xe: "",
    chuyen: 1,
    tai_xe: "",
    mn_tuoi: "", mn_drc: "", mn_kho: "",
    ct_tuoi: "", ct_drc: "", ct_kho: "",
    dct_tuoi: "", dct_drc: "", dct_kho: "",
    dkt_tuoi: "", dkt_drc: "", dkt_kho: "",
    dt_tuoi: "", dt_drc: "", dt_kho: "",
    ghi_chu: "",
    ghi_chu_tu_do: "",
  }
}

/**
 * 5 loại mủ của Sản lượng — nguồn DUY NHẤT cho nhãn + cột KL (trang danh sách, form, import, PDF).
 * Trước đây lặp lại 4 nơi.
 */
export const OUTPUT_MATERIALS = [
  { key: "mn", label: "Mủ nước", shortLabel: "Nước", tuoiKey: "mn_tuoi", khoKey: "mn_kho" },
  { key: "ct", label: "Mủ chén", shortLabel: "Chén", tuoiKey: "ct_tuoi", khoKey: "ct_kho" },
  { key: "dct", label: "Mủ đông chén", shortLabel: "ĐChén", tuoiKey: "dct_tuoi", khoKey: "dct_kho" },
  { key: "dkt", label: "Mủ đông khối", shortLabel: "ĐKhối", tuoiKey: "dkt_tuoi", khoKey: "dkt_kho" },
  { key: "dt", label: "Mủ dây", shortLabel: "Dây", tuoiKey: "dt_tuoi", khoKey: "dt_kho" },
] as const

/** So sánh số xe theo thứ tự tự nhiên ("2A" trước "10A"). */
export function compareSoXe(a: string, b: string) {
  return a.localeCompare(b, "vi", { numeric: true, sensitivity: "base" })
}

export function parseVehicleCode(raw: string): { base_xe: string; chuyen: number } {
  const s = raw.trim().toUpperCase().replace(/^0+(\d)/, "$1")
  // Chỉ nhận diện số chuyến ở đuôi nếu là 1 chữ số (chuyến 1-9 cho xe nội bộ như 13A1, 13A2, 8B1, 8B2)
  // Nếu đuôi có từ 2 chữ số trở lên (như 3A1064, 2B1234), đây là biển số xe, không cắt chuyến
  const m = s.match(/^(\d+[A-Z]+)(\d)$/)
  if (!m) return { base_xe: s, chuyen: 1 }
  return { base_xe: m[1], chuyen: parseInt(m[2]) }
}

/**
 * Đọc mã xe trong file sản lượng DỰA VÀO Điều xe của chính ngày đó, để tách đúng số chuyến ghi
 * dính đuôi kể cả mã xe bắt đầu bằng chữ (vd "TM12" = xe TM1 chuyến 2, "1A2" = xe 1A chuyến 2):
 *  1. Mã nguyên văn có trong Điều xe ngày đó → là chính số xe (giữ X01, N02, TM1, 3A1064…).
 *  2. Bỏ 1 chữ số cuối (1-9) mà ra số xe có trong Điều xe → chữ số đó là số chuyến.
 *  3. Không khớp gì → quay về quy tắc cũ `parseVehicleCode`.
 * `split` = true khi mã trong file đã được tách thành xe + chuyến.
 */
export function resolveVehicleTrip(
  raw: string,
  vehiclesOfDay: Set<string> | undefined,
): { base_xe: string; chuyen: number; split: boolean; fromSuffix: boolean } {
  const s = raw.trim().toUpperCase().replace(/^0+(\d)/, "$1")
  if (vehiclesOfDay?.has(s)) return { base_xe: s, chuyen: 1, split: false, fromSuffix: false }
  // Xe thu mua: "TM9", "TM09", "TM 9 (3A-1106)" = cùng khách ⇒ mã theo khách trong Điều xe (TM09_RITHY).
  if (vehiclesOfDay) {
    const tm = resolveTmVehicle(raw, vehiclesOfDay)
    if (tm) return tm.chuyen
      ? { base_xe: tm.code, chuyen: tm.chuyen, split: true, fromSuffix: true }
      : { base_xe: tm.code, chuyen: 1, split: false, fromSuffix: false }
  }
  const m = s.match(/^(.+?)([1-9])$/)
  if (m && vehiclesOfDay?.has(m[1])) {
    return { base_xe: m[1], chuyen: parseInt(m[2]), split: true, fromSuffix: true }
  }
  const p = parseVehicleCode(s)
  return { ...p, split: p.base_xe !== s, fromSuffix: p.base_xe !== s }
}

export function buildProductionRecordKey(input: {
  ngay: string
  doi: number | null | undefined
  so_xe: string
  chuyen: number
  ma_nguon?: string | null
}) {
  return `${normalizeDateInput(input.ngay)}__${input.doi ?? 0}__${input.so_xe.trim().toUpperCase()}__${input.chuyen}__${input.ma_nguon || "cs"}`
}

export function totalTuoi(r: Pick<ProductionRecord, "mn_tuoi"|"ct_tuoi"|"dct_tuoi"|"dkt_tuoi"|"dt_tuoi">): number {
  return (r.mn_tuoi ?? 0) + (r.ct_tuoi ?? 0) + (r.dct_tuoi ?? 0) + (r.dkt_tuoi ?? 0) + (r.dt_tuoi ?? 0)
}

export function totalKho(r: Pick<ProductionRecord, "mn_kho"|"ct_kho"|"dct_kho"|"dkt_kho"|"dt_kho">): number {
  return (r.mn_kho ?? 0) + (r.ct_kho ?? 0) + (r.dct_kho ?? 0) + (r.dkt_kho ?? 0) + (r.dt_kho ?? 0)
}

export const WARN_LABELS: Record<string, string> = {
  NO_DISPATCH_DATE: "Không có bảng điều xe ngày này",
  VEHICLE_NOT_FOUND: "Xe không có trong điều xe",
  CHUYEN_NOT_FOUND: "Không tìm thấy chuyến này trong điều xe",
  DOI_MISMATCH: "Đội không khớp điểm giao nhận",
  ZERO_KL: "Tất cả KL bằng 0",
  DUPLICATE_IN_FILE: "Trùng xe+chuyến trong cùng file",
}

export const WARN_SEVERITY: Record<string, "red" | "amber" | "slate"> = {
  NO_DISPATCH_DATE: "red",
  VEHICLE_NOT_FOUND: "red",
  CHUYEN_NOT_FOUND: "amber",
  DOI_MISMATCH: "amber",
  ZERO_KL: "slate",
  DUPLICATE_IN_FILE: "amber",
}

WARN_LABELS.DUPLICATE_IN_SYSTEM = "Đã có sản lượng trùng trong hệ thống"
WARN_SEVERITY.DUPLICATE_IN_SYSTEM = "amber"

WARN_LABELS.UNKNOWN_NOTE = "Ghi chú lạ — chưa có trong danh mục"
WARN_SEVERITY.UNKNOWN_NOTE = "red"

WARN_LABELS.DRC_INVALID = "DRC ngoài 0–100% — sửa file"
WARN_SEVERITY.DRC_INVALID = "red"

WARN_LABELS.MN_FROM_HO = "Chuyến đang ở hồ Mủ nước — số mới sẽ cập nhật sang hồ"
WARN_SEVERITY.MN_FROM_HO = "slate"

// 2 mã DUY NHẤT thực sự chặn import (throw Error trong handleConfirm), khác với phần còn
// lại của warn_codes vốn chỉ là thông tin tham khảo, không chặn nghiệp vụ (xem
// .claude/rules/15-output-module.md). DUPLICATE_IN_FILE chặn toàn bộ file (lỗi cấu trúc,
// không thể bỏ qua từng dòng); UNKNOWN_NOTE chặn theo từng dòng, có thể "Nhập phần hợp lệ,
// bỏ qua phần lỗi" ở bước xem trước.
export const BLOCKING_WARN_CODES: ReadonlySet<WarnCode> = new Set(["DUPLICATE_IN_FILE", "UNKNOWN_NOTE", "DRC_INVALID"])

type DispatchKg = {
  mn_tuoi: number
  mn_kho: number
  ct_tuoi: number
  ct_kho: number
  dct_tuoi: number
  dct_kho: number
  dkt_tuoi: number
  dkt_kho: number
  dt_tuoi: number
  dt_kho: number
}

const ZERO_KG: DispatchKg = {
  mn_tuoi: 0,
  mn_kho: 0,
  ct_tuoi: 0,
  ct_kho: 0,
  dct_tuoi: 0,
  dct_kho: 0,
  dkt_tuoi: 0,
  dkt_kho: 0,
  dt_tuoi: 0,
  dt_kho: 0,
}

async function syncStorageTotalsFromTripUids(
  factoryId: string,
  tripRefs: string[],
  supabase: import("@supabase/supabase-js").SupabaseClient,
) {
  const uniqueUids = [...new Set(tripRefs.filter(Boolean))]
  if (uniqueUids.length === 0) return

  const ngans = await fetchAllPaginated<{ id: string; loai_nl: string; trips?: string[]; la_ho?: boolean | null }>((from, to) =>
    supabase
      .from("ngans")
      // "*" để chạy cả khi chưa có cột la_ho (migration 20261251)
      .select("*")
      .eq("factory_id", factoryId)
      .order("id")
      .range(from, to),
  ).catch((err: { message?: string }) => { throw new Error(err?.message || "Không tải được ngăn lưu") })

  // Hồ Mủ nước bỏ qua: 1 chuyến chia nhiều hồ, KL hồ do RPC latex_tank_save tính.
  const affected = (ngans ?? []).filter((ngan: { trips?: string[]; la_ho?: boolean | null }) =>
    !ngan.la_ho && (ngan.trips ?? []).some((uid) => uniqueUids.includes(uid)),
  )
  if (affected.length === 0) return

  const allTripUids = [...new Set(affected.flatMap((ngan: { trips?: string[] }) => ngan.trips ?? []))]
  const trips = await loadDispatchTripsByUids(factoryId, allTripUids, undefined, supabase)
  const tripMap = new Map(trips.map((trip) => [trip.ref, trip] as const))

  await Promise.all(
    affected.map(async (ngan: { id: string; loai_nl: string; trips?: string[] }) => {
      let tong_tuoi = 0
      let tong_kho = 0
      for (const uid of ngan.trips ?? []) {
        const trip = tripMap.get(uid)
        if (!trip) continue
        const kl = getKLFromTrip(trip, ngan.loai_nl)
        tong_tuoi += kl.tuoi
        tong_kho += kl.kho
      }
      const { error } = await supabase
        .from("ngans")
        .update({
          tong_tuoi: Math.round(tong_tuoi * 100) / 100,
          tong_kho: Math.round(tong_kho * 100) / 100,
        })
        .eq("id", ngan.id)
      if (error) throw new Error(error.message)
    }),
  )
}

export async function writeBackToDispatch(
  factoryId: string,
  ngay: string,
  supabase: import("@supabase/supabase-js").SupabaseClient,
): Promise<void> {
  const normalizedNgay = normalizeDateInput(ngay)
  if (!normalizedNgay) {
    throw new Error(`Ngày không hợp lệ: ${formatDateDisplay(ngay) || ngay}`)
  }

  const { data: prods, error: prodsError } = await supabase
    .from("production_records")
    .select("so_xe,chuyen,ghi_chu,ma_nguon,mn_tuoi,mn_kho,ct_tuoi,ct_kho,dct_tuoi,dct_kho,dkt_tuoi,dkt_kho,dt_tuoi,dt_kho")
    .eq("factory_id", factoryId)
    .eq("ngay", normalizedNgay)

  if (prodsError) throw new Error(prodsError.message)

  const groups = new Map<string, DispatchKg>()
  const notesByKey = new Map<string, Set<string>>()
  for (const p of (prods ?? []) as Array<Record<string, unknown>>) {
    const key = `${p.so_xe}:${p.chuyen}`
    const g = groups.get(key) ?? { ...ZERO_KG }
    g.mn_tuoi += Number(p.mn_tuoi ?? 0); g.mn_kho += Number(p.mn_kho ?? 0)
    g.ct_tuoi += Number(p.ct_tuoi ?? 0); g.ct_kho += Number(p.ct_kho ?? 0)
    g.dct_tuoi += Number(p.dct_tuoi ?? 0); g.dct_kho += Number(p.dct_kho ?? 0)
    g.dkt_tuoi += Number(p.dkt_tuoi ?? 0); g.dkt_kho += Number(p.dkt_kho ?? 0)
    g.dt_tuoi += Number(p.dt_tuoi ?? 0); g.dt_kho += Number(p.dt_kho ?? 0)
    groups.set(key, g)

    const noteSet = notesByKey.get(key) ?? new Set<string>()
    const n = String(p.ghi_chu ?? "").trim() || (p.ma_nguon === "m" ? "TM" : "")
    noteSet.add(n)
    notesByKey.set(key, noteSet)
  }

  const entries = await fetchAllPaginated<{ id: string; ngay: string; day_chuyen?: string | null; rows?: Array<Record<string, unknown>> }>((from, to) =>
    supabase
      .from("dispatch_entries")
      .select("id,ngay,day_chuyen,rows")
      .eq("factory_id", factoryId)
      .order("id")
      .range(from, to),
    500,
  ).catch((err: { message?: string }) => { throw new Error(err?.message || "Không tải được phiếu điều xe") })
  if (!entries.length) return

  const fmt = (n: number) => String(Math.round(n * 100) / 100)
  const wdrc = (kho: number, tuoi: number) => tuoi > 0 ? String(Math.round(kho / tuoi * 10000) / 100) : "0"
  const buildDispatchPayload = (g: DispatchKg) => ({
    kl_mn: fmt(g.mn_tuoi), kl_mnk: fmt(g.mn_kho), drc_mn: wdrc(g.mn_kho, g.mn_tuoi),
    kl_ct: fmt(g.ct_tuoi), kl_ck: fmt(g.ct_kho), drc_c: wdrc(g.ct_kho, g.ct_tuoi),
    kl_dct: fmt(g.dct_tuoi), kl_dck: fmt(g.dct_kho), drc_dc: wdrc(g.dct_kho, g.dct_tuoi),
    kl_dkt: fmt(g.dkt_tuoi), kl_dkk: fmt(g.dkt_kho), drc_dk: wdrc(g.dkt_kho, g.dkt_tuoi),
    kl_dt: fmt(g.dt_tuoi), kl_dk: fmt(g.dt_kho), drc_d: wdrc(g.dt_kho, g.dt_tuoi),
  })

  const affectedTripUids = new Set<string>()

  // Cùng ngày có thể có 2 phiếu (Mủ tạp + Mủ nước) chứa cùng xe/chuyến. KL Mủ nước chỉ ghi vào dòng Mủ nước,
  // KL Mủ tạp chỉ ghi vào dòng Mủ tạp; xe/chuyến chỉ có ở 1 dây chuyền (dữ liệu cũ) thì ghi đủ như trước.
  const lineOfRow = (entry: { day_chuyen?: string | null }, row: Record<string, unknown>) => {
    const dc = String(row.day_chuyen ?? entry.day_chuyen ?? "").trim()
    return dc === "Mủ nước" ? "nuoc" : dc ? "tap" : ""
  }
  const rowKey = (row: Record<string, unknown>) =>
    `${parseVehicleCode(String(row.so_xe ?? "").trim().toUpperCase()).base_xe}:${Number(row.chuyen ?? 1)}`
  const linesByKey = new Map<string, Set<string>>()
  for (const entry of entries) {
    for (const row of entry.rows ?? []) {
      if (normalizeDateInput(String(row._date ?? entry.ngay)) !== normalizedNgay) continue
      const line = lineOfRow(entry, row)
      if (!line) continue
      const k = rowKey(row)
      const set = linesByKey.get(k) ?? new Set<string>()
      set.add(line)
      linesByKey.set(k, set)
    }
  }
  const MN_KEYS = ["kl_mn", "kl_mnk", "drc_mn"] as const
  const TAP_KEYS = ["kl_ct", "kl_ck", "drc_c", "kl_dct", "kl_dck", "drc_dc", "kl_dkt", "kl_dkk", "drc_dk", "kl_dt", "kl_dk", "drc_d"] as const

  await Promise.all(
    entries.map(async (entry) => {
      // Cột `ngay` lẫn định dạng (YYYY-MM-DD / dd/mm/yyyy) nên lọc ở client theo ngày chuẩn hoá.
      // Phiếu không có dòng nào thuộc ngày đang ghi → bỏ qua hẳn, KHÔNG UPDATE (trước đây mọi
      // phiếu của nhà máy đều bị ghi lại kèm updated_at=now(), làm badge "Đã ký — dữ liệu đã
      // đổi" báo sai cho mọi phiếu đã ký).
      let touchesDay = false
      const nextRows = (entry.rows ?? []).map((row) => {
        const rowDate = normalizeDateInput(String(row._date ?? entry.ngay))
        if (rowDate !== normalizedNgay) return row
        touchesDay = true
        const rawSoXe = String(row.so_xe ?? "").trim().toUpperCase()
        const rowChuyen = Number(row.chuyen ?? 1)
        const keyExact = `${rawSoXe}:${rowChuyen}`
        const keyParsed = `${parseVehicleCode(rawSoXe).base_xe}:${rowChuyen}`
        const groupKg = groups.get(keyExact) ?? groups.get(keyParsed)
        // Chuyến không còn bản ghi sản lượng nào ⇒ GIỮ NGUYÊN KL đang có trên điều xe (rule 15),
        // không ghi 0 — KL có thể đã nhập tay ở Điều xe ("Nhập KL") hoặc đang chờ sản lượng.
        if (!groupKg) return row
        const payload: Record<string, string> = buildDispatchPayload(groupKg)
        const line = lineOfRow(entry, row)
        const lines = linesByKey.get(rowKey(row))
        if (line === "tap" && lines?.has("nuoc")) for (const k of MN_KEYS) payload[k] = ""
        if (line === "nuoc" && lines?.has("tap")) for (const k of TAP_KEYS) payload[k] = ""
        const next = {
          ...(row as Record<string, unknown>),
          ...payload,
          _date: rowDate,
        } as Record<string, unknown>
        if (String(row.ghi_chu ?? "").trim() === "") {
          const noteSet = notesByKey.get(keyExact) ?? notesByKey.get(keyParsed)
          if (noteSet && noteSet.size === 1) {
            const [onlyNote] = [...noteSet]
            if (onlyNote) next.ghi_chu = onlyNote
          }
        }
        const uid = String(next.uid ?? "")
        const ref = buildDispatchTripRef({
          dispatchEntryId: entry.id,
          rowId: String(next.row_id ?? next.uid ?? ""),
          uid,
        })
        if (ref) affectedTripUids.add(ref)
        if (uid) affectedTripUids.add(uid)
        return next
      })

      if (!touchesDay) return
      // Chỉ ghi khi nội dung thật sự đổi — ghi lại y nguyên vẫn đẩy updated_at, không cần thiết.
      if (JSON.stringify(nextRows) === JSON.stringify(entry.rows ?? [])) return

      const { error } = await supabase
        .from("dispatch_entries")
        .update({ rows: nextRows, updated_at: new Date().toISOString() })
        .eq("id", entry.id)

      if (error) throw new Error(error.message)
    }),
  )

  if (affectedTripUids.size > 0) {
    await syncStorageTotalsFromTripUids(factoryId, [...affectedTripUids], supabase)
  }
}
