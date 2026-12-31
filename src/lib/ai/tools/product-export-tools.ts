// Domain Tools: Module Thành phẩm (`product`), Kho thành phẩm (`warehouse`), KQKN (`quality`) & Xuất kho (`export`) (GĐ 5).
// Tuân thủ Rule 33: Zero Hallucination, Zero Raw SQL, Strict Permission Parity, Read-Only mặc định.

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { dedupeLotsByMaLo, normalizeLotCode, normalizeLotStatus } from "@/app/dashboard/product/shared"
import { banhToKg } from "@/lib/product-lot-config"
import { calcOrderKg, isUuid, type LotSpecInfo } from "@/lib/export-order-specs"
import {
  EXPORT_STATUS,
  LOT_STATUS,
  QUALITY_STATUS,
  type StatusTone,
} from "@/app/dashboard/_components/doc-ui/status-registry"
import type {
  AssistantCard,
  AssistantCardItem,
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
const VALID_WH_CODE = new Set(["kho1", "kho2"])
const VALID_QC_STATUS = new Set(["dat", "khong_dat", "chua_kn"])
const VALID_EXPORT_STATUS = new Set(["cho_phe_duyet", "da_phe_duyet"])

const WH_LABELS: Record<string, string> = {
  kho1: "Kho thành phẩm 1",
  kho2: "Kho thành phẩm 2",
}

export const PRODUCT_EXPORT_TOOL_NAMES = new Set<string>([
  "query_finished_lots",
  "query_finished_warehouse",
  "query_export_orders",
  "query_lot_traceability",
])

// ─── Declarations ────────────────────────────────────────────────────────────

export function getProductExportFunctionDeclarations(
  ctx: AssistantActorContext,
): Array<Record<string, unknown>> {
  const decls: Array<Record<string, unknown>> = []

  if (ctx.canProductView) {
    const properties: Record<string, unknown> = {
      from_date: { type: "STRING", description: "Ngày sản xuất bắt đầu YYYY-MM-DD." },
      to_date: { type: "STRING", description: "Ngày sản xuất kết thúc YYYY-MM-DD." },
      chung_loai: { type: "STRING", description: "Chủng loại cao su (vd: CSR10, CSR20, CSRL, CSR3L, CV60)." },
      day_chuyen: { type: "STRING", enum: ["Mủ tạp", "Mủ nước"], description: "Dây chuyền sản xuất." },
      ma_ngan: { type: "STRING", description: "Mã ngăn hoặc tên ngăn nguồn (vd: N5, BN)." },
      trang_thai: {
        type: "STRING",
        enum: ["Dở dang", "Hoàn thành", "Xuất hàng"],
        description: "Trạng thái lô thành phẩm.",
      },
      ...(ctx.canQualityView
        ? {
            qc_status: {
              type: "STRING",
              enum: ["dat", "khong_dat", "chua_kn"],
              description: "Trạng thái kiểm nghiệm KQKN: dat (Đạt), khong_dat (Không đạt), chua_kn (Chưa kiểm nghiệm).",
            },
          }
        : {}),
      keyword: { type: "STRING", description: "Từ khóa tìm theo mã lô hoặc ghi chú." },
      wants_export_excel: { type: "BOOLEAN", description: "True nếu muốn xuất file Excel (.xlsx)." },
    }
    decls.push({
      name: "query_finished_lots",
      description: ctx.canQualityView
        ? "Tra cứu, thống kê và xuất Excel danh sách lô thành phẩm (lots, ghép thêm KQKN từ qc_results) theo ngày SX/hoàn thành, chủng loại (CSR10, CSR20, CSRL, CSR3L...), dây chuyền (Mủ tạp/Mủ nước), mã ngăn, trạng thái (Dở dang/Hoàn thành/Xuất hàng) và trạng thái kiểm nghiệm."
        : "Tra cứu, thống kê và xuất Excel danh sách lô thành phẩm (lots) theo ngày SX/hoàn thành, chủng loại (CSR10, CSR20, CSRL, CSR3L...), dây chuyền (Mủ tạp/Mủ nước), mã ngăn và trạng thái (Dở dang/Hoàn thành/Xuất hàng).",
      parameters: {
        type: "OBJECT",
        properties,
      },
    })
  }

  if (ctx.canWarehouseView || ctx.canProductView) {
    decls.push({
      name: "query_finished_warehouse",
      description:
        "Tra cứu tồn kho thành phẩm hiện tại trong sơ đồ kho (warehouse_lot_placements đang xếp chưa xuất + warehouse_slots + lots), tổng hợp số lô, số kiện, số bánh và tổng tấn tồn theo chủng loại, kho (Kho 1 / Kho 2) và dãy/ô.",
      parameters: {
        type: "OBJECT",
        properties: {
          warehouse_code: { type: "STRING", enum: ["kho1", "kho2"], description: "Mã kho thành phẩm (kho1 hoặc kho2)." },
          chung_loai: { type: "STRING", description: "Chủng loại cao su (vd: CSR10, CSR20, CSRL, CSR3L)." },
          day_chuyen: { type: "STRING", enum: ["Mủ tạp", "Mủ nước"], description: "Dây chuyền." },
          slot_keyword: { type: "STRING", description: "Mã khung hoặc ô kho (vd: 1A, 5B, 1A-R1C1)." },
          lot_keyword: { type: "STRING", description: "Mã lô cần tìm vị trí trong kho." },
          wants_export_excel: { type: "BOOLEAN", description: "True nếu muốn xuất file Excel (.xlsx) tồn kho thành phẩm." },
        },
      },
    })
  }

  if (ctx.canExportView) {
    decls.push({
      name: "query_export_orders",
      description:
        "Tra cứu, tổng hợp và xuất Excel danh sách đơn hàng xuất kho (export_orders + customers + assignments) theo ngày xuất, khách hàng, chủng loại, trạng thái phê duyệt, số hợp đồng / hóa đơn / mã lô.",
      parameters: {
        type: "OBJECT",
        properties: {
          from_date: { type: "STRING", description: "Ngày xuất bắt đầu YYYY-MM-DD." },
          to_date: { type: "STRING", description: "Ngày xuất kết thúc YYYY-MM-DD." },
          customer_keyword: { type: "STRING", description: "Tên khách hàng, mã khách hàng hoặc quốc gia." },
          chung_loai: { type: "STRING", description: "Chủng loại xuất (vd: CSR10, CSR20, CSRL, CSR3L)." },
          trang_thai: {
            type: "STRING",
            enum: ["cho_phe_duyet", "da_phe_duyet"],
            description: "Trạng thái duyệt đơn xuất hàng.",
          },
          keyword: { type: "STRING", description: "Từ khóa tìm theo mã đơn, số hợp đồng, số hóa đơn, số thông báo hoặc mã lô." },
          wants_export_excel: { type: "BOOLEAN", description: "True nếu muốn xuất file Excel (.xlsx)." },
        },
      },
    })
  }

  if (ctx.canProductView) {
    const traceParts = [
      "Ngăn nguyên liệu nguồn",
      "Thông tin sản xuất lô",
      ...(ctx.canQualityView ? ["KQKN"] : []),
      ...(ctx.canWarehouseView || ctx.canProductView ? ["Vị trí Kho thành phẩm"] : []),
      ...(ctx.canExportView ? ["Đơn hàng Xuất kho & Khách hàng"] : []),
    ]
    decls.push({
      name: "query_lot_traceability",
      description: `Truy xuất nguồn gốc 360 độ theo mã lô thành phẩm (ma_lo): ${traceParts.join(" → ")}.`,
      parameters: {
        type: "OBJECT",
        properties: {
          ma_lo: {
            type: "STRING",
            description: "Mã lô thành phẩm cần truy xuất (vd: 347CS/26, 1722CS/26).",
          },
        },
        required: ["ma_lo"],
      },
    })
  }

  return decls
}

// ─── DB Row Types & Helpers ──────────────────────────────────────────────────

type LotDbRow = {
  id: string
  factory_id: string
  ma_lo: string
  loai_csr: string | null
  loai_banh: number | null
  boc: string | null
  pallet: string[] | null
  kien_a: number | null
  kien_b: number | null
  kien_c: number | null
  kien_d: number | null
  tong_banh: number | null
  tong_kg: number | null
  trang_thai: string | null
  ngay_sx: string | null
  ngay_ht: string | null
  day_chuyen: string | null
  ngan_id: string | null
  ghi_chu: string | null
  created_at: string | null
  updated_at: string | null
}

type QcDbRow = {
  id: string
  lot_id: string | null
  ma_lo: string | null
  loai_csr: string | null
  tieu_chuan: string | null
  pkn: number | null
  trang_thai: string | null
  dat_hang: string | null
  ngay_kn: string | null
  created_at: string | null
}

type NganLiteRow = {
  id: string
  ma_ngan: string
  ten_ngan: string
  loai_nl: string | null
  nguon_goc: string | null
  chung_nhan: string | null
  ngay_bd: string | null
  ngay_kt: string | null
  tong_kho: number | null
  trang_thai: string | null
}

type PlacementDbRow = {
  id: string
  warehouse_code: string
  slot_code: string
  stack_level: number
  lot_id: string
  kien_label: string
  placed_at: string | null
  removed_at: string | null
  export_order_id: string | null
  lots?: LotDbRow | LotDbRow[] | null
}

type ExportAssignment = {
  lot_id?: string
  ma_lo?: string
  vehicleIdx?: number
  kien_a?: number
  kien_b?: number
  kien_c?: number
  kien_d?: number
  loai_banh?: number | null
  boc?: string | null
}

type ExportCustomerRef = {
  ma_kh?: string | null
  ten_kh_en?: string | null
  quoc_gia?: string | null
}

type ExportOrderDbRow = {
  id: string
  ma_don: string
  ngay: string
  so_thong_bao: string | null
  so_hoa_don: string | null
  so_hop_dong: string | null
  customer_id: string | null
  chung_loai: string | null
  loai_pallet: string | null
  loai_banh: number | null
  loai_boc: string | null
  assignments: ExportAssignment[] | null
  tong_banh: number | null
  trang_thai: string | null
  approved_at: string | null
  customers?: ExportCustomerRef | ExportCustomerRef[] | null
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

function fmtKg(kg: number): string {
  return round2(kg).toLocaleString("en-US", { maximumFractionDigits: 2 })
}

function fmtTon(kg: number): string {
  return round3(kg / 1000).toLocaleString("en-US", { maximumFractionDigits: 3 })
}

function buildDateRangeLabel(fromDate: string, toDate: string): string {
  if (fromDate && toDate) {
    return fromDate === toDate ? `Ngày ${fmtDateShort(fromDate)}` : `Từ ${fmtDateShort(fromDate)} đến ${fmtDateShort(toDate)}`
  }
  if (fromDate) return `Từ ${fmtDateShort(fromDate)}`
  if (toDate) return `Đến ${fmtDateShort(toDate)}`
  return "Toàn bộ thời gian"
}

function unwrapSingle<T>(val: T | T[] | null | undefined): T | null {
  if (!val) return null
  return Array.isArray(val) ? val[0] ?? null : val
}

function gradeMatches(lotGrade: string | null | undefined, filterGrade: string): boolean {
  if (!filterGrade) return true
  const a = normalizeVi(lotGrade || "").replace(/\s+/g, "")
  const b = normalizeVi(filterGrade).replace(/\s+/g, "")
  if (!b) return true
  if (a === b || a.includes(b)) return true
  // Hỗ trợ người dùng nói "10" thay vì "CSR10" hoặc "SVR10"
  if (a.endsWith(b) && (a.startsWith("csr") || a.startsWith("svr"))) return true
  return false
}

function getKienBales(lot: LotDbRow, kienLabel: string): number {
  const k = kienLabel.trim().toUpperCase()
  if (k === "A") return Number(lot.kien_a || 0)
  if (k === "B") return Number(lot.kien_b || 0)
  if (k === "C") return Number(lot.kien_c || 0)
  if (k === "D") return Number(lot.kien_d || 0)
  return 0
}

function getKienWeightKg(lot: LotDbRow, kienLabel: string): number {
  const bales = getKienBales(lot, kienLabel)
  if (bales <= 0) return 0
  const totalBales = Number(lot.tong_banh || 0)
  const totalKg = Number(lot.tong_kg || 0)
  if (totalBales > 0 && totalKg > 0) {
    return round2((totalKg * bales) / totalBales)
  }
  const baleWeight = Number(lot.loai_banh || 33.33)
  return banhToKg(bales, baleWeight)
}

async function fetchLatestQcMap(factoryId: string): Promise<{
  byLotId: Map<string, QcDbRow>
  byMaLoNorm: Map<string, QcDbRow>
}> {
  const sb = getSupabaseAdmin()
  const rows = await fetchAllPaginated<QcDbRow>((from, to) =>
    sb
      .from("qc_results")
      .select("id, lot_id, ma_lo, loai_csr, tieu_chuan, pkn, trang_thai, dat_hang, ngay_kn, created_at")
      .eq("factory_id", factoryId)
      .order("ngay_kn", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to),
  )
  const byLotId = new Map<string, QcDbRow>()
  const byMaLoNorm = new Map<string, QcDbRow>()
  for (const r of rows) {
    if (r.lot_id && !byLotId.has(r.lot_id)) byLotId.set(r.lot_id, r)
    const normCode = normalizeLotCode(r.ma_lo)
    if (normCode && !byMaLoNorm.has(normCode)) byMaLoNorm.set(normCode, r)
  }
  return { byLotId, byMaLoNorm }
}

// ─── Tool 1: query_finished_lots ─────────────────────────────────────────────

async function handleQueryFinishedLots(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canProductView) {
    return {
      toolName: "query_finished_lots",
      modelResponse: { error: "Bạn không có quyền xem dữ liệu Thành phẩm." },
      cards: [],
      quickActions: [],
    }
  }

  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)
  const chungLoai = sanitizeStr(args.chung_loai, 40)
  const rawDayChuyen = sanitizeStr(args.day_chuyen, 30)
  const dayChuyen = rawDayChuyen === "Mủ tạp" || rawDayChuyen === "Mủ nước" ? rawDayChuyen : ""
  const maNganFilter = sanitizeStr(args.ma_ngan, 60)
  const rawTrangThai = sanitizeStr(args.trang_thai, 30)
  const trangThaiFilter = rawTrangThai ? normalizeLotStatus(rawTrangThai) : ""
  const rawQcStatus = sanitizeStr(args.qc_status, 20).toLowerCase()
  const qcStatusFilter = ctx.canQualityView && VALID_QC_STATUS.has(rawQcStatus) ? rawQcStatus : ""
  const keyword = sanitizeStr(args.keyword, 80)
  const wantsExportExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const [rawLots, ngans, qcMaps] = await Promise.all([
    fetchAllPaginated<LotDbRow>((from, to) => {
      let q = sb
        .from("lots")
        .select(
          "id, factory_id, ma_lo, loai_csr, loai_banh, boc, pallet, kien_a, kien_b, kien_c, kien_d, tong_banh, tong_kg, trang_thai, ngay_sx, ngay_ht, day_chuyen, ngan_id, ghi_chu, created_at, updated_at",
        )
        .eq("factory_id", ctx.actor.factoryId)
      if (fromDate) q = q.gte("ngay_sx", fromDate)
      if (toDate) q = q.lte("ngay_sx", toDate)
      if (dayChuyen) q = q.eq("day_chuyen", dayChuyen)
      return q.order("ngay_sx", { ascending: false }).order("id").range(from, to)
    }),
    fetchAllPaginated<NganLiteRow>((from, to) =>
      sb
        .from("ngans")
        .select("id, ma_ngan, ten_ngan, loai_nl, nguon_goc, chung_nhan, ngay_bd, ngay_kt, tong_kho, trang_thai")
        .eq("factory_id", ctx.actor.factoryId)
        .order("id")
        .range(from, to),
    ),
    ctx.canQualityView
      ? fetchLatestQcMap(ctx.actor.factoryId)
      : Promise.resolve({ byLotId: new Map<string, QcDbRow>(), byMaLoNorm: new Map<string, QcDbRow>() }),
  ])

  const lots = dedupeLotsByMaLo(rawLots)
  const nganById = new Map(ngans.map((n) => [n.id, n]))

  // Nếu có lọc theo `ma_ngan`, tra thêm bảng `lot_transactions` để bắt cả các lô trộn nhiều ngăn
  let allowedLotIdsByNgan: Set<string> | null = null
  if (maNganFilter) {
    const matchedNganIds = ngans
      .filter((n) => scoreHybridKeywordMatch(maNganFilter, { code: `${n.ten_ngan} ${n.ma_ngan}` }) > 0)
      .map((n) => n.id)
    allowedLotIdsByNgan = new Set<string>()
    for (const l of lots) {
      if (l.ngan_id && matchedNganIds.includes(l.ngan_id)) allowedLotIdsByNgan.add(l.id)
    }
    // Lưu ý: lot_transactions không có cột factory_id; matchedNganIds đã lọc theo factory_id của actor.
    for (let i = 0; i < matchedNganIds.length; i += CHUNK) {
      const { data } = await sb
        .from("lot_transactions")
        .select("lot_id")
        .in("ngan_id", matchedNganIds.slice(i, i + CHUNK))
      for (const r of (data || []) as Array<{ lot_id: string | null }>) {
        if (r.lot_id) allowedLotIdsByNgan.add(r.lot_id)
      }
    }
  }

  const enriched = lots
    .map((l) => {
      const status = normalizeLotStatus(l.trang_thai)
      const ngan = l.ngan_id ? nganById.get(l.ngan_id) || null : null
      const qc = ctx.canQualityView
        ? qcMaps.byLotId.get(l.id) || qcMaps.byMaLoNorm.get(normalizeLotCode(l.ma_lo)) || null
        : null
      const qcStatusKey = qc ? (qc.trang_thai === "dat" ? "dat" : "khong_dat") : "chua_kn"
      return {
        lot: l,
        status,
        nganLabel: ngan ? `${ngan.ten_ngan} (${ngan.ma_ngan})` : "",
        qc,
        qcStatusKey,
        banh: Number(l.tong_banh || 0),
        kg: round2(Number(l.tong_kg || 0)),
      }
    })
    .filter((item) => {
      if (chungLoai && !gradeMatches(item.lot.loai_csr, chungLoai)) return false
      if (trangThaiFilter && item.status !== trangThaiFilter) return false
      if (allowedLotIdsByNgan && !allowedLotIdsByNgan.has(item.lot.id)) return false
      if (ctx.canQualityView && qcStatusFilter && item.qcStatusKey !== qcStatusFilter) return false
      if (keyword) {
        const s = scoreHybridKeywordMatch(keyword, {
          code: item.lot.ma_lo,
          title: `${item.lot.loai_csr || ""} ${item.nganLabel}`,
          desc: item.lot.ghi_chu || "",
        })
        if (s <= 0) return false
      }
      return true
    })

  const totalBanh = enriched.reduce((s, x) => s + x.banh, 0)
  const totalKg = round2(enriched.reduce((s, x) => s + x.kg, 0))

  const byGrade = new Map<string, { grade: string; lotCount: number; banh: number; kg: number }>()
  const statusCounts: Record<string, number> = {}
  const qcCounts: Record<string, number> = { dat: 0, khong_dat: 0, chua_kn: 0 }

  for (const x of enriched) {
    const g = (x.lot.loai_csr || "Không rõ").trim()
    const cur = byGrade.get(g) || { grade: g, lotCount: 0, banh: 0, kg: 0 }
    cur.lotCount += 1
    cur.banh += x.banh
    cur.kg = round2(cur.kg + x.kg)
    byGrade.set(g, cur)
    statusCounts[x.status] = (statusCounts[x.status] || 0) + 1
    if (ctx.canQualityView) qcCounts[x.qcStatusKey] = (qcCounts[x.qcStatusKey] || 0) + 1
  }

  const gradeSummary = [...byGrade.values()].sort((a, b) => b.kg - a.kg)

  // ── Excel 2 sheet ────────────────────────────────────────────────────────
  let excelAction: AssistantExcelAction | null = null
  if (wantsExportExcel && enriched.length > 0) {
    const subtitle = [
      chungLoai ? `Chủng loại: ${chungLoai}` : "Tất cả chủng loại",
      dayChuyen ? `Dây chuyền: ${dayChuyen}` : "",
      trangThaiFilter ? `Trạng thái: ${trangThaiFilter}` : "",
      buildDateRangeLabel(fromDate, toDate),
    ]
      .filter(Boolean)
      .join(" · ")

    const s2Cols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "ma_lo", header: "Mã lô", width: 16, align: "center" },
      { key: "ngay_sx", header: "Ngày SX", width: 13, align: "center" },
      { key: "day_chuyen", header: "Dây chuyền", width: 13, align: "center" },
      { key: "loai_csr", header: "Chủng loại", width: 12, align: "center" },
      { key: "ngan", header: "Ngăn NL", width: 22 },
      { key: "tong_banh", header: "Số bánh", width: 11, align: "right", numFmt: "#,##0" },
      { key: "tong_kg", header: "Khối lượng (kg)", width: 16, align: "right", numFmt: "#,##0.00" },
      { key: "trang_thai", header: "Trạng thái", width: 14, align: "center" },
    ]
    if (ctx.canQualityView) {
      s2Cols.push(
        { key: "kqkn", header: "KQKN", width: 13, align: "center" },
        { key: "dat_hang", header: "Đạt hạng", width: 13, align: "center" },
      )
    }

    const suffix = sanitizeFileSegment([chungLoai || "ThanhPham", fromDate, toDate].filter(Boolean).join("_"), "ThanhPham")
    excelAction = buildSignedExcelAction(ctx, {
      label: `Tải Excel lô thành phẩm (${enriched.length} lô · ${fmtTon(totalKg)} tấn)`,
      spec: {
        fileName: `ThanhPham_${suffix}.xlsx`,
        sheets: [
          {
            name: "Tổng hợp chủng loại",
            title: "TỔNG HỢP LÔ THÀNH PHẨM THEO CHỦNG LOẠI",
            subtitle,
            columns: [
              { key: "stt", header: "STT", width: 6, align: "center" },
              { key: "grade", header: "Chủng loại", width: 18 },
              { key: "lot_count", header: "Số lô", width: 12, align: "right", numFmt: "#,##0" },
              { key: "banh", header: "Tổng bánh", width: 14, align: "right", numFmt: "#,##0" },
              { key: "kg", header: "Tổng KL (kg)", width: 18, align: "right", numFmt: "#,##0.00" },
              { key: "tan", header: "Tổng KL (tấn)", width: 16, align: "right", numFmt: "#,##0.000" },
            ],
            rows: gradeSummary.map((g, idx) => ({
              stt: idx + 1,
              grade: g.grade,
              lot_count: g.lotCount,
              banh: g.banh,
              kg: g.kg,
              tan: round3(g.kg / 1000),
            })),
            totalsRow: {
              stt: "",
              grade: "TỔNG CỘNG",
              lot_count: enriched.length,
              banh: totalBanh,
              kg: totalKg,
              tan: round3(totalKg / 1000),
            },
          },
          {
            name: "Danh sách lô",
            title: "DANH SÁCH CHI TIẾT LÔ THÀNH PHẨM",
            subtitle,
            columns: s2Cols,
            rows: enriched.map((x, idx) => ({
              stt: idx + 1,
              ma_lo: x.lot.ma_lo,
              ngay_sx: x.lot.ngay_sx ? fmtDateShort(x.lot.ngay_sx) : "",
              day_chuyen: x.lot.day_chuyen || "",
              loai_csr: x.lot.loai_csr || "",
              ngan: x.nganLabel,
              tong_banh: x.banh,
              tong_kg: x.kg,
              trang_thai: x.status,
              ...(ctx.canQualityView
                ? {
                    kqkn: x.qc ? (QUALITY_STATUS[x.qc.trang_thai || ""]?.label || x.qc.trang_thai || "") : "Chưa KN",
                    dat_hang: x.qc?.dat_hang || "",
                  }
                : {}),
            })),
          },
        ],
      },
      autoDownload: true,
    })
  }

  const cards: AssistantCard[] =
    enriched.length > 0
      ? [
          {
            id: "finished-lots",
            title: `Lô thành phẩm (${buildDateRangeLabel(fromDate, toDate)})`,
            kpiLabel: `${enriched.length} lô · ${totalBanh.toLocaleString("en-US")} bánh · ${fmtTon(totalKg)} tấn`,
            totalCount: enriched.length,
            items: enriched.slice(0, 15).map((x) => {
              const st = LOT_STATUS[x.status] || { label: x.status, tone: "draft" as StatusTone }
              const badges: Array<{ label: string; tone?: StatusTone }> = [
                { label: `${fmtTon(x.kg)} T (${x.banh} bánh)`, tone: "info" },
              ]
              if (ctx.canQualityView && x.qc) {
                const qSt = QUALITY_STATUS[x.qc.trang_thai || ""]
                badges.push({
                  label: `KN: ${qSt?.label || x.qc.trang_thai}${x.qc.dat_hang ? ` (${x.qc.dat_hang})` : ""}`,
                  tone: qSt?.tone || "draft",
                })
              }
              return {
                id: x.lot.id,
                code: x.lot.ma_lo,
                title: `${x.lot.loai_csr || "—"} · ${x.lot.day_chuyen || ""}`,
                subtitle: x.nganLabel || x.lot.ghi_chu || null,
                date: x.lot.ngay_sx ? fmtDateShort(x.lot.ngay_sx) : null,
                statusLabel: st.label,
                statusTone: st.tone,
                href: "/dashboard/product",
                extraBadges: badges,
              }
            }),
            moreHref: "/dashboard/product",
            moreLabel: "Mở phân hệ Thành phẩm",
          },
        ]
      : []

  return {
    toolName: "query_finished_lots",
    modelResponse: {
      dateRange: buildDateRangeLabel(fromDate, toDate),
      totalLots: enriched.length,
      totalBales: totalBanh,
      totalKg,
      totalTons: round3(totalKg / 1000),
      statusCounts,
      ...(ctx.canQualityView ? { qcCounts } : {}),
      byGrade: gradeSummary,
      excelExported: Boolean(excelAction),
      items: enriched.slice(0, 15).map((x) => ({
        ma_lo: x.lot.ma_lo,
        ngay_sx: x.lot.ngay_sx,
        loai_csr: x.lot.loai_csr,
        day_chuyen: x.lot.day_chuyen,
        ngan: x.nganLabel || null,
        tong_banh: x.banh,
        tong_kg: x.kg,
        trang_thai: x.status,
        ...(ctx.canQualityView
          ? { qcStatus: x.qc ? x.qc.trang_thai : "chua_kn", datHang: x.qc?.dat_hang || null }
          : {}),
      })),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở phân hệ Thành phẩm", href: "/dashboard/product" }],
  }
}

