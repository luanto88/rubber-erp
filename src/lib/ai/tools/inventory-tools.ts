// Domain Tools: Module Quản lý kho vật tư / Hóa chất / Dầu (GĐ 3).
// Tuân thủ Rule 33: Zero Hallucination, Zero Raw SQL, Strict Permission Parity, Read-Only mặc định.
// Quy tắc nghiệp vụ bất biến:
// - Tổng hợp sử dụng dầu/vật tư mặc định gộp xuất kho thật (`inventory_stock_movements`) + dữ liệu lịch sử
//   (`inventory_legacy_movements`) bằng `mergeRealAndLegacy` (không cộng trùng) và loại bỏ phiếu điều chỉnh tồn
//   (`loadAdjustmentDocumentIds`), đồng thời đọc Mẫu báo cáo ngày 12B / 55-BC (`inventory_daily_report_templates`)
//   để nhận diện chính xác nhóm mã dầu/vật tư.

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { loadAdjustmentDocumentIds } from "@/lib/inventory-adjustment"
import { mergeRealAndLegacy, type DayQty } from "@/lib/inventory-daily-report/compute"
import type { DailyReportConfig, DailyReportKieu } from "@/lib/inventory-daily-report/types"
import { INVENTORY_STATUS, type StatusTone } from "@/app/dashboard/_components/doc-ui/status-registry"
import type {
  AssistantCard,
  AssistantCardItem,
  AssistantExcelAction,
  AssistantQuickAction,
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
  scoreHybridKeywordMatch,
  type AssistantActorContext,
  type ToolExecutionOutput,
} from "./shared"

const CHUNK = 200
const VALID_USAGE_GROUP = new Set(["month", "item", "warehouse", "day"])
const VALID_DOC_TYPE = new Set(["import", "export", "transfer"])
const VALID_DOC_STATUS = new Set(["draft", "cho_duyet", "posted", "cancelled"])

const DOC_TYPE_LABEL: Record<string, string> = {
  import: "Phiếu nhập kho",
  export: "Phiếu xuất kho",
  transfer: "Phiếu chuyển kho",
}

const USAGE_GENERIC_WORDS = new Set([
  "dau",
  "nhien",
  "lieu",
  "vat",
  "tu",
  "hoa",
  "chat",
  "su",
  "dung",
  "cap",
  "cho",
  "tong",
  "hop",
  "bao",
  "cao",
  "xuat",
  "kho",
  "nam",
  "thang",
  "tieu",
  "hao",
  "luong",
  "cac",
  "loai",
  "cua",
  "trong",
])

export const INVENTORY_TOOL_NAMES = new Set<string>([
  "query_inventory_usage",
  "query_inventory_stock",
  "query_inventory_documents",
])

// ─── Declarations ────────────────────────────────────────────────────────────

export function getInventoryFunctionDeclarations(
  ctx: AssistantActorContext,
): Array<Record<string, unknown>> {
  if (!ctx.canInventoryView) return []

  return [
    {
      name: "query_inventory_usage",
      description:
        "Tổng hợp và xuất Excel (2 sheet: Tổng hợp + Chi tiết phát sinh xuất kho) lượng dầu, hóa chất, vật tư đã xuất/sử dụng trong kỳ. Tự động nhận diện nhóm mã chuẩn theo Mẫu báo cáo ngày 12B / 55-BC (VD: 'dầu xe xúc sản xuất', 'xe vận chuyển', 'xe nâng', 'Acid Formic') và gộp chuẩn dữ liệu xuất kho thật + dữ liệu lịch sử (không cộng trùng). Phù hợp câu hỏi như: 'Tổng hợp dầu sử dụng cho xe xúc sản xuất năm 2026'.",
      parameters: {
        type: "OBJECT",
        properties: {
          item_or_group_keyword: {
            type: "STRING",
            description:
              "Tên nhóm báo cáo, tên vật tư, mã vật tư hoặc tên thiết bị (vd: 'dầu xe xúc sản xuất', 'DOXU12', 'Acid Formic', 'dầu').",
          },
          warehouse_code: {
            type: "STRING",
            description: "Mã kho hoặc tên kho (vd: KDDX, KDMT, KA, KB).",
          },
          from_date: { type: "STRING", description: "Ngày bắt đầu YYYY-MM-DD." },
          to_date: { type: "STRING", description: "Ngày kết thúc YYYY-MM-DD." },
          group_by: {
            type: "STRING",
            enum: ["month", "item", "warehouse", "day"],
            description:
              "Chiều tổng hợp: month (theo tháng), item (theo mã vật tư), warehouse (theo kho), day (theo ngày). Mặc định: month khi tra cứu dài ngày/cả năm, ngược lại item.",
          },
          include_legacy: {
            type: "BOOLEAN",
            description: "Có gộp dữ liệu xuất kho lịch sử hay không (mặc định true).",
          },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu người dùng muốn tạo/tải file Excel (.xlsx) tổng hợp.",
          },
        },
      },
    },
    {
      name: "query_inventory_stock",
      description:
        "Tra cứu tồn kho vật tư / hóa chất / bồn dầu hiện tại (inventory_stock_balances, inventory_oil_stock_pools, inventory_lot_balances). Hỗ trợ lọc vật tư sắp hết dưới định mức tối thiểu (only_low_stock) và lô sắp hết hạn sử dụng (expiring_within_days).",
      parameters: {
        type: "OBJECT",
        properties: {
          warehouse_code: {
            type: "STRING",
            description: "Mã kho hoặc tên kho (vd: KA, KB, KDDX, KDMT).",
          },
          keyword: {
            type: "STRING",
            description: "Từ khóa tìm theo mã vật tư, tên vật tư, quy cách, thiết bị hoặc nhóm vật tư.",
          },
          only_low_stock: {
            type: "BOOLEAN",
            description: "True nếu chỉ lấy vật tư đang tồn dưới mức tối thiểu (on_hand < min_stock).",
          },
          expiring_within_days: {
            type: "NUMBER",
            description: "Số ngày tới hạn (vd: 30, 60, 90) để lọc các lô vật tư/hóa chất sắp hết hạn hoặc đã hết hạn.",
          },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu muốn xuất file Excel (.xlsx) bảng tồn kho.",
          },
        },
      },
    },
    {
      name: "query_inventory_documents",
      description:
        "Lọc, đếm và xuất Excel danh sách phiếu nhập kho, phiếu xuất kho, phiếu chuyển kho (inventory_documents + inventory_document_lines).",
      parameters: {
        type: "OBJECT",
        properties: {
          document_type: {
            type: "STRING",
            enum: ["import", "export", "transfer"],
            description: "Loại phiếu: import (Nhập kho), export (Xuất kho), transfer (Chuyển kho).",
          },
          warehouse_code: {
            type: "STRING",
            description: "Mã kho hoặc tên kho liên quan (kho nguồn hoặc kho đích).",
          },
          status: {
            type: "STRING",
            enum: ["draft", "cho_duyet", "posted", "cancelled"],
            description: "Trạng thái phiếu: draft (Nháp), cho_duyet (Đã ghi sổ nhưng chờ BGD duyệt), posted (Đã ghi sổ), cancelled (Đã hủy).",
          },
          from_date: { type: "STRING", description: "Ngày chứng từ bắt đầu YYYY-MM-DD." },
          to_date: { type: "STRING", description: "Ngày chứng từ kết thúc YYYY-MM-DD." },
          keyword: {
            type: "STRING",
            description: "Từ khóa tìm theo số phiếu, người nhận/giao, ghi chú, hoặc mã/tên vật tư trong phiếu.",
          },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu muốn xuất file Excel (.xlsx) danh sách phiếu kho.",
          },
        },
      },
    },
  ]
}

// ─── Shared Catalog & DB Loaders ─────────────────────────────────────────────

type WarehouseRow = {
  id: string
  code: string
  name: string
  warehouse_type: string | null
  is_active: boolean | null
}

type CategoryRow = {
  id: string
  code: string
  name: string
}

type ItemRow = {
  id: string
  code: string
  name: string
  unit: string | null
  specification: string | null
  equipment_name: string | null
  manages_lot: boolean | null
  manages_expiry: boolean | null
  min_stock: number | null
  max_stock: number | null
  category_id: string | null
  default_warehouse_ids: string[] | null
  uses_shared_oil_stock: boolean | null
  is_active: boolean | null
}

type TemplateRow = {
  id: string
  code: string
  name: string
  kieu: DailyReportKieu
  config: DailyReportConfig | null
  sort_order: number | null
}

type WarehouseRuleRow = {
  item_id: string
  warehouse_id: string
  min_stock: number | null
  max_stock: number | null
  reorder_point: number | null
  safety_stock: number | null
  location_code: string | null
}

type StockBalanceRow = {
  warehouse_id: string
  item_id: string
  on_hand: number | null
  updated_at: string | null
}

type OilPoolRow = {
  warehouse_id: string
  on_hand: number | null
  updated_at: string | null
}

type LotBalanceRow = {
  warehouse_id: string
  item_id: string
  lot_no: string
  expiry_date: string | null
  on_hand: number | null
}

type RealMovementRow = {
  id: string
  document_id: string | null
  warehouse_id: string
  item_id: string
  quantity_out: number | string | null
  movement_date: string
}

type LegacyMovementRow = {
  id: string
  ngay: string
  item_id: string
  item_code: string | null
  quantity: number | string | null
  ma_nx: string | null
  warehouse_name: string | null
  nguoi_nx: string | null
  ghi_chu: string | null
}

