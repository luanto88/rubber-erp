"use client"
import { useState, useEffect, useCallback, useMemo, useRef } from "react"
import { useRouter } from "next/navigation"
import { createPortal } from "react-dom"
import dynamic from "next/dynamic"
import { supabase } from "@/lib/supabase"
import { getActiveFactoryId, hasPermission, type SessionUser } from "@/lib/auth"
import { buildDispatchAnalytics, DISPATCH_MATERIAL_OPTIONS, formatKg, formatKm, formatTon, getTripDois, getTripMaterialFlags } from "@/lib/dispatch-analytics"
import { buildLoThuHoach as buildLoThuHoachFromPoints, BLOCKED_DELIVERY_POINT_SET, calcManhattanKm as calcManhattanKmFromPoints, compareDoiNho, DOI_NHO_UNASSIGNED, doiOfDoiNho, FACTORY_LAT, FACTORY_LNG, getAllowedDoi as getAllowedDoiFromPoints, normalizeDeliveryPoints, resolveTripDoiNhos, routeTemplateKey, type DispatchRoadSettings } from "@/lib/dispatch-master"
import { createDefaultRoadSettings } from "@/lib/dispatch-road-network"
import { loadDispatchRoadSettings, saveDispatchRoadSettings } from "@/lib/dispatch-road-settings-client"
import { DispatchRouteModal } from "@/app/dashboard/dispatch/_components/dispatch-route-modal"
import { replaceDispatchEntryRows } from "@/lib/dispatch-entry-rows"
import { formatDateDisplay, getFactoryTodayISO, getTodayISODate, isDateInRange } from "@/lib/date-utils"
import { renderDispatchPlanImage, shareDispatchPlanImage } from "@/lib/dispatch-plan-image"
import { buildDispatchEntryDraftPdfBytes, buildDispatchEntryPdfDoc, dispatchEntryPdfFileName, downloadDispatchEntryPdf, downloadDispatchStatsPdf, downloadDispatchTripPdf } from "@/lib/dispatch-pdf"
import { shareReportImages } from "@/lib/pdf-share-image"
import { downloadPdfBytes, duyetStampOf, resolveApprovedPdf } from "@/lib/approval-snapshots/client"
import { approvalStampText, type ApprovalStamp } from "@/lib/pdf-approval-stamp"
import { buildStorageDownloadUrl } from "@/lib/storage-download"
import type { DispatchSigningStatus } from "@/app/dashboard/dispatch/_components/dispatch-sign-status"
import { ReasonConfirmDialog } from "@/app/dashboard/_components/reason-confirm-dialog"
import { RowAction } from "@/app/dashboard/_components/doc-ui/row-action"
import { IconAction, IconActionGroup } from "@/app/dashboard/_components/doc-ui/icon-action"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { LineTabs } from "@/app/dashboard/_components/doc-ui/line-tabs"
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs"
import { StatCard, StatGrid } from "@/app/dashboard/_components/doc-ui/stat-card"
import { moduleThemeClass } from "@/app/dashboard/_components/doc-ui/module-theme"
import { ExpandableRow, ExpandHeaderCell, ExpandAllToggle } from "@/app/dashboard/_components/doc-ui/expandable-row"
import { openSecureFile } from "@/app/dashboard/_components/secure-file-open"
import { DetailSplitLayout } from "@/app/dashboard/_components/doc-ui/detail-split-layout"
import { DetailPageHeader, HeaderButton } from "@/app/dashboard/_components/doc-ui/detail-page-header"
import { DocViewer } from "@/app/dashboard/_components/doc-ui/doc-viewer"
import { useIsDesktop } from "@/app/dashboard/_components/doc-ui/use-is-desktop"
import { InspectorCard, MetaList, MetaRow, StatusSummaryBar } from "@/app/dashboard/_components/doc-ui/inspector-card"
import { SignActionBox, type SignAction } from "@/app/dashboard/_components/doc-ui/sign-action-box"
import { TimelineProgress, TimelineSteps, type TimelineStepItem } from "@/app/dashboard/_components/doc-ui/timeline-steps"
import { fetchSigningStatusList } from "@/app/dashboard/_components/signing-status-fetch"
import { FALLBACK_DRIVERS, FALLBACK_VEHICLES } from "@/lib/dispatch-vehicle-master"
import { EMPTY_NOTE_FILTER, matchesNoteFilterMulti } from "@/lib/note-filter"
import { createRequiredNote, loadRequiredNotes } from "@/lib/required-notes"
import { DateTextInput } from "@/app/dashboard/_components/date-text-input"
import { confirmNh3Return, loadNh3XeBalances, loadThresholdVersions, type Nh3XeBalance } from "@/lib/latex/tanks-client"
import { DEFAULT_NH3_CAP_LIT, pickThresholdVersion, type ThresholdVersion } from "@/lib/latex/settings-version"
import { FilterMultiSelect } from "@/app/dashboard/_components/filter-multi-select"
import { FilterBar } from "@/app/dashboard/_components/filter-bar"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { ModalShell } from "@/app/dashboard/_components/modal-shell"
import { RequiredNoteSelect } from "@/app/dashboard/_components/required-note-select"
import { KpiLinkPrompt } from "@/app/dashboard/_components/kpi-link-prompt"
import { PageHeaderBanner } from "@/app/dashboard/_components/page-header-banner"
import { PageBackgroundMotif } from "@/app/dashboard/_components/page-background-motif"
import { Truck, Plus, ChevronRight, X, Search, Calendar, Pencil, Check, Weight, Info, Download, Map as MapIcon, Lock, Unlock, Upload, BarChart3, FileText, Copy, UserX, Loader2, Eye, ImageIcon, ArrowUp, ArrowDown, QrCode, Share2, Send, Undo2, CircleCheck, Sparkles } from "lucide-react"

// html5-qrcode đụng navigator.mediaDevices ⇒ chỉ chạy ở client (mirror maintenance/history).
const QrScanner = dynamic(
  () => import("@/app/dashboard/product/confirm/qr-scanner").then((m) => m.QrScanner),
  { ssr: false },
)
// QR in trên Phiếu điều xe ngày = `{origin}/dashboard/dispatch?entry={uuid}` (buildDispatchEntryLookupUrl).
const DISPATCH_ENTRY_ID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

// Types
type DxRow = {
  uid: string
  _date: string
  day_chuyen?: string
  so_xe: string
  chuyen: number
  tai_xe: string
  diem_gn: string[]
  phien: string[]
  lo_thu_hoach: string[]
  xu_ly: string
  lo_trinh: string[]
  so_km: number
  kl_ct: string
  drc_c: string
  kl_ck: string
  kl_dct: string
  drc_dc: string
  kl_dck: string
  kl_dkt: string
  drc_dk: string
  kl_dkk: string
  kl_dt: string
  drc_d: string
  kl_dk: string
  kl_mn: string    // Mủ nước tươi (kg) — dây chuyền Mủ nước
  drc_mn: string   // DRC% mủ nước
  kl_mnk: string   // Mủ nước khô — AUTO-CALC
  nh3_cap?: string   // Lượng NH3 cấp cho xe (lít/kg thực pha)
  nh3_c_pct?: string // Nồng độ NH3 (%) cấp cho xe (vd 5%)
  ngan_ref: string[]
  ghi_chu?: string
  ghi_chu_tu_do?: string
  doi?: number[]
  row_id?: string
  dispatch_entry_id?: string
  locked?: boolean
  stops_detail?: Array<{ diem: string; phien: string[] }> | null
  _warn?: string
}

type DispatchEntry = {
  id: string
  factory_id: string
  ngay: string
  chung_nhan: string
  day_chuyen?: string  // "Mủ tạp" | "Mủ nước"
  rows: DxRow[]
  created_at?: string
  ma_dx?: string
  created_by?: string | null
  // GĐ8 (2026-11-30) — luồng phê duyệt thay ký số (migration 20261230_dispatch_approval.sql).
  trang_thai_duyet?: "nhap" | "cho_duyet" | "da_duyet" | "tra_ve" | null
  nguoi_duyet_ten?: string | null
  duyet_luc?: string | null
  tra_ve_ly_do?: string | null
}

const approvalOf = (entry: Pick<DispatchEntry, "trang_thai_duyet" | "nguoi_duyet_ten" | "duyet_luc">): ApprovalStamp | null =>
  entry.trang_thai_duyet === "da_duyet" && entry.duyet_luc
    ? { ten: entry.nguoi_duyet_ten || "Người duyệt", luc: entry.duyet_luc }
    : null

type GeoJsonFeature = {
  type: string
  properties: Record<string, string>
  geometry: unknown
}

type DispatchDriver = {
  id: string
  name: string
  code: string | null
  is_active: boolean
}

type DispatchVehicleAssignment = {
  vehicle_id: string
  driver_id: string
  is_current: boolean
}

// Master data
type VehicleInfo = { key: string; ten: string; loai: string; ma_hieu: string; tai_xe: string }
const VEHICLES: VehicleInfo[] = [
  { key:"xe001", ten:"Cozon nội bộ 1B",      loai:"Cozon nội bộ",     ma_hieu:"1B",  tai_xe:"Sreng Seng Hoang" },
  { key:"xe002", ten:"Cozon nội bộ 2B",      loai:"Cozon nội bộ",     ma_hieu:"2B",  tai_xe:"Young Sok Khum" },
  { key:"xe003", ten:"Cozon nội bộ 3B",      loai:"Cozon nội bộ",     ma_hieu:"3B",  tai_xe:"Uk SaRath" },
  { key:"xe004", ten:"Cozon vận chuyển 4B",  loai:"Cozon vận chuyển", ma_hieu:"4B",  tai_xe:"Mao Borey" },
  { key:"xe005", ten:"Cozon vận chuyển 5B",  loai:"Cozon vận chuyển", ma_hieu:"5B",  tai_xe:"Seng Sam Nang" },
  { key:"xe006", ten:"Cozon vận chuyển 6B",  loai:"Cozon vận chuyển", ma_hieu:"6B",  tai_xe:"Kum Dat" },
  { key:"xe007", ten:"Cozon vận chuyển 7B",  loai:"Cozon vận chuyển", ma_hieu:"7B",  tai_xe:"Mao Borey" },
  { key:"xe008", ten:"Cozon vận chuyển 8B",  loai:"Cozon vận chuyển", ma_hieu:"8B",  tai_xe:"Nut An" },
  { key:"xe009", ten:"Cozon vận chuyển 9B",  loai:"Cozon vận chuyển", ma_hieu:"9B",  tai_xe:"Ren Makara" },
  { key:"xe010", ten:"ISUZU 1A",  loai:"Isuzu vận chuyển", ma_hieu:"1A",  tai_xe:"Nut An" },
  { key:"xe011", ten:"ISUZU 2A",  loai:"Isuzu vận chuyển", ma_hieu:"2A",  tai_xe:"Moa Morn" },
  { key:"xe012", ten:"ISUZU 3A",  loai:"Isuzu vận chuyển", ma_hieu:"3A",  tai_xe:"Men Sam Nang" },
  { key:"xe013", ten:"ISUZU 4A",  loai:"Isuzu vận chuyển", ma_hieu:"4A",  tai_xe:"Seng Chhun Ly" },
  { key:"xe014", ten:"ISUZU 5A",  loai:"Isuzu vận chuyển", ma_hieu:"5A",  tai_xe:"Seng Sam Nang" },
  { key:"xe015", ten:"ISUZU 6A",  loai:"Isuzu vận chuyển", ma_hieu:"6A",  tai_xe:"Yim Kun" },
  { key:"xe016", ten:"ISUZU 7A",  loai:"Isuzu vận chuyển", ma_hieu:"7A",  tai_xe:"Vorn RoThy" },
  { key:"xe017", ten:"ISUZU 8A",  loai:"Isuzu vận chuyển", ma_hieu:"8A",  tai_xe:"Vorn Rany" },
  { key:"xe018", ten:"ISUZU 9A",  loai:"Isuzu vận chuyển", ma_hieu:"9A",  tai_xe:"Yath Ry" },
  { key:"xe019", ten:"ISUZU 10A", loai:"Isuzu vận chuyển", ma_hieu:"10A", tai_xe:"Chhov Sok Khum" },
  { key:"xe020", ten:"ISUZU 11A", loai:"Isuzu vận chuyển", ma_hieu:"11A", tai_xe:"Say Chom Rong" },
  { key:"xe021", ten:"ISUZU 12A", loai:"Isuzu vận chuyển", ma_hieu:"12A", tai_xe:"Sok Thy" },
  { key:"xe022", ten:"ISUZU 13A", loai:"Isuzu vận chuyển", ma_hieu:"13A", tai_xe:"Yim Kun" },
  { key:"xe023", ten:"ISUZU 14A", loai:"Isuzu vận chuyển", ma_hieu:"14A", tai_xe:"Chhoun Khet" },
  { key:"xe024", ten:"ISUZU 15A", loai:"Isuzu vận chuyển", ma_hieu:"15A", tai_xe:"Ren Makara" },
  { key:"xe025", ten:"ISUZU 16A", loai:"Isuzu vận chuyển", ma_hieu:"16A", tai_xe:"Nhorm Pov PaNha" },
  { key:"xe026", ten:"ISUZU 17A", loai:"Isuzu vận chuyển", ma_hieu:"17A", tai_xe:"Phorn Khim" },
  { key:"xe027", ten:"ISUZU 18A", loai:"Isuzu vận chuyển", ma_hieu:"18A", tai_xe:"Choun Khea" },
  { key:"xe028", ten:"ISUZU 19A", loai:"Isuzu vận chuyển", ma_hieu:"19A", tai_xe:"Sun Seng Ly" },
  { key:"xe029", ten:"ISUZU 20A", loai:"Isuzu vận chuyển", ma_hieu:"20A", tai_xe:"Yoeng Nha" },
  { key:"xe030", ten:"ISUZU 21A", loai:"Isuzu vận chuyển", ma_hieu:"21A", tai_xe:"Chhun Khea" },
  { key:"xe031", ten:"ISUZU 22A", loai:"Isuzu vận chuyển", ma_hieu:"22A", tai_xe:"Seng Sam Nang" },
  { key:"xe032", ten:"ISUZU 23A", loai:"Isuzu vận chuyển", ma_hieu:"23A", tai_xe:"Phun Nang" },
  { key:"xe033", ten:"Xúc SX 01", loai:"Xúc sản xuất",     ma_hieu:"X01", tai_xe:"Uk SaRath" },
  { key:"xe034", ten:"Xúc SX 02", loai:"Xúc sản xuất",     ma_hieu:"X02", tai_xe:"Pheap Phin" },
  { key:"xe035", ten:"Xúc Biomass",loai:"Xúc Biomass",     ma_hieu:"X03", tai_xe:"Anh 3 bảo" },
  { key:"xe036", ten:"Nâng 01",   loai:"Nâng sản xuất",    ma_hieu:"N01", tai_xe:"Ban So Sieng" },
  { key:"xe037", ten:"Nâng 02",   loai:"Nâng sản xuất",    ma_hieu:"N02", tai_xe:"Keo Sarath" },
  { key:"xe038", ten:"Ford",      loai:"Ford bán tải",     ma_hieu:"XF",  tai_xe:"Bao Thea" },
]

// Điểm giao nhận with phiên data
type DiemGN = { ma_lo: string; lat: number; lng: number; doi: number; doi_nho?: string | null; phien_a: string[]; phien_b: string[]; phien_c: string[]; phien_d: string[] }
const DIEM_GN: DiemGN[] = [
  { ma_lo:"B5",  doi:2,  lat:12.632736, lng:105.495549, phien_a:["A3","A4","A5","A6","A7","B4","B5","B6","B7","C4","C5D","C5T","D4","D5D","D5T","E4","E5"], phien_b:["B4","C4","D4","E4"], phien_c:["E5","D5D","C5D","C5T"], phien_d:["A3","A4","A5"] },
  { ma_lo:"C16", doi:5,  lat:12.628052, lng:105.546290, phien_a:["A14","A15","A16","A17","A18","B14","B15","B16","B17","B18","C14","C15D","C15T","C16","C17","C18"], phien_b:["A14","B15","B14","C14"], phien_c:["A15","A16","A17","A18"], phien_d:["B18","B17","C17","C18"] },
  { ma_lo:"C17", doi:5,  lat:12.628048, lng:105.550884, phien_a:["A14","A15","A16","A17","A18","B14","B15","B16","B17","B18","C14","C15D","C15T","C16","C17","C18"], phien_b:["A14","B15","B14","C14"], phien_c:["A15","A16","A17","A18"], phien_d:["B18","B17","C17","C18"] },
  { ma_lo:"D9",  doi:2,  lat:12.623630, lng:105.513983, phien_a:["A8","A9","A10","B8","B9","B10","C7","C8","C9","C10","D6","D7","D8","D10"], phien_b:["A8","A9","A10","B8"], phien_c:["B9","B10","C9","C10"], phien_d:["D6","D7","C6","C7"] },
  { ma_lo:"D11", doi:5,  lat:12.623617, lng:105.523006, phien_a:["A11","A12","A13","B11","B12","B13","C11","C12","C13","D11","D12","E11","E12","F11","F12"], phien_b:["A11","A12","B11","B12"], phien_c:["A13","B13","C13","D12"], phien_d:["C11","C12","D11","F12"] },
  { ma_lo:"E1",  doi:1,  lat:12.619189, lng:105.477754, phien_a:["A1","A2","B1","B2","B3","C1","C2","C3","D1","D2","D3","E1","E2D","E2T","E3","F1","F2","F3D","F3T"], phien_b:["A1","A2","B1","B2","B3"], phien_c:["C1","C2","C3","D1"], phien_d:["D2","E1","E2D","E2T","E3"] },
  { ma_lo:"F16", doi:8,  lat:12.614454, lng:105.546214, phien_a:["D13","D14","D15S","D15T","D16","D17","D18","E13","E14","E15","E16","E17","E18","F13","F14","F15"], phien_b:["D13","D14","D15S","D15T","D16","D17"], phien_c:["D17","D18","E16","E17","E18"], phien_d:["E16","E14","E15","E13"] },
  { ma_lo:"G3",  doi:1,  lat:12.610155, lng:105.486360, phien_a:["F4","F5","G1","G2","G3","G4","G5","H1","H2","H2D","H3","H3D","H4T","H4S","H5","H6T","H6S","I3","I4","I5","J4"], phien_b:["G1","G2","G3","H1","H2"], phien_c:["H3","H4T","G4","F4"], phien_d:["F5","G5","G6"] },
  { ma_lo:"G5",  doi:1,  lat:12.610102, lng:105.495616, phien_a:[], phien_b:[], phien_c:[], phien_d:[] },
  { ma_lo:"G8",  doi:3,  lat:12.609511, lng:105.509254, phien_a:["E6","E7","E8","E9","F6D","F6T","F7","F8","F9D","F9T","G7","G8","G9","H8","H9"], phien_b:["E6","E7","E8","F6D","F6T"], phien_c:["D9","E9","F9D","F9T","F8"], phien_d:["F7","G7","G8","G9"] },
  { ma_lo:"G9",  doi:3,  lat:12.610070, lng:105.513951, phien_a:[], phien_b:[], phien_c:[], phien_d:[] },
  { ma_lo:"H11", doi:6,  lat:12.605554, lng:105.524477, phien_a:["F10","G10","G11","G12","H10","H11","H12","I10","I11","I12","J13","J14"], phien_b:["F10","G10","H10"], phien_c:["G11","H11","I11"], phien_d:["G12","H12","J14"] },
  { ma_lo:"I16", doi:8,  lat:12.600919, lng:105.546180, phien_a:["F16","F17","F18","G17","G18","H16","H17","H18","I16","I17","I18","J16","J17","J18"], phien_b:["F16","F17","F18","G17"], phien_c:["G17","G18","H18","H17"], phien_d:["H17","H16","I16","I17","I18"] },
  { ma_lo:"J7",  doi:3,  lat:12.596465, lng:105.504800, phien_a:["H7","I6","I7","I8","I9","J5","J6T","J6S","J7","J8","J9","K5","K6","K7","K8","K9D","K9T","L6T","L7T","L7S","L8T","L8S"], phien_b:["H7","I7","I8","I9"], phien_c:["I6","J5","J6T","J6S","K5","K6","L6T"], phien_d:["J7","J8","J9","I9"] },
  { ma_lo:"K10", doi:6,  lat:12.591972, lng:105.518578, phien_a:["M9D","M9T","M10","M12","L9","L10","L11","L12","K9D","K9T","K10","K11","K12B","K12N","J10","J11","J12"], phien_b:["M9D","M9T","M10","M11","L9","L10","L11","K9D","K9T"], phien_c:["K10","K11","L11","J10"], phien_d:["J11","J12","L12","K12B","K12N"] },
  { ma_lo:"L2",  doi:4,  lat:12.587526, lng:105.481750, phien_a:["I1","I2","J1T","J1D","J2","K1","K2","K3","K4","K5D","K5T","L1","L2","L3","L4","L5D","M1","M2","M3","N1","N2"], phien_b:["I1","I2","J1T","J1D","J2","K1"], phien_c:["K2","K3","K4","K5D","K5T","L4","L5T","L3"], phien_d:["L1","L2","L3","M3"] },
  { ma_lo:"L12", doi:6,  lat:12.587459, lng:105.526876, phien_a:[], phien_b:[], phien_c:[], phien_d:[] },
  { ma_lo:"L14", doi:7,  lat:12.586751, lng:105.537313, phien_a:["N13","N14","N15","N16","M13S","M13T","M14","M15","M16","L14","L15","L16","K15","K16"], phien_b:["N14","N15","N16"], phien_c:["N13","M13S","M13T","M14","L14","L15"], phien_d:["L15","M15","M16"] },
  { ma_lo:"C2",  doi:1,  lat:12.628201, lng:105.481744, phien_a:[], phien_b:[], phien_c:[], phien_d:[] },
  { ma_lo:"Q7",  doi:10, lat:12.564886, lng:105.504734, phien_a:["O4","O5","O6","O7","O8","P5","P6","P7","P8","P9","Q5","Q6","Q7","Q8","Q9","R5","R6","R7","R8","R9","R10","S4","S5S"], phien_b:["O4","O5","O7","Q5","R5","R6","S4","S5T"], phien_c:["O6","P5","P6","Q6","Q7","R7","R8"], phien_d:["O8","P7","P8","P9","Q8","Q9","R9","R10"] },
  { ma_lo:"P11", doi:10, lat:12.569342, lng:105.523130, phien_a:["O9","O10","O11","P10","P11","Q10"], phien_b:[], phien_c:[], phien_d:[] },
  { ma_lo:"U2",  doi:9,  lat:12.546942, lng:105.482256, phien_a:["T1","T2","T3","T4","U1","U2","U3","U4","V1S","V2S","V2T","V3S","V3T","V4S","V4T","V5S","V5T"], phien_b:["S1","S2","S3","T1","T2","T3"], phien_c:["U1","V1S","V2S","V2T","U2"], phien_d:["T4","U3","U4"] },
  { ma_lo:"P3",  doi:9,  lat:12.569427, lng:105.486326, phien_a:["O1","O2","O3","P1","P2","P3","P4","Q1","Q2","Q3","Q4","R1","R2","R3","R4"], phien_b:["O1","O2","P1","P2"], phien_c:["Q1","Q2","R1","R2"], phien_d:["O3","P3","Q3","R3"] },
  { ma_lo:"T7",  doi:11, lat:12.551328, lng:105.504718, phien_a:["S5T","S6","T5","T6","T7","T8","U5","U6","U7","U8","V6S","V6T","V7S","V7T","V8T"], phien_b:["S5T","S6","T5","T6"], phien_c:["T7","T8","U7"], phien_d:["U5","U6","V6S","V6T"] },
  { ma_lo:"U11", doi:11, lat:12.545692, lng:105.523100, phien_a:["S8","S9","S10T","S10D","S11","T9","T10","T11","T12","U9","U10","U11","U12","U13","V9T","V10T","V8S","V9S","V10S"], phien_b:["S8","S9","T9","U9"], phien_c:["U10","V9T","V10T","V8S","V9S","V10S"], phien_d:["S10D","S10T","S11","T10","T11T","U11"] },
  { ma_lo:"S15", doi:12, lat:12.555721, lng:105.541486, phien_a:["R15","R16","S14","S15","S16","T14","T15","T16"], phien_b:[], phien_c:[], phien_d:["R15","R16","S15","S16"] },
  { ma_lo:"S12", doi:12, lat:12.555755, lng:105.527695, phien_a:["O12","P12","Q11","Q12","Q13T","R11","R12","R13T","R14","S12","S13","T13"], phien_b:["O12","P12","Q11","Q12","Q13T","R11","R13D","R14"], phien_c:["R12","S12","S13","T13"], phien_d:[] },
  { ma_lo:"P14", doi:12, lat:12.569299, lng:105.536918, phien_a:["O13","O14","O15","O16","P13","P14","P15","P16","Q13D","Q14","Q15","Q16"], phien_b:[], phien_c:["O13","O14","P13","P14"], phien_d:["O15","O16","P15","P16"] },
  { ma_lo:"H13", doi:7,  lat:12.605372, lng:105.532396, phien_a:["G13Đ","G14Đ","G14T","G13T","G15Đ","G15T","G16Đ","G16T"], phien_b:["G16T","G15Đ","G15T","H13Đ","H13T","H14Đ","H14T","H15T"], phien_c:["H15Đ","H15T","I-13Đ","I-13T","I-14Đ","I-14T","I-15Đ","I-15T"], phien_d:["I-13Đ","J15Đ","J15T","K13Đ","K13T","K14Đ","K14T"] },
]

