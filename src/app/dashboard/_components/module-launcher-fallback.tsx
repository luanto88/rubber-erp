"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Boxes,
  Calendar,
  CalendarCheck,
  FileOutput,
  FilePlus2,
  FileText,
  FlaskConical,
  KeyRound,
  Layers,
  Map,
  NotebookPen,
  Package,
  Plus,
  QrCode,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Target,
  Truck,
  Upload,
  UserCheck,
  Warehouse,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react"
import { hasPermission, type SessionUser } from "@/lib/auth"
import { formatFactoryDateVN } from "@/lib/date-utils"
import {
  canUserCheckAttendance,
  fetchMyUnsentSections,
} from "@/lib/attendance/pending-submit"
import {
  MODULE_SHORT_LABELS,
  canUserUseErpAiAssistant,
  getAllowedAssistantModules,
} from "@/app/dashboard/_components/doc-ai-assistant"

type ThemeKey =
  | "sky"
  | "emerald"
  | "amber"
  | "orange"
  | "green"
  | "lime"
  | "rose"
  | "blue"
  | "slate"
  | "teal"
  | "cyan"
  | "indigo"
  | "violet"
  | "purple"
  | "yellow"

type CardTheme = {
  topBar: string
  cardBorder: string
  cardHover: string
  iconBox: string
  groupBadge: string
  titleHover: string
  pill: string
  pillHover: string
  openLink: string
}

