"use client"

// C8 B1 — "Thiết bị & nghi vấn dùng chung tài khoản" (admin | attendance.audit). Chỉ là TÍN HIỆU, không kết luận,
// không trừ điểm. Nguồn: RPC app_device_audit (migration 20261227). Rule 31 mục C8.

import { useCallback, useEffect, useMemo, useState } from "react"
import { ChevronLeft, ChevronRight, MonitorSmartphone, Smartphone, Trash2, TriangleAlert, Users } from "lucide-react"
import { supabase } from "@/lib/supabase"
import { getErrorMessage } from "@/lib/error-message"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { matchesSearchQuery } from "@/lib/text-normalize"
import { ACTIVITY_LABEL, monthRange, shiftMonth, type AttendanceRecord } from "@/lib/attendance/calendar"
import {
  describeUserAgent,
  factoryTime,
  findMultiAccountDevices,
  findMultiDeviceAccounts,
  shortDeviceId,
  vnDate,
  type DeviceSession,
} from "@/lib/attendance/device-audit"
import { FilterBar } from "../../_components/filter-bar"
import { ResponsiveTableWrapper } from "../../_components/responsive-table-wrapper"
import { ModalShell } from "../../_components/modal-shell"
import { StatCard, StatGrid } from "../../_components/doc-ui/stat-card"
import { ListState } from "../../_components/doc-ui/list-state"
import { StatusBadge } from "../../_components/doc-ui/status-badge"

const MIGRATION_HINT = "Chưa có nhật ký thiết bị — chạy migration 20261227_c8_device_activity_difficulty.sql."
const fieldCls = "h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-mod-600"

type SharedDevice = { device_id: string; ten: string; ghi_chu: string | null }
type ConflictRow = { staff: string; ngay: string; trang_thai: string; hoat_dong: string }
type View = "nghi_van" | "nhat_ky"

function sessionLine(s: DeviceSession) {
  return `${factoryTime(s.first_at)}–${factoryTime(s.last_at)}`
}

