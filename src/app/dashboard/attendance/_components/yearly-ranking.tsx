"use client"

// C6 Thi đua năm — CHỈ công nhân (2026-11-28). Sắp: không phép ↑ → có phép ↑ → % ngày A ↓. Văn phòng chốt loại A/B cuối
// năm = ngoài phạm vi. "Tạm tính" khi năm còn tháng chưa chốt công. Rule 31 mục C6.

import { useEffect, useMemo, useState } from "react"
import { ChevronLeft, ChevronRight, FileSpreadsheet, Trophy } from "lucide-react"
import { supabase } from "@/lib/supabase"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { getErrorMessage } from "@/lib/error-message"
import type { SessionUser } from "@/lib/auth"
import { attendanceScopeDepartment } from "@/lib/attendance/scope"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { matchesSearchQuery } from "@/lib/text-normalize"
import { isInWorkRange, type AttendanceRecord } from "@/lib/attendance/calendar"
import { rankYearly, monthCloseMissing, type YearlyRow } from "@/lib/attendance/timesheet"
import { FilterBar } from "../../_components/filter-bar"
import { ResponsiveTableWrapper } from "../../_components/responsive-table-wrapper"
import { ListState } from "../../_components/doc-ui/list-state"
import { StatusBadge } from "../../_components/doc-ui/status-badge"

type StaffRow = {
  id: string
  ten: string
  loai_nhan_su: string | null
  ma_nhan_su: string | null
  ca_mac_dinh: string | null
  active: boolean
  ngay_vao_lam: string | null
  ngay_nghi_viec: string | null
  department_id: string | null
}

const fieldCls = "h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-mod-600"

function yearDays(nam: number, today: string): string[] {
  const out: string[] = []
  const d = new Date(Date.UTC(nam, 0, 1))
  while (d.getUTCFullYear() === nam) {
    const iso = d.toISOString().slice(0, 10)
    if (iso > today) break
    out.push(iso)
    d.setUTCDate(d.getUTCDate() + 1)
  }
  return out
}