// Literal Tailwind classes để Tailwind v4 quét đủ — không ghép chuỗi động.
const CARD_THEMES: Record<ThemeKey, CardTheme> = {
  sky: {
    topBar: "from-sky-500 to-sky-400",
    cardBorder: "border-slate-200/90",
    cardHover: "hover:border-sky-300 hover:shadow-lg hover:shadow-sky-900/[0.06]",
    iconBox: "bg-gradient-to-br from-sky-500 to-sky-600 shadow-sky-600/20",
    groupBadge: "bg-sky-50 text-sky-700 border-sky-200/80",
    titleHover: "group-hover:text-sky-800",
    pill: "bg-sky-50 text-sky-700 border-sky-200/90",
    pillHover: "hover:bg-sky-600 hover:text-white hover:border-sky-600",
    openLink: "text-sky-700 group-hover:text-sky-800",
  },
  emerald: {
    topBar: "from-emerald-600 to-teal-500",
    cardBorder: "border-slate-200/90",
    cardHover: "hover:border-emerald-300 hover:shadow-lg hover:shadow-emerald-900/[0.06]",
    iconBox: "bg-gradient-to-br from-emerald-600 to-teal-600 shadow-emerald-700/20",
    groupBadge: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
    titleHover: "group-hover:text-emerald-800",
    pill: "bg-emerald-50 text-emerald-700 border-emerald-200/90",
    pillHover: "hover:bg-emerald-600 hover:text-white hover:border-emerald-600",
    openLink: "text-emerald-700 group-hover:text-emerald-800",
  },
  amber: {
    topBar: "from-amber-500 to-orange-400",
    cardBorder: "border-slate-200/90",
    cardHover: "hover:border-amber-300 hover:shadow-lg hover:shadow-amber-900/[0.06]",
    iconBox: "bg-gradient-to-br from-amber-500 to-amber-600 shadow-amber-600/20",
    groupBadge: "bg-amber-50 text-amber-800 border-amber-200/80",
    titleHover: "group-hover:text-amber-800",
    pill: "bg-amber-50 text-amber-800 border-amber-200/90",
    pillHover: "hover:bg-amber-600 hover:text-white hover:border-amber-600",
    openLink: "text-amber-700 group-hover:text-amber-900",
  },
  orange: {
    topBar: "from-orange-500 to-amber-500",
    cardBorder: "border-slate-200/90",
    cardHover: "hover:border-orange-300 hover:shadow-lg hover:shadow-orange-900/[0.06]",
    iconBox: "bg-gradient-to-br from-orange-500 to-orange-600 shadow-orange-600/20",
    groupBadge: "bg-orange-50 text-orange-700 border-orange-200/80",
    titleHover: "group-hover:text-orange-800",
    pill: "bg-orange-50 text-orange-700 border-orange-200/90",
    pillHover: "hover:bg-orange-600 hover:text-white hover:border-orange-600",
    openLink: "text-orange-700 group-hover:text-orange-800",
  },
  green: {
    topBar: "from-[#2f5d52] to-emerald-500",
    cardBorder: "border-slate-200/90",
    cardHover: "hover:border-emerald-300 hover:shadow-lg hover:shadow-emerald-950/[0.07]",
    iconBox: "bg-gradient-to-br from-[#2f5d52] to-emerald-600 shadow-emerald-900/20",
    groupBadge: "bg-emerald-50 text-emerald-800 border-emerald-200/80",
    titleHover: "group-hover:text-[#1c3a32]",
    pill: "bg-emerald-50 text-emerald-800 border-emerald-200/90",
    pillHover: "hover:bg-[#2f5d52] hover:text-white hover:border-[#2f5d52]",
    openLink: "text-[#2f5d52] group-hover:text-[#1c3a32]",
  },
  lime: {
    topBar: "from-lime-600 to-emerald-500",
    cardBorder: "border-slate-200/90",
    cardHover: "hover:border-lime-300 hover:shadow-lg hover:shadow-lime-900/[0.06]",
    iconBox: "bg-gradient-to-br from-lime-600 to-green-600 shadow-lime-700/20",
    groupBadge: "bg-lime-50 text-lime-800 border-lime-200/80",
    titleHover: "group-hover:text-lime-800",
    pill: "bg-lime-50 text-lime-800 border-lime-200/90",
    pillHover: "hover:bg-lime-600 hover:text-white hover:border-lime-600",
    openLink: "text-lime-700 group-hover:text-lime-900",
  },
  rose: {
    topBar: "from-rose-500 to-pink-500",
    cardBorder: "border-slate-200/90",
    cardHover: "hover:border-rose-300 hover:shadow-lg hover:shadow-rose-900/[0.06]",
    iconBox: "bg-gradient-to-br from-rose-500 to-rose-600 shadow-rose-600/20",
    groupBadge: "bg-rose-50 text-rose-700 border-rose-200/80",
    titleHover: "group-hover:text-rose-800",
    pill: "bg-rose-50 text-rose-700 border-rose-200/90",
    pillHover: "hover:bg-rose-600 hover:text-white hover:border-rose-600",
    openLink: "text-rose-700 group-hover:text-rose-800",
  },
  blue: {
    topBar: "from-blue-600 to-sky-500",
    cardBorder: "border-slate-200/90",
    cardHover: "hover:border-blue-300 hover:shadow-lg hover:shadow-blue-900/[0.06]",
    iconBox: "bg-gradient-to-br from-blue-600 to-blue-700 shadow-blue-700/20",
    groupBadge: "bg-blue-50 text-blue-700 border-blue-200/80",
    titleHover: "group-hover:text-blue-800",
    pill: "bg-blue-50 text-blue-700 border-blue-200/90",
    pillHover: "hover:bg-blue-600 hover:text-white hover:border-blue-600",
    openLink: "text-blue-700 group-hover:text-blue-800",
  },
  slate: {
    topBar: "from-slate-600 to-slate-500",
    cardBorder: "border-slate-200/90",
    cardHover: "hover:border-slate-300 hover:shadow-lg hover:shadow-slate-900/[0.06]",
    iconBox: "bg-gradient-to-br from-slate-700 to-slate-800 shadow-slate-700/20",
    groupBadge: "bg-slate-100 text-slate-700 border-slate-200",
    titleHover: "group-hover:text-slate-900",
    pill: "bg-slate-100 text-slate-700 border-slate-200",
    pillHover: "hover:bg-slate-700 hover:text-white hover:border-slate-700",
    openLink: "text-slate-700 group-hover:text-slate-900",
  },
  teal: {
    topBar: "from-teal-600 to-emerald-500",
    cardBorder: "border-slate-200/90",
    cardHover: "hover:border-teal-300 hover:shadow-lg hover:shadow-teal-900/[0.06]",
    iconBox: "bg-gradient-to-br from-teal-600 to-teal-700 shadow-teal-700/20",
    groupBadge: "bg-teal-50 text-teal-700 border-teal-200/80",
    titleHover: "group-hover:text-teal-800",
    pill: "bg-teal-50 text-teal-700 border-teal-200/90",
    pillHover: "hover:bg-teal-600 hover:text-white hover:border-teal-600",
    openLink: "text-teal-700 group-hover:text-teal-800",
  },
  cyan: {
    topBar: "from-cyan-600 to-sky-500",
    cardBorder: "border-slate-200/90",
    cardHover: "hover:border-cyan-300 hover:shadow-lg hover:shadow-cyan-900/[0.06]",
    iconBox: "bg-gradient-to-br from-cyan-600 to-cyan-700 shadow-cyan-700/20",
    groupBadge: "bg-cyan-50 text-cyan-700 border-cyan-200/80",
    titleHover: "group-hover:text-cyan-800",
    pill: "bg-cyan-50 text-cyan-700 border-cyan-200/90",
    pillHover: "hover:bg-cyan-600 hover:text-white hover:border-cyan-600",
    openLink: "text-cyan-700 group-hover:text-cyan-800",
  },
  indigo: {
    topBar: "from-indigo-600 to-violet-500",
    cardBorder: "border-slate-200/90",
    cardHover: "hover:border-indigo-300 hover:shadow-lg hover:shadow-indigo-900/[0.06]",
    iconBox: "bg-gradient-to-br from-indigo-600 to-indigo-700 shadow-indigo-700/20",
    groupBadge: "bg-indigo-50 text-indigo-700 border-indigo-200/80",
    titleHover: "group-hover:text-indigo-800",
    pill: "bg-indigo-50 text-indigo-700 border-indigo-200/90",
    pillHover: "hover:bg-indigo-600 hover:text-white hover:border-indigo-600",
    openLink: "text-indigo-700 group-hover:text-indigo-800",
  },
  violet: {
    topBar: "from-violet-600 to-purple-500",
    cardBorder: "border-slate-200/90",
    cardHover: "hover:border-violet-300 hover:shadow-lg hover:shadow-violet-900/[0.06]",
    iconBox: "bg-gradient-to-br from-violet-600 to-violet-700 shadow-violet-700/20",
    groupBadge: "bg-violet-50 text-violet-700 border-violet-200/80",
    titleHover: "group-hover:text-violet-800",
    pill: "bg-violet-50 text-violet-700 border-violet-200/90",
    pillHover: "hover:bg-violet-600 hover:text-white hover:border-violet-600",
    openLink: "text-violet-700 group-hover:text-violet-800",
  },
  purple: {
    topBar: "from-purple-600 to-fuchsia-500",
    cardBorder: "border-slate-200/90",
    cardHover: "hover:border-purple-300 hover:shadow-lg hover:shadow-purple-900/[0.06]",
    iconBox: "bg-gradient-to-br from-purple-600 to-purple-700 shadow-purple-700/20",
    groupBadge: "bg-purple-50 text-purple-700 border-purple-200/80",
    titleHover: "group-hover:text-purple-800",
    pill: "bg-purple-50 text-purple-700 border-purple-200/90",
    pillHover: "hover:bg-purple-600 hover:text-white hover:border-purple-600",
    openLink: "text-purple-700 group-hover:text-purple-800",
  },
  yellow: {
    topBar: "from-amber-500 to-yellow-400",
    cardBorder: "border-slate-200/90",
    cardHover: "hover:border-amber-300 hover:shadow-lg hover:shadow-amber-900/[0.06]",
    iconBox: "bg-gradient-to-br from-amber-500 to-yellow-500 shadow-amber-600/20",
    groupBadge: "bg-yellow-50 text-yellow-800 border-yellow-200/90",
    titleHover: "group-hover:text-amber-800",
    pill: "bg-yellow-50 text-yellow-800 border-yellow-200/90",
    pillHover: "hover:bg-amber-500 hover:text-white hover:border-amber-500",
    openLink: "text-amber-700 group-hover:text-amber-900",
  },
}

