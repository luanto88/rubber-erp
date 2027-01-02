"use client"

// GĐ5 (2026-12-07) — Chi tiết 1 "phiếu hệ thống" trong Thực hiện hồ sơ ISO (F09 / F11 / F12 / F01 / F02 do module tự dựng).
// Chỉ XEM: ký F11/F12 vẫn ở màn ký chung (bấm "Ký ngay"), sửa / lập lại ở module nguồn. Chuẩn 70/30 (rule 29 mục C).

import { useCallback, useEffect, useState } from "react"
import { useParams } from "next/navigation"
import { AlertTriangle, BadgeCheck, Download, ExternalLink, FileText, PenLine, Share2, ShieldCheck } from "lucide-react"
import { authFetch } from "@/lib/auth-fetch"
import { IsoShell } from "../../../_components/iso-shell"
import { DistributionModal } from "../../../_components/distribution-modal"
import { IsoDistributionTab } from "../../../_components/iso-distribution-tab"
import { DetailSplitLayout } from "@/app/dashboard/_components/doc-ui/detail-split-layout"
import { DetailPageHeader, HeaderButton } from "@/app/dashboard/_components/doc-ui/detail-page-header"
import { DocViewer } from "@/app/dashboard/_components/doc-ui/doc-viewer"
import { useIsDesktop } from "@/app/dashboard/_components/doc-ui/use-is-desktop"
import { InspectorCard, MetaList, MetaRow, StatusSummaryBar } from "@/app/dashboard/_components/doc-ui/inspector-card"
import { SignActionBox, type SignAction } from "@/app/dashboard/_components/doc-ui/sign-action-box"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"
import { openSecureFile } from "@/app/dashboard/_components/secure-file-open"
import { buildSnapshotVerifyUrl } from "@/lib/pdf-approval-stamp"
import {
  GENERATED_SOURCE_LABEL,
  GENERATED_STATUS_LABEL,
  GENERATED_STATUS_TONE,
  formatIsoDayVN,
  generatedSourceHref,
  type GeneratedRecordView,
} from "@/lib/iso/generated-record-types"

type Detail = {
  row: GeneratedRecordView
  template: { id: string; ma_tai_lieu: string | null; ten_tai_lieu: string | null } | null
  sheetId: string | null
  fileKy: boolean
  canDistribute?: boolean
  isAdmin?: boolean
}

const chip = "rounded-full bg-white/80 border border-slate-200 px-2.5 py-0.5 text-[12px] font-semibold text-slate-600"

