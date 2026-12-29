// Domain Tools: Giai đoạn 7 — Chất lượng chuyên sâu (quality), Kiểm soát quá trình (process) & Định mức KTKT (norms).
// Tuân thủ Rule 33 & Rule 34: Zero Hallucination, Zero Raw SQL, Strict Permission Parity, Read-Only mặc định.
// - Chất lượng: đọc qc_results, tổng hợp tỷ lệ Đạt/Không đạt %, giá trị TB 8 chỉ tiêu cơ lý hóa và chỉ tiêu rớt nhiều nhất.
// - Kiểm soát quá trình: đọc process_params (thông số chuẩn/công suất) + quick_measurements + quick_measurement_rows, đối chiếu ngưỡng chuẩn.
// - Định mức KTKT: tái sử dụng engine thuần computeReconciliation (src/lib/norms/compute.ts) + loadAdjustmentDocumentIds + legacyExportsNotInReal (không cộng trùng).

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { addDaysISO } from "@/lib/date-utils"
import { loadAdjustmentDocumentIds } from "@/lib/inventory-adjustment"
import { legacyExportsNotInReal, loadLegacyMovements } from "@/lib/inventory-legacy"
import { loadDispatchEntriesWithResolvedRows, toISODate } from "@/lib/dispatch-entry-rows"
import { makeNguonResolver, type LotSuffixRow } from "@/lib/lot-source"
import { banhToKg, dayChuyenForCsr } from "@/lib/product-lot-config"
import { loadGradeConfigWith } from "@/lib/product-grade"
import {
  computeReconciliation,
  type ExportMovement,
  type KmDriver,
  type NlDriver,
  type ReconcileInput,
  type ThayBocDriver,
  type TpDriver,
} from "@/lib/norms/compute"
import type { NormDataset } from "@/lib/norms/resolve"
import {
  NL_MATERIALS,
  NORM_BASIS_SHORT,
  NORM_GROUP_LABEL,
  NORM_UNIT_LABEL,
  nguonCodeFromLabel,
  type NormItem,
  type NormMeter,
  type NormMeterReading,
  type NormRow,
  type NormValue,
  type NormVersion,
  type NormVersionItem,
} from "@/lib/norms/types"
import { QUALITY_STATUS, type StatusTone } from "@/app/dashboard/_components/doc-ui/status-registry"
import type {
  AssistantCard,
  AssistantCardItem,
  AssistantExcelAction,
} from "@/lib/ai/doc-assistant-types"
import type { ExcelColumnSpec } from "@/lib/ai/excel-export"
import {
  buildSignedExcelAction,
  fmtDateShort,
  getTodayVN,
  normalizeVi,
  sanitizeBool,
  sanitizeDate,
  sanitizeFileSegment,
  sanitizeStr,
  type AssistantActorContext,
  type ToolExecutionOutput,
} from "./shared"

const CHUNK = 200

export const QUALITY_PROCESS_NORMS_TOOL_NAMES = new Set<string>([
  "query_quality_analytics",
  "query_quality_lot_metrics",
  "query_process_measurements",
  "query_tech_norms_comparison",
])

// ─── Function Declarations ───────────────────────────────────────────────────

export function getQualityProcessNormsFunctionDeclarations(
  ctx: AssistantActorContext,
): Array<Record<string, unknown>> {
  const decls: Array<Record<string, unknown>> = []

  if (ctx.canQualityView) {
    decls.push({
      name: "query_quality_analytics",
      description:
        "Phân tích thống kê chất lượng kiểm nghiệm (qc_results): tỷ lệ Đạt / Không đạt (%), số lô kiểm nghiệm, giá trị trung bình 8 chỉ tiêu cơ lý hóa (Tạp chất, Tro, Bay hơi, Nitơ, Po, PRI, Mooney, Màu sắc) và liệt kê các chỉ tiêu bị rớt nhiều nhất. Phù hợp câu hỏi như: 'Tháng 11/2026 tỷ lệ kiểm nghiệm đạt CSR10 là bao nhiêu phần trăm, chỉ tiêu nào hay bị rớt nhất?'.",
      parameters: {
        type: "OBJECT",
        properties: {
          from_date: { type: "STRING", description: "Ngày kiểm nghiệm bắt đầu YYYY-MM-DD." },
          to_date: { type: "STRING", description: "Ngày kiểm nghiệm kết thúc YYYY-MM-DD." },
          chung_loai: {
            type: "STRING",
            description: "Chủng loại / loại CSR (vd: CSR10, CSR20, CSRL, CSR3L, CV50, CV60, 10, 20).",
          },
          tieu_chuan: {
            type: "STRING",
            enum: ["TCCS 112:2022", "TCVN 3769:2016"],
            description: "Tiêu chuẩn áp dụng.",
          },
          trang_thai: {
            type: "STRING",
            enum: ["dat", "khong_dat"],
            description: "Lọc riêng lô đạt hoặc lô không đạt (rớt hạng).",
          },
          group_by: {
            type: "STRING",
            enum: ["month", "chung_loai", "day"],
            description: "Nhóm thống kê theo tháng (month), chủng loại (chung_loai) hoặc ngày (day). Mặc định: chung_loai.",
          },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu người dùng muốn xuất file Excel (.xlsx).",
          },
        },
      },
    })

    decls.push({
      name: "query_quality_lot_metrics",
      description:
        "Tra cứu chi tiết từng chỉ tiêu kiểm nghiệm cơ lý hóa (Tạp chất, Tro, Bay hơi, Nitơ, Po, PRI, Mooney, Màu sắc, đạt hạng, số mẫu, lần kiểm nghiệm lại) của 1 mã lô cụ thể, 1 số PKN hoặc toàn bộ 1 ngày kiểm nghiệm.",
      parameters: {
        type: "OBJECT",
        properties: {
          ma_lo: { type: "STRING", description: "Mã lô thành phẩm cần tra cứu (vd: 347CS/26)." },
          pkn: { type: "STRING", description: "Số phiếu kiểm nghiệm (vd: 12 hoặc PKN-.../12)." },
          ngay_kn: { type: "STRING", description: "Ngày kiểm nghiệm YYYY-MM-DD." },
        },
      },
    })
  }

  if (ctx.canProcessView) {
    decls.push({
      name: "query_process_measurements",
      description:
        "Tra cứu thông số kiểm soát quá trình đang áp dụng (process_params: nhiệt độ sấy đầu 1/đầu 2, thời gian sấy, công suất tấn/giờ) và nhật ký đo nhanh chỉ tiêu (quick_measurements, quick_measurement_rows: Po, Mooney, Màu sắc theo ca, thùng, lô, ngăn). Tự đối chiếu ngưỡng chuẩn để lọc điểm vượt ngưỡng.",
      parameters: {
        type: "OBJECT",
        properties: {
          from_date: { type: "STRING", description: "Ngày bắt đầu YYYY-MM-DD." },
          to_date: { type: "STRING", description: "Ngày kết thúc YYYY-MM-DD." },
          day_chuyen: {
            type: "STRING",
            enum: ["Mủ tạp", "Mủ nước"],
            description: "Dây chuyền: 'Mủ tạp' hoặc 'Mủ nước'.",
          },
          ca: { type: "STRING", description: "Ca sản xuất (vd: Ca 1, Ca 2, Ca 3)." },
          keyword: {
            type: "STRING",
            description: "Từ khóa tìm theo mã phiếu, loại CSR, lô, thùng, người đo hoặc ghi chú.",
          },
          only_out_of_spec: {
            type: "BOOLEAN",
            description: "True để chỉ lọc các điểm đo vượt ngưỡng chuẩn.",
          },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu người dùng muốn xuất file Excel (.xlsx).",
          },
        },
      },
    })
  }

  if (ctx.canNormsView) {
    decls.push({
      name: "query_tech_norms_comparison",
      description:
        "Đối soát Định mức KTKT (tech_norm_versions, tech_norm_items, tech_norm_rows, tech_norm_matrix_values) với tiêu hao thực tế (xuất kho thật + lịch sử không cộng trùng, chỉ số đồng hồ điện/nước, kiểm kê tồn xưởng) trên sản lượng thành phẩm/nguyên liệu/km vận chuyển để tính định mức cho phép, tiêu hao thực tế, chênh lệch và % vượt/tiết kiệm. Phù hợp câu hỏi như: 'So sánh định mức và tiêu hao thực tế Acid Formic quý 4/2026 và xuất Excel'.",
      parameters: {
        type: "OBJECT",
        properties: {
          from_date: { type: "STRING", description: "Ngày bắt đầu kỳ đối soát YYYY-MM-DD." },
          to_date: { type: "STRING", description: "Ngày kết thúc kỳ đối soát YYYY-MM-DD." },
          item_keyword: {
            type: "STRING",
            description: "Tên hoặc mã chỉ tiêu định mức (vd: Acid Formic, dầu DO, điện, nước, bọc 0.04, NH3, dầu xe xúc).",
          },
          day_chuyen: {
            type: "STRING",
            enum: ["Mủ tạp", "Mủ nước"],
            description: "Lọc theo dây chuyền Mủ tạp hoặc Mủ nước.",
          },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu người dùng muốn xuất file Excel (.xlsx).",
          },
        },
      },
    })
  }

  return decls
}

// ─── Shared helpers ──────────────────────────────────────────────────────────

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000
}

function normalizeCsrCode(raw: string): string {
  return (raw || "").trim().toUpperCase().replace(/\s+/g, "").replace(/^(CSR|SVR)/, "")
}

type QcGradeEntry = { dat?: boolean; tb?: number; detail?: string }

type QcResultDbRow = {
  id: string
  lot_id: string | null
  ma_lo: string
  pkn: number | null
  lo_kn: number | null
  ngay_kn: string
  ngay_sx: string | null
  loai_csr: string | null
  chung_loai: string | null
  tieu_chuan: string | null
  samples: Record<string, (string | number)[]> | null
  grade: Record<string, QcGradeEntry> | null
  dat_hang: string | null
  trang_thai: string | null
  parent_id: string | null
  lan: number | null
  loai_kn: string | null
}

