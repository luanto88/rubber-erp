"use client"

// C6 Bảng công tháng (2026-11-28): tổng hợp ngày công theo người, chốt / khoá cả nhà máy (attendance.close_month),
// admin mở lại có lý do, xuất Excel 3 sheet. Khoá thật ở DB (migration 20261226). Rule 31 mục C6.

import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { ChevronLeft, ChevronRight, CircleAlert, FileSpreadsheet, History, Lock, LockOpen, TriangleAlert, Users } from "lucide-react"
import { supabase } from "@/lib/supabase"
import { hasPermission, type SessionUser } from "@/lib/auth"
import { attendanceScopeDepartment } from "@/lib/attendance/scope"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { getErrorMessage } from "@/lib/error-message"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { matchesSearchQuery } from "@/lib/text-normalize"
import {
  buildTuaMap,
  classifyActivityDay,
  isPartialMonth,
  monthDays,
  monthRange,
  shiftMonth,
  standardDaysFor,
  type TuaMap,
  summarizeStaffMonth,
  worksInMonth,
  type AttendanceRecord,
} from "@/lib/attendance/calendar"
import {
  MONTH_CLOSE_MIGRATION_HINT,
  friendlyLockError,
  isMonthFinished,
  monthCloseMissing,
  monthLabel,
  summarizeJobsMonth,
  timesheetSymbol,
  type MonthClose,
  type MonthCloseLog,
  type TimesheetLine,
} from "@/lib/attendance/timesheet"
import { FilterBar } from "../../_components/filter-bar"
import { ResponsiveTableWrapper } from "../../_components/responsive-table-wrapper"
import { ReasonConfirmDialog } from "../../_components/reason-confirm-dialog"
import { ModalShell } from "../../_components/modal-shell"
import { StatCard, StatGrid } from "../../_components/doc-ui/stat-card"
import { ListState } from "../../_components/doc-ui/list-state"
import { StatusBadge } from "../../_components/doc-ui/status-badge"
import { ExpandableRow, ExpandAllToggle, ExpandHeaderCell } from "../../_components/doc-ui/expandable-row"

type StaffRow = {
  id: string
  ten: string
  profile_id: string | null
  loai_nhan_su: string | null
  ma_nhan_su: string | null
  ca_mac_dinh: string | null
  department_id: string | null
  phong_ban: string | null
  active: boolean
  ngay_vao_lam: string | null
  ngay_nghi_viec: string | null
}
type Dept = { id: string; name: string }
type Named = { id: string; ten: string }
type PendingSection = { sectionId: string; sheetId: string; maPhieu: string; ngay: string; unit: string; trangThai: string }

const fieldCls = "h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-mod-600"
const SECTION_STATUS: Record<string, string> = { dang_lam: "Đang lập", da_gui: "Đã gửi", tra_ve: "Bị trả về", da_duyet: "Đã duyệt" }

function fmtDay(iso: string) {
  const [y, m, d] = iso.split("-")
  return `${d}/${m}/${y}`
}
function fmtDateTime(ts: string | null) {
  if (!ts) return ""
  try {
    return new Intl.DateTimeFormat("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
    }).format(new Date(ts))
  } catch {
    return ts
  }
}
function chunk<T>(arr: T[], n = 200): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n))
  return out
}