export default function GeneratedRecordDetailPage() {
  const params = useParams<{ id: string }>()
  const id = typeof params?.id === "string" ? params.id : ""
  const isDesktop = useIsDesktop()
  const [detail, setDetail] = useState<Detail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [mobileTab, setMobileTab] = useState<"doc" | "info">("doc")
  const [toast, setToast] = useState<string | null>(null)
  const [distModalOpen, setDistModalOpen] = useState(false)
  const [distRefreshKey, setDistRefreshKey] = useState(0)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await authFetch(`/api/iso/generated-records/${id}`)
      const json = (await res.json()) as Detail & { error?: string }
      if (!res.ok) throw new Error(json.error || "Không tải được phiếu.")
      setDetail(json)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không tải được phiếu.")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  // Tự động ghi nhận mốc Đã xem nếu người dùng là người nhận phân phối phiếu hệ thống này
  useEffect(() => {
    if (!detail?.row?.id) return
    void authFetch("/api/iso/distribute/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ docId: detail.row.id, action: "view", itemType: "system" }),
    }).catch(() => {})
  }, [detail?.row?.id])

  if (loading) return <IsoShell><ListState kind="loading" /></IsoShell>
  if (error || !detail) {
    return <IsoShell><ListState kind="error" message={error || "Không tìm thấy phiếu."} onRetry={() => void load()} /></IsoShell>
  }

  const r = detail.row
  const ngay = formatIsoDayVN(r.ngay)
  const download = async () => {
    const res = await openSecureFile(`/api/iso/generated-records/${r.id}/file-url?download=1`, { notify: false })
    if (!res.ok) {
      setToast(res.error)
      window.setTimeout(() => setToast(null), 3500)
    }
  }
  const sourceHref = generatedSourceHref(r, detail.sheetId)
  const primary: SignAction | null =
    r.toi_luot_ky && r.yeu_cau_ky_id
      ? { key: "sign", label: "Ký ngay", icon: <PenLine size={16} />, onClick: () => window.location.assign(`/dashboard/ky/${r.yeu_cau_ky_id}`) }
      : null
  const secondary: SignAction[] = [
    { key: "download", label: "Tải PDF", icon: <Download size={16} />, onClick: () => void download() },
    {
      key: "source",
      label: r.modun === "product" ? "Mở ở Thành phẩm" : r.modun === "storage" ? "Mở ở Kho nguyên liệu" : "Mở ở Chấm công",
      icon: <ExternalLink size={16} />,
      onClick: () => window.location.assign(sourceHref),
    },
  ]
  const verifyUrl = r.verify_token ? buildSnapshotVerifyUrl(r.verify_token) : null
  const statusBadge = <StatusBadge tone={GENERATED_STATUS_TONE[r.trang_thai]} label={GENERATED_STATUS_LABEL[r.trang_thai]} size="md" />

  return (
    <IsoShell>
      {toast && (
        <div className="fixed top-4 left-1/2 z-[70] -translate-x-1/2 rounded-2xl bg-red-600 px-5 py-3 text-sm font-bold text-white shadow-2xl">{toast}</div>
      )}
      <DetailSplitLayout
        mobilePrimary={primary}
        mobileTab={mobileTab}
        onMobileTabChange={setMobileTab}
        header={
          <DetailPageHeader
            backHref="/dashboard/iso/forms?tab=system"
            backLabel="Quay lại Tài liệu hệ thống"
            eyebrow="Phiếu hệ thống"
            title={r.tieu_de}
            code={r.ma_tai_lieu}
            tags={
              <>
                <span className={chip}>{ngay}</span>
                {r.day_chuyen && <span className={chip}>{r.day_chuyen}</span>}
                <StatusBadge tone="accent" label={GENERATED_SOURCE_LABEL[r.modun]} size="sm" />
              </>
            }
            actions={
              <>
                {detail.canDistribute && (
                  <HeaderButton
                    tone="brand"
                    icon={<Share2 size={15} />}
                    label="Phân phối"
                    onClick={() => setDistModalOpen(true)}
                  />
                )}
                <HeaderButton icon={<Download size={15} />} label="Tải PDF" onClick={() => void download()} />
              </>
            }
          />
        }
        banners={
          r.mau_thieu ? (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              Chưa có biểu mẫu {r.ma_tai_lieu} đang hiệu lực trong kho tài liệu ISO — phiếu vẫn được lưu theo mã, tự gắn khi biểu mẫu được ban hành.
            </div>
          ) : null
        }
        document={
          <DocViewer
            key={`gen-${r.id}-${r.trang_thai}`}
            active={isDesktop || mobileTab === "doc"}
            endpoint={`/api/iso/generated-records/${r.id}/file-url`}
            kind="pdf"
            fileExt="pdf"
            label={`${r.ma_tai_lieu} · ${detail.fileKy ? "file ký" : "bản cứng"}`}
          />
        }
        inspector={
          <>
            <StatusSummaryBar domain="form" status={null} badge={statusBadge} headline={`${r.ma_tai_lieu} · ${ngay}`} />
            <SignActionBox mobileDocked title="Hành động" primary={primary} secondary={secondary} />
            <InspectorCard title="Thông tin phiếu" icon={FileText}>
              <MetaList>
                <MetaRow
                  label="Biểu mẫu ISO"
                  value={
                    detail.template ? (
                      <a className="font-semibold text-brand-700 hover:underline" href={`/dashboard/iso/documents/${detail.template.id}`}>
                        {detail.template.ma_tai_lieu} {detail.template.ten_tai_lieu ? `— ${detail.template.ten_tai_lieu}` : ""}
                      </a>
                    ) : (
                      <span className="text-amber-700">Chưa có biểu mẫu hiệu lực</span>
                    )
                  }
                />
                <MetaRow label="Phòng ban" value={r.phong_ban || "—"} />
                <MetaRow label="Ngày" value={ngay} />
                {r.day_chuyen && <MetaRow label="Dây chuyền" value={r.day_chuyen} />}
                <MetaRow label="Người lập bản cứng" value={r.nguoi_lap_ten || "—"} />
                <MetaRow label="Nguồn" value={GENERATED_SOURCE_LABEL[r.modun]} />
              </MetaList>
            </InspectorCard>
            <InspectorCard title={r.loai === "F11" || r.loai === "F12" ? "Ký số" : "Xác nhận"} icon={r.loai === "F11" || r.loai === "F12" ? PenLine : BadgeCheck}>
              <MetaList>
                <MetaRow label="Trạng thái" value={statusBadge} />
                <MetaRow
                  label={r.loai === "F09" ? "Xác nhận nhập kho" : r.loai === "F01" || r.loai === "F02" ? "Duyệt phiếu" : "Phê duyệt"}
                  value={r.nguoi_phe_duyet_ten ? `${r.nguoi_phe_duyet_ten}${r.phe_duyet_luc ? ` · ${new Date(r.phe_duyet_luc).toLocaleString("vi-VN")}` : ""}` : "—"}
                />
                {(r.loai === "F11" || r.loai === "F12") && <MetaRow label="Luồng ký" value="Người lập → Giám đốc (ký ở Thành phẩm)" />}
              </MetaList>
            </InspectorCard>
            <InspectorCard title="Bảo chứng" icon={ShieldCheck}>
              <MetaList>
                <MetaRow label="Mã kiểm (SHA-256)" value={r.sha256 ? <span className="break-all font-mono text-[11px]">{r.sha256}</span> : "—"} />
                {verifyUrl && (
                  <MetaRow
                    label="Trang xác thực"
                    value={<a className="font-semibold text-brand-700 hover:underline" href={verifyUrl} target="_blank" rel="noreferrer">Mở</a>}
                  />
                )}
              </MetaList>
            </InspectorCard>
          </>
        }
      />
      {r.trang_thai === "da_phe_duyet" && (
        <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-800">
            <Share2 size={15} className="text-brand-600" />
            Phân phối & Theo dõi tiếp nhận
          </p>
          <IsoDistributionTab
            factoryId={r.factory_id}
            scope="form"
            docId={r.id}
            singleItemType="system"
            canDistribute={!!detail.canDistribute}
            isAdmin={!!detail.isAdmin}
            refreshKey={distRefreshKey}
            onOpenDistribute={() => setDistModalOpen(true)}
          />
        </div>
      )}
      {distModalOpen && (
        <DistributionModal
          factoryId={r.factory_id}
          initialDocIds={[r.id]}
          itemType="system"
          formCode={r.ma_tai_lieu}
          formTitle={r.tieu_de}
          onClose={() => setDistModalOpen(false)}
          onSuccess={() => setDistRefreshKey((k) => k + 1)}
        />
      )}
    </IsoShell>
  )
}