const QC_METRIC_DEFS = [
  { key: "tap_chat", altKey: "", label: "Tạp chất", unit: "%", digits: 3 },
  { key: "tro", altKey: "", label: "Tro", unit: "%", digits: 3 },
  { key: "bay_hoi", altKey: "", label: "Bay hơi", unit: "%", digits: 3 },
  { key: "nito", altKey: "", label: "Nitơ", unit: "%", digits: 3 },
  { key: "po", altKey: "", label: "Po", unit: "", digits: 1 },
  { key: "pri", altKey: "", label: "PRI", unit: "", digits: 1 },
  { key: "mooney", altKey: "", label: "Mooney", unit: "", digits: 1 },
  { key: "mau_sac", altKey: "mau", label: "Màu sắc", unit: "", digits: 1 },
] as const

function isQcPassed(r: Pick<QcResultDbRow, "trang_thai" | "dat_hang">): boolean {
  if (r.trang_thai === "khong_dat") return false
  if (r.dat_hang && r.dat_hang.toUpperCase().endsWith("RH")) return false
  return true
}

function readMetricFromRow(
  r: QcResultDbRow,
  key: string,
  altKey: string,
): { tb: number | null; dat: boolean | null; sampleCount: number; detail: string | null } {
  const gradeObj = r.grade || {}
  const g = gradeObj[key] || (altKey ? gradeObj[altKey] : undefined)
  const samplesObj = r.samples || {}
  const rawSamples = samplesObj[key] || (altKey ? samplesObj[altKey] : undefined) || []
  const nums = rawSamples.map(Number).filter((v) => Number.isFinite(v) && v > 0)
  const tbFromSamples = nums.length > 0 ? nums.reduce((s, v) => s + v, 0) / nums.length : null
  const tb = g && typeof g.tb === "number" && Number.isFinite(g.tb) ? g.tb : tbFromSamples
  const dat = g && typeof g.dat === "boolean" ? g.dat : null
  return { tb, dat, sampleCount: nums.length, detail: g?.detail || null }
}

// ─── Tool 1: query_quality_analytics ─────────────────────────────────────────

const VALID_QC_GROUP = new Set(["month", "chung_loai", "day"])

