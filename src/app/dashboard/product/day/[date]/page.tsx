"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { BadgeCheck, Boxes, CalendarDays, Download, FileText, ListChecks, PenLine, Send, Share2, ShieldCheck } from "lucide-react"
import { supabase } from "@/lib/supabase"
import { hasPermission, hydrateActiveSession } from "@/lib/auth"
import { formatStorageDate } from "@/lib/storage-detail"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { normalizeLotStatus } from "@/app/dashboard/product/shared"
import {
  buildDailyPreviewBytes,
  buildDailyReport,
  loadDailyReportDraft,
  loadReportLockState,
  loadReportSnapshotBytes,
  resolveShiftReport,
  shiftBundleBytes,
  rebuildSignableDaily,
  type DailyReportDraft,
  type ShiftReportBundle,
} from "@/app/dashboard/product/confirm/report-bundle"
import { DailyReportInputForm } from "@/app/dashboard/product/confirm/daily-report-input-form"
import type { DailyReportInputs } from "@/app/dashboard/product/confirm/daily-report-pdf"
import { downloadShiftReportPdfDoc, shareShiftReportImage } from "@/app/dashboard/product/confirm/shift-report-pdf"
import type { DayLockState } from "@/app/dashboard/product/confirm/report-snapshots"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { moduleThemeClass } from "@/app/dashboard/_components/doc-ui/module-theme"
import { DetailSplitLayout } from "@/app/dashboard/_components/doc-ui/detail-split-layout"
import { DetailPageHeader, HeaderButton } from "@/app/dashboard/_components/doc-ui/detail-page-header"
import { DocViewer } from "@/app/dashboard/_components/doc-ui/doc-viewer"
import { useIsDesktop } from "@/app/dashboard/_components/doc-ui/use-is-desktop"
import { InspectorCard, MetaList, MetaRow, StatusSummaryBar } from "@/app/dashboard/_components/doc-ui/inspector-card"
import { SignActionBox, type SignAction } from "@/app/dashboard/_components/doc-ui/sign-action-box"
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs"
import { dayChuyenForCsr } from "@/lib/product-lot-config"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"
import { authFetch } from "@/lib/auth-fetch"
import { fetchSecureUrl, openSecureFile } from "@/app/dashboard/_components/secure-file-open"
import { DryerSheetViewer, dryerSheetFileName, fetchDryerSheet, hasSheetRows, resolveDryerSheetPdf } from "./_components/dryer-sheet-viewer"
import { DRYER_LINES, type DryerLine } from "@/lib/dryer/config"
import { DRYER_SHEET_FORMS, DRYER_SHEETS, isDryerSheetForm, type DryerSheetForm } from "@/lib/dryer/sheet-doc"
import type { DryerSheet } from "@/app/dashboard/product/confirm/dryer-sheet-actions"
import { ProductReportSignDialog } from "@/app/dashboard/product/_components/report-sign-dialog"

type SignKind = "F11" | "F12"
type DaySignItem = {
  kind: SignKind
  maTaiLieu: string
  tenPhieu: string
  snapshotId: string | null
  signable: boolean
  request: { yeu_cau_ky_id: string; trang_thai: "cho_ky" | "tra_ve" | "da_ky" | "huy"; file_hien_tai: string | null } | null
  staleSignedYeuCauId: string | null
}
const SIGN_STATUS: Record<string, { tone: "pending" | "returned" | "valid" | "draft"; label: string }> = {
  cho_ky: { tone: "pending", label: "Đang ký" },
  tra_ve: { tone: "returned", label: "Bị trả về" },
  da_ky: { tone: "valid", label: "Đã ký" },
}

/**
 * Trang chi tiết NGÀY thành phẩm (2026-10-26): nhúng Phiếu thành phẩm F09 của cả ngày (tất cả lô,
 * tất cả ca) — cùng nội dung nút "Phiếu báo thành phẩm" ở danh sách, kể cả quy tắc bản cứng khi ngày
 * đã khóa đủ ca (resolveShiftReport). Chỉ XEM; thêm/sửa/xoá/khóa ca vẫn ở `/dashboard/product`.
 */

type DayTx = {
  id: string
  ca: string | null
  ngan_id: string | null
  so_banh: number | null
  so_kg: number | null
  created_at: string | null
  lots: {
    id: string
    ma_lo: string
    loai_csr: string | null
    loai_banh: number | null
    boc: string | null
    trang_thai: string | null
    day_chuyen?: string | null
  } | null
}

const LINE_ORDER = ["Mủ tạp", "Mủ nước"]

