"use client"
// Sub-tab 1 trong tab Hóa chất: Sổ theo dõi hóa chất đánh đông (NMCB-QT01-F14) theo kỳ,
// bảng 17 cột, xuất Excel & PDF A4 ngang QR 15×15 mm, lập & gửi ký số 2 cấp (Người lập → Ban giám đốc)
// + danh sách lịch sử các kỳ F14 đã lập/ký.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  History,
  PenLine,
  Search,
  Send,
  X,
} from "lucide-react"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"
import { StatCard, StatGrid } from "@/app/dashboard/_components/doc-ui/stat-card"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { DocViewer } from "@/app/dashboard/_components/doc-ui/doc-viewer"
import { ModalShell } from "@/app/dashboard/_components/modal-shell"
import { openSecureFile } from "@/app/dashboard/_components/secure-file-open"
import { getFreshAuthSession, hasPermission, type SessionUser } from "@/lib/auth"
import { authFetch } from "@/lib/auth-fetch"
import { formatFactoryDateTimeVN } from "@/lib/date-utils"
import { downloadPdfBytes } from "@/lib/approval-snapshots/client"
import { nguonGocLabel } from "@/lib/latex/tanks-client"
import {
  F14_DOC_CODE,
  f14CutChemHeaders,
  f14PdfFileName,
  f14PeriodLabel,
  formatF14CutChemCell,
  formatIsoDateVN,
  type F14PeriodData,
  type F14SnapshotStatus,
} from "@/lib/latex/f14-model"
import { buildLatexF14Pdf } from "@/lib/latex-f14-pdf"
import { exportLatexF14Excel } from "@/lib/latex-f14-excel"
import { loadLatexF14PeriodData } from "../latex-actions"

const fmtNum = (v: number | null | undefined, digits = 2) =>
  v == null || !Number.isFinite(Number(v)) || Math.abs(Number(v)) < 1e-9
    ? "—"
    : Number(v).toLocaleString("vi-VN", { maximumFractionDigits: digits })

const fmtZero = (v: number | null | undefined, digits = 2) =>
  v == null || !Number.isFinite(Number(v))
    ? "0"
    : Number(v).toLocaleString("vi-VN", { maximumFractionDigits: digits })

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ""
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

type Person = { id: string; full_name: string; chuc_vu: string }
type Approvers = {
  nguoiLap: Person[]
  bgd: Person[]
  bgdFallback: boolean
  defaultBgdId: string | null
  defaultNguoiLapId: string
}

type SnapshotItem = {
  id: string
  ma_tai_lieu: string
  tu_ngay: string
  den_ngay: string
  tong_ho: number
  tong_qk_kg: number
  file_name: string
  yeu_cau_ky_id: string | null
  trang_thai: F14SnapshotStatus
  nguoi_lap_ten: string | null
  giam_doc_ten: string | null
  tra_ve_ly_do: string | null
  toi_luot_ky: boolean
  created_at: string
}

const STATUS_META: Record<
  F14SnapshotStatus,
  { label: string; tone: "draft" | "pending" | "returned" | "valid" | "danger" }
> = {
  chua_gui_ky: { label: "Chưa gửi ký", tone: "draft" },
  cho_ky: { label: "Đang ký", tone: "pending" },
  tra_ve: { label: "Bị trả về", tone: "returned" },
  da_phe_duyet: { label: "Đã phê duyệt", tone: "valid" },
  huy: { label: "Đã huỷ", tone: "danger" },
}

const fieldCls =
  "h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 outline-none focus:border-mod-600"
const selectCls =
  "h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-mod-600 focus:ring-2 focus:ring-mod-200"

type Props = {
  factoryId: string
  currentUser: SessionUser | null
  from: string
  to: string
}