async function handleQueryQualityAnalytics(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canQualityView) {
    return {
      toolName: "query_quality_analytics",
      modelResponse: { error: "Bạn không có quyền xem phân hệ Chất lượng (quality.view)." },
      cards: [],
      quickActions: [],
    }
  }

  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)
  const chungLoaiFilter = sanitizeStr(args.chung_loai, 30)
  const tieuChuanFilter = sanitizeStr(args.tieu_chuan, 30)
  const trangThaiFilter = sanitizeStr(args.trang_thai, 20)
  const rawGroup = sanitizeStr(args.group_by, 20)
  const groupBy = VALID_QC_GROUP.has(rawGroup) ? rawGroup : "chung_loai"
  const wantsExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const fid = ctx.actor.factoryId

  const rawRows = await fetchAllPaginated<QcResultDbRow>(() => {
    let q = sb
      .from("qc_results")
      .select(
        "id, lot_id, ma_lo, pkn, lo_kn, ngay_kn, ngay_sx, loai_csr, chung_loai, tieu_chuan, samples, grade, dat_hang, trang_thai, parent_id, lan, loai_kn",
      )
      .eq("factory_id", fid)
      .order("ngay_kn", { ascending: false })
      .order("id", { ascending: true })
    if (fromDate) q = q.gte("ngay_kn", fromDate)
    if (toDate) q = q.lte("ngay_kn", toDate)
    return q
  })

  const csrTarget = normalizeCsrCode(chungLoaiFilter)
  const tcNorm = normalizeVi(tieuChuanFilter)

  const rows = rawRows.filter((r) => {
    if (csrTarget) {
      const rCsr = normalizeCsrCode(r.loai_csr || r.chung_loai || "")
      if (rCsr !== csrTarget) return false
    }
    if (tcNorm) {
      const rTc = normalizeVi(r.tieu_chuan || "")
      if (!rTc.includes(tcNorm)) return false
    }
    if (trangThaiFilter === "dat" && !isQcPassed(r)) return false
    if (trangThaiFilter === "khong_dat" && isQcPassed(r)) return false
    return true
  })

  const totalLots = rows.length
  const passedLots = rows.filter(isQcPassed).length
  const failedLots = totalLots - passedLots
  const passRatePct = totalLots > 0 ? round2((passedLots / totalLots) * 100) : 0
  const retestCount = rows.filter((r) => Boolean(r.parent_id)).length

  // Thống kê 8 chỉ tiêu cơ lý hóa & số lần rớt
  const metricStats = QC_METRIC_DEFS.map((m) => {
    let sum = 0
    let count = 0
    let failCount = 0
    let evalCount = 0
    for (const r of rows) {
      const val = readMetricFromRow(r, m.key, m.altKey)
      if (val.tb !== null) {
        sum += val.tb
        count += 1
      }
      if (val.dat !== null) {
        evalCount += 1
        if (!val.dat) failCount += 1
      }
    }
    return {
      key: m.key,
      label: m.label,
      unit: m.unit,
      avg: count > 0 ? Number((sum / count).toFixed(m.digits)) : null,
      measured_lots: count,
      fail_count: failCount,
      fail_rate_pct: evalCount > 0 ? round2((failCount / evalCount) * 100) : 0,
    }
  })

  const topFailedCriteria = metricStats
    .filter((m) => m.fail_count > 0)
    .sort((a, b) => b.fail_count - a.fail_count)

  // Nhóm thống kê theo groupBy
  type GroupBucket = {
    key: string
    label: string
    total: number
    passed: number
    failed: number
    sums: Record<string, { sum: number; count: number }>
  }
  const bucketMap = new Map<string, GroupBucket>()
  for (const r of rows) {
    const key =
      groupBy === "month"
        ? (r.ngay_kn || "").slice(0, 7) || "Khác"
        : groupBy === "day"
          ? (r.ngay_kn || "").slice(0, 10) || "Khác"
          : (r.loai_csr || r.chung_loai || "Khác").trim()
    const label =
      groupBy === "month" && /^\d{4}-\d{2}$/.test(key)
        ? `Tháng ${key.slice(5)}/${key.slice(0, 4)}`
        : groupBy === "day"
          ? fmtDateShort(key)
          : key

    const b = bucketMap.get(key) || { key, label, total: 0, passed: 0, failed: 0, sums: {} }
    b.total += 1
    if (isQcPassed(r)) b.passed += 1
    else b.failed += 1

    for (const m of QC_METRIC_DEFS) {
      const val = readMetricFromRow(r, m.key, m.altKey)
      if (val.tb !== null) {
        const cur = b.sums[m.key] || { sum: 0, count: 0 }
        cur.sum += val.tb
        cur.count += 1
        b.sums[m.key] = cur
      }
    }
    bucketMap.set(key, b)
  }

  const groupedSummary = Array.from(bucketMap.values())
    .sort((a, b) => (groupBy === "chung_loai" ? b.total - a.total : b.key.localeCompare(a.key)))
    .map((b) => ({
      group: b.label,
      total_lots: b.total,
      passed_lots: b.passed,
      failed_lots: b.failed,
      pass_rate_pct: b.total > 0 ? round2((b.passed / b.total) * 100) : 0,
      avg_tap_chat: b.sums.tap_chat ? round3(b.sums.tap_chat.sum / b.sums.tap_chat.count) : null,
      avg_tro: b.sums.tro ? round3(b.sums.tro.sum / b.sums.tro.count) : null,
      avg_bay_hoi: b.sums.bay_hoi ? round3(b.sums.bay_hoi.sum / b.sums.bay_hoi.count) : null,
      avg_po: b.sums.po ? round2(b.sums.po.sum / b.sums.po.count) : null,
      avg_pri: b.sums.pri ? round2(b.sums.pri.sum / b.sums.pri.count) : null,
      avg_mooney: b.sums.mooney ? round2(b.sums.mooney.sum / b.sums.mooney.count) : null,
    }))

  const failedSample = rows.filter((r) => !isQcPassed(r)).slice(0, 20)

  // Cards
  const cards: AssistantCard[] = []
  if (groupedSummary.length > 0) {
    const items: AssistantCardItem[] = groupedSummary.slice(0, 12).map((g, idx) => ({
      id: `qc-grp-${idx}`,
      code: g.group,
      title: `Đạt ${g.passed_lots}/${g.total_lots} lô (${g.pass_rate_pct}%)`,
      subtitle: [
        g.avg_tap_chat !== null ? `TC: ${g.avg_tap_chat}%` : "",
        g.avg_tro !== null ? `Tro: ${g.avg_tro}%` : "",
        g.avg_po !== null ? `Po: ${g.avg_po}` : "",
        g.avg_pri !== null ? `PRI: ${g.avg_pri}` : "",
        g.avg_mooney !== null ? `Mo: ${g.avg_mooney}` : "",
      ]
        .filter(Boolean)
        .join(" · "),
      statusLabel: g.failed_lots === 0 ? "100% Đạt" : `${g.failed_lots} lô KĐ`,
      statusTone: g.failed_lots === 0 ? "valid" : g.pass_rate_pct >= 90 ? "warn" : "danger",
      href: "/dashboard/quality-analytics",
    }))
    cards.push({
      id: "quality-analytics-summary",
      title: "Thống kê chất lượng kiểm nghiệm",
      kpiLabel: `Đạt ${passedLots}/${totalLots} lô (${passRatePct}%)`,
      totalCount: groupedSummary.length,
      items,
      moreHref: "/dashboard/quality-analytics",
      moreLabel: "Mở phân tích chất lượng",
    })
  }

  if (failedSample.length > 0) {
    const fItems: AssistantCardItem[] = failedSample.slice(0, 10).map((r) => {
      const failedKeys = QC_METRIC_DEFS.filter((m) => readMetricFromRow(r, m.key, m.altKey).dat === false).map((m) => m.label)
      return {
        id: r.id,
        code: r.ma_lo,
        title: `${r.loai_csr || r.chung_loai || "CSR"} — ${r.dat_hang || "Không đạt"}`,
        subtitle: failedKeys.length > 0 ? `Chỉ tiêu rớt: ${failedKeys.join(", ")}` : `Tiêu chuẩn: ${r.tieu_chuan || "—"}`,
        date: fmtDateShort(r.ngay_kn),
        statusLabel: QUALITY_STATUS.khong_dat.label,
        statusTone: QUALITY_STATUS.khong_dat.tone,
        href: `/dashboard/quality/${(r.ngay_kn || "").slice(0, 10)}`,
      }
    })
    cards.push({
      id: "quality-failed-lots",
      title: "Các lô kiểm nghiệm không đạt / rớt hạng",
      kpiLabel: `${failedLots} lô`,
      totalCount: failedLots,
      items: fItems,
      moreHref: "/dashboard/quality",
      moreLabel: "Mở danh sách KQKN",
    })
  }

  // Excel 2 sheet
  let excelAction: AssistantExcelAction | null = null
  if (wantsExcel && rows.length > 0) {
    const summaryCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "group", header: groupBy === "month" ? "Tháng" : groupBy === "day" ? "Ngày KN" : "Chủng loại", width: 16 },
      { key: "total_lots", header: "Tổng lô KN", width: 12, align: "right", numFmt: "#,##0" },
      { key: "passed_lots", header: "Lô đạt", width: 11, align: "right", numFmt: "#,##0" },
      { key: "failed_lots", header: "Lô không đạt", width: 13, align: "right", numFmt: "#,##0" },
      { key: "pass_rate_pct", header: "Tỷ lệ đạt (%)", width: 13, align: "right", numFmt: "0.00" },
      { key: "avg_tap_chat", header: "TB Tạp chất", width: 12, align: "right", numFmt: "0.000" },
      { key: "avg_tro", header: "TB Tro", width: 11, align: "right", numFmt: "0.000" },
      { key: "avg_bay_hoi", header: "TB Bay hơi", width: 12, align: "right", numFmt: "0.000" },
      { key: "avg_po", header: "TB Po", width: 10, align: "right", numFmt: "0.0" },
      { key: "avg_pri", header: "TB PRI", width: 10, align: "right", numFmt: "0.0" },
      { key: "avg_mooney", header: "TB Mooney", width: 11, align: "right", numFmt: "0.0" },
    ]
    const detailCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "ngay_kn", header: "Ngày KN", width: 12, align: "center" },
      { key: "ngay_sx", header: "Ngày SX", width: 12, align: "center" },
      { key: "ma_lo", header: "Mã lô", width: 15, align: "center" },
      { key: "loai_csr", header: "Chủng loại", width: 12, align: "center" },
      { key: "tieu_chuan", header: "Tiêu chuẩn", width: 15, align: "center" },
      { key: "tap_chat", header: "Tạp chất", width: 10, align: "right", numFmt: "0.000" },
      { key: "tro", header: "Tro", width: 10, align: "right", numFmt: "0.000" },
      { key: "bay_hoi", header: "Bay hơi", width: 10, align: "right", numFmt: "0.000" },
      { key: "nito", header: "Nitơ", width: 10, align: "right", numFmt: "0.000" },
      { key: "po", header: "Po", width: 9, align: "right", numFmt: "0.0" },
      { key: "pri", header: "PRI", width: 9, align: "right", numFmt: "0.0" },
      { key: "mooney", header: "Mooney", width: 10, align: "right", numFmt: "0.0" },
      { key: "mau_sac", header: "Màu sắc", width: 10, align: "right", numFmt: "0.0" },
      { key: "dat_hang", header: "Đạt hạng", width: 13, align: "center" },
      { key: "ket_qua", header: "Kết quả", width: 12, align: "center" },
      { key: "chi_tieu_rot", header: "Chỉ tiêu rớt", width: 22 },
    ]
    const detailRows = rows.map((r, i) => {
      const mVals = Object.fromEntries(QC_METRIC_DEFS.map((m) => [m.key, readMetricFromRow(r, m.key, m.altKey)]))
      const failedKeys = QC_METRIC_DEFS.filter((m) => mVals[m.key].dat === false).map((m) => m.label)
      return {
        stt: i + 1,
        ngay_kn: fmtDateShort(r.ngay_kn),
        ngay_sx: r.ngay_sx ? fmtDateShort(r.ngay_sx) : "",
        ma_lo: r.ma_lo,
        loai_csr: r.loai_csr || r.chung_loai || "",
        tieu_chuan: r.tieu_chuan || "",
        tap_chat: mVals.tap_chat.tb,
        tro: mVals.tro.tb,
        bay_hoi: mVals.bay_hoi.tb,
        nito: mVals.nito.tb,
        po: mVals.po.tb,
        pri: mVals.pri.tb,
        mooney: mVals.mooney.tb,
        mau_sac: mVals.mau_sac.tb,
        dat_hang: r.dat_hang || "",
        ket_qua: isQcPassed(r) ? "Đạt" : "Không đạt",
        chi_tieu_rot: failedKeys.join(", "),
      }
    })

    const fileSuffix = sanitizeFileSegment([fromDate, toDate, chungLoaiFilter].filter(Boolean).join("_") || "Tat_ca")
    excelAction = buildSignedExcelAction(ctx, {
      label: `Xuất Excel phân tích chất lượng (${totalLots} lô)`,
      spec: {
        fileName: `Chat_luong_kiem_nghiem_${fileSuffix}.xlsx`,
        sheets: [
          {
            name: "Tong hop chat luong",
            title: "TỔNG HỢP CHẤT LƯỢNG KIỂM NGHIỆM",
            subtitle: `Đạt ${passedLots}/${totalLots} lô (${passRatePct}%)`,
            columns: summaryCols,
            rows: groupedSummary.map((g, i) => ({ stt: i + 1, ...g })),
            totalsRow: {
              stt: "",
              group: "TỔNG CỘNG",
              total_lots: totalLots,
              passed_lots: passedLots,
              failed_lots: failedLots,
              pass_rate_pct: passRatePct,
            },
          },
          {
            name: "Chi tiet tung lo",
            title: "CHI TIẾT KẾT QUẢ KIỂM NGHIỆM TỪNG LÔ",
            subtitle: `${totalLots} lô`,
            columns: detailCols,
            rows: detailRows,
          },
        ],
      },
    })
  }

  return {
    toolName: "query_quality_analytics",
    modelResponse: {
      filters: {
        from_date: fromDate || null,
        to_date: toDate || null,
        chung_loai: chungLoaiFilter || null,
        tieu_chuan: tieuChuanFilter || null,
        trang_thai: trangThaiFilter || null,
        group_by: groupBy,
      },
      summary: {
        total_lots: totalLots,
        passed_lots: passedLots,
        failed_lots: failedLots,
        pass_rate_pct: passRatePct,
        retest_count: retestCount,
      },
      metrics_average: metricStats,
      top_failed_criteria: topFailedCriteria,
      grouped_summary: groupedSummary.slice(0, 25),
      failed_lots_sample: failedSample.slice(0, 15).map((r) => ({
        ma_lo: r.ma_lo,
        ngay_kn: fmtDateShort(r.ngay_kn),
        loai_csr: r.loai_csr || r.chung_loai,
        dat_hang: r.dat_hang,
        failed_criteria: QC_METRIC_DEFS.filter((m) => readMetricFromRow(r, m.key, m.altKey).dat === false).map((m) => m.label),
      })),
      excel_exported: Boolean(excelAction),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở phân tích chất lượng", href: "/dashboard/quality-analytics" }],
  }
}

// ─── Tool 2: query_quality_lot_metrics ───────────────────────────────────────

