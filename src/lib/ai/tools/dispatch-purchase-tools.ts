// Domain Tools: Giai đoạn 6 — Điều xe (dispatch) & Đề nghị mua vật tư (purchase).
// Tuân thủ Rule 33 & Rule 34: Zero Hallucination, Zero Raw SQL, Strict Permission Parity, Read-Only mặc định.
// Quy tắc bất biến:
// - Điều xe: dùng loadDispatchEntriesWithResolvedRows() đọc chuẩn dispatch_entries & rows; tiến độ suy ra từ KL (ke_hoach/mot_phan/du).
// - Đề nghị mua: nếu !ctx.canPurchaseViewAll → chỉ giữ phiếu "Của tôi" (người đề nghị, người tạo, người lập, GĐ, KT, hoặc có tên trong nguoi_ky + yeu_cau_ky modun='purchase').
// - Khóa giá: chỉ trả don_gia / thanh_tien / tong_tien khi ctx.canMaintenanceCost || ctx.actor.isAdmin || là chủ phiếu.

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { BO_PHAN_LIST } from "@/lib/bo-phan"
import {
  getDoisForDispatchRow,
  loadDispatchEntriesWithResolvedRows,
  toISODate,
  type LegacyDispatchRow,
} from "@/lib/dispatch-entry-rows"
import {
  normalizeDeliveryPoints,
  type DiemGN,
  type DispatchDeliveryPointRow,
} from "@/lib/dispatch-master"
import { isPurchaseParticipant, loadEffectiveLinesBulk } from "@/lib/purchase/server"
import {
  formatMoney,
  formatQty,
  formatSoPhieu,
  formatSoPhieuFull,
  isPurchaseActive,
  purchaseUrgency,
  remainingQty,
  type PurchaseEffectiveLine,
} from "@/lib/purchase/types"
import {
  DISPATCH_APPROVAL_STATUS,
  DISPATCH_PROGRESS_STATUS,
  PURCHASE_STATUS,
  type StatusTone,
} from "@/app/dashboard/_components/doc-ui/status-registry"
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
  type AssistantActorContext,
  type ToolExecutionOutput,
} from "./shared"

const CHUNK = 200
const VALID_DAY_CHUYEN = new Set(["Mủ tạp", "Mủ nước"])
const VALID_DISPATCH_APPROVAL = new Set(["nhap", "cho_duyet", "da_duyet", "tra_ve"])
const VALID_DISPATCH_PROGRESS = new Set(["ke_hoach", "mot_phan", "du"])
const VALID_PURCHASE_STATUS = new Set([
  "nhap",
  "cho_ky",
  "tra_ve",
  "da_duyet",
  "dang_mua",
  "hoan_tat",
  "dong",
  "huy",
])

export const DISPATCH_PURCHASE_TOOL_NAMES = new Set<string>([
  "query_dispatch_plan",
  "query_dispatch_vehicles",
  "query_purchase_requests",
  "query_purchase_shortages",
])

// ─── Function Declarations ───────────────────────────────────────────────────