type LotSummary = {
  lotId: string
  maLo: string
  loaiCsr: string
  loaiBanh: number
  boc: string
  trangThai: string
  banh: number
  kg: number
  nganIds: string[]
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
// Mirror REPORT_SHIFT_PERMISSIONS (confirm/report-access.ts) — server kiểm lại lần nữa.
const REPORT_SHIFT_PERMS = ["product.create", "product.confirm_scan", "product.approve_shift"]
const num = (v: number | null | undefined) => Number(v || 0)
const fmtKg = (v: number) => `${Math.round(v || 0).toLocaleString("vi-VN")} kg`
const chip = "rounded-full bg-white/80 border border-slate-200 px-2.5 py-0.5 text-[12px] font-semibold text-slate-600"

export default function ProductDayDetailPage() {
  const params = useParams<{ date: string }>()
  const date = typeof params?.date === "string" ? params.date : ""
  const validDate = DATE_RE.test(date)
  const isDesktop = useIsDesktop()

  const [factoryId, setFactoryId] = useState<string | null>(null)
  const [canReport, setCanReport] = useState(false)
  const [canReportDaily, setCanReportDaily] = useState(false)
  const [signItems, setSignItems] = useState<DaySignItem[]>([])
  const [signDialog, setSignDialog] = useState<SignKind | null>(null)
  const [txs, setTxs] = useState<DayTx[]>([])
  const [ngans, setNgans] = useState<Record<string, string>>({})
  const [lockState, setLockState] = useState<DayLockState | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [mobileTab, setMobileTab] = useState<"doc" | "info">("doc")
  const [docTab, setDocTab] = useState<"file" | "F11" | "F12" | DryerSheetForm | "lots">("file")
  // Phiếu lò sấy từng dây chuyền (F05 + F13, F06 + F13): 1 phiếu / ngày gom mọi ca. undefined = đang tải, null = ngày không có.
  const [dryerSheets, setDryerSheets] = useState<Partial<Record<DryerLine, DryerSheet | null>>>({})
  const [dryerError, setDryerError] = useState<string | null>(null)
  // ?tab=F11 | F12 | F05 | F06 | F07 | F07MN | F13 | F13MN | lots (chip ký ở danh sách, thanh xem trước, QR trên phiếu) — đọc 1 lần.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const t = q.get("tab")?.toUpperCase()
    if (t === "F11" || t === "F12" || isDryerSheetForm(t)) setDocTab(t)
    else if (t === "LOTS") setDocTab("lots")
  }, [])
  const [bundle, setBundle] = useState<ShiftReportBundle | null>(null)
  const [bundleEmpty, setBundleEmpty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null)
  // Bundle dùng lại cho Tải PDF / Chia sẻ, không dựng lại lần 2.
  const bundleRef = useRef<ShiftReportBundle | null>(null)
  // Dữ liệu Báo cáo ngày (F11 + F12) cho bản xem trước / lập tại tab — tải 1 lần, dùng chung 2 tab (2026-12-07).
  const draftPromiseRef = useRef<Promise<DailyReportDraft> | null>(null)
  const [draft, setDraft] = useState<DailyReportDraft | null>(null)
  const [draftError, setDraftError] = useState<string | null>(null)
  const [creatingDaily, setCreatingDaily] = useState(false)
  const [draftVersion, setDraftVersion] = useState(0)

  const showToast = useCallback((msg: string, ok = true) => {
    setToast({ msg, ok })
    window.setTimeout(() => setToast(null), 3500)
  }, [])

  // Trạng thái ký số F11 / F12 (GĐ4). Lỗi (chưa chạy migration...) ⇒ coi như chưa có.
  const loadSigning = useCallback(async () => {
    if (!validDate) return
    try {
      const res = await authFetch(`/api/product/report-sign?ngay=${date}`)
      if (!res.ok) return
      const json = (await res.json()) as { items?: DaySignItem[] }
      setSignItems(json.items || [])
    } catch {
      /* bỏ qua */
    }
  }, [date, validDate])

  const load = useCallback(async () => {
    if (!validDate) {
      setLoading(false)
      return
    }
    setLoading(true)
    setLoadError(null)
    try {
      const { user } = await hydrateActiveSession()
      if (!user) {
        window.location.replace(`/login?next=${encodeURIComponent(`/dashboard/product/day/${date}${window.location.search}`)}`)
        return
      }
      if (!hasPermission(user, "product.view")) {
        window.location.replace("/dashboard")
        return
      }
      const fid = user.factory_id
      if (!fid) {
        setLoadError("Tài khoản chưa được gán nhà máy.")
        return
      }
      setFactoryId(fid)
      setCanReport(user.role === "admin" || REPORT_SHIFT_PERMS.some((p) => hasPermission(user, p)))
      setCanReportDaily(user.role === "admin" || hasPermission(user, "product.report_daily"))

      const [rows, lock] = await Promise.all([
        fetchAllPaginated<DayTx>((from, to) =>
          supabase
            .from("lot_transactions")
            .select("id, ca, ngan_id, so_banh, so_kg, created_at, lots!inner(id, ma_lo, loai_csr, loai_banh, boc, trang_thai, day_chuyen)")
            .eq("lots.factory_id", fid)
            .eq("ngay_nhap", date)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to)
            .then((r) => ({ data: (r.data || []) as unknown as DayTx[], error: r.error })),
        ),
        loadReportLockState(fid, date),
      ])
      setTxs(rows)
      setLockState(lock)
      void loadSigning()
      setDryerError(null)
      for (const line of DRYER_LINES) {
        const put = (s: DryerSheet | null) => setDryerSheets((cur) => ({ ...cur, [line]: s }))
        fetchDryerSheet(fid, date, line).then(put, (err) => {
          put(null)
          setDryerError(err instanceof Error ? err.message : "Không tải được phiếu lò sấy.")
        })
      }
      const nganIds = [...new Set(rows.map((r) => r.ngan_id).filter((v): v is string => Boolean(v)))]
      if (nganIds.length) {
        const { data } = await supabase.from("ngans").select("id, ten_ngan, ma_ngan").eq("factory_id", fid).in("id", nganIds)
        const map: Record<string, string> = {}
        for (const n of (data || []) as { id: string; ten_ngan: string | null; ma_ngan: string | null }[]) {
          map[n.id] = n.ma_ngan || n.ten_ngan || "—"
        }
        setNgans(map)
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Không tải được dữ liệu ngày.")
    } finally {
      setLoading(false)
    }
  }, [date, validDate, loadSigning])

  useEffect(() => {
    void load()
  }, [load])

  // Ca → lô (gộp các giao dịch cùng lô trong 1 ca).
  const byCa = useMemo(() => {
    const out = new Map<string, Map<string, LotSummary>>()
    for (const t of txs) {
      if (!t.lots) continue
      const ca = t.ca || "—"
      const lots = out.get(ca) ?? new Map<string, LotSummary>()
      const cur = lots.get(t.lots.id) ?? {
        lotId: t.lots.id,
        maLo: t.lots.ma_lo,
        loaiCsr: t.lots.loai_csr || "—",
        loaiBanh: num(t.lots.loai_banh),
        boc: t.lots.boc || "",
        trangThai: t.lots.trang_thai || "",
        banh: 0,
        kg: 0,
        nganIds: [],
      }
      cur.banh += num(t.so_banh)
      cur.kg += num(t.so_kg)
      if (t.ngan_id && !cur.nganIds.includes(t.ngan_id)) cur.nganIds.push(t.ngan_id)
      lots.set(t.lots.id, cur)
      out.set(ca, lots)
    }
    return [...out.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([ca, lots]) => ({ ca, lots: [...lots.values()] }))
  }, [txs])

  // F09 tách dây chuyền (2026-12-12): dây chuyền có thành phẩm trong ngày; ngày có bản cứng F09 GỘP cũ ⇒ 1 phiếu.
  const f09Lines = useMemo(() => {
    const set = new Set<string>()
    for (const t of txs) if (t.lots) set.add((t.lots.day_chuyen || "").trim() || dayChuyenForCsr(t.lots.loai_csr || ""))
    const rank = (d: string) => (LINE_ORDER.includes(d) ? LINE_ORDER.indexOf(d) : LINE_ORDER.length)
    return [...set].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, "vi"))
  }, [txs])
  const f09Legacy = !!(lockState?.fullyLocked && lockState.current?.F09)
  const [f09LinePick, setF09LinePick] = useState<string | null>(null)
  const f09Line = f09LinePick && f09Lines.includes(f09LinePick) ? f09LinePick : f09Lines[0] || "Mủ tạp"
  // Đổi dây chuyền ⇒ bỏ bundle cũ (Tải PDF / Chia sẻ lấy đúng phiếu đang xem).
  useEffect(() => {
    bundleRef.current = null
    setBundle(null)
    setBundleEmpty(false)
  }, [f09Line])

  const totalBanh = txs.reduce((s, t) => s + num(t.so_banh), 0)
  const totalKg = txs.reduce((s, t) => s + num(t.so_kg), 0)
  const lotCount = new Set(txs.map((t) => t.lots?.id).filter(Boolean)).size
  const ngayLabel = validDate ? formatStorageDate(date) : date

  const loadPdfBytes = useCallback(async () => {
    if (!factoryId) throw new Error("Chưa xác định nhà máy.")
    const b = await resolveShiftReport(factoryId, date, f09Line)
    bundleRef.current = b
    setBundle(b)
    setBundleEmpty(!b)
    if (!b) throw new Error("Ngày này chưa có dữ liệu thành phẩm.")
    return shiftBundleBytes(b)
  }, [factoryId, date, f09Line])

  // Bản cứng F09 hiện hành (ngày đã phê duyệt đủ ca) — ai có product.view cũng xem / tải được (2026-12-07).
  // Ngày cũ có bản GỘP ⇒ bản gộp; ngày mới ⇒ bản của dây chuyền đang chọn.
  const f09Saved = lockState?.fullyLocked ? lockState.current?.F09 || lockState.f09ByLine?.[f09Line] || null : null
  const f09SavedId = f09Saved?.id || null
  const loadF09SnapshotBytes = useCallback(async () => {
    if (!factoryId || !f09SavedId) throw new Error("Chưa có bản cứng.")
    return loadReportSnapshotBytes(factoryId, f09SavedId)
  }, [factoryId, f09SavedId])

  const getDailyDraft = useCallback(async (): Promise<DailyReportDraft> => {
    if (!factoryId) throw new Error("Chưa xác định nhà máy.")
    if (!draftPromiseRef.current) {
      draftPromiseRef.current = loadDailyReportDraft(factoryId, date)
        .then((d) => {
          setDraft(d)
          setDraftError(null)
          return d
        })
        .catch((err) => {
          draftPromiseRef.current = null
          setDraftError(err instanceof Error ? err.message : "Không tải được dữ liệu Báo cáo ngày.")
          throw err
        })
    }
    return draftPromiseRef.current
  }, [factoryId, date])

  const loadDailyPreview = useCallback(
    async (kind: "F11" | "F12") => {
      const d = await getDailyDraft()
      if (d.shift.sections.length === 0) throw new Error("Ngày này chưa có dữ liệu thành phẩm.")
      return buildDailyPreviewBytes(d, kind)
    },
    [getDailyDraft],
  )

  // Ô nhập dầu DO cần dữ liệu ngay cả khi khung xem PDF chưa hoạt động (mobile tab "Ký duyệt").
  useEffect(() => {
    const hasSnapshot = !!(lockState?.fullyLocked && lockState.current?.F11_F12)
    if ((docTab === "F11" || docTab === "F12") && canReportDaily && factoryId && !hasSnapshot) {
      void getDailyDraft().catch(() => {})
    }
  }, [docTab, canReportDaily, factoryId, getDailyDraft, draftVersion, lockState])

  // Bản cứng F11 / F12 tạo trước GĐ4 (không khung ký) ⇒ lập lại bản mới để gửi ký (2026-12-08).
  const [rebuilding, setRebuilding] = useState(false)
  const handleRebuildSignable = async () => {
    if (!factoryId) return
    if (!window.confirm("Lập lại bản cứng F11 / F12 có khung ký?\nSố liệu dựng lại từ dữ liệu hiện tại, dầu DO + ghi chú giữ như bản cũ. Bản cũ vẫn lưu làm lịch sử.")) return
    setRebuilding(true)
    try {
      await rebuildSignableDaily(factoryId, date)
      showToast("Đã lập lại bản cứng có khung ký — có thể Gửi ký.")
      draftPromiseRef.current = null
      setDraft(null)
      setDraftVersion((v) => v + 1)
      setLockState(await loadReportLockState(factoryId, date))
      void loadSigning()
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không lập lại được bản cứng.", false)
    } finally {
      setRebuilding(false)
    }
  }

  const handleCreateDaily = async (inputs: DailyReportInputs) => {
    if (!factoryId) return
    setCreatingDaily(true)
    try {
      const d = await getDailyDraft()
      const result = await buildDailyReport(d, inputs, { openTab: false })
      if (result.warning) showToast(result.warning, false)
      else showToast("Đã lập Báo cáo ngày và lưu bản cứng F11 / F12.")
      draftPromiseRef.current = null
      setDraft(null)
      setDraftVersion((v) => v + 1)
      const lock = await loadReportLockState(factoryId, date)
      setLockState(lock)
      void loadSigning()
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không lập được Báo cáo ngày.", false)
    } finally {
      setCreatingDaily(false)
    }
  }

  const ensureBundle = async (): Promise<ShiftReportBundle | null> => {
    if (bundleRef.current) return bundleRef.current
    if (!factoryId) return null
    if (!canReport) {
      // Người chỉ có quyền xem: chỉ bản cứng đã lưu.
      if (!f09Saved) return null
      const bytes = await loadReportSnapshotBytes(factoryId, f09Saved.id)
      const b: ShiftReportBundle = { doc: new Blob([bytes.slice()], { type: "application/pdf" }), fileName: f09Saved.fileName }
      bundleRef.current = b
      return b
    }
    const b = await resolveShiftReport(factoryId, date, f09Line)
    bundleRef.current = b
    setBundle(b)
    setBundleEmpty(!b)
    return b
  }

  /** Đổi tab và ghi vào URL để F5, chép link vẫn mở đúng phiếu */
  const openTab = (tab: typeof docTab) => {
    setDocTab(tab)
    const q = new URLSearchParams(window.location.search)
    q.delete("ca")
    if (tab === "file") q.delete("tab")
    else q.set("tab", tab)
    window.history.replaceState(window.history.state, "", `${window.location.pathname}?${q}`.replace(/\?$/, ""))
  }
  const dryerForm = isDryerSheetForm(docTab) ? docTab : null
  const daySheet = dryerForm ? dryerSheets[DRYER_SHEETS[dryerForm].line] : null
  const dryerSheet = dryerForm && daySheet && !hasSheetRows(dryerForm, daySheet) ? null : daySheet
  /** Ngày chạy cả 2 lò ⇒ nhãn phiếu ghi rõ dây chuyền */
  const dryerForms = DRYER_SHEET_FORMS.filter((f) => {
    const x = dryerSheets[DRYER_SHEETS[f].line]
    return f === dryerForm || (!!x && hasSheetRows(f, x))
  })
  const dryerTabLabel = (f: DryerSheetForm) => (new Set(dryerForms.map((x) => DRYER_SHEETS[x].line)).size > 1 ? `${DRYER_SHEETS[f].tab} · ${DRYER_SHEETS[f].line}` : DRYER_SHEETS[f].tab)

  // Sửa sau test GĐ5: Tải PDF / Chia sẻ ảnh theo TAB đang xem (F09 / F11 / F12), cùng nguồn với khung xem:
  // file ký hiện tại → bản cứng → bản xem trước (người có "báo cáo ngày").
  const resolveTabPdf = async (tab: typeof docTab): Promise<ShiftReportBundle | null> => {
    if (tab === "file") return ensureBundle()
    if (isDryerSheetForm(tab)) {
      if (!factoryId || !dryerSheet) return null
      const { bytes } = await resolveDryerSheetPdf(factoryId, tab, dryerSheet)
      return { doc: new Blob([bytes.slice()], { type: "application/pdf" }), fileName: dryerSheetFileName(tab, dryerSheet) }
    }
    if (tab !== "F11" && tab !== "F12" || !factoryId) return null
    const it = signItems.find((i) => i.kind === tab) || null
    const fileName = `${it?.maTaiLieu || tab} ngày ${ngayLabel.replace(/\//g, "-")}`
    if (it?.request?.file_hien_tai) {
      const r = await fetchSecureUrl(`/api/signing/requests/${it.request.yeu_cau_ky_id}/file-url`)
      if (!r.ok) throw new Error(r.error)
      const res = await fetch(r.url)
      if (!res.ok) throw new Error(`Không tải được file ký (HTTP ${res.status}).`)
      return { doc: new Blob([await res.arrayBuffer()], { type: "application/pdf" }), fileName }
    }
    if (it?.snapshotId) {
      const bytes = await loadReportSnapshotBytes(factoryId, it.snapshotId)
      return { doc: new Blob([bytes.slice()], { type: "application/pdf" }), fileName }
    }
    if (!canReportDaily) return null
    const bytes = await loadDailyPreview(tab)
    return { doc: new Blob([bytes.slice()], { type: "application/pdf" }), fileName: `${fileName} (bản xem trước)` }
  }

  const handleDownload = async () => {
    setBusy(true)
    try {
      const b = await resolveTabPdf(docTab)
      if (!b) { showToast("Chưa có phiếu để tải ở tab này.", false); return }
      downloadShiftReportPdfDoc(b.doc, b.fileName)
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không tải được phiếu.", false)
    } finally {
      setBusy(false)
    }
  }

  const handleShare = async () => {
    setBusy(true)
    try {
      const b = await resolveTabPdf(docTab)
      if (!b) { showToast("Chưa có phiếu để chia sẻ ở tab này.", false); return }
      await shareShiftReportImage(b.doc, b.fileName)
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không chia sẻ được phiếu.", false)
    } finally {
      setBusy(false)
    }
  }

  const toastNode = toast && (
    <div className={`fixed top-4 left-1/2 z-[70] -translate-x-1/2 rounded-2xl px-5 py-3 text-sm font-bold text-white shadow-2xl ${toast.ok ? "bg-emerald-600" : "bg-red-600"}`}>
      {toast.msg}
    </div>
  )

  if (!validDate) {
    return <div className={moduleThemeClass("forest")}><ListState kind="error" message="Ngày không hợp lệ." /></div>
  }
  if (loading) return <div className={moduleThemeClass("forest")}><ListState kind="loading" /></div>
  if (loadError) {
    return <div className={moduleThemeClass("forest")}><ListState kind="error" message={loadError} onRetry={() => void load()} /></div>
  }

  const cas = lockState?.cas?.length ? lockState.cas : byCa.map((c) => c.ca)
  const lockedCas = lockState?.lockedCas || []
  const lockBadge = lockState?.fullyLocked
    ? <StatusBadge tone="valid" label="Đã phê duyệt đủ ca" size="md" />
    : lockedCas.length > 0
      ? <StatusBadge tone="warn" label={`${lockedCas.length}/${cas.length} ca đã phê duyệt`} size="md" />
      : <StatusBadge tone="draft" label="Chưa phê duyệt ca" size="md" />

  const secondary: SignAction[] = []
  const canDownloadF09 = canReport || !!f09Saved
  const tabDocItem = docTab === "F11" || docTab === "F12" ? signItems.find((i) => i.kind === docTab) || null : null
  // Tab "Danh sách lô" không phải phiếu ⇒ không có Tải PDF / Chia sẻ ảnh.
  const canTabPdf = docTab === "file"
    ? canDownloadF09
    : docTab === "F11" || docTab === "F12"
      ? !!tabDocItem?.request?.file_hien_tai || !!tabDocItem?.snapshotId || canReportDaily
      : !!dryerSheet
  const tabPdfName =
    docTab === "file"
      ? f09Legacy || f09Lines.length < 2 ? "F09" : `F09 ${f09Line}`
      : docTab === "F11" || docTab === "F12" ? docTab : dryerForm ? DRYER_SHEETS[dryerForm].loai : ""
  if (canTabPdf) {
    secondary.push({ key: "download", label: `Tải PDF ${tabPdfName}`, icon: <Download size={16} />, onClick: () => void handleDownload(), disabled: busy })
    secondary.push({ key: "share", label: `Chia sẻ ảnh ${tabPdfName}`, icon: <Share2 size={16} />, onClick: () => void handleShare(), disabled: busy })
  }
  secondary.push({ key: "back", label: "Về danh sách", icon: <ListChecks size={16} />, onClick: () => window.location.assign("/dashboard/product") })

  // ── Ký số F11 / F12 (GĐ4) ────────────────────────────────────────────────
  const signItemOf = (k: SignKind) => signItems.find((i) => i.kind === k) || null
  const activeSign = docTab === "F11" || docTab === "F12" ? signItemOf(docTab) : null
  const signedFileEndpoint = (it: DaySignItem | null) =>
    it?.request?.file_hien_tai ? `/api/signing/requests/${it.request.yeu_cau_ky_id}/file-url` : null
  const openSignedFile = async (it: DaySignItem) => {
    if (!it.request) return
    const r = await openSecureFile(
      `/api/signing/requests/${it.request.yeu_cau_ky_id}/file-url?view=1&name=${encodeURIComponent(`${it.maTaiLieu} ngày ${ngayLabel}`)}`,
      { notify: false },
    )
    if (!r.ok) showToast(r.error, false)
  }
  const reportViewer = (k: SignKind) => {
    const it = signItemOf(k)
    const endpoint = signedFileEndpoint(it)
    if (endpoint) {
      return (
        <DocViewer
          key={`${k}-signed-${it?.request?.file_hien_tai}`}
          active={(isDesktop || mobileTab === "doc") && !signDialog}
          endpoint={endpoint}
          kind="pdf"
          fileExt="pdf"
          label={`${it?.maTaiLieu} · ${it?.request?.trang_thai === "da_ky" ? "bản đã ký" : "bản đang ký"}`}
        />
      )
    }
    if (it?.snapshotId && factoryId) {
      const sid = it.snapshotId
      return (
        <DocViewer
          key={`${k}-snap-${sid}`}
          active={(isDesktop || mobileTab === "doc") && !signDialog}
          loadBytes={() => loadReportSnapshotBytes(factoryId, sid)}
          sourceKey={`${k}-${sid}`}
          kind="pdf"
          fileExt="pdf"
          label={`${it.maTaiLieu} · bản cứng`}
        />
      )
    }
    // Chưa có bản cứng: người có quyền "báo cáo ngày" xem BẢN XEM TRƯỚC; ngày đã phê duyệt đủ ca ⇒ lập luôn tại đây.
    if (!canReportDaily) {
      return (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Chưa lập Báo cáo ngày (F11 / F12) cho ngày này — người có quyền &quot;báo cáo ngày&quot; lập tại đây sau khi ngày đã phê duyệt đủ các ca.
        </div>
      )
    }
    const canCreateHere = !!lockState?.fullyLocked && !lockState.unavailable && !lockState.current?.F11_F12
    return (
      <div className="space-y-3">
        {canCreateHere ? (
          draft ? (
            <DailyReportInputForm
              key={`daily-form-${draftVersion}`}
              data={draft.daily}
              submitting={creatingDaily}
              onSubmit={(inputs) => void handleCreateDaily(inputs)}
              notice="Ngày đã phê duyệt đủ các ca: bấm Tạo phiếu sẽ lưu BẢN CỨNG F11 + F12 (không sửa lại được — muốn sửa, admin hủy phê duyệt 1 ca rồi phê duyệt lại). Sau đó gửi ký số ngay tại tab này."
            />
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
              {draftError ? `Không tải được dữ liệu Báo cáo ngày: ${draftError}` : "Đang tải dữ liệu Báo cáo ngày..."}
            </div>
          )
        ) : (
          <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs font-semibold text-sky-800">
            {lockState?.fullyLocked
              ? "Bản xem trước — chưa lưu bản cứng."
              : "Bản xem trước — ngày chưa phê duyệt đủ các ca nên chưa lập / ký số được. Dầu DO lấy theo gợi ý xuất kho DO750K trong ngày."}
          </div>
        )}
        <DocViewer
          key={`${k}-preview-${draftVersion}`}
          active={(isDesktop || mobileTab === "doc") && !signDialog}
          loadBytes={() => loadDailyPreview(k)}
          sourceKey={`${k}-preview-${date}-${draftVersion}`}
          kind="pdf"
          fileExt="pdf"
          label={`${it?.maTaiLieu || k} · bản xem trước (chưa lưu)`}
        />
      </div>
    )
  }
  const signActions: SignAction[] = []
  let signPrimary: SignAction | null = null
  if (activeSign) {
    const st = activeSign.request?.trang_thai
    if (!st && activeSign.snapshotId && activeSign.signable && canReportDaily) {
      signPrimary = { key: "send", label: `Gửi ký ${activeSign.kind}`, icon: <Send size={16} />, onClick: () => setSignDialog(activeSign.kind) }
    } else if (st === "tra_ve" && canReportDaily) {
      signPrimary = { key: "resend", label: `Gửi ký lại ${activeSign.kind}`, icon: <Send size={16} />, onClick: () => setSignDialog(activeSign.kind) }
    }
    if (st === "cho_ky" || st === "tra_ve") {
      const yc = activeSign.request!.yeu_cau_ky_id
      const open = { key: "sign", label: "Mở màn ký", icon: <PenLine size={16} />, onClick: () => window.location.assign(`/dashboard/ky/${yc}`) }
      if (!signPrimary) signPrimary = open
      else signActions.push(open)
    }
    if (activeSign.request?.file_hien_tai) {
      const it = activeSign
      signActions.push({ key: "file", label: st === "da_ky" ? "Xem file đã ký" : "Xem file đang ký", icon: <FileText size={16} />, onClick: () => void openSignedFile(it) })
    }
  }
  const f09Snapshot = f09Saved

  const lotsTable = (
    <div className="space-y-4">
      {byCa.length === 0 ? (
        <ListState kind="empty" message="Ngày này chưa có giao dịch thành phẩm" />
      ) : byCa.map(({ ca, lots }) => (
        <div key={ca}>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="rounded-lg bg-mod-50 px-2.5 py-1 text-sm font-extrabold text-mod-800">Ca {ca}</span>
            <span className="text-xs font-bold text-slate-500">
              {lots.reduce((s, l) => s + l.banh, 0).toLocaleString("vi-VN")} bành · {fmtKg(lots.reduce((s, l) => s + l.kg, 0))}
            </span>
            {lockedCas.includes(ca) && (
              <span className="flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700"><ShieldCheck size={10} /> Đã phê duyệt</span>
            )}
          </div>
          <ResponsiveTableWrapper>
            <table className="enterprise-table dense min-w-[720px]">
              <thead>
                <tr>
                  <th>Mã lô</th>
                  <th>Ngăn</th>
                  <th>Loại</th>
                  <th>Bọc</th>
                  <th className="text-right">Số bành</th>
                  <th className="text-right">Số kg</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {lots.map((l) => (
                  <tr key={l.lotId}>
                    <td className="whitespace-nowrap font-bold">
                      <Link href={`/dashboard/product/lot/${l.lotId}`} className="text-mod-800 hover:underline">{l.maLo}</Link>
                    </td>
                    <td className="whitespace-nowrap text-xs">{l.nganIds.map((id) => ngans[id] || "—").join(", ") || "—"}</td>
                    <td className="whitespace-nowrap text-xs">{l.loaiCsr} · {l.loaiBanh} kg</td>
                    <td className="max-w-[160px] truncate text-xs text-slate-500" title={l.boc}>{l.boc || "—"}</td>
                    <td className="text-right font-semibold tabular-nums">{l.banh.toLocaleString("vi-VN")}</td>
                    <td className="text-right tabular-nums">{Math.round(l.kg).toLocaleString("vi-VN")}</td>
                    <td><StatusBadge domain="lot" status={normalizeLotStatus(l.trangThai)} size="xs" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ResponsiveTableWrapper>
        </div>
      ))}
    </div>
  )

  return (
    <div className={moduleThemeClass("forest")}>
      {toastNode}
      {signDialog && (
        <ProductReportSignDialog
          ngay={date}
          kind={signDialog}
          title={`${signItemOf(signDialog)?.maTaiLieu || signDialog} ngày ${ngayLabel}`}
          onClose={() => setSignDialog(null)}
          onDone={(yc) => {
            setSignDialog(null)
            showToast("Đã gửi ký.")
            window.location.assign(`/dashboard/ky/${yc}`)
          }}
        />
      )}
      <DetailSplitLayout
        mobilePrimary={signPrimary}
        mobileTab={mobileTab}
        onMobileTabChange={setMobileTab}
        header={
          <DetailPageHeader
            backHref="/dashboard/product"
            backLabel="Quay lại danh sách thành phẩm"
            eyebrow="Phiếu thành phẩm"
            title={`Ngày SX ${ngayLabel}`}
            tags={
              <>
                <span className={chip}>{cas.length} ca</span>
                <span className={chip}>{lotCount} lô</span>
                <span className={chip}>{totalBanh.toLocaleString("vi-VN")} bành · {fmtKg(totalKg)}</span>
              </>
            }
            actions={canTabPdf ? <HeaderButton icon={<Download size={15} />} label={`Tải PDF ${tabPdfName}`} onClick={() => void handleDownload()} /> : undefined}
          />
        }
        document={
          <>
            <SegmentedTabs
              ariaLabel="Chọn nội dung cột tài liệu"
              value={docTab}
              onChange={(tab) => openTab(tab)}
              items={[
                { key: "file", label: "F09 Phiếu TP", icon: FileText },
                { key: "F11", label: "F11 Báo cáo lô", icon: FileText },
                { key: "F12", label: "F12 Báo cáo SX", icon: FileText },
                ...dryerForms.map((f) => ({ key: f, label: dryerTabLabel(f), icon: FileText })),
                { key: "lots", label: "Danh sách lô", icon: Boxes, count: lotCount },
              ]}
            />
            {docTab === "file" && f09Lines.length > 1 && !f09Legacy && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-500">Phiếu F09 theo dây chuyền:</span>
                <SegmentedTabs
                  ariaLabel="Chọn dây chuyền phiếu F09"
                  value={f09Line}
                  onChange={(v) => setF09LinePick(v)}
                  items={f09Lines.map((dc) => ({ key: dc, label: dc }))}
                />
              </div>
            )}
            {docTab === "file" ? (
              canReport ? (
                <DocViewer
                  key={`day-${date}-${f09Line}`}
                  active={isDesktop || mobileTab === "doc"}
                  loadBytes={loadPdfBytes}
                  sourceKey={`day-${date}-${f09Line}-${txs.length}-${totalBanh}-${lockedCas.join(",")}`}
                  kind="pdf"
                  fileExt="pdf"
                  label={`Phiếu thành phẩm ngày ${ngayLabel}${f09Legacy ? "" : ` · ${f09Line}`}`}
                />
              ) : f09Saved ? (
                <DocViewer
                  key={`day-snap-${f09Saved.id}`}
                  active={isDesktop || mobileTab === "doc"}
                  loadBytes={loadF09SnapshotBytes}
                  sourceKey={`day-snap-${f09Saved.id}`}
                  kind="pdf"
                  fileExt="pdf"
                  label={`Phiếu thành phẩm ngày ${ngayLabel}${f09Legacy ? "" : ` · ${f09Line}`} · bản cứng`}
                />
              ) : (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                  Ngày này chưa phê duyệt đủ ca nên chưa có bản cứng Phiếu thành phẩm. Bản đang lập chỉ người có quyền tạo thành phẩm,
                  xác nhận sản xuất hoặc phê duyệt ca xem được. Xem danh sách lô ở tab bên cạnh.
                </div>
              )
            ) : docTab === "F11" || docTab === "F12" ? reportViewer(docTab) : dryerForm ? (
              dryerSheet && factoryId ? (
                <DryerSheetViewer
                  factoryId={factoryId}
                  form={dryerForm}
                  sheet={dryerSheet}
                  active={isDesktop || mobileTab === "doc"}
                />
              ) : dryerSheet === undefined ? (
                <ListState kind="loading" />
              ) : dryerError ? (
                <ListState kind="error" message={dryerError} onRetry={() => void load()} />
              ) : (
                <ListState kind="empty" message="Ngày này chưa có ca nào kết thúc ở màn Lò sấy" />
              )
            ) : lotsTable}
          </>
        }
        inspector={
          <>
            <StatusSummaryBar
              domain="lot"
              status={null}
              badge={lockBadge}
              headline={`${totalBanh.toLocaleString("vi-VN")} bành · ${fmtKg(totalKg)}`}
            />
            {bundle?.hint && <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs font-semibold text-sky-800">{bundle.hint}</div>}
            {bundle?.warning && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-800">{bundle.warning}</div>}
            {bundleEmpty && <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">Ngày này chưa có dữ liệu để dựng phiếu.</div>}
            {activeSign && (
              <InspectorCard title={`Ký số ${activeSign.maTaiLieu}`} icon={PenLine}>
                <div className="space-y-2 text-sm">
                  <div className="flex items-center gap-2">
                    {activeSign.request && SIGN_STATUS[activeSign.request.trang_thai] ? (
                      <StatusBadge tone={SIGN_STATUS[activeSign.request.trang_thai].tone} label={SIGN_STATUS[activeSign.request.trang_thai].label} size="md" />
                    ) : (
                      <StatusBadge tone="draft" label="Chưa gửi ký" size="md" />
                    )}
                    <span className="text-xs text-slate-500">Người lập → Giám đốc</span>
                  </div>
                  {activeSign.snapshotId && !activeSign.signable && (
                    <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      <p>Bản cứng này tạo trước khi có khung ký — lập lại bản cứng mới để gửi ký số.</p>
                      {canReportDaily && (
                        <button
                          type="button"
                          disabled={rebuilding}
                          onClick={() => void handleRebuildSignable()}
                          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-60"
                        >
                          {rebuilding ? "Đang lập lại…" : "Lập lại bản cứng có khung ký"}
                        </button>
                      )}
                    </div>
                  )}
                  {activeSign.staleSignedYeuCauId && (
                    <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                      Có bản đã ký thuộc bản cứng cũ (trước khi hủy phê duyệt ca).{" "}
                      <a className="font-bold underline" href={`/dashboard/ky/${activeSign.staleSignedYeuCauId}`}>Xem</a>
                    </p>
                  )}
                </div>
              </InspectorCard>
            )}
            <SignActionBox mobileDocked title="Hành động" primary={signPrimary} secondary={[...signActions, ...secondary]} />
            {docTab === "file" && f09Snapshot && (
              <InspectorCard title="Bảo chứng bản cứng F09" icon={BadgeCheck}>
                <MetaList>
                  <MetaRow label="Xác nhận nhập kho" value={lockState?.lastLockName ? `${lockState.lastLockName}${lockState.lastLockAt ? ` · ${new Date(lockState.lastLockAt).toLocaleString("vi-VN")}` : ""}` : "—"} />
                  <MetaRow label="Lưu bản cứng" value={`${f09Snapshot.createdByName} · ${new Date(f09Snapshot.createdAt).toLocaleString("vi-VN")}`} />
                  <MetaRow label="Mã kiểm (SHA-256)" value={f09Snapshot.sha256 ? <span className="break-all font-mono text-[11px]">{f09Snapshot.sha256}</span> : "—"} />
                </MetaList>
              </InspectorCard>
            )}
            <InspectorCard title="Tổng hợp" icon={CalendarDays}>
              <MetaList>
                <MetaRow label="Ngày sản xuất" value={ngayLabel} />
                <MetaRow label="Số ca" value={cas.length ? cas.map((c) => `Ca ${c}`).join(", ") : "—"} />
                <MetaRow label="Ca đã phê duyệt" value={lockedCas.length ? lockedCas.map((c) => `Ca ${c}`).join(", ") : "Chưa có"} />
                <MetaRow label="Số lô" value={String(lotCount)} />
                <MetaRow label="Tổng bành" value={totalBanh.toLocaleString("vi-VN")} />
                <MetaRow label="Tổng kg" value={fmtKg(totalKg)} />
              </MetaList>
            </InspectorCard>
          </>
        }
      />
    </div>
  )
}
