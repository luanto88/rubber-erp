// Domain Tools: Module Bảo trì (GĐ 2 — Vật tư theo thiết bị, Biên bản bảo trì, Tổng hợp chi phí).
// Tuân thủ Rule 33: Zero Hallucination, Zero Raw SQL, Strict Permission Parity, Read-Only mặc định.
// Quy tắc khóa giá bất biến: Nếu `!ctx.canMaintenanceCost` → ẩn tuyệt đối Đơn giá / Thành tiền / Công thợ / Tổng chi phí
// ở cả modelResponse, cards lẫn file Excel.

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { BO_PHAN_LIST } from "@/lib/bo-phan"
import { buildUsdRates, convertWithRates, currencySymbol } from "@/lib/currency"
import { normalizeMaterialName } from "@/lib/equipment-qr"
import { MAINTENANCE_STATUS, type StatusTone } from "@/app/dashboard/_components/doc-ui/status-registry"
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
const ACTIVE_RECORD_STATUSES = ["da_duyet", "cho_duyet"] as const
const VALID_HANG_MUC = new Set(["Sửa chữa", "Bảo dưỡng"])
const VALID_NGUON = new Set(["trong_kho", "ben_ngoai", "gia_cong"])
const VALID_LOAI_SC = new Set(["lon", "nho"])
const VALID_TRANG_THAI = new Set(["cho_duyet", "da_duyet", "tu_choi", "huy"])
const VALID_COST_GROUP = new Set(["equipment", "bo_phan", "month", "nguon_chi"])

const NGUON_LABELS: Record<string, string> = {
  trong_kho: "Trong kho",
  ben_ngoai: "Mua ngoài",
  gia_cong: "Gia công",
}

const STATUS_META = MAINTENANCE_STATUS

export const MAINTENANCE_TOOL_NAMES = new Set<string>([
  "query_equipment_materials",
  "query_maintenance_records",
  "query_maintenance_cost_summary",
])

// ─── Declarations ────────────────────────────────────────────────────────────

export function getMaintenanceFunctionDeclarations(
  ctx: AssistantActorContext,
): Array<Record<string, unknown>> {
  const decls: Array<Record<string, unknown>> = []

  if (ctx.canMaintenanceView || ctx.canMaintenanceQrLookup) {
    decls.push({
      name: "query_equipment_materials",
      description:
        "Tra cứu, tổng hợp và xuất Excel (2 sheet: Tổng hợp vật tư + Chi tiết theo biên bản) các vật tư / phụ tùng đã thay thế trong quá trình sửa chữa, bảo dưỡng cho thiết bị máy móc (maintenance_assets) hoặc xe Đội xe (dispatch_vehicles). Phù hợp câu hỏi như: 'Tạo file tổng hợp vật tư sửa chữa cho máy cán 3 trục 1 mã MC-3T1 từ 1/2/2026 đến 31/5/2026'.",
      parameters: {
        type: "OBJECT",
        properties: {
          equipment_keyword: {
            type: "STRING",
            description: "Mã thiết bị (vd: MC-3T1), tên thiết bị (vd: máy cán 3 trục 1) hoặc biển số xe.",
          },
          material_keyword: {
            type: "STRING",
            description: "Tên hoặc mã vật tư cần lọc (vd: bạc đạn, dao băm).",
          },
          bo_phan: {
            type: "STRING",
            description: "Bộ phận (Mủ tạp, Mủ nước, Nước thải, Biomass, Đội xe, Văn phòng, Khác).",
          },
          hang_muc: {
            type: "STRING",
            enum: ["Sửa chữa", "Bảo dưỡng"],
            description: "Hạng mục bảo trì.",
          },
          nguon: {
            type: "STRING",
            enum: ["trong_kho", "ben_ngoai", "gia_cong"],
            description: "Nguồn vật tư.",
          },
          from_date: { type: "STRING", description: "Ngày bắt đầu YYYY-MM-DD." },
          to_date: { type: "STRING", description: "Ngày kết thúc YYYY-MM-DD." },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu người dùng muốn tạo/xuất file Excel (.xlsx) tổng hợp.",
          },
        },
      },
    })
  }

  if (ctx.canMaintenanceView) {
    decls.push({
      name: "query_maintenance_records",
      description:
        "Lọc, đếm và xuất Excel danh sách biên bản sửa chữa / bảo dưỡng (maintenance_records). Tự động áp dụng phạm vi quyền 'Của tôi' nếu người dùng không có quyền xem tất cả.",
      parameters: {
        type: "OBJECT",
        properties: {
          from_date: { type: "STRING", description: "Ngày bắt đầu YYYY-MM-DD." },
          to_date: { type: "STRING", description: "Ngày kết thúc YYYY-MM-DD." },
          bo_phan: {
            type: "STRING",
            description: "Bộ phận (Mủ tạp, Mủ nước, Nước thải, Biomass, Đội xe, Văn phòng, Khác).",
          },
          equipment_keyword: {
            type: "STRING",
            description: "Mã thiết bị, tên thiết bị hoặc biển số xe.",
          },
          hang_muc: {
            type: "STRING",
            enum: ["Sửa chữa", "Bảo dưỡng"],
            description: "Hạng mục bảo trì.",
          },
          loai_sua_chua: {
            type: "STRING",
            enum: ["lon", "nho"],
            description: "Phân loại sửa chữa lớn hoặc nhỏ.",
          },
          trang_thai: {
            type: "STRING",
            enum: ["cho_duyet", "da_duyet", "tu_choi", "huy"],
            description: "Trạng thái biên bản.",
          },
          keyword: {
            type: "STRING",
            description: "Từ khóa tìm theo mã biên bản, nội dung hư hỏng, cách khắc phục, ghi chú.",
          },
          only_mine: {
            type: "BOOLEAN",
            description: "True nếu người dùng hỏi riêng các biên bản của mình.",
          },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu người dùng muốn xuất file Excel (.xlsx).",
          },
        },
      },
    })
  }

  if (ctx.canMaintenanceCost) {
    decls.push({
      name: "query_maintenance_cost_summary",
      description:
        "Tổng hợp chi phí bảo trì (vật tư + công thợ, quy đổi chuẩn sang USD theo tỷ giá nhà máy) theo thiết bị, bộ phận, tháng hoặc nguồn chi (phòng ban chi trả) và xuất Excel. Chỉ dành cho người có quyền xem chi phí bảo trì.",
      parameters: {
        type: "OBJECT",
        properties: {
          from_date: { type: "STRING", description: "Ngày bắt đầu YYYY-MM-DD." },
          to_date: { type: "STRING", description: "Ngày kết thúc YYYY-MM-DD." },
          bo_phan: {
            type: "STRING",
            description: "Bộ phận (Mủ tạp, Mủ nước, Nước thải, Biomass, Đội xe, Văn phòng, Khác).",
          },
          equipment_keyword: {
            type: "STRING",
            description: "Mã thiết bị, tên thiết bị hoặc biển số xe.",
          },
          hang_muc: {
            type: "STRING",
            enum: ["Sửa chữa", "Bảo dưỡng"],
            description: "Hạng mục bảo trì.",
          },
          nguon_chi: {
            type: "STRING",
            description: "Mã phòng ban chi trả (vd: NMCB, KT, KHXD).",
          },
          group_by: {
            type: "STRING",
            enum: ["equipment", "bo_phan", "month", "nguon_chi"],
            description: "Nhóm tổng hợp theo: equipment (thiết bị), bo_phan (bộ phận), month (tháng), nguon_chi (nguồn chi). Mặc định: bo_phan.",
          },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu người dùng muốn xuất file Excel (.xlsx) tổng hợp chi phí.",
          },
        },
      },
    })
  }

  return decls
}

// ─── Shared DB helpers for Maintenance ───────────────────────────────────────

type AssetCatalogRow = {
  id: string
  ma_tb: string
  ten_tb: string
  bo_phan: string
  loai: string | null
  bien_so: string | null
  trang_thai: string | null
}

type VehicleCatalogRow = {
  id: string
  code: string
  name: string
  vehicle_type: string | null
  plate_number: string | null
  is_active: boolean | null
}

type EquipmentMatch = {
  kind: "asset" | "vehicle"
  id: string
  code: string
  name: string
  boPhan: string
  plateNumber: string | null
  score: number
}

type MaintenanceRecordDbRow = {
  id: string
  ma_bb: string | null
  hang_muc: string
  bo_phan: string
  ngay: string | null
  trang_thai: string
  nguoi_tao: string | null
  created_by: string | null
  nv_phu_trach: string | null
  phu_trach_bao_tri: string | null
  nguoi_thuc_hien: string[] | null
  noi_dung_chung: string | null
  nguyen_nhan_chung: string | null
  cac_khac_phuc_chung: string | null
  ghi_chu: string | null
  created_at: string | null
}

type MaintenanceLineDbRow = {
  id: string
  record_id: string
  asset_id: string | null
  dispatch_vehicle_id: string | null
  ma_tb: string | null
  ten_tb: string | null
  ten_tai_xe: string | null
  noi_dung: string | null
  nguyen_nhan: string | null
  cac_khac_phuc: string | null
  loai_sua_chua: string | null
  chi_phi_dk: number | null
  cong_tho: number | null
  loai_tien: string | null
  sort_order: number | null
}

type MaintenanceMaterialDbRow = {
  id: string
  line_id: string
  record_id: string
  nguon: string
  inventory_item_id: string | null
  ten_vat_tu: string
  dvt: string | null
  so_luong: number | null
  don_gia: number | null
  loai_tien: string | null
  thanh_tien: number | null
  nguon_chi: string | null
  sort_order: number | null
}

