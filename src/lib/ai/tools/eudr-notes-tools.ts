// Domain Tools: Giai đoạn 9 — Bản đồ lô & EUDR (map, eudr) & Ghi chú nhanh (notes).
// Tuân thủ Rule 33, Rule 34 & AGENTS.md:
// - Bản đồ lô / EUDR: ưu tiên forest_plots + forest_plot_code_aliases từ DB, ghép thêm thuộc tính từ
//   public/geojson/Lo cao su - 2026_Full.geojson theo mã `Ten` để đủ giống, năm trồng, năm mở cạo, đội nhỏ, tổng cây KK, mặt cạo.
// - Truy xuất EUDR đơn hàng: dùng trực tiếp traceExportOrderGeoChain() (src/lib/eudr-trace.ts) để đảm bảo kết quả khớp 100% với màn EUDR & cổng khách hàng.
// - Ghi chú nhanh: CHỈ đọc ghi chú do chính ctx.actor.userId tạo HOẶC được chia sẻ cho ctx.actor.userId (operation_note_shares) — bảo vệ tuyệt đối quyền riêng tư ghi chú cá nhân.

import { promises as fs } from "fs"
import path from "path"
import type { FeatureCollection } from "geojson"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import {
  buildStaticPlotFeatureMap,
  parseFiniteNumber,
  type EudrPlotProperties,
  type ForestPlotCodeAliasRow,
  type ForestPlotRow,
} from "@/lib/eudr-plot-merge"
import { traceExportOrderGeoChain, type TraceOrderAssignment } from "@/lib/eudr-trace"
import { EXPORT_STATUS, type StatusTone } from "@/app/dashboard/_components/doc-ui/status-registry"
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
  type AssistantActorContext,
  type ToolExecutionOutput,
} from "./shared"

const CHUNK = 200

export const EUDR_NOTES_TOOL_NAMES = new Set<string>([
  "query_forest_plots",
  "query_eudr_order_trace",
  "query_operation_notes",
])

// ─── Function Declarations ───────────────────────────────────────────────────

export function getEudrNotesFunctionDeclarations(
  ctx: AssistantActorContext,
): Array<Record<string, unknown>> {
  const decls: Array<Record<string, unknown>> = []

  if (ctx.canMapView || ctx.canEudrView) {
    decls.push({
      name: "query_forest_plots",
      description:
        "Tra cứu, thống kê và xuất Excel danh mục lô vườn cao su (forest_plots + forest_plot_code_aliases + ghép thuộc tính chuẩn GeoJSON 2026: diện tích ha, đội, đội nhỏ, giống, năm trồng, năm mở cạo, tổng số cây kiểm kê, mặt cạo). Không mở cho khách hàng.",
      parameters: {
        type: "OBJECT",
        properties: {
          keyword: {
            type: "STRING",
            description: "Mã lô vườn (vd: B5, C14, G13Đ), đội nhỏ (vd: 1.5), nông trường hoặc giống cao su (vd: PB 260, RRIM 600).",
          },
          doi: {
            type: "INTEGER",
            description: "Số đội nông trường (1 đến 12).",
          },
          nam_trong: {
            type: "INTEGER",
            description: "Năm trồng cây (vd: 2012, 2015).",
          },
          chung_nhan: {
            type: "STRING",
            description: "Từ khóa chứng nhận / hạng đất / phương pháp nếu cần lọc.",
          },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu người dùng muốn xuất danh sách lô vườn ra Excel (.xlsx).",
          },
        },
      },
    })
  }

  if (ctx.canEudrView && ctx.canExportView) {
    decls.push({
      name: "query_eudr_order_trace",
      description:
        "Truy xuất chuỗi EUDR đầy đủ cho 1 đơn hàng xuất khẩu: export_orders -> lots -> ngans -> chuyến điều xe -> dispatch_delivery_points -> forest_plots. Trả tổng số lô thành phẩm, số ngăn, số điểm giao nhận, tổng số lô vườn nguồn, tổng diện tích (ha), trạng thái hồ sơ/file EUDR đính kèm và phát hiện mã lô mất/chưa ánh xạ hình học.",
      parameters: {
        type: "OBJECT",
        properties: {
          ma_don: {
            type: "STRING",
            description: "Mã đơn hàng xuất khẩu (vd: XH-2026-001).",
          },
          so_hop_dong: {
            type: "STRING",
            description: "Số hợp đồng hoặc số thông báo / số hóa đơn của đơn hàng.",
          },
          customer_keyword: {
            type: "STRING",
            description: "Mã hoặc tên khách hàng xuất khẩu.",
          },
        },
      },
    })
  }

  if (ctx.canNotesView) {
    decls.push({
      name: "query_operation_notes",
      description:
        "Tra cứu Ghi chú nhanh vận hành (operation_notes + operation_note_shares) theo từ khóa và khoảng ngày. Bảo mật tuyệt đối: chỉ đọc ghi chú do chính người dùng tạo hoặc được chia sẻ trực tiếp cho người dùng.",
      parameters: {
        type: "OBJECT",
        properties: {
          keyword: {
            type: "STRING",
            description: "Từ khóa tìm trong nội dung ghi chú hoặc tên tệp đính kèm.",
          },
          from_date: { type: "STRING", description: "Ngày xảy ra bắt đầu YYYY-MM-DD." },
          to_date: { type: "STRING", description: "Ngày xảy ra kết thúc YYYY-MM-DD." },
        },
      },
    })
  }

  return decls
}

