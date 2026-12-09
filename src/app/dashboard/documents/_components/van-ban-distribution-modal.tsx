"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  Building2,
  Calendar,
  CheckCircle2,
  Loader2,
  Search,
  Share2,
  UserCheck,
  Users,
  X,
} from "lucide-react"
import { authFetch } from "@/lib/auth-fetch"
import { ModalShell } from "@/app/dashboard/_components/modal-shell"
import {
  VAN_BAN_DIST_ROLES,
  VAN_BAN_DIST_ROLE_BADGE,
  VAN_BAN_DIST_ROLE_LABEL,
  type DistDepartmentItem,
  type DistUserOption,
  type VanBanDistRole,
} from "@/lib/documents-distribution"

type SelectedEntry = {
  user: DistUserOption
  vaiTro: VanBanDistRole
}

type Props = {
  factoryId: string
  doc: {
    id: string
    ma_van_ban: string | null
    ten_van_ban: string
  }
  onClose: () => void
  onSuccess?: (info: { distributed: number; skipped: number }) => void
}

export function VanBanDistributionModal({ factoryId, doc, onClose, onSuccess }: Props) {
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [users, setUsers] = useState<DistUserOption[]>([])
  const [departments, setDepartments] = useState<DistDepartmentItem[]>([])

  const [deptFilter, setDeptFilter] = useState<string>("")
  const [search, setSearch] = useState("")
  const [defaultRole, setDefaultRole] = useState<VanBanDistRole>("xu_ly_chinh")
  const [selectedMap, setSelectedMap] = useState<Record<string, SelectedEntry>>({})
  const [hanXuLy, setHanXuLy] = useState("")
  const [ghiChu, setGhiChu] = useState("")

  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const qs = new URLSearchParams({ factoryId, docIds: doc.id })
      const res = await authFetch(`/api/documents/distribute?${qs.toString()}`)
      const json = (await res.json()) as {
        users?: DistUserOption[]
        departments?: DistDepartmentItem[]
        error?: string
      }
      if (!res.ok) {
        setLoadError(json.error || "Không tải được danh sách nhân sự")
        return
      }
      setUsers(json.users || [])
      setDepartments(json.departments || [])
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Lỗi kết nối")
    } finally {
      setLoading(false)
    }
  }, [factoryId, doc.id])

  useEffect(() => {
    void loadData()
  }, [loadData])

  // Danh sách phòng ban có nhân sự thực tế (ưu tiên bảng departments chuẩn)
  const deptOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const u of users) {
      const key = u.department || "Chưa gán phòng ban"
      counts.set(key, (counts.get(key) || 0) + 1)
    }
    const ordered: Array<{ key: string; code: string; name: string; count: number }> = []
    const seen = new Set<string>()
    for (const d of departments) {
      const count = counts.get(d.name) || 0
      if (count > 0) {
        ordered.push({ key: d.name, code: d.code, name: d.name, count })
        seen.add(d.name)
      }
    }
    for (const [k, count] of counts.entries()) {
      if (!seen.has(k)) {
        ordered.push({ key: k, code: k, name: k, count })
      }
    }
    return ordered
  }, [users, departments])

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase()
    return users.filter((u) => {
      const deptKey = u.department || "Chưa gán phòng ban"
      if (deptFilter && deptKey !== deptFilter) return false
      if (q) {
        return (
          u.full_name.toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q) ||
          u.department.toLowerCase().includes(q) ||
          u.department_code.toLowerCase().includes(q)
        )
      }
      return true
    })
  }, [users, deptFilter, search])

  const selectedList = useMemo(() => Object.values(selectedMap), [selectedMap])

  const toggleUser = (u: DistUserOption) => {
    if (u.alreadyReceived.includes(doc.id)) return
    setSelectedMap((prev) => {
      if (prev[u.id]) {
        const next = { ...prev }
        delete next[u.id]
        return next
      }
      return { ...prev, [u.id]: { user: u, vaiTro: defaultRole } }
    })
  }

  const updateRole = (uid: string, vaiTro: VanBanDistRole) => {
    setSelectedMap((prev) => {
      const cur = prev[uid]
      if (!cur) return prev
      return { ...prev, [uid]: { ...cur, vaiTro } }
    })
  }

  const removeSelected = (uid: string) => {
    setSelectedMap((prev) => {
      const next = { ...prev }
      delete next[uid]
      return next
    })
  }

  const selectAllFiltered = () => {
    setSelectedMap((prev) => {
      const next = { ...prev }
      for (const u of filteredUsers) {
        if (u.alreadyReceived.includes(doc.id)) continue
        if (!next[u.id]) {
          next[u.id] = { user: u, vaiTro: defaultRole }
        }
      }
      return next
    })
  }

  const handleSubmit = async () => {
    if (selectedList.length === 0) return
    setSending(true)
    setSendError(null)
    try {
      const res = await authFetch("/api/documents/distribute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          factoryId,
          docIds: [doc.id],
          recipients: selectedList.map((item) => ({
            userId: item.user.id,
            vaiTro: item.vaiTro,
          })),
          hanXuLy: hanXuLy || null,
          ghiChu: ghiChu.trim() || undefined,
        }),
      })
      const json = (await res.json()) as {
        ok?: boolean
        error?: string
        distributed?: number
        skipped?: number
      }
      if (!res.ok && !json.ok) {
        setSendError(json.error || "Phân phối thất bại")
        return
      }
      onSuccess?.({
        distributed: json.distributed ?? selectedList.length,
        skipped: json.skipped ?? 0,
      })
      onClose()
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "Lỗi kết nối")
    } finally {
      setSending(false)
    }
  }

  const eligibleInFilter = filteredUsers.filter((u) => !u.alreadyReceived.includes(doc.id)).length

  return (
    <ModalShell
      title="Phân phối văn bản"
      onClose={onClose}
      maxWidth="4xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-500">
            Đã chọn <strong className="text-slate-800">{selectedList.length}</strong> nhân sự
            {selectedList.length > 0 && (
              <>
                {" "}·{" "}
                {VAN_BAN_DIST_ROLES.map((r) => {
                  const c = selectedList.filter((s) => s.vaiTro === r).length
                  return c > 0 ? `${VAN_BAN_DIST_ROLE_LABEL[r]}: ${c}` : null
                })
                  .filter(Boolean)
                  .join(" · ")}
              </>
            )}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={sending}
              className="rounded-xl px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 transition-all"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={sending || selectedList.length === 0}
              className="inline-flex items-center gap-2 rounded-xl bg-brand-700 px-5 py-2 text-sm font-bold text-white shadow-xs transition-all hover:bg-brand-800 disabled:opacity-50"
            >
              {sending ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  Đang phân phối...
                </>
              ) : (
                <>
                  <Share2 size={14} />
                  Phân phối ({selectedList.length})
                </>
              )}
            </button>
          </div>
        </div>
      }
    >
      {/* Thông tin văn bản */}
      <div className="-mt-1 mb-3 rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2 text-xs">
        <span className="font-mono font-bold text-brand-700">{doc.ma_van_ban || "Không số"}</span>
        <span className="mx-1.5 text-slate-300">—</span>
        <span className="font-semibold text-slate-700">{doc.ten_van_ban}</span>
      </div>

      {loadError && (
        <div className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          {loadError}
        </div>
      )}
      {sendError && (
        <div className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          {sendError}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-slate-400">
          <Loader2 size={18} className="animate-spin" />
          <span className="text-sm">Đang tải phòng ban và nhân sự...</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
          {/* CỘT TRÁI: Lọc Phòng ban → Chọn nhân sự */}
          <div className="flex flex-col space-y-3 md:col-span-7">
            {/* Chọn vai trò mặc định khi tick */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-2.5">
              <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Vai trò mặc định khi chọn nhân sự
              </p>
              <div className="flex flex-wrap gap-1.5">
                {VAN_BAN_DIST_ROLES.map((r) => {
                  const active = defaultRole === r
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setDefaultRole(r)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-all ${
                        active
                          ? "bg-brand-700 text-white shadow-xs"
                          : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      {VAN_BAN_DIST_ROLE_LABEL[r]}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Bộ lọc phòng ban + Tìm nhân sự */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="relative">
                <Building2 size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <select
                  value={deptFilter}
                  onChange={(e) => setDeptFilter(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-8 pr-3 text-sm font-medium text-slate-700 outline-none focus:border-brand-500"
                >
                  <option value="">Tất cả phòng ban ({users.length})</option>
                  {deptOptions.map((d) => (
                    <option key={d.key} value={d.key}>
                      {d.code !== d.name ? `${d.code} — ${d.name}` : d.name} ({d.count})
                    </option>
                  ))}
                </select>
              </div>
              <div className="relative">
                <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm tên nhân sự..."
                  className="w-full rounded-xl border border-slate-300 py-2 pl-8 pr-3 text-sm outline-none focus:border-brand-500"
                />
              </div>
            </div>

            {/* Quick pills phòng ban */}
            {deptOptions.length > 0 && (
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setDeptFilter("")}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold transition-all ${
                    deptFilter === ""
                      ? "bg-slate-800 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  Tất cả
                </button>
                {deptOptions.map((d) => (
                  <button
                    key={d.key}
                    type="button"
                    onClick={() => setDeptFilter(deptFilter === d.key ? "" : d.key)}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold transition-all ${
                      deptFilter === d.key
                        ? "bg-brand-700 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                    title={d.name}
                  >
                    {d.code} ({d.count})
                  </button>
                ))}
              </div>
            )}

            {/* Thanh chọn nhanh */}
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span className="flex items-center gap-1">
                <Users size={12} />
                Hiển thị {filteredUsers.length} nhân sự ({eligibleInFilter} chưa nhận)
              </span>
              {eligibleInFilter > 0 && (
                <button
                  type="button"
                  onClick={selectAllFiltered}
                  className="font-bold text-brand-700 hover:underline"
                >
                  + Chọn tất cả đang lọc ({VAN_BAN_DIST_ROLE_LABEL[defaultRole]})
                </button>
              )}
            </div>

            {/* Danh sách nhân sự */}
            <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
              {filteredUsers.map((u) => {
                const already = u.alreadyReceived.includes(doc.id)
                const existingRole = u.alreadyReceivedRoles?.[doc.id]
                const chosen = selectedMap[u.id]
                return (
                  <label
                    key={u.id}
                    className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 transition-all ${
                      already
                        ? "cursor-default border-slate-100 bg-slate-50/90 opacity-65"
                        : chosen
                          ? "cursor-pointer border-brand-400 bg-brand-50/70"
                          : "cursor-pointer border-slate-200 hover:border-brand-300 hover:bg-slate-50"
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={already}
                      checked={!!chosen}
                      onChange={() => toggleUser(u)}
                      className="h-4 w-4 rounded accent-brand-700"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-slate-800">{u.full_name}</p>
                      <p className="truncate text-[11px] text-slate-500">
                        {u.department || "Chưa gán phòng ban"}
                        {u.department_code && u.department_code !== u.department ? ` (${u.department_code})` : ""}
                      </p>
                    </div>
                    {already ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10.5px] font-bold text-emerald-800 shrink-0">
                        <CheckCircle2 size={10} />
                        Đã nhận{existingRole ? ` · ${VAN_BAN_DIST_ROLE_LABEL[existingRole]}` : ""}
                      </span>
                    ) : chosen ? (
                      <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold shrink-0 ${VAN_BAN_DIST_ROLE_BADGE[chosen.vaiTro]}`}>
                        {VAN_BAN_DIST_ROLE_LABEL[chosen.vaiTro]}
                      </span>
                    ) : null}
                  </label>
                )
              })}
              {filteredUsers.length === 0 && (
                <p className="py-8 text-center text-sm text-slate-400">
                  Không tìm thấy nhân sự phù hợp
                </p>
              )}
            </div>
          </div>

          {/* CỘT PHẢI: Danh sách đã chọn + Gán vai trò từng người + Hạn xử lý & Ghi chú */}
          <div className="flex flex-col space-y-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-3 md:col-span-5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-slate-700">
                <UserCheck size={14} className="text-brand-700" />
                Danh sách phân công ({selectedList.length})
              </span>
              {selectedList.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedMap({})}
                  className="text-[11px] font-bold text-rose-600 hover:underline"
                >
                  Xóa hết
                </button>
              )}
            </div>

            <div className="max-h-56 flex-1 space-y-2 overflow-y-auto pr-0.5">
              {selectedList.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-white/80 px-3 py-8 text-center text-xs text-slate-400">
                  Chọn phòng ban và tích chọn nhân sự bên trái để gán vai trò phân phối.
                </div>
              ) : (
                selectedList.map(({ user: u, vaiTro }) => (
                  <div
                    key={u.id}
                    className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-slate-800">{u.full_name}</p>
                        <p className="truncate text-[11px] text-slate-500">
                          {u.department || "Chưa gán phòng ban"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeSelected(u.id)}
                        className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        title="Bỏ chọn"
                      >
                        <X size={13} />
                      </button>
                    </div>
                    <div className="mt-2">
                      <select
                        value={vaiTro}
                        onChange={(e) => updateRole(u.id, e.target.value as VanBanDistRole)}
                        className={`w-full rounded-lg px-2 py-1 text-xs font-bold outline-none ${VAN_BAN_DIST_ROLE_BADGE[vaiTro]}`}
                      >
                        {VAN_BAN_DIST_ROLES.map((r) => (
                          <option key={r} value={r} className="bg-white text-slate-800">
                            {VAN_BAN_DIST_ROLE_LABEL[r]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Hạn xử lý (tùy chọn) */}
            <div>
              <label className="mb-1 flex items-center gap-1 text-xs font-bold text-slate-600">
                <Calendar size={12} className="text-slate-400" />
                Hạn xử lý (tùy chọn)
              </label>
              <input
                type="date"
                value={hanXuLy}
                onChange={(e) => setHanXuLy(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm outline-none focus:border-brand-500"
              />
            </div>

            {/* Ghi chú / Bút phê */}
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">
                Ghi chú / Yêu cầu kèm theo (tùy chọn)
              </label>
              <textarea
                rows={2}
                value={ghiChu}
                onChange={(e) => setGhiChu(e.target.value)}
                placeholder="VD: Đề nghị triển khai theo đúng tiến độ..."
                className="w-full resize-none rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500"
              />
            </div>
          </div>
        </div>
      )}
    </ModalShell>
  )
}
