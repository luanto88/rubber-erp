"use client"

import dynamic from "next/dynamic"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Boxes, CheckCircle2, Droplets, Download, ExternalLink, FileText, Lock, Map as MapIcon, Pencil, Truck, Warehouse, Waves, Weight } from "lucide-react"
import { supabase } from "@/lib/supabase"
import {
  closeLatexTank,
  loadLatexTankByNgan,
  loadLatexTankProgress,
  markLatexTankDone,
  nguonGocLabel,
  type LatexTankRow,
} from "@/lib/latex/tanks-client"
import { isCvGrade, productionStartAt, stirMinutes } from "@/lib/latex/schedule"
import { buildLatexTankPdfBytes, downloadLatexTankPdf } from "@/lib/latex-tank-pdf"
import { getActiveFactoryId, hasPermission, hydrateActiveSession, type SessionUser } from "@/lib/auth"
import type { GradeConfig } from "@/lib/product-grade"
import { loadGradeConfig } from "@/lib/product-grade-client"
import {
  buildStorageLookupPath,
  formatStorageDate,
  getKLFromTrip,
  loadPublicStorageGeoJson,
  loadStorageDetailByLookup,
  summarizeStorageLots,
  type StorageDetailData,
  type StorageGeoJsonCollection,
} from "@/lib/storage-detail"
import { buildStorageDetailPdfBytes, downloadStorageDetailPdf } from "@/lib/storage-pdf"
import {
  normalizeStorageStatus,
  STORAGE_STATUS_IN_PRODUCTION,
  STORAGE_STATUS_CLOSED,
  STORAGE_STATUS_RECEIVING,
  STORAGE_STATUS_WAITING,
  tinhTrangNlLabel,
} from "@/lib/storage-status"
import { normalizeLotStatus } from "@/app/dashboard/product/shared"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { moduleThemeClass } from "@/app/dashboard/_components/doc-ui/module-theme"
import { DetailSplitLayout } from "@/app/dashboard/_components/doc-ui/detail-split-layout"
import { DetailPageHeader, HeaderButton } from "@/app/dashboard/_components/doc-ui/detail-page-header"
import { HeaderQr } from "@/app/dashboard/_components/doc-ui/header-qr"
import { DocViewer } from "@/app/dashboard/_components/doc-ui/doc-viewer"
import { useIsDesktop } from "@/app/dashboard/_components/doc-ui/use-is-desktop"
import { InspectorCard, MetaList, MetaRow, StatusSummaryBar } from "@/app/dashboard/_components/doc-ui/inspector-card"
import { SignActionBox, type SignAction } from "@/app/dashboard/_components/doc-ui/sign-action-box"
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { RowAction } from "@/app/dashboard/_components/doc-ui/row-action"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"

/**
 * Trang chi tiết ngăn lưu trong dashboard (rule 29 mục C, 2026-10-18).
 * Cột trái nhúng PDF "Theo dõi vòng đời ngăn lưu" (F03) dựng ngay trong trình duyệt — cùng nội dung
 * nút "Xuất PDF" (`downloadStorageDetailPdf`). Trang tra cứu công khai `/storage` vẫn dùng
 * `StorageDetailClient`, không đổi.
 */

// leaflet đọc `window` khi load module — phải tắt SSR (xem storage.md mục 14).
const StorageGeoJsonMap = dynamic(
  () => import("@/app/dashboard/storage/_components/storage-geojson-map").then((m) => m.StorageGeoJsonMap),
  {
    ssr: false,
    loading: () => <ListState kind="loading" message="Đang tải bản đồ..." />,
  },
)

type DocTab = "file" | "trips" | "trucks" | "troughs" | "lots" | "map"

const pad2 = (n: number) => String(n).padStart(2, "0")
const fmtClock = (iso: string | null | undefined) => {
  if (!iso) return ""
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? "" : `${pad2(d.getHours())}:${pad2(d.getMinutes())} ${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`
}

const safeDownloadName = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")

const fmtKg = (value: number) => `${Math.round(value || 0).toLocaleString("vi-VN")} kg`