function resolveBoPhanFilter(raw: string): string | null {
  const s = raw.trim()
  if (!s) return null
  const norm = normalizeVi(s)
  if (!norm) return null
  for (const bp of BO_PHAN_LIST) {
    const bpNorm = normalizeVi(bp)
    if (bpNorm === norm || bpNorm.includes(norm) || norm.includes(bpNorm)) {
      return bp
    }
  }
  return null
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

function fmtCurrencyAmount(amount: number, loaiTien: string): string {
  const sym = currencySymbol(loaiTien)
  const formatted = round2(amount).toLocaleString("en-US", { maximumFractionDigits: 2 })
  return loaiTien === "USD" ? `${sym}${formatted}` : `${formatted} ${loaiTien}`
}

function mergeText(common: string | null | undefined, own: string | null | undefined): string {
  return [common, own]
    .map((s) => (s || "").trim())
    .filter(Boolean)
    .join(" — ")
}

function buildDateRangeLabel(fromDate: string, toDate: string): string {
  if (fromDate && toDate) return `Từ ${fmtDateShort(fromDate)} đến ${fmtDateShort(toDate)}`
  if (fromDate) return `Từ ${fmtDateShort(fromDate)}`
  if (toDate) return `Đến ${fmtDateShort(toDate)}`
  return "Toàn bộ thời gian"
}

async function loadFactoryUsdRates(factoryId: string): Promise<Record<string, number>> {
  const sb = getSupabaseAdmin()
  const { data } = await sb
    .from("factories")
    .select("ty_gia_usd_vnd, ty_gia_usd_khr")
    .eq("id", factoryId)
    .maybeSingle()
  const row = (data || {}) as { ty_gia_usd_vnd?: number | null; ty_gia_usd_khr?: number | null }
  return buildUsdRates({
    vnd: Number(row.ty_gia_usd_vnd) || null,
    khr: Number(row.ty_gia_usd_khr) || null,
  })
}

async function loadEquipmentCatalog(factoryId: string): Promise<{
  assets: AssetCatalogRow[]
  vehicles: VehicleCatalogRow[]
}> {
  const sb = getSupabaseAdmin()
  const [assetsRes, vehiclesRes] = await Promise.all([
    sb
      .from("maintenance_assets")
      .select("id, ma_tb, ten_tb, bo_phan, loai, bien_so, trang_thai")
      .eq("factory_id", factoryId)
      .order("ma_tb"),
    sb
      .from("dispatch_vehicles")
      .select("id, code, name, vehicle_type, plate_number, is_active")
      .eq("factory_id", factoryId)
      .order("code"),
  ])
  if (assetsRes.error) throw new Error(assetsRes.error.message)
  if (vehiclesRes.error) throw new Error(vehiclesRes.error.message)
  return {
    assets: (assetsRes.data || []) as AssetCatalogRow[],
    vehicles: (vehiclesRes.data || []) as VehicleCatalogRow[],
  }
}

/**
 * Khớp từ khóa thiết bị/xe thông minh:
 * - Ưu tiên cao nhất cho khớp chính xác mã thiết bị / mã xe / biển số (kể cả khi mã nằm trong chuỗi dài
 *   như "máy cán 3 trục 1 mã MC-3T1").
 * - Fallback sang `scoreHybridKeywordMatch` trên tên + mã + bộ phận.
 */
function matchEquipmentCatalog(
  keyword: string,
  assets: AssetCatalogRow[],
  vehicles: VehicleCatalogRow[],
  boPhanFilter: string | null,
): EquipmentMatch[] {
  const raw = keyword.trim()
  if (!raw) return []
  const qNorm = normalizeVi(raw)
  if (!qNorm) return []
  const qCompact = qNorm.replace(/[\s/-]+/g, "")
  const rawUpperTokens = raw
    .toUpperCase()
    .split(/[\s,;()]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)

  const candidates: EquipmentMatch[] = []

  const scoreItem = (code: string, name: string, plate: string | null, boPhan: string): number => {
    const codeNorm = normalizeVi(code)
    const codeCompact = codeNorm.replace(/[\s/-]+/g, "")
    const plateNorm = normalizeVi(plate || "")
    const plateCompact = plateNorm.replace(/[\s/-]+/g, "")
    const codeUpper = code.trim().toUpperCase()

    // Khớp tuyệt đối mã thiết bị / mã xe / biển số
    if (codeNorm && (codeNorm === qNorm || codeCompact === qCompact)) return 1.0
    if (plateNorm && (plateNorm === qNorm || plateCompact === qCompact)) return 0.99
    // Mã thiết bị xuất hiện nguyên vẹn như 1 token trong câu (VD: "máy cán 3 trục 1 mã MC-3T1")
    if (codeUpper.length >= 2 && rawUpperTokens.includes(codeUpper)) return 0.98
    if (codeNorm.length >= 3 && qNorm.includes(codeNorm)) return 0.95
    if (plateNorm.length >= 4 && qNorm.includes(plateNorm)) return 0.94

    return scoreHybridKeywordMatch(raw, {
      code,
      title: name,
      desc: plate || "",
      extra: boPhan,
    })
  }

  for (const a of assets) {
    if (boPhanFilter && a.bo_phan !== boPhanFilter) continue
    const s = scoreItem(a.ma_tb, a.ten_tb, a.bien_so, a.bo_phan)
    if (s > 0) {
      candidates.push({
        kind: "asset",
        id: a.id,
        code: a.ma_tb,
        name: a.ten_tb,
        boPhan: a.bo_phan,
        plateNumber: a.bien_so,
        score: s,
      })
    }
  }

  for (const v of vehicles) {
    if (boPhanFilter && boPhanFilter !== "Đội xe") continue
    const s = scoreItem(v.code, v.name || v.code, v.plate_number, "Đội xe")
    if (s > 0) {
      candidates.push({
        kind: "vehicle",
        id: v.id,
        code: v.code,
        name: v.name || v.code,
        boPhan: "Đội xe",
        plateNumber: v.plate_number,
        score: s,
      })
    }
  }

  candidates.sort((a, b) => b.score - a.score || a.code.localeCompare(b.code, "vi"))

  // Nếu có ứng viên khớp chính xác mã (>= 0.95), chỉ giữ các ứng viên cùng đẳng cấp mã đó
  // để tránh nhiễu từ các máy khác cùng tên gần giống (vd "máy cán 3 trục 1 mã MC-3T1" không kéo thêm MC-3T2).
  if (candidates.length > 0 && candidates[0].score >= 0.95) {
    return candidates.filter((c) => c.score >= 0.94)
  }
  return candidates.slice(0, 25)
}

function lineMatchesKeywordFallback(line: MaintenanceLineDbRow, keyword: string): boolean {
  const s = scoreHybridKeywordMatch(keyword, {
    code: line.ma_tb || "",
    title: line.ten_tb || "",
    desc: line.ten_tai_xe || "",
  })
  return s >= 0.6
}

async function fetchMaintenanceRecords(
  factoryId: string,
  opts: {
    fromDate?: string
    toDate?: string
    hangMuc?: string
    boPhan?: string | null
    statuses: readonly string[]
  },
): Promise<MaintenanceRecordDbRow[]> {
  const sb = getSupabaseAdmin()
  return fetchAllPaginated<MaintenanceRecordDbRow>((from, to) => {
    let q = sb
      .from("maintenance_records")
      .select(
        "id, ma_bb, hang_muc, bo_phan, ngay, trang_thai, nguoi_tao, created_by, nv_phu_trach, phu_trach_bao_tri, nguoi_thuc_hien, noi_dung_chung, nguyen_nhan_chung, cac_khac_phuc_chung, ghi_chu, created_at",
      )
      .eq("factory_id", factoryId)
      .in("trang_thai", [...opts.statuses])
    if (opts.fromDate) q = q.gte("ngay", opts.fromDate)
    if (opts.toDate) q = q.lte("ngay", opts.toDate)
    if (opts.hangMuc) q = q.eq("hang_muc", opts.hangMuc)
    if (opts.boPhan) q = q.eq("bo_phan", opts.boPhan)
    return q.order("ngay", { ascending: false }).order("id").range(from, to)
  })
}

async function fetchLinesByRecordIds(
  factoryId: string,
  recordIds: string[],
): Promise<MaintenanceLineDbRow[]> {
  if (recordIds.length === 0) return []
  const sb = getSupabaseAdmin()
  const out: MaintenanceLineDbRow[] = []
  for (let i = 0; i < recordIds.length; i += CHUNK) {
    const chunkIds = recordIds.slice(i, i + CHUNK)
    const rows = await fetchAllPaginated<MaintenanceLineDbRow>((from, to) =>
      sb
        .from("maintenance_record_lines")
        .select(
          "id, record_id, asset_id, dispatch_vehicle_id, ma_tb, ten_tb, ten_tai_xe, noi_dung, nguyen_nhan, cac_khac_phuc, loai_sua_chua, chi_phi_dk, cong_tho, loai_tien, sort_order",
        )
        .eq("factory_id", factoryId)
        .in("record_id", chunkIds)
        .order("id")
        .range(from, to),
    )
    out.push(...rows)
  }
  return out
}

async function fetchMaterialsByLineIds(
  factoryId: string,
  lineIds: string[],
  nguonFilter?: string,
): Promise<MaintenanceMaterialDbRow[]> {
  if (lineIds.length === 0) return []
  const sb = getSupabaseAdmin()
  const out: MaintenanceMaterialDbRow[] = []
  for (let i = 0; i < lineIds.length; i += CHUNK) {
    const chunkIds = lineIds.slice(i, i + CHUNK)
    const rows = await fetchAllPaginated<MaintenanceMaterialDbRow>((from, to) => {
      let q = sb
        .from("maintenance_materials")
        .select(
          "id, line_id, record_id, nguon, inventory_item_id, ten_vat_tu, dvt, so_luong, don_gia, loai_tien, thanh_tien, nguon_chi, sort_order",
        )
        .eq("factory_id", factoryId)
        .in("line_id", chunkIds)
      if (nguonFilter) q = q.eq("nguon", nguonFilter)
      return q.order("id").range(from, to)
    })
    out.push(...rows)
  }
  return out
}

async function fetchInventoryItemMap(
  factoryId: string,
  itemIds: string[],
): Promise<Map<string, { code: string | null; name: string | null }>> {
  const map = new Map<string, { code: string | null; name: string | null }>()
  if (itemIds.length === 0) return map
  const sb = getSupabaseAdmin()
  for (let i = 0; i < itemIds.length; i += CHUNK) {
    const { data, error } = await sb
      .from("inventory_items")
      .select("id, code, name")
      .eq("factory_id", factoryId)
      .in("id", itemIds.slice(i, i + CHUNK))
    if (error) throw new Error(error.message)
    for (const row of (data || []) as Array<{ id: string; code: string | null; name: string | null }>) {
      map.set(row.id, { code: row.code, name: row.name })
    }
  }
  return map
}

/**
 * Lấy danh sách `maintenance_records.id` mà user có tên trong luồng ký (`nguoi_ky` + `yeu_cau_ky`).
 * Mirror chính xác `/api/signing/my-records?modun=maintenance`.
 */
async function loadMyMaintenanceSignerRecordIds(
  factoryId: string,
  userId: string,
): Promise<Set<string>> {
  const sb = getSupabaseAdmin()
  const yeuCauRows = await fetchAllPaginated<{ yeu_cau_id: string }>((from, to) =>
    sb
      .from("nguoi_ky")
      .select("yeu_cau_id")
      .eq("user_id", userId)
      .eq("factory_id", factoryId)
      .order("yeu_cau_id", { ascending: true })
      .range(from, to),
  )
  const yeuCauIds = [...new Set(yeuCauRows.map((r) => r.yeu_cau_id).filter(Boolean))]
  const banGhiIds = new Set<string>()
  for (let i = 0; i < yeuCauIds.length; i += CHUNK) {
    const { data, error } = await sb
      .from("yeu_cau_ky")
      .select("ban_ghi_id")
      .in("id", yeuCauIds.slice(i, i + CHUNK))
      .eq("factory_id", factoryId)
      .eq("modun", "maintenance")
      .neq("trang_thai", "huy")
    if (error) throw new Error(error.message)
    for (const r of (data || []) as Array<{ ban_ghi_id: string | null }>) {
      if (r.ban_ghi_id) banGhiIds.add(r.ban_ghi_id)
    }
  }
  return banGhiIds
}

function isMyRecordServer(
  ctx: AssistantActorContext,
  rec: MaintenanceRecordDbRow,
  signerIds: ReadonlySet<string>,
): boolean {
  if (signerIds.has(rec.id)) return true
  if (rec.created_by && rec.created_by === ctx.actor.userId) return true
  const myNames = [ctx.userFullName, ctx.userUsername]
    .map((n) => (n || "").trim().toLowerCase())
    .filter(Boolean)
  if (myNames.length === 0) return false
  return [rec.nguoi_tao, rec.nv_phu_trach, rec.phu_trach_bao_tri].some(
    (n) => !!n && myNames.includes(n.trim().toLowerCase()),
  )
}

function resolveLineEquipmentLabel(
  line: MaintenanceLineDbRow,
  assetById: Map<string, AssetCatalogRow>,
  vehicleById: Map<string, VehicleCatalogRow>,
): { key: string; code: string; name: string; label: string; boPhan: string } {
  if (line.asset_id && assetById.has(line.asset_id)) {
    const a = assetById.get(line.asset_id)!
    return {
      key: `a:${a.id}`,
      code: a.ma_tb,
      name: a.ten_tb,
      label: a.ma_tb ? `${a.ma_tb} — ${a.ten_tb}` : a.ten_tb,
      boPhan: a.bo_phan,
    }
  }
  if (line.dispatch_vehicle_id && vehicleById.has(line.dispatch_vehicle_id)) {
    const v = vehicleById.get(line.dispatch_vehicle_id)!
    const nm = v.name || v.code
    return {
      key: `v:${v.id}`,
      code: v.code,
      name: nm,
      label: v.code ? `${v.code} — ${nm}` : nm,
      boPhan: "Đội xe",
    }
  }
  const code = (line.ma_tb || "").trim()
  const name = (line.ten_tb || "").trim() || code || "(Không rõ thiết bị)"
  return {
    key: `t:${normalizeVi(code || name)}`,
    code,
    name,
    label: code && name !== code ? `${code} — ${name}` : name,
    boPhan: "",
  }
}

// ─── Tool 1: query_equipment_materials ───────────────────────────────────────

async function handleQueryEquipmentMaterials(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canMaintenanceView && !ctx.canMaintenanceQrLookup) {
    return {
      toolName: "query_equipment_materials",
      modelResponse: { error: "Bạn không có quyền tra cứu vật tư bảo trì thiết bị." },
      cards: [],
      quickActions: [],
    }
  }

  const equipmentKeyword = sanitizeStr(args.equipment_keyword, 120)
  const materialKeyword = sanitizeStr(args.material_keyword, 120)
  const rawBoPhan = sanitizeStr(args.bo_phan, 60)
  const boPhanFilter = rawBoPhan ? resolveBoPhanFilter(rawBoPhan) : null
  const rawHangMuc = sanitizeStr(args.hang_muc, 30)
  const hangMuc = VALID_HANG_MUC.has(rawHangMuc) ? rawHangMuc : ""
  const rawNguon = sanitizeStr(args.nguon, 30)
  const nguon = VALID_NGUON.has(rawNguon) ? rawNguon : ""
  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)
  const wantsExportExcel = sanitizeBool(args.wants_export_excel)
  const canSeeCost = ctx.canMaintenanceCost

  const catalog = await loadEquipmentCatalog(ctx.actor.factoryId)
  const assetById = new Map(catalog.assets.map((a) => [a.id, a]))
  const vehicleById = new Map(catalog.vehicles.map((v) => [v.id, v]))

  let matchedEquipments: EquipmentMatch[] = []
  const matchedAssetIds = new Set<string>()
  const matchedVehicleIds = new Set<string>()
  let useLineFallbackMatch = false

  if (equipmentKeyword) {
    matchedEquipments = matchEquipmentCatalog(
      equipmentKeyword,
      catalog.assets,
      catalog.vehicles,
      boPhanFilter,
    )
    for (const eq of matchedEquipments) {
      if (eq.kind === "asset") matchedAssetIds.add(eq.id)
      else matchedVehicleIds.add(eq.id)
    }
    if (matchedEquipments.length === 0) {
      useLineFallbackMatch = true
    }
  }

  // Nếu đã khớp đúng thiết bị cụ thể và user KHÔNG yêu cầu lọc riêng bộ phận, không ràng buộc bo_phan trên record
  // (vì biên bản cũ của thiết bị đó có thể ghi bộ phận cũ — mirror logic records/page.tsx).
  const recordBoPhanFilter = matchedEquipments.length > 0 && !rawBoPhan ? null : boPhanFilter

  const records = await fetchMaintenanceRecords(ctx.actor.factoryId, {
    fromDate,
    toDate,
    hangMuc,
    boPhan: recordBoPhanFilter,
    statuses: ACTIVE_RECORD_STATUSES,
  })
  const recordById = new Map(records.map((r) => [r.id, r]))
  const recordIds = records.map((r) => r.id)

  const allLines = await fetchLinesByRecordIds(ctx.actor.factoryId, recordIds)
  const filteredLines = allLines.filter((l) => {
    if (!recordById.has(l.record_id)) return false
    if (!equipmentKeyword) return true
    if (matchedAssetIds.size > 0 || matchedVehicleIds.size > 0) {
      if (l.asset_id && matchedAssetIds.has(l.asset_id)) return true
      if (l.dispatch_vehicle_id && matchedVehicleIds.has(l.dispatch_vehicle_id)) return true
      // Dòng dữ liệu cũ chưa gắn asset_id nhưng mã trùng thiết bị đã khớp
      const lineCodeNorm = normalizeVi(l.ma_tb || "")
      if (lineCodeNorm && matchedEquipments.some((eq) => normalizeVi(eq.code) === lineCodeNorm)) {
        return true
      }
      return false
    }
    return useLineFallbackMatch && lineMatchesKeywordFallback(l, equipmentKeyword)
  })

  const lineById = new Map(filteredLines.map((l) => [l.id, l]))
  const lineIds = filteredLines.map((l) => l.id)
  const rawMaterials = await fetchMaterialsByLineIds(ctx.actor.factoryId, lineIds, nguon || undefined)

  const usable = rawMaterials.filter(
    (m) => lineById.has(m.line_id) && recordById.has(m.record_id) && (m.inventory_item_id || normalizeMaterialName(m.ten_vat_tu)),
  )

  const itemIds = [...new Set(usable.map((m) => m.inventory_item_id).filter((v): v is string => !!v))]
  const [itemById, usdRates] = await Promise.all([
    fetchInventoryItemMap(ctx.actor.factoryId, itemIds),
    canSeeCost ? loadFactoryUsdRates(ctx.actor.factoryId) : Promise.resolve(buildUsdRates({})),
  ])

  const itemIdOf = (m: MaintenanceMaterialDbRow) =>
    m.inventory_item_id && itemById.has(m.inventory_item_id) ? m.inventory_item_id : null

  // Gom nhóm y hệt loadEquipmentMaterials (src/lib/equipment-lookup.ts)
  const keyByNorm = new Map<string, string>()
  for (const m of usable) {
    const itemId = itemIdOf(m)
    if (!itemId) continue
    const key = `i:${itemId}`
    for (const n of [normalizeMaterialName(itemById.get(itemId)?.name), normalizeMaterialName(m.ten_vat_tu)]) {
      if (n && !keyByNorm.has(n)) keyByNorm.set(n, key)
    }
  }

  type MaterialGroupAcc = {
    key: string
    itemId: string | null
    rows: MaintenanceMaterialDbRow[]
  }
  const accs = new Map<string, MaterialGroupAcc>()
  for (const m of usable) {
    const norm = normalizeMaterialName(m.ten_vat_tu)
    const itemId = itemIdOf(m)
    const key = itemId ? `i:${itemId}` : keyByNorm.get(norm) || `n:${norm || "?"}`
    const acc = accs.get(key) || { key, itemId: key.startsWith("i:") ? key.slice(2) : null, rows: [] }
    acc.rows.push(m)
    accs.set(key, acc)
  }

  const matKeywordNorm = normalizeMaterialName(materialKeyword)

  type AggGroup = {
    key: string
    itemCode: string | null
    name: string
    nguonLabels: string[]
    dvtDisplay: string
    primaryQty: number
    totalsDisplay: string
    times: number
    lastDate: string | null
    costsByCurrency: Array<{ loai_tien: string; amount: number }>
    totalUsd: number
    rows: MaintenanceMaterialDbRow[]
  }

  const groups: AggGroup[] = []
  for (const acc of accs.values()) {
    const item = acc.itemId ? itemById.get(acc.itemId) : undefined
    const nameCount = new Map<string, number>()
    for (const r of acc.rows) {
      const n = (r.ten_vat_tu || "").trim()
      if (n) nameCount.set(n, (nameCount.get(n) || 0) + 1)
    }
    const names = [...nameCount.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n)
    const name = (item?.name || "").trim() || names[0] || "(Không tên)"

    if (matKeywordNorm) {
      const hay = [name, item?.code || "", ...names].map(normalizeMaterialName)
      if (!hay.some((h) => h.includes(matKeywordNorm))) continue
    }

    const recIds = [...new Set(acc.rows.map((r) => r.record_id))]
    const unitAcc = new Map<string, { qty: number; spellings: Map<string, number> }>()
    const nguonSet = new Set<string>()
    const costMap = new Map<string, number>()
    let totalUsd = 0

    for (const r of acc.rows) {
      const rawUnit = (r.dvt || "").trim()
      const uKey = normalizeMaterialName(rawUnit)
      const uEntry = unitAcc.get(uKey) || { qty: 0, spellings: new Map<string, number>() }
      uEntry.qty += Number(r.so_luong ?? 0)
      if (rawUnit) uEntry.spellings.set(rawUnit, (uEntry.spellings.get(rawUnit) || 0) + 1)
      unitAcc.set(uKey, uEntry)
      if (r.nguon) nguonSet.add(r.nguon)

      if (canSeeCost) {
        const amt = r.thanh_tien != null ? Number(r.thanh_tien) : Number(r.so_luong ?? 0) * Number(r.don_gia ?? 0)
        if (Number.isFinite(amt) && amt > 0) {
          const cur = (r.loai_tien || "USD").toUpperCase()
          costMap.set(cur, (costMap.get(cur) || 0) + amt)
          totalUsd += convertWithRates(amt, cur, "USD", usdRates)
        }
      }
    }

    const namedUnits = [...unitAcc.keys()].filter(Boolean)
    const blankUnit = unitAcc.get("")
    if (blankUnit && namedUnits.length === 1) {
      unitAcc.get(namedUnits[0])!.qty += blankUnit.qty
      unitAcc.delete("")
    }

    const totals = [...unitAcc.values()]
      .map((u) => ({
        dvt: [...u.spellings.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "",
        qty: round3(u.qty),
      }))
      .sort((a, b) => b.qty - a.qty)

    const dvtDisplay = totals.map((t) => t.dvt).filter(Boolean).join(" / ") || "—"
    const primaryQty = totals.length === 1 ? totals[0].qty : round3(totals.reduce((s, t) => s + t.qty, 0))
    const totalsDisplay = totals.map((t) => `${t.qty}${t.dvt ? ` ${t.dvt}` : ""}`).join(" + ")

    const lastDate =
      [...recIds]
        .map((id) => (recordById.get(id)?.ngay || "").slice(0, 10))
        .filter(Boolean)
        .sort()
        .at(-1) || null

    groups.push({
      key: acc.key,
      itemCode: item?.code || null,
      name,
      nguonLabels: [...nguonSet].map((ng) => NGUON_LABELS[ng] || ng),
      dvtDisplay,
      primaryQty,
      totalsDisplay,
      times: recIds.length,
      lastDate,
      costsByCurrency: canSeeCost
        ? [...costMap.entries()].map(([loai_tien, amount]) => ({ loai_tien, amount: round2(amount) }))
        : [],
      totalUsd: canSeeCost ? round2(totalUsd) : 0,
      rows: acc.rows,
    })
  }

  groups.sort(
    (a, b) =>
      b.times - a.times ||
      b.primaryQty - a.primaryQty ||
      (b.lastDate || "").localeCompare(a.lastDate || "") ||
      a.name.localeCompare(b.name, "vi"),
  )

  // Flatten các dòng chi tiết (đã lọc theo material_keyword)
  const detailRows = groups.flatMap((g) =>
    g.rows.map((m) => {
      const rec = recordById.get(m.record_id)!
      const line = lineById.get(m.line_id)!
      const eq = resolveLineEquipmentLabel(line, assetById, vehicleById)
      const isBd = rec.hang_muc === "Bảo dưỡng"
      const noiDung = isBd ? mergeText(rec.noi_dung_chung, line.noi_dung) : (line.noi_dung || "").trim()
      const khacPhuc = isBd
        ? mergeText(rec.cac_khac_phuc_chung, line.cac_khac_phuc)
        : (line.cac_khac_phuc || "").trim()
      return {
        recordId: rec.id,
        ngay: (rec.ngay || "").slice(0, 10),
        maBb: rec.ma_bb || "",
        hangMuc: rec.hang_muc,
        equipmentLabel: eq.label,
        noiDung,
        khacPhuc,
        itemCode: g.itemCode || "",
        tenVatTu: m.ten_vat_tu,
        nguonLabel: NGUON_LABELS[m.nguon] || m.nguon,
        dvt: (m.dvt || "").trim(),
        soLuong: round3(Number(m.so_luong ?? 0)),
        donGia: canSeeCost && m.don_gia != null ? round2(Number(m.don_gia)) : null,
        thanhTien:
          canSeeCost
            ? round2(
                m.thanh_tien != null
                  ? Number(m.thanh_tien)
                  : Number(m.so_luong ?? 0) * Number(m.don_gia ?? 0),
              )
            : null,
        loaiTien: canSeeCost ? (m.loai_tien || "USD").toUpperCase() : null,
        trangThaiLabel: STATUS_META[rec.trang_thai]?.label || rec.trang_thai,
      }
    }),
  )
  detailRows.sort((a, b) => b.ngay.localeCompare(a.ngay) || a.maBb.localeCompare(b.maBb))

  const distinctRecordCount = new Set(detailRows.map((d) => d.recordId)).size
  const grandTotalUsd = canSeeCost ? round2(groups.reduce((s, g) => s + g.totalUsd, 0)) : 0

  const scopeTitle =
    matchedEquipments.length === 1
      ? `${matchedEquipments[0].code} — ${matchedEquipments[0].name}`
      : equipmentKeyword
        ? equipmentKeyword
        : boPhanFilter || "Toàn nhà máy"

  // ── Excel 2 sheet ────────────────────────────────────────────────────────
  let excelAction: AssistantExcelAction | null = null
  if (wantsExportExcel && detailRows.length > 0) {
    const summaryColumns: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "ma_vt", header: "Mã VT", width: 14, align: "center" },
      { key: "ten_vt", header: "Tên vật tư", width: 32 },
      { key: "nguon", header: "Nguồn", width: 14, align: "center" },
      { key: "dvt", header: "ĐVT", width: 10, align: "center" },
      { key: "so_lan", header: "Số lần thay", width: 12, align: "right", numFmt: "#,##0" },
      { key: "tong_sl", header: "Tổng SL", width: 14, align: "right", numFmt: "#,##0.###" },
    ]
    if (canSeeCost) {
      summaryColumns.push(
        { key: "thanh_tien_text", header: "Thành tiền (theo loại tiền)", width: 22, align: "right" },
        { key: "quy_doi_usd", header: "Quy đổi (USD)", width: 16, align: "right", numFmt: "#,##0.00" },
      )
    }

    const summaryExcelRows = groups.map((g, idx) => {
      const base: Record<string, string | number | null> = {
        stt: idx + 1,
        ma_vt: g.itemCode || "",
        ten_vt: g.name,
        nguon: g.nguonLabels.join(", "),
        dvt: g.dvtDisplay,
        so_lan: g.times,
        tong_sl: g.primaryQty,
      }
      if (canSeeCost) {
        base.thanh_tien_text = g.costsByCurrency.map((c) => fmtCurrencyAmount(c.amount, c.loai_tien)).join(" + ") || "0"
        base.quy_doi_usd = g.totalUsd
      }
      return base
    })

    const summaryTotals: Record<string, string | number | null> = {
      stt: "",
      ma_vt: "",
      ten_vt: `TỔNG CỘNG (${groups.length} loại vật tư / ${distinctRecordCount} biên bản)`,
      nguon: "",
      dvt: "",
      so_lan: groups.reduce((s, g) => s + g.times, 0),
      tong_sl: round3(groups.reduce((s, g) => s + g.primaryQty, 0)),
    }
    if (canSeeCost) {
      summaryTotals.thanh_tien_text = ""
      summaryTotals.quy_doi_usd = grandTotalUsd
    }

    const detailColumns: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "ngay", header: "Ngày", width: 13, align: "center" },
      { key: "ma_bb", header: "Mã BB", width: 18, align: "center" },
      { key: "hang_muc", header: "Hạng mục", width: 13, align: "center" },
      { key: "thiet_bi", header: "Thiết bị", width: 26 },
      { key: "noi_dung", header: "Nội dung hư hỏng", width: 32 },
      { key: "khac_phuc", header: "Cách khắc phục", width: 32 },
      { key: "ma_vt", header: "Mã VT", width: 13, align: "center" },
      { key: "vat_tu", header: "Vật tư", width: 28 },
      { key: "nguon", header: "Nguồn", width: 13, align: "center" },
      { key: "dvt", header: "ĐVT", width: 9, align: "center" },
      { key: "sl", header: "SL", width: 10, align: "right", numFmt: "#,##0.###" },
    ]
    if (canSeeCost) {
      detailColumns.push(
        { key: "don_gia", header: "Đơn giá", width: 14, align: "right", numFmt: "#,##0.00" },
        { key: "thanh_tien", header: "Thành tiền", width: 16, align: "right", numFmt: "#,##0.00" },
        { key: "loai_tien", header: "Loại tiền", width: 10, align: "center" },
      )
    }
    detailColumns.push({ key: "trang_thai", header: "Trạng thái", width: 13, align: "center" })

    const detailExcelRows = detailRows.map((d, idx) => {
      const base: Record<string, string | number | null> = {
        stt: idx + 1,
        ngay: d.ngay ? fmtDateShort(d.ngay) : "",
        ma_bb: d.maBb,
        hang_muc: d.hangMuc,
        thiet_bi: d.equipmentLabel,
        noi_dung: d.noiDung,
        khac_phuc: d.khacPhuc,
        ma_vt: d.itemCode,
        vat_tu: d.tenVatTu,
        nguon: d.nguonLabel,
        dvt: d.dvt,
        sl: d.soLuong,
      }
      if (canSeeCost) {
        base.don_gia = d.donGia
        base.thanh_tien = d.thanhTien
        base.loai_tien = d.loaiTien
      }
      base.trang_thai = d.trangThaiLabel
      return base
    })

    const fileSuffix = sanitizeFileSegment(
      [
        matchedEquipments.length === 1 ? matchedEquipments[0].code : equipmentKeyword || boPhanFilter || "ThietBi",
        hangMuc || "",
        fromDate || "",
        toDate || "",
      ]
        .filter(Boolean)
        .join("_"),
      "VatTu_BaoTri",
    )

    const subtitleParts = [
      `Thiết bị / Phạm vi: ${scopeTitle}`,
      hangMuc ? `Hạng mục: ${hangMuc}` : "",
      nguon ? `Nguồn: ${NGUON_LABELS[nguon] || nguon}` : "",
      buildDateRangeLabel(fromDate, toDate),
    ].filter(Boolean)

    excelAction = buildSignedExcelAction(ctx, {
      label: `Tải Excel tổng hợp vật tư (${groups.length} loại · ${detailRows.length} dòng)`,
      spec: {
        fileName: `VatTu_BaoTri_${fileSuffix}.xlsx`,
        sheets: [
          {
            name: "Tổng hợp vật tư",
            title: `TỔNG HỢP VẬT TƯ BẢO TRÌ — ${scopeTitle.toUpperCase()}`,
            subtitle: subtitleParts.join(" · "),
            columns: summaryColumns,
            rows: summaryExcelRows,
            totalsRow: summaryTotals,
          },
          {
            name: "Chi tiết theo biên bản",
            title: `CHI TIẾT VẬT TƯ THEO BIÊN BẢN — ${scopeTitle.toUpperCase()}`,
            subtitle: subtitleParts.join(" · "),
            columns: detailColumns,
            rows: detailExcelRows,
          },
        ],
      },
      autoDownload: true,
    })
  }

  // ── UI Cards ─────────────────────────────────────────────────────────────
  const cardItems: AssistantCardItem[] = groups.slice(0, 15).map((g) => {
    const badges: Array<{ label: string; tone?: StatusTone }> = [
      { label: `${g.times} lần`, tone: "info" },
      { label: g.totalsDisplay, tone: "valid" },
    ]
    if (canSeeCost && g.totalUsd > 0) {
      badges.push({ label: fmtCurrencyAmount(g.totalUsd, "USD"), tone: "warn" })
    }
    const latestRecId = g.rows[0]?.record_id
    return {
      id: g.key,
      code: g.itemCode,
      title: g.name,
      subtitle: g.nguonLabels.join(", "),
      date: g.lastDate ? fmtDateShort(g.lastDate) : null,
      href: ctx.canMaintenanceView && latestRecId ? `/dashboard/maintenance/records/${latestRecId}` : null,
      extraBadges: badges,
    }
  })

  const cards: AssistantCard[] =
    groups.length > 0
      ? [
          {
            id: "maintenance-materials",
            title: `Vật tư bảo trì — ${scopeTitle}`,
            kpiLabel: canSeeCost
              ? `${groups.length} loại · ${distinctRecordCount} biên bản · ${fmtCurrencyAmount(grandTotalUsd, "USD")}`
              : `${groups.length} loại · ${distinctRecordCount} biên bản`,
            totalCount: groups.length,
            items: cardItems,
            moreHref: ctx.canMaintenanceView ? "/dashboard/maintenance/history" : null,
            moreLabel: ctx.canMaintenanceView ? "Mở Lý lịch thiết bị" : null,
          },
        ]
      : []

  const quickActions: AssistantQuickAction[] = ctx.canMaintenanceView
    ? [{ type: "link", label: "Mở Lý lịch thiết bị", href: "/dashboard/maintenance/history" }]
    : []

  return {
    toolName: "query_equipment_materials",
    modelResponse: {
      scope: scopeTitle,
      matchedEquipments: matchedEquipments.slice(0, 5).map((e) => ({
        code: e.code,
        name: e.name,
        bo_phan: e.boPhan,
        kind: e.kind,
      })),
      dateRange: buildDateRangeLabel(fromDate, toDate),
      hangMuc: hangMuc || "Tất cả",
      nguon: nguon ? NGUON_LABELS[nguon] || nguon : "Tất cả",
      recordCount: distinctRecordCount,
      materialGroupCount: groups.length,
      occurrenceCount: detailRows.length,
      canSeeCost,
      ...(canSeeCost ? { totalCostUsd: grandTotalUsd } : {}),
      excelExported: Boolean(excelAction),
      topMaterials: groups.slice(0, 20).map((g) => ({
        code: g.itemCode,
        name: g.name,
        nguon: g.nguonLabels.join(", "),
        times: g.times,
        totalQty: g.totalsDisplay,
        lastDate: g.lastDate,
        ...(canSeeCost
          ? {
              costsByCurrency: g.costsByCurrency,
              totalUsd: g.totalUsd,
            }
          : {}),
      })),
    },
    cards,
    excelAction,
    quickActions,
  }
}

