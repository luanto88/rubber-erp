"use client"

// Tab "Công việc" — danh sách (Việc của tôi / Tất cả công việc) + view Lịch theo hạn.
// Xem đầy đủ kiến trúc/roadmap tại .claude/rules/27-kpi-module.md.

import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowRightLeft, Bell, CalendarDays, ClipboardList, List, Plus, Search, X } from "lucide-react"
import { getActiveFactoryId, hasPermission, hydrateActiveSession, type SessionUser } from "@/lib/auth"
import { supabase } from "@/lib/supabase"
import { getTodayISODate } from "@/lib/date-utils"
import { FilterBar } from "@/app/dashboard/_components/filter-bar"
import { FilterMultiSelect } from "@/app/dashboard/_components/filter-multi-select"
import { KpiShell } from "@/app/dashboard/kpi/_components/kpi-shell"
import { KpiProgressBar } from "@/app/dashboard/kpi/_components/kpi-progress-bar"
import { PageHeaderBanner } from "@/app/dashboard/_components/page-header-banner"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"
import { RowAction } from "@/app/dashboard/_components/doc-ui/row-action"
import { IconAction, IconActionGroup } from "@/app/dashboard/_components/doc-ui/icon-action"
import { ExpandAllToggle, ExpandHeaderCell, ExpandableRow } from "@/app/dashboard/_components/doc-ui/expandable-row"
import { normalizeSearchText } from "@/lib/text-normalize"
import { fetchDepartmentOptions, resolveMyLeaderDepartmentId, type DepartmentOption } from "@/lib/kpi-department-leaders"
import { fetchKpi5sLocations, type Kpi5sLocation } from "@/lib/kpi-5s"
import {
  averageTaskProgress,
  fetchKpiTaskMembersByTaskIds,
  fetchKpiTasks,
  fetchMyActiveTaskIds,
  fetchPendingIncomingTransfers,
  formatKpiDateTime,
  daysOverdue,
  isTaskDueSoon,
  isTaskOverdue,
  matchesKpiTaskHighlight,
  KPI_STATUS_LABEL,
  KPI_TASK_HIGHLIGHT_LABEL,
  loadKpiTaskCandidates,
  type KpiTask,
  type KpiTaskCandidate,
  type KpiTaskCandidateGroup,
  type KpiTaskHighlight,
  type KpiTaskMember,
  type KpiTaskStatus,
} from "@/lib/kpi-tasks"
import { sendKpiNotify } from "@/lib/kpi-notify"
import { KpiTaskFormModal } from "./_components/kpi-task-form-modal"
import { KpiTaskCalendar } from "./_components/kpi-task-calendar"
import { KpiDoKhoBadge } from "@/app/dashboard/kpi/_components/kpi-do-kho-picker"

const STATUS_OPTIONS: KpiTaskStatus[] = ["moi_giao", "dang_thuc_hien", "cho_nghiem_thu", "tra_ve", "hoan_thanh", "huy"]

// Avatar chữ cái đầu tên (chồng nhau) cho cột "Thực hiện" — chỉ trình bày.
const AVATAR_COLORS = ["#6b5fb3", "#0284c7", "#059669", "#d97706", "#db2777"]
function MemberAvatars({ names }: { names: string[] }) {
  if (names.length === 0) return <span className="text-xs text-slate-400">Chưa gán</span>
  const shown = names.slice(0, 4)
  return (
    <span className="inline-flex -space-x-1.5" title={names.join(", ")}>
      {shown.map((n, i) => (
        <span
          key={`${n}-${i}`}
          className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-white text-[10px] font-extrabold text-white"
          style={{ background: AVATAR_COLORS[i % AVATAR_COLORS.length] }}
        >
          {(n.trim().split(/\s+/).pop() || "?").charAt(0).toUpperCase()}
        </span>
      ))}
      {names.length > shown.length && (
        <span className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-slate-200 text-[10px] font-extrabold text-slate-600">
          +{names.length - shown.length}
        </span>
      )}
    </span>
  )
}

