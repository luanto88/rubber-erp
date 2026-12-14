// Shared server-side helpers & Actor Context cho Trợ lý AI ERP Hợp nhất.
// Dùng chung cho tất cả các giai đoạn (GĐ 1 → GĐ 9 — toàn bộ 17 phân hệ ERP).

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import type { IsoActor } from "@/app/api/iso/_lib/iso-actor"
import { resolveIsoViewerScope, type IsoViewerScope } from "@/app/api/iso/_lib/iso-viewer-scope"
import { formatIsoDayVN } from "@/lib/iso/generated-record-types"
import { createSignedExcelToken, type ExcelWorkbookSpec } from "@/lib/ai/excel-export"
import type {
  AssistantCard,
  AssistantDownloadAction,
  AssistantExcelAction,
  AssistantQuickAction,
} from "@/lib/ai/doc-assistant-types"

export type ActiveDepartment = {
  id: string
  code: string
  name: string
}

export type AssistantActorContext = {
  actor: IsoActor
  userFullName: string
  userUsername: string
  factoryName: string
  permissions: Set<string>
  viewer: IsoViewerScope
  departments: ActiveDepartment[]
  // GĐ 1 — ISO & Văn bản
  canIsoView: boolean
  canIsoLibrary: boolean
  canIsoExpired: boolean
  canIsoFormsAll: boolean
  canIsoDistribute: boolean
  canDocsView: boolean
  canDocsDistribute: boolean
  // GĐ 2 — Bảo trì
  canMaintenanceView: boolean
  canMaintenanceCost: boolean
  canMaintenanceViewAll: boolean
  canMaintenanceQrLookup: boolean
  // GĐ 3 — Quản lý kho vật tư / hóa chất / dầu
  canInventoryView: boolean
  canInventoryAnalytics: boolean
  canInventoryDailyReport: boolean
  // GĐ 4 — Nguyên liệu (Sản lượng & Kho nguyên liệu)
  canOutputView: boolean
  canStorageView: boolean
  // GĐ 5 — Thành phẩm, Kho TP, KQKN & Xuất kho
  canProductView: boolean
  canWarehouseView: boolean
  canQualityView: boolean
  canExportView: boolean
  // GĐ 6 — Điều xe & Đề nghị mua vật tư
  canDispatchView: boolean
  canPurchaseView: boolean
  canPurchaseViewAll: boolean
  // GĐ 7 — Kiểm soát quá trình & Định mức KTKT
  canProcessView: boolean
  canNormsView: boolean
  canNormsReport: boolean
  // GĐ 8 — Chấm công & Công việc / KPI
  canAttendanceView: boolean
  canAttendanceAll: boolean
  canKpiView: boolean
  canKpiViewAll: boolean
  // GĐ 9 — Bản đồ lô / EUDR & Ghi chú nhanh
  canMapView: boolean
  canEudrView: boolean
  canNotesView: boolean
}