// ─── Tool 2: query_maintenance_records ───────────────────────────────────────

async function handleQueryMaintenanceRecords(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canMaintenanceView) {
    return {
      toolName: "query_maintenance_records",
      modelResponse: { error: "Bạn không có quyền xem danh sách biên bản bảo trì." },
      cards: [],
      quickActions: [],
    }
  }

  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)
  const rawBoPhan = sanitizeStr(args.bo_phan, 60)
  const boPhanFilter = rawBoPhan ? resolveBoPhanFilter(rawBoPhan) : null
  const equipmentKeyword = sanitizeStr(args.equipment_keyword, 120)
  const rawHangMuc = sanitizeStr(args.hang_muc, 30)
  const hangMuc = VALID_HANG_MUC.has(rawHangMuc) ? rawHangMuc : ""
  const rawLoaiSc = sanitizeStr(args.loai_sua_chua, 20).toLowerCase()
  const loaiSuaChua = VALID_LOAI_SC.has(rawLoaiSc) ? rawLoaiSc : ""
  const rawTrangThai = sanitizeStr(args.trang_thai, 30).toLowerCase()
  const trangThai = VALID_TRANG_THAI.has(rawTrangThai) ? rawTrangThai : ""
  const keyword = sanitizeStr(args.keyword, 120)
  const onlyMine = sanitizeBool(args.only_mine) || !ctx.canMaintenanceViewAll
  const wantsExportExcel = sanitizeBool(args.wants_export_excel)
  const canSeeCost = ctx.canMaintenanceCost

  const statuses = trangThai ? [trangThai] : ["cho_duyet", "da_duyet", "tu_choi", "huy"]

  const [catalog, recordsRaw, signerIds, usdRates] = await Promise.all([
    loadEquipmentCatalog(ctx.actor.factoryId),
    fetchMaintenanceRecords(ctx.actor.factoryId, {
      fromDate,
      toDate,
      hangMuc,
      boPhan: equipmentKeyword && !rawBoPhan ? null : boPhanFilter,
      statuses,
    }),
    onlyMine ? loadMyMaintenanceSignerRecordIds(ctx.actor.factoryId, ctx.actor.userId) : Promise.resolve(new Set<string>()),
    canSeeCost ? loadFactoryUsdRates(ctx.actor.factoryId) : Promise.resolve(buildUsdRates({})),
  ])

  const assetById = new Map(catalog.assets.map((a) => [a.id, a]))
  const vehicleById = new Map(catalog.vehicles.map((v) => [v.id, v]))

  const scopedRecords = onlyMine
    ? recordsRaw.filter((r) => isMyRecordServer(ctx, r, signerIds))
    : recordsRaw

  const lines = await fetchLinesByRecordIds(
    ctx.actor.factoryId,
    scopedRecords.map((r) => r.id),
  )
  const linesByRecord = new Map<string, MaintenanceLineDbRow[]>()
  for (const l of lines) {
    const arr = linesByRecord.get(l.record_id) || []
    arr.push(l)
    linesByRecord.set(l.record_id, arr)
  }

  let matchedAssetIds = new Set<string>()
  let matchedVehicleIds = new Set<string>()
  let matchedEquipments: EquipmentMatch[] = []
  if (equipmentKeyword) {
    matchedEquipments = matchEquipmentCatalog(
      equipmentKeyword,
      catalog.assets,
      catalog.vehicles,
      boPhanFilter,
    )
    matchedAssetIds = new Set(matchedEquipments.filter((e) => e.kind === "asset").map((e) => e.id))
    matchedVehicleIds = new Set(matchedEquipments.filter((e) => e.kind === "vehicle").map((e) => e.id))
  }

  const filtered = scopedRecords.filter((r) => {
    const recLines = linesByRecord.get(r.id) || []
    if (loaiSuaChua) {
      if (!recLines.some((l) => l.loai_sua_chua === loaiSuaChua)) return false
    }
    if (equipmentKeyword) {
      const hitEq = recLines.some((l) => {
        if (matchedAssetIds.size > 0 || matchedVehicleIds.size > 0) {
          if (l.asset_id && matchedAssetIds.has(l.asset_id)) return true
          if (l.dispatch_vehicle_id && matchedVehicleIds.has(l.dispatch_vehicle_id)) return true
          const lc = normalizeVi(l.ma_tb || "")
          return !!lc && matchedEquipments.some((eq) => normalizeVi(eq.code) === lc)
        }
        return lineMatchesKeywordFallback(l, equipmentKeyword)
      })
      if (!hitEq) return false
    }
    if (keyword) {
      const lineText = recLines
        .map((l) => `${l.ma_tb || ""} ${l.ten_tb || ""} ${l.noi_dung || ""} ${l.cac_khac_phuc || ""}`)
        .join(" ")
      const score = scoreHybridKeywordMatch(keyword, {
        code: r.ma_bb || "",
        title: `${r.hang_muc} ${r.bo_phan}`,
        desc: `${r.noi_dung_chung || ""} ${r.cac_khac_phuc_chung || ""} ${r.ghi_chu || ""}`,
        extra: `${r.nguoi_tao || ""} ${lineText}`,
      })
      if (score <= 0) return false
    }
    return true
  })

  const statusCounts: Record<string, number> = {
    cho_duyet: 0,
    da_duyet: 0,
    tu_choi: 0,
    huy: 0,
  }
  let totalCostUsdAll = 0

  const enriched = filtered.map((r) => {
    statusCounts[r.trang_thai] = (statusCounts[r.trang_thai] || 0) + 1
    const recLines = linesByRecord.get(r.id) || []
    const eqLabels = [
      ...new Set(recLines.map((l) => resolveLineEquipmentLabel(l, assetById, vehicleById).label)),
    ]
    const loaiSc = recLines.some((l) => l.loai_sua_chua === "lon")
      ? "Lớn"
      : recLines.some((l) => l.loai_sua_chua === "nho")
        ? "Nhỏ"
        : ""
    const noiDung =
      mergeText(
        r.noi_dung_chung,
        recLines
          .map((l) => l.noi_dung)
          .filter(Boolean)
          .join("; "),
      ) || ""

    let costUsd = 0
    if (canSeeCost) {
      for (const l of recLines) {
        const cur = (l.loai_tien || "USD").toUpperCase()
        const lineAmt = Number(l.chi_phi_dk ?? 0) + Number(l.cong_tho ?? 0)
        if (lineAmt > 0) costUsd += convertWithRates(lineAmt, cur, "USD", usdRates)
      }
      costUsd = round2(costUsd)
      totalCostUsdAll += costUsd
    }

    return {
      rec: r,
      eqLabels,
      loaiSc,
      noiDung,
      costUsd,
    }
  })

  totalCostUsdAll = round2(totalCostUsdAll)

  // ── Excel 2 sheet ────────────────────────────────────────────────────────
  let excelAction: AssistantExcelAction | null = null
  if (wantsExportExcel && enriched.length > 0) {
    // Sheet 1: Tổng hợp theo bộ phận & hạng mục
    const summaryMap = new Map<
      string,
      { bo_phan: string; hang_muc: string; total: number; da_duyet: number; cho_duyet: number; costUsd: number }
    >()
    for (const item of enriched) {
      const k = `${item.rec.bo_phan}|${item.rec.hang_muc}`
      const cur = summaryMap.get(k) || {
        bo_phan: item.rec.bo_phan,
        hang_muc: item.rec.hang_muc,
        total: 0,
        da_duyet: 0,
        cho_duyet: 0,
        costUsd: 0,
      }
      cur.total += 1
      if (item.rec.trang_thai === "da_duyet") cur.da_duyet += 1
      if (item.rec.trang_thai === "cho_duyet") cur.cho_duyet += 1
      if (canSeeCost) cur.costUsd = round2(cur.costUsd + item.costUsd)
      summaryMap.set(k, cur)
    }

    const s1Cols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "bo_phan", header: "Bộ phận", width: 18 },
      { key: "hang_muc", header: "Hạng mục", width: 14, align: "center" },
      { key: "so_bb", header: "Tổng biên bản", width: 14, align: "right", numFmt: "#,##0" },
      { key: "da_duyet", header: "Đã duyệt", width: 12, align: "right", numFmt: "#,##0" },
      { key: "cho_duyet", header: "Chờ duyệt", width: 12, align: "right", numFmt: "#,##0" },
    ]
    if (canSeeCost) {
      s1Cols.push({ key: "chi_phi_usd", header: "Tổng chi phí (USD)", width: 18, align: "right", numFmt: "#,##0.00" })
    }

    const s1Rows = [...summaryMap.values()]
      .sort((a, b) => b.total - a.total || a.bo_phan.localeCompare(b.bo_phan, "vi"))
      .map((s, idx) => ({
        stt: idx + 1,
        bo_phan: s.bo_phan,
        hang_muc: s.hang_muc,
        so_bb: s.total,
        da_duyet: s.da_duyet,
        cho_duyet: s.cho_duyet,
        ...(canSeeCost ? { chi_phi_usd: s.costUsd } : {}),
      }))

    const s1Totals: Record<string, string | number | null> = {
      stt: "",
      bo_phan: "TỔNG CỘNG",
      hang_muc: "",
      so_bb: enriched.length,
      da_duyet: statusCounts.da_duyet,
      cho_duyet: statusCounts.cho_duyet,
      ...(canSeeCost ? { chi_phi_usd: totalCostUsdAll } : {}),
    }

    const s2Cols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "ngay", header: "Ngày", width: 13, align: "center" },
      { key: "ma_bb", header: "Mã BB", width: 18, align: "center" },
      { key: "hang_muc", header: "Hạng mục", width: 13, align: "center" },
      { key: "loai_sc", header: "Loại SC", width: 10, align: "center" },
      { key: "bo_phan", header: "Bộ phận", width: 15 },
      { key: "thiet_bi", header: "Thiết bị", width: 28 },
      { key: "noi_dung", header: "Nội dung", width: 36 },
      { key: "nguoi_tao", header: "Người lập", width: 20 },
    ]
    if (canSeeCost) {
      s2Cols.push({ key: "chi_phi_usd", header: "Chi phí (USD)", width: 15, align: "right", numFmt: "#,##0.00" })
    }
    s2Cols.push({ key: "trang_thai", header: "Trạng thái", width: 13, align: "center" })

    const s2Rows = enriched.map((item, idx) => ({
      stt: idx + 1,
      ngay: item.rec.ngay ? fmtDateShort(item.rec.ngay) : "",
      ma_bb: item.rec.ma_bb || "",
      hang_muc: item.rec.hang_muc,
      loai_sc: item.loaiSc,
      bo_phan: item.rec.bo_phan,
      thiet_bi: item.eqLabels.join("; "),
      noi_dung: item.noiDung,
      nguoi_tao: item.rec.nguoi_tao || "",
      ...(canSeeCost ? { chi_phi_usd: item.costUsd } : {}),
      trang_thai: STATUS_META[item.rec.trang_thai]?.label || item.rec.trang_thai,
    }))

    const subtitle = [
      boPhanFilter ? `Bộ phận: ${boPhanFilter}` : "",
      hangMuc ? `Hạng mục: ${hangMuc}` : "",
      equipmentKeyword ? `Thiết bị: ${equipmentKeyword}` : "",
      buildDateRangeLabel(fromDate, toDate),
      onlyMine ? "Phạm vi: Của tôi" : "Phạm vi: Toàn nhà máy",
    ]
      .filter(Boolean)
      .join(" · ")

    const suffix = sanitizeFileSegment([boPhanFilter || "BaoTri", fromDate, toDate].filter(Boolean).join("_"), "BienBan")
    excelAction = buildSignedExcelAction(ctx, {
      label: `Tải Excel danh sách biên bản (${enriched.length} biên bản)`,
      spec: {
        fileName: `BienBan_BaoTri_${suffix}.xlsx`,
        sheets: [
          {
            name: "Tổng hợp",
            title: "TỔNG HỢP BIÊN BẢN BẢO TRÌ",
            subtitle,
            columns: s1Cols,
            rows: s1Rows,
            totalsRow: s1Totals,
          },
          {
            name: "Danh sách biên bản",
            title: "DANH SÁCH BIÊN BẢN BẢO TRÌ CHI TIẾT",
            subtitle,
            columns: s2Cols,
            rows: s2Rows,
          },
        ],
      },
      autoDownload: true,
    })
  }

  // ── UI Cards ─────────────────────────────────────────────────────────────
  const cardItems: AssistantCardItem[] = enriched.slice(0, 12).map((item) => {
    const st = STATUS_META[item.rec.trang_thai] || { label: item.rec.trang_thai, tone: "draft" as StatusTone }
    const badges: Array<{ label: string; tone?: StatusTone }> = [{ label: item.rec.hang_muc, tone: "info" }]
    if (item.loaiSc) badges.push({ label: `SC ${item.loaiSc}`, tone: item.loaiSc === "Lớn" ? "danger" : "draft" })
    if (canSeeCost && item.costUsd > 0) badges.push({ label: fmtCurrencyAmount(item.costUsd, "USD"), tone: "warn" })

    return {
      id: item.rec.id,
      code: item.rec.ma_bb,
      title: item.eqLabels.length > 0 ? item.eqLabels.join(", ") : `${item.rec.hang_muc} — ${item.rec.bo_phan}`,
      subtitle: item.noiDung ? item.noiDung.slice(0, 110) : item.rec.nguoi_tao,
      department: item.rec.bo_phan,
      date: item.rec.ngay ? fmtDateShort(item.rec.ngay) : null,
      statusLabel: st.label,
      statusTone: st.tone,
      href: `/dashboard/maintenance/records/${item.rec.id}`,
      extraBadges: badges,
    }
  })

  const cards: AssistantCard[] =
    enriched.length > 0
      ? [
          {
            id: "maintenance-records",
            title: "Biên bản sửa chữa / bảo dưỡng",
            kpiLabel: `${enriched.length} biên bản · Đã duyệt: ${statusCounts.da_duyet} · Chờ duyệt: ${statusCounts.cho_duyet}`,
            totalCount: enriched.length,
            items: cardItems,
            moreHref: "/dashboard/maintenance/records",
            moreLabel: "Mở danh sách biên bản",
          },
        ]
      : []

  const quickActions: AssistantQuickAction[] = [
    { type: "link", label: "Mở danh sách biên bản bảo trì", href: "/dashboard/maintenance/records" },
  ]

  return {
    toolName: "query_maintenance_records",
    modelResponse: {
      totalCount: enriched.length,
      scope: onlyMine ? "Của tôi" : "Toàn nhà máy",
      dateRange: buildDateRangeLabel(fromDate, toDate),
      statusCounts,
      canSeeCost,
      ...(canSeeCost ? { totalCostUsd: totalCostUsdAll } : {}),
      excelExported: Boolean(excelAction),
      items: enriched.slice(0, 15).map((item) => ({
        ma_bb: item.rec.ma_bb,
        ngay: item.rec.ngay,
        hang_muc: item.rec.hang_muc,
        loai_sua_chua: item.loaiSc || null,
        bo_phan: item.rec.bo_phan,
        thiet_bi: item.eqLabels.slice(0, 3),
        trang_thai: STATUS_META[item.rec.trang_thai]?.label || item.rec.trang_thai,
        ...(canSeeCost ? { costUsd: item.costUsd } : {}),
      })),
    },
    cards,
    excelAction,
    quickActions,
  }
}

