"use client"

import { ReasonConfirmDialog } from "../../../_components/reason-confirm-dialog"
import { MobileSignBar, pickReturnAction } from "../../../_components/doc-ui/mobile-sign-bar"

import { Fragment, useCallback, useEffect, useRef, useState } from "react"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { supabase } from "@/lib/supabase"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { getErrorMessage } from "@/lib/error-message"
import { DocFileCard } from "@/app/dashboard/_components/doc-ui/doc-file-card"
import { getActiveFactoryId, getFreshAuthSession, hasPermission, type SessionUser } from "@/lib/auth"
// Vá bảo mật 2026-09-20: bucket iso-documents đang chuyển private — mọi nơi mở/tải file/ảnh
// chữ ký phải mint Signed URL qua route xác thực thay vì đọc thẳng cột file_*_url/getPublicUrl
// (trước đây dùng buildStorageDownloadUrl + <a href> trực tiếp trên URL public).
import { fetchSecureUrl, openSecureFile } from "../../../_components/secure-file-open"
import { IsoShell } from "../../_components/iso-shell"
import { ModalShell } from "../../../_components/modal-shell"
import { PinDialog } from "../../../_components/doc-ui/pin-dialog"
import {
  TRANG_THAI_LABEL,
  TRANG_THAI_COLOR,
  LOAI_TAI_LIEU_LABEL,
  LOAI_PHONG_BAN_MAP,
  PHONG_BAN_OPTIONS,
  ISO_STANDARD_FALLBACK,
  buildMaTaiLieu,
  buildMaTaiLieuCon,
  parseMaTaiLieuCon,
  parseParentCode,
  isoDocumentTypeFallback,
  emptyIsoForm,
  fmtDate,
  type IsoDocument,
  type IsoDocumentForm,
  type IsoDocumentTypeMaster,
  type IsoStandard,
  type SignAsType,
} from "../../_components/iso-types"
import { canOpenIsoFile, EXPIRED_FILE_HINT } from "../../_components/iso-file-access"
import { IsoBatchSignModal } from "../../_components/iso-batch-sign-modal"
import {
  Save,
  Upload,
  FileText,
  Eye,
  Download,
  Send,
  CheckCircle2,
  AlertTriangle,
  X,
  Loader2,
  RotateCcw,
  Lock,
  Share2,
  ChevronUp,
  FileSignature,
  Edit3,
  Undo2,
  Tag,
  Layers,
  Building,
  Calendar,
  Clock,
  ShieldCheck,
  Award,
  GitBranch,
  PenLine,
} from "lucide-react"
import {
  DetailCard,
  DetailFieldItem,
  DetailQrBox,
} from "@/app/dashboard/_components/detail-view-ui"
import Link from "next/link"
import { DistributionModal } from "../../_components/distribution-modal"
import { ISO_STEP_COLORS } from "@/lib/signing/template-colors"
import { DetailPageHeader, HeaderButton } from "@/app/dashboard/_components/doc-ui/detail-page-header"
import { SignActionBox, type SignAction } from "@/app/dashboard/_components/doc-ui/sign-action-box"
import { TimelineSteps, TimelineProgress, type TimelineStepItem } from "@/app/dashboard/_components/doc-ui/timeline-steps"
import { InspectorCard, StatusSummaryBar } from "@/app/dashboard/_components/doc-ui/inspector-card"
import { DocViewer } from "@/app/dashboard/_components/doc-ui/doc-viewer"
import { HeaderQr } from "@/app/dashboard/_components/doc-ui/header-qr"
import { useIsDesktop } from "@/app/dashboard/_components/doc-ui/use-is-desktop"
import { extFromStorageUrl } from "@/lib/storage-download"
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs"
import { IsoDistributionTab } from "../../_components/iso-distribution-tab"
import { authFetch } from "@/lib/auth-fetch"
import { canCreateIsoDocument, canViewIsoLibrary, readCachedIsoUser } from "../../_components/iso-access"

/**
 * GĐ3 phân quyền ISO — ai được mở trang chi tiết một tài liệu:
 * - Có `iso.view_library`: mở được bản có hiệu lực; bản hết hiệu lực cần thêm
 *   `iso.view_het_hieu_luc`; bản nháp / đang luân chuyển chỉ người tham gia.
 * - Không có `iso.view_library`: chỉ người tham gia.
 * "Người tham gia" = tạo / soạn / xem xét / phê duyệt (cả bộ cha/con qua RPC
 * `iso_doc_family_participant` của GĐ1) HOẶC người được phân phối tài liệu (hoặc tài liệu cha).
 * Nhờ vậy link trong "Việc của tôi", thông báo, Kho, QR của người ký luôn mở được.
 * Bị chặn ở bản hết hiệu lực → kèm bản thay thế đang có hiệu lực (mirror findReplacement của
 * api/iso/public-doc/[id]/route.ts).
 */
type IsoDocAccess = { allowed: boolean; expired?: boolean; replacementId?: string | null }

async function resolveIsoDocAccess(
  docId: string,
  fid: string,
  uid: string,
  viewer: SessionUser | null,
): Promise<IsoDocAccess> {
  if (viewer?.role === "admin") return { allowed: true }
  const { data: row } = await supabase
    .from("iso_documents")
    .select("id, parent_doc_id, trang_thai, ma_tai_lieu, ma_tai_lieu_moi, created_by, soan_thao_user_id, xem_xet_user_id, phe_duyet_user_id")
    .eq("id", docId)
    .eq("factory_id", fid)
    .maybeSingle()
  // Không đọc được bản ghi → để luồng cũ hiện "Không tìm thấy tài liệu".
  if (!row) return { allowed: true }

  const hasLibrary = canViewIsoLibrary(viewer)
  const expired = row.trang_thai === "het_hieu_luc"
  const openByPermission =
    hasLibrary &&
    (row.trang_thai === "co_hieu_luc" || (expired && hasPermission(viewer, "iso.view_het_hieu_luc")))
  if (openByPermission) return { allowed: true }

  if ([row.created_by, row.soan_thao_user_id, row.xem_xet_user_id, row.phe_duyet_user_id].includes(uid)) {
    return { allowed: true }
  }
  const { data: inFamily } = await supabase.rpc("iso_doc_family_participant", {
    p_doc_id: row.id,
    p_parent_id: row.parent_doc_id,
    p_user_id: uid,
  })
  if (inFamily === true) return { allowed: true }
  const docIds = [row.id, row.parent_doc_id].filter(Boolean) as string[]
  const { data: recipientRows } = await supabase
    .from("iso_distribution_recipients")
    .select("id")
    .eq("recipient_user_id", uid)
    .in("iso_document_id", docIds)
    .limit(1)
  if ((recipientRows?.length || 0) > 0) return { allowed: true }

  if (!expired) return { allowed: false }
  // Tìm bản thay thế: (1) theo mã mới / cùng mã đang có hiệu lực, (2) bản mới ghi ma_tai_lieu_cu.
  // 2 truy vấn .eq() rời — không dùng .or() vì mã tài liệu có thể chứa ký tự đặc biệt.
  let replacementId: string | null = null
  const targetCode = (row.ma_tai_lieu_moi as string | null) || (row.ma_tai_lieu as string | null)
  if (targetCode) {
    const { data: same } = await supabase
      .from("iso_documents").select("id").eq("factory_id", fid)
      .eq("trang_thai", "co_hieu_luc").eq("ma_tai_lieu", targetCode).neq("id", row.id).limit(1)
    replacementId = (same?.[0]?.id as string | undefined) ?? null
  }
  if (!replacementId && row.ma_tai_lieu) {
    const { data: byOld } = await supabase
      .from("iso_documents").select("id").eq("factory_id", fid)
      .eq("trang_thai", "co_hieu_luc").eq("ma_tai_lieu_cu", row.ma_tai_lieu).neq("id", row.id).limit(1)
    replacementId = (byOld?.[0]?.id as string | undefined) ?? null
  }
  return { allowed: false, expired: true, replacementId }
}

type ProfileOption = {
  id: string
  full_name: string
  username: string
  role: string
}

type UploadedMainFile = {
  name: string
  url: string
}

type ChildUploadFile = UploadedMainFile

type ChildDraftRow = {
  id: string
  loai_tai_lieu: string
  ten_tai_lieu: string
  so_hieu: string
  lan_ban_hanh: string
  ghi_chu: string
  file_url: string | null
  file_name: string | null
}

type ChildReviewRow = {
  id: string
  old_doc_id: string
  ma_tai_lieu_cu: string
  ten_tai_lieu_cu: string
  loai_tai_lieu: string
  lan_sua_doi: string
  doi_ma: boolean
  ma_tai_lieu_moi: string
  ten_tai_lieu_moi: string
  file_url: string | null
  file_name: string | null
}

type PinModalAction = "gui_xem_xet" | "gui_phe_duyet" | "phe_duyet" | "tra_ve" | "khong_xem_xet" | "tu_choi_phe_duyet" | "gui_lai_phe_duyet" | "tra_ve_nhap"

type ExtraSignPlacement = {
  page: number
  x: number
  y: number
  width: number
  height: number
  showSignature?: boolean
  showSignerName?: boolean
  nameX?: number
  nameY?: number
  nameWidth?: number
  nameHeight?: number
  showChucVu?: boolean
  chucVuText?: string
  chucVuKey?: "chinh_quyen" | "kiem_nhiem" | string | null
  chucVuX?: number
  chucVuY?: number
  chucVuWidth?: number
  chucVuHeight?: number
}

type SignPlacement = ExtraSignPlacement & {
  qrX?: number
  qrY?: number
  qrWidth?: number
  qrHeight?: number
  extraPlacements?: ExtraSignPlacement[]
  // Hộp tiền tố ký thay (KT./TM./TL./TUQ.) — chỉ áp dụng cho bước Phê duyệt, chỉ vẽ
  // trên PDF. Giá trị chữ thật đọc từ cột doc.phe_duyet_sign_as, không lưu ở đây.
  showPrefix?: boolean
  prefixX?: number
  prefixY?: number
  prefixWidth?: number
  prefixHeight?: number
}

// Đọc tiền tố ký thay để hiển thị trên UI.
/**
 * Thay cho cặp nút Xem/Tải khi bản ghi đã hết hiệu lực và người xem chưa được cấp quyền
 * `iso.view_het_hieu_luc`. Hiện chữ thay vì ẩn trắng để người dùng biết vì sao mất nút,
 * khỏi tưởng giao diện lỗi.
 */
function ExpiredFileNotice() {
  return (
    <span
      title={EXPIRED_FILE_HINT}
      className="shrink-0 rounded-lg bg-red-50 px-2 py-1 text-[10px] font-bold text-red-600"
    >
      Hết hiệu lực — cần quyền xem
    </span>
  )
}

function signAsPrefixLabel(signAs: SignAsType | null | undefined): string {
  return signAs && signAs !== "none" ? `${signAs}. ` : ""
}

type SignFileKind = "main" | "change_request" | "review_request"

type SignFileTask = {
  docId: string
  kind: SignFileKind
  label: string
  url: string
}

type SignedFilePlacement = {
  docId: string
  kind: SignFileKind
  placement: SignPlacement
}

type WorkflowSignStep = "soan_thao" | "xem_xet" | "phe_duyet"

function sanitizeStorageFileName(fileName: string): string {
  const lastDot = fileName.lastIndexOf(".")
  const rawBase = lastDot > 0 ? fileName.slice(0, lastDot) : fileName
  const rawExt = lastDot > 0 ? fileName.slice(lastDot + 1) : ""
  const base = rawBase
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 120)
  const ext = rawExt.replace(/[^a-zA-Z0-9]/g, "").toLowerCase()
  return `${base || "file"}${ext ? `.${ext}` : ""}`
}

function normalizeRevisionText(value: unknown, fallback = "00"): string {
  const text = String(value ?? "").trim()
  return text || fallback
}

function incrementRevisionText(value: unknown): string {
  const normalized = normalizeRevisionText(value)
  const parts = normalized.split("/")
  const lastPart = parts[parts.length - 1]
  if (!/^\d+$/.test(lastPart)) return normalized
  const next = String(Number.parseInt(lastPart, 10) + 1).padStart(Math.max(lastPart.length, 2), "0")
  parts[parts.length - 1] = next
  return parts.join("/")
}

function isValidRevisionText(value: string | null | undefined): boolean {
  const text = String(value ?? "").trim()
  return /^\d{2}(?:\/\d{2})?$/.test(text)
}

function hasVietnameseOrNonAsciiName(fileName: string): boolean {
  return /[^\x00-\x7F]/.test(fileName)
}

function stripFileExtension(fileName: string): string {
  const lastDot = fileName.lastIndexOf(".")
  return (lastDot > 0 ? fileName.slice(0, lastDot) : fileName).trim()
}

function makeChildDraftId(): string {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

function normalizeDocumentCode(value: string | null | undefined): string {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "")
}

function formatDocumentCode(value: string | null | undefined): string {
  return String(value || "")
    .trim()
    .toUpperCase()
}

function resolveWorkflowStepForAction(item: Pick<IsoDocument, "cap_tl" | "xem_xet_user_id">, action: PinModalAction): WorkflowSignStep | null {
  if (action === "gui_xem_xet") return "soan_thao"
  if (action === "gui_lai_phe_duyet") return "xem_xet"
  if (action === "gui_phe_duyet") {
    const hasReviewer = !!item.xem_xet_user_id
    return item.cap_tl === "Cấp 2" || !hasReviewer ? "soan_thao" : "xem_xet"
  }
  if (action === "phe_duyet") return "phe_duyet"
  return null
}

type InferredDocFields = {
  phong_ban?: string
  loai_tai_lieu?: string
  so_hieu?: string
  ten_tai_lieu?: string
}

// Parse tên file kiểu "PHK-QT02 Quy trình kiểm soát sự thay đổi.pdf"
// hoặc mã con kiểu "NMCB-QT01-F13 Sổ kiểm tra theo dõi thiết bị đo.pdf"
// → { phong_ban, loai_tai_lieu, so_hieu, ten_tai_lieu }
function parseDocNameFromFileName(fileName: string): InferredDocFields {
  const base = stripFileExtension(fileName).trim()
  // Pattern mã con: PHONGBAN-LOAICHA+SOCHA-LOAICON+SOCON TENTAILIEU (e.g. "NMCB-QT01-F13 Sổ...")
  const mChild = base.match(/^([A-Z]{2,6})-[A-ZĐ]{1,3}0*\d{1,4}-([A-ZĐ]{1,3})0*(\d{1,4})\s+(.+)$/i)
  if (mChild) {
    return {
      phong_ban: mChild[1].toUpperCase(),
      loai_tai_lieu: mChild[2].toUpperCase(),
      so_hieu: String(parseInt(mChild[3], 10)),
      ten_tai_lieu: mChild[4].trim(),
    }
  }
  // Pattern mã cha: PHONGBAN-LOAI+SO TENTAILIEU (e.g. "PHK-QT02 Quy trình...")
  const m = base.match(/^([A-Z]{2,6})-([A-ZĐ]{1,3})0*(\d{1,4})\s+(.+)$/i)
  if (m) {
    return {
      phong_ban: m[1].toUpperCase(),
      loai_tai_lieu: m[2].toUpperCase(),
      so_hieu: String(parseInt(m[3], 10)),
      ten_tai_lieu: m[4].trim(),
    }
  }
  // Không match pattern mã → chỉ lấy tên file làm tên tài liệu
  if (base) return { ten_tai_lieu: base }
  return {}
}

const ISO_OFFICE_MAIN_TAGS = [
  "{{MA_TAI_LIEU}}",
  "{{TEN_TAI_LIEU}}",
  "{{PHONG_BAN}}",
  "{{LOAI_TAI_LIEU}}",
  "{{LAN_BAN_HANH}}",
  "{{LAN_SUA_DOI}}",
  "{{NGAY_HIEU_LUC}}",
  "{{TINH_TRANG}}",
  "{{QR}}",
]

const ISO_OFFICE_REVIEW_TAGS = [
  "{{MA_TAI_LIEU_CU}}",
  "{{MA_TAI_LIEU_MOI}}",
  "{{LY_DO_SOAT_XET}}",
  "{{NOI_DUNG_SOAT_XET}}",
  "{{LY_DO_THAY_DOI}}",
  "{{NOI_DUNG_THAY_DOI}}",
]

const ISO_OFFICE_SIGNATURE_TAGS = [
  "{{CHU_KY_SOAN_THAO}}",
  "{{TEN_SOAN_THAO}}",
  "{{GIOI_TINH_SOAN_THAO}}",
  "{{CHUC_VU_CHINH_QUYEN_SOAN_THAO}}",
  "{{CHUC_VU_KIEM_NHIEM_SOAN_THAO}}",
  "{{CHU_KY_XEM_XET}}",
  "{{TEN_XEM_XET}}",
  "{{GIOI_TINH_XEM_XET}}",
  "{{CHUC_VU_CHINH_QUYEN_XEM_XET}}",
  "{{CHUC_VU_KIEM_NHIEM_XEM_XET}}",
  "{{CHU_KY_PHE_DUYET}}",
  "{{TEN_PHE_DUYET}}",
  "{{GIOI_TINH_PHE_DUYET}}",
  "{{CHUC_VU_CHINH_QUYEN_PHE_DUYET}}",
  "{{CHUC_VU_KIEM_NHIEM_PHE_DUYET}}",
]

