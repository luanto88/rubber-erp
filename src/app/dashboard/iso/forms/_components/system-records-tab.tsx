"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import {
  AlertTriangle,
  Archive,
  Calendar,
  Download,
  Eye,
  FileSignature,
  FolderOpen,
  Loader2,
  RefreshCw,
  Search,
  Share2,
  X,
} from "lucide-react"
import { FilterBar } from "@/app/dashboard/_components/filter-bar"
import { FilterMultiSelect } from "@/app/dashboard/_components/filter-multi-select"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { DocCodePill } from "@/app/dashboard/_components/doc-ui/doc-code-pill"
import { IconAction, IconActionGroup } from "@/app/dashboard/_components/doc-ui/icon-action"
import { fetchSecureUrl, openSecureFile } from "@/app/dashboard/_components/secure-file-open"
import {
  GENERATED_SOURCE_LABEL,
  GENERATED_STATUS_LABEL,
  GENERATED_STATUS_TONE,
  formatIsoDayVN,
  generatedFileBaseName,
  type GeneratedRecordModun,
  type GeneratedRecordStatus,
  type GeneratedRecordView,
} from "@/lib/iso/generated-record-types"

export type SystemRecordRowWithPerm = GeneratedRecordView & {
  can_distribute?: boolean
}

export type SystemRecordsInitialFilters = {
  ma?: string
  pb?: string
  status?: string
  modun?: string
  q?: string
  nonce?: number
}

type Props = {
  rows: SystemRecordRowWithPerm[]
  loading: boolean
  error: string | null
  fromDate: string
  toDate: string
  onFromDateChange: (v: string) => void
  onToDateChange: (v: string) => void
  onRefresh: () => void
  viewerDeptCode: string | null
  onDistribute: (row: SystemRecordRowWithPerm) => void
  initialFilters?: SystemRecordsInitialFilters | null
}

