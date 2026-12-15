"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  BellRing,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Eye,
  Loader2,
  RefreshCw,
  Search,
  Share2,
  Trash2,
  Users,
} from "lucide-react"
import { authFetch } from "@/lib/auth-fetch"
import { DocCodePill } from "@/app/dashboard/_components/doc-ui/doc-code-pill"
import { FilterBar } from "@/app/dashboard/_components/filter-bar"
import {
  VAN_BAN_DIST_ROLES,
  VAN_BAN_DIST_ROLE_BADGE,
  VAN_BAN_DIST_ROLE_LABEL,
  type DistDepartmentItem,
  type DistDocGroup,
  type DistRecipientDetail,
  type VanBanDistRole,
} from "@/lib/documents-distribution"

type Props = {
  factoryId: string
  canDistribute: boolean
  isAdmin: boolean
  /** Nếu truyền `docId`, hiển thị gọn danh sách phân phối của riêng 1 văn bản (dùng trong trang chi tiết). */
  docId?: string
  refreshKey?: number
  onOpenDistribute?: (doc: { id: string; ma_van_ban: string | null; ten_van_ban: string }) => void
}

function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (isNaN(d.getTime())) return iso
  return d.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function fmtDateOnly(iso: string | null | undefined): string {
  if (!iso) return ""
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (m) return `${m[3]}/${m[2]}/${m[1]}`
  const d = new Date(iso)
  if (isNaN(d.getTime())) return iso
  return d.toLocaleDateString("vi-VN")
}

function isOverdue(hanXuLy: string | null, viewedAt: string | null): boolean {
  if (!hanXuLy || viewedAt) return false
  const today = new Date().toISOString().slice(0, 10)
  return hanXuLy < today
}

