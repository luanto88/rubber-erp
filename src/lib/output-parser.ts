import * as XLSX from "xlsx"
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { loadPdfjs } from "@/lib/pdfjs-server"
import { parseThuMuaVehicleName } from "@/lib/tm-vehicle-code"

// Polyfill DOMMatrix cho Node.js runtime (Vercel Serverless Function thiếu Web API này)
if (typeof globalThis.DOMMatrix === "undefined") {
  class DOMMatrixPolyfill {
    a = 1; b = 0; c = 0; d = 1; e = 0; f = 0
    m11 = 1; m12 = 0; m21 = 0; m22 = 1; m41 = 0; m42 = 0
    is2D = true; isIdentity = true
    constructor(init?: number[]) {
      if (Array.isArray(init) && init.length >= 6) {
        [this.a, this.b, this.c, this.d, this.e, this.f] = init
        this.m11 = init[0]; this.m12 = init[1]; this.m21 = init[2]
        this.m22 = init[3]; this.m41 = init[4]; this.m42 = init[5]
      }
    }
    multiply(o: DOMMatrixPolyfill) {
      return new DOMMatrixPolyfill([
        this.a * o.a + this.c * o.b, this.b * o.a + this.d * o.b,
        this.a * o.c + this.c * o.d, this.b * o.c + this.d * o.d,
        this.a * o.e + this.c * o.f + this.e, this.b * o.e + this.d * o.f + this.f,
      ])
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(globalThis as any).DOMMatrix = DOMMatrixPolyfill
}

export interface ParsedSlTruckRow {
  row_index: number
  ngay: string
  doi: number
  raw_xe: string
  base_xe: string
  chuyen: number
  chuyen_tu_ten: boolean
  ghi_chu: string
  mn_tuoi: number
  mn_drc: number
  mn_kho: number
  ct_tuoi: number
  ct_drc: number
  ct_kho: number
  dct_tuoi: number
  dct_drc: number
  dct_kho: number
  dkt_tuoi: number
  dkt_drc: number
  dkt_kho: number
  dt_tuoi: number
  dt_drc: number
  dt_kho: number
  tong_kho: number
  /** Báo cáo thu mua: biển số + tên khách trong ô "Tên xe" (chỉ hiển thị / ghi chú). */
  bien_so?: string
  khach_hang?: string
  /** DRC trong file > 100 nhưng có cột Khô ⇒ đã tự tính lại DRC = Khô / Tươi (vd "DRC 150 → 50"). */
  drc_tu_sua?: string[]
}

export interface TeamSummary {
  doi: number
  ten_doi: string
  mn_tuoi?: number
  mn_kho: number
  ct_tuoi?: number
  ct_kho: number
  dct_tuoi?: number
  dct_kho: number
  dkt_tuoi?: number
  dkt_kho: number
  dt_tuoi?: number
  dt_kho: number
  tong_kho: number
}

export interface ParsedOutputReport {
  success: boolean
  filename?: string
  detectedDate: string
  format: "detail_xlsx" | "summary_xlsx" | "flat_xlsx" | "sl_mau_xlsx" | "thu_mua_xlsx" | "pdf"
  rows: ParsedSlTruckRow[]
  teamSummaries?: TeamSummary[]
  companyTotalDry?: number
  thuMuaDry?: number
  /** File Toàn công ty: đủ tươi / khô từng loại của dòng "Thu mua" (doi = 0). */
  thuMuaSummary?: TeamSummary
  /** File Thu mua: lũy kế tháng ghi ở chân phiếu (tham khảo). */
  thuMuaMonthTuoi?: number
  thuMuaMonthKho?: number
  error?: string
}

function parseDateFromText(text: string): string | null {
  if (!text) return null
  const m = String(text).match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/)
  if (!m) return null
  const [, d, mth, y] = m
  return `${y}-${mth.padStart(2, "0")}-${d.padStart(2, "0")}`
}

/** Số từ ô / chữ: "1,234.5" · "1.234,5" · "34,5" (phẩy thập phân) · "12,000" (phẩy hàng nghìn). */
export function toNum(v: unknown): number {
  if (v === null || v === undefined || v === "") return 0
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0
  let s = String(v).trim().replace(/\s/g, "")
  if (s.includes(",") && s.includes(".")) {
    s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "")
  } else if (s.includes(",")) {
    s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".")
  }
  const n = parseFloat(s)
  return isNaN(n) ? 0 : Math.round(n * 100) / 100
}

