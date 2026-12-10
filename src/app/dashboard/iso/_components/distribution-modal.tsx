"use client"

import { useState, useEffect, useCallback, useMemo } from "react"
import {
  Send,
  ChevronRight,
  ChevronLeft,
  Search,
  AlertTriangle,
  CheckCircle2,
  Building2,
  Calendar,
  Loader2,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react"
import { supabase } from "@/lib/supabase"
import { authFetch } from "@/lib/auth-fetch"
import type { IsoDocument } from "./iso-types"
import { ModalShell } from "../../_components/modal-shell"
import {
  ISO_DIST_ROLES,
  ISO_DIST_ROLE_BADGE,
  ISO_DIST_ROLE_LABEL,
  type IsoDistDepartmentItem,
  type IsoDistItemType,
  type IsoDistRole,
  type IsoDistUserOption,
} from "@/lib/iso-distribution"

type Props = {
  factoryId: string
  userId?: string
  initialDocIds?: string[]
  itemType?: IsoDistItemType
  formTitle?: string
  formCode?: string
  onClose: () => void
  onSuccess?: (distributed: number, skipped: number) => void
}

export function DistributionModal({
  factoryId,
  initialDocIds,
  itemType = "document",
  formTitle,
  formCode,
  onClose,
  onSuccess,
}: Props) {
  const hasInitial = (initialDocIds?.length ?? 0) > 0
  const isDocMultiPicker = itemType === "document" && !hasInitial
  const [step, setStep] = useState<1 | 2>(isDocMultiPicker ? 1 : 2)

  // Bước 1 (chọn nhiều tài liệu ISO khi bấm từ nút Header)
  const [docs, setDocs] = useState<IsoDocument[]>([])
  const [loadingDocs, setLoadingDocs] = useState(isDocMultiPicker)
  const [docFilterLoai, setDocFilterLoai] = useState<string[]>([])
  const [docSearch, setDocSearch] = useState("")
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>(initialDocIds || [])

  // Bước 2 (chuẩn eOffice: Phòng ban → Nhân sự → Vai trò + Hạn xử lý)
  const [users, setUsers] = useState<IsoDistUserOption[]>([])
  const [departments, setDepartments] = useState<IsoDistDepartmentItem[]>([])
  const [loadingRecipients, setLoadingRecipients] = useState(false)
  const [recipientsError, setRecipientsError] = useState<string | null>(null)

  const [selectedDept, setSelectedDept] = useState("")
  const [userSearch, setUserSearch] = useState("")
  const [defaultRole, setDefaultRole] = useState<IsoDistRole>("xu_ly_chinh")
  const [assignments, setAssignments] = useState<Record<string, IsoDistRole>>({})
  const [hanXuLy, setHanXuLy] = useState("")
  const [ghiChu, setGhiChu] = useState("")

  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveSuccess, setSaveSuccess] = useState(false)
  const [result, setResult] = useState<{ distributed: number; skipped: number } | null>(null)

  useEffect(() => {
    if (!isDocMultiPicker) {
      setLoadingDocs(false)
      return
    }
    const loadDocs = async () => {
      setLoadingDocs(true)
      const { data } = await supabase
        .from("iso_documents")
        .select("id, ma_tai_lieu, ten_tai_lieu, loai_tai_lieu, trang_thai, ngay_hieu_luc, lan_ban_hanh")
        .eq("factory_id", factoryId)
        .eq("trang_thai", "co_hieu_luc")
        .order("ma_tai_lieu")
      setDocs((data as IsoDocument[]) || [])
      setLoadingDocs(false)
    }
    void loadDocs()
  }, [factoryId, isDocMultiPicker])

  const loadRecipients = useCallback(async () => {
    if (selectedDocIds.length === 0) return
    setLoadingRecipients(true)
    setRecipientsError(null)
    try {
      const params = new URLSearchParams({
        factoryId,
        docIds: selectedDocIds.join(","),
        itemType,
      })
      const res = await authFetch(`/api/iso/distribute?${params.toString()}`)
      const json = (await res.json()) as {
        users?: IsoDistUserOption[]
        departments?: IsoDistDepartmentItem[]
        error?: string
      }
      if (!res.ok) {
        setRecipientsError(json.error || "Lỗi tải danh sách nhân sự")
        setUsers([])
        setDepartments([])
        return
      }
      setDepartments(json.departments || [])
      setUsers(json.users || [])
    } catch (err) {
      setRecipientsError(err instanceof Error ? err.message : "Lỗi kết nối")
      setUsers([])
      setDepartments([])
    } finally {
      setLoadingRecipients(false)
    }
  }, [factoryId, selectedDocIds, itemType])

  useEffect(() => {
    if (step === 2) void loadRecipients()
  }, [step, loadRecipients])

  const allLoaiTl = [...new Set(docs.map((d) => d.loai_tai_lieu).filter(Boolean))]
  const filteredDocs = docs.filter((d) => {
    if (docFilterLoai.length > 0 && !docFilterLoai.includes(d.loai_tai_lieu || "")) return false
    if (docSearch && !`${d.ma_tai_lieu} ${d.ten_tai_lieu}`.toLowerCase().includes(docSearch.toLowerCase())) return false
    return true
  })

  const deptOptions = useMemo(() => {
    const map = new Map<string, { code: string; name: string; count: number }>()
    for (const d of departments) {
      map.set(d.name, { code: d.code, name: d.name, count: 0 })
    }
    for (const u of users) {
      const key = u.department || "Khác"
      const cur = map.get(key)
      if (cur) cur.count++
      else map.set(key, { code: u.department_code || key, name: key, count: 1 })
    }
    return Array.from(map.values())
      .filter((d) => d.count > 0)
      .sort((a, b) => a.name.localeCompare(b.name, "vi"))
  }, [departments, users])

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase()
    return users.filter((u) => {
      if (selectedDept && (u.department || "Khác") !== selectedDept) return false
      if (q) {
        const hay = `${u.full_name} ${u.username} ${u.department} ${u.department_code}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [users, selectedDept, userSearch])

  const isAlreadyReceivedAll = (u: IsoDistUserOption) =>
    selectedDocIds.length > 0 && selectedDocIds.every((id) => u.alreadyReceived.includes(id))

  const selectedEntries = useMemo(() => {
    const userById = new Map(users.map((u) => [u.id, u]))
    return Object.entries(assignments)
      .map(([uid, vaiTro]) => ({ user: userById.get(uid), vaiTro, uid }))
      .filter((x): x is { user: IsoDistUserOption; vaiTro: IsoDistRole; uid: string } => !!x.user)
  }, [assignments, users])

  const toggleUser = (u: IsoDistUserOption) => {
    if (isAlreadyReceivedAll(u)) return
    setAssignments((prev) => {
      const next = { ...prev }
      if (next[u.id]) delete next[u.id]
      else next[u.id] = defaultRole
      return next
    })
  }

  const updateUserRole = (uid: string, vaiTro: IsoDistRole) => {
    setAssignments((prev) => ({ ...prev, [uid]: vaiTro }))
  }

  const addAllInCurrentDept = () => {
    setAssignments((prev) => {
      const next = { ...prev }
      for (const u of filteredUsers) {
        if (!isAlreadyReceivedAll(u) && !next[u.id]) {
          next[u.id] = defaultRole
        }
      }
      return next
    })
  }

  const handleSubmit = async () => {
    if (selectedDocIds.length === 0 || selectedEntries.length === 0) return
    setSaving(true)
    setSaveError(null)
    try {
      const res = await authFetch("/api/iso/distribute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          factoryId,
          docIds: selectedDocIds,
          itemType,
          recipients: selectedEntries.map((e) => ({ userId: e.uid, vaiTro: e.vaiTro })),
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
        setSaveError(json.error || "Phân phối thất bại")
        return
      }
      const dist = json.distributed || 0
      const skip = json.skipped || 0
      setResult({ distributed: dist, skipped: skip })
      setSaveSuccess(true)
      onSuccess?.(dist, skip)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Lỗi kết nối")
    } finally {
      setSaving(false)
    }
  }

  const itemNoun = itemType === "form" ? "hồ sơ" : itemType === "system" ? "phiếu hệ thống" : "tài liệu"
  const modalTitle =
    itemType === "form"
      ? "Phân phối hồ sơ thực hiện ISO"
      : itemType === "system"
        ? "Chia sẻ / Phân phối tài liệu hệ thống"
        : "Phân phối tài liệu ISO"

  const modalFooter = !saveSuccess ? (
    <div className="flex w-full items-center justify-between gap-2">
      <div className="text-xs text-slate-500">
        {step === 1
          ? `${selectedDocIds.length} tài liệu đã chọn`
          : `Đã chọn ${selectedEntries.length} nhân sự`}
      </div>
      <div className="flex gap-2">
        {step === 2 && isDocMultiPicker && (
          <button
            type="button"
            onClick={() => setStep(1)}
            className="flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100"
          >
            <ChevronLeft size={14} />
            Quay lại
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          className="rounded-xl px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100"
        >
          Hủy
        </button>
        {step === 1 && (
          <button
            type="button"
            onClick={() => setStep(2)}
            disabled={selectedDocIds.length === 0}
            className="flex items-center gap-1.5 rounded-xl bg-brand-700 px-5 py-2 text-sm font-bold text-white hover:bg-brand-800 disabled:bg-slate-200 disabled:text-slate-400"
          >
            Tiếp theo
            <ChevronRight size={14} />
          </button>
        )}
        {step === 2 && (
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={saving || selectedEntries.length === 0}
            className="flex items-center gap-1.5 rounded-xl bg-brand-700 px-5 py-2 text-sm font-bold text-white shadow-sm hover:bg-brand-800 disabled:bg-slate-200 disabled:text-slate-400"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
            {saving ? "Đang gửi..." : `Xác nhận phân phối (${selectedEntries.length})`}
          </button>
        )}
      </div>
    </div>
  ) : undefined

  return (
    <ModalShell title={modalTitle} onClose={onClose} maxWidth="2xl" footer={modalFooter}>
      {!saveSuccess && (
        <div className="mb-3 rounded-xl border border-brand-200 bg-brand-50/70 px-3.5 py-2 text-xs text-brand-900">
          {formTitle ? (
            <>
              {formCode && <span className="mr-1.5 font-mono font-bold text-brand-700">{formCode}</span>}
              <span className="font-semibold">{formTitle}</span>
            </>
          ) : (
            <span className="font-semibold">
              {isDocMultiPicker
                ? `Bước ${step}/2 — ${step === 1 ? "Chọn tài liệu ISO có hiệu lực" : `Chọn phòng ban, nhân sự & vai trò (${selectedDocIds.length} tài liệu)`}`
                : `Chọn phòng ban → nhân sự và gán vai trò xử lý cho ${selectedDocIds.length} ${itemNoun}`}
            </span>
          )}
        </div>
      )}

      {saveSuccess && result && (
        <div className="flex flex-col items-center gap-4 py-8">
          <CheckCircle2 size={48} className="text-brand-500" />
          <div className="text-center">
            <p className="text-base font-bold text-slate-800">Đã phân phối thành công!</p>
            <p className="mt-1 text-sm text-slate-500">
              Đã gửi cho <span className="font-bold text-brand-700">{result.distributed}</span> lượt nhận
              {result.skipped > 0 && <>, bỏ qua {result.skipped} người đã nhận trước đó</>}.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-brand-700 px-5 py-2 text-sm font-bold text-white hover:bg-brand-800"
          >
            Đóng
          </button>
        </div>
      )}

      {/* Bước 1: Chọn tài liệu ISO */}
      {!saveSuccess && step === 1 && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {allLoaiTl.map((loai) => (
              <button
                key={loai}
                type="button"
                onClick={() =>
                  setDocFilterLoai((prev) =>
                    prev.includes(loai!) ? prev.filter((x) => x !== loai) : [...prev, loai!],
                  )
                }
                className={
                  "rounded-full border px-3 py-1 text-xs font-bold transition-all " +
                  (docFilterLoai.includes(loai!)
                    ? "border-brand-700 bg-brand-700 text-white"
                    : "border-slate-300 bg-white text-slate-600 hover:border-brand-400")
                }
              >
                {loai}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={docSearch}
              onChange={(e) => setDocSearch(e.target.value)}
              placeholder="Tìm mã hoặc tên tài liệu..."
              className="w-full rounded-xl border border-slate-300 py-2 pl-8 pr-3 text-sm outline-none focus:border-brand-500"
            />
          </div>

          {loadingDocs ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400">
              <Loader2 size={15} className="animate-spin" /> Đang tải tài liệu...
            </div>
          ) : filteredDocs.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-400">Không có tài liệu hiệu lực nào</p>
          ) : (
            <div className="max-h-80 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2">
              <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={filteredDocs.length > 0 && filteredDocs.every((d) => selectedDocIds.includes(d.id))}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setSelectedDocIds((prev) => [...new Set([...prev, ...filteredDocs.map((d) => d.id)])])
                    } else {
                      const set = new Set(filteredDocs.map((d) => d.id))
                      setSelectedDocIds((prev) => prev.filter((id) => !set.has(id)))
                    }
                  }}
                  className="accent-brand-600"
                />
                <span className="text-xs font-bold text-slate-500">Chọn tất cả ({filteredDocs.length})</span>
              </label>
              {filteredDocs.map((doc) => (
                <label key={doc.id} className="flex cursor-pointer items-start gap-2 rounded-lg px-2.5 py-1.5 hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={selectedDocIds.includes(doc.id)}
                    onChange={(e) =>
                      setSelectedDocIds((prev) =>
                        e.target.checked ? [...prev, doc.id] : prev.filter((id) => id !== doc.id),
                      )
                    }
                    className="mt-0.5 accent-brand-600"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-slate-800">{doc.ma_tai_lieu}</p>
                    <p className="truncate text-xs text-slate-500">{doc.ten_tai_lieu}</p>
                  </div>
                </label>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Bước 2: Chọn phòng ban -> nhân sự -> vai trò chuẩn eOffice */}
      {!saveSuccess && step === 2 && (
        <div className="space-y-4">
          {recipientsError && (
            <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              <AlertTriangle size={14} className="shrink-0" />
              <span>{recipientsError}</span>
            </div>
          )}
          {saveError && (
            <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              <AlertTriangle size={14} className="shrink-0" />
              <span>{saveError}</span>
            </div>
          )}

          {loadingRecipients ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400">
              <Loader2 size={16} className="animate-spin" /> Đang tải danh sách phòng ban & nhân sự...
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 flex items-center gap-1 text-xs font-bold text-slate-600">
                    <Building2 size={12} /> Lọc theo phòng ban
                  </label>
                  <select
                    value={selectedDept}
                    onChange={(e) => setSelectedDept(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500"
                  >
                    <option value="">Tất cả phòng ban ({users.length} nhân sự)</option>
                    {deptOptions.map((d) => (
                      <option key={d.name} value={d.name}>
                        {d.name} ({d.count})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-600">Vai trò mặc định khi chọn</label>
                  <select
                    value={defaultRole}
                    onChange={(e) => setDefaultRole(e.target.value as IsoDistRole)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500"
                  >
                    {ISO_DIST_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ISO_DIST_ROLE_LABEL[r]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Tìm tên nhân sự, username hoặc mã phòng ban..."
                    className="w-full rounded-xl border border-slate-300 py-2 pl-8 pr-3 text-sm outline-none focus:border-brand-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={addAllInCurrentDept}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
                >
                  <UserPlus size={13} /> Chọn cả nhóm
                </button>
              </div>

              <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                {filteredUsers.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-400">Không tìm thấy nhân sự phù hợp</p>
                ) : (
                  filteredUsers.map((u) => {
                    const already = isAlreadyReceivedAll(u)
                    const checked = !!assignments[u.id]
                    const existingRole =
                      selectedDocIds.length === 1 ? u.alreadyReceivedRoles[selectedDocIds[0]] : undefined
                    return (
                      <label
                        key={u.id}
                        className={`flex items-center justify-between gap-2 px-3 py-2 text-sm transition-colors ${
                          already
                            ? "cursor-not-allowed bg-slate-50/80 opacity-65"
                            : checked
                              ? "cursor-pointer bg-brand-50/70"
                              : "cursor-pointer hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked || already}
                            disabled={already}
                            onChange={() => toggleUser(u)}
                            className="h-4 w-4 rounded accent-brand-700"
                          />
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-slate-800">{u.full_name}</p>
                            <p className="truncate text-[11px] text-slate-500">
                              {u.department || "Chưa gắn phòng ban"}
                              {u.username ? ` · ${u.username}` : ""}
                            </p>
                          </div>
                        </div>
                        {already ? (
                          <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-bold text-emerald-700">
                            Đã phân phối{existingRole ? ` · ${ISO_DIST_ROLE_LABEL[existingRole]}` : ""}
                          </span>
                        ) : checked ? (
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold ${ISO_DIST_ROLE_BADGE[assignments[u.id]]}`}
                          >
                            {ISO_DIST_ROLE_LABEL[assignments[u.id]]}
                          </span>
                        ) : null}
                      </label>
                    )
                  })
                )}
              </div>

              {selectedEntries.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                      <Users size={13} className="text-brand-700" />
                      Danh sách người nhận & vai trò ({selectedEntries.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setAssignments({})}
                      className="text-[11px] font-bold text-slate-400 hover:text-rose-600"
                    >
                      Bỏ chọn tất cả
                    </button>
                  </div>
                  <div className="max-h-40 space-y-1.5 overflow-y-auto">
                    {selectedEntries.map(({ user: u, vaiTro, uid }) => (
                      <div
                        key={uid}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-bold text-slate-800">{u.full_name}</p>
                          <p className="truncate text-[10.5px] text-slate-500">{u.department || "—"}</p>
                        </div>
                        <select
                          value={vaiTro}
                          onChange={(e) => updateUserRole(uid, e.target.value as IsoDistRole)}
                          className={`rounded-lg px-2 py-1 text-xs font-bold outline-none ${ISO_DIST_ROLE_BADGE[vaiTro]}`}
                        >
                          {ISO_DIST_ROLES.map((r) => (
                            <option key={r} value={r} className="bg-white text-slate-800">
                              {ISO_DIST_ROLE_LABEL[r]}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            setAssignments((prev) => {
                              const next = { ...prev }
                              delete next[uid]
                              return next
                            })
                          }
                          className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          title="Xóa khỏi danh sách"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 flex items-center gap-1 text-xs font-bold text-slate-600">
                    <Calendar size={12} /> Hạn xử lý (tùy chọn)
                  </label>
                  <input
                    type="date"
                    value={hanXuLy}
                    onChange={(e) => setHanXuLy(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-600">Ghi chú / Chỉ đạo (tùy chọn)</label>
                  <input
                    value={ghiChu}
                    onChange={(e) => setGhiChu(e.target.value)}
                    placeholder="VD: Triển khai áp dụng theo quy trình..."
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500"
                  />
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </ModalShell>
  )
}
