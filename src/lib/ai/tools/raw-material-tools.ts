// Domain Tools: Module Nguyên liệu — Sản lượng (output) & Kho nguyên liệu (storage) (GĐ 4).
// Tuân thủ Rule 33: Zero Hallucination, Zero Raw SQL, Strict Permission Parity, Read-Only mặc định.
// Tuân thủ AGENTS.md:
// - Ngăn lưu hiển thị chung 1 danh sách (cả N1..N24 lẫn mã nhập tay BN, 10.2, MN).
// - Trạng thái ngăn suy diễn bằng `deriveStorageStatus` từ `src/lib/storage-status.ts`.
// - Tỷ lệ thành phẩm / nguyên liệu khô chuẩn là 100%–110%.

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import {
  deriveStorageStatus,
  getStorageAgingDays,
  LINE_MU_NUOC,
  normalizeStorageStatus,
} from "@/lib/storage-status"
import { STORAGE_STATUS, type StatusTone } from "@/app/dashboard/_components/doc-ui/status-registry"
import { effectiveBaleKg } from "@/lib/product-lot-config"
import type {
  AssistantCard,
  AssistantExcelAction,
} from "@/lib/ai/doc-assistant-types"
import type { ExcelColumnSpec } from "@/lib/ai/excel-export"
import {
  buildSignedExcelAction,
  fmtDateShort,
  normalizeVi,
  sanitizeBool,
  sanitizeDate,
  sanitizeFileSegment,
  sanitizeStr,
  scoreHybridKeywordMatch,
  type AssistantActorContext,
  type ToolExecutionOutput,
} from "./shared"

const CHUNK = 200

type LatexKey = "mn" | "ct" | "dct" | "dkt" | "dt"
const LATEX_DEFS: Array<{
  key: LatexKey
  label: string
  shortLabel: string
  tuoiCol: "mn_tuoi" | "ct_tuoi" | "dct_tuoi" | "dkt_tuoi" | "dt_tuoi"
  drcCol: "mn_drc" | "ct_drc" | "dct_drc" | "dkt_drc" | "dt_drc"
  khoCol: "mn_kho" | "ct_kho" | "dct_kho" | "dkt_kho" | "dt_kho"
}> = [
  { key: "mn", label: "Mủ nước", shortLabel: "MN", tuoiCol: "mn_tuoi", drcCol: "mn_drc", khoCol: "mn_kho" },
  { key: "ct", label: "Mủ chén", shortLabel: "MC", tuoiCol: "ct_tuoi", drcCol: "ct_drc", khoCol: "ct_kho" },
  { key: "dct", label: "Mủ đông chén", shortLabel: "ĐC", tuoiCol: "dct_tuoi", drcCol: "dct_drc", khoCol: "dct_kho" },
  { key: "dkt", label: "Mủ đông khối", shortLabel: "ĐK", tuoiCol: "dkt_tuoi", drcCol: "dkt_drc", khoCol: "dkt_kho" },
  { key: "dt", label: "Mủ dây", shortLabel: "MD", tuoiCol: "dt_tuoi", drcCol: "dt_drc", khoCol: "dt_kho" },
]

const VALID_LOAI_MU = new Set(["mn", "ct", "dct", "dkt", "dt", "all"])
const VALID_OUTPUT_GROUP = new Set(["doi", "day", "month", "vehicle"])

export const RAW_MATERIAL_TOOL_NAMES = new Set<string>([
  "query_raw_material_output",
  "query_raw_material_storage",
  "query_raw_to_finished_ratio",
])

// ─── Declarations ────────────────────────────────────────────────────────────

export function getRawMaterialFunctionDeclarations(
  ctx: AssistantActorContext,
): Array<Record<string, unknown>> {
  const decls: Array<Record<string, unknown>> = []

  if (ctx.canOutputView) {
    decls.push({
      name: "query_raw_material_output",
      description:
        "Tra cứu, tổng hợp và xuất Excel sản lượng mủ nguyên liệu thu nhận (production_records) theo ngày/tháng/năm, đội (0 = Thu mua TM, 1..12 = Đội 1..12), số xe và 5 loại mủ: Mủ nước (mn), Mủ chén (ct), Mủ đông chén (dct), Mủ đông khối (dkt), Mủ dây (dt). Tự động tính tổng tươi (kg), DRC bình quân gia quyền (%) và tổng quy khô (kg). Phù hợp câu hỏi như: 'Sản lượng mủ đông chén ngày 09/12/2026 là bao nhiêu?'.",
      parameters: {
        type: "OBJECT",
        properties: {
          from_date: { type: "STRING", description: "Ngày bắt đầu YYYY-MM-DD." },
          to_date: { type: "STRING", description: "Ngày kết thúc YYYY-MM-DD." },
          doi: {
            type: "INTEGER",
            description: "Số đội: 0 là Thu mua (TM), 1 đến 12 là Đội 1 đến Đội 12. Bỏ trống để lấy tất cả.",
          },
          so_xe: {
            type: "STRING",
            description: "Biển số / mã xe cần lọc (vd: 1A, TM1, 13A).",
          },
          loai_mu: {
            type: "STRING",
            enum: ["mn", "ct", "dct", "dkt", "dt", "all"],
            description:
              "Loại mủ: mn (Mủ nước), ct (Mủ chén), dct (Mủ đông chén), dkt (Mủ đông khối), dt (Mủ dây), all (Tất cả 5 loại mủ).",
          },
          group_by: {
            type: "STRING",
            enum: ["doi", "day", "month", "vehicle"],
            description: "Nhóm tổng hợp theo: doi (Đội), day (Ngày), month (Tháng), vehicle (Số xe).",
          },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu người dùng muốn xuất file Excel (.xlsx).",
          },
        },
      },
    })
  }

  if (ctx.canStorageView) {
    decls.push({
      name: "query_raw_material_storage",
      description:
        "Tra cứu trạng thái và tồn nguyên liệu của các ngăn lưu (ngans — gồm cả N1..N24 và mã nhập tay BN, 10.2, MN) cùng hồ mủ nước (latex_tanks). Tự động suy diễn trạng thái ngăn theo quy tắc 6/21 ngày (Đang nhận, Đóng, Chờ sản xuất, Đang sản xuất, Đã sản xuất).",
      parameters: {
        type: "OBJECT",
        properties: {
          trang_thai: {
            type: "STRING",
            enum: ["Đang nhận", "Đóng", "Chờ sản xuất", "Đang sản xuất", "Đã sản xuất"],
            description: "Trạng thái ngăn/hồ cần lọc.",
          },
          loai_nl: {
            type: "STRING",
            description: "Loại nguyên liệu (vd: Mủ nước, Mủ chén, Mủ đông chén, Mủ đông khối, Mủ dây, Mủ tạp).",
          },
          keyword: {
            type: "STRING",
            description: "Mã ngăn, tên ngăn, vị trí ngăn/hồ (vd: N1, BN, 10.2, H11).",
          },
          only_latex_tanks: {
            type: "BOOLEAN",
            description: "True nếu người dùng hỏi riêng về hồ mủ nước / tồn mủ nước tại hồ.",
          },
          from_date: { type: "STRING", description: "Ngày bắt đầu ngăn/hồ YYYY-MM-DD." },
          to_date: { type: "STRING", description: "Ngày kết thúc lọc theo ngay_bd YYYY-MM-DD." },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu người dùng muốn xuất file Excel (.xlsx).",
          },
        },
      },
    })
  }

  if (ctx.canStorageView && ctx.canProductView) {
    decls.push({
      name: "query_raw_to_finished_ratio",
      description:
        "Đối chiếu tỷ lệ thành phẩm / nguyên liệu khô (%) theo từng ngăn lưu (gồm cả thành phẩm thực tế từ lot_transactions/lots lẫn danh sách lô dự kiến thành phẩm từng kiện A/B/C/D từ lot_prediction_lots để tính tỷ lệ lũy kế và điểm dừng đạt mục tiêu 100%–110%).",
      parameters: {
        type: "OBJECT",
        properties: {
          keyword: { type: "STRING", description: "Mã ngăn hoặc tên ngăn cần đối chiếu (vd: N5, N12, BN)." },
          trang_thai: {
            type: "STRING",
            enum: ["Đang nhận", "Đóng", "Chờ sản xuất", "Đang sản xuất", "Đã sản xuất"],
            description: "Lọc theo trạng thái ngăn.",
          },
          from_date: { type: "STRING", description: "Ngày bắt đầu ngăn YYYY-MM-DD." },
          to_date: { type: "STRING", description: "Ngày kết thúc lọc theo ngay_bd YYYY-MM-DD." },
          only_out_of_range: {
            type: "BOOLEAN",
            description: "True nếu chỉ xem các ngăn có tỷ lệ nằm ngoài khoảng chuẩn 100%–110%.",
          },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu muốn xuất file Excel (.xlsx) bảng đối chiếu tỷ lệ.",
          },
        },
      },
    })
  }

  return decls
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