// ─── Shared Helpers ──────────────────────────────────────────────────────────

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

let staticGeoPromise: Promise<Map<string, EudrPlotProperties>> | null = null

async function loadStaticPlotPropsMap(): Promise<Map<string, EudrPlotProperties>> {
  if (!staticGeoPromise) {
    staticGeoPromise = (async () => {
      try {
        const filePath = path.join(process.cwd(), "public", "geojson", "Lo cao su - 2026_Full.geojson")
        const raw = await fs.readFile(filePath, "utf-8")
        const fc = JSON.parse(raw) as FeatureCollection
        const featMap = buildStaticPlotFeatureMap(fc)
        const out = new Map<string, EudrPlotProperties>()
        for (const [k, feat] of featMap.entries()) {
          if (feat.properties && typeof feat.properties === "object") {
            out.set(k, feat.properties as EudrPlotProperties)
          }
        }
        return out
      } catch {
        return new Map<string, EudrPlotProperties>()
      }
    })()
  }
  return staticGeoPromise
}

// ─── Tool 1: query_forest_plots ──────────────────────────────────────────────

async function handleQueryForestPlots(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canMapView && !ctx.canEudrView) {
    return {
      toolName: "query_forest_plots",
      modelResponse: { error: "Tài khoản không có quyền truy cập Bản đồ lô & EUDR." },
      cards: [],
      quickActions: [],
    }
  }

  const keyword = sanitizeStr(args.keyword, 100)
  const rawDoi = Number(args.doi)
  const doiFilter = Number.isInteger(rawDoi) && rawDoi >= 1 && rawDoi <= 12 ? rawDoi : null
  const rawNamTrong = Number(args.nam_trong)
  const namTrongFilter = Number.isInteger(rawNamTrong) && rawNamTrong >= 1980 && rawNamTrong <= 2100 ? rawNamTrong : null
  const chungNhanFilter = sanitizeStr(args.chung_nhan, 60)
  const wantsExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const fid = ctx.actor.factoryId

  const [dbPlots, aliases, staticPropsMap] = await Promise.all([
    fetchAllPaginated<Omit<ForestPlotRow, "geometry"> & { id: string; is_active?: boolean | null }>(() =>
      sb
        .from("forest_plots")
        .select("id, ten, ma_lo_full, nong_truong, doi, giong, dien_tich_ha, nam_trong, nam_cao_up, is_active")
        .eq("factory_id", fid)
        .eq("is_active", true)
        .order("doi", { ascending: true })
        .order("ten", { ascending: true }),
    ),
    fetchAllPaginated<ForestPlotCodeAliasRow>(() =>
      sb
        .from("forest_plot_code_aliases")
        .select("alias_ten, canonical_ten")
        .eq("factory_id", fid)
        .eq("is_active", true),
    ).catch(() => [] as ForestPlotCodeAliasRow[]),
    loadStaticPlotPropsMap(),
  ])

  const aliasesByCanonical = new Map<string, string[]>()
  for (const a of aliases) {
    const arr = aliasesByCanonical.get(a.canonical_ten) || []
    arr.push(a.alias_ten)
    aliasesByCanonical.set(a.canonical_ten, arr)
  }

  type EnrichedPlot = {
    id: string
    ten: string
    maLoFull: string
    nongTruong: string
    doi: number | null
    doiNho: string
    giong: string
    dienTichHa: number
    namTrong: number | null
    namMoCao: number | null
    tongCayKk: number | null
    matCao: string
    hangDat: string
    aliases: string[]
  }

  const kwNorm = normalizeVi(keyword)
  const cnNorm = normalizeVi(chungNhanFilter)

  const matched: EnrichedPlot[] = []
  for (const p of dbPlots) {
    const sp = staticPropsMap.get(p.ten) || null
    const doi = p.doi ?? parseFiniteNumber(sp?.Doi_2026)
    const namTrong = p.nam_trong ?? parseFiniteNumber(sp?.Nam_trong)
    const namMoCao = p.nam_cao_up ?? parseFiniteNumber(sp?.Nam_mo_cao)
    const dienTichHa = Number(p.dien_tich_ha ?? parseFiniteNumber(sp?.Dtich2026_ha) ?? 0) || 0
    const giong = (p.giong || (typeof sp?.Giong === "string" ? sp.Giong : "") || "").trim()
    const nongTruong = (p.nong_truong || (typeof sp?.Nong_truong === "string" ? sp.Nong_truong : "") || "").trim()
    const doiNho = (typeof sp?.Doi_nho === "string" ? sp.Doi_nho : "").trim()
    const tongCayKk = parseFiniteNumber(sp?.Tong_so_cay_KK)
    const matCao = (typeof sp?.Mat_cao_2026 === "string" ? sp.Mat_cao_2026 : "").trim()
    const hangDat = (typeof sp?.Hang_dat === "string" ? sp.Hang_dat : "").trim()
    const maLoFull = (p.ma_lo_full || (typeof sp?.Ma_lo_2026 === "string" ? sp.Ma_lo_2026 : "") || "").trim()
    const plotAliases = aliasesByCanonical.get(p.ten) || []

    if (doiFilter !== null && doi !== doiFilter) continue
    if (namTrongFilter !== null && namTrong !== namTrongFilter) continue

    if (kwNorm) {
      const hay = normalizeVi(
        [p.ten, maLoFull, nongTruong, doi != null ? `doi ${doi}` : "", doiNho, giong, matCao, ...plotAliases].join(" "),
      )
      if (!hay.includes(kwNorm)) continue
    }
    if (cnNorm) {
      const hayCn = normalizeVi(`${hangDat} ${nongTruong} ${matCao} ${String(sp?.Phuong_phap || "")}`)
      if (!hayCn.includes(cnNorm)) continue
    }

    matched.push({
      id: p.id,
      ten: p.ten,
      maLoFull,
      nongTruong,
      doi,
      doiNho,
      giong,
      dienTichHa: round2(dienTichHa),
      namTrong,
      namMoCao,
      tongCayKk,
      matCao,
      hangDat,
      aliases: plotAliases,
    })
  }

  const totalAreaHa = round2(matched.reduce((s, p) => s + p.dienTichHa, 0))
  const totalTrees = matched.reduce((s, p) => s + (p.tongCayKk || 0), 0)

  // Tổng hợp theo đội
  const byDoiMap = new Map<string, { doi: string; plot_count: number; area_ha: number; trees: number }>()
  const byGiongMap = new Map<string, { giong: string; plot_count: number; area_ha: number }>()
  for (const p of matched) {
    const dKey = p.doi != null ? `Đội ${p.doi}` : "Chưa gán đội"
    const dCur = byDoiMap.get(dKey) || { doi: dKey, plot_count: 0, area_ha: 0, trees: 0 }
    dCur.plot_count += 1
    dCur.area_ha = round2(dCur.area_ha + p.dienTichHa)
    dCur.trees += p.tongCayKk || 0
    byDoiMap.set(dKey, dCur)

    const gKey = p.giong || "Chưa rõ giống"
    const gCur = byGiongMap.get(gKey) || { giong: gKey, plot_count: 0, area_ha: 0 }
    gCur.plot_count += 1
    gCur.area_ha = round2(gCur.area_ha + p.dienTichHa)
    byGiongMap.set(gKey, gCur)
  }

  const byDoi = Array.from(byDoiMap.values()).sort((a, b) => {
    const na = Number.parseInt(a.doi.replace(/\D/g, ""), 10) || 999
    const nb = Number.parseInt(b.doi.replace(/\D/g, ""), 10) || 999
    return na - nb
  })
  const byGiong = Array.from(byGiongMap.values()).sort((a, b) => b.area_ha - a.area_ha)

  const cards: AssistantCard[] = []
  if (matched.length > 0) {
    const items: AssistantCardItem[] = matched.slice(0, 15).map((p) => ({
      id: p.id,
      code: p.ten,
      title: `${p.maLoFull || p.ten}${p.giong ? ` — Giống ${p.giong}` : ""}`,
      subtitle: [
        `${p.dienTichHa.toLocaleString("vi-VN")} ha`,
        p.doi != null ? `Đội ${p.doi}${p.doiNho ? ` (${p.doiNho})` : ""}` : "",
        p.namTrong ? `Trồng ${p.namTrong}` : "",
        p.namMoCao ? `Mở cạo ${p.namMoCao}` : "",
        p.tongCayKk ? `${p.tongCayKk.toLocaleString("vi-VN")} cây` : "",
      ]
        .filter(Boolean)
        .join(" · "),
      department: p.nongTruong || (p.doi != null ? `Đội ${p.doi}` : null),
      statusLabel: `${p.dienTichHa} ha`,
      statusTone: "valid",
      href: "/dashboard/map",
      extraBadges: p.aliases.length > 0 ? [{ label: `Bí danh: ${p.aliases.join(", ")}`, tone: "info" }] : undefined,
    }))
    cards.push({
      id: "forest-plots",
      title: "Danh mục lô vườn cao su",
      kpiLabel: `${matched.length} lô · ${totalAreaHa.toLocaleString("vi-VN")} ha`,
      totalCount: matched.length,
      items,
      moreHref: "/dashboard/map",
      moreLabel: "Mở Bản đồ lô",
    })
  }

  let excelAction: AssistantExcelAction | null = null
  if (wantsExcel && matched.length > 0) {
    const sumCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "doi", header: "Đội", width: 16 },
      { key: "plot_count", header: "Số lô vườn", width: 13, align: "right", numFmt: "#,##0" },
      { key: "area_ha", header: "Tổng diện tích (ha)", width: 18, align: "right", numFmt: "#,##0.00" },
      { key: "trees", header: "Tổng cây KK", width: 15, align: "right", numFmt: "#,##0" },
    ]
    const detailCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "ten", header: "Mã lô (Ten)", width: 13, align: "center" },
      { key: "ma_lo_full", header: "Mã lô đầy đủ", width: 20 },
      { key: "nong_truong", header: "Nông trường", width: 14 },
      { key: "doi", header: "Đội", width: 9, align: "center" },
      { key: "doi_nho", header: "Đội nhỏ", width: 10, align: "center" },
      { key: "giong", header: "Giống", width: 14 },
      { key: "dien_tich_ha", header: "Diện tích (ha)", width: 14, align: "right", numFmt: "#,##0.00" },
      { key: "nam_trong", header: "Năm trồng", width: 11, align: "center" },
      { key: "nam_mo_cao", header: "Năm mở cạo", width: 12, align: "center" },
      { key: "tong_cay", header: "Tổng cây KK", width: 13, align: "right", numFmt: "#,##0" },
      { key: "mat_cao", header: "Mặt cạo", width: 14 },
      { key: "aliases", header: "Bí danh mã lô", width: 16 },
    ]

    const fileSuffix = sanitizeFileSegment([doiFilter ? `Doi_${doiFilter}` : "", namTrongFilter ? `Nam_${namTrongFilter}` : "", keyword].filter(Boolean).join("_") || "Tat_ca")
    excelAction = buildSignedExcelAction(ctx, {
      label: `Xuất Excel danh sách lô vườn (${matched.length} lô / ${totalAreaHa} ha)`,
      spec: {
        fileName: `Danh_sach_lo_vuon_${fileSuffix}.xlsx`,
        sheets: [
          {
            name: "Tong hop theo doi",
            title: "TỔNG HỢP LÔ VƯỜN CAO SU THEO ĐỘI",
            subtitle: `${matched.length} lô · ${totalAreaHa.toLocaleString("vi-VN")} ha`,
            columns: sumCols,
            rows: byDoi.map((d, i) => ({ stt: i + 1, ...d })),
            totalsRow: { stt: "", doi: "TỔNG CỘNG", plot_count: matched.length, area_ha: totalAreaHa, trees: totalTrees },
          },
          {
            name: "Chi tiet lo vuon",
            title: "CHI TIẾT DANH MỤC LÔ VƯỜN CAO SU",
            subtitle: `${matched.length} lô`,
            columns: detailCols,
            rows: matched.map((p, i) => ({
              stt: i + 1,
              ten: p.ten,
              ma_lo_full: p.maLoFull,
              nong_truong: p.nongTruong,
              doi: p.doi != null ? `Đội ${p.doi}` : "",
              doi_nho: p.doiNho,
              giong: p.giong,
              dien_tich_ha: p.dienTichHa,
              nam_trong: p.namTrong,
              nam_mo_cao: p.namMoCao,
              tong_cay: p.tongCayKk,
              mat_cao: p.matCao,
              aliases: p.aliases.join(", "),
            })),
            totalsRow: { stt: "", ten: "TỔNG CỘNG", dien_tich_ha: totalAreaHa, tong_cay: totalTrees },
          },
        ],
      },
    })
  }

  return {
    toolName: "query_forest_plots",
    modelResponse: {
      filters: { keyword: keyword || null, doi: doiFilter, nam_trong: namTrongFilter, chung_nhan: chungNhanFilter || null },
      summary: {
        total_plots: matched.length,
        total_area_ha: totalAreaHa,
        total_trees_kk: totalTrees,
        by_doi: byDoi,
        top_giong: byGiong.slice(0, 10),
      },
      plots_sample: matched.slice(0, 25).map((p) => ({
        ten: p.ten,
        ma_lo_full: p.maLoFull || null,
        doi: p.doi,
        doi_nho: p.doiNho || null,
        giong: p.giong || null,
        dien_tich_ha: p.dienTichHa,
        nam_trong: p.namTrong,
        nam_mo_cao: p.namMoCao,
        tong_cay_kk: p.tongCayKk,
        aliases: p.aliases,
      })),
      excel_exported: Boolean(excelAction),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở Bản đồ lô", href: "/dashboard/map" }],
  }
}