// ─── Tool 2: query_finished_warehouse ────────────────────────────────────────

async function handleQueryFinishedWarehouse(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canWarehouseView && !ctx.canProductView) {
    return {
      toolName: "query_finished_warehouse",
      modelResponse: { error: "Bạn không có quyền xem Kho thành phẩm." },
      cards: [],
      quickActions: [],
    }
  }

  const rawWh = sanitizeStr(args.warehouse_code, 20).toLowerCase()
  const whCode = VALID_WH_CODE.has(rawWh) ? rawWh : ""
  const chungLoai = sanitizeStr(args.chung_loai, 40)
  const rawDayChuyen = sanitizeStr(args.day_chuyen, 30)
  const dayChuyen = rawDayChuyen === "Mủ tạp" || rawDayChuyen === "Mủ nước" ? rawDayChuyen : ""
  const slotKeyword = sanitizeStr(args.slot_keyword, 40)
  const lotKeyword = sanitizeStr(args.lot_keyword, 60)
  const wantsExportExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const [placements, slotsRes] = await Promise.all([
    fetchAllPaginated<PlacementDbRow>((from, to) => {
      let q = sb
        .from("warehouse_lot_placements")
        .select(
          "id, warehouse_code, slot_code, stack_level, lot_id, kien_label, placed_at, removed_at, export_order_id, lots(id, factory_id, ma_lo, loai_csr, loai_banh, boc, pallet, kien_a, kien_b, kien_c, kien_d, tong_banh, tong_kg, trang_thai, ngay_sx, ngay_ht, day_chuyen, ngan_id, ghi_chu, created_at, updated_at)",
        )
        .eq("factory_id", ctx.actor.factoryId)
        .is("removed_at", null)
      if (whCode) q = q.eq("warehouse_code", whCode)
      return q.order("warehouse_code").order("slot_code").order("stack_level").order("id").range(from, to)
    }),
    sb
      .from("warehouse_slots")
      .select("warehouse_code, slot_code, frame_code, is_active")
      .eq("factory_id", ctx.actor.factoryId)
      .eq("is_active", true),
  ])

  const slotFrameMap = new Map<string, string>()
  for (const s of (slotsRes.data || []) as Array<{ warehouse_code: string; slot_code: string; frame_code: string }>) {
    slotFrameMap.set(`${s.warehouse_code}|${s.slot_code}`, s.frame_code)
  }

  type ActivePlacementItem = {
    id: string
    warehouseCode: string
    warehouseLabel: string
    frameCode: string
    slotCode: string
    stackLevel: number
    lotId: string
    maLo: string
    loaiCsr: string
    dayChuyen: string
    kienLabel: string
    bales: number
    kg: number
    placedAt: string
  }

  const slotKwNorm = normalizeVi(slotKeyword).replace(/\s+/g, "")
  const lotKwNorm = normalizeLotCode(lotKeyword)

  const activeItems: ActivePlacementItem[] = []
  for (const p of placements) {
    const lot = unwrapSingle(p.lots)
    if (!lot) continue
    if (chungLoai && !gradeMatches(lot.loai_csr, chungLoai)) continue
    if (dayChuyen && lot.day_chuyen !== dayChuyen) continue
    const frameCode = slotFrameMap.get(`${p.warehouse_code}|${p.slot_code}`) || p.slot_code.split("-")[0] || ""
    if (slotKwNorm) {
      const slotNorm = normalizeVi(`${frameCode} ${p.slot_code}`).replace(/\s+/g, "")
      if (!slotNorm.includes(slotKwNorm)) continue
    }
    if (lotKwNorm && !normalizeLotCode(lot.ma_lo).includes(lotKwNorm)) continue

    activeItems.push({
      id: p.id,
      warehouseCode: p.warehouse_code,
      warehouseLabel: WH_LABELS[p.warehouse_code] || p.warehouse_code,
      frameCode,
      slotCode: p.slot_code,
      stackLevel: p.stack_level,
      lotId: lot.id,
      maLo: lot.ma_lo,
      loaiCsr: lot.loai_csr || "Không rõ",
      dayChuyen: lot.day_chuyen || "",
      kienLabel: p.kien_label,
      bales: getKienBales(lot, p.kien_label),
      kg: getKienWeightKg(lot, p.kien_label),
      placedAt: p.placed_at ? String(p.placed_at).slice(0, 10) : "",
    })
  }

  const distinctLots = new Set(activeItems.map((x) => x.lotId)).size
  const totalKiens = activeItems.length
  const totalBales = activeItems.reduce((s, x) => s + x.bales, 0)
  const totalKg = round2(activeItems.reduce((s, x) => s + x.kg, 0))

  // Tổng hợp theo Chủng loại & Kho
  const byGradeWh = new Map<
    string,
    { warehouseLabel: string; loaiCsr: string; lotIds: Set<string>; kiens: number; bales: number; kg: number }
  >()
  for (const x of activeItems) {
    const k = `${x.warehouseCode}|${x.loaiCsr}`
    const cur = byGradeWh.get(k) || {
      warehouseLabel: x.warehouseLabel,
      loaiCsr: x.loaiCsr,
      lotIds: new Set<string>(),
      kiens: 0,
      bales: 0,
      kg: 0,
    }
    cur.lotIds.add(x.lotId)
    cur.kiens += 1
    cur.bales += x.bales
    cur.kg = round2(cur.kg + x.kg)
    byGradeWh.set(k, cur)
  }

  const summaryBuckets = [...byGradeWh.values()]
    .map((b) => ({
      warehouseLabel: b.warehouseLabel,
      loaiCsr: b.loaiCsr,
      lotCount: b.lotIds.size,
      kiens: b.kiens,
      bales: b.bales,
      kg: b.kg,
      tons: round3(b.kg / 1000),
    }))
    .sort((a, b) => b.kg - a.kg || a.warehouseLabel.localeCompare(b.warehouseLabel, "vi"))

  let excelAction: AssistantExcelAction | null = null
  if (wantsExportExcel && activeItems.length > 0) {
    const subtitle = [
      whCode ? WH_LABELS[whCode] : "Tất cả kho thành phẩm (Kho 1 & Kho 2)",
      chungLoai ? `Chủng loại: ${chungLoai}` : "",
      slotKeyword ? `Vị trí: ${slotKeyword}` : "",
    ]
      .filter(Boolean)
      .join(" · ")

    const suffix = sanitizeFileSegment([whCode || "KhoTP", chungLoai].filter(Boolean).join("_"), "KhoTP")
    excelAction = buildSignedExcelAction(ctx, {
      label: `Tải Excel tồn kho thành phẩm (${distinctLots} lô · ${fmtTon(totalKg)} tấn)`,
      spec: {
        fileName: `TonKho_ThanhPham_${suffix}.xlsx`,
        sheets: [
          {
            name: "Tổng hợp tồn kho TP",
            title: "TỔNG HỢP TỒN KHO THÀNH PHẨM HIỆN TẠI",
            subtitle,
            columns: [
              { key: "stt", header: "STT", width: 6, align: "center" },
              { key: "kho", header: "Kho", width: 20 },
              { key: "chung_loai", header: "Chủng loại", width: 14, align: "center" },
              { key: "so_lo", header: "Số lô", width: 11, align: "right", numFmt: "#,##0" },
              { key: "so_kien", header: "Số kiện", width: 11, align: "right", numFmt: "#,##0" },
              { key: "so_banh", header: "Số bánh", width: 13, align: "right", numFmt: "#,##0" },
              { key: "kg", header: "Khối lượng (kg)", width: 17, align: "right", numFmt: "#,##0.00" },
              { key: "tan", header: "Khối lượng (tấn)", width: 16, align: "right", numFmt: "#,##0.000" },
            ],
            rows: summaryBuckets.map((b, idx) => ({
              stt: idx + 1,
              kho: b.warehouseLabel,
              chung_loai: b.loaiCsr,
              so_lo: b.lotCount,
              so_kien: b.kiens,
              so_banh: b.bales,
              kg: b.kg,
              tan: b.tons,
            })),
            totalsRow: {
              stt: "",
              kho: "TỔNG CỘNG",
              chung_loai: "",
              so_lo: distinctLots,
              so_kien: totalKiens,
              so_banh: totalBales,
              kg: totalKg,
              tan: round3(totalKg / 1000),
            },
          },
          {
            name: "Chi tiết vị trí",
            title: "CHI TIẾT VỊ TRÍ LÔ / KIỆN TRONG KHO THÀNH PHẨM",
            subtitle,
            columns: [
              { key: "stt", header: "STT", width: 6, align: "center" },
              { key: "kho", header: "Kho", width: 18 },
              { key: "khung", header: "Khung / Dãy", width: 12, align: "center" },
              { key: "o_vi_tri", header: "Ô vị trí", width: 14, align: "center" },
              { key: "tang", header: "Tầng", width: 8, align: "center" },
              { key: "ma_lo", header: "Mã lô", width: 16, align: "center" },
              { key: "kien", header: "Kiện", width: 8, align: "center" },
              { key: "chung_loai", header: "Chủng loại", width: 12, align: "center" },
              { key: "so_banh", header: "Số bánh", width: 11, align: "right", numFmt: "#,##0" },
              { key: "kg", header: "Khối lượng (kg)", width: 16, align: "right", numFmt: "#,##0.00" },
              { key: "ngay_xep", header: "Ngày xếp", width: 13, align: "center" },
            ],
            rows: activeItems.map((x, idx) => ({
              stt: idx + 1,
              kho: x.warehouseLabel,
              khung: x.frameCode,
              o_vi_tri: x.slotCode,
              tang: x.stackLevel,
              ma_lo: x.maLo,
              kien: x.kienLabel,
              chung_loai: x.loaiCsr,
              so_banh: x.bales,
              kg: x.kg,
              ngay_xep: x.placedAt ? fmtDateShort(x.placedAt) : "",
            })),
          },
        ],
      },
      autoDownload: true,
    })
  }

  const cards: AssistantCard[] =
    activeItems.length > 0
      ? [
          {
            id: "finished-warehouse",
            title: "Tồn kho thành phẩm hiện tại",
            kpiLabel: `${distinctLots} lô · ${totalKiens} kiện · ${fmtTon(totalKg)} tấn`,
            totalCount: summaryBuckets.length,
            items: summaryBuckets.slice(0, 15).map((b, idx) => ({
              id: `${idx}-${b.loaiCsr}`,
              code: b.loaiCsr,
              title: b.warehouseLabel,
              subtitle: `${b.lotCount} lô · ${b.kiens} kiện · ${b.bales.toLocaleString("en-US")} bánh`,
              href: "/dashboard/warehouse",
              extraBadges: [{ label: `${b.tons} tấn`, tone: "valid" as StatusTone }],
            })),
            moreHref: "/dashboard/warehouse",
            moreLabel: "Mở sơ đồ Kho thành phẩm",
          },
        ]
      : []

  return {
    toolName: "query_finished_warehouse",
    modelResponse: {
      warehouseFilter: whCode ? WH_LABELS[whCode] : "Tất cả kho TP",
      distinctLots,
      totalKiens,
      totalBales,
      totalKg,
      totalTons: round3(totalKg / 1000),
      excelExported: Boolean(excelAction),
      byGradeAndWarehouse: summaryBuckets,
      samplePlacements: activeItems.slice(0, 15).map((x) => ({
        warehouse: x.warehouseLabel,
        slotCode: x.slotCode,
        stackLevel: x.stackLevel,
        maLo: x.maLo,
        kien: x.kienLabel,
        loaiCsr: x.loaiCsr,
        kg: x.kg,
      })),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở Kho thành phẩm", href: "/dashboard/warehouse" }],
  }
}