export type ToolExecutionOutput = {
  toolName: string
  /** JSON rút gọn gửi lại cho Gemini tóm tắt câu trả lời (không chứa URL bí mật hay token nặng). */
  modelResponse: Record<string, unknown>
  cards: AssistantCard[]
  downloadAction?: AssistantDownloadAction | null
  excelAction?: AssistantExcelAction | null
  quickActions: AssistantQuickAction[]
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

export function normalizeVi(input: string): string {
  return (input || "")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9\s/-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

export function sanitizeStr(v: unknown, maxLen = 120): string {
  if (typeof v !== "string") return ""
  return v.trim().slice(0, maxLen)
}

export function sanitizeDate(v: unknown): string {
  const s = sanitizeStr(v, 20)
  return DAY_RE.test(s) ? s : ""
}

export function sanitizeBool(v: unknown): boolean {
  return v === true || v === "true"
}

export function sanitizeFileSegment(v: string, fallback = "file"): string {
  const cleaned = (v || "")
    .replace(/[\\/:*?"<>|\r\n\t]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
  return cleaned || fallback
}

export function getTodayVN(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date())
}

export function getNowVNDisplay(): string {
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date())
}

export function toVnDay(ts: string | null | undefined): string {
  if (!ts) return ""
  if (DAY_RE.test(ts.slice(0, 10)) && ts.length === 10) return ts
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ""
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d)
}

export function fmtDateShort(iso: string | null | undefined): string {
  const day = toVnDay(iso)
  return day ? formatIsoDayVN(day) : ""
}

const DEPT_ALIASES: Record<string, string[]> = {
  NMCB: ["nha may che bien", "nha may", "nmcb", "che bien", "nm"],
  KHXD: ["ke hoach xay dung", "ke hoach", "khxd", "kh xd", "kh-xd"],
  QLCL: ["quan ly chat luong", "chat luong", "qlcl", "kcs", "phong kcs", "kiem nghiem"],
  TCKT: ["tai chinh ke toan", "ke toan", "tai chinh", "tckt"],
  TCHC: ["to chuc hanh chinh", "hanh chinh", "nhan su", "tchc", "tccb"],
  KT: ["ky thuat", "phong ky thuat", "kt"],
  BGD: ["ban giam doc", "giam doc", "bgd"],
  BISO: ["ban iso", "iso", "biso"],
  KDXNK: ["kinh doanh xuat nhap khau", "kinh doanh", "xuat nhap khau", "kdxnk"],
  VTYT: ["vat tu", "y te", "vtyt"],
  TTPC: ["thanh tra phap che", "phap che", "ttpc"],
}

/** Ánh xạ linh hoạt tên phòng ban / viết tắt tiếng Việt → mã phòng ban (`departments.code`). */
export function resolveDepartmentFilter(
  rawInput: string | null | undefined,
  departments: ActiveDepartment[],
): string | null {
  const raw = (rawInput || "").trim()
  if (!raw) return null

  const upper = raw.toUpperCase().replace(/\s+/g, "")
  const byExactCode = departments.find((d) => d.code.toUpperCase() === upper)
  if (byExactCode) return byExactCode.code

  const norm = normalizeVi(raw)
  if (!norm) return null

  const byExactName = departments.find((d) => normalizeVi(d.name) === norm)
  if (byExactName) return byExactName.code

  for (const [code, aliases] of Object.entries(DEPT_ALIASES)) {
    if (aliases.some((a) => norm === a || norm.includes(a) || a.includes(norm))) {
      const real = departments.find((d) => d.code.toUpperCase() === code)
      return real ? real.code : code
    }
  }

  const byPartialName = departments.find((d) => {
    const dNorm = normalizeVi(d.name)
    return dNorm.includes(norm) || norm.includes(dNorm)
  })
  if (byPartialName) return byPartialName.code

  if (/^[A-Za-z0-9_-]{2,12}$/.test(upper)) return upper
  return raw.toUpperCase()
}

// ─── Hybrid Search helpers (Keyword Token Scoring + Gemini Embedding 768d) ────

const VI_STOP_WORDS = new Set([
  "tim",
  "giup",
  "toi",
  "cho",
  "cua",
  "de",
  "va",
  "cac",
  "ve",
  "trong",
  "tai",
  "lieu",
  "bieu",
  "mau",
  "van",
  "ban",
  "co",
  "bao",
  "nhieu",
  "la",
  "gi",
  "nao",
  "nhung",
  "mot",
  "so",
  "duoc",
  "khi",
  "voi",
  "theo",
  "tu",
  "den",
  "tai",
  "ve",
  "may",
])

/**
 * Chấm điểm khớp từ khóa tiếng Việt theo cả nguyên cụm lẫn độ phủ từng từ có nghĩa.
 * Trả 0 nếu không khớp; > 0 (tối đa 0.99) nếu khớp.
 */
export function scoreHybridKeywordMatch(
  query: string,
  fields: { code?: string | null; title?: string | null; desc?: string | null; extra?: string | null },
): number {
  const qNorm = normalizeVi(query)
  if (!qNorm) return 0

  const codeNorm = normalizeVi(fields.code || "")
  const titleNorm = normalizeVi(fields.title || "")
  const descNorm = normalizeVi(fields.desc || "")
  const extraNorm = normalizeVi(fields.extra || "")
  const combined = `${codeNorm} ${titleNorm} ${descNorm} ${extraNorm}`.trim()
  if (!combined) return 0

  if (codeNorm && codeNorm === qNorm) return 0.99
  if (titleNorm && titleNorm === qNorm) return 0.98
  if (codeNorm && codeNorm.includes(qNorm)) return 0.96
  if (titleNorm && titleNorm.includes(qNorm)) return 0.94
  if (descNorm && descNorm.includes(qNorm)) return 0.88

  const allTokens = qNorm.split(/\s+/).filter((t) => t.length > 1)
  const coreTokens = allTokens.filter((t) => !VI_STOP_WORDS.has(t))
  const tokens = coreTokens.length > 0 ? coreTokens : allTokens
  if (tokens.length === 0) return 0

  const matched = tokens.filter((t) => combined.includes(t)).length
  if (matched === 0) return 0
  const ratio = matched / tokens.length

  // Khớp toàn bộ từ khóa cốt lõi
  if (ratio === 1) return 0.86
  // Khớp đa số từ khóa cốt lõi (>= 2 từ hoặc >= 60%)
  if (tokens.length >= 2 && (ratio >= 0.6 || (matched >= 2 && ratio >= 0.5))) {
    return 0.62 + ratio * 0.2
  }
  // Câu dài (nhiều từ ngữ cảnh): vẫn chấm điểm nhẹ nếu trùng >= 2 từ quan trọng (vd "khac", "phuc" hoặc "khong", "phu", "hop")
  if (matched >= 2) return 0.52 + ratio * 0.15
  return 0
}

/** Tạo vector embedding 768 chiều qua Gemini REST API để chạy Vector Semantic Search (an toàn, không ném lỗi). */
export async function embedTextForHybridSearch(query: string): Promise<number[] | null> {
  const apiKey = process.env.GEMINI_API_KEY
  const clean = query.trim()
  if (!apiKey || !clean) return null
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "models/gemini-embedding-001",
          content: { parts: [{ text: clean }] },
          outputDimensionality: 768,
        }),
        signal: AbortSignal.timeout(8_000),
      },
    )
    if (!res.ok) return null
    const json = (await res.json()) as { embedding?: { values?: number[] } }
    const vals = json.embedding?.values
    return Array.isArray(vals) && vals.length > 0 ? vals : null
  } catch {
    return null
  }
}

