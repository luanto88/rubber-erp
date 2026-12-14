"use client"

import { useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent } from "react"
import Link from "next/link"
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Boxes,
  Calendar,
  CalendarCheck,
  Check,
  FileOutput,
  FilePlus2,
  FileText,
  FlaskConical,
  GripVertical,
  KeyRound,
  Layers,
  Map as MapIcon,
  MoveDiagonal2,
  NotebookPen,
  Package,
  Plus,
  QrCode,
  RotateCcw,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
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
import {
  LAUNCHER_UI,
  MODULE_KM_TRANSLATIONS,
  getStoredLauncherLang,
  onLauncherLangChange,
  type LauncherLang,
} from "@/lib/launcher-i18n"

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
  patternColor: string
  tintGlow: string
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
    patternColor: "text-sky-600",
    tintGlow: "bg-sky-200/30",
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
    patternColor: "text-emerald-600",
    tintGlow: "bg-emerald-200/30",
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
    patternColor: "text-amber-600",
    tintGlow: "bg-amber-200/30",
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
    patternColor: "text-orange-600",
    tintGlow: "bg-orange-200/30",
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
    patternColor: "text-emerald-700",
    tintGlow: "bg-emerald-200/30",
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
    patternColor: "text-lime-700",
    tintGlow: "bg-lime-200/30",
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
    patternColor: "text-rose-600",
    tintGlow: "bg-rose-200/30",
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
    patternColor: "text-blue-600",
    tintGlow: "bg-blue-200/30",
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
    patternColor: "text-slate-600",
    tintGlow: "bg-slate-200/40",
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
    patternColor: "text-teal-600",
    tintGlow: "bg-teal-200/30",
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
    patternColor: "text-cyan-600",
    tintGlow: "bg-cyan-200/30",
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
    patternColor: "text-indigo-600",
    tintGlow: "bg-indigo-200/30",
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
    patternColor: "text-violet-600",
    tintGlow: "bg-violet-200/30",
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
    patternColor: "text-purple-600",
    tintGlow: "bg-purple-200/30",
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
    patternColor: "text-amber-600",
    tintGlow: "bg-yellow-200/35",
  },
}

type PatternKind =
  | "dispatch"
  | "output"
  | "storage"
  | "inventory"
  | "product"
  | "warehouse"
  | "quality"
  | "export"
  | "maintenance"
  | "purchase"
  | "process"
  | "attendance"
  | "norms"
  | "kpi"
  | "iso"
  | "documents"
  | "notes"
  | "map"
  | "eudr"
  | "settings"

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
  pattern: PatternKind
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
    pattern: "dispatch",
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
    pattern: "output",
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
    pattern: "storage",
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
    pattern: "inventory",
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
    pattern: "product",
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
    pattern: "warehouse",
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
    pattern: "quality",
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
    pattern: "export",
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
    pattern: "maintenance",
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
    pattern: "purchase",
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
    pattern: "process",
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
    pattern: "attendance",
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
    pattern: "norms",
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
    pattern: "kpi",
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
    pattern: "iso",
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
    pattern: "documents",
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
    pattern: "notes",
    permission: "notes.view",
    quickActions: [{ label: "Tạo ghi chú", path: "/dashboard/notes", icon: Plus, anyPermissions: ["notes.create", "notes.view"] }],
  },
  {
    label: "Bản đồ lô",
    group: "Vùng nguyên liệu",
    description: "Bản đồ vườn cây, lô cao su & thông tin tọa độ",
    path: "/dashboard/map",
    icon: MapIcon,
    theme: "emerald",
    pattern: "map",
    permission: "map.view",
    quickActions: [{ label: "Mở bản đồ lô", path: "/dashboard/map" }],
  },
  {
    label: "EUDR / Truy xuất",
    group: "Vùng nguyên liệu",
    description: "Truy xuất nguồn gốc lô vườn & hồ sơ DDS",
    path: "/dashboard/eudr",
    icon: ShieldCheck,
    theme: "teal",
    pattern: "eudr",
    permission: "eudr.view",
    quickActions: [{ label: "Tra cứu EUDR", path: "/dashboard/eudr/lookup" }],
  },
  {
    label: "Cài đặt",
    group: "Hệ thống",
    description: "Cấu hình nhà máy, phân quyền & danh mục",
    path: "/dashboard/settings",
    icon: Settings,
    theme: "slate",
    pattern: "settings",
    permission: "settings.view",
    quickActions: [{ label: "Mở cài đặt", path: "/dashboard/settings" }],
  },
]

