"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  AlertTriangle,
  Archive,
  Bell,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileSpreadsheet,
  Loader2,
  Mic,
  MicOff,
  Minus,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react"
import { hasPermission, readCachedSessionUser, type SessionUser } from "@/lib/auth"
import { supabase } from "@/lib/supabase"
import { AiAssistantAvatar, assistantKindForUser, type AiAvatarKind } from "@/app/dashboard/_components/ai-assistant-avatar"
import { genderKind } from "@/app/dashboard/attendance/shift/_components/gender-icon"
import { authFetch } from "@/lib/auth-fetch"
import { fetchSecureUrl } from "@/app/dashboard/_components/secure-file-open"
import { DocCodePill } from "@/app/dashboard/_components/doc-ui/doc-code-pill"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import type {
  AssistantCard,
  AssistantChatMessage,
  AssistantDownloadAction,
  AssistantExcelAction,
  AssistantHistoryTurn,
  AssistantModule,
  AssistantQuickAction,
  DocAssistantResponse,
} from "@/lib/ai/doc-assistant-types"

// Khai báo nhẹ cho Web Speech API (không có sẵn trong lib.dom.d.ts ở mọi cấu hình TS)
type BrowserSpeechRecognitionEvent = {
  results: {
    length: number
    [index: number]: {
      isFinal: boolean
      0: { transcript: string }
    }
  }
}

type BrowserSpeechRecognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null
  onerror: ((ev: { error?: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor
    webkitSpeechRecognition?: SpeechRecognitionCtor
  }
  return w.SpeechRecognition || w.webkitSpeechRecognition || null
}

function isDetailRoute(pathname: string): boolean {
  if (/^\/dashboard\/iso\/documents\/[^/]+$/.test(pathname) && !pathname.endsWith("/new")) return true
  if (/^\/dashboard\/iso\/forms\/he-thong\/[^/]+$/.test(pathname)) return true
  if (/^\/dashboard\/iso\/forms\/[^/]+$/.test(pathname) && !pathname.endsWith("/new")) return true
  if (/^\/dashboard\/documents\/[^/]+$/.test(pathname) && !pathname.endsWith("/new") && !pathname.endsWith("/my-tasks")) {
    return true
  }
  if (/^\/dashboard\/maintenance\/records\/[^/]+$/.test(pathname)) return true
  if (/^\/dashboard\/inventory\/document\/[^/]+\/[^/]+$/.test(pathname)) return true
  if (/^\/dashboard\/purchase\/[^/]+$/.test(pathname) && !pathname.endsWith("/new")) return true
  return false
}

export function resolveAssistantModuleFromPath(pathname: string): AssistantModule | null {
  const p = pathname || ""
  if (p.startsWith("/dashboard/documents")) return "documents"
  if (p.startsWith("/dashboard/iso")) return "iso"
  if (p.startsWith("/dashboard/maintenance")) return "maintenance"
  if (p.startsWith("/dashboard/inventory")) return "inventory"
  if (p.startsWith("/dashboard/dispatch")) return "dispatch"
  if (p.startsWith("/dashboard/purchase")) return "purchase"
  if (p.startsWith("/dashboard/output")) return "output"
  if (p.startsWith("/dashboard/storage")) return "storage"
  if (p.startsWith("/dashboard/quality")) return "quality"
  if (p.startsWith("/dashboard/process")) return "process"
  if (p.startsWith("/dashboard/norms")) return "norms"
  if (p.startsWith("/dashboard/attendance")) return "attendance"
  if (p.startsWith("/dashboard/kpi")) return "kpi"
  if (p.startsWith("/dashboard/eudr") || p.startsWith("/dashboard/map")) return "eudr"
  if (p.startsWith("/dashboard/notes")) return "notes"
  if (p.startsWith("/dashboard/warehouse")) return "warehouse"
  if (p.startsWith("/dashboard/export")) return "export"
  if (p.startsWith("/dashboard/product")) return "product"
  return null
}

const ASSISTANT_MODULE_ORDER: Array<{
  module: AssistantModule
  shortLabel: string
  check: (user: SessionUser) => boolean
}> = [
  { module: "product", shortLabel: "Thành phẩm", check: (u) => hasPermission(u, "product.view") },
  { module: "attendance", shortLabel: "Chấm công", check: (u) => hasPermission(u, "attendance.view") },
  { module: "output", shortLabel: "Sản lượng", check: (u) => hasPermission(u, "output.view") },
  { module: "storage", shortLabel: "Kho nguyên liệu", check: (u) => hasPermission(u, "storage.view") },
  { module: "warehouse", shortLabel: "Kho thành phẩm", check: (u) => hasPermission(u, "warehouse.view") },
  { module: "quality", shortLabel: "Chất lượng", check: (u) => hasPermission(u, "quality.view") },
  { module: "export", shortLabel: "Xuất hàng", check: (u) => hasPermission(u, "export.view") },
  { module: "dispatch", shortLabel: "Điều xe", check: (u) => hasPermission(u, "dispatch.view") },
  { module: "inventory", shortLabel: "Quản lý kho", check: (u) => hasPermission(u, "inventory.view") },
  {
    module: "maintenance",
    shortLabel: "Bảo trì",
    check: (u) => hasPermission(u, "maintenance.view") || hasPermission(u, "maintenance.qr_lookup"),
  },
  { module: "purchase", shortLabel: "Mua vật tư", check: (u) => hasPermission(u, "purchase.view") },
  { module: "process", shortLabel: "Kiểm soát quá trình", check: (u) => hasPermission(u, "process.view") },
  { module: "norms", shortLabel: "Định mức KTKT", check: (u) => hasPermission(u, "norms.view") },
  { module: "kpi", shortLabel: "Công việc & KPI", check: (u) => hasPermission(u, "kpi.view") },
  { module: "iso", shortLabel: "ISO", check: (u) => hasPermission(u, "iso.view") },
  { module: "documents", shortLabel: "Văn bản", check: (u) => hasPermission(u, "documents.view") },
  { module: "notes", shortLabel: "Ghi chú", check: (u) => hasPermission(u, "notes.view") },
  {
    module: "eudr",
    shortLabel: "Bản đồ lô & EUDR",
    check: (u) => hasPermission(u, "map.view") || hasPermission(u, "eudr.view"),
  },
]

export const MODULE_SHORT_LABELS: Record<AssistantModule, string> = Object.fromEntries(
  ASSISTANT_MODULE_ORDER.map((m) => [m.module, m.shortLabel]),
) as Record<AssistantModule, string>

export function getAllowedAssistantModules(user: SessionUser | null | undefined): AssistantModule[] {
  if (!user || user.role === "customer") return []
  if (user.role === "admin") return ASSISTANT_MODULE_ORDER.map((m) => m.module)
  return ASSISTANT_MODULE_ORDER.filter((m) => m.check(user)).map((m) => m.module)
}

const AI_SUPPORTED_PERMISSIONS = [
  "iso.view",
  "documents.view",
  "maintenance.view",
  "maintenance.qr_lookup",
  "inventory.view",
  "output.view",
  "storage.view",
  "product.view",
  "warehouse.view",
  "export.view",
  "dispatch.view",
  "purchase.view",
  "quality.view",
  "process.view",
  "norms.view",
  "attendance.view",
  "kpi.view",
  "notes.view",
  "map.view",
  "eudr.view",
] as const

export function canUserUseErpAiAssistant(user: SessionUser | null | undefined): boolean {
  if (!user || user.role === "customer") return false
  if (user.role === "admin") return true
  return AI_SUPPORTED_PERMISSIONS.some((code) => hasPermission(user, code))
}

const MODULE_LABELS: Record<AssistantModule, string> = {
  iso: "Module ISO",
  documents: "Module Văn bản",
  maintenance: "Module Bảo trì",
  inventory: "Module Quản lý kho",
  output: "Module Sản lượng",
  storage: "Module Kho nguyên liệu",
  product: "Module Thành phẩm",
  warehouse: "Module Kho thành phẩm",
  export: "Module Xuất hàng",
  dispatch: "Module Điều xe",
  purchase: "Module Đề nghị mua vật tư",
  quality: "Module Chất lượng",
  process: "Module Kiểm soát quá trình",
  norms: "Module Định mức KTKT",
  attendance: "Module Chấm công",
  kpi: "Module Công việc & KPI",
  eudr: "Module Bản đồ lô & EUDR",
  notes: "Module Ghi chú nhanh",
}

const MODULE_PROMPT_CHIPS: Record<AssistantModule, string[]> = {
  iso: [
    "Tìm biểu mẫu để khắc phục điểm không phù hợp của đánh giá ISO",
    "Tất cả mẫu F11 tháng này và tải ZIP về máy",
    "Có bao nhiêu tài liệu NMCB đang hết hiệu lực?",
    "Tài liệu phân phối cho tôi mà tôi chưa xem",
  ],
  documents: [
    "Các văn bản nội bộ đã phê duyệt trong quý này",
    "Văn bản phân phối cho tôi mà tôi chưa xem",
    "Văn bản nội bộ đang chờ tôi ký hoặc phê duyệt",
    "Tải ZIP các văn bản đã phê duyệt tháng này",
  ],
  maintenance: [
    "Tạo file tổng hợp vật tư sửa chữa cho máy cán 3 trục 1 mã MC-3T1 năm nay",
    "Danh sách biên bản bảo trì đang chờ duyệt trong tháng này",
    "Tổng hợp chi phí bảo trì theo bộ phận tháng này và xuất Excel",
    "Thống kê các biên bản sửa chữa lớn trong quý này",
  ],
  inventory: [
    "Tổng hợp dầu sử dụng cho xe xúc sản xuất năm 2026 và xuất Excel",
    "Kiểm tra các vật tư đang tồn dưới định mức tối thiểu",
    "Liệt kê các lô hóa chất sắp hết hạn trong 60 ngày tới",
    "Danh sách phiếu xuất kho đang chờ duyệt",
  ],
  output: [
    "Sản lượng mủ đông chén hôm nay là bao nhiêu?",
    "Tổng hợp sản lượng 5 loại mủ tháng này theo đội và xuất Excel",
    "Sản lượng mủ nước tuần này và DRC bình quân là bao nhiêu?",
    "Thống kê sản lượng thu mua (TM) trong tháng này",
  ],
  storage: [
    "Danh sách ngăn nguyên liệu đang chờ sản xuất và đang sản xuất",
    "Tồn nguyên liệu các hồ mủ nước hiện tại là bao nhiêu?",
    "Đối chiếu tỷ lệ thành phẩm / nguyên liệu khô các ngăn đang sản xuất",
    "Xuất Excel bảng tồn kho nguyên liệu hiện tại",
  ],
  product: [
    "Tổng hợp lô thành phẩm tháng này theo chủng loại và xuất Excel",
    "Các lô thành phẩm đã hoàn thành nhưng chưa có KQKN",
    "Thống kê thành phẩm CSR10 sản xuất trong tuần này",
    "Truy xuất nguồn gốc 360 độ lô thành phẩm theo mã lô",
  ],
  warehouse: [
    "Tồn kho thành phẩm hiện tại theo chủng loại và xuất Excel",
    "Kho thành phẩm 1 đang tồn bao nhiêu tấn?",
    "Kiểm tra tồn kho thành phẩm CSR10 và CSR20 hiện tại",
    "Danh sách lô đang xếp trong Kho thành phẩm 2",
  ],
  export: [
    "Tổng hợp đơn hàng xuất kho tháng này theo khách hàng và xuất Excel",
    "Các đơn hàng xuất kho đang chờ phê duyệt",
    "Tổng sản lượng CSR10 đã xuất trong quý này là bao nhiêu tấn?",
    "Danh sách đơn hàng xuất kho trong tuần này",
  ],
  dispatch: [
    "Hôm nay có bao nhiêu chuyến xe điều đi nhận mủ và còn chuyến nào chưa có sản lượng?",
    "Tổng hợp kế hoạch điều xe tuần này theo xe, tài xế và xuất Excel",
    "Danh sách các phiếu điều xe đang chờ phê duyệt",
    "Tra cứu danh sách xe vận chuyển và tài xế đang phụ trách",
  ],
  purchase: [
    "Liệt kê các đề nghị mua vật tư đang mua nhưng chưa giao đủ hàng và xuất Excel",
    "Các phiếu đề nghị mua vật tư đang chờ ký duyệt trong tháng này",
    "Danh sách đề nghị mua vật tư của tôi chưa hoàn tất",
    "Vật tư mua ngoài nào đang thiếu làm chậm biên bản bảo trì?",
  ],
  quality: [
    "Tháng này tỷ lệ kiểm nghiệm đạt CSR10 là bao nhiêu phần trăm?",
    "Chỉ tiêu kiểm nghiệm nào bị rớt nhiều nhất trong quý này?",
    "Tra cứu chi tiết các chỉ tiêu kiểm nghiệm của lô gần nhất",
    "Tổng hợp kết quả kiểm nghiệm tháng này theo chủng loại và xuất Excel",
  ],
  process: [
    "Kiểm tra các điểm đo kiểm soát quá trình vượt ngưỡng chuẩn tuần này",
    "Tổng hợp nhật ký đo sấy dây chuyền Mủ tạp trong tháng này",
    "Các thông số kiểm soát quá trình chuẩn đang áp dụng là gì?",
    "Xuất Excel bảng đo kiểm soát quá trình tuần này",
  ],
  norms: [
    "So sánh định mức và tiêu hao thực tế Acid Formic tháng này",
    "Đối chiếu định mức dầu DO và tiêu hao thực tế quý này và xuất Excel",
    "Hạng mục vật tư nào đang vượt định mức KTKT tháng này?",
    "Xem khung định mức KTKT đang áp dụng hiện tại",
  ],
  attendance: [
    "Tháng này tôi đi làm bao nhiêu công và có bao nhiêu ca đêm?",
    "Tôi còn lại bao nhiêu ngày phép năm và phép thưởng?",
    "Tổng hợp chấm công của tôi tháng trước",
    "Kiểm tra lịch sử nghỉ phép của tôi năm nay",
  ],
  kpi: [
    "Những công việc KPI nào của tôi đang quá hạn trong tuần này?",
    "Điểm KPI tháng trước của tôi là bao nhiêu?",
    "Danh sách công việc KPI đang thực hiện và chờ nghiệm thu của tôi",
    "Tổng hợp tiến độ công việc KPI tháng này và xuất Excel",
  ],
  eudr: [
    "Thống kê tổng số lô vườn và tổng diện tích cao su theo từng đội",
    "Tra cứu thông tin giống, năm trồng và số cây của các lô Đội 1",
    "Truy xuất chuỗi EUDR cho đơn hàng xuất khẩu gần nhất",
    "Xuất Excel danh sách lô vườn theo đội và năm trồng",
  ],
  notes: [
    "Tìm các ghi chú vận hành của tôi trong tuần này",
    "Liệt kê các ghi chú được chia sẻ với tôi gần đây",
    "Tìm ghi chú liên quan đến bảo trì hoặc dây chuyền",
    "Xem tất cả ghi chú nhanh trong tháng này",
  ],
}

function getPromptChipsForModule(mod: AssistantModule, user: SessionUser | null | undefined): string[] {
  const base = [...(MODULE_PROMPT_CHIPS[mod] || [])]
  const isAdmin = user?.role === "admin"
  if (mod === "product" && !isAdmin && !hasPermission(user, "quality.view")) {
    return base.map((c) =>
      c.includes("KQKN") ? "Tổng sản lượng thành phẩm tuần này theo dây chuyền và số kiện" : c,
    )
  }
  if (mod === "eudr" && !isAdmin && (!hasPermission(user, "eudr.view") || !hasPermission(user, "export.view"))) {
    return base.map((c) =>
      c.includes("đơn hàng xuất khẩu") ? "Kiểm tra danh sách lô vườn cao su đang khai thác và diện tích theo đội" : c,
    )
  }
  if (mod === "maintenance" && !isAdmin && !hasPermission(user, "maintenance.view_cost")) {
    return base.map((c) =>
      c.includes("chi phí bảo trì") ? "Thống kê số lượt sửa chữa theo thiết bị trong tháng này và xuất Excel" : c,
    )
  }
  return base
}

/** Làm sạch câu trả lời để đọc giọng nói tiếng Việt nhanh, tự nhiên, không đọc ký hiệu Markdown. */
function prepareSpeechText(raw: string): string {
  const cleaned = (raw || "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[*_`#>~|]+/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s*·\s*/g, ", ")
    .replace(/\n+/g, ". ")
    .replace(/\bkg\b/gi, "ki lô gam")
    .replace(/\bDRC\b/g, "đê rờ xê")
    .replace(/\s+/g, " ")
    .trim()

  if (cleaned.length <= 420) return cleaned
  const cut = cleaned.slice(0, 420)
  const lastSentence = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "))
  return lastSentence > 180 ? cut.slice(0, lastSentence + 1) : `${cut}...`
}

// Tên giọng đọc vi-VN hay gặp (Edge / Windows / Chrome / iOS) — chỉ để ưu tiên đúng giới tính trợ lý, không có thì giữ mặc định.
const VI_FEMALE_VOICE = /hoaimy|hoài my|linh|an\b|female|nữ|woman/i
const VI_MALE_VOICE = /namminh|nam minh|minh|male|nam\b|man\b/i

function pickVietnameseVoice(prefer?: "nam" | "nu"): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null
  const voices = window.speechSynthesis.getVoices() || []
  const viVoices = voices.filter((v) => (v.lang || "").toLowerCase().startsWith("vi"))
  if (viVoices.length === 0) return null
  if (prefer) {
    const re = prefer === "nu" ? VI_FEMALE_VOICE : VI_MALE_VOICE
    const hit = viVoices.find((v) => re.test(v.name) && !(prefer === "nu" ? VI_MALE_VOICE : VI_FEMALE_VOICE).test(v.name))
    if (hit) return hit
  }
  return (
    viVoices.find((v) => /google|hoaimy|linh|natural|online/i.test(v.name)) ||
    viVoices.find((v) => v.localService) ||
    viVoices[0]
  )
}

type ZipJobState = {
  status: "running" | "done" | "error"
  done: number
  total: number
  succeeded: number
  errorSummary?: string | null
}

type ExcelJobState = {
  status: "running" | "done" | "error"
  errorMessage?: string | null
}

type RemindState = {
  status: "sending" | "sent" | "error"
  message?: string
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : ""
      const idx = dataUrl.indexOf(",")
      resolve(idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl)
    }
    reader.onerror = () => reject(new Error("Không đọc được dữ liệu âm thanh"))
    reader.readAsDataURL(blob)
  })
}

