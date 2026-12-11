"use client"

import { Fragment, useCallback, useMemo, useRef, useState } from "react"
import { AlertTriangle, CheckCircle, ChevronRight, FileSpreadsheet, Plus, Upload } from "lucide-react"
import { ModalShell } from "@/app/dashboard/_components/modal-shell"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { RequiredNoteSelect } from "@/app/dashboard/_components/required-note-select"
import type { MatchedSlRow, ParsedSlRow, WarnCode } from "./output-types"
import {
  OUTPUT_MATERIALS,
  buildProductionRecordKey,
  parseVehicleCode,
  resolveVehicleTrip,
  WARN_SEVERITY,
  writeBackToDispatch,
} from "./output-types"
import { normalizeDateInput, formatDateDisplay } from "@/lib/date-utils"
import { createRequiredNote, loadRequiredNotes } from "@/lib/required-notes"
import { isBlankNoteContent } from "@/lib/note-filter"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { loadOutputDayApprovals } from "@/lib/output-approval"
import { OutputWarnBadge } from "./output-badges"
import { getFreshAuthSession, type SessionUser } from "@/lib/auth"
import { latexTripKey, loadLatexTripLinks } from "@/lib/latex/tanks-client"
import { syncLatexToProduction } from "@/app/dashboard/storage/latex-actions"

// Danh sách loại mủ cho bảng xem trước (Step 2) — chỉ cột của loại có dữ liệu trong file mới hiện.
const PREVIEW_MATERIALS = OUTPUT_MATERIALS

// ────────────────────────────────────────────────────────────────
// Excel helpers
// ────────────────────────────────────────────────────────────────

function excelSerialToISO(serial: number): string {
  // Excel epoch: Dec 30 1899; 25569 = days between 1900-01-01 and 1970-01-01
  const ms = (serial - 25569) * 86400 * 1000
  const d = new Date(ms)
  if (isNaN(d.getTime()) || d.getFullYear() < 2000) return ""
  return normalizeDateInput(d.toISOString().slice(0, 10))
}

const fmtKg = (v: number) => (Math.round(v * 100) / 100).toLocaleString("vi-VN")

// Nhận cả phẩy thập phân: "34,5" ⇒ 34.5; "1.234,5" ⇒ 1234.5 (trước đây parseFloat("34,5") = 34).
function toNum(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0
  let s = String(v ?? "").trim().replace(/\s/g, "")
  if (s.includes(",") && s.includes(".")) s = s.replace(/\./g, "").replace(",", ".")
  else if (s.includes(",")) s = s.replace(",", ".")
  const n = parseFloat(s)
  return isNaN(n) ? 0 : Math.round(n * 100) / 100
}

// Auto-calc KL khô nếu cột khô = 0 nhưng tươi và DRC có giá trị
const calcKhoFromDrc = (t: number, d: number, k: number) =>
  k === 0 && t > 0 && d > 0 && d <= 100 ? Math.round(t * d / 100 * 100) / 100 : k

/** DRC ngoài (0, 100]: có cột khô ⇒ suy DRC = khô / tươi; không ⇒ giữ nguyên để báo DRC_INVALID. */
const fixDrc = (t: number, d: number, k: number) =>
  d > 100 && t > 0 && k > 0 && k <= t ? Math.round((k / t) * 10000) / 100 : d

/** Mẫu "SLRpt_SanLuongNgay_TongHop": STT | Đội | Số xe | Ngày | 5 bộ Tươi/DRC/Khô | Tổng quy khô | Ghi chú. */
function isSlRptSheet(raw: unknown[][]): boolean {
  const head = (raw[0] ?? []).map((v) => String(v ?? "").trim().toLowerCase())
  return head[0] === "stt" && head[1].startsWith("đội") && head[2] === "số xe" && head[3] === "ngày"
}

/** Mẫu SLRpt KHÔNG có cột Chuyến — chuyến được ghép lần lượt với phiếu Điều xe trong matchRows. */
function parseSlRptRows(raw: unknown[][]): ParsedSlRow[] {
  const result: ParsedSlRow[] = []
  raw.slice(2).forEach((r, idx) => {
    const row = r as unknown[]
    const xe = String(row[2] ?? "").trim().toUpperCase()
    if (!xe || /tổng/i.test(String(row[0] ?? ""))) return

    const ngay = typeof row[3] === "number"
      ? excelSerialToISO(row[3])
      : normalizeDateInput(String(row[3] ?? "").trim())
    if (!ngay) return

    const rawDoi = String(row[1] ?? "").trim()
    const doiMatch = /(\d+)/.exec(rawDoi)
    const doi = doiMatch ? parseInt(doiMatch[1]) : 0
    if (doi < 0 || doi > 12) return

    const { base_xe } = parseVehicleCode(xe)
    const triple = (i: number) => {
      const t = toNum(row[i]); const k0 = toNum(row[i + 2]); const d = fixDrc(t, toNum(row[i + 1]), k0)
      return [t, d, calcKhoFromDrc(t, d, k0)] as const
    }
    const [mn_tuoi, mn_drc, mn_kho] = triple(4)
    const [ct_tuoi, ct_drc, ct_kho] = triple(7)
    const [dct_tuoi, dct_drc, dct_kho] = triple(10)
    const [dkt_tuoi, dkt_drc, dkt_kho] = triple(13)
    const [dt_tuoi, dt_drc, dt_kho] = triple(16)
    let ghi_chu = String(row[20] ?? "").trim()
    if (!ghi_chu && doi === 0) ghi_chu = "TM"

    result.push({
      row_index: idx + 3,
      ngay, doi, base_xe, chuyen: 1, chuyen_tu_file: false, so_xe_raw: xe, ghi_chu,
      mn_tuoi, mn_drc, mn_kho,
      ct_tuoi, ct_drc, ct_kho,
      dct_tuoi, dct_drc, dct_kho,
      dkt_tuoi, dkt_drc, dkt_kho,
      dt_tuoi, dt_drc, dt_kho,
    })
  })
  return result
}