// Hoa văn nền SVG mờ nhẹ gắn trực tiếp với nghiệp vụ của từng module (opacity 0.17 → 0.25 khi hover).
function ModuleBgPattern({ kind }: { kind: PatternKind }) {
  const cls =
    "pointer-events-none absolute -right-2 -bottom-3 h-40 w-40 opacity-[0.17] transition-all duration-500 group-hover:scale-105 group-hover:-rotate-2 group-hover:opacity-[0.25]"
  switch (kind) {
    case "product":
      return (
        <svg viewBox="0 0 160 160" fill="none" stroke="currentColor" strokeWidth="2.2" className={cls}>
          <path d="M52 46l36-20 36 20v42l-36 20-36-20z" />
          <path d="M52 46l36 20 36-20M88 66v42" />
          <rect x="24" y="92" width="38" height="38" rx="6" />
          <path d="M32 100h8v8h-8zM46 100h8v8h-8zM32 114h8v8h-8zM48 116h6v6h-6z" fill="currentColor" opacity="0.55" />
        </svg>
      )
    case "maintenance":
      return (
        <svg viewBox="0 0 160 160" fill="none" stroke="currentColor" strokeWidth="2.2" className={cls}>
          <circle cx="98" cy="86" r="22" />
          <circle cx="98" cy="86" r="40" strokeDasharray="10 8" />
          <circle cx="48" cy="116" r="12" />
          <circle cx="48" cy="116" r="24" strokeDasharray="7 6" />
        </svg>
      )
    case "process":
      return (
        <svg viewBox="0 0 160 160" fill="none" stroke="currentColor" strokeWidth="2.2" className={cls}>
          <path d="M18 118h124M18 90h124M18 62h124" strokeDasharray="4 6" opacity="0.55" />
          <path d="M18 106c14-28 24-28 36 0s22 24 34-8 22-36 36-4 14 22 22 8" strokeWidth="3" />
          <circle cx="54" cy="106" r="4" fill="currentColor" />
          <circle cx="88" cy="98" r="4" fill="currentColor" />
          <circle cx="124" cy="94" r="4" fill="currentColor" />
        </svg>
      )
    case "attendance":
      return (
        <svg viewBox="0 0 160 160" fill="none" stroke="currentColor" strokeWidth="2.2" className={cls}>
          <rect x="34" y="38" width="98" height="92" rx="12" />
          <path d="M34 64h98M62 28v18M104 28v18" />
          <rect x="48" y="78" width="18" height="14" rx="3" />
          <rect x="74" y="78" width="18" height="14" rx="3" />
          <rect x="100" y="78" width="18" height="14" rx="3" />
          <path d="M52 108l10 10 22-22" strokeWidth="3.2" />
        </svg>
      )
    case "kpi":
      return (
        <svg viewBox="0 0 160 160" fill="none" stroke="currentColor" strokeWidth="2.2" className={cls}>
          <circle cx="96" cy="92" r="46" />
          <circle cx="96" cy="92" r="30" />
          <circle cx="96" cy="92" r="14" />
          <path d="M28 124l28-26 16 14 34-36" strokeWidth="3" />
          <path d="M92 76h14v14" />
        </svg>
      )
    case "notes":
      return (
        <svg viewBox="0 0 160 160" fill="none" stroke="currentColor" strokeWidth="2.2" className={cls}>
          <rect x="40" y="34" width="84" height="104" rx="10" />
          <path d="M56 60h52M56 80h52M56 100h34" />
          <path d="M104 114l26-26 8 8-26 26-12 4z" fill="currentColor" opacity="0.35" />
        </svg>
      )
    case "map":
      return (
        <svg viewBox="0 0 160 160" fill="none" stroke="currentColor" strokeWidth="2" className={cls}>
          <path d="M22 110c24-22 42 12 68-14s36-38 56-16" />
          <path d="M20 132c28-18 48 10 74-12s38-34 54-12" opacity="0.65" />
          <polygon points="48,54 88,42 118,68 96,104 54,94" strokeDasharray="5 4" />
          <path d="M94 58a14 14 0 0 1 28 0c0 12-14 26-14 26S94 70 94 58z" />
          <circle cx="108" cy="58" r="4" fill="currentColor" />
        </svg>
      )
    case "eudr":
      return (
        <svg viewBox="0 0 160 160" fill="none" stroke="currentColor" strokeWidth="2.2" className={cls}>
          <path d="M88 28l44 16v38c0 30-19 52-44 62-25-10-44-32-44-62V44z" />
          <path d="M68 106c0-26 16-42 38-46-2 24-16 42-38 46z" />
          <path d="M68 106L94 74" />
        </svg>
      )
    case "dispatch":
      return (
        <svg viewBox="0 0 160 160" fill="none" stroke="currentColor" strokeWidth="2.2" className={cls}>
          <path d="M24 120c20-26 42-10 60-32s34-36 52-18" strokeDasharray="6 5" />
          <rect x="44" y="64" width="54" height="34" rx="5" />
          <path d="M98 74h22l12 14v10h-34z" />
          <circle cx="62" cy="104" r="9" />
          <circle cx="116" cy="104" r="9" />
        </svg>
      )
    case "output":
      return (
        <svg viewBox="0 0 160 160" fill="none" stroke="currentColor" strokeWidth="2.2" className={cls}>
          <rect x="34" y="92" width="18" height="36" rx="4" />
          <rect x="64" y="70" width="18" height="58" rx="4" />
          <rect x="94" y="48" width="18" height="80" rx="4" />
          <path d="M128 38c8 12 14 20 14 28a14 14 0 1 1-28 0c0-8 6-16 14-28z" />
        </svg>
      )
    case "storage":
      return (
        <svg viewBox="0 0 160 160" fill="none" stroke="currentColor" strokeWidth="2.2" className={cls}>
          <rect x="30" y="48" width="100" height="76" rx="8" />
          <path d="M64 48v76M96 48v76M30 86h100" />
          <path d="M40 106c10-6 20 6 30 0s20-6 30 0 20 6 24 0" opacity="0.6" />
        </svg>
      )
    case "inventory":
    case "warehouse":
      return (
        <svg viewBox="0 0 160 160" fill="none" stroke="currentColor" strokeWidth="2.2" className={cls}>
          <path d="M24 62l56-26 56 26v66H24z" />
          <rect x="44" y="82" width="28" height="22" rx="3" />
          <rect x="82" y="82" width="28" height="22" rx="3" />
          <rect x="64" y="56" width="28" height="20" rx="3" />
        </svg>
      )
    case "quality":
      return (
        <svg viewBox="0 0 160 160" fill="none" stroke="currentColor" strokeWidth="2.2" className={cls}>
          <path d="M74 34h28M80 34v30l-28 50a10 10 0 0 0 9 15h54a10 10 0 0 0 9-15L96 64V34" />
          <path d="M62 104c12-6 24 6 36 0s16-4 22 0" />
          <circle cx="82" cy="88" r="3.5" fill="currentColor" />
          <circle cx="96" cy="96" r="2.5" fill="currentColor" />
        </svg>
      )
    case "export":
      return (
        <svg viewBox="0 0 160 160" fill="none" stroke="currentColor" strokeWidth="2.2" className={cls}>
          <rect x="34" y="56" width="84" height="52" rx="6" />
          <path d="M54 56v52M76 56v52M98 56v52" opacity="0.55" />
          <path d="M22 126c16-8 28 8 44 0s28 8 44 0 24 6 32 0" />
          <path d="M98 34h28v28M126 34L96 64" />
        </svg>
      )
    case "purchase":
      return (
        <svg viewBox="0 0 160 160" fill="none" stroke="currentColor" strokeWidth="2.2" className={cls}>
          <path d="M28 48h18l14 52h58l12-36H50" />
          <circle cx="66" cy="118" r="8" />
          <circle cx="110" cy="118" r="8" />
          <path d="M84 74l8 8 16-16" strokeWidth="2.8" />
        </svg>
      )
    case "norms":
      return (
        <svg viewBox="0 0 160 160" fill="none" stroke="currentColor" strokeWidth="2.2" className={cls}>
          <path d="M84 36v88M52 124h64M42 56h84" />
          <path d="M42 56l-14 28h28zM126 56l-14 28h28z" />
        </svg>
      )
    case "iso":
    case "documents":
      return (
        <svg viewBox="0 0 160 160" fill="none" stroke="currentColor" strokeWidth="2.2" className={cls}>
          <path d="M44 32h52l24 24v74a8 8 0 0 1-8 8H44a8 8 0 0 1-8-8V40a8 8 0 0 1 8-8z" />
          <path d="M96 32v24h24M52 74h48M52 92h48M52 110h28" />
          <circle cx="102" cy="112" r="14" />
        </svg>
      )
    case "settings":
    default:
      return (
        <svg viewBox="0 0 160 160" fill="none" stroke="currentColor" strokeWidth="2.2" className={cls}>
          <circle cx="96" cy="90" r="20" />
          <circle cx="96" cy="90" r="42" strokeDasharray="14 10" />
          <circle cx="96" cy="90" r="6" fill="currentColor" />
        </svg>
      )
  }
}