export function parseVehicleCode(raw: string): { base_xe: string; chuyen: number; chuyen_tu_ten: boolean } {
  const s = String(raw || "").trim().toUpperCase().replace(/^0+(\d)/, "$1")
  const m = s.match(/^(\d+[A-Z]+)(\d)$/)
  if (!m) return { base_xe: s, chuyen: 1, chuyen_tu_ten: false }
  return { base_xe: m[1], chuyen: parseInt(m[2], 10), chuyen_tu_ten: true }
}

/** Bóc tách mẫu SLRpt_SanLuongNgay (chi tiết từng đội có danh sách xe) */
function parseDetailXlsx(rows: unknown[][]): { detectedDate: string; results: ParsedSlTruckRow[] } {
  let detectedDate = ""
  for (let i = 0; i < Math.min(25, rows.length); i++) {
    const rStr = (rows[i] || []).join(" ")
    const d = parseDateFromText(rStr)
    if (d) {
      detectedDate = d
      break
    }
  }

  const results: ParsedSlTruckRow[] = []
  let currentDoi: number | null = null
  let inData = false

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || []
    const rowStr = row.join(" | ")

    const doiMatch = rowStr.match(/PHIẾU BÁO CÁO SẢN LƯỢNG MỦ\s*-\s*ĐỘI\s*(\d+)/i)
    if (doiMatch) {
      currentDoi = parseInt(doiMatch[1], 10)
      inData = false
      continue
    }

    const c0 = String(row[0] || "").trim().toLowerCase()
    const c1 = String(row[1] || "").trim().toLowerCase()
    if (c0 === "stt" && c1.includes("xe")) {
      inData = true
      i++ // Bỏ qua dòng sub-header tiếp theo
      continue
    }

    if (inData && currentDoi !== null) {
      if (c0 === "tổng cộng" || c0.startsWith("tổng") || rowStr.includes("Lập bảng")) {
        inData = false
        continue
      }

      if (c0 && !isNaN(Number(c0)) && row[1]) {
        const rawXe = String(row[1]).trim()
        const { base_xe, chuyen, chuyen_tu_ten } =
          (currentDoi === 0 ? normalizeDecoratedThuMuaXe(rawXe) : null) ?? parseVehicleCode(rawXe)

        const mn_tuoi = toNum(row[3])
        const mn_drc = toNum(row[4])
        const mn_kho = toNum(row[5]) || (mn_tuoi > 0 && mn_drc > 0 ? Math.round((mn_tuoi * mn_drc) / 100 * 100) / 100 : 0)

        const ct_tuoi = toNum(row[7])
        const ct_drc = toNum(row[9])
        const ct_kho = toNum(row[11]) || (ct_tuoi > 0 && ct_drc > 0 ? Math.round((ct_tuoi * ct_drc) / 100 * 100) / 100 : 0)

        const dct_tuoi = toNum(row[14])
        const dct_drc = toNum(row[15])
        const dct_kho = toNum(row[16]) || (dct_tuoi > 0 && dct_drc > 0 ? Math.round((dct_tuoi * dct_drc) / 100 * 100) / 100 : 0)

        const dkt_tuoi = toNum(row[17])
        const dkt_drc = toNum(row[19])
        const dkt_kho = toNum(row[21]) || (dkt_tuoi > 0 && dkt_drc > 0 ? Math.round((dkt_tuoi * dkt_drc) / 100 * 100) / 100 : 0)

        const dt_tuoi = toNum(row[22])
        const dt_drc = toNum(row[24])
        const dt_kho = toNum(row[25]) || (dt_tuoi > 0 && dt_drc > 0 ? Math.round((dt_tuoi * dt_drc) / 100 * 100) / 100 : 0)

        const calcTotal = Math.round((mn_kho + ct_kho + dct_kho + dkt_kho + dt_kho) * 100) / 100

        results.push({
          row_index: i + 1,
          ngay: detectedDate,
          doi: currentDoi,
          raw_xe: rawXe,
          base_xe,
          chuyen,
          chuyen_tu_ten,
          ghi_chu: "",
          mn_tuoi, mn_drc, mn_kho,
          ct_tuoi, ct_drc, ct_kho,
          dct_tuoi, dct_drc, dct_kho,
          dkt_tuoi, dkt_drc, dkt_kho,
          dt_tuoi, dt_drc, dt_kho,
          tong_kho: toNum(row[27]) || calcTotal,
        })
      }
    }
  }

  return { detectedDate, results }
}

