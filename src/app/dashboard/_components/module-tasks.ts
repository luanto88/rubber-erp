"use client"

// Tính "việc cần làm" theo module hiện tại cho chuông thông báo (Bell) trong layout.tsx.
// Đây là dữ liệu LIVE-COMPUTED theo route đang đứng — khác hẳn bảng `notifications`
// (push notification thật, persisted, chỉ phục vụ ISO/Văn bản). Không ghi gì vào DB.
//
// Nguyên tắc: tái dùng ĐÚNG công thức/điều kiện nghiệp vụ đã có ở từng trang gốc
// (iso/my-tasks, documents/my-tasks, export/page.tsx, inventory/analytics, quality/page.tsx),
// nhưng viết lại thành query gọn — chỉ SELECT cột cần đếm — thay vì import nguyên page
// component (vốn kéo theo state/effect/UI không liên quan, không có ý nghĩa tái sử dụng ở đây).

import { supabase } from "@/lib/supabase"
import { getFreshAuthSession, hasPermission, type SessionUser } from "@/lib/auth"
import { getFactoryTodayISO, getIsoWeekStart, normalizeDateInput } from "@/lib/date-utils"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { buildEffectiveStockBalances } from "@/app/dashboard/inventory/_components/inventory-stock"
import type {
  InventoryItemOption,
  InventoryStockBalanceRow,
  InventoryOilPoolBalanceRow,
} from "@/app/dashboard/inventory/_components/inventory-data"
import {
  computeKpi5sNextDeadline,
  fetchAllLocationCleanerMemberships,
  fetchLatestKpi5sEvaluationsByLocationIds,
  getEffectiveCleanerIds,
  isKpi5sDeadlineDueSoon,
  isKpi5sDeadlineOverdue,
  type Kpi5sLocation,
} from "@/lib/kpi-5s"
import { canSignStep } from "@/app/dashboard/documents/_components/documents-types"
import { fetchPendingSubstitutionsForApprover } from "@/lib/kpi-templates"
import { KPI_TASK_HIGHLIGHT_LABEL } from "@/lib/kpi-tasks"

export type ModuleTaskItem = {
  label: string
  count: number
  link: string
  // Chỉ set bởi getKpiTasks() — cho phép trang chủ tổng hợp (/dashboard/kpi) nhóm item theo vai
  // trò ("nhan" = việc chính bạn phải làm, "giao" = việc bạn giao/quản lý cần xử lý cho người
  // khác) và cho KpiShell tính badge số trên từng tab, KHÔNG phải suy luận qua chuỗi label dễ vỡ
  // khi label đổi câu chữ. Các module khác (ISO, Văn bản, Xuất hàng...) không set 2 field này —
  // luôn undefined, Bell/widget không đọc tới nên không bị ảnh hưởng.
  role?: "nhan" | "giao"
  tab?: "tasks" | "5s" | "templates" | "appeals"
}
export type ModuleTaskSummary = { moduleLabel: string; items: ModuleTaskItem[] }

function isUnderRoute(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(`${base}/`)
}

