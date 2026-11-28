"use client"
/* eslint-disable @next/next/no-img-element */

// Chi tiết vị trí 5S — lịch sử Đạt/Không đạt công khai + form chấm điểm tuần này.
// Xem đầy đủ .claude/rules/27-kpi-module.md, mục "UI" (Phase 2 — Đánh giá 5S).

import { useCallback, useEffect, useMemo, useState } from "react"
import { useParams } from "next/navigation"
import { QRCodeSVG } from "qrcode.react"
import {
  AlertTriangle,
  Bell,
  CalendarClock,
  CheckCircle2,
  Clock,
  Flag,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  Power,
  Printer,
  ThumbsUp,
  Trash2,
  Sparkles,
} from "lucide-react"
import { getActiveFactoryId, hasPermission, hydrateActiveSession, type SessionUser } from "@/lib/auth"
import { formatWeekRangeLabel, getIsoWeekStart } from "@/lib/date-utils"
import { PageHeaderBanner } from "@/app/dashboard/_components/page-header-banner"
import { DetailPageHeader, HeaderButton } from "@/app/dashboard/_components/doc-ui/detail-page-header"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"
import { ModalShell } from "@/app/dashboard/_components/modal-shell"
import { KpiShell } from "@/app/dashboard/kpi/_components/kpi-shell"
import { Kpi5sResultPicker } from "@/app/dashboard/kpi/_components/kpi-5s-result-picker"
import { fetchDepartmentOptions, resolveMyLeaderDepartmentId, type DepartmentOption } from "@/lib/kpi-department-leaders"
import { TemplateFormModal } from "@/app/dashboard/kpi/templates/_components/template-form-modal"
import {
  buildKpi5sLocationUrl,
  computeKpi5sNextDeadline,
  fetchKpi5sEvaluations,
  fetchKpi5sLocation,
  fetchLocationCleaners,
  formatKpi5sEarliestAllowedLabel,
  formatKpi5sNextDeadlineLabel,
  getKpi5sErrorMessage,
  isKpi5sDeadlineDueSoon,
  isKpi5sDeadlineOverdue,
  isKpi5sTooEarlyToScore,
  KPI_5S_RESULT_LABEL,
  submitKpi5sEvaluation,
  type Kpi5sEvaluation,
  type Kpi5sLocation,
  type Kpi5sResult,
} from "@/lib/kpi-5s"
import { downloadKpi5sLocationBulkQrPdf } from "@/lib/kpi-5s-pdf"
import { getKpiErrorMessage, loadKpiTaskCandidates, type KpiTaskCandidate } from "@/lib/kpi-tasks"
import {
  deleteKpiTaskTemplate,
  ensureTodayKpiTaskInstances,
  fetchKpiTaskTemplates,
  formatKpiTaskCadenceLabel,
  loadAllPersonnelGroups,
  setKpiTaskTemplateActive,
  type KpiGroupOption,
  type KpiTaskTemplate,
} from "@/lib/kpi-templates"
import {
  correctKpi5sEvaluationDirect,
  createKpiAppealForLocationEvaluation,
  fetchKpiAppeals,
  getKpiAppealErrorMessage,
  proposeKpi5sAppealCorrection,
  type KpiAppeal,
} from "@/lib/kpi-appeals"
import { sendKpiNotify } from "@/lib/kpi-notify"
import { Kpi5sImagePicker } from "../../_components/kpi-5s-image-picker"