export function VanBanDistributionTab({
  factoryId,
  canDistribute,
  isAdmin,
  docId,
  refreshKey = 0,
  onOpenDistribute,
}: Props) {
  const [groups, setGroups] = useState<DistDocGroup[]>([])
  const [departments, setDepartments] = useState<DistDepartmentItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null)

  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set())
  const [search, setSearch] = useState("")
  const [filterDept, setFilterDept] = useState("")
  const [filterRole, setFilterRole] = useState<VanBanDistRole | "">("")
  const [filterStatus, setFilterStatus] = useState<"" | "unviewed" | "viewed" | "downloaded">("")
  const [onlyMine, setOnlyMine] = useState(false)

  const [remindingKey, setRemindingKey] = useState<string | null>(null)
  const [revokingId, setRevokingId] = useState<string | null>(null)

  const showToast = (ok: boolean, msg: string) => {
    setToast({ ok, msg })
    setTimeout(() => setToast(null), 4000)
  }

  const loadData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ factoryId })
      if (docId) qs.set("docId", docId)
      const res = await authFetch(`/api/documents/distribute/list?${qs.toString()}`)
      const json = (await res.json()) as {
        groups?: DistDocGroup[]
        departments?: DistDepartmentItem[]
        error?: string
      }
      if (!res.ok) {
        setError(json.error || "Không tải được danh sách phân phối")
        return
      }
      const nextGroups = json.groups || []
      setGroups(nextGroups)
      setDepartments(json.departments || [])
      setExpandedIds((prev) => {
        if (docId) return new Set(nextGroups.map((g) => g.docId))
        if (prev.size > 0) return prev
        return new Set(nextGroups.slice(0, 3).map((g) => g.docId))
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lỗi kết nối")
    } finally {
      setLoading(false)
    }
  }, [factoryId, docId])

  useEffect(() => {
    void loadData()
  }, [loadData, refreshKey])

  // Thống kê KPI tổng quan
  const stats = useMemo(() => {
    let total = 0
    let viewed = 0
    let unviewed = 0
    let downloaded = 0
    for (const g of groups) {
      for (const r of g.recipients) {
        total++
        if (r.first_viewed_at) viewed++
        else unviewed++
        if (r.first_downloaded_at) downloaded++
      }
    }
    return { total, viewed, unviewed, downloaded, docs: groups.length }
  }, [groups])

  // Danh sách phòng ban lọc
  const deptFilterOptions = useMemo(() => {
    const names = new Set<string>()
    for (const g of groups) {
      for (const r of g.recipients) {
        if (r.department) names.add(r.department)
      }
    }
    for (const d of departments) {
      if (d.name) names.add(d.name)
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, "vi"))
  }, [groups, departments])

  // Áp bộ lọc cho danh sách
  const filteredGroups = useMemo(() => {
    if (docId) return groups
    const q = search.trim().toLowerCase()
    const out: DistDocGroup[] = []
    for (const g of groups) {
      if (onlyMine && !g.isMyReceipt) continue
      const docMatchesQuery =
        !q ||
        (g.ma_van_ban || "").toLowerCase().includes(q) ||
        g.ten_van_ban.toLowerCase().includes(q)

      const matchingRecipients = g.recipients.filter((r) => {
        if (filterDept && r.department !== filterDept) return false
        if (filterRole && r.vai_tro !== filterRole) return false
        if (filterStatus === "unviewed" && r.first_viewed_at) return false
        if (filterStatus === "viewed" && !r.first_viewed_at) return false
        if (filterStatus === "downloaded" && !r.first_downloaded_at) return false
        if (q && !docMatchesQuery) {
          const recMatch =
            r.full_name.toLowerCase().includes(q) ||
            r.department.toLowerCase().includes(q) ||
            r.department_code.toLowerCase().includes(q)
          if (!recMatch) return false
        }
        return true
      })

      if (matchingRecipients.length > 0) {
        out.push({ ...g, recipients: matchingRecipients })
      }
    }
    return out
  }, [groups, docId, search, filterDept, filterRole, filterStatus, onlyMine])

  const handleRemind = async (recipientIds: string[], key: string) => {
    if (recipientIds.length === 0) return
    setRemindingKey(key)
    try {
      const res = await authFetch("/api/documents/distribute/remind", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipientIds }),
      })
      const json = (await res.json()) as { ok?: boolean; reminded?: number; error?: string; message?: string }
      if (!res.ok) {
        showToast(false, json.error || "Không gửi được nhắc nhở")
        return
      }
      showToast(
        true,
        json.reminded && json.reminded > 0
          ? `Đã gửi nhắc nhở đến ${json.reminded} người chưa xem.`
          : json.message || "Tất cả người được chọn đã xem văn bản.",
      )
      void loadData()
    } catch (err) {
      showToast(false, err instanceof Error ? err.message : "Lỗi kết nối")
    } finally {
      setRemindingKey(null)
    }
  }

  const handleRevoke = async (r: DistRecipientDetail) => {
    setRevokingId(r.id)
    try {
      const res = await authFetch(`/api/documents/distribute/recipient/${r.id}`, {
        method: "DELETE",
      })
      const json = (await res.json()) as { ok?: boolean; error?: string }
      if (!res.ok) {
        showToast(false, json.error || "Không thể thu hồi phân phối")
        return
      }
      showToast(true, `Đã thu hồi phân phối của ${r.full_name}.`)
      void loadData()
    } catch (err) {
      showToast(false, err instanceof Error ? err.message : "Lỗi kết nối")
    } finally {
      setRevokingId(null)
    }
  }

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-400">
        <Loader2 size={16} className="animate-spin" />
        Đang tải dữ liệu phân phối...
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {toast && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-bold ${
            toast.ok
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {toast.msg}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
          {error}
        </div>
      )}

      {/* KPI Cards + FilterBar (chỉ hiển thị ở chế độ Tab tổng hợp) */}
      {!docId && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-brand-200 bg-brand-50 p-3.5 text-brand-900">
              <p className="text-[11px] font-bold uppercase tracking-wide opacity-70">Tổng lượt phân phối</p>
              <p className="mt-1 text-2xl font-extrabold">{stats.total}</p>
              <p className="text-[11px] opacity-70">{stats.docs} văn bản đã phân phối</p>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-emerald-900">
              <p className="text-[11px] font-bold uppercase tracking-wide opacity-70">Đã xem</p>
              <p className="mt-1 text-2xl font-extrabold">{stats.viewed}</p>
              <p className="text-[11px] opacity-70">
                {stats.total > 0 ? `${Math.round((stats.viewed / stats.total) * 100)}% đã mở xem` : "—"}
              </p>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-amber-900">
              <p className="text-[11px] font-bold uppercase tracking-wide opacity-70">Chưa xem</p>
              <p className="mt-1 text-2xl font-extrabold">{stats.unviewed}</p>
              <p className="text-[11px] opacity-70">Cần theo dõi / nhắc nhở</p>
            </div>
            <div className="rounded-xl border border-sky-200 bg-sky-50 p-3.5 text-sky-900">
              <p className="text-[11px] font-bold uppercase tracking-wide opacity-70">Đã tải xuống</p>
              <p className="mt-1 text-2xl font-extrabold">{stats.downloaded}</p>
              <p className="text-[11px] opacity-70">
                {stats.total > 0 ? `${Math.round((stats.downloaded / stats.total) * 100)}% đã tải file` : "—"}
              </p>
            </div>
          </div>

          <FilterBar activeCount={[search, filterDept, filterRole, filterStatus, onlyMine ? "mine" : ""].filter(Boolean).length}>
            <div className="flex w-full flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setOnlyMine((v) => !v)}
                title="Lọc trong bảng này: chỉ giữ các mục có bạn trong danh sách người nhận"
                className={`rounded-xl border px-3 py-2 text-xs font-bold transition-all ${
                  onlyMine
                    ? "border-brand-700 bg-brand-700 text-white shadow-xs"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                Chỉ lượt giao cho tôi
              </button>
              <Link
                href="/dashboard/iso/kho"
                title="Xem MỌI tài liệu ISO, hồ sơ, phiếu hệ thống và văn bản được phân phối cho bạn ở cùng một nơi"
                className="rounded-xl border border-brand-200 bg-brand-50 px-3 py-2 text-xs font-bold text-brand-800 hover:bg-brand-100"
              >
                Được phân phối cho tôi →
              </Link>
              <div className="relative min-w-[200px] flex-1">
                <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm số/tên văn bản hoặc tên người nhận..."
                  className="w-full rounded-xl border border-slate-300 py-2 pl-8 pr-3 text-sm outline-none focus:border-brand-500"
                />
              </div>
              <select
                value={filterDept}
                onChange={(e) => setFilterDept(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500"
              >
                <option value="">Tất cả phòng ban</option>
                {deptFilterOptions.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
              <select
                value={filterRole}
                onChange={(e) => setFilterRole(e.target.value as VanBanDistRole | "")}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500"
              >
                <option value="">Tất cả vai trò</option>
                {VAN_BAN_DIST_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {VAN_BAN_DIST_ROLE_LABEL[r]}
                  </option>
                ))}
              </select>
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value as "" | "unviewed" | "viewed" | "downloaded")}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500"
              >
                <option value="">Tất cả trạng thái</option>
                <option value="unviewed">Chưa xem</option>
                <option value="viewed">Đã xem</option>
                <option value="downloaded">Đã tải xuống</option>
              </select>
              {(search || filterDept || filterRole || filterStatus || onlyMine) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("")
                    setFilterDept("")
                    setFilterRole("")
                    setFilterStatus("")
                    setOnlyMine(false)
                  }}
                  className="rounded-xl px-3 py-2 text-xs font-bold text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                >
                  Xóa lọc
                </button>
              )}
              <button
                type="button"
                onClick={() => void loadData()}
                className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
                title="Làm mới"
              >
                <RefreshCw size={13} />
                Làm mới
              </button>
            </div>
          </FilterBar>
        </>
      )}

      {/* Danh sách theo văn bản */}
      {filteredGroups.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-slate-400">
          <Share2 size={32} className="mx-auto mb-2.5 opacity-30" />
          <p className="text-sm font-medium">
            {docId ? "Văn bản này chưa được phân phối cho ai." : "Chưa có dữ liệu phân phối phù hợp."}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredGroups.map((g) => {
            const isExpanded = !!docId || expandedIds.has(g.docId)
            const canManageGroup = canDistribute || !!g.canManage
            const viewedCount = g.recipients.filter((r) => !!r.first_viewed_at).length
            const unviewedRecs = g.recipients.filter((r) => !r.first_viewed_at)
            const downloadedCount = g.recipients.filter((r) => !!r.first_downloaded_at).length
            const bulkKey = `doc:${g.docId}`

            return (
              <div
                key={g.docId}
                className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs"
              >
                {/* Header văn bản */}
                <div className="flex flex-wrap items-center gap-2.5 px-4 py-3 hover:bg-slate-50/70">
                  {!docId && (
                    <button
                      type="button"
                      onClick={() => toggleExpand(g.docId)}
                      className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                    </button>
                  )}

                  <div
                    className="min-w-0 flex-1 cursor-pointer"
                    onClick={() => !docId && toggleExpand(g.docId)}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      {!docId && <DocCodePill code={g.ma_van_ban} />}
                      {!docId ? (
                        <Link
                          href={`/dashboard/documents/${g.docId}`}
                          onClick={(e) => e.stopPropagation()}
                          className="truncate text-sm font-bold text-slate-800 hover:text-brand-700"
                        >
                          {g.ten_van_ban}
                        </Link>
                      ) : (
                        <span className="text-xs font-bold text-slate-600">
                          Theo dõi tiếp nhận ({g.recipients.length} người nhận)
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Chỉ số nhanh */}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 font-bold text-slate-600">
                      <Users size={11} />
                      {g.recipients.length}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-bold text-emerald-700">
                      <Eye size={11} />
                      {viewedCount} đã xem
                    </span>
                    {unviewedRecs.length > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 font-bold text-amber-700">
                        <Clock size={11} />
                        {unviewedRecs.length} chưa xem
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 font-bold text-sky-700">
                      <Download size={11} />
                      {downloadedCount} đã tải
                    </span>

                    {canManageGroup && unviewedRecs.length > 0 && (
                      <button
                        type="button"
                        disabled={remindingKey === bulkKey}
                        onClick={() =>
                          void handleRemind(
                            unviewedRecs.map((r) => r.id),
                            bulkKey,
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800 transition-all hover:bg-amber-100 disabled:opacity-50"
                        title="Gửi nhắc nhở tới tất cả người chưa xem văn bản này"
                      >
                        {remindingKey === bulkKey ? (
                          <Loader2 size={11} className="animate-spin" />
                        ) : (
                          <BellRing size={11} />
                        )}
                        Nhắc chưa xem ({unviewedRecs.length})
                      </button>
                    )}

                    {canManageGroup && onOpenDistribute && g.trang_thai === "da_phe_duyet" && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenDistribute({
                            id: g.docId,
                            ma_van_ban: g.ma_van_ban,
                            ten_van_ban: g.ten_van_ban,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-brand-700 px-2.5 py-1 text-[11px] font-bold text-white transition-all hover:bg-brand-800"
                      >
                        <Share2 size={11} />
                        Phân phối thêm
                      </button>
                    )}
                  </div>
                </div>

                {/* Bảng chi tiết người nhận */}
                {isExpanded && (
                  <div className="overflow-x-auto border-t border-slate-100">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50/90 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="px-4 py-2.5">Nhân sự & Phòng ban</th>
                          <th className="px-3 py-2.5">Vai trò</th>
                          <th className="px-3 py-2.5">Ngày giao / Hạn</th>
                          <th className="px-3 py-2.5">Trạng thái xem</th>
                          <th className="px-3 py-2.5">Đã tải xuống</th>
                          <th className="px-3 py-2.5 text-right">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {g.recipients.map((r) => {
                          const overdue = isOverdue(r.han_xu_ly, r.first_viewed_at)
                          const canRevoke =
                            canManageGroup && (isAdmin || (!r.first_viewed_at && !r.first_downloaded_at))
                          return (
                            <tr key={r.id} className="hover:bg-slate-50/50">
                              <td className="px-4 py-2.5">
                                <p className="font-bold text-slate-800">{r.full_name}</p>
                                <p className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500">
                                  <Building2 size={10} />
                                  {r.department || "—"}
                                  {r.distributed_by_name && (
                                    <span className="text-slate-400"> · Giao bởi {r.distributed_by_name}</span>
                                  )}
                                </p>
                                {r.batch_ghi_chu && (
                                  <p className="mt-0.5 text-[11px] italic text-slate-500">
                                    “{r.batch_ghi_chu}”
                                  </p>
                                )}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5">
                                <span
                                  className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${VAN_BAN_DIST_ROLE_BADGE[r.vai_tro]}`}
                                >
                                  {VAN_BAN_DIST_ROLE_LABEL[r.vai_tro]}
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                                <div>{fmtDateTime(r.created_at)}</div>
                                {r.han_xu_ly && (
                                  <div
                                    className={`mt-0.5 inline-flex items-center gap-1 text-[11px] font-bold ${
                                      overdue ? "text-rose-600" : "text-slate-500"
                                    }`}
                                  >
                                    <Calendar size={10} />
                                    Hạn: {fmtDateOnly(r.han_xu_ly)}
                                    {overdue && " (Quá hạn)"}
                                  </div>
                                )}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5">
                                {r.first_viewed_at ? (
                                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                                    <CheckCircle2 size={12} />
                                    {fmtDateTime(r.first_viewed_at)}
                                  </span>
                                ) : (
                                  <div>
                                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                                      <Clock size={10} />
                                      Chưa xem
                                    </span>
                                    {r.remind_count > 0 && (
                                      <p className="mt-0.5 text-[10.5px] text-slate-400">
                                        Đã nhắc {r.remind_count} lần
                                        {r.last_reminded_at ? ` · ${fmtDateTime(r.last_reminded_at)}` : ""}
                                      </p>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5">
                                {r.first_downloaded_at ? (
                                  <span className="inline-flex items-center gap-1 font-semibold text-sky-700">
                                    <Download size={12} />
                                    {fmtDateTime(r.first_downloaded_at)}
                                  </span>
                                ) : (
                                  <span className="text-slate-300">—</span>
                                )}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  {canManageGroup && !r.first_viewed_at && (
                                    <button
                                      type="button"
                                      disabled={remindingKey === r.id}
                                      onClick={() => void handleRemind([r.id], r.id)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                                      title="Gửi thông báo nhắc nhở người nhận chưa xem"
                                    >
                                      {remindingKey === r.id ? (
                                        <Loader2 size={11} className="animate-spin" />
                                      ) : (
                                        <BellRing size={11} />
                                      )}
                                      Nhắc nhở
                                    </button>
                                  )}
                                  {canRevoke && (
                                    <button
                                      type="button"
                                      disabled={revokingId === r.id}
                                      onClick={() => void handleRevoke(r)}
                                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                                      title="Thu hồi phân phối"
                                    >
                                      {revokingId === r.id ? (
                                        <Loader2 size={12} className="animate-spin" />
                                      ) : (
                                        <Trash2 size={12} />
                                      )}
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