export default function IsoDocumentDetailPage() {
  const params = useParams()
  const router = useRouter()
  const searchParams = useSearchParams()
  const docId = params.id as string
  const isNew = docId === "new-doc"
  const [templateConfirmed, setTemplateConfirmed] = useState(false)
  const [accessDenied, setAccessDenied] = useState<IsoDocAccess | null>(null)
  const autoSendTriedRef = useRef(false)

  const [factoryId, setFactoryId] = useState<string | null>(null)
  const [user, setUser] = useState<SessionUser | null>(null)
  const [loading, setLoading] = useState(true)
  const [doc, setDoc] = useState<IsoDocument | null>(null)
  const [childDocs, setChildDocs] = useState<IsoDocument[]>([])
  const [siblingDocs, setSiblingDocs] = useState<Pick<IsoDocument, "id" | "ma_tai_lieu" | "ten_tai_lieu" | "trang_thai" | "loai_tai_lieu" | "file_signed_pdf_url" | "file_signed_office_url" | "file_goc_url" | "auto_convert_pdf">[]>([])
  const [form, setForm] = useState<IsoDocumentForm>(emptyIsoForm())
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [isEditMode, setIsEditMode] = useState(isNew)
  // Doc-UI GĐ2: tab "Tài liệu / Thông tin" trên mobile ở chế độ xem
  const [mobilePane, setMobilePane] = useState<"doc" | "info">("doc")
  // Doc-UI GĐ3: file đang xem trong khung xem PDF nhúng (chế độ xem)
  // "child:<id>" = xem hồ sơ con của bộ ngay trong khung xem (2026-10-13)
  const [viewVariant, setViewVariant] = useState<string>("main")
  const isDesktop = useIsDesktop()

  // File upload
  const [fileUploading, setFileUploading] = useState(false)
  const [uploadedFileUrl, setUploadedFileUrl] = useState<string | null>(null)
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null)
  const [convertingToPdf, setConvertingToPdf] = useState(false)
  const [childUploadType, setChildUploadType] = useState("F")
  const [childUploadStartNo, setChildUploadStartNo] = useState("1")
  const [childUploadFiles, setChildUploadFiles] = useState<ChildUploadFile[]>([])
  const [childDraftRows, setChildDraftRows] = useState<ChildDraftRow[]>([])
  const [childReviewRows, setChildReviewRows] = useState<ChildReviewRow[]>([])
  const [activeChildUploadRowId, setActiveChildUploadRowId] = useState<string | null>(null)
  const [reviewChangeFileUrl, setReviewChangeFileUrl] = useState<string | null>(null)
  const [reviewChangeFileName, setReviewChangeFileName] = useState<string | null>(null)
  const [reviewRequestFileUrl, setReviewRequestFileUrl] = useState<string | null>(null)
  const [reviewRequestFileName, setReviewRequestFileName] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const childFilesInputRef = useRef<HTMLInputElement>(null)
  const activeChildUploadRowIdRef = useRef<string | null>(null)
  const reviewChangeFileInputRef = useRef<HTMLInputElement>(null)
  const reviewRequestFileInputRef = useRef<HTMLInputElement>(null)

  // Users for selectors — all active, xem_xet-filtered, phe_duyet-filtered
  const [profilesAll, setProfilesAll] = useState<ProfileOption[]>([])
  const [profilesXemXet, setProfilesXemXet] = useState<ProfileOption[]>([])
  const [profilesPheDuyet, setProfilesPheDuyet] = useState<ProfileOption[]>([])
  const [standards, setStandards] = useState<IsoStandard[]>(ISO_STANDARD_FALLBACK)
  const [docTypes, setDocTypes] = useState<IsoDocumentTypeMaster[]>(isoDocumentTypeFallback())
  const [effectiveDocs, setEffectiveDocs] = useState<IsoDocument[]>([])
  const [effectiveDocStandards, setEffectiveDocStandards] = useState<Record<string, number[]>>({})
  const [selectedParentDocId, setSelectedParentDocId] = useState("")
  const [standardsOpen, setStandardsOpen] = useState(false)
  const [reviewDocId, setReviewDocId] = useState("")
  const [reviewParentDocId, setReviewParentDocId] = useState("")
  const standardsSelectRef = useRef<HTMLDivElement>(null)

  // PIN modal
  const [pinModal, setPinModal] = useState<{
    action: PinModalAction
    label: string
  } | null>(null)
  const [pin, setPin] = useState("")
  const [pinError, setPinError] = useState("")
  const [pinLoading, setPinLoading] = useState(false)
  const [lyDoTraVe, setLyDoTraVe] = useState("")
  // Trả về / Từ chối / Không phê duyệt: KHÔNG cần PIN, bắt buộc lý do (đồng bộ Văn bản, 2026-10-13).
  const [returnModal, setReturnModal] = useState<{ action: PinModalAction; label: string } | null>(null)
  const [returnBusy, setReturnBusy] = useState(false)
  const [returnError, setReturnError] = useState("")

  const [pendingAutoSignAfterSetup, setPendingAutoSignAfterSetup] = useState(false)
  const [templateChecked, setTemplateChecked] = useState(false)

  useEffect(() => {
    if (autoSendTriedRef.current) return
    if (!doc || !factoryId) return
    if (searchParams.get("confirmedSignTemplate") !== "1") return
    autoSendTriedRef.current = true
    // KHÔNG bật templateConfirmed ở đây — trạng thái đọc từ mau_vi_tri (effect bên dưới), để
    // reload trang / người ký khác đăng nhập vẫn thấy đúng nút "Ký & Gửi" (lỗi 2026-12-06).
    router.replace(`/dashboard/iso/documents/${docId}`)
    setPendingAutoSignAfterSetup(true)
  }, [doc, factoryId, searchParams, docId, router])

  // Bộ tài liệu đã cài đặt đủ vị trí ký chưa — đọc từ mau_vi_tri (cùng thứ tự khoá với màn ký
  // hàng loạt): mọi tài liệu PDF trong bộ (cha + phụ lục) phải có mẫu chứa khung QR.
  const [templateMissingDocs, setTemplateMissingDocs] = useState<string[]>([])
  const markOf = (d: unknown) => {
    const m = d as { vi_tri_ky_xac_nhan_at?: string | null; vi_tri_ky_file_goc?: string | null } | null
    return `${m?.vi_tri_ky_xac_nhan_at || ""}@${m?.vi_tri_ky_file_goc || ""}`
  }
  const childDocsKey = childDocs.map((c) => `${c.id}:${c.ma_tai_lieu || ""}:${c.loai_tai_lieu || ""}:${c.file_goc_url || ""}:${markOf(c)}`).join("|")
  const parentMarkKey = markOf(doc)
  useEffect(() => {
    if (isNew || !doc || !factoryId) return
    let cancelled = false
    setTemplateChecked(false)
    const run = async () => {
      const isPdf = (u?: string | null) => !!u && /\.pdf$/i.test(u.split("?")[0])
      const items = [doc, ...childDocs].filter((d) => isPdf(d.file_goc_url) || isPdf(d.file_signed_pdf_url))
      if (items.length === 0) {
        setTemplateMissingDocs([])
        setTemplateConfirmed(true)
        setTemplateChecked(true)
        return
      }
      // Tài liệu ISO chỉ dùng khóa iso:loai:* — không tra iso:code:* (của Thực hiện hồ sơ ISO).
      // Hồ sơ con / loại miễn trừ (F/HD/PL) chỉ tra theo mã riêng, không fallback sang iso:loai:F chung.
      const keysFor = (d: Pick<IsoDocument, "ma_tai_lieu" | "loai_tai_lieu" | "phan_loai_tl">) => {
        const ma = (d.ma_tai_lieu || "").trim()
        const loai = (d.loai_tai_lieu || "").trim()
        const isExemptItem = d.phan_loai_tl === "con" || ["F", "HD", "PL"].includes(loai.toUpperCase())
        return isExemptItem
          ? [ma ? `iso:loai:${ma}` : "", ma].filter(Boolean)
          : [ma ? `iso:loai:${ma}` : "", ma, loai ? `iso:loai:${loai}` : ""].filter(Boolean)
      }
      const allKeys = Array.from(new Set(items.flatMap(keysFor)))
      const { data, error } = await supabase
        .from("mau_vi_tri")
        .select("loai_tai_lieu, phien_ban, khung")
        .eq("factory_id", factoryId)
        .in("loai_tai_lieu", allKeys)
        .order("phien_ban", { ascending: false })
      if (cancelled) return
      if (error) {
        console.warn("[iso] không đọc được mẫu vị trí ký:", error.message)
        setTemplateChecked(true)
        return
      }
      const latest = new Map<string, Array<{ vai_tro?: string; loai?: string }>>()
      for (const row of (data || []) as Array<{ loai_tai_lieu: string; khung: unknown }>) {
        if (!latest.has(row.loai_tai_lieu)) latest.set(row.loai_tai_lieu, Array.isArray(row.khung) ? row.khung : [])
      }
      const missing: string[] = []
      for (const d of items) {
        const key = keysFor(d).find((k) => latest.has(k))
        const khung = key ? latest.get(key) || [] : []
        const hasQr = khung.some((k) => k.vai_tro === "qr" || k.loai === "qr")
        // Mẫu chỉ GỢI Ý: từng tài liệu (cha + phụ lục) phải được xác nhận vị trí ở màn cài đặt cho
        // đúng file hiện tại (migration 20261245). Thay file ⇒ phải cài đặt lại.
        const mark = d as unknown as { vi_tri_ky_xac_nhan_at?: string | null; vi_tri_ky_file_goc?: string | null }
        const confirmedForFile = !!mark.vi_tri_ky_xac_nhan_at && (mark.vi_tri_ky_file_goc || "") === (d.file_goc_url || "")
        if (!hasQr || !confirmedForFile) missing.push(d.ma_tai_lieu || d.ten_tai_lieu || "Tài liệu")
      }
      setTemplateMissingDocs(missing)
      setTemplateConfirmed(missing.length === 0)
      setTemplateChecked(true)
    }
    void run()
    return () => { cancelled = true }
    // childDocsKey đại diện childDocs (mảng đổi identity mỗi lần nạp).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNew, doc?.id, doc?.ma_tai_lieu, doc?.loai_tai_lieu, doc?.file_goc_url, doc?.file_signed_pdf_url, childDocsKey, parentMarkKey, factoryId])

  // Modal ký duyệt tập trung ISO (Soạn thảo, Xem xét & Phê duyệt)
  const [batchSignModal, setBatchSignModal] = useState<{
    open: boolean
    action: "gui_xem_xet" | "gui_phe_duyet" | "phe_duyet" | "gui_lai_phe_duyet"
  } | null>(null)

  // Ký thay (KT./TM./TL./TUQ.) — chỉ có ý nghĩa ở action "phe_duyet". Đặt ở state
  // riêng (không reset theo từng file) để cùng 1 lựa chọn áp dụng nhất quán cho cả
  // tài liệu chính lẫn file phụ/hồ sơ con trong cùng một lượt phê duyệt.
  const [signAs, setSignAs] = useState<SignAsType>("none")

  // Distribution
  const [canDistribute, setCanDistribute] = useState(false)
  const [showDistributeModal, setShowDistributeModal] = useState(false)
  const [showManagement, setShowManagement] = useState(false)
  const [distRefreshKey, setDistRefreshKey] = useState(0)
  const [oldRecipientCount, setOldRecipientCount] = useState(0)

  // Success toast
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null)
  // GĐ4: thu hồi tài liệu đã gửi về nháp (người tạo/soạn thảo hoặc admin, chưa có ký bước sau).
  const [recallOpen, setRecallOpen] = useState(false)
  const [recallReason, setRecallReason] = useState("")
  const [recalling, setRecalling] = useState(false)
  const [lastRecall, setLastRecall] = useState<{ at: string; lyDo: string | null } | null>(null)

  // Header mismatch warnings from generate-pdf
  const [headerMismatchWarnings, setHeaderMismatchWarnings] = useState<Array<{ found: string; expected: string }>>([])
  // Labels user confirmed are intentional (not errors) — skip in future generate-pdf calls
  const [confirmedSkipTags, setConfirmedSkipTags] = useState<string[]>([])


  const appUrl = (typeof window !== "undefined" && window.location.origin) ? window.location.origin : (process.env.NEXT_PUBLIC_APP_URL || "https://qlsxkpt.vercel.app")
  const recordUrl = `${appUrl}/dashboard/iso/documents/${docId}`

  // Load profiles filtered by permission code — dùng API server-side để bypass RLS trên user_permissions
  const loadProfilesByPermission = useCallback(async (fid: string, permCode: string): Promise<ProfileOption[]> => {
    try {
      const res = await fetch(`/api/iso/profiles-by-permission?factoryId=${fid}&permCode=${encodeURIComponent(permCode)}`)
      if (!res.ok) return []
      const json = await res.json()
      return (json.profiles || []) as ProfileOption[]
    } catch {
      return []
    }
  }, [])

  const loadProfiles = useCallback(async (fid: string) => {
    // profilesAll dùng chung cho select "Người soạn thảo" — phải bypass RLS (route
    // service-role) như 3 danh sách quyền bên dưới, nếu không người soát xét/phê duyệt
    // không phải admin chỉ thấy đúng 1 dòng của chính mình trong `profiles` (RLS), khiến
    // select không khớp option nào và hiện rỗng dù giá trị thật vẫn đúng.
    // GĐ2 chuẩn hoá quyền (2026-10-02): bỏ `iso.soat_xet`, chỉ còn `iso.xem_xet`
    // (migration 20261006 đã chép người có soát xét sang xem xét).
    const [allList, xemXetList, pheDuyetList] = await Promise.all([
      loadProfilesByPermission(fid, ""),
      loadProfilesByPermission(fid, "iso.xem_xet"),
      loadProfilesByPermission(fid, "iso.phe_duyet"),
    ])
    setProfilesAll(allList)
    setProfilesXemXet(xemXetList)
    setProfilesPheDuyet(pheDuyetList)
  }, [loadProfilesByPermission])

  const loadMasterData = useCallback(async () => {
    const [standardRes, typeRes] = await Promise.all([
      supabase
        .from("iso_standards")
        .select("id, tieu_chuan, ten_tieu_chuan, is_active, sort_order")
        .eq("is_active", true)
        .order("sort_order"),
      supabase
        .from("iso_document_types")
        .select("code, name, can_parent, can_child, force_child, allowed_departments, is_active, sort_order")
        .eq("is_active", true)
        .order("sort_order"),
    ])

    if (!standardRes.error && standardRes.data?.length) {
      setStandards(standardRes.data as IsoStandard[])
    }
    if (!typeRes.error && typeRes.data?.length) {
      setDocTypes(typeRes.data as IsoDocumentTypeMaster[])
    }
  }, [])

  const loadEffectiveDocs = useCallback(async (fid: string) => {
    const { data, error } = await supabase
      .from("iso_documents")
      .select("id, ma_tai_lieu, ten_tai_lieu, loai_tai_lieu, phong_ban, cap_tl, chon_quy_trinh, lan_ban_hanh, ghi_chu, phan_loai_tl, parent_doc_id, ma_tai_lieu_cu, doi_ma_tai_lieu, ma_tai_lieu_moi, trang_thai")
      .eq("factory_id", fid)
      .eq("trang_thai", "co_hieu_luc")
      .order("ma_tai_lieu")
    if (error) {
      setEffectiveDocs([])
      setEffectiveDocStandards({})
      return
    }

    const docs = (data || []) as IsoDocument[]
    setEffectiveDocs(docs)
    if (docs.length === 0) {
      setEffectiveDocStandards({})
      return
    }

    const { data: standardRows } = await supabase
      .from("iso_document_standards")
      .select("doc_id, standard_id")
      .eq("factory_id", fid)
      .in("doc_id", docs.map((d) => d.id))
    const byDoc = ((standardRows || []) as { doc_id: string; standard_id: number }[]).reduce<Record<string, number[]>>((acc, row) => {
      acc[row.doc_id] = [...(acc[row.doc_id] || []), row.standard_id]
      return acc
    }, {})
    setEffectiveDocStandards(byDoc)
  }, [])

  const loadDoc = useCallback(async (id: string, fid: string) => {
    const { data, error } = await supabase
      .from("iso_documents")
      .select("*")
      .eq("id", id)
      .eq("factory_id", fid)
      .single()
    if (error || !data) return
    const d = data as IsoDocument
    setDoc(d)
    const { data: standardRows } = await supabase
      .from("iso_document_standards")
      .select("standard_id")
      .eq("doc_id", id)
      .eq("factory_id", fid)
    const selectedStandardIds = ((standardRows || []) as { standard_id: number }[]).map((row) => row.standard_id)
    const isCon = d.phan_loai_tl === "con" || d.loai_tai_lieu === "F"
    setSelectedParentDocId(d.parent_doc_id || "")
    // Hydrate luôn cho luồng Soát xét — trước đây chỉ selectedParentDocId (Soạn thảo)
    // được nạp lại, khiến select "Tài liệu cha (bộ quy trình)" ở form Soát xét hồ sơ con
    // luôn rỗng ngay sau mỗi lần load trang (kể cả reload sau khi Lưu, kể cả người khác
    // mở lại sau đó) dù dữ liệu đã lưu đúng trong DB.
    setReviewParentDocId(d.parent_doc_id || "")
    if (!isCon) {
      setSiblingDocs([])
      let childrenQuery = supabase
        .from("iso_documents")
        .select("*")
        .eq("factory_id", fid)
        .eq("parent_doc_id", id)
        .order("ma_tai_lieu")
      if (d.trang_thai === "co_hieu_luc") {
        childrenQuery = childrenQuery.eq("trang_thai", "co_hieu_luc")
      }
      const { data: children } = await childrenQuery
      setChildDocs((children || []) as IsoDocument[])
    } else if (d.parent_doc_id) {
      let siblingsQuery = supabase
        .from("iso_documents")
        .select("*")
        .eq("factory_id", fid)
        .eq("parent_doc_id", d.parent_doc_id)
        .eq("trang_thai", d.trang_thai)
        .neq("id", id)
        .order("ma_tai_lieu")
      siblingsQuery = d.soan_thao_user_id
        ? siblingsQuery.eq("soan_thao_user_id", d.soan_thao_user_id)
        : siblingsQuery.is("soan_thao_user_id", null)
      siblingsQuery = d.xem_xet_user_id
        ? siblingsQuery.eq("xem_xet_user_id", d.xem_xet_user_id)
        : siblingsQuery.is("xem_xet_user_id", null)
      siblingsQuery = d.phe_duyet_user_id
        ? siblingsQuery.eq("phe_duyet_user_id", d.phe_duyet_user_id)
        : siblingsQuery.is("phe_duyet_user_id", null)
      siblingsQuery = d.created_by
        ? siblingsQuery.eq("created_by", d.created_by)
        : siblingsQuery
      const { data: siblings } = await siblingsQuery
      setChildDocs((siblings || []) as IsoDocument[])
      // Load ALL siblings for display (no filter by trang_thai/users)
      const { data: allSiblings } = await supabase
        .from("iso_documents")
        .select("id, ma_tai_lieu, ten_tai_lieu, trang_thai, loai_tai_lieu, file_signed_pdf_url, file_signed_office_url, file_goc_url, auto_convert_pdf, created_by, soan_thao_user_id, xem_xet_user_id, phe_duyet_user_id")
        .eq("factory_id", fid)
        .eq("parent_doc_id", d.parent_doc_id)
        .order("ma_tai_lieu", { ascending: true })
      setSiblingDocs(allSiblings || [])
    } else {
      setChildDocs([])
      setSiblingDocs([])
    }

    // GĐ4: lần thu hồi gần nhất (chỉ hiện banner khi dòng nhật ký MỚI NHẤT là thu_hoi).
    if (d.trang_thai === "draft") {
      const { data: lastLog } = await supabase
        .from("doc_approval_log")
        .select("action, ly_do, created_at")
        .eq("factory_id", fid)
        .eq("doc_id", id)
        .eq("doc_type", "iso")
        .order("created_at", { ascending: false })
        .limit(1)
      const top = (lastLog || [])[0] as { action: string; ly_do: string | null; created_at: string } | undefined
      setLastRecall(top?.action === "thu_hoi" ? { at: top.created_at, lyDo: top.ly_do } : null)
    } else {
      setLastRecall(null)
    }

    let soHieu = ""
    let maTaiLieuCha = ""
    let loaiTaiLieuCha = "QT"
    let soHieuCha = ""

    if (isCon && d.ma_tai_lieu && d.loai_tai_lieu) {
      // Parse mã Con: "NMCB-QT01-PL01" → { maCha: "NMCB-QT01", soHieu: "1" }
      const parsed = parseMaTaiLieuCon(d.ma_tai_lieu, d.loai_tai_lieu)
      if (parsed.maCha) {
        maTaiLieuCha = parsed.maCha
        soHieu = parsed.soHieu
        const parentParsed = parseParentCode(parsed.maCha)
        if (parentParsed) {
          loaiTaiLieuCha = parentParsed.loai
          soHieuCha = parentParsed.so
        }
      } else {
        const last = (d.ma_tai_lieu || "").match(/(\d+)$/)
        soHieu = last ? String(parseInt(last[1])) : ""
      }
    } else {
      // Cha: mã dạng NMCB-QT01 → tách số cuối
      const last = (d.ma_tai_lieu || "").match(/(\d+)$/)
      soHieu = last ? String(parseInt(last[1])) : ""
    }

    setForm({
      ma_tai_lieu: d.ma_tai_lieu || "",
      ma_tai_lieu_cu: d.ma_tai_lieu_cu || d.ma_tai_lieu || "",
      so_hieu: soHieu,
      loai_tai_lieu_cha: loaiTaiLieuCha,
      so_hieu_cha: soHieuCha,
      ma_tai_lieu_cha: maTaiLieuCha,
      ten_tai_lieu: d.ten_tai_lieu,
      ten_tai_lieu_cu: d.ten_tai_lieu,
      loai_tai_lieu: d.loai_tai_lieu || "QT",
      phong_ban: d.phong_ban || "",
      cap_tl: d.cap_tl || "Cấp 1",
      chon_quy_trinh: d.chon_quy_trinh || "Soạn thảo",
      lan_ban_hanh: normalizeRevisionText(d.lan_ban_hanh),
      soan_thao: d.soan_thao || "",
      soan_thao_user_id: d.soan_thao_user_id || "",
      xem_xet: d.xem_xet || "",
      xem_xet_user_id: d.xem_xet_user_id || "",
      phe_duyet: d.phe_duyet || "",
      phe_duyet_user_id: d.phe_duyet_user_id || "",
      ghi_chu: d.ghi_chu || "",
      mo_ta_tim_kiem: d.mo_ta_tim_kiem || "",
      standard_ids: selectedStandardIds,
      doi_ma_tai_lieu: !!d.doi_ma_tai_lieu || !!d.ma_tai_lieu_moi,
      ly_do_soat_xet: d.ly_do_soat_xet || "",
      noi_dung_soat_xet: d.noi_dung_soat_xet || "",
      ma_tai_lieu_moi: d.ma_tai_lieu_moi || "",
      phan_loai_tl: d.phan_loai_tl || "cha",
      // Không phải cột DB — suy ra từ việc tài liệu cha đã có sẵn không có mã, để checkbox
      // hiển thị đúng trạng thái khi mở lại tài liệu đã lưu trước đó.
      khong_co_ma: !isCon && !d.ma_tai_lieu,
    })
    setUploadedFileUrl(d.file_goc_url || null)
    if (d.file_goc_url) {
      const parts = d.file_goc_url.split("/")
      setUploadedFileName(decodeURIComponent(parts[parts.length - 1]))
    } else {
      setUploadedFileName(null)
    }
    const changeUrl = d.file_phieu_yeu_cau_thay_doi_url || null
    setReviewChangeFileUrl(changeUrl)
    if (changeUrl) {
      const parts = changeUrl.split("/")
      setReviewChangeFileName(decodeURIComponent(parts[parts.length - 1]))
    } else {
      setReviewChangeFileName(null)
    }
    const requestUrl = d.file_de_nghi_soat_xet_url || d.file_soat_xet_url || null
    setReviewRequestFileUrl(requestUrl)
    if (requestUrl) {
      const parts = requestUrl.split("/")
      setReviewRequestFileName(decodeURIComponent(parts[parts.length - 1]))
    } else {
      setReviewRequestFileName(null)
    }
  }, [])

  useEffect(() => {
    const bootstrap = async () => {
      const fid = await getActiveFactoryId()
      if (!fid) { setLoading(false); return }
      const session = await getFreshAuthSession()
      if (!session?.user) { setLoading(false); return }
      const uid = session.user.id
      const erp = JSON.parse(localStorage.getItem("erp_user") || "{}")

      // GĐ3: tạo mới cần iso.create; xem tài liệu có sẵn cần iso.view_library HOẶC là người
      // tham gia / người nhận phân phối (chặn cả khi dán URL trực tiếp).
      const accessUser = readCachedIsoUser()
      if (isNew && !canCreateIsoDocument(accessUser)) {
        router.replace(canViewIsoLibrary(accessUser) ? "/dashboard/iso/documents" : "/dashboard/iso/my-tasks")
        return
      }
      if (!isNew) {
        const access = await resolveIsoDocAccess(docId, fid, uid, accessUser)
        if (!access.allowed) {
          setAccessDenied(access)
          setLoading(false)
          return
        }
      }

      setUser(erp)
      setFactoryId(fid)

      // Quyền phân phối: dùng danh sách quyền hiệu lực trong cache session (đã gộp
      // user_permissions đã cấp + role_permissions), không đọc thẳng user_permissions.
      const profRes = await supabase.from("profiles").select("role").eq("id", uid).single()
      setCanDistribute(
        profRes.data?.role === "admin" ||
        (Array.isArray(erp?.permissions) && (erp.permissions as string[]).includes("iso.distribute")),
      )

      void loadMasterData()
      void loadProfiles(fid)
      void loadEffectiveDocs(fid)
      if (!isNew) {
        await loadDoc(docId, fid)
      }
      setLoading(false)
    }
    void bootstrap()
  }, [isNew, docId, loadDoc, loadEffectiveDocs, loadMasterData, loadProfiles, router])

  // Tự động ghi nhận mốc Đã xem khi người nhận phân phối mở trang chi tiết tài liệu ISO
  useEffect(() => {
    if (isNew || !doc?.id || !user?.id) return
    void authFetch("/api/iso/distribute/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ docId: doc.id, action: "view", itemType: "document" }),
    }).catch(() => {})
  }, [isNew, doc?.id, user?.id])

  useEffect(() => {
    if (!standardsOpen) return
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target && standardsSelectRef.current?.contains(target)) return
      setStandardsOpen(false)
    }
    document.addEventListener("pointerdown", handlePointerDown)
    return () => document.removeEventListener("pointerdown", handlePointerDown)
  }, [standardsOpen])

  // Auto-set soạn thảo = user hiện tại khi tạo mới
  useEffect(() => {
    if (isNew && user && !form.soan_thao_user_id) {
      setForm((f) => ({
        ...f,
        soan_thao_user_id: user.id,
        soan_thao: user.full_name || user.username,
      }))
    }
  }, [isNew, user, form.soan_thao_user_id])

  const trangThai = doc?.trang_thai || "draft"
  const userId = user?.id ?? ""
  const isCon = doc ? (doc.phan_loai_tl === "con" || doc.loai_tai_lieu === "F") : false
  const fileSectionLabel = isCon ? "File hồ sơ" : "File tài liệu"
  const isAdmin = user?.role === "admin"
  // Phải là đúng người được chỉ định VÀ có quyền
  const canXemXet = hasPermission(user, "iso.xem_xet") && !!userId && userId === doc?.xem_xet_user_id
  const canApprove = hasPermission(user, "iso.phe_duyet") && !!userId && userId === doc?.phe_duyet_user_id

  const isNguoiTao = !!userId && (userId === doc?.created_by || isNew)
  const isDrafter = !!userId && userId === (doc?.soan_thao_user_id || form.soan_thao_user_id)

  // Quản lý/chỉnh sửa form nháp & trả về: cả người tạo, người soạn thảo, hoặc admin
  const canManageDraft = isNew || ((trangThai === "draft" || trangThai === "tra_ve") && (isNguoiTao || isDrafter || isAdmin))
  const isEditable = canManageDraft || (trangThai === "bi_tu_choi_phe_duyet" && canXemXet)

  // Ký bước 1 (Soạn thảo): chỉ đúng người được chỉ định là người soạn thảo (khớp API iso-sign-auth.ts)
  const canSignStep1 = !isNew && (trangThai === "draft" || trangThai === "tra_ve") && isDrafter
  // GĐ4 Thu hồi — chỉ để hiện nút; server (/api/iso/documents/[id]/recall) kiểm lại trên DB.
  const isRecordOwner = !!userId && (userId === doc?.created_by || userId === doc?.soan_thao_user_id)
  const canRecall = !isNew && !!doc && (isRecordOwner || isAdmin) && !doc.ky_xem_xet_at && !doc.ky_phe_duyet_at && (
    trangThai === "cho_xem_xet" || (trangThai === "cho_phe_duyet" && doc.cap_tl !== "Cấp 1")
  )
  const recallBatchCount = canRecall ? childDocs.filter((c) => c.trang_thai === trangThai && !c.ky_xem_xet_at && !c.ky_phe_duyet_at).length : 0
  // Người soạn thảo của tài liệu này (hoặc đang tạo mới)
  const isSoanThao = isNew || (!!userId && userId === doc?.soan_thao_user_id)
  const canToggleAutoConvert = (trangThai === "draft" || trangThai === "tra_ve") && (isDrafter || isNguoiTao || isAdmin)
  // Mở/tải file của CHÍNH bản ghi này. Bản hết hiệu lực cần quyền iso.view_het_hieu_luc (hoặc người tham gia hồ sơ) —
  // thông tin chi tiết vẫn xem bình thường, chỉ nội dung file bị khoá.
  const canOpenThisFile = canOpenIsoFile(trangThai, user, doc, userId)
  const canAddChildRow = !!(selectedParentDocId && form.loai_tai_lieu_cha && form.so_hieu_cha)

  const handleRecall = async () => {
    if (!docId || !factoryId) return
    setRecalling(true)
    try {
      const res = await authFetch(`/api/iso/documents/${docId}/recall`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lyDo: recallReason.trim() || undefined }),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string; recalledIds?: string[] }
      if (!res.ok) {
        showToast(false, json.error || "Không thu hồi được tài liệu")
        return
      }
      setRecallOpen(false)
      setRecallReason("")
      const n = json.recalledIds?.length || 1
      showToast(true, n > 1 ? `Đã thu hồi ${n} tài liệu/hồ sơ về bản nháp` : "Đã thu hồi tài liệu về bản nháp")
      void loadDoc(docId, factoryId)
    } catch (err) {
      showToast(false, err instanceof Error ? err.message : "Không thu hồi được tài liệu")
    } finally {
      setRecalling(false)
    }
  }

  const showToast = (ok: boolean, text: string) => {
    setToast({ ok, text })
    setTimeout(() => setToast(null), 4000)
  }

  const handleFileUpload = async (
    file: File,
    target: "main" | "change" | "review" = "main",
  ) => {
    if (!factoryId) {
      if (target !== "main") showToast(false, "Chưa tải xong thông tin nhà máy, vui lòng thử lại")
      return
    }
    const allowed = ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]
    if (!allowed.some((t) => file.type.includes(t.split("/")[1])) && !file.name.match(/\.(pdf|docx|xlsx)$/i)) {
      setSaveError("Chỉ hỗ trợ file PDF, DOCX, XLSX")
      return
    }
    setFileUploading(true)
    setSaveError(null)
    setHeaderMismatchWarnings([])
    try {
      const safeName = sanitizeStorageFileName(file.name)
      const uploadWarnings: string[] = []
      if (hasVietnameseOrNonAsciiName(file.name)) {
        uploadWarnings.push(`Tên file có dấu tiếng Việt; hệ thống sẽ lưu storage bằng tên không dấu: ${safeName}`)
      }
      if (!safeName.toLowerCase().endsWith(".pdf")) {
        uploadWarnings.push("File DOCX/XLSX sẽ được ký theo tag. Hãy đặt đúng tag chữ ký, tên người ký và QR trong biểu mẫu.")
      }
      if (uploadWarnings.length > 0) showToast(false, uploadWarnings.join(" "))
      const folder = target === "main" ? "iso" : "iso/review-attachments"
      const path = `${factoryId}/${folder}/${Date.now()}_${safeName}`
      const { error } = await supabase.storage.from("iso-documents").upload(path, file, { upsert: true })
      if (error) { setSaveError(error.message); return }
      const { data: urlData } = supabase.storage.from("iso-documents").getPublicUrl(path)
      if (target === "change") {
        setReviewChangeFileUrl(urlData.publicUrl)
        setReviewChangeFileName(file.name)
        showToast(true, "Đã upload phiếu yêu cầu thay đổi")
      } else if (target === "review") {
        setReviewRequestFileUrl(urlData.publicUrl)
        setReviewRequestFileName(file.name)
        showToast(true, "Đã upload đề nghị soát xét")
      } else {
        setUploadedFileUrl(urlData.publicUrl)
        setUploadedFileName(file.name)
        // Gợi ý điền các trường form từ tên file
        const inferred = parseDocNameFromFileName(file.name)
        if (Object.keys(inferred).length > 0) {
          setForm((f) => rebuildDraftCode({
            ...f,
            phong_ban: f.phong_ban || inferred.phong_ban || f.phong_ban,
            loai_tai_lieu: f.loai_tai_lieu || inferred.loai_tai_lieu || f.loai_tai_lieu,
            so_hieu: f.so_hieu || inferred.so_hieu || f.so_hieu,
            // Soát xét: override "Tên tài liệu mới" từ tên file (pre-fill từ tài liệu nguồn đã lấp đầy trường này bằng tên cũ)
            // Soạn thảo: chỉ fill khi trống
            ten_tai_lieu: f.chon_quy_trinh === "Soát xét"
              ? (inferred.ten_tai_lieu || f.ten_tai_lieu)
              : (f.ten_tai_lieu || inferred.ten_tai_lieu || f.ten_tai_lieu),
          }))
        }
      }
    } finally {
      setFileUploading(false)
    }
  }

  const handleChildFilesUpload = async (files: FileList | File[]) => {
    if (!factoryId) return
    const fileArray = Array.from(files)
    if (fileArray.length === 0) return
    const allowed = ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]
    const invalid = fileArray.find((file) => !allowed.some((t) => file.type.includes(t.split("/")[1])) && !file.name.match(/\.(pdf|docx|xlsx)$/i))
    if (invalid) {
      setSaveError(`File ${invalid.name} không hợp lệ. Chỉ hỗ trợ PDF, DOCX, XLSX`)
      return
    }
    if (form.phan_loai_tl === "con") {
      setSaveError("Phần upload nhiều hồ sơ chỉ dùng khi đang soạn thảo tài liệu.")
      return
    }
    if (!form.ma_tai_lieu) {
      setSaveError("Vui lòng nhập đủ thông tin để sinh mã tài liệu trước khi upload hồ sơ.")
      return
    }

    setFileUploading(true)
    setSaveError(null)
    setHeaderMismatchWarnings([])
    try {
      const uploaded: ChildUploadFile[] = []
      const uploadWarnings: string[] = []
      for (const file of fileArray) {
        const safeName = sanitizeStorageFileName(file.name)
        if (hasVietnameseOrNonAsciiName(file.name)) {
          uploadWarnings.push(`${file.name} -> ${safeName}`)
        }
        const path = `${factoryId}/iso/child-records/${Date.now()}_${uploaded.length}_${safeName}`
        const { error } = await supabase.storage.from("iso-documents").upload(path, file, { upsert: true })
        if (error) { setSaveError(error.message); return }
        const { data: urlData } = supabase.storage.from("iso-documents").getPublicUrl(path)
        uploaded.push({ name: file.name, url: urlData.publicUrl })
      }
      setChildUploadFiles((prev) => [...prev, ...uploaded])
      if (uploadWarnings.length > 0) {
        showToast(false, `Đã chuẩn hoá tên file lưu trữ: ${uploadWarnings.join("; ")}`)
      } else {
        showToast(true, `Đã tải lên ${uploaded.length} file hồ sơ`)
      }
    } finally {
      setFileUploading(false)
    }
  }
  void handleChildFilesUpload

  const handleChildRowFileUpload = async (file: File, rowId: string) => {
    if (!factoryId) return
    const allowed = ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]
    if (!allowed.some((t) => file.type.includes(t.split("/")[1])) && !file.name.match(/\.(pdf|docx|xlsx)$/i)) {
      setSaveError(`File ${file.name} không hợp lệ. Chỉ hỗ trợ PDF, DOCX, XLSX`)
      return
    }
    setFileUploading(true)
    setSaveError(null)
    try {
      const safeName = sanitizeStorageFileName(file.name)
      const path = `${factoryId}/iso/child-records/${Date.now()}_${safeName}`
      const { error } = await supabase.storage.from("iso-documents").upload(path, file, { upsert: true })
      if (error) { setSaveError(error.message); return }
      const { data: urlData } = supabase.storage.from("iso-documents").getPublicUrl(path)
      const isDraftRow = childDraftRows.some((row) => row.id === rowId)
      if (isDraftRow) {
        setChildDraftRows((rows) => rows.map((row) =>
          row.id === rowId
            ? (() => {
                const inferredNo = inferChildNumberFromFileName(file.name, row.loai_tai_lieu)
                return {
                  ...row,
                  so_hieu: inferredNo || row.so_hieu,
                  file_url: urlData.publicUrl,
                  file_name: file.name,
                  ten_tai_lieu: row.ten_tai_lieu || stripFileExtension(file.name),
                }
              })()
            : row
        ))
      } else {
        const { error: updateErr } = await supabase
          .from("iso_documents")
          .update({
            file_goc_url: urlData.publicUrl,
            file_template_url: urlData.publicUrl,
            file_signed_pdf_url: null,
            file_signed_office_url: null,
            file_signed_office_type: null,
          })
          .eq("id", rowId)
          .eq("factory_id", factoryId)
        if (updateErr) { setSaveError(updateErr.message); return }
        setChildDocs((rows) => rows.map((child) =>
          child.id === rowId
            ? {
                ...child,
                file_goc_url: urlData.publicUrl,
                file_template_url: urlData.publicUrl,
                file_signed_pdf_url: null,
                file_signed_office_url: null,
                file_signed_office_type: null,
              }
            : child
        ))
        setSiblingDocs((rows) => rows.map((sib) =>
          sib.id === rowId
            ? { ...sib, file_goc_url: urlData.publicUrl, file_signed_pdf_url: null, file_signed_office_url: null }
            : sib
        ))
        if (rowId === docId) {
          setDoc((prev) => prev ? { ...prev, file_goc_url: urlData.publicUrl, file_signed_pdf_url: null, file_signed_office_url: null } : prev)
        }
      }
      if (hasVietnameseOrNonAsciiName(file.name)) showToast(false, `Đã chuẩn hoá tên file lưu trữ: ${safeName}`)
      if (!isDraftRow) showToast(true, "Đã thay thế file hồ sơ")
    } finally {
      setFileUploading(false)
    }
  }

  const openChildFilePicker = (rowId: string) => {
    activeChildUploadRowIdRef.current = rowId
    setActiveChildUploadRowId(rowId)
    childFilesInputRef.current?.click()
  }

  const validateUniqueDocumentCodes = async () => {
    const codesToCheck: string[] = []
    const allowedExistingIdsByCode = new Map<string, Set<string>>()
    const isReviewFlow = form.chon_quy_trinh === "Soát xét"
    const allowExistingCodeForDoc = (code: string | null | undefined, sourceDocId: string | null | undefined) => {
      const normalizedCode = normalizeDocumentCode(code)
      if (!normalizedCode || !sourceDocId) return
      const allowedIds = allowedExistingIdsByCode.get(normalizedCode) || new Set<string>()
      allowedIds.add(sourceDocId)
      allowedExistingIdsByCode.set(normalizedCode, allowedIds)
    }

    const mainCode = resolvedMainDocumentCode()
    if (form.phan_loai_tl !== "con" && mainCode) {
      codesToCheck.push(mainCode)
      if (isReviewFlow) {
        allowExistingCodeForDoc(mainCode, reviewDocId || parentReviewSourceDocId || null)
      }
    }
    for (const row of childDraftRows) {
      const code = childRecordCode(row)
      if (code) codesToCheck.push(code)
    }
    for (const row of childReviewRows) {
      const code = normalizeDocumentCode(row.doi_ma ? row.ma_tai_lieu_moi : row.ma_tai_lieu_cu)
      if (!code) continue
      codesToCheck.push(code)
      if (isReviewFlow) {
        allowExistingCodeForDoc(code, row.old_doc_id || null)
      }
    }
    const normalizedCodes = codesToCheck.map((code) => normalizeDocumentCode(code)).filter(Boolean)
    const duplicateInDraft = normalizedCodes.find((code, index) => normalizedCodes.indexOf(code) !== index)
    if (duplicateInDraft) return `M\u00e3 ${duplicateInDraft} b\u1ecb tr\u00f9ng trong danh s\u00e1ch \u0111ang so\u1ea1n th\u1ea3o.`
    if (normalizedCodes.length === 0) return null

    const { data, error } = await supabase
      .from("iso_documents")
      .select("id, ma_tai_lieu, ten_tai_lieu, trang_thai")
      .eq("factory_id", factoryId)
    if (error) return error.message

    const existing = ((data || []) as Pick<IsoDocument, "id" | "ma_tai_lieu" | "ten_tai_lieu" | "trang_thai">[]).find((item) => {
      if (!item.ma_tai_lieu) return false
      if (!isNew && item.id === docId) return false
      const normalizedCode = normalizeDocumentCode(item.ma_tai_lieu)
      if (!normalizedCodes.includes(normalizedCode)) return false
      const allowedIds = allowedExistingIdsByCode.get(normalizedCode)
      if (allowedIds?.has(item.id)) return false
      if (isReviewFlow && item.trang_thai !== "co_hieu_luc") return false
      return true
    })
    if (!existing) return null
    return `M\u00e3 ${existing.ma_tai_lieu} \u0111\u00e3 t\u1ed3n t\u1ea1i${existing.ten_tai_lieu ? ` (${existing.ten_tai_lieu})` : ""}. Kh\u00f4ng th\u1ec3 so\u1ea1n th\u1ea3o m\u00e3 tr\u00f9ng.`
  }

  const validateForm = () => {
    const isReviewForm = form.chon_quy_trinh === "Soát xét"
    const isConForm = form.phan_loai_tl === "con"
    const requireValue = (value: string | null | undefined, label: string) => {
      if (!value || !value.trim()) return `Vui lòng nhập/chọn ${label}`
      return null
    }
    const commonErrors = [
      form.standard_ids.length === 0 ? "Vui lòng chọn tiêu chuẩn" : null,
      requireValue(form.phong_ban, "phòng ban"),
      !isConForm ? requireValue(form.loai_tai_lieu, "loại tài liệu") : null,
      !isConForm ? requireValue(form.ten_tai_lieu, "tên tài liệu") : null,
      !isConForm ? requireValue(form.lan_ban_hanh, isReviewForm ? "lần sửa đổi" : "lần ban hành") : null,
      !isConForm && !isValidRevisionText(form.lan_ban_hanh) ? "Lần ban hành/lần sửa đổi phải có dạng 2 chữ số hoặc NN/NN, ví dụ 01 hoặc 01/01" : null,
      requireValue(form.cap_tl, isConForm ? "cấp hồ sơ" : "cấp tài liệu"),
      requireValue(form.soan_thao_user_id, "người soạn thảo"),
      form.cap_tl === "Cấp 1" ? requireValue(form.xem_xet_user_id, "người xem xét") : null,
      requireValue(form.phe_duyet_user_id, "người phê duyệt"),
    ].filter(Boolean)
    if (commonErrors.length > 0) return commonErrors[0] as string

    if (isReviewForm) {
      // TH4: soát xét hồ sơ con — validate childReviewRows khi TẠO MỚI; khi SỬA validate bản ghi hiện tại
      if (isConForm) {
        if (!reviewParentDocId) return "Vui lòng chọn tài liệu"
        if (isNew) {
          if (childReviewRows.length === 0) return "Vui lòng thêm ít nhất một hồ sơ cần soát xét"
          const invalidRow = childReviewRows.find((row) => !row.old_doc_id || !row.lan_sua_doi || !row.ten_tai_lieu_moi.trim() || !row.file_url)
          if (invalidRow) return "Vui lòng điền đủ mã hồ sơ, lần sửa đổi, tên mới và file cho từng dòng"
          if (childReviewRows.some((row) => !isValidRevisionText(row.lan_sua_doi))) return "Lần sửa đổi của hồ sơ phải có dạng 2 chữ số hoặc NN/NN, ví dụ 01 hoặc 01/01"
          const dupMa = childReviewRows.filter((row) => row.doi_ma && !row.ma_tai_lieu_moi.trim())
          if (dupMa.length > 0) return "Vui lòng nhập mã hồ sơ mới cho các dòng có đổi mã"
          const newCodes = childReviewRows.map((row) => normalizeDocumentCode(row.doi_ma ? row.ma_tai_lieu_moi : row.ma_tai_lieu_cu))
          const hasDupNewCode = new Set(newCodes).size !== newCodes.length
          if (hasDupNewCode) return "Có mã hồ sơ mới bị trùng nhau trong danh sách"
        } else {
          const editConErrors = [
            requireValue(form.ten_tai_lieu, "tên hồ sơ mới"),
            requireValue(form.lan_ban_hanh, "lần sửa đổi"),
            !isValidRevisionText(form.lan_ban_hanh) ? "Lần sửa đổi của hồ sơ phải có dạng 2 chữ số hoặc NN/NN, ví dụ 01 hoặc 01/01" : null,
            form.doi_ma_tai_lieu ? requireValue(form.ma_tai_lieu_moi, "mã hồ sơ mới") : null,
          ].filter(Boolean)
          if (editConErrors.length > 0) return editConErrors[0] as string
        }
      } else {
        // TH3: soát xét tài liệu — validate single-row fields
        const reviewErrors = [
          requireValue(form.ma_tai_lieu_cu || form.ma_tai_lieu, "mã tài liệu"),
          requireValue(form.ten_tai_lieu_cu, "tên tài liệu cũ"),
          form.doi_ma_tai_lieu ? requireValue(form.ma_tai_lieu_moi, "mã tài liệu mới") : null,
          requireValue(form.ly_do_soat_xet, "lý do soát xét"),
          requireValue(form.noi_dung_soat_xet, "nội dung soát xét"),
        ].filter(Boolean)
        if (reviewErrors.length > 0) return reviewErrors[0] as string
        if (childReviewRows.length > 0) {
          const invalidRow = childReviewRows.find((row) => !row.old_doc_id || !row.lan_sua_doi || !row.ten_tai_lieu_moi.trim() || !row.file_url)
          if (invalidRow) return "Vui lòng điền đủ mã hồ sơ, lần sửa đổi, tên mới và file cho từng hồ sơ đang soát xét"
          if (childReviewRows.some((row) => !isValidRevisionText(row.lan_sua_doi))) return "Lần sửa đổi của hồ sơ phải có dạng 2 chữ số hoặc NN/NN, ví dụ 01 hoặc 01/01"
          if (childReviewRows.some((row) => row.doi_ma && !row.ma_tai_lieu_moi.trim())) return "Vui lòng nhập mã hồ sơ mới cho các hồ sơ có đổi mã"
        }
        if (childDraftRows.length > 0) {
          const invalidDraftRow = childDraftRows.find((row) =>
            !row.loai_tai_lieu || !row.so_hieu || !row.ten_tai_lieu.trim() || !row.lan_ban_hanh || !row.file_url
          )
          if (invalidDraftRow) return "Vui lòng nhập đủ Loại hồ sơ, Tên hồ sơ, Số hiệu, Lần ban hành và File hồ sơ cho từng hồ sơ mới"
          if (childDraftRows.some((row) => !isValidRevisionText(row.lan_ban_hanh))) {
            return "Lần ban hành của hồ sơ mới phải có dạng 2 chữ số hoặc NN/NN, ví dụ 00 hoặc 01/01"
          }
        }
      }
      const sharedReviewErrors = [
        requireValue(form.ly_do_soat_xet, "lý do soát xét"),
        requireValue(form.noi_dung_soat_xet, "nội dung soát xét"),
      ].filter(Boolean)
      return sharedReviewErrors[0] as string | undefined
    }

    const draftErrors = isConForm
      ? isNew
        ? [
            requireValue(selectedParentDocId, "tài liệu"),
            requireValue(form.ma_tai_lieu_cha, "mã tài liệu"),
            requireValue(form.loai_tai_lieu_cha, "loại tài liệu"),
            requireValue(form.so_hieu_cha, "số hiệu tài liệu"),
            childDraftRows.length === 0 ? "Vui lòng thêm ít nhất một hồ sơ" : null,
          ]
        : [
            requireValue(selectedParentDocId, "tài liệu"),
            requireValue(form.ten_tai_lieu, "tên hồ sơ"),
            requireValue(form.lan_ban_hanh, "lần ban hành"),
            !isValidRevisionText(form.lan_ban_hanh) ? "Lần ban hành của hồ sơ phải có dạng 2 chữ số hoặc NN/NN, ví dụ 00 hoặc 01/01" : null,
          ]
      : form.khong_co_ma
        ? []
        : [
            requireValue(form.so_hieu, "số hiệu"),
            requireValue(form.ma_tai_lieu, "mã tài liệu"),
          ]
    return draftErrors.filter(Boolean)[0] as string | undefined
  }

  const handleSave = async () => {
    if (!factoryId) return
    setSaving(true)
    setSaveError(null)
    try {
      const validationError = validateForm()
      if (validationError) { setSaveError(validationError); return }
      const duplicateCodeError = await validateUniqueDocumentCodes()
      if (duplicateCodeError) { setSaveError(duplicateCodeError); return }

      const session = await getFreshAuthSession()
      const currentDocCode = resolvedMainDocumentCode()
      const payload = {
        factory_id: factoryId,
        ma_tai_lieu: currentDocCode || null,
        ten_tai_lieu: form.ten_tai_lieu,
        loai_tai_lieu: form.loai_tai_lieu || null,
        phong_ban: form.phong_ban || null,
        cap_tl: form.cap_tl || null,
        chon_quy_trinh: form.chon_quy_trinh || null,
        lan_ban_hanh: normalizeRevisionText(form.lan_ban_hanh),
        soan_thao: form.soan_thao || null,
        soan_thao_user_id: form.soan_thao_user_id || null,
        xem_xet: form.cap_tl === "Cấp 2" ? null : (form.xem_xet || null),
        xem_xet_user_id: form.cap_tl === "Cấp 2" ? null : (form.xem_xet_user_id || null),
        phe_duyet: form.phe_duyet || null,
        phe_duyet_user_id: form.phe_duyet_user_id || null,
        ghi_chu: form.ghi_chu || null,
        mo_ta_tim_kiem: form.mo_ta_tim_kiem || null,
        doi_ma_tai_lieu: !!form.doi_ma_tai_lieu,
        ma_tai_lieu_cu: form.ma_tai_lieu_cu || doc?.ma_tai_lieu_cu || doc?.ma_tai_lieu || form.ma_tai_lieu || null,
        ly_do_soat_xet: form.ly_do_soat_xet || null,
        noi_dung_soat_xet: form.noi_dung_soat_xet || null,
        ma_tai_lieu_moi: form.doi_ma_tai_lieu ? (formatDocumentCode(form.ma_tai_lieu_moi) || null) : null,
        phan_loai_tl: form.phan_loai_tl || "cha",
        parent_doc_id: form.phan_loai_tl === "con" ? (selectedParentDocId || reviewParentDocId || null) : null,
        file_goc_url: uploadedFileUrl || null,
        file_template_url: uploadedFileUrl || null,
        ...(uploadedFileUrl && uploadedFileUrl !== doc?.file_goc_url ? {
          file_signed_pdf_url: null,
          file_signed_office_url: null,
          file_signed_office_type: null,
        } : {}),
        file_soat_xet_url: reviewRequestFileUrl || null,
        file_phieu_yeu_cau_thay_doi_url: reviewChangeFileUrl || null,
        file_de_nghi_soat_xet_url: reviewRequestFileUrl || null,
        created_by: session?.user?.id,
      }

      const saveStandards = async (id: string) => {
        await supabase.from("iso_document_standards").delete().eq("doc_id", id).eq("factory_id", factoryId)
        const rows = form.standard_ids.map((standardId) => ({
          doc_id: id,
          standard_id: standardId,
          factory_id: factoryId,
        }))
        if (rows.length > 0) await supabase.from("iso_document_standards").insert(rows)
      }

      const saveChildDraftRecords = async (parentId: string) => {
        if (childDraftRows.length === 0) return []
        const invalidRow = childDraftRows.find((row) =>
          !row.loai_tai_lieu || !row.so_hieu || !row.ten_tai_lieu.trim() || !row.lan_ban_hanh || !row.file_url
        )
        if (invalidRow) {
          setSaveError("Vui lòng nhập đủ Loại hồ sơ, Tên hồ sơ, Số hiệu, Lần ban hành và File hồ sơ cho từng dòng.")
          return null
        }
        if (childDraftRows.some((row) => !isValidRevisionText(row.lan_ban_hanh))) {
          setSaveError("Lần ban hành của hồ sơ phải có dạng 2 chữ số hoặc NN/NN, ví dụ 00 hoặc 01/01.")
          return null
        }
        const parentCode = resolvedChildParentCode()
        const childPayloads = childDraftRows.map((row) => {
          const childCode = buildMaTaiLieuCon(parentCode, row.loai_tai_lieu, row.so_hieu)
          return {
            ...payload,
            ma_tai_lieu: childCode,
            ten_tai_lieu: row.ten_tai_lieu,
            loai_tai_lieu: row.loai_tai_lieu,
            lan_ban_hanh: normalizeRevisionText(row.lan_ban_hanh),
            ghi_chu: row.ghi_chu || null,
            phan_loai_tl: "con",
            parent_doc_id: parentId,
            ma_tai_lieu_cu: childCode,
            file_goc_url: row.file_url,
            file_template_url: row.file_url,
            file_soat_xet_url: null,
            file_phieu_yeu_cau_thay_doi_url: null,
            file_de_nghi_soat_xet_url: null,
          }
        })
        const { data, error } = await supabase
          .from("iso_documents")
          .insert(childPayloads)
          .select("id")
        if (error) { setSaveError(error.message); return null }
        const createdIds = (data || []).map((row) => row.id)
        await Promise.all(createdIds.map((id) => saveStandards(id)))
        setChildDraftRows([])
        showToast(true, `Đã tạo ${createdIds.length} hồ sơ cho ${form.ma_tai_lieu}`)
        return createdIds
      }

      const saveChildReviewRecords = async (parentId: string) => {
        if (childReviewRows.length === 0) return []
        const childReviewPayloads = childReviewRows.map((row) => ({
          factory_id: factoryId,
          ma_tai_lieu: formatDocumentCode(row.doi_ma && row.ma_tai_lieu_moi ? row.ma_tai_lieu_moi : row.ma_tai_lieu_cu) || null,
          ten_tai_lieu: row.ten_tai_lieu_moi,
          loai_tai_lieu: row.loai_tai_lieu || null,
          phong_ban: form.phong_ban || null,
          cap_tl: form.cap_tl || null,
          chon_quy_trinh: "Soát xét",
          lan_ban_hanh: normalizeRevisionText(row.lan_sua_doi, "01"),
          soan_thao: form.soan_thao || null,
          soan_thao_user_id: form.soan_thao_user_id || null,
          xem_xet: form.xem_xet || null,
          xem_xet_user_id: form.xem_xet_user_id || null,
          phe_duyet: form.phe_duyet || null,
          phe_duyet_user_id: form.phe_duyet_user_id || null,
          ghi_chu: form.ghi_chu || null,
          doi_ma_tai_lieu: row.doi_ma,
          ma_tai_lieu_cu: row.ma_tai_lieu_cu,
          ly_do_soat_xet: form.ly_do_soat_xet || null,
          noi_dung_soat_xet: form.noi_dung_soat_xet || null,
          ma_tai_lieu_moi: row.doi_ma && row.ma_tai_lieu_moi ? formatDocumentCode(row.ma_tai_lieu_moi) : null,
          phan_loai_tl: "con",
          parent_doc_id: parentId,
          file_goc_url: row.file_url,
          file_template_url: row.file_url,
          file_soat_xet_url: reviewRequestFileUrl || null,
          file_phieu_yeu_cau_thay_doi_url: reviewChangeFileUrl || null,
          file_de_nghi_soat_xet_url: reviewRequestFileUrl || null,
          created_by: session?.user?.id,
        }))
        const { data, error } = await supabase
          .from("iso_documents")
          .insert(childReviewPayloads)
          .select("id")
        if (error) { setSaveError(error.message); return null }
        const createdIds = (data || []).map((row) => row.id)
        await Promise.all(createdIds.map((id) => saveStandards(id)))
        setChildReviewRows([])
        return createdIds
      }

      const saveChildRecords = async () => {
        if (form.phan_loai_tl === "con" || childUploadFiles.length === 0) return true
        const firstChildNumber = parseInt(childUploadStartNo)
        if (!Number.isFinite(firstChildNumber) || firstChildNumber < 1) {
          setSaveError("Số hiệu bắt đầu của hồ sơ không hợp lệ.")
          return false
        }
        const childPayloads = childUploadFiles.map((file, index) => {
          const childCode = buildMaTaiLieuCon(form.ma_tai_lieu, childUploadType, String(firstChildNumber + index))
          return {
            ...payload,
            ma_tai_lieu: childCode,
            ten_tai_lieu: stripFileExtension(file.name) || form.ten_tai_lieu,
            loai_tai_lieu: childUploadType,
            phan_loai_tl: "con",
            ma_tai_lieu_cu: childCode,
            file_goc_url: file.url,
            file_template_url: file.url,
            file_soat_xet_url: null,
            file_phieu_yeu_cau_thay_doi_url: null,
            file_de_nghi_soat_xet_url: null,
          }
        })
        const { data, error } = await supabase
          .from("iso_documents")
          .insert(childPayloads)
          .select("id")
        if (error) { setSaveError(error.message); return false }
        const createdIds = (data || []).map((row) => row.id)
        await Promise.all(createdIds.map((id) => saveStandards(id)))
        setChildUploadFiles([])
        showToast(true, `Đã tạo ${createdIds.length} hồ sơ cho ${form.ma_tai_lieu}`)
        return true
      }
      void saveChildRecords

      if (form.phan_loai_tl === "con" && isNew && form.chon_quy_trinh !== "Soát xét") {
        const createdIds = await saveChildDraftRecords(selectedParentDocId)
        if (!createdIds) return
        if (createdIds.length > 1) showToast(true, `Đã tạo ${createdIds.length} hồ sơ thành công. Đang mở hồ sơ đầu tiên...`)
        router.replace(`/dashboard/iso/documents/${createdIds[0] || selectedParentDocId}`)
        return
      }

      // TH4: soát xét nhiều hồ sơ con cùng lúc
      if (form.phan_loai_tl === "con" && isNew && form.chon_quy_trinh === "Soát xét") {
        const basePayload = {
          factory_id: factoryId,
          chon_quy_trinh: "Soát xét",
          phan_loai_tl: "con",
          parent_doc_id: reviewParentDocId || null,
          cap_tl: form.cap_tl || null,
          phong_ban: form.phong_ban || null,
          ly_do_soat_xet: form.ly_do_soat_xet || null,
          noi_dung_soat_xet: form.noi_dung_soat_xet || null,
          ghi_chu: form.ghi_chu || null,
          soan_thao: form.soan_thao || null,
          soan_thao_user_id: form.soan_thao_user_id || null,
          xem_xet: form.xem_xet || null,
          xem_xet_user_id: form.xem_xet_user_id || null,
          phe_duyet: form.phe_duyet || null,
          phe_duyet_user_id: form.phe_duyet_user_id || null,
          file_phieu_yeu_cau_thay_doi_url: reviewChangeFileUrl || null,
          file_de_nghi_soat_xet_url: reviewRequestFileUrl || null,
          file_soat_xet_url: reviewRequestFileUrl || null,
          created_by: (await getFreshAuthSession())?.user?.id,
        }
        const childReviewPayloads = childReviewRows.map((row) => ({
          ...basePayload,
          ma_tai_lieu: row.doi_ma && row.ma_tai_lieu_moi ? formatDocumentCode(row.ma_tai_lieu_moi) : formatDocumentCode(row.ma_tai_lieu_cu),
          ten_tai_lieu: row.ten_tai_lieu_moi,
          loai_tai_lieu: row.loai_tai_lieu || null,
          lan_ban_hanh: normalizeRevisionText(row.lan_sua_doi, "01"),
          doi_ma_tai_lieu: row.doi_ma,
          ma_tai_lieu_cu: row.ma_tai_lieu_cu,
          ma_tai_lieu_moi: row.doi_ma && row.ma_tai_lieu_moi ? formatDocumentCode(row.ma_tai_lieu_moi) : null,
          file_goc_url: row.file_url,
          file_template_url: row.file_url,
          standard_ids: form.standard_ids,
        }))
        const { data: insertedRows, error: insertErr } = await supabase
          .from("iso_documents")
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          .insert(childReviewPayloads.map(({ standard_ids: _sid, ...rest }) => rest))
          .select("id")
        if (insertErr) { setSaveError(insertErr.message); return }
        const insertedIds = (insertedRows || []).map((r) => r.id)
        await Promise.all(insertedIds.map((id) => saveStandards(id)))
        setChildReviewRows([])
        if (form.soan_thao_user_id && form.soan_thao_user_id !== session?.user?.id && insertedIds.length > 0) {
          void fetch("/api/iso/notify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              docId: insertedIds[0],
              factoryId,
              action: "giao_soan_thao",
              recipientUserIds: [form.soan_thao_user_id],
              actorUserId: session?.user?.id,
            }),
          }).catch(console.error)
        }
        showToast(true, `Đã tạo ${insertedIds.length} hồ sơ soát xét`)
        router.replace(`/dashboard/iso/documents/${insertedIds[0]}`)
        return
      }

      if (isNew) {
        const { data, error } = await supabase
          .from("iso_documents")
          .insert(payload)
          .select("id")
          .single()
        if (error) { setSaveError(error.message); return }
        await saveStandards(data.id)
        const createdReviewChildIds = await saveChildReviewRecords(data.id)
        if (createdReviewChildIds === null) return
        const createdIds = await saveChildDraftRecords(data.id)
        if (!createdIds) return
        void loadEffectiveDocs(factoryId)

        // Gửi thông báo phân công nếu người soạn thảo khác người tạo
        const currentUserId = session?.user?.id
        if (form.soan_thao_user_id && form.soan_thao_user_id !== currentUserId) {
          void fetch("/api/iso/notify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              docId: data.id,
              factoryId,
              action: "giao_soan_thao",
              recipientUserIds: [form.soan_thao_user_id],
              actorUserId: currentUserId,
            }),
          }).catch(console.error)
        }

        showToast(true, "Đã tạo tài liệu")
        router.replace(`/dashboard/iso/documents/${data.id}`)
      } else {
        // Không ghi đè created_by khi cập nhật để giữ nguyên người tạo và không làm tách lô hồ sơ con.
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { created_by: _ignoreCreatedBy, ...updatePayload } = payload
        const { error } = await supabase
          .from("iso_documents")
          .update(updatePayload)
          .eq("id", docId)
          .eq("factory_id", factoryId)
        if (error) { setSaveError(error.message); return }
        await saveStandards(docId)

        // Đồng bộ các trường cấp bộ/lô sang toàn bộ hồ sơ đi kèm (cả TH3 cha+con lẫn TH4 lô con)
        // để tránh lệch nhân sự ký (lỗi 403) hoặc tách rời lô khi sửa.
        if (childDocs.length > 0) {
          const sharedBatchPayload: Record<string, unknown> = {
            cap_tl: updatePayload.cap_tl,
            soan_thao: updatePayload.soan_thao,
            soan_thao_user_id: updatePayload.soan_thao_user_id,
            xem_xet: updatePayload.xem_xet,
            xem_xet_user_id: updatePayload.xem_xet_user_id,
            phe_duyet: updatePayload.phe_duyet,
            phe_duyet_user_id: updatePayload.phe_duyet_user_id,
            ...(form.chon_quy_trinh === "Soát xét"
              ? {
                  ly_do_soat_xet: updatePayload.ly_do_soat_xet,
                  noi_dung_soat_xet: updatePayload.noi_dung_soat_xet,
                  file_soat_xet_url: updatePayload.file_soat_xet_url,
                  file_phieu_yeu_cau_thay_doi_url: updatePayload.file_phieu_yeu_cau_thay_doi_url,
                  file_de_nghi_soat_xet_url: updatePayload.file_de_nghi_soat_xet_url,
                }
              : {}),
          }
          const siblingIds = childDocs.map((c) => c.id)
          const { error: batchSyncError } = await supabase
            .from("iso_documents")
            .update(sharedBatchPayload)
            .in("id", siblingIds)
            .eq("factory_id", factoryId)
          if (batchSyncError) {
            setSaveError("Đã lưu tài liệu chính nhưng chưa đồng bộ được các hồ sơ đi kèm: " + batchSyncError.message)
            return
          }
          await Promise.all(siblingIds.map((id) => saveStandards(id)))
        }

        const createdReviewChildIds = await saveChildReviewRecords(docId)
        if (createdReviewChildIds === null) return
        const createdIds = await saveChildDraftRecords(docId)
        if (!createdIds) return
        void loadEffectiveDocs(factoryId)

        // Gửi thông báo phân công nếu đổi người soạn thảo khác người hiện tại và khác người cũ
        const currentUserId = session?.user?.id
        if (
          form.soan_thao_user_id &&
          form.soan_thao_user_id !== currentUserId &&
          form.soan_thao_user_id !== doc?.soan_thao_user_id
        ) {
          void fetch("/api/iso/notify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              docId,
              factoryId,
              action: "giao_soan_thao",
              recipientUserIds: [form.soan_thao_user_id],
              actorUserId: currentUserId,
            }),
          }).catch(console.error)
        }

        showToast(true, "Đã lưu thay đổi")
        setIsEditMode(false)
        void loadDoc(docId, factoryId)
      }
    } finally {
      setSaving(false)
    }
  }

  // Helper: danh sách user nhận thông báo theo action
  const getNotifyRecipients = (action: PinModalAction, d: IsoDocument): string[] => {
    switch (action) {
      case "gui_xem_xet":
        if (d.cap_tl === "Cấp 2") return [d.phe_duyet_user_id].filter(Boolean) as string[]
        return [d.xem_xet_user_id].filter(Boolean) as string[]
      case "gui_phe_duyet": return [d.phe_duyet_user_id].filter(Boolean) as string[]
      case "phe_duyet": return [d.soan_thao_user_id, d.xem_xet_user_id].filter(Boolean) as string[]
      case "tra_ve":
      case "khong_xem_xet": return [d.soan_thao_user_id].filter(Boolean) as string[]
      case "tu_choi_phe_duyet":
        if (d.cap_tl === "Cấp 2") return [d.soan_thao_user_id].filter(Boolean) as string[]
        return [d.xem_xet_user_id, d.soan_thao_user_id].filter(Boolean) as string[]
      case "gui_lai_phe_duyet": return [d.phe_duyet_user_id].filter(Boolean) as string[]
      case "tra_ve_nhap": return [d.soan_thao_user_id].filter(Boolean) as string[]
      default: return []
    }
  }

  // Thực hiện chuyển trạng thái sau khi PIN đã được xác minh
  const doTransition = async (
    action: PinModalAction,
    token: string | null,
    placement: SignPlacement | null,
    lyDo?: string,
    signedFilePlacements: SignedFilePlacement[] = [],
    transitionSignAs: SignAsType = "none",
  ) => {
    if (!factoryId || !user || !doc) return
    const now = new Date().toISOString()
    let invalidatedIds: string[] = []
    let invalidatedEntries: Array<{ id: string; code: string }> = []
    const childDocIds = childDocs.map((child) => child.id).filter(Boolean)
    const collectReviewCodesToInvalidate = () => {
      const docsToApprove = [doc, ...childDocs].filter((item): item is IsoDocument => !!item)
      const codes = new Set<string>()
      const approvingIds = new Set<string>()

      for (const item of docsToApprove) {
        approvingIds.add(item.id)
        if (item.chon_quy_trinh !== "Soát xét") continue
        const oldCode = normalizeDocumentCode(item.ma_tai_lieu_cu || item.ma_tai_lieu)
        const newCode = normalizeDocumentCode(item.doi_ma_tai_lieu ? (item.ma_tai_lieu_moi || item.ma_tai_lieu) : item.ma_tai_lieu)
        if (oldCode) codes.add(oldCode)
        if (newCode) codes.add(newCode)
      }

      return {
        codes: [...codes],
        approvingIds: [...approvingIds],
      }
    }
    const updateChildDocs = async (payload: Record<string, unknown>) => {
      if (childDocIds.length === 0) return null
      const { error } = await supabase
        .from("iso_documents")
        .update(payload)
        .in("id", childDocIds)
        .eq("factory_id", factoryId)
      return error
    }

    const noSignActions: PinModalAction[] = ["tra_ve", "khong_xem_xet", "tu_choi_phe_duyet", "tra_ve_nhap"]
    // Tạo PDF ký duyệt. Tách thành hàm để các bước gửi đi (soạn thảo/xem xét) chạy
    // TRƯỚC khi đổi trạng thái: đóng dấu lỗi thì dừng, không để tài liệu "chờ xem xét"
    // mà file thiếu chữ ký của bước trước (bug NMCB-QT77, 2026-10-13).
    const generateSignedPdfs = async (): Promise<{ pdfError: string | null; pdfWarning: string | null }> => {
    let pdfError: string | null = null
    let pdfWarning: string | null = null
    const placementsToGenerate = signedFilePlacements.length > 0
      ? signedFilePlacements
      : (placement ? [{ docId, kind: "main" as const, placement }] : [])
    if (token && !noSignActions.includes(action) && placementsToGenerate.length > 0) {
      try {
        for (const filePlacement of placementsToGenerate) {
        const pdfRes = await fetch("/api/sign/generate-pdf", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token,
            docId: filePlacement.docId,
            docType: "iso",
            fileKind: filePlacement.kind,
            signaturePlacement: filePlacement.placement,
            skipTagLabels: confirmedSkipTags,
            action,
          }),
        })
        const pdfJson = await pdfRes.json()
        console.log("[generate-pdf] status:", pdfRes.status, "response:", pdfJson)
        if (pdfJson.ok) {
          if (pdfJson.skipped) {
            showToast(true, "File không phải PDF — chữ ký số không được nhúng, đã lưu workflow")
          }
          // Cập nhật state ngay để UI hiển thị link PDF mà không cần chờ loadDoc
          if (pdfJson.signedPdfUrl) {
            if (filePlacement.docId === docId) {
              setDoc((prev) => prev
                ? {
                    ...prev,
                    ...(filePlacement.kind === "main" ? { file_signed_pdf_url: pdfJson.signedPdfUrl as string } : {}),
                    ...(filePlacement.kind === "change_request" ? { file_phieu_yeu_cau_thay_doi_signed_url: pdfJson.signedPdfUrl as string } : {}),
                    ...(filePlacement.kind === "review_request" ? { file_de_nghi_soat_xet_signed_url: pdfJson.signedPdfUrl as string } : {}),
                  }
                : prev)
            } else if (filePlacement.kind === "main") {
              setChildDocs((rows) => rows.map((child) =>
                child.id === filePlacement.docId
                  ? { ...child, file_signed_pdf_url: pdfJson.signedPdfUrl as string }
                  : child
              ))
            }
          }
          if (pdfJson.metaMismatched?.length > 0) {
            setHeaderMismatchWarnings(pdfJson.metaMismatched as Array<{ found: string; expected: string }>)
          }
          if (pdfJson.diagnostics?.metaFillError && !pdfJson.skipped) {
            showToast(false, "Không đọc được text của PDF — tag header/footer chưa được điền. Kiểm tra PDF template có chứa text thuần (không phải ảnh).")
            console.warn("[generate-pdf] metaFillError:", pdfJson.diagnostics.metaFillError)
          }
          const failedSigs = pdfJson.diagnostics?.sigImgLoadFailed as string[] | undefined
          if (failedSigs && failedSigs.length > 0) {
            const failedNames = (pdfJson.diagnostics?.sigImgMissingNames as string[] | undefined) ?? []
            pdfWarning = `${failedSigs.length} người ký chưa có ảnh chữ ký${failedNames.length ? ` (${failedNames.join(", ")})` : ""}. Vào Cài đặt → Chữ ký cá nhân để upload.`
          }
          const outOfRange = (pdfJson.diagnostics?.pageOutOfRangeNames as string[] | undefined) ?? []
          if (outOfRange.length > 0) {
            const msg = `Vị trí ký của ${outOfRange.join(", ")} nằm ngoài số trang PDF — kiểm tra lại mẫu vị trí ký.`
            pdfWarning = pdfWarning ? `${pdfWarning} | ${msg}` : msg
          }
        } else {
          pdfError = (pdfJson.error as string) ?? "Không rõ lỗi"
          break
        }
        }
      } catch (pdfErr) {
        pdfError = pdfErr instanceof Error ? pdfErr.message : String(pdfErr)
      }
    }

    return { pdfError, pdfWarning }
    }

    try {
      // Trả về / từ chối không cần PIN (2026-10-13) ⇒ token null, không ký file Office.
      const officeError = token ? await generateOfficeFiles(token, action) : null
      if (officeError && !noSignActions.includes(action)) {
        showToast(false, "Không thể ký DOCX/XLSX: " + officeError)
        return
      }

      // Các bước GỬI ĐI (soạn thảo / xem xét) đóng dấu PDF trước, lỗi thì không đổi trạng thái.
      // Phê duyệt giữ thứ tự cũ (cần phe_duyet_sign_as/hết hiệu lực bản cũ ghi trước).
      const preGenerated = !!token && (action === "gui_xem_xet" || action === "gui_phe_duyet" || action === "gui_lai_phe_duyet")
      let preWarning: string | null = null
      if (preGenerated) {
        const mainIsPdf = /\.pdf(\?|$)/i.test(doc.file_goc_url || "")
        const hasPlacements = signedFilePlacements.length > 0 || !!placement
        if (mainIsPdf && !hasPlacements) {
          showToast(false, "Chưa có vị trí chữ ký cho tài liệu nên chưa gửi đi. Mở lại màn ký và đặt chữ ký.")
          return
        }
        const r = await generateSignedPdfs()
        if (r.pdfError) {
          showToast(false, "Không đóng dấu được chữ ký lên PDF nên chưa gửi đi: " + r.pdfError)
          return
        }
        preWarning = r.pdfWarning
      }

      if (action === "gui_xem_xet") {
        // Cấp 2 đi thẳng vào cho_phe_duyet; Cấp 1 qua cho_xem_xet
        const newStatus = doc.cap_tl === "Cấp 2" ? "cho_phe_duyet" : "cho_xem_xet"
        const { error } = await supabase
          .from("iso_documents")
          .update({ trang_thai: newStatus, ky_soan_thao_at: now })
          .eq("id", docId).eq("factory_id", factoryId)
        if (error) { showToast(false, error.message); return }
        const childError = await updateChildDocs({ trang_thai: newStatus, ky_soan_thao_at: now })
        if (childError) { showToast(false, childError.message); return }

      } else if (action === "gui_phe_duyet") {
        const { error } = await supabase
          .from("iso_documents")
          .update({ trang_thai: "cho_phe_duyet", ky_xem_xet_at: now })
          .eq("id", docId).eq("factory_id", factoryId)
        if (error) { showToast(false, error.message); return }
        const childError = await updateChildDocs({ trang_thai: "cho_phe_duyet", ky_xem_xet_at: now })
        if (childError) { showToast(false, childError.message); return }

      } else if (action === "phe_duyet") {
        const isReview = doc.chon_quy_trinh === "Soát xét"
        const newDocumentCode = doc.doi_ma_tai_lieu && doc.ma_tai_lieu_moi ? doc.ma_tai_lieu_moi : doc.ma_tai_lieu
        const { codes: reviewCodesToInvalidate, approvingIds } = collectReviewCodesToInvalidate()
        if (reviewCodesToInvalidate.length > 0) {
          // Phân trang: bảng có thể > 1000 dòng, PostgREST cắt im lặng (rule 04).
          let toInvalidate: Array<{ id: string; ma_tai_lieu: string | null }> = []
          try {
            toInvalidate = await fetchAllPaginated<{ id: string; ma_tai_lieu: string | null }>((from, to) =>
              supabase
                .from("iso_documents")
                .select("id, ma_tai_lieu")
                .eq("factory_id", factoryId)
                .eq("trang_thai", "co_hieu_luc")
                .order("id", { ascending: true })
                .range(from, to),
            )
          } catch (invalidateLookupError) {
            showToast(false, getErrorMessage(invalidateLookupError, "Không tải được danh sách tài liệu cần hết hiệu lực"))
            return
          }
          const reviewCodeSet = new Set(reviewCodesToInvalidate)
          invalidatedEntries = ((toInvalidate || []) as Array<{ id: string; ma_tai_lieu: string | null }>)
            .filter((item) => reviewCodeSet.has(normalizeDocumentCode(item.ma_tai_lieu)) && !approvingIds.includes(item.id))
            .map((item) => ({ id: item.id, code: normalizeDocumentCode(item.ma_tai_lieu) }))
          invalidatedIds = invalidatedEntries.map((entry) => entry.id)
        }
        if (invalidatedIds.length > 0) {
          const { error: invalidateError } = await supabase
            .from("iso_documents")
            .update({ trang_thai: "het_hieu_luc", ngay_het_hieu_luc: now })
            .in("id", invalidatedIds)
            .eq("factory_id", factoryId)
          if (invalidateError) { showToast(false, invalidateError.message); return }
        }
        const updatePayload: Record<string, unknown> = {
          trang_thai: "co_hieu_luc",
          ky_phe_duyet_at: now,
          ngay_hieu_luc: now,
          phe_duyet_sign_as: transitionSignAs === "none" ? null : transitionSignAs,
        }
        // Soát xét đổi mã: gán mã mới từ ma_tai_lieu_moi
        if (isReview && newDocumentCode) {
          updatePayload.ma_tai_lieu = newDocumentCode
        }
        const { error } = await supabase
          .from("iso_documents")
          .update(updatePayload)
          .eq("id", docId).eq("factory_id", factoryId)
        if (error) { showToast(false, error.message); return }
        if (childDocIds.length > 0) {
          const childReviewUpdates = childDocs
            .filter((child) => child.chon_quy_trinh === "Soát xét" && child.doi_ma_tai_lieu && child.ma_tai_lieu_moi)
            .map((child) => ({
              id: child.id,
              ma_tai_lieu: child.ma_tai_lieu_moi as string,
              trang_thai: "co_hieu_luc" as const,
              ky_phe_duyet_at: now,
              ngay_hieu_luc: now,
              phe_duyet_sign_as: transitionSignAs === "none" ? null : transitionSignAs,
            }))
          const childReviewUpdateIds = new Set(childReviewUpdates.map((child) => child.id))
          for (const childUpdate of childReviewUpdates) {
            const { error: childReviewError } = await supabase
              .from("iso_documents")
              .update(childUpdate)
              .eq("id", childUpdate.id)
              .eq("factory_id", factoryId)
            if (childReviewError) { showToast(false, childReviewError.message); return }
          }
          const remainingChildIds = childDocIds.filter((id) => !childReviewUpdateIds.has(id))
          if (remainingChildIds.length > 0) {
            const { error: childError } = await supabase
              .from("iso_documents")
              .update({
                trang_thai: "co_hieu_luc",
                ky_phe_duyet_at: now,
                ngay_hieu_luc: now,
                phe_duyet_sign_as: transitionSignAs === "none" ? null : transitionSignAs,
              })
              .in("id", remainingChildIds)
              .eq("factory_id", factoryId)
            if (childError) { showToast(false, childError.message); return }
          }
        }

        // Trigger embedding (fire-and-forget) — không block workflow
        void fetch("/api/iso/forms/embed-doc", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ docId, factoryId }),
        }).catch(() => {})
        // Trigger embed cho hồ sơ con nếu có
        for (const cid of childDocIds) {
          void fetch("/api/iso/forms/embed-doc", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ docId: cid, factoryId }),
          }).catch(() => {})
        }
        // Trigger notify-obsolete cho các bản đã hết hiệu lực (soát xét) — trỏ đúng bản mới tương ứng từng mã
        const approvedBatchDocs = [doc, ...childDocs]
        for (const entry of invalidatedEntries) {
          const matchedNewDoc = approvedBatchDocs.find((item) => {
            const oldCode = normalizeDocumentCode(item.ma_tai_lieu_cu || item.ma_tai_lieu)
            const curCode = normalizeDocumentCode(item.ma_tai_lieu)
            return oldCode === entry.code || curCode === entry.code
          })
          void authFetch("/api/iso/distribute/notify-obsolete", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ obsoleteDocId: entry.id, newDocId: matchedNewDoc?.id || docId, factoryId }),
          }).catch(() => {})
        }

      } else if (action === "tra_ve" || action === "khong_xem_xet") {
        const { error } = await supabase
          .from("iso_documents")
          .update({ trang_thai: "tra_ve", ghi_chu: lyDo || null })
          .eq("id", docId).eq("factory_id", factoryId)
        if (error) { showToast(false, error.message); return }
        const childError = await updateChildDocs({ trang_thai: "tra_ve", ghi_chu: lyDo || null })
        if (childError) { showToast(false, childError.message); return }

      } else if (action === "tu_choi_phe_duyet") {
        // Cấp 1 → bi_tu_choi_phe_duyet (xem xét quyết định tiếp theo)
        // Cấp 2 → tra_ve trực tiếp (không có xem xét)
        const newStatus = doc.cap_tl === "Cấp 2" ? "tra_ve" : "bi_tu_choi_phe_duyet"
        const { error } = await supabase
          .from("iso_documents")
          .update({ trang_thai: newStatus, ghi_chu: lyDo || null })
          .eq("id", docId).eq("factory_id", factoryId)
        if (error) { showToast(false, error.message); return }
        const childError = await updateChildDocs({ trang_thai: newStatus, ghi_chu: lyDo || null })
        if (childError) { showToast(false, childError.message); return }

      } else if (action === "gui_lai_phe_duyet") {
        // Xem xét ký lại và gửi phê duyệt lại
        const { error } = await supabase
          .from("iso_documents")
          .update({ trang_thai: "cho_phe_duyet", ky_xem_xet_at: now })
          .eq("id", docId).eq("factory_id", factoryId)
        if (error) { showToast(false, error.message); return }
        const childError = await updateChildDocs({ trang_thai: "cho_phe_duyet", ky_xem_xet_at: now })
        if (childError) { showToast(false, childError.message); return }

      } else if (action === "tra_ve_nhap") {
        // Xem xét trả tài liệu về nháp
        const { error } = await supabase
          .from("iso_documents")
          .update({ trang_thai: "draft", ghi_chu: lyDo || null })
          .eq("id", docId).eq("factory_id", factoryId)
        if (error) { showToast(false, error.message); return }
        const childError = await updateChildDocs({ trang_thai: "draft", ghi_chu: lyDo || null })
        if (childError) { showToast(false, childError.message); return }
      }

      // Ghi audit log
      await supabase.from("doc_approval_log").insert({
        factory_id: factoryId,
        doc_id: docId,
        doc_type: "iso",
        user_id: user.id,
        action,
        ly_do: lyDo || null,
      })

      // PDF đã đóng dấu trước khi đổi trạng thái (xem generateSignedPdfs) thì không chạy lại.
      let pdfError: string | null = null
      if (!preGenerated) {
        const r = await generateSignedPdfs()
        pdfError = r.pdfError ?? r.pdfWarning
      } else if (preWarning) {
        pdfError = preWarning
      }
      if (token && action === "phe_duyet") {
        const officePdfTasks = buildOfficeFileQueue().filter((task) => {
          if (task.kind !== "main") return false
          const item = task.docId === docId ? doc : childDocs.find((child) => child.id === task.docId)
          return !item || isActionAssignee(item, action)
        })
        for (const task of officePdfTasks) {
          try {
            const pdfRes = await fetch("/api/sign/generate-pdf", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                token,
                docId: task.docId,
                docType: "iso",
                fileKind: task.kind,
                action,
              }),
            })
            const pdfJson = await pdfRes.json()
            if (pdfJson.skipped) {
              // File chua duoc convert sang PDF - bo qua an toan, workflow van tiep tuc
            } else if (!pdfJson.ok || !pdfJson.signedPdfUrl) {
              pdfError = `${task.label}: ${pdfJson.error || "Kh\u00f4ng t\u1ea1o \u0111\u01b0\u1ee3c PDF ph\u00ea duy\u1ec7t"}`
              break
            } else {
              if (task.docId === docId) {
                setDoc((prev) => prev ? { ...prev, file_signed_pdf_url: pdfJson.signedPdfUrl as string } : prev)
              } else {
                setChildDocs((rows) => rows.map((child) =>
                  child.id === task.docId ? { ...child, file_signed_pdf_url: pdfJson.signedPdfUrl as string } : child
                ))
              }
            }
          } catch (pdfErr) {
            pdfError = pdfErr instanceof Error ? pdfErr.message : String(pdfErr)
            break
          }
        }
      }

      // Auto-convert Office → PDF sau phê duyệt nếu được bật
      if (action === "phe_duyet") {
        const docsToAutoConvert: Array<{ id: string; file_goc_url: string | null; auto_convert_pdf?: boolean | null }> = []
        if (doc.auto_convert_pdf && isOfficeUrl(doc.file_goc_url)) {
          docsToAutoConvert.push({ id: docId, file_goc_url: doc.file_goc_url, auto_convert_pdf: true })
        }
        for (const child of childDocs) {
          if (child.auto_convert_pdf && isOfficeUrl(child.file_goc_url)) {
            docsToAutoConvert.push({ id: child.id, file_goc_url: child.file_goc_url, auto_convert_pdf: true })
          }
        }
        if (docsToAutoConvert.length > 0) {
          showToast(true, "Đang chuyển file Office sang PDF...")
          let convertOk = 0
          let convertFail = 0
          for (const target of docsToAutoConvert) {
            try {
              const res = await fetch("/api/sign/convert-office", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ docId: target.id, factoryId, fileKind: "main" }),
              })
              const json = await res.json()
              if (json.ok && json.pdfUrl) {
                convertOk++
                if (target.id === docId) {
                  setDoc((prev) => prev ? { ...prev, file_signed_pdf_url: json.pdfUrl as string } : prev)
                } else {
                  setChildDocs((rows) => rows.map((child) =>
                    child.id === target.id ? { ...child, file_signed_pdf_url: json.pdfUrl as string } : child
                  ))
                }
              } else {
                convertFail++
              }
            } catch {
              convertFail++
            }
          }
          if (convertFail === 0) {
            showToast(true, `Đã chuyển ${convertOk} file sang PDF thành công!`)
          } else if (convertOk > 0) {
            showToast(false, `Chuyển PDF: ${convertOk} thành công, ${convertFail} thất bại`)
          } else {
            showToast(false, "Không thể chuyển sang PDF — vui lòng chuyển thủ công")
          }
        }
      }

      let invalidationError: string | null = null
      // Cập nhật artifact tài liệu cũ bị hủy hiệu lực
      if (invalidatedIds.length > 0) {
        try {
          // Route restamp-pdf nay yêu cầu Bearer token (vá bảo mật 2026-09-08) — thiếu
          // header này là hỏng ngay bước đóng dấu "Hết hiệu lực" bản cũ.
          const restampToken = (await getFreshAuthSession())?.access_token
          if (!restampToken) {
            throw new Error("Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại")
          }
          const invalidationRes = await fetch("/api/sign/restamp-pdf", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${restampToken}`,
            },
            body: JSON.stringify({ docIds: invalidatedIds }),
          })
          const invalidationJson = await invalidationRes.json()
          if (!invalidationJson.ok) {
            const failed = Array.isArray(invalidationJson.results)
              ? invalidationJson.results.filter((item: { ok?: boolean }) => item.ok === false).length
              : 0
            invalidationError = failed > 0
              ? `${failed} file cũ chưa được cập nhật "Hết hiệu lực"`
              : (invalidationJson.error as string) || "Không cập nhật được file cũ hết hiệu lực"
          }
        } catch (error) {
          invalidationError = error instanceof Error ? error.message : String(error)
        }
      }

      // Gửi thông báo
      const recipients = getNotifyRecipients(action, doc)
      if (recipients.length > 0) {
        void fetch("/api/iso/notify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            docId,
            factoryId,
            action,
            recipientUserIds: recipients,
            actorUserId: user.id,
            lyDo: lyDo || undefined,
          }),
        })
      }

      if (pdfError || invalidationError) {
        showToast(false, "Đã ký duyệt nhưng còn lỗi hậu xử lý: " + [pdfError, invalidationError].filter(Boolean).join(" | "))
      } else {
        showToast(true, "Đã cập nhật trạng thái")
      }
      void loadEffectiveDocs(factoryId)
      void loadDoc(docId, factoryId)
    } catch (err) {
      showToast(false, err instanceof Error ? err.message : "Lỗi xử lý")
    }
  }

  // Mở màn ký tập trung khi bộ hồ sơ có PDF; bộ chỉ có DOCX/XLSX thì ký qua hộp PIN
  // (handlePinConfirm tự chuyển trạng thái, không cần đặt vị trí).
  const openSignStep = (action: "gui_xem_xet" | "gui_phe_duyet" | "phe_duyet" | "gui_lai_phe_duyet", label: string) => {
    if (buildSignFileQueue().length > 0) {
      setBatchSignModal({ open: true, action })
      return
    }
    setPinModal({ action, label })
    setPin("")
    setPinError("")
  }

  const handleBatchTransitionSuccess = async (
    completedPlacements: SignedFilePlacement[],
    token: string,
    batchSignAs: SignAsType,
  ) => {
    if (!batchSignModal) return
    const currentAction = batchSignModal.action
    await doTransition(currentAction, token, null, undefined, completedPlacements, batchSignAs)
    setBatchSignModal(null)
  }

  // Xác nhận PIN → mở placement modal hoặc transition trực tiếp
  const isPdfUrl = (url: string | null | undefined) =>
    !!url && url.split("?")[0].toLowerCase().endsWith(".pdf")

  const isOfficeUrl = (url: string | null | undefined) => {
    const clean = url?.split("?")[0].toLowerCase()
    return !!clean && (clean.endsWith(".docx") || clean.endsWith(".xlsx"))
  }

  const handleConvertToPdf = async (targetDocId: string, isChild: boolean) => {
    if (!factoryId || !targetDocId || targetDocId === "new-doc") return
    setConvertingToPdf(true)
    setSaveError(null)
    try {
      const res = await fetch("/api/sign/convert-office", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docId: targetDocId, factoryId }),
      })
      const json = await res.json()
      if (json.skipped) return // da la PDF
      if (!res.ok || !json.ok) throw new Error(json.error || "Chuyen doi that bai")
      if (isChild) {
        setChildDocs((rows) => rows.map((child) =>
          child.id === targetDocId ? { ...child, file_goc_url: json.pdfUrl as string } : child
        ))
      } else {
        setUploadedFileUrl(json.pdfUrl as string)
        setUploadedFileName((json.pdfUrl as string).split("/").pop()?.split("?")[0] || "converted.pdf")
        setDoc((prev) => prev ? { ...prev, file_goc_url: json.pdfUrl as string } : prev)
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Loi chuyen doi sang PDF")
    } finally {
      setConvertingToPdf(false)
    }
  }

  const isActionAssignee = (item: IsoDocument, action: PinModalAction) => {
    if (!userId) return false
    if (action === "gui_xem_xet") return item.soan_thao_user_id === userId
    if (action === "gui_lai_phe_duyet") return item.xem_xet_user_id === userId
    if (action === "gui_phe_duyet") {
      const step = resolveWorkflowStepForAction(item, action)
      return step === "soan_thao" ? item.soan_thao_user_id === userId : item.xem_xet_user_id === userId
    }
    if (action === "phe_duyet") return item.phe_duyet_user_id === userId
    return true
  }

  const buildSignFileQueue = (): SignFileTask[] => {
    if (!doc) return []
    const queue: SignFileTask[] = []
    if (isPdfUrl(doc.file_goc_url)) {
      queue.push({ docId: doc.id, kind: "main", label: "File PDF chính", url: doc.file_signed_pdf_url || doc.file_goc_url! })
    }
    // File phụ soát xét PDF — xử lý qua placement modal như hồ sơ con
    // Dùng _signed_ URL cho preview modal (signer thấy chữ ký bước trước); generate-pdf luôn đọc từ URL gốc
    if (doc.chon_quy_trinh === "Soát xét") {
      if (isPdfUrl(doc.file_phieu_yeu_cau_thay_doi_url)) {
        queue.push({
          docId: doc.id, kind: "change_request", label: "Phiếu yêu cầu thay đổi",
          url: doc.file_phieu_yeu_cau_thay_doi_signed_url || doc.file_phieu_yeu_cau_thay_doi_url!,
        })
      }
      const reviewUrl = doc.file_de_nghi_soat_xet_url || doc.file_soat_xet_url
      if (isPdfUrl(reviewUrl)) {
        queue.push({
          docId: doc.id, kind: "review_request", label: "Đề nghị soát xét",
          url: doc.file_de_nghi_soat_xet_signed_url || reviewUrl!,
        })
      }
    }
    for (const child of childDocs) {
      if (isPdfUrl(child.file_goc_url)) {
        queue.push({
          docId: child.id,
          kind: "main",
          label: `Hồ sơ ${child.ma_tai_lieu || child.ten_tai_lieu || ""}`.trim(),
          url: child.file_signed_pdf_url || child.file_goc_url!,
        })
      }
    }
    return queue
  }

  // Sau khi cài đặt vị trí xong cho bộ tài liệu ISO (kể cả bộ nhiều biểu mẫu con):
  // đợi load xong đầy đủ doc + toàn bộ childDocs + templateChecked; nếu người tạo/đang thao tác
  // chính là người soạn thảo (`userId === doc.soan_thao_user_id`), tự động mở thẳng màn ký bước 1.
  useEffect(() => {
    if (!pendingAutoSignAfterSetup || loading || !doc || !user || !templateChecked) return
    setPendingAutoSignAfterSetup(false)
    const status = doc.trang_thai || "draft"
    const stepsReady = form.cap_tl === "Cấp 2" ? !!form.phe_duyet_user_id : (!!form.xem_xet_user_id && !!form.phe_duyet_user_id)
    const isSameDrafter = !!user.id && user.id === doc.soan_thao_user_id
    if ((status === "draft" || status === "tra_ve") && isSameDrafter && stepsReady && templateConfirmed) {
      if (buildSignFileQueue().length > 0) {
        setBatchSignModal({ open: true, action: "gui_xem_xet" })
      } else {
        const label = form.cap_tl === "Cấp 2"
          ? (status === "tra_ve" ? "Xác nhận ký & gửi phê duyệt lại" : "Xác nhận ký & gửi phê duyệt")
          : (status === "tra_ve" ? "Xác nhận ký & gửi xem xét lại" : "Xác nhận ký & gửi xem xét")
        setPinModal({ action: "gui_xem_xet", label })
        setPin("")
        setPinError("")
      }
      return
    }
    showToast(
      true,
      isSameDrafter
        ? "Đã lưu cài đặt vị trí ký thành công. Vui lòng bấm Ký để tiến hành gửi duyệt."
        : "Đã lưu cài đặt vị trí ký thành công và gửi thông báo cho người soạn thảo.",
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAutoSignAfterSetup, loading, doc, user, templateChecked, templateConfirmed, childDocsKey])

  const buildOfficeFileQueue = (): SignFileTask[] => {
    if (!doc) return []
    const queue: SignFileTask[] = []
    if (isOfficeUrl(doc.file_goc_url)) {
      queue.push({ docId: doc.id, kind: "main", label: "File Office chính", url: doc.file_goc_url! })
    }
    if (doc.chon_quy_trinh === "Soát xét") {
      if (isOfficeUrl(doc.file_phieu_yeu_cau_thay_doi_url)) {
        queue.push({ docId: doc.id, kind: "change_request", label: "Phiếu yêu cầu thay đổi", url: doc.file_phieu_yeu_cau_thay_doi_url! })
      }
      const reviewUrl = doc.file_de_nghi_soat_xet_url || doc.file_soat_xet_url
      if (isOfficeUrl(reviewUrl)) {
        queue.push({ docId: doc.id, kind: "review_request", label: "Đề nghị soát xét", url: reviewUrl! })
      }
    }
    for (const child of childDocs) {
      if (isOfficeUrl(child.file_goc_url)) {
        queue.push({
          docId: child.id,
          kind: "main",
          label: `Hồ sơ ${child.ma_tai_lieu || child.ten_tai_lieu || ""}`.trim(),
          url: child.file_goc_url!,
        })
      }
    }
    return queue
  }

  const generateOfficeFiles = async (token: string | null, action: PinModalAction): Promise<string | null> => {
    const noSignActions: PinModalAction[] = ["tra_ve", "khong_xem_xet", "tu_choi_phe_duyet", "tra_ve_nhap"]
    if (!token || noSignActions.includes(action)) return null
    const queue = buildOfficeFileQueue().filter((task) => {
      const item = task.docId === docId ? doc : childDocs.find((child) => child.id === task.docId)
      return !item || isActionAssignee(item, action)
    })
    if (queue.length === 0) return null
    for (const task of queue) {
      const officeRes = await fetch("/api/sign/generate-office", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, docId: task.docId, docType: "iso", fileKind: task.kind, action }),
      })
      const officeJson = await officeRes.json()
      if (!officeJson.ok) {
        return `${task.label}: ${officeJson.error || "Không tạo được file Office đã ký"}`
      }
      if (officeJson.signedOfficeUrl) {
        if (task.docId === docId) {
          setDoc((prev) => prev
            ? {
                ...prev,
                ...(task.kind === "main" && (prev.phan_loai_tl === "con" || prev.loai_tai_lieu === "F")
                  ? { file_goc_url: officeJson.signedOfficeUrl as string, file_signed_office_url: null, file_signed_office_type: null }
                  : {}),
                ...(task.kind === "main" && !(prev.phan_loai_tl === "con" || prev.loai_tai_lieu === "F")
                  ? { file_signed_office_url: officeJson.signedOfficeUrl as string, file_signed_office_type: officeJson.outputType as string }
                  : {}),
                ...(task.kind === "change_request" ? { file_phieu_yeu_cau_thay_doi_signed_url: officeJson.signedOfficeUrl as string } : {}),
                ...(task.kind === "review_request" ? { file_de_nghi_soat_xet_signed_url: officeJson.signedOfficeUrl as string } : {}),
              }
            : prev)
        } else if (task.kind === "main") {
          setChildDocs((rows) => rows.map((child) =>
            child.id === task.docId
              ? {
                  ...child,
                  file_goc_url: officeJson.signedOfficeUrl as string,
                  file_signed_office_url: null,
                  file_signed_office_type: null,
                }
              : child
          ))
        }
      }
    }
    return null
  }

  const handleReturnConfirm = async (reasonArg?: string) => {
    if (!returnModal) return
    const lyDo = (reasonArg ?? lyDoTraVe).trim()
    if (!lyDo) { setReturnError("Vui lòng nhập lý do."); return }
    setReturnBusy(true)
    try {
      await doTransition(returnModal.action, null, null, lyDo)
      setReturnModal(null)
      setLyDoTraVe("")
      // Từ chối ngay trong màn ký ⇒ đóng màn ký.
      setBatchSignModal(null)
    } finally {
      setReturnBusy(false)
    }
  }

  const handlePinConfirm = async () => {
    if (!pinModal || !factoryId || !user) return
    if (!pin.trim()) { setPinError("Vui lòng nhập PIN"); return }
      setPinLoading(true)
      setPinError("")
      try {
        const { data: sessionData } = await supabase.auth.getSession()
        const accessToken = sessionData.session?.access_token
        if (!accessToken) {
          setPinError("Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại")
          return
        }
        const verifyRes = await fetch("/api/sign/verify", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ userId: user.id, pin, docId, docType: "iso" }),
        })
      const verifyJson = await verifyRes.json()
      if (!verifyRes.ok) { setPinError(verifyJson.error || "PIN không đúng"); return }

      const action = pinModal.action

      // Đóng PIN modal
      setPinModal(null)
      setPin("")
      setLyDoTraVe("")
      // Reset lựa chọn ký thay cho lượt ký mới — không kế thừa từ lượt trước
      setSignAs("none")


      // Hộp PIN chỉ mở khi bộ tài liệu KHÔNG có PDF (có PDF ⇒ IsoBatchSignModal, xem openSignStep):
      // DOCX/XLSX ký bằng thay tag, chuyển trạng thái trực tiếp.
      await doTransition(action, verifyJson.token, null)
    } finally {
      setPinLoading(false)
    }
  }

  const profileName = (uid: string) => {
    const p = profilesAll.find((p) => p.id === uid)
    return p ? (p.full_name || p.username) : ""
  }

  const activeDocTypes = docTypes.length > 0 ? docTypes : isoDocumentTypeFallback()
  const parentTypeOptions = activeDocTypes.filter((type) => type.can_parent && !type.force_child).map((type) => type.code)
  const childTypeOptions = activeDocTypes.filter((type) => type.can_child || type.force_child).map((type) => type.code)
  const docTypeLabelMap = activeDocTypes.reduce<Record<string, string>>((acc, type) => {
    acc[type.code] = type.name
    return acc
  }, { ...LOAI_TAI_LIEU_LABEL })
  const childTypeLabelMap: Record<string, string> = {
    ...docTypeLabelMap,
    PL: "Phụ lục",
    F: "Biểu mẫu",
    HD: "Hướng dẫn",
  }
  const docTypeDepartmentMap = activeDocTypes.reduce<Record<string, string[]>>((acc, type) => {
    acc[type.code] = type.allowed_departments?.length ? type.allowed_departments : [...PHONG_BAN_OPTIONS]
    return acc
  }, { ...LOAI_PHONG_BAN_MAP })
  const isChildDocument = (item: Pick<IsoDocument, "phan_loai_tl" | "loai_tai_lieu">) =>
    item.phan_loai_tl === "con" || item.loai_tai_lieu === "F"
  const effectiveParentDocs = effectiveDocs.filter((item) => !isChildDocument(item))
  const parentDocOptions = effectiveParentDocs.filter((item) => {
    const docStandards = effectiveDocStandards[item.id] || []
    const standardOk = form.standard_ids.length === 0 || form.standard_ids.every((standardId) => docStandards.includes(standardId))
    const departmentOk = !form.phong_ban || item.phong_ban === form.phong_ban
    return standardOk && departmentOk
  })

  const addChildDraftRow = () => {
    const nextIndex = childDraftRows.length
    const start = parseInt(childUploadStartNo)
    const soHieu = Number.isFinite(start) ? String(start + nextIndex) : String(nextIndex + 1)
    const defaultRevision = form.chon_quy_trinh === "Soát xét" && form.phan_loai_tl !== "con"
      ? "00"
      : normalizeRevisionText(form.lan_ban_hanh)
    setChildDraftRows((rows) => [
      ...rows,
      {
        id: makeChildDraftId(),
        loai_tai_lieu: childTypeOptions.includes(childUploadType) ? childUploadType : (childTypeOptions[0] || "F"),
        ten_tai_lieu: "",
        so_hieu: soHieu,
        lan_ban_hanh: defaultRevision,
        ghi_chu: "",
        file_url: null,
        file_name: null,
      },
    ])
  }

  const inferChildNumberFromFileName = (fileName: string, loaiTaiLieu: string) => {
    const base = stripFileExtension(fileName).toUpperCase()
    const escapedType = loaiTaiLieu.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").toUpperCase()
    const byType = base.match(new RegExp(`(?:^|[-_\\s])${escapedType}0*(\\d{1,4})(?:\\D|$)`))
    if (byType?.[1]) return String(parseInt(byType[1], 10))
    const anyChildCode = base.match(/(?:^|[-_\s])(?:F|PL|HD)0*(\d{1,4})(?:\D|$)/)
    if (anyChildCode?.[1]) return String(parseInt(anyChildCode[1], 10))
    return null
  }

  const updateChildDraftRow = (rowId: string, patch: Partial<ChildDraftRow>) => {
    setChildDraftRows((rows) => rows.map((row) => row.id === rowId ? { ...row, ...patch } : row))
  }

  const addChildReviewRow = () => {
    setChildReviewRows((rows) => [
      ...rows,
      {
        id: makeChildDraftId(),
        old_doc_id: "",
        ma_tai_lieu_cu: "",
        ten_tai_lieu_cu: "",
        loai_tai_lieu: "F",
        lan_sua_doi: "01",
        doi_ma: false,
        ma_tai_lieu_moi: "",
        ten_tai_lieu_moi: "",
        file_url: null,
        file_name: null,
      },
    ])
  }

  const updateChildReviewRow = (rowId: string, patch: Partial<ChildReviewRow>) => {
    setChildReviewRows((rows) => rows.map((row) => row.id === rowId ? { ...row, ...patch } : row))
  }

  const resolvedMainDocumentCode = () => {
    if (form.chon_quy_trinh === "Soát xét" && (form.phan_loai_tl !== "con" || !isNew)) {
      return formatDocumentCode(form.doi_ma_tai_lieu ? (form.ma_tai_lieu_moi || form.ma_tai_lieu) : (form.ma_tai_lieu_cu || form.ma_tai_lieu))
    }
    return formatDocumentCode(form.ma_tai_lieu)
  }

  const resolvedChildParentCode = () => {
    if (form.phan_loai_tl === "con") return formatDocumentCode(form.ma_tai_lieu_cha)
    return resolvedMainDocumentCode()
  }

  const applyReviewRowDocument = (rowId: string, docId: string) => {
    const selected = effectiveDocs.find((item) => item.id === docId)
    updateChildReviewRow(rowId, {
      old_doc_id: docId,
      ma_tai_lieu_cu: selected?.ma_tai_lieu || "",
      ten_tai_lieu_cu: selected?.ten_tai_lieu || "",
      loai_tai_lieu: selected?.loai_tai_lieu || "F",
      lan_sua_doi: incrementRevisionText(selected?.lan_ban_hanh),
      ten_tai_lieu_moi: selected?.ten_tai_lieu || "",
    })
  }

  const handleReviewRowFileUpload = async (file: File, rowId: string) => {
    if (!factoryId) return
    const allowed = ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]
    if (!allowed.some((t) => file.type.includes(t.split("/")[1])) && !file.name.match(/\.(pdf|docx|xlsx)$/i)) {
      setSaveError(`File ${file.name} không hợp lệ. Chỉ hỗ trợ PDF, DOCX, XLSX`)
      return
    }
    setFileUploading(true)
    setSaveError(null)
    try {
      const safeName = sanitizeStorageFileName(file.name)
      const filePath = `${factoryId}/iso/child-records/${Date.now()}_${safeName}`
      const { error } = await supabase.storage.from("iso-documents").upload(filePath, file, { upsert: true })
      if (error) { setSaveError(error.message); return }
      const { data: urlData } = supabase.storage.from("iso-documents").getPublicUrl(filePath)
      const inferred = parseDocNameFromFileName(file.name)
      setChildReviewRows((rows) => rows.map((row) => {
        if (row.id !== rowId) return row
        // Soát xét: override tên hồ sơ mới từ tên file nếu parse được (đồng bộ TH3 trong rule 17)
        const tenMoi = inferred.ten_tai_lieu || row.ten_tai_lieu_moi
        return { ...row, file_url: urlData.publicUrl, file_name: file.name, ten_tai_lieu_moi: tenMoi }
      }))
      if (hasVietnameseOrNonAsciiName(file.name)) showToast(false, `Đã chuẩn hoá tên file: ${safeName}`)
    } finally {
      setFileUploading(false)
    }
  }

  const childRecordCode = (row: ChildDraftRow) => {
    return buildMaTaiLieuCon(resolvedChildParentCode(), row.loai_tai_lieu, row.so_hieu)
  }

  const isDuplicateChildDraftCode = (row: ChildDraftRow) => {
    const code = childRecordCode(row).trim().toUpperCase()
    if (!code) return false
    return childDraftRows.filter((item) => childRecordCode(item).trim().toUpperCase() === code).length > 1
  }

  const getFileNameFromUrl = (url: string | null | undefined) => {
    if (!url) return "File hồ sơ"
    const clean = url.split("?")[0]
    const name = clean.split("/").pop() || "File hồ sơ"
    try { return decodeURIComponent(name) } catch { return name }
  }

  const childFileUrl = (child: IsoDocument) =>
    child.file_signed_pdf_url || child.file_signed_office_url || child.file_goc_url

  const mainFileUrl = doc?.file_signed_pdf_url || doc?.file_signed_office_url || uploadedFileUrl
  // Doc-UI GĐ3: nguồn file của từng variant — cùng thứ tự ưu tiên `resolveSourceUrl` của route /file-url
  const variantSourceUrl = (v: "main" | "change_request" | "review_request"): string | null => {
    if (!doc) return null
    if (v === "change_request") return doc.file_phieu_yeu_cau_thay_doi_signed_url || doc.file_phieu_yeu_cau_thay_doi_url || null
    if (v === "review_request") return doc.file_de_nghi_soat_xet_signed_url || doc.file_de_nghi_soat_xet_url || null
    return doc.file_signed_pdf_url || doc.file_signed_office_url || doc.file_goc_url || null
  }
  // Hồ sơ con của bộ (cả bản nháp) — mở được trong khung xem thay vì chỉ tab mới
  const viewableChildren = childDocs.filter((child) => !!childFileUrl(child) && canOpenIsoFile(child.trang_thai, user, child, userId))
  const viewChild = viewVariant.startsWith("child:")
    ? viewableChildren.find((child) => `child:${child.id}` === viewVariant) ?? null
    : null
  const baseVariant = (viewVariant === "change_request" || viewVariant === "review_request") ? viewVariant : "main"
  const activeVariant: string = viewChild ? viewVariant : (variantSourceUrl(baseVariant) ? baseVariant : "main")
  const viewerSourceUrl = viewChild ? childFileUrl(viewChild) : variantSourceUrl(activeVariant as "main" | "change_request" | "review_request")
  const viewerExt = viewerSourceUrl ? extFromStorageUrl(viewerSourceUrl) : ""
  const viewerEndpoint = viewChild
    ? `/api/iso/documents/${viewChild.id}/file-url?variant=main`
    : `/api/iso/documents/${docId}/file-url?variant=${activeVariant}`
  const viewerVariants = [
    { key: "main", label: viewableChildren.length > 0 ? (doc?.ma_tai_lieu || "Tài liệu chính") : "Tài liệu chính" },
    ...(variantSourceUrl("change_request") ? [{ key: "change_request", label: "Phiếu yêu cầu thay đổi" }] : []),
    ...(variantSourceUrl("review_request") ? [{ key: "review_request", label: "Đề nghị soát xét" }] : []),
    ...viewableChildren.map((child) => ({ key: `child:${child.id}`, label: child.ma_tai_lieu || child.ten_tai_lieu || "Hồ sơ" })),
  ]
  const viewerLabel = viewChild
    ? `${viewChild.ma_tai_lieu || "Hồ sơ"}${viewChild.file_signed_pdf_url || viewChild.file_signed_office_url ? " · đã ký" : ""}`
    : activeVariant === "change_request"
      ? "Phiếu yêu cầu thay đổi"
      : activeVariant === "review_request"
        ? "Đề nghị soát xét"
        : (doc?.file_signed_pdf_url || doc?.file_signed_office_url ? "Bản đã ký" : "File gốc")
  const mainFileName = doc?.file_signed_office_url
    ? `DOCX/XLSX \u0111\u00e3 c\u1eadp nh\u1eadt tag`
    : (uploadedFileName || "File t\u00e0i li\u1ec7u")

  // V\u00e1 b\u1ea3o m\u1eadt 2026-09-20: \u0111i\u1ec1u h\u01b0\u1edbng sang m\u00e0n "C\u00e0i \u0111\u1eb7t v\u1ecb tr\u00ed k\u00fd" (mau-vi-tri) kh\u00f4ng c\u00f2n truy\u1ec1n
  // th\u1eb3ng URL public \u2014 route \u0111\u00f3 mint URL t\u1eeb trang chi ti\u1ebft mau-vi-tri s\u1ebd t\u1ef1 fetch b\u1eb1ng pdfjs, n\u00ean
  // URL ph\u1ea3i l\u00e0 Signed URL. Route mint URL \u0111\u1ecdc t\u1eeb c\u1ed9t `file_goc_url` trong DB \u2014 n\u1ebfu ng\u01b0\u1eddi d\u00f9ng
  // v\u1eeba "Thay file"/upload m\u1edbi nh\u01b0ng CH\u01afA b\u1ea5m L\u01b0u (uploadedFileUrl kh\u00e1c doc.file_goc_url \u0111\u00e3 l\u01b0u),
  // ph\u1ea3i l\u01b0u TR\u01af\u1edaC (ch\u1ec9 \u0111\u00fang 1 c\u1ed9t, kh\u00f4ng \u0111\u1ee5ng c\u00e1c tr\u01b0\u1eddng form kh\u00e1c \u0111ang s\u1eeda d\u1edf) \u0111\u1ec3 route \u0111\u1ecdc
  // \u0111\u00fang file m\u1edbi nh\u1ea5t \u2014 n\u1ebfu kh\u00f4ng s\u1ebd mint nh\u1ea7m URL c\u1ee7a file C\u0168 ho\u1eb7c b\u00e1o l\u1ed7i "ch\u01b0a c\u00f3 file".
  const goToTemplateSetup = async () => {
    if (!docId || !factoryId) return
    if (uploadedFileUrl && uploadedFileUrl !== doc?.file_goc_url) {
      const { error } = await supabase
        .from("iso_documents")
        .update({ file_goc_url: uploadedFileUrl, file_signed_pdf_url: null, file_signed_office_url: null })
        .eq("id", docId)
        .eq("factory_id", factoryId)
      if (error) {
        setSaveError("Kh\u00f4ng l\u01b0u \u0111\u01b0\u1ee3c file tr\u01b0\u1edbc khi c\u00e0i \u0111\u1eb7t v\u1ecb tr\u00ed k\u00fd: " + error.message)
        return
      }
      setDoc((prev) => prev ? { ...prev, file_goc_url: uploadedFileUrl, file_signed_pdf_url: null, file_signed_office_url: null } : prev)
    }
    // Nếu tài liệu đang mở không phải PDF (vd TH3 cha là DOCX/XLSX còn con là PDF),
    // mở màn cài đặt vị trí bằng hồ sơ con PDF đầu tiên trong bộ.
    let setupTarget: Pick<IsoDocument, "id" | "ma_tai_lieu" | "ten_tai_lieu" | "loai_tai_lieu" | "phan_loai_tl"> = doc || {
      id: docId,
      ma_tai_lieu: form.ma_tai_lieu,
      ten_tai_lieu: form.ten_tai_lieu,
      loai_tai_lieu: form.loai_tai_lieu,
      phan_loai_tl: form.phan_loai_tl,
    }
    const currentMainUrl = uploadedFileUrl || doc?.file_signed_pdf_url || doc?.file_goc_url
    if (!isPdfUrl(currentMainUrl)) {
      const firstPdfChild = childDocs.find((c) => isPdfUrl(c.file_goc_url || c.file_signed_pdf_url))
      if (firstPdfChild) {
        setupTarget = firstPdfChild
      }
    }
    const result = await fetchSecureUrl(`/api/iso/documents/${setupTarget.id}/file-url?variant=main`)
    if (!result.ok) {
      setSaveError(result.error)
      return
    }
    // Mẫu vị trí lưu theo MÃ tài liệu (iso:loai:<MA>), không theo loại chung (QT/F).
    const typeLoai = setupTarget.loai_tai_lieu || form.loai_tai_lieu || ""
    const loai = setupTarget.ma_tai_lieu || typeLoai
    const label = setupTarget.ma_tai_lieu ? `${setupTarget.ma_tai_lieu} · ${setupTarget.ten_tai_lieu || ""}` : (setupTarget.ten_tai_lieu || loai)
    const isTargetExempt = setupTarget.phan_loai_tl === "con" || ["F", "HD", "PL"].includes(typeLoai.toUpperCase())
    const skipFallback = isTargetExempt && loai.includes("-")
    const fallbackParam = !skipFallback && typeLoai && typeLoai !== loai ? `&fallbackLoai=${encodeURIComponent(typeLoai)}` : ""
    const url = `/dashboard/ky/mau-vi-tri?modun=iso&docId=${setupTarget.id}&loaiTaiLieu=${encodeURIComponent(loai)}${fallbackParam}&pdfUrl=${encodeURIComponent(result.url)}&docLabel=${encodeURIComponent(label)}&returnTo=${encodeURIComponent(`/dashboard/iso/documents/${docId}`)}`
    router.push(url)
  }

  const renderSavedChildDocs = () => {
    if (childDocs.length === 0) return null
    return (
      <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
        <div>
          <p className="text-xs font-extrabold text-slate-700">Hồ sơ đã lưu</p>
          <p className="text-[11px] text-slate-500">Có thể xem hoặc tải từng file, sau đó thêm hồ sơ mới và bấm Lưu tiếp.</p>
        </div>
        <div className="max-h-56 space-y-2 overflow-auto">
          {childDocs.map((child) => {
            const url = childFileUrl(child)
            const canOpenChild = canOpenIsoFile(child.trang_thai, user, child, userId)
            return (
              <div key={child.id} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 space-y-1">
                <div className="flex items-center gap-2">
                  <FileText size={14} className="shrink-0 text-sky-600" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-[11px] font-bold text-slate-800">{child.ma_tai_lieu}</p>
                    <p className="truncate text-[11px] text-slate-600">{child.ten_tai_lieu || getFileNameFromUrl(url)}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-700">
                    {childTypeLabelMap[child.loai_tai_lieu || ""] || child.loai_tai_lieu || "Hồ sơ"}
                  </span>
                  {url && !canOpenChild && <ExpiredFileNotice />}
                  {url && canOpenChild && (
                    <>
                      <button
                        type="button"
                        onClick={() => void openSecureFile(`/api/iso/documents/${child.id}/file-url?variant=main`)}
                        className="shrink-0 rounded-lg p-1 text-sky-700 hover:bg-sky-100"
                        title="Xem hồ sơ"
                      >
                        <Eye size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void openSecureFile(`/api/iso/documents/${child.id}/file-url?variant=main&download=1`)}
                        className="shrink-0 rounded-lg p-1 text-slate-700 hover:bg-slate-200"
                        title="Tải hồ sơ"
                      >
                        <Download size={14} />
                      </button>
                    </>
                  )}
                  {isEditable && (
                    <button
                      type="button"
                      onClick={() => openChildFilePicker(child.id)}
                      disabled={fileUploading}
                      className="shrink-0 rounded-lg border border-dashed border-sky-300 px-2 py-1 text-[10px] font-bold text-sky-700 hover:border-sky-500 hover:bg-sky-50 disabled:opacity-50"
                      title="Thay thế file hồ sơ"
                    >
                      Thay file
                    </button>
                  )}
                </div>
                {isOfficeUrl(child.file_goc_url) && (
                  <label className={`flex items-center gap-1.5 pl-5 ${canToggleAutoConvert ? "cursor-pointer" : "cursor-default opacity-70"}`}>
                    <input
                      type="checkbox"
                      checked={!!child.auto_convert_pdf}
                      disabled={!canToggleAutoConvert}
                      className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-500 disabled:cursor-default"
                      onChange={async (e) => {
                        if (!canToggleAutoConvert) return
                        const val = e.target.checked
                        setChildDocs((rows) => rows.map((c) => c.id === child.id ? { ...c, auto_convert_pdf: val } : c))
                        await supabase.from("iso_documents").update({ auto_convert_pdf: val }).eq("id", child.id).eq("factory_id", factoryId)
                      }}
                    />
                    <span className="text-[10px] text-slate-600">Tự động chuyển sang PDF sau phê duyệt</span>
                    {!canToggleAutoConvert && child.auto_convert_pdf && (
                      <span className="text-[10px] font-bold text-emerald-700">Đã bật</span>
                    )}
                  </label>
                )}
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  const applyParentDocumentForChild = (parentId: string) => {
    setSelectedParentDocId(parentId)
    const parent = effectiveParentDocs.find((item) => item.id === parentId)
    if (!parent) return
    const parentParsed = parseParentCode(parent.ma_tai_lieu || "")
    setForm((f) => rebuildDraftCode({
      ...f,
      standard_ids: effectiveDocStandards[parent.id] || f.standard_ids,
      phong_ban: parent.phong_ban || f.phong_ban,
      loai_tai_lieu_cha: parentParsed?.loai || f.loai_tai_lieu_cha,
      so_hieu_cha: parentParsed?.so || f.so_hieu_cha,
      ma_tai_lieu_cha: parent.ma_tai_lieu || f.ma_tai_lieu_cha,
      cap_tl: parent.cap_tl || f.cap_tl,
      lan_ban_hanh: normalizeRevisionText(parent.lan_ban_hanh, f.lan_ban_hanh),
    }))
  }

  const rebuildDraftCode = (next: IsoDocumentForm) => {
    if (next.chon_quy_trinh === "Soát xét") return next
    if (next.phan_loai_tl === "con") {
      const maCha = buildMaTaiLieu(next.phong_ban, next.loai_tai_lieu_cha, next.so_hieu_cha)
      next.ma_tai_lieu_cha = maCha
      next.ma_tai_lieu = next.so_hieu
        ? buildMaTaiLieuCon(maCha, next.loai_tai_lieu, next.so_hieu)
        : (maCha && next.loai_tai_lieu ? `${maCha}-${next.loai_tai_lieu}` : "")
    } else {
      next.ma_tai_lieu_cha = ""
      next.ma_tai_lieu = buildMaTaiLieu(next.phong_ban, next.loai_tai_lieu, next.so_hieu)
    }
    return next
  }

  const patchDraftForm = (patch: Partial<IsoDocumentForm>) => {
    setForm((f) => rebuildDraftCode({ ...f, ...patch }))
  }

  const reviewBaseDocs = effectiveDocs.filter((item) =>
    form.phan_loai_tl === "con" ? isChildDocument(item) : !isChildDocument(item)
  )
  const reviewDocsByStandard = reviewBaseDocs.filter((item) => {
    if (form.standard_ids.length === 0) return true
    const docStandards = effectiveDocStandards[item.id] || []
    return form.standard_ids.every((standardId) => docStandards.includes(standardId))
  })
  const reviewDocsByDepartment = reviewDocsByStandard.filter((item) =>
    !form.phong_ban || item.phong_ban === form.phong_ban
  )
  const reviewTypeOptions = Array.from(new Set(reviewDocsByDepartment.map((item) => item.loai_tai_lieu).filter(Boolean) as string[]))
  // Khi soát xét hồ sơ con: lọc thêm theo tài liệu cha đã chọn
  const reviewCodeOptions = reviewDocsByDepartment.filter((item) => {
    if (!form.loai_tai_lieu || item.loai_tai_lieu === form.loai_tai_lieu) {
      if (form.phan_loai_tl === "con" && reviewParentDocId) {
        return item.parent_doc_id === reviewParentDocId
      }
      return true
    }
    return false
  })
  // Danh sách tài liệu cha để chọn khi soát xét hồ sơ con
  const reviewParentOptions = effectiveDocs.filter(
    (item) => !isChildDocument(item) && (!form.phong_ban || item.phong_ban === form.phong_ban)
  )
  const parentReviewSourceDoc = form.phan_loai_tl !== "con" && form.chon_quy_trinh === "Soát xét"
    ? effectiveDocs.find((item) => {
        if (isChildDocument(item)) return false
        if (reviewDocId) return item.id === reviewDocId
        return !!form.ma_tai_lieu_cu && normalizeDocumentCode(item.ma_tai_lieu) === normalizeDocumentCode(form.ma_tai_lieu_cu)
      }) || null
    : null
  const parentReviewSourceDocId = parentReviewSourceDoc?.id || ""
  const parentReviewChildOptions = parentReviewSourceDocId
    ? effectiveDocs.filter((item) => isChildDocument(item) && item.parent_doc_id === parentReviewSourceDocId)
    : []
  const canAddParentReviewChild = !!parentReviewSourceDocId
  const canAddParentReviewNewChild = !!resolvedChildParentCode()

  const applyReviewDocument = (id: string) => {
    const selected = effectiveDocs.find((item) => item.id === id)
    setReviewDocId(id)
    if (!selected) return
    const standardIds = effectiveDocStandards[selected.id] || []
    setForm((f) => ({
      ...f,
      standard_ids: standardIds.length > 0 ? standardIds : f.standard_ids,
      phong_ban: selected.phong_ban || "",
      loai_tai_lieu: selected.loai_tai_lieu || f.loai_tai_lieu,
      ma_tai_lieu: selected.ma_tai_lieu || "",
      ma_tai_lieu_cu: selected.ma_tai_lieu || "",
      ten_tai_lieu: selected.ten_tai_lieu || "",
      ten_tai_lieu_cu: selected.ten_tai_lieu || "",
      cap_tl: selected.cap_tl || f.cap_tl,
      lan_ban_hanh: incrementRevisionText(selected.lan_ban_hanh),
      doi_ma_tai_lieu: false,
      ma_tai_lieu_moi: "",
    }))
    setChildReviewRows([])
    setChildDraftRows([])
  }

  const renderStandardsSelect = () => {
    const selectedNames = standards
      .filter((standard) => form.standard_ids.includes(standard.id))
      .map((standard) => standard.tieu_chuan)
    return (
      <div ref={standardsSelectRef} className="sm:col-span-2 relative">
        <label className="text-xs font-bold text-slate-600 block mb-1.5">Tiêu chuẩn <span className="text-red-500">*</span></label>
        <button
          type="button"
          onClick={() => isEditable && setStandardsOpen((open) => !open)}
          disabled={!isEditable}
          className="w-full min-h-11 px-3 py-2 border border-slate-300 rounded-xl text-sm text-left outline-none focus:border-emerald-500 disabled:bg-slate-50"
        >
          {selectedNames.length > 0 ? selectedNames.join(", ") : "— Chọn tiêu chuẩn —"}
        </button>
        {standardsOpen && isEditable && (
          <div className="absolute z-30 mt-1 w-full max-h-64 overflow-auto rounded-xl border border-slate-200 bg-white shadow-xl p-2">
            {standards.map((standard) => (
              <label key={standard.id} className="flex items-start gap-2 rounded-lg px-2 py-2 text-xs hover:bg-emerald-50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.standard_ids.includes(standard.id)}
                  onChange={(e) => setForm((f) => ({
                    ...f,
                    standard_ids: e.target.checked
                      ? [...f.standard_ids, standard.id].sort((a, b) => a - b)
                      : f.standard_ids.filter((id) => id !== standard.id),
                  }))}
                  className="mt-0.5 accent-emerald-600"
                />
                <span>
                  <span className="font-bold text-slate-700">{standard.tieu_chuan}</span>
                  <span className="block text-[11px] text-slate-500">{standard.ten_tieu_chuan}</span>
                </span>
              </label>
            ))}
          </div>
        )}
      </div>
    )
  }

  const renderOfficeTagGuide = () => {
    const tagClass = "inline-flex rounded-md bg-white/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700 ring-1 ring-slate-200"
    const renderTags = (tags: string[]) => (
      <div className="flex flex-wrap gap-1.5">
        {tags.map((tag) => (
          <code key={tag} className={tagClass}>{tag}</code>
        ))}
      </div>
    )

    return (
      <details className="mb-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
        <summary className="cursor-pointer select-none font-extrabold text-slate-700">
          Hướng dẫn đặt tag cho DOCX/XLSX
        </summary>
        <div className="mt-2 space-y-2">
          <p>
            Đặt đúng tag trong file tài liệu/hồ sơ chính, phiếu yêu cầu thay đổi và đề nghị soát xét. Với DOCX/XLSX, hệ thống chỉ điền đúng khi tag nằm nguyên vẹn trong một đoạn văn hoặc một ô Excel.
          </p>
          <p>
            File tài liệu/hồ sơ chính là mẫu được dùng lại nhiều lần sau khi có hiệu lực; phiếu yêu cầu thay đổi và đề nghị soát xét chỉ dùng để xem, ký xác nhận và hợp thức hóa hồ sơ soát xét.
          </p>
          <div>
            <p className="mb-1 font-bold text-slate-700">Thông tin tài liệu/hồ sơ chính</p>
            {renderTags(ISO_OFFICE_MAIN_TAGS)}
          </div>
          <div>
            <p className="mb-1 font-bold text-slate-700">Thông tin soát xét</p>
            {renderTags(ISO_OFFICE_REVIEW_TAGS)}
          </div>
          <div>
            <p className="mb-1 font-bold text-slate-700">Chữ ký và tên người ký</p>
            {renderTags(ISO_OFFICE_SIGNATURE_TAGS)}
          </div>
          <p className="text-[11px] text-slate-500">
            Không tách tag bằng xuống dòng, merge nhiều ô hoặc định dạng từng phần bên trong tag. Ví dụ dùng nguyên vẹn <code className={tagClass}>{"{{CHU_KY_PHE_DUYET}}"}</code>, không tách thành nhiều đoạn.
          </p>
          <p className="text-[11px] font-semibold text-amber-700">
            Khi ký DOCX/XLSX, hệ thống sẽ quét toàn bộ file và thay thế tất cả tag trùng khớp chính xác. Tag gần giống hoặc viết sai sẽ được cảnh báo để sửa template; không có lựa chọn bỏ qua đối với DOCX/XLSX.
          </p>
        </div>
      </details>
    )
  }

  const renderReadOnlyView = () => {
    const isCon = form.phan_loai_tl === "con"
    const selectedStandardsList = standards
      .filter((s) => form.standard_ids.includes(s.id))
      .map((s) => s.tieu_chuan)
    const standardDisplay = selectedStandardsList.length > 0 ? selectedStandardsList.join(", ") : "—"

    return (
      <div className="flex flex-col gap-5">
        {/* 1. Khung xem tài liệu nhúng (Doc-UI GĐ3) — Xem/Tải ở header */}
        {mainFileUrl && canOpenThisFile && viewerSourceUrl && (
          <DocViewer
            key={`${activeVariant}:${viewerSourceUrl}`}
            active={(isDesktop || mobilePane === "doc") && !batchSignModal?.open}
            endpoint={viewerEndpoint}
            kind={viewerExt === "pdf" ? "pdf" : "office"}
            fileExt={viewerExt}
            label={`${viewerLabel} · ${viewerExt.toUpperCase()}`}
            variants={viewerVariants}
            variant={activeVariant}
            onVariantChange={(k) => setViewVariant(k)}
          />
        )}

        {/* 2. CARD - Thông tin tài liệu / hồ sơ */}
        <DetailCard
          icon={<FileText size={18} />}
          iconTone="emerald"
          title={form.phan_loai_tl === "con" ? "Thông tin hồ sơ" : "Thông tin tài liệu"}
          subtitle="Mã số, phân loại và hiệu lực"
          badge={
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
              Chế độ xem
            </span>
          }
        >
          <div className="grid grid-cols-2 gap-3 sm:gap-4 text-sm">
            <DetailFieldItem
              icon={<Layers size={15} />}
              iconTone="slate"
              label="Cấp tài liệu"
              value={
                <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-brand-50 text-brand-800 border border-brand-200">
                  {form.cap_tl || "Cấp 1"}
                </span>
              }
            />
            <DetailFieldItem
              icon={<Building size={15} />}
              iconTone="slate"
              label="Phòng ban"
              value={doc?.phong_ban || form.phong_ban || "—"}
            />
            <DetailFieldItem
              icon={<Layers size={15} />}
              iconTone="slate"
              label="Loại tài liệu"
              value={form.loai_tai_lieu ? `${form.loai_tai_lieu} — ${docTypeLabelMap[form.loai_tai_lieu] || form.loai_tai_lieu}` : "—"}
            />
            <DetailFieldItem
              icon={<Award size={15} />}
              iconTone="emerald"
              label="Tiêu chuẩn"
              value={standardDisplay}
            />
            <DetailFieldItem
              icon={<Clock size={15} />}
              iconTone="slate"
              label="Lần ban hành"
              value={doc?.lan_ban_hanh || form.lan_ban_hanh || "00"}
              mono
            />
            <DetailFieldItem
              icon={<Calendar size={15} />}
              iconTone="slate"
              label="Ngày hiệu lực"
              value={fmtDate(doc?.ngay_hieu_luc) || "—"}
            />
            <DetailFieldItem
              icon={<Clock size={15} />}
              iconTone="slate"
              label="Ngày hết hiệu lực"
              value={fmtDate(doc?.ngay_het_hieu_luc) || "—"}
            />
            <DetailFieldItem
              icon={<GitBranch size={15} />}
              iconTone="slate"
              label="Quy trình"
              value={form.chon_quy_trinh || "Soạn thảo mới"}
            />
            <DetailFieldItem
              icon={<Layers size={15} />}
              iconTone="slate"
              label="Phân loại"
              value={isCon ? "Hồ sơ (Con)" : "Tài liệu (Cha)"}
            />
            {isCon && form.ma_tai_lieu_cha && (
              <DetailFieldItem
                icon={<Tag size={15} />}
                iconTone="slate"
                label="Mã tài liệu cha"
                value={form.ma_tai_lieu_cha}
                colSpan={2}
                mono
              />
            )}
            {form.ma_tai_lieu_cu && (
              <DetailFieldItem
                icon={<Tag size={15} />}
                iconTone="slate"
                label="Mã tài liệu cũ (trước soát xét)"
                value={form.ma_tai_lieu_cu}
                colSpan={2}
                mono
              />
            )}
          </div>
        </DetailCard>

      </div>
    )
  }

  const renderValidityInfoCard = () => {
    if (isNew || !doc) return null
    return (
      <DetailCard
        icon={<Clock size={18} />}
        iconTone="emerald"
        title="Thông tin hiệu lực"
        subtitle="Hiệu lực và trạng thái ban hành"
        className="h-full flex flex-col justify-between"
      >
        <div className="grid grid-cols-2 gap-3 text-xs">
          <DetailFieldItem
            icon={<Calendar size={14} />}
            iconTone="slate"
            label="Ngày hiệu lực"
            value={fmtDate(doc.ngay_hieu_luc) || "—"}
          />
          <DetailFieldItem
            icon={<Clock size={14} />}
            iconTone="slate"
            label="Hết hiệu lực"
            value={fmtDate(doc.ngay_het_hieu_luc) || "—"}
          />
          <DetailFieldItem
            icon={<Layers size={14} />}
            iconTone="slate"
            label="Cấp tài liệu"
            value={doc.cap_tl || "—"}
          />
          <DetailFieldItem
            icon={<Tag size={14} />}
            iconTone="slate"
            label="Lần ban hành"
            value={doc.lan_ban_hanh || "00"}
            mono
          />
          <DetailFieldItem
            icon={<Layers size={14} />}
            iconTone="slate"
            label="Phân loại"
            value={doc.phan_loai_tl === "con" ? "Hồ sơ (Con)" : "Tài liệu (Cha)"}
            colSpan={2}
          />
          <DetailFieldItem
            icon={<Clock size={14} />}
            iconTone="slate"
            label="Tạo lúc"
            value={fmtDate(doc.created_at)}
            colSpan={2}
          />
        </div>
      </DetailCard>
    )
  }

  const renderInfoForm = () => {
    const isCon = form.phan_loai_tl === "con"
    const isReviewForm = form.chon_quy_trinh === "Soát xét"
    const loaiForPb = isCon ? form.loai_tai_lieu_cha : form.loai_tai_lieu
    const pbAllowed: readonly string[] = (loaiForPb && docTypeDepartmentMap[loaiForPb])
      ? docTypeDepartmentMap[loaiForPb]
      : PHONG_BAN_OPTIONS
    const reviewDepartmentOptions = Array.from(new Set(reviewDocsByStandard.map((item) => item.phong_ban).filter(Boolean) as string[]))
    const departmentOptions = isReviewForm && reviewDepartmentOptions.length > 0 ? reviewDepartmentOptions : [...pbAllowed]
    const titleLabel = isCon ? "Tên hồ sơ" : "Tên tài liệu"
    const codeLabel = isCon ? "Mã hồ sơ" : "Mã tài liệu"
    const levelLabel = isCon ? "Cấp hồ sơ" : "Cấp tài liệu"
    const typeLabel = isCon ? "Loại hồ sơ" : "Loại tài liệu"

    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="text-xs font-bold text-slate-600 block mb-1.5">Quy trình <span className="text-red-500">*</span></label>
          <select
            value={form.chon_quy_trinh}
            onChange={(e) => {
              const chonQuyTrinh = e.target.value
              setReviewDocId("")
              setReviewParentDocId("")
              patchDraftForm({
                chon_quy_trinh: chonQuyTrinh,
                // Reset filter fields khi chuyển chế độ để cascade lọc đúng
                ...(chonQuyTrinh === "Soát xét" ? { phong_ban: "", loai_tai_lieu: "" } : {}),
                ma_tai_lieu_cu: "",
                ten_tai_lieu_cu: "",
                doi_ma_tai_lieu: false,
                ma_tai_lieu_moi: "",
                ly_do_soat_xet: "",
                noi_dung_soat_xet: "",
                // "Không có mã" chỉ áp dụng cho Soạn thảo mới — Soát xét luôn thao tác trên
                // mã đã có sẵn, không có ý nghĩa "bỏ qua mã".
                ...(chonQuyTrinh === "Soát xét" ? { khong_co_ma: false } : {}),
              })
            }}
            disabled={!isEditable}
            className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50"
          >
            <option value="Soạn thảo">Soạn thảo mới</option>
            <option value="Soát xét">Soát xét</option>
          </select>
        </div>

        <div>
          <label className="text-xs font-bold text-slate-600 block mb-1.5">Phân loại <span className="text-red-500">*</span></label>
          <div className="flex rounded-xl border border-slate-200 overflow-hidden">
            <button
              type="button"
              onClick={() => {
                if (!isEditable) return
                const newLoai = parentTypeOptions.includes(form.loai_tai_lieu) ? form.loai_tai_lieu : "QT"
                setReviewDocId("")
                setReviewParentDocId("")
                patchDraftForm({ phan_loai_tl: "cha", loai_tai_lieu: newLoai, ma_tai_lieu_cha: "", ma_tai_lieu: "", ma_tai_lieu_cu: "", ten_tai_lieu_cu: "" })
              }}
              className={`flex-1 py-2 text-sm font-bold transition-all ${!isCon ? "bg-brand-700 text-white shadow-xs" : "text-slate-600 hover:bg-slate-50"} ${!isEditable ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
            >
              Tài liệu (Cha)
            </button>
            <button
              type="button"
              onClick={() => {
                if (!isEditable) return
                const newLoai = childTypeOptions.includes(form.loai_tai_lieu) ? form.loai_tai_lieu : "PL"
                setReviewDocId("")
                setReviewParentDocId("")
                // "Không có mã" chỉ áp dụng cho tài liệu Cha — hồ sơ Con luôn có mã phụ
                // thuộc mã cha, không có khái niệm hồ sơ con đứng độc lập không mã.
                patchDraftForm({ phan_loai_tl: "con", loai_tai_lieu: newLoai, ma_tai_lieu: "", ma_tai_lieu_cu: "", ten_tai_lieu_cu: "", khong_co_ma: false })
              }}
              className={`flex-1 py-2 text-sm font-bold transition-all ${isCon ? "bg-brand-700 text-white shadow-xs" : "text-slate-600 hover:bg-slate-50"} ${!isEditable ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
            >
              Hồ sơ (Con)
            </button>
          </div>
        </div>

        {renderStandardsSelect()}

        {!isReviewForm && !isCon && (
          <div className="sm:col-span-2">
            <label className="text-xs font-bold text-slate-600 block mb-1.5">
              {codeLabel}: Tự sinh {!form.khong_co_ma && <span className="text-red-500">*</span>}
            </label>
            <input
              type="text"
              value={form.khong_co_ma ? "" : form.ma_tai_lieu}
              readOnly
              placeholder={form.khong_co_ma ? "Không áp dụng mã cho tài liệu này" : "Tự sinh sau khi chọn đủ thông tin"}
              className="w-full px-4 py-3 bg-brand-50 border border-brand-200 rounded-xl font-mono text-lg font-bold text-brand-800 outline-none"
            />
          </div>
        )}

        <div>
          <label className="text-xs font-bold text-slate-600 block mb-1.5">Phòng ban <span className="text-red-500">*</span></label>
          <select
            value={form.phong_ban}
            onChange={(e) => {
              setReviewDocId("")
              if (isReviewForm) {
                if (!isCon) {
                  setChildReviewRows([])
                  setChildDraftRows([])
                }
                setForm((f) => ({ ...f, phong_ban: e.target.value, loai_tai_lieu: "", ma_tai_lieu: "", ma_tai_lieu_cu: "", ten_tai_lieu_cu: "", ten_tai_lieu: "" }))
              } else {
                patchDraftForm({ phong_ban: e.target.value })
              }
            }}
            disabled={!isEditable}
            className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50"
          >
            <option value="">— Chọn phòng ban —</option>
            {departmentOptions.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          {isReviewForm && !form.phong_ban && (
            <p className="mt-1 text-[11px] text-amber-600">Chọn phòng ban để lọc danh sách tài liệu.</p>
          )}
        </div>

        {!isCon && (
          <div>
            <label className="text-xs font-bold text-slate-600 block mb-1.5">Loại tài liệu <span className="text-red-500">*</span></label>
            <select
              value={form.loai_tai_lieu}
              onChange={(e) => {
                setReviewDocId("")
                if (isReviewForm) {
                  setChildReviewRows([])
                  setChildDraftRows([])
                  setForm((f) => ({ ...f, loai_tai_lieu: e.target.value, ma_tai_lieu: "", ma_tai_lieu_cu: "", ten_tai_lieu_cu: "", ten_tai_lieu: "" }))
                } else {
                  patchDraftForm({ loai_tai_lieu: e.target.value })
                }
              }}
              disabled={!isEditable || (isReviewForm && !form.phong_ban)}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50"
            >
              <option value="">— Chọn loại tài liệu —</option>
              {(isReviewForm ? reviewTypeOptions : parentTypeOptions).map((l) => (
                <option key={l} value={l}>{l} — {docTypeLabelMap[l]}</option>
              ))}
            </select>
          </div>
        )}

        {!isReviewForm && !isCon && (
          <div>
            <label className="flex items-center gap-2 mb-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={form.khong_co_ma}
                disabled={!isEditable}
                onChange={(e) => {
                  const checked = e.target.checked
                  patchDraftForm(checked ? { khong_co_ma: true, so_hieu: "" } : { khong_co_ma: false })
                }}
                className="rounded"
              />
              <span className="text-xs font-bold text-slate-600">Tài liệu này không có mã</span>
            </label>
            {!form.khong_co_ma && (
              <>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Số hiệu <span className="text-red-500">*</span></label>
                <input type="number" min="1" value={form.so_hieu} onChange={(e) => patchDraftForm({ so_hieu: e.target.value })} disabled={!isEditable} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50" />
              </>
            )}
          </div>
        )}

        {!isReviewForm && isCon && (
          <>
            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã tài liệu có hiệu lực <span className="text-red-500">*</span></label>
              <select value={selectedParentDocId} onChange={(e) => applyParentDocumentForChild(e.target.value)} disabled={!isEditable} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50">
                <option value="">-- Chọn tài liệu --</option>
                {parentDocOptions.map((parent) => (
                  <option key={parent.id} value={parent.id}>{parent.ma_tai_lieu} - {parent.ten_tai_lieu}</option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-slate-400">Danh sách lọc theo tiêu chuẩn và phòng ban đã chọn, chỉ gồm tài liệu có hiệu lực.</p>
            </div>
            <div className="hidden">
              <label className="text-xs font-bold text-slate-600 block mb-1.5">Loại tài liệu <span className="text-red-500">*</span></label>
              <select value={form.loai_tai_lieu_cha} onChange={(e) => patchDraftForm({ loai_tai_lieu_cha: e.target.value })} disabled={!isEditable} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50">
                {parentTypeOptions.map((l) => <option key={l} value={l}>{l} — {docTypeLabelMap[l]}</option>)}
              </select>
            </div>
            <div className="hidden">
              <label className="text-xs font-bold text-slate-600 block mb-1.5">Số hiệu tài liệu <span className="text-red-500">*</span></label>
              <input type="number" min="1" value={form.so_hieu_cha} onChange={(e) => patchDraftForm({ so_hieu_cha: e.target.value })} disabled={!isEditable} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50" />
            </div>
            <div className="hidden">
              <label className="text-xs font-bold text-slate-600 block mb-1.5">Loại hồ sơ <span className="text-red-500">*</span></label>
              <select value={form.loai_tai_lieu} onChange={(e) => patchDraftForm({ loai_tai_lieu: e.target.value })} disabled={!isEditable} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50">
                {childTypeOptions.map((l) => <option key={l} value={l}>{l} - {childTypeLabelMap[l]}</option>)}
              </select>
            </div>
            <div className="hidden">
              <label className="text-xs font-bold text-slate-600 block mb-1.5">Số hiệu hồ sơ <span className="text-red-500">*</span></label>
              <input type="number" min="1" value={form.so_hieu} onChange={(e) => patchDraftForm({ so_hieu: e.target.value })} disabled={!isEditable} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50" />
            </div>
          </>
        )}

        {isReviewForm && (
          <>
            {/* Soát xét hồ sơ: chọn tài liệu trước để lọc danh sách hồ sơ */}
            {isCon && (
              <div className="sm:col-span-2">
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Tài liệu (bộ quy trình) <span className="text-red-500">*</span></label>
                <select
                  value={reviewParentDocId}
                  onChange={(e) => {
                    setReviewParentDocId(e.target.value)
                    setReviewDocId("")
                    setForm((f) => ({ ...f, ma_tai_lieu_cu: "", ten_tai_lieu_cu: "" }))
                  }}
                  disabled={!isEditable}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50"
                >
                  <option value="">— Chọn tài liệu có hiệu lực —</option>
                  {reviewParentOptions.map((p) => (
                    <option key={p.id} value={p.id}>{p.ma_tai_lieu} — {p.ten_tai_lieu}</option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-400">Chọn tài liệu để lọc danh sách hồ sơ bên dưới.</p>
              </div>
            )}
            {/* Chỉnh sửa trực tiếp hồ sơ con đã lưu (!isNew && isCon) */}
            {!isNew && isCon && (
              <>
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã hồ sơ cũ</label>
                  <input type="text" value={form.ma_tai_lieu_cu || form.ma_tai_lieu} readOnly className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none bg-slate-50 text-slate-600 font-mono" />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Lần sửa đổi <span className="text-red-500">*</span></label>
                  <input type="text" value={form.lan_ban_hanh} onChange={(e) => setForm((f) => ({ ...f, lan_ban_hanh: e.target.value }))} disabled={!isEditable} placeholder="VD: 01 hoặc 01/01" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50 font-mono" />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Thay đổi mã hồ sơ</label>
                  <select value={form.doi_ma_tai_lieu ? "co" : "khong"} onChange={(e) => setForm((f) => ({ ...f, doi_ma_tai_lieu: e.target.value === "co", ma_tai_lieu_moi: e.target.value === "co" ? f.ma_tai_lieu_moi : "" }))} disabled={!isEditable} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50">
                    <option value="khong">Không</option>
                    <option value="co">Có</option>
                  </select>
                </div>
                {form.doi_ma_tai_lieu && (
                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã hồ sơ mới <span className="text-red-500">*</span></label>
                    <input type="text" value={form.ma_tai_lieu_moi} onChange={(e) => setForm((f) => ({ ...f, ma_tai_lieu_moi: e.target.value.toUpperCase() }))} disabled={!isEditable} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50 font-mono" />
                  </div>
                )}
                <div className="sm:col-span-2">
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Tên hồ sơ mới <span className="text-red-500">*</span></label>
                  <input type="text" value={form.ten_tai_lieu} onChange={(e) => setForm((f) => ({ ...f, ten_tai_lieu: e.target.value }))} disabled={!isEditable} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50" />
                </div>
              </>
            )}
            {/* TH3 only: single mã tài liệu dropdown + tên cũ + lần sửa đổi + đổi mã */}
            {!isCon && (
              <>
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">{codeLabel} <span className="text-red-500">*</span></label>
                  <select
                    value={reviewDocId || parentReviewSourceDocId}
                    onChange={(e) => applyReviewDocument(e.target.value)}
                    disabled={!isEditable || !form.phong_ban}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50"
                  >
                    <option value="">— Chọn {codeLabel.toLowerCase()} có hiệu lực —</option>
                    {reviewCodeOptions.map((item) => (
                      <option key={item.id} value={item.id}>{item.ma_tai_lieu} — {item.ten_tai_lieu}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">{titleLabel} <span className="text-red-500">*</span></label>
                  <input type="text" value={form.ten_tai_lieu_cu} readOnly className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none bg-slate-50 text-slate-600" />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Lần sửa đổi <span className="text-red-500">*</span></label>
                  <input type="text" value={form.lan_ban_hanh} onChange={(e) => setForm((f) => ({ ...f, lan_ban_hanh: e.target.value }))} disabled={!isEditable} placeholder="VD: 01 hoặc 01/01" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50 font-mono" />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">Thay đổi {codeLabel.toLowerCase()} <span className="text-red-500">*</span></label>
                  <select value={form.doi_ma_tai_lieu ? "co" : "khong"} onChange={(e) => setForm((f) => ({ ...f, doi_ma_tai_lieu: e.target.value === "co", ma_tai_lieu_moi: e.target.value === "co" ? f.ma_tai_lieu_moi : "" }))} disabled={!isEditable} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50">
                    <option value="khong">Không</option>
                    <option value="co">Có</option>
                  </select>
                </div>
                {form.doi_ma_tai_lieu && (
                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1.5">{codeLabel} mới <span className="text-red-500">*</span></label>
                    <input type="text" value={form.ma_tai_lieu_moi} onChange={(e) => setForm((f) => ({ ...f, ma_tai_lieu_moi: e.target.value.toUpperCase() }))} disabled={!isEditable} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50 font-mono" />
                  </div>
                )}
                <div className="sm:col-span-2">
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">{titleLabel} mới <span className="text-red-500">*</span></label>
                  <input type="text" value={form.ten_tai_lieu} onChange={(e) => setForm((f) => ({ ...f, ten_tai_lieu: e.target.value }))} disabled={!isEditable} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50" />
                </div>
              </>
            )}
            {/* Lý do + Nội dung soát xét: dùng chung TH3 và TH4 */}
            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-slate-600 block mb-1.5">Lý do soát xét <span className="text-red-500">*</span></label>
              <textarea value={form.ly_do_soat_xet} onChange={(e) => setForm((f) => ({ ...f, ly_do_soat_xet: e.target.value }))} disabled={!isEditable} rows={2} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50 resize-none" />
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-slate-600 block mb-1.5">Nội dung soát xét <span className="text-red-500">*</span></label>
              <textarea value={form.noi_dung_soat_xet} onChange={(e) => setForm((f) => ({ ...f, noi_dung_soat_xet: e.target.value }))} disabled={!isEditable} rows={3} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50 resize-none" />
            </div>
          </>
        )}

        {/* Lần ban hành — chỉ cho TH1 (cha soạn thảo); TH2 mới dùng per-row; TH3 đã có trong !isCon block */}
        {!isReviewForm && !isCon && (
          <div>
          <label className="text-xs font-bold text-slate-600 block mb-1.5">Lần ban hành <span className="text-red-500">*</span></label>
          <input type="text" value={form.lan_ban_hanh} onChange={(e) => setForm((f) => ({ ...f, lan_ban_hanh: e.target.value }))} disabled={!isEditable} placeholder="VD: 00 hoặc 01/01" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50 font-mono" />
          </div>
        )}

        {!isReviewForm && isCon && !isNew && (
          <>
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1.5">Mã hồ sơ</label>
              <input type="text" value={form.ma_tai_lieu} readOnly className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none bg-slate-50 text-slate-600 font-mono" />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1.5">Lần ban hành <span className="text-red-500">*</span></label>
              <input type="text" value={form.lan_ban_hanh} onChange={(e) => setForm((f) => ({ ...f, lan_ban_hanh: e.target.value }))} disabled={!isEditable} placeholder="VD: 00 hoặc 01/01" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50 font-mono" />
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-slate-600 block mb-1.5">{titleLabel} <span className="text-red-500">*</span></label>
              <input type="text" value={form.ten_tai_lieu} onChange={(e) => setForm((f) => ({ ...f, ten_tai_lieu: e.target.value }))} disabled={!isEditable} placeholder={`Nhập ${titleLabel.toLowerCase()}...`} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50" />
            </div>
          </>
        )}

        {!isReviewForm && !isCon && (
          <div className="sm:col-span-2">
            <label className="text-xs font-bold text-slate-600 block mb-1.5">{titleLabel} <span className="text-red-500">*</span></label>
            <input type="text" value={form.ten_tai_lieu} onChange={(e) => setForm((f) => ({ ...f, ten_tai_lieu: e.target.value }))} disabled={!isEditable} placeholder={`Nhập ${titleLabel.toLowerCase()}...`} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50" />
          </div>
        )}

        <div className="sm:col-span-2">
          <label className="text-xs font-bold text-slate-600 block mb-1.5">{levelLabel} <span className="text-red-500">*</span></label>
          <select value={form.cap_tl} onChange={(e) => setForm((f) => ({ ...f, cap_tl: e.target.value }))} disabled={!isEditable} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50">
            <option value="Cấp 1">Cấp 1 (3 bước: Soạn thảo → Xem xét → Phê duyệt)</option>
            <option value="Cấp 2">Cấp 2 (2 bước: Gửi phê duyệt → Phê duyệt)</option>
          </select>
        </div>


        {!isCon && (
          <div className="sm:col-span-2">
          <label className="text-xs font-bold text-slate-600 block mb-1.5">Ghi chú</label>
          <textarea value={form.ghi_chu} onChange={(e) => setForm((f) => ({ ...f, ghi_chu: e.target.value }))} disabled={!isEditable} rows={2} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50 resize-none" />
          </div>
        )}

        {!isCon && (
          <div className="sm:col-span-2">
            <label className="text-xs font-bold text-slate-600 block mb-1.5">
              Mô tả tìm kiếm AI
              <span className="ml-1.5 font-normal text-slate-400">(tăng độ chính xác khi tìm kiếm biểu mẫu)</span>
            </label>
            <textarea
              value={form.mo_ta_tim_kiem}
              onChange={(e) => setForm((f) => ({ ...f, mo_ta_tim_kiem: e.target.value }))}
              disabled={!isEditable}
              rows={2}
              maxLength={500}
              placeholder="Mô tả ngắn về nội dung, mục đích, phạm vi áp dụng của tài liệu này..."
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50 resize-none"
            />
          </div>
        )}
      </div>
    )
  }
  if (loading) {
    return (
      <IsoShell>
        <div className="p-10 text-center text-slate-400">Đang tải...</div>
      </IsoShell>
    )
  }

  if (accessDenied) {
    return (
      <IsoShell>
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-10 text-center space-y-3">
          <p className="text-base font-bold text-slate-700">
            {accessDenied.expired ? "Tài liệu này đã hết hiệu lực" : "Bạn không có quyền xem tài liệu này"}
          </p>
          <p className="text-sm text-slate-500">
            {accessDenied.expired
              ? "Chỉ người tham gia ký, người được phân phối, hoặc người có quyền \"Xem bản hết hiệu lực\" mới mở được bản cũ."
              : "Tài liệu chỉ mở được khi bạn có quyền \"Xem kho tài liệu ISO\" (bản có hiệu lực), tham gia ký, hoặc đã được phân phối."}
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            {accessDenied.expired && accessDenied.replacementId && canViewIsoLibrary(readCachedIsoUser()) && (
              <Link href={`/dashboard/iso/documents/${accessDenied.replacementId}`} className="px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold">
                Xem bản đang có hiệu lực
              </Link>
            )}
            <Link href="/dashboard/iso/my-tasks" className="px-4 py-2 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-sm font-bold">
              Về Việc của tôi
            </Link>
          </div>
        </div>
      </IsoShell>
    )
  }

  if (!isNew && !doc) {
    return (
      <IsoShell>
        <div className="p-10 text-center text-slate-400">Không tìm thấy tài liệu</div>
      </IsoShell>
    )
  }

  // ── Doc-UI GĐ2: hành động ký — GIỮ NGUYÊN onClick + cờ quyền cũ, chỉ đổi chỗ hiển thị ──
  const isViewMode = !isNew && !isEditMode
  const signStepsReadyIso = form.cap_tl === "Cấp 2" ? !!form.phe_duyet_user_id : (!!form.xem_xet_user_id && !!form.phe_duyet_user_id)
  const hasAnySourceFile = !!(doc?.file_signed_pdf_url || doc?.file_goc_url || uploadedFileUrl)
  let isoPrimary: SignAction | null = null
  const isoSecondary: SignAction[] = []
  const isoDanger: SignAction[] = []
  if (!isNew && (trangThai === "draft" || trangThai === "tra_ve") && canManageDraft) {
    if (hasAnySourceFile && !templateConfirmed) {
      isoPrimary = {
        key: "setup_template",
        label: "Cài đặt vị trí ký",
        icon: <FileSignature size={16} />,
        onClick: () => void goToTemplateSetup(),
        disabled: !signStepsReadyIso,
        title: templateMissingDocs.length > 0
          ? `Chưa cài đặt vị trí ký / QR cho: ${templateMissingDocs.join(", ")}`
          : "Cài đặt mẫu vị trí ký cho quy trình và các biểu mẫu trước khi gửi duyệt",
      }
    } else {
      if (hasAnySourceFile) {
        isoSecondary.push({
          key: "edit_template",
          label: "Chỉnh sửa vị trí ký",
          icon: <FileSignature size={14} />,
          onClick: () => void goToTemplateSetup(),
          title: "Chỉnh sửa lại vị trí ký đã cài đặt",
        })
      }
      isoPrimary = canSignStep1
        ? {
            key: "gui_xem_xet",
            label: form.cap_tl === "Cấp 2"
              ? (trangThai === "tra_ve" ? "Ký & Gửi phê duyệt lại" : "Ký & Gửi phê duyệt")
              : (trangThai === "tra_ve" ? "Ký & Gửi xem xét lại" : "Ký & Gửi xem xét"),
            icon: <Send size={16} />,
            onClick: () => {
              const label = form.cap_tl === "Cấp 2"
                ? (trangThai === "tra_ve" ? "Xác nhận ký & gửi phê duyệt lại" : "Xác nhận ký & gửi phê duyệt")
                : (trangThai === "tra_ve" ? "Xác nhận ký & gửi xem xét lại" : "Xác nhận ký & gửi xem xét")
              // Có PDF → màn ký tập trung (cùng màn với Xem xét / Phê duyệt); chỉ Office → hộp PIN.
              if (buildSignFileQueue().length > 0) {
                setBatchSignModal({ open: true, action: "gui_xem_xet" })
                return
              }
              setPinModal({ action: "gui_xem_xet", label })
              setPin("")
              setPinError("")
            },
            disabled: !signStepsReadyIso,
          }
        : {
            key: "wait_drafter",
            label: "Chờ người soạn thảo ký",
            icon: <Send size={16} />,
            onClick: () => {},
            disabled: true,
            title: "Chỉ người soạn thảo được chỉ định mới có quyền ký và gửi bước này",
          }
    }
  }
  if (!isNew && trangThai === "cho_xem_xet" && canXemXet) {
    isoPrimary = { key: "gui_phe_duyet", label: "Ký xem xét & Gửi phê duyệt", icon: <Send size={16} />, onClick: () => openSignStep("gui_phe_duyet", "Ký xem xét & Gửi phê duyệt") }
    isoDanger.push({ key: "khong_xem_xet", label: "Từ chối", icon: <X size={14} />, onClick: () => { setReturnModal({ action: "khong_xem_xet", label: "Từ chối xem xét" }); setLyDoTraVe(""); setReturnError("") } })
  }
  if (!isNew && trangThai === "cho_phe_duyet" && canApprove) {
    isoPrimary = { key: "phe_duyet", label: "Phê duyệt & Ban hành", icon: <CheckCircle2 size={16} />, onClick: () => openSignStep("phe_duyet", "Phê duyệt & Ban hành") }
    isoDanger.push({ key: "tu_choi_phe_duyet", label: "Từ chối", icon: <X size={14} />, onClick: () => { setReturnModal({ action: "tu_choi_phe_duyet", label: "Từ chối phê duyệt" }); setLyDoTraVe(""); setReturnError("") } })
  }
  if (!isNew && trangThai === "bi_tu_choi_phe_duyet" && canXemXet) {
    isoPrimary = { key: "gui_lai_phe_duyet", label: "Ký xem xét & Gửi phê duyệt lại", icon: <Send size={16} />, onClick: () => openSignStep("gui_lai_phe_duyet", "Ký xem xét & Gửi phê duyệt lại") }
    isoDanger.push({ key: "tra_ve_nhap", label: "Từ chối", icon: <RotateCcw size={14} />, onClick: () => { setReturnModal({ action: "tra_ve_nhap", label: "Từ chối — trả về Nháp" }); setLyDoTraVe(""); setReturnError("") } })
  }
  if (canRecall) {
    isoSecondary.push({ key: "recall", label: "Thu hồi", icon: <Undo2 size={14} />, onClick: () => { setRecallReason(""); setRecallOpen(true) }, title: "Đưa tài liệu đã gửi về bản nháp để sửa hoặc xoá" })
  }
  const isoAllActions: { a: SignAction; kind: "primary" | "secondary" | "danger" }[] = [
    ...(isoPrimary ? [{ a: isoPrimary, kind: "primary" as const }] : []),
    ...isoSecondary.map((a) => ({ a, kind: "secondary" as const })),
    ...isoDanger.map((a) => ({ a, kind: "danger" as const })),
  ]

  // ── Doc-UI GĐ2: tiến trình ký tài liệu ISO (Soạn thảo → [Xem xét] → Phê duyệt) ──
  const isoCap2 = (form.cap_tl || doc?.cap_tl) === "Cấp 2"
  const isoTimeline: TimelineStepItem[] = []
  if (!isNew && doc) {
    const signedDone = trangThai === "co_hieu_luc" || trangThai === "het_hieu_luc"
    isoTimeline.push({
      key: "soan_thao",
      role: "Bước 1",
      title: "Soạn thảo",
      actor: profileName(form.soan_thao_user_id) || doc.soan_thao || "—",
      time: doc.ky_soan_thao_at || null,
      state: doc.ky_soan_thao_at || signedDone ? "done" : (trangThai === "draft" || trangThai === "tra_ve") ? "current" : "waiting",
      isMine: (trangThai === "draft" || trangThai === "tra_ve") && canSignStep1,
      stepNo: 1,
      accentColor: ISO_STEP_COLORS.soan_thao.fg,
    })
    if (!isoCap2) {
      isoTimeline.push({
        key: "xem_xet",
        role: "Bước 2",
        title: "Xem xét",
        actor: profileName(form.xem_xet_user_id) || doc.xem_xet || "—",
        time: doc.ky_xem_xet_at || null,
        state: doc.ky_xem_xet_at || signedDone ? "done" : (trangThai === "cho_xem_xet" || trangThai === "bi_tu_choi_phe_duyet") ? "current" : "waiting",
        isMine: (trangThai === "cho_xem_xet" || trangThai === "bi_tu_choi_phe_duyet") && canXemXet,
        stepNo: 2,
        accentColor: ISO_STEP_COLORS.xem_xet.fg,
      })
    }
    isoTimeline.push({
      key: "phe_duyet",
      role: "Phê duyệt",
      title: "Phê duyệt & Ban hành",
      actor: `${signAsPrefixLabel(doc.phe_duyet_sign_as)}${profileName(form.phe_duyet_user_id) || doc.phe_duyet || "—"}`,
      time: doc.ky_phe_duyet_at || null,
      state: trangThai === "bi_tu_choi_phe_duyet"
        ? "rejected"
        : doc.ky_phe_duyet_at || signedDone ? "done" : trangThai === "cho_phe_duyet" ? "current" : "waiting",
      isMine: trangThai === "cho_phe_duyet" && canApprove,
      stepNo: isoCap2 ? 2 : 3,
      accentColor: ISO_STEP_COLORS.phe_duyet.fg,
    })
  }
  const isoTimelineDone = isoTimeline.filter((t) => t.state === "done").length

  // Thẻ "Tệp tài liệu" dùng chung (rule 29 mục L). Sửa/tạo: grid item đầu cột phải (mobile lên đầu trang);
  // xem: trong cột phải sau Trạng thái + Hành động ký.
  const fileCardAtTop = !isViewMode && !(isNew && form.phan_loai_tl === "con")
  const renderMainFileCard = (className = "") => (
              <DocFileCard
                id="file-goc-upload"
                className={className}
                title={fileSectionLabel}
                hint="Tên file tự điền phòng ban, loại, số hiệu, tên nếu đang trống"
                fileName={doc?.file_signed_pdf_url ? (mainFileName || `${doc.ma_tai_lieu || "tai-lieu"}.pdf`) : (mainFileUrl ? mainFileName : null)}
                fileNote={doc?.file_signed_pdf_url ? "Đã ký điện tử (PAdES)" : undefined}
                canChange={isEditable}
                uploading={fileUploading}
                onPick={(f) => void handleFileUpload(f)}
                onView={!isNew && mainFileUrl && canOpenThisFile
                  ? () => void openSecureFile(`/api/iso/documents/${docId}/file-url?variant=main`)
                  : undefined}
              >
              {isOfficeUrl(uploadedFileUrl || doc?.file_goc_url) && (
                <label className={`flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 transition-all ${canToggleAutoConvert ? "cursor-pointer hover:bg-slate-50" : "cursor-default opacity-70"}`}>
                  <input
                    type="checkbox"
                    checked={!!doc?.auto_convert_pdf}
                    disabled={!canToggleAutoConvert}
                    onChange={async (e) => {
                      if (!canToggleAutoConvert) return
                      const val = e.target.checked
                      setDoc((prev) => prev ? { ...prev, auto_convert_pdf: val } : prev)
                      if (!isNew) await supabase.from("iso_documents").update({ auto_convert_pdf: val }).eq("id", docId)
                    }}
                    className="rounded border-slate-300 text-brand-700 focus:ring-brand-500 disabled:cursor-default"
                  />
                  <div>
                    <span className="text-[11px] font-medium text-slate-700">Tự động chuyển sang PDF sau phê duyệt</span>
                    {canToggleAutoConvert
                      ? <p className="text-[10px] text-slate-500 mt-0.5">Chỉ người soạn thảo chọn được, trước khi gửi xem xét.</p>
                      : doc?.auto_convert_pdf
                        ? <p className="text-[10px] font-bold text-brand-700 mt-0.5">Đã bật — sẽ tự động chuyển sau phê duyệt</p>
                        : <p className="text-[10px] text-slate-400 mt-0.5">Không bật</p>
                    }
                  </div>
                </label>
              )}
              {form.phan_loai_tl !== "con" && form.chon_quy_trinh !== "Soát xét" && (isEditable || (!isNew && childDocs.length > 0)) && (
                <div className="mb-3 rounded-xl border border-sky-200 bg-sky-50 p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-extrabold text-sky-800">Hồ sơ của tài liệu này</p>
                      <p className="text-[11px] text-sky-700">
                        {isEditable ? "Bấm Thêm hồ sơ, nhập từng dòng và upload một file riêng cho mỗi hồ sơ." : "Danh sách hồ sơ đã lưu."}
                      </p>
                    </div>
                    {isEditable && (
                      <button
                        type="button"
                        onClick={addChildDraftRow}
                        className="rounded-lg border border-sky-500 !bg-sky-600 px-3 py-1.5 text-xs font-bold !text-white shadow-sm hover:!bg-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                      >
                        Thêm hồ sơ
                      </button>
                    )}
                  </div>
                  {renderSavedChildDocs()}
                  {isEditable && (
                  <div className="space-y-2">
                    {childDraftRows.map((row) => (
                      <div key={row.id} className="rounded-xl bg-white/85 p-2 ring-1 ring-sky-100">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <label className="text-[11px] font-bold text-slate-600">
                            Mã hồ sơ
                            <input value={childRecordCode(row)} readOnly className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-[11px] text-slate-700" />
                            {isDuplicateChildDraftCode(row) && (
                              <span className="mt-1 block text-[10px] font-bold text-red-600">{"M\u00e3 n\u00e0y \u0111ang tr\u00f9ng trong danh s\u00e1ch"}</span>
                            )}
                          </label>
                          <label className="text-[11px] font-bold text-slate-600">
                            Loại hồ sơ
                            <select value={row.loai_tai_lieu} onChange={(e) => updateChildDraftRow(row.id, { loai_tai_lieu: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs">
                              {childTypeOptions.map((type) => <option key={type} value={type}>{type} - {childTypeLabelMap[type]}</option>)}
                            </select>
                          </label>
                          <label className="text-[11px] font-bold text-slate-600">
                            Tên hồ sơ
                            <input value={row.ten_tai_lieu} onChange={(e) => updateChildDraftRow(row.id, { ten_tai_lieu: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
                          </label>
                          <label className="text-[11px] font-bold text-slate-600">
                            Số hiệu
                            <input type="number" min="1" value={row.so_hieu} onChange={(e) => updateChildDraftRow(row.id, { so_hieu: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
                          </label>
                          <label className="text-[11px] font-bold text-slate-600">
                            Lần ban hành
                            <input type="text" value={row.lan_ban_hanh} onChange={(e) => updateChildDraftRow(row.id, { lan_ban_hanh: e.target.value })} placeholder="VD: 00 hoặc 01/01" className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono" />
                          </label>
                          <div className="text-[11px] font-bold text-slate-600">
                            File hồ sơ
                            <label className="mt-1 flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-dashed border-sky-300 px-2 py-1.5 text-left text-xs text-sky-700 hover:border-sky-500">
                              <span className="truncate">{row.file_name ? stripFileExtension(row.file_name) : "Chọn file"}</span>
                              <Upload size={13} />
                              <input
                                type="file"
                                accept=".pdf,.docx,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0]
                                  if (f) void handleChildRowFileUpload(f, row.id)
                                  e.target.value = ""
                                }}
                              />
                            </label>
                          </div>
                          <label className="col-span-2 text-[11px] font-bold text-slate-600">
                            Ghi chú
                            <input value={row.ghi_chu} onChange={(e) => updateChildDraftRow(row.id, { ghi_chu: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
                          </label>
                        </div>
                        <button type="button" onClick={() => setChildDraftRows((rows) => rows.filter((item) => item.id !== row.id))} className="mt-2 text-[11px] font-bold text-red-600 hover:text-red-700">
                          Xóa dòng
                        </button>
                      </div>
                    ))}
                    {childDraftRows.length === 0 && childDocs.length === 0 && (
                      <p className="rounded-lg bg-white/70 px-3 py-2 text-[11px] text-sky-700">Chưa có hồ sơ nào. Bấm &quot;Thêm hồ sơ&quot; để bắt đầu.</p>
                    )}
                  </div>
                  )}
                </div>
              )}


              {/* Hướng dẫn nhãn header & tag — Mặc định đóng */}
              {form.chon_quy_trinh !== "Soát xét" && (
                <details className="mb-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                  <summary className="cursor-pointer select-none font-extrabold text-slate-700">
                    Chi tiết kỹ thuật & Hướng dẫn cài đặt tag cho DOCX/XLSX
                  </summary>
                  <div className="mt-3 space-y-3">
                    <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-xl text-blue-700">
                      <p className="font-bold mb-1">Nhãn hệ thống tự nhận diện trong phần header tài liệu:</p>
                      <ul className="list-disc list-inside space-y-0.5">
                        <li><code className="bg-blue-100 px-1 rounded">Mã tài liệu:</code></li>
                        <li><code className="bg-blue-100 px-1 rounded">Lần ban hành:</code> hoặc <code className="bg-blue-100 px-1 rounded">Lần sửa đổi:</code></li>
                        <li><code className="bg-blue-100 px-1 rounded">Tình trạng:</code></li>
                        <li><code className="bg-blue-100 px-1 rounded">Ngày hiệu lực:</code></li>
                        <li><code className="bg-blue-100 px-1 rounded">QR:</code> hoặc <code className="bg-blue-100 px-1 rounded">QR</code></li>
                      </ul>
                      <p className="mt-1 text-blue-600">Nếu dùng nhãn khác (VD: &quot;Trạng thái:&quot;, &quot;Mã hồ sơ:&quot;), hệ thống sẽ cảnh báo và không điền vào đó.</p>
                    </div>
                    {renderOfficeTagGuide()}
                  </div>
                </details>
              )}
              </DocFileCard>
  )

  return (
    <IsoShell>
      <div className="space-y-4">
        {/* Toast */}
        {toast && (
          <div className={`fixed top-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-5 py-3 rounded-2xl shadow-2xl max-w-xl ${toast.ok ? "bg-brand-600" : "bg-red-600"} text-white`}>
            {toast.ok ? <CheckCircle2 size={16} className="shrink-0" /> : <AlertTriangle size={16} className="shrink-0" />}
            <span className="text-sm font-bold">{toast.text}</span>
            <button onClick={() => setToast(null)} className="ml-2 hover:opacity-70"><X size={14} /></button>
          </div>
        )}

        {/* GĐ4: dấu vết lần thu hồi gần nhất */}
        {trangThai === "draft" && lastRecall && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
            <Undo2 size={14} className="mt-0.5 shrink-0 text-amber-600" />
            <span>
              Tài liệu đã được thu hồi về nháp lúc <strong>{new Date(lastRecall.at).toLocaleString("vi-VN")}</strong>
              {lastRecall.lyDo ? <> — lý do: {lastRecall.lyDo}</> : null}. Chữ ký lượt soạn thảo trước đã bị huỷ, cần ký lại khi gửi.
            </span>
          </div>
        )}

        {recallOpen && (
          <ModalShell
            title="Thu hồi tài liệu về bản nháp"
            onClose={() => { if (!recalling) setRecallOpen(false) }}
            maxWidth="md"
            footer={
              <>
                <button
                  type="button"
                  onClick={() => setRecallOpen(false)}
                  disabled={recalling}
                  className="px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
                >
                  Huỷ
                </button>
                <button
                  type="button"
                  onClick={() => void handleRecall()}
                  disabled={recalling}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold rounded-xl shadow-md disabled:opacity-60"
                >
                  {recalling ? <Loader2 size={14} className="animate-spin" /> : <Undo2 size={14} />}
                  {recalling ? "Đang thu hồi..." : "Thu hồi"}
                </button>
              </>
            }
          >
            <div className="space-y-3 text-sm text-slate-700">
              <p>
                Tài liệu sẽ quay về <strong>Nháp</strong>
                {recallBatchCount > 0 ? <> cùng <strong>{recallBatchCount}</strong> hồ sơ đi kèm trong bộ</> : null}.
                Chữ ký lượt soạn thảo bị huỷ; người đang được chờ ký sẽ nhận thông báo và không cần ký nữa.
              </p>
              <p className="text-xs text-slate-500">Sau khi thu hồi bạn có thể sửa, thay file hoặc xoá như bản nháp bình thường.</p>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Lý do (không bắt buộc)</label>
                <textarea
                  value={recallReason}
                  onChange={(e) => setRecallReason(e.target.value)}
                  rows={3}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-amber-500"
                  placeholder="VD: Cần sửa lại nội dung mục 3"
                />
              </div>
            </div>
          </ModalShell>
        )}

        {/* Save error */}
        {saveError && (
          <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-5 py-3 bg-red-600 text-white rounded-2xl shadow-2xl max-w-xl">
            <AlertTriangle size={16} className="shrink-0" />
            <span className="text-sm font-bold">{saveError}</span>
            <button onClick={() => setSaveError(null)} className="ml-2 hover:opacity-70"><X size={14} /></button>
          </div>
        )}

        {/* Header mismatch warning */}
        {headerMismatchWarnings.length > 0 && (
          <div className="bg-amber-50 border border-amber-300 rounded-xl p-4">
            <div className="flex items-start gap-2">
              <AlertTriangle size={16} className="text-amber-600 mt-0.5 shrink-0" />
              <div className="flex-1">
                <p className="text-sm font-bold text-amber-800">Phát hiện tag không khớp trong tài liệu</p>
                <ul className="mt-1 text-xs text-amber-700 space-y-0.5">
                  {headerMismatchWarnings.map((w, i) => (
                    <li key={i}>
                      {w.expected === "Footer mẫu"
                        ? (
                          <>
                            &quot;<span className="font-mono">{w.found}</span>&quot; — có thể là footer mẫu chưa đúng cấu trúc chuẩn
                          </>
                        )
                        : (
                          <>
                            &quot;<span className="font-mono">{w.found}</span>&quot; — có thể đã nhập sai thay vì &quot;<span className="font-mono">{w.expected}:</span>&quot;
                          </>
                        )}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-amber-600">
                  Nếu đây là lỗi: tải lại file đã sửa và ký lại. Nếu không phải lỗi, bấm &quot;Bỏ qua&quot; để hệ thống không cố điền tag này.
                </p>
                <div className="flex gap-2 mt-2">
                  <button
                    onClick={() => {
                      setConfirmedSkipTags((prev) => [
                        ...prev,
                        ...headerMismatchWarnings.map((w) => w.expected).filter((e) => !prev.includes(e)),
                      ])
                      setHeaderMismatchWarnings([])
                    }}
                    className="px-3 py-1.5 bg-amber-100 hover:bg-amber-200 text-amber-800 text-xs font-bold rounded-lg"
                  >
                    Bỏ qua, không điền tag này
                  </button>
                  <button
                    onClick={() => setHeaderMismatchWarnings([])}
                    className="px-3 py-1.5 text-xs text-slate-500 hover:bg-slate-100 rounded-lg"
                  >
                    Đóng
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        <DetailPageHeader
          backHref="/dashboard/iso/documents"
          backLabel="Quay lại danh sách"
          eyebrow={isNew ? "Tài liệu ISO" : form.phan_loai_tl === "con" ? "Hồ sơ ISO" : "Tài liệu ISO"}
          title={isNew ? "Tạo tài liệu ISO mới" : (doc?.ten_tai_lieu || "Chi tiết tài liệu")}
          code={!isNew && doc ? (doc.ma_tai_lieu || "(chưa có mã)") : null}
          tags={
            !isNew && doc && isEditMode ? (
              <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                Chế độ chỉnh sửa
              </span>
            ) : undefined
          }
          actions={
            <>
              {!isNew && mainFileUrl && canOpenThisFile && (
                <>
                  <HeaderButton
                    icon={<Eye size={15} />}
                    label="Xem file"
                    onClick={() => void openSecureFile(isViewMode ? viewerEndpoint : `/api/iso/documents/${docId}/file-url?variant=main`)}
                  />
                  <HeaderButton
                    icon={<Download size={15} />}
                    label="Tải file"
                    onClick={() => void openSecureFile(`${isViewMode ? viewerEndpoint : `/api/iso/documents/${docId}/file-url?variant=main`}&download=1`)}
                  />
                </>
              )}
              {!isNew && mainFileUrl && !canOpenThisFile && <ExpiredFileNotice />}

              {/* Chế độ tạo mới / chỉnh sửa: hành động ký hiển thị ngay trên header (không có
                  bảng điều khiển bên phải ở chế độ này) */}
              {!isViewMode && isoAllActions.map(({ a, kind }) => (
                <button
                  key={a.key}
                  type="button"
                  onClick={a.onClick}
                  disabled={a.disabled || a.loading}
                  title={a.title}
                  className={`inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border px-3 text-[13px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto ${
                    kind === "primary"
                      ? "border-brand-600 bg-brand-600 text-white hover:bg-brand-700"
                      : kind === "danger"
                        ? "border-red-200 bg-white text-red-600 hover:bg-red-50"
                        : "border-slate-200 bg-white text-slate-700 hover:border-brand-300 hover:bg-brand-50 hover:text-brand-800"
                  }`}
                >
                  {a.icon}
                  {a.label}
                </button>
              ))}

              {!isNew && (canDistribute || (!!user?.id && doc?.phe_duyet_user_id === user.id)) && doc?.trang_thai === "co_hieu_luc" && (
                <HeaderButton tone="brand" icon={<Share2 size={15} />} label="Phân phối" onClick={() => setShowDistributeModal(true)} />
              )}

              {!isNew && isEditable && (
                <HeaderButton
                  icon={isEditMode ? <X size={15} /> : <Edit3 size={15} />}
                  label={isEditMode ? "Hủy sửa" : "Chỉnh sửa"}
                  onClick={() => setIsEditMode((prev) => !prev)}
                />
              )}

              {isEditable && (isNew || isEditMode) && (
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-brand-600 bg-brand-600 px-4 text-[13px] font-bold text-white transition-colors hover:bg-brand-700 disabled:opacity-50 sm:w-auto"
                >
                  {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                  <span>{saving ? "Đang lưu..." : "Lưu"}</span>
                </button>
              )}

              {!isNew && doc?.ma_tai_lieu && (
                <HeaderQr value={recordUrl} code={doc.ma_tai_lieu} title={doc.ten_tai_lieu} />
              )}
            </>
          }
        />

        {isViewMode && (
          <div className="lg:hidden">
            <SegmentedTabs
              fullWidth
              ariaLabel="Chuyển giữa tài liệu và ký duyệt"
              value={mobilePane}
              onChange={setMobilePane}
              items={[
                { key: "doc", label: "Tài liệu", icon: FileText },
                { key: "info", label: "Ký duyệt", icon: PenLine },
              ]}
            />
          </div>
        )}

        {!isNew && doc && childDocs.length > 0 && (
          <div className="rounded-2xl border border-brand-200/90 bg-brand-50/60 p-4 text-sm text-brand-950 shadow-2xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-brand-700 px-2.5 py-1 text-xs font-extrabold text-white">
                {form.phan_loai_tl === "con" ? "Lô hồ sơ" : "Bộ tài liệu"}
              </span>
              <span className="font-extrabold">{form.phan_loai_tl === "con" ? (form.ma_tai_lieu_cha || "Quy trình") : (doc.ma_tai_lieu || "Tài liệu")}</span>
              <span className="font-medium text-brand-900">{form.phan_loai_tl === "con" ? `có ${childDocs.length + 1} hồ sơ cùng cấp đang xử lý.` : `đang được xử lý cùng ${childDocs.length} hồ sơ kèm theo.`}</span>
            </div>
            <p className="mt-1.5 text-xs text-brand-800/80 font-medium">
              {form.phan_loai_tl === "con" ? "Khi ký, hệ thống xử lý lần lượt các hồ sơ trong lô cùng người soạn/xem xét/phê duyệt." : "Người xem xét/phê duyệt xử lý một bộ duy nhất; khi ký, hệ thống sẽ mở lần lượt file chính và từng hồ sơ cần ký."}
            </p>
          </div>
        )}

        <div
          className={isViewMode
            ? "grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(320px,3fr)] lg:items-start"
            : fileCardAtTop
              ? "grid grid-cols-1 gap-4 lg:grid-cols-3 lg:grid-rows-[auto_1fr] lg:items-start"
              : "grid grid-cols-1 gap-4 lg:grid-cols-3"}
        >
          {/* Thẻ Tệp tài liệu: cột phải trên cùng, mobile lên đầu trang (tên file tự điền form) — rule 29 mục L */}
          {fileCardAtTop && renderMainFileCard("lg:col-start-3 lg:row-start-1")}
          {/* Form chính / cột tài liệu */}
          <div
            className={isViewMode
              ? `min-w-0 flex-col gap-5 ${mobilePane === "doc" ? "flex" : "hidden"} lg:flex`
              : fileCardAtTop
                ? "flex flex-col gap-5 lg:col-span-2 lg:col-start-1 lg:row-span-2 lg:row-start-1"
                : "lg:col-span-2 flex flex-col gap-5"}
          >
            {isViewMode ? (
              <>
                {renderReadOnlyView()}
              </>
            ) : (
              <>
                {/* Thông tin cơ bản */}
                <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-5">
                    <h2 className="text-base font-extrabold text-slate-800">Thông tin tài liệu</h2>
                    <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-brand-50 text-brand-800">
                      Chế độ chỉnh sửa
                    </span>
                  </div>
                  {renderInfoForm()}
                </div>

                {/* Nhân sự */}
                <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-5">
                    <h2 className="text-base font-extrabold text-slate-800">Nhân sự ký duyệt</h2>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {/* Soạn thảo */}
                    <div>
                      <label className="text-xs font-bold text-slate-600 flex items-center gap-1 mb-1.5">
                        Người soạn thảo
                        {!isEditable || !!doc?.ky_soan_thao_at ? <Lock size={10} className="text-slate-400" /> : null}
                      </label>
                      <div className="relative">
                        <select
                          value={form.soan_thao_user_id}
                          onChange={(e) => {
                            const uid = e.target.value
                            setForm((f) => ({
                              ...f,
                              soan_thao_user_id: uid,
                              soan_thao: profileName(uid),
                              xem_xet_user_id: f.xem_xet_user_id === uid ? "" : f.xem_xet_user_id,
                              xem_xet: f.xem_xet_user_id === uid ? "" : f.xem_xet,
                              phe_duyet_user_id: f.phe_duyet_user_id === uid ? "" : f.phe_duyet_user_id,
                              phe_duyet: f.phe_duyet_user_id === uid ? "" : f.phe_duyet,
                            }))
                          }}
                          disabled={!isEditable || !!doc?.ky_soan_thao_at}
                          className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50"
                        >
                          <option value="">— Chọn người —</option>
                          {profilesAll.map((p) => (
                            <option key={p.id} value={p.id}>{p.full_name || p.username}</option>
                          ))}
                        </select>
                      </div>
                      {doc?.ky_soan_thao_at && (
                        <p className="text-xs text-brand-600 mt-1 flex items-center gap-1">
                          <CheckCircle2 size={10} /> Đã ký {fmtDate(doc.ky_soan_thao_at)}
                        </p>
                      )}
                    </div>

                    {/* Xem xét (chỉ Cấp 1) — chỉ liệt kê user có iso.xem_xet */}
                    {form.cap_tl === "Cấp 1" && (
                      <div>
                        <label className="text-xs font-bold text-slate-600 block mb-1.5">Người xem xét</label>
                        <select
                          value={form.xem_xet_user_id}
                          onChange={(e) => {
                            const uid = e.target.value
                            setForm((f) => ({
                              ...f,
                              xem_xet_user_id: uid,
                              xem_xet: profileName(uid),
                              phe_duyet_user_id: f.phe_duyet_user_id === uid ? "" : f.phe_duyet_user_id,
                              phe_duyet: f.phe_duyet_user_id === uid ? "" : f.phe_duyet,
                            }))
                          }}
                          disabled={!isEditable}
                          className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50"
                        >
                          <option value="">— Chọn người —</option>
                          {profilesXemXet
                            .filter((p) => p.id !== form.soan_thao_user_id)
                            .map((p) => (
                              <option key={p.id} value={p.id}>{p.full_name || p.username}</option>
                            ))}
                        </select>
                        {doc?.ky_xem_xet_at && (
                          <p className="text-xs text-brand-600 mt-1 flex items-center gap-1">
                            <CheckCircle2 size={10} /> Đã ký {fmtDate(doc.ky_xem_xet_at)}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Phê duyệt — chỉ liệt kê user có iso.phe_duyet */}
                    <div>
                      <label className="text-xs font-bold text-slate-600 block mb-1.5 flex items-center gap-1.5">
                        Người phê duyệt
                        {signAsPrefixLabel(doc?.phe_duyet_sign_as) && (
                          <span className="text-[10px] font-bold text-brand-700 bg-brand-50 border border-brand-200 rounded px-1.5 py-0.5">
                            {signAsPrefixLabel(doc?.phe_duyet_sign_as)}
                          </span>
                        )}
                      </label>
                      <select
                        value={form.phe_duyet_user_id}
                        onChange={(e) => {
                          const uid = e.target.value
                          setForm((f) => ({ ...f, phe_duyet_user_id: uid, phe_duyet: profileName(uid) }))
                        }}
                        disabled={!isEditable}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 disabled:bg-slate-50"
                      >
                        <option value="">— Chọn người —</option>
                        {profilesPheDuyet
                          .filter((p) => p.id !== form.soan_thao_user_id && p.id !== form.xem_xet_user_id)
                          .map((p) => (
                            <option key={p.id} value={p.id}>{p.full_name || p.username}</option>
                          ))}
                      </select>
                      {doc?.ky_phe_duyet_at && (
                        <p className="text-xs text-brand-600 mt-1 flex items-center gap-1">
                          <CheckCircle2 size={10} /> Đã duyệt {fmtDate(doc.ky_phe_duyet_at)}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Sidebar: File & thông tin */}
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void handleFileUpload(f)
              e.target.value = ""
            }}
          />
          <input
            ref={childFilesInputRef}
            type="file"
            accept=".pdf,.docx,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              const rowId = activeChildUploadRowIdRef.current || activeChildUploadRowId
              if (f && rowId) void handleChildRowFileUpload(f, rowId)
              activeChildUploadRowIdRef.current = null
              setActiveChildUploadRowId(null)
              e.target.value = ""
            }}
          />
          <input
            ref={reviewChangeFileInputRef}
            type="file"
            accept=".pdf,.docx,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void handleFileUpload(f, "change")
              e.target.value = ""
            }}
          />
          <input
            ref={reviewRequestFileInputRef}
            type="file"
            accept=".pdf,.docx,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void handleFileUpload(f, "review")
              e.target.value = ""
            }}
          />

          <div
            className={isViewMode
              ? `min-w-0 space-y-4 ${mobilePane === "info" ? "" : "hidden"} lg:block`
              : fileCardAtTop ? "space-y-4 lg:col-start-3 lg:row-start-2" : "space-y-4"}
          >
            {isViewMode && doc && (
              <>
                <StatusSummaryBar domain="iso" status={trangThai} />
                <SignActionBox mobileDocked
                  title="Hành động ký"
                  primary={isoPrimary}
                  secondary={isoSecondary}
                  danger={isoDanger}
                />
                <InspectorCard title="Tiến trình ký duyệt" icon={ShieldCheck}>
                  <TimelineSteps steps={isoTimeline} formatTime={fmtDate} />
                  <div className="mt-3 border-t border-slate-100 pt-3">
                    <TimelineProgress done={isoTimelineDone} total={isoTimeline.length} />
                  </div>
                </InspectorCard>
              </>
            )}
            {/* TH4: Soát xét nhiều hồ sơ con — right panel */}
            {isNew && form.phan_loai_tl === "con" && form.chon_quy_trinh === "Soát xét" && (
              <div className="space-y-3">
                {/* Section 1: Hồ sơ cần soát xét */}
                <div className="bg-white rounded-xl border border-brand-200 shadow-sm p-4">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-extrabold text-brand-800">Hồ sơ cần soát xét</p>
                      <p className="text-[11px] text-slate-500">Mỗi dòng là một hồ sơ. Chọn hồ sơ cũ và upload file phiên bản mới.</p>
                      {!reviewParentDocId && (
                        <p className="mt-1 text-[11px] font-medium text-amber-600">Chọn tài liệu (bộ quy trình) trước.</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={addChildReviewRow}
                      disabled={!reviewParentDocId}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-bold shadow-sm transition-all ${reviewParentDocId ? "border-brand-500 !bg-brand-600 !text-white hover:!bg-brand-700" : "cursor-not-allowed border-slate-300 !bg-slate-200 !text-slate-400 opacity-60"}`}
                    >
                      Thêm hồ sơ
                    </button>
                  </div>
                  <div className="space-y-2">
                    {childReviewRows.map((row) => {
                      const rowChildOptions = effectiveDocs.filter(
                        (item) => (item.phan_loai_tl === "con" || item.loai_tai_lieu === "F") &&
                          item.parent_doc_id === reviewParentDocId
                      )
                      return (
                        <div key={row.id} className="rounded-xl bg-brand-50 p-3 ring-1 ring-brand-100">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <label className="col-span-2 text-[11px] font-bold text-slate-600">
                              Mã hồ sơ cũ <span className="text-red-500">*</span>
                              <select
                                value={row.old_doc_id}
                                onChange={(e) => applyReviewRowDocument(row.id, e.target.value)}
                                className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs"
                              >
                                <option value="">— Chọn hồ sơ đang có hiệu lực —</option>
                                {rowChildOptions.map((item) => (
                                  <option key={item.id} value={item.id}>{item.ma_tai_lieu} — {item.ten_tai_lieu}</option>
                                ))}
                              </select>
                              {rowChildOptions.length === 0 && reviewParentDocId && (
                                <span className="mt-1 block text-[10px] text-amber-600">Tài liệu chưa có hồ sơ có hiệu lực.</span>
                              )}
                            </label>
                            <label className="text-[11px] font-bold text-slate-600">
                              Lần sửa đổi <span className="text-red-500">*</span>
                              <input type="text" value={row.lan_sua_doi} onChange={(e) => updateChildReviewRow(row.id, { lan_sua_doi: e.target.value })} placeholder="VD: 01 hoặc 01/01" className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono" />
                            </label>
                            <label className="text-[11px] font-bold text-slate-600">
                              Đổi mã?
                              <select value={row.doi_ma ? "co" : "khong"} onChange={(e) => updateChildReviewRow(row.id, { doi_ma: e.target.value === "co", ma_tai_lieu_moi: "" })} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs">
                                <option value="khong">Không</option>
                                <option value="co">Có</option>
                              </select>
                            </label>
                            {row.doi_ma && (
                              <label className="col-span-2 text-[11px] font-bold text-slate-600">
                                Mã hồ sơ mới <span className="text-red-500">*</span>
                                <input type="text" value={row.ma_tai_lieu_moi} onChange={(e) => updateChildReviewRow(row.id, { ma_tai_lieu_moi: e.target.value.toUpperCase() })} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono" />
                              </label>
                            )}
                            <label className="col-span-2 text-[11px] font-bold text-slate-600">
                              Tên hồ sơ mới <span className="text-red-500">*</span>
                              <input type="text" value={row.ten_tai_lieu_moi} onChange={(e) => updateChildReviewRow(row.id, { ten_tai_lieu_moi: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
                            </label>
                            <div className="col-span-2 text-[11px] font-bold text-slate-600">
                              File hồ sơ mới <span className="text-red-500">*</span>
                              <label className="mt-1 flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-dashed border-brand-300 px-2 py-1.5 text-left text-xs text-brand-700 hover:border-brand-500">
                                <span className="truncate">{row.file_name ? stripFileExtension(row.file_name) : "Chọn file"}</span>
                                <Upload size={13} />
                                <input
                                  type="file"
                                  accept=".pdf,.docx,.xlsx"
                                  className="hidden"
                                  onChange={(e) => {
                                    const f = e.target.files?.[0]
                                    if (f) void handleReviewRowFileUpload(f, row.id)
                                    e.target.value = ""
                                  }}
                                />
                              </label>
                            </div>
                          </div>
                          <button type="button" onClick={() => setChildReviewRows((rows) => rows.filter((item) => item.id !== row.id))} className="mt-2 text-[11px] font-bold text-red-600 hover:text-red-700">
                            Xóa dòng
                          </button>
                        </div>
                      )
                    })}
                    {childReviewRows.length === 0 && (
                      <p className="rounded-lg bg-brand-50 px-3 py-2 text-[11px] text-brand-700">Chưa có hồ sơ nào. Bấm &quot;Thêm hồ sơ&quot; để bắt đầu.</p>
                    )}
                  </div>
                </div>
                {/* Section 2: Tài liệu soát xét */}
                <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
                  <h2 className="text-sm font-extrabold text-slate-700 mb-3">Tài liệu soát xét</h2>
                  <div className="space-y-3">
                    <div>
                      <p className="text-xs font-bold text-slate-600 mb-2">Phiếu yêu cầu thay đổi</p>
                      {reviewChangeFileUrl && (
                        <div className="flex items-center gap-2 p-3 bg-amber-50 rounded-xl">
                          <FileText size={16} className="text-amber-600 shrink-0" />
                          <span className="text-xs text-slate-700 flex-1 truncate">{reviewChangeFileName}</span>
                          {!canOpenThisFile && <ExpiredFileNotice />}
                        {canOpenThisFile && (
                          <button
                            type="button"
                            onClick={() => void openSecureFile(`/api/iso/documents/${docId}/file-url?variant=change_request`)}
                            className="shrink-0 p-1 hover:bg-amber-100 rounded-lg"
                          >
                            <Eye size={13} className="text-amber-600" />
                          </button>
                        )}
                        </div>
                      )}
                      <button type="button" onClick={() => reviewChangeFileInputRef.current?.click()} disabled={fileUploading} className="mt-2 w-full px-3 py-2 border border-dashed border-slate-300 hover:border-amber-400 text-slate-500 hover:text-amber-700 text-xs font-medium rounded-xl transition-all">
                        {reviewChangeFileUrl ? "Thay file" : "Upload phiếu yêu cầu thay đổi"}
                      </button>
                    </div>
                    <div>
                      <p className="text-xs font-bold text-slate-600 mb-2">Đề nghị soát xét</p>
                      {reviewRequestFileUrl && (
                        <div className="flex items-center gap-2 p-3 bg-sky-50 rounded-xl">
                          <FileText size={16} className="text-sky-600 shrink-0" />
                          <span className="text-xs text-slate-700 flex-1 truncate">{reviewRequestFileName}</span>
                          {!canOpenThisFile && <ExpiredFileNotice />}
                        {canOpenThisFile && (
                          <button
                            type="button"
                            onClick={() => void openSecureFile(`/api/iso/documents/${docId}/file-url?variant=review_request`)}
                            className="shrink-0 p-1 hover:bg-sky-100 rounded-lg"
                          >
                            <Eye size={13} className="text-sky-600" />
                          </button>
                        )}
                        </div>
                      )}
                      <button type="button" onClick={() => reviewRequestFileInputRef.current?.click()} disabled={fileUploading} className="mt-2 w-full px-3 py-2 border border-dashed border-slate-300 hover:border-sky-400 text-slate-500 hover:text-sky-700 text-xs font-medium rounded-xl transition-all">
                        {reviewRequestFileUrl ? "Thay file" : "Upload đề nghị soát xét"}
                      </button>
                    </div>
                  </div>
                </div>
                {/* Section 3: Hướng dẫn */}
                {renderOfficeTagGuide()}
              </div>
            )}

            {/* Hồ sơ cần soạn thảo — chỉ dành cho hồ sơ riêng lẻ mới (right panel) */}
            {isNew && form.phan_loai_tl === "con" && form.chon_quy_trinh !== "Soát xét" && (
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-extrabold text-slate-700">Hồ sơ cần soạn thảo</p>
                    <p className="text-[11px] text-slate-500">Mỗi dòng là một hồ sơ riêng. Upload file riêng cho mỗi dòng.</p>
                    {!canAddChildRow && (
                      <p className="mt-1 text-[11px] font-medium text-amber-600">Chọn tài liệu và nhập số hiệu trước khi thêm hồ sơ.</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={addChildDraftRow}
                    disabled={!canAddChildRow}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-bold shadow-sm transition-all ${canAddChildRow ? "border-sky-500 !bg-sky-600 !text-white hover:!bg-sky-700" : "cursor-not-allowed border-slate-300 !bg-slate-200 !text-slate-400 opacity-60"}`}
                  >
                    Thêm hồ sơ
                  </button>
                </div>
                <div className="space-y-2">
                  {childDraftRows.map((row) => (
                    <div key={row.id} className="rounded-xl bg-white/85 p-2 ring-1 ring-sky-100">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <label className="text-[11px] font-bold text-slate-600">
                          Mã hồ sơ
                          <input value={childRecordCode(row)} readOnly className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-[11px] text-slate-700" />
                          {isDuplicateChildDraftCode(row) && (
                            <span className="mt-1 block text-[10px] font-bold text-red-600">Mã này đang trùng trong danh sách</span>
                          )}
                        </label>
                        <label className="text-[11px] font-bold text-slate-600">
                          Loại hồ sơ
                          <select value={row.loai_tai_lieu} onChange={(e) => updateChildDraftRow(row.id, { loai_tai_lieu: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs">
                            {childTypeOptions.map((type) => <option key={type} value={type}>{type} - {childTypeLabelMap[type]}</option>)}
                          </select>
                        </label>
                        <label className="text-[11px] font-bold text-slate-600">
                          Tên hồ sơ
                          <input value={row.ten_tai_lieu} onChange={(e) => updateChildDraftRow(row.id, { ten_tai_lieu: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
                        </label>
                        <label className="text-[11px] font-bold text-slate-600">
                          Số hiệu
                          <input type="number" min="1" value={row.so_hieu} onChange={(e) => updateChildDraftRow(row.id, { so_hieu: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
                        </label>
                        <label className="text-[11px] font-bold text-slate-600">
                          Lần ban hành
                          <input type="text" value={row.lan_ban_hanh} onChange={(e) => updateChildDraftRow(row.id, { lan_ban_hanh: e.target.value })} placeholder="VD: 00 hoặc 01/01" className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono" />
                        </label>
                        <div className="text-[11px] font-bold text-slate-600">
                          File hồ sơ
                          <label className="mt-1 flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-dashed border-sky-300 px-2 py-1.5 text-left text-xs text-sky-700 hover:border-sky-500">
                            <span className="truncate">{row.file_name ? stripFileExtension(row.file_name) : "Chọn file"}</span>
                            <Upload size={13} />
                            <input
                              type="file"
                              accept=".pdf,.docx,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0]
                                if (f) void handleChildRowFileUpload(f, row.id)
                                e.target.value = ""
                              }}
                            />
                          </label>
                        </div>
                        <label className="col-span-2 text-[11px] font-bold text-slate-600">
                          Ghi chú
                          <input value={row.ghi_chu} onChange={(e) => updateChildDraftRow(row.id, { ghi_chu: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
                        </label>
                      </div>
                      <button type="button" onClick={() => setChildDraftRows((rows) => rows.filter((item) => item.id !== row.id))} className="mt-2 text-[11px] font-bold text-red-600 hover:text-red-700">
                        Xóa dòng
                      </button>
                    </div>
                  ))}
                  {childDraftRows.length === 0 && (
                    <p className="rounded-lg bg-sky-50 px-3 py-2 text-[11px] text-sky-700">Chưa có hồ sơ nào. Bấm &quot;Thêm hồ sơ&quot; để bắt đầu.</p>
                  )}
                </div>
              </div>
            )}
            {/* Hướng dẫn tag cho TH2 (soạn thảo hồ sơ con mới) */}
            {isNew && form.phan_loai_tl === "con" && form.chon_quy_trinh !== "Soát xét" && renderOfficeTagGuide()}

            {/* Các hồ sơ trong lô soát xét — hiển thị trên trang hồ sơ con soát xét đã lưu */}
            {!isNew && isCon && form.chon_quy_trinh === "Soát xét" && doc && childDocs.length > 0 && (
              <div className="bg-white rounded-xl border border-brand-200 shadow-sm p-4">
                <p className="text-sm font-extrabold text-brand-800 mb-2">Các hồ sơ trong lô soát xét</p>
                <div className="space-y-2">
                  {[doc, ...childDocs].map((sib) => {
                    const sibUrl = sib.file_signed_pdf_url || sib.file_signed_office_url || sib.file_goc_url
                    const canOpenSib = canOpenIsoFile(sib.trang_thai, user, sib, userId)
                    const isSelf = sib.id === docId
                    const statusColor = (TRANG_THAI_COLOR as Record<string, string>)[sib.trang_thai] || "bg-slate-100 text-slate-600"
                    return (
                      <div key={sib.id} className={`rounded-lg border px-3 py-2 space-y-1.5 ${isSelf ? "border-brand-300 bg-brand-50/70" : "border-slate-100 bg-slate-50"}`}>
                        <div className="flex items-center gap-2">
                          <FileText size={14} className="shrink-0 text-brand-600" />
                          <div className="min-w-0 flex-1">
                            {isSelf ? (
                              <p className="truncate font-mono text-[11px] font-bold text-slate-800">{sib.ma_tai_lieu}</p>
                            ) : (
                              <Link href={`/dashboard/iso/documents/${sib.id}`} className="truncate block font-mono text-[11px] font-bold text-brand-700 hover:underline">
                                {sib.ma_tai_lieu}
                              </Link>
                            )}
                            <p className="truncate text-[11px] text-slate-500">{sib.ten_tai_lieu}</p>
                          </div>
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${statusColor}`}>
                            {(TRANG_THAI_LABEL as Record<string, string>)[sib.trang_thai] || sib.trang_thai}
                          </span>
                          {sibUrl && !canOpenSib && <ExpiredFileNotice />}
                          {sibUrl && canOpenSib && (
                            <>
                              <button
                                type="button"
                                onClick={() => void openSecureFile(`/api/iso/documents/${sib.id}/file-url?variant=main`)}
                                className="shrink-0 rounded-lg p-1 text-brand-700 hover:bg-brand-100"
                                title="Xem file"
                              >
                                <Eye size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => void openSecureFile(`/api/iso/documents/${sib.id}/file-url?variant=main&download=1`)}
                                className="shrink-0 rounded-lg p-1 text-slate-700 hover:bg-slate-200"
                                title="Tải file"
                              >
                                <Download size={13} />
                              </button>
                            </>
                          )}
                          {isEditable && (
                            <button
                              type="button"
                              onClick={() => isSelf ? fileInputRef.current?.click() : openChildFilePicker(sib.id)}
                              disabled={fileUploading}
                              className="shrink-0 rounded-lg border border-dashed border-brand-300 px-2 py-1 text-[10px] font-bold text-brand-700 hover:border-brand-500 hover:bg-brand-50 disabled:opacity-50"
                            >
                              Thay file
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Các hồ sơ trong bộ — hiển thị trên trang hồ sơ con đã lưu */}
            {!isNew && isCon && form.chon_quy_trinh !== "Soát xét" && siblingDocs.length > 0 && (
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
                <p className="text-sm font-extrabold text-sky-800 mb-2">Các hồ sơ trong bộ này</p>
                <div className="space-y-2">
                  {siblingDocs.map((sib) => {
                    const sibUrl = sib.file_signed_pdf_url || sib.file_signed_office_url || sib.file_goc_url
                    const canOpenSib = canOpenIsoFile(sib.trang_thai, user, sib, userId)
                    const isSelf = sib.id === docId
                    const statusColor = (TRANG_THAI_COLOR as Record<string, string>)[sib.trang_thai] || "bg-slate-100 text-slate-600"
                    return (
                      <div key={sib.id} className={`rounded-lg border px-3 py-2 space-y-1.5 ${isSelf ? "border-sky-300 bg-sky-50" : "border-slate-100 bg-slate-50"}`}>
                        <div className="flex items-center gap-2">
                          <FileText size={14} className="shrink-0 text-sky-600" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-mono text-[11px] font-bold text-slate-800">{sib.ma_tai_lieu}</p>
                            <p className="truncate text-[11px] text-slate-500">{sib.ten_tai_lieu}</p>
                          </div>
                          <span className="shrink-0 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-700">
                            {childTypeLabelMap[sib.loai_tai_lieu || ""] || sib.loai_tai_lieu || "Hồ sơ"}
                          </span>
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${statusColor}`}>
                            {(TRANG_THAI_LABEL as Record<string, string>)[sib.trang_thai] || sib.trang_thai}
                          </span>
                          {sibUrl && !canOpenSib && <ExpiredFileNotice />}
                          {sibUrl && canOpenSib && (
                            <>
                              <button
                                type="button"
                                onClick={() => void openSecureFile(`/api/iso/documents/${sib.id}/file-url?variant=main`)}
                                className="shrink-0 rounded-lg p-1 text-sky-700 hover:bg-sky-100"
                                title="Xem file"
                              >
                                <Eye size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => void openSecureFile(`/api/iso/documents/${sib.id}/file-url?variant=main&download=1`)}
                                className="shrink-0 rounded-lg p-1 text-slate-700 hover:bg-slate-200"
                                title="Tải file"
                              >
                                <Download size={13} />
                              </button>
                            </>
                          )}
                          {isEditable && (
                            <button
                              type="button"
                              onClick={() => isSelf ? fileInputRef.current?.click() : openChildFilePicker(sib.id)}
                              disabled={fileUploading}
                              className="shrink-0 rounded-lg border border-dashed border-sky-300 px-2 py-1 text-[10px] font-bold text-sky-700 hover:border-sky-500 hover:bg-sky-50 disabled:opacity-50"
                            >
                              Thay file
                            </button>
                          )}
                        </div>
                        {isOfficeUrl(sib.file_goc_url) && (
                          <label className={`flex items-center gap-1.5 pl-5 ${canToggleAutoConvert ? "cursor-pointer" : "cursor-default opacity-70"}`}>
                            <input
                              type="checkbox"
                              checked={!!sib.auto_convert_pdf}
                              disabled={!canToggleAutoConvert}
                              className="rounded border-slate-300 text-brand-700 focus:ring-brand-500 disabled:cursor-default"
                              onChange={async (e) => {
                                if (!canToggleAutoConvert) return
                                const val = e.target.checked
                                setSiblingDocs((rows) => rows.map((s) => s.id === sib.id ? { ...s, auto_convert_pdf: val } : s))
                                if (isSelf) setDoc((prev) => prev ? { ...prev, auto_convert_pdf: val } : prev)
                                await supabase.from("iso_documents").update({ auto_convert_pdf: val }).eq("id", sib.id).eq("factory_id", factoryId)
                              }}
                            />
                            <span className="text-[10px] text-slate-600">Tự động chuyển sang PDF sau phê duyệt</span>
                            {!canToggleAutoConvert && sib.auto_convert_pdf && (
                              <span className="text-[10px] font-bold text-brand-700">Đã bật</span>
                            )}
                          </label>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
            {isViewMode && !(isNew && form.phan_loai_tl === "con") && renderMainFileCard()}

            {form.chon_quy_trinh === "Soát xét" && form.phan_loai_tl !== "con" && (isEditable || childDocs.length > 0 || childReviewRows.length > 0 || childDraftRows.length > 0) && (
              <div className="mb-3 space-y-3 rounded-xl border border-brand-200 bg-brand-50/70 p-3">
                <div className="rounded-xl border border-brand-200 bg-white p-4 shadow-sm">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-extrabold text-brand-800">Soát xét hồ sơ hiện có</p>
                      <p className="text-[11px] text-slate-500">Chọn các hồ sơ đang có hiệu lực thuộc tài liệu này và upload phiên bản mới cho từng hồ sơ cần sửa.</p>
                      {!canAddParentReviewChild && (
                        <p className="mt-1 text-[11px] font-medium text-amber-600">Chọn tài liệu đang có hiệu lực trước khi thêm hồ sơ cần soát xét.</p>
                      )}
                    </div>
                    {isEditable && (
                      <button
                        type="button"
                        onClick={addChildReviewRow}
                        disabled={!canAddParentReviewChild}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-bold shadow-sm transition-all ${canAddParentReviewChild ? "border-brand-500 !bg-brand-600 !text-white hover:!bg-brand-700" : "cursor-not-allowed border-slate-300 !bg-slate-200 !text-slate-400 opacity-60"}`}
                      >
                        Thêm hồ sơ
                      </button>
                    )}
                  </div>
                  <div className="space-y-2">
                    {childReviewRows.map((row) => {
                      const reviewFileInputId = `child-review-file-${row.id}`
                      return (
                      <div
                        key={row.id}
                        className="rounded-xl bg-brand-50 p-3 ring-1 ring-brand-100"
                        data-testid="child-review-row"
                        data-row-id={row.id}
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <label className="col-span-2 text-[11px] font-bold text-slate-600">
                            Mã hồ sơ cũ <span className="text-red-500">*</span>
                            <select
                              value={row.old_doc_id}
                              onChange={(e) => applyReviewRowDocument(row.id, e.target.value)}
                              disabled={!isEditable}
                              className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs disabled:bg-slate-50"
                            >
                              <option value="">— Chọn hồ sơ đang có hiệu lực —</option>
                              {parentReviewChildOptions.map((item) => (
                                <option key={item.id} value={item.id}>{item.ma_tai_lieu} — {item.ten_tai_lieu}</option>
                              ))}
                            </select>
                            {parentReviewChildOptions.length === 0 && canAddParentReviewChild && (
                              <span className="mt-1 block text-[10px] text-amber-600">Tài liệu này chưa có hồ sơ có hiệu lực.</span>
                            )}
                          </label>
                          <label className="text-[11px] font-bold text-slate-600">
                            Lần sửa đổi <span className="text-red-500">*</span>
                            <input type="text" value={row.lan_sua_doi} onChange={(e) => updateChildReviewRow(row.id, { lan_sua_doi: e.target.value })} disabled={!isEditable} placeholder="VD: 01 hoặc 01/01" className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono disabled:bg-slate-50" />
                          </label>
                          <label className="text-[11px] font-bold text-slate-600">
                            Đổi mã?
                            <select value={row.doi_ma ? "co" : "khong"} onChange={(e) => updateChildReviewRow(row.id, { doi_ma: e.target.value === "co", ma_tai_lieu_moi: "" })} disabled={!isEditable} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs disabled:bg-slate-50">
                              <option value="khong">Không</option>
                              <option value="co">Có</option>
                            </select>
                          </label>
                          {row.doi_ma && (
                            <label className="col-span-2 text-[11px] font-bold text-slate-600">
                              Mã hồ sơ mới <span className="text-red-500">*</span>
                              <input type="text" value={row.ma_tai_lieu_moi} onChange={(e) => updateChildReviewRow(row.id, { ma_tai_lieu_moi: e.target.value.toUpperCase() })} disabled={!isEditable} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono disabled:bg-slate-50" />
                            </label>
                          )}
                          <label className="col-span-2 text-[11px] font-bold text-slate-600">
                            Tên hồ sơ mới <span className="text-red-500">*</span>
                            <input type="text" value={row.ten_tai_lieu_moi} onChange={(e) => updateChildReviewRow(row.id, { ten_tai_lieu_moi: e.target.value })} disabled={!isEditable} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs disabled:bg-slate-50" />
                          </label>
                          <div className="col-span-2 text-[11px] font-bold text-slate-600">
                            File hồ sơ mới <span className="text-red-500">*</span>
                            <label
                              htmlFor={reviewFileInputId}
                              data-testid="child-review-file-trigger"
                              data-row-id={row.id}
                              className={`mt-1 flex w-full items-center justify-between gap-2 rounded-lg border border-dashed border-brand-300 px-2 py-1.5 text-left text-xs text-brand-700 ${isEditable ? "cursor-pointer hover:border-brand-500" : "cursor-default opacity-70"}`}
                            >
                              <span className="truncate">{row.file_name ? stripFileExtension(row.file_name) : "Chọn file"}</span>
                              <Upload size={13} />
                            </label>
                            {isEditable && (
                              <input
                                id={reviewFileInputId}
                                type="file"
                                accept=".pdf,.docx,.xlsx"
                                className="hidden"
                                data-testid="child-review-file-input"
                                data-row-id={row.id}
                                onChange={(e) => {
                                  const f = e.target.files?.[0]
                                  if (f) void handleReviewRowFileUpload(f, row.id)
                                  e.target.value = ""
                                }}
                              />
                            )}
                          </div>
                        </div>
                        {isEditable && (
                          <button type="button" onClick={() => setChildReviewRows((rows) => rows.filter((item) => item.id !== row.id))} className="mt-2 text-[11px] font-bold text-red-600 hover:text-red-700">
                            Xóa dòng
                          </button>
                        )}
                      </div>
                    )})}
                    {childReviewRows.length === 0 && (
                      <p className="rounded-lg bg-brand-50 px-3 py-2 text-[11px] text-brand-700">Chưa có hồ sơ nào cần soát xét trong đợt này.</p>
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-sky-200 bg-white p-4 shadow-sm">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-extrabold text-sky-800">Thêm hồ sơ mới</p>
                      <p className="text-[11px] text-slate-500">Dùng cho hồ sơ phát sinh mới trong lần soát xét tài liệu hiện tại.</p>
                      {!canAddParentReviewNewChild && (
                        <p className="mt-1 text-[11px] font-medium text-amber-600">Chọn tài liệu và mã đích trước khi thêm hồ sơ mới.</p>
                      )}
                    </div>
                    {isEditable && (
                      <button
                        type="button"
                        onClick={addChildDraftRow}
                        disabled={!canAddParentReviewNewChild}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-bold shadow-sm transition-all ${canAddParentReviewNewChild ? "border-sky-500 !bg-sky-600 !text-white hover:!bg-sky-700" : "cursor-not-allowed border-slate-300 !bg-slate-200 !text-slate-400 opacity-60"}`}
                      >
                        Thêm hồ sơ
                      </button>
                    )}
                  </div>
                  {!isNew && renderSavedChildDocs()}
                  <div className="space-y-2">
                    {childDraftRows.map((row) => {
                      const draftFileInputId = `child-draft-file-${row.id}`
                      return (
                      <div
                        key={row.id}
                        className="rounded-xl bg-white/85 p-2 ring-1 ring-sky-100"
                        data-testid="child-draft-row"
                        data-row-id={row.id}
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <label className="text-[11px] font-bold text-slate-600">
                            Mã hồ sơ
                            <input value={childRecordCode(row)} readOnly className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-[11px] text-slate-700" />
                            {isDuplicateChildDraftCode(row) && (
                              <span className="mt-1 block text-[10px] font-bold text-red-600">Mã này đang trùng trong danh sách</span>
                            )}
                          </label>
                          <label className="text-[11px] font-bold text-slate-600">
                            Loại hồ sơ
                            <select value={row.loai_tai_lieu} onChange={(e) => updateChildDraftRow(row.id, { loai_tai_lieu: e.target.value })} disabled={!isEditable} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs disabled:bg-slate-50">
                              {childTypeOptions.map((type) => <option key={type} value={type}>{type} - {childTypeLabelMap[type]}</option>)}
                            </select>
                          </label>
                          <label className="text-[11px] font-bold text-slate-600">
                            Tên hồ sơ
                            <input value={row.ten_tai_lieu} onChange={(e) => updateChildDraftRow(row.id, { ten_tai_lieu: e.target.value })} disabled={!isEditable} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs disabled:bg-slate-50" />
                          </label>
                          <label className="text-[11px] font-bold text-slate-600">
                            Số hiệu
                            <input type="number" min="1" value={row.so_hieu} onChange={(e) => updateChildDraftRow(row.id, { so_hieu: e.target.value })} disabled={!isEditable} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs disabled:bg-slate-50" />
                          </label>
                          <label className="text-[11px] font-bold text-slate-600">
                            Lần ban hành
                            <input type="text" value={row.lan_ban_hanh} onChange={(e) => updateChildDraftRow(row.id, { lan_ban_hanh: e.target.value })} disabled={!isEditable} placeholder="VD: 00 hoặc 01/01" className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono disabled:bg-slate-50" />
                          </label>
                          <div className="text-[11px] font-bold text-slate-600">
                            File hồ sơ
                            <label
                              htmlFor={draftFileInputId}
                              data-testid="child-draft-file-trigger"
                              data-row-id={row.id}
                              className={`mt-1 flex w-full items-center justify-between gap-2 rounded-lg border border-dashed border-sky-300 px-2 py-1.5 text-left text-xs text-sky-700 ${isEditable ? "cursor-pointer hover:border-sky-500" : "cursor-default opacity-70"}`}
                            >
                              <span className="truncate">{row.file_name ? stripFileExtension(row.file_name) : "Chọn file"}</span>
                              <Upload size={13} />
                            </label>
                            {isEditable && (
                              <input
                                id={draftFileInputId}
                                type="file"
                                accept=".pdf,.docx,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                                className="hidden"
                                data-testid="child-draft-file-input"
                                data-row-id={row.id}
                                onChange={(e) => {
                                  const f = e.target.files?.[0]
                                  if (f) void handleChildRowFileUpload(f, row.id)
                                  e.target.value = ""
                                }}
                              />
                            )}
                          </div>
                          <label className="col-span-2 text-[11px] font-bold text-slate-600">
                            Ghi chú
                            <input value={row.ghi_chu} onChange={(e) => updateChildDraftRow(row.id, { ghi_chu: e.target.value })} disabled={!isEditable} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs disabled:bg-slate-50" />
                          </label>
                        </div>
                        {isEditable && (
                          <button type="button" onClick={() => setChildDraftRows((rows) => rows.filter((item) => item.id !== row.id))} className="mt-2 text-[11px] font-bold text-red-600 hover:text-red-700">
                            Xóa dòng
                          </button>
                        )}
                      </div>
                    )})}
                    {childDraftRows.length === 0 && childDocs.length === 0 && (
                      <p className="rounded-lg bg-white/70 px-3 py-2 text-[11px] text-sky-700">Chưa có hồ sơ mới nào trong đợt soát xét này.</p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Tài liệu soát xét — TH3 (soát xét tài liệu cha/hồ sơ độc lập): hiện SAU File tài liệu */}
            {form.chon_quy_trinh === "Soát xét" && !(isNew && form.phan_loai_tl === "con") && (
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
                <h2 className="text-sm font-extrabold text-slate-700 mb-3">Tài liệu soát xét</h2>
                <div className="space-y-3">
                  <div>
                    <p className="text-xs font-bold text-slate-600 mb-2">Phiếu yêu cầu thay đổi</p>
                    {reviewChangeFileUrl ? (
                      <div className="flex items-center gap-2 p-3 bg-amber-50 rounded-xl">
                        <FileText size={16} className="text-amber-600 shrink-0" />
                        <span className="text-xs text-slate-700 flex-1 truncate">{reviewChangeFileName}</span>
                        {!canOpenThisFile && <ExpiredFileNotice />}
                        {canOpenThisFile && (
                          <button
                            type="button"
                            onClick={isViewMode
                              ? () => { setViewVariant("change_request"); setMobilePane("doc") }
                              : () => void openSecureFile(`/api/iso/documents/${docId}/file-url?variant=change_request`)}
                            title={isViewMode ? "Xem trong khung tài liệu" : "Mở file"}
                            className="shrink-0 p-1 hover:bg-amber-100 rounded-lg"
                          >
                            <Eye size={13} className="text-amber-600" />
                          </button>
                        )}
                      </div>
                    ) : null}
                    {isEditable && (
                      <button
                        type="button"
                        onClick={() => reviewChangeFileInputRef.current?.click()}
                        disabled={fileUploading}
                        className="mt-2 w-full px-3 py-2 border border-dashed border-slate-300 hover:border-amber-400 text-slate-500 hover:text-amber-700 text-xs font-medium rounded-xl transition-all"
                      >
                        {reviewChangeFileUrl ? "Thay file" : "Upload phiếu yêu cầu thay đổi"}
                      </button>
                    )}
                  </div>
                  <div>
                    <p className="text-xs font-bold text-slate-600 mb-2">Đề nghị soát xét</p>
                    {reviewRequestFileUrl ? (
                      <div className="flex items-center gap-2 p-3 bg-sky-50 rounded-xl">
                        <FileText size={16} className="text-sky-600 shrink-0" />
                        <span className="text-xs text-slate-700 flex-1 truncate">{reviewRequestFileName}</span>
                        {!canOpenThisFile && <ExpiredFileNotice />}
                        {canOpenThisFile && (
                          <button
                            type="button"
                            onClick={isViewMode
                              ? () => { setViewVariant("review_request"); setMobilePane("doc") }
                              : () => void openSecureFile(`/api/iso/documents/${docId}/file-url?variant=review_request`)}
                            title={isViewMode ? "Xem trong khung tài liệu" : "Mở file"}
                            className="shrink-0 p-1 hover:bg-sky-100 rounded-lg"
                          >
                            <Eye size={13} className="text-sky-600" />
                          </button>
                        )}
                      </div>
                    ) : null}
                    {isEditable && (
                      <button
                        type="button"
                        onClick={() => reviewRequestFileInputRef.current?.click()}
                        disabled={fileUploading}
                        className="mt-2 w-full px-3 py-2 border border-dashed border-slate-300 hover:border-sky-400 text-slate-500 hover:text-sky-700 text-xs font-medium rounded-xl transition-all"
                      >
                        {reviewRequestFileUrl ? "Thay file" : "Upload đề nghị soát xét"}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
            {/* Hướng dẫn tag cho TH3 */}
            {form.chon_quy_trinh === "Soát xét" && !(isNew && form.phan_loai_tl === "con") && renderOfficeTagGuide()}

            {/* Thông tin hiệu lực — hiển thị ở sidebar khi tạo mới hoặc đang chỉnh sửa */}
            {(isNew || isEditMode) && renderValidityInfoCard()}
          </div>
        </div>

        {/* Quản lý phân phối tài liệu */}
        {!isNew && (doc?.trang_thai === "co_hieu_luc" || doc?.trang_thai === "het_hieu_luc") && factoryId && user?.id && (
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <button
              onClick={() => setShowManagement((prev) => !prev)}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 text-left"
            >
              <span className="flex items-center gap-2 text-sm font-bold text-slate-700">
                <Share2 size={14} className="text-emerald-600" />
                Phân phối & Theo dõi tiếp nhận
              </span>
              <ChevronUp size={14} className={`text-slate-400 transition-transform ${showManagement ? "" : "rotate-180"}`} />
            </button>
            {showManagement && (
              <div className="border-t border-slate-100 p-4">
                <IsoDistributionTab
                  factoryId={factoryId}
                  scope="document"
                  docId={docId}
                  singleItemType="document"
                  canDistribute={canDistribute || doc?.phe_duyet_user_id === user.id}
                  isAdmin={user.role === "admin"}
                  refreshKey={distRefreshKey}
                  onOpenDistribute={() => setShowDistributeModal(true)}
                />
              </div>
            )}
          </div>
        )}

        {/* PIN Modal */}
        {pinModal && (
          <PinDialog
            title={pinModal.label}
            pin={pin}
            onPinChange={(v) => { setPin(v); setPinError("") }}
            error={pinError}
            busy={pinLoading}
            confirmDisabled={!pin}
            onConfirm={() => void handlePinConfirm()}
            onClose={() => { setPinModal(null); setPin(""); setPinError("") }}
          />
        )}

        {/* Từ chối (xem xét / phê duyệt / trả về Nháp) — không PIN, lý do bắt buộc; hộp lý do dùng chung:
            Enter gửi, Shift+Enter xuống dòng (2026-12-06). Tên nút ISO thống nhất "Từ chối". */}
        {returnModal && (
          <ReasonConfirmDialog
            title={returnModal.label}
            points={[
              "Tài liệu (cả bộ hồ sơ kèm theo) bị từ chối và quay về bước trước để xử lý lại.",
            ]}
            reasonLabel="Lý do từ chối"
            reasonPlaceholder="Nhập lý do để người soạn thảo biết cần sửa gì..."
            confirmLabel="Từ chối"
            busy={returnBusy}
            error={returnError}
            onConfirm={(reason) => void handleReturnConfirm(reason)}
            onCancel={() => { if (!returnBusy) { setReturnModal(null); setLyDoTraVe(""); setReturnError("") } }}
          />
        )}
      </div>

      {/* Modal phân phối */}
      {showDistributeModal && factoryId && user?.id && (
        <DistributionModal
          factoryId={factoryId}
          userId={user.id}
          initialDocIds={isNew ? [] : [docId]}
          formTitle={doc?.ten_tai_lieu || undefined}
          formCode={doc?.ma_tai_lieu || undefined}
          onClose={() => setShowDistributeModal(false)}
          onSuccess={() => {
            setDistRefreshKey((k) => k + 1)
            setShowManagement(true)
          }}
        />
      )}

      {/* Nút ký chính nổi ở đáy trên mobile — đặt CUỐI trang: phần đệm h-16 của nó chỉ được nằm sau nội dung (2026-12-06). */}
      {isViewMode && doc && <MobileSignBar action={isoPrimary} danger={pickReturnAction(isoDanger)} />}

      {/* Modal Ký duyệt tập trung (Xem xét & Phê duyệt) */}
      {batchSignModal?.open && doc && factoryId && user && (
        <IsoBatchSignModal
          open={batchSignModal.open}
          onClose={() => setBatchSignModal(null)}
          doc={doc}
          childDocs={childDocs}
          action={batchSignModal.action}
          factoryId={factoryId}
          currentUser={user}
          initialSignAs={signAs}
          onTransitionSuccess={handleBatchTransitionSuccess}
          onReturn={
            batchSignModal.action === "gui_phe_duyet"
              ? () => { setReturnModal({ action: "khong_xem_xet", label: "Từ chối xem xét" }); setLyDoTraVe(""); setReturnError("") }
              : batchSignModal.action === "phe_duyet"
                ? () => { setReturnModal({ action: "tu_choi_phe_duyet", label: "Từ chối phê duyệt" }); setLyDoTraVe(""); setReturnError("") }
                : batchSignModal.action === "gui_lai_phe_duyet"
                  ? () => { setReturnModal({ action: "tra_ve_nhap", label: "Từ chối — trả về Nháp" }); setLyDoTraVe(""); setReturnError("") }
                  : undefined
          }
        />
      )}
    </IsoShell>
  )
}