type LauncherLayoutPref = {
  order: string[]
  iconScale: number
  widePaths: string[]
}

const DEFAULT_LAYOUT_PREF: LauncherLayoutPref = {
  order: [],
  iconScale: 1,
  widePaths: [],
}

function layoutStorageKey(userId?: string | null): string {
  return userId ? `erp_launcher_layout_v1:${userId}` : "erp_launcher_layout_v1:anon"
}

function clampScale(v: number): number {
  if (!Number.isFinite(v)) return 1
  return Math.min(1.3, Math.max(0.85, Math.round(v * 100) / 100))
}

function readStoredLayoutPref(userId?: string | null): LauncherLayoutPref {
  if (typeof window === "undefined") return DEFAULT_LAYOUT_PREF
  try {
    const raw = localStorage.getItem(layoutStorageKey(userId))
    if (!raw) return DEFAULT_LAYOUT_PREF
    const parsed = JSON.parse(raw) as Partial<LauncherLayoutPref>
    return {
      order: Array.isArray(parsed.order) ? parsed.order.filter((x): x is string => typeof x === "string") : [],
      iconScale: typeof parsed.iconScale === "number" ? clampScale(parsed.iconScale) : 1,
      widePaths: Array.isArray(parsed.widePaths) ? parsed.widePaths.filter((x): x is string => typeof x === "string") : [],
    }
  } catch {
    return DEFAULT_LAYOUT_PREF
  }
}

