"use client"

// Tab "Việc định kỳ" — CRUD kpi_task_templates (chỉ kpi.manage_config/admin) + đăng ký/quản lý
// "Người thay thế tạm thời" (kpi_user_substitutions, mọi user tự đăng ký cho chính mình).
// Xem đầy đủ .claude/rules/27-kpi-module.md mục "Việc định kỳ theo nhóm" + "Người thay thế
// tạm thời".

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { CalendarClock, Plus, Power, RefreshCw, Repeat, Target, UserCog } from "lucide-react"
import { getActiveFactoryId, hasPermission, hydrateActiveSession, type SessionUser } from "@/lib/auth"
import { formatDateDisplay } from "@/lib/date-utils"
import { PageHeaderBanner } from "@/app/dashboard/_components/page-header-banner"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"
import { RowAction } from "@/app/dashboard/_components/doc-ui/row-action"
import { IconAction, IconActionGroup } from "@/app/dashboard/_components/doc-ui/icon-action"
import { ExpandHeaderCell, ExpandableRow } from "@/app/dashboard/_components/doc-ui/expandable-row"
import { ModalShell } from "@/app/dashboard/_components/modal-shell"
import { KpiShell } from "@/app/dashboard/kpi/_components/kpi-shell"
import {
  fetchDepartmentOptions,
  resolveMyLeaderDepartmentId,
  type DepartmentOption,
} from "@/lib/kpi-department-leaders"
import { fetchKpi5sLocations, type Kpi5sLocation } from "@/lib/kpi-5s"
import {
  formatKpiDateTime,
  getKpiErrorMessage,
  KPI_MODULE_LABEL,
  KPI_REPORT_REQ_LABEL,
  loadKpiTaskCandidates,
  type KpiTaskCandidate,
} from "@/lib/kpi-tasks"
import {
  deleteKpiTaskTemplate,
  deleteKpiUserSubstitution,
  ensureTodayKpiTaskInstances,
  fetchKpiTaskTemplates,
  fetchKpiUserSubstitutions,
  fetchPendingSubstitutionsForApprover,
  KPI_WEEKDAY_OPTIONS,
  loadAllPersonnelGroups,
  setKpiTaskTemplateActive,
  type KpiGroupOption,
  type KpiTaskTemplate,
  type KpiUserSubstitution,
} from "@/lib/kpi-templates"
import { TemplateFormModal } from "./_components/template-form-modal"
import { SubstitutionFormModal } from "./_components/substitution-form-modal"
import { PendingSubstitutionsBanner } from "@/app/dashboard/kpi/_components/pending-substitutions-banner"
import { KpiDoKhoBadge } from "@/app/dashboard/kpi/_components/kpi-do-kho-picker"

// Lịch lặp của 1 việc định kỳ — ghi bằng chữ gọn (người dùng chê 7 ô ngày rối mắt, 2026-11-28).
const SHORT_WEEKDAY: Record<number, string> = { 1: "T2", 2: "T3", 3: "T4", 4: "T5", 5: "T6", 6: "T7", 7: "CN" }
function cadenceText(t: KpiTaskTemplate): string {
  if (t.cadence_type === "interval") {
    return `Mỗi ${t.interval_days} ngày${t.anchor_date ? ` (từ ${formatDateDisplay(t.anchor_date)})` : ""}`
  }
  if (t.cadence_type === "day_of_month") return `Ngày ${(t.days_of_month || []).join(", ")} hàng tháng`
  const days = KPI_WEEKDAY_OPTIONS.filter((d) => t.apply_weekdays.includes(d))
  if (days.length === 7) return "Hằng ngày"
  if (days.length === 6 && !days.includes(7)) return "T2 – T7"
  if (days.length === 0) return "—"
  return days.map((d) => SHORT_WEEKDAY[d]).join(", ")
}

