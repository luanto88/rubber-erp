"use client"

import { Fragment, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import {
  AlertTriangle, Ban, BarChart3, Bell, CalendarClock, Download, FileCheck2, FilePen, History, ImagePlus, Images, Info, Loader2, Lock, PackageCheck,
  Pencil, PenTool, Printer, RotateCcw, Send, ShoppingCart, Workflow, CheckCircle2,
} from "lucide-react"
import { ReasonConfirmDialog } from "@/app/dashboard/_components/reason-confirm-dialog"
import { getActiveFactoryId, hydrateActiveSession, type SessionUser } from "@/lib/auth"
import { authFetch } from "@/lib/auth-fetch"
import { buildStorageDownloadUrl, safeDownloadFileName } from "@/lib/storage-download"
import { PageHeaderBanner } from "@/app/dashboard/_components/page-header-banner"
import { ModalShell } from "@/app/dashboard/_components/modal-shell"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { openSecureFile } from "@/app/dashboard/_components/secure-file-open"
import { moduleThemeClass } from "@/app/dashboard/_components/doc-ui/module-theme"
import { DetailPageHeader, HeaderButton } from "@/app/dashboard/_components/doc-ui/detail-page-header"
import { DetailSplitLayout } from "@/app/dashboard/_components/doc-ui/detail-split-layout"
import { pickReturnAction } from "@/app/dashboard/_components/doc-ui/mobile-sign-bar"
import { DocViewer } from "@/app/dashboard/_components/doc-ui/doc-viewer"
import { HeaderQr } from "@/app/dashboard/_components/doc-ui/header-qr"
import { InspectorCard, MetaList, MetaRow, StatusSummaryBar } from "@/app/dashboard/_components/doc-ui/inspector-card"
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs"
import { SignActionBox, type SignAction } from "@/app/dashboard/_components/doc-ui/sign-action-box"
import { TimelineProgress, TimelineSteps, type TimelineStepItem } from "@/app/dashboard/_components/doc-ui/timeline-steps"
import { useIsDesktop } from "@/app/dashboard/_components/doc-ui/use-is-desktop"
import {
  formatMoney, formatQty, formatSoPhieuFull, fundingNoteText, isPurchaseActive, PURCHASE_SIGN_ORDER,
  insightWarnings, purchaseUrgency, PURCHASE_REQUEST_KIND_LABEL, type PurchaseSignRole,
} from "@/lib/purchase/types"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { GiaCongIcon } from "../_components/gia-cong-icon"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { PurchaseForm } from "../_components/purchase-form"
import {
  buildPurchaseDraftPdfBytes, fetchPurchaseDetail, readJson, savePurchaseApprovers, submitPurchaseForSigning, updateLineImages, type PurchaseDetail,
} from "../_components/purchase-client"
import { PurchaseApproverModal } from "../_components/purchase-approver-modal"
import { ImageLightbox, PurchaseImagePicker } from "../_components/purchase-image-picker"
import { PurchaseInsightPanel } from "../_components/purchase-insight-panel"
import { LineAllocationBlock } from "../_components/line-allocation"
import { useSigningReturn } from "@/app/dashboard/_components/use-signing-return"
import { AdjustModal, ClosePurchaseModal, CompleteServiceModal, PurchaseFulfillmentPanel, ReceiveModal, type AdjustPrefill } from "../_components/purchase-fulfillment"

type FulfillStep = "receive" | "service"

const LOG_LABEL: Record<string, string> = {
  hoan_tat_phong_ban: "Hoàn tất (phòng ban chi trả)",
  mo_lai_phong_ban: "Mở lại về Nháp",
  tao: "Tạo phiếu",
  gui_ky: "Gửi ký duyệt",
  gui_lai: "Gửi ký lại sau khi sửa",
  tra_ve: "Bị trả về",
  da_duyet: "Đã duyệt xong",
  huy: "Huỷ phiếu",
  nhap_kho: "Ghi nhận mua / nhập kho",
  hoan_thanh_dich_vu: "Xác nhận hoàn thành dịch vụ",
  lap_dieu_chinh: "Lập phiếu điều chỉnh",
  tao_dieu_chinh: "Tạo phiếu điều chỉnh",
  dieu_chinh_duyet: "Phiếu điều chỉnh đã duyệt",
  dong: "Đóng phiếu",
  cap_nhat_anh: "Cập nhật ảnh dòng vật tư",
  tao_tu_bao_tri: "Lập từ biên bản bảo trì",
  cap_nhat_tu_bao_tri: "Cập nhật theo biên bản bảo trì",
  nhan_xu_ly: "Nhận xử lý phiếu từ biên bản bảo trì",
  chon_nguoi_ky: "Chọn người ký (Giám đốc, Kế toán)",
  sua_gia: "Sửa giá thực tế",
  huy_hoan_thanh_dich_vu: "Huỷ xác nhận hoàn thành dịch vụ",
}

function fmtDateTime(iso: string | null | undefined) {
  if (!iso) return ""
  return new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour12: false })
}

function fmtDate(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-")
  return `${d}/${m}/${y}`
}

function fulfillStepsOf(detail: PurchaseDetail): FulfillStep[] {
  const steps: FulfillStep[] = []
  if (detail.perms.canReceive) steps.push("receive")
  if (detail.perms.canCompleteService) steps.push("service")
  return steps
}