async function handleQueryQualityLotMetrics(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canQualityView) {
    return {
      toolName: "query_quality_lot_metrics",
      modelResponse: { error: "Bạn không có quyền xem phân hệ Chất lượng (quality.view)." },
      cards: [],
      quickActions: [],
    }
  }

  const maLo = sanitizeStr(args.ma_lo, 50)
  const pknRaw = sanitizeStr(args.pkn, 40)
  const ngayKn = sanitizeDate(args.ngay_kn)

  const sb = getSupabaseAdmin()
  const fid = ctx.actor.factoryId

  let q = sb
    .from("qc_results")
    .select(
      "id, lot_id, ma_lo, pkn, lo_kn, ngay_kn, ngay_sx, loai_csr, chung_loai, tieu_chuan, samples, grade, dat_hang, trang_thai, parent_id, lan, loai_kn",
    )
    .eq("factory_id", fid)
    .order("ngay_kn", { ascending: false })
    .order("pkn", { ascending: true })
    .order("lo_kn", { ascending: true })

  if (ngayKn) q = q.eq("ngay_kn", ngayKn)
  if (!maLo && !pknRaw && !ngayKn) q = q.limit(30)
  else q = q.limit(500)

  const { data, error } = await q
  if (error) throw error
  let rows = (data || []) as QcResultDbRow[]

  if (maLo) {
    const targetNorm = normalizeVi(maLo).replace(/\s+/g, "")
    rows = rows.filter((r) => {
      const rNorm = normalizeVi(r.ma_lo).replace(/\s+/g, "")
      return rNorm === targetNorm || rNorm.includes(targetNorm) || targetNorm.includes(rNorm)
    })
  }
  if (pknRaw) {
    const m = /(\d+)\s*$/.exec(pknRaw)
    const pknNum = m ? Number.parseInt(m[1], 10) : Number.NaN
    if (Number.isFinite(pknNum)) {
      rows = rows.filter((r) => r.pkn === pknNum)
    }
  }

  const detailed = rows.slice(0, 30).map((r) => {
    const metrics: Record<string, { tb: number | null; dat: boolean | null; so_mau: number }> = {}
    let maxSamples = 0
    for (const m of QC_METRIC_DEFS) {
      const val = readMetricFromRow(r, m.key, m.altKey)
      if (val.sampleCount > maxSamples) maxSamples = val.sampleCount
      if (val.tb !== null || val.dat !== null) {
        metrics[m.key] = {
          tb: val.tb !== null ? Number(val.tb.toFixed(m.digits)) : null,
          dat: val.dat,
          so_mau: val.sampleCount,
        }
      }
    }
    return {
      id: r.id,
      ma_lo: r.ma_lo,
      pkn: r.pkn,
      lo_kn: r.lo_kn,
      ngay_kn: (r.ngay_kn || "").slice(0, 10),
      ngay_sx: r.ngay_sx ? r.ngay_sx.slice(0, 10) : null,
      loai_csr: r.loai_csr || r.chung_loai || "",
      tieu_chuan: r.tieu_chuan || "",
      dat_hang: r.dat_hang || "",
      passed: isQcPassed(r),
      so_mau: maxSamples,
      la_kn_lai: Boolean(r.parent_id),
      lan: r.lan || 1,
      metrics,
    }
  })

  const cards: AssistantCard[] = []
  if (detailed.length > 0) {
    const items: AssistantCardItem[] = detailed.slice(0, 12).map((d) => {
      const mParts = [
        d.metrics.tap_chat?.tb != null ? `TC: ${d.metrics.tap_chat.tb}` : "",
        d.metrics.tro?.tb != null ? `Tro: ${d.metrics.tro.tb}` : "",
        d.metrics.bay_hoi?.tb != null ? `BH: ${d.metrics.bay_hoi.tb}` : "",
        d.metrics.po?.tb != null ? `Po: ${d.metrics.po.tb}` : "",
        d.metrics.pri?.tb != null ? `PRI: ${d.metrics.pri.tb}` : "",
        d.metrics.mooney?.tb != null ? `Mo: ${d.metrics.mooney.tb}` : "",
        d.metrics.mau_sac?.tb != null ? `Màu: ${d.metrics.mau_sac.tb}` : "",
      ].filter(Boolean)

      const extraBadges: Array<{ label: string; tone?: StatusTone }> = []
      if (d.so_mau > 0) extraBadges.push({ label: `${d.so_mau} mẫu`, tone: "info" })
      if (d.la_kn_lai) extraBadges.push({ label: `KN lại lần ${d.lan}`, tone: "warn" })

      return {
        id: d.id,
        code: d.ma_lo,
        title: `${d.loai_csr}${d.pkn ? ` · PKN #${d.pkn}` : ""} — ${d.dat_hang || (d.passed ? "Đạt" : "Không đạt")}`,
        subtitle: mParts.join(" · "),
        date: fmtDateShort(d.ngay_kn),
        statusLabel: d.passed ? "Đạt" : "Không đạt",
        statusTone: d.passed ? "valid" : "danger",
        href: `/dashboard/quality/${d.ngay_kn}`,
        extraBadges,
      }
    })
    cards.push({
      id: "quality-lot-metrics",
      title: maLo ? `Chi tiết KQKN lô ${maLo}` : ngayKn ? `Phiếu KQKN ngày ${fmtDateShort(ngayKn)}` : "Kết quả kiểm nghiệm gần nhất",
      kpiLabel: `${rows.length} bản ghi KQKN`,
      totalCount: rows.length,
      items,
      moreHref: ngayKn ? `/dashboard/quality/${ngayKn}` : "/dashboard/quality",
      moreLabel: "Mở module Chất lượng",
    })
  }

  return {
    toolName: "query_quality_lot_metrics",
    modelResponse: {
      filters: { ma_lo: maLo || null, pkn: pknRaw || null, ngay_kn: ngayKn || null },
      total_matched: rows.length,
      records: detailed,
    },
    cards,
    quickActions: [
      { type: "link", label: "Mở module Chất lượng", href: ngayKn ? `/dashboard/quality/${ngayKn}` : "/dashboard/quality" },
    ],
  }
}

// ─── Tool 3: query_process_measurements ──────────────────────────────────────

type ProcessParamDbRow = {
  id: string
  ngay: string
  day_chuyen: string
  loai_csr: string | null
  nhiet_do_dau_1: number | null
  nhiet_do_dau_2: number | null
  thoi_gian_say: number | null
  cong_suat_tan_gio: number | null
  ghi_chu: string | null
  created_at: string | null
}

type QuickSheetDbRow = {
  id: string
  ma_phieu: string | null
  ngay: string
  day_chuyen: string | null
  chung_loai: string | null
  loai_csr: string | null
}

type QuickRowDbRow = {
  id: string
  sheet_id: string
  so_mau: number | null
  chi_tieu: string[] | null
  thung: string | null
  lo: string | null
  mau: string | null
  che_do_say: string | null
  ca_sx: string | null
  so_ngay_luu: number | null
  ket_qua: Record<string, number | string | null> | null
  nguoi_do: string | null
  ghi_chu: string | null
}

/** Đánh giá 1 dòng đo nhanh so với ngưỡng TCCS theo loại CSR (Po, Mo/Mooney, Màu sắc). */
function evaluateProcessRowSpec(
  loaiCsr: string,
  ketQua: Record<string, number | string | null>,
): string[] {
  const csr = normalizeCsrCode(loaiCsr)
  const violations: string[] = []

  const getNum = (keys: string[]): number | null => {
    for (const k of keys) {
      const raw = ketQua[k]
      if (raw !== null && raw !== undefined && raw !== "") {
        const n = Number(raw)
        if (Number.isFinite(n)) return n
      }
    }
    return null
  }

  const po = getNum(["Po", "po"])
  if (po !== null) {
    const minPo = csr === "L" || csr === "3L" ? 35 : csr === "10" || csr === "20" || csr === "5" ? 30 : null
    if (minPo !== null && po < minPo) violations.push(`Po=${po} (< ${minPo})`)
  }

  const mo = getNum(["Mo", "Mooney", "mooney", "mo"])
  if (mo !== null) {
    const range =
      csr === "CV50"
        ? [45, 55]
        : csr === "CV60"
          ? [55, 65]
          : csr === "10" || csr === "3L"
            ? [73, 93]
            : null
    if (range && (mo < range[0] || mo > range[1])) {
      violations.push(`Mooney=${mo} (ngoài ${range[0]}–${range[1]})`)
    }
  }

  const mau = getNum(["Màu sắc", "Màu", "mau_sac", "mau"])
  if (mau !== null) {
    const maxMau = csr === "L" ? 4 : csr === "3L" ? 6 : null
    if (maxMau !== null && mau > maxMau) violations.push(`Màu=${mau} (> ${maxMau})`)
  }

  return violations
}