export function StorageDetailDashboard({ nganId }: { nganId: string }) {
  const isDesktop = useIsDesktop()
  const [user, setUser] = useState<SessionUser | null>(null)
  const [detail, setDetail] = useState<StorageDetailData | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [mobileTab, setMobileTab] = useState<"doc" | "info">("doc")
  const [docTab, setDocTab] = useState<DocTab>("file")
  const [geoJson, setGeoJson] = useState<StorageGeoJsonCollection | null>(null)
  const [geoLoading, setGeoLoading] = useState(false)
  const [geoError, setGeoError] = useState<string | null>(null)
  const [exportingPdf, setExportingPdf] = useState(false)
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null)
  const [origin, setOrigin] = useState("")
  const [tankRow, setTankRow] = useState<LatexTankRow | null>(null)
  const [tankProgress, setTankProgress] = useState<{ duKien: number; daQuet: number; realKg: number } | null>(null)
  const [factoryName, setFactoryName] = useState("")
  const [tankBusy, setTankBusy] = useState(false)

  useEffect(() => {
    setOrigin(window.location.origin)
  }, [])

  const showToast = useCallback((msg: string, ok = true) => {
    setToast({ msg, ok })
    window.setTimeout(() => setToast(null), 3500)
  }, [])

  const loadDetail = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const { user: sessionUser } = await hydrateActiveSession()
      if (!sessionUser) {
        window.location.replace(`/login?next=${encodeURIComponent(`/dashboard/storage/${nganId}`)}`)
        return
      }
      if (!hasPermission(sessionUser, "storage.view")) {
        window.location.replace("/dashboard")
        return
      }
      setUser(sessionUser)
      const data = await loadStorageDetailByLookup({ nganId })
      setDetail(data)
      // Hồ hỗn hợp Mủ nước (migration 20261251); bảng chưa có ⇒ coi như ngăn thường
      const fid = data?.ngan.factory_id
      const tr = fid ? await loadLatexTankByNgan(fid, nganId).catch(() => null) : null
      setTankRow(tr?.tank ? tr : null)
      if (tr?.tank && fid) {
        const [prog, f] = await Promise.all([
          loadLatexTankProgress(nganId),
          supabase.from("factories").select("name").eq("id", fid).maybeSingle(),
        ])
        setTankProgress(prog)
        setFactoryName(String((f.data as { name?: string } | null)?.name || ""))
      }
    } catch (err) {
      setDetail(null)
      setLoadError(err instanceof Error ? err.message : "Không tải được chi tiết ngăn lưu.")
    } finally {
      setLoading(false)
    }
  }, [nganId])

  useEffect(() => {
    void loadDetail()
  }, [loadDetail])

  // GeoJSON chỉ tải khi mở tab Bản đồ hoặc bấm Tải GeoJSON lần đầu.
  const ensureGeoJson = useCallback(async () => {
    if (!detail) return null
    if (geoJson) return geoJson
    setGeoLoading(true)
    setGeoError(null)
    try {
      const data = await loadPublicStorageGeoJson(detail.ngan.factory_id, detail.ngan)
      setGeoJson(data)
      return data
    } catch (err) {
      setGeoError(err instanceof Error ? err.message : "Không tải được dữ liệu bản đồ của ngăn.")
      return null
    } finally {
      setGeoLoading(false)
    }
  }, [detail, geoJson])

  useEffect(() => {
    if (docTab === "map" && !geoJson && !geoLoading && !geoError) void ensureGeoJson()
  }, [docTab, geoJson, geoLoading, geoError, ensureGeoJson])

  // Quy cách chủng loại / loại bành (lô tròn theo cấu hình nhà máy); lỗi ⇒ quy tắc cũ.
  const [grade, setGrade] = useState<GradeConfig | null>(null)
  useEffect(() => {
    let alive = true
    void getActiveFactoryId()
      .then((fid) => (fid ? loadGradeConfig(fid) : null))
      .then((g) => {
        if (alive && g) setGrade(g)
      })
    return () => {
      alive = false
    }
  }, [])

  const summary = useMemo(() => (detail ? summarizeStorageLots(detail.lots, grade) : null), [detail, grade])

  // Lô thành phẩm gom theo chủng loại (CSR / bành / bọc) — thay modal "Xem chi tiết" cũ ở danh sách.
  const lotGroups = useMemo(() => {
    if (!detail) return []
    const map = new Map<string, { key: string; label: string; totalKg: number; lots: StorageDetailData["lots"] }>()
    for (const lot of detail.lots) {
      const key = [lot.loai_csr, lot.loai_banh, lot.boc || ""].join("|")
      const g = map.get(key) ?? {
        key,
        label: `${lot.loai_csr || "—"} / Bành ${lot.loai_banh || 0} / ${lot.boc || "—"}`,
        totalKg: 0,
        lots: [],
      }
      g.totalKg += lot.tong_kg || 0
      g.lots.push(lot)
      map.set(key, g)
    }
    return [...map.values()]
      .map((g) => ({
        ...g,
        lots: [...g.lots].sort((a, b) => (b.ngay_sx || "").localeCompare(a.ngay_sx || "") || a.ma_lo.localeCompare(b.ma_lo)),
      }))
      .sort((a, b) => b.totalKg - a.totalKg)
  }, [detail])

  const toastNode = toast && (
    <div className={`fixed top-4 left-1/2 z-[70] -translate-x-1/2 rounded-2xl px-5 py-3 text-sm font-bold text-white shadow-2xl ${toast.ok ? "bg-emerald-600" : "bg-red-600"}`}>
      {toast.msg}
    </div>
  )

  if (loading) {
    return <div className={moduleThemeClass("amber")}><ListState kind="loading" /></div>
  }
  if (loadError || !detail || !summary) {
    return (
      <div className={moduleThemeClass("amber")}>
        <ListState
          kind={loadError ? "error" : "empty"}
          message={loadError || "Không tìm thấy ngăn lưu, hoặc bạn không có quyền xem."}
          onRetry={loadError ? () => void loadDetail() : undefined}
        />
      </div>
    )
  }

  const ngan = detail.ngan
  const tank = tankRow?.tank ?? null
  const isTank = !!tank
  const tenNgan = tank?.ma_ho || ngan.ten_ngan || ngan.ma_ngan || "Ngăn lưu"
  const ratio = ngan.tong_kho > 0 ? (summary.thanhPhamKg / ngan.tong_kho) * 100 : null
  const lookupPath = buildStorageLookupPath(ngan.id, ngan.ma_ngan)
  const detailUrl = origin ? `${origin}/dashboard/storage/${ngan.id}` : ""
  const normalizedStatus = normalizeStorageStatus(ngan.trang_thai)
  const isAdmin = user?.role === "admin"
  // Cùng điều kiện nút Sửa ở danh sách (storage/page.tsx, canEditThisNgan).
  const canEditPerm = hasPermission(user, "storage.create") || hasPermission(user, "storage.edit")
  const canEdit = isTank
    ? canEditPerm && (isAdmin || normalizedStatus === STORAGE_STATUS_RECEIVING)
    : canEditPerm &&
      (isAdmin ||
        normalizedStatus === STORAGE_STATUS_RECEIVING ||
        normalizedStatus === STORAGE_STATUS_CLOSED ||
        normalizedStatus === STORAGE_STATUS_WAITING)
  const editHref = isTank ? `/dashboard/storage?ho=${encodeURIComponent(ngan.id)}` : `/dashboard/storage?edit=${encodeURIComponent(ngan.id)}`
  // DRC QLCL: nhập tại hồ (Đợt 1b); dòng cũ chưa có ⇒ suy từ Sản lượng của chuyến
  const drcQlclByRef: Record<string, number | null> = {
    ...Object.fromEntries(detail.trips.map((tr) => [tr.ref, tr.kl_mn > 0 && tr.kl_mnk > 0 ? Math.round((tr.kl_mnk / tr.kl_mn) * 10000) / 100 : null])),
    ...Object.fromEntries((tankRow?.trucks || []).filter((x) => x.drc_qlcl_pct != null).map((x) => [x.trip_ref, Number(x.drc_qlcl_pct)])),
  }
  const tankPdfInput = tankRow ? { row: tankRow, factoryName, qrUrl: detailUrl || `/dashboard/storage/${ngan.id}`, drcQlclByRef } : null
  const realKg = tankProgress?.realKg ?? summary.thanhPhamKg
  const canMarkDone =
    isTank && normalizedStatus === STORAGE_STATUS_IN_PRODUCTION && ngan.tong_kho > 0 && realKg >= 0.9 * ngan.tong_kho &&
    (isAdmin || hasPermission(user, "product.confirm_scan") || hasPermission(user, "storage.edit"))
  const canCloseTank = isTank && normalizedStatus === STORAGE_STATUS_RECEIVING && canEditPerm
  const runTankAction = async (kind: "close" | "done") => {
    if (!tank) return
    setTankBusy(true)
    try {
      if (kind === "close") await closeLatexTank(tank.id)
      else await markLatexTankDone(tank.id)
      showToast(kind === "close" ? "Đã đóng hồ." : "Đã chuyển Đã sản xuất.")
      void loadDetail()
    } catch (e) {
      showToast((e as Error).message, false)
    } finally {
      setTankBusy(false)
    }
  }
  const lotCountLabel =
    summary.doDangCount > 0
      ? `${summary.totalLots} lô (${summary.tronLoCount} tròn, ${summary.doDangCount} dở dang)`
      : `${summary.totalLots} lô`

  const downloadPdf = async () => {
    setExportingPdf(true)
    try {
      if (tankPdfInput) await downloadLatexTankPdf(tankPdfInput)
      else await downloadStorageDetailPdf(detail)
    } catch {
      showToast("Không tạo được PDF chi tiết ngăn.", false)
    } finally {
      setExportingPdf(false)
    }
  }

  const downloadGeoJson = async () => {
    const data = await ensureGeoJson()
    if (!data) {
      showToast("Không tải được dữ liệu GeoJSON của ngăn.", false)
      return
    }
    if (data.metadata.total_plot_codes === 0) {
      showToast(`Ngăn ${tenNgan} chưa có lô thu hoạch để xuất GeoJSON.`, false)
      return
    }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/geo+json" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `ngan-${safeDownloadName(ngan.ten_ngan || ngan.ma_ngan || ngan.id)}.geojson`
    link.click()
    URL.revokeObjectURL(url)
  }

  const secondary: SignAction[] = [
    ...(canCloseTank ? [{ key: "close", label: "Đóng hồ", icon: <Lock size={14} />, loading: tankBusy, onClick: () => void runTankAction("close") }] : []),
    ...(canMarkDone ? [{ key: "done", label: "Đã sản xuất", icon: <CheckCircle2 size={14} />, loading: tankBusy, onClick: () => void runTankAction("done") }] : []),
    { key: "pdf", label: "Tải PDF", icon: <Download size={14} />, loading: exportingPdf, onClick: () => void downloadPdf() },
    { key: "geo", label: "Tải GeoJSON", icon: <MapIcon size={14} />, loading: geoLoading, onClick: () => void downloadGeoJson() },
    { key: "lookup", label: "Trang tra cứu", icon: <ExternalLink size={14} />, onClick: () => window.open(lookupPath, "_blank") },
    ...(canEdit
      ? [{ key: "edit", label: isTank ? "Sửa hồ" : "Chỉnh sửa ngăn", icon: <Pencil size={14} />, onClick: () => window.location.assign(editHref) }]
      : []),
  ]

  const chip = "rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11.5px] font-medium text-slate-600"

  const tripsTable = (
    <ResponsiveTableWrapper>
      <table className="enterprise-table dense min-w-[640px]">
        <thead>
          <tr>
            <th className="w-10 text-right">#</th>
            <th>Ngày</th>
            <th>Xe · Chuyến</th>
            <th>Tài xế</th>
            <th className="text-right">KL tươi (kg)</th>
            <th className="text-right">KL khô (kg)</th>
          </tr>
        </thead>
        <tbody>
          {detail.trips.length === 0 ? (
            <ListState kind="empty" message="Chưa có chuyến xe nào trong ngăn này" asRow colSpan={6} />
          ) : detail.trips.map((trip, idx) => {
            const kl = getKLFromTrip(trip, ngan.loai_nl)
            return (
              <tr key={trip.ref || trip.uid}>
                <td className="text-right text-slate-500">{idx + 1}</td>
                <td className="whitespace-nowrap">{formatStorageDate(trip._date)}</td>
                <td className="whitespace-nowrap font-semibold text-slate-800">{trip.so_xe || "—"} · C{trip.chuyen || 1}</td>
                <td className="whitespace-nowrap">{trip.tai_xe || "—"}</td>
                <td className="text-right tabular-nums">{kl.tuoi.toLocaleString("vi-VN")}</td>
                <td className="text-right font-semibold tabular-nums text-mod-800">{kl.kho.toLocaleString("vi-VN")}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </ResponsiveTableWrapper>
  )

  const lotsTable = (
    <ResponsiveTableWrapper>
      <table className="enterprise-table dense min-w-[720px]">
        <thead>
          <tr>
            <th>Mã lô</th>
            <th>Ngày SX</th>
            <th>Ca</th>
            <th className="text-right">Bành</th>
            <th className="text-right">KL (kg)</th>
            <th>Trạng thái</th>
            <th className="text-right">Thao tác</th>
          </tr>
        </thead>
        <tbody>
          {lotGroups.length === 0 ? (
            <ListState kind="empty" message="Chưa có lô thành phẩm nào dùng nguyên liệu từ ngăn này" asRow colSpan={7} />
          ) : lotGroups.map((g) => (
            <LotGroupRows key={g.key} label={g.label} totalKg={g.totalKg} lots={g.lots} />
          ))}
        </tbody>
      </table>
    </ResponsiveTableWrapper>
  )

  const fmtNum = (v: number | null | undefined, d = 1) => (v == null ? "" : Number(v).toLocaleString("vi-VN", { maximumFractionDigits: d }))
  const fmtFixed2 = (v: number | null | undefined) => (v == null || !Number.isFinite(Number(v)) ? "" : Number(v).toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
  const tankTrucksTable = tankRow && (
    <ResponsiveTableWrapper>
      <table className="enterprise-table dense min-w-[720px]">
        <thead><tr><th>Xe · chuyến</th><th>Nguồn gốc</th><th className="text-right">KL tươi (kg)</th><th className="text-right">TSC (g)</th><th className="text-right">DRC NM (%)</th><th className="text-right">QK NM (kg)</th><th className="text-right">DRC QLCL (%)</th></tr></thead>
        <tbody>
          {tankRow.trucks.length === 0 ? <ListState kind="empty" message="Hồ chưa có xe mủ" asRow colSpan={7} /> : tankRow.trucks.map((x) => (
            <tr key={x.trip_ref}>
              <td className="whitespace-nowrap font-semibold text-slate-800">{x.so_xe || "—"} · C{x.chuyen ?? ""}</td>
              <td>{nguonGocLabel(x.nguon_goc)}</td>
              <td className="text-right tabular-nums">{fmtNum(x.khoi_luong_kg)}</td>
              <td className="text-right tabular-nums">{fmtFixed2(x.tsc_nm_g) || "—"}</td>
              <td className="text-right tabular-nums">{fmtFixed2(x.drc_nha_may_pct)}</td>
              <td className="text-right font-semibold tabular-nums text-mod-800">{fmtNum((Number(x.khoi_luong_kg || 0) * Number(x.drc_nha_may_pct || 0)) / 100)}</td>
              <td className="text-right tabular-nums text-slate-500">{fmtFixed2(drcQlclByRef[x.trip_ref]) || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </ResponsiveTableWrapper>
  )
  const tankTroughsTable = tankRow && (
    <ResponsiveTableWrapper>
      <table className="enterprise-table dense min-w-[720px]">
        <thead><tr><th>Mương</th><th>Số mương</th><th>Giờ đánh đông</th><th className="text-right">KL ước tính (kg)</th><th>Cán dự kiến</th><th>Cán thực tế</th><th>pH đđ</th></tr></thead>
        <tbody>
          {tankRow.troughs.length === 0 ? <ListState kind="empty" message="Chưa nhập giờ rót và số mương" asRow colSpan={7} /> : tankRow.troughs.map((m) => (
            <tr key={m.so_muong} className={m.la_bot ? "bg-slate-50" : undefined}>
              <td className="font-semibold">{m.so_muong}</td>
              <td>{m.ma_muong || ""}</td>
              <td className="tabular-nums">{m.la_bot ? "" : fmtClock(m.gio_danh_dong)}</td>
              <td className="text-right tabular-nums">{fmtNum(m.kl_uoc_tinh_kg)}</td>
              <td className="tabular-nums">{m.la_bot ? "" : fmtClock(m.gio_can_du_kien)}</td>
              <td className="tabular-nums">{fmtClock(m.gio_can_thuc_te)}</td>
              <td>{fmtFixed2(m.ph_danh_dong)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </ResponsiveTableWrapper>
  )

  const mapPanel = geoLoading ? (
    <ListState kind="loading" message="Đang tải bản đồ lô thu hoạch..." />
  ) : geoError ? (
    <ListState kind="error" message={geoError} onRetry={() => { setGeoError(null) }} />
  ) : !geoJson || geoJson.metadata.total_plot_codes === 0 ? (
    <ListState kind="empty" message="Ngăn này chưa có lô thu hoạch để hiển thị bản đồ." />
  ) : geoJson.features.length === 0 ? (
    <ListState kind="empty" message="Đã có mã lô thu hoạch nhưng chưa khớp được polygon GeoJSON." />
  ) : (
    <StorageGeoJsonMap data={geoJson} />
  )

  return (
    <div className={moduleThemeClass("amber")}>
      {toastNode}
      <DetailSplitLayout
        mobileTab={mobileTab}
        onMobileTabChange={setMobileTab}
        header={
          <DetailPageHeader
            backHref="/dashboard/storage"
            backLabel={isTank ? "Quay lại danh sách hồ" : "Quay lại danh sách ngăn lưu"}
            eyebrow={isTank ? "Hồ hỗn hợp Mủ nước" : "Ngăn lưu nguyên liệu"}
            title={tenNgan}
            code={ngan.ma_ngan || null}
            tags={
              <>
                <span className={chip}>{ngan.loai_nl || "—"}</span>
                <span className={chip}>
                  {formatStorageDate(ngan.ngay_bd)}
                  {ngan.ngay_kt ? ` → ${formatStorageDate(ngan.ngay_kt)}` : ""}
                </span>
                <span className={chip}>{isTank ? `${tankRow?.trucks.length ?? 0} xe` : `${detail.trips.length} chuyến`} · {lotCountLabel}</span>
              </>
            }
            actions={
              <>
                <HeaderButton
                  icon={<Download size={15} />}
                  label={exportingPdf ? "Đang xuất..." : "Tải PDF"}
                  disabled={exportingPdf}
                  onClick={() => void downloadPdf()}
                />
                {canEdit && <HeaderButton icon={<Pencil size={15} />} label="Chỉnh sửa" href={editHref} />}
                {detailUrl ? <HeaderQr value={detailUrl} code={ngan.ma_ngan || tenNgan} title={isTank ? "QR hồ" : "QR ngăn lưu"} /> : null}
              </>
            }
          />
        }
        document={
          <>
            <SegmentedTabs
              ariaLabel="Chọn nội dung cột tài liệu"
              value={docTab}
              onChange={setDocTab}
              items={[
                { key: "file", label: isTank ? "Phiếu hồ" : "Bản PDF", icon: FileText },
                ...(isTank
                  ? [
                      { key: "trucks" as const, label: "Xe mủ", icon: Truck, count: tankRow?.trucks.length ?? 0 },
                      { key: "troughs" as const, label: "Mương", icon: Waves, count: tank?.so_muong ?? 0 },
                    ]
                  : [{ key: "trips" as const, label: "Chuyến xe", icon: Truck, count: detail.trips.length }]),
                { key: "lots", label: "Lô thành phẩm", icon: Boxes, count: summary.totalLots },
                { key: "map", label: "Bản đồ", icon: MapIcon },
              ]}
            />
            {docTab === "file" ? (
              <DocViewer
                key={`ngan-${ngan.id}`}
                active={isDesktop || mobileTab === "doc"}
                loadBytes={() => (tankPdfInput ? buildLatexTankPdfBytes(tankPdfInput) : buildStorageDetailPdfBytes(detail))}
                sourceKey={`ngan-${ngan.id}-${ngan.trang_thai}-${ngan.tong_kho}-${detail.trips.length}-${detail.lots.length}-${summary.thanhPhamKg}`}
                kind="pdf"
                fileExt="pdf"
                label={`Chi tiết ngăn ${tenNgan} · Bản xem trước PDF`}
              />
            ) : docTab === "trips" ? tripsTable : docTab === "trucks" ? tankTrucksTable : docTab === "troughs" ? tankTroughsTable : docTab === "lots" ? lotsTable : mapPanel}
          </>
        }
        inspector={
          <>
            <StatusSummaryBar
              domain="storage"
              status={normalizedStatus || ngan.trang_thai}
              headline={ratio === null ? "Chưa có KL khô" : `TP/QK ${ratio.toFixed(1)}%`}
            />
            {isTank && tank && (
              <InspectorCard title="Hồ hỗn hợp" icon={Droplets}>
                <MetaList>
                  <MetaRow label="Vị trí hồ" value={tank.ma_ho} mono />
                  <MetaRow label="Ngày đánh đông" value={formatStorageDate(tank.ngay_danh_dong)} />
                  <MetaRow label="Chủng loại dự kiến" value={tank.csr_du_kien || "—"} />
                  <MetaRow label="Nguồn gốc" value={nguonGocLabel(tank.nguon_goc)} />
                  {normalizedStatus === STORAGE_STATUS_CLOSED && tank.gio_can_du_kien_1 && (
                    <MetaRow label="Tự vào sản xuất" value={fmtClock(productionStartAt(tank.gio_can_du_kien_1))} />
                  )}
                  {tankProgress && tankProgress.duKien > 0 && (
                    <MetaRow label="Kiện đã quét" value={`${tankProgress.daQuet} / ${tankProgress.duKien}`} />
                  )}
                  <MetaRow label="Thành phẩm / dự kiến" value={`${fmtKg(realKg)} / ${fmtKg(ngan.tong_kho)}`} />
                  <MetaRow label="Thể tích · pH đầu" value={`${fmtNum(tank.the_tich_lit, 0) || "—"} lít · ${fmtFixed2(tank.ph_dau) || "—"}`} />
                  <MetaRow label={isCvGrade(tank.csr_du_kien) ? "Thời gian khuấy" : "Thời gian lắng"} value={stirMinutes(tank.the_tich_lit) != null ? `${stirMinutes(tank.the_tich_lit)} phút` : "—"} />
                  {tank.drc_ho_pct != null && <MetaRow label="DRC hồ" value={`${fmtFixed2(tank.drc_ho_pct)}%${tank.tsc_ho_g != null ? ` (TSC ${fmtFixed2(tank.tsc_ho_g)} g)` : ""}`} />}
                  {tank.c_formic_pct != null && <MetaRow label="C% acid formic" value={`${fmtNum(tank.c_formic_pct, 2)}%`} />}
                  {isCvGrade(tank.csr_du_kien) && <MetaRow label="pH HAS · Mooney" value={`${fmtFixed2(tank.ph_co_has) || "—"} · ${tank.mooney_test_nhanh ?? "—"}`} />}
                  <MetaRow label="Chế độ sấy" value={[tank.nhiet_do_dau_1, tank.nhiet_do_dau_2].filter((v) => v != null).map((v) => `${v}°`).join(" – ") + (tank.thoi_gian_say != null ? ` · ${tank.thoi_gian_say} ph` : "") || "—"} />
                  {tank.ghi_chu && <MetaRow label="Ghi chú" value={tank.ghi_chu} />}
                </MetaList>
              </InspectorCard>
            )}
            <SignActionBox title="Hành động" secondary={secondary} />
            <InspectorCard title="Khối lượng" icon={Weight}>
              <MetaList>
                <MetaRow label="KL nguyên liệu tươi" value={fmtKg(ngan.tong_tuoi)} />
                <MetaRow label="KL nguyên liệu khô" value={fmtKg(ngan.tong_kho)} />
                <MetaRow label="KL thành phẩm" value={fmtKg(summary.thanhPhamKg)} />
                <MetaRow label="Tỷ lệ TP/QK" value={ratio === null ? "—" : `${ratio.toFixed(1)}%`} />
                <MetaRow label="Số lô" value={lotCountLabel} />
              </MetaList>
              {ratio !== null && (
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
                  <div className="h-1.5 rounded-full bg-blue-400" style={{ width: `${Math.min(ratio, 100)}%` }} />
                </div>
              )}
            </InspectorCard>
            {!isTank && (
            <InspectorCard title="Thông tin ngăn" icon={Warehouse}>
              <MetaList>
                <MetaRow label="Mã ngăn" value={ngan.ma_ngan || "—"} mono />
                <MetaRow label="Loại nguyên liệu" value={ngan.loai_nl || "—"} />
                {!isTank && <MetaRow label="Tình trạng nguyên liệu" value={tinhTrangNlLabel(ngan.tinh_trang_nl)} />}
                <MetaRow label="Nguồn gốc · Xử lý" value={`${ngan.nguon_goc || "—"} · ${ngan.xu_ly || "—"}`} />
                <MetaRow label="Chứng nhận" value={ngan.chung_nhan || "—"} />
                <MetaRow
                  label="Ngày nguyên liệu"
                  value={`${formatStorageDate(ngan.ngay_bd)}${ngan.ngay_kt ? ` → ${formatStorageDate(ngan.ngay_kt)}` : ""}`}
                />
                <MetaRow
                  label="Ngày xé"
                  value={ngan.xe_tu_ngay ? `${formatStorageDate(ngan.xe_tu_ngay)}${ngan.xe_den_ngay ? ` → ${formatStorageDate(ngan.xe_den_ngay)}` : ""}` : "—"}
                />
                {ngan.ghi_chu && <MetaRow label="Mã nguồn gốc" value={ngan.ghi_chu} />}
                {ngan.ghi_chu_tu_do && <MetaRow label="Ghi chú" value={ngan.ghi_chu_tu_do} />}
              </MetaList>
            </InspectorCard>
            )}
          </>
        }
      />
    </div>
  )
}

function LotGroupRows({
  label,
  totalKg,
  lots,
}: {
  label: string
  totalKg: number
  lots: StorageDetailData["lots"]
}) {
  return (
    <>
      <tr className="bg-slate-50">
        <td colSpan={4} className="font-bold text-slate-700">
          {label}
          <span className="ml-2 text-xs font-medium text-slate-500">{lots.length} lô</span>
        </td>
        <td className="text-right font-extrabold tabular-nums text-slate-800">{Math.round(totalKg).toLocaleString("vi-VN")}</td>
        <td colSpan={2} />
      </tr>
      {lots.map((lot) => {
        const lotId = lot.lot_id || lot.id
        return (
          <tr key={`${lot.id}-${lot.ngay_sx}-${lot.ca}`}>
            <td className="whitespace-nowrap font-semibold text-slate-800">{lot.ma_lo}</td>
            <td className="whitespace-nowrap">{formatStorageDate(lot.ngay_sx)}</td>
            <td className="whitespace-nowrap">{lot.ca || "—"}</td>
            <td className="text-right tabular-nums">{(lot.tong_banh || 0).toLocaleString("vi-VN")}</td>
            <td className="text-right tabular-nums">{Math.round(lot.tong_kg || 0).toLocaleString("vi-VN")}</td>
            <td>
              <StatusBadge domain="lot" status={normalizeLotStatus(lot.trang_thai)} size="xs" />
            </td>
            <td className="text-right">
              {lotId ? <RowAction kind="view" label={`Xem chi tiết lô ${lot.ma_lo}`} href={`/dashboard/product/lot/${lotId}`} /> : null}
            </td>
          </tr>
        )
      })}
    </>
  )
}