// ─── Tool 2: query_eudr_order_trace ──────────────────────────────────────────

type ExportOrderEudrRow = {
  id: string
  factory_id: string
  ma_don: string
  ngay: string | null
  so_hop_dong: string | null
  so_thong_bao: string | null
  so_hoa_don: string | null
  chung_loai: string | null
  trang_thai: string | null
  tong_banh: number | null
  assignments: TraceOrderAssignment[] | null
  files: unknown
  customers: { ma_kh?: string | null; ten_kh_en?: string | null; quoc_gia?: string | null } | Array<{ ma_kh?: string | null; ten_kh_en?: string | null; quoc_gia?: string | null }> | null
}

function countOrderFiles(raw: unknown): Array<{ name: string; label?: string }> {
  if (!Array.isArray(raw)) return []
  const out: Array<{ name: string; label?: string }> = []
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) {
      out.push({ name: item.trim() })
    } else if (item && typeof item === "object") {
      const obj = item as Record<string, unknown>
      const name = String(obj.name || obj.fileName || obj.filename || obj.path || "").trim()
      const label = typeof obj.label === "string" ? obj.label : typeof obj.type === "string" ? obj.type : undefined
      if (name) out.push({ name, label })
    }
  }
  return out
}

async function handleQueryEudrOrderTrace(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canEudrView || !ctx.canExportView) {
    return {
      toolName: "query_eudr_order_trace",
      modelResponse: { error: "Bạn cần quyền truy cập EUDR và Xuất hàng (export.view) để truy xuất đơn hàng EUDR." },
      cards: [],
      quickActions: [],
    }
  }

  const maDon = sanitizeStr(args.ma_don, 80)
  const soHopDong = sanitizeStr(args.so_hop_dong, 80)
  const customerKw = sanitizeStr(args.customer_keyword, 80)

  const sb = getSupabaseAdmin()
  const fid = ctx.actor.factoryId

  const orders = await fetchAllPaginated<ExportOrderEudrRow>(() =>
    sb
      .from("export_orders")
      .select(
        "id, factory_id, ma_don, ngay, so_hop_dong, so_thong_bao, so_hoa_don, chung_loai, trang_thai, tong_banh, assignments, files, customers(ma_kh, ten_kh_en, quoc_gia)",
      )
      .eq("factory_id", fid)
      .order("ngay", { ascending: false })
      .order("id", { ascending: false }),
  )

  const maNorm = normalizeVi(maDon)
  const hdNorm = normalizeVi(soHopDong)
  const khNorm = normalizeVi(customerKw)

  const matchedOrders = orders.filter((o) => {
    const cust = Array.isArray(o.customers) ? o.customers[0] : o.customers
    if (maNorm) {
      const oMa = normalizeVi(o.ma_don || "")
      if (!(oMa === maNorm || oMa.includes(maNorm) || maNorm.includes(oMa))) return false
    }
    if (hdNorm) {
      const hdHay = normalizeVi(`${o.so_hop_dong || ""} ${o.so_thong_bao || ""} ${o.so_hoa_don || ""}`)
      if (!hdHay.includes(hdNorm)) return false
    }
    if (khNorm) {
      const khHay = normalizeVi(`${cust?.ma_kh || ""} ${cust?.ten_kh_en || ""} ${cust?.quoc_gia || ""}`)
      if (!khHay.includes(khNorm)) return false
    }
    return true
  })

  if (matchedOrders.length === 0) {
    return {
      toolName: "query_eudr_order_trace",
      modelResponse: {
        filters: { ma_don: maDon || null, so_hop_dong: soHopDong || null, customer_keyword: customerKw || null },
        found: false,
        message: "Không tìm thấy đơn hàng xuất khẩu phù hợp để truy xuất EUDR.",
      },
      cards: [],
      quickActions: [{ type: "link", label: "Mở module EUDR", href: "/dashboard/eudr" }],
    }
  }

  // Truy xuất chi tiết cho đơn khớp nhất (đơn đầu tiên / mới nhất)
  const target = matchedOrders[0]
  const cust = Array.isArray(target.customers) ? target.customers[0] : target.customers
  const trace = await traceExportOrderGeoChain(sb, {
    id: target.id,
    factory_id: fid,
    assignments: Array.isArray(target.assignments) ? target.assignments : [],
    ngay: target.ngay || undefined,
  })

  const uniquePlots = new Map<string, { ten: string; doi: string; giong: string; area_ha: number; nam_trong: string }>()
  for (const feat of trace.geoData.features) {
    const props = (feat.properties || {}) as EudrPlotProperties
    const ten = String(props.Ten || props.Ma_lo_2026 || "").trim()
    if (!ten || uniquePlots.has(ten)) continue
    const area = parseFiniteNumber(props.Dtich_lo_ha ?? props.Dtich2026_ha ?? props.Area) || 0
    uniquePlots.set(ten, {
      ten,
      doi: props.Doi_2026 != null ? `Đội ${props.Doi_2026}` : "",
      giong: typeof props.Giong === "string" ? props.Giong : "",
      area_ha: round2(area),
      nam_trong: props.Nam_trong != null ? String(props.Nam_trong) : "",
    })
  }

  const plotList = Array.from(uniquePlots.values()).sort((a, b) => a.ten.localeCompare(b.ten))
  const totalAreaHa = round2(plotList.reduce((s, p) => s + p.area_ha, 0))
  const eudrFiles = countOrderFiles(target.files)
  const certs = [...new Set(Object.values(trace.lotCertMap).filter(Boolean))]
  const statusKey = target.trang_thai || "da_phe_duyet"
  const stMeta = EXPORT_STATUS[statusKey] || { label: statusKey, tone: "valid" as StatusTone }

  const cards: AssistantCard[] = [
    {
      id: "eudr-order-trace",
      title: `Truy xuất EUDR — Đơn ${target.ma_don}`,
      kpiLabel: `${trace.traceInfo.lots} lô TP · ${plotList.length} lô vườn · ${totalAreaHa.toLocaleString("vi-VN")} ha`,
      totalCount: plotList.length,
      items: [
        {
          id: target.id,
          code: target.ma_don,
          title: `${cust?.ten_kh_en || cust?.ma_kh || "Khách hàng"} · ${target.chung_loai || ""}`,
          subtitle: `HĐ: ${target.so_hop_dong || "—"} · ${trace.traceInfo.lots} lô TP → ${trace.traceInfo.ngans} ngăn → ${trace.traceInfo.diemGn} điểm GN → ${plotList.length} lô vườn (${totalAreaHa} ha) · ${eudrFiles.length} file EUDR`,
          date: target.ngay ? fmtDateShort(target.ngay) : null,
          statusLabel: trace.lostPlots.length > 0 ? `${trace.lostPlots.length} lô thiếu hình học` : stMeta.label,
          statusTone: trace.lostPlots.length > 0 ? "warn" : stMeta.tone,
          href: "/dashboard/eudr",
          extraBadges: [
            ...(certs.length > 0 ? [{ label: certs.join(", "), tone: "info" as StatusTone }] : []),
            { label: `${eudrFiles.length} tệp EUDR`, tone: eudrFiles.length > 0 ? "valid" : "draft" },
          ],
        },
        ...plotList.slice(0, 10).map((p) => ({
          id: `plot-${p.ten}`,
          code: p.ten,
          title: `Lô vườn ${p.ten}${p.giong ? ` (${p.giong})` : ""}`,
          subtitle: [p.doi, `${p.area_ha} ha`, p.nam_trong ? `Trồng ${p.nam_trong}` : ""].filter(Boolean).join(" · "),
          statusLabel: "Đã ánh xạ",
          statusTone: "valid" as StatusTone,
          href: "/dashboard/eudr",
        })),
      ],
      moreHref: "/dashboard/eudr",
      moreLabel: "Mở màn hình EUDR / Truy xuất",
    },
  ]

  return {
    toolName: "query_eudr_order_trace",
    modelResponse: {
      found: true,
      matched_orders_count: matchedOrders.length,
      order: {
        ma_don: target.ma_don,
        ngay: target.ngay ? fmtDateShort(target.ngay) : null,
        so_hop_dong: target.so_hop_dong,
        so_hoa_don: target.so_hoa_don,
        chung_loai: target.chung_loai,
        customer: cust ? `${cust.ma_kh || ""} ${cust.ten_kh_en || ""}`.trim() : null,
        country: cust?.quoc_gia || null,
        trang_thai: stMeta.label,
        certifications: certs,
      },
      trace_summary: {
        lots_count: trace.traceInfo.lots,
        ngans_count: trace.traceInfo.ngans,
        dispatch_trips_matched: trace.traceInfo.matchedRows,
        delivery_points_count: trace.traceInfo.diemGn,
        delivery_points: trace.diemGn.slice(0, 20),
        forest_plots_count: plotList.length,
        geojson_features_count: trace.traceInfo.features,
        total_area_ha: totalAreaHa,
        lost_or_unmapped_plots: trace.lostPlots,
        eudr_files_count: eudrFiles.length,
        eudr_files: eudrFiles.slice(0, 10).map((f) => f.name),
      },
      plots_sample: plotList.slice(0, 25),
    },
    cards,
    quickActions: [{ type: "link", label: "Mở module EUDR", href: "/dashboard/eudr" }],
  }
}