async function handleQueryProcessMeasurements(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canProcessView) {
    return {
      toolName: "query_process_measurements",
      modelResponse: { error: "Bạn không có quyền xem phân hệ Kiểm soát quá trình (process.view)." },
      cards: [],
      quickActions: [],
    }
  }

  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)
  const rawDc = sanitizeStr(args.day_chuyen, 30)
  const dayChuyenFilter =
    rawDc === "Mủ tạp" || rawDc === "Mủ nước"
      ? rawDc
      : normalizeVi(rawDc) === "mu nuoc"
        ? "Mủ nước"
        : normalizeVi(rawDc) === "mu tap"
          ? "Mủ tạp"
          : ""
  const caFilter = sanitizeStr(args.ca, 30)
  const keyword = sanitizeStr(args.keyword, 100)
  const onlyOutOfSpec = sanitizeBool(args.only_out_of_spec)
  const wantsExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const fid = ctx.actor.factoryId

  const [paramsAll, sheets] = await Promise.all([
    fetchAllPaginated<ProcessParamDbRow>(() => {
      let q = sb
        .from("process_params")
        .select("*")
        .eq("factory_id", fid)
        .order("ngay", { ascending: false })
        .order("created_at", { ascending: false })
      if (dayChuyenFilter) q = q.eq("day_chuyen", dayChuyenFilter)
      return q
    }),
    fetchAllPaginated<QuickSheetDbRow>(() => {
      let q = sb
        .from("quick_measurements")
        .select("id, ma_phieu, ngay, day_chuyen, chung_loai, loai_csr")
        .eq("factory_id", fid)
        .order("ngay", { ascending: false })
        .order("id", { ascending: true })
      if (fromDate) q = q.gte("ngay", fromDate)
      if (toDate) q = q.lte("ngay", toDate)
      if (dayChuyenFilter) q = q.eq("day_chuyen", dayChuyenFilter)
      return q
    }),
  ])

  // Thông số chuẩn mới nhất theo (day_chuyen, loai_csr)
  const latestParamsMap = new Map<string, ProcessParamDbRow>()
  for (const p of paramsAll) {
    const k = `${p.day_chuyen}|${p.loai_csr || "Chung"}`
    if (!latestParamsMap.has(k)) latestParamsMap.set(k, p)
  }
  const latestParams = Array.from(latestParamsMap.values())

  // Nạp các dòng đo nhanh thuộc sheets
  const sheetById = new Map<string, QuickSheetDbRow>()
  for (const s of sheets) sheetById.set(s.id, s)

  const rawRows: QuickRowDbRow[] = []
  const sheetIds = sheets.map((s) => s.id)
  for (let i = 0; i < sheetIds.length; i += CHUNK) {
    const chunk = sheetIds.slice(i, i + CHUNK)
    const part = await fetchAllPaginated<QuickRowDbRow>(() =>
      sb
        .from("quick_measurement_rows")
        .select("id, sheet_id, so_mau, chi_tieu, thung, lo, mau, che_do_say, ca_sx, so_ngay_luu, ket_qua, nguoi_do, ghi_chu")
        .eq("factory_id", fid)
        .in("sheet_id", chunk)
        .order("sort_order", { ascending: true }),
    )
    rawRows.push(...part)
  }

  const caNorm = normalizeVi(caFilter)
  const kwNorm = normalizeVi(keyword)

  type EnrichedMeasRow = {
    id: string
    sheetId: string
    maPhieu: string
    ngay: string
    dayChuyen: string
    loaiCsr: string
    caSx: string
    thung: string
    lo: string
    mau: string
    cheDoSay: string
    soNgayLuu: number | null
    ketQua: Record<string, number | string | null>
    nguoiDo: string
    ghiChu: string
    violations: string[]
  }

  const matchedRows: EnrichedMeasRow[] = []
  for (const r of rawRows) {
    const s = sheetById.get(r.sheet_id)
    if (!s) continue
    const caSx = (r.ca_sx || "").trim()
    if (caNorm && !normalizeVi(caSx).includes(caNorm)) continue

    const loaiCsr = (s.loai_csr || s.chung_loai || "").trim()
    const ketQua = r.ket_qua || {}
    const violations = evaluateProcessRowSpec(loaiCsr, ketQua)
    if (onlyOutOfSpec && violations.length === 0) continue

    const entry: EnrichedMeasRow = {
      id: r.id,
      sheetId: s.id,
      maPhieu: (s.ma_phieu || "").trim(),
      ngay: (s.ngay || "").slice(0, 10),
      dayChuyen: (s.day_chuyen || "").trim(),
      loaiCsr,
      caSx,
      thung: (r.thung || "").trim(),
      lo: (r.lo || "").trim(),
      mau: (r.mau || "").trim(),
      cheDoSay: (r.che_do_say || "").trim(),
      soNgayLuu: r.so_ngay_luu,
      ketQua,
      nguoiDo: (r.nguoi_do || "").trim(),
      ghiChu: (r.ghi_chu || "").trim(),
      violations,
    }

    if (kwNorm) {
      const hay = normalizeVi(
        [entry.maPhieu, entry.dayChuyen, entry.loaiCsr, entry.caSx, entry.thung, entry.lo, entry.cheDoSay, entry.nguoiDo, entry.ghiChu].join(
          " ",
        ),
      )
      if (!hay.includes(kwNorm)) continue
    }

    matchedRows.push(entry)
  }

  matchedRows.sort((a, b) => b.ngay.localeCompare(a.ngay) || a.maPhieu.localeCompare(b.maPhieu))
  const outOfSpecRows = matchedRows.filter((r) => r.violations.length > 0)
  const uniqueSheetIds = new Set(matchedRows.map((r) => r.sheetId))

  const cards: AssistantCard[] = []
  if (latestParams.length > 0) {
    cards.push({
      id: "process-standard-params",
      title: "Thông số kỹ thuật chuẩn đang áp dụng",
      kpiLabel: `${latestParams.length} cấu hình`,
      totalCount: latestParams.length,
      items: latestParams.slice(0, 8).map((p) => ({
        id: p.id,
        code: p.loai_csr ? `${p.day_chuyen} · CSR ${p.loai_csr}` : p.day_chuyen,
        title: `Nhiệt đầu 1: ${p.nhiet_do_dau_1 ?? "—"}°C · Đầu 2: ${p.nhiet_do_dau_2 ?? "—"}°C · Sấy: ${p.thoi_gian_say ?? "—"} phút`,
        subtitle: [
          p.cong_suat_tan_gio != null ? `Công suất: ${p.cong_suat_tan_gio} tấn/giờ` : "",
          p.ghi_chu || "",
        ]
          .filter(Boolean)
          .join(" · "),
        date: fmtDateShort(p.ngay),
        statusLabel: "Đang áp dụng",
        statusTone: "valid",
        href: "/dashboard/process/params",
      })),
      moreHref: "/dashboard/process/params",
      moreLabel: "Xem thông số kỹ thuật",
    })
  }

  if (matchedRows.length > 0) {
    cards.push({
      id: "process-quick-measurements",
      title: onlyOutOfSpec ? "Điểm đo nhanh vượt ngưỡng chuẩn" : "Nhật ký đo nhanh kiểm soát quá trình",
      kpiLabel: `${matchedRows.length} mẫu đo / ${uniqueSheetIds.size} phiếu${outOfSpecRows.length > 0 ? ` · ${outOfSpecRows.length} vượt ngưỡng` : ""}`,
      totalCount: matchedRows.length,
      items: matchedRows.slice(0, 12).map((r) => {
        const kqStr = Object.entries(r.ketQua)
          .filter(([, v]) => v !== null && v !== undefined && v !== "")
          .map(([k, v]) => `${k}: ${v}`)
          .join(" · ")
        return {
          id: r.id,
          code: r.maPhieu || fmtDateShort(r.ngay),
          title: `${r.dayChuyen}${r.loaiCsr ? ` (${r.loaiCsr})` : ""}${r.lo ? ` · Lô ${r.lo}` : ""}`,
          subtitle: [kqStr, r.caSx, r.cheDoSay ? `Sấy: ${r.cheDoSay}` : "", r.violations.join(", ")].filter(Boolean).join(" · "),
          date: fmtDateShort(r.ngay),
          statusLabel: r.violations.length > 0 ? "Vượt ngưỡng" : "Đạt ngưỡng",
          statusTone: r.violations.length > 0 ? "danger" : "valid",
          href: `/dashboard/process/measurements/${r.sheetId}`,
        }
      }),
      moreHref: "/dashboard/process/measurements",
      moreLabel: "Mở danh sách phiếu đo nhanh",
    })
  }

  let excelAction: AssistantExcelAction | null = null
  if (wantsExcel && (matchedRows.length > 0 || latestParams.length > 0)) {
    const paramCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "ngay", header: "Ngày cập nhật", width: 13, align: "center" },
      { key: "day_chuyen", header: "Dây chuyền", width: 13, align: "center" },
      { key: "loai_csr", header: "Loại CSR", width: 11, align: "center" },
      { key: "nd1", header: "Nhiệt đầu 1 (°C)", width: 15, align: "right", numFmt: "0.0" },
      { key: "nd2", header: "Nhiệt đầu 2 (°C)", width: 15, align: "right", numFmt: "0.0" },
      { key: "tg_say", header: "TG sấy (phút)", width: 14, align: "right", numFmt: "0.0" },
      { key: "cong_suat", header: "Công suất (tấn/giờ)", width: 17, align: "right", numFmt: "0.00" },
      { key: "ghi_chu", header: "Ghi chú", width: 24 },
    ]
    const measCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "ngay", header: "Ngày đo", width: 12, align: "center" },
      { key: "ma_phieu", header: "Mã phiếu", width: 15, align: "center" },
      { key: "day_chuyen", header: "Dây chuyền", width: 12, align: "center" },
      { key: "loai_csr", header: "Loại CSR", width: 10, align: "center" },
      { key: "ca_sx", header: "Ca SX", width: 10, align: "center" },
      { key: "lo", header: "Lô", width: 12 },
      { key: "thung", header: "Thùng", width: 10 },
      { key: "che_do_say", header: "Chế độ sấy", width: 18 },
      { key: "ket_qua", header: "Kết quả đo", width: 24 },
      { key: "danh_gia", header: "Đánh giá ngưỡng", width: 22 },
      { key: "nguoi_do", header: "Người đo", width: 18 },
    ]

    const fileSuffix = sanitizeFileSegment([fromDate, toDate, dayChuyenFilter].filter(Boolean).join("_") || "Tat_ca")
    excelAction = buildSignedExcelAction(ctx, {
      label: `Xuất Excel kiểm soát quá trình (${matchedRows.length} mẫu đo)`,
      spec: {
        fileName: `Kiem_soat_qua_trinh_${fileSuffix}.xlsx`,
        sheets: [
          {
            name: "Thong so chuan",
            title: "THÔNG SỐ KỸ THUẬT CHUẨN ĐANG ÁP DỤNG",
            subtitle: `${latestParams.length} cấu hình dây chuyền / CSR`,
            columns: paramCols,
            rows: latestParams.map((p, i) => ({
              stt: i + 1,
              ngay: fmtDateShort(p.ngay),
              day_chuyen: p.day_chuyen,
              loai_csr: p.loai_csr || "Chung",
              nd1: p.nhiet_do_dau_1,
              nd2: p.nhiet_do_dau_2,
              tg_say: p.thoi_gian_say,
              cong_suat: p.cong_suat_tan_gio,
              ghi_chu: p.ghi_chu || "",
            })),
          },
          {
            name: "Chi tiet do nhanh",
            title: "NHẬT KÝ ĐO NHANH KIỂM SOÁT QUÁ TRÌNH",
            subtitle: `${matchedRows.length} mẫu đo · Vượt ngưỡng: ${outOfSpecRows.length}`,
            columns: measCols,
            rows: matchedRows.map((r, i) => ({
              stt: i + 1,
              ngay: fmtDateShort(r.ngay),
              ma_phieu: r.maPhieu,
              day_chuyen: r.dayChuyen,
              loai_csr: r.loaiCsr,
              ca_sx: r.caSx,
              lo: r.lo,
              thung: r.thung,
              che_do_say: r.cheDoSay,
              ket_qua: Object.entries(r.ketQua)
                .filter(([, v]) => v !== null && v !== undefined && v !== "")
                .map(([k, v]) => `${k}=${v}`)
                .join(", "),
              danh_gia: r.violations.length > 0 ? `Vượt: ${r.violations.join("; ")}` : "Đạt",
              nguoi_do: r.nguoiDo,
            })),
          },
        ],
      },
    })
  }

  return {
    toolName: "query_process_measurements",
    modelResponse: {
      filters: {
        from_date: fromDate || null,
        to_date: toDate || null,
        day_chuyen: dayChuyenFilter || null,
        ca: caFilter || null,
        keyword: keyword || null,
        only_out_of_spec: onlyOutOfSpec,
      },
      summary: {
        standard_configs_count: latestParams.length,
        total_sheets: uniqueSheetIds.size,
        total_measurements: matchedRows.length,
        out_of_spec_count: outOfSpecRows.length,
      },
      latest_standard_params: latestParams.slice(0, 10).map((p) => ({
        ngay: fmtDateShort(p.ngay),
        day_chuyen: p.day_chuyen,
        loai_csr: p.loai_csr || "Chung",
        nhiet_do_dau_1: p.nhiet_do_dau_1,
        nhiet_do_dau_2: p.nhiet_do_dau_2,
        thoi_gian_say: p.thoi_gian_say,
        cong_suat_tan_gio: p.cong_suat_tan_gio,
      })),
      out_of_spec_sample: outOfSpecRows.slice(0, 20).map((r) => ({
        ngay: fmtDateShort(r.ngay),
        ma_phieu: r.maPhieu,
        day_chuyen: r.dayChuyen,
        loai_csr: r.loaiCsr,
        ca_sx: r.caSx,
        lo: r.lo,
        violations: r.violations,
      })),
      measurements_sample: matchedRows.slice(0, 20).map((r) => ({
        ngay: fmtDateShort(r.ngay),
        ma_phieu: r.maPhieu,
        day_chuyen: r.dayChuyen,
        loai_csr: r.loaiCsr,
        ca_sx: r.caSx,
        lo: r.lo,
        ket_qua: r.ketQua,
        violations: r.violations,
      })),
      excel_exported: Boolean(excelAction),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở Kiểm soát quá trình", href: "/dashboard/process" }],
  }
}