type InventoryDocDbRow = {
  id: string
  document_type: "import" | "export" | "transfer"
  document_code: string
  document_date: string
  source_warehouse_id: string | null
  target_warehouse_id: string | null
  source_name: string | null
  recipient_name: string | null
  requester_name: string | null
  status: "draft" | "posted" | "cancelled"
  approved_at: string | null
  approved_by_name: string | null
  notes: string | null
  created_at: string | null
}

type InventoryDocLineDbRow = {
  id: string
  document_id: string
  item_id: string
  item_code: string
  item_name: string
  unit: string | null
  quantity: number | string | null
  lot_no: string | null
  expiry_date: string | null
  line_notes: string | null
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

function fmtQty(n: number): string {
  return round3(n).toLocaleString("en-US", { maximumFractionDigits: 3 })
}

function buildDateRangeLabel(fromDate: string, toDate: string): string {
  if (fromDate && toDate) return `Từ ${fmtDateShort(fromDate)} đến ${fmtDateShort(toDate)}`
  if (fromDate) return `Từ ${fmtDateShort(fromDate)}`
  if (toDate) return `Đến ${fmtDateShort(toDate)}`
  return "Toàn bộ thời gian"
}

function addDaysISO(isoDay: string, days: number): string {
  const d = new Date(`${isoDay}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function diffDaysISO(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`)
  const b = Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0
  return Math.round((b - a) / 86_400_000)
}

function enumerateMonths(fromDate: string, toDate: string): string[] {
  if (!fromDate || !toDate || fromDate > toDate) return []
  const [fy, fm] = fromDate.split("-").map(Number)
  const [ty, tm] = toDate.split("-").map(Number)
  if (!fy || !fm || !ty || !tm) return []
  const out: string[] = []
  let y = fy
  let m = fm
  while ((y < ty || (y === ty && m <= tm)) && out.length < 36) {
    out.push(`${y}-${String(m).padStart(2, "0")}`)
    m += 1
    if (m > 12) {
      m = 1
      y += 1
    }
  }
  return out
}

async function loadInventoryCatalog(factoryId: string): Promise<{
  warehouses: WarehouseRow[]
  categories: CategoryRow[]
  items: ItemRow[]
}> {
  const sb = getSupabaseAdmin()
  const [whRes, catRes, itemRes] = await Promise.all([
    sb
      .from("inventory_warehouses")
      .select("id, code, name, warehouse_type, is_active")
      .eq("factory_id", factoryId)
      .order("code"),
    sb
      .from("inventory_item_categories")
      .select("id, code, name")
      .eq("factory_id", factoryId)
      .order("code"),
    fetchAllPaginated<ItemRow>((from, to) =>
      sb
        .from("inventory_items")
        .select(
          "id, code, name, unit, specification, equipment_name, manages_lot, manages_expiry, min_stock, max_stock, category_id, default_warehouse_ids, uses_shared_oil_stock, is_active",
        )
        .eq("factory_id", factoryId)
        .or("nguon_tao.is.null,nguon_tao.neq.bao_tri_gia_cong")
        .order("code")
        .order("id")
        .range(from, to),
    ),
  ])
  if (whRes.error) throw new Error(whRes.error.message)
  if (catRes.error) throw new Error(catRes.error.message)
  return {
    warehouses: (whRes.data || []) as WarehouseRow[],
    categories: (catRes.data || []) as CategoryRow[],
    items: itemRes,
  }
}

async function loadActiveReportTemplates(factoryId: string): Promise<TemplateRow[]> {
  const sb = getSupabaseAdmin()
  try {
    const { data, error } = await sb
      .from("inventory_daily_report_templates")
      .select("id, code, name, kieu, config, sort_order")
      .eq("factory_id", factoryId)
      .eq("is_active", true)
      .in("kieu", ["dau_12b", "vt_hc"])
      .order("sort_order")
    if (error) {
      if (/inventory_daily_report_templates|does not exist|schema cache/i.test(error.message)) return []
      throw new Error(error.message)
    }
    return (data || []) as TemplateRow[]
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/inventory_daily_report_templates|does not exist|schema cache/i.test(msg)) return []
    throw err
  }
}

function resolveWarehouse(rawInput: string, warehouses: WarehouseRow[]): WarehouseRow | null {
  const raw = rawInput.trim()
  if (!raw) return null
  const upper = raw.toUpperCase().replace(/\s+/g, "")
  const byCode = warehouses.find((w) => w.code.toUpperCase() === upper)
  if (byCode) return byCode
  const norm = normalizeVi(raw)
  if (!norm) return null
  const byExactName = warehouses.find((w) => normalizeVi(w.name) === norm)
  if (byExactName) return byExactName
  const byPartial = warehouses.find((w) => {
    const wn = normalizeVi(w.name)
    return wn.includes(norm) || norm.includes(wn)
  })
  return byPartial || null
}

function stripGenericUsageWords(norm: string): string {
  return norm
    .split(/\s+/)
    .filter((t) => t.length > 0 && !USAGE_GENERIC_WORDS.has(t))
    .join(" ")
    .trim()
}

type ResolvedUsageTarget = {
  matchedLabel: string
  matchedSource: "template" | "item" | "oil_all" | "all"
  templateMatches: Array<{ templateCode: string; columnLabel: string; itemIds: string[] }>
  itemIds: string[]
}

/**
 * Nhận diện nhóm dầu/vật tư thông minh:
 * 1. Khớp tuyệt đối mã vật tư (`inventory_items.code`) → trả thẳng mã đó.
 * 2. Đối chiếu nhãn cột (`label` + `subLabel`) trong Mẫu báo cáo ngày 12B / 55-BC
 *    (`inventory_daily_report_templates`) để lấy đúng danh sách `itemIds` khớp số liệu báo cáo.
 * 3. Kết hợp đối chiếu `inventory_items` (`code`, `name`, `equipment_name`, `specification`, `category`).
 */