type ProductionRecordDbRow = {
  id: string
  ngay: string
  doi: number | null
  so_xe: string
  chuyen: number
  tai_xe: string | null
  mn_tuoi: number | null
  mn_drc: number | null
  mn_kho: number | null
  ct_tuoi: number | null
  ct_drc: number | null
  ct_kho: number | null
  dct_tuoi: number | null
  dct_drc: number | null
  dct_kho: number | null
  dkt_tuoi: number | null
  dkt_drc: number | null
  dkt_kho: number | null
  dt_tuoi: number | null
  dt_drc: number | null
  dt_kho: number | null
  ghi_chu: string | null
  ma_nguon: string | null
}

type NganDbRow = {
  id: string
  ma_ngan: string
  ten_ngan: string
  loai_nl: string
  nguon_goc: string | null
  xu_ly: string | null
  chung_nhan: string | null
  ngay_bd: string | null
  ngay_kt: string | null
  trang_thai: string | null
  tong_tuoi: number | null
  tong_kho: number | null
  la_ho: boolean | null
  ghi_chu: string | null
}

type LatexTankDbRow = {
  id: string
  ngan_id: string
  ngay_danh_dong: string
  vi_tri: string
  ma_ho: string
  csr_du_kien: string | null
  nguon_goc: string | null
  the_tich_lit: number | null
  drc_ho_pct: number | null
  so_muong: number | null
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function fmtKg(n: number): string {
  return round2(n).toLocaleString("en-US", { maximumFractionDigits: 2 })
}

function fmtTonFromKg(kg: number): string {
  return (Math.round((kg / 1000) * 1000) / 1000).toLocaleString("en-US", { maximumFractionDigits: 3 })
}

function doiLabel(doi: number | null): string {
  if (doi === 0) return "Thu mua (TM)"
  if (doi != null && doi > 0) return `Đội ${doi}`
  return "Chưa gán đội"
}

function buildDateRangeLabel(fromDate: string, toDate: string): string {
  if (fromDate && toDate) {
    return fromDate === toDate ? `Ngày ${fmtDateShort(fromDate)}` : `Từ ${fmtDateShort(fromDate)} đến ${fmtDateShort(toDate)}`
  }
  if (fromDate) return `Từ ${fmtDateShort(fromDate)}`
  if (toDate) return `Đến ${fmtDateShort(toDate)}`
  return "Toàn bộ thời gian"
}

function parseDoiParam(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= 30) return raw
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    const n = Number.parseInt(raw.trim(), 10)
    if (n >= 0 && n <= 30) return n
  }
  return null
}

// ─── Tool 1: query_raw_material_output ───────────────────────────────────────

