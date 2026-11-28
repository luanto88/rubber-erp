"use client"

// C8 B2 — "Thao tác": dồn việc cuối tháng, nhập trễ theo từng người (admin | attendance.audit). CHỈ CẢNH BÁO.
// Nguồn: RPC attendance_activity_analysis (migration 20261227). Rule 31 mục C8.

import { useCallback, useEffect, useMemo, useState } from "react"
import dynamic from "next/dynamic"
import { Activity, CalendarClock, ChevronLeft, ChevronRight, Hourglass, Users } from "lucide-react"
import { supabase } from "@/lib/supabase"
import { getErrorMessage } from "@/lib/error-message"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { matchesSearchQuery } from "@/lib/text-normalize"
import { ACTIVITY_LABEL, monthDays, monthRange, shiftMonth } from "@/lib/attendance/calendar"
import {
  LAST_DAYS_WARN_PCT,
  LAST_DAYS_WINDOW,
  LATE3_WARN_PCT,
  fmtDays,
  fmtPct,
  isMonthOver,
  summarizeActivity,
  type ActivityAggRow,
  type PersonActivity,
} from "@/lib/attendance/activity-analysis"
import { FilterBar } from "../../_components/filter-bar"
import { ResponsiveTableWrapper } from "../../_components/responsive-table-wrapper"
import { StatCard, StatGrid } from "../../_components/doc-ui/stat-card"
import { ListState } from "../../_components/doc-ui/list-state"
import { StatusBadge } from "../../_components/doc-ui/status-badge"
import { ExpandableRow, ExpandAllToggle, ExpandHeaderCell } from "../../_components/doc-ui/expandable-row"

const ActivityDayChart = dynamic(() => import("./activity-day-chart"), {
  ssr: false,
  loading: () => <div className="h-48 animate-pulse rounded-xl bg-slate-100" />,
})

const MIGRATION_HINT = "Chưa có phân tích thao tác — chạy migration 20261227_c8_device_activity_difficulty.sql."
const fieldCls = "h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-mod-600"
const COLS = 10

type Dept = { id: string; name: string }
type WarnFilter = "" | "cuoi" | "tre"