function resolveUsageTarget(
  keyword: string,
  templates: TemplateRow[],
  items: ItemRow[],
  categoryById: Map<string, CategoryRow>,
  warehouseFilter: WarehouseRow | null,
): ResolvedUsageTarget {
  const raw = keyword.trim()
  const activeItems = items.filter((it) => it.is_active !== false)
  const itemById = new Map(items.map((it) => [it.id, it]))

  if (!raw) {
    const scoped = warehouseFilter
      ? activeItems.filter((it) => (it.default_warehouse_ids || []).includes(warehouseFilter.id))
      : activeItems
    return {
      matchedLabel: warehouseFilter ? `${warehouseFilter.code} — ${warehouseFilter.name}` : "Toàn bộ vật tư / dầu",
      matchedSource: "all",
      templateMatches: [],
      itemIds: (scoped.length > 0 ? scoped : activeItems).map((i) => i.id),
    }
  }

  const qNorm = normalizeVi(raw)
  const qCompact = qNorm.replace(/[\s/-]+/g, "")
  const coreNorm = stripGenericUsageWords(qNorm)
  const mentionsOil = /\b(dau|nhien lieu|do)\b/.test(qNorm) || qNorm.startsWith("do")
  const mentionsBiomass = qNorm.includes("biomass")
  const mentionsProduction = qNorm.includes("san xuat") || qNorm.includes("sx")

  // 1. Khớp tuyệt đối theo mã vật tư (VD: "DOXU12", "AF", "N50")
  const rawUpperTokens = raw
    .toUpperCase()
    .split(/[\s,;()]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
  const exactCodeItems = items.filter((it) => {
    const cNorm = normalizeVi(it.code)
    const cCompact = cNorm.replace(/[\s/-]+/g, "")
    const cUpper = it.code.trim().toUpperCase()
    return cNorm === qNorm || cCompact === qCompact || (cUpper.length >= 3 && rawUpperTokens.includes(cUpper))
  })
  if (exactCodeItems.length > 0) {
    return {
      matchedLabel: exactCodeItems.map((i) => `${i.code} (${i.name})`).join(", "),
      matchedSource: "item",
      templateMatches: [],
      itemIds: exactCodeItems.map((i) => i.id),
    }
  }

  // 2. Nếu chỉ hỏi chung "dầu" / "nhiên liệu" (coreNorm trống)
  if (mentionsOil && !coreNorm) {
    const oilIds = new Set<string>()
    const tplMatches: Array<{ templateCode: string; columnLabel: string; itemIds: string[] }> = []
    for (const tpl of templates) {
      if (tpl.kieu !== "dau_12b") continue
      for (const col of tpl.config?.columns || []) {
        const ids = (col.itemIds || []).filter((id) => itemById.has(id))
        if (ids.length === 0) continue
        tplMatches.push({ templateCode: tpl.code, columnLabel: col.label, itemIds: ids })
        for (const id of ids) oilIds.add(id)
      }
    }
    for (const it of activeItems) {
      if (it.uses_shared_oil_stock) oilIds.add(it.id)
    }
    if (oilIds.size > 0) {
      return {
        matchedLabel: "Toàn bộ dầu (Mẫu 12B)",
        matchedSource: "oil_all",
        templateMatches: tplMatches,
        itemIds: [...oilIds],
      }
    }
  }

  // 3. Đối chiếu Mẫu báo cáo ngày (dau_12b / vt_hc)
  type ScoredCol = {
    templateCode: string
    kieu: DailyReportKieu
    label: string
    subLabel: string
    itemIds: string[]
    score: number
  }
  const scoredCols: ScoredCol[] = []
  for (const tpl of templates) {
    for (const col of tpl.config?.columns || []) {
      const validIds = (col.itemIds || []).filter((id) => itemById.has(id))
      if (validIds.length === 0) continue

      const labelNorm = normalizeVi(`${col.label || ""} ${col.subLabel || ""}`)
      const labelCore = stripGenericUsageWords(labelNorm)
      const colIsBiomass = labelNorm.includes("biomass")

      // Điểm từ khóa trực tiếp + điểm sau khi bỏ từ phụ ("dầu", "cấp", "sử dụng"...)
      let score = Math.max(
        scoreHybridKeywordMatch(raw, { title: col.label, desc: col.subLabel || "" }),
        coreNorm
          ? scoreHybridKeywordMatch(coreNorm, { title: col.label, desc: `${col.subLabel || ""} ${labelCore}` })
          : 0,
      )

      // Trường hợp đặc thù nhà máy: người dùng nói "dầu xe xúc sản xuất" nhưng cột 12B có thể đặt tên "Cấp xe xúc"
      // (không phải "Cấp xe xúc Biomass") → cộng điểm chuẩn cho cột xe xúc thường và trừ điểm cột Biomass.
      if (score === 0 && coreNorm && labelCore) {
        const coreTokens = coreNorm.split(/\s+/).filter((t) => t.length > 1)
        const labelTokens = labelCore.split(/\s+/).filter((t) => t.length > 1)
        const commonCount = labelTokens.filter((t) => coreTokens.includes(t)).length
        if (labelTokens.length >= 2 && commonCount === labelTokens.length) {
          score = 0.82
        }
      }

      if (score <= 0) continue

      // Điều chỉnh độ chính xác cho ngữ cảnh dầu vs biomass vs sản xuất
      if (mentionsOil && tpl.kieu === "dau_12b") score += 0.08
      if (!mentionsBiomass && colIsBiomass) score -= 0.35
      if (mentionsBiomass && colIsBiomass) score += 0.12
      if (mentionsProduction && !colIsBiomass && labelNorm.includes("xe xuc")) score += 0.1

      if (score > 0.5) {
        scoredCols.push({
          templateCode: tpl.code,
          kieu: tpl.kieu,
          label: col.label,
          subLabel: col.subLabel || "",
          itemIds: validIds,
          score,
        })
      }
    }
  }

  scoredCols.sort((a, b) => b.score - a.score)

  if (scoredCols.length > 0 && scoredCols[0].score >= 0.72) {
    const topScore = scoredCols[0].score
    const chosen = scoredCols.filter((c) => c.score >= topScore - 0.06)
    const idSet = new Set<string>()
    for (const c of chosen) {
      for (const id of c.itemIds) idSet.add(id)
    }
    return {
      matchedLabel: chosen
        .map((c) => (c.subLabel ? `${c.label} ${c.subLabel}` : c.label))
        .join(", "),
      matchedSource: "template",
      templateMatches: chosen.map((c) => ({
        templateCode: c.templateCode,
        columnLabel: c.label,
        itemIds: c.itemIds,
      })),
      itemIds: [...idSet],
    }
  }

  // 4. Đối chiếu trực tiếp danh mục `inventory_items`
  const scoredItems: Array<{ item: ItemRow; score: number }> = []
  for (const it of items) {
    const catName = categoryById.get(it.category_id || "")?.name || ""
    let s = Math.max(
      scoreHybridKeywordMatch(raw, {
        code: it.code,
        title: it.name,
        desc: `${it.equipment_name || ""} ${it.specification || ""}`,
        extra: catName,
      }),
      coreNorm
        ? scoreHybridKeywordMatch(coreNorm, {
            code: it.code,
            title: it.name,
            desc: `${it.equipment_name || ""} ${it.specification || ""}`,
            extra: catName,
          })
        : 0,
    )
    if (s <= 0) continue
    if (mentionsOil && it.uses_shared_oil_stock) s += 0.08
    if (!mentionsBiomass && normalizeVi(`${it.name} ${it.equipment_name || ""}`).includes("biomass")) s -= 0.3
    if (s > 0.5) scoredItems.push({ item: it, score: s })
  }
  scoredItems.sort((a, b) => b.score - a.score || a.item.code.localeCompare(b.item.code))

  const topItems =
    scoredItems.length > 0 && scoredItems[0].score >= 0.9
      ? scoredItems.filter((x) => x.score >= 0.85).map((x) => x.item)
      : scoredItems.slice(0, 30).map((x) => x.item)

  return {
    matchedLabel:
      topItems.length === 1
        ? `${topItems[0].code} — ${topItems[0].name}`
        : raw,
    matchedSource: "item",
    templateMatches: [],
    itemIds: topItems.map((i) => i.id),
  }
}

// ─── Tool 1: query_inventory_usage ───────────────────────────────────────────

async function handleQueryInventoryUsage(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canInventoryView) {
    return {
      toolName: "query_inventory_usage",
      modelResponse: { error: "Bạn không có quyền truy cập phân hệ Quản lý kho." },
      cards: [],
      quickActions: [],
    }
  }

  const keyword = sanitizeStr(args.item_or_group_keyword, 120)
  const rawWh = sanitizeStr(args.warehouse_code, 60)
  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)
  const includeLegacy = args.include_legacy !== false && args.include_legacy !== "false"
  const wantsExportExcel = sanitizeBool(args.wants_export_excel)

  const rawGroupBy = sanitizeStr(args.group_by, 20).toLowerCase()
  const daySpan = fromDate && toDate ? diffDaysISO(fromDate, toDate) : 0
  const groupBy: "month" | "item" | "warehouse" | "day" = VALID_USAGE_GROUP.has(rawGroupBy)
    ? (rawGroupBy as "month" | "item" | "warehouse" | "day")
    : daySpan >= 45
      ? "month"
      : "item"

  const sb = getSupabaseAdmin()
  const [catalog, templates, adjustmentDocs] = await Promise.all([
    loadInventoryCatalog(ctx.actor.factoryId),
    loadActiveReportTemplates(ctx.actor.factoryId),
    loadAdjustmentDocumentIds(sb, ctx.actor.factoryId),
  ])

  const warehouseById = new Map(catalog.warehouses.map((w) => [w.id, w]))
  const categoryById = new Map(catalog.categories.map((c) => [c.id, c]))
  const itemById = new Map(catalog.items.map((i) => [i.id, i]))
  const warehouseFilter = rawWh ? resolveWarehouse(rawWh, catalog.warehouses) : null

  const target = resolveUsageTarget(keyword, templates, catalog.items, categoryById, warehouseFilter)
  if (target.itemIds.length === 0) {
    return {
      toolName: "query_inventory_usage",
      modelResponse: {
        matchedLabel: keyword || "Không rõ",
        dateRange: buildDateRangeLabel(fromDate, toDate),
        totalQuantity: 0,
        matchedItems: [],
        note: "Không tìm thấy mã vật tư hoặc nhóm dầu nào khớp từ khóa yêu cầu.",
      },
      cards: [],
      quickActions: [{ type: "link", label: "Mở phân hệ Quản lý kho", href: "/dashboard/inventory" }],
    }
  }

  // 1. Tải xuất kho thật (inventory_stock_movements) — bỏ phiếu điều chỉnh tồn
  const realRows: RealMovementRow[] = []
  for (let i = 0; i < target.itemIds.length; i += CHUNK) {
    const part = target.itemIds.slice(i, i + CHUNK)
    const rows = await fetchAllPaginated<RealMovementRow>((a, b) => {
      let q = sb
        .from("inventory_stock_movements")
        .select("id, document_id, warehouse_id, item_id, quantity_out, movement_date")
        .eq("factory_id", ctx.actor.factoryId)
        .eq("movement_type", "export")
        .in("item_id", part)
      if (warehouseFilter) q = q.eq("warehouse_id", warehouseFilter.id)
      if (fromDate) q = q.gte("movement_date", fromDate)
      if (toDate) q = q.lte("movement_date", toDate)
      return q.order("movement_date").order("id").range(a, b)
    })
    for (const r of rows) {
      if (r.document_id && adjustmentDocs.has(r.document_id)) continue
      if (Number(r.quantity_out || 0) <= 0) continue
      realRows.push(r)
    }
  }

  // 2. Tải dữ liệu lịch sử (inventory_legacy_movements) nếu include_legacy = true
  const legacyRows: LegacyMovementRow[] = []
  if (includeLegacy) {
    try {
      for (let i = 0; i < target.itemIds.length; i += CHUNK) {
        const part = target.itemIds.slice(i, i + CHUNK)
        const rows = await fetchAllPaginated<LegacyMovementRow>((a, b) => {
          let q = sb
            .from("inventory_legacy_movements")
            .select("id, ngay, item_id, item_code, quantity, ma_nx, warehouse_name, nguoi_nx, ghi_chu")
            .eq("factory_id", ctx.actor.factoryId)
            .eq("movement_type", "export")
            .in("item_id", part)
          if (fromDate) q = q.gte("ngay", fromDate)
          if (toDate) q = q.lte("ngay", toDate)
          return q.order("ngay").order("id").range(a, b)
        })
        for (const r of rows) {
          if (Number(r.quantity || 0) <= 0) continue
          if (warehouseFilter) {
            const whNorm = normalizeVi(r.warehouse_name || "")
            const it = itemById.get(r.item_id)
            const whMatchesName =
              whNorm &&
              (whNorm.includes(normalizeVi(warehouseFilter.code)) ||
                whNorm.includes(normalizeVi(warehouseFilter.name)))
            const whMatchesDefault = Boolean((it?.default_warehouse_ids || []).includes(warehouseFilter.id))
            if (!whMatchesName && !whMatchesDefault) continue
          }
          legacyRows.push(r)
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!/inventory_legacy_movements|does not exist|schema cache/i.test(msg)) throw err
    }
  }

  // 3. Gộp chuẩn bằng `mergeRealAndLegacy` — tuyệt đối không cộng trùng theo (ngày, item_id)
  const realDayQty: DayQty[] = realRows.map((r) => ({
    ngay: String(r.movement_date).slice(0, 10),
    itemId: r.item_id,
    qty: Number(r.quantity_out || 0),
  }))
  const legacyDayQty: DayQty[] = legacyRows.map((r) => ({
    ngay: String(r.ngay).slice(0, 10),
    itemId: r.item_id,
    qty: Number(r.quantity || 0),
  }))

  const { map: mergedMap, legacyCells } = mergeRealAndLegacy(realDayQty, legacyDayQty)
  const realDayItemKeys = new Set(realDayQty.map((r) => `${r.ngay}|${r.itemId}`))

  // Tải thông tin header của các phiếu xuất thật để hiện Số phiếu, Người nhận, Ghi chú ở Sheet 2
  const docIds = [...new Set(realRows.map((r) => r.document_id).filter((v): v is string => !!v))]
  const docMetaById = new Map<
    string,
    { document_code: string; recipient_name: string | null; requester_name: string | null; notes: string | null }
  >()
  for (let i = 0; i < docIds.length; i += CHUNK) {
    const { data, error } = await sb
      .from("inventory_documents")
      .select("id, document_code, recipient_name, requester_name, notes")
      .eq("factory_id", ctx.actor.factoryId)
      .in("id", docIds.slice(i, i + CHUNK))
    if (error) throw new Error(error.message)
    for (const d of (data || []) as Array<{
      id: string
      document_code: string
      recipient_name: string | null
      requester_name: string | null
      notes: string | null
    }>) {
      docMetaById.set(d.id, d)
    }
  }

  // 4. Dựng danh sách chi tiết hiệu lực (chỉ giữ dòng lịch sử thuộc các ô (ngày, item) không bị trùng DB thật)
  type EffectiveUsageDetail = {
    ngay: string
    source: "real" | "legacy"
    docCode: string
    documentId: string | null
    warehouseLabel: string
    itemId: string
    itemCode: string
    itemName: string
    unit: string
    qty: number
    recipientAndNote: string
  }

  const effectiveDetails: EffectiveUsageDetail[] = []
  for (const r of realRows) {
    const ngay = String(r.movement_date).slice(0, 10)
    const it = itemById.get(r.item_id)
    const wh = warehouseById.get(r.warehouse_id)
    const doc = r.document_id ? docMetaById.get(r.document_id) : undefined
    const noteParts = [doc?.recipient_name || doc?.requester_name || "", doc?.notes || ""].filter(Boolean)
    effectiveDetails.push({
      ngay,
      source: "real",
      docCode: doc?.document_code || "Phiếu xuất DB",
      documentId: r.document_id,
      warehouseLabel: wh ? `${wh.code} — ${wh.name}` : r.warehouse_id,
      itemId: r.item_id,
      itemCode: it?.code || "",
      itemName: it?.name || "",
      unit: it?.unit || "",
      qty: Number(r.quantity_out || 0),
      recipientAndNote: noteParts.join(" · "),
    })
  }
  for (const r of legacyRows) {
    const ngay = String(r.ngay).slice(0, 10)
    if (realDayItemKeys.has(`${ngay}|${r.item_id}`)) continue // DB thật ưu tiên, không cộng trùng!
    const it = itemById.get(r.item_id)
    const defaultWhId = it?.default_warehouse_ids?.[0]
    const defaultWh = defaultWhId ? warehouseById.get(defaultWhId) : undefined
    const noteParts = [r.nguoi_nx || "", r.ghi_chu || ""].filter(Boolean)
    effectiveDetails.push({
      ngay,
      source: "legacy",
      docCode: r.ma_nx ? `${r.ma_nx} (Lịch sử)` : "Dữ liệu lịch sử",
      documentId: null,
      warehouseLabel: r.warehouse_name || (defaultWh ? `${defaultWh.code} — ${defaultWh.name}` : "Lịch sử"),
      itemId: r.item_id,
      itemCode: it?.code || r.item_code || "",
      itemName: it?.name || r.item_code || "",
      unit: it?.unit || "",
      qty: Number(r.quantity || 0),
      recipientAndNote: noteParts.join(" · "),
    })
  }
  effectiveDetails.sort((a, b) => a.ngay.localeCompare(b.ngay) || a.itemCode.localeCompare(b.itemCode))

  // Tổng chuẩn từ mergedMap (đảm bảo khớp tuyệt đối mergeRealAndLegacy)
  const grandTotalQty = round3([...mergedMap.values()].reduce((s, v) => s + v, 0))
  const totalRealQty = round3(
    effectiveDetails.filter((d) => d.source === "real").reduce((s, d) => s + d.qty, 0),
  )
  const totalLegacyQty = round3(
    effectiveDetails.filter((d) => d.source === "legacy").reduce((s, d) => s + d.qty, 0),
  )

  const distinctUnits = [
    ...new Set(
      target.itemIds
        .map((id) => (itemById.get(id)?.unit || "").trim())
        .filter(Boolean),
    ),
  ]
  const commonUnit = distinctUnits.length === 1 ? distinctUnits[0] : distinctUnits.join(" / ")

  // 5. Tổng hợp theo chiều `group_by`
  type UsageBucket = {
    key: string
    label: string
    subLabel: string
    unit: string
    txCount: number
    realQty: number
    legacyQty: number
    totalQty: number
  }
  const bucketMap = new Map<string, UsageBucket>()

  // Khi nhóm theo tháng và có khoảng ngày rõ (VD cả năm 2026), khởi tạo đủ 12 tháng để báo cáo liên tục
  if (groupBy === "month" && fromDate && toDate) {
    for (const ym of enumerateMonths(fromDate, toDate)) {
      bucketMap.set(ym, {
        key: ym,
        label: `Tháng ${ym.slice(5, 7)}/${ym.slice(0, 4)}`,
        subLabel: target.matchedLabel,
        unit: commonUnit,
        txCount: 0,
        realQty: 0,
        legacyQty: 0,
        totalQty: 0,
      })
    }
  }

  for (const d of effectiveDetails) {
    let key = ""
    let label = ""
    let subLabel = ""
    let unit = d.unit || commonUnit
    if (groupBy === "month") {
      key = d.ngay.slice(0, 7)
      label = `Tháng ${key.slice(5, 7)}/${key.slice(0, 4)}`
      subLabel = target.matchedLabel
      unit = commonUnit || d.unit
    } else if (groupBy === "day") {
      key = d.ngay
      label = fmtDateShort(d.ngay)
      subLabel = target.matchedLabel
      unit = commonUnit || d.unit
    } else if (groupBy === "warehouse") {
      key = d.warehouseLabel
      label = d.warehouseLabel
      subLabel = target.matchedLabel
      unit = commonUnit || d.unit
    } else {
      key = d.itemId
      label = d.itemCode ? `${d.itemCode} — ${d.itemName}` : d.itemName
      subLabel = d.warehouseLabel
      unit = d.unit
    }

    const b = bucketMap.get(key) || {
      key,
      label,
      subLabel,
      unit,
      txCount: 0,
      realQty: 0,
      legacyQty: 0,
      totalQty: 0,
    }
    b.txCount += 1
    if (d.source === "real") b.realQty += d.qty
    else b.legacyQty += d.qty
    b.totalQty += d.qty
    bucketMap.set(key, b)
  }

  const buckets = [...bucketMap.values()]
    .map((b) => ({
      ...b,
      realQty: round3(b.realQty),
      legacyQty: round3(b.legacyQty),
      totalQty: round3(b.totalQty),
    }))
    .sort((a, b) =>
      groupBy === "month" || groupBy === "day"
        ? a.key.localeCompare(b.key)
        : b.totalQty - a.totalQty || a.label.localeCompare(b.label, "vi"),
    )

  // Tổng hợp phụ theo từng mã vật tư (để hiển thị rõ trong modelResponse dù group_by là month)
  const perItemMap = new Map<string, { code: string; name: string; unit: string; qty: number }>()
  for (const d of effectiveDetails) {
    const cur = perItemMap.get(d.itemId) || {
      code: d.itemCode,
      name: d.itemName,
      unit: d.unit,
      qty: 0,
    }
    cur.qty += d.qty
    perItemMap.set(d.itemId, cur)
  }
  const perItemSummary = [...perItemMap.values()]
    .map((x) => ({ ...x, qty: round3(x.qty) }))
    .sort((a, b) => b.qty - a.qty)

  const groupLabelMap: Record<typeof groupBy, string> = {
    month: "Tháng",
    item: "Mã vật tư",
    warehouse: "Kho",
    day: "Ngày",
  }

  // ── Excel 2 sheet ────────────────────────────────────────────────────────
  let excelAction: AssistantExcelAction | null = null
  if (wantsExportExcel && effectiveDetails.length > 0) {
    const subtitleParts = [
      `Nhóm / Vật tư: ${target.matchedLabel}`,
      warehouseFilter ? `Kho: ${warehouseFilter.code} — ${warehouseFilter.name}` : "",
      buildDateRangeLabel(fromDate, toDate),
      includeLegacy ? `Gộp DB thật + Lịch sử (${legacyCells} ngày×mã lịch sử)` : "Chỉ xuất kho DB thật",
    ].filter(Boolean)

    const s1Columns: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "nhom", header: groupLabelMap[groupBy], width: 28 },
      { key: "so_luot", header: "Số lượt xuất", width: 14, align: "right", numFmt: "#,##0" },
      { key: "sl_thuc", header: "Xuất kho thật (DB)", width: 18, align: "right", numFmt: "#,##0.###" },
      { key: "sl_lich_su", header: "Dữ liệu lịch sử", width: 18, align: "right", numFmt: "#,##0.###" },
      { key: "tong_sl", header: "Tổng số lượng xuất", width: 20, align: "right", numFmt: "#,##0.###" },
      { key: "dvt", header: "ĐVT", width: 10, align: "center" },
    ]

    const s2Columns: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "ngay", header: "Ngày", width: 13, align: "center" },
      { key: "so_phieu", header: "Số phiếu / Nguồn", width: 22, align: "center" },
      { key: "kho", header: "Kho", width: 22 },
      { key: "ma_vt", header: "Mã VT", width: 14, align: "center" },
      { key: "ten_vt", header: "Tên vật tư", width: 30 },
      { key: "dvt", header: "ĐVT", width: 10, align: "center" },
      { key: "so_luong", header: "Số lượng xuất", width: 16, align: "right", numFmt: "#,##0.###" },
      { key: "ghi_chu", header: "Người nhận / Ghi chú", width: 32 },
    ]

    const fileSuffix = sanitizeFileSegment(
      [target.matchedLabel, fromDate, toDate].filter(Boolean).join("_"),
      "SuDung_Kho",
    )

    excelAction = buildSignedExcelAction(ctx, {
      label: `Tải Excel tổng hợp xuất kho (${fmtQty(grandTotalQty)}${commonUnit ? ` ${commonUnit}` : ""} · ${effectiveDetails.length} dòng)`,
      spec: {
        fileName: `TongHop_XuatKho_${fileSuffix}.xlsx`,
        sheets: [
          {
            name: `Tổng hợp theo ${groupLabelMap[groupBy]}`,
            title: `TỔNG HỢP SỬ DỤNG ${target.matchedLabel.toUpperCase()}`,
            subtitle: subtitleParts.join(" · "),
            columns: s1Columns,
            rows: buckets.map((b, idx) => ({
              stt: idx + 1,
              nhom: b.label,
              so_luot: b.txCount,
              sl_thuc: b.realQty,
              sl_lich_su: b.legacyQty,
              tong_sl: b.totalQty,
              dvt: b.unit,
            })),
            totalsRow: {
              stt: "",
              nhom: "TỔNG CỘNG",
              so_luot: effectiveDetails.length,
              sl_thuc: totalRealQty,
              sl_lich_su: totalLegacyQty,
              tong_sl: grandTotalQty,
              dvt: commonUnit,
            },
          },
          {
            name: "Chi tiết phát sinh xuất kho",
            title: `CHI TIẾT PHÁT SINH XUẤT KHO — ${target.matchedLabel.toUpperCase()}`,
            subtitle: subtitleParts.join(" · "),
            columns: s2Columns,
            rows: effectiveDetails.map((d, idx) => ({
              stt: idx + 1,
              ngay: fmtDateShort(d.ngay),
              so_phieu: d.docCode,
              kho: d.warehouseLabel,
              ma_vt: d.itemCode,
              ten_vt: d.itemName,
              dvt: d.unit,
              so_luong: round3(d.qty),
              ghi_chu: d.recipientAndNote,
            })),
            totalsRow: {
              stt: "",
              ngay: "",
              so_phieu: "",
              kho: "",
              ma_vt: "",
              ten_vt: `TỔNG CỘNG (${effectiveDetails.length} lượt xuất)`,
              dvt: commonUnit,
              so_luong: grandTotalQty,
              ghi_chu: "",
            },
          },
        ],
      },
      autoDownload: true,
    })
  }

  // ── UI Cards ─────────────────────────────────────────────────────────────
  const nonZeroBuckets = buckets.filter((b) => b.totalQty > 0)
  const displayBuckets = nonZeroBuckets.length > 0 ? nonZeroBuckets : buckets
  const cardItems: AssistantCardItem[] = displayBuckets.slice(0, 15).map((b) => ({
    id: b.key,
    title: b.label,
    subtitle:
      b.legacyQty > 0 && b.realQty > 0
        ? `DB thật: ${fmtQty(b.realQty)} · Lịch sử: ${fmtQty(b.legacyQty)} (${b.txCount} lượt)`
        : `${b.txCount} lượt xuất`,
    extraBadges: [
      { label: `${fmtQty(b.totalQty)}${b.unit ? ` ${b.unit}` : ""}`, tone: "valid" as StatusTone },
      ...(b.legacyQty > 0 ? [{ label: "Gồm lịch sử", tone: "info" as StatusTone }] : []),
    ],
  }))

  const cards: AssistantCard[] =
    effectiveDetails.length > 0
      ? [
          {
            id: "inventory-usage",
            title: `Sử dụng ${target.matchedLabel} (theo ${groupLabelMap[groupBy]})`,
            kpiLabel: `Tổng: ${fmtQty(grandTotalQty)}${commonUnit ? ` ${commonUnit}` : ""} · ${effectiveDetails.length} lượt xuất`,
            totalCount: displayBuckets.length,
            items: cardItems,
            moreHref: ctx.canInventoryDailyReport
              ? "/dashboard/inventory/daily-reports"
              : "/dashboard/inventory/issues",
            moreLabel: ctx.canInventoryDailyReport ? "Mở Báo cáo sử dụng ngày (12B / 55-BC)" : "Mở Phiếu xuất kho",
          },
        ]
      : []

  const quickActions: AssistantQuickAction[] = [
    {
      type: "link",
      label: ctx.canInventoryDailyReport ? "Mở Báo cáo sử dụng ngày" : "Mở Phiếu xuất kho",
      href: ctx.canInventoryDailyReport ? "/dashboard/inventory/daily-reports" : "/dashboard/inventory/issues",
    },
  ]

  return {
    toolName: "query_inventory_usage",
    modelResponse: {
      matchedLabel: target.matchedLabel,
      matchedSource: target.matchedSource,
      templateColumnsUsed: target.templateMatches.map((m) => `${m.templateCode}: ${m.columnLabel}`),
      warehouse: warehouseFilter ? `${warehouseFilter.code} — ${warehouseFilter.name}` : "Tất cả kho",
      dateRange: buildDateRangeLabel(fromDate, toDate),
      groupBy: groupLabelMap[groupBy],
      includeLegacy,
      legacyCellsUsed: legacyCells,
      totalTransactions: effectiveDetails.length,
      totalRealQty,
      totalLegacyQty,
      grandTotalQty,
      unit: commonUnit,
      excelExported: Boolean(excelAction),
      matchedItems: perItemSummary.slice(0, 15),
      breakdown: buckets.slice(0, 24).map((b) => ({
        label: b.label,
        txCount: b.txCount,
        realQty: b.realQty,
        legacyQty: b.legacyQty,
        totalQty: b.totalQty,
        unit: b.unit,
      })),
    },
    cards,
    excelAction,
    quickActions,
  }
}