function DueCell({ task }: { task: KpiTask }) {
  const overdue = isTaskOverdue(task)
  const dueSoon = isTaskDueSoon(task)
  const days = daysOverdue(task)
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className={`whitespace-nowrap text-xs font-semibold ${overdue ? "text-red-600" : dueSoon ? "text-amber-700" : "text-slate-600"}`}>
        {formatKpiDateTime(task.han_hoan_thanh)}
      </span>
      {days !== null && days > 0 ? (
        <StatusBadge tone="danger" label={`Quá hạn ${days} ngày`} size="xs" />
      ) : dueSoon ? (
        <StatusBadge tone="warn" label="Sắp hạn" size="xs" />
      ) : null}
    </span>
  )
}

type PrimaryGroupRow = {
  group_id: string
  personnel_groups: Array<{ name: string | null }> | null
}

export default function KpiTasksPage() {
  const router = useRouter()
  const searchParams = useSearchParams()

  const [factoryId, setFactoryId] = useState<string | null>(null)
  const [user, setUser] = useState<SessionUser | null>(null)
  const [loading, setLoading] = useState(true)

  const [tasks, setTasks] = useState<KpiTask[]>([])
  const [members, setMembers] = useState<KpiTaskMember[]>([])
  const [myActiveTaskIds, setMyActiveTaskIds] = useState<Set<string>>(new Set())
  const [pendingIncomingTaskIds, setPendingIncomingTaskIds] = useState<Set<string>>(new Set())
  const [candidates, setCandidates] = useState<{ people: KpiTaskCandidate[]; groups: KpiTaskCandidateGroup[] }>({
    people: [],
    groups: [],
  })
  const [myLeaderDepartmentId, setMyLeaderDepartmentId] = useState<string | null>(null)
  const [departments, setDepartments] = useState<DepartmentOption[]>([])
  // Tải 1 lần ở trang cha, truyền xuống KpiTaskFormModal — tránh fetch lại mỗi lần mở modal
  // "Giao việc mới" (field "Vị trí 5S liên quan" cho việc đột xuất 5S).
  const [kpi5sLocations, setKpi5sLocations] = useState<Kpi5sLocation[]>([])

  const [tab, setTab] = useState<"today" | "mine" | "all" | "history">(() =>
    searchParams.get("tab") === "all" ? "all" : searchParams.get("tab") === "mine" ? "mine" : "today",
  )
  // "Highlight" — bấm 1 mục ở Bell/trang chủ KPI (vd "Việc sắp hết hạn (2)") phải lọc ĐÚNG danh
  // sách mục đó, không rơi về "Việc của tôi" chung chung (bug thật 2026-08-19). Có mặt = ghi đè
  // hoàn toàn hiển thị theo tab, không kết hợp với today/mine/all.
  const highlightParam = searchParams.get("highlight")
  const highlight: KpiTaskHighlight | null =
    highlightParam && highlightParam in KPI_TASK_HIGHLIGHT_LABEL ? (highlightParam as KpiTaskHighlight) : null
  const [view, setView] = useState<"list" | "calendar">("list")
  const [statusFilter, setStatusFilter] = useState<KpiTaskStatus[]>([])
  const [showCreate, setShowCreate] = useState(false)
  const [dataLoading, setDataLoading] = useState(true)
  const [primaryGroupName, setPrimaryGroupName] = useState<string | null>(null)
  const [primaryGroupChecked, setPrimaryGroupChecked] = useState(false)
  // Nút "Nhắc nhở" thủ công inline trên từng thẻ — chỉ Telegram, khoá tạm 45s/việc sau khi bấm
  // (state cục bộ, không ghi DB) để tránh gửi trùng do double-click.
  const [remindCooldownIds, setRemindCooldownIds] = useState<Set<string>>(new Set())
  // Chỉ trình bày (U11): ô tìm lọc phía máy + dòng đang xổ.
  const [search, setSearch] = useState("")
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())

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

  const isAdmin = user?.role === "admin"
  // Mặc định role "Quản lý" được cấp sẵn kpi.assign/kpi.view_all rộng rãi (xem ROLE_DEFAULTS,
  // src/lib/auth.ts) — quá rộng so với yêu cầu "chỉ Admin + lãnh đạo phòng ban". `myLeaderDepartmentId`
  // tự phát hiện qua đúng chuc_vu/chuc_vu_chinh_quyen trong maintenance_staff (xem
  // src/lib/kpi-department-leaders.ts) — chỉ admin hoặc đúng lãnh đạo phòng ban mới còn thấy nút
  // "Giao việc mới"/"Tất cả công việc", khớp đúng RLS `kpi_tasks_insert` ở DB.
  const isDeptLeader = myLeaderDepartmentId != null
  // Banner "Nhóm chính" — chuyển từ Tổng quan cũ (/dashboard/kpi) sang đây theo Fix 6 (đổi default
  // landing sang "Việc của tôi"). Lỗi/thiếu migration bị nuốt êm — chỉ là gợi ý phụ.
  const loadPrimaryGroup = useCallback(async (fid: string, userId: string) => {
    try {
      const { data } = await supabase
        .from("personnel_group_members")
        .select("group_id, personnel_groups(name), maintenance_staff!inner(profile_id)")
        .eq("factory_id", fid)
        .eq("is_primary", true)
        .eq("maintenance_staff.profile_id", userId)
        .maybeSingle()
      const row = data as PrimaryGroupRow | null
      setPrimaryGroupName(row?.personnel_groups?.[0]?.name?.trim() || null)
    } catch {
      setPrimaryGroupName(null)
    } finally {
      setPrimaryGroupChecked(true)
    }
  }, [])

  useEffect(() => {
    if (factoryId && user) void loadPrimaryGroup(factoryId, user.id)
  }, [factoryId, user, loadPrimaryGroup])

  const canViewAll = hasPermission(user, "kpi.view_all") && (isAdmin || isDeptLeader)
  const canAssign = hasPermission(user, "kpi.assign") && (isAdmin || isDeptLeader)

  useEffect(() => {
    if (!canViewAll && tab === "all") setTab("mine")
  }, [canViewAll, tab])

  const loadData = useCallback(
    async (fid: string, uid: string) => {
      setDataLoading(true)
      try {
        const [taskRows, myIds, candidateData, pendingTransfers, leaderDeptId, deptRows, locationRows] = await Promise.all([
          fetchKpiTasks(fid, statusFilter.length ? { status: statusFilter } : {}),
          fetchMyActiveTaskIds(uid),
          loadKpiTaskCandidates(fid),
          fetchPendingIncomingTransfers(uid),
          resolveMyLeaderDepartmentId(uid, fid),
          fetchDepartmentOptions(),
          fetchKpi5sLocations(fid),
        ])
        setTasks(taskRows)
        setMyActiveTaskIds(myIds)
        setCandidates(candidateData)
        setMyLeaderDepartmentId(leaderDeptId)
        setDepartments(deptRows)
        setKpi5sLocations(locationRows)
        // Task đang có lời mời chuyển giao chờ tôi phản hồi — tôi CHƯA phải active member nên
        // không lọt qua myActiveTaskIds; vẫn phải coi là "của tôi" để thấy được lời mời (task
        // detail page tự cho phép xem qua RLS kpi_is_task_pending_transfer_target).
        setPendingIncomingTaskIds(new Set(pendingTransfers.map((t) => t.task_id)))
        const memberRows = await fetchKpiTaskMembersByTaskIds(taskRows.map((t) => t.id))
        setMembers(memberRows)
      } catch {
        // im lặng — trang vẫn hiện danh sách rỗng thay vì crash
      } finally {
        setDataLoading(false)
      }
    },
    [statusFilter],
  )

  useEffect(() => {
    if (factoryId && user) void loadData(factoryId, user.id)
  }, [factoryId, user, loadData])

  // Bằng chứng/tiến độ có thể đổi từ các module khác trong lúc tab này mở nền — refetch nhẹ khi
  // quay lại visible/focus, mirror pattern trên trang chi tiết.
  useEffect(() => {
    if (!factoryId || !user) return
    const handleFocus = () => {
      if (document.visibilityState === "visible") void loadData(factoryId, user.id)
    }
    document.addEventListener("visibilitychange", handleFocus)
    window.addEventListener("focus", handleFocus)
    return () => {
      document.removeEventListener("visibilitychange", handleFocus)
      window.removeEventListener("focus", handleFocus)
    }
  }, [factoryId, user, loadData])

  const nameByUserId = useMemo(() => Object.fromEntries(candidates.people.map((p) => [p.userId, p.ten])), [candidates.people])
  const membersByTask = useMemo(() => {
    const map = new Map<string, KpiTaskMember[]>()
    for (const m of members) map.set(m.task_id, [...(map.get(m.task_id) || []), m])
    return map
  }, [members])

  const myTasksAll = useMemo(
    () => tasks.filter((t) => t.nguoi_giao_id === user?.id || myActiveTaskIds.has(t.id) || pendingIncomingTaskIds.has(t.id)),
    [tasks, user, myActiveTaskIds, pendingIncomingTaskIds],
  )
  // "Việc của tôi" mặc định ẩn việc đã Hoàn thành/Đã hủy (nay có tab "Lịch sử" riêng cho 2 trạng
  // thái này) — TRỪ KHI người dùng đã tự chọn trạng thái cụ thể qua bộ lọc phía dưới (tôn trọng
  // nguyên vẹn lựa chọn thủ công, không tự ý ẩn đè lên).
  const myTasks = useMemo(
    () => (statusFilter.length > 0 ? myTasksAll : myTasksAll.filter((t) => t.trang_thai !== "hoan_thanh" && t.trang_thai !== "huy")),
    [myTasksAll, statusFilter],
  )
  const historyTasks = useMemo(
    () => myTasksAll.filter((t) => t.trang_thai === "hoan_thanh" || t.trang_thai === "huy"),
    [myTasksAll],
  )

  // "Việc hôm nay" — sub-tab mặc định khi vào trang: việc "của tôi" đã quá hạn, sắp đến hạn
  // (KPI_DUE_SOON_HOURS=24), hoặc giao đúng hôm nay — gộp 3 tiêu chí "cần chú ý ngay" thay vì
  // phải tự lọc lại toàn bộ "Việc của tôi" mỗi lần vào trang.
  const today = getTodayISODate()
  const todayTasks = useMemo(
    () => myTasks.filter((t) => isTaskOverdue(t) || isTaskDueSoon(t) || t.ngay_giao === today),
    [myTasks, today],
  )

  // "Highlight" (bấm số ở Bell/trang chủ) ghi đè hoàn toàn hiển thị theo tab — lọc trên TOÀN BỘ
  // `tasks` đã tải (không giới hạn theo tab đang chọn), dùng ĐÚNG cùng công thức đã đếm ở
  // getKpiTasks() (module-tasks.ts) qua matchesKpiTaskHighlight.
  const highlightedTasks = useMemo(() => {
    if (!highlight || !user) return []
    return tasks.filter((t) =>
      matchesKpiTaskHighlight(t, highlight, {
        isAdmin,
        isMember: myActiveTaskIds.has(t.id),
        isGiver: t.nguoi_giao_id === user.id,
        isPendingIncomingTransfer: pendingIncomingTaskIds.has(t.id),
      }),
    )
  }, [highlight, tasks, user, isAdmin, myActiveTaskIds, pendingIncomingTaskIds])

  const tabTasks = highlight
    ? highlightedTasks
    : tab === "all"
      ? tasks
      : tab === "today"
        ? todayTasks
        : tab === "history"
          ? historyTasks
          : myTasks

  const searchKey = normalizeSearchText(search)
  const visibleTasks = searchKey
    ? tabTasks.filter((t) => normalizeSearchText(`${t.ma_cong_viec || ""} ${t.tieu_de}`).includes(searchKey))
    : tabTasks
  const toggleExpanded = (id: string) =>
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const clearHighlight = () => router.replace("/dashboard/kpi/tasks?tab=mine")
  // Đổi tab BẰNG TAY phải đồng thời xoá `?highlight=` khỏi URL — nếu không, view lọc highlight sẽ
  // tiếp tục đè lên vì `highlight` được đọc trực tiếp từ searchParams mỗi render, không phải state.
  const goToTab = (t: "today" | "mine" | "all" | "history") => {
    setTab(t)
    router.replace(`/dashboard/kpi/tasks?tab=${t}`)
  }

  const handleRemindTask = (t: KpiTask, taskMembers: KpiTaskMember[]) => {
    sendKpiNotify({
      factoryId: factoryId || undefined,
      title: "Nhắc nhở công việc",
      lines: [
        `📋 ${t.tieu_de}${t.ma_cong_viec ? ` (${t.ma_cong_viec})` : ""}`,
        `👥 Người thực hiện: ${taskMembers.filter((m) => m.is_active).map((m) => nameByUserId[m.user_id] || "—").join(", ") || "—"}`,
        `⏰ Hạn: ${formatKpiDateTime(t.han_hoan_thanh)}`,
      ],
      link: `/dashboard/kpi/tasks/${t.id}`,
    })
    setRemindCooldownIds((prev) => new Set(prev).add(t.id))
    setTimeout(() => {
      setRemindCooldownIds((prev) => {
        const next = new Set(prev)
        next.delete(t.id)
        return next
      })
    }, 45_000)
  }

  if (loading) return <div className="p-12 text-center text-slate-400">Đang tải...</div>

  const filterCount = statusFilter.length + (search.trim() ? 1 : 0)
  const emptyText = searchKey
    ? "Không có việc nào khớp từ khoá tìm."
    : highlight
      ? "Không có việc nào khớp bộ lọc này."
      : tab === "today"
        ? "Không có việc nào cần chú ý hôm nay — đã xong hoặc chưa tới hạn."
        : tab === "history"
          ? "Chưa có việc nào Hoàn thành/Đã hủy."
          : "Không có công việc nào."

  return (
    <KpiShell
      banner={
        <PageHeaderBanner
          title="Công việc chuyên môn"
          subtitle="Giao việc, theo dõi tiến độ và nghiệm thu"
          theme="violet"
          icon={ClipboardList}
          action={
            canAssign ? (
              <button
                onClick={() => setShowCreate(true)}
                className="flex h-9 items-center gap-1.5 rounded-xl bg-white px-3.5 text-[13px] font-bold text-mod-800 shadow-sm hover:bg-mod-50"
              >
                <Plus size={15} /> Giao việc mới
              </button>
            ) : undefined
          }
        />
      }
    >
      <div className="space-y-4">
        {primaryGroupChecked && !primaryGroupName && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-[13px] text-amber-800">
            Bạn chưa được gán <strong>&quot;Nhóm chính&quot;</strong> — nhóm chính quyết định hệ số ×10
            khi tính điểm chuyên môn (các nhóm khác bạn thuộc vẫn tính điểm đầy đủ với hệ số ×5). Liên hệ
            Admin cấu hình tại <strong>Cài đặt → Hệ thống → Nhân sự</strong>.
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          {highlight ? (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-mod-200 bg-mod-50 px-3.5 py-2">
              <span className="text-[13px] font-bold text-mod-800">
                Đang lọc: {KPI_TASK_HIGHLIGHT_LABEL[highlight]} ({highlightedTasks.length})
              </span>
              <button onClick={clearHighlight} className="text-xs font-bold text-mod-600 underline hover:text-mod-800">
                Xóa lọc — xem theo tab
              </button>
            </div>
          ) : (
            <SegmentedTabs
              ariaLabel="Chọn danh sách công việc"
              value={tab}
              onChange={goToTab}
              size="sm"
              items={[
                { key: "today", label: "Việc hôm nay", count: todayTasks.length },
                { key: "mine", label: "Việc của tôi" },
                ...(canViewAll ? [{ key: "all" as const, label: "Tất cả công việc" }] : []),
                { key: "history", label: "Lịch sử", count: historyTasks.length },
              ]}
            />
          )}
          <SegmentedTabs
            ariaLabel="Kiểu xem"
            value={view}
            onChange={setView}
            size="sm"
            items={[
              { key: "list", label: "Danh sách", icon: List },
              { key: "calendar", label: "Lịch", icon: CalendarDays },
            ]}
          />
        </div>

        <FilterBar layout="grid" activeCount={filterCount}>
          <div className="flex h-10 w-full items-center gap-2 rounded-xl border border-slate-300 bg-white pl-3 pr-1 focus-within:border-mod-600 sm:col-span-2">
            <Search size={15} className="shrink-0 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm mã / tên việc..."
              className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none"
              aria-label="Tìm việc"
            />
            {search && (
              <button type="button" onClick={() => setSearch("")} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" aria-label="Xoá từ khoá">
                <X size={14} />
              </button>
            )}
          </div>
          <FilterMultiSelect
            options={STATUS_OPTIONS}
            selected={statusFilter}
            onChange={(v) => setStatusFilter(v as KpiTaskStatus[])}
            labels={KPI_STATUS_LABEL}
            placeholder="Tất cả trạng thái"
            searchPlaceholder="Tìm trạng thái..."
            fullWidth
          />
          <button
            type="button"
            onClick={() => {
              setStatusFilter([])
              setSearch("")
            }}
            disabled={filterCount === 0}
            className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm font-bold text-slate-500 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
          >
            Xóa lọc
          </button>
        </FilterBar>

        {dataLoading ? (
          <ListState kind="loading" message="Đang tải công việc..." />
        ) : view === "calendar" ? (
          <KpiTaskCalendar tasks={visibleTasks} />
        ) : visibleTasks.length === 0 ? (
          <ListState kind="empty" message={emptyText} />
        ) : (
          <>
            {/* Máy tính: bảng + dòng xổ từng người thực hiện */}
            <div className="hidden md:block">
              <div className="mb-2 flex justify-end">
                <ExpandAllToggle
                  allExpanded={visibleTasks.every((t) => expandedIds.has(t.id))}
                  onExpandAll={() => setExpandedIds(new Set(visibleTasks.map((t) => t.id)))}
                  onCollapseAll={() => setExpandedIds(new Set())}
                />
              </div>
              <ResponsiveTableWrapper>
                <table className="enterprise-table dense min-w-[980px]">
                  <thead>
                    <tr>
                      <th>Mã</th>
                      <th>Việc</th>
                      <th>Trạng thái</th>
                      <th>Thực hiện</th>
                      <th className="w-44">Tiến độ</th>
                      <th>Hạn</th>
                      <ExpandHeaderCell>Thao tác</ExpandHeaderCell>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleTasks.map((t) => {
                      const taskMembers = membersByTask.get(t.id) || []
                      const progress = averageTaskProgress(t, taskMembers)
                      const isGiver = t.nguoi_giao_id === user?.id
                      const isMember = myActiveTaskIds.has(t.id)
                      const canRemind = isGiver && (isTaskOverdue(t) || isTaskDueSoon(t))
                      const remindSent = remindCooldownIds.has(t.id)
                      const names = taskMembers.filter((m) => m.is_active).map((m) => nameByUserId[m.user_id] || "—")
                      return (
                        <ExpandableRow
                          key={t.id}
                          expanded={expandedIds.has(t.id)}
                          onToggle={() => toggleExpanded(t.id)}
                          canExpand={taskMembers.length > 0}
                          colSpan={7}
                          label="Xem người thực hiện"
                          endCell={
                            <IconActionGroup>
                              <RowAction kind="view" label="Xem chi tiết việc" href={`/dashboard/kpi/tasks/${t.id}`} />
                              {canRemind && (
                                <IconAction
                                  icon={Bell}
                                  label={remindSent ? "Đã gửi nhắc nhở" : "Nhắc nhở ngay"}
                                  tone="amber"
                                  disabled={remindSent}
                                  onClick={() => handleRemindTask(t, taskMembers)}
                                />
                              )}
                            </IconActionGroup>
                          }
                          detail={
                            <table className="enterprise-table dense">
                              <thead>
                                <tr>
                                  <th>Người thực hiện</th>
                                  <th>Vai trò</th>
                                  <th className="text-right">Tiến độ</th>
                                  <th className="text-right">Nghiệm thu</th>
                                  <th>Đã nộp lúc</th>
                                </tr>
                              </thead>
                              <tbody>
                                {taskMembers.map((m) => (
                                  <tr key={m.id} className={m.is_active ? undefined : "opacity-50"}>
                                    <td className="font-semibold text-slate-800">
                                      {nameByUserId[m.user_id] || "—"}
                                      {!m.is_active && <span className="ml-1.5 text-[11px] text-slate-400">(đã chuyển giao)</span>}
                                    </td>
                                    <td>
                                      {m.phan_loai === "chinh" ? (
                                        <StatusBadge tone="accent" label="Chính" size="xs" />
                                      ) : m.phan_loai === "choang" ? (
                                        <StatusBadge tone="info" label="Choàng" size="xs" />
                                      ) : (
                                        <span className="text-slate-400">—</span>
                                      )}
                                    </td>
                                    <td className="text-right font-semibold tabular-nums">{m.tien_do}%</td>
                                    <td className="text-right tabular-nums">{m.tien_do_nghiem_thu === null ? "—" : `${m.tien_do_nghiem_thu}%`}</td>
                                    <td>{m.da_nop_luc ? formatKpiDateTime(m.da_nop_luc) : "—"}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          }
                        >
                          <td className="whitespace-nowrap font-code text-xs font-bold text-mod-800">{t.ma_cong_viec || "—"}</td>
                          <td className="min-w-[260px]">
                            <div className="font-semibold text-slate-800">
                              {t.tieu_de} <KpiDoKhoBadge value={t.do_kho} />
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11.5px] text-slate-500">
                              {isMember && <span className="font-semibold text-sky-700">Giao cho bạn</span>}
                              {isGiver && <span className="font-semibold text-mod-600">Bạn giao</span>}
                              <span>Giao bởi {nameByUserId[t.nguoi_giao_id] || "—"}</span>
                              {pendingIncomingTaskIds.has(t.id) && (
                                <span className="inline-flex items-center gap-1 font-bold text-mod-600">
                                  <ArrowRightLeft size={11} /> Lời mời chuyển giao
                                </span>
                              )}
                            </div>
                          </td>
                          <td><StatusBadge domain="kpi_task" status={t.trang_thai} /></td>
                          <td><MemberAvatars names={names} /></td>
                          <td><KpiProgressBar percent={progress} size="sm" /></td>
                          <td><DueCell task={t} /></td>
                        </ExpandableRow>
                      )
                    })}
                  </tbody>
                </table>
              </ResponsiveTableWrapper>
            </div>

            {/* Điện thoại: hàng gọn 2 dòng — bấm hàng mở chi tiết */}
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm md:hidden">
              <div className="divide-y divide-slate-100">
                {visibleTasks.map((t) => {
                  const taskMembers = membersByTask.get(t.id) || []
                  const progress = averageTaskProgress(t, taskMembers)
                  const isGiver = t.nguoi_giao_id === user?.id
                  const canRemind = isGiver && (isTaskOverdue(t) || isTaskDueSoon(t))
                  const remindSent = remindCooldownIds.has(t.id)
                  const names = taskMembers.filter((m) => m.is_active).map((m) => nameByUserId[m.user_id] || "—")
                  return (
                    <div
                      key={t.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => router.push(`/dashboard/kpi/tasks/${t.id}`)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault()
                          router.push(`/dashboard/kpi/tasks/${t.id}`)
                        }
                      }}
                      className="cursor-pointer px-3 py-2.5 active:bg-mod-50"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-code text-[11px] font-bold text-mod-800">{t.ma_cong_viec || "—"}</div>
                          <div className="text-[13.5px] font-semibold leading-snug text-slate-800">
                            {t.tieu_de} <KpiDoKhoBadge value={t.do_kho} />
                          </div>
                        </div>
                        <StatusBadge domain="kpi_task" status={t.trang_thai} size="xs" />
                      </div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <MemberAvatars names={names} />
                        <div className="min-w-0 flex-1"><KpiProgressBar percent={progress} size="sm" /></div>
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-2">
                        <DueCell task={t} />
                        {canRemind && (
                          <IconAction
                            icon={Bell}
                            label={remindSent ? "Đã gửi nhắc nhở" : "Nhắc nhở ngay"}
                            tone="amber"
                            disabled={remindSent}
                            onClick={() => handleRemindTask(t, taskMembers)}
                          />
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </>
        )}
      </div>

      {showCreate && factoryId && user && (
        <KpiTaskFormModal
          factoryId={factoryId}
          nguoiGiaoId={user.id}
          candidates={candidates}
          departments={departments}
          kpi5sLocations={kpi5sLocations}
          onClose={() => setShowCreate(false)}
          onCreated={(task) => {
            setShowCreate(false)
            router.push(`/dashboard/kpi/tasks/${task.id}`)
          }}
        />
      )}
    </KpiShell>
  )
}