/** Tạo AssistantExcelAction đã ký HMAC-SHA256 gắn chặt với actor hiện tại. */
export function buildSignedExcelAction(
  ctx: AssistantActorContext,
  opts: {
    label: string
    spec: ExcelWorkbookSpec
    autoDownload?: boolean
  },
): AssistantExcelAction {
  const enrichedSpec: ExcelWorkbookSpec = {
    ...opts.spec,
    factoryName: opts.spec.factoryName || ctx.factoryName,
    generatedAtVN: opts.spec.generatedAtVN || getNowVNDisplay(),
  }
  const rowCount = enrichedSpec.sheets.reduce((sum, s) => sum + s.rows.length, 0)
  const exportToken = createSignedExcelToken(enrichedSpec, ctx.actor.userId, ctx.actor.factoryId)
  return {
    label: opts.label,
    fileName: enrichedSpec.fileName,
    rowCount,
    sheetCount: enrichedSpec.sheets.length,
    autoDownload: opts.autoDownload !== false,
    exportToken,
  }
}

// ─── Actor context loader ────────────────────────────────────────────────────

async function fetchEffectivePermissions(actor: IsoActor): Promise<Set<string>> {
  const codes = new Set<string>()
  if (actor.isAdmin) return codes
  const sb = getSupabaseAdmin()
  const { data: explicitRows } = await sb
    .from("user_permissions")
    .select("permission_code")
    .eq("user_id", actor.userId)
    .eq("granted", true)
  for (const r of explicitRows || []) {
    if (r.permission_code) codes.add(r.permission_code as string)
  }
  if (codes.size > 0) return codes

  if (!actor.role) return codes
  const { data: roleRows } = await sb
    .from("role_permissions")
    .select("permission_code")
    .eq("role", actor.role)
  for (const r of roleRows || []) {
    if (r.permission_code) codes.add(r.permission_code as string)
  }
  return codes
}

export async function loadAssistantActorContext(actor: IsoActor): Promise<AssistantActorContext> {
  const sb = getSupabaseAdmin()
  const [permissions, viewer, deptRes, factoryRes, profileRes] = await Promise.all([
    fetchEffectivePermissions(actor),
    resolveIsoViewerScope(actor),
    sb.from("departments").select("id, code, name").eq("is_active", true).order("name"),
    sb.from("factories").select("name").eq("id", actor.factoryId).maybeSingle(),
    sb.from("profiles").select("full_name, username").eq("id", actor.userId).maybeSingle(),
  ])
  const isCustomer = actor.role === "customer"
  const has = (code: string) => !isCustomer && (actor.isAdmin || permissions.has(code))

  return {
    actor,
    userFullName: ((profileRes.data?.full_name as string | null) || "").trim(),
    userUsername: ((profileRes.data?.username as string | null) || "").trim(),
    factoryName: ((factoryRes.data?.name as string | null) || "Nhà máy").trim(),
    permissions,
    viewer,
    departments: (deptRes.data || []) as ActiveDepartment[],
    canIsoView: has("iso.view"),
    canIsoLibrary: has("iso.view_library"),
    canIsoExpired: has("iso.view_het_hieu_luc"),
    canIsoFormsAll: has("iso.forms.view_all"),
    canIsoDistribute: has("iso.distribute"),
    canDocsView: has("documents.view"),
    canDocsDistribute: has("documents.distribute"),
    canMaintenanceView: has("maintenance.view"),
    canMaintenanceCost: has("maintenance.view_cost"),
    canMaintenanceViewAll: has("maintenance.view_all"),
    canMaintenanceQrLookup: has("maintenance.qr_lookup"),
    canInventoryView: has("inventory.view"),
    canInventoryAnalytics: has("inventory.analytics"),
    canInventoryDailyReport: has("inventory.daily_report"),
    canOutputView: has("output.view"),
    canStorageView: has("storage.view"),
    canProductView: has("product.view"),
    canWarehouseView: has("warehouse.view"),
    canQualityView: has("quality.view"),
    canExportView: has("export.view"),
    canDispatchView: has("dispatch.view"),
    canPurchaseView: has("purchase.view"),
    canPurchaseViewAll: has("purchase.view_all"),
    canProcessView: has("process.view"),
    canNormsView: has("norms.view"),
    canNormsReport: has("norms.report"),
    canAttendanceView: has("attendance.view"),
    canAttendanceAll: has("attendance.mark_all") || has("attendance.audit") || has("attendance.approve"),
    canKpiView: has("kpi.view"),
    canKpiViewAll: has("kpi.view_all") || has("kpi.evaluate"),
    canMapView: has("map.view"),
    canEudrView: has("eudr.view"),
    canNotesView: has("notes.view"),
  }
}