export function getDispatchPurchaseFunctionDeclarations(
  ctx: AssistantActorContext,
): Array<Record<string, unknown>> {
  const decls: Array<Record<string, unknown>> = []

  if (ctx.canDispatchView) {
    decls.push({
      name: "query_dispatch_plan",
      description:
        "Tra cứu, tổng hợp và xuất Excel (2 sheet: Tổng hợp ngày/xe + Chi tiết từng chuyến) kế hoạch điều xe nhận mủ (dispatch_entries). Tính số chuyến, số chuyến đã có / chưa có sản lượng, tổng KL tươi/khô (kg), tổng km, điểm giao nhận, đội và trạng thái phê duyệt. Phù hợp câu hỏi như: 'Ngày 09/12/2026 có bao nhiêu chuyến xe điều đi nhận mủ và còn chuyến nào chưa có sản lượng?'.",
      parameters: {
        type: "OBJECT",
        properties: {
          from_date: { type: "STRING", description: "Ngày bắt đầu YYYY-MM-DD." },
          to_date: { type: "STRING", description: "Ngày kết thúc YYYY-MM-DD." },
          so_xe: {
            type: "STRING",
            description: "Mã xe hoặc biển số xe cần lọc (vd: 1A, 4B, 10A).",
          },
          tai_xe: {
            type: "STRING",
            description: "Tên tài xế cần lọc.",
          },
          doi: {
            type: "INTEGER",
            description: "Số đội: 0 là Thu mua (TM), 1 đến 12 là Đội 1 đến Đội 12. Bỏ trống để lấy tất cả.",
          },
          day_chuyen: {
            type: "STRING",
            enum: ["Mủ tạp", "Mủ nước"],
            description: "Dây chuyền tiếp nhận: 'Mủ tạp' hoặc 'Mủ nước'.",
          },
          trang_thai_duyet: {
            type: "STRING",
            enum: ["nhap", "cho_duyet", "da_duyet", "tra_ve"],
            description: "Trạng thái phê duyệt phiếu điều xe.",
          },
          progress: {
            type: "STRING",
            enum: ["ke_hoach", "mot_phan", "du"],
            description:
              "Tiến độ ghép sản lượng của phiếu: ke_hoach (chưa có chuyến nào có SL), mot_phan (có 1 phần), du (đủ sản lượng mọi chuyến).",
          },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu người dùng muốn xuất file Excel (.xlsx).",
          },
        },
      },
    })

    decls.push({
      name: "query_dispatch_vehicles",
      description:
        "Tra cứu danh mục xe Đội xe (dispatch_vehicles) kèm tài xế chính (dispatch_vehicle_driver_assignments) và tài xế phụ (dispatch_vehicle_secondary_drivers) đang phụ trách, loại xe, biển số, số điện thoại và hạn bằng lái.",
      parameters: {
        type: "OBJECT",
        properties: {
          keyword: {
            type: "STRING",
            description: "Từ khóa tìm theo mã xe (vd: 1A, X01), tên xe, biển số hoặc tên tài xế.",
          },
          vehicle_type: {
            type: "STRING",
            description:
              "Loại xe cần lọc (vd: Isuzu vận chuyển, Cozon vận chuyển, Cozon nội bộ, Xúc sản xuất, Nâng sản xuất, Ford bán tải).",
          },
          only_active: {
            type: "BOOLEAN",
            description: "True để chỉ lấy xe đang hoạt động (mặc định true). Đặt false để xem cả xe đã ngưng hoạt động.",
          },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu người dùng muốn xuất danh sách xe & tài xế ra Excel.",
          },
        },
      },
    })
  }

  if (ctx.canPurchaseView) {
    decls.push({
      name: "query_purchase_requests",
      description:
        "Tra cứu, đếm và xuất Excel danh sách phiếu đề nghị mua vật tư / gia công ngoài (purchase_requests, purchase_request_lines, purchase_receipts, purchase_service_completions). Tự động giới hạn phạm vi 'Của tôi' nếu người dùng không có quyền purchase.view_all và khóa thông tin đơn giá/thành tiền khi không đủ quyền.",
      parameters: {
        type: "OBJECT",
        properties: {
          from_date: { type: "STRING", description: "Ngày bắt đầu YYYY-MM-DD." },
          to_date: { type: "STRING", description: "Ngày kết thúc YYYY-MM-DD." },
          bo_phan: {
            type: "STRING",
            description: "Bộ phận đề nghị (Mủ tạp, Mủ nước, Nước thải, Biomass, Đội xe, Văn phòng, Khác).",
          },
          trang_thai: {
            type: "STRING",
            enum: ["nhap", "cho_ky", "tra_ve", "da_duyet", "dang_mua", "hoan_tat", "dong", "huy"],
            description: "Trạng thái phiếu đề nghị mua.",
          },
          keyword: {
            type: "STRING",
            description: "Từ khóa tìm theo số phiếu (vd: 05/ĐNMVT), tên/mã vật tư, người đề nghị, ghi chú hoặc nguồn chi.",
          },
          only_mine: {
            type: "BOOLEAN",
            description: "True nếu người dùng hỏi riêng các phiếu đề nghị mua của mình.",
          },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu người dùng muốn xuất file Excel (.xlsx).",
          },
        },
      },
    })

    decls.push({
      name: "query_purchase_shortages",
      description:
        "Tổng hợp và xuất Excel các dòng vật tư / gia công thuộc phiếu đề nghị mua đã duyệt hoặc đang mua (da_duyet, dang_mua) nhưng CHƯA giao đủ / chưa xác nhận hoàn thành đủ (số lượng đã nhận < số lượng duyệt hiệu lực), kèm cảnh báo mức độ gấp theo ngày cần hàng và danh sách biên bản bảo trì đang bị chặn ký do thiếu hàng. Phù hợp câu hỏi như: 'Liệt kê các đề nghị mua vật tư đang mua nhưng chưa giao đủ hàng và xuất Excel'.",
      parameters: {
        type: "OBJECT",
        properties: {
          bo_phan: {
            type: "STRING",
            description: "Bộ phận đề nghị (Mủ tạp, Mủ nước, Nước thải, Biomass, Đội xe, Văn phòng, Khác).",
          },
          keyword: {
            type: "STRING",
            description: "Từ khóa tìm theo mã phiếu, tên/mã vật tư, mã biên bản bảo trì hoặc người đề nghị.",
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

// ─── Shared Helpers ──────────────────────────────────────────────────────────

function parseNum(v: unknown): number {
  const n = Number.parseFloat(String(v ?? ""))
  return Number.isFinite(n) ? n : 0
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

function parseDoiParam(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= 12) return raw
  if (typeof raw === "string") {
    const s = normalizeVi(raw)
    if (s === "tm" || s === "thu mua" || s === "0") return 0
    const m = /(\d+)/.exec(s)
    if (m) {
      const n = Number.parseInt(m[1], 10)
      if (Number.isInteger(n) && n >= 0 && n <= 12) return n
    }
  }
  return null
}

function formatDoiLabel(doi: number): string {
  return doi === 0 ? "TM" : `Đội ${doi}`
}

function resolveBoPhanFilter(raw: string): string {
  const s = raw.trim()
  if (!s) return ""
  const norm = normalizeVi(s)
  const exact = BO_PHAN_LIST.find((bp) => normalizeVi(bp) === norm)
  if (exact) return exact
  const partial = BO_PHAN_LIST.find((bp) => normalizeVi(bp).includes(norm) || norm.includes(normalizeVi(bp)))
  return partial || s
}

function formatKg(val: number): string {
  return `${round2(val).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} kg`
}

// ─── Dispatch Helpers ────────────────────────────────────────────────────────

type DispatchEntryHeader = {
  id: string
  ngay: string
  chung_nhan: string | null
  day_chuyen: string | null
  trang_thai_duyet: string | null
  nguoi_duyet_ten: string | null
  duyet_luc: string | null
  tra_ve_ly_do: string | null
}

type EntryProgress = "ke_hoach" | "mot_phan" | "du"

function tripHasOutput(row: LegacyDispatchRow): boolean {
  return [row.kl_ct, row.kl_dct, row.kl_dkt, row.kl_dt, row.kl_mn].some((v) => parseNum(v) > 0)
}

function tripFreshKg(row: LegacyDispatchRow): number {
  return round2(
    parseNum(row.kl_mn) +
      parseNum(row.kl_ct) +
      parseNum(row.kl_dct) +
      parseNum(row.kl_dkt) +
      parseNum(row.kl_dt),
  )
}

function tripDryKg(row: LegacyDispatchRow): number {
  return round2(
    parseNum(row.kl_mnk) +
      parseNum(row.kl_ck) +
      parseNum(row.kl_dck) +
      parseNum(row.kl_dkk) +
      parseNum(row.kl_dk),
  )
}

function computeEntryProgress(rows: LegacyDispatchRow[]): EntryProgress {
  const trips = rows.filter((r) => Boolean(r.so_xe && r.so_xe.trim()))
  if (trips.length === 0) return "ke_hoach"
  const withKl = trips.filter(tripHasOutput).length
  if (withKl === 0) return "ke_hoach"
  return withKl >= trips.length ? "du" : "mot_phan"
}

function tripMatchesDoi(row: LegacyDispatchRow, dois: number[], targetDoi: number): boolean {
  if (targetDoi === 0) {
    if (dois.includes(0)) return true
    const points = (row.diem_gn || []).map((p) => normalizeVi(p))
    if (points.some((p) => p === "tm" || p.startsWith("tm ") || p.includes("thu mua"))) return true
    const note = normalizeVi(`${row.ghi_chu || ""} ${row.ghi_chu_tu_do || ""}`)
    if (dois.length === 0 && (note.includes("thu mua") || /\btm\b/.test(note))) return true
    return false
  }
  return dois.includes(targetDoi)
}

async function loadFactoryDeliveryPoints(factoryId: string): Promise<DiemGN[]> {
  const sb = getSupabaseAdmin()
  const { data } = await sb
    .from("dispatch_delivery_points")
    .select("ma_lo, lat, lng, doi, doi_nho, phien_a, phien_b, phien_c, phien_d")
    .eq("factory_id", factoryId)
    .eq("is_active", true)
    .order("sort_order", { ascending: true })
  return normalizeDeliveryPoints((data || []) as DispatchDeliveryPointRow[])
}

// ─── Tool 1: query_dispatch_plan ─────────────────────────────────────────────

async function handleQueryDispatchPlan(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canDispatchView) {
    return {
      toolName: "query_dispatch_plan",
      modelResponse: { error: "Bạn không có quyền xem phân hệ Điều xe (dispatch.view)." },
      cards: [],
      quickActions: [],
    }
  }

  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)
  const soXeFilter = sanitizeStr(args.so_xe, 40)
  const taiXeFilter = sanitizeStr(args.tai_xe, 80)
  const doiFilter = parseDoiParam(args.doi)
  const rawDayChuyen = sanitizeStr(args.day_chuyen, 30)
  const dayChuyenFilter = VALID_DAY_CHUYEN.has(rawDayChuyen)
    ? rawDayChuyen
    : normalizeVi(rawDayChuyen) === "mu nuoc"
      ? "Mủ nước"
      : normalizeVi(rawDayChuyen) === "mu tap"
        ? "Mủ tạp"
        : ""
  const rawApproval = sanitizeStr(args.trang_thai_duyet, 20)
  const approvalFilter = VALID_DISPATCH_APPROVAL.has(rawApproval) ? rawApproval : ""
  const rawProgress = sanitizeStr(args.progress, 20)
  const progressFilter = VALID_DISPATCH_PROGRESS.has(rawProgress) ? rawProgress : ""
  const wantsExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const [deliveryPoints, rawEntries] = await Promise.all([
    loadFactoryDeliveryPoints(ctx.actor.factoryId),
    loadDispatchEntriesWithResolvedRows<DispatchEntryHeader>(sb, {
      factoryId: ctx.actor.factoryId,
      select: "id, ngay, chung_nhan, day_chuyen, trang_thai_duyet, nguoi_duyet_ten, duyet_luc, tra_ve_ly_do",
      fromDate: fromDate || undefined,
      toDate: toDate || undefined,
      ascending: false,
    }),
  ])

  const soXeNorm = normalizeVi(soXeFilter)
  const taiXeNorm = normalizeVi(taiXeFilter)
  const hasTripLevelFilter = Boolean(soXeNorm || taiXeNorm || doiFilter !== null)

  type ResolvedTrip = {
    entryId: string
    ngayIso: string
    dayChuyen: string
    chungNhan: string
    approvalStatus: string
    soXe: string
    chuyen: number
    taiXe: string
    diemGn: string[]
    phien: string[]
    dois: number[]
    soKm: number
    hasOutput: boolean
    freshKg: number
    dryKg: number
    nganRef: string[]
    ghiChu: string
  }

  type ResolvedEntry = {
    id: string
    ngayIso: string
    dayChuyen: string
    chungNhan: string
    approvalStatus: string
    nguoiDuyetTen: string | null
    progress: EntryProgress
    totalTrips: number
    tripsWithOutput: number
    tripsWithoutOutput: number
    freshKg: number
    dryKg: number
    totalKm: number
    trips: ResolvedTrip[]
  }

  const matchedEntries: ResolvedEntry[] = []
  const allMatchedTrips: ResolvedTrip[] = []

  for (const entry of rawEntries) {
    const dayChuyen = (entry.day_chuyen || "Mủ tạp").trim()
    if (dayChuyenFilter && dayChuyen !== dayChuyenFilter) continue

    const approvalStatus = entry.trang_thai_duyet || "nhap"
    if (approvalFilter && approvalStatus !== approvalFilter) continue

    const progress = computeEntryProgress(entry.rows)
    if (progressFilter && progress !== progressFilter) continue

    const ngayIso = toISODate(entry.ngay) || entry.ngay
    const rawTrips = entry.rows.filter((r) => Boolean(r.so_xe && r.so_xe.trim()))

    const entryTrips: ResolvedTrip[] = []
    for (const row of rawTrips) {
      const soXe = (row.so_xe || "").trim()
      const taiXe = (row.tai_xe || "").trim()
      const dois = getDoisForDispatchRow(row, deliveryPoints)

      if (soXeNorm) {
        const xeN = normalizeVi(soXe)
        if (!(xeN === soXeNorm || xeN.includes(soXeNorm) || soXeNorm.includes(xeN))) continue
      }
      if (taiXeNorm) {
        const txN = normalizeVi(taiXe)
        if (!txN.includes(taiXeNorm)) continue
      }
      if (doiFilter !== null && !tripMatchesDoi(row, dois, doiFilter)) continue

      const hasOutput = tripHasOutput(row)
      const freshKg = tripFreshKg(row)
      const dryKg = tripDryKg(row)
      const note = [row.ghi_chu, row.ghi_chu_tu_do].map((s) => (s || "").trim()).filter(Boolean).join(" · ")

      entryTrips.push({
        entryId: entry.id,
        ngayIso,
        dayChuyen,
        chungNhan: (entry.chung_nhan || "PEFC CS").trim(),
        approvalStatus,
        soXe,
        chuyen: Number(row.chuyen) || 1,
        taiXe,
        diemGn: row.diem_gn || [],
        phien: row.phien || [],
        dois,
        soKm: round2(parseNum(row.so_km)),
        hasOutput,
        freshKg,
        dryKg,
        nganRef: row.ngan_ref || [],
        ghiChu: note,
      })
    }

    if (hasTripLevelFilter && entryTrips.length === 0) continue

    const tripsWithOutput = entryTrips.filter((t) => t.hasOutput).length
    const tripsWithoutOutput = entryTrips.length - tripsWithOutput
    const freshKg = round2(entryTrips.reduce((s, t) => s + t.freshKg, 0))
    const dryKg = round2(entryTrips.reduce((s, t) => s + t.dryKg, 0))
    const totalKm = round2(entryTrips.reduce((s, t) => s + t.soKm, 0))

    matchedEntries.push({
      id: entry.id,
      ngayIso,
      dayChuyen,
      chungNhan: (entry.chung_nhan || "PEFC CS").trim(),
      approvalStatus,
      nguoiDuyetTen: entry.nguoi_duyet_ten || null,
      progress,
      totalTrips: entryTrips.length,
      tripsWithOutput,
      tripsWithoutOutput,
      freshKg,
      dryKg,
      totalKm,
      trips: entryTrips,
    })
    allMatchedTrips.push(...entryTrips)
  }

  // Sắp xếp mới nhất trước
  matchedEntries.sort((a, b) => b.ngayIso.localeCompare(a.ngayIso) || a.dayChuyen.localeCompare(b.dayChuyen))
  allMatchedTrips.sort(
    (a, b) =>
      b.ngayIso.localeCompare(a.ngayIso) ||
      a.dayChuyen.localeCompare(b.dayChuyen) ||
      a.soXe.localeCompare(b.soXe) ||
      a.chuyen - b.chuyen,
  )

  const totalTrips = allMatchedTrips.length
  const tripsWithOutput = allMatchedTrips.filter((t) => t.hasOutput).length
  const tripsWithoutOutput = totalTrips - tripsWithOutput
  const totalFreshKg = round2(allMatchedTrips.reduce((s, t) => s + t.freshKg, 0))
  const totalDryKg = round2(allMatchedTrips.reduce((s, t) => s + t.dryKg, 0))
  const totalKm = round2(allMatchedTrips.reduce((s, t) => s + t.soKm, 0))

  const byApproval: Record<string, number> = {}
  const byProgress: Record<string, number> = {}
  const byDayChuyen: Record<string, { entries: number; trips: number; with_output: number; without_output: number; fresh_kg: number; dry_kg: number }> = {}

  for (const e of matchedEntries) {
    byApproval[e.approvalStatus] = (byApproval[e.approvalStatus] || 0) + 1
    byProgress[e.progress] = (byProgress[e.progress] || 0) + 1
    const dc = byDayChuyen[e.dayChuyen] || { entries: 0, trips: 0, with_output: 0, without_output: 0, fresh_kg: 0, dry_kg: 0 }
    dc.entries += 1
    dc.trips += e.totalTrips
    dc.with_output += e.tripsWithOutput
    dc.without_output += e.tripsWithoutOutput
    dc.fresh_kg = round2(dc.fresh_kg + e.freshKg)
    dc.dry_kg = round2(dc.dry_kg + e.dryKg)
    byDayChuyen[e.dayChuyen] = dc
  }

  const missingOutputTrips = allMatchedTrips.filter((t) => !t.hasOutput)

  // Cards
  const cards: AssistantCard[] = []
  if (matchedEntries.length > 0) {
    const entryItems: AssistantCardItem[] = matchedEntries.slice(0, 10).map((e) => {
      const apprMeta = DISPATCH_APPROVAL_STATUS[e.approvalStatus] || { label: e.approvalStatus, tone: "draft" as StatusTone }
      const progMeta = DISPATCH_PROGRESS_STATUS[e.progress] || { label: e.progress, tone: "draft" as StatusTone }
      const extraBadges: Array<{ label: string; tone?: StatusTone }> = [
        { label: progMeta.label, tone: progMeta.tone },
        { label: `${e.totalTrips} chuyến`, tone: "info" },
      ]
      if (e.tripsWithoutOutput > 0) {
        extraBadges.push({ label: `${e.tripsWithoutOutput} chưa có SL`, tone: "warn" })
      }
      return {
        id: e.id,
        code: fmtDateShort(e.ngayIso),
        title: `Bảng phân xe ${e.dayChuyen} (${e.chungNhan})`,
        subtitle: `Tươi: ${formatKg(e.freshKg)} · Khô: ${formatKg(e.dryKg)}${e.totalKm > 0 ? ` · ${e.totalKm.toLocaleString("vi-VN")} km` : ""}`,
        date: fmtDateShort(e.ngayIso),
        statusLabel: apprMeta.label,
        statusTone: apprMeta.tone,
        href: `/dashboard/dispatch?entry=${e.id}`,
        extraBadges,
      }
    })
    cards.push({
      id: "dispatch-entries",
      title: "Kế hoạch điều xe",
      kpiLabel: `${matchedEntries.length} phiếu · ${totalTrips} chuyến · ${tripsWithoutOutput} chưa có SL`,
      totalCount: matchedEntries.length,
      items: entryItems,
      moreHref: "/dashboard/dispatch",
      moreLabel: "Mở module Điều xe",
    })
  }

  if (missingOutputTrips.length > 0 && missingOutputTrips.length <= 50) {
    const missingItems: AssistantCardItem[] = missingOutputTrips.slice(0, 12).map((t, idx) => ({
      id: `${t.entryId}-${t.soXe}-${t.chuyen}-${idx}`,
      code: `${t.soXe} (C${t.chuyen})`,
      title: `${t.taiXe || "Chưa gán tài xế"} — ${t.diemGn.length > 0 ? t.diemGn.join(", ") : "Chưa ghi điểm GN"}`,
      subtitle: `${t.dayChuyen}${t.dois.length > 0 ? ` · ${t.dois.map(formatDoiLabel).join(", ")}` : ""}${t.ghiChu ? ` · ${t.ghiChu}` : ""}`,
      date: fmtDateShort(t.ngayIso),
      statusLabel: "Chưa có SL",
      statusTone: "warn",
      href: `/dashboard/dispatch?entry=${t.entryId}`,
    }))
    cards.push({
      id: "dispatch-missing-output",
      title: "Các chuyến xe chưa có sản lượng",
      kpiLabel: `${missingOutputTrips.length} chuyến`,
      totalCount: missingOutputTrips.length,
      items: missingItems,
      moreHref: "/dashboard/dispatch",
      moreLabel: "Xem tất cả trên Điều xe",
    })
  }

  // Excel 2 sheet: Tổng hợp theo ngày/xe + Chi tiết từng chuyến
  let excelAction: AssistantExcelAction | null = null
  if (wantsExcel && allMatchedTrips.length > 0) {
    const summaryMap = new Map<
      string,
      {
        ngay: string
        day_chuyen: string
        so_xe: string
        tai_xe: string
        so_chuyen: number
        co_sl: number
        chua_sl: number
        so_km: number
        fresh_kg: number
        dry_kg: number
        diem_gn: Set<string>
        approval: string
      }
    >()

    for (const t of allMatchedTrips) {
      const k = `${t.ngayIso}|${t.dayChuyen}|${t.soXe}|${t.taiXe}`
      const cur = summaryMap.get(k) || {
        ngay: fmtDateShort(t.ngayIso),
        day_chuyen: t.dayChuyen,
        so_xe: t.soXe,
        tai_xe: t.taiXe,
        so_chuyen: 0,
        co_sl: 0,
        chua_sl: 0,
        so_km: 0,
        fresh_kg: 0,
        dry_kg: 0,
        diem_gn: new Set<string>(),
        approval: DISPATCH_APPROVAL_STATUS[t.approvalStatus]?.label || t.approvalStatus,
      }
      cur.so_chuyen += 1
      if (t.hasOutput) cur.co_sl += 1
      else cur.chua_sl += 1
      cur.so_km = round2(cur.so_km + t.soKm)
      cur.fresh_kg = round2(cur.fresh_kg + t.freshKg)
      cur.dry_kg = round2(cur.dry_kg + t.dryKg)
      for (const d of t.diemGn) cur.diem_gn.add(d)
      summaryMap.set(k, cur)
    }

    const summaryRows = Array.from(summaryMap.values()).map((r, i) => ({
      stt: i + 1,
      ngay: r.ngay,
      day_chuyen: r.day_chuyen,
      so_xe: r.so_xe,
      tai_xe: r.tai_xe,
      so_chuyen: r.so_chuyen,
      co_sl: r.co_sl,
      chua_sl: r.chua_sl,
      diem_gn: Array.from(r.diem_gn).join(", "),
      so_km: r.so_km,
      fresh_kg: r.fresh_kg,
      dry_kg: r.dry_kg,
      trang_thai: r.approval,
    }))

    const detailRows = allMatchedTrips.map((t, i) => ({
      stt: i + 1,
      ngay: fmtDateShort(t.ngayIso),
      day_chuyen: t.dayChuyen,
      chung_nhan: t.chungNhan,
      trang_thai: DISPATCH_APPROVAL_STATUS[t.approvalStatus]?.label || t.approvalStatus,
      so_xe: t.soXe,
      chuyen: t.chuyen,
      tai_xe: t.taiXe,
      doi: t.dois.map(formatDoiLabel).join(", "),
      diem_gn: t.diemGn.join(", "),
      phien: t.phien.join(", "),
      so_km: t.soKm,
      co_sl: t.hasOutput ? "Có SL" : "Chưa có SL",
      fresh_kg: t.freshKg,
      dry_kg: t.dryKg,
      ngan_ref: t.nganRef.join(", "),
      ghi_chu: t.ghiChu,
    }))

    const summaryCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "ngay", header: "Ngày", width: 12, align: "center" },
      { key: "day_chuyen", header: "Dây chuyền", width: 13, align: "center" },
      { key: "so_xe", header: "Số xe", width: 11, align: "center" },
      { key: "tai_xe", header: "Tài xế", width: 22 },
      { key: "so_chuyen", header: "Số chuyến", width: 11, align: "right", numFmt: "#,##0" },
      { key: "co_sl", header: "Đã có SL", width: 11, align: "right", numFmt: "#,##0" },
      { key: "chua_sl", header: "Chưa có SL", width: 11, align: "right", numFmt: "#,##0" },
      { key: "diem_gn", header: "Điểm giao nhận", width: 20 },
      { key: "so_km", header: "Tổng km", width: 11, align: "right", numFmt: "#,##0.0" },
      { key: "fresh_kg", header: "KL tươi (kg)", width: 14, align: "right", numFmt: "#,##0.00" },
      { key: "dry_kg", header: "KL khô (kg)", width: 14, align: "right", numFmt: "#,##0.00" },
      { key: "trang_thai", header: "Trạng thái duyệt", width: 16, align: "center" },
    ]

    const detailCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "ngay", header: "Ngày", width: 12, align: "center" },
      { key: "day_chuyen", header: "Dây chuyền", width: 13, align: "center" },
      { key: "chung_nhan", header: "Chứng nhận", width: 13, align: "center" },
      { key: "trang_thai", header: "Duyệt phiếu", width: 14, align: "center" },
      { key: "so_xe", header: "Số xe", width: 11, align: "center" },
      { key: "chuyen", header: "Chuyến", width: 9, align: "center", numFmt: "#,##0" },
      { key: "tai_xe", header: "Tài xế", width: 22 },
      { key: "doi", header: "Đội", width: 14 },
      { key: "diem_gn", header: "Điểm giao nhận", width: 18 },
      { key: "phien", header: "Phiên", width: 12 },
      { key: "so_km", header: "Số km", width: 10, align: "right", numFmt: "#,##0.0" },
      { key: "co_sl", header: "Sản lượng", width: 13, align: "center" },
      { key: "fresh_kg", header: "KL tươi (kg)", width: 14, align: "right", numFmt: "#,##0.00" },
      { key: "dry_kg", header: "KL khô (kg)", width: 14, align: "right", numFmt: "#,##0.00" },
      { key: "ngan_ref", header: "Ngăn / Hồ", width: 14 },
      { key: "ghi_chu", header: "Mã nguồn gốc", width: 24 },
    ]

    const periodLabel = [
      fromDate ? `Từ ${fmtDateShort(fromDate)}` : "",
      toDate ? `đến ${fmtDateShort(toDate)}` : "",
    ]
      .filter(Boolean)
      .join(" ") || "Tất cả thời gian"

    const fileSuffix = sanitizeFileSegment([fromDate, toDate, soXeFilter, dayChuyenFilter].filter(Boolean).join("_") || "Tat_ca")

    excelAction = buildSignedExcelAction(ctx, {
      label: `Xuất Excel kế hoạch điều xe (${allMatchedTrips.length} chuyến)`,
      spec: {
        fileName: `Dieu_xe_${fileSuffix}.xlsx`,
        sheets: [
          {
            name: "Tong hop ngay xe",
            title: "TỔNG HỢP ĐIỀU XE THEO NGÀY & XE",
            subtitle: `${periodLabel} · ${matchedEntries.length} phiếu · ${totalTrips} chuyến`,
            columns: summaryCols,
            rows: summaryRows,
            totalsRow: {
              stt: "",
              ngay: "TỔNG CỘNG",
              so_chuyen: totalTrips,
              co_sl: tripsWithOutput,
              chua_sl: tripsWithoutOutput,
              so_km: totalKm,
              fresh_kg: totalFreshKg,
              dry_kg: totalDryKg,
            },
          },
          {
            name: "Chi tiet chuyen xe",
            title: "CHI TIẾT TỪNG CHUYẾN ĐIỀU XE",
            subtitle: `${periodLabel} · ${totalTrips} chuyến (${tripsWithOutput} đã có SL, ${tripsWithoutOutput} chưa có SL)`,
            columns: detailCols,
            rows: detailRows,
            totalsRow: {
              stt: "",
              ngay: "TỔNG CỘNG",
              chuyen: totalTrips,
              so_km: totalKm,
              fresh_kg: totalFreshKg,
              dry_kg: totalDryKg,
            },
          },
        ],
      },
    })
  }

  const quickActions: AssistantQuickAction[] = [
    { type: "link", label: "Mở module Điều xe", href: "/dashboard/dispatch" },
  ]

  return {
    toolName: "query_dispatch_plan",
    modelResponse: {
      filters: {
        from_date: fromDate || null,
        to_date: toDate || null,
        so_xe: soXeFilter || null,
        tai_xe: taiXeFilter || null,
        doi: doiFilter,
        day_chuyen: dayChuyenFilter || null,
        trang_thai_duyet: approvalFilter || null,
        progress: progressFilter || null,
      },
      summary: {
        total_entries: matchedEntries.length,
        total_trips: totalTrips,
        trips_with_output: tripsWithOutput,
        trips_without_output: tripsWithoutOutput,
        total_fresh_kg: totalFreshKg,
        total_dry_kg: totalDryKg,
        total_km: totalKm,
        by_approval_status: byApproval,
        by_progress: byProgress,
        by_day_chuyen: byDayChuyen,
      },
      trips_missing_output: missingOutputTrips.slice(0, 25).map((t) => ({
        ngay: fmtDateShort(t.ngayIso),
        day_chuyen: t.dayChuyen,
        so_xe: t.soXe,
        chuyen: t.chuyen,
        tai_xe: t.taiXe,
        diem_gn: t.diemGn,
        dois: t.dois.map(formatDoiLabel),
      })),
      entries_sample: matchedEntries.slice(0, 20).map((e) => ({
        ngay: fmtDateShort(e.ngayIso),
        day_chuyen: e.dayChuyen,
        chung_nhan: e.chungNhan,
        trang_thai_duyet: DISPATCH_APPROVAL_STATUS[e.approvalStatus]?.label || e.approvalStatus,
        progress: DISPATCH_PROGRESS_STATUS[e.progress]?.label || e.progress,
        total_trips: e.totalTrips,
        trips_with_output: e.tripsWithOutput,
        trips_without_output: e.tripsWithoutOutput,
        fresh_kg: e.freshKg,
        dry_kg: e.dryKg,
      })),
      excel_exported: Boolean(excelAction),
    },
    cards,
    excelAction,
    quickActions,
  }
}