export default function Kpi5sLocationDetailPage() {
  const params = useParams<{ id: string }>()
  const locationId = params.id

  const [factoryId, setFactoryId] = useState<string | null>(null)
  const [user, setUser] = useState<SessionUser | null>(null)
  const [loading, setLoading] = useState(true)

  const [location, setLocation] = useState<Kpi5sLocation | null>(null)
  const [evaluations, setEvaluations] = useState<Kpi5sEvaluation[]>([])
  const [candidates, setCandidates] = useState<KpiTaskCandidate[]>([])
  const [cleanerIds, setCleanerIds] = useState<string[]>([])
  const [dataLoading, setDataLoading] = useState(true)
  const [dataError, setDataError] = useState<string | null>(null)

  const [showForm, setShowForm] = useState(false)
  const [ketQua, setKetQua] = useState<Kpi5sResult>("dat")
  const [nguoiDonId, setNguoiDonId] = useState("")
  const [lyDo, setLyDo] = useState("")
  const [images, setImages] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState("")
  const [printing, setPrinting] = useState(false)

  const [appealTarget, setAppealTarget] = useState<Kpi5sEvaluation | null>(null)
  const [appealNoiDung, setAppealNoiDung] = useState("")
  const [appealSaving, setAppealSaving] = useState(false)
  const [appealError, setAppealError] = useState("")
  const [appealSent, setAppealSent] = useState(false)

  // Bug 2: admin/kpi.manage_config tự sửa trực tiếp 1 kết quả 5S đã chấm (không qua khiếu nại
  // có sẵn) — dùng khi người chấm tự phát hiện chấm sai, báo ngoài luồng app.
  const [correctTarget, setCorrectTarget] = useState<Kpi5sEvaluation | null>(null)
  const [correctKetQua, setCorrectKetQua] = useState<Kpi5sResult>("dat")
  const [correctLyDo, setCorrectLyDo] = useState("")
  const [correctGhiChu, setCorrectGhiChu] = useState("")
  const [correctSaving, setCorrectSaving] = useState(false)
  const [correctError, setCorrectError] = useState("")

  // Bước 2 (2026-08-19) — NGƯỜI CHẤM tự đề xuất kết quả sửa lại cho lần chấm đang bị khiếu nại
  // (khác hẳn "Sửa kết quả" ở trên — đó là admin sửa NGAY không cần duyệt). Đề xuất phải chờ
  // lãnh đạo phòng ban/admin duyệt ở trang Khiếu nại mới thực sự ghi đè kết quả.
  const [appeals, setAppeals] = useState<KpiAppeal[]>([])
  const [proposeTarget, setProposeTarget] = useState<{ eval: Kpi5sEvaluation; appeal: KpiAppeal } | null>(null)
  const [proposeKetQua, setProposeKetQua] = useState<Kpi5sResult>("dat")
  const [proposeLyDo, setProposeLyDo] = useState("")
  const [proposeSaving, setProposeSaving] = useState(false)
  const [proposeError, setProposeError] = useState("")

  // "Việc định kỳ tại vị trí này" (2026-08-21) — theo yêu cầu người dùng: tạo/quản lý việc định
  // kỳ 5S ngay trong khu vực 5S, tái dùng nguyên hạ tầng kpi_task_templates + cadence đã có sẵn
  // cho "Việc định kỳ" chung, chỉ lọc theo kpi_5s_location_id === locationId.
  const [myLeaderDepartmentId, setMyLeaderDepartmentId] = useState<string | null>(null)
  const [locationTemplates, setLocationTemplates] = useState<KpiTaskTemplate[]>([])
  const [templateGroups, setTemplateGroups] = useState<KpiGroupOption[]>([])
  const [departments, setDepartments] = useState<DepartmentOption[]>([])
  const [showTemplateForm, setShowTemplateForm] = useState(false)
  const [editingTemplate, setEditingTemplate] = useState<KpiTaskTemplate | null>(null)
  const [templateBusyId, setTemplateBusyId] = useState<string | null>(null)
  const [deleteTemplateTarget, setDeleteTemplateTarget] = useState<KpiTaskTemplate | null>(null)
  const [templateActionError, setTemplateActionError] = useState<string | null>(null)

  useEffect(() => {
    const bootstrap = async () => {
      const cachedUser = JSON.parse(localStorage.getItem("erp_user") || "null") as SessionUser | null
      if (!hasPermission(cachedUser, "kpi.view")) {
        setLoading(false)
        window.location.replace("/dashboard")
        return
      }
      try {
        const fid = await getActiveFactoryId()
        if (!fid) { setLoading(false); return }
        const { user: sessionUser } = await hydrateActiveSession()
        if (!sessionUser) { setLoading(false); return }
        setFactoryId(fid)
        setUser(sessionUser)
      } finally {
        setLoading(false)
      }
    }
    void bootstrap()
  }, [])

  const loadData = useCallback(async (fid: string, uid: string) => {
    setDataLoading(true)
    setDataError(null)
    try {
      const [
        locationRow,
        evalRows,
        candidateData,
        cleanerRows,
        appealRows,
        templateRows,
        groupRows,
        deptRows,
        leaderDeptId,
      ] = await Promise.all([
        fetchKpi5sLocation(locationId),
        fetchKpi5sEvaluations(locationId),
        loadKpiTaskCandidates(fid),
        fetchLocationCleaners(locationId),
        fetchKpiAppeals(fid),
        fetchKpiTaskTemplates(fid),
        loadAllPersonnelGroups(fid),
        fetchDepartmentOptions(),
        resolveMyLeaderDepartmentId(uid, fid),
      ])
      setLocation(locationRow)
      setEvaluations(evalRows)
      setCandidates(candidateData.people)
      setCleanerIds(cleanerRows)
      const evalIds = new Set(evalRows.map((e) => e.id))
      setAppeals(appealRows.filter((a) => a.location_evaluation_id && evalIds.has(a.location_evaluation_id)))
      setLocationTemplates(templateRows.filter((t) => t.kpi_5s_location_id === locationId))
      setTemplateGroups(groupRows)
      setDepartments(deptRows)
      setMyLeaderDepartmentId(leaderDeptId)
    } catch (err) {
      setDataError(getKpi5sErrorMessage(err, "Không tải được dữ liệu vị trí."))
    } finally {
      setDataLoading(false)
    }
  }, [locationId])

  useEffect(() => {
    if (factoryId && user) void loadData(factoryId, user.id)
  }, [factoryId, user, loadData])

  const nameByUserId = useMemo(() => {
    const map: Record<string, string> = Object.fromEntries(candidates.map((c) => [c.userId, c.ten]))
    if (user) map[user.id] = user.full_name || user.username || map[user.id] || "Bạn"
    return map
  }, [candidates, user])
  const resolveName = useCallback((uid: string | null) => (uid ? nameByUserId[uid] || "—" : "— Chưa gán —"), [nameByUserId])

  const currentWeekStart = useMemo(() => getIsoWeekStart(), [])
  const currentWeekEvaluation = useMemo(
    () => evaluations.find((e) => e.tuan_bat_dau === currentWeekStart) || null,
    [evaluations, currentWeekStart],
  )
  const isAdmin = user?.role === "admin"
  // Khớp đúng RLS kpi_task_templates_insert/update/delete (migration
  // 20260807_kpi_department_scoping.sql) — chỉ đúng lãnh đạo CỦA PHÒNG BAN vị trí này (khác
  // templates/page.tsx vốn quản lý mọi phòng ban nên chỉ cần "là lãnh đạo bất kỳ phòng ban nào").
  const isDeptLeader = myLeaderDepartmentId != null && !!location && location.phong_ban_id === myLeaderDepartmentId
  const canManageTemplatesHere = isAdmin || hasPermission(user, "kpi.manage_config") || isDeptLeader

  const deadline = useMemo(() => (location ? computeKpi5sNextDeadline(location) : null), [location])
  const hasEvaluatedThisWeek = !!currentWeekEvaluation
  const overdue = isKpi5sDeadlineOverdue(deadline, hasEvaluatedThisWeek)
  const dueSoon = isKpi5sDeadlineDueSoon(deadline, hasEvaluatedThisWeek)
  // Chặn chấm quá sớm (2026-08-19) — bản mirror client của trigger DB
  // (kpi_5s_prevent_early_score), chỉ để hiện UI disable/thông báo sớm; admin không bị chặn ở
  // đây vì trigger DB đã tự bypass cho admin, chặn ở UI cho admin chỉ gây khó chịu không cần thiết.
  const tooEarly = !isAdmin && isKpi5sTooEarlyToScore(deadline)
  const canEvaluateThisWeek = !!location?.is_active && user?.id === location?.nguoi_cham_id && !currentWeekEvaluation && !tooEarly
  // Nhãn "Thứ X, dd/mm/yyyy HH:MM" hiển thị ngay cạnh QR (kể cả khi tuần này đã chấm xong) — khác
  // badge cảnh báo quá hạn/sắp hạn phía trên vốn chỉ hiện khi CHƯA chấm tuần này.
  const deadlineLabel = location ? formatKpi5sNextDeadlineLabel(location) : null

  // Đề xuất sửa kết quả đang MỞ (cho_xu_ly hoặc cho_duyet_sua) của mỗi lần chấm — mới nhất trước.
  const openAppealByEval = useMemo(() => {
    const map = new Map<string, KpiAppeal>()
    for (const a of appeals) {
      if (!a.location_evaluation_id) continue
      if (a.trang_thai !== "cho_xu_ly" && a.trang_thai !== "cho_duyet_sua") continue
      const existing = map.get(a.location_evaluation_id)
      if (!existing || a.created_at > existing.created_at) map.set(a.location_evaluation_id, a)
    }
    return map
  }, [appeals])

  // Đội ngũ dọn dẹp thực tế (Fix 4/5a) — ưu tiên bảng multi-select mới, fallback về
  // nguoi_don_id đơn nếu vị trí chưa từng được gán qua bảng mới. Khóa dropdown "chấm điểm" và
  // quyền tự báo cáo vào đúng danh sách này thay vì mở tự do cho toàn bộ nhân sự nhà máy.
  const effectiveCleanerIds = useMemo(
    () => (cleanerIds.length > 0 ? cleanerIds : location?.nguoi_don_id ? [location.nguoi_don_id] : []),
    [cleanerIds, location],
  )
  const iAmCleaner = !!user && effectiveCleanerIds.includes(user.id)
  const iAmScorer = !!user && user.id === location?.nguoi_cham_id
  const isAssigner = !!user && user.id === location?.assigned_by

  const openForm = () => {
    setKetQua("dat")
    setNguoiDonId(effectiveCleanerIds.length === 1 ? effectiveCleanerIds[0] : "")
    setLyDo("")
    setImages([])
    setSaveError("")
    setShowForm(true)
  }

  const handleSubmit = async () => {
    if (!factoryId || !location || !user) return
    if (!nguoiDonId) {
      setSaveError("Vui lòng chọn người chịu trách nhiệm dọn tuần này.")
      return
    }
    if (images.length === 0) {
      setSaveError("Vui lòng chụp/tải lên ít nhất 1 ảnh minh chứng.")
      return
    }
    if (ketQua !== "dat" && !lyDo.trim()) {
      setSaveError(`Vui lòng nhập lý do khi chấm ${KPI_5S_RESULT_LABEL[ketQua]}.`)
      return
    }
    setSaving(true)
    setSaveError("")
    try {
      await submitKpi5sEvaluation({
        factory_id: factoryId,
        location_id: location.id,
        tuan_bat_dau: currentWeekStart,
        nguoi_don_id: nguoiDonId,
        nguoi_cham_id: user.id,
        ket_qua: ketQua,
        ly_do: ketQua !== "dat" ? lyDo.trim() : null,
        image_urls: images,
      })
      sendKpiNotify({
        factoryId,
        title: `Chấm điểm 5S — ${KPI_5S_RESULT_LABEL[ketQua]}`,
        lines: [
          `🧹 Vị trí: ${location.ma_vi_tri} — ${location.ten_vi_tri}`,
          `📅 Tuần ${formatWeekRangeLabel(currentWeekStart)} · Người dọn: ${resolveName(nguoiDonId)} · Người chấm: ${user.full_name || user.username || "—"}`,
          ketQua !== "dat" ? `📝 Lý do: ${lyDo.trim()}` : null,
        ].filter((l): l is string => !!l),
        link: `/dashboard/kpi/5s/location/${location.id}`,
      })
      setShowForm(false)
      void loadData(factoryId, user.id)
    } catch (err) {
      setSaveError(getKpi5sErrorMessage(err, "Không lưu được kết quả chấm điểm."))
    } finally {
      setSaving(false)
    }
  }

  const openAppeal = (e: Kpi5sEvaluation) => {
    setAppealTarget(e)
    setAppealNoiDung("")
    setAppealError("")
    setAppealSent(false)
  }

  const handleSendAppeal = async () => {
    if (!factoryId || !appealTarget || !user) return
    if (!appealNoiDung.trim()) {
      setAppealError("Vui lòng nhập nội dung khiếu nại.")
      return
    }
    setAppealSaving(true)
    setAppealError("")
    try {
      await createKpiAppealForLocationEvaluation({
        factoryId,
        locationEvaluationId: appealTarget.id,
        nguoiKhieuNaiId: user.id,
        noiDung: appealNoiDung,
      })
      sendKpiNotify({
        factoryId,
        title: "Khiếu nại mới",
        lines: [
          `🧹 Vị trí 5S: ${location?.ma_vi_tri || ""} — tuần ${formatWeekRangeLabel(appealTarget.tuan_bat_dau)}`,
          `👤 ${user.full_name || user.username || "Người dùng"}: ${appealNoiDung.trim()}`,
        ],
        link: "/dashboard/kpi/appeals",
      })
      setAppealSent(true)
    } catch (err) {
      setAppealError(getKpiAppealErrorMessage(err, "Không gửi được khiếu nại."))
    } finally {
      setAppealSaving(false)
    }
  }

  const openCorrect = (e: Kpi5sEvaluation) => {
    setCorrectTarget(e)
    setCorrectKetQua(e.ket_qua)
    setCorrectLyDo(e.ly_do || "")
    setCorrectGhiChu("")
    setCorrectError("")
  }

  const handleSaveCorrect = async () => {
    if (!correctTarget) return
    if (correctKetQua !== "dat" && !correctLyDo.trim()) {
      setCorrectError(`Vui lòng nhập lý do khi kết quả là ${KPI_5S_RESULT_LABEL[correctKetQua]}.`)
      return
    }
    setCorrectSaving(true)
    setCorrectError("")
    try {
      await correctKpi5sEvaluationDirect({
        locationEvaluationId: correctTarget.id,
        newKetQua: correctKetQua,
        newLyDo: correctLyDo,
        ghiChu: correctGhiChu,
      })
      setCorrectTarget(null)
      if (factoryId && user) void loadData(factoryId, user.id)
    } catch (err) {
      setCorrectError(getKpiAppealErrorMessage(err, "Không sửa được kết quả."))
    } finally {
      setCorrectSaving(false)
    }
  }

  const openPropose = (e: Kpi5sEvaluation, appeal: KpiAppeal) => {
    setProposeTarget({ eval: e, appeal })
    setProposeKetQua(e.ket_qua)
    setProposeLyDo(e.ly_do || "")
    setProposeError("")
  }

  const handleSavePropose = async () => {
    if (!proposeTarget) return
    if (proposeKetQua !== "dat" && !proposeLyDo.trim()) {
      setProposeError(`Vui lòng nhập lý do khi kết quả đề xuất là ${KPI_5S_RESULT_LABEL[proposeKetQua]}.`)
      return
    }
    setProposeSaving(true)
    setProposeError("")
    try {
      await proposeKpi5sAppealCorrection({
        appealId: proposeTarget.appeal.id,
        newKetQua: proposeKetQua,
        newLyDo: proposeLyDo,
      })
      if (factoryId && location) {
        sendKpiNotify({
          factoryId,
          title: "Đề xuất sửa kết quả 5S — chờ duyệt",
          lines: [
            `🧹 Vị trí: ${location.ma_vi_tri} — ${location.ten_vi_tri}`,
            `📅 Tuần ${formatWeekRangeLabel(proposeTarget.eval.tuan_bat_dau)} · Đề xuất: ${KPI_5S_RESULT_LABEL[proposeKetQua]}`,
          ],
          link: "/dashboard/kpi/appeals",
        })
      }
      setProposeTarget(null)
      if (factoryId && user) void loadData(factoryId, user.id)
    } catch (err) {
      setProposeError(getKpiAppealErrorMessage(err, "Không gửi được đề xuất sửa kết quả."))
    } finally {
      setProposeSaving(false)
    }
  }

  // Nút "Nhắc nhở" thủ công — chỉ Telegram, không có cơ chế tự động (repo không có hạ tầng
  // cron). Khoá tạm 45s sau khi bấm (chỉ state cục bộ, không ghi DB) để tránh gửi trùng.
  const [remindCooldown, setRemindCooldown] = useState(false)
  const handleRemindLocation = () => {
    if (!factoryId || !location) return
    sendKpiNotify({
      factoryId,
      title: "Nhắc nhở chấm điểm 5S",
      lines: [
        `🧹 Vị trí: ${location.ma_vi_tri} — ${location.ten_vi_tri}`,
        `👤 Người chấm: ${resolveName(location.nguoi_cham_id)}`,
        `📅 Tuần này (${formatWeekRangeLabel(currentWeekStart)}) chưa có bản chấm${overdue ? " — ĐÃ QUÁ HẠN" : ""}.`,
      ],
      link: `/dashboard/kpi/5s/location/${location.id}`,
    })
    setRemindCooldown(true)
    setTimeout(() => setRemindCooldown(false), 45_000)
  }

  const handlePrintQr = async () => {
    if (!location) return
    setPrinting(true)
    try {
      await downloadKpi5sLocationBulkQrPdf([location])
    } catch {
      // Lỗi hiếm (font/QR lib) — không chặn xem trang, chỉ bỏ qua êm vì đã có QR hiển thị sẵn.
    } finally {
      setPrinting(false)
    }
  }

  const openAddTemplate = () => {
    setEditingTemplate(null)
    setShowTemplateForm(true)
  }
  const openEditTemplate = (t: KpiTaskTemplate) => {
    setEditingTemplate(t)
    setShowTemplateForm(true)
  }

  const handleToggleTemplateActive = async (t: KpiTaskTemplate) => {
    setTemplateBusyId(t.id)
    setTemplateActionError(null)
    try {
      await setKpiTaskTemplateActive(t.id, !t.is_active)
      if (factoryId && user) await loadData(factoryId, user.id)
    } catch (err) {
      setTemplateActionError(getKpiErrorMessage(err, "Không cập nhật được trạng thái."))
    } finally {
      setTemplateBusyId(null)
    }
  }

  const handleDeleteTemplate = async () => {
    if (!deleteTemplateTarget) return
    setTemplateBusyId(deleteTemplateTarget.id)
    setTemplateActionError(null)
    try {
      await deleteKpiTaskTemplate(deleteTemplateTarget.id)
      setDeleteTemplateTarget(null)
      if (factoryId && user) await loadData(factoryId, user.id)
    } catch (err) {
      setTemplateActionError(getKpiErrorMessage(err, "Không xóa được việc định kỳ."))
    } finally {
      setTemplateBusyId(null)
    }
  }

  // Sau khi thêm/sửa việc định kỳ 5S: chủ động sinh lại việc hôm nay ngay trong phiên hiện tại
  // (mirror templates/page.tsx's syncTodaySilently) — lỗi không chặn việc đóng modal/tải lại.
  const handleTemplateSaved = () => {
    setShowTemplateForm(false)
    setEditingTemplate(null)
    if (!factoryId || !user) return
    void ensureTodayKpiTaskInstances(factoryId)
      .catch(() => {})
      .then(() => loadData(factoryId, user.id))
  }

  if (loading) return <div className="p-12 text-center text-slate-400">Đang tải...</div>

  const canCorrectResult = user?.role === "admin" || hasPermission(user, "kpi.manage_config")

  return (
    <KpiShell
      banner={
        <PageHeaderBanner
          title="Đánh giá 5S"
          subtitle="Mỗi vị trí có 1 QR cố định — quét để xem lịch sử và chấm điểm hằng tuần"
          theme="violet"
          icon={Sparkles}
        />
      }
    >
      <div className="space-y-4">
        {dataLoading ? (
          <ListState kind="loading" message="Đang tải vị trí 5S..." />
        ) : dataError ? (
          <ListState kind="error" message={dataError} onRetry={() => { if (factoryId && user) void loadData(factoryId, user.id) }} />
        ) : !location ? (
          <ListState kind="empty" message="Không tìm thấy vị trí 5S này." />
        ) : (
          <>
            <DetailPageHeader
              backHref="/dashboard/kpi/5s"
              backLabel="Danh sách vị trí 5S"
              eyebrow="Vị trí 5S"
              title={location.ten_vi_tri}
              code={location.ma_vi_tri}
              tags={
                <>
                  {!location.is_active && <StatusBadge tone="draft" label="Tạm ngưng" />}
                  {iAmCleaner && <StatusBadge tone="info" label="Bạn thuộc đội dọn dẹp" />}
                  {iAmScorer && <StatusBadge tone="accent" label="Bạn là người chấm" />}
                  {deadline && !hasEvaluatedThisWeek && (
                    <StatusBadge
                      tone={overdue ? "danger" : dueSoon ? "warn" : "draft"}
                      label={`${overdue ? "Quá hạn — " : ""}Hạn: ${formatKpi5sNextDeadlineLabel(location)}`}
                    />
                  )}
                </>
              }
              actions={
                <>
                  <HeaderButton
                    icon={printing ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />}
                    label="Tải QR"
                    onClick={() => void handlePrintQr()}
                    disabled={printing}
                  />
                  {(isAdmin || isAssigner) && deadline && !hasEvaluatedThisWeek && (
                    <HeaderButton
                      icon={<Bell size={14} />}
                      label={remindCooldown ? "Đã gửi nhắc nhở" : "Nhắc nhở ngay"}
                      onClick={handleRemindLocation}
                      disabled={remindCooldown}
                    />
                  )}
                </>
              }
            />

            {canEvaluateThisWeek && !showForm && (
              <div
                className={`flex flex-wrap items-center gap-2 rounded-2xl border border-l-4 p-3 ${
                  overdue ? "border-red-200 border-l-red-400 bg-red-50" : "border-amber-200 border-l-amber-400 bg-amber-50"
                }`}
              >
                <AlertTriangle size={18} className={`shrink-0 animate-pulse ${overdue ? "text-red-600" : "text-amber-600"}`} />
                <span className={`text-sm font-extrabold ${overdue ? "text-red-800" : "text-amber-800"}`}>
                  {overdue ? "Đã quá hạn — " : "Đến lượt bạn "}chấm điểm vị trí này ({formatWeekRangeLabel(currentWeekStart)})!
                </span>
                <button
                  onClick={openForm}
                  className="ml-auto flex h-9 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-[13px] font-bold text-white hover:bg-brand-700"
                >
                  <CheckCircle2 size={16} /> Chấm điểm ngay
                </button>
              </div>
            )}

            {location.is_active && user?.id === location.nguoi_cham_id && !currentWeekEvaluation && tooEarly && deadline && (
              <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-600">
                <Clock size={16} className="shrink-0 text-slate-400" />
                Chưa tới thời điểm được chấm điểm — hạn chấm là <strong>{formatKpi5sNextDeadlineLabel(location)}</strong>,
                có thể chấm từ <strong>{formatKpi5sEarliestAllowedLabel(deadline)}</strong>.
              </div>
            )}
            {!location.is_active && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-500">
                Vị trí đang tạm ngưng — không thể chấm điểm.
              </div>
            )}
            {location.is_active && !currentWeekEvaluation && user?.id !== location.nguoi_cham_id && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
                Tuần này chưa có bản chấm — chỉ <strong>{resolveName(location.nguoi_cham_id)}</strong> mới được chấm vị trí này.
              </div>
            )}
            {currentWeekEvaluation && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
                Tuần này ({formatWeekRangeLabel(currentWeekStart)}) đã được chấm: <strong>{KPI_5S_RESULT_LABEL[currentWeekEvaluation.ket_qua]}</strong>.
              </div>
            )}

            {showForm && (
              <div className="bg-white rounded-2xl border border-mod-200 shadow-sm p-5 space-y-3.5">
                <h2 className="text-sm font-extrabold text-slate-700">Chấm điểm tuần {formatWeekRangeLabel(currentWeekStart)}</h2>
                {saveError && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">{saveError}</div>}

                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-600">Người chịu trách nhiệm dọn tuần này *</label>
                  {effectiveCleanerIds.length === 1 ? (
                    <div className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700">
                      {resolveName(effectiveCleanerIds[0])}
                    </div>
                  ) : effectiveCleanerIds.length > 1 ? (
                    <select
                      value={nguoiDonId}
                      onChange={(e) => setNguoiDonId(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-mod-600"
                    >
                      <option value="">— Chọn người trong đội ngũ dọn dẹp —</option>
                      {effectiveCleanerIds.map((uid) => (
                        <option key={uid} value={uid}>{resolveName(uid)}</option>
                      ))}
                    </select>
                  ) : isAdmin ? (
                    <>
                      <select
                        value={nguoiDonId}
                        onChange={(e) => setNguoiDonId(e.target.value)}
                        className="w-full rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm outline-none focus:border-amber-500"
                      >
                        <option value="">— Chọn người (chưa gán đội ngũ) —</option>
                        {candidates.map((c) => (
                          <option key={c.userId} value={c.userId}>{c.ten}</option>
                        ))}
                      </select>
                      <p className="mt-1 text-[11px] font-semibold text-amber-600">
                        Vị trí này chưa gán đội ngũ dọn dẹp — chỉ admin thấy được lựa chọn dự phòng
                        này. Vào Cài đặt → KPI &amp; 5S → Vị trí 5S để gán đội ngũ chính thức.
                      </p>
                    </>
                  ) : (
                    <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                      Vị trí này chưa được gán đội ngũ dọn dẹp — liên hệ Admin để gán trước khi chấm điểm.
                    </div>
                  )}
                  <p className="mt-1 text-[11px] text-slate-400">
                    Chỉ chọn được trong số người đã được gán làm đội ngũ dọn dẹp của vị trí này —
                    nếu người phụ trách đã đổi (đi tua/nghỉ), hãy cập nhật đội ngũ ở Cài đặt trước.
                  </p>
                </div>

                <Kpi5sResultPicker ketQua={ketQua} onKetQuaChange={setKetQua} lyDo={lyDo} onLyDoChange={setLyDo} disabled={saving} />

                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-600">Ảnh minh chứng *</label>
                  <Kpi5sImagePicker factoryId={factoryId!} locationId={location.id} images={images} onChange={setImages} />
                  <p className="mt-1 text-[11px] text-slate-400">Bắt buộc chụp/tải lên ít nhất 1 ảnh trước khi lưu kết quả.</p>
                </div>

                <div className="flex gap-2 pt-1">
                  <button
                    onClick={() => setShowForm(false)}
                    className="px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
                  >
                    Hủy
                  </button>
                  <button
                    onClick={() => void handleSubmit()}
                    disabled={saving}
                    className="flex-1 flex items-center justify-center gap-2 px-5 py-2.5 bg-brand-600 hover:bg-brand-700 text-white font-bold rounded-xl shadow-md disabled:opacity-60"
                  >
                    {saving ? "Đang lưu..." : "Lưu kết quả"}
                  </button>
                </div>
              </div>
            )}


            <div className="grid grid-cols-1 gap-4 lg:grid-cols-5 lg:items-stretch">
              {/* Cột trái (60%): lịch sử chấm điểm */}
              <div className="order-2 flex min-w-0 flex-col gap-4 lg:order-1 lg:col-span-3">
                <div className="flex-1 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-100 font-extrabold text-sm text-slate-700">
                    Lịch sử chấm điểm ({evaluations.length})
                  </div>
                  {evaluations.length === 0 ? (
                    <div className="p-10 text-center text-slate-400 text-sm">Chưa có lần chấm điểm nào.</div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {evaluations.map((e) => (
                        <div key={e.id} className="row-hover p-4 flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-slate-500">Tuần {formatWeekRangeLabel(e.tuan_bat_dau)}</span>
                              <StatusBadge domain="kpi_result" status={e.ket_qua} size="xs" />
                            </div>
                            <div className="mt-1 text-xs text-slate-600">
                              Người dọn: <strong className="text-slate-800">{resolveName(e.nguoi_don_id)}</strong> · Người chấm: <strong className="text-slate-800">{resolveName(e.nguoi_cham_id)}</strong>
                            </div>
                            {e.ly_do && (
                              <div className="mt-1 flex items-start gap-1 text-xs text-rose-600">
                                <AlertTriangle size={12} className="mt-0.5 shrink-0" /> {e.ly_do}
                              </div>
                            )}
                            {e.image_urls.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                {e.image_urls.map((url, i) => (
                                  <a key={`${url}-${i}`} href={url} target="_blank" rel="noreferrer">
                                    <img src={url} alt={`Ảnh ${i + 1}`} className="h-12 w-12 rounded-lg object-cover" />
                                  </a>
                                ))}
                              </div>
                            )}
                          </div>
                          <div className="shrink-0 flex flex-col items-end gap-1.5">
                            <div className="flex items-center gap-1.5">
                              {/* Bug 1 fix: chỉ người BỊ chấm (nguoi_don_id) mới khiếu nại — người
                                  chấm không được khiếu nại về chính lần chấm do họ tạo ra. Không cho
                                  khiếu nại thêm khi đã có 1 đề xuất đang mở cho đúng lần chấm này. */}
                              {!!user && user.id === e.nguoi_don_id && !openAppealByEval.has(e.id) && (
                                <button
                                  onClick={() => openAppeal(e)}
                                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-rose-50 hover:text-rose-600 text-[11px] font-bold text-slate-500"
                                >
                                  <Flag size={11} /> Khiếu nại
                                </button>
                              )}
                              {/* Bước 2 (2026-08-19) — người chấm tự đề xuất sửa kết quả cho lần
                                  chấm đang bị khiếu nại 'cho_xu_ly'. */}
                              {!!user && user.id === e.nguoi_cham_id && openAppealByEval.get(e.id)?.trang_thai === "cho_xu_ly" && (
                                <button
                                  onClick={() => openPropose(e, openAppealByEval.get(e.id)!)}
                                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-[11px] font-bold text-sky-700"
                                >
                                  <ThumbsUp size={11} /> Đề xuất sửa kết quả
                                </button>
                              )}
                              {canCorrectResult && (
                                <button
                                  onClick={() => openCorrect(e)}
                                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-mod-50 hover:text-mod-600 text-[11px] font-bold text-slate-500"
                                >
                                  <Pencil size={11} /> Sửa kết quả
                                </button>
                              )}
                            </div>
                            {openAppealByEval.has(e.id) && (
                              <StatusBadge domain="kpi_appeal" status={openAppealByEval.get(e.id)!.trang_thai} size="xs" />
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

              </div>

              {/* Cột phải (40%): QR + phân công + việc định kỳ */}
              <div className="order-1 flex min-w-0 flex-col gap-4 lg:order-2 lg:col-span-2">
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex gap-4">
                    <div className="shrink-0 rounded-xl border border-slate-200 bg-white p-2">
                      <QRCodeSVG value={buildKpi5sLocationUrl(location.id)} size={92} />
                    </div>
                    <dl className="min-w-0 space-y-2 text-sm">
                      <div>
                        <dt className="text-[11px] font-bold text-slate-400">Hạn chấm hằng tuần</dt>
                        <dd className="font-semibold text-slate-700">{deadlineLabel || <span className="font-normal text-slate-400">Chưa cấu hình</span>}</dd>
                      </div>
                      <div>
                        <dt className="text-[11px] font-bold text-slate-400">Người chấm hiện tại</dt>
                        <dd className="font-semibold text-slate-700">{resolveName(location.nguoi_cham_id)}</dd>
                      </div>
                    </dl>
                  </div>
                  <dl className="mt-3 space-y-2 border-t border-slate-100 pt-3 text-sm">
                    <div>
                      <dt className="text-[11px] font-bold text-slate-400">Đội ngũ dọn dẹp</dt>
                      <dd className="font-semibold text-slate-700">
                        {effectiveCleanerIds.length > 0 ? effectiveCleanerIds.map((uid) => resolveName(uid)).join(", ") : "— Chưa gán —"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-bold text-slate-400">Người giao</dt>
                      <dd className="font-semibold text-slate-700">{resolveName(location.assigned_by)}</dd>
                    </div>
                    {location.mo_ta && (
                      <div>
                        <dt className="text-[11px] font-bold text-slate-400">Mô tả</dt>
                        <dd className="flex items-start gap-1 text-slate-600"><MapPin size={13} className="mt-0.5 shrink-0" /> {location.mo_ta}</dd>
                      </div>
                    )}
                  </dl>
                </div>

                <div className="flex-1 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-extrabold text-sm text-slate-700">
                      <CalendarClock size={15} className="text-mod-600" /> Việc định kỳ tại vị trí này ({locationTemplates.length})
                    </div>
                    {canManageTemplatesHere && (
                      <button
                        onClick={openAddTemplate}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-brand-600 hover:bg-brand-700 text-white font-bold rounded-lg text-xs"
                      >
                        <Plus size={13} /> Thêm việc định kỳ
                      </button>
                    )}
                  </div>
                  {templateActionError && (
                    <div className="px-5 py-2 text-xs font-semibold text-red-600 bg-red-50 border-b border-red-100">{templateActionError}</div>
                  )}
                  {locationTemplates.length === 0 ? (
                    <div className="p-8 text-center text-slate-400 text-sm">
                      Chưa có việc định kỳ nào gắn với vị trí này.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {locationTemplates.map((t) => (
                        <div key={t.id} className="row-hover p-4 flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-extrabold text-slate-800">{t.tieu_de}</span>
                              {t.is_active ? <StatusBadge tone="valid" label="Đang áp dụng" size="xs" /> : <StatusBadge tone="draft" label="Tạm ngưng" size="xs" />}
                            </div>
                            {t.mo_ta && <p className="text-xs text-slate-500 mt-0.5">{t.mo_ta}</p>}
                            <div className="text-xs text-slate-500 mt-1">
                              {formatKpiTaskCadenceLabel(t)} · Hạn mỗi ngày {t.gio_han.slice(0, 5)} · Giao cho:{" "}
                              <strong className="text-slate-700">{resolveName(t.assigned_user_id)}</strong>
                            </div>
                          </div>
                          {canManageTemplatesHere && (
                            <div className="shrink-0 flex items-center gap-1.5">
                              <button
                                onClick={() => openEditTemplate(t)}
                                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 text-[11px] font-bold"
                              >
                                <Pencil size={11} /> Sửa
                              </button>
                              <button
                                onClick={() => void handleToggleTemplateActive(t)}
                                disabled={templateBusyId === t.id}
                                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 text-[11px] font-bold disabled:opacity-60"
                              >
                                <Power size={11} /> {t.is_active ? "Tạm ngưng" : "Kích hoạt lại"}
                              </button>
                              <button
                                onClick={() => setDeleteTemplateTarget(t)}
                                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold"
                              >
                                <Trash2 size={11} /> Xóa
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {appealTarget && (
        <ModalShell
          title="Khiếu nại về lần chấm điểm này"
          onClose={() => setAppealTarget(null)}
          maxWidth="md"
          footer={
            !appealSent ? (
              <>
                <button onClick={() => setAppealTarget(null)} className="px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">
                  Hủy
                </button>
                <button
                  onClick={() => void handleSendAppeal()}
                  disabled={appealSaving}
                  className="px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl shadow-md disabled:opacity-60"
                >
                  {appealSaving ? "Đang gửi..." : "Gửi khiếu nại"}
                </button>
              </>
            ) : (
              <button onClick={() => setAppealTarget(null)} className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-md">
                Đóng
              </button>
            )
          }
        >
          {appealSent ? (
            <p className="text-sm text-emerald-700">
              Đã gửi khiếu nại — theo dõi trạng thái ở mục &quot;Khiếu nại&quot; trong menu KPI.
            </p>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-slate-500">
                Về lần chấm tuần {formatWeekRangeLabel(appealTarget.tuan_bat_dau)}: <strong>{KPI_5S_RESULT_LABEL[appealTarget.ket_qua]}</strong>.
              </p>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">Nội dung khiếu nại *</label>
                <textarea
                  value={appealNoiDung}
                  onChange={(e) => setAppealNoiDung(e.target.value)}
                  rows={4}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-rose-500"
                  placeholder="Mô tả cụ thể vấn đề bạn muốn khiếu nại..."
                />
              </div>
              {appealError && <div className="text-xs font-semibold text-red-600">{appealError}</div>}
            </div>
          )}
        </ModalShell>
      )}

      {correctTarget && (
        <ModalShell
          title="Sửa kết quả lần chấm điểm này"
          onClose={() => setCorrectTarget(null)}
          maxWidth="md"
          footer={
            <>
              <button onClick={() => setCorrectTarget(null)} className="px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">
                Hủy
              </button>
              <button
                onClick={() => void handleSaveCorrect()}
                disabled={correctSaving}
                className="px-5 py-2.5 bg-brand-600 hover:bg-brand-700 text-white font-bold rounded-xl shadow-md disabled:opacity-60"
              >
                {correctSaving ? "Đang lưu..." : "Lưu kết quả mới"}
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <p className="text-xs text-slate-500">
              Tuần {formatWeekRangeLabel(correctTarget.tuan_bat_dau)} — kết quả gốc: <strong>{KPI_5S_RESULT_LABEL[correctTarget.ket_qua]}</strong>.
              Dùng khi được báo lỗi ngoài luồng app (chấm nhầm, khiếu nại đã xác minh...) — thao
              tác này tự ghi lại 1 dòng trong mục &quot;Khiếu nại&quot; làm bằng chứng.
            </p>
            <Kpi5sResultPicker
              ketQua={correctKetQua}
              onKetQuaChange={setCorrectKetQua}
              lyDo={correctLyDo}
              onLyDoChange={setCorrectLyDo}
              disabled={correctSaving}
            />
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1.5">Ghi chú thêm (tuỳ chọn)</label>
              <textarea
                value={correctGhiChu}
                onChange={(e) => setCorrectGhiChu(e.target.value)}
                rows={2}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600"
                placeholder="Vd: đã xác minh qua ảnh thực tế..."
              />
            </div>
            {correctError && <div className="text-xs font-semibold text-red-600">{correctError}</div>}
          </div>
        </ModalShell>
      )}

      {proposeTarget && (
        <ModalShell
          title="Đề xuất sửa kết quả"
          onClose={() => setProposeTarget(null)}
          maxWidth="md"
          footer={
            <>
              <button onClick={() => setProposeTarget(null)} className="px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">
                Hủy
              </button>
              <button
                onClick={() => void handleSavePropose()}
                disabled={proposeSaving}
                className="px-5 py-2.5 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-xl shadow-md disabled:opacity-60"
              >
                {proposeSaving ? "Đang gửi..." : "Gửi đề xuất — chờ duyệt"}
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <p className="text-xs text-slate-500">
              Tuần {formatWeekRangeLabel(proposeTarget.eval.tuan_bat_dau)} — kết quả gốc:{" "}
              <strong>{KPI_5S_RESULT_LABEL[proposeTarget.eval.ket_qua]}</strong>. Đề xuất này CHƯA có hiệu lực ngay —
              lãnh đạo phòng ban (hoặc admin) sẽ duyệt/từ chối tại mục &quot;Khiếu nại&quot;.
            </p>
            <Kpi5sResultPicker
              ketQua={proposeKetQua}
              onKetQuaChange={setProposeKetQua}
              lyDo={proposeLyDo}
              onLyDoChange={setProposeLyDo}
              disabled={proposeSaving}
            />
            {proposeError && <div className="text-xs font-semibold text-red-600">{proposeError}</div>}
          </div>
        </ModalShell>
      )}

      {showTemplateForm && factoryId && user && location && (
        <TemplateFormModal
          factoryId={factoryId}
          createdBy={user.id}
          groups={templateGroups}
          candidates={candidates}
          departments={departments}
          kpi5sLocations={[location]}
          fixedKpi5sLocationId={location.id}
          editing={editingTemplate}
          onClose={() => { setShowTemplateForm(false); setEditingTemplate(null) }}
          onSaved={handleTemplateSaved}
        />
      )}

      {deleteTemplateTarget && (
        <ModalShell
          title="Xóa việc định kỳ"
          onClose={() => setDeleteTemplateTarget(null)}
          maxWidth="sm"
          footer={
            <>
              <button onClick={() => setDeleteTemplateTarget(null)} className="px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">
                Không
              </button>
              <button
                onClick={() => void handleDeleteTemplate()}
                disabled={templateBusyId === deleteTemplateTarget.id}
                className="px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl shadow-md disabled:opacity-60"
              >
                {templateBusyId === deleteTemplateTarget.id ? "Đang xóa..." : "Xác nhận xóa"}
              </button>
            </>
          }
        >
          <p className="text-sm text-slate-600">
            Xóa <strong>&quot;{deleteTemplateTarget.tieu_de}&quot;</strong> — các công việc đã sinh
            ra trước đó vẫn giữ nguyên (không bị xóa), chỉ ngừng sinh thêm từ ngày mai. Bạn có
            chắc chắn?
          </p>
        </ModalShell>
      )}
    </KpiShell>
  )
}