export function MonthlyTimesheet({ factoryId, user }: { factoryId: string; user: SessionUser | null }) {
  const today = getFactoryTodayISO()
  const [month, setMonth] = useState(shiftMonth(today.slice(0, 7), -1))
  const [deptFilter, setDeptFilter] = useState("")
  const [loaiFilter, setLoaiFilter] = useState("")
  const [caFilter, setCaFilter] = useState("")
  const [search, setSearch] = useState("")

  const [staff, setStaff] = useState<StaffRow[]>([])
  const [depts, setDepts] = useState<Dept[]>([])
  const [units, setUnits] = useState<Map<string, string>>(new Map())
  const [jobs, setJobs] = useState<Map<string, string>>(new Map())
  const [vehicles, setVehicles] = useState<Map<string, string>>(new Map())
  const [records, setRecords] = useState<AttendanceRecord[]>([])
  const [primarySources, setPrimarySources] = useState<Map<string, string[]>>(new Map())
  /** GĐ7: nhóm chính + tua chuẩn tháng (RPC attendance_tua_for_month) ⇒ Công chuẩn khớp KPI. */
  const [primaryGroup, setPrimaryGroup] = useState<Map<string, string>>(new Map())
  const [tuaMap, setTuaMap] = useState<TuaMap>(new Map())
  const [approvedLines, setApprovedLines] = useState<TimesheetLine[]>([])
  const [pending, setPending] = useState<PendingSection[]>([])
  const [close, setClose] = useState<MonthClose | null>(null)
  const [logs, setLogs] = useState<MonthCloseLog[]>([])
  const [closeReady, setCloseReady] = useState(true)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [confirmClose, setConfirmClose] = useState(false)
  const [reopenOpen, setReopenOpen] = useState(false)
  const [logsOpen, setLogsOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)

  const isAdmin = user?.role === "admin"
  const canClose = isAdmin || hasPermission(user, "attendance.close_month")

  useEffect(() => {
    let alive = true
    const run = async () => {
      setLoading(true)
      setError(null)
      try {
        const { from, to } = monthRange(month)
        const [staffRes, deptRes, unitRes, jobRes, vehRes] = await Promise.all([
          supabase.from("maintenance_staff").select("*").eq("factory_id", factoryId).order("ten"),
          supabase.from("departments").select("id, name").eq("is_active", true).order("sort_order"),
          supabase.from("attendance_units").select("code, ten").eq("factory_id", factoryId),
          supabase.from("attendance_job_types").select("id, ten").eq("factory_id", factoryId),
          supabase.from("dispatch_vehicles").select("id, code").eq("factory_id", factoryId),
        ])
        if (staffRes.error) throw staffRes.error

        // Trạng thái chốt (bảng chưa có ⇒ chỉ cảnh báo, vẫn xem / xuất Excel được).
        let closeRow: MonthClose | null = null
        let logRows: MonthCloseLog[] = []
        let ready = true
        const [y, m] = month.split("-").map(Number)
        const cRes = await supabase
          .from("attendance_month_closes")
          .select("*")
          .eq("factory_id", factoryId)
          .eq("nam", y)
          .eq("thang", m)
          .order("chot_luc", { ascending: false })
          .limit(1)
        if (cRes.error) {
          if (monthCloseMissing(cRes.error.message)) ready = false
          else throw cRes.error
        } else {
          closeRow = ((cRes.data || [])[0] as MonthClose | undefined) ?? null
          const lRes = await supabase
            .from("attendance_month_close_logs")
            .select("id, nam, thang, hanh_dong, ly_do, nguoi_thuc_hien, created_at")
            .eq("factory_id", factoryId)
            .eq("nam", y)
            .eq("thang", m)
            .order("created_at", { ascending: false })
          if (!lRes.error) logRows = (lRes.data || []) as MonthCloseLog[]
        }
        const locked = closeRow?.trang_thai === "da_chot"

        // Đồng bộ có mặt tự động trước khi đọc (tháng chưa chốt, đã bắt đầu). Lỗi không chặn bảng.
        if (!locked && from <= today) {
          await supabase.rpc("attendance_sync_auto", { p_factory_id: factoryId, p_from: from, p_to: to < today ? to : today })
        }

        const recs = await fetchAllPaginated<AttendanceRecord>((a, b) =>
          supabase.from("attendance_records").select("*").eq("factory_id", factoryId)
            .gte("ngay", from).lte("ngay", to).order("ngay").order("id").range(a, b),
        )

        // Phiếu điểm danh trong tháng: chưa duyệt (chặn chốt) + dòng đã duyệt (số ngày theo việc).
        const sheets = await fetchAllPaginated<{ id: string; ma_phieu: string; ngay: string }>((a, b) =>
          supabase.from("attendance_daily_sheets").select("id, ma_phieu, ngay").eq("factory_id", factoryId)
            .gte("ngay", from).lte("ngay", to).order("ngay").order("id").range(a, b),
        )
        const sheetById = new Map(sheets.map((s) => [s.id, s]))
        const sections: Array<{ id: string; sheet_id: string; ca: string | null; loai: string; trang_thai: string }> = []
        for (const ids of chunk(sheets.map((s) => s.id))) {
          const { data, error: sErr } = await supabase
            .from("attendance_sheet_sections").select("id, sheet_id, ca, loai, trang_thai").in("sheet_id", ids)
          if (sErr) throw sErr
          sections.push(...((data || []) as typeof sections))
        }
        const lineRows: Array<TimesheetLine & { section_id: string }> = []
        for (const ids of chunk(sections.map((s) => s.id))) {
          const rows = await fetchAllPaginated<Omit<TimesheetLine, "ngay"> & { section_id: string; sheet_id: string }>((a, b) =>
            supabase.from("attendance_sheet_lines")
              .select("id, section_id, sheet_id, staff_id, cong_viec_id, cong_viec_ids, xep_loai, diem_danh, thay_the_staff_id, thay_the_ten, vehicle_id")
              .in("section_id", ids).order("id").range(a, b),
          )
          for (const r of rows) lineRows.push({ ...r, ngay: sheetById.get(r.sheet_id)?.ngay || "" })
        }
        const withLines = new Set(lineRows.map((l) => l.section_id))
        const sectionById = new Map(sections.map((s) => [s.id, s]))
        const unitMap = new Map(((unitRes.data || []) as Array<{ code: string; ten: string }>).map((u) => [u.code, u.ten]))
        const pend: PendingSection[] = sections
          .filter((s) => s.trang_thai !== "da_duyet" && withLines.has(s.id))
          .map((s) => {
            const sh = sheetById.get(s.sheet_id)
            return {
              sectionId: s.id, sheetId: s.sheet_id, maPhieu: sh?.ma_phieu || "", ngay: sh?.ngay || "",
              unit: (s.ca && (unitMap.get(s.ca) || s.ca)) || s.loai, trangThai: s.trang_thai,
            }
          })
          .sort((a, b) => a.ngay.localeCompare(b.ngay) || a.maPhieu.localeCompare(b.maPhieu))
        const approved = lineRows.filter((l) => sectionById.get(l.section_id)?.trang_thai === "da_duyet")

        // Nhóm chính ⇒ phân loại ô mâu thuẫn (cùng quy tắc Lịch công).
        const srcMap = new Map<string, string[]>()
        const groupMap = new Map<string, string>()
        const [ty, tm] = month.split("-").map(Number)
        const [{ data: pgm }, tuaRes] = await Promise.all([
          supabase
            .from("personnel_group_members").select("staff_id, group_id, personnel_groups(*)").eq("factory_id", factoryId).eq("is_primary", true),
          supabase.rpc("attendance_tua_for_month", { p_factory_id: factoryId, p_nam: ty, p_thang: tm }),
        ])
        // Chưa chạy migration 20261234 / lỗi ⇒ tua 6 như cũ.
        const tua: TuaMap = tuaRes.error ? new Map() : buildTuaMap(tuaRes.data as Array<{ group_id: string | null; tua_chuan: number }>)
        for (const row of (pgm || []) as Array<{ staff_id: string; group_id: string; personnel_groups: unknown }>) {
          if (row.group_id) groupMap.set(row.staff_id, row.group_id)
          const g = (Array.isArray(row.personnel_groups) ? row.personnel_groups[0] : row.personnel_groups) as
            | { nguon_hoat_dong?: string[] | null } | null
          const src = Array.isArray(g?.nguon_hoat_dong) ? g!.nguon_hoat_dong! : []
          if (src.length) srcMap.set(row.staff_id, src)
        }

        if (!alive) return
        setStaff((staffRes.data || []) as StaffRow[])
        setDepts((deptRes.data || []) as Dept[])
        setUnits(unitMap)
        setJobs(new Map(((jobRes.data || []) as Named[]).map((j) => [j.id, j.ten])))
        setVehicles(new Map(((vehRes.data || []) as Array<{ id: string; code: string }>).map((v) => [v.id, v.code])))
        setRecords(recs)
        setApprovedLines(approved)
        setPending(pend)
        setPrimarySources(srcMap)
        setPrimaryGroup(groupMap)
        setTuaMap(tua)
        setClose(closeRow)
        setLogs(logRows)
        setCloseReady(ready)
      } catch (e) {
        if (alive) setError(getErrorMessage(e, "Không tải được bảng công."))
      } finally {
        if (alive) setLoading(false)
      }
    }
    void run()
    return () => {
      alive = false
    }
  }, [factoryId, month, reloadKey, today])

  useEffect(() => setExpanded(new Set()), [month])

  const locked = close?.trang_thai === "da_chot"
  const finished = isMonthFinished(month, today)
  const days = useMemo(() => monthDays(month), [month])
  const deptName = useMemo(() => new Map(depts.map((d) => [d.id, d.name])), [depts])
  const nameByProfile = useMemo(
    () => new Map(staff.filter((s) => s.profile_id).map((s) => [s.profile_id as string, s.ten])),
    [staff],
  )
  const recordsByStaff = useMemo(() => {
    const map = new Map<string, Map<string, AttendanceRecord>>()
    for (const r of records) {
      if (!map.has(r.staff_id)) map.set(r.staff_id, new Map())
      map.get(r.staff_id)!.set(r.ngay, r)
    }
    return map
  }, [records])
  const jobsByStaff = useMemo(() => summarizeJobsMonth(approvedLines), [approvedLines])
  const conflictCount = useMemo(
    () => records.filter((r) => classifyActivityDay(r, primarySources.get(r.staff_id) || []) === "mau_thuan").length,
    [records, primarySources],
  )

  const caOptions = useMemo(() => {
    const set = new Set(staff.map((s) => s.ca_mac_dinh || "").filter(Boolean))
    return [...set].sort()
  }, [staff])
  const unitLabel = useCallback((code: string | null) => (code ? units.get(code) || code : ""), [units])

  // GĐ2 (2026-11-30): người chấm công cả đơn vị (mark_all, không duyệt / chốt) chỉ thấy phòng ban của mình.
  const scopeDept = useMemo(() => attendanceScopeDepartment(user, staff), [user, staff])
  const rows = useMemo(() => {
    return staff
      .filter((s) => {
        if (scopeDept !== undefined && (!scopeDept || s.department_id !== scopeDept)) return false
        if (!worksInMonth(s, month)) return false
        if (!s.active && !recordsByStaff.has(s.id)) return false
        if (deptFilter && s.department_id !== deptFilter) return false
        if (loaiFilter && (s.loai_nhan_su || "nhan_vien") !== loaiFilter) return false
        if (caFilter && s.ca_mac_dinh !== caFilter) return false
        if (search.trim() && !matchesSearchQuery(search, [s.ten, s.ma_nhan_su, s.phong_ban])) return false
        return true
      })
      .map((s) => {
        const byDay = recordsByStaff.get(s.id) || new Map<string, AttendanceRecord>()
        const sum = summarizeStaffMonth(s, month, byDay, today)
        let phepThuong = 0
        for (const r of byDay.values()) if (r.trang_thai === "nghi_co_phep" && r.dung_phep_thuong) phepThuong++
        const isWorker = s.loai_nhan_su === "cong_nhan"
        const notes: string[] = []
        if (isPartialMonth(s, month)) {
          if (s.ngay_vao_lam && s.ngay_vao_lam > days[0]) notes.push(`Vào làm ${fmtDay(s.ngay_vao_lam)}`)
          if (s.ngay_nghi_viec && s.ngay_nghi_viec < days[days.length - 1]) notes.push(`Nghỉ việc ${fmtDay(s.ngay_nghi_viec)}`)
        }
        const jobMap = jobsByStaff.get(s.id)
        const jobList = jobMap
          ? [...jobMap.entries()]
              .map(([jid, v]) => ({
                ten: jobs.get(jid) || "(việc đã xoá)",
                soNgay: v.days.size,
                xe: [...v.vehicles].map((vid) => vehicles.get(vid) || "").filter(Boolean).join(", "),
              }))
              .sort((a, b) => b.soNgay - a.soNgay || a.ten.localeCompare(b.ten, "vi"))
          : []
        return {
          s,
          dept: (s.department_id && deptName.get(s.department_id)) || s.phong_ban || "",
          caTo: unitLabel(s.ca_mac_dinh),
          isWorker,
          sum,
          xepA: sum.coMat - sum.xepB,
          phepThuong,
          congChuan: isWorker ? null : standardDaysFor(month, primaryGroup.get(s.id), tuaMap),
          note: notes.join(" · "),
          grid: days.map((d) => timesheetSymbol(byDay.get(d))),
          jobList,
        }
      })
      .sort((a, b) => a.dept.localeCompare(b.dept, "vi") || Number(a.isWorker) - Number(b.isWorker) ||
        a.caTo.localeCompare(b.caTo) || a.s.ten.localeCompare(b.s.ten, "vi"))
  }, [staff, month, recordsByStaff, deptFilter, loaiFilter, caFilter, search, today, jobsByStaff, jobs, vehicles, deptName,
    unitLabel, primaryGroup, tuaMap, days, scopeDept])

  const totals = useMemo(() => {
    const t = { nguoi: rows.length, coMat: 0, khongPhep: 0, chua: 0 }
    for (const r of rows) {
      t.coMat += r.sum.coMat
      t.khongPhep += r.sum.khongPhep
      t.chua += r.sum.chuaGhiNhan
    }
    return t
  }, [rows])

  const activeFilters = [deptFilter, loaiFilter, caFilter, search.trim()].filter(Boolean).length

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 4000)
  }

  const doClose = async () => {
    setBusy(true)
    setActionError(null)
    try {
      const [y, m] = month.split("-").map(Number)
      const { error: rErr } = await supabase.rpc("attendance_month_close", { p_factory_id: factoryId, p_nam: y, p_thang: m })
      if (rErr) throw rErr
      setConfirmClose(false)
      showToast(`Đã chốt công tháng ${monthLabel(month)}.`)
      setReloadKey((k) => k + 1)
    } catch (e) {
      const msg = getErrorMessage(e, "Không chốt được công tháng.")
      setActionError(monthCloseMissing(msg) ? MONTH_CLOSE_MIGRATION_HINT : friendlyLockError(msg))
      setConfirmClose(false)
    } finally {
      setBusy(false)
    }
  }

  const doReopen = async (reason: string) => {
    setBusy(true)
    setActionError(null)
    try {
      const [y, m] = month.split("-").map(Number)
      const { error: rErr } = await supabase.rpc("attendance_month_reopen", {
        p_factory_id: factoryId, p_nam: y, p_thang: m, p_ly_do: reason,
      })
      if (rErr) throw rErr
      setReopenOpen(false)
      showToast(`Đã mở lại bảng công tháng ${monthLabel(month)}.`)
      setReloadKey((k) => k + 1)
    } catch (e) {
      setActionError(getErrorMessage(e, "Không mở lại được bảng công."))
      setReopenOpen(false)
    } finally {
      setBusy(false)
    }
  }

  const doExport = async () => {
    setExporting(true)
    setActionError(null)
    try {
      const { downloadTimesheetXlsx } = await import("@/lib/attendance/timesheet-excel")
      const statusText = locked
        ? `Đã chốt bởi ${nameByProfile.get(close?.chot_boi || "") || "—"} lúc ${fmtDateTime(close?.chot_luc || null)}`
        : "Chưa chốt (số liệu tạm)"
      await downloadTimesheetXlsx({
        monthLabel: monthLabel(month),
        statusText,
        days,
        rows: rows.map((r) => ({
          ma: r.s.ma_nhan_su || "",
          ten: r.s.ten,
          loai: r.isWorker ? "Công nhân" : "Nhân viên",
          phongBan: r.dept,
          caTo: r.caTo,
          congChuan: r.congChuan,
          coMat: r.sum.coMat,
          xepA: r.xepA,
          xepB: r.sum.xepB,
          tua: r.sum.tua,
          coPhep: r.sum.coPhep,
          phepThuong: r.phepThuong,
          khongPhep: r.sum.khongPhep,
          chuaGhiNhan: r.sum.chuaGhiNhan,
          ghiChu: r.note,
          grid: r.grid,
          jobs: r.jobList.map((j) => [j.ten, j.soNgay, j.xe] as [string, number, string]),
        })),
        fileName: `Bảng công ${month.slice(5, 7)}-${month.slice(0, 4)} (${locked ? "đã chốt" : "tạm"}).xlsx`,
      })
    } catch (e) {
      setActionError(getErrorMessage(e, "Không xuất được Excel."))
    } finally {
      setExporting(false)
    }
  }

  const allExpanded = rows.length > 0 && rows.every((r) => expanded.has(r.s.id))
  const COLS = 12

  return (
    <div className="space-y-4">
      {toast && (
        <div className="fixed left-1/2 top-4 z-[70] -translate-x-1/2 rounded-2xl bg-emerald-600 px-5 py-3 text-sm font-bold text-white shadow-2xl">
          {toast}
        </div>
      )}

      <FilterBar layout="grid" activeCount={activeFilters}>
        <div className="col-span-full grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[1.4fr_1.2fr_1fr_1fr_1.4fr]">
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
            <select
              value={scopeDept !== undefined ? scopeDept || "" : deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              disabled={scopeDept !== undefined}
              className={fieldCls}
            >
              <option value="">{scopeDept !== undefined ? "Chưa có phòng ban" : "Tất cả"}</option>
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
            <span className="mb-1 block text-xs font-bold text-slate-600">Ca/Tổ</span>
            <select value={caFilter} onChange={(e) => setCaFilter(e.target.value)} className={fieldCls}>
              <option value="">Tất cả</option>
              {caOptions.map((c) => <option key={c} value={c}>{unitLabel(c)}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Tìm</span>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tên, mã nhân sự…" className={fieldCls} />
          </label>
        </div>
      </FilterBar>

      {/* Trạng thái chốt + thao tác */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:flex-row md:items-center md:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-slate-800">Bảng công tháng {monthLabel(month)}</span>
            {locked ? (
              <StatusBadge tone="valid" label="Đã chốt công" />
            ) : close?.trang_thai === "da_mo" ? (
              <StatusBadge tone="returned" label="Đã mở lại — chưa chốt" />
            ) : (
              <StatusBadge tone="draft" label="Chưa chốt" />
            )}
          </div>
          <p className="text-xs text-slate-500">
            {locked
              ? `Chốt bởi ${nameByProfile.get(close?.chot_boi || "") || "—"} lúc ${fmtDateTime(close?.chot_luc || null)}. Ngày công, phiếu điểm danh của tháng không sửa được nữa.`
              : close?.trang_thai === "da_mo"
                ? `Mở lại bởi ${nameByProfile.get(close.mo_boi || "") || "quản trị viên"} lúc ${fmtDateTime(close.mo_luc)} — lý do: ${close.ly_do_mo || "—"}.`
                : !finished
                  ? "Tháng chưa kết thúc — chỉ chốt được sau ngày cuối tháng. Số liệu đang là tạm tính."
                  : "Kiểm tra số liệu rồi bấm Chốt công tháng để khoá ngày công cả nhà máy."}
          </p>
          {!closeReady && <p className="text-xs font-semibold text-amber-700">{MONTH_CLOSE_MIGRATION_HINT}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2 md:justify-end">
          {logs.length > 0 && (
            <button type="button" onClick={() => setLogsOpen(true)} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">
              <History size={15} /> Nhật ký ({logs.length})
            </button>
          )}
          <button type="button" onClick={() => void doExport()} disabled={exporting || loading || rows.length === 0} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            <FileSpreadsheet size={15} /> {exporting ? "Đang xuất…" : "Xuất Excel"}
          </button>
          {locked && isAdmin && (
            <button type="button" onClick={() => setReopenOpen(true)} disabled={busy} className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 py-2 text-sm font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50">
              <LockOpen size={15} /> Mở lại
            </button>
          )}
          {!locked && canClose && closeReady && (
            <button
              type="button"
              onClick={() => setConfirmClose(true)}
              disabled={busy || loading || !finished || pending.length > 0}
              title={!finished ? "Tháng chưa kết thúc" : pending.length ? "Còn phiếu điểm danh chưa duyệt" : undefined}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-brand-700 disabled:opacity-50"
            >
              <Lock size={15} /> Chốt công tháng
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <CircleAlert size={16} className="mt-0.5 shrink-0" /> <span className="whitespace-pre-line">{actionError}</span>
        </div>
      )}

      {/* Kiểm tra trước khi chốt */}
      {!locked && !loading && !error && (pending.length > 0 || totals.chua > 0 || conflictCount > 0) && (
        <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm">
          <p className="flex items-center gap-1.5 font-bold text-amber-800"><TriangleAlert size={16} /> Kiểm tra trước khi chốt</p>
          {pending.length > 0 && (
            <div>
              <p className="font-semibold text-rose-700">
                {pending.length} phiếu ca chưa duyệt — phải duyệt (hoặc bỏ phiếu ca) trước khi chốt:
              </p>
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {pending.slice(0, 30).map((p) => (
                  <li key={p.sectionId}>
                    <Link href={`/dashboard/attendance/sheet/${p.sheetId}`} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50">
                      {p.maPhieu} · {p.unit} · {SECTION_STATUS[p.trangThai] || p.trangThai}
                    </Link>
                  </li>
                ))}
                {pending.length > 30 && <li className="text-xs text-rose-700">… và {pending.length - 30} phiếu khác</li>}
              </ul>
            </div>
          )}
          {totals.chua > 0 && (
            <p className="text-amber-800">{totals.chua} ô &quot;Chưa ghi nhận&quot; (ngày đã qua chưa có chấm công) — chỉ cảnh báo, vẫn chốt được.</p>
          )}
          {conflictCount > 0 && (
            <p className="text-amber-800">{conflictCount} ô Mâu thuẫn (chấm Nghỉ nhưng có thao tác app) — kiểm tra ở Lịch công tháng.</p>
          )}
        </div>
      )}

      <StatGrid cols={4}>
        <StatCard icon={Users} label="Nhân sự" value={totals.nguoi} loading={loading} />
        <StatCard label="Ngày có mặt" value={totals.coMat} loading={loading} valueTone="good" />
        <StatCard label="Ngày không phép" value={totals.khongPhep} loading={loading} valueTone={totals.khongPhep ? "danger" : "default"} />
        <StatCard label="Chưa ghi nhận" value={totals.chua} loading={loading} valueTone={totals.chua ? "warn" : "default"} />
      </StatGrid>

      {loading ? (
        <ListState kind="loading" />
      ) : error ? (
        <ListState kind="error" message={error} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : rows.length === 0 ? (
        <ListState kind="empty" message="Không có nhân sự khớp bộ lọc trong tháng này." />
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between gap-2 px-4 py-3">
            <span className="text-xs text-slate-500">Bấm 1 dòng để xem số ngày theo công việc (phiếu điểm danh đã duyệt).</span>
            <ExpandAllToggle
              allExpanded={allExpanded}
              onExpandAll={() => setExpanded(new Set(rows.map((r) => r.s.id)))}
              onCollapseAll={() => setExpanded(new Set())}
            />
          </div>
          <ResponsiveTableWrapper className="rounded-none border-0 shadow-none">
            <table className="enterprise-table dense min-w-[1100px]">
              <thead>
                <tr>
                  <th>Nhân sự</th>
                  <th>Phòng ban</th>
                  <th>Ca/Tổ</th>
                  <th className="text-right">Công chuẩn</th>
                  <th className="text-right">Có mặt (A / B)</th>
                  <th className="text-right">Nghỉ tua</th>
                  <th className="text-right">Có phép</th>
                  <th className="text-right">Không phép</th>
                  <th className="text-right">Chưa ghi nhận</th>
                  <th>Ghi chú</th>
                  <th className="text-right">Số việc</th>
                  <ExpandHeaderCell />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <ExpandableRow
                    key={r.s.id}
                    colSpan={COLS}
                    expanded={expanded.has(r.s.id)}
                    onToggle={() =>
                      setExpanded((prev) => {
                        const next = new Set(prev)
                        if (next.has(r.s.id)) next.delete(r.s.id)
                        else next.add(r.s.id)
                        return next
                      })
                    }
                    detail={
                      <div className="space-y-3 p-3">
                        {r.jobList.length > 0 ? (
                          <table className="enterprise-table dense min-w-[420px]">
                            <thead>
                              <tr><th>Công việc</th><th className="text-right">Số ngày</th><th>Xe</th></tr>
                            </thead>
                            <tbody>
                              {r.jobList.map((j) => (
                                <tr key={j.ten}><td>{j.ten}</td><td className="text-right">{j.soNgay}</td><td>{j.xe || "—"}</td></tr>
                              ))}
                            </tbody>
                          </table>
                        ) : (
                          <p className="text-xs text-slate-500">Không có công việc trên phiếu điểm danh đã duyệt trong tháng.</p>
                        )}
                        <div className="flex flex-wrap gap-0.5 font-mono text-[11px]">
                          {days.map((d, i) => (
                            <span
                              key={d}
                              title={fmtDay(d)}
                              className={`flex h-6 w-6 items-center justify-center rounded ${
                                r.grid[i] === "K" ? "bg-rose-100 font-bold text-rose-700"
                                  : r.grid[i].startsWith("P") ? "bg-amber-100 text-amber-800"
                                    : r.grid[i] === "T" ? "bg-sky-100 text-sky-800"
                                      : r.grid[i] ? "bg-emerald-100 text-emerald-800" : "bg-slate-50 text-slate-300"
                              }`}
                            >
                              {r.grid[i] || "·"}
                            </span>
                          ))}
                        </div>
                      </div>
                    }
                  >
                    <td>
                      <div className="font-semibold text-slate-800">{r.s.ten}</div>
                      <div className="text-xs text-slate-500">
                        {r.s.ma_nhan_su ? `${r.s.ma_nhan_su} · ` : ""}{r.isWorker ? "Công nhân" : "Nhân viên"}
                      </div>
                    </td>
                    <td>{r.dept || "—"}</td>
                    <td>{r.caTo || "—"}</td>
                    <td className="text-right">{r.congChuan ?? "—"}</td>
                    <td className="text-right">
                      <span className="font-bold text-emerald-700">{r.sum.coMat}</span>
                      <span className="text-xs text-slate-500"> ({r.xepA} / {r.sum.xepB})</span>
                    </td>
                    <td className="text-right">{r.isWorker ? "—" : r.sum.tua}</td>
                    <td className="text-right">
                      {r.sum.coPhep}
                      {r.phepThuong > 0 && <span className="text-xs text-amber-700"> ({r.phepThuong} thưởng)</span>}
                    </td>
                    <td className={`text-right ${r.sum.khongPhep ? "font-bold text-rose-700" : ""}`}>{r.sum.khongPhep}</td>
                    <td className={`text-right ${r.sum.chuaGhiNhan ? "text-amber-700" : ""}`}>{r.sum.chuaGhiNhan}</td>
                    <td className="text-xs text-slate-600">{r.note || ""}</td>
                    <td className="text-right">{r.jobList.length || "—"}</td>
                  </ExpandableRow>
                ))}
              </tbody>
            </table>
          </ResponsiveTableWrapper>
        </div>
      )}

      {confirmClose && (
        <ReasonConfirmDialog
          title={`Chốt công tháng ${monthLabel(month)}?`}
          subtitle="Chốt cả nhà máy — dùng để tính lương."
          points={[
            "Hệ thống đồng bộ có mặt tự động + xét lại sổ phép lần cuối rồi khoá.",
            "Sau khi chốt: không chấm tay, xoá chấm, duyệt / gửi / sửa / bỏ phiếu điểm danh của tháng này được nữa.",
            "Muốn sửa phải nhờ quản trị viên Mở lại (bắt buộc ghi lý do, có nhật ký).",
            ...(totals.chua > 0 ? [`Còn ${totals.chua} ô "Chưa ghi nhận" — sẽ được giữ nguyên là chưa ghi nhận.`] : []),
          ]}
          showReason={false}
          requireReason={false}
          confirmLabel="Chốt công"
          busyLabel="Đang chốt..."
          busy={busy}
          onConfirm={() => void doClose()}
          onCancel={() => setConfirmClose(false)}
        />
      )}
      {reopenOpen && (
        <ReasonConfirmDialog
          title={`Mở lại bảng công tháng ${monthLabel(month)}?`}
          points={[
            "Ngày công và phiếu điểm danh của tháng sửa được trở lại.",
            "Sửa xong phải Chốt công lại; lý do mở lại được ghi vào nhật ký.",
          ]}
          reasonLabel="Lý do mở lại"
          reasonPlaceholder="Vd: ngày 15/11 chấm nhầm Không phép cho Pheap Phin"
          confirmLabel="Mở lại"
          busyLabel="Đang mở lại..."
          busy={busy}
          onConfirm={(reason) => void doReopen(reason)}
          onCancel={() => setReopenOpen(false)}
        />
      )}
      {logsOpen && (
        <ModalShell title={`Nhật ký chốt công tháng ${monthLabel(month)}`} onClose={() => setLogsOpen(false)} maxWidth="max-w-lg">
          <ul className="divide-y divide-slate-100">
            {logs.map((l) => (
              <li key={l.id} className="py-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className={`font-bold ${l.hanh_dong === "chot" ? "text-emerald-700" : "text-rose-700"}`}>
                    {l.hanh_dong === "chot" ? "Chốt công" : "Mở lại"}
                  </span>
                  <span className="text-xs text-slate-500">{fmtDateTime(l.created_at)}</span>
                </div>
                <div className="text-xs text-slate-600">
                  {nameByProfile.get(l.nguoi_thuc_hien || "") || "—"}
                  {l.ly_do ? <Fragment> · Lý do: {l.ly_do}</Fragment> : null}
                </div>
              </li>
            ))}
          </ul>
        </ModalShell>
      )}
    </div>
  )
}