// ─── Tool 2: query_dispatch_vehicles ─────────────────────────────────────────

type DispatchVehicleDbRow = {
  id: string
  code: string
  name: string
  vehicle_type: string | null
  plate_number: string | null
  sort_order: number | null
  is_active: boolean | null
}

type DispatchDriverDbRow = {
  id: string
  code: string | null
  name: string
  phone: string | null
  is_active: boolean | null
  license_number: string | null
  license_class: string | null
  license_expiry: string | null
  notes: string | null
}

type VehicleDriverLinkDbRow = {
  vehicle_id: string
  driver_id: string
  effective_from: string | null
  effective_to: string | null
  is_current: boolean | null
  note: string | null
}

async function handleQueryDispatchVehicles(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canDispatchView) {
    return {
      toolName: "query_dispatch_vehicles",
      modelResponse: { error: "Bạn không có quyền xem phân hệ Điều xe (dispatch.view)." },
      cards: [],
      quickActions: [],
    }
  }

  const keyword = sanitizeStr(args.keyword, 100)
  const vehicleTypeFilter = sanitizeStr(args.vehicle_type, 80)
  const onlyActive = args.only_active === undefined ? true : sanitizeBool(args.only_active)
  const wantsExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const fid = ctx.actor.factoryId

  const [vehicles, drivers, primaryAssignments, secondaryAssignments] = await Promise.all([
    fetchAllPaginated<DispatchVehicleDbRow>(() =>
      sb
        .from("dispatch_vehicles")
        .select("id, code, name, vehicle_type, plate_number, sort_order, is_active")
        .eq("factory_id", fid)
        .order("sort_order", { ascending: true })
        .order("code", { ascending: true }),
    ),
    fetchAllPaginated<DispatchDriverDbRow>(() =>
      sb
        .from("dispatch_drivers")
        .select("id, code, name, phone, is_active, license_number, license_class, license_expiry, notes")
        .eq("factory_id", fid)
        .order("name", { ascending: true }),
    ),
    fetchAllPaginated<VehicleDriverLinkDbRow>(() =>
      sb
        .from("dispatch_vehicle_driver_assignments")
        .select("vehicle_id, driver_id, effective_from, effective_to, is_current, note")
        .eq("factory_id", fid)
        .eq("is_current", true),
    ),
    fetchAllPaginated<VehicleDriverLinkDbRow>(() =>
      sb
        .from("dispatch_vehicle_secondary_drivers")
        .select("vehicle_id, driver_id, effective_from, effective_to, is_current, note")
        .eq("factory_id", fid)
        .eq("is_current", true),
    ),
  ])

  const driverById = new Map<string, DispatchDriverDbRow>()
  for (const d of drivers) driverById.set(d.id, d)

  const primaryByVehicle = new Map<string, DispatchDriverDbRow[]>()
  for (const a of primaryAssignments) {
    const d = driverById.get(a.driver_id)
    if (!d) continue
    const list = primaryByVehicle.get(a.vehicle_id) || []
    if (!list.some((x) => x.id === d.id)) list.push(d)
    primaryByVehicle.set(a.vehicle_id, list)
  }

  const secondaryByVehicle = new Map<string, DispatchDriverDbRow[]>()
  for (const s of secondaryAssignments) {
    const d = driverById.get(s.driver_id)
    if (!d) continue
    const list = secondaryByVehicle.get(s.vehicle_id) || []
    if (!list.some((x) => x.id === d.id)) list.push(d)
    secondaryByVehicle.set(s.vehicle_id, list)
  }

  const kwNorm = normalizeVi(keyword)
  const typeNorm = normalizeVi(vehicleTypeFilter)

  type EnrichedVehicle = {
    id: string
    code: string
    name: string
    vehicleType: string
    plateNumber: string
    isActive: boolean
    primaryDrivers: DispatchDriverDbRow[]
    secondaryDrivers: DispatchDriverDbRow[]
  }

  const matched: EnrichedVehicle[] = []
  for (const v of vehicles) {
    const isActive = v.is_active !== false
    if (onlyActive && !isActive) continue

    const vType = (v.vehicle_type || "Khác").trim()
    if (typeNorm && !normalizeVi(vType).includes(typeNorm)) continue

    const primaryDrivers = primaryByVehicle.get(v.id) || []
    const secondaryDrivers = secondaryByVehicle.get(v.id) || []

    if (kwNorm) {
      const hay = normalizeVi(
        [
          v.code,
          v.name,
          v.plate_number || "",
          vType,
          ...primaryDrivers.map((d) => `${d.name} ${d.phone || ""} ${d.code || ""}`),
          ...secondaryDrivers.map((d) => `${d.name} ${d.phone || ""} ${d.code || ""}`),
        ].join(" "),
      )
      if (!hay.includes(kwNorm)) continue
    }

    matched.push({
      id: v.id,
      code: v.code,
      name: v.name,
      vehicleType: vType,
      plateNumber: (v.plate_number || "").trim(),
      isActive,
      primaryDrivers,
      secondaryDrivers,
    })
  }

  const byVehicleType: Record<string, number> = {}
  for (const v of matched) {
    byVehicleType[v.vehicleType] = (byVehicleType[v.vehicleType] || 0) + 1
  }

  const cards: AssistantCard[] = []
  if (matched.length > 0) {
    const items: AssistantCardItem[] = matched.slice(0, 15).map((v) => {
      const primaryStr = v.primaryDrivers.map((d) => (d.phone ? `${d.name} (${d.phone})` : d.name)).join(", ")
      const secondaryStr = v.secondaryDrivers.map((d) => d.name).join(", ")
      const subtitleParts = [
        primaryStr ? `Tài xế chính: ${primaryStr}` : "Chưa gán tài xế chính",
        secondaryStr ? `Tài xế phụ: ${secondaryStr}` : "",
        v.plateNumber ? `BS: ${v.plateNumber}` : "",
      ].filter(Boolean)

      return {
        id: v.id,
        code: v.code,
        title: v.name,
        subtitle: subtitleParts.join(" · "),
        statusLabel: v.isActive ? "Đang hoạt động" : "Ngưng hoạt động",
        statusTone: v.isActive ? "valid" : "draft",
        href: "/dashboard/dispatch",
        extraBadges: [{ label: v.vehicleType, tone: "info" }],
      }
    })
    cards.push({
      id: "dispatch-vehicles",
      title: "Danh mục xe & tài xế Đội xe",
      kpiLabel: `${matched.length} xe`,
      totalCount: matched.length,
      items,
      moreHref: "/dashboard/dispatch",
      moreLabel: "Mở module Điều xe",
    })
  }

  let excelAction: AssistantExcelAction | null = null
  if (wantsExcel && matched.length > 0) {
    const cols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "code", header: "Mã xe", width: 10, align: "center" },
      { key: "name", header: "Tên xe", width: 22 },
      { key: "vehicle_type", header: "Loại xe", width: 18 },
      { key: "plate_number", header: "Biển số", width: 15, align: "center" },
      { key: "primary_driver", header: "Tài xế chính", width: 22 },
      { key: "phone", header: "Điện thoại", width: 15 },
      { key: "license", header: "Bằng lái / Hạn", width: 20 },
      { key: "secondary_drivers", header: "Tài xế phụ", width: 22 },
      { key: "status", header: "Trạng thái", width: 15, align: "center" },
    ]
    const rows = matched.map((v, i) => ({
      stt: i + 1,
      code: v.code,
      name: v.name,
      vehicle_type: v.vehicleType,
      plate_number: v.plateNumber,
      primary_driver: v.primaryDrivers.map((d) => d.name).join(", "),
      phone: v.primaryDrivers.map((d) => d.phone || "").filter(Boolean).join(", "),
      license: v.primaryDrivers
        .map((d) =>
          [d.license_class ? `Hạng ${d.license_class}` : "", d.license_expiry ? `HSD ${fmtDateShort(d.license_expiry)}` : ""]
            .filter(Boolean)
            .join(" - "),
        )
        .filter(Boolean)
        .join("; "),
      secondary_drivers: v.secondaryDrivers.map((d) => d.name).join(", "),
      status: v.isActive ? "Đang hoạt động" : "Ngưng hoạt động",
    }))

    excelAction = buildSignedExcelAction(ctx, {
      label: `Xuất Excel danh sách xe & tài xế (${matched.length} xe)`,
      spec: {
        fileName: `Danh_sach_xe_tai_xe_${sanitizeFileSegment(vehicleTypeFilter || keyword || "Tat_ca")}.xlsx`,
        sheets: [
          {
            name: "Danh muc xe",
            title: "DANH MỤC XE & TÀI XẾ PHỤ TRÁCH",
            subtitle: `${matched.length} xe${onlyActive ? " (đang hoạt động)" : " (bao gồm ngưng hoạt động)"}`,
            columns: cols,
            rows,
          },
        ],
      },
    })
  }

  return {
    toolName: "query_dispatch_vehicles",
    modelResponse: {
      filters: {
        keyword: keyword || null,
        vehicle_type: vehicleTypeFilter || null,
        only_active: onlyActive,
      },
      summary: {
        total_vehicles: matched.length,
        active_vehicles: matched.filter((v) => v.isActive).length,
        by_vehicle_type: byVehicleType,
      },
      vehicles_sample: matched.slice(0, 30).map((v) => ({
        code: v.code,
        name: v.name,
        vehicle_type: v.vehicleType,
        plate_number: v.plateNumber || null,
        is_active: v.isActive,
        primary_drivers: v.primaryDrivers.map((d) => ({
          name: d.name,
          phone: d.phone || null,
          license_class: d.license_class || null,
          license_expiry: d.license_expiry ? fmtDateShort(d.license_expiry) : null,
        })),
        secondary_drivers: v.secondaryDrivers.map((d) => d.name),
      })),
      excel_exported: Boolean(excelAction),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở module Điều xe", href: "/dashboard/dispatch" }],
  }
}