async function handleQueryRawMaterialOutput(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canOutputView) {
    return {
      toolName: "query_raw_material_output",
      modelResponse: { error: "Bạn không có quyền xem dữ liệu Sản lượng nguyên liệu." },
      cards: [],
      quickActions: [],
    }
  }

  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)
  const doiFilter = parseDoiParam(args.doi)
  const soXeFilter = sanitizeStr(args.so_xe, 40).toUpperCase()
  const rawLoaiMu = sanitizeStr(args.loai_mu, 20).toLowerCase()
  const loaiMu: LatexKey | "all" = VALID_LOAI_MU.has(rawLoaiMu) ? (rawLoaiMu as LatexKey | "all") : "all"
  const rawGroupBy = sanitizeStr(args.group_by, 20).toLowerCase()
  const groupBy: "doi" | "day" | "month" | "vehicle" = VALID_OUTPUT_GROUP.has(rawGroupBy)
    ? (rawGroupBy as "doi" | "day" | "month" | "vehicle")
    : fromDate && toDate && fromDate === toDate
      ? "doi"
      : "day"
  const wantsExportExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const rows = await fetchAllPaginated<ProductionRecordDbRow>((from, to) => {
    let q = sb
      .from("production_records")
      .select(
        "id, ngay, doi, so_xe, chuyen, tai_xe, mn_tuoi, mn_drc, mn_kho, ct_tuoi, ct_drc, ct_kho, dct_tuoi, dct_drc, dct_kho, dkt_tuoi, dkt_drc, dkt_kho, dt_tuoi, dt_drc, dt_kho, ghi_chu, ma_nguon",
      )
      .eq("factory_id", ctx.actor.factoryId)
    if (fromDate) q = q.gte("ngay", fromDate)
    if (toDate) q = q.lte("ngay", toDate)
    if (doiFilter !== null) q = q.eq("doi", doiFilter)
    return q.order("ngay", { ascending: false }).order("id").range(from, to)
  })

  const activeDefs = loaiMu === "all" ? LATEX_DEFS : LATEX_DEFS.filter((d) => d.key === loaiMu)

  const filtered = rows.filter((r) => {
    if (soXeFilter) {
      const xe = (r.so_xe || "").toUpperCase()
      if (!xe.includes(soXeFilter)) return false
    }
    if (loaiMu !== "all") {
      const def = activeDefs[0]
      return Number(r[def.tuoiCol] || 0) > 0 || Number(r[def.khoCol] || 0) > 0
    }
    return true
  })

  // Tổng hợp theo từng loại mủ (5 loại + tổng chung) với DRC bình quân gia quyền
  type MaterialTotal = {
    key: LatexKey
    label: string
    tuoiKg: number
    weightedDrcNum: number
    weightedDrcDen: number
    drcAvg: number | null
    khoKg: number
    tripCount: number
  }
  const byMaterial = new Map<LatexKey, MaterialTotal>()
  for (const def of LATEX_DEFS) {
    byMaterial.set(def.key, {
      key: def.key,
      label: def.label,
      tuoiKg: 0,
      weightedDrcNum: 0,
      weightedDrcDen: 0,
      drcAvg: null,
      khoKg: 0,
      tripCount: 0,
    })
  }

  type BucketAcc = {
    key: string
    label: string
    tripCount: number
    tuoiKg: number
    weightedDrcNum: number
    weightedDrcDen: number
    khoKg: number
  }
  const bucketMap = new Map<string, BucketAcc>()

  let selectedTuoiKg = 0
  let selectedKhoKg = 0
  let selectedDrcNum = 0
  let selectedDrcDen = 0

  for (const r of filtered) {
    let rowSelectedTuoi = 0
    let rowSelectedKho = 0
    let rowSelectedDrcNum = 0
    let rowSelectedDrcDen = 0

    for (const def of LATEX_DEFS) {
      const tuoi = Number(r[def.tuoiCol] || 0)
      const drc = Number(r[def.drcCol] || 0)
      const kho = Number(r[def.khoCol] || 0)
      if (tuoi <= 0 && kho <= 0) continue

      const mt = byMaterial.get(def.key)!
      mt.tuoiKg += tuoi
      mt.khoKg += kho
      mt.tripCount += 1
      if (tuoi > 0 && drc > 0) {
        mt.weightedDrcNum += tuoi * drc
        mt.weightedDrcDen += tuoi
      }

      if (loaiMu === "all" || loaiMu === def.key) {
        rowSelectedTuoi += tuoi
        rowSelectedKho += kho
        if (tuoi > 0 && drc > 0) {
          rowSelectedDrcNum += tuoi * drc
          rowSelectedDrcDen += tuoi
        }
      }
    }

    selectedTuoiKg += rowSelectedTuoi
    selectedKhoKg += rowSelectedKho
    selectedDrcNum += rowSelectedDrcNum
    selectedDrcDen += rowSelectedDrcDen

    let bKey = ""
    let bLabel = ""
    const dayStr = String(r.ngay || "").slice(0, 10)
    if (groupBy === "doi") {
      bKey = r.doi == null ? "none" : String(r.doi).padStart(2, "0")
      bLabel = doiLabel(r.doi)
    } else if (groupBy === "month") {
      bKey = dayStr.slice(0, 7)
      bLabel = bKey.includes("-") ? `Tháng ${bKey.slice(5, 7)}/${bKey.slice(0, 4)}` : bKey
    } else if (groupBy === "vehicle") {
      bKey = (r.so_xe || "").toUpperCase()
      bLabel = r.tai_xe ? `${r.so_xe} (${r.tai_xe})` : r.so_xe
    } else {
      bKey = dayStr
      bLabel = fmtDateShort(dayStr)
    }

    const b = bucketMap.get(bKey) || {
      key: bKey,
      label: bLabel,
      tripCount: 0,
      tuoiKg: 0,
      weightedDrcNum: 0,
      weightedDrcDen: 0,
      khoKg: 0,
    }
    b.tripCount += 1
    b.tuoiKg += rowSelectedTuoi
    b.khoKg += rowSelectedKho
    b.weightedDrcNum += rowSelectedDrcNum
    b.weightedDrcDen += rowSelectedDrcDen
    bucketMap.set(bKey, b)
  }

  const materialBreakdown = [...byMaterial.values()]
    .map((m) => ({
      key: m.key,
      label: m.label,
      tuoiKg: round2(m.tuoiKg),
      drcAvg: m.weightedDrcDen > 0 ? round2(m.weightedDrcNum / m.weightedDrcDen) : null,
      khoKg: round2(m.khoKg),
      tripCount: m.tripCount,
    }))
    .filter((m) => m.tuoiKg > 0 || m.khoKg > 0)

  const buckets = [...bucketMap.values()]
    .map((b) => ({
      key: b.key,
      label: b.label,
      tripCount: b.tripCount,
      tuoiKg: round2(b.tuoiKg),
      drcAvg: b.weightedDrcDen > 0 ? round2(b.weightedDrcNum / b.weightedDrcDen) : null,
      khoKg: round2(b.khoKg),
    }))
    .sort((a, b) =>
      groupBy === "day" || groupBy === "month"
        ? a.key.localeCompare(b.key)
        : b.khoKg - a.khoKg || a.key.localeCompare(b.key),
    )

  selectedTuoiKg = round2(selectedTuoiKg)
  selectedKhoKg = round2(selectedKhoKg)
  const selectedDrcAvg = selectedDrcDen > 0 ? round2(selectedDrcNum / selectedDrcDen) : null
  const loaiMuLabel = loaiMu === "all" ? "Tất cả 5 loại mủ" : activeDefs[0].label

  const groupLabelMap: Record<typeof groupBy, string> = {
    doi: "Đội",
    day: "Ngày",
    month: "Tháng",
    vehicle: "Số xe",
  }

  // ── Excel 2 sheet ────────────────────────────────────────────────────────
  let excelAction: AssistantExcelAction | null = null
  if (wantsExportExcel && filtered.length > 0) {
    const subtitle = [
      `Loại mủ: ${loaiMuLabel}`,
      doiFilter !== null ? `Nguồn: ${doiLabel(doiFilter)}` : "",
      soXeFilter ? `Xe: ${soXeFilter}` : "",
      buildDateRangeLabel(fromDate, toDate),
    ]
      .filter(Boolean)
      .join(" · ")

    const s1Cols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "nhom", header: groupLabelMap[groupBy], width: 24 },
      { key: "so_chuyen", header: "Số chuyến", width: 12, align: "right", numFmt: "#,##0" },
      { key: "tuoi_kg", header: "Tổng KL tươi (kg)", width: 18, align: "right", numFmt: "#,##0.00" },
      { key: "drc_tb", header: "DRC BQ (%)", width: 14, align: "right", numFmt: "#,##0.00" },
      { key: "kho_kg", header: "Tổng quy khô (kg)", width: 18, align: "right", numFmt: "#,##0.00" },
      { key: "kho_tan", header: "Quy khô (tấn)", width: 15, align: "right", numFmt: "#,##0.000" },
    ]

    const s2Cols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "ngay", header: "Ngày", width: 13, align: "center" },
      { key: "doi", header: "Đội / Nguồn", width: 14, align: "center" },
      { key: "so_xe", header: "Số xe", width: 12, align: "center" },
      { key: "chuyen", header: "Chuyến", width: 9, align: "center" },
      { key: "tai_xe", header: "Tài xế", width: 20 },
      { key: "tuoi_kg", header: `${loaiMu === "all" ? "Tổng" : activeDefs[0].shortLabel} Tươi (kg)`, width: 16, align: "right", numFmt: "#,##0.00" },
      { key: "drc", header: "DRC (%)", width: 11, align: "right", numFmt: "#,##0.00" },
      { key: "kho_kg", header: `${loaiMu === "all" ? "Tổng" : activeDefs[0].shortLabel} Khô (kg)`, width: 16, align: "right", numFmt: "#,##0.00" },
      { key: "ghi_chu", header: "Mã nguồn gốc", width: 24 },
    ]

    const s2Rows = filtered.map((r, idx) => {
      let t = 0
      let k = 0
      let dNum = 0
      let dDen = 0
      for (const def of activeDefs) {
        const tv = Number(r[def.tuoiCol] || 0)
        const dv = Number(r[def.drcCol] || 0)
        const kv = Number(r[def.khoCol] || 0)
        t += tv
        k += kv
        if (tv > 0 && dv > 0) {
          dNum += tv * dv
          dDen += tv
        }
      }
      return {
        stt: idx + 1,
        ngay: fmtDateShort(r.ngay),
        doi: doiLabel(r.doi),
        so_xe: r.so_xe,
        chuyen: r.chuyen,
        tai_xe: r.tai_xe || "",
        tuoi_kg: round2(t),
        drc: dDen > 0 ? round2(dNum / dDen) : null,
        kho_kg: round2(k),
        ghi_chu: r.ghi_chu || "",
      }
    })

    const suffix = sanitizeFileSegment([loaiMu, fromDate, toDate].filter(Boolean).join("_"), "SanLuong")
    excelAction = buildSignedExcelAction(ctx, {
      label: `Tải Excel sản lượng (${fmtKg(selectedKhoKg)} kg khô · ${filtered.length} chuyến)`,
      spec: {
        fileName: `SanLuong_${suffix}.xlsx`,
        sheets: [
          {
            name: `Tổng hợp theo ${groupLabelMap[groupBy]}`,
            title: `TỔNG HỢP SẢN LƯỢNG NGUYÊN LIỆU — ${loaiMuLabel.toUpperCase()}`,
            subtitle,
            columns: s1Cols,
            rows: buckets.map((b, idx) => ({
              stt: idx + 1,
              nhom: b.label,
              so_chuyen: b.tripCount,
              tuoi_kg: b.tuoiKg,
              drc_tb: b.drcAvg,
              kho_kg: b.khoKg,
              kho_tan: Math.round((b.khoKg / 1000) * 1000) / 1000,
            })),
            totalsRow: {
              stt: "",
              nhom: "TỔNG CỘNG",
              so_chuyen: filtered.length,
              tuoi_kg: selectedTuoiKg,
              drc_tb: selectedDrcAvg,
              kho_kg: selectedKhoKg,
              kho_tan: Math.round((selectedKhoKg / 1000) * 1000) / 1000,
            },
          },
          {
            name: "Chi tiết theo chuyến",
            title: `CHI TIẾT SẢN LƯỢNG THEO CHUYẾN XE — ${loaiMuLabel.toUpperCase()}`,
            subtitle,
            columns: s2Cols,
            rows: s2Rows,
            totalsRow: {
              stt: "",
              ngay: "",
              doi: "",
              so_xe: "",
              chuyen: "",
              tai_xe: `TỔNG CỘNG (${filtered.length} chuyến)`,
              tuoi_kg: selectedTuoiKg,
              drc: selectedDrcAvg,
              kho_kg: selectedKhoKg,
              ghi_chu: "",
            },
          },
        ],
      },
      autoDownload: true,
    })
  }

  // ── UI Cards ─────────────────────────────────────────────────────────────
  const moreHref = fromDate && fromDate === toDate ? `/dashboard/output/day/${fromDate}` : "/dashboard/output"
  const cards: AssistantCard[] =
    filtered.length > 0
      ? [
          {
            id: "raw-material-output",
            title: `Sản lượng ${loaiMuLabel} (${buildDateRangeLabel(fromDate, toDate)})`,
            kpiLabel: `Tươi: ${fmtKg(selectedTuoiKg)} kg · Khô: ${fmtKg(selectedKhoKg)} kg (${fmtTonFromKg(selectedKhoKg)} tấn)${selectedDrcAvg != null ? ` · DRC BQ: ${selectedDrcAvg}%` : ""}`,
            totalCount: buckets.length,
            items: buckets.slice(0, 15).map((b) => ({
              id: b.key,
              title: b.label,
              subtitle: `Tươi: ${fmtKg(b.tuoiKg)} kg${b.drcAvg != null ? ` · DRC ${b.drcAvg}%` : ""} · ${b.tripCount} chuyến`,
              href: groupBy === "day" ? `/dashboard/output/day/${b.key}` : moreHref,
              extraBadges: [{ label: `${fmtKg(b.khoKg)} kg khô`, tone: "valid" as StatusTone }],
            })),
            moreHref,
            moreLabel: fromDate && fromDate === toDate ? `Mở chi tiết ngày ${fmtDateShort(fromDate)}` : "Mở phân hệ Sản lượng",
          },
        ]
      : []

  return {
    toolName: "query_raw_material_output",
    modelResponse: {
      loaiMu: loaiMuLabel,
      dateRange: buildDateRangeLabel(fromDate, toDate),
      doiFilter: doiFilter !== null ? doiLabel(doiFilter) : "Tất cả",
      soXeFilter: soXeFilter || "Tất cả",
      tripCount: filtered.length,
      totalFreshKg: selectedTuoiKg,
      weightedAvgDrcPct: selectedDrcAvg,
      totalDryKg: selectedKhoKg,
      totalDryTons: Math.round((selectedKhoKg / 1000) * 1000) / 1000,
      excelExported: Boolean(excelAction),
      byMaterial: materialBreakdown,
      breakdownByGroup: buckets.slice(0, 20),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở phân hệ Sản lượng", href: moreHref }],
  }
}