const LEGACY_SHARED_SESSION_KEYS = ["erp_ai_chat_session_v1", "erp_ai_avatar_kind"] as const
const LEGACY_SHARED_LOCAL_KEYS = ["erp_ai_fab_pos", "erp_ai_fab_collapsed", "erp_ai_auto_speak"] as const

const chatSessionKey = (uid: string) => `erp_ai_chat_session_v2:${uid}`
const avatarKindKey = (uid: string) => `erp_ai_avatar_kind_v2:${uid}`
const fabPosKey = (uid: string) => `erp_ai_fab_pos_v2:${uid}`
const fabCollapsedKey = (uid: string) => `erp_ai_fab_collapsed_v2:${uid}`
const autoSpeakKey = (uid: string) => `erp_ai_auto_speak_v2:${uid}`

// ── Nút tròn kéo được (2026-12-12) ──
type FabPos = { x: number; y: number }
// 2026-12-13 — kéo tự do 2 chiều (bỏ hít mép), lề 16px theo khung nhìn thật (không tính thanh cuộn), thu gọn sát mép.
const FAB_SIZE = 52
const FAB_MARGIN = 16
const FAB_TOP_RESERVED = 64 // chừa header dashboard
const FAB_DRAG_THRESHOLD = 5
const FAB_BLUE = "#2563EB"

/** Bề rộng / cao khung nhìn KHÔNG gồm thanh cuộn (window.innerWidth gồm thanh cuộn ⇒ nút lẹm mép phải). */
function viewportSize(): { w: number; h: number } {
  const de = document.documentElement
  const vv = window.visualViewport
  return { w: de.clientWidth || window.innerWidth, h: vv?.height || de.clientHeight || window.innerHeight }
}

function clampFabPos(p: FabPos): FabPos {
  if (typeof window === "undefined") return p
  const { w, h } = viewportSize()
  const maxX = w - FAB_SIZE - FAB_MARGIN
  const maxY = h - FAB_SIZE - FAB_MARGIN
  return {
    x: Math.min(Math.max(FAB_MARGIN, p.x), Math.max(FAB_MARGIN, maxX)),
    y: Math.min(Math.max(FAB_TOP_RESERVED, p.y), Math.max(FAB_TOP_RESERVED, maxY)),
  }
}

/** Nút đang ở nửa trái màn hình (thu gọn về mép trái, tooltip / khung chat bên phải). */
function fabOnLeftHalf(p: FabPos | null): boolean {
  if (!p || typeof window === "undefined") return false
  return p.x + FAB_SIZE / 2 < viewportSize().w / 2
}

function loadFabPos(uid: string): FabPos | null {
  if (!uid) return null
  try {
    const raw = localStorage.getItem(fabPosKey(uid))
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<FabPos>
    if (typeof v.x !== "number" || typeof v.y !== "number" || !Number.isFinite(v.x) || !Number.isFinite(v.y)) return null
    return clampFabPos({ x: v.x, y: v.y })
  } catch {
    return null
  }
}

function saveFabPos(uid: string, p: FabPos) {
  if (!uid) return
  try {
    localStorage.setItem(fabPosKey(uid), JSON.stringify(p))
  } catch {
    // WebView chặn storage ⇒ bỏ qua
  }
}

/** Giới tính trợ lý = ngược giới tính người đăng nhập (maintenance_staff.gioi_tinh theo profile_id); lỗi / chưa khai ⇒ nữ. */
async function loadAssistantKind(user: SessionUser | null | undefined): Promise<AiAvatarKind> {
  if (!user?.id) return "nu"
  try {
    const cached = sessionStorage.getItem(avatarKindKey(user.id))
    if (cached === "nam" || cached === "nu") return cached
  } catch {
    // ignore
  }
  try {
    const { data } = await supabase.from("maintenance_staff").select("gioi_tinh").eq("profile_id", user.id).limit(1)
    const g = (data?.[0] as { gioi_tinh?: string | null } | undefined)?.gioi_tinh
    const kind = assistantKindForUser(genderKind(g))
    try {
      sessionStorage.setItem(avatarKindKey(user.id), kind)
    } catch {
      // ignore
    }
    return kind
  } catch {
    return "nu"
  }
}

