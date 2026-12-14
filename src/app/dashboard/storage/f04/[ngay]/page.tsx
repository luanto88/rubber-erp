"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import {
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  FileText,
  History,
  Scale,
  ShieldCheck,
  Table2,
  Undo2,
} from "lucide-react"
import { getActiveFactoryId, getFreshAuthSession, hasPermission, hydrateActiveSession, type SessionUser } from "@/lib/auth"
import { formatDateDisplay, formatFactoryDateTimeVN } from "@/lib/date-utils"
import { downloadPdfBytes, resolveApprovedPdf } from "@/lib/approval-snapshots/client"
import { eventOf, type ApprovalEvent } from "@/lib/approval-snapshots/types"
import { F04_DOC_CODE, f04CodeForDay, f04PdfFileName, type F04DayData } from "@/lib/latex/f04-model"
import { buildLatexF04PdfBytes } from "@/lib/latex-f04-pdf"
import {
  approveLatexF04CanDoi,
  approveLatexF04TiepNhan,
  nguonGocLabel,
  unapproveLatexF04,
} from "@/lib/latex/tanks-client"
import { loadLatexF04DayData } from "../../latex-actions"
import { moduleThemeClass } from "@/app/dashboard/_components/doc-ui/module-theme"
import { PageBackgroundMotif } from "@/app/dashboard/_components/page-background-motif"
import { DetailSplitLayout } from "@/app/dashboard/_components/doc-ui/detail-split-layout"
import { DetailPageHeader, HeaderButton } from "@/app/dashboard/_components/doc-ui/detail-page-header"
import { HeaderQr } from "@/app/dashboard/_components/doc-ui/header-qr"
import { DocViewer } from "@/app/dashboard/_components/doc-ui/doc-viewer"
import { useIsDesktop } from "@/app/dashboard/_components/doc-ui/use-is-desktop"
import { InspectorCard, MetaList, MetaRow } from "@/app/dashboard/_components/doc-ui/inspector-card"
import { SignActionBox, type SignAction } from "@/app/dashboard/_components/doc-ui/sign-action-box"
import { TimelineProgress, TimelineSteps, type TimelineStepItem } from "@/app/dashboard/_components/doc-ui/timeline-steps"
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { ReasonConfirmDialog } from "@/app/dashboard/_components/reason-confirm-dialog"

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const LIST_HREF = "/dashboard/storage?line=mu_nuoc"

const fmtNum = (v: number | null | undefined, digits = 1) =>
  v == null || !Number.isFinite(Number(v)) ? "—" : Number(v).toLocaleString("vi-VN", { maximumFractionDigits: digits })

const LOG_ACTION_LABEL: Record<string, string> = {
  duyet_tiep_nhan: "Duyệt tiếp nhận (Lần 1)",
  chot_can_doi: "Chốt cân đối (Lần 2)",
  huy_tiep_nhan: "Huỷ duyệt tiếp nhận",
  huy_can_doi: "Huỷ chốt cân đối",
}