export default function KpiTemplatesPage() {
  const searchParams = useSearchParams()
  const [factoryId, setFactoryId] = useState<string | null>(null)
  const [user, setUser] = useState<SessionUser | null>(null)
  const [loading, setLoading] = useState(true)

  // Deep-link từ Bell ("Đăng ký thay thế chờ bạn duyệt" → ?tab=substitutions) — ưu tiên query
  // param ngay từ lần render đầu, không đợi effect "mặc định cho người không quản lý" bên dưới.
  const [subTab, setSubTab] = useState<"templates" | "substitutions">(() =>
    searchParams.get("tab") === "substitutions" ? "substitutions" : "templates",
  )
  const [templates, setTemplates] = useState<KpiTaskTemplate[]>([])
  const [substitutions, setSubstitutions] = useState<KpiUserSubstitution[]>([])
  const [groups, setGroups] = useState<KpiGroupOption[]>([])
  const [candidates, setCandidates] = useState<KpiTaskCandidate[]>([])
  const [departments, setDepartments] = useState<DepartmentOption[]>([])
  const [pendingSubs, setPendingSubs] = useState<KpiUserSubstitution[]>([])
  const [myLeaderDepartmentId, setMyLeaderDepartmentId] = useState<string | null>(null)
  // Tải 1 lần ở trang cha, truyền xuống TemplateFormModal — field "Vị trí 5S liên quan" (tuỳ
  // chọn), mirror cách tasks/page.tsx đã làm cho "Việc đột xuất 5S".
  const [kpi5sLocations, setKpi5sLocations] = useState<Kpi5sLocation[]>([])
  const [dataLoading, setDataLoading] = useState(true)
  const [dataError, setDataError] = useState<string | null>(null)

  const [editingTemplate, setEditingTemplate] = useState<KpiTaskTemplate | null>(null)
  const [showTemplateForm, setShowTemplateForm] = useState(false)
  const [showSubForm, setShowSubForm] = useState(false)
  const [deleteTemplateTarget, setDeleteTemplateTarget] = useState<KpiTaskTemplate | null>(null)
  const [deleteSubTarget, setDeleteSubTarget] = useState<KpiUserSubstitution | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [expandedTplIds, setExpandedTplIds] = useState<Set<string>>(new Set())
  const [actionError, setActionError] = useState<string | null>(null)
  const [syncingToday, setSyncingToday] = useState(false)
  const [syncTodayMessage, setSyncTodayMessage] = useState<string | null>(null)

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
      const [templateRows, subRows, groupRows, candidateData, deptRows, leaderDeptId, locationRows] = await Promise.all([
        fetchKpiTaskTemplates(fid),
        fetchKpiUserSubstitutions(fid),
        loadAllPersonnelGroups(fid),
        loadKpiTaskCandidates(fid),
        fetchDepartmentOptions(),
        resolveMyLeaderDepartmentId(uid, fid),
        fetchKpi5sLocations(fid),
      ])
      setTemplates(templateRows)
      setSubstitutions(subRows)
      setGroups(groupRows)
      setCandidates(candidateData.people)
      setDepartments(deptRows)
      setMyLeaderDepartmentId(leaderDeptId)
      setKpi5sLocations(locationRows)
    } catch (err) {
      setDataError(getKpiErrorMessage(err, "Không tải được dữ liệu."))
    } finally {
      setDataLoading(false)
    }
  }, [])

  // Đăng ký "cho_duyet" mà CHÍNH người xem cần xử lý — tách riêng vì phụ thuộc user.id (không có
  // ở loadData chung, và RLS đã tự giới hạn tập nhìn thấy theo đúng người này).
  const loadPendingSubs = useCallback(async (fid: string, uid: string) => {
    try {
      setPendingSubs(await fetchPendingSubstitutionsForApprover(uid, fid))
    } catch {
      // im lặng — banner chỉ là tiện ích, không chặn phần còn lại của trang
    }
  }, [])

  useEffect(() => {
    if (factoryId && user) void loadData(factoryId, user.id)
  }, [factoryId, user, loadData])

  useEffect(() => {
    if (factoryId && user) void loadPendingSubs(factoryId, user.id)
  }, [factoryId, user, loadPendingSubs])

  // Mặc định sub-tab: người không quản lý được "Việc định kỳ" (không phải admin/kpi.manage_config/
  // lãnh đạo phòng ban) chỉ cần vào đây để tự đăng ký "Người thay thế tạm thời" — mở thẳng đúng
  // sub-tab đó thay vì "Việc định kỳ" (đọc được nhưng không thao tác gì được). Chỉ áp dụng MỘT
  // LẦN ngay sau khi biết đủ quyền, không ép lại nếu người dùng đã tự chuyển tab.
  const defaultSubTabAppliedRef = useRef(false)
  useEffect(() => {
    if (defaultSubTabAppliedRef.current) return
    if (!factoryId || !user || dataLoading) return
    defaultSubTabAppliedRef.current = true
    const manage = user.role === "admin" || hasPermission(user, "kpi.manage_config") || myLeaderDepartmentId != null
    if (!manage) setSubTab("substitutions")
  }, [factoryId, user, dataLoading, myLeaderDepartmentId])

  const nameByUserId = useMemo(() => {
    const map: Record<string, string> = Object.fromEntries(candidates.map((c) => [c.userId, c.ten]))
    if (user) map[user.id] = user.full_name || user.username || map[user.id] || "Bạn"
    return map
  }, [candidates, user])
  const resolveName = useCallback((uid: string) => nameByUserId[uid] || `Người dùng ${uid.slice(0, 8)}`, [nameByUserId])
  const groupNameById = useMemo(() => Object.fromEntries(groups.map((g) => [g.id, g.name])), [groups])
  const locationById = useMemo(
    () => Object.fromEntries(kpi5sLocations.map((l) => [l.id, l])),
    [kpi5sLocations],
  )
  const templateTitleById = useMemo(() => Object.fromEntries(templates.map((t) => [t.id, t.tieu_de])), [templates])

  if (loading) return <div className="p-12 text-center text-slate-400">Đang tải...</div>

  const isAdmin = user?.role === "admin"
  const isDeptLeader = myLeaderDepartmentId != null
  // Khớp đúng RLS kpi_task_templates_insert/update/delete (migration
  // 20260807_kpi_department_scoping.sql) — admin HOẶC kpi.manage_config HOẶC lãnh đạo phòng ban
  // (bất kỳ phòng ban nào, vì template tự khai báo phong_ban_id riêng khi tạo).
  const canManageTemplates = isAdmin || hasPermission(user, "kpi.manage_config") || isDeptLeader
  const canChooseOriginal = isAdmin || hasPermission(user, "kpi.assign")

  const handleToggleActive = async (t: KpiTaskTemplate) => {
    setBusyId(t.id)
    setActionError(null)
    try {
      await setKpiTaskTemplateActive(t.id, !t.is_active)
      if (factoryId && user) await loadData(factoryId, user.id)
    } catch (err) {
      setActionError(getKpiErrorMessage(err, "Không cập nhật được trạng thái."))
    } finally {
      setBusyId(null)
    }
  }

  const handleDeleteTemplate = async () => {
    if (!deleteTemplateTarget) return
    setBusyId(deleteTemplateTarget.id)
    setActionError(null)
    try {
      await deleteKpiTaskTemplate(deleteTemplateTarget.id)
      setDeleteTemplateTarget(null)
      if (factoryId && user) await loadData(factoryId, user.id)
    } catch (err) {
      setActionError(getKpiErrorMessage(err, "Không xóa được việc định kỳ."))
    } finally {
      setBusyId(null)
    }
  }

  const handleDeleteSub = async () => {
    if (!deleteSubTarget) return
    setBusyId(deleteSubTarget.id)
    setActionError(null)
    try {
      await deleteKpiUserSubstitution(deleteSubTarget.id)
      setDeleteSubTarget(null)
      if (factoryId && user) await loadData(factoryId, user.id)
    } catch (err) {
      setActionError(getKpiErrorMessage(err, "Không hủy được đăng ký."))
    } finally {
      setBusyId(null)
    }
  }

  const canManageSub = (s: KpiUserSubstitution) => isAdmin || s.original_user_id === user?.id || s.created_by === user?.id

  const handleSyncToday = async () => {
    if (!factoryId || !user) return
    setSyncingToday(true)
    setSyncTodayMessage(null)
    setActionError(null)
    try {
      const created = await ensureTodayKpiTaskInstances(factoryId)
      setSyncTodayMessage(
        created > 0 ? `Đã sinh ${created} việc định kỳ mới cho hôm nay.` : "Không có việc mới nào cần sinh — mọi việc định kỳ hôm nay đã được tạo.",
      )
      await loadData(factoryId, user.id)
    } catch (err) {
      setActionError(getKpiErrorMessage(err, "Không sinh được việc hôm nay."))
    } finally {
      setSyncingToday(false)
      setTimeout(() => setSyncTodayMessage(null), 5000)
    }
  }

  // Sau khi thêm/sửa template hoặc đăng ký người thay thế, chủ động sinh lại việc hôm nay ngay
  // trong phiên hiện tại (authenticated) — không chờ 1 tab MỚI mở app mới kích hoạt. Đây là
  // hành động phụ trợ, lỗi không chặn việc đóng modal / tải lại danh sách.
  const syncTodaySilently = async (fid: string) => {
    try {
      await ensureTodayKpiTaskInstances(fid)
    } catch {
      // im lặng — nút "Sinh việc hôm nay ngay" vẫn còn đó cho người dùng chủ động thử lại
    }
  }

  const bannerBtn = "flex h-9 items-center gap-1.5 rounded-xl bg-white px-3.5 text-[13px] font-bold text-mod-800 shadow-sm hover:bg-mod-50 disabled:opacity-60"
  const templateActions = (t: KpiTaskTemplate) =>
    canManageTemplates ? (
      <IconActionGroup>
        <RowAction kind="edit" label="Sửa việc định kỳ" onClick={() => { setEditingTemplate(t); setShowTemplateForm(true) }} />
        <IconAction
          icon={Power}
          label={t.is_active ? "Tạm ngưng" : "Kích hoạt lại"}
          tone="neutral"
          loading={busyId === t.id}
          disabled={busyId === t.id}
          onClick={() => void handleToggleActive(t)}
        />
        <RowAction kind="delete" label="Xóa việc định kỳ" onClick={() => setDeleteTemplateTarget(t)} />
      </IconActionGroup>
    ) : null

  return (
    <KpiShell
      banner={
        <PageHeaderBanner
          title="Việc định kỳ"
          subtitle="Việc lặp lại theo lịch, tự sinh mỗi ngày — và đăng ký người thay thế tạm thời khi về tua/nghỉ phép"
          theme="violet"
          icon={Repeat}
          action={
            subTab === "templates" ? (
              canManageTemplates ? (
                <>
                  <button onClick={() => void handleSyncToday()} disabled={syncingToday || !factoryId} className={bannerBtn}>
                    <RefreshCw size={14} className={syncingToday ? "animate-spin" : undefined} />
                    {syncingToday ? "Đang sinh việc..." : "Sinh việc hôm nay ngay"}
                  </button>
                  <button onClick={() => { setEditingTemplate(null); setShowTemplateForm(true) }} className={bannerBtn}>
                    <Plus size={15} /> Thêm việc định kỳ
                  </button>
                </>
              ) : undefined
            ) : (
              <button onClick={() => setShowSubForm(true)} className={bannerBtn}>
                <Plus size={15} /> Đăng ký người thay thế
              </button>
            )
          }
        />
      }
    >
      <div className="space-y-4">
        <SegmentedTabs
          ariaLabel="Chọn mục Việc định kỳ"
          value={subTab}
          onChange={setSubTab}
          size="sm"
          items={[
            { key: "templates", label: "Việc định kỳ", icon: CalendarClock },
            { key: "substitutions", label: "Người thay thế tạm thời", icon: UserCog, count: pendingSubs.length, alertCount: true },
          ]}
        />

        {syncTodayMessage && (
          <div className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-2 text-[13px] font-semibold text-teal-800">{syncTodayMessage}</div>
        )}
        {actionError && <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-2 text-sm font-semibold text-red-600">{actionError}</div>}

        {pendingSubs.length > 0 && (
          <PendingSubstitutionsBanner
            items={pendingSubs}
            resolveName={resolveName}
            onChanged={() => { if (factoryId && user) { void loadData(factoryId, user.id); void loadPendingSubs(factoryId, user.id) } }}
          />
        )}

        {dataLoading ? (
          <ListState kind="loading" message="Đang tải việc định kỳ..." />
        ) : dataError ? (
          <ListState kind="error" message={dataError} onRetry={() => { if (factoryId && user) void loadData(factoryId, user.id) }} />
        ) : subTab === "templates" ? (
          templates.length === 0 ? (
            <ListState kind="empty" message="Chưa có việc định kỳ nào." />
          ) : (
            <>
              {/* Máy tính: bảng gọn — mô tả / yêu cầu báo cáo / mục tiêu nằm trong dòng xổ */}
              <div className="hidden md:block">
                <ResponsiveTableWrapper>
                  <table className="enterprise-table dense min-w-[860px]">
                    <thead>
                      <tr>
                        <th>Việc</th>
                        <th>Giao cho</th>
                        <th>Lịch lặp</th>
                        <th>Hạn giờ</th>
                        <th>Trạng thái</th>
                        <ExpandHeaderCell>{canManageTemplates ? "Thao tác" : ""}</ExpandHeaderCell>
                      </tr>
                    </thead>
                    <tbody>
                      {templates.map((t) => (
                        <ExpandableRow
                          key={t.id}
                          expanded={expandedTplIds.has(t.id)}
                          onToggle={() =>
                            setExpandedTplIds((prev) => {
                              const next = new Set(prev)
                              if (next.has(t.id)) next.delete(t.id)
                              else next.add(t.id)
                              return next
                            })
                          }
                          canExpand={!!t.mo_ta || t.yeu_cau_bao_cao.length > 0 || t.muc_tieu_so_luong != null}
                          colSpan={6}
                          label="Xem mô tả"
                          endCell={templateActions(t)}
                          detail={
                            <div className="space-y-1.5 text-[13px] text-slate-600">
                              {t.mo_ta && <div className="whitespace-pre-wrap">{t.mo_ta}</div>}
                              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-slate-500">
                                {t.yeu_cau_bao_cao.length > 0 && (
                                  <span>Yêu cầu báo cáo: <strong className="text-slate-700">{t.yeu_cau_bao_cao.map((r) => KPI_REPORT_REQ_LABEL[r]).join(", ")}</strong></span>
                                )}
                                {t.muc_tieu_so_luong != null && (
                                  <span className="inline-flex items-center gap-1"><Target size={11} /> Mục tiêu: <strong className="text-slate-700">{t.muc_tieu_so_luong}</strong></span>
                                )}
                              </div>
                            </div>
                          }
                        >
                          <td className={`min-w-[260px] ${t.is_active ? "" : "opacity-60"}`}>
                            <div className="font-semibold text-slate-800">{t.tieu_de} <KpiDoKhoBadge value={t.do_kho} /></div>
                            <div className="mt-0.5 text-[11.5px] text-slate-500">
                              {[groupNameById[t.group_id] || "—", t.module_code ? KPI_MODULE_LABEL[t.module_code] || t.module_code : null, t.kpi_5s_location_id ? `5S ${locationById[t.kpi_5s_location_id]?.ma_vi_tri || "—"}` : null]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                          </td>
                          <td className={`whitespace-nowrap text-slate-700 ${t.is_active ? "" : "opacity-60"}`}>{resolveName(t.assigned_user_id)}</td>
                          <td className={`whitespace-nowrap text-slate-700 ${t.is_active ? "" : "opacity-60"}`}>{cadenceText(t)}</td>
                          <td className={`whitespace-nowrap tabular-nums text-slate-700 ${t.is_active ? "" : "opacity-60"}`}>{t.gio_han.slice(0, 5)}</td>
                          <td>{t.is_active ? <StatusBadge tone="valid" label="Đang áp dụng" /> : <StatusBadge tone="draft" label="Tạm ngưng" />}</td>
                        </ExpandableRow>
                      ))}
                    </tbody>
                  </table>
                </ResponsiveTableWrapper>
              </div>
              {/* Điện thoại: hàng gọn */}
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm md:hidden">
                <div className="divide-y divide-slate-100">
                  {templates.map((t) => (
                    <div key={t.id} className={`px-3 py-2.5 ${t.is_active ? "" : "opacity-60"}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 text-[13.5px] font-semibold leading-snug text-slate-800">
                          {t.tieu_de} <KpiDoKhoBadge value={t.do_kho} />
                        </div>
                        {t.is_active ? <StatusBadge tone="valid" label="Đang áp dụng" size="xs" /> : <StatusBadge tone="draft" label="Tạm ngưng" size="xs" />}
                      </div>
                      <div className="mt-1 text-[12px] text-slate-600">
                        {resolveName(t.assigned_user_id)} · {cadenceText(t)} · hạn {t.gio_han.slice(0, 5)}
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <div className="min-w-0 truncate text-[11.5px] text-slate-400">
                              {[groupNameById[t.group_id] || "—", t.module_code ? KPI_MODULE_LABEL[t.module_code] || t.module_code : null, t.kpi_5s_location_id ? `5S ${locationById[t.kpi_5s_location_id]?.ma_vi_tri || "—"}` : null]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                        {templateActions(t)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )
        ) : substitutions.length === 0 ? (
          <ListState kind="empty" message="Chưa có đăng ký nào." />
        ) : (
          <ResponsiveTableWrapper>
            <table className="enterprise-table dense min-w-[820px]">
              <thead>
                <tr>
                  <th>Người vắng → Người thay</th>
                  <th>Thời gian</th>
                  <th>Phạm vi</th>
                  <th>Trạng thái</th>
                  <th>Lý do</th>
                  <th className="text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {substitutions.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <div className="font-semibold text-slate-800">
                        {resolveName(s.original_user_id)} <span className="font-normal text-slate-400">→</span> {resolveName(s.substitute_user_id)}
                      </div>
                      <div className="text-[11px] text-slate-400">Đăng ký lúc {formatKpiDateTime(s.created_at)}</div>
                    </td>
                    <td className="whitespace-nowrap">{s.tu_ngay} — {s.den_ngay}</td>
                    <td>{s.template_id ? `Chỉ: ${templateTitleById[s.template_id] || "—"}` : "Tất cả việc định kỳ"}</td>
                    <td><StatusBadge domain="kpi_substitution" status={s.trang_thai} /></td>
                    <td className="max-w-[260px]">
                      {s.ly_do ? <span className="italic text-slate-600">&quot;{s.ly_do}&quot;</span> : <span className="text-slate-400">—</span>}
                      {s.trang_thai === "tu_choi" && s.ly_do_tu_choi && (
                        <div className="text-[11.5px] text-rose-600">Lý do từ chối: {s.ly_do_tu_choi}</div>
                      )}
                    </td>
                    <td className="w-px whitespace-nowrap text-right">
                      {canManageSub(s) && (
                        <IconActionGroup>
                          <RowAction kind="delete" label="Hủy đăng ký" onClick={() => setDeleteSubTarget(s)} />
                        </IconActionGroup>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ResponsiveTableWrapper>
        )}
      </div>

      {showTemplateForm && factoryId && user && (
        <TemplateFormModal
          factoryId={factoryId}
          createdBy={user.id}
          groups={groups}
          candidates={candidates}
          departments={departments}
          kpi5sLocations={kpi5sLocations}
          editing={editingTemplate}
          onClose={() => setShowTemplateForm(false)}
          onSaved={() => {
            setShowTemplateForm(false)
            if (factoryId && user) void syncTodaySilently(factoryId).then(() => loadData(factoryId, user.id))
          }}
        />
      )}

      {showSubForm && factoryId && user && (
        <SubstitutionFormModal
          factoryId={factoryId}
          createdBy={user.id}
          candidates={candidates}
          templates={templates}
          canChooseOriginal={canChooseOriginal}
          defaultOriginalUserId={user.id}
          onClose={() => setShowSubForm(false)}
          onSaved={() => {
            setShowSubForm(false)
            if (factoryId && user) void syncTodaySilently(factoryId).then(() => loadData(factoryId, user.id))
          }}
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
                disabled={busyId === deleteTemplateTarget.id}
                className="px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl shadow-md disabled:opacity-60"
              >
                {busyId === deleteTemplateTarget.id ? "Đang xóa..." : "Xác nhận xóa"}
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

      {deleteSubTarget && (
        <ModalShell
          title="Hủy đăng ký người thay thế"
          onClose={() => setDeleteSubTarget(null)}
          maxWidth="sm"
          footer={
            <>
              <button onClick={() => setDeleteSubTarget(null)} className="px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">
                Không
              </button>
              <button
                onClick={() => void handleDeleteSub()}
                disabled={busyId === deleteSubTarget.id}
                className="px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl shadow-md disabled:opacity-60"
              >
                {busyId === deleteSubTarget.id ? "Đang hủy..." : "Xác nhận hủy"}
              </button>
            </>
          }
        >
          <p className="text-sm text-slate-600">
            Hủy đăng ký thay thế cho <strong>{resolveName(deleteSubTarget.original_user_id)}</strong>{" "}
            — từ giờ việc định kỳ sẽ lại sinh đúng cho người gốc. Bạn có chắc chắn?
          </p>
        </ModalShell>
      )}
    </KpiShell>
  )
}