// ─── Purchase Shared Helpers ─────────────────────────────────────────────────

type PurchaseRequestDbRow = {
  id: string
  nam: number
  so: number
  ngay: string
  loai: "goc" | "dieu_chinh"
  parent_request_id: string | null
  nguoi_de_nghi_id: string
  nguoi_de_nghi_ten: string | null
  giam_doc_user_id: string | null
  ke_toan_user_id: string | null
  trang_thai: string
  loai_tien: string
  tong_tien: number
  ghi_chu: string | null
  bo_phan: string | null
  ngay_can_hang: string | null
  yeu_cau_ky_id: string | null
  ngay_duyet: string | null
  maintenance_record_id: string | null
  lap_boi_id: string | null
  nguon_chi: string | null
  created_by: string | null
  created_at: string | null
}

type PurchaseLineDbRow = {
  id: string
  request_id: string
  sort_order: number
  item_id: string | null
  item_code: string | null
  item_name: string
  unit: string | null
  so_luong: number
  don_gia: number
  thanh_tien: number
  sl_da_mua: number
  muc_dich: string | null
  ghi_chu: string | null
  mua_tai: string | null
  ngay_co_hang: string | null
  ngay_can_hang: string | null
  maintenance_record_id: string | null
}

type PurchaseReceiptDbRow = {
  id: string
  request_id: string
  document_code: string | null
  ngay: string
  nha_cung_cap: string | null
  tong_tien: number
  loai_tien: string | null
}

