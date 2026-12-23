"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  ImagePlus,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Truck,
  Upload,
  XCircle,
} from "lucide-react"
import { saveAs } from "file-saver"
import { PageBackgroundMotif } from "@/app/dashboard/_components/page-background-motif"
import { PageHeaderBanner } from "@/app/dashboard/_components/page-header-banner"
import { moduleThemeClass } from "@/app/dashboard/_components/doc-ui/module-theme"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { supabase } from "@/lib/supabase"
import { hasPermission, type SessionUser } from "@/lib/auth"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { formatDateDisplay, normalizeDateInput } from "@/lib/date-utils"
import { createRequiredNote, loadRequiredNotes } from "@/lib/required-notes"
import { loadOutputDayApproval } from "@/lib/output-approval"
import type { ApprovalStamp } from "@/lib/pdf-approval-stamp"
import {
  buildLoThuHoach,
  getAllowedDoi,
  normalizeDeliveryPoints,
  resolveTripDoiNhos,
  type DiemGN,
  type DispatchDeliveryPointRow,
} from "@/lib/dispatch-master"
import type { ParsedOutputReport } from "@/lib/output-parser"
import {
  buildProductionRecordKey,
  writeBackToDispatch,
  type WarnCode,
} from "./output-types"
import {
  PHIEN_OPTIONS,
  THU_MUA_UNKNOWN,
  applyDispatchPatchesToRows,
  crossCheckCompanyVsTeam,
  detectRowLine,
  exportReconciledNmExcel,
  formatTripPhien,
  hasValidPhien,
  isThuMuaDispatchEntry,
  isThuMuaRow,
  isVirtualThuMuaEntryId,
  normalizePhienList,
  normalizeVehicleBase,
  parseDoiOrDoiNho,
  pickTargetDispatchEntry,
  reconcileOutputAndDispatch,
  type AddedWeightRow,
  type DispatchEntryLite,
  type DispatchPatchItem,
  type PatchOverride,
  type ReconciledRow,
} from "@/lib/output-reconcile"

interface Props {
  currentUser: SessionUser | null
  factoryId: string
  onBack: () => void
  onSuccess: (count: number, date: string) => void
  showToast?: (msg: string, ok?: boolean) => void
}

interface VehicleOption {
  code: string
  name: string
  defaultDriver: string
}