// ─── Tool 3: query_export_orders ─────────────────────────────────────────────

async function handleQueryExportOrders(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canExportView) {
    return {
      toolName: "query_export_orders",
      modelResponse: { error: "Bạn không có quyền xem dữ liệu Xuất hàng." },
      cards: [],
      quickActions: [],
    }
  }

  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)
  const customerKeyword = sanitizeStr(args.customer_keyword, 80)
  const chungLoai = sanitizeStr(args.chung_loai, 40)
  const rawStatus = sanitizeStr(args.trang_thai, 30).toLowerCase()
  const statusFilter = VALID_EXPORT_STATUS.has(rawStatus) ? rawStatus : ""
  const keyword = sanitizeStr(args.keyword, 80)
  const wantsExportExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const orders = await fetchAllPaginated<ExportOrderDbRow>((from, to) => {
    let q = sb
      .from("export_orders")
      .select(
        "id, ma_don, ngay, so_thong_bao, so_hoa_don, so_hop_dong, customer_id, chung_loai, loai_pallet, loai_banh, loai_boc, assignments, tong_banh, trang_thai, approved_at, customers(ma_kh, ten_kh_en, quoc_gia)",
      )
      .eq("factory_id", ctx.actor.factoryId)
    if (fromDate) q = q.gte("ngay", fromDate)
    if (toDate) q = q.lte("ngay", toDate)
    return q.order("ngay", { ascending: false }).order("id").range(from, to)
  })

  // Tra cứu loại bành thật từ bảng lots cho các assignment cũ chưa có snapshot loai_banh
  const missingLotIds = new Set<string>()
  const missingLotCodes = new Set<string>()
  for (const o of orders) {
    for (const a of Array.isArray(o.assignments) ? o.assignments : []) {
      if (Number(a.loai_banh) > 0) continue
      if (isUuid(a.lot_id)) missingLotIds.add(a.lot_id.trim())
      if (a.ma_lo) missingLotCodes.add(a.ma_lo)
    }
  }
  const lotSpecById = new Map<string, LotSpecInfo>()
  const lotSpecByCode = new Map<string, LotSpecInfo>()
  const missingIdList = [...missingLotIds]
  for (let i = 0; i < missingIdList.length; i += CHUNK) {
    const { data: ls } = await sb
      .from("lots")
      .select("id, ma_lo, loai_banh")
      .eq("factory_id", ctx.actor.factoryId)
      .in("id", missingIdList.slice(i, i + CHUNK))
    for (const l of (ls || []) as LotSpecInfo[]) {
      lotSpecById.set(l.id, l)
      if (l.ma_lo) lotSpecByCode.set(normalizeLotCode(l.ma_lo), l)
    }
  }
  const stillMissingCodes = [...missingLotCodes].filter((c) => !lotSpecByCode.has(normalizeLotCode(c)))
  for (let i = 0; i < stillMissingCodes.length; i += CHUNK) {
    const { data: ls } = await sb
      .from("lots")
      .select("id, ma_lo, loai_banh")
      .eq("factory_id", ctx.actor.factoryId)
      .in("ma_lo", stillMissingCodes.slice(i, i + CHUNK))
    for (const l of (ls || []) as LotSpecInfo[]) {
      lotSpecById.set(l.id, l)
      if (l.ma_lo) lotSpecByCode.set(normalizeLotCode(l.ma_lo), l)
    }
  }

  const enriched = orders
    .map((o) => {
      const cust = unwrapSingle(o.customers)
      const statusKey = o.trang_thai === "cho_phe_duyet" ? "cho_phe_duyet" : "da_phe_duyet"
      const assignments = Array.isArray(o.assignments) ? o.assignments : []
      const lotCodes = [...new Set(assignments.map((a) => (a.ma_lo || "").trim()).filter(Boolean))]
      const bales = Number(o.tong_banh || 0)
      const kg = calcOrderKg(
        {
          assignments: assignments
            .filter((a) => Boolean(a.lot_id || a.ma_lo))
            .map((a) => ({ ...a, lot_id: a.lot_id || "" })),
          tong_banh: o.tong_banh,
          loai_banh: o.loai_banh,
        },
        { lotById: lotSpecById, canonicalLotByCode: lotSpecByCode },
      )
      return {
        order: o,
        customerCode: cust?.ma_kh || "",
        customerName: cust?.ten_kh_en || "Chưa gán khách hàng",
        country: cust?.quoc_gia || "",
        statusKey,
        lotCodes,
        bales,
        kg,
      }
    })
    .filter((item) => {
      if (chungLoai && !gradeMatches(item.order.chung_loai, chungLoai)) return false
      if (statusFilter && item.statusKey !== statusFilter) return false
      if (customerKeyword) {
        const s = scoreHybridKeywordMatch(customerKeyword, {
          code: item.customerCode,
          title: item.customerName,
          desc: item.country,
        })
        if (s <= 0) return false
      }
      if (keyword) {
        const s = scoreHybridKeywordMatch(keyword, {
          code: `${item.order.ma_don} ${item.order.so_hop_dong || ""} ${item.order.so_hoa_don || ""} ${item.order.so_thong_bao || ""}`,
          title: `${item.customerName} ${item.order.chung_loai || ""}`,
          extra: item.lotCodes.join(" "),
        })
        if (s <= 0) return false
      }
      return true
    })

  const totalBales = enriched.reduce((s, x) => s + x.bales, 0)
  const totalKg = round2(enriched.reduce((s, x) => s + x.kg, 0))
  const statusCounts = {
    da_phe_duyet: enriched.filter((x) => x.statusKey === "da_phe_duyet").length,
    cho_phe_duyet: enriched.filter((x) => x.statusKey === "cho_phe_duyet").length,
  }

  // Tổng hợp theo Khách hàng & Chủng loại
  const byCustGrade = new Map<
    string,
    { customerName: string; country: string; chungLoai: string; orderCount: number; bales: number; kg: number }
  >()
  for (const x of enriched) {
    const k = `${x.customerName}|${x.order.chung_loai || ""}`
    const cur = byCustGrade.get(k) || {
      customerName: x.customerName,
      country: x.country,
      chungLoai: x.order.chung_loai || "—",
      orderCount: 0,
      bales: 0,
      kg: 0,
    }
    cur.orderCount += 1
    cur.bales += x.bales
    cur.kg = round2(cur.kg + x.kg)
    byCustGrade.set(k, cur)
  }
  const summaryRows = [...byCustGrade.values()].sort((a, b) => b.kg - a.kg)

  let excelAction: AssistantExcelAction | null = null
  if (wantsExportExcel && enriched.length > 0) {
    const subtitle = [
      customerKeyword ? `Khách hàng: ${customerKeyword}` : "",
      chungLoai ? `Chủng loại: ${chungLoai}` : "",
      buildDateRangeLabel(fromDate, toDate),
    ]
      .filter(Boolean)
      .join(" · ")

    const suffix = sanitizeFileSegment([customerKeyword || "XuatKho", fromDate, toDate].filter(Boolean).join("_"), "XuatKho")
    excelAction = buildSignedExcelAction(ctx, {
      label: `Tải Excel đơn xuất kho (${enriched.length} đơn · ${fmtTon(totalKg)} tấn)`,
      spec: {
        fileName: `XuatKho_${suffix}.xlsx`,
        sheets: [
          {
            name: "Tổng hợp khách hàng",
            title: "TỔNG HỢP XUẤT KHO THEO KHÁCH HÀNG & CHỦNG LOẠI",
            subtitle,
            columns: [
              { key: "stt", header: "STT", width: 6, align: "center" },
              { key: "khach_hang", header: "Khách hàng", width: 30 },
              { key: "quoc_gia", header: "Quốc gia", width: 16 },
              { key: "chung_loai", header: "Chủng loại", width: 14, align: "center" },
              { key: "so_don", header: "Số đơn", width: 11, align: "right", numFmt: "#,##0" },
              { key: "so_banh", header: "Tổng bánh", width: 14, align: "right", numFmt: "#,##0" },
              { key: "kg", header: "Khối lượng (kg)", width: 17, align: "right", numFmt: "#,##0.00" },
              { key: "tan", header: "Khối lượng (tấn)", width: 16, align: "right", numFmt: "#,##0.000" },
            ],
            rows: summaryRows.map((r, idx) => ({
              stt: idx + 1,
              khach_hang: r.customerName,
              quoc_gia: r.country,
              chung_loai: r.chungLoai,
              so_don: r.orderCount,
              so_banh: r.bales,
              kg: r.kg,
              tan: round3(r.kg / 1000),
            })),
            totalsRow: {
              stt: "",
              khach_hang: "TỔNG CỘNG",
              quoc_gia: "",
              chung_loai: "",
              so_don: enriched.length,
              so_banh: totalBales,
              kg: totalKg,
              tan: round3(totalKg / 1000),
            },
          },
          {
            name: "Danh sách đơn xuất",
            title: "DANH SÁCH ĐƠN HÀNG XUẤT KHO CHI TIẾT",
            subtitle,
            columns: [
              { key: "stt", header: "STT", width: 6, align: "center" },
              { key: "ngay", header: "Ngày xuất", width: 13, align: "center" },
              { key: "ma_don", header: "Mã đơn", width: 18, align: "center" },
              { key: "khach_hang", header: "Khách hàng", width: 28 },
              { key: "so_hd", header: "Số hợp đồng", width: 18 },
              { key: "chung_loai", header: "Chủng loại", width: 13, align: "center" },
              { key: "pallet", header: "Loại pallet", width: 16, align: "center" },
              { key: "so_lo", header: "Số lô gán", width: 11, align: "right", numFmt: "#,##0" },
              { key: "so_banh", header: "Số bánh", width: 12, align: "right", numFmt: "#,##0" },
              { key: "tan", header: "Khối lượng (tấn)", width: 15, align: "right", numFmt: "#,##0.000" },
              { key: "trang_thai", header: "Trạng thái", width: 15, align: "center" },
            ],
            rows: enriched.map((x, idx) => ({
              stt: idx + 1,
              ngay: fmtDateShort(x.order.ngay),
              ma_don: x.order.ma_don,
              khach_hang: x.customerName,
              so_hd: x.order.so_hop_dong || "",
              chung_loai: x.order.chung_loai || "",
              pallet: x.order.loai_pallet || "",
              so_lo: x.lotCodes.length,
              so_banh: x.bales,
              tan: round3(x.kg / 1000),
              trang_thai: EXPORT_STATUS[x.statusKey]?.label || x.statusKey,
            })),
          },
        ],
      },
      autoDownload: true,
    })
  }

  const cards: AssistantCard[] =
    enriched.length > 0
      ? [
          {
            id: "export-orders",
            title: `Đơn hàng xuất kho (${buildDateRangeLabel(fromDate, toDate)})`,
            kpiLabel: `${enriched.length} đơn · ${fmtTon(totalKg)} tấn · Đã duyệt: ${statusCounts.da_phe_duyet} · Chờ duyệt: ${statusCounts.cho_phe_duyet}`,
            totalCount: enriched.length,
            items: enriched.slice(0, 12).map((x) => {
              const st = EXPORT_STATUS[x.statusKey] || { label: x.statusKey, tone: "valid" as StatusTone }
              return {
                id: x.order.id,
                code: x.order.ma_don,
                title: `${x.customerName}${x.country ? ` (${x.country})` : ""}`,
                subtitle: [
                  x.order.chung_loai || "",
                  x.order.loai_pallet || "",
                  x.order.so_hop_dong ? `HĐ ${x.order.so_hop_dong}` : "",
                  x.lotCodes.length > 0 ? `${x.lotCodes.length} lô` : "",
                ]
                  .filter(Boolean)
                  .join(" · "),
                date: fmtDateShort(x.order.ngay),
                statusLabel: st.label,
                statusTone: st.tone,
                href: "/dashboard/export",
                extraBadges: [{ label: `${fmtTon(x.kg)} tấn`, tone: "info" }],
              }
            }),
            moreHref: "/dashboard/export",
            moreLabel: "Mở phân hệ Xuất hàng",
          },
        ]
      : []

  return {
    toolName: "query_export_orders",
    modelResponse: {
      dateRange: buildDateRangeLabel(fromDate, toDate),
      totalOrders: enriched.length,
      totalBales,
      totalKg,
      totalTons: round3(totalKg / 1000),
      statusCounts,
      byCustomerAndGrade: summaryRows.slice(0, 15),
      excelExported: Boolean(excelAction),
      items: enriched.slice(0, 15).map((x) => ({
        ma_don: x.order.ma_don,
        ngay: x.order.ngay,
        customer: x.customerName,
        country: x.country,
        chung_loai: x.order.chung_loai,
        loai_pallet: x.order.loai_pallet,
        lotCount: x.lotCodes.length,
        tons: round3(x.kg / 1000),
        status: EXPORT_STATUS[x.statusKey]?.label || x.statusKey,
      })),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở phân hệ Xuất hàng", href: "/dashboard/export" }],
  }
}