async function parseSlFile(file: File): Promise<ParsedSlRow[]> {
  const XLSX = await import("xlsx")
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" })
  const ws = wb.Sheets[wb.SheetNames[0]]
  const raw = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "" })
  if (isSlRptSheet(raw)) return parseSlRptRows(raw)
  const dataRows = raw.slice(2) // bỏ 2 dòng header

  const result: ParsedSlRow[] = []
  dataRows.forEach((r, idx) => {
    const row = r as unknown[]
    const colC = String(row[2] ?? "").trim()
    if (!colC) return

    const ngay = typeof row[0] === "number"
      ? excelSerialToISO(row[0])
      : normalizeDateInput(String(row[0] ?? ""))
    if (!ngay) return

    const rawDoi = String(row[1] ?? "").trim().toUpperCase()
    let doi = parseInt(rawDoi)
    if (isNaN(doi) || rawDoi === "TM" || rawDoi === "") {
      doi = 0
    }
    if (doi < 0 || doi > 12) return

    const { base_xe, chuyen } = parseVehicleCode(colC)

    const triple = (i: number) => {
      const t = toNum(row[i]); const k0 = toNum(row[i + 2]); const d = fixDrc(t, toNum(row[i + 1]), k0)
      return [t, d, calcKhoFromDrc(t, d, k0)] as const
    }
    const [mn_tuoi, mn_drc, mn_kho] = triple(3)
    const [ct_tuoi, ct_drc, ct_kho] = triple(6)
    const [dct_tuoi, dct_drc, dct_kho] = triple(9)
    const [dkt_tuoi, dkt_drc, dkt_kho] = triple(12)
    const [dt_tuoi, dt_drc, dt_kho] = triple(15)
    let ghi_chu = String(row[18] ?? "").trim()
    if (!ghi_chu && doi === 0) {
      ghi_chu = "TM"
    }

    result.push({
      row_index: idx + 3,
      ngay, doi, base_xe, chuyen, so_xe_raw: colC.toUpperCase(), ghi_chu,
      mn_tuoi, mn_drc, mn_kho,
      ct_tuoi, ct_drc, ct_kho,
      dct_tuoi, dct_drc, dct_kho,
      dkt_tuoi, dkt_drc, dkt_kho,
      dt_tuoi, dt_drc, dt_kho,
    })
  })
  return result
}

// ────────────────────────────────────────────────────────────────
// Matching algorithm
// ────────────────────────────────────────────────────────────────

interface DispatchEntry {
  id: string
  ngay: string
  rows: Array<{
    uid: string
    so_xe: string
    chuyen: number
    tai_xe: string
    diem_gn: string[]
  }>
}

interface DeliveryPoint { ma_lo: string; doi: number }

interface ExistingProductionRecord {
  id: string
  ngay: string
  doi: number
  so_xe: string
  chuyen: number
  ma_nguon?: string
  created_at: string
  updated_at: string
}

function getMatchedKey(row: Pick<ParsedSlRow, "ngay" | "doi" | "base_xe" | "chuyen"> & { ma_nguon?: string; ghi_chu?: string }) {
  const ma_nguon = row.ma_nguon || (row.doi === 0 || row.ghi_chu === "TM" ? "m" : "cs")
  return buildProductionRecordKey({
    ngay: row.ngay,
    doi: row.doi,
    so_xe: row.base_xe,
    chuyen: row.chuyen,
    ma_nguon,
  })
}

async function loadExistingRecords(
  supabase: import("@supabase/supabase-js").SupabaseClient,
  factoryId: string,
  parsed: ParsedSlRow[],
) {
  const uniqueDates = [...new Set(parsed.map((row) => row.ngay))]
  if (uniqueDates.length === 0) return [] as ExistingProductionRecord[]

  // Phân trang: file nhiều ngày dễ vượt 1000 bản ghi đã có ⇒ thiếu ⇒ chèn trùng thay vì cập nhật.
  try {
    return await fetchAllPaginated<ExistingProductionRecord>((from, to) =>
      supabase
        .from("production_records")
        .select("id, ngay, doi, so_xe, chuyen, ma_nguon, created_at, updated_at")
        .eq("factory_id", factoryId)
        .in("ngay", uniqueDates)
        .order("id")
        .range(from, to),
    )
  } catch (error) {
    throw new Error((error as { message?: string } | null)?.message || "Không tải được sản lượng đã có")
  }
}

function compareExistingRecordPriority(a: ExistingProductionRecord, b: ExistingProductionRecord) {
  const aStamp = a.updated_at || a.created_at || ""
  const bStamp = b.updated_at || b.created_at || ""
  if (aStamp !== bStamp) return bStamp.localeCompare(aStamp)
  if (a.created_at !== b.created_at) return b.created_at.localeCompare(a.created_at)
  return b.id.localeCompare(a.id)
}