// ─── Tool 2: query_raw_material_storage ──────────────────────────────────────

async function handleQueryRawMaterialStorage(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canStorageView) {
    return {
      toolName: "query_raw_material_storage",
      modelResponse: { error: "Bạn không có quyền xem Kho nguyên liệu." },
      cards: [],
      quickActions: [],
    }
  }

  const rawStatus = sanitizeStr(args.trang_thai, 40)
  const statusFilter = rawStatus ? normalizeStorageStatus(rawStatus) : ""
  const loaiNlFilter = sanitizeStr(args.loai_nl, 40)
  const keyword = sanitizeStr(args.keyword, 80)
  const onlyLatexTanks = sanitizeBool(args.only_latex_tanks)
  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)
  const wantsExportExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const [ngans, tanksRes] = await Promise.all([
    fetchAllPaginated<NganDbRow>((from, to) => {
      let q = sb
        .from("ngans")
        .select("id, ma_ngan, ten_ngan, loai_nl, nguon_goc, xu_ly, chung_nhan, ngay_bd, ngay_kt, trang_thai, tong_tuoi, tong_kho, la_ho, ghi_chu")
        .eq("factory_id", ctx.actor.factoryId)
      if (fromDate) q = q.gte("ngay_bd", fromDate)
      if (toDate) q = q.lte("ngay_bd", toDate)
      return q.order("ngay_bd", { ascending: false }).order("id").range(from, to)
    }),
    sb
      .from("latex_tanks")
      .select("id, ngan_id, ngay_danh_dong, vi_tri, ma_ho, csr_du_kien, nguon_goc, the_tich_lit, drc_ho_pct, so_muong")
      .eq("factory_id", ctx.actor.factoryId),
  ])

  const tankByNganId = new Map<string, LatexTankDbRow>()
  if (!tanksRes.error) {
    for (const t of (tanksRes.data || []) as LatexTankDbRow[]) {
      tankByNganId.set(t.ngan_id, t)
    }
  }

  const nowMs = Date.now()
  const enriched = ngans.map((n) => {
    const tank = tankByNganId.get(n.id) || null
    const isTank = Boolean(n.la_ho || tank || n.loai_nl === LINE_MU_NUOC)
    const derivedStatus = deriveStorageStatus({
      ngayBd: n.ngay_bd,
      ngayKt: n.ngay_kt,
      current: n.trang_thai,
      nowMs,
      isTank: Boolean(n.la_ho || tank),
    })
    const agingDays = getStorageAgingDays(n.ngay_bd, nowMs)
    return {
      ngan: n,
      tank,
      isTank,
      derivedStatus,
      agingDays,
      tuoiKg: round2(Number(n.tong_tuoi || 0)),
      khoKg: round2(Number(n.tong_kho || 0)),
    }
  })

  const loaiNorm = normalizeVi(loaiNlFilter)
  const filtered = enriched.filter((item) => {
    if (onlyLatexTanks && !item.isTank) return false
    if (statusFilter && normalizeVi(item.derivedStatus) !== normalizeVi(statusFilter)) return false
    if (loaiNorm && !normalizeVi(item.ngan.loai_nl || "").includes(loaiNorm)) return false
    if (keyword) {
      const s = scoreHybridKeywordMatch(keyword, {
        code: `${item.ngan.ten_ngan} ${item.ngan.ma_ngan} ${item.tank?.ma_ho || ""} ${item.tank?.vi_tri || ""}`,
        title: `${item.ngan.loai_nl} ${item.ngan.nguon_goc || ""}`,
        desc: `${item.ngan.ghi_chu || ""} ${item.tank?.csr_du_kien || ""}`,
      })
      if (s <= 0) return false
    }
    return true
  })

  const statusCounts: Record<string, number> = {}
  let totalTuoiKg = 0
  let totalKhoKg = 0
  for (const item of filtered) {
    statusCounts[item.derivedStatus] = (statusCounts[item.derivedStatus] || 0) + 1
    totalTuoiKg += item.tuoiKg
    totalKhoKg += item.khoKg
  }
  totalTuoiKg = round2(totalTuoiKg)
  totalKhoKg = round2(totalKhoKg)

  // ── Excel ────────────────────────────────────────────────────────────────
  let excelAction: AssistantExcelAction | null = null
  if (wantsExportExcel && filtered.length > 0) {
    const subtitle = [
      onlyLatexTanks ? "Hồ mủ nước" : "Danh sách ngăn / hồ nguyên liệu",
      statusFilter ? `Trạng thái: ${statusFilter}` : "",
      loaiNlFilter ? `Loại NL: ${loaiNlFilter}` : "",
      buildDateRangeLabel(fromDate, toDate),
    ]
      .filter(Boolean)
      .join(" · ")

    const suffix = sanitizeFileSegment([onlyLatexTanks ? "HoMuNuoc" : "KhoNguyenLieu", statusFilter].filter(Boolean).join("_"), "KhoNL")
    excelAction = buildSignedExcelAction(ctx, {
      label: `Tải Excel kho nguyên liệu (${filtered.length} ngăn/hồ · ${fmtTonFromKg(totalKhoKg)} tấn khô)`,
      spec: {
        fileName: `KhoNguyenLieu_${suffix}.xlsx`,
        sheets: [
          {
            name: "Tổng hợp trạng thái",
            title: "TỔNG HỢP KHO NGUYÊN LIỆU THEO TRẠNG THÁI",
            subtitle,
            columns: [
              { key: "stt", header: "STT", width: 6, align: "center" },
              { key: "trang_thai", header: "Trạng thái", width: 20 },
              { key: "so_ngan", header: "Số ngăn / hồ", width: 14, align: "right", numFmt: "#,##0" },
              { key: "tuoi_kg", header: "Tổng tươi (kg)", width: 18, align: "right", numFmt: "#,##0.00" },
              { key: "kho_kg", header: "Tổng quy khô (kg)", width: 18, align: "right", numFmt: "#,##0.00" },
              { key: "kho_tan", header: "Quy khô (tấn)", width: 15, align: "right", numFmt: "#,##0.000" },
            ],
            rows: Object.entries(statusCounts).map(([st, cnt], idx) => {
              const sub = filtered.filter((f) => f.derivedStatus === st)
              const t = round2(sub.reduce((s, f) => s + f.tuoiKg, 0))
              const k = round2(sub.reduce((s, f) => s + f.khoKg, 0))
              return {
                stt: idx + 1,
                trang_thai: st,
                so_ngan: cnt,
                tuoi_kg: t,
                kho_kg: k,
                kho_tan: Math.round((k / 1000) * 1000) / 1000,
              }
            }),
            totalsRow: {
              stt: "",
              trang_thai: "TỔNG CỘNG",
              so_ngan: filtered.length,
              tuoi_kg: totalTuoiKg,
              kho_kg: totalKhoKg,
              kho_tan: Math.round((totalKhoKg / 1000) * 1000) / 1000,
            },
          },
          {
            name: "Chi tiết ngăn và hồ",
            title: "DANH SÁCH CHI TIẾT NGĂN LƯU & HỒ MỦ NƯỚC",
            subtitle,
            columns: [
              { key: "stt", header: "STT", width: 6, align: "center" },
              { key: "ten_ngan", header: "Ngăn / Hồ", width: 14, align: "center" },
              { key: "ma_ngan", header: "Mã ngăn / Mã hồ", width: 28 },
              { key: "loai_nl", header: "Loại NL", width: 15, align: "center" },
              { key: "nguon_goc", header: "Nguồn", width: 12, align: "center" },
              { key: "ngay_bd", header: "Từ ngày", width: 13, align: "center" },
              { key: "ngay_kt", header: "Đến ngày", width: 13, align: "center" },
              { key: "ngay_luu", header: "Ngày lưu", width: 11, align: "right", numFmt: "#,##0" },
              { key: "tuoi_kg", header: "KL tươi (kg)", width: 16, align: "right", numFmt: "#,##0.00" },
              { key: "kho_kg", header: "KL khô (kg)", width: 16, align: "right", numFmt: "#,##0.00" },
              { key: "trang_thai", header: "Trạng thái", width: 16, align: "center" },
            ],
            rows: filtered.map((item, idx) => ({
              stt: idx + 1,
              ten_ngan: item.tank?.vi_tri || item.ngan.ten_ngan,
              ma_ngan: item.tank?.ma_ho || item.ngan.ma_ngan,
              loai_nl: item.ngan.loai_nl,
              nguon_goc: item.ngan.nguon_goc || item.tank?.nguon_goc || "",
              ngay_bd: item.ngan.ngay_bd ? fmtDateShort(item.ngan.ngay_bd) : "",
              ngay_kt: item.ngan.ngay_kt ? fmtDateShort(item.ngan.ngay_kt) : "",
              ngay_luu: item.agingDays,
              tuoi_kg: item.tuoiKg,
              kho_kg: item.khoKg,
              trang_thai: item.derivedStatus,
            })),
          },
        ],
      },
      autoDownload: true,
    })
  }

  // ── UI Cards ─────────────────────────────────────────────────────────────
  const cards: AssistantCard[] =
    filtered.length > 0
      ? [
          {
            id: "raw-material-storage",
            title: onlyLatexTanks ? "Tồn hồ mủ nước" : "Kho nguyên liệu (Ngăn lưu & Hồ)",
            kpiLabel: `${filtered.length} ngăn/hồ · Tươi: ${fmtTonFromKg(totalTuoiKg)} tấn · Khô: ${fmtTonFromKg(totalKhoKg)} tấn`,
            totalCount: filtered.length,
            items: filtered.slice(0, 15).map((item) => {
              const st = STORAGE_STATUS[item.derivedStatus] || { label: item.derivedStatus, tone: "draft" as StatusTone }
              return {
                id: item.ngan.id,
                code: item.tank?.vi_tri || item.ngan.ten_ngan,
                title: item.tank?.ma_ho || item.ngan.ma_ngan,
                subtitle: [
                  item.ngan.loai_nl,
                  item.tank?.csr_du_kien ? `Dự kiến ${item.tank.csr_du_kien}` : item.ngan.nguon_goc || "",
                  item.agingDays != null && !item.isTank ? `Lưu ${item.agingDays} ngày` : "",
                  item.tank?.the_tich_lit ? `${item.tank.the_tich_lit} lít` : "",
                ]
                  .filter(Boolean)
                  .join(" · "),
                date: item.ngan.ngay_bd ? fmtDateShort(item.ngan.ngay_bd) : null,
                statusLabel: st.label,
                statusTone: st.tone,
                href: `/dashboard/storage/lookup?id=${encodeURIComponent(item.ngan.id)}`,
                extraBadges: [{ label: `${fmtTonFromKg(item.khoKg)} T khô`, tone: "valid" }],
              }
            }),
            moreHref: "/dashboard/storage",
            moreLabel: "Mở Kho nguyên liệu",
          },
        ]
      : []

  return {
    toolName: "query_raw_material_storage",
    modelResponse: {
      totalCount: filtered.length,
      statusCounts,
      totalFreshKg: totalTuoiKg,
      totalDryKg: totalKhoKg,
      totalDryTons: Math.round((totalKhoKg / 1000) * 1000) / 1000,
      excelExported: Boolean(excelAction),
      items: filtered.slice(0, 20).map((item) => ({
        ten_ngan: item.tank?.vi_tri || item.ngan.ten_ngan,
        ma_ngan: item.tank?.ma_ho || item.ngan.ma_ngan,
        loai_nl: item.ngan.loai_nl,
        ngay_bd: item.ngan.ngay_bd,
        ngay_kt: item.ngan.ngay_kt,
        agingDays: item.agingDays,
        tuoiKg: item.tuoiKg,
        khoKg: item.khoKg,
        trang_thai: item.derivedStatus,
        isTank: item.isTank,
        csrDuKien: item.tank?.csr_du_kien || null,
        drcHoPct: item.tank?.drc_ho_pct ?? null,
      })),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở Kho nguyên liệu", href: "/dashboard/storage" }],
  }
}