export function YearlyRanking({ factoryId, user }: { factoryId: string; user: SessionUser | null }) {
  const today = getFactoryTodayISO()
  const [nam, setNam] = useState(Number(today.slice(0, 4)))
  const [caFilter, setCaFilter] = useState("")
  const [search, setSearch] = useState("")
  const [staff, setStaff] = useState<StaffRow[]>([])
  const [units, setUnits] = useState<Map<string, string>>(new Map())
  const [records, setRecords] = useState<AttendanceRecord[]>([])
  const [closedMonths, setClosedMonths] = useState<number[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    let alive = true
    const run = async () => {
      setLoading(true)
      setError(null)
      try {
        const [staffRes, unitRes, meRes] = await Promise.all([
          supabase.from("maintenance_staff").select("*").eq("factory_id", factoryId).eq("loai_nhan_su", "cong_nhan").order("ten"),
          supabase.from("attendance_units").select("code, ten").eq("factory_id", factoryId),
          user
            ? supabase.from("maintenance_staff").select("profile_id, department_id").eq("factory_id", factoryId).eq("profile_id", user.id)
            : Promise.resolve({ data: [] as { profile_id: string | null; department_id: string | null }[], error: null }),
        ])
        if (staffRes.error) throw staffRes.error
        // GĐ2 (2026-11-30): người chấm công cả đơn vị (mark_all) chỉ thấy công nhân phòng ban của mình.
        const scopeDept = attendanceScopeDepartment(user, (meRes.data || []) as { profile_id: string | null; department_id: string | null }[])
        const workers = ((staffRes.data || []) as StaffRow[]).filter(
          (w) => scopeDept === undefined || (!!scopeDept && w.department_id === scopeDept),
        )
        const ids = workers.map((w) => w.id)
        const recs: AttendanceRecord[] = []
        for (let i = 0; i < ids.length; i += 200) {
          const part = ids.slice(i, i + 200)
          recs.push(
            ...(await fetchAllPaginated<AttendanceRecord>((a, b) =>
              supabase.from("attendance_records")
                .select("id, staff_id, ngay, trang_thai, nguon, xep_loai, ly_do, dung_phep_thuong, updated_by, updated_at")
                .eq("factory_id", factoryId).in("staff_id", part)
                .gte("ngay", `${nam}-01-01`).lte("ngay", `${nam}-12-31`)
                .order("ngay").order("id").range(a, b),
            )),
          )
        }
        let closed: number[] = []
        const cRes = await supabase
          .from("attendance_month_closes").select("thang").eq("factory_id", factoryId).eq("nam", nam).eq("trang_thai", "da_chot")
        if (cRes.error) {
          if (!monthCloseMissing(cRes.error.message)) throw cRes.error
        } else closed = [...new Set(((cRes.data || []) as Array<{ thang: number }>).map((c) => c.thang))].sort((a, b) => a - b)
        if (!alive) return
        setStaff(workers)
        setUnits(new Map(((unitRes.data || []) as Array<{ code: string; ten: string }>).map((u) => [u.code, u.ten])))
        setRecords(recs)
        setClosedMonths(closed)
      } catch (e) {
        if (alive) setError(getErrorMessage(e, "Không tải được dữ liệu thi đua năm."))
      } finally {
        if (alive) setLoading(false)
      }
    }
    void run()
    return () => {
      alive = false
    }
  }, [factoryId, nam, reloadKey, user])

  const unitLabel = (code: string | null) => (code ? units.get(code) || code : "")
  const caOptions = useMemo(() => [...new Set(staff.map((s) => s.ca_mac_dinh || "").filter(Boolean))].sort(), [staff])

  const lastMonth = nam < Number(today.slice(0, 4)) ? 12 : Number(today.slice(5, 7))
  const provisional = closedMonths.length < lastMonth

  const ranked = useMemo(() => {
    const days = yearDays(nam, today)
    const byStaff = new Map<string, Map<string, AttendanceRecord>>()
    for (const r of records) {
      if (!byStaff.has(r.staff_id)) byStaff.set(r.staff_id, new Map())
      byStaff.get(r.staff_id)!.set(r.ngay, r)
    }
    const rows: YearlyRow[] = []
    for (const s of staff) {
      const recs = byStaff.get(s.id)
      const inYear = days.some((d) => isInWorkRange(s, d))
      if (!inYear || (!s.active && !recs)) continue
      const row: YearlyRow = { staffId: s.id, coMat: 0, xepA: 0, xepB: 0, coPhep: 0, khongPhep: 0, chuaGhiNhan: 0, pctA: 0 }
      for (const d of days) {
        if (!isInWorkRange(s, d)) continue
        const r = recs?.get(d)
        if (!r) row.chuaGhiNhan++
        else if (r.trang_thai === "co_mat") {
          row.coMat++
          if (r.xep_loai === "B") row.xepB++
          else row.xepA++
        } else if (r.trang_thai === "nghi_co_phep") row.coPhep++
        else if (r.trang_thai === "nghi_khong_phep") row.khongPhep++
      }
      row.pctA = row.coMat ? Math.round((row.xepA / row.coMat) * 1000) / 10 : 0
      rows.push(row)
    }
    return rankYearly(rows)
  }, [staff, records, nam, today])

  const staffById = useMemo(() => new Map(staff.map((s) => [s.id, s])), [staff])
  const visible = ranked.filter((r) => {
    const s = staffById.get(r.staffId)
    if (!s) return false
    if (caFilter && s.ca_mac_dinh !== caFilter) return false
    if (search.trim() && !matchesSearchQuery(search, [s.ten, s.ma_nhan_su])) return false
    return true
  })

  const statusText = provisional
    ? `Tạm tính — đã chốt công ${closedMonths.length}/${lastMonth} tháng${closedMonths.length ? ` (T${closedMonths.join(", T")})` : ""}`
    : `Đủ ${lastMonth} tháng đã chốt công`

  const doExport = async () => {
    setExporting(true)
    try {
      const { downloadYearlyXlsx } = await import("@/lib/attendance/timesheet-excel")
      await downloadYearlyXlsx({
        nam,
        statusText,
        rows: visible.map((r) => {
          const s = staffById.get(r.staffId)!
          return {
            hang: r.hang, ma: s.ma_nhan_su || "", ten: s.ten, caTo: unitLabel(s.ca_mac_dinh), coMat: r.coMat, xepA: r.xepA,
            xepB: r.xepB, pctA: r.pctA, coPhep: r.coPhep, khongPhep: r.khongPhep, chuaGhiNhan: r.chuaGhiNhan,
          }
        }),
        fileName: `Thi đua công nhân ${nam}${provisional ? " (tạm tính)" : ""}.xlsx`,
      })
    } catch (e) {
      setError(getErrorMessage(e, "Không xuất được Excel."))
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="space-y-4">
      <FilterBar layout="grid" activeCount={[caFilter, search.trim()].filter(Boolean).length}>
        <div className="col-span-full grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <span className="mb-1 block text-xs font-bold text-slate-600">Năm</span>
            <div className="flex h-10 items-center gap-1">
              <button type="button" onClick={() => setNam((n) => n - 1)} className="h-10 rounded-xl border border-slate-300 px-2 text-slate-600 hover:bg-slate-50" aria-label="Năm trước">
                <ChevronLeft size={16} />
              </button>
              <div className={`${fieldCls} flex items-center justify-center font-bold`}>{nam}</div>
              <button type="button" onClick={() => setNam((n) => n + 1)} disabled={nam >= Number(today.slice(0, 4))} className="h-10 rounded-xl border border-slate-300 px-2 text-slate-600 hover:bg-slate-50 disabled:opacity-40" aria-label="Năm sau">
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Ca/Tổ</span>
            <select value={caFilter} onChange={(e) => setCaFilter(e.target.value)} className={fieldCls}>
              <option value="">Tất cả</option>
              {caOptions.map((c) => <option key={c} value={c}>{unitLabel(c)}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Tìm</span>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tên, mã công nhân…" className={fieldCls} />
          </label>
        </div>
      </FilterBar>

      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:flex-row md:items-center md:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Trophy size={16} className="text-amber-600" />
            <span className="text-sm font-bold text-slate-800">Thi đua năm {nam} — công nhân</span>
            <StatusBadge tone={provisional ? "pending" : "valid"} label={provisional ? "Tạm tính" : "Đủ tháng đã chốt"} />
          </div>
          <p className="text-xs text-slate-500">
            {statusText}. Thứ tự: ít ngày không phép → ít ngày có phép → % ngày xếp A cao. Văn phòng tự chốt loại A/B cuối năm.
          </p>
        </div>
        <button type="button" onClick={() => void doExport()} disabled={exporting || loading || visible.length === 0} className="inline-flex items-center gap-1.5 self-start rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 md:self-auto">
          <FileSpreadsheet size={15} /> {exporting ? "Đang xuất…" : "Xuất Excel"}
        </button>
      </div>

      {loading ? (
        <ListState kind="loading" />
      ) : error ? (
        <ListState kind="error" message={error} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : visible.length === 0 ? (
        <ListState kind="empty" message="Chưa có công nhân / dữ liệu trong năm này." />
      ) : (
        <ResponsiveTableWrapper>
          <table className="enterprise-table dense min-w-[860px]">
            <thead>
              <tr>
                <th className="text-right">Hạng</th>
                <th>Công nhân</th>
                <th>Ca/Tổ</th>
                <th className="text-right">Ngày có mặt</th>
                <th className="text-right">A</th>
                <th className="text-right">B</th>
                <th className="text-right">% A</th>
                <th className="text-right">Có phép</th>
                <th className="text-right">Không phép</th>
                <th className="text-right">Chưa ghi nhận</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => {
                const s = staffById.get(r.staffId)!
                return (
                  <tr key={r.staffId}>
                    <td className="text-right font-bold text-slate-700">{r.hang}</td>
                    <td>
                      <div className="font-semibold text-slate-800">{s.ten}</div>
                      {s.ma_nhan_su && <div className="text-xs text-slate-500">{s.ma_nhan_su}</div>}
                    </td>
                    <td>{unitLabel(s.ca_mac_dinh) || "—"}</td>
                    <td className="text-right">{r.coMat}</td>
                    <td className="text-right text-emerald-700">{r.xepA}</td>
                    <td className="text-right">{r.xepB}</td>
                    <td className="text-right font-semibold">{r.pctA.toLocaleString("vi-VN")}%</td>
                    <td className="text-right">{r.coPhep}</td>
                    <td className={`text-right ${r.khongPhep ? "font-bold text-rose-700" : ""}`}>{r.khongPhep}</td>
                    <td className={`text-right ${r.chuaGhiNhan ? "text-amber-700" : ""}`}>{r.chuaGhiNhan}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </ResponsiveTableWrapper>
      )}
    </div>
  )
}
