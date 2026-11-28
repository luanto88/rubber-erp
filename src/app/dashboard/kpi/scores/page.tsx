"use client"

// Tab "Bảng điểm KPI" — Phase 4: xem điểm tháng (A/B/C/D + hệ số chuyên cần + tổng), chạy engine
// tính điểm (kpi_compute_monthly_scores). Xem đầy đủ .claude/rules/27-kpi-module.md.
//
// Ai có kpi.view đều xem được điểm CỦA CHÍNH MÌNH (lịch sử nhiều tháng). Xem điểm TOÀN NHÀ MÁY
// (bảng theo đúng 1 tháng đang chọn) chỉ dành cho admin/kpi.view_all + lãnh đạo phòng ban, mirror
// đúng pattern canViewAll ở kpi/tasks/page.tsx. Nút "Tính điểm tháng" chỉ admin/kpi.manage_config
// (RPC tự validate lại server-side, không tin UI).
//
// Điểm luôn 'nhap' ở Phase 4 (chưa có khóa sổ) — chạy nháp quan sát vài tháng trước khi sang
// Phase 5 (khóa sổ + khiếu nại điểm tháng).
//
// Cập nhật (phiên sau Phase 4):
// 1. Lọc Phòng ban ở bảng "Toàn nhà máy" — trước đây trang này là nơi DUY NHẤT trong module KPI
//    chưa có khái niệm phòng ban (Công việc/Việc định kỳ/5S đều đã có), khiến lãnh đạo phòng ban
//    thấy điểm TOÀN NHÀ MÁY thay vì chỉ đúng phòng ban mình. Giờ: lãnh đạo phòng ban tự động chỉ
//    thấy đúng phòng ban của họ; admin có thêm dropdown lọc tùy chọn; bảng luôn có cột "Phòng ban".
// 2. Sub-tab "Chi tiết cách tính điểm" — giải thích minh bạch điểm A/B/C/D của CHÍNH người xem
//    được tính từ những bản ghi nào, cho MỌI user (không chọn xem người khác). Tính lại real-time
//    từ dữ liệu hiện tại (src/lib/kpi-score-breakdown.ts) — không đọc kpi_monthly_scores.chi_tiet
//    (chỉ lưu số tổng hợp, không đủ chi tiết từng bản ghi).
//
// Phase 5 (migration 20260814_kpi_score_lock_adjust_rank.sql):
// - Nút "Khóa" trên mỗi dòng bảng "Toàn nhà máy" (chỉ canCompute = admin/kpi.manage_config) —
//   chuyển trang_thai 'nhap' → 'da_khoa'. Từ 20261225 admin có nút "Mở khoá" (lý do bắt buộc, nhật ký
//   kpi_monthly_score_unlocks) — mở xong "Tính điểm tháng" ghi đè cả điểm đã điều chỉnh.
// - Nút "Khiếu nại điểm này" trên card "Điểm của bạn" — chỉ hiện khi điểm tháng đang chọn đã
//   'da_khoa'. Lịch sử điều chỉnh (kpi_score_adjustments) hiện ngay dưới nếu có.
// - Sub-tab thứ 3 "Bảng xếp hạng" — ẩn danh theo Nhóm chuyên môn hoặc Phòng ban, chỉ hiện
//   {Hạng, điểm, có phải bạn không} qua 2 RPC SECURITY DEFINER, không lộ tên người khác.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { ArrowLeft, Award, Calculator, Flag, History, ListTree, Lock, LockOpen, ListOrdered, TrendingUp } from "lucide-react"
import { getActiveFactoryId, hasPermission, hydrateActiveSession, type SessionUser } from "@/lib/auth"
import { KpiShell } from "@/app/dashboard/kpi/_components/kpi-shell"
import { KpiProgressBar } from "@/app/dashboard/kpi/_components/kpi-progress-bar"
import { ModalShell } from "@/app/dashboard/_components/modal-shell"
import { ReasonConfirmDialog } from "@/app/dashboard/_components/reason-confirm-dialog"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { PageHeaderBanner } from "@/app/dashboard/_components/page-header-banner"
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"
import { RowAction } from "@/app/dashboard/_components/doc-ui/row-action"
import { IconAction, IconActionGroup } from "@/app/dashboard/_components/doc-ui/icon-action"
import { TONE_CLASSES } from "@/app/dashboard/_components/doc-ui/status-registry"
import { fetchDepartmentOptions, resolveMyLeaderDepartmentId, type DepartmentOption } from "@/lib/kpi-department-leaders"
import { loadAllPersonnelGroups, type KpiGroupOption } from "@/lib/kpi-templates"
import { fetchDepartmentUserIds, formatKpiDateTime, getKpiErrorMessage, kpiDoKhoLabel, loadKpiTaskCandidates, type KpiTaskCandidate } from "@/lib/kpi-tasks"
import { createKpiAppealForMonthlyScore, getKpiAppealErrorMessage } from "@/lib/kpi-appeals"
import { sendKpiNotify } from "@/lib/kpi-notify"
import {
  computeKpiMonthlyScores,
  defaultKpiScoreWeights,
  fetchKpiAttendanceSummary,
  fetchKpiMonthlyScores,
  fetchKpiScoreAdjustments,
  fetchKpiScoreRankingByDepartment,
  fetchKpiScoreRankingByGroup,
  fetchKpiScoreWeights,
  fetchMyKpiMonthlyScores,
  lockKpiMonthlyScore,
  unlockKpiMonthlyScore,
  type KpiAttendanceSummary,
  type KpiMonthlyScore,
  type KpiScoreAdjustment,
  type KpiScoreRankingRow,
  KPI_TUA_SOURCE_LABEL,
  type KpiScoreWeights,
} from "@/lib/kpi-scores"
import {
  computeCutoffMs,
  fetchMyPrimaryGroup,
  fetchScoreBreakdown5s,
  fetchScoreBreakdownDaily,
  fetchScoreBreakdownTasks,
  groupDailyByDay,
  type Breakdown5s,
  type BreakdownDailyEvaluation,
  type BreakdownTask,
  type MyPrimaryGroup,
} from "@/lib/kpi-score-breakdown"

const now = new Date()
const YEAR_OPTIONS = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1]
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => i + 1)

