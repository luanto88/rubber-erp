"use client"

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react"
import Link from "next/link"
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Boxes,
  CalendarCheck,
  Check,
  Columns2,
  FileOutput,
  FilePlus2,
  FileText,
  Flame,
  FlaskConical,
  GripVertical,
  Layers,
  Map as MapIcon,
  Minus,
  MoveDiagonal2,
  NotebookPen,
  Package,
  Plus,
  QrCode,
  RotateCcw,
  Scale,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Target,
  Truck,
  Upload,
  Warehouse,
  Wrench,
  type LucideIcon,
} from "lucide-react"
import { hasPermission, type AppRole, type SessionUser } from "@/lib/auth"
import {
  LAUNCHER_UI,
  MODULE_KM_TRANSLATIONS,
  type LauncherLang,
} from "@/lib/launcher-i18n"

export type ThemeKey =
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

export type QuickActionDef = {
  label: string
  path: string
  icon?: LucideIcon
  anyPermissions?: string[]
}

export type ModuleDef = {
  label: string
  group: string
  description: string
  path: string
  icon: LucideIcon
  theme: ThemeKey
  pattern: PatternKind
  permission?: string
  hiddenForRoles?: AppRole[]
  quickActions?: QuickActionDef[]
}

export const ERP_MODULES: ModuleDef[] = [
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
      { label: "Đối soát file", path: "/dashboard/output?action=reconcile", icon: Upload, anyPermissions: ["output.import"] },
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
      // Màn xem lò, xem được là ai có product.view; nút Điều khiển trong đó cần product.confirm_scan
      { label: "Lò Mủ tạp", path: "/dashboard/product/dryer", icon: Flame, anyPermissions: ["product.view"] },
      { label: "Lò Mủ nước", path: `/dashboard/product/dryer?dc=${encodeURIComponent("Mủ nước")}`, icon: Flame, anyPermissions: ["product.view"] },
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
    hiddenForRoles: ["customer"],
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
    hiddenForRoles: ["customer"],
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
    hiddenForRoles: ["customer"],
    quickActions: [{ label: "Mở cài đặt", path: "/dashboard/settings" }],
  },
]

function ModuleBgPattern({ kind }: { kind: PatternKind }) {
  const cls =
    "pointer-events-none absolute -right-2 -bottom-3 h-36 w-36 opacity-[0.15] transition-all duration-500 group-hover:scale-105 group-hover:-rotate-2 group-hover:opacity-[0.23]"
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

export type CardPref = {
  scale: number
  colSpan?: 1 | 2
}

type GridLayoutPref = {
  order: string[]
  cardPrefs: Record<string, CardPref>
}

const DEFAULT_LAYOUT: GridLayoutPref = { order: [], cardPrefs: {} }
const HOLD_DELAY_MS = 2000
const HOLD_SHOW_PROGRESS_MS = 250
const HOLD_MOVE_CANCEL_PX = 10

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now()
}

function clampScale(v: number): number {
  if (!Number.isFinite(v)) return 1
  return Math.min(1.35, Math.max(0.85, Math.round(v * 100) / 100))
}

function layoutKey(userId: string, scope: string, mode: "desktop" | "mobile") {
  return `erp_module_grid_v2:${userId || "anon"}:${scope}:${mode}`
}

function readLayout(userId: string, scope: string, mode: "desktop" | "mobile"): GridLayoutPref {
  if (typeof window === "undefined") return DEFAULT_LAYOUT
  try {
    const raw = localStorage.getItem(layoutKey(userId, scope, mode))
    if (!raw) return DEFAULT_LAYOUT
    const parsed = JSON.parse(raw) as Partial<GridLayoutPref>
    const order = Array.isArray(parsed.order) ? parsed.order.filter((x): x is string => typeof x === "string") : []
    const cardPrefs: Record<string, CardPref> = {}
    if (parsed.cardPrefs && typeof parsed.cardPrefs === "object") {
      for (const [k, v] of Object.entries(parsed.cardPrefs)) {
        if (!v || typeof v !== "object") continue
        const p = v as Partial<CardPref>
        cardPrefs[k] = {
          scale: clampScale(typeof p.scale === "number" ? p.scale : 1),
          colSpan: p.colSpan === 2 ? 2 : 1,
        }
      }
    }
    return { order, cardPrefs }
  } catch {
    return DEFAULT_LAYOUT
  }
}