export function DeviceAuditView({ factoryId }: { factoryId: string }) {
  const today = getFactoryTodayISO()
  const [month, setMonth] = useState(today.slice(0, 7))
  const [rows, setRows] = useState<DeviceSession[]>([])
  const [shared, setShared] = useState<SharedDevice[]>([])
  const [conflicts, setConflicts] = useState<ConflictRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [view, setView] = useState<View>("nghi_van")
  const [search, setSearch] = useState("")
  const [markTarget, setMarkTarget] = useState<{ deviceId: string; ten: string; ghiChu: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const { from, to } = monthRange(month)
      const [audit, sharedRes] = await Promise.all([
        supabase.rpc("app_device_audit", { p_factory_id: factoryId, p_from: from, p_to: to }),
        supabase.from("app_shared_devices").select("device_id, ten, ghi_chu").eq("factory_id", factoryId).order("ten"),
      ])
      if (audit.error) throw audit.error
      if (sharedRes.error) throw sharedRes.error
      setRows((audit.data ?? []) as DeviceSession[])
      setShared((sharedRes.data ?? []) as SharedDevice[])

      // (c) Có thao tác vào ngày đang chấm nghỉ (= ô Mâu thuẫn của Lịch công).
      const recs = await fetchAllPaginated<Pick<AttendanceRecord, "staff_id" | "ngay" | "trang_thai" | "hoat_dong"> & { id: string }>(
        (f, t) =>
          supabase
            .from("attendance_records")
            .select("id, staff_id, ngay, trang_thai, hoat_dong")
            .eq("factory_id", factoryId)
            .gte("ngay", from)
            .lte("ngay", to)
            .in("trang_thai", ["nghi_co_phep", "nghi_khong_phep"])
            .order("ngay")
            .order("id")
            .range(f, t),
      )
      const hit = recs.filter((r) => Array.isArray(r.hoat_dong) && r.hoat_dong.length > 0)
      let names = new Map<string, string>()
      if (hit.length) {
        const ids = [...new Set(hit.map((r) => r.staff_id))]
        const { data: st } = await supabase.from("maintenance_staff").select("id, ten").in("id", ids.slice(0, 200))
        names = new Map((st ?? []).map((s: { id: string; ten: string }) => [s.id, s.ten]))
      }
      setConflicts(
        hit.map((r) => ({
          staff: names.get(r.staff_id) || "—",
          ngay: r.ngay,
          trang_thai: r.trang_thai === "nghi_co_phep" ? "Nghỉ có phép" : "Nghỉ không phép",
          hoat_dong: (r.hoat_dong ?? []).map((a) => `${ACTIVITY_LABEL[a.nguon] || a.nguon} ${factoryTime(a.luc)}`).join(" · "),
        })),
      )
    } catch (err) {
      const msg = getErrorMessage(err, "Không tải được nhật ký thiết bị.")
      setError(/app_device_audit|app_shared_devices|app_device_sessions/.test(msg) ? MIGRATION_HINT : msg)
      setRows([])
    } finally {
      setLoading(false)
    }
  }, [factoryId, month])

  useEffect(() => {
    void load()
  }, [load])

  const multiAccount = useMemo(() => findMultiAccountDevices(rows), [rows])
  const multiDevice = useMemo(() => findMultiDeviceAccounts(rows), [rows])
  const filteredRows = useMemo(
    () =>
      rows
        .filter((r) => !search || matchesSearchQuery(search, [r.ho_ten, r.username, r.ip, shortDeviceId(r.device_id), r.may_dung_chung]))
        .slice()
        .sort((a, b) => (a.ngay < b.ngay ? 1 : a.ngay > b.ngay ? -1 : a.first_at.localeCompare(b.first_at))),
    [rows, search],
  )

  const saveShared = async () => {
    if (!markTarget) return
    setSaving(true)
    setActionError(null)
    try {
      const { error: err } = await supabase.rpc("app_shared_device_save", {
        p_device_id: markTarget.deviceId,
        p_ten: markTarget.ten,
        p_ghi_chu: markTarget.ghiChu,
      })
      if (err) throw err
      setMarkTarget(null)
      void load()
    } catch (err) {
      setActionError(getErrorMessage(err, "Không lưu được máy dùng chung."))
    } finally {
      setSaving(false)
    }
  }

  const removeShared = async (deviceId: string) => {
    if (!window.confirm("Bỏ đánh dấu máy dùng chung này? Từ nay máy sẽ lại bị báo khi có nhiều tài khoản.")) return
    const { error: err } = await supabase.rpc("app_shared_device_delete", { p_device_id: deviceId })
    if (err) setError(getErrorMessage(err, "Không bỏ đánh dấu được."))
    else void load()
  }

  return (
    <div className="space-y-4">
      <FilterBar layout="grid" activeCount={search ? 1 : 0}>
        <div className="col-span-full grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[1.2fr_2fr]">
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
            <span className="mb-1 block text-xs font-bold text-slate-600">Tìm (nhật ký)</span>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tên, IP, mã máy…" className={fieldCls} />
          </label>
        </div>
      </FilterBar>

      <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
        Đây chỉ là <b>tín hiệu nghi vấn</b>, không phải kết luận. Người văn phòng mở cả máy tính lẫn điện thoại cùng lúc là bình thường;
        IP trong nhà máy thường dùng chung, 4G đổi IP liên tục — chỉ dùng để tham khảo.
      </p>

      <StatGrid cols={4}>
        <StatCard icon={MonitorSmartphone} label="Lượt máy / ngày" value={rows.length} loading={loading} onClick={() => setView("nhat_ky")} active={view === "nhat_ky"} hint="Mỗi dòng = 1 tài khoản dùng 1 máy trong 1 ngày" />
        <StatCard icon={Users} label="1 máy nhiều tài khoản" value={multiAccount.length} loading={loading} valueTone={multiAccount.length ? "danger" : "default"} onClick={() => setView("nghi_van")} active={view === "nghi_van"} hint="Máy chưa đánh dấu dùng chung có ≥ 2 tài khoản trong cùng ngày" />
        <StatCard icon={Smartphone} label="1 tài khoản 2 máy cùng lúc" value={multiDevice.length} loading={loading} valueTone={multiDevice.length ? "warn" : "default"} onClick={() => setView("nghi_van")} active={view === "nghi_van"} hint="Tín hiệu yếu — giờ dùng của 2 máy chồng nhau" />
        <StatCard icon={TriangleAlert} label="Thao tác ngày nghỉ" value={conflicts.length} loading={loading} valueTone={conflicts.length ? "warn" : "default"} onClick={() => setView("nghi_van")} active={view === "nghi_van"} hint="Ngày đang chấm Nghỉ có phép / không phép nhưng có thao tác app" />
      </StatGrid>

      {loading ? (
        <ListState kind="loading" />
      ) : error ? (
        <ListState kind="error" message={error} onRetry={() => void load()} />
      ) : view === "nhat_ky" ? (
        <ResponsiveTableWrapper>
          <table className="enterprise-table dense min-w-[820px]">
            <thead>
              <tr>
                <th>Ngày</th>
                <th>Người dùng</th>
                <th>Máy</th>
                <th>Thiết bị</th>
                <th className="text-right">Giờ dùng</th>
                <th className="text-right">Số lần</th>
                <th>IP</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.length === 0 ? (
                <ListState kind="empty" message="Chưa có nhật ký trong tháng." asRow colSpan={7} />
              ) : (
                filteredRows.map((r) => (
                  <tr key={`${r.ngay}-${r.user_id}-${r.device_id}`}>
                    <td>{vnDate(r.ngay)}</td>
                    <td className="font-semibold">{r.ho_ten}</td>
                    <td className="font-code">
                      {shortDeviceId(r.device_id)}
                      {r.may_dung_chung && <span className="ml-1 text-[11px] font-bold text-sky-700">({r.may_dung_chung})</span>}
                    </td>
                    <td>{describeUserAgent(r.user_agent)}</td>
                    <td className="text-right">{sessionLine(r)}</td>
                    <td className="text-right">{r.so_lan}</td>
                    <td className="font-code text-xs">{r.ip || "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </ResponsiveTableWrapper>
      ) : (
        <div className="space-y-4">
          <section className="space-y-2">
            <h3 className="text-sm font-extrabold text-slate-700">1 máy nhiều tài khoản trong ngày</h3>
            <ResponsiveTableWrapper>
              <table className="enterprise-table dense min-w-[760px]">
                <thead>
                  <tr>
                    <th>Ngày</th>
                    <th>Máy</th>
                    <th>Tài khoản (giờ dùng · IP)</th>
                    <th className="text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {multiAccount.length === 0 ? (
                    <ListState kind="empty" message="Không có trường hợp nào." asRow colSpan={4} />
                  ) : (
                    multiAccount.map((f) => (
                      <tr key={`${f.ngay}-${f.device_id}`}>
                        <td>{vnDate(f.ngay)}</td>
                        <td>
                          <span className="font-code">{shortDeviceId(f.device_id)}</span>
                          <div className="text-[11px] text-slate-500">{describeUserAgent(f.sessions[0]?.user_agent)}</div>
                        </td>
                        <td>
                          {f.sessions.map((s) => (
                            <div key={s.user_id} className="text-xs">
                              <b>{s.ho_ten}</b> · {sessionLine(s)} · <span className="font-code">{s.ip || "—"}</span>
                            </div>
                          ))}
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            onClick={() => setMarkTarget({ deviceId: f.device_id, ten: "", ghiChu: "" })}
                            className="rounded-lg border border-sky-200 px-2.5 py-1 text-xs font-bold text-sky-700 hover:bg-sky-50"
                          >
                            Đánh dấu máy dùng chung
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </ResponsiveTableWrapper>
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-extrabold text-slate-700">1 tài khoản dùng 2 máy cùng lúc <span className="font-normal text-slate-500">(tín hiệu yếu)</span></h3>
            <ResponsiveTableWrapper>
              <table className="enterprise-table dense min-w-[680px]">
                <thead>
                  <tr>
                    <th>Ngày</th>
                    <th>Người dùng</th>
                    <th>Các máy (thiết bị · giờ dùng · IP)</th>
                  </tr>
                </thead>
                <tbody>
                  {multiDevice.length === 0 ? (
                    <ListState kind="empty" message="Không có trường hợp nào." asRow colSpan={3} />
                  ) : (
                    multiDevice.map((f) => (
                      <tr key={`${f.ngay}-${f.user_id}`}>
                        <td>{vnDate(f.ngay)}</td>
                        <td className="font-semibold">{f.ho_ten}</td>
                        <td>
                          {f.sessions.map((s) => (
                            <div key={s.device_id} className="text-xs">
                              <span className="font-code">{shortDeviceId(s.device_id)}</span>
                              {s.may_dung_chung && <span className="text-sky-700"> ({s.may_dung_chung})</span>} · {describeUserAgent(s.user_agent)} · {sessionLine(s)} ·{" "}
                              <span className="font-code">{s.ip || "—"}</span>
                            </div>
                          ))}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </ResponsiveTableWrapper>
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-extrabold text-slate-700">Có thao tác vào ngày đang chấm nghỉ</h3>
            <ResponsiveTableWrapper>
              <table className="enterprise-table dense min-w-[680px]">
                <thead>
                  <tr>
                    <th>Ngày</th>
                    <th>Nhân sự</th>
                    <th>Chấm công</th>
                    <th>Thao tác app</th>
                  </tr>
                </thead>
                <tbody>
                  {conflicts.length === 0 ? (
                    <ListState kind="empty" message="Không có trường hợp nào." asRow colSpan={4} />
                  ) : (
                    conflicts.map((c, i) => (
                      <tr key={`${c.ngay}-${c.staff}-${i}`}>
                        <td>{vnDate(c.ngay)}</td>
                        <td className="font-semibold">{c.staff}</td>
                        <td><StatusBadge tone="warn" label={c.trang_thai} /></td>
                        <td className="text-xs">{c.hoat_dong}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </ResponsiveTableWrapper>
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-extrabold text-slate-700">Máy dùng chung đã đánh dấu</h3>
            {shared.length === 0 ? (
              <p className="text-xs text-slate-500">Chưa có. Bấm “Đánh dấu máy dùng chung” ở bảng trên cho máy tính bảng dán tại ca, máy quét QR…</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {shared.map((s) => (
                  <span key={s.device_id} className="inline-flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs">
                    <b className="text-sky-800">{s.ten}</b>
                    <span className="font-code text-slate-500">{shortDeviceId(s.device_id)}</span>
                    {s.ghi_chu && <span className="text-slate-500">· {s.ghi_chu}</span>}
                    <button type="button" onClick={() => setMarkTarget({ deviceId: s.device_id, ten: s.ten, ghiChu: s.ghi_chu ?? "" })} className="font-bold text-sky-700 hover:underline">Sửa</button>
                    <button type="button" onClick={() => void removeShared(s.device_id)} className="text-rose-600 hover:text-rose-700" aria-label="Bỏ đánh dấu">
                      <Trash2 size={13} />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {markTarget && (
        <ModalShell
          title="Đánh dấu máy dùng chung"
          onClose={() => setMarkTarget(null)}
          maxWidth="md"
          footer={
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setMarkTarget(null)} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-600">Thôi</button>
              <button type="button" disabled={saving} onClick={() => void saveShared()} className="rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                {saving ? "Đang lưu..." : "Lưu"}
              </button>
            </div>
          }
        >
          <div className="space-y-3">
            <p className="text-xs text-slate-600">
              Máy <b className="font-code">{shortDeviceId(markTarget.deviceId)}</b> sẽ không còn bị báo “1 máy nhiều tài khoản”. Vẫn báo khi 1 tài khoản dùng 2 máy cùng lúc.
            </p>
            <label className="block">
              <span className="mb-1 block text-xs font-bold text-slate-600">Tên máy *</span>
              <input autoFocus value={markTarget.ten} onChange={(e) => setMarkTarget({ ...markTarget, ten: e.target.value })} placeholder='vd "Tablet ca Mủ tạp"' className={fieldCls} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-bold text-slate-600">Ghi chú</span>
              <input value={markTarget.ghiChu} onChange={(e) => setMarkTarget({ ...markTarget, ghiChu: e.target.value })} className={fieldCls} />
            </label>
            {actionError && <p className="text-sm text-red-600">{actionError}</p>}
          </div>
        </ModalShell>
      )}
    </div>
  )
}