// ─── Tool 4: query_tech_norms_comparison ─────────────────────────────────────

async function loadNormsReconcileServer(
  factoryId: string,
  from: string,
  to: string,
) {
  const sb = getSupabaseAdmin()

  const [versions, items, grade, suffixRes, meters, readings] = await Promise.all([
    fetchAllPaginated<NormVersion>(() =>
      sb
        .from("tech_norm_versions")
        .select("id, factory_id, nam, code, name, decision_no, decision_date, effective_from, effective_to, status, ghi_chu, applied_at, created_at")
        .eq("factory_id", factoryId)
        .order("effective_from", { ascending: false }),
    ),
    fetchAllPaginated<NormItem>(() =>
      sb
        .from("tech_norm_items")
        .select("id, factory_id, code, name, norm_group, actual_source, inventory_item_ids, vehicle_types, ghi_chu, sort_order, is_active, kiem_ke_ton_xuong")
        .eq("factory_id", factoryId)
        .order("sort_order", { ascending: true }),
    ),
    loadGradeConfigWith(sb, factoryId),
    sb.from("suffixes").select("code, nguon, name").eq("factory_id", factoryId),
    fetchAllPaginated<NormMeter>(() =>
      sb
        .from("tech_norm_meters")
        .select("id, factory_id, code, name, khu_vuc, loai, he_so, dung_dinh_muc, norm_item_id, day_chuyen, hieu_luc_tu, hieu_luc_den, sort_order, is_active, ghi_chu")
        .eq("factory_id", factoryId)
        .order("sort_order", { ascending: true }),
    ).catch(() => [] as NormMeter[]),
    fetchAllPaginated<NormMeterReading>(() =>
      sb
        .from("tech_norm_meter_readings")
        .select("id, meter_id, ngay, chi_so, he_so, thay_dong_ho, chi_so_chot_cu, image_urls, ghi_chu, nhap_qua, created_at, updated_at")
        .eq("factory_id", factoryId)
        .order("ngay", { ascending: true })
        .order("id", { ascending: true }),
    ).catch(() => [] as NormMeterReading[]),
  ])

  const overlap = (v: NormVersion) =>
    v.effective_from <= to && (v.effective_to === null || v.effective_to >= from)
  const realVersions = versions.filter((v) => v.status !== "draft" && overlap(v))
  let chosen = realVersions
  let draftUsed = false
  if (!chosen.length) {
    chosen = versions
      .filter((v) => v.status === "draft" && overlap(v))
      .slice(0, 1)
      .map((v) => ({ ...v, status: "active" as const }))
    draftUsed = chosen.length > 0
  }

  const chosenIds = chosen.map((v) => v.id)
  const [versionItems, normRows, matrixValues] = chosenIds.length
    ? await Promise.all([
        fetchAllPaginated<NormVersionItem>(() =>
          sb
            .from("tech_norm_version_items")
            .select("id, version_id, item_id, basis, unit, sort_order")
            .eq("factory_id", factoryId)
            .in("version_id", chosenIds)
            .order("sort_order", { ascending: true }),
        ),
        fetchAllPaginated<NormRow>(() =>
          sb
            .from("tech_norm_rows")
            .select("id, version_id, day_chuyen, csr_codes, nguon_codes, label, sort_order")
            .eq("factory_id", factoryId)
            .in("version_id", chosenIds)
            .order("sort_order", { ascending: true }),
        ),
        fetchAllPaginated<NormValue>(() =>
          sb
            .from("tech_norm_matrix_values")
            .select("id, version_id, item_id, row_id, value, merge_key, note")
            .eq("factory_id", factoryId)
            .in("version_id", chosenIds),
        ),
      ])
    : [[], [], []]

  const dataset: NormDataset = {
    versions: chosen,
    versionItems,
    rows: normRows,
    values: matrixValues.map((v) => ({ ...v, value: Number(v.value) })),
  }

  const resolveNguon = makeNguonResolver((suffixRes.data || []) as LotSuffixRow[])
  const nguonOf = (suffix: string | null | undefined) => nguonCodeFromLabel(resolveNguon(suffix))

  // Thành phẩm nhập trong kỳ (lot_transactions + lô mồ côi)
  type TxLot = { loai_csr: string | null; suffix: string | null }
  type TxRow = { id: string; lot_id: string; ngay_nhap: string; so_kg: number | null; lots: TxLot | TxLot[] | null }
  type LotLite = { id: string; loai_csr: string | null; suffix: string | null; loai_banh: number | null; tong_kg: number | null; ngay_ht: string | null; ngay_sx: string | null }

  const [txRows, candLots] = await Promise.all([
    fetchAllPaginated<TxRow>(() =>
      sb
        .from("lot_transactions")
        .select("id, lot_id, ngay_nhap, so_kg, lots!inner(loai_csr, suffix, factory_id)")
        .eq("lots.factory_id", factoryId)
        .gte("ngay_nhap", from)
        .lte("ngay_nhap", to)
        .order("ngay_nhap", { ascending: true })
        .order("id", { ascending: true }),
    ),
    fetchAllPaginated<LotLite>(() =>
      sb
        .from("lots")
        .select("id, loai_csr, suffix, loai_banh, tong_kg, ngay_ht, ngay_sx")
        .eq("factory_id", factoryId)
        .or(`and(ngay_ht.gte.${from},ngay_ht.lte.${to}),and(ngay_ht.is.null,ngay_sx.gte.${from},ngay_sx.lte.${to})`)
        .gt("tong_kg", 0)
        .order("id", { ascending: true }),
    ),
  ])

  const tp: TpDriver[] = []
  for (const r of txRows) {
    const lot = Array.isArray(r.lots) ? r.lots[0] : r.lots
    const csr = (lot?.loai_csr || "").trim()
    const kg = Number(r.so_kg) || 0
    if (!csr || kg <= 0) continue
    tp.push({ ngay: r.ngay_nhap.slice(0, 10), dayChuyen: dayChuyenForCsr(csr, grade), csr, nguon: nguonOf(lot?.suffix), kg })
  }

  if (candLots.length) {
    const withTx = new Set<string>()
    for (let i = 0; i < candLots.length; i += CHUNK) {
      const ids = candLots.slice(i, i + CHUNK).map((l) => l.id)
      const { data: txCheck } = await sb.from("lot_transactions").select("lot_id").in("lot_id", ids)
      for (const row of (txCheck || []) as Array<{ lot_id: string }>) withTx.add(row.lot_id)
    }
    for (const l of candLots) {
      if (withTx.has(l.id)) continue
      const csr = (l.loai_csr || "").trim()
      const d = (l.ngay_ht || l.ngay_sx || "").slice(0, 10)
      if (!csr || !d) continue
      tp.push({ ngay: d, dayChuyen: dayChuyenForCsr(csr, grade), csr, nguon: nguonOf(l.suffix), kg: Number(l.tong_kg) || 0 })
    }
  }

  // Nguyên liệu (Sản lượng)
  type PrRow = {
    id: string
    ngay: string
    ma_nguon: string | null
    mn_tuoi: number | null
    mn_kho: number | null
    ct_tuoi: number | null
    ct_kho: number | null
    dct_tuoi: number | null
    dct_kho: number | null
    dkt_tuoi: number | null
    dkt_kho: number | null
    dt_tuoi: number | null
    dt_kho: number | null
  }
  const prRows = await fetchAllPaginated<PrRow>(() =>
    sb
      .from("production_records")
      .select("id, ngay, ma_nguon, mn_tuoi, mn_kho, ct_tuoi, ct_kho, dct_tuoi, dct_kho, dkt_tuoi, dkt_kho, dt_tuoi, dt_kho")
      .eq("factory_id", factoryId)
      .gte("ngay", from)
      .lte("ngay", to)
      .order("ngay", { ascending: true })
      .order("id", { ascending: true }),
  )
  const nl: NlDriver[] = []
  for (const r of prRows) {
    const nguon = nguonOf(r.ma_nguon)
    for (const m of NL_MATERIALS) {
      const kgTuoi = Number(r[m.tuoi]) || 0
      const kgKho = Number(r[m.kho]) || 0
      if (!kgTuoi && !kgKho) continue
      nl.push({ ngay: String(r.ngay).slice(0, 10), dayChuyen: m.dayChuyen, nguon, kgKho, kgTuoi })
    }
  }

  // Km Điều xe
  const [{ data: vehData }, dispatchEntries] = await Promise.all([
    sb.from("dispatch_vehicles").select("code, vehicle_type").eq("factory_id", factoryId),
    loadDispatchEntriesWithResolvedRows(sb, { factoryId, fromDate: from, toDate: to }),
  ])
  const typeOf = new Map(
    ((vehData || []) as Array<{ code: string; vehicle_type: string | null }>).map((v) => [
      v.code.trim().toUpperCase(),
      (v.vehicle_type || "").trim(),
    ]),
  )
  const km: KmDriver[] = []
  for (const e of dispatchEntries) {
    const ngay = toISODate(e.ngay)
    for (const row of e.rows) {
      const k = Number(row.so_km) || 0
      const soXe = String(row.so_xe || "").trim().toUpperCase()
      if (k <= 0 || !soXe) continue
      km.push({ ngay, vehicleType: typeOf.get(soXe) || "(chưa phân loại)", km: k })
    }
  }

  // Thay bọc trong kỳ
  type SkRow = {
    id: string
    ngay: string | null
    lots: Array<{ id?: string; converted?: Record<string, number> | null }> | null
    kien_changes?: Array<{ lot_id?: string; so_banh?: number | string | null }> | null
  }
  const skRows = await fetchAllPaginated<SkRow>(() =>
    sb
      .from("sk_history")
      .select("id, ngay, lots, kien_changes")
      .eq("factory_id", factoryId)
      .eq("loai", "Thay bọc")
      .gte("ngay", from)
      .lte("ngay", to)
      .order("id", { ascending: true }),
  ).catch(() => [] as SkRow[])

  const balesByLotDay = new Map<string, { ngay: string; lotId: string; bales: number }>()
  for (const s of skRows) {
    const ngay = (s.ngay || "").slice(0, 10)
    if (!ngay) continue
    const add = (lotId: string | undefined, bales: number) => {
      if (!lotId || !(bales > 0)) return
      const k = `${lotId}|${ngay}`
      const cur = balesByLotDay.get(k) || { ngay, lotId, bales: 0 }
      cur.bales += bales
      balesByLotDay.set(k, cur)
    }
    if (Array.isArray(s.kien_changes) && s.kien_changes.length) {
      for (const c of s.kien_changes) add(c.lot_id, Number(c.so_banh) || 0)
    } else {
      for (const l of s.lots || []) {
        add(l.id, Object.values(l.converted || {}).reduce((x, y) => x + (Number(y) || 0), 0))
      }
    }
  }
  const thayBoc: ThayBocDriver[] = []
  const skLotIds = [...new Set([...balesByLotDay.values()].map((x) => x.lotId))]
  if (skLotIds.length) {
    const lotById = new Map<string, Pick<LotLite, "id" | "loai_csr" | "suffix" | "loai_banh">>()
    for (let i = 0; i < skLotIds.length; i += CHUNK) {
      const { data: ls } = await sb
        .from("lots")
        .select("id, loai_csr, suffix, loai_banh")
        .eq("factory_id", factoryId)
        .in("id", skLotIds.slice(i, i + CHUNK))
      for (const l of (ls || []) as Pick<LotLite, "id" | "loai_csr" | "suffix" | "loai_banh">[]) lotById.set(l.id, l)
    }
    for (const x of balesByLotDay.values()) {
      const l = lotById.get(x.lotId)
      const csr = (l?.loai_csr || "").trim()
      if (!l || !csr) continue
      thayBoc.push({
        ngay: x.ngay,
        dayChuyen: dayChuyenForCsr(csr, grade),
        csr,
        nguon: nguonOf(l.suffix),
        kg: banhToKg(x.bales, Number(l.loai_banh) || 0),
      })
    }
  }

  // Xuất kho thật (bỏ phiếu điều chỉnh tồn) + gộp lịch sử không cộng trùng
  type MvRow = { id: string; item_id: string; quantity_out: number | null; movement_date: string; document_id: string | null }
  const [mvRows, exclRows, adjustmentDocs, legacyRaw, fcRows] = await Promise.all([
    fetchAllPaginated<MvRow>(() =>
      sb
        .from("inventory_stock_movements")
        .select("id, item_id, quantity_out, movement_date, document_id")
        .eq("factory_id", factoryId)
        .eq("movement_type", "export")
        .gte("movement_date", from)
        .lte("movement_date", to)
        .order("movement_date", { ascending: true })
        .order("id", { ascending: true }),
    ),
    fetchAllPaginated<{ movement_id: string; ly_do: string }>(() =>
      sb
        .from("tech_norm_export_exclusions")
        .select("movement_id, ly_do")
        .eq("factory_id", factoryId)
        .gte("ngay", from)
        .lte("ngay", to),
    ).catch(() => [] as Array<{ movement_id: string; ly_do: string }>),
    loadAdjustmentDocumentIds(sb, factoryId),
    loadLegacyMovements(sb, factoryId, { from, to, movementType: "export" }),
    fetchAllPaginated<{ ngay: string; norm_item_id: string; so_luong: number }>(() =>
      sb
        .from("tech_norm_floor_counts")
        .select("ngay, norm_item_id, so_luong")
        .eq("factory_id", factoryId)
        .in("ngay", [addDaysISO(from, -1), to]),
    ).catch(() => [] as Array<{ ngay: string; norm_item_id: string; so_luong: number }>),
  ])

  const exclByMv = new Map(exclRows.map((x) => [x.movement_id, x.ly_do]))
  const usageRows = mvRows.filter((m) => !(m.document_id && adjustmentDocs.has(m.document_id)))
  const exportsList: ExportMovement[] = usageRows.map((m) => ({
    id: m.id,
    ngay: m.movement_date,
    inventoryItemId: m.item_id,
    qty: Number(m.quantity_out) || 0,
    excludedReason: exclByMv.get(m.id) ?? null,
  }))

  const realKeys = new Set(usageRows.map((m) => `${String(m.movement_date).slice(0, 10)}|${m.item_id}`))
  const legacyRows = legacyExportsNotInReal(
    legacyRaw.map((r) => ({ ...r, ngay: String(r.ngay).slice(0, 10), itemId: r.item_id })),
    realKeys,
  ).filter((r) => Number(r.quantity) !== 0)
  for (const r of legacyRows) {
    exportsList.push({
      id: `legacy:${r.id}`,
      ngay: r.ngay,
      inventoryItemId: r.item_id,
      qty: Number(r.quantity) || 0,
      excludedReason: null,
      legacy: true,
    })
  }

  const startDate = addDaysISO(from, -1)
  const floorStart = new Map<string, number>()
  const floorEnd = new Map<string, number>()
  for (const c of fcRows) {
    const target = c.ngay === startDate ? floorStart : floorEnd
    target.set(c.norm_item_id, (target.get(c.norm_item_id) || 0) + Number(c.so_luong))
  }

  const readingsByMeter = new Map<string, NormMeterReading[]>()
  for (const r of readings) {
    const arr = readingsByMeter.get(r.meter_id) || []
    arr.push(r)
    readingsByMeter.set(r.meter_id, arr)
  }
  const meterInputs = meters
    .filter((m) => m.is_active)
    .map((meter) => ({ meter, readings: readingsByMeter.get(meter.id) || [] }))

  const input: ReconcileInput = {
    from,
    to,
    data: dataset,
    items: items.filter((i) => i.is_active),
    tp,
    nl,
    km,
    thayBoc,
    exports: exportsList,
    floorStart,
    floorEnd,
    meters: meterInputs,
    meterPeriod: { fromDate: addDaysISO(from, -1), toDate: to },
  }

  return { result: computeReconciliation(input), draftUsed, versions: chosen }
}