function PurchaseDetailInner() {
  const router = useRouter()
  const params = useParams<{ id: string }>()
  const searchParams = useSearchParams()
  const id = params.id
  const [user, setUser] = useState<SessionUser | null>(null)
  const [factoryId, setFactoryId] = useState<string | null>(null)
  const [detail, setDetail] = useState<PurchaseDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  /** Màn hình chờ khóa toàn màn trong lúc tạo hồ sơ ký & chuyển trang (tránh thao tác nhầm trên phiếu cũ). */
  const [redirectNotice, setRedirectNotice] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(searchParams.get("submitError"))
  const [cancelOpen, setCancelOpen] = useState(false)
  // 20261243 — phiếu phòng ban chi trả: hộp xác nhận Hoàn tất / Mở lại.
  const [deptAction, setDeptAction] = useState<"complete" | "reopen" | null>(null)
  // Panel chọn Giám đốc / Kế toán khi gửi ký (phiếu thiếu người ký hoặc đang nhận xử lý).
  const [approverOpen, setApproverOpen] = useState(false)
  const [approverError, setApproverError] = useState<string | null>(null)
  const [cancelReason, setCancelReason] = useState("")
  // Ghi nhận mua & hoàn thành: 1 hành động duy nhất, chạy tuần tự Bước nhập kho → Bước hoàn thành gia công.
  const [wizard, setWizard] = useState<{ steps: FulfillStep[]; idx: number; msgs: string[] } | null>(null)
  const receiveOpen = wizard?.steps[wizard.idx] === "receive"
  const serviceOpen = wizard?.steps[wizard.idx] === "service"
  const [adjustOpen, setAdjustOpen] = useState(false)
  const [adjustPrefill, setAdjustPrefill] = useState<AdjustPrefill | null>(null)
  const [closeOpen, setCloseOpen] = useState(false)
  const [notice, setNotice] = useState<ReactNode>(null)
  const [lightbox, setLightbox] = useState<string | null>(null)
  // Sửa ảnh 1 dòng: id dòng + danh sách ảnh đang chỉnh.
  const [imageEdit, setImageEdit] = useState<{ lineId: string; label: string; urls: string[]; readOnly: boolean } | null>(null)
  const [imageSaving, setImageSaving] = useState(false)
  // Dòng đang mở panel "Bằng chứng" (số liệu tồn kho chụp lúc gửi ký).
  const [openInsight, setOpenInsight] = useState<Record<string, boolean>>({})
  const [imageError, setImageError] = useState<string | null>(null)
  // Bố cục 70/30 (rule 29 mục C).
  const isDesktop = useIsDesktop()
  const [mobileTab, setMobileTab] = useState<"doc" | "info">("info")
  const [docTab, setDocTab] = useState<"file" | "content">("file")
  const [origin, setOrigin] = useState("")

  useEffect(() => {
    if (typeof window !== "undefined") {
      setOrigin(window.location.origin)
    }
  }, [])

  useEffect(() => {
    const bootstrap = async () => {
      const { user: u } = await hydrateActiveSession()
      if (!u) { setLoading(false); return }
      setUser(u)
      setFactoryId(await getActiveFactoryId())
    }
    void bootstrap()
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setDetail(await fetchPurchaseDetail(id))
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không tải được phiếu")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    if (user) void load()
  }, [user, load])

  const startFulfill = () => {
    if (!detail) return
    const steps = fulfillStepsOf(detail)
    if (!steps.length) return
    setNotice(null)
    setWizard({ steps, idx: 0, msgs: [] })
  }

  // Từ nút "Ghi nhận nhập kho / Xác nhận gia công" ở danh sách (?fulfill=1): tự mở trình ghi nhận 1 lần
  // sau khi tải xong phiếu (quyền theo perms của server), rồi bỏ tham số khỏi URL để F5 không mở lại.
  const fulfillAutoDone = useRef(false)
  useEffect(() => {
    if (fulfillAutoDone.current || !detail || searchParams.get("fulfill") !== "1") return
    fulfillAutoDone.current = true
    const steps = fulfillStepsOf(detail)
    if (steps.length) {
      setNotice(null)
      setWizard({ steps, idx: 0, msgs: [] })
    } else {
      setActionError("Phiếu không còn phần nào để bạn ghi nhận mua / xác nhận gia công.")
    }
    router.replace(`/dashboard/purchase/${id}`, { scroll: false })
  }, [detail, searchParams, router, id])

  /** Xong 1 bước: nạp lại phiếu, mở bước kế (nếu vẫn còn việc), hết bước thì báo kết quả. */
  const handleStepDone = async (msg: string) => {
    if (!wizard) return
    const msgs = [...wizard.msgs, msg]
    let fresh: PurchaseDetail | null = null
    try {
      fresh = await fetchPurchaseDetail(id)
      setDetail(fresh)
    } catch {
      void load()
    }
    let next = wizard.idx + 1
    while (next < wizard.steps.length && fresh) {
      const st = wizard.steps[next]
      if ((st === "receive" && fresh.perms.canReceive) || (st === "service" && fresh.perms.canCompleteService)) break
      next++
    }
    if (fresh && next < wizard.steps.length) {
      setWizard({ steps: wizard.steps, idx: next, msgs })
      return
    }
    setWizard(null)
    const stillOpen = !!fresh && (fresh.perms.canReceive || fresh.perms.canCompleteService)
    const src = fresh?.maintenanceSource
    setNotice(
      <>
        {msgs.join(" ")}
        {stillOpen && " Phiếu vẫn còn phần chưa nhập kho / chưa hoàn thành — bấm lại “Ghi nhận mua & hoàn thành” khi có hàng."}
        {!stillOpen && src && (
          <>
            {" "}Bây giờ bạn có thể quay lại biên bản số{" "}
            <Link href={`/dashboard/maintenance/records/${src.id}`} className="font-bold underline">{src.maBb || "(chưa có mã)"}</Link>
            {" "}để gửi phê duyệt.
          </>
        )}
      </>,
    )
  }

  const existing = useMemo(
    () => (detail ? { request: detail.request, lines: detail.lines, lineRecords: detail.lineRecords } : null),
    [detail],
  )

  /** `fresh`: dữ liệu vừa tải lại (sau khi Lưu) — không đọc `detail` cũ của closure. */
  const handleSubmit = async (opts?: { skipPanel?: boolean; fresh?: PurchaseDetail }) => {
    if (!factoryId) return
    // Thiếu Giám đốc/Kế toán (luôn đúng với phiếu lập từ biên bản bảo trì) hoặc người trong nhóm phụ trách
    // biên bản gửi ký (sẽ chiếm quyền người đề nghị) → mở panel chọn người ký.
    const d = opts?.fresh ?? detail
    const r = d?.request
    const needPanel = !!r && (!r.giam_doc_user_id || !r.ke_toan_user_id || !!d?.perms.claimOnSubmit)
    if (needPanel && !opts?.skipPanel) {
      setApproverError(null)
      setActionError(null)
      setApproverOpen(true)
      return
    }
    setBusy(true)
    setActionError(null)
    setRedirectNotice("Đang tạo hồ sơ ký số...")
    try {
      const yeuCauId = await submitPurchaseForSigning(id, factoryId)
      setRedirectNotice("Đang chuyển sang màn hình ký số...")
      router.push(`/dashboard/ky/${yeuCauId}`)
    } catch (err) {
      setRedirectNotice(null)
      setBusy(false)
      setActionError(err instanceof Error ? err.message : "Không gửi ký được")
    }
  }

  const handleApproverConfirm = async (giamDocId: string, keToanId: string) => {
    if (!factoryId) return
    setBusy(true)
    setApproverError(null)
    try {
      await savePurchaseApprovers(id, giamDocId, keToanId)
    } catch (err) {
      setApproverError(err instanceof Error ? err.message : "Không lưu được người ký")
      setBusy(false)
      return
    }
    setRedirectNotice("Đang tạo hồ sơ ký số...")
    try {
      const yeuCauId = await submitPurchaseForSigning(id, factoryId)
      setRedirectNotice("Đang chuyển sang màn hình ký số...")
      router.push(`/dashboard/ky/${yeuCauId}`)
    } catch (err) {
      // Người ký đã lưu — đóng panel, tải lại phiếu, báo lỗi gửi ký ở trang chi tiết.
      setRedirectNotice(null)
      setApproverOpen(false)
      setBusy(false)
      setActionError(err instanceof Error ? err.message : "Không gửi ký được")
      void load()
    }
  }

  const handleAdjustmentCreated = async (adjId: string) => {
    // Khóa toàn màn hình TRƯỚC khi đóng modal — giữ màn chờ cho tới khi trang mới tải xong (không lóe về phiếu gốc).
    setRedirectNotice("Đã tạo phiếu điều chỉnh — đang khởi tạo hồ sơ ký số...")
    setAdjustOpen(false)
    if (!factoryId) {
      setRedirectNotice("Đang chuyển sang phiếu điều chỉnh...")
      router.push(`/dashboard/purchase/${adjId}`)
      return
    }
    try {
      const yeuCauId = await submitPurchaseForSigning(adjId, factoryId)
      setRedirectNotice("Đang chuyển sang màn hình ký số...")
      router.push(`/dashboard/ky/${yeuCauId}`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Không gửi ký được"
      setRedirectNotice("Đang chuyển sang phiếu điều chỉnh...")
      router.push(`/dashboard/purchase/${adjId}?submitError=${encodeURIComponent(msg)}`)
    }
  }

  const handleSaveImages = async () => {
    if (!imageEdit) return
    setImageSaving(true)
    setImageError(null)
    try {
      await updateLineImages(id, imageEdit.lineId, imageEdit.urls)
      setImageEdit(null)
      void load()
    } catch (err) {
      setImageError(err instanceof Error ? err.message : "Không lưu được ảnh")
    } finally {
      setImageSaving(false)
    }
  }

  const handleCancel = async () => {
    if (!cancelReason.trim()) return
    setBusy(true)
    setActionError(null)
    try {
      await readJson(await authFetch(`/api/purchase/requests/${id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lyDo: cancelReason.trim() }),
      }))
      setCancelOpen(false)
      setCancelReason("")
      void load()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Không huỷ được phiếu")
    } finally {
      setBusy(false)
    }
  }

  // GĐ7: "Trả về" ngay ở trang chi tiết.
  const signingReturn = useSigningReturn({
    yeuCauId: detail?.request.trang_thai === "cho_ky" ? detail.request.yeu_cau_ky_id : null,
    userId: user?.id,
    onReturned: () => void load(),
  })

  if (loading && !detail) {
    return <div className="p-12 text-center text-slate-400"><Loader2 className="mx-auto animate-spin mb-2" />Đang tải phiếu...</div>
  }
  if (error || !detail) {
    return (
      <div className="p-12 text-center">
        <AlertTriangle className="mx-auto mb-2 text-red-500" />
        <p className="font-bold text-red-600">{error || "Không tìm thấy phiếu"}</p>
        <Link href="/dashboard" className="inline-block mt-3 text-sm text-teal-700 underline">Về Dashboard</Link>
      </div>
    )
  }

  const req = detail.request
  const soPhieu = formatSoPhieuFull(req.so, req.nam, req.nguon_chi)
  const isDept = !!detail.perms.isDeptFunded
  const signerByThuTu = new Map(detail.signers.map((s) => [s.thuTu, s]))
  const pending = detail.signers.filter((s) => s.trangThai !== "da_ky").sort((a, b) => a.thuTu - b.thuTu)
  const myTurn = req.trang_thai === "cho_ky" && !!pending[0] && pending.filter((s) => s.thuTu === pending[0].thuTu).some((s) => s.userId === user?.id)
  const assigned: Record<PurchaseSignRole, string | null> = {
    nguoi_de_nghi: req.nguoi_de_nghi_id,
    giam_doc: req.giam_doc_user_id,
    ke_toan: req.ke_toan_user_id,
  }
  const isAdjustment = req.loai === "dieu_chinh"
  const urgency = isPurchaseActive(req.trang_thai) ? purchaseUrgency(req.ngay_can_hang, getFactoryTodayISO()) : null
  const fileName = safeDownloadFileName(`${isAdjustment ? "Phiếu điều chỉnh" : "Phiếu đề nghị mua"} ${soPhieu.replace("/", "-")}`, "pdf")

  if (editing) {
    return (
      <div className="space-y-4">
        <PageHeaderBanner title={`Sửa phiếu ${soPhieu}`} subtitle="Sửa xong bấm Lưu & gửi ký để gửi lại" theme="teal" icon={detail?.requestKind === "gia_cong" ? GiaCongIcon : ShoppingCart} />
        {factoryId && user && existing && (
          <PurchaseForm
            factoryId={factoryId}
            userId={user.id}
            existing={existing}
            mode={detail?.requestKind === "gia_cong" ? "gia_cong" : undefined}
            onCancel={() => setEditing(false)}
            onSaved={async (_id, submitAfter) => {
              // Tải lại TRƯỚC khi đóng form để nút "Gửi ký" / panel không đọc người ký cũ.
              let fresh: PurchaseDetail | null = null
              try {
                fresh = await fetchPurchaseDetail(id)
                setDetail(fresh)
              } catch {
                void load()
              }
              setEditing(false)
              if (!submitAfter || !fresh) return
              // Form đã bắt buộc chọn Giám đốc/Kế toán → gửi thẳng; riêng nhóm phụ trách biên bản (chưa đứng
              // tên đề nghị) phải qua panel để PATCH approvers chuyển người đề nghị rồi mới gửi.
              await handleSubmit({ skipPanel: !fresh.perms.claimOnSubmit, fresh })
            }}
          />
        )}
      </div>
    )
  }

  const docLabel = isAdjustment ? "Phiếu điều chỉnh" : "Phiếu đề nghị mua"
  const nguoiDeNghiTen = req.nguoi_de_nghi_ten || detail.names[req.nguoi_de_nghi_id] || ""
  const lapBoiId = (req as { lap_boi_id?: string | null }).lap_boi_id || null
  const lapBoiTen = lapBoiId ? detail.names[lapBoiId] || "" : ""
  const hasSignedFile = !!(detail.fileHienTai && req.yeu_cau_ky_id)
  // Bản PDF: Luôn cho phép hiển thị bản xem trước PDF qua buildPurchaseDraftPdfBytes khi chưa có file ký (Rule 29)
  // Phiếu phòng ban chi trả không dựng PDF (người dùng chốt 2026-12-05) — chỉ hiển thị dòng.
  const hasDraft = !isDept && !hasSignedFile && detail.lines.length > 0 && !!factoryId
  const effectiveDocTab: "file" | "content" = hasSignedFile || hasDraft ? docTab : "content"
  const anyModalOpen = receiveOpen || serviceOpen || adjustOpen || closeOpen || cancelOpen || approverOpen || !!imageEdit
  const viewerActive = (isDesktop || mobileTab === "doc") && !anyModalOpen
  const viewFileName = `${docLabel} ${soPhieu.replace("/", "-")}`
  const openSignedFile = () => {
    if (!req.yeu_cau_ky_id) return
    void openSecureFile(`/api/signing/requests/${req.yeu_cau_ky_id}/file-url?view=1&name=${encodeURIComponent(viewFileName)}`).then((r) => {
      if (!r.ok) setActionError(r.error)
    })
  }
  const handlePrintDraft = async () => {
    if (!factoryId) return
    try {
      const bytes = await buildPurchaseDraftPdfBytes(detail, factoryId)
      const blob = new Blob([bytes as unknown as BlobPart], { type: "application/pdf" })
      const blobUrl = URL.createObjectURL(blob)
      window.open(blobUrl, "_blank")
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Không tạo được bản in PDF")
    }
  }

  const runDeptAction = async (action: "complete" | "reopen", lyDo: string) => {
    setBusy(true)
    setActionError(null)
    try {
      await readJson(await authFetch(`/api/purchase/requests/${id}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, lyDo }),
      }))
      setDeptAction(null)
      await load()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Không thực hiện được")
      setDeptAction(null)
    } finally {
      setBusy(false)
    }
  }

  const bannersNode = (
    <>
      {isDept && (
        <div className="rounded-xl bg-violet-50 border border-violet-200 px-4 py-3 text-sm text-violet-900">
          <b>Phiếu do {req.nguon_chi} chi trả</b> — không ký số, không nhập kho, không có bản PDF. Lập xong bấm “Hoàn tất”; phiếu
          hoàn tất được dùng cho biên bản bảo trì gắn kèm và đưa vào thống kê theo nguồn chi.
        </div>
      )}
      {!!detail.fundingNotes?.length && (
        <div className="rounded-xl bg-violet-50 border border-violet-200 px-4 py-3 text-sm text-violet-900 space-y-1">
          {detail.fundingNotes.map((n) => <p key={n.nguonChi}>{fundingNoteText(n)}</p>)}
        </div>
      )}
      {detail.maintenanceSource && (
        <div className="rounded-xl bg-orange-50 border border-orange-200 px-4 py-3 text-sm text-orange-900">
          <b>Lập từ biên bản bảo trì</b>{" "}
          <Link href={`/dashboard/maintenance/records/${detail.maintenanceSource.id}`} className="font-bold underline">{detail.maintenanceSource.maBb || "(chưa có mã)"}</Link>
          {" "}— vật tư mua ngoài nhập vào kho mặc định của từng vật tư; biên bản chỉ gửi ký được khi kho đó đủ hàng (dịch vụ gia công: khi đã xác nhận hoàn thành).
          {detail.perms.claimOnSubmit && ` Bạn thuộc nhóm phụ trách biên bản: sửa và gửi ký trực tiếp được. Người gửi ký sẽ là người đề nghị (ký bước 1, ghi nhận mua) — sau đó chỉ người đó thao tác, trừ khi phiếu bị trả về.`}
          {detail.perms.canTakeOver && " Bấm “Nhận xử lý” để kiểm giá, sửa phiếu — bạn sẽ là người đề nghị, rồi mới gửi ký."}
          {detail.perms.needsBuyer && " Bạn đang tạm đứng tên người đề nghị nhưng chưa có quyền lập đề nghị mua — người phụ trách mua hàng (có quyền này) sẽ mở phiếu, kiểm giá, bấm “Nhận xử lý” và gửi ký."}
        </div>
      )}
      {isAdjustment && (
        <div className="rounded-xl bg-sky-50 border border-sky-200 px-4 py-3 text-sm text-sky-900">
          <b>Phiếu điều chỉnh</b>{detail.parent && <> của phiếu <Link href={`/dashboard/purchase/${detail.parent.id}`} className="font-bold underline">{formatSoPhieuFull(detail.parent.so, detail.parent.nam)}</Link></>}.
          {" "}Lý do: {req.ly_do_dieu_chinh}.
          {req.trang_thai === "hoan_tat" ? " Đã duyệt — thông số mới đã áp dụng cho phiếu gốc." : " Duyệt xong mới nhập kho theo thông số mới."}
          {req.trang_thai === "tra_ve" && " Phiếu điều chỉnh không sửa được — huỷ rồi lập phiếu điều chỉnh mới nếu cần đổi nội dung."}
        </div>
      )}
      {urgency && (
        <div className={`flex flex-wrap items-center gap-2 rounded-xl px-4 py-3 text-sm ${urgency.level === "qua_han" || urgency.level === "gap" ? "bg-red-50 border border-red-200 text-red-800" : urgency.level === "sap" ? "bg-amber-50 border border-amber-200 text-amber-800" : "bg-slate-50 border border-slate-200 text-slate-700"}`}>
          <CalendarClock size={16} className="shrink-0" />
          <span>Cần hàng sớm nhất: <b>{fmtDate(req.ngay_can_hang as string)}</b></span>
          <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${urgency.className}`}>{urgency.label}</span>
        </div>
      )}
      {notice && <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm font-semibold text-emerald-800">{notice}</div>}
      {detail.pendingAdjustmentId && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800">
          Đang có <Link href={`/dashboard/purchase/${detail.pendingAdjustmentId}`} className="font-bold underline">phiếu điều chỉnh chưa duyệt</Link> — các dòng liên quan tạm khoá nhập kho.
        </div>
      )}
      {req.trang_thai === "tra_ve" && detail.traVeLyDo && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-800">
          <b>Phiếu bị trả về:</b> {detail.traVeLyDo}.{" "}
          {isAdjustment
            ? "Phiếu điều chỉnh không sửa trực tiếp được — bấm Huỷ phiếu rồi quay lại phiếu gốc lập phiếu điều chỉnh mới."
            : "Người đề nghị sửa lại rồi gửi ký lại."}
        </div>
      )}
      {req.trang_thai === "huy" && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">
          <b>Đã huỷ</b> lúc {fmtDateTime(req.huy_luc)}{detail.request.huy_boi ? ` bởi ${detail.names[detail.request.huy_boi] || ""}` : ""}. Lý do: {req.ly_do_huy}. Số phiếu vẫn được giữ.
        </div>
      )}
      {actionError && <div className="whitespace-pre-line rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm font-semibold text-red-700">{actionError}</div>}
    </>
  )

  const contentNode = (
    <div className="space-y-4">
        {/* Bảng vật tư */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-slate-700">Nội dung đề nghị</h3>
            <span className="text-sm font-extrabold text-slate-800">{formatMoney(req.tong_tien, req.loai_tien)} {req.loai_tien}</span>
          </div>
          <ResponsiveTableWrapper className="rounded-none border-0 shadow-none">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-2 py-2 text-left">#</th>
                  <th className="px-2 py-2 text-left">Vật tư</th>
                  <th className="px-2 py-2 text-right">SL</th>
                  <th className="px-2 py-2 text-right">Đơn giá</th>
                  <th className="px-2 py-2 text-right">Thành tiền</th>
                  <th className="px-2 py-2 text-left">{isAdjustment ? "Trước điều chỉnh / Ghi chú" : "Mục đích / Ghi chú"}</th>
                  <th className="px-2 py-2 text-center w-12">Ảnh</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  const splitTotals = new Map<string, number>()
                  if (isAdjustment) {
                    for (const row of detail.lines) {
                      if (row.parent_line_id) splitTotals.set(row.parent_line_id, (splitTotals.get(row.parent_line_id) || 0) + 1)
                    }
                  }
                  const splitCursor = new Map<string, number>()
                  return detail.lines.map((l, i) => {
                  const splitTotal = isAdjustment && l.parent_line_id ? splitTotals.get(l.parent_line_id) || 0 : 0
                  const splitIdx = splitTotal > 1 && l.parent_line_id ? (splitCursor.get(l.parent_line_id) || 0) + 1 : 0
                  if (splitTotal > 1 && l.parent_line_id) splitCursor.set(l.parent_line_id, splitIdx)
                  const lech = l.lech_gia_pct !== null && Math.abs(Number(l.lech_gia_pct)) > 10
                  const snap = l.insight_snapshot || null
                  const warnCount = snap ? insightWarnings(snap).length : 0
                  const insightOpen = !!openInsight[l.id]
                  return (
                    <Fragment key={l.id}>
                    <tr className="border-t border-slate-100 align-top">
                      <td className="px-2 py-2 text-slate-500">{i + 1}</td>
                      <td className="px-2 py-2">
                        <p className="font-semibold text-slate-800">
                          {l.item_name}
                          {l.item_id && detail.serviceItemIds?.includes(l.item_id) && (
                            <StatusBadge tone="accent" label="Dịch vụ" size="xs" className="ml-1.5" />
                          )}
                          {splitTotal > 1 && (
                            <span className="ml-1.5 inline-block rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-700">
                              Tách dòng ({splitIdx}/{splitTotal})
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-slate-500 font-mono">{l.current_item_code || l.item_code} · {l.unit}</p>
                        {l.item_code && l.current_item_code && l.item_code !== l.current_item_code && (
                          <p className="text-[11px] text-slate-400">Mã lúc lập phiếu: <span className="font-mono">{l.item_code}</span></p>
                        )}
                        {l.la_vat_tu_moi && <span className="inline-block mt-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-violet-100 text-violet-700">Vật tư mới</span>}
                        {l.maintenance_record_id && l.maintenance_record_id !== req.maintenance_record_id && (
                          <Link href={`/dashboard/maintenance/records/${l.maintenance_record_id}`} className="block mt-0.5 text-[11px] font-semibold text-brand-700 hover:underline">
                            Cho biên bản {detail.lineRecords?.[l.maintenance_record_id] || "(chưa có mã)"}
                          </Link>
                        )}
                        {!isAdjustment && !l.maintenance_record_id && (() => {
                          const eff =
                            detail.effectiveLines.find((e) => e.root_line_id === l.id && e.item_id === l.item_id)
                            || detail.effectiveLines.find((e) => e.root_line_id === l.id)
                          const allocs = (detail.allocations || []).filter((a) => a.lineId === l.id)
                          if (!eff || (!allocs.length && !detail.perms.canAllocate)) return null
                          return (
                            <LineAllocationBlock
                              lineId={l.id}
                              itemId={eff.item_id}
                              itemName={eff.item_name || l.item_name}
                              unit={eff.unit || l.unit}
                              capacity={req.trang_thai === "dong" ? Number(eff.received) || 0 : Number(eff.so_luong) || 0}
                              allocations={allocs}
                              canAllocate={!!detail.perms.canAllocate}
                              onChanged={() => void load()}
                            />
                          )
                        })()}
                        {req.trang_thai !== "nhap" && (
                          <button
                            type="button"
                            onClick={() => setOpenInsight((prev) => ({ ...prev, [l.id]: !prev[l.id] }))}
                            aria-expanded={insightOpen}
                            className={`mt-1 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-bold ${
                              warnCount > 0 ? "bg-red-50 text-red-700 hover:bg-red-100" : "bg-sky-50 text-sky-700 hover:bg-sky-100"
                            }`}
                            title="Tồn kho, tiêu hao, lần mua trước — số liệu lúc gửi ký"
                          >
                            <BarChart3 size={12} /> Bằng chứng{warnCount > 0 ? ` · ${warnCount} cảnh báo` : ""}
                          </button>
                        )}
                        {(l.mua_tai || l.ngay_co_hang || l.ngay_can_hang) && (
                          <p className="mt-1 text-[11px] text-slate-500 leading-snug">
                            {[
                              l.mua_tai && `Mua tại: ${l.mua_tai}`,
                              l.ngay_co_hang && `Có hàng: ${fmtDate(l.ngay_co_hang)}`,
                              l.ngay_can_hang && `Cần hàng: ${fmtDate(l.ngay_can_hang)}`,
                            ].filter(Boolean).join(" · ")}
                          </p>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right whitespace-nowrap">{formatQty(l.so_luong)}</td>
                      <td className="px-2 py-2 text-right whitespace-nowrap">
                        {formatMoney(l.don_gia, req.loai_tien)}
                        {lech && (
                          <p className="text-[11px] text-red-600 font-semibold">{Number(l.lech_gia_pct) > 0 ? "+" : ""}{Number(l.lech_gia_pct).toFixed(0)}% so với gợi ý</p>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right font-semibold whitespace-nowrap">{formatMoney(l.thanh_tien, req.loai_tien)}</td>
                      <td className="px-2 py-2 text-xs text-slate-600">
                        {isAdjustment && (
                          <p className="text-slate-500">
                            Trước: {splitTotal > 1 || (l.truoc_item_code || "") !== (l.item_code || "") ? `${l.truoc_item_code || ""} ${l.truoc_item_name || ""} · `.trim() + " " : ""}
                            SL {formatQty(l.truoc_so_luong)} · giá {formatMoney(l.truoc_don_gia, req.loai_tien)}
                          </p>
                        )}
                        {l.muc_dich}
                        {l.ghi_chu && <p className="text-slate-500">{l.ghi_chu}</p>}
                        {lech && l.ly_do_lech_gia && <p className="text-red-600">Lý do lệch giá: {l.ly_do_lech_gia}</p>}
                      </td>
                      <td className="px-2 py-2 text-center">
                        {(() => {
                          const n = l.image_urls?.length || 0
                          const canEdit = detail.perms.canEditImages
                          if (!canEdit && n === 0) return null
                          const Icon = canEdit ? ImagePlus : Images
                          return (
                            <button
                              type="button"
                              onClick={() => { setImageError(null); setImageEdit({ lineId: l.id, label: l.item_name, urls: [...(l.image_urls || [])], readOnly: !canEdit }) }}
                              className="relative inline-flex h-8 w-8 items-center justify-center rounded-lg text-teal-600 hover:bg-teal-50"
                              title={canEdit ? "Ảnh của dòng này" : "Xem ảnh của dòng này"}
                            >
                              <Icon size={16} />
                              {n > 0 && (
                                <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-teal-600 text-white text-[10px] font-bold leading-4">{n}</span>
                              )}
                            </button>
                          )
                        })()}
                      </td>
                    </tr>
                    {insightOpen && (
                      <tr className="bg-white">
                        <td colSpan={7} className="px-2 pb-3">
                          {snap ? (
                            <PurchaseInsightPanel insight={snap} unit={l.unit} capturedAt={snap.capturedAt} />
                          ) : (
                            <p className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-500">
                              Phiếu gửi ký trước khi có tính năng chụp số liệu — không có bằng chứng tồn kho lúc gửi ký.
                            </p>
                          )}
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  )
                })
                })()}
              </tbody>
            </table>
          </ResponsiveTableWrapper>
          {req.ghi_chu && <p className="px-4 py-3 text-sm text-slate-600 border-t border-slate-100">Ghi chú: {req.ghi_chu}</p>}
        </div>
        {!isAdjustment && detail.effectiveLines.length > 0 && <PurchaseFulfillmentPanel detail={detail} onChanged={() => void load()} onRequestAdjust={(p) => { setAdjustPrefill(p); setAdjustOpen(true) }} />}
    </div>
  )

  // ── Tiến trình ký ──
  const timeline: TimelineStepItem[] = (Object.keys(PURCHASE_SIGN_ORDER) as PurchaseSignRole[]).map((role, idx) => {
    const cfg = PURCHASE_SIGN_ORDER[role]
    const s = signerByThuTu.get(cfg.thuTu)
    const uid = s?.userId || assigned[role]
    const done = s?.trangThai === "da_ky"
    const isTurn = req.trang_thai === "cho_ky" && pending[0]?.thuTu === cfg.thuTu
    const rejected = req.trang_thai === "tra_ve" && !done && pending[0]?.thuTu === cfg.thuTu
    return {
      key: role,
      stepNo: idx + 1,
      role: `Bước ${idx + 1}`,
      title: cfg.label,
      actor: (uid && detail.names[uid]) || s?.hoTen || "—",
      time: done ? s?.kyLuc ?? null : null,
      state: done ? "done" : rejected ? "rejected" : isTurn ? "current" : "waiting",
      isMine: isTurn && !!uid && uid === user?.id,
      note: done ? undefined : isTurn ? "Đang chờ ký" : req.trang_thai === "nhap" ? "Chưa gửi ký" : "Chờ bước trước",
    }
  })
  const doneCount = timeline.filter((t) => t.state === "done").length

  // ── Hành động: 1 nút chính duy nhất ──
  const isApproved = req.trang_thai === "da_duyet" || req.trang_thai === "hoan_tat" || doneCount === timeline.length
  const actions: SignAction[] = []
  if (myTurn && req.yeu_cau_ky_id && !isApproved) {
    actions.push({ key: "sign", label: "Ký ngay", icon: <PenTool size={16} />, onClick: () => router.push(`/dashboard/ky/${req.yeu_cau_ky_id}`) })
  }
  // Người ngoài nhóm phụ trách biên bản phải "Nhận xử lý" trước, nên không có nút gửi ký ở đây.
  if (detail.perms.canSubmit && !isApproved) {
    actions.push({
      key: "submit",
      label: req.trang_thai === "tra_ve" ? "Gửi ký lại" : "Gửi ký duyệt",
      icon: <Send size={16} />,
      onClick: () => void handleSubmit(),
      loading: busy || loading,
      disabled: busy || loading,
    })
  }
  if (detail.perms.canReceive || detail.perms.canCompleteService) {
    const both = detail.perms.canReceive && detail.perms.canCompleteService
    actions.push({
      key: "fulfill",
      label: both ? "Ghi nhận mua & hoàn thành" : detail.perms.canReceive ? "Ghi nhận mua / Nhập kho" : "Xác nhận hoàn thành gia công",
      icon: detail.perms.canReceive ? <PackageCheck size={16} /> : <GiaCongIcon size={16} />,
      onClick: startFulfill,
    })
  }
  // Màn ký chỉ đọc được bởi người ký / người tạo yêu cầu ký (= người đề nghị) / admin (RLS yeu_cau_ky_select).
  // Người khác xem PDF + tiến trình ngay trên trang này.
  const canOpenSignScreen =
    user?.role === "admin" || req.nguoi_de_nghi_id === user?.id || detail.signers.some((s) => s.userId === user?.id)
  if (!myTurn && canOpenSignScreen && req.trang_thai === "cho_ky" && req.yeu_cau_ky_id && !isApproved) {
    actions.push({ key: "kyscreen", label: "Mở màn ký", icon: <PenTool size={16} />, onClick: () => router.push(`/dashboard/ky/${req.yeu_cau_ky_id}`) })
  }
  if (detail.perms.canComplete) {
    actions.unshift({ key: "complete", label: "Hoàn tất phiếu", icon: <CheckCircle2 size={16} />, onClick: () => setDeptAction("complete"), loading: busy, disabled: busy })
  }
  if (detail.perms.canReopen) {
    actions.push({ key: "reopen", label: "Mở lại về Nháp", icon: <RotateCcw size={16} />, onClick: () => setDeptAction("reopen") })
  }
  if (detail.perms.canEdit && !isApproved) {
    actions.push({ key: "edit", label: detail.perms.canTakeOver ? "Nhận xử lý" : "Sửa phiếu", icon: <Pencil size={16} />, onClick: () => setEditing(true) })
  }
  if (detail.perms.canAdjust) {
    actions.push({ key: "adjust", label: "Lập phiếu điều chỉnh", icon: <FilePen size={16} />, onClick: () => { setAdjustPrefill(null); setAdjustOpen(true) } })
  }
  if (detail.perms.canClose) {
    actions.push({ key: "close", label: "Đóng phiếu", icon: <Lock size={16} />, onClick: () => setCloseOpen(true) })
  }
  const primary = actions[0] ?? null
  const secondary = actions.slice(1)
  // canCancel do server tính đủ (gồm admin huỷ phiếu đã duyệt mà chưa nhập kho lần nào).
  const danger: SignAction[] = detail.perms.canCancel
    ? [{ key: "cancel", label: "Huỷ phiếu", icon: <Ban size={16} />, onClick: () => setCancelOpen(true) }]
    : []
  if (signingReturn.action) danger.unshift(signingReturn.action)

  const inspectorNode = (
    <>
      <StatusSummaryBar
        domain="purchase"
        status={req.trang_thai}
        headline={`${formatMoney(req.tong_tien, req.loai_tien)} ${req.loai_tien}`}
        meta={req.trang_thai === "cho_ky" ? `Đã ký ${doneCount}/${timeline.length} bước` : undefined}
      />
      {myTurn && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">
          <Bell size={15} /> Đến lượt bạn ký phiếu này
        </div>
      )}
      {(detail.perms.canReceive || detail.perms.canCompleteService) && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">
          <Bell size={15} className="mt-0.5 shrink-0" />
          <span>
            Phiếu đã duyệt — tới lượt bạn{" "}
            {detail.perms.canReceive && detail.perms.canCompleteService
              ? "ghi nhận mua (nhập kho) rồi xác nhận hoàn thành gia công"
              : detail.perms.canReceive
                ? "ghi nhận mua và nhập kho"
                : "xác nhận hoàn thành gia công"}
            . Phiếu chỉ hoàn tất sau bước này.
          </span>
        </div>
      )}
      {(primary || secondary.length > 0 || danger.length > 0) && (
        <SignActionBox mobileDocked title="Hành động" primary={primary} secondary={secondary} danger={danger} />
      )}
      {!isDept && (
        <InspectorCard title="Tiến trình ký" icon={Workflow}>
          <TimelineSteps steps={timeline} formatTime={(iso) => fmtDateTime(iso)} />
          <div className="mt-3">
            <TimelineProgress done={doneCount} total={timeline.length} />
          </div>
        </InspectorCard>
      )}
      <InspectorCard title="Thông tin phiếu" icon={Info}>
        <MetaList>
          <MetaRow label="Ngày lập" value={fmtDate(req.ngay)} />
          {lapBoiTen && lapBoiTen !== nguoiDeNghiTen && <MetaRow label="Người lập" value={lapBoiTen} />}
          <MetaRow label="Người đề nghị" value={nguoiDeNghiTen || "—"} />
          <MetaRow label="Bộ phận" value={req.bo_phan || "—"} />
          <MetaRow label="Nguồn chi" value={isDept ? `${req.nguon_chi} chi trả` : "NMCB (Nhà máy)"} />
          <MetaRow label="Số vật tư" value={detail.lines.length} />
          <MetaRow label="Tổng tiền" value={`${formatMoney(req.tong_tien, req.loai_tien)} ${req.loai_tien}`} />
          {req.ngay_can_hang && <MetaRow label="Cần hàng sớm nhất" value={fmtDate(req.ngay_can_hang)} />}
          {req.ghi_chu && <MetaRow label="Ghi chú" value={req.ghi_chu} />}
        </MetaList>
      </InspectorCard>
      <InspectorCard title="Nhật ký" icon={History}>
        <ul className="space-y-1.5 text-xs text-slate-600">
          {detail.logs.map((l, i) => (
            <li key={i}>
              <span className="text-slate-400">{fmtDateTime(l.created_at)}</span> · <b>{LOG_LABEL[l.hanh_dong] || l.hanh_dong}</b>
              {l.user_id && detail.names[l.user_id] ? ` — ${detail.names[l.user_id]}` : ""}
              {l.noi_dung ? `: ${l.noi_dung}` : ""}
            </li>
          ))}
        </ul>
      </InspectorCard>
    </>
  )

  const headerChip = "rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11.5px] font-medium text-slate-600"

  const documentNode = (
    <div className="space-y-3">
      {(hasSignedFile || hasDraft) && (
        <SegmentedTabs
          items={[
            {
              key: "file",
              label: hasSignedFile
                ? (req.trang_thai === "cho_ky" || req.trang_thai === "tra_ve" ? "File đang ký" : "File đã ký")
                : (req.trang_thai === "da_duyet" || req.trang_thai === "hoan_tat" ? "Bản PDF đề nghị mua" : "Bản xem trước (chưa ký)"),
            },
            { key: "content", label: "Nội dung phiếu" },
          ]}
          value={effectiveDocTab}
          onChange={(k) => setDocTab(k as "file" | "content")}
          size="sm"
        />
      )}
      {effectiveDocTab === "file" && hasSignedFile ? (
        <DocViewer
          key={detail.fileHienTai || "signed"}
          active={viewerActive}
          endpoint={`/api/signing/requests/${req.yeu_cau_ky_id}/file-url`}
          kind="pdf"
          fileExt="pdf"
          label={`${req.trang_thai === "cho_ky" || req.trang_thai === "tra_ve" ? "Bản đang ký" : "Bản đã ký"} · PDF`}
        />
      ) : effectiveDocTab === "file" && hasDraft && factoryId ? (
        <DocViewer
          key={`draft-${req.id}`}
          active={viewerActive}
          loadBytes={() => buildPurchaseDraftPdfBytes(detail, factoryId)}
          sourceKey={`draft-${req.id}-${detail.lines.length}-${req.tong_tien}-${req.trang_thai}`}
          kind="pdf"
          fileExt="pdf"
          label={req.trang_thai === "da_duyet" || req.trang_thai === "hoan_tat" ? "Bản PDF đề nghị mua · PDF" : "Bản chưa ký · PDF"}
        />
      ) : contentNode}
    </div>
  )

  return (
    <div className={`space-y-4 ${moduleThemeClass("teal")}`}>
      <DetailSplitLayout
        mobilePrimary={primary}
        mobileDanger={pickReturnAction(danger)}
        mobileTab={mobileTab}
        onMobileTabChange={setMobileTab}
        header={
          <DetailPageHeader
            backHref="/dashboard/purchase"
            backLabel="Quay lại danh sách"
            eyebrow="Đề nghị mua vật tư"
            title={docLabel}
            code={soPhieu}
            tags={
              <>
                {detail.requestKind && detail.requestKind !== "vat_tu" && (
                  <StatusBadge tone="accent" label={PURCHASE_REQUEST_KIND_LABEL[detail.requestKind]} size="xs" />
                )}
                <span className={headerChip}>Ngày {fmtDate(req.ngay)}</span>
                <span className={headerChip}>{detail.lines.length} dòng vật tư</span>
                <span className={headerChip}>Tổng: {formatMoney(req.tong_tien, req.loai_tien)} {req.loai_tien}</span>
                {req.bo_phan && <span className={headerChip}>Bộ phận: {req.bo_phan}</span>}
                {isDept && <StatusBadge tone="accent" label={`${req.nguon_chi} chi trả`} size="xs" />}
                {nguoiDeNghiTen && <span className={headerChip}>Đề nghị: {nguoiDeNghiTen}</span>}
              </>
            }
            actions={
              <>
                {hasSignedFile ? (
                  <>
                    <HeaderButton icon={<FileCheck2 size={15} />} label="Xem file ký" onClick={openSignedFile} />
                    <HeaderButton
                      icon={<Download size={15} />}
                      label="Tải file ký"
                      href={buildStorageDownloadUrl(detail.fileHienTai as string, fileName)}
                    />
                  </>
                ) : isDept ? null : (
                  <HeaderButton icon={<Printer size={15} />} label="In bản chưa ký" onClick={handlePrintDraft} />
                )}
                {detail.perms.canEdit && (
                  <HeaderButton
                    icon={<Pencil size={15} />}
                    label={detail.perms.canTakeOver ? "Nhận xử lý" : "Sửa phiếu"}
                    onClick={() => setEditing(true)}
                  />
                )}
                <HeaderQr
                  value={`${origin || (typeof window !== "undefined" ? window.location.origin : "")}/dashboard/purchase/${req.id}`}
                  code={soPhieu}
                  title={docLabel}
                />
              </>
            }
          />
        }
        banners={<div className="space-y-3">{bannersNode}</div>}
        document={documentNode}
        inspector={inspectorNode}
      />

      {receiveOpen && factoryId && (
        <ReceiveModal
          detail={detail}
          factoryId={factoryId}
          stepLabel={wizard ? `Bước ${wizard.idx + 1}/${wizard.steps.length}` : undefined}
          onClose={() => setWizard(null)}
          onDone={(msg) => void handleStepDone(msg)}
        />
      )}
      {serviceOpen && factoryId && (
        <CompleteServiceModal
          detail={detail}
          factoryId={factoryId}
          stepLabel={wizard ? `Bước ${wizard.idx + 1}/${wizard.steps.length}` : undefined}
          onClose={() => setWizard(null)}
          onDone={(msg) => void handleStepDone(msg)}
        />
      )}
      {adjustOpen && factoryId && (
        <AdjustModal detail={detail} factoryId={factoryId} prefill={adjustPrefill} onClose={() => setAdjustOpen(false)} onCreated={handleAdjustmentCreated} />
      )}
      {closeOpen && (
        <ClosePurchaseModal detail={detail} onClose={() => setCloseOpen(false)} onDone={() => { setCloseOpen(false); void load() }} />
      )}
      <ImageLightbox url={lightbox} onClose={() => setLightbox(null)} />
      {imageEdit && factoryId && (
        <ModalShell
          title={`Ảnh: ${imageEdit.label}`}
          onClose={() => setImageEdit(null)}
          maxWidth="lg"
          footer={
            <>
              <button onClick={() => setImageEdit(null)} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Đóng</button>
              {!imageEdit.readOnly && (
                <button onClick={handleSaveImages} disabled={imageSaving} className="flex items-center gap-1.5 px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl disabled:opacity-60">
                  {imageSaving && <Loader2 size={14} className="animate-spin" />} Lưu ảnh
                </button>
              )}
            </>
          }
        >
          {imageEdit.readOnly ? (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              {imageEdit.urls.map((u, k) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={`${k}-${u}`} src={u} alt={`Ảnh ${k + 1}`} onClick={() => setLightbox(u)} className="aspect-square w-full rounded-lg object-cover border border-slate-200 cursor-zoom-in" />
              ))}
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-slate-500">Ảnh không in lên phiếu nên cập nhật được cả sau khi đã ký — không ảnh hưởng chữ ký số. Bấm vào ảnh để phóng to.</p>
              <PurchaseImagePicker
                factoryId={factoryId}
                documentType="purchase-requests"
                images={imageEdit.urls}
                onChange={(urls) => setImageEdit((p) => (p ? { ...p, urls } : p))}
                onPreview={setLightbox}
              />
              {imageError && <p className="text-sm font-semibold text-red-600">{imageError}</p>}
            </div>
          )}
        </ModalShell>
      )}
      {approverOpen && user && (
        <PurchaseApproverModal
          soPhieu={soPhieu}
          userId={user.id}
          initialGiamDocId={req.giam_doc_user_id}
          initialKeToanId={req.ke_toan_user_id}
          takeOver={!!detail.perms.claimOnSubmit}
          busy={busy}
          error={approverError}
          onClose={() => setApproverOpen(false)}
          onConfirm={(g, k) => void handleApproverConfirm(g, k)}
        />
      )}
      {signingReturn.dialog}
      {deptAction && (
        <ReasonConfirmDialog
          title={deptAction === "complete" ? `Hoàn tất phiếu ${soPhieu}` : `Mở lại phiếu ${soPhieu}`}
          points={
            deptAction === "complete"
              ? [
                  `Phiếu do ${req.nguon_chi} chi trả — không ký số, không nhập kho.`,
                  "Hoàn tất xong phiếu khoá sửa; biên bản bảo trì gắn kèm tính phần này là đã có.",
                ]
              : ["Phiếu về Nháp để sửa; biên bản gắn kèm sẽ tính lại phần thiếu.", "Không mở lại được khi biên bản đã gửi ký theo phiếu này."]
          }
          showReason={deptAction === "reopen"}
          requireReason={deptAction === "reopen"}
          reasonLabel="Lý do mở lại"
          confirmLabel={deptAction === "complete" ? "Hoàn tất" : "Mở lại"}
          busy={busy}
          onConfirm={(r) => void runDeptAction(deptAction, r)}
          onCancel={() => setDeptAction(null)}
        />
      )}
      {cancelOpen && (
        <ModalShell
          title={`Huỷ phiếu ${soPhieu}`}
          onClose={() => setCancelOpen(false)}
          maxWidth="md"
          footer={
            <>
              <button onClick={() => setCancelOpen(false)} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Đóng</button>
              <button onClick={handleCancel} disabled={busy || !cancelReason.trim()} className="flex items-center gap-1.5 px-5 py-2 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl disabled:opacity-60">
                {busy && <Loader2 size={14} className="animate-spin" />} Xác nhận huỷ
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <p className="text-sm text-slate-600">
              Phiếu bị huỷ vẫn giữ nguyên số <b>{soPhieu}</b> (không cấp lại).
              {req.trang_thai === "da_duyet" && " File đã ký được giữ nguyên làm bằng chứng."}
            </p>
            <label className="text-xs font-bold text-slate-600 block">Lý do huỷ *</label>
            <textarea value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} rows={3} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-red-500" />
          </div>
        </ModalShell>
      )}
      {redirectNotice && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/55 backdrop-blur-[2px] px-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-2xl border border-slate-200 space-y-3">
            <Loader2 size={32} className="mx-auto animate-spin text-teal-600" />
            <p className="text-sm font-extrabold text-slate-800">{redirectNotice}</p>
            <p className="text-xs text-slate-500">Vui lòng chờ giây lát, không thao tác trên trang này…</p>
          </div>
        </div>
      )}
    </div>
  )
}

export default function PurchaseDetailPage() {
  return (
    <Suspense fallback={<div className="p-12 text-center text-slate-400">Đang tải...</div>}>
      <PurchaseDetailInner />
    </Suspense>
  )
}
