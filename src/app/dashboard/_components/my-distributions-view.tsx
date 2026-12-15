"use client"

// "Được phân phối cho tôi" — 1 nơi duy nhất cho ISO (tài liệu, hồ sơ, phiếu hệ thống) + Văn bản nội bộ (2026-12-15).
// Chỉ hiện lượt giao cho CHÍNH người đăng nhập: ai phân phối, lúc nào, ghi chú, vai trò, hạn xử lý, đã xem / tải chưa.

import { useCallback, useEffect, useMemo, useState } from "react"
import { Eye, EyeOff, Inbox, Search } from "lucide-react"
import { authFetch } from "@/lib/auth-fetch"
import { VAN_BAN_DIST_ROLE_BADGE, VAN_BAN_DIST_ROLE_LABEL } from "@/lib/documents-distribution"
import { MY_DIST_TYPE_LABEL, type MyDistItem, type MyDistItemType } from "@/lib/my-distributions"
import { FilterBar } from "@/app/dashboard/_components/filter-bar"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"
import { RowAction } from "@/app/dashboard/_components/doc-ui/row-action"
import { StatCard, StatGrid } from "@/app/dashboard/_components/doc-ui/stat-card"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"

const fmtDateTime = (iso: string | null) => {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}
const fmtDate = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "")

const ALL_TYPES: MyDistItemType[] = ["iso_document", "iso_form", "iso_system", "van_ban"]

export function MyDistributionsView({ types = ALL_TYPES }: { types?: MyDistItemType[] }) {
  const [items, setItems] = useState<MyDistItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [typeFilter, setTypeFilter] = useState<MyDistItemType | "">("")
  const [onlyUnviewed, setOnlyUnviewed] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await authFetch("/api/distribution/mine")
      const json = (await res.json()) as { items?: MyDistItem[]; error?: string }
      if (!res.ok) throw new Error(json.error || "Không tải được danh sách được phân phối")
      setItems(json.items || [])
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lỗi kết nối")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const scoped = useMemo(() => items.filter((i) => types.includes(i.itemType)), [items, types])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return scoped.filter((i) => {
      if (typeFilter && i.itemType !== typeFilter) return false
      if (onlyUnviewed && i.first_viewed_at) return false
      if (!q) return true
      return [i.ma, i.ten, i.distributed_by_name, i.phong_ban, i.ghi_chu]
        .some((v) => (v || "").toLowerCase().includes(q))
    })
  }, [scoped, search, typeFilter, onlyUnviewed])

  const unviewed = scoped.filter((i) => !i.first_viewed_at).length
  const xuLyChinh = scoped.filter((i) => i.vai_tro === "xu_ly_chinh").length

  return (
    <div className="space-y-4">
      <StatGrid cols={3}>
        <StatCard icon={Inbox} label="Được phân phối" value={scoped.length} loading={loading} />
        <StatCard
          icon={EyeOff}
          label="Chưa xem"
          value={unviewed}
          valueTone={unviewed > 0 ? "warn" : "default"}
          loading={loading}
          onClick={() => setOnlyUnviewed((v) => !v)}
          active={onlyUnviewed}
        />
        <StatCard icon={Eye} label="Xử lý chính" value={xuLyChinh} loading={loading} />
      </StatGrid>

      <FilterBar activeCount={[search, typeFilter, onlyUnviewed ? "1" : ""].filter(Boolean).length}>
        <div className="flex w-full flex-wrap items-center gap-2.5">
          <div className="relative w-full sm:w-80">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm mã, tên, người phân phối..."
              className="w-full rounded-xl border border-slate-300 py-2 pl-8 pr-3 text-sm outline-none focus:border-brand-500"
            />
          </div>
          {types.length > 1 && (
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as MyDistItemType | "")}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500"
            >
              <option value="">Tất cả loại</option>
              {types.map((t) => (
                <option key={t} value={t}>
                  {MY_DIST_TYPE_LABEL[t]}
                </option>
              ))}
            </select>
          )}
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={onlyUnviewed} onChange={(e) => setOnlyUnviewed(e.target.checked)} />
            Chỉ mục chưa xem
          </label>
        </div>
      </FilterBar>

      {loading ? (
        <ListState kind="loading" />
      ) : error ? (
        <ListState kind="error" message={error} onRetry={() => void load()} />
      ) : filtered.length === 0 ? (
        <ListState
          kind="empty"
          message={scoped.length === 0 ? "Chưa có tài liệu / hồ sơ nào được phân phối cho bạn." : "Không có mục khớp bộ lọc."}
        />
      ) : (
        <ResponsiveTableWrapper>
          <table className="enterprise-table dense min-w-[980px]">
            <thead>
              <tr>
                <th>Loại</th>
                <th>Mã / Tên</th>
                <th>Phòng ban</th>
                <th>Phân phối bởi</th>
                <th>Vai trò</th>
                <th>Hạn xử lý</th>
                <th>Đã xem</th>
                <th className="text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((i) => (
                <tr key={i.id}>
                  <td>
                    <StatusBadge tone="info" label={MY_DIST_TYPE_LABEL[i.itemType]} size="xs" />
                  </td>
                  <td>
                    <a href={i.link} className="font-semibold text-brand-700 hover:underline">
                      {i.ma || "—"}
                    </a>
                    <div className="text-xs text-slate-600">{i.ten}</div>
                  </td>
                  <td>{i.phong_ban || "—"}</td>
                  <td>
                    <div className="font-medium text-slate-800">{i.distributed_by_name}</div>
                    <div className="text-xs text-slate-500">{fmtDateTime(i.distributed_at)}</div>
                    {i.ghi_chu && <div className="text-xs italic text-slate-500">“{i.ghi_chu}”</div>}
                  </td>
                  <td>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${VAN_BAN_DIST_ROLE_BADGE[i.vai_tro]}`}>
                      {VAN_BAN_DIST_ROLE_LABEL[i.vai_tro]}
                    </span>
                  </td>
                  <td>{i.han_xu_ly ? fmtDate(i.han_xu_ly) : "—"}</td>
                  <td>
                    {i.first_viewed_at ? (
                      <StatusBadge tone="valid" label={`Đã xem ${fmtDateTime(i.first_viewed_at)}`} size="xs" />
                    ) : (
                      <StatusBadge tone="pending" label="Chưa xem" size="xs" />
                    )}
                  </td>
                  <td className="text-right">
                    <RowAction kind="view" label="Mở xem" href={i.link} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ResponsiveTableWrapper>
      )}
    </div>
  )
}