export function LatexF14ReportTab({ factoryId, currentUser, from, to }: Props) {
  const isAdmin = currentUser?.role === "admin"
  const canManage =
    isAdmin ||
    hasPermission(currentUser, "storage.create") ||
    hasPermission(currentUser, "storage.edit") ||
    hasPermission(currentUser, "storage.latex_f04_approve")

  const [filterCsr, setFilterCsr] = useState("")
  const [filterNguon, setFilterNguon] = useState("")
  const [filterCn, setFilterCn] = useState("")
  const [search, setSearch] = useState("")

  const [data, setData] = useState<F14PeriodData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [snapshots, setSnapshots] = useState<SnapshotItem[]>([])
  const [snapLoading, setSnapLoading] = useState(false)
  const [snapUnavailable, setSnapUnavailable] = useState(false)

  const [exportingXls, setExportingXls] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewVersion, setPreviewVersion] = useState(0)

  const [signModal, setSignModal] = useState<{ mode: "new" } | { mode: "existing"; snap: SnapshotItem } | null>(null)
  const [approvers, setApprovers] = useState<Approvers | null>(null)
  const [approverErr, setApproverErr] = useState<string | null>(null)
  const [nguoiLapId, setNguoiLapId] = useState("")
  const [giamDocId, setGiamDocId] = useState("")
  const [sendingSign, setSendingSign] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)

  const [toast, setToast] = useState<{ ok: boolean; text: string; link?: string } | null>(null)

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), toast.ok ? 6000 : 9000)
    return () => window.clearTimeout(t)
  }, [toast])

  const loadData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const session = await getFreshAuthSession()
      const res = await loadLatexF14PeriodData(session?.access_token ?? null, factoryId, {
        from,
        to,
        csrList: filterCsr ? [filterCsr] : [],
        nguonList: filterNguon !== "" ? [filterNguon === "__NT__" ? "" : filterNguon] : [],
        chungNhanList: filterCn ? [filterCn] : [],
        search,
      })
      setData(res)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [factoryId, from, to, filterCsr, filterNguon, filterCn, search])

  const loadSnapshots = useCallback(async () => {
    setSnapLoading(true)
    try {
      const res = await authFetch("/api/storage/f14/snapshots")
      const json = (await res.json()) as { rows?: SnapshotItem[]; unavailable?: boolean; error?: string }
      if (!res.ok) throw new Error(json.error || "Không tải được lịch sử F14.")
      setSnapshots(json.rows || [])
      setSnapUnavailable(Boolean(json.unavailable))
    } catch {
      /* giữ nguyên danh sách hiện tại nếu mất kết nối tạm */
    } finally {
      setSnapLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  useEffect(() => {
    void loadSnapshots()
  }, [loadSnapshots])

  // Tải danh sách người ký khi mở modal gửi ký
  useEffect(() => {
    if (!signModal) return
    setSendError(null)
    if (approvers) {
      setNguoiLapId(approvers.defaultNguoiLapId)
      setGiamDocId(approvers.defaultBgdId || "")
      return
    }
    setApproverErr(null)
    void (async () => {
      try {
        const res = await authFetch("/api/storage/f14/approvers")
        const json = (await res.json()) as Approvers & { error?: string }
        if (!res.ok) throw new Error(json.error || "Không tải được danh sách người ký.")
        setApprovers(json)
        setNguoiLapId(json.defaultNguoiLapId)
        setGiamDocId(json.defaultBgdId || "")
      } catch (e) {
        setApproverErr(e instanceof Error ? e.message : "Không tải được danh sách người ký.")
      }
    })()
  }, [signModal, approvers])

  const qrUrl = useMemo(() => {
    const origin = typeof window !== "undefined" ? window.location.origin : ""
    return `${origin}/dashboard/storage?line=mu_nuoc&tab=chemicals&subtab=f14`
  }, [])

  const creatorDisplayName = currentUser?.full_name || currentUser?.username || ""

  const buildPdfBytes = useCallback(async (): Promise<Uint8Array> => {
    if (!data) throw new Error("Chưa có dữ liệu F14.")
    const { bytes } = await buildLatexF14Pdf({ data, qrUrl, creatorName: creatorDisplayName })
    return bytes
  }, [data, qrUrl, creatorDisplayName])

  const handleExportExcel = async () => {
    if (!data || data.rows.length === 0) return
    setExportingXls(true)
    try {
      await exportLatexF14Excel(data, { creatorName: creatorDisplayName })
    } catch (e) {
      setToast({ ok: false, text: (e as Error).message })
    } finally {
      setExportingXls(false)
    }
  }

  const handleDownloadPdf = async () => {
    if (!data || data.rows.length === 0) return
    try {
      const bytes = await buildPdfBytes()
      downloadPdfBytes(bytes, f14PdfFileName(data.from, data.to))
    } catch (e) {
      setToast({ ok: false, text: (e as Error).message })
    }
  }

  const handleOpenPreview = () => {
    setPreviewVersion((v) => v + 1)
    setPreviewOpen(true)
  }

  const handleSubmitSign = async () => {
    if (!signModal || !nguoiLapId || !giamDocId || nguoiLapId === giamDocId) return
    setSendingSign(true)
    setSendError(null)
    try {
      let snapshotId = signModal.mode === "existing" ? signModal.snap.id : ""

      if (signModal.mode === "new") {
        if (!data || data.rows.length === 0) throw new Error("Không có dữ liệu hồ trong kỳ để lập phiếu.")
        const { bytes, signBoxes } = await buildLatexF14Pdf({ data, qrUrl, creatorName: creatorDisplayName })
        const createRes = await authFetch("/api/storage/f14/snapshots", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tuNgay: data.from,
            denNgay: data.to,
            boLoc: data.filters,
            tongHo: data.summary.tong_ho,
            tongQkKg: data.summary.tong_qk_kg,
            fileName: f14PdfFileName(data.from, data.to),
            pdfBase64: bytesToBase64(bytes),
            signBoxes,
          }),
        })
        const createJson = (await createRes.json()) as { snapshot?: { id: string }; error?: string }
        if (!createRes.ok || !createJson.snapshot?.id) {
          throw new Error(createJson.error || "Không lưu được bản cứng F14.")
        }
        snapshotId = createJson.snapshot.id
      }

      const sendRes = await authFetch("/api/storage/f14/send-sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ snapshotId, nguoiLapId, giamDocId }),
      })
      const sendJson = (await sendRes.json()) as { yeuCauId?: string; maHoSo?: string; error?: string }
      if (!sendRes.ok || !sendJson.yeuCauId) {
        throw new Error(sendJson.error || "Gửi ký số F14 thất bại.")
      }

      setSignModal(null)
      setToast({
        ok: true,
        text: `Đã lập bản cứng & gửi ký số ${sendJson.maHoSo || F14_DOC_CODE} thành công.`,
        link: nguoiLapId === currentUser?.id ? `/dashboard/ky/${sendJson.yeuCauId}` : undefined,
      })
      await loadSnapshots()
    } catch (e) {
      setSendError(e instanceof Error ? e.message : "Gửi ký số thất bại.")
    } finally {
      setSendingSign(false)
    }
  }

  const openSnapshotFile = async (snapId: string, download = false) => {
    const res = await openSecureFile(
      `/api/storage/f14/snapshots/${snapId}/file-url${download ? "?download=1" : ""}`,
      { notify: false },
    )
    if (!res.ok) setToast({ ok: false, text: res.error })
  }

  const hasFilters = Boolean(filterCsr || filterNguon || filterCn || search.trim())
  const sum = data?.summary
  const { doseHeader, kgHeader } = f14CutChemHeaders(sum?.cat_mach_mode || "NONE")

  return (
    <div className="space-y-5">
      {toast && (
        <div
          className={`fixed left-1/2 top-4 z-50 flex max-w-xl -translate-x-1/2 items-center gap-3 rounded-2xl px-5 py-3 text-sm font-bold text-white shadow-2xl ${
            toast.ok ? "bg-emerald-600" : "bg-red-600"
          }`}
        >
          <span>{toast.text}</span>
          {toast.link && (
            <Link
              href={toast.link}
              className="shrink-0 rounded-lg bg-white/20 px-2.5 py-1 text-xs font-extrabold underline hover:bg-white/30"
            >
              Ký ngay →
            </Link>
          )}
        </div>
      )}

      {/* Bộ lọc chi tiết + Tác vụ xuất Excel / PDF / Gửi ký số */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 focus-within:border-mod-600">
            <Search size={14} className="text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm hồ, mương..."
              className="w-36 bg-transparent text-xs outline-none"
            />
          </div>

          <select value={filterCsr} onChange={(e) => setFilterCsr(e.target.value)} className={fieldCls}>
            <option value="">Mọi loại CSR</option>
            {(data?.filterOptions.csr || []).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select value={filterNguon} onChange={(e) => setFilterNguon(e.target.value)} className={fieldCls}>
            <option value="">Mọi nguồn gốc</option>
            {(data?.filterOptions.nguon || []).map((n) => (
              <option key={n || "__NT__"} value={n || "__NT__"}>
                {nguonGocLabel(n)}
              </option>
            ))}
          </select>

          <select value={filterCn} onChange={(e) => setFilterCn(e.target.value)} className={fieldCls}>
            <option value="">Mọi chứng nhận</option>
            {(data?.filterOptions.chungNhan || []).map((cn) => (
              <option key={cn} value={cn}>
                {cn}
              </option>
            ))}
          </select>

          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setFilterCsr("")
                setFilterNguon("")
                setFilterCn("")
                setSearch("")
              }}
              className="inline-flex h-9 items-center gap-1 rounded-xl border border-slate-200 px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              <X size={13} /> Xoá lọc
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleExportExcel()}
            disabled={exportingXls || !data || data.rows.length === 0}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
          >
            <FileSpreadsheet size={14} /> {exportingXls ? "Đang xuất..." : "Xuất Excel (.xlsx)"}
          </button>

          <button
            type="button"
            onClick={handleOpenPreview}
            disabled={!data || data.rows.length === 0}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:border-mod-600 disabled:opacity-50"
          >
            <FileText size={14} /> Xem / Tải PDF
          </button>

          {canManage && (
            <button
              type="button"
              onClick={() => setSignModal({ mode: "new" })}
              disabled={!data || data.rows.length === 0}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand-700 px-3.5 text-xs font-bold text-white shadow-sm hover:bg-brand-800 disabled:opacity-50"
            >
              <Send size={14} /> Lập & Gửi ký số
            </button>
          )}
        </div>
      </div>

      {/* 5 thẻ tổng hợp kỳ F14 */}
      {loading ? (
        <ListState kind="loading" />
      ) : error ? (
        <ListState kind="error" message={error} onRetry={() => void loadData()} />
      ) : !data ? null : (
        <>
          <StatGrid cols={5}>
            <StatCard
              label="Tổng số hồ / Quy khô"
              value={`${data.summary.tong_ho} hồ`}
              sub={`${fmtZero(data.summary.tong_qk_kg, 0)} kg QK`}
            />
            <StatCard
              label="Acid formic"
              value={`${fmtZero(data.summary.tong_acid_formic_kg, 2)} kg`}
              sub={
                data.summary.tong_qk_kg > 0
                  ? `BQ ${fmtZero(data.summary.tong_acid_formic_kg / (data.summary.tong_qk_kg / 1000), 2)} kg/tấn`
                  : undefined
              }
            />
            <StatCard
              label="DD NH3 10% (xe / hồ)"
              value={`${fmtZero(data.summary.tong_nh3_kg, 2)} kg`}
              sub={`Xe: ${fmtZero(data.summary.tong_nh3_cap_xe_kg, 2)} · Hồ: ${fmtZero(data.summary.tong_nh3_do_ho_kg, 2)}`}
            />
            <StatCard
              label="Metabisunfit / HAS"
              value={`${fmtZero(data.summary.tong_meta_kg, 2)} kg`}
              sub={`HAS: ${fmtZero(data.summary.tong_has_kg, 2)} kg`}
            />
            <StatCard
              label={
                data.summary.cat_mach_mode === "PR0015"
                  ? "Tổng PR0015"
                  : data.summary.cat_mach_mode === "LP152"
                    ? "Tổng LP152"
                    : "Hóa chất cắt mạch"
              }
              value={
                data.summary.cat_mach_mode === "MIXED"
                  ? `${fmtZero(data.summary.tong_cat_mach_kg, 3)} kg`
                  : `${fmtZero(data.summary.tong_cat_mach_kg, 3)} kg`
              }
              sub={
                data.summary.cat_mach_mode === "MIXED"
                  ? `PR0015: ${fmtZero(data.summary.tong_pr0015_kg, 3)} · LP152: ${fmtZero(data.summary.tong_lp152_kg, 3)}`
                  : data.summary.cat_mach_mode === "NONE"
                    ? "Không sử dụng trong kỳ"
                    : `Mã duy nhất: ${data.summary.cat_mach_mode}`
              }
            />
          </StatGrid>

          {/* Bảng 17 cột chuẩn F14 */}
          {data.rows.length === 0 ? (
            <ListState kind="empty" message="Chưa có hồ đánh đông nào trong khoảng ngày / điều kiện đã chọn." />
          ) : (
            <ResponsiveTableWrapper>
              <table className="enterprise-table dense min-w-[1380px]">
                <thead>
                  <tr>
                    <th className="text-center whitespace-nowrap">Ngày</th>
                    <th className="text-center whitespace-nowrap">Hồ</th>
                    <th className="whitespace-nowrap">Nguồn gốc</th>
                    <th className="text-center whitespace-nowrap">Chứng nhận</th>
                    <th className="text-center whitespace-nowrap">Loại CSR</th>
                    <th className="text-right whitespace-nowrap">Quy khô (kg)</th>
                    <th className="text-center whitespace-nowrap">Mương</th>
                    <th className="text-right whitespace-nowrap">pH sau</th>
                    <th className="text-right whitespace-nowrap">pH đđ</th>
                    <th className="text-right whitespace-nowrap">Độ nhớt</th>
                    <th className="text-right whitespace-nowrap">{doseHeader}</th>
                    <th className="text-right whitespace-nowrap">{kgHeader}</th>
                    <th className="text-right whitespace-nowrap">HAS (kg)</th>
                    <th className="text-right whitespace-nowrap">Acid formic (kg)</th>
                    <th className="text-right whitespace-nowrap">DD NH3 10% cấp xe (kg)</th>
                    <th className="text-right whitespace-nowrap">DD NH3 10% đổ hồ (kg)</th>
                    <th className="text-right whitespace-nowrap">Metabisunfit (kg)</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={r.tank_id}>
                      <td className="text-center whitespace-nowrap font-code">{formatIsoDateVN(r.ngay)}</td>
                      <td className="text-center whitespace-nowrap">
                        <Link
                          href={`/dashboard/storage/${r.ngan_id}`}
                          className="font-bold text-brand-700 hover:underline"
                        >
                          {r.ma_ho}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap">{nguonGocLabel(r.nguon_goc)}</td>
                      <td className="text-center whitespace-nowrap text-xs text-slate-600">{r.chung_nhan || "—"}</td>
                      <td className="text-center whitespace-nowrap font-semibold text-slate-800">{r.loai_csr || "—"}</td>
                      <td className="text-right font-code font-semibold">{fmtNum(r.quy_kho_kg, 0)}</td>
                      <td className="text-center whitespace-nowrap font-code text-xs">{r.muong_label || "—"}</td>
                      <td className="text-right font-code">{fmtNum(r.ph_sau, 2)}</td>
                      <td className="text-right font-code">{fmtNum(r.ph_dd, 2)}</td>
                      <td className="text-right font-code">{fmtNum(r.do_nhot, 1)}</td>
                      <td className="text-right font-code whitespace-nowrap">
                        {formatF14CutChemCell(r, data.summary.cat_mach_mode, "dose") || "—"}
                      </td>
                      <td className="text-right font-code whitespace-nowrap">
                        {formatF14CutChemCell(r, data.summary.cat_mach_mode, "kg") || "—"}
                      </td>
                      <td className="text-right font-code">{fmtNum(r.has_kg, 2)}</td>
                      <td className="text-right font-code">{fmtNum(r.acid_formic_kg, 2)}</td>
                      <td className="text-right font-code">{fmtNum(r.nh3_cap_xe_kg, 2)}</td>
                      <td className="text-right font-code">{fmtNum(r.nh3_do_ho_kg, 2)}</td>
                      <td className="text-right font-code">{fmtNum(r.meta_kg, 2)}</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-bold">
                    <td colSpan={5} className="text-center">
                      TỔNG CỘNG ({data.summary.tong_ho} hồ)
                    </td>
                    <td className="text-right font-code">{fmtZero(data.summary.tong_qk_kg, 0)}</td>
                    <td colSpan={5} />
                    <td className="text-right font-code whitespace-nowrap">
                      {data.summary.cat_mach_mode === "MIXED"
                        ? `PR: ${fmtZero(data.summary.tong_pr0015_kg, 3)} | LP: ${fmtZero(data.summary.tong_lp152_kg, 3)}`
                        : fmtZero(data.summary.tong_cat_mach_kg, 3)}
                    </td>
                    <td className="text-right font-code">{fmtZero(data.summary.tong_has_kg, 2)}</td>
                    <td className="text-right font-code">{fmtZero(data.summary.tong_acid_formic_kg, 2)}</td>
                    <td className="text-right font-code">{fmtZero(data.summary.tong_nh3_cap_xe_kg, 2)}</td>
                    <td className="text-right font-code">{fmtZero(data.summary.tong_nh3_do_ho_kg, 2)}</td>
                    <td className="text-right font-code">{fmtZero(data.summary.tong_meta_kg, 2)}</td>
                  </tr>
                </tbody>
              </table>
            </ResponsiveTableWrapper>
          )}
        </>
      )}

      {/* Lịch sử các kỳ F14 đã lập & gửi ký số */}
      <section className="space-y-2.5 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-black text-slate-800">
            <History size={15} className="text-slate-500" />
            Lịch sử bản cứng {F14_DOC_CODE} đã lập / ký số ({snapshots.length})
          </h3>
          <Link
            href="/dashboard/iso/forms?tab=system&ma=NMCB-QT01-F14"
            className="text-xs font-bold text-brand-700 hover:underline"
          >
            Xem trong Thực hiện hồ sơ ISO →
          </Link>
        </div>

        {snapUnavailable ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            Chưa tạo bảng <code>latex_chem_report_snapshots</code> — vui lòng chạy migration{" "}
            <code>20261262_latex_chem_report_f14.sql</code> trên Supabase để bật lưu bản cứng & ký số F14.
          </div>
        ) : snapLoading && snapshots.length === 0 ? (
          <ListState kind="loading" />
        ) : snapshots.length === 0 ? (
          <ListState kind="empty" message="Chưa có kỳ báo cáo F14 nào được lập và gửi ký số." />
        ) : (
          <ResponsiveTableWrapper>
            <table className="enterprise-table dense min-w-[880px]">
              <thead>
                <tr>
                  <th>Kỳ theo dõi</th>
                  <th className="text-right">Số hồ · Tổng QK</th>
                  <th>Người lập → Ban giám đốc</th>
                  <th>Trạng thái</th>
                  <th>Lập lúc</th>
                  <th className="text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {snapshots.map((s) => {
                  const st = STATUS_META[s.trang_thai] || STATUS_META.chua_gui_ky
                  return (
                    <tr key={s.id}>
                      <td className="font-bold text-slate-800 whitespace-nowrap">
                        {f14PeriodLabel(s.tu_ngay, s.den_ngay)}
                        <span className="block text-[11px] font-medium text-slate-500">{s.ma_tai_lieu}</span>
                      </td>
                      <td className="text-right font-code whitespace-nowrap">
                        {s.tong_ho} hồ · {fmtZero(s.tong_qk_kg, 0)} kg
                      </td>
                      <td className="text-xs text-slate-700">
                        <span>{s.nguoi_lap_ten || "—"}</span>
                        {s.giam_doc_ten && (
                          <span className="text-slate-500"> → {s.giam_doc_ten}</span>
                        )}
                      </td>
                      <td>
                        <StatusBadge tone={st.tone} label={st.label} size="xs" />
                        {s.tra_ve_ly_do && s.trang_thai === "tra_ve" && (
                          <span className="mt-0.5 block max-w-[220px] truncate text-[11px] text-rose-700" title={s.tra_ve_ly_do}>
                            Lý do: {s.tra_ve_ly_do}
                          </span>
                        )}
                      </td>
                      <td className="text-xs text-slate-500 whitespace-nowrap">
                        {formatFactoryDateTimeVN(new Date(s.created_at))}
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openSnapshotFile(s.id, false)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:border-mod-600"
                          >
                            <Eye size={13} /> Xem PDF
                          </button>
                          <button
                            type="button"
                            onClick={() => void openSnapshotFile(s.id, true)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-600 hover:border-mod-600"
                            title="Tải PDF"
                          >
                            <Download size={13} />
                          </button>
                          {s.toi_luot_ky && s.yeu_cau_ky_id && (
                            <Link
                              href={`/dashboard/ky/${s.yeu_cau_ky_id}`}
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-amber-600 px-2.5 text-xs font-bold text-white hover:bg-amber-700"
                            >
                              <PenLine size={13} /> Ký ngay
                            </Link>
                          )}
                          {canManage && (s.trang_thai === "chua_gui_ky" || s.trang_thai === "tra_ve") && (
                            <button
                              type="button"
                              onClick={() => setSignModal({ mode: "existing", snap: s })}
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-brand-700 px-2.5 text-xs font-bold text-white hover:bg-brand-800"
                            >
                              <Send size={13} /> {s.trang_thai === "tra_ve" ? "Gửi ký lại" : "Gửi ký"}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </ResponsiveTableWrapper>
        )}
      </section>

      {/* Modal xem trước PDF F14 */}
      {previewOpen && data && (
        <ModalShell
          title={`${F14_DOC_CODE} · Sổ theo dõi hóa chất đánh đông (${f14PeriodLabel(data.from, data.to)})`}
          onClose={() => setPreviewOpen(false)}
          maxWidth="6xl"
          footer={
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="h-9 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-600 hover:bg-slate-50"
              >
                Đóng
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadPdf()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand-700 px-4 text-xs font-bold text-white hover:bg-brand-800"
              >
                <Download size={14} /> Tải PDF F14
              </button>
            </div>
          }
        >
          <div className="h-[72vh]">
            <DocViewer
              active={previewOpen}
              loadBytes={buildPdfBytes}
              sourceKey={`f14-preview-${from}-${to}-${previewVersion}`}
              kind="pdf"
              fileExt="pdf"
              label={`${F14_DOC_CODE} · Bản xem trước`}
            />
          </div>
        </ModalShell>
      )}

      {/* Modal chọn Người lập & Ban giám đốc để Gửi ký số 2 cấp */}
      {signModal && (
        <ModalShell
          title={
            signModal.mode === "new"
              ? `Lập & Gửi ký số ${F14_DOC_CODE}`
              : `Gửi ký số ${F14_DOC_CODE} (${f14PeriodLabel(signModal.snap.tu_ngay, signModal.snap.den_ngay)})`
          }
          onClose={() => !sendingSign && setSignModal(null)}
          maxWidth="lg"
          footer={
            <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
              <button
                type="button"
                disabled={sendingSign}
                onClick={() => setSignModal(null)}
                className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
              >
                Để sau
              </button>
              <button
                type="button"
                disabled={sendingSign || !nguoiLapId || !giamDocId || nguoiLapId === giamDocId}
                onClick={() => void handleSubmitSign()}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-brand-700 px-4 text-sm font-bold text-white hover:bg-brand-800 disabled:opacity-50"
              >
                <Send size={15} /> {sendingSign ? "Đang gửi ký…" : "Gửi ký số"}
              </button>
            </div>
          }
        >
          <div className="space-y-3 text-sm">
            <p className="text-slate-600">
              Ký số 2 cấp tự động theo khung ký của <b>{F14_DOC_CODE}</b>: <b>Người lập</b> ký trước,{" "}
              <b>Ban giám đốc</b> phê duyệt cuối và đồng bộ sang <b>Thực hiện hồ sơ ISO</b>.
            </p>
            {signModal.mode === "new" && data && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                Kỳ: <b>{f14PeriodLabel(data.from, data.to)}</b> · <b>{data.summary.tong_ho} hồ</b> · Tổng QK:{" "}
                <b>{fmtZero(data.summary.tong_qk_kg, 0)} kg</b>
              </div>
            )}
            {!approvers && !approverErr && <p className="text-slate-500">Đang tải danh sách người ký…</p>}
            {approverErr && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
                {approverErr}
              </div>
            )}
            {approvers && (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-600">Người lập (ký bước 1) *</span>
                  <span className="block text-[11px] text-slate-400">Mặc định là bạn · chọn trong nhân viên nhà máy</span>
                  <select className={selectCls} value={nguoiLapId} onChange={(e) => setNguoiLapId(e.target.value)}>
                    <option value="">— Chọn —</option>
                    {approvers.nguoiLap.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.full_name}
                        {p.chuc_vu ? ` — ${p.chuc_vu}` : ""}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-600">Ban giám đốc (phê duyệt bước 2) *</span>
                  <span className="block text-[11px] text-slate-400">
                    Tự gợi ý Giám đốc mặc định · đổi được nếu cần
                  </span>
                  <select className={selectCls} value={giamDocId} onChange={(e) => setGiamDocId(e.target.value)}>
                    <option value="">— Chọn —</option>
                    {approvers.bgd.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.full_name} — {p.chuc_vu}
                      </option>
                    ))}
                  </select>
                  {approvers.bgdFallback && (
                    <span className="block text-[11px] text-amber-700">
                      Không có Giám đốc thuộc NMCB — đang liệt kê toàn nhà máy.
                    </span>
                  )}
                </label>
              </div>
            )}
            {nguoiLapId && nguoiLapId === giamDocId && (
              <p className="font-semibold text-red-700">Người lập và Ban giám đốc phải là 2 người khác nhau.</p>
            )}
            {sendError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
                {sendError}
              </div>
            )}
          </div>
        </ModalShell>
      )}
    </div>
  )
}