export default function LatexF04DetailPage() {
  const params = useParams<{ ngay: string }>()
  const ngay = typeof params?.ngay === "string" ? params.ngay : ""
  const validDate = ISO_DATE_RE.test(ngay)
  const isDesktop = useIsDesktop()

  const [factoryId, setFactoryId] = useState<string | null>(null)
  const [user, setUser] = useState<SessionUser | null>(null)
  const [data, setData] = useState<F04DayData | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [mobileTab, setMobileTab] = useState<"doc" | "info">("doc")
  const [docTab, setDocTab] = useState<"pdf" | "balance">("pdf")
  const [origin, setOrigin] = useState("")
  const [snapshotHint, setSnapshotHint] = useState<string | null>(null)
  const [pdfVersion, setPdfVersion] = useState(0)

  const [busy, setBusy] = useState(false)
  const [unapproveStage, setUnapproveStage] = useState<"tiep_nhan" | "can_doi" | null>(null)
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    setOrigin(window.location.origin)
    void (async () => {
      const [fid, hydrated] = await Promise.all([getActiveFactoryId(), hydrateActiveSession()])
      setFactoryId(fid)
      setUser(hydrated.user)
    })()
  }, [])

  const load = useCallback(async () => {
    if (!factoryId || !validDate) return
    setLoading(true)
    setLoadError(null)
    try {
      const session = await getFreshAuthSession()
      const res = await loadLatexF04DayData(session?.access_token ?? null, factoryId, ngay)
      setData(res)
      setPdfVersion((v) => v + 1)
    } catch (e) {
      setLoadError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [factoryId, ngay, validDate])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), toast.ok ? 4500 : 8000)
    return () => window.clearTimeout(t)
  }, [toast])

  const isAdmin = user?.role === "admin"
  const canApprove = isAdmin || hasPermission(user, "storage.latex_f04_approve")

  const qrUrl = origin ? `${origin}/dashboard/storage/f04/${ngay}` : `/dashboard/storage/f04/${ngay}`
  const localEvents = useMemo<ApprovalEvent[]>(() => {
    const out: ApprovalEvent[] = []
    if (data?.approval?.tiep_nhan_luc) {
      out.push({ kind: "duyet_tiep_nhan", ten: data.approval.tiep_nhan_ten || "Người duyệt", luc: data.approval.tiep_nhan_luc })
    }
    if (data?.approval?.can_doi_luc) {
      out.push({ kind: "chot_can_doi", ten: data.approval.can_doi_ten || "Người duyệt", luc: data.approval.can_doi_luc })
    }
    return out
  }, [data?.approval])

  const resolvePdfBytes = useCallback(async (): Promise<Uint8Array> => {
    if (!data || !factoryId) throw new Error("Chưa có dữ liệu F04.")
    const build = (events: ApprovalEvent[], verifyToken: string | null) => {
      const tn = eventOf(events, "duyet_tiep_nhan")
      const cd = eventOf(events, "chot_can_doi")
      return buildLatexF04PdfBytes({
        data,
        qrUrl,
        stamps: {
          tiepNhan: tn ? { ten: tn.ten, luc: tn.luc } : null,
          canDoi: cd ? { ten: cd.ten, luc: cd.luc } : null,
        },
        verifyToken,
      })
    }
    if (localEvents.length === 0) {
      setSnapshotHint(null)
      return build([], null)
    }
    const res = await resolveApprovedPdf({
      factoryId,
      loai: "latex_f04",
      nguonId: ngay,
      fileName: f04PdfFileName(ngay),
      localEvents,
      build,
    })
    setSnapshotHint(res.hint)
    if (res.warning) setToast({ ok: false, text: res.warning })
    return res.bytes
  }, [data, factoryId, localEvents, ngay, qrUrl])

  const handleDownloadPdf = async () => {
    try {
      const bytes = await resolvePdfBytes()
      downloadPdfBytes(bytes, f04PdfFileName(ngay))
    } catch (e) {
      setToast({ ok: false, text: (e as Error).message })
    }
  }

  const handleApproveTiepNhan = async () => {
    setBusy(true)
    try {
      await approveLatexF04TiepNhan(ngay)
      setToast({ ok: true, text: "Đã duyệt tiếp nhận (Lần 1) — đang tạo bản cứng & đồng bộ hồ sơ ISO." })
      await load()
    } catch (e) {
      setToast({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  const handleApproveCanDoi = async () => {
    setBusy(true)
    try {
      await approveLatexF04CanDoi(ngay)
      setToast({ ok: true, text: "Đã chốt cân đối thành phẩm (Lần 2) — bản cứng mới sẽ thay bản cũ trên ISO." })
      await load()
    } catch (e) {
      setToast({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  const handleUnapprove = async (lyDo: string) => {
    if (!unapproveStage) return
    setBusy(true)
    try {
      await unapproveLatexF04(ngay, unapproveStage, lyDo)
      setUnapproveStage(null)
      setToast({ ok: true, text: unapproveStage === "can_doi" ? "Đã huỷ chốt cân đối." : "Đã huỷ duyệt tiếp nhận." })
      await load()
    } catch (e) {
      setToast({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  if (!validDate) {
    return (
      <div className={moduleThemeClass("amber")}>
        <ListState kind="error" message="Ngày đánh đông không hợp lệ." />
      </div>
    )
  }

  const status = data?.approval?.trang_thai || "chua_duyet"
  const dayVN = formatDateDisplay(ngay) || ngay
  const docCode = f04CodeForDay(ngay)

  const timelineSteps: TimelineStepItem[] = [
    {
      key: "ho",
      stepNo: 1,
      role: "Tổ đánh đông",
      title: data ? `${data.tanks.length} hồ (${data.allClosed ? "đã đóng đủ" : "còn hồ đang nhận"})` : "—",
      state: data?.allClosed ? "done" : "current",
    },
    {
      key: "tiep_nhan",
      stepNo: 2,
      role: "Duyệt tiếp nhận (Lần 1)",
      title: data?.approval?.tiep_nhan_luc
        ? `${data.approval.tiep_nhan_ten || "Đã duyệt"} · ${formatFactoryDateTimeVN(new Date(data.approval.tiep_nhan_luc))}`
        : data?.allClosed
          ? "Sẵn sàng duyệt tiếp nhận"
          : "Chờ đóng hết hồ trong ngày",
      state: data?.approval?.tiep_nhan_luc ? "done" : data?.allClosed ? "current" : "waiting",
      isMine: !data?.approval?.tiep_nhan_luc && !!data?.allClosed && canApprove,
    },
    {
      key: "can_doi",
      stepNo: 3,
      role: "Chốt cân đối (Lần 2)",
      title: data?.approval?.can_doi_luc
        ? `${data.approval.can_doi_ten || "Đã chốt"} · ${formatFactoryDateTimeVN(new Date(data.approval.can_doi_luc))}`
        : data?.approval?.tiep_nhan_luc
          ? data.allProduced
            ? "Sẵn sàng chốt cân đối"
            : "Chờ mọi hồ chuyển Đã sản xuất"
          : "Chờ duyệt tiếp nhận trước",
      state: data?.approval?.can_doi_luc ? "done" : data?.approval?.tiep_nhan_luc ? "current" : "waiting",
      isMine: !!data?.approval?.tiep_nhan_luc && !data?.approval?.can_doi_luc && !!data?.allProduced && canApprove,
    },
  ]
  const doneCount = timelineSteps.filter((s) => s.state === "done").length

  let primary: SignAction | null = null
  if (canApprove && data && data.tanks.length > 0) {
    if (!data.approval?.tiep_nhan_luc) {
      primary = {
        key: "tiep_nhan",
        label: "Duyệt tiếp nhận (Lần 1)",
        icon: <ClipboardCheck size={16} />,
        onClick: () => void handleApproveTiepNhan(),
        disabled: busy || !data.allClosed,
        loading: busy,
      }
    } else if (!data.approval?.can_doi_luc) {
      primary = {
        key: "can_doi",
        label: "Chốt cân đối (Lần 2)",
        icon: <CheckCircle2 size={16} />,
        onClick: () => void handleApproveCanDoi(),
        disabled: busy || !data.allProduced,
        loading: busy,
      }
    }
  }

  const secondary: SignAction[] = [
    {
      key: "download",
      label: "Tải PDF F04",
      icon: <Download size={14} />,
      onClick: () => void handleDownloadPdf(),
      disabled: !data || data.tanks.length === 0,
    },
  ]

  const danger: SignAction[] = []
  if (isAdmin && data?.approval?.can_doi_luc) {
    danger.push({
      key: "unapprove_cd",
      label: "Huỷ chốt cân đối",
      icon: <Undo2 size={14} />,
      onClick: () => setUnapproveStage("can_doi"),
      disabled: busy,
    })
  }
  if (isAdmin && data?.approval?.tiep_nhan_luc) {
    danger.push({
      key: "unapprove_tn",
      label: "Huỷ duyệt tiếp nhận",
      icon: <Undo2 size={14} />,
      onClick: () => setUnapproveStage("tiep_nhan"),
      disabled: busy,
    })
  }

  const statusTone =
    status === "da_chot_can_doi"
      ? { bg: "border-emerald-200 bg-emerald-50 text-emerald-800", text: "Đã chốt cân đối (Hoàn tất F04)" }
      : status === "da_duyet_tiep_nhan"
        ? { bg: "border-sky-200 bg-sky-50 text-sky-800", text: "Đã duyệt tiếp nhận · Chờ chốt cân đối" }
        : { bg: "border-amber-200 bg-amber-50 text-amber-800", text: "Chưa duyệt tiếp nhận" }

  return (
    <div className={moduleThemeClass("amber")}>
      <PageBackgroundMotif theme="amber" />
      {toast && (
        <div className={`fixed left-1/2 top-4 z-50 max-w-xl -translate-x-1/2 rounded-2xl px-5 py-3 text-sm font-bold text-white shadow-2xl ${toast.ok ? "bg-emerald-600" : "bg-red-600"}`}>
          {toast.text}
        </div>
      )}

      {loading ? (
        <ListState kind="loading" />
      ) : loadError ? (
        <ListState kind="error" message={loadError} onRetry={() => void load()} />
      ) : !data || data.tanks.length === 0 ? (
        <div className="space-y-4">
          <DetailPageHeader
            backHref={LIST_HREF}
            backLabel="Hồ hỗn hợp"
            code={`${F04_DOC_CODE} · ${docCode}`}
            title={`Phiếu tiếp nhận đánh đông ngày ${dayVN}`}
          />
          <ListState kind="empty" message={`Ngày ${dayVN} chưa có hồ hỗn hợp Mủ nước nào.`} />
        </div>
      ) : (
        <DetailSplitLayout
          mobileTab={mobileTab}
          onMobileTabChange={setMobileTab}
          header={
            <DetailPageHeader
              backHref={LIST_HREF}
              backLabel="Hồ hỗn hợp"
              eyebrow={F04_DOC_CODE}
              code={docCode}
              title={`Phiếu tiếp nhận đánh đông ngày ${dayVN}`}
              subtitle={`${data.tanks.length} hồ · Tổng QK NM ${fmtNum(data.totals.qk_nm_kg, 1)} kg`}
              actions={
                <>
                  <HeaderButton icon={<Download size={15} />} label="Tải PDF F04" onClick={() => void handleDownloadPdf()} />
                  {origin ? <HeaderQr value={qrUrl} code={docCode} title={`QR Phiếu F04 ngày ${dayVN}`} /> : null}
                </>
              }
            />
          }
          document={
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SegmentedTabs
                  value={docTab}
                  onChange={setDocTab}
                  items={[
                    { key: "pdf", label: "Bản PDF F04", icon: FileText },
                    { key: "balance", label: "Cân đối thành phẩm", icon: Table2 },
                  ]}
                />
                {snapshotHint && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                    <ShieldCheck size={13} /> {snapshotHint}
                  </span>
                )}
              </div>

              {docTab === "pdf" ? (
                <DocViewer
                  key={`f04-${ngay}`}
                  active={isDesktop || mobileTab === "doc"}
                  loadBytes={resolvePdfBytes}
                  sourceKey={`f04-${ngay}-${pdfVersion}-${origin}`}
                  kind="pdf"
                  fileExt="pdf"
                  label={`${F04_DOC_CODE} · ${status === "chua_duyet" ? "Bản xem trước (chưa duyệt)" : "Bản cứng ISO"}`}
                />
              ) : (
                <ResponsiveTableWrapper>
                  <table className="enterprise-table dense min-w-[920px] bg-white">
                    <thead>
                      <tr>
                        <th>Hồ</th>
                        <th>Chủng loại · Mã nguồn</th>
                        <th>Trạng thái</th>
                        <th className="text-right">QK NM (kg)</th>
                        <th className="text-right">QK QLCL (kg)</th>
                        <th className="text-right">Chênh DRC</th>
                        <th className="text-right">TP chính phẩm</th>
                        <th className="text-right">Hạ cấp / bọt</th>
                        <th className="text-right">Thu hồi /NM</th>
                        <th className="text-right">Thu hồi /QLCL</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.balances.map((b) => (
                        <tr key={b.tank_id}>
                          <td>
                            <Link href={`/dashboard/storage/${b.ngan_id}`} className="font-bold text-brand-700 hover:underline">
                              {b.ma_ho}
                            </Link>
                          </td>
                          <td>
                            <span className="font-semibold text-slate-800">{b.csr_du_kien || "—"}</span>
                            <span className="block text-xs text-slate-500">
                              {nguonGocLabel(b.nguon_goc)}{b.chung_nhan ? ` · ${b.chung_nhan}` : ""}
                            </span>
                          </td>
                          <td>
                            <StatusBadge domain="storage" status={b.trang_thai} size="xs" />
                            {b.cho_ra_lo && (
                              <span className="mt-0.5 block text-[11px] text-amber-700">
                                Chờ ra lò ({fmtNum(b.tp_tong_kg, 0)} / {fmtNum(b.qk_nm_kg, 0)})
                              </span>
                            )}
                          </td>
                          <td className="text-right font-code">{fmtNum(b.qk_nm_kg, 1)}</td>
                          <td className="text-right font-code">{fmtNum(b.qk_qlcl_kg, 1)}</td>
                          <td className="text-right font-code">
                            {b.chenh_drc != null ? `${b.chenh_drc >= 0 ? "+" : ""}${Number(b.chenh_drc).toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—"}
                          </td>
                          <td className="text-right font-code font-semibold text-emerald-700">{fmtNum(b.tp_chinh_pham_kg, 1)}</td>
                          <td className="text-right font-code text-amber-700">{fmtNum(b.tp_ha_cap_kg, 1)}</td>
                          <td className="text-right font-code font-bold">{b.thu_hoi_nm_pct != null ? `${fmtNum(b.thu_hoi_nm_pct, 1)}%` : "—"}</td>
                          <td className="text-right font-code">{b.thu_hoi_qlcl_pct != null ? `${fmtNum(b.thu_hoi_qlcl_pct, 1)}%` : "—"}</td>
                        </tr>
                      ))}
                      <tr className="bg-slate-50 font-bold">
                        <td colSpan={3}>TỔNG NGÀY ({data.balances.length} hồ)</td>
                        <td className="text-right font-code">{fmtNum(data.totals.qk_nm_kg, 1)}</td>
                        <td className="text-right font-code">{fmtNum(data.totals.qk_qlcl_kg, 1)}</td>
                        <td />
                        <td className="text-right font-code text-emerald-700">{fmtNum(data.totals.tp_chinh_pham_kg, 1)}</td>
                        <td className="text-right font-code text-amber-700">{fmtNum(data.totals.tp_ha_cap_kg, 1)}</td>
                        <td className="text-right font-code">{data.totals.thu_hoi_nm_pct != null ? `${fmtNum(data.totals.thu_hoi_nm_pct, 1)}%` : "—"}</td>
                        <td className="text-right font-code">{data.totals.thu_hoi_qlcl_pct != null ? `${fmtNum(data.totals.thu_hoi_qlcl_pct, 1)}%` : "—"}</td>
                      </tr>
                    </tbody>
                  </table>
                </ResponsiveTableWrapper>
              )}
            </div>
          }
          inspector={
            <>
              <div className={`rounded-2xl border px-4 py-3 text-sm font-bold ${statusTone.bg}`}>
                <div className="flex items-center gap-2">
                  {status === "da_chot_can_doi" ? <CheckCircle2 size={16} /> : <Clock size={16} />}
                  <span>{statusTone.text}</span>
                </div>
                {!data.allClosed && status === "chua_duyet" && (
                  <p className="mt-1 text-xs font-medium opacity-80">Cần đóng toàn bộ hồ trong ngày trước khi duyệt tiếp nhận.</p>
                )}
                {data.approval?.tiep_nhan_luc && !data.approval?.can_doi_luc && !data.allProduced && (
                  <p className="mt-1 text-xs font-medium opacity-80">Chờ mọi hồ chuyển trạng thái &quot;Đã sản xuất&quot; để chốt cân đối.</p>
                )}
              </div>

              <SignActionBox primary={primary} secondary={secondary} danger={danger} />

              <InspectorCard
                title="Tiến trình duyệt 2 lần"
                icon={ClipboardCheck}
                actions={<span className="text-[11.5px] font-semibold text-slate-400">{doneCount}/{timelineSteps.length} bước</span>}
              >
                <div className="space-y-3">
                  <TimelineSteps steps={timelineSteps} compact />
                  <TimelineProgress done={doneCount} total={timelineSteps.length} />
                </div>
              </InspectorCard>

              <InspectorCard title="Tổng hợp ngày" icon={Scale}>
                <MetaList>
                  <MetaRow label="Mã tài liệu ISO" value={F04_DOC_CODE} mono />
                  <MetaRow label="Số hồ" value={`${data.tanks.length} hồ`} />
                  <MetaRow label="Tổng QK Nhà máy" value={`${fmtNum(data.totals.qk_nm_kg, 1)} kg`} mono />
                  <MetaRow label="Tổng QK QLCL" value={`${fmtNum(data.totals.qk_qlcl_kg, 1)} kg`} mono />
                  <MetaRow label="TP chính phẩm" value={`${fmtNum(data.totals.tp_chinh_pham_kg, 1)} kg`} mono />
                  <MetaRow label="Hạ cấp / bọt" value={`${fmtNum(data.totals.tp_ha_cap_kg, 1)} kg`} mono />
                  <MetaRow label="Thu hồi / QK NM" value={data.totals.thu_hoi_nm_pct != null ? `${fmtNum(data.totals.thu_hoi_nm_pct, 1)}%` : "—"} mono />
                </MetaList>
              </InspectorCard>

              {data.logs.length > 0 && (
                <InspectorCard title="Lịch sử duyệt F04" icon={History}>
                  <ul className="space-y-2 text-xs">
                    {data.logs.map((l) => (
                      <li key={l.id} className="rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-2">
                        <div className="font-bold text-slate-800">{LOG_ACTION_LABEL[l.hanh_dong] || l.hanh_dong}</div>
                        <div className="text-slate-500">
                          {l.actor_ten} · {formatFactoryDateTimeVN(new Date(l.created_at))}
                        </div>
                        {l.ly_do && <div className="mt-1 text-rose-700">Lý do: {l.ly_do}</div>}
                      </li>
                    ))}
                  </ul>
                </InspectorCard>
              )}
            </>
          }
        />
      )}

      {unapproveStage && (
        <ReasonConfirmDialog
          title={unapproveStage === "can_doi" ? "Huỷ chốt cân đối F04" : "Huỷ duyệt tiếp nhận F04"}
          subtitle={`${F04_DOC_CODE} · ngày ${dayVN}`}
          points={
            unapproveStage === "can_doi"
              ? ["Trạng thái lùi về Đã duyệt tiếp nhận (Lần 1).", "Bản cứng lần 2 hết hiệu lực trên trang xác thực."]
              : ["Trạng thái về Chưa duyệt (gỡ luôn chốt cân đối nếu có).", "Bản cứng cũ hết hiệu lực trên trang xác thực và hồ sơ ISO."]
          }
          confirmLabel="Xác nhận huỷ"
          busy={busy}
          onCancel={() => setUnapproveStage(null)}
          onConfirm={(reason) => void handleUnapprove(reason)}
        />
      )}
    </div>
  )
}
