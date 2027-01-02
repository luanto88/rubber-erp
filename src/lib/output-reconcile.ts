import ExcelJS from "exceljs"
import type { ParsedOutputReport, ParsedSlTruckRow } from "@/lib/output-parser"
import {
  buildLoThuHoach,
  calcManhattanKm,
  getAllowedDoi,
  resolveTripDoiNhos,
  type DiemGN,
} from "@/lib/dispatch-master"
import { normalizeDateInput } from "@/lib/date-utils"
import {
  buildProductionRecordKey,
  resolveVehicleTrip,
} from "@/app/dashboard/output/_components/output-types"

export type ReconcileLine = "Mủ tạp" | "Mủ nước"

export type LatexMatKey = "mn" | "ct" | "dct" | "dkt" | "dt"

export const LATEX_MATERIAL_KEYS: readonly LatexMatKey[] = ["mn", "ct", "dct", "dkt", "dt"]

export interface AddedWeightRow {
  id: string
  ngay?: string
  raw_xe: string
  base_xe: string
  doi_raw: string
  doi: number | null
  doi_nho: string | null
  ref_dct_tuoi?: number
  ref_dt_tuoi?: number
  add_mn_tuoi: number
  add_ct_tuoi: number
  add_dct_tuoi: number
  add_dkt_tuoi: number
  add_dt_tuoi: number
  source: "ocr" | "excel" | "manual"
}

export interface AddedRowValidation {
  id: string
  unknownDoiNho: boolean
  invalidVehicle: boolean
  zeroAdded: boolean
  message: string
}

export interface TeamCrossDiff {
  doi: number
  ctyDry: number
  doiDry: number
  ctyDctTuoi: number
  doiDctTuoi: number
  diffDry: number
  matched: boolean
}

export interface CrossCheckResult {
  hasCompanyFile: boolean
  dateMismatch: boolean
  ctyDate: string
  doiDate: string
  thuMuaDry: number
  companyTotalDry: number
  detailTotalDry: number
  teamDiffs: TeamCrossDiff[]
  allMatched: boolean
}

export interface DispatchEntryLite {
  id: string
  ngay: string
  day_chuyen?: string | null
  chung_nhan?: string | null
  trang_thai_duyet?: string | null
  rows: Record<string, unknown>[]
}

/** Phiếu Điều xe thu mua = chứng nhận "Không" (thu mua không có chứng nhận; chỉ nông trường đội 1-12 có PEFC CS). */
export function isThuMuaDispatchEntry(e: Pick<DispatchEntryLite, "chung_nhan">): boolean {
  return String(e.chung_nhan ?? "").trim().toLowerCase() === "không"
}

/**
 * Phiếu Điều xe thuần Thu mua dựa theo NỘI DUNG dòng (dùng để phát hiện phiếu thu mua bị lưu nhầm "PEFC CS").
 * Không dùng thay `isThuMuaDispatchEntry` cho mục đích ghi dữ liệu thu mua (tránh ghi thu mua vào phiếu PEFC CS).
 */
export function isPureThuMuaDispatchEntry(e: Pick<DispatchEntryLite, "rows">): boolean {
  const rows = Array.isArray(e.rows) ? e.rows : []
  const nonEmpty = rows.filter((r) => {
    const hasXe = Boolean(String(r.so_xe ?? "").trim())
    const hasNote = Boolean(String(r.ghi_chu ?? "").trim())
    const hasDiem = Array.isArray(r.diem_gn) && r.diem_gn.length > 0
    return hasXe || hasNote || hasDiem
  })
  if (nonEmpty.length === 0) return false
  return nonEmpty.every((r) => {
    const note = String(r.ghi_chu ?? "").trim().toUpperCase()
    if (note === "TM") return true
    const hasDiem = Array.isArray(r.diem_gn) && r.diem_gn.length > 0
    const hasDoi = Array.isArray(r.doi) && r.doi.length > 0
    const soXe = String(r.so_xe ?? "").trim()
    return !hasDiem && !hasDoi && /^TM\d+/i.test(soXe)
  })
}

function computePatchUnresolvedReasons(params: {
  thuMua: boolean
  soXe: string
  taiXe: string
  diemGn: string[]
  doi: number | null
  dois: number[]
  phien: string[]
  stopsDetail?: Array<{ diem: string; phien: string[] }> | null
  requireDoiMatch: boolean
}): string[] {
  if (params.thuMua) {
    return !params.soXe.trim() ? ["Thiếu số xe"] : []
  }
  const reasons: string[] = []
  if (!params.taiXe.trim()) reasons.push("Thiếu tài xế")
  if (params.diemGn.length === 0) {
    reasons.push("Chưa chọn Điểm giao nhận")
  } else if (params.requireDoiMatch && params.doi && !params.dois.includes(params.doi)) {
    reasons.push(`Điểm GN (${params.diemGn.join(", ")}) không thuộc Đội ${params.doi}`)
  }
  if (!hasValidPhien(params.phien, params.stopsDetail, params.diemGn)) {
    reasons.push("Chưa chọn Phiên thu hoạch (EUDR)")
  }
  return reasons
}

/** Dòng sản lượng thu mua: đội 0 hoặc ghi chú "TM". */
export function isThuMuaRow(r: { doi?: number | null; ghi_chu?: string | null }): boolean {
  return r.doi === 0 || String(r.ghi_chu ?? "").trim().toUpperCase() === "TM"
}

export const THU_MUA_UNKNOWN = "Không xác định"
export const VIRTUAL_THU_MUA_ENTRY_PREFIX = "__new_thu_mua__"

export function virtualThuMuaEntryId(line: ReconcileLine): string {
  return `${VIRTUAL_THU_MUA_ENTRY_PREFIX}${line}`
}

export function isVirtualThuMuaEntryId(id: string | null | undefined): boolean {
  return Boolean(id && id.startsWith(VIRTUAL_THU_MUA_ENTRY_PREFIX))
}

export const PHIEN_OPTIONS = ["Phiên A", "Phiên B", "Phiên C", "Phiên D"] as const

export function normalizePhienList(list: string[] | null | undefined): string[] {
  if (!Array.isArray(list)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of list) {
    const trimmed = String(raw ?? "").trim()
    if (!trimmed) continue
    const m = /^(?:phiên\s*)?([a-d])$/i.exec(trimmed)
    const normalized = m ? `Phiên ${m[1].toUpperCase()}` : trimmed
    if (!seen.has(normalized)) {
      seen.add(normalized)
      out.push(normalized)
    }
  }
  return out
}

export function hasValidPhien(
  phien: string[] | null | undefined,
  stopsDetail?: Array<{ diem: string; phien: string[] }> | null,
  diemGn?: string[],
): boolean {
  if (diemGn && diemGn.length > 0) {
    for (const d of diemGn) {
      const stopEntry = Array.isArray(stopsDetail)
        ? stopsDetail.find((s) => s.diem === d)
        : undefined
      const eff = stopEntry ? stopEntry.phien : phien
      if (normalizePhienList(eff).length === 0) return false
    }
    return true
  }
  if (normalizePhienList(phien).length > 0) return true
  return Boolean(
    Array.isArray(stopsDetail) &&
      stopsDetail.some((s) => normalizePhienList(s.phien).length > 0),
  )
}

export function formatTripPhien(
  phien: string[] | null | undefined,
  stopsDetail?: Array<{ diem: string; phien: string[] }> | null,
  diemGn?: string[],
): string {
  if (Array.isArray(stopsDetail) && stopsDetail.some((s) => normalizePhienList(s.phien).length > 0)) {
    const stops = diemGn && diemGn.length > 0 ? diemGn : stopsDetail.map((s) => s.diem)
    return stops
      .map((d) => {
        const stopEntry = stopsDetail.find((s) => s.diem === d)
        const eff = normalizePhienList(stopEntry ? stopEntry.phien : phien)
        return `${d}: ${eff.join(", ") || "Chưa chọn"}`
      })
      .join(" · ")
  }
  return normalizePhienList(phien).join(", ")
}

export interface ReconciledRow extends ParsedSlTruckRow {
  uid: string
  is_phantom: boolean
  ghi_chu: string
  source_added_id?: string
  doi_nho_hint?: string | null
  line: ReconcileLine
  dispatch_entry_id: string | null
  dispatch_row_uid: string | null
  tai_xe: string
  diem_gn: string[]
  phien: string[]
  stops_detail: Array<{ diem: string; phien: string[] }> | null
  status: "match_ready" | "auto_patch" | "needs_input" | "warn_duplicate" | "error_blocking"
  warnings: string[]
  blockingErrors: string[]
  selected: boolean
}

export type DispatchPatchKind =
  | "swap_vehicle"
  | "update_trip"
  | "add_real_trip"
  | "add_phantom_trip"

export interface DispatchPatchItem {
  id: string
  kind: DispatchPatchKind
  target_entry_id: string | null
  line: ReconcileLine
  target_row_uid?: string
  source_row_uid?: string
  old_so_xe?: string
  so_xe: string
  chuyen: number
  doi: number | null
  doi_nho_hint?: string | null
  tai_xe: string
  diem_gn: string[]
  phien: string[]
  stops_detail?: Array<{ diem: string; phien: string[] }> | null
  lo_trinh: string[]
  so_km: number
  ghi_chu: string
  needs_manual_route: boolean
  unresolvedReasons?: string[]
  reason: string
  enabled: boolean
  linked_output_uid: string
  is_thu_mua?: boolean
  create_new_entry?: boolean
}

export interface PatchOverride {
  so_xe?: string
  tai_xe?: string
  diem_gn?: string[]
  phien?: string[]
  chuyen?: number
  enabled?: boolean
}