// ─── Tool 3: query_operation_notes ───────────────────────────────────────────

type OperationNoteDbRow = {
  id: string
  noi_dung: string
  ngay_xay_ra: string
  image_urls: string[] | null
  attachments: Array<{ name?: string; size?: number; type?: string }> | null
  created_by: string | null
  nguoi_tao: string | null
  created_at: string
}

async function handleQueryOperationNotes(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canNotesView) {
    return {
      toolName: "query_operation_notes",
      modelResponse: { error: "Bạn không có quyền xem phân hệ Ghi chú nhanh (notes.view)." },
      cards: [],
      quickActions: [],
    }
  }

  const keyword = sanitizeStr(args.keyword, 100)
  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)

  const sb = getSupabaseAdmin()
  const fid = ctx.actor.factoryId
  const uid = ctx.actor.userId

  // Bảo mật tuyệt đối ghi chú cá nhân: CHỈ lấy ghi chú do chính user tạo HOẶC được chia sẻ cho user
  const [ownNotes, shareRows] = await Promise.all([
    fetchAllPaginated<OperationNoteDbRow>(() => {
      let q = sb
        .from("operation_notes")
        .select("*")
        .eq("factory_id", fid)
        .eq("created_by", uid)
        .order("ngay_xay_ra", { ascending: false })
        .order("created_at", { ascending: false })
      if (fromDate) q = q.gte("ngay_xay_ra", fromDate)
      if (toDate) q = q.lte("ngay_xay_ra", toDate)
      return q
    }),
    fetchAllPaginated<{ note_id: string }>(() =>
      sb
        .from("operation_note_shares")
        .select("note_id")
        .eq("factory_id", fid)
        .eq("shared_with_user_id", uid),
    ).catch(() => [] as Array<{ note_id: string }>),
  ])

  const ownIdSet = new Set(ownNotes.map((n) => n.id))
  const sharedIds = [...new Set(shareRows.map((s) => s.note_id).filter((id) => !ownIdSet.has(id)))]
  const sharedNotes: OperationNoteDbRow[] = []

  for (let i = 0; i < sharedIds.length; i += CHUNK) {
    const chunk = sharedIds.slice(i, i + CHUNK)
    let q = sb
      .from("operation_notes")
      .select("*")
      .eq("factory_id", fid)
      .in("id", chunk)
      .order("ngay_xay_ra", { ascending: false })
    if (fromDate) q = q.gte("ngay_xay_ra", fromDate)
    if (toDate) q = q.lte("ngay_xay_ra", toDate)
    const { data, error } = await q
    if (error) throw error
    sharedNotes.push(...((data || []) as OperationNoteDbRow[]))
  }

  const combined = [
    ...ownNotes.map((n) => ({ note: n, ownership: "own" as const })),
    ...sharedNotes.map((n) => ({ note: n, ownership: "shared" as const })),
  ].sort(
    (a, b) =>
      (b.note.ngay_xay_ra || "").localeCompare(a.note.ngay_xay_ra || "") ||
      (b.note.created_at || "").localeCompare(a.note.created_at || ""),
  )

  const kwNorm = normalizeVi(keyword)
  const matched = kwNorm
    ? combined.filter(({ note }) => {
        const attNames = Array.isArray(note.attachments)
          ? note.attachments.map((a) => a?.name || "").join(" ")
          : ""
        const hay = normalizeVi(`${note.noi_dung} ${note.nguoi_tao || ""} ${attNames}`)
        return hay.includes(kwNorm)
      })
    : combined

  const cards: AssistantCard[] = []
  if (matched.length > 0) {
    cards.push({
      id: "operation-notes",
      title: "Ghi chú nhanh (Của tôi & Được chia sẻ)",
      kpiLabel: `${matched.length} ghi chú`,
      totalCount: matched.length,
      items: matched.slice(0, 15).map(({ note, ownership }) => {
        const imgCount = Array.isArray(note.image_urls) ? note.image_urls.length : 0
        const attCount = Array.isArray(note.attachments) ? note.attachments.length : 0
        const preview = note.noi_dung.length > 110 ? `${note.noi_dung.slice(0, 110)}…` : note.noi_dung
        const extraBadges: Array<{ label: string; tone?: StatusTone }> = []
        if (imgCount > 0) extraBadges.push({ label: `${imgCount} ảnh`, tone: "info" })
        if (attCount > 0) extraBadges.push({ label: `${attCount} tệp`, tone: "accent" })
        return {
          id: note.id,
          code: fmtDateShort(note.ngay_xay_ra),
          title: preview,
          subtitle: ownership === "own" ? "Ghi chú của tôi" : `Chia sẻ bởi: ${note.nguoi_tao || "Đồng nghiệp"}`,
          date: fmtDateShort(note.ngay_xay_ra),
          statusLabel: ownership === "own" ? "Của tôi" : "Được chia sẻ",
          statusTone: ownership === "own" ? "valid" : "info",
          href: "/dashboard/notes",
          extraBadges,
        }
      }),
      moreHref: "/dashboard/notes",
      moreLabel: "Mở Ghi chú nhanh",
    })
  }

  return {
    toolName: "query_operation_notes",
    modelResponse: {
      scope: "own_and_shared_only",
      filters: { keyword: keyword || null, from_date: fromDate || null, to_date: toDate || null },
      summary: {
        total_notes: matched.length,
        own_notes: matched.filter((x) => x.ownership === "own").length,
        shared_notes: matched.filter((x) => x.ownership === "shared").length,
      },
      notes_sample: matched.slice(0, 20).map(({ note, ownership }) => ({
        ngay_xay_ra: fmtDateShort(note.ngay_xay_ra),
        ownership,
        nguoi_tao: note.nguoi_tao || null,
        noi_dung: note.noi_dung.slice(0, 300),
        image_count: Array.isArray(note.image_urls) ? note.image_urls.length : 0,
        attachments: Array.isArray(note.attachments) ? note.attachments.map((a) => a?.name).filter(Boolean) : [],
      })),
    },
    cards,
    quickActions: [{ type: "link", label: "Mở Ghi chú nhanh", href: "/dashboard/notes" }],
  }
}

// ─── Dispatcher ──────────────────────────────────────────────────────────────

export async function executeEudrNotesTool(
  ctx: AssistantActorContext,
  toolName: string,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  switch (toolName) {
    case "query_forest_plots":
      return handleQueryForestPlots(ctx, args)
    case "query_eudr_order_trace":
      return handleQueryEudrOrderTrace(ctx, args)
    case "query_operation_notes":
      return handleQueryOperationNotes(ctx, args)
    default:
      return {
        toolName,
        modelResponse: { error: `Công cụ EUDR/Ghi chú không tồn tại: ${toolName}` },
        cards: [],
        quickActions: [],
      }
  }
}