export default function KpiScoresPage() {
  const [factoryId, setFactoryId] = useState<string | null>(null)
  const [user, setUser] = useState<SessionUser | null>(null)
  const [loading, setLoading] = useState(true)
  const [myLeaderDepartmentId, setMyLeaderDepartmentId] = useState<string | null>(null)

  const [nam, setNam] = useState(now.getFullYear())
  const [thang, setThang] = useState(now.getMonth() + 1)
  const [factoryScores, setFactoryScores] = useState<KpiMonthlyScore[]>([])
  const [myScores, setMyScores] = useState<KpiMonthlyScore[]>([])
  const [candidates, setCandidates] = useState<KpiTaskCandidate[]>([])
  const [departments, setDepartments] = useState<DepartmentOption[]>([])
  const [userDeptMap, setUserDeptMap] = useState<Map<string, DepartmentOption>>(new Map())
  const [deptFilter, setDeptFilter] = useState("")
  const [dataLoading, setDataLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [computing, setComputing] = useState(false)
  const [computeMsg, setComputeMsg] = useState("")

  const [scoreView, setScoreView] = useState<"tong-quan" | "chi-tiet" | "xep-hang">("tong-quan")
  // Xem chi tiết cách tính điểm của NGƯỜI KHÁC (admin/lãnh đạo, từ bảng "Toàn nhà máy") — null =
  // đang xem của chính mình. RLS đã xác nhận cho phép (kpi_task_members_select có nhánh
  // kpi.view_all đọc mọi dòng, kpi_5s_evaluations/kpi_daily_evaluations SELECT rộng trong factory).
  const [detailUserId, setDetailUserId] = useState<string | null>(null)

  // Phase 5: khóa sổ, khiếu nại điểm tháng, lịch sử điều chỉnh
  const [lockingId, setLockingId] = useState<string | null>(null)
  const [unlockTarget, setUnlockTarget] = useState<KpiMonthlyScore | null>(null)
  const [unlocking, setUnlocking] = useState(false)
  const [myAdjustments, setMyAdjustments] = useState<KpiScoreAdjustment[]>([])
  const [appealModalOpen, setAppealModalOpen] = useState(false)
  const [appealNoiDung, setAppealNoiDung] = useState("")
  const [appealSubmitting, setAppealSubmitting] = useState(false)
  const [appealError, setAppealError] = useState("")

  useEffect(() => {
    const bootstrap = async () => {
      try {
        const fid = await getActiveFactoryId()
        if (!fid) { setLoading(false); return }
        const { user: sessionUser } = await hydrateActiveSession()
        if (!sessionUser) { setLoading(false); return }
        setFactoryId(fid)
        setUser(sessionUser)
        const leaderDeptId = await resolveMyLeaderDepartmentId(sessionUser.id, fid)
        setMyLeaderDepartmentId(leaderDeptId)
      } finally {
        setLoading(false)
      }
    }
    void bootstrap()
  }, [])

  const isAdmin = user?.role === "admin"
  const isDeptLeader = myLeaderDepartmentId != null
  const canViewAll = hasPermission(user, "kpi.view_all") && (isAdmin || isDeptLeader)
  const canCompute = isAdmin || hasPermission(user, "kpi.manage_config")

  const loadData = useCallback(async (fid: string, userId: string, viewAll: boolean, y: number, m: number) => {
    setDataLoading(true)
    setLoadError("")
    try {
      const tasks: Promise<unknown>[] = [fetchMyKpiMonthlyScores(userId, fid).then((rows) => setMyScores(rows))]
      if (viewAll) {
        tasks.push(fetchKpiMonthlyScores(fid, y, m).then((rows) => setFactoryScores(rows)))
        tasks.push(loadKpiTaskCandidates(fid).then((c) => setCandidates(c.people)))
        tasks.push(
          fetchDepartmentOptions().then(async (depts) => {
            setDepartments(depts)
            const entries = await Promise.all(
              depts.map(async (d) => {
                const ids = await fetchDepartmentUserIds(fid, d.id)
                return [...ids].map((uid) => [uid, d] as const)
              }),
            )
            setUserDeptMap(new Map(entries.flat()))
          }),
        )
      }
      await Promise.all(tasks)
    } catch (err) {
      setLoadError(getKpiErrorMessage(err, "Không tải được bảng điểm KPI."))
    } finally {
      setDataLoading(false)
    }
  }, [])

  useEffect(() => {
    if (factoryId && user) void loadData(factoryId, user.id, canViewAll, nam, thang)
  }, [factoryId, user, canViewAll, nam, thang, loadData])

  const nameByUserId = useMemo(() => Object.fromEntries(candidates.map((c) => [c.userId, c.ten])), [candidates])
  const resolveName = useCallback((uid: string) => nameByUserId[uid] || `Người dùng ${uid.slice(0, 8)}`, [nameByUserId])

  // Lãnh đạo phòng ban (không phải admin) tự động chỉ thấy đúng phòng ban mình — mirror hành vi
  // đã áp dụng cho Công việc/Việc định kỳ/5S. Admin lọc tùy chọn qua dropdown (mặc định "Tất cả").
  const visibleFactoryScores = useMemo(() => {
    if (isDeptLeader && !isAdmin) {
      return factoryScores.filter((s) => userDeptMap.get(s.user_id)?.id === myLeaderDepartmentId)
    }
    if (isAdmin && deptFilter) {
      return factoryScores.filter((s) => userDeptMap.get(s.user_id)?.id === deptFilter)
    }
    return factoryScores
  }, [factoryScores, isDeptLeader, isAdmin, userDeptMap, myLeaderDepartmentId, deptFilter])

  // Tiêu đề bảng "Toàn nhà máy" phải phản ánh đúng bộ lọc phòng ban đang áp dụng — mirror chính
  // xác điều kiện lọc của visibleFactoryScores ở trên (lãnh đạo phòng ban luôn khóa cứng theo
  // phòng ban mình; admin theo dropdown deptFilter nếu có chọn).
  const effectiveDeptId = isDeptLeader && !isAdmin ? myLeaderDepartmentId : isAdmin ? deptFilter || null : null
  const effectiveDeptName = effectiveDeptId ? departments.find((d) => d.id === effectiveDeptId)?.name ?? null : null

  const handleCompute = async () => {
    if (!factoryId) return
    setComputing(true)
    setComputeMsg("")
    try {
      const count = await computeKpiMonthlyScores(factoryId, nam, thang)
      setComputeMsg(`Đã tính điểm cho ${count} người (tháng ${thang}/${nam}).`)
      void loadData(factoryId, user!.id, canViewAll, nam, thang)
    } catch (err) {
      setLoadError(getKpiErrorMessage(err, "Không tính được điểm KPI tháng."))
    } finally {
      setComputing(false)
    }
  }

  const myScoreThisMonth = myScores.find((s) => s.nam === nam && s.thang === thang)

  // Khóa 1 điểm tháng (chỉ canCompute = admin/kpi.manage_config) — không có "mở khóa", mọi thay
  // đổi sau khi khóa phải qua khiếu nại + kpi_monthly_score_adjust (có audit log).
  const handleLock = async (scoreId: string) => {
    if (!factoryId || !user) return
    setLockingId(scoreId)
    setLoadError("")
    try {
      await lockKpiMonthlyScore(scoreId)
      void loadData(factoryId, user.id, canViewAll, nam, thang)
    } catch (err) {
      setLoadError(getKpiErrorMessage(err, "Không khóa được điểm này."))
    } finally {
      setLockingId(null)
    }
  }

  // Mở khoá sổ 1 điểm tháng (CHỈ admin, lý do bắt buộc — RPC kiểm lại, ghi nhật ký bất biến).
  const handleUnlock = async (lyDo: string) => {
    if (!factoryId || !user || !unlockTarget) return
    setUnlocking(true)
    setLoadError("")
    try {
      await unlockKpiMonthlyScore(unlockTarget.id, lyDo)
      setUnlockTarget(null)
      void loadData(factoryId, user.id, canViewAll, nam, thang)
    } catch (err) {
      setUnlockTarget(null)
      setLoadError(getKpiErrorMessage(err, "Không mở khoá được điểm này."))
    } finally {
      setUnlocking(false)
    }
  }

  // Lịch sử điều chỉnh (kpi_score_adjustments) của điểm tháng đang chọn — chỉ có khi đã khóa sổ.
  useEffect(() => {
    let alive = true
    if (!myScoreThisMonth || myScoreThisMonth.trang_thai !== "da_khoa") {
      setMyAdjustments([])
      return
    }
    void fetchKpiScoreAdjustments(myScoreThisMonth.id)
      .then((rows) => { if (alive) setMyAdjustments(rows) })
      .catch(() => { if (alive) setMyAdjustments([]) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myScoreThisMonth?.id, myScoreThisMonth?.trang_thai])

  const openAppealModal = () => {
    setAppealNoiDung("")
    setAppealError("")
    setAppealModalOpen(true)
  }

  const handleSubmitAppeal = async () => {
    if (!factoryId || !user || !myScoreThisMonth) return
    if (!appealNoiDung.trim()) {
      setAppealError("Vui lòng nhập nội dung khiếu nại.")
      return
    }
    setAppealSubmitting(true)
    setAppealError("")
    try {
      await createKpiAppealForMonthlyScore({
        factoryId,
        monthlyScoreId: myScoreThisMonth.id,
        nguoiKhieuNaiId: user.id,
        noiDung: appealNoiDung,
      })
      sendKpiNotify({
        factoryId,
        title: "Khiếu nại điểm KPI tháng mới",
        lines: [
          `👤 Người khiếu nại: ${user.full_name || user.username}`,
          `📅 Tháng: ${thang}/${nam}`,
          `📝 Nội dung: ${appealNoiDung.trim()}`,
        ],
        link: "/dashboard/kpi/appeals",
      })
      setAppealModalOpen(false)
      setComputeMsg("Đã gửi khiếu nại — admin sẽ xem xét và phản hồi tại tab Khiếu nại.")
    } catch (err) {
      setAppealError(getKpiAppealErrorMessage(err, "Không gửi được khiếu nại."))
    } finally {
      setAppealSubmitting(false)
    }
  }

  if (loading) {
    return (
      <KpiShell>
        <ListState kind="loading" message="Đang tải bảng điểm..." />
      </KpiShell>
    )
  }

  const selectCls = "h-9 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 outline-none focus:border-mod-600"

  return (
    <KpiShell
      banner={
        <PageHeaderBanner
          title="Bảng điểm KPI"
          subtitle="KPI tháng = (A·Hoàn thành + B·Đúng hạn + C·5S + D·Chuyên môn) × Hệ số chuyên cần"
          theme="violet"
          icon={Award}
          action={
            canCompute ? (
              <button
                onClick={() => void handleCompute()}
                disabled={computing}
                className="flex h-9 items-center gap-1.5 rounded-xl bg-white px-3.5 text-[13px] font-bold text-mod-800 shadow-sm hover:bg-mod-50 disabled:opacity-60"
              >
                <Calculator size={15} /> {computing ? "Đang tính..." : "Tính điểm tháng"}
              </button>
            ) : undefined
          }
        />
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SegmentedTabs
            ariaLabel="Chọn khu bảng điểm"
            value={scoreView}
            onChange={(v) => {
              if (v === "chi-tiet") setDetailUserId(null)
              setScoreView(v)
            }}
            size="sm"
            items={[
              { key: "tong-quan", label: "Tổng quan", icon: TrendingUp },
              { key: "chi-tiet", label: "Chi tiết cách tính", icon: ListTree },
              { key: "xep-hang", label: "Bảng xếp hạng", icon: ListOrdered },
            ]}
          />
          <div className="flex flex-wrap items-center gap-2">
            <select value={thang} onChange={(e) => setThang(Number(e.target.value))} className={selectCls} aria-label="Tháng">
              {MONTH_OPTIONS.map((m) => (
                <option key={m} value={m}>Tháng {m}</option>
              ))}
            </select>
            <select value={nam} onChange={(e) => setNam(Number(e.target.value))} className={selectCls} aria-label="Năm">
              {YEAR_OPTIONS.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
            {isAdmin && departments.length > 0 && (
              <select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} className={selectCls} aria-label="Phòng ban">
                <option value="">Tất cả phòng ban</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            )}
          </div>
        </div>

        {computeMsg && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-700">{computeMsg}</div>}
        {loadError && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">{loadError}</div>}

        {scoreView === "tong-quan" ? (
          <>
            {/* Điểm của chính mình tháng đang chọn — khối hero */}
            <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5">
                <div className="flex items-center gap-1.5 text-sm font-extrabold text-slate-700">
                  <TrendingUp size={15} className="text-mod-600" /> Điểm của bạn — Tháng {thang}/{nam}
                </div>
                {myScoreThisMonth?.trang_thai === "da_khoa" && (
                  <button
                    onClick={openAppealModal}
                    className="flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-600 hover:bg-rose-50 hover:text-rose-700"
                  >
                    <Flag size={13} /> Khiếu nại điểm này
                  </button>
                )}
              </div>
              <div className="p-4">
                {dataLoading ? (
                  <div className="py-4 text-center text-sm text-slate-400">Đang tải...</div>
                ) : myScoreThisMonth ? (
                  <>
                    <ScoreBreakdown score={myScoreThisMonth} />
                    {myAdjustments.length > 0 && (
                      <div className="mt-4 border-t border-slate-100 pt-3">
                        <div className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-slate-500">
                          <History size={12} /> Lịch sử điều chỉnh
                        </div>
                        <div className="space-y-1.5">
                          {myAdjustments.map((a) => (
                            <div key={a.id} className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600">
                              <span className="font-semibold text-slate-700">{a.diem_truoc ?? "—"} → {a.diem_sau ?? "—"}</span>
                              {" · "}{a.ly_do}{" "}
                              <span className="text-slate-400">({formatKpiDateTime(a.created_at)})</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="py-4 text-center text-sm text-slate-400">Chưa có điểm cho tháng này.</div>
                )}
              </div>
            </div>

            {/* Lịch sử điểm cá nhân các tháng */}
            {myScores.length > 0 && (
              <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="border-b border-slate-100 px-4 py-2.5 text-sm font-extrabold text-slate-700">Lịch sử điểm của bạn</div>
                <ResponsiveTableWrapper className="rounded-none border-0 shadow-none">
                  <table className="enterprise-table dense min-w-[460px]">
                    <thead>
                      <tr>
                        <th>Tháng</th>
                        <th className="w-1/2">Mức điểm</th>
                        <th className="text-right">Tổng</th>
                        <th>Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody>
                      {myScores.map((s) => (
                        <tr key={s.id}>
                          <td className="whitespace-nowrap font-semibold text-slate-700">Tháng {s.thang}/{s.nam}</td>
                          <td><KpiProgressBar percent={s.diem_tong ?? 0} size="sm" showLabel={false} /></td>
                          <td className="text-right"><ScoreChip value={s.diem_tong} /></td>
                          <td><StatusBadge domain="kpi_score" status={s.trang_thai} size="xs" /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ResponsiveTableWrapper>
              </div>
            )}

            {/* Bảng toàn nhà máy — chỉ admin/kpi.view_all + lãnh đạo phòng ban */}
            {canViewAll && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-extrabold text-slate-700">{effectiveDeptName || "Toàn nhà máy"} — Tháng {thang}/{nam}</div>
                  <div className="text-[11.5px] text-slate-400">Ô Tổng: xanh ≥ 85 · vàng 70–85 · đỏ &lt; 70</div>
                </div>
                {dataLoading ? (
                  <ListState kind="loading" message="Đang tải điểm..." />
                ) : visibleFactoryScores.length === 0 ? (
                  <ListState kind="empty" message="Chưa có điểm nào được tính cho tháng này." />
                ) : (
                  <ResponsiveTableWrapper>
                    <table className="enterprise-table dense min-w-[860px]">
                      <thead>
                        <tr>
                          <th>Nhân sự</th>
                          <th>Phòng ban</th>
                          <th className="text-right">A</th>
                          <th className="text-right">B</th>
                          <th className="text-right">C</th>
                          <th className="text-right">D</th>
                          <th className="text-right">Hệ số CC</th>
                          <th className="text-right">Tổng</th>
                          <th>Trạng thái</th>
                          <th className="text-right">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleFactoryScores.map((s) => (
                          <tr key={s.id}>
                            <td className="whitespace-nowrap font-semibold text-slate-800">{resolveName(s.user_id)}</td>
                            <td className="whitespace-nowrap text-slate-500">{userDeptMap.get(s.user_id)?.name || "—"}</td>
                            <td className="text-right tabular-nums">{s.diem_hoan_thanh ?? "—"}</td>
                            <td className="text-right tabular-nums">{s.diem_dung_han ?? "—"}</td>
                            <td className="text-right tabular-nums">{s.diem_5s ?? "—"}</td>
                            <td className="text-right tabular-nums">{s.diem_chuyen_mon ?? "—"}</td>
                            <td className="text-right tabular-nums" title={attendanceSummaryText(s)}>{s.he_so_chuyen_can ?? "—"}</td>
                            <td className="text-right"><ScoreChip value={s.diem_tong} /></td>
                            <td><StatusBadge domain="kpi_score" status={s.trang_thai} size="xs" /></td>
                            <td className="w-px whitespace-nowrap text-right">
                              <IconActionGroup>
                                <RowAction
                                  kind="view"
                                  label="Xem chi tiết cách tính"
                                  onClick={() => { setDetailUserId(s.user_id); setScoreView("chi-tiet") }}
                                />
                                {canCompute && s.trang_thai === "nhap" && (
                                  <IconAction
                                    icon={Lock}
                                    label="Khóa sổ điểm này"
                                    tone="neutral"
                                    loading={lockingId === s.id}
                                    disabled={lockingId === s.id}
                                    onClick={() => void handleLock(s.id)}
                                  />
                                )}
                                {isAdmin && s.trang_thai === "da_khoa" && (
                                  <IconAction icon={LockOpen} label="Mở khoá sổ (admin)" tone="danger" onClick={() => setUnlockTarget(s)} />
                                )}
                              </IconActionGroup>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </ResponsiveTableWrapper>
                )}
              </div>
            )}
          </>
        ) : scoreView === "chi-tiet" ? (
          user &&
          factoryId && (
            <>
              {detailUserId && detailUserId !== user.id && (
                <button
                  onClick={() => setDetailUserId(null)}
                  className="flex items-center gap-1.5 text-xs font-bold text-mod-600 hover:text-mod-800"
                >
                  <ArrowLeft size={12} /> Quay lại xem của tôi
                </button>
              )}
              <MyScoreExplain
                factoryId={factoryId}
                userId={detailUserId ?? user.id}
                subjectName={detailUserId && detailUserId !== user.id ? resolveName(detailUserId) : "bạn"}
                nam={nam}
                thang={thang}
              />
            </>
          )
        ) : (
          user && factoryId && <ScoreRankingView factoryId={factoryId} userId={user.id} nam={nam} thang={thang} />
        )}
      </div>

      {appealModalOpen && myScoreThisMonth && (
        <ModalShell
          title="Khiếu nại điểm KPI tháng"
          onClose={() => setAppealModalOpen(false)}
          maxWidth="md"
          footer={
            <>
              <button onClick={() => setAppealModalOpen(false)} className="px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">
                Hủy
              </button>
              <button
                onClick={() => void handleSubmitAppeal()}
                disabled={appealSubmitting}
                className="px-5 py-2.5 bg-brand-600 hover:bg-brand-700 text-white font-bold rounded-xl shadow-md disabled:opacity-60"
              >
                {appealSubmitting ? "Đang gửi..." : "Gửi khiếu nại"}
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <p className="text-xs text-slate-500">
              Điểm tháng {thang}/{nam} của bạn (hiện <strong>{myScoreThisMonth.diem_tong ?? "—"}</strong>) đã được khóa
              sổ. Nếu bạn cho rằng điểm chưa chính xác, hãy nêu rõ lý do để admin xem xét lại.
            </p>
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1.5">Nội dung khiếu nại</label>
              <textarea
                value={appealNoiDung}
                onChange={(e) => setAppealNoiDung(e.target.value)}
                rows={4}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-mod-600"
              />
            </div>
            {appealError && <div className="text-xs font-semibold text-red-600">{appealError}</div>}
          </div>
        </ModalShell>
      )}
      {unlockTarget && (
        <ReasonConfirmDialog
          title="Mở khoá sổ điểm KPI"
          subtitle={`${resolveName(unlockTarget.user_id)} · tháng ${unlockTarget.thang}/${unlockTarget.nam} · điểm ${unlockTarget.diem_tong ?? "—"}`}
          points={[
            "Điểm trở về trạng thái Nháp — lần \"Tính điểm tháng\" sau sẽ tính lại và ghi đè (kể cả điểm đã điều chỉnh).",
            "Lịch sử điều chỉnh cũ vẫn giữ; lần mở khoá này được ghi nhật ký, không xoá được.",
            "Muốn chốt lại thì bấm Khóa sau khi tính lại.",
          ]}
          reasonLabel="Lý do mở khoá"
          confirmLabel="Mở khoá"
          busy={unlocking}
          onConfirm={(lyDo) => void handleUnlock(lyDo)}
          onCancel={() => setUnlockTarget(null)}
        />
      )}
    </KpiShell>
  )
}

// Màu ô điểm theo dải (≥ 85 xanh · 70–85 vàng · < 70 đỏ) — CHỈ trình bày, không đổi số.
function scoreTone(v: number | null): "valid" | "warn" | "danger" | "draft" {
  if (v === null || v === undefined) return "draft"
  if (v >= 85) return "valid"
  if (v >= 70) return "warn"
  return "danger"
}

function ScoreChip({ value }: { value: number | null }) {
  return (
    <span className={`inline-block min-w-[3rem] rounded-lg border px-2 py-0.5 text-right text-[13px] font-extrabold tabular-nums ${TONE_CLASSES[scoreTone(value)].badge}`}>
      {value ?? "—"}
    </span>
  )
}

function ScoreBreakdown({ score }: { score: KpiMonthlyScore }) {
  const tamTinh = score.chi_tiet?.cong_thuc_version === 2 && score.chi_tiet.chuyen_can?.tam_tinh
  return (
    <div className="grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
      <div className="flex flex-col items-center justify-center gap-1.5 rounded-2xl bg-mod-50 px-4 py-4 text-center">
        <div className="text-[11px] font-bold uppercase tracking-wider text-mod-600">Tổng điểm</div>
        <div className="text-4xl font-extrabold tabular-nums text-mod-800">{score.diem_tong ?? "—"}</div>
        <div className="flex flex-wrap justify-center gap-1">
          <StatusBadge domain="kpi_score" status={score.trang_thai} size="xs" />
          {tamTinh && <StatusBadge tone="warn" label="Tạm tính" size="xs" />}
        </div>
        <div className="text-[11.5px] font-semibold text-slate-500">Hệ số chuyên cần ×{score.he_so_chuyen_can ?? "—"}</div>
      </div>
      <div className="min-w-0">
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <Metric label="Hoàn thành (A)" value={score.diem_hoan_thanh} color="sky" />
          <Metric label="Đúng hạn (B)" value={score.diem_dung_han} color="amber" />
          <Metric label="5S (C)" value={score.diem_5s} color="emerald" />
          <Metric label="Chuyên môn (D)" value={score.diem_chuyen_mon} color="violet" />
        </div>
        <div className="mt-2 text-[11px] text-slate-400">{attendanceSummaryText(score)}</div>
      </div>
    </div>
  )
}

/** Dòng tóm tắt chuyên cần của 1 dòng điểm đã lưu — v2 (C5) theo ngày công, v1 theo ngày chấm D. */
function attendanceSummaryText(score: KpiMonthlyScore): string {
  const cc = score.chi_tiet?.cong_thuc_version === 2 ? score.chi_tiet.chuyen_can : undefined
  if (!cc) return `Số ngày có chấm chuyên môn: ${score.so_ngay_co_cham ?? 0} (công thức cũ)`
  if (cc.khong_xet) return cc.khong_xet
  const parts = [`Có mặt ${(cc.co_mat ?? 0) + (cc.phep_thuong_bu ?? 0)}/${cc.cong_chuan ?? "—"} công chuẩn`]
  if (cc.phep_thuong_bu) parts.push(`gồm ${cc.phep_thuong_bu} ngày phép thưởng bù`)
  if (cc.khong_phep) parts.push(`${cc.khong_phep} ngày nghỉ không phép`)
  if (cc.ngay_chuyen_can) parts.push(`${cc.ngay_chuyen_can} ngày chuyên cần`)
  if (cc.tam_tinh) parts.push("tạm tính — tháng chưa kết thúc")
  return parts.join(" · ")
}

// Ô thành phần A/B/C/D — thẻ trắng, viền trái màu thành phần, kèm thanh mức điểm.
const METRIC_COLOR: Record<string, string> = {
  sky: "border-l-sky-400",
  amber: "border-l-amber-400",
  emerald: "border-l-emerald-400",
  violet: "border-l-mod-600",
}

function Metric({ label, value, color, bar = true }: { label: string; value: number | null; color: string; bar?: boolean }) {
  return (
    <div className={`rounded-xl border border-slate-200 border-l-4 bg-white px-3 py-2 ${METRIC_COLOR[color]}`}>
      <div className="text-[10.5px] font-bold uppercase tracking-wide text-slate-500">{label}</div>
      <div className="text-xl font-extrabold tabular-nums text-slate-800">{value ?? "—"}</div>
      {bar && value !== null && <KpiProgressBar percent={value} size="sm" showLabel={false} />}
    </div>
  )
}

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

function fmtPct(v: number | null): string {
  return v === null ? "—" : `${v}%`
}

// Sub-tab "Chi tiết cách tính điểm" — mặc định của chính người xem, nhưng admin/lãnh đạo có thể
// mở của người khác qua nút "Xem chi tiết" ở bảng "Toàn nhà máy" (userId khi đó là user_id của
// dòng đã bấm, subjectName là tên hiển thị tương ứng). Tính lại real-time, không đọc
// kpi_monthly_scores.chi_tiet.
function MyScoreExplain({
  factoryId,
  userId,
  subjectName,
  nam,
  thang,
}: {
  factoryId: string
  userId: string
  subjectName: string
  nam: number
  thang: number
}) {
  const [loadingBd, setLoadingBd] = useState(true)
  const [bdError, setBdError] = useState("")
  const [primaryGroup, setPrimaryGroup] = useState<MyPrimaryGroup>(null)
  const [weights, setWeights] = useState<KpiScoreWeights[]>([])
  const [tasks, setTasks] = useState<BreakdownTask[]>([])
  const [evals5s, setEvals5s] = useState<Breakdown5s[]>([])
  const [daily, setDaily] = useState<BreakdownDailyEvaluation[]>([])
  const [att, setAtt] = useState<KpiAttendanceSummary | null>(null)

  useEffect(() => {
    let alive = true
    const load = async () => {
      setLoadingBd(true)
      setBdError("")
      try {
        const [pg, w, t, e5s, d, attRows] = await Promise.all([
          fetchMyPrimaryGroup(factoryId, userId),
          fetchKpiScoreWeights(factoryId),
          fetchScoreBreakdownTasks(factoryId, userId, nam, thang),
          fetchScoreBreakdown5s(factoryId, userId, nam, thang),
          fetchScoreBreakdownDaily(factoryId, userId, nam, thang),
          fetchKpiAttendanceSummary(factoryId, nam, thang, userId),
        ])
        if (!alive) return
        setPrimaryGroup(pg)
        setWeights(w)
        setTasks(t)
        setEvals5s(e5s)
        setDaily(d)
        setAtt(attRows[0] ?? null)
      } catch (err) {
        if (alive) setBdError(getKpiErrorMessage(err, "Không tải được chi tiết cách tính điểm."))
      } finally {
        if (alive) setLoadingBd(false)
      }
    }
    void load()
    return () => { alive = false }
  }, [factoryId, userId, nam, thang])

  if (loadingBd) return <ListState kind="loading" message="Đang tính chi tiết..." />
  if (bdError) return <ListState kind="error" message={bdError} />

  const d = defaultKpiScoreWeights()
  const applicable =
    (primaryGroup && weights.find((w) => w.group_id === primaryGroup.id)) ||
    weights.find((w) => w.group_id === null) ||
    null
  const wA = applicable?.trong_so_hoan_thanh ?? d.trong_so_hoan_thanh
  const wB = applicable?.trong_so_dung_han ?? d.trong_so_dung_han
  const wC = applicable?.trong_so_5s ?? d.trong_so_5s
  const wD = applicable?.trong_so_chuyen_mon ?? d.trong_so_chuyen_mon
  // B: tua chuẩn có thể đặt theo tháng ⇒ ưu tiên số do RPC tổng hợp trả (đúng tháng đang xem).
  const tuaChuan = att?.tua_chuan ?? applicable?.so_ngay_nghi_tua_chuan ?? d.so_ngay_nghi_tua_chuan
  const mucPhat = applicable?.he_so_phat_khong_phep ?? d.he_so_phat_khong_phep
  const heSoMin = applicable?.he_so_chuyen_can_min ?? d.he_so_chuyen_can_min
  const heSoMax = applicable?.he_so_chuyen_can_max ?? d.he_so_chuyen_can_max

  // A
  const hasA = tasks.length > 0
  // C8 B3: bình quân có trọng số theo độ khó (Dễ 1 · Vừa 2 · Khó 3) — khớp RPC kpi_compute_monthly_scores (20261227).
  const sumW = tasks.reduce((s, t) => s + t.do_kho, 0)
  const scoreA = hasA && sumW > 0 ? round1(tasks.reduce((s, t) => s + (t.tien_do_nghiem_thu ?? t.tien_do) * t.do_kho, 0) / sumW) : null

  // B — chỉ task đã đến hạn
  const cutoff = computeCutoffMs(nam, thang)
  const dueTasks = tasks.filter((t) => {
    const due = new Date(t.han_hoan_thanh).getTime()
    return !Number.isNaN(due) && due <= cutoff
  })
  const hasB = dueTasks.length > 0
  const onTimeW = dueTasks
    .filter((t) => t.da_nop_luc && new Date(t.da_nop_luc).getTime() <= new Date(t.han_hoan_thanh).getTime())
    .reduce((s, t) => s + t.do_kho, 0)
  const dueW = dueTasks.reduce((s, t) => s + t.do_kho, 0)
  const scoreB = hasB && dueW > 0 ? round1((onTimeW / dueW) * 100) : null

  // C
  const to5sPoint = (k: Breakdown5s["ket_qua"]) => (k === "dat" ? 100 : k === "tuong_doi" ? 50 : 0)
  const hasC = evals5s.length > 0
  const scoreC = hasC ? round1(evals5s.reduce((s, e) => s + to5sPoint(e.ket_qua), 0) / evals5s.length) : null

  // D
  const dayScores = groupDailyByDay(daily)
  const hasD = dayScores.length > 0
  const scoreD = hasD ? round1(dayScores.reduce((s, dsc) => s + dsc.pctNgay, 0) / dayScores.length) : null

  // C5: hệ số chuyên cần lấy từ module Chấm công (cùng hàm SQL mà RPC tính điểm dùng).
  // Không có dòng tổng hợp (tài khoản không active) ⇒ 1,00. Tháng làm không trọn ⇒ không có điểm.
  const khongTron = att?.khong_tron === true
  const heSoChuyenCan = att ? (att.he_so ?? 1) : 1
  const wAEff = hasA ? wA : 0
  const wBEff = hasB ? wB : 0
  const wCEff = hasC ? wC : 0
  const wDEff = hasD ? wD : 0
  const wSumEff = wAEff + wBEff + wCEff + wDEff
  const diemTong =
    wSumEff > 0 && !khongTron
      ? round1((((scoreA ?? 0) * wAEff + (scoreB ?? 0) * wBEff + (scoreC ?? 0) * wCEff + (scoreD ?? 0) * wDEff) / wSumEff) * heSoChuyenCan)
      : null

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-2 text-sm font-extrabold text-slate-700">Trọng số áp dụng cho {subjectName}</div>
        <p className="mb-2 text-xs text-slate-500">
          {primaryGroup
            ? <>Theo nhóm chuyên môn chính: <strong>{primaryGroup.name}</strong></>
            : `${subjectName === "bạn" ? "Bạn" : subjectName} chưa thuộc nhóm chuyên môn nào — dùng cấu hình mặc định toàn nhà máy.`}
          {applicable?.group_id == null && primaryGroup && " (nhóm này chưa có cấu hình riêng, đang dùng mặc định toàn nhà máy)"}
        </p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Metric label="Hoàn thành (A) %" value={wA} color="sky" bar={false} />
          <Metric label="Đúng hạn (B) %" value={wB} color="amber" bar={false} />
          <Metric label="5S (C) %" value={wC} color="emerald" bar={false} />
          <Metric label="Chuyên môn (D) %" value={wD} color="violet" bar={false} />
        </div>
        <div className="mt-2 text-[11px] text-slate-400">
          Công chuẩn = ngày lịch − {tuaChuan} ngày tua · Trừ {mucPhat} / ngày nghỉ không phép · Hệ số chuyên cần:{" "}
          {heSoMin}–{heSoMax}
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-2 flex items-center justify-between text-sm font-extrabold text-slate-700">
          <span>A — Hoàn thành</span>
          <span className="text-sky-600">Trung bình theo độ khó: {fmtPct(scoreA)}</span>
        </div>
        {tasks.length === 0 ? (
          <div className="py-3 text-center text-xs text-slate-400">
            Không có việc nào trong tháng → không tính vào điểm tổng tháng này (đã loại khỏi công
            thức, các thành phần còn lại được renormalize theo tỷ trọng tương ứng).
          </div>
        ) : (
          <ResponsiveTableWrapper className="rounded-none border-0 shadow-none">
            <table className="enterprise-table dense min-w-[520px]">
              <thead>
                <tr>
                  <th>Việc</th>
                  <th>Ngày giao</th>
                  <th>Trạng thái</th>
                  <th>Độ khó</th>
                  <th className="text-right">%</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((t) => (
                  <tr key={t.task_id}>
                    <td className="font-semibold text-slate-700">{t.tieu_de}</td>
                    <td className="text-slate-600">{t.ngay_giao}</td>
                    <td><StatusBadge domain="kpi_task" status={t.trang_thai} size="xs" /></td>
                    <td className="text-slate-600">{kpiDoKhoLabel(t.do_kho)} ×{t.do_kho}</td>
                    <td className="text-right font-bold tabular-nums text-slate-700">{t.tien_do_nghiem_thu ?? t.tien_do}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ResponsiveTableWrapper>
        )}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-2 flex items-center justify-between text-sm font-extrabold text-slate-700">
          <span>B — Đúng hạn</span>
          <span className="text-amber-600">Theo độ khó: {fmtPct(scoreB)}</span>
        </div>
        {dueTasks.length === 0 ? (
          <div className="py-3 text-center text-xs text-slate-400">
            Không có việc nào đã đến hạn trong tháng → không tính vào điểm tổng tháng này (đã loại
            khỏi công thức, các thành phần còn lại được renormalize theo tỷ trọng tương ứng).
          </div>
        ) : (
          <ResponsiveTableWrapper className="rounded-none border-0 shadow-none">
            <table className="enterprise-table dense min-w-[520px]">
              <thead>
                <tr>
                  <th>Việc</th>
                  <th>Hạn</th>
                  <th>Đã nộp lúc</th>
                  <th>Độ khó</th>
                  <th className="text-right">Kết quả</th>
                </tr>
              </thead>
              <tbody>
                {dueTasks.map((t) => {
                  const onTime = !!t.da_nop_luc && new Date(t.da_nop_luc).getTime() <= new Date(t.han_hoan_thanh).getTime()
                  return (
                    <tr key={t.task_id}>
                      <td className="font-semibold text-slate-700">{t.tieu_de}</td>
                      <td className="text-slate-600">{new Date(t.han_hoan_thanh).toLocaleString("vi-VN")}</td>
                      <td className="text-slate-600">{t.da_nop_luc ? new Date(t.da_nop_luc).toLocaleString("vi-VN") : "Chưa nộp"}</td>
                      <td className="text-slate-600">{kpiDoKhoLabel(t.do_kho)} ×{t.do_kho}</td>
                      <td className="text-right"><StatusBadge tone={onTime ? "valid" : "danger"} label={onTime ? "Đúng hạn" : "Trễ hạn"} size="xs" /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </ResponsiveTableWrapper>
        )}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-2 flex items-center justify-between text-sm font-extrabold text-slate-700">
          <span>C — 5S</span>
          <span className="text-emerald-600">Trung bình: {fmtPct(scoreC)}</span>
        </div>
        {evals5s.length === 0 ? (
          <div className="py-3 text-center text-xs text-slate-400">
            Không có lượt chấm 5S nào trong tháng → không tính vào điểm tổng tháng này (đã loại
            khỏi công thức, các thành phần còn lại được renormalize theo tỷ trọng tương ứng).
          </div>
        ) : (
          <ResponsiveTableWrapper className="rounded-none border-0 shadow-none">
            <table className="enterprise-table dense min-w-[520px]">
              <thead>
                <tr>
                  <th>Vị trí</th>
                  <th>Tuần</th>
                  <th>Kết quả</th>
                  <th className="text-right">Điểm</th>
                </tr>
              </thead>
              <tbody>
                {evals5s.map((e) => (
                  <tr key={e.id}>
                    <td className="font-semibold text-slate-700">{e.vi_tri_ten}</td>
                    <td className="text-slate-600">{e.tuan_bat_dau}</td>
                    <td><StatusBadge domain="kpi_result" status={e.ket_qua} size="xs" /></td>
                    <td className="text-right font-bold tabular-nums text-slate-700">{to5sPoint(e.ket_qua)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ResponsiveTableWrapper>
        )}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-2 flex items-center justify-between text-sm font-extrabold text-slate-700">
          <span>D — Chuyên môn</span>
          <span className="text-mod-600">Trung bình: {fmtPct(scoreD)}</span>
        </div>
        {dayScores.length === 0 ? (
          <div className="py-3 text-center text-xs text-slate-400">
            Không có ngày nào có chấm chuyên môn (nhóm chính) trong tháng → không tính vào điểm
            tổng tháng này (đã loại khỏi công thức, các thành phần còn lại được renormalize theo
            tỷ trọng tương ứng).
          </div>
        ) : (
          <>
            <ResponsiveTableWrapper className="rounded-none border-0 shadow-none">
              <table className="enterprise-table dense min-w-[520px]">
                <thead>
                  <tr>
                    <th>Ngày</th>
                    <th>%Chính</th>
                    <th>Choàng</th>
                    <th>Điểm ngày / Max</th>
                    <th className="text-right">%Ngày</th>
                  </tr>
                </thead>
                <tbody>
                  {dayScores.map((dsc) => (
                    <tr key={dsc.ngay}>
                      <td className="font-semibold text-slate-700">{dsc.ngay}</td>
                      <td className="text-slate-600">{dsc.chinhPct}%</td>
                      <td className="text-slate-600">
                        {dsc.choangEntries.length === 0 ? "—" : dsc.choangEntries.map((c) => `${c.group_ten} (${c.pct}%)`).join(", ")}
                      </td>
                      <td className="text-slate-600">{round1(dsc.diemNgay)} / {dsc.maxNgay}</td>
                      <td className="text-right font-bold tabular-nums text-slate-700">{round1(dsc.pctNgay)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ResponsiveTableWrapper>
            <div className="mt-2 text-[11px] text-slate-400">Số ngày có chấm chuyên môn: {dayScores.length}</div>
          </>
        )}
      </div>

      <AttendanceFactorCard att={att} subjectName={subjectName} />

      <div className="rounded-2xl border border-mod-200 bg-mod-50 p-4 shadow-sm">
        <div className="mb-2 text-sm font-extrabold text-mod-800">Kết quả cuối cùng (tính lại real-time)</div>
        {khongTron ? (
          <p className="text-sm text-slate-600">
            Tháng làm không trọn (vào làm / nghỉ việc giữa tháng) — không tính KPI tháng này.
          </p>
        ) : wSumEff === 0 ? (
          <p className="text-sm text-slate-600">
            Chưa đủ dữ liệu để chấm điểm tháng này — {subjectName === "bạn" ? "Bạn" : subjectName}{" "}
            không có việc nào, không có việc đến hạn, không phụ trách 5S, và không có ngày chấm
            chuyên môn nào trong tháng.
          </p>
        ) : (
          <>
            <div className="text-sm text-slate-700">
              (
              {[hasA ? `${wA}×${scoreA}` : null, hasB ? `${wB}×${scoreB}` : null, hasC ? `${wC}×${scoreC}` : null, hasD ? `${wD}×${scoreD}` : null]
                .filter((v): v is string => v !== null)
                .join(" + ")}
              ) / {wSumEff} × {round1(heSoChuyenCan)} = <strong className="text-lg text-mod-800">{diemTong}</strong>
            </div>
            <p className="mt-2 text-[11px] text-slate-500">
              Số liệu tính lại real-time từ dữ liệu hiện tại — có thể khác với điểm đã lưu ở tab
              &quot;Tổng quan&quot; nếu dữ liệu thay đổi sau lần admin bấm &quot;Tính điểm
              tháng&quot; gần nhất.
            </p>
          </>
        )}
      </div>
    </div>
  )
}

// C5 — khối "Hệ số chuyên cần" ở Chi tiết cách tính điểm (số liệu từ module Chấm công).
function AttendanceFactorCard({ att, subjectName }: { att: KpiAttendanceSummary | null; subjectName: string }) {
  const who = subjectName === "bạn" ? "Bạn" : subjectName
  const tuSo = att ? att.co_mat + att.phep_thuong_bu : 0
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm font-extrabold text-slate-700">
        <span>Hệ số chuyên cần (từ Chấm công)</span>
        <span className="flex items-center gap-2">
          {att?.tam_tinh && (
            <StatusBadge tone="warn" label="Tạm tính — tháng chưa kết thúc" size="xs" />
          )}
          <span className="text-emerald-600">{att?.khong_tron ? "—" : (att?.he_so ?? 1).toFixed(3)}</span>
        </span>
      </div>
      {!att ? (
        <div className="py-2 text-xs text-slate-400">Không có số liệu chấm công cho tài khoản này — hệ số 1,00.</div>
      ) : att.khong_tron ? (
        <div className="py-2 text-xs text-slate-500">
          {who} vào làm / nghỉ việc giữa tháng (tháng làm không trọn) ⇒ không xếp loại, không tính KPI tháng này.
        </div>
      ) : att.khong_xet ? (
        <div className="py-2 text-xs text-slate-500">{att.khong_xet} ⇒ hệ số 1,00 (không thưởng, không trừ).</div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            <AttCell
              label="Có mặt"
              value={att.co_mat}
              hint={`tự động ${att.co_mat_tu_dong} · trực ca ${att.co_mat_truc_ca} · chấm tay ${att.co_mat_cham_tay}`}
            />
            <AttCell label="Phép thưởng bù" value={att.phep_thuong_bu} />
            <AttCell label="Nghỉ không phép" value={att.khong_phep} />
            <AttCell label="Công chuẩn" value={att.cong_chuan} hint={`${att.so_ngay_lich} ngày lịch − ${att.tua_chuan} tua`} />
            <AttCell label="Nghỉ tua" value={att.nghi_tua} />
            <AttCell label="Nghỉ có phép" value={att.co_phep} />
            <AttCell label="Chưa ghi nhận" value={att.chua_ghi_nhan} hint={`trong ${att.so_ngay_da_qua} ngày đã qua`} />
            {att.ngay_chuyen_can != null && (
              <AttCell
                label="Ngày chuyên cần"
                value={att.ngay_chuyen_can}
                hint="nghỉ tua vẫn làm việc của nhóm chính — chỉ dùng khi bằng điểm"
              />
            )}
          </div>
          {att.tua_nguon && (
            <div className="mt-2 text-[11px] text-slate-500">
              Tua chuẩn {att.tua_chuan} ngày — theo {KPI_TUA_SOURCE_LABEL[att.tua_nguon] || att.tua_nguon}
              {att.tua_ly_do ? <> · lý do: <span className="text-slate-700">{att.tua_ly_do}</span></> : null}
            </div>
          )}
          <div className="mt-3 text-sm text-slate-700">
            ({tuSo} ÷ {att.cong_chuan}){att.khong_phep > 0 ? ` − ${att.khong_phep} × ${att.muc_phat}` : ""} ={" "}
            {(tuSo / att.cong_chuan - att.khong_phep * att.muc_phat).toFixed(3)} → giới hạn [{att.he_so_min}; {att.he_so_max}] ={" "}
            <strong className="text-emerald-700">{(att.he_so ?? 1).toFixed(3)}</strong>
          </div>
          <p className="mt-2 text-[11px] text-slate-500">
            Ngày &quot;chưa ghi nhận&quot; (không thao tác trên app, chưa ai chấm) không cộng vào có mặt nhưng không bị trừ.
            Nghỉ tua / nghỉ có phép không bù cũng không cộng. Có mặt tự động được đồng bộ khi mở Lịch công hoặc khi bấm
            &quot;Tính điểm tháng&quot;.{" "}
            <Link href="/dashboard/attendance" className="font-bold text-emerald-700 hover:underline">
              Mở Lịch công tháng
            </Link>
          </p>
        </>
      )}
    </div>
  )
}

function AttCell({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-3 py-2">
      <div className="text-[10px] font-bold uppercase text-slate-400">{label}</div>
      <div className="text-lg font-extrabold text-slate-700">{value}</div>
      {hint && <div className="text-[10px] text-slate-400">{hint}</div>}
    </div>
  )
}

const RANK_MODE_LABEL: Record<"nhom" | "phong-ban", string> = { nhom: "Theo nhóm chuyên môn", "phong-ban": "Theo phòng ban" }

// Sub-tab "Bảng xếp hạng" — ẩn danh theo Nhóm chuyên môn hoặc Phòng ban. Gọi 2 RPC SECURITY
// DEFINER (kpi_score_ranking_by_group/_by_department) — chỉ trả {rank, diem_tong, is_me}, không
// bao giờ lộ tên người khác, nên mọi kpi.view user gọi được (không cần kpi.view_all).
function ScoreRankingView({ factoryId, userId, nam, thang }: { factoryId: string; userId: string; nam: number; thang: number }) {
  const [mode, setMode] = useState<"nhom" | "phong-ban">("nhom")
  const [groups, setGroups] = useState<KpiGroupOption[]>([])
  const [departments, setDepartments] = useState<DepartmentOption[]>([])
  const [selectedGroupId, setSelectedGroupId] = useState("")
  const [selectedDeptId, setSelectedDeptId] = useState("")
  const [myGroupId, setMyGroupId] = useState<string | null>(null)
  const [loadingOptions, setLoadingOptions] = useState(true)
  const [optionsError, setOptionsError] = useState("")
  const [rows, setRows] = useState<KpiScoreRankingRow[]>([])
  const [loadingRanking, setLoadingRanking] = useState(false)
  const [rankError, setRankError] = useState("")

  useEffect(() => {
    let alive = true
    const load = async () => {
      setLoadingOptions(true)
      setOptionsError("")
      try {
        const [g, d, pg] = await Promise.all([
          loadAllPersonnelGroups(factoryId),
          fetchDepartmentOptions(),
          fetchMyPrimaryGroup(factoryId, userId),
        ])
        if (!alive) return
        setGroups(g)
        setDepartments(d)
        setMyGroupId(pg?.id || null)
        setSelectedGroupId(pg?.id || g[0]?.id || "")
        setSelectedDeptId(d[0]?.id || "")
      } catch (err) {
        if (alive) setOptionsError(getKpiErrorMessage(err, "Không tải được danh sách nhóm/phòng ban."))
      } finally {
        if (alive) setLoadingOptions(false)
      }
    }
    void load()
    return () => { alive = false }
  }, [factoryId, userId])

  useEffect(() => {
    const targetId = mode === "nhom" ? selectedGroupId : selectedDeptId
    if (!targetId) { setRows([]); return }
    let alive = true
    const load = async () => {
      setLoadingRanking(true)
      setRankError("")
      try {
        const data =
          mode === "nhom"
            ? await fetchKpiScoreRankingByGroup(factoryId, nam, thang, targetId)
            : await fetchKpiScoreRankingByDepartment(factoryId, nam, thang, targetId)
        if (alive) setRows(data)
      } catch (err) {
        if (alive) setRankError(getKpiErrorMessage(err, "Không tải được bảng xếp hạng."))
      } finally {
        if (alive) setLoadingRanking(false)
      }
    }
    void load()
    return () => { alive = false }
  }, [factoryId, nam, thang, mode, selectedGroupId, selectedDeptId])

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-extrabold text-slate-700">Bảng xếp hạng ẩn danh — Tháng {thang}/{nam}</div>
        <SegmentedTabs
          ariaLabel="Xếp hạng theo"
          value={mode}
          onChange={setMode}
          size="sm"
          items={(["nhom", "phong-ban"] as const).map((m) => ({ key: m, label: RANK_MODE_LABEL[m] }))}
        />
      </div>
      <p className="mb-3 text-xs text-slate-500">
        Chỉ hiện thứ hạng và điểm — không hiện tên người khác, để so sánh công bằng mà không lộ danh tính.
      </p>

      {optionsError && <div className="mb-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{optionsError}</div>}

      {loadingOptions ? (
        <div className="py-4 text-center text-sm text-slate-400">Đang tải...</div>
      ) : mode === "nhom" ? (
        groups.length === 0 ? (
          <div className="py-4 text-center text-sm text-slate-400">Chưa có nhóm chuyên môn nào.</div>
        ) : (
          <select
            value={selectedGroupId}
            onChange={(e) => setSelectedGroupId(e.target.value)}
            className="mb-3 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-mod-600 sm:w-72"
          >
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}{myGroupId === g.id ? " (nhóm của bạn)" : ""}
              </option>
            ))}
          </select>
        )
      ) : departments.length === 0 ? (
        <div className="py-4 text-center text-sm text-slate-400">Chưa có phòng ban nào.</div>
      ) : (
        <select
          value={selectedDeptId}
          onChange={(e) => setSelectedDeptId(e.target.value)}
          className="mb-3 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-mod-600 sm:w-72"
        >
          {departments.map((d) => (
            <option key={d.id} value={d.id}>{d.name}</option>
          ))}
        </select>
      )}

      {rankError && <div className="mb-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{rankError}</div>}

      {loadingRanking ? (
        <div className="py-6 text-center text-sm text-slate-400">Đang tải...</div>
      ) : rows.length === 0 ? (
        <div className="py-6 text-center text-sm text-slate-400">Chưa có điểm nào được tính cho lựa chọn này trong tháng đã chọn.</div>
      ) : (
        <ResponsiveTableWrapper>
          <table className="enterprise-table dense min-w-[420px]">
            <thead>
              <tr>
                <th>Hạng</th>
                <th>Nhân sự</th>
                <th className="text-right">Điểm</th>
                <th className="text-right" title="Ngày chuyên cần — dùng xếp hạng khi bằng điểm">Ngày chuyên cần</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.rank}-${i}`} className={r.is_me ? "bg-mod-50" : undefined}>
                  <td className="font-extrabold tabular-nums text-slate-700">#{r.rank}</td>
                  <td className={r.is_me ? "font-extrabold text-mod-800" : "text-slate-400"}>{r.is_me ? "Bạn" : "(ẩn danh)"}</td>
                  <td className="text-right"><ScoreChip value={r.diem_tong} /></td>
                  <td className="text-right tabular-nums">{r.ngay_chuyen_can ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ResponsiveTableWrapper>
      )}
    </div>
  )
}