function isoDay(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

function presetRange(key: "this_month" | "last_month" | "this_quarter" | "this_year"): { from: string; to: string } {
  const now = new Date()
  const y = now.getFullYear()
  const m = now.getMonth()
  if (key === "this_month") {
    return { from: isoDay(new Date(y, m, 1)), to: isoDay(new Date(y, m + 1, 0)) }
  }
  if (key === "last_month") {
    return { from: isoDay(new Date(y, m - 1, 1)), to: isoDay(new Date(y, m, 0)) }
  }
  if (key === "this_quarter") {
    const qStart = Math.floor(m / 3) * 3
    return { from: isoDay(new Date(y, qStart, 1)), to: isoDay(new Date(y, qStart + 3, 0)) }
  }
  return { from: `${y}-01-01`, to: `${y}-12-31` }
}

export function SystemRecordsTab({
  rows,
  loading,
  error,
  fromDate,
  toDate,
  onFromDateChange,
  onToDateChange,
  onRefresh,
  viewerDeptCode,
  onDistribute,
  initialFilters,
}: Props) {
  const router = useRouter()

  const [search, setSearch] = useState(() => initialFilters?.q || "")
  const [filterModun, setFilterModun] = useState<"" | GeneratedRecordModun>(() =>
    initialFilters?.modun === "product" || initialFilters?.modun === "attendance" ? initialFilters.modun : "",
  )
  const [filterPb, setFilterPb] = useState<string[]>(() => (initialFilters?.pb ? [initialFilters.pb] : []))
  const [filterMa, setFilterMa] = useState<string[]>([])
  const [pendingMaQuery, setPendingMaQuery] = useState<string>(() => initialFilters?.ma || "")
  const [filterStatus, setFilterStatus] = useState<"all" | GeneratedRecordStatus>(() => {
    const st = initialFilters?.status
    return st === "chua_gui_ky" || st === "cho_ky" || st === "tra_ve" || st === "da_phe_duyet" || st === "het_hieu_luc"
      ? st
      : "all"
  })
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [zipping, setZipping] = useState<string | null>(null)

  // Áp lại bộ lọc khi nhận deep-link mới (từ Trợ lý AI hoặc URL)
  useEffect(() => {
    if (!initialFilters) return
    let alive = true
    void Promise.resolve().then(() => {
      if (!alive) return
      if (initialFilters.q !== undefined) setSearch(initialFilters.q)
      if (initialFilters.modun !== undefined) {
        setFilterModun(
          initialFilters.modun === "product" || initialFilters.modun === "attendance" ? initialFilters.modun : "",
        )
      }
      if (initialFilters.pb !== undefined) setFilterPb(initialFilters.pb ? [initialFilters.pb] : [])
      if (initialFilters.status !== undefined) {
        const st = initialFilters.status
        setFilterStatus(
          st === "chua_gui_ky" || st === "cho_ky" || st === "tra_ve" || st === "da_phe_duyet" || st === "het_hieu_luc"
            ? st
            : "all",
        )
      }
      if (initialFilters.ma !== undefined) {
        setFilterMa([])
        setPendingMaQuery(initialFilters.ma)
      }
    })
    return () => {
      alive = false
    }
  }, [initialFilters])

  const pbOptions = useMemo(
    () => [...new Set([...rows.map((r) => r.phong_ban), viewerDeptCode].filter((v): v is string => !!v))].sort(),
    [rows, viewerDeptCode],
  )
  const maOptions = useMemo(
    () => [...new Set(rows.map((r) => r.ma_tai_lieu).filter((v): v is string => !!v))].sort(),
    [rows],
  )

  // Khớp `ma` từ query (vd "F11" -> ["NMCB-QT01-F11"]) ngay khi dữ liệu đã tải
  useEffect(() => {
    if (!pendingMaQuery || maOptions.length === 0) return
    const qUpper = pendingMaQuery.trim().toUpperCase()
    const matched = maOptions.filter((m) => m.toUpperCase().includes(qUpper))
    let alive = true
    void Promise.resolve().then(() => {
      if (!alive) return
      if (matched.length > 0) setFilterMa(matched)
      else setSearch((prev) => prev || pendingMaQuery)
      setPendingMaQuery("")
    })
    return () => {
      alive = false
    }
  }, [pendingMaQuery, maOptions])

  const scopedRows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter((r) => {
      if (filterModun && r.modun !== filterModun) return false
      if (filterPb.length > 0 && !(r.phong_ban && filterPb.includes(r.phong_ban))) return false
      if (filterMa.length > 0 && !(r.ma_tai_lieu && filterMa.includes(r.ma_tai_lieu))) return false
      if (fromDate && r.ngay && r.ngay < fromDate) return false
      if (toDate && r.ngay && r.ngay > toDate) return false
      if (q) {
        const hay = `${r.ma_tai_lieu} ${r.tieu_de} ${r.day_chuyen || ""} ${r.phong_ban || ""}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [rows, search, filterModun, filterPb, filterMa, fromDate, toDate])

  const filteredRows = useMemo(
    () => (filterStatus === "all" ? scopedRows : scopedRows.filter((r) => r.trang_thai === filterStatus)),
    [scopedRows, filterStatus],
  )

  useEffect(() => {
    setSelectedIds(new Set())
  }, [search, filterModun, filterPb, filterMa, fromDate, toDate, filterStatus])

  const selectedRows = useMemo(
    () => filteredRows.filter((r) => selectedIds.has(r.id)),
    [filteredRows, selectedIds],
  )

  const activeFilterCount =
    (search ? 1 : 0) +
    (filterModun ? 1 : 0) +
    (filterPb.length ? 1 : 0) +
    (filterMa.length ? 1 : 0) +
    (fromDate ? 1 : 0) +
    (toDate ? 1 : 0)

  const toggleSelect = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  // Tải nhiều phiếu hệ thống thành 1 file ZIP chia sẵn thư mục con theo mã biểu mẫu (chuẩn đánh giá ISO).
  const handleZipDownload = async (targets: SystemRecordRowWithPerm[]) => {
    if (targets.length === 0) return
    setZipping(`0/${targets.length}`)
    try {
      const { default: JSZip } = await import("jszip")
      const zip = new JSZip()
      const usedPaths = new Set<string>()
      const errors: string[] = []

      for (let i = 0; i < targets.length; i++) {
        const r = targets[i]
        setZipping(`${i + 1}/${targets.length}`)
        const resUrl = await fetchSecureUrl(`/api/iso/generated-records/${r.id}/file-url?download=1`)
        const baseName = generatedFileBaseName(r).replace(/[\\/:*?"<>|]+/g, "-").trim()
        if (!resUrl.ok) {
          errors.push(`${baseName}: ${resUrl.error}`)
          continue
        }
        try {
          const resp = await fetch(resUrl.url)
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
          const ext = (new URL(resUrl.url, window.location.origin).pathname.match(/\.([a-z0-9]{2,5})$/i)?.[1] || "pdf").toLowerCase()
          const folder = (r.ma_tai_lieu || "Khac").replace(/[\\/:*?"<>|]+/g, "-").trim()
          let zipPath = `${folder}/${baseName}.${ext}`
          let n = 2
          while (usedPaths.has(zipPath)) {
            zipPath = `${folder}/${baseName} (${n++}).${ext}`
          }
          usedPaths.add(zipPath)
          zip.file(zipPath, await resp.blob())
        } catch (err) {
          errors.push(`${baseName}: ${err instanceof Error ? err.message : "lỗi tải"}`)
        }
      }

      if (usedPaths.size === 0) {
        window.alert(`Không tải được phiếu nào.\n${errors.join("\n")}`)
        return
      }
      const blob = await zip.generateAsync({ type: "blob" })
      const a = document.createElement("a")
      a.href = URL.createObjectURL(blob)
      const rangeSuffix =
        fromDate && toDate
          ? `${fromDate}_den_${toDate}`
          : fromDate
            ? `tu_${fromDate}`
            : toDate
              ? `den_${toDate}`
              : new Date().toISOString().slice(0, 10)
      a.download = `Tai_lieu_he_thong_ISO_${rangeSuffix}.zip`
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
      if (errors.length) {
        window.alert(`Đã tải ${usedPaths.size} phiếu. Lỗi ${errors.length} phiếu:\n${errors.join("\n")}`)
      }
      setSelectMode(false)
      setSelectedIds(new Set())
    } finally {
      setZipping(null)
    }
  }

  return (
    <div className="space-y-4">
      {/* Nút chọn nhanh kỳ đánh giá ISO */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 inline-flex items-center gap-1 text-xs font-bold text-slate-500">
            <Calendar size={13} className="text-brand-600" />
            Kỳ nhanh (đánh giá ISO):
          </span>
          {(
            [
              { key: "this_month", label: "Tháng này" },
              { key: "last_month", label: "Tháng trước" },
              { key: "this_quarter", label: "Quý này" },
              { key: "this_year", label: "Năm nay" },
            ] as const
          ).map((p) => {
            const r = presetRange(p.key)
            const active = fromDate === r.from && toDate === r.to
            return (
              <button
                key={p.key}
                type="button"
                onClick={() => {
                  onFromDateChange(r.from)
                  onToDateChange(r.to)
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-all ${
                  active
                    ? "bg-brand-700 text-white shadow-xs"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {p.label}
              </button>
            )
          })}
          {(fromDate || toDate) && (
            <button
              type="button"
              onClick={() => {
                onFromDateChange("")
                onToDateChange("")
              }}
              className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              Mọi thời gian
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!!zipping || filteredRows.length === 0}
            onClick={() => void handleZipDownload(filteredRows)}
            title="Tải toàn bộ phiếu đang hiển thị thành 1 file ZIP (chia sẵn thư mục theo mã biểu mẫu)"
            className="inline-flex items-center gap-1.5 rounded-xl bg-brand-700 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs transition-all hover:bg-brand-800 disabled:opacity-50"
          >
            {zipping ? <Loader2 size={13} className="animate-spin" /> : <Archive size={13} />}
            {zipping ? `Đang nén ${zipping}...` : `Tải tất cả đang lọc (${filteredRows.length}) ZIP`}
          </button>
          <button
            type="button"
            disabled={!!zipping || (!selectMode && filteredRows.length === 0)}
            onClick={() => {
              if (selectMode) {
                setSelectMode(false)
                setSelectedIds(new Set())
              } else {
                setSelectMode(true)
              }
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition-all disabled:opacity-50 ${
              selectMode
                ? "border-slate-300 bg-slate-100 text-slate-700"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {selectMode ? <X size={13} /> : <Download size={13} />}
            {selectMode ? "Hủy chọn" : "Chọn tải lẻ"}
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
            title="Làm mới danh sách"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {/* Bộ lọc chi tiết */}
      <FilterBar layout="grid" activeCount={activeFilterCount} className="!mb-0">
        <div className="block">
          <span className="mb-1 block text-xs font-bold text-slate-500">Tìm kiếm</span>
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Mã biểu mẫu, tiêu đề, dây chuyền..."
              className="h-10 w-full rounded-xl border border-slate-300 pl-8 pr-3 text-sm outline-none focus:border-brand-500"
            />
          </div>
        </div>
        <label className="block">
          <span className="mb-1 block text-xs font-bold text-slate-500">Phân hệ nguồn</span>
          <select
            value={filterModun}
            onChange={(e) => setFilterModun(e.target.value as "" | GeneratedRecordModun)}
            className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-brand-500"
          >
            <option value="">Tất cả phân hệ</option>
            <option value="product">Từ Thành phẩm (F09 / F11 / F12)</option>
            <option value="attendance">Từ Chấm công (F01 / F02)</option>
          </select>
        </label>
        <div>
          <span className="mb-1 block text-xs font-bold text-slate-500">Phòng ban</span>
          <FilterMultiSelect
            fullWidth
            options={pbOptions}
            selected={filterPb}
            onChange={setFilterPb}
            placeholder="Tất cả phòng ban"
            searchPlaceholder="Tìm phòng ban..."
          />
        </div>
        <div>
          <span className="mb-1 block text-xs font-bold text-slate-500">Mã biểu mẫu</span>
          <FilterMultiSelect
            fullWidth
            options={maOptions}
            selected={filterMa}
            onChange={setFilterMa}
            placeholder="Tất cả mã"
            searchPlaceholder="Tìm mã biểu mẫu..."
          />
        </div>
        <label className="block">
          <span className="mb-1 block text-xs font-bold text-slate-500">Từ ngày</span>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => onFromDateChange(e.target.value)}
            className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-brand-500"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-bold text-slate-500">Đến ngày</span>
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={toDate}
              onChange={(e) => onToDateChange(e.target.value)}
              className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-brand-500"
            />
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSearch("")
                  setFilterModun("")
                  setFilterPb([])
                  setFilterMa([])
                  onFromDateChange("")
                  onToDateChange("")
                }}
                className="h-10 shrink-0 rounded-xl px-2.5 text-xs font-bold text-slate-500 hover:bg-slate-100 hover:text-slate-700"
              >
                Xóa lọc
              </button>
            )}
          </div>
        </label>
      </FilterBar>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-800">
          <AlertTriangle size={14} /> Tài liệu hệ thống: {error}
        </div>
      )}

      {/* Bảng Tài liệu hệ thống */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3">
          <div>
            <h2 className="text-sm font-extrabold text-slate-700">Tài liệu hệ thống tự động</h2>
            <p className="text-[11px] text-slate-400">
              Hồ sơ ISO vận hành công khai theo nhà máy / phòng ban (chia thư mục theo mã biểu mẫu khi tải ZIP)
            </p>
          </div>
          <SegmentedTabs
            size="sm"
            ariaLabel="Lọc trạng thái tài liệu hệ thống"
            value={filterStatus}
            onChange={(k) => setFilterStatus(k)}
            items={(["all", "chua_gui_ky", "cho_ky", "da_phe_duyet", "tra_ve", "het_hieu_luc"] as const).map((s) => ({
              key: s,
              label: s === "all" ? "Tất cả" : GENERATED_STATUS_LABEL[s],
              count: s === "all" ? scopedRows.length : scopedRows.filter((r) => r.trang_thai === s).length,
            }))}
          />
        </div>

        {selectMode && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-100 bg-brand-50 px-5 py-2.5">
            <span className="text-xs font-semibold text-brand-800">
              Chọn phiếu cần tải (ô tiêu đề = chọn tất cả {filteredRows.length} phiếu đang lọc) · Đã chọn {selectedRows.length}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectMode(false)
                  setSelectedIds(new Set())
                }}
                className="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-600 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={!!zipping || selectedRows.length === 0}
                onClick={() => void handleZipDownload(selectedRows)}
                className="flex h-9 items-center gap-1.5 rounded-xl bg-brand-700 px-3 text-xs font-bold text-white hover:bg-brand-800 disabled:opacity-50"
              >
                {zipping ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                {zipping ? `Đang tải ${zipping}` : `Tải ${selectedRows.length} phiếu (ZIP)`}
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="p-10 text-center text-sm text-slate-400">
            <Loader2 size={24} className="mx-auto mb-2 animate-spin opacity-40" />
            Đang tải tài liệu hệ thống...
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="p-12 text-center text-slate-400">
            <FolderOpen size={36} className="mx-auto mb-3 opacity-30" />
            <p className="text-sm">Không có tài liệu hệ thống nào phù hợp bộ lọc</p>
          </div>
        ) : (
          <ResponsiveTableWrapper className="rounded-none border-0 shadow-none">
            <table className="enterprise-table">
              <thead>
                <tr>
                  {selectMode && (
                    <th className="w-8">
                      <input
                        type="checkbox"
                        aria-label="Chọn tất cả để tải ZIP"
                        checked={filteredRows.length > 0 && filteredRows.every((r) => selectedIds.has(r.id))}
                        onChange={(e) =>
                          setSelectedIds(e.target.checked ? new Set(filteredRows.map((r) => r.id)) : new Set())
                        }
                      />
                    </th>
                  )}
                  <th>Mã biểu mẫu</th>
                  <th>Tiêu đề</th>
                  <th className="hidden md:table-cell">Phòng ban</th>
                  <th>Trạng thái</th>
                  <th>Ngày</th>
                  <th className="hidden lg:table-cell">Luồng ký</th>
                  <th className="!text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => router.push(`/dashboard/iso/forms/he-thong/${r.id}`)}
                    className="cursor-pointer"
                  >
                    {selectMode && (
                      <td className="px-2 py-3" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label="Chọn để tải ZIP"
                          checked={selectedIds.has(r.id)}
                          onChange={() => toggleSelect(r.id)}
                        />
                      </td>
                    )}
                    <td className="whitespace-nowrap px-4 py-3">
                      <DocCodePill code={r.ma_tai_lieu} />
                    </td>
                    <td className="max-w-[280px] px-4 py-3">
                      <div className="truncate font-semibold text-slate-800">{r.tieu_de}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                        <StatusBadge tone="accent" label={GENERATED_SOURCE_LABEL[r.modun]} size="xs" />
                        {r.mau_thieu && (
                          <span className="text-amber-600" title="Chưa có biểu mẫu hiệu lực trong kho ISO">
                            ⚠ chưa có biểu mẫu
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="hidden whitespace-nowrap px-4 py-3 text-xs text-slate-500 md:table-cell">
                      {r.phong_ban || "—"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge
                        tone={GENERATED_STATUS_TONE[r.trang_thai]}
                        label={GENERATED_STATUS_LABEL[r.trang_thai]}
                        size="xs"
                      />
                      {r.nguoi_phe_duyet_ten && r.trang_thai === "da_phe_duyet" && (
                        <div className="mt-0.5 truncate text-[10px] text-slate-400">{r.nguoi_phe_duyet_ten}</div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">{formatIsoDayVN(r.ngay)}</td>
                    <td className="hidden whitespace-nowrap px-4 py-3 lg:table-cell">
                      <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                        {r.loai === "F11" || r.loai === "F12" ? "2 bước" : "Dấu duyệt"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <IconActionGroup>
                        {r.toi_luot_ky && r.yeu_cau_ky_id && (
                          <button
                            type="button"
                            onClick={() => router.push(`/dashboard/ky/${r.yeu_cau_ky_id}`)}
                            className="mr-1 inline-flex items-center gap-1 rounded-lg bg-gradient-to-br from-brand-600 to-brand-800 px-2.5 py-1 text-xs font-bold text-white shadow-sm hover:from-brand-700 hover:to-brand-900"
                          >
                            <FileSignature size={12} />
                            Ký ngay
                          </button>
                        )}
                        <IconAction
                          icon={Eye}
                          label="Xem chi tiết"
                          href={`/dashboard/iso/forms/he-thong/${r.id}`}
                        />
                        {r.trang_thai === "da_phe_duyet" && r.can_distribute && (
                          <IconAction
                            icon={Share2}
                            label="Chia sẻ / Phân phối phiếu"
                            tone="sky"
                            onClick={() => onDistribute(r)}
                          />
                        )}
                        <IconAction
                          icon={Download}
                          label="Tải PDF về máy"
                          onClick={() => void openSecureFile(`/api/iso/generated-records/${r.id}/file-url?download=1`)}
                        />
                      </IconActionGroup>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ResponsiveTableWrapper>
        )}
        {filteredRows.length > 0 && (
          <div className="border-t border-slate-100 px-4 py-2.5 text-right text-xs text-slate-400">
            Hiển thị {filteredRows.length} / {rows.length} tài liệu hệ thống
          </div>
        )}
      </div>
    </div>
  )
}
