"use client"

import { use, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import {
  AlertCircle, AlertTriangle, ArrowLeft, Ban, Check, CheckCircle2, ChevronDown, ChevronUp, Coins, Download, Eye, ExternalLink, FileSignature, FileText, GitBranch, ImagePlus, Link2, Loader2, Pencil, PenTool, Plus,
  Printer, QrCode, RefreshCw, RotateCcw, Save, Send, ShoppingCart, Trash2, Users, Wrench, X,
} from "lucide-react"
import { getActiveFactoryId, getFreshAuthSession, hasPermission, hydrateActiveSession, type SessionUser } from "@/lib/auth"
import { supabase } from "@/lib/supabase"
import { MaintenanceShell } from "../../_components/maintenance-shell"
import { RecordAllocateModal } from "@/app/dashboard/purchase/_components/line-allocation"
import { fetchAllocationCandidates } from "@/app/dashboard/purchase/_components/allocation-client"

function fmtDateVi(dateStr?: string | null): string {
  if (!dateStr) return "—"
  try {
    const d = new Date(dateStr)
    if (isNaN(d.getTime())) return dateStr
    return d.toLocaleDateString("vi-VN")
  } catch {
    return dateStr
  }
}

function fmtDateTimeVi(dateStr?: string | null): string {
  if (!dateStr) return "—"
  try {
    const d = new Date(dateStr)
    if (isNaN(d.getTime())) return dateStr
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} ${d.toLocaleDateString("vi-VN")}`
  } catch {
    return dateStr
  }
}
import {
  BO_PHAN_LIST,
  currencySymbol,
  generateMaBB,
  loadMaintenanceAssets,
  loadMaintenanceStaff,
  canSeeMaintenanceRecordCost,
  suggestLoaiSuaChua,
  trangThaiLabel,
  type MaintenanceAsset,
  type MaintenanceRecord,
  type MaintenanceRecordLine,
  type MaintenanceStaff,
} from "../../_components/maintenance-data"
import { ExtMaterialModal, type CreatedExtMaterial, type ExtCatalogItem, type ExtMaterialFormValues } from "../../_components/ext-material-modal"
import { KpiLinkPrompt } from "@/app/dashboard/_components/kpi-link-prompt"
import { prepareImageForUpload, withRetry } from "@/lib/image-upload"
import { CURRENCIES, convertCurrency, setCurrencyRates } from "@/lib/currency"
import { MaintenanceSignModal, loadRecordForSigning } from "../_components/maintenance-sign-modal"
import { ReasonConfirmDialog } from "@/app/dashboard/_components/reason-confirm-dialog"
import { authFetch } from "@/lib/auth-fetch"
import { extPriceLabel, type ResolvedExtPrice } from "@/lib/maintenance-ext-price-shared"
import { DEFAULT_REPAIR_THRESHOLD_USD, formatRepairThreshold, getRepairThresholdUsd, setRepairThresholdUsd } from "@/lib/maintenance-threshold"
import type { KtRecordStatus } from "@/lib/maintenance-kt"
import type { RecordLinkedPurchase } from "@/lib/maintenance-record-close"
import { describeKtShortage } from "@/lib/maintenance-kt-message"
import { PURCHASE_STATUS_LABEL, formatSoPhieu, type PurchaseStatus } from "@/lib/purchase/types"
import type { MaintenanceSigningStatus } from "../_components/maintenance-sign-types"
import { SignStatusBadge } from "@/app/dashboard/_components/sign-status-badge"
import { computeMyTurn } from "@/app/dashboard/_components/signing-my-turn"
import { DetailSplitLayout } from "@/app/dashboard/_components/doc-ui/detail-split-layout"
import { pickReturnAction } from "@/app/dashboard/_components/doc-ui/mobile-sign-bar"
import { DetailPageHeader, HeaderButton } from "@/app/dashboard/_components/doc-ui/detail-page-header"
import { HeaderQr } from "@/app/dashboard/_components/doc-ui/header-qr"
import { DocViewer } from "@/app/dashboard/_components/doc-ui/doc-viewer"
import { useIsDesktop } from "@/app/dashboard/_components/doc-ui/use-is-desktop"
import { InspectorCard, MetaList, MetaRow, StatusSummaryBar } from "@/app/dashboard/_components/doc-ui/inspector-card"
import { SignActionBox, type SignAction } from "@/app/dashboard/_components/doc-ui/sign-action-box"
import { TimelineProgress, TimelineSteps, type TimelineStepItem } from "@/app/dashboard/_components/doc-ui/timeline-steps"
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { openSecureFile } from "@/app/dashboard/_components/secure-file-open"
import { useSigningReturn } from "@/app/dashboard/_components/use-signing-return"
import { buildMaintenanceDraftPdfBytes, withMaintenancePdfCostVisible, type MaintenanceSignBundle } from "@/lib/maintenance-pdf"

type InventoryItemOption = {
  id: string
  code: string
  name: string
  unit: string
  specification?: string | null
  default_warehouse_ids: string[]
  manages_lot: boolean
  category_id: string | null
  currentStock: number
  // Kho dùng để kiểm tra/ghi sổ tồn: ưu tiên kho is_primary trong
  // inventory_item_warehouse_rules, fallback default_warehouse_ids[0]
  primaryWarehouseId: string | null
  primaryWarehouseCode: string | null
  // Đơn giá master data — tự điền vào Đơn giá/Loại tiền khi chọn vật tư "Trong kho"
  don_gia: number
  loai_tien: string
  // Dịch vụ gia công ngoài — không có tồn kho, chỉ chọn được ở nguồn "Gia công ngoài"
  la_dich_vu: boolean
}

type MaterialNguon = "trong_kho" | "ben_ngoai" | "gia_cong"

const NGUON_LABEL: Record<MaterialNguon, string> = {
  ben_ngoai: "Mua ngoài",
  trong_kho: "Trong kho",
  gia_cong: "Gia công ngoài",
}

type DispatchVehicle = {
  id: string
  code: string
  name: string
  vehicle_type: string | null
  plate_number: string | null
  currentDriverName: string | null
}

type DraftMaterial = {
  id: string
  nguon: MaterialNguon
  inventory_item_id: string
  ten_vat_tu: string
  dvt: string
  so_luong: string
  don_gia: string
  loai_tien: string
  /** 20261243 — phòng ban chi trả (departments.code); NMCB = Nhà máy. Chỉ có nghĩa với Mua ngoài / Gia công ngoài. */
  nguon_chi: string
}

type DraftLine = {
  id: string // temp id for UI
  db_id?: string // real DB id if editing
  asset_id: string
  dispatch_vehicle_id?: string
  ten_tb: string
  ma_tb: string
  ten_tai_xe: string
  noi_dung: string
  nguyen_nhan: string
  cac_khac_phuc: string
  loai_sua_chua: string
  chi_phi_dk: string
  loai_tien: string
  cong_tho: string
  nhien_lieu_su_dung: string
  dvt_do: string
  so_luong_do: string
  km_dong_ho: string
  chat_luong: string
  image_urls: string[]
  materials: DraftMaterial[]
  expanded: boolean
}

type InventoryCategory = {
  id: string
  code: string
  name: string
}

const IMAGE_BUCKET = "order-files"
// Nhóm nhân sự hợp lệ cho "Người thực hiện" — chỉ người trực tiếp làm công việc bảo trì
// (xem Cài đặt → Bảo trì → Nhân sự bảo trì để gán nhóm cho từng người). "Nhân viên phụ trách"
// KHÔNG lọc theo nhóm — dùng toàn bộ nhân sự đang hoạt động của nhà máy (xem eligibleStaff).
const NGUOI_THUC_HIEN_GROUP_NAMES = ["Cơ điện", "Bảo trì", "Cơ khí"]

function sanitizeFilename(name: string) {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_")
}

function emptyMaterial(): DraftMaterial {
  return { id: crypto.randomUUID(), nguon: "ben_ngoai", inventory_item_id: "", ten_vat_tu: "", dvt: "", so_luong: "", don_gia: "", loai_tien: "USD", nguon_chi: "NMCB" }
}

// "Chi phí ước tính" cấp thiết bị/dòng tự tổng hợp từ danh sách vật tư của đúng dòng đó — quy đổi
// mỗi vật tư về USD (theo loai_tien riêng của vật tư), cộng tổng, rồi quy về targetCurrency (loại
// tiền đang chọn cho dòng). Không tính cong_tho (chi phí công thợ, field riêng).
function computeLineChiPhiFromMaterials(materials: DraftMaterial[], targetCurrency: string): number {
  let totalUsd = 0
  for (const m of materials) {
    const soLuong = parseFloat(m.so_luong) || 0
    const donGia = parseFloat(m.don_gia) || 0
    if (soLuong <= 0 || donGia <= 0) continue
    totalUsd += convertCurrency(soLuong * donGia, m.loai_tien || "USD", "USD")
  }
  return convertCurrency(totalUsd, "USD", targetCurrency)
}

function fmtPriceChange(from: number, fromTien: string, to: number, toTien: string): string {
  return `Đã cập nhật ${from.toLocaleString("vi-VN")}${fromTien !== toTien ? ` ${fromTien}` : ""} → ${to.toLocaleString("vi-VN")} ${toTien}`
}

const EXT_PRICE_NGUON = ["ben_ngoai", "gia_cong"]

function emptyLine(asset?: MaintenanceAsset): DraftLine {
  return {
    id: crypto.randomUUID(),
    asset_id: asset?.id || "",
    ten_tb: asset?.ten_tb || "",
    ma_tb: asset?.ma_tb || "",
    ten_tai_xe: "",
    dispatch_vehicle_id: undefined,
    noi_dung: "",
    nguyen_nhan: "",
    cac_khac_phuc: "",
    loai_sua_chua: "nho",
    chi_phi_dk: "0",
    loai_tien: "USD",
    cong_tho: "0",
    nhien_lieu_su_dung: "",
    dvt_do: "",
    so_luong_do: "",
    km_dong_ho: "",
    chat_luong: "Đạt",
    image_urls: [],
    materials: [],
    expanded: true,
  }
}

function emptyLineFromVehicle(v: DispatchVehicle): DraftLine {
  return {
    id: crypto.randomUUID(),
    asset_id: "",
    dispatch_vehicle_id: v.id,
    ten_tb: v.name,
    ma_tb: v.code,
    ten_tai_xe: v.currentDriverName || "",
    noi_dung: "",
    nguyen_nhan: "",
    cac_khac_phuc: "",
    loai_sua_chua: "nho",
    chi_phi_dk: "0",
    loai_tien: "USD",
    cong_tho: "0",
    nhien_lieu_su_dung: "",
    dvt_do: "",
    so_luong_do: "",
    km_dong_ho: "",
    chat_luong: "Đạt",
    image_urls: [],
    materials: [],
    expanded: true,
  }
}

export default function MaintenanceRecordFormPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const isNew = id === "new"
  const router = useRouter()
  const [isEditMode, setIsEditMode] = useState(isNew)

  const [factoryId, setFactoryId] = useState<string | null>(null)
  const [user, setUser] = useState<SessionUser | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [dangerDialog, setDangerDialog] = useState<"cancel" | "reverse" | "delete" | "cancel-sign" | null>(null)
  // Phiếu đề nghị mua liên quan biên bản (hộp Huỷ / Xoá biên bản): null = đang tải / chưa tải.
  const [linkedPurchases, setLinkedPurchases] = useState<RecordLinkedPurchase[] | null>(null)
  const [linkedPurchasesError, setLinkedPurchasesError] = useState<string | null>(null)
  const [cancelLinkedPurchases, setCancelLinkedPurchases] = useState(true)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null)
  const [record, setRecord] = useState<MaintenanceRecord | null>(null)

  // Ký duyệt điện tử (Giai đoạn 5, bundle su_co_nho) — chạy song song với cho_duyet/da_duyet,
  // không đụng luồng phê duyệt hiện có. Chỉ áp dụng cho biên bản Sửa chữa đã đủ điều kiện in
  // "su_co_nho" (xem điều kiện IIFE ở khối nút "In biên bản" bên dưới).
  const [signingStatus, setSigningStatus] = useState<MaintenanceSigningStatus | undefined>(undefined)
  const [signModalOpen, setSignModalOpen] = useState(false)
  // Đã tải xong trạng thái ký lần nào chưa — chỉ khi biết chắc CHƯA có file ký mới dựng bản xem trước.
  const [signingStatusChecked, setSigningStatusChecked] = useState(false)
  // Tải trạng thái ký lỗi ⇒ KHÔNG đoán "chưa ký": ẩn Chỉnh sửa / Gửi ký, hiện "Tải lại" (GĐ6).
  const [signingStatusError, setSigningStatusError] = useState(false)
  const [resending, setResending] = useState(false)

  // "Gắn bản ghi tại chỗ" — gợi ý gắn biên bản vừa lưu vào công việc KPI đang mở. `navigateTo`
  // chỉ có ở nhánh tạo mới — điều hướng bị DELAY tới khi banner đóng (onDone), vì đổi params.id
  // ngay lập tức sẽ remount route con và làm mất state kpiPrompt giữa chừng.
  const [kpiPrompt, setKpiPrompt] = useState<{ recordId: string; recordLabel: string; navigateTo?: string } | null>(null)
  // Vì điều hướng URL bị delay (xem comment trên), `id`/`isNew` vẫn giữ nguyên "new" ngay sau
  // khi tạo biên bản mới — chặn badge "Gửi ký duyệt" hiện ra cho tới khi người dùng đóng banner
  // KPI (bug đã báo). State này cho biết "đã lưu xong bản ghi thật, có ID rồi" ĐỘC LẬP với URL.
  const [savedRecordId, setSavedRecordId] = useState<string | null>(null)

  // Image slot upload
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null)
  const slotInputRef = useRef<HTMLInputElement | null>(null)
  const activeSlotRef = useRef<{ lineId: string } | null>(null)
  const [activeMaterialDropdown, setActiveMaterialDropdown] = useState<string | null>(null)
  const matDropdownRef = useRef<HTMLDivElement | null>(null)
  const [fuelManualModes, setFuelManualModes] = useState<Record<string, boolean>>({})

  // Master data
  const [assets, setAssets] = useState<MaintenanceAsset[]>([])
  const [staffList, setStaffList] = useState<MaintenanceStaff[]>([])
  const [inventoryItems, setInventoryItems] = useState<InventoryItemOption[]>([])
  const [inventoryCategories, setInventoryCategories] = useState<InventoryCategory[]>([])
  const [matSearches, setMatSearches] = useState<Record<string, string>>({})
  const [matCategoryFilters, setMatCategoryFilters] = useState<Record<string, string>>({})

  type NewItemModalContext = { lineId: string; matId: string }

  const [newExtMatModal, setNewExtMatModal] = useState<NewItemModalContext | null>(null)
  const [newExtMatInitial, setNewExtMatInitial] = useState<Partial<ExtMaterialFormValues>>({})

  // Header form
  const [hangMuc, setHangMuc] = useState<"Sửa chữa" | "Bảo dưỡng">("Sửa chữa")
  const [ngay, setNgay] = useState(new Date().toISOString().slice(0, 10))
  const [tuGio, setTuGio] = useState(() => {
    if (!isNew) return ""
    const now = new Date()
    return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`
  })
  const [denGio, setDenGio] = useState(() => {
    if (!isNew) return ""
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}T${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`
  })
  const [boPhan, setBoPhan] = useState<string>(BO_PHAN_LIST[0])
  const [ghiChu, setGhiChu] = useState("")

  // Personnel
  const [selectedStaff, setSelectedStaff] = useState<string[]>([])
  const [nvPhuTrach, setNvPhuTrach] = useState("")
  const [bgdPhuTrach, setBgdPhuTrach] = useState("")
  const [giamDoc, setGiamDoc] = useState("")

  // Equipment lines
  const [lines, setLines] = useState<DraftLine[]>([])
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([])

  // Nội dung chung (Bảo dưỡng nhiều thiết bị) — 3 trường tương ứng từng thiết bị + 6 ảnh chung
  const [noiDungChung, setNoiDungChung] = useState("")
  const [nguyenNhanChung, setNguyenNhanChung] = useState("")
  const [cacKhacPhucChung, setCacKhacPhucChung] = useState("")
  const [imageUrlsChung, setImageUrlsChung] = useState<string[]>([])
  const [showCommonContent, setShowCommonContent] = useState(false)
  const [uploadingChungSlot, setUploadingChungSlot] = useState<boolean>(false)
  const commonSlotInputRef = useRef<HTMLInputElement | null>(null)
  const [zoomImageUrl, setZoomImageUrl] = useState<string | null>(null)

  // Dirty-tracking cho nút "Lưu" (bug đã báo: nút luôn sáng dù không sửa gì, bấm nhầm sau lần
  // lưu đầu tạo bản ghi trùng lặp). `savedSnapshot` là snapshot JSON của nội dung form NGAY LÚC
  // vừa nạp/lưu xong; so với snapshot hiện tại để biết có thay đổi thật hay không. `loadVersion`
  // tăng ở cuối loadRecord() — dùng làm tín hiệu "state đã nạp XONG HOÀN CHỈNH" (loadRecord có
  // await ở giữa nên setLines() luôn chạy ở tick SAU setRecord()/setHangMuc()..., không thể đọc
  // state ngay sau khi gọi loadRecord() mà chắc chắn đã có giá trị mới nhất).
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null)
  const [loadVersion, setLoadVersion] = useState(0)

  // Chỉ tính các trường THỰC SỰ được lưu vào DB — bỏ `id`/`expanded` của từng dòng (id tạm phía
  // client, đổi mỗi lần loadRecord() dựng lại mảng) và `id` của từng vật tư, để không báo "có
  // thay đổi" giả chỉ vì mở/đóng 1 dòng hoặc vì id tạm khác nhau giữa 2 lần load.
  const buildFormSnapshot = () => JSON.stringify({
    hangMuc, ngay, tuGio, denGio, boPhan, ghiChu,
    noiDungChung, nguyenNhanChung, cacKhacPhucChung, imageUrlsChung,
    selectedStaff, nvPhuTrach, bgdPhuTrach, giamDoc,
    lines: lines.map((l) => ({
      asset_id: l.asset_id, dispatch_vehicle_id: l.dispatch_vehicle_id || "",
      ten_tb: l.ten_tb, ma_tb: l.ma_tb, ten_tai_xe: l.ten_tai_xe,
      noi_dung: l.noi_dung, nguyen_nhan: l.nguyen_nhan, cac_khac_phuc: l.cac_khac_phuc,
      loai_sua_chua: l.loai_sua_chua, chi_phi_dk: l.chi_phi_dk, loai_tien: l.loai_tien,
      cong_tho: l.cong_tho, nhien_lieu_su_dung: l.nhien_lieu_su_dung, dvt_do: l.dvt_do,
      so_luong_do: l.so_luong_do, km_dong_ho: l.km_dong_ho, chat_luong: l.chat_luong,
      image_urls: l.image_urls,
      materials: l.materials.map((m) => ({
        nguon: m.nguon, inventory_item_id: m.inventory_item_id, ten_vat_tu: m.ten_vat_tu,
        dvt: m.dvt, so_luong: m.so_luong, don_gia: m.don_gia, loai_tien: m.loai_tien,
        nguon_chi: m.nguon === "trong_kho" ? "NMCB" : m.nguon_chi || "NMCB",
      })),
    })),
  })

  // true khi nội dung hiện tại khác baseline đã lưu — cổng chính cho nút "Lưu". `savedSnapshot`
  // null nghĩa là baseline CHƯA kịp chụp (khoảnh khắc rất ngắn lúc mount) — coi như "có thể lưu"
  // để không lỡ khóa nhầm người dùng do race, giữ đúng hành vi cũ (luôn bật) cho tới lúc đó.
  const isDirty = savedSnapshot === null || buildFormSnapshot() !== savedSnapshot

  // dispatch_vehicles (Đội xe mode)
  const [dispatchVehicles, setDispatchVehicles] = useState<DispatchVehicle[]>([])
  const [selectedVehicleIds, setSelectedVehicleIds] = useState<string[]>([])
  const [driversList, setDriversList] = useState<{ id: string; name: string }[]>([])
  const [driverManualModes, setDriverManualModes] = useState<Record<string, boolean>>({})

  // Asset picker state
  const [assetSearch, setAssetSearch] = useState("")
  const [assetDropdownOpen, setAssetDropdownOpen] = useState(false)
  const assetDropdownRef = useRef<HTMLDivElement | null>(null)

  const isDoiXe = boPhan === "Đội xe"
  const issueDocIds = useMemo(() => {
    if (!record) return []
    const ids = Array.isArray(record.inventory_issue_doc_ids) ? record.inventory_issue_doc_ids.filter(Boolean) : []
    if (ids.length > 0) return ids
    return record.inventory_issue_doc_id ? [record.inventory_issue_doc_id] : []
  }, [record])

  const filteredAssets = assets.filter((a) => {
    const matchBoPhan = a.bo_phan === boPhan
    const matchSearch = !assetSearch || a.ten_tb.toLowerCase().includes(assetSearch.toLowerCase()) || a.ma_tb.toLowerCase().includes(assetSearch.toLowerCase())
    return matchBoPhan && matchSearch
  })

  const filteredVehicles = dispatchVehicles.filter((v) => {
    if (!assetSearch) return true
    const q = assetSearch.toLowerCase()
    return v.name.toLowerCase().includes(q) || v.code.toLowerCase().includes(q)
  })

  const fuelCategoryIds = useMemo(() =>
    inventoryCategories
      .filter((c) => c.name.toLowerCase().includes("nhiên liệu"))
      .map((c) => c.id),
    [inventoryCategories]
  )

  const fuelItems = useMemo(() =>
    inventoryItems.filter((item) => item.category_id && fuelCategoryIds.includes(item.category_id)),
    [inventoryItems, fuelCategoryIds]
  )

  const timeWarning = useMemo(() => {
    if (!tuGio || !denGio) return null
    const startStr = `${ngay}T${tuGio}`
    const endStr = denGio.includes("T") ? denGio : `${ngay}T${denGio.slice(0, 5)}`
    return endStr < startStr ? "Giờ kết thúc đang sớm hơn giờ bắt đầu" : null
  }, [ngay, tuGio, denGio])

  // Pre-compute filtered inventory items per material to avoid O(n×m×k) in render
  const filteredItemsMap = useMemo(() => {
    const map = new Map<string, InventoryItemOption[]>()
    for (const line of lines) {
      for (const mat of line.materials) {
        const search = (matSearches[mat.id] || "").toLowerCase()
        const catFilter = matCategoryFilters[mat.id] || ""
        const wantService = mat.nguon === "gia_cong"
        const filtered = inventoryItems.filter((item) => {
          if (item.la_dich_vu !== wantService) return false
          if (catFilter && item.category_id !== catFilter) return false
          if (!search) return true
          return item.code.toLowerCase().includes(search) || item.name.toLowerCase().includes(search)
        })
        map.set(mat.id, filtered)
      }
    }
    return map
  }, [lines, inventoryItems, matSearches, matCategoryFilters])

  // Close dropdown on outside click
  useEffect(() => {
    if (!assetDropdownOpen) return
    const handler = (e: PointerEvent) => {
      if (!assetDropdownRef.current?.contains(e.target as Node)) {
        setAssetDropdownOpen(false)
        setAssetSearch("")
      }
    }
    document.addEventListener("pointerdown", handler)
    return () => document.removeEventListener("pointerdown", handler)
  }, [assetDropdownOpen])

  const toggleAsset = (asset: MaintenanceAsset) => {
    const alreadySelected = selectedAssetIds.includes(asset.id)
    if (alreadySelected) {
      setSelectedAssetIds((prev) => prev.filter((id) => id !== asset.id))
      setLines((prev) => prev.filter((l) => l.asset_id !== asset.id))
    } else {
      setSelectedAssetIds((prev) => [...prev, asset.id])
      setLines((prev) => [...prev, emptyLine(asset)])
    }
  }

  const toggleVehicle = (v: DispatchVehicle) => {
    const alreadySelected = selectedVehicleIds.includes(v.id)
    if (alreadySelected) {
      setSelectedVehicleIds((prev) => prev.filter((id) => id !== v.id))
      setLines((prev) => prev.filter((l) => l.dispatch_vehicle_id !== v.id))
    } else {
      setSelectedVehicleIds((prev) => [...prev, v.id])
      setLines((prev) => [...prev, emptyLineFromVehicle(v)])
    }
  }

  // Tính lại chi_phi_dk (tự tổng hợp từ vật tư) + loai_sua_chua cho 1 dòng — gọi lại mỗi khi danh
  // sách vật tư của dòng đó thay đổi (thêm/xóa/sửa) hoặc khi đổi Loại tiền hiển thị của dòng.
  const recomputeLineDerived = (line: DraftLine, materials: DraftMaterial[], loaiTien?: string): DraftLine => {
    const targetCurrency = loaiTien ?? line.loai_tien
    const chiPhi = computeLineChiPhiFromMaterials(materials, targetCurrency)
    const next: DraftLine = { ...line, materials, loai_tien: targetCurrency, chi_phi_dk: String(chiPhi) }
    if (hangMuc === "Sửa chữa") next.loai_sua_chua = suggestLoaiSuaChua(chiPhi, targetCurrency)
    return next
  }

  const updateLine = (lineId: string, patch: Partial<DraftLine>) => {
    setLines((prev) => prev.map((l) => {
      if (l.id !== lineId) return l
      // Đổi Loại tiền của dòng: tính lại chi_phi_dk theo đúng loại tiền mới (giá trị này giờ luôn
      // tự tổng hợp từ vật tư, không còn nhập tay).
      if (patch.loai_tien !== undefined) return recomputeLineDerived(l, l.materials, patch.loai_tien)
      return { ...l, ...patch }
    }))
  }

  const addMaterial = (lineId: string) => {
    setLines((prev) => prev.map((l) => l.id === lineId ? recomputeLineDerived(l, [...l.materials, emptyMaterial()]) : l))
  }

  const updateMaterial = (lineId: string, matId: string, patch: Partial<DraftMaterial>) => {
    setLines((prev) => prev.map((l) => {
      if (l.id !== lineId) return l
      const materials = l.materials.map((m) => m.id === matId ? { ...m, ...patch } : m)
      return recomputeLineDerived(l, materials)
    }))
  }

  const removeMaterial = (lineId: string, matId: string) => {
    setLines((prev) => prev.map((l) => l.id === lineId ? recomputeLineDerived(l, l.materials.filter((m) => m.id !== matId)) : l))
  }

  const handleSlotClick = (lineId: string) => {
    if (!factoryId) return
    activeSlotRef.current = { lineId }
    slotInputRef.current?.click()
  }

  // Upload từng ảnh độc lập — 1 ảnh lỗi (quá size/sai định dạng/mạng chập chờn) không được làm mất
  // các ảnh khác đã tải thành công trong cùng lượt chọn. Đường dẫn có salt random + upsert:false
  // để tránh va chạm âm thầm khi nhiều ảnh trùng tên (phổ biến khi chia sẻ ảnh hàng loạt từ điện
  // thoại). Xem .claude/rules/14-maintenance-module.md.
  const uploadImagesForSlot = async (files: File[]): Promise<{ urls: string[]; errors: string[] }> => {
    const urls: string[] = []
    const errors: string[] = []
    for (const rawFile of files) {
      try {
        // Nhận diện định dạng theo NỘI DUNG THẬT (không tin đuôi file/MIME) và chuyển HEIC sang
        // JPEG trước khi upload — xem src/lib/image-format.ts để biết lý do.
        const prepared = await prepareImageForUpload(rawFile)
        if (!prepared.ok) {
          errors.push(`${rawFile.name}: ${prepared.reason}`)
          continue
        }
        const file = prepared.file
        const path = `${factoryId}/maintenance/${Date.now()}_${Math.random().toString(36).slice(2)}_${sanitizeFilename(file.name)}`
        const uploadResult = await withRetry(async () => {
          const res = await supabase.storage.from(IMAGE_BUCKET).upload(path, file, { upsert: false, contentType: file.type })
          if (res.error) throw res.error
          return res
        })
        const { data: urlData } = supabase.storage.from(IMAGE_BUCKET).getPublicUrl(uploadResult.data.path)
        urls.push(urlData.publicUrl)
      } catch (err) {
        errors.push(`${rawFile.name}: ${err instanceof Error ? err.message : "không tải được"}`)
      }
    }
    return { urls, errors }
  }

  const handleSlotFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    const active = activeSlotRef.current
    if (!files.length || !active || !factoryId) { e.target.value = ""; return }
    setUploadingSlot(active.lineId)
    try {
      const { urls: uploadedUrls, errors } = await uploadImagesForSlot(files)
      if (uploadedUrls.length > 0) {
        setLines((prev) => prev.map((l) => {
          if (l.id !== active.lineId) return l
          const existing = l.image_urls.filter(Boolean)
          const merged = [...existing, ...uploadedUrls].slice(0, 6)
          return { ...l, image_urls: merged }
        }))
      }
      if (errors.length > 0) {
        setSaveError(`Một số ảnh không tải được:\n${errors.join("\n")}`)
      }
    } finally {
      setUploadingSlot(null)
      // Chỉ gỡ ref nếu vẫn đang trỏ đúng dòng này — tránh dòng khác vừa bấm "Thêm ảnh" bị mất
      // lựa chọn do finally của lượt upload trước xóa nhầm activeSlotRef của lượt sau.
      if (activeSlotRef.current?.lineId === active.lineId) activeSlotRef.current = null
      e.target.value = ""
    }
  }

  const handleCommonSlotClick = () => {
    if (!factoryId) return
    commonSlotInputRef.current?.click()
  }

  const handleCommonSlotFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    if (!files.length || !factoryId) { e.target.value = ""; return }
    setUploadingChungSlot(true)
    try {
      const { urls: uploadedUrls, errors } = await uploadImagesForSlot(files)
      if (uploadedUrls.length > 0) {
        setImageUrlsChung((prev) => {
          const existing = prev.filter(Boolean)
          return [...existing, ...uploadedUrls].slice(0, 6)
        })
      }
      if (errors.length > 0) {
        setSaveError(`Một số ảnh không tải được:\n${errors.join("\n")}`)
      }
    } finally {
      setUploadingChungSlot(false)
      e.target.value = ""
    }
  }

  // Đang có ảnh còn upload dở (dòng thiết bị hoặc ảnh chung) — chặn mọi hành động lưu/gửi/duyệt
  // trong lúc này để không mất ảnh (ảnh chỉ được gộp vào state SAU khi upload xong hoàn toàn).
  const isUploadingAnyImage = uploadingSlot !== null || uploadingChungSlot

  // Sau lần Lưu đầu tiên, URL vẫn giữ nguyên "new" cho tới khi banner KPI đóng (điều hướng bị
  // delay có chủ đích — xem comment ở savedRecordId phía trên) — nhưng bản ghi THẬT đã tồn tại
  // trong DB. Mọi logic quyết định "đây có phải bản ghi CHƯA TỪNG lưu" phải dùng
  // effectiveIsNew/effectiveId (không phải isNew/id thô) — nếu không: (1) Lưu lần 2 sẽ tạo bản
  // ghi trùng lặp thay vì cập nhật (bug đã báo), (2) badge/modal ký duyệt không nhận ra bản ghi
  // đã tồn tại nên bấm "Gửi ký duyệt" không phản hồi gì (bug đã báo).
  const effectiveIsNew = isNew && !savedRecordId
  const effectiveId = savedRecordId ?? id

  // Chỉ người tạo (created_by, hoặc admin) mới được Sửa/Ký duyệt biên bản này.
  // Biên bản CŨ (trước migration 20260902, created_by NULL) chỉ admin xử lý được —
  // không fallback về so khớp nguoi_tao (TEXT) như trước, đồng bộ với rule đã
  // tighten ở Điều xe/Chất lượng (2026-08-31).
  const isCreator = effectiveIsNew || (
    record?.created_by != null && record.created_by === user?.id
  )
  const isAdmin = user?.role === "admin"
  // Ký duyệt điện tử (Giai đoạn 5) — mỗi biên bản chỉ khớp đúng 1 trong 4 bundle chứng từ,
  // khớp chính xác điều kiện render nút "In biên bản" của từng nhánh bên dưới.
  const suaChuaNhoXeEligible = !!record && record.hang_muc === "Sửa chữa" &&
    record.bo_phan === "Đội xe" && (lines[0]?.loai_sua_chua || "lon") === "nho"
  const suCoNhoEligible = !!record && record.hang_muc === "Sửa chữa" && !suaChuaNhoXeEligible
  const baoDuongEligible = !!record && record.hang_muc === "Bảo dưỡng" && record.bo_phan !== "Đội xe"
  const baoDuongXeEligible = !!record && record.hang_muc === "Bảo dưỡng" && record.bo_phan === "Đội xe"
  const signBundle: MaintenanceSignBundle | null = suCoNhoEligible
    ? "su_co_nho"
    : suaChuaNhoXeEligible
    ? "sua_chua_nho_xe"
    : baoDuongEligible
    ? "bao_duong"
    : baoDuongXeEligible
    ? "bao_duong_xe"
    : null
  // Đang có yêu cầu ký đang luân chuyển (NV đã ký, chờ BGĐ/GĐ...) — khác "Phê duyệt" cũ (1
  // click atomic), luồng ký nhiều bước có thể kéo dài qua nhiều ngày; sửa nội dung biên bản
  // giữa lúc đó sẽ làm các chữ ký đã đóng dấu không còn khớp dữ liệu. Mirror khóa sửa/xóa đã
  // áp dụng cho Kiểm nghiệm/Điều xe.
  // Có yêu cầu ký đang luân chuyển (kể cả đang bị trả về).
  const isSigningActive = signingStatus?.trangThai === "dang_luan_chuyen"
  // Bị trả về (signField tự xoá tra_ve_ly_do khi có người ký tiếp ⇒ cờ tin được): MỞ KHOÁ sửa cho người có
  // quyền sửa như bình thường; sửa xong "Gửi ký lại" (huỷ yêu cầu cũ, dựng PDF mới, ký lại từ bước 1).
  const isSigningReturned = isSigningActive && !!signingStatus?.traVeLyDo
  const isSigningInProgress = isSigningActive && !isSigningReturned
  // Chưa biết trạng thái ký (đang tải / lỗi) ⇒ chưa hiện Chỉnh sửa / Gửi ký (hết "nháy" nút 1 giây).
  const signingReady = effectiveIsNew || !signBundle || signingStatusChecked
  // Biên bản KẸT: ký số hoàn tất nhưng tự xuất kho lỗi ⇒ vẫn cho_duyet (bug.md #3).
  const isStockStuck = record?.trang_thai === "cho_duyet" && signingStatus?.trangThai === "hoan_tat"
  // Đang luân chuyển ký / kẹt xuất kho ⇒ KHOÁ cả admin (sửa giữa chừng ⇒ ký xong xuất kho theo số đã sửa,
  // không theo PDF đã ký). Admin muốn sửa: "Huỷ yêu cầu ký để sửa" (đang ký) / "Huỷ ký duyệt" (kẹt) trước.
  // Server còn chặn ở signField bằng dấu vân tay dữ liệu (yeu_cau_ky.du_lieu_hash).
  // Ngoài 2 trường hợp đó: admin sửa mọi trạng thái; người tạo sửa khi Chờ duyệt hoặc Từ chối.
  const isSignLocked = isSigningInProgress || isStockStuck
  const isReadOnly =
    isSignLocked ||
    (!isAdmin &&
      (record?.trang_thai === "huy" ||
        record?.trang_thai === "da_duyet" ||
        (!effectiveIsNew && !isCreator)))
  // Xóa biên bản: người tạo chỉ được xóa khi Chờ duyệt và không đang luân chuyển ký; admin xóa
  // được mọi trạng thái.
  const canDelete = isAdmin || (isCreator && record?.trang_thai === "cho_duyet" && !isSigningInProgress)
  const isEditable = !isReadOnly && signingReady
  const inEditMode = effectiveIsNew || isEditMode

  const costByCurrency = useMemo(() => {
    const map: Record<string, number> = {}
    for (const line of lines) {
      const c = line.loai_tien || "USD"
      const val = parseFloat(line.chi_phi_dk) || 0
      map[c] = (map[c] || 0) + val
    }
    return map
  }, [lines])

  /** 20261243 — phần chi phí vật tư / gia công do phòng ban khác chi trả, theo (nguồn, loại tiền của dòng vật tư). */
  const deptCostLines = useMemo(() => {
    const map = new Map<string, { nguon: string; cur: string; amount: number }>()
    for (const line of lines) {
      for (const m of line.materials) {
        const ng = m.nguon === "trong_kho" ? "NMCB" : m.nguon_chi || "NMCB"
        if (ng === "NMCB") continue
        const amount = (parseFloat(m.so_luong) || 0) * (parseFloat(m.don_gia) || 0)
        if (amount <= 0) continue
        const cur = m.loai_tien || "USD"
        const k = `${ng}:${cur}`
        const cur0 = map.get(k) || { nguon: ng, cur, amount: 0 }
        cur0.amount += amount
        map.set(k, cur0)
      }
    }
    return Array.from(map.values())
  }, [lines])

  const totalCongTho = useMemo(() => {
    return lines.reduce((sum, l) => sum + (parseFloat(l.cong_tho) || 0), 0)
  }, [lines])

  const totalMaterialsCount = useMemo(() => {
    return lines.reduce((sum, l) => sum + l.materials.length, 0)
  }, [lines])

  const totalMaterialsQty = useMemo(() => {
    return lines.reduce((sum, l) => sum + l.materials.reduce((mSum, m) => mSum + (parseFloat(m.so_luong) || 0), 0), 0)
  }, [lines])

  const printDocType = useMemo(() => {
    const loaiSuaChua = lines[0]?.loai_sua_chua || "lon"
    if (record?.hang_muc === "Sửa chữa") {
      return record.bo_phan === "Đội xe" && loaiSuaChua === "nho" ? "sua_chua_nho_xe" : "su_co_nho"
    }
    return record?.bo_phan === "Đội xe" ? "bao_duong_xe" : "bao_duong"
  }, [record?.hang_muc, record?.bo_phan, lines])

  // Staff categories
  // So khớp CHÍNH XÁC (không phải chuỗi con) để tách rõ Giám đốc / Phó giám đốc, tự động loại
  // "Tổng giám đốc"/"Phó tổng giám đốc" (cấp công ty, không phê duyệt biên bản cấp nhà máy) vì
  // so khớp chính xác không coi "tổng giám đốc" bằng "giám đốc". Kiểm tra cả chuc_vu lẫn
  // chuc_vu_chinh_quyen vì có trường hợp chuc_vu bị điền nhầm (vd điền email) nhưng
  // chuc_vu_chinh_quyen vẫn đúng chức danh thật.
  const matchesChucVu = (s: MaintenanceStaff, target: string) =>
    s.chuc_vu?.trim().toLowerCase() === target || s.chuc_vu_chinh_quyen?.trim().toLowerCase() === target
  const giamDocStaff = staffList.filter((s) => matchesChucVu(s, "giám đốc"))
  const bgdPhuTrachStaff = staffList.filter((s) => matchesChucVu(s, "phó giám đốc"))
  // "Nhân viên phụ trách": chỉ nhân sự có Chức vụ chứa "nhân viên" (Nhân viên cơ điện, Nhân
  // viên kỹ thuật, Nhân viên kế toán...) — không hiển thị toàn bộ nhân sự nhà máy (Bảo vệ, Tổ
  // trưởng, Giám đốc, Trưởng phòng... không thuộc diện này).
  const eligibleStaff = staffList.filter((s) => s.chuc_vu?.toLowerCase().includes("nhân viên"))
  // "Người thực hiện": chỉ người thuộc nhóm Cơ điện / Bảo trì / Cơ khí (gán qua Cài đặt → Bảo trì
  // → Nhân sự bảo trì) — thay cho so khớp chuỗi chuc_vu cũ (dễ lọt nhân sự quản lý cấp cao như
  // Phó Tổng Giám đốc vào danh sách).
  const nguoiThucHienStaff = staffList.filter((s) =>
    s.group_names?.some((g) => NGUOI_THUC_HIEN_GROUP_NAMES.includes(g))
  )

  // Gợi ý sẵn nhân sự phụ trách khi tạo biên bản mới — chỉ set nếu field đang trống
  // (không ghi đè lựa chọn thủ công của người dùng) và chỉ khi người được gợi ý còn
  // active trong danh mục Nhân sự bảo trì.
  useEffect(() => {
    if (!isNew || staffList.length === 0) return
    if (!nvPhuTrach) {
      const target = boPhan === "Đội xe" ? "Chau Nho" : "Chau Kim Sêne"
      if (eligibleStaff.some((s) => s.ten === target)) setNvPhuTrach(target)
    }
    if (!bgdPhuTrach && bgdPhuTrachStaff.some((s) => s.ten === "Chau Chók")) setBgdPhuTrach("Chau Chók")
    if (!giamDoc && bgdPhuTrach !== "Tô Thành Luân" && giamDocStaff.some((s) => s.ten === "Tô Thành Luân")) setGiamDoc("Tô Thành Luân")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNew, staffList, boPhan])

  const loadInventoryItems = useCallback(async (fid: string) => {
    const [{ data: items }, { data: balances }, { data: cats }, { data: primaryRules }, { data: warehouses }] = await Promise.all([
      supabase.from("inventory_items").select("id, code, name, unit, specification, default_warehouse_ids, manages_lot, category_id, don_gia, loai_tien, la_dich_vu").eq("factory_id", fid).eq("is_active", true).order("code"),
      supabase.from("inventory_stock_balances").select("item_id, warehouse_id, on_hand").eq("factory_id", fid),
      supabase.from("inventory_item_categories").select("id, code, name").eq("factory_id", fid).order("sort_order").order("code"),
      supabase.from("inventory_item_warehouse_rules").select("item_id, warehouse_id").eq("factory_id", fid).eq("is_primary", true),
      supabase.from("inventory_warehouses").select("id, code").eq("factory_id", fid),
    ])

    // Kho dùng để kiểm tra/ghi sổ tồn cho mỗi vật tư: ưu tiên kho được đánh dấu
    // is_primary trong inventory_item_warehouse_rules (nguồn có chủ đích cho
    // "kho chính"), chỉ fallback về phần tử đầu của default_warehouse_ids
    // (thứ tự mảng không được đảm bảo có ý nghĩa) khi vật tư chưa có rule nào.
    const primaryRuleMap = new Map<string, string>()
    for (const r of (primaryRules || []) as { item_id: string; warehouse_id: string }[]) {
      primaryRuleMap.set(r.item_id, r.warehouse_id)
    }
    const warehouseCodeMap = new Map<string, string>()
    for (const w of (warehouses || []) as { id: string; code: string }[]) {
      warehouseCodeMap.set(w.id, w.code)
    }
    const balanceMap = new Map<string, number>()
    for (const b of (balances || []) as { item_id: string; warehouse_id: string; on_hand: number | null }[]) {
      balanceMap.set(`${b.item_id}:${b.warehouse_id}`, b.on_hand || 0)
    }

    setInventoryItems(
      ((items || []) as { id: string; code: string; name: string; unit: string; specification: string | null; default_warehouse_ids: string[] | null; manages_lot: boolean | null; category_id: string | null; don_gia: number | null; loai_tien: string | null; la_dich_vu: boolean | null }[]).map((item) => {
        const default_warehouse_ids = item.default_warehouse_ids || []
        const primaryWarehouseId = primaryRuleMap.get(item.id) || default_warehouse_ids[0] || null
        return {
          ...item,
          default_warehouse_ids,
          manages_lot: item.manages_lot === true,
          currentStock: primaryWarehouseId ? (balanceMap.get(`${item.id}:${primaryWarehouseId}`) ?? 0) : 0,
          primaryWarehouseId,
          primaryWarehouseCode: primaryWarehouseId ? (warehouseCodeMap.get(primaryWarehouseId) || null) : null,
          don_gia: item.don_gia || 0,
          loai_tien: item.loai_tien || "USD",
          la_dich_vu: item.la_dich_vu === true,
        }
      })
    )
    setInventoryCategories((cats || []) as InventoryCategory[])
  }, [])

  // Refresh tồn kho tươi cho đúng các vật tư đang có trong form, ngay trước khi
  // kiểm tra Lưu/Phê duyệt — tránh dùng số đã tải từ lúc mở trang (có thể lỗi
  // thời nếu tồn kho thay đổi trong lúc đang soạn biên bản). Trả về mảng mới
  // (không chỉ setState) để nơi gọi dùng ngay trong cùng lượt validate, tránh
  // đọc phải state cũ do closure chưa kịp cập nhật.
  const refreshMaterialStock = useCallback(async (fid: string, itemIds: string[]): Promise<InventoryItemOption[]> => {
    if (itemIds.length === 0) return inventoryItems
    const relevantWarehouseIds = Array.from(
      new Set(
        inventoryItems
          .filter((i) => itemIds.includes(i.id) && i.primaryWarehouseId)
          .map((i) => i.primaryWarehouseId as string),
      ),
    )
    if (relevantWarehouseIds.length === 0) return inventoryItems
    const { data: balances } = await supabase
      .from("inventory_stock_balances")
      .select("item_id, warehouse_id, on_hand")
      .eq("factory_id", fid)
      .in("warehouse_id", relevantWarehouseIds)
      .in("item_id", itemIds)
    const freshMap = new Map<string, number>()
    for (const b of (balances || []) as { item_id: string; warehouse_id: string; on_hand: number | null }[]) {
      freshMap.set(`${b.item_id}:${b.warehouse_id}`, b.on_hand || 0)
    }
    let next: InventoryItemOption[] = inventoryItems
    setInventoryItems((prev) => {
      next = prev.map((item) =>
        itemIds.includes(item.id) && item.primaryWarehouseId
          ? { ...item, currentStock: freshMap.get(`${item.id}:${item.primaryWarehouseId}`) ?? item.currentStock }
          : item,
      )
      return next
    })
    return next
  }, [inventoryItems])

  const loadDispatchVehicles = useCallback(async (fid: string) => {
    const { data: vehicles } = await supabase
      .from("dispatch_vehicles")
      .select("id, code, name, vehicle_type, plate_number, sort_order")
      .eq("factory_id", fid)
      .eq("is_active", true)
      .order("sort_order")

    const { data: drivers } = await supabase
      .from("dispatch_drivers")
      .select("id, name")
      .eq("factory_id", fid)
      .eq("is_active", true)
      .order("name")
    setDriversList((drivers || []) as { id: string; name: string }[])

    const { data: assignments } = await supabase
      .from("dispatch_vehicle_driver_assignments")
      .select("vehicle_id, dispatch_drivers(name)")
      .eq("factory_id", fid)
      .eq("is_current", true)

    const driverMap = new Map<string, string>()
    for (const a of (assignments || [])) {
      const dd = a.dispatch_drivers as { name: string } | { name: string }[] | null
      const driverName = (Array.isArray(dd) ? dd[0]?.name : dd?.name) || ""
      if (driverName) driverMap.set(a.vehicle_id, driverName)
    }

    const list: DispatchVehicle[] = ((vehicles || []) as { id: string; code: string; name: string; vehicle_type: string | null; plate_number: string | null }[]).map((v) => ({
      ...v,
      currentDriverName: driverMap.get(v.id) || null,
    }))
    setDispatchVehicles(list)
    return list
  }, [])

  const loadSigningStatus = useCallback(async (fid: string, recordId: string) => {
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const accessToken = sessionData.session?.access_token
      if (!accessToken) { setSigningStatusError(true); return }
      const res = await fetch(`/api/maintenance/signing-status?factoryId=${fid}&recordIds=${recordId}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      const json = (await res.json()) as MaintenanceSigningStatus[] | { error?: string }
      if (!res.ok || !Array.isArray(json)) { setSigningStatusError(true); return }
      setSigningStatus(json[0])
      setSigningStatusChecked(true)
      setSigningStatusError(false)
    } catch {
      // Lỗi tải không chặn xem biên bản, nhưng Chỉnh sửa / Gửi ký chờ tới khi biết chắc trạng thái ký.
      setSigningStatusError(true)
    }
  }, [])

  // GĐ2g — vật tư mua ngoài đi qua kho tạm KT: trạng thái thiếu/đủ + phiếu đề nghị mua liên kết.
  const [ktStatus, setKtStatus] = useState<KtRecordStatus | null>(null)
  // 20261243 — danh mục phòng ban (nguồn chi). Lỗi tải ⇒ chỉ còn NMCB (luồng cũ).
  const [departments, setDepartments] = useState<{ code: string; name: string }[]>([])
  useEffect(() => {
    void supabase
      .from("departments")
      .select("code, name, sort_order")
      .eq("is_active", true)
      .order("sort_order")
      .then(({ data }) => setDepartments(((data || []) as { code: string; name: string }[]).map((d) => ({ code: d.code, name: d.name }))))
  }, [])
  /** Lựa chọn nguồn chi: NMCB đầu tiên, rồi các phòng ban; giữ giá trị cũ không còn trong danh mục. */
  const fundingOptions = (current?: string | null) => {
    const list = [{ code: "NMCB", name: "Nhà máy" }, ...departments.filter((d) => d.code !== "NMCB")]
    if (current && !list.some((d) => d.code === current)) list.push({ code: current, name: current })
    return list
  }
  // Gắn phiếu đề nghị đã duyệt (lập riêng) cho biên bản theo SL.
  const [allocModal, setAllocModal] = useState<{ itemId: string; name: string; unit: string | null; kind: "vat_tu" | "dich_vu"; suggest: number; nguonChi: string } | null>(null)
  const [ktDrafting, setKtDrafting] = useState(false)
  // 20261243 — 1 nút lập mọi phiếu cần (Nhà máy + từng phòng ban chi trả): kết quả nhiều phiếu hiện tại chỗ.
  const [ktDraftResults, setKtDraftResults] = useState<{ nguonChi: string; id: string }[] | null>(null)
  // Số dòng đề nghị đã duyệt (lập riêng) còn SL có thể gắn — theo vật tư đang thiếu. Chưa biết / 0 ⇒ ẩn nút
  // "Dùng đề nghị có sẵn" (trước đây nút luôn hiện, bấm vào mới báo không có phiếu nào).
  const [allocCandidateCount, setAllocCandidateCount] = useState<Record<string, number>>({})
  const allocCheckKey = useMemo(() => {
    if (!ktStatus || !effectiveId || effectiveIsNew) return ""
    if (ktStatus.trangThai === "da_duyet" || ktStatus.trangThai === "huy") return ""
    return ktStatus.items
      .filter((it) => it.shortage > 0 && !(it.allocations || []).length)
      .map((it) => `${it.itemId}|${it.nguonChi || "NMCB"}`)
      .sort()
      .join(",")
  }, [ktStatus, effectiveId, effectiveIsNew])
  useEffect(() => {
    if (!allocCheckKey || !effectiveId) { setAllocCandidateCount({}); return }
    let alive = true
    void (async () => {
      const next: Record<string, number> = {}
      for (const key of allocCheckKey.split(",")) {
        const [itemId, nguon] = key.split("|")
        try {
          const { candidates } = await fetchAllocationCandidates(effectiveId, itemId, nguon)
          next[key] = candidates.filter((c) => c.free > 0 || c.mine > 0).length
        } catch {
          next[key] = 0
        }
      }
      if (alive) setAllocCandidateCount(next)
    })()
    return () => { alive = false }
  }, [allocCheckKey, effectiveId])
  const loadKtStatus = useCallback(async (recordId: string) => {
    try {
      const res = await authFetch(`/api/maintenance/records/${recordId}/kt-status`)
      const json = (await res.json()) as { status?: KtRecordStatus | null }
      setKtStatus(res.ok ? json.status || null : null)
    } catch {
      setKtStatus(null)
    }
  }, [])

  // GĐ4 — giá vật tư mua ngoài / gia công: đề nghị gắn biên bản → lần mua gần nhất → danh mục.
  // Có giá ⇒ ô giá chỉ đọc + chú thích nguồn; chưa có ⇒ nhập tay. Key = inventory_item_id.
  const [extPrices, setExtPrices] = useState<Record<string, ResolvedExtPrice>>({})
  // Ngưỡng Lớn/Nhỏ của nhà máy (Cài đặt → Bảo trì) — state để nhãn hiển thị cập nhật sau bootstrap.
  const [repairThreshold, setRepairThreshold] = useState(DEFAULT_REPAIR_THRESHOLD_USD)
  const [extPriceNotes, setExtPriceNotes] = useState<Record<string, string>>({})
  const extPriceRequested = useRef<Set<string>>(new Set())
  const fetchExtPrices = useCallback(async (body: { recordId?: string | null; itemIds?: string[]; sync?: boolean }) => {
    try {
      const res = await authFetch("/api/maintenance/ext-prices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      if (!res.ok) return null
      const json = (await res.json()) as {
        prices?: Record<string, ResolvedExtPrice>
        changes?: { itemId: string; from: number; fromTien: string; to: number; toTien: string }[]
      }
      const prices = json.prices || {}
      for (const itemId of Object.keys(prices)) extPriceRequested.current.add(itemId)
      for (const itemId of body.itemIds || []) extPriceRequested.current.add(itemId)
      setExtPrices((prev) => ({ ...prev, ...prices }))
      if (json.changes?.length) {
        setExtPriceNotes((prev) => {
          const next = { ...prev }
          for (const c of json.changes || []) next[c.itemId] = fmtPriceChange(c.from, c.fromTien, c.to, c.toTien)
          return next
        })
      }
      return json
    } catch {
      return null
    }
  }, [])

  const loadRecord = useCallback(async (fid: string, recordId: string) => {
    const { data: rec } = await supabase
      .from("maintenance_records")
      .select("*")
      .eq("id", recordId)
      .eq("factory_id", fid)
      .single()

    if (!rec) return

    setRecord(rec as MaintenanceRecord)
    setHangMuc(rec.hang_muc)
    setNgay(rec.ngay)
    setTuGio(rec.tu_gio || "")
    // Backward compat: old TIME values "14:30:00" → convert to datetime-local format
    const denGioRaw = rec.den_gio || ""
    setDenGio(denGioRaw && !denGioRaw.includes("T") && denGioRaw.length <= 8
      ? `${rec.ngay}T${denGioRaw.slice(0, 5)}`
      : denGioRaw
    )
    setBoPhan(rec.bo_phan)
    setGhiChu(rec.ghi_chu || "")
    setNoiDungChung(rec.noi_dung_chung || "")
    setNguyenNhanChung(rec.nguyen_nhan_chung || "")
    setCacKhacPhucChung(rec.cac_khac_phuc_chung || "")
    setImageUrlsChung(rec.image_urls_chung || [])
    if (rec.noi_dung_chung || rec.nguyen_nhan_chung || rec.cac_khac_phuc_chung || (rec.image_urls_chung && rec.image_urls_chung.length > 0)) setShowCommonContent(true)
    setSelectedStaff(rec.nguoi_thuc_hien || [])
    setNvPhuTrach(rec.nv_phu_trach || "")
    setBgdPhuTrach(rec.bgd_phu_trach || "")
    setGiamDoc(rec.giam_doc || "")

    // Load lines
    const { data: linesData } = await supabase
      .from("maintenance_record_lines")
      .select("*")
      .eq("record_id", recordId)
      .order("sort_order")

    const { data: matsData } = await supabase
      .from("maintenance_materials")
      .select("*")
      .eq("record_id", recordId)

    const matsMap = new Map<string, DraftMaterial[]>()
    for (const m of (matsData || [])) {
      const arr = matsMap.get(m.line_id) || []
      arr.push({
        id: m.id,
        nguon: m.nguon,
        inventory_item_id: m.inventory_item_id || "",
        ten_vat_tu: m.ten_vat_tu,
        dvt: m.dvt || "",
        so_luong: String(m.so_luong || 0),
        don_gia: String(m.don_gia || ""),
        loai_tien: m.loai_tien || "USD",
        nguon_chi: (m as { nguon_chi?: string | null }).nguon_chi || "NMCB",
      })
      matsMap.set(m.line_id, arr)
    }

    const draftLines: DraftLine[] = (linesData || []).map((l) => ({
      id: crypto.randomUUID(),
      db_id: l.id,
      asset_id: l.asset_id || "",
      dispatch_vehicle_id: l.dispatch_vehicle_id || undefined,
      ten_tb: l.ten_tb,
      ma_tb: l.ma_tb,
      ten_tai_xe: l.ten_tai_xe || "",
      noi_dung: l.noi_dung || "",
      nguyen_nhan: l.nguyen_nhan || "",
      cac_khac_phuc: l.cac_khac_phuc || "",
      loai_sua_chua: l.loai_sua_chua || "nho",
      chi_phi_dk: String(l.chi_phi_dk || 0),
      loai_tien: l.loai_tien || "USD",
      cong_tho: String(l.cong_tho || 0),
      nhien_lieu_su_dung: l.nhien_lieu_su_dung || "",
      dvt_do: l.dvt_do || "",
      so_luong_do: String(l.so_luong_do || ""),
      km_dong_ho: String(l.km_dong_ho || ""),
      chat_luong: l.chat_luong || "",
      image_urls: l.image_urls || [],
      materials: matsMap.get(l.id) || [],
      expanded: true,
    }))

    setLines(draftLines)
    setSelectedAssetIds(draftLines.filter((l) => l.asset_id).map((l) => l.asset_id))
    setSelectedVehicleIds(draftLines.filter((l) => l.dispatch_vehicle_id).map((l) => l.dispatch_vehicle_id!))
    // Đánh dấu "vừa nạp xong hoàn chỉnh" — effect riêng bên dưới sẽ chụp snapshot làm baseline
    // cho dirty-tracking (không chụp trực tiếp ở đây vì các setState phía trên chưa commit).
    setLoadVersion((v) => v + 1)
  }, [])

  useEffect(() => {
    const bootstrap = async () => {
      const { user: sessionUser } = await hydrateActiveSession().catch(() => ({ session: null, user: null as SessionUser | null }))
      if (!hasPermission(sessionUser, "maintenance.view")) {
        setLoading(false)
        window.location.replace("/dashboard")
        return
      }
      const fid = sessionUser?.factory_id || (await getActiveFactoryId())
      if (!fid) { setLoading(false); return }
      setFactoryId(fid)
      setUser(sessionUser)

      const [a, s, factoryRates] = await Promise.all([
        loadMaintenanceAssets(fid),
        loadMaintenanceStaff(fid),
        // "*": cột nguong_sua_chua_lon có thể chưa có (migration chưa chạy) ⇒ không lỗi, ngưỡng mặc định 200.
        supabase.from("factories").select("*").eq("id", fid).maybeSingle(),
      ])
      const factoryRow = (factoryRates.data || {}) as Record<string, unknown>
      setCurrencyRates({ vnd: factoryRow.ty_gia_usd_vnd as number | null, khr: factoryRow.ty_gia_usd_khr as number | null })
      setRepairThresholdUsd(factoryRow.nguong_sua_chua_lon)
      setRepairThreshold(getRepairThresholdUsd())
      setAssets(a)
      setStaffList(s)
      const [, vehicleList] = await Promise.all([loadInventoryItems(fid), loadDispatchVehicles(fid)])

      if (!isNew) {
        // GĐ4: đồng bộ giá theo đề nghị (chỉ biên bản Chờ duyệt chưa gửi ký) rồi mới nạp — lỗi không chặn.
        await fetchExtPrices({ recordId: id, sync: true })
        await loadRecord(fid, id)
      } else {
        // Mở từ trang QR thiết bị (`/tb/<token>` → "Tạo biên bản"): `?asset_id=` điền sẵn bộ phận +
        // thiết bị; `?vehicle_id=` (GĐ4a) điền sẵn "Đội xe" + xe + tài xế chính hiện hành.
        // Không thuộc nhà máy / xe ngừng dùng (danh sách chỉ xe đang dùng) / bộ phận lạ ⇒ bỏ qua.
        const qs = new URLSearchParams(window.location.search)
        const prefillVehicleId = qs.get("vehicle_id")
        const prefillVehicle = prefillVehicleId ? vehicleList.find((v) => v.id === prefillVehicleId) : undefined
        const prefillAssetId = qs.get("asset_id")
        const prefill = prefillAssetId ? a.find((x) => x.id === prefillAssetId) : undefined
        if (prefillVehicle) {
          setBoPhan("Đội xe")
          setSelectedVehicleIds([prefillVehicle.id])
          setLines([emptyLineFromVehicle(prefillVehicle)])
        } else if (prefill && prefill.bo_phan !== "Đội xe" && (BO_PHAN_LIST as readonly string[]).includes(prefill.bo_phan)) {
          setBoPhan(prefill.bo_phan)
          setSelectedAssetIds([prefill.id])
          setLines([emptyLine(prefill)])
        }
        // Form trống, mặc định (Sửa chữa/ngày hôm nay/giờ hiện tại...) — chụp baseline ngay để
        // nút "Lưu" bắt đầu ở trạng thái tắt cho tới khi người dùng thực sự thay đổi gì đó.
        setLoadVersion((v) => v + 1)
      }
    }
    void bootstrap().finally(() => setLoading(false))
  }, [id, isNew, loadRecord, fetchExtPrices])

  // Chụp snapshot NGAY SAU khi loadRecord() (hoặc nhánh form trống ở trên) đã nạp xong hoàn
  // chỉnh — làm baseline cho dirty-tracking của nút "Lưu".
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setSavedSnapshot(buildFormSnapshot()) }, [loadVersion])

  // Tải trạng thái ký duyệt điện tử — chỉ khi biên bản khớp đúng 1 trong 4 bundle hỗ trợ ký số
  // (khớp đúng nút "In biên bản" của từng nhánh bên dưới).
  useEffect(() => {
    if (!factoryId || effectiveIsNew || !signBundle) { setSigningStatus(undefined); return }
    void loadSigningStatus(factoryId, effectiveId)
  }, [factoryId, effectiveId, effectiveIsNew, signBundle, loadSigningStatus])

  // Kho tạm KT cho vật tư mua ngoài — tải lại mỗi lần nạp biên bản (sau Lưu, loadVersion tăng).
  useEffect(() => {
    if (!factoryId || effectiveIsNew) { setKtStatus(null); return }
    void loadKtStatus(effectiveId)
  }, [factoryId, effectiveId, effectiveIsNew, loadVersion, loadKtStatus])

  // GĐ4 — giá vật tư mua ngoài / gia công chỉ "sống" khi biên bản còn soạn được và CHƯA gửi ký: biên bản
  // đã gửi ký / đã duyệt / kẹt xuất kho giữ nguyên giá đã chốt (PDF bất biến), kể cả với admin.
  const extPriceLive = !isReadOnly && record?.trang_thai !== "da_duyet" && record?.trang_thai !== "huy" &&
    !isSigningActive && !isStockStuck && signingReady
  const extItemIdsKey = useMemo(() => {
    const ids = new Set<string>()
    for (const l of lines) for (const m of l.materials) {
      if (EXT_PRICE_NGUON.includes(m.nguon) && m.inventory_item_id) ids.add(m.inventory_item_id)
    }
    return Array.from(ids).sort().join(",")
  }, [lines])

  // Vật tư mới chọn chưa có giá đã xác định ⇒ hỏi server (1 lần mỗi mã).
  useEffect(() => {
    if (!factoryId || !extItemIdsKey) return
    const missing = extItemIdsKey.split(",").filter((itemId) => !extPriceRequested.current.has(itemId))
    if (!missing.length) return
    for (const itemId of missing) extPriceRequested.current.add(itemId)
    void fetchExtPrices({ recordId: effectiveIsNew ? null : effectiveId, itemIds: missing })
  }, [factoryId, extItemIdsKey, effectiveIsNew, effectiveId, fetchExtPrices])

  // Tự thay giá trên form theo giá đã xác định (người dùng thấy chú thích dưới ô giá; lưu khi bấm Lưu).
  useEffect(() => {
    if (!extPriceLive) return
    const notes: Record<string, string> = {}
    let changed = false
    const next = lines.map((l) => {
      let lineChanged = false
      const materials = l.materials.map((m) => {
        const p = EXT_PRICE_NGUON.includes(m.nguon) && m.inventory_item_id ? extPrices[m.inventory_item_id] : undefined
        if (!p) return m
        const cur = parseFloat(m.don_gia) || 0
        if (cur === p.value && (m.loai_tien || "USD") === p.loaiTien) return m
        if (cur > 0) notes[m.inventory_item_id] = fmtPriceChange(cur, m.loai_tien || "USD", p.value, p.loaiTien)
        lineChanged = true
        return { ...m, don_gia: String(p.value), loai_tien: p.loaiTien }
      })
      if (!lineChanged) return l
      changed = true
      return recomputeLineDerived(l, materials)
    })
    if (!changed) return
    setLines(next)
    if (Object.keys(notes).length) setExtPriceNotes((prev) => ({ ...prev, ...notes }))
    // recomputeLineDerived chỉ phụ thuộc hangMuc (đã có trong deps). Lần chạy sau thấy giá đã khớp ⇒ dừng.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extPrices, extPriceLive, lines, hangMuc])

  // Lập / cập nhật phiếu đề nghị cho mọi nguồn chi đang thiếu (Nhà máy + từng phòng ban), tuần tự.
  // 1 phiếu ⇒ mở thẳng phiếu đó; nhiều phiếu ⇒ ở lại biên bản, liệt kê các phiếu vừa lập.
  const handleCreatePurchaseDrafts = async (sources: string[]) => {
    if (!sources.length) return
    setKtDrafting(true)
    setSaveError(null)
    setKtDraftResults(null)
    const done: { nguonChi: string; id: string }[] = []
    try {
      for (const nguonChi of sources) {
        const res = await authFetch(`/api/maintenance/records/${effectiveId}/purchase-draft`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nguonChi }),
        })
        const json = (await res.json()) as { id?: string; existed?: boolean; error?: string }
        if (!res.ok || !json.id) {
          setSaveError(`${nguonChi === "NMCB" ? "Phiếu Nhà máy" : `Phiếu ${nguonChi} chi trả`}: ${json.error || "Không lập được đề nghị mua"}`)
          break
        }
        done.push({ nguonChi, id: json.id })
      }
      if (done.length === 1 && done.length === sources.length) {
        router.push(`/dashboard/purchase/${done[0].id}`)
        return
      }
      if (done.length) {
        setKtDraftResults(done)
        void loadKtStatus(effectiveId)
      }
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Không lập được đề nghị mua")
      if (done.length) { setKtDraftResults(done); void loadKtStatus(effectiveId) }
    } finally {
      setKtDrafting(false)
    }
  }

  // Close material dropdown when clicking outside
  useEffect(() => {
    if (!activeMaterialDropdown) return
    const handler = (e: PointerEvent) => {
      if (matDropdownRef.current && !matDropdownRef.current.contains(e.target as Node)) {
        setActiveMaterialDropdown(null)
      }
    }
    document.addEventListener("pointerdown", handler)
    return () => document.removeEventListener("pointerdown", handler)
  }, [activeMaterialDropdown])

  // Auto-detect manual fuel mode for loaded lines (value doesn't match any fuel item)
  useEffect(() => {
    if (lines.length === 0 || fuelItems.length === 0) return
    const fuelNames = new Set(fuelItems.map((f) => f.name))
    setFuelManualModes((prev) => {
      const next = { ...prev }
      for (const l of lines) {
        if (!(l.id in next) && l.nhien_lieu_su_dung && !fuelNames.has(l.nhien_lieu_su_dung)) {
          next[l.id] = true
        }
      }
      return next
    })
  }, [lines, fuelItems])

  // Auto-dismiss success toast after 4 seconds
  useEffect(() => {
    if (!saveSuccess) return
    const t = setTimeout(() => setSaveSuccess(null), 4000)
    return () => clearTimeout(t)
  }, [saveSuccess])

  // Huỷ / Huỷ sau hoàn tất / Xoá đều mở hộp xác nhận (`dangerDialog`) — không dùng window.confirm.
  const handleCancel = () => {
    if (!factoryId || !id || id === "new") return
    if (record?.trang_thai === "da_duyet" && !isAdmin) {
      setSaveError("Chỉ tài khoản admin mới được hủy biên bản đã phê duyệt.")
      return
    }
    setDangerDialog("cancel")
  }

  // Huỷ / Xoá chạy ở server (đóng yêu cầu ký, hoàn tồn X-BT, gỡ phân bổ đề nghị, cập nhật biên bản cùng
  // 1 lượt) — xem src/lib/maintenance-record-close.ts.
  const closeRecordOnServer = async (mode: "cancel" | "delete", reason: string) => {
    const cancelPurchaseIds = cancelLinkedPurchases
      ? (linkedPurchases || []).filter((p) => p.cancellable && p.canCancel).map((p) => p.id)
      : []
    const res = await authFetch(`/api/maintenance/records/${id}/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode, lyDo: reason, cancelPurchaseIds }),
    })
    const data = (await res.json().catch(() => ({}))) as { error?: string; cancelledDocs?: number; cancelledPurchases?: string[] }
    if (!res.ok) throw new Error(data.error || (mode === "cancel" ? "Lỗi hủy biên bản" : "Lỗi xoá biên bản"))
    return data
  }

  // Mở hộp Huỷ / Xoá ⇒ tải danh sách phiếu đề nghị liên quan (huỷ kèm / cảnh báo).
  useEffect(() => {
    if (dangerDialog !== "cancel" && dangerDialog !== "delete") return
    if (!id || id === "new") return
    let alive = true
    setLinkedPurchases(null)
    setLinkedPurchasesError(null)
    setCancelLinkedPurchases(true)
    void (async () => {
      try {
        const res = await authFetch(`/api/maintenance/records/${id}/close`)
        const data = (await res.json().catch(() => ({}))) as { error?: string; purchases?: RecordLinkedPurchase[] }
        if (!alive) return
        if (!res.ok) {
          setLinkedPurchasesError(data.error || `Không tải được phiếu đề nghị liên quan (lỗi máy chủ ${res.status}) — đóng hộp và thử lại`)
          setLinkedPurchases([])
          return
        }
        setLinkedPurchases(data.purchases || [])
      } catch (err) {
        if (!alive) return
        setLinkedPurchasesError(err instanceof Error ? err.message : "Không tải được phiếu đề nghị liên quan")
        setLinkedPurchases([])
      }
    })()
    return () => { alive = false }
  }, [dangerDialog, id])

  // Admin huỷ yêu cầu ký đang luân chuyển (kể cả đã có người ký) để sửa biên bản rồi gửi ký lại.
  const doCancelSigning = async (reason: string) => {
    if (!signingStatus?.yeuCauId) return
    setSaving(true); setSaveError(null)
    try {
      const res = await authFetch("/api/signing/cancel-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ yeuCauId: signingStatus.yeuCauId, force: true, lyDo: reason }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) { setSaveError(data.error || "Lỗi huỷ yêu cầu ký"); return }
      setSaveSuccess(`Đã huỷ yêu cầu ký biên bản ${record?.ma_bb || ""}. Sửa xong bấm “Gửi ký duyệt” để ký lại từ đầu.`)
      void reloadSigningStatus()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Lỗi huỷ yêu cầu ký")
    } finally {
      setSaving(false)
      setDangerDialog(null)
    }
  }

  // "Gửi ký lại" biên bản bị trả về: huỷ yêu cầu ký cũ ở server rồi mở modal ký dựng PDF mới (GĐ6).
  const handleResend = async () => {
    if (!factoryId || effectiveIsNew) return
    if (isEditMode) {
      setSaveError("Đang ở chế độ chỉnh sửa — bấm “Lưu biên bản” (hoặc “Hủy sửa”) trước khi gửi ký lại.")
      return
    }
    if (ktBlockedReason) { setSaveError(ktBlockedReason); return }
    setResending(true); setSaveError(null)
    try {
      const res = await authFetch(`/api/maintenance/records/${effectiveId}/resend`, { method: "POST" })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) { setSaveError(data.error || "Không gửi ký lại được"); return }
      setSigningStatus(undefined)
      setSigningStatusChecked(true)
      setSigningStatusError(false)
      setSignModalOpen(true)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Không gửi ký lại được")
    } finally {
      setResending(false)
    }
  }

  const doCancel = async (reason: string) => {
    if (!factoryId || !id || id === "new") return
    setSaving(true); setSaveError(null)
    try {
      const data = await closeRecordOnServer("cancel", reason)
      const purchaseNote = data.cancelledPurchases?.length
        ? ` Đã huỷ kèm phiếu đề nghị ${data.cancelledPurchases.join(", ")}.`
        : ""
      setSaveSuccess(
        (data.cancelledDocs
          ? `Biên bản ${record?.ma_bb || ""} đã được hủy. Phiếu xuất kho liên quan đã bị hủy và vật tư đã được hoàn trả về kho.`
          : `Biên bản ${record?.ma_bb || ""} đã được hủy.`) + purchaseNote,
      )
      void loadRecord(factoryId, id)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Lỗi hủy biên bản")
    } finally {
      setSaving(false)
      // Đóng hộp thoại cả khi lỗi — thông báo lỗi hiện ở toast của trang (hộp thoại che toast).
      setDangerDialog(null)
    }
  }

  // "Hủy sau khi hoàn tất" — gọi API server-side mới (đảo ngược xuất kho + đưa biên bản về
  // chờ ký + đánh dấu yêu cầu ký cũ là 'huy'), thay thế handleUnApprove cũ (từng tự thao tác
  // trực tiếp bằng client). Xem src/app/api/maintenance/reverse-approval/route.ts.
  const handleReverseApproval = () => {
    if (!factoryId || !id || id === "new") return
    setDangerDialog("reverse")
  }

  const doReverseApproval = async (reason: string) => {
    if (!factoryId || !id || id === "new") return
    setSaving(true); setSaveError(null)
    try {
      const session = await getFreshAuthSession()
      if (!session?.user) { setSaveError("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."); return }
      const res = await fetch("/api/maintenance/reverse-approval", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ recordId: id, factoryId, lyDo: reason }),
      })
      const data = await res.json()
      if (!res.ok) { setSaveError(data.error || "Lỗi hủy sau khi hoàn tất"); return }
      setSaveSuccess(`Đã hủy sau khi hoàn tất. Biên bản ${record?.ma_bb || ""} về trạng thái Chờ ký. Tồn kho đã được hoàn nguyên.`)
      void loadRecord(factoryId, id)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Lỗi hủy sau khi hoàn tất")
    } finally {
      setSaving(false)
      setDangerDialog(null)
    }
  }

  // GĐ2 (bug.md #3) — biên bản KẸT: ký xong nhưng xuất kho lỗi ⇒ admin "Thử xuất kho lại".
  const handleRetryIssue = async () => {
    if (!factoryId || !id || id === "new") return
    if (!window.confirm("Thử xuất kho lại cho biên bản này? Hệ thống kiểm tồn rồi tạo phiếu xuất kho; thành công thì biên bản chuyển Đã duyệt.")) return
    setSaving(true); setSaveError(null)
    try {
      const res = await authFetch(`/api/maintenance/records/${id}/retry-issue`, { method: "POST" })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setSaveError(data.error || "Lỗi thử xuất kho lại"); return }
      setSaveSuccess(`Đã xuất kho. Biên bản ${record?.ma_bb || ""} chuyển Đã duyệt.`)
      void loadRecord(factoryId, id)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Lỗi thử xuất kho lại")
    } finally {
      setSaving(false)
    }
  }

  const handleResubmit = async () => {
    if (!factoryId || !id || id === "new") return
    setSaving(true); setSaveError(null)
    try {
      const { error } = await supabase
        .from("maintenance_records")
        .update({ trang_thai: "cho_duyet", ly_do_tu_choi: null })
        .eq("id", id)
        .eq("factory_id", factoryId)
      if (error) { setSaveError(error.message); return }
      void fetch("/api/maintenance/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recordId: id, factoryId }),
      }).catch(() => {})
      setSaveSuccess(`Đã gửi duyệt lại biên bản ${record?.ma_bb || ""}.`)
      void loadRecord(factoryId, id)
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteRecord = () => {
    if (!factoryId || !id || id === "new" || !record) return
    setDangerDialog("delete")
  }

  const doDeleteRecord = async (reason: string) => {
    if (!factoryId || !id || id === "new" || !record) return
    setSaving(true); setSaveError(null)
    try {
      await closeRecordOnServer("delete", reason)
      router.push("/dashboard/maintenance/records")
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Lỗi xoá biên bản")
    } finally {
      setSaving(false)
      setDangerDialog(null)
    }
  }


  const handleSave = async () => {
    if (!factoryId || lines.length === 0) {
      setSaveError("Vui lòng chọn ít nhất một thiết bị")
      return
    }
    if (bgdPhuTrach && giamDoc && bgdPhuTrach === giamDoc) {
      setSaveError("BGĐ phụ trách và Giám đốc phải là 2 người khác nhau.")
      return
    }
    // Validate tồn kho trước khi lưu — refresh số tồn tươi ngay trước khi so sánh
    const saveStockItemIds = Array.from(
      new Set(
        lines.flatMap((l) => l.materials.filter((m) => m.nguon === "trong_kho" && m.inventory_item_id).map((m) => m.inventory_item_id)),
      ),
    )
    const freshItemsForSave = saveStockItemIds.length > 0 ? await refreshMaterialStock(factoryId, saveStockItemIds) : inventoryItems
    // GĐ2 (bug.md #4): CỘNG DỒN số lượng theo mã qua mọi thiết bị — trước đây so từng dòng riêng,
    // 2 thiết bị cùng dùng 1 mã mỗi dòng vừa đủ tồn nhưng tổng vượt tồn vẫn lưu được.
    const needByItem = new Map<string, { name: string; dvt: string; need: number; lineCount: number }>()
    for (const ln of lines) {
      for (const mat of ln.materials) {
        if (mat.nguon !== "trong_kho" || !mat.inventory_item_id) continue
        const qty = parseFloat(mat.so_luong) || 0
        const cur = needByItem.get(mat.inventory_item_id)
        if (cur) { cur.need += qty; cur.lineCount += 1 }
        else needByItem.set(mat.inventory_item_id, { name: mat.ten_vat_tu || "Vật tư", dvt: mat.dvt, need: qty, lineCount: 1 })
      }
    }
    const stockViolations: string[] = []
    for (const [itemId, n] of needByItem) {
      const item = freshItemsForSave.find((i) => i.id === itemId)
      if (item && n.need > item.currentStock) {
        const where = item.primaryWarehouseCode ? ` (kho ${item.primaryWarehouseCode})` : ""
        const sum = n.lineCount > 1 ? ` — tổng ${n.lineCount} dòng thiết bị` : ""
        stockViolations.push(`${n.name}: cần ${n.need} ${n.dvt}${sum}, tồn ${item.currentStock}${where}`)
      }
    }
    if (stockViolations.length > 0) {
      setSaveError(`Vượt tồn kho:\n${stockViolations.join("\n")}`)
      return
    }

    // Vật tư mua ngoài phải có MÃ trong danh mục kho (inventory_items) — đi qua Đề nghị mua →
    // nhập kho tạm KT → xuất KT. Thiếu mã là lập đề nghị mua bị lỗi khoá ngoại item_id.
    // Biên bản đã duyệt (dữ liệu lịch sử) không chặn để admin vẫn sửa được thông tin khác.
    if (record?.trang_thai !== "da_duyet") {
      const knownItemIds = new Set(inventoryItems.map((i) => i.id))
      const noCode = lines.flatMap((l) =>
        l.materials
          .filter((m) => (m.nguon === "ben_ngoai" || m.nguon === "gia_cong") && m.ten_vat_tu.trim() && !knownItemIds.has(m.inventory_item_id))
          .map((m) => m.ten_vat_tu.trim()),
      )
      if (noCode.length > 0) {
        setSaveError(
          `Chọn hoặc tạo mã cho vật tư mua ngoài / dịch vụ gia công (bấm "+ Thêm mã"):\n${Array.from(new Set(noCode)).join("\n")}`,
        )
        return
      }
    }

    // Validate các trường bắt buộc: nội dung, nguyên nhân (Sửa chữa), cách khắc phục, hình ảnh,
    // và ĐVT/số lượng/đơn giá của vật tư đã chọn.
    const fieldViolations: string[] = []
    for (const l of lines) {
      const tenTb = l.ten_tb || "(chưa chọn thiết bị)"

      const noiDungOk = l.noi_dung.trim() || (hangMuc === "Bảo dưỡng" && noiDungChung.trim())
      if (!noiDungOk) {
        fieldViolations.push(`Thiết bị ${tenTb}: thiếu Mô tả tình trạng`)
      }

      if (hangMuc === "Sửa chữa" && !l.nguyen_nhan.trim()) {
        fieldViolations.push(`Thiết bị ${tenTb}: thiếu Nguyên nhân`)
      }

      const khacPhucOk = l.cac_khac_phuc.trim() || (hangMuc === "Bảo dưỡng" && cacKhacPhucChung.trim())
      if (!khacPhucOk) {
        fieldViolations.push(`Thiết bị ${tenTb}: thiếu Cách khắc phục`)
      }

      const imagesOk = l.image_urls.filter(Boolean).length > 0 ||
        (hangMuc === "Bảo dưỡng" && imageUrlsChung.filter(Boolean).length > 0)
      if (!imagesOk) {
        fieldViolations.push(`Thiết bị ${tenTb}: thiếu hình ảnh`)
      }

      for (const m of l.materials.filter((m) => m.ten_vat_tu.trim())) {
        if (!m.dvt.trim()) fieldViolations.push(`Vật tư ${m.ten_vat_tu} (thiết bị ${tenTb}): thiếu Đơn vị tính`)
        if (!(parseFloat(m.so_luong) > 0)) fieldViolations.push(`Vật tư ${m.ten_vat_tu} (thiết bị ${tenTb}): thiếu Số lượng hợp lệ`)
        if (!(parseFloat(m.don_gia) > 0)) {
          fieldViolations.push(`Vật tư ${m.ten_vat_tu} (thiết bị ${tenTb}): thiếu Đơn giá`)
        }
      }
    }
    if (fieldViolations.length > 0) {
      setSaveError(fieldViolations.join("\n"))
      return
    }

    setSaving(true); setSaveError(null)
    try {
      const maBB = effectiveIsNew ? await generateMaBB(factoryId, ngay, boPhan) : (record?.ma_bb || null)
      const nguoiTao = effectiveIsNew ? (user?.full_name || user?.username || null) : record?.nguoi_tao
      const createdBy = effectiveIsNew ? (user?.id ?? null) : (record?.created_by ?? null)

      const headerPayload = {
        factory_id: factoryId,
        ma_bb: maBB,
        hang_muc: hangMuc,
        ngay,
        tu_gio: tuGio || null,
        den_gio: denGio || null,
        bo_phan: boPhan,
        nguoi_tao: nguoiTao,
        created_by: createdBy,
        nguoi_thuc_hien: selectedStaff,
        nv_phu_trach: nvPhuTrach || null,
        // Đồng bộ cùng giá trị "Nhân viên phụ trách" vào cột cũ để không phá vỡ dữ liệu/mẫu in cũ
        phu_trach_bao_tri: nvPhuTrach || null,
        bgd_phu_trach: bgdPhuTrach || null,
        giam_doc: giamDoc || null,
        ghi_chu: ghiChu || null,
        noi_dung_chung: noiDungChung.trim() || null,
        nguyen_nhan_chung: nguyenNhanChung.trim() || null,
        cac_khac_phuc_chung: cacKhacPhucChung.trim() || null,
        image_urls_chung: imageUrlsChung.filter(Boolean).length > 0 ? imageUrlsChung.filter(Boolean) : null,
        // Tường minh — không giả định có trigger auto-update, cùng bài học đã rút ra ở
        // qc_results/dispatch_entries (cần để phát hiện "dữ liệu đã đổi sau khi ký").
        updated_at: new Date().toISOString(),
        trang_thai: record?.trang_thai || "cho_duyet",
      }

      let recordId = effectiveIsNew ? null : effectiveId

      if (effectiveIsNew) {
        // Retry khi trùng ma_bb (23505) — hiếm gặp, chỉ xảy ra nếu 2 người bấm Lưu gần
        // như đồng thời cho cùng bộ phận + cùng ngày. generateMaBB() giờ đã lấy số lớn
        // nhất + 1 nên lần thử lại sẽ tự nhảy qua số vừa bị chiếm. Lỗi khác 23505 báo
        // ngay, không retry.
        let insertAttempt = 0
        let insertedId: string | null = null
        let lastError: { message: string; code?: string } | null = null
        while (insertAttempt < 3 && !insertedId) {
          insertAttempt += 1
          const maBBAttempt = insertAttempt === 1 ? maBB : await generateMaBB(factoryId, ngay, boPhan)
          const { data: inserted, error: insErr } = await supabase
            .from("maintenance_records")
            .insert({ ...headerPayload, ma_bb: maBBAttempt })
            .select("id")
            .single()
          if (!insErr) {
            insertedId = inserted.id
            break
          }
          lastError = insErr
          if (insErr.code !== "23505") break
        }
        if (!insertedId) { setSaveError(lastError?.message || "Không tạo được biên bản"); return }
        recordId = insertedId
      } else {
        const { error: updErr } = await supabase
          .from("maintenance_records")
          .update(headerPayload)
          .eq("id", effectiveId)
          .eq("factory_id", factoryId)
        if (updErr) { setSaveError(updErr.message); return }
      }

      if (!recordId) { setSaveError("Không tạo được biên bản"); return }

      // Delete old lines & materials when editing
      if (!effectiveIsNew) {
        await supabase.from("maintenance_materials").delete().eq("record_id", recordId)
        await supabase.from("maintenance_record_lines").delete().eq("record_id", recordId)
      }

      // Insert lines
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i]
        const linePayload = {
          record_id: recordId,
          factory_id: factoryId,
          sort_order: i,
          asset_id: l.asset_id || null,
          dispatch_vehicle_id: l.dispatch_vehicle_id || null,
          ten_tb: l.ten_tb,
          ma_tb: l.ma_tb,
          ten_tai_xe: l.ten_tai_xe || null,
          noi_dung: l.noi_dung || null,
          nguyen_nhan: l.nguyen_nhan || null,
          cac_khac_phuc: l.cac_khac_phuc || null,
          // Lớn/Nhỏ luôn tính lại theo ngưỡng nhà máy lúc lưu (không chọn tay).
          loai_sua_chua: hangMuc === "Sửa chữa" ? suggestLoaiSuaChua(parseFloat(l.chi_phi_dk) || 0, l.loai_tien || "USD") : null,
          chi_phi_dk: parseFloat(l.chi_phi_dk) || 0,
          loai_tien: l.loai_tien || "USD",
          cong_tho: parseFloat(l.cong_tho) || 0,
          nhien_lieu_su_dung: l.nhien_lieu_su_dung || null,
          dvt_do: l.dvt_do || null,
          so_luong_do: l.so_luong_do ? parseFloat(l.so_luong_do) : null,
          km_dong_ho: l.km_dong_ho ? parseFloat(l.km_dong_ho) : null,
          chat_luong: l.chat_luong || null,
          image_urls: l.image_urls,
        }

        const { data: insertedLine, error: lineErr } = await supabase
          .from("maintenance_record_lines")
          .insert(linePayload)
          .select("id")
          .single()
        if (lineErr) { setSaveError(lineErr.message); return }

        // Insert materials
        if (l.materials.length > 0) {
          const matPayloads = l.materials
            .filter((m) => m.ten_vat_tu.trim())
            .map((m, mi) => ({
              line_id: insertedLine.id,
              record_id: recordId,
              factory_id: factoryId,
              sort_order: mi,
              nguon: m.nguon,
              inventory_item_id: m.inventory_item_id || null,
              ten_vat_tu: m.ten_vat_tu.trim(),
              dvt: m.dvt.trim() || null,
              so_luong: parseFloat(m.so_luong) || 0,
              don_gia: parseFloat(m.don_gia) || null,
              loai_tien: m.loai_tien || null,
              nguon_chi: m.nguon === "trong_kho" ? "NMCB" : m.nguon_chi || "NMCB",
            }))

          if (matPayloads.length > 0) {
            const { error: matErr } = await supabase.from("maintenance_materials").insert(matPayloads)
            if (matErr) { setSaveError(matErr.message); return }
          }
        }
      }

      const kpiLabel = maBB || record?.ma_bb || "Biên bản bảo trì"
      if (effectiveIsNew) {
        // Nạp lại bản ghi thật + đánh dấu "đã lưu xong" NGAY (độc lập với URL) để badge "Gửi ký
        // duyệt" hiện ra ngay, không cần đợi router.push (vẫn delay tới khi đóng banner KPI).
        // Chỉ chạy ĐÚNG 1 LẦN cho lần Lưu đầu tiên — từ lần Lưu thứ 2 trở đi (kể cả khi vẫn
        // đang ở URL "new", chưa điều hướng), effectiveIsNew đã false nên rơi vào nhánh else.
        await loadRecord(factoryId, recordId)
        setSavedRecordId(recordId)
        setIsEditMode(false)
        // KHÔNG router.push ngay — điều hướng bị delay tới khi KpiLinkPrompt đóng (onDone).
        setKpiPrompt({ recordId: recordId, recordLabel: kpiLabel, navigateTo: `/dashboard/maintenance/records/${recordId}` })
      } else {
        setSaveSuccess(`Đã lưu biên bản ${record?.ma_bb || ""}. Trạng thái: ${trangThaiLabel(record?.trang_thai)}.`)
        setIsEditMode(false)
        void loadRecord(factoryId, effectiveId)
        setKpiPrompt({ recordId: recordId, recordLabel: kpiLabel })
      }
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Lỗi không xác định")
    } finally {
      setSaving(false)
    }
  }

  // Modal "Thêm vật tư mua ngoài": tạo mã mới (API) hoặc "Dùng mã này" với vật tư gần giống đã có.
  const applyExtMatToLine = (item: { id: string; name: string; unit: string | null; don_gia: number | null; loai_tien: string | null; la_dich_vu?: boolean | null }) => {
    if (!newExtMatModal) return
    updateMaterial(newExtMatModal.lineId, newExtMatModal.matId, {
      // Nguồn dòng theo đúng loại mã vừa tạo/chọn: dịch vụ ⇒ Gia công ngoài, vật tư ⇒ Mua ngoài.
      nguon: item.la_dich_vu === true ? "gia_cong" : "ben_ngoai",
      inventory_item_id: item.id,
      ten_vat_tu: item.name,
      dvt: item.unit || "",
      don_gia: item.don_gia ? String(item.don_gia) : "",
      loai_tien: item.loai_tien || "USD",
    })
    setNewExtMatModal(null)
  }

  const handleExtMatCreated = ({ item: it, warehouse }: CreatedExtMaterial) => {
    const option: InventoryItemOption = {
      id: it.id,
      code: it.code,
      name: it.name,
      unit: it.unit,
      specification: it.specification,
      default_warehouse_ids: it.default_warehouse_ids || [],
      manages_lot: false,
      category_id: it.category_id,
      currentStock: 0,
      primaryWarehouseId: warehouse?.id || null,
      primaryWarehouseCode: warehouse?.code || null,
      don_gia: Number(it.don_gia) || 0,
      loai_tien: it.loai_tien || "USD",
      la_dich_vu: it.la_dich_vu === true,
    }
    setInventoryItems((prev) => [...prev, option].sort((a, b) => a.code.localeCompare(b.code)))
    applyExtMatToLine({ id: it.id, name: it.name, unit: it.unit, don_gia: option.don_gia, loai_tien: option.loai_tien, la_dich_vu: option.la_dich_vu })
  }

  const handleUseExistingExtMat = (it: ExtCatalogItem) => {
    // Ưu tiên số liệu đã nạp (đơn giá/kho chính); vật tư chưa có trong danh sách đang hoạt động
    // của trang (mới tạo ở nơi khác) thì dùng số liệu từ danh mục của modal.
    const opt = inventoryItems.find((o) => o.id === it.id)
    applyExtMatToLine(opt
      ? { id: opt.id, name: opt.name, unit: opt.unit, don_gia: opt.don_gia, loai_tien: opt.loai_tien, la_dich_vu: opt.la_dich_vu }
      : { id: it.id, name: it.name, unit: it.unit, don_gia: it.don_gia, loai_tien: it.loai_tien, la_dich_vu: it.la_dich_vu })
    if (!opt && factoryId) void loadInventoryItems(factoryId)
  }

  // U1b — chế độ xem: tab mobile (Tài liệu/Ký duyệt) + tab cột tài liệu (File đã ký/Nội dung).
  const isDesktop = useIsDesktop()
  const [mobileTab, setMobileTab] = useState<"doc" | "info">("doc")
  const [docTab, setDocTab] = useState<"file" | "content" | null>(null)

  const recordQrUrl = useMemo(() => {
    if (!record?.id || typeof window === "undefined") return ""
    return `${window.location.origin}/dashboard/maintenance/records/${record.id}`
  }, [record?.id])

  // GĐ7: "Trả về" ngay ở trang chi tiết (người ký đến lượt, đã có người ký trước).
  const signingReturn = useSigningReturn({
    yeuCauId: signingStatus?.trangThai === "dang_luan_chuyen" ? signingStatus.yeuCauId : null,
    userId: user?.id,
    onReturned: () => {
      setSaveSuccess("Đã trả về — người ký trước cần sửa & ký lại.")
      setSigningStatus(undefined)
      setSigningStatusChecked(false)
      setSigningStatusError(false)
      if (factoryId) void loadSigningStatus(factoryId, effectiveId)
    },
  })

  if (loading) return <MaintenanceShell><div className="p-12 text-center text-slate-400">Đang tải...</div></MaintenanceShell>

  const statusBadge = <StatusBadge domain="maintenance" status={record?.trang_thai || "cho_duyet"} />

  // ── Ký duyệt điện tử: dữ liệu dùng chung cho thẻ ký (chế độ sửa) và hộp hành động (chế độ xem) ──
  // NV phụ trách (người được chọn ở ô "Nhân viên phụ trách") gửi ký được như người tạo — khớp server
  // create-request (isMaintenanceRecordTeam). So theo tên hiển thị, như isRecordTeamMember.
  const myNames = [user?.full_name, user?.username].filter((v): v is string => !!v)
  const isNvPhuTrach = !!record && [record.nv_phu_trach, record.phu_trach_bao_tri].some((n) => !!n && myNames.includes(n))
  const canCreateSign = !!user && hasPermission(user, "maintenance.create") && (isAdmin || isCreator || isNvPhuTrach)
  // Quyền xem giá (người dùng chốt 2026-11-07): admin / maintenance.view_cost, hoặc chính người tạo / phụ trách
  // biên bản này. Chỉ ẩn HIỂN THỊ — state + payload lưu giữ nguyên giá. PDF đã ký số bất biến, vẫn có giá.
  const canSeeCost = effectiveIsNew || isCreator || isNvPhuTrach || canSeeMaintenanceRecordCost(user, record)
  // BGĐ phụ trách và Giám đốc phải là 2 người khác nhau (2 bước ký khác nhau).
  const sameApproverReason = bgdPhuTrach && giamDoc && bgdPhuTrach === giamDoc
    ? "BGĐ phụ trách và Giám đốc phải là 2 người khác nhau."
    : null
  const ktBlockedReason = sameApproverReason || (ktStatus && ktStatus.totalShortage > 0
    ? describeKtShortage(ktStatus.items)
    : null)
  const reloadSigningStatus = () => {
    setSigningStatus(undefined)
    setSigningStatusChecked(false)
    setSigningStatusError(false)
    if (factoryId) void loadSigningStatus(factoryId, effectiveId)
  }
  const showToast = (msg: string, ok = true) => {
    if (ok) setSaveSuccess(msg)
    else setSaveError(msg)
  }
  // Bản in chưa ký — trang in dùng chung `/dashboard/maintenance/print` (trước đây trỏ nhầm
  // `/records/{id}/print` không tồn tại). Dùng effectiveId để đúng bản ghi ngay sau lần Lưu đầu.
  const printHref = `/dashboard/maintenance/print?type=${printDocType}&record_id=${effectiveId}`
  const signedFileEndpoint = `/api/maintenance/records/${effectiveId}/file-url`
  const openSignedFile = async (download: boolean) => {
    // Xem: `?view=1` → mở qua route app để trình xem PDF lưu ra "Biên bản {mã}.pdf" (không phải "v4.pdf").
    const r = await openSecureFile(`${signedFileEndpoint}?${download ? "download=1" : "view=1"}`, { notify: false })
    if (!r.ok) setSaveError(r.error)
  }

  const renderReadOnlyGeneralInfo = () => (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
      <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-5">
        <h2 className="text-base font-extrabold text-slate-800 flex items-center gap-2">
          <Wrench size={18} className="text-mod-600" />
          Thông tin chung
        </h2>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-5">
        <div>
          <p className="text-sm font-medium text-slate-500">Hạng mục</p>
          <div className="mt-1">
            <span
              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold ${
                hangMuc === "Sửa chữa"
                  ? "bg-amber-100 text-amber-800 border border-amber-200"
                  : "bg-sky-100 text-sky-800 border border-sky-200"
              }`}
            >
              {hangMuc}
            </span>
          </div>
        </div>
        <div>
          <p className="text-sm font-medium text-slate-500">Bộ phận</p>
          <p className="text-base font-bold text-slate-900 mt-1">{boPhan || "—"}</p>
        </div>
        <div>
          <p className="text-sm font-medium text-slate-500">Ngày lập biên bản</p>
          <p className="text-base font-semibold text-slate-800 mt-1">{fmtDateVi(ngay)}</p>
        </div>
        <div>
          <p className="text-sm font-medium text-slate-500">Giờ bắt đầu</p>
          <p className="text-base font-semibold text-slate-800 mt-1">{tuGio || "—"}</p>
        </div>
        <div>
          <p className="text-sm font-medium text-slate-500">Giờ kết thúc</p>
          <p className="text-base font-semibold text-slate-800 mt-1">
            {denGio ? denGio.replace("T", " ") : "—"}
          </p>
        </div>
        <div>
          <p className="text-sm font-medium text-slate-500">Người tạo biên bản</p>
          <p className="text-base font-semibold text-slate-800 mt-1">{record?.nguoi_tao || "—"}</p>
        </div>
      </div>
    </div>
  )

  const renderReadOnlyLines = () => (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
      <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-5">
        <h2 className="text-base font-extrabold text-slate-800 flex items-center gap-2">
          <Wrench size={18} className="text-mod-600" />
          Chi tiết Thiết bị & Hạng mục bảo trì
        </h2>
        <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 font-mono">
          {lines.length} {isDoiXe ? "xe" : "thiết bị"}
        </span>
      </div>

      {/* Nội dung bảo dưỡng chung nếu có */}
      {hangMuc === "Bảo dưỡng" && (noiDungChung.trim() || nguyenNhanChung.trim() || cacKhacPhucChung.trim() || imageUrlsChung.filter(Boolean).length > 0) && (
        <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50/60 p-5 space-y-3">
          <div className="flex items-center gap-2 text-amber-800 font-bold text-sm">
            <span className="w-5 h-5 rounded-full bg-amber-500 text-white text-xs flex items-center justify-center">★</span>
            Nội dung bảo dưỡng chung (áp dụng cho tất cả thiết bị)
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            {noiDungChung.trim() && (
              <div>
                <span className="font-bold text-amber-900 block mb-1">Mô tả bảo dưỡng chung:</span>
                <p className="text-slate-800 whitespace-pre-wrap">{noiDungChung}</p>
              </div>
            )}
            {nguyenNhanChung.trim() && (
              <div>
                <span className="font-bold text-amber-900 block mb-1">Lý do bảo dưỡng chung:</span>
                <p className="text-slate-800 whitespace-pre-wrap">{nguyenNhanChung}</p>
              </div>
            )}
            {cacKhacPhucChung.trim() && (
              <div>
                <span className="font-bold text-amber-900 block mb-1">Khối lượng / Cách khắc phục chung:</span>
                <p className="text-slate-800 whitespace-pre-wrap">{cacKhacPhucChung}</p>
              </div>
            )}
          </div>
          {imageUrlsChung.filter(Boolean).length > 0 && (
            <div className="pt-2 border-t border-amber-200/60">
              <span className="text-xs font-bold text-amber-900 block mb-1.5">Ảnh chung ({imageUrlsChung.filter(Boolean).length} ảnh):</span>
              <div className="flex flex-wrap gap-2">
                {imageUrlsChung.filter(Boolean).map((url, i) => (
                  <img
                    key={url}
                    src={url}
                    alt={`Ảnh chung ${i + 1}`}
                    loading="lazy"
                    className="w-16 h-16 rounded-xl object-cover border border-amber-300 shadow-2xs hover:opacity-80 hover:scale-105 transition-all cursor-pointer"
                    onClick={() => setZoomImageUrl(url)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Danh sách từng dòng */}
      {lines.length === 0 ? (
        <div className="p-8 text-center text-slate-400">
          <Wrench size={32} className="mx-auto mb-2 opacity-30" />
          <p className="text-sm">Chưa có thiết bị nào trong biên bản.</p>
        </div>
      ) : (
        <div className="space-y-5">
          {lines.map((line, idx) => (
            <div key={line.id} className="rounded-2xl border border-slate-200 bg-slate-50/40 p-5 shadow-2xs">
              {/* Header dòng */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-3 mb-4">
                <div className="flex items-center gap-3">
                  <span className="w-7 h-7 rounded-full bg-mod-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <div>
                    <span className="text-base font-bold text-slate-900">{line.ten_tb}</span>
                    <span className="ml-2 text-xs font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200">
                      {line.ma_tb}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {hangMuc === "Sửa chữa" && line.loai_sua_chua && (
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                        line.loai_sua_chua === "lon"
                          ? "bg-red-100 text-red-700 border border-red-200"
                          : "bg-slate-100 text-slate-600 border border-slate-200"
                      }`}
                    >
                      {line.loai_sua_chua === "lon" ? `Sửa chữa lớn (> ${formatRepairThreshold(repairThreshold)})` : `Sửa chữa nhỏ (≤ ${formatRepairThreshold(repairThreshold)})`}
                    </span>
                  )}
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                      line.chat_luong === "Không đạt"
                        ? "bg-red-100 text-red-700 border border-red-200"
                        : "bg-emerald-100 text-emerald-700 border border-emerald-200"
                    }`}
                  >
                    Chất lượng: {line.chat_luong || "Đạt"}
                  </span>
                  {canSeeCost && (
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200 font-mono">
                      {currencySymbol(line.loai_tien)} {Number(line.chi_phi_dk || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                    </span>
                  )}
                </div>
              </div>

              {/* Thông tin riêng Đội xe nếu có */}
              {boPhan === "Đội xe" && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4 p-3 bg-white rounded-xl border border-slate-200/60 text-xs">
                  <div>
                    <span className="text-slate-400 font-medium block">Tài xế</span>
                    <span className="font-bold text-slate-800 mt-0.5 block">{line.ten_tai_xe || "—"}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-medium block">Chỉ số công-tơ-mét</span>
                    <span className="font-bold text-slate-800 mt-0.5 block font-mono">
                      {line.km_dong_ho ? `${line.km_dong_ho} km` : "—"}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-medium block">Nhiên liệu sử dụng</span>
                    <span className="font-bold text-slate-800 mt-0.5 block">
                      {line.nhien_lieu_su_dung ? `${line.nhien_lieu_su_dung} (${line.so_luong_do || 0} ${line.dvt_do || ""})` : "—"}
                    </span>
                  </div>
                </div>
              )}

              {/* Nội dung sự cố / Tình trạng */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
                <div>
                  <p className="text-sm font-medium text-slate-500">Mô tả tình trạng</p>
                  <p className="text-sm font-semibold text-slate-900 mt-1 whitespace-pre-wrap">
                    {line.noi_dung || (hangMuc === "Bảo dưỡng" ? "(Dùng nội dung bảo dưỡng chung)" : "—")}
                  </p>
                </div>
                {(hangMuc === "Sửa chữa" || (hangMuc === "Bảo dưỡng" && boPhan === "Đội xe")) && (
                  <div>
                    <p className="text-sm font-medium text-slate-500">
                      {hangMuc === "Sửa chữa" ? "Nguyên nhân hư hỏng" : "Lý do bảo dưỡng"}
                    </p>
                    <p className="text-sm font-semibold text-slate-900 mt-1 whitespace-pre-wrap">
                      {line.nguyen_nhan || (hangMuc === "Bảo dưỡng" ? "(Dùng lý do bảo dưỡng chung)" : "—")}
                    </p>
                  </div>
                )}
                <div>
                  <p className="text-sm font-medium text-slate-500">Cách khắc phục</p>
                  <p className="text-sm font-semibold text-slate-900 mt-1 whitespace-pre-wrap">
                    {line.cac_khac_phuc || (hangMuc === "Bảo dưỡng" ? "(Dùng cách khắc phục chung)" : "—")}
                  </p>
                </div>
              </div>

              {/* Chi phí & Công thợ */}
              {canSeeCost && (
              <div className="flex flex-wrap items-center gap-4 py-2.5 px-3.5 bg-slate-100/70 rounded-xl mb-4 text-xs">
                <div>
                  <span className="text-slate-500 font-medium">Chi phí vật tư: </span>
                  <span className="font-bold text-slate-900 font-mono">
                    {currencySymbol(line.loai_tien)} {Number(line.chi_phi_dk || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })} {line.loai_tien}
                  </span>
                </div>
                <div className="text-slate-300">|</div>
                <div>
                  <span className="text-slate-500 font-medium">Công thợ: </span>
                  <span className="font-bold text-slate-900 font-mono">
                    {Number(line.cong_tho || 0).toLocaleString()} {line.loai_tien}
                  </span>
                </div>
              </div>
              )}

              {/* Ảnh hiện trường */}
              <div className="mb-4">
                <p className="text-xs font-bold text-slate-600 mb-2">
                  Ảnh hiện trường ({line.image_urls.filter(Boolean).length}/6)
                </p>
                {line.image_urls.filter(Boolean).length === 0 ? (
                  <p className="text-xs text-slate-400 italic">Không có ảnh hiện trường đính kèm.</p>
                ) : (
                  <div className="flex flex-wrap gap-2.5">
                    {line.image_urls.filter(Boolean).map((url, i) => (
                      <div key={url} className="relative group">
                        <img
                          src={url}
                          alt={`Ảnh ${i + 1}`}
                          loading="lazy"
                          className="w-20 h-20 rounded-xl object-cover border border-slate-200 shadow-2xs hover:opacity-85 hover:scale-105 transition-all cursor-pointer"
                          onClick={() => setZoomImageUrl(url)}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Bảng vật tư thay thế */}
              <div>
                <p className="text-xs font-bold text-slate-600 mb-2">Vật tư & Linh kiện thay thế</p>
                {line.materials.length === 0 ? (
                  <p className="text-xs text-slate-400 italic">Không sử dụng vật tư thay thế cho thiết bị này.</p>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="py-2.5 px-3">Nguồn</th>
                          <th className="py-2.5 px-3">Tên / Quy cách vật tư</th>
                          <th className="py-2.5 px-3 text-center">ĐVT</th>
                          <th className="py-2.5 px-3 text-right">Số lượng</th>
                          {canSeeCost && <th className="py-2.5 px-3 text-right">Đơn giá</th>}
                          {canSeeCost && <th className="py-2.5 px-3 text-right">Thành tiền</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {line.materials.map((mat) => {
                          const soLuong = parseFloat(mat.so_luong) || 0
                          const donGia = parseFloat(mat.don_gia) || 0
                          const thanhTien = soLuong * donGia
                          const isKho = mat.nguon === "trong_kho"
                          return (
                            <tr key={mat.id} className="hover:bg-slate-50/70 transition-colors">
                              <td className="py-2.5 px-3">
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    isKho
                                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                      : mat.nguon === "gia_cong"
                                        ? "bg-violet-50 text-violet-700 border border-violet-200"
                                        : "bg-blue-50 text-blue-700 border border-blue-200"
                                  }`}
                                >
                                  {NGUON_LABEL[mat.nguon] || "Mua ngoài"}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 font-semibold text-slate-800">
                                {mat.ten_vat_tu || "—"}
                              </td>
                              <td className="py-2.5 px-3 text-center text-slate-600 font-medium">
                                {mat.dvt || "—"}
                              </td>
                              <td className="py-2.5 px-3 text-right font-bold text-slate-900 font-mono">
                                {soLuong.toLocaleString()}
                              </td>
                              {canSeeCost && (
                                <td className="py-2.5 px-3 text-right text-slate-700 font-mono">
                                  {donGia > 0 ? `${donGia.toLocaleString()} ${mat.loai_tien || ""}` : "—"}
                                </td>
                              )}
                              {canSeeCost && (
                                <td className="py-2.5 px-3 text-right font-bold text-slate-900 font-mono">
                                  {thanhTien > 0 ? `${thanhTien.toLocaleString()} ${mat.loai_tien || ""}` : "—"}
                                </td>
                              )}
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )

  const renderEditGeneralInfo = () => (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
      <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-1">
        <h2 className="text-base font-extrabold text-slate-800 flex items-center gap-2">
          <Wrench size={18} className="text-mod-600" />
          Thông tin biên bản
        </h2>
        <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-mod-50 text-mod-800">
          Chế độ chỉnh sửa
        </span>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div>
          <label className="text-xs font-bold text-slate-600 block mb-1.5">Hạng mục *</label>
          <select
            value={hangMuc}
            onChange={(e) => setHangMuc(e.target.value as "Sửa chữa" | "Bảo dưỡng")}
            disabled={isReadOnly}
            className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50"
          >
            <option value="Sửa chữa">Sửa chữa</option>
            <option value="Bảo dưỡng">Bảo dưỡng</option>
          </select>
        </div>
        <div>
          <label className="text-xs font-bold text-slate-600 block mb-1.5">Ngày *</label>
          <input
            type="date"
            value={ngay}
            onChange={(e) => setNgay(e.target.value)}
            disabled={isReadOnly}
            className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50"
          />
        </div>
        <div>
          <label className="text-xs font-bold text-slate-600 block mb-1.5">Giờ bắt đầu</label>
          <input
            type="time"
            value={tuGio}
            onChange={(e) => setTuGio(e.target.value)}
            disabled={isReadOnly}
            className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50"
          />
        </div>
        <div>
          <label className="text-xs font-bold text-slate-600 block mb-1.5">Giờ kết thúc</label>
          <input
            type="datetime-local"
            value={denGio}
            onChange={(e) => setDenGio(e.target.value)}
            disabled={isReadOnly}
            className={`w-full px-3 py-2 border rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50 ${timeWarning ? "border-amber-400" : "border-slate-300"}`}
          />
          {timeWarning && (
            <p className="text-[11px] text-amber-600 font-semibold mt-1 flex items-center gap-1">
              <AlertTriangle size={11} /> {timeWarning}
            </p>
          )}
        </div>
      </div>
      <div>
        <label className="text-xs font-bold text-slate-600 block mb-1.5">Bộ phận *</label>
        <select
          value={boPhan}
          onChange={(e) => { setBoPhan(e.target.value); setSelectedAssetIds([]); setSelectedVehicleIds([]); setLines([]) }}
          disabled={isReadOnly}
          className="w-full md:w-64 px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50"
        >
          {BO_PHAN_LIST.map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
      </div>
    </div>
  )

  const renderEditLines = () => (
    <div className="space-y-4">
      {/* Asset / Vehicle picker */}
      {!isReadOnly && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-3">
          <label className="text-xs font-bold text-slate-600 flex items-center gap-1.5">
            <Wrench size={14} className="text-mod-600" />
            {isDoiXe ? "Chọn xe phục vụ bảo trì *" : "Chọn thiết bị phục vụ bảo trì *"}
          </label>

          {/* Dropdown trigger */}
          <div ref={assetDropdownRef} className="relative z-10">
            <button
              type="button"
              onClick={() => setAssetDropdownOpen((o) => !o)}
              className="w-full flex items-center justify-between px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm bg-white hover:border-mod-600 focus:border-mod-600 outline-none transition-colors"
            >
              <span className={(isDoiXe ? selectedVehicleIds.length > 0 : selectedAssetIds.length > 0) ? "text-slate-700 font-semibold" : "text-slate-400"}>
                {isDoiXe
                  ? (selectedVehicleIds.length > 0 ? `${selectedVehicleIds.length} xe đã chọn` : "Chọn xe từ danh sách Đội xe...")
                  : (selectedAssetIds.length > 0 ? `${selectedAssetIds.length} thiết bị đã chọn` : `Chọn thiết bị trong bộ phận "${boPhan}"...`)}
              </span>
              <ChevronDown size={16} className={`text-slate-400 shrink-0 transition-transform ${assetDropdownOpen ? "rotate-180" : ""}`} />
            </button>

            {assetDropdownOpen && (
              <div className="absolute z-[80] mt-2 w-full rounded-2xl border border-slate-200 bg-white shadow-xl p-3">
                <input
                  autoFocus
                  value={assetSearch}
                  onChange={(e) => setAssetSearch(e.target.value)}
                  placeholder={isDoiXe ? "Tìm nhanh mã hoặc tên xe..." : "Tìm nhanh mã hoặc tên thiết bị..."}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 mb-2"
                />

                <div className="flex items-center justify-between mb-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (isDoiXe) {
                        const newIds = filteredVehicles.map((v) => v.id)
                        const addIds = newIds.filter((id) => !selectedVehicleIds.includes(id))
                        setSelectedVehicleIds((prev) => [...prev, ...addIds])
                        setLines((prev) => {
                          const existing = new Set(prev.map((l) => l.dispatch_vehicle_id))
                          const toAdd = filteredVehicles.filter((v) => !existing.has(v.id))
                          return [...prev, ...toAdd.map((v) => emptyLineFromVehicle(v))]
                        })
                      } else {
                        const newIds = filteredAssets.map((a) => a.id)
                        const addIds = newIds.filter((id) => !selectedAssetIds.includes(id))
                        setSelectedAssetIds((prev) => [...prev, ...addIds])
                        setLines((prev) => {
                          const existing = new Set(prev.map((l) => l.asset_id))
                          const toAdd = filteredAssets.filter((a) => !existing.has(a.id))
                          return [...prev, ...toAdd.map((a) => emptyLine(a))]
                        })
                      }
                    }}
                    className="text-xs font-bold text-mod-600 hover:bg-mod-50 px-2.5 py-1 rounded-lg transition-colors"
                  >
                    Chọn tất cả
                  </button>
                  {(isDoiXe ? selectedVehicleIds.length > 0 : selectedAssetIds.length > 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        if (isDoiXe) { setSelectedVehicleIds([]); setLines([]) }
                        else { setSelectedAssetIds([]); setLines([]) }
                      }}
                      className="text-xs font-bold text-slate-500 hover:bg-slate-100 px-2.5 py-1 rounded-lg transition-colors"
                    >
                      Bỏ chọn
                    </button>
                  )}
                </div>

                <div className="max-h-64 overflow-y-auto space-y-1 pr-0.5">
                  {isDoiXe ? (
                    filteredVehicles.length === 0 ? (
                      <div className="text-sm text-slate-400 text-center py-4">
                        {assetSearch ? "Không tìm thấy xe phù hợp" : "Không có xe trong danh sách"}
                      </div>
                    ) : filteredVehicles.map((v) => {
                      const selected = selectedVehicleIds.includes(v.id)
                      return (
                        <label key={v.id} className={`flex items-center gap-3 px-3 py-2 rounded-xl border cursor-pointer transition-all ${selected ? "border-mod-200 bg-mod-50" : "border-slate-200 hover:border-slate-300 hover:bg-slate-50"}`}>
                          <input type="checkbox" checked={selected} onChange={() => toggleVehicle(v)} className="h-4 w-4 rounded border-slate-300 text-mod-600 focus:ring-mod-600 shrink-0" />
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-bold font-mono text-slate-800 truncate">{v.code} — {v.name}</span>
                            <span className="block text-[11px] text-slate-500 truncate">
                              {v.currentDriverName ? `Tài xế: ${v.currentDriverName}` : "Chưa có tài xế"}
                              {v.plate_number && ` · ${v.plate_number}`}
                            </span>
                          </span>
                          <span className={`text-[10px] font-semibold shrink-0 ${selected ? "text-mod-600" : "text-slate-400"}`}>Xe</span>
                        </label>
                      )
                    })
                  ) : (
                    filteredAssets.length === 0 ? (
                      <div className="text-sm text-slate-400 text-center py-4">
                        {assetSearch ? "Không tìm thấy thiết bị phù hợp" : `Không có thiết bị trong bộ phận "${boPhan}"`}
                      </div>
                    ) : filteredAssets.map((a) => {
                      const selected = selectedAssetIds.includes(a.id)
                      return (
                        <label key={a.id} className={`flex items-center gap-3 px-3 py-2 rounded-xl border cursor-pointer transition-all ${selected ? "border-mod-200 bg-mod-50" : "border-slate-200 hover:border-slate-300 hover:bg-slate-50"}`}>
                          <input type="checkbox" checked={selected} onChange={() => toggleAsset(a)} className="h-4 w-4 rounded border-slate-300 text-mod-600 focus:ring-mod-600 shrink-0" />
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-bold font-mono text-slate-800 truncate">{a.ma_tb}</span>
                            <span className="block text-[11px] text-slate-600 truncate">{a.ten_tb}</span>
                          </span>
                          <span className={`text-[10px] font-semibold shrink-0 ${selected ? "text-mod-600" : "text-slate-400"}`}>{a.loai === "xe" ? "Xe" : "Máy"}</span>
                        </label>
                      )
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Selected cards */}
          {isDoiXe ? (
            selectedVehicleIds.length > 0 && (
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2 pt-1">
                {dispatchVehicles.filter((v) => selectedVehicleIds.includes(v.id)).map((v) => (
                  <button key={v.id} type="button" onClick={() => toggleVehicle(v)} title="Bấm để bỏ chọn"
                    className="relative min-h-[84px] rounded-xl border border-mod-600 bg-mod-50 p-2.5 text-left transition-all hover:border-red-300 hover:bg-red-50 group"
                  >
                    <div className="absolute right-2 top-2 rounded-full p-1 bg-mod-600 text-white group-hover:bg-red-400 transition-colors">
                      <svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M2 5.5L4.5 8L9 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
                    </div>
                    <div className="pr-7">
                      <div className="text-xs font-bold font-mono text-slate-800 truncate">{v.code}</div>
                      <div className="mt-1 text-[11px] text-slate-600 line-clamp-2 leading-tight">{v.name}</div>
                      <div className="mt-1.5 text-[10px] font-semibold text-mod-600">
                        {v.currentDriverName || "Chưa có tài xế"}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )
          ) : (
            selectedAssetIds.length > 0 && (
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2 pt-1">
                {assets.filter((a) => selectedAssetIds.includes(a.id)).map((a) => (
                  <button key={a.id} type="button" onClick={() => toggleAsset(a)} title="Bấm để bỏ chọn"
                    className="relative min-h-[84px] rounded-xl border border-mod-600 bg-mod-50 p-2.5 text-left transition-all hover:border-red-300 hover:bg-red-50 group"
                  >
                    <div className="absolute right-2 top-2 rounded-full p-1 bg-mod-600 text-white group-hover:bg-red-400 transition-colors">
                      <svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M2 5.5L4.5 8L9 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
                    </div>
                    <div className="pr-7">
                      <div className="text-xs font-bold font-mono text-slate-800 truncate">{a.ma_tb}</div>
                      <div className="mt-1 text-[11px] text-slate-600 line-clamp-2 leading-tight">{a.ten_tb}</div>
                      <div className="mt-1.5 text-[10px] font-semibold text-mod-600">
                        {a.loai === "xe" ? "Xe" : "Máy"}{a.bien_so && ` · ${a.bien_so}`}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )
          )}
        </div>
      )}

      {/* Nội dung chung (Bảo dưỡng, ≥ 2 thiết bị) */}
      {hangMuc === "Bảo dưỡng" && lines.length > 1 && (
        <div className="bg-amber-50 rounded-2xl border border-amber-200 shadow-sm p-5 space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-amber-700 flex items-center gap-1.5">
              <span className="w-4 h-4 rounded-full bg-amber-400 text-white text-[10px] font-bold flex items-center justify-center">✎</span>
              Nội dung bảo dưỡng chung (áp dụng cho tất cả thiết bị)
            </label>
            {!isReadOnly && (
              <button
                type="button"
                onClick={() => setShowCommonContent((s) => !s)}
                className={`flex items-center gap-1 px-2.5 py-1 text-xs font-bold rounded-lg transition-all ${showCommonContent ? "bg-amber-200 text-amber-800 hover:bg-amber-300" : "bg-amber-100 text-amber-700 hover:bg-amber-200"}`}
              >
                {showCommonContent ? "Ẩn" : "+ Nhập nội dung chung"}
              </button>
            )}
          </div>
          {showCommonContent && (
            <div className="space-y-3">
              <div>
                <label className="text-[10px] font-bold text-amber-700 block mb-1">1/ Nội dung bảo dưỡng chung (F03)</label>
                <textarea
                  value={noiDungChung}
                  onChange={(e) => setNoiDungChung(e.target.value)}
                  disabled={isReadOnly}
                  rows={2}
                  placeholder="Tháo vệ sinh, tra dầu mỡ, kiểm tra bulông... (kết hợp với nội dung riêng từng thiết bị)"
                  className="w-full px-3 py-2 border border-amber-300 rounded-xl text-sm outline-none focus:border-amber-500 bg-white disabled:bg-amber-50 resize-none"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-amber-700 block mb-1">2/ Lý do bảo dưỡng chung (F03)</label>
                <textarea
                  value={nguyenNhanChung}
                  onChange={(e) => setNguyenNhanChung(e.target.value)}
                  disabled={isReadOnly}
                  rows={2}
                  placeholder="Bảo dưỡng định kỳ, đến hạn bảo trì... (kết hợp với lý do riêng từng thiết bị)"
                  className="w-full px-3 py-2 border border-amber-300 rounded-xl text-sm outline-none focus:border-amber-500 bg-white disabled:bg-amber-50 resize-none"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-amber-700 block mb-1">3/ Cách khắc phục / Khối lượng đã bảo dưỡng chung (F15)</label>
                <textarea
                  value={cacKhacPhucChung}
                  onChange={(e) => setCacKhacPhucChung(e.target.value)}
                  disabled={isReadOnly}
                  rows={2}
                  placeholder="Đã hoàn thành bảo dưỡng theo đúng quy trình... (kết hợp với cách khắc phục riêng từng thiết bị)"
                  className="w-full px-3 py-2 border border-amber-300 rounded-xl text-sm outline-none focus:border-amber-500 bg-white disabled:bg-amber-50 resize-none"
                />
              </div>

              {/* Ảnh chung */}
              <div>
                <div className="flex items-center gap-2 mb-2">
                  <label className="text-[10px] font-bold text-amber-700">
                    4/ Ảnh chung
                    <span className="font-normal text-amber-500 ml-1">({imageUrlsChung.filter(Boolean).length}/6)</span>
                  </label>
                  {!isReadOnly && imageUrlsChung.filter(Boolean).length < 6 && (
                    <button
                      type="button"
                      disabled={uploadingChungSlot}
                      onClick={handleCommonSlotClick}
                      className="flex items-center gap-1 px-2 py-1 bg-amber-100 hover:bg-amber-200 text-amber-700 text-xs font-bold rounded-lg disabled:opacity-40"
                    >
                      {uploadingChungSlot
                        ? <Loader2 size={11} className="animate-spin" />
                        : <ImagePlus size={11} />}
                      Thêm ảnh
                    </button>
                  )}
                </div>
                {imageUrlsChung.filter(Boolean).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {imageUrlsChung.filter(Boolean).map((url, slotIdx) => (
                      <div key={url} className="relative w-14 h-14">
                        <img
                          src={url}
                          alt={`Ảnh chung ${slotIdx + 1}`}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover rounded-lg border border-amber-200 cursor-pointer hover:opacity-80"
                          onClick={() => setZoomImageUrl(url)}
                        />
                        {!isReadOnly && (
                          <button
                            type="button"
                            onClick={() => setImageUrlsChung((prev) => prev.filter((_, i) => i !== slotIdx))}
                            className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-red-500 text-white rounded-full flex items-center justify-center hover:bg-red-600 shadow"
                          >
                            <X size={10} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
          {!showCommonContent && (noiDungChung.trim() || nguyenNhanChung.trim() || cacKhacPhucChung.trim() || imageUrlsChung.filter(Boolean).length > 0) && (
            <p className="text-xs text-amber-700 italic truncate">
              {[noiDungChung, nguyenNhanChung, cacKhacPhucChung].filter(Boolean).join(" · ")}
              {imageUrlsChung.filter(Boolean).length > 0 && ` · ${imageUrlsChung.filter(Boolean).length} ảnh chung`}
            </p>
          )}
        </div>
      )}

      {/* Equipment lines */}
      {lines.map((line, idx) => (
        <div key={line.id} className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          {/* Line header */}
          <div
            className="flex items-center justify-between px-5 py-3.5 bg-mod-50/70 border-b border-mod-50 cursor-pointer"
            onClick={() => updateLine(line.id, { expanded: !line.expanded })}
          >
            <div className="flex items-center gap-3">
              <span className="w-6 h-6 rounded-full bg-mod-200 text-mod-800 text-xs font-bold flex items-center justify-center">{idx + 1}</span>
              <div>
                <span className="font-bold text-slate-800">{line.ten_tb}</span>
                <span className="ml-2 text-xs text-slate-500 font-mono">{line.ma_tb}</span>
              </div>
              {hangMuc === "Sửa chữa" && line.loai_sua_chua && (
                <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${line.loai_sua_chua === "lon" ? "bg-red-100 text-red-600" : "bg-slate-100 text-slate-500"}`}>
                  {line.loai_sua_chua === "lon" ? "Lớn" : "Nhỏ"}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {!isReadOnly && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    if (isDoiXe) {
                      setSelectedVehicleIds((p) => p.filter((id) => id !== line.dispatch_vehicle_id))
                    } else {
                      setSelectedAssetIds((p) => p.filter((id) => id !== line.asset_id))
                    }
                    setLines((p) => p.filter((l) => l.id !== line.id))
                  }}
                  className="p-1.5 hover:bg-red-100 text-red-400 rounded-lg transition-colors"
                  title="Xóa thiết bị"
                >
                  <Trash2 size={14} />
                </button>
              )}
              {line.expanded ? <ChevronUp size={16} className="text-slate-400" /> : <ChevronDown size={16} className="text-slate-400" />}
            </div>
          </div>

          {line.expanded && (
            <div className="p-5 space-y-4">
              {/* Vehicle driver */}
              {boPhan === "Đội xe" && (() => {
                const isDriverManual = !!driverManualModes[line.id]
                const selectedDriver = driversList.find((d) => d.name === line.ten_tai_xe)
                return (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-bold text-slate-600">Tài xế</label>
                      {!isReadOnly && (
                        <button
                          type="button"
                          onClick={() => setDriverManualModes((prev) => ({ ...prev, [line.id]: !isDriverManual }))}
                          className="flex items-center gap-0.5 px-2 py-0.5 text-[10px] font-bold rounded-md border transition-colors bg-white text-slate-500 border-slate-300 hover:border-mod-600 hover:text-mod-600"
                        >
                          {isDriverManual ? "← Chọn danh sách" : "+ Nhập tên khác"}
                        </button>
                      )}
                    </div>
                    {isDriverManual ? (
                      <input
                        value={line.ten_tai_xe}
                        onChange={(e) => updateLine(line.id, { ten_tai_xe: e.target.value })}
                        disabled={isReadOnly}
                        className="w-full md:w-72 px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50"
                        placeholder="Tên tài xế"
                      />
                    ) : (
                      <select
                        value={line.ten_tai_xe}
                        onChange={(e) => updateLine(line.id, { ten_tai_xe: e.target.value })}
                        disabled={isReadOnly}
                        className="w-full md:w-72 px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50 bg-white"
                      >
                        <option value="">— Chọn tài xế —</option>
                        {driversList.map((d) => (
                          <option key={d.id} value={d.name}>{d.name}</option>
                        ))}
                        {line.ten_tai_xe && !selectedDriver && (
                          <option value={line.ten_tai_xe}>{line.ten_tai_xe}</option>
                        )}
                      </select>
                    )}
                  </div>
                )
              })()}

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-bold text-slate-600">Mô tả tình trạng</label>
                  {hangMuc === "Bảo dưỡng" && (noiDungChung.trim() || nguyenNhanChung.trim() || cacKhacPhucChung.trim()) && (
                    <span className="text-[10px] text-amber-600 font-semibold">Để trống = dùng nội dung chung</span>
                  )}
                </div>
                <textarea
                  value={line.noi_dung}
                  onChange={(e) => updateLine(line.id, { noi_dung: e.target.value })}
                  disabled={isReadOnly}
                  rows={2}
                  placeholder={hangMuc === "Bảo dưỡng" && (noiDungChung.trim() || nguyenNhanChung.trim() || cacKhacPhucChung.trim()) ? "Để trống = dùng nội dung chung; nhập thêm = kết hợp vào biên bản" : ""}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50 resize-none"
                />
              </div>

              {(hangMuc === "Sửa chữa" || (hangMuc === "Bảo dưỡng" && boPhan === "Đội xe")) && (
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">
                    {hangMuc === "Sửa chữa" ? "Nguyên nhân" : "Lý do bảo dưỡng"}
                  </label>
                  <textarea
                    value={line.nguyen_nhan}
                    onChange={(e) => updateLine(line.id, { nguyen_nhan: e.target.value })}
                    disabled={isReadOnly}
                    rows={2}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50 resize-none"
                  />
                </div>
              )}

              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Cách khắc phục</label>
                <textarea
                  value={line.cac_khac_phuc}
                  onChange={(e) => updateLine(line.id, { cac_khac_phuc: e.target.value })}
                  disabled={isReadOnly}
                  rows={2}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50 resize-none"
                />
              </div>

              {/* Cost */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {canSeeCost && (
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Chi phí ước tính (tự tổng hợp)</label>
                  <input
                    type="text"
                    value={`${currencySymbol(line.loai_tien)} ${Number(line.chi_phi_dk || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`}
                    disabled
                    readOnly
                    title="Tự động bằng tổng (Đơn giá × Số lượng) của vật tư gắn với thiết bị này"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-slate-50 text-slate-600 font-semibold cursor-not-allowed"
                  />
                </div>
                )}
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Loại tiền</label>
                  <select
                    value={line.loai_tien}
                    onChange={(e) => updateLine(line.id, { loai_tien: e.target.value })}
                    disabled={isReadOnly}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50"
                  >
                    {CURRENCIES.map((c) => <option key={c} value={c}>{currencySymbol(c)} {c}</option>)}
                  </select>
                </div>
                {hangMuc === "Sửa chữa" && (() => {
                  // Lớn/Nhỏ luôn tự tính theo ngưỡng nhà máy (Cài đặt → Bảo trì), không ai chọn tay.
                  const loai = isReadOnly ? line.loai_sua_chua : suggestLoaiSuaChua(Number(line.chi_phi_dk) || 0, line.loai_tien)
                  const nguong = formatRepairThreshold(repairThreshold)
                  return (
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Loại sửa chữa</label>
                      <div
                        className={`w-full px-3 py-2 border rounded-xl text-sm font-bold ${loai === "lon" ? "border-red-200 bg-red-50 text-red-700" : "border-slate-200 bg-slate-50 text-slate-600"}`}
                        title="Tự tính theo chi phí — không chọn tay"
                      >
                        {loai === "lon" ? `Lớn (> ${nguong})` : `Nhỏ (≤ ${nguong})`}
                      </div>
                      <p className="mt-1 text-[11px] text-slate-400">Tự tính theo ngưỡng {nguong} (Cài đặt → Bảo trì)</p>
                    </div>
                  )
                })()}
                {canSeeCost && (
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Công thợ</label>
                  <input
                    type="number"
                    value={line.cong_tho}
                    onChange={(e) => updateLine(line.id, { cong_tho: e.target.value })}
                    disabled={isReadOnly}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50"
                  />
                </div>
                )}
              </div>

              {/* Fuel (Đội xe) */}
              {boPhan === "Đội xe" && (() => {
                const isManual = !!fuelManualModes[line.id]
                const selectedFuel = fuelItems.find((f) => f.name === line.nhien_lieu_su_dung)
                return (
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-bold text-slate-600">Nhiên liệu sử dụng</label>
                        {!isReadOnly && (
                          <button
                            type="button"
                            onClick={() => setFuelManualModes((prev) => ({ ...prev, [line.id]: !isManual }))}
                            className="flex items-center gap-0.5 px-2 py-0.5 text-[10px] font-bold rounded-md border transition-colors bg-white text-slate-500 border-slate-300 hover:border-mod-600 hover:text-mod-600"
                          >
                            {isManual ? "← Chọn danh sách" : "+ Nhập tên khác"}
                          </button>
                        )}
                      </div>
                      {isManual ? (
                        <input
                          value={line.nhien_lieu_su_dung}
                          onChange={(e) => updateLine(line.id, { nhien_lieu_su_dung: e.target.value })}
                          disabled={isReadOnly}
                          placeholder="Nhập tên nhiên liệu..."
                          className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50"
                        />
                      ) : (
                        <select
                          value={line.nhien_lieu_su_dung}
                          onChange={(e) => {
                            const name = e.target.value
                            const fuel = fuelItems.find((f) => f.name === name)
                            updateLine(line.id, {
                              nhien_lieu_su_dung: name,
                              dvt_do: fuel?.unit || line.dvt_do,
                            })
                          }}
                          disabled={isReadOnly}
                          className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50 bg-white"
                        >
                          <option value="">— Chọn nhiên liệu —</option>
                          {fuelItems.map((f) => (
                            <option key={f.id} value={f.name}>{f.name}</option>
                          ))}
                          {line.nhien_lieu_su_dung && !selectedFuel && (
                            <option value={line.nhien_lieu_su_dung}>{line.nhien_lieu_su_dung}</option>
                          )}
                        </select>
                      )}
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Đơn vị</label>
                      <input
                        value={line.dvt_do}
                        onChange={(e) => updateLine(line.id, { dvt_do: e.target.value })}
                        disabled={isReadOnly || (!isManual && !!selectedFuel)}
                        placeholder={!isManual && selectedFuel ? selectedFuel.unit : ""}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5">Số lượng</label>
                      <input
                        type="number"
                        value={line.so_luong_do}
                        onChange={(e) => updateLine(line.id, { so_luong_do: e.target.value })}
                        disabled={isReadOnly}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50"
                      />
                    </div>
                  </div>
                )
              })()}

              {/* Km/giờ (Đội xe — Sửa chữa) + Chất lượng sau sửa chữa */}
              <div className="grid grid-cols-2 gap-3">
                {boPhan === "Đội xe" && hangMuc === "Sửa chữa" && (
                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1.5">Chỉ số đồng hồ Km/giờ</label>
                    <input
                      type="number"
                      value={line.km_dong_ho}
                      onChange={(e) => updateLine(line.id, { km_dong_ho: e.target.value })}
                      disabled={isReadOnly}
                      placeholder="VD: 125000"
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50"
                    />
                  </div>
                )}
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Chất lượng sau sửa chữa</label>
                  <div className="flex items-center gap-4 h-[38px]">
                    <label className="flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="radio"
                        name={`chat_luong_${line.id}`}
                        value="Đạt"
                        checked={line.chat_luong !== "Không đạt"}
                        onChange={() => updateLine(line.id, { chat_luong: "Đạt" })}
                        disabled={isReadOnly}
                        className="h-4 w-4 text-emerald-600"
                      />
                      <span className="text-sm font-semibold text-emerald-700">Đạt</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="radio"
                        name={`chat_luong_${line.id}`}
                        value="Không đạt"
                        checked={line.chat_luong === "Không đạt"}
                        onChange={() => updateLine(line.id, { chat_luong: "Không đạt" })}
                        disabled={isReadOnly}
                        className="h-4 w-4 text-red-500"
                      />
                      <span className="text-sm font-semibold text-red-600">Không đạt</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Materials */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-bold text-slate-600">Vật tư sử dụng</label>
                  {!isReadOnly && (
                    <button
                      type="button"
                      onClick={() => addMaterial(line.id)}
                      className="flex items-center gap-1 px-2 py-1 bg-brand-50 hover:bg-brand-100 text-brand-700 text-xs font-bold rounded-lg"
                    >
                      <Plus size={11} /> Thêm dòng vật tư
                    </button>
                  )}
                </div>
                {line.materials.map((mat) => {
                  const isKho = mat.nguon === "trong_kho"
                  // GĐ4: giá đã xác định (đề nghị / lần mua gần nhất / danh mục) ⇒ chỉ đọc; chưa có ⇒ nhập tay.
                  const resolvedPrice = EXT_PRICE_NGUON.includes(mat.nguon) && mat.inventory_item_id ? extPrices[mat.inventory_item_id] : undefined
                  const pricePinned = !!resolvedPrice && extPriceLive
                  const priceShown = resolvedPrice && (parseFloat(mat.don_gia) || 0) === resolvedPrice.value &&
                    (mat.loai_tien || "USD") === resolvedPrice.loaiTien ? resolvedPrice : null
                  const searchKey = mat.id
                  const search = matSearches[searchKey] || ""
                  const catFilter = matCategoryFilters[searchKey] || ""
                  const filteredItems = filteredItemsMap.get(mat.id) ?? []
                  return (
                    <div key={mat.id} className="mb-2 p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-[10px] font-bold text-slate-500">{isKho ? "Vật tư kho" : mat.nguon === "gia_cong" ? "Dịch vụ gia công ngoài" : "Vật tư mua ngoài"}</label>
                        {!isReadOnly && (
                          isKho ? (
                            <Link
                              href="/dashboard/inventory/receipts"
                              target="_blank"
                              title="Mở trang Nhập kho để tạo mã vật tư mới và nhập số lượng thực tế"
                              className="flex items-center gap-0.5 text-[10px] font-bold text-brand-700 hover:text-brand-800"
                            >
                              <ExternalLink size={10} /> Nhập kho vật tư mới
                            </Link>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setNewExtMatModal({ lineId: line.id, matId: mat.id })
                                setNewExtMatInitial({ ten_vat_tu: mat.ten_vat_tu || "", dvt: mat.dvt || "", loai_tien: mat.loai_tien || "USD", la_dich_vu: mat.nguon === "gia_cong" })
                              }}
                              className="flex items-center gap-0.5 text-[10px] font-bold text-brand-700 hover:text-brand-800"
                            >
                              <Plus size={10} /> {mat.nguon === "gia_cong" ? "Thêm mã dịch vụ gia công" : "Thêm mã vật tư ngoài"}
                            </button>
                          )
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5 items-end">
                        <div className="w-[112px]">
                          <label className="text-xs font-bold text-slate-500 block mb-1">Nguồn</label>
                          <select
                            value={mat.nguon}
                            onChange={(e) => {
                              const nguon = e.target.value as MaterialNguon
                              updateMaterial(line.id, mat.id, { nguon, inventory_item_id: "", ten_vat_tu: "", ...(nguon === "trong_kho" ? { nguon_chi: "NMCB" } : {}) })
                            }}
                            disabled={isReadOnly}
                            className="w-full px-1.5 py-1.5 border border-slate-300 rounded-lg text-xs outline-none focus:border-mod-600 disabled:bg-white"
                          >
                            <option value="ben_ngoai">Mua ngoài</option>
                            <option value="trong_kho">Trong kho</option>
                            <option value="gia_cong">Gia công ngoài</option>
                          </select>
                        </div>
                        {mat.nguon !== "trong_kho" && (
                          <div className="w-[104px]">
                            <label className="text-xs font-bold text-slate-500 block mb-1" title="Phòng ban chi trả. NMCB = Nhà máy (đề nghị ký số + kho tạm); phòng ban khác: phiếu riêng không ký, không qua kho.">
                              Nguồn chi
                            </label>
                            <select
                              value={mat.nguon_chi || "NMCB"}
                              onChange={(e) => updateMaterial(line.id, mat.id, { nguon_chi: e.target.value })}
                              disabled={isReadOnly}
                              className={`w-full px-1.5 py-1.5 border rounded-lg text-xs outline-none focus:border-mod-600 disabled:bg-white ${
                                (mat.nguon_chi || "NMCB") !== "NMCB" ? "border-violet-400 bg-violet-50 font-bold text-violet-700" : "border-slate-300"
                              }`}
                            >
                              {fundingOptions(mat.nguon_chi).map((d) => (
                                <option key={d.code} value={d.code}>{d.code === "NMCB" ? "NMCB (Nhà máy)" : d.code}</option>
                              ))}
                            </select>
                          </div>
                        )}
                        <div className="w-[180px]">
                          <label className="text-xs font-bold text-slate-500 block mb-1">Nhóm</label>
                          <select
                            value={catFilter}
                            onChange={(e) => setMatCategoryFilters((prev) => ({ ...prev, [searchKey]: e.target.value }))}
                            disabled={isReadOnly}
                            className="w-full px-1.5 py-1.5 border border-slate-300 rounded-lg text-xs outline-none focus:border-mod-600 disabled:bg-white bg-white"
                          >
                            <option value="">Tất cả nhóm</option>
                            {inventoryCategories.map((c) => (
                              <option key={c.id} value={c.id}>{c.name}</option>
                            ))}
                          </select>
                        </div>
                        <div className="flex-1 min-w-[180px] relative" ref={activeMaterialDropdown === mat.id ? matDropdownRef : null}>
                          <label className="text-xs font-bold text-slate-500 block mb-1">Tìm / Chọn vật tư</label>
                          <button
                            type="button"
                            disabled={isReadOnly}
                            onClick={() => setActiveMaterialDropdown(activeMaterialDropdown === mat.id ? null : mat.id)}
                            className="w-full flex items-center justify-between px-2 py-1.5 border border-slate-300 rounded-lg text-xs outline-none focus:border-mod-600 disabled:bg-white bg-white text-left"
                          >
                            <span className={mat.ten_vat_tu ? "text-slate-800 truncate" : "text-slate-400"}>
                              {mat.ten_vat_tu || "— Chọn vật tư —"}
                            </span>
                            <span className="flex items-center gap-1 shrink-0 ml-1">
                              {isKho && mat.inventory_item_id && (() => {
                                const selectedItem = inventoryItems.find((i) => i.id === mat.inventory_item_id)
                                return (
                                  <span className="text-slate-400">
                                    Tồn: {selectedItem?.currentStock ?? 0}
                                    {selectedItem?.primaryWarehouseCode ? ` (${selectedItem.primaryWarehouseCode})` : ""}
                                  </span>
                                )
                              })()}
                              <ChevronDown size={12} className="text-slate-400" />
                            </span>
                          </button>
                          {activeMaterialDropdown === mat.id && (
                            <div className="absolute z-50 bottom-full mb-1 left-0 w-full min-w-[280px] bg-white border border-slate-200 rounded-xl shadow-2xl">
                              <div className="p-2 border-b border-slate-100">
                                <input
                                  type="text"
                                  autoFocus
                                  value={search}
                                  onChange={(e) => setMatSearches((prev) => ({ ...prev, [searchKey]: e.target.value }))}
                                  placeholder="Tìm theo mã hoặc tên..."
                                  className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs outline-none focus:border-mod-600"
                                />
                              </div>
                              <div className="max-h-72 overflow-y-auto">
                                {filteredItems.length === 0 ? (
                                  <p className="text-xs text-slate-400 italic px-3 py-2">Không có vật tư</p>
                                ) : filteredItems.map((item) => (
                                  <button
                                    key={item.id}
                                    type="button"
                                    onClick={() => {
                                      const priceFields = mat.nguon === "trong_kho" || mat.nguon === "gia_cong"
                                        ? { don_gia: item.don_gia > 0 ? String(item.don_gia) : mat.don_gia, loai_tien: item.loai_tien }
                                        : {}
                                      updateMaterial(line.id, mat.id, { inventory_item_id: item.id, ten_vat_tu: item.name, dvt: item.unit || "", ...priceFields })
                                      setActiveMaterialDropdown(null)
                                    }}
                                    className={`w-full text-left px-3 py-2 text-xs hover:bg-mod-50 flex justify-between gap-2 border-b border-slate-50 last:border-0 ${mat.inventory_item_id === item.id ? "bg-mod-50 font-bold" : ""}`}
                                  >
                                    <span className="truncate">{item.code} — {item.name}</span>
                                    {isKho && (
                                      <span className="text-slate-400 shrink-0">
                                        Tồn: {item.currentStock}{item.primaryWarehouseCode ? ` (${item.primaryWarehouseCode})` : ""}
                                      </span>
                                    )}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                        <div className="w-[42px]">
                          <label className="text-xs font-bold text-slate-500 block mb-1">ĐVT</label>
                          <input
                            value={mat.dvt}
                            onChange={(e) => updateMaterial(line.id, mat.id, { dvt: e.target.value })}
                            disabled={isReadOnly}
                            className="w-full px-1.5 py-1.5 border border-slate-300 rounded-lg text-xs outline-none focus:border-mod-600 disabled:bg-white"
                          />
                        </div>
                        <div className="w-[50px]">
                          <label className="text-xs font-bold text-slate-500 block mb-1">Số lượng</label>
                          <input
                            type="number"
                            value={mat.so_luong}
                            onChange={(e) => updateMaterial(line.id, mat.id, { so_luong: e.target.value })}
                            disabled={isReadOnly}
                            className={`w-full px-1.5 py-1.5 border rounded-lg text-xs outline-none focus:border-mod-600 disabled:bg-white ${
                              mat.nguon === "trong_kho" && mat.inventory_item_id &&
                              parseFloat(mat.so_luong) > (inventoryItems.find(i => i.id === mat.inventory_item_id)?.currentStock ?? Infinity)
                                ? "border-red-400 bg-red-50"
                                : "border-slate-300"
                            }`}
                          />
                          {mat.nguon === "trong_kho" && mat.inventory_item_id && (() => {
                            const item = inventoryItems.find(i => i.id === mat.inventory_item_id)
                            if (!item) return null
                            const insufficient = item.currentStock === 0 || parseFloat(mat.so_luong) > item.currentStock
                            if (!insufficient) return null
                            const whCode = item.primaryWarehouseCode ? ` (${item.primaryWarehouseCode})` : ""
                            return (
                              <div className="flex items-center gap-1 mt-0.5">
                                <p className="text-red-500 text-[9px]">
                                  {item.currentStock === 0 ? `Hết tồn${whCode}` : `Vượt (${item.currentStock}${whCode})`}
                                </p>
                                <Link
                                  href="/dashboard/inventory/receipts"
                                  target="_blank"
                                  title="Nhập thêm vật tư này vào kho"
                                  className="text-red-500 hover:text-red-600"
                                >
                                  <ExternalLink size={10} />
                                </Link>
                              </div>
                            )
                          })()}
                        </div>
                        {canSeeCost && (<>
                        <div className="w-[72px]">
                          <label className="text-xs font-bold text-slate-500 block mb-1">Đơn giá</label>
                          <input
                            type="number"
                            value={mat.don_gia}
                            onChange={(e) => updateMaterial(line.id, mat.id, { don_gia: e.target.value })}
                            disabled={isReadOnly}
                            readOnly={pricePinned}
                            tabIndex={pricePinned ? -1 : undefined}
                            title={pricePinned ? "Giá lấy tự động — sửa giá trên phiếu đề nghị mua" : undefined}
                            className={`w-full px-1.5 py-1.5 border border-slate-300 rounded-lg text-xs outline-none focus:border-mod-600 disabled:bg-white ${pricePinned ? "bg-slate-50 text-slate-600 cursor-not-allowed" : ""}`}
                          />
                        </div>
                        <div className="w-[74px]">
                          <label className="text-xs font-bold text-slate-500 block mb-1">Tiền tệ</label>
                          <select
                            value={mat.loai_tien}
                            onChange={(e) => updateMaterial(line.id, mat.id, { loai_tien: e.target.value })}
                            disabled={isReadOnly || pricePinned}
                            className="w-full px-1.5 py-1.5 border border-slate-300 rounded-lg text-xs outline-none focus:border-mod-600 disabled:bg-white"
                          >
                            {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                          </select>
                        </div>
                        </>)}
                        {!isReadOnly && (
                          <button
                            type="button"
                            onClick={() => removeMaterial(line.id, mat.id)}
                            className="p-1.5 hover:bg-red-100 text-red-400 rounded-lg self-end"
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                      {priceShown && canSeeCost && (
                        <p className="mt-1 text-[10px] text-slate-500 text-right">
                          Đơn giá: {extPriceLabel(priceShown)}
                          {mat.inventory_item_id && extPriceNotes[mat.inventory_item_id] && (
                            <span className="ml-1 font-semibold text-amber-700">· {extPriceNotes[mat.inventory_item_id]}</span>
                          )}
                        </p>
                      )}
                    </div>
                  )
                })}
                {line.materials.length === 0 && (
                  <p className="text-xs text-slate-400 italic">Chưa có vật tư nào</p>
                )}
              </div>

              {/* Images */}
              <div>
                <div className="flex items-center gap-2 mb-2">
                  <label className="text-xs font-bold text-slate-600">
                    Ảnh hiện trường
                    <span className="font-normal text-slate-400 ml-1">({line.image_urls.filter(Boolean).length}/6)</span>
                  </label>
                  {!isReadOnly && line.image_urls.filter(Boolean).length < 6 && (
                    <button
                      disabled={uploadingSlot === line.id}
                      onClick={() => handleSlotClick(line.id)}
                      className="flex items-center gap-1 px-2 py-1 bg-mod-50 hover:bg-mod-50 text-mod-600 text-xs font-bold rounded-lg disabled:opacity-40"
                    >
                      {uploadingSlot === line.id
                        ? <Loader2 size={11} className="animate-spin" />
                        : <ImagePlus size={11} />}
                      Thêm ảnh
                    </button>
                  )}
                </div>
                {line.image_urls.filter(Boolean).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {line.image_urls.filter(Boolean).map((url, slotIdx) => (
                      <div key={url} className="relative w-14 h-14">
                        <img
                          src={url}
                          alt={`Ảnh ${slotIdx + 1}`}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover rounded-lg border border-slate-200 cursor-pointer hover:opacity-80"
                          onClick={() => setZoomImageUrl(url)}
                        />
                        {!isReadOnly && (
                          <button
                            onClick={() => updateLine(line.id, { image_urls: line.image_urls.filter((_, i) => i !== slotIdx) })}
                            className="absolute -top-1 -right-1 w-4 h-4 bg-red-500 text-white rounded-full flex items-center justify-center hover:bg-red-600 shadow"
                          >
                            <X size={8} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      ))}

      {lines.length === 0 && !loading && (
        <div className="bg-slate-50 rounded-xl border border-dashed border-slate-300 p-8 text-center text-slate-400">
          <Wrench size={36} className="mx-auto mb-3 opacity-30" />
          <p className="text-sm">Chọn thiết bị từ danh sách bên trên</p>
        </div>
      )}
    </div>
  )

  const pendingSoText = (reqs: { so: number; nguonChi?: string }[] | undefined) =>
    reqs && reqs.length ? ` (phiếu ${reqs.map((r) => formatSoPhieu(r.so, r.nguonChi)).join(", ")})` : ""

  const renderKtPanel = (st: KtRecordStatus) => {
    // Bước 2: mỗi vật tư mua ngoài có kho riêng (kho nhập gần nhất → kho chính → KT).
    // 20261243 — dòng do phòng ban khác chi trả không qua kho: hiện riêng, lập phiếu theo từng nguồn.
    const isDeptItem = (it: KtRecordStatus["items"][number]) => !!it.nguonChi && it.nguonChi !== "NMCB"
    const goods = st.items.filter((it) => it.kind !== "dich_vu" && !isDeptItem(it))
    const services = st.items.filter((it) => it.kind === "dich_vu" && !isDeptItem(it))
    const deptItems = st.items.filter(isDeptItem)
    const deptSources = Array.from(new Set(deptItems.map((it) => it.nguonChi)))
    const factoryNeedsRequest = [...goods, ...services].some((it) => it.shortage > it.pendingRequested)
    const goodsShort = goods.some((it) => it.shortage > 0)
    const servicesShort = services.some((it) => it.shortage > 0)
    const codes = Array.from(new Set(goods.map((it) => it.warehouseCode).filter((c): c is string => !!c)))
    const code = codes.length ? codes.join(", ") : st.ktWarehouse?.code || "KT"
    const noWarehouse = goods.some((it) => !it.warehouseId)
    const done = st.trangThai === "da_duyet" || st.trangThai === "huy"
    const short = st.totalShortage > 0
    // Mirror quyền server (purchase-draft/route.ts): người tạo, NV phụ trách (so theo tên profile),
    // người có quyền mua hàng, hoặc admin.
    const myNames = [user?.full_name, user?.username].filter((v): v is string => !!v)
    const isInCharge = [record?.nv_phu_trach, record?.phu_trach_bao_tri].some((n) => !!n && myNames.includes(n))
    const canDraftAny = !done && (isAdmin || isCreator || isInCharge || hasPermission(user, "purchase.create"))
    const canDraft = canDraftAny && st.needsRequest && factoryNeedsRequest
    // Có nháp gốc ⇒ nút cập nhật chính nháp đó (route chỉ tăng SL / thêm dòng). Chỉ có phiếu bị trả về ⇒
    // không có nút, người đề nghị tự sửa SL trên phiếu.
    const draftNo = st.draftRequest ? formatSoPhieu(st.draftRequest.so) : null
    const returnedOnly = !st.draftRequest && !!st.returnedRequest
    // Gắn phiếu đề nghị ĐÃ DUYỆT lập riêng (dự trữ kho / gia công chung) cho biên bản — người tạo, NV phụ
    // trách, admin (route kiểm lại quyền + RPC kiểm biên bản chưa gửi ký).
    const canAllocate = !done && (isAdmin || isCreator || isInCharge)
    const renderAllocLine = (it: KtRecordStatus["items"][number]) => {
      const allocs = it.allocations || []
      // Chưa gắn gì ⇒ chỉ hiện nút khi đã kiểm có phiếu dùng được (allocCandidateCount > 0).
      const showAllocBtn =
        canAllocate && (allocs.length > 0 || (it.shortage > 0 && (allocCandidateCount[`${it.itemId}|${it.nguonChi || "NMCB"}`] || 0) > 0))
      if (!allocs.length && !showAllocBtn) return null
      return (
        <div className="basis-full flex flex-wrap items-center gap-1.5 pl-2 text-[11px]">
          {allocs.map((a) => (
            <Link key={a.id} href={`/dashboard/purchase/${a.requestId}`} className="rounded-full border border-teal-200 bg-white px-2 py-0.5 font-semibold text-teal-700 hover:bg-teal-50">
              Theo đề nghị {formatSoPhieu(a.so, it.nguonChi)} · {a.qty}
            </Link>
          ))}
          {showAllocBtn && (
            <button
              type="button"
              onClick={() => setAllocModal({
                itemId: it.itemId, name: it.name, unit: it.unit, kind: it.kind, nguonChi: it.nguonChi || "NMCB",
                suggest: Math.max(0, it.shortage - it.pendingRequested) || it.shortage,
              })}
              className="inline-flex items-center gap-1 rounded-md border border-teal-300 bg-white px-2 py-0.5 font-bold text-teal-700 hover:bg-teal-50"
            >
              <Link2 size={11} /> {allocs.length ? "Phân bổ" : "Dùng đề nghị có sẵn"}
            </button>
          )}
        </div>
      )
    }
    return (
      <div className={`p-3 rounded-xl border ${short ? "bg-amber-50 border-amber-200" : "bg-emerald-50/60 border-emerald-200"}`}>
        <label className="text-[11px] font-bold text-slate-600 block mb-2 uppercase tracking-wider">
          {goods.length ? <>Vật tư mua ngoài — {codes.length === 1 ? `kho ${code}` : "theo kho mặc định của từng vật tư"}</> : null}
          {goods.length && services.length ? " · " : null}
          {services.length ? "Gia công ngoài" : null}
        </label>
        {noWarehouse && (
          <p className="text-xs font-semibold text-red-600 mb-2">
            Có vật tư chưa xác định được kho (chưa nhập kho, chưa có kho mặc định) — gán kho mặc định cho vật tư trong Cài đặt.
          </p>
        )}
        <div className="space-y-1">
          {st.items.map((it) => isDeptItem(it) ? (
            <div key={`${it.itemId}:${it.nguonChi}`} className="flex flex-wrap items-center justify-between gap-x-2 text-xs">
              <span className="font-semibold text-slate-700 truncate">
                {it.name}
                <span className="ml-1 rounded bg-violet-100 px-1 text-[10px] font-bold text-violet-700">{it.nguonChi} chi trả</span>
                {it.kind === "dich_vu" && <span className="ml-1 rounded bg-slate-100 px-1 text-[10px] font-bold text-slate-600">Gia công</span>}
              </span>
              <span className="text-slate-500">
                cần {it.need} · phiếu đã hoàn tất {it.available}{it.unit ? ` ${it.unit}` : ""}
                {it.pendingRequested > 0 && <> · phiếu nháp {it.pendingRequested}{pendingSoText(it.pendingRequests)}</>}
                {!done && it.shortage > 0 && <b className="text-red-600"> · còn {it.shortage}</b>}
              </span>
              {renderAllocLine(it)}
            </div>
          ) : it.kind === "dich_vu" ? (
            <div key={`${it.itemId}:NMCB`} className="flex flex-wrap items-center justify-between gap-x-2 text-xs">
              <span className="font-semibold text-slate-700 truncate">
                {it.name}
                <span className="ml-1 rounded bg-violet-100 px-1 text-[10px] font-bold text-violet-700">Gia công</span>
              </span>
              <span className="text-slate-500">
                cần {it.need} · đã hoàn thành {it.available}{it.unit ? ` ${it.unit}` : ""}
                {it.pendingRequested > 0 && <> · chờ xác nhận {it.pendingRequested}{pendingSoText(it.pendingRequests)}</>}
                {!done && it.shortage > 0 && <b className="text-red-600"> · chưa xong {it.shortage}</b>}
              </span>
              {renderAllocLine(it)}
            </div>
          ) : (
            <div key={`${it.itemId}:NMCB`} className="flex flex-wrap items-center justify-between gap-x-2 text-xs">
              <span className="font-semibold text-slate-700 truncate">
                {it.name}
                {it.warehouseCode && <span className="ml-1 font-mono text-[10px] text-slate-400">Kho {it.warehouseCode}</span>}
              </span>
              <span className="text-slate-500">
                cần {it.need} · khả dụng {it.available}{it.unit ? ` ${it.unit}` : ""}
                {it.pendingRequested > 0 && <> · chờ nhập kho {it.pendingRequested}{pendingSoText(it.pendingRequests)}</>}
                {!done && it.shortage > 0 && <b className="text-red-600"> · thiếu {it.shortage}</b>}
              </span>
              {renderAllocLine(it)}
            </div>
          ))}
        </div>
        {done ? (
          <p className="mt-2 text-[11px] text-slate-500">{goods.length ? <>Biên bản đã xuất kho — vật tư mua ngoài xuất từ kho {code}.</> : "Biên bản đã duyệt."}</p>
        ) : short ? (
          <p className="mt-2 text-[11px] text-amber-800">
            {/* Nói rõ phần thiếu đang chờ phiếu nào / còn phải lập thêm bao nhiêu (cùng câu chặn gửi ký). */}
            {describeKtShortage(st.items) || (goodsShort || servicesShort ? "Chưa đủ vật tư / gia công — chưa gửi ký duyệt được." : "")}
            {" "}Lưu biên bản vẫn bình thường.
          </p>
        ) : (
          <p className="mt-2 text-[11px] text-emerald-700">{goods.length ? <>Kho mặc định của vật tư ({code}) đủ hàng{services.length ? ", gia công đã hoàn thành" : ""} — có thể gửi ký duyệt; ký xong tự xuất kho từ kho của từng vật tư.</> : "Gia công đã hoàn thành — có thể gửi ký duyệt."}</p>
        )}
        {st.linkedRequests.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {st.linkedRequests.map((r) => (
              <Link key={r.id} href={`/dashboard/purchase/${r.id}`} className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[11px] font-bold text-teal-700 hover:bg-teal-50">
                {formatSoPhieu(r.so, r.nguonChi)} ({r.nam}) · {PURCHASE_STATUS_LABEL[r.trangThai as PurchaseStatus] || r.trangThai}
              </Link>
            ))}
          </div>
        )}
        {canDraft && returnedOnly && (
          <p className="mt-2 text-[11px] font-semibold text-rose-700">
            Phiếu đề nghị đang bị trả về — người đề nghị sửa số lượng trên phiếu rồi gửi ký lại.
          </p>
        )}
        {(() => {
          // 20261243 — MỘT nút: lập / cập nhật mọi phiếu cần (Nhà máy + từng phòng ban chi trả).
          const factorySrc = canDraft && !returnedOnly ? ["NMCB"] : []
          const deptSrc = canDraftAny
            ? deptSources.filter((ng) => deptItems.some((it) => it.nguonChi === ng && it.shortage > it.pendingRequested))
            : []
          const sources = [...factorySrc, ...deptSrc]
          const deptDraftsOnly = canDraftAny
            ? deptSources.filter((ng) => !deptSrc.includes(ng) && st.draftByNguon?.[ng]).map((ng) => ({ ng, d: st.draftByNguon![ng]! }))
            : []
          const parts = [
            ...(factorySrc.length ? [draftNo ? `cập nhật ${draftNo}` : "Nhà máy (NMCB)"] : []),
            ...deptSrc.map((ng) => (st.draftByNguon?.[ng] ? `cập nhật ${formatSoPhieu(st.draftByNguon[ng]!.so, ng)}` : `${ng} chi trả`)),
          ]
          const label = !sources.length
            ? ""
            : sources.length === 1
              ? factorySrc.length
                ? (draftNo ? `Cập nhật đề nghị nháp ${draftNo}` : "Lập đề nghị mua")
                : (st.draftByNguon?.[deptSrc[0]] ? `Cập nhật phiếu nháp ${formatSoPhieu(st.draftByNguon[deptSrc[0]]!.so, deptSrc[0])}` : `Lập đề nghị (${deptSrc[0]} chi trả)`)
              : `Lập đề nghị mua (${sources.length} phiếu)`
          return (
            <>
              {sources.length > 0 && (
                <div className="mt-2">
                  <button
                    onClick={() => void handleCreatePurchaseDrafts(sources)}
                    disabled={ktDrafting}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold rounded-lg disabled:opacity-60"
                  >
                    {ktDrafting ? <Loader2 size={12} className="animate-spin" /> : <ShoppingCart size={12} />}
                    {ktDrafting ? "Đang lập phiếu..." : label}
                  </button>
                  {sources.length > 1 && (
                    <p className="mt-1 text-[11px] text-slate-500">Hệ thống tách theo nguồn chi: {parts.join(" + ")}.</p>
                  )}
                </div>
              )}
              {deptDraftsOnly.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {deptDraftsOnly.map(({ ng, d }) => (
                    <Link key={ng} href={`/dashboard/purchase/${d.id}`} className="px-2 py-0.5 rounded-full bg-white border border-violet-200 text-[11px] font-bold text-violet-700 hover:bg-violet-50">
                      Phiếu nháp {formatSoPhieu(d.so, ng)} — bấm Hoàn tất
                    </Link>
                  ))}
                </div>
              )}
              {ktDraftResults && ktDraftResults.length > 0 && (
                <div className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-800">
                  Đã lập / cập nhật {ktDraftResults.length} phiếu:{" "}
                  {ktDraftResults.map((r, i) => (
                    <span key={r.id}>
                      {i > 0 && " · "}
                      <Link href={`/dashboard/purchase/${r.id}`} className="font-bold underline">
                        {r.nguonChi === "NMCB" ? "Phiếu Nhà máy" : `Phiếu ${r.nguonChi} chi trả`}
                      </Link>
                    </span>
                  ))}
                </div>
              )}
            </>
          )
        })()}
      </div>
    )
  }

  const renderSigningCard = () => (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
      <div className="flex items-center justify-between border-b border-slate-100 pb-3">
        <h3 className="text-base font-extrabold text-slate-800 flex items-center gap-2">
          <FileSignature size={18} className="text-mod-600" />
          Ký duyệt & Chứng từ
        </h3>
        {!effectiveIsNew && (
          <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 font-mono">
            {record?.ma_bb}
          </span>
        )}
      </div>

      {effectiveIsNew ? (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
          <p className="font-bold mb-1">Chưa lưu biên bản</p>
          <p className="text-slate-600">Vui lòng hoàn thành thông tin và lưu biên bản để gửi ký duyệt hoặc in ấn chứng từ.</p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {/* Vật tư mua ngoài qua kho tạm KT (GĐ2g) */}
          {ktStatus && ktStatus.items.length > 0 && renderKtPanel(ktStatus)}

          {/* Tiến độ ký điện tử */}
          {user && (
            <div className="p-3 bg-slate-50/80 rounded-xl border border-slate-200/80">
              <label className="text-[11px] font-bold text-slate-500 block mb-2 uppercase tracking-wider">
                Tiến độ ký duyệt điện tử
              </label>
              <SignStatusBadge
                status={signingStatus}
                currentUser={user}
                canCreate={canCreateSign}
                continueRule="participant"
                showProgress
                hideWhenCannotCreate
                blockedReason={ktBlockedReason}
                cancelMessage={signCancelMessage}
                onResign={canCreateSign ? () => void handleResend() : undefined}
                onOpenSignPrompt={() => setSignModalOpen(true)}
                onCancelled={reloadSigningStatus}
                showToast={showToast}
              />
            </div>
          )}

          {/* Mẫu in / Xem file đã ký */}
          <div className="space-y-2 pt-1">
            {signingStatus?.fileHienTai ? (
              <button
                type="button"
                onClick={() => void openSignedFile(false)}
                className="flex items-center justify-center gap-2 w-full py-2.5 px-3 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition-all shadow-2xs"
                title="Xem file PDF đã ký duyệt"
              >
                <Eye size={15} />
                Xem file PDF đã ký điện tử
              </button>
            ) : (
              <a
                href={printHref}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-2 w-full py-2.5 px-3 rounded-xl bg-mod-50 hover:bg-mod-50/70 text-mod-800 text-xs font-bold transition-all border border-mod-200"
              >
                <FileText size={15} />
                In bản chưa ký
              </a>
            )}
          </div>

          {/* Hành động nghiệp vụ */}
          <div className="pt-2 border-t border-slate-100 space-y-2">
            {!effectiveIsNew && record?.trang_thai === "tu_choi" && isCreator && (
              <button
                type="button"
                onClick={handleResubmit}
                disabled={saving || isUploadingAnyImage}
                className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-blue-50 text-blue-700 border border-blue-200 text-xs font-bold hover:bg-blue-100 transition-colors disabled:opacity-50"
              >
                <Send size={14} /> Gửi duyệt lại
              </button>
            )}

            {!effectiveIsNew && record?.trang_thai === "cho_duyet" && isCreator && (
              <button
                type="button"
                onClick={handleCancel}
                disabled={saving || isUploadingAnyImage}
                className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-red-50 text-red-700 border border-red-200 text-xs font-bold hover:bg-red-100 transition-colors disabled:opacity-50"
              >
                <X size={14} /> Hủy biên bản
              </button>
            )}

            {!effectiveIsNew && record?.trang_thai === "da_duyet" && isAdmin && (
              <button
                type="button"
                onClick={handleCancel}
                disabled={saving || isUploadingAnyImage}
                className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-red-50 text-red-700 border border-red-200 text-xs font-bold hover:bg-red-100 transition-colors disabled:opacity-50"
              >
                <X size={14} /> Hủy biên bản đã duyệt
              </button>
            )}

            {!effectiveIsNew && isStockStuck && isAdmin && (
              <>
                <button
                  type="button"
                  onClick={handleRetryIssue}
                  disabled={saving || isUploadingAnyImage}
                  className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-teal-50 text-teal-700 border border-teal-200 text-xs font-bold hover:bg-teal-100 transition-colors disabled:opacity-50"
                >
                  <RefreshCw size={14} /> Thử xuất kho lại
                </button>
                <button
                  type="button"
                  onClick={handleReverseApproval}
                  disabled={saving || isUploadingAnyImage}
                  className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 text-xs font-bold hover:bg-amber-100 transition-colors disabled:opacity-50"
                >
                  <RotateCcw size={14} /> Huỷ ký duyệt (về chờ ký)
                </button>
              </>
            )}

            {!effectiveIsNew && record?.trang_thai === "da_duyet" && isAdmin && (
              <button
                type="button"
                onClick={handleReverseApproval}
                disabled={saving || isUploadingAnyImage}
                className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 text-xs font-bold hover:bg-amber-100 transition-colors disabled:opacity-50"
                title="Hủy sau khi hoàn tất để đảo ngược xuất kho và đưa biên bản về chờ ký"
              >
                <RotateCcw size={14} /> Hủy sau khi hoàn tất (Đảo xuất kho)
              </button>
            )}

            {!effectiveIsNew && canDelete && (
              <button
                type="button"
                onClick={handleDeleteRecord}
                disabled={saving || isUploadingAnyImage}
                className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-slate-50 text-slate-500 border border-slate-200 text-xs font-bold hover:bg-red-50 hover:text-red-700 hover:border-red-200 transition-colors disabled:opacity-50"
              >
                <Trash2 size={14} /> Xóa biên bản
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )

  const renderCostSummaryCard = () => (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
      <div className="flex items-center justify-between border-b border-slate-100 pb-3">
        <h3 className="text-base font-extrabold text-slate-800 flex items-center gap-2">
          <Coins size={18} className="text-mod-600" />
          Tổng hợp chi phí & vật tư
        </h3>
      </div>

      <div className="space-y-3">
        {/* Chi phí vật tư theo loại tiền */}
        {canSeeCost && (
        <div className="p-3 bg-slate-50 rounded-xl border border-slate-100 space-y-1.5">
          <span className="text-[11px] font-bold text-slate-500 block uppercase tracking-wider">
            Chi phí vật tư ước tính
          </span>
          {Object.keys(costByCurrency).length > 0 ? (
            Object.entries(costByCurrency).map(([cur, amount]) => (
              <div key={cur} className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600">Loại tiền {cur}:</span>
                <span className="text-sm font-bold font-mono text-slate-900">
                  {currencySymbol(cur)} {amount.toLocaleString(undefined, { maximumFractionDigits: 2 })} {cur}
                </span>
              </div>
            ))
          ) : (
            <p className="text-xs text-slate-400 italic">0.00</p>
          )}
          {deptCostLines.map((d) => (
            <div key={`${d.nguon}:${d.cur}`} className="flex items-center justify-between text-violet-700">
              <span className="text-xs font-medium">Trong đó {d.nguon} chi trả:</span>
              <span className="text-xs font-bold font-mono">
                {currencySymbol(d.cur)} {d.amount.toLocaleString(undefined, { maximumFractionDigits: 2 })} {d.cur}
              </span>
            </div>
          ))}
        </div>
        )}

        {/* Công thợ và số lượng */}
        <div className="grid grid-cols-2 gap-2 text-xs">
          {canSeeCost && (
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
            <span className="text-slate-500 block text-[11px] font-medium">Tổng công thợ</span>
            <span className="text-base font-bold text-slate-900 font-mono mt-0.5 block">
              {totalCongTho.toLocaleString()}
            </span>
          </div>
          )}
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
            <span className="text-slate-500 block text-[11px] font-medium">Số {isDoiXe ? "xe" : "thiết bị"}</span>
            <span className="text-base font-bold text-slate-900 font-mono mt-0.5 block">
              {lines.length}
            </span>
          </div>
        </div>

        <div className="p-3 bg-slate-50 rounded-xl border border-slate-100 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-500 font-medium">Linh kiện thay thế:</span>
            <span className="font-bold text-slate-900 font-mono">
              {totalMaterialsCount} dòng ({totalMaterialsQty.toLocaleString()} SL)
            </span>
          </div>
        </div>
      </div>
    </div>
  )

  const renderBottomLeftCard = () => (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 h-full flex flex-col justify-between">
      <div>
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
          <h3 className="text-base font-extrabold text-slate-800 flex items-center gap-2">
            <FileText size={18} className="text-mod-600" />
            Ghi chú & Chi tiết bổ sung
          </h3>
          <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
            {inEditMode ? "Chỉnh sửa" : "Chế độ xem"}
          </span>
        </div>

        {inEditMode ? (
          <div>
            <label className="text-xs font-bold text-slate-600 block mb-1.5">Ghi chú biên bản</label>
            <textarea
              value={ghiChu}
              onChange={(e) => setGhiChu(e.target.value)}
              disabled={isReadOnly}
              rows={4}
              placeholder="Nhập ghi chú thêm cho biên bản bảo trì (nếu có)..."
              className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50 resize-none"
            />
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <p className="text-sm font-medium text-slate-500">Nội dung ghi chú</p>
              <p className="text-sm font-semibold text-slate-900 mt-1 whitespace-pre-wrap">
                {ghiChu?.trim() || "(Không có ghi chú thêm)"}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Tra cứu QR mini */}
      {!effectiveIsNew && recordQrUrl && (
        <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between gap-4">
          <div className="text-xs text-slate-500">
            <span className="font-bold text-slate-700 block">Liên kết tra cứu trực tuyến</span>
            <span className="font-mono text-[11px] text-slate-400 break-all">{recordQrUrl}</span>
          </div>
          <div className="shrink-0">
            <HeaderQr value={recordQrUrl} code={record?.ma_bb} title={`${hangMuc} · ${boPhan}`} />
          </div>
        </div>
      )}
    </div>
  )

  const renderPersonnelCard = () => (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-6 flex flex-col gap-4">
      <div>
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
          <h3 className="text-base font-extrabold text-slate-800 flex items-center gap-2">
            <Users size={18} className="text-blue-600" />
            Thông tin Phê duyệt & Nhân sự
          </h3>
          <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
            {inEditMode ? "Chỉnh sửa" : "Chế độ xem"}
          </span>
        </div>

        {inEditMode ? (
          <div className="space-y-4">
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-2">Người thực hiện</label>
              <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto pr-1">
                {nguoiThucHienStaff.map((s) => {
                  const sel = selectedStaff.includes(s.ten)
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        if (isReadOnly) return
                        setSelectedStaff((prev) => sel ? prev.filter((n) => n !== s.ten) : [...prev, s.ten])
                      }}
                      aria-pressed={sel}
                      className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                        sel
                          ? "bg-mod-600 border-mod-600 text-white shadow-sm"
                          : "bg-white border-slate-300 text-slate-700 hover:border-mod-400 hover:bg-mod-50"
                      }`}
                    >
                      {sel ? <Check size={13} className="shrink-0" /> : null}
                      {s.ten}{s.chuc_vu && ` (${s.chuc_vu})`}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Nhân viên phụ trách</label>
                <select
                  value={nvPhuTrach}
                  onChange={(e) => setNvPhuTrach(e.target.value)}
                  disabled={isReadOnly}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50 bg-white"
                >
                  <option value="">— Chọn —</option>
                  {eligibleStaff.map((s) => <option key={s.id} value={s.ten}>{s.ten}</option>)}
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">BGĐ phụ trách</label>
                <select
                  value={bgdPhuTrach}
                  onChange={(e) => setBgdPhuTrach(e.target.value)}
                  disabled={isReadOnly}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50 bg-white"
                >
                  <option value="">— Chọn —</option>
                  {bgdPhuTrachStaff
                    .filter((s) => s.ten === bgdPhuTrach || s.ten !== giamDoc)
                    .map((s) => <option key={s.id} value={s.ten}>{s.ten}</option>)}
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Giám đốc</label>
                <select
                  value={giamDoc}
                  onChange={(e) => setGiamDoc(e.target.value)}
                  disabled={isReadOnly}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600 disabled:bg-slate-50 bg-white"
                >
                  <option value="">— Chọn —</option>
                  {giamDocStaff
                    .filter((s) => s.ten === giamDoc || s.ten !== bgdPhuTrach)
                    .map((s) => <option key={s.id} value={s.ten}>{s.ten}</option>)}
                </select>
              </div>
              {sameApproverReason ? (
                <p className="text-xs font-semibold text-red-600">{sameApproverReason}</p>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <p className="text-sm font-medium text-slate-500">Người thực hiện ({selectedStaff.length})</p>
              {selectedStaff.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {selectedStaff.map((st) => (
                    <span
                      key={st}
                      className="px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200"
                    >
                      {st}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-400 italic mt-1">Chưa phân công người thực hiện</p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
              <div>
                <p className="text-sm font-medium text-slate-500">NV Phụ trách</p>
                <p className="text-sm font-bold text-slate-800 mt-1">{nvPhuTrach || "—"}</p>
              </div>
              <div>
                <p className="text-sm font-medium text-slate-500">BGĐ Phụ trách</p>
                <p className="text-sm font-bold text-slate-800 mt-1">{bgdPhuTrach || "—"}</p>
              </div>
              <div>
                <p className="text-sm font-medium text-slate-500">Giám đốc</p>
                <p className="text-sm font-bold text-slate-800 mt-1">{giamDoc || "—"}</p>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="mt-4 pt-3 border-t border-slate-100 text-right">
        <span className="text-[11px] text-slate-400 font-mono">
          Cập nhật: {fmtDateTimeVi(record?.updated_at || record?.created_at)}
        </span>
      </div>
    </div>
  )

  // ── U1b: CHẾ ĐỘ XEM (biên bản đã lưu, không sửa) — cùng ngôn ngữ trang chi tiết Văn bản/ISO ──
  const hasSignedFile = !!signingStatus?.fileHienTai
  // Chưa gửi ký ⇒ khung xem nhúng bản CHƯA ký dựng ngay trong trình duyệt (cùng nội dung "In bản chưa ký").
  const draftBundle = !hasSignedFile && signingStatusChecked ? signBundle : null
  const hasViewerFile = hasSignedFile || !!draftBundle
  const activeDocTab: "file" | "content" = hasViewerFile ? (docTab ?? "file") : "content"
  const loadDraftPdf = async () => {
    if (!factoryId || !draftBundle) throw new Error("Chưa đủ dữ liệu để dựng bản xem trước")
    const loaded = await loadRecordForSigning(effectiveId, factoryId)
    if (!loaded) throw new Error("Không tải được dữ liệu biên bản")
    const qrUrl = `${window.location.origin}/dashboard/maintenance/records/${effectiveId}`
    // Người không có quyền xem giá của biên bản này ⇒ bản xem trước in "—" ở ô giá (PDF đã ký giữ nguyên).
    return withMaintenancePdfCostVisible(canSeeCost, () =>
      buildMaintenanceDraftPdfBytes(draftBundle, loaded.record, qrUrl, loaded.staffMap),
    )
  }
  const myTurn = !!signingStatus && signingStatus.trangThai === "dang_luan_chuyen" &&
    computeMyTurn(signingStatus.signers, user?.id)

  // Nhãn vai trò theo thứ tự ký của maintenance-sign-modal (NV phụ trách → BGĐ phụ trách → Giám đốc).
  const signRoleLabel = (thuTu: number) =>
    thuTu < 20 ? "NV phụ trách" : thuTu < 40 ? "BGĐ phụ trách" : "Giám đốc nhà máy"

  const signTimeline: TimelineStepItem[] = (() => {
    if (signingStatus) {
      const sorted = [...signingStatus.signers].sort((a, b) => a.thuTu - b.thuTu)
      let currentSet = false
      return sorted.map((sg, i) => {
        const done = sg.trangThai === "da_ky" || signingStatus.trangThai === "hoan_tat"
        let state: TimelineStepItem["state"] = done ? "done" : "waiting"
        if (!done && !currentSet) {
          currentSet = true
          state = "current"
        }
        return {
          key: `${sg.userId}-${i}`,
          stepNo: i + 1,
          role: signRoleLabel(sg.thuTu),
          title: sg.hoTen || "—",
          state,
          isMine: state === "current" && sg.userId === user?.id,
        }
      })
    }
    // Chưa gửi ký: hiện người ký dự kiến theo biên bản.
    const approved = record?.trang_thai === "da_duyet"
    return [
      { role: "NV phụ trách", name: nvPhuTrach },
      { role: "BGĐ phụ trách", name: bgdPhuTrach },
      { role: "Giám đốc nhà máy", name: giamDoc },
    ].map((p, i) => ({
      key: p.role,
      stepNo: i + 1,
      role: p.role,
      title: p.name || "Chưa chọn",
      state: approved ? ("done" as const) : ("waiting" as const),
    }))
  })()
  const signDone = signTimeline.filter((t) => t.state === "done").length

  const goToSignScreen = () => {
    if (signingStatus) router.push(`/dashboard/ky/${signingStatus.yeuCauId}`)
  }
  let primaryAction: SignAction | null = null
  if (isSigningReturned && canCreateSign) {
    primaryAction = {
      key: "resend",
      label: resending ? "Đang chuẩn bị..." : "Gửi ký lại",
      icon: <RotateCcw size={16} />,
      onClick: () => void handleResend(),
      disabled: !!ktBlockedReason || saving || resending,
      title: ktBlockedReason || "Huỷ yêu cầu ký bị trả về, dựng PDF từ nội dung hiện tại và ký lại từ bước 1",
    }
  } else if (signingStatus?.trangThai === "dang_luan_chuyen") {
    if (myTurn) {
      primaryAction = { key: "sign", label: "Ký ngay", icon: <PenTool size={16} />, onClick: goToSignScreen }
    }
  } else if (signingReady && !signingStatus && signBundle && canCreateSign) {
    primaryAction = {
      key: "send",
      label: "Gửi ký duyệt",
      icon: <PenTool size={16} />,
      onClick: () => setSignModalOpen(true),
      disabled: !!ktBlockedReason || saving,
      title: ktBlockedReason || undefined,
    }
  }
  const busy = saving || isUploadingAnyImage || resending
  const secondaryActions: SignAction[] = []
  if (isSigningReturned && myTurn) {
    secondaryActions.push({ key: "sign-old", label: "Ký tiếp (không sửa)", icon: <PenTool size={14} />, onClick: goToSignScreen, disabled: busy })
  }
  if (signBundle && !effectiveIsNew && signingStatusError && !signingStatusChecked) {
    secondaryActions.push({ key: "retry-status", label: "Tải lại trạng thái ký", icon: <RefreshCw size={14} />, onClick: reloadSigningStatus, disabled: busy })
  }
  // Đã có file ký ⇒ KHÔNG còn "In bản chưa ký" (người dùng chốt 2026-10-14: gây nhầm với bản đã ký).
  if (record?.trang_thai === "tu_choi" && isCreator) {
    secondaryActions.push({ key: "resubmit", label: "Gửi duyệt lại", icon: <Send size={14} />, onClick: () => void handleResubmit(), disabled: busy })
  }
  const dangerActions: SignAction[] = []
  if (record?.trang_thai === "cho_duyet" && isCreator) {
    dangerActions.push({ key: "cancel", label: "Hủy biên bản", icon: <Ban size={14} />, onClick: () => void handleCancel(), disabled: busy })
  }
  if (isStockStuck && isAdmin) {
    secondaryActions.push({ key: "retry-issue", label: "Thử xuất kho lại", icon: <RefreshCw size={14} />, onClick: () => void handleRetryIssue(), disabled: busy })
    dangerActions.push({
      key: "reverse-stuck",
      label: "Huỷ ký duyệt (về chờ ký)",
      icon: <RotateCcw size={14} />,
      onClick: () => void handleReverseApproval(),
      disabled: busy,
      title: "Huỷ yêu cầu ký đã hoàn tất + phiếu xuất dở dang (nếu có), đưa biên bản về chờ ký để sửa rồi gửi ký lại",
    })
  }
  if (record?.trang_thai === "da_duyet" && isAdmin) {
    dangerActions.push({ key: "cancel-approved", label: "Hủy biên bản đã duyệt", icon: <Ban size={14} />, onClick: () => void handleCancel(), disabled: busy })
    dangerActions.push({
      key: "reverse",
      label: "Đảo xuất kho",
      icon: <RotateCcw size={14} />,
      onClick: () => void handleReverseApproval(),
      disabled: busy,
      title: "Hủy sau khi hoàn tất để đảo ngược xuất kho và đưa biên bản về chờ ký",
    })
  }
  if (isSigningInProgress && isAdmin && signingStatus?.yeuCauId) {
    dangerActions.push({
      key: "cancel-sign",
      label: "Huỷ yêu cầu ký để sửa",
      icon: <RotateCcw size={14} />,
      onClick: () => setDangerDialog("cancel-sign"),
      disabled: busy,
      title: "Huỷ yêu cầu ký đang luân chuyển (kể cả đã có người ký) để sửa biên bản rồi gửi ký lại từ đầu",
    })
  }
  if (signingReturn.action) dangerActions.unshift(signingReturn.action)
  if (canDelete) {
    dangerActions.push({ key: "delete", label: "Xóa biên bản", icon: <Trash2 size={14} />, onClick: () => void handleDeleteRecord(), disabled: busy })
  }

  // Khối "phiếu đề nghị liên quan" trong hộp Huỷ / Xoá biên bản.
  const linkedPurchasesBox = (() => {
    if (linkedPurchases === null) {
      return <p className="text-[12.5px] text-slate-500">Đang kiểm tra phiếu đề nghị mua liên quan...</p>
    }
    if (linkedPurchasesError) {
      return <p className="text-[12.5px] text-red-600">{linkedPurchasesError}</p>
    }
    if (!linkedPurchases.length) return null
    const cancellable = linkedPurchases.filter((p) => p.cancellable)
    const allowed = cancellable.filter((p) => p.canCancel)
    const warn = linkedPurchases.filter((p) => !p.cancellable)
    const link = (p: RecordLinkedPurchase) => (
      <a href={`/dashboard/purchase/${p.id}`} target="_blank" rel="noreferrer" className="font-semibold text-brand-700 underline">
        {p.soPhieu}
      </a>
    )
    return (
      <div className="space-y-2">
        {cancellable.length > 0 && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[12.5px] text-slate-700">
            <label className={`flex items-start gap-2 ${allowed.length ? "cursor-pointer" : "opacity-60"}`}>
              <input
                type="checkbox"
                className="mt-0.5"
                checked={cancelLinkedPurchases && allowed.length > 0}
                disabled={!allowed.length || saving}
                onChange={(e) => setCancelLinkedPurchases(e.target.checked)}
              />
              <span className="font-semibold">Huỷ luôn các phiếu đề nghị lập từ biên bản này</span>
            </label>
            <ul className="mt-1.5 space-y-0.5 pl-6">
              {cancellable.map((p) => (
                <li key={p.id}>
                  {link(p)} · {p.trangThaiLabel}
                  {!p.canCancel && <span className="text-amber-700"> — không huỷ kèm được: {p.blockReason || "không có quyền"}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {warn.length > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[12.5px] text-amber-800">
            <p className="font-semibold">Phiếu đề nghị liên quan KHÔNG tự huỷ (hàng có thể đã mua / phục vụ biên bản khác):</p>
            <ul className="mt-1 space-y-0.5 pl-4">
              {warn.map((p) => (
                <li key={p.id}>
                  {link(p)} · {p.trangThaiLabel}
                  {p.fromRecord ? "" : " · có dòng gắn biên bản này"}
                </li>
              ))}
            </ul>
            <p className="mt-1">Xem lại các phiếu này sau khi huỷ biên bản (Đóng phiếu / bỏ dòng nếu cần).</p>
          </div>
        )}
      </div>
    )
  })()

  const headerChip = "rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11.5px] font-medium text-slate-600"
  const signCancelMessage = "Hủy yêu cầu ký biên bản này? Sau khi hủy, có thể bấm “Gửi ký duyệt” để tạo yêu cầu mới từ đầu."

  const renderViewMode = () => (
    <DetailSplitLayout
        mobilePrimary={primaryAction}
        mobileDanger={pickReturnAction(dangerActions)}
      mobileTab={mobileTab}
      onMobileTabChange={setMobileTab}
      header={
        <DetailPageHeader
          backHref="/dashboard/maintenance/records"
          backLabel="Quay lại danh sách biên bản"
          eyebrow="Biên bản bảo trì"
          title={`${hangMuc} · ${boPhan}`}
          code={record?.ma_bb}
          tags={
            <>
              <span className={headerChip}>
                {fmtDateVi(ngay)}
                {tuGio ? ` · ${tuGio}` : ""}
                {denGio ? ` → ${denGio.includes("T") ? denGio.slice(11, 16) : denGio.slice(0, 5)}` : ""}
              </span>
              <span className={headerChip}>{lines.length} {isDoiXe ? "xe" : "thiết bị"}</span>
              {record?.nguoi_tao && <span className={headerChip}>Người tạo: {record.nguoi_tao}</span>}
            </>
          }
          actions={
            <>
              {hasSignedFile ? (
                <>
                  <HeaderButton icon={<Eye size={15} />} label="Xem file ký" onClick={() => void openSignedFile(false)} />
                  <HeaderButton icon={<Download size={15} />} label="Tải file ký" onClick={() => void openSignedFile(true)} />
                </>
              ) : (
                <HeaderButton icon={<Printer size={15} />} label="In bản chưa ký" href={printHref} target="_blank" />
              )}
              {isEditable && (
                <HeaderButton icon={<Pencil size={15} />} label="Chỉnh sửa" onClick={() => setIsEditMode(true)} />
              )}
              {recordQrUrl && <HeaderQr value={recordQrUrl} code={record?.ma_bb} title={`${hangMuc} · ${boPhan}`} />}
            </>
          }
        />
      }
      document={
        <>
          {hasViewerFile && (
            <SegmentedTabs
              ariaLabel="Chọn nội dung cột tài liệu"
              value={activeDocTab}
              onChange={setDocTab}
              items={[
                { key: "file", label: hasSignedFile ? "File đã ký" : "Bản xem trước (chưa ký)", icon: hasSignedFile ? FileSignature : FileText },
                { key: "content", label: "Nội dung biên bản", icon: Wrench },
              ]}
            />
          )}
          {activeDocTab === "file" && signingStatus?.fileHienTai ? (
            <DocViewer
              key={signingStatus.fileHienTai}
              active={(isDesktop || mobileTab === "doc") && !signModalOpen}
              endpoint={signedFileEndpoint}
              kind="pdf"
              fileExt="pdf"
              label={`${signingStatus.trangThai === "hoan_tat" ? "Bản đã ký duyệt" : "Bản đang ký"} · PDF`}
            />
          ) : activeDocTab === "file" && draftBundle ? (
            <DocViewer
              key={`draft-${effectiveId}`}
              active={(isDesktop || mobileTab === "doc") && !signModalOpen}
              loadBytes={loadDraftPdf}
              sourceKey={`draft-${effectiveId}-${record?.updated_at || ""}-${canSeeCost ? "gia" : "an-gia"}`}
              kind="pdf"
              fileExt="pdf"
              label="Bản chưa ký · PDF"
            />
          ) : (
            <>
              {renderReadOnlyGeneralInfo()}
              {renderReadOnlyLines()}
              {ghiChu.trim() && (
                <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
                  <h2 className="text-base font-extrabold text-slate-800 flex items-center gap-2 border-b border-slate-100 pb-3 mb-3">
                    <FileText size={18} className="text-mod-600" />
                    Ghi chú
                  </h2>
                  <p className="text-sm text-slate-800 whitespace-pre-wrap">{ghiChu}</p>
                </div>
              )}
            </>
          )}
        </>
      }
      inspector={
        <>
          <StatusSummaryBar
            domain="maintenance"
            status={record?.trang_thai || "cho_duyet"}
            meta={
              signBundle && user ? (
                <span className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span>Ký duyệt:</span>
                  <SignStatusBadge
                    status={signingStatus}
                    currentUser={user}
                    canCreate={canCreateSign}
                    continueRule="participant"
                    showProgress
                    chipOnly
                    blockedReason={ktBlockedReason}
                    cancelMessage={signCancelMessage}
                    onOpenSignPrompt={() => setSignModalOpen(true)}
                    onCancelled={reloadSigningStatus}
                    showToast={showToast}
                  />
                </span>
              ) : undefined
            }
          />
          {isSigningReturned && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              <p className="font-bold">Biên bản bị trả về — {signingStatus?.traVeLyDo}</p>
              <p className="mt-1">
                {canCreateSign
                  ? "Sửa nội dung (nếu cần), lưu, rồi bấm “Gửi ký lại” — PDF dựng lại từ nội dung mới và ký lại từ bước 1."
                  : "Người tạo / nhân viên phụ trách biên bản sửa rồi gửi ký lại."}
              </p>
            </div>
          )}
          {signBundle && !effectiveIsNew && signingStatusError && !signingStatusChecked && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              <p className="font-bold">Không tải được trạng thái ký</p>
              <p className="mt-1">Nút Chỉnh sửa / Gửi ký tạm ẩn. Bấm “Tải lại trạng thái ký”.</p>
            </div>
          )}
          {isSigningInProgress && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              <p className="font-bold">Đang ký duyệt — biên bản bị khoá sửa</p>
              <p className="mt-1">
                {isAdmin
                  ? "Muốn sửa nội dung: bấm “Huỷ yêu cầu ký để sửa”, sửa xong “Gửi ký duyệt” lại từ đầu."
                  : "Cần sửa: người gửi ký huỷ yêu cầu ký (khi chưa ai ký), hoặc báo admin huỷ yêu cầu ký."}
              </p>
            </div>
          )}
          {isStockStuck && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              <p className="font-bold">Đã ký đủ nhưng chưa xuất kho được</p>
              <p className="mt-1">
                {isAdmin
                  ? "Nhập đủ hàng rồi bấm “Thử xuất kho lại”, hoặc “Huỷ ký duyệt” để sửa biên bản và gửi ký lại."
                  : "Báo admin xử lý: nhập đủ hàng rồi thử xuất kho lại, hoặc huỷ ký duyệt để sửa biên bản."}
              </p>
            </div>
          )}
          <SignActionBox mobileDocked
            primary={primaryAction}
            secondary={secondaryActions}
            danger={dangerActions}
            hint={primaryAction?.key === "send" && ktBlockedReason ? ktBlockedReason : undefined}
          />
          {ktStatus && ktStatus.items.length > 0 && renderKtPanel(ktStatus)}
          <InspectorCard
            title="Tiến trình ký"
            icon={GitBranch}
            actions={<span className="text-[11.5px] font-semibold text-slate-400">{signDone}/{signTimeline.length} bước</span>}
          >
            <div className="space-y-3">
              <TimelineSteps steps={signTimeline} compact />
              <TimelineProgress done={signDone} total={signTimeline.length} />
              {!signingStatus && (
                <p className="text-[11.5px] text-slate-400">Chưa gửi ký duyệt — danh sách người ký dự kiến theo biên bản.</p>
              )}
            </div>
          </InspectorCard>
          <InspectorCard title={canSeeCost ? "Chi phí" : "Vật tư"} icon={Coins}>
            <MetaList>
              {!canSeeCost ? null : Object.keys(costByCurrency).length > 0 ? (
                Object.entries(costByCurrency).map(([cur, amount]) => (
                  <MetaRow
                    key={cur}
                    label={`Chi phí dự kiến (${cur})`}
                    value={`${currencySymbol(cur)} ${amount.toLocaleString(undefined, { maximumFractionDigits: 2 })}`}
                    mono
                  />
                ))
              ) : (
                <MetaRow label="Chi phí dự kiến" value="0" mono />
              )}
              {canSeeCost &&
                deptCostLines.map((d) => (
                  <MetaRow
                    key={`${d.nguon}:${d.cur}`}
                    label={`Trong đó ${d.nguon} chi trả (${d.cur})`}
                    value={`${currencySymbol(d.cur)} ${d.amount.toLocaleString(undefined, { maximumFractionDigits: 2 })}`}
                    mono
                  />
                ))}
              {canSeeCost && <MetaRow label="Công thợ" value={totalCongTho.toLocaleString()} mono />}
              <MetaRow label="Vật tư" value={`${totalMaterialsCount} dòng (${totalMaterialsQty.toLocaleString()} SL)`} />
            </MetaList>
          </InspectorCard>
          <InspectorCard title="Nhân sự" icon={Users}>
            <MetaList>
              <MetaRow label="Người thực hiện" value={selectedStaff.length > 0 ? selectedStaff.join(", ") : null} />
              <MetaRow label="NV phụ trách" value={nvPhuTrach || null} />
              <MetaRow label="BGĐ phụ trách" value={bgdPhuTrach || null} />
              <MetaRow label="Giám đốc" value={giamDoc || null} />
              <MetaRow label="Cập nhật" value={fmtDateTimeVi(record?.updated_at || record?.created_at)} />
            </MetaList>
          </InspectorCard>
        </>
      }
    />
  )

  return (
    <MaintenanceShell>
      {/* Toast Alert Notifications */}
      {saveSuccess && (
        <div className="mb-5 p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center justify-between shadow-2xs">
          <div className="flex items-center gap-2 text-sm font-bold">
            <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
            <span>{saveSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setSaveSuccess(null)}
            className="p-1 hover:bg-emerald-100 rounded-lg text-emerald-600 transition-colors"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {saveError && (
        <div className="mb-5 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 flex items-center justify-between shadow-2xs">
          <div className="flex items-center gap-2 text-sm font-bold">
            <AlertCircle size={18} className="text-rose-600 shrink-0" />
            <span className="whitespace-pre-wrap">{saveError}</span>
          </div>
          <button
            type="button"
            onClick={() => setSaveError(null)}
            className="p-1 hover:bg-rose-100 rounded-lg text-rose-600 transition-colors"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {record?.trang_thai === "huy" && record.ly_do_huy ? (
        <div className="mb-5 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
          <span className="font-bold">Biên bản đã hủy</span>
          {record.huy_luc ? <span className="text-slate-500"> · {new Date(record.huy_luc).toLocaleString("vi-VN")}</span> : null}
          <span className="block mt-1 whitespace-pre-wrap">Lý do: {record.ly_do_huy}</span>
        </div>
      ) : null}

      {!inEditMode && record ? renderViewMode() : (
        <>
      {/* Top Header / Sticky Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 mb-5 flex flex-wrap items-center justify-between gap-4">
        {/* Left: Back button, Title, Status badge */}
        <div className="flex items-center gap-3">
          <Link
            href="/dashboard/maintenance/records"
            className="p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors"
            title="Quay lại danh sách biên bản"
          >
            <ArrowLeft size={18} />
          </Link>
          <div className="w-10 h-10 rounded-xl bg-mod-50 text-mod-600 flex items-center justify-center font-bold shrink-0">
            <Wrench size={20} />
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-lg font-extrabold text-slate-900">
                {effectiveIsNew ? "Tạo biên bản mới" : (record?.ma_bb || "Biên bản bảo trì")}
              </h1>
              {statusBadge}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {boPhan} · {hangMuc} · {fmtDateVi(ngay)}
            </p>
          </div>
        </div>

        {/* Right: Mode toggle & Action buttons */}
        <div className="flex items-center gap-2.5">
          {/* Cảnh báo đang upload ảnh */}
          {isUploadingAnyImage && (
            <span className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-50 border border-amber-200 rounded-xl text-xs font-bold text-amber-700 animate-pulse">
              <Loader2 size={13} className="animate-spin" />
              Đang tải ảnh...
            </span>
          )}

          {/* Toggle Chế độ xem / Chỉnh sửa (chỉ khi biên bản đã lưu và có quyền sửa) */}
          {!effectiveIsNew && isEditable && (
            <button
              type="button"
              onClick={() => setIsEditMode((prev) => !prev)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all border ${
                isEditMode
                  ? "bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200"
                  : "bg-mod-50 text-mod-800 border-mod-200 hover:bg-mod-50"
              }`}
            >
              {isEditMode ? (
                <>
                  <X size={14} /> Hủy sửa
                </>
              ) : (
                <>
                  <Pencil size={14} /> Chỉnh sửa
                </>
              )}
            </button>
          )}

          {/* Nút Lưu biên bản (chỉ hiện khi đang tạo mới hoặc đang ở chế độ chỉnh sửa) */}
          {!isReadOnly && inEditMode && (
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || isUploadingAnyImage || !isDirty}
              title={saving ? "Đang lưu..." : !isDirty ? "Chưa có thay đổi nào để lưu" : undefined}
              className="flex items-center gap-1.5 px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all disabled:opacity-50"
            >
              <Save size={14} />
              {saving ? "Đang lưu..." : "Lưu biên bản"}
            </button>
          )}
        </div>
      </div>

      {/* Main 2-Column Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column (8 cols ~ 67%) */}
        <div className="lg:col-span-8 space-y-5">
          {inEditMode ? renderEditGeneralInfo() : renderReadOnlyGeneralInfo()}
          {inEditMode ? renderEditLines() : renderReadOnlyLines()}
          {renderBottomLeftCard()}
        </div>

        {/* Right Column (4 cols ~ 33%) — Nhân sự đặt ngay đầu cột phải để không còn khoảng trống
            dưới cột phải khi cột trái dài (trước đây Nhân sự nằm ở hàng riêng cuối trang). */}
        <div className="lg:col-span-4 space-y-5">
          {renderPersonnelCard()}
          {renderSigningCard()}
          {renderCostSummaryCard()}
        </div>
      </div>

        </>
      )}

      {/* Hidden file inputs for image slot upload */}
      <input
        ref={slotInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        className="hidden"
        onChange={handleSlotFileChange}
      />
      <input
        ref={commonSlotInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        className="hidden"
        onChange={handleCommonSlotFileChange}
      />

      {/* Lightbox phóng to ảnh */}
      {zoomImageUrl && (
        <div
          className="fixed inset-0 z-[100] bg-black/80 flex items-center justify-center p-4"
          onClick={() => setZoomImageUrl(null)}
        >
          <img
            src={zoomImageUrl}
            alt="Phóng to"
            className="max-w-[90vw] max-h-[90vh] object-contain rounded-2xl shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
          <button
            type="button"
            onClick={() => setZoomImageUrl(null)}
            className="absolute top-4 right-4 w-10 h-10 bg-white/20 hover:bg-white/30 text-white rounded-full flex items-center justify-center"
          >
            <X size={20} />
          </button>
        </div>
      )}

      {/* Modal tạo vật tư mua ngoài (dùng chung với Cài đặt → Bảo trì) */}
      {newExtMatModal && factoryId && (
        <ExtMaterialModal
          factoryId={factoryId}
          categories={inventoryCategories}
          initial={newExtMatInitial}
          onClose={() => setNewExtMatModal(null)}
          onCreated={handleExtMatCreated}
          onUseExisting={handleUseExistingExtMat}
        />
      )}

      {/* Modal Ký duyệt điện tử */}
      {signModalOpen && factoryId && !effectiveIsNew && signBundle && (
        <MaintenanceSignModal
          open={signModalOpen}
          onClose={() => setSignModalOpen(false)}
          factoryId={factoryId}
          recordId={effectiveId}
          maBb={record?.ma_bb ?? null}
          bundle={signBundle}
        />
      )}

      {dangerDialog === "cancel" && (
        <ReasonConfirmDialog
          title={record?.trang_thai === "da_duyet" ? "Hủy biên bản đã phê duyệt" : "Hủy biên bản"}
          subtitle={record?.ma_bb || undefined}
          points={
            record?.trang_thai === "da_duyet"
              ? [
                  "Biên bản chuyển trạng thái Đã hủy và dừng hẳn — không gửi ký lại được.",
                  issueDocIds.length > 0
                    ? `${issueDocIds.length} phiếu xuất kho của biên bản sẽ bị hủy, vật tư hoàn trả về kho.`
                    : "Biên bản không có phiếu xuất kho nào.",
                  "Muốn sửa rồi ký lại thì dùng \"Hủy sau khi hoàn tất\" thay vì Hủy biên bản.",
                ]
              : ["Biên bản chuyển trạng thái Đã hủy và dừng hẳn.", "Thao tác không thể hoàn tác."]
          }
          extra={linkedPurchasesBox}
          reasonLabel="Lý do hủy"
          reasonPlaceholder="VD: lập trùng, sai thiết bị, sự cố không xảy ra..."
          confirmLabel="Hủy biên bản"
          busyLabel={linkedPurchases === null ? "Đang kiểm tra..." : "Đang hủy..."}
          busy={saving || linkedPurchases === null}
          onConfirm={(reason) => void doCancel(reason)}
          onCancel={() => setDangerDialog(null)}
        />
      )}
      {dangerDialog === "reverse" && (
        <ReasonConfirmDialog
          title="Hủy sau khi hoàn tất ký duyệt"
          subtitle={record?.ma_bb || undefined}
          points={[
            "Biên bản quay về Chờ ký — sửa xong có thể \"Gửi ký duyệt\" lại từ đầu.",
            "Phiếu xuất kho đã tạo sẽ bị hủy, vật tư hoàn trả về kho.",
            "Chữ ký cũ vẫn lưu trong nhật ký ký số, không bị xóa.",
          ]}
          reasonLabel="Lý do hủy sau hoàn tất"
          reasonPlaceholder="VD: ghi sai số lượng vật tư, cần ký lại..."
          confirmLabel="Hủy sau hoàn tất"
          busyLabel="Đang hủy..."
          busy={saving}
          onConfirm={(reason) => void doReverseApproval(reason)}
          onCancel={() => setDangerDialog(null)}
        />
      )}
      {dangerDialog === "delete" && (
        <ReasonConfirmDialog
          title="Xóa hẳn biên bản"
          subtitle={record?.ma_bb || undefined}
          points={[
            "Biên bản bị xóa khỏi hệ thống, không thể hoàn tác.",
            ...(record?.trang_thai === "da_duyet" && issueDocIds.length > 0
              ? [`${issueDocIds.length} phiếu xuất kho của biên bản sẽ bị hủy, vật tư hoàn trả về kho.`]
              : []),
          ]}
          extra={linkedPurchasesBox}
          reasonLabel="Lý do xóa"
          reasonPlaceholder="VD: tạo nhầm..."
          confirmLabel="Xóa biên bản"
          busyLabel={linkedPurchases === null ? "Đang kiểm tra..." : "Đang xóa..."}
          busy={saving || linkedPurchases === null}
          onConfirm={(reason) => void doDeleteRecord(reason)}
          onCancel={() => setDangerDialog(null)}
        />
      )}
      {signingReturn.dialog}
      {dangerDialog === "cancel-sign" && (
        <ReasonConfirmDialog
          title="Huỷ yêu cầu ký để sửa biên bản"
          subtitle={record?.ma_bb || undefined}
          points={[
            "Yêu cầu ký đang luân chuyển bị huỷ — kể cả các chữ ký đã có (vẫn lưu trong nhật ký ký số).",
            "Biên bản giữ trạng thái Chờ duyệt, mở khoá để sửa; sửa xong bấm “Gửi ký duyệt” để ký lại từ đầu.",
            "Chưa xuất kho gì nên không ảnh hưởng tồn kho.",
          ]}
          reasonLabel="Lý do huỷ yêu cầu ký"
          reasonPlaceholder="VD: sai số lượng vật tư, cần sửa trước khi ký tiếp..."
          confirmLabel="Huỷ yêu cầu ký"
          busyLabel="Đang huỷ..."
          busy={saving}
          onConfirm={(reason) => void doCancelSigning(reason)}
          onCancel={() => setDangerDialog(null)}
        />
      )}

      {allocModal && effectiveId && !effectiveIsNew && (
        <RecordAllocateModal
          recordId={effectiveId}
          itemId={allocModal.itemId}
          itemName={allocModal.name}
          unit={allocModal.unit}
          kind={allocModal.kind}
          suggest={allocModal.suggest}
          nguonChi={allocModal.nguonChi}
          onClose={() => setAllocModal(null)}
          onDone={() => void loadKtStatus(effectiveId)}
        />
      )}

      {/* Prompt liên kết KPI */}
      {kpiPrompt && factoryId && (
        <KpiLinkPrompt
          factoryId={factoryId}
          moduleCode="maintenance:save"
          recordId={kpiPrompt.recordId}
          recordLabel={kpiPrompt.recordLabel}
          recordUrl={`/dashboard/maintenance/records/${kpiPrompt.recordId}`}
          onDone={() => {
            const dest = kpiPrompt.navigateTo
            setKpiPrompt(null)
            if (dest) router.push(dest)
          }}
        />
      )}
    </MaintenanceShell>
  )
}