function saveLayout(userId: string, scope: string, mode: "desktop" | "mobile", pref: GridLayoutPref) {
  if (typeof window === "undefined") return
  try {
    localStorage.setItem(layoutKey(userId, scope, mode), JSON.stringify(pref))
  } catch {
    // WebView may block storage
  }
}

export function canAccessModule(user: SessionUser | null, m: ModuleDef): boolean {
  if (m.hiddenForRoles && user?.role && m.hiddenForRoles.includes(user.role)) return false
  if (m.permission && !hasPermission(user, m.permission)) return false
  return true
}

export function canSeeQuickAction(user: SessionUser | null, action: QuickActionDef): boolean {
  if (!action.anyPermissions || action.anyPermissions.length === 0) return true
  return action.anyPermissions.some((perm) => hasPermission(user, perm))
}

export function getPermittedModules(user: SessionUser | null): ModuleDef[] {
  return ERP_MODULES.filter((m) => canAccessModule(user, m))
}

function getAdaptiveGridClass(count: number): string {
  if (count <= 1) return "grid-cols-1"
  if (count === 2) return "grid-cols-2"
  if (count === 3) return "grid-cols-2 lg:grid-cols-3"
  if (count === 4) return "grid-cols-2 lg:grid-cols-4"
  return "grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
}