export function DocAiAssistant({
  module: moduleProp,
  user: userProp,
}: {
  module?: AssistantModule
  user?: SessionUser | null
}) {
  const pathname = usePathname() || ""
  const effectiveUser = userProp ?? readCachedSessionUser()
  const userId = effectiveUser?.id || ""
  const allowedModules = useMemo(() => getAllowedAssistantModules(effectiveUser), [effectiveUser])
  const routeModule = resolveAssistantModuleFromPath(pathname)
  const [selectedModule, setSelectedModule] = useState<AssistantModule | null>(null)

  useEffect(() => {
    setSelectedModule(null)
  }, [pathname, userId])

  const activeModule: AssistantModule = useMemo(() => {
    if (moduleProp && allowedModules.includes(moduleProp)) return moduleProp
    if (selectedModule && allowedModules.includes(selectedModule)) return selectedModule
    if (routeModule && allowedModules.includes(routeModule)) return routeModule
    return allowedModules[0] || "eudr"
  }, [moduleProp, selectedModule, routeModule, allowedModules])

  const elevatedMobile = isDetailRoute(pathname)

  const [open, setOpen] = useState(false)

  // ── 2026-12-12: nút tròn KÉO ĐƯỢC (không che nút thao tác) + avatar giới tính ngược người dùng ──
  const [avatarKind, setAvatarKind] = useState<AiAvatarKind>("nu")
  const avatarKindRef = useRef<AiAvatarKind>("nu")
  avatarKindRef.current = avatarKind
  const [fabPos, setFabPos] = useState<FabPos | null>(null)
  const [fabDragging, setFabDragging] = useState(false)
  const [fabCollapsed, setFabCollapsed] = useState(false)
  const fabRef = useRef<HTMLButtonElement>(null)
  const dragRef = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null)

  useEffect(() => {
    const onResize = () => setFabPos((p) => (p ? clampFabPos(p) : p))
    const onExternalOpen = () => setOpen(true)
    window.addEventListener("resize", onResize)
    window.addEventListener("orientationchange", onResize)
    window.addEventListener("erp-ai:open", onExternalOpen)
    return () => {
      window.removeEventListener("resize", onResize)
      window.removeEventListener("orientationchange", onResize)
      window.removeEventListener("erp-ai:open", onExternalOpen)
    }
  }, [])

  useEffect(() => {
    let alive = true
    void (async () => {
      const kind = await loadAssistantKind(effectiveUser)
      if (alive) setAvatarKind(kind)
    })()
    return () => {
      alive = false
    }
  }, [effectiveUser])

  const onFabPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    dragRef.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: rect.left, oy: rect.top, moved: false }
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // ignore
    }
  }
  const onFabPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current
    if (!d || d.id !== e.pointerId) return
    const dx = e.clientX - d.sx
    const dy = e.clientY - d.sy
    if (!d.moved && Math.hypot(dx, dy) < FAB_DRAG_THRESHOLD) return
    if (!d.moved) {
      d.moved = true
      setFabDragging(true)
    }
    setFabPos(clampFabPos({ x: d.ox + dx, y: d.oy + dy }))
  }
  const onFabPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current
    if (!d || d.id !== e.pointerId) return
    dragRef.current = null
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
    if (d.moved) {
      // Thả ra ⇒ đứng YÊN đúng chỗ thả (đã kẹp lề 16px), lưu vị trí cho lần sau.
      setFabDragging(false)
      setFabPos((p) => {
        if (p && userId) saveFabPos(userId, p)
        return p
      })
      return
    }
    setOpen(true)
  }
  const setCollapsed = (v: boolean) => {
    setFabCollapsed(v)
    if (!userId) return
    try {
      localStorage.setItem(fabCollapsedKey(userId), v ? "1" : "0")
    } catch {
      // ignore
    }
  }
  const onFabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault()
      setOpen(true)
    }
  }
  /** Khung chat mở về phía mép nút đang đứng (máy tính). */
  const panelOnLeft = fabOnLeftHalf(fabPos)

  const [messages, setMessages] = useState<AssistantChatMessage[]>([])
  const [input, setInput] = useState("")
  const [sending, setSending] = useState(false)
  const hydratedUserIdRef = useRef<string | null>(null)

  // Voice states (STT + TTS trả lời nhanh bằng giọng nói)
  const [speechSupported, setSpeechSupported] = useState(false)
  const [ttsSupported, setTtsSupported] = useState(false)
  const [autoSpeakOnVoice, setAutoSpeakOnVoice] = useState(true)
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null)
  const [useGeminiAudio, setUseGeminiAudio] = useState(false)
  const [autoSendVoice, setAutoSendVoice] = useState(true)
  const [listening, setListening] = useState(false)
  const [recordingSec, setRecordingSec] = useState(0)
  const [interimTranscript, setInterimTranscript] = useState("")
  const [voiceError, setVoiceError] = useState<string | null>(null)

  // Auto-ZIP, Auto-Excel & Remind state theo message/action key
  const [zipJobs, setZipJobs] = useState<Record<string, ZipJobState>>({})
  const [excelJobs, setExcelJobs] = useState<Record<string, ExcelJobState>>({})
  const [remindStates, setRemindStates] = useState<Record<string, RemindState>>({})

  const autoDownloadedIdsRef = useRef<Set<string>>(new Set())
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null)
  const silenceTimerRef = useRef<number | null>(null)
  const speechTranscriptRef = useRef("")
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const mediaChunksRef = useRef<Blob[]>([])
  const mediaTimerRef = useRef<number | null>(null)
  const mediaStopTimeoutRef = useRef<number | null>(null)

  const promptChips = useMemo(
    () => getPromptChipsForModule(activeModule, effectiveUser),
    [activeModule, effectiveUser],
  )
  const displayName = (effectiveUser?.full_name || effectiveUser?.username || "").trim()
  const allowedModuleNamesText = useMemo(
    () => allowedModules.map((m) => MODULE_SHORT_LABELS[m]).join(", "),
    [allowedModules],
  )
  const supportsZipDownload =
    allowedModules.includes("iso") || allowedModules.includes("documents")

  const stopSpeaking = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel()
      } catch {
        // ignore
      }
    }
    setSpeakingMsgId(null)
  }, [])

  const speakMessage = useCallback(
    (msgId: string, rawText: string) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) return
      const spoken = prepareSpeechText(rawText)
      if (!spoken) return
      try {
        window.speechSynthesis.cancel()
        const utter = new SpeechSynthesisUtterance(spoken)
        utter.lang = "vi-VN"
        utter.rate = 1.12
        utter.pitch = 1
        const viVoice = pickVietnameseVoice(avatarKindRef.current)
        if (viVoice) utter.voice = viVoice
        utter.onstart = () => setSpeakingMsgId(msgId)
        utter.onend = () => setSpeakingMsgId((cur) => (cur === msgId ? null : cur))
        utter.onerror = () => setSpeakingMsgId((cur) => (cur === msgId ? null : cur))
        setSpeakingMsgId(msgId)
        window.speechSynthesis.speak(utter)
      } catch {
        setSpeakingMsgId(null)
      }
    },
    [],
  )

  const toggleAutoSpeak = useCallback(() => {
    setAutoSpeakOnVoice((prev) => {
      const next = !prev
      if (!next) stopSpeaking()
      try {
        if (userId) localStorage.setItem(autoSpeakKey(userId), next ? "1" : "0")
      } catch {
        // ignore
      }
      return next
    })
  }, [stopSpeaking, userId])

  useEffect(() => {
    let alive = true
    void Promise.resolve().then(() => {
      if (!alive) return
      const supported = Boolean(getSpeechRecognitionCtor())
      setSpeechSupported(supported)
      if (!supported) setUseGeminiAudio(true)

      const hasTts = typeof window !== "undefined" && "speechSynthesis" in window
      setTtsSupported(hasTts)
      if (hasTts) {
        // Kích hoạt nạp danh sách voice trình duyệt sớm
        try {
          window.speechSynthesis.getVoices()
        } catch {
          // ignore
        }
      }
      // Dọn các key cũ dùng chung giữa nhiều tài khoản để tránh rò rỉ lịch sử chat.
      try {
        for (const k of LEGACY_SHARED_SESSION_KEYS) sessionStorage.removeItem(k)
        for (const k of LEGACY_SHARED_LOCAL_KEYS) localStorage.removeItem(k)
      } catch {
        // ignore
      }
    })
    return () => {
      alive = false
    }
  }, [])

  // Nạp lại toàn bộ phiên chat, vị trí nút AI và cài đặt giọng nói theo đúng userId đang đăng nhập.
  useEffect(() => {
    hydratedUserIdRef.current = null
    stopSpeaking()
    setMessages([])
    setInput("")
    setZipJobs({})
    setExcelJobs({})
    setRemindStates({})
    autoDownloadedIdsRef.current.clear()

    if (!userId) {
      setFabPos(null)
      setFabCollapsed(false)
      setAutoSpeakOnVoice(true)
      hydratedUserIdRef.current = ""
      return
    }

    setFabPos(loadFabPos(userId))
    try {
      setFabCollapsed(localStorage.getItem(fabCollapsedKey(userId)) === "1")
    } catch {
      setFabCollapsed(false)
    }
    try {
      const savedSpeak = localStorage.getItem(autoSpeakKey(userId))
      setAutoSpeakOnVoice(savedSpeak !== "0")
    } catch {
      setAutoSpeakOnVoice(true)
    }
    try {
      const rawSession = sessionStorage.getItem(chatSessionKey(userId))
      if (rawSession) {
        const parsed = JSON.parse(rawSession) as {
          messages?: AssistantChatMessage[]
          input?: string
        }
        if (Array.isArray(parsed.messages) && parsed.messages.length > 0) {
          setMessages(parsed.messages.slice(-30))
        }
        if (typeof parsed.input === "string" && parsed.input) {
          setInput(parsed.input)
        }
      }
    } catch {
      // ignore
    } finally {
      hydratedUserIdRef.current = userId
    }
  }, [stopSpeaking, userId])

  // Lưu hội thoại & câu đang gõ theo đúng userId vào sessionStorage để đổi trang không mất dữ liệu
  useEffect(() => {
    if (!userId || hydratedUserIdRef.current !== userId) return
    try {
      const key = chatSessionKey(userId)
      if (messages.length === 0 && !input) {
        sessionStorage.removeItem(key)
      } else {
        sessionStorage.setItem(
          key,
          JSON.stringify({
            messages: messages.slice(-30),
            input,
          }),
        )
      }
    } catch {
      // ignore quota errors
    }
  }, [messages, input, userId])

  useEffect(() => {
    if (open) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
    }
  }, [messages, open, sending])

  const stopVoiceCapture = useCallback(() => {
    if (silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current)
      silenceTimerRef.current = null
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop()
      } catch {
        // ignore
      }
      recognitionRef.current = null
    }
    if (mediaTimerRef.current) {
      window.clearInterval(mediaTimerRef.current)
      mediaTimerRef.current = null
    }
    if (mediaStopTimeoutRef.current) {
      window.clearTimeout(mediaStopTimeoutRef.current)
      mediaStopTimeoutRef.current = null
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop()
      } catch {
        // ignore
      }
    }
    setListening(false)
    setInterimTranscript("")
    setRecordingSec(0)
  }, [])

  useEffect(() => {
    return () => {
      stopVoiceCapture()
      stopSpeaking()
    }
  }, [stopSpeaking, stopVoiceCapture])

  // ─── ZIP Download Engine (PA2: tự chạy ngay khi nhận kết quả ≤ 200 file) ────
  const runZipDownload = useCallback(async (msgId: string, action: AssistantDownloadAction) => {
    if (!action.items || action.items.length === 0) return
    const total = action.items.length
    setZipJobs((prev) => ({
      ...prev,
      [msgId]: { status: "running", done: 0, total, succeeded: 0, errorSummary: null },
    }))

    try {
      const { default: JSZip } = await import("jszip")
      const zip = new JSZip()
      const usedPaths = new Set<string>()
      const errors: string[] = []
      let succeeded = 0

      for (let i = 0; i < total; i++) {
        const item = action.items[i]
        setZipJobs((prev) => ({
          ...prev,
          [msgId]: { status: "running", done: i + 1, total, succeeded, errorSummary: null },
        }))
        const resUrl = await fetchSecureUrl(item.fileUrlEndpoint)
        if (!resUrl.ok) {
          errors.push(`${item.fileBaseName}: ${resUrl.error}`)
          continue
        }
        try {
          const resp = await fetch(resUrl.url)
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
          const ext = (
            new URL(resUrl.url, window.location.origin).pathname.match(/\.([a-z0-9]{2,5})$/i)?.[1] || "pdf"
          ).toLowerCase()
          const folder = (item.folderName || "Khac").replace(/[\\/:*?"<>|]+/g, "-").trim()
          const base = (item.fileBaseName || item.id).replace(/[\\/:*?"<>|]+/g, "-").trim()
          let zipPath = `${folder}/${base}.${ext}`
          let n = 2
          while (usedPaths.has(zipPath)) {
            zipPath = `${folder}/${base} (${n++}).${ext}`
          }
          usedPaths.add(zipPath)
          zip.file(zipPath, await resp.blob())
          succeeded++
        } catch (err) {
          errors.push(`${item.fileBaseName}: ${err instanceof Error ? err.message : "lỗi tải"}`)
        }
      }

      if (succeeded === 0) {
        setZipJobs((prev) => ({
          ...prev,
          [msgId]: {
            status: "error",
            done: total,
            total,
            succeeded: 0,
            errorSummary: errors[0] || "Không tải được tệp nào.",
          },
        }))
        return
      }

      const blob = await zip.generateAsync({ type: "blob" })
      const a = document.createElement("a")
      a.href = URL.createObjectURL(blob)
      a.download = action.suggestedFileName || `Tai_lieu_AI_${new Date().toISOString().slice(0, 10)}.zip`
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000)

      setZipJobs((prev) => ({
        ...prev,
        [msgId]: {
          status: "done",
          done: total,
          total,
          succeeded,
          errorSummary: errors.length > 0 ? `${errors.length} file không tải được` : null,
        },
      }))
    } catch (err) {
      setZipJobs((prev) => ({
        ...prev,
        [msgId]: {
          status: "error",
          done: 0,
          total,
          succeeded: 0,
          errorSummary: err instanceof Error ? err.message : "Lỗi nén file ZIP",
        },
      }))
    }
  }, [])

  // ─── Excel Download Engine (POST /api/ai/export-excel) ─────────────────────
  const runExcelDownload = useCallback(async (msgId: string, action: AssistantExcelAction) => {
    if (!action.exportToken) return
    setExcelJobs((prev) => ({ ...prev, [msgId]: { status: "running", errorMessage: null } }))
    try {
      const res = await authFetch("/api/ai/export-excel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exportToken: action.exportToken }),
      })
      if (!res.ok) {
        let errMsg = `Lỗi xuất Excel (${res.status})`
        try {
          const j = (await res.json()) as { error?: string }
          if (j.error) errMsg = j.error
        } catch {
          // ignore
        }
        throw new Error(errMsg)
      }
      const blob = await res.blob()
      const a = document.createElement("a")
      a.href = URL.createObjectURL(blob)
      a.download = action.fileName || `Bao_cao_AI_${new Date().toISOString().slice(0, 10)}.xlsx`
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
      setExcelJobs((prev) => ({ ...prev, [msgId]: { status: "done", errorMessage: null } }))
    } catch (err) {
      setExcelJobs((prev) => ({
        ...prev,
        [msgId]: {
          status: "error",
          errorMessage: err instanceof Error ? err.message : "Không tạo được file Excel.",
        },
      }))
    }
  }, [])

  // ─── Gửi câu hỏi (Text hoặc Audio Base64) lên /api/ai/doc-assistant ─────────
  const submitQuery = useCallback(
    async (opts: { text?: string; audioBase64?: string; audioMimeType?: string; viaVoice?: boolean }) => {
      const cleanText = (opts.text || "").trim()
      if (!cleanText && !opts.audioBase64) return
      if (sending) return

      setVoiceError(null)
      stopSpeaking()
      const userMsgId = `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      const userBubbleText = cleanText || "🎤 Đã gửi yêu cầu bằng giọng nói..."

      const history: AssistantHistoryTurn[] = messages
        .filter((m) => !m.isError)
        .slice(-6)
        .map((m) => ({ role: m.role, text: m.text }))

      setMessages((prev) => [
        ...prev,
        {
          id: userMsgId,
          role: "user",
          text: userBubbleText,
          createdAt: Date.now(),
          viaVoice: opts.viaVoice,
        },
      ])
      if (cleanText) setInput("")
      setSending(true)

      try {
        const res = await authFetch("/api/ai/doc-assistant", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: cleanText || undefined,
            audioBase64: opts.audioBase64 || undefined,
            audioMimeType: opts.audioMimeType || undefined,
            history,
            context: { module: activeModule, pathname },
          }),
        })
        const json = (await res.json()) as DocAssistantResponse & { error?: string }
        if (!res.ok) {
          throw new Error(json.error || `Lỗi máy chủ (${res.status})`)
        }

        if (opts.audioBase64 && json.transcript) {
          setMessages((prev) =>
            prev.map((m) => (m.id === userMsgId ? { ...m, text: json.transcript || m.text } : m)),
          )
        }

        const aiMsgId = `a-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
        const aiMsg: AssistantChatMessage = {
          id: aiMsgId,
          role: "assistant",
          text: json.reply,
          createdAt: Date.now(),
          cards: json.cards || [],
          downloadAction: json.downloadAction || null,
          excelAction: json.excelAction || null,
          quickActions: json.quickActions || [],
          toolsUsed: json.toolsUsed || [],
        }
        setMessages((prev) => [...prev, aiMsg])

        if (opts.viaVoice && autoSpeakOnVoice && ttsSupported && json.reply) {
          speakMessage(aiMsgId, json.reply)
        }

        if (
          json.downloadAction &&
          json.downloadAction.autoDownload &&
          json.downloadAction.items.length > 0 &&
          !autoDownloadedIdsRef.current.has(`zip:${aiMsgId}`)
        ) {
          autoDownloadedIdsRef.current.add(`zip:${aiMsgId}`)
          void runZipDownload(aiMsgId, json.downloadAction)
        }

        if (
          json.excelAction &&
          json.excelAction.autoDownload &&
          json.excelAction.exportToken &&
          !autoDownloadedIdsRef.current.has(`xlsx:${aiMsgId}`)
        ) {
          autoDownloadedIdsRef.current.add(`xlsx:${aiMsgId}`)
          void runExcelDownload(aiMsgId, json.excelAction)
        }
      } catch (err) {
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: "assistant",
            text: err instanceof Error ? err.message : "Không kết nối được tới Trợ lý AI.",
            createdAt: Date.now(),
            isError: true,
          },
        ])
      } finally {
        setSending(false)
      }
    },
    [activeModule, autoSpeakOnVoice, messages, pathname, runExcelDownload, runZipDownload, sending, speakMessage, stopSpeaking, ttsSupported],
  )

  // ─── Voice Lớp 1: Web Speech API (vi-VN) ───────────────────────────────────
  const startWebSpeech = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor) {
      setUseGeminiAudio(true)
      return
    }
    setVoiceError(null)
    speechTranscriptRef.current = ""
    setInterimTranscript("")

    const rec = new Ctor()
    rec.lang = "vi-VN"
    rec.continuous = true
    rec.interimResults = true
    recognitionRef.current = rec

    const scheduleAutoStop = () => {
      if (silenceTimerRef.current) window.clearTimeout(silenceTimerRef.current)
      silenceTimerRef.current = window.setTimeout(() => {
        try {
          rec.stop()
        } catch {
          // ignore
        }
      }, 1500)
    }

    rec.onresult = (ev) => {
      let full = ""
      for (let i = 0; i < ev.results.length; i++) {
        full += ev.results[i][0]?.transcript || ""
      }
      const trimmed = full.trim()
      speechTranscriptRef.current = trimmed
      setInterimTranscript(trimmed)
      scheduleAutoStop()
    }

    rec.onerror = (ev) => {
      const code = ev.error || ""
      if (code === "not-allowed" || code === "service-not-allowed") {
        setVoiceError("Trình duyệt chưa được cấp quyền Micro. Vui lòng cho phép truy cập Micro.")
      } else if (code !== "aborted" && code !== "no-speech") {
        setVoiceError("Không nhận diện được giọng nói. Bạn có thể chuyển sang chế độ Ghi âm AI.")
      }
      setListening(false)
    }

    rec.onend = () => {
      if (silenceTimerRef.current) {
        window.clearTimeout(silenceTimerRef.current)
        silenceTimerRef.current = null
      }
      recognitionRef.current = null
      setListening(false)
      const spoken = speechTranscriptRef.current.trim()
      setInterimTranscript("")
      if (!spoken) return
      if (autoSendVoice) {
        void submitQuery({ text: spoken, viaVoice: true })
      } else {
        setInput((prev) => (prev ? `${prev} ${spoken}` : spoken))
      }
    }

    try {
      setListening(true)
      rec.start()
    } catch {
      setListening(false)
      setVoiceError("Không khởi động được Micro trình duyệt.")
    }
  }, [autoSendVoice, submitQuery])

  // ─── Voice Lớp 2: MediaRecorder → Gemini Multimodal Audio ──────────────────
  const startGeminiAudioRecord = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setVoiceError("Thiết bị/trình duyệt này không hỗ trợ ghi âm Micro.")
      return
    }
    setVoiceError(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const preferredMime =
        typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
          ? "audio/webm;codecs=opus"
          : typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("audio/mp4")
            ? "audio/mp4"
            : "audio/webm"

      const recorder = new MediaRecorder(stream, preferredMime ? { mimeType: preferredMime } : undefined)
      mediaRecorderRef.current = recorder
      mediaChunksRef.current = []

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) mediaChunksRef.current.push(ev.data)
      }

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        if (mediaTimerRef.current) {
          window.clearInterval(mediaTimerRef.current)
          mediaTimerRef.current = null
        }
        if (mediaStopTimeoutRef.current) {
          window.clearTimeout(mediaStopTimeoutRef.current)
          mediaStopTimeoutRef.current = null
        }
        setListening(false)
        setRecordingSec(0)

        const blob = new Blob(mediaChunksRef.current, { type: recorder.mimeType || preferredMime || "audio/webm" })
        mediaChunksRef.current = []
        if (blob.size < 400) return
        if (blob.size > 2 * 1024 * 1024) {
          setVoiceError("Đoạn ghi âm vượt quá 2 MB. Vui lòng nói ngắn hơn 25 giây.")
          return
        }
        void blobToBase64(blob)
          .then((b64) =>
            submitQuery({
              audioBase64: b64,
              audioMimeType: blob.type || "audio/webm",
              viaVoice: true,
            }),
          )
          .catch(() => setVoiceError("Không xử lý được tệp ghi âm."))
      }

      recorder.start()
      setListening(true)
      setRecordingSec(0)
      mediaTimerRef.current = window.setInterval(() => {
        setRecordingSec((s) => s + 1)
      }, 1000)
      mediaStopTimeoutRef.current = window.setTimeout(() => {
        if (recorder.state !== "inactive") recorder.stop()
      }, 25_000)
    } catch {
      setVoiceError("Không truy cập được Micro. Vui lòng cấp quyền Micro cho trang web.")
      setListening(false)
    }
  }, [submitQuery])

  const handleMicToggle = () => {
    stopSpeaking()
    if (listening) {
      stopVoiceCapture()
      return
    }
    if (useGeminiAudio || !speechSupported) {
      void startGeminiAudioRecord()
    } else {
      startWebSpeech()
    }
  }

  // ─── Xác nhận 1 click gửi nhắc nhở chưa xem ────────────────────────────────
  const handleRemindAction = async (actionKey: string, action: Extract<AssistantQuickAction, { type: "remind" }>) => {
    if (remindStates[actionKey]?.status === "sending" || remindStates[actionKey]?.status === "sent") return
    setRemindStates((prev) => ({ ...prev, [actionKey]: { status: "sending" } }))
    try {
      const res = await authFetch(action.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipientIds: action.recipientIds }),
      })
      const json = (await res.json()) as { ok?: boolean; reminded?: number; message?: string; error?: string }
      if (!res.ok) throw new Error(json.error || "Không gửi được nhắc nhở")
      setRemindStates((prev) => ({
        ...prev,
        [actionKey]: {
          status: "sent",
          message:
            typeof json.reminded === "number"
              ? `Đã gửi nhắc nhở tới ${json.reminded} người chưa xem`
              : json.message || "Đã gửi nhắc nhở",
        },
      }))
    } catch (err) {
      setRemindStates((prev) => ({
        ...prev,
        [actionKey]: {
          status: "error",
          message: err instanceof Error ? err.message : "Lỗi gửi nhắc nhở",
        },
      }))
    }
  }

  const handleNavigateLink = useCallback((href: string) => {
    setOpen(false)
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("doc-ai:apply-query", { detail: { href } }))
    }
  }, [])

  const renderCard = (card: AssistantCard) => (
    <div key={card.id} className="mt-2.5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/90 px-3 py-2">
        <div className="min-w-0">
          <div className="truncate text-xs font-extrabold text-slate-800">{card.title}</div>
          {card.kpiLabel && <div className="text-[11px] font-bold text-brand-700">{card.kpiLabel}</div>}
        </div>
        <span className="shrink-0 rounded-full bg-brand-100 px-2 py-0.5 text-[11px] font-extrabold text-brand-800">
          {card.totalCount}
        </span>
      </div>

      {card.items.length > 0 && (
        <div className="divide-y divide-slate-100">
          {card.items.map((item) => {
            const inner = (
              <div className="flex items-start justify-between gap-2 px-3 py-2 transition-colors hover:bg-slate-50">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.code && <DocCodePill code={item.code} />}
                    {item.department && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">
                        {item.department}
                      </span>
                    )}
                    {item.date && <span className="text-[10.5px] font-medium text-slate-400">{item.date}</span>}
                  </div>
                  <div className="mt-0.5 line-clamp-2 text-xs font-semibold text-slate-800">{item.title}</div>
                  {item.subtitle && <div className="mt-0.5 text-[11px] text-slate-500">{item.subtitle}</div>}
                  {item.extraBadges && item.extraBadges.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {item.extraBadges.map((b, bIdx) => (
                        <StatusBadge key={bIdx} size="xs" label={b.label} tone={b.tone || "info"} />
                      ))}
                    </div>
                  )}
                </div>
                {item.statusLabel && (
                  <StatusBadge size="xs" label={item.statusLabel} tone={item.statusTone || "draft"} />
                )}
              </div>
            )
            return item.href ? (
              <Link key={item.id} href={item.href} onClick={() => handleNavigateLink(item.href!)} className="block">
                {inner}
              </Link>
            ) : (
              <div key={item.id}>{inner}</div>
            )
          })}
        </div>
      )}

      {card.moreHref && (
        <Link
          href={card.moreHref}
          onClick={() => handleNavigateLink(card.moreHref!)}
          className="flex items-center justify-center gap-1.5 border-t border-slate-100 bg-slate-50/70 px-3 py-2 text-xs font-bold text-brand-700 transition-colors hover:bg-brand-50"
        >
          <span>{card.moreLabel || `Xem tất cả (${card.totalCount})`}</span>
          <ExternalLink size={12} />
        </Link>
      )}
    </div>
  )

  const renderDownloadBox = (msgId: string, action: AssistantDownloadAction) => {
    if (action.exceededLimit) {
      return (
        <div className="mt-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <div className="flex items-start gap-2">
            <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-600" />
            <div className="min-w-0 flex-1">
              <div className="font-bold">
                Tìm thấy {action.totalCount} file — vượt giới hạn tải ZIP tự động ({action.maxSafeCount} file/lần)
              </div>
              <p className="mt-0.5 text-[11px] text-amber-800">
                Vui lòng thu hẹp khoảng ngày (ví dụ theo tuần/tháng) hoặc mở danh sách đã lọc để tải từng đợt.
              </p>
              {action.fallbackHref && (
                <Link
                  href={action.fallbackHref}
                  onClick={() => handleNavigateLink(action.fallbackHref!)}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-amber-800"
                >
                  <ExternalLink size={12} />
                  Mở danh sách đã lọc
                </Link>
              )}
            </div>
          </div>
        </div>
      )
    }

    const job = zipJobs[msgId]
    const pct = job && job.total > 0 ? Math.round((job.done / job.total) * 100) : 0

    return (
      <div className="mt-2.5 rounded-xl border border-brand-200 bg-brand-50/70 p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-bold text-brand-900">
            <Archive size={14} className="text-brand-700" />
            <span>{action.label}</span>
          </div>
          <button
            type="button"
            disabled={job?.status === "running"}
            onClick={() => void runZipDownload(msgId, action)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-brand-700 px-2.5 py-1 text-[11px] font-bold text-white shadow-2xs transition-colors hover:bg-brand-800 disabled:opacity-50"
          >
            {job?.status === "running" ? (
              <>
                <Loader2 size={12} className="animate-spin" />
                {job.done}/{job.total}
              </>
            ) : job?.status === "done" ? (
              <>
                <RotateCcw size={12} />
                Tải lại ZIP
              </>
            ) : (
              <>
                <Archive size={12} />
                Tải ZIP ngay
              </>
            )}
          </button>
        </div>

        {job?.status === "running" && (
          <div className="mt-2">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-brand-100">
              <div
                className="h-full rounded-full bg-brand-600 transition-all duration-200"
                style={{ width: `${pct}%` }}
              />
            </div>
            <div className="mt-1 text-[11px] font-medium text-brand-800">
              Đang tải và nén {job.done}/{job.total} file ({pct}%)...
            </div>
          </div>
        )}

        {job?.status === "done" && (
          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
            <CheckCircle2 size={13} className="shrink-0" />
            <span>
              Đã nén & tải về {job.succeeded}/{job.total} file ({action.suggestedFileName})
              {job.errorSummary ? ` · Lưu ý: ${job.errorSummary}` : ""}
            </span>
          </div>
        )}

        {job?.status === "error" && (
          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-red-700">
            <AlertTriangle size={13} className="shrink-0" />
            <span>{job.errorSummary || "Tải ZIP thất bại."}</span>
          </div>
        )}
      </div>
    )
  }

  const renderExcelBox = (msgId: string, action: AssistantExcelAction) => {
    const job = excelJobs[msgId]
    return (
      <div className="mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 font-bold text-emerald-900">
            <FileSpreadsheet size={15} className="shrink-0 text-emerald-700" />
            <span className="truncate">{action.label}</span>
          </div>
          <button
            type="button"
            disabled={job?.status === "running"}
            onClick={() => void runExcelDownload(msgId, action)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-bold text-white shadow-2xs transition-colors hover:bg-emerald-800 disabled:opacity-50"
          >
            {job?.status === "running" ? (
              <>
                <Loader2 size={12} className="animate-spin" />
                Đang tạo...
              </>
            ) : job?.status === "done" ? (
              <>
                <RotateCcw size={12} />
                Tải lại Excel
              </>
            ) : (
              <>
                <FileSpreadsheet size={12} />
                Tải Excel
              </>
            )}
          </button>
        </div>

        {job?.status === "done" && (
          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
            <CheckCircle2 size={13} className="shrink-0" />
            <span className="truncate">
              Đã tạo & tải {action.fileName} ({action.sheetCount} sheet · {action.rowCount} dòng)
            </span>
          </div>
        )}

        {job?.status === "error" && (
          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-red-700">
            <AlertTriangle size={13} className="shrink-0" />
            <span>{job.errorMessage || "Xuất Excel thất bại."}</span>
          </div>
        )}
      </div>
    )
  }

  if (allowedModules.length === 0) return null

  return (
    <>
      {/* Nút nổi mở / khôi phục Trợ lý AI */}
      {!open && fabCollapsed && (
        // 2026-12-13: đã thu gọn ⇒ thẻ hẹp sát mép gần nhất, chạm để hiện lại đúng vị trí cũ.
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-label="Hiện lại nút Trợ lý AI"
          title="Hiện lại Trợ lý AI"
          style={{ top: fabPos ? fabPos.y + 8 : undefined, color: FAB_BLUE }}
          className={`fixed z-40 flex h-9 w-5 items-center justify-center border border-slate-200 bg-white shadow-md transition hover:w-7 ${
            panelOnLeft ? "left-0 rounded-r-lg border-l-0" : "right-0 rounded-l-lg border-r-0"
          } ${fabPos ? "" : elevatedMobile ? "bottom-28 sm:bottom-8" : "bottom-8"}`}
        >
          <Sparkles size={13} />
        </button>
      )}
      {!open && !fabCollapsed && (
        // 2026-12-13: nút tròn trắng viền xám, ngôi sao AI xanh; kéo tự do 2 chiều; rê chuột phóng nhẹ + tooltip + nút thu gọn.
        <div
          className={`group fixed z-40 ${fabPos ? "" : `right-4 sm:right-6 ${elevatedMobile ? "bottom-24 sm:bottom-6" : "bottom-5 sm:bottom-6"}`}`}
          style={{ width: FAB_SIZE, height: FAB_SIZE, ...(fabPos ? { left: fabPos.x, top: fabPos.y } : {}) }}
        >
          <button
            ref={fabRef}
            type="button"
            onPointerDown={onFabPointerDown}
            onPointerMove={onFabPointerMove}
            onPointerUp={onFabPointerUp}
            onPointerCancel={() => {
              dragRef.current = null
              setFabDragging(false)
            }}
            onKeyDown={onFabKeyDown}
            aria-label="Mở Trợ lý AI ERP (kéo để di chuyển)"
            style={{ width: FAB_SIZE, height: FAB_SIZE, touchAction: "none", color: FAB_BLUE }}
            className={`relative flex select-none items-center justify-center rounded-full border border-slate-200 bg-white shadow-[0_4px_14px_rgba(15,23,42,0.12)] transition duration-150 hover:scale-[1.08] hover:shadow-[0_10px_28px_rgba(37,99,235,0.22)] focus-visible:scale-[1.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300 active:scale-[1.08] ${
              fabDragging ? "scale-[1.08] cursor-grabbing shadow-[0_14px_32px_rgba(15,23,42,0.22)]" : "cursor-grab"
            }`}
          >
            <Sparkles size={24} strokeWidth={1.75} className="pointer-events-none" />
            {sending ? (
              <span className="pointer-events-none absolute -inset-1 rounded-full border-2 border-blue-500 border-t-transparent animate-spin" />
            ) : null}
            {input.trim() ? (
              <span className="pointer-events-none absolute -right-0.5 -top-0.5 h-3.5 w-3.5 rounded-full border-2 border-white bg-amber-400" title="Đang soạn" />
            ) : messages.length > 0 ? (
              <span className="pointer-events-none absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-white bg-blue-600 px-1 text-[10px] font-extrabold leading-none text-white">
                {messages.length > 99 ? "99+" : messages.length}
              </span>
            ) : null}
          </button>
          {!fabDragging ? (
            <>
              <span
                className={`pointer-events-none absolute top-1/2 hidden -translate-y-1/2 whitespace-nowrap rounded-lg bg-slate-800 px-2 py-1 text-xs font-semibold text-white opacity-0 shadow transition-opacity group-hover:opacity-100 sm:block ${
                  panelOnLeft ? "left-full ml-2.5" : "right-full mr-2.5"
                }`}
              >
                Trợ lý AI
              </span>
              <button
                type="button"
                onClick={() => setCollapsed(true)}
                aria-label="Thu gọn nút Trợ lý AI vào mép màn hình"
                title="Thu gọn vào mép màn hình"
                className={`absolute -bottom-1 flex h-5 w-5 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-sm transition hover:text-slate-800 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 ${
                  panelOnLeft ? "-left-1" : "-right-1"
                }`}
              >
                {panelOnLeft ? <ChevronLeft size={12} /> : <ChevronRight size={12} />}
              </button>
            </>
          ) : null}
        </div>
      )}

      {/* Drawer hội thoại chuẩn Doc-UI */}
      {open && (
        <div
          className={`fixed inset-x-3 bottom-3 top-16 z-50 flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:inset-x-auto sm:bottom-6 sm:top-auto sm:h-[640px] sm:max-h-[calc(100vh-3rem)] sm:w-[440px] ${
            panelOnLeft ? "sm:left-6" : "sm:right-6"
          }`}
          role="dialog"
          aria-label="Trợ lý AI ERP"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-gradient-to-r from-brand-700 to-emerald-700 px-4 py-3 text-white">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="h-9 w-9 shrink-0 overflow-hidden rounded-full ring-2 ring-white/40">
                <AiAssistantAvatar kind={avatarKind} size={36} busy={sending} />
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-extrabold leading-tight">Trợ lý AI ERP</div>
                <div className="truncate text-[11px] font-medium text-white/80">
                  {MODULE_LABELS[activeModule]} · Giọng nói & Chat{supportsZipDownload ? " · ZIP & Excel" : " · Excel"}
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {ttsSupported && (
                <button
                  type="button"
                  onClick={toggleAutoSpeak}
                  title={
                    autoSpeakOnVoice
                      ? "Đang bật đọc trả lời bằng giọng nói (bấm để tắt)"
                      : "Đang tắt đọc trả lời bằng giọng nói (bấm để bật)"
                  }
                  className={`rounded-lg p-1.5 transition-colors ${
                    autoSpeakOnVoice
                      ? "bg-white/20 text-white hover:bg-white/30"
                      : "text-white/65 hover:bg-white/15 hover:text-white"
                  }`}
                >
                  {autoSpeakOnVoice ? <Volume2 size={15} /> : <VolumeX size={15} />}
                </button>
              )}
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    stopSpeaking()
                    setMessages([])
                    setInput("")
                    setZipJobs({})
                    setExcelJobs({})
                    setRemindStates({})
                    autoDownloadedIdsRef.current.clear()
                    try {
                      if (userId) sessionStorage.removeItem(chatSessionKey(userId))
                    } catch {
                      // ignore
                    }
                  }}
                  title="Xóa hội thoại"
                  className="rounded-lg p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
                >
                  <Trash2 size={15} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                title="Hạ khung chat (giữ nguyên hội thoại & câu đang nhập để lấy thông tin ở phân hệ khác)"
                aria-label="Hạ khung chat"
                className="rounded-lg p-1.5 text-white/85 transition-colors hover:bg-white/15 hover:text-white"
              >
                <Minus size={16} />
              </button>
              <button
                type="button"
                onClick={() => {
                  stopVoiceCapture()
                  stopSpeaking()
                  setOpen(false)
                }}
                title="Đóng tạm (vẫn giữ lịch sử hội thoại)"
                aria-label="Đóng"
                className="rounded-lg p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Nội dung hội thoại */}
          <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/70 p-3.5">
            {messages.length === 0 ? (
              <div className="space-y-3 py-2">
                <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                  <div className="text-xs font-extrabold text-slate-800">
                    {displayName ? `Xin chào ${displayName}! Tôi có thể giúp gì cho bạn?` : "Xin chào! Tôi có thể giúp gì cho bạn?"}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    Bấm nút <strong>Micro</strong> để hỏi nhanh bằng giọng nói (AI tự đọc trả lời) hoặc gõ câu hỏi trong phạm vi{" "}
                    <strong>{allowedModuleNamesText || "các phân hệ được cấp"}</strong>.
                    {supportsZipDownload ? (
                      <>
                        {" "}Hỗ trợ tự tải <strong>ZIP</strong> hoặc xuất <strong>Excel (.xlsx)</strong>.
                      </>
                    ) : (
                      <>
                        {" "}Hỗ trợ xuất báo cáo <strong>Excel (.xlsx)</strong>.
                      </>
                    )}
                  </p>
                </div>

                {allowedModules.length > 1 && (
                  <div className="space-y-1.5">
                    <div className="px-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">
                      Phân hệ của bạn ({allowedModules.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {allowedModules.map((mod) => {
                        const selected = mod === activeModule
                        return (
                          <button
                            key={mod}
                            type="button"
                            onClick={() => setSelectedModule(mod)}
                            className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-all ${
                              selected
                                ? "border-brand-600 bg-brand-600 text-white shadow-2xs"
                                : "border-slate-200 bg-white text-slate-600 hover:border-brand-300 hover:bg-brand-50/60 hover:text-brand-800"
                            }`}
                          >
                            {MODULE_SHORT_LABELS[mod]}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="px-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">
                    Gợi ý nhanh ({MODULE_LABELS[activeModule]})
                  </div>
                  <div className="grid grid-cols-1 gap-1.5">
                    {promptChips.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        disabled={sending}
                        onClick={() => void submitQuery({ text: chip })}
                        className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-left text-xs font-semibold text-slate-700 shadow-2xs transition-all hover:border-brand-300 hover:bg-brand-50/60 hover:text-brand-800 disabled:opacity-50"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                const isUser = msg.role === "user"
                return (
                  <div key={msg.id} className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}>
                    <div
                      className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-2xs ${
                        isUser
                          ? "bg-brand-700 font-medium text-white"
                          : msg.isError
                            ? "border border-red-200 bg-red-50 font-medium text-red-800"
                            : "border border-slate-200 bg-white text-slate-800"
                      }`}
                    >
                      {isUser && msg.viaVoice && (
                        <div className="mb-1 inline-flex items-center gap-1 rounded-full bg-white/15 px-1.5 py-0.5 text-[10px] font-bold text-white/90">
                          <Volume2 size={10} />
                          Giọng nói
                        </div>
                      )}
                      <div className="whitespace-pre-wrap">{msg.text}</div>
                      {!isUser && !msg.isError && ttsSupported && (
                        <div className="mt-1.5 flex items-center justify-end">
                          <button
                            type="button"
                            onClick={() =>
                              speakingMsgId === msg.id ? stopSpeaking() : speakMessage(msg.id, msg.text)
                            }
                            className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10.5px] font-bold transition-colors ${
                              speakingMsgId === msg.id
                                ? "bg-brand-100 text-brand-800"
                                : "text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                            }`}
                            title={speakingMsgId === msg.id ? "Dừng đọc" : "Đọc câu trả lời bằng giọng nói"}
                          >
                            {speakingMsgId === msg.id ? (
                              <>
                                <VolumeX size={12} />
                                <span>Dừng đọc</span>
                              </>
                            ) : (
                              <>
                                <Volume2 size={12} />
                                <span>Nghe</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>

                    {!isUser && msg.cards && msg.cards.length > 0 && (
                      <div className="w-full">{msg.cards.map((c) => renderCard(c))}</div>
                    )}

                    {!isUser && msg.downloadAction && (
                      <div className="w-full">{renderDownloadBox(msg.id, msg.downloadAction)}</div>
                    )}

                    {!isUser && msg.excelAction && (
                      <div className="w-full">{renderExcelBox(msg.id, msg.excelAction)}</div>
                    )}

                    {!isUser && msg.quickActions && msg.quickActions.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {msg.quickActions.map((qa, idx) => {
                          const actionKey = `${msg.id}-qa-${idx}`
                          if (qa.type === "link") {
                            return (
                              <Link
                                key={actionKey}
                                href={qa.href}
                                onClick={() => handleNavigateLink(qa.href)}
                                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 shadow-2xs hover:border-brand-300 hover:text-brand-700"
                              >
                                <ExternalLink size={12} />
                                {qa.label}
                              </Link>
                            )
                          }
                          const rState = remindStates[actionKey]
                          return (
                            <div key={actionKey} className="w-full">
                              <button
                                type="button"
                                disabled={rState?.status === "sending" || rState?.status === "sent"}
                                onClick={() => void handleRemindAction(actionKey, qa)}
                                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold shadow-2xs transition-all ${
                                  rState?.status === "sent"
                                    ? "border border-emerald-200 bg-emerald-50 text-emerald-700"
                                    : "bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-60"
                                }`}
                              >
                                {rState?.status === "sending" ? (
                                  <Loader2 size={13} className="animate-spin" />
                                ) : rState?.status === "sent" ? (
                                  <CheckCircle2 size={13} />
                                ) : (
                                  <Bell size={13} />
                                )}
                                <span>{rState?.message || qa.label}</span>
                              </button>
                              {rState?.status === "error" && (
                                <div className="mt-1 text-[11px] font-semibold text-red-600">{rState.message}</div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })
            )}

            {sending && (
              <div className="flex items-start">
                <div className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-600 shadow-2xs">
                  <Loader2 size={14} className="animate-spin text-brand-600" />
                  <span>Đang tra cứu dữ liệu hệ thống...</span>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Thanh trạng thái giọng nói & lỗi */}
          {(listening || voiceError) && (
            <div className="border-t border-slate-100 bg-slate-50 px-3.5 py-2">
              {listening && (
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-rose-700">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="h-2.5 w-2.5 shrink-0 animate-ping rounded-full bg-rose-500" />
                    <span className="truncate">
                      {useGeminiAudio || !speechSupported
                        ? `Đang ghi âm Gemini (${recordingSec}s / 25s)... Bấm dừng để gửi`
                        : interimTranscript || "Đang nghe tiếng Việt..."}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={stopVoiceCapture}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-rose-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-rose-700"
                  >
                    <Square size={10} />
                    Dừng
                  </button>
                </div>
              )}
              {voiceError && (
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-red-600">
                  <AlertTriangle size={12} className="shrink-0" />
                  <span>{voiceError}</span>
                </div>
              )}
            </div>
          )}

          {/* Vùng nhập câu hỏi + Micro */}
          <div className="border-t border-slate-200 bg-white p-3">
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void submitQuery({ text: input })
              }}
              className="flex items-center gap-2"
            >
              <button
                type="button"
                disabled={sending}
                onClick={handleMicToggle}
                title={
                  listening
                    ? "Dừng ghi âm"
                    : useGeminiAudio || !speechSupported
                      ? "Ghi âm gửi Gemini (chính xác cao)"
                      : "Nói tiếng Việt (Web Speech)"
                }
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-all disabled:opacity-50 ${
                  listening
                    ? "border-rose-300 bg-rose-600 text-white shadow-sm"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700"
                }`}
              >
                {listening ? <MicOff size={17} /> : <Mic size={17} />}
              </button>

              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={sending}
                placeholder="Hỏi hoặc bấm Micro để nói..."
                className="h-10 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 outline-none placeholder:text-slate-400 focus:border-brand-500 disabled:bg-slate-50"
              />

              <button
                type="submit"
                disabled={sending || !input.trim()}
                aria-label="Gửi câu hỏi"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-700 text-white shadow-2xs transition-colors hover:bg-brand-800 disabled:opacity-40"
              >
                {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={15} />}
              </button>
            </form>

            {/* Cài đặt nhanh giọng nói gọn gàng */}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-0.5 text-[11px] text-slate-500">
              {speechSupported ? (
                <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium">
                  <input
                    type="checkbox"
                    checked={useGeminiAudio}
                    onChange={(e) => setUseGeminiAudio(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  />
                  <span>Ghi âm Gemini (nhận mã chuẩn)</span>
                </label>
              ) : (
                <span className="font-medium text-slate-400">Chế độ Ghi âm Gemini (Audio)</span>
              )}

              {speechSupported && !useGeminiAudio && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium">
                  <input
                    type="checkbox"
                    checked={autoSendVoice}
                    onChange={(e) => setAutoSendVoice(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  />
                  <span>Tự gửi khi nói xong</span>
                </label>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