type QuickActionDef = {
  label: string
  path: string
  icon?: LucideIcon
  anyPermissions?: string[]
}

type ModuleDef = {
  label: string
  group: string
  description: string
  path: string
  icon: LucideIcon
  theme: ThemeKey
  permission?: string
  quickActions?: QuickActionDef[]
}

const MODULES: ModuleDef[] = [
  {
    label: "Điều xe",
    group: "Thu mua & Vận chuyển",
    description: "Phân xe, chuyến thu gom & điểm giao nhận",
    path: "/dashboard/dispatch",
    icon: Truck,
    theme: "sky",
    permission: "dispatch.view",
    quickActions: [{ label: "Lập bảng phân xe", path: "/dashboard/dispatch", icon: Plus, anyPermissions: ["dispatch.create"] }],
  },
  {
    label: "Sản lượng",
    group: "Nguyên liệu",
    description: "Tiếp nhận mủ tươi, DRC & tổng hợp quy khô",
    path: "/dashboard/output",
    icon: BarChart3,
    theme: "emerald",
    permission: "output.view",
    quickActions: [
      { label: "Upload file", path: "/dashboard/output?action=import", icon: Upload, anyPermissions: ["output.import", "output.tech_support"] },
      { label: "Thêm mới", path: "/dashboard/output?action=create", icon: Plus, anyPermissions: ["output.create"] },
    ],
  },
  {
    label: "Kho nguyên liệu",
    group: "Nguyên liệu",
    description: "Ngăn lưu mủ tạp & hồ hỗn hợp mủ nước",
    path: "/dashboard/storage",
    icon: Boxes,
    theme: "amber",
    permission: "storage.view",
    quickActions: [{ label: "Thêm ngăn / hồ", path: "/dashboard/storage", icon: Plus, anyPermissions: ["storage.create"] }],
  },
  {
    label: "Quản lý kho",
    group: "Vật tư & Kho bãi",
    description: "Nhập, xuất, chuyển kho & tồn kho vật tư",
    path: "/dashboard/inventory",
    icon: Warehouse,
    theme: "orange",
    permission: "inventory.view",
    quickActions: [
      { label: "Phiếu xuất kho", path: "/dashboard/inventory/issues", icon: Plus, anyPermissions: ["inventory.create"] },
      { label: "Tồn kho", path: "/dashboard/inventory/on-hand", anyPermissions: ["inventory.view"] },
    ],
  },
  {
    label: "Thành phẩm",
    group: "Sản xuất & Đóng gói",
    description: "Nhập lô, quét xác nhận & báo cáo F09/F11/F12",
    path: "/dashboard/product",
    icon: Package,
    theme: "green",
    permission: "product.view",
    quickActions: [
      { label: "Quét xác nhận", path: "/dashboard/product/confirm", icon: QrCode, anyPermissions: ["product.confirm_scan", "product.create"] },
      { label: "In nhãn lô", path: "/dashboard/product/predict", anyPermissions: ["product.predict_view"] },
    ],
  },
  {
    label: "Kho thành phẩm",
    group: "Vật tư & Kho bãi",
    description: "Sơ đồ lưu kho, vị trí kiện & tồn thành phẩm",
    path: "/dashboard/warehouse",
    icon: Layers,
    theme: "lime",
    permission: "warehouse.view",
    quickActions: [{ label: "Mở sơ đồ kho", path: "/dashboard/warehouse" }],
  },
  {
    label: "Chất lượng",
    group: "Kiểm nghiệm & KCS",
    description: "Kết quả kiểm nghiệm KQKN & phân tích chỉ tiêu",
    path: "/dashboard/quality",
    icon: FlaskConical,
    theme: "rose",
    permission: "quality.view",
    quickActions: [
      { label: "Nhập KQKN", path: "/dashboard/quality", icon: Plus, anyPermissions: ["quality.create", "quality.import"] },
      { label: "Báo cáo CL", path: "/dashboard/quality/reports", anyPermissions: ["quality.view"] },
    ],
  },
  {
    label: "Xuất hàng",
    group: "Kinh doanh & Giao hàng",
    description: "Đơn xuất khẩu, gán kiện & chứng từ giao hàng",
    path: "/dashboard/export",
    icon: FileOutput,
    theme: "blue",
    permission: "export.view",
    quickActions: [{ label: "Tạo đơn xuất", path: "/dashboard/export", icon: Plus, anyPermissions: ["export.create"] }],
  },
  {
    label: "Bảo trì",
    group: "Thiết bị & Kỹ thuật",
    description: "Hồ sơ thiết bị, lịch bảo dưỡng & sửa chữa",
    path: "/dashboard/maintenance",
    icon: Wrench,
    theme: "slate",
    permission: "maintenance.view",
    quickActions: [
      { label: "Tạo phiếu bảo trì", path: "/dashboard/maintenance/records/new", icon: Plus, anyPermissions: ["maintenance.create"] },
    ],
  },
  {
    label: "Đề nghị mua vật tư",
    group: "Mua sắm",
    description: "Lập đề nghị mua sắm & theo dõi duyệt mua",
    path: "/dashboard/purchase",
    icon: ShoppingCart,
    theme: "teal",
    permission: "purchase.view",
    quickActions: [{ label: "Tạo đề nghị mua", path: "/dashboard/purchase/new", icon: Plus, anyPermissions: ["purchase.create"] }],
  },
  {
    label: "Kiểm soát quá trình",
    group: "Sản xuất & Kỹ thuật",
    description: "Chế độ sấy & đo nhanh chỉ tiêu Po, Mo, Màu sắc",
    path: "/dashboard/process",
    icon: Activity,
    theme: "cyan",
    permission: "process.view",
    quickActions: [
      { label: "Đo nhanh chỉ tiêu", path: "/dashboard/process/measurements", icon: Plus, anyPermissions: ["process.create", "process.view"] },
      { label: "Chế độ sấy", path: "/dashboard/process/params", anyPermissions: ["process.view"] },
    ],
  },
  {
    label: "Chấm công",
    group: "Nhân sự & Ca sản xuất",
    description: "Điểm danh ca, bảng công tháng & phiếu F02",
    path: "/dashboard/attendance",
    icon: CalendarCheck,
    theme: "indigo",
    permission: "attendance.view",
    quickActions: [
      { label: "Điểm danh ca", path: "/dashboard/attendance/shift", icon: Plus, anyPermissions: ["attendance.shift_check", "attendance.mark", "attendance.view"] },
    ],
  },
  {
    label: "Định mức KTKT",
    group: "Kỹ thuật & Vật tư",
    description: "Định mức hóa chất, vật tư & báo cáo Mẫu 8A",
    path: "/dashboard/norms",
    icon: Scale,
    theme: "amber",
    permission: "norms.view",
    quickActions: [{ label: "Đối soát định mức", path: "/dashboard/norms" }],
  },
  {
    label: "Công việc & KPI",
    group: "Nhân sự & Vận hành",
    description: "Giao việc, kiểm tra 5S & đánh giá KPI",
    path: "/dashboard/kpi",
    icon: Target,
    theme: "violet",
    permission: "kpi.view",
    quickActions: [{ label: "Việc của tôi", path: "/dashboard/kpi/tasks" }],
  },
  {
    label: "Quản lý ISO",
    group: "ISO & Văn bản",
    description: "Tài liệu ISO, hồ sơ biểu mẫu & luồng ký số",
    path: "/dashboard/iso",
    icon: FileText,
    theme: "purple",
    permission: "iso.view",
    quickActions: [
      { label: "Tạo tài liệu ISO", path: "/dashboard/iso/documents/new", icon: Plus, anyPermissions: ["iso.create"] },
      { label: "Thực hiện hồ sơ", path: "/dashboard/iso/forms", anyPermissions: ["iso.view"] },
    ],
  },
  {
    label: "Văn bản nội bộ",
    group: "ISO & Văn bản",
    description: "Soạn thảo, trình ký & ban hành văn bản",
    path: "/dashboard/documents",
    icon: FilePlus2,
    theme: "sky",
    permission: "documents.view",
    quickActions: [{ label: "Soạn văn bản mới", path: "/dashboard/documents/new", icon: Plus, anyPermissions: ["documents.create"] }],
  },
  {
    label: "Ghi chú nhanh",
    group: "Cá nhân",
    description: "Ghi chép công việc & nhắc việc hằng ngày",
    path: "/dashboard/notes",
    icon: NotebookPen,
    theme: "yellow",
    permission: "notes.view",
    quickActions: [{ label: "Tạo ghi chú", path: "/dashboard/notes", icon: Plus, anyPermissions: ["notes.create", "notes.view"] }],
  },
  {
    label: "Bản đồ lô",
    group: "Vùng nguyên liệu",
    description: "Bản đồ vườn cây, lô cao su & thông tin tọa độ",
    path: "/dashboard/map",
    icon: Map,
    theme: "emerald",
    quickActions: [{ label: "Mở bản đồ lô", path: "/dashboard/map" }],
  },
  {
    label: "EUDR / Truy xuất",
    group: "Vùng nguyên liệu",
    description: "Truy xuất nguồn gốc lô vườn & hồ sơ DDS",
    path: "/dashboard/eudr",
    icon: ShieldCheck,
    theme: "teal",
    quickActions: [{ label: "Tra cứu EUDR", path: "/dashboard/eudr/lookup" }],
  },
  {
    label: "Cài đặt",
    group: "Hệ thống",
    description: "Cấu hình nhà máy, phân quyền & danh mục",
    path: "/dashboard/settings",
    icon: Settings,
    theme: "slate",
    permission: "settings.view",
    quickActions: [{ label: "Mở cài đặt", path: "/dashboard/settings" }],
  },
]