export function matchRows(
  inputRows: ParsedSlRow[],
  dispatches: DispatchEntry[],
  deliveryPoints: DeliveryPoint[],
  existingKeyCounts?: Map<string, number>,
): MatchedSlRow[] {
  let parsed = inputRows
  // doi lookup
  const doiByMaLo = new Map<string, number>(deliveryPoints.map(p => [p.ma_lo, p.doi]))

  // dispatch index: "YYYY-MM-DD" → Map<"baseXe:chuyen", {entryId, dxRow}>
  type DxMatch = { entryId: string; tai_xe: string; diem_gn: string[] }
  const dispIdx = new Map<string, Map<string, DxMatch>>()
  // "YYYY-MM-DD|baseXe" → các chuyến điều xe của xe trong ngày (dùng cho mẫu không có cột Chuyến)
  const tripsByVehicle = new Map<string, Array<DxMatch & { chuyen: number }>>()
  for (const entry of dispatches) {
    // normalize date to ISO
    let dateKey = entry.ngay
    if (dateKey.includes("/")) {
      const p = dateKey.split("/")
      dateKey = `${p[2]}-${p[1].padStart(2,"0")}-${p[0].padStart(2,"0")}`
    }
    if (!dispIdx.has(dateKey)) dispIdx.set(dateKey, new Map())
    const dayMap = dispIdx.get(dateKey)!
    for (const row of entry.rows ?? []) {
      const rawXe = String(row.so_xe ?? "").trim().toUpperCase()
      const { base_xe } = parseVehicleCode(rawXe)
      const chuyen = typeof row.chuyen === "number" ? row.chuyen : 1
      const matchObj = { entryId: entry.id, tai_xe: row.tai_xe ?? "", diem_gn: row.diem_gn ?? [] }
      dayMap.set(`${base_xe}:${chuyen}`, matchObj)
      dayMap.set(`${rawXe}:${chuyen}`, matchObj)
      const vKey = `${dateKey}|${base_xe}`
      const list = tripsByVehicle.get(vKey) ?? []
      if (!list.some((t) => t.chuyen === chuyen)) list.push({ ...matchObj, chuyen })
      tripsByVehicle.set(vKey, list)
    }
  }
  for (const list of tripsByVehicle.values()) list.sort((a, b) => a.chuyen - b.chuyen)

  // Đọc lại mã xe trong file theo Điều xe CỦA NGÀY ĐÓ — tách đúng chuyến ghi dính đuôi kể cả
  // xe bắt đầu bằng chữ: "TM12" = TM1 chuyến 2 (trước đây bị đọc thành xe "TM12" ⇒ báo
  // "Xe không có trong điều xe"). Xem resolveVehicleTrip.
  const vehiclesByDay = new Map<string, Set<string>>()
  for (const [dateKey, dayMap] of dispIdx) {
    vehiclesByDay.set(dateKey, new Set([...dayMap.keys()].map((k) => k.slice(0, k.lastIndexOf(":")))))
  }
  parsed = parsed.map((row) => {
    if (!row.so_xe_raw) return row
    const day = vehiclesByDay.get(row.ngay)
    const r = resolveVehicleTrip(row.so_xe_raw, day)
    if (row.chuyen_tu_file === false) {
      // Mẫu SLRpt: chỉ coi số đuôi là chuyến khi Điều xe xác nhận đúng xe đó.
      const tripFromCode = r.split && !!day?.has(r.base_xe)
      return tripFromCode
        ? { ...row, base_xe: r.base_xe, chuyen: r.chuyen, chuyen_tu_file: true, xe_tach_chuyen: true }
        : row
    }
    return { ...row, base_xe: r.base_xe, chuyen: r.chuyen, xe_tach_chuyen: r.split }
  })

  // Mẫu không có cột Chuyến: gán LẦN LƯỢT dòng thứ k của (ngày, xe, đội) vào chuyến điều xe thứ k
  // có điểm GN thuộc đội đó. Không xác định được thì giữ chuyến 1 + cảnh báo (không chặn).
  const assignWarns = new Map<number, WarnCode>()
  const usedByGroup = new Map<string, number>()
  parsed = parsed.map((row, i) => {
    if (row.chuyen_tu_file !== false) return row
    const trips = tripsByVehicle.get(`${row.ngay}|${row.base_xe}`) ?? []
    if (trips.length === 0) return row // VEHICLE_NOT_FOUND / NO_DISPATCH_DATE xử lý bên dưới
    const doi = row.doi ?? 0
    // Thu mua (đội 0) không có điểm giao nhận theo đội → ghép lần lượt vào mọi chuyến của xe.
    const candidates = doi > 0
      ? trips.filter((t) => t.diem_gn.some((ma) => doiByMaLo.get(ma) === doi))
      : trips
    const gKey = `${row.ngay}|${row.base_xe}|${doi}`
    const k = usedByGroup.get(gKey) ?? 0
    usedByGroup.set(gKey, k + 1)
    if (candidates[k]) return { ...row, chuyen: candidates[k].chuyen }
    if (candidates.length === 0 && trips.length === 1 && k === 0) return { ...row, chuyen: trips[0].chuyen }
    assignWarns.set(i, "CHUYEN_NOT_FOUND")
    return row
  })

  // track duplicates within the file
  const seen = new Map<string, number>()

  return parsed.map((row, rowIdx) => {
    const warns: WarnCode[] = []
    const assignWarn = assignWarns.get(rowIdx)
    const fileKey = getMatchedKey(row)
    seen.set(fileKey, (seen.get(fileKey) ?? 0) + 1)

    let dispatch_entry_id: string | null = null
    let tai_xe: string | null = null

    const allKlZero = [
      row.mn_tuoi, row.ct_tuoi, row.dct_tuoi, row.dkt_tuoi, row.dt_tuoi,
      row.mn_kho, row.ct_kho, row.dct_kho, row.dkt_kho, row.dt_kho,
    ].every(v => !v)
    if (allKlZero) warns.push("ZERO_KL")

    const dayMap = dispIdx.get(row.ngay)
    if (!dayMap) {
      warns.push("NO_DISPATCH_DATE")
      return { ...row, dispatch_entry_id: null, tai_xe: null, warn_codes: warns }
    }

    const xeKey = `${row.base_xe}:${row.chuyen}`
    const match = assignWarn ? undefined : dayMap.get(xeKey)

    if (!match) {
      // check if vehicle exists with any trip
      const hasVehicle = [...dayMap.keys()].some(k => k.startsWith(`${row.base_xe}:`))
      warns.push(hasVehicle ? "CHUYEN_NOT_FOUND" : "VEHICLE_NOT_FOUND")
    } else {
      dispatch_entry_id = match.entryId
      tai_xe = match.tai_xe || null

      // kiểm tra doi (bỏ qua nếu là mủ thu mua doi = 0)
      const pointDois = new Set(
        match.diem_gn.map(ma => doiByMaLo.get(ma)).filter((d): d is number => d !== undefined)
      )
      if (typeof row.doi === "number" && row.doi > 0 && pointDois.size > 0 && !pointDois.has(row.doi)) {
        warns.push("DOI_MISMATCH")
      }
    }

    if ((existingKeyCounts?.get(fileKey) ?? 0) > 0) {
      warns.push("DUPLICATE_IN_SYSTEM")
    }
    if ([row.mn_drc, row.ct_drc, row.dct_drc, row.dkt_drc, row.dt_drc].some((d) => d < 0 || d > 100)) {
      warns.push("DRC_INVALID")
    }

    return { ...row, dispatch_entry_id, tai_xe, warn_codes: warns }
  }).map(row => {
    const fileKey = getMatchedKey(row)
    if ((seen.get(fileKey) ?? 0) > 1 && !row.warn_codes.includes("DUPLICATE_IN_FILE")) {
      return { ...row, warn_codes: [...row.warn_codes, "DUPLICATE_IN_FILE" as WarnCode] }
    }
    return row
  })
}