export function OutputReconcileView({
  currentUser,
  factoryId,
  onBack,
  onSuccess,
  showToast = () => {},
}: Props) {
  const isAdmin = currentUser?.role === "admin"
  const canEditDispatch = isAdmin || hasPermission(currentUser, "dispatch.edit")

  // Step 1: Uploaded files & added weights
  const [slDoiReport, setSlDoiReport] = useState<ParsedOutputReport | null>(null)
  const [slCtyReport, setSlCtyReport] = useState<ParsedOutputReport | null>(null)
  const [slThuMuaReport, setSlThuMuaReport] = useState<ParsedOutputReport | null>(null)
  const [parsingReports, setParsingReports] = useState(false)

  const [addedRows, setAddedRows] = useState<AddedWeightRow[]>([])
  const [parsingAdded, setParsingAdded] = useState(false)
  const [showAllLatexCols, setShowAllLatexCols] = useState(false)

  // Master & day data from Supabase
  const [deliveryPoints, setDeliveryPoints] = useState<DiemGN[]>([])
  const [vehicleOptions, setVehicleOptions] = useState<VehicleOption[]>([])
  const [driverOptions, setDriverOptions] = useState<string[]>([])
  const [entriesForDate, setEntriesForDate] = useState<DispatchEntryLite[]>([])
  const [existingProdKeys, setExistingProdKeys] = useState<Set<string>>(new Set())
  const [dayApproval, setDayApproval] = useState<ApprovalStamp | null>(null)
  const [loadingDayContext, setLoadingDayContext] = useState(false)

  // Interactive overrides for banner patches
  const [patchOverrides, setPatchOverrides] = useState<Record<string, PatchOverride>>({})
  const [editingDiemPatchId, setEditingDiemPatchId] = useState<string | null>(null)

  // Preview tabs & filters
  const [previewTab, setPreviewTab] = useState<"output" | "dispatch">("output")
  const [searchVeh, setSearchVeh] = useState("")
  const [filterDoi, setFilterDoi] = useState<string>("ALL")
  const [filterPhantom, setFilterPhantom] = useState<"ALL" | "REAL" | "PHANTOM">("ALL")
  const [savingToDb, setSavingToDb] = useState(false)

  const reportInputRef = useRef<HTMLInputElement>(null)
  const addedImageInputRef = useRef<HTMLInputElement>(null)
  const addedExcelInputRef = useRef<HTMLInputElement>(null)

  // File nhiều ngày (sl_mau, SLRpt): đối soát LẦN LƯỢT từng ngày — mọi logic Điều xe / duyệt / ghi ngược giữ theo 1 ngày.
  const [pickedDate, setPickedDate] = useState("")
  const [savedDates, setSavedDates] = useState<string[]>([])
  const [knownNotes, setKnownNotes] = useState<string[] | null>(null)

  const allSlRows = useMemo(
    () => [...(slDoiReport?.rows || []), ...(slThuMuaReport?.rows || [])].map((r) => ({ ...r, ngay: normalizeDateInput(r.ngay) || r.ngay })),
    [slDoiReport, slThuMuaReport],
  )
  const availableDates = useMemo(() => {
    const set = new Set(allSlRows.map((r) => r.ngay).filter(Boolean))
    if (set.size === 0) {
      const raw = slDoiReport?.detectedDate || slThuMuaReport?.detectedDate || slCtyReport?.detectedDate || ""
      if (raw) set.add(normalizeDateInput(raw))
    }
    return [...set].sort()
  }, [allSlRows, slDoiReport, slThuMuaReport, slCtyReport])

  const activeDate = useMemo(
    () => (pickedDate && availableDates.includes(pickedDate) ? pickedDate : availableDates[0] || ""),
    [pickedDate, availableDates],
  )
  const isMultiDay = availableDates.length > 1
  const ctyDate = slCtyReport?.detectedDate ? normalizeDateInput(slCtyReport.detectedDate) : ""
  const ctyForDay = slCtyReport && (!ctyDate || ctyDate === activeDate) ? slCtyReport : null

  // Dòng sản lượng đưa vào đối soát = file Chi tiết đội + file Thu mua (đội 0, ghép phiếu Điều xe chứng nhận "Không") CỦA NGÀY ĐANG CHỌN.
  const slRows = useMemo(() => allSlRows.filter((r) => r.ngay === activeDate), [allSlRows, activeDate])
  const slDoiDayReport = useMemo(
    () => (slDoiReport ? { ...slDoiReport, detectedDate: activeDate, rows: slDoiReport.rows.filter((r) => (normalizeDateInput(r.ngay) || r.ngay) === activeDate) } : null),
    [slDoiReport, activeDate],
  )
  const slThuMuaDayRows = useMemo(
    () => (slThuMuaReport?.rows || []).filter((r) => (normalizeDateInput(r.ngay) || r.ngay) === activeDate),
    [slThuMuaReport, activeDate],
  )
  const countByDate = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of allSlRows) m.set(r.ngay, (m.get(r.ngay) || 0) + 1)
    return m
  }, [allSlRows])

  // Danh mục Mã nguồn gốc ⇒ ghi chú lạ trong file chặn lưu. Tải lỗi ⇒ không kiểm (không chặn oan).
  useEffect(() => {
    if (!factoryId) return
    let alive = true
    loadRequiredNotes(supabase, factoryId)
      .then((list) => { if (alive) setKnownNotes(list.map((n) => n.content)) })
      .catch(() => { if (alive) setKnownNotes(null) })
    return () => { alive = false }
  }, [factoryId])
  const hasQlclRows = !!slDoiReport || !!slThuMuaReport

  // Đối chiếu file Thu mua ↔ dòng "Thu mua" của file Toàn công ty.
  const thuMuaCheck = useMemo(() => {
    if (!slThuMuaReport) return null
    const fileTuoi = Math.round(slThuMuaDayRows.reduce((s, r) =>
      s + (r.mn_tuoi || 0) + (r.ct_tuoi || 0) + (r.dct_tuoi || 0) + (r.dkt_tuoi || 0) + (r.dt_tuoi || 0), 0) * 100) / 100
    const fileKho = Math.round(slThuMuaDayRows.reduce((s, r) => s + (r.tong_kho || 0), 0) * 100) / 100
    const cty = ctyForDay?.thuMuaSummary
    const ctyTuoi = cty ? Math.round(((cty.mn_tuoi || 0) + (cty.ct_tuoi || 0) + (cty.dct_tuoi || 0) + (cty.dkt_tuoi || 0) + (cty.dt_tuoi || 0)) * 100) / 100 : null
    const ctyKho = cty ? cty.tong_kho : ctyForDay ? (ctyForDay.thuMuaDry || 0) : null
    const dateOk = slThuMuaDayRows.length > 0
    return {
      fileTuoi, fileKho, ctyTuoi, ctyKho, dateOk,
      matched: ctyKho === null || (Math.abs(fileKho - ctyKho) < 0.05 && (ctyTuoi === null || Math.abs(fileTuoi - ctyTuoi) < 0.05)),
      hasKhongEntry: entriesForDate.some((e) => isThuMuaDispatchEntry(e)),
    }
  }, [slThuMuaReport, slThuMuaDayRows, ctyForDay, entriesForDate])

  // Load master data (delivery points, vehicles, drivers) once per factory
  useEffect(() => {
    if (!factoryId) return
    let active = true
    const loadMaster = async () => {
      try {
        const [dpRes, vehRes, drvRes, assignRes] = await Promise.all([
          supabase
            .from("dispatch_delivery_points")
            .select("ma_lo, lat, lng, doi, doi_nho, phien_a, phien_b, phien_c, phien_d")
            .eq("factory_id", factoryId)
            .eq("is_active", true)
            .order("sort_order", { ascending: true }),
          supabase
            .from("dispatch_vehicles")
            .select("id, code, name, is_active")
            .eq("factory_id", factoryId)
            .eq("is_active", true)
            .order("sort_order", { ascending: true })
            .order("code", { ascending: true }),
          supabase
            .from("dispatch_drivers")
            .select("id, name, is_active")
            .eq("factory_id", factoryId)
            .eq("is_active", true)
            .order("name", { ascending: true }),
          supabase
            .from("dispatch_vehicle_driver_assignments")
            .select("vehicle_id, driver_id, is_current")
            .eq("factory_id", factoryId)
            .eq("is_current", true),
        ])
        if (!active) return

        setDeliveryPoints(normalizeDeliveryPoints((dpRes.data || []) as DispatchDeliveryPointRow[]))

        const driverById = new Map<string, string>()
        const dNames: string[] = []
        for (const d of (drvRes.data || []) as Array<{ id: string; name: string }>) {
          driverById.set(d.id, d.name)
          dNames.push(d.name)
        }
        setDriverOptions(dNames)

        const assignByVehId = new Map<string, string>()
        for (const a of (assignRes.data || []) as Array<{ vehicle_id: string; driver_id: string }>) {
          const dName = driverById.get(a.driver_id)
          if (dName) assignByVehId.set(a.vehicle_id, dName)
        }

        const vOpts: VehicleOption[] = ((vehRes.data || []) as Array<{ id: string; code: string; name: string }>).map(
          (v) => ({
            code: normalizeVehicleBase(v.code),
            name: v.name,
            defaultDriver: assignByVehId.get(v.id) || "",
          }),
        )
        setVehicleOptions(vOpts)
      } catch (err) {
        console.error("Lỗi tải danh mục Điều xe:", err)
      }
    }
    void loadMaster()
    return () => {
      active = false
    }
  }, [factoryId])

  // Load dispatch entries + existing production + approval lock for activeDate
  const loadDateContext = useCallback(async () => {
    if (!factoryId || !activeDate) return
    setLoadingDayContext(true)
    try {
      const [allEntries, prodRes, approval] = await Promise.all([
        fetchAllPaginated<DispatchEntryLite>((from, to) =>
          supabase
            .from("dispatch_entries")
            .select("id, ngay, day_chuyen, chung_nhan, trang_thai_duyet, rows")
            .eq("factory_id", factoryId)
            .order("id")
            .range(from, to),
          500,
        ),
        supabase
          .from("production_records")
          .select("ngay, doi, so_xe, chuyen, ma_nguon")
          .eq("factory_id", factoryId)
          .eq("ngay", activeDate),
        loadOutputDayApproval(supabase, factoryId, activeDate),
      ])

      const dayEntries = allEntries.filter((e) => normalizeDateInput(e.ngay) === activeDate)
      setEntriesForDate(dayEntries)

      const keySet = new Set<string>()
      for (const rec of (prodRes.data || []) as Array<{
        ngay: string
        doi: number | null
        so_xe: string
        chuyen: number
        ma_nguon?: string | null
      }>) {
        keySet.add(
          buildProductionRecordKey({
            ngay: rec.ngay,
            doi: rec.doi,
            so_xe: rec.so_xe,
            chuyen: rec.chuyen,
            ma_nguon: rec.ma_nguon,
          }),
        )
      }
      setExistingProdKeys(keySet)
      setDayApproval(approval)
    } catch (err) {
      console.error("Lỗi tải dữ liệu ngày:", err)
      showToast("Không tải được dữ liệu Điều xe / Sản lượng ngày này", false)
    } finally {
      setLoadingDayContext(false)
    }
  }, [factoryId, activeDate, showToast])

  useEffect(() => {
    void loadDateContext()
  }, [loadDateContext])

  const defaultDriverByVehicle = useMemo(() => {
    const map = new Map<string, string>()
    for (const v of vehicleOptions) {
      if (v.defaultDriver) map.set(v.code, v.defaultDriver)
    }
    return map
  }, [vehicleOptions])

  // Upload 1 or 2 QLCL report files (auto-detect detail vs summary)
  const handleUploadReports = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList)
    if (files.length === 0) return
    setParsingReports(true)
    try {
      const session = (await supabase.auth.getSession()).data.session
      const token = session?.access_token || ""

      let loadedDoi = 0
      let loadedCty = 0
      let loadedTm = 0

      for (const file of files) {
        const fd = new FormData()
        fd.append("file", file)
        const res = await fetch("/api/output/parse-report", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
        })
        const data: ParsedOutputReport = await res.json()
        if (!res.ok || !data.success) {
          throw new Error(data.error || `Không thể đọc file ${file.name}`)
        }
        if (data.format !== "summary_xlsx" && data.rows.length === 0) {
          throw new Error(`File ${file.name}: không đọc được dòng sản lượng nào (sai mẫu hoặc ô ngày không hợp lệ)`)
        }
        if (data.format === "summary_xlsx") {
          setSlCtyReport(data)
          loadedCty++
        } else if (data.format === "thu_mua_xlsx") {
          setSlThuMuaReport(data)
          setPatchOverrides({})
          setPickedDate("")
          setSavedDates([])
          loadedTm++
        } else {
          setSlDoiReport(data)
          setPatchOverrides({})
          setPickedDate("")
          setSavedDates([])
          loadedDoi++
        }
      }

      const parts: string[] = []
      if (loadedDoi > 0) parts.push("file Chi tiết xe/đội")
      if (loadedCty > 0) parts.push("file Tổng hợp công ty")
      if (loadedTm > 0) parts.push("file Thu mua")
      showToast(`Đã nạp thành công ${parts.join(" & ")}`, true)
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lỗi đọc file báo cáo", false)
    } finally {
      setParsingReports(false)
    }
  }

  // Upload images or Excel for "Số thêm vô"
  const handleUploadAddedFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList)
      if (files.length === 0) return
      setParsingAdded(true)
      try {
        const session = (await supabase.auth.getSession()).data.session
        const token = session?.access_token || ""
        const fd = new FormData()
        files.forEach((f) => fd.append("files", f))

        const res = await fetch("/api/output/parse-added", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
        })
        const json = (await res.json()) as {
          success: boolean
          rows?: AddedWeightRow[]
          error?: string
        }
        if (!res.ok || !json.success) {
          throw new Error(json.error || "Không thể đọc bảng Số thêm vô")
        }
        const incoming = json.rows || []
        setAddedRows((prev) => [...prev, ...incoming])
        setPatchOverrides({})
        showToast(`Đã đọc ${incoming.length} dòng Số thêm vô`, true)
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Lỗi đọc bảng Số thêm vô", false)
      } finally {
        setParsingAdded(false)
      }
    },
    [showToast],
  )

  // Ctrl+V paste ảnh trực tiếp ở mọi nơi trong view
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items
      if (!items) return
      const imageFiles: File[] = []
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const f = item.getAsFile()
          if (f) imageFiles.push(f)
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault()
        void handleUploadAddedFiles(imageFiles)
      }
    }
    window.addEventListener("paste", onPaste)
    return () => window.removeEventListener("paste", onPaste)
  }, [handleUploadAddedFiles])

  const handleAddManualRow = () => {
    setAddedRows((prev) => [
      ...prev,
      {
        id: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        ngay: activeDate,
        raw_xe: "",
        base_xe: "",
        doi_raw: "",
        doi: null,
        doi_nho: null,
        ref_dct_tuoi: 0,
        ref_dt_tuoi: 0,
        add_mn_tuoi: 0,
        add_ct_tuoi: 0,
        add_dct_tuoi: 0,
        add_dkt_tuoi: 0,
        add_dt_tuoi: 0,
        source: "manual",
      },
    ])
  }

  const updateAddedRow = (id: string, patch: Partial<AddedWeightRow>) => {
    setAddedRows((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r
        const next = { ...r, ...patch }
        if (patch.raw_xe !== undefined) {
          next.base_xe = normalizeVehicleBase(patch.raw_xe)
        }
        if (patch.doi_raw !== undefined) {
          const parsed = parseDoiOrDoiNho(patch.doi_raw)
          next.doi = parsed.doi
          next.doi_nho = parsed.doi_nho
        }
        return next
      }),
    )
    setPatchOverrides({})
  }

  const removeAddedRow = (id: string) => {
    setAddedRows((prev) => prev.filter((r) => r.id !== id))
    setPatchOverrides({})
  }

  // Cross-check SL_cty vs SL_doi
  const crossCheck = useMemo(
    () => crossCheckCompanyVsTeam(slDoiDayReport, ctyForDay),
    [slDoiDayReport, ctyForDay],
  )

  // Core reconcile computation
  const reconcile = useMemo(() => {
    return reconcileOutputAndDispatch({
      slDoiRows: slRows,
      addedRows: addedRows.filter((a) => !a.ngay || normalizeDateInput(a.ngay) === activeDate),
      entriesForDate,
      deliveryPoints,
      defaultDriverByVehicle,
      existingProdKeys,
      overrides: patchOverrides,
      knownVehicleCodes: vehicleOptions.map((v) => v.code),
      knownNotes: knownNotes ?? undefined,
    })
  }, [
    activeDate,
    knownNotes,
    slRows,
    addedRows,
    entriesForDate,
    deliveryPoints,
    defaultDriverByVehicle,
    existingProdKeys,
    patchOverrides,
    vehicleOptions,
  ])

  const addedValidationMap = useMemo(
    () => new Map(reconcile.addedValidations.map((v) => [v.id, v])),
    [reconcile.addedValidations],
  )

  // Kiểm tra khóa duyệt Điều xe / Sản lượng
  const approvedLockedEntries = useMemo(
    () => entriesForDate.filter((e) => e.trang_thai_duyet === "da_duyet"),
    [entriesForDate],
  )
  const hasEnabledPatches = useMemo(
    () => reconcile.patches.some((p) => p.enabled),
    [reconcile.patches],
  )
  const dispatchEditBlockedByApproval =
    !isAdmin && approvedLockedEntries.length > 0 && hasEnabledPatches
  const dispatchEditBlockedByPerm = !canEditDispatch && hasEnabledPatches
  const dispatchBlockedByMissingEntry =
    entriesForDate.length === 0 && slRows.some((r) => !isThuMuaRow(r))

  const updatePatchOverride = (patchId: string, upd: PatchOverride) => {
    setPatchOverrides((prev) => ({
      ...prev,
      [patchId]: { ...(prev[patchId] || {}), ...upd },
    }))
  }

  const handlePatchVehicleChange = (patch: DispatchPatchItem, newXeRaw: string) => {
    const newXe = normalizeVehicleBase(newXeRaw)
    const defDrv = defaultDriverByVehicle.get(newXe)
    updatePatchOverride(patch.id, {
      so_xe: newXe,
      ...(defDrv ? { tai_xe: defDrv } : {}),
    })
  }

  const togglePatchDiemGn = (patch: DispatchPatchItem, maLo: string) => {
    const cur = patch.diem_gn || []
    if (cur.includes(maLo)) {
      updatePatchOverride(patch.id, { diem_gn: cur.filter((x) => x !== maLo) })
      return
    }
    const clickedDoi = deliveryPoints.find((d) => d.ma_lo === maLo)?.doi
    if (patch.doi && patch.doi > 0 && clickedDoi === patch.doi && cur.length > 0) {
      const hasAnyMatchingTeam = cur.some((code) => deliveryPoints.find((d) => d.ma_lo === code)?.doi === patch.doi)
      if (!hasAnyMatchingTeam) {
        updatePatchOverride(patch.id, { diem_gn: [maLo] })
        return
      }
    }
    updatePatchOverride(patch.id, { diem_gn: [...cur, maLo] })
  }

  const togglePatchPhien = (patch: DispatchPatchItem, label: string) => {
    const hasPerStop = Boolean(
      patch.stops_detail?.some((s) => normalizePhienList(s.phien).length > 0),
    )
    if (hasPerStop) {
      updatePatchOverride(patch.id, { phien: [label] })
      return
    }
    const cur = normalizePhienList(patch.phien)
    const next = cur.includes(label) ? cur.filter((x) => x !== label) : [...cur, label]
    updatePatchOverride(patch.id, { phien: next })
  }

  // Preview Điều xe sau khi áp dụng patch (gồm phiếu Thu mua "Không" tự tạo mới nếu chưa có)
  const previewDispatchEntries = useMemo(() => {
    const existingPreviews = entriesForDate.map((entry) => {
      const entryPatches = reconcile.patches.filter(
        (p) => p.enabled && p.target_entry_id === entry.id,
      )
      const nextRows = applyDispatchPatchesToRows(
        entry.rows || [],
        entryPatches,
        deliveryPoints,
        activeDate,
      )
      return {
        entry,
        nextRows,
        patchCount: entryPatches.length,
        isNewEntry: false,
      }
    })

    const virtualGroups = new Map<string, DispatchPatchItem[]>()
    for (const p of reconcile.patches) {
      if (!p.enabled || !isVirtualThuMuaEntryId(p.target_entry_id)) continue
      const key = p.target_entry_id!
      const list = virtualGroups.get(key) ?? []
      list.push(p)
      virtualGroups.set(key, list)
    }

    const newPreviews = Array.from(virtualGroups.entries()).map(([virtualId, linePatches]) => {
      const line = linePatches[0].line
      const nextRows = applyDispatchPatchesToRows([], linePatches, deliveryPoints, activeDate)
      return {
        entry: {
          id: virtualId,
          ngay: activeDate,
          day_chuyen: line,
          chung_nhan: "Không",
          trang_thai_duyet: "nhap",
          rows: [],
        } satisfies DispatchEntryLite,
        nextRows,
        patchCount: linePatches.length,
        isNewEntry: true,
      }
    })

    return [...existingPreviews, ...newPreviews]
  }, [entriesForDate, reconcile.patches, deliveryPoints, activeDate])

  // Filtered rows for Output preview
  const filteredOutputRows = useMemo(() => {
    return reconcile.rows.filter((r) => {
      if (searchVeh && !r.base_xe.includes(searchVeh.toUpperCase())) return false
      if (filterDoi !== "ALL" && String(r.doi) !== filterDoi) return false
      if (filterPhantom === "REAL" && r.is_phantom) return false
      if (filterPhantom === "PHANTOM" && !r.is_phantom) return false
      return true
    })
  }, [reconcile.rows, searchVeh, filterDoi, filterPhantom])

  const canCommit =
    Boolean(activeDate) &&
    reconcile.rows.length > 0 &&
    !reconcile.hasBlockingErrors &&
    !reconcile.hasUnresolvedManualRoute &&
    !dayApproval &&
    !dispatchEditBlockedByApproval &&
    !dispatchEditBlockedByPerm &&
    !loadingDayContext

  const commitBlockReasons = useMemo(() => {
    const reasons: string[] = []
    if (dayApproval) reasons.push(`Ngày đã duyệt sản lượng (${dayApproval.ten})`)
    if (dispatchEditBlockedByApproval) reasons.push("Phiếu Điều xe đã duyệt")
    if (dispatchEditBlockedByPerm) reasons.push("Thiếu quyền sửa Điều xe (dispatch.edit)")
    if (reconcile.hasUnknownDoiNho) reasons.push("Đội nhỏ lạ trong bảng Số thêm vô")
    const errRows = reconcile.rows.filter((r) => r.blockingErrors.length > 0)
    if (errRows.length > 0) reasons.push(`${errRows.length} dòng sản lượng có lỗi chặn`)
    const unresolved = reconcile.patches.filter((p) => p.enabled && p.needs_manual_route)
    if (unresolved.length > 0) {
      const detail = unresolved
        .map((p) => `${p.so_xe} (Đ${p.doi ?? "?"}): ${(p.unresolvedReasons || []).join(", ") || "chưa đủ thông tin"}`)
        .join(" · ")
      reasons.push(`${unresolved.length} điều chỉnh chưa hoàn tất — ${detail}`)
    }
    return reasons
  }, [dayApproval, dispatchEditBlockedByApproval, dispatchEditBlockedByPerm, reconcile])

  const patchByOutputUid = useMemo(
    () => new Map(reconcile.patches.map((p) => [p.linked_output_uid, p])),
    [reconcile.patches],
  )

  const allPatchesEnabled =
    reconcile.patches.length > 0 && reconcile.patches.every((p) => p.enabled)

  // Step 3: Commit to Dispatch + Production + writeBackToDispatch
  const handleCommitAll = async () => {
    if (!canCommit || !activeDate) return
    setSavingToDb(true)
    let dispatchChanged = false
    try {
      // 1. Đảm bảo ký hiệu "T" tồn tại trong danh mục required_notes nếu có dòng tách thêm
      const hasPhantom = reconcile.rows.some((r) => r.is_phantom)
      if (hasPhantom) {
        await createRequiredNote(supabase, factoryId, "T", "Sản lượng tách thêm theo QLCL")
      }

      // 2. Tạo mới phiếu Thu mua "Không" (nếu chưa có) & cập nhật các Phiếu Điều xe bị thay đổi
      let updatedEntriesCount = 0
      let createdEntriesCount = 0
      let totalPatchesApplied = 0
      const createdEntryIdMap = new Map<string, string>()

      for (const item of previewDispatchEntries) {
        if (item.patchCount === 0) continue
        if (item.isNewEntry) {
          if (item.nextRows.length === 0) continue
          const { data: inserted, error: insDxErr } = await supabase
            .from("dispatch_entries")
            .insert({
              factory_id: factoryId,
              ngay: activeDate,
              chung_nhan: "Không",
              day_chuyen: item.entry.day_chuyen || "Mủ tạp",
              rows: item.nextRows,
              created_by: currentUser?.id ?? null,
            })
            .select("id")
            .single()
          if (insDxErr || !inserted) {
            throw new Error(`Lỗi tạo phiếu Điều xe thu mua: ${insDxErr?.message || "không nhận được ID"}`)
          }
          createdEntryIdMap.set(item.entry.id, inserted.id)
          dispatchChanged = true
          createdEntriesCount++
          totalPatchesApplied += item.patchCount
          continue
        }
        if (JSON.stringify(item.nextRows) === JSON.stringify(item.entry.rows || [])) continue
        const { error: dxErr } = await supabase
          .from("dispatch_entries")
          .update({ rows: item.nextRows, updated_at: new Date().toISOString() })
          .eq("id", item.entry.id)
        if (dxErr) throw new Error(`Lỗi cập nhật Điều xe: ${dxErr.message}`)
        dispatchChanged = true
        updatedEntriesCount++
        totalPatchesApplied += item.patchCount
      }

      // 3. Upsert toàn bộ bản ghi vào production_records (dòng thật + dòng T)
      const batchId = crypto.randomUUID()
      const selectedRows = reconcile.rows.filter((r) => r.selected)

      const insertPayload = selectedRows.map((r) => {
        const thuMua = isThuMuaRow(r)
        const maNguon = thuMua ? "m" : "cs"
        const ghiChu = r.is_phantom ? "T" : r.ghi_chu || (r.doi === 0 ? "TM" : null)
        const rawEntryId = r.dispatch_entry_id
        const resolvedEntryId = rawEntryId
          ? (createdEntryIdMap.get(rawEntryId) ?? (isVirtualThuMuaEntryId(rawEntryId) ? null : rawEntryId))
          : (pickTargetDispatchEntry(entriesForDate, detectRowLine(r), thuMua)?.id || null)
        const warnCodes: WarnCode[] = []
        if (!resolvedEntryId && entriesForDate.length === 0) warnCodes.push("NO_DISPATCH_DATE")
        // Tắt đề xuất tự tạo phiếu thu mua ⇒ lần cân không gắn được chuyến Điều xe nào.
        else if (!resolvedEntryId && rawEntryId && isVirtualThuMuaEntryId(rawEntryId)) warnCodes.push("VEHICLE_NOT_FOUND")
        return {
          factory_id: factoryId,
          ngay: activeDate,
          doi: r.doi,
          so_xe: r.base_xe,
          chuyen: r.chuyen,
          tai_xe: r.tai_xe || (thuMua ? THU_MUA_UNKNOWN : null),
          dispatch_entry_id: resolvedEntryId,
          mn_tuoi: r.mn_tuoi, mn_drc: r.mn_drc, mn_kho: r.mn_kho,
          ct_tuoi: r.ct_tuoi, ct_drc: r.ct_drc, ct_kho: r.ct_kho,
          dct_tuoi: r.dct_tuoi, dct_drc: r.dct_drc, dct_kho: r.dct_kho,
          dkt_tuoi: r.dkt_tuoi, dkt_drc: r.dkt_drc, dkt_kho: r.dkt_kho,
          dt_tuoi: r.dt_tuoi, dt_drc: r.dt_drc, dt_kho: r.dt_kho,
          ghi_chu: ghiChu,
          ma_nguon: maNguon,
          created_by: currentUser?.id || null,
          nguoi_upload: currentUser?.full_name || currentUser?.username || "Đối soát Điều xe",
          import_batch_id: batchId,
          warn_codes: warnCodes,
        }
      })

      const existing = await fetchAllPaginated<{
        id: string
        doi: number | null
        so_xe: string
        chuyen: number
        ma_nguon?: string | null
      }>((from, to) =>
        supabase
          .from("production_records")
          .select("id, doi, so_xe, chuyen, ma_nguon")
          .eq("factory_id", factoryId)
          .eq("ngay", activeDate)
          .order("id")
          .range(from, to),
      )

      const keyOf = (r: {
        doi: number | null
        so_xe: string
        chuyen: number
        ma_nguon?: string | null
      }) => `${r.doi ?? "null"}|${String(r.so_xe).trim().toUpperCase()}|${r.chuyen}|${r.ma_nguon || "cs"}`

      const existingByKey = new Map<string, string>()
      for (const r of existing) {
        if (!existingByKey.has(keyOf(r))) existingByKey.set(keyOf(r), r.id)
      }

      const toInsert: typeof insertPayload = []
      for (const item of insertPayload) {
        const existingId = existingByKey.get(keyOf(item))
        if (!existingId) {
          toInsert.push(item)
          continue
        }
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { created_by: _c, nguoi_upload: _u, ...updatePayload } = item
        const { error: updErr } = await supabase
          .from("production_records")
          .update(updatePayload)
          .eq("id", existingId)
        if (updErr) throw new Error(updErr.message)
      }

      if (toInsert.length > 0) {
        const { error: insErr } = await supabase.from("production_records").insert(toInsert)
        if (insErr) throw new Error(insErr.message)
      }

      // 4. Ghi ngược khối lượng thực tế + khống từ production_records về Điều xe & đồng bộ ngăn lưu
      await writeBackToDispatch(factoryId, activeDate, supabase)

      const dxMsgParts: string[] = []
      if (createdEntriesCount > 0) dxMsgParts.push(`tạo mới ${createdEntriesCount} phiếu Thu mua`)
      if (updatedEntriesCount > 0) dxMsgParts.push(`cập nhật ${updatedEntriesCount} phiếu Điều xe`)
      const msg =
        dxMsgParts.length > 0
          ? `Đã ${dxMsgParts.join(" & ")} (${totalPatchesApplied} điều chỉnh) & lưu ${selectedRows.length} bản ghi Sản lượng`
          : `Đã lưu ${selectedRows.length} bản ghi Sản lượng & đồng bộ ngược Điều xe`
      const remaining = availableDates.filter((d) => d !== activeDate && !savedDates.includes(d))
      if (isMultiDay && remaining.length > 0) {
        // File nhiều ngày: lưu xong ngày này ⇒ chuyển sang ngày kế tiếp chưa lưu, KHÔNG đóng màn.
        showToast(`${msg}. Còn ${remaining.length} ngày — chuyển sang ${formatDateDisplay(remaining[0])}`, true)
        setSavedDates((prev) => [...prev, activeDate])
        setPatchOverrides({})
        setPickedDate(remaining[0])
        return
      }
      showToast(msg, true)
      onSuccess(selectedRows.length, activeDate)
    } catch (err) {
      console.error("Lỗi đồng bộ:", err)
      showToast(err instanceof Error ? err.message : "Lỗi đồng bộ Điều xe & Sản lượng", false)
      // Điều xe đã ghi một phần (vd đã tạo phiếu thu mua "Không") ⇒ nạp lại để lần lưu sau không tạo trùng.
      if (dispatchChanged) void loadDateContext()
    } finally {
      setSavingToDb(false)
    }
  }

  const handleDownloadNmExcel = async () => {
    if (reconcile.rows.length === 0) return
    try {
      const blob = await exportReconciledNmExcel(reconcile.rows, activeDate)
      saveAs(blob, `NM_${activeDate || "SanLuong"}.xlsx`)
      showToast("Đã xuất file Excel đối chiếu mẫu NM", true)
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lỗi xuất Excel", false)
    }
  }

  return (
    <div className={`p-0 md:p-6 max-w-[1600px] mx-auto space-y-5 ${moduleThemeClass("forest")}`}>
      <PageBackgroundMotif theme="forest" />

      <PageHeaderBanner
        title="Đối soát Sản lượng · Tự chỉnh Điều xe · Tách thêm (T)"
        subtitle={`Đối soát QLCL ↔ Điều xe${activeDate ? ` · Ngày ${formatDateDisplay(activeDate)}` : ""}`}
        theme="forest"
        icon={Sparkles}
        action={
          <>
            <button
              type="button"
              onClick={onBack}
              className="flex items-center justify-center gap-2 rounded-xl border border-white/40 bg-white/15 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition-all hover:bg-white/25"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Quay lại</span>
            </button>
            {reconcile.rows.length > 0 && (
              <button
                type="button"
                onClick={handleDownloadNmExcel}
                className="flex items-center justify-center gap-2 rounded-xl border border-white/40 bg-white/15 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition-all hover:bg-white/25"
              >
                <Download className="h-4 w-4" />
                <span>Tải Excel mẫu NM</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => reportInputRef.current?.click()}
              className="flex items-center justify-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-bold text-brand shadow-sm transition-all hover:bg-white/90"
            >
              <Upload className="h-4 w-4" />
              <span>{hasQlclRows ? "Nạp lại file QLCL" : "Chọn file QLCL"}</span>
            </button>
          </>
        }
      />

      <input
        ref={reportInputRef}
        type="file"
        multiple
        accept=".xlsx,.xls,.pdf"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void handleUploadReports(e.target.files)
          e.target.value = ""
        }}
      />
      <input
        ref={addedImageInputRef}
        type="file"
        multiple
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void handleUploadAddedFiles(e.target.files)
          e.target.value = ""
        }}
      />
      <input
        ref={addedExcelInputRef}
        type="file"
        multiple
        accept=".xlsx,.xls"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void handleUploadAddedFiles(e.target.files)
          e.target.value = ""
        }}
      />

      {/* ── BƯỚC 1: NẠP FILE QLCL & BẢNG SỐ THÊM VÔ ─────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Khối 1A: File QLCL */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/90 shadow-xs p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
                <FileSpreadsheet className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-extrabold text-slate-800">1. Báo cáo Sản lượng QLCL</h2>
                <p className="text-[11px] text-slate-500">Chọn 1 hoặc nhiều file cùng lúc (tự phân loại: Chi tiết đội · Thu mua · Toàn công ty)</p>
              </div>
            </div>
            {parsingReports && <RefreshCw className="w-4 h-4 text-emerald-600 animate-spin" />}
          </div>

          <div
            onClick={() => reportInputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              if (e.dataTransfer.files?.length) void handleUploadReports(e.dataTransfer.files)
            }}
            className="border-2 border-dashed border-emerald-200 hover:border-emerald-400 bg-emerald-50/40 hover:bg-emerald-50/70 rounded-xl p-4 text-center cursor-pointer transition-all"
          >
            <p className="text-xs font-bold text-emerald-800">
              Kéo thả hoặc nhấn để chọn <code className="bg-white px-1 rounded">SLRpt_SanLuongNgay*.xlsx</code> &amp;{" "}
              <code className="bg-white px-1 rounded">SLRpt_SLToanCongTy*.xlsx</code> &amp; báo cáo Thu mua
            </p>
            <p className="text-[11px] text-slate-500 mt-1">Chọn nhiều file Excel / PDF cùng lúc · nhận cả mẫu cũ <b>sl_mau</b> và file <b>TongHop</b> nhiều ngày</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
            <div
              className={`rounded-xl border p-2.5 ${
                slDoiReport ? "bg-emerald-50/70 border-emerald-200" : "bg-slate-50 border-slate-200"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-700">Chi tiết đội/xe</span>
                {slDoiReport ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                ) : (
                  <span className="text-[10px] font-bold text-amber-600">Chưa nạp</span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 truncate mt-0.5">
                {slDoiReport
                  ? `${slDoiReport.filename} (${slDoiReport.rows.length} dòng · ${isMultiDay ? `${availableDates.length} ngày` : formatDateDisplay(slDoiReport.detectedDate)})`
                  : "SLRpt_SanLuongNgay / Doi"}
              </p>
            </div>

            <div
              className={`rounded-xl border p-2.5 ${
                slCtyReport ? "bg-emerald-50/70 border-emerald-200" : "bg-slate-50 border-slate-200"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-700">Toàn công ty (Đối chiếu)</span>
                {slCtyReport ? (
                  <button
                    type="button"
                    onClick={() => setSlCtyReport(null)}
                    className="text-[10px] font-bold text-slate-500 hover:text-red-600"
                  >
                    Bỏ
                  </button>
                ) : (
                  <span className="text-[10px] font-medium text-slate-400">Tùy chọn</span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 truncate mt-0.5">
                {slCtyReport
                  ? `${slCtyReport.filename} (${slCtyReport.teamSummaries?.length || 0} đội)`
                  : "SLRpt_SLToanCongTy"}
              </p>
            </div>

            <div
              className={`rounded-xl border p-2.5 ${
                slThuMuaReport ? "bg-emerald-50/70 border-emerald-200" : "bg-slate-50 border-slate-200"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-700">Thu mua</span>
                {slThuMuaReport ? (
                  <button
                    type="button"
                    onClick={() => { setSlThuMuaReport(null); setPatchOverrides({}) }}
                    className="text-[10px] font-bold text-slate-500 hover:text-red-600"
                  >
                    Bỏ
                  </button>
                ) : (
                  <span className="text-[10px] font-medium text-slate-400">Nếu có</span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 truncate mt-0.5">
                {slThuMuaReport
                  ? `${slThuMuaReport.filename} (${slThuMuaReport.rows.length} lần cân · ${formatDateDisplay(slThuMuaReport.detectedDate)})`
                  : "Báo cáo sản lượng thu mua"}
              </p>
            </div>
          </div>

          {isMultiDay && (
            <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-2.5 space-y-1.5">
              <p className="text-[11px] font-bold text-sky-800">
                File có {availableDates.length} ngày — đối soát và lưu lần lượt từng ngày (lưu xong tự sang ngày kế tiếp).
              </p>
              <div className="flex flex-wrap gap-1.5">
                {availableDates.map((d) => {
                  const active = d === activeDate
                  const saved = savedDates.includes(d)
                  return (
                    <button
                      key={d}
                      type="button"
                      disabled={savingToDb}
                      onClick={() => { setPickedDate(d); setPatchOverrides({}) }}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold transition-all ${
                        active
                          ? "bg-sky-600 text-white border-sky-600"
                          : saved
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-white text-slate-700 border-slate-200 hover:border-sky-400"
                      }`}
                    >
                      {saved && <CheckCircle2 className="w-3 h-3" />}
                      {formatDateDisplay(d)}
                      <span className={active ? "text-sky-100" : "text-slate-400"}>· {countByDate.get(d) || 0}</span>
                    </button>
                  )
                })}
              </div>
              {slCtyReport && ctyDate && !ctyForDay && (
                <p className="text-[11px] text-amber-700">File Toàn công ty là ngày {formatDateDisplay(ctyDate)} — không đối chiếu cho ngày đang chọn.</p>
              )}
            </div>
          )}

          {thuMuaCheck && (
            <div className={`rounded-xl border p-2.5 text-[11px] space-y-0.5 ${
              thuMuaCheck.matched && thuMuaCheck.dateOk
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : "bg-amber-50 border-amber-200 text-amber-800"
            }`}>
              <p className="font-bold">
                Thu mua: {thuMuaCheck.fileTuoi.toLocaleString("vi-VN")} kg tươi · {thuMuaCheck.fileKho.toLocaleString("vi-VN")} kg khô
                {thuMuaCheck.ctyKho !== null && (
                  thuMuaCheck.matched
                    ? " — khớp dòng Thu mua của file Toàn công ty"
                    : ` — LỆCH file Toàn công ty (${(thuMuaCheck.ctyTuoi ?? 0).toLocaleString("vi-VN")} tươi · ${thuMuaCheck.ctyKho.toLocaleString("vi-VN")} khô)`
                )}
              </p>
              {!thuMuaCheck.dateOk && <p>File Thu mua không có lần cân nào ngày {formatDateDisplay(activeDate)}.</p>}
              {!thuMuaCheck.hasKhongEntry && (
                <p>Chưa có phiếu Điều xe thu mua (chứng nhận &quot;Không&quot;) — hệ thống sẽ tự tạo phiếu mới kèm các chuyến thu mua khi bấm Xác nhận.</p>
              )}
            </div>
          )}
        </div>

        {/* Khối 1B: Số thêm vô (Sản lượng tách thêm T) */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/90 shadow-xs p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
                <Layers className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-extrabold text-slate-800">
                  2. Bảng Số thêm vô (Tách thêm T)
                  {addedRows.length > 0 && (
                    <span className="ml-2 px-2 py-0.5 text-[11px] font-bold rounded-full bg-amber-100 text-amber-800">
                      {addedRows.length} dòng
                    </span>
                  )}
                </h2>
                <p className="text-[11px] text-slate-500">
                  Nếu ngày bình thường không có số thêm thì để trống bước này
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={parsingAdded}
                onClick={() => addedImageInputRef.current?.click()}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-bold transition-all disabled:opacity-50"
              >
                {parsingAdded ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <ImagePlus className="w-3.5 h-3.5" />}
                <span>Ảnh chụp (AI)</span>
              </button>
              <button
                type="button"
                disabled={parsingAdded}
                onClick={() => addedExcelInputRef.current?.click()}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold transition-all disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>
              <button
                type="button"
                onClick={handleAddManualRow}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-all"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Thêm dòng</span>
              </button>
              {addedRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setAddedRows([])
                    setPatchOverrides({})
                  }}
                  className="px-2 py-1.5 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50"
                >
                  Xóa hết
                </button>
              )}
            </div>
          </div>

          {addedRows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-center text-xs text-slate-500 flex flex-col sm:flex-row items-center justify-center gap-2">
              <ClipboardPaste className="w-4 h-4 text-slate-400" />
              <span>
                Chưa có dòng thêm vô — Có thể bấm <b>Ảnh chụp (AI)</b> chọn nhiều ảnh cùng lúc, nhấn{" "}
                <kbd className="px-1.5 py-0.5 bg-white border rounded text-[10px] font-bold">Ctrl+V</kbd> để dán ảnh, nạp Excel, hoặc bấm{" "}
                <b>Thêm dòng</b>.
              </span>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>Kiểm tra kỹ cột <b>Đội</b> (VD: 3,4 hoặc 7,5) và số thêm vô trước khi đồng bộ</span>
                <button
                  type="button"
                  onClick={() => setShowAllLatexCols((v) => !v)}
                  className="font-bold text-emerald-700 hover:underline"
                >
                  {showAllLatexCols ? "Thu gọn cột mủ" : "Hiện đủ 5 loại mủ (MN/Chén/ĐKhối)"}
                </button>
              </div>
              <div className="overflow-x-auto max-h-60 border border-slate-200 rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600 sticky top-0 z-10">
                    <tr>
                      <th className="px-2 py-1.5 text-left font-bold">Xe</th>
                      <th className="px-2 py-1.5 text-left font-bold">Đội / Đội nhỏ</th>
                      <th className="px-2 py-1.5 text-right font-bold text-slate-400">Thực tế tại đội</th>
                      {showAllLatexCols && (
                        <>
                          <th className="px-2 py-1.5 text-right font-bold">+ Mủ nước</th>
                          <th className="px-2 py-1.5 text-right font-bold">+ Mủ chén</th>
                        </>
                      )}
                      <th className="px-2 py-1.5 text-right font-bold text-amber-800">+ ĐChén</th>
                      {showAllLatexCols && <th className="px-2 py-1.5 text-right font-bold">+ ĐKhối</th>}
                      <th className="px-2 py-1.5 text-right font-bold text-amber-800">+ Dây</th>
                      <th className="px-2 py-1.5 text-center font-bold">Kiểm tra</th>
                      <th className="px-1.5 py-1.5"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {addedRows.map((r) => {
                      const val = addedValidationMap.get(r.id)
                      const hasWarn = Boolean(val?.unknownDoiNho || val?.invalidVehicle)
                      return (
                        <tr key={r.id} className={hasWarn ? "bg-rose-50/70" : "hover:bg-slate-50/70"}>
                          <td className="px-1.5 py-1">
                            <input
                              type="text"
                              value={r.raw_xe}
                              onChange={(e) => updateAddedRow(r.id, { raw_xe: e.target.value })}
                              placeholder="18A"
                              className="w-16 px-2 py-1 rounded-lg border border-slate-200 font-bold uppercase text-xs"
                            />
                          </td>
                          <td className="px-1.5 py-1">
                            <input
                              type="text"
                              value={r.doi_raw}
                              onChange={(e) => updateAddedRow(r.id, { doi_raw: e.target.value })}
                              placeholder="1 or 3,4"
                              className={`w-20 px-2 py-1 rounded-lg border text-xs font-bold ${
                                val?.unknownDoiNho ? "border-rose-400 bg-white text-rose-700" : "border-slate-200"
                              }`}
                            />
                          </td>
                          <td className="px-2 py-1 text-right text-slate-400 tabular-nums">
                            {(r.ref_dct_tuoi || 0) > 0 ? r.ref_dct_tuoi?.toLocaleString("vi-VN") : "—"}
                          </td>
                          {showAllLatexCols && (
                            <>
                              <td className="px-1.5 py-1">
                                <input
                                  type="number"
                                  value={r.add_mn_tuoi || ""}
                                  onChange={(e) => updateAddedRow(r.id, { add_mn_tuoi: Number(e.target.value) || 0 })}
                                  className="w-16 px-1.5 py-1 rounded-lg border border-slate-200 text-right text-xs"
                                />
                              </td>
                              <td className="px-1.5 py-1">
                                <input
                                  type="number"
                                  value={r.add_ct_tuoi || ""}
                                  onChange={(e) => updateAddedRow(r.id, { add_ct_tuoi: Number(e.target.value) || 0 })}
                                  className="w-16 px-1.5 py-1 rounded-lg border border-slate-200 text-right text-xs"
                                />
                              </td>
                            </>
                          )}
                          <td className="px-1.5 py-1">
                            <input
                              type="number"
                              value={r.add_dct_tuoi || ""}
                              onChange={(e) => updateAddedRow(r.id, { add_dct_tuoi: Number(e.target.value) || 0 })}
                              className="w-20 px-2 py-1 rounded-lg border border-amber-200 bg-amber-50/40 text-right font-bold text-xs"
                            />
                          </td>
                          {showAllLatexCols && (
                            <td className="px-1.5 py-1">
                              <input
                                type="number"
                                value={r.add_dkt_tuoi || ""}
                                onChange={(e) => updateAddedRow(r.id, { add_dkt_tuoi: Number(e.target.value) || 0 })}
                                className="w-16 px-1.5 py-1 rounded-lg border border-slate-200 text-right text-xs"
                              />
                            </td>
                          )}
                          <td className="px-1.5 py-1">
                            <input
                              type="number"
                              value={r.add_dt_tuoi || ""}
                              onChange={(e) => updateAddedRow(r.id, { add_dt_tuoi: Number(e.target.value) || 0 })}
                              className="w-16 px-1.5 py-1 rounded-lg border border-slate-200 text-right text-xs"
                            />
                          </td>
                          <td className="px-2 py-1 text-center">
                            {val?.unknownDoiNho ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-bold text-[10px]">
                                <AlertTriangle className="w-3 h-3" />
                                Đội nhỏ lạ {r.doi_nho}
                              </span>
                            ) : val?.invalidVehicle ? (
                              <span className="text-[10px] font-bold text-rose-600">Thiếu xe</span>
                            ) : val?.zeroAdded ? (
                              <span className="text-[10px] text-slate-400">Chưa nhập số</span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700">
                                <Check className="w-3 h-3" />
                                {r.doi_nho ? `Đội ${r.doi} (${r.doi_nho})` : `Đội ${r.doi ?? "?"}`}
                              </span>
                            )}
                          </td>
                          <td className="px-1.5 py-1 text-right">
                            <button
                              type="button"
                              onClick={() => removeAddedRow(r.id)}
                              className="p-1 text-slate-400 hover:text-rose-600 rounded-lg"
                              title="Xóa dòng"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── BƯỚC 2: CÁC BANNER ĐỐI SOÁT & SỬA TRỰC TIẾP ─────────────────────── */}
      {hasQlclRows && (
        <div className="space-y-3">
          {/* Banner khóa duyệt */}
          {dayApproval && (
            <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4 flex items-start gap-3">
              <Lock className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div className="text-xs text-rose-900 space-y-1">
                <p className="font-extrabold text-sm">
                  Ngày {formatDateDisplay(activeDate)} đã Duyệt sản lượng (bởi {dayApproval.ten})
                </p>
                <p>Hệ thống đang khóa ghi nhận Sản lượng và khóa cập nhật chuyến Điều xe. Cần hủy duyệt sản lượng ngày trước khi đồng bộ.</p>
              </div>
            </div>
          )}

          {dispatchEditBlockedByApproval && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3">
              <Lock className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-900 space-y-1">
                <p className="font-extrabold text-sm">Phiếu Điều xe ngày {formatDateDisplay(activeDate)} đã duyệt</p>
                <p>Tài khoản thường không thể tự chỉnh chuyến trên phiếu đã duyệt. Vui lòng liên hệ Admin hoặc bỏ chọn phần cập nhật Điều xe.</p>
              </div>
            </div>
          )}

          {dispatchEditBlockedByPerm && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-900">
                <p className="font-extrabold text-sm">Tài khoản chưa có quyền sửa Điều xe (dispatch.edit)</p>
                <p>Bạn vẫn có thể xem đối soát hoặc tải Excel, nhưng cần quyền Điều xe để đồng bộ thay đổi sang Phiếu Điều xe.</p>
              </div>
            </div>
          )}

          {dispatchBlockedByMissingEntry && !loadingDayContext && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-900">
                <p className="font-extrabold text-sm">
                  Chưa có Phiếu Điều xe nào cho ngày {formatDateDisplay(activeDate)}
                </p>
                <p>Vui lòng tạo Phiếu Điều xe kế hoạch cho ngày này trước, hoặc chỉ tải file Excel mẫu NM để đối chiếu.</p>
              </div>
            </div>
          )}

          {/* Banner đối chiếu chéo SL_cty vs SL_doi */}
          {crossCheck.hasCompanyFile && (
            <div
              className={`rounded-2xl border p-3.5 ${
                crossCheck.allMatched
                  ? "border-emerald-200 bg-emerald-50/70 text-emerald-900"
                  : "border-rose-300 bg-rose-50 text-rose-900"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-extrabold">
                  {crossCheck.allMatched ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-rose-600" />
                  )}
                  <span>
                    Đối chiếu chéo SL Toàn Công Ty ↔ SL Chi Tiết Đội:{" "}
                    {crossCheck.allMatched
                      ? `Khớp 100% cả ${crossCheck.teamDiffs.length} đội (${crossCheck.detailTotalDry.toLocaleString("vi-VN")} kg quy khô)`
                      : "Phát hiện chênh lệch giữa 2 file QLCL"}
                  </span>
                </div>
                {crossCheck.thuMuaDry > 0 && (
                  <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-bold">
                    Có phát sinh Thu mua: {crossCheck.thuMuaDry.toLocaleString("vi-VN")} kg khô
                  </span>
                )}
              </div>
              {crossCheck.dateMismatch && (
                <p className="text-xs text-rose-700 font-bold mt-1">
                  Cảnh báo: Ngày file Toàn công ty ({formatDateDisplay(crossCheck.ctyDate)}) khác file Chi tiết ({formatDateDisplay(crossCheck.doiDate)})!
                </p>
              )}
              {!crossCheck.allMatched && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {crossCheck.teamDiffs
                    .filter((t) => !t.matched)
                    .map((t) => (
                      <span
                        key={t.doi}
                        className="px-2.5 py-1 rounded-lg bg-white border border-rose-200 text-[11px] font-bold"
                      >
                        Đội {t.doi}: Cty {t.ctyDry} vs Chi tiết {t.doiDry} (Lệch {t.diffDry} kg)
                      </span>
                    ))}
                </div>
              )}
            </div>
          )}

          {/* Banner Đội nhỏ lạ */}
          {reconcile.hasUnknownDoiNho && (
            <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4 flex items-start gap-3">
              <XCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div className="text-xs text-rose-900 space-y-1">
                <p className="font-extrabold text-sm">Phát hiện Đội nhỏ lạ trong bảng Số thêm vô</p>
                <ul className="list-disc pl-4 space-y-0.5">
                  {reconcile.addedValidations
                    .filter((v) => v.unknownDoiNho)
                    .map((v) => (
                      <li key={v.id} className="font-bold">
                        {v.message} — Vui lòng kiểm tra và sửa lại trực tiếp ở bảng Số thêm vô phía trên.
                      </li>
                    ))}
                </ul>
              </div>
            </div>
          )}

          {/* Banner phát hiện phiếu Thu mua bị lưu nhầm Chứng nhận PEFC CS */}
          {reconcile.mislabeledThuMuaCount > 0 && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-900 space-y-1">
                <p className="font-extrabold text-sm">
                  Phát hiện {reconcile.mislabeledThuMuaCount} phiếu Điều xe Thu mua đang ghi sai Chứng nhận (&quot;PEFC CS&quot; thay vì &quot;Không&quot;)
                </p>
                <p>
                  Hệ thống đã tự loại phiếu thuần Thu mua (TM) này khỏi đối soát nông trường để không tạo chuyến C2/C3 giả. Bạn nên mở module <b>Điều xe</b> và đổi Chứng nhận phiếu đó sang <b>&quot;Không&quot;</b>.
                </p>
              </div>
            </div>
          )}

          {/* BANNER TRUNG TÂM: XÁC NHẬN & SỬA ĐIỀU XE NGAY TẠI CHỖ */}
          <div
            className={`rounded-2xl border p-4 space-y-3 ${
              reconcile.hasUnresolvedManualRoute || reconcile.hasBlockingErrors
                ? "border-amber-300 bg-amber-50/90"
                : reconcile.patches.length > 0
                  ? "border-sky-300 bg-sky-50/80"
                  : "border-emerald-300 bg-emerald-50/80"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                    reconcile.hasUnresolvedManualRoute
                      ? "bg-amber-100 text-amber-700"
                      : reconcile.patches.length > 0
                        ? "bg-sky-100 text-sky-700"
                        : "bg-emerald-100 text-emerald-700"
                  }`}
                >
                  <Truck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    {reconcile.phantomCount > 0
                      ? `Chế độ Tách Thêm (T): ${reconcile.realCount} dòng chính + ${reconcile.phantomCount} dòng tách thêm (T)`
                      : reconcile.patches.length > 0
                        ? `Phát hiện ${reconcile.patches.length} điều chỉnh trên Phiếu Điều xe`
                        : "Khớp 100% với Phiếu Điều xe — Không cần sửa Điều xe"}
                  </h3>
                  <p className="text-xs text-slate-600">
                    Tổng quy khô: Chính <b>{reconcile.totalRealDry.toLocaleString("vi-VN")}</b> kg
                    {reconcile.phantomCount > 0 && (
                      <>
                        {" "}+ Tách thêm (T) <b className="text-amber-700">{reconcile.totalPhantomDry.toLocaleString("vi-VN")}</b> kg
                      </>
                    )}{" "}
                    = <b>{reconcile.totalCombinedDry.toLocaleString("vi-VN")}</b> kg (Khớp QLCL)
                  </p>
                </div>
              </div>

              {reconcile.patches.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const targetEnabled = !allPatchesEnabled
                      const next: Record<string, PatchOverride> = { ...patchOverrides }
                      reconcile.patches.forEach((p) => {
                        next[p.id] = { ...(next[p.id] || {}), enabled: targetEnabled }
                      })
                      setPatchOverrides(next)
                    }}
                    className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700"
                  >
                    {allPatchesEnabled ? "Bỏ chọn tất cả" : `Chọn tất cả (${reconcile.patches.length})`}
                  </button>
                </div>
              )}
            </div>

            {/* Cảnh báo chặn lưu khi chuyến đội thiếu Phiên thu hoạch (EUDR) */}
            {reconcile.missingPhienCount > 0 && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span className="font-bold">
                  Còn {reconcile.missingPhienCount} chuyến đội chưa có Phiên thu hoạch (bắt buộc để gắn lô thu hoạch cho hồ sơ EUDR) — vui lòng chọn Phiên A/B/C/D trước khi lưu.
                </span>
              </div>
            )}

            {/* Cảnh báo cụ thể các mục đang chặn lưu (Điểm GN sai đội / thiếu tài xế / thiếu phiên) */}
            {reconcile.hasUnresolvedManualRoute && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <div className="space-y-0.5">
                  <p className="font-extrabold">
                    Còn {reconcile.patches.filter((p) => p.enabled && p.needs_manual_route).length} điều chỉnh chưa hoàn tất — chưa thể bấm Xác nhận &amp; Đồng bộ:
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {reconcile.patches
                      .filter((p) => p.enabled && p.needs_manual_route)
                      .map((p) => (
                        <li key={p.id}>
                          <b>Xe {p.so_xe} (Đội {p.doi ?? "?"})</b>: {(p.unresolvedReasons || []).join(", ") || "Cần kiểm tra lại thông tin chuyến"}
                        </li>
                      ))}
                  </ul>
                </div>
              </div>
            )}

            {/* Danh sách các đề xuất sửa/thêm trực tiếp trên Banner */}
            {reconcile.patches.length > 0 && (
              <div className="space-y-2">
                {reconcile.patches.map((p) => {
                  const isTmPatch = Boolean(p.is_thu_mua || p.doi === 0)
                  const teamPoints = deliveryPoints.filter((dp) => !p.doi || dp.doi === p.doi)
                  const selectablePoints = teamPoints.length > 0 ? teamPoints : deliveryPoints
                  const doiNhoBadges = isTmPatch ? [] : resolveTripDoiNhos(p.diem_gn, deliveryPoints)
                  const patchDois = !isTmPatch && p.diem_gn.length > 0 ? getAllowedDoi(deliveryPoints, p.diem_gn) : []
                  const wrongDoiDiem = Boolean(!isTmPatch && p.doi && p.diem_gn.length > 0 && !patchDois.includes(p.doi))
                  const wrongTeamPoints = !isTmPatch && p.doi
                    ? p.diem_gn.filter((code) => {
                        const dp = deliveryPoints.find((d) => d.ma_lo === code)
                        return dp ? dp.doi !== p.doi : false
                      })
                    : []
                  const patchHasPhien = isTmPatch || hasValidPhien(p.phien, p.stops_detail, p.diem_gn)
                  const hasPerStopPhien =
                    !isTmPatch &&
                    Boolean(p.stops_detail?.some((s) => normalizePhienList(s.phien).length > 0))
                  const normPhien = isTmPatch ? [] : normalizePhienList(p.phien)
                  const resolvedLots =
                    !isTmPatch && p.diem_gn.length > 0
                      ? buildLoThuHoach(p.diem_gn, p.phien, deliveryPoints, p.stops_detail)
                      : []
                  return (
                    <div
                      key={p.id}
                      className={`rounded-xl border bg-white p-3 space-y-2 ${
                        p.enabled && p.needs_manual_route
                          ? "border-rose-300 ring-1 ring-rose-200"
                          : p.enabled
                            ? "border-slate-200"
                            : "border-slate-200 opacity-60"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer font-bold">
                            <input
                              type="checkbox"
                              checked={p.enabled}
                              onChange={(e) => updatePatchOverride(p.id, { enabled: e.target.checked })}
                              className="rounded border-slate-300 text-emerald-600"
                            />
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                                p.kind === "add_phantom_trip"
                                  ? "bg-amber-100 text-amber-800"
                                  : p.kind === "swap_vehicle"
                                    ? "bg-sky-100 text-sky-800"
                                    : p.create_new_entry
                                      ? "bg-emerald-100 text-emerald-800"
                                      : isTmPatch
                                        ? "bg-teal-100 text-teal-800"
                                        : "bg-indigo-100 text-indigo-800"
                              }`}
                            >
                              {p.kind === "add_phantom_trip"
                                ? "Thêm chuyến tách thêm (T)"
                                : p.kind === "swap_vehicle"
                                  ? "Đổi xe Điều xe"
                                  : p.kind === "update_trip"
                                    ? "Sửa Điểm GN / Đội"
                                    : p.create_new_entry
                                      ? "Tạo phiếu Thu mua (Không)"
                                      : isTmPatch
                                        ? "Thêm chuyến Thu mua"
                                        : "Thêm chuyến mới"}
                            </span>
                          </label>
                          <span className="font-semibold text-slate-700">{p.reason}</span>
                        </div>
                        <span className="text-[11px] font-bold text-slate-500">
                          {p.line} · {isTmPatch ? "Chứng nhận: Không" : `${p.so_km} km`}
                        </span>
                      </div>

                      {/* Controls sửa trực tiếp ngay trên Banner */}
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1 text-xs">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-400 uppercase mb-0.5">
                            Số xe
                          </label>
                          <select
                            value={p.so_xe}
                            onChange={(e) => handlePatchVehicleChange(p, e.target.value)}
                            className="w-full px-2 py-1.5 rounded-lg border border-slate-200 font-bold bg-slate-50"
                          >
                            {!vehicleOptions.some((v) => v.code === p.so_xe) && (
                              <option value={p.so_xe}>{p.so_xe}</option>
                            )}
                            {vehicleOptions.map((v) => (
                              <option key={v.code} value={v.code}>
                                {v.code}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-slate-400 uppercase mb-0.5">
                            Chuyến
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={p.chuyen}
                            onChange={(e) =>
                              updatePatchOverride(p.id, { chuyen: Math.max(1, Number(e.target.value) || 1) })
                            }
                            className="w-full px-2 py-1.5 rounded-lg border border-slate-200 font-bold bg-slate-50"
                          />
                        </div>

                        <div className="col-span-2 sm:col-span-1">
                          <label className="block text-[10px] font-bold text-slate-400 uppercase mb-0.5">
                            Tài xế
                          </label>
                          <input
                            list={`drivers-${p.id}`}
                            value={p.tai_xe}
                            onChange={(e) => updatePatchOverride(p.id, { tai_xe: e.target.value })}
                            placeholder={isTmPatch ? THU_MUA_UNKNOWN : "Chọn / nhập tài xế"}
                            className={`w-full px-2 py-1.5 rounded-lg border font-medium ${
                              !isTmPatch && !p.tai_xe.trim() && p.enabled
                                ? "border-rose-400 bg-rose-50"
                                : "border-slate-200 bg-slate-50"
                            }`}
                          />
                          <datalist id={`drivers-${p.id}`}>
                            {driverOptions.map((d) => (
                              <option key={d} value={d} />
                            ))}
                          </datalist>
                        </div>

                        <div className="col-span-2">
                          <label className="block text-[10px] font-bold text-slate-400 uppercase mb-0.5">
                            Điểm giao nhận {doiNhoBadges.length > 0 ? `(Đội nhỏ: ${doiNhoBadges.join(", ")})` : ""}
                          </label>
                          {isTmPatch ? (
                            <span className="inline-block px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 text-slate-600 text-xs font-semibold">
                              {THU_MUA_UNKNOWN} (Thu mua)
                            </span>
                          ) : (
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`px-2 py-1 rounded-lg border text-xs font-bold ${
                                  (p.diem_gn.length === 0 || wrongDoiDiem) && p.enabled
                                    ? "border-rose-400 bg-rose-50 text-rose-700"
                                    : "border-slate-200 bg-slate-50 text-slate-700"
                                }`}
                              >
                                {p.diem_gn.length > 0 ? p.diem_gn.join(" → ") : "Chưa chọn điểm GN"}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingDiemPatchId((cur) => (cur === p.id ? null : p.id))
                                }
                                className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px]"
                              >
                                {editingDiemPatchId === p.id ? "Đóng" : "Chọn điểm GN"}
                              </button>
                              {wrongDoiDiem && p.enabled && (
                                <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-extrabold">
                                  Sai Đội (cần chọn điểm Đội {p.doi})
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Chọn Phiên thu hoạch (bắt buộc cho EUDR đối với chuyến đội) */}
                      {!isTmPatch && (
                        <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                          <span className="text-[10px] font-bold text-slate-500 uppercase">
                            Phiên thu hoạch (EUDR):
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {PHIEN_OPTIONS.map((opt) => {
                              const active = !hasPerStopPhien && normPhien.includes(opt)
                              return (
                                <button
                                  key={opt}
                                  type="button"
                                  onClick={() => togglePatchPhien(p, opt)}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all ${
                                    active
                                      ? "bg-emerald-600 text-white border-emerald-600"
                                      : !patchHasPhien && p.enabled
                                        ? "bg-rose-50 text-rose-700 border-rose-300 hover:border-emerald-400"
                                        : "bg-white text-slate-700 border-slate-200 hover:border-emerald-400"
                                  }`}
                                >
                                  {opt}
                                </button>
                              )
                            })}
                          </div>
                          {!patchHasPhien ? (
                            <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-extrabold">
                              Chưa chọn phiên (bắt buộc EUDR)
                            </span>
                          ) : resolvedLots.length > 0 ? (
                            <span
                              title={resolvedLots.join(", ")}
                              className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold"
                            >
                              {resolvedLots.length} lô EUDR
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-extrabold">
                              0 lô EUDR (kiểm tra điểm GN)
                            </span>
                          )}
                          {hasPerStopPhien && patchHasPhien && (
                            <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-semibold">
                              Theo từng điểm: {formatTripPhien(p.phien, p.stops_detail, p.diem_gn)}
                            </span>
                          )}
                        </div>
                      )}

                      {!isTmPatch && editingDiemPatchId === p.id && (
                        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap gap-1.5">
                          {wrongTeamPoints.map((code) => {
                            const dp = deliveryPoints.find((d) => d.ma_lo === code)
                            return (
                              <button
                                key={`wrong_${code}`}
                                type="button"
                                onClick={() => togglePatchDiemGn(p, code)}
                                className="px-2.5 py-1 rounded-lg text-xs font-bold border bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100 transition-all"
                              >
                                {code} (Đ{dp?.doi ?? "?"} sai Đội — bấm để bỏ)
                              </button>
                            )
                          })}
                          {selectablePoints.map((dp) => {
                            const active = p.diem_gn.includes(dp.ma_lo)
                            return (
                              <button
                                key={dp.ma_lo}
                                type="button"
                                onClick={() => togglePatchDiemGn(p, dp.ma_lo)}
                                className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-all ${
                                  active
                                    ? "bg-emerald-600 text-white border-emerald-600"
                                    : "bg-white text-slate-700 border-slate-200 hover:border-emerald-400"
                                }`}
                              >
                                {dp.ma_lo} (Đ{dp.doi}
                                {dp.doi_nho ? `/${dp.doi_nho}` : ""})
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* ── THANH CHUYỂN TAB XEM TRƯỚC & BỘ LỌC ─────────────────────────── */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-2xl border border-slate-200/90 shadow-xs">
            <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setPreviewTab("output")}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all ${
                  previewTab === "output" ? "bg-white text-emerald-700 shadow-xs" : "text-slate-600"
                }`}
              >
                Bảng Sản lượng sau tách ({reconcile.rows.length})
              </button>
              <button
                type="button"
                onClick={() => setPreviewTab("dispatch")}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all ${
                  previewTab === "dispatch" ? "bg-white text-sky-700 shadow-xs" : "text-slate-600"
                }`}
              >
                Phiếu Điều xe sau chỉnh ({previewDispatchEntries.reduce((s, e) => s + e.nextRows.length, 0)} chuyến)
              </button>
            </div>

            {previewTab === "output" && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Tìm số xe..."
                    value={searchVeh}
                    onChange={(e) => setSearchVeh(e.target.value)}
                    className="pl-8 pr-3 py-1.5 text-xs font-bold rounded-xl border border-slate-200 bg-slate-50 w-36"
                  />
                </div>
                <select
                  value={filterDoi}
                  onChange={(e) => setFilterDoi(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-bold rounded-xl border border-slate-200 bg-slate-50"
                >
                  <option value="ALL">Tất cả Đội</option>
                  <option value="0">Thu mua</option>
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={String(d)}>
                      Đội {d}
                    </option>
                  ))}
                </select>
                <select
                  value={filterPhantom}
                  onChange={(e) => setFilterPhantom(e.target.value as "ALL" | "REAL" | "PHANTOM")}
                  className="px-2.5 py-1.5 text-xs font-bold rounded-xl border border-slate-200 bg-slate-50"
                >
                  <option value="ALL">Chính + Tách thêm (T)</option>
                  <option value="REAL">Chỉ dòng chính</option>
                  <option value="PHANTOM">Chỉ dòng tách thêm (T)</option>
                </select>
              </div>
            )}

            <div className="flex flex-col items-end gap-1">
              <button
                type="button"
                disabled={!canCommit || savingToDb}
                onClick={handleCommitAll}
                title={!canCommit && commitBlockReasons.length > 0 ? commitBlockReasons.join("\n") : undefined}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-xs sm:text-sm font-extrabold shadow-sm transition-all"
              >
                {savingToDb ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span>
                  {savingToDb
                    ? "Đang đồng bộ..."
                    : reconcile.patches.some((p) => p.enabled)
                      ? "Xác nhận & Đồng bộ Điều xe + Sản lượng"
                      : "Lưu Sản lượng & Đồng bộ Điều xe"}
                </span>
              </button>
              {!canCommit && commitBlockReasons.length > 0 && reconcile.rows.length > 0 && (
                <span className="text-[11px] font-bold text-rose-600 text-right max-w-md">
                  Đang bị khóa: {commitBlockReasons[0]}
                </span>
              )}
            </div>
          </div>

          {/* ── TAB 1: BẢNG SẢN LƯỢNG SAU TÁCH (MẪU NM) ────────────────────── */}
          {previewTab === "output" && (
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
              <ResponsiveTableWrapper>
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2.5 text-left font-bold">Đội</th>
                      <th className="px-3 py-2.5 text-left font-bold">Xe (NM)</th>
                      <th className="px-3 py-2.5 text-center font-bold">Chuyến</th>
                      <th className="px-3 py-2.5 text-left font-bold">Tài xế / Điểm GN</th>
                      <th className="px-3 py-2.5 text-right font-bold">ĐChén Tươi</th>
                      <th className="px-3 py-2.5 text-right font-bold">DRC%</th>
                      <th className="px-3 py-2.5 text-right font-bold">ĐChén Khô</th>
                      <th className="px-3 py-2.5 text-right font-bold">Mủ dây Tươi</th>
                      <th className="px-3 py-2.5 text-right font-bold">Mủ dây Khô</th>
                      <th className="px-3 py-2.5 text-right font-bold">Tổng Khô</th>
                      <th className="px-3 py-2.5 text-center font-bold">Ghi chú</th>
                      <th className="px-3 py-2.5 text-left font-bold">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredOutputRows.map((r: ReconciledRow) => {
                      const thuMua = isThuMuaRow(r)
                      const nmCode = thuMua || r.chuyen <= 1 ? r.base_xe : `${r.base_xe}${r.chuyen}`
                      const drcDisplay = r.dct_drc || r.mn_drc || r.ct_drc || r.dkt_drc || 0
                      return (
                        <tr
                          key={r.uid}
                          className={
                            r.blockingErrors.length > 0
                              ? "bg-rose-50/70"
                              : r.is_phantom
                                ? "bg-amber-50/60"
                                : "hover:bg-slate-50/70"
                          }
                        >
                          <td className="px-3 py-2 font-bold text-slate-700">
                            {r.doi === 0 ? "Thu mua" : `Đội ${r.doi}`}
                          </td>
                          <td className="px-3 py-2 font-extrabold text-slate-900">{nmCode}</td>
                          <td className="px-3 py-2 text-center font-bold text-slate-600">C{r.chuyen}</td>
                          <td className="px-3 py-2">
                            <div className="font-semibold text-slate-800">
                              {r.tai_xe || (thuMua ? THU_MUA_UNKNOWN : "—")}
                            </div>
                            {thuMua ? (
                              <div className="text-[10px] text-slate-500">Điểm GN: {THU_MUA_UNKNOWN}</div>
                            ) : (
                              <div className="text-[10px] text-slate-500">
                                {r.diem_gn.length > 0 ? r.diem_gn.join(" → ") : "Chưa có điểm GN"}
                                {hasValidPhien(r.phien, r.stops_detail, r.diem_gn) ? (
                                  <span> · {formatTripPhien(r.phien, r.stops_detail, r.diem_gn)}</span>
                                ) : (
                                  <span className="text-rose-600 font-bold"> · Chưa có phiên EUDR</span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums font-semibold">
                            {r.dct_tuoi ? r.dct_tuoi.toLocaleString("vi-VN") : "—"}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                            {drcDisplay ? drcDisplay : "—"}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums font-semibold text-emerald-700">
                            {r.dct_kho ? r.dct_kho.toLocaleString("vi-VN") : "—"}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {r.dt_tuoi ? r.dt_tuoi.toLocaleString("vi-VN") : "—"}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-emerald-700">
                            {r.dt_kho ? r.dt_kho.toLocaleString("vi-VN") : "—"}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums font-extrabold text-slate-900">
                            {r.tong_kho.toLocaleString("vi-VN")}
                          </td>
                          <td className="px-3 py-2 text-center">
                            {r.is_phantom ? (
                              <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-extrabold text-[11px]">
                                T
                              </span>
                            ) : (
                              <span className="text-slate-400">{r.ghi_chu || "—"}</span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            {r.blockingErrors.length > 0 ? (
                              <span className="text-rose-700 font-bold">{r.blockingErrors[0]}</span>
                            ) : r.warnings.length > 0 ? (
                              <span className="text-amber-700 font-medium">{r.warnings[0]}</span>
                            ) : r.status === "needs_input" ? (
                              <span className="text-rose-700 font-bold">
                                {patchByOutputUid.get(r.uid)?.unresolvedReasons?.[0] ||
                                  (!thuMua && !hasValidPhien(r.phien, r.stops_detail, r.diem_gn)
                                    ? "Chưa chọn phiên EUDR"
                                    : "Cần bổ sung")}
                              </span>
                            ) : r.status === "auto_patch" ? (
                              <span className="text-sky-700 font-bold">Tự cập nhật ĐX</span>
                            ) : (
                              <span className="text-emerald-700 font-bold">Sẵn sàng</span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </ResponsiveTableWrapper>
            </div>
          )}

          {/* ── TAB 2: XEM TRƯỚC PHIẾU ĐIỀU XE SAU ĐIỀU CHỈNH ───────────────── */}
          {previewTab === "dispatch" && (
            <div className="space-y-4">
              {previewDispatchEntries.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-500">
                  Chưa có Phiếu Điều xe nào cho ngày {formatDateDisplay(activeDate)}.
                </div>
              ) : (
                previewDispatchEntries.map(({ entry, nextRows, patchCount, isNewEntry }) => {
                  const isTmEntry = isThuMuaDispatchEntry(entry)
                  return (
                  <div key={entry.id} className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
                    <div className={`px-4 py-3 border-b border-slate-200 flex items-center justify-between ${isNewEntry ? "bg-emerald-50/70" : "bg-slate-50"}`}>
                      <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold text-slate-800">
                        <span>
                          Phiếu Điều xe · {entry.day_chuyen || "Mủ tạp"} · Chứng nhận: {entry.chung_nhan || "PEFC CS"} · Ngày {formatDateDisplay(activeDate)}
                        </span>
                        {isNewEntry && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">
                            Tạo phiếu mới
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-bold text-sky-700">
                        {nextRows.length} chuyến ({patchCount} {isNewEntry ? "chuyến mới" : "thay đổi sẽ áp dụng"})
                      </span>
                    </div>
                    <ResponsiveTableWrapper>
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50/70 text-slate-600 border-b border-slate-200">
                          <tr>
                            <th className="px-3 py-2 text-left font-bold">Đội</th>
                            <th className="px-3 py-2 text-left font-bold">Điểm GN</th>
                            <th className="px-3 py-2 text-left font-bold">Phiên</th>
                            <th className="px-3 py-2 text-left font-bold">Số xe</th>
                            <th className="px-3 py-2 text-center font-bold">Chuyến</th>
                            <th className="px-3 py-2 text-left font-bold">Tài xế</th>
                            <th className="px-3 py-2 text-right font-bold">km</th>
                            <th className="px-3 py-2 text-center font-bold">Ký hiệu KT</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {nextRows.map((row, idx) => {
                            const ghiChu = String(row.ghi_chu || "").trim()
                            const isT = ghiChu.toUpperCase() === "T"
                            const isNew = String(row.uid || "").startsWith("rc_")
                            const diemGn = Array.isArray(row.diem_gn) ? row.diem_gn.map(String) : []
                            const phien = Array.isArray(row.phien) ? row.phien.map(String) : []
                            const stopsDetail = Array.isArray(row.stops_detail)
                              ? (row.stops_detail as Array<{ diem: string; phien: string[] }>)
                              : null
                            const loCount = Array.isArray(row.lo_thu_hoach) ? row.lo_thu_hoach.length : 0
                            const dois = Array.isArray(row.doi) ? row.doi.map(Number) : []
                            return (
                              <tr
                                key={`${String(row.uid || idx)}_${idx}`}
                                className={isT ? "bg-amber-50/70" : isNew ? "bg-sky-50/60" : ""}
                              >
                                <td className="px-3 py-2 font-bold text-slate-700">
                                  {isTmEntry ? "Thu mua" : dois.length > 0 ? `Đội ${dois.join(", ")}` : "—"}
                                </td>
                                <td className="px-3 py-2 font-semibold">
                                  {diemGn.length > 0 ? diemGn.join(" → ") : isTmEntry ? THU_MUA_UNKNOWN : "—"}
                                </td>
                                <td className="px-3 py-2 text-slate-600">
                                  {isTmEntry ? (
                                    <span className="text-slate-400">Không áp dụng</span>
                                  ) : !hasValidPhien(phien, stopsDetail, diemGn) ? (
                                    <span className="text-rose-600 font-bold">Chưa có phiên!</span>
                                  ) : (
                                    <span>
                                      {formatTripPhien(phien, stopsDetail, diemGn)}
                                      <span className="ml-1 text-[10px] text-emerald-700 font-semibold">
                                        ({loCount} lô)
                                      </span>
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2 font-extrabold text-slate-900">
                                  {String(row.so_xe || "")}
                                  {isNew && (
                                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 text-[10px] font-bold">
                                      Mới
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-center font-bold">C{Number(row.chuyen || 1)}</td>
                                <td className="px-3 py-2 text-slate-700">
                                  {String(row.tai_xe || (isTmEntry ? THU_MUA_UNKNOWN : "—"))}
                                </td>
                                <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                                  {Number(row.so_km || 0)}
                                </td>
                                <td className="px-3 py-2 text-center">
                                  {isT ? (
                                    <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-extrabold text-[11px]">
                                      T
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">{ghiChu || "—"}</span>
                                  )}
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </ResponsiveTableWrapper>
                  </div>
                  )
                })
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