export function CustomizableModuleGrid({
  user,
  storageScope,
  lang = "vi",
  search = "",
  customQuickActions,
  cardBadges,
  highlightPaths,
  emptyLabel,
  onOrderChange,
}: {
  user: SessionUser | null
  storageScope: string
  lang?: LauncherLang
  search?: string
  customQuickActions?: Record<string, ReactNode>
  cardBadges?: Record<string, ReactNode>
  highlightPaths?: string[]
  emptyLabel?: string
  onOrderChange?: (count: number) => void
}) {
  const userId = user?.id || ""
  const ui = LAUNCHER_UI[lang]

  const [viewportMode, setViewportMode] = useState<"desktop" | "mobile">("desktop")
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)")
    const sync = () => setViewportMode(mq.matches ? "desktop" : "mobile")
    sync()
    mq.addEventListener("change", sync)
    return () => mq.removeEventListener("change", sync)
  }, [])

  const [layoutState, setLayoutState] = useState<{ key: string; pref: GridLayoutPref } | null>(null)
  const currentKey = `${userId}:${storageScope}:${viewportMode}`

  useEffect(() => {
    let alive = true
    void Promise.resolve().then(() => {
      if (!alive) return
      setLayoutState({
        key: currentKey,
        pref: readLayout(userId, storageScope, viewportMode),
      })
    })
    return () => {
      alive = false
    }
  }, [currentKey, userId, storageScope, viewportMode])

  const layoutPref: GridLayoutPref =
    layoutState && layoutState.key === currentKey ? layoutState.pref : DEFAULT_LAYOUT

  const updatePref = useCallback(
    (updater: (prev: GridLayoutPref) => GridLayoutPref) => {
      setLayoutState((cur) => {
        const base = cur && cur.key === currentKey ? cur.pref : readLayout(userId, storageScope, viewportMode)
        const next = updater(base)
        saveLayout(userId, storageScope, viewportMode, next)
        return { key: currentKey, pref: next }
      })
    },
    [currentKey, userId, storageScope, viewportMode],
  )

  const [editMode, setEditMode] = useState(false)
  const [holdState, setHoldState] = useState<{ path: string; progress: number } | null>(null)
  const holdTimerRef = useRef<{
    path: string
    startX: number
    startY: number
    startAt: number
    rafId: number | null
    timeoutId: number | null
    pointerId: number
  } | null>(null)
  const suppressClickRef = useRef(false)

  // Drag reorder state (Pointer Events — works seamlessly on mobile touch & desktop mouse)
  const [dragState, setDragState] = useState<{
    path: string
    dx: number
    dy: number
    overPath: string | null
  } | null>(null)
  const dragRef = useRef<{
    path: string
    startX: number
    startY: number
    overPath: string | null
    pointerId: number
  } | null>(null)

  // Resize state
  const [resizingPath, setResizingPath] = useState<string | null>(null)
  const resizeRef = useRef<{
    path: string
    startX: number
    startY: number
    startScale: number
    startColSpan: 1 | 2
    pointerId: number
  } | null>(null)

  const clearHold = useCallback(() => {
    const h = holdTimerRef.current
    if (!h) return
    if (h.rafId != null) cancelAnimationFrame(h.rafId)
    if (h.timeoutId != null) window.clearTimeout(h.timeoutId)
    holdTimerRef.current = null
    setHoldState(null)
  }, [])

  useEffect(() => {
    return () => clearHold()
  }, [clearHold])

  useEffect(() => {
    if (!editMode) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEditMode(false)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [editMode])

  const available = useMemo(() => {
    const permitted = getPermittedModules(user)
    if (layoutPref.order.length === 0) return permitted
    const rank = new Map<string, number>(layoutPref.order.map((p, idx) => [p, idx]))
    return [...permitted].sort((a, b) => {
      const ra = rank.has(a.path) ? (rank.get(a.path) as number) : 9999
      const rb = rank.has(b.path) ? (rank.get(b.path) as number) : 9999
      if (ra !== rb) return ra - rb
      return permitted.indexOf(a) - permitted.indexOf(b)
    })
  }, [user, layoutPref.order])

  useEffect(() => {
    onOrderChange?.(available.length)
  }, [available.length, onOrderChange])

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

  const reorderCards = useCallback(
    (fromPath: string, toPath: string) => {
      if (!fromPath || !toPath || fromPath === toPath) return
      const currentPaths = available.map((m) => m.path)
      const fromIdx = currentPaths.indexOf(fromPath)
      const toIdx = currentPaths.indexOf(toPath)
      if (fromIdx < 0 || toIdx < 0) return
      const next = [...currentPaths]
      const [moved] = next.splice(fromIdx, 1)
      next.splice(toIdx, 0, moved)
      updatePref((prev) => ({ ...prev, order: next }))
    },
    [available, updatePref],
  )

  const moveCardStep = (path: string, delta: -1 | 1) => {
    const currentPaths = available.map((m) => m.path)
    const idx = currentPaths.indexOf(path)
    const target = idx + delta
    if (idx < 0 || target < 0 || target >= currentPaths.length) return
    reorderCards(path, currentPaths[target])
  }

  const updateCardPref = (path: string, patch: Partial<CardPref>) => {
    updatePref((prev) => {
      const cur = prev.cardPrefs[path] || { scale: 1, colSpan: 1 }
      return {
        ...prev,
        cardPrefs: {
          ...prev.cardPrefs,
          [path]: {
            scale: patch.scale !== undefined ? clampScale(patch.scale) : cur.scale,
            colSpan: patch.colSpan !== undefined ? patch.colSpan : cur.colSpan || 1,
          },
        },
      }
    })
  }

  // Long-press 2s handler (only active outside editMode)
  const onCardPointerDown = (e: ReactPointerEvent<HTMLDivElement>, path: string) => {
    if (editMode) return
    if (e.button !== 0 && e.pointerType === "mouse") return
    // Do not hijack clicks on interactive popovers/buttons explicitly marked
    const target = e.target as HTMLElement | null
    if (target?.closest("[data-no-longpress='true']")) return

    clearHold()
    const startX = e.clientX
    const startY = e.clientY
    const startAt = nowMs()
    const pointerId = e.pointerId

    const tick = () => {
      const h = holdTimerRef.current
      if (!h) return
      const elapsed = nowMs() - h.startAt
      if (elapsed >= HOLD_SHOW_PROGRESS_MS) {
        const pct = Math.min(1, (elapsed - HOLD_SHOW_PROGRESS_MS) / (HOLD_DELAY_MS - HOLD_SHOW_PROGRESS_MS))
        setHoldState({ path: h.path, progress: pct })
      }
      if (elapsed < HOLD_DELAY_MS) {
        h.rafId = requestAnimationFrame(tick)
      }
    }

    const timeoutId = window.setTimeout(() => {
      suppressClickRef.current = true
      try {
        navigator.vibrate?.(35)
      } catch {
        // ignore
      }
      clearHold()
      setEditMode(true)
    }, HOLD_DELAY_MS)

    const rafId = requestAnimationFrame(tick)
    holdTimerRef.current = { path, startX, startY, startAt, rafId, timeoutId, pointerId }
  }

  const onCardPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const h = holdTimerRef.current
    if (!h || h.pointerId !== e.pointerId) return
    const dist = Math.hypot(e.clientX - h.startX, e.clientY - h.startY)
    if (dist > HOLD_MOVE_CANCEL_PX) {
      clearHold()
    }
  }

  const onCardPointerEnd = () => {
    clearHold()
    if (suppressClickRef.current) {
      window.setTimeout(() => {
        suppressClickRef.current = false
      }, 250)
    }
  }

  // Drag handle / card reorder in editMode via Pointer Events
  const onDragStart = (e: ReactPointerEvent<HTMLElement>, path: string) => {
    if (!editMode) return
    if (e.button !== 0 && e.pointerType === "mouse") return
    e.preventDefault()
    e.stopPropagation()
    dragRef.current = {
      path,
      startX: e.clientX,
      startY: e.clientY,
      overPath: null,
      pointerId: e.pointerId,
    }
    setDragState({ path, dx: 0, dy: 0, overPath: null })
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // ignore
    }
  }

  const onDragMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    let overPath: string | null = null
    const els = document.elementsFromPoint(e.clientX, e.clientY)
    for (const el of els) {
      const cardEl = (el as HTMLElement).closest?.("[data-widget-card-path]") as HTMLElement | null
      const found = cardEl?.getAttribute("data-widget-card-path")
      if (found && found !== d.path) {
        overPath = found
        break
      }
    }
    d.overPath = overPath
    setDragState({ path: d.path, dx, dy, overPath })
  }

  const onDragEnd = (e: ReactPointerEvent<HTMLElement>) => {
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
    if (d.overPath && d.overPath !== d.path) {
      reorderCards(d.path, d.overPath)
    }
    dragRef.current = null
    setDragState(null)
  }

  // Bottom-right resize handle (scales ENTIRE card + text proportionally & toggles colSpan on strong horizontal pull)
  const onResizeStart = (e: ReactPointerEvent<HTMLButtonElement>, path: string) => {
    if (!editMode) return
    e.preventDefault()
    e.stopPropagation()
    const cur = layoutPref.cardPrefs[path] || { scale: 1, colSpan: 1 }
    resizeRef.current = {
      path,
      startX: e.clientX,
      startY: e.clientY,
      startScale: cur.scale,
      startColSpan: cur.colSpan === 2 ? 2 : 1,
      pointerId: e.pointerId,
    }
    setResizingPath(path)
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // ignore
    }
  }

  const onResizeMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const r = resizeRef.current
    if (!r || r.pointerId !== e.pointerId) return
    const dx = e.clientX - r.startX
    const dy = e.clientY - r.startY
    const nextScale = clampScale(r.startScale + (dx + dy) / 220)
    const nextColSpan: 1 | 2 = dx > 75 ? 2 : dx < -75 ? 1 : r.startColSpan
    updateCardPref(r.path, { scale: nextScale, colSpan: nextColSpan })
  }

  const onResizeEnd = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const r = resizeRef.current
    if (!r || r.pointerId !== e.pointerId) return
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
    resizeRef.current = null
    setResizingPath(null)
  }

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

  const allowWide = available.length > 1
  const highlightSet = useMemo(() => new Set(highlightPaths || []), [highlightPaths])

  if (available.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-sm">
        {emptyLabel || ui.noModules}
      </div>
    )
  }

  if (filtered.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-sm">
        {ui.noSearchMatch.replace("{q}", search)}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {editMode && (
        <div className="sticky top-2 z-30 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-300 bg-white/95 px-3.5 py-2.5 text-xs shadow-lg backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-2 text-[#1c3a32]">
            <span className="inline-flex h-2 w-2 shrink-0 rounded-full bg-emerald-500 launcher-live-dot" />
            <span className="font-bold">{ui.editModeHint}</span>
            <span className="hidden rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 sm:inline">
              {viewportMode === "desktop" ? "Desktop" : "Mobile"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => updatePref(() => DEFAULT_LAYOUT)}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-bold text-slate-600 transition-colors hover:bg-slate-100"
            >
              <RotateCcw size={12} />
              <span>{ui.resetLayout}</span>
            </button>
            <button
              type="button"
              onClick={() => setEditMode(false)}
              className="inline-flex items-center gap-1 rounded-xl bg-[#2f5d52] px-3 py-1.5 font-bold text-white shadow-xs transition-colors hover:bg-[#1c3a32]"
            >
              <Check size={12} />
              <span>{ui.done}</span>
            </button>
          </div>
        </div>
      )}

      <div className={`grid gap-3 sm:gap-4 ${getAdaptiveGridClass(filtered.length)}`}>
        {filtered.map((m, idx) => {
          const t = CARD_THEMES[m.theme]
          const copy = moduleCopy(m)
          const quickActions = (m.quickActions || []).filter((a) => canSeeQuickAction(user, a))
          const customAction = customQuickActions?.[m.path]
          const badgeNode = cardBadges?.[m.path]
          const isHighlighted = highlightSet.has(m.path)

          const pref = layoutPref.cardPrefs[m.path] || { scale: 1, colSpan: 1 }
          const s = pref.scale
          const isWide = allowWide && pref.colSpan === 2

          const isHolding = holdState?.path === m.path
          const isDragging = dragState?.path === m.path
          const isDropTarget = Boolean(editMode && dragState?.overPath === m.path && dragState.path !== m.path)
          const isResizing = resizingPath === m.path

          // Proportional dimensions so ENTIRE card + text scale together like Android widgets
          const pad = Math.round((viewportMode === "mobile" ? 12 : 16) * s)
          const footerPadX = Math.round((viewportMode === "mobile" ? 10 : 16) * s)
          const footerPadY = Math.round(9 * s)
          const iconBox = Math.round((viewportMode === "mobile" ? 38 : 46) * s)
          const iconGlyph = Math.round((viewportMode === "mobile" ? 18 : 21) * s)
          const titlePx = Math.round((viewportMode === "mobile" ? 13.5 : 15.5) * s * 10) / 10
          const descPx = Math.round((viewportMode === "mobile" ? 11 : 12) * s * 10) / 10
          const badgePx = Math.round((viewportMode === "mobile" ? 9 : 10) * s * 10) / 10
          const pillPx = Math.round((viewportMode === "mobile" ? 10 : 11) * s * 10) / 10
          const minH = Math.round((viewportMode === "mobile" ? 128 : 148) * s)

          return (
            <div
              key={m.path}
              data-widget-card-path={m.path}
              onPointerDown={(e) => onCardPointerDown(e, m.path)}
              onPointerMove={onCardPointerMove}
              onPointerUp={onCardPointerEnd}
              onPointerCancel={onCardPointerEnd}
              onContextMenu={(e) => {
                if (isHolding || editMode) e.preventDefault()
              }}
              style={{
                minHeight: `${minH}px`,
                animationDelay: `${Math.min(idx, 10) * 35}ms`,
                transform: isDragging
                  ? `translate3d(${dragState.dx}px, ${dragState.dy}px, 0) scale(1.03)`
                  : undefined,
                zIndex: isDragging ? 40 : isResizing ? 35 : undefined,
                touchAction: isDragging ? "none" : undefined,
              }}
              className={`launcher-card-in launcher-card-sheen group relative flex flex-col justify-between overflow-hidden rounded-2xl border bg-white shadow-[0_2px_10px_-3px_rgba(15,23,42,0.08)] transition-all duration-200 select-none ${
                isWide ? "col-span-2" : "col-span-1"
              } ${
                isDragging
                  ? "pointer-events-none opacity-92 shadow-2xl ring-2 ring-emerald-500 border-emerald-400"
                  : isDropTarget
                    ? "border-2 border-dashed border-[#2f5d52] ring-2 ring-emerald-200 bg-emerald-50/30"
                    : editMode
                      ? "border-emerald-300/90 ring-1 ring-emerald-200/70 widget-jiggle"
                      : isHighlighted
                        ? "border-teal-300 ring-1 ring-teal-200/60 hover:-translate-y-0.5 hover:shadow-lg"
                        : `hover:-translate-y-0.5 ${t.cardBorder} ${t.cardHover}`
              }`}
            >
              {/* Long-press 2s progress bar */}
              {isHolding && (
                <div className="pointer-events-none absolute inset-x-0 top-0 z-30 h-1.5 bg-emerald-100/80">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-[width] duration-75"
                    style={{ width: `${Math.round(holdState.progress * 100)}%` }}
                  />
                </div>
              )}

              {/* Top accent bar */}
              <div className={`relative z-10 h-1 w-full bg-gradient-to-r ${t.topBar}`} />

              {/* Watermark pattern */}
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute inset-x-0 top-1 bottom-10 z-0 overflow-hidden ${t.patternColor}`}
              >
                <div className={`absolute -bottom-10 -right-10 h-36 w-36 rounded-full blur-2xl ${t.tintGlow}`} />
                <ModuleBgPattern kind={m.pattern} />
              </div>

              {/* Edit mode toolbar */}
              {editMode && (
                <div className="relative z-20 flex items-center justify-between gap-1 border-b border-emerald-100 bg-emerald-50/90 px-2 py-1 text-[10px] font-bold text-[#1c3a32]">
                  <button
                    type="button"
                    onPointerDown={(e) => onDragStart(e, m.path)}
                    onPointerMove={onDragMove}
                    onPointerUp={onDragEnd}
                    onPointerCancel={onDragEnd}
                    style={{ touchAction: "none" }}
                    title={ui.dragHandleTitle}
                    className="inline-flex cursor-grab items-center gap-0.5 rounded-md bg-white px-1.5 py-1 border border-emerald-200 active:cursor-grabbing"
                  >
                    <GripVertical size={12} />
                    <span>#{idx + 1}</span>
                  </button>

                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => updateCardPref(m.path, { scale: s - 0.1 })}
                      disabled={s <= 0.85}
                      className="rounded border border-emerald-200 bg-white p-1 hover:bg-emerald-100 disabled:opacity-35"
                      title="Thu nhỏ thẻ"
                    >
                      <Minus size={10} />
                    </button>
                    <button
                      type="button"
                      onClick={() => updateCardPref(m.path, { scale: s + 0.1 })}
                      disabled={s >= 1.35}
                      className="rounded border border-emerald-200 bg-white p-1 hover:bg-emerald-100 disabled:opacity-35"
                      title="Phóng to thẻ"
                    >
                      <Plus size={10} />
                    </button>
                    {allowWide && (
                      <button
                        type="button"
                        onClick={() => updateCardPref(m.path, { colSpan: isWide ? 1 : 2 })}
                        className={`inline-flex items-center gap-0.5 rounded border px-1 py-1 text-[9px] font-extrabold ${
                          isWide
                            ? "border-[#2f5d52] bg-[#2f5d52] text-white"
                            : "border-emerald-200 bg-white text-slate-700 hover:bg-emerald-100"
                        }`}
                        title="Đổi độ rộng 1 cột / 2 cột"
                      >
                        <Columns2 size={10} />
                        <span>{isWide ? "2×" : "1×"}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveCardStep(m.path, -1)}
                      className="hidden rounded border border-emerald-200 bg-white p-1 hover:bg-emerald-100 disabled:opacity-35 sm:inline-flex"
                      title={ui.moveLeftTitle}
                    >
                      <ArrowLeft size={10} />
                    </button>
                    <button
                      type="button"
                      disabled={idx === filtered.length - 1}
                      onClick={() => moveCardStep(m.path, 1)}
                      className="hidden rounded border border-emerald-200 bg-white p-1 hover:bg-emerald-100 disabled:opacity-35 sm:inline-flex"
                      title={ui.moveRightTitle}
                    >
                      <ArrowRight size={10} />
                    </button>
                  </div>
                </div>
              )}

              {/* Card Body */}
              <Link
                href={m.path}
                draggable={false}
                onClick={(e) => {
                  if (editMode || suppressClickRef.current) {
                    e.preventDefault()
                  }
                }}
                style={{ padding: `${pad}px`, gap: `${Math.round(10 * s)}px` }}
                className="relative z-10 flex flex-1 flex-col justify-between"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-3">
                  <div
                    style={{ width: `${iconBox}px`, height: `${iconBox}px` }}
                    className={`flex shrink-0 items-center justify-center rounded-2xl text-white shadow-md transition-transform duration-300 group-hover:scale-105 group-hover:-rotate-2 ${t.iconBox} ${
                      isHighlighted && !editMode ? "ring-4 ring-teal-300/40" : ""
                    }`}
                  >
                    <m.icon size={iconGlyph} strokeWidth={2} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-1.5">
                      <span
                        style={{ fontSize: `${badgePx}px` }}
                        className={`inline-flex max-w-full truncate items-center rounded-md border px-1.5 py-0.5 font-bold leading-tight ${t.groupBadge}`}
                      >
                        {copy.group}
                      </span>
                      <ArrowUpRight
                        size={Math.round(14 * s)}
                        className="hidden shrink-0 text-slate-300 transition-all duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-slate-600 sm:block"
                      />
                    </div>
                    <h3
                      style={{ fontSize: `${titlePx}px` }}
                      className={`mt-1 font-extrabold leading-snug text-slate-800 transition-colors ${t.titleHover}`}
                    >
                      {copy.label}
                    </h3>
                    <p
                      style={{ fontSize: `${descPx}px` }}
                      className="mt-0.5 line-clamp-2 leading-relaxed text-slate-500"
                    >
                      {copy.description}
                    </p>
                  </div>
                </div>

                {badgeNode}
              </Link>

              {/* Card Footer (Quick actions + open link + resize handle) */}
              <div
                style={{ padding: `${footerPadY}px ${footerPadX}px` }}
                className="relative z-10 flex flex-wrap items-center justify-between gap-1.5 border-t border-slate-100 bg-slate-50/90"
              >
                <div className="flex flex-wrap items-center gap-1" data-no-longpress="true">
                  {quickActions.map((act) => {
                    const ActIcon = act.icon
                    return (
                      <Link
                        key={`${m.path}:${act.label}`}
                        href={act.path}
                        draggable={false}
                        onClick={(e) => {
                          if (editMode || suppressClickRef.current) e.preventDefault()
                        }}
                        style={{ fontSize: `${pillPx}px`, padding: `${Math.round(3 * s)}px ${Math.round(8 * s)}px` }}
                        className={`inline-flex items-center gap-1 rounded-lg border font-bold transition-all duration-200 active:scale-[0.98] ${t.pill} ${t.pillHover}`}
                      >
                        {ActIcon ? <ActIcon size={Math.round(11 * s)} strokeWidth={2.5} /> : null}
                        <span className="truncate">{copy.quickActionLabel(act.label)}</span>
                      </Link>
                    )
                  })}
                  {customAction}
                </div>

                <div className="ml-auto flex items-center gap-1.5">
                  {!editMode && (
                    <Link
                      href={m.path}
                      draggable={false}
                      onClick={(e) => {
                        if (suppressClickRef.current) e.preventDefault()
                      }}
                      style={{ fontSize: `${pillPx}px` }}
                      className={`hidden items-center gap-0.5 font-extrabold transition-all sm:inline-flex ${t.openLink}`}
                    >
                      <span>{ui.openModule}</span>
                      <ArrowRight size={Math.round(11 * s)} className="transition-transform duration-200 group-hover:translate-x-0.5" />
                    </Link>
                  )}

                  {editMode && (
                    <button
                      type="button"
                      onPointerDown={(e) => onResizeStart(e, m.path)}
                      onPointerMove={onResizeMove}
                      onPointerUp={onResizeEnd}
                      onPointerCancel={onResizeEnd}
                      title={ui.resizeHandleTitle}
                      style={{ touchAction: "none" }}
                      className="relative flex h-7 w-7 cursor-nwse-resize items-center justify-center rounded-lg border border-emerald-400 bg-white text-[#2f5d52] shadow-xs hover:bg-emerald-50"
                    >
                      <MoveDiagonal2 size={13} />
                      {isResizing && (
                        <span className="pointer-events-none absolute -top-7 right-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-white shadow">
                          {Math.round(s * 100)}%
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
    </div>
  )
}