// ────────────────────────────────────────────────────────────────
// Kiểm tra ghi_chu theo danh mục required_notes — bắt buộc chọn từ danh mục, không tự do
// (xem .claude/rules/15-output-module.md). Rỗng luôn hợp lệ vì ghi_chu là optional.
// ────────────────────────────────────────────────────────────────

function isNoteKnown(note: string, catalog: string[]): boolean {
  if (isBlankNoteContent(note)) return true
  const trimmed = note.trim()
  return catalog.some((content) => content.trim().toLowerCase() === trimmed.toLowerCase())
}

export function applyNoteWarnings(rows: MatchedSlRow[], catalog: string[]): MatchedSlRow[] {
  return rows.map((row) => {
    const known = isNoteKnown(row.ghi_chu, catalog)
    const hasWarn = row.warn_codes.includes("UNKNOWN_NOTE")
    if (known === !hasWarn) return row
    return {
      ...row,
      warn_codes: known
        ? row.warn_codes.filter((c) => c !== "UNKNOWN_NOTE")
        : [...row.warn_codes, "UNKNOWN_NOTE" as WarnCode],
    }
  })
}

// ────────────────────────────────────────────────────────────────
// Main component
// ────────────────────────────────────────────────────────────────

interface OutputImportProps {
  factoryId: string
  dispatches: DispatchEntry[]
  deliveryPoints: DeliveryPoint[]
  onImported: () => void
  onClose: () => void
  // Supabase client passed from parent (avoid re-import)
  supabase: import("@supabase/supabase-js").SupabaseClient
  currentUser: SessionUser | null
}