function canSeeQuickAction(user: SessionUser | null, action: QuickActionDef): boolean {
  if (!action.anyPermissions || action.anyPermissions.length === 0) return true
  return action.anyPermissions.some((perm) => hasPermission(user, perm))
}

function getGreetingByHour(): string {
  const hourStr = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(new Date())
  const h = Number(hourStr) || 8
  if (h < 12) return "Chào buổi sáng"
  if (h < 18) return "Chào buổi chiều"
  return "Chào buổi tối"
}

function getAdaptiveGridClass(count: number): string {
  if (count <= 2) return "grid-cols-1 md:grid-cols-2"
  if (count === 3) return "grid-cols-1 md:grid-cols-3"
  if (count === 4) return "grid-cols-1 md:grid-cols-2"
  if (count <= 8) return "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
  return "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
}

export function ModuleLauncherFallback({
  user,
  factoryName,
  factoryId,
}: {
  user: SessionUser | null
  factoryName: string
  factoryId?: string | null
}) {
  const [search, setSearch] = useState("")
  const [unsentState, setUnsentState] = useState<{ key: string; count: number }>({ key: "", count: 0 })

  const available = useMemo(
    () => MODULES.filter((m) => !m.permission || hasPermission(user, m.permission)),
    [user],
  )

  const canCheckAtt = canUserCheckAttendance(user)
  const unsentKey = factoryId && user?.id && canCheckAtt ? `${factoryId}:${user.id}` : ""

  useEffect(() => {
    if (!factoryId || !user?.id || !canCheckAtt) return
    const key = `${factoryId}:${user.id}`
    let alive = true
    void fetchMyUnsentSections(factoryId, user, 14)
      .then((res) => {
        if (alive) setUnsentState({ key, count: res.items.length })
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [factoryId, user, canCheckAtt])

  const unsentCount = unsentKey && unsentState.key === unsentKey ? unsentState.count : 0

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return available
    return available.filter(
      (m) =>
        m.label.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.group.toLowerCase().includes(q),
    )
  }, [available, search])

  const heroQuickActions = useMemo(() => {
    const out: Array<{ label: string; path: string; icon?: LucideIcon }> = []
    for (const m of available) {
      for (const act of m.quickActions || []) {
        if (canSeeQuickAction(user, act)) {
          out.push({ label: act.label, path: act.path, icon: act.icon })
        }
      }
      if (out.length >= 4) break
    }
    return out.slice(0, 4)
  }, [available, user])

  const allowedAiModules = useMemo(() => getAllowedAssistantModules(user), [user])
  const canUseAi = canUserUseErpAiAssistant(user) && allowedAiModules.length > 0
  const displayName = (user?.full_name || user?.username || "").trim()
  const greeting = getGreetingByHour()
  const todayStr = formatFactoryDateVN()
  const compactMode = available.length <= 6
  const showFooterUtilities = compactMode && !search.trim()

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* ── Hero Workspace Banner ── */}
      <section className="launcher-hero-in relative overflow-hidden rounded-2xl border border-[#2f5d52]/20 bg-gradient-to-br from-[#1c3a32] via-[#264c43] to-[#2f5d52] p-5 text-white shadow-md sm:p-6">
        {/* Họa tiết lưới mảnh tinh tế */}
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              "radial-gradient(circle at 1px 1px, rgba(255,255,255,0.9) 1px, transparent 0)",
            backgroundSize: "20px 20px",
          }}
        />
        <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-emerald-300/15 blur-2xl" />

        <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-emerald-100/90">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 backdrop-blur-xs">
                <span className="launcher-live-dot h-2 w-2 rounded-full bg-emerald-400" />
                <span>{factoryName || "Rubber ERP"}</span>
              </span>
              <span className="inline-flex items-center gap-1 text-white/80">
                <Calendar size={12} />
                <span>{todayStr}</span>
              </span>
              <span className="rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-bold text-white">
                {available.length} phân hệ được cấp
              </span>
            </div>

            <h1 className="text-xl font-extrabold tracking-tight text-white sm:text-2xl">
              {displayName ? `${greeting}, ${displayName}` : "Chọn module làm việc"}
            </h1>
            <p className="max-w-2xl text-xs leading-relaxed text-emerald-50/85 sm:text-sm">
              Không gian làm việc cá nhân · Chọn phân hệ hoặc thao tác nhanh bên dưới để bắt đầu xử lý công việc trong ca.
            </p>
          </div>

          {/* Thao tác nhanh hoặc Tìm kiếm khi nhiều phân hệ */}
          {available.length > 6 ? (
            <div className="relative w-full shrink-0 lg:w-72">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-emerald-100/75" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm nhanh phân hệ..."
                className="h-10 w-full rounded-xl border border-white/25 bg-white/15 pl-9 pr-8 text-xs font-semibold text-white placeholder:text-emerald-100/70 backdrop-blur-xs outline-none transition-colors focus:border-white/50 focus:bg-white/20"
              />
              {search ? (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Xóa tìm kiếm"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-emerald-100/80 hover:bg-white/15 hover:text-white"
                >
                  <X size={14} />
                </button>
              ) : null}
            </div>
          ) : heroQuickActions.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 lg:justify-end">
              {heroQuickActions.map((act) => {
                const ActIcon = act.icon
                return (
                  <Link
                    key={`hero:${act.path}:${act.label}`}
                    href={act.path}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/15 px-3 py-2 text-xs font-bold text-white backdrop-blur-xs transition-all duration-200 hover:border-white/45 hover:bg-white/25 active:scale-[0.98]"
                  >
                    {ActIcon ? <ActIcon size={13} strokeWidth={2.5} /> : null}
                    <span>{act.label}</span>
                  </Link>
                )
              })}
            </div>
          ) : null}
        </div>
      </section>

      {/* ── Lưới thẻ phân hệ ── */}
      {available.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-sm">
          Tài khoản của bạn hiện chưa được cấp quyền truy cập module nào. Vui lòng liên hệ quản trị viên.
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-sm">
          Không tìm thấy phân hệ nào khớp với “{search}”.
        </div>
      ) : (
        <div className={`grid gap-4 ${getAdaptiveGridClass(filtered.length)}`}>
          {filtered.map((m, idx) => {
            const t = CARD_THEMES[m.theme]
            const quickActions = (m.quickActions || []).filter((a) => canSeeQuickAction(user, a))
            const isAttendanceCard = m.path === "/dashboard/attendance"

            return (
              <div
                key={m.path}
                style={{ animationDelay: `${Math.min(idx, 10) * 55}ms` }}
                className={`launcher-card-in launcher-card-sheen group relative flex flex-col justify-between overflow-hidden rounded-2xl border bg-white shadow-[0_2px_10px_-3px_rgba(15,23,42,0.08)] transition-all duration-250 hover:-translate-y-1 ${t.cardBorder} ${t.cardHover}`}
              >
                {/* Thanh màu nhấn phía trên để thẻ sắc nét, có điểm neo thị giác */}
                <div className={`h-1 w-full bg-gradient-to-r ${t.topBar}`} />

                <Link
                  href={m.path}
                  className={`relative z-10 flex flex-1 flex-col justify-between ${compactMode ? "p-5 gap-4" : "p-4 gap-3"}`}
                >
                  <div className="flex items-start gap-3.5">
                    <div
                      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-white shadow-md transition-transform duration-300 group-hover:scale-105 group-hover:-rotate-2 ${t.iconBox}`}
                    >
                      <m.icon size={22} strokeWidth={2} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${t.groupBadge}`}>
                          {m.group}
                        </span>
                        <ArrowUpRight
                          size={16}
                          className="shrink-0 text-slate-300 transition-all duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-slate-600"
                        />
                      </div>
                      <h2 className={`mt-1.5 text-base font-extrabold text-slate-800 transition-colors ${t.titleHover}`}>
                        {m.label}
                      </h2>
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-500">
                        {m.description}
                      </p>
                    </div>
                  </div>

                  {isAttendanceCard && unsentCount > 0 ? (
                    <div className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800">
                      <AlertTriangle size={12} className="shrink-0 text-amber-600" />
                      <span>{unsentCount} phiếu chưa gửi văn phòng</span>
                    </div>
                  ) : null}
                </Link>

                <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/85 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {quickActions.map((act) => {
                      const ActIcon = act.icon
                      return (
                        <Link
                          key={`${m.path}:${act.label}`}
                          href={act.path}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-all duration-200 active:scale-[0.98] ${t.pill} ${t.pillHover}`}
                        >
                          {ActIcon ? <ActIcon size={12} strokeWidth={2.5} /> : null}
                          <span>{act.label}</span>
                        </Link>
                      )
                    })}
                  </div>
                  <Link
                    href={m.path}
                    className={`ml-auto inline-flex items-center gap-1 text-[11px] font-extrabold transition-all ${t.openLink}`}
                  >
                    <span>Mở phân hệ</span>
                    <ArrowRight size={12} className="transition-transform duration-200 group-hover:translate-x-0.5" />
                  </Link>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* ── Khối tiện ích chân trang (khi số phân hệ ≤ 6 để trang cân đối, không trống trải) ── */}
      {showFooterUtilities ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div
            style={{ animationDelay: "240ms" }}
            className="launcher-card-in flex flex-col justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#2f5d52]">
                <UserCheck size={19} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-extrabold text-slate-800">Tài khoản & Cài đặt nhanh</div>
                <p className="mt-0.5 text-xs text-slate-500">
                  {user?.full_name || "Người dùng"}
                  {user?.department ? ` · ${user.department}` : ""}
                  {" · "}Quản lý chữ ký cá nhân, mã PIN và thiết bị đăng nhập.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Link
                href="/dashboard/settings"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 transition-colors hover:border-[#2f5d52]/40 hover:bg-emerald-50/70 hover:text-[#1c3a32]"
              >
                <KeyRound size={13} />
                <span>Cài đặt chữ ký & PIN</span>
              </Link>
            </div>
          </div>

          {canUseAi ? (
            <div
              style={{ animationDelay: "300ms" }}
              className="launcher-card-in flex flex-col justify-between gap-3 rounded-2xl border border-emerald-200/80 bg-gradient-to-br from-emerald-50/55 via-white to-white p-4 shadow-xs"
            >
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-xs">
                  <Sparkles size={18} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-extrabold text-slate-800">Trợ lý AI cá nhân hóa</div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Hỗ trợ tra cứu nhanh bằng chat hoặc giọng nói trong các phân hệ bạn được cấp:
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {allowedAiModules.map((mod) => (
                      <span
                        key={mod}
                        className="rounded-md border border-emerald-200/80 bg-white px-2 py-0.5 text-[10.5px] font-bold text-[#1c3a32]"
                      >
                        {MODULE_SHORT_LABELS[mod]}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent("erp-ai:open"))}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#2f5d52] px-3.5 py-1.5 text-xs font-bold text-white shadow-2xs transition-all hover:bg-[#1c3a32] active:scale-[0.98]"
                >
                  <Sparkles size={13} />
                  <span>Mở Trợ lý AI</span>
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