// ─── Tool 3: query_maintenance_cost_summary ──────────────────────────────────

async function handleQueryMaintenanceCostSummary(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canMaintenanceCost) {
    return {
      toolName: "query_maintenance_cost_summary",
      modelResponse: {
        error: "Bạn không có quyền xem chi phí bảo trì (yêu cầu quyền maintenance.view_cost hoặc quản trị viên).",
      },
      cards: [],
      quickActions: [],
    }
  }

  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)
  const rawBoPhan = sanitizeStr(args.bo_phan, 60)
  const boPhanFilter = rawBoPhan ? resolveBoPhanFilter(rawBoPhan) : null
  const equipmentKeyword = sanitizeStr(args.equipment_keyword, 120)
  const rawHangMuc = sanitizeStr(args.hang_muc, 30)
  const hangMuc = VALID_HANG_MUC.has(rawHangMuc) ? rawHangMuc : ""
  const rawNguonChi = sanitizeStr(args.nguon_chi, 30).toUpperCase()
  const rawGroupBy = sanitizeStr(args.group_by, 20).toLowerCase()
  const groupBy = VALID_COST_GROUP.has(rawGroupBy)
    ? (rawGroupBy as "equipment" | "bo_phan" | "month" | "nguon_chi")
    : "bo_phan"
  const wantsExportExcel = sanitizeBool(args.wants_export_excel)

  const [catalog, records, usdRates] = await Promise.all([
    loadEquipmentCatalog(ctx.actor.factoryId),
    fetchMaintenanceRecords(ctx.actor.factoryId, {
      fromDate,
      toDate,
      hangMuc,
      boPhan: equipmentKeyword && !rawBoPhan ? null : boPhanFilter,
      statuses: ACTIVE_RECORD_STATUSES,
    }),
    loadFactoryUsdRates(ctx.actor.factoryId),
  ])

  const assetById = new Map(catalog.assets.map((a) => [a.id, a]))
  const vehicleById = new Map(catalog.vehicles.map((v) => [v.id, v]))
  const recordById = new Map(records.map((r) => [r.id, r]))

  let matchedEquipments: EquipmentMatch[] = []
  const matchedAssetIds = new Set<string>()
  const matchedVehicleIds = new Set<string>()
  if (equipmentKeyword) {
    matchedEquipments = matchEquipmentCatalog(
      equipmentKeyword,
      catalog.assets,
      catalog.vehicles,
      boPhanFilter,
    )
    for (const eq of matchedEquipments) {
      if (eq.kind === "asset") matchedAssetIds.add(eq.id)
      else matchedVehicleIds.add(eq.id)
    }
  }

  const allLines = await fetchLinesByRecordIds(
    ctx.actor.factoryId,
    records.map((r) => r.id),
  )
  const lines = allLines.filter((l) => {
    if (!recordById.has(l.record_id)) return false
    if (!equipmentKeyword) return true
    if (matchedAssetIds.size > 0 || matchedVehicleIds.size > 0) {
      if (l.asset_id && matchedAssetIds.has(l.asset_id)) return true
      if (l.dispatch_vehicle_id && matchedVehicleIds.has(l.dispatch_vehicle_id)) return true
      const lc = normalizeVi(l.ma_tb || "")
      return !!lc && matchedEquipments.some((eq) => normalizeVi(eq.code) === lc)
    }
    return lineMatchesKeywordFallback(l, equipmentKeyword)
  })

  const materials = await fetchMaterialsByLineIds(
    ctx.actor.factoryId,
    lines.map((l) => l.id),
  )
  const matsByLine = new Map<string, MaintenanceMaterialDbRow[]>()
  for (const m of materials) {
    const arr = matsByLine.get(m.line_id) || []
    arr.push(m)
    matsByLine.set(m.line_id, arr)
  }

  type CostGroupAcc = {
    key: string
    label: string
    subLabel: string
    recordIds: Set<string>
    materialUsd: number
    laborUsd: number
    totalUsd: number
  }
  const bucketMap = new Map<string, CostGroupAcc>()

  type CostDetailRow = {
    ngay: string
    maBb: string
    hangMuc: string
    boPhan: string
    thietBi: string
    nguonChi: string
    materialUsd: number
    laborUsd: number
    totalUsd: number
    trangThai: string
  }
  const detailRows: CostDetailRow[] = []

  const addBucket = (
    key: string,
    label: string,
    subLabel: string,
    recordId: string,
    materialUsd: number,
    laborUsd: number,
  ) => {
    const b = bucketMap.get(key) || {
      key,
      label,
      subLabel,
      recordIds: new Set<string>(),
      materialUsd: 0,
      laborUsd: 0,
      totalUsd: 0,
    }
    b.recordIds.add(recordId)
    b.materialUsd += materialUsd
    b.laborUsd += laborUsd
    b.totalUsd += materialUsd + laborUsd
    bucketMap.set(key, b)
  }

  for (const l of lines) {
    const rec = recordById.get(l.record_id)
    if (!rec) continue
    const eq = resolveLineEquipmentLabel(l, assetById, vehicleById)
    const ngay = (rec.ngay || "").slice(0, 10)
    const monthKey = ngay ? ngay.slice(0, 7) : "Không rõ"
    const lineCur = (l.loai_tien || "USD").toUpperCase()
    const lineMats = matsByLine.get(l.id) || []

    // Tách chi phí vật tư theo nguồn chi (default NMCB)
    const matUsdByNguonChi = new Map<string, number>()
    let hasPricedMaterials = false
    for (const m of lineMats) {
      const nc = (m.nguon_chi || "NMCB").trim().toUpperCase() || "NMCB"
      const amt = m.thanh_tien != null ? Number(m.thanh_tien) : Number(m.so_luong ?? 0) * Number(m.don_gia ?? 0)
      if (Number.isFinite(amt) && amt > 0) {
        hasPricedMaterials = true
        const usd = convertWithRates(amt, (m.loai_tien || "USD").toUpperCase(), "USD", usdRates)
        matUsdByNguonChi.set(nc, (matUsdByNguonChi.get(nc) || 0) + usd)
      }
    }
    if (!hasPricedMaterials && Number(l.chi_phi_dk ?? 0) > 0) {
      const fallbackUsd = convertWithRates(Number(l.chi_phi_dk), lineCur, "USD", usdRates)
      matUsdByNguonChi.set("NMCB", (matUsdByNguonChi.get("NMCB") || 0) + fallbackUsd)
    }

    const laborUsdTotal =
      Number(l.cong_tho ?? 0) > 0 ? convertWithRates(Number(l.cong_tho), lineCur, "USD", usdRates) : 0

    // Tập các nguồn chi xuất hiện trên dòng này
    const nguonChiKeys = new Set<string>(matUsdByNguonChi.keys())
    if (laborUsdTotal > 0) nguonChiKeys.add("NMCB")
    if (nguonChiKeys.size === 0) continue

    for (const nc of nguonChiKeys) {
      if (rawNguonChi && nc !== rawNguonChi) continue
      const mUsd = matUsdByNguonChi.get(nc) || 0
      const lUsd = nc === "NMCB" ? laborUsdTotal : 0
      if (mUsd <= 0 && lUsd <= 0) continue

      let bKey = ""
      let bLabel = ""
      let bSub = ""
      if (groupBy === "equipment") {
        bKey = eq.key
        bLabel = eq.label
        bSub = eq.boPhan || rec.bo_phan
      } else if (groupBy === "month") {
        bKey = monthKey
        bLabel = monthKey.includes("-") ? `Tháng ${monthKey.slice(5, 7)}/${monthKey.slice(0, 4)}` : monthKey
        bSub = boPhanFilter || "Toàn nhà máy"
      } else if (groupBy === "nguon_chi") {
        bKey = nc
        bLabel = nc
        bSub = nc === "NMCB" ? "Nhà máy chế biến" : `Phòng ban ${nc}`
      } else {
        bKey = rec.bo_phan || "Khác"
        bLabel = rec.bo_phan || "Khác"
        bSub = hangMuc || "Sửa chữa & Bảo dưỡng"
      }

      addBucket(bKey, bLabel, bSub, rec.id, mUsd, lUsd)

      detailRows.push({
        ngay,
        maBb: rec.ma_bb || "",
        hangMuc: rec.hang_muc,
        boPhan: rec.bo_phan,
        thietBi: eq.label,
        nguonChi: nc,
        materialUsd: round2(mUsd),
        laborUsd: round2(lUsd),
        totalUsd: round2(mUsd + lUsd),
        trangThai: STATUS_META[rec.trang_thai]?.label || rec.trang_thai,
      })
    }
  }

  const buckets = [...bucketMap.values()]
    .map((b) => ({
      key: b.key,
      label: b.label,
      subLabel: b.subLabel,
      recordCount: b.recordIds.size,
      materialUsd: round2(b.materialUsd),
      laborUsd: round2(b.laborUsd),
      totalUsd: round2(b.totalUsd),
    }))
    .sort((a, b) =>
      groupBy === "month"
        ? a.key.localeCompare(b.key)
        : b.totalUsd - a.totalUsd || a.label.localeCompare(b.label, "vi"),
    )

  detailRows.sort((a, b) => b.ngay.localeCompare(a.ngay) || a.maBb.localeCompare(b.maBb))

  const grandMaterialUsd = round2(buckets.reduce((s, b) => s + b.materialUsd, 0))
  const grandLaborUsd = round2(buckets.reduce((s, b) => s + b.laborUsd, 0))
  const grandTotalUsd = round2(buckets.reduce((s, b) => s + b.totalUsd, 0))
  const totalDistinctRecords = new Set(detailRows.map((d) => d.maBb || `${d.ngay}:${d.thietBi}`)).size

  const groupLabelMap: Record<typeof groupBy, string> = {
    equipment: "Thiết bị",
    bo_phan: "Bộ phận",
    month: "Tháng",
    nguon_chi: "Nguồn chi",
  }

  // ── Excel 2 sheet ────────────────────────────────────────────────────────
  let excelAction: AssistantExcelAction | null = null
  if (wantsExportExcel && buckets.length > 0) {
    const subtitle = [
      `Nhóm theo: ${groupLabelMap[groupBy]}`,
      boPhanFilter ? `Bộ phận: ${boPhanFilter}` : "",
      equipmentKeyword ? `Thiết bị: ${equipmentKeyword}` : "",
      hangMuc ? `Hạng mục: ${hangMuc}` : "",
      rawNguonChi ? `Nguồn chi: ${rawNguonChi}` : "",
      buildDateRangeLabel(fromDate, toDate),
    ]
      .filter(Boolean)
      .join(" · ")

    const suffix = sanitizeFileSegment(
      [groupBy, boPhanFilter || "", fromDate || "", toDate || ""].filter(Boolean).join("_"),
      "ChiPhi",
    )

    excelAction = buildSignedExcelAction(ctx, {
      label: `Tải Excel tổng hợp chi phí bảo trì (${buckets.length} nhóm · ${fmtCurrencyAmount(grandTotalUsd, "USD")})`,
      spec: {
        fileName: `ChiPhi_BaoTri_${suffix}.xlsx`,
        sheets: [
          {
            name: `Tổng hợp theo ${groupLabelMap[groupBy]}`,
            title: `TỔNG HỢP CHI PHÍ BẢO TRÌ THEO ${groupLabelMap[groupBy].toUpperCase()}`,
            subtitle,
            columns: [
              { key: "stt", header: "STT", width: 6, align: "center" },
              { key: "nhom", header: groupLabelMap[groupBy], width: 30 },
              { key: "so_bb", header: "Số biên bản", width: 14, align: "right", numFmt: "#,##0" },
              { key: "vat_tu_usd", header: "Chi phí vật tư (USD)", width: 20, align: "right", numFmt: "#,##0.00" },
              { key: "cong_tho_usd", header: "Công thợ (USD)", width: 18, align: "right", numFmt: "#,##0.00" },
              { key: "tong_usd", header: "Tổng chi phí (USD)", width: 20, align: "right", numFmt: "#,##0.00" },
            ],
            rows: buckets.map((b, idx) => ({
              stt: idx + 1,
              nhom: b.label,
              so_bb: b.recordCount,
              vat_tu_usd: b.materialUsd,
              cong_tho_usd: b.laborUsd,
              tong_usd: b.totalUsd,
            })),
            totalsRow: {
              stt: "",
              nhom: "TỔNG CỘNG",
              so_bb: totalDistinctRecords,
              vat_tu_usd: grandMaterialUsd,
              cong_tho_usd: grandLaborUsd,
              tong_usd: grandTotalUsd,
            },
          },
          {
            name: "Chi tiết theo biên bản",
            title: "CHI TIẾT CHI PHÍ BẢO TRÌ THEO BIÊN BẢN",
            subtitle,
            columns: [
              { key: "stt", header: "STT", width: 6, align: "center" },
              { key: "ngay", header: "Ngày", width: 13, align: "center" },
              { key: "ma_bb", header: "Mã BB", width: 18, align: "center" },
              { key: "hang_muc", header: "Hạng mục", width: 13, align: "center" },
              { key: "bo_phan", header: "Bộ phận", width: 15 },
              { key: "thiet_bi", header: "Thiết bị", width: 28 },
              { key: "nguon_chi", header: "Nguồn chi", width: 12, align: "center" },
              { key: "vat_tu_usd", header: "Vật tư (USD)", width: 15, align: "right", numFmt: "#,##0.00" },
              { key: "cong_tho_usd", header: "Công thợ (USD)", width: 15, align: "right", numFmt: "#,##0.00" },
              { key: "tong_usd", header: "Tổng (USD)", width: 15, align: "right", numFmt: "#,##0.00" },
              { key: "trang_thai", header: "Trạng thái", width: 13, align: "center" },
            ],
            rows: detailRows.map((d, idx) => ({
              stt: idx + 1,
              ngay: d.ngay ? fmtDateShort(d.ngay) : "",
              ma_bb: d.maBb,
              hang_muc: d.hangMuc,
              bo_phan: d.boPhan,
              thiet_bi: d.thietBi,
              nguon_chi: d.nguonChi,
              vat_tu_usd: d.materialUsd,
              cong_tho_usd: d.laborUsd,
              tong_usd: d.totalUsd,
              trang_thai: d.trangThai,
            })),
            totalsRow: {
              stt: "",
              ngay: "",
              ma_bb: "",
              hang_muc: "",
              bo_phan: "",
              thiet_bi: "TỔNG CỘNG",
              nguon_chi: "",
              vat_tu_usd: grandMaterialUsd,
              cong_tho_usd: grandLaborUsd,
              tong_usd: grandTotalUsd,
              trang_thai: "",
            },
          },
        ],
      },
      autoDownload: true,
    })
  }

  const cards: AssistantCard[] =
    buckets.length > 0
      ? [
          {
            id: "maintenance-cost-summary",
            title: `Tổng hợp chi phí bảo trì theo ${groupLabelMap[groupBy]}`,
            kpiLabel: `Tổng: ${fmtCurrencyAmount(grandTotalUsd, "USD")} (VT: ${fmtCurrencyAmount(grandMaterialUsd, "USD")} · Công thợ: ${fmtCurrencyAmount(grandLaborUsd, "USD")})`,
            totalCount: buckets.length,
            items: buckets.slice(0, 15).map((b) => ({
              id: b.key,
              title: b.label,
              subtitle: `${b.subLabel} · VT ${fmtCurrencyAmount(b.materialUsd, "USD")} · Công ${fmtCurrencyAmount(b.laborUsd, "USD")}`,
              extraBadges: [
                { label: `${b.recordCount} BB`, tone: "info" as StatusTone },
                { label: fmtCurrencyAmount(b.totalUsd, "USD"), tone: "warn" as StatusTone },
              ],
            })),
            moreHref: "/dashboard/maintenance/records",
            moreLabel: "Mở phân hệ Bảo trì",
          },
        ]
      : []

  return {
    toolName: "query_maintenance_cost_summary",
    modelResponse: {
      groupBy: groupLabelMap[groupBy],
      dateRange: buildDateRangeLabel(fromDate, toDate),
      totalMaterialUsd: grandMaterialUsd,
      totalLaborUsd: grandLaborUsd,
      grandTotalUsd,
      groupCount: buckets.length,
      detailRowCount: detailRows.length,
      excelExported: Boolean(excelAction),
      groups: buckets.slice(0, 20).map((b) => ({
        name: b.label,
        recordCount: b.recordCount,
        materialUsd: b.materialUsd,
        laborUsd: b.laborUsd,
        totalUsd: b.totalUsd,
      })),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở phân hệ Bảo trì", href: "/dashboard/maintenance" }],
  }
}

// ─── Dispatcher ──────────────────────────────────────────────────────────────

export async function executeMaintenanceTool(
  ctx: AssistantActorContext,
  toolName: string,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  switch (toolName) {
    case "query_equipment_materials":
      return handleQueryEquipmentMaterials(ctx, args)
    case "query_maintenance_records":
      return handleQueryMaintenanceRecords(ctx, args)
    case "query_maintenance_cost_summary":
      return handleQueryMaintenanceCostSummary(ctx, args)
    default:
      return {
        toolName,
        modelResponse: { error: `Công cụ bảo trì không tồn tại: ${toolName}` },
        cards: [],
        quickActions: [],
      }
  }
}