// Mirror chính xác normalizeText ở export/page.tsx
function normalizeText(value?: string | null): string {
  return (value || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase()
}

// Mirror chính xác getDaysToExpiry ở inventory/analytics/page.tsx
function getDaysToExpiry(expiryDate: string | null): number | null {
  if (!expiryDate) return null
  const expiry = new Date(expiryDate)
  if (Number.isNaN(expiry.getTime())) return null
  return Math.ceil((expiry.getTime() - Date.now()) / 86400000)
}

// ── Lô rớt hạng "đang sống" — dùng chung Xuất hàng + Chất lượng ─────────────
// Chỉ tính trong phạm vi lô đang Hoàn thành/Xuất hàng (quyết định đã chốt với người dùng)
// — tránh quét toàn bộ lịch sử qc_results, có thể vượt 1000 dòng theo thời gian
// (xem .claude/rules/04-code-patterns.md mục "Phân trang khi query bảng lớn").
type QcLatestRow = {
  lot_id: string | null
  ma_lo: string
  lan: number | null
  created_at: string
  dat_hang: string | null
  trang_thai: string | null
}

async function getRotHangLotCount(factoryId: string): Promise<number> {
  const { data: lotsData } = await supabase
    .from("lots")
    .select("id")
    .eq("factory_id", factoryId)
    // "Hoan thanh" (khong dau) la gia tri sai do trigger DB cu ghi truoc khi
    // duoc chuan hoa (xem migration 20260708_fix_lot_status_trigger.sql) —
    // giu them de tranh am tham bo sot lo trong khi cho migration duoc ap dung.
    .in("trang_thai", ["Hoàn thành", "Xuất hàng", "Hoan thanh"])
  const lotIds = ((lotsData || []) as { id: string }[]).map((l) => l.id)
  if (lotIds.length === 0) return 0

  const rows: QcLatestRow[] = []
  const CHUNK = 200
  for (let i = 0; i < lotIds.length; i += CHUNK) {
    const chunk = lotIds.slice(i, i + CHUNK)
    const { data } = await supabase
      .from("qc_results")
      .select("lot_id, ma_lo, lan, created_at, dat_hang, trang_thai")
      .in("lot_id", chunk)
    rows.push(...((data || []) as QcLatestRow[]))
  }

  // Dedupe theo lô, giữ kết quả KN mới nhất (lan lớn nhất, rồi created_at mới nhất) — mirror quality/page.tsx
  const latestByLot = new Map<string, QcLatestRow>()
  for (const r of rows) {
    const key = r.lot_id || r.ma_lo
    const existing = latestByLot.get(key)
    const rLan = r.lan || 1
    const exLan = existing?.lan || 1
    if (!existing || rLan > exLan || (rLan === exLan && new Date(r.created_at || 0) > new Date(existing.created_at || 0))) {
      latestByLot.set(key, r)
    }
  }
  return Array.from(latestByLot.values()).filter((r) => r.dat_hang?.endsWith("RH") || r.trang_thai === "khong_dat").length
}

// ── ISO ──────────────────────────────────────────────────────────────────────
// Mirror isMyPendingDoc + logic iso_form_instances ở src/app/dashboard/iso/my-tasks/page.tsx
export async function getIsoTasks(factoryId: string, userId: string): Promise<ModuleTaskSummary> {
  const [{ data: docs }, { data: forms }] = await Promise.all([
    supabase
      .from("iso_documents")
      .select("id, trang_thai, xem_xet_user_id, phe_duyet_user_id, soan_thao_user_id, created_by")
      .eq("factory_id", factoryId)
      .or(`xem_xet_user_id.eq.${userId},phe_duyet_user_id.eq.${userId},soan_thao_user_id.eq.${userId}`)
      .in("trang_thai", ["draft", "cho_xem_xet", "cho_phe_duyet", "bi_tu_choi_phe_duyet", "tra_ve"]),
    supabase
      .from("iso_form_instances")
      .select("id, trang_thai, nguoi_tao, xem_xet_user_id, phe_duyet_user_id, so_buoc_tong, buoc_hien_tai, thu_tu_ky_json")
      .eq("factory_id", factoryId)
      .in("trang_thai", ["draft", "cho_xem_xet", "cho_phe_duyet", "tra_ve"]),
  ])

  type IsoDocRow = {
    trang_thai: string
    xem_xet_user_id: string | null
    phe_duyet_user_id: string | null
    soan_thao_user_id: string | null
    created_by: string | null
  }
  const docCount = ((docs || []) as IsoDocRow[]).filter(
    (d) =>
      (d.trang_thai === "cho_xem_xet" && d.xem_xet_user_id === userId) ||
      (d.trang_thai === "cho_phe_duyet" && d.phe_duyet_user_id === userId) ||
      (d.trang_thai === "bi_tu_choi_phe_duyet" && d.xem_xet_user_id === userId) ||
      (d.trang_thai === "tra_ve" && d.soan_thao_user_id === userId) ||
      (d.trang_thai === "draft" && d.soan_thao_user_id === userId),
  ).length

  type IsoFormRow = {
    trang_thai: string
    nguoi_tao: string | null
    xem_xet_user_id: string | null
    phe_duyet_user_id: string | null
    so_buoc_tong?: number | null
    buoc_hien_tai?: number | null
    thu_tu_ky_json?: Array<{ user_id?: string }> | null
  }
  const formCount = ((forms || []) as IsoFormRow[]).filter((f) => {
    if ((f.so_buoc_tong ?? 0) > 0 && Array.isArray(f.thu_tu_ky_json)) {
      const firstStep = f.thu_tu_ky_json[0] as { user_id?: string; id?: string } | undefined
      const firstUid = firstStep?.user_id || firstStep?.id
      if (f.trang_thai === "tra_ve") return f.nguoi_tao === userId || firstUid === userId
      if (f.trang_thai === "draft") return f.nguoi_tao === userId || firstUid === userId
      const curStep = f.thu_tu_ky_json[f.buoc_hien_tai ?? 0] as { user_id?: string; id?: string } | undefined
      const curUid = curStep?.user_id || curStep?.id
      return curUid === userId
    }
    if (f.trang_thai === "draft") return f.nguoi_tao === userId
    if (f.trang_thai === "cho_xem_xet") return f.xem_xet_user_id === userId
    if (f.trang_thai === "cho_phe_duyet") return f.phe_duyet_user_id === userId
    if (f.trang_thai === "tra_ve") return true
    return false
  }).length

  return {
    moduleLabel: "ISO",
    items: [
      { label: "Tài liệu ISO cần xử lý", count: docCount, link: "/dashboard/iso/my-tasks" },
      { label: "Hồ sơ thực hiện cần xử lý", count: formCount, link: "/dashboard/iso/my-tasks" },
    ],
  }
}

// ── Văn bản nội bộ ───────────────────────────────────────────────────────────
// Mirror logic ở src/app/dashboard/documents/my-tasks/page.tsx
// Khớp shape với ThuTuKyStep của module Văn bản ở mức đủ dùng cho `canSignStep`
type ThuTuKyStep = {
  step: number
  type: "phong_ban" | "ca_nhan"
  phong_ban_code?: string
  user_id?: string
  /** @deprecated Văn bản "Mật" cũ — vẫn đọc như user_id */
  mat_recipient_user_id?: string
}

async function resolveUserDeptCode(userId: string): Promise<string | null> {
  try {
    const { data: session } = await supabase.auth.getSession()
    const token = session.session?.access_token || ""
    const res = await fetch(`/api/documents/dept-code?userId=${userId}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (res.ok) {
      const json = (await res.json()) as { code: string | null }
      return json.code
    }
  } catch {
    // bỏ qua — không xác định được phòng ban thì chỉ bỏ sót mục "cần ký phòng ban", không lỗi
  }
  return null
}

export async function getDocumentsTasks(factoryId: string, user: SessionUser): Promise<ModuleTaskSummary> {
  const isAdmin = user.role === "admin"
  const deptCode = isAdmin ? null : await resolveUserDeptCode(user.id)

  const { data } = await supabase
    .from("van_ban_documents")
    .select("id, trang_thai, thu_tu_ky_json, buoc_hien_tai, soan_thao_user_id, phe_duyet_user_id")
    .eq("factory_id", factoryId)
    .in("trang_thai", ["draft", "cho_ky_phong_ban", "cho_phe_duyet", "tra_ve"])

  type VanBanRow = { trang_thai: string; thu_tu_ky_json: ThuTuKyStep[] | null; buoc_hien_tai: number; soan_thao_user_id: string | null; phe_duyet_user_id: string | null }
  const docs = (data || []) as VanBanRow[]

  let soanThaoCount = 0
  let kyBuocCount = 0
  let pheDuyetCount = 0
  for (const doc of docs) {
    if (doc.trang_thai === "draft" || doc.trang_thai === "tra_ve") {
      if (isAdmin || doc.soan_thao_user_id === user.id) soanThaoCount++
      continue
    }
    if (doc.trang_thai === "cho_ky_phong_ban") {
      // Dùng helper chung với danh sách/my-tasks/badge sidebar — xem `canSignStep`
      // trong documents/_components/documents-types.ts
      const step = (doc.thu_tu_ky_json || [])[doc.buoc_hien_tai]
      if (canSignStep(step, user.id, deptCode, isAdmin)) kyBuocCount++
      continue
    }
    // Chỉ đúng người được chỉ định phe_duyet_user_id hoặc admin — không gate theo
    // quyền chung documents.phe_duyet (có thể cấp cho nhiều lãnh đạo khác không phải
    // người được chỉ định trên chính văn bản này).
    if (doc.trang_thai === "cho_phe_duyet" && (isAdmin || doc.phe_duyet_user_id === user.id)) {
      pheDuyetCount++
    }
  }

  return {
    moduleLabel: "Văn bản nội bộ",
    items: [
      { label: "Văn bản cần soạn thảo / gửi ký", count: soanThaoCount, link: "/dashboard/documents/my-tasks" },
      { label: "Văn bản cần ký phòng ban", count: kyBuocCount, link: "/dashboard/documents/my-tasks" },
      { label: "Văn bản cần phê duyệt", count: pheDuyetCount, link: "/dashboard/documents/my-tasks" },
    ],
  }
}

// ── Xuất hàng ────────────────────────────────────────────────────────────────
// Mirror canApproveOrders + EXPORT_ORDER_STATUS_PENDING ở export/page.tsx
const EXPORT_ORDER_APPROVER_TITLES = new Set(["giam doc nha may", "pho giam doc nha may"])

async function canApproveExportOrders(factoryId: string, user: SessionUser): Promise<boolean> {
  if (user.role === "admin") return true
  const fullName = user.full_name?.trim() || ""
  const [byProfile, byName] = await Promise.all([
    supabase.from("maintenance_staff").select("chuc_vu_chinh_quyen")
      .eq("factory_id", factoryId).eq("active", true).eq("profile_id", user.id).maybeSingle(),
    fullName
      ? supabase.from("maintenance_staff").select("chuc_vu_chinh_quyen")
          .eq("factory_id", factoryId).eq("active", true).eq("ten", fullName).maybeSingle()
      : Promise.resolve({ data: null }),
  ])
  const staffRow =
    (byProfile.data as { chuc_vu_chinh_quyen: string | null } | null) ||
    (byName.data as { chuc_vu_chinh_quyen: string | null } | null)
  return EXPORT_ORDER_APPROVER_TITLES.has(normalizeText(staffRow?.chuc_vu_chinh_quyen))
}

export async function getExportTasks(factoryId: string, user: SessionUser): Promise<ModuleTaskSummary> {
  const [canApprove, rotHangCount] = await Promise.all([
    canApproveExportOrders(factoryId, user),
    getRotHangLotCount(factoryId),
  ])

  const items: ModuleTaskItem[] = []
  if (canApprove) {
    const { count } = await supabase
      .from("export_orders")
      .select("id", { count: "exact", head: true })
      .eq("factory_id", factoryId)
      .eq("trang_thai", "cho_phe_duyet")
    items.push({ label: "Đơn xuất chờ duyệt", count: count || 0, link: "/dashboard/export" })
  }
  items.push({ label: "Lô rớt hạng cần xử lý", count: rotHangCount, link: "/dashboard/export" })

  return { moduleLabel: "Xuất hàng", items }
}

// ── Kho vật tư ───────────────────────────────────────────────────────────────
// "Cần duyệt" ở module này thực ra là "cần ghi sổ" (inventory_documents.status='draft')
// vì module không có bước approve. Cảnh báo tồn thấp/cận hạn mirror alertRows ở
// inventory/analytics/page.tsx — tái dùng buildEffectiveStockBalances (pure function,
// xử lý đúng case "dầu dùng chung bồn") thay vì viết lại logic gộp tồn.
export async function getInventoryTasks(factoryId: string): Promise<ModuleTaskSummary> {
  const [{ count: draftCount }, { data: itemsRaw }, { data: rulesRaw }, { data: balancesRaw }, { data: oilPoolRaw }, { data: lotBalancesRaw }] =
    await Promise.all([
      supabase.from("inventory_documents").select("id", { count: "exact", head: true })
        .eq("factory_id", factoryId).eq("status", "draft"),
      supabase.from("inventory_items")
        .select("id, min_stock, max_stock, manages_expiry, uses_shared_oil_stock, default_warehouse_ids")
        .eq("factory_id", factoryId).eq("is_active", true),
      supabase.from("inventory_item_warehouse_rules")
        .select("item_id, warehouse_id, min_stock, max_stock")
        .eq("factory_id", factoryId),
      supabase.from("inventory_stock_balances")
        .select("warehouse_id, item_id, on_hand")
        .eq("factory_id", factoryId),
      supabase.from("inventory_oil_stock_pools")
        .select("warehouse_id, on_hand")
        .eq("factory_id", factoryId),
      supabase.from("inventory_lot_balances")
        .select("item_id, expiry_date, on_hand")
        .eq("factory_id", factoryId),
    ])

  const items = (itemsRaw || []) as unknown as InventoryItemOption[]
  const effectiveBalances = buildEffectiveStockBalances({
    items,
    stockBalances: (balancesRaw || []) as unknown as InventoryStockBalanceRow[],
    oilPoolBalances: (oilPoolRaw || []) as unknown as InventoryOilPoolBalanceRow[],
  })

  type RuleRow = { item_id: string; warehouse_id: string; min_stock: number | null; max_stock: number | null }
  const itemMap = new Map(items.map((i) => [i.id, i]))
  const ruleMap = new Map(((rulesRaw || []) as RuleRow[]).map((r) => [`${r.item_id}:${r.warehouse_id}`, r]))

  let lowStockCount = 0
  for (const b of effectiveBalances) {
    const item = itemMap.get(b.item_id)
    if (!item) continue
    const rule = ruleMap.get(`${b.item_id}:${b.warehouse_id}`)
    const minStock = Number(rule?.min_stock ?? item.min_stock ?? 0)
    if (minStock > 0 && Number(b.on_hand || 0) < minStock) lowStockCount++
  }

  let expiryCount = 0
  for (const lot of (lotBalancesRaw || []) as { item_id: string; expiry_date: string | null; on_hand: number }[]) {
    if (Number(lot.on_hand || 0) <= 0) continue
    const item = itemMap.get(lot.item_id)
    if (!item?.manages_expiry) continue
    const days = getDaysToExpiry(lot.expiry_date)
    if (days !== null && days <= 30) expiryCount++
  }

  const reportPending = await getMySigningPending("inventory_report", "/dashboard/inventory/daily-reports")
  return {
    moduleLabel: "Kho vật tư",
    items: [
      { label: "Phiếu chưa ghi sổ", count: draftCount || 0, link: "/dashboard/inventory/receipts" },
      { label: "Vật tư tồn thấp", count: lowStockCount, link: "/dashboard/inventory/analytics" },
      { label: "Lô sắp/đã hết hạn", count: expiryCount, link: "/dashboard/inventory/analytics" },
      // Báo cáo sử dụng theo ngày (55-BC, 46-BC) chờ bạn ký — ký số modun inventory_report.
      { label: "Báo cáo kho chờ bạn ký", count: reportPending.count, link: reportPending.link },
    ],
  }
}

// ── Thành phẩm ───────────────────────────────────────────────────────────────
// Báo cáo ngày F11 / F12 chờ chính người dùng ký (ký số modun "product", GĐ4 2026-12-06).
export async function getProductTasks(): Promise<ModuleTaskSummary> {
  const pending = await getMySigningPending("product", "/dashboard/product")
  return {
    moduleLabel: "Thành phẩm",
    items: [{ label: "Báo cáo ngày (F11 / F12) chờ bạn ký", count: pending.count, link: pending.link }],
  }
}

// ── Chất lượng ───────────────────────────────────────────────────────────────
export async function getQualityTasks(factoryId: string): Promise<ModuleTaskSummary> {
  const count = await getRotHangLotCount(factoryId)
  return { moduleLabel: "Chất lượng", items: [{ label: "Lô đang rớt hạng", count, link: "/dashboard/quality" }] }
}

// ── Hồ sơ ký số đang chờ chính người dùng ────────────────────────────────────
// RLS `nguoi_ky_select` chỉ cho client đọc dòng của CHÍNH MÌNH — không thể tự tính "đã tới lượt
// tôi chưa" (cần thấy trạng thái người ký TRƯỚC). Bắt buộc đi qua route service-role.
// Lỗi mạng/hết phiên → trả 0, KHÔNG throw: layout.tsx bắt .catch → setModuleTasks(null), sẽ mất
// luôn cả item "Biên bản chờ phê duyệt" của cùng module.
async function getMySigningPending(
  modun: string,
  fallbackLink: string,
): Promise<{ count: number; link: string }> {
  try {
    const session = await getFreshAuthSession()
    const token = session?.access_token
    if (!token) return { count: 0, link: fallbackLink }

    const res = await fetch(`/api/signing/my-pending?modun=${encodeURIComponent(modun)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!res.ok) return { count: 0, link: fallbackLink }

    const json = (await res.json()) as {
      count?: number
      items?: { yeuCauId: string; toiLuot: boolean }[]
    }
    // Link tới hồ sơ đã tới lượt CŨ NHẤT (items đã sắp theo tao_luc tăng dần ở server).
    const first = (json.items || []).find((i) => i.toiLuot)
    return {
      count: json.count || 0,
      link: first ? `/dashboard/ky/${first.yeuCauId}` : fallbackLink,
    }
  } catch {
    return { count: 0, link: fallbackLink }
  }
}

// ── Bảo trì ──────────────────────────────────────────────────────────────────
export async function getMaintenanceTasks(factoryId: string, user: SessionUser): Promise<ModuleTaskSummary> {
  const items: ModuleTaskItem[] = []

  // Item CŨ giữ nguyên gate `maintenance.approve`: nó đếm luồng phê duyệt cho_duyet→da_duyet CŨ,
  // đúng ngữ nghĩa của permission đó. KHÔNG đổi sang `maintenance.phe_duyet` — quyền đó hẹp hơn
  // hẳn (mặc định chỉ admin, chỉ để CHỌN ĐƯỢC người ký điện tử, xem
  // 20260909_maintenance_phe_duyet_permission.sql), đổi sẽ làm hầu hết manager mất item này.
  if (hasPermission(user, "maintenance.approve")) {
    const { count } = await supabase
      .from("maintenance_records")
      .select("id", { count: "exact", head: true })
      .eq("factory_id", factoryId)
      .eq("trang_thai", "cho_duyet")
    items.push({ label: "Biên bản chờ phê duyệt", count: count || 0, link: "/dashboard/maintenance/records" })
  }

  // Item MỚI — KHÔNG gate permission: phạm vi đã tự giới hạn bằng chính `nguoi_ky.user_id = tôi`
  // ở server. Trước đây hàm này return sớm khi thiếu `maintenance.approve`, sẽ nuốt mất item này
  // với đúng nhóm cần nó nhất (nhân viên bảo trì thường, được chọn làm người ký).
  // Chỉ đếm hồ sơ ĐÃ TỚI LƯỢT: layout.tsx ẩn hẳn "Thông báo chung" khi có bất kỳ item count > 0,
  // nên một item "chưa tới lượt" (không hành động được) sẽ che mất chính các thông báo ký số.
  const pending = await getMySigningPending("maintenance", "/dashboard/maintenance/records")
  items.push({ label: "Hồ sơ chờ bạn ký", count: pending.count, link: pending.link })

  return { moduleLabel: "Bảo trì", items }
}

// ── Định mức KTKT — báo cáo kỳ ───────────────────────────────────────────────
export async function getNormsTasks(factoryId: string, user: SessionUser): Promise<ModuleTaskSummary> {
  const items: ModuleTaskItem[] = []
  const pending = await getMySigningPending("norms", "/dashboard/norms?tab=reports")
  items.push({ label: "Báo cáo định mức chờ bạn ký", count: pending.count, link: pending.link })
  if (hasPermission(user, "norms.report")) {
    const { count, error } = await supabase
      .from("tech_norm_reports")
      .select("id", { count: "exact", head: true })
      .eq("factory_id", factoryId)
      .eq("trang_thai", "tra_ve")
    items.push({ label: "Báo cáo định mức bị trả về", count: error ? 0 : count || 0, link: "/dashboard/norms?tab=reports" })
  }
  return { moduleLabel: "Định mức KTKT", items }
}

// ── Điều xe — phê duyệt phiếu (GĐ8 2026-11-30, thay ký số) ─────────────────────
export async function getDispatchTasks(factoryId: string, user: SessionUser): Promise<ModuleTaskSummary> {
  const items: ModuleTaskItem[] = []
  const isAdmin = user.role === "admin"
  if (isAdmin || hasPermission(user, "dispatch.phe_duyet")) {
    let q = supabase
      .from("dispatch_entries")
      .select("id", { count: "exact", head: true })
      .eq("factory_id", factoryId)
      .eq("trang_thai_duyet", "cho_duyet")
    // Không tự duyệt phiếu mình lập (trừ admin) — khớp RPC dispatch_review.
    if (!isAdmin) q = q.or(`created_by.is.null,created_by.neq.${user.id}`)
    const { count, error } = await q
    items.push({ label: "Phiếu điều xe chờ bạn duyệt", count: error ? 0 : count || 0, link: "/dashboard/dispatch" })
  }
  if (isAdmin || hasPermission(user, "dispatch.edit")) {
    const { count, error } = await supabase
      .from("dispatch_entries")
      .select("id", { count: "exact", head: true })
      .eq("factory_id", factoryId)
      .eq("trang_thai_duyet", "tra_ve")
      .eq("created_by", user.id)
    items.push({ label: "Phiếu điều xe của bạn bị trả về", count: error ? 0 : count || 0, link: "/dashboard/dispatch" })
  }
  return { moduleLabel: "Điều xe", items }
}

// ── Sản lượng — duyệt sản lượng ngày (GĐ8b 2026-11-30) ────────────────────────
// Ngày (60 ngày gần nhất) có bản ghi, chưa duyệt, mọi phiếu điều xe ngày đó đã duyệt, và (không admin) người xem
// không nhập bản ghi nào của ngày đó — khớp điều kiện RPC output_approve_day.
export async function getOutputTasks(factoryId: string, user: SessionUser): Promise<ModuleTaskSummary> {
  const items: ModuleTaskItem[] = []
  const isAdmin = user.role === "admin"
  if (!isAdmin && !hasPermission(user, "output.phe_duyet")) return { moduleLabel: "Sản lượng", items }
  const today = getFactoryTodayISO()
  const fromDate = new Date(`${today}T00:00:00Z`)
  fromDate.setUTCDate(fromDate.getUTCDate() - 60)
  const from = fromDate.toISOString().slice(0, 10)
  try {
    const recs = await fetchAllPaginated<{ ngay: string; created_by: string | null }>((a, b) =>
      supabase.from("production_records").select("ngay, created_by, id").eq("factory_id", factoryId)
        .gte("ngay", from).order("ngay").order("id").range(a, b))
    const days = new Map<string, boolean>() // ngày → có bản ghi do chính mình nhập
    for (const r of recs) days.set(r.ngay, (days.get(r.ngay) ?? false) || r.created_by === user.id)
    const { data: appr } = await supabase.from("output_day_approvals").select("ngay")
      .eq("factory_id", factoryId).eq("trang_thai", "da_duyet").gte("ngay", from)
    const approved = new Set(((appr || []) as { ngay: string }[]).map((a) => String(a.ngay).slice(0, 10)))
    const entries = await fetchAllPaginated<{ ngay: string | null; trang_thai_duyet: string | null }>((a, b) =>
      supabase.from("dispatch_entries").select("ngay, trang_thai_duyet, id").eq("factory_id", factoryId)
        .gte("created_at", `${from}T00:00:00Z`).order("id").range(a, b))
    const pendingDispatchDays = new Set<string>()
    for (const e of entries) {
      const iso = normalizeDateInput(e.ngay || "")
      if (iso && (e.trang_thai_duyet || "nhap") !== "da_duyet") pendingDispatchDays.add(iso)
    }
    let count = 0
    for (const [ngay, mine] of days) {
      if (approved.has(ngay) || pendingDispatchDays.has(ngay)) continue
      if (!isAdmin && mine) continue
      count += 1
    }
    items.push({ label: "Ngày sản lượng chờ duyệt", count, link: "/dashboard/output" })
  } catch {
    items.push({ label: "Ngày sản lượng chờ duyệt", count: 0, link: "/dashboard/output" })
  }
  return { moduleLabel: "Sản lượng", items }
}

// ── Chấm công — phiếu điểm danh ca (rule 31 GĐ C2) ─────────────────────────────
export async function getAttendanceTasks(factoryId: string, user: SessionUser): Promise<ModuleTaskSummary> {
  const items: ModuleTaskItem[] = []
  const isAdmin = user.role === "admin"
  if (isAdmin || hasPermission(user, "attendance.approve")) {
    const { count, error } = await supabase
      .from("attendance_sheet_sections")
      .select("id", { count: "exact", head: true })
      .eq("factory_id", factoryId)
      .eq("trang_thai", "da_gui")
    items.push({ label: "Phần điểm danh chờ duyệt", count: error ? 0 : count || 0, link: "/dashboard/attendance?tab=sheets" })
    // 20261235 — Ca/Tổ đã báo nghỉ chờ văn phòng duyệt xác nhận (trước migration: lỗi ⇒ 0).
    const { count: offCount, error: offErr } = await supabase
      .from("attendance_sheet_sections")
      .select("id", { count: "exact", head: true })
      .eq("factory_id", factoryId)
      .eq("trang_thai", "nghi")
      .is("duyet_luc", null)
    items.push({ label: "Báo nghỉ chờ duyệt xác nhận", count: offErr ? 0 : offCount || 0, link: "/dashboard/attendance?tab=sheets" })
  }
  if (isAdmin || ["attendance.shift_check", "attendance.mark", "attendance.mark_all"].some((p) => hasPermission(user, p))) {
    const { count, error } = await supabase
      .from("attendance_sheet_sections")
      .select("id", { count: "exact", head: true })
      .eq("factory_id", factoryId)
      .eq("truc_ca_user_id", user.id)
      .eq("trang_thai", "tra_ve")
    items.push({ label: "Phần điểm danh của bạn bị trả về", count: error ? 0 : count || 0, link: "/dashboard/attendance/shift" })
  }
  return { moduleLabel: "Chấm công", items }
}

// ── Đề nghị mua vật tư ───────────────────────────────────────────────────────
export async function getPurchaseTasks(factoryId: string, user: SessionUser): Promise<ModuleTaskSummary> {
  const items: ModuleTaskItem[] = []
  const pending = await getMySigningPending("purchase", "/dashboard/purchase")
  items.push({ label: "Phiếu đề nghị mua chờ bạn ký", count: pending.count, link: pending.link })
  // Phiếu của tôi bị trả về — RLS purchase_requests_select cho đọc phiếu mình là người đề nghị.
  const { count } = await supabase
    .from("purchase_requests")
    .select("id", { count: "exact", head: true })
    .eq("factory_id", factoryId)
    .eq("nguoi_de_nghi_id", user.id)
    .eq("trang_thai", "tra_ve")
  items.push({ label: "Phiếu của bạn bị trả về", count: count || 0, link: "/dashboard/purchase?tab=todo" })
  // Phiếu của tôi đã duyệt còn dòng chưa nhập kho / chưa xác nhận gia công (sl_da_mua < so_luong).
  // Đếm gần đúng theo bản chụp sl_da_mua — tab "Chờ tôi xử lý" tính chính xác ở server.
  const { data: buying } = await supabase
    .from("purchase_requests")
    .select("id, purchase_request_lines(so_luong, sl_da_mua)")
    .eq("factory_id", factoryId)
    .eq("nguoi_de_nghi_id", user.id)
    .eq("loai", "goc")
    .in("trang_thai", ["da_duyet", "dang_mua"])
  const fulfill = ((buying || []) as { purchase_request_lines: { so_luong: number | null; sl_da_mua: number | null }[] | null }[])
    .filter((r) => (r.purchase_request_lines || []).some((l) => (Number(l.so_luong) || 0) > (Number(l.sl_da_mua) || 0)))
    .length
  items.push({ label: "Phiếu chờ bạn ghi nhận mua / xác nhận gia công", count: fulfill, link: "/dashboard/purchase?tab=todo" })
  return { moduleLabel: "Đề nghị mua vật tư", items }
}

// ── 5S — vị trí tôi phụ trách (dọn hoặc chấm) đang quá hạn/sắp đến hạn ──────────────────────
// Chỉ tính vị trí ĐANG ÁP DỤNG và CÓ cấu hình hạn chấm (deadline_weekdays NOT NULL) — mirror
// đúng ngữ nghĩa isKpi5sDeadlineOverdue/DueSoon (vị trí không cấu hình hạn không bao giờ "quá
// hạn"). Số vị trí 5S của 1 nhà máy nhỏ (chục dòng) nên không cần phân trang thêm.
type Kpi5sDeadlineRow = Pick<
  Kpi5sLocation,
  "id" | "nguoi_don_id" | "nguoi_cham_id" | "deadline_weekdays" | "deadline_time" | "deadline_effective_from"
>

async function getKpi5sDueCounts(factoryId: string, userId: string): Promise<{ overdue: number; dueSoon: number }> {
  const weekStart = getIsoWeekStart()
  const [{ data: locRows }, cleanerMap] = await Promise.all([
    supabase
      .from("kpi_5s_locations")
      .select("id, nguoi_don_id, nguoi_cham_id, deadline_weekdays, deadline_time, deadline_effective_from")
      .eq("factory_id", factoryId)
      .eq("is_active", true)
      .not("deadline_weekdays", "is", null),
    fetchAllLocationCleanerMemberships(factoryId),
  ])
  const locs = (locRows || []) as Kpi5sDeadlineRow[]
  const mine = locs.filter((l) => l.nguoi_cham_id === userId || getEffectiveCleanerIds(l, cleanerMap).includes(userId))
  if (mine.length === 0) return { overdue: 0, dueSoon: 0 }

  const latestMap = await fetchLatestKpi5sEvaluationsByLocationIds(mine.map((l) => l.id))
  let overdue = 0
  let dueSoon = 0
  for (const loc of mine) {
    const hasEvaluatedThisWeek = latestMap.get(loc.id)?.tuan_bat_dau === weekStart
    const deadline = computeKpi5sNextDeadline(loc)
    if (isKpi5sDeadlineOverdue(deadline, hasEvaluatedThisWeek)) overdue++
    else if (isKpi5sDeadlineDueSoon(deadline, hasEvaluatedThisWeek)) dueSoon++
  }
  return { overdue, dueSoon }
}

// ── Khiếu nại — chỉ đếm cho admin/kpi.manage_config (đúng phạm vi thật sự XỬ LÝ được, khác
// RLS kpi_appeals_select vốn còn cho chủ khiếu nại thấy CỦA CHÍNH HỌ dù họ không giải quyết được).
async function getKpiAppealsPendingCount(factoryId: string): Promise<number> {
  const { count } = await supabase
    .from("kpi_appeals")
    .select("id", { count: "exact", head: true })
    .eq("factory_id", factoryId)
    .eq("trang_thai", "cho_xu_ly")
  return count || 0
}

// Khiếu nại 5S đang chờ NGƯỜI CHẤM đề xuất sửa kết quả (bước 2 của quy trình 3 bước, xem
// 20260819_kpi_5s_appeal_correction_workflow.sql) — trước đây CHỈ admin/trưởng phòng ban có
// thông báo (getKpiAppealsPendingCount ở trên), người chấm hoàn toàn không biết có khiếu nại
// đang chờ chính mình xử lý (phản hồi người dùng). RLS kpi_appeals_select đã cho phép người chấm
// đọc appeal của đúng lần chấm mình, và kpi_5s_evaluations SELECT rộng trong factory nên embed
// filter dưới đây không bị chặn.
async function getKpiAppealsPendingForScorer(factoryId: string, userId: string): Promise<number> {
  const { count } = await supabase
    .from("kpi_appeals")
    .select("id, kpi_5s_evaluations!inner(nguoi_cham_id)", { count: "exact", head: true })
    .eq("factory_id", factoryId)
    .eq("trang_thai", "cho_xu_ly")
    .eq("kpi_5s_evaluations.nguoi_cham_id", userId)
  return count || 0
}

// ── Công việc & KPI ──────────────────────────────────────────────────────────
// Chỉ tính trên các task còn "sống" (chưa hoàn thành/hủy) — bảng kpi_tasks không có khả
// năng vượt 1000 dòng ở phạm vi "đang mở" của 1 nhà máy nên không cần phân trang thêm.
// Ngưỡng "sắp đến hạn" cố định KPI_DUE_SOON_HOURS giờ trước hạn (đã chốt: chỉ badge Bell,
// không kênh chủ động Telegram/Email — xem .claude/rules/27-kpi-module.md).
type KpiTaskRow = { id: string; trang_thai: string; han_hoan_thanh: string; nguoi_giao_id: string }

export async function getKpiTasks(factoryId: string, user: SessionUser): Promise<ModuleTaskSummary> {
  const isAdmin = user.role === "admin"
  const nowMs = Date.now()
  const soonCutoffMs = nowMs + 24 * 3600_000
  const canResolveAppeals = isAdmin || hasPermission(user, "kpi.manage_config")

  const [{ data: memberRows }, { data: taskRows }, { count: transferCount }, kpi5sDue, pendingSubs, appealsPendingCount, appealsPendingForScorer] = await Promise.all([
    supabase.from("kpi_task_members").select("task_id").eq("user_id", user.id).eq("is_active", true),
    supabase
      .from("kpi_tasks")
      .select("id, trang_thai, han_hoan_thanh, nguoi_giao_id")
      .eq("factory_id", factoryId)
      .in("trang_thai", ["moi_giao", "dang_thuc_hien", "cho_nghiem_thu", "tra_ve"]),
    // Phase 1b — Chuyển giao việc: lời mời đang chờ TÔI phản hồi (chưa phải active member nên
    // không lọt qua vòng lặp tasks bên dưới) — xem migration 20260727_kpi_task_transfers.sql.
    supabase
      .from("kpi_task_transfers")
      .select("id", { count: "exact", head: true })
      .eq("den_nguoi_id", user.id)
      .eq("trang_thai", "cho_duyet"),
    // Gộp thêm tín hiệu từ 3 tab còn lại (5S, Việc định kỳ, Khiếu nại) — trước đây Bell chỉ
    // biết về tab "Công việc chuyên môn", khiến người dùng phải tự mở từng tab mới biết có việc
    // 5S/khiếu nại/duyệt thay thế đang chờ hay không (xem .claude/rules/27-kpi-module.md).
    getKpi5sDueCounts(factoryId, user.id),
    fetchPendingSubstitutionsForApprover(user.id, factoryId),
    canResolveAppeals ? getKpiAppealsPendingCount(factoryId) : Promise.resolve(0),
    getKpiAppealsPendingForScorer(factoryId, user.id),
  ])

  const myActiveTaskIds = new Set((memberRows || []).map((r: { task_id: string }) => r.task_id))
  const tasks = (taskRows || []) as KpiTaskRow[]

  let pendingCount = 0
  let approvalCount = 0
  // Tách riêng theo vai trò (2026-08-19) — trước đây "sắp đến hạn"/"quá hạn" gộp chung
  // iAmMember||iAmGiver vào 1 số duy nhất, không phân biệt được đó là việc TÔI phải làm hay việc
  // TÔI GIAO đang trễ ở người khác. Trang chủ tổng hợp (/dashboard/kpi) cần tách rõ 2 khối
  // "Cần bạn LÀM" / "Cần bạn DUYỆT-XỬ LÝ" nên phải tách ngay từ đây, không suy luận qua label.
  let dueSoonMineCount = 0
  let overdueMineCount = 0
  let dueSoonGivenCount = 0
  let overdueGivenCount = 0

  for (const t of tasks) {
    const iAmMember = myActiveTaskIds.has(t.id)
    const iAmGiver = t.nguoi_giao_id === user.id
    if (iAmMember && (t.trang_thai === "moi_giao" || t.trang_thai === "dang_thuc_hien" || t.trang_thai === "tra_ve")) {
      pendingCount++
    }
    if (t.trang_thai === "cho_nghiem_thu" && (iAmGiver || isAdmin)) {
      approvalCount++
    }
    const dueMs = new Date(t.han_hoan_thanh).getTime()
    if (!Number.isNaN(dueMs)) {
      const overdue = dueMs < nowMs
      const dueSoon = !overdue && dueMs <= soonCutoffMs
      if (iAmMember) {
        if (overdue) overdueMineCount++
        else if (dueSoon) dueSoonMineCount++
      }
      if (iAmGiver) {
        if (overdue) overdueGivenCount++
        else if (dueSoon) dueSoonGivenCount++
      }
    }
  }

  return {
    moduleLabel: "Công việc & KPI",
    items: [
      { label: KPI_TASK_HIGHLIGHT_LABEL.pendingMine, count: pendingCount, link: "/dashboard/kpi/tasks?highlight=pendingMine", role: "nhan", tab: "tasks" },
      { label: KPI_TASK_HIGHLIGHT_LABEL.dueSoonMine, count: dueSoonMineCount, link: "/dashboard/kpi/tasks?highlight=dueSoonMine", role: "nhan", tab: "tasks" },
      { label: KPI_TASK_HIGHLIGHT_LABEL.overdueMine, count: overdueMineCount, link: "/dashboard/kpi/tasks?highlight=overdueMine", role: "nhan", tab: "tasks" },
      { label: KPI_TASK_HIGHLIGHT_LABEL.transferMine, count: transferCount || 0, link: "/dashboard/kpi/tasks?highlight=transferMine", role: "nhan", tab: "tasks" },
      { label: "Vị trí 5S đã quá hạn", count: kpi5sDue.overdue, link: "/dashboard/kpi/5s?highlight=overdue", role: "nhan", tab: "5s" },
      { label: "Vị trí 5S sắp đến hạn (24h)", count: kpi5sDue.dueSoon, link: "/dashboard/kpi/5s?highlight=dueSoon", role: "nhan", tab: "5s" },
      { label: KPI_TASK_HIGHLIGHT_LABEL.approval, count: approvalCount, link: "/dashboard/kpi/tasks?highlight=approval", role: "giao", tab: "tasks" },
      { label: KPI_TASK_HIGHLIGHT_LABEL.overdueGiven, count: overdueGivenCount, link: "/dashboard/kpi/tasks?highlight=overdueGiven", role: "giao", tab: "tasks" },
      { label: KPI_TASK_HIGHLIGHT_LABEL.dueSoonGiven, count: dueSoonGivenCount, link: "/dashboard/kpi/tasks?highlight=dueSoonGiven", role: "giao", tab: "tasks" },
      { label: "Đăng ký thay thế chờ bạn duyệt", count: pendingSubs.length, link: "/dashboard/kpi/templates?tab=substitutions", role: "giao", tab: "templates" },
      { label: "Khiếu nại cần bạn đề xuất sửa", count: appealsPendingForScorer, link: "/dashboard/kpi/appeals", role: "nhan", tab: "appeals" },
      { label: "Khiếu nại chờ xử lý", count: appealsPendingCount, link: "/dashboard/kpi/appeals", role: "giao", tab: "appeals" },
    ],
  }
}

// ── Kho nguyên liệu (Phiếu F04 Mủ nước chờ duyệt / chờ chốt cân đối) ────────
async function getStorageTasks(factoryId: string, user: SessionUser): Promise<ModuleTaskSummary> {
  const canApproveF04 = user.role === "admin" || hasPermission(user, "storage.latex_f04_approve")
  if (!canApproveF04) return { moduleLabel: "Kho nguyên liệu", items: [] }

  const today = getFactoryTodayISO()
  const [y, m, d] = today.split("-").map(Number)
  const from = new Date(Date.UTC(y, m - 1, d - 30)).toISOString().slice(0, 10)

  const [{ data: tanks, error: tErr }, { data: appr, error: aErr }] = await Promise.all([
    supabase
      .from("latex_tanks")
      .select("ngay_danh_dong, ngans!inner(trang_thai)")
      .eq("factory_id", factoryId)
      .gte("ngay_danh_dong", from),
    supabase
      .from("latex_day_approvals")
      .select("ngay, trang_thai")
      .eq("factory_id", factoryId)
      .gte("ngay", from),
  ])
  if (tErr || aErr) return { moduleLabel: "Kho nguyên liệu", items: [] }

  const byDay = new Map<string, string[]>()
  for (const r of (tanks || []) as unknown as { ngay_danh_dong: string; ngans: { trang_thai: string } | { trang_thai: string }[] }[]) {
    const day = String(r.ngay_danh_dong || "").slice(0, 10)
    if (!day) continue
    const st = Array.isArray(r.ngans) ? r.ngans[0]?.trang_thai : r.ngans?.trang_thai
    const list = byDay.get(day) || []
    list.push(st || "Đang nhận")
    byDay.set(day, list)
  }
  const apprMap = new Map<string, string>()
  for (const a of (appr || []) as { ngay: string; trang_thai: string }[]) {
    apprMap.set(String(a.ngay).slice(0, 10), a.trang_thai)
  }

  const waitTiepNhan: string[] = []
  const waitCanDoi: string[] = []
  for (const [day, statuses] of byDay.entries()) {
    const f04 = apprMap.get(day) || "chua_duyet"
    const allClosed = statuses.every((s) => s !== "Đang nhận")
    const allProduced = statuses.every((s) => s === "Đã sản xuất")
    if (f04 === "chua_duyet" && allClosed) waitTiepNhan.push(day)
    else if (f04 === "da_duyet_tiep_nhan" && allProduced) waitCanDoi.push(day)
  }
  waitTiepNhan.sort((a, b) => b.localeCompare(a))
  waitCanDoi.sort((a, b) => b.localeCompare(a))

  return {
    moduleLabel: "Kho nguyên liệu",
    items: [
      {
        label: "F04 chờ duyệt tiếp nhận",
        count: waitTiepNhan.length,
        link: waitTiepNhan[0] ? `/dashboard/storage/f04/${waitTiepNhan[0]}` : "/dashboard/storage?line=mu_nuoc",
      },
      {
        label: "F04 chờ chốt cân đối",
        count: waitCanDoi.length,
        link: waitCanDoi[0] ? `/dashboard/storage/f04/${waitCanDoi[0]}` : "/dashboard/storage?line=mu_nuoc",
      },
    ],
  }
}

// ── Entry point — switch theo tiền tố route hiện tại ───────────────────────
export async function getModuleTasks(
  pathname: string,
  factoryId: string,
  user: SessionUser,
): Promise<ModuleTaskSummary | null> {
  if (isUnderRoute(pathname, "/dashboard/iso")) return getIsoTasks(factoryId, user.id)
  if (isUnderRoute(pathname, "/dashboard/documents")) return getDocumentsTasks(factoryId, user)
  if (isUnderRoute(pathname, "/dashboard/export")) return getExportTasks(factoryId, user)
  if (isUnderRoute(pathname, "/dashboard/inventory")) return getInventoryTasks(factoryId)
  if (isUnderRoute(pathname, "/dashboard/quality") || isUnderRoute(pathname, "/dashboard/quality-analytics")) {
    return getQualityTasks(factoryId)
  }
  if (isUnderRoute(pathname, "/dashboard/maintenance")) return getMaintenanceTasks(factoryId, user)
  if (isUnderRoute(pathname, "/dashboard/kpi")) return getKpiTasks(factoryId, user)
  if (isUnderRoute(pathname, "/dashboard/purchase")) return getPurchaseTasks(factoryId, user)
  if (isUnderRoute(pathname, "/dashboard/norms")) return getNormsTasks(factoryId, user)
  if (isUnderRoute(pathname, "/dashboard/attendance")) return getAttendanceTasks(factoryId, user)
  if (isUnderRoute(pathname, "/dashboard/dispatch")) return getDispatchTasks(factoryId, user)
  if (isUnderRoute(pathname, "/dashboard/output")) return getOutputTasks(factoryId, user)
  if (isUnderRoute(pathname, "/dashboard/product")) return getProductTasks()
  if (isUnderRoute(pathname, "/dashboard/storage")) return getStorageTasks(factoryId, user)
  return null
}