// ─── Tool 2: query_inventory_stock ───────────────────────────────────────────

async function handleQueryInventoryStock(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canInventoryView) {
    return {
      toolName: "query_inventory_stock",
      modelResponse: { error: "Bạn không có quyền xem tồn kho vật tư." },
      cards: [],
      quickActions: [],
    }
  }

  const rawWh = sanitizeStr(args.warehouse_code, 60)
  const keyword = sanitizeStr(args.keyword, 120)
  const onlyLowStock = sanitizeBool(args.only_low_stock)
  const rawExpiring = typeof args.expiring_within_days === "number"
    ? args.expiring_within_days
    : Number.parseInt(sanitizeStr(args.expiring_within_days, 10), 10)
  const expiringWithinDays =
    Number.isFinite(rawExpiring) && rawExpiring >= 0 ? Math.min(3650, Math.floor(rawExpiring)) : null
  const wantsExportExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const [catalog, rulesRes, balRes, oilRes, lotRes] = await Promise.all([
    loadInventoryCatalog(ctx.actor.factoryId),
    sb
      .from("inventory_item_warehouse_rules")
      .select("item_id, warehouse_id, min_stock, max_stock, reorder_point, safety_stock, location_code")
      .eq("factory_id", ctx.actor.factoryId),
    sb
      .from("inventory_stock_balances")
      .select("warehouse_id, item_id, on_hand, updated_at")
      .eq("factory_id", ctx.actor.factoryId),
    sb
      .from("inventory_oil_stock_pools")
      .select("warehouse_id, on_hand, updated_at")
      .eq("factory_id", ctx.actor.factoryId),
    sb
      .from("inventory_lot_balances")
      .select("warehouse_id, item_id, lot_no, expiry_date, on_hand")
      .eq("factory_id", ctx.actor.factoryId),
  ])

  if (rulesRes.error) throw new Error(rulesRes.error.message)
  if (balRes.error) throw new Error(balRes.error.message)
  if (oilRes.error) throw new Error(oilRes.error.message)
  if (lotRes.error) throw new Error(lotRes.error.message)

  const warehouseById = new Map(catalog.warehouses.map((w) => [w.id, w]))
  const categoryById = new Map(catalog.categories.map((c) => [c.id, c]))
  const itemById = new Map(catalog.items.map((i) => [i.id, i]))
  const warehouseFilter = rawWh ? resolveWarehouse(rawWh, catalog.warehouses) : null

  const rules = (rulesRes.data || []) as WarehouseRuleRow[]
  const ruleMap = new Map<string, WarehouseRuleRow>()
  for (const r of rules) ruleMap.set(`${r.item_id}|${r.warehouse_id}`, r)

  const oilPoolByWh = new Map<string, OilPoolRow>()
  for (const p of (oilRes.data || []) as OilPoolRow[]) oilPoolByWh.set(p.warehouse_id, p)

  // Dựng tồn hiệu lực (mirror buildEffectiveStockBalances từ inventory-stock.ts)
  type StockViewRow = {
    key: string
    warehouseId: string
    warehouseCode: string
    warehouseName: string
    itemId: string
    itemCode: string
    itemName: string
    categoryName: string
    unit: string
    onHand: number
    minStock: number
    maxStock: number
    locationCode: string
    isSharedOil: boolean
    isLowStock: boolean
  }

  const stockRows: StockViewRow[] = []
  const seenKey = new Set<string>()

  for (const b of (balRes.data || []) as StockBalanceRow[]) {
    const it = itemById.get(b.item_id)
    if (!it || it.is_active === false || it.uses_shared_oil_stock) continue
    const wh = warehouseById.get(b.warehouse_id)
    if (!wh) continue
    const k = `${b.warehouse_id}|${b.item_id}`
    seenKey.add(k)
    const rule = ruleMap.get(k)
    const minStock = Number(rule?.min_stock ?? it.min_stock ?? 0)
    const maxStock = Number(rule?.max_stock ?? it.max_stock ?? 0)
    const onHand = round3(Number(b.on_hand || 0))
    stockRows.push({
      key: k,
      warehouseId: wh.id,
      warehouseCode: wh.code,
      warehouseName: wh.name,
      itemId: it.id,
      itemCode: it.code,
      itemName: it.name,
      categoryName: categoryById.get(it.category_id || "")?.name || "Chưa phân loại",
      unit: it.unit || "",
      onHand,
      minStock,
      maxStock,
      locationCode: rule?.location_code || "",
      isSharedOil: false,
      isLowStock: minStock > 0 && onHand < minStock,
    })
  }

  // Bồn dầu dùng chung (`uses_shared_oil_stock = true`)
  for (const it of catalog.items) {
    if (it.is_active === false || !it.uses_shared_oil_stock) continue
    for (const whId of it.default_warehouse_ids || []) {
      const wh = warehouseById.get(whId)
      if (!wh) continue
      const k = `${wh.id}|${it.id}`
      if (seenKey.has(k)) continue
      seenKey.add(k)
      const pool = oilPoolByWh.get(wh.id)
      const rule = ruleMap.get(k)
      const minStock = Number(rule?.min_stock ?? it.min_stock ?? 0)
      const maxStock = Number(rule?.max_stock ?? it.max_stock ?? 0)
      const onHand = round3(Number(pool?.on_hand || 0))
      stockRows.push({
        key: k,
        warehouseId: wh.id,
        warehouseCode: wh.code,
        warehouseName: wh.name,
        itemId: it.id,
        itemCode: it.code,
        itemName: it.name,
        categoryName: categoryById.get(it.category_id || "")?.name || "Nhiên liệu",
        unit: it.unit || "lít",
        onHand,
        minStock,
        maxStock,
        locationCode: `Tồn bồn chung ${wh.code}`,
        isSharedOil: true,
        isLowStock: minStock > 0 && onHand < minStock,
      })
    }
  }

  const todayVN = getTodayVN()
  const cutoffExpiry = expiringWithinDays !== null ? addDaysISO(todayVN, expiringWithinDays) : null

  // Tồn theo lô & hạn sử dụng
  type ExpiringLotView = {
    key: string
    warehouseId: string
    warehouseCode: string
    warehouseName: string
    itemId: string
    itemCode: string
    itemName: string
    unit: string
    lotNo: string
    expiryDate: string
    daysLeft: number
    onHand: number
  }
  const allLots: ExpiringLotView[] = []
  for (const l of (lotRes.data || []) as LotBalanceRow[]) {
    const qty = round3(Number(l.on_hand || 0))
    if (qty <= 0) continue
    const it = itemById.get(l.item_id)
    const wh = warehouseById.get(l.warehouse_id)
    if (!it || !wh) continue
    if (warehouseFilter && wh.id !== warehouseFilter.id) continue
    if (keyword) {
      const catName = categoryById.get(it.category_id || "")?.name || ""
      const s = scoreHybridKeywordMatch(keyword, {
        code: `${it.code} ${l.lot_no}`,
        title: it.name,
        desc: `${it.specification || ""} ${it.equipment_name || ""}`,
        extra: catName,
      })
      if (s <= 0) continue
    }
    if (cutoffExpiry) {
      if (!l.expiry_date || l.expiry_date.slice(0, 10) > cutoffExpiry) continue
    }
    const expDay = (l.expiry_date || "").slice(0, 10)
    allLots.push({
      key: `${wh.id}|${it.id}|${l.lot_no}`,
      warehouseId: wh.id,
      warehouseCode: wh.code,
      warehouseName: wh.name,
      itemId: it.id,
      itemCode: it.code,
      itemName: it.name,
      unit: it.unit || "",
      lotNo: l.lot_no,
      expiryDate: expDay,
      daysLeft: expDay ? diffDaysISO(todayVN, expDay) : 9999,
      onHand: qty,
    })
  }
  allLots.sort((a, b) => a.daysLeft - b.daysLeft || a.itemCode.localeCompare(b.itemCode))

  const matchingLotItemKeys = new Set(allLots.map((l) => `${l.warehouseId}|${l.itemId}`))

  const filteredStock = stockRows.filter((row) => {
    if (warehouseFilter && row.warehouseId !== warehouseFilter.id) return false
    if (onlyLowStock && !row.isLowStock) return false
    if (cutoffExpiry && !matchingLotItemKeys.has(row.key)) return false
    if (keyword) {
      const it = itemById.get(row.itemId)
      const s = scoreHybridKeywordMatch(keyword, {
        code: row.itemCode,
        title: row.itemName,
        desc: `${it?.specification || ""} ${it?.equipment_name || ""}`,
        extra: `${row.categoryName} ${row.warehouseCode} ${row.warehouseName}`,
      })
      if (s <= 0) return false
    }
    return true
  })

  filteredStock.sort((a, b) => {
    if (onlyLowStock) return a.onHand - a.minStock - (b.onHand - b.minStock)
    return b.onHand - a.onHand || a.itemCode.localeCompare(b.itemCode)
  })

  const lowStockCount = filteredStock.filter((r) => r.isLowStock).length
  const expiredCount = allLots.filter((l) => l.expiryDate && l.daysLeft < 0).length
  const soonCount = allLots.filter((l) => l.expiryDate && l.daysLeft >= 0).length

  // ── Excel export ─────────────────────────────────────────────────────────
  let excelAction: AssistantExcelAction | null = null
  if (wantsExportExcel && (filteredStock.length > 0 || allLots.length > 0)) {
    const subtitle = [
      warehouseFilter ? `Kho: ${warehouseFilter.code} — ${warehouseFilter.name}` : "Tất cả kho",
      keyword ? `Từ khóa: ${keyword}` : "",
      onlyLowStock ? "Chỉ vật tư dưới mức tối thiểu" : "",
      expiringWithinDays !== null ? `Lô hết hạn trong ${expiringWithinDays} ngày (tính từ ${fmtDateShort(todayVN)})` : "",
    ]
      .filter(Boolean)
      .join(" · ")

    const sheets = [
      {
        name: "Tồn kho hiện tại",
        title: "BẢNG TỒN KHO VẬT TƯ / HÓA CHẤT / DẦU HIỆN TẠI",
        subtitle,
        columns: [
          { key: "stt", header: "STT", width: 6, align: "center" as const },
          { key: "kho", header: "Kho", width: 16, align: "center" as const },
          { key: "ma_vt", header: "Mã VT", width: 14, align: "center" as const },
          { key: "ten_vt", header: "Tên vật tư", width: 32 },
          { key: "nhom", header: "Nhóm", width: 18 },
          { key: "dvt", header: "ĐVT", width: 10, align: "center" as const },
          { key: "ton", header: "Tồn hiện tại", width: 16, align: "right" as const, numFmt: "#,##0.###" },
          { key: "min_stock", header: "Định mức tối thiểu", width: 16, align: "right" as const, numFmt: "#,##0.###" },
          { key: "trang_thai", header: "Trạng thái", width: 18, align: "center" as const },
          { key: "vi_tri", header: "Vị trí / Ghi chú", width: 22 },
        ],
        rows: filteredStock.map((r, idx) => ({
          stt: idx + 1,
          kho: `${r.warehouseCode} — ${r.warehouseName}`,
          ma_vt: r.itemCode,
          ten_vt: r.itemName,
          nhom: r.categoryName,
          dvt: r.unit,
          ton: r.onHand,
          min_stock: r.minStock,
          trang_thai: r.isLowStock ? "Dưới định mức" : r.onHand <= 0 ? "Hết tồn" : "Bình thường",
          vi_tri: r.isSharedOil ? `Tồn bồn chung ${r.warehouseCode}` : r.locationCode,
        })),
      },
    ]

    if (allLots.length > 0) {
      sheets.push({
        name: "Tồn theo lô & HSD",
        title: "DANH SÁCH TỒN KHO THEO LÔ & HẠN SỬ DỤNG",
        subtitle,
        columns: [
          { key: "stt", header: "STT", width: 6, align: "center" as const },
          { key: "kho", header: "Kho", width: 16, align: "center" as const },
          { key: "ma_vt", header: "Mã VT", width: 14, align: "center" as const },
          { key: "ten_vt", header: "Tên vật tư", width: 30 },
          { key: "nhom", header: "Số lô", width: 18, align: "center" as const },
          { key: "dvt", header: "ĐVT", width: 10, align: "center" as const },
          { key: "ton", header: "Tồn lô", width: 14, align: "right" as const, numFmt: "#,##0.###" },
          { key: "min_stock", header: "Còn lại (ngày)", width: 14, align: "right" as const, numFmt: "#,##0" },
          { key: "trang_thai", header: "Hạn sử dụng", width: 16, align: "center" as const },
          { key: "vi_tri", header: "Cảnh báo", width: 18 },
        ],
        rows: allLots.map((l, idx) => ({
          stt: idx + 1,
          kho: `${l.warehouseCode} — ${l.warehouseName}`,
          ma_vt: l.itemCode,
          ten_vt: l.itemName,
          nhom: l.lotNo,
          dvt: l.unit,
          ton: l.onHand,
          min_stock: l.expiryDate ? l.daysLeft : 0,
          trang_thai: l.expiryDate ? fmtDateShort(l.expiryDate) : "Không HSD",
          vi_tri: !l.expiryDate
            ? ""
            : l.daysLeft < 0
              ? `Quá hạn ${Math.abs(l.daysLeft)} ngày`
              : `Còn ${l.daysLeft} ngày`,
        })),
      })
    }

    const suffix = sanitizeFileSegment([warehouseFilter?.code || "TonKho", todayVN].join("_"), "TonKho")
    excelAction = buildSignedExcelAction(ctx, {
      label: `Tải Excel tồn kho (${filteredStock.length} mã${allLots.length > 0 ? ` · ${allLots.length} lô` : ""})`,
      spec: {
        fileName: `TonKho_${suffix}.xlsx`,
        sheets,
      },
      autoDownload: true,
    })
  }

  // ── UI Cards ─────────────────────────────────────────────────────────────
  const cards: AssistantCard[] = []
  if (expiringWithinDays !== null && allLots.length > 0) {
    cards.push({
      id: "inventory-expiring-lots",
      title: `Lô vật tư / hóa chất sắp hết hạn (≤ ${expiringWithinDays} ngày)`,
      kpiLabel: `${allLots.length} lô · Quá hạn: ${expiredCount} · Sắp hết hạn: ${soonCount}`,
      totalCount: allLots.length,
      items: allLots.slice(0, 15).map((l) => ({
        id: l.key,
        code: l.itemCode,
        title: `${l.itemName} (Lô ${l.lotNo})`,
        subtitle: `${l.warehouseCode} — ${l.warehouseName}`,
        date: l.expiryDate ? `HSD ${fmtDateShort(l.expiryDate)}` : null,
        statusLabel: l.daysLeft < 0 ? `Quá hạn ${Math.abs(l.daysLeft)} ngày` : `Còn ${l.daysLeft} ngày`,
        statusTone: l.daysLeft < 0 ? "danger" : "warn",
        href: `/dashboard/inventory/item?code=${encodeURIComponent(l.itemCode)}&warehouseId=${encodeURIComponent(l.warehouseId)}`,
        extraBadges: [{ label: `${fmtQty(l.onHand)} ${l.unit}`, tone: "info" }],
      })),
      moreHref: "/dashboard/inventory/on-hand",
      moreLabel: "Mở màn Tồn kho hiện tại",
    })
  } else if (filteredStock.length > 0) {
    cards.push({
      id: "inventory-stock",
      title: onlyLowStock ? "Vật tư dưới định mức tồn tối thiểu" : "Tồn kho vật tư / dầu hiện tại",
      kpiLabel: `${filteredStock.length} dòng tồn${lowStockCount > 0 ? ` · Dưới định mức: ${lowStockCount}` : ""}`,
      totalCount: filteredStock.length,
      items: filteredStock.slice(0, 15).map((r) => ({
        id: r.key,
        code: r.itemCode,
        title: r.itemName,
        subtitle: `${r.warehouseCode} — ${r.warehouseName}${r.isSharedOil ? " (Bồn dầu chung)" : ""}${r.minStock > 0 ? ` · Tối thiểu: ${fmtQty(r.minStock)} ${r.unit}` : ""}`,
        statusLabel: r.isLowStock ? "Dưới định mức" : r.onHand <= 0 ? "Hết tồn" : "Ổn định",
        statusTone: r.isLowStock ? "danger" : r.onHand <= 0 ? "draft" : "valid",
        href: `/dashboard/inventory/item?code=${encodeURIComponent(r.itemCode)}&warehouseId=${encodeURIComponent(r.warehouseId)}`,
        extraBadges: [{ label: `${fmtQty(r.onHand)} ${r.unit}`, tone: r.isLowStock ? "warn" : "valid" }],
      })),
      moreHref: "/dashboard/inventory/on-hand",
      moreLabel: "Mở màn Tồn kho hiện tại",
    })
  }

  return {
    toolName: "query_inventory_stock",
    modelResponse: {
      asOfDate: todayVN,
      warehouse: warehouseFilter ? `${warehouseFilter.code} — ${warehouseFilter.name}` : "Tất cả kho",
      totalItemsMatched: filteredStock.length,
      lowStockCount,
      expiringLotsCount: expiringWithinDays !== null ? allLots.length : undefined,
      expiredLotsCount: expiringWithinDays !== null ? expiredCount : undefined,
      excelExported: Boolean(excelAction),
      items: filteredStock.slice(0, 20).map((r) => ({
        warehouseCode: r.warehouseCode,
        code: r.itemCode,
        name: r.itemName,
        unit: r.unit,
        onHand: r.onHand,
        minStock: r.minStock,
        isSharedOil: r.isSharedOil,
        isLowStock: r.isLowStock,
      })),
      ...(expiringWithinDays !== null
        ? {
            expiringLots: allLots.slice(0, 20).map((l) => ({
              warehouseCode: l.warehouseCode,
              itemCode: l.itemCode,
              itemName: l.itemName,
              lotNo: l.lotNo,
              expiryDate: l.expiryDate,
              daysLeft: l.daysLeft,
              onHand: l.onHand,
              unit: l.unit,
            })),
          }
        : {}),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở Tồn kho hiện tại", href: "/dashboard/inventory/on-hand" }],
  }
}