type PurchaseServiceCompletionDbRow = {
  id: string
  request_id: string
  line_id: string
  item_name: string | null
  so_luong: number
  don_gia: number
  loai_tien: string | null
  ngay: string
  nha_cung_cap: string | null
}

type PurchaseLineAllocationDbRow = {
  request_id: string
  line_id: string
  maintenance_record_id: string
  so_luong: number
}

type MaintenanceRecordMini = {
  id: string
  ma_bb: string | null
  trang_thai: string | null
  bo_phan: string | null
}

async function loadMyPurchaseSignedIds(ctx: AssistantActorContext): Promise<{
  ycIds: Set<string>
  requestIds: Set<string>
}> {
  const sb = getSupabaseAdmin()
  const { data: nkRows } = await sb
    .from("nguoi_ky")
    .select("yeu_cau_id")
    .eq("user_id", ctx.actor.userId)
  const rawYcIds = [...new Set(((nkRows || []) as Array<{ yeu_cau_id: string | null }>).map((r) => r.yeu_cau_id).filter(Boolean) as string[])]
  const ycIds = new Set<string>()
  const requestIds = new Set<string>()

  for (let i = 0; i < rawYcIds.length; i += CHUNK) {
    const chunk = rawYcIds.slice(i, i + CHUNK)
    const { data: ycRows } = await sb
      .from("yeu_cau_ky")
      .select("id, ban_ghi_id")
      .eq("factory_id", ctx.actor.factoryId)
      .eq("modun", "purchase")
      .in("id", chunk)
    for (const y of (ycRows || []) as Array<{ id: string; ban_ghi_id: string | null }>) {
      ycIds.add(y.id)
      if (y.ban_ghi_id) requestIds.add(y.ban_ghi_id)
    }
  }
  return { ycIds, requestIds }
}

function isPurchaseOwnedByMe(req: PurchaseRequestDbRow, ctx: AssistantActorContext): boolean {
  const uid = ctx.actor.userId
  if (req.nguoi_de_nghi_id === uid || req.created_by === uid || req.lap_boi_id === uid) return true
  const myNames = [ctx.userFullName, ctx.userUsername].map((n) => normalizeVi(n)).filter(Boolean)
  const reqName = normalizeVi(req.nguoi_de_nghi_ten || "")
  return Boolean(reqName && myNames.includes(reqName))
}

function canSeePurchaseRequest(
  req: PurchaseRequestDbRow,
  ctx: AssistantActorContext,
  signed: { ycIds: Set<string>; requestIds: Set<string> },
): boolean {
  if (isPurchaseParticipant(req, ctx.actor.userId)) return true
  if (isPurchaseOwnedByMe(req, ctx)) return true
  if (req.yeu_cau_ky_id && signed.ycIds.has(req.yeu_cau_ky_id)) return true
  if (signed.requestIds.has(req.id)) return true
  return false
}

function canSeePriceForPurchaseRequest(req: PurchaseRequestDbRow, ctx: AssistantActorContext): boolean {
  if (ctx.actor.isAdmin || ctx.canMaintenanceCost) return true
  return isPurchaseOwnedByMe(req, ctx)
}

const PURCHASE_REQ_SELECT =
  "id, nam, so, ngay, loai, parent_request_id, nguoi_de_nghi_id, nguoi_de_nghi_ten, giam_doc_user_id, ke_toan_user_id, trang_thai, loai_tien, tong_tien, ghi_chu, bo_phan, ngay_can_hang, yeu_cau_ky_id, ngay_duyet, maintenance_record_id, lap_boi_id, nguon_chi, created_by, created_at"

// ─── Tool 3: query_purchase_requests ─────────────────────────────────────────