// ─── Tool 3: query_raw_to_finished_ratio ─────────────────────────────────────

async function handleQueryRawToFinishedRatio(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canStorageView || !ctx.canProductView) {
    return {
      toolName: "query_raw_to_finished_ratio",
      modelResponse: {
        error: "Cần đồng thời quyền xem Kho nguyên liệu và Thành phẩm để đối chiếu tỷ lệ nguyên liệu / thành phẩm.",
      },
      cards: [],
      quickActions: [],
    }
  }

  const keyword = sanitizeStr(args.keyword, 80)
  const rawStatus = sanitizeStr(args.trang_thai, 40)
  const statusFilter = rawStatus ? normalizeStorageStatus(rawStatus) : ""
  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)
  const onlyOutOfRange = sanitizeBool(args.only_out_of_range)
  const wantsExportExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const ngans = await fetchAllPaginated<NganDbRow>((from, to) => {
    let q = sb
      .from("ngans")
      .select("id, ma_ngan, ten_ngan, loai_nl, nguon_goc, xu_ly, chung_nhan, ngay_bd, ngay_kt, trang_thai, tong_tuoi, tong_kho, la_ho, ghi_chu")
      .eq("factory_id", ctx.actor.factoryId)
    if (fromDate) q = q.gte("ngay_bd", fromDate)
    if (toDate) q = q.lte("ngay_bd", toDate)
    return q.order("ngay_bd", { ascending: false }).order("id").range(from, to)
  })

  const nowMs = Date.now()
  const preFilteredNgans = ngans
    .map((n) => ({
      ngan: n,
      derivedStatus: deriveStorageStatus({
        ngayBd: n.ngay_bd,
        ngayKt: n.ngay_kt,
        current: n.trang_thai,
        nowMs,
        isTank: Boolean(n.la_ho),
      }),
    }))
    .filter(({ ngan, derivedStatus }) => {
      if (statusFilter && normalizeVi(derivedStatus) !== normalizeVi(statusFilter)) return false
      if (keyword) {
        const s = scoreHybridKeywordMatch(keyword, {
          code: `${ngan.ten_ngan} ${ngan.ma_ngan}`,
          title: ngan.loai_nl,
          desc: ngan.ghi_chu || "",
        })
        if (s <= 0) return false
      }
      return true
    })

  const nganIds = preFilteredNgans.map((x) => x.ngan.id)

  type TxRow = { lot_id: string | null; ngan_id: string; so_kg: number | null; so_banh: number | null }
  type FallbackLotRow = { id: string; ngan_id: string | null; tong_kg: number | null; tong_banh: number | null }
  type PredLotDbRow = {
    id: string
    ma_lo: string
    num: number
    loai_csr: string
    loai_banh: number
    kien_weight_kg: number
    kien_a_ngan_id: string | null
    kien_b_ngan_id: string | null
    kien_c_ngan_id: string | null
    kien_d_ngan_id: string | null
    trang_thai: string
  }

  const finishedKgByNgan = new Map<string, { kg: number; banh: number; lotIds: Set<string> }>()
  const coveredLotIdsByNgan = new Map<string, Set<string>>()

  // Lưu ý: bảng `lot_transactions` không có cột `factory_id`; phạm vi nhà máy đã được bảo đảm
  // chặt qua `nganIds` (lọc theo `ngans.factory_id = ctx.actor.factoryId`).
  for (let i = 0; i < nganIds.length; i += CHUNK) {
    const chunkIds = nganIds.slice(i, i + CHUNK)
    const [txRows, lotRows] = await Promise.all([
      fetchAllPaginated<TxRow>((a, b) =>
        sb
          .from("lot_transactions")
          .select("lot_id, ngan_id, so_kg, so_banh")
          .in("ngan_id", chunkIds)
          .order("id")
          .range(a, b),
      ),
      fetchAllPaginated<FallbackLotRow>((a, b) =>
        sb
          .from("lots")
          .select("id, ngan_id, tong_kg, tong_banh")
          .eq("factory_id", ctx.actor.factoryId)
          .in("ngan_id", chunkIds)
          .order("id")
          .range(a, b),
      ),
    ])

    for (const tx of txRows) {
      const entry = finishedKgByNgan.get(tx.ngan_id) || { kg: 0, banh: 0, lotIds: new Set<string>() }
      entry.kg += Number(tx.so_kg || 0)
      entry.banh += Number(tx.so_banh || 0)
      if (tx.lot_id) {
        entry.lotIds.add(tx.lot_id)
        const cov = coveredLotIdsByNgan.get(tx.ngan_id) || new Set<string>()
        cov.add(tx.lot_id)
        coveredLotIdsByNgan.set(tx.ngan_id, cov)
      }
      finishedKgByNgan.set(tx.ngan_id, entry)
    }

    for (const l of lotRows) {
      if (!l.ngan_id) continue
      const cov = coveredLotIdsByNgan.get(l.ngan_id)
      if (cov && cov.has(l.id)) continue
      const entry = finishedKgByNgan.get(l.ngan_id) || { kg: 0, banh: 0, lotIds: new Set<string>() }
      entry.kg += Number(l.tong_kg || 0)
      entry.banh += Number(l.tong_banh || 0)
      entry.lotIds.add(l.id)
      finishedKgByNgan.set(l.ngan_id, entry)
    }
  }

  // Nạp thêm dữ liệu Dự kiến thành phẩm (`lot_prediction_lots`) cho các ngăn được lọc cụ thể
  // (hỗ trợ câu hỏi như tính tỷ lệ theo lô dự kiến đến hết lô X hoặc tìm điểm dừng ~101%).
  type PredLotForNgan = {
    ma_lo: string
    num: number
    loai_csr: string
    loai_banh: number
    kien_weight_kg: number
    bales_per_kien: number
    kiens: string[]
    predictedKg: number
    cumPredictedKg: number
    cumRatioPct: number | null
    trang_thai: string
  }
  const predLotsByNgan = new Map<string, PredLotForNgan[]>()
  if (nganIds.length > 0 && nganIds.length <= 20) {
    try {
      const nganIdSet = new Set(nganIds)
      const predRows = await fetchAllPaginated<PredLotDbRow>((a, b) =>
        sb
          .from("lot_prediction_lots")
          .select(
            "id, ma_lo, num, loai_csr, loai_banh, kien_weight_kg, kien_a_ngan_id, kien_b_ngan_id, kien_c_ngan_id, kien_d_ngan_id, trang_thai",
          )
          .eq("factory_id", ctx.actor.factoryId)
          .neq("trang_thai", "Hủy")
          .order("num", { ascending: true })
          .order("id")
          .range(a, b),
      )
      const rawDryByNgan = new Map(preFilteredNgans.map((x) => [x.ngan.id, round2(Number(x.ngan.tong_kho || 0))]))
      const tempByNgan = new Map<string, PredLotForNgan[]>()
      for (const pl of predRows) {
        const kiensByNgan = new Map<string, string[]>()
        const pairs: Array<[string, string | null]> = [
          ["A", pl.kien_a_ngan_id],
          ["B", pl.kien_b_ngan_id],
          ["C", pl.kien_c_ngan_id],
          ["D", pl.kien_d_ngan_id],
        ]
        for (const [label, nid] of pairs) {
          if (nid && nganIdSet.has(nid)) {
            const arr = kiensByNgan.get(nid) || []
            arr.push(label)
            kiensByNgan.set(nid, arr)
          }
        }
        for (const [nid, kiens] of kiensByNgan) {
          const kienW = Number(pl.kien_weight_kg || 0)
          const loaiB = Number(pl.loai_banh || 33.33)
          const balesPerKien = loaiB > 0 ? Math.round(kienW / effectiveBaleKg(loaiB)) : 0
          const predictedKg = round2(kienW * kiens.length)
          const list = tempByNgan.get(nid) || []
          list.push({
            ma_lo: pl.ma_lo,
            num: pl.num,
            loai_csr: pl.loai_csr,
            loai_banh: loaiB,
            kien_weight_kg: kienW,
            bales_per_kien: balesPerKien,
            kiens,
            predictedKg,
            cumPredictedKg: 0,
            cumRatioPct: null,
            trang_thai: pl.trang_thai,
          })
          tempByNgan.set(nid, list)
        }
      }
      for (const [nid, list] of tempByNgan) {
        list.sort((a, b) => a.num - b.num || a.ma_lo.localeCompare(b.ma_lo))
        const rawDry = rawDryByNgan.get(nid) || 0
        let runningKg = 0
        for (const item of list) {
          runningKg = round2(runningKg + item.predictedKg)
          item.cumPredictedKg = runningKg
          item.cumRatioPct = rawDry > 0 ? round2((runningKg / rawDry) * 100) : null
        }
        predLotsByNgan.set(nid, list)
      }
    } catch {
      // Bảng lot_prediction_lots có thể chưa tồn tại ở môi trường cũ → bỏ qua an toàn
    }
  }

  type RatioRow = {
    id: string
    tenNgan: string
    maNgan: string
    loaiNl: string
    ngayBd: string | null
    trangThai: string
    rawDryKg: number
    finishedKg: number
    lotCount: number
    ratioPct: number | null
    evaluation: "Đạt chuẩn (100–110%)" | "Chưa đủ (<100%)" | "Vượt ngưỡng (>110%)" | "Chưa có NL khô"
    tone: StatusTone
  }

  const ratioRows: RatioRow[] = []
  for (const { ngan, derivedStatus } of preFilteredNgans) {
    const fin = finishedKgByNgan.get(ngan.id)
    const rawDryKg = round2(Number(ngan.tong_kho || 0))
    const finishedKg = round2(fin?.kg || 0)
    // Nếu không chỉ định keyword/trạng thái cụ thể, chỉ đưa vào các ngăn đã phát sinh SX hoặc đang/đã SX
    if (!keyword && !statusFilter && finishedKg <= 0 && derivedStatus !== "Đang sản xuất" && derivedStatus !== "Đã sản xuất") {
      continue
    }
    const ratioPct = rawDryKg > 0 ? round2((finishedKg / rawDryKg) * 100) : null
    let evaluation: RatioRow["evaluation"] = "Chưa có NL khô"
    let tone: StatusTone = "draft"
    if (ratioPct !== null) {
      if (ratioPct >= 100 && ratioPct <= 110) {
        evaluation = "Đạt chuẩn (100–110%)"
        tone = "valid"
      } else if (ratioPct < 100) {
        evaluation = "Chưa đủ (<100%)"
        tone = "warn"
      } else {
        evaluation = "Vượt ngưỡng (>110%)"
        tone = "danger"
      }
    }
    if (onlyOutOfRange && (ratioPct === null || (ratioPct >= 100 && ratioPct <= 110))) continue

    ratioRows.push({
      id: ngan.id,
      tenNgan: ngan.ten_ngan,
      maNgan: ngan.ma_ngan,
      loaiNl: ngan.loai_nl,
      ngayBd: ngan.ngay_bd,
      trangThai: derivedStatus,
      rawDryKg,
      finishedKg,
      lotCount: fin?.lotIds.size || 0,
      ratioPct,
      evaluation,
      tone,
    })
  }

  const totalRawDryKg = round2(ratioRows.reduce((s, r) => s + r.rawDryKg, 0))
  const totalFinishedKg = round2(ratioRows.reduce((s, r) => s + r.finishedKg, 0))
  const overallRatioPct = totalRawDryKg > 0 ? round2((totalFinishedKg / totalRawDryKg) * 100) : null
  const inRangeCount = ratioRows.filter((r) => r.ratioPct !== null && r.ratioPct >= 100 && r.ratioPct <= 110).length

  let excelAction: AssistantExcelAction | null = null
  if (wantsExportExcel && ratioRows.length > 0) {
    const suffix = sanitizeFileSegment([keyword || "TyLe_NL_TP", fromDate, toDate].filter(Boolean).join("_"), "TyLe")
    excelAction = buildSignedExcelAction(ctx, {
      label: `Tải Excel đối chiếu tỷ lệ NL/TP (${ratioRows.length} ngăn)`,
      spec: {
        fileName: `DoiChieu_NL_TP_${suffix}.xlsx`,
        sheets: [
          {
            name: "Đối chiếu tỷ lệ",
            title: "ĐỐI CHIẾU TỶ LỆ THÀNH PHẨM / NGUYÊN LIỆU KHÔ THEO NGĂN",
            subtitle: [buildDateRangeLabel(fromDate, toDate), "Ngưỡng đạt chuẩn: 100% – 110%"].join(" · "),
            columns: [
              { key: "stt", header: "STT", width: 6, align: "center" },
              { key: "ten_ngan", header: "Ngăn", width: 12, align: "center" },
              { key: "ma_ngan", header: "Mã ngăn", width: 28 },
              { key: "loai_nl", header: "Loại NL", width: 15, align: "center" },
              { key: "trang_thai", header: "Trạng thái", width: 15, align: "center" },
              { key: "nl_kho", header: "NL quy khô (kg)", width: 17, align: "right", numFmt: "#,##0.00" },
              { key: "tp_kg", header: "Thành phẩm (kg)", width: 17, align: "right", numFmt: "#,##0.00" },
              { key: "so_lo", header: "Số lô TP", width: 11, align: "right", numFmt: "#,##0" },
              { key: "ty_le", header: "Tỷ lệ (%)", width: 13, align: "right", numFmt: "#,##0.00" },
              { key: "danh_gia", header: "Đánh giá", width: 22, align: "center" },
            ],
            rows: ratioRows.map((r, idx) => ({
              stt: idx + 1,
              ten_ngan: r.tenNgan,
              ma_ngan: r.maNgan,
              loai_nl: r.loaiNl,
              trang_thai: r.trangThai,
              nl_kho: r.rawDryKg,
              tp_kg: r.finishedKg,
              so_lo: r.lotCount,
              ty_le: r.ratioPct,
              danh_gia: r.evaluation,
            })),
            totalsRow: {
              stt: "",
              ten_ngan: "",
              ma_ngan: `TỔNG CỘNG (${ratioRows.length} ngăn)`,
              loai_nl: "",
              trang_thai: "",
              nl_kho: totalRawDryKg,
              tp_kg: totalFinishedKg,
              so_lo: ratioRows.reduce((s, r) => s + r.lotCount, 0),
              ty_le: overallRatioPct,
              danh_gia: `${inRangeCount}/${ratioRows.length} đạt 100–110%`,
            },
          },
        ],
      },
      autoDownload: true,
    })
  }

  const cards: AssistantCard[] =
    ratioRows.length > 0
      ? [
          {
            id: "raw-to-finished-ratio",
            title: "Đối chiếu tỷ lệ Thành phẩm / Nguyên liệu khô",
            kpiLabel: `${ratioRows.length} ngăn · Đạt 100–110%: ${inRangeCount}${overallRatioPct !== null ? ` · Tỷ lệ chung: ${overallRatioPct}%` : ""}`,
            totalCount: ratioRows.length,
            items: ratioRows.slice(0, 15).map((r) => ({
              id: r.id,
              code: r.tenNgan,
              title: r.maNgan,
              subtitle: `NL khô: ${fmtKg(r.rawDryKg)} kg → TP: ${fmtKg(r.finishedKg)} kg (${r.lotCount} lô)`,
              statusLabel: r.ratioPct !== null ? `${r.ratioPct}%` : "Chưa có NL",
              statusTone: r.tone,
              href: `/dashboard/storage/lookup?id=${encodeURIComponent(r.id)}`,
              extraBadges: [{ label: r.trangThai, tone: "info" }],
            })),
            moreHref: "/dashboard/storage",
            moreLabel: "Mở Kho nguyên liệu",
          },
        ]
      : []

  return {
    toolName: "query_raw_to_finished_ratio",
    modelResponse: {
      totalCount: ratioRows.length,
      inRangeCount,
      totalRawDryKg,
      totalFinishedKg,
      overallRatioPct,
      excelExported: Boolean(excelAction),
      items: ratioRows.slice(0, 20).map((r) => {
        const predLots = predLotsByNgan.get(r.id) || []
        const totalPredKg = predLots.length > 0 ? predLots[predLots.length - 1].cumPredictedKg : 0
        const predRatioPct = r.rawDryKg > 0 && predLots.length > 0 ? round2((totalPredKg / r.rawDryKg) * 100) : null
        return {
          tenNgan: r.tenNgan,
          maNgan: r.maNgan,
          trangThai: r.trangThai,
          rawDryKg: r.rawDryKg,
          finishedKg: r.finishedKg,
          lotCount: r.lotCount,
          ratioPct: r.ratioPct,
          evaluation: r.evaluation,
          ...(predLots.length > 0
            ? {
                predictedLotCount: predLots.length,
                predictedTotalKg: totalPredKg,
                predictedRatioPct: predRatioPct,
                predictedLots: predLots.slice(0, 60),
              }
            : {}),
        }
      }),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở Kho nguyên liệu", href: "/dashboard/storage" }],
  }
}

// ─── Dispatcher ──────────────────────────────────────────────────────────────

export async function executeRawMaterialTool(
  ctx: AssistantActorContext,
  toolName: string,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  switch (toolName) {
    case "query_raw_material_output":
      return handleQueryRawMaterialOutput(ctx, args)
    case "query_raw_material_storage":
      return handleQueryRawMaterialStorage(ctx, args)
    case "query_raw_to_finished_ratio":
      return handleQueryRawToFinishedRatio(ctx, args)
    default:
      return {
        toolName,
        modelResponse: { error: `Công cụ nguyên liệu không tồn tại: ${toolName}` },
        cards: [],
        quickActions: [],
      }
  }
}