export function OutputImport({
  factoryId, dispatches, deliveryPoints, onImported, onClose, supabase, currentUser,
}: OutputImportProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [fileName, setFileName] = useState("")
  const [matched, setMatched] = useState<MatchedSlRow[]>([])
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const [importResult, setImportResult] = useState<{
    ok: number
    inserted: number
    updated: number
    deduped: number
    warn: number
    skippedInvalidNote: number
  } | null>(null)
  const [requiredNotes, setRequiredNotes] = useState<string[]>([])
  const fileRef = useRef<HTMLInputElement>(null)

  const handleFile = useCallback(async (file: File) => {
    setImportError(null)
    try {
      const parsed = await parseSlFile(file)
      if (!parsed.length) { setImportError("Không tìm thấy dữ liệu hợp lệ trong file."); return }
      const existingRows = await loadExistingRecords(supabase, factoryId, parsed)
      const existingKeyCounts = new Map<string, number>()
      for (const row of existingRows) {
        const key = buildProductionRecordKey(row)
        existingKeyCounts.set(key, (existingKeyCounts.get(key) ?? 0) + 1)
      }
      const noteRows = await loadRequiredNotes(supabase, factoryId).catch(() => [])
      const noteCatalog = noteRows.map((row) => row.content)
      setRequiredNotes(noteCatalog)
      const matchedRows = matchRows(parsed, dispatches, deliveryPoints, existingKeyCounts)
      // Chuyến đã vào hồ Mủ nước ⇒ số Mủ nước của file bị thay bằng số QLCL nhập tại hồ sau khi nhập
      const dates = [...new Set(matchedRows.map((r) => r.ngay))].sort()
      const links = dates.length ? await loadLatexTripLinks(factoryId, dates[0], dates[dates.length - 1]) : new Map()
      const withHo = matchedRows.map((r) => (links.has(latexTripKey(r.ngay, r.base_xe, r.chuyen))
        ? { ...r, warn_codes: [...r.warn_codes, "MN_FROM_HO" as WarnCode] } : r))
      const result = applyNoteWarnings(withHo, noteCatalog)
      setMatched(result)
      setFileName(file.name)
      setStep(2)
    } catch (e) {
      setImportError(e instanceof Error ? e.message : "Lỗi đọc file")
    }
  }, [deliveryPoints, dispatches, factoryId, supabase])

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    const f = e.dataTransfer.files[0]
    if (f) handleFile(f)
  }, [handleFile])

  // Lớp 1 — sửa ghi_chu trực tiếp tại đúng dòng trong bảng xem trước.
  const updateMatchedRowNote = (index: number, ghiChu: string) => {
    setMatched((prev) => prev.map((row, i) => {
      if (i !== index) return row
      const known = isNoteKnown(ghiChu, requiredNotes)
      return {
        ...row,
        ghi_chu: ghiChu,
        warn_codes: known
          ? row.warn_codes.filter((c) => c !== "UNKNOWN_NOTE")
          : row.warn_codes.includes("UNKNOWN_NOTE") ? row.warn_codes : [...row.warn_codes, "UNKNOWN_NOTE" as WarnCode],
      }
    }))
    setRequiredNotes((prev) => (
      ghiChu.trim() && !prev.some((n) => n.trim().toLowerCase() === ghiChu.trim().toLowerCase())
        ? [...prev, ghiChu.trim()]
        : prev
    ))
  }

  // Lớp 2 — thêm 1 giá trị ghi_chu lạ vào danh mục, áp dụng cho TẤT CẢ dòng đang dùng
  // đúng giá trị đó cùng lúc (tránh phải sửa từng dòng khi nhiều dòng dùng chung 1 ghi
  // chú mới hợp lệ).
  const [addingNoteContent, setAddingNoteContent] = useState<string | null>(null)
  const handleBulkAddNote = async (content: string) => {
    if (!factoryId) return
    setAddingNoteContent(content)
    try {
      const row = await createRequiredNote(supabase, factoryId, content)
      setRequiredNotes((prev) => (prev.some((n) => n.toLowerCase() === row.content.toLowerCase()) ? prev : [...prev, row.content]))
      setMatched((prev) => prev.map((r) => (
        r.ghi_chu.trim().toLowerCase() === content.trim().toLowerCase()
          ? { ...r, warn_codes: r.warn_codes.filter((c) => c !== "UNKNOWN_NOTE") }
          : r
      )))
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "Không thêm được ghi chú")
    } finally {
      setAddingNoteContent(null)
    }
  }

  const unknownNoteGroups = useMemo(() => {
    const map = new Map<string, number>()
    matched.forEach((row) => {
      if (!row.warn_codes.includes("UNKNOWN_NOTE")) return
      const key = row.ghi_chu.trim()
      map.set(key, (map.get(key) ?? 0) + 1)
    })
    return [...map.entries()].map(([content, count]) => ({ content, count }))
  }, [matched])

  const activeMaterials = useMemo(() => {
    return PREVIEW_MATERIALS.filter((def) =>
      matched.some((r) => Number(r[def.tuoiKey] ?? 0) > 0 || Number(r[def.khoKey] ?? 0) > 0)
    )
  }, [matched])

  // Tổng hợp theo ngày -> loại mủ -> ghi chú (kg), dùng cho khối "Tổng hợp trước khi nhập"
  // ở footer Bước 2. Mỗi giá trị Ghi chú khác rỗng/"0" tách thành dòng riêng để không gộp
  // nhầm sản lượng có nguồn gốc/điều kiện khác nhau vào chung 1 dòng.
  const dailySummaries = useMemo(() => {
    type SummaryRow = { label: string; note: string | null; tuoi: number; kho: number }
    const dayMap = new Map<string, Map<string, SummaryRow>>()
    matched.forEach((row) => {
      const note = isBlankNoteContent(row.ghi_chu) ? null : row.ghi_chu.trim()
      let materialMap = dayMap.get(row.ngay)
      if (!materialMap) { materialMap = new Map(); dayMap.set(row.ngay, materialMap) }
      PREVIEW_MATERIALS.forEach((def) => {
        const tuoi = Number(row[def.tuoiKey] ?? 0)
        const kho = Number(row[def.khoKey] ?? 0)
        if (tuoi <= 0 && kho <= 0) return
        const key = `${def.label}__${note ?? ""}`
        const existing = materialMap!.get(key)
        if (existing) { existing.tuoi += tuoi; existing.kho += kho }
        else materialMap!.set(key, { label: def.label, note, tuoi, kho })
      })
    })
    return [...dayMap.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([ngay, materialMap]) => ({
        ngay,
        rows: [...materialMap.values()].sort((a, b) =>
          a.label.localeCompare(b.label) || (a.note ?? "").localeCompare(b.note ?? "")
        ),
      }))
  }, [matched])

  const handleConfirm = async (options?: { skipInvalidNotes?: boolean }) => {
    setImporting(true)
    setImportError(null)
    try {
      const duplicateInFileCount = matched.filter((row) => row.warn_codes.includes("DUPLICATE_IN_FILE")).length
      if (duplicateInFileCount > 0) {
        throw new Error(`File đang có ${duplicateInFileCount} dòng trùng khóa ngày + đội + xe + chuyến. Vui lòng xử lý file trước khi import.`)
      }
      const badDrc = matched.filter((row) => row.warn_codes.includes("DRC_INVALID"))
      if (badDrc.length > 0) {
        throw new Error(`DRC ngoài 0–100% ở dòng ${badDrc.slice(0, 8).map((r) => r.row_index).join(", ")} — sửa file (DRC 34,5 chứ không phải 345) rồi nhập lại.`)
      }

      const unresolvedNoteRows = matched.filter((row) => row.warn_codes.includes("UNKNOWN_NOTE"))
      if (unresolvedNoteRows.length > 0 && !options?.skipInvalidNotes) {
        throw new Error(`Còn ${unresolvedNoteRows.length} dòng có ghi chú chưa có trong danh mục. Sửa ở cột Ghi chú bên trên, thêm vào danh mục, hoặc bấm "Nhập phần hợp lệ, bỏ qua phần lỗi".`)
      }

      const rowsToImport = options?.skipInvalidNotes
        ? matched.filter((row) => !row.warn_codes.includes("UNKNOWN_NOTE"))
        : matched
      const skippedInvalidNote = matched.length - rowsToImport.length

      // GĐ8b — ngày sản lượng đã duyệt bị khoá cứng ở CSDL ⇒ chặn trước, nêu rõ ngày.
      const importDates = [...new Set(rowsToImport.map((r) => r.ngay))].sort()
      if (importDates.length > 0) {
        const approvals = await loadOutputDayApprovals(supabase, factoryId, importDates[0], importDates[importDates.length - 1])
        const lockedDates = importDates.filter((d) => approvals.has(d))
        if (lockedDates.length > 0) {
          throw new Error(`Sản lượng ngày ${lockedDates.map((d) => formatDateDisplay(d) || d).join(", ")} đã duyệt — bỏ các dòng của ngày này khỏi file, hoặc nhờ admin Huỷ duyệt.`)
        }
      }

      const batchId = crypto.randomUUID()
      const rows = rowsToImport.map(r => {
        const ma_nguon = r.ma_nguon || (r.doi === 0 || r.ghi_chu === "TM" ? "m" : "cs")
        return {
          factory_id: factoryId,
          ngay: r.ngay,
          doi: r.doi,
          so_xe: r.base_xe,
          chuyen: r.chuyen,
          tai_xe: r.tai_xe,
          mn_tuoi: r.mn_tuoi, mn_drc: r.mn_drc, mn_kho: r.mn_kho,
          ct_tuoi: r.ct_tuoi, ct_drc: r.ct_drc, ct_kho: r.ct_kho,
          dct_tuoi: r.dct_tuoi, dct_drc: r.dct_drc, dct_kho: r.dct_kho,
          dkt_tuoi: r.dkt_tuoi, dkt_drc: r.dkt_drc, dkt_kho: r.dkt_kho,
          dt_tuoi: r.dt_tuoi, dt_drc: r.dt_drc, dt_kho: r.dt_kho,
          dispatch_entry_id: r.dispatch_entry_id,
          warn_codes: r.warn_codes,
          import_batch_id: batchId,
          ghi_chu: isBlankNoteContent(r.ghi_chu) ? null : r.ghi_chu.trim(),
          ma_nguon,
          nguoi_upload: currentUser?.full_name || currentUser?.username || null,
          created_by: currentUser?.id ?? null,
        }
      })
      const existingRows = await loadExistingRecords(supabase, factoryId, rowsToImport)
      const existingByKey = new Map<string, ExistingProductionRecord[]>()
      for (const row of existingRows) {
        const key = buildProductionRecordKey(row)
        const bucket = existingByKey.get(key)
        if (bucket) bucket.push(row)
        else existingByKey.set(key, [row])
      }
      for (const bucket of existingByKey.values()) bucket.sort(compareExistingRecordPriority)

      const insertRows: typeof rows = []
      const updateRows: Array<(typeof rows)[number] & { id: string }> = []
      const deleteIds: string[] = []
      let inserted = 0
      let updated = 0
      let deduped = 0

      for (const row of rows) {
        const key = buildProductionRecordKey(row)
        const existing = existingByKey.get(key) ?? []
        if (existing.length === 0) {
          insertRows.push(row)
          inserted += 1
          continue
        }

        const [primary, ...duplicates] = existing
        updateRows.push({ ...row, id: primary.id })
        updated += 1

        if (duplicates.length > 0) {
          deleteIds.push(...duplicates.map((item) => item.id))
          deduped += duplicates.length
        }
      }

      if (deleteIds.length > 0) {
        const { error } = await supabase.from("production_records").delete().in("id", deleteIds)
        if (error) throw new Error(error.message)
      }

      if (insertRows.length > 0) {
        const { error } = await supabase.from("production_records").insert(insertRows)
        if (error) throw new Error(error.message)
      }

      for (const row of updateRows) {
        // Cập nhật bản ghi đã có: KHÔNG ghi đè người tạo / người upload gốc (S7).
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { id, created_by: _createdBy, nguoi_upload: _nguoiUpload, ...payload } = row
        const { error } = await supabase.from("production_records").update(payload).eq("id", id)
        if (error) throw new Error(error.message)
      }

      const uniqueNgays = [...new Set(rows.map(r => r.ngay))]
      // Tuần tự: mỗi lần writeBack đọc-rồi-ghi phiếu điều xe; chạy song song nhiều ngày có thể ghi đè lẫn nhau.
      for (const ngay of uniqueNgays) {
        await writeBackToDispatch(factoryId, ngay, supabase)
      }
      // Chuyến đã vào hồ: ghi lại Mủ nước theo số QLCL nhập tại hồ (đè số của file)
      const hoRows = rowsToImport.filter((r) => r.warn_codes.includes("MN_FROM_HO"))
      if (hoRows.length > 0) {
        const dates = [...new Set(hoRows.map((r) => r.ngay))].sort()
        const links = await loadLatexTripLinks(factoryId, dates[0], dates[dates.length - 1])
        const refs = [...new Set(hoRows.flatMap((r) => links.get(latexTripKey(r.ngay, r.base_xe, r.chuyen))?.refs || []))]
        if (refs.length > 0) {
          const session = await getFreshAuthSession()
          const res = await syncLatexToProduction(session?.access_token ?? null, factoryId, refs)
          if (res.errors.length) throw new Error(`Đã nhập file nhưng chưa ghi lại Mủ nước từ hồ: ${res.errors.slice(0, 2).join("; ")}`)
        }
      }
      setImportResult({
        ok: rows.length,
        inserted,
        updated,
        deduped,
        warn: rows.filter(r => r.warn_codes.length > 0).length,
        skippedInvalidNote,
      })
      setStep(3)
      onImported()
    } catch (e) {
      setImportError(e instanceof Error ? e.message : "Lỗi nhập dữ liệu")
    } finally {
      setImporting(false)
    }
  }

  const warnCount = matched.filter(r => r.warn_codes.length > 0).length
  const redCount = matched.filter(r =>
    r.warn_codes.some(c => WARN_SEVERITY[c] === "red")
  ).length
  const hasDuplicateInFile = matched.some(r => r.warn_codes.includes("DUPLICATE_IN_FILE") || r.warn_codes.includes("DRC_INVALID"))
  const unresolvedNoteCount = matched.filter(r => r.warn_codes.includes("UNKNOWN_NOTE")).length
  const validCount = matched.length - unresolvedNoteCount

  return (
    <ModalShell
      title={
        <span className="flex items-center gap-3">
          <FileSpreadsheet size={20} className="text-emerald-600" />
          Import file sản lượng
          {/* steps */}
          <span className="hidden md:flex items-center gap-1 ml-4">
            {([1,2,3] as const).map(s => (
              <span key={s} className={`flex items-center gap-1 text-xs font-bold ${step === s ? "text-emerald-700" : step > s ? "text-slate-400" : "text-slate-300"}`}>
                <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${step === s ? "bg-emerald-600 text-white" : step > s ? "bg-slate-300 text-slate-600" : "bg-slate-100 text-slate-400"}`}>{s}</span>
                {s === 1 ? "Chọn file" : s === 2 ? "Xem trước" : "Hoàn thành"}
                {s < 3 && <ChevronRight size={12} className="text-slate-300" />}
              </span>
            ))}
          </span>
        </span>
      }
      onClose={onClose}
      maxWidth="5xl"
      footer={(step === 1 || step === 2) && (
        <div className="flex flex-col gap-3 w-full">
          {step === 2 && dailySummaries.length > 0 && (
            // Luôn hiển thị (không thu gọn) — người dùng cần đối chiếu KL từng loại mủ trước khi nhập.
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60">
              <p className="px-3 pt-2 text-xs font-bold uppercase tracking-wide text-emerald-800">
                Tổng hợp trước khi nhập ({dailySummaries.length} ngày)
              </p>
              <div className="max-h-56 overflow-y-auto px-3 pb-2 space-y-2">
                {dailySummaries.map((day) => {
                  const dayTuoi = day.rows.reduce((sum, row) => sum + row.tuoi, 0)
                  const dayKho = day.rows.reduce((sum, row) => sum + row.kho, 0)
                  return (
                    <table key={day.ngay} className="w-full text-xs">
                      <thead>
                        <tr className="text-slate-500">
                          <th className="py-1 text-left font-bold text-slate-700">{formatDateDisplay(day.ngay) || day.ngay}</th>
                          <th className="w-32 py-1 text-right font-semibold">Tươi (kg)</th>
                          <th className="w-32 py-1 text-right font-semibold">Khô (kg)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {day.rows.map((row, idx) => (
                          <tr key={idx} className="border-t border-emerald-100 text-slate-700">
                            <td className="py-1 pr-2">
                              {row.label}
                              {row.note && <span className="ml-1.5 text-slate-400">· {row.note}</span>}
                            </td>
                            <td className="py-1 text-right tabular-nums">{fmtKg(row.tuoi)}</td>
                            <td className="py-1 text-right tabular-nums">{fmtKg(row.kho)}</td>
                          </tr>
                        ))}
                        <tr className="border-t-2 border-emerald-300 text-sm font-extrabold text-emerald-800">
                          <td className="py-1.5">Tổng cộng</td>
                          <td className="py-1.5 text-right tabular-nums">{fmtKg(dayTuoi)}</td>
                          <td className="py-1.5 text-right tabular-nums">{fmtKg(dayKho)}</td>
                        </tr>
                      </tbody>
                    </table>
                  )
                })}
              </div>
            </div>
          )}
          <div className="flex flex-col items-end gap-2 w-full sm:flex-row sm:items-center sm:justify-between">
          <button
            onClick={() => { if (step === 2) setStep(1); else onClose() }}
            className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
          >
            {step === 2 ? "← Chọn lại file" : "Hủy"}
          </button>
          {step === 2 && (
            <div className="flex flex-col items-end gap-2">
              {unresolvedNoteCount > 0 && !hasDuplicateInFile && (
                <button
                  onClick={() => handleConfirm({ skipInvalidNotes: true })}
                  disabled={importing || validCount === 0}
                  className="px-4 py-2 text-sm font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 disabled:opacity-60 rounded-xl transition-all"
                >
                  Nhập {validCount} dòng hợp lệ, bỏ qua {unresolvedNoteCount} dòng lỗi
                </button>
              )}
              <button
                onClick={() => handleConfirm()}
                disabled={importing || hasDuplicateInFile || unresolvedNoteCount > 0}
                title={
                  hasDuplicateInFile
                    ? "File đang trùng khóa, không thể nhập"
                    : unresolvedNoteCount > 0
                      ? `Còn ${unresolvedNoteCount} dòng ghi chú chưa hợp lệ — sửa ở bảng trên hoặc bỏ qua các dòng này`
                      : undefined
                }
                className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold rounded-xl shadow-md transition-all"
              >
                {importing ? "Đang nhập..." : `Nhập ${matched.length} bản ghi${warnCount > 0 ? ` (${warnCount} cảnh báo)` : ""}`}
              </button>
            </div>
          )}
          </div>
        </div>
      )}
    >
          {/* Step 1 – Upload */}
          {step === 1 && (
            <div>
              <div
                onDrop={handleDrop}
                onDragOver={e => e.preventDefault()}
                onClick={() => fileRef.current?.click()}
                className="border-2 border-dashed border-slate-300 rounded-xl p-16 text-center cursor-pointer hover:border-emerald-400 hover:bg-emerald-50 transition-all"
              >
                <Upload size={40} className="mx-auto mb-3 text-slate-300" />
                <p className="text-slate-600 font-bold mb-1">Kéo thả hoặc bấm để chọn file</p>
                <p className="text-slate-400 text-sm">Định dạng: .xlsx (theo mẫu sl_mau.xlsx)</p>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx"
                className="hidden"
                onChange={e => { const f = e.target.files?.[0]; if (f) handleFile(f) }}
              />
              {importError && (
                <div className="mt-4 flex items-center gap-2 p-3 bg-red-50 text-red-700 rounded-xl text-sm">
                  <AlertTriangle size={16} className="shrink-0" />{importError}
                </div>
              )}
              <div className="mt-4 p-4 bg-slate-50 rounded-xl text-sm text-slate-600">
                <p className="font-bold mb-2">Mẫu sl_mau (19 cột A–S):</p>
                <p>A: Ngày &nbsp;|&nbsp; B: Đội 1–12 (Thu mua: TM / 0 / trống) &nbsp;|&nbsp; C: Số xe — chuyến ghi dính đuôi: 1A2, TM12 = TM1 chuyến 2</p>
                <p>D–F: Mủ nước &nbsp;|&nbsp; G–I: Mủ chén &nbsp;|&nbsp; J–L: Mủ đông chén &nbsp;|&nbsp; M–O: Mủ đông khối &nbsp;|&nbsp; P–R: Mủ dây</p>
                <p className="mt-1 text-slate-400">Mỗi nhóm: Tươi / DRC% / Khô · Cột S: Mã nguồn gốc (phải có trong danh mục)</p>
                <p className="mt-1 text-slate-400">File SLRpt (STT | Đội | Số xe | Ngày …) được tự nhận diện, chuyến ghép theo Điều xe.</p>
              </div>
            </div>
          )}

          {/* Step 2 – Preview */}
          {step === 2 && (
            <div>
              <div className="flex items-center gap-4 mb-4">
                <div className="text-sm text-slate-600">
                  <span className="font-bold">{fileName}</span>
                  <span className="ml-2 text-slate-400">— {matched.length} dòng</span>
                </div>
                {warnCount > 0 && (
                  <div className="flex items-center gap-1.5 text-sm font-bold text-amber-700 bg-amber-50 px-3 py-1 rounded-lg">
                    <AlertTriangle size={14} />{warnCount} cảnh báo
                    {redCount > 0 && <span className="ml-1 text-red-700">({redCount} lỗi)</span>}
                  </div>
                )}
                {warnCount === 0 && (
                  <div className="flex items-center gap-1.5 text-sm font-bold text-emerald-700 bg-emerald-50 px-3 py-1 rounded-lg">
                    <CheckCircle size={14} />Khớp hoàn toàn
                  </div>
                )}
              </div>

              {unknownNoteGroups.length > 0 && (
                <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3">
                  <p className="text-xs font-bold text-red-700 mb-2">
                    {unknownNoteGroups.length} mã nguồn gốc trong file chưa có trong danh mục — bấm &quot;Thêm vào danh mục&quot; để duyệt hàng loạt, hoặc sửa từng dòng ở cột Mã nguồn gốc bên dưới.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {unknownNoteGroups.map(({ content, count }) => (
                      <div key={content} className="flex items-center gap-2 bg-white border border-red-200 rounded-lg pl-3 pr-1.5 py-1">
                        <span className="text-xs font-semibold text-slate-700">{content}</span>
                        <span className="text-[10px] font-bold text-red-500">×{count}</span>
                        <button
                          type="button"
                          onClick={() => void handleBulkAddNote(content)}
                          disabled={addingNoteContent === content}
                          className="flex items-center gap-1 px-2 py-1 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-60 text-emerald-700 text-[10px] font-bold rounded-md transition-colors"
                        >
                          <Plus size={10} />
                          {addingNoteContent === content ? "Đang thêm..." : "Thêm vào danh mục"}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <ResponsiveTableWrapper className="rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2 text-left font-bold text-slate-600">Ngày</th>
                      <th className="px-3 py-2 text-center font-bold text-slate-600">Đội</th>
                      <th className="px-3 py-2 text-left font-bold text-slate-600">Số xe</th>
                      <th className="px-3 py-2 text-center font-bold text-slate-600">Chuyến</th>
                      <th className="px-3 py-2 text-left font-bold text-slate-600">Tài xế</th>
                      {activeMaterials.map((def) => (
                        <Fragment key={def.label}>
                          <th className="px-3 py-2 text-right font-bold text-slate-600 whitespace-nowrap">{def.label} — Tươi (kg)</th>
                          <th className="px-3 py-2 text-right font-bold text-slate-600 whitespace-nowrap">{def.label} — Khô (kg)</th>
                        </Fragment>
                      ))}
                      <th className="px-3 py-2 text-left font-bold text-slate-600">Mã nguồn gốc</th>
                      <th className="px-3 py-2 text-left font-bold text-slate-600">Cảnh báo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {matched.map((r, i) => {
                      const hasRed = r.warn_codes.some(c => WARN_SEVERITY[c] === "red")
                      const hasAmber = !hasRed && r.warn_codes.some(c => WARN_SEVERITY[c] === "amber")
                      const rowCls = hasRed ? "bg-red-50" : hasAmber ? "bg-amber-50/50" : i % 2 === 0 ? "bg-white" : "bg-slate-50/50"
                      return (
                        <tr key={i} className={rowCls}>
                          <td className="px-3 py-1.5 text-slate-700">{r.ngay}</td>
                          <td className="px-3 py-1.5 text-center font-bold text-slate-700">{r.doi}</td>
                          <td className="px-3 py-1.5 font-mono font-bold text-slate-800">
                            {r.base_xe}
                            {r.xe_tach_chuyen && r.so_xe_raw && (
                              <span className="block font-sans text-[10px] font-normal text-sky-600" title="Mã xe trong file ghi dính số chuyến — đã đọc theo Điều xe của ngày">
                                file ghi {r.so_xe_raw}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-1.5 text-center text-slate-600">
                            {r.chuyen}
                            {r.chuyen_tu_file === false && (
                              <span className="block text-[10px] font-normal text-sky-600" title="File không có cột Chuyến — ghép tự động từ Điều xe theo ngày + số xe + đội lớn">tự ghép</span>
                            )}
                          </td>
                          <td className="px-3 py-1.5 text-slate-600">{r.tai_xe || <span className="text-slate-300">—</span>}</td>
                          {activeMaterials.map((def) => {
                            const tuoi = Number(r[def.tuoiKey] ?? 0)
                            const kho = Number(r[def.khoKey] ?? 0)
                            return (
                              <Fragment key={def.label}>
                                <td className="px-3 py-1.5 text-right text-slate-700">{tuoi > 0 ? tuoi.toLocaleString("vi-VN") : "—"}</td>
                                <td className="px-3 py-1.5 text-right font-bold text-emerald-700">{kho > 0 ? kho.toLocaleString("vi-VN") : "—"}</td>
                              </Fragment>
                            )
                          })}
                          <td className="px-3 py-1.5 text-slate-500 min-w-[140px]">
                            {r.warn_codes.includes("UNKNOWN_NOTE") ? (
                              <RequiredNoteSelect
                                factoryId={factoryId}
                                value={r.ghi_chu}
                                onChange={(v) => updateMatchedRowNote(i, v)}
                                className="w-full px-2 py-1 border border-red-300 rounded-lg text-xs"
                                onError={setImportError}
                              />
                            ) : (
                              r.ghi_chu || <span className="text-slate-300">—</span>
                            )}
                          </td>
                          <td className="px-3 py-1.5">
                            <div className="flex flex-wrap gap-1">
                              {r.warn_codes.map(c => <OutputWarnBadge key={c} code={c} />)}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </ResponsiveTableWrapper>

              {importError && (
                <div className="mt-4 flex items-center gap-2 p-3 bg-red-50 text-red-700 rounded-xl text-sm">
                  <AlertTriangle size={16} className="shrink-0" />{importError}
                </div>
              )}
            </div>
          )}

          {/* Step 3 – Done */}
          {step === 3 && importResult && (
            <div className="flex flex-col items-center justify-center py-16 gap-4">
              <CheckCircle size={56} className="text-emerald-500" />
              <p className="text-2xl font-extrabold text-slate-800">Nhập thành công!</p>
              <p className="text-slate-500">
                <span className="font-bold text-emerald-700">{importResult.ok}</span> bản ghi đã được lưu
                {importResult.warn > 0 && (
                  <> &nbsp;·&nbsp; <span className="font-bold text-amber-600">{importResult.warn}</span> dòng có cảnh báo</>
                )}
              </p>
              {importResult.skippedInvalidNote > 0 && (
                <p className="text-sm text-red-600 max-w-md text-center">
                  <span className="font-bold">{importResult.skippedInvalidNote}</span> dòng đã bị bỏ qua do ghi chú không hợp lệ — vào Danh sách sản lượng và sửa tay các dòng đó qua ô Ghi chú (chọn từ danh mục).
                </p>
              )}
              <button onClick={onClose} className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-md transition-all">
                Đóng
              </button>
            </div>
          )}
    </ModalShell>
  )
}