async function handleQueryPurchaseRequests(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canPurchaseView) {
    return {
      toolName: "query_purchase_requests",
      modelResponse: { error: "Bạn không có quyền xem phân hệ Đề nghị mua vật tư (purchase.view)." },
      cards: [],
      quickActions: [],
    }
  }

  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)
  const boPhanFilter = resolveBoPhanFilter(sanitizeStr(args.bo_phan, 60))
  const rawStatus = sanitizeStr(args.trang_thai, 25)
  const statusFilter = VALID_PURCHASE_STATUS.has(rawStatus) ? rawStatus : ""
  const keyword = sanitizeStr(args.keyword, 100)
  const onlyMine = sanitizeBool(args.only_mine) || !ctx.canPurchaseViewAll
  const wantsExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const fid = ctx.actor.factoryId

  const [allReqs, signed] = await Promise.all([
    fetchAllPaginated<PurchaseRequestDbRow>(() => {
      let q = sb
        .from("purchase_requests")
        .select(PURCHASE_REQ_SELECT)
        .eq("factory_id", fid)
        .order("ngay", { ascending: false })
        .order("so", { ascending: false })
      if (fromDate) q = q.gte("ngay", fromDate)
      if (toDate) q = q.lte("ngay", toDate)
      if (statusFilter) q = q.eq("trang_thai", statusFilter)
      return q
    }),
    onlyMine ? loadMyPurchaseSignedIds(ctx) : Promise.resolve({ ycIds: new Set<string>(), requestIds: new Set<string>() }),
  ])

  const boPhanNorm = normalizeVi(boPhanFilter)
  const preFiltered = allReqs.filter((r) => {
    if (onlyMine && !canSeePurchaseRequest(r, ctx, signed)) return false
    if (boPhanNorm && normalizeVi(r.bo_phan || "") !== boPhanNorm) return false
    return true
  })

  // Load lines, receipts, service completions theo chunk request_id
  const reqIds = preFiltered.map((r) => r.id)
  const linesByReq = new Map<string, PurchaseLineDbRow[]>()
  const receiptsByReq = new Map<string, PurchaseReceiptDbRow[]>()
  const servicesByReq = new Map<string, PurchaseServiceCompletionDbRow[]>()

  for (let i = 0; i < reqIds.length; i += CHUNK) {
    const chunk = reqIds.slice(i, i + CHUNK)
    const [lines, receipts, services] = await Promise.all([
      fetchAllPaginated<PurchaseLineDbRow>(() =>
        sb
          .from("purchase_request_lines")
          .select(
            "id, request_id, sort_order, item_id, item_code, item_name, unit, so_luong, don_gia, thanh_tien, sl_da_mua, muc_dich, ghi_chu, mua_tai, ngay_co_hang, ngay_can_hang, maintenance_record_id",
          )
          .eq("factory_id", fid)
          .in("request_id", chunk)
          .order("sort_order", { ascending: true }),
      ),
      fetchAllPaginated<PurchaseReceiptDbRow>(() =>
        sb
          .from("purchase_receipts")
          .select("id, request_id, document_code, ngay, nha_cung_cap, tong_tien, loai_tien")
          .eq("factory_id", fid)
          .in("request_id", chunk),
      ),
      fetchAllPaginated<PurchaseServiceCompletionDbRow>(() =>
        sb
          .from("purchase_service_completions")
          .select("id, request_id, line_id, item_name, so_luong, don_gia, loai_tien, ngay, nha_cung_cap")
          .eq("factory_id", fid)
          .in("request_id", chunk),
      ),
    ])

    for (const l of lines) {
      const arr = linesByReq.get(l.request_id) || []
      arr.push(l)
      linesByReq.set(l.request_id, arr)
    }
    for (const rc of receipts) {
      const arr = receiptsByReq.get(rc.request_id) || []
      arr.push(rc)
      receiptsByReq.set(rc.request_id, arr)
    }
    for (const sc of services) {
      const arr = servicesByReq.get(sc.request_id) || []
      arr.push(sc)
      servicesByReq.set(sc.request_id, arr)
    }
  }

  const kwNorm = normalizeVi(keyword)
  const matchedReqs = kwNorm
    ? preFiltered.filter((r) => {
        const codeFull = formatSoPhieuFull(r.so, r.nam, r.nguon_chi)
        const codeShort = formatSoPhieu(r.so, r.nguon_chi)
        const headerHay = normalizeVi(
          [codeFull, codeShort, r.nguoi_de_nghi_ten || "", r.bo_phan || "", r.ghi_chu || "", r.nguon_chi || ""].join(" "),
        )
        if (headerHay.includes(kwNorm)) return true
        const lines = linesByReq.get(r.id) || []
        return lines.some((l) =>
          normalizeVi([l.item_code || "", l.item_name, l.muc_dich || "", l.ghi_chu || "", l.mua_tai || ""].join(" ")).includes(
            kwNorm,
          ),
        )
      })
    : preFiltered

  const todayVN = getTodayVN()
  const byStatus: Record<string, number> = {}
  const totalsByCurrency: Record<string, number> = {}
  let overdueCount = 0
  let urgentCount = 0
  let totalLinesCount = 0
  let totalReceiptsCount = 0
  let totalServicesCount = 0

  const canSeePriceAllMatched =
    ctx.actor.isAdmin ||
    ctx.canMaintenanceCost ||
    matchedReqs.every((r) => canSeePriceForPurchaseRequest(r, ctx))

  for (const r of matchedReqs) {
    byStatus[r.trang_thai] = (byStatus[r.trang_thai] || 0) + 1
    const lines = linesByReq.get(r.id) || []
    totalLinesCount += lines.length
    totalReceiptsCount += (receiptsByReq.get(r.id) || []).length
    totalServicesCount += (servicesByReq.get(r.id) || []).length

    if (isPurchaseActive(r.trang_thai as Parameters<typeof isPurchaseActive>[0]) && r.ngay_can_hang) {
      const urg = purchaseUrgency(r.ngay_can_hang, todayVN)
      if (urg?.level === "qua_han") overdueCount += 1
      else if (urg?.level === "gap") urgentCount += 1
    }

    if (canSeePriceAllMatched && r.trang_thai !== "huy" && r.loai === "goc") {
      const cur = r.loai_tien || "USD"
      totalsByCurrency[cur] = round2((totalsByCurrency[cur] || 0) + Number(r.tong_tien || 0))
    }
  }

  // Cards
  const cards: AssistantCard[] = []
  if (matchedReqs.length > 0) {
    const items: AssistantCardItem[] = matchedReqs.slice(0, 12).map((r) => {
      const stMeta = PURCHASE_STATUS[r.trang_thai] || { label: r.trang_thai, tone: "draft" as StatusTone }
      const lines = linesByReq.get(r.id) || []
      const receipts = receiptsByReq.get(r.id) || []
      const services = servicesByReq.get(r.id) || []
      const showPrice = canSeePriceForPurchaseRequest(r, ctx)
      const firstItems = lines
        .slice(0, 2)
        .map((l) => l.item_name)
        .join(", ")
      const titleSuffix = lines.length > 2 ? ` (+${lines.length - 2} mục)` : ""

      const subtitleParts = [
        r.nguoi_de_nghi_ten ? `Đề nghị: ${r.nguoi_de_nghi_ten}` : "",
        r.bo_phan ? `BP: ${r.bo_phan}` : "",
        showPrice ? `${formatMoney(r.tong_tien, r.loai_tien)} ${r.loai_tien}` : "",
        receipts.length > 0 ? `${receipts.length} lần nhập` : "",
        services.length > 0 ? `${services.length} lần XN gia công` : "",
      ].filter(Boolean)

      const extraBadges: Array<{ label: string; tone?: StatusTone }> = []
      if (r.loai === "dieu_chinh") extraBadges.push({ label: "Điều chỉnh", tone: "accent" })
      if (isPurchaseActive(r.trang_thai as Parameters<typeof isPurchaseActive>[0]) && r.ngay_can_hang) {
        const urg = purchaseUrgency(r.ngay_can_hang, todayVN)
        if (urg?.level === "qua_han") extraBadges.push({ label: urg.label, tone: "danger" })
        else if (urg?.level === "gap") extraBadges.push({ label: urg.label, tone: "warn" })
      }

      return {
        id: r.id,
        code: formatSoPhieuFull(r.so, r.nam, r.nguon_chi),
        title: firstItems ? `${firstItems}${titleSuffix}` : `Phiếu đề nghị mua ${formatSoPhieuFull(r.so, r.nam, r.nguon_chi)}`,
        subtitle: subtitleParts.join(" · "),
        department: r.bo_phan || r.nguon_chi || null,
        date: fmtDateShort(r.ngay),
        statusLabel: stMeta.label,
        statusTone: stMeta.tone,
        href: `/dashboard/purchase/${r.id}`,
        extraBadges,
      }
    })

    cards.push({
      id: "purchase-requests",
      title: onlyMine ? "Đề nghị mua vật tư (Của tôi)" : "Danh sách đề nghị mua vật tư",
      kpiLabel: `${matchedReqs.length} phiếu · ${totalLinesCount} dòng vật tư`,
      totalCount: matchedReqs.length,
      items,
      moreHref: "/dashboard/purchase",
      moreLabel: "Mở module Đề nghị mua",
    })
  }

  // Excel 2 sheet
  let excelAction: AssistantExcelAction | null = null
  if (wantsExcel && matchedReqs.length > 0) {
    const headerCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "so_phieu", header: "Số phiếu", width: 18, align: "center" },
      { key: "ngay", header: "Ngày lập", width: 12, align: "center" },
      { key: "loai", header: "Loại phiếu", width: 12, align: "center" },
      { key: "bo_phan", header: "Bộ phận", width: 14 },
      { key: "nguon_chi", header: "Nguồn chi", width: 12, align: "center" },
      { key: "nguoi_de_nghi", header: "Người đề nghị", width: 20 },
      { key: "trang_thai", header: "Trạng thái", width: 22 },
      { key: "ngay_can_hang", header: "Ngày cần hàng", width: 13, align: "center" },
      { key: "so_dong", header: "Số dòng VT", width: 11, align: "right", numFmt: "#,##0" },
      ...(canSeePriceAllMatched
        ? ([
            { key: "tong_tien", header: "Tổng tiền", width: 15, align: "right", numFmt: "#,##0.##" },
            { key: "loai_tien", header: "Tiền tệ", width: 9, align: "center" },
          ] as ExcelColumnSpec[])
        : []),
      { key: "lan_nhap", header: "Lần nhập/XN", width: 12, align: "right", numFmt: "#,##0" },
      { key: "ghi_chu", header: "Ghi chú", width: 26 },
    ]

    const headerRows = matchedReqs.map((r, i) => {
      const lines = linesByReq.get(r.id) || []
      const fulfillCount = (receiptsByReq.get(r.id) || []).length + (servicesByReq.get(r.id) || []).length
      const base: Record<string, string | number | null> = {
        stt: i + 1,
        so_phieu: formatSoPhieuFull(r.so, r.nam, r.nguon_chi),
        ngay: fmtDateShort(r.ngay),
        loai: r.loai === "dieu_chinh" ? "Điều chỉnh" : "Phiếu gốc",
        bo_phan: r.bo_phan || "",
        nguon_chi: r.nguon_chi || "NMCB",
        nguoi_de_nghi: r.nguoi_de_nghi_ten || "",
        trang_thai: PURCHASE_STATUS[r.trang_thai]?.label || r.trang_thai,
        ngay_can_hang: r.ngay_can_hang ? fmtDateShort(r.ngay_can_hang) : "",
        so_dong: lines.length,
        lan_nhap: fulfillCount,
        ghi_chu: r.ghi_chu || "",
      }
      if (canSeePriceAllMatched) {
        base.tong_tien = round2(Number(r.tong_tien || 0))
        base.loai_tien = r.loai_tien || "USD"
      }
      return base
    })

    const detailCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "so_phieu", header: "Số phiếu", width: 18, align: "center" },
      { key: "ngay", header: "Ngày lập", width: 12, align: "center" },
      { key: "bo_phan", header: "Bộ phận", width: 14 },
      { key: "trang_thai", header: "Trạng thái", width: 20 },
      { key: "item_code", header: "Mã vật tư", width: 14 },
      { key: "item_name", header: "Tên vật tư / dịch vụ", width: 28 },
      { key: "unit", header: "ĐVT", width: 9, align: "center" },
      { key: "so_luong", header: "SL đề nghị", width: 12, align: "right", numFmt: "#,##0.###" },
      { key: "sl_da_mua", header: "SL đã nhận", width: 12, align: "right", numFmt: "#,##0.###" },
      ...(canSeePriceAllMatched
        ? ([
            { key: "don_gia", header: "Đơn giá", width: 13, align: "right", numFmt: "#,##0.##" },
            { key: "thanh_tien", header: "Thành tiền", width: 15, align: "right", numFmt: "#,##0.##" },
            { key: "loai_tien", header: "Tiền tệ", width: 9, align: "center" },
          ] as ExcelColumnSpec[])
        : []),
      { key: "ngay_can_hang", header: "Ngày cần hàng", width: 13, align: "center" },
      { key: "muc_dich", header: "Mục đích", width: 24 },
    ]

    const detailRows: Array<Record<string, string | number | null>> = []
    let idx = 1
    for (const r of matchedReqs) {
      const lines = linesByReq.get(r.id) || []
      for (const l of lines) {
        const row: Record<string, string | number | null> = {
          stt: idx++,
          so_phieu: formatSoPhieuFull(r.so, r.nam, r.nguon_chi),
          ngay: fmtDateShort(r.ngay),
          bo_phan: r.bo_phan || "",
          trang_thai: PURCHASE_STATUS[r.trang_thai]?.label || r.trang_thai,
          item_code: l.item_code || "",
          item_name: l.item_name,
          unit: l.unit || "",
          so_luong: round3(Number(l.so_luong || 0)),
          sl_da_mua: round3(Number(l.sl_da_mua || 0)),
          ngay_can_hang: l.ngay_can_hang ? fmtDateShort(l.ngay_can_hang) : "",
          muc_dich: l.muc_dich || "",
        }
        if (canSeePriceAllMatched) {
          row.don_gia = round2(Number(l.don_gia || 0))
          row.thanh_tien = round2(Number(l.thanh_tien || 0))
          row.loai_tien = r.loai_tien || "USD"
        }
        detailRows.push(row)
      }
    }

    const fileSuffix = sanitizeFileSegment([fromDate, toDate, boPhanFilter, statusFilter].filter(Boolean).join("_") || "Tat_ca")
    excelAction = buildSignedExcelAction(ctx, {
      label: `Xuất Excel đề nghị mua vật tư (${matchedReqs.length} phiếu)`,
      spec: {
        fileName: `De_nghi_mua_vat_tu_${fileSuffix}.xlsx`,
        sheets: [
          {
            name: "Tong hop phieu",
            title: "DANH SÁCH PHIẾU ĐỀ NGHỊ MUA VẬT TƯ",
            subtitle: `${matchedReqs.length} phiếu · ${totalLinesCount} dòng vật tư${onlyMine ? " · Phạm vi: Của tôi" : ""}`,
            columns: headerCols,
            rows: headerRows,
          },
          {
            name: "Chi tiet vat tu",
            title: "CHI TIẾT DÒNG VẬT TƯ / GIA CÔNG ĐỀ NGHỊ MUA",
            subtitle: `${detailRows.length} dòng`,
            columns: detailCols,
            rows: detailRows,
          },
        ],
      },
    })
  }

  return {
    toolName: "query_purchase_requests",
    modelResponse: {
      scope: onlyMine ? "mine" : "all",
      canSeePrice: canSeePriceAllMatched,
      filters: {
        from_date: fromDate || null,
        to_date: toDate || null,
        bo_phan: boPhanFilter || null,
        trang_thai: statusFilter || null,
        keyword: keyword || null,
      },
      summary: {
        total_requests: matchedReqs.length,
        total_lines: totalLinesCount,
        total_receipts: totalReceiptsCount,
        total_service_completions: totalServicesCount,
        overdue_requests: overdueCount,
        urgent_requests: urgentCount,
        by_status: byStatus,
        ...(canSeePriceAllMatched ? { totals_by_currency: totalsByCurrency } : {}),
      },
      requests_sample: matchedReqs.slice(0, 25).map((r) => {
        const lines = linesByReq.get(r.id) || []
        const showPrice = canSeePriceForPurchaseRequest(r, ctx)
        return {
          so_phieu: formatSoPhieuFull(r.so, r.nam, r.nguon_chi),
          ngay: fmtDateShort(r.ngay),
          loai: r.loai,
          bo_phan: r.bo_phan || null,
          nguon_chi: r.nguon_chi || "NMCB",
          nguoi_de_nghi: r.nguoi_de_nghi_ten || null,
          trang_thai: PURCHASE_STATUS[r.trang_thai]?.label || r.trang_thai,
          ngay_can_hang: r.ngay_can_hang ? fmtDateShort(r.ngay_can_hang) : null,
          so_dong: lines.length,
          ...(showPrice ? { tong_tien: round2(Number(r.tong_tien || 0)), loai_tien: r.loai_tien } : {}),
          vat_tu_tieu_bieu: lines.slice(0, 3).map((l) => `${l.item_name} (${formatQty(l.sl_da_mua)}/${formatQty(l.so_luong)} ${l.unit || ""}`.trim() + ")"),
        }
      }),
      excel_exported: Boolean(excelAction),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở module Đề nghị mua", href: "/dashboard/purchase" }],
  }
}

// ─── Tool 4: query_purchase_shortages ────────────────────────────────────────