const DRIVERS = [...new Set(VEHICLES.map(v => v.tai_xe))].sort()

// Khoảng cách đường xe tải thực tế (Dijkstra 500m/lô + 12 nhánh tránh suối)
function calcManhattanKm(stops: string[], points: typeof DIEM_GN = DIEM_GN, roadConfig?: DispatchRoadSettings["roadConfig"]) {
  return calcManhattanKmFromPoints(stops, points, FACTORY_LAT, FACTORY_LNG, roadConfig)
}

function autoCalcKLK(kl_tuoi: string, drc: string): string {
  const t = parseFloat(kl_tuoi); const d = parseFloat(drc)
  if (isNaN(t) || isNaN(d)) return ""
  return (t * d / 100).toFixed(1)
}

// DD/MM/YYYY or YYYY-MM-DD → YYYY-MM-DD
const toISO = (ngay: string) =>
  ngay.includes("/") ? ngay.split("/").reverse().join("-") : ngay

function buildLoThuHoach(diem_gn: string[], phien: string[]): string[] {
  const lots: string[] = []
  for (const dgn of diem_gn) {
    const d = DIEM_GN.find(g => g.ma_lo === dgn)
    if (!d) continue
    for (const p of phien) {
      const key = `phien_${p.replace(/Phiên\s*/i, "").toLowerCase()}` as keyof DiemGN
      const pLots = d[key]
      if (Array.isArray(pLots)) lots.push(...(pLots as string[]))
    }
  }
  return [...new Set(lots)]
}

function formatDoiLabel(dois: number[]) {
  return dois.length > 0 ? dois.join(", ") : "—"
}

// Ngày mai theo múi giờ nhà máy (YYYY-MM-DD) — phiếu điều xe lập tối hôm trước.
function getFactoryTomorrowISO() {
  const [y, m, d] = getFactoryTodayISO().split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
}

// Trạng thái phiếu SUY RA từ KL (không lưu DB): Kế hoạch / Đã có sản lượng / Đủ sản lượng.
type EntryProgress = "ke_hoach" | "mot_phan" | "du"
function getEntryProgress(rows: DxRow[] = []): EntryProgress {
  const trips = rows.filter(r => r.so_xe)
  const hasKl = (r: DxRow) => [r.kl_ct, r.kl_dct, r.kl_dkt, r.kl_dt, r.kl_mn].some(v => (parseFloat(v) || 0) > 0)
  const withKl = trips.filter(hasKl).length
  if (withKl === 0) return "ke_hoach"
  return withKl >= trips.length ? "du" : "mot_phan"
}

function getDispatchRowFresh(row: DxRow) {
  return (
    parseFloat(row.kl_mn) || 0
  ) + (
    parseFloat(row.kl_ct) || 0
  ) + (
    parseFloat(row.kl_dct) || 0
  ) + (
    parseFloat(row.kl_dkt) || 0
  ) + (
    parseFloat(row.kl_dt) || 0
  )
}

function getDispatchRowDry(row: DxRow) {
  return (
    parseFloat(row.kl_mnk) || 0
  ) + (
    parseFloat(row.kl_ck) || 0
  ) + (
    parseFloat(row.kl_dck) || 0
  ) + (
    parseFloat(row.kl_dkk) || 0
  ) + (
    parseFloat(row.kl_dk) || 0
  )
}

function formatDispatchMaterialBreakdown(materials: {
  mn: number
  ct: number
  dct: number
  dkt: number
  dt: number
}) {
  return [
    `Nước ${formatKg(materials.mn)} kg`,
    `Chén ${formatKg(materials.ct)} kg`,
    `Đ chén ${formatKg(materials.dct)} kg`,
    `Đ khối ${formatKg(materials.dkt)} kg`,
    `Dây ${formatKg(materials.dt)} kg`,
  ].join(" · ")
}

const emptyRow = (): DxRow => ({
  uid: `r_${Date.now()}_${Math.random().toString(36).slice(2,6)}`,
  _date: new Date().toISOString().slice(0,10),
  day_chuyen: "Mủ tạp",
  so_xe: "", chuyen: 1, tai_xe: "",
  diem_gn: [], phien: [], lo_thu_hoach: [],
  xu_ly: "Xé", lo_trinh: [],
  so_km: 0,
  kl_ct: "", drc_c: "", kl_ck: "",
  kl_dct: "", drc_dc: "", kl_dck: "",
  kl_dkt: "", drc_dk: "", kl_dkk: "",
  kl_dt: "", drc_d: "65", kl_dk: "",
  kl_mn: "", drc_mn: "", kl_mnk: "",
  nh3_cap: "", nh3_c_pct: "5",
  ngan_ref: [],
  ghi_chu: "",
  ghi_chu_tu_do: "",
  locked: false,
})

function inferDayChuyenFromRows(rows: DxRow[] | undefined, fallback = "Mủ tạp") {
  if (!rows || rows.length === 0) return fallback
  const explicit = rows.find(r => r.day_chuyen)?.day_chuyen
  if (explicit) return explicit
  const hasMuNuoc = rows.some(r =>
    Boolean((r.kl_mn || "").trim()) ||
    Boolean((r.drc_mn || "").trim()) ||
    Boolean((r.kl_mnk || "").trim())
  )
  return hasMuNuoc ? "Mủ nước" : fallback
}

function isPureThuMuaDispatchRows(
  rows: Array<{ so_xe?: string; ghi_chu?: string; diem_gn?: string[] }>,
): boolean {
  const nonEmpty = rows.filter(
    (r) =>
      Boolean((r.so_xe || "").trim()) ||
      Boolean((r.ghi_chu || "").trim()) ||
      Boolean(r.diem_gn?.length),
  )
  if (nonEmpty.length === 0) return false
  return nonEmpty.every(
    (r) =>
      String(r.ghi_chu || "").trim().toUpperCase() === "TM" ||
      (!(r.diem_gn?.length) && /^TM\d+/i.test(String(r.so_xe || "").trim())),
  )
}

// MultiSelect inline dropdown
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function MultiSelect({ options, selected, onChange, placeholder }: {
  options: string[]
  selected: string[]
  onChange: (val: string[]) => void
  placeholder?: string
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ top: 0, left: 0, openUp: false })
  const [search, setSearch] = useState("")
  const ref = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
        setSearch("")
      }
    }
    document.addEventListener("mousedown", h)
    return () => document.removeEventListener("mousedown", h)
  }, [])

  const handleToggle = () => {
    if (!open && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect()
      const dropH = 280
      const openUp = window.innerHeight - rect.bottom < dropH
      setPos({
        top: openUp ? rect.top + window.scrollY - dropH : rect.bottom + window.scrollY,
        left: Math.min(rect.left + window.scrollX, window.innerWidth - 260),
        openUp,
      })
      setTimeout(() => searchRef.current?.focus(), 50)
    }
    setOpen(o => !o)
    if (open) setSearch("")
  }

  const filtered = options.filter(o => o.toLowerCase().includes(search.toLowerCase()))
  const allSelected = filtered.length > 0 && filtered.every(o => selected.includes(o))

  return (
    <div ref={ref} className="relative">
      <button ref={btnRef} type="button" onClick={handleToggle}
        className="w-full min-h-[30px] px-2 py-1 border border-slate-300 rounded-lg text-xs text-left bg-white flex flex-wrap gap-1 items-center hover:border-emerald-400 transition-colors">
        {selected.length === 0
          ? <span className="text-slate-400">{placeholder || "Chọn..."}</span>
          : selected.map(s => <span key={s} className="px-1.5 py-0.5 bg-amber-100 text-amber-700 rounded text-[10px] font-semibold">{s}</span>)
        }
      </button>
      {open && (
        <div
          style={{ position: "fixed", top: pos.top, left: pos.left, zIndex: 9999, width: 248 }}
          className="bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden"
        >
          {/* Search */}
          <div className="p-2 border-b border-slate-100">
            <input ref={searchRef} value={search} onChange={e => setSearch(e.target.value)}
              placeholder="Tìm kiếm..." onClick={e => e.stopPropagation()}
              className="w-full px-2 py-1.5 border border-slate-200 rounded-lg text-xs outline-none focus:border-emerald-400"/>
          </div>
          {/* Select all / Clear */}
          <div className="flex gap-1 px-2 py-1.5 border-b border-slate-100">
            <button type="button" onClick={() => onChange([...new Set([...selected, ...filtered])])}
              className="flex-1 text-[10px] font-bold text-emerald-600 hover:bg-emerald-50 rounded px-1 py-0.5 transition-colors">
              {allSelected ? "✓ Tất cả" : "+ Chọn tất cả"}
            </button>
            <button type="button" onClick={() => onChange(selected.filter(s => !filtered.includes(s)))}
              className="flex-1 text-[10px] font-bold text-slate-400 hover:bg-slate-50 rounded px-1 py-0.5 transition-colors">
              Bỏ chọn
            </button>
          </div>
          {/* Options */}
          <div className="max-h-52 overflow-y-auto p-1">
            {filtered.length === 0
              ? <p className="text-xs text-slate-400 text-center py-3">Không tìm thấy</p>
              : filtered.map(opt => (
                <label key={opt} className="flex items-center gap-2 px-2 py-1.5 hover:bg-slate-50 rounded cursor-pointer text-xs">
                  <input type="checkbox" checked={selected.includes(opt)}
                    onChange={e => onChange(e.target.checked ? [...selected, opt] : selected.filter(x => x !== opt))}
                    className="accent-amber-500 shrink-0"/>
                  <span className={selected.includes(opt) ? "font-semibold text-amber-700" : "text-slate-700"}>{opt}</span>
                </label>
              ))
            }
          </div>
        </div>
      )}
    </div>
  )
}

// Main component
function SmartMultiSelect({ options, selected, onChange, placeholder, labels, disabledOptions, disabledHint }: {
  options: string[]
  selected: string[]
  onChange: (val: string[]) => void
  placeholder?: string
  labels?: Record<string, string>
  disabledOptions?: Set<string>
  disabledHint?: string
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState("")
  const [isMobile, setIsMobile] = useState(false)
  const [pos, setPos] = useState({ top: 0, left: 0, width: 280, maxHeight: 280, openUp: false })
  const btnRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const rafRef = useRef<number | null>(null)

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)")
    const syncIsMobile = () => setIsMobile(mq.matches)
    syncIsMobile()
    mq.addEventListener("change", syncIsMobile)
    return () => mq.removeEventListener("change", syncIsMobile)
  }, [])

  const updatePosition = useCallback(() => {
    if (!btnRef.current) return
    const rect = btnRef.current.getBoundingClientRect()

    // Nut trigger da cuon het khoi vung nhin thay -> dong dropdown thay vi
    // de panel troi lo lung sai vi tri (nguon goc cam giac "bi mat").
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      setOpen(false)
      return
    }

    const viewportPadding = 12
    const preferredWidth = Math.max(rect.width, 280)
    const width = Math.min(preferredWidth, Math.max(220, window.innerWidth - viewportPadding * 2))
    const spaceBelow = window.innerHeight - rect.bottom - viewportPadding
    const spaceAbove = rect.top - viewportPadding
    const openUp = spaceBelow < 220 && spaceAbove > spaceBelow
    const availableHeight = Math.max(180, (openUp ? spaceAbove : spaceBelow) - 8)
    // position: fixed dung toa do theo viewport (getBoundingClientRect da la toa do
    // viewport san) -> KHONG duoc cong them window.scrollX/scrollY o day. Bug cu cong
    // them scroll offset khien panel troi dan xuong duoi khi cuon trang (dung nguyen
    // nhan gay "nhay"/"mat" nguoi dung bao cao).
    const left = Math.min(
      Math.max(viewportPadding, rect.left),
      window.innerWidth - width - viewportPadding,
    )

    setPos({
      top: openUp ? rect.top - availableHeight - 8 : rect.bottom + 8,
      left,
      width,
      maxHeight: availableHeight,
      openUp,
    })
  }, [])

  // Dong khi click ngoai / nhan Escape — luon bat, ke ca o che do mobile bottom-sheet
  useEffect(() => {
    if (!open) return

    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (
        btnRef.current &&
        !btnRef.current.contains(target) &&
        panelRef.current &&
        !panelRef.current.contains(target)
      ) {
        setOpen(false)
        setSearch("")
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false)
        setSearch("")
      }
    }

    document.addEventListener("mousedown", onMouseDown)
    document.addEventListener("keydown", onKeyDown)
    const focusTimer = window.setTimeout(() => searchRef.current?.focus(), 20)

    return () => {
      document.removeEventListener("mousedown", onMouseDown)
      document.removeEventListener("keydown", onKeyDown)
      window.clearTimeout(focusTimer)
    }
  }, [open])

  // Theo doi vi tri trigger — chi can thiet o che do desktop (panel neo theo nut).
  // Mobile dung bottom-sheet co dinh, khong can tinh toa do.
  useEffect(() => {
    if (!open || isMobile) return

    const onViewportChange = () => {
      if (rafRef.current !== null) return
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null
        updatePosition()
      })
    }
    onViewportChange()

    window.addEventListener("resize", onViewportChange)
    window.addEventListener("scroll", onViewportChange, true)

    return () => {
      window.removeEventListener("resize", onViewportChange)
      window.removeEventListener("scroll", onViewportChange, true)
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [open, isMobile, updatePosition])

  const filtered = options.filter((option) => option.toLowerCase().includes(search.toLowerCase()))
  const selectableFiltered = filtered.filter((option) => !disabledOptions?.has(option))
  const allSelected = selectableFiltered.length > 0 && selectableFiltered.every((option) => selected.includes(option))
  const selectedPreview = selected.slice(0, 2)
  const labelOf = (value: string) => labels?.[value] || value

  const panelBody = (
    <>
      <div className="shrink-0 border-b border-slate-100 bg-slate-50/80 p-2">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-500">
            {selected.length > 0 ? `${selected.length} đã chọn` : "Chưa chọn mục nào"}
          </span>
        </div>
        <input
          ref={searchRef}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Tìm kiếm..."
          className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-emerald-400"
        />
      </div>
      <div className="flex shrink-0 gap-1 border-b border-slate-100 px-2 py-1.5">
        <button
          type="button"
          onClick={() => onChange([...new Set([...selected, ...selectableFiltered])])}
          className="flex-1 rounded-lg px-2 py-2 text-[11px] font-bold text-emerald-600 transition-colors hover:bg-emerald-50"
        >
          {allSelected ? "Giữ nguyên tất cả" : "Chọn tất cả"}
        </button>
        <button
          type="button"
          onClick={() => onChange(selected.filter((item) => !filtered.includes(item)))}
          className="flex-1 rounded-lg px-2 py-2 text-[11px] font-bold text-slate-500 transition-colors hover:bg-slate-50"
        >
          Bỏ chọn
        </button>
      </div>
      <div
        className={isMobile ? "min-h-0 flex-1 overflow-y-auto p-1.5" : "overflow-y-auto p-1.5"}
        style={isMobile ? undefined : { maxHeight: pos.maxHeight }}
      >
        {filtered.length === 0 ? (
          <p className="py-5 text-center text-xs text-slate-400">Không tìm thấy kết quả phù hợp</p>
        ) : (
          filtered.map((option) => {
            const isChecked = selected.includes(option)
            const isBlocked = Boolean(disabledOptions?.has(option))
            const cannotToggle = isBlocked && !isChecked
            return (
              <label
                key={option}
                title={isBlocked ? (disabledHint || "Bị chặn chọn mới") : undefined}
                className={`flex items-center gap-2 rounded-xl px-2.5 py-2.5 text-sm ${
                  cannotToggle
                    ? "cursor-not-allowed bg-slate-50/70 text-slate-400"
                    : "cursor-pointer hover:bg-amber-50"
                }`}
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  disabled={cannotToggle}
                  onChange={(e) => {
                    if (cannotToggle) return
                    onChange(
                      e.target.checked
                        ? [...selected, option]
                        : selected.filter((item) => item !== option),
                    )
                  }}
                  className="h-4 w-4 shrink-0 accent-amber-500 disabled:opacity-40"
                />
                <span className={`min-w-0 truncate ${isBlocked ? "line-through text-rose-500/80" : isChecked ? "font-semibold text-amber-700" : "text-slate-700"}`}>
                  {labelOf(option)}
                </span>
                {isBlocked && (
                  <span className="ml-auto shrink-0 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-600">
                    {disabledHint || "Chặn"}
                  </span>
                )}
              </label>
            )
          })
        )}
      </div>
    </>
  )

  const closeAndReset = () => {
    setOpen(false)
    setSearch("")
  }

  return (
    <div className="relative">
      <button
        ref={btnRef}
        type="button"
        onClick={() => {
          if (!open) updatePosition()
          setOpen((value) => !value)
          if (open) setSearch("")
        }}
        className={`w-full min-h-[34px] rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
          open ? "border-emerald-500 ring-2 ring-emerald-100" : "border-slate-300 hover:border-emerald-400"
        } bg-white`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            {selected.length === 0 ? (
              <span className="block truncate text-slate-400">{placeholder || "Chọn..."}</span>
            ) : (
              <div className="flex items-center gap-1.5">
                <span className="truncate font-semibold text-slate-700">
                  {selectedPreview.join(", ")}
                  {selected.length > selectedPreview.length ? ` +${selected.length - selectedPreview.length}` : ""}
                </span>
                <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-700">
                  {selected.length}
                </span>
              </div>
            )}
          </div>
          <ChevronRight
            size={14}
            className={`shrink-0 text-slate-400 transition-transform ${open ? "rotate-90" : ""}`}
          />
        </div>
      </button>

      {open && typeof document !== "undefined" && createPortal(
        isMobile ? (
          <>
            <div className="fixed inset-0 z-[9998] bg-black/40" onClick={closeAndReset} />
            <div
              ref={panelRef}
              className="fixed inset-x-0 bottom-0 z-[9999] flex max-h-[75dvh] flex-col rounded-t-2xl border border-slate-200 bg-white shadow-[0_-8px_30px_rgba(15,23,42,0.25)]"
            >
              <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-4 py-3">
                <span className="text-sm font-bold text-slate-700">{placeholder || "Chọn"}</span>
                <button
                  type="button"
                  onClick={closeAndReset}
                  className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100"
                  aria-label="Đóng"
                >
                  <X size={18} />
                </button>
              </div>
              {panelBody}
              <div
                className="shrink-0 border-t border-slate-100 p-3"
                style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 0.75rem)" }}
              >
                <button
                  type="button"
                  onClick={closeAndReset}
                  className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white transition-colors hover:bg-emerald-700"
                >
                  Xong ({selected.length})
                </button>
              </div>
            </div>
          </>
        ) : (
          <div
            ref={panelRef}
            style={{ position: "fixed", top: pos.top, left: pos.left, zIndex: 9999, width: pos.width }}
            className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_20px_60px_rgba(15,23,42,0.18)]"
          >
            {panelBody}
          </div>
        ),
        document.body,
      )}
    </div>
  )
}