export function ActivityOpsView({ factoryId }: { factoryId: string }) {
  const today = getFactoryTodayISO()
  const [month, setMonth] = useState(shiftMonth(today.slice(0, 7), -1))
  const [rows, setRows] = useState<ActivityAggRow[]>([])
  const [depts, setDepts] = useState<Dept[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [deptFilter, setDeptFilter] = useState("")
  const [loaiFilter, setLoaiFilter] = useState("nhan_vien")
  const [search, setSearch] = useState("")
  const [warnFilter, setWarnFilter] = useState<WarnFilter>("")
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const { from, to } = monthRange(month)
      const [res, dRes] = await Promise.all([
        supabase.rpc("attendance_activity_analysis", { p_factory_id: factoryId, p_from: from, p_to: to }),
        supabase.from("departments").select("id, name").eq("is_active", true).order("sort_order"),
      ])
      if (res.error) throw res.error
      setRows((res.data ?? []) as ActivityAggRow[])
      setDepts((dRes.data ?? []) as Dept[])
    } catch (err) {
      const msg = getErrorMessage(err, "Không tải được phân tích thao tác.")
      setError(/attendance_activity_analysis/.test(msg) ? MIGRATION_HINT : msg)
      setRows([])
    } finally {
      setLoading(false)
    }
  }, [factoryId, month])

  useEffect(() => {
    void load()
  }, [load])

  const deptName = useMemo(() => new Map(depts.map((d) => [d.id, d.name])), [depts])
  const people = useMemo(() => summarizeActivity(rows, month, today), [rows, month, today])
  const base = useMemo(
    () =>
      people.filter(
        (p) =>
          (!deptFilter || p.departmentId === deptFilter) &&
          (!loaiFilter || p.loai === loaiFilter) &&
          (!search || matchesSearchQuery(search, [p.hoTen, p.departmentId ? deptName.get(p.departmentId) : null])),
      ),
    [people, deptFilter, loaiFilter, search, deptName],
  )
  const shown = useMemo(
    () => base.filter((p) => (warnFilter === "cuoi" ? p.warnCuoiThang : warnFilter === "tre" ? p.warnTre : true)),
    [base, warnFilter],
  )
  const totals = useMemo(
    () => ({
      nguoi: base.length,
      thaoTac: base.reduce((s, p) => s + p.soThaoTac, 0),
      cuoi: base.filter((p) => p.warnCuoiThang).length,
      tre: base.filter((p) => p.warnTre).length,
    }),
    [base],
  )
  const over = isMonthOver(month, today)
  const days = monthDays(month)
  const lastDays = new Set(days.slice(-LAST_DAYS_WINDOW))
  const activeFilters = (deptFilter ? 1 : 0) + (loaiFilter !== "nhan_vien" ? 1 : 0) + (search ? 1 : 0)

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const detail = (p: PersonActivity) => (
    <div className="space-y-3 p-2">
      <div>
        <p className="mb-1 text-xs font-bold text-slate-600">
          Thao tác theo ngày <span className="font-normal text-slate-500">(cột cam = {LAST_DAYS_WINDOW} ngày cuối tháng)</span>
        </p>
        <ActivityDayChart
          data={days.map((d) => ({ ngay: d, label: d.slice(8, 10), n: p.byDay.get(d) ?? 0, cuoi: lastDays.has(d) }))}
        />
      </div>
      <div className="overflow-x-auto">
        <table className="enterprise-table dense min-w-[560px]">
          <thead>
            <tr>
              <th>Nguồn</th>
              <th className="text-right">Thao tác</th>
              <th className="text-right">Có ngày chứng từ</th>
              <th className="text-right">Trễ ≥ 1 ngày</th>
              <th className="text-right">Trễ ≥ 3 ngày</th>
              <th className="text-right">Trễ TB (ngày)</th>
            </tr>
          </thead>
          <tbody>
            {p.bySource.map((s) => (
              <tr key={s.nguon}>
                <td>{ACTIVITY_LABEL[s.nguon] || s.nguon}</td>
                <td className="text-right">{s.soThaoTac}</td>
                <td className="text-right">{s.coNgayNv || "—"}</td>
                <td className="text-right">{s.coNgayNv ? s.tre1 : "—"}</td>
                <td className={`text-right ${s.tre3 ? "font-bold text-amber-700" : ""}`}>{s.coNgayNv ? s.tre3 : "—"}</td>
                <td className="text-right">{s.coNgayNv ? fmtDays(s.tongTre / s.coNgayNv) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )

  return (
    <div className="space-y-4">
      <FilterBar layout="grid" activeCount={activeFilters}>
        <div className="col-span-full grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[1.4fr_1.2fr_1fr_1.4fr]">
          <div>
            <span className="mb-1 block text-xs font-bold text-slate-600">Tháng</span>
            <div className="flex h-10 items-center gap-1">
              <button type="button" onClick={() => setMonth((m) => shiftMonth(m, -1))} className="h-10 rounded-xl border border-slate-300 px-2 text-slate-600 hover:bg-slate-50" aria-label="Tháng trước">
                <ChevronLeft size={16} />
              </button>
              <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className={fieldCls} />
              <button type="button" onClick={() => setMonth((m) => shiftMonth(m, 1))} className="h-10 rounded-xl border border-slate-300 px-2 text-slate-600 hover:bg-slate-50" aria-label="Tháng sau">
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Phòng ban</span>
            <select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} className={fieldCls}>
              <option value="">Tất cả</option>
              {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Loại</span>
            <select value={loaiFilter} onChange={(e) => setLoaiFilter(e.target.value)} className={fieldCls}>
              <option value="">Tất cả</option>
              <option value="nhan_vien">Nhân viên</option>
              <option value="cong_nhan">Công nhân</option>
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Tìm</span>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tên, phòng ban…" className={fieldCls} />
          </label>
        </div>
      </FilterBar>

      <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
        Chỉ là <b>cảnh báo</b>, không trừ điểm. Tô vàng khi ≥ {LAST_DAYS_WARN_PCT}% thao tác rơi vào {LAST_DAYS_WINDOW} ngày cuối tháng
        (chỉ khi tháng đã hết) hoặc ≥ {LATE3_WARN_PCT}% chứng từ nhập trễ ≥ 3 ngày so với ngày ghi trên chứng từ. Nguồn không có ngày
        chứng từ (ký số, ghi chú, KPI, duyệt…) chỉ đếm số thao tác.
      </p>

      <StatGrid cols={4}>
        <StatCard icon={Users} label="Người có thao tác" value={totals.nguoi} loading={loading} onClick={() => setWarnFilter("")} active={warnFilter === ""} hint="Bấm để xem tất cả" />
        <StatCard icon={Activity} label="Tổng thao tác" value={totals.thaoTac} loading={loading} />
        <StatCard icon={CalendarClock} label="Dồn cuối tháng" value={over ? totals.cuoi : "—"} loading={loading} valueTone={totals.cuoi ? "warn" : "default"} onClick={() => setWarnFilter((w) => (w === "cuoi" ? "" : "cuoi"))} active={warnFilter === "cuoi"} hint={over ? `≥ ${LAST_DAYS_WARN_PCT}% thao tác trong ${LAST_DAYS_WINDOW} ngày cuối tháng` : "Tháng chưa hết — chưa xét"} />
        <StatCard icon={Hourglass} label="Nhập trễ" value={totals.tre} loading={loading} valueTone={totals.tre ? "warn" : "default"} onClick={() => setWarnFilter((w) => (w === "tre" ? "" : "tre"))} active={warnFilter === "tre"} hint={`≥ ${LATE3_WARN_PCT}% chứng từ trễ ≥ 3 ngày`} />
      </StatGrid>

      {loading ? (
        <ListState kind="loading" />
      ) : error ? (
        <ListState kind="error" message={error} onRetry={() => void load()} />
      ) : (
        <>
          <div className="flex justify-end">
            <ExpandAllToggle
              allExpanded={shown.length > 0 && shown.every((p) => expanded.has(p.profileId))}
              onExpandAll={() => setExpanded(new Set(shown.map((p) => p.profileId)))}
              onCollapseAll={() => setExpanded(new Set())}
              disabled={!shown.length}
            />
          </div>
          <ResponsiveTableWrapper>
            <table className="enterprise-table dense min-w-[980px]">
              <thead>
                <tr>
                  <th>Họ tên</th>
                  <th>Phòng ban</th>
                  <th className="text-right">Thao tác</th>
                  <th className="text-right">Ngày có thao tác</th>
                  <th className="text-right">{LAST_DAYS_WINDOW} ngày cuối</th>
                  <th className="text-right">Trễ ≥ 1</th>
                  <th className="text-right">Trễ ≥ 3</th>
                  <th className="text-right">Trễ TB (ngày)</th>
                  <th>Nguồn chính</th>
                  <ExpandHeaderCell />
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 ? (
                  <ListState kind="empty" message="Không có thao tác nào khớp bộ lọc." asRow colSpan={COLS} />
                ) : (
                  shown.map((p) => (
                    <ExpandableRow key={p.profileId} colSpan={COLS} expanded={expanded.has(p.profileId)} onToggle={() => toggle(p.profileId)} detail={detail(p)}>
                      <td className="font-semibold">
                        {p.hoTen}
                        {(p.warnCuoiThang || p.warnTre) && (
                          <span className="ml-2 inline-flex gap-1 align-middle">
                            {p.warnCuoiThang && <StatusBadge tone="warn" label="Dồn cuối tháng" />}
                            {p.warnTre && <StatusBadge tone="warn" label="Nhập trễ" />}
                          </span>
                        )}
                      </td>
                      <td>{p.departmentId ? deptName.get(p.departmentId) ?? "—" : "—"}</td>
                      <td className="text-right">{p.soThaoTac}</td>
                      <td className="text-right">{p.soNgay}</td>
                      <td className={`text-right ${p.warnCuoiThang ? "font-bold text-amber-700" : ""}`}>
                        {over ? `${p.cuoiThang} · ${fmtPct(p.pctCuoiThang)}` : p.cuoiThang}
                      </td>
                      <td className="text-right">{p.coNgayNv ? p.tre1 : "—"}</td>
                      <td className={`text-right ${p.warnTre ? "font-bold text-amber-700" : ""}`}>
                        {p.coNgayNv ? `${p.tre3} · ${fmtPct(p.pctTre3)}` : "—"}
                      </td>
                      <td className="text-right">{fmtDays(p.treTb)}</td>
                      <td>{p.nguonChinh ? ACTIVITY_LABEL[p.nguonChinh] || p.nguonChinh : "—"}</td>
                    </ExpandableRow>
                  ))
                )}
              </tbody>
            </table>
          </ResponsiveTableWrapper>
        </>
      )}
    </div>
  )
}
