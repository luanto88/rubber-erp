"use client"

import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import {
  FORM_INSTANCE_STATUS_LABEL,
  LOAI_TAI_LIEU_LABEL,
  type IsoDocument,
  type IsoFormInstance,
  type IsoFormInstanceStatus,
  type IsoTrangThai,
} from "./iso-types"
import {
  GENERATED_SOURCE_LABEL,
  GENERATED_STATUS_LABEL,
  GENERATED_STATUS_TONE,
  type GeneratedRecordStatus,
  type GeneratedRecordView,
} from "@/lib/iso/generated-record-types"

// ─── Thống kê Tài liệu ISO (đồng bộ layout & visual chuẩn VanBanStats) ────────

export function IsoDocumentsStats({ docs, loading }: { docs: IsoDocument[]; loading: boolean }) {
  if (loading) {
    return <div className="p-12 text-center text-slate-400">Đang tải thống kê...</div>
  }

  const total = docs.length
  const byStatus: Record<string, number> = {}
  const byLoai: Record<string, number> = {}
  const byPhongBan: Record<string, number> = {}
  const byStandard: Record<string, number> = {}
  const byMonth: Record<string, number> = {}

  for (const d of docs) {
    byStatus[d.trang_thai] = (byStatus[d.trang_thai] || 0) + 1
    const loai = d.loai_tai_lieu || "—"
    byLoai[loai] = (byLoai[loai] || 0) + 1
    const pb = d.phong_ban || "—"
    byPhongBan[pb] = (byPhongBan[pb] || 0) + 1
    for (const s of d.standards || []) {
      byStandard[s.tieu_chuan] = (byStandard[s.tieu_chuan] || 0) + 1
    }
    const ts = d.ngay_hieu_luc || d.created_at
    if (ts && ts.length >= 7) {
      const ym = ts.substring(0, 7)
      byMonth[ym] = (byMonth[ym] || 0) + 1
    }
  }

  const coHieuLuc = byStatus["co_hieu_luc"] || 0
  const choDuyet = (byStatus["cho_xem_xet"] || 0) + (byStatus["cho_phe_duyet"] || 0)
  const nhap = byStatus["draft"] || 0
  const hetHieuLuc = byStatus["het_hieu_luc"] || 0
  const traVe = (byStatus["tra_ve"] || 0) + (byStatus["bi_tu_choi_phe_duyet"] || 0)

  const kpiCards = [
    { label: "Tổng tài liệu", value: total, color: "bg-brand-50 text-brand-800 border-brand-200" },
    { label: "Có hiệu lực", value: coHieuLuc, color: "bg-emerald-50 text-emerald-700 border-emerald-200" },
    { label: "Đang xử lý", value: choDuyet, color: "bg-amber-50 text-amber-700 border-amber-200" },
    { label: "Nháp / Trả về", value: nhap + traVe, color: "bg-slate-50 text-slate-600 border-slate-200" },
    { label: "Hết hiệu lực", value: hetHieuLuc, color: "bg-red-50 text-red-600 border-red-200" },
  ]

  const sortedMonths = Object.keys(byMonth).sort().reverse().slice(0, 6).reverse()
  const maxMonth = Math.max(...sortedMonths.map((m) => byMonth[m]), 1)

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {kpiCards.map((k) => (
          <div key={k.label} className={`rounded-xl border p-4 ${k.color}`}>
            <p className="mb-1 text-xs font-bold opacity-70">{k.label}</p>
            <p className="text-3xl font-extrabold">{k.value}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {/* Theo tháng */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">
            Tài liệu theo tháng (6 gần nhất)
          </p>
          {sortedMonths.length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-400">Chưa có dữ liệu</p>
          ) : (
            <div className="space-y-2">
              {sortedMonths.map((ym) => {
                const pct = Math.round((byMonth[ym] / maxMonth) * 100)
                const [y, m] = ym.split("-")
                return (
                  <div key={ym} className="flex items-center gap-3">
                    <span className="w-14 shrink-0 text-xs text-slate-500">
                      {m}/{y}
                    </span>
                    <div className="relative h-5 flex-1 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-brand-500 transition-all" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="w-6 text-right text-xs font-bold text-slate-700">{byMonth[ym]}</span>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Theo loại tài liệu */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">Theo loại tài liệu</p>
          <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
            {Object.entries(byLoai)
              .sort((a, b) => b[1] - a[1])
              .map(([loai, count]) => (
                <div key={loai} className="flex items-center justify-between text-sm">
                  <span className="text-slate-700">{LOAI_TAI_LIEU_LABEL[loai] || loai}</span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-800">
                    {count}
                  </span>
                </div>
              ))}
            {Object.keys(byLoai).length === 0 && (
              <p className="py-4 text-center text-sm text-slate-400">Chưa có dữ liệu</p>
            )}
          </div>
        </div>

        {/* Theo phòng ban */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">Theo phòng ban</p>
          <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
            {Object.entries(byPhongBan)
              .sort((a, b) => b[1] - a[1])
              .map(([pb, count]) => (
                <div key={pb} className="flex items-center justify-between text-sm">
                  <span className="text-slate-700">{pb}</span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-800">
                    {count}
                  </span>
                </div>
              ))}
            {Object.keys(byPhongBan).length === 0 && (
              <p className="py-4 text-center text-sm text-slate-400">Chưa có dữ liệu</p>
            )}
          </div>
        </div>
      </div>

      {Object.keys(byStandard).length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">Theo tiêu chuẩn ISO</p>
          <div className="flex flex-wrap gap-2">
            {Object.entries(byStandard)
              .sort((a, b) => b[1] - a[1])
              .map(([std, count]) => (
                <span
                  key={std}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700"
                >
                  <span>{std}</span>
                  <span className="rounded-full bg-brand-100 px-1.5 py-0.5 text-[11px] font-extrabold text-brand-800">
                    {count}
                  </span>
                </span>
              ))}
          </div>
        </div>
      )}

      <ResponsiveTableWrapper>
        <div className="border-b border-slate-100 px-4 py-3">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Chi tiết theo trạng thái</p>
        </div>
        <table className="w-full text-sm">
          <thead className="border-b border-slate-100 bg-slate-50">
            <tr>
              <th className="px-4 py-2 text-left text-xs font-bold text-slate-500">Trạng thái</th>
              <th className="px-4 py-2 text-right text-xs font-bold text-slate-500">Số lượng</th>
              <th className="px-4 py-2 text-right text-xs font-bold text-slate-500">Tỷ lệ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {Object.entries(byStatus)
              .sort((a, b) => b[1] - a[1])
              .map(([st, cnt]) => (
                <tr key={st}>
                  <td className="px-4 py-2">
                    <StatusBadge domain="iso" status={st as IsoTrangThai} size="xs" />
                  </td>
                  <td className="px-4 py-2 text-right font-bold text-slate-800">{cnt}</td>
                  <td className="px-4 py-2 text-right text-slate-500">
                    {total > 0 ? `${Math.round((cnt / total) * 100)}%` : "—"}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </ResponsiveTableWrapper>
    </div>
  )
}

// ─── Thống kê Thực hiện hồ sơ ISO (Hồ sơ lập tay + Tài liệu hệ thống) ─────────

export function IsoFormsStats({
  instances,
  sysRows,
  templateMeta,
  loading,
}: {
  instances: IsoFormInstance[]
  sysRows: GeneratedRecordView[]
  templateMeta: Record<string, { ma: string | null; pb: string | null }>
  loading: boolean
}) {
  if (loading) {
    return <div className="p-12 text-center text-slate-400">Đang tải thống kê...</div>
  }

  const totalManual = instances.length
  const totalSys = sysRows.length
  const total = totalManual + totalSys

  const byMonth: Record<string, number> = {}
  const byMa: Record<string, number> = {}
  const byPb: Record<string, number> = {}
  const bySource: Record<string, number> = {}
  const byStatus: Record<string, number> = {}

  let approved = 0
  let inProgress = 0
  let draftOrUnstarted = 0
  let returned = 0

  for (const inst of instances) {
    bySource["Hồ sơ lập tay"] = (bySource["Hồ sơ lập tay"] || 0) + 1
    byStatus[`form:${inst.trang_thai}`] = (byStatus[`form:${inst.trang_thai}`] || 0) + 1
    const meta = inst.template_doc_id ? templateMeta[inst.template_doc_id] : undefined
    const ma = meta?.ma || "Khác"
    const pb = meta?.pb || "—"
    byMa[ma] = (byMa[ma] || 0) + 1
    byPb[pb] = (byPb[pb] || 0) + 1
    if (inst.created_at && inst.created_at.length >= 7) {
      const ym = inst.created_at.substring(0, 7)
      byMonth[ym] = (byMonth[ym] || 0) + 1
    }
    if (inst.trang_thai === "da_phe_duyet") approved++
    else if (inst.trang_thai === "cho_xem_xet" || inst.trang_thai === "cho_phe_duyet") inProgress++
    else if (inst.trang_thai === "draft") draftOrUnstarted++
    else if (inst.trang_thai === "tra_ve") returned++
  }

  for (const r of sysRows) {
    const srcLabel = GENERATED_SOURCE_LABEL[r.modun] || r.modun
    bySource[srcLabel] = (bySource[srcLabel] || 0) + 1
    byStatus[`sys:${r.trang_thai}`] = (byStatus[`sys:${r.trang_thai}`] || 0) + 1
    byMa[r.ma_tai_lieu || "Khác"] = (byMa[r.ma_tai_lieu || "Khác"] || 0) + 1
    byPb[r.phong_ban || "—"] = (byPb[r.phong_ban || "—"] || 0) + 1
    if (r.ngay && r.ngay.length >= 7) {
      const ym = r.ngay.substring(0, 7)
      byMonth[ym] = (byMonth[ym] || 0) + 1
    }
    if (r.trang_thai === "da_phe_duyet") approved++
    else if (r.trang_thai === "cho_ky") inProgress++
    else if (r.trang_thai === "chua_gui_ky") draftOrUnstarted++
    else if (r.trang_thai === "tra_ve") returned++
  }

  const kpiCards = [
    {
      label: "Tổng hồ sơ",
      value: total,
      sub: `${totalManual} lập tay · ${totalSys} hệ thống`,
      color: "bg-brand-50 text-brand-800 border-brand-200",
    },
    { label: "Đã phê duyệt", value: approved, color: "bg-emerald-50 text-emerald-700 border-emerald-200" },
    { label: "Đang xử lý", value: inProgress, color: "bg-amber-50 text-amber-700 border-amber-200" },
    { label: "Nháp / Chưa gửi ký", value: draftOrUnstarted, color: "bg-slate-50 text-slate-600 border-slate-200" },
    { label: "Trả về", value: returned, color: "bg-red-50 text-red-600 border-red-200" },
  ]

  const sortedMonths = Object.keys(byMonth).sort().reverse().slice(0, 6).reverse()
  const maxMonth = Math.max(...sortedMonths.map((m) => byMonth[m]), 1)

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {kpiCards.map((k) => (
          <div key={k.label} className={`rounded-xl border p-4 ${k.color}`}>
            <p className="mb-1 text-xs font-bold opacity-70">{k.label}</p>
            <p className="text-3xl font-extrabold">{k.value}</p>
            {"sub" in k && k.sub && <p className="mt-0.5 text-[11px] opacity-75">{k.sub}</p>}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">
            Hồ sơ theo tháng (6 gần nhất)
          </p>
          {sortedMonths.length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-400">Chưa có dữ liệu</p>
          ) : (
            <div className="space-y-2">
              {sortedMonths.map((ym) => {
                const pct = Math.round((byMonth[ym] / maxMonth) * 100)
                const [y, m] = ym.split("-")
                return (
                  <div key={ym} className="flex items-center gap-3">
                    <span className="w-14 shrink-0 text-xs text-slate-500">
                      {m}/{y}
                    </span>
                    <div className="relative h-5 flex-1 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-brand-500 transition-all" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="w-6 text-right text-xs font-bold text-slate-700">{byMonth[ym]}</span>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">Theo mã biểu mẫu</p>
          <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
            {Object.entries(byMa)
              .sort((a, b) => b[1] - a[1])
              .map(([ma, count]) => (
                <div key={ma} className="flex items-center justify-between text-sm">
                  <span className="font-mono text-xs text-slate-700">{ma}</span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-800">
                    {count}
                  </span>
                </div>
              ))}
            {Object.keys(byMa).length === 0 && (
              <p className="py-4 text-center text-sm text-slate-400">Chưa có dữ liệu</p>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">Theo nguồn & phòng ban</p>
          <div className="space-y-3">
            <div className="space-y-1.5">
              {Object.entries(bySource)
                .sort((a, b) => b[1] - a[1])
                .map(([src, count]) => (
                  <div key={src} className="flex items-center justify-between text-sm">
                    <span className="font-medium text-slate-700">{src}</span>
                    <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-bold text-brand-800">
                      {count}
                    </span>
                  </div>
                ))}
            </div>
            <div className="border-t border-slate-100 pt-2">
              <p className="mb-1.5 text-[11px] font-bold uppercase text-slate-400">Phòng ban</p>
              <div className="max-h-32 space-y-1 overflow-y-auto pr-1">
                {Object.entries(byPb)
                  .sort((a, b) => b[1] - a[1])
                  .map(([pb, count]) => (
                    <div key={pb} className="flex items-center justify-between text-xs">
                      <span className="text-slate-600">{pb}</span>
                      <span className="font-bold text-slate-800">{count}</span>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      <ResponsiveTableWrapper>
        <div className="border-b border-slate-100 px-4 py-3">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Chi tiết theo trạng thái</p>
        </div>
        <table className="w-full text-sm">
          <thead className="border-b border-slate-100 bg-slate-50">
            <tr>
              <th className="px-4 py-2 text-left text-xs font-bold text-slate-500">Loại / Trạng thái</th>
              <th className="px-4 py-2 text-right text-xs font-bold text-slate-500">Số lượng</th>
              <th className="px-4 py-2 text-right text-xs font-bold text-slate-500">Tỷ lệ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {Object.entries(byStatus)
              .sort((a, b) => b[1] - a[1])
              .map(([key, cnt]) => {
                const [kind, st] = key.split(":")
                return (
                  <tr key={key}>
                    <td className="flex items-center gap-2 px-4 py-2">
                      <span className="text-[11px] font-semibold text-slate-400">
                        {kind === "sys" ? "Hệ thống" : "Lập tay"}
                      </span>
                      {kind === "sys" ? (
                        <StatusBadge
                          tone={GENERATED_STATUS_TONE[st as GeneratedRecordStatus] || "draft"}
                          label={GENERATED_STATUS_LABEL[st as GeneratedRecordStatus] || st}
                          size="xs"
                        />
                      ) : (
                        <StatusBadge
                          domain="form"
                          status={st as IsoFormInstanceStatus}
                          label={FORM_INSTANCE_STATUS_LABEL[st as IsoFormInstanceStatus] || st}
                          size="xs"
                        />
                      )}
                    </td>
                    <td className="px-4 py-2 text-right font-bold text-slate-800">{cnt}</td>
                    <td className="px-4 py-2 text-right text-slate-500">
                      {total > 0 ? `${Math.round((cnt / total) * 100)}%` : "—"}
                    </td>
                  </tr>
                )
              })}
          </tbody>
        </table>
      </ResponsiveTableWrapper>
    </div>
  )
}
