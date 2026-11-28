"use client"

// Danh sách vị trí 5S — Phase 2. Xem đầy đủ .claude/rules/27-kpi-module.md mục "UI" (5S).

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { AlertTriangle, Bell, CheckCircle2, History, ListChecks, MapPin, Search, Settings, Shuffle, Sparkles, X } from "lucide-react"
import { getActiveFactoryId, hasPermission, hydrateActiveSession, type SessionUser } from "@/lib/auth"
import { formatWeekRangeLabel, getIsoWeekStart } from "@/lib/date-utils"
import { normalizeSearchText } from "@/lib/text-normalize"
import { PageHeaderBanner } from "@/app/dashboard/_components/page-header-banner"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"
import { RowAction } from "@/app/dashboard/_components/doc-ui/row-action"
import { IconAction, IconActionGroup } from "@/app/dashboard/_components/doc-ui/icon-action"
import { QrScanButton, QrScanPortal } from "@/app/dashboard/_components/qr-scan-portal"
import { KpiShell } from "../_components/kpi-shell"
import { Kpi5sAutoAssignModal } from "../_components/kpi-5s-auto-assign-modal"
import { resolveMyLeaderDepartmentId } from "@/lib/kpi-department-leaders"
import { sendKpiNotify } from "@/lib/kpi-notify"
import {
  computeKpi5sNextDeadline,
  fetchAllLocationCleanerMemberships,
  fetchKpi5sLocations,
  fetchLatestKpi5sEvaluationsByLocationIds,
  fetchRecentKpi5sEvaluations,
  formatKpi5sNextDeadlineLabel,
  getEffectiveCleanerIds,
  getKpi5sErrorMessage,
  isKpi5sDeadlineDueSoon,
  isKpi5sDeadlineOverdue,
  type Kpi5sEvaluation,
  type Kpi5sLocation,
} from "@/lib/kpi-5s"
import { loadKpiTaskCandidates, type KpiTaskCandidate } from "@/lib/kpi-tasks"

// Nhãn cho ?highlight= từ Bell (module-tasks.ts's getKpi5sDueCounts) — mirror KPI_TASK_HIGHLIGHT_LABEL
// bên tasks/page.tsx nhưng riêng cho 5S (không dùng chung type vì Bell chỉ có 2 giá trị đơn giản).
const KPI_5S_HIGHLIGHT_LABEL: Record<string, string> = {
  overdue: "Vị trí 5S đã quá hạn",
  dueSoon: "Vị trí 5S sắp đến hạn (24h)",
}