// ─── Tool 4: query_lot_traceability ──────────────────────────────────────────

async function handleQueryLotTraceability(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canProductView) {
    return {
      toolName: "query_lot_traceability",
      modelResponse: { error: "Bạn không có quyền truy xuất lô thành phẩm." },
      cards: [],
      quickActions: [],
    }
  }

  const rawMaLo = sanitizeStr(args.ma_lo, 60)
  if (!rawMaLo) {
    return {
      toolName: "query_lot_traceability",
      modelResponse: { error: "Vui lòng cung cấp mã lô thành phẩm cần truy xuất (vd: 347CS/26)." },
      cards: [],
      quickActions: [],
    }
  }

  const sb = getSupabaseAdmin()
  const allLots = dedupeLotsByMaLo(
    await fetchAllPaginated<LotDbRow>((from, to) =>
      sb
        .from("lots")
        .select(
          "id, factory_id, ma_lo, loai_csr, loai_banh, boc, pallet, kien_a, kien_b, kien_c, kien_d, tong_banh, tong_kg, trang_thai, ngay_sx, ngay_ht, day_chuyen, ngan_id, ghi_chu, created_at, updated_at",
        )
        .eq("factory_id", ctx.actor.factoryId)
        .order("ngay_sx", { ascending: false })
        .order("id")
        .range(from, to),
    ),
  )

  const targetNorm = normalizeLotCode(rawMaLo)
  let lot = allLots.find((l) => normalizeLotCode(l.ma_lo) === targetNorm) || null
  if (!lot) {
    lot = allLots.find((l) => normalizeLotCode(l.ma_lo).includes(targetNorm)) || null
  }
  if (!lot) {
    return {
      toolName: "query_lot_traceability",
      modelResponse: {
        ma_lo: rawMaLo,
        found: false,
        note: `Không tìm thấy lô thành phẩm nào khớp mã "${rawMaLo}".`,
      },
      cards: [],
      quickActions: [{ type: "link", label: "Mở phân hệ Thành phẩm", href: "/dashboard/product" }],
    }
  }

  // Nạp song song 4 mắt xích còn lại (tôn trọng quyền từng phân hệ).
  // Lưu ý: lot_transactions không có cột factory_id; lot.id đã thuộc ctx.actor.factoryId.
  const [txRes, qcRes, placementsRes, ordersRaw] = await Promise.all([
    sb
      .from("lot_transactions")
      .select("id, ngan_id, ca, ngay_nhap, so_banh, so_kg, kien_a, kien_b, kien_c, kien_d")
      .eq("lot_id", lot.id),
    ctx.canQualityView
      ? sb
          .from("qc_results")
          .select("id, lot_id, ma_lo, loai_csr, tieu_chuan, pkn, trang_thai, dat_hang, ngay_kn, created_at")
          .eq("factory_id", ctx.actor.factoryId)
          .or(`lot_id.eq.${lot.id},ma_lo.eq.${lot.ma_lo}`)
          .order("ngay_kn", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    ctx.canWarehouseView || ctx.canProductView
      ? sb
          .from("warehouse_lot_placements")
          .select("id, warehouse_code, slot_code, stack_level, kien_label, placed_at, removed_at, export_order_id")
          .eq("factory_id", ctx.actor.factoryId)
          .eq("lot_id", lot.id)
          .order("placed_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    ctx.canExportView
      ? fetchAllPaginated<ExportOrderDbRow>((from, to) =>
          sb
            .from("export_orders")
            .select(
              "id, ma_don, ngay, so_thong_bao, so_hoa_don, so_hop_dong, customer_id, chung_loai, loai_pallet, loai_banh, loai_boc, assignments, tong_banh, trang_thai, approved_at, customers(ma_kh, ten_kh_en, quoc_gia)",
            )
            .eq("factory_id", ctx.actor.factoryId)
            .order("ngay", { ascending: false })
            .order("id")
            .range(from, to),
        )
      : Promise.resolve([] as ExportOrderDbRow[]),
  ])

  const txList = (txRes.data || []) as Array<{
    id: string
    ngan_id: string | null
    ca: string | null
    ngay_nhap: string | null
    so_banh: number | null
    so_kg: number | null
  }>
  const nganIds = [...new Set([lot.ngan_id, ...txList.map((t) => t.ngan_id)].filter((v): v is string => !!v))]

  let nganList: NganLiteRow[] = []
  if (nganIds.length > 0) {
    const { data } = await sb
      .from("ngans")
      .select("id, ma_ngan, ten_ngan, loai_nl, nguon_goc, chung_nhan, ngay_bd, ngay_kt, tong_kho, trang_thai")
      .eq("factory_id", ctx.actor.factoryId)
      .in("id", nganIds)
    nganList = (data || []) as NganLiteRow[]
  }

  const qcList = (qcRes.data || []) as QcDbRow[]
  const latestQc = qcList[0] || null

  const placementList = (placementsRes.data || []) as Array<{
    id: string
    warehouse_code: string
    slot_code: string
    stack_level: number
    kien_label: string
    placed_at: string | null
    removed_at: string | null
  }>
  const activePlacements = placementList.filter((p) => !p.removed_at)

  const lotCodeNorm = normalizeLotCode(lot.ma_lo)
  const matchedOrders = ordersRaw
    .map((o) => {
      const matchedAssigns = (o.assignments || []).filter(
        (a) => a.lot_id === lot!.id || (a.ma_lo && normalizeLotCode(a.ma_lo) === lotCodeNorm),
      )
      if (matchedAssigns.length === 0) return null
      const cust = unwrapSingle(o.customers)
      const exportedBales = matchedAssigns.reduce(
        (s, a) => s + Number(a.kien_a || 0) + Number(a.kien_b || 0) + Number(a.kien_c || 0) + Number(a.kien_d || 0),
        0,
      )
      return {
        id: o.id,
        ma_don: o.ma_don,
        ngay: o.ngay,
        customerName: cust?.ten_kh_en || "Chưa gán KH",
        country: cust?.quoc_gia || "",
        so_hop_dong: o.so_hop_dong || "",
        exportedBales,
        status: o.trang_thai === "cho_phe_duyet" ? "Chờ phê duyệt" : "Đã phê duyệt",
      }
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)

  const normStatus = normalizeLotStatus(lot.trang_thai)

  // Dựng thẻ truy xuất 360° từng bước rõ ràng
  const chainItems: AssistantCardItem[] = [
    {
      id: `lot-${lot.id}`,
      code: lot.ma_lo,
      title: `1. Sản xuất: ${lot.loai_csr || "—"} (${lot.day_chuyen || "—"})`,
      subtitle: `${Number(lot.tong_banh || 0)} bánh · ${fmtKg(Number(lot.tong_kg || 0))} kg (${fmtTon(Number(lot.tong_kg || 0))} tấn) · Kiện A/B/C/D: ${lot.kien_a || 0}/${lot.kien_b || 0}/${lot.kien_c || 0}/${lot.kien_d || 0}`,
      date: lot.ngay_sx ? fmtDateShort(lot.ngay_sx) : null,
      statusLabel: normStatus,
      statusTone: LOT_STATUS[normStatus]?.tone || "draft",
      href: "/dashboard/product",
    },
    ...nganList.map((n) => ({
      id: `ngan-${n.id}`,
      code: n.ten_ngan,
      title: `2. Ngăn NL nguồn: ${n.ma_ngan}`,
      subtitle: `${n.loai_nl || ""} · Nguồn: ${n.nguon_goc || "—"} · Chứng nhận: ${n.chung_nhan || "—"}`,
      date: n.ngay_bd ? fmtDateShort(n.ngay_bd) : null,
      href: `/dashboard/storage/lookup?id=${encodeURIComponent(n.id)}`,
      extraBadges: n.tong_kho ? [{ label: `NL khô ${fmtTon(Number(n.tong_kho))} T`, tone: "info" as StatusTone }] : undefined,
    })),
  ]

  if (ctx.canQualityView) {
    chainItems.push({
      id: `qc-${latestQc?.id || "none"}`,
      code: latestQc?.pkn ? `PKN #${latestQc.pkn}` : "KQKN",
      title: latestQc
        ? `3. Kiểm nghiệm: ${latestQc.tieu_chuan || "—"} · Đạt hạng ${latestQc.dat_hang || "—"}`
        : "3. Kiểm nghiệm: Chưa có kết quả KQKN",
      date: latestQc?.ngay_kn ? fmtDateShort(latestQc.ngay_kn) : null,
      statusLabel: latestQc ? QUALITY_STATUS[latestQc.trang_thai || ""]?.label || latestQc.trang_thai : "Chưa KN",
      statusTone: latestQc ? QUALITY_STATUS[latestQc.trang_thai || ""]?.tone || "draft" : "draft",
      href: latestQc?.ngay_kn ? `/dashboard/quality/${latestQc.ngay_kn.slice(0, 10)}` : "/dashboard/quality",
    })
  }

  const cleanActivePlaces = activePlacements.map((p) => ({
    warehouse: WH_LABELS[p.warehouse_code] || p.warehouse_code,
    slotCode: p.slot_code,
    stackLevel: p.stack_level,
    kien: p.kien_label,
    placedAt: p.placed_at ? String(p.placed_at).slice(0, 10) : null,
  }))

  if (ctx.canWarehouseView || ctx.canProductView) {
    chainItems.push({
      id: `wh-${lot.id}`,
      code: cleanActivePlaces.length > 0 ? `${cleanActivePlaces.length} kiện tại kho` : "Kho TP",
      title:
        cleanActivePlaces.length > 0
          ? `4. Vị trí Kho TP: ${cleanActivePlaces
              .map((p) => `${p.warehouse} ${p.slotCode} T${p.stackLevel} (Kiện ${p.kien})`)
              .join(", ")}`
          : placementList.length > 0
            ? "4. Vị trí Kho TP: Đã xuất ra khỏi sơ đồ kho"
            : "4. Vị trí Kho TP: Chưa xếp lên sơ đồ kho",
      href: "/dashboard/warehouse",
      statusLabel: cleanActivePlaces.length > 0 ? "Đang tồn kho" : "Không còn tại kho",
      statusTone: cleanActivePlaces.length > 0 ? "valid" : "draft",
    })
  }

  if (ctx.canExportView) {
    if (matchedOrders.length > 0) {
      for (const o of matchedOrders) {
        chainItems.push({
          id: `exp-${o.id}`,
          code: o.ma_don,
          title: `5. Xuất kho: ${o.customerName}${o.country ? ` (${o.country})` : ""}`,
          subtitle: `${o.exportedBales} bánh xuất${o.so_hop_dong ? ` · HĐ ${o.so_hop_dong}` : ""}`,
          date: fmtDateShort(o.ngay),
          statusLabel: o.status,
          statusTone: o.status === "Đã phê duyệt" ? "valid" : "pending",
          href: "/dashboard/export",
        })
      }
    } else {
      chainItems.push({
        id: "exp-none",
        code: "Xuất kho",
        title: "5. Xuất kho: Chưa gán vào đơn hàng xuất kho nào",
        href: "/dashboard/export",
        statusLabel: "Chưa xuất",
        statusTone: "draft",
      })
    }
  }

  return {
    toolName: "query_lot_traceability",
    modelResponse: {
      found: true,
      lot: {
        ma_lo: lot.ma_lo,
        loai_csr: lot.loai_csr,
        day_chuyen: lot.day_chuyen,
        ngay_sx: lot.ngay_sx,
        ngay_ht: lot.ngay_ht,
        tong_banh: Number(lot.tong_banh || 0),
        tong_kg: round2(Number(lot.tong_kg || 0)),
        tong_tan: round3(Number(lot.tong_kg || 0) / 1000),
        trang_thai: normStatus,
      },
      sourceNgans: nganList.map((n) => ({
        ten_ngan: n.ten_ngan,
        ma_ngan: n.ma_ngan,
        loai_nl: n.loai_nl,
        nguon_goc: n.nguon_goc,
        chung_nhan: n.chung_nhan,
        ngay_bd: n.ngay_bd,
      })),
      ...(ctx.canQualityView
        ? {
            qc: latestQc
              ? {
                  ngay_kn: latestQc.ngay_kn,
                  pkn: latestQc.pkn,
                  tieu_chuan: latestQc.tieu_chuan,
                  dat_hang: latestQc.dat_hang,
                  trang_thai: QUALITY_STATUS[latestQc.trang_thai || ""]?.label || latestQc.trang_thai,
                }
              : null,
          }
        : {}),
      ...(ctx.canWarehouseView || ctx.canProductView
        ? {
            warehousePlacements: cleanActivePlaces,
          }
        : {}),
      ...(ctx.canExportView ? { exportOrders: matchedOrders } : {}),
    },
    cards: [
      {
        id: `trace-${lot.id}`,
        title: `Truy xuất 360° lô ${lot.ma_lo}`,
        kpiLabel: `${lot.loai_csr || "—"} · ${fmtTon(Number(lot.tong_kg || 0))} tấn · ${normStatus}`,
        totalCount: chainItems.length,
        items: chainItems,
        moreHref: "/dashboard/product",
        moreLabel: "Mở phân hệ Thành phẩm",
      },
    ],
    quickActions: [{ type: "link", label: "Mở Thành phẩm", href: "/dashboard/product" }],
  }
}

// ─── Dispatcher ──────────────────────────────────────────────────────────────

export async function executeProductExportTool(
  ctx: AssistantActorContext,
  toolName: string,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  switch (toolName) {
    case "query_finished_lots":
      return handleQueryFinishedLots(ctx, args)
    case "query_finished_warehouse":
      return handleQueryFinishedWarehouse(ctx, args)
    case "query_export_orders":
      return handleQueryExportOrders(ctx, args)
    case "query_lot_traceability":
      return handleQueryLotTraceability(ctx, args)
    default:
      return {
        toolName,
        modelResponse: { error: `Công cụ thành phẩm/xuất kho không tồn tại: ${toolName}` },
        cards: [],
        quickActions: [],
      }
  }
}
