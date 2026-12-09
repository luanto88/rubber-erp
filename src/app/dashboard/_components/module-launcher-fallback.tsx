"use client"

import Link from "next/link"
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Boxes,
  CalendarCheck,
  FileOutput,
  FilePlus2,
  FileText,
  FlaskConical,
  Layers,
  Map,
  NotebookPen,
  Package,
  Plus,
  QrCode,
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
import { hasPermission, type SessionUser } from "@/lib/auth"

type PastelThemeKey =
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

type PastelPalette = {
  cardBg: string
  cardBorder: string
  cardHover: string
  blob: string
  iconBg: string
  iconText: string
  titleHover: string
  pill: string
  pillHover: string
  arrowHover: string
}

// Literal Tailwind classes để Tailwind v4 quét đủ — không ghép chuỗi động.
const PASTEL_PALETTES: Record<PastelThemeKey, PastelPalette> = {
  sky: {
    cardBg: "bg-gradient-to-br from-sky-50/85 via-white to-white",
    cardBorder: "border-sky-200/75",
    cardHover: "hover:border-sky-400 hover:shadow-lg hover:shadow-sky-100/80",
    blob: "bg-sky-200/45",
    iconBg: "bg-sky-100 group-hover:bg-sky-500",
    iconText: "text-sky-700 group-hover:text-white",
    titleHover: "group-hover:text-sky-800",
    pill: "bg-sky-50 text-sky-700 border-sky-200/80",
    pillHover: "hover:bg-sky-600 hover:text-white hover:border-sky-600",
    arrowHover: "group-hover:text-sky-600",
  },
  emerald: {
    cardBg: "bg-gradient-to-br from-emerald-50/85 via-white to-white",
    cardBorder: "border-emerald-200/75",
    cardHover: "hover:border-emerald-400 hover:shadow-lg hover:shadow-emerald-100/80",
    blob: "bg-emerald-200/45",
    iconBg: "bg-emerald-100 group-hover:bg-emerald-600",
    iconText: "text-emerald-700 group-hover:text-white",
    titleHover: "group-hover:text-emerald-800",
    pill: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
    pillHover: "hover:bg-emerald-600 hover:text-white hover:border-emerald-600",
    arrowHover: "group-hover:text-emerald-600",
  },
  amber: {
    cardBg: "bg-gradient-to-br from-amber-50/85 via-white to-white",
    cardBorder: "border-amber-200/75",
    cardHover: "hover:border-amber-400 hover:shadow-lg hover:shadow-amber-100/80",
    blob: "bg-amber-200/45",
    iconBg: "bg-amber-100 group-hover:bg-amber-500",
    iconText: "text-amber-700 group-hover:text-white",
    titleHover: "group-hover:text-amber-800",
    pill: "bg-amber-50 text-amber-700 border-amber-200/80",
    pillHover: "hover:bg-amber-600 hover:text-white hover:border-amber-600",
    arrowHover: "group-hover:text-amber-600",
  },
  orange: {
    cardBg: "bg-gradient-to-br from-orange-50/85 via-white to-white",
    cardBorder: "border-orange-200/75",
    cardHover: "hover:border-orange-400 hover:shadow-lg hover:shadow-orange-100/80",
    blob: "bg-orange-200/45",
    iconBg: "bg-orange-100 group-hover:bg-orange-500",
    iconText: "text-orange-700 group-hover:text-white",
    titleHover: "group-hover:text-orange-800",
    pill: "bg-orange-50 text-orange-700 border-orange-200/80",
    pillHover: "hover:bg-orange-600 hover:text-white hover:border-orange-600",
    arrowHover: "group-hover:text-orange-600",
  },
  green: {
    cardBg: "bg-gradient-to-br from-green-50/85 via-white to-white",
    cardBorder: "border-green-200/75",
    cardHover: "hover:border-green-400 hover:shadow-lg hover:shadow-green-100/80",
    blob: "bg-green-200/45",
    iconBg: "bg-green-100 group-hover:bg-green-600",
    iconText: "text-green-700 group-hover:text-white",
    titleHover: "group-hover:text-green-800",
    pill: "bg-green-50 text-green-700 border-green-200/80",
    pillHover: "hover:bg-green-600 hover:text-white hover:border-green-600",
    arrowHover: "group-hover:text-green-600",
  },
  lime: {
    cardBg: "bg-gradient-to-br from-lime-50/85 via-white to-white",
    cardBorder: "border-lime-200/80",
    cardHover: "hover:border-lime-400 hover:shadow-lg hover:shadow-lime-100/80",
    blob: "bg-lime-200/50",
    iconBg: "bg-lime-100 group-hover:bg-lime-600",
    iconText: "text-lime-700 group-hover:text-white",
    titleHover: "group-hover:text-lime-800",
    pill: "bg-lime-50 text-lime-700 border-lime-200/80",
    pillHover: "hover:bg-lime-600 hover:text-white hover:border-lime-600",
    arrowHover: "group-hover:text-lime-700",
  },
  rose: {
    cardBg: "bg-gradient-to-br from-rose-50/85 via-white to-white",
    cardBorder: "border-rose-200/75",
    cardHover: "hover:border-rose-400 hover:shadow-lg hover:shadow-rose-100/80",
    blob: "bg-rose-200/45",
    iconBg: "bg-rose-100 group-hover:bg-rose-500",
    iconText: "text-rose-700 group-hover:text-white",
    titleHover: "group-hover:text-rose-800",
    pill: "bg-rose-50 text-rose-700 border-rose-200/80",
    pillHover: "hover:bg-rose-600 hover:text-white hover:border-rose-600",
    arrowHover: "group-hover:text-rose-600",
  },
  blue: {
    cardBg: "bg-gradient-to-br from-blue-50/85 via-white to-white",
    cardBorder: "border-blue-200/75",
    cardHover: "hover:border-blue-400 hover:shadow-lg hover:shadow-blue-100/80",
    blob: "bg-blue-200/45",
    iconBg: "bg-blue-100 group-hover:bg-blue-600",
    iconText: "text-blue-700 group-hover:text-white",
    titleHover: "group-hover:text-blue-800",
    pill: "bg-blue-50 text-blue-700 border-blue-200/80",
    pillHover: "hover:bg-blue-600 hover:text-white hover:border-blue-600",
    arrowHover: "group-hover:text-blue-600",
  },
  slate: {
    cardBg: "bg-gradient-to-br from-slate-100/80 via-white to-white",
    cardBorder: "border-slate-200/90",
    cardHover: "hover:border-slate-400 hover:shadow-lg hover:shadow-slate-200/70",
    blob: "bg-slate-200/60",
    iconBg: "bg-slate-200/80 group-hover:bg-slate-700",
    iconText: "text-slate-700 group-hover:text-white",
    titleHover: "group-hover:text-slate-900",
    pill: "bg-slate-100 text-slate-700 border-slate-200",
    pillHover: "hover:bg-slate-700 hover:text-white hover:border-slate-700",
    arrowHover: "group-hover:text-slate-700",
  },
  teal: {
    cardBg: "bg-gradient-to-br from-teal-50/85 via-white to-white",
    cardBorder: "border-teal-200/75",
    cardHover: "hover:border-teal-400 hover:shadow-lg hover:shadow-teal-100/80",
    blob: "bg-teal-200/45",
    iconBg: "bg-teal-100 group-hover:bg-teal-600",
    iconText: "text-teal-700 group-hover:text-white",
    titleHover: "group-hover:text-teal-800",
    pill: "bg-teal-50 text-teal-700 border-teal-200/80",
    pillHover: "hover:bg-teal-600 hover:text-white hover:border-teal-600",
    arrowHover: "group-hover:text-teal-600",
  },
  cyan: {
    cardBg: "bg-gradient-to-br from-cyan-50/85 via-white to-white",
    cardBorder: "border-cyan-200/75",
    cardHover: "hover:border-cyan-400 hover:shadow-lg hover:shadow-cyan-100/80",
    blob: "bg-cyan-200/45",
    iconBg: "bg-cyan-100 group-hover:bg-cyan-600",
    iconText: "text-cyan-700 group-hover:text-white",
    titleHover: "group-hover:text-cyan-800",
    pill: "bg-cyan-50 text-cyan-700 border-cyan-200/80",
    pillHover: "hover:bg-cyan-600 hover:text-white hover:border-cyan-600",
    arrowHover: "group-hover:text-cyan-600",
  },
  indigo: {
    cardBg: "bg-gradient-to-br from-indigo-50/85 via-white to-white",
    cardBorder: "border-indigo-200/75",
    cardHover: "hover:border-indigo-400 hover:shadow-lg hover:shadow-indigo-100/80",
    blob: "bg-indigo-200/45",
    iconBg: "bg-indigo-100 group-hover:bg-indigo-600",
    iconText: "text-indigo-700 group-hover:text-white",
    titleHover: "group-hover:text-indigo-800",
    pill: "bg-indigo-50 text-indigo-700 border-indigo-200/80",
    pillHover: "hover:bg-indigo-600 hover:text-white hover:border-indigo-600",
    arrowHover: "group-hover:text-indigo-600",
  },
  violet: {
    cardBg: "bg-gradient-to-br from-violet-50/85 via-white to-white",
    cardBorder: "border-violet-200/75",
    cardHover: "hover:border-violet-400 hover:shadow-lg hover:shadow-violet-100/80",
    blob: "bg-violet-200/45",
    iconBg: "bg-violet-100 group-hover:bg-violet-600",
    iconText: "text-violet-700 group-hover:text-white",
    titleHover: "group-hover:text-violet-800",
    pill: "bg-violet-50 text-violet-700 border-violet-200/80",
    pillHover: "hover:bg-violet-600 hover:text-white hover:border-violet-600",
    arrowHover: "group-hover:text-violet-600",
  },
  purple: {
    cardBg: "bg-gradient-to-br from-purple-50/85 via-white to-white",
    cardBorder: "border-purple-200/75",
    cardHover: "hover:border-purple-400 hover:shadow-lg hover:shadow-purple-100/80",
    blob: "bg-purple-200/45",
    iconBg: "bg-purple-100 group-hover:bg-purple-600",
    iconText: "text-purple-700 group-hover:text-white",
    titleHover: "group-hover:text-purple-800",
    pill: "bg-purple-50 text-purple-700 border-purple-200/80",
    pillHover: "hover:bg-purple-600 hover:text-white hover:border-purple-600",
    arrowHover: "group-hover:text-purple-600",
  },
  yellow: {
    cardBg: "bg-gradient-to-br from-yellow-50/90 via-white to-white",
    cardBorder: "border-yellow-200/85",
    cardHover: "hover:border-yellow-400 hover:shadow-lg hover:shadow-yellow-100/80",
    blob: "bg-yellow-200/50",
    iconBg: "bg-yellow-100 group-hover:bg-yellow-500",
    iconText: "text-yellow-700 group-hover:text-white",
    titleHover: "group-hover:text-yellow-800",
    pill: "bg-yellow-50 text-yellow-800 border-yellow-200/90",
    pillHover: "hover:bg-yellow-500 hover:text-white hover:border-yellow-500",
    arrowHover: "group-hover:text-yellow-700",
  },
}