export default function Kpi5sLocationListPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const highlight = searchParams.get("highlight") // "overdue" | "dueSoon" | null — từ Bell
  const [factoryId, setFactoryId] = useState<string | null>(null)
  const [user, setUser] = useState<SessionUser | null>(null)
  const [loading, setLoading] = useState(true)

  const [locations, setLocations] = useState<Kpi5sLocation[]>([])
  const [latestByLocation, setLatestByLocation] = useState<Map<string, Kpi5sEvaluation>>(new Map())
  const [cleanersByLocation, setCleanersByLocation] = useState<Map<string, string[]>>(new Map())
  const [candidates, setCandidates] = useState<KpiTaskCandidate[]>([])
  const [myLeaderDepartmentId, setMyLeaderDepartmentId] = useState<string | null>(null)
  const [dataLoading, setDataLoading] = useState(true)
  const [dataError, setDataError] = useState<string | null>(null)
  const [subTab, setSubTab] = useState<"today" | "all" | "history">("today")
  const [historyEvals, setHistoryEvals] = useState<Kpi5sEvaluation[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyLoaded, setHistoryLoaded] = useState(false)
  const [showAutoAssign, setShowAutoAssign] = useState(false)
  const [assignSummary, setAssignSummary] = useState<{ userId: string; ten: string; donZones: string[]; chamZones: string[] }[] | null>(null)
  // Nút "Nhắc nhở" thủ công inline trên từng thẻ — chỉ Telegram, khoá tạm 45s/vị trí sau khi
  // bấm (state cục bộ, không ghi DB) để tránh gửi trùng do double-click.
  const [remindCooldownIds, setRemindCooldownIds] = useState<Set<string>>(new Set())
  // Chỉ trình bày (U11): ô tìm lọc phía máy + Quét QR tem vị trí.
  const [search, setSearch] = useState("")
  const [scanning, setScanning] = useState(false)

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
      const [locationRows, candidateData, cleanerMap, leaderDeptId] = await Promise.all([
        fetchKpi5sLocations(fid),
        loadKpiTaskCandidates(fid),
        fetchAllLocationCleanerMemberships(fid),
        resolveMyLeaderDepartmentId(uid, fid),
      ])
      setLocations(locationRows)
      setCandidates(candidateData.people)
      setCleanersByLocation(cleanerMap)
      setMyLeaderDepartmentId(leaderDeptId)
      const latest = await fetchLatestKpi5sEvaluationsByLocationIds(locationRows.map((l) => l.id))
      setLatestByLocation(latest)
    } catch (err) {
      setDataError(getKpi5sErrorMessage(err, "Không tải được danh sách vị trí."))
    } finally {
      setDataLoading(false)
    }
  }, [])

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

  const isAdmin = user?.role === "admin"
  const canManageLocations = isAdmin || hasPermission(user, "kpi.manage_config")
  const isDeptLeader = myLeaderDepartmentId != null
  // Riêng cho các nút hành động (KHÔNG dùng để tính visibleLocations bên dưới — biến đó phải
  // giữ đúng nghĩa "bypass hoàn toàn scoping theo phòng ban", chỉ admin/kpi.manage_config).
  // Lãnh đạo phòng ban giờ cũng quản lý được vị trí của đúng phòng ban mình (RLS đã cho phép từ
  // migration 20260807_kpi_department_scoping.sql) nên cũng cần thấy "Quản lý vị trí"/"Phân công
  // thông minh".
  const canManageAnyLocation = canManageLocations || isDeptLeader

  // Phạm vi hiển thị (Phase E): admin/kpi.manage_config thấy tất cả; lãnh đạo phòng ban thấy mọi
  // vị trí thuộc ĐÚNG phòng ban của họ; người dùng thường chỉ thấy vị trí họ thực sự liên quan
  // (thuộc đội ngũ dọn dẹp hoặc là người chấm) — không còn "công khai toàn nhà máy" như thiết kế
  // Phase 2 ban đầu.
  const visibleLocations = useMemo(() => {
    if (canManageLocations) return locations
    return locations.filter((l) => {
      if (isDeptLeader && l.phong_ban_id === myLeaderDepartmentId) return true
      if (!user) return false
      const cleanerIds = getEffectiveCleanerIds(l, cleanersByLocation)
      return cleanerIds.includes(user.id) || user.id === l.nguoi_cham_id
    })
  }, [locations, canManageLocations, isDeptLeader, myLeaderDepartmentId, user, cleanersByLocation])

  // "Việc hôm nay" — vị trí đến lượt tôi chấm điểm tuần này, nổi bật lên trước tiên.
  const todayLocations = useMemo(
    () => visibleLocations.filter((l) => user?.id === l.nguoi_cham_id && latestByLocation.get(l.id)?.tuan_bat_dau !== currentWeekStart),
    [visibleLocations, user, latestByLocation, currentWeekStart],
  )

  // Vị trí "của tôi" (đội dọn dẹp hoặc người chấm) đang quá hạn / sắp đến hạn — dùng cho
  // ?highlight= từ Bell, mirror ĐÚNG công thức getKpi5sDueCounts() (module-tasks.ts) để số đếm
  // và danh sách lọc luôn khớp nhau tuyệt đối.
  const { myOverdue, myDueSoon } = useMemo(() => {
    const overdue: Kpi5sLocation[] = []
    const dueSoon: Kpi5sLocation[] = []
    if (!user) return { myOverdue: overdue, myDueSoon: dueSoon }
    for (const loc of visibleLocations) {
      const cleanerIds = getEffectiveCleanerIds(loc, cleanersByLocation)
      const isMine = loc.nguoi_cham_id === user.id || cleanerIds.includes(user.id)
      if (!isMine) continue
      const hasEvaluatedThisWeek = latestByLocation.get(loc.id)?.tuan_bat_dau === currentWeekStart
      const deadline = computeKpi5sNextDeadline(loc)
      if (isKpi5sDeadlineOverdue(deadline, hasEvaluatedThisWeek)) overdue.push(loc)
      else if (isKpi5sDeadlineDueSoon(deadline, hasEvaluatedThisWeek)) dueSoon.push(loc)
    }
    return { myOverdue: overdue, myDueSoon: dueSoon }
  }, [visibleLocations, user, cleanersByLocation, latestByLocation, currentWeekStart])

  const highlightedLocations = highlight === "overdue" ? myOverdue : highlight === "dueSoon" ? myDueSoon : null

  const clearHighlight = () => router.replace("/dashboard/kpi/5s")

  useEffect(() => {
    if (subTab !== "history" || historyLoaded || !factoryId) return
    let alive = true
    setHistoryLoading(true)
    fetchRecentKpi5sEvaluations(factoryId)
      .then((rows) => { if (alive) { setHistoryEvals(rows); setHistoryLoaded(true) } })
      .catch(() => { if (alive) setHistoryEvals([]) })
      .finally(() => { if (alive) setHistoryLoading(false) })
    return () => { alive = false }
  }, [subTab, historyLoaded, factoryId])

  // Chỉ giữ lại lịch sử thuộc phạm vi vị trí người xem được thấy (fetchRecentKpi5sEvaluations
  // trả về toàn nhà máy — RLS đọc mở rộng, nhưng UI phải tự thu hẹp theo visibleLocations).
  const visibleLocationIds = useMemo(() => new Set(visibleLocations.map((l) => l.id)), [visibleLocations])
  const scopedHistoryEvals = useMemo(
    () => historyEvals.filter((e) => visibleLocationIds.has(e.location_id)),
    [historyEvals, visibleLocationIds],
  )
  const locationById = useMemo(() => Object.fromEntries(locations.map((l) => [l.id, l])), [locations])

  const handleRemindLocation = (loc: Kpi5sLocation) => {
    if (!factoryId) return
    sendKpiNotify({
      factoryId,
      title: "Nhắc nhở chấm điểm 5S",
      lines: [
        `🧹 Vị trí: ${loc.ma_vi_tri} — ${loc.ten_vi_tri}`,
        `👤 Người chấm: ${resolveName(loc.nguoi_cham_id)}`,
        `📅 Tuần này (${formatWeekRangeLabel(currentWeekStart)}) chưa có bản chấm.`,
      ],
      link: `/dashboard/kpi/5s/location/${loc.id}`,
    })
    setRemindCooldownIds((prev) => new Set(prev).add(loc.id))
    setTimeout(() => {
      setRemindCooldownIds((prev) => {
        const next = new Set(prev)
        next.delete(loc.id)
        return next
      })
    }, 45_000)
  }

  if (loading) return <div className="p-12 text-center text-slate-400">Đang tải...</div>

  const shownLocations = highlightedLocations ?? (subTab === "today" ? todayLocations : visibleLocations)
  // Đổi tab BẰNG TAY phải đồng thời xoá `?highlight=` khỏi URL — cùng lý do đã áp dụng ở
  // tasks/page.tsx (highlight đọc trực tiếp từ searchParams, không phải state).
  const goToSubTab = (t: "today" | "all" | "history") => {
    setSubTab(t)
    router.replace("/dashboard/kpi/5s")
  }

  const searchKey = normalizeSearchText(search)
  const matchesSearch = (loc: Kpi5sLocation | undefined) =>
    !searchKey || (!!loc && normalizeSearchText(`${loc.ma_vi_tri} ${loc.ten_vi_tri} ${loc.mo_ta || ""}`).includes(searchKey))
  const listLocations = shownLocations.filter((l) => matchesSearch(l))
  const listHistory = scopedHistoryEvals.filter((e) => matchesSearch(locationById[e.location_id]))
  // Tem QR vị trí = URL /dashboard/kpi/5s/location/{id} (buildKpi5sLocationUrl) ⇒ mở thẳng trang vị trí.
  const handleDecoded = (text: string) => {
    setScanning(false)
    const m = text.match(/\/dashboard\/kpi\/5s\/location\/([0-9a-f-]{36})/i)
    if (m) {
      router.push(`/dashboard/kpi/5s/location/${m[1]}`)
      return
    }
    setSearch(text.trim())
  }
  const bannerBtn = "flex h-9 items-center gap-1.5 rounded-xl bg-white px-3.5 text-[13px] font-bold text-mod-800 shadow-sm hover:bg-mod-50"
  const isTodayView = !highlight && subTab === "today"

  const resultBadge = (latest: Kpi5sEvaluation | undefined, size: "xs" | "sm" = "sm") =>
    latest ? (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <StatusBadge domain="kpi_result" status={latest.ket_qua} size={size} />
        <span className="text-[11px] text-slate-400">tuần {latest.tuan_bat_dau}</span>
      </span>
    ) : (
      <StatusBadge tone="draft" label="Chưa chấm" size={size} />
    )

  const deadlineCell = (loc: Kpi5sLocation, hasEvaluatedThisWeek: boolean) => {
    const deadline = computeKpi5sNextDeadline(loc)
    if (!deadline) return <span className="text-xs text-slate-400">Chưa cấu hình</span>
    if (hasEvaluatedThisWeek) return <span className="text-xs text-slate-400">Đã chấm tuần này</span>
    const overdue = isKpi5sDeadlineOverdue(deadline, hasEvaluatedThisWeek)
    const dueSoon = isKpi5sDeadlineDueSoon(deadline, hasEvaluatedThisWeek)
    return (
      <span className={`inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold ${overdue ? "text-red-600" : dueSoon ? "text-amber-700" : "text-slate-600"}`}>
        {(overdue || dueSoon) && <AlertTriangle size={12} />}
        {overdue ? "Quá hạn — " : ""}
        {formatKpi5sNextDeadlineLabel(loc)}
      </span>
    )
  }

  const rowInfo = (loc: Kpi5sLocation) => {
    const latest = latestByLocation.get(loc.id)
    const hasEvaluatedThisWeek = latest?.tuan_bat_dau === currentWeekStart
    const cleanerIds = getEffectiveCleanerIds(loc, cleanersByLocation)
    const canRemindLocation = (isAdmin || user?.id === loc.assigned_by) && !!computeKpi5sNextDeadline(loc) && !hasEvaluatedThisWeek
    return {
      latest,
      hasEvaluatedThisWeek,
      cleanerIds,
      needsMyEvaluation: user?.id === loc.nguoi_cham_id && !hasEvaluatedThisWeek,
      iAmCleaner: !!user && cleanerIds.includes(user.id),
      iAmScorer: !!user && user.id === loc.nguoi_cham_id,
      canRemindLocation,
      remindSent: remindCooldownIds.has(loc.id),
    }
  }

  const rowActions = (loc: Kpi5sLocation, info: ReturnType<typeof rowInfo>) => (
    <IconActionGroup>
      <RowAction kind="view" label="Xem vị trí" href={`/dashboard/kpi/5s/location/${loc.id}`} />
      {info.canRemindLocation && (
        <IconAction
          icon={Bell}
          label={info.remindSent ? "Đã gửi nhắc nhở" : "Nhắc nhở ngay"}
          tone="amber"
          disabled={info.remindSent}
          onClick={() => handleRemindLocation(loc)}
        />
      )}
    </IconActionGroup>
  )

  return (
    <KpiShell
      banner={
        <PageHeaderBanner
          title="Đánh giá 5S"
          subtitle="Mỗi vị trí có 1 QR cố định — quét để xem lịch sử và chấm điểm hằng tuần"
          theme="violet"
          icon={Sparkles}
          action={
            canManageAnyLocation || canManageLocations ? (
              <>
                {canManageAnyLocation && visibleLocations.length > 0 && (
                  <button onClick={() => { setAssignSummary(null); setShowAutoAssign(true) }} className={bannerBtn}>
                    <Shuffle size={14} /> Phân công thông minh
                  </button>
                )}
                {canManageLocations && (
                  <Link href="/dashboard/settings?tab=kpi_5s" className={bannerBtn}>
                    <Settings size={14} /> Quản lý vị trí
                  </Link>
                )}
              </>
            ) : undefined
          }
        />
      }
    >
      <QrScanPortal
        open={scanning}
        onClose={() => setScanning(false)}
        onDecoded={handleDecoded}
        hintText="Đưa tem QR vị trí 5S vào khung để mở trang vị trí"
      />
      <div className="space-y-4">
        {assignSummary && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            <div className="font-bold mb-1">Đã giao xong:</div>
            <ul className="space-y-0.5 text-xs">
              {assignSummary.map((s) => (
                <li key={s.userId}>
                  <strong>{s.ten}</strong>
                  {s.donZones.length > 0 && ` — dọn: ${s.donZones.join(", ")}`}
                  {s.chamZones.length > 0 && `${s.donZones.length > 0 ? " ·" : " —"} chấm: ${s.chamZones.join(", ")}`}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          {highlight && highlight in KPI_5S_HIGHLIGHT_LABEL ? (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-mod-200 bg-mod-50 px-3.5 py-2">
              <span className="text-[13px] font-bold text-mod-800">
                Đang lọc: {KPI_5S_HIGHLIGHT_LABEL[highlight]} ({shownLocations.length})
              </span>
              <button onClick={clearHighlight} className="text-xs font-bold text-mod-600 underline hover:text-mod-800">
                Xóa lọc — xem theo tab
              </button>
            </div>
          ) : (
            <SegmentedTabs
              ariaLabel="Chọn danh sách 5S"
              value={subTab}
              onChange={goToSubTab}
              size="sm"
              items={[
                { key: "today", label: "Việc hôm nay", icon: ListChecks, count: todayLocations.length, alertCount: true },
                { key: "all", label: "Tất cả vị trí", icon: MapPin },
                { key: "history", label: "Lịch sử", icon: History },
              ]}
            />
          )}
          <div className="flex h-10 w-full items-center gap-2 rounded-xl border border-slate-300 bg-white pl-3 pr-1 focus-within:border-mod-600 sm:w-80">
            <Search size={15} className="shrink-0 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm mã / tên vị trí..."
              className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none"
              aria-label="Tìm vị trí 5S"
            />
            {search && (
              <button type="button" onClick={() => setSearch("")} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" aria-label="Xoá từ khoá">
                <X size={14} />
              </button>
            )}
            <QrScanButton onClick={() => setScanning(true)} title="Quét tem QR vị trí 5S" />
          </div>
        </div>

        {!highlight && subTab === "history" ? (
          historyLoading ? (
            <ListState kind="loading" message="Đang tải lịch sử chấm điểm..." />
          ) : listHistory.length === 0 ? (
            <ListState kind="empty" message={searchKey ? "Không có lần chấm nào khớp từ khoá." : "Chưa có lần chấm điểm nào trong phạm vi bạn xem được."} />
          ) : (
            <ResponsiveTableWrapper>
              <table className="enterprise-table dense min-w-[640px]">
                <thead>
                  <tr>
                    <th>Vị trí</th>
                    <th>Tuần</th>
                    <th>Kết quả</th>
                    <th>Người chấm</th>
                    <th className="text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {listHistory.map((e) => {
                    const loc = locationById[e.location_id]
                    return (
                      <tr key={e.id}>
                        <td>
                          <span className="font-code text-xs font-bold text-mod-800">{loc?.ma_vi_tri || "—"}</span>{" "}
                          <span className="font-semibold text-slate-800">{loc?.ten_vi_tri || e.location_id}</span>
                        </td>
                        <td className="whitespace-nowrap">{e.tuan_bat_dau}</td>
                        <td><StatusBadge domain="kpi_result" status={e.ket_qua} /></td>
                        <td className="whitespace-nowrap">{resolveName(e.nguoi_cham_id)}</td>
                        <td className="w-px text-right">
                          <IconActionGroup>
                            <RowAction kind="view" label="Xem vị trí" href={`/dashboard/kpi/5s/location/${e.location_id}`} />
                          </IconActionGroup>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </ResponsiveTableWrapper>
          )
        ) : dataLoading ? (
          <ListState kind="loading" message="Đang tải vị trí 5S..." />
        ) : dataError ? (
          <ListState kind="error" message={dataError} onRetry={() => { if (factoryId && user) void loadData(factoryId, user.id) }} />
        ) : listLocations.length === 0 ? (
          <ListState
            kind="empty"
            message={
              searchKey
                ? "Không có vị trí nào khớp từ khoá."
                : highlight
                  ? "Không có vị trí nào khớp bộ lọc này."
                  : subTab === "today"
                    ? "Không có vị trí nào cần bạn chấm điểm tuần này."
                    : `Chưa có vị trí 5S nào. ${canManageLocations ? "Vào \"Quản lý vị trí\" để thêm." : ""}`
            }
          />
        ) : isTodayView ? (
          // "Việc hôm nay" — hàng hành động, nút "Chấm ngay" nổi bật (máy tính + điện thoại).
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="divide-y divide-slate-100">
              {listLocations.map((loc) => {
                const info = rowInfo(loc)
                return (
                  <div key={loc.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                    <span className="rounded-lg bg-mod-50 px-2 py-1 font-code text-xs font-bold text-mod-800">{loc.ma_vi_tri}</span>
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-800">{loc.ten_vi_tri}</div>
                      <div className="text-[11.5px] text-slate-500">
                        Dọn: {info.cleanerIds.length > 0 ? info.cleanerIds.map((uid) => resolveName(uid)).join(", ") : "— Chưa gán —"}
                      </div>
                    </div>
                    {deadlineCell(loc, info.hasEvaluatedThisWeek)}
                    <div className="flex items-center gap-1">
                      {info.canRemindLocation && (
                        <IconAction
                          icon={Bell}
                          label={info.remindSent ? "Đã gửi nhắc nhở" : "Nhắc nhở ngay"}
                          tone="amber"
                          disabled={info.remindSent}
                          onClick={() => handleRemindLocation(loc)}
                        />
                      )}
                      <Link
                        href={`/dashboard/kpi/5s/location/${loc.id}`}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand-600 px-3 text-[12.5px] font-bold text-white hover:bg-brand-700"
                      >
                        <CheckCircle2 size={14} /> Chấm ngay
                      </Link>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        ) : (
          <>
            {/* Máy tính: bảng vị trí */}
            <div className="hidden md:block">
              <ResponsiveTableWrapper>
                <table className="enterprise-table dense min-w-[960px]">
                  <thead>
                    <tr>
                      <th>Mã</th>
                      <th>Vị trí</th>
                      <th>Đội dọn</th>
                      <th>Người chấm</th>
                      <th>Kết quả gần nhất</th>
                      <th>Hạn chấm</th>
                      <th className="text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {listLocations.map((loc) => {
                      const info = rowInfo(loc)
                      return (
                        <tr key={loc.id} className={info.needsMyEvaluation ? "bg-amber-50/50" : undefined}>
                          <td className="whitespace-nowrap font-code text-xs font-bold text-mod-800">{loc.ma_vi_tri}</td>
                          <td className="min-w-[200px]">
                            <div className="font-semibold text-slate-800">{loc.ten_vi_tri}</div>
                            <div className="text-[11.5px] text-slate-500">
                              {[info.iAmCleaner ? "Bạn thuộc đội dọn" : null, info.iAmScorer ? "Bạn là người chấm" : null, loc.mo_ta || null]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                          </td>
                          <td className="max-w-[220px]">
                            {info.cleanerIds.length > 0 ? info.cleanerIds.map((uid) => resolveName(uid)).join(", ") : <span className="text-slate-400">— Chưa gán —</span>}
                          </td>
                          <td className="whitespace-nowrap">{resolveName(loc.nguoi_cham_id)}</td>
                          <td>{resultBadge(info.latest)}</td>
                          <td>{deadlineCell(loc, info.hasEvaluatedThisWeek)}</td>
                          <td className="w-px whitespace-nowrap text-right">{rowActions(loc, info)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </ResponsiveTableWrapper>
            </div>
            {/* Điện thoại: hàng gọn */}
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm md:hidden">
              <div className="divide-y divide-slate-100">
                {listLocations.map((loc) => {
                  const info = rowInfo(loc)
                  return (
                    <div key={loc.id} className={`px-3 py-2.5 ${info.needsMyEvaluation ? "bg-amber-50/50" : ""}`}>
                      <Link href={`/dashboard/kpi/5s/location/${loc.id}`} className="block">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-code text-[11px] font-bold text-mod-800">{loc.ma_vi_tri}</span>
                            <div className="text-[13.5px] font-semibold text-slate-800">{loc.ten_vi_tri}</div>
                          </div>
                          {resultBadge(info.latest, "xs")}
                        </div>
                        <div className="mt-1 text-[11.5px] text-slate-500">Chấm: {resolveName(loc.nguoi_cham_id)}</div>
                      </Link>
                      <div className="mt-1 flex items-center justify-between gap-2">
                        {deadlineCell(loc, info.hasEvaluatedThisWeek)}
                        {info.canRemindLocation && (
                          <IconAction
                            icon={Bell}
                            label={info.remindSent ? "Đã gửi nhắc nhở" : "Nhắc nhở ngay"}
                            tone="amber"
                            disabled={info.remindSent}
                            onClick={() => handleRemindLocation(loc)}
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

      {showAutoAssign && factoryId && user && (
        <Kpi5sAutoAssignModal
          factoryId={factoryId}
          currentUserId={user.id}
          locations={visibleLocations}
          onClose={() => setShowAutoAssign(false)}
          onAssigned={(summary) => {
            setShowAutoAssign(false)
            setAssignSummary(summary)
            sendKpiNotify({
              factoryId,
              title: "Phân công vị trí 5S",
              lines: summary.map((s) => {
                const parts: string[] = []
                if (s.donZones.length > 0) parts.push(`dọn: ${s.donZones.join(", ")}`)
                if (s.chamZones.length > 0) parts.push(`chấm: ${s.chamZones.join(", ")}`)
                return `👤 ${s.ten} — ${parts.join(" · ")}`
              }),
              link: "/dashboard/kpi/5s",
            })
            if (user) void loadData(factoryId, user.id)
          }}
        />
      )}
    </KpiShell>
  )
}