// ─── Tool 3: query_inventory_documents ───────────────────────────────────────

async function handleQueryInventoryDocuments(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canInventoryView) {
    return {
      toolName: "query_inventory_documents",
      modelResponse: { error: "Bạn không có quyền xem phiếu kho." },
      cards: [],
      quickActions: [],
    }
  }

  const rawType = sanitizeStr(args.document_type, 20).toLowerCase()
  const docType = VALID_DOC_TYPE.has(rawType) ? (rawType as "import" | "export" | "transfer") : ""
  const rawWh = sanitizeStr(args.warehouse_code, 60)
  const rawStatus = sanitizeStr(args.status, 20).toLowerCase()
  const statusFilter = VALID_DOC_STATUS.has(rawStatus) ? rawStatus : ""
  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)
  const keyword = sanitizeStr(args.keyword, 120)
  const wantsExportExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const catalog = await loadInventoryCatalog(ctx.actor.factoryId)
  const warehouseById = new Map(catalog.warehouses.map((w) => [w.id, w]))
  const warehouseFilter = rawWh ? resolveWarehouse(rawWh, catalog.warehouses) : null

  const dbStatusFilter =
    statusFilter === "cho_duyet" ? "posted" : statusFilter || ""

  const docs = await fetchAllPaginated<InventoryDocDbRow>((from, to) => {
    let q = sb
      .from("inventory_documents")
      .select(
        "id, document_type, document_code, document_date, source_warehouse_id, target_warehouse_id, source_name, recipient_name, requester_name, status, approved_at, approved_by_name, notes, created_at",
      )
      .eq("factory_id", ctx.actor.factoryId)
    if (docType) q = q.eq("document_type", docType)
    if (dbStatusFilter) q = q.eq("status", dbStatusFilter)
    if (fromDate) q = q.gte("document_date", fromDate)
    if (toDate) q = q.lte("document_date", toDate)
    return q.order("document_date", { ascending: false }).order("id").range(from, to)
  })

  // Lọc kho + trạng thái phái sinh cho_duyet
  const preFiltered = docs.filter((d) => {
    if (statusFilter === "cho_duyet" && d.approved_at) return false
    if (warehouseFilter) {
      if (d.source_warehouse_id !== warehouseFilter.id && d.target_warehouse_id !== warehouseFilter.id) {
        return false
      }
    }
    return true
  })

  // Tải dòng chi tiết phiếu kho (chunk 200)
  const linesByDoc = new Map<string, InventoryDocLineDbRow[]>()
  const docIds = preFiltered.map((d) => d.id)
  for (let i = 0; i < docIds.length; i += CHUNK) {
    const chunkIds = docIds.slice(i, i + CHUNK)
    const lines = await fetchAllPaginated<InventoryDocLineDbRow>((from, to) =>
      sb
        .from("inventory_document_lines")
        .select("id, document_id, item_id, item_code, item_name, unit, quantity, lot_no, expiry_date, line_notes")
        .eq("factory_id", ctx.actor.factoryId)
        .in("document_id", chunkIds)
        .order("id")
        .range(from, to),
    )
    for (const l of lines) {
      const arr = linesByDoc.get(l.document_id) || []
      arr.push(l)
      linesByDoc.set(l.document_id, arr)
    }
  }

  const matchedDocs = preFiltered.filter((d) => {
    if (!keyword) return true
    const lines = linesByDoc.get(d.id) || []
    const lineText = lines.map((l) => `${l.item_code} ${l.item_name} ${l.lot_no || ""}`).join(" ")
    const s = scoreHybridKeywordMatch(keyword, {
      code: d.document_code,
      title: `${d.source_name || ""} ${d.recipient_name || ""} ${d.requester_name || ""}`,
      desc: d.notes || "",
      extra: lineText,
    })
    return s > 0
  })

  const deriveStatusKey = (d: InventoryDocDbRow): string => {
    if (d.status === "posted" && !d.approved_at) return "cho_duyet"
    return d.status
  }

  const statusCounts: Record<string, number> = {
    draft: 0,
    cho_duyet: 0,
    posted: 0,
    cancelled: 0,
  }
  const typeCounts: Record<string, number> = { import: 0, export: 0, transfer: 0 }

  for (const d of matchedDocs) {
    const sk = deriveStatusKey(d)
    statusCounts[sk] = (statusCounts[sk] || 0) + 1
    typeCounts[d.document_type] = (typeCounts[d.document_type] || 0) + 1
  }

  const whLabelOfDoc = (d: InventoryDocDbRow): string => {
    const src = d.source_warehouse_id ? warehouseById.get(d.source_warehouse_id) : undefined
    const dst = d.target_warehouse_id ? warehouseById.get(d.target_warehouse_id) : undefined
    if (d.document_type === "transfer") {
      return `${src?.code || "?"} → ${dst?.code || "?"}`
    }
    const main = dst || src
    return main ? `${main.code} — ${main.name}` : ""
  }

  // ── Excel 2 sheet ────────────────────────────────────────────────────────
  let excelAction: AssistantExcelAction | null = null
  if (wantsExportExcel && matchedDocs.length > 0) {
    const subtitle = [
      docType ? DOC_TYPE_LABEL[docType] : "Tất cả loại phiếu kho",
      warehouseFilter ? `Kho: ${warehouseFilter.code} — ${warehouseFilter.name}` : "",
      statusFilter ? `Trạng thái: ${INVENTORY_STATUS[statusFilter]?.label || statusFilter}` : "",
      buildDateRangeLabel(fromDate, toDate),
    ]
      .filter(Boolean)
      .join(" · ")

    const detailLineRows: Array<Record<string, string | number | null>> = []
    let lineStt = 1
    for (const d of matchedDocs) {
      const sk = deriveStatusKey(d)
      const stLabel = INVENTORY_STATUS[sk]?.label || sk
      const whLbl = whLabelOfDoc(d)
      for (const l of linesByDoc.get(d.id) || []) {
        detailLineRows.push({
          stt: lineStt++,
          ngay: fmtDateShort(d.document_date),
          so_phieu: d.document_code,
          loai: DOC_TYPE_LABEL[d.document_type] || d.document_type,
          kho: whLbl,
          ma_vt: l.item_code,
          ten_vt: l.item_name,
          dvt: l.unit || "",
          so_luong: round3(Number(l.quantity || 0)),
          so_lo: l.lot_no || "",
          trang_thai: stLabel,
        })
      }
    }

    const suffix = sanitizeFileSegment([docType || "PhieuKho", warehouseFilter?.code || "", fromDate, toDate].filter(Boolean).join("_"), "PhieuKho")
    excelAction = buildSignedExcelAction(ctx, {
      label: `Tải Excel phiếu kho (${matchedDocs.length} phiếu · ${detailLineRows.length} dòng vật tư)`,
      spec: {
        fileName: `PhieuKho_${suffix}.xlsx`,
        sheets: [
          {
            name: "Danh sách phiếu kho",
            title: "DANH SÁCH PHIẾU NHẬP / XUẤT / CHUYỂN KHO",
            subtitle,
            columns: [
              { key: "stt", header: "STT", width: 6, align: "center" },
              { key: "ngay", header: "Ngày", width: 13, align: "center" },
              { key: "so_phieu", header: "Số phiếu", width: 20, align: "center" },
              { key: "loai", header: "Loại phiếu", width: 16, align: "center" },
              { key: "kho", header: "Kho", width: 22 },
              { key: "doi_tuong", header: "Người giao / Người nhận", width: 24 },
              { key: "so_dong", header: "Số dòng VT", width: 12, align: "right", numFmt: "#,##0" },
              { key: "trang_thai", header: "Trạng thái", width: 14, align: "center" },
              { key: "ghi_chu", header: "Ghi chú", width: 28 },
            ],
            rows: matchedDocs.map((d, idx) => {
              const sk = deriveStatusKey(d)
              return {
                stt: idx + 1,
                ngay: fmtDateShort(d.document_date),
                so_phieu: d.document_code,
                loai: DOC_TYPE_LABEL[d.document_type] || d.document_type,
                kho: whLabelOfDoc(d),
                doi_tuong: d.recipient_name || d.source_name || d.requester_name || "",
                so_dong: (linesByDoc.get(d.id) || []).length,
                trang_thai: INVENTORY_STATUS[sk]?.label || sk,
                ghi_chu: d.notes || "",
              }
            }),
          },
          {
            name: "Chi tiết dòng vật tư",
            title: "CHI TIẾT DÒNG VẬT TƯ THEO PHIẾU KHO",
            subtitle,
            columns: [
              { key: "stt", header: "STT", width: 6, align: "center" },
              { key: "ngay", header: "Ngày", width: 13, align: "center" },
              { key: "so_phieu", header: "Số phiếu", width: 20, align: "center" },
              { key: "loai", header: "Loại phiếu", width: 16, align: "center" },
              { key: "kho", header: "Kho", width: 22 },
              { key: "ma_vt", header: "Mã VT", width: 14, align: "center" },
              { key: "ten_vt", header: "Tên vật tư", width: 30 },
              { key: "dvt", header: "ĐVT", width: 10, align: "center" },
              { key: "so_luong", header: "Số lượng", width: 14, align: "right", numFmt: "#,##0.###" },
              { key: "so_lo", header: "Số lô", width: 16, align: "center" },
              { key: "trang_thai", header: "Trạng thái", width: 14, align: "center" },
            ],
            rows: detailLineRows,
          },
        ],
      },
      autoDownload: true,
    })
  }

  // ── UI Cards ─────────────────────────────────────────────────────────────
  const cardItems: AssistantCardItem[] = matchedDocs.slice(0, 12).map((d) => {
    const sk = deriveStatusKey(d)
    const st = INVENTORY_STATUS[sk] || { label: sk, tone: "draft" as StatusTone }
    const lines = linesByDoc.get(d.id) || []
    const previewItems = lines
      .slice(0, 2)
      .map((l) => `${l.item_code} (${fmtQty(Number(l.quantity || 0))} ${l.unit || ""})`)
      .join(", ")
    const suffixMore = lines.length > 2 ? ` +${lines.length - 2} mã` : ""
    return {
      id: d.id,
      code: d.document_code,
      title: `${DOC_TYPE_LABEL[d.document_type] || d.document_type} · ${whLabelOfDoc(d)}`,
      subtitle: [previewItems + suffixMore, d.recipient_name || d.source_name || ""].filter(Boolean).join(" — "),
      date: fmtDateShort(d.document_date),
      statusLabel: st.label,
      statusTone: st.tone,
      href: `/dashboard/inventory/document/${d.document_type}/${d.id}`,
      extraBadges: [{ label: `${lines.length} dòng VT`, tone: "info" }],
    }
  })

  const listHref =
    docType === "import"
      ? "/dashboard/inventory/receipts"
      : docType === "export"
        ? "/dashboard/inventory/issues"
        : docType === "transfer"
          ? "/dashboard/inventory/transfers"
          : "/dashboard/inventory"

  const cards: AssistantCard[] =
    matchedDocs.length > 0
      ? [
          {
            id: "inventory-documents",
            title: docType ? DOC_TYPE_LABEL[docType] : "Phiếu nhập / xuất / chuyển kho",
            kpiLabel: `${matchedDocs.length} phiếu · Đã ghi sổ: ${statusCounts.posted} · Chờ duyệt: ${statusCounts.cho_duyet}`,
            totalCount: matchedDocs.length,
            items: cardItems,
            moreHref: listHref,
            moreLabel: "Mở danh sách phiếu kho",
          },
        ]
      : []

  return {
    toolName: "query_inventory_documents",
    modelResponse: {
      totalCount: matchedDocs.length,
      dateRange: buildDateRangeLabel(fromDate, toDate),
      warehouse: warehouseFilter ? `${warehouseFilter.code} — ${warehouseFilter.name}` : "Tất cả kho",
      typeCounts,
      statusCounts,
      excelExported: Boolean(excelAction),
      items: matchedDocs.slice(0, 15).map((d) => {
        const sk = deriveStatusKey(d)
        const lines = linesByDoc.get(d.id) || []
        return {
          document_code: d.document_code,
          document_type: DOC_TYPE_LABEL[d.document_type] || d.document_type,
          document_date: d.document_date,
          warehouse: whLabelOfDoc(d),
          status: INVENTORY_STATUS[sk]?.label || sk,
          lineCount: lines.length,
          recipientOrSource: d.recipient_name || d.source_name || d.requester_name || null,
        }
      }),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở phân hệ Quản lý kho", href: listHref }],
  }
}

// ─── Dispatcher ──────────────────────────────────────────────────────────────

export async function executeInventoryTool(
  ctx: AssistantActorContext,
  toolName: string,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  switch (toolName) {
    case "query_inventory_usage":
      return handleQueryInventoryUsage(ctx, args)
    case "query_inventory_stock":
      return handleQueryInventoryStock(ctx, args)
    case "query_inventory_documents":
      return handleQueryInventoryDocuments(ctx, args)
    default:
      return {
        toolName,
        modelResponse: { error: `Công cụ kho không tồn tại: ${toolName}` },
        cards: [],
        quickActions: [],
      }
  }
}