type QuickActionDef = {
  label: string
  path: string
  icon?: LucideIcon
  /** Chỉ cần có 1 trong các quyền này để hiện nút; bỏ trống = luôn hiện khi vào được module. */
  anyPermissions?: string[]
}

type ModuleDef = {
  label: string
  description: string
  path: string
  icon: LucideIcon
  theme: PastelThemeKey
  permission?: string
  quickActions?: QuickActionDef[]
}

// Danh sách lối tắt module chính kèm chủ đề màu pastel & thao tác tạo nhanh theo phân quyền.
const MODULES: ModuleDef[] = [
  {
    label: "Điều xe",
    description: "Phân xe, chuyến thu gom & điểm giao nhận",
    path: "/dashboard/dispatch",
    icon: Truck,
    theme: "sky",
    permission: "dispatch.view",
    quickActions: [{ label: "Lập bảng phân xe", path: "/dashboard/dispatch", icon: Plus, anyPermissions: ["dispatch.create"] }],
  },
  {
    label: "Sản lượng",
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
    description: "Ngăn lưu mủ tạp & hồ hỗn hợp mủ nước",
    path: "/dashboard/storage",
    icon: Boxes,
    theme: "amber",
    permission: "storage.view",
    quickActions: [{ label: "Thêm ngăn / hồ", path: "/dashboard/storage", icon: Plus, anyPermissions: ["storage.create"] }],
  },
  {
    label: "Quản lý kho",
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
    description: "Sơ đồ lưu kho, vị trí kiện & tồn thành phẩm",
    path: "/dashboard/warehouse",
    icon: Layers,
    theme: "lime",
    permission: "warehouse.view",
    quickActions: [{ label: "Mở sơ đồ kho", path: "/dashboard/warehouse" }],
  },
  {
    label: "Chất lượng",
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
    description: "Đơn xuất khẩu, gán kiện & chứng từ giao hàng",
    path: "/dashboard/export",
    icon: FileOutput,
    theme: "blue",
    permission: "export.view",
    quickActions: [{ label: "Tạo đơn xuất", path: "/dashboard/export", icon: Plus, anyPermissions: ["export.create"] }],
  },
  {
    label: "Bảo trì",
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
    description: "Lập đề nghị mua sắm & theo dõi duyệt mua",
    path: "/dashboard/purchase",
    icon: ShoppingCart,
    theme: "teal",
    permission: "purchase.view",
    quickActions: [{ label: "Tạo đề nghị mua", path: "/dashboard/purchase/new", icon: Plus, anyPermissions: ["purchase.create"] }],
  },
  {
    label: "Kiểm soát quá trình",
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
    description: "Định mức hóa chất, vật tư & báo cáo Mẫu 8A",
    path: "/dashboard/norms",
    icon: Scale,
    theme: "amber",
    permission: "norms.view",
    quickActions: [{ label: "Đối soát định mức", path: "/dashboard/norms" }],
  },
  {
    label: "Công việc & KPI",
    description: "Giao việc, kiểm tra 5S & đánh giá KPI",
    path: "/dashboard/kpi",
    icon: Target,
    theme: "violet",
    permission: "kpi.view",
    quickActions: [{ label: "Việc của tôi", path: "/dashboard/kpi/tasks" }],
  },
  {
    label: "Quản lý ISO",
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
    description: "Soạn thảo, trình ký & ban hành văn bản",
    path: "/dashboard/documents",
    icon: FilePlus2,
    theme: "sky",
    permission: "documents.view",
    quickActions: [{ label: "Soạn văn bản mới", path: "/dashboard/documents/new", icon: Plus, anyPermissions: ["documents.create"] }],
  },
  {
    label: "Ghi chú nhanh",
    description: "Ghi chép công việc & nhắc việc hằng ngày",
    path: "/dashboard/notes",
    icon: NotebookPen,
    theme: "yellow",
    permission: "notes.view",
    quickActions: [{ label: "Tạo ghi chú", path: "/dashboard/notes", icon: Plus, anyPermissions: ["notes.create", "notes.view"] }],
  },
  {
    label: "Bản đồ lô",
    description: "Bản đồ vườn cây, lô cao su & thông tin tọa độ",
    path: "/dashboard/map",
    icon: Map,
    theme: "emerald",
    quickActions: [{ label: "Mở bản đồ lô", path: "/dashboard/map" }],
  },
  {
    label: "EUDR / Truy xuất",
    description: "Truy xuất nguồn gốc lô vườn & hồ sơ DDS",
    path: "/dashboard/eudr",
    icon: ShieldCheck,
    theme: "teal",
    quickActions: [{ label: "Tra cứu EUDR", path: "/dashboard/eudr/lookup" }],
  },
  {
    label: "Cài đặt",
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

export function ModuleLauncherFallback({
  user,
  factoryName,
}: {
  user: SessionUser | null
  factoryName: string
}) {
  const available = MODULES.filter((m) => !m.permission || hasPermission(user, m.permission))

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-slate-800">Chọn module làm việc</h1>
        <p className="text-sm text-slate-500 mt-1">
          {factoryName || "—"} · Tài khoản của bạn chưa được cấp quyền xem Bảng điều khiển tổng hợp.
          Chọn phân hệ hoặc thao tác nhanh bên dưới để bắt đầu làm việc.
        </p>
      </div>

      {available.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-md p-8 text-center text-slate-400 text-sm">
          Tài khoản của bạn hiện chưa được cấp quyền truy cập module nào. Vui lòng liên hệ quản trị viên.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {available.map((m) => {
            const p = PASTEL_PALETTES[m.theme]
            const quickActions = (m.quickActions || []).filter((a) => canSeeQuickAction(user, a))

            return (
              <div
                key={m.path}
                className={`group relative overflow-hidden flex flex-col justify-between rounded-2xl border shadow-sm transition-all duration-250 hover:-translate-y-1 ${p.cardBg} ${p.cardBorder} ${p.cardHover}`}
              >
                {/* Vòng tròn pastel trang trí nhẹ ở góc phải — phóng nhẹ khi hover */}
                <div
                  className={`pointer-events-none absolute -top-7 -right-7 w-24 h-24 rounded-full blur-sm opacity-60 transition-transform duration-500 group-hover:scale-150 ${p.blob}`}
                />

                <Link href={m.path} className="relative z-10 flex flex-col gap-3 p-5 flex-1">
                  <div className="flex items-start justify-between gap-3">
                    <div
                      className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 transition-all duration-300 group-hover:scale-110 group-hover:-rotate-3 shadow-xs ${p.iconBg}`}
                    >
                      <m.icon size={21} className={`transition-colors duration-300 ${p.iconText}`} />
                    </div>
                    <ArrowUpRight
                      size={17}
                      className={`text-slate-300 transition-all duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 ${p.arrowHover}`}
                    />
                  </div>
                  <div>
                    <div className={`text-[15px] font-extrabold text-slate-800 transition-colors ${p.titleHover}`}>
                      {m.label}
                    </div>
                    <p className="text-xs text-slate-500 mt-1 line-clamp-2 leading-relaxed">{m.description}</p>
                  </div>
                </Link>

                {quickActions.length > 0 && (
                  <div className="relative z-10 flex flex-wrap items-center gap-1.5 px-5 pb-4 pt-2 border-t border-slate-100/90 bg-white/60">
                    {quickActions.map((act) => {
                      const ActIcon = act.icon
                      return (
                        <Link
                          key={`${m.path}:${act.label}`}
                          href={act.path}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-all duration-200 active:scale-95 ${p.pill} ${p.pillHover}`}
                        >
                          {ActIcon ? <ActIcon size={12} strokeWidth={2.5} /> : null}
                          <span>{act.label}</span>
                        </Link>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