export default function DispatchPage() {
  const [entries, setEntries]     = useState<DispatchEntry[]>([])
  const [deliveryPoints, setDeliveryPoints] = useState<DiemGN[]>(DIEM_GN)
  const [vehicles, setVehicles] = useState<VehicleInfo[]>(FALLBACK_VEHICLES)
  const [drivers, setDrivers] = useState<string[]>(DRIVERS)
  const [loading, setLoading]     = useState(true)
  const [factoryId, setFactoryId] = useState<string|null>(null)
  const [search, setSearch]       = useState("")
  const [filterGhiChu, setFilterGhiChu] = useState<string[]>([])
  const [filterLoai, setFilterLoai] = useState<string[]>([])
  const [filterFrom, setFilterFrom] = useState("")
  const [filterTo, setFilterTo]   = useState("")
  const [scanning, setScanning]   = useState(false)
  // Mở chi tiết theo QR / deep-link `?entry=` — chờ danh sách tải xong rồi mới mở.
  const [pendingEntryId, setPendingEntryId] = useState<string | null>(null)
  const pendingRetriedRef = useRef(false)
  const [listTab, setListTab] = useState<"list"|"stats">("list")
  const [dayChuyenTab, setDayChuyenTab] = useState<"Mủ tạp"|"Mủ nước">("Mủ tạp")
  const handleDayChuyenTabChange = (next: "Mủ tạp"|"Mủ nước") => {
    setDayChuyenTab(next)
    setFilterLoai([])
  }
  const [statsDoi, setStatsDoi] = useState<string[]>([])
  const [statsVehicle, setStatsVehicle] = useState<string[]>([])
  const [statsDoiNho, setStatsDoiNho] = useState<string[]>([])
  // Điểm GN từ DB đã tải xong (thành công hoặc lỗi) — chỉ tải phiếu sau mốc này để không chạy
  // loadData 2 lần (hard-code → DB) gây nhấp nháy cột Ký duyệt.
  const [deliveryPointsLoaded, setDeliveryPointsLoaded] = useState(false)
  const [roadSettings, setRoadSettings] = useState<DispatchRoadSettings>(() => createDefaultRoadSettings())
  const [routeModalTarget, setRouteModalTarget] = useState<{
    mode: "form" | "detail"
    rowIndex?: number
    tripLabel: string
    diemGn: string[]
    loTrinh: string[]
    canEditTrip: boolean
  } | null>(null)
  // Danh sách phiếu đã tải xong ít nhất 1 lần — trước mốc này map trạng thái ký rỗng KHÔNG có
  // nghĩa là "chưa gửi ký".
  const [entriesLoaded, setEntriesLoaded] = useState(false)
  const [planImageBusy, setPlanImageBusy] = useState<string | null>(null)

  // Views: list | detail | add | edit
  const [view, setView]           = useState<"list"|"detail"|"add"|"edit">("list")
  const [selected, setSelected]   = useState<DispatchEntry|null>(null)
  // Danh sách: phiếu đang xổ bảng chuyến (quy tắc "dòng có chi tiết con", rule 05).
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set())
  // Trang chi tiết (chuẩn 70/30 — rule 29): tab mobile + tab cột tài liệu.
  const isDesktop = useIsDesktop()
  const [detailMobileTab, setDetailMobileTab] = useState<"doc" | "info">("doc")
  const [detailDocTab, setDetailDocTab] = useState<"file" | "content" | "legacy">("file")
  const toggleExpanded = useCallback((id: string) => {
    setExpandedIds(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })
  }, [])

  // Add/Edit form
  const [formNgay, setFormNgay]         = useState(getTodayISODate())
  const [formCN, setFormCN]             = useState("PEFC CS")
  const [formDayChuyen, setFormDayChuyen] = useState("Mủ tạp")
  const [formRows, setFormRows]         = useState<DxRow[]>([emptyRow()])
  const [editId, setEditId]       = useState<string|null>(null)
  const [saving, setSaving]       = useState(false)
  const [clonedFrom, setClonedFrom] = useState<string|null>(null)   // ngày phiếu đã nhân bản
  const [recentEntries, setRecentEntries] = useState<DispatchEntry[]>([]) // gợi ý nhân bản

  // Delete
  const [delConfirm, setDelConfirm] = useState<string|null>(null)

  // KL modal, nhĂ  mĂ¡y, admin
  const [klModal, setKlModal]       = useState(false)
  const [factoryName, setFactoryName] = useState("NMCB Phước Hòa Kampong Thom")
  const [factoryCode, setFactoryCode] = useState("")
  const [factoryNameKhmer, setFactoryNameKhmer] = useState<string | null>(null)
  const [isAdmin, setIsAdmin]       = useState(false)
  const router = useRouter()
  const [makerName, setMakerName]   = useState("")
  const [importing, setImporting]   = useState(false)
  const importRef                   = useRef<HTMLInputElement>(null)
  const [requiredNotes, setRequiredNotes] = useState<string[]>([])

  // Toast
  const [toast, setToast]         = useState<string|null>(null)
  const showToast = (msg: string) => { setToast(msg); setTimeout(() => setToast(null), 3000) }

  // NH3 cấp xe Mủ nước (20261272): mặc định theo Cài đặt (30 lít) trừ phần dư mang sang của XE chưa xác nhận trả
  const [nh3Thresholds, setNh3Thresholds] = useState<ThresholdVersion[]>([])
  const [nh3Bal, setNh3Bal] = useState<Map<string, Nh3XeBalance>>(new Map())
  const [nh3Returning, setNh3Returning] = useState<string | null>(null)
  const nh3FilledRef = useRef<Set<string>>(new Set())
  const [nh3BalFor, setNh3BalFor] = useState("")
  const nh3FormActive = (view === "add" || view === "edit") && formDayChuyen === "Mủ nước"
  const nh3XeKey = (xe: string | null | undefined) => String(xe || "").trim().toUpperCase()
  const nh3Num = (v: string | null | undefined) => {
    const n = parseFloat(String(v || "").replace(",", "."))
    return Number.isFinite(n) ? n : 0
  }
  const nh3CPctOf = (r: DxRow) => nh3Num((r.nh3_c_pct || "").trim() || "5") || 5
  const nh3DefaultLit = useMemo(
    () => pickThresholdVersion(nh3Thresholds, formNgay).nh3_cap_mac_dinh_lit ?? DEFAULT_NH3_CAP_LIT,
    [nh3Thresholds, formNgay],
  )
  /** Trần NH3 (lít thực pha, theo C% dòng) cấp cho xe trong ngày = mặc định − dư mang sang chưa trả. */
  const nh3LimitLit = (xe: string, cPct: number) => {
    const du = nh3Bal.get(nh3XeKey(xe))?.du_quy10 || 0
    return Math.max(0, Math.round((nh3DefaultLit - (du * 10) / (cPct || 5)) * 100) / 100)
  }
  /** Dư mang sang (lít theo C% dòng) của xe. */
  const nh3DuLit = (xe: string, cPct: number) =>
    Math.round((((nh3Bal.get(nh3XeKey(xe))?.du_quy10 || 0) * 10) / (cPct || 5)) * 100) / 100
  /** Trần NH3 (lít) của 1 dòng: MỖI CHUYẾN tối đa mặc định (30 lít); chuyến đầu tiên của xe trong ngày trừ phần dư chưa trả. */
  const nh3RowLimit = (rows: DxRow[], idx: number) => {
    const r = rows[idx]
    const xe = nh3XeKey(r.so_xe)
    if (!xe) return nh3DefaultLit
    const first = rows.findIndex((x) => nh3XeKey(x.so_xe) === xe) === idx
    return first ? nh3LimitLit(xe, nh3CPctOf(r)) : nh3DefaultLit
  }
  const nh3XeList = useMemo(
    () => (nh3FormActive ? [...new Set(formRows.map((r) => nh3XeKey(r.so_xe)).filter(Boolean))].sort().join(",") : ""),
    [nh3FormActive, formRows],
  )
  useEffect(() => {
    if (!nh3FormActive || !factoryId || nh3Thresholds.length > 0) return
    let alive = true
    void loadThresholdVersions(factoryId).then((v) => { if (alive) setNh3Thresholds(v) })
    return () => { alive = false }
  }, [nh3FormActive, factoryId, nh3Thresholds.length])
  const reloadNh3Bal = useCallback(async () => {
    if (!nh3XeList || !formNgay) { setNh3Bal(new Map()); setNh3BalFor(""); return }
    const key = `${formNgay}#${nh3XeList}`
    setNh3Bal(await loadNh3XeBalances(formNgay, nh3XeList.split(",")))
    setNh3BalFor(key)
  }, [nh3XeList, formNgay])
  useEffect(() => { void reloadNh3Bal() }, [reloadNh3Bal])
  // Dòng MỚI (chưa lưu) chưa có NH3: tự điền trần của chuyến (chỉ sau khi đã tải xong phần dư của các xe)
  useEffect(() => {
    if (!nh3FormActive || nh3BalFor !== `${formNgay}#${nh3XeList}` || nh3Thresholds.length === 0) return
    let changed = false
    const next = formRows.map((r) => {
      const xe = nh3XeKey(r.so_xe)
      if (!xe) return r
      const key = r.uid || ""
      if (r.locked || r.row_id || !key || nh3FilledRef.current.has(key) || (r.nh3_cap || "").trim()) return r
      nh3FilledRef.current.add(key)
      const lim = nh3RowLimit(formRows, formRows.indexOf(r))
      if (lim <= 0) return r
      changed = true
      return { ...r, nh3_cap: String(Math.round(lim * 100) / 100).replace(".", ",") }
    })
    if (changed) setFormRows(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nh3FormActive, formRows, nh3Bal, nh3BalFor, nh3DefaultLit])
  const handleNh3Return = async (xe: string) => {
    setNh3Returning(xe)
    try {
      const q10 = await confirmNh3Return(xe, formNgay)
      await reloadNh3Bal()
      // Đã trả hết dư ⇒ dòng mới đầu tiên của xe được cấp đủ mặc định (trừ các dòng khác cùng xe)
      setFormRows((prev) => {
        const idx = prev.findIndex((r) => nh3XeKey(r.so_xe) === nh3XeKey(xe) && !r.locked && !r.row_id)
        if (idx < 0) return prev
        const val = nh3DefaultLit
        return prev.map((r, i) => (i === idx ? { ...r, nh3_cap: String(val).replace(".", ",") } : r))
      })
      showToast(`Đã xác nhận trả NH3 dư xe ${xe} (${q10.toLocaleString("vi-VN")} quy 10%)`)
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Không xác nhận được")
    } finally {
      setNh3Returning(null)
    }
  }

  // Deep-link `?entry=<uuid>` (QR in trên phiếu) — đọc 1 lần lúc vào trang.
  useEffect(() => {
    try {
      const id = new URLSearchParams(window.location.search).get("entry")
      if (id && DISPATCH_ENTRY_ID_RE.test(id)) setPendingEntryId(id)
    } catch { /* bỏ qua */ }
  }, [])

  useEffect(() => {
    if (!pendingEntryId || !entriesLoaded) return
    const found = entries.find(e => e.id === pendingEntryId)
    if (found) {
      setPendingEntryId(null)
      pendingRetriedRef.current = false
      setDayChuyenTab((found.day_chuyen || inferDayChuyenFromRows(found.rows)) === "Mủ nước" ? "Mủ nước" : "Mủ tạp")
      setSelected(found); setDetailDocTab("file"); setDetailMobileTab("doc"); setView("detail")
      try { window.history.replaceState(null, "", "/dashboard/dispatch") } catch { /* bỏ qua */ }
      return
    }
    // Có thể đang bị bộ lọc ngày loại ra — bỏ lọc ngày 1 lần rồi thử lại.
    if (!pendingRetriedRef.current && (filterFrom || filterTo)) {
      pendingRetriedRef.current = true
      setFilterFrom(""); setFilterTo("")
      return
    }
    setPendingEntryId(null)
    pendingRetriedRef.current = false
    showToast("Không tìm thấy phiếu điều xe từ mã QR này trong nhà máy hiện tại.")
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingEntryId, entriesLoaded, entries])

  // Quét QR phiếu điều xe đã in → mở chi tiết; mã ĐX dạng chữ → đưa vào ô tìm.
  const handleScanDecoded = (text: string) => {
    const raw = text.trim()
    setScanning(false)
    const id = raw.match(DISPATCH_ENTRY_ID_RE)?.[0]
    if (id) { pendingRetriedRef.current = false; setPendingEntryId(id); return }
    setSearch(raw)
  }

  // Ký duyệt bảng phân xe (Giai đoạn 4 — hệ thống ký số dùng chung)
  const [currentUser, setCurrentUser] = useState<SessionUser | null>(null)
  const [signingStatusByEntry, setSigningStatusByEntry] = useState<Map<string, DispatchSigningStatus>>(new Map())
  // Cờ "đã tải xong trạng thái ký lần đầu" — tránh nút Sửa/Xóa hiện ra rồi mới ẩn khi phát hiện
  // phiếu đã "Đã ký duyệt" (race condition đã báo 2026-08-31, mirror đúng cách xử lý ở Kiểm nghiệm).
  const [, setSigningStatusLoaded] = useState(false)
  // Lỗi tải trạng thái ký: GIỮ map cũ + nút thử lại, KHÔNG coi như "chưa gửi ký" — trước đây lỗi
  // bị nuốt, map rỗng → badge sai và nút PDF render bản CHƯA ký (bug báo 2026-09-26).
  const [, setSigningStatusError] = useState(false)
  const signingReqSeq = useRef(0)
  // GĐ8 — phê duyệt (Gửi duyệt / Duyệt / Trả về / Huỷ duyệt) ngay trên dòng + trang chi tiết.
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null)
  const [reasonDialog, setReasonDialog] = useState<null | { entry: DispatchEntry; mode: "return" | "unapprove" }>(null)
  const [shareBusyId, setShareBusyId] = useState<string | null>(null)

  // "Gắn bản ghi tại chỗ" — gợi ý gắn phiếu vừa lưu vào công việc KPI đang mở hôm nay
  const [kpiPrompt, setKpiPrompt] = useState<null | { recordId: string; recordLabel: string }>(null)
  const vehicleOptions = vehicles
  const driverOptions = drivers
  const handleAddRequiredNote = useCallback(async () => {
    if (!factoryId) return
    const input = window.prompt("Nhập mã nguồn gốc mới (VD: T, Tr, TM, GCTBK, TL...)")
    if (!input || !input.trim()) return
    const moTa = window.prompt(`Nhập mô tả / ý nghĩa cho mã nguồn gốc "${input.trim()}" (tùy chọn, VD: Mủ thêm)`) ?? undefined
    try {
      await createRequiredNote(supabase, factoryId, input, moTa)
      const rows = await loadRequiredNotes(supabase, factoryId)
      setRequiredNotes(rows.map((row) => row.content))
      showToast("Đã thêm mã nguồn gốc mới")
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không thêm được mã nguồn gốc")
    }
  }, [factoryId])

  const loadDeliveryPoints = useCallback(async (fid: string) => {
    try {
      // select("*") để chịu được cột doi_nho chưa tồn tại (migration chưa chạy).
      const { data, error } = await supabase
        .from("dispatch_delivery_points")
        .select("*")
        .eq("factory_id", fid)
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("ma_lo", { ascending: true })

      if (error) {
        console.error("Không tải được điểm giao nhận từ DB:", error)
        setDeliveryPoints(DIEM_GN)
        return
      }

      setDeliveryPoints(normalizeDeliveryPoints(data))
    } catch (err) {
      console.error("Không tải được điểm giao nhận từ DB:", err)
      setDeliveryPoints(DIEM_GN)
    } finally {
      setDeliveryPointsLoaded(true)
    }
  }, [])

  const loadVehicleMaster = useCallback(async (fid: string) => {
    try {
      const [vehicleRes, driverRes, assignmentRes] = await Promise.all([
        supabase.from("dispatch_vehicles").select("id, code, name, vehicle_type, is_active").eq("factory_id", fid).eq("is_active", true).order("sort_order", { ascending: true }).order("code", { ascending: true }),
        supabase.from("dispatch_drivers").select("id, code, name, is_active").eq("factory_id", fid).eq("is_active", true).order("name", { ascending: true }),
        supabase.from("dispatch_vehicle_driver_assignments").select("vehicle_id, driver_id, is_current").eq("factory_id", fid).eq("is_current", true),
      ])

      if (vehicleRes.error || driverRes.error || assignmentRes.error) throw vehicleRes.error || driverRes.error || assignmentRes.error

      const driverRows = (driverRes.data || []) as DispatchDriver[]
      const currentAssignments = (assignmentRes.data || []) as DispatchVehicleAssignment[]
      const driverMap = new Map(driverRows.map((row) => [row.id, row.name]))
      const assignmentMap = new Map(currentAssignments.map((row) => [row.vehicle_id, row.driver_id]))

      const nextVehicles: VehicleInfo[] = ((vehicleRes.data || []) as Array<{ id: string; code: string; name: string; vehicle_type: string | null }>).map((row) => ({
        key: row.id,
        ten: row.name,
        loai: row.vehicle_type || "",
        ma_hieu: row.code,
        tai_xe: driverMap.get(assignmentMap.get(row.id) || "") || "",
      }))

      setVehicles(nextVehicles.length > 0 ? nextVehicles : FALLBACK_VEHICLES)
      setDrivers(driverRows.length > 0 ? driverRows.map((row) => row.name).sort() : FALLBACK_DRIVERS)
    } catch (error) {
      console.error("Khong tai duoc master xe/tai xe:", error)
      setVehicles(FALLBACK_VEHICLES)
      setDrivers(FALLBACK_DRIVERS)
    }
  }, [])

  const loadNoteOptions = useCallback(async (fid: string) => {
    try {
      const rows = await loadRequiredNotes(supabase, fid)
      setRequiredNotes(rows.map((row) => row.content))
    } catch {
      setRequiredNotes([])
    }
  }, [])

  const resolveLoThuHoach = useCallback(
    (diemGn: string[], phien: string[], stopsDetail?: Array<{ diem: string; phien: string[] }> | null, points = deliveryPoints) => {
      return buildLoThuHoachFromPoints(diemGn, phien, points, stopsDetail ?? undefined)
    },
    [deliveryPoints]
  )

  const resolveAllowedDoi = useCallback((diemGn: string[]) => {
    return getAllowedDoiFromPoints(deliveryPoints, diemGn)
  }, [deliveryPoints])

  const deliveryPointLabels = Object.fromEntries(
    deliveryPoints.map((point) => [point.ma_lo, `${point.ma_lo} - Đội ${point.doi}${point.doi_nho ? ` · ${point.doi_nho}` : ""}`]),
  )

  const resolveSoKm = useCallback((stops: string[]) => {
    return calcManhattanKmFromPoints(stops, deliveryPoints, FACTORY_LAT, FACTORY_LNG, roadSettings.roadConfig)
  }, [deliveryPoints, roadSettings.roadConfig])

  const handleSaveRoadSettings = useCallback(async (nextSettings: DispatchRoadSettings, toastMsg?: string) => {
    setRoadSettings(nextSettings)
    if (factoryId) {
      const res = await saveDispatchRoadSettings(supabase, factoryId, nextSettings, currentUser?.id)
      // Tự tính lại km cho các dòng chưa khóa trên form khi mạng đường thay đổi
      setFormRows((prev) =>
        prev.map((r) => {
          if (r.locked) return r
          const stops = r.lo_trinh.length > 0 ? r.lo_trinh : (r.diem_gn || [])
          if (stops.length === 0) return r
          return {
            ...r,
            so_km: calcManhattanKmFromPoints(stops, deliveryPoints, FACTORY_LAT, FACTORY_LNG, nextSettings.roadConfig),
          }
        }),
      )
      showToast(
        toastMsg
          ? (res.savedToDb ? toastMsg : `${toastMsg} (lưu tạm trình duyệt)`)
          : (res.savedToDb ? "Đã lưu cấu hình lộ trình" : "Đã lưu tạm cấu hình trên trình duyệt"),
      )
    }
  }, [currentUser?.id, deliveryPoints, factoryId])

  // Load
  const loadData = useCallback(async (fid: string, points = deliveryPoints) => {
    setLoading(true)
    try {
      const q = supabase.from("dispatch_entries")
        .select("*")
        .eq("factory_id", fid)
        .order("ngay", { ascending: false })
      const { data } = await q
      const raw = ((data || []) as DispatchEntry[]).filter((entry) =>
        isDateInRange(entry.ngay, filterFrom, filterTo),
      )

      const rehydrated = raw.map(e => ({
      ...e,
      day_chuyen: e.day_chuyen || inferDayChuyenFromRows(e.rows),
      rows: (e.rows || []).map(r => ({
        ...r,
        day_chuyen: r.day_chuyen || e.day_chuyen || inferDayChuyenFromRows(e.rows),
        lo_thu_hoach: r.lo_thu_hoach?.length
          ? r.lo_thu_hoach
          : resolveLoThuHoach(r.diem_gn || [], r.phien || [], r.stops_detail, points)
      }))
    }))

    // Sort by ISO date desc, then created_at desc (handles mixed DD/MM/YYYY & YYYY-MM-DD)
    rehydrated.sort((a, b) => {
      const da = toISO(a.ngay), db = toISO(b.ngay)
      if (da !== db) return da > db ? -1 : 1
      return (b.created_at || "") > (a.created_at || "") ? 1 : -1
    })

      const byDate: Record<string, DispatchEntry[]> = {}
      for (const e of rehydrated) { const k = toISO(e.ngay); if (!byDate[k]) byDate[k] = []; byDate[k].push(e) }
      const withCode = rehydrated.map(e => {
        const key = toISO(e.ngay)
        const group = [...(byDate[key] || [])].sort((a, b) => (a.created_at || "").localeCompare(b.created_at || ""))
        const seq = group.findIndex(x => x.id === e.id) + 1
        const d = new Date(key)
        const dd = String(d.getDate()).padStart(2,"0")
        const mm = String(d.getMonth()+1).padStart(2,"0")
        const yy = String(d.getFullYear()).slice(-2)
        return { ...e, ma_dx: `DX-${dd}${mm}${yy}/${seq}` }
      })
      setEntries(withCode)
      setEntriesLoaded(true)
      return withCode as DispatchEntry[]
    } finally {
      setLoading(false)
    }
  }, [deliveryPoints, filterFrom, filterTo, resolveLoThuHoach])

  // Bootstrap: chỉ chạy 1 lần để lấy factoryId, không có loadData trong deps
  useEffect(() => {
    const bootstrap = async () => {
      const cachedUser = JSON.parse(localStorage.getItem("erp_user") || "null") as SessionUser | null
      if (!hasPermission(cachedUser, "dispatch.view")) {
        setLoading(false)
        window.location.replace("/dashboard")
        return
      }
      setCurrentUser(cachedUser)
      const fid = await getActiveFactoryId()
      if (!fid) { setLoading(false); return }
      setFactoryId(fid)
      // Factory name + code + isAdmin
      supabase.from("factories").select("*").eq("id", fid).single().then(({ data: f }) => {
        if (f) {
          const fd = f as Record<string, unknown>
          setFactoryName((fd.ten as string) || (fd.name as string) || "NMCB Phước Hòa Kampong Thom")
          setFactoryCode((fd.code as string) || "")
          setFactoryNameKhmer(typeof fd.ten_khmer === "string" && fd.ten_khmer.trim() ? fd.ten_khmer.trim() : null)
        }
      })
      const u = JSON.parse(localStorage.getItem("erp_user") || "{}")
      setIsAdmin(u.role === "admin")
      setMakerName(
        u.full_name ||
        u.name ||
        u.ten ||
        u.display_name ||
        u.email ||
        u.username ||
        ""
      )
    }
    void bootstrap()
  }, [])

  // Reload khi factoryId hoặc filter thay đổi
  useEffect(() => {
    if (!factoryId) return
    void loadDeliveryPoints(factoryId)
  }, [factoryId, loadDeliveryPoints])

  useEffect(() => {
    if (!factoryId) return
    void loadVehicleMaster(factoryId)
  }, [factoryId, loadVehicleMaster])

  useEffect(() => {
    if (!factoryId) return
    void loadNoteOptions(factoryId)
  }, [factoryId, loadNoteOptions])

  useEffect(() => {
    if (!factoryId) return
    void loadDispatchRoadSettings(supabase, factoryId).then(setRoadSettings)
  }, [factoryId])

  useEffect(() => {
    if (!factoryId || !deliveryPointsLoaded) return
    void loadData(factoryId, deliveryPoints)
  }, [deliveryPoints, deliveryPointsLoaded, factoryId, loadData])

  // Ký duyệt bảng phân xe — tải trạng thái yeu_cau_ky cho các phiếu đang hiển thị. Gửi id qua
  // POST body (danh sách dài không vỡ URL); lỗi thì giữ dữ liệu cũ + báo "Thử lại"; bỏ qua
  // response về muộn của lần gọi trước.
  const loadSigningStatus = useCallback(async (fid: string, entryIds: string[]) => {
    const seq = ++signingReqSeq.current
    if (!entryIds.length) {
      setSigningStatusByEntry(new Map())
      setSigningStatusError(false)
      setSigningStatusLoaded(true)
      return
    }
    try {
      const rows = await fetchSigningStatusList<DispatchSigningStatus>(
        "/api/dispatch/signing-status",
        { factoryId: fid, entryIds },
      )
      if (seq !== signingReqSeq.current) return
      setSigningStatusByEntry(new Map(rows.map((r) => [r.entryId, r])))
      setSigningStatusError(false)
    } catch {
      if (seq !== signingReqSeq.current) return
      setSigningStatusError(true)
    } finally {
      if (seq === signingReqSeq.current) setSigningStatusLoaded(true)
    }
  }, [])

  // Khóa ổn định theo tập id phiếu: loadData tạo mảng entries mới mỗi lần nhưng id không đổi →
  // không gọi lại API trạng thái ký (trước đây gây nhấp nháy cột Ký duyệt).
  const entryIdsKey = useMemo(() => entries.map((e) => e.id).sort().join(","), [entries])
  useEffect(() => {
    if (!factoryId || !entriesLoaded) return
    void loadSigningStatus(factoryId, entryIdsKey ? entryIdsKey.split(",") : [])
  }, [factoryId, entryIdsKey, entriesLoaded, loadSigningStatus])
  const filterRowsByActiveFilters = useCallback((rows: DxRow[] = []) => {
    return rows.filter((row) => {
      if (!matchesNoteFilterMulti(row.ghi_chu, filterGhiChu)) return false
      if (filterLoai.length === 0) return true
      const flags = getTripMaterialFlags(row)
      return filterLoai.some((material) => flags[material as keyof typeof flags])
    })
  }, [filterGhiChu, filterLoai])

  const entryLine = (e: DispatchEntry): "Mủ tạp" | "Mủ nước" =>
    (e.day_chuyen || inferDayChuyenFromRows(e.rows)) === "Mủ nước" ? "Mủ nước" : "Mủ tạp"

  const muTapCount = entries.filter((e) => entryLine(e) === "Mủ tạp").length
  const muNuocCount = entries.filter((e) => entryLine(e) === "Mủ nước").length
  const lineEntries = entries.filter((e) => entryLine(e) === dayChuyenTab)
  const materialFilterOptions = dayChuyenTab === "Mủ nước"
    ? (["Mủ nước"] as const)
    : DISPATCH_MATERIAL_OPTIONS.filter((m) => m !== "Mủ nước")

  const exportableEntries = filterGhiChu.length > 0 || filterLoai.length > 0
    ? lineEntries
      .map((entry) => ({
        ...entry,
        rows: filterRowsByActiveFilters(entry.rows || []),
      }))
      .filter((entry) => (entry.rows?.length || 0) > 0)
    : lineEntries

  // Filtered
  const filtered = lineEntries.filter(e =>
    (
      !search || e.ngay?.includes(search) ||
      (e.ma_dx || "").toLowerCase().includes(search.toLowerCase()) ||
      e.rows?.some(r => r.so_xe?.toLowerCase().includes(search.toLowerCase()) ||
        r.tai_xe?.toLowerCase().includes(search.toLowerCase()))
    ) &&
    (
      e.rows?.some(r => filterRowsByActiveFilters([r]).length > 0)
    )
  )

  // Stats
  const stats = {
    total: exportableEntries.length,
    totalXe: exportableEntries.reduce((s,e) => s + (e.rows?.length||0), 0),
    totalKg: exportableEntries.reduce((s,e) =>
      s + (e.rows||[]).reduce((ss,r) => ss + getDispatchRowDry(r), 0), 0),
  }
  const analytics = buildDispatchAnalytics(exportableEntries, deliveryPoints, {
    dois: statsDoi,
    doiNhos: statsDoiNho,
    vehicles: statsVehicle,
    note: filterGhiChu,
    materials: filterLoai,
  })
  const dispatchFreshBreakdown = formatDispatchMaterialBreakdown({
    mn: analytics.totals.mnTuoi,
    ct: analytics.totals.ctTuoi,
    dct: analytics.totals.dctTuoi,
    dkt: analytics.totals.dktTuoi,
    dt: analytics.totals.dtTuoi,
  })
  const dispatchDryBreakdown = formatDispatchMaterialBreakdown({
    mn: analytics.totals.mnKho,
    ct: analytics.totals.ctKho,
    dct: analytics.totals.dctKho,
    dkt: analytics.totals.dktKho,
    dt: analytics.totals.dtKho,
  })
  const doiOptions = [...new Set(exportableEntries.flatMap(entry => (entry.rows || []).flatMap(row => getTripDois(row, deliveryPoints))))].sort((a, b) => a - b)
  const doiOptionStrings = doiOptions.map(String)
  const doiLabels = Object.fromEntries(doiOptions.map(d => [String(d), `Đội ${d}`]))
  // Đội nhỏ: lấy từ điểm GN, lọc theo đội lớn đã chọn; thêm "Chưa gán" nếu có điểm chưa gán.
  const doiNhoOptions = (() => {
    const selectedDois = statsDoi.map(Number)
    const inScope = deliveryPoints.filter(p => selectedDois.length === 0 || selectedDois.includes(p.doi))
    const values = [...new Set(inScope.map(p => p.doi_nho).filter((v): v is string => !!v))].sort(compareDoiNho)
    if (inScope.some(p => !p.doi_nho)) values.push(DOI_NHO_UNASSIGNED)
    return values
  })()
  const doiNhoLabels: Record<string, string> = { [DOI_NHO_UNASSIGNED]: "Chưa gán đội nhỏ" }
  const statVehicleOptions = [...new Set(exportableEntries.flatMap(entry => (entry.rows || []).map(row => row.so_xe).filter(Boolean)))].sort((a, b) => a.localeCompare(b))

  const exportStatsPdf = async (mode: "all" | "doi" | "vehicle") => {
    try {
      if (analytics.trips.length === 0) {
        showToast("Kh\u00f4ng c\u00f3 d\u1eef li\u1ec7u \u0111\u1ec3 xu\u1ea5t PDF")
        return
      }
      await downloadDispatchStatsPdf({
        analytics,
        factoryName,
        from: filterFrom,
        to: filterTo,
        mode,
        selectedDois: statsDoi,
        selectedDoiNhos: statsDoiNho,
        selectedVehicles: statsVehicle,
        selectedNote: filterGhiChu,
        makerName,
      })
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không tạo được PDF thống kê")
    }
  }

  // Đổi đội lớn → tự bỏ các đội nhỏ không còn thuộc đội lớn đã chọn.
  const handleStatsDoiChange = (next: string[]) => {
    setStatsDoi(next)
    if (next.length === 0) return
    const dois = next.map(Number)
    setStatsDoiNho(prev => prev.filter(v => v === DOI_NHO_UNASSIGNED || dois.includes(doiOfDoiNho(v) ?? -1)))
  }

  // Ảnh "Phiếu điều xe" bản kế hoạch (gửi tài xế) — vẽ Canvas, chia sẻ/tải PNG.
  const exportPlanImage = async (busyKey: string, ngay: string, rows: DxRow[], dayChuyen?: string | null) => {
    if (planImageBusy) return
    if (!rows.some(r => r.so_xe)) {
      showToast("Phiếu chưa có xe nào để xuất ảnh")
      return
    }
    setPlanImageBusy(busyKey)
    try {
      const blob = await renderDispatchPlanImage({
        ngay,
        rows,
        points: deliveryPoints,
        factoryName,
        factoryNameKhmer,
        dayChuyen: dayChuyen || "Mủ tạp",
      })
      const iso = toISO(ngay)
      const lineSlug = (dayChuyen || "Mủ tạp") === "Mủ nước" ? "mu-nuoc" : "mu-tap"
      await shareDispatchPlanImage(blob, `phieu-dieu-xe-${lineSlug}-${iso}.png`)
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không tạo được ảnh phiếu điều xe")
    } finally {
      setPlanImageBusy(null)
    }
  }

  // Đổi thứ tự 1 điểm trong lộ trình (km tự tính lại qua updateRow).
  const moveLoTrinh = (idx: number, pos: number, dir: -1 | 1) => {
    const current = formRows[idx]?.lo_trinh || []
    const target = pos + dir
    if (target < 0 || target >= current.length) return
    const next = [...current]
    ;[next[pos], next[target]] = [next[target], next[pos]]
    updateRow(idx, "lo_trinh", next)
  }

  const exportTripPdf = async (entry: DispatchEntry, row: DxRow) => {
    try {
      const tripSummary = buildDispatchAnalytics([{ ...entry, rows: [row] }], deliveryPoints).trips[0]
      if (!tripSummary) throw new Error("Không có dữ liệu chuyến")
      await downloadDispatchTripPdf({
        ...row,
        entryId: entry.id,
        maDx: entry.ma_dx,
        ngay: entry.ngay,
        dayChuyen: entry.day_chuyen,
        chungNhan: entry.chung_nhan,
        dois: getTripDois(row, deliveryPoints),
        totalTuoi: tripSummary.totalTuoi,
        totalKho: tripSummary.totalKho,
        totalKm: Number(row.so_km) || 0,
      }, factoryName, makerName)
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không tạo được PDF chuyến")
    }
  }

  // Phiếu ĐÃ DUYỆT ⇒ bản cứng bất biến (toàn bộ chuyến, không theo bộ lọc) có dấu duyệt + link xác thực
  // (migration 20261249). Chưa duyệt ⇒ dựng sống như cũ.
  const resolveEntryPdf = async (entry: DispatchEntry): Promise<Uint8Array> => {
    const dayAnalytics = buildDispatchAnalytics([entry], deliveryPoints, {})
    if (dayAnalytics.trips.length === 0) throw new Error("Phiếu chưa có chuyến để dựng PDF")
    const local = approvalOf(entry)
    const build = (approval: ApprovalStamp | null, verifyToken: string | null) =>
      buildDispatchEntryDraftPdfBytes({ entry, trips: dayAnalytics.trips, factoryName, approval, verifyToken })
    if (!factoryId || !local) return build(local, null)
    const res = await resolveApprovedPdf({
      factoryId,
      loai: "dispatch",
      nguonId: entry.id,
      fileName: dispatchEntryPdfFileName(entry),
      localEvents: [{ kind: "duyet", ten: local.ten, luc: local.luc }],
      build: (events, verifyToken) => build(duyetStampOf(events), verifyToken),
    })
    if (res.warning) showToast(res.warning)
    return res.bytes
  }

  // PDF
  const exportEntryPdf = async (entry: DispatchEntry) => {
    try {
      if (approvalOf(entry)) {
        downloadPdfBytes(await resolveEntryPdf(entry), dispatchEntryPdfFileName(entry))
        return
      }
      const exportEntry = {
        ...entry,
        rows: filterRowsByActiveFilters(entry.rows || []),
      }
      const dayAnalytics = buildDispatchAnalytics([exportEntry], deliveryPoints, {
        note: filterGhiChu,
        materials: filterLoai,
      })
      if (dayAnalytics.trips.length === 0) {
        showToast("Không có dữ liệu để xuất PDF")
        return
      }
      await downloadDispatchEntryPdf({
        entry: exportEntry,
        trips: dayAnalytics.trips,
        factoryName,
        approval: approvalOf(entry),
      })
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không tạo được PDF ngày")
    }
  }

  // GĐ8 — chia sẻ phiếu ngày dưới dạng ẢNH PNG (toàn bộ chuyến, có dấu duyệt nếu đã duyệt).
  const shareEntryImage = async (entry: DispatchEntry) => {
    setShareBusyId(entry.id)
    try {
      const dayAnalytics = buildDispatchAnalytics([entry], deliveryPoints, {})
      if (dayAnalytics.trips.length === 0) { showToast("Phiếu chưa có chuyến để chia sẻ"); return }
      const doc = approvalOf(entry)
        ? new Blob([(await resolveEntryPdf(entry)).slice()], { type: "application/pdf" })
        : await buildDispatchEntryPdfDoc({ entry, trips: dayAnalytics.trips, factoryName, approval: null })
      await shareReportImages([{ doc, fileName: dispatchEntryPdfFileName(entry) }])
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không tạo được ảnh phiếu")
    } finally {
      setShareBusyId(null)
    }
  }

  // GĐ8 — gọi RPC phê duyệt rồi tải lại danh sách (cập nhật luôn phiếu đang mở ở trang chi tiết).
  const runApproval = async (
    entry: DispatchEntry,
    action: "submit" | "approve" | "return" | "unapprove",
    lyDo?: string,
  ): Promise<boolean> => {
    if (!factoryId) return false
    setApprovalBusyId(entry.id)
    try {
      const { error } =
        action === "submit" ? await supabase.rpc("dispatch_submit_approval", { p_entry_id: entry.id })
        : action === "unapprove" ? await supabase.rpc("dispatch_unapprove", { p_entry_id: entry.id, p_ly_do: lyDo || "" })
        : await supabase.rpc("dispatch_review", { p_entry_id: entry.id, p_action: action, p_ly_do: lyDo ?? null })
      if (error) { showToast(error.message); return false }
      showToast(
        action === "submit" ? "Đã gửi duyệt phiếu điều xe"
        : action === "approve" ? "Đã duyệt phiếu điều xe"
        : action === "return" ? "Đã trả về phiếu điều xe"
        : "Đã huỷ duyệt — phiếu về Nháp",
      )
      const updated = await loadData(factoryId)
      if (updated) setSelected((cur) => (cur && cur.id === entry.id ? updated.find((e) => e.id === entry.id) ?? cur : cur))
      return true
    } finally {
      setApprovalBusyId(null)
    }
  }

  // Helper: clone rows template — copy xe/tài xế/điểm GN, xóa toàn bộ KL
  const cloneRowsTemplate = (rows: DxRow[]) =>
    rows.map(r => ({
      ...r,
      uid: `r_${Date.now()}_${Math.random().toString(36).slice(2,6)}`,
      row_id: undefined,
      kl_ct: "", drc_c: "", kl_ck: "",
      kl_dct: "", drc_dc: "", kl_dck: "",
      kl_dkt: "", drc_dk: "", kl_dkk: "",
      kl_dt: "", kl_dk: "",
      kl_mn: "", drc_mn: "", kl_mnk: "",
      // NH3 cấp tính lại theo dư mang sang của ngày mới (tự điền)
      nh3_cap: "",
      ghi_chu: "",
      ghi_chu_tu_do: "",
      locked: false, _warn: undefined,
    }))

  // Xóa tất cả số xe và tài xế, giữ nguyên tuyến đường
  const clearAllVehicles = useCallback(() => {
    setFormRows(rows => rows.map(r => ({ ...r, so_xe: "", tai_xe: "", chuyen: 0 })))
  }, [])

  // Toggle giữa chế độ phiên chung và phiên riêng từng điểm
  const toggleStopsDetailMode = useCallback((idx: number) => {
    setFormRows(rows => rows.map((r, i) => {
      if (i !== idx) return r
      if (r.stops_detail) {
        const allPhien = [...new Set(r.stops_detail.flatMap(s => s.phien))]
        const next = { ...r, stops_detail: null as (typeof r.stops_detail | null), phien: allPhien }
        next.lo_thu_hoach = resolveLoThuHoach(next.diem_gn, next.phien, null)
        return next
      } else {
        const stops_detail = r.diem_gn.map(dgn => ({ diem: dgn, phien: r.phien }))
        const next = { ...r, stops_detail }
        next.lo_thu_hoach = resolveLoThuHoach(next.diem_gn, next.phien, stops_detail)
        return next
      }
    }))
  }, [resolveLoThuHoach])

  // Cập nhật phiên riêng cho một điểm cụ thể
  const updateStopPhien = useCallback((idx: number, diem: string, phien: string[]) => {
    setFormRows(rows => rows.map((r, i) => {
      if (i !== idx) return r
      const stops_detail = (r.stops_detail || r.diem_gn.map(d => ({ diem: d, phien: r.phien })))
        .map(s => s.diem === diem ? { ...s, phien } : s)
      const next = { ...r, stops_detail }
      next.lo_thu_hoach = resolveLoThuHoach(next.diem_gn, next.phien, stops_detail)
      return next
    }))
  }, [resolveLoThuHoach])

  // Open Add — luôn lấy phiếu gần nhất CÙNG DÂY CHUYỀN từ DB (bỏ qua filter ngày đang active)
  const openAdd = async () => {
    let recentFromDb: DispatchEntry[] = []
    if (factoryId) {
      const { data } = await supabase
        .from("dispatch_entries")
        .select("*")
        .eq("factory_id", factoryId)
        .order("created_at", { ascending: false })
        .limit(20)
      if (data?.length) {
        recentFromDb = (data as DispatchEntry[])
          .map(e => ({
            ...e,
            day_chuyen: e.day_chuyen || inferDayChuyenFromRows(e.rows),
          }))
          .filter(e => (e.day_chuyen === "Mủ nước" ? "Mủ nước" : "Mủ tạp") === dayChuyenTab)
      }
    }
    recentFromDb.sort((a, b) => toISO(b.ngay).localeCompare(toISO(a.ngay)))
    setRecentEntries([])

    const latest = recentFromDb[0]
    const today = new Date().toISOString().slice(0, 10)
    const maxDate = latest ? toISO(latest.ngay) : today
    const nextDay = new Date(maxDate)
    nextDay.setDate(nextDay.getDate() + 1)
    setFormNgay(nextDay.toISOString().slice(0, 10))

    if (latest?.rows?.length) {
      setFormRows(cloneRowsTemplate(latest.rows))
      setClonedFrom(toISO(latest.ngay))
    } else {
      setFormRows([emptyRow()])
      setClonedFrom(null)
    }
    setFormCN("PEFC CS")
    setFormDayChuyen(dayChuyenTab)
    setEditId(null)
    setView("add")
  }

  const openAddBlank = () => {
    setFormNgay(getFactoryTomorrowISO())
    setFormRows([emptyRow()])
    setClonedFrom(null)
    setRecentEntries([])
    setFormCN("PEFC CS")
    setFormDayChuyen(dayChuyenTab)
    setEditId(null)
    setView("add")
  }

  // Nhân bản từ phiếu cụ thể (nút Copy trong danh sách hoặc gợi ý)
  const openClone = (entry: DispatchEntry) => {
    setFormNgay(getFactoryTomorrowISO())
    setFormCN(entry.chung_nhan || "PEFC CS")
    setFormDayChuyen(entry.day_chuyen || inferDayChuyenFromRows(entry.rows))
    setFormRows(entry.rows?.length ? cloneRowsTemplate(entry.rows) : [emptyRow()])
    setClonedFrom(toISO(entry.ngay))
    setRecentEntries([])
    setEditId(null)
    setView("add")
  }

  // Đánh lại số "chuyến" tuần tự (1,2,3...) cho tất cả các dòng cùng so_xe,
  // giữ nguyên thứ tự xuất hiện trong mảng. Dòng chưa chọn xe (so_xe rỗng) không đổi.
  const renumberChuyenForVehicle = (rows: DxRow[], so_xe: string): DxRow[] => {
    if (!so_xe) return rows
    const total = rows.filter(r => r.so_xe === so_xe).length
    let seq = 0
    return rows.map(r => {
      if (r.so_xe !== so_xe) return r
      seq += 1
      return {
        ...r,
        chuyen: seq,
        _warn: total >= 3 ? `Xe ${so_xe} đã có ${total - 1} chuyến trong ngày này!` : undefined,
      }
    })
  }

  // Nhân bản 1 dòng xe trong form — chẳn ngay sau dòng nguồn, xóa KL
  const cloneRow = (idx: number) => {
    const src = formRows[idx]
    const cloned: DxRow = {
      ...src,
      uid: `r_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      row_id: undefined,
      kl_ct: "", drc_c: "", kl_ck: "",
      kl_dct: "", drc_dc: "", kl_dck: "",
      kl_dkt: "", drc_dk: "", kl_dkk: "",
      kl_dt: "", kl_dk: "",
      kl_mn: "", drc_mn: "", kl_mnk: "",
      nh3_cap: "",
      ghi_chu: "",
      ghi_chu_tu_do: "",
      locked: false, _warn: undefined,
    }
    setFormRows(r => {
      const inserted = [
        ...r.slice(0, idx + 1),
        cloned,
        ...r.slice(idx + 1),
      ]
      return renumberChuyenForVehicle(inserted, cloned.so_xe)
    })
  }

  // Xóa 1 dòng xe trong form — đánh lại số "chuyến" cho các dòng còn lại cùng xe
  const removeRow = (idx: number) => {
    setFormRows(r => {
      const removed = r[idx]
      const rest = r.filter((_, i) => i !== idx)
      return renumberChuyenForVehicle(rest, removed.so_xe)
    })
  }

  // Open Edit
  const openEdit = (entry: DispatchEntry) => {
    setEditId(entry.id)
    setFormNgay(entry.ngay ? toISO(entry.ngay) : new Date().toISOString().slice(0,10))
    setFormCN(entry.chung_nhan || "PEFC CS")
    setFormDayChuyen(entry.day_chuyen || inferDayChuyenFromRows(entry.rows))
    setFormRows(entry.rows?.length ? entry.rows.map(r => ({ ...r })) : [emptyRow()])
    setClonedFrom(null)
    setRecentEntries([])
    setView("edit")
  }

  // Save (add or edit)
  const handleSave = async () => {
    if (!factoryId) return
    const editingEntry = editId ? entries.find((e) => e.id === editId) : undefined
    if (editingEntry && currentUser?.role !== "admin" && editingEntry.trang_thai_duyet === "da_duyet") {
      showToast("Phiếu này đã duyệt — chỉ admin được sửa (Huỷ duyệt trước)")
      return
    }
    if (formDayChuyen === "Mủ nước") {
      for (let i = 0; i < formRows.length; i++) {
        const r = formRows[i]
        const xe = nh3XeKey(r.so_xe)
        if (!xe || r.locked) continue
        const cap = nh3Num(r.nh3_cap)
        const lim = nh3RowLimit(formRows, i)
        if (cap > lim + 0.001) {
          const du = nh3DuLit(xe, nh3CPctOf(r))
          const first = formRows.findIndex((x) => nh3XeKey(x.so_xe) === xe) === i
          showToast(`Xe ${xe} chuyến ${r.chuyen}: NH3 cấp ${cap.toLocaleString("vi-VN")} lít vượt tối đa ${lim.toLocaleString("vi-VN")} lít${first && du > 0 ? ` (còn dư ${du.toLocaleString("vi-VN")} lít chưa trả — bấm "Đã trả" nếu xe đã trả)` : ""}`)
          return
        }
      }
    }
    setSaving(true)
    const autoSwitchedThuMua = isPureThuMuaDispatchRows(formRows) && formCN !== "Không"
    const effectiveCN = autoSwitchedThuMua ? "Không" : formCN
    try {
      const payload = {
        factory_id: factoryId,
        ngay: formNgay,
        chung_nhan: effectiveCN,
        day_chuyen: formDayChuyen,
        rows: formRows.map((r,i) => ({
          ...r,
          xu_ly: r.xu_ly || "Xé",
          doi: resolveAllowedDoi(r.diem_gn || []),
          uid: r.uid || `r_${i}_${Date.now()}`,
          _date: formNgay,
          day_chuyen: formDayChuyen,
        })),
      }
      const payloadRows = payload.rows
      void payloadRows
      if (editId) {
        const { error } = await supabase
          .from("dispatch_entries")
          .update({
            factory_id: factoryId,
            ngay: formNgay,
            chung_nhan: effectiveCN,
            day_chuyen: formDayChuyen,
            updated_at: new Date().toISOString(),
          })
          .eq("id", editId)
        if (error) { showToast(error.message); return }
        // Sửa phiếu đang chờ duyệt ⇒ về Nháp, phải gửi duyệt lại.
        if (editingEntry?.trang_thai_duyet === "cho_duyet") {
          await supabase.rpc("dispatch_back_to_draft", { p_entry_id: editId })
        }
        await replaceDispatchEntryRows(supabase, {
          dispatchEntryId: editId,
          ngay: formNgay,
          dayChuyen: formDayChuyen,
          rows: formRows.map((r,i) => ({
            ...r,
            xu_ly: r.xu_ly || "Xé",
            doi: resolveAllowedDoi(r.diem_gn || []),
            uid: r.uid || `r_${i}_${Date.now()}`,
            _date: formNgay,
            day_chuyen: formDayChuyen,
            ...(formDayChuyen === "Mủ nước" && (r.nh3_cap || "").trim() && !(r.nh3_c_pct || "").trim() ? { nh3_c_pct: "5" } : {}),
          })),
          deliveryPoints,
        })
        if (autoSwitchedThuMua) setFormCN("Không")
        showToast(
          autoSwitchedThuMua
            ? "Đã lưu bảng phân xe (tự chuyển Chứng nhận sang 'Không' cho phiếu Thu mua)"
            : "Đã cập nhật bảng phân xe",
        )
      } else {
        const { data: inserted, error } = await supabase
          .from("dispatch_entries")
          .insert({
            factory_id: factoryId,
            ngay: formNgay,
            chung_nhan: effectiveCN,
            day_chuyen: formDayChuyen,
            created_by: currentUser?.id ?? null,
          })
          .select("id")
          .single()
        if (error) { showToast(error.message); return }
        await replaceDispatchEntryRows(supabase, {
          dispatchEntryId: inserted.id,
          ngay: formNgay,
          dayChuyen: formDayChuyen,
          rows: formRows.map((r,i) => ({
            ...r,
            xu_ly: r.xu_ly || "Xé",
            doi: resolveAllowedDoi(r.diem_gn || []),
            uid: r.uid || `r_${i}_${Date.now()}`,
            _date: formNgay,
            day_chuyen: formDayChuyen,
            ...(formDayChuyen === "Mủ nước" && (r.nh3_cap || "").trim() && !(r.nh3_c_pct || "").trim() ? { nh3_c_pct: "5" } : {}),
          })),
          deliveryPoints,
        })
        if (autoSwitchedThuMua) setFormCN("Không")
        showToast(
          autoSwitchedThuMua
            ? "Đã lưu bảng phân xe (tự chuyển Chứng nhận sang 'Không' cho phiếu Thu mua)"
            : "Đã thêm bảng phân xe mới",
        )
        setKpiPrompt({
          recordId: inserted.id,
          recordLabel: `Bảng phân xe ngày ${formatDateDisplay(formNgay) || formNgay}`,
        })
      }
      setDayChuyenTab(formDayChuyen === "Mủ nước" ? "Mủ nước" : "Mủ tạp")
      setView("list")
      setEditId(null)
      setFormRows([emptyRow()])
      void loadData(factoryId)
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lỗi không xác định")
    } finally {
      setSaving(false)
    }
  }

  // Delete
  const handleDelete = async (id: string) => {
    if (!factoryId) return
    if (currentUser?.role !== "admin" && entries.find((e) => e.id === id)?.trang_thai_duyet === "da_duyet") {
      showToast("Phiếu này đã duyệt — chỉ admin được xóa (Huỷ duyệt trước)")
      return
    }
    const { error } = await supabase.from("dispatch_entries").delete().eq("id", id)
    if (error) { showToast(`Không xóa được: ${error.message}`); return }
    setDelConfirm(null)
    if (selected?.id === id) { setSelected(null); setView("list") }
    showToast("Đã xóa bảng phân xe")
    void loadData(factoryId)
  }

  // Update row field with auto-calc
  const updateRow = (idx: number, field: keyof DxRow, val: unknown) => {
    setFormRows(prev => prev.map((r, i) => {
      if (i !== idx) return r
      const next = { ...r, [field]: val }

      // Auto-fill tài xế + auto-assign chuyến khi chọn xe
      if (field === "so_xe") {
        const v = vehicleOptions.find(x => x.ma_hieu === val)
        if (v) next.tai_xe = v.tai_xe
        if (val) {
          const sameXe = prev.filter((r2, i2) => i2 !== idx && r2.so_xe === val)
          next.chuyen = sameXe.length + 1
          next._warn = sameXe.length >= 2 ? `Xe ${val} đã có ${sameXe.length} chuyến trong ngày này!` : undefined
        }
      }

      // Auto-calc KL khĂ´: [kl_field, drc_field, result_field]
      for (const [kf, df, rf] of [
        ["kl_ct",  "drc_c",  "kl_ck" ],
        ["kl_dct", "drc_dc", "kl_dck"],
        ["kl_dkt", "drc_dk", "kl_dkk"],
        ["kl_dt",  "drc_d",  "kl_dk" ],
        ["kl_mn",  "drc_mn", "kl_mnk"],
      ] as [keyof DxRow, keyof DxRow, keyof DxRow][]) {
        if (field === kf || field === df) {
          ;(next as unknown as Record<string, string>)[rf] = autoCalcKLK(
            (field === kf ? val : next[kf]) as string,
            (field === df ? val : next[df]) as string,
          )
        }
      }

      // Khi Điểm GN thay đổi: lọc lộ trình theo đội & tự áp dụng lộ trình mẫu đã lưu (nếu có)
      if (field === "diem_gn") {
        const nextDiem = val as string[]
        const allowed = resolveAllowedDoi(nextDiem)
        next.doi = allowed
        const savedTpl = nextDiem.length > 0 ? roadSettings.routeTemplates[routeTemplateKey(nextDiem)] : undefined
        if (savedTpl && savedTpl.loTrinh.length > 0) {
          next.lo_trinh = [...savedTpl.loTrinh]
        } else if (allowed.length > 0) {
          next.lo_trinh = next.lo_trinh.filter(lt => {
            const d = deliveryPoints.find(g => g.ma_lo === lt)
            return d && allowed.includes(d.doi)
          })
        }
      }

      // Auto-calc khoảng cách đường xe tải thực tế (cột lộ trình quy định thứ tự xe đi trước/sau)
      if (field === "lo_trinh" || field === "diem_gn") {
        const stops = field === "lo_trinh" ? val as string[] : next.lo_trinh
        next.so_km = resolveSoKm(stops.length > 0 ? stops : (next.diem_gn || []))
      }

      if (field === "phien" || field === "diem_gn") {
        // Khi đổi diem_gn, cập nhật stops_detail để khớp với danh sách điểm mới
        if (field === "diem_gn") {
          const newDiem = val as string[]
          if (next.stops_detail) {
            // Giữ lại entry đã có, xóa entry không còn trong danh sách, thêm entry mới
            const existing = next.stops_detail.filter(s => newDiem.includes(s.diem))
            const newEntries = newDiem.filter(d => !existing.find(s => s.diem === d)).map(d => ({ diem: d, phien: next.phien }))
            next.stops_detail = [...existing, ...newEntries]
          }
        }
        next.lo_thu_hoach = resolveLoThuHoach(
          field === "diem_gn" ? val as string[] : next.diem_gn,
          field === "phien"   ? val as string[] : next.phien,
          next.stops_detail,
        )
      }

      return next
    }))
  }

  // Download CSV template
  const downloadTemplate = () => {
    const header = "ngay;so_xe;chuyen;tai_xe;diem_giao_nhan;phien_boc;xu_ly;lo_trinh;so_km;kl_ct;drc_c;kl_dct;drc_dc;kl_dkt;drc_dk;kl_dt;drc_d"
    const rows = formRows.map(r => [
      formNgay.split("-").reverse().join("/"),
      r.so_xe, r.chuyen, r.tai_xe,
      r.diem_gn.join(","), r.phien.join(","),
      r.xu_ly, r.lo_trinh.join(","), r.so_km,
      "", "", "", "", "", "", "", "65"
    ].join(";"))
    const csv = [header, ...rows].join("\n")
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a"); a.href = url; a.download = `dieu_xe_${formNgay}.csv`; a.click()
    URL.revokeObjectURL(url)
  }

  // Download GeoJSON
  const downloadGeoJSON = async () => {
    const allLots = [...new Set(formRows.flatMap(r => r.lo_thu_hoach || []))]
    if (allLots.length === 0) { showToast("Không có lô thu hoạch để xuất GeoJSON"); return }
    try {
      const res = await fetch("/geojson/Lo%20cao%20su%20-%202026_Full.geojson")
      const gj = await res.json()
      const features = (gj.features as GeoJsonFeature[]).filter(f =>
        allLots.includes(f.properties?.Ten || f.properties?.ma_lo || "")
      )
      const output = { type: "FeatureCollection", features, metadata: { ngay: formNgay, factory: factoryName, totalLots: features.length } }
      const blob = new Blob([JSON.stringify(output, null, 2)], { type: "application/geo+json" })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a"); a.href = url; a.download = `dieu_xe_${formNgay}.geojson`; a.click()
      URL.revokeObjectURL(url)
      showToast(`Đã xuất GeoJSON ${features.length} lô`)
    } catch { showToast("Lỗi tải GeoJSON") }
  }

  // Parse rows from CSV lines
  const parseCSVLines = (lines: string[]): Record<string, DxRow[]> => {
    const byDate: Record<string, DxRow[]> = {}
    let uidCounter = Date.now()
    for (const line of lines) {
      const cols = line.split(";")
      const [ngayRaw, so_xe, chuyen, tai_xe, diem_gn_raw, phien_raw, xu_ly, lo_trinh_raw, so_km,
             kl_ct_raw, drc_c_raw, kl_dct_raw, drc_dc_raw, , drc_dk_raw, kl_dt_raw, drc_d_raw] = cols
      if (!ngayRaw || !so_xe?.trim()) continue
      const parts = ngayRaw.trim().split("/")
      const ngay = parts.length === 3 ? `20${parts[2].slice(-2)}-${parts[1].padStart(2,"0")}-${parts[0].padStart(2,"0")}` : ngayRaw.trim()
      const kl_ct = (kl_ct_raw || "").trim()
      const drc_c = (drc_c_raw || "").replace(",", ".").trim()
      const kl_dct = (kl_dct_raw || "").trim()
      const drc_dc = (drc_dc_raw || "").replace(",", ".").trim()
      const drc_dk = (drc_dk_raw || "").replace(",", ".").trim()
      const dgns = diem_gn_raw.split(",").map(s => s.trim()).filter(Boolean)
      const phiens = phien_raw.split(",").map(s => s.trim()).filter(Boolean)
      const row: DxRow = {
        uid: `r_${uidCounter++}_${Math.random().toString(36).slice(2,6)}`,
        _date: ngay, so_xe: so_xe.trim(),
        chuyen: parseInt(chuyen) || 1, tai_xe: tai_xe.trim(),
        diem_gn: dgns,
        phien: phiens,
        lo_thu_hoach: buildLoThuHoach(dgns, phiens), xu_ly: xu_ly.trim() || "Xé",
        lo_trinh: lo_trinh_raw.split(",").map(s => s.trim()).filter(Boolean),
        so_km: parseFloat(so_km) || calcManhattanKm(lo_trinh_raw.split(",").map(s => s.trim()).filter(Boolean).length > 0 ? lo_trinh_raw.split(",").map(s => s.trim()).filter(Boolean) : dgns, deliveryPoints, roadSettings.roadConfig),
        kl_ct, drc_c, kl_ck: autoCalcKLK(kl_ct, drc_c),
        kl_dct, drc_dc, kl_dck: autoCalcKLK(kl_dct, drc_dc),
        kl_dkt: "", drc_dk, kl_dkk: "",
        kl_dt: (kl_dt_raw || "").trim(), drc_d: drc_d_raw?.trim() || "65", kl_dk: "",
        kl_mn: "", drc_mn: "", kl_mnk: "",
        ngan_ref: [], locked: false,
      }
      if (!byDate[ngay]) byDate[ngay] = []
      byDate[ngay].push(row)
    }
    return byDate
  }

  // Import CSV / XLSX
  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file || !factoryId) return
    setImporting(true)
    let byDate: Record<string, DxRow[]> = {}

    let csvText: string
    if (file.name.endsWith(".xlsx") || file.name.endsWith(".xls")) {
      const XLSX = await import("xlsx")
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array" })
      csvText = XLSX.utils.sheet_to_csv(wb.Sheets[wb.SheetNames[0]], { FS: ";" })
    } else {
      csvText = await file.text()
    }
    byDate = parseCSVLines(csvText.split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith("ngay")))

    try {
    for (const [ngay, rows] of Object.entries(byDate)) {
      const dayChuyen = inferDayChuyenFromRows(rows)
      const importCN = isPureThuMuaDispatchRows(rows) ? "Không" : "PEFC CS"
      const { data: existing } = await supabase.from("dispatch_entries")
        .select("id").eq("factory_id", factoryId).eq("ngay", ngay).single()
      if (existing) {
        await supabase.from("dispatch_entries").update({ chung_nhan: importCN, day_chuyen: dayChuyen }).eq("id", existing.id)
        await replaceDispatchEntryRows(supabase, {
          dispatchEntryId: existing.id,
          ngay,
          dayChuyen,
          rows,
          deliveryPoints,
        })
      } else {
        const { data: inserted, error } = await supabase
          .from("dispatch_entries")
          .insert({ factory_id: factoryId, ngay, chung_nhan: importCN, day_chuyen: dayChuyen, created_by: currentUser?.id ?? null })
          .select("id")
          .single()
        if (error) throw error
        await replaceDispatchEntryRows(supabase, {
          dispatchEntryId: inserted.id,
          ngay,
          dayChuyen,
          rows,
          deliveryPoints,
        })
      }
    }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Import lỗi")
      setImporting(false)
      e.target.value = ""
      return
    }
    setImporting(false)
    showToast(`Import ${Object.keys(byDate).length} ngày thành công`)
    loadData(factoryId)
    e.target.value = ""
  }

  // Toast
  // Hộp xác nhận xoá dùng chung cho danh sách + trang chi tiết.
  const deleteConfirmNode = delConfirm && (
    <ModalShell
      title="Xác nhận xóa?"
      onClose={() => setDelConfirm(null)}
      maxWidth="sm"
      footer={
        <>
          <button onClick={() => setDelConfirm(null)}
            className="flex-1 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Hủy</button>
          <button onClick={() => void handleDelete(delConfirm)}
            className="flex-1 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-bold rounded-xl shadow-md">Xóa</button>
        </>
      }
    >
      <p className="text-sm text-slate-500">Bảng phân xe này sẽ bị xóa vĩnh viễn.</p>
    </ModalShell>
  )

  // GĐ8 — quyền phê duyệt (khớp RPC trong 20261230_dispatch_approval.sql).
  const isAdminUser = currentUser?.role === "admin"
  const canSubmitApproval = (entry: DispatchEntry) =>
    !!currentUser &&
    ["nhap", "tra_ve"].includes(entry.trang_thai_duyet || "nhap") &&
    (entry.rows || []).length > 0 &&
    (isAdminUser || (hasPermission(currentUser, "dispatch.edit") && entry.created_by === currentUser.id))
  const canReviewApproval = (entry: DispatchEntry) =>
    !!currentUser &&
    entry.trang_thai_duyet === "cho_duyet" &&
    (isAdminUser || (hasPermission(currentUser, "dispatch.phe_duyet") && entry.created_by !== currentUser.id))
  const canUnapprove = (entry: DispatchEntry) => isAdminUser && entry.trang_thai_duyet === "da_duyet"
  const approvalLine = (entry: DispatchEntry) => {
    const stamp = approvalOf(entry)
    return stamp ? approvalStampText(stamp).replace(/^Phiếu được duyệt bởi /, "") : ""
  }

  // Ô "Duyệt" trên dòng danh sách: badge + "✓ Tên giờ" + nút Gửi duyệt / Duyệt / Trả về / Huỷ duyệt.
  const renderApprovalCell = (entry: DispatchEntry) => {
    const status = entry.trang_thai_duyet || "nhap"
    const busy = approvalBusyId === entry.id
    const btn = "inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-[11.5px] font-bold transition-colors disabled:opacity-50"
    return (
      <div className="flex flex-col items-start gap-1 whitespace-nowrap">
        <div className="flex flex-nowrap items-center gap-1">
          <span className="shrink-0" title={status === "tra_ve" && entry.tra_ve_ly_do ? `Lý do trả về: ${entry.tra_ve_ly_do}` : undefined}>
            <StatusBadge domain="dispatch_approval" status={status} />
          </span>
          {canSubmitApproval(entry) && (
            <button type="button" disabled={busy} onClick={() => void runApproval(entry, "submit")}
              className={`${btn} border-brand-600 bg-brand-600 text-white hover:bg-brand-700`}>
              {busy ? <Loader2 size={12} className="animate-spin"/> : <Send size={12}/>} Gửi duyệt
            </button>
          )}
          {canReviewApproval(entry) && (
            <>
              <button type="button" disabled={busy} onClick={() => void runApproval(entry, "approve")}
                className={`${btn} border-brand-600 bg-brand-600 text-white hover:bg-brand-700`}>
                {busy ? <Loader2 size={12} className="animate-spin"/> : <CircleCheck size={12}/>} Duyệt
              </button>
              <button type="button" disabled={busy} onClick={() => setReasonDialog({ entry, mode: "return" })}
                className={`${btn} border-rose-200 bg-white text-rose-700 hover:bg-rose-50`}>
                <Undo2 size={12}/> Trả về
              </button>
            </>
          )}
          {canUnapprove(entry) && (
            <button type="button" disabled={busy} onClick={() => setReasonDialog({ entry, mode: "unapprove" })}
              className={`${btn} border-slate-200 bg-white text-slate-600 hover:bg-slate-50`}>
              <Undo2 size={12}/> Huỷ duyệt
            </button>
          )}
        </div>
        {status === "da_duyet" && approvalLine(entry) && (
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
            <Check size={12} className="shrink-0 text-emerald-600" strokeWidth={3}/>
            <span className="whitespace-nowrap">{approvalLine(entry)}</span>
          </span>
        )}
        {status === "tra_ve" && entry.tra_ve_ly_do && (
          <span className="max-w-[260px] truncate text-[11px] text-rose-600" title={entry.tra_ve_ly_do}>{entry.tra_ve_ly_do}</span>
        )}
      </div>
    )
  }

  // Modal xem & điều chỉnh lộ trình thực tế (dùng chung form + chi tiết phiếu).
  const routeModalNode = routeModalTarget && (
    <DispatchRouteModal
      open={true}
      onClose={() => setRouteModalTarget(null)}
      tripLabel={routeModalTarget.tripLabel}
      diemGn={routeModalTarget.diemGn}
      loTrinh={routeModalTarget.loTrinh}
      deliveryPoints={deliveryPoints}
      roadSettings={roadSettings}
      canEditTrip={routeModalTarget.canEditTrip}
      canEditRoadNetwork={currentUser?.role === "admin" || hasPermission(currentUser, "dispatch.edit")}
      onApplyTrip={(nextLoTrinh, nextKm) => {
        if (routeModalTarget.mode === "form" && typeof routeModalTarget.rowIndex === "number") {
          const targetIdx = routeModalTarget.rowIndex
          setFormRows((prev) =>
            prev.map((r, i) =>
              i === targetIdx
                ? { ...r, lo_trinh: [...nextLoTrinh], so_km: nextKm }
                : r,
            ),
          )
          showToast(`Đã áp dụng lộ trình (${nextKm} km) cho dòng ${targetIdx + 1}`)
        }
      }}
      onSaveRoadSettings={handleSaveRoadSettings}
    />
  )

  // GĐ8 — hộp nhập lý do Trả về / Huỷ duyệt (dùng chung danh sách + chi tiết).
  const reasonDialogNode = reasonDialog && (
    <ReasonConfirmDialog
      title={reasonDialog.mode === "return" ? "Trả về phiếu điều xe" : "Huỷ duyệt phiếu điều xe"}
      subtitle={`${reasonDialog.entry.ma_dx || ""} · ngày ${formatDateDisplay(toISO(reasonDialog.entry.ngay)) || reasonDialog.entry.ngay}`}
      points={reasonDialog.mode === "return"
        ? ["Phiếu về trạng thái “Bị trả về”, người lập sửa rồi gửi duyệt lại.", "Người lập nhận thông báo kèm lý do."]
        : ["Phiếu về Nháp, mở lại cho sửa / xoá.", "Dấu “Phiếu được duyệt bởi …” bị gỡ khỏi PDF."]}
      confirmLabel={reasonDialog.mode === "return" ? "Trả về" : "Huỷ duyệt"}
      busy={approvalBusyId === reasonDialog.entry.id}
      onCancel={() => setReasonDialog(null)}
      onConfirm={(reason) => {
        const { entry, mode } = reasonDialog
        void runApproval(entry, mode, reason).then((ok) => { if (ok) setReasonDialog(null) })
      }}
    />
  )

  const ToastNotification = () => toast ? (
    <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 px-5 py-3 bg-emerald-600 text-white rounded-xl shadow-lg animate-[fadeInUp_0.3s_ease-out]">
      <Check size={16}/> {toast}
    </div>
  ) : null

  // Render: LIST
  if (view === "list") return (
    <div className={moduleThemeClass("ocean")}>
      <PageBackgroundMotif theme="ocean"/>
      <ToastNotification/>
      {scanning && typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 z-[90] overflow-y-auto bg-black">
            <QrScanner
              onDecoded={(t) => handleScanDecoded(t)}
              onCancel={() => setScanning(false)}
              hintText="Đưa camera vào mã QR trên Phiếu điều xe đã in"
              cancelText="Hủy quét"
              cameraErrorText="Không mở được camera. Hãy cấp quyền camera hoặc tải ảnh chứa QR."
              uploadButtonText="Tải ảnh chứa QR"
              uploadScanningText="Đang xử lý ảnh..."
              uploadNotFoundText="Không tìm thấy mã QR trong ảnh."
              orDividerText="hoặc"
              scanError={null}
            />
          </div>,
          document.body,
        )}
      {kpiPrompt && (
        <KpiLinkPrompt
          factoryId={factoryId}
          moduleCode="dispatch:create"
          recordId={kpiPrompt.recordId}
          recordLabel={kpiPrompt.recordLabel}
          recordUrl="/dashboard/dispatch"
          onDone={() => setKpiPrompt(null)}
        />
      )}
      <PageHeaderBanner
        title="Điều xe"
        subtitle="Bảng phân xe thu mủ hằng ngày"
        theme="ocean"
        icon={Truck}
        action={
          <>
            {isAdmin && (
              <button
                type="button"
                onClick={() => router.push("/dashboard/output?action=reconcile")}
                title="Đối soát Sản lượng · Tự chỉnh Điều xe · Tách khống (T) — Thử nghiệm Admin"
                className="flex items-center gap-1.5 px-3.5 py-2.5 border border-amber-300/60 bg-amber-400/20 hover:bg-amber-400/30 text-amber-100 font-extrabold text-xs sm:text-sm rounded-xl shadow-sm transition-all"
              >
                <Sparkles size={15} />
                <span>Đối soát + T</span>
              </button>
            )}
            <button onClick={openAddBlank}
              className="flex items-center gap-2 px-4 py-2.5 border border-white/40 bg-white/15 hover:bg-white/25 text-white font-bold rounded-xl shadow-sm transition-all">
              <FileText size={16}/> Bảng trắng
            </button>
            <button onClick={openAdd}
              className="flex items-center gap-2 px-5 py-2.5 bg-white hover:bg-slate-50 text-ocean-700 font-bold rounded-xl shadow-md transition-all">
              <Plus size={16}/> Thêm bảng
            </button>
          </>
        }
      />

      <LineTabs
        value={dayChuyenTab}
        onChange={handleDayChuyenTabChange}
        counts={{ "Mủ tạp": muTapCount, "Mủ nước": muNuocCount }}
        trailing={<>
          <SegmentedTabs
            ariaLabel="Chọn chế độ xem điều xe"
            value={listTab}
            onChange={setListTab}
            items={[
              { key: "list", label: "Danh sách", icon: Truck },
              { key: "stats", label: "Thống kê", icon: BarChart3 },
            ]}
          />
          {loading && entriesLoaded && (
            <span className="flex items-center px-2 text-slate-400" title="Đang tải lại dữ liệu...">
              <Loader2 size={15} className="animate-spin"/>
            </span>
          )}
        </>}
      />

      {/* Stats */}
      {listTab === "list" && (
        <div className="mb-6">
          <StatGrid cols={5}>
            <StatCard icon={Calendar} label="Tổng bảng phân xe" value={stats.total} />
            <StatCard icon={Truck} label="Tổng chuyến xe" value={stats.totalXe} />
            <StatCard icon={MapIcon} label="Tổng km di chuyển" value={`${formatKm(analytics.totals.km)} km`} />
            <StatCard icon={Weight} label="KL tươi theo loại" value={`${formatTon(analytics.totals.totalTuoi)}T`}
              sub={dispatchFreshBreakdown ? <span title={String(dispatchFreshBreakdown)}>{dispatchFreshBreakdown}</span> : undefined} />
            <StatCard icon={Weight} label="KL khô theo loại" value={`${formatTon(analytics.totals.totalKho)}T`}
              sub={dispatchDryBreakdown ? <span title={String(dispatchDryBreakdown)}>{dispatchDryBreakdown}</span> : undefined} />
          </StatGrid>
        </div>
      )}

      {/* Filters */}
      <FilterBar
        layout="grid"
        activeCount={
          [search, filterFrom, filterTo].filter(Boolean).length +
          (filterGhiChu.length > 0 ? 1 : 0) +
          (filterLoai.length > 0 ? 1 : 0) +
          (statsDoi.length > 0 ? 1 : 0) +
          (statsDoiNho.length > 0 ? 1 : 0) +
          (statsVehicle.length > 0 ? 1 : 0)
        }
      >
        <div className="flex w-full items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 focus-within:border-mod-600">
          <Search size={15} className="shrink-0 text-slate-400"/>
          <input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Tìm mã ĐX, ngày, xe, tài xế..."
            className="w-full min-w-0 text-sm outline-none"/>
          <button
            type="button"
            onClick={() => setScanning(true)}
            title="Quét QR phiếu điều xe đã in"
            aria-label="Quét QR phiếu điều xe đã in"
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg bg-mod-50 px-2 text-xs font-bold text-mod-800 transition-colors hover:bg-mod-200"
          >
            <QrCode size={15} />
            <span className="hidden sm:inline">Quét QR</span>
          </button>
        </div>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:col-span-2">
          <DateTextInput value={filterFrom} onChange={setFilterFrom}
            className="w-full min-w-0 text-sm border border-slate-200 rounded-lg px-3 py-2 outline-none focus:border-mod-600"/>
          <span className="text-slate-400 text-sm">{"\u2192"}</span>
          <DateTextInput value={filterTo} onChange={setFilterTo}
            className="w-full min-w-0 text-sm border border-slate-200 rounded-lg px-3 py-2 outline-none focus:border-mod-600"/>
        </div>
        <FilterMultiSelect
          options={doiOptionStrings}
          selected={statsDoi}
          onChange={handleStatsDoiChange}
          labels={doiLabels}
          placeholder="Tất cả đội lớn"
          searchPlaceholder="Tìm đội lớn..."
          fullWidth
        />
        <FilterMultiSelect
          options={doiNhoOptions}
          selected={statsDoiNho}
          onChange={setStatsDoiNho}
          labels={doiNhoLabels}
          placeholder="Tất cả đội nhỏ"
          searchPlaceholder="Tìm đội nhỏ..."
          fullWidth
        />
        <FilterMultiSelect
          options={statVehicleOptions}
          selected={statsVehicle}
          onChange={setStatsVehicle}
          placeholder="Tất cả xe"
          searchPlaceholder="Tìm xe..."
          fullWidth
        />
        <FilterMultiSelect
          options={[...materialFilterOptions]}
          selected={filterLoai}
          onChange={setFilterLoai}
          placeholder={dayChuyenTab === "Mủ nước" ? "Mủ nước" : "Tất cả loại nguyên liệu"}
          fullWidth
        />
        <FilterMultiSelect
          options={[EMPTY_NOTE_FILTER, ...requiredNotes]}
          selected={filterGhiChu}
          onChange={setFilterGhiChu}
          labels={{ [EMPTY_NOTE_FILTER]: "Không có mã nguồn gốc" }}
          placeholder="Tất cả mã nguồn gốc"
          searchPlaceholder="Tìm mã nguồn gốc..."
          fullWidth
        />
        {((search||filterFrom||filterTo||filterGhiChu.length>0||filterLoai.length>0||statsDoi.length>0||statsDoiNho.length>0||statsVehicle.length>0) || listTab === "stats") && (
          <div className="col-span-full flex flex-wrap items-center justify-end gap-2">
            {(search||filterFrom||filterTo||filterGhiChu.length>0||filterLoai.length>0||statsDoi.length>0||statsDoiNho.length>0||statsVehicle.length>0) &&
              <button onClick={() => { setSearch(""); setFilterFrom(""); setFilterTo(""); setFilterGhiChu([]); setFilterLoai([]); setStatsDoi([]); setStatsDoiNho([]); setStatsVehicle([]) }}
                className="flex items-center gap-1 px-3 py-2 text-sm text-slate-500 hover:text-red-500">
                <X size={14}/> Xóa lọc
              </button>}
            {listTab === "stats" && (
              <>
                <button onClick={() => exportStatsPdf("all")}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-emerald-700 border border-emerald-200 hover:bg-emerald-50 rounded-lg">
                  <Download size={13}/> PDF tổng
                </button>
                <button onClick={() => exportStatsPdf("doi")}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-blue-700 border border-blue-200 hover:bg-blue-50 rounded-lg">
                  <Download size={13}/> PDF đội lớn
                </button>
                <button onClick={() => exportStatsPdf("vehicle")}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-violet-700 border border-violet-200 hover:bg-violet-50 rounded-lg">
                  <Download size={13}/> PDF xe
                </button>
              </>
            )}
          </div>
        )}
      </FilterBar>

      {listTab === "stats" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
            {([
              { label: "T\u1ed5ng b\u1ea3ng ph\u00e2n xe", value: analytics.totals.entries.toLocaleString("vi-VN"), Icon: Calendar, tone: "text-slate-600" },
              { label: "T\u1ed5ng chuy\u1ebfn xe", value: analytics.totals.trips.toLocaleString("vi-VN"), Icon: Truck, tone: "text-emerald-600" },
              { label: "T\u1ed5ng km di chuy\u1ec3n", value: `${formatKm(analytics.totals.km)} km`, Icon: MapIcon, tone: "text-cyan-600" },
              { label: "Kh\u1ed1i l\u01b0\u1ee3ng t\u01b0\u01a1i", value: `${formatTon(analytics.totals.totalTuoi)}T`, sub: dispatchFreshBreakdown, Icon: Weight, tone: "text-amber-600" },
              { label: "Kh\u1ed1i l\u01b0\u1ee3ng kh\u00f4", value: `${formatTon(analytics.totals.totalKho)}T`, sub: dispatchDryBreakdown, Icon: Weight, tone: "text-purple-600" },
            ] as const).map(card => (
              <div key={card.label} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                <card.Icon size={18} className={`${card.tone} mb-2`}/>
                <div className="text-xl font-extrabold text-slate-800">{card.value}</div>
                <div className="text-xs text-slate-500 mt-1">{card.label}</div>
                {"sub" in card && card.sub && <div className="mt-2 text-[11px] leading-5 text-slate-400">{card.sub}</div>}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                <h3 className="font-extrabold text-slate-800">Theo đội lớn</h3>
                <span className="text-xs text-slate-400">{analytics.byDoi.length} đội lớn</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50">
                    <tr>
                      {["Đội lớn","Chuy\u1ebfn","Xe","Km","T\u01b0\u01a1i","Kh\u00f4","MN kh\u00f4","T\u1ea1p kh\u00f4"].map(h => (
                        <th key={h} className="px-3 py-2 text-left font-bold text-slate-500 uppercase whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {analytics.byDoi.map(group => (
                      <tr key={group.key} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-bold text-emerald-700">{group.label}</td>
                        <td className="px-3 py-2">{group.trips}</td>
                        <td className="px-3 py-2">{group.vehicles.size}</td>
                        <td className="px-3 py-2">{formatKm(group.km)}</td>
                        <td className="px-3 py-2">{formatKg(group.totalTuoi)}</td>
                        <td className="px-3 py-2 font-bold text-slate-700">{formatKg(group.totalKho)}</td>
                        <td className="px-3 py-2">{formatKg(group.mnKho)}</td>
                        <td className="px-3 py-2">{formatKg(group.ctKho + group.dctKho + group.dktKho + group.dtKho)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                <h3 className="font-extrabold text-slate-800">Theo xe</h3>
                <span className="text-xs text-slate-400">{analytics.byVehicle.length} xe</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50">
                    <tr>
                      {["Xe","Chuy\u1ebfn","T\u00e0i x\u1ebf","Km","T\u01b0\u01a1i","Kh\u00f4","MN kh\u00f4","T\u1ea1p kh\u00f4"].map(h => (
                        <th key={h} className="px-3 py-2 text-left font-bold text-slate-500 uppercase whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {analytics.byVehicle.map(group => (
                      <tr key={group.key} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-bold text-blue-700">{group.label}</td>
                        <td className="px-3 py-2">{group.trips}</td>
                        <td className="px-3 py-2 max-w-36 truncate">{[...group.drivers].join(", ") || "\u2014"}</td>
                        <td className="px-3 py-2">{formatKm(group.km)}</td>
                        <td className="px-3 py-2">{formatKg(group.totalTuoi)}</td>
                        <td className="px-3 py-2 font-bold text-slate-700">{formatKg(group.totalKho)}</td>
                        <td className="px-3 py-2">{formatKg(group.mnKho)}</td>
                        <td className="px-3 py-2">{formatKg(group.ctKho + group.dctKho + group.dktKho + group.dtKho)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* List */}
      <ResponsiveTableWrapper className={listTab === "list" ? "" : "hidden"}>
        {loading && !entriesLoaded ? (
          <div className="p-12 text-center text-slate-400">{"\u0110ang t\u1ea3i..."}</div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center text-slate-400">
            <Truck size={40} className="mx-auto mb-3 opacity-30"/>
            <p>{"Kh\u00f4ng c\u00f3 b\u1ea3ng ph\u00e2n xe n\u00e0o"}</p>
          </div>
        ) : (
          <>
          {(() => {
            const expandableIds = filtered.filter(e => filterRowsByActiveFilters(e.rows || []).length > 0).map(e => e.id)
            const allExpanded = expandableIds.length > 0 && expandableIds.every(id => expandedIds.has(id))
            return (
              <div className="flex justify-end border-b border-slate-100 px-3 py-2">
                <ExpandAllToggle
                  allExpanded={allExpanded}
                  disabled={expandableIds.length === 0}
                  onExpandAll={() => setExpandedIds(new Set(expandableIds))}
                  onCollapseAll={() => setExpandedIds(new Set())}
                />
              </div>
            )
          })()}
          <table className="enterprise-table dense min-w-[980px]">
            <thead>
              <tr>
                <th>Mã ĐX</th>
                <th>Ngày</th>
                <th>Dây chuyền</th>
                <th>Chứng nhận</th>
                <th>Trạng thái</th>
                <th className="text-right">Số xe</th>
                <th className="text-right">Tổng KL tươi</th>
                <th className="text-right">Tổng KL khô</th>
                <th>Duyệt</th>
                <ExpandHeaderCell>Thao tác</ExpandHeaderCell>
              </tr>
            </thead>
            <tbody>
              {filtered.map(entry => {
                const entryRows = filterRowsByActiveFilters(entry.rows || [])
                const totalKLT = entryRows.reduce((s, r) => s + getDispatchRowFresh(r), 0)
                const totalKLK = entryRows.reduce((s, r) => s + getDispatchRowDry(r), 0)
                // Chỉ người tạo (hoặc admin) mới được Sửa/Ký duyệt phiếu này. Phiếu CŨ không rõ
                // created_by (NULL) KHÔNG còn được coi là "ai có quyền edit cũng thao tác được" —
                // chỉ admin xử lý được (tighten 2026-08-31, sau khi xác nhận 100% dispatch_entries
                // hiện tại đang NULL created_by, khiến rule cũ vô hiệu hoá hoàn toàn ownership).
                const canOwnerEditEntry = !!currentUser &&
                  (currentUser.role === "admin" || entry.created_by === currentUser.id)
                // GĐ8 — phiếu ĐÃ DUYỆT chỉ admin được Sửa/Xóa (admin Huỷ duyệt trước khi sửa).
                const approvalStatus = entry.trang_thai_duyet || "nhap"
                const isEntryLocked = currentUser?.role !== "admin" && approvalStatus === "da_duyet"
                // Phiếu cũ đã ký số (trước GĐ8): vẫn xem / tải file đã ký.
                const signStatus = signingStatusByEntry.get(entry.id)
                const signedFile = signStatus?.fileHienTai ?? null
                const signDone = signStatus?.trangThai === "hoan_tat"
                const openDetail = () => { setSelected(entry); setDetailDocTab("file"); setDetailMobileTab("doc"); setView("detail") }
                const tripDetail = (
                  <table className="enterprise-table dense min-w-[760px]">
                    <thead>
                      <tr>
                        <th>Số xe</th>
                        <th className="text-right">Chuyến</th>
                        <th>Tài xế</th>
                        <th>Đội</th>
                        <th>Điểm GN / Phiên</th>
                        <th className="text-right">KL tươi</th>
                        <th className="text-right">KL khô</th>
                        <th>Ghi chú</th>
                      </tr>
                    </thead>
                    <tbody>
                      {entryRows.map((r, i) => {
                        const stops = r.stops_detail && r.stops_detail.length > 0
                          ? r.stops_detail.map(sd => `${sd.diem}${sd.phien?.length ? ` (${sd.phien.join(", ")})` : ""}`).join("; ")
                          : `${(r.diem_gn || []).join(", ")}${r.phien?.length ? ` · ${r.phien.join(", ")}` : ""}`
                        return (
                          <tr key={r.uid || r.row_id || i}>
                            <td className="whitespace-nowrap font-semibold text-slate-800">{r.so_xe || "—"}</td>
                            <td className="text-right tabular-nums">{r.chuyen || "—"}</td>
                            <td className="whitespace-nowrap">{r.tai_xe || "—"}</td>
                            <td className="whitespace-nowrap">{r.doi?.length ? r.doi.join(", ") : "—"}</td>
                            <td>{stops || "—"}</td>
                            <td className="whitespace-nowrap text-right tabular-nums">{getDispatchRowFresh(r).toLocaleString()} kg</td>
                            <td className="whitespace-nowrap text-right tabular-nums">{getDispatchRowDry(r).toLocaleString()} kg</td>
                            <td className="text-slate-600">{r.ghi_chu || "—"}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                )
                const actionCell = (
                  <IconActionGroup>
                        <RowAction kind="view" label="Xem chi tiết phiếu" onClick={openDetail} />
                        {signedFile ? (
                          <>
                            <RowAction kind="signed"
                              label={signDone ? "Xem file đã ký duyệt" : "Xem file đã ký Lập bảng"}
                              onClick={() => {
                                if (!signStatus?.yeuCauId) return
                                const name = encodeURIComponent(`Phiếu điều xe ${entry.ma_dx || entry.ngay}`)
                                void openSecureFile(`/api/signing/requests/${signStatus.yeuCauId}/file-url?view=1&name=${name}`)
                                  .then(r => { if (!r.ok) showToast(r.error) })
                              }} />
                            {/* Tải về máy: dùng ?download= của Supabase Storage — thuộc tính HTML
                                `download` KHÔNG có tác dụng vì file khác origin với app. */}
                            <RowAction kind="download"
                              label={signDone ? "Tải file đã ký duyệt về máy" : "Tải file đã ký (đang chờ ký tiếp)"}
                              href={buildStorageDownloadUrl(signedFile, `Phiếu điều xe ${entry.ma_dx || entry.ngay}`)} />
                          </>
                        ) : null}
                        <RowAction kind="download"
                          label={approvalStatus === "da_duyet" ? "Tải PDF phiếu (đã duyệt)" : "Tải PDF phiếu (chưa duyệt)"}
                          onClick={() => void exportEntryPdf(entry)} />
                        <IconAction icon={Share2} tone="sky" label="Chia sẻ ảnh phiếu (PNG)"
                          onClick={() => void shareEntryImage(entry)}
                          disabled={shareBusyId !== null}
                          loading={shareBusyId === entry.id} />
                        <IconAction icon={ImageIcon} tone="sky" label="Ảnh phiếu điều xe (gửi tài xế)"
                          onClick={() => void exportPlanImage(entry.id, entry.ngay, entry.rows || [], entry.day_chuyen)}
                          disabled={planImageBusy !== null}
                          loading={planImageBusy === entry.id} />
                        {hasPermission(currentUser, "dispatch.edit") && canOwnerEditEntry && !isEntryLocked && (
                          <RowAction kind="edit" onClick={() => openEdit(entry)} />
                        )}
                        <RowAction kind="copy" label="Nhân bản phiếu này" onClick={() => openClone(entry)} />
                        {hasPermission(currentUser, "dispatch.delete") && canOwnerEditEntry && !isEntryLocked && (
                          <RowAction kind="delete" onClick={() => setDelConfirm(entry.id)} />
                        )}
                  </IconActionGroup>
                )
                return (
                  <ExpandableRow key={entry.id}
                    expanded={expandedIds.has(entry.id)}
                    onToggle={() => toggleExpanded(entry.id)}
                    canExpand={entryRows.length > 0}
                    colSpan={10}
                    label="Xem các chuyến của phiếu"
                    endCell={actionCell}
                    detail={tripDetail}>
                    <td>
                      <button type="button" onClick={(e) => { e.stopPropagation(); openDetail() }}
                        className="font-code text-xs font-bold text-brand-700 hover:underline">
                        {entry.ma_dx || "—"}
                      </button>
                    </td>
                    <td className="whitespace-nowrap font-semibold text-slate-800">
                      {entry.ngay ? new Date(entry.ngay.includes("/")?
                        entry.ngay.split("/").reverse().join("-") : entry.ngay
                      ).toLocaleDateString("vi-VN") : "—"}
                    </td>
                    <td className="whitespace-nowrap text-slate-700">{entry.day_chuyen || "Mủ tạp"}</td>
                    <td className="whitespace-nowrap text-slate-600">{entry.chung_nhan || "PEFC CS"}</td>
                    <td>
                      <StatusBadge domain="dispatch_progress" status={getEntryProgress(entry.rows)} />
                    </td>
                    <td className="text-right font-semibold text-slate-700">{entryRows.length || 0} xe</td>
                    <td className="whitespace-nowrap text-right tabular-nums text-slate-600">{totalKLT.toLocaleString()} kg</td>
                    <td className="whitespace-nowrap text-right tabular-nums text-slate-600">{totalKLK.toLocaleString()} kg</td>
                    <td className="whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      {renderApprovalCell(entry)}
                    </td>
                  </ExpandableRow>
                )
              })}
            </tbody>
          </table>
          </>
        )}
      </ResponsiveTableWrapper>

      {deleteConfirmNode}

      {reasonDialogNode}
    </div>
  )

  // Render: DETAIL
  if (view === "detail" && selected) {
    // Chuẩn trang chi tiết (rule 29): header + DetailSplitLayout 70/30, cột trái = file đã ký nhúng
    // (DocViewer) / danh sách chuyến, cột phải = trạng thái + hành động ký + tiến trình + tổng hợp.
    // GĐ8 — Sửa: chỉ người tạo (hoặc admin); phiếu ĐÃ DUYỆT chỉ admin (Huỷ duyệt trước).
    const approvalStatus = selected.trang_thai_duyet || "nhap"
    const canOwner = !!currentUser && (currentUser.role === "admin" || selected.created_by === currentUser.id)
    const canEditSelected = !!currentUser && hasPermission(currentUser, "dispatch.edit") && canOwner &&
      !(currentUser.role !== "admin" && approvalStatus === "da_duyet")
    // Phiếu cũ đã ký số (trước GĐ8) — giữ tab xem file đã ký.
    const st = signingStatusByEntry.get(selected.id)
    const hasLegacyFile = !!st?.fileHienTai
    const hasDraft = (selected.rows || []).length > 0
    const docTab: "file" | "content" | "legacy" =
      detailDocTab === "legacy" && hasLegacyFile ? "legacy" : detailDocTab === "content" || !hasDraft ? "content" : "file"
    const selectedApproval = approvalOf(selected)
    const loadDraftPdf = () => resolveEntryPdf(selected)
    const trips = selected.rows || []
    const totalFresh = trips.reduce((a, r) => a + getDispatchRowFresh(r), 0)
    const totalDry = trips.reduce((a, r) => a + getDispatchRowDry(r), 0)
    const totalKm = trips.reduce((a, r) => a + (Number(r.so_km) || 0), 0)
    const ngayLabel = selected.ngay ? new Date(selected.ngay.includes("/") ? selected.ngay.split("/").reverse().join("-") : selected.ngay).toLocaleDateString("vi-VN") : "—"
    const fileName = `Phiếu điều xe ${selected.ma_dx || selected.ngay}`
    const openLegacyFile = (download: boolean) => {
      if (!st?.yeuCauId) return
      const q = download ? "download=1" : "view=1"
      void openSecureFile(`/api/signing/requests/${st.yeuCauId}/file-url?${q}&name=${encodeURIComponent(fileName)}`)
        .then(r => { if (!r.ok) showToast(r.error) })
    }

    // Tiến trình duyệt: Lập phiếu → Gửi duyệt → Duyệt.
    const sent = approvalStatus === "cho_duyet" || approvalStatus === "da_duyet"
    const approvalTimeline: TimelineStepItem[] = [
      { key: "lap", stepNo: 1, role: "Lập phiếu", title: "Đã lập", state: "done" },
      {
        key: "gui", stepNo: 2, role: "Gửi duyệt",
        title: approvalStatus === "tra_ve" ? `Bị trả về${selected.tra_ve_ly_do ? `: ${selected.tra_ve_ly_do}` : ""}` : sent ? "Đã gửi" : "Chưa gửi",
        state: sent ? "done" : "current",
      },
      {
        key: "duyet", stepNo: 3, role: "Duyệt",
        title: approvalStatus === "da_duyet" ? approvalLine(selected) || "Đã duyệt" : approvalStatus === "cho_duyet" ? "Đang chờ duyệt" : "Chưa tới lượt",
        state: approvalStatus === "da_duyet" ? "done" : approvalStatus === "cho_duyet" ? "current" : "waiting",
        isMine: approvalStatus === "cho_duyet" && canReviewApproval(selected),
      },
    ]
    const approvalDoneCount = approvalTimeline.filter(t => t.state === "done").length

    const approvalBusy = approvalBusyId === selected.id
    let primary: SignAction | null = null
    if (canReviewApproval(selected)) {
      primary = { key: "approve", label: "Duyệt", icon: <CircleCheck size={16}/>, onClick: () => void runApproval(selected, "approve"), loading: approvalBusy, disabled: approvalBusy }
    } else if (canSubmitApproval(selected)) {
      primary = { key: "submit", label: "Gửi duyệt", icon: <Send size={16}/>, onClick: () => void runApproval(selected, "submit"), loading: approvalBusy, disabled: approvalBusy }
    }
    const secondary: SignAction[] = [
      { key: "pdf", label: "Tải PDF phiếu", icon: <Download size={14}/>, onClick: () => void exportEntryPdf(selected) },
      { key: "share", label: "Chia sẻ ảnh (PNG)", icon: <Share2 size={14}/>, onClick: () => void shareEntryImage(selected), loading: shareBusyId === selected.id, disabled: shareBusyId !== null },
      { key: "plan", label: "Ảnh phiếu điều xe (gửi tài xế)", icon: <ImageIcon size={14}/>, onClick: () => void exportPlanImage(selected.id, selected.ngay, trips, selected.day_chuyen), loading: planImageBusy === selected.id, disabled: planImageBusy !== null },
      { key: "clone", label: "Nhân bản phiếu", icon: <Copy size={14}/>, onClick: () => openClone(selected) },
    ]
    const danger: SignAction[] = []
    if (canReviewApproval(selected)) {
      danger.push({ key: "return", label: "Trả về", icon: <Undo2 size={14}/>, onClick: () => setReasonDialog({ entry: selected, mode: "return" }) })
    }
    if (canUnapprove(selected)) {
      danger.push({ key: "unapprove", label: "Huỷ duyệt", icon: <Undo2 size={14}/>, onClick: () => setReasonDialog({ entry: selected, mode: "unapprove" }) })
    }
    if (hasPermission(currentUser, "dispatch.delete") && canEditSelected) {
      danger.push({ key: "delete", label: "Xóa phiếu", icon: <X size={14}/>, onClick: () => setDelConfirm(selected.id) })
    }
    const chip = "rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11.5px] font-medium text-slate-600"

    const tripTable = (
      <ResponsiveTableWrapper>
        <table className="enterprise-table dense min-w-[960px]">
          <thead>
            <tr>
              <th>Xe</th>
              <th className="text-right">Chuyến</th>
              <th>Tài xế</th>
              <th>Điểm GN</th>
              <th>Đội lớn</th>
              <th>Đội nhỏ</th>
              <th>Phiên</th>
              <th>Lô thu hoạch</th>
              <th className="text-right">KM</th>
              <th className="text-right">KL tươi</th>
              <th className="text-right">KL khô</th>
              <th>Mã nguồn gốc</th>
              <th>Ghi chú</th>
              <th className="text-right">PDF</th>
            </tr>
          </thead>
          <tbody>
            {trips.map((row, i) => (
              <tr key={row.uid || i}>
                <td className="whitespace-nowrap font-semibold text-slate-800">{row.so_xe}</td>
                <td className="text-right tabular-nums">{row.chuyen}</td>
                <td className="whitespace-nowrap">{row.tai_xe}</td>
                <td className="whitespace-nowrap">{(row.diem_gn || []).join(", ") || "—"}</td>
                <td className="whitespace-nowrap">{formatDoiLabel(getTripDois(row, deliveryPoints))}</td>
                <td className="whitespace-nowrap">{resolveTripDoiNhos(row.diem_gn || [], deliveryPoints).join(", ") || "—"}</td>
                <td className="whitespace-nowrap">{(row.phien || []).join(", ") || "—"}</td>
                <td className="max-w-48 truncate text-[11px]" title={Array.isArray(row.lo_thu_hoach) ? row.lo_thu_hoach.join(", ") : String(row.lo_thu_hoach || "")}>
                  {Array.isArray(row.lo_thu_hoach) ? row.lo_thu_hoach.join(", ") : row.lo_thu_hoach}
                </td>
                <td className="whitespace-nowrap text-right tabular-nums">
                  <span className="inline-flex items-center justify-end gap-1.5">
                    <span>{row.so_km} km</span>
                    {((row.lo_trinh || []).length > 0 || (row.diem_gn || []).length > 0) && (
                      <button
                        type="button"
                        title="Xem lộ trình xe tải thực tế"
                        onClick={() =>
                          setRouteModalTarget({
                            mode: "detail",
                            tripLabel: `${row.so_xe || "Xe"} · Chuyến ${row.chuyen}${row.tai_xe ? ` · ${row.tai_xe}` : ""}`,
                            diemGn: row.diem_gn || [],
                            loTrinh: row.lo_trinh || [],
                            canEditTrip: false,
                          })
                        }
                        className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 transition-colors"
                      >
                        <MapIcon size={12} />
                      </button>
                    )}
                  </span>
                </td>
                <td className="whitespace-nowrap text-right tabular-nums">{getDispatchRowFresh(row).toLocaleString()} kg</td>
                <td className="whitespace-nowrap text-right tabular-nums font-semibold text-slate-800">{getDispatchRowDry(row).toLocaleString()} kg</td>
                <td className="whitespace-nowrap">{row.ghi_chu || "—"}</td>
                <td className="max-w-48 truncate" title={row.ghi_chu_tu_do}>{row.ghi_chu_tu_do || "—"}</td>
                <td className="text-right">
                  <RowAction kind="draft" label="Xuất PDF chuyến (chưa ký)" onClick={() => void exportTripPdf(selected, row)} />
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-bold">
              <td colSpan={8}>TỔNG</td>
              <td className="text-right tabular-nums">{totalKm.toLocaleString()} km</td>
              <td className="whitespace-nowrap text-right tabular-nums">{totalFresh.toLocaleString()} kg</td>
              <td className="whitespace-nowrap text-right tabular-nums">{totalDry.toLocaleString()} kg</td>
              <td colSpan={3}/>
            </tr>
          </tfoot>
        </table>
      </ResponsiveTableWrapper>
    )

    return (
    <div className={moduleThemeClass("ocean")}>
      <ToastNotification/>
      <DetailSplitLayout
        mobileTab={detailMobileTab}
        onMobileTabChange={setDetailMobileTab}
        header={
          <DetailPageHeader
            onBack={() => setView("list")}
            backLabel="Quay lại danh sách"
            eyebrow="Bảng phân xe"
            title={`Ngày ${ngayLabel}`}
            code={selected.ma_dx}
            tags={
              <>
                <span className={chip}>{trips.length} chuyến</span>
                <span className={chip}>{selected.day_chuyen || "Mủ tạp"}</span>
                <span className={chip}>{selected.chung_nhan || "PEFC CS"}</span>
              </>
            }
            actions={
              <>
                <HeaderButton icon={<Download size={15}/>} label="Tải PDF" onClick={() => void exportEntryPdf(selected)} />
                <HeaderButton icon={<Share2 size={15}/>} label="Chia sẻ ảnh" onClick={() => void shareEntryImage(selected)} />
                {hasLegacyFile && (
                  <HeaderButton icon={<Eye size={15}/>} label="File ký số cũ" onClick={() => openLegacyFile(false)} />
                )}
                {canEditSelected && (
                  <HeaderButton icon={<Pencil size={15}/>} label="Chỉnh sửa" onClick={() => openEdit(selected)} />
                )}
              </>
            }
          />
        }
        document={
          <>
            {(hasDraft || hasLegacyFile) && (
              <SegmentedTabs
                ariaLabel="Chọn nội dung cột tài liệu"
                value={docTab}
                onChange={setDetailDocTab}
                items={[
                  ...(hasDraft ? [{ key: "file" as const, label: selectedApproval ? "Phiếu đã duyệt" : "Phiếu (chưa duyệt)", icon: FileText }] : []),
                  { key: "content" as const, label: "Danh sách chuyến", icon: Truck },
                  ...(hasLegacyFile ? [{ key: "legacy" as const, label: "File ký số cũ", icon: Eye }] : []),
                ]}
              />
            )}
            {docTab === "legacy" && st?.fileHienTai ? (
              <DocViewer
                key={st.fileHienTai}
                active={isDesktop || detailMobileTab === "doc"}
                endpoint={`/api/signing/requests/${st.yeuCauId}/file-url`}
                kind="pdf"
                fileExt="pdf"
                label={`${st.trangThai === "hoan_tat" ? "Bản đã ký số (trước khi chuyển sang phê duyệt)" : "Bản ký số dở dang"} · PDF`}
              />
            ) : docTab === "file" ? (
              <DocViewer
                key={`entry-${selected.id}`}
                active={isDesktop || detailMobileTab === "doc"}
                loadBytes={loadDraftPdf}
                sourceKey={`entry-${selected.id}-${trips.length}-${totalFresh}-${totalDry}-${approvalStatus}-${selected.duyet_luc || ""}`}
                kind="pdf"
                fileExt="pdf"
                label={`${selectedApproval ? "Phiếu đã duyệt" : "Phiếu chưa duyệt"} · PDF`}
              />
            ) : tripTable}
          </>
        }
        inspector={
          <>
            <StatusSummaryBar
              domain="dispatch_approval"
              status={approvalStatus}
              meta={
                <span className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span>Sản lượng:</span>
                  <StatusBadge domain="dispatch_progress" status={getEntryProgress(selected.rows)} />
                  {approvalStatus === "da_duyet" && approvalLine(selected) && (
                    <span className="inline-flex items-center gap-1 text-slate-500">
                      <Check size={12} className="text-emerald-600" strokeWidth={3}/> {approvalLine(selected)}
                    </span>
                  )}
                </span>
              }
            />
            <SignActionBox primary={primary} secondary={secondary} danger={danger} />
            <InspectorCard
              title="Tiến trình duyệt"
              icon={FileText}
              actions={<span className="text-[11.5px] font-semibold text-slate-400">{approvalDoneCount}/{approvalTimeline.length} bước</span>}
            >
              <div className="space-y-3">
                <TimelineSteps steps={approvalTimeline} compact />
                <TimelineProgress done={approvalDoneCount} total={approvalTimeline.length} />
              </div>
            </InspectorCard>
            <InspectorCard title="Tổng hợp" icon={Weight}>
              <MetaList>
                <MetaRow label="Số chuyến" value={`${trips.length} chuyến · ${new Set(trips.map(r => r.so_xe).filter(Boolean)).size} xe`} />
                <MetaRow label="Tổng KL tươi" value={`${totalFresh.toLocaleString()} kg`} mono />
                <MetaRow label="Tổng KL khô" value={`${totalDry.toLocaleString()} kg`} mono />
                <MetaRow label="Tổng quãng đường" value={`${totalKm.toLocaleString()} km`} mono />
              </MetaList>
            </InspectorCard>
          </>
        }
      />
      {deleteConfirmNode}
      {reasonDialogNode}
      {routeModalNode}
    </div>
    )
  }

  // Render: ADD / EDIT
  return (
    <div>
      <ToastNotification/>

      {/* Page title */}
      <div className="flex items-center gap-3 mb-4">
        <button onClick={() => { setView("list"); setEditId(null) }}
          className="p-2 hover:bg-slate-100 rounded-xl transition-colors"><X size={18}/></button>
        <h1 className="text-xl font-extrabold text-slate-800">
          {editId ? "Sửa bảng phân xe" : "Bảng phân xe vận chuyển"}
        </h1>
        {clonedFrom && !editId && (
          <span className="px-2.5 py-0.5 bg-violet-100 text-violet-700 text-xs font-bold rounded-full">
            Nhân bản từ {clonedFrom.split("-").reverse().join("/")}
          </span>
        )}
        <button onClick={() => void exportPlanImage("form", formNgay, formRows, formDayChuyen)}
          disabled={planImageBusy !== null}
          title="Xuất ảnh phiếu điều xe kế hoạch để gửi tài xế (không cần lưu trước)"
          className="ml-auto flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-cyan-700 border border-cyan-200 hover:bg-cyan-50 rounded-lg disabled:opacity-50">
          {planImageBusy === "form" ? <Loader2 size={13} className="animate-spin"/> : <ImageIcon size={13}/>} Ảnh phiếu điều xe
        </button>
      </div>

      {/* Dây chuyền — luôn đặt đầu tiên */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-3">
        <label className="text-xs font-bold text-slate-600 block mb-2">Dây chuyền <span className="text-red-500">*</span></label>
        <div className="flex gap-3 items-center">
          {["Mủ tạp", "Mủ nước"].map(dc => (
            <button key={dc} type="button" onClick={() => setFormDayChuyen(dc)}
              className={`px-5 py-2 rounded-xl text-sm font-bold border-2 transition-all ${
                formDayChuyen === dc
                  ? "border-emerald-500 bg-emerald-50 text-emerald-700"
                  : "border-slate-200 bg-white text-slate-500 hover:border-slate-300"
              }`}>{dc}</button>
          ))}
          <span className="text-xs text-slate-400 ml-2">
            {formDayChuyen === "Mủ tạp" ? "→ Ngăn lưu · NL: Mủ chén / Đông chén / Đông khối / Mủ dây" : "→ Hồ chứa · NL: Mủ nước"}
          </span>
        </div>
      </div>

      {/* Header form — 3 columns */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 mb-3">
        <div className="grid grid-cols-3 gap-4">
          <div>
            <label className="text-xs font-bold text-slate-600 block mb-1.5">Ngày vận chuyển</label>
            <DateTextInput value={formNgay} onChange={setFormNgay}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"/>
          </div>
          <div>
            <label className="text-xs font-bold text-slate-600 block mb-1.5">Nhà máy (điểm đến)</label>
            <input value={factoryName} disabled
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm bg-slate-50 text-slate-500 cursor-not-allowed"/>
          </div>
          <div>
            <label className="text-xs font-bold text-slate-600 block mb-1.5">Chứng nhận</label>
            <select value={formCN} onChange={e => setFormCN(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500">
              {(factoryCode === "cuaparis" ? ["PEFC CS","PEFC FM","Không"] : ["PEFC CS","Không"]).map(c => <option key={c}>{c}</option>)}
            </select>
          </div>
        </div>
      </div>

      {/* Toolbar — info bar + action buttons */}
      <div className="flex items-center justify-between mb-3 bg-amber-50 border border-amber-200 rounded-xl px-4 py-2">
        <p className="text-xs text-amber-700 flex items-center gap-1.5">
          <Info size={14}/> Lộ trình: chọn từng điểm theo đội.
        </p>
        <div className="flex gap-2 flex-wrap">
          {!editId && (
            <button onClick={() => setKlModal(true)}
              className="flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-orange-600 hover:bg-orange-50 border border-orange-300 rounded-lg transition-colors">
              <Weight size={12}/> Nhập KL
            </button>
          )}
          <button onClick={downloadGeoJSON}
            className="flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-blue-600 hover:bg-blue-50 border border-blue-300 rounded-lg transition-colors">
            <MapIcon size={12}/> GeoJSON
          </button>
          <button onClick={() => void handleAddRequiredNote()}
            className="flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-amber-700 hover:bg-amber-100 border border-amber-300 rounded-lg transition-colors">
            <Plus size={12}/> Thêm mã nguồn gốc
          </button>
          <button onClick={clearAllVehicles}
            className="flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-orange-600 hover:bg-orange-50 border border-orange-200 rounded-lg transition-colors">
            <UserX size={12}/> Xóa xe
          </button>
          <button onClick={() => setFormRows(r => {
            const lastC = [...r].reverse().find(x => (x.nh3_c_pct || "").trim())?.nh3_c_pct || "5"
            return [...r, { ...emptyRow(), nh3_c_pct: lastC }]
          })}
            className="flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors">
            <Plus size={12}/> Thêm xe
          </button>
        </div>
      </div>

      {/* Compact table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 shadow-sm mb-4">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              {(formDayChuyen === "Mủ nước"
                ? ["Xe","Chuyến","Tài xế","Điểm GN","Đội lớn","Đội nhỏ","Phiên","Lô thu hoạch","Lộ trình","Km","NH3 cấp","C% NH3","Ghi chú","Mã nguồn gốc",""]
                : ["Xe","Chuyến","Tài xế","Điểm GN","Đội lớn","Đội nhỏ","Phiên","Lô thu hoạch","Lộ trình","Km","Ghi chú","Mã nguồn gốc",""]
              ).map(h => (
                <th key={h} className="px-3 py-2.5 text-left text-xs font-bold text-slate-500 uppercase tracking-wide whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {formRows.map((row, idx) => (
              <tr key={row.uid}
                className={`${row.locked ? "bg-slate-50 opacity-70" : "hover:bg-amber-50"} transition-colors`}>

                {/* Xe */}
                <td className="px-2 py-1.5">
                  <select value={row.so_xe} disabled={!!row.locked}
                    onChange={e => updateRow(idx,"so_xe",e.target.value)}
                    className="w-20 px-2 py-1 border border-slate-300 rounded-lg text-xs disabled:bg-transparent disabled:border-transparent outline-none focus:border-emerald-400">
                    <option value="">--</option>
                    {vehicleOptions.map(v => <option key={v.key} value={v.ma_hieu}>{v.ma_hieu}</option>)}
                  </select>
                </td>

                {/* Chuyến — read-only badge */}
                <td className="px-2 py-1.5">
                  <span className={`px-2 py-0.5 rounded text-xs font-bold ${
                    row.chuyen === 1 ? "bg-blue-100 text-blue-700" : "bg-purple-100 text-purple-700"
                  }`}>{row.chuyen}</span>
                  {row._warn && <span className="ml-1 text-red-500 text-[10px]" title={row._warn}>⚠</span>}
                </td>

                {/* Tài xế — dropdown */}
                <td className="px-2 py-1.5">
                  {row.locked
                    ? <span className="text-slate-600 text-xs">{row.tai_xe}</span>
                    : <select value={row.tai_xe} onChange={e => updateRow(idx,"tai_xe",e.target.value)}
                        className="w-32 px-2 py-1 border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-400">
                        <option value="">-- Chọn --</option>
                        {driverOptions.map(d => <option key={d} value={d}>{d}</option>)}
                      </select>
                  }
                </td>

                {/* Điểm GN */}
                <td className="px-2 py-1.5 min-w-[140px]">
                  {row.locked
                    ? <span className="text-slate-600">{row.diem_gn.join(", ") || "—"}</span>
                    : <SmartMultiSelect options={deliveryPoints.map(d => d.ma_lo)} selected={row.diem_gn} labels={deliveryPointLabels}
                        disabledOptions={BLOCKED_DELIVERY_POINT_SET} disabledHint="Không có nhà đội"
                        onChange={val => updateRow(idx,"diem_gn",val)} placeholder="Chọn điểm..."/>
                  }
                </td>

                {/* Đội lớn */}
                <td className="px-2 py-1.5 text-slate-600 font-semibold whitespace-nowrap">
                  {formatDoiLabel(resolveAllowedDoi(row.diem_gn))}
                </td>

                {/* Đội nhỏ — chỉ đọc, suy từ điểm GN */}
                <td className="px-2 py-1.5 text-slate-600 whitespace-nowrap">
                  {resolveTripDoiNhos(row.diem_gn, deliveryPoints).join(", ") || "—"}
                </td>

                {/* Phiên */}
                <td className="px-2 py-1.5 min-w-[130px]">
                  {row.locked
                    ? <span className="text-slate-600">{row.phien.join(", ") || "—"}</span>
                    : row.diem_gn.length < 2
                      ? <SmartMultiSelect
                          options={["Phiên A","Phiên B","Phiên C","Phiên D"]}
                          selected={row.phien}
                          onChange={val => updateRow(idx,"phien",val)}
                          placeholder="Chọn phiên..."/>
                      : <div className="space-y-1">
                          <button
                            onClick={() => toggleStopsDetailMode(idx)}
                            className="text-[10px] text-blue-500 underline leading-none">
                            {row.stops_detail ? "Chung tất cả" : "Riêng từng điểm"}
                          </button>
                          {row.stops_detail
                            ? row.diem_gn.map(dgn => {
                                const entry = row.stops_detail!.find(s => s.diem === dgn) ?? { diem: dgn, phien: [] }
                                return (
                                  <div key={dgn} className="flex items-center gap-1">
                                    <span className="text-[10px] font-mono w-7 shrink-0 text-slate-500">{dgn}</span>
                                    <SmartMultiSelect
                                      options={["Phiên A","Phiên B","Phiên C","Phiên D"]}
                                      selected={entry.phien}
                                      onChange={val => updateStopPhien(idx, dgn, val as string[])}
                                      placeholder="Phiên..."/>
                                  </div>
                                )
                              })
                            : <SmartMultiSelect
                                options={["Phiên A","Phiên B","Phiên C","Phiên D"]}
                                selected={row.phien}
                                onChange={val => updateRow(idx,"phien",val)}
                                placeholder="Chọn phiên..."/>
                          }
                        </div>
                  }
                </td>

                {/* Lô thu hoạch — chip list */}
                <td className="px-2 py-1.5 max-w-[130px]">
                  {(row.lo_thu_hoach?.length ?? 0) > 0
                    ? <div className="flex flex-wrap gap-0.5">
                        {row.lo_thu_hoach.slice(0,4).map(l => (
                          <span key={l} className="px-1 py-0.5 bg-emerald-50 text-emerald-700 rounded text-[10px]">{l}</span>
                        ))}
                        {row.lo_thu_hoach.length > 4 && <span className="text-slate-400 text-[10px]">+{row.lo_thu_hoach.length - 4}</span>}
                      </div>
                    : <span className="text-slate-300">—</span>
                  }
                </td>

                {/* Lộ trình — lọc theo đội của Điểm GN; giữ đúng thứ tự đi, sắp lại bằng ↑/↓ */}
                <td className="px-2 py-1.5 min-w-[150px]">
                  {row.locked
                    ? <span className="text-slate-600 whitespace-nowrap">{row.lo_trinh.join(" → ") || "—"}</span>
                    : (() => {
                        const allowed = resolveAllowedDoi(row.diem_gn)
                        const opts = allowed.length > 0
                          ? deliveryPoints.filter(d => allowed.includes(d.doi)).map(d => d.ma_lo)
                          : deliveryPoints.map(d => d.ma_lo)
                        return (
                          <div className="space-y-1">
                            <SmartMultiSelect options={opts} selected={row.lo_trinh} labels={deliveryPointLabels}
                              disabledOptions={BLOCKED_DELIVERY_POINT_SET} disabledHint="Không có nhà đội"
                              onChange={val => updateRow(idx,"lo_trinh",val)} placeholder="Chọn lộ trình..."/>
                            {row.lo_trinh.length > 1 && (
                              <div className="flex flex-wrap items-center gap-0.5">
                                {row.lo_trinh.map((code, pos) => (
                                  <span key={`${code}-${pos}`} className="inline-flex items-center gap-0.5">
                                    {pos > 0 && <span className="text-slate-400">→</span>}
                                    <span className="inline-flex items-center rounded bg-sky-50 px-1 py-0.5 text-[10px] font-semibold text-sky-700">
                                      <button type="button" onClick={() => moveLoTrinh(idx, pos, -1)} disabled={pos === 0}
                                        title="Lên trước" className="text-sky-500 hover:text-sky-800 disabled:opacity-25">
                                        <ArrowUp size={10}/>
                                      </button>
                                      {code}
                                      <button type="button" onClick={() => moveLoTrinh(idx, pos, 1)} disabled={pos === row.lo_trinh.length - 1}
                                        title="Xuống sau" className="text-sky-500 hover:text-sky-800 disabled:opacity-25">
                                        <ArrowDown size={10}/>
                                      </button>
                                    </span>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )
                      })()
                  }
                </td>

                {/* Km + Nút xem/điều chỉnh lộ trình thực tế */}
                <td className="px-2 py-1.5 text-center font-bold text-slate-700 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5">
                    <span>{row.so_km ? `${row.so_km} km` : "—"}</span>
                    <button
                      type="button"
                      title="Xem & điều chỉnh lộ trình thực tế"
                      onClick={() =>
                        setRouteModalTarget({
                          mode: "form",
                          rowIndex: idx,
                          tripLabel: `${row.so_xe || `Dòng ${idx + 1}`} · Chuyến ${row.chuyen}${row.tai_xe ? ` · ${row.tai_xe}` : ""}`,
                          diemGn: row.diem_gn || [],
                          loTrinh: row.lo_trinh || [],
                          canEditTrip: !row.locked,
                        })
                      }
                      className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 transition-colors"
                    >
                      <MapIcon size={12} />
                    </button>
                  </span>
                </td>

                {/* NH3 cấp xe (chỉ Mủ nước) */}
                {formDayChuyen === "Mủ nước" && (() => {
                  const capNum = parseFloat(String(row.nh3_cap || "").replace(",", "."))
                  const cNum = parseFloat(String((row.nh3_c_pct || "").trim() || "5").replace(",", "."))
                  const std10 = Number.isFinite(capNum) && capNum > 0 && Number.isFinite(cNum) && cNum > 0
                    ? Math.round(((capNum * cNum) / 10) * 100) / 100
                    : null
                  const xeK = nh3XeKey(row.so_xe)
                  const firstOfXe = !!xeK && formRows.findIndex((r) => nh3XeKey(r.so_xe) === xeK) === idx
                  const duLit = xeK ? nh3DuLit(xeK, nh3CPctOf(row)) : 0
                  const limLit = xeK ? nh3RowLimit(formRows, idx) : nh3DefaultLit
                  const overLim = !!xeK && !row.locked && nh3Num(row.nh3_cap) > limLit + 0.001
                  return (
                    <>
                      <td className="px-2 py-1.5 whitespace-nowrap">
                        {row.locked ? (
                          <span className="text-xs font-semibold text-slate-700">{row.nh3_cap || "—"}</span>
                        ) : (
                          <input
                            inputMode="decimal"
                            value={row.nh3_cap || ""}
                            onChange={e => updateRow(idx, "nh3_cap", e.target.value)}
                            placeholder="0"
                            title={xeK ? `Tối đa ${limLit.toLocaleString("vi-VN")} lít cho xe ${xeK} trong ngày` : "Lượng dung dịch NH3 cấp cho xe"}
                            className={`w-16 px-2 py-1 border rounded-lg text-xs text-right outline-none focus:border-blue-500 ${overLim ? "border-red-400 bg-red-50" : "border-slate-300"}`}
                          />
                        )}
                        {overLim ? (
                          <span className="block text-[10px] font-bold text-red-600">≤ {limLit.toLocaleString("vi-VN")}</span>
                        ) : std10 != null ? (
                          <span className="block text-[10px] font-semibold text-blue-700">= {std10} (10%)</span>
                        ) : null}
                        {firstOfXe && duLit > 0 && (
                          <span className="mt-0.5 flex items-center gap-1">
                            <span className="rounded bg-amber-100 px-1 text-[10px] font-bold text-amber-800" title={`NH3 còn dư trên xe ${xeK} từ ngày trước (chưa xác nhận trả)`}>
                              Dư {duLit.toLocaleString("vi-VN")}
                            </span>
                            <button type="button" disabled={nh3Returning === xeK}
                              onClick={() => void handleNh3Return(xeK)}
                              title="Xác nhận xe đã trả hết NH3 dư về kho ⇒ được cấp đủ mặc định"
                              className="rounded border border-amber-300 bg-white px-1 text-[10px] font-bold text-amber-800 hover:bg-amber-50 disabled:opacity-50">
                              {nh3Returning === xeK ? "..." : "Đã trả"}
                            </button>
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 whitespace-nowrap">
                        {row.locked ? (
                          <span className="text-xs text-slate-600">{row.nh3_c_pct ? `${row.nh3_c_pct}%` : "—"}</span>
                        ) : (
                          <div>
                            <input
                              inputMode="decimal"
                              value={row.nh3_c_pct ?? "5"}
                              onChange={e => updateRow(idx, "nh3_c_pct", e.target.value)}
                              placeholder="5"
                              title="Nồng độ NH3 (%) cấp cho xe (vd 5)"
                              className="w-14 px-2 py-1 border border-slate-300 rounded-lg text-xs text-right outline-none focus:border-blue-500"
                            />
                            {idx === 0 && formRows.length > 1 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const val = (row.nh3_c_pct || "").trim() || "5"
                                  setFormRows(prev => prev.map(x => (x.locked ? x : { ...x, nh3_c_pct: val })))
                                }}
                                className="mt-0.5 block text-[10px] font-bold text-blue-600 hover:underline"
                                title="Áp cùng nồng độ C% này cho mọi xe chưa khoá"
                              >
                                Áp tất cả
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </>
                  )
                })()}

                {/* Ghi chú tự do — gửi tài xế (in lên ảnh phiếu điều xe) */}
                <td className="px-2 py-1.5 min-w-[150px]">
                  {row.locked
                    ? <span className="text-slate-500 text-xs block max-w-40 truncate" title={row.ghi_chu_tu_do}>{row.ghi_chu_tu_do || "—"}</span>
                    : <input
                        value={row.ghi_chu_tu_do || ""}
                        onChange={e => updateRow(idx, "ghi_chu_tu_do", e.target.value)}
                        placeholder="Ghi chú gửi tài xế..."
                        className="w-36 px-2 py-1 border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-400 placeholder:text-slate-300"
                      />
                  }
                </td>

                {/* Ký hiệu KT */}
                <td className="px-2 py-1.5 min-w-[140px]">
                  {row.locked
                    ? <span className="text-slate-700 font-mono font-semibold text-xs">{row.ghi_chu || "—"}</span>
                    : <RequiredNoteSelect
                        factoryId={factoryId}
                        value={row.ghi_chu || ""}
                        onChange={v => updateRow(idx,"ghi_chu",v)}
                        className="w-32 px-2 py-1 border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-400"
                        onError={showToast}
                        placeholder="Điền khi xe về"
                      />
                  }
                </td>

                {/* Lock / Delete */}
                <td className="px-2 py-1.5">
                  {row.locked
                    ? <button onClick={() => updateRow(idx,"locked",false)}
                        title="Mở khóa" className="p-1.5 text-amber-500 hover:bg-amber-50 rounded-lg transition-colors">
                        <Lock size={14}/>
                      </button>
                    : <div className="flex gap-0.5">
                        <button onClick={() => cloneRow(idx)}
                          title="Nhân bản dòng" className="p-1.5 text-violet-400 hover:bg-violet-50 rounded-lg transition-colors">
                          <Copy size={14}/>
                        </button>
                        <button onClick={() => updateRow(idx,"locked",true)}
                          title="Khóa hàng" className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg transition-colors">
                          <Unlock size={14}/>
                        </button>
                        <button onClick={() => removeRow(idx)}
                          className="p-1.5 text-red-400 hover:bg-red-50 rounded-lg transition-colors">
                          <X size={14}/>
                        </button>
                      </div>
                  }
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Save footer */}
      <div className="flex justify-end gap-3">
        <button onClick={() => { setView("list"); setEditId(null) }}
          className="px-5 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Hủy</button>
        <button onClick={handleSave} disabled={saving}
          className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-xl shadow-md disabled:opacity-50 transition-all">
          {saving ? "Đang lưu..." : editId ? "Lưu thay đổi" : "Lưu bảng phân xe"}
        </button>
      </div>

      {/* Modal Nhập KL */}
      {klModal && (
        <ModalShell
          title={<span className="flex items-center gap-2"><Weight size={18} className="text-orange-500"/> Nhập khối lượng</span>}
          onClose={() => setKlModal(false)}
          maxWidth="4xl"
          bodyClassName="overflow-x-auto"
          footer={
            <button onClick={() => setKlModal(false)}
              className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition-all">Xong</button>
          }
        >
              {/* KL badge dây chuyền */}
              <div className="mb-3 flex items-center gap-2">
                <span className={`px-3 py-1 rounded-full text-xs font-bold ${
                  formDayChuyen === "Mủ nước" ? "bg-blue-100 text-blue-700" : "bg-amber-100 text-amber-700"
                }`}>{formDayChuyen}</span>
                <span className="text-xs text-slate-400">
                  {formDayChuyen === "Mủ tạp" ? "4 nhóm: Mủ chén · Đông chén · Đông khối · Mủ dây" : "1 nhóm: Mủ nước"}
                </span>
              </div>

              {formDayChuyen === "Mủ tạp" ? (
              <table className="w-full text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-2 text-left font-bold text-slate-500 whitespace-nowrap" rowSpan={2}>Xe</th>
                    <th className="px-3 py-2 text-left font-bold text-slate-500 whitespace-nowrap" rowSpan={2}>Tài xế</th>
                    <th className="px-3 py-2 text-center font-bold text-lime-600 whitespace-nowrap border-l border-slate-200" colSpan={3}>Mủ chén</th>
                    <th className="px-3 py-2 text-center font-bold text-amber-600 whitespace-nowrap border-l border-slate-200" colSpan={3}>Đông chén</th>
                    <th className="px-3 py-2 text-center font-bold text-blue-600 whitespace-nowrap border-l border-slate-200" colSpan={3}>Đông khối</th>
                    <th className="px-3 py-2 text-center font-bold text-emerald-600 whitespace-nowrap border-l border-slate-200" colSpan={3}>Mủ dây</th>
                  </tr>
                  <tr className="text-[10px]">
                    {["Tươi (kg)","DRC%","Khô","Tươi (kg)","DRC%","Khô","Tươi (kg)","DRC%","Khô","Tươi (kg)","DRC%","Khô"].map((h,i) => (
                      <th key={i} className={`px-2 py-1 font-bold text-slate-400 whitespace-nowrap ${i===0||i===3||i===6||i===9?"border-l border-slate-200":""}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {formRows.map((row, idx) => (
                    <tr key={row.uid} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-bold text-emerald-700 whitespace-nowrap">{row.so_xe || "—"}</td>
                      <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{row.tai_xe}</td>
                      <td className="px-2 py-2 border-l border-slate-100">
                        <input value={row.kl_ct} onChange={e => updateRow(idx,"kl_ct",e.target.value)}
                          placeholder="0" className="w-20 px-2 py-1 border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-400"/>
                      </td>
                      <td className="px-2 py-2">
                        <input value={row.drc_c} onChange={e => updateRow(idx,"drc_c",e.target.value)}
                          placeholder="0" className="w-14 px-2 py-1 border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-400"/>
                      </td>
                      <td className="px-2 py-2 font-semibold text-lime-700 whitespace-nowrap">{row.kl_ck || "—"}</td>
                      <td className="px-2 py-2 border-l border-slate-100">
                        <input value={row.kl_dct} onChange={e => updateRow(idx,"kl_dct",e.target.value)}
                          placeholder="0" className="w-20 px-2 py-1 border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-400"/>
                      </td>
                      <td className="px-2 py-2">
                        <input value={row.drc_dc} onChange={e => updateRow(idx,"drc_dc",e.target.value)}
                          placeholder="0" className="w-14 px-2 py-1 border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-400"/>
                      </td>
                      <td className="px-2 py-2 font-semibold text-amber-700 whitespace-nowrap">{row.kl_dck || "—"}</td>
                      <td className="px-2 py-2 border-l border-slate-100">
                        <input value={row.kl_dkt} onChange={e => updateRow(idx,"kl_dkt",e.target.value)}
                          placeholder="0" className="w-20 px-2 py-1 border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-400"/>
                      </td>
                      <td className="px-2 py-2">
                        <input value={row.drc_dk} onChange={e => updateRow(idx,"drc_dk",e.target.value)}
                          placeholder="0" className="w-14 px-2 py-1 border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-400"/>
                      </td>
                      <td className="px-2 py-2 font-semibold text-blue-700 whitespace-nowrap">{row.kl_dkk || "—"}</td>
                      <td className="px-2 py-2 border-l border-slate-100">
                        <input value={row.kl_dt} onChange={e => updateRow(idx,"kl_dt",e.target.value)}
                          placeholder="0" className="w-20 px-2 py-1 border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-400"/>
                      </td>
                      <td className="px-2 py-2">
                        <input value={row.drc_d} onChange={e => updateRow(idx,"drc_d",e.target.value)}
                          placeholder="65" className="w-14 px-2 py-1 border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-400"/>
                      </td>
                      <td className="px-2 py-2 font-semibold text-emerald-700 whitespace-nowrap">{row.kl_dk || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              ) : (
              <table className="w-full text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-2 text-left font-bold text-slate-500 whitespace-nowrap" rowSpan={2}>Xe</th>
                    <th className="px-3 py-2 text-left font-bold text-slate-500 whitespace-nowrap" rowSpan={2}>Tài xế</th>
                    <th className="px-3 py-2 text-center font-bold text-blue-600 whitespace-nowrap border-l border-slate-200" colSpan={3}>Mủ nước</th>
                  </tr>
                  <tr className="text-[10px]">
                    {["Tươi (kg)","DRC%","Khô"].map((h,i) => (
                      <th key={i} className={`px-2 py-1 font-bold text-slate-400 whitespace-nowrap ${i===0?"border-l border-slate-200":""}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {formRows.map((row, idx) => (
                    <tr key={row.uid} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-bold text-emerald-700 whitespace-nowrap">{row.so_xe || "—"}</td>
                      <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{row.tai_xe}</td>
                      <td className="px-2 py-2 border-l border-slate-100">
                        <input value={row.kl_mn} onChange={e => updateRow(idx,"kl_mn",e.target.value)}
                          placeholder="0" className="w-24 px-2 py-1 border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-400"/>
                      </td>
                      <td className="px-2 py-2">
                        <input value={row.drc_mn} onChange={e => updateRow(idx,"drc_mn",e.target.value)}
                          placeholder="0" className="w-14 px-2 py-1 border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-400"/>
                      </td>
                      <td className="px-2 py-2 font-semibold text-blue-700 whitespace-nowrap">{row.kl_mnk || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              )}
        </ModalShell>
      )}
      {routeModalNode}
    </div>
  )
}