function saveStoredLayoutPref(userId: string | undefined | null, pref: LauncherLayoutPref) {
  if (typeof window === "undefined") return
  try {
    localStorage.setItem(layoutStorageKey(userId), JSON.stringify(pref))
  } catch {
    // WebView chặn storage
  }
}

function canSeeQuickAction(user: SessionUser | null, action: QuickActionDef): boolean {
  if (!action.anyPermissions || action.anyPermissions.length === 0) return true
  return action.anyPermissions.some((perm) => hasPermission(user, perm))
}

function getGreetingByHour(lang: LauncherLang): string {
  const hourStr = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(new Date())
  const h = Number(hourStr) || 8
  const ui = LAUNCHER_UI[lang]
  if (h < 12) return ui.greetingMorning
  if (h < 18) return ui.greetingAfternoon
  return ui.greetingEvening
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
  const userId = user?.id || ""
  const [search, setSearch] = useState("")
  const [customizing, setCustomizing] = useState(false)
  const [dragPath, setDragPath] = useState<string | null>(null)
  const [dragOverPath, setDragOverPath] = useState<string | null>(null)
  const [resizeHintPct, setResizeHintPct] = useState<number | null>(null)

  // Ngôn ngữ Việt / Khmer đồng bộ với Header của layout.tsx (mặc định Tiếng Việt).
  const [langState, setLangState] = useState<{ uid: string; lang: LauncherLang } | null>(null)
  useEffect(() => {
    const unsub = onLauncherLangChange((l) => setLangState({ uid: userId, lang: l }))
    let alive = true
    void Promise.resolve().then(() => {
      if (!alive) return
      setLangState({ uid: userId, lang: getStoredLauncherLang(userId) })
    })
    return () => {
      alive = false
      unsub()
    }
  }, [userId])
  const lang: LauncherLang = langState && langState.uid === userId ? langState.lang : "vi"
  const ui = LAUNCHER_UI[lang]

  // Tùy chỉnh sắp xếp & kích thước icon theo userId.
  const [layoutState, setLayoutState] = useState<{ uid: string; pref: LauncherLayoutPref } | null>(null)
  useEffect(() => {
    let alive = true
    void Promise.resolve().then(() => {
      if (!alive) return
      setLayoutState({ uid: userId, pref: readStoredLayoutPref(userId) })
    })
    return () => {
      alive = false
    }
  }, [userId])
  const layoutPref: LauncherLayoutPref =
    layoutState && layoutState.uid === userId ? layoutState.pref : DEFAULT_LAYOUT_PREF

  const updateLayoutPref = (updater: (prev: LauncherLayoutPref) => LauncherLayoutPref) => {
    const cur = layoutState && layoutState.uid === userId ? layoutState.pref : readStoredLayoutPref(userId)
    const next = updater(cur)
    setLayoutState({ uid: userId, pref: next })
    saveStoredLayoutPref(userId, next)
  }

  // Số phiếu chấm công chưa gửi văn phòng (hiển thị ngay trên thẻ Chấm công).
  const [unsentState, setUnsentState] = useState<{ key: string; count: number }>({ key: "", count: 0 })
  const canCheckAtt = canUserCheckAttendance(user)
  const unsentKey = factoryId && userId && canCheckAtt ? `${factoryId}:${userId}` : ""

  useEffect(() => {
    if (!factoryId || !userId || !canCheckAtt) return
    const key = `${factoryId}:${userId}`
    let alive = true
    void fetchMyUnsentSections(factoryId, user, 14)
      .then((res) => {
        if (alive) setUnsentState({ key, count: res.items.length })
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [factoryId, userId, user, canCheckAtt])

  const unsentCount = unsentKey && unsentState.key === unsentKey ? unsentState.count : 0

  const available = useMemo(() => {
    const permitted = MODULES.filter((m) => !m.permission || hasPermission(user, m.permission))
    if (layoutPref.order.length === 0) return permitted
    const rank = new Map<string, number>(layoutPref.order.map((p, idx) => [p, idx]))
    return [...permitted].sort((a, b) => {
      const ra = rank.has(a.path) ? (rank.get(a.path) as number) : 9999
      const rb = rank.has(b.path) ? (rank.get(b.path) as number) : 9999
      if (ra !== rb) return ra - rb
      return permitted.indexOf(a) - permitted.indexOf(b)
    })
  }, [user, layoutPref.order])

  const moduleCopy = (m: ModuleDef) => {
    if (lang === "km") {
      const km = MODULE_KM_TRANSLATIONS[m.path]
      if (km) {
        return {
          label: km.label,
          group: km.group,
          description: km.description,
          quickActionLabel: (raw: string) => km.quickActions[raw] || raw,
        }
      }
    }
    return {
      label: m.label,
      group: m.group,
      description: m.description,
      quickActionLabel: (raw: string) => raw,
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return available
    return available.filter((m) => {
      const km = MODULE_KM_TRANSLATIONS[m.path]
      return (
        m.label.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.group.toLowerCase().includes(q) ||
        (km ? km.label.toLowerCase().includes(q) || km.description.toLowerCase().includes(q) : false)
      )
    })
  }, [available, search])

  const heroQuickActions = useMemo(() => {
    const out: Array<{ label: string; path: string; icon?: LucideIcon }> = []
    for (const m of available) {
      const km = lang === "km" ? MODULE_KM_TRANSLATIONS[m.path] : undefined
      for (const act of m.quickActions || []) {
        if (canSeeQuickAction(user, act)) {
          out.push({
            label: km?.quickActions[act.label] || act.label,
            path: act.path,
            icon: act.icon,
          })
        }
      }
      if (out.length >= 4) break
    }
    return out.slice(0, 4)
  }, [available, user, lang])

  // Kéo-thả sắp xếp thứ tự thẻ.
  const reorderCards = (fromPath: string, toPath: string) => {
    if (!fromPath || !toPath || fromPath === toPath) return
    const currentPaths = available.map((m) => m.path)
    const fromIdx = currentPaths.indexOf(fromPath)
    const toIdx = currentPaths.indexOf(toPath)
    if (fromIdx < 0 || toIdx < 0) return
    const next = [...currentPaths]
    const [moved] = next.splice(fromIdx, 1)
    next.splice(toIdx, 0, moved)
    updateLayoutPref((prev) => ({ ...prev, order: next }))
  }

  const moveCardStep = (path: string, delta: -1 | 1) => {
    const currentPaths = available.map((m) => m.path)
    const idx = currentPaths.indexOf(path)
    const target = idx + delta
    if (idx < 0 || target < 0 || target >= currentPaths.length) return
    reorderCards(path, currentPaths[target])
  }

  const onCardDragStart = (e: DragEvent<HTMLDivElement>, path: string) => {
    if (!customizing) return
    setDragPath(path)
    e.dataTransfer.effectAllowed = "move"
    e.dataTransfer.setData("text/plain", path)
  }

  const onCardDrop = (e: DragEvent<HTMLDivElement>, targetPath: string) => {
    if (!customizing) return
    e.preventDefault()
    const source = dragPath || e.dataTransfer.getData("text/plain")
    setDragPath(null)
    setDragOverPath(null)
    if (source) reorderCards(source, targetPath)
  }

  // Kéo tay nắm góc phải-dưới để phóng to / thu nhỏ icon & mở rộng/thu hẹp thẻ.
  const resizeDragRef = useRef<{
    path: string
    startX: number
    startY: number
    startScale: number
    wasWide: boolean
  } | null>(null)

  const onResizePointerDown = (e: PointerEvent<HTMLButtonElement>, path: string) => {
    e.preventDefault()
    e.stopPropagation()
    const wasWide = layoutPref.widePaths.includes(path)
    resizeDragRef.current = {
      path,
      startX: e.clientX,
      startY: e.clientY,
      startScale: layoutPref.iconScale,
      wasWide,
    }
    setResizeHintPct(Math.round(layoutPref.iconScale * 100))
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // ignore
    }
  }

  const onResizePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const st = resizeDragRef.current
    if (!st) return
    const dx = e.clientX - st.startX
    const dy = e.clientY - st.startY
    // Kéo chéo (dx + dy) điều chỉnh kích thước icon; kéo ngang mạnh bật/tắt thẻ rộng 2 cột.
    const nextScale = clampScale(st.startScale + (dx + dy) / 260)
    const nextWide =
      dx > 90 ? true : dx < -90 ? false : st.wasWide
    setResizeHintPct(Math.round(nextScale * 100))
    updateLayoutPref((prev) => {
      const hasWide = prev.widePaths.includes(st.path)
      const widePaths =
        nextWide === hasWide
          ? prev.widePaths
          : nextWide
            ? [...prev.widePaths, st.path]
            : prev.widePaths.filter((p) => p !== st.path)
      return { ...prev, iconScale: nextScale, widePaths }
    })
  }

  const onResizePointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    if (!resizeDragRef.current) return
    resizeDragRef.current = null
    setResizeHintPct(null)
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
  }

  const allowedAiModules = useMemo(() => getAllowedAssistantModules(user), [user])
  const canUseAi = canUserUseErpAiAssistant(user) && allowedAiModules.length > 0
  const displayName = (user?.full_name || user?.username || "").trim()
  const greeting = getGreetingByHour(lang)
  const todayStr = formatFactoryDateVN()
  const compactMode = available.length <= 6
  const showFooterUtilities = compactMode && !search.trim()
  const iconScale = layoutPref.iconScale
  const iconBoxPx = Math.round(48 * iconScale)
  const iconGlyphPx = Math.round(22 * iconScale)
  const allowWideCards = available.length > 2

  return (
    <div className={`mx-auto max-w-6xl space-y-5 ${lang === "km" ? "font-khmer-ui" : ""}`}>
      {/* ── Hero Workspace Banner ── */}
      <section className="launcher-hero-in relative overflow-hidden rounded-2xl border border-[#2f5d52]/20 bg-gradient-to-br from-[#1c3a32] via-[#264c43] to-[#2f5d52] p-5 text-white shadow-md sm:p-6">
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
                {available.length} {ui.countSuffix}
              </span>
            </div>

            <h1 className="text-xl font-extrabold tracking-tight text-white sm:text-2xl">
              {displayName ? `${greeting}, ${displayName}` : ui.defaultHeading}
            </h1>
            <p className="max-w-2xl text-xs leading-relaxed text-emerald-50/85 sm:text-sm">
              {ui.heroSubtitle}
            </p>
          </div>

          <div className="flex flex-col gap-2.5 lg:items-end">
            <div className="flex flex-wrap items-center gap-2 lg:justify-end">
              {available.length > 6 ? (
                <div className="relative w-full shrink-0 sm:w-64">
                  <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-emerald-100/75" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={ui.searchPlaceholder}
                    className="h-9 w-full rounded-xl border border-white/25 bg-white/15 pl-9 pr-8 text-xs font-semibold text-white placeholder:text-emerald-100/70 backdrop-blur-xs outline-none transition-colors focus:border-white/50 focus:bg-white/20"
                  />
                  {search ? (
                    <button
                      type="button"
                      onClick={() => setSearch("")}
                      aria-label={ui.clearSearch}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-emerald-100/80 hover:bg-white/15 hover:text-white"
                    >
                      <X size={14} />
                    </button>
                  ) : null}
                </div>
              ) : heroQuickActions.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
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

              {available.length > 1 && (
                <button
                  type="button"
                  onClick={() => setCustomizing((v) => !v)}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-all active:scale-[0.98] ${
                    customizing
                      ? "border-emerald-300 bg-white text-[#1c3a32] shadow-sm"
                      : "border-white/25 bg-white/12 text-white hover:border-white/45 hover:bg-white/22"
                  }`}
                >
                  {customizing ? <Check size={13} /> : <SlidersHorizontal size={13} />}
                  <span>{customizing ? ui.done : ui.customize}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* ── Thanh công cụ tùy chỉnh sắp xếp & kích thước icon ── */}
      {customizing && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-white px-4 py-3 text-xs shadow-sm">
          <div className="flex min-w-0 items-center gap-2 text-slate-600">
            <SlidersHorizontal size={14} className="shrink-0 text-[#2f5d52]" />
            <span className="font-medium">{ui.customizeHint}</span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 font-bold text-slate-700">
              <span>{ui.iconSizeLabel}:</span>
              <input
                type="range"
                min={85}
                max={130}
                step={5}
                value={Math.round(iconScale * 100)}
                onChange={(e) => {
                  const next = clampScale(Number(e.target.value) / 100)
                  updateLayoutPref((prev) => ({ ...prev, iconScale: next }))
                }}
                className="h-1.5 w-24 cursor-pointer accent-[#2f5d52]"
              />
              <span className="w-10 text-right font-mono text-[#1c3a32]">{Math.round(iconScale * 100)}%</span>
            </label>

            <button
              type="button"
              onClick={() => updateLayoutPref(() => DEFAULT_LAYOUT_PREF)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-bold text-slate-600 transition-colors hover:bg-slate-100"
            >
              <RotateCcw size={12} />
              <span>{ui.resetLayout}</span>
            </button>

            <button
              type="button"
              onClick={() => setCustomizing(false)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#2f5d52] px-3 py-1.5 font-bold text-white transition-colors hover:bg-[#1c3a32]"
            >
              <Check size={12} />
              <span>{ui.done}</span>
            </button>
          </div>
        </div>
      )}

      {/* ── Lưới thẻ phân hệ ── */}
      {available.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-sm">
          {ui.noModules}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-sm">
          {ui.noSearchMatch.replace("{q}", search)}
        </div>
      ) : (
        <div className={`grid gap-4 ${getAdaptiveGridClass(filtered.length)}`}>
          {filtered.map((m, idx) => {
            const t = CARD_THEMES[m.theme]
            const copy = moduleCopy(m)
            const quickActions = (m.quickActions || []).filter((a) => canSeeQuickAction(user, a))
            const isAttendanceCard = m.path === "/dashboard/attendance"
            const isWide = allowWideCards && layoutPref.widePaths.includes(m.path)
            const isDragTarget = customizing && dragOverPath === m.path && dragPath !== m.path
            const unsentLabel =
              unsentCount === 1 ? ui.unsentOne : ui.unsentMany.replace("{n}", String(unsentCount))

            return (
              <div
                key={m.path}
                draggable={customizing}
                onDragStart={(e) => onCardDragStart(e, m.path)}
                onDragOver={(e) => {
                  if (!customizing) return
                  e.preventDefault()
                  if (dragOverPath !== m.path) setDragOverPath(m.path)
                }}
                onDragLeave={() => {
                  if (dragOverPath === m.path) setDragOverPath(null)
                }}
                onDrop={(e) => onCardDrop(e, m.path)}
                onDragEnd={() => {
                  setDragPath(null)
                  setDragOverPath(null)
                }}
                style={{ animationDelay: `${Math.min(idx, 10) * 55}ms` }}
                className={`launcher-card-in launcher-card-sheen group relative flex flex-col justify-between overflow-hidden rounded-2xl border bg-white shadow-[0_2px_10px_-3px_rgba(15,23,42,0.08)] transition-all duration-250 ${
                  isWide ? "md:col-span-2" : ""
                } ${
                  customizing
                    ? isDragTarget
                      ? "border-dashed border-2 border-[#2f5d52] ring-2 ring-emerald-200"
                      : "cursor-grab border-emerald-300/80 active:cursor-grabbing"
                    : `hover:-translate-y-1 ${t.cardBorder} ${t.cardHover}`
                }`}
              >
                {/* Thanh màu nhấn phía trên */}
                <div className={`relative z-10 h-1 w-full bg-gradient-to-r ${t.topBar}`} />

                {/* Lớp nền hoa văn SVG mờ nhẹ liên quan tới module */}
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-x-0 top-1 bottom-11 z-0 overflow-hidden ${t.patternColor}`}
                >
                  <div className={`absolute -bottom-10 -right-10 h-36 w-36 rounded-full blur-2xl ${t.tintGlow}`} />
                  <ModuleBgPattern kind={m.pattern} />
                </div>

                {/* Thanh điều khiển sắp xếp khi bật Tùy chỉnh */}
                {customizing && (
                  <div className="relative z-20 flex items-center justify-between border-b border-emerald-100 bg-emerald-50/70 px-3 py-1.5 text-[11px] font-bold text-[#1c3a32]">
                    <span className="inline-flex items-center gap-1" title={ui.dragHandleTitle}>
                      <GripVertical size={13} />
                      <span>#{idx + 1}</span>
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveCardStep(m.path, -1)}
                        title={ui.moveLeftTitle}
                        className="rounded border border-emerald-200 bg-white p-1 text-slate-700 hover:bg-emerald-100 disabled:opacity-35"
                      >
                        <ArrowLeft size={11} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === filtered.length - 1}
                        onClick={() => moveCardStep(m.path, 1)}
                        title={ui.moveRightTitle}
                        className="rounded border border-emerald-200 bg-white p-1 text-slate-700 hover:bg-emerald-100 disabled:opacity-35"
                      >
                        <ArrowRight size={11} />
                      </button>
                    </div>
                  </div>
                )}

                <Link
                  href={m.path}
                  onClick={(e) => {
                    if (customizing) e.preventDefault()
                  }}
                  className={`relative z-10 flex flex-1 flex-col justify-between ${compactMode ? "gap-4 p-5" : "gap-3 p-4"}`}
                >
                  <div className="flex items-start gap-3.5">
                    <div
                      style={{ width: `${iconBoxPx}px`, height: `${iconBoxPx}px` }}
                      className={`flex shrink-0 items-center justify-center rounded-2xl text-white shadow-md transition-transform duration-300 group-hover:scale-105 group-hover:-rotate-2 ${t.iconBox}`}
                    >
                      <m.icon size={iconGlyphPx} strokeWidth={2} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${t.groupBadge}`}>
                          {copy.group}
                        </span>
                        <ArrowUpRight
                          size={16}
                          className="shrink-0 text-slate-300 transition-all duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-slate-600"
                        />
                      </div>
                      <h2 className={`mt-1.5 text-base font-extrabold text-slate-800 transition-colors ${t.titleHover}`}>
                        {copy.label}
                      </h2>
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-500">
                        {copy.description}
                      </p>
                    </div>
                  </div>

                  {isAttendanceCard && unsentCount > 0 ? (
                    <div className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/95 px-2.5 py-1 text-[11px] font-bold text-amber-800">
                      <AlertTriangle size={12} className="shrink-0 text-amber-600" />
                      <span>{unsentLabel}</span>
                    </div>
                  ) : null}
                </Link>

                <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/88 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {quickActions.map((act) => {
                      const ActIcon = act.icon
                      return (
                        <Link
                          key={`${m.path}:${act.label}`}
                          href={act.path}
                          onClick={(e) => {
                            if (customizing) e.preventDefault()
                          }}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-all duration-200 active:scale-[0.98] ${t.pill} ${t.pillHover}`}
                        >
                          {ActIcon ? <ActIcon size={12} strokeWidth={2.5} /> : null}
                          <span>{copy.quickActionLabel(act.label)}</span>
                        </Link>
                      )
                    })}
                  </div>
                  <div className="ml-auto flex items-center gap-2">
                    <Link
                      href={m.path}
                      onClick={(e) => {
                        if (customizing) e.preventDefault()
                      }}
                      className={`inline-flex items-center gap-1 text-[11px] font-extrabold transition-all ${t.openLink}`}
                    >
                      <span>{ui.openModule}</span>
                      <ArrowRight size={12} className="transition-transform duration-200 group-hover:translate-x-0.5" />
                    </Link>

                    {customizing && (
                      <button
                        type="button"
                        onPointerDown={(e) => onResizePointerDown(e, m.path)}
                        onPointerMove={onResizePointerMove}
                        onPointerUp={onResizePointerUp}
                        onPointerCancel={onResizePointerUp}
                        title={ui.resizeHandleTitle}
                        style={{ touchAction: "none" }}
                        className="relative flex h-6 w-6 cursor-nwse-resize items-center justify-center rounded-md border border-emerald-300 bg-white text-[#2f5d52] shadow-2xs hover:bg-emerald-50"
                      >
                        <MoveDiagonal2 size={12} />
                        {resizeHintPct !== null && (
                          <span className="pointer-events-none absolute -top-7 right-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-white">
                            {resizeHintPct}%
                          </span>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* ── Khối tiện ích chân trang (khi số phân hệ ≤ 6 để trang cân đối) ── */}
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
                <div className="text-sm font-extrabold text-slate-800">{ui.accountTitle}</div>
                <p className="mt-0.5 text-xs text-slate-500">
                  {user?.full_name || "Người dùng"}
                  {user?.department ? ` · ${user.department}` : ""}
                  {" · "}
                  {ui.accountDesc}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Link
                href="/dashboard/settings"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 transition-colors hover:border-[#2f5d52]/40 hover:bg-emerald-50/70 hover:text-[#1c3a32]"
              >
                <KeyRound size={13} />
                <span>{ui.accountBtn}</span>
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
                  <div className="text-sm font-extrabold text-slate-800">{ui.aiTitle}</div>
                  <p className="mt-0.5 text-xs text-slate-500">{ui.aiDesc}</p>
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
                  <span>{ui.aiBtn}</span>
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