/** Bóc tách mẫu SLRpt_SLToanCongTy (Tổng hợp 12 đội) */
function parseSummaryXlsx(rows: unknown[][]): {
  detectedDate: string
  teamSummaries: TeamSummary[]
  companyTotalDry: number
  thuMuaDry: number
  thuMuaSummary?: TeamSummary
} {
  let detectedDate = ""
  for (let i = 0; i < Math.min(10, rows.length); i++) {
    const rStr = (rows[i] || []).join(" ")
    const m = rStr.match(/ngày\s*(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/i)
    if (m) {
      detectedDate = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`
      break
    }
  }

  const teamSummaries: TeamSummary[] = []
  let companyTotalDry = 0
  let thuMuaDry = 0
  let thuMuaSummary: TeamSummary | undefined

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || []
    const c0 = String(row[0] || "").trim().toLowerCase()
    const c1 = String(row[1] || "").trim()

    if (c0 && !isNaN(Number(c0)) && c1.toLowerCase().includes("đội")) {
      const doi = parseInt(c0, 10)
      const mn_tuoi = toNum(row[2])
      const mn_kho = toNum(row[4])
      const ct_tuoi = toNum(row[6])
      const ct_kho = toNum(row[9])
      const dct_tuoi = toNum(row[11])
      const dct_kho = toNum(row[15])
      const dkt_tuoi = toNum(row[16])
      const dkt_kho = toNum(row[18])
      const dt_tuoi = toNum(row[20])
      const dt_kho = toNum(row[23])
      const tong_kho = toNum(row[25]) || Math.round((mn_kho + ct_kho + dct_kho + dkt_kho + dt_kho) * 100) / 100

      teamSummaries.push({
        doi,
        ten_doi: c1,
        mn_tuoi, mn_kho,
        ct_tuoi, ct_kho,
        dct_tuoi, dct_kho,
        dkt_tuoi, dkt_kho,
        dt_tuoi, dt_kho,
        tong_kho,
      })
    } else if (c0.includes("thu mua") || c1.toLowerCase().includes("thu mua")) {
      thuMuaDry = toNum(row[25])
      thuMuaSummary = {
        doi: 0,
        ten_doi: "Thu mua",
        mn_tuoi: toNum(row[2]), mn_kho: toNum(row[4]),
        ct_tuoi: toNum(row[6]), ct_kho: toNum(row[9]),
        dct_tuoi: toNum(row[11]), dct_kho: toNum(row[15]),
        dkt_tuoi: toNum(row[16]), dkt_kho: toNum(row[18]),
        dt_tuoi: toNum(row[20]), dt_kho: toNum(row[23]),
        tong_kho: thuMuaDry,
      }
    } else if (c0.includes("tổng cộng")) {
      companyTotalDry = toNum(row[25])
    }
  }

  return { detectedDate, teamSummaries, companyTotalDry, thuMuaDry, thuMuaSummary }
}

type MaterialKey = "mn" | "ct" | "dct" | "dkt" | "dt"
interface QlclColumns {
  tuoi: Record<MaterialKey, number>
  drc: Record<MaterialKey, number>
  kho: Record<MaterialKey, number>
  total: number
}

/**
 * Dò cột theo HÀNG TIÊU ĐỀ của báo cáo QLCL (nhóm "Mủ nước / Mủ chén / …" + hàng con "Kg|Tươi · DRC · Q.Khô")
 * thay cho chỉ số gán cứng — mẫu đội và mẫu thu mua lệch cột nhau. Không đủ cột ⇒ null.
 */
function detectQlclColumns(head: unknown[], sub: unknown[]): QlclColumns | null {
  const low = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().toLowerCase()
  const groups: Array<{ key: MaterialKey | "total"; col: number }> = []
  head.forEach((v, i) => {
    const t = low(v)
    if (!t) return
    if (t.startsWith("tổng mủ quy khô")) groups.push({ key: "total", col: i })
    else if (t.startsWith("mủ đông chén")) groups.push({ key: "dct", col: i })
    else if (t.startsWith("mủ đông khối")) groups.push({ key: "dkt", col: i })
    else if (t.startsWith("mủ nước")) groups.push({ key: "mn", col: i })
    else if (t.startsWith("mủ chén")) groups.push({ key: "ct", col: i })
    else if (t.startsWith("mủ dây")) groups.push({ key: "dt", col: i })
  })
  const mats = groups.filter((g) => g.key !== "total")
  const total = groups.find((g) => g.key === "total")
  if (mats.length < 5 || !total) return null
  const cols: QlclColumns = {
    tuoi: { mn: -1, ct: -1, dct: -1, dkt: -1, dt: -1 },
    drc: { mn: -1, ct: -1, dct: -1, dkt: -1, dt: -1 },
    kho: { mn: -1, ct: -1, dct: -1, dkt: -1, dt: -1 },
    total: total.col,
  }
  const ordered = [...groups].sort((a, b) => a.col - b.col)
  for (const g of mats) {
    const key = g.key as MaterialKey
    const next = ordered.find((o) => o.col > g.col)?.col ?? sub.length
    for (let c = g.col; c < next; c++) {
      const t = low(sub[c])
      if (!t) continue
      if ((t === "kg" || t.startsWith("tươi")) && cols.tuoi[key] < 0) cols.tuoi[key] = c
      else if (t === "drc" && cols.drc[key] < 0) cols.drc[key] = c
      else if (t.includes("khô") && cols.kho[key] < 0) cols.kho[key] = c
    }
    if (cols.tuoi[key] < 0 || cols.drc[key] < 0 || cols.kho[key] < 0) return null
  }
  return cols
}

function readTriple(row: unknown[], cols: QlclColumns, key: MaterialKey): [number, number, number] {
  const t = toNum(row[cols.tuoi[key]])
  const d = toNum(row[cols.drc[key]])
  const k = toNum(row[cols.kho[key]]) || (t > 0 && d > 0 ? Math.round((t * d) / 100 * 100) / 100 : 0)
  return [t, d, k]
}

/** Báo cáo THU MUA (QLCL-QT02-F05): Stt | Tên xe "TM 9 (3A-1106)\nOCNHA-RENG RITHY" | 5 loại mủ | Tổng. Đội 0, nguồn "m". */
function parseThuMuaXlsx(rows: unknown[][]): {
  detectedDate: string
  rows: ParsedSlTruckRow[]
  thuMuaMonthTuoi?: number
  thuMuaMonthKho?: number
} {
  let detectedDate = ""
  for (let i = 0; i < Math.min(12, rows.length); i++) {
    const m = (rows[i] || []).join(" ").match(/ngày\s*(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/i)
    if (m) { detectedDate = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; break }
  }
  const results: ParsedSlTruckRow[] = []
  let cols: QlclColumns | null = null
  let monthTuoi: number | undefined
  let monthKho: number | undefined
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || []
    const c0 = String(row[0] ?? "").trim().toLowerCase()
    if (c0 === "stt") { cols = detectQlclColumns(row, rows[i + 1] || []); i++; continue }
    const joined = row.map((v) => String(v ?? "")).join(" ")
    const mt = /kg tươi\s*=\s*([\d.,]+)/i.exec(joined)
    if (mt) monthTuoi = toNum(mt[1].replace(/\./g, "").replace(",", "."))
    const mk = /kg quy khô\s*=\s*([\d.,]+)/i.exec(joined)
    if (mk) monthKho = toNum(mk[1].replace(/\./g, "").replace(",", "."))
    if (!cols || !c0 || isNaN(Number(c0)) || !row[1]) continue
    const rawXe = String(row[1]).trim()
    const info = parseThuMuaVehicleName(rawXe)
    const base = info.tmNo !== null ? `TM${String(info.tmNo).padStart(2, "0")}` : info.head.replace(/\s+/g, "").toUpperCase()
    const [mn_tuoi, mn_drc, mn_kho] = readTriple(row, cols, "mn")
    const [ct_tuoi, ct_drc, ct_kho] = readTriple(row, cols, "ct")
    const [dct_tuoi, dct_drc, dct_kho] = readTriple(row, cols, "dct")
    const [dkt_tuoi, dkt_drc, dkt_kho] = readTriple(row, cols, "dkt")
    const [dt_tuoi, dt_drc, dt_kho] = readTriple(row, cols, "dt")
    const calc = Math.round((mn_kho + ct_kho + dct_kho + dkt_kho + dt_kho) * 100) / 100
    results.push({
      row_index: i + 1,
      ngay: detectedDate,
      doi: 0,
      raw_xe: rawXe.replace(/\s*\n\s*/g, " · "),
      base_xe: base,
      chuyen: 1,
      chuyen_tu_ten: false,
      ghi_chu: "TM",
      mn_tuoi, mn_drc, mn_kho,
      ct_tuoi, ct_drc, ct_kho,
      dct_tuoi, dct_drc, dct_kho,
      dkt_tuoi, dkt_drc, dkt_kho,
      dt_tuoi, dt_drc, dt_kho,
      tong_kho: toNum(row[cols.total]) || calc,
      bien_so: info.plate || undefined,
      khach_hang: info.supplier || undefined,
    })
  }
  return { detectedDate, rows: results, thuMuaMonthTuoi: monthTuoi, thuMuaMonthKho: monthKho }
}

/** Chuyển Excel serial date hoặc chuỗi ngày sang YYYY-MM-DD */
function parseCellDate(v: unknown): string {
  if (typeof v === "number" && v > 1000) {
    const utcDays = Math.floor(v - 25569)
    const d = new Date(utcDays * 86400 * 1000)
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10)
  }
  if (v instanceof Date && !isNaN(v.getTime())) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`
  }
  // Ô ngày dạng chữ ISO "2026-12-19" (hoặc "2026-12-19 00:00:00") — chỉ áp cho Ô ngày, không cho đoạn văn bản.
  const iso = String(v ?? "").trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/)
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`
  return parseDateFromText(String(v ?? "")) || ""
}

/**
 * Mã xe thu mua "trang trí" (có biển / tên khách: "TM6 (2B-2895) · SUM LIM", "TM 9\nRITHY") ⇒ "TM06", chuyến 1 — như báo cáo
 * thu mua. Mã trơn ("TM6", "TM12", "TM09_RITHY") giữ đường cũ (TM12 = TM1 chuyến 2 được Đối soát tra theo Điều xe).
 */
function normalizeDecoratedThuMuaXe(rawXe: string): { base_xe: string; chuyen: number; chuyen_tu_ten: boolean } | null {
  if (!/[(\n·]|\s/.test(rawXe.trim())) return null
  const info = parseThuMuaVehicleName(rawXe)
  if (info.tmNo === null) return null
  return { base_xe: `TM${String(info.tmNo).padStart(2, "0")}`, chuyen: 1, chuyen_tu_ten: false }
}

/** Bóc tách mẫu SLRpt_SanLuongNgayAll / SLRpt_SanLuongNgay_TongHop: STT | Đội | Số xe | Ngày | 5 bộ Tươi/DRC/Khô | Tổng | Ghi chú */
function parseFlatXlsx(rows: unknown[][]): { detectedDate: string; results: ParsedSlTruckRow[] } {
  const head = (rows[0] ?? []).map((v) => String(v ?? "").trim().toLowerCase())
  const isFlat = head[0] === "stt" && head[1].startsWith("đội") && head[2].includes("xe") && head[3] === "ngày"
  if (!isFlat) return { detectedDate: "", results: [] }

  let detectedDate = ""
  const results: ParsedSlTruckRow[] = []

  for (let i = 2; i < rows.length; i++) {
    const row = rows[i] || []
    const c0 = String(row[0] ?? "").trim()
    const rawXe = String(row[2] ?? "").trim().toUpperCase()
    if (!rawXe || /tổng/i.test(c0)) continue

    const ngay = parseCellDate(row[3])
    if (!ngay) continue
    if (!detectedDate) detectedDate = ngay

    const rawDoi = String(row[1] ?? "").trim()
    const doiMatch = /(\d+)/.exec(rawDoi)
    const doi = doiMatch ? parseInt(doiMatch[1], 10) : 0
    if (doi < 0 || doi > 12) continue

    const { base_xe, chuyen, chuyen_tu_ten } =
      (doi === 0 ? normalizeDecoratedThuMuaXe(rawXe) : null) ?? parseVehicleCode(rawXe)
    const drcFix: string[] = []
    const triple = (idx: number) => {
      const t = toNum(row[idx])
      let d = toNum(row[idx + 1])
      const k0 = toNum(row[idx + 2])
      if (d > 100 && t > 0 && k0 > 0 && k0 <= t) { const fixed = Math.round((k0 / t) * 10000) / 100; drcFix.push(`DRC ${d} → ${fixed}`); d = fixed }
      const k = k0 || (t > 0 && d > 0 ? Math.round(((t * d) / 100) * 100) / 100 : 0)
      return [t, d, k] as const
    }

    const [mn_tuoi, mn_drc, mn_kho] = triple(4)
    const [ct_tuoi, ct_drc, ct_kho] = triple(7)
    const [dct_tuoi, dct_drc, dct_kho] = triple(10)
    const [dkt_tuoi, dkt_drc, dkt_kho] = triple(13)
    const [dt_tuoi, dt_drc, dt_kho] = triple(16)
    const calcTotal = Math.round((mn_kho + ct_kho + dct_kho + dkt_kho + dt_kho) * 100) / 100
    let ghi_chu = String(row[20] ?? "").trim()
    if (!ghi_chu && doi === 0) ghi_chu = "TM"

    results.push({
      row_index: i + 1,
      ngay,
      doi,
      raw_xe: rawXe,
      base_xe,
      chuyen,
      chuyen_tu_ten,
      ghi_chu,
      mn_tuoi, mn_drc, mn_kho,
      ct_tuoi, ct_drc, ct_kho,
      dct_tuoi, dct_drc, dct_kho,
      dkt_tuoi, dkt_drc, dkt_kho,
      dt_tuoi, dt_drc, dt_kho,
      tong_kho: toNum(row[19]) || calcTotal,
      ...(drcFix.length > 0 ? { drc_tu_sua: drcFix } : {}),
    })
  }

  return { detectedDate, results }
}

/**
 * Mẫu cũ "sl_mau" (18 cột A–R, 2 dòng tiêu đề): Ngày | Đội | Số xe (1A, 1A2…) | 5 bộ Tươi/DRC/Khô | [S] Ghi chú.
 * Nhận diện theo DỮ LIỆU (tiêu đề mẫu này không cố định): ≥ 80% dòng có ngày ở A, đội 0–12 / "TM" / trống ở B, mã xe ở C.
 */
function parseSlMauXlsx(rows: unknown[][]): { detectedDate: string; results: ParsedSlTruckRow[] } {
  const empty = { detectedDate: "", results: [] as ParsedSlTruckRow[] }
  const data = rows.slice(2).filter((r) => String((r || [])[2] ?? "").trim())
  if (data.length === 0) return empty
  const xeRe = /^(\d+[A-Z]+\d?|TM\s*\d+.*|[A-Z]{1,3}\d{2,}.*|\d[A-Z]\d{3,4})$/i
  const looks = data.filter((r) => {
    const d = parseCellDate(r[0])
    const b = String(r[1] ?? "").trim().toUpperCase()
    const okDoi = b === "" || b === "TM" || (/^\d{1,2}$/.test(b) && Number(b) <= 12)
    return Boolean(d) && okDoi && xeRe.test(String(r[2] ?? "").trim())
  })
  if (looks.length / data.length < 0.8) return empty

  let detectedDate = ""
  const results: ParsedSlTruckRow[] = []
  rows.forEach((r, idx) => {
    if (idx < 2) return
    const row = r || []
    const rawXe = String(row[2] ?? "").trim().toUpperCase()
    if (!rawXe) return
    const ngay = parseCellDate(row[0])
    if (!ngay) return
    if (!detectedDate) detectedDate = ngay
    const b = String(row[1] ?? "").trim().toUpperCase()
    const doi = b === "" || b === "TM" ? 0 : parseInt(b, 10)
    if (!Number.isFinite(doi) || doi < 0 || doi > 12) return
    const { base_xe, chuyen, chuyen_tu_ten } =
      (doi === 0 ? normalizeDecoratedThuMuaXe(rawXe) : null) ?? parseVehicleCode(rawXe)
    const drcFix: string[] = []
    const triple = (i: number) => {
      const t = toNum(row[i])
      let d = toNum(row[i + 1])
      const k0 = toNum(row[i + 2])
      if (d > 100 && t > 0 && k0 > 0 && k0 <= t) { const fixed = Math.round((k0 / t) * 10000) / 100; drcFix.push(`DRC ${d} → ${fixed}`); d = fixed }
      const k = k0 || (t > 0 && d > 0 && d <= 100 ? Math.round(((t * d) / 100) * 100) / 100 : 0)
      return [t, d, k] as const
    }
    const [mn_tuoi, mn_drc, mn_kho] = triple(3)
    const [ct_tuoi, ct_drc, ct_kho] = triple(6)
    const [dct_tuoi, dct_drc, dct_kho] = triple(9)
    const [dkt_tuoi, dkt_drc, dkt_kho] = triple(12)
    const [dt_tuoi, dt_drc, dt_kho] = triple(15)
    let ghi_chu = String(row[18] ?? "").trim()
    if (!ghi_chu && doi === 0) ghi_chu = "TM"
    results.push({
      row_index: idx + 1,
      ngay, doi, raw_xe: rawXe, base_xe, chuyen, chuyen_tu_ten, ghi_chu,
      mn_tuoi, mn_drc, mn_kho,
      ct_tuoi, ct_drc, ct_kho,
      dct_tuoi, dct_drc, dct_kho,
      dkt_tuoi, dkt_drc, dkt_kho,
      dt_tuoi, dt_drc, dt_kho,
      tong_kho: Math.round((mn_kho + ct_kho + dct_kho + dkt_kho + dt_kho) * 100) / 100,
      ...(drcFix.length > 0 ? { drc_tu_sua: drcFix } : {}),
    })
  })
  return { detectedDate, results }
}

/** Các ngày (ISO) có trong file, tăng dần — file nhiều ngày được đối soát lần lượt từng ngày. */
export function reportDates(rows: Array<{ ngay: string }>): string[] {
  return [...new Set(rows.map((r) => r.ngay).filter(Boolean))].sort()
}

/** Nhận diện và bóc tách workbook Excel */
export function parseOutputExcel(buffer: Buffer): ParsedOutputReport {
  const wb = XLSX.read(buffer, { type: "buffer" })
  const ws = wb.Sheets[wb.SheetNames[0]]
  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "" })

  const firstFewLines = rows.slice(0, 15).map((r) => (r || []).join(" ").toLowerCase()).join(" ")

  if (firstFewLines.includes("báo cáo sản lượng thu mua")) {
    // Báo cáo thu mua QLCL-QT02-F05 — kiểm TRƯỚC nhánh "tên xe" (cùng có cột Tên xe, khác vị trí cột).
    const tm = parseThuMuaXlsx(rows)
    return { success: true, format: "thu_mua_xlsx", ...tm }
  }

  if (firstFewLines.includes("phiếu báo cáo sản lượng mủ") || firstFewLines.includes("tên xe")) {
    // File chi tiết từng đội và xe
    const { detectedDate, results } = parseDetailXlsx(rows)
    return {
      success: true,
      format: "detail_xlsx",
      detectedDate,
      rows: results,
    }
  }

  if (firstFewLines.includes("báo cáo sản lượng mủ công ty") || firstFewLines.includes("lũy kế")) {
    // File tổng hợp công ty
    const { detectedDate, teamSummaries, companyTotalDry, thuMuaDry, thuMuaSummary } = parseSummaryXlsx(rows)
    return {
      success: true,
      format: "summary_xlsx",
      detectedDate,
      rows: [],
      teamSummaries,
      companyTotalDry,
      thuMuaDry,
      thuMuaSummary,
    }
  }

  // Fallback flat SLRpt_SanLuongNgayAll / SLRpt_SanLuongNgay_TongHop
  const flat = parseFlatXlsx(rows)
  if (flat.results.length > 0) {
    return {
      success: true,
      format: "flat_xlsx",
      detectedDate: flat.detectedDate,
      rows: flat.results,
    }
  }

  const mau = parseSlMauXlsx(rows)
  if (mau.results.length > 0) {
    return { success: true, format: "sl_mau_xlsx", detectedDate: mau.detectedDate, rows: mau.results }
  }

  const { detectedDate, results } = parseDetailXlsx(rows)
  return {
    success: true,
    format: "flat_xlsx",
    detectedDate,
    rows: results,
  }
}

/** Bóc tách file PDF sản lượng thuần TypeScript (chạy an toàn trên mọi môi trường bao gồm Vercel Serverless) */
export async function parseOutputPdf(buffer: Buffer): Promise<ParsedOutputReport> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfjsLib: any = await loadPdfjs()
  const cmapsDir = path.join(process.cwd(), "node_modules", "pdfjs-dist", "cmaps")
  const hasCMaps = fs.existsSync(cmapsDir)
  const cMapUrl = hasCMaps ? pathToFileURL(cmapsDir).href + "/" : undefined

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    disableWorker: true,
    useWorkerFetch: false,
    isEvalSupported: false,
    disableFontFace: true,
    ...(cMapUrl ? { cMapUrl, cMapPacked: true } : {}),
  })

  const doc = await loadingTask.promise
  const results: ParsedSlTruckRow[] = []
  let detectedDate = ""

  for (let pageIdx = 0; pageIdx < doc.numPages; pageIdx++) {
    const page = await doc.getPage(pageIdx + 1)
    const textContent = await page.getTextContent()

    const items = textContent.items
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter((i: any) => i.str && i.str.trim())
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((i: any) => ({
        str: i.str.trim(),
        x: Math.round(i.transform[4]),
        y: Math.round(i.transform[5]),
      }))

    const pageText = items.map((i: { str: string }) => i.str).join(" ")
    if (!detectedDate) {
      const d = parseDateFromText(pageText)
      if (d) detectedDate = d
    }

    let currentDoi = 1
    const mDoi = pageText.match(/ĐỘI\s*(\d+)/i)
    if (mDoi) {
      currentDoi = parseInt(mDoi[1], 10)
    }

    // Nhóm theo dòng (Y tương tự)
    const lineMap: Record<number, { str: string; x: number }[]> = {}
    for (const item of items) {
      const existingY = Object.keys(lineMap).find((ky) => Math.abs(Number(ky) - item.y) <= 3)
      const targetY = existingY !== undefined ? Number(existingY) : item.y
      if (!lineMap[targetY]) lineMap[targetY] = []
      lineMap[targetY].push({ str: item.str, x: item.x })
    }

    const sortedY = Object.keys(lineMap)
      .map(Number)
      .sort((a, b) => b - a)

    for (const y of sortedY) {
      const line = lineMap[y].sort((a, b) => a.x - b.x)
      if (line.length < 3) continue

      const firstStr = line[0].str
      const secondStr = line[1].str
      // Kiểm tra dòng dữ liệu: STT dạng số và cột thứ 2 là mã xe
      if (/^\d+$/.test(firstStr) && secondStr && !/^(TỔNG|STT|ĐỘI)/i.test(secondStr)) {
        const vh = parseVehicleCode(secondStr)
        const nums = line
          .slice(2)
          .map((c) => toNum(c.str))
          .filter((n) => n > 0)

        results.push({
          row_index: results.length + 1,
          ngay: detectedDate || "",
          doi: currentDoi,
          raw_xe: secondStr,
          base_xe: vh.base_xe,
          chuyen: vh.chuyen,
          chuyen_tu_ten: vh.chuyen_tu_ten,
          ghi_chu: "",
          mn_tuoi: 0,
          mn_drc: 0,
          mn_kho: 0,
          ct_tuoi: 0,
          ct_drc: 0,
          ct_kho: 0,
          dct_tuoi: nums[0] || 0,
          dct_drc: nums[1] || 0,
          dct_kho: nums[2] || 0,
          dkt_tuoi: 0,
          dkt_drc: 0,
          dkt_kho: 0,
          dt_tuoi: nums[3] || 0,
          dt_drc: nums[4] || 0,
          dt_kho: nums[5] || 0,
          tong_kho: nums[nums.length - 1] || 0,
        })
      }
    }
  }

  return {
    success: true,
    format: "pdf",
    detectedDate,
    rows: results,
  }
}

/** Helper chính: tự động điều phối parse theo định dạng tệp */
export async function parseOutputReport(buffer: Buffer, filename: string): Promise<ParsedOutputReport> {
  const isPdf = filename.toLowerCase().endsWith(".pdf") || buffer.subarray(0, 4).toString() === "%PDF"
  if (isPdf) {
    const res = await parseOutputPdf(buffer)
    res.filename = filename
    return res
  }
  const res = parseOutputExcel(buffer)
  res.filename = filename
  return res
}