async function handleQueryPurchaseShortages(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canPurchaseView) {
    return {
      toolName: "query_purchase_shortages",
      modelResponse: { error: "Bạn không có quyền xem phân hệ Đề nghị mua vật tư (purchase.view)." },
      cards: [],
      quickActions: [],
    }
  }

  const boPhanFilter = resolveBoPhanFilter(sanitizeStr(args.bo_phan, 60))
  const keyword = sanitizeStr(args.keyword, 100)
  const wantsExcel = sanitizeBool(args.wants_export_excel)
  const onlyMine = !ctx.canPurchaseViewAll

  const sb = getSupabaseAdmin()
  const fid = ctx.actor.factoryId

  const [buyingReqs, signed] = await Promise.all([
    fetchAllPaginated<PurchaseRequestDbRow>(() =>
      sb
        .from("purchase_requests")
        .select(PURCHASE_REQ_SELECT)
        .eq("factory_id", fid)
        .eq("loai", "goc")
        .in("trang_thai", ["da_duyet", "dang_mua"])
        .order("ngay", { ascending: false })
        .order("so", { ascending: false }),
    ),
    onlyMine ? loadMyPurchaseSignedIds(ctx) : Promise.resolve({ ycIds: new Set<string>(), requestIds: new Set<string>() }),
  ])

  const boPhanNorm = normalizeVi(boPhanFilter)
  const scopedReqs = buyingReqs.filter((r) => {
    if (onlyMine && !canSeePurchaseRequest(r, ctx, signed)) return false
    if (boPhanNorm && normalizeVi(r.bo_phan || "") !== boPhanNorm) return false
    return true
  })

  if (scopedReqs.length === 0) {
    return {
      toolName: "query_purchase_shortages",
      modelResponse: {
        scope: onlyMine ? "mine" : "all",
        summary: {
          total_requests_with_shortage: 0,
          total_shortage_lines: 0,
          blocking_maintenance_lines: 0,
          overdue_lines: 0,
        },
        shortages: [],
      },
      cards: [],
      quickActions: [{ type: "link", label: "Mở module Đề nghị mua", href: "/dashboard/purchase" }],
    }
  }

  const reqIds = scopedReqs.map((r) => r.id)

  // Nạp thông số hiệu lực chuẩn (đã gộp phiếu điều chỉnh, nhập kho posted & xác nhận gia công)
  const effectiveMap = await loadEffectiveLinesBulk(reqIds)

  // Nạp thêm metadata dòng gốc + phân bổ biên bản bảo trì
  const rawLineById = new Map<string, PurchaseLineDbRow>()
  const allocationsByLine = new Map<string, PurchaseLineAllocationDbRow[]>()
  const maintenanceIds = new Set<string>()

  for (const r of scopedReqs) {
    if (r.maintenance_record_id) maintenanceIds.add(r.maintenance_record_id)
  }

  for (let i = 0; i < reqIds.length; i += CHUNK) {
    const chunk = reqIds.slice(i, i + CHUNK)
    const [rawLines, allocs] = await Promise.all([
      fetchAllPaginated<PurchaseLineDbRow>(() =>
        sb
          .from("purchase_request_lines")
          .select(
            "id, request_id, sort_order, item_id, item_code, item_name, unit, so_luong, don_gia, thanh_tien, sl_da_mua, muc_dich, ghi_chu, mua_tai, ngay_co_hang, ngay_can_hang, maintenance_record_id",
          )
          .eq("factory_id", fid)
          .in("request_id", chunk),
      ),
      fetchAllPaginated<PurchaseLineAllocationDbRow>(() =>
        sb
          .from("purchase_line_record_allocations")
          .select("request_id, line_id, maintenance_record_id, so_luong")
          .eq("factory_id", fid)
          .in("request_id", chunk),
      ),
    ])

    for (const l of rawLines) {
      rawLineById.set(l.id, l)
      if (l.maintenance_record_id) maintenanceIds.add(l.maintenance_record_id)
    }
    for (const a of allocs) {
      const arr = allocationsByLine.get(a.line_id) || []
      arr.push(a)
      allocationsByLine.set(a.line_id, arr)
      if (a.maintenance_record_id) maintenanceIds.add(a.maintenance_record_id)
    }
  }

  // Nạp thông tin biên bản bảo trì liên kết để biết dòng nào đang chặn ký biên bản
  const maintById = new Map<string, MaintenanceRecordMini>()
  const maintIdList = Array.from(maintenanceIds)
  for (let i = 0; i < maintIdList.length; i += CHUNK) {
    const chunk = maintIdList.slice(i, i + CHUNK)
    const { data: mRows } = await sb
      .from("maintenance_records")
      .select("id, ma_bb, trang_thai, bo_phan")
      .eq("factory_id", fid)
      .in("id", chunk)
    for (const m of (mRows || []) as MaintenanceRecordMini[]) {
      maintById.set(m.id, m)
    }
  }

  const todayVN = getTodayVN()
  const kwNorm = normalizeVi(keyword)

  type ShortageEntry = {
    request: PurchaseRequestDbRow
    soPhieu: string
    lineId: string
    itemCode: string
    itemName: string
    unit: string
    soLuong: number
    received: number
    remaining: number
    donGia: number
    remainingValue: number
    laDichVu: boolean
    pendingAdjust: boolean
    ngayCanHang: string | null
    ngayCoHang: string | null
    muaTai: string
    mucDich: string
    urgencyLevel: "qua_han" | "gap" | "sap" | "binh_thuong" | null
    urgencyLabel: string | null
    blockingRecords: string[]
    linkedRecords: string[]
  }

  const shortages: ShortageEntry[] = []

  for (const req of scopedReqs) {
    const effLines: PurchaseEffectiveLine[] = effectiveMap.get(req.id) || []
    const soPhieu = formatSoPhieuFull(req.so, req.nam, req.nguon_chi)

    for (const eff of effLines) {
      const rem = remainingQty(eff)
      if (rem <= 0) continue

      const raw = rawLineById.get(eff.root_line_id)
      const allocs = allocationsByLine.get(eff.root_line_id) || []
      const linkedRecIds = new Set<string>()
      if (raw?.maintenance_record_id) linkedRecIds.add(raw.maintenance_record_id)
      if (req.maintenance_record_id && !raw?.maintenance_record_id && allocs.length === 0) {
        linkedRecIds.add(req.maintenance_record_id)
      }
      for (const a of allocs) linkedRecIds.add(a.maintenance_record_id)

      const linkedRecords: string[] = []
      const blockingRecords: string[] = []
      for (const mid of linkedRecIds) {
        const m = maintById.get(mid)
        if (!m) continue
        const label = m.ma_bb || mid.slice(0, 8)
        linkedRecords.push(label)
        if (m.trang_thai === "cho_duyet") {
          blockingRecords.push(label)
        }
      }

      const ngayCanHang = raw?.ngay_can_hang || req.ngay_can_hang || null
      const urg = ngayCanHang ? purchaseUrgency(ngayCanHang, todayVN) : null

      const entry: ShortageEntry = {
        request: req,
        soPhieu,
        lineId: eff.effective_line_id || eff.root_line_id,
        itemCode: eff.item_code || raw?.item_code || "",
        itemName: eff.item_name || raw?.item_name || "",
        unit: eff.unit || raw?.unit || "",
        soLuong: round3(eff.so_luong),
        received: round3(eff.received),
        remaining: rem,
        donGia: round2(eff.don_gia),
        remainingValue: round2(rem * eff.don_gia),
        laDichVu: Boolean(eff.la_dich_vu),
        pendingAdjust: Boolean(eff.pending_adjust),
        ngayCanHang,
        ngayCoHang: raw?.ngay_co_hang || null,
        muaTai: (raw?.mua_tai || "").trim(),
        mucDich: (raw?.muc_dich || "").trim(),
        urgencyLevel: urg?.level || null,
        urgencyLabel: urg?.label || null,
        blockingRecords,
        linkedRecords,
      }

      if (kwNorm) {
        const hay = normalizeVi(
          [
            soPhieu,
            formatSoPhieu(req.so, req.nguon_chi),
            req.nguoi_de_nghi_ten || "",
            req.bo_phan || "",
            entry.itemCode,
            entry.itemName,
            entry.muaTai,
            entry.mucDich,
            ...entry.linkedRecords,
          ].join(" "),
        )
        if (!hay.includes(kwNorm)) continue
      }

      shortages.push(entry)
    }
  }

  // Ưu tiên: đang chặn biên bản bảo trì → quá hạn → gấp → ngày cần hàng sớm nhất
  const urgRank = (u: ShortageEntry["urgencyLevel"]): number => {
    if (u === "qua_han") return 0
    if (u === "gap") return 1
    if (u === "sap") return 2
    if (u === "binh_thuong") return 3
    return 4
  }
  shortages.sort((a, b) => {
    const blockDiff = (b.blockingRecords.length > 0 ? 1 : 0) - (a.blockingRecords.length > 0 ? 1 : 0)
    if (blockDiff !== 0) return blockDiff
    const uDiff = urgRank(a.urgencyLevel) - urgRank(b.urgencyLevel)
    if (uDiff !== 0) return uDiff
    const dA = a.ngayCanHang || "9999-12-31"
    const dB = b.ngayCanHang || "9999-12-31"
    if (dA !== dB) return dA.localeCompare(dB)
    return b.request.ngay.localeCompare(a.request.ngay)
  })

  const uniqueReqIds = new Set(shortages.map((s) => s.request.id))
  const blockingLines = shortages.filter((s) => s.blockingRecords.length > 0)
  const overdueLines = shortages.filter((s) => s.urgencyLevel === "qua_han")
  const urgentLines = shortages.filter((s) => s.urgencyLevel === "gap")

  const canSeePriceAll =
    ctx.actor.isAdmin ||
    ctx.canMaintenanceCost ||
    shortages.every((s) => canSeePriceForPurchaseRequest(s.request, ctx))

  const remainingValueByCurrency: Record<string, number> = {}
  if (canSeePriceAll) {
    for (const s of shortages) {
      const cur = s.request.loai_tien || "USD"
      remainingValueByCurrency[cur] = round2((remainingValueByCurrency[cur] || 0) + s.remainingValue)
    }
  }

  // Cards
  const cards: AssistantCard[] = []
  if (shortages.length > 0) {
    const items: AssistantCardItem[] = shortages.slice(0, 15).map((s) => {
      const extraBadges: Array<{ label: string; tone?: StatusTone }> = []
      if (s.laDichVu) extraBadges.push({ label: "Gia công", tone: "accent" })
      if (s.blockingRecords.length > 0) {
        extraBadges.push({ label: `Chặn BB ${s.blockingRecords.slice(0, 2).join(", ")}`, tone: "danger" })
      }
      if (s.urgencyLevel === "qua_han" && s.urgencyLabel) {
        extraBadges.push({ label: s.urgencyLabel, tone: "danger" })
      } else if (s.urgencyLevel === "gap" && s.urgencyLabel) {
        extraBadges.push({ label: s.urgencyLabel, tone: "warn" })
      }
      if (s.pendingAdjust) {
        extraBadges.push({ label: "Đang có phiếu ĐC chờ duyệt", tone: "pending" })
      }

      const showPrice = canSeePriceForPurchaseRequest(s.request, ctx)
      const subtitleParts = [
        `Còn thiếu ${formatQty(s.remaining)}/${formatQty(s.soLuong)} ${s.unit}`.trim(),
        `Đã nhận ${formatQty(s.received)}`,
        s.request.bo_phan ? `BP: ${s.request.bo_phan}` : "",
        s.ngayCanHang ? `Cần: ${fmtDateShort(s.ngayCanHang)}` : "",
        showPrice && s.remainingValue > 0 ? `≈ ${formatMoney(s.remainingValue, s.request.loai_tien)} ${s.request.loai_tien}` : "",
      ].filter(Boolean)

      const stMeta = PURCHASE_STATUS[s.request.trang_thai] || { label: s.request.trang_thai, tone: "info" as StatusTone }
      return {
        id: `${s.request.id}-${s.lineId}`,
        code: s.soPhieu,
        title: s.itemCode ? `${s.itemCode} — ${s.itemName}` : s.itemName,
        subtitle: subtitleParts.join(" · "),
        department: s.request.bo_phan || null,
        date: fmtDateShort(s.request.ngay),
        statusLabel: stMeta.label,
        statusTone: stMeta.tone,
        href: `/dashboard/purchase/${s.request.id}`,
        extraBadges,
      }
    })

    cards.push({
      id: "purchase-shortages",
      title: "Vật tư / gia công đang mua chưa giao đủ",
      kpiLabel: `${shortages.length} dòng / ${uniqueReqIds.size} phiếu${blockingLines.length > 0 ? ` · ${blockingLines.length} chặn bảo trì` : ""}`,
      totalCount: shortages.length,
      items,
      moreHref: "/dashboard/purchase",
      moreLabel: "Mở module Đề nghị mua",
    })
  }

  // Excel 2 sheet
  let excelAction: AssistantExcelAction | null = null
  if (wantsExcel && shortages.length > 0) {
    // Sheet 1: Tổng hợp theo phiếu
    const byReqMap = new Map<
      string,
      {
        req: PurchaseRequestDbRow
        soPhieu: string
        lineCount: number
        blockingSet: Set<string>
        earliestNeed: string | null
        remainingVal: number
      }
    >()
    for (const s of shortages) {
      const cur = byReqMap.get(s.request.id) || {
        req: s.request,
        soPhieu: s.soPhieu,
        lineCount: 0,
        blockingSet: new Set<string>(),
        earliestNeed: null,
        remainingVal: 0,
      }
      cur.lineCount += 1
      for (const b of s.blockingRecords) cur.blockingSet.add(b)
      if (s.ngayCanHang && (!cur.earliestNeed || s.ngayCanHang < cur.earliestNeed)) {
        cur.earliestNeed = s.ngayCanHang
      }
      cur.remainingVal = round2(cur.remainingVal + s.remainingValue)
      byReqMap.set(s.request.id, cur)
    }

    const summaryCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "so_phieu", header: "Số phiếu", width: 18, align: "center" },
      { key: "ngay", header: "Ngày lập", width: 12, align: "center" },
      { key: "bo_phan", header: "Bộ phận", width: 14 },
      { key: "nguoi_de_nghi", header: "Người đề nghị", width: 20 },
      { key: "trang_thai", header: "Trạng thái", width: 22 },
      { key: "so_dong_thieu", header: "Số dòng chưa đủ", width: 14, align: "right", numFmt: "#,##0" },
      { key: "ngay_can_hang", header: "Cần hàng sớm nhất", width: 15, align: "center" },
      { key: "chan_bb", header: "Biên bản bảo trì bị chặn", width: 22 },
      ...(canSeePriceAll
        ? ([
            { key: "gia_tri_thieu", header: "Giá trị còn thiếu", width: 16, align: "right", numFmt: "#,##0.##" },
            { key: "loai_tien", header: "Tiền tệ", width: 9, align: "center" },
          ] as ExcelColumnSpec[])
        : []),
    ]

    const summaryRows = Array.from(byReqMap.values()).map((r, i) => {
      const row: Record<string, string | number | null> = {
        stt: i + 1,
        so_phieu: r.soPhieu,
        ngay: fmtDateShort(r.req.ngay),
        bo_phan: r.req.bo_phan || "",
        nguoi_de_nghi: r.req.nguoi_de_nghi_ten || "",
        trang_thai: PURCHASE_STATUS[r.req.trang_thai]?.label || r.req.trang_thai,
        so_dong_thieu: r.lineCount,
        ngay_can_hang: r.earliestNeed ? fmtDateShort(r.earliestNeed) : "",
        chan_bb: Array.from(r.blockingSet).join(", "),
      }
      if (canSeePriceAll) {
        row.gia_tri_thieu = r.remainingVal
        row.loai_tien = r.req.loai_tien || "USD"
      }
      return row
    })

    const detailCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "so_phieu", header: "Số phiếu", width: 18, align: "center" },
      { key: "ngay", header: "Ngày lập", width: 12, align: "center" },
      { key: "bo_phan", header: "Bộ phận", width: 14 },
      { key: "nguoi_de_nghi", header: "Người đề nghị", width: 20 },
      { key: "trang_thai", header: "Trạng thái phiếu", width: 20 },
      { key: "loai_hang", header: "Loại", width: 11, align: "center" },
      { key: "item_code", header: "Mã VT", width: 14 },
      { key: "item_name", header: "Tên vật tư / dịch vụ", width: 28 },
      { key: "unit", header: "ĐVT", width: 9, align: "center" },
      { key: "so_luong", header: "SL duyệt", width: 12, align: "right", numFmt: "#,##0.###" },
      { key: "received", header: "SL đã nhận", width: 12, align: "right", numFmt: "#,##0.###" },
      { key: "remaining", header: "SL còn thiếu", width: 12, align: "right", numFmt: "#,##0.###" },
      ...(canSeePriceAll
        ? ([
            { key: "don_gia", header: "Đơn giá", width: 13, align: "right", numFmt: "#,##0.##" },
            { key: "gia_tri_thieu", header: "Giá trị thiếu", width: 15, align: "right", numFmt: "#,##0.##" },
            { key: "loai_tien", header: "Tiền tệ", width: 9, align: "center" },
          ] as ExcelColumnSpec[])
        : []),
      { key: "ngay_can_hang", header: "Ngày cần hàng", width: 13, align: "center" },
      { key: "muc_do", header: "Mức độ gấp", width: 16 },
      { key: "chan_bb", header: "Chặn BB bảo trì", width: 20 },
      { key: "mua_tai", header: "Nơi mua dự kiến", width: 20 },
    ]

    const detailRows = shortages.map((s, i) => {
      const row: Record<string, string | number | null> = {
        stt: i + 1,
        so_phieu: s.soPhieu,
        ngay: fmtDateShort(s.request.ngay),
        bo_phan: s.request.bo_phan || "",
        nguoi_de_nghi: s.request.nguoi_de_nghi_ten || "",
        trang_thai: PURCHASE_STATUS[s.request.trang_thai]?.label || s.request.trang_thai,
        loai_hang: s.laDichVu ? "Gia công" : "Vật tư",
        item_code: s.itemCode,
        item_name: s.itemName,
        unit: s.unit,
        so_luong: s.soLuong,
        received: s.received,
        remaining: s.remaining,
        ngay_can_hang: s.ngayCanHang ? fmtDateShort(s.ngayCanHang) : "",
        muc_do: s.urgencyLabel || "",
        chan_bb: s.blockingRecords.join(", "),
        mua_tai: s.muaTai,
      }
      if (canSeePriceAll) {
        row.don_gia = s.donGia
        row.gia_tri_thieu = s.remainingValue
        row.loai_tien = s.request.loai_tien || "USD"
      }
      return row
    })

    const fileSuffix = sanitizeFileSegment([boPhanFilter, keyword].filter(Boolean).join("_") || "Tat_ca")
    excelAction = buildSignedExcelAction(ctx, {
      label: `Xuất Excel vật tư chưa giao đủ (${shortages.length} dòng / ${uniqueReqIds.size} phiếu)`,
      spec: {
        fileName: `De_nghi_mua_chua_du_hang_${fileSuffix}.xlsx`,
        sheets: [
          {
            name: "Tong hop phieu thieu",
            title: "TỔNG HỢP PHIẾU ĐỀ NGHỊ MUA CHƯA GIAO ĐỦ HÀNG",
            subtitle: `${uniqueReqIds.size} phiếu · ${shortages.length} dòng thiếu · ${blockingLines.length} dòng chặn biên bản bảo trì`,
            columns: summaryCols,
            rows: summaryRows,
          },
          {
            name: "Chi tiet vat tu thieu",
            title: "CHI TIẾT VẬT TƯ / GIA CÔNG CÒN THIẾU CHƯA NHẬN ĐỦ",
            subtitle: `${shortages.length} dòng · Quá hạn: ${overdueLines.length} · Gấp: ${urgentLines.length}`,
            columns: detailCols,
            rows: detailRows,
          },
        ],
      },
    })
  }

  return {
    toolName: "query_purchase_shortages",
    modelResponse: {
      scope: onlyMine ? "mine" : "all",
      canSeePrice: canSeePriceAll,
      filters: {
        bo_phan: boPhanFilter || null,
        keyword: keyword || null,
      },
      summary: {
        total_requests_with_shortage: uniqueReqIds.size,
        total_shortage_lines: shortages.length,
        blocking_maintenance_lines: blockingLines.length,
        overdue_lines: overdueLines.length,
        urgent_lines: urgentLines.length,
        ...(canSeePriceAll ? { remaining_value_by_currency: remainingValueByCurrency } : {}),
      },
      shortages_sample: shortages.slice(0, 25).map((s) => {
        const showPrice = canSeePriceForPurchaseRequest(s.request, ctx)
        return {
          so_phieu: s.soPhieu,
          ngay: fmtDateShort(s.request.ngay),
          bo_phan: s.request.bo_phan || null,
          nguoi_de_nghi: s.request.nguoi_de_nghi_ten || null,
          trang_thai: PURCHASE_STATUS[s.request.trang_thai]?.label || s.request.trang_thai,
          item_code: s.itemCode || null,
          item_name: s.itemName,
          unit: s.unit || null,
          so_luong_duyet: s.soLuong,
          da_nhan: s.received,
          con_thieu: s.remaining,
          la_dich_vu: s.laDichVu,
          ngay_can_hang: s.ngayCanHang ? fmtDateShort(s.ngayCanHang) : null,
          muc_do_gap: s.urgencyLabel,
          chan_bien_ban_bao_tri: s.blockingRecords,
          ...(showPrice
            ? {
                don_gia: s.donGia,
                gia_tri_con_thieu: s.remainingValue,
                loai_tien: s.request.loai_tien,
              }
            : {}),
        }
      }),
      excel_exported: Boolean(excelAction),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở module Đề nghị mua", href: "/dashboard/purchase" }],
  }
}

// ─── Dispatcher ──────────────────────────────────────────────────────────────

export async function executeDispatchPurchaseTool(
  ctx: AssistantActorContext,
  toolName: string,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  switch (toolName) {
    case "query_dispatch_plan":
      return handleQueryDispatchPlan(ctx, args)
    case "query_dispatch_vehicles":
      return handleQueryDispatchVehicles(ctx, args)
    case "query_purchase_requests":
      return handleQueryPurchaseRequests(ctx, args)
    case "query_purchase_shortages":
      return handleQueryPurchaseShortages(ctx, args)
    default:
      return {
        toolName,
        modelResponse: { error: `Công cụ Điều xe/Mua sắm không tồn tại: ${toolName}` },
        cards: [],
        quickActions: [],
      }
  }
}
