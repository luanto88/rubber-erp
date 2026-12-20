"use client"

import { UnitCombobox } from "@/app/dashboard/_components/unit-combobox"
import { invalidateUnitOptions } from "@/lib/unit-options"
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import dynamic from "next/dynamic"
import { useSearchParams } from "next/navigation"

const PolygonDrawMap = dynamic(
  () => import("./_components/PolygonDrawMap"),
  {
    ssr: false,
    loading: () => (
      <div className="h-80 bg-slate-100 rounded-xl flex items-center justify-center text-slate-400 text-sm">
        Đang tải bản đồ...
      </div>
    ),
  }
)
import { supabase } from "@/lib/supabase"
import { fetchSecureUrl } from "@/app/dashboard/_components/secure-file-open"
import { loadRequiredNotes, type RequiredNote } from "@/lib/required-notes"
import { isBlankNoteContent } from "@/lib/note-filter"
import { CURRENCIES, currencySymbol } from "@/lib/currency"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { ACTIVITY_LABEL } from "@/lib/attendance/calendar"
import { prepareForestPlotGeometry, mergeGeometryPieces, computeGeometryHash } from "@/lib/eudr-write-gate"
import { ResponsiveTableWrapper } from "../_components/responsive-table-wrapper"
import { ModalShell } from "../_components/modal-shell"
import { ExtMaterialModal, emptyExtMaterialForm, type ExtMaterialFormValues } from "../maintenance/_components/ext-material-modal"
import { EquipmentQrModal, type EquipmentQrTarget } from "../maintenance/_components/equipment-qr-modal"
import { printEquipmentLabels } from "../maintenance/_components/equipment-scan"
import { CategoryNameClashWarning, findCategoryNameClashes, isClashConfirmed } from "../_components/category-name-clash"
import { QualityTargetsTab } from "./_components/quality-targets-tab"
import { RepairThresholdCard } from "./_components/repair-threshold-card"
import { ShiftAssignmentsTab } from "./_components/shift-assignments-tab"
import { ShiftNamesTab } from "./_components/shift-names-tab"
import { FinishedProductTab } from "./_components/finished-product-tab"
import { LatexLineSettingsTab } from "./_components/latex-line-settings-tab"
import { ExportPalletTypesTab } from "./_components/export-pallet-types-tab"
import { ProductPackagingTab } from "./_components/product-packaging-tab"
import { PalletComponentsTab } from "./_components/pallet-components-tab"
import { ProductGradeTab } from "./_components/product-grade-tab"
import { NormsConfig } from "../norms/_components/norms-config"
import { ListSearch, noSearchMatchText } from "./_components/list-search"
import { matchesSearchQuery } from "@/lib/text-normalize"
import { getErrorMessage } from "@/lib/error-message"
import { authFetch } from "@/lib/auth-fetch"
import { Kpi5sLocationsTab } from "./_components/kpi-5s-locations-tab"
import { Kpi5sZonesTab } from "./_components/kpi-5s-zones-tab"
import { KpiCriteriaTab } from "./_components/kpi-criteria-tab"
import { KpiScoreWeightsTab } from "./_components/kpi-score-weights-tab"
import { AttendanceConfigTab } from "./_components/attendance-config-tab"
import { NotificationSettingsTab } from "./_components/notification-settings-tab"
import {
  StaffAttendanceFields,
  STAFF_ATTENDANCE_COLUMNS,
  emptyStaffAttendanceValue,
  findRoleConflict,
  staffAttendanceFromRow,
  staffAttendancePayload,
  validateStaffAttendance,
} from "./_components/staff-attendance-fields"
import { ATTENDANCE_PERMISSION_LABELS } from "@/lib/attendance/types"
import { resolveMyLeaderDepartmentId } from "@/lib/kpi-department-leaders"
import { doiOfDoiNho } from "@/lib/dispatch-master"
import { isFuelCategory } from "@/lib/inventory-fuel"
import { isThueNgoaiType, isValidTmCode, suggestTmVehicleCode } from "@/lib/tm-vehicle-code"
import {
  DEFAULT_PERMISSION_CODES,
  ROLE_DEFAULTS,
  forceRefreshAuthSession,
  getActiveFactoryId,
  getFreshAuthSession,
  hasPermission,
  hydrateActiveSession,
  signOutEverywhere,
  type AppRole,
  type SessionUser,
} from "@/lib/auth"
import {
  Plus,
  QrCode,
  Printer,
  Edit2,
  Trash2,
  X,
  Tag,
  AlertTriangle,
  Building2,
  Save,
  Users,
  ShieldCheck,
  Lock,
  Unlock,
  CheckCircle2,
  UserCheck,
  SlidersHorizontal,
  Database,
  Download,
  Upload,
  Wrench,
  Car,
  Calendar,
  UserCog,
  ShoppingBag,
  FileText,
  KeyRound,
  Fingerprint,
  ImagePlus,
  Target,
  Eye,
  EyeOff,
  ListChecks,
  Scale,
  ChevronDown,
} from "lucide-react"

type Suffix = {
  code: string
  name: string
  nguon: string
  chung_nhan: string
  factory_id: string
}

type SuffixForm = {
  code: string
  name: string
  nguon: string
  chung_nhan: string
}

type FactoryInfo = {
  full_name_en: string
  address_en: string
  contact_person: string
  contact_email: string
  website: string
  country_en: string
  ty_gia_usd_vnd: string
  ty_gia_usd_khr: string
  ten_khmer: string
}

type FactoryOption = {
  id: string
  name: string
}

type DepartmentOption = {
  id: string
  code: string
  name: string
  sort_order?: number
}

type ProfileRow = {
  id: string
  username: string
  full_name: string
  factory_id: string | null
  department: string | null
  department_id?: string | null
  role: AppRole
  status: "pending" | "active" | "disabled"
  approved_by: string | null
  approved_at: string | null
  disabled_by: string | null
  disabled_at: string | null
}

function isMaintenanceProfileLinkConstraintError(message: string) {
  return /uniq_maintenance_staff_profile_id|duplicate key value violates unique constraint/i.test(message)
}

function getMaintenanceProfileLinkConflictMessage(staffName?: string | null) {
  const suffix = staffName?.trim() ? `voi nhan su "${staffName.trim()}"` : "voi mot nhan su khac"
  return `Tai khoan nay da duoc lien ket ${suffix}. Vui long go lien ket o ho so cu truoc khi lien ket lai.`
}

function isPersonnelGroupsUnavailableError(message: string) {
  return /personnel_groups|personnel_group_members|does not exist|could not find the table|schema cache|permission denied|relation .* does not exist/i.test(message)
}

function formatPersonnelGroupsIssue(groupsError?: string, membersError?: string) {
  const issues = [
    groupsError?.trim() ? `personnel_groups: ${groupsError.trim()}` : "",
    membersError?.trim() ? `personnel_group_members: ${membersError.trim()}` : "",
  ].filter(Boolean)

  return issues[0] || "Tính năng nhóm chưa sẵn sàng."
}

type PermissionOption = {
  code: string
  label: string
  module_name: string
  action_name: string
  module_label?: string
  action_label?: string
}

type UserEditor = {
  userId: string
  username: string
  fullName: string
  factoryId: string
  department?: string
  departmentId?: string
  role: AppRole
  permissions: string[]
  mode: "approve" | "edit"
}

// Message này được cả client (getAccessToken, khi refreshSession thất bại) lẫn server
// (requireAuthUser trong src/app/api/account/_lib/security.ts) dùng chung — dùng để nhận diện
// và tự thử lại 1 lần khi luồng OTP đổi PIN/chữ ký/mật khẩu bị đụng độ refresh token thoáng qua
// (ví dụ người dùng chuyển sang app Mail lấy OTP rồi quay lại, kích hoạt refresh song song).
// Retry ở đây chỉ là lưới an toàn cuối cùng — 2 lớp phòng vệ chính đã nằm ở tầng dưới:
//   1. src/lib/auth.ts's getFreshAuthSession() dùng 1 promise refresh dùng chung (single-flight)
//      để mọi lệnh gọi đồng thời trong app (interval, focus-listener, trang này...) không tự
//      gọi refreshSession() độc lập, gây "đốt" refresh token của nhau.
//   2. src/lib/supabase.ts cache client qua globalThis để Next.js Fast Refresh (chỉ xảy ra ở
//      `npm run dev`) không vô tình tạo ra nhiều GoTrueClient cùng đọc/ghi 1 key localStorage.
const SESSION_EXPIRED_MESSAGE = "Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại"

type SettingsTab = "system" | "factory-config" | "master-data" | "maintenance" | "iso-vanban" | "kpi-5s" | "attendance"
type SensitiveActionKind = "change_pin" | "change_signature" | "change_password"
type SensitiveActionModal = {
  actionType: SensitiveActionKind
  title: string
  submitLabel: string
  challengeId: string | null
  maskedEmail: string | null
  currentPassword: string
  currentPin: string
  otp: string
  newPin?: string
  newPassword?: string
  file?: File
}

type SystemTab = "users" | "permissions" | "personnel"

type MasterDataTab = "suffixes" | "company" | "customers" | "required-notes" | "van-ban-types"

type VanBanDocumentTypeRow = {
  id: string
  code: string
  name: string
  ky_hieu: string
  sort_order: number
  is_active: boolean
}

type FactoryConfigTab = "warehouses" | "categories" | "items" | "delivery-points" | "forest-plots" | "quality-targets" | "shift-assignments" | "opening-stock" | "export-pallet-types" | "product-packaging" | "product-grade" | "pallet-components" | "norms" | "latex-line" | "notifications"

type MaintenanceTab = "assets" | "staff" | "vehicles" | "ext-materials"
type ListSearchKey =
  | "users" | "staff" | "categories" | "items" | "delivery-points" | "forest-plots"
  | "customers" | "required-notes" | "assets" | "vehicles" | "drivers" | "ext-materials"

type MaintenanceAssetRow = {
  id: string
  factory_id: string
  ma_tb: string
  ten_tb: string
  bo_phan: string
  loai: string
  nam_sd: string | null
  bien_so: string | null
  mo_ta: string | null
  trang_thai: string
}

type MaintenanceStaffRow = {
  id: string
  factory_id: string
  profile_id: string | null
  ten: string
  group_ids: string[]
  group_names: string[]
  // Nhóm chính dùng để chọn khung tiêu chí KPI khi tính điểm tháng (module Quản lý công việc & KPI,
  // xem .claude/rules/27-kpi-module.md) — tái dùng personnel_group_members.is_primary, KHÔNG phải
  // bảng/khái niệm riêng biệt.
  primary_group_id: string | null
  chuc_vu: string | null
  gioi_tinh: string | null
  chuc_vu_chinh_quyen: string | null
  chuc_vu_kim_nhiem: string | null
  /** Chọn sẵn làm người ký khi nhiều người cùng chức vụ (migration 20261119). */
  mac_dinh_ky?: boolean | null
  email: string | null
  phong_ban?: string | null
  department_id?: string | null
  active: boolean
  // Module Chấm công (migration 20261201) — có thể vắng khi chưa chạy migration.
  loai_nhan_su?: string | null
  ma_nhan_su?: string | null
  day_chuyen_mac_dinh?: string | null
  ca_mac_dinh?: string | null
  cong_viec_mac_dinh_id?: string | null
  thu_tu_diem_danh?: number | null
  ngay_vao_lam?: string | null
  ngay_nghi_viec?: string | null
  cho_xac_nhan?: boolean | null
  quoc_tich?: string | null
}

type StaffViewFilter = "all" | "maintenance" | "unlinked" | "worker" | "pending_confirm" | "no_nationality"

type PersonnelAccountAuditRow = {
  profile: ProfileRow
  linkedStaff: MaintenanceStaffRow | null
}

type PersonnelGroupRow = {
  id: string
  factory_id: string
  code: string | null
  name: string
  description: string | null
  is_system: boolean
  is_active: boolean
  sort_order: number
  /** B (20261224): nguồn thao tác app tính "ngày chuyên cần" khi nhóm là nhóm chính. */
  nguon_hoat_dong?: string[] | null
}

type PersonnelGroupMemberRow = {
  staff_id: string
  group_id: string
  is_primary: boolean | null
  personnel_groups: Array<{
    id: string
    name: string | null
    code: string | null
  }> | null
}

type PersonnelGroupForm = {
  code: string
  name: string
  description: string
  sort_order: string
  is_active: boolean
  nguon_hoat_dong: string[]
}

// Vật tư mua ngoài của Bảo trì = inventory_items có nguon_tao = 'bao_tri_mua_ngoai' (+ dịch vụ gia
// công 'bao_tri_gia_cong', la_dich_vu = true, không kho) (kho mặc định
// Kho tạm KT). Bảng cũ maintenance_external_materials chỉ còn là dữ liệu lịch sử, không ghi thêm.
type MaintenanceExtMaterialRow = {
  id: string
  factory_id: string
  ten_vat_tu: string
  dvt: string | null
  code: string | null
  specification: string | null
  category_id: string | null
  image_url: string | null
  don_gia: number
  loai_tien: string
  is_active: boolean
  la_dich_vu: boolean
}


type CustomerRow = {
  id: string
  factory_id: string
  ma_kh: string | null
  ten_kh_en: string | null
  email: string | null
  dia_chi: string | null
  quoc_gia: string | null
  nguoi_lien_he: string | null
}

type CustomerForm = {
  ma_kh: string
  ten_kh_en: string
  email: string
  dia_chi: string
  quoc_gia: string
  nguoi_lien_he: string
}

type RequiredNoteForm = {
  content: string
  sort_order: string
  is_active: boolean
  mo_ta: string
}

const BO_PHAN_OPTIONS = ["Mủ tạp", "Mủ nước", "Nước thải", "Biomass", "Đội xe", "Văn phòng", "Khác"] as const

type InvWarehouseRow = {
  id: string
  factory_id: string
  code: string
  name: string
  keeper_name: string | null
  keeper_user_id?: string | null
  warehouse_type: string | null
  is_active: boolean
}

type InvCategoryRow = {
  id: string
  factory_id: string
  code: string
  name: string
  sort_order: number
  is_active: boolean
  itemCount: number
}

type InvItemRow = {
  id: string
  factory_id: string
  category_id: string | null
  code: string
  name: string
  unit: string
  specification: string | null
  default_warehouse_ids: string[] | null
  manages_lot: boolean
  manages_expiry: boolean
  uses_shared_oil_stock: boolean
  min_stock: number
  max_stock: number
  is_active: boolean
  don_gia: number
  loai_tien: string
  cas_no?: string | null
  msds_url?: string | null
  msds_file_name?: string | null
  categoryName: string
  warehouseCodes: string[]
}

type InvWarehouseForm = { code: string; name: string; keeper_name: string; keeper_user_id: string; warehouse_type: string; is_active: boolean }
type InvCategoryForm = { code: string; name: string; sort_order: string; is_active: boolean }
type InvItemForm = {
  category_id: string; code: string; name: string; unit: string; specification: string
  cas_no: string; msds_url: string; msds_file_name: string
  selected_warehouse_ids: string[]; location_codes: Record<string, string>
  manages_lot: boolean; manages_expiry: boolean
  // Dầu dùng chung bồn: tồn theo bồn của từng kho (inventory_oil_stock_pools), không theo mã.
  uses_shared_oil_stock: boolean
  min_stock: string; max_stock: string; is_active: boolean
  don_gia: string; loai_tien: string
}

type DispatchDeliveryPointRow = {
  id: string
  factory_id: string
  ma_lo: string
  doi: number
  doi_nho: string | null
  lat: number
  lng: number
  phien_a: string[]
  phien_b: string[]
  phien_c: string[]
  phien_d: string[]
  sort_order: number
  is_active: boolean
}

type DispatchDeliveryPointForm = {
  ma_lo: string
  doi: string
  doi_nho: string
  lat: string
  lng: string
  phien_a: string
  phien_b: string
  phien_c: string
  phien_d: string
  sort_order: string
  is_active: boolean
}

type ForestPlotRow = {
  id: string
  factory_id: string
  ten: string
  ma_lo_full: string | null
  nong_truong: string | null
  doi: number | null
  giong: string | null
  dien_tich_ha: number | null
  nam_trong: number | null
  nam_cao_up: number | null
  is_active: boolean
}

type ForestPlotForm = {
  ten: string
  ma_lo_full: string
  nong_truong: string
  doi: string
  giong: string
  dien_tich_ha: string
  nam_trong: string
  nam_cao_up: string
  is_active: boolean
}

type DispatchDriverRow = {
  id: string
  factory_id: string
  code: string | null
  name: string
  phone: string | null
  license_number: string | null
  license_class: string | null
  license_expiry: string | null
  id_number: string | null
  notes: string | null
  is_active: boolean
  /** Hồ sơ Nhân sự của tài xế (migration 20261201) — dùng mặc định xe khi điểm danh. */
  staff_id?: string | null
}

/** Tài xế phụ của xe (migration 20261201, bảng dispatch_vehicle_secondary_drivers). */
type DispatchSecondaryDriverRow = {
  id: string
  vehicle_id: string
  driver_id: string
  effective_from: string
  effective_to: string | null
  is_current: boolean
}

type DispatchVehicleAssignmentRow = {
  id: string
  factory_id: string
  vehicle_id: string
  driver_id: string
  effective_from: string
  effective_to: string | null
  is_current: boolean
  note: string | null
}

type DispatchVehicleRow = {
  id: string
  factory_id: string
  code: string
  name: string
  vehicle_type: string | null
  plate_number: string | null
  sort_order: number
  is_active: boolean
  current_driver_id: string | null
  current_driver_name: string
  current_assignment_from: string | null
}

type DispatchDriverForm = {
  code: string
  name: string
  phone: string
  license_number: string
  license_class: string
  license_expiry: string
  id_number: string
  notes: string
  is_active: boolean
  staff_id: string
}

type DispatchVehicleForm = {
  code: string
  name: string
  vehicle_type: string
  plate_number: string
  sort_order: string
  primary_driver_id: string
  effective_from: string
  note: string
  is_active: boolean
  secondary_driver_ids: string[]
}

const SYSTEM_CODES = ["cs", "m"]

function emptyForm(): SuffixForm {
  return { code: "", name: "", nguon: "", chung_nhan: "" }
}

function emptyFactoryInfo(): FactoryInfo {
  return {
    full_name_en: "",
    address_en: "",
    contact_person: "",
    contact_email: "",
    website: "",
    country_en: "",
    ty_gia_usd_vnd: "",
    ty_gia_usd_khr: "",
    ten_khmer: "",
  }
}

function emptyDeliveryPointForm(sortOrder = "0"): DispatchDeliveryPointForm {
  return {
    ma_lo: "",
    doi: "",
    doi_nho: "",
    lat: "",
    lng: "",
    phien_a: "",
    phien_b: "",
    phien_c: "",
    phien_d: "",
    sort_order: sortOrder,
    is_active: true,
  }
}

function emptyForestPlotForm(): ForestPlotForm {
  return {
    ten: "", ma_lo_full: "", nong_truong: "",
    doi: "", giong: "", dien_tich_ha: "",
    nam_trong: "", nam_cao_up: "", is_active: true,
  }
}

function emptyDispatchDriverForm(): DispatchDriverForm {
  return {
    code: "",
    name: "",
    phone: "",
    license_number: "",
    license_class: "",
    license_expiry: "",
    id_number: "",
    notes: "",
    is_active: true,
    staff_id: "",
  }
}

function emptyDispatchVehicleForm(sortOrder = "0"): DispatchVehicleForm {
  return {
    code: "",
    name: "",
    vehicle_type: "",
    plate_number: "",
    sort_order: sortOrder,
    primary_driver_id: "",
    effective_from: getFactoryTodayISO(),
    note: "",
    is_active: true,
    secondary_driver_ids: [],
  }
}

// Cộng ngày trên chuỗi YYYY-MM-DD theo UTC (trước đây tạo ngày giờ ĐỊA PHƯƠNG rồi đọc bằng toISOString
// ⇒ ở UTC+7 lùi thêm 1 ngày: addDays("2026-11-07", -1) ra "2026-11-05").
function addDays(value: string, days: number) {
  const date = new Date(`${value}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function formatIsoDateVN(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-")
  return y && m && d ? `${d}/${m}/${y}` : iso
}

function parsePointPhaseList(value: string) {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
}

const PERMISSION_MODULE_LABELS: Record<string, string> = {
  dashboard: "Bảng điều khiển",
  dispatch: "Điều xe",
  documents: "Văn bản",
  export: "Xuất hàng",
  inventory: "Kho vật tư",
  iso: "ISO",
  kpi: "KPI & 5S",
  attendance: "Chấm công",
  latex: "Dây chuyền Mủ nước",
  maintenance: "Bảo trì",
  notes: "Ghi chú nhanh",
  norms: "Định mức KTKT",
  output: "Sản lượng",
  process: "Kiểm soát quá trình",
  product: "Thành phẩm",
  purchase: "Đề nghị mua vật tư",
  quality: "Kiểm nghiệm",
  settings: "Cài đặt",
  storage: "Ngăn lưu",
  suffixes: "Hậu tố",
  users: "Người dùng",
  warehouse: "Kho thành phẩm",
  map: "Bản đồ lô",
  eudr: "Truy xuất EUDR",
}

const PERMISSION_ACTION_LABELS: Record<string, string> = {
  analytics: "thống kê",
  approve: "duyệt tài khoản",
  assign: "giao việc",
  cancel: "hủy phiếu",
  confirm_scan: "quét QR xác nhận",
  create: "tạo",
  delete: "xóa",
  delete_order: "xóa đơn",
  distribute: "phân phối",
  edit: "sửa",
  edit_permission: "sửa quyền",
  evaluate: "đánh giá",
  export_file: "xuất file",
  forms: "thực hiện hồ sơ",
  import: "nhập",
  ky_phong_ban: "ký phòng ban",
  latex_f04_approve: "duyệt phiếu F04",
  manage: "quản lý",
  manage_config: "quản trị cấu hình",
  mark_completed: "đánh dấu hoàn thành",
  master_data: "danh mục",
  maintenance_config: "cấu hình bảo trì",
  phe_duyet: "phê duyệt",
  post: "ghi sổ",
  predict_manage: "quản lý dự đoán số lô",
  predict_view: "xem dự đoán số lô",
  print: "in",
  qr_lookup: "tra cứu QR",
  view_cost: "xem giá",
  quick_add: "thêm nhanh",
  quick_add_customer: "thêm nhanh khách hàng",
  settings: "cấu hình",
  signature: "ký số",
  soat_xet: "soát xét",
  tech_support: "hỗ trợ kỹ thuật",
  upload_signed: "tải lên bản đã ký",
  view: "xem",
  view_all: "xem toàn bộ",
  view_own: "xem đơn được cấp",
  xem_xet: "xem xét",
}

const PERMISSION_CODE_LABELS: Record<string, string> = {
  "output.tech_support": "hỗ trợ kỹ thuật sản lượng",
  "output.phe_duyet": "duyệt sản lượng ngày (khoá cứng sản lượng + khối lượng điều xe)",
  "quality.tech_support": "hỗ trợ kỹ thuật KQKN",
  "quality.import": "tải lên phiếu KN",
  "quality.create": "tạo phiếu KN",
  "quality.edit": "sửa phiếu KN",
  "quality.delete": "xóa phiếu KN",
  "quality.print": "in phiếu KN",
  "quality.view": "xem phiếu KN",
  "product.mark_completed": "đánh dấu hoàn thành",
  "product.predict_view": "xem dự đoán số lô",
  "product.predict_manage": "quản lý dự đoán số lô",
  "product.confirm_scan": "quét QR xác nhận",
  "product.approve_shift": "duyệt ca sản xuất",
  "product.report_daily": "báo cáo ngày (Báo cáo lô F11 + Báo cáo sản xuất F12)",
  "export.delete_order": "xóa đơn xuất hàng",
  "export.quick_add_customer": "thêm nhanh khách hàng",
  "export.view_own": "xem đơn được cấp",
  "inventory.cancel": "hủy phiếu đã ghi sổ (hoàn tồn)",
  "inventory.daily_report": "lập & gửi ký báo cáo sử dụng theo ngày (55-BC, 46-BC)",
  "inventory.view_all": "xem tất cả phiếu nhập / xuất / chuyển kho",
  "latex.lp152": "xem / nhập hóa chất cắt mạch (bí mật)",
  "storage.latex_f04_approve": "duyệt phiếu tiếp nhận đánh đông (F04)",
  "maintenance.view_all": "xem tất cả biên bản bảo trì",
  "maintenance.qr_lookup": "tra cứu lý lịch thiết bị bằng QR",
  "maintenance.view_cost": "xem giá / chi phí bảo trì",
  "settings.manage_config": "quản trị cấu hình hệ thống",
  "settings.master_data": "quản lý danh mục",
  "settings.maintenance_config": "cấu hình bảo trì",
  "users.edit_permission": "sửa quyền người dùng",
  "users.approve": "duyệt tài khoản",
  "suffixes.quick_add": "thêm nhanh hậu tố",
  "documents.view": "xem văn bản",
  "documents.create": "soạn thảo văn bản mới",
  "documents.edit": "sửa văn bản",
  "documents.delete": "xóa văn bản",
  "documents.ky_phong_ban": "ký phòng ban",
  "documents.phe_duyet": "phê duyệt văn bản",
  "documents.print": "in văn bản",
  "documents.upload_signed": "tải lên bản đã ký tay",
  "documents.distribute": "phân phối văn bản",
  // Bộ 9 quyền ISO sau chuẩn hoá (GĐ2, 2026-10-02) — xem .claude/rules/16-iso-vanban-module.md
  "iso.view": "vào module ISO (Việc của tôi, Kho của tôi)",
  "iso.view_library": "xem kho tài liệu ISO",
  "iso.create": "tạo tài liệu hồ sơ (soạn mới + soát xét)",
  "iso.xem_xet": "xem xét tài liệu hồ sơ",
  "iso.phe_duyet": "phê duyệt tài liệu hồ sơ",
  "iso.distribute": "phân phối tài liệu",
  "iso.view_het_hieu_luc": "xem file bản hết hiệu lực",
  "iso.forms.create": "tạo hồ sơ thực hiện",
  "iso.forms.approve": "phê duyệt hồ sơ thực hiện",
  "iso.forms.view_all": "xem tất cả hồ sơ thực hiện",
  "purchase.view": "vào module Đề nghị mua vật tư",
  "purchase.create": "lập phiếu đề nghị mua",
  "purchase.view_all": "xem tất cả phiếu đề nghị mua",
  "norms.view": "vào module Định mức KTKT",
  "norms.manage_config": "sửa danh mục chỉ tiêu / khung định mức",
  "norms.approve": "áp dụng / hủy áp dụng khung định mức",
  "norms.periodic_entry": "nhập kiểm kê tồn xưởng / chỉ số đồng hồ",
  "norms.report": "lập & gửi ký báo cáo định mức",
  "map.view": "xem bản đồ lô",
  "eudr.view": "truy xuất EUDR",
  ...ATTENDANCE_PERMISSION_LABELS,
}

// Mã quyền đã bỏ nhưng bản ghi `permissions` còn giữ tạm (migration 20261006 chỉ gỡ khỏi
// role_permissions/user_permissions). Ẩn khỏi danh sách tick để admin không tick nhầm ô chết.
const DEPRECATED_PERMISSION_CODES = new Set([
  "iso.edit",
  "iso.delete",
  "iso.print",
  "iso.soat_xet",
  "iso.signature",
  "iso.forms.view",
  "iso.forms.edit",
  "iso.forms.delete",
])

function prettifyPermissionModule(moduleName: string) {
  return PERMISSION_MODULE_LABELS[moduleName] || moduleName.replaceAll("_", " ")
}

function prettifyPermissionAction(actionName: string, code?: string) {
  if (code && PERMISSION_CODE_LABELS[code]) {
    return PERMISSION_CODE_LABELS[code]
  }
  return PERMISSION_ACTION_LABELS[actionName] || actionName.replaceAll("_", " ")
}

function isMaintenanceStaffRole(value?: string | null) {
  const normalized = String(value || "").toLowerCase()
  return normalized.includes("bảo trì")
    || normalized.includes("bao tri")
    || normalized.includes("cơ điện")
    || normalized.includes("co dien")
}

function isMaintenanceStaffMember(staff: Pick<MaintenanceStaffRow, "group_names" | "chuc_vu">) {
  return staff.group_names.some((groupName) => isMaintenanceStaffRole(groupName)) || isMaintenanceStaffRole(staff.chuc_vu)
}

function labelPermission(code: string) {
  const [moduleName = "", actionName = ""] = code.split(".")
  return {
    code,
    module_name: moduleName,
    action_name: actionName,
    module_label: prettifyPermissionModule(moduleName),
    action_label: prettifyPermissionAction(actionName, code),
    label: `${moduleName} · ${actionName}`,
  }
}

function parseCSVLine(line: string): string[] {
  const result: string[] = []
  let current = ""
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    if (char === '"') { inQuotes = !inQuotes }
    else if (char === "," && !inQuotes) { result.push(current.trim()); current = "" }
    else { current += char }
  }
  result.push(current.trim())
  return result
}

function downloadConfigTemplate(tab: FactoryConfigTab) {
  const cfgs: Record<FactoryConfigTab, { filename: string; rows: string[] }> = {
    warehouses: {
      filename: "mau_nhap_kho.csv",
      rows: [
        "ma_kho,ten_kho,thu_kho,loai_kho,trang_thai",
        "KA,Kho vật tư,Nguyễn Văn A,Vật tư,true",
        "KB,Kho hóa chất,,Hóa chất,true",
      ],
    },
    categories: {
      filename: "mau_nhap_nhom_vat_tu.csv",
      rows: [
        "ma_nhom,ten_nhom,thu_tu,trang_thai",
        "VT,Vật tư cơ khí,1,true",
        "HC,Hóa chất,2,true",
      ],
    },
    items: {
      filename: "mau_nhap_vat_tu.csv",
      rows: [
        "ma_nhom,ma_vat_tu,ten_vat_tu,don_vi,quy_cach,ma_kho,quan_ly_lo,quan_ly_han,ton_min,ton_max,don_gia,loai_tien",
        "VT,VT001,Dầu nhớt máy,Lít,SAE 40,KA,false,false,50,500,25,USD",
        "HC,HC001,Acid sulfuric,Kg,H2SO4 98%,KB,true,true,20,200,15000,KHR",
        "# Ghi chú: ma_kho hỗ trợ nhiều kho ngăn cách dấu chấm phẩy vd: KA;KB",
        "# don_gia là bắt buộc (>0); loai_tien nhận USD/KHR/VND, bỏ trống mặc định USD",
      ],
    },
    "delivery-points": {
      filename: "mau_diem_giao_nhan.csv",
      rows: [
        "ma_lo,doi,lat,lng,phien_a,phien_b,phien_c,phien_d,sort_order,is_active",
        "B5,2,12.632736,105.495549,\"A3,A4,A5\",\"B4,C4,D4,E4\",\"E5,D5D,C5D,C5T\",\"A3,A4,A5\",1,true",
      ],
    },
    "forest-plots": {
      filename: "lo_vuon.csv",
      rows: [],
    },
    "quality-targets": {
      // Tab này không dùng nút "Tải mẫu"/"Nhập CSV" (bị ẩn), giữ entry để thỏa mãn kiểu Record đầy đủ.
      filename: "muc_tieu_chat_luong.csv",
      rows: [],
    },
    "shift-assignments": {
      // Tab này không dùng nút "Tải mẫu"/"Nhập CSV" (bị ẩn), giữ entry để thỏa mãn kiểu Record đầy đủ.
      filename: "phan_cong_truc_ca.csv",
      rows: [],
    },
    "latex-line": {
      // Tab này không dùng nút "Tải mẫu"/"Nhập CSV" (bị ẩn), giữ entry để thỏa mãn kiểu Record đầy đủ.
      filename: "day_chuyen_mu_nuoc.csv",
      rows: [],
    },
    "opening-stock": {
      // Tab này không dùng nút "Tải mẫu"/"Nhập CSV" (bị ẩn), giữ entry để thỏa mãn kiểu Record đầy đủ.
      filename: "ton_dau_ky_thanh_pham.csv",
      rows: [],
    },
    "export-pallet-types": {
      // Tab này không dùng nút "Tải mẫu"/"Nhập CSV" (bị ẩn), giữ entry để thỏa mãn kiểu Record đầy đủ.
      filename: "loai_pallet_xuat.csv",
      rows: [],
    },
    "product-packaging": {
      // Tab này không dùng nút "Tải mẫu"/"Nhập CSV" (bị ẩn), giữ entry để thỏa mãn kiểu Record đầy đủ.
      filename: "quy_cach_dong_goi.csv",
      rows: [],
    },
    "product-grade": {
      // Tab này không dùng nút "Tải mẫu"/"Nhập CSV" (bị ẩn), giữ entry để thỏa mãn kiểu Record đầy đủ.
      filename: "quy_cach_chung_loai.csv",
      rows: [],
    },
    norms: {
      // Tab Định mức KTKT không dùng "Tải mẫu"/"Nhập CSV" (bị ẩn), giữ entry cho kiểu Record đầy đủ.
      filename: "dinh_muc_ktkt.csv",
      rows: [],
    },
    "pallet-components": {
      // Tab này không dùng nút "Tải mẫu"/"Nhập CSV" (bị ẩn), giữ entry để thỏa mãn kiểu Record đầy đủ.
      filename: "thanh_phan_pallet.csv",
      rows: [],
    },
    notifications: {
      // Tab Thông báo không dùng nút "Tải mẫu"/"Nhập CSV" (bị ẩn), giữ entry cho kiểu Record đầy đủ.
      filename: "thong_bao.csv",
      rows: [],
    },
  }
  const cfg = cfgs[tab]
  const blob = new Blob(["﻿" + cfg.rows.join("\r\n")], { type: "text/csv;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = cfg.filename
  link.click()
  URL.revokeObjectURL(url)
}

export default function SettingsPage() {
  const searchParams = useSearchParams()
  const [tab, setTab] = useState<SettingsTab>("system")
  const [systemTab, setSystemTab] = useState<SystemTab>("users")
  const [masterDataTab, setMasterDataTab] = useState<MasterDataTab>("suffixes")
  const [factoryId, setFactoryId] = useState<string | null>(null)
  const [user, setUser] = useState<SessionUser | null>(null)
  // Phòng ban mà chính user đang đăng nhập là lãnh đạo (Trưởng/Phó phòng, Giám đốc/Phó GĐ...) —
  // migration 20260807_kpi_department_scoping.sql đã cấp RLS cho họ tự quản lý Vị trí 5S/Khu
  // vực/Việc định kỳ đúng phòng ban mình mà KHÔNG cần quyền kpi.manage_config, nhưng UI Cài đặt
  // trước đó vẫn ẩn hoàn toàn tab "KPI & 5S" với họ — null = không phải lãnh đạo phòng ban nào.
  const [kpiLeaderDepartmentId, setKpiLeaderDepartmentId] = useState<string | null>(null)
  const [suffixes, setSuffixes] = useState<Suffix[]>([])
  const [loading, setLoading] = useState(true)
  const [profiles, setProfiles] = useState<ProfileRow[]>([])
  const [permissionOptions, setPermissionOptions] = useState<PermissionOption[]>([])
  const [factories, setFactories] = useState<FactoryOption[]>([])

  const [factoryInfo, setFactoryInfo] = useState<FactoryInfo>(emptyFactoryInfo())
  // Cột factories.ten_khmer chỉ có sau migration 20261004 — chưa có thì không gửi lên để khỏi hỏng cả lần lưu.
  const [factoryHasKhmerCol, setFactoryHasKhmerCol] = useState(false)
  const [savingFactory, setSavingFactory] = useState(false)
  const [factoryMsg, setFactoryMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const [modal, setModal] = useState<"add" | "edit" | null>(null)
  const [form, setForm] = useState<SuffixForm>(emptyForm())
  const [editCode, setEditCode] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [delConfirm, setDelConfirm] = useState<string | null>(null)
  const [error, setError] = useState("")

  const [userEditor, setUserEditor] = useState<UserEditor | null>(null)
  const [savingUser, setSavingUser] = useState(false)
  const [userError, setUserError] = useState("")

  const isAdmin = user?.role === "admin"
  const canManageSettings = isAdmin || hasPermission(user, "settings.manage_config")
  const canViewUsers = hasPermission(user, "users.view")
  const canApproveUsers = hasPermission(user, "users.approve")
  const canEditPermissions = hasPermission(user, "users.edit_permission")
  const canViewMasterData = isAdmin || hasPermission(user, "settings.master_data")
  const canViewMaintenanceConfig = isAdmin || hasPermission(user, "settings.maintenance_config")
  // GĐ2 chuẩn hoá quyền ISO (2026-10-02): bỏ quyền `iso.signature`. Ai được chọn soạn/xem xét/
  // phê duyệt thì bắt buộc phải ký, nên tab Chữ ký cá nhân luôn hiện cho mọi người đã đăng nhập.
  const canViewIsoSignature = !!user
  const canManageKpiConfig = isAdmin || hasPermission(user, "kpi.manage_config")
  const isKpiDeptLeader = kpiLeaderDepartmentId != null
  // Dùng cho tab "KPI & 5S" (sidebar + CRUD Vị trí/Khu vực) — mở rộng thêm lãnh đạo phòng ban,
  // KHÔNG đổi ý nghĩa `canManageKpiConfig` gốc (vẫn dùng riêng cho guard tổng phía trên).
  const canManageKpi5s = canManageKpiConfig || isKpiDeptLeader
  // Module Chấm công (GĐ C0): danh mục công việc / lý do vắng.
  const canManageAttendanceConfig = isAdmin || hasPermission(user, "attendance.manage_config") || hasPermission(user, "settings.manage_config")

  const [configTab, setConfigTab] = useState<FactoryConfigTab>("warehouses")
  const [invWarehouses, setInvWarehouses] = useState<InvWarehouseRow[]>([])
  const [invCategories, setInvCategories] = useState<InvCategoryRow[]>([])
  const [invItems, setInvItems] = useState<InvItemRow[]>([])
  const [deliveryPoints, setDeliveryPoints] = useState<DispatchDeliveryPointRow[]>([])
  const [dispatchDrivers, setDispatchDrivers] = useState<DispatchDriverRow[]>([])
  const [dispatchVehicles, setDispatchVehicles] = useState<DispatchVehicleRow[]>([])
  const [dispatchVehicleAssignments, setDispatchVehicleAssignments] = useState<DispatchVehicleAssignmentRow[]>([])
  const [dispatchSecondaryDrivers, setDispatchSecondaryDrivers] = useState<DispatchSecondaryDriverRow[]>([])
  const [secondaryDriversAvailable, setSecondaryDriversAvailable] = useState(true)
  const [forestPlots, setForestPlots] = useState<ForestPlotRow[]>([])
  const [forestPlotForm, setForestPlotForm] = useState<ForestPlotForm>(emptyForestPlotForm())
  const [forestPlotGeometry, setForestPlotGeometry] = useState<unknown>(null)
  const [forestPlotGeoImporting, setForestPlotGeoImporting] = useState(false)
  const forestPlotGeoImportRef = useRef<HTMLInputElement>(null)
  // GĐ5 EUDR: kiểm tra + làm sạch hình học NGAY khi người dùng vẽ/sửa polygon (phản hồi tức
  // thì trên bản đồ) — saveForestPlot dùng lại đúng kết quả này làm chốt chặn cuối cùng, không
  // tính lại. forestPlotGeometry === null là ca hợp lệ (lô chưa khảo sát ranh giới, cột
  // geometry nullable) — KHÔNG gọi gate, giữ nguyên null.
  const forestPlotGeometryCheck = useMemo(() => {
    if (forestPlotGeometry == null) return null
    const declaredAreaHa = forestPlotForm.dien_tich_ha ? parseFloat(forestPlotForm.dien_tich_ha) : null
    return prepareForestPlotGeometry(forestPlotGeometry, {
      plotCode: forestPlotForm.ten || undefined,
      declaredAreaHa: declaredAreaHa && declaredAreaHa > 0 ? declaredAreaHa : null,
    })
  }, [forestPlotGeometry, forestPlotForm.ten, forestPlotForm.dien_tich_ha])
  const [configLoading, setConfigLoading] = useState(false)
  const [configLoaded, setConfigLoaded] = useState(false)

  const [configModal, setConfigModal] = useState<"warehouse" | "category" | "item" | "delivery-point" | "driver" | "vehicle" | "forest-plot" | null>(null)
  const [configEditId, setConfigEditId] = useState<string | null>(null)
  const [invWarehouseForm, setInvWarehouseForm] = useState<InvWarehouseForm>({ code: "", name: "", keeper_name: "", keeper_user_id: "", warehouse_type: "", is_active: true })
  const [invCategoryForm, setInvCategoryForm] = useState<InvCategoryForm>({ code: "", name: "", sort_order: "0", is_active: true })
  // Tên nhóm đã xác nhận dù trùng tên vật tư (chỉ khi tạo mới; đổi tên phải xác nhận lại).
  const [categoryClashConfirmedName, setCategoryClashConfirmedName] = useState("")
  const [invItemForm, setInvItemForm] = useState<InvItemForm>({ category_id: "", code: "", name: "", unit: "", specification: "", cas_no: "", msds_url: "", msds_file_name: "", selected_warehouse_ids: [], location_codes: {}, manages_lot: false, manages_expiry: false, uses_shared_oil_stock: false, min_stock: "0", max_stock: "0", is_active: true, don_gia: "", loai_tien: "USD" })
  const [msdsUploading, setMsdsUploading] = useState(false)
  const [keeperDirectory, setKeeperDirectory] = useState<{ id: string; name: string; sub: string }[]>([])
  // Tồn bồn dầu theo kho (inventory_oil_stock_pools) — chỉ để hiển thị gợi ý trong form vật tư.
  const [invOilPools, setInvOilPools] = useState<Record<string, number>>({})
  // Mã vật tư đang sửa đã có phát sinh kho ⇒ không cho đổi cờ dùng chung bồn (trigger DB cũng chặn).
  const [invItemHasMovements, setInvItemHasMovements] = useState(false)
  const [deliveryPointForm, setDeliveryPointForm] = useState<DispatchDeliveryPointForm>(emptyDeliveryPointForm())
  const [dispatchDriverForm, setDispatchDriverForm] = useState<DispatchDriverForm>(emptyDispatchDriverForm())
  const [dispatchVehicleForm, setDispatchVehicleForm] = useState<DispatchVehicleForm>(emptyDispatchVehicleForm())
  const [vehicleDriverSearch, setVehicleDriverSearch] = useState("")
  const [assignmentHistoryVehicleId, setAssignmentHistoryVehicleId] = useState<string | null>(null)
  const [vehicleDriverAddOpen, setVehicleDriverAddOpen] = useState(false)
  const [vehicleDriverAddForm, setVehicleDriverAddForm] = useState({ name: "", code: "", phone: "", license_number: "", license_class: "", license_expiry: "", id_number: "", notes: "", is_active: true })
  const [vehicleDriverAddSaving, setVehicleDriverAddSaving] = useState(false)
  const [vehicleDriverAddError, setVehicleDriverAddError] = useState("")
  const [configSaving, setConfigSaving] = useState(false)
  const [configError, setConfigError] = useState("")
  const [configDelConfirm, setConfigDelConfirm] = useState<{ type: "warehouse" | "category" | "item" | "delivery-point" | "driver" | "vehicle" | "forest-plot"; id: string; label: string } | null>(null)
  const [importing, setImporting] = useState(false)
  // warnings: chỉ dùng bởi import Lô vườn (GĐ5 EUDR) — lô "repaired" (hệ thống tự sửa hình
  // học nhưng vẫn lưu được), tách khỏi errors (chỉ dùng cho lô "rejected").
  const [importResult, setImportResult] = useState<{ success: number; errors: string[]; warnings?: string[] } | null>(null)
  const importFileRef = useRef<HTMLInputElement>(null)

  // Maintenance tab state
  const [maintTab, setMaintTab] = useState<MaintenanceTab>("assets")
  const [maintAssets, setMaintAssets] = useState<MaintenanceAssetRow[]>([])
  const [maintStaff, setMaintStaff] = useState<MaintenanceStaffRow[]>([])
  const [personnelGroups, setPersonnelGroups] = useState<PersonnelGroupRow[]>([])
  const [personnelGroupsAvailable, setPersonnelGroupsAvailable] = useState(false)
  const [personnelGroupsIssue, setPersonnelGroupsIssue] = useState("")
  const [maintExtMats, setMaintExtMats] = useState<MaintenanceExtMaterialRow[]>([])
  const [maintLoading, setMaintLoading] = useState(false)
  const [maintLoaded, setMaintLoaded] = useState(false)
  const [maintModal, setMaintModal] = useState<"asset" | "staff" | "staff-group" | "ext-mat" | null>(null)
  const [maintEditId, setMaintEditId] = useState<string | null>(null)
  const [maintSaving, setMaintSaving] = useState(false)
  const [maintError, setMaintError] = useState("")
  const [maintDelConfirm, setMaintDelConfirm] = useState<{ type: "asset" | "staff" | "staff-group" | "ext-mat"; id: string; label: string } | null>(null)
  const [assetQr, setAssetQr] = useState<EquipmentQrTarget | null>(null)
  // GĐ3 — in tem QR hàng loạt
  const [assetBoPhanFilter, setAssetBoPhanFilter] = useState("")
  const [selectedAssetIds, setSelectedAssetIds] = useState<Set<string>>(() => new Set())
  const [assetLabelPrinting, setAssetLabelPrinting] = useState(false)
  const [selectedVehicleQrIds, setSelectedVehicleQrIds] = useState<Set<string>>(new Set())
  const [vehicleLabelPrinting, setVehicleLabelPrinting] = useState(false)
  const [vehicleLabelError, setVehicleLabelError] = useState<string | null>(null)
  const [assetLabelError, setAssetLabelError] = useState<string | null>(null)
  const [assetForm, setAssetForm] = useState({ ma_tb: "", ten_tb: "", bo_phan: "Mủ tạp", loai: "may_moc", nam_sd: "", bien_so: "", mo_ta: "", trang_thai: "active" })
  const [departments, setDepartments] = useState<DepartmentOption[]>([])

  // forceRefresh=true: bỏ qua getFreshAuthSession() (chỉ refresh khi client TỰ THẤY token sắp
  // hết hạn) — dùng khi ĐÃ BIẾT server vừa từ chối token hiện tại (SESSION_EXPIRED_MESSAGE), lúc
  // đó gọi lại getFreshAuthSession() bình thường có thể trả về Y NGUYÊN token cũ đã bị từ chối
  // (bug thật đã xác nhận qua console log: retry không hề có log lỗi refresh nào, vì client vẫn
  // nghĩ token còn hạn theo expires_at đang giữ) — phải ép refresh thật bằng forceRefreshAuthSession().
  const getAccessToken = async (forceRefresh = false): Promise<string> => {
    const tryOnce = async () => {
      const session = forceRefresh ? await forceRefreshAuthSession() : await getFreshAuthSession()
      const token = session?.access_token
      if (!token) throw new Error("Không lấy được access token từ session hiện tại")
      return token
    }
    try {
      return await tryOnce()
    } catch (error) {
      // Không nuốt lỗi thật — log rõ nguyên nhân gốc để còn debug được trên production.
      // Lỗi phổ biến nhất là race giữa nhiều nguồn refresh token cùng lúc (interval 60s,
      // focus-listener khi người dùng quay lại tab sau khi mở app Mail lấy OTP, autoRefreshToken
      // nền của SDK) — thường tự hết sau vài trăm mili-giây nên thử lại 1 lần trước khi kết luận.
      console.error(
        "getAccessToken: lần thử đầu thất bại, thử lại sau 600ms —",
        error instanceof Error ? `${error.name}: ${error.message}` : error,
      )
      await new Promise((resolve) => setTimeout(resolve, 600))
      try {
        return await tryOnce()
      } catch (retryError) {
        console.error(
          "getAccessToken: thử lại vẫn thất bại —",
          retryError instanceof Error ? `${retryError.name}: ${retryError.message}` : retryError,
        )
        throw new Error(SESSION_EXPIRED_MESSAGE)
      }
    }
  }

  // Admin reset user password & PIN modals
  const [adminResetPwdModal, setAdminResetPwdModal] = useState<{
    profile: ProfileRow
    newPassword: string
    show: boolean
    loading: boolean
    error: string
    success: string
  } | null>(null)

  const [adminResetPinModal, setAdminResetPinModal] = useState<{
    profile: ProfileRow
    newPin: string
    show: boolean
    loading: boolean
    error: string
    success: string
  } | null>(null)

  const [staffForm, setStaffForm] = useState({
    profile_id: "",
    ten: "",
    group_ids: [] as string[],
    primary_group_id: "",
    chuc_vu: "",
    gioi_tinh: "",
    chuc_vu_chinh_quyen: "",
    chuc_vu_kim_nhiem: "",
    mac_dinh_ky: false,
    email: "",
    phong_ban: "",
    department_id: "",
    active: true,
    attendance: emptyStaffAttendanceValue(),
  })
  const [staffViewFilter, setStaffViewFilter] = useState<StaffViewFilter>("all")
  const [showAccountPanel, setShowAccountPanel] = useState(false)
  const [showDisabledAccounts, setShowDisabledAccounts] = useState(false)
  const [personnelLinkModal, setPersonnelLinkModal] = useState<{ profileId: string; staffId: string } | null>(null)
  const [personnelGroupForm, setPersonnelGroupForm] = useState<PersonnelGroupForm>({
    code: "",
    name: "",
    description: "",
    sort_order: "0",
    is_active: true,
    nguon_hoat_dong: [],
  })
  const [groupSourceColReady, setGroupSourceColReady] = useState(false)
  const [extMatForm, setExtMatForm] = useState<ExtMaterialFormValues>(emptyExtMaterialForm)

  // Customers state
  const [customers, setCustomers] = useState<CustomerRow[]>([])
  const [customerLoading, setCustomerLoading] = useState(false)
  const [customerLoaded, setCustomerLoaded] = useState(false)
  const [customerModal, setCustomerModal] = useState<"add" | "edit" | null>(null)
  const [customerEditId, setCustomerEditId] = useState<string | null>(null)
  const [customerForm, setCustomerForm] = useState<CustomerForm>({ ma_kh: "", ten_kh_en: "", email: "", dia_chi: "", quoc_gia: "", nguoi_lien_he: "" })
  const [customerSaving, setCustomerSaving] = useState(false)
  const [customerError, setCustomerError] = useState("")
  const [customerDelConfirm, setCustomerDelConfirm] = useState<{ id: string; label: string } | null>(null)
  const [expandedCustomerId, setExpandedCustomerId] = useState<string | null>(null)

  const [requiredNotes, setRequiredNotes] = useState<RequiredNote[]>([])
  const [requiredNotesLoading, setRequiredNotesLoading] = useState(false)
  const [requiredNotesLoaded, setRequiredNotesLoaded] = useState(false)
  const [requiredNoteModal, setRequiredNoteModal] = useState<"add" | "edit" | null>(null)
  const [requiredNoteEditId, setRequiredNoteEditId] = useState<string | null>(null)
  const [requiredNoteForm, setRequiredNoteForm] = useState<RequiredNoteForm>({ content: "", sort_order: "0", is_active: true, mo_ta: "" })
  const [requiredNoteSaving, setRequiredNoteSaving] = useState(false)
  const [requiredNoteError, setRequiredNoteError] = useState("")
  const [requiredNoteDelConfirm, setRequiredNoteDelConfirm] = useState<{ id: string; label: string } | null>(null)

  // Loại văn bản state
  const [vanBanTypes, setVanBanTypes] = useState<VanBanDocumentTypeRow[]>([])
  const [vbtLoading, setVbtLoading] = useState(false)
  const [vbtLoaded, setVbtLoaded] = useState(false)
  const [vbtModal, setVbtModal] = useState<"add" | "edit" | null>(null)
  const [vbtEditId, setVbtEditId] = useState<string | null>(null)
  const [vbtForm, setVbtForm] = useState({ code: "", name: "", ky_hieu: "", sort_order: "0", is_active: true })
  const [vbtSaving, setVbtSaving] = useState(false)
  const [vbtError, setVbtError] = useState("")
  const [vbtDelConfirm, setVbtDelConfirm] = useState<{ id: string; label: string } | null>(null)

  // ISO & Văn bản tab state
  const [isoVanBanTab, setIsoVanBanTab] = useState<"chu-ky">("chu-ky")
  const [kpi5sTab, setKpi5sTab] = useState<"vi-tri" | "khu-vuc" | "tieu-chi" | "trong-so">("vi-tri")
  const [signatureUrl, setSignatureUrl] = useState<string | null>(null)
  const [signatureUploading, setSignatureUploading] = useState(false)
  const [pinForm, setPinForm] = useState({ pin: "", pinConfirm: "", showPin: false })
  const [pinSaving, setPinSaving] = useState(false)
  const [pinMsg, setPinMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [sigMsg, setSigMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [hasPinSet, setHasPinSet] = useState(false)
  const [passwordForm, setPasswordForm] = useState({ password: "", confirm: "", show: false })
  const [passwordSaving, setPasswordSaving] = useState(false)
  const [passwordMsg, setPasswordMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [sensitiveActionModal, setSensitiveActionModal] = useState<SensitiveActionModal | null>(null)
  const [sensitiveActionLoading, setSensitiveActionLoading] = useState(false)
  const [sensitiveActionError, setSensitiveActionError] = useState("")
  const signatureInputRef = useRef<HTMLInputElement>(null)

  const loadSuffixes = useCallback(async (fid: string) => {
    const { data } = await supabase.from("suffixes").select("*").eq("factory_id", fid).order("code")
    setSuffixes(data || [])
  }, [])

  const loadDepartments = useCallback(async () => {
    const { data } = await supabase
      .from("departments")
      .select("id, code, name, sort_order")
      .eq("is_active", true)
      .order("sort_order")
    setDepartments((data || []) as DepartmentOption[])
  }, [])

  const loadProfiles = useCallback(async (fid: string) => {
    const { data } = await supabase
      .from("profiles")
      .select(
        "id, username, full_name, factory_id, department, department_id, role, status, approved_by, approved_at, disabled_by, disabled_at",
      )
      .eq("factory_id", fid)
      .order("status")
      .order("username")

    setProfiles((data || []) as ProfileRow[])
  }, [])

  const loadPermissions = useCallback(async () => {
    const { data, error } = await supabase
      .from("permissions")
      .select("code, module_name, action_name")
      .order("module_name")
      .order("action_name")

    if (error || !data?.length) {
      setPermissionOptions(DEFAULT_PERMISSION_CODES.map(labelPermission))
      return
    }

    setPermissionOptions(
      data.filter((item) => !DEPRECATED_PERMISSION_CODES.has(item.code)).map((item) => ({
        code: item.code,
        module_name: item.module_name,
        action_name: item.action_name,
        module_label: prettifyPermissionModule(item.module_name),
        action_label: prettifyPermissionAction(item.action_name, item.code),
        label: `${item.module_name} · ${item.action_name}`,
      })),
    )
  }, [])

  const loadConfigData = useCallback(async (fid: string) => {
    setConfigLoading(true)
    try {
      const [wRes, cRes, iItemsRes, iCatCountRes, dRes, staffDirRes] = await Promise.all([
        supabase.from("inventory_warehouses").select("*").eq("factory_id", fid).order("code"),
        supabase.from("inventory_item_categories").select("id, factory_id, code, name, sort_order, is_active").eq("factory_id", fid).order("sort_order").order("code"),
        supabase.from("inventory_items").select("*").eq("factory_id", fid).order("code"),
        supabase.from("inventory_items").select("category_id").eq("factory_id", fid),
        supabase.from("dispatch_delivery_points").select("*").eq("factory_id", fid).order("sort_order").order("ma_lo"),
        supabase.from("maintenance_staff").select("id, ten, chuc_vu, is_active").eq("factory_id", fid).eq("is_active", true).order("ten"),
      ])
      const staffDir = ((staffDirRes.data || []) as { id: string; ten: string; chuc_vu: string | null }[])
        .filter((s) => (s.ten || "").trim())
        .map((s) => ({ id: `staff:${s.id}`, name: s.ten.trim(), sub: s.chuc_vu || "Nhân sự" }))
      setKeeperDirectory(staffDir)

      const nextWarehouses = (wRes.data || []) as InvWarehouseRow[]
      const rawCategories = (cRes.data || []) as Omit<InvCategoryRow, "itemCount">[]
      const countMap = new Map<string, number>()
      for (const row of (iCatCountRes.data || [])) {
        if (row.category_id) countMap.set(row.category_id, (countMap.get(row.category_id) || 0) + 1)
      }
      const nextCategories = rawCategories.map((row) => ({ ...row, itemCount: countMap.get(row.id) || 0 }))
      const warehouseCodeMap = new Map(nextWarehouses.map((w) => [w.id, w.code]))
      const categoryNameMap = new Map(nextCategories.map((c) => [c.id, c.name]))
      const nextItems = ((iItemsRes.data || []) as Omit<InvItemRow, "categoryName" | "warehouseCodes">[]).map((row) => ({
        ...row,
        uses_shared_oil_stock: !!row.uses_shared_oil_stock,
        categoryName: categoryNameMap.get(row.category_id || "") || "Chưa phân loại",
        warehouseCodes: (row.default_warehouse_ids || []).map((id) => warehouseCodeMap.get(id) || id),
      }))

      const nextDeliveryPoints = (dRes.data || []) as DispatchDeliveryPointRow[]

      const { data: forestPlotsData } = await supabase
        .from("forest_plots")
        .select("id, factory_id, ten, ma_lo_full, nong_truong, doi, giong, dien_tich_ha, nam_trong, nam_cao_up, is_active")
        .eq("factory_id", fid)
        .order("doi", { ascending: true, nullsFirst: false })
        .order("ten")

      setInvWarehouses(nextWarehouses)
      const { data: poolRows } = await supabase.from("inventory_oil_stock_pools").select("warehouse_id, on_hand").eq("factory_id", fid)
      setInvOilPools(Object.fromEntries(((poolRows || []) as { warehouse_id: string; on_hand: number | null }[]).map((p) => [p.warehouse_id, Number(p.on_hand) || 0])))
      setInvCategories(nextCategories)
      setInvItems(nextItems)
      setDeliveryPoints(nextDeliveryPoints)
      setForestPlots(forestPlotsData || [])
      setConfigLoaded(true)
    } finally {
      setConfigLoading(false)
    }
  }, [])

  const loadMaintenanceData = useCallback(async (fid: string) => {
    setMaintLoading(true)
    try {
      const [aRes, sRes, gRes, gmRes, mRes, driverRes, vehicleRes, assignmentRes] = await Promise.all([
        supabase.from("maintenance_assets").select("*").eq("factory_id", fid).order("bo_phan").order("ma_tb"),
        supabase.from("maintenance_staff").select("*").eq("factory_id", fid).order("ten"),
        supabase.from("personnel_groups").select("*").eq("factory_id", fid).order("sort_order").order("name"),
        supabase.from("personnel_group_members").select("staff_id, group_id, is_primary, personnel_groups(id, name, code)").eq("factory_id", fid),
        supabase.from("inventory_items").select("id, factory_id, code, name, unit, specification, category_id, image_url, don_gia, loai_tien, is_active, la_dich_vu").eq("factory_id", fid).in("nguon_tao", ["bao_tri_mua_ngoai", "bao_tri_gia_cong"]).order("name"),
        supabase.from("dispatch_drivers").select("*").eq("factory_id", fid).order("name"),
        supabase.from("dispatch_vehicles").select("id, factory_id, code, name, vehicle_type, plate_number, sort_order, is_active").eq("factory_id", fid).order("sort_order").order("code"),
        supabase.from("dispatch_vehicle_driver_assignments").select("id, factory_id, vehicle_id, driver_id, effective_from, effective_to, is_current, note").eq("factory_id", fid).order("is_current", { ascending: false }).order("effective_from", { ascending: false }),
      ])
      setMaintAssets((aRes.data || []) as MaintenanceAssetRow[])

      const personnelGroupsError = gRes.error?.message || ""
      const personnelGroupMembersError = gmRes.error?.message || ""
      const groupsUnavailable = (!!personnelGroupsError && isPersonnelGroupsUnavailableError(personnelGroupsError))
        || (!!personnelGroupMembersError && isPersonnelGroupsUnavailableError(personnelGroupMembersError))

      console.info("[settings] personnel groups query", {
        factoryId: fid,
        personnel_groups: {
          status: gRes.status,
          count: gRes.data?.length || 0,
          error: gRes.error ? { message: gRes.error.message, code: gRes.error.code } : null,
        },
        personnel_group_members: {
          status: gmRes.status,
          count: gmRes.data?.length || 0,
          error: gmRes.error ? { message: gmRes.error.message, code: gmRes.error.code } : null,
        },
      })

      if (groupsUnavailable) {
        setPersonnelGroups([])
        setPersonnelGroupsAvailable(false)
        setPersonnelGroupsIssue(formatPersonnelGroupsIssue(personnelGroupsError, personnelGroupMembersError))
      } else {
        setPersonnelGroups((gRes.data || []) as PersonnelGroupRow[])
        // Cột nguon_hoat_dong có từ migration 20261224 — chưa chạy thì không hiện / không gửi.
        setGroupSourceColReady((gRes.data || []).some((g) => "nguon_hoat_dong" in (g as object)))
        setPersonnelGroupsAvailable(true)
        setPersonnelGroupsIssue("")
      }

      if (gRes.error && !groupsUnavailable) {
        setMaintError(gRes.error.message)
      }

      if (gmRes.error && !groupsUnavailable) {
        setMaintError(gmRes.error.message)
      }

      const groupMap = new Map<string, { group_ids: string[]; group_names: string[]; primary_group_id: string | null }>()
      for (const row of (groupsUnavailable ? [] : (gmRes.data || [])) as PersonnelGroupMemberRow[]) {
        const existing = groupMap.get(row.staff_id) || { group_ids: [], group_names: [], primary_group_id: null }
        if (row.group_id && !existing.group_ids.includes(row.group_id)) existing.group_ids.push(row.group_id)
        const groupName = row.personnel_groups?.[0]?.name?.trim()
        if (groupName && !existing.group_names.includes(groupName)) existing.group_names.push(groupName)
        if (row.is_primary) existing.primary_group_id = row.group_id
        groupMap.set(row.staff_id, existing)
      }

      // Tra cứu phòng ban từ profiles liên kết để dự phòng khi bảng maintenance_staff chưa có cột
      const linkedProfileIds = ((sRes.data || []) as { profile_id: string | null }[]).map((s) => s.profile_id).filter(Boolean) as string[]
      const profileDeptMap = new Map<string, { department: string | null; department_id: string | null }>()
      if (linkedProfileIds.length > 0) {
        const { data: linkedProfs } = await supabase.from("profiles").select("id, department, department_id").in("id", linkedProfileIds)
        if (linkedProfs) {
          for (const p of linkedProfs) {
            profileDeptMap.set(p.id, { department: p.department || null, department_id: p.department_id || null })
          }
        }
      }

      const nextStaff = ((sRes.data || []) as Array<Omit<MaintenanceStaffRow, "group_ids" | "group_names" | "primary_group_id">>).map((staff) => {
        const groups = groupMap.get(staff.id)
        const linkedDept = staff.profile_id ? profileDeptMap.get(staff.profile_id) : null
        return {
          ...staff,
          phong_ban: (staff as { phong_ban?: string | null }).phong_ban || linkedDept?.department || null,
          department_id: (staff as { department_id?: string | null }).department_id || linkedDept?.department_id || null,
          group_ids: groups?.group_ids || [],
          group_names: groups?.group_names || [],
          primary_group_id: groups?.primary_group_id || null,
        }
      })
      setMaintStaff(nextStaff)
      setMaintExtMats(
        ((mRes.data || []) as { id: string; factory_id: string; code: string | null; name: string; unit: string | null; specification: string | null; category_id: string | null; image_url: string | null; don_gia: number | null; loai_tien: string | null; is_active: boolean | null; la_dich_vu: boolean | null }[]).map((r) => ({
          id: r.id,
          factory_id: r.factory_id,
          ten_vat_tu: r.name,
          dvt: r.unit,
          code: r.code,
          specification: r.specification,
          category_id: r.category_id,
          image_url: r.image_url,
          don_gia: Number(r.don_gia) || 0,
          loai_tien: r.loai_tien || "USD",
          is_active: r.is_active !== false,
          la_dich_vu: r.la_dich_vu === true,
        })),
      )

      const nextDrivers = (driverRes.data || []) as DispatchDriverRow[]
      const nextAssignments = (assignmentRes.data || []) as DispatchVehicleAssignmentRow[]
      const driverNameMap = new Map(nextDrivers.map((r) => [r.id, r.name]))
      const currentAssignmentMap = new Map<string, DispatchVehicleAssignmentRow>()
      for (const a of nextAssignments) {
        const existing = currentAssignmentMap.get(a.vehicle_id)
        if (!existing && a.is_current) { currentAssignmentMap.set(a.vehicle_id, a); continue }
        if (!existing) { currentAssignmentMap.set(a.vehicle_id, a); continue }
        if (!existing.is_current && a.is_current) currentAssignmentMap.set(a.vehicle_id, a)
      }
      const nextVehicles = ((vehicleRes.data || []) as Omit<DispatchVehicleRow, "current_driver_id" | "current_driver_name" | "current_assignment_from">[]).map((row) => {
        const ca = currentAssignmentMap.get(row.id)
        return { ...row, current_driver_id: ca?.driver_id || null, current_driver_name: ca ? driverNameMap.get(ca.driver_id) || "Không xác định" : "", current_assignment_from: ca?.effective_from || null }
      })
      setDispatchDrivers(nextDrivers)
      setDispatchVehicles(nextVehicles)
      setDispatchVehicleAssignments(nextAssignments)
      // Tài xế phụ (migration 20261201) — bảng chưa có thì ẩn mục tài xế phụ, không chặn phần còn lại.
      const secRes = await supabase
        .from("dispatch_vehicle_secondary_drivers")
        .select("id, vehicle_id, driver_id, effective_from, effective_to, is_current")
        .eq("factory_id", fid)
        .order("effective_from", { ascending: false })
      setSecondaryDriversAvailable(!secRes.error)
      setDispatchSecondaryDrivers((secRes.data || []) as DispatchSecondaryDriverRow[])
      setMaintLoaded(true)
    } finally {
      setMaintLoading(false)
    }
  }, [])

  const ensureMaintenanceProfileAvailable = useCallback(async (profileId: string, currentStaffId?: string | null) => {
    let query = supabase
      .from("maintenance_staff")
      .select("id, ten")
      .eq("profile_id", profileId)
      .limit(1)

    if (currentStaffId) {
      query = query.neq("id", currentStaffId)
    }

    const { data, error } = await query.maybeSingle()
    if (error && error.code !== "PGRST116") {
      return { ok: false as const, error: error.message }
    }

    if (data) {
      return { ok: false as const, error: getMaintenanceProfileLinkConflictMessage(data.ten) }
    }

    return { ok: true as const }
  }, [])

  const loadCustomers = useCallback(async (fid: string) => {
    setCustomerLoading(true)
    try {
      const { data } = await supabase.from("customers").select("id, factory_id, ma_kh, ten_kh_en, email, dia_chi, quoc_gia, nguoi_lien_he").eq("factory_id", fid).order("ten_kh_en")
      setCustomers((data || []) as CustomerRow[])
      setCustomerLoaded(true)
    } finally {
      setCustomerLoading(false)
    }
  }, [])

  const loadMasterRequiredNotes = useCallback(async (fid: string) => {
    setRequiredNotesLoading(true)
    try {
      setRequiredNotes(await loadRequiredNotes(supabase, fid, false))
      setRequiredNotesLoaded(true)
    } finally {
      setRequiredNotesLoading(false)
    }
  }, [])

  const loadVanBanTypes = useCallback(async (_fid: string) => {
    setVbtLoading(true)
    try {
      // Bảng van_ban_document_types là danh mục dùng chung toàn hệ thống,
      // không có cột factory_id (xem supabase/migrations/20260610_van_ban_types_sequences.sql)
      const { data } = await supabase
        .from("van_ban_document_types")
        .select("id, code, name, ky_hieu, sort_order, is_active")
        .order("sort_order")
      setVanBanTypes((data || []) as VanBanDocumentTypeRow[])
      setVbtLoaded(true)
    } finally {
      setVbtLoading(false)
    }
  }, [])

  const saveMaintAsset = async () => {
    if (!factoryId) return
    if (!assetForm.ma_tb.trim()) { setMaintError("Mã thiết bị không được để trống"); return }
    if (!assetForm.ten_tb.trim()) { setMaintError("Tên thiết bị không được để trống"); return }
    setMaintSaving(true); setMaintError("")
    try {
      const payload = { factory_id: factoryId, ma_tb: assetForm.ma_tb.trim(), ten_tb: assetForm.ten_tb.trim(), bo_phan: assetForm.bo_phan, loai: assetForm.loai, nam_sd: assetForm.nam_sd.trim() || null, bien_so: assetForm.bien_so.trim() || null, mo_ta: assetForm.mo_ta.trim() || null, trang_thai: assetForm.trang_thai }
      const result = maintEditId
        ? await supabase.from("maintenance_assets").update(payload).eq("id", maintEditId).eq("factory_id", factoryId)
        : await supabase.from("maintenance_assets").insert(payload)
      if (result.error) { setMaintError(result.error.message); return }
      setMaintModal(null)
      void loadMaintenanceData(factoryId)
    } catch (e) { setMaintError(e instanceof Error ? e.message : "Lỗi") } finally { setMaintSaving(false) }
  }

  const saveMaintStaff = async () => {
    if (!factoryId) return
    if (!staffForm.ten.trim()) { setMaintError("Tên không được để trống"); return }
    const attendanceError = validateStaffAttendance(staffForm.attendance)
    if (attendanceError) { setMaintError(attendanceError); return }
    setMaintSaving(true); setMaintError("")
    try {
        // Mỗi vị trí tổ trưởng / tổ phó (cùng tổ, ca, dây chuyền) chỉ 1 người.
        const roleHolder = await findRoleConflict(factoryId, maintEditId, staffForm.attendance)
        if (roleHolder) {
          setMaintError(`${roleHolder} đang giữ vị trí ${staffForm.attendance.to_vai_tro === "to_truong" ? "trưởng" : "phó"} của Ca/Tổ này (cùng dây chuyền). Bỏ vai trò của người đó trước, hoặc chọn vị trí khác.`)
          return
        }
        const nextProfileId = staffForm.profile_id || null
        if (nextProfileId) {
          const profileAvailability = await ensureMaintenanceProfileAvailable(nextProfileId, maintEditId)
          if (!profileAvailability.ok) { setMaintError(profileAvailability.error); return }
        }

        const payload: Record<string, unknown> = {
          factory_id: factoryId,
          profile_id: nextProfileId,
          ten: staffForm.ten.trim(),
          chuc_vu: staffForm.chuc_vu.trim() || null,
          gioi_tinh: staffForm.gioi_tinh || null,
          chuc_vu_chinh_quyen: staffForm.chuc_vu_chinh_quyen.trim() || null,
          chuc_vu_kim_nhiem: staffForm.chuc_vu_kim_nhiem.trim() || null,
          mac_dinh_ky: staffForm.mac_dinh_ky,
          email: staffForm.email.trim() || null,
          phong_ban: staffForm.phong_ban?.trim() || null,
          department_id: staffForm.department_id || null,
          active: staffForm.active,
          ...staffAttendancePayload(staffForm.attendance),
        }
      let result = maintEditId
        ? await supabase.from("maintenance_staff").update(payload).eq("id", maintEditId).eq("factory_id", factoryId).select("id").single()
        : await supabase.from("maintenance_staff").insert(payload).select("id").single()
      if (
        result.error &&
        (result.error.code === "42703" ||
          result.error.code === "PGRST204" ||
          /schema cache|does not exist|42703/i.test(result.error.message))
      ) {
        // Cột mới chưa có (chưa chạy migration) ⇒ bỏ các cột tuỳ chọn rồi lưu lại. Chỉ thiếu quoc_tich (20261215) ⇒ bỏ
        // riêng cột đó để không mất các cột chấm công khác.
        const fallbackPayload = { ...payload }
        const cols = /quoc_tich/.test(result.error.message)
          ? ["quoc_tich"]
          : ["phong_ban", "department_id", "mac_dinh_ky", ...STAFF_ATTENDANCE_COLUMNS]
        for (const col of cols) delete fallbackPayload[col]
        result = maintEditId
          ? await supabase.from("maintenance_staff").update(fallbackPayload).eq("id", maintEditId).eq("factory_id", factoryId).select("id").single()
          : await supabase.from("maintenance_staff").insert(fallbackPayload).select("id").single()
      }
      if (result.error) {
        setMaintError(
          isMaintenanceProfileLinkConstraintError(result.error.message)
            ? getMaintenanceProfileLinkConflictMessage()
            : /uniq_maintenance_staff_ma_nhan_su/.test(result.error.message)
              ? `Mã nhân sự "${staffForm.attendance.ma_nhan_su}" đã được dùng cho người khác.`
              : result.error.message,
        )
        return
      }

      // Đồng bộ thông tin phòng ban sang profile người dùng nếu đã liên kết
      if (nextProfileId) {
        await supabase
          .from("profiles")
          .update({
            department: staffForm.phong_ban?.trim() || null,
            department_id: staffForm.department_id || null,
          })
          .eq("id", nextProfileId)
        void loadProfiles(factoryId)
      }
      const savedStaffId = result.data?.id
      if (savedStaffId && personnelGroupsAvailable) {
        const deleteMembershipRes = await supabase.from("personnel_group_members").delete().eq("factory_id", factoryId).eq("staff_id", savedStaffId)
        if (deleteMembershipRes.error && !/personnel_group_members|does not exist|Could not find the table/i.test(deleteMembershipRes.error.message)) {
          setMaintError(deleteMembershipRes.error.message)
          return
        }

        if (staffForm.group_ids.length > 0) {
          const insertMembershipRes = await supabase
            .from("personnel_group_members")
            .insert(staffForm.group_ids.map((groupId) => ({
              factory_id: factoryId,
              staff_id: savedStaffId,
              group_id: groupId,
              is_primary: groupId === staffForm.primary_group_id,
            })))

          if (insertMembershipRes.error && !/personnel_group_members|does not exist|Could not find the table/i.test(insertMembershipRes.error.message)) {
            setMaintError(insertMembershipRes.error.message)
            return
          }
        }
      }
      setMaintModal(null)
      void loadMaintenanceData(factoryId)
    } catch (e) { setMaintError(e instanceof Error ? e.message : "Lỗi") } finally { setMaintSaving(false) }
  }

  const handleAdminResetPassword = async () => {
    if (!adminResetPwdModal) return
    if (!adminResetPwdModal.newPassword || adminResetPwdModal.newPassword.length < 6) {
      setAdminResetPwdModal((prev) => (prev ? { ...prev, error: "Mật khẩu mới phải có ít nhất 6 ký tự" } : null))
      return
    }
    setAdminResetPwdModal((prev) => (prev ? { ...prev, loading: true, error: "", success: "" } : null))
    try {
      const accessToken = await getAccessToken()
      const res = await fetch("/api/account/admin-reset-credentials", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          targetUserId: adminResetPwdModal.profile.id,
          userId: adminResetPwdModal.profile.id,
          action: "password",
          newPassword: adminResetPwdModal.newPassword,
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.ok) {
        setAdminResetPwdModal((prev) =>
          prev ? { ...prev, loading: false, error: data.error || "Không thể đặt lại mật khẩu" } : null,
        )
        return
      }
      setAdminResetPwdModal((prev) =>
        prev ? { ...prev, loading: false, success: data.message || "Đặt lại mật khẩu thành công!" } : null,
      )
      setTimeout(() => {
        setAdminResetPwdModal(null)
      }, 1500)
    } catch (e) {
      setAdminResetPwdModal((prev) =>
        prev ? { ...prev, loading: false, error: e instanceof Error ? e.message : "Lỗi kết nối" } : null,
      )
    }
  }

  const handleAdminResetPin = async () => {
    if (!adminResetPinModal) return
    if (!/^\d{4,6}$/.test(adminResetPinModal.newPin)) {
      setAdminResetPinModal((prev) => (prev ? { ...prev, error: "Mã PIN phải gồm từ 4 đến 6 chữ số" } : null))
      return
    }
    setAdminResetPinModal((prev) => (prev ? { ...prev, loading: true, error: "", success: "" } : null))
    try {
      const accessToken = await getAccessToken()
      const res = await fetch("/api/account/admin-reset-credentials", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          targetUserId: adminResetPinModal.profile.id,
          userId: adminResetPinModal.profile.id,
          action: "pin",
          newPin: adminResetPinModal.newPin,
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.ok) {
        setAdminResetPinModal((prev) =>
          prev ? { ...prev, loading: false, error: data.error || "Không thể đặt lại mã PIN" } : null,
        )
        return
      }
      setAdminResetPinModal((prev) =>
        prev ? { ...prev, loading: false, success: data.message || "Đặt lại mã PIN thành công!" } : null,
      )
      setTimeout(() => {
        setAdminResetPinModal(null)
      }, 1500)
    } catch (e) {
      setAdminResetPinModal((prev) =>
        prev ? { ...prev, loading: false, error: e instanceof Error ? e.message : "Lỗi kết nối" } : null,
      )
    }
  }

  const savePersonnelGroup = async () => {
    if (!factoryId) return
    if (!personnelGroupsAvailable) { setMaintError(personnelGroupsIssue || "Tính năng nhóm chưa sẵn sàng trên hệ thống này."); return }
    if (!personnelGroupForm.name.trim()) { setMaintError("Tên nhóm không được để trống"); return }
    setMaintSaving(true); setMaintError("")
    try {
      const payload = {
        factory_id: factoryId,
        code: personnelGroupForm.code.trim() || null,
        name: personnelGroupForm.name.trim(),
        description: personnelGroupForm.description.trim() || null,
        sort_order: Number(personnelGroupForm.sort_order || 0),
        is_active: personnelGroupForm.is_active,
        ...(groupSourceColReady ? { nguon_hoat_dong: personnelGroupForm.nguon_hoat_dong } : {}),
      }
      const result = maintEditId
        ? await supabase.from("personnel_groups").update(payload).eq("id", maintEditId).eq("factory_id", factoryId)
        : await supabase.from("personnel_groups").insert(payload)
      if (result.error) { setMaintError(result.error.message); return }
      setMaintModal(null)
      void loadMaintenanceData(factoryId)
    } catch (e) { setMaintError(e instanceof Error ? e.message : "Lỗi") } finally { setMaintSaving(false) }
  }

  const deleteMaintItem = async () => {
    if (!factoryId || !maintDelConfirm) return
    if (maintDelConfirm.type === "ext-mat") {
      // Vật tư có thể đã có giao dịch kho / đề nghị mua ⇒ chỉ ngừng sử dụng, không xoá.
      await supabase.from("inventory_items").update({ is_active: false }).eq("id", maintDelConfirm.id).eq("factory_id", factoryId)
      setMaintDelConfirm(null)
      void loadMaintenanceData(factoryId)
      return
    }
    const table = maintDelConfirm.type === "asset"
      ? "maintenance_assets"
      : maintDelConfirm.type === "staff"
        ? "maintenance_staff"
        : maintDelConfirm.type === "staff-group"
          ? "personnel_groups"
          : "maintenance_external_materials"
    await supabase.from(table).delete().eq("id", maintDelConfirm.id).eq("factory_id", factoryId)
    setMaintDelConfirm(null)
    void loadMaintenanceData(factoryId)
  }

  const saveConfigWarehouse = async () => {
    if (!factoryId) return
    if (!invWarehouseForm.code.trim()) { setConfigError("Mã kho không được để trống"); return }
    if (!invWarehouseForm.name.trim()) { setConfigError("Tên kho không được để trống"); return }
    setConfigSaving(true)
    setConfigError("")
    try {
      const basePayload = { factory_id: factoryId, code: invWarehouseForm.code.trim().toUpperCase(), name: invWarehouseForm.name.trim(), keeper_name: invWarehouseForm.keeper_name.trim() || null, warehouse_type: invWarehouseForm.warehouse_type.trim() || null, is_active: invWarehouseForm.is_active }
      const fullPayload = { ...basePayload, keeper_user_id: invWarehouseForm.keeper_user_id && !invWarehouseForm.keeper_user_id.startsWith("staff:") ? invWarehouseForm.keeper_user_id : null }
      let result = configEditId
        ? await supabase.from("inventory_warehouses").update(fullPayload).eq("id", configEditId).eq("factory_id", factoryId)
        : await supabase.from("inventory_warehouses").insert(fullPayload)
      if (result.error && /keeper_user_id/i.test(result.error.message)) {
        result = configEditId
          ? await supabase.from("inventory_warehouses").update(basePayload).eq("id", configEditId).eq("factory_id", factoryId)
          : await supabase.from("inventory_warehouses").insert(basePayload)
      }
      if (result.error) { setConfigError(result.error.message); return }
      setConfigModal(null)
      void loadConfigData(factoryId)
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : "Lỗi không xác định")
    } finally {
      setConfigSaving(false)
    }
  }

  const saveConfigCategory = async () => {
    if (!factoryId) return
    if (!invCategoryForm.code.trim()) { setConfigError("Mã nhóm không được để trống"); return }
    if (!invCategoryForm.name.trim()) { setConfigError("Tên nhóm không được để trống"); return }
    if (!configEditId && findCategoryNameClashes(invCategoryForm.name, invItems).length && !isClashConfirmed(categoryClashConfirmedName, invCategoryForm.name)) {
      setConfigError("Tên nhóm trùng tên vật tư — tick xác nhận bên dưới nếu chắc chắn đây là nhóm vật tư.")
      return
    }
    setConfigSaving(true)
    setConfigError("")
    try {
      const payload = { factory_id: factoryId, code: invCategoryForm.code.trim().toUpperCase(), name: invCategoryForm.name.trim(), sort_order: Number(invCategoryForm.sort_order) || 0, is_active: invCategoryForm.is_active }
      const result = configEditId
        ? await supabase.from("inventory_item_categories").update(payload).eq("id", configEditId).eq("factory_id", factoryId)
        : await supabase.from("inventory_item_categories").insert(payload)
      if (result.error) { setConfigError(result.error.message); return }
      setConfigModal(null)
      void loadConfigData(factoryId)
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : "Lỗi không xác định")
    } finally {
      setConfigSaving(false)
    }
  }

  const saveConfigItem = async () => {
    if (!factoryId) return
    if (!invItemForm.category_id) { setConfigError("Vui lòng chọn nhóm vật tư"); return }
    if (!invItemForm.code.trim()) { setConfigError("Mã vật tư không được để trống"); return }
    if (!invItemForm.name.trim()) { setConfigError("Tên vật tư không được để trống"); return }
    if (!invItemForm.unit.trim()) { setConfigError("Đơn vị tính không được để trống"); return }
    if (invItemForm.selected_warehouse_ids.length === 0) { setConfigError("Phải chọn ít nhất 1 kho chứa"); return }
    if (!(Number(invItemForm.don_gia) > 0)) { setConfigError("Vui lòng nhập Đơn giá (bắt buộc, dùng để tự điền khi chọn vật tư trong biên bản Bảo trì)"); return }
    const editingItem = configEditId ? invItems.find((it) => it.id === configEditId) : null
    const oilFlagChanged = !!editingItem && editingItem.uses_shared_oil_stock !== invItemForm.uses_shared_oil_stock
    const newCode = invItemForm.code.trim().toUpperCase()
    const codeChanged = !!editingItem && editingItem.code.toUpperCase() !== newCode
    if (codeChanged && !canManageSettings) { setConfigError("Chỉ admin hoặc người có quyền cấu hình được đổi mã vật tư."); return }
    const codeClash = invItems.find((it) => it.id !== configEditId && it.code.toUpperCase() === newCode)
    if (codeClash) { setConfigError(`Mã ${newCode} đã thuộc vật tư "${codeClash.name}".`); return }
    if (codeChanged && !window.confirm(`Đổi mã vật tư ${editingItem!.code} → ${newCode}?\nChứng từ cũ vẫn liên kết đúng vật tư; file PDF đã ký giữ mã cũ.`)) return
    const selectedCategory = invCategories.find((c) => c.id === invItemForm.category_id)
    // Chỉ nhóm nhiên liệu / dầu được bật bồn dầu. Mã cũ đã bật sẵn (dữ liệu lịch sử) thì giữ nguyên, không ép tắt.
    if (invItemForm.uses_shared_oil_stock && !isFuelCategory(selectedCategory) && !editingItem?.uses_shared_oil_stock) {
      setConfigError(`"Dùng chung bồn dầu" chỉ dành cho nhóm nhiên liệu / dầu — nhóm "${selectedCategory?.name || ""}" không áp dụng.`)
      return
    }
    setConfigSaving(true)
    setConfigError("")
    try {
      if (oilFlagChanged) {
        // Đổi cờ khi đã có nhập/xuất ⇒ tồn cũ nằm sai chỗ, huỷ phiếu cũ trừ nhầm bồn. Trigger DB cũng chặn.
        const { count, error: mvErr } = await supabase.from("inventory_stock_movements").select("id", { count: "exact", head: true }).eq("item_id", configEditId as string).eq("factory_id", factoryId)
        if (mvErr) { setConfigError(mvErr.message); return }
        if ((count || 0) > 0) { setConfigError(`Mã đã có ${count} phát sinh kho — không thể đổi "Dùng chung bồn dầu". Hãy tạo mã mới nếu cần.`); return }
      }
      const baseItemPayload = { factory_id: factoryId, category_id: invItemForm.category_id, code: invItemForm.code.trim().toUpperCase(), name: invItemForm.name.trim(), unit: invItemForm.unit.trim(), specification: invItemForm.specification.trim() || null, default_warehouse_ids: invItemForm.selected_warehouse_ids, manages_lot: invItemForm.manages_lot, manages_expiry: invItemForm.manages_expiry, uses_shared_oil_stock: invItemForm.uses_shared_oil_stock, min_stock: Number(invItemForm.min_stock) || 0, max_stock: Number(invItemForm.max_stock) || 0, is_active: invItemForm.is_active, don_gia: Number(invItemForm.don_gia) || 0, loai_tien: invItemForm.loai_tien || "USD" }
      const fullItemPayload = { ...baseItemPayload, cas_no: invItemForm.cas_no.trim() || null, msds_url: invItemForm.msds_url.trim() || null, msds_file_name: invItemForm.msds_file_name.trim() || null }
      let result = configEditId
        ? await supabase.from("inventory_items").update(fullItemPayload).eq("id", configEditId).eq("factory_id", factoryId).select("id").single()
        : await supabase.from("inventory_items").insert(fullItemPayload).select("id").single()
      if (result.error && /cas_no|msds_url|msds_file_name/i.test(result.error.message)) {
        result = configEditId
          ? await supabase.from("inventory_items").update(baseItemPayload).eq("id", configEditId).eq("factory_id", factoryId).select("id").single()
          : await supabase.from("inventory_items").insert(baseItemPayload).select("id").single()
      }
      if (result.error || !result.data?.id) {
        const msg = result.error?.message || "Không lưu được vật tư"
        setConfigError(/INV_SHARED_OIL_LOCKED/.test(msg) ? `Mã đã có phát sinh kho — không thể đổi "Dùng chung bồn dầu".` : msg)
        return
      }
      const itemId = result.data.id as string
      await supabase.from("inventory_item_warehouse_rules").delete().eq("item_id", itemId).eq("factory_id", factoryId)
      const rulesPayload = invItemForm.selected_warehouse_ids.map((wId, idx) => ({ factory_id: factoryId, item_id: itemId, warehouse_id: wId, min_stock: Number(invItemForm.min_stock) || 0, max_stock: Number(invItemForm.max_stock) || 0, reorder_point: Number(invItemForm.min_stock) || 0, safety_stock: Number(invItemForm.min_stock) || 0, is_primary: idx === 0, location_code: (invItemForm.location_codes[wId] || "").trim() || null }))
      const rulesResult = await supabase.from("inventory_item_warehouse_rules").insert(rulesPayload)
      if (rulesResult.error) { setConfigError(rulesResult.error.message); return }
      invalidateUnitOptions(factoryId)
      setConfigModal(null)
      void loadConfigData(factoryId)
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : "Lỗi không xác định")
    } finally {
      setConfigSaving(false)
    }
  }

  const saveDeliveryPoint = async () => {
    if (!factoryId) return
    if (!deliveryPointForm.ma_lo.trim()) { setConfigError("Mã điểm không được để trống"); return }
    if (!deliveryPointForm.doi.trim()) { setConfigError("Đội lớn không được để trống"); return }
    const doiNhoInput = deliveryPointForm.doi_nho.trim()
    if (doiNhoInput && doiOfDoiNho(doiNhoInput) !== Number(deliveryPointForm.doi)) {
      setConfigError(`Đội nhỏ phải có dạng "${Number(deliveryPointForm.doi) || "<đội lớn>"}.<số>", ví dụ ${Number(deliveryPointForm.doi) || 1}.1`)
      return
    }
    if (!deliveryPointForm.lat.trim() || Number.isNaN(Number(deliveryPointForm.lat))) { setConfigError("Vĩ độ không hợp lệ"); return }
    if (!deliveryPointForm.lng.trim() || Number.isNaN(Number(deliveryPointForm.lng))) { setConfigError("Kinh độ không hợp lệ"); return }
    setConfigSaving(true)
    setConfigError("")
    try {
      const payload = {
        factory_id: factoryId,
        ma_lo: deliveryPointForm.ma_lo.trim().toUpperCase(),
        doi: Number(deliveryPointForm.doi),
        doi_nho: doiNhoInput || null,
        lat: Number(deliveryPointForm.lat),
        lng: Number(deliveryPointForm.lng),
        phien_a: parsePointPhaseList(deliveryPointForm.phien_a),
        phien_b: parsePointPhaseList(deliveryPointForm.phien_b),
        phien_c: parsePointPhaseList(deliveryPointForm.phien_c),
        phien_d: parsePointPhaseList(deliveryPointForm.phien_d),
        sort_order: Number(deliveryPointForm.sort_order) || 0,
        is_active: deliveryPointForm.is_active,
      }
      const result = configEditId
        ? await supabase.from("dispatch_delivery_points").update(payload).eq("id", configEditId).eq("factory_id", factoryId)
        : await supabase.from("dispatch_delivery_points").insert(payload)
      if (result.error) { setConfigError(result.error.message); return }
      setConfigModal(null)
      void loadConfigData(factoryId)
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : "Lỗi không xác định")
    } finally {
      setConfigSaving(false)
    }
  }

  const saveDispatchDriver = async () => {
    if (!factoryId) return
    if (!dispatchDriverForm.name.trim()) { setConfigError("Tên tài xế không được để trống"); return }
    setConfigSaving(true)
    setConfigError("")
    try {
      const payload = {
        factory_id: factoryId,
        code: dispatchDriverForm.code.trim().toUpperCase() || null,
        name: dispatchDriverForm.name.trim(),
        phone: dispatchDriverForm.phone.trim() || null,
        license_number: dispatchDriverForm.license_number.trim() || null,
        license_class: dispatchDriverForm.license_class.trim() || null,
        license_expiry: dispatchDriverForm.license_expiry || null,
        id_number: dispatchDriverForm.id_number.trim() || null,
        notes: dispatchDriverForm.notes.trim() || null,
        is_active: dispatchDriverForm.is_active,
        staff_id: dispatchDriverForm.staff_id || null,
      }
      let result = configEditId
        ? await supabase.from("dispatch_drivers").update(payload).eq("id", configEditId).eq("factory_id", factoryId)
        : await supabase.from("dispatch_drivers").insert(payload)
      if (result.error && /staff_id/.test(result.error.message) && /schema cache|does not exist|column/i.test(result.error.message)) {
        // Chưa chạy migration 20261201 ⇒ lưu không có liên kết nhân sự.
        const legacy: Record<string, unknown> = { ...payload }
        delete legacy.staff_id
        result = configEditId
          ? await supabase.from("dispatch_drivers").update(legacy).eq("id", configEditId).eq("factory_id", factoryId)
          : await supabase.from("dispatch_drivers").insert(legacy)
      }
      if (result.error) {
        setConfigError(/uniq_dispatch_drivers_staff/.test(result.error.message) ? "Hồ sơ nhân sự này đã gắn với tài xế khác." : result.error.message)
        return
      }
      setConfigModal(null)
      void loadMaintenanceData(factoryId)
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : "Lỗi không xác định")
    } finally {
      setConfigSaving(false)
    }
  }

  const handleVehicleDriverAdd = async () => {
    if (!factoryId) return
    if (!vehicleDriverAddForm.name.trim()) { setVehicleDriverAddError("Tên tài xế không được để trống"); return }
    setVehicleDriverAddSaving(true)
    setVehicleDriverAddError("")
    try {
      const payload = {
        factory_id: factoryId,
        code: vehicleDriverAddForm.code.trim().toUpperCase() || null,
        name: vehicleDriverAddForm.name.trim(),
        phone: vehicleDriverAddForm.phone.trim() || null,
        license_number: vehicleDriverAddForm.license_number.trim() || null,
        license_class: vehicleDriverAddForm.license_class.trim() || null,
        license_expiry: vehicleDriverAddForm.license_expiry || null,
        id_number: vehicleDriverAddForm.id_number.trim() || null,
        notes: vehicleDriverAddForm.notes.trim() || null,
        is_active: vehicleDriverAddForm.is_active,
      }
      const { data, error } = await supabase.from("dispatch_drivers").insert(payload).select("id").single()
      if (error) { setVehicleDriverAddError(error.message); return }
      await loadMaintenanceData(factoryId)
      if (data?.id) setDispatchVehicleForm((p) => ({ ...p, primary_driver_id: data.id }))
      setVehicleDriverAddOpen(false)
    } catch (err) {
      setVehicleDriverAddError(err instanceof Error ? err.message : "Lỗi không xác định")
    } finally {
      setVehicleDriverAddSaving(false)
    }
  }

  const saveDispatchVehicle = async () => {
    if (!factoryId) return
    if (!dispatchVehicleForm.code.trim()) { setConfigError("Mã xe không được để trống"); return }
    if (!dispatchVehicleForm.name.trim()) { setConfigError("Tên xe không được để trống"); return }
    // Xe thu mua thuê ngoài: mã theo KHÁCH HÀNG "TM<nn>_<TÊN>" (không theo biển số / tài xế) — chỉ kiểm khi tạo mới.
    if (!configEditId && isThueNgoaiType(dispatchVehicleForm.vehicle_type) && !isValidTmCode(dispatchVehicleForm.code.trim().toUpperCase())) {
      setConfigError("Xe thu mua thuê ngoài: mã phải theo mẫu TM<số 2 chữ số>_<TÊN KHÁCH HÀNG>, vd TM09_RITHY (bấm \"Gợi ý mã\")")
      return
    }
    if (!dispatchVehicleForm.primary_driver_id) { setConfigError("Vui lòng chọn tài xế chính"); return }
    if (!dispatchVehicleForm.effective_from) { setConfigError("Ngày hiệu lực không được để trống"); return }
    // Đổi tài xế chính: ngày hiệu lực mới phải SAU ngày bắt đầu của tài xế hiện tại (dòng cũ được đóng
    // vào ngày hôm trước — trước đây không kiểm nên có thể sinh dòng "đến ngày" nhỏ hơn "từ ngày").
    if (configEditId) {
      const cur = dispatchVehicleAssignments.find((row) => row.vehicle_id === configEditId && row.is_current) || null
      if (cur && cur.driver_id !== dispatchVehicleForm.primary_driver_id && dispatchVehicleForm.effective_from <= cur.effective_from) {
        setConfigError(`Ngày hiệu lực của tài xế mới phải sau ${formatIsoDateVN(cur.effective_from)} (ngày bắt đầu của tài xế chính hiện tại)`)
        return
      }
    }
    setConfigSaving(true)
    setConfigError("")
    try {
      const vehiclePayload = {
        factory_id: factoryId,
        code: dispatchVehicleForm.code.trim().toUpperCase(),
        name: dispatchVehicleForm.name.trim(),
        vehicle_type: dispatchVehicleForm.vehicle_type.trim() || null,
        plate_number: dispatchVehicleForm.plate_number.trim() || null,
        sort_order: Number(dispatchVehicleForm.sort_order) || 0,
        is_active: dispatchVehicleForm.is_active,
      }
      const vehicleResult = configEditId
        ? await supabase.from("dispatch_vehicles").update(vehiclePayload).eq("id", configEditId).eq("factory_id", factoryId).select("id").single()
        : await supabase.from("dispatch_vehicles").insert(vehiclePayload).select("id").single()
      if (vehicleResult.error || !vehicleResult.data?.id) {
        setConfigError(vehicleResult.error?.message || "Không lưu được xe")
        return
      }

      const vehicleId = vehicleResult.data.id as string
      const currentAssignment = dispatchVehicleAssignments.find((row) => row.vehicle_id === vehicleId && row.is_current) || null
      const driverChanged = currentAssignment?.driver_id !== dispatchVehicleForm.primary_driver_id

      if (driverChanged && currentAssignment) {
        const closeResult = await supabase
          .from("dispatch_vehicle_driver_assignments")
          .update({
            effective_to: addDays(dispatchVehicleForm.effective_from, -1),
            is_current: false,
          })
          .eq("id", currentAssignment.id)
          .eq("factory_id", factoryId)
        if (closeResult.error) {
          setConfigError(closeResult.error.message)
          return
        }
      }

      if (driverChanged || !currentAssignment) {
        const assignmentResult = await supabase.from("dispatch_vehicle_driver_assignments").insert({
          factory_id: factoryId,
          vehicle_id: vehicleId,
          driver_id: dispatchVehicleForm.primary_driver_id,
          effective_from: dispatchVehicleForm.effective_from,
          effective_to: null,
          is_current: true,
          note: dispatchVehicleForm.note.trim() || null,
        })
        if (assignmentResult.error) {
          setConfigError(assignmentResult.error.message)
          return
        }
      }

      // Tài xế phụ: đóng người bị bỏ (giữ lịch sử), thêm người mới từ hôm nay (giờ nhà máy).
      if (secondaryDriversAvailable) {
        const today = getFactoryTodayISO()
        const wanted = new Set(dispatchVehicleForm.secondary_driver_ids.filter((id) => id && id !== dispatchVehicleForm.primary_driver_id))
        const currentSec = dispatchSecondaryDrivers.filter((r) => r.vehicle_id === vehicleId && r.is_current)
        const toClose = currentSec.filter((r) => !wanted.has(r.driver_id))
        const currentIds = new Set(currentSec.map((r) => r.driver_id))
        const toAdd = [...wanted].filter((id) => !currentIds.has(id))
        for (const r of toClose) {
          const closeRes = await supabase
            .from("dispatch_vehicle_secondary_drivers")
            .update({ is_current: false, effective_to: r.effective_from > today ? r.effective_from : today })
            .eq("id", r.id)
            .eq("factory_id", factoryId)
          if (closeRes.error) { setConfigError(closeRes.error.message); return }
        }
        if (toAdd.length > 0) {
          const addRes = await supabase.from("dispatch_vehicle_secondary_drivers").insert(
            toAdd.map((driverId) => ({ factory_id: factoryId, vehicle_id: vehicleId, driver_id: driverId, effective_from: today, is_current: true })),
          )
          if (addRes.error) { setConfigError(addRes.error.message); return }
        }
      }

      setConfigModal(null)
      void loadMaintenanceData(factoryId)
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : "Lỗi không xác định")
    } finally {
      setConfigSaving(false)
    }
  }

  const saveForestPlot = async () => {
    if (!factoryId) return
    if (!forestPlotForm.ten.trim()) { setConfigError("Mã ngắn (Ten) không được để trống"); return }
    // GĐ5 EUDR: chốt chặn cuối cùng trước khi ghi DB — dùng lại forestPlotGeometryCheck
    // (useMemo) đã tính sẵn theo đúng geometry đang hiển thị trên bản đồ, không tính lại.
    if (forestPlotGeometryCheck && forestPlotGeometryCheck.report.status === "rejected") {
      setConfigError("Không thể lưu: " + forestPlotGeometryCheck.report.problems.join(" "))
      return
    }
    setConfigSaving(true)
    setConfigError("")
    try {
      const cleanedGeometry = forestPlotGeometry == null ? null : (forestPlotGeometryCheck?.geometry ?? null)
      const geometryHash = cleanedGeometry ? await computeGeometryHash(cleanedGeometry) : null
      const payload = {
        factory_id: factoryId,
        ten: forestPlotForm.ten.trim().toUpperCase(),
        ma_lo_full: forestPlotForm.ma_lo_full.trim() || null,
        nong_truong: forestPlotForm.nong_truong.trim() || null,
        doi: forestPlotForm.doi ? (parseInt(forestPlotForm.doi) || null) : null,
        giong: forestPlotForm.giong.trim() || null,
        dien_tich_ha: forestPlotForm.dien_tich_ha ? (parseFloat(forestPlotForm.dien_tich_ha) || null) : null,
        nam_trong: forestPlotForm.nam_trong ? (parseInt(forestPlotForm.nam_trong) || null) : null,
        nam_cao_up: forestPlotForm.nam_cao_up ? (parseInt(forestPlotForm.nam_cao_up) || null) : null,
        geometry: cleanedGeometry,
        // GĐ5 EUDR: dấu vết trước/sau làm sạch (xem migration 20260919_forest_plots_geometry_audit_trail.sql)
        geometry_raw: forestPlotGeometry ?? null,
        geometry_hash: geometryHash,
        geometry_cleaned_at: cleanedGeometry ? new Date().toISOString() : null,
        is_active: forestPlotForm.is_active,
      }
      const { error } = configEditId
        ? await supabase.from("forest_plots").update(payload).eq("id", configEditId)
        : await supabase.from("forest_plots").insert(payload)
      if (error) { setConfigError(error.message); return }
      setConfigModal(null)
      void loadConfigData(factoryId)
    } finally {
      setConfigSaving(false)
    }
  }

  const handleImportForestPlotGeoJSON = async (file: File) => {
    if (!factoryId) return
    setForestPlotGeoImporting(true)
    setConfigError("")
    try {
      const geojson = JSON.parse(await file.text())
      const features: Array<{ properties?: Record<string, unknown> | null; geometry?: unknown }> = geojson?.features ?? []
      if (!features.length) { setConfigError("File GeoJSON không có features"); return }

      // GĐ5 EUDR: nhóm feature theo Ten TRƯỚC khi gộp — 1 lô có thể bị đường/suối cắt thành
      // nhiều mảnh, mỗi mảnh là 1 feature riêng dùng chung Ten (xem mergeGeometryPieces trong
      // eudr-write-gate.ts). Quy tắc cũ "dedupe theo Ten, giữ dòng đầu tiên" từng vứt bỏ toàn
      // bộ mảnh còn lại — đây chính là nguồn gốc mất 101,62 ha đã khôi phục ở GĐ2.
      const groups = new Map<string, Array<{ properties?: Record<string, unknown> | null; geometry?: unknown }>>()
      for (const f of features) {
        const ten = String(f?.properties?.Ten || "").trim()
        if (!ten) continue
        const list = groups.get(ten)
        if (list) list.push(f)
        else groups.set(ten, [f])
      }
      if (groups.size === 0) { setConfigError("File GeoJSON không có feature nào có thuộc tính Ten hợp lệ"); return }

      const rows: Record<string, unknown>[] = []
      const rejected: string[] = []
      const warnings: string[] = []
      for (const [ten, group] of groups) {
        const p = group[0]?.properties || {}
        const dienTichHa = p.Dtich2026_ha != null ? (parseFloat(String(p.Dtich2026_ha)) || null) : null
        const { geometry, report } = mergeGeometryPieces(
          group.map((f) => f.geometry),
          { plotCode: ten, declaredAreaHa: dienTichHa },
        )
        if (report.status === "rejected" || !geometry) {
          rejected.push(`${ten}: ${report.problems.join(" ") || "Không tạo được hình học hợp lệ."}`)
          continue
        }
        if (report.status === "repaired" && report.applied.length > 0) {
          warnings.push(`${ten}: ${report.applied.join(" ")}`)
        }
        const geometryHash = await computeGeometryHash(geometry)
        rows.push({
          factory_id: factoryId,
          ten,
          ma_lo_full: p.Ma_lo_2026 ? String(p.Ma_lo_2026).trim() : null,
          nong_truong: p.Nong_truong ? String(p.Nong_truong).trim() : null,
          doi: p.Doi_2026 != null ? (parseInt(String(p.Doi_2026)) || null) : null,
          giong: p.Giong ? String(p.Giong).trim() : null,
          dien_tich_ha: dienTichHa,
          nam_trong: p.Nam_trong != null ? (parseInt(String(p.Nam_trong)) || null) : null,
          nam_cao_up: p.Nam_cao_up != null ? (parseInt(String(p.Nam_cao_up)) || null) : null,
          geometry,
          // GĐ5 EUDR: dấu vết trước làm sạch — 1 mảnh giữ nguyên geometry thô của feature đó;
          // nhiều mảnh gộp vào GeometryCollection (đúng chuẩn GeoJSON) để giữ đủ N mảnh gốc.
          geometry_raw:
            group.length === 1
              ? (group[0].geometry ?? null)
              : { type: "GeometryCollection", geometries: group.map((f) => f.geometry).filter((g) => g != null) },
          geometry_hash: geometryHash,
          geometry_cleaned_at: new Date().toISOString(),
          is_active: true,
        })
      }

      let errBatches = 0
      for (let i = 0; i < rows.length; i += 50) {
        const { error } = await supabase
          .from("forest_plots")
          .upsert(rows.slice(i, i + 50), { onConflict: "factory_id,ten" })
        if (error) errBatches++
      }
      void loadConfigData(factoryId)
      setImportResult({
        success: rows.length - errBatches * 50,
        errors: [
          ...(errBatches > 0 ? [`${errBatches} batch lỗi khi upsert vào cơ sở dữ liệu`] : []),
          ...rejected,
        ],
        warnings,
      })
    } catch (e: unknown) {
      setConfigError("Không đọc được file: " + (e instanceof Error ? e.message : String(e)))
    } finally {
      setForestPlotGeoImporting(false)
      if (forestPlotGeoImportRef.current) forestPlotGeoImportRef.current.value = ""
    }
  }

  const deleteConfigItem = async () => {
    if (!configDelConfirm || !factoryId) return
    setConfigSaving(true)
    try {
      const table =
        configDelConfirm.type === "warehouse"
          ? "inventory_warehouses"
          : configDelConfirm.type === "category"
            ? "inventory_item_categories"
            : configDelConfirm.type === "item"
              ? "inventory_items"
              : configDelConfirm.type === "delivery-point"
                ? "dispatch_delivery_points"
                : configDelConfirm.type === "driver"
                  ? "dispatch_drivers"
                  : configDelConfirm.type === "forest-plot"
                    ? "forest_plots"
                    : "dispatch_vehicles"
      await supabase.from(table).delete().eq("id", configDelConfirm.id).eq("factory_id", factoryId)
      setConfigDelConfirm(null)
      if (configDelConfirm.type === "driver" || configDelConfirm.type === "vehicle") {
        void loadMaintenanceData(factoryId)
      } else {
        void loadConfigData(factoryId)
      }
    } finally {
      setConfigSaving(false)
    }
  }

  const handleImportFile = async (file: File) => {
    if (!factoryId) return
    setImporting(true)
    setImportResult(null)
    const errors: string[] = []
    let success = 0
    try {
      const text = await file.text()
      const lines = text
        .replace(/^﻿/, "")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#"))
      if (lines.length < 2) {
        setImportResult({ success: 0, errors: ["File không có dữ liệu (cần ít nhất 1 dòng header + 1 dòng dữ liệu)"] })
        return
      }
      const dataLines = lines.slice(1)
      for (let i = 0; i < dataLines.length; i++) {
        const row = parseCSVLine(dataLines[i])
        const rowNum = i + 2
        if (configTab === "warehouses") {
          const [code, name, keeper_name, warehouse_type, is_active_str] = row
          if (!code || !name) { errors.push(`Dòng ${rowNum}: mã kho và tên kho là bắt buộc`); continue }
          const { error } = await supabase.from("inventory_warehouses").upsert(
            { factory_id: factoryId, code: code.toUpperCase(), name, keeper_name: keeper_name || null, warehouse_type: warehouse_type || null, is_active: is_active_str?.toLowerCase() !== "false" },
            { onConflict: "factory_id,code" },
          )
          if (error) { errors.push(`Dòng ${rowNum} (${code}): ${error.message}`); continue }
          success++
        } else if (configTab === "categories") {
          const [code, name, sort_order_str, is_active_str] = row
          if (!code || !name) { errors.push(`Dòng ${rowNum}: mã nhóm và tên nhóm là bắt buộc`); continue }
          const { error } = await supabase.from("inventory_item_categories").upsert(
            { factory_id: factoryId, code: code.toUpperCase(), name, sort_order: Number(sort_order_str) || 0, is_active: is_active_str?.toLowerCase() !== "false" },
            { onConflict: "factory_id,code" },
          )
          if (error) { errors.push(`Dòng ${rowNum} (${code}): ${error.message}`); continue }
          success++
        } else if (configTab === "items") {
          const [cat_code, code, name, unit, specification, wh_codes_str, manages_lot_str, manages_expiry_str, min_stock_str, max_stock_str, don_gia_str, loai_tien_str] = row
          if (!cat_code || !code || !name || !unit || !wh_codes_str) { errors.push(`Dòng ${rowNum}: thiếu trường bắt buộc (mã nhóm, mã vật tư, tên, đơn vị, mã kho)`); continue }
          if (!(Number(don_gia_str) > 0)) { errors.push(`Dòng ${rowNum} (${code}): thiếu Đơn giá hợp lệ (bắt buộc, > 0)`); continue }
          const cat = invCategories.find((c) => c.code === cat_code.trim().toUpperCase())
          if (!cat) { errors.push(`Dòng ${rowNum} (${code}): không tìm thấy nhóm "${cat_code}" — hãy nhập Nhóm vật tư trước`); continue }
          const whCodes = wh_codes_str.split(";").map((w) => w.trim().toUpperCase())
          const whs = whCodes.map((wc) => invWarehouses.find((w) => w.code === wc)).filter(Boolean) as InvWarehouseRow[]
          if (whs.length === 0) { errors.push(`Dòng ${rowNum} (${code}): không tìm thấy kho "${wh_codes_str}" — hãy nhập Kho trước`); continue }
          const loaiTien = CURRENCIES.includes((loai_tien_str || "").trim().toUpperCase() as (typeof CURRENCIES)[number])
            ? loai_tien_str.trim().toUpperCase()
            : "USD"
          const { data: itemData, error: itemErr } = await supabase
            .from("inventory_items")
            .upsert(
              { factory_id: factoryId, category_id: cat.id, code: code.toUpperCase(), name, unit, specification: specification || null, default_warehouse_ids: whs.map((w) => w.id), manages_lot: manages_lot_str?.toLowerCase() === "true", manages_expiry: manages_expiry_str?.toLowerCase() === "true", min_stock: Number(min_stock_str) || 0, max_stock: Number(max_stock_str) || 0, is_active: true, don_gia: Number(don_gia_str), loai_tien: loaiTien },
              { onConflict: "factory_id,code" },
            )
            .select("id")
            .single()
          if (itemErr || !itemData?.id) { errors.push(`Dòng ${rowNum} (${code}): ${itemErr?.message || "lỗi lưu vật tư"}`); continue }
          // File Excel không có cột Vị trí kho ⇒ giữ nguyên vị trí đã lưu của từng kho (trước đây bị xoá trắng).
          const { data: oldRules, error: oldRulesErr } = await supabase.from("inventory_item_warehouse_rules").select("warehouse_id, location_code").eq("item_id", itemData.id).eq("factory_id", factoryId)
          if (oldRulesErr) { errors.push(`Dòng ${rowNum} (${code}): không đọc được vị trí kho cũ — ${oldRulesErr.message}`); continue }
          const oldLocation = new Map(((oldRules || []) as { warehouse_id: string; location_code: string | null }[]).map((r) => [r.warehouse_id, r.location_code]))
          await supabase.from("inventory_item_warehouse_rules").delete().eq("item_id", itemData.id).eq("factory_id", factoryId)
          const rulesPayload = whs.map((w, idx) => ({ factory_id: factoryId, item_id: itemData.id, warehouse_id: w.id, min_stock: Number(min_stock_str) || 0, max_stock: Number(max_stock_str) || 0, reorder_point: Number(min_stock_str) || 0, safety_stock: Number(min_stock_str) || 0, is_primary: idx === 0, location_code: oldLocation.get(w.id) || null }))
          const { error: rErr } = await supabase.from("inventory_item_warehouse_rules").insert(rulesPayload)
          if (rErr) { errors.push(`Dòng ${rowNum} (${code}): lỗi kho — ${rErr.message}`); continue }
          success++
        }
      }
      setImportResult({ success, errors })
      if (success > 0) void loadConfigData(factoryId)
    } catch (err) {
      setImportResult({ success: 0, errors: [err instanceof Error ? err.message : "Lỗi không xác định"] })
    } finally {
      setImporting(false)
    }
  }

  const bootstrap = useCallback(async () => {
    const fid = await getActiveFactoryId()
    if (!fid) {
      setLoading(false)
      return
    }

    const { user: sessionUser } = await hydrateActiveSession()
    if (!sessionUser) {
      setLoading(false)
      return
    }

    setFactoryId(fid)
    setUser(sessionUser)
    // Lãnh đạo phòng ban (Trưởng/Phó phòng, Giám đốc/Phó GĐ...) được RLS cho phép tự quản lý
    // Vị trí 5S/Khu vực/Việc định kỳ đúng phòng ban mình (migration
    // 20260807_kpi_department_scoping.sql) — phải tính TRƯỚC guard tổng bên dưới để không bị
    // chặn vào Cài đặt chỉ vì thiếu mọi quyền Cài đặt khác.
    const leaderDeptId = await resolveMyLeaderDepartmentId(sessionUser.id, fid)
    setKpiLeaderDepartmentId(leaderDeptId)
    // GĐ2 chuẩn hoá quyền ISO (2026-10-02): bỏ guard "phải có ít nhất 1 quyền Cài đặt". Tab
    // "ISO & Văn bản" (Chữ ký cá nhân + PIN) nay mở cho MỌI người dùng đã đăng nhập, nên ai vào
    // trang này cũng luôn có ít nhất 1 tab hợp lệ. Các tab còn lại vẫn tự ẩn theo quyền riêng.

    await Promise.all([
      loadSuffixes(fid),
      loadDepartments(),
      loadProfiles(fid),
      loadPermissions(),
      supabase
        .from("factories")
        .select("*")
        .order("name")
        .then(({ data }) => {
          const rows = data || []
          setFactories(rows.map((item) => ({ id: item.id, name: item.name })))
          const ownFactory = rows.find((item) => item.id === fid)
          if (ownFactory) {
            setFactoryInfo({
              full_name_en: ownFactory.full_name_en || "",
              address_en: ownFactory.address_en || "",
              contact_person: ownFactory.contact_person || "",
              contact_email: ownFactory.contact_email || "",
              website: ownFactory.website || "",
              country_en: ownFactory.country_en || "",
              ty_gia_usd_vnd: ownFactory.ty_gia_usd_vnd != null ? String(ownFactory.ty_gia_usd_vnd) : "",
              ty_gia_usd_khr: ownFactory.ty_gia_usd_khr != null ? String(ownFactory.ty_gia_usd_khr) : "",
              ten_khmer: typeof ownFactory.ten_khmer === "string" ? ownFactory.ten_khmer : "",
            })
            setFactoryHasKhmerCol(Object.prototype.hasOwnProperty.call(ownFactory, "ten_khmer"))
          }
        }),
    ])

    setLoading(false)
  }, [loadDepartments, loadPermissions, loadProfiles, loadSuffixes])

  useEffect(() => {
    bootstrap()
  }, [bootstrap])

  // Deep-link từ nút "Tạo Polygon mới" ở Dashboard: ?tab=cau_hinh_nha_may&sub=lo_vuon&action=add
  const deepLinkHandledRef = useRef(false)
  useEffect(() => {
    if (deepLinkHandledRef.current) return
    if (!factoryId || !user) return
    const qTab = searchParams.get("tab")
    const qSub = searchParams.get("sub")
    const qAction = searchParams.get("action")
    if (!qTab && !qSub && !qAction) return
    deepLinkHandledRef.current = true
    if (qTab === "cau_hinh_nha_may") setTab("factory-config")
    if (qTab === "kpi_5s") setTab("kpi-5s")
    if (qTab === "cham_cong") setTab("attendance")
    if (qSub === "lo_vuon") setConfigTab("forest-plots")
    if (qSub === "thong_bao") setConfigTab("notifications")
    if (qSub === "lo_vuon" && qAction === "add" && (isAdmin || hasPermission(user, "settings.manage_config"))) {
      setConfigError("")
      setConfigEditId(null)
      setForestPlotForm(emptyForestPlotForm())
      setForestPlotGeometry(null)
      setConfigModal("forest-plot")
    }
  }, [searchParams, factoryId, user, isAdmin])

  useEffect(() => {
    if (tab === "factory-config" && factoryId && !configLoaded && !configLoading) {
      void loadConfigData(factoryId)
    }
  }, [tab, factoryId, configLoaded, configLoading, loadConfigData])

  useEffect(() => {
    if (!factoryId) return

    setMaintLoaded(false)
    setMaintAssets([])
    setMaintStaff([])
    setPersonnelGroups([])
    setPersonnelGroupsAvailable(false)
    setPersonnelGroupsIssue("")
    setMaintExtMats([])
    setDispatchDrivers([])
    setDispatchVehicles([])
    setDispatchVehicleAssignments([])
    setMaintError("")
  }, [factoryId])

  useEffect(() => {
    const shouldLoadMaintenanceData =
      tab === "maintenance" || (tab === "system" && systemTab === "personnel")

    if (shouldLoadMaintenanceData && factoryId && !maintLoaded && !maintLoading) {
      void loadMaintenanceData(factoryId)
    }
  }, [tab, systemTab, factoryId, maintLoaded, maintLoading, loadMaintenanceData])

  useEffect(() => {
    if (tab === "master-data" && masterDataTab === "customers" && factoryId && !customerLoaded && !customerLoading) {
      void loadCustomers(factoryId)
    }
  }, [tab, masterDataTab, factoryId, customerLoaded, customerLoading, loadCustomers])

  useEffect(() => {
    if (tab === "master-data" && masterDataTab === "required-notes" && factoryId && !requiredNotesLoaded && !requiredNotesLoading) {
      void loadMasterRequiredNotes(factoryId)
    }
  }, [tab, masterDataTab, factoryId, requiredNotesLoaded, requiredNotesLoading, loadMasterRequiredNotes])

  useEffect(() => {
    if (tab === "master-data" && masterDataTab === "van-ban-types" && factoryId && !vbtLoaded && !vbtLoading) {
      void loadVanBanTypes(factoryId)
    }
  }, [tab, masterDataTab, factoryId, vbtLoaded, vbtLoading, loadVanBanTypes])

  useEffect(() => {
    if (tab === "iso-vanban" && user && factoryId) {
      const loadSignInfo = async () => {
        // Vá bảo mật 2026-09-21: bucket `iso-documents` không còn public — không thể tự
        // getPublicUrl() rồi fetch HEAD thẳng URL đó (sẽ 403). Mint Signed URL qua route dùng
        // chung (trả 404 nếu chưa có ảnh, coi như "chưa có" — không cần HEAD check riêng nữa).
        const result = await fetchSecureUrl(`/api/account/signature-url?userId=${encodeURIComponent(user.id)}`)
        if (result.ok) setSignatureUrl(result.url)

        // Kiểm tra đã thiết lập PIN chưa
        const { data: pinRow } = await supabase
          .from("sign_pins")
          .select("user_id")
          .eq("user_id", user.id)
          .single()
        setHasPinSet(!!pinRow)
      }
      void loadSignInfo()
    }
  }, [tab, user, factoryId])

  // Tab mặc định là "system" — người dùng không có quyền Hệ thống (vd user thường chỉ vào để đặt
  // chữ ký/PIN) phải tự chuyển sang tab hợp lệ đầu tiên, nếu không sẽ thấy nội dung tab bị ẩn.
  useEffect(() => {
    if (!user) return
    const visibility: Record<SettingsTab, boolean> = {
      system: canViewUsers || canEditPermissions,
      "factory-config": canManageSettings,
      "master-data": canViewMasterData,
      maintenance: canViewMaintenanceConfig,
      "iso-vanban": canViewIsoSignature,
      "kpi-5s": canManageKpi5s,
      attendance: canManageAttendanceConfig,
    }
    if (visibility[tab]) return
    const firstVisible = (Object.keys(visibility) as SettingsTab[]).find((key) => visibility[key])
    if (firstVisible) setTab(firstVisible)
  }, [user, tab, canViewUsers, canEditPermissions, canManageSettings, canViewMasterData, canViewMaintenanceConfig, canViewIsoSignature, canManageKpi5s, canManageAttendanceConfig])

  const selectedVehicleAssignmentHistory = useMemo(() => {
    if (!assignmentHistoryVehicleId) return []
    const driverNameMap = new Map(dispatchDrivers.map((row) => [row.id, row.name]))
    return dispatchVehicleAssignments
      .filter((row) => row.vehicle_id === assignmentHistoryVehicleId)
      .map((row) => ({
        ...row,
        driver_name: driverNameMap.get(row.driver_id) || row.driver_id,
      }))
      .sort((a, b) => b.effective_from.localeCompare(a.effective_from))
  }, [assignmentHistoryVehicleId, dispatchDrivers, dispatchVehicleAssignments])

  const driverAssignedVehiclesMap = useMemo(() => {
    const map = new Map<string, string[]>()
    for (const vehicle of dispatchVehicles) {
      if (!vehicle.current_driver_id) continue
      const items = map.get(vehicle.current_driver_id) || []
      items.push(vehicle.code)
      map.set(vehicle.current_driver_id, items)
    }
    return map
  }, [dispatchVehicles])

  const groupedPermissions = useMemo(() => {
    return permissionOptions.reduce<Record<string, PermissionOption[]>>((acc, item) => {
      acc[item.module_name] = acc[item.module_name] || []
      acc[item.module_name].push(item)
      return acc
    }, {})
  }, [permissionOptions])

  const activeProfilesForLink = useMemo(
    () => profiles.filter((profile) => profile.status === "active"),
    [profiles],
  )

  const maintStaffByProfileId = useMemo(() => {
    const map = new Map<string, MaintenanceStaffRow>()
    for (const staff of maintStaff) {
      if (staff.profile_id && !map.has(staff.profile_id)) {
        map.set(staff.profile_id, staff)
      }
    }
    return map
  }, [maintStaff])

  const personnelAccountAudit = useMemo<PersonnelAccountAuditRow[]>(() => {
    return profiles.map((profile) => ({
      profile,
      linkedStaff: maintStaffByProfileId.get(profile.id) || null,
    }))
  }, [profiles, maintStaffByProfileId])

  const profilesWithoutPersonnel = useMemo(
    () => personnelAccountAudit.filter((item) => !item.linkedStaff),
    [personnelAccountAudit],
  )

  const accountsNoStaffActive = useMemo(() => profilesWithoutPersonnel.filter((x) => x.profile.status !== "disabled"), [profilesWithoutPersonnel])
  const accountsNoStaffDisabled = useMemo(() => profilesWithoutPersonnel.filter((x) => x.profile.status === "disabled"), [profilesWithoutPersonnel])

  const staffWithoutProfile = useMemo(
    () => maintStaff.filter((staff) => !staff.profile_id),
    [maintStaff],
  )

  const linkedProfileCount = useMemo(
    () => personnelAccountAudit.filter((item) => item.linkedStaff).length,
    [personnelAccountAudit],
  )

  const availableStaffForAccountLink = useMemo(() => {
    return maintStaff
      .filter((staff) => !staff.profile_id)
      .sort((a, b) => a.ten.localeCompare(b.ten, "vi"))
  }, [maintStaff])

  const availableProfilesForStaffForm = useMemo(() => {
    const currentProfileId = maintEditId
      ? maintStaff.find((staff) => staff.id === maintEditId)?.profile_id || null
      : staffForm.profile_id || null

    return profiles.filter((profile) => {
      if (profile.id === currentProfileId) return true
      if (profile.status !== "active") return false
      return !maintStaffByProfileId.has(profile.id)
    })
  }, [maintEditId, maintStaff, maintStaffByProfileId, profiles, staffForm.profile_id])

  const filteredMaintStaff = useMemo(() => {
    if (staffViewFilter === "maintenance") {
      return maintStaff.filter((staff) => isMaintenanceStaffMember(staff))
    }
    if (staffViewFilter === "unlinked") {
      return maintStaff.filter((staff) => !staff.profile_id)
    }
    if (staffViewFilter === "worker") {
      return maintStaff.filter((staff) => staff.loai_nhan_su === "cong_nhan")
    }
    if (staffViewFilter === "pending_confirm") {
      return maintStaff.filter((staff) => !!staff.cho_xac_nhan)
    }
    if (staffViewFilter === "no_nationality") {
      return maintStaff.filter((staff) => staff.active && !staff.quoc_tich)
    }
    return maintStaff
  }, [maintStaff, staffViewFilter])

  // ── Ô tìm nhanh các danh sách (lọc client, bỏ dấu — list-search.tsx) ──────────────
  const [listSearch, setListSearch] = useState<Partial<Record<ListSearchKey, string>>>({})
  const searchOf = (key: ListSearchKey) => listSearch[key] || ""
  const setSearchOf = (key: ListSearchKey) => (value: string) => setListSearch((prev) => ({ ...prev, [key]: value }))
  // Đổi tab/sub-tab ⇒ xoá từ khoá; riêng "staff" giữ (Hệ thống → Nhân sự và Bảo trì → Nhân sự dùng chung).
  useEffect(() => {
    setListSearch((prev) => (prev.staff ? { staff: prev.staff } : {}))
  }, [tab, systemTab, configTab, masterDataTab, maintTab])

  const searchedMaintStaff = useMemo(() => {
    const q = listSearch.staff || ""
    return filteredMaintStaff.filter((s) => matchesSearchQuery(q, [
      s.ten, s.phong_ban, s.chuc_vu, s.chuc_vu_chinh_quyen, s.chuc_vu_kim_nhiem, s.group_names.join(" "),
      s.profile_id ? profiles.find((p) => p.id === s.profile_id)?.username : null,
    ]))
  }, [filteredMaintStaff, listSearch.staff, profiles])
  const searchedInvCategories = useMemo(
    () => invCategories.filter((r) => matchesSearchQuery(listSearch.categories || "", [r.code, r.name])),
    [invCategories, listSearch.categories],
  )
  const searchedInvItems = useMemo(
    () => invItems.filter((r) => matchesSearchQuery(listSearch.items || "", [r.code, r.name, r.specification, r.categoryName, r.unit, r.warehouseCodes.join(" ")])),
    [invItems, listSearch.items],
  )
  const searchedDeliveryPoints = useMemo(
    () => deliveryPoints.filter((r) => matchesSearchQuery(listSearch["delivery-points"] || "", [r.ma_lo, `doi ${r.doi}`, r.doi_nho])),
    [deliveryPoints, listSearch],
  )
  const searchedForestPlots = useMemo(
    () => forestPlots.filter((r) => matchesSearchQuery(listSearch["forest-plots"] || "", [r.ten, r.ma_lo_full, r.nong_truong, r.doi != null ? `doi ${r.doi}` : null])),
    [forestPlots, listSearch],
  )
  const assetBoPhanOptions = useMemo(
    () => [...new Set(maintAssets.map((a) => a.bo_phan).filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi")),
    [maintAssets],
  )
  const searchedMaintAssets = useMemo(
    () => maintAssets.filter((r) =>
      (!assetBoPhanFilter || r.bo_phan === assetBoPhanFilter)
      && matchesSearchQuery(listSearch.assets || "", [r.ma_tb, r.ten_tb, r.bo_phan, r.nam_sd, r.bien_so])),
    [maintAssets, listSearch.assets, assetBoPhanFilter],
  )
  const allShownAssetsSelected = searchedMaintAssets.length > 0 && searchedMaintAssets.every((a) => selectedAssetIds.has(a.id))
  const toggleAssetSelected = (id: string) => setSelectedAssetIds((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const toggleAllShownAssets = () => setSelectedAssetIds((prev) => {
    const next = new Set(prev)
    if (allShownAssetsSelected) searchedMaintAssets.forEach((a) => next.delete(a.id))
    else searchedMaintAssets.forEach((a) => next.add(a.id))
    return next
  })
  const printAssetLabels = async () => {
    if (selectedAssetIds.size === 0 || assetLabelPrinting) return
    setAssetLabelPrinting(true)
    setAssetLabelError(null)
    try {
      // Giữ thứ tự theo bảng (bộ phận / mã) để tem in ra dễ dán.
      const ordered = maintAssets.filter((a) => selectedAssetIds.has(a.id)).map((a) => a.id)
      const res = await authFetch("/api/equipment/qr-token/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assetIds: ordered }),
      })
      const json = (await res.json().catch(() => ({}))) as { labels?: { ma_tb: string; ten_tb: string; token: string }[]; error?: string }
      if (!res.ok || !json.labels) throw new Error(json.error || "Không lấy được QR thiết bị")
      if (json.labels.length === 0) throw new Error("Không có thiết bị hợp lệ để in")
      const { downloadEquipmentQrLabelsPdf } = await import("@/lib/equipment-qr-pdf")
      await downloadEquipmentQrLabelsPdf(json.labels)
      if (json.labels.length < ordered.length) {
        setAssetLabelError(`Đã in ${json.labels.length}/${ordered.length} tem — một số thiết bị không còn tồn tại.`)
      }
    } catch (err) {
      setAssetLabelError(getErrorMessage(err, "Không in được tem QR"))
    } finally {
      setAssetLabelPrinting(false)
    }
  }
  const searchedDispatchVehicles = useMemo(
    () => dispatchVehicles.filter((r) => matchesSearchQuery(listSearch.vehicles || "", [r.code, r.name, r.vehicle_type, r.plate_number, r.current_driver_name])),
    [dispatchVehicles, listSearch.vehicles],
  )
  // GĐ4a — chọn xe để in tem QR hàng loạt (cùng cách tab Thiết bị).
  const allShownVehiclesSelected = searchedDispatchVehicles.length > 0 && searchedDispatchVehicles.every((v) => selectedVehicleQrIds.has(v.id))
  const toggleVehicleQrSelected = (id: string) => setSelectedVehicleQrIds((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const toggleAllShownVehicles = () => setSelectedVehicleQrIds((prev) => {
    const next = new Set(prev)
    if (allShownVehiclesSelected) searchedDispatchVehicles.forEach((v) => next.delete(v.id))
    else searchedDispatchVehicles.forEach((v) => next.add(v.id))
    return next
  })
  const printVehicleLabels = async () => {
    if (selectedVehicleQrIds.size === 0 || vehicleLabelPrinting) return
    setVehicleLabelPrinting(true)
    setVehicleLabelError(null)
    const ordered = dispatchVehicles.filter((v) => selectedVehicleQrIds.has(v.id)).map((v) => v.id)
    const res = await printEquipmentLabels(ordered, "vehicle")
    setVehicleLabelPrinting(false)
    setVehicleLabelError(res.error || res.note || null)
  }
  const searchedDispatchDrivers = useMemo(
    () => dispatchDrivers.filter((r) => matchesSearchQuery(listSearch.drivers || "", [r.code, r.name, r.phone, r.license_class])),
    [dispatchDrivers, listSearch.drivers],
  )
  const searchedMaintExtMats = useMemo(
    () => maintExtMats.filter((r) => matchesSearchQuery(listSearch["ext-materials"] || "", [r.code, r.ten_vat_tu, r.specification, r.dvt])),
    [maintExtMats, listSearch],
  )
  const searchedCustomers = useMemo(
    () => customers.filter((r) => matchesSearchQuery(listSearch.customers || "", [r.ma_kh, r.ten_kh_en, r.email, r.dia_chi, r.quoc_gia, r.nguoi_lien_he])),
    [customers, listSearch.customers],
  )
  const searchedRequiredNotes = useMemo(
    () => requiredNotes.filter((r) => matchesSearchQuery(listSearch["required-notes"] || "", [r.content, r.mo_ta])),
    [requiredNotes, listSearch],
  )

  const openNewStaffModal = useCallback((profile?: ProfileRow) => {
    setMaintEditId(null)
    setMaintError("")
    setStaffForm({
      profile_id: profile?.id || "",
      ten: profile?.full_name || "",
      group_ids: [],
      primary_group_id: "",
      chuc_vu: "",
      gioi_tinh: "",
      chuc_vu_chinh_quyen: "",
      chuc_vu_kim_nhiem: "",
      mac_dinh_ky: false,
      email: "",
      phong_ban: profile?.department || "",
      department_id: profile?.department_id || "",
      active: true,
      attendance: emptyStaffAttendanceValue(),
    })
    setMaintModal("staff")
  }, [])

  const openEditStaffModal = useCallback((staff: MaintenanceStaffRow, nextProfileId?: string) => {
    setMaintEditId(staff.id)
    setMaintError("")
    setStaffForm({
      profile_id: nextProfileId ?? (staff.profile_id || ""),
      ten: staff.ten,
      group_ids: [...staff.group_ids],
      primary_group_id: staff.primary_group_id || "",
      chuc_vu: staff.chuc_vu || "",
      gioi_tinh: staff.gioi_tinh || "",
      chuc_vu_chinh_quyen: staff.chuc_vu_chinh_quyen || "",
      chuc_vu_kim_nhiem: staff.chuc_vu_kim_nhiem || "",
      mac_dinh_ky: !!staff.mac_dinh_ky,
      email: staff.email || "",
      phong_ban: staff.phong_ban || "",
      department_id: staff.department_id || "",
      active: staff.active,
      attendance: staffAttendanceFromRow(staff),
    })
    setMaintModal("staff")
  }, [])

  const handleQuickLinkProfileToStaff = useCallback(async () => {
    if (!factoryId || !personnelLinkModal) return
    setMaintSaving(true)
    setMaintError("")
    try {
      const profileAvailability = await ensureMaintenanceProfileAvailable(personnelLinkModal.profileId, personnelLinkModal.staffId)
      if (!profileAvailability.ok) {
        setMaintError(profileAvailability.error)
        return
      }

      const result = await supabase
        .from("maintenance_staff")
        .update({ profile_id: personnelLinkModal.profileId })
        .eq("id", personnelLinkModal.staffId)
        .eq("factory_id", factoryId)
      if (result.error) {
        setMaintError(isMaintenanceProfileLinkConstraintError(result.error.message) ? getMaintenanceProfileLinkConflictMessage() : result.error.message)
        return
      }
      setPersonnelLinkModal(null)
      await loadMaintenanceData(factoryId)
    } catch (error) {
      setMaintError(error instanceof Error ? error.message : "Lỗi không xác định")
    } finally {
      setMaintSaving(false)
    }
  }, [ensureMaintenanceProfileAvailable, factoryId, loadMaintenanceData, personnelLinkModal])

  const handleSaveFactory = async () => {
    if (!factoryId || !canManageSettings) return
    setSavingFactory(true)
    setFactoryMsg(null)
    const parseRate = (v: string) => {
      const n = Number(v)
      return v.trim() && Number.isFinite(n) && n > 0 ? n : null
    }
    const { ten_khmer, ...restInfo } = factoryInfo
    const payload: Record<string, unknown> = {
      ...restInfo,
      ty_gia_usd_vnd: parseRate(factoryInfo.ty_gia_usd_vnd),
      ty_gia_usd_khr: parseRate(factoryInfo.ty_gia_usd_khr),
    }
    if (factoryHasKhmerCol) payload.ten_khmer = ten_khmer.trim() || null
    const { error: err } = await supabase.from("factories").update(payload).eq("id", factoryId)
    setSavingFactory(false)
    setFactoryMsg(err ? { ok: false, text: err.message } : { ok: true, text: "Đã lưu thông tin công ty" })
    setTimeout(() => setFactoryMsg(null), 3000)
  }

  const openAdd = () => {
    setForm(emptyForm())
    setEditCode(null)
    setError("")
    setModal("add")
  }

  const openEdit = (s: Suffix) => {
    setForm({ code: s.code, name: s.name, nguon: s.nguon, chung_nhan: s.chung_nhan })
    setEditCode(s.code)
    setError("")
    setModal("edit")
  }

  const handleSave = async () => {
    if (!factoryId) return
    setError("")

    if (!form.code.trim()) {
      setError("Mã hậu tố không được để trống")
      return
    }
    if (!form.name.trim()) {
      setError("Tên không được để trống")
      return
    }
    if (!/^[a-z0-9]+$/.test(form.code.trim())) {
      setError("Mã hậu tố chỉ được dùng chữ thường và số")
      return
    }

    setSaving(true)
    try {
      if (modal === "add") {
        const { error: err } = await supabase.from("suffixes").insert({
          ...form,
          code: form.code.trim().toLowerCase(),
          factory_id: factoryId,
        })
        if (err) {
          setError(err.message)
          return
        }
      } else if (modal === "edit" && editCode) {
        const { error: err } = await supabase
          .from("suffixes")
          .update({ name: form.name, nguon: form.nguon, chung_nhan: form.chung_nhan })
          .eq("code", editCode)
          .eq("factory_id", factoryId)
        if (err) {
          setError(err.message)
          return
        }
      }
      setModal(null)
      await loadSuffixes(factoryId)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (code: string) => {
    if (!factoryId) return
    await supabase.from("suffixes").delete().eq("code", code).eq("factory_id", factoryId)
    setDelConfirm(null)
    await loadSuffixes(factoryId)
  }

  const loadUserPermissionCodes = async (userId: string) => {
    const { data } = await supabase
      .from("user_permissions")
      .select("permissions(code)")
      .eq("user_id", userId)
      .eq("granted", true)

    return (data || [])
      .map((row) => {
        const permission = Array.isArray(row.permissions) ? row.permissions[0] : row.permissions
        return permission?.code || ""
      })
      .filter(Boolean)
  }

  const openApproveModal = async (profile: ProfileRow) => {
    const selected = await loadUserPermissionCodes(profile.id)
    const fallback = selected.length ? selected : ROLE_DEFAULTS[profile.role] || []

    setUserError("")
    setUserEditor({
      userId: profile.id,
      username: profile.username,
      fullName: profile.full_name,
      factoryId: profile.factory_id || factoryId || "",
      department: profile.department || "",
      departmentId: profile.department_id || "",
      role: profile.role,
      permissions: fallback,
      mode: "approve",
    })
  }

  const openEditUserModal = async (profile: ProfileRow) => {
    const selected = await loadUserPermissionCodes(profile.id)

    setUserError("")
    setUserEditor({
      userId: profile.id,
      username: profile.username,
      fullName: profile.full_name,
      factoryId: profile.factory_id || factoryId || "",
      department: profile.department || "",
      departmentId: profile.department_id || "",
      role: profile.role,
      permissions: selected.length ? selected : ROLE_DEFAULTS[profile.role] || [],
      mode: "edit",
    })
  }

  const togglePermission = (code: string) => {
    if (!userEditor) return
    const exists = userEditor.permissions.includes(code)
    setUserEditor({
      ...userEditor,
      permissions: exists
        ? userEditor.permissions.filter((item) => item !== code)
        : [...userEditor.permissions, code].sort(),
    })
  }

  const handleRoleChange = (role: AppRole) => {
    if (!userEditor) return
    setUserEditor({
      ...userEditor,
      role,
      permissions: ROLE_DEFAULTS[role] || [],
    })
  }

  const saveUserApproval = async () => {
    if (!userEditor || !user) return
    if (!userEditor.factoryId) {
      setUserError("Vui lòng chọn nhà máy")
      return
    }
    if (userEditor.permissions.length === 0) {
      setUserError("Vui lòng chọn ít nhất 1 quyền")
      return
    }

    setSavingUser(true)
    setUserError("")

    try {
      const profilePatch =
        userEditor.mode === "approve"
          ? {
              factory_id: userEditor.factoryId,
              role: userEditor.role,
              department: userEditor.department?.trim() || null,
              department_id: userEditor.departmentId || null,
              status: "active",
              approved_by: user.id,
              approved_at: new Date().toISOString(),
              disabled_by: null,
              disabled_at: null,
            }
          : {
              factory_id: userEditor.factoryId,
              role: userEditor.role,
              department: userEditor.department?.trim() || null,
              department_id: userEditor.departmentId || null,
            }

      const { error: profileError } = await supabase
        .from("profiles")
        .update(profilePatch)
        .eq("id", userEditor.userId)

      if (profileError) {
        setUserError(profileError.message)
        return
      }

      const { error: deleteError } = await supabase
        .from("user_permissions")
        .delete()
        .eq("user_id", userEditor.userId)

      if (deleteError) {
        setUserError(deleteError.message)
        return
      }

      const rows = userEditor.permissions.map((code) => ({
        user_id: userEditor.userId,
        permission_code: code,
        granted: true,
        granted_by: user.id,
        granted_at: new Date().toISOString(),
      }))

      const { error: permissionError } = await supabase.from("user_permissions").insert(rows)
      if (permissionError) {
        setUserError(permissionError.message)
        return
      }

      try {
        await supabase
          .from("maintenance_staff")
          .update({
            phong_ban: userEditor.department?.trim() || null,
            department_id: userEditor.departmentId || null,
          })
          .eq("profile_id", userEditor.userId)
      } catch (ignored) {}

      setUserEditor(null)
      if (factoryId) {
        await Promise.all([
          loadProfiles(factoryId),
          loadMaintenanceData(factoryId),
        ])
      }
    } finally {
      setSavingUser(false)
    }
  }

  const disableUser = async (profile: ProfileRow) => {
    if (!user || !canApproveUsers) return
    const { error } = await supabase
      .from("profiles")
      .update({
        status: "disabled",
        disabled_by: user.id,
        disabled_at: new Date().toISOString(),
      })
      .eq("id", profile.id)

    if (!error && factoryId) await loadProfiles(factoryId)
  }

  const saveCustomer = async () => {
    if (!factoryId) return
    if (!customerForm.ten_kh_en.trim()) { setCustomerError("Tên khách hàng không được để trống"); return }
    setCustomerSaving(true); setCustomerError("")
    try {
      const payload = { factory_id: factoryId, ma_kh: customerForm.ma_kh.trim() || null, ten_kh_en: customerForm.ten_kh_en.trim(), email: customerForm.email.trim() || null, dia_chi: customerForm.dia_chi.trim() || null, quoc_gia: customerForm.quoc_gia.trim() || null, nguoi_lien_he: customerForm.nguoi_lien_he.trim() || null }
      const result = customerEditId
        ? await supabase.from("customers").update(payload).eq("id", customerEditId).eq("factory_id", factoryId)
        : await supabase.from("customers").insert(payload)
      if (result.error) { setCustomerError(result.error.message); return }
      setCustomerModal(null); setCustomerEditId(null)
      void loadCustomers(factoryId)
    } catch (e) { setCustomerError(e instanceof Error ? e.message : "Lỗi") } finally { setCustomerSaving(false) }
  }

  const deleteCustomer = async () => {
    if (!factoryId || !customerDelConfirm) return
    await supabase.from("customers").delete().eq("id", customerDelConfirm.id).eq("factory_id", factoryId)
    setCustomerDelConfirm(null)
    void loadCustomers(factoryId)
  }

  const saveRequiredNote = async () => {
    if (!factoryId) return
    if (isBlankNoteContent(requiredNoteForm.content)) { setRequiredNoteError("Mã nguồn gốc không hợp lệ (không được để trống hoặc là số 0)"); return }
    setRequiredNoteSaving(true)
    setRequiredNoteError("")
    try {
      const payload: Record<string, unknown> = {
        content: requiredNoteForm.content.trim(),
        sort_order: Number(requiredNoteForm.sort_order) || 0,
        is_active: requiredNoteForm.is_active,
        mo_ta: requiredNoteForm.mo_ta?.trim() || null,
      }
      if (requiredNoteEditId) {
        const { error: updateError } = await supabase
          .from("required_notes")
          .update(payload)
          .eq("id", requiredNoteEditId)
          .eq("factory_id", factoryId)
        if (updateError) { setRequiredNoteError(updateError.message); return }
      } else {
        const { error: insertError } = await supabase
          .from("required_notes")
          .insert({
            ...payload,
            factory_id: factoryId,
          })
        if (insertError) { setRequiredNoteError(insertError.message); return }
      }
      setRequiredNoteModal(null)
      setRequiredNoteEditId(null)
      setRequiredNoteForm({ content: "", sort_order: "0", is_active: true, mo_ta: "" })
      void loadMasterRequiredNotes(factoryId)
    } catch (e) {
      setRequiredNoteError(e instanceof Error ? e.message : "Lỗi")
    } finally {
      setRequiredNoteSaving(false)
    }
  }

  const deleteRequiredNote = async () => {
    if (!factoryId || !requiredNoteDelConfirm) return
    await supabase
      .from("required_notes")
      .delete()
      .eq("id", requiredNoteDelConfirm.id)
      .eq("factory_id", factoryId)
    setRequiredNoteDelConfirm(null)
    void loadMasterRequiredNotes(factoryId)
  }

  const saveVanBanType = async () => {
    if (!factoryId) return
    if (!vbtForm.code.trim()) { setVbtError("Mã loại không được để trống"); return }
    if (!vbtForm.name.trim()) { setVbtError("Tên loại không được để trống"); return }
    if (!vbtForm.ky_hieu.trim()) { setVbtError("Ký hiệu mã không được để trống"); return }
    setVbtSaving(true)
    setVbtError("")
    try {
      // van_ban_document_types là danh mục dùng chung toàn hệ thống, không có cột factory_id
      const payload = {
        code: vbtForm.code.trim().toUpperCase(),
        name: vbtForm.name.trim(),
        ky_hieu: vbtForm.ky_hieu.trim(),
        sort_order: Number(vbtForm.sort_order) || 0,
        is_active: vbtForm.is_active,
      }
      if (vbtEditId) {
        const { error: e } = await supabase.from("van_ban_document_types").update(payload).eq("id", vbtEditId)
        if (e) { setVbtError(e.message); return }
      } else {
        const { error: e } = await supabase.from("van_ban_document_types").insert(payload)
        if (e) { setVbtError(e.message); return }
      }
      setVbtModal(null)
      setVbtEditId(null)
      setVbtForm({ code: "", name: "", ky_hieu: "", sort_order: "0", is_active: true })
      void loadVanBanTypes(factoryId)
    } catch (e) {
      setVbtError(e instanceof Error ? e.message : "Lỗi")
    } finally {
      setVbtSaving(false)
    }
  }

  const deleteVanBanType = async () => {
    if (!factoryId || !vbtDelConfirm) return
    // Kiểm tra xem có văn bản nào đang dùng loại này không
    const { count } = await supabase.from("van_ban_documents")
      .select("id", { count: "exact", head: true })
      .eq("factory_id", factoryId)
      .eq("loai_van_ban", vanBanTypes.find((t) => t.id === vbtDelConfirm.id)?.code || "")
    if ((count ?? 0) > 0) {
      setVbtError(`Không thể xóa vì đang có văn bản sử dụng loại này`)
      setVbtDelConfirm(null)
      return
    }
    await supabase.from("van_ban_document_types").delete().eq("id", vbtDelConfirm.id)
    setVbtDelConfirm(null)
    void loadVanBanTypes(factoryId)
  }


  const closeSensitiveActionModal = () => {
    setSensitiveActionModal(null)
    setSensitiveActionError("")
    setSensitiveActionLoading(false)
  }

  // Gọi khi ĐÃ XÁC NHẬN phiên đăng nhập thực sự bị Supabase thu hồi ở tầng server (không phải
  // race thoáng qua nữa — đã thử ép refresh token thật và server vẫn từ chối). Không có cách nào
  // "sửa" được 1 phiên đã chết bằng cách thử lại thêm — chủ động đăng xuất sạch và đưa về /login
  // thay vì để người dùng bị kẹt lặp lại lỗi trong modal đổi PIN/chữ ký/mật khẩu.
  const signOutDueToExpiredSession = async (reason: string) => {
    console.error(`${reason} — phiên đăng nhập đã bị thu hồi thật sự, đăng xuất và chuyển về /login`)
    setSensitiveActionError("Phiên đăng nhập đã hết hạn thật sự. Đang đưa bạn về trang đăng nhập...")
    await signOutEverywhere()
    window.location.replace("/login")
  }

  const beginSensitiveAction = (action: Omit<SensitiveActionModal, "challengeId" | "maskedEmail" | "currentPassword" | "currentPin" | "otp">) => {
    setSensitiveActionError("")
    setSensitiveActionModal({
      ...action,
      challengeId: null,
      maskedEmail: null,
      currentPassword: "",
      currentPin: "",
      otp: "",
    })
  }

  const requestSensitiveOtp = async () => {
    if (!user || !sensitiveActionModal) return
    if (!sensitiveActionModal.currentPassword || !sensitiveActionModal.currentPin) {
      setSensitiveActionError("Vui lòng nhập mật khẩu hiện tại và PIN cũ")
      return
    }

    setSensitiveActionLoading(true)
    setSensitiveActionError("")
    try {
      const accessToken = await getAccessToken()
      const res = await fetch("/api/account/request-otp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          userId: user.id,
          actionType: sensitiveActionModal.actionType,
          currentPassword: sensitiveActionModal.currentPassword,
          currentPin: sensitiveActionModal.currentPin,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        setSensitiveActionError(json.error || "Không gửi được OTP")
        return
      }

      setSensitiveActionModal((prev) => prev ? {
        ...prev,
        challengeId: json.challengeId || null,
        maskedEmail: json.maskedEmail || null,
      } : prev)
    } catch (error) {
      setSensitiveActionError(error instanceof Error ? error.message : "Không gửi được OTP")
    } finally {
      setSensitiveActionLoading(false)
    }
  }

  const confirmSensitiveAction = async () => {
    if (!user || !sensitiveActionModal?.challengeId) return
    if (!sensitiveActionModal.otp.trim()) {
      setSensitiveActionError("Vui lòng nhập mã OTP")
      return
    }

    setSensitiveActionLoading(true)
    setSensitiveActionError("")
    try {
      let accessToken = await getAccessToken()
      const doVerifyOtp = (token: string) =>
        fetch("/api/account/verify-otp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            userId: user.id,
            actionType: sensitiveActionModal.actionType,
            challengeId: sensitiveActionModal.challengeId,
            otp: sensitiveActionModal.otp,
          }),
        })

      let verifyRes = await doVerifyOtp(accessToken)
      let verifyJson = await verifyRes.json()

      if (!verifyRes.ok) {
        console.warn(`verify-otp: lần gọi đầu thất bại (HTTP ${verifyRes.status}) —`, verifyJson)
      }

      // Server đánh dấu code:"session_expired" (xem accountErrorResponse trong _lib/security.ts)
      // khi requireAuthUser() từ chối token — có thể do bị vô hiệu hóa bởi 1 lượt refresh token
      // khác chạy song song (tab khác, interval, focus-listener...) ngay giữa lúc OTP đúng đã
      // được nhập, hoặc do phía client vẫn tưởng token còn hạn trong khi server đã từ chối nó.
      // Bắt buộc dùng forceRefresh=true — gọi getAccessToken() thường ở đây sẽ có thể trả về Y
      // NGUYÊN token vừa bị từ chối (getFreshAuthSession() chỉ refresh khi client TỰ THẤY token
      // sắp hết hạn, không biết server vừa từ chối nó) khiến lần gọi lại luôn thất bại giống hệt
      // lần đầu — đây là bug thật đã xác nhận qua console log thực tế, không phải suy đoán. Lấy
      // token mới THẬT (ép refresh) và gửi lại đúng 1 lần trước khi kết luận phiên đăng nhập thật
      // sự đã hết hạn.
      if (!verifyRes.ok && verifyJson.code === "session_expired") {
        console.warn("verify-otp: server báo phiên hết hạn dù OTP có thể đúng, ép refresh token thật và gửi lại...")
        accessToken = await getAccessToken(true)
        verifyRes = await doVerifyOtp(accessToken)
        verifyJson = await verifyRes.json()
        if (!verifyRes.ok) {
          console.error(`verify-otp: lần gọi lại (sau khi ép refresh token) vẫn thất bại (HTTP ${verifyRes.status}) —`, verifyJson)
        }
      }

      if (!verifyRes.ok) {
        if (verifyJson.code === "session_expired") {
          // Server đã từ chối CẢ token vừa ép refresh thật — không phải race thoáng qua nữa,
          // phiên đăng nhập này đã thực sự bị Supabase thu hồi ở tầng server (thường do refresh
          // token bị dùng trùng giữa 2 nguồn refresh chạy song song ở 1 thời điểm trước đó —
          // error_code "session_not_found" từ Supabase Auth).
          await signOutDueToExpiredSession("confirmSensitiveAction: verify-otp vẫn bị từ chối sau khi ép refresh")
          return
        }
        setSensitiveActionError(verifyJson.error || "OTP không hợp lệ")
        return
      }

      const actionToken = String(verifyJson.actionToken || "")
      if (!actionToken) {
        setSensitiveActionError("Không lấy được xác thực thay đổi")
        return
      }

      if (sensitiveActionModal.actionType === "change_pin") {
        const res = await fetch("/api/sign/set-pin", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({
            userId: user.id,
            pin: sensitiveActionModal.newPin,
            actionToken,
          }),
        })
        const json = await res.json()
        if (!res.ok) {
          setSensitiveActionError(json.error || "Không đổi được PIN")
          return
        }
        setHasPinSet(true)
        setPinForm({ pin: "", pinConfirm: "", showPin: false })
        setPinMsg({ ok: true, text: "Đã đổi PIN ký duyệt thành công" })
      } else if (sensitiveActionModal.actionType === "change_signature") {
        if (!sensitiveActionModal.file) {
          setSensitiveActionError("Chưa có file chữ ký để cập nhật")
          return
        }

        const formData = new FormData()
        formData.append("userId", user.id)
        formData.append("actionToken", actionToken)
        formData.append("file", sensitiveActionModal.file)

        const res = await fetch("/api/account/update-signature", {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}` },
          body: formData,
        })
        const json = await res.json()
        if (!res.ok) {
          setSensitiveActionError(json.error || "Không đổi được chữ ký")
          return
        }
        // Vá bảo mật 2026-09-21: bucket private không còn dùng `json.publicUrl` (URL public
        // thô, không mint qua route xác thực) — mint lại Signed URL cho đúng người dùng này.
        const sigResult = await fetchSecureUrl(`/api/account/signature-url?userId=${encodeURIComponent(user.id)}`)
        if (sigResult.ok) setSignatureUrl(sigResult.url)
        setSigMsg({ ok: true, text: "Đã cập nhật chữ ký cá nhân" })
      } else {
        const res = await fetch("/api/account/change-password", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({
            userId: user.id,
            newPassword: sensitiveActionModal.newPassword,
            actionToken,
          }),
        })
        const json = await res.json()
        if (!res.ok) {
          setSensitiveActionError(json.error || "Không đổi được mật khẩu")
          return
        }
        setPasswordForm({ password: "", confirm: "", show: false })
        setPasswordMsg({ ok: true, text: "Đã đổi mật khẩu thành công" })
      }

      closeSensitiveActionModal()
    } catch (error) {
      // getAccessToken() tự ném đúng SESSION_EXPIRED_MESSAGE khi CẢ 2 lần thử (kể cả forceRefresh)
      // đều không lấy được token nào — nghĩa là refreshSession() thật sự thất bại, dấu hiệu phiên
      // đăng nhập đã bị thu hồi ở tầng server, không phải lỗi tạm thời. Xử lý giống hệt nhánh
      // "verify-otp trả về code: session_expired" ở trên — đăng xuất sạch thay vì để lỗi hiện
      // lặp lại vô nghĩa trong modal.
      if (error instanceof Error && error.message === SESSION_EXPIRED_MESSAGE) {
        await signOutDueToExpiredSession("confirmSensitiveAction: getAccessToken() thất bại hoàn toàn")
        return
      }
      console.error(
        "confirmSensitiveAction: lỗi không mong đợi —",
        error instanceof Error ? `${error.name}: ${error.message}` : error,
      )
      setSensitiveActionError(error instanceof Error ? error.message : "Xác thực thay đổi thất bại")
    } finally {
      setSensitiveActionLoading(false)
    }
  }

  const handleSignatureUpload = async (file: File) => {
    if (!user || !factoryId) return
    if (file.type !== "image/png") {
      setSigMsg({ ok: false, text: "Vui lòng chọn file chữ ký định dạng PNG" })
      return
    }
    if (signatureUrl) {
      beginSensitiveAction({
        actionType: "change_signature",
        title: "Xác thực đổi chữ ký cá nhân",
        submitLabel: "Đổi chữ ký",
        file,
      })
      return
    }
    setSignatureUploading(true)
    setSigMsg(null)
    try {
      const sigPath = `signatures/${factoryId}/${user.id}/chu_ky.png`
      const { error } = await supabase.storage
        .from("iso-documents")
        .upload(sigPath, file, { contentType: "image/png", upsert: true })
      if (error) { setSigMsg({ ok: false, text: error.message }); return }
      const result = await fetchSecureUrl(`/api/account/signature-url?userId=${encodeURIComponent(user.id)}`)
      if (result.ok) setSignatureUrl(result.url)
      setSigMsg({ ok: true, text: "Tải lên thành công!" })
    } finally {
      setSignatureUploading(false)
    }
  }

  const handleSetPin = async () => {
    if (!user) return
    if (pinForm.pin !== pinForm.pinConfirm) {
      setPinMsg({ ok: false, text: "Xác nhận PIN không khớp" })
      return
    }
    if (!/^\d{4,6}$/.test(pinForm.pin)) {
      setPinMsg({ ok: false, text: "PIN phải là 4–6 chữ số" })
      return
    }
    if (hasPinSet) {
      beginSensitiveAction({
        actionType: "change_pin",
        title: "Xác thực đổi PIN ký duyệt",
        submitLabel: "Đổi PIN",
        newPin: pinForm.pin,
      })
      return
    }
    setPinSaving(true)
    setPinMsg(null)
    try {
      const accessToken = await getAccessToken()
      const res = await fetch("/api/sign/set-pin", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ userId: user.id, pin: pinForm.pin }),
      })
      const json = await res.json()
      if (!res.ok) { setPinMsg({ ok: false, text: json.error || "Lỗi" }); return }
      setPinMsg({ ok: true, text: "Đã lưu PIN ký duyệt!" })
      setHasPinSet(true)
      setPinForm({ pin: "", pinConfirm: "", showPin: false })
    } finally {
      setPinSaving(false)
    }
  }

  const handleChangePassword = async () => {
    if (!user) return
    if (!hasPinSet) {
      setPasswordMsg({ ok: false, text: "Bạn cần thiết lập PIN ký duyệt trước khi đổi mật khẩu" })
      return
    }
    if (passwordForm.password !== passwordForm.confirm) {
      setPasswordMsg({ ok: false, text: "Xác nhận mật khẩu mới không khớp" })
      return
    }
    if (passwordForm.password.length < 6) {
      setPasswordMsg({ ok: false, text: "Mật khẩu mới phải có ít nhất 6 ký tự" })
      return
    }

    setPasswordSaving(true)
    setPasswordMsg(null)
    beginSensitiveAction({
      actionType: "change_password",
      title: "Xác thực đổi mật khẩu",
      submitLabel: "Đổi mật khẩu",
      newPassword: passwordForm.password,
    })
    setPasswordSaving(false)
  }

  const pendingUsers = profiles.filter((item) => item.status === "pending")
  const activeUsers = profiles.filter((item) => item.status === "active")
  const disabledUsers = profiles.filter((item) => item.status === "disabled")
  const userSearch = listSearch.users || ""
  const userMatches = (p: ProfileRow) => matchesSearchQuery(userSearch, [p.username, p.full_name, p.department, p.role])
  const shownPendingUsers = pendingUsers.filter(userMatches)
  const shownActiveUsers = activeUsers.filter(userMatches)
  const shownDisabledUsers = disabledUsers.filter(userMatches)

  const tabs = [
    { key: "system" as const, label: "Hệ thống", icon: ShieldCheck, show: canViewUsers || canEditPermissions },
    { key: "factory-config" as const, label: "Cấu hình nhà máy", icon: SlidersHorizontal, show: canManageSettings },
    { key: "master-data" as const, label: "Danh mục", icon: Database, show: canViewMasterData },
    { key: "maintenance" as const, label: "Bảo trì", icon: Wrench, show: canViewMaintenanceConfig },
    { key: "iso-vanban" as const, label: "ISO & Văn bản", icon: FileText, show: canViewIsoSignature },
    { key: "kpi-5s" as const, label: "KPI & 5S", icon: Target, show: canManageKpi5s },
    { key: "attendance" as const, label: "Chấm công", icon: ListChecks, show: canManageAttendanceConfig },
  ].filter((item) => item.show)

  const configModalFooter = (
    <>
      <button onClick={() => setConfigModal(null)} className="px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Hủy</button>
      <button
        onClick={
          configModal === "warehouse"
            ? saveConfigWarehouse
            : configModal === "category"
              ? saveConfigCategory
              : configModal === "item"
                ? saveConfigItem
                : configModal === "driver"
                  ? saveDispatchDriver
                  : configModal === "vehicle"
                    ? saveDispatchVehicle
                    : configModal === "forest-plot"
                      ? saveForestPlot
                      : saveDeliveryPoint
        }
        disabled={
          configSaving ||
          // GĐ5 EUDR: chặn Lưu khi hình học vừa vẽ/import không dùng được — banner đỏ dưới
          // bản đồ đã giải thích lý do, saveForestPlot cũng tự chặn lại lần nữa ở tầng logic.
          (configModal === "forest-plot" && forestPlotGeometryCheck?.report.status === "rejected")
        }
        className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-md disabled:opacity-50"
      >
        {configSaving ? "Đang lưu..." : "Lưu"}
      </button>
    </>
  )

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-800">Cài đặt</h1>
          <p className="text-sm text-slate-500 mt-0.5">Quản trị cấu hình, người dùng và phân quyền</p>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-2">
        <div className="flex flex-wrap gap-2">
          {tabs.map((item) => (
            <button
              key={item.key}
              onClick={() => setTab(item.key)}
              className={
                "flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold border transition-all " +
                (tab === item.key
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-white text-slate-600 border-transparent hover:bg-slate-50")
              }
            >
              <item.icon size={15} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </div>

      {tab === "system" && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-2">
            <div className="flex flex-wrap gap-2">
                {([
                  { key: "users" as const, label: "Người dùng", icon: Users, show: canViewUsers },
                  { key: "permissions" as const, label: "Phân quyền", icon: ShieldCheck, show: canEditPermissions },
                  { key: "personnel" as const, label: "Nhân sự", icon: UserCog, show: canViewMaintenanceConfig },
                ] as const).filter((t) => t.show).map((item) => (
                <button
                  key={item.key}
                  onClick={() => setSystemTab(item.key)}
                  className={
                    "flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold transition-all " +
                    (systemTab === item.key
                      ? "bg-blue-50 text-blue-700 border border-blue-200"
                      : "text-slate-600 hover:bg-slate-50")
                  }
                >
                  <item.icon size={14} />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </div>

          {systemTab === "users" && canViewUsers && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-md overflow-hidden">
          <div className="bg-gradient-to-r from-blue-50 to-cyan-50 px-6 py-4 border-b border-slate-200 flex items-center gap-2">
            <Users size={16} className="text-blue-600" />
            <span className="font-extrabold text-slate-700">Người dùng và phê duyệt</span>
          </div>

          <div className="p-5 space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {[
                { label: "Chờ duyệt", value: pendingUsers.length, tone: "amber" },
                { label: "Đang hoạt động", value: activeUsers.length, tone: "emerald" },
                { label: "Đã khóa", value: disabledUsers.length, tone: "red" },
              ].map((item) => (
                <div key={item.label} className="bg-slate-50 border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">{item.label}</div>
                  <div className="text-2xl font-black text-slate-800 mt-1">{item.value}</div>
                </div>
              ))}
            </div>

            <ListSearch
              value={searchOf("users")}
              onChange={setSearchOf("users")}
              placeholder="Tìm username, họ tên, phòng ban, role..."
              shown={shownPendingUsers.length + shownActiveUsers.length + shownDisabledUsers.length}
              total={pendingUsers.length + activeUsers.length + disabledUsers.length}
            />

            <div>
              <div className="flex items-center gap-2 mb-3">
                <UserCheck size={15} className="text-amber-600" />
                <h2 className="font-bold text-slate-800">Tài khoản chờ duyệt</h2>
              </div>
              <ResponsiveTableWrapper>
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      {["Username", "Họ tên", "Phòng ban", "Role", "Trạng thái", ""].map((head) => (
                        <th key={head} className="px-4 py-3 text-left text-xs font-bold text-slate-500 uppercase tracking-wide">
                          {head}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {shownPendingUsers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                          {userSearch.trim() && pendingUsers.length > 0 ? noSearchMatchText(userSearch) : "Không có tài khoản chờ duyệt"}
                        </td>
                      </tr>
                    ) : (
                      shownPendingUsers.map((profile) => (
                        <tr key={profile.id} className="row-hover">
                          <td className="px-4 py-3 font-mono text-slate-700">{profile.username}</td>
                          <td className="px-4 py-3 font-semibold text-slate-800">{profile.full_name}</td>
                          <td className="px-4 py-3 text-slate-500">{profile.department || "—"}</td>
                          <td className="px-4 py-3 text-slate-500">{profile.role}</td>
                          <td className="px-4 py-3">
                            <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-700">
                              Chờ duyệt
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            {canApproveUsers && (
                              <button
                                onClick={() => openApproveModal(profile)}
                                className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg"
                              >
                                <CheckCircle2 size={13} />
                                Duyệt
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </ResponsiveTableWrapper>
            </div>

            <div>
              <div className="flex items-center gap-2 mb-3">
                <ShieldCheck size={15} className="text-emerald-600" />
                <h2 className="font-bold text-slate-800">Tài khoản đang hoạt động</h2>
              </div>
              <ResponsiveTableWrapper>
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      {["Username", "Họ tên", "Phòng ban", "Role", "Trạng thái", "Phê duyệt lúc", ""].map((head) => (
                        <th key={head} className="px-4 py-3 text-left text-xs font-bold text-slate-500 uppercase tracking-wide">
                          {head}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {userSearch.trim() && shownActiveUsers.length === 0 && (
                      <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">{noSearchMatchText(userSearch)}</td></tr>
                    )}
                    {shownActiveUsers.map((profile) => (
                      <tr key={profile.id} className="row-hover">
                        <td className="px-4 py-3 font-mono text-slate-700">{profile.username}</td>
                        <td className="px-4 py-3 font-semibold text-slate-800">{profile.full_name}</td>
                        <td className="px-4 py-3 text-slate-600 font-medium">{profile.department || "—"}</td>
                        <td className="px-4 py-3 text-slate-500">{profile.role}</td>
                        <td className="px-4 py-3">
                          <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-700">
                            active
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-500">
                          {profile.approved_at ? new Date(profile.approved_at).toLocaleString("vi-VN") : "—"}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            {canEditPermissions && (
                              <button
                                onClick={() => openEditUserModal(profile)}
                                title="Sửa thông tin & phân quyền"
                                className="p-1.5 hover:bg-blue-50 text-blue-500 rounded-lg transition-colors"
                              >
                                <Edit2 size={13} />
                              </button>
                            )}
                            {(isAdmin || canApproveUsers) && (
                              <>
                                <button
                                  onClick={() =>
                                    setAdminResetPwdModal({
                                      profile,
                                      newPassword: "",
                                      show: false,
                                      loading: false,
                                      error: "",
                                      success: "",
                                    })
                                  }
                                  title="Đặt lại mật khẩu nhanh"
                                  className="p-1.5 hover:bg-amber-50 text-amber-600 rounded-lg transition-colors"
                                >
                                  <KeyRound size={13} />
                                </button>
                                <button
                                  onClick={() =>
                                    setAdminResetPinModal({
                                      profile,
                                      newPin: "",
                                      show: false,
                                      loading: false,
                                      error: "",
                                      success: "",
                                    })
                                  }
                                  title="Đặt lại mã PIN ký số nhanh"
                                  className="p-1.5 hover:bg-purple-50 text-purple-600 rounded-lg transition-colors"
                                >
                                  <Fingerprint size={13} />
                                </button>
                              </>
                            )}
                            {canApproveUsers && (
                              <button
                                onClick={() => disableUser(profile)}
                                title="Khóa tài khoản"
                                className="p-1.5 hover:bg-red-50 text-red-500 rounded-lg transition-colors"
                              >
                                <Lock size={13} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ResponsiveTableWrapper>
            </div>

            <div>
              <div className="flex items-center gap-2 mb-3">
                <Lock size={15} className="text-red-600" />
                <h2 className="font-bold text-slate-800">Tài khoản đã khóa</h2>
              </div>
              <ResponsiveTableWrapper>
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      {["Username", "Họ tên", "Phòng ban", "Role", "Khóa lúc", ""].map((head) => (
                        <th key={head} className="px-4 py-3 text-left text-xs font-bold text-slate-500 uppercase tracking-wide">
                          {head}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {shownDisabledUsers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                          {userSearch.trim() && disabledUsers.length > 0 ? noSearchMatchText(userSearch) : "Không có tài khoản bị khóa"}
                        </td>
                      </tr>
                    ) : (
                      shownDisabledUsers.map((profile) => (
                        <tr key={profile.id} className="row-hover">
                          <td className="px-4 py-3 font-mono text-slate-700">{profile.username}</td>
                          <td className="px-4 py-3 font-semibold text-slate-800">{profile.full_name}</td>
                          <td className="px-4 py-3 text-slate-600 font-medium">{profile.department || "—"}</td>
                          <td className="px-4 py-3 text-slate-500">{profile.role}</td>
                          <td className="px-4 py-3 text-slate-500">
                            {profile.disabled_at ? new Date(profile.disabled_at).toLocaleString("vi-VN") : "—"}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1.5">
                              {(isAdmin || canApproveUsers) && (
                                <>
                                  <button
                                    onClick={() =>
                                      setAdminResetPwdModal({
                                        profile,
                                        newPassword: "",
                                        show: false,
                                        loading: false,
                                        error: "",
                                        success: "",
                                      })
                                    }
                                    title="Đặt lại mật khẩu nhanh"
                                    className="p-1.5 hover:bg-amber-50 text-amber-600 rounded-lg transition-colors"
                                  >
                                    <KeyRound size={13} />
                                  </button>
                                  <button
                                    onClick={() =>
                                      setAdminResetPinModal({
                                        profile,
                                        newPin: "",
                                        show: false,
                                        loading: false,
                                        error: "",
                                        success: "",
                                      })
                                    }
                                    title="Đặt lại mã PIN ký số nhanh"
                                    className="p-1.5 hover:bg-purple-50 text-purple-600 rounded-lg transition-colors"
                                  >
                                    <Fingerprint size={13} />
                                  </button>
                                </>
                              )}
                              {canApproveUsers && (
                                <button
                                  onClick={() => openApproveModal(profile)}
                                  className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg"
                                >
                                  <Unlock size={13} />
                                  Mở khóa
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </ResponsiveTableWrapper>
            </div>
          </div>
        </div>
          )}

          {systemTab === "personnel" && canViewMaintenanceConfig && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-md overflow-hidden">
            <div className="bg-gradient-to-r from-orange-50 to-amber-50 px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <UserCog size={16} className="text-orange-600" />
                <span className="font-extrabold text-slate-700">Nhân sự</span>
              </div>
              {canManageSettings && (
                <button
                  onClick={() => openNewStaffModal()}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all"
                >
                  <Plus size={13} /> Thêm nhân sự
                </button>
              )}
            </div>

            <div className="p-4 space-y-3">
              {/* Tóm tắt liên kết tài khoản ↔ hồ sơ — gọn 1 hàng, bấm để rà soát (2026-11-25). */}
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-emerald-700">
                  Đã liên kết tài khoản: {linkedProfileCount}
                </span>
                <button
                  type="button"
                  onClick={() => setShowAccountPanel((v) => !v)}
                  className={"flex items-center gap-1 rounded-full border px-3 py-1.5 transition-all " + (showAccountPanel ? "border-amber-400 bg-amber-100 text-amber-800" : "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100")}
                >
                  Tài khoản chưa có hồ sơ: {accountsNoStaffActive.length}
                  {accountsNoStaffDisabled.length > 0 ? <span className="font-semibold text-amber-600/70">(+{accountsNoStaffDisabled.length} đã khoá)</span> : null}
                  <ChevronDown size={13} className={showAccountPanel ? "rotate-180 transition-transform" : "transition-transform"} />
                </button>
                <button
                  type="button"
                  onClick={() => setStaffViewFilter("unlinked")}
                  className={"rounded-full border px-3 py-1.5 transition-all " + (staffViewFilter === "unlinked" ? "border-sky-400 bg-sky-100 text-sky-800" : "border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100")}
                >
                  Hồ sơ chưa liên kết tài khoản: {staffWithoutProfile.length}
                </button>
              </div>

              {showAccountPanel && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/40">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 px-3 py-2">
                    <p className="text-xs text-slate-600">Tài khoản đăng nhập chưa gắn hồ sơ nhân sự — tạo hồ sơ mới hoặc liên kết vào hồ sơ có sẵn.</p>
                    {accountsNoStaffDisabled.length > 0 && (
                      <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                        <input type="checkbox" checked={showDisabledAccounts} onChange={(e) => setShowDisabledAccounts(e.target.checked)} />
                        Hiện tài khoản đã khoá ({accountsNoStaffDisabled.length})
                      </label>
                    )}
                  </div>
                  {(showDisabledAccounts ? [...accountsNoStaffActive, ...accountsNoStaffDisabled] : accountsNoStaffActive).length === 0 ? (
                    <div className="px-3 py-4 text-sm text-slate-500">Không có tài khoản đang hoạt động nào thiếu hồ sơ nhân sự.</div>
                  ) : (
                    <div className="divide-y divide-amber-100">
                      {(showDisabledAccounts ? [...accountsNoStaffActive, ...accountsNoStaffDisabled] : accountsNoStaffActive).map(({ profile }) => {
                        const locked = profile.status === "disabled"
                        return (
                          <div key={profile.id} className="flex items-center gap-2 px-3 py-2">
                            <div className="min-w-0 flex-1">
                              <div className={"truncate text-sm font-semibold " + (locked ? "text-slate-400" : "text-slate-700")}>{profile.full_name}</div>
                              <div className="truncate text-[11px] text-slate-500">
                                {profile.username} · {profile.department || "Chưa có phòng ban"}
                                {locked ? <span className="ml-1 rounded bg-slate-200 px-1 font-bold text-slate-600">Đã khoá</span> : null}
                              </div>
                            </div>
                            {canManageSettings && !locked && (
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  onClick={() => openNewStaffModal(profile)}
                                  title="Tạo hồ sơ nhân sự từ tài khoản này"
                                  className="rounded-lg bg-orange-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-orange-700"
                                >
                                  Tạo hồ sơ
                                </button>
                                <button
                                  onClick={() => setPersonnelLinkModal({ profileId: profile.id, staffId: availableStaffForAccountLink[0]?.id || "" })}
                                  disabled={availableStaffForAccountLink.length === 0}
                                  title="Liên kết vào hồ sơ có sẵn"
                                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-bold text-slate-600 hover:border-slate-400 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  Liên kết
                                </button>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {([
                  { key: "all", label: "Tất cả nhân sự" },
                  { key: "maintenance", label: "Nhân sự bảo trì" },
                  { key: "unlinked", label: "Chưa liên kết" },
                  { key: "worker", label: `Công nhân (${maintStaff.filter((x) => x.loai_nhan_su === "cong_nhan").length})` },
                  ...(maintStaff.some((x) => x.cho_xac_nhan)
                    ? [{ key: "pending_confirm" as const, label: `Chờ xác nhận (${maintStaff.filter((x) => x.cho_xac_nhan).length})` }]
                    : []),
                  // Cột quoc_tich có sau migration 20261215 — chưa có cột thì ẩn bộ lọc.
                  ...(maintStaff.some((x) => "quoc_tich" in x)
                    ? [{ key: "no_nationality" as const, label: `Chưa khai quốc tịch (${maintStaff.filter((x) => x.active && !x.quoc_tich).length})` }]
                    : []),
                ] as const).map((filter) => (
                  <button
                    key={filter.key}
                    onClick={() => setStaffViewFilter(filter.key)}
                    className={"rounded-full px-3 py-1.5 text-xs font-bold transition-all " + (staffViewFilter === filter.key ? "bg-sky-100 text-sky-700 border border-sky-200" : "text-slate-500 hover:bg-slate-100")}
                  >
                    {filter.label}
                  </button>
                ))}
                <ListSearch
                  className="w-full sm:ml-auto sm:w-auto"
                  value={searchOf("staff")}
                  onChange={setSearchOf("staff")}
                  placeholder="Tìm tên, tài khoản, phòng ban, chức vụ..."
                  shown={searchedMaintStaff.length}
                  total={filteredMaintStaff.length}
                />
              </div>

              <ResponsiveTableWrapper>
                <table className="enterprise-table dense min-w-[960px]">
                  <thead>
                    <tr>
                      {["Tên", "Tài khoản", "Phòng ban", "Nhóm", "Chức vụ", "Giới tính", "Trạng thái", ""].map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {searchedMaintStaff.length === 0 ? (
                      <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">{searchOf("staff").trim() && filteredMaintStaff.length > 0 ? noSearchMatchText(searchOf("staff")) : "Chưa có nhân sự phù hợp"}</td></tr>
                    ) : searchedMaintStaff.map((s) => (
                      <tr key={`sys-${s.id}`}>
                        <td className="px-4 py-3 font-medium text-slate-700">
                          {s.ten}
                          {s.loai_nhan_su === "cong_nhan" || s.cho_xac_nhan ? (
                            <div className="mt-0.5 flex flex-wrap gap-1">
                              {s.loai_nhan_su === "cong_nhan" ? (
                                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                                  Công nhân{s.ca_mac_dinh ? ` · ${s.ca_mac_dinh}` : ""}{s.day_chuyen_mac_dinh ? ` · ${s.day_chuyen_mac_dinh}` : ""}
                                </span>
                              ) : null}
                              {s.cho_xac_nhan ? <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700">Chờ xác nhận</span> : null}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-slate-500">{s.profile_id ? (activeProfilesForLink.find((profile) => profile.id === s.profile_id)?.username || "Đã liên kết") : "—"}</td>
                        <td className="px-4 py-3 text-slate-600">{s.phong_ban || "—"}</td>
                        <td className="px-4 py-3 text-slate-500">{s.group_names.join(", ") || "—"}</td>
                        <td className="px-4 py-3 text-slate-500">
                          <div>{s.chuc_vu || "—"}</div>
                          {s.chuc_vu_chinh_quyen || s.chuc_vu_kim_nhiem ? (
                            <div className="text-[11px] text-slate-400">
                              {[s.chuc_vu_chinh_quyen ? `Chính quyền: ${s.chuc_vu_chinh_quyen}` : "", s.chuc_vu_kim_nhiem ? `Kiêm nhiệm: ${s.chuc_vu_kim_nhiem}` : ""].filter(Boolean).join(" · ")}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-slate-500">{s.gioi_tinh || "—"}</td>
                        <td className="px-4 py-3">
                          <span className={"px-2 py-0.5 rounded-full text-xs font-bold " + (s.active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500")}>{s.active ? "Đang làm" : "Ngừng"}</span>
                        </td>
                        <td className="px-4 py-3">
                          {canManageSettings && (
                            <div className="flex items-center gap-1">
                              <button onClick={() => openEditStaffModal(s)} className="p-1.5 hover:bg-blue-50 text-blue-500 rounded-lg transition-colors"><Edit2 size={13} /></button>
                              <button onClick={() => setMaintDelConfirm({ type: "staff", id: s.id, label: s.ten })} className="p-1.5 hover:bg-red-50 text-red-400 rounded-lg transition-colors"><Trash2 size={13} /></button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ResponsiveTableWrapper>

              <div className="rounded-2xl border border-slate-200 bg-slate-50/60">
                <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-700">Nhóm</h3>
                    <p className="text-xs text-slate-500">Danh mục nhóm dùng chung cho Nhân sự, Bảo trì và các module sau này.</p>
                  </div>
                  {canManageSettings && personnelGroupsAvailable && (
                    <button
                      onClick={() => {
                        setMaintEditId(null)
                        setMaintError("")
                        setPersonnelGroupForm({ code: "", name: "", description: "", sort_order: "0", is_active: true, nguon_hoat_dong: [] })
                        setMaintModal("staff-group")
                      }}
                      className="flex items-center gap-1.5 rounded-xl bg-slate-800 px-3 py-1.5 text-xs font-bold text-white transition-all hover:bg-slate-900"
                    >
                      <Plus size={13} /> Thêm nhóm
                    </button>
                  )}
                </div>
                <ResponsiveTableWrapper className="rounded-none rounded-b-2xl border-0 shadow-none">
                  <table className="w-full text-sm">
                    <thead className="bg-white border-b border-slate-200">
                      <tr>
                        {["Mã", "Tên nhóm", "Mô tả", "Loại", "Thứ tự", "Trạng thái", ""].map((h) => (
                          <th key={h} className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-500">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {!personnelGroupsAvailable ? (
                        <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">{personnelGroupsIssue || "Tính năng nhóm chưa sẵn sàng trên môi trường này."}</td></tr>
                      ) : personnelGroups.length === 0 ? (
                        <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">Chưa có nhóm nào</td></tr>
                      ) : personnelGroups.map((group) => (
                        <tr key={group.id} className="row-hover">
                          <td className="px-4 py-3 font-mono text-xs text-slate-500">{group.code || "—"}</td>
                          <td className="px-4 py-3 font-medium text-slate-700">{group.name}</td>
                          <td className="px-4 py-3 text-slate-500">{group.description || "—"}</td>
                          <td className="px-4 py-3 text-slate-500">{group.is_system ? "Hệ thống" : "Tự tạo"}</td>
                          <td className="px-4 py-3 text-slate-500">{group.sort_order}</td>
                          <td className="px-4 py-3">
                            <span className={"px-2 py-0.5 rounded-full text-xs font-bold " + (group.is_active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500")}>
                              {group.is_active ? "Đang dùng" : "Ngừng"}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            {canManageSettings && (
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={() => {
                                    setMaintEditId(group.id)
                                    setMaintError("")
                                    setPersonnelGroupForm({
                                      code: group.code || "",
                                      name: group.name,
                                      description: group.description || "",
                                      sort_order: String(group.sort_order ?? 0),
                                      is_active: group.is_active,
                                      nguon_hoat_dong: group.nguon_hoat_dong || [],
                                    })
                                    setMaintModal("staff-group")
                                  }}
                                  className="rounded-lg p-1.5 text-blue-500 transition-colors hover:bg-blue-50"
                                >
                                  <Edit2 size={13} />
                                </button>
                                {!group.is_system && (
                                  <button
                                    onClick={() => setMaintDelConfirm({ type: "staff-group", id: group.id, label: group.name })}
                                    className="rounded-lg p-1.5 text-red-400 transition-colors hover:bg-red-50"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ResponsiveTableWrapper>
              </div>
            </div>
          </div>
          )}

          {/* 2026-12-13 — Tên ca theo ca trưởng chuyển từ Danh mục → Thông tin công ty sang Nhân sự (chọn từ danh sách nhân sự). */}
          {systemTab === "personnel" && canViewMaintenanceConfig && factoryId && (
            <ShiftNamesTab factoryId={factoryId} canManage={canManageSettings} />
          )}

          {systemTab === "permissions" && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-md overflow-hidden">
            <div className="bg-gradient-to-r from-indigo-50 to-sky-50 px-6 py-4 border-b border-slate-200 flex items-center gap-2">
              <ShieldCheck size={16} className="text-indigo-600" />
              <span className="font-extrabold text-slate-700">Phân quyền</span>
            </div>

            <div className="p-5 space-y-5">
              <div className="text-sm text-slate-500">
                Đây là nơi quản trị tập trung quyền theo module và action. Hiện tại quyền được gán trong modal duyệt user, và danh sách permission hệ thống đã được tải sẵn.
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {Object.entries(groupedPermissions).map(([moduleName, options]) => (
                  <div key={moduleName} className="border border-slate-200 rounded-xl p-4">
                      <div className="font-bold text-slate-800 mb-3">{options[0]?.module_label || moduleName}</div>
                    <div className="flex flex-wrap gap-2">
                      {options.map((option) => (
                        <span
                          key={option.code}
                          className="px-2 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-700"
                        >
                          {option.action_label || option.action_name}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
          )}
        </div>
      )}

      {tab === "factory-config" && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-md overflow-hidden">
            <div className="bg-gradient-to-r from-amber-50 to-orange-50 px-6 py-4 border-b border-slate-200 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <SlidersHorizontal size={16} className="text-amber-600" />
                <span className="font-extrabold text-slate-700">Cấu hình nhà máy</span>
              </div>
              {canManageSettings && configTab !== "quality-targets" && configTab !== "shift-assignments" && configTab !== "opening-stock" && configTab !== "export-pallet-types" && configTab !== "product-packaging" && configTab !== "product-grade" && configTab !== "pallet-components" && configTab !== "norms" && configTab !== "latex-line" && configTab !== "notifications" && (
                <div className="flex flex-wrap items-center gap-2">
                  {configTab !== "forest-plots" && (
                    <>
                      <button
                        onClick={() => { if (configTab !== "delivery-points") downloadConfigTemplate(configTab) }}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-bold rounded-xl transition-all"
                        title="Tải file mẫu CSV để điền dữ liệu và import"
                      >
                        <Download size={13} /> Tải mẫu
                      </button>
                      <button
                        onClick={() => { if (configTab === "delivery-points") return; setImportResult(null); importFileRef.current?.click() }}
                        disabled={importing || configTab === "delivery-points"}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold rounded-xl transition-all disabled:opacity-50"
                      >
                        <Upload size={13} /> {importing ? "Đang nhập..." : "Nhập CSV"}
                      </button>
                    </>
                  )}
                  {configTab === "forest-plots" && (
                    <>
                      <input
                        ref={forestPlotGeoImportRef}
                        type="file"
                        accept=".geojson,.json"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0]
                          if (f) void handleImportForestPlotGeoJSON(f)
                        }}
                      />
                      <button
                        onClick={() => { setImportResult(null); forestPlotGeoImportRef.current?.click() }}
                        disabled={forestPlotGeoImporting}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold rounded-xl transition-all disabled:opacity-50"
                      >
                        <Upload size={13} /> {forestPlotGeoImporting ? "Đang import..." : "Import GeoJSON"}
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => {
                      setConfigError("")
                      if (configTab === "warehouses") {
                        setConfigEditId(null)
                        setInvWarehouseForm({ code: "", name: "", keeper_name: "", keeper_user_id: "", warehouse_type: "", is_active: true })
                        setConfigModal("warehouse")
                      } else if (configTab === "categories") {
                        setConfigEditId(null)
                        setInvCategoryForm({ code: "", name: "", sort_order: String(invCategories.length + 1), is_active: true })
                        setConfigModal("category")
                      } else if (configTab === "items") {
                        setConfigEditId(null)
                        setInvItemHasMovements(false); setInvItemForm({ category_id: invCategories[0]?.id || "", code: "", name: "", unit: "", specification: "", cas_no: "", msds_url: "", msds_file_name: "", selected_warehouse_ids: [], location_codes: {}, manages_lot: false, manages_expiry: false, uses_shared_oil_stock: false, min_stock: "0", max_stock: "0", is_active: true, don_gia: "", loai_tien: "USD" })
                        setConfigModal("item")
                      } else if (configTab === "delivery-points") {
                        setConfigEditId(null)
                        setDeliveryPointForm(emptyDeliveryPointForm(String(deliveryPoints.length + 1)))
                        setConfigModal("delivery-point")
                      } else if (configTab === "forest-plots") {
                        setConfigEditId(null)
                        setForestPlotForm(emptyForestPlotForm())
                        setForestPlotGeometry(null)
                        setConfigModal("forest-plot")
                      }
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all"
                  >
                    <Plus size={13} /> Thêm mới
                  </button>
                </div>
              )}
            </div>

            <div className="p-4">
              <div className="flex flex-wrap gap-2 mb-4">
                {[
                  { key: "warehouses" as const, label: "Kho" },
                  { key: "categories" as const, label: "Nhóm vật tư" },
                  { key: "items" as const, label: "Vật tư / Hóa chất" },
                  { key: "delivery-points" as const, label: "Điểm giao nhận" },
                  { key: "forest-plots" as const, label: "Lô vườn" },
                  { key: "quality-targets" as const, label: "Mục tiêu chất lượng" },
                  { key: "shift-assignments" as const, label: "Phân công trực ca" },
                  { key: "opening-stock" as const, label: "Thành phẩm" },
                  { key: "product-grade" as const, label: "Quy cách chủng loại" },
                  { key: "product-packaging" as const, label: "Quy cách đóng gói TP" },
                  { key: "pallet-components" as const, label: "Thành phần pallet" },
                  { key: "export-pallet-types" as const, label: "Loại pallet xuất" },
                  { key: "latex-line" as const, label: "Dây chuyền Mủ nước" },
                  ...(hasPermission(user, "norms.view") ? [{ key: "norms" as const, label: "Định mức KTKT" }] : []),
                  { key: "notifications" as const, label: "Thông báo" },
                ].map((item) => (
                  <button
                    key={item.key}
                    onClick={() => { setConfigTab(item.key); setImportResult(null) }}
                    className={"px-4 py-2 rounded-xl text-sm font-bold transition-all " + (configTab === item.key ? "bg-amber-100 text-amber-700 border border-amber-200" : "text-slate-500 hover:bg-slate-50")}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {configTab !== "delivery-points" && (
                <input
                  ref={importFileRef}
                  type="file"
                  accept=".csv"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) void handleImportFile(file)
                    e.target.value = ""
                  }}
                />
              )}

              {importResult && (
                <div className={`mb-4 rounded-xl border px-4 py-3 text-sm ${importResult.errors.length === 0 ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}>
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-700">
                      {importResult.success > 0 ? `✅ Đã nhập ${importResult.success} dòng thành công` : "⚠️ Không có dòng nào được nhập"}
                      {importResult.errors.length > 0 && `, ${importResult.errors.length} lỗi`}
                    </span>
                    <button onClick={() => setImportResult(null)} className="p-1 hover:bg-slate-100 rounded-lg">
                      <X size={14} />
                    </button>
                  </div>
                  {importResult.errors.length > 0 && (
                    <ul className="mt-2 space-y-0.5 text-xs text-red-600 max-h-40 overflow-y-auto">
                      {importResult.errors.map((e, i) => <li key={i}>• {e}</li>)}
                    </ul>
                  )}
                  {importResult.warnings && importResult.warnings.length > 0 && (
                    <ul className="mt-2 space-y-0.5 text-xs text-amber-700 max-h-40 overflow-y-auto">
                      {importResult.warnings.map((w, i) => <li key={i}>• {w}</li>)}
                    </ul>
                  )}
                </div>
              )}

              {!configLoading && configTab === "categories" && (
                <ListSearch className="mb-3" value={searchOf("categories")} onChange={setSearchOf("categories")} placeholder="Tìm mã, tên nhóm..." shown={searchedInvCategories.length} total={invCategories.length} />
              )}
              {!configLoading && configTab === "items" && (
                <ListSearch className="mb-3" value={searchOf("items")} onChange={setSearchOf("items")} placeholder="Tìm mã, tên, quy cách, nhóm, kho..." shown={searchedInvItems.length} total={invItems.length} />
              )}
              {!configLoading && configTab === "delivery-points" && (
                <ListSearch className="mb-3" value={searchOf("delivery-points")} onChange={setSearchOf("delivery-points")} placeholder="Tìm mã điểm, đội lớn, đội nhỏ..." shown={searchedDeliveryPoints.length} total={deliveryPoints.length} />
              )}
              {!configLoading && configTab === "forest-plots" && (
                <ListSearch className="mb-3" value={searchOf("forest-plots")} onChange={setSearchOf("forest-plots")} placeholder="Tìm mã ngắn, mã đầy đủ, nông trường, đội..." shown={searchedForestPlots.length} total={forestPlots.length} />
              )}

              {configLoading ? (
                <div className="p-8 text-center text-slate-400 text-sm">Đang tải...</div>
              ) : configTab === "warehouses" ? (
                <ResponsiveTableWrapper>
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      {["Mã kho", "Tên kho", "Thủ kho", "Loại kho", "Trạng thái", ""].map((h) => (
                        <th key={h} className="px-4 py-3 text-left text-xs font-bold text-slate-500">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {invWarehouses.length === 0 ? (
                      <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400">Chưa có kho nào</td></tr>
                    ) : invWarehouses.map((row) => (
                      <tr key={row.id} className="row-hover">
                        <td className="px-4 py-3 font-mono font-bold text-emerald-700">{row.code}</td>
                        <td className="px-4 py-3 font-semibold text-slate-800">{row.name}</td>
                        <td className="px-4 py-3 text-slate-500">{row.keeper_name || "—"}</td>
                        <td className="px-4 py-3 text-slate-500">{row.warehouse_type || "—"}</td>
                        <td className="px-4 py-3">
                          <span className={"px-2 py-0.5 rounded-full text-xs font-bold " + (row.is_active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500")}>
                            {row.is_active ? "Đang dùng" : "Tạm dừng"}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {canManageSettings && (
                            <div className="flex items-center gap-1">
                              <button onClick={() => { setConfigError(""); setConfigEditId(row.id); setInvWarehouseForm({ code: row.code, name: row.name, keeper_name: row.keeper_name || "", keeper_user_id: row.keeper_user_id || "", warehouse_type: row.warehouse_type || "", is_active: row.is_active }); setConfigModal("warehouse") }} className="p-1.5 hover:bg-blue-50 text-blue-500 rounded-lg transition-colors"><Edit2 size={13} /></button>
                              <button onClick={() => setConfigDelConfirm({ type: "warehouse", id: row.id, label: row.name })} className="p-1.5 hover:bg-red-50 text-red-400 rounded-lg transition-colors"><Trash2 size={13} /></button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </ResponsiveTableWrapper>
              ) : configTab === "categories" ? (
                <ResponsiveTableWrapper>
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      {["Mã", "Tên nhóm", "Thứ tự", "Số vật tư", "Trạng thái", ""].map((h) => (
                        <th key={h} className="px-4 py-3 text-left text-xs font-bold text-slate-500">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {searchedInvCategories.length === 0 ? (
                      <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400">{invCategories.length > 0 ? noSearchMatchText(searchOf("categories")) : "Chưa có nhóm nào"}</td></tr>
                    ) : searchedInvCategories.map((row) => (
                      <tr key={row.id} className="row-hover">
                        <td className="px-4 py-3 font-mono font-bold text-amber-700">{row.code}</td>
                        <td className="px-4 py-3 font-semibold text-slate-800">{row.name}</td>
                        <td className="px-4 py-3 text-slate-500">{row.sort_order}</td>
                        <td className="px-4 py-3 text-slate-700 font-bold">{row.itemCount}</td>
                        <td className="px-4 py-3">
                          <span className={"px-2 py-0.5 rounded-full text-xs font-bold " + (row.is_active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500")}>
                            {row.is_active ? "Đang dùng" : "Tạm dừng"}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {canManageSettings && (
                            <div className="flex items-center gap-1">
                              <button onClick={() => { setConfigError(""); setConfigEditId(row.id); setInvCategoryForm({ code: row.code, name: row.name, sort_order: String(row.sort_order), is_active: row.is_active }); setConfigModal("category") }} className="p-1.5 hover:bg-blue-50 text-blue-500 rounded-lg transition-colors"><Edit2 size={13} /></button>
                              <button onClick={() => setConfigDelConfirm({ type: "category", id: row.id, label: row.name })} className="p-1.5 hover:bg-red-50 text-red-400 rounded-lg transition-colors"><Trash2 size={13} /></button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </ResponsiveTableWrapper>
              ) : configTab === "items" ? (
                <ResponsiveTableWrapper>
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      {["Mã", "Tên vật tư", "Nhóm", "Kho chứa", "Lô/Hạn", "Min-Max", "Đơn giá", ""].map((h) => (
                        <th key={h} className="px-4 py-3 text-left text-xs font-bold text-slate-500">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {searchedInvItems.length === 0 ? (
                      <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">{invItems.length > 0 ? noSearchMatchText(searchOf("items")) : "Chưa có vật tư nào"}</td></tr>
                    ) : searchedInvItems.map((row) => (
                      <tr key={row.id} className="row-hover">
                        <td className="px-4 py-3 font-mono font-bold text-emerald-700">{row.code}</td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-800">{row.name}</div>
                          <div className="text-xs text-slate-400">
                            {row.unit}{row.specification ? ` · ${row.specification}` : ""}
                            {row.cas_no ? ` · CAS ${row.cas_no}` : ""}
                            {row.msds_url && (
                              <a href={row.msds_url} target="_blank" rel="noreferrer" className="ml-1.5 font-bold text-emerald-700 hover:underline">MSDS</a>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-500">{row.categoryName}</td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            {row.warehouseCodes.map((w) => <span key={w} className="px-1.5 py-0.5 bg-slate-100 rounded-full text-xs font-bold text-slate-600">{w}</span>)}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex gap-1">
                            {row.manages_lot && <span className="px-1.5 py-0.5 bg-blue-100 rounded-full text-xs font-bold text-blue-700">Lô</span>}
                            {row.manages_expiry && <span className="px-1.5 py-0.5 bg-violet-100 rounded-full text-xs font-bold text-violet-700">Hạn</span>}
                            {row.uses_shared_oil_stock && <span className="px-1.5 py-0.5 bg-amber-100 rounded-full text-xs font-bold text-amber-700 whitespace-nowrap">Bồn dầu</span>}
                            {!row.manages_lot && !row.manages_expiry && !row.uses_shared_oil_stock && <span className="px-1.5 py-0.5 bg-slate-100 rounded-full text-xs font-bold text-slate-500">Thường</span>}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-600 text-xs">{row.min_stock.toLocaleString("vi-VN")} – {row.max_stock.toLocaleString("vi-VN")}</td>
                        <td className="px-4 py-3 text-slate-700 text-xs font-semibold">
                          {row.don_gia > 0 ? `${currencySymbol(row.loai_tien)} ${row.don_gia.toLocaleString("vi-VN")}` : <span className="text-rose-500">Chưa có giá</span>}
                        </td>
                        <td className="px-4 py-3">
                          {canManageSettings && (
                            <div className="flex items-center gap-1">
                              <button onClick={() => { setConfigError(""); setConfigEditId(row.id); setInvItemForm({ category_id: row.category_id || "", code: row.code, name: row.name, unit: row.unit, specification: row.specification || "", cas_no: row.cas_no || "", msds_url: row.msds_url || "", msds_file_name: row.msds_file_name || "", selected_warehouse_ids: row.default_warehouse_ids || [], location_codes: {}, manages_lot: row.manages_lot, manages_expiry: row.manages_expiry, uses_shared_oil_stock: row.uses_shared_oil_stock, min_stock: String(row.min_stock), max_stock: String(row.max_stock), is_active: row.is_active, don_gia: row.don_gia ? String(row.don_gia) : "", loai_tien: row.loai_tien || "USD" }); setInvItemHasMovements(false); setConfigModal("item"); if (factoryId) { void supabase.from("inventory_stock_movements").select("id", { count: "exact", head: true }).eq("item_id", row.id).eq("factory_id", factoryId).then(({ count }) => setInvItemHasMovements((count || 0) > 0)); void supabase.from("inventory_item_warehouse_rules").select("warehouse_id, location_code").eq("item_id", row.id).eq("factory_id", factoryId).then(({ data }) => { if (data) setInvItemForm((prev) => ({ ...prev, location_codes: Object.fromEntries(data.filter((r) => r.location_code).map((r) => [r.warehouse_id as string, (r.location_code as string) || ""])) })) }) } }} className="p-1.5 hover:bg-blue-50 text-blue-500 rounded-lg transition-colors"><Edit2 size={13} /></button>
                              <button onClick={() => setConfigDelConfirm({ type: "item", id: row.id, label: row.name })} className="p-1.5 hover:bg-red-50 text-red-400 rounded-lg transition-colors"><Trash2 size={13} /></button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </ResponsiveTableWrapper>
              ) : configTab === "delivery-points" ? (
                <ResponsiveTableWrapper>
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      {["Mã điểm", "Đội lớn", "Đội nhỏ", "Tọa độ", "Phiên", "Thứ tự", "Trạng thái", ""].map((h) => (
                        <th key={h} className="px-4 py-3 text-left text-xs font-bold text-slate-500">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {searchedDeliveryPoints.length === 0 ? (
                      <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">{deliveryPoints.length > 0 ? noSearchMatchText(searchOf("delivery-points")) : "Chưa có điểm giao nhận nào"}</td></tr>
                    ) : searchedDeliveryPoints.map((row) => (
                      <tr key={row.id} className="row-hover">
                        <td className="px-4 py-3 font-mono font-bold text-emerald-700">{row.ma_lo}</td>
                        <td className="px-4 py-3 text-slate-700 font-semibold">Đội {row.doi}</td>
                        <td className="px-4 py-3">
                          {row.doi_nho
                            ? <span className="font-semibold text-slate-700">{row.doi_nho}</span>
                            : <span className="text-xs text-amber-600">Chưa gán</span>}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-500">{row.lat}, {row.lng}</td>
                        <td className="px-4 py-3 text-xs text-slate-500">
                          A:{row.phien_a.length} · B:{row.phien_b.length} · C:{row.phien_c.length} · D:{row.phien_d.length}
                        </td>
                        <td className="px-4 py-3 text-slate-500">{row.sort_order}</td>
                        <td className="px-4 py-3">
                          <span className={"px-2 py-0.5 rounded-full text-xs font-bold " + (row.is_active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500")}>
                            {row.is_active ? "Đang dùng" : "Tạm dừng"}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {canManageSettings && (
                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => {
                                  setConfigError("")
                                  setConfigEditId(row.id)
                                  setDeliveryPointForm({
                                    ma_lo: row.ma_lo,
                                    doi: String(row.doi),
                                    doi_nho: row.doi_nho || "",
                                    lat: String(row.lat),
                                    lng: String(row.lng),
                                    phien_a: row.phien_a.join(", "),
                                    phien_b: row.phien_b.join(", "),
                                    phien_c: row.phien_c.join(", "),
                                    phien_d: row.phien_d.join(", "),
                                    sort_order: String(row.sort_order),
                                    is_active: row.is_active,
                                  })
                                  setConfigModal("delivery-point")
                                }}
                                className="p-1.5 hover:bg-blue-50 text-blue-500 rounded-lg transition-colors"
                              >
                                <Edit2 size={13} />
                              </button>
                              <button
                                onClick={() => setConfigDelConfirm({ type: "delivery-point", id: row.id, label: row.ma_lo })}
                                className="p-1.5 hover:bg-red-50 text-red-400 rounded-lg transition-colors"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </ResponsiveTableWrapper>
              ) : configTab === "forest-plots" ? (
                <ResponsiveTableWrapper>
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      {["Mã ngắn", "Mã đầy đủ", "Nông trường", "Đội", "Diện tích (ha)", "Trạng thái", ""].map((h) => (
                        <th key={h} className="px-4 py-3 text-left text-xs font-bold text-slate-500">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {searchedForestPlots.length === 0 ? (
                      <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">{forestPlots.length > 0 ? noSearchMatchText(searchOf("forest-plots")) : "Chưa có lô vườn nào. Import GeoJSON hoặc thêm mới."}</td></tr>
                    ) : searchedForestPlots.map((row) => (
                      <tr key={row.id} className="row-hover">
                        <td className="px-4 py-3 font-mono font-bold text-emerald-700">{row.ten}</td>
                        <td className="px-4 py-3 text-xs text-slate-500">{row.ma_lo_full || "—"}</td>
                        <td className="px-4 py-3 text-slate-700">{row.nong_truong || "—"}</td>
                        <td className="px-4 py-3 text-slate-700">{row.doi != null ? `Đội ${row.doi}` : "—"}</td>
                        <td className="px-4 py-3 text-slate-700">{row.dien_tich_ha != null ? row.dien_tich_ha.toFixed(2) : "—"}</td>
                        <td className="px-4 py-3">
                          <span className={"px-2 py-0.5 rounded-full text-xs font-bold " + (row.is_active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500")}>
                            {row.is_active ? "Đang dùng" : "Tạm dừng"}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {canManageSettings && (
                            <div className="flex items-center gap-1">
                              <button
                                onClick={async () => {
                                  setConfigError("")
                                  setConfigEditId(row.id)
                                  setForestPlotForm({
                                    ten: row.ten,
                                    ma_lo_full: row.ma_lo_full || "",
                                    nong_truong: row.nong_truong || "",
                                    doi: row.doi != null ? String(row.doi) : "",
                                    giong: row.giong || "",
                                    dien_tich_ha: row.dien_tich_ha != null ? String(row.dien_tich_ha) : "",
                                    nam_trong: row.nam_trong != null ? String(row.nam_trong) : "",
                                    nam_cao_up: row.nam_cao_up != null ? String(row.nam_cao_up) : "",
                                    is_active: row.is_active,
                                  })
                                  // Load geometry riêng để tránh nặng khi hiển thị list
                                  const { data } = await supabase
                                    .from("forest_plots").select("geometry").eq("id", row.id).single()
                                  setForestPlotGeometry(data?.geometry ?? null)
                                  setConfigModal("forest-plot")
                                }}
                                className="p-1.5 hover:bg-blue-50 text-blue-500 rounded-lg transition-colors"
                              >
                                <Edit2 size={13} />
                              </button>
                              <button
                                onClick={() => setConfigDelConfirm({ type: "forest-plot", id: row.id, label: row.ten })}
                                className="p-1.5 hover:bg-red-50 text-red-400 rounded-lg transition-colors"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </ResponsiveTableWrapper>
              ) : configTab === "quality-targets" ? (
                <QualityTargetsTab factoryId={factoryId} canManage={canManageSettings} />
              ) : configTab === "opening-stock" ? (
                <FinishedProductTab factoryId={factoryId} canManage={canManageSettings} />
              ) : configTab === "latex-line" ? (
                factoryId ? <LatexLineSettingsTab factoryId={factoryId} canManage={canManageSettings} userId={user?.id ?? null} /> : null
              ) : configTab === "export-pallet-types" ? (
                <ExportPalletTypesTab factoryId={factoryId} canManage={canManageSettings} />
              ) : configTab === "product-packaging" ? (
                <ProductPackagingTab factoryId={factoryId} canManage={canManageSettings} />
              ) : configTab === "product-grade" ? (
                <ProductGradeTab factoryId={factoryId} canManage={canManageSettings} />
              ) : configTab === "pallet-components" ? (
                <PalletComponentsTab factoryId={factoryId} canManage={canManageSettings} />
              ) : configTab === "norms" ? (
                <NormsConfig factoryId={factoryId} user={user} />
              ) : configTab === "notifications" ? (
                <NotificationSettingsTab factoryId={factoryId} canManage={canManageSettings} />
              ) : configTab === "shift-assignments" ? (
                <ShiftAssignmentsTab
                  factoryId={factoryId}
                  canManage={canManageSettings}
                  userOptions={activeProfilesForLink.map((p) => ({
                    id: p.id,
                    label: p.full_name ? `${p.full_name} (${p.username})` : p.username,
                  }))}
                />
              ) : null}
            </div>
          </div>

          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-800">
            Ghi nhớ: người dùng vận hành kho sẽ thao tác trong module <span className="font-bold">Quản lý kho</span>, còn thay đổi danh mục và định mức phải đi qua <span className="font-bold">Cài đặt / Cấu hình nhà máy</span>.
          </div>
        </div>
      )}

      {tab === "master-data" && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-2">
            <div className="flex flex-wrap gap-2">
              {[
                { key: "suffixes" as const, label: "Hậu tố lô", icon: Tag },
                { key: "company" as const, label: "Thông tin công ty", icon: Building2 },
                { key: "customers" as const, label: "Khách hàng", icon: ShoppingBag },
                { key: "required-notes" as const, label: "Mã nguồn gốc", icon: FileText },
                { key: "van-ban-types" as const, label: "Loại văn bản", icon: FileText },
              ].map((item) => (
                <button
                  key={item.key}
                  onClick={() => setMasterDataTab(item.key)}
                  className={
                    "flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold transition-all " +
                    (masterDataTab === item.key
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : "text-slate-600 hover:bg-slate-50")
                  }
                >
                  <item.icon size={14} />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </div>

          {masterDataTab === "suffixes" && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-md overflow-hidden">
            <div className="bg-gradient-to-r from-emerald-50 to-teal-50 px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Tag size={16} className="text-emerald-600" />
                <span className="font-extrabold text-slate-700">Hậu tố lô</span>
                <span className="text-xs text-slate-500 ml-1">({suffixes.length} hậu tố)</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs text-slate-400 hidden md:block">Ký tự hậu tố dùng trong mã lô (VD: 01cs/26) và phân loại lô sản phẩm</span>
                {canManageSettings && (
                  <button
                    onClick={openAdd}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all"
                  >
                    <Plus size={13} /> Thêm hậu tố
                  </button>
                )}
              </div>
            </div>

            <div className="p-4">
              {loading ? (
                <div className="p-8 text-center text-slate-400 text-sm">Đang tải...</div>
              ) : suffixes.length === 0 ? (
                <div className="p-8 text-center text-slate-400">
                  <Tag size={32} className="mx-auto mb-2 opacity-30" />
                  <p className="text-sm">Chưa có hậu tố nào</p>
                </div>
              ) : (
                <ResponsiveTableWrapper>
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      {["Mã", "Tên", "Nguồn gốc", "Chứng nhận", "Ví dụ mã lô", ""].map((head) => (
                        <th key={head} className="px-4 py-3 text-left text-xs font-bold text-slate-500 uppercase tracking-wide">
                          {head}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {suffixes.map((item) => (
                      <tr key={item.code} className="row-hover">
                        <td className="px-4 py-3">
                          <span className="font-bold text-emerald-700 font-mono">{item.code}</span>
                          {SYSTEM_CODES.includes(item.code) && (
                            <span className="ml-2 px-1.5 py-0.5 bg-blue-100 text-blue-600 text-[10px] font-bold rounded-full">
                              Hệ thống
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-700 font-medium">{item.name}</td>
                        <td className="px-4 py-3 text-slate-500">{item.nguon || "—"}</td>
                        <td className="px-4 py-3 text-slate-500">{item.chung_nhan || "—"}</td>
                        <td className="px-4 py-3 text-slate-400 font-mono text-xs">{`01${item.code}/26`}</td>
                        <td className="px-4 py-3">
                          {canManageSettings && (
                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => openEdit(item)}
                                className="p-1.5 hover:bg-blue-50 text-blue-500 rounded-lg transition-colors"
                              >
                                <Edit2 size={13} />
                              </button>
                              <button
                                onClick={() => setDelConfirm(item.code)}
                                className="p-1.5 hover:bg-red-50 text-red-400 rounded-lg transition-colors"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </ResponsiveTableWrapper>
              )}
            </div>
          </div>
          )}

          {masterDataTab === "company" && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-md overflow-hidden">
            <div className="bg-gradient-to-r from-violet-50 to-purple-50 px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Building2 size={16} className="text-violet-600" />
                <span className="font-extrabold text-slate-700">Thông tin công ty (EUDR Seller)</span>
              </div>
              {canManageSettings && (
                <button
                  onClick={handleSaveFactory}
                  disabled={savingFactory}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all disabled:opacity-50"
                >
                  <Save size={13} /> {savingFactory ? "Đang lưu..." : "Lưu thông tin"}
                </button>
              )}
            </div>

            <div className="p-5">
              {factoryMsg && (
                <div
                  className={`mb-4 px-4 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-2 ${
                    factoryMsg.ok
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : "bg-red-50 text-red-600 border border-red-200"
                  }`}
                >
                  {factoryMsg.ok ? <Save size={14} /> : <AlertTriangle size={14} />} {factoryMsg.text}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  { label: "Tên công ty (tiếng Anh)", field: "full_name_en", colSpan: true },
                  { label: "Địa chỉ", field: "address_en", colSpan: true },
                  { label: "Người liên hệ", field: "contact_person", colSpan: true },
                  { label: "Email", field: "contact_email", colSpan: true },
                  { label: "Website", field: "website", colSpan: true },
                  { label: "Quốc gia", field: "country_en", colSpan: true },
                  ...(factoryHasKhmerCol ? [{ label: "Tên nhà máy (tiếng Khmer) — dòng 2 tiêu đề ảnh phiếu điều xe", field: "ten_khmer", colSpan: true }] : []),
                ].map(({ label, field, colSpan }) => (
                  <div key={field} className={colSpan ? "col-span-2" : ""}>
                    <label className="text-xs font-bold text-slate-600 block mb-1.5">{label}</label>
                    <input
                      value={factoryInfo[field as keyof FactoryInfo]}
                      onChange={(e) => setFactoryInfo((prev) => ({ ...prev, [field]: e.target.value }))}
                      disabled={!canManageSettings}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-violet-500 disabled:bg-slate-50 disabled:text-slate-400"
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
          )}


          {masterDataTab === "company" && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-md overflow-hidden mt-4">
            <div className="bg-gradient-to-r from-teal-50 to-cyan-50 px-6 py-4 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Scale size={16} className="text-teal-600" />
                <span className="font-extrabold text-slate-700">Tỷ giá quy đổi USD</span>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Dùng để quy đổi tổng giá trị Báo cáo công tác bảo trì theo kỳ (F07) và ngưỡng phân loại Sửa chữa Lớn/Nhỏ (&gt;200 USD) trong module Bảo trì. Để trống = dùng mặc định 1USD=25.000VND, 1USD=4.100KHR.
              </p>
            </div>
            <div className="p-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  { label: "1 USD = ? VND", field: "ty_gia_usd_vnd" as const, placeholder: "Vd: 25000" },
                  { label: "1 USD = ? Riel (KHR)", field: "ty_gia_usd_khr" as const, placeholder: "Vd: 4100" },
                ].map(({ label, field, placeholder }) => (
                  <div key={field}>
                    <label className="text-xs font-bold text-slate-600 block mb-1.5">{label}</label>
                    <input
                      type="number"
                      min={0}
                      value={factoryInfo[field]}
                      onChange={(e) => setFactoryInfo((prev) => ({ ...prev, [field]: e.target.value }))}
                      disabled={!canManageSettings}
                      placeholder={placeholder}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-teal-500 disabled:bg-slate-50 disabled:text-slate-400"
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
          )}

          {masterDataTab === "customers" && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-md overflow-hidden">
            <div className="bg-gradient-to-r from-blue-50 to-cyan-50 px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShoppingBag size={16} className="text-blue-600" />
                <span className="font-extrabold text-slate-700">Khách hàng</span>
                <span className="text-xs text-slate-400 ml-1">({customers.length} khách hàng)</span>
              </div>
              {canManageSettings && (
                <button
                  onClick={() => {
                    setCustomerEditId(null)
                    setCustomerForm({ ma_kh: "", ten_kh_en: "", email: "", dia_chi: "", quoc_gia: "", nguoi_lien_he: "" })
                    setCustomerError("")
                    setCustomerModal("add")
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all"
                >
                  <Plus size={13} /> Thêm khách hàng
                </button>
              )}
            </div>

            <div className="overflow-hidden">
              {!customerLoading && customers.length > 0 && (
                <ListSearch className="px-4 pt-4 pb-3" value={searchOf("customers")} onChange={setSearchOf("customers")} placeholder="Tìm mã KH, tên, email, địa chỉ..." shown={searchedCustomers.length} total={customers.length} />
              )}
              {customerLoading ? (
                <div className="p-8 text-center text-slate-400 text-sm">Đang tải...</div>
              ) : customers.length === 0 ? (
                <div className="p-8 text-center text-slate-400">
                  <ShoppingBag size={32} className="mx-auto mb-2 opacity-30" />
                  <p className="text-sm">Chưa có khách hàng nào</p>
                </div>
              ) : (
                <ResponsiveTableWrapper className="rounded-none border-0 shadow-none">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      {["Mã KH", "Tên khách hàng", "Email", "Địa chỉ", ""].map((h) => (
                        <th key={h} className="px-4 py-3 text-left text-xs font-bold text-slate-500 uppercase tracking-wide">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {searchedCustomers.length === 0 && (
                      <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">{noSearchMatchText(searchOf("customers"))}</td></tr>
                    )}
                    {searchedCustomers.map((c) => (
                      <React.Fragment key={c.id}>
                        <tr
                          className={"row-hover cursor-pointer " + (expandedCustomerId === c.id ? "bg-blue-50" : "")}
                          onClick={() => setExpandedCustomerId(expandedCustomerId === c.id ? null : c.id)}
                        >
                          <td className="px-4 py-3 font-mono font-bold text-blue-700">{c.ma_kh || "—"}</td>
                          <td className="px-4 py-3 font-semibold text-slate-800">{c.ten_kh_en || "—"}</td>
                          <td className="px-4 py-3 text-slate-500">{c.email || "—"}</td>
                          <td className="px-4 py-3 text-slate-500 max-w-xs truncate">{c.dia_chi || "—"}</td>
                          <td className="px-4 py-3">
                            {canManageSettings && (
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setCustomerEditId(c.id)
                                    setCustomerForm({ ma_kh: c.ma_kh || "", ten_kh_en: c.ten_kh_en || "", email: c.email || "", dia_chi: c.dia_chi || "", quoc_gia: c.quoc_gia || "", nguoi_lien_he: c.nguoi_lien_he || "" })
                                    setCustomerError("")
                                    setCustomerModal("edit")
                                  }}
                                  className="p-1.5 hover:bg-blue-50 text-blue-500 rounded-lg transition-colors"
                                >
                                  <Edit2 size={13} />
                                </button>
                                <button
                                  onClick={(e) => { e.stopPropagation(); setCustomerDelConfirm({ id: c.id, label: c.ten_kh_en || c.ma_kh || "khách hàng" }) }}
                                  className="p-1.5 hover:bg-red-50 text-red-400 rounded-lg transition-colors"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                        {expandedCustomerId === c.id && (
                          <tr>
                            <td colSpan={5} className="px-6 py-4 bg-blue-50 border-b border-blue-100">
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                                <div><span className="font-bold text-slate-600">Mã KH: </span><span className="text-slate-800">{c.ma_kh || "—"}</span></div>
                                <div><span className="font-bold text-slate-600">Tên: </span><span className="text-slate-800">{c.ten_kh_en || "—"}</span></div>
                                <div><span className="font-bold text-slate-600">Email: </span><span className="text-slate-800">{c.email || "—"}</span></div>
                                <div><span className="font-bold text-slate-600">Quốc gia: </span><span className="text-slate-800">{c.quoc_gia || "—"}</span></div>
                                <div><span className="font-bold text-slate-600">Người liên hệ: </span><span className="text-slate-800">{c.nguoi_lien_he || "—"}</span></div>
                                <div className="col-span-2"><span className="font-bold text-slate-600">Địa chỉ: </span><span className="text-slate-800">{c.dia_chi || "—"}</span></div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
                </ResponsiveTableWrapper>
              )}
            </div>
          </div>
          )}

          {masterDataTab === "required-notes" && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-md overflow-hidden">
            <div className="bg-gradient-to-r from-amber-50 to-orange-50 px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Tag size={16} className="text-amber-600" />
                <span className="font-extrabold text-slate-700">Mã nguồn gốc</span>
                <span className="text-xs text-slate-400 ml-1">({requiredNotes.length} mã)</span>
              </div>
              {canManageSettings && (
                <button
                  onClick={() => {
                    setRequiredNoteEditId(null)
                    setRequiredNoteForm({ content: "", sort_order: String(requiredNotes.length + 1), is_active: true, mo_ta: "" })
                    setRequiredNoteError("")
                    setRequiredNoteModal("add")
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all"
                >
                  <Plus size={13} /> Thêm ghi chú
                </button>
              )}
            </div>

            <div className="p-4">
              {!requiredNotesLoading && requiredNotes.length > 0 && (
                <ListSearch className="mb-3" value={searchOf("required-notes")} onChange={setSearchOf("required-notes")} placeholder="Tìm mã nguồn gốc, mô tả..." shown={searchedRequiredNotes.length} total={requiredNotes.length} />
              )}
              {requiredNotesLoading ? (
                <div className="p-8 text-center text-slate-400 text-sm">Đang tải...</div>
              ) : requiredNotes.length === 0 ? (
                <div className="p-8 text-center text-slate-400">
                  <Tag size={32} className="mx-auto mb-2 opacity-30 text-amber-500" />
                  <p className="text-sm">Chưa có mã nguồn gốc nào</p>
                </div>
              ) : (
                <ResponsiveTableWrapper>
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      {["Mã nguồn gốc", "Mô tả / Ý nghĩa", "Thứ tự", "Trạng thái", ""].map((head) => (
                        <th key={head} className="px-4 py-3 text-left text-xs font-bold text-slate-500 uppercase tracking-wide">
                          {head}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {searchedRequiredNotes.length === 0 && (
                      <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">{noSearchMatchText(searchOf("required-notes"))}</td></tr>
                    )}
                    {searchedRequiredNotes.map((item) => (
                      <tr key={item.id} className="row-hover">
                        <td className="px-4 py-3 font-medium">
                          <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 font-bold font-mono text-xs">
                            {item.content}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {item.mo_ta || <span className="text-slate-300 italic">—</span>}
                        </td>
                        <td className="px-4 py-3 text-slate-500">{item.sort_order}</td>
                        <td className="px-4 py-3">
                          <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${item.is_active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
                            {item.is_active ? "Đang dùng" : "Ẩn"}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {canManageSettings && (
                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => {
                                  setRequiredNoteEditId(item.id)
                                  setRequiredNoteForm({ content: item.content, sort_order: String(item.sort_order), is_active: item.is_active, mo_ta: item.mo_ta || "" })
                                  setRequiredNoteError("")
                                  setRequiredNoteModal("edit")
                                }}
                                className="p-1.5 hover:bg-blue-50 text-blue-500 rounded-lg transition-colors"
                              >
                                <Edit2 size={13} />
                              </button>
                              <button
                                onClick={() => setRequiredNoteDelConfirm({ id: item.id, label: item.content })}
                                className="p-1.5 hover:bg-red-50 text-red-400 rounded-lg transition-colors"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </ResponsiveTableWrapper>
              )}
            </div>
          </div>
          )}

          {masterDataTab === "van-ban-types" && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-md overflow-hidden">
            <div className="bg-gradient-to-r from-blue-50 to-indigo-50 px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileText size={16} className="text-blue-600" />
                <span className="font-extrabold text-slate-700">Loại văn bản</span>
                <span className="text-xs text-slate-400 ml-1">({vanBanTypes.length} loại)</span>
              </div>
              {canManageSettings && (
                <button
                  onClick={() => {
                    setVbtEditId(null)
                    setVbtForm({ code: "", name: "", ky_hieu: "", sort_order: String(vanBanTypes.length + 1), is_active: true })
                    setVbtError("")
                    setVbtModal("add")
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all"
                >
                  <Plus size={13} /> Thêm loại
                </button>
              )}
            </div>

            <div className="p-4">
              {vbtLoading ? (
                <div className="p-8 text-center text-slate-400 text-sm">Đang tải...</div>
              ) : vanBanTypes.length === 0 ? (
                <div className="p-8 text-center text-slate-400">
                  <FileText size={32} className="mx-auto mb-2 opacity-30" />
                  <p className="text-sm">Chưa có loại văn bản nào</p>
                </div>
              ) : (
                <ResponsiveTableWrapper>
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      {["Mã loại", "Tên loại", "Ký hiệu mã", "Thứ tự", "Trạng thái", ""].map((head) => (
                        <th key={head} className="px-4 py-3 text-left text-xs font-bold text-slate-500 uppercase tracking-wide">
                          {head}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {vanBanTypes.map((item) => (
                      <tr key={item.id} className="row-hover">
                        <td className="px-4 py-3 font-mono font-bold text-slate-700">{item.code}</td>
                        <td className="px-4 py-3 text-slate-700 font-medium">{item.name}</td>
                        <td className="px-4 py-3 font-mono text-slate-600">{item.ky_hieu}</td>
                        <td className="px-4 py-3 text-slate-500">{item.sort_order}</td>
                        <td className="px-4 py-3">
                          <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${item.is_active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
                            {item.is_active ? "Đang dùng" : "Ẩn"}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {canManageSettings && (
                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => {
                                  setVbtEditId(item.id)
                                  setVbtForm({ code: item.code, name: item.name, ky_hieu: item.ky_hieu, sort_order: String(item.sort_order), is_active: item.is_active })
                                  setVbtError("")
                                  setVbtModal("edit")
                                }}
                                className="p-1.5 hover:bg-blue-50 text-blue-500 rounded-lg transition-colors"
                              >
                                <Edit2 size={13} />
                              </button>
                              <button
                                onClick={() => setVbtDelConfirm({ id: item.id, label: `${item.code} — ${item.name}` })}
                                className="p-1.5 hover:bg-red-50 text-red-400 rounded-lg transition-colors"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </ResponsiveTableWrapper>
              )}
              {vbtError && !vbtModal && (
                <div className="mt-3 flex items-center gap-2 px-4 py-2 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm">
                  <AlertTriangle size={14} />
                  {vbtError}
                </div>
              )}
            </div>
          </div>
          )}
        </div>
      )}


      {tab === "maintenance" && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-md overflow-hidden">
            <div className="bg-gradient-to-r from-orange-50 to-amber-50 px-6 py-4 border-b border-slate-200 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <Wrench size={16} className="text-orange-600" />
                <span className="font-extrabold text-slate-700">Bảo trì</span>
              </div>
              {canManageSettings && (
                <div className="flex flex-wrap items-center gap-2">
                  {maintTab === "vehicles" && (
                    <button
                      onClick={() => { setConfigEditId(null); setConfigError(""); setDispatchDriverForm(emptyDispatchDriverForm()); setConfigModal("driver") }}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold rounded-xl transition-all"
                    >
                      <Plus size={13} /> Thêm tài xế
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setMaintEditId(null); setMaintError("")
                      if (maintTab === "assets") { setAssetForm({ ma_tb: "", ten_tb: "", bo_phan: "Mủ tạp", loai: "may_moc", nam_sd: "", bien_so: "", mo_ta: "", trang_thai: "active" }); setMaintModal("asset") }
                      else if (maintTab === "staff") openNewStaffModal()
                      else if (maintTab === "vehicles") { setConfigEditId(null); setConfigError(""); setDispatchVehicleForm(emptyDispatchVehicleForm(String((dispatchVehicles.length > 0 ? Math.max(...dispatchVehicles.map(v => v.sort_order || 0)) + 1 : 1)))); setConfigModal("vehicle") }
                      else { setExtMatForm(emptyExtMaterialForm()); setMaintModal("ext-mat") }
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all"
                  >
                    <Plus size={13} /> {maintTab === "vehicles" ? "Thêm xe" : "Thêm mới"}
                  </button>
                </div>
              )}
            </div>

            <div className="p-4">
              <div className="flex gap-2 mb-4 flex-wrap">
                {(["assets", "staff", "vehicles", "ext-materials"] as const).map((key) => (
                  <button
                    key={key}
                    onClick={() => setMaintTab(key)}
                    className={"flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold transition-all " + (maintTab === key ? "bg-orange-100 text-orange-700 border border-orange-200" : "text-slate-500 hover:bg-slate-50")}
                  >
                    {key === "assets" ? <><Car size={13} /> Thiết bị</> : key === "staff" ? <><UserCog size={13} /> Nhân sự</> : key === "vehicles" ? <><Car size={13} /> Xe &amp; Tài xế</> : <><ShoppingBag size={13} /> Vật tư ngoài</>}
                  </button>
                ))}
              </div>

              {maintLoading ? (
                <div className="p-8 text-center text-slate-400 text-sm">Đang tải...</div>
              ) : maintTab === "assets" ? (
                <>
                <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                  <ListSearch value={searchOf("assets")} onChange={setSearchOf("assets")} placeholder="Tìm mã, tên thiết bị, năm SD..." shown={searchedMaintAssets.length} total={maintAssets.length} />
                  <select
                    value={assetBoPhanFilter}
                    onChange={(e) => setAssetBoPhanFilter(e.target.value)}
                    aria-label="Lọc theo bộ phận"
                    className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-slate-400 sm:w-48"
                  >
                    <option value="">Tất cả bộ phận</option>
                    {assetBoPhanOptions.map((bp) => <option key={bp} value={bp}>{bp}</option>)}
                  </select>
                  <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
                    {selectedAssetIds.size > 0 && (
                      <>
                        <span className="text-xs font-bold text-slate-600">Đã chọn {selectedAssetIds.size}</span>
                        <button type="button" onClick={() => setSelectedAssetIds(new Set())} className="text-xs font-bold text-slate-500 hover:underline">Bỏ chọn</button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => void printAssetLabels()}
                      disabled={selectedAssetIds.size === 0 || assetLabelPrinting}
                      title={selectedAssetIds.size === 0 ? "Tick chọn thiết bị cần in tem" : "Tải PDF tem QR (A4, 20 tem/trang)"}
                      className="flex items-center gap-1.5 rounded-xl bg-brand-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm transition-all hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Printer size={13} /> {assetLabelPrinting ? "Đang tạo PDF..." : `In tem QR (${selectedAssetIds.size})`}
                    </button>
                  </div>
                </div>
                {assetLabelError && (
                  <p className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">{assetLabelError}</p>
                )}
                <ResponsiveTableWrapper>
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="w-10 px-4 py-3 text-left">
                        <input
                          type="checkbox"
                          checked={allShownAssetsSelected}
                          onChange={toggleAllShownAssets}
                          disabled={searchedMaintAssets.length === 0}
                          aria-label="Chọn tất cả thiết bị đang hiện"
                          title="Chọn/bỏ chọn tất cả thiết bị đang hiện"
                          className="h-4 w-4 accent-brand-600"
                        />
                      </th>
                      {["Mã TB", "Tên thiết bị", "Bộ phận", "Loại", "Năm SD", "Trạng thái", ""].map((h) => (
                        <th key={h} className="px-4 py-3 text-left text-xs font-bold text-slate-500 uppercase tracking-wide">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {searchedMaintAssets.length === 0 ? (
                      <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">{maintAssets.length > 0 ? (searchOf("assets").trim() ? noSearchMatchText(searchOf("assets")) : "Không có thiết bị thuộc bộ phận này") : "Chưa có thiết bị nào"}</td></tr>
                    ) : searchedMaintAssets.map((a) => (
                      <tr key={a.id} className={"row-hover " + (selectedAssetIds.has(a.id) ? "bg-brand-50" : "")}>
                        <td className="px-4 py-3">
                          <input
                            type="checkbox"
                            checked={selectedAssetIds.has(a.id)}
                            onChange={() => toggleAssetSelected(a.id)}
                            aria-label={`Chọn ${a.ma_tb}`}
                            className="h-4 w-4 accent-brand-600"
                          />
                        </td>
                        <td className="px-4 py-3 font-mono text-xs font-bold text-slate-700">{a.ma_tb}</td>
                        <td className="px-4 py-3 font-medium text-slate-700">{a.ten_tb}</td>
                        <td className="px-4 py-3 text-slate-500">{a.bo_phan}</td>
                        <td className="px-4 py-3 text-slate-500">{a.loai === "xe" ? "Xe" : "Máy móc"}</td>
                        <td className="px-4 py-3 text-slate-400 text-xs">{a.nam_sd || "—"}</td>
                        <td className="px-4 py-3">
                          <span className={"px-2 py-0.5 rounded-full text-xs font-bold " + (a.trang_thai === "active" ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500")}>{a.trang_thai === "active" ? "Đang dùng" : "Ngừng"}</span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1">
                            <button onClick={() => setAssetQr({ id: a.id, ma_tb: a.ma_tb, ten_tb: a.ten_tb })} title="QR tra cứu thiết bị" aria-label="QR tra cứu thiết bị" className="p-1.5 hover:bg-slate-100 text-slate-600 rounded-lg transition-colors"><QrCode size={13} /></button>
                          {canManageSettings && (
                            <>
                              <button onClick={() => { setMaintEditId(a.id); setMaintError(""); setAssetForm({ ma_tb: a.ma_tb, ten_tb: a.ten_tb, bo_phan: a.bo_phan, loai: a.loai, nam_sd: a.nam_sd || "", bien_so: a.bien_so || "", mo_ta: a.mo_ta || "", trang_thai: a.trang_thai }); setMaintModal("asset") }} className="p-1.5 hover:bg-blue-50 text-blue-500 rounded-lg transition-colors"><Edit2 size={13} /></button>
                              <button onClick={() => setMaintDelConfirm({ type: "asset", id: a.id, label: a.ten_tb })} className="p-1.5 hover:bg-red-50 text-red-400 rounded-lg transition-colors"><Trash2 size={13} /></button>
                            </>
                          )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </ResponsiveTableWrapper>
                </>
              ) : maintTab === "vehicles" ? (
                <>
                <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                  <ListSearch value={searchOf("vehicles")} onChange={setSearchOf("vehicles")} placeholder="Tìm mã xe, tên, biển số, tài xế..." shown={searchedDispatchVehicles.length} total={dispatchVehicles.length} />
                  <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
                    {selectedVehicleQrIds.size > 0 && (
                      <>
                        <span className="text-xs font-bold text-slate-600">Đã chọn {selectedVehicleQrIds.size}</span>
                        <button type="button" onClick={() => setSelectedVehicleQrIds(new Set())} className="text-xs font-bold text-slate-500 hover:underline">Bỏ chọn</button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => void printVehicleLabels()}
                      disabled={selectedVehicleQrIds.size === 0 || vehicleLabelPrinting}
                      title={selectedVehicleQrIds.size === 0 ? "Tick chọn xe cần in tem" : "Tải PDF tem QR (A4, 20 tem/trang)"}
                      className="flex items-center gap-1.5 rounded-xl bg-brand-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm transition-all hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Printer size={13} /> {vehicleLabelPrinting ? "Đang tạo PDF..." : `In tem QR (${selectedVehicleQrIds.size})`}
                    </button>
                  </div>
                </div>
                {vehicleLabelError && (
                  <p className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">{vehicleLabelError}</p>
                )}
                <ResponsiveTableWrapper>
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="w-10 px-4 py-3 text-left">
                        <input
                          type="checkbox"
                          checked={allShownVehiclesSelected}
                          onChange={toggleAllShownVehicles}
                          disabled={searchedDispatchVehicles.length === 0}
                          aria-label="Chọn tất cả xe đang hiện"
                          title="Chọn/bỏ chọn tất cả xe đang hiện"
                          className="h-4 w-4 accent-brand-600"
                        />
                      </th>
                      {["Mã xe", "Tên xe", "Loại", "Biển số", "Tài xế chính", "Trạng thái", ""].map((h) => (
                        <th key={h} className="px-4 py-3 text-left text-xs font-bold text-slate-500 uppercase tracking-wide">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {searchedDispatchVehicles.length === 0 ? (
                      <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">{dispatchVehicles.length > 0 ? noSearchMatchText(searchOf("vehicles")) : "Chưa có xe nào"}</td></tr>
                    ) : searchedDispatchVehicles.map((v) => (
                      <tr key={v.id} className={"row-hover " + (selectedVehicleQrIds.has(v.id) ? "bg-brand-50" : "")}>
                        <td className="px-4 py-3">
                          <input
                            type="checkbox"
                            checked={selectedVehicleQrIds.has(v.id)}
                            onChange={() => toggleVehicleQrSelected(v.id)}
                            aria-label={`Chọn xe ${v.code}`}
                            className="h-4 w-4 accent-brand-600"
                          />
                        </td>
                        <td className="px-4 py-3 font-mono font-bold text-orange-700">{v.code}</td>
                        <td className="px-4 py-3 font-medium text-slate-700">{v.name}</td>
                        <td className="px-4 py-3 text-slate-500 text-xs">{v.vehicle_type || "—"}</td>
                        <td className="px-4 py-3 text-slate-500 text-xs">{v.plate_number || "—"}</td>
                        <td className="px-4 py-3 text-slate-600 text-sm">
                          {v.current_driver_name || <span className="text-slate-300">—</span>}
                          {(() => {
                            const names = dispatchSecondaryDrivers
                              .filter((r) => r.vehicle_id === v.id && r.is_current)
                              .map((r) => dispatchDrivers.find((d) => d.id === r.driver_id)?.name)
                              .filter(Boolean)
                            return names.length ? <div className="text-xs text-slate-400">Phụ: {names.join(", ")}</div> : null
                          })()}
                        </td>
                        <td className="px-4 py-3">
                          <span className={"px-2 py-0.5 rounded-full text-xs font-bold " + (v.is_active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500")}>{v.is_active ? "Hoạt động" : "Ngừng"}</span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1">
                          <button onClick={() => setAssetQr({ kind: "vehicle", id: v.id, ma_tb: v.code, ten_tb: v.name || v.code })} title="QR tra cứu xe" aria-label="QR tra cứu xe" className="p-1.5 hover:bg-slate-100 text-slate-600 rounded-lg transition-colors"><QrCode size={13} /></button>
                          {canManageSettings && (
                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => {
                                  setConfigEditId(v.id); setConfigError("")
                                  const cur = dispatchVehicleAssignments.find(a => a.vehicle_id === v.id && a.is_current)
                                  setDispatchVehicleForm({ code: v.code, name: v.name, vehicle_type: v.vehicle_type || "", plate_number: v.plate_number || "", sort_order: String(v.sort_order ?? 0), is_active: v.is_active, primary_driver_id: cur?.driver_id || "", effective_from: cur?.effective_from || getFactoryTodayISO(), note: "", secondary_driver_ids: dispatchSecondaryDrivers.filter((r) => r.vehicle_id === v.id && r.is_current).map((r) => r.driver_id) })
                                  setConfigModal("vehicle")
                                }}
                                className="p-1.5 hover:bg-blue-50 text-blue-500 rounded-lg transition-colors"
                              ><Edit2 size={13} /></button>
                              <button
                                onClick={() => setConfigDelConfirm({ type: "vehicle", id: v.id, label: v.name })}
                                className="p-1.5 hover:bg-red-50 text-red-400 rounded-lg transition-colors"
                              ><Trash2 size={13} /></button>
                              <button
                                onClick={() => setAssignmentHistoryVehicleId(assignmentHistoryVehicleId === v.id ? null : v.id)}
                                className="p-1.5 hover:bg-orange-50 text-orange-400 rounded-lg transition-colors text-xs font-bold"
                                title="Lịch sử tài xế"
                              ><UserCog size={13} /></button>
                            </div>
                          )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </ResponsiveTableWrapper>
                <div className="border-t border-slate-200 mt-2 pt-4">
                  <div className="flex flex-wrap items-center gap-2 mb-3">
                    <h3 className="text-sm font-extrabold text-slate-700">Danh sách tài xế</h3>
                    <span className="text-xs text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">{dispatchDrivers.length} tài xế</span>
                    <ListSearch className="w-full sm:ml-auto sm:w-auto" value={searchOf("drivers")} onChange={setSearchOf("drivers")} placeholder="Tìm mã, tên, điện thoại, hạng bằng..." shown={searchedDispatchDrivers.length} total={dispatchDrivers.length} />
                  </div>
                  <ResponsiveTableWrapper>
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        {["Mã", "Tên tài xế", "Điện thoại", "Hạng bằng", "Hết hạn", "Trạng thái", ""].map((h) => (
                          <th key={h} className="px-4 py-2.5 text-left text-xs font-bold text-slate-500 uppercase tracking-wide">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {searchedDispatchDrivers.length === 0 ? (
                        <tr><td colSpan={7} className="px-4 py-6 text-center text-slate-400">{dispatchDrivers.length > 0 ? noSearchMatchText(searchOf("drivers")) : "Chưa có tài xế nào"}</td></tr>
                      ) : searchedDispatchDrivers.map((d) => (
                        <tr key={d.id} className="row-hover">
                          <td className="px-4 py-2.5 font-mono text-xs text-slate-500">{d.code || "—"}</td>
                          <td className="px-4 py-2.5 font-medium text-slate-700">{d.name}</td>
                          <td className="px-4 py-2.5 text-slate-500 text-xs">{d.phone || "—"}</td>
                          <td className="px-4 py-2.5 text-slate-500 text-xs">{d.license_class || "—"}</td>
                          <td className="px-4 py-2.5 text-xs">{d.license_expiry ? <span className={new Date(d.license_expiry) < new Date() ? "text-red-600 font-bold" : "text-slate-500"}>{d.license_expiry}</span> : <span className="text-slate-300">—</span>}</td>
                          <td className="px-4 py-2.5">
                            <span className={"px-2 py-0.5 rounded-full text-xs font-bold " + (d.is_active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500")}>{d.is_active ? "Đang dùng" : "Ngừng"}</span>
                          </td>
                          <td className="px-4 py-2.5">
                            {canManageSettings && (
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={() => {
                                    setConfigEditId(d.id); setConfigError("")
                                    setDispatchDriverForm({ code: d.code || "", name: d.name, phone: d.phone || "", license_number: d.license_number || "", license_class: d.license_class || "", license_expiry: d.license_expiry || "", id_number: d.id_number || "", notes: d.notes || "", is_active: d.is_active, staff_id: d.staff_id || "" })
                                    setConfigModal("driver")
                                  }}
                                  className="p-1.5 hover:bg-blue-50 text-blue-500 rounded-lg transition-colors"
                                ><Edit2 size={13} /></button>
                                <button
                                  onClick={() => setConfigDelConfirm({ type: "driver", id: d.id, label: d.name })}
                                  className="p-1.5 hover:bg-red-50 text-red-400 rounded-lg transition-colors"
                                ><Trash2 size={13} /></button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </ResponsiveTableWrapper>
                </div>
                </>
              ) : maintTab === "staff" ? (
                <>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  {([
                    { key: "all", label: "Tất cả nhân sự" },
                    { key: "maintenance", label: "Nhân sự bảo trì" },
                    { key: "unlinked", label: "Chưa liên kết" },
                  ] as const).map((filter) => (
                    <button
                      key={filter.key}
                      onClick={() => setStaffViewFilter(filter.key)}
                      className={"rounded-full px-3 py-1.5 text-xs font-bold transition-all " + (staffViewFilter === filter.key ? "bg-sky-100 text-sky-700 border border-sky-200" : "text-slate-500 hover:bg-slate-100")}
                    >
                      {filter.label}
                    </button>
                  ))}
                  <ListSearch
                    className="w-full sm:ml-auto sm:w-auto"
                    value={searchOf("staff")}
                    onChange={setSearchOf("staff")}
                    placeholder="Tìm tên, tài khoản, phòng ban, chức vụ..."
                    shown={searchedMaintStaff.length}
                    total={filteredMaintStaff.length}
                  />
                </div>
                <ResponsiveTableWrapper>
                <table className="enterprise-table dense min-w-[960px]">
                  <thead>
                    <tr>
                      {["Tên", "Tài khoản", "Phòng ban", "Nhóm", "Chức vụ", "Giới tính", "Trạng thái", ""].map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {searchedMaintStaff.length === 0 ? (
                      <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">{searchOf("staff").trim() && filteredMaintStaff.length > 0 ? noSearchMatchText(searchOf("staff")) : "Chưa có nhân sự phù hợp"}</td></tr>
                    ) : searchedMaintStaff.map((s) => (
                      <tr key={s.id} className="row-hover">
                        <td className="px-4 py-3 font-medium text-slate-700">{s.ten}</td>
                        <td className="px-4 py-3 text-slate-500">{s.profile_id ? (activeProfilesForLink.find((profile) => profile.id === s.profile_id)?.username || "Đã liên kết") : "—"}</td>
                        <td className="px-4 py-3 text-slate-600">{s.phong_ban || "—"}</td>
                        <td className="px-4 py-3 text-slate-500">{s.group_names.join(", ") || "—"}</td>
                          <td className="px-4 py-3 text-slate-500">
                          <div>{s.chuc_vu || "—"}</div>
                          {s.chuc_vu_chinh_quyen || s.chuc_vu_kim_nhiem ? (
                            <div className="text-[11px] text-slate-400">
                              {[s.chuc_vu_chinh_quyen ? `Chính quyền: ${s.chuc_vu_chinh_quyen}` : "", s.chuc_vu_kim_nhiem ? `Kiêm nhiệm: ${s.chuc_vu_kim_nhiem}` : ""].filter(Boolean).join(" · ")}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-slate-500">{s.gioi_tinh || "—"}</td>
                        <td className="px-4 py-3">
                          <span className={"px-2 py-0.5 rounded-full text-xs font-bold " + (s.active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500")}>{s.active ? "Đang làm" : "Ngừng"}</span>
                        </td>
                        <td className="px-4 py-3">
                          {canManageSettings && (
                            <div className="flex items-center gap-1">
                              <button onClick={() => openEditStaffModal(s)} className="p-1.5 hover:bg-blue-50 text-blue-500 rounded-lg transition-colors"><Edit2 size={13} /></button>
                              <button onClick={() => setMaintDelConfirm({ type: "staff", id: s.id, label: s.ten })} className="p-1.5 hover:bg-red-50 text-red-400 rounded-lg transition-colors"><Trash2 size={13} /></button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </ResponsiveTableWrapper>
                </>
              ) : (
                <>
                <ListSearch className="mb-3" value={searchOf("ext-materials")} onChange={setSearchOf("ext-materials")} placeholder="Tìm mã, tên vật tư, quy cách..." shown={searchedMaintExtMats.length} total={maintExtMats.length} />
                <ResponsiveTableWrapper>
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      {["Mã", "Tên vật tư", "Loại", "Đơn vị tính", "Đơn giá", "Quy cách", "Trạng thái", ""].map((h) => (
                        <th key={h} className="px-4 py-3 text-left text-xs font-bold text-slate-500 uppercase tracking-wide">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {searchedMaintExtMats.length === 0 ? (
                      <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">{maintExtMats.length > 0 ? noSearchMatchText(searchOf("ext-materials")) : "Chưa có vật tư nào"}</td></tr>
                    ) : searchedMaintExtMats.map((m) => (
                      <tr key={m.id} className="row-hover">
                        <td className="px-4 py-3 font-mono text-xs text-slate-500">{m.code || "—"}</td>
                        <td className="px-4 py-3 font-medium text-slate-700">
                          <div className="flex items-center gap-2">
                            {m.image_url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={m.image_url} alt="" className="h-8 w-8 shrink-0 rounded-md border border-slate-200 object-cover" />
                            ) : null}
                            <span>{m.ten_vat_tu}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span className={"px-2 py-0.5 rounded-full text-xs font-bold whitespace-nowrap " + (m.la_dich_vu ? "bg-violet-100 text-violet-700" : "bg-sky-100 text-sky-700")}>{m.la_dich_vu ? "Gia công" : "Mua ngoài"}</span>
                        </td>
                        <td className="px-4 py-3 text-slate-500">{m.dvt || "—"}</td>
                        <td className="px-4 py-3 text-right text-slate-600 tabular-nums">{m.don_gia > 0 ? `${m.don_gia.toLocaleString("vi-VN")} ${m.loai_tien}` : "—"}</td>
                        <td className="px-4 py-3 text-slate-500 text-xs">{m.specification || "—"}</td>
                        <td className="px-4 py-3">
                          <span className={"px-2 py-0.5 rounded-full text-xs font-bold " + (m.is_active !== false ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500")}>{m.is_active !== false ? "Đang dùng" : "Ngừng"}</span>
                        </td>
                        <td className="px-4 py-3">
                          {canManageSettings && (
                            <div className="flex items-center gap-1">
                              <button onClick={() => { setMaintEditId(m.id); setMaintError(""); setExtMatForm({ ...emptyExtMaterialForm(), ten_vat_tu: m.ten_vat_tu, dvt: m.dvt || "", code: m.code || "", specification: m.specification || "", category_id: m.category_id || "", don_gia: m.don_gia > 0 ? String(m.don_gia) : "", loai_tien: m.loai_tien || "USD", image_url: m.image_url || "", is_active: m.is_active !== false, la_dich_vu: m.la_dich_vu }); setMaintModal("ext-mat") }} className="p-1.5 hover:bg-blue-50 text-blue-500 rounded-lg transition-colors"><Edit2 size={13} /></button>
                              <button onClick={() => setMaintDelConfirm({ type: "ext-mat", id: m.id, label: m.ten_vat_tu })} className="p-1.5 hover:bg-red-50 text-red-400 rounded-lg transition-colors"><Trash2 size={13} /></button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </ResponsiveTableWrapper>
                </>
              )}
            </div>
          </div>
          <RepairThresholdCard />
        </div>
      )}

      {/* Maintenance modals */}
      {maintModal === "asset" && (
        <ModalShell
          title={maintEditId ? "Sửa thiết bị" : "Thêm thiết bị mới"}
          onClose={() => setMaintModal(null)}
          maxWidth="lg"
          footer={
            <>
              <button onClick={() => setMaintModal(null)} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Hủy</button>
              <button onClick={saveMaintAsset} disabled={maintSaving} className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-xl disabled:opacity-50">{maintSaving ? "Đang lưu..." : "Lưu"}</button>
            </>
          }
        >
            <div className="space-y-4">
              {maintError && <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600 flex items-center gap-2"><AlertTriangle size={14} />{maintError}</div>}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã thiết bị *</label>
                  <input value={assetForm.ma_tb} onChange={e => setAssetForm(p => ({ ...p, ma_tb: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500 font-mono" placeholder="VD: MCC-1" />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Loại *</label>
                  <select value={assetForm.loai} onChange={e => setAssetForm(p => ({ ...p, loai: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500">
                    <option value="may_moc">Máy móc</option>
                    <option value="xe">Xe</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Tên thiết bị *</label>
                <input value={assetForm.ten_tb} onChange={e => setAssetForm(p => ({ ...p, ten_tb: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" placeholder="VD: Máy cán cắt 1" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Bộ phận *</label>
                  <select value={assetForm.bo_phan} onChange={e => setAssetForm(p => ({ ...p, bo_phan: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500">
                    {BO_PHAN_OPTIONS.map(b => <option key={b} value={b}>{b}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Năm sử dụng</label>
                  <input value={assetForm.nam_sd} onChange={e => setAssetForm(p => ({ ...p, nam_sd: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" placeholder="VD: 2019" />
                </div>
              </div>
              {assetForm.loai === "xe" && (
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Biển số</label>
                  <input value={assetForm.bien_so} onChange={e => setAssetForm(p => ({ ...p, bien_so: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" placeholder="VD: 12A-12345" />
                </div>
              )}
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Mô tả</label>
                <input value={assetForm.mo_ta} onChange={e => setAssetForm(p => ({ ...p, mo_ta: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Trạng thái</label>
                <select value={assetForm.trang_thai} onChange={e => setAssetForm(p => ({ ...p, trang_thai: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500">
                  <option value="active">Đang dùng</option>
                  <option value="inactive">Ngừng sử dụng</option>
                </select>
              </div>
            </div>
        </ModalShell>
      )}

      {maintModal === "staff" && (
        <ModalShell
          title={maintEditId ? "Sửa nhân sự" : "Thêm nhân sự"}
          onClose={() => setMaintModal(null)}
          maxWidth="md"
          footer={
            <>
              <button onClick={() => setMaintModal(null)} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Hủy</button>
              <button onClick={saveMaintStaff} disabled={maintSaving} className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-xl disabled:opacity-50">{maintSaving ? "Đang lưu..." : "Lưu"}</button>
            </>
          }
        >
            <div className="space-y-4">
              {maintError && <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600 flex items-center gap-2"><AlertTriangle size={14} />{maintError}</div>}
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Họ tên *</label>
                <input value={staffForm.ten} onChange={e => setStaffForm(p => ({ ...p, ten: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" placeholder="VD: Nguyễn Văn A" />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Liên kết tài khoản</label>
                <select
                  value={staffForm.profile_id}
                  onChange={(e) => {
                    const nextProfileId = e.target.value
                    const linkedProfile = availableProfilesForStaffForm.find((profile) => profile.id === nextProfileId)
                    setStaffForm((prev) => ({
                      ...prev,
                      profile_id: nextProfileId,
                      ten: linkedProfile && !prev.ten.trim() ? linkedProfile.full_name : prev.ten,
                      phong_ban: linkedProfile?.department || prev.phong_ban,
                      department_id: linkedProfile?.department_id || prev.department_id,
                    }))
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                >
                  <option value="">Không liên kết</option>
                  {availableProfilesForStaffForm.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.full_name} ({profile.username})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Phòng ban</label>
                <select
                  value={staffForm.department_id || ""}
                  onChange={(e) => {
                    const selectedDept = departments.find((d) => d.id === e.target.value)
                    setStaffForm((prev) => ({
                      ...prev,
                      department_id: selectedDept?.id || "",
                      phong_ban: selectedDept?.name || "",
                    }))
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                >
                  <option value="">-- Chưa chọn phòng ban --</option>
                  {departments.map((dept) => (
                    <option key={dept.id} value={dept.id}>
                      {dept.name} ({dept.code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Nhóm</label>
                {!maintLoaded ? (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-500">
                    Đang tải danh mục nhóm...
                  </div>
                ) : !personnelGroupsAvailable ? (
                  <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-700">
                    {personnelGroupsIssue || "Tính năng nhóm chưa sẵn sàng trên hệ thống này."}
                  </div>
                ) : personnelGroups.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-500">
                    Chưa có danh mục nhóm cho nhà máy này. Hãy thêm nhóm đầu tiên để bắt đầu.
                  </div>
                ) : (
                  <div className="max-h-52 space-y-2 overflow-auto rounded-xl border border-slate-300 px-3 py-2">
                    {personnelGroups.filter((group) => group.is_active !== false).map((group) => {
                      const checked = staffForm.group_ids.includes(group.id)
                      return (
                        <label key={group.id} className="flex items-center gap-2 text-sm text-slate-700">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => setStaffForm((prev) => ({
                              ...prev,
                              group_ids: e.target.checked
                                ? [...prev.group_ids, group.id]
                                : prev.group_ids.filter((item) => item !== group.id),
                              // Bỏ chọn nhóm đang là "nhóm chính KPI" thì tự gỡ luôn, tránh lưu
                              // primary_group_id trỏ vào 1 nhóm không còn được chọn.
                              primary_group_id: !e.target.checked && prev.primary_group_id === group.id
                                ? ""
                                : prev.primary_group_id,
                            }))}
                          />
                          <span>{group.name}</span>
                        </label>
                      )
                    })}
                  </div>
                )}
              </div>
              {personnelGroupsAvailable && (
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Nhóm chính</label>
                  {staffForm.group_ids.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-700">
                      Chưa tick nhóm nào ở trên — hãy tick ít nhất 1 nhóm rồi mới chọn được Nhóm chính.
                    </div>
                  ) : (
                    <select
                      value={staffForm.primary_group_id}
                      onChange={(e) => setStaffForm((prev) => ({ ...prev, primary_group_id: e.target.value }))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                    >
                      <option value="">-- Chưa chọn nhóm chính --</option>
                      {personnelGroups
                        .filter((group) => staffForm.group_ids.includes(group.id))
                        .map((group) => (
                          <option key={group.id} value={group.id}>{group.name}</option>
                        ))}
                    </select>
                  )}
                  <p className="mt-1.5 text-xs text-slate-500">
                    Dùng khi tính điểm KPI chuyên môn ở module Quản lý công việc &amp; KPI: nhóm chính có
                    hệ số ×10, các nhóm khác đã tick ở trên (&quot;nhóm choàng&quot;) vẫn tính điểm đầy đủ
                    với hệ số ×5 mỗi nhóm — không nhóm nào bị loại khỏi tính điểm.
                  </p>
                </div>
              )}
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Chức vụ</label>
                <input value={staffForm.chuc_vu} onChange={e => setStaffForm(p => ({ ...p, chuc_vu: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" placeholder="VD: Nhân viên kỹ thuật" />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Email nhận thông báo</label>
                <input type="email" value={staffForm.email} onChange={e => setStaffForm(p => ({ ...p, email: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" placeholder="VD: giamdoc@gmail.com" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Giới tính</label>
                  <select value={staffForm.gioi_tinh} onChange={e => setStaffForm(p => ({ ...p, gioi_tinh: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500">
                    <option value="">Chưa chọn</option>
                    <option value="Nam">Nam</option>
                    <option value="Nữ">Nữ</option>
                    <option value="Khác">Khác</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Chức vụ chính quyền</label>
                  <input value={staffForm.chuc_vu_chinh_quyen} onChange={e => setStaffForm(p => ({ ...p, chuc_vu_chinh_quyen: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" placeholder="VD: Chủ tịch công đoàn" />
                </div>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Chức vụ kiêm nhiệm</label>
                <input value={staffForm.chuc_vu_kim_nhiem} onChange={e => setStaffForm(p => ({ ...p, chuc_vu_kim_nhiem: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" placeholder="VD: Trưởng ban ISO" />
              </div>
              <StaffAttendanceFields
                factoryId={factoryId}
                value={staffForm.attendance}
                onChange={(next) => setStaffForm((p) => ({ ...p, attendance: next }))}
              />
              <div className="flex items-center gap-3">
                <input type="checkbox" id="staff-active" checked={staffForm.active} onChange={e => setStaffForm(p => ({ ...p, active: e.target.checked }))} className="w-4 h-4 accent-emerald-600" />
                <label htmlFor="staff-active" className="text-sm font-bold text-slate-600">Đang làm việc</label>
              </div>
              <div className="flex items-start gap-3">
                <input type="checkbox" id="staff-mac-dinh-ky" checked={staffForm.mac_dinh_ky} onChange={e => setStaffForm(p => ({ ...p, mac_dinh_ky: e.target.checked }))} className="mt-0.5 w-4 h-4 accent-emerald-600" />
                <label htmlFor="staff-mac-dinh-ky" className="text-sm text-slate-600">
                  <span className="font-bold">Người ký mặc định khi trùng chức vụ</span>
                  <span className="block text-xs text-slate-400">Vd 2 người cùng là &quot;Giám đốc&quot;: người được tick được chọn sẵn ở phiếu Đề nghị mua.</span>
                </label>
              </div>
            </div>
        </ModalShell>
      )}

      {personnelLinkModal && (
        <ModalShell
          title="Liên kết vào hồ sơ có sẵn"
          onClose={() => setPersonnelLinkModal(null)}
          maxWidth="md"
          footer={
            <>
              <button onClick={() => setPersonnelLinkModal(null)} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Hủy</button>
              <button onClick={handleQuickLinkProfileToStaff} disabled={maintSaving || !personnelLinkModal.staffId} className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-xl disabled:opacity-50">
                {maintSaving ? "Đang lưu..." : "Liên kết"}
              </button>
            </>
          }
        >
              <p className="text-xs text-slate-500 -mt-2 mb-4">
                {profiles.find((profile) => profile.id === personnelLinkModal.profileId)?.full_name || "Tài khoản đã chọn"}
              </p>
              {maintError && <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600 flex items-center gap-2"><AlertTriangle size={14} />{maintError}</div>}
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Chọn hồ sơ chưa liên kết</label>
                <select
                  value={personnelLinkModal.staffId}
                  onChange={(e) => setPersonnelLinkModal((prev) => (prev ? { ...prev, staffId: e.target.value } : prev))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                >
                  <option value="">Chọn hồ sơ</option>
                  {availableStaffForAccountLink.map((staff) => (
                    <option key={staff.id} value={staff.id}>
                      {staff.ten}{staff.chuc_vu ? ` - ${staff.chuc_vu}` : ""}
                    </option>
                  ))}
                </select>
              </div>
        </ModalShell>
      )}

      {maintModal === "staff-group" && (
        <ModalShell
          title={maintEditId ? "Sửa nhóm" : "Thêm nhóm"}
          onClose={() => setMaintModal(null)}
          maxWidth="lg"
          footer={
            <>
              <button onClick={() => setMaintModal(null)} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Hủy</button>
              <button onClick={savePersonnelGroup} disabled={maintSaving} className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-xl disabled:opacity-50">{maintSaving ? "Đang lưu..." : "Lưu nhóm"}</button>
            </>
          }
        >
              <div className="space-y-4">
              {maintError && <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600 flex items-center gap-2"><AlertTriangle size={14} />{maintError}</div>}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã nhóm</label>
                  <input value={personnelGroupForm.code} onChange={e => setPersonnelGroupForm((p) => ({ ...p, code: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500 font-mono" placeholder="VD: bao-tri" />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Thứ tự</label>
                  <input value={personnelGroupForm.sort_order} onChange={e => setPersonnelGroupForm((p) => ({ ...p, sort_order: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" inputMode="numeric" />
                </div>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Tên nhóm *</label>
                <input value={personnelGroupForm.name} onChange={e => setPersonnelGroupForm((p) => ({ ...p, name: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" placeholder="VD: Bảo trì" />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Mô tả</label>
                <textarea value={personnelGroupForm.description} onChange={e => setPersonnelGroupForm((p) => ({ ...p, description: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500 min-h-[96px]" placeholder="Nhóm dùng cho phê duyệt, bảo trì hoặc quản lý công việc..." />
              </div>
              <div className="flex items-center gap-3">
                <input type="checkbox" id="personnel-group-active" checked={personnelGroupForm.is_active} onChange={e => setPersonnelGroupForm((p) => ({ ...p, is_active: e.target.checked }))} className="w-4 h-4 accent-emerald-600" />
                <label htmlFor="personnel-group-active" className="text-sm font-bold text-slate-600">Đang sử dụng</label>
              </div>
              {groupSourceColReady && (
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Nguồn thao tác tính chuyên cần</label>
                  <p className="mb-2 text-[11px] text-slate-500">
                    Người có nhóm này là <strong>nhóm chính</strong>, ngày chấm &quot;Nghỉ tua&quot; mà vẫn thao tác app ở các nguồn
                    được chọn ⇒ tính 1 ngày chuyên cần (chỉ số phụ KPI, dùng khi bằng điểm). Không chọn ⇒ không đếm.
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(ACTIVITY_LABEL).map(([key, label]) => {
                      const on = personnelGroupForm.nguon_hoat_dong.includes(key)
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setPersonnelGroupForm((p) => ({
                            ...p,
                            nguon_hoat_dong: on ? p.nguon_hoat_dong.filter((k) => k !== key) : [...p.nguon_hoat_dong, key],
                          }))}
                          className={`rounded-lg border px-2.5 py-1 text-xs font-bold transition-colors ${on ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"}`}
                        >
                          {label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
              </div>
        </ModalShell>
      )}

      {maintModal === "ext-mat" && factoryId && (
        <ExtMaterialModal
          key={maintEditId || "new"}
          factoryId={factoryId}
          categories={invCategories}
          initial={extMatForm}
          editItemId={maintEditId}
          onClose={() => setMaintModal(null)}
          onCreated={() => { setMaintModal(null); void loadMaintenanceData(factoryId) }}
          onUpdated={() => { setMaintModal(null); void loadMaintenanceData(factoryId) }}
        />
      )}

      {assetQr && <EquipmentQrModal asset={assetQr} onClose={() => setAssetQr(null)} canRegenerate={canViewMaintenanceConfig} />}

      {maintDelConfirm && (
        <ModalShell
          title="Xác nhận xóa"
          onClose={() => setMaintDelConfirm(null)}
          maxWidth="sm"
          footer={
            <>
              <button onClick={() => setMaintDelConfirm(null)} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Hủy</button>
              <button onClick={deleteMaintItem} className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-bold rounded-xl">Xóa</button>
            </>
          }
        >
            <p className="text-sm text-slate-600">
              {maintDelConfirm.type === "ext-mat"
                ? <>Ngừng sử dụng vật tư <span className="font-bold text-red-600">&quot;{maintDelConfirm.label}&quot;</span>? Vật tư được ẩn khỏi danh sách chọn, lịch sử kho và đề nghị mua vẫn giữ nguyên.</>
                : <>Xóa <span className="font-bold text-red-600">&quot;{maintDelConfirm.label}&quot;</span>? Thao tác không thể hoàn tác.</>}
            </p>
        </ModalShell>
      )}

      {modal && (
        <ModalShell
          title={modal === "add" ? "Thêm hậu tố mới" : `Sửa hậu tố "${editCode}"`}
          onClose={() => setModal(null)}
          maxWidth="md"
          footer={
            <>
              <button onClick={() => setModal(null)} className="px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">
                Hủy
              </button>
              <button
                onClick={handleSave}
                disabled={saving}
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-md transition-all disabled:opacity-50"
              >
                {saving ? "Đang lưu..." : "Lưu"}
              </button>
            </>
          }
        >
            <div className="space-y-4">
              {error && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600 flex items-center gap-2">
                  <AlertTriangle size={14} /> {error}
                </div>
              )}

              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã hậu tố *</label>
                <input
                  value={form.code}
                  onChange={(e) => setForm((prev) => ({ ...prev, code: e.target.value.toLowerCase() }))}
                  disabled={modal === "edit"}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500 font-mono disabled:bg-slate-50 disabled:text-slate-400"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Tên hậu tố *</label>
                <input
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Nguồn gốc</label>
                  <input
                    value={form.nguon}
                    onChange={(e) => setForm((prev) => ({ ...prev, nguon: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Chứng nhận</label>
                  <input
                    value={form.chung_nhan}
                    onChange={(e) => setForm((prev) => ({ ...prev, chung_nhan: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
            </div>
        </ModalShell>
      )}

      {delConfirm && (
        <ModalShell
          title={
            <span className="flex items-center gap-3">
              <span className="p-2 bg-red-100 text-red-600 rounded-xl"><AlertTriangle size={18} /></span>
              {`Xóa hậu tố "${delConfirm}"?`}
            </span>
          }
          onClose={() => setDelConfirm(null)}
          maxWidth="sm"
          footer={
            <>
              <button onClick={() => setDelConfirm(null)} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">
                Hủy
              </button>
              <button onClick={() => handleDelete(delConfirm)} className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl">
                Xóa
              </button>
            </>
          }
        >
            <p className="text-sm text-slate-500">Hành động này không thể hoàn tác.</p>
        </ModalShell>
      )}

      {requiredNoteModal && (
        <ModalShell
          title={requiredNoteModal === "add" ? "Thêm mã nguồn gốc" : "Sửa mã nguồn gốc"}
          onClose={() => setRequiredNoteModal(null)}
          maxWidth="md"
          footer={
            <>
              <button onClick={() => setRequiredNoteModal(null)} className="px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Hủy</button>
              <button onClick={saveRequiredNote} disabled={requiredNoteSaving} className="px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl shadow-md disabled:opacity-50">{requiredNoteSaving ? "Đang lưu..." : "Lưu"}</button>
            </>
          }
        >
            <div className="space-y-4">
              {requiredNoteError && <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600 flex items-center gap-2"><AlertTriangle size={14} />{requiredNoteError}</div>}
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã nguồn gốc *</label>
                <input
                  value={requiredNoteForm.content}
                  onChange={e => setRequiredNoteForm((p) => ({ ...p, content: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono font-semibold outline-none focus:border-amber-500"
                  placeholder="VD: T, Tr, TM, GCTBK, TL..."
                />
                <p className="text-[11px] text-slate-400 mt-1">Mã ngắn gọn dùng cho phân loại, thống kê và tách ngăn lưu (không nhập văn bản sự cố tự do vào đây).</p>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Mô tả / Ý nghĩa (tùy chọn)</label>
                <input
                  value={requiredNoteForm.mo_ta}
                  onChange={e => setRequiredNoteForm((p) => ({ ...p, mo_ta: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-amber-500"
                  placeholder="VD: Mủ thêm (T), Mủ trộn (Tr), Thu mua (TM)..."
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Thứ tự</label>
                  <input value={requiredNoteForm.sort_order} onChange={e => setRequiredNoteForm((p) => ({ ...p, sort_order: e.target.value.replace(/\D/g, "") }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-amber-500" />
                </div>
                <div className="flex items-center gap-2 pt-7">
                  <input type="checkbox" id="required-note-active" checked={requiredNoteForm.is_active} onChange={e => setRequiredNoteForm((p) => ({ ...p, is_active: e.target.checked }))} className="rounded" />
                  <label htmlFor="required-note-active" className="text-sm font-bold text-slate-600">Đang sử dụng</label>
                </div>
              </div>
            </div>
        </ModalShell>
      )}

      {requiredNoteDelConfirm && (
        <ModalShell
          title="Xác nhận xóa"
          onClose={() => setRequiredNoteDelConfirm(null)}
          maxWidth="sm"
          footer={
            <>
              <button onClick={() => setRequiredNoteDelConfirm(null)} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Hủy</button>
              <button onClick={deleteRequiredNote} className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-bold rounded-xl">Xóa</button>
            </>
          }
        >
            <p className="text-sm text-slate-600">Xóa mã nguồn gốc <span className="font-bold text-red-600">&quot;{requiredNoteDelConfirm.label}&quot;</span>? Thao tác không thể hoàn tác.</p>
        </ModalShell>
      )}

      {vbtModal && (
        <ModalShell
          title={vbtModal === "add" ? "Thêm loại văn bản" : "Sửa loại văn bản"}
          onClose={() => { setVbtModal(null); setVbtError("") }}
          maxWidth="md"
          footer={
            <>
              <button onClick={() => { setVbtModal(null); setVbtError("") }} className="px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Hủy</button>
              <button onClick={saveVanBanType} disabled={vbtSaving} className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow-md disabled:opacity-50">{vbtSaving ? "Đang lưu..." : "Lưu"}</button>
            </>
          }
        >
            <div className="space-y-4">
              {vbtError && <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600 flex items-center gap-2"><AlertTriangle size={14} />{vbtError}</div>}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã loại *</label>
                  <input
                    value={vbtForm.code}
                    onChange={e => setVbtForm(p => ({ ...p, code: e.target.value.toUpperCase() }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono outline-none focus:border-blue-500"
                    placeholder="VD: BC"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Ký hiệu mã *</label>
                  <input
                    value={vbtForm.ky_hieu}
                    onChange={e => setVbtForm(p => ({ ...p, ky_hieu: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono outline-none focus:border-blue-500"
                    placeholder="VD: BC"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Tên loại *</label>
                <input
                  value={vbtForm.name}
                  onChange={e => setVbtForm(p => ({ ...p, name: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-blue-500"
                  placeholder="VD: Báo cáo"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Thứ tự</label>
                  <input
                    value={vbtForm.sort_order}
                    onChange={e => setVbtForm(p => ({ ...p, sort_order: e.target.value.replace(/\D/g, "") }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-blue-500"
                  />
                </div>
                <div className="flex items-center gap-2 pt-7">
                  <input type="checkbox" id="vbt-active" checked={vbtForm.is_active} onChange={e => setVbtForm(p => ({ ...p, is_active: e.target.checked }))} className="rounded" />
                  <label htmlFor="vbt-active" className="text-sm font-bold text-slate-600">Đang sử dụng</label>
                </div>
              </div>
            </div>
        </ModalShell>
      )}

      {vbtDelConfirm && (
        <ModalShell
          title="Xác nhận xóa"
          onClose={() => { setVbtDelConfirm(null); setVbtError("") }}
          maxWidth="sm"
          footer={
            <>
              <button onClick={() => { setVbtDelConfirm(null); setVbtError("") }} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Hủy</button>
              <button onClick={deleteVanBanType} className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-bold rounded-xl">Xóa</button>
            </>
          }
        >
            <p className="text-sm text-slate-600">Xóa loại văn bản <span className="font-bold text-red-600">&quot;{vbtDelConfirm.label}&quot;</span>? Thao tác không thể hoàn tác.</p>
            {vbtError && <p className="text-sm text-red-600 mt-3">{vbtError}</p>}
        </ModalShell>
      )}

      {customerModal && (
        <ModalShell
          title={customerModal === "add" ? "Thêm khách hàng" : "Sửa khách hàng"}
          onClose={() => setCustomerModal(null)}
          maxWidth="md"
          footer={
            <>
              <button onClick={() => setCustomerModal(null)} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Hủy</button>
              <button onClick={saveCustomer} disabled={customerSaving} className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-xl disabled:opacity-50">{customerSaving ? "Đang lưu..." : "Lưu"}</button>
            </>
          }
        >
            <div className="space-y-4">
              {customerError && <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600 flex items-center gap-2"><AlertTriangle size={14} />{customerError}</div>}
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã khách hàng</label>
                <input value={customerForm.ma_kh} onChange={e => setCustomerForm(p => ({ ...p, ma_kh: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500 font-mono" placeholder="VD: OLAM" />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Tên khách hàng *</label>
                <input value={customerForm.ten_kh_en} onChange={e => setCustomerForm(p => ({ ...p, ten_kh_en: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" placeholder="VD: OLAM International" />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Email</label>
                <input value={customerForm.email} onChange={e => setCustomerForm(p => ({ ...p, email: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" placeholder="email@company.com" />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Người liên hệ</label>
                <input value={customerForm.nguoi_lien_he} onChange={e => setCustomerForm(p => ({ ...p, nguoi_lien_he: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" placeholder="Nguyễn Văn A" />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Quốc gia</label>
                <input value={customerForm.quoc_gia} onChange={e => setCustomerForm(p => ({ ...p, quoc_gia: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" placeholder="VD: Korea" />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Địa chỉ</label>
                <input value={customerForm.dia_chi} onChange={e => setCustomerForm(p => ({ ...p, dia_chi: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" placeholder="Địa chỉ công ty" />
              </div>
            </div>
        </ModalShell>
      )}

      {customerDelConfirm && (
        <ModalShell
          title="Xác nhận xóa"
          onClose={() => setCustomerDelConfirm(null)}
          maxWidth="sm"
          footer={
            <>
              <button onClick={() => setCustomerDelConfirm(null)} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Hủy</button>
              <button onClick={deleteCustomer} className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-bold rounded-xl">Xóa</button>
            </>
          }
        >
            <p className="text-sm text-slate-600">Xóa khách hàng <span className="font-bold text-red-600">&quot;{customerDelConfirm.label}&quot;</span>? Thao tác không thể hoàn tác.</p>
        </ModalShell>
      )}

      {userEditor && (
        <ModalShell
          title={userEditor.mode === "approve" ? "Duyệt tài khoản" : "Sửa quyền người dùng"}
          onClose={() => setUserEditor(null)}
          maxWidth="4xl"
          footer={
            <>
              <button onClick={() => setUserEditor(null)} className="px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">
                Hủy
              </button>
              <button
                onClick={saveUserApproval}
                disabled={savingUser}
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-md transition-all disabled:opacity-50"
              >
                {savingUser ? "Đang lưu..." : userEditor.mode === "approve" ? "Duyệt và kích hoạt" : "Lưu quyền"}
              </button>
            </>
          }
        >
            <div className="space-y-5">
              <p className="text-sm text-slate-500 -mt-3">
                {userEditor.fullName} ({userEditor.username})
              </p>
              {userError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600 flex items-center gap-2">
                  <AlertTriangle size={14} /> {userError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Nhà máy *</label>
                  <select
                    value={userEditor.factoryId}
                    onChange={(e) => setUserEditor({ ...userEditor, factoryId: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                  >
                    {factories.map((factory) => (
                      <option key={factory.id} value={factory.id}>
                        {factory.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Phòng ban</label>
                  <select
                    value={userEditor.departmentId || ""}
                    onChange={(e) => {
                      const selectedDept = departments.find((d) => d.id === e.target.value)
                      setUserEditor({
                        ...userEditor,
                        departmentId: selectedDept?.id || "",
                        department: selectedDept?.name || "",
                      })
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                  >
                    <option value="">-- Chưa chọn phòng ban --</option>
                    {departments.map((dept) => (
                      <option key={dept.id} value={dept.id}>
                        {dept.name} ({dept.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Role *</label>
                  <select
                    value={userEditor.role}
                    onChange={(e) => handleRoleChange(e.target.value as AppRole)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                  >
                    {(["admin", "manager", "user", "customer"] as AppRole[]).map((role) => (
                      <option key={role} value={role}>
                        {role}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-600 block mb-3">Phân quyền *</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {Object.entries(groupedPermissions).map(([moduleName, options]) => (
                    <div key={moduleName} className="border border-slate-200 rounded-xl p-4">
                      <div className="font-bold text-slate-800 mb-3">{options[0]?.module_label || moduleName}</div>
                      <div className="space-y-2">
                        {options.map((option) => (
                          <label key={option.code} className="flex items-center gap-2 text-sm text-slate-700">
                            <input
                              type="checkbox"
                              checked={userEditor.permissions.includes(option.code)}
                              onChange={() => togglePermission(option.code)}
                              className="rounded border-slate-300"
                            />
                            <span>{option.action_label || option.action_name}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
        </ModalShell>
      )}

      {configModal && (
        <ModalShell
          title={
            configModal === "warehouse"
              ? (configEditId ? "Sửa kho" : "Thêm kho mới")
              : configModal === "category"
                ? (configEditId ? "Sửa nhóm" : "Thêm nhóm vật tư")
                : configModal === "item"
                  ? (configEditId ? "Sửa vật tư" : "Thêm vật tư")
                  : configModal === "forest-plot"
                    ? (configEditId ? "Sửa lô vườn" : "Thêm lô vườn mới")
                    : configModal === "driver"
                      ? (configEditId ? "Sửa tài xế" : "Thêm tài xế mới")
                      : configModal === "vehicle"
                        ? (configEditId ? "Sửa xe" : "Thêm xe mới")
                        : (configEditId ? "Sửa điểm giao nhận" : "Thêm điểm giao nhận")
          }
          onClose={() => setConfigModal(null)}
          maxWidth={configModal === "forest-plot" ? "3xl" : "lg"}
          footer={configModalFooter}
        >
            <div className="space-y-4">
              {configError && <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600 flex items-center gap-2"><AlertTriangle size={14} />{configError}</div>}

              {configModal === "warehouse" && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã kho *</label>
                      <input value={invWarehouseForm.code} onChange={(e) => setInvWarehouseForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))} disabled={!!configEditId} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500 disabled:bg-slate-50" />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Loại kho</label>
                      <input value={invWarehouseForm.warehouse_type} onChange={(e) => setInvWarehouseForm((p) => ({ ...p, warehouse_type: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1.5">Tên kho *</label>
                    <input value={invWarehouseForm.name} onChange={(e) => setInvWarehouseForm((p) => ({ ...p, name: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1.5">Thủ kho (chọn từ danh sách nhân sự)</label>
                    {(() => {
                      const seen = new Set<string>()
                      const options: { id: string; name: string; sub: string }[] = []
                      for (const p of profiles) {
                        if (p.status === "disabled" || !(p.full_name || "").trim()) continue
                        const name = p.full_name.trim()
                        if (seen.has(name.toLowerCase())) continue
                        seen.add(name.toLowerCase())
                        options.push({ id: p.id, name, sub: p.department || p.username || "Tài khoản" })
                      }
                      for (const s of keeperDirectory) {
                        if (seen.has(s.name.toLowerCase())) continue
                        seen.add(s.name.toLowerCase())
                        options.push(s)
                      }
                      options.sort((a, b) => a.name.localeCompare(b.name, "vi"))
                      const hasCurrent = invWarehouseForm.keeper_name && !options.some((o) => o.name === invWarehouseForm.keeper_name)
                      return (
                        <select
                          value={invWarehouseForm.keeper_name}
                          onChange={(e) => {
                            const val = e.target.value
                            const matched = options.find((o) => o.name === val)
                            setInvWarehouseForm((p) => ({ ...p, keeper_name: val, keeper_user_id: matched?.id || "" }))
                          }}
                          className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white outline-none focus:border-emerald-500"
                        >
                          <option value="">— Chọn thủ kho —</option>
                          {hasCurrent && <option value={invWarehouseForm.keeper_name}>{invWarehouseForm.keeper_name} (cũ)</option>}
                          {options.map((o) => (
                            <option key={o.id} value={o.name}>{o.name}{o.sub ? ` · ${o.sub}` : ""}</option>
                          ))}
                        </select>
                      )
                    })()}
                  </div>
                  <label className="flex items-center gap-2 text-sm text-slate-700">
                    <input type="checkbox" checked={invWarehouseForm.is_active} onChange={(e) => setInvWarehouseForm((p) => ({ ...p, is_active: e.target.checked }))} /> Đang hoạt động
                  </label>
                </>
              )}

              {configModal === "category" && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã nhóm *</label>
                      <input value={invCategoryForm.code} onChange={(e) => setInvCategoryForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))} disabled={!!configEditId} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500 disabled:bg-slate-50" />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Thứ tự</label>
                      <input value={invCategoryForm.sort_order} onChange={(e) => setInvCategoryForm((p) => ({ ...p, sort_order: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1.5">Tên nhóm *</label>
                    <input value={invCategoryForm.name} onChange={(e) => setInvCategoryForm((p) => ({ ...p, name: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                  </div>
                  {!configEditId && (
                    <CategoryNameClashWarning
                      name={invCategoryForm.name}
                      clashes={findCategoryNameClashes(invCategoryForm.name, invItems)}
                      confirmed={isClashConfirmed(categoryClashConfirmedName, invCategoryForm.name)}
                      onConfirmChange={(checked) => setCategoryClashConfirmedName(checked ? invCategoryForm.name : "")}
                    />
                  )}
                  <label className="flex items-center gap-2 text-sm text-slate-700">
                    <input type="checkbox" checked={invCategoryForm.is_active} onChange={(e) => setInvCategoryForm((p) => ({ ...p, is_active: e.target.checked }))} /> Đang hoạt động
                  </label>
                </>
              )}

              {configModal === "item" && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã vật tư *</label>
                      <input value={invItemForm.code} onChange={(e) => setInvItemForm((p) => ({ ...p, code: e.target.value.toUpperCase().replace(/\s+/g, "") }))} disabled={!!configEditId && !canManageSettings} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500 disabled:bg-slate-50" />
                      {(() => {
                        const code = invItemForm.code.trim().toUpperCase()
                        const original = configEditId ? invItems.find((it) => it.id === configEditId)?.code || "" : ""
                        const clash = code ? invItems.find((it) => it.id !== configEditId && it.code.toUpperCase() === code) : null
                        if (clash) return <p className="mt-1 text-xs font-semibold text-rose-600">Mã đã thuộc vật tư &ldquo;{clash.name}&rdquo;.</p>
                        if (configEditId && original && code && code !== original.toUpperCase()) {
                          return <p className="mt-1 text-xs text-amber-700">Đổi mã {original} → {code}: phiếu kho / đề nghị mua / biên bản cũ vẫn liên kết đúng vật tư; màn hình và phiếu dựng mới hiện mã mới, file đã ký giữ mã cũ.</p>
                        }
                        return null
                      })()}
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Nhóm vật tư *</label>
                      <select
                        value={invItemForm.category_id}
                        onChange={(e) => {
                          const nextId = e.target.value
                          const nextIsFuel = isFuelCategory(invCategories.find((c) => c.id === nextId))
                          // Đổi sang nhóm không phải nhiên liệu ⇒ tự bỏ tick bồn dầu, trừ mã đã có phát sinh (giữ khoá như cũ).
                          const keepOil = !!configEditId && invItemHasMovements
                          setInvItemForm((p) => ({ ...p, category_id: nextId, uses_shared_oil_stock: nextIsFuel || keepOil ? p.uses_shared_oil_stock : false }))
                        }}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                      >
                        <option value="">Chọn nhóm</option>
                        {invCategories.map((c) => <option key={c.id} value={c.id}>{c.code} - {c.name}</option>)}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Tên vật tư *</label>
                      <input value={invItemForm.name} onChange={(e) => setInvItemForm((p) => ({ ...p, name: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Đơn vị *</label>
                      <UnitCombobox factoryId={factoryId} value={invItemForm.unit} onChange={(v) => setInvItemForm((p) => ({ ...p, unit: v }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1.5">Quy cách</label>
                    <input value={invItemForm.specification} onChange={(e) => setInvItemForm((p) => ({ ...p, specification: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Số CAS <span className="font-normal text-slate-400">(tuỳ chọn)</span></label>
                      <input value={invItemForm.cas_no} onChange={(e) => setInvItemForm((p) => ({ ...p, cas_no: e.target.value }))} placeholder="VD: 64-18-6" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Tệp MSDS <span className="font-normal text-slate-400">(tuỳ chọn — PDF/Word/Ảnh)</span></label>
                      <div className="flex items-center gap-2">
                        <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:border-emerald-500 ${msdsUploading ? "opacity-60 pointer-events-none" : ""}`}>
                          <Upload size={13} /> {msdsUploading ? "Đang tải..." : invItemForm.msds_url ? "Đổi tệp MSDS" : "Tải lên MSDS"}
                          <input
                            type="file"
                            accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.webp"
                            className="hidden"
                            onChange={async (e) => {
                              const file = e.target.files?.[0]
                              e.target.value = ""
                              if (!file || !factoryId) return
                              setMsdsUploading(true)
                              setConfigError("")
                              try {
                                const { data: sess } = await supabase.auth.getSession()
                                const token = sess.session?.access_token
                                if (!token) throw new Error("Phiên đăng nhập đã hết hạn.")
                                const fd = new FormData()
                                fd.append("factoryId", factoryId)
                                fd.append("itemCode", invItemForm.code || "item")
                                fd.append("file", file)
                                const res = await fetch("/api/inventory/upload-msds", {
                                  method: "POST",
                                  headers: { Authorization: `Bearer ${token}` },
                                  body: fd,
                                })
                                const json = (await res.json().catch(() => null)) as { publicUrl?: string; fileName?: string; error?: string } | null
                                if (!res.ok || !json?.publicUrl) throw new Error(json?.error || "Không tải được tệp MSDS.")
                                setInvItemForm((p) => ({ ...p, msds_url: json.publicUrl || "", msds_file_name: json.fileName || file.name }))
                              } catch (err) {
                                setConfigError(err instanceof Error ? err.message : "Lỗi tải tệp MSDS")
                              } finally {
                                setMsdsUploading(false)
                              }
                            }}
                          />
                        </label>
                        {invItemForm.msds_url && (
                          <>
                            <a href={invItemForm.msds_url} target="_blank" rel="noreferrer" className="max-w-[140px] truncate text-xs font-bold text-emerald-700 underline" title={invItemForm.msds_file_name || "Xem MSDS"}>
                              {invItemForm.msds_file_name || "Xem MSDS"}
                            </a>
                            <button type="button" onClick={() => setInvItemForm((p) => ({ ...p, msds_url: "", msds_file_name: "" }))} className="rounded p-1 text-red-500 hover:bg-red-50" title="Gỡ tệp MSDS">
                              <Trash2 size={13} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1.5">Kho chứa *</label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                      {invWarehouses.map((w) => (
                        <label key={w.id} className="flex items-center gap-2 text-sm text-slate-700">
                          <input type="checkbox" checked={invItemForm.selected_warehouse_ids.includes(w.id)} onChange={(e) => setInvItemForm((p) => ({ ...p, selected_warehouse_ids: e.target.checked ? [...p.selected_warehouse_ids, w.id] : p.selected_warehouse_ids.filter((id) => id !== w.id) }))} />
                          {w.code} - {w.name}
                        </label>
                      ))}
                    </div>
                  </div>
                  {invItemForm.selected_warehouse_ids.length > 0 && (
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Vị trí kho theo từng kho</label>
                      <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                        {invItemForm.selected_warehouse_ids.map((wId) => {
                          const w = invWarehouses.find((entry) => entry.id === wId)
                          return (
                            <div key={wId} className="flex items-center gap-3">
                              <span className="w-20 shrink-0 text-xs font-bold text-slate-500">{w?.code || wId}</span>
                              <input
                                value={invItemForm.location_codes[wId] || ""}
                                onChange={(e) => setInvItemForm((p) => ({ ...p, location_codes: { ...p.location_codes, [wId]: e.target.value } }))}
                                placeholder="VD: Khu A - Kệ A2 - Lô 04"
                                className="w-full px-3 py-1.5 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                              />
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Tồn tối thiểu</label>
                      <input value={invItemForm.min_stock} onChange={(e) => setInvItemForm((p) => ({ ...p, min_stock: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Tồn tối đa</label>
                      <input value={invItemForm.max_stock} onChange={(e) => setInvItemForm((p) => ({ ...p, max_stock: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Đơn giá *</label>
                      <input type="number" value={invItemForm.don_gia} onChange={(e) => setInvItemForm((p) => ({ ...p, don_gia: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                      <p className="text-[11px] text-slate-400 mt-1">Tự điền vào biên bản Bảo trì khi chọn vật tư này — vẫn sửa tay được sau khi điền.</p>
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Loại tiền</label>
                      <select value={invItemForm.loai_tien} onChange={(e) => setInvItemForm((p) => ({ ...p, loai_tien: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500">
                        {CURRENCIES.map((c) => <option key={c} value={c}>{currencySymbol(c)} {c}</option>)}
                      </select>
                    </div>
                  </div>
                  <div className="flex gap-4">
                    <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={invItemForm.manages_lot} onChange={(e) => setInvItemForm((p) => ({ ...p, manages_lot: e.target.checked }))} /> Quản lý lô</label>
                    <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={invItemForm.manages_expiry} onChange={(e) => setInvItemForm((p) => ({ ...p, manages_expiry: e.target.checked }))} /> Quản lý hạn</label>
                    <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={invItemForm.is_active} onChange={(e) => setInvItemForm((p) => ({ ...p, is_active: e.target.checked }))} /> Đang dùng</label>
                  </div>
                  {(() => {
                    const lockedOil = !!configEditId && invItemHasMovements
                    const fuelCategory = isFuelCategory(invCategories.find((c) => c.id === invItemForm.category_id))
                    // Mã cũ không phải nhóm nhiên liệu nhưng đã bật sẵn ⇒ vẫn cho tắt (không cho bật lại).
                    const notFuelBlocked = !fuelCategory && !invItemForm.uses_shared_oil_stock
                    const disabledOil = lockedOil || notFuelBlocked
                    return (
                      <div className={`rounded-xl border p-3 ${invItemForm.uses_shared_oil_stock ? "border-amber-200 bg-amber-50" : "border-slate-200 bg-slate-50"}`}>
                        <label className={`flex items-center gap-2 text-sm font-bold ${disabledOil ? "text-slate-400" : "text-slate-700"}`}>
                          <input
                            type="checkbox"
                            checked={invItemForm.uses_shared_oil_stock}
                            disabled={disabledOil}
                            onChange={(e) => setInvItemForm((p) => ({ ...p, uses_shared_oil_stock: e.target.checked }))}
                          />
                          Dùng chung bồn dầu
                        </label>
                        <p className="mt-1 text-xs text-slate-500">
                          Tồn tính theo <b>bồn của từng kho</b> đã chọn ở trên (mọi mã dầu cùng kho dùng chung 1 số tồn), không theo mã. Chứng từ vẫn ghi đúng mã.
                        </p>
                        {lockedOil && (
                          <p className="mt-1 text-xs font-semibold text-rose-600">Mã đã có phát sinh kho — không đổi được tuỳ chọn này.</p>
                        )}
                        {!lockedOil && !fuelCategory && (
                          <p className="mt-1 text-xs font-semibold text-slate-500">Chỉ áp dụng cho nhóm nhiên liệu / dầu (mã nhóm NL… hoặc tên có &ldquo;nhiên liệu&rdquo;, &ldquo;dầu&rdquo;).</p>
                        )}
                        {invItemForm.uses_shared_oil_stock && (
                          invItemForm.selected_warehouse_ids.length === 0 ? (
                            <p className="mt-2 text-xs font-semibold text-amber-700">Chọn kho bồn dầu ở mục &ldquo;Kho chứa&rdquo; phía trên.</p>
                          ) : (
                            <ul className="mt-2 space-y-1 text-xs">
                              {invItemForm.selected_warehouse_ids.map((wId) => {
                                const wh = invWarehouses.find((w) => w.id === wId)
                                const sharers = invItems.filter((it) => it.uses_shared_oil_stock && it.id !== configEditId && (it.default_warehouse_ids || []).includes(wId)).map((it) => it.code)
                                const tank = invOilPools[wId]
                                return (
                                  <li key={wId} className="text-slate-700">
                                    <b className="font-mono">{wh?.code || wId}</b>
                                    {" — bồn "}<b className="tabular-nums">{(tank ?? 0).toLocaleString("vi-VN")}</b>
                                    {sharers.length > 0
                                      ? <span className="text-slate-500">, dùng chung với {sharers.join(", ")}</span>
                                      : <span className="text-amber-700">, chưa có mã dầu nào dùng bồn này</span>}
                                  </li>
                                )
                              })}
                            </ul>
                          )
                        )}
                      </div>
                    )
                  })()}
                </>
              )}
              {configModal === "driver" && (
                <>
                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1.5">Tên tài xế *</label>
                    <input value={dispatchDriverForm.name} onChange={(e) => setDispatchDriverForm((p) => ({ ...p, name: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã tài xế</label>
                      <input value={dispatchDriverForm.code} onChange={(e) => setDispatchDriverForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Số điện thoại</label>
                      <input value={dispatchDriverForm.phone} onChange={(e) => setDispatchDriverForm((p) => ({ ...p, phone: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Số GPLX</label>
                      <input value={dispatchDriverForm.license_number} onChange={(e) => setDispatchDriverForm((p) => ({ ...p, license_number: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" placeholder="VD: 030012345678" />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Hạng bằng</label>
                      <input value={dispatchDriverForm.license_class} onChange={(e) => setDispatchDriverForm((p) => ({ ...p, license_class: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" placeholder="VD: B2, C, D" />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Ngày hết hạn bằng</label>
                      <input type="date" value={dispatchDriverForm.license_expiry} onChange={(e) => setDispatchDriverForm((p) => ({ ...p, license_expiry: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Số CMND/CCCD</label>
                      <input value={dispatchDriverForm.id_number} onChange={(e) => setDispatchDriverForm((p) => ({ ...p, id_number: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1.5">Hồ sơ nhân sự</label>
                    <select
                      value={dispatchDriverForm.staff_id}
                      onChange={(e) => setDispatchDriverForm((p) => ({ ...p, staff_id: e.target.value }))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                    >
                      <option value="">Chưa liên kết</option>
                      {maintStaff
                        .filter((st) => st.id === dispatchDriverForm.staff_id || (st.active && !dispatchDrivers.some((d) => d.staff_id === st.id && d.id !== configEditId)))
                        .map((st) => (
                          <option key={st.id} value={st.id}>{st.ten}{st.ma_nhan_su ? ` (${st.ma_nhan_su})` : ""}{st.loai_nhan_su === "cong_nhan" ? " · Công nhân" : ""}</option>
                        ))}
                    </select>
                    <p className="mt-1 text-[11px] text-slate-500">Liên kết để khi trực ca điểm danh, người lái xe được chọn sẵn đúng xe mình phụ trách.</p>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1.5">Ghi chú</label>
                    <input value={dispatchDriverForm.notes} onChange={(e) => setDispatchDriverForm((p) => ({ ...p, notes: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                  </div>
                  <label className="flex items-center gap-2 text-sm text-slate-700">
                    <input type="checkbox" checked={dispatchDriverForm.is_active} onChange={(e) => setDispatchDriverForm((p) => ({ ...p, is_active: e.target.checked }))} /> Đang dùng
                  </label>
                </>
              )}
              {configModal === "vehicle" && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-bold text-slate-600">Mã xe *</label>
                        {!configEditId && isThueNgoaiType(dispatchVehicleForm.vehicle_type) && (
                          <button
                            type="button"
                            onClick={() => setDispatchVehicleForm((p) => ({
                              ...p,
                              code: suggestTmVehicleCode(p.name.replace(/^thu mua\s+/i, ""), dispatchVehicles.map((v) => v.code)),
                            }))}
                            className="text-[10px] font-bold text-emerald-600 hover:text-emerald-700"
                          >
                            Gợi ý mã
                          </button>
                        )}
                      </div>
                      <input value={dispatchVehicleForm.code} onChange={(e) => setDispatchVehicleForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))} disabled={!!configEditId} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500 disabled:bg-slate-50" />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Thứ tự</label>
                      <input value={dispatchVehicleForm.sort_order} onChange={(e) => setDispatchVehicleForm((p) => ({ ...p, sort_order: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Tên xe *</label>
                      <input value={dispatchVehicleForm.name} onChange={(e) => setDispatchVehicleForm((p) => ({ ...p, name: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Loại xe</label>
                      <input value={dispatchVehicleForm.vehicle_type} onChange={(e) => setDispatchVehicleForm((p) => ({ ...p, vehicle_type: e.target.value }))} list="dispatch-vehicle-type-options" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                      <datalist id="dispatch-vehicle-type-options">
                        {[...new Set(["Thuê ngoài", ...dispatchVehicles.map((v) => v.vehicle_type || "").filter(Boolean)])].map((t) => <option key={t} value={t} />)}
                      </datalist>
                      {isThueNgoaiType(dispatchVehicleForm.vehicle_type) && (
                        <p className="mt-1 text-[11px] text-slate-500">
                          Xe thu mua thuê ngoài: mã theo khách hàng <b>TM&lt;nn&gt;_&lt;TÊN&gt;</b>, Tên xe &quot;Thu mua &lt;khách hàng&gt;&quot;,
                          biển số + tài xế chính &quot;Không xác định&quot;.
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Biển số</label>
                      <input value={dispatchVehicleForm.plate_number} onChange={(e) => setDispatchVehicleForm((p) => ({ ...p, plate_number: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-bold text-slate-600">Tài xế chính *</label>
                        <button
                          type="button"
                          onClick={() => { setVehicleDriverAddOpen(true); setVehicleDriverAddError(""); setVehicleDriverAddForm({ name: "", code: "", phone: "", license_number: "", license_class: "", license_expiry: "", id_number: "", notes: "", is_active: true }) }}
                          className="flex items-center gap-0.5 text-[10px] font-bold text-emerald-600 hover:text-emerald-700"
                        >
                          <Plus size={10} /> Thêm tài xế
                        </button>
                      </div>
                      <input
                        type="text"
                        placeholder="Tìm tài xế..."
                        value={vehicleDriverSearch}
                        onChange={(e) => setVehicleDriverSearch(e.target.value)}
                        className="w-full px-3 py-1.5 border border-slate-200 rounded-t-xl text-xs outline-none focus:border-emerald-400 bg-slate-50"
                      />
                      <select
                        value={dispatchVehicleForm.primary_driver_id}
                        onChange={(e) => {
                          const nextDriver = e.target.value
                          const cur = configEditId ? dispatchVehicleAssignments.find((a) => a.vehicle_id === configEditId && a.is_current) || null : null
                          // Giữ tài xế cũ ⇒ ngày = ngày bắt đầu thật của tài xế đó; đổi tài xế ⇒ mặc định hôm nay (giờ nhà máy).
                          setDispatchVehicleForm((p) => ({
                            ...p,
                            primary_driver_id: nextDriver,
                            effective_from: cur
                              ? cur.driver_id === nextDriver
                                ? cur.effective_from
                                : p.effective_from === cur.effective_from ? getFactoryTodayISO() : p.effective_from
                              : p.effective_from,
                          }))
                          setVehicleDriverSearch("")
                        }}
                        className="w-full px-3 py-2 border border-t-0 border-slate-300 rounded-b-xl text-sm outline-none focus:border-emerald-500"
                        size={Math.min(5, dispatchDrivers.filter(r => (r.is_active || r.id === dispatchVehicleForm.primary_driver_id) && (!vehicleDriverSearch || r.name.toLowerCase().includes(vehicleDriverSearch.toLowerCase()) || (r.code || "").toLowerCase().includes(vehicleDriverSearch.toLowerCase()))).length + 1)}
                      >
                        <option value="">Chọn tài xế</option>
                        {dispatchDrivers
                          .filter((row) => (row.is_active || row.id === dispatchVehicleForm.primary_driver_id) && (!vehicleDriverSearch || row.name.toLowerCase().includes(vehicleDriverSearch.toLowerCase()) || (row.code || "").toLowerCase().includes(vehicleDriverSearch.toLowerCase())))
                          .map((row) => (
                            <option key={row.id} value={row.id}>{row.code ? `${row.code} - ${row.name}` : row.name}</option>
                          ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(() => {
                      const cur = configEditId ? dispatchVehicleAssignments.find((a) => a.vehicle_id === configEditId && a.is_current) || null : null
                      const keepDriver = !!cur && cur.driver_id === dispatchVehicleForm.primary_driver_id
                      return (
                        <div>
                          <label className="text-xs font-bold text-slate-600 block mb-1.5">
                            {cur && !keepDriver ? "Tài xế mới hiệu lực từ *" : "Hiệu lực từ *"}
                          </label>
                          <input
                            type="date"
                            value={dispatchVehicleForm.effective_from}
                            min={cur && !keepDriver ? addDays(cur.effective_from, 1) : undefined}
                            disabled={keepDriver}
                            onChange={(e) => setDispatchVehicleForm((p) => ({ ...p, effective_from: e.target.value }))}
                            className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500 disabled:bg-slate-50 disabled:text-slate-500"
                          />
                          <p className="mt-1 text-[11px] text-slate-500">
                            {keepDriver
                              ? "Ngày bắt đầu của tài xế chính hiện tại — chỉ sửa khi đổi tài xế."
                              : cur
                                ? `Tài xế hiện tại được đóng vào ngày trước ngày này (phải sau ${formatIsoDateVN(cur.effective_from)}).`
                                : "Ngày tài xế chính bắt đầu phụ trách xe."}
                          </p>
                        </div>
                      )
                    })()}
                    <div className="flex items-end">
                      <label className="flex items-center gap-2 text-sm text-slate-700">
                        <input type="checkbox" checked={dispatchVehicleForm.is_active} onChange={(e) => setDispatchVehicleForm((p) => ({ ...p, is_active: e.target.checked }))} /> Đang dùng
                      </label>
                    </div>
                  </div>
                  {secondaryDriversAvailable ? (
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Tài xế phụ</label>
                      <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto rounded-xl border border-slate-200 p-2">
                        {dispatchDrivers
                          .filter((d) => d.id !== dispatchVehicleForm.primary_driver_id && (d.is_active || dispatchVehicleForm.secondary_driver_ids.includes(d.id)))
                          .map((d) => {
                            const on = dispatchVehicleForm.secondary_driver_ids.includes(d.id)
                            return (
                              <button
                                key={d.id}
                                type="button"
                                onClick={() =>
                                  setDispatchVehicleForm((p) => ({
                                    ...p,
                                    secondary_driver_ids: on ? p.secondary_driver_ids.filter((x) => x !== d.id) : [...p.secondary_driver_ids, d.id],
                                  }))
                                }
                                className={`rounded-full border px-3 py-1 text-xs font-bold ${on ? "border-emerald-500 bg-emerald-50 text-emerald-700" : "border-slate-200 text-slate-500 hover:bg-slate-50"}`}
                              >
                                {d.code ? `${d.code} - ${d.name}` : d.name}
                              </button>
                            )
                          })}
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500">Chọn thêm người lái thay (vd lái ca khác). Thay đổi có hiệu lực từ hôm nay, lịch sử được giữ.</p>
                    </div>
                  ) : null}
                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1.5">Ghi chú thay đổi tài xế chính</label>
                    <textarea value={dispatchVehicleForm.note} onChange={(e) => setDispatchVehicleForm((p) => ({ ...p, note: e.target.value }))} rows={3} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500 resize-none" />
                  </div>
                </>
              )}
              {configModal === "delivery-point" && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã điểm *</label>
                      <input value={deliveryPointForm.ma_lo} onChange={(e) => setDeliveryPointForm((p) => ({ ...p, ma_lo: e.target.value.toUpperCase() }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Đội lớn *</label>
                      <input value={deliveryPointForm.doi} onChange={(e) => setDeliveryPointForm((p) => ({ ...p, doi: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Đội nhỏ</label>
                      <input
                        value={deliveryPointForm.doi_nho}
                        onChange={(e) => setDeliveryPointForm((p) => ({ ...p, doi_nho: e.target.value.replace(/,/g, ".").trim() }))}
                        placeholder={deliveryPointForm.doi.trim() ? `${deliveryPointForm.doi.trim()}.1` : "Vd: 1.5"}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                      />
                      <p className="mt-1 text-[11px] text-slate-400">Dạng &quot;&lt;đội lớn&gt;.&lt;số&gt;&quot; (vd 1.5). Để trống nếu chưa gán. Đội nhỏ của điểm là quy ước quản lý, các lô trong phiên có thể thuộc đội nhỏ khác.</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Vĩ độ *</label>
                      <input value={deliveryPointForm.lat} onChange={(e) => setDeliveryPointForm((p) => ({ ...p, lat: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Kinh độ *</label>
                      <input value={deliveryPointForm.lng} onChange={(e) => setDeliveryPointForm((p) => ({ ...p, lng: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Phiên A</label>
                      <input value={deliveryPointForm.phien_a} onChange={(e) => setDeliveryPointForm((p) => ({ ...p, phien_a: e.target.value }))} placeholder="A1, A2, B1" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Phiên B</label>
                      <input value={deliveryPointForm.phien_b} onChange={(e) => setDeliveryPointForm((p) => ({ ...p, phien_b: e.target.value }))} placeholder="A1, B2" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Phiên C</label>
                      <input value={deliveryPointForm.phien_c} onChange={(e) => setDeliveryPointForm((p) => ({ ...p, phien_c: e.target.value }))} placeholder="C1, D2" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Phiên D</label>
                      <input value={deliveryPointForm.phien_d} onChange={(e) => setDeliveryPointForm((p) => ({ ...p, phien_d: e.target.value }))} placeholder="D1, E2" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Thứ tự</label>
                      <input value={deliveryPointForm.sort_order} onChange={(e) => setDeliveryPointForm((p) => ({ ...p, sort_order: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500" />
                    </div>
                    <div className="flex items-end">
                      <label className="flex items-center gap-2 text-sm text-slate-700">
                        <input type="checkbox" checked={deliveryPointForm.is_active} onChange={(e) => setDeliveryPointForm((p) => ({ ...p, is_active: e.target.checked }))} /> Đang hoạt động
                      </label>
                    </div>
                  </div>
                </>
              )}

              {configModal === "forest-plot" && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã ngắn (Ten) *</label>
                      <input
                        value={forestPlotForm.ten}
                        onChange={(e) => setForestPlotForm((p) => ({ ...p, ten: e.target.value.toUpperCase() }))}
                        disabled={!!configEditId}
                        placeholder="VD: J1T"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500 disabled:bg-slate-50"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã đầy đủ</label>
                      <input
                        value={forestPlotForm.ma_lo_full}
                        onChange={(e) => setForestPlotForm((p) => ({ ...p, ma_lo_full: e.target.value }))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Nông trường</label>
                      <input
                        value={forestPlotForm.nong_truong}
                        onChange={(e) => setForestPlotForm((p) => ({ ...p, nong_truong: e.target.value }))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Đội</label>
                      <input
                        type="number"
                        value={forestPlotForm.doi}
                        onChange={(e) => setForestPlotForm((p) => ({ ...p, doi: e.target.value }))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Giống</label>
                      <input
                        value={forestPlotForm.giong}
                        onChange={(e) => setForestPlotForm((p) => ({ ...p, giong: e.target.value }))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Diện tích (ha)</label>
                      <input
                        type="number"
                        step="0.0001"
                        value={forestPlotForm.dien_tich_ha}
                        onChange={(e) => setForestPlotForm((p) => ({ ...p, dien_tich_ha: e.target.value }))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div className="flex items-end">
                      <label className="flex items-center gap-2 text-sm text-slate-700">
                        <input type="checkbox" checked={forestPlotForm.is_active} onChange={(e) => setForestPlotForm((p) => ({ ...p, is_active: e.target.checked }))} />
                        Đang hoạt động
                      </label>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Năm trồng</label>
                      <input
                        type="number"
                        value={forestPlotForm.nam_trong}
                        onChange={(e) => setForestPlotForm((p) => ({ ...p, nam_trong: e.target.value }))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Năm cạo UP</label>
                      <input
                        type="number"
                        value={forestPlotForm.nam_cao_up}
                        onChange={(e) => setForestPlotForm((p) => ({ ...p, nam_cao_up: e.target.value }))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1.5">Vẽ vùng lô vườn trên bản đồ (tùy chọn)</label>
                    <div className="isolate rounded-xl overflow-hidden border border-slate-200">
                      <PolygonDrawMap existingGeometry={forestPlotGeometry} onChange={setForestPlotGeometry} />
                    </div>
                    {forestPlotGeometryCheck && forestPlotGeometryCheck.report.status === "rejected" && (
                      <div className="mt-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                        <p className="font-bold mb-1">⚠️ Không dùng được hình học này — không lưu được:</p>
                        <ul className="space-y-0.5">
                          {forestPlotGeometryCheck.report.problems.map((p, i) => <li key={i}>• {p}</li>)}
                        </ul>
                      </div>
                    )}
                    {forestPlotGeometryCheck && forestPlotGeometryCheck.report.status === "repaired" && (
                      <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
                        <p className="font-bold mb-1">Hệ thống sẽ tự sửa hình học này trước khi lưu:</p>
                        <ul className="space-y-0.5">
                          {forestPlotGeometryCheck.report.applied.map((a, i) => <li key={i}>• {a}</li>)}
                        </ul>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
        </ModalShell>
      )}

      {vehicleDriverAddOpen && (
        <ModalShell
          title="Thêm tài xế mới"
          onClose={() => setVehicleDriverAddOpen(false)}
          maxWidth="lg"
          zIndexClassName="z-[60]"
          footer={
            <>
              <button onClick={() => setVehicleDriverAddOpen(false)} className="px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Hủy</button>
              <button
                onClick={() => void handleVehicleDriverAdd()}
                disabled={vehicleDriverAddSaving}
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-md disabled:opacity-50"
              >
                {vehicleDriverAddSaving ? "Đang lưu..." : "Lưu"}
              </button>
            </>
          }
        >
            <div className="space-y-4">
              {vehicleDriverAddError && (
                <div className="flex items-center gap-2 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span>{vehicleDriverAddError}</span>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Tên tài xế *</label>
                  <input
                    value={vehicleDriverAddForm.name}
                    onChange={(e) => setVehicleDriverAddForm((p) => ({ ...p, name: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                    placeholder="Họ và tên"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã tài xế</label>
                  <input
                    value={vehicleDriverAddForm.code}
                    onChange={(e) => setVehicleDriverAddForm((p) => ({ ...p, code: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500 font-mono"
                    placeholder="VD: TX01"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Điện thoại</label>
                  <input
                    value={vehicleDriverAddForm.phone}
                    onChange={(e) => setVehicleDriverAddForm((p) => ({ ...p, phone: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                    placeholder="Số điện thoại"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Số CMND/CCCD</label>
                  <input
                    value={vehicleDriverAddForm.id_number}
                    onChange={(e) => setVehicleDriverAddForm((p) => ({ ...p, id_number: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                    placeholder="Số CMND/CCCD"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Số GPLX</label>
                  <input
                    value={vehicleDriverAddForm.license_number}
                    onChange={(e) => setVehicleDriverAddForm((p) => ({ ...p, license_number: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                    placeholder="Số giấy phép lái xe"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Hạng bằng lái</label>
                  <input
                    value={vehicleDriverAddForm.license_class}
                    onChange={(e) => setVehicleDriverAddForm((p) => ({ ...p, license_class: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                    placeholder="VD: B2, C, D..."
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Ngày hết hạn bằng lái</label>
                <input
                  type="date"
                  value={vehicleDriverAddForm.license_expiry}
                  onChange={(e) => setVehicleDriverAddForm((p) => ({ ...p, license_expiry: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Ghi chú</label>
                <textarea
                  value={vehicleDriverAddForm.notes}
                  onChange={(e) => setVehicleDriverAddForm((p) => ({ ...p, notes: e.target.value }))}
                  rows={2}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500 resize-none"
                  placeholder="Ghi chú thêm..."
                />
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={vehicleDriverAddForm.is_active}
                  onChange={(e) => setVehicleDriverAddForm((p) => ({ ...p, is_active: e.target.checked }))}
                  className="w-4 h-4 rounded accent-emerald-600"
                />
                <span className="text-sm font-semibold text-slate-700">Đang sử dụng</span>
              </label>
            </div>
        </ModalShell>
      )}

      {assignmentHistoryVehicleId && (
        <ModalShell
          title={
            <span>
              <span className="block">Lịch sử tài xế chính</span>
              <span className="text-sm font-normal text-slate-500 mt-1 block">
                {dispatchVehicles.find((row) => row.id === assignmentHistoryVehicleId)?.name || ""}
              </span>
            </span>
          }
          onClose={() => setAssignmentHistoryVehicleId(null)}
          maxWidth="2xl"
        >
          <ResponsiveTableWrapper>
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    {["Tài xế", "Hiệu lực từ", "Hiệu lực đến", "Trạng thái", "Ghi chú"].map((h) => (
                      <th key={h} className="px-4 py-3 text-left text-xs font-bold text-slate-500">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedVehicleAssignmentHistory.length === 0 ? (
                    <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">Chưa có lịch sử thay đổi</td></tr>
                  ) : selectedVehicleAssignmentHistory.map((row) => (
                    <tr key={row.id}>
                      <td className="px-4 py-3 font-semibold text-slate-800">{row.driver_name}</td>
                      <td className="px-4 py-3 text-slate-500">{row.effective_from}</td>
                      <td className="px-4 py-3 text-slate-500">{row.effective_to || "Hiện tại"}</td>
                      <td className="px-4 py-3">
                        <span className={"px-2 py-0.5 rounded-full text-xs font-bold " + (row.is_current ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500")}>
                          {row.is_current ? "Đang áp dụng" : "Đã đóng"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-500">{row.note || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
          </ResponsiveTableWrapper>
        </ModalShell>
      )}

      {configDelConfirm && (
        <ModalShell
          title={
            <span className="flex items-center gap-3">
              <span className="p-2 bg-red-100 text-red-600 rounded-xl"><AlertTriangle size={18} /></span>
              {`Xóa "${configDelConfirm.label}"?`}
            </span>
          }
          onClose={() => setConfigDelConfirm(null)}
          maxWidth="sm"
          footer={
            <>
              <button onClick={() => setConfigDelConfirm(null)} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Hủy</button>
              <button onClick={() => void deleteConfigItem()} disabled={configSaving} className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl disabled:opacity-50">
                {configSaving ? "Đang xóa..." : "Xóa"}
              </button>
            </>
          }
        >
            <p className="text-sm text-slate-500">Hành động này không thể hoàn tác.</p>
        </ModalShell>
      )}

      {/* ── Tab ISO & Văn bản ── */}
      {tab === "iso-vanban" && (
        <div className="space-y-4">
          {/* Tab header */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-md overflow-hidden">
            <div className="bg-gradient-to-r from-violet-50 to-indigo-50 px-6 py-4 border-b border-slate-200 flex items-center gap-2">
              <FileText size={16} className="text-violet-600" />
              <span className="font-extrabold text-slate-700">ISO & Văn bản nội bộ</span>
            </div>

            {/* Sub-tabs */}
            <div className="px-6 pt-4 flex flex-wrap gap-2 border-b border-slate-100">
              {([{ key: "chu-ky" as const, label: "Chữ ký cá nhân", icon: KeyRound }]).map((st) => (
                <button
                  key={st.key}
                  onClick={() => setIsoVanBanTab(st.key)}
                  className={
                    "flex items-center gap-1.5 px-4 py-2 text-sm font-bold rounded-t-xl border-b-2 transition-all " +
                    (isoVanBanTab === st.key
                      ? "text-violet-700 border-violet-500 bg-violet-50"
                      : "text-slate-500 border-transparent hover:bg-slate-50")
                  }
                >
                  <st.icon size={14} />
                  {st.label}
                </button>
              ))}
            </div>

            {/* Sub-tab: Chữ ký cá nhân */}
            {isoVanBanTab === "chu-ky" && (
              <div className="p-6 space-y-8">
                {/* Ảnh chữ ký */}
                <div>
                  <h3 className="text-sm font-extrabold text-slate-700 mb-1 flex items-center gap-2">
                    <ImagePlus size={15} className="text-violet-500" />
                    Ảnh chữ ký
                  </h3>
                  <p className="text-xs text-slate-500 mb-4">
                    Tải lên ảnh chữ ký tay của bạn dạng PNG, nền trắng hoặc trong suốt. Ảnh này sẽ được nhúng vào tài liệu khi bạn ký duyệt.
                  </p>

                  <div className="flex items-start gap-6">
                    {/* Preview */}
                    <div className="w-48 h-24 border-2 border-dashed border-slate-200 rounded-xl flex items-center justify-center bg-slate-50 overflow-hidden shrink-0">
                      {signatureUrl ? (
                        <img
                          src={signatureUrl}
                          alt="Chữ ký"
                          className="max-w-full max-h-full object-contain p-2"
                        />
                      ) : (
                        <div className="text-center">
                          <ImagePlus size={24} className="mx-auto mb-1 text-slate-300" />
                          <p className="text-xs text-slate-400">Chưa có ảnh</p>
                        </div>
                      )}
                    </div>

                    {/* Upload button */}
                    <div className="space-y-2">
                      <input
                        ref={signatureInputRef}
                        type="file"
                        accept="image/png"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          if (file) void handleSignatureUpload(file)
                          e.target.value = ""
                        }}
                      />
                      <button
                        onClick={() => signatureInputRef.current?.click()}
                        disabled={signatureUploading}
                        className="flex items-center gap-2 px-4 py-2 bg-violet-600 hover:bg-violet-700 text-white text-sm font-bold rounded-xl disabled:opacity-50 transition-all"
                      >
                        <ImagePlus size={14} />
                        {signatureUploading ? "Đang tải lên..." : signatureUrl ? "Thay đổi ảnh chữ ký" : "Tải lên ảnh chữ ký"}
                      </button>
                      <p className="text-xs text-slate-400">Định dạng: PNG · Nên dùng nền trắng hoặc trong suốt</p>
                    </div>
                  </div>

                  {sigMsg && (
                    <div className={`mt-3 px-4 py-2.5 rounded-xl text-sm font-medium flex items-center gap-2 ${sigMsg.ok ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
                      {sigMsg.ok ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
                      {sigMsg.text}
                    </div>
                  )}
                </div>

                <div className="border-t border-slate-100" />

                {/* PIN ký duyệt */}
                <div>
                  <h3 className="text-sm font-extrabold text-slate-700 mb-1 flex items-center gap-2">
                    <KeyRound size={15} className="text-violet-500" />
                    PIN ký duyệt
                    {hasPinSet && (
                      <span className="px-2 py-0.5 bg-emerald-100 text-emerald-700 text-xs font-bold rounded-full">Đã thiết lập</span>
                    )}
                  </h3>
                  <p className="text-xs text-slate-500 mb-4">
                    PIN 4–6 chữ số dùng để xác nhận danh tính khi ký duyệt tài liệu. Giữ bí mật, không chia sẻ cho người khác.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-lg">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">
                        {hasPinSet ? "PIN mới" : "Tạo PIN"}
                      </label>
                      <div className="relative">
                        <input
                          type={pinForm.showPin ? "text" : "password"}
                          inputMode="numeric"
                          pattern="[0-9]*"
                          maxLength={6}
                          placeholder="4–6 chữ số"
                          value={pinForm.pin}
                          onChange={(e) => setPinForm((p) => ({ ...p, pin: e.target.value.replace(/\D/g, "") }))}
                          className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-violet-500 pr-9 font-mono tracking-widest"
                        />
                        <button
                          type="button"
                          onClick={() => setPinForm((p) => ({ ...p, showPin: !p.showPin }))}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        >
                          {pinForm.showPin ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Xác nhận PIN</label>
                      <input
                        type={pinForm.showPin ? "text" : "password"}
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={6}
                        placeholder="Nhập lại PIN"
                        value={pinForm.pinConfirm}
                        onChange={(e) => setPinForm((p) => ({ ...p, pinConfirm: e.target.value.replace(/\D/g, "") }))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-violet-500 font-mono tracking-widest"
                      />
                    </div>
                  </div>

                  {pinMsg && (
                    <div className={`mt-3 px-4 py-2.5 rounded-xl text-sm font-medium flex items-center gap-2 max-w-lg ${pinMsg.ok ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
                      {pinMsg.ok ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
                      {pinMsg.text}
                    </div>
                  )}

                  <div className="mt-4">
                    <button
                      onClick={() => void handleSetPin()}
                      disabled={pinSaving || !pinForm.pin || !pinForm.pinConfirm}
                      className="flex items-center gap-2 px-5 py-2.5 bg-violet-600 hover:bg-violet-700 text-white text-sm font-bold rounded-xl disabled:opacity-50 transition-all"
                    >
                      <KeyRound size={14} />
                      {pinSaving ? "Đang lưu..." : hasPinSet ? "Đổi PIN" : "Thiết lập PIN"}
                    </button>
                  </div>
                </div>
                <div className="border-t border-slate-100" />

                <div>
                  <h3 className="text-sm font-extrabold text-slate-700 mb-1 flex items-center gap-2">
                    <Lock size={15} className="text-violet-500" />
                    Đổi mật khẩu đăng nhập
                  </h3>
                  <p className="text-xs text-slate-500 mb-4">
                    Khi đổi mật khẩu, hệ thống sẽ yêu cầu nhập mật khẩu hiện tại, PIN cũ và xác nhận thêm bằng OTP gửi qua email cá nhân.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-lg">
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Mật khẩu mới</label>
                      <input
                        type={passwordForm.show ? "text" : "password"}
                        value={passwordForm.password}
                        onChange={(e) => setPasswordForm((p) => ({ ...p, password: e.target.value }))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-violet-500"
                        placeholder="Tối thiểu 6 ký tự"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Xác nhận mật khẩu mới</label>
                      <input
                        type={passwordForm.show ? "text" : "password"}
                        value={passwordForm.confirm}
                        onChange={(e) => setPasswordForm((p) => ({ ...p, confirm: e.target.value }))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-violet-500"
                        placeholder="Nhập lại mật khẩu mới"
                      />
                    </div>
                  </div>

                  <label className="mt-3 inline-flex items-center gap-2 cursor-pointer text-sm text-slate-600">
                    <input
                      type="checkbox"
                      checked={passwordForm.show}
                      onChange={(e) => setPasswordForm((p) => ({ ...p, show: e.target.checked }))}
                      className="w-4 h-4 rounded accent-violet-600"
                    />
                    Hiện mật khẩu mới
                  </label>

                  {passwordMsg && (
                    <div className={`mt-3 px-4 py-2.5 rounded-xl text-sm font-medium flex items-center gap-2 max-w-lg ${passwordMsg.ok ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
                      {passwordMsg.ok ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
                      {passwordMsg.text}
                    </div>
                  )}

                  <div className="mt-4">
                    <button
                      onClick={() => void handleChangePassword()}
                      disabled={passwordSaving || !passwordForm.password || !passwordForm.confirm}
                      className="flex items-center gap-2 px-5 py-2.5 bg-slate-800 hover:bg-slate-900 text-white text-sm font-bold rounded-xl disabled:opacity-50 transition-all"
                    >
                      <Lock size={14} />
                      {passwordSaving ? "Đang chuẩn bị..." : "Đổi mật khẩu"}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Tab KPI & 5S ── */}
      {tab === "kpi-5s" && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-md overflow-hidden">
            <div className="bg-gradient-to-r from-violet-50 to-indigo-50 px-6 py-4 border-b border-slate-200 flex items-center gap-2">
              <Target size={16} className="text-violet-600" />
              <span className="font-extrabold text-slate-700">KPI &amp; 5S</span>
            </div>

            <div className="px-6 pt-4 flex flex-wrap gap-2 border-b border-slate-100">
              {([
                { key: "vi-tri" as const, label: "Vị trí 5S", icon: SlidersHorizontal },
                { key: "khu-vuc" as const, label: "Khu vực", icon: Target },
                { key: "tieu-chi" as const, label: "Khung tiêu chí KPI", icon: ListChecks },
                { key: "trong-so" as const, label: "Trọng số công thức", icon: Scale },
              ]).map((st) => (
                <button
                  key={st.key}
                  onClick={() => setKpi5sTab(st.key)}
                  className={
                    "flex items-center gap-1.5 px-4 py-2 text-sm font-bold rounded-t-xl border-b-2 transition-all " +
                    (kpi5sTab === st.key
                      ? "text-violet-700 border-violet-500 bg-violet-50"
                      : "text-slate-500 border-transparent hover:bg-slate-50")
                  }
                >
                  <st.icon size={14} />
                  {st.label}
                </button>
              ))}
            </div>

            {kpi5sTab === "vi-tri" && (
              <div className="p-6">
                <Kpi5sLocationsTab
                  factoryId={factoryId}
                  canManage={canManageKpi5s}
                  currentUserId={user?.id || ""}
                  userOptions={activeProfilesForLink.map((p) => ({
                    id: p.id,
                    label: p.full_name ? `${p.full_name} (${p.username})` : p.username,
                  }))}
                />
              </div>
            )}

            {kpi5sTab === "khu-vuc" && (
              <div className="p-6">
                <Kpi5sZonesTab factoryId={factoryId} canManage={canManageKpi5s} />
              </div>
            )}

            {kpi5sTab === "tieu-chi" && (
              <div className="p-6">
                <KpiCriteriaTab factoryId={factoryId} canManage={canManageKpiConfig} />
              </div>
            )}

            {kpi5sTab === "trong-so" && (
              <div className="p-6">
                <KpiScoreWeightsTab factoryId={factoryId} canManage={canManageKpiConfig} />
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Tab Chấm công (GĐ C0) ── */}
      {tab === "attendance" && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-md overflow-hidden">
            <div className="bg-gradient-to-r from-emerald-50 to-teal-50 px-6 py-4 border-b border-slate-200 flex items-center gap-2">
              <ListChecks size={16} className="text-emerald-600" />
              <span className="font-extrabold text-slate-700">Chấm công</span>
            </div>
            <div className="p-6">
              <AttendanceConfigTab factoryId={factoryId} canManage={canManageAttendanceConfig} isAdmin={isAdmin} />
            </div>
          </div>
        </div>
      )}

      {sensitiveActionModal && (
        <ModalShell
          title={sensitiveActionModal.title}
          onClose={closeSensitiveActionModal}
          maxWidth="md"
          zIndexClassName="z-[80]"
          backdropClassName="bg-slate-950/50"
          footer={
            <>
              <button
                onClick={closeSensitiveActionModal}
                className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
              >
                Hủy
              </button>
              <button
                onClick={() => void (sensitiveActionModal.challengeId ? confirmSensitiveAction() : requestSensitiveOtp())}
                disabled={
                  sensitiveActionLoading ||
                  (!sensitiveActionModal.challengeId
                    ? !sensitiveActionModal.currentPassword || !sensitiveActionModal.currentPin
                    : !sensitiveActionModal.otp)
                }
                className="px-4 py-2.5 bg-violet-600 hover:bg-violet-700 text-white text-sm font-bold rounded-xl disabled:opacity-50"
              >
                {sensitiveActionLoading
                  ? "Đang xử lý..."
                  : sensitiveActionModal.challengeId
                    ? sensitiveActionModal.submitLabel
                    : "Gửi OTP"}
              </button>
            </>
          }
        >
            <p className="text-sm text-slate-500 -mt-2 mb-4">
              {sensitiveActionModal.challengeId
                ? `Nhập OTP đã gửi đến ${sensitiveActionModal.maskedEmail || "email cá nhân"} để tiếp tục.`
                : "Xác minh bằng mật khẩu hiện tại, PIN cũ và OTP email trước khi hệ thống cho phép thay đổi."}
            </p>
            <div className="space-y-4">
              {!sensitiveActionModal.challengeId ? (
                <>
                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1.5">Mật khẩu hiện tại</label>
                    <input
                      type="password"
                      value={sensitiveActionModal.currentPassword}
                      onChange={(e) => {
                        const value = e.target.value
                        setSensitiveActionModal((prev) => prev ? { ...prev, currentPassword: value } : prev)
                        setSensitiveActionError("")
                      }}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-violet-500"
                      placeholder="Nhập mật khẩu hiện tại"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1.5">PIN cũ</label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      value={sensitiveActionModal.currentPin}
                      onChange={(e) => {
                        const value = e.target.value.replace(/\D/g, "")
                        setSensitiveActionModal((prev) => prev ? { ...prev, currentPin: value } : prev)
                        setSensitiveActionError("")
                      }}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-violet-500 font-mono tracking-widest"
                      placeholder="Nhập PIN cũ"
                    />
                  </div>
                </>
              ) : (
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã OTP</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={sensitiveActionModal.otp}
                    onChange={(e) => {
                      const value = e.target.value.replace(/\D/g, "")
                      setSensitiveActionModal((prev) => prev ? { ...prev, otp: value } : prev)
                      setSensitiveActionError("")
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-violet-500 font-mono tracking-[0.35em]"
                    placeholder="6 chữ số"
                  />
                </div>
              )}

              {sensitiveActionError && (
                <div className="px-4 py-2.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-center gap-2">
                  <AlertTriangle size={14} />
                  {sensitiveActionError}
                </div>
              )}
            </div>
        </ModalShell>
      )}

      {adminResetPwdModal && (
        <ModalShell
          title={`Đặt lại mật khẩu: ${adminResetPwdModal.profile.full_name} (${adminResetPwdModal.profile.username})`}
          onClose={() => setAdminResetPwdModal(null)}
          maxWidth="sm"
          footer={
            <>
              <button
                onClick={() => setAdminResetPwdModal(null)}
                className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
              >
                Hủy
              </button>
              <button
                onClick={handleAdminResetPassword}
                disabled={adminResetPwdModal.loading}
                className="px-4 py-2.5 bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold rounded-xl disabled:opacity-50 flex items-center gap-2 shadow-sm transition-all"
              >
                <KeyRound size={14} />
                {adminResetPwdModal.loading ? "Đang xử lý..." : "Đặt lại mật khẩu"}
              </button>
            </>
          }
        >
          <div className="space-y-4">
            <p className="text-sm text-slate-500 -mt-2">
              Quản trị viên có thể trực tiếp đặt lại mật khẩu mới cho người dùng này mà không cần mã OTP hay mật khẩu cũ.
            </p>
            {adminResetPwdModal.error && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600 flex items-center gap-2">
                <AlertTriangle size={14} /> {adminResetPwdModal.error}
              </div>
            )}
            {adminResetPwdModal.success && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-700 flex items-center gap-2">
                <CheckCircle2 size={14} /> {adminResetPwdModal.success}
              </div>
            )}
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1.5">Mật khẩu mới (tối thiểu 6 ký tự) *</label>
              <div className="relative">
                <input
                  type={adminResetPwdModal.show ? "text" : "password"}
                  value={adminResetPwdModal.newPassword}
                  onChange={(e) => {
                    const val = e.target.value
                    setAdminResetPwdModal((prev) => (prev ? { ...prev, newPassword: val, error: "" } : null))
                  }}
                  className="w-full px-3 py-2 pr-10 border border-slate-300 rounded-xl text-sm outline-none focus:border-amber-500 font-mono"
                  placeholder="Nhập mật khẩu mới"
                />
                <button
                  type="button"
                  onClick={() => setAdminResetPwdModal((prev) => (prev ? { ...prev, show: !prev.show } : null))}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {adminResetPwdModal.show ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
          </div>
        </ModalShell>
      )}

      {adminResetPinModal && (
        <ModalShell
          title={`Đặt lại mã PIN ký số: ${adminResetPinModal.profile.full_name} (${adminResetPinModal.profile.username})`}
          onClose={() => setAdminResetPinModal(null)}
          maxWidth="sm"
          footer={
            <>
              <button
                onClick={() => setAdminResetPinModal(null)}
                className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
              >
                Hủy
              </button>
              <button
                onClick={handleAdminResetPin}
                disabled={adminResetPinModal.loading}
                className="px-4 py-2.5 bg-purple-600 hover:bg-purple-700 text-white text-sm font-bold rounded-xl disabled:opacity-50 flex items-center gap-2 shadow-sm transition-all"
              >
                <Fingerprint size={14} />
                {adminResetPinModal.loading ? "Đang xử lý..." : "Đặt lại mã PIN"}
              </button>
            </>
          }
        >
          <div className="space-y-4">
            <p className="text-sm text-slate-500 -mt-2">
              Quản trị viên có thể trực tiếp cấp lại mã PIN ký số điện tử (4-6 chữ số) cho người dùng này.
            </p>
            {adminResetPinModal.error && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600 flex items-center gap-2">
                <AlertTriangle size={14} /> {adminResetPinModal.error}
              </div>
            )}
            {adminResetPinModal.success && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-700 flex items-center gap-2">
                <CheckCircle2 size={14} /> {adminResetPinModal.success}
              </div>
            )}
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã PIN mới (4-6 chữ số) *</label>
              <div className="relative">
                <input
                  type={adminResetPinModal.show ? "text" : "password"}
                  inputMode="numeric"
                  maxLength={6}
                  value={adminResetPinModal.newPin}
                  onChange={(e) => {
                    const val = e.target.value.replace(/\D/g, "")
                    setAdminResetPinModal((prev) => (prev ? { ...prev, newPin: val, error: "" } : null))
                  }}
                  className="w-full px-3 py-2 pr-10 border border-slate-300 rounded-xl text-sm outline-none focus:border-purple-500 font-mono tracking-widest text-center text-lg"
                  placeholder="VD: 123456"
                />
                <button
                  type="button"
                  onClick={() => setAdminResetPinModal((prev) => (prev ? { ...prev, show: !prev.show } : null))}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {adminResetPinModal.show ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  )
}