export interface ReconcileResult {
  rows: ReconciledRow[]
  patches: DispatchPatchItem[]
  addedValidations: AddedRowValidation[]
  hasBlockingErrors: boolean
  hasUnknownDoiNho: boolean
  hasUnresolvedManualRoute: boolean
  missingPhienCount: number
  mislabeledThuMuaCount: number
  realCount: number
  phantomCount: number
  totalRealDry: number
  totalPhantomDry: number
  totalCombinedDry: number
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

export function normalizeVehicleBase(raw: string): string {
  return String(raw || "").trim().toUpperCase().replace(/^0+(\d)/, "$1")
}

/**
 * Chuẩn hóa chuỗi Đội / Đội nhỏ từ bảng Số thêm vô:
 * - "3,4" / "3.4" -> { doi: 3, doi_nho: "3.4" }
 * - "1" / "Đội 1" -> { doi: 1, doi_nho: null }
 */
export function parseDoiOrDoiNho(raw: string): { doi: number | null; doi_nho: string | null } {
  const s = String(raw || "").trim().replace(",", ".")
  if (!s) return { doi: null, doi_nho: null }

  const smallMatch = s.match(/^(?:đội\s*)?(\d+)\.(\d+)$/i)
  if (smallMatch) {
    const major = parseInt(smallMatch[1], 10)
    const minor = parseInt(smallMatch[2], 10)
    if (major >= 0 && major <= 20) {
      return { doi: major, doi_nho: `${major}.${minor}` }
    }
  }

  const majorMatch = s.match(/^(?:đội\s*)?(\d+)$/i)
  if (majorMatch) {
    const major = parseInt(majorMatch[1], 10)
    if (major >= 0 && major <= 20) {
      return { doi: major, doi_nho: null }
    }
  }

  return { doi: null, doi_nho: null }
}

export function validateAddedRows(
  addedRows: AddedWeightRow[],
  deliveryPoints: DiemGN[],
): AddedRowValidation[] {
  const validDoiNhos = new Set(
    deliveryPoints.map((p) => (p.doi_nho || "").trim()).filter(Boolean),
  )

  return addedRows.map((r) => {
    const msgs: string[] = []
    let unknownDoiNho = false
    if (r.doi_nho && validDoiNhos.size > 0 && !validDoiNhos.has(r.doi_nho)) {
      unknownDoiNho = true
      msgs.push(`Đội nhỏ "${r.doi_nho}" lạ (không có trong danh mục Điều xe)`)
    }
    const invalidVehicle = !normalizeVehicleBase(r.base_xe || r.raw_xe)
    if (invalidVehicle) msgs.push("Thiếu số xe")

    const addedSum =
      (r.add_mn_tuoi || 0) +
      (r.add_ct_tuoi || 0) +
      (r.add_dct_tuoi || 0) +
      (r.add_dkt_tuoi || 0) +
      (r.add_dt_tuoi || 0)
    const zeroAdded = addedSum <= 0
    if (zeroAdded) msgs.push("Số thêm vô = 0")

    return {
      id: r.id,
      unknownDoiNho,
      invalidVehicle,
      zeroAdded,
      message: msgs.join("; "),
    }
  })
}

export function crossCheckCompanyVsTeam(
  slDoi: ParsedOutputReport | null,
  slCty: ParsedOutputReport | null,
): CrossCheckResult {
  const doiRows = slDoi?.rows || []
  const detailTotalDry = round2(doiRows.reduce((s, r) => s + (r.tong_kho || 0), 0))

  if (!slCty) {
    return {
      hasCompanyFile: false,
      dateMismatch: false,
      ctyDate: "",
      doiDate: slDoi?.detectedDate || "",
      thuMuaDry: 0,
      companyTotalDry: 0,
      detailTotalDry,
      teamDiffs: [],
      allMatched: true,
    }
  }

  const doiAgg = new Map<number, { dry: number; dctTuoi: number }>()
  for (const r of doiRows) {
    const cur = doiAgg.get(r.doi) || { dry: 0, dctTuoi: 0 }
    cur.dry = round2(cur.dry + (r.tong_kho || 0))
    cur.dctTuoi = round2(cur.dctTuoi + (r.dct_tuoi || 0))
    doiAgg.set(r.doi, cur)
  }

  const teamMap = new Map<number, { ctyDry: number; ctyDctTuoi: number }>()
  for (const t of slCty.teamSummaries || []) {
    teamMap.set(t.doi, { ctyDry: t.tong_kho || 0, ctyDctTuoi: t.dct_tuoi || 0 })
  }
  // Đội 0 (Thu mua) nằm ở dòng "Thu mua" riêng của file Toàn công ty, không trong teamSummaries.
  if (doiAgg.has(0) && !teamMap.has(0)) {
    const tm = slCty.thuMuaSummary
    teamMap.set(0, { ctyDry: tm ? tm.tong_kho || 0 : slCty.thuMuaDry || 0, ctyDctTuoi: tm?.dct_tuoi || 0 })
  }

  const allDois = [...new Set([...teamMap.keys(), ...doiAgg.keys()])].sort((a, b) => a - b)
  const teamDiffs: TeamCrossDiff[] = allDois.map((doi) => {
    const cty = teamMap.get(doi) || { ctyDry: 0, ctyDctTuoi: 0 }
    const d = doiAgg.get(doi) || { dry: 0, dctTuoi: 0 }
    const diffDry = round2(cty.ctyDry - d.dry)
    return {
      doi,
      ctyDry: round2(cty.ctyDry),
      doiDry: round2(d.dry),
      ctyDctTuoi: round2(cty.ctyDctTuoi),
      doiDctTuoi: round2(d.dctTuoi),
      diffDry,
      matched: Math.abs(diffDry) <= 0.5,
    }
  })

  const ctyDate = slCty.detectedDate || ""
  const doiDate = slDoi?.detectedDate || ""
  const dateMismatch = Boolean(ctyDate && doiDate && (normalizeDateInput(ctyDate) || ctyDate) !== (normalizeDateInput(doiDate) || doiDate))
  const allMatched = !dateMismatch && teamDiffs.every((t) => t.matched)

  return {
    hasCompanyFile: true,
    dateMismatch,
    ctyDate,
    doiDate,
    thuMuaDry: round2(slCty.thuMuaDry || 0),
    companyTotalDry: round2(slCty.companyTotalDry || 0),
    detailTotalDry,
    teamDiffs,
    allMatched,
  }
}

export function detectRowLine(
  row: Pick<ParsedSlTruckRow, "mn_tuoi" | "mn_kho" | "ct_tuoi" | "dct_tuoi" | "dkt_tuoi" | "dt_tuoi">,
): ReconcileLine {
  const hasMn = (row.mn_tuoi || 0) > 0 || (row.mn_kho || 0) > 0
  const hasTap =
    (row.ct_tuoi || 0) > 0 ||
    (row.dct_tuoi || 0) > 0 ||
    (row.dkt_tuoi || 0) > 0 ||
    (row.dt_tuoi || 0) > 0
  return hasMn && !hasTap ? "Mủ nước" : "Mủ tạp"
}

/**
 * Phiếu Điều xe đích cho 1 dòng sản lượng: cùng dây chuyền, và
 *  - thu mua ⇒ CHỈ phiếu chứng nhận "Không" (không có ⇒ null: không bao giờ ghép / vá vào phiếu PEFC CS);
 *  - nông trường ⇒ ưu tiên phiếu khác "Không".
 */
export function pickTargetDispatchEntry(
  entriesForDate: DispatchEntryLite[],
  line: ReconcileLine,
  thuMua = false,
  preferredVehicles?: ReadonlySet<string>,
): DispatchEntryLite | null {
  if (entriesForDate.length === 0) return null
  const sameLine = entriesForDate.filter((e) => (e.day_chuyen || "Mủ tạp") === line)
  // Thu mua: CHỈ phiếu "Không" cùng dây chuyền (không lấn sang phiếu Mủ nước / PEFC CS).
  if (thuMua) return sameLine.find(isThuMuaDispatchEntry) || null
  // Đội nông trường: không bao giờ ghép vào phiếu thu mua "Không" hoặc phiếu thuần TM bị ghi nhầm PEFC CS.
  const isFarmEntry = (e: DispatchEntryLite) => !isThuMuaDispatchEntry(e) && !isPureThuMuaDispatchEntry(e)
  const sameLineFarm = sameLine.filter(isFarmEntry)
  const pool = sameLineFarm.length > 0 ? sameLineFarm : entriesForDate.filter(isFarmEntry)
  if (pool.length <= 1) return pool[0] || null

  let best: DispatchEntryLite = pool[0]
  let bestMatched = -1
  let bestLen = -1
  for (const e of pool) {
    const rows = (Array.isArray(e.rows) ? e.rows : []).filter(
      (r) => String(r.ghi_chu ?? "").trim().toUpperCase() !== "T",
    )
    const matchedCount = preferredVehicles
      ? rows.filter((r) => preferredVehicles.has(normalizeVehicleBase(String(r.so_xe ?? "")))).length
      : 0
    if (matchedCount > bestMatched || (matchedCount === bestMatched && rows.length > bestLen)) {
      best = e
      bestMatched = matchedCount
      bestLen = rows.length
    }
  }
  return best
}

interface InternalDispatchTrip {
  entryId: string
  line: ReconcileLine
  rowUid: string
  rowIdx: number
  so_xe: string
  chuyen: number
  tai_xe: string
  diem_gn: string[]
  phien: string[]
  stops_detail: Array<{ diem: string; phien: string[] }> | null
  lo_trinh: string[]
  so_km: number
  dois: number[]
  doiNhos: string[]
  ghi_chu: string
  isPhantom: boolean
}

function parseDispatchTripList(
  entriesForDate: DispatchEntryLite[],
  deliveryPoints: DiemGN[],
): InternalDispatchTrip[] {
  const trips: InternalDispatchTrip[] = []
  for (const entry of entriesForDate) {
    const entryLine: ReconcileLine = entry.day_chuyen === "Mủ nước" ? "Mủ nước" : "Mủ tạp"
    const rows = Array.isArray(entry.rows) ? entry.rows : []
    rows.forEach((raw, idx) => {
      const diem_gn = Array.isArray(raw.diem_gn) ? raw.diem_gn.map(String) : []
      const phien = Array.isArray(raw.phien) ? raw.phien.map(String) : []
      const lo_trinh = Array.isArray(raw.lo_trinh) ? raw.lo_trinh.map(String) : []
      const rawDois = Array.isArray(raw.doi) ? raw.doi.map(Number).filter((n) => n > 0) : []
      const dois = rawDois.length > 0 ? rawDois : getAllowedDoi(deliveryPoints, diem_gn)
      const doiNhos = resolveTripDoiNhos(diem_gn, deliveryPoints)
      const so_xe = normalizeVehicleBase(String(raw.so_xe || ""))
      if (!so_xe) return
      const ghi_chu = String(raw.ghi_chu || "").trim()
      const rowLine: ReconcileLine =
        raw.day_chuyen === "Mủ nước" ? "Mủ nước" : raw.day_chuyen === "Mủ tạp" ? "Mủ tạp" : entryLine
      trips.push({
        entryId: entry.id,
        line: rowLine,
        rowUid: String(raw.uid || `${entry.id}_r${idx}`),
        rowIdx: idx,
        so_xe,
        chuyen: Number(raw.chuyen || 1) || 1,
        tai_xe: String(raw.tai_xe || "").trim(),
        diem_gn,
        phien,
        stops_detail: Array.isArray(raw.stops_detail)
          ? (raw.stops_detail as Array<{ diem: string; phien: string[] }>)
          : null,
        lo_trinh,
        so_km: Number(raw.so_km || 0) || 0,
        dois,
        doiNhos,
        ghi_chu,
        isPhantom: ghi_chu.toUpperCase() === "T",
      })
    })
  }
  return trips
}

function recalcRowTotalDry(r: Pick<ParsedSlTruckRow, "mn_kho" | "ct_kho" | "dct_kho" | "dkt_kho" | "dt_kho">): number {
  return round2((r.mn_kho || 0) + (r.ct_kho || 0) + (r.dct_kho || 0) + (r.dkt_kho || 0) + (r.dt_kho || 0))
}

function buildReconciledMaNguon(r: { doi: number | null; ghi_chu?: string | null }): string {
  return r.doi === 0 || (r.ghi_chu || "").trim().toUpperCase() === "TM" ? "m" : "cs"
}

export function reconcileOutputAndDispatch(params: {
  slDoiRows: ParsedSlTruckRow[]
  addedRows: AddedWeightRow[]
  entriesForDate: DispatchEntryLite[]
  deliveryPoints: DiemGN[]
  defaultDriverByVehicle: Map<string, string>
  existingProdKeys: Set<string>
  overrides?: Record<string, PatchOverride>
  knownVehicleCodes?: Iterable<string>
  /** Danh mục Mã nguồn gốc (required_notes). Có truyền ⇒ ghi chú lạ trong file chặn lưu (như Nhập file cũ). */
  knownNotes?: Iterable<string>
}): ReconcileResult {
  const {
    slDoiRows,
    addedRows,
    entriesForDate,
    deliveryPoints,
    defaultDriverByVehicle,
    existingProdKeys,
    overrides = {},
    knownVehicleCodes,
    knownNotes,
  } = params
  const noteSet = knownNotes ? new Set([...knownNotes].map((n) => n.trim().toUpperCase())) : null

  const addedValidations = validateAddedRows(addedRows, deliveryPoints)
  const validationById = new Map(addedValidations.map((v) => [v.id, v]))

  const allDispatchTrips = parseDispatchTripList(entriesForDate, deliveryPoints)
  const vehiclesOfDay = new Set(allDispatchTrips.map((t) => t.so_xe))
  const allKnownVehicles = new Set<string>([
    ...vehiclesOfDay,
    ...defaultDriverByVehicle.keys(),
    ...(knownVehicleCodes ? Array.from(knownVehicleCodes, (c) => String(c || "").trim().toUpperCase()).filter(Boolean) : []),
  ])

  // Chuẩn hóa danh sách dòng từ SL_doi
  interface WorkingRealRow extends ParsedSlTruckRow {
    uid: string
    line: ReconcileLine
    blockingErrors: string[]
    warnings: string[]
  }

  // Tách dòng thật & dòng khống (T) — cả dòng T có sẵn trong file lẫn dòng tách từ bảng Số thêm vô
  interface WorkingPhantomRow extends ParsedSlTruckRow {
    uid: string
    source_added_id: string
    doi_nho_hint: string | null
    line: ReconcileLine
    blockingErrors: string[]
    warnings: string[]
  }

  const workingReal: WorkingRealRow[] = []
  const workingPhantoms: WorkingPhantomRow[] = []

  slDoiRows.forEach((inputRow, idx) => {
    let row = { ...inputRow }
    const thuMua = isThuMuaRow(row)
    if (!row.chuyen_tu_ten) {
      const lookupPool = thuMua ? allKnownVehicles : vehiclesOfDay
      const resolved = resolveVehicleTrip(row.base_xe || row.raw_xe, lookupPool)
      if (resolved.split) {
        row = {
          ...row,
          base_xe: resolved.base_xe,
          chuyen: resolved.chuyen,
          chuyen_tu_ten: true,
        }
      } else if (lookupPool.has(resolved.base_xe) || (thuMua && allKnownVehicles.has(resolved.base_xe))) {
        // Mã thu mua ghi khác cách (TM9 ↔ TM09_RITHY) — resolveVehicleTrip đã đổi về mã trong Điều xe / danh mục xe.
        row.base_xe = resolved.base_xe
      } else {
        row.base_xe = normalizeVehicleBase(row.base_xe || row.raw_xe)
      }
    } else {
      row.base_xe = normalizeVehicleBase(row.base_xe || row.raw_xe)
    }

    const isFilePhantom = (row.ghi_chu || "").trim().toUpperCase() === "T"
    if (isFilePhantom) {
      workingPhantoms.push({
        ...row,
        ghi_chu: "T",
        uid: `phantom_file_${idx}_${row.doi}_${row.base_xe}_${row.chuyen}`,
        source_added_id: "",
        doi_nho_hint: null,
        line: detectRowLine(row),
        blockingErrors: [],
        warnings: [],
      })
      return
    }

    workingReal.push({
      ...row,
      uid: `real_${idx}_${row.doi}_${row.base_xe}_${row.chuyen}`,
      line: detectRowLine(row),
      blockingErrors: [],
      warnings: [],
    })
  })

  // Step A: Tách dòng thật & dòng khống (T) từ bảng Số thêm vô
  const usedRealIndicesForAdded = new Set<number>()

  for (const added of addedRows) {
    const addedTotal =
      (added.add_mn_tuoi || 0) +
      (added.add_ct_tuoi || 0) +
      (added.add_dct_tuoi || 0) +
      (added.add_dkt_tuoi || 0) +
      (added.add_dt_tuoi || 0)
    if (addedTotal <= 0) continue

    const vBase = normalizeVehicleBase(added.base_xe || added.raw_xe)
    if (!vBase) continue

    const vInfo = validationById.get(added.id)
    const warnings: string[] = []
    const blockingErrors: string[] = []
    if (vInfo?.unknownDoiNho) {
      blockingErrors.push(vInfo.message)
    }

    // Tìm dòng thật tương ứng trong SL_doi (ưu tiên khớp đúng xe + đội lớn + chưa ghép thêm vô)
    let matchIdx = workingReal.findIndex(
      (r, idx) =>
        !usedRealIndicesForAdded.has(idx) &&
        r.base_xe === vBase &&
        (added.doi === null || r.doi === added.doi),
    )
    if (matchIdx === -1) {
      matchIdx = workingReal.findIndex(
        (r) => r.base_xe === vBase && (added.doi === null || r.doi === added.doi),
      )
    }
    if (matchIdx === -1) {
      matchIdx = workingReal.findIndex((r) => r.base_xe === vBase)
    }

    if (matchIdx >= 0) {
      usedRealIndicesForAdded.add(matchIdx)
      const real = workingReal[matchIdx]

      const splitMat = (
        tuoiKey: "mn_tuoi" | "ct_tuoi" | "dct_tuoi" | "dkt_tuoi" | "dt_tuoi",
        drcKey: "mn_drc" | "ct_drc" | "dct_drc" | "dkt_drc" | "dt_drc",
        khoKey: "mn_kho" | "ct_kho" | "dct_kho" | "dkt_kho" | "dt_kho",
        addVal: number,
        label: string,
      ) => {
        if (!addVal || addVal <= 0) return { tuoi: 0, drc: 0, kho: 0 }
        const origTuoi = real[tuoiKey] || 0
        const drc = real[drcKey] || 0
        const nextRealTuoi = round2(origTuoi - addVal)
        if (nextRealTuoi < 0) {
          const msg = `Số thêm vô ${label} (${addVal} kg) vượt quá sản lượng gốc (${origTuoi} kg) của xe ${vBase}`
          real.blockingErrors.push(msg)
          blockingErrors.push(msg)
        }
        real[tuoiKey] = Math.max(0, nextRealTuoi)
        real[khoKey] = drc > 0 ? round2((real[tuoiKey] * drc) / 100) : 0
        const phKho = drc > 0 ? round2((addVal * drc) / 100) : 0
        return { tuoi: round2(addVal), drc, kho: phKho }
      }

      const mn = splitMat("mn_tuoi", "mn_drc", "mn_kho", added.add_mn_tuoi, "Mủ nước")
      const ct = splitMat("ct_tuoi", "ct_drc", "ct_kho", added.add_ct_tuoi, "Mủ chén")
      const dct = splitMat("dct_tuoi", "dct_drc", "dct_kho", added.add_dct_tuoi, "Mủ đông chén")
      const dkt = splitMat("dkt_tuoi", "dkt_drc", "dkt_kho", added.add_dkt_tuoi, "Mủ đông khối")
      const dt = splitMat("dt_tuoi", "dt_drc", "dt_kho", added.add_dt_tuoi, "Mủ dây")

      real.tong_kho = recalcRowTotalDry(real)

      const phRow: WorkingPhantomRow = {
        row_index: real.row_index,
        ngay: real.ngay || added.ngay || "",
        doi: added.doi ?? real.doi,
        raw_xe: vBase,
        base_xe: vBase,
        chuyen: 1,
        chuyen_tu_ten: false,
        ghi_chu: "T",
        mn_tuoi: mn.tuoi, mn_drc: mn.drc, mn_kho: mn.kho,
        ct_tuoi: ct.tuoi, ct_drc: ct.drc, ct_kho: ct.kho,
        dct_tuoi: dct.tuoi, dct_drc: dct.drc, dct_kho: dct.kho,
        dkt_tuoi: dkt.tuoi, dkt_drc: dkt.drc, dkt_kho: dkt.kho,
        dt_tuoi: dt.tuoi, dt_drc: dt.drc, dt_kho: dt.kho,
        tong_kho: 0,
        uid: `phantom_${added.id}`,
        source_added_id: added.id,
        doi_nho_hint: added.doi_nho,
        line: real.line,
        blockingErrors,
        warnings,
      }
      phRow.tong_kho = recalcRowTotalDry(phRow)
      workingPhantoms.push(phRow)
    } else {
      // Xe khống không tìm thấy dòng gốc trong SL_doi
      warnings.push(`Xe ${vBase} có trong Số thêm vô nhưng chưa thấy trong file SL_doi`)
      const phRow: WorkingPhantomRow = {
        row_index: 999,
        ngay: added.ngay || slDoiRows[0]?.ngay || "",
        doi: added.doi ?? 1,
        raw_xe: vBase,
        base_xe: vBase,
        chuyen: 1,
        chuyen_tu_ten: false,
        ghi_chu: "T",
        mn_tuoi: added.add_mn_tuoi, mn_drc: 0, mn_kho: 0,
        ct_tuoi: added.add_ct_tuoi, ct_drc: 0, ct_kho: 0,
        dct_tuoi: added.add_dct_tuoi, dct_drc: 0, dct_kho: 0,
        dkt_tuoi: added.add_dkt_tuoi, dkt_drc: 0, dkt_kho: 0,
        dt_tuoi: added.add_dt_tuoi, dt_drc: 0, dt_kho: 0,
        tong_kho: 0,
        uid: `phantom_${added.id}`,
        source_added_id: added.id,
        doi_nho_hint: added.doi_nho,
        line: added.add_mn_tuoi > 0 && !added.add_dct_tuoi && !added.add_dt_tuoi ? "Mủ nước" : "Mủ tạp",
        blockingErrors,
        warnings,
      }
      workingPhantoms.push(phRow)
    }
  }

  // Step B: Đối soát các dòng thật với Phiếu điều xe & đề xuất sửa/thêm chuyến thật
  const patches: DispatchPatchItem[] = []
  const matchedDispatchRowUids = new Set<string>()
  const realDispatchTrips = allDispatchTrips.filter((t) => !t.isPhantom)

  // Lưu thông tin chuyến thật (kể cả chuyến mới hoặc chuyến đổi xe) để dòng khống T copy
  interface VirtualTripState {
    entryId: string | null
    line: ReconcileLine
    rowUid: string | null
    so_xe: string
    chuyen: number
    tai_xe: string
    diem_gn: string[]
    phien: string[]
    stops_detail: Array<{ diem: string; phien: string[] }> | null
    lo_trinh: string[]
    so_km: number
    dois: number[]
    doiNhos: string[]
  }

  const virtualTrips: VirtualTripState[] = realDispatchTrips.map((t) => ({
    entryId: t.entryId,
    line: t.line,
    rowUid: t.rowUid,
    so_xe: t.so_xe,
    chuyen: t.chuyen,
    tai_xe: t.tai_xe,
    diem_gn: [...t.diem_gn],
    phien: [...t.phien],
    stops_detail: t.stops_detail,
    lo_trinh: [...t.lo_trinh],
    so_km: t.so_km,
    dois: [...t.dois],
    doiNhos: [...t.doiNhos],
  }))

  // 1) Ghép các dòng thật đã khớp chính xác trước (để biết dòng điều xe nào còn dư / bị đổi xe)
  const realAssigned = new Map<string, VirtualTripState>()
  const unmatchedRealRows: WorkingRealRow[] = []

  // Helper kiểm tra xe của dòng điều xe có nằm trong SL_doi của đội đó không
  const slDoiVehiclesByTeam = new Map<number, Set<string>>()
  for (const r of workingReal) {
    const s = slDoiVehiclesByTeam.get(r.doi) || new Set<string>()
    s.add(r.base_xe)
    slDoiVehiclesByTeam.set(r.doi, s)
  }

  // Phiếu thu mua "Không" (kể cả phiếu ảo sẽ tự tạo) và phiếu thuần TM bị lưu nhầm "PEFC CS":
  // dòng ĐỘI không bao giờ ghép vào đây.
  const mislabeledThuMuaEntries = entriesForDate.filter(
    (e) => !isThuMuaDispatchEntry(e) && isPureThuMuaDispatchEntry(e),
  )
  const excludedFarmEntryIds = new Set(
    entriesForDate
      .filter((e) => isThuMuaDispatchEntry(e) || isPureThuMuaDispatchEntry(e))
      .map((e) => e.id),
  )
  const isExcludedForFarm = (entryId: string | null) =>
    !!entryId && (excludedFarmEntryIds.has(entryId) || isVirtualThuMuaEntryId(entryId))

  const preferredVehiclesByLine = new Map<ReconcileLine, Set<string>>()
  for (const r of workingReal) {
    if (isThuMuaRow(r)) continue
    const set = preferredVehiclesByLine.get(r.line) || new Set<string>()
    set.add(r.base_xe)
    preferredVehiclesByLine.set(r.line, set)
  }

  const hasSameLineFarmEntry = (line: ReconcileLine) =>
    entriesForDate.some(
      (e) =>
        !isThuMuaDispatchEntry(e) &&
        !isPureThuMuaDispatchEntry(e) &&
        (e.day_chuyen || "Mủ tạp") === line,
    )

  const targetEntryFor = (r: WorkingRealRow) => {
    const thuMua = isThuMuaRow(r)
    return pickTargetDispatchEntry(
      entriesForDate,
      r.line,
      thuMua,
      thuMua ? undefined : preferredVehiclesByLine.get(r.line),
    )
  }

  // Chỉ khớp chuyến THẬT (rowUid !== null) — tuyệt đối không khớp nhầm vào chuyến ảo vừa sinh ở Pass 2c.
  const inRealScope = (
    t: VirtualTripState,
    line: ReconcileLine,
    thuMua: boolean,
    targetEntry: DispatchEntryLite | null,
  ) => {
    if (!t.rowUid) return false
    if (thuMua) return !!targetEntry && t.entryId === targetEntry.id
    return !isExcludedForFarm(t.entryId) && (!hasSameLineFarmEntry(line) || t.line === line)
  }

  const sortPreferred = (a: VirtualTripState, b: VirtualTripState, targetEntry: DispatchEntryLite | null) => {
    const aPref = targetEntry && a.entryId === targetEntry.id ? 0 : 1
    const bPref = targetEntry && b.entryId === targetEntry.id ? 0 : 1
    if (aPref !== bPref) return aPref - bPref
    return a.chuyen - b.chuyen
  }

  // Pass 1: exact match (chuyen_tu_ten hoặc cùng xe + cùng đội)
  for (const r of workingReal) {
    const thuMua = isThuMuaRow(r)
    const targetEntry = targetEntryFor(r)
    const candidates = virtualTrips
      .filter(
        (t) =>
          inRealScope(t, r.line, thuMua, targetEntry) &&
          !matchedDispatchRowUids.has(t.rowUid!) &&
          t.so_xe === r.base_xe,
      )
      .sort((a, b) => sortPreferred(a, b, targetEntry))

    let matched: VirtualTripState | undefined
    if (thuMua && !r.chuyen_tu_ten) {
      // Nhiều lần cân của cùng khách trong ngày ⇒ ghép lần lượt chuyến 1, 2… còn trống của phiếu thu mua.
      matched = candidates[0]
    } else if (r.chuyen_tu_ten) {
      matched = candidates.find((t) => t.chuyen === r.chuyen && (t.dois.length === 0 || t.dois.includes(r.doi)))
      if (!matched) matched = candidates.find((t) => t.chuyen === r.chuyen)
    } else {
      const teamMatched = candidates.filter((t) => t.dois.includes(r.doi))
      if (teamMatched.length >= 1) {
        matched = teamMatched[0]
      } else if (candidates.length === 1 && r.doi === 0) {
        matched = candidates[0]
      }
    }

    if (matched) {
      if (matched.rowUid) matchedDispatchRowUids.add(matched.rowUid)
      if (!thuMua && !hasValidPhien(matched.phien, matched.stops_detail, matched.diem_gn)) {
        const patchId = `patch_phien_${r.uid}`
        const ov = overrides[patchId] || {}
        const effXe = normalizeVehicleBase(ov.so_xe ?? matched.so_xe)
        const effChuyen = ov.chuyen ?? matched.chuyen
        const effTaiXe = ov.tai_xe ?? matched.tai_xe
        const effDiem = ov.diem_gn ?? matched.diem_gn
        // Giữ Phiên đang có (nếu một phần hợp lệ), người dùng chỉ bổ sung phần thiếu.
        const effPhien = ov.phien !== undefined ? normalizePhienList(ov.phien) : normalizePhienList(matched.phien)
        // Mục Phiên-theo-điểm RỖNG (vd 14B C1 19/12: H11 phien []) che mất Phiên chung của chuyến ⇒ bỏ các mục rỗng.
        const cleanedStops = (matched.stops_detail || []).filter((st) => normalizePhienList(st.phien).length > 0)
        const effStopsDetail =
          ov.phien !== undefined || ov.diem_gn !== undefined ? null : cleanedStops.length > 0 ? cleanedStops : null
        const effLoTrinh = ov.diem_gn ? effDiem : matched.lo_trinh
        const effKm = ov.diem_gn ? calcManhattanKm(effDiem, deliveryPoints) : matched.so_km
        const enabled = ov.enabled ?? true
        const effDois = effDiem.length > 0 ? getAllowedDoi(deliveryPoints, effDiem) : matched.dois
        const unresolvedReasons = computePatchUnresolvedReasons({
          thuMua: false,
          soXe: effXe,
          taiXe: effTaiXe,
          diemGn: effDiem,
          doi: r.doi,
          dois: effDois,
          phien: effPhien,
          stopsDetail: effStopsDetail,
          requireDoiMatch: false,
        })
        const needsManual = unresolvedReasons.length > 0

        const rowGhiChu = (r.ghi_chu || "").trim() || (thuMua ? "TM" : "")

        patches.push({
          id: patchId,
          kind: "update_trip",
          target_entry_id: matched.entryId || targetEntry?.id || null, // sửa đúng phiếu đang chứa dòng
          line: r.line,
          target_row_uid: matched.rowUid || undefined,
          old_so_xe: matched.so_xe,
          so_xe: effXe,
          chuyen: effChuyen,
          doi: r.doi,
          tai_xe: effTaiXe,
          diem_gn: effDiem,
          phien: effPhien,
          stops_detail: effStopsDetail,
          lo_trinh: effLoTrinh,
          so_km: effKm,
          ghi_chu: rowGhiChu,
          needs_manual_route: needsManual,
          unresolvedReasons,
          reason: needsManual
            ? `Đội ${r.doi} (${effXe} C${effChuyen}) trên Điều xe chưa có Phiên thu hoạch (bắt buộc cho hồ sơ EUDR)`
            : `Đội ${r.doi} (${effXe} C${effChuyen}): bỏ Phiên theo điểm bị rỗng — dùng ${effPhien.join(", ")} cho mọi điểm`,
          enabled,
          linked_output_uid: r.uid,
        })

        if (enabled) {
          matched.so_xe = effXe
          matched.chuyen = effChuyen
          matched.tai_xe = effTaiXe
          matched.diem_gn = effDiem
          matched.phien = effPhien
          matched.stops_detail = effStopsDetail
          matched.lo_trinh = effLoTrinh
          matched.so_km = effKm
          matched.dois = effDois
        }
        r.base_xe = effXe
        r.chuyen = effChuyen
        realAssigned.set(r.uid, matched)
      } else {
        r.chuyen = matched.chuyen
        realAssigned.set(r.uid, matched)
      }
    } else {
      unmatchedRealRows.push(r)
    }
  }

  // Pass 2a: Đổi xe cùng Đội (e.g. dx_bf có 12B Đội 12, SL_doi là 14B Đội 12)
  // Chạy trước 2b và 2c để tất cả chuyến thật chưa ghép được ưu tiên đổi xe trong đội, không bị cướp bởi chuyến ảo.
  const afterSwapUnmatched: WorkingRealRow[] = []
  for (const r of unmatchedRealRows) {
    const thuMua = isThuMuaRow(r)
    const targetEntry = targetEntryFor(r)

    const swapCandidate = thuMua
      ? undefined
      : virtualTrips
          .filter((t) => {
            if (!inRealScope(t, r.line, false, targetEntry)) return false
            if (matchedDispatchRowUids.has(t.rowUid!)) return false
            if (!t.dois.includes(r.doi)) return false
            const teamSet = slDoiVehiclesByTeam.get(r.doi)
            return !teamSet || !teamSet.has(t.so_xe)
          })
          .sort((a, b) => sortPreferred(a, b, targetEntry))[0]

    if (swapCandidate) {
      if (swapCandidate.rowUid) matchedDispatchRowUids.add(swapCandidate.rowUid)
      const patchId = `patch_swap_${r.uid}`
      const ov = overrides[patchId] || {}
      const effXe = normalizeVehicleBase(ov.so_xe ?? r.base_xe)
      const defaultDriver = defaultDriverByVehicle.get(effXe) || swapCandidate.tai_xe
      const effTaiXe = ov.tai_xe ?? defaultDriver
      const effDiem = ov.diem_gn ?? swapCandidate.diem_gn
      const hasChuyenCollision = virtualTrips.some(
        (t) =>
          t !== swapCandidate &&
          !isExcludedForFarm(t.entryId) &&
          t.so_xe === effXe &&
          t.chuyen === swapCandidate.chuyen,
      )
      const maxChuyenForEffXe = virtualTrips
        .filter((t) => t !== swapCandidate && !isExcludedForFarm(t.entryId) && t.so_xe === effXe)
        .reduce((m, t) => Math.max(m, t.chuyen), 0)
      const effChuyen =
        ov.chuyen !== undefined
          ? ov.chuyen
          : r.chuyen_tu_ten
            ? r.chuyen
            : hasChuyenCollision
              ? maxChuyenForEffXe + 1
              : swapCandidate.chuyen
      const effPhien =
        ov.phien !== undefined
          ? normalizePhienList(ov.phien)
          : normalizePhienList(swapCandidate.phien)
      const effStopsDetail =
        ov.phien !== undefined || ov.diem_gn !== undefined
          ? null
          : swapCandidate.stops_detail
      const effDois = effDiem.length > 0 ? getAllowedDoi(deliveryPoints, effDiem) : swapCandidate.dois
      const effLoTrinh = ov.diem_gn ? effDiem : swapCandidate.lo_trinh
      const effKm = ov.diem_gn ? calcManhattanKm(effDiem, deliveryPoints) : swapCandidate.so_km
      const enabled = ov.enabled ?? true
      const unresolvedReasons = computePatchUnresolvedReasons({
        thuMua: false,
        soXe: effXe,
        taiXe: effTaiXe,
        diemGn: effDiem,
        doi: r.doi,
        dois: effDois,
        phien: effPhien,
        stopsDetail: effStopsDetail,
        requireDoiMatch: false,
      })

      const rowGhiChu = (r.ghi_chu || "").trim() || (thuMua ? "TM" : "")
      const patch: DispatchPatchItem = {
        id: patchId,
        kind: "swap_vehicle",
        target_entry_id: swapCandidate.entryId || targetEntry?.id || null,
        line: r.line,
        target_row_uid: swapCandidate.rowUid || undefined,
        old_so_xe: swapCandidate.so_xe,
        so_xe: effXe,
        chuyen: effChuyen,
        doi: r.doi,
        tai_xe: effTaiXe,
        diem_gn: effDiem,
        phien: effPhien,
        stops_detail: effStopsDetail,
        lo_trinh: effLoTrinh,
        so_km: effKm,
        ghi_chu: rowGhiChu,
        needs_manual_route: unresolvedReasons.length > 0,
        unresolvedReasons,
        reason: `Đội ${r.doi}: Điều xe kế hoạch ghi xe ${swapCandidate.so_xe}, thực tế QLCL chạy xe ${effXe}`,
        enabled,
        linked_output_uid: r.uid,
      }
      patches.push(patch)

      if (enabled) {
        swapCandidate.so_xe = effXe
        swapCandidate.chuyen = effChuyen
        swapCandidate.tai_xe = effTaiXe
        swapCandidate.diem_gn = effDiem
        swapCandidate.phien = effPhien
        swapCandidate.stops_detail = effStopsDetail
        swapCandidate.dois = effDois
        swapCandidate.lo_trinh = effLoTrinh
        swapCandidate.so_km = effKm
      }
      r.base_xe = effXe
      r.chuyen = effChuyen
      realAssigned.set(r.uid, swapCandidate)
      continue
    }

    afterSwapUnmatched.push(r)
  }

  // Pass 2b: Có xe trong điều xe (chuyến thật còn lại) nhưng lệch đội (DOI_MISMATCH)
  const afterMismatchUnmatched: WorkingRealRow[] = []
  for (const r of afterSwapUnmatched) {
    const thuMua = isThuMuaRow(r)
    const targetEntry = targetEntryFor(r)

    const sameVehOtherTeam = virtualTrips
      .filter(
        (t) =>
          inRealScope(t, r.line, thuMua, targetEntry) &&
          !matchedDispatchRowUids.has(t.rowUid!) &&
          t.so_xe === r.base_xe &&
          (!r.chuyen_tu_ten || t.chuyen === r.chuyen),
      )
      .sort((a, b) => sortPreferred(a, b, targetEntry))[0]

    if (sameVehOtherTeam) {
      if (sameVehOtherTeam.rowUid) matchedDispatchRowUids.add(sameVehOtherTeam.rowUid)
      const patchId = `patch_update_${r.uid}`
      const ov = overrides[patchId] || {}
      const effXe = normalizeVehicleBase(ov.so_xe ?? r.base_xe)
      const effDiem = ov.diem_gn ?? sameVehOtherTeam.diem_gn
      const effTaiXe = ov.tai_xe ?? sameVehOtherTeam.tai_xe
      const effChuyen = ov.chuyen ?? sameVehOtherTeam.chuyen
      const effPhien =
        ov.phien !== undefined
          ? normalizePhienList(ov.phien)
          : normalizePhienList(sameVehOtherTeam.phien)
      const effStopsDetail =
        ov.phien !== undefined || ov.diem_gn !== undefined
          ? null
          : sameVehOtherTeam.stops_detail
      const effDois = effDiem.length > 0 ? getAllowedDoi(deliveryPoints, effDiem) : sameVehOtherTeam.dois
      const effLoTrinh = ov.diem_gn ? effDiem : sameVehOtherTeam.lo_trinh
      const effKm = ov.diem_gn ? calcManhattanKm(effDiem, deliveryPoints) : sameVehOtherTeam.so_km
      const enabled = ov.enabled ?? true
      const unresolvedReasons = computePatchUnresolvedReasons({
        thuMua,
        soXe: effXe,
        taiXe: effTaiXe,
        diemGn: effDiem,
        doi: r.doi,
        dois: effDois,
        phien: effPhien,
        stopsDetail: effStopsDetail,
        requireDoiMatch: !thuMua,
      })

      const rowGhiChu = (r.ghi_chu || "").trim() || (thuMua ? "TM" : "")
      const patch: DispatchPatchItem = {
        id: patchId,
        kind: "update_trip",
        target_entry_id: sameVehOtherTeam.entryId || targetEntry?.id || null,
        line: r.line,
        target_row_uid: sameVehOtherTeam.rowUid || undefined,
        old_so_xe: sameVehOtherTeam.so_xe,
        so_xe: effXe,
        chuyen: effChuyen,
        doi: r.doi,
        tai_xe: effTaiXe,
        diem_gn: effDiem,
        phien: effPhien,
        stops_detail: effStopsDetail,
        lo_trinh: effLoTrinh,
        so_km: effKm,
        ghi_chu: rowGhiChu,
        needs_manual_route: unresolvedReasons.length > 0,
        unresolvedReasons,
        reason: `Xe ${r.base_xe} C${effChuyen} trên Điều xe đang gán Điểm GN (${sameVehOtherTeam.diem_gn.join(", ") || "trống"}) không thuộc Đội ${r.doi}`,
        enabled,
        linked_output_uid: r.uid,
      }
      patches.push(patch)

      if (enabled) {
        sameVehOtherTeam.so_xe = effXe
        sameVehOtherTeam.chuyen = effChuyen
        sameVehOtherTeam.tai_xe = effTaiXe
        sameVehOtherTeam.diem_gn = effDiem
        sameVehOtherTeam.phien = effPhien
        sameVehOtherTeam.stops_detail = effStopsDetail
        sameVehOtherTeam.dois = effDois
        sameVehOtherTeam.lo_trinh = effLoTrinh
        sameVehOtherTeam.so_km = effKm
      }
      r.base_xe = effXe
      r.chuyen = effChuyen
      realAssigned.set(r.uid, sameVehOtherTeam)
      continue
    }

    afterMismatchUnmatched.push(r)
  }

  // Pass 2c: Thiếu chuyến thật trong Điều xe (xe mới phát sinh, tăng chuyến, hoặc tự tạo phiếu thu mua "Không")
  for (const r of afterMismatchUnmatched) {
    const thuMua = isThuMuaRow(r)
    const targetEntry = targetEntryFor(r)
    const patchId = `patch_add_real_${r.uid}`
    const ov = overrides[patchId] || {}
    const effXe = normalizeVehicleBase(ov.so_xe ?? r.base_xe)
    const noThuMuaEntry = thuMua && !targetEntry
    const effectiveTargetId = targetEntry?.id || (thuMua ? virtualThuMuaEntryId(r.line) : null)
    const existingForXe = virtualTrips.filter(
      (t) => t.so_xe === effXe && (thuMua ? t.entryId === effectiveTargetId : !isExcludedForFarm(t.entryId)),
    )
    const maxReal = existingForXe.reduce((m, t) => Math.max(m, t.chuyen), 0)
    const effChuyen = ov.chuyen ?? (r.chuyen_tu_ten ? r.chuyen : maxReal + 1)

    // Gợi ý điểm giao nhận mặc định theo Đội nếu điểm chỉ có ít điểm hoặc lấy điểm đầu thuộc Đội đó.
    // Thu mua: không có điểm giao nhận nông trường, tài xế mặc định "Không xác định".
    const teamTemplate = thuMua
      ? virtualTrips.find((t) => t.so_xe === effXe && t.entryId === effectiveTargetId) || virtualTrips.find((t) => t.entryId === effectiveTargetId)
      : virtualTrips.find((t) => !isExcludedForFarm(t.entryId) && t.dois.includes(r.doi))
    const teamPoints = deliveryPoints.filter((p) => p.doi === r.doi)
    const defaultDiem =
      ov.diem_gn ??
      (thuMua ? [] : (teamTemplate?.diem_gn.length ? teamTemplate.diem_gn : teamPoints.length === 1 ? [teamPoints[0].ma_lo] : []))
    const effTaiXe = ov.tai_xe ?? (defaultDriverByVehicle.get(effXe) || (thuMua ? teamTemplate?.tai_xe || THU_MUA_UNKNOWN : ""))
    const effPhien = thuMua ? [] : (ov.phien !== undefined ? normalizePhienList(ov.phien) : [])
    const effStopsDetail = null
    const effKm = defaultDiem.length > 0 ? calcManhattanKm(defaultDiem, deliveryPoints) : 0
    const effDois = defaultDiem.length > 0 ? getAllowedDoi(deliveryPoints, defaultDiem) : (thuMua ? [] : [r.doi])
    const enabled = ov.enabled ?? true
    const unresolvedReasons = computePatchUnresolvedReasons({
      thuMua,
      soXe: effXe,
      taiXe: effTaiXe,
      diemGn: defaultDiem,
      doi: r.doi,
      dois: effDois,
      phien: effPhien,
      stopsDetail: effStopsDetail,
      requireDoiMatch: !thuMua && Boolean(r.doi),
    })
    const needsManual = unresolvedReasons.length > 0

    const rowGhiChu = (r.ghi_chu || "").trim() || (thuMua ? "TM" : "")
    const patch: DispatchPatchItem = {
      id: patchId,
      kind: "add_real_trip",
      target_entry_id: effectiveTargetId,
      line: r.line,
      so_xe: effXe,
      chuyen: effChuyen,
      doi: r.doi,
      tai_xe: effTaiXe,
      diem_gn: defaultDiem,
      phien: effPhien,
      stops_detail: effStopsDetail,
      lo_trinh: defaultDiem,
      so_km: effKm,
      ghi_chu: rowGhiChu,
      needs_manual_route: needsManual,
      unresolvedReasons,
      reason: noThuMuaEntry
        ? `Tự tạo phiếu Điều xe thu mua (chứng nhận "Không") · thêm ${effXe} C${effChuyen}`
        : thuMua
          ? `Thu mua ${effXe} có lần cân nhưng phiếu thu mua chưa có chuyến ${effChuyen}`
          : `Xe ${effXe} (Đội ${r.doi}) có sản lượng nhưng chưa có chuyến ${effChuyen} trên Điều xe`,
      enabled,
      linked_output_uid: r.uid,
      is_thu_mua: thuMua,
      create_new_entry: noThuMuaEntry,
    }
    patches.push(patch)

    const virtual: VirtualTripState = {
      entryId: effectiveTargetId,
      line: r.line,
      rowUid: null,
      so_xe: effXe,
      chuyen: effChuyen,
      tai_xe: effTaiXe,
      diem_gn: defaultDiem,
      phien: effPhien,
      stops_detail: null,
      lo_trinh: defaultDiem,
      so_km: effKm,
      dois: effDois,
      doiNhos: resolveTripDoiNhos(defaultDiem, deliveryPoints),
    }
    if (enabled) virtualTrips.push(virtual)
    r.base_xe = effXe
    r.chuyen = effChuyen
    realAssigned.set(r.uid, virtual)
  }

  // Tính maxChuyen hiện tại theo từng số xe trên toàn bộ chuyến thật + chuyến khống sẵn có trong Điều xe
  const maxChuyenByVehicle = new Map<string, number>()
  for (const t of virtualTrips) {
    maxChuyenByVehicle.set(t.so_xe, Math.max(maxChuyenByVehicle.get(t.so_xe) || 0, t.chuyen))
  }
  for (const t of allDispatchTrips) {
    maxChuyenByVehicle.set(t.so_xe, Math.max(maxChuyenByVehicle.get(t.so_xe) || 0, t.chuyen))
  }

  // Step C: Gán số chuyến & tạo patch cho các dòng khống (T) theo Phương án A:
  // ưu tiên khớp chuyến T sẵn có trong Điều xe; nếu chưa có thì max chuyến hiện có + 1 (chưa có chuyến -> C1)
  const phantomAssigned = new Map<string, { trip: VirtualTripState; needsManual: boolean }>()
  const matchedPhantomDispatchUids = new Set<string>()

  for (const ph of workingPhantoms) {
    const patchId = `patch_phantom_${ph.uid}`
    const ov = overrides[patchId] || {}
    const effXe = normalizeVehicleBase(ov.so_xe ?? ph.base_xe)
    const targetEntry = pickTargetDispatchEntry(entriesForDate, ph.line)

    // Tìm chuyến thật liên quan của xe đó trong ngày để sao chép lộ trình/tài xế/km
    const tripsOfVehicle = virtualTrips
      .filter((t) => t.so_xe === effXe && !isExcludedForFarm(t.entryId))
      .sort((a, b) => b.chuyen - a.chuyen)

    // Ưu tiên chuyến khớp đội nhỏ (nếu có), sau đó khớp đội lớn, sau đó chuyến gần nhất trong ngày
    const sameDoiTrips = ph.doi ? tripsOfVehicle.filter((t) => t.dois.includes(ph.doi)) : []
    const sourceTrip =
      (ph.doi_nho_hint
        ? sameDoiTrips.find((t) => t.doiNhos.includes(ph.doi_nho_hint!))
        : undefined) ||
      sameDoiTrips[0] ||
      tripsOfVehicle[0] ||
      null

    const existingMax = maxChuyenByVehicle.get(effXe) || 0
    const unmatchedExistingPhantoms = allDispatchTrips.filter(
      (t) => t.isPhantom && !matchedPhantomDispatchUids.has(t.rowUid) && t.so_xe === effXe,
    )
    const existingPhantomCandidate =
      (ph.doi ? unmatchedExistingPhantoms.find((t) => t.dois.includes(ph.doi)) : undefined) ||
      unmatchedExistingPhantoms[0]
    const autoChuyen = ph.chuyen_tu_ten
      ? ph.chuyen
      : existingPhantomCandidate
        ? existingPhantomCandidate.chuyen
        : existingMax > 0
          ? existingMax + 1
          : 1
    const effChuyen = ov.chuyen ?? autoChuyen
    maxChuyenByVehicle.set(effXe, Math.max(existingMax, effChuyen))

    // Kiểm tra xem trong Điều xe đã có sẵn chuyến khống T chưa ghép cho xe+chuyến này chưa
    const alreadyInDispatch = allDispatchTrips.find(
      (t) =>
        t.isPhantom &&
        !matchedPhantomDispatchUids.has(t.rowUid) &&
        t.so_xe === effXe &&
        t.chuyen === effChuyen,
    )

    if (alreadyInDispatch) {
      matchedPhantomDispatchUids.add(alreadyInDispatch.rowUid)
      const hasPhien = hasValidPhien(
        alreadyInDispatch.phien,
        alreadyInDispatch.stops_detail,
        alreadyInDispatch.diem_gn,
      )
      if (!hasPhien) {
        const effDiem = ov.diem_gn ?? alreadyInDispatch.diem_gn
        const effTaiXe = ov.tai_xe ?? alreadyInDispatch.tai_xe
        const effPhien =
          ov.phien !== undefined
            ? normalizePhienList(ov.phien)
            : normalizePhienList(alreadyInDispatch.phien)
        const cleanedStops = (alreadyInDispatch.stops_detail || []).filter(
          (st) => normalizePhienList(st.phien).length > 0,
        )
        const effStopsDetail =
          ov.phien !== undefined || ov.diem_gn !== undefined
            ? null
            : cleanedStops.length > 0
              ? cleanedStops
              : null
        const effLoTrinh = ov.diem_gn ? effDiem : alreadyInDispatch.lo_trinh
        const effKm = ov.diem_gn ? calcManhattanKm(effDiem, deliveryPoints) : alreadyInDispatch.so_km
        const effDois = effDiem.length > 0 ? getAllowedDoi(deliveryPoints, effDiem) : alreadyInDispatch.dois
        const enabled = ov.enabled ?? true
        const unresolvedReasons = computePatchUnresolvedReasons({
          thuMua: false,
          soXe: effXe,
          taiXe: effTaiXe,
          diemGn: effDiem,
          doi: ph.doi,
          dois: effDois,
          phien: effPhien,
          stopsDetail: effStopsDetail,
          requireDoiMatch: false,
        })
        const needsManual = unresolvedReasons.length > 0

        patches.push({
          id: patchId,
          kind: "update_trip",
          target_entry_id: alreadyInDispatch.entryId,
          line: ph.line,
          target_row_uid: alreadyInDispatch.rowUid,
          old_so_xe: alreadyInDispatch.so_xe,
          so_xe: effXe,
          chuyen: effChuyen,
          doi: ph.doi,
          doi_nho_hint: ph.doi_nho_hint,
          tai_xe: effTaiXe,
          diem_gn: effDiem,
          phien: effPhien,
          stops_detail: effStopsDetail,
          lo_trinh: effLoTrinh,
          so_km: effKm,
          ghi_chu: "T",
          needs_manual_route: needsManual,
          unresolvedReasons,
          reason: needsManual
            ? `Chuyến tách thêm (T) ${effXe} C${effChuyen} trên Điều xe chưa có Phiên thu hoạch (bắt buộc cho hồ sơ EUDR)`
            : `Chuyến tách thêm (T) ${effXe} C${effChuyen}: bỏ Phiên theo điểm bị rỗng — dùng ${effPhien.join(", ")} cho mọi điểm`,
          enabled,
          linked_output_uid: ph.uid,
        })

        ph.base_xe = effXe
        ph.chuyen = effChuyen
        phantomAssigned.set(ph.uid, {
          trip: {
            entryId: alreadyInDispatch.entryId,
            line: ph.line,
            rowUid: alreadyInDispatch.rowUid,
            so_xe: effXe,
            chuyen: effChuyen,
            tai_xe: enabled ? effTaiXe : alreadyInDispatch.tai_xe,
            diem_gn: enabled ? effDiem : alreadyInDispatch.diem_gn,
            phien: enabled ? effPhien : alreadyInDispatch.phien,
            stops_detail: enabled ? effStopsDetail : alreadyInDispatch.stops_detail,
            lo_trinh: enabled ? effLoTrinh : alreadyInDispatch.lo_trinh,
            so_km: enabled ? effKm : alreadyInDispatch.so_km,
            dois: enabled ? effDois : alreadyInDispatch.dois,
            doiNhos: resolveTripDoiNhos(enabled ? effDiem : alreadyInDispatch.diem_gn, deliveryPoints),
          },
          needsManual: enabled ? needsManual : true,
        })
      } else {
        ph.base_xe = effXe
        ph.chuyen = effChuyen
        phantomAssigned.set(ph.uid, {
          trip: {
            entryId: alreadyInDispatch.entryId,
            line: ph.line,
            rowUid: alreadyInDispatch.rowUid,
            so_xe: alreadyInDispatch.so_xe,
            chuyen: alreadyInDispatch.chuyen,
            tai_xe: alreadyInDispatch.tai_xe,
            diem_gn: [...alreadyInDispatch.diem_gn],
            phien: [...alreadyInDispatch.phien],
            stops_detail: alreadyInDispatch.stops_detail,
            lo_trinh: [...alreadyInDispatch.lo_trinh],
            so_km: alreadyInDispatch.so_km,
            dois: [...alreadyInDispatch.dois],
            doiNhos: [...alreadyInDispatch.doiNhos],
          },
          needsManual: false,
        })
      }
      continue
    }

    if (sourceTrip) {
      const effDiem = ov.diem_gn ?? sourceTrip.diem_gn
      const effTaiXe = ov.tai_xe ?? sourceTrip.tai_xe
      const effPhien =
        ov.phien !== undefined
          ? normalizePhienList(ov.phien)
          : normalizePhienList(sourceTrip.phien)
      const effStopsDetail =
        ov.phien !== undefined || ov.diem_gn !== undefined
          ? null
          : sourceTrip.stops_detail
      const effLoTrinh = ov.diem_gn ? effDiem : sourceTrip.lo_trinh
      const effKm = ov.diem_gn ? calcManhattanKm(effDiem, deliveryPoints) : sourceTrip.so_km
      const effDois = effDiem.length > 0 ? getAllowedDoi(deliveryPoints, effDiem) : sourceTrip.dois
      const enabled = ov.enabled ?? true
      const unresolvedReasons = computePatchUnresolvedReasons({
        thuMua: false,
        soXe: effXe,
        taiXe: effTaiXe,
        diemGn: effDiem,
        doi: ph.doi,
        dois: effDois,
        phien: effPhien,
        stopsDetail: effStopsDetail,
        requireDoiMatch: false,
      })
      const needsManual = unresolvedReasons.length > 0

      patches.push({
        id: patchId,
        kind: "add_phantom_trip",
        target_entry_id: sourceTrip.rowUid ? sourceTrip.entryId : (targetEntry?.id || sourceTrip.entryId),
        line: ph.line,
        source_row_uid: sourceTrip.rowUid || undefined,
        so_xe: effXe,
        chuyen: effChuyen,
        doi: ph.doi,
        doi_nho_hint: ph.doi_nho_hint,
        tai_xe: effTaiXe,
        diem_gn: effDiem,
        phien: effPhien,
        stops_detail: effStopsDetail,
        lo_trinh: effLoTrinh,
        so_km: effKm,
        ghi_chu: "T",
        needs_manual_route: needsManual,
        unresolvedReasons,
        reason: `Thêm chuyến tách thêm (T) ${effXe} C${effChuyen} (lấy lộ trình & tài xế từ chuyến ${sourceTrip.chuyen})`,
        enabled,
        linked_output_uid: ph.uid,
      })

      ph.base_xe = effXe
      ph.chuyen = effChuyen
      phantomAssigned.set(ph.uid, {
        trip: {
          entryId: targetEntry?.id || sourceTrip.entryId,
          line: ph.line,
          rowUid: null,
          so_xe: effXe,
          chuyen: effChuyen,
          tai_xe: effTaiXe,
          diem_gn: effDiem,
          phien: effPhien,
          stops_detail: effStopsDetail,
          lo_trinh: effLoTrinh,
          so_km: effKm,
          dois: effDiem.length > 0 ? getAllowedDoi(deliveryPoints, effDiem) : sourceTrip.dois,
          doiNhos: resolveTripDoiNhos(effDiem, deliveryPoints),
        },
        needsManual,
      })
    } else {
      // Trường hợp xe tách thêm chưa từng có chuyến nào trong ngày -> C1, yêu cầu chọn Điểm GN + Phiên + Tài xế
      const candidatePoints = deliveryPoints.filter(
        (p) => (ph.doi_nho_hint && p.doi_nho === ph.doi_nho_hint) || (ph.doi && p.doi === ph.doi),
      )
      const autoDiem =
        ov.diem_gn ?? (candidatePoints.length === 1 ? [candidatePoints[0].ma_lo] : [])
      const effTaiXe = ov.tai_xe ?? (defaultDriverByVehicle.get(effXe) || "")
      const effPhien = ov.phien !== undefined ? normalizePhienList(ov.phien) : []
      const effKm = autoDiem.length > 0 ? calcManhattanKm(autoDiem, deliveryPoints) : 0
      const effDois = autoDiem.length > 0 ? getAllowedDoi(deliveryPoints, autoDiem) : ph.doi ? [ph.doi] : []
      const enabled = ov.enabled ?? true
      const unresolvedReasons = computePatchUnresolvedReasons({
        thuMua: false,
        soXe: effXe,
        taiXe: effTaiXe,
        diemGn: autoDiem,
        doi: ph.doi,
        dois: effDois,
        phien: effPhien,
        stopsDetail: null,
        requireDoiMatch: false,
      })
      const needsManual = unresolvedReasons.length > 0

      patches.push({
        id: patchId,
        kind: "add_phantom_trip",
        target_entry_id: targetEntry?.id || null,
        line: ph.line,
        so_xe: effXe,
        chuyen: effChuyen,
        doi: ph.doi,
        doi_nho_hint: ph.doi_nho_hint,
        tai_xe: effTaiXe,
        diem_gn: autoDiem,
        phien: effPhien,
        stops_detail: null,
        lo_trinh: autoDiem,
        so_km: effKm,
        ghi_chu: "T",
        needs_manual_route: needsManual,
        unresolvedReasons,
        reason: `Xe tách thêm (T) ${effXe} chưa có chuyến nào trong Điều xe ngày → gán C1 (cần chọn Điểm giao nhận, Phiên & Tài xế)`,
        enabled,
        linked_output_uid: ph.uid,
      })

      ph.base_xe = effXe
      ph.chuyen = effChuyen
      phantomAssigned.set(ph.uid, {
        trip: {
          entryId: targetEntry?.id || null,
          line: ph.line,
          rowUid: null,
          so_xe: effXe,
          chuyen: effChuyen,
          tai_xe: effTaiXe,
          diem_gn: autoDiem,
          phien: effPhien,
          stops_detail: null,
          lo_trinh: autoDiem,
          so_km: effKm,
          dois: autoDiem.length > 0 ? getAllowedDoi(deliveryPoints, autoDiem) : ph.doi ? [ph.doi] : [],
          doiNhos: resolveTripDoiNhos(autoDiem, deliveryPoints),
        },
        needsManual,
      })
    }
  }

  // Tạo danh sách ReconciledRow cuối cùng (dòng thật trước, dòng khống sau)
  const patchByOutputUid = new Map(patches.map((p) => [p.linked_output_uid, p]))
  const reconciledRows: ReconciledRow[] = []

  const buildProdStatus = (
    ngay: string,
    doi: number,
    base_xe: string,
    chuyen: number,
    ghi_chu: string,
    blockingErrors: string[],
    warnings: string[],
    linkedPatch: DispatchPatchItem | undefined,
    needsManual: boolean,
  ): { status: ReconciledRow["status"]; isDup: boolean } => {
    if (blockingErrors.length > 0) return { status: "error_blocking", isDup: false }
    if (needsManual) return { status: "needs_input", isDup: false }
    const key = buildProductionRecordKey({
      ngay,
      doi,
      so_xe: base_xe,
      chuyen,
      ma_nguon: buildReconciledMaNguon({ doi, ghi_chu }),
    })
    const isDup = existingProdKeys.has(key)
    if (linkedPatch && linkedPatch.enabled) return { status: "auto_patch", isDup }
    if (isDup) return { status: "warn_duplicate", isDup: true }
    if (warnings.length > 0) return { status: "needs_input", isDup: false }
    return { status: "match_ready", isDup: false }
  }

  let missingPhienCount = 0

  for (const r of workingReal) {
    const trip = realAssigned.get(r.uid)
    const patch = patchByOutputUid.get(r.uid)
    const zeroKl =
      !r.mn_tuoi && !r.ct_tuoi && !r.dct_tuoi && !r.dkt_tuoi && !r.dt_tuoi &&
      !r.mn_kho && !r.ct_kho && !r.dct_kho && !r.dkt_kho && !r.dt_kho
    if (zeroKl) r.blockingErrors.push("Tất cả khối lượng tươi và khô bằng 0")
    const badDrc = (
      [["Mủ nước", r.mn_tuoi, r.mn_drc], ["Mủ chén", r.ct_tuoi, r.ct_drc], ["Mủ đông chén", r.dct_tuoi, r.dct_drc],
        ["Mủ đông khối", r.dkt_tuoi, r.dkt_drc], ["Mủ dây", r.dt_tuoi, r.dt_drc]] as Array<[string, number, number]>
    ).filter(([, t, d]) => t > 0 && (d < 0 || d > 100))
    if (r.drc_tu_sua?.length) {
      r.warnings.push(`File ghi DRC > 100 nhưng có cột Khô — đã tính lại theo Khô / Tươi (${r.drc_tu_sua.join(", ")}). Kiểm lại số Khô.`)
    }
    if (badDrc.length > 0) {
      r.blockingErrors.push(`DRC ngoài 0–100: ${badDrc.map(([n, , d]) => `${n} ${d}`).join(", ")}`)
    }
    const note = (r.ghi_chu || "").trim().toUpperCase()
    if (noteSet && note && note !== "TM" && note !== "T" && !noteSet.has(note)) {
      r.blockingErrors.push(`Mã nguồn gốc "${r.ghi_chu}" chưa có trong danh mục (Cài đặt → Danh mục → Ghi chú bắt buộc)`)
    }

    const thuMua = isThuMuaRow(r)
    const tripPhien = trip?.phien || []
    const tripStopsDetail = trip?.stops_detail ?? null
    const tripDiem = trip?.diem_gn || []
    const missingPhien = !thuMua && !hasValidPhien(tripPhien, tripStopsDetail, tripDiem)
    if (missingPhien) {
      missingPhienCount++
      if (!(patch && patch.enabled)) {
        r.blockingErrors.push("Đội chưa có Phiên thu hoạch (bắt buộc cho EUDR)")
      }
    }

    if (patch?.kind === "add_real_trip" && !patch.target_entry_id) {
      // Đội nông trường mà ngày chỉ có phiếu thu mua "Không" (hoặc không có phiếu cùng dây chuyền).
      r.blockingErrors.push("Ngày chưa có phiếu Điều xe nông trường để thêm chuyến — lập phiếu Điều xe trước")
    }
    if (thuMua && patch?.create_new_entry && !patch.enabled) {
      r.warnings.push('Đã tắt tự tạo phiếu thu mua "Không" — lần cân sẽ lưu không gắn chuyến Điều xe')
    }

    const needsManual = Boolean(patch?.needs_manual_route && patch.enabled)
    const { status, isDup } = buildProdStatus(
      r.ngay, r.doi, r.base_xe, r.chuyen, r.ghi_chu, r.blockingErrors, r.warnings, patch, needsManual,
    )
    const warnings = [...r.warnings]
    if (isDup) warnings.push("Đã có sản lượng trong hệ thống (sẽ ghi đè)")
    if (patch?.enabled && patch.kind === "swap_vehicle") {
      warnings.push(`Sẽ đổi xe Điều xe: ${patch.old_so_xe} → ${patch.so_xe}`)
    }

    reconciledRows.push({
      ...r,
      is_phantom: false,
      ghi_chu: r.ghi_chu || "",
      line: r.line,
      dispatch_entry_id: trip?.entryId || null,
      dispatch_row_uid: trip?.rowUid || null,
      tai_xe: trip?.tai_xe || "",
      diem_gn: tripDiem,
      phien: tripPhien,
      stops_detail: tripStopsDetail,
      status,
      warnings,
      blockingErrors: r.blockingErrors,
      selected: r.blockingErrors.length === 0,
    })
  }

  for (const ph of workingPhantoms) {
    const assigned = phantomAssigned.get(ph.uid)
    const patch = patchByOutputUid.get(ph.uid)
    const trip = assigned?.trip
    const needsManual = Boolean(assigned?.needsManual)

    const tripPhien = trip?.phien || []
    const tripStopsDetail = trip?.stops_detail ?? null
    const tripDiem = trip?.diem_gn || []
    const missingPhien = !isThuMuaRow(ph) && !hasValidPhien(tripPhien, tripStopsDetail, tripDiem)
    if (missingPhien) {
      missingPhienCount++
      if (!(patch && patch.enabled)) {
        ph.blockingErrors.push("Đội chưa có Phiên thu hoạch (bắt buộc cho EUDR)")
      }
    }

    const warnings = [...ph.warnings]
    if (ph.doi_nho_hint && trip?.doiNhos.length && !trip.doiNhos.includes(ph.doi_nho_hint)) {
      warnings.push(
        `Đội nhỏ từ bảng thêm vô (${ph.doi_nho_hint}) khác điểm GN trên Điều xe (${trip.doiNhos.join(", ")})`,
      )
    }

    const { status, isDup } = buildProdStatus(
      ph.ngay, ph.doi, ph.base_xe, ph.chuyen, "T", ph.blockingErrors, warnings, patch, needsManual,
    )
    if (isDup) warnings.push("Đã có sản lượng tách thêm (T) trong hệ thống (sẽ ghi đè)")

    reconciledRows.push({
      ...ph,
      is_phantom: true,
      ghi_chu: "T",
      source_added_id: ph.source_added_id,
      doi_nho_hint: ph.doi_nho_hint,
      line: ph.line,
      dispatch_entry_id: trip?.entryId || null,
      dispatch_row_uid: trip?.rowUid || null,
      tai_xe: trip?.tai_xe || "",
      diem_gn: tripDiem,
      phien: tripPhien,
      stops_detail: tripStopsDetail,
      status,
      warnings,
      blockingErrors: ph.blockingErrors,
      selected: ph.blockingErrors.length === 0,
    })
  }

  const realCount = workingReal.length
  const phantomCount = workingPhantoms.length
  const totalRealDry = round2(workingReal.reduce((s, r) => s + r.tong_kho, 0))
  const totalPhantomDry = round2(workingPhantoms.reduce((s, r) => s + r.tong_kho, 0))
  const totalCombinedDry = round2(totalRealDry + totalPhantomDry)

  const hasUnknownDoiNho = addedValidations.some((v) => v.unknownDoiNho)
  const hasUnresolvedManualRoute = patches.some((p) => p.enabled && p.needs_manual_route)
  const hasBlockingErrors =
    reconciledRows.some((r) => r.blockingErrors.length > 0) ||
    hasUnknownDoiNho

  return {
    rows: reconciledRows,
    patches,
    addedValidations,
    hasBlockingErrors,
    hasUnknownDoiNho,
    hasUnresolvedManualRoute,
    missingPhienCount,
    mislabeledThuMuaCount: mislabeledThuMuaEntries.length,
    realCount,
    phantomCount,
    totalRealDry,
    totalPhantomDry,
    totalCombinedDry,
  }
}

/**
 * Áp dụng các patch đã xác nhận vào mảng `dispatch_entries.rows` (JSONB).
 * Bảo toàn bất biến:
 * - Dòng nhân bản/thêm mới LUÔN tạo `uid` mới và đặt `row_id: undefined` (tránh lỗi trùng row_id ở Kho NL).
 */
export function applyDispatchPatchesToRows(
  existingRows: Record<string, unknown>[],
  patches: DispatchPatchItem[],
  deliveryPoints: DiemGN[],
  dateISO: string,
): Record<string, unknown>[] {
  const normalizedDate = normalizeDateInput(dateISO) || dateISO
  const enabledPatches = patches.filter((p) => p.enabled)
  if (enabledPatches.length === 0) return existingRows

  const nextRows = existingRows.map((r) => ({ ...r }))
  const patchByTargetUid = new Map<string, DispatchPatchItem>()
  const addPatches: DispatchPatchItem[] = []

  for (const p of enabledPatches) {
    if ((p.kind === "swap_vehicle" || p.kind === "update_trip") && p.target_row_uid) {
      patchByTargetUid.set(p.target_row_uid, p)
    } else if (p.kind === "add_real_trip" || p.kind === "add_phantom_trip") {
      addPatches.push(p)
    }
  }

  // 1. Cập nhật tại chỗ các dòng swap / update
  for (let i = 0; i < nextRows.length; i++) {
    const row = nextRows[i]
    const uid = String(row.uid || "")
    const patch = patchByTargetUid.get(uid)
    if (!patch) continue

    const prevDiem = Array.isArray(row.diem_gn) ? row.diem_gn.map(String) : []
    const prevPhien = Array.isArray(row.phien) ? row.phien.map(String) : []
    const prevStopsDetail = Array.isArray(row.stops_detail) ? row.stops_detail : null
    const diemGn = patch.diem_gn
    const diemChanged = JSON.stringify(prevDiem) !== JSON.stringify(diemGn)
    const phien = normalizePhienList(patch.phien)
    const stopsDetail = patch.stops_detail ?? null
    const phienChanged =
      JSON.stringify(prevPhien) !== JSON.stringify(phien) ||
      JSON.stringify(prevStopsDetail) !== JSON.stringify(stopsDetail)
    const loThuHoach =
      diemChanged || phienChanged
        ? (diemGn.length > 0 ? buildLoThuHoach(diemGn, phien, deliveryPoints, stopsDetail) : [])
        : (Array.isArray(row.lo_thu_hoach) ? row.lo_thu_hoach : [])
    const dois = diemChanged
      ? (diemGn.length > 0 ? getAllowedDoi(deliveryPoints, diemGn) : (patch.doi ? [patch.doi] : []))
      : (Array.isArray(row.doi) ? row.doi : (diemGn.length > 0 ? getAllowedDoi(deliveryPoints, diemGn) : []))
    const soKm = diemChanged
      ? (diemGn.length > 0 ? calcManhattanKm(diemGn, deliveryPoints) : Number(row.so_km || 0))
      : Number(row.so_km || 0)

    nextRows[i] = {
      ...row,
      so_xe: patch.so_xe,
      chuyen: patch.chuyen,
      tai_xe: patch.tai_xe,
      diem_gn: diemGn,
      phien,
      stops_detail: stopsDetail,
      lo_thu_hoach: loThuHoach,
      lo_trinh: diemChanged ? (patch.lo_trinh.length > 0 ? patch.lo_trinh : diemGn) : (Array.isArray(row.lo_trinh) ? row.lo_trinh : patch.lo_trinh),
      so_km: soKm,
      doi: dois,
      ghi_chu: String(row.ghi_chu || "").trim() || patch.ghi_chu || "",
    }
  }

  // 2. Chèn thêm dòng mới (ưu tiên chèn ngay sau dòng nguồn để giữ trật tự theo đội như dx_at.jpg)
  const buildNewRow = (p: DispatchPatchItem, seq: number): Record<string, unknown> => {
    const sourceRow = p.source_row_uid
      ? nextRows.find((r) => String(r.uid || "") === p.source_row_uid)
      : undefined
    const baseTemplate = sourceRow ? { ...sourceRow } : {}
    const newUid = `rc_${Date.now()}_${seq}_${Math.random().toString(36).slice(2, 7)}`
    const isTm = Boolean(p.is_thu_mua || p.doi === 0)
    const diemGn = p.diem_gn
    const phien = isTm ? [] : normalizePhienList(p.phien)
    const stopsDetail = isTm ? null : (p.stops_detail ?? null)
    const loThuHoach = !isTm && diemGn.length > 0 ? buildLoThuHoach(diemGn, phien, deliveryPoints, stopsDetail) : []
    const dois = diemGn.length > 0 ? getAllowedDoi(deliveryPoints, diemGn) : (isTm ? [] : (p.doi ? [p.doi] : []))
    const soKm = p.so_km > 0 ? p.so_km : (diemGn.length > 0 ? calcManhattanKm(diemGn, deliveryPoints) : 0)

    return {
      ...baseTemplate,
      uid: newUid,
      row_id: undefined, // BẮT BUỘC reset row_id để tránh trùng trong Storage
      _date: normalizedDate,
      day_chuyen: p.line,
      so_xe: p.so_xe,
      chuyen: p.chuyen,
      tai_xe: p.tai_xe || (isTm ? THU_MUA_UNKNOWN : ""),
      diem_gn: diemGn,
      phien,
      stops_detail: stopsDetail,
      lo_thu_hoach: loThuHoach,
      xu_ly: String(baseTemplate.xu_ly || "Xé"),
      lo_trinh: p.lo_trinh.length > 0 ? p.lo_trinh : diemGn,
      so_km: soKm,
      doi: dois,
      ghi_chu: p.ghi_chu,
      ghi_chu_tu_do: "",
      kl_ct: "", drc_c: "", kl_ck: "",
      kl_dct: "", drc_dc: "", kl_dck: "",
      kl_dkt: "", drc_dk: "", kl_dkk: "",
      kl_dt: "", drc_d: "", kl_dk: "",
      kl_mn: "", drc_mn: "", kl_mnk: "",
      ngan_ref: [],
    }
  }

  addPatches.forEach((p, idx) => {
    const newRow = buildNewRow(p, idx)
    if (p.source_row_uid) {
      const srcIdx = nextRows.findIndex((r) => String(r.uid || "") === p.source_row_uid)
      if (srcIdx >= 0) {
        // Chèn sau các chuyến khống khác đã chèn cùng source_row_uid
        let insertAt = srcIdx + 1
        while (insertAt < nextRows.length && String(nextRows[insertAt].so_xe || "") === p.so_xe) {
          insertAt++
        }
        nextRows.splice(insertAt, 0, newRow)
        return
      }
    }
    nextRows.push(newRow)
  })

  return nextRows
}

/**
 * Xuất file Excel đối chiếu đúng bố cục mẫu NM_7.xlsx (dòng thật + dòng khống T).
 */
export async function exportReconciledNmExcel(
  rows: ReconciledRow[],
  dateISO: string,
): Promise<Blob> {
  const wb = new ExcelJS.Workbook()
  wb.creator = "Rubber ERP - Output Reconcile"
  wb.created = new Date()

  const normalized = normalizeDateInput(dateISO) || dateISO
  const [, mth, day] = normalized.split("-")
  const sheetTitle = day && mth ? `${Number(day)}.${Number(mth)}` : "SanLuong_NM"
  const ws = wb.addWorksheet(sheetTitle, { views: [{ showGridLines: true }] })

  // Header 2 tầng giống NM_7.xlsx
  ws.getCell("A1").value = "Ngày"
  ws.getCell("B1").value = "Đội"
  ws.getCell("C1").value = "Số xe"
  ws.getCell("D1").value = "Mủ nước"
  ws.getCell("G1").value = "Mủ chén"
  ws.getCell("J1").value = "Mủ đông chén"
  ws.getCell("M1").value = "Mủ đông khối"
  ws.getCell("P1").value = "Mủ dây"
  ws.getCell("S1").value = "Ghi chú"

  const subHeaders = ["Tươi", "DRC", "Khô"]
  let colIdx = 4
  for (let g = 0; g < 5; g++) {
    for (const h of subHeaders) {
      ws.getRow(2).getCell(colIdx++).value = h
    }
  }

  ws.mergeCells("A1:A2")
  ws.mergeCells("B1:B2")
  ws.mergeCells("C1:C2")
  ws.mergeCells("D1:F1")
  ws.mergeCells("G1:I1")
  ws.mergeCells("J1:L1")
  ws.mergeCells("M1:O1")
  ws.mergeCells("P1:R1")
  ws.mergeCells("S1:S2")

  for (const rNum of [1, 2]) {
    const r = ws.getRow(rNum)
    r.font = { bold: true }
    r.alignment = { vertical: "middle", horizontal: "center" }
  }

  const ordered = [
    ...rows.filter((r) => !r.is_phantom).sort((a, b) => a.doi - b.doi || a.base_xe.localeCompare(b.base_xe) || a.chuyen - b.chuyen),
    ...rows.filter((r) => r.is_phantom).sort((a, b) => a.doi - b.doi || a.base_xe.localeCompare(b.base_xe) || a.chuyen - b.chuyen),
  ]

  const nz = (v: number) => (v && v > 0 ? v : null)

  ordered.forEach((r) => {
    const xeCode = r.chuyen <= 1 ? r.base_xe : `${r.base_xe}${r.chuyen}`
    const rowValues = [
      r.ngay || normalized,
      r.doi,
      xeCode,
      nz(r.mn_tuoi), nz(r.mn_drc), nz(r.mn_kho),
      nz(r.ct_tuoi), nz(r.ct_drc), nz(r.ct_kho),
      nz(r.dct_tuoi), nz(r.dct_drc), nz(r.dct_kho),
      nz(r.dkt_tuoi), nz(r.dkt_drc), nz(r.dkt_kho),
      nz(r.dt_tuoi), nz(r.dt_drc), nz(r.dt_kho),
      r.ghi_chu || null,
    ]
    const excelRow = ws.addRow(rowValues)
    if (r.is_phantom) {
      excelRow.getCell(19).font = { bold: true, color: { argb: "FFB45309" } }
    }
  })

  ws.columns.forEach((col, i) => {
    col.width = i === 0 ? 13 : i === 2 ? 10 : i === 18 ? 10 : 11
  })

  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
}