async function handleQueryTechNormsComparison(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canNormsView) {
    return {
      toolName: "query_tech_norms_comparison",
      modelResponse: { error: "Bạn không có quyền xem phân hệ Định mức KTKT (norms.view)." },
      cards: [],
      quickActions: [],
    }
  }

  const today = getTodayVN()
  const fromDate = sanitizeDate(args.from_date) || `${today.slice(0, 7)}-01`
  const toDate = sanitizeDate(args.to_date) || today
  const itemKeyword = sanitizeStr(args.item_keyword, 80)
  const rawDc = sanitizeStr(args.day_chuyen, 30)
  const dayChuyenFilter =
    rawDc === "Mủ tạp" || rawDc === "Mủ nước"
      ? rawDc
      : normalizeVi(rawDc) === "mu nuoc"
        ? "Mủ nước"
        : normalizeVi(rawDc) === "mu tap"
          ? "Mủ tạp"
          : ""
  const wantsExcel = sanitizeBool(args.wants_export_excel)

  const { result, draftUsed } = await loadNormsReconcileServer(ctx.actor.factoryId, fromDate, toDate)

  const kwNorm = normalizeVi(itemKeyword)
  const filteredLines = result.lines.filter((line) => {
    if (dayChuyenFilter && line.dayChuyen && line.dayChuyen !== dayChuyenFilter) return false
    if (kwNorm) {
      const hay = normalizeVi(`${line.itemCode} ${line.itemName} ${NORM_GROUP_LABEL[line.group]} ${line.dayChuyen || ""}`)
      const tokens = kwNorm.split(/\s+/).filter((t) => t.length > 1)
      const hitDirect = hay.includes(kwNorm)
      const hitTokens = tokens.length > 0 && tokens.every((t) => hay.includes(t))
      // Alias phổ biến "acid formic" <-> "axit formic", "dau do" <-> "dau xe"
      const altKw = kwNorm.replace(/\bacid\b/g, "axit")
      const hitAlt = altKw !== kwNorm && hay.includes(altKw)
      if (!hitDirect && !hitTokens && !hitAlt) return false
    }
    return true
  })

  const exceededLines = filteredLines.filter((l) => l.diff !== null && l.diff > 0)
  const savedLines = filteredLines.filter((l) => l.diff !== null && l.diff <= 0)

  const cards: AssistantCard[] = []
  if (filteredLines.length > 0) {
    const items: AssistantCardItem[] = filteredLines.slice(0, 15).map((l) => {
      const unitLbl = NORM_UNIT_LABEL[l.unit]
      const basisLbl = NORM_BASIS_SHORT[l.basis]
      const isOver = l.diff !== null && l.diff > 0
      const pctText = l.diffPct !== null ? `${l.diffPct > 0 ? "+" : ""}${round2(l.diffPct)}%` : "Chưa có TT"
      const subtitleParts = [
        `ĐM: ${round2(l.allowed).toLocaleString("vi-VN")} ${unitLbl}`,
        l.actual !== null ? `TT: ${round2(l.actual).toLocaleString("vi-VN")} ${unitLbl}` : "TT: —",
        l.avgNorm !== null ? `(${round4(l.avgNorm)} vs ${l.avgActual !== null ? round4(l.avgActual) : "—"} ${unitLbl}/${basisLbl})` : "",
      ].filter(Boolean)

      return {
        id: l.key,
        code: l.itemCode,
        title: `${l.itemName}${l.dayChuyen ? ` (${l.dayChuyen})` : ""}`,
        subtitle: subtitleParts.join(" · "),
        department: NORM_GROUP_LABEL[l.group],
        statusLabel: l.diff === null ? "Chưa có số TT" : isOver ? `Vượt ${pctText}` : `Tiết kiệm ${pctText}`,
        statusTone: l.diff === null ? "draft" : isOver ? "danger" : "valid",
        href: "/dashboard/norms",
      }
    })
    cards.push({
      id: "tech-norms-comparison",
      title: `Đối soát Định mức KTKT (${fmtDateShort(fromDate)} – ${fmtDateShort(toDate)})`,
      kpiLabel: `${filteredLines.length} hạng mục · ${exceededLines.length} vượt ĐM · ${savedLines.length} đạt/tiết kiệm`,
      totalCount: filteredLines.length,
      items,
      moreHref: "/dashboard/norms",
      moreLabel: "Mở module Định mức KTKT",
    })
  }

  let excelAction: AssistantExcelAction | null = null
  if (wantsExcel && filteredLines.length > 0) {
    const summaryCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "nhom", header: "Nhóm", width: 15 },
      { key: "ma", header: "Mã chỉ tiêu", width: 15, align: "center" },
      { key: "ten", header: "Tên chỉ tiêu", width: 26 },
      { key: "day_chuyen", header: "Dây chuyền", width: 13, align: "center" },
      { key: "co_so", header: "Cơ sở tính", width: 13, align: "center" },
      { key: "san_luong", header: "Sản lượng / Km", width: 15, align: "right", numFmt: "#,##0.00" },
      { key: "don_vi", header: "ĐVT", width: 8, align: "center" },
      { key: "dm_bq", header: "ĐM bình quân", width: 14, align: "right", numFmt: "#,##0.0000" },
      { key: "tt_bq", header: "TT bình quân", width: 14, align: "right", numFmt: "#,##0.0000" },
      { key: "cho_phep", header: "Tổng định mức", width: 15, align: "right", numFmt: "#,##0.00" },
      { key: "thuc_te", header: "Tổng thực tế", width: 15, align: "right", numFmt: "#,##0.00" },
      { key: "chenh_lech", header: "Chênh lệch", width: 14, align: "right", numFmt: "#,##0.00" },
      { key: "pct", header: "Vượt/TK (%)", width: 13, align: "right", numFmt: "0.00" },
      { key: "danh_gia", header: "Đánh giá", width: 14, align: "center" },
    ]
    const breakdownCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "ten", header: "Chỉ tiêu", width: 24 },
      { key: "day_chuyen", header: "Dây chuyền", width: 13, align: "center" },
      { key: "chi_tiet", header: "Chủng loại / Nguồn", width: 26 },
      { key: "san_luong", header: "Sản lượng / Km", width: 15, align: "right", numFmt: "#,##0.00" },
      { key: "dinh_muc", header: "Định mức ô", width: 14, align: "right", numFmt: "#,##0.0000" },
      { key: "cho_phep", header: "ĐM cho phép", width: 15, align: "right", numFmt: "#,##0.00" },
      { key: "don_vi", header: "ĐVT", width: 8, align: "center" },
    ]
    const breakdownRows: Array<Record<string, string | number | null>> = []
    let bIdx = 1
    for (const l of filteredLines) {
      for (const bd of l.breakdown) {
        breakdownRows.push({
          stt: bIdx++,
          ten: l.itemName,
          day_chuyen: l.dayChuyen || "Chung",
          chi_tiet: bd.label,
          san_luong: round2(bd.driver),
          dinh_muc: bd.norm !== null ? round4(bd.norm) : null,
          cho_phep: round2(bd.allowed),
          don_vi: NORM_UNIT_LABEL[l.unit],
        })
      }
    }

    const fileSuffix = sanitizeFileSegment([fromDate, toDate, itemKeyword, dayChuyenFilter].filter(Boolean).join("_") || "Tat_ca")
    excelAction = buildSignedExcelAction(ctx, {
      label: `Xuất Excel đối soát định mức KTKT (${filteredLines.length} hạng mục)`,
      spec: {
        fileName: `Doi_soat_dinh_muc_${fileSuffix}.xlsx`,
        sheets: [
          {
            name: "Tong hop dinh muc",
            title: "ĐỐI SOÁT ĐỊNH MỨC KINH TẾ KỸ THUẬT & TIÊU HAO THỰC TẾ",
            subtitle: `Kỳ ${fmtDateShort(fromDate)} – ${fmtDateShort(toDate)} · TP: ${round2(result.totals.tpTons)} tấn · Khung: ${result.versionsUsed.join(", ") || "—"}`,
            columns: summaryCols,
            rows: filteredLines.map((l, i) => ({
              stt: i + 1,
              nhom: NORM_GROUP_LABEL[l.group],
              ma: l.itemCode,
              ten: l.itemName,
              day_chuyen: l.dayChuyen || "Chung",
              co_so: NORM_BASIS_SHORT[l.basis],
              san_luong: round2(l.driver),
              don_vi: NORM_UNIT_LABEL[l.unit],
              dm_bq: l.avgNorm !== null ? round4(l.avgNorm) : null,
              tt_bq: l.avgActual !== null ? round4(l.avgActual) : null,
              cho_phep: round2(l.allowed),
              thuc_te: l.actual !== null ? round2(l.actual) : null,
              chenh_lech: l.diff !== null ? round2(l.diff) : null,
              pct: l.diffPct !== null ? round2(l.diffPct) : null,
              danh_gia: l.diff === null ? "Chưa có TT" : l.diff > 0 ? "Vượt định mức" : "Đạt / Tiết kiệm",
            })),
          },
          {
            name: "Chi tiet theo dong",
            title: "CHI TIẾT TÍNH ĐỊNH MỨC THEO CHỦNG LOẠI & NGUỒN",
            subtitle: `${breakdownRows.length} dòng chi tiết`,
            columns: breakdownCols,
            rows: breakdownRows,
          },
        ],
      },
    })
  }

  return {
    toolName: "query_tech_norms_comparison",
    modelResponse: {
      period: { from_date: fromDate, to_date: toDate },
      versions_used: result.versionsUsed,
      draft_used: draftUsed,
      totals: {
        tp_tons: round2(result.totals.tpTons),
        nl_kho_tons: round2(result.totals.nlKhoTons),
        nl_tuoi_tons: round2(result.totals.nlTuoiTons),
        thay_boc_tons: round2(result.totals.thayBocTons),
        km_by_type: result.totals.kmByType,
      },
      summary: {
        matched_items: filteredLines.length,
        exceeded_count: exceededLines.length,
        saved_or_ok_count: savedLines.length,
      },
      items: filteredLines.slice(0, 25).map((l) => ({
        code: l.itemCode,
        name: l.itemName,
        group: NORM_GROUP_LABEL[l.group],
        day_chuyen: l.dayChuyen,
        basis: NORM_BASIS_SHORT[l.basis],
        unit: NORM_UNIT_LABEL[l.unit],
        driver: round2(l.driver),
        allowed: round2(l.allowed),
        actual: l.actual !== null ? round2(l.actual) : null,
        avg_norm_per_unit: l.avgNorm !== null ? round4(l.avgNorm) : null,
        avg_actual_per_unit: l.avgActual !== null ? round4(l.avgActual) : null,
        diff: l.diff !== null ? round2(l.diff) : null,
        diff_pct: l.diffPct !== null ? round2(l.diffPct) : null,
        status: l.diff === null ? "chua_co_thuc_te" : l.diff > 0 ? "vuot_dinh_muc" : "dat_tiet_kiem",
      })),
      warnings: result.warnings.slice(0, 8),
      excel_exported: Boolean(excelAction),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở module Định mức KTKT", href: "/dashboard/norms" }],
  }
}

// ─── Dispatcher ──────────────────────────────────────────────────────────────

export async function executeQualityProcessNormsTool(
  ctx: AssistantActorContext,
  toolName: string,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  switch (toolName) {
    case "query_quality_analytics":
      return handleQueryQualityAnalytics(ctx, args)
    case "query_quality_lot_metrics":
      return handleQueryQualityLotMetrics(ctx, args)
    case "query_process_measurements":
      return handleQueryProcessMeasurements(ctx, args)
    case "query_tech_norms_comparison":
      return handleQueryTechNormsComparison(ctx, args)
    default:
      return {
        toolName,
        modelResponse: { error: `Công cụ Chất lượng/Quá trình/Định mức không tồn tại: ${toolName}` },
        cards: [],
        quickActions: [],
      }
  }
}
