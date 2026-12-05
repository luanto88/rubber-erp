"use client"

// GĐ2 — Ghi nhận mua thực tế / nhập kho, phiếu điều chỉnh, đóng phiếu.
// Mọi kiểm tra nghiệp vụ (vượt SL duyệt, lệch giá > 10%, số lô…) có ở cả đây (để báo sớm) lẫn
// ở RPC purchase_receive / route adjust (để chặn thật). Đổi ngưỡng thì đổi cả 2 nơi.

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { CheckCircle2, ExternalLink, Loader2, Lock, PackageCheck, Pencil, Plus, Split, X, XCircle } from "lucide-react"
import { GiaCongIcon } from "./gia-cong-icon"
import { supabase } from "@/lib/supabase"
import { authFetch } from "@/lib/auth-fetch"
import type { ItemChangeCheck } from "@/lib/purchase/item-usage"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { ModalShell } from "@/app/dashboard/_components/modal-shell"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import {
  effectiveLineKey, formatMoney, formatQty, formatSoPhieuFull, isPriceDeviationExceeded, priceDeviationPct, PURCHASE_STATUS_CLASS, PURCHASE_STATUS_LABEL,
  RECEIVE_PRICE_TOLERANCE_PCT, remainingQty, PURCHASE_MAX_IMAGES, type PurchaseEffectiveLine,
} from "@/lib/purchase/types"
import { ItemPicker, referenceSuggestion, type ItemOpt } from "./purchase-form"
import { NewItemModal } from "./new-item-modal"
import { setCurrencyRates } from "@/lib/currency"
import type { PurchaseItemInsight } from "@/lib/purchase/types"
import { ImageLightbox, PurchaseImagePicker } from "./purchase-image-picker"
import {
  cancelServiceCompletion, closePurchase, completeService, createAdjustment, receivePurchase, updateActualPrice, type PurchaseDetail,
} from "./purchase-client"


function fmtDate(iso: string | null | undefined) {
  if (!iso) return ""
  const [y, m, d] = iso.slice(0, 10).split("-")
  return `${d}/${m}/${y}`
}

function fmtDateTime(iso: string | null | undefined) {
  if (!iso) return ""
  return new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour12: false })
}

const inputCls = "w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
const labelCls = "text-xs font-bold text-slate-600 block mb-1.5"

// ── Bảng tình hình mua + lịch sử ────────────────────────────────────────────

type PriceTarget = { kind: "receipt" | "service"; targetId: string; itemName: string; label: string; oldPrice: number; approvedPrice: number | null; lineId: string | null; itemId?: string | null }

/** Điền sẵn cho "Lập phiếu điều chỉnh" mở từ modal Sửa giá (lệch > 10%). */
export type AdjustPrefill = { lineId: string; itemId?: string | null; donGia: number }

export function PurchaseFulfillmentPanel({ detail, onChanged, onRequestAdjust }: {
  detail: PurchaseDetail
  onChanged?: () => void
  /** Mở "Lập phiếu điều chỉnh" điền sẵn dòng + giá (khi sửa giá lệch > 10%). */
  onRequestAdjust?: (prefill: AdjustPrefill) => void
}) {
  const req = detail.request
  const [lightbox, setLightbox] = useState<string | null>(null)
  const [priceTarget, setPriceTarget] = useState<PriceTarget | null>(null)
  const [cancelTarget, setCancelTarget] = useState<{ id: string; label: string } | null>(null)
  if (!detail.effectiveLines.length) return null
  const canEditPrice = !!detail.perms.canEditActualPrice
  const approvedOf = (lineId: string | null | undefined, itemId?: string | null) =>
    (itemId ? detail.effectiveLines.find((e) => e.root_line_id === lineId && e.item_id === itemId)?.don_gia : undefined)
    ?? detail.effectiveLines.find((e) => e.root_line_id === lineId)?.don_gia
    ?? null
  const rootCounts = new Map<string, number>()
  for (const e of detail.effectiveLines) rootCounts.set(e.root_line_id, (rootCounts.get(e.root_line_id) || 0) + 1)
  const completions = detail.serviceCompletions || []
  const totalReceived = detail.receipts.filter((r) => !r.cancelled).reduce((s, r) => s + Number(r.tong_tien || 0), 0)
    + completions.reduce((s, c) => s + Number(c.so_luong || 0) * Number(c.don_gia || 0), 0)

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-slate-700">Tình hình mua / nhập kho</h3>
          <span className="text-xs text-slate-500">
            Đã mua / hoàn thành: <b className="text-slate-800">{formatMoney(totalReceived, req.loai_tien)} {req.loai_tien}</b>
          </span>
        </div>
        <ResponsiveTableWrapper className="rounded-none border-0 shadow-none">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-2 py-2 text-left">Vật tư (hiệu lực)</th>
                <th className="px-2 py-2 text-right">SL duyệt</th>
                <th className="px-2 py-2 text-right">Đã nhập / xong</th>
                <th className="px-2 py-2 text-right">Còn lại</th>
                <th className="px-2 py-2 text-right">Giá duyệt</th>
              </tr>
            </thead>
            <tbody>
              {detail.effectiveLines.map((e) => {
                const rem = remainingQty(e)
                const pct = e.so_luong > 0 ? Math.min(100, (e.received / e.so_luong) * 100) : 0
                const isSplit = (rootCounts.get(e.root_line_id) || 0) > 1
                return (
                  <tr key={effectiveLineKey(e)} className="border-t border-slate-100 align-top">
                    <td className="px-2 py-2">
                      <p className="font-semibold text-slate-800">{e.item_name}</p>
                      <p className="text-xs text-slate-500 font-mono">{e.item_code} · {e.unit}</p>
                      <div className="mt-1 h-1.5 w-full max-w-[180px] rounded-full bg-slate-100 overflow-hidden">
                        <div className={`h-full ${rem === 0 ? "bg-emerald-500" : "bg-blue-500"}`} style={{ width: `${pct}%` }} />
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {e.la_dich_vu && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-violet-100 text-violet-700">Dịch vụ — không qua kho</span>}
                        {isSplit && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700">Tách dòng</span>}
                        {e.adjusted && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-100 text-sky-700">Đã điều chỉnh</span>}
                        {e.pending_adjust && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-700">Đang điều chỉnh — tạm khoá nhập</span>}
                      </div>
                    </td>
                    <td className="px-2 py-2 text-right whitespace-nowrap">{formatQty(e.so_luong)}</td>
                    <td className="px-2 py-2 text-right whitespace-nowrap font-semibold text-blue-700">{formatQty(e.received)}</td>
                    <td className={`px-2 py-2 text-right whitespace-nowrap font-semibold ${rem === 0 ? "text-emerald-600" : "text-slate-700"}`}>{rem === 0 ? "Đủ" : formatQty(rem)}</td>
                    <td className="px-2 py-2 text-right whitespace-nowrap">{formatMoney(e.don_gia, req.loai_tien)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </ResponsiveTableWrapper>
        {req.trang_thai === "dong" && (
          <p className="px-4 py-3 text-sm text-slate-600 border-t border-slate-100">
            <Lock size={13} className="inline mr-1" />Đã đóng {fmtDateTime(req.dong_luc)}. Lý do: {req.ly_do_dong}
          </p>
        )}
      </div>

      {detail.receipts.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
          <h3 className="text-sm font-extrabold text-slate-700 mb-3">Lịch sử ghi nhận mua ({detail.receipts.length})</h3>
          <ul className="space-y-3">
            {detail.receipts.map((r) => {
              const isAdjExport = r.document_type === "export"
              const docHref = r.inventory_document_id
                ? isAdjExport
                  ? `/dashboard/inventory/document/export/${r.inventory_document_id}`
                  : `/dashboard/inventory/receipts?documentId=${r.inventory_document_id}`
                : null
              return (
              <li key={r.id} className={`rounded-xl border p-3 ${r.cancelled ? "border-red-200 bg-red-50/40" : isAdjExport ? "border-amber-200 bg-amber-50/30" : "border-slate-200"}`}>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <PackageCheck size={15} className={isAdjExport ? "text-amber-600" : "text-emerald-600"} />
                  {docHref ? (
                    <Link href={docHref} className="font-mono font-bold text-teal-700 hover:underline inline-flex items-center gap-1">
                      {r.document_code} <ExternalLink size={12} />
                    </Link>
                  ) : <span className="font-mono font-bold">{r.document_code}</span>}
                  {r.is_adjustment && (
                    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${isAdjExport ? "bg-amber-100 text-amber-700" : "bg-sky-100 text-sky-700"}`}>
                      {isAdjExport ? "Xuất điều chỉnh" : "Nhập điều chỉnh"}
                    </span>
                  )}
                  {r.cancelled && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-red-100 text-red-600">Phiếu kho đã huỷ — không tính</span>}
                  <span className="text-slate-500">· {fmtDate(r.ngay)} · {r.warehouse_label}</span>
                  <span className={`ml-auto font-semibold ${Number(r.tong_tien) < 0 ? "text-amber-700" : "text-slate-800"}`}>
                    {formatMoney(r.tong_tien, r.loai_tien || req.loai_tien)} {r.loai_tien || req.loai_tien}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {r.created_by ? `${detail.names[r.created_by] || ""} · ` : ""}{fmtDateTime(r.created_at)}
                  {r.nha_cung_cap ? ` · NCC: ${r.nha_cung_cap}` : ""}
                </p>
                {r.lines.length > 0 && (
                  <ul className="mt-1.5 text-xs text-slate-600 space-y-0.5">
                    {r.lines.map((l, i) => (
                      <li key={i} className="flex flex-wrap items-center gap-x-2">
                        <span>• {l.item_name}: <b>{isAdjExport ? `-${formatQty(l.quantity)}` : formatQty(l.quantity)}</b> {l.unit} × {formatMoney(l.don_gia, r.loai_tien || req.loai_tien)}{l.lot_no ? ` (lô ${l.lot_no})` : ""}</span>
                        {canEditPrice && !r.cancelled && !isAdjExport && l.id && (
                          <button
                            type="button"
                            onClick={() => setPriceTarget({
                              kind: "receipt", targetId: l.id as string, itemName: l.item_name, label: `phiếu nhập ${r.document_code || ""}`,
                              oldPrice: Number(l.don_gia) || 0, approvedPrice: approvedOf(l.line_id, l.item_id), lineId: l.line_id || null, itemId: l.item_id || null,
                            })}
                            className="inline-flex items-center gap-0.5 font-bold text-sky-700 hover:text-sky-800"
                          >
                            <Pencil size={11} /> Sửa giá
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {r.ghi_chu && <p className="mt-1 text-xs text-slate-600">Ghi chú: {r.ghi_chu}</p>}
                {r.image_urls.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {r.image_urls.map((u, i) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={i} src={u} alt={`Ảnh ${i + 1}`} onClick={() => setLightbox(u)} className="h-14 w-14 rounded-lg object-cover border border-slate-200 cursor-zoom-in" />
                    ))}
                  </div>
                )}
              </li>
              )
            })}
          </ul>
        </div>
      )}

      {completions.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
          <h3 className="text-sm font-extrabold text-slate-700 mb-3">Lịch sử xác nhận hoàn thành dịch vụ ({completions.length})</h3>
          <ul className="space-y-3">
            {completions.map((c) => (
              <li key={c.id} className="rounded-xl border border-violet-200 p-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <GiaCongIcon size={15} className="text-violet-600" />
                  <span className="font-semibold text-slate-800">{c.item_name}</span>
                  <span className="text-slate-500">· {fmtDate(c.ngay)}</span>
                  <span className="ml-auto font-semibold text-slate-800">
                    {formatQty(c.so_luong)} {c.unit} × {formatMoney(c.don_gia, c.loai_tien || req.loai_tien)} {c.loai_tien || req.loai_tien}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {c.created_by ? `${detail.names[c.created_by] || ""} · ` : ""}{fmtDateTime(c.created_at)}
                  {c.nha_cung_cap ? ` · Đơn vị gia công: ${c.nha_cung_cap}` : ""}
                </p>
                {canEditPrice && (
                  <div className="mt-1.5 flex flex-wrap gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => setPriceTarget({
                        kind: "service", targetId: c.id, itemName: c.item_name || "", label: `xác nhận gia công ngày ${fmtDate(c.ngay)}`,
                        oldPrice: Number(c.don_gia) || 0, approvedPrice: approvedOf(c.line_id), lineId: c.line_id || null,
                      })}
                      className="inline-flex items-center gap-0.5 font-bold text-sky-700 hover:text-sky-800"
                    >
                      <Pencil size={11} /> Sửa giá
                    </button>
                    <button
                      type="button"
                      onClick={() => setCancelTarget({ id: c.id, label: `${c.item_name || ""} — ${formatQty(c.so_luong)} ${c.unit || ""} ngày ${fmtDate(c.ngay)}` })}
                      className="inline-flex items-center gap-0.5 font-bold text-rose-600 hover:text-rose-700"
                    >
                      <XCircle size={11} /> Huỷ xác nhận
                    </button>
                  </div>
                )}
                {c.ghi_chu && <p className="mt-1 text-xs text-slate-600">Ghi chú: {c.ghi_chu}</p>}
                {c.image_urls.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {c.image_urls.map((u, i) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={i} src={u} alt={`Ảnh ${i + 1}`} onClick={() => setLightbox(u)} className="h-14 w-14 rounded-lg object-cover border border-slate-200 cursor-zoom-in" />
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {detail.adjustments.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
          <h3 className="text-sm font-extrabold text-slate-700 mb-2">Phiếu điều chỉnh</h3>
          <ul className="space-y-1.5 text-sm">
            {detail.adjustments.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2">
                <Link href={`/dashboard/purchase/${a.id}`} className="font-mono font-bold text-teal-700 hover:underline">{formatSoPhieuFull(a.so, a.nam)}</Link>
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${PURCHASE_STATUS_CLASS[a.trang_thai]}`}>
                  {a.trang_thai === "hoan_tat" ? "Đã duyệt — đã áp dụng" : PURCHASE_STATUS_LABEL[a.trang_thai]}
                </span>
                <span className="text-xs text-slate-500 truncate">{a.ly_do_dieu_chinh}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <ImageLightbox url={lightbox} onClose={() => setLightbox(null)} />
      {priceTarget && (
        <ActualPriceModal
          requestId={req.id}
          loaiTien={req.loai_tien}
          target={priceTarget}
          onClose={() => setPriceTarget(null)}
          onDone={() => { setPriceTarget(null); onChanged?.() }}
          onRequestAdjust={detail.perms.canAdjust && onRequestAdjust && priceTarget.lineId
            ? (price) => {
                const lineId = priceTarget.lineId as string
                const itemId = priceTarget.itemId ?? null
                setPriceTarget(null)
                onRequestAdjust({ lineId, itemId, donGia: price })
              }
            : undefined}
        />
      )}
      {cancelTarget && (
        <CancelCompletionModal
          requestId={req.id}
          target={cancelTarget}
          onClose={() => setCancelTarget(null)}
          onDone={() => { setCancelTarget(null); onChanged?.() }}
        />
      )}
    </div>
  )
}

// ── GĐ4 A5: sửa giá thực tế / huỷ xác nhận gia công ────────────────────────────

function ActualPriceModal({
  requestId, loaiTien, target, onClose, onDone, onRequestAdjust,
}: { requestId: string; loaiTien: string; target: PriceTarget; onClose: () => void; onDone: () => void; onRequestAdjust?: (price: number) => void }) {
  const [donGia, setDonGia] = useState(String(target.oldPrice || ""))
  const [lyDo, setLyDo] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const price = Number(donGia)
  const pct = target.approvedPrice ? priceDeviationPct(price, target.approvedPrice) : null
  const over = pct !== null && Math.abs(pct) > RECEIVE_PRICE_TOLERANCE_PCT
  const unchanged = price === target.oldPrice
  const blocking = !(price > 0) || unchanged || over || !lyDo.trim()

  const handleSave = async () => {
    if (blocking) return
    setSaving(true)
    setError(null)
    try {
      await updateActualPrice(requestId, { kind: target.kind, targetId: target.targetId, donGia: price, lyDo: lyDo.trim() })
      onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không sửa được giá")
    } finally {
      setSaving(false)
    }
  }

  return (
    <ModalShell
      title={`Sửa giá thực tế — ${target.itemName}`}
      onClose={onClose}
      maxWidth="lg"
      closeOnBackdrop={false}
      footer={
        <>
          <button onClick={onClose} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Đóng</button>
          <button onClick={handleSave} disabled={saving || blocking} className="flex items-center gap-1.5 px-5 py-2 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-xl disabled:opacity-60">
            {saving && <Loader2 size={14} className="animate-spin" />} Lưu giá
          </button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <div className="whitespace-pre-line rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-sm font-semibold text-red-700">{error}</div>}
        <p className="text-sm text-slate-600">
          Sửa giá của {target.label}. Chỉ đổi giá — số lượng và tồn kho giữ nguyên. Biên bản bảo trì gắn dòng này (chưa gửi ký) tự cập nhật theo.
        </p>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-xl bg-slate-50 px-3 py-2">
            <p className="text-xs text-slate-500">Giá hiện tại</p>
            <p className="font-bold text-slate-800">{formatMoney(target.oldPrice, loaiTien)} {loaiTien}</p>
          </div>
          <div className="rounded-xl bg-slate-50 px-3 py-2">
            <p className="text-xs text-slate-500">Giá duyệt</p>
            <p className="font-bold text-slate-800">{target.approvedPrice ? `${formatMoney(target.approvedPrice, loaiTien)} ${loaiTien}` : "—"}</p>
          </div>
        </div>
        <div>
          <label className={labelCls}>Đơn giá mới ({loaiTien}) *</label>
          <input type="number" inputMode="decimal" min={0} value={donGia} onChange={(e) => setDonGia(e.target.value)} className={inputCls} />
          {pct !== null && price > 0 && (
            <p className={`mt-1 text-xs font-semibold ${over ? "text-red-600" : "text-slate-500"}`}>
              Lệch {pct.toFixed(1)}% so với giá duyệt
              {over ? ` — vượt ${RECEIVE_PRICE_TOLERANCE_PCT}%: dùng "Lập phiếu điều chỉnh" để đổi giá duyệt (duyệt xong giá tự áp cho mọi lần nhập).` : ""}
            </p>
          )}
          {over && onRequestAdjust && (
            <button type="button" onClick={() => onRequestAdjust(price)} className="mt-2 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-700">
              Lập phiếu điều chỉnh với giá {formatMoney(price, loaiTien)} {loaiTien}
            </button>
          )}
        </div>
        <div>
          <label className={labelCls}>Lý do sửa giá *</label>
          <textarea value={lyDo} onChange={(e) => setLyDo(e.target.value)} rows={3} placeholder="VD: Nhập nhầm giá; hoá đơn thực tế khác…" className={inputCls} />
        </div>
      </div>
    </ModalShell>
  )
}

function CancelCompletionModal({
  requestId, target, onClose, onDone,
}: { requestId: string; target: { id: string; label: string }; onClose: () => void; onDone: () => void }) {
  const [lyDo, setLyDo] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSave = async () => {
    if (!lyDo.trim()) return
    setSaving(true)
    setError(null)
    try {
      await cancelServiceCompletion(requestId, target.id, lyDo.trim())
      onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không huỷ được xác nhận")
    } finally {
      setSaving(false)
    }
  }

  return (
    <ModalShell
      title="Huỷ xác nhận hoàn thành gia công"
      onClose={onClose}
      maxWidth="lg"
      closeOnBackdrop={false}
      footer={
        <>
          <button onClick={onClose} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Đóng</button>
          <button onClick={handleSave} disabled={saving || !lyDo.trim()} className="flex items-center gap-1.5 px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl disabled:opacity-60">
            {saving && <Loader2 size={14} className="animate-spin" />} Huỷ xác nhận
          </button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <div className="whitespace-pre-line rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-sm font-semibold text-red-700">{error}</div>}
        <p className="text-sm text-slate-600">
          Huỷ lần xác nhận <b>{target.label}</b>. Phiếu tính lại số đã hoàn thành; biên bản bảo trì gắn dòng sẽ báo lại &ldquo;chờ xác nhận gia công&rdquo;.
          Không huỷ được nếu biên bản đó đã gửi ký / đã duyệt.
        </p>
        <div>
          <label className={labelCls}>Lý do huỷ *</label>
          <textarea value={lyDo} onChange={(e) => setLyDo(e.target.value)} rows={3} className={inputCls} />
        </div>
      </div>
    </ModalShell>
  )
}

// ── Modal Ghi nhận mua / Nhập kho ────────────────────────────────────────────

type ReceiveDraftLine = { on: boolean; soLuong: string; donGia: string; lotNo: string; expiry: string; ghiChu: string }

export function ReceiveModal({
  detail, factoryId, onClose, onDone, stepLabel,
}: { detail: PurchaseDetail; factoryId: string; onClose: () => void; onDone: (msg: string) => void; stepLabel?: string }) {
  const req = detail.request
  const lines = useMemo(
    () => detail.effectiveLines.filter((e) => remainingQty(e) > 0 && !e.pending_adjust && !e.la_dich_vu),
    [detail.effectiveLines],
  )
  const [warehouses, setWarehouses] = useState<{ id: string; code: string; name: string }[]>([])
  const [manageLot, setManageLot] = useState<Set<string>>(new Set())
  const [warehouseId, setWarehouseId] = useState("")
  const [ngay, setNgay] = useState(getFactoryTodayISO())
  const [nhaCungCap, setNhaCungCap] = useState("")
  const [ghiChu, setGhiChu] = useState("")
  const [images, setImages] = useState<string[]>([])
  const [draft, setDraft] = useState<Record<string, ReceiveDraftLine>>(() =>
    Object.fromEntries(lines.map((e) => [effectiveLineKey(e), {
      on: true, soLuong: String(remainingQty(e)), donGia: String(e.don_gia), lotNo: "", expiry: "", ghiChu: "",
    }])),
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const itemIds = lines.map((e) => e.item_id).filter(Boolean) as string[]
    const run = async () => {
      const [{ data: whs }, { data: items }, { data: rules }] = await Promise.all([
        supabase.from("inventory_warehouses").select("id, code, name").eq("factory_id", factoryId).order("code"),
        itemIds.length ? supabase.from("inventory_items").select("id, manages_lot").in("id", itemIds) : Promise.resolve({ data: [] }),
        itemIds.length
          ? supabase.from("inventory_item_warehouse_rules").select("item_id, warehouse_id, is_primary").in("item_id", itemIds)
          : Promise.resolve({ data: [] }),
      ])
      const list = (whs || []) as { id: string; code: string; name: string }[]
      setWarehouses(list)
      setManageLot(new Set(((items || []) as { id: string; manages_lot: boolean | null }[]).filter((i) => i.manages_lot).map((i) => i.id)))
      // Kho mặc định = kho chính của vật tư dòng đầu, không có thì kho đầu danh sách.
      const firstItem = itemIds[0]
      const primary = ((rules || []) as { item_id: string; warehouse_id: string; is_primary: boolean | null }[])
        .find((r) => r.item_id === firstItem && r.is_primary)?.warehouse_id
      // Phiếu lập từ biên bản bảo trì: chọn được kho (Bước 2) — mặc định kho chính của vật tư, không có thì KT.
      const kt = detail.maintenanceSource?.ktWarehouseId || null
      setWarehouseId((cur) => cur || primary || kt || list[0]?.id || "")
    }
    void run()
  }, [factoryId, lines, detail.maintenanceSource])

  const patch = (id: string, p: Partial<ReceiveDraftLine>) => setDraft((d) => ({ ...d, [id]: { ...d[id], ...p } }))

  const rows = lines.map((e) => {
    const key = effectiveLineKey(e)
    const d = draft[key]
    const qty = Number(d.soLuong)
    const price = Number(d.donGia)
    const rem = remainingQty(e)
    const pct = priceDeviationPct(price, e.don_gia)
    const errs: string[] = []
    if (d.on) {
      if (!(qty > 0)) errs.push("Số lượng phải > 0")
      else if (qty > rem + 1e-9) errs.push(`Vượt SL còn lại (${formatQty(rem)}) — mua thêm phải lập phiếu đề nghị mới`)
      if (!(price >= 0) || d.donGia.trim() === "") errs.push("Đơn giá không hợp lệ")
      else if (pct !== null && Math.abs(pct) > RECEIVE_PRICE_TOLERANCE_PCT) {
        errs.push(`Giá lệch ${pct > 0 ? "+" : ""}${pct.toFixed(1)}% so với giá duyệt — cần lập phiếu điều chỉnh`)
      }
      if (e.item_id && manageLot.has(e.item_id) && !d.lotNo.trim()) errs.push("Vật tư quản lý theo lô — nhập số lô")
    }
    return { key, e, d, qty, price, rem, pct, errs }
  })
  const selected = rows.filter((r) => r.d.on)
  const total = selected.reduce((s, r) => s + (r.qty > 0 && r.price >= 0 ? r.qty * r.price : 0), 0)
  const blocking = !warehouseId || !selected.length || selected.some((r) => r.errs.length > 0)

  const handleSubmit = async () => {
    setError(null)
    if (blocking) return
    setSaving(true)
    try {
      const res = await receivePurchase(req.id, {
        warehouseId, ngay, nhaCungCap, ghiChu, imageUrls: images,
        lines: selected.map((r) => ({
          lineId: r.e.root_line_id,
          itemId: r.e.item_id,
          effectiveLineId: r.e.effective_line_id || null,
          soLuong: r.qty, donGia: r.price,
          lotNo: r.d.lotNo.trim() || null, expiryDate: r.d.expiry || null, ghiChu: r.d.ghiChu.trim() || null,
        })),
      })
      onDone(`Đã nhập kho phiếu ${res.documentCode}.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không ghi nhận được")
    } finally {
      setSaving(false)
    }
  }

  return (
    <ModalShell
      title={`${stepLabel ? `${stepLabel} — Xác nhận nhập kho vật tư` : "Ghi nhận mua / Nhập kho"} — ${formatSoPhieuFull(req.so, req.nam)}`}
      onClose={onClose}
      maxWidth="4xl"
      closeOnBackdrop={false}
      footer={
        <>
          <span className="mr-auto text-sm text-slate-600">Tổng đợt này: <b>{formatMoney(total, req.loai_tien)} {req.loai_tien}</b></span>
          <button onClick={onClose} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Đóng</button>
          <button onClick={handleSubmit} disabled={saving || blocking} className="flex items-center gap-1.5 px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl disabled:opacity-60">
            {saving ? <Loader2 size={14} className="animate-spin" /> : <PackageCheck size={15} />} Ghi nhận & nhập kho
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <div className="whitespace-pre-line rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-sm font-semibold text-red-700">{error}</div>}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className={labelCls}>Kho nhập *</label>
            <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} className={inputCls}>
              <option value="">— Chọn kho —</option>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
            </select>
            {detail.maintenanceSource && (
              <p className="mt-1 text-[11px] text-slate-500">
                Phiếu từ biên bản bảo trì — biên bản sẽ xuất vật tư từ đúng kho bạn nhập. Hàng nhập kho thường không
                được giữ riêng: kiểm tra lại biên bản nếu kho bị xuất cho việc khác trước khi ký.
              </p>
            )}
          </div>
          <div>
            <label className={labelCls}>Ngày nhập *</label>
            <input type="date" value={ngay} max={getFactoryTodayISO()} onChange={(e) => setNgay(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Nhà cung cấp</label>
            <input value={nhaCungCap} onChange={(e) => setNhaCungCap(e.target.value)} placeholder="Tên cửa hàng / NCC" className={inputCls} />
          </div>
        </div>

        <div className="space-y-2">
          {rows.map(({ key, e, d, rem, errs }) => (
            <div key={key} className={`rounded-xl border p-3 ${d.on ? (errs.length ? "border-red-300 bg-red-50/30" : "border-emerald-200") : "border-slate-200 opacity-60"}`}>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" checked={d.on} onChange={(ev) => patch(key, { on: ev.target.checked })} className="mt-1" />
                <span className="flex-1 min-w-0">
                  <span className="font-semibold text-slate-800">{e.item_name}</span>
                  <span className="ml-1.5 text-xs font-mono text-slate-500">{e.item_code}</span>
                  <span className="block text-xs text-slate-500">
                    Duyệt {formatQty(e.so_luong)} {e.unit} · đã nhập {formatQty(e.received)} · còn <b>{formatQty(rem)}</b> · giá duyệt {formatMoney(e.don_gia, req.loai_tien)}
                  </span>
                </span>
              </label>
              {d.on && (
                <div className="mt-2 grid grid-cols-2 md:grid-cols-5 gap-2">
                  <div>
                    <label className="text-[11px] font-bold text-slate-500">SL mua ({e.unit})</label>
                    <input type="number" inputMode="decimal" min={0} max={rem} value={d.soLuong} onChange={(ev) => patch(key, { soLuong: ev.target.value })} className={inputCls} />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-500">Đơn giá thực tế ({req.loai_tien})</label>
                    <input type="number" inputMode="decimal" min={0} value={d.donGia} onChange={(ev) => patch(key, { donGia: ev.target.value })} className={inputCls} />
                  </div>
                  {e.item_id && manageLot.has(e.item_id) && (
                    <>
                      <div>
                        <label className="text-[11px] font-bold text-slate-500">Số lô *</label>
                        <input value={d.lotNo} onChange={(ev) => patch(key, { lotNo: ev.target.value })} className={inputCls} />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-slate-500">Hạn sử dụng</label>
                        <input type="date" value={d.expiry} onChange={(ev) => patch(key, { expiry: ev.target.value })} className={inputCls} />
                      </div>
                    </>
                  )}
                  <div className="col-span-2 md:col-span-1">
                    <label className="text-[11px] font-bold text-slate-500">Ghi chú dòng</label>
                    <input value={d.ghiChu} onChange={(ev) => patch(key, { ghiChu: ev.target.value })} className={inputCls} />
                  </div>
                </div>
              )}
              {d.on && errs.length > 0 && <p className="mt-1.5 text-xs font-semibold text-red-600">{errs.join(" · ")}</p>}
            </div>
          ))}
          {detail.effectiveLines.some((e) => e.pending_adjust && remainingQty(e) > 0) && (
            <p className="text-xs text-amber-700">Dòng đang có phiếu điều chỉnh chưa duyệt không hiện ở đây — chờ duyệt xong mới nhập được.</p>
          )}
        </div>

        <PurchaseImagePicker factoryId={factoryId} images={images} onChange={setImages} documentType="purchase-receipts" label={`Ảnh đính kèm (hoá đơn, hàng nhận…) — tối đa ${PURCHASE_MAX_IMAGES}`} />

        <div>
          <label className={labelCls}>Ghi chú</label>
          <textarea value={ghiChu} onChange={(e) => setGhiChu(e.target.value)} rows={2} className={inputCls} />
        </div>
        <p className="text-[11px] text-slate-500">
          Hệ thống tự tạo và ghi sổ phiếu nhập kho, cộng tồn ngay. Không nhập được quá số lượng duyệt; đơn giá lệch quá ±{RECEIVE_PRICE_TOLERANCE_PCT}% so với giá duyệt hoặc đổi mã vật tư phải lập phiếu điều chỉnh trước.
        </p>
      </div>
    </ModalShell>
  )
}

// ── Modal Xác nhận hoàn thành dịch vụ gia công (Bước 3) ──────────────────────
// Dịch vụ không có tồn kho nên không tạo phiếu nhập; chỉ ghi purchase_service_completions qua RPC
// purchase_complete_service (chặn vượt SL còn lại, lệch giá > ±10%, dòng đang điều chỉnh).

type ServiceDraftLine = { on: boolean; soLuong: string; donGia: string; ghiChu: string }

export function CompleteServiceModal({
  detail, factoryId, onClose, onDone, stepLabel,
}: { detail: PurchaseDetail; factoryId: string; onClose: () => void; onDone: (msg: string) => void; stepLabel?: string }) {
  const req = detail.request
  const lines = useMemo(
    () => detail.effectiveLines.filter((e) => e.la_dich_vu && remainingQty(e) > 0 && !e.pending_adjust),
    [detail.effectiveLines],
  )
  const [ngay, setNgay] = useState(getFactoryTodayISO())
  const [nhaCungCap, setNhaCungCap] = useState("")
  const [ghiChu, setGhiChu] = useState("")
  const [images, setImages] = useState<string[]>([])
  const [draft, setDraft] = useState<Record<string, ServiceDraftLine>>(() =>
    Object.fromEntries(lines.map((e) => [effectiveLineKey(e), { on: true, soLuong: String(remainingQty(e)), donGia: String(e.don_gia), ghiChu: "" }])),
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const patch = (id: string, p: Partial<ServiceDraftLine>) => setDraft((d) => ({ ...d, [id]: { ...d[id], ...p } }))

  const rows = lines.map((e) => {
    const key = effectiveLineKey(e)
    const d = draft[key]
    const qty = Number(d.soLuong)
    const price = Number(d.donGia)
    const rem = remainingQty(e)
    const pct = priceDeviationPct(price, e.don_gia)
    const errs: string[] = []
    if (d.on) {
      if (!(qty > 0)) errs.push("Số lượng phải > 0")
      else if (qty > rem + 1e-9) errs.push(`Vượt SL còn lại (${formatQty(rem)})`)
      if (!(price >= 0) || d.donGia.trim() === "") errs.push("Đơn giá không hợp lệ")
      else if (pct !== null && Math.abs(pct) > RECEIVE_PRICE_TOLERANCE_PCT) {
        errs.push(`Giá lệch ${pct > 0 ? "+" : ""}${pct.toFixed(1)}% so với giá duyệt — cần lập phiếu điều chỉnh`)
      }
    }
    return { key, e, d, qty, price, rem, errs }
  })
  const selected = rows.filter((r) => r.d.on)
  const total = selected.reduce((s, r) => s + (r.qty > 0 && r.price >= 0 ? r.qty * r.price : 0), 0)
  const today = getFactoryTodayISO()
  const blocking = !ngay || ngay > today || !selected.length || selected.some((r) => r.errs.length > 0)

  const handleSubmit = async () => {
    setError(null)
    if (blocking) return
    setSaving(true)
    try {
      const res = await completeService(req.id, {
        ngay, nhaCungCap, ghiChu, imageUrls: images,
        lines: selected.map((r) => ({
          lineId: r.e.root_line_id,
          itemId: r.e.item_id,
          effectiveLineId: r.e.effective_line_id || null,
          soLuong: r.qty, donGia: r.price, ghiChu: r.d.ghiChu.trim() || null,
        })),
      })
      onDone(`Đã xác nhận hoàn thành ${res.count} dịch vụ.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không xác nhận được")
    } finally {
      setSaving(false)
    }
  }

  return (
    <ModalShell
      title={`${stepLabel ? `${stepLabel} — Xác nhận hoàn thành gia công` : "Xác nhận hoàn thành dịch vụ"} — ${formatSoPhieuFull(req.so, req.nam)}`}
      onClose={onClose}
      maxWidth="3xl"
      closeOnBackdrop={false}
      footer={
        <>
          <span className="mr-auto text-sm text-slate-600">Tổng đợt này: <b>{formatMoney(total, req.loai_tien)} {req.loai_tien}</b></span>
          <button onClick={onClose} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Đóng</button>
          <button onClick={handleSubmit} disabled={saving || blocking} className="flex items-center gap-1.5 px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl disabled:opacity-60">
            {saving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={15} />} Xác nhận hoàn thành
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <div className="whitespace-pre-line rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-sm font-semibold text-red-700">{error}</div>}
        {!lines.length && <p className="text-sm text-slate-600">Không còn dịch vụ nào chờ xác nhận.</p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Ngày hoàn thành *</label>
            <input type="date" value={ngay} max={today} onChange={(e) => setNgay(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Đơn vị gia công</label>
            <input value={nhaCungCap} onChange={(e) => setNhaCungCap(e.target.value)} placeholder="Tên xưởng / đơn vị" className={inputCls} />
          </div>
        </div>
        <div className="space-y-2">
          {rows.map(({ key, e, d, rem, errs }) => (
            <div key={key} className={`rounded-xl border p-3 ${d.on ? (errs.length ? "border-red-300 bg-red-50/30" : "border-violet-200") : "border-slate-200 opacity-60"}`}>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" checked={d.on} onChange={(ev) => patch(key, { on: ev.target.checked })} className="mt-1" />
                <span className="flex-1 min-w-0">
                  <span className="font-semibold text-slate-800">{e.item_name}</span>
                  <span className="ml-1.5 text-xs font-mono text-slate-500">{e.item_code}</span>
                  <span className="block text-xs text-slate-500">
                    Duyệt {formatQty(e.so_luong)} {e.unit} · đã xong {formatQty(e.received)} · còn <b>{formatQty(rem)}</b> · giá duyệt {formatMoney(e.don_gia, req.loai_tien)}
                  </span>
                </span>
              </label>
              {d.on && (
                <div className="mt-2 grid grid-cols-2 md:grid-cols-3 gap-2">
                  <div>
                    <label className="text-[11px] font-bold text-slate-500">SL hoàn thành ({e.unit})</label>
                    <input type="number" inputMode="decimal" min={0} max={rem} value={d.soLuong} onChange={(ev) => patch(key, { soLuong: ev.target.value })} className={inputCls} />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-500">Đơn giá thực tế ({req.loai_tien})</label>
                    <input type="number" inputMode="decimal" min={0} value={d.donGia} onChange={(ev) => patch(key, { donGia: ev.target.value })} className={inputCls} />
                  </div>
                  <div className="col-span-2 md:col-span-1">
                    <label className="text-[11px] font-bold text-slate-500">Ghi chú dòng</label>
                    <input value={d.ghiChu} onChange={(ev) => patch(key, { ghiChu: ev.target.value })} className={inputCls} />
                  </div>
                </div>
              )}
              {d.on && errs.length > 0 && <p className="mt-1.5 text-xs font-semibold text-red-600">{errs.join(" · ")}</p>}
            </div>
          ))}
        </div>
        <PurchaseImagePicker factoryId={factoryId} images={images} onChange={setImages} documentType="purchase-receipts" label={`Ảnh nghiệm thu / hoá đơn — tối đa ${PURCHASE_MAX_IMAGES}`} />
        <div>
          <label className={labelCls}>Ghi chú</label>
          <textarea value={ghiChu} onChange={(e) => setGhiChu(e.target.value)} rows={2} className={inputCls} />
        </div>
        <p className="text-[11px] text-slate-500">
          Dịch vụ gia công không có tồn kho — hệ thống không tạo phiếu nhập kho, chỉ ghi nhận hoàn thành và cộng vào số đã mua của phiếu.
        </p>
      </div>
    </ModalShell>
  )
}

// ── Modal Lập phiếu điều chỉnh (hỗ trợ tách dòng / đổi mã một phần) ─────────

type AdjustSubLine = {
  uid: string
  item: ItemOpt | null
  /** Mã vật tư ban đầu từ dòng hiệu lực (null với dòng con mới bấm "+ Tách dòng"). */
  fallbackItemId: string | null
  soLuong: string
  donGia: string
  ghiChu: string
  /** Giá tham chiếu của MÃ MỚI (đổi mã / tách dòng) — kiểm lệch ±10% theo giá này, không theo giá mã cũ. */
  refPrice: { value: number; label: string } | null
  refLoading: boolean
  lyDoLechGia: string
}
type AdjustGroupDraft = { on: boolean; splits: AdjustSubLine[] }
type RootGroup = {
  rootLineId: string
  effs: PurchaseEffectiveLine[]
  primary: PurchaseEffectiveLine
  totalApproved: number
  totalReceived: number
}

let splitUidSeq = 1
function nextSplitUid() {
  splitUidSeq += 1
  return `sp_${splitUidSeq}`
}

export function AdjustModal({
  detail, factoryId, onClose, onCreated, prefill,
}: { detail: PurchaseDetail; factoryId: string; onClose: () => void; onCreated: (adjId: string) => Promise<void>; prefill?: AdjustPrefill | null }) {
  const req = detail.request
  // Gom các dòng hiệu lực theo root_line_id (mỗi dòng gốc có 1 dòng hiệu lực, hoặc ≥ 2 nếu đã tách trước đó).
  const rootGroups = useMemo<RootGroup[]>(() => {
    const map = new Map<string, PurchaseEffectiveLine[]>()
    for (const e of detail.effectiveLines) {
      const arr = map.get(e.root_line_id) || []
      arr.push(e)
      map.set(e.root_line_id, arr)
    }
    return [...map.entries()].map(([rootLineId, effs]) => ({
      rootLineId,
      effs,
      primary: effs[0],
      totalApproved: effs.reduce((s, e) => s + (Number(e.so_luong) || 0), 0),
      totalReceived: effs.reduce((s, e) => s + (Number(e.received) || 0), 0),
    }))
  }, [detail.effectiveLines])

  const reopenOnIncrease = req.trang_thai === "dong" || req.trang_thai === "hoan_tat"
  const [items, setItems] = useState<ItemOpt[]>([])
  const [categories, setCategories] = useState<{ id: string; code: string; name: string }[]>([])
  const [warehouses, setWarehouses] = useState<{ id: string; code: string; name: string }[]>([])
  const [newItemFor, setNewItemFor] = useState<{ rootLineId: string; uid: string; name: string; categoryId: string; asService: boolean } | null>(null)
  const [lyDo, setLyDo] = useState("")
  const [draft, setDraft] = useState<Record<string, AdjustGroupDraft>>(() =>
    Object.fromEntries(rootGroups.map((g) => [
      g.rootLineId,
      {
        on: prefill?.lineId === g.rootLineId,
        splits: g.effs.map((e) => {
          const matchPrefill = prefill?.lineId === g.rootLineId && (!prefill.itemId || prefill.itemId === e.item_id)
          return {
            uid: nextSplitUid(),
            item: null,
            fallbackItemId: e.item_id,
            soLuong: String(e.so_luong),
            donGia: String(matchPrefill ? prefill.donGia : e.don_gia),
            ghiChu: "",
            refPrice: null,
            refLoading: false,
            lyDoLechGia: "",
          }
        }),
      },
    ])),
  )
  // Kết quả kiểm đổi mã theo khoá = rootLineId|oldItemId|newItemId|transferQty.
  const [checks, setChecks] = useState<Record<string, { loading: boolean; result: ItemChangeCheck | null; error: string | null }>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const run = async () => {
      const all: ItemOpt[] = []
      for (let from = 0; ; from += 1000) {
        const { data, error: e } = await supabase
          .from("inventory_items")
          .select("id, code, name, unit, category_id, don_gia, loai_tien, nguon_tao, la_dich_vu")
          .eq("factory_id", factoryId).eq("is_active", true).order("code").range(from, from + 999)
        if (e) break
        all.push(...((data || []) as ItemOpt[]))
        if (!data || data.length < 1000) break
      }
      const [{ data: cats }, { data: whs }, { data: fac }] = await Promise.all([
        supabase.from("inventory_item_categories").select("id, code, name").eq("factory_id", factoryId).eq("is_active", true).order("name"),
        supabase.from("inventory_warehouses").select("id, code, name").eq("factory_id", factoryId).order("code"),
        supabase.from("factories").select("ty_gia_usd_vnd, ty_gia_usd_khr").eq("id", factoryId).maybeSingle(),
      ])
      // Quy đổi giá tham chiếu về tiền của phiếu theo tỷ giá nhà máy (cùng cách form đề nghị).
      setCurrencyRates({ vnd: fac?.ty_gia_usd_vnd as number | null, khr: fac?.ty_gia_usd_khr as number | null })
      setItems(all)
      setCategories((cats || []) as { id: string; code: string; name: string }[])
      setWarehouses((whs || []) as { id: string; code: string; name: string }[])
    }
    void run()
  }, [factoryId])

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])

  const toggleGroup = (rootLineId: string, on: boolean) =>
    setDraft((d) => ({ ...d, [rootLineId]: { ...d[rootLineId], on } }))

  const patchSub = (rootLineId: string, uid: string, p: Partial<AdjustSubLine>) =>
    setDraft((d) => {
      const cur = d[rootLineId]
      if (!cur) return d
      return {
        ...d,
        [rootLineId]: {
          ...cur,
          splits: cur.splits.map((s) => (s.uid === uid ? { ...s, ...p } : s)),
        },
      }
    })

  const addSplitLine = (g: RootGroup) =>
    setDraft((d) => {
      const cur = d[g.rootLineId]
      if (!cur) return d
      return {
        ...d,
        [g.rootLineId]: {
          ...cur,
          on: true,
          splits: [
            ...cur.splits,
            {
              uid: nextSplitUid(),
              item: null,
              fallbackItemId: null,
              soLuong: "",
              donGia: "",
              ghiChu: "",
              refPrice: null,
              refLoading: false,
              lyDoLechGia: "",
            },
          ],
        },
      }
    })

  const removeSplitLine = (rootLineId: string, uid: string) =>
    setDraft((d) => {
      const cur = d[rootLineId]
      if (!cur || cur.splits.length <= 1) return d
      return {
        ...d,
        [rootLineId]: {
          ...cur,
          splits: cur.splits.filter((s) => s.uid !== uid),
        },
      }
    })

  const resolveItem = (s: AdjustSubLine): ItemOpt | null =>
    s.item || (s.fallbackItemId ? itemById.get(s.fallbackItemId) || null : null)

  // Chọn vật tư cho 1 dòng con. Mã có sẵn trên dòng gốc ⇒ giữ đơn giá duyệt trước (như cũ).
  // Mã MỚI ⇒ tự điền giá tham chiếu của chính mã đó (lần mua đã duyệt gần nhất → giá danh mục).
  const selectSubItem = (g: RootGroup, uid: string, it: ItemOpt, knownItem?: ItemOpt) => {
    const eff = g.effs.find((e) => e.item_id === it.id)
    if (eff) {
      patchSub(g.rootLineId, uid, { item: it, fallbackItemId: it.id, donGia: String(eff.don_gia), refPrice: null, refLoading: false, lyDoLechGia: "" })
      return
    }
    patchSub(g.rootLineId, uid, { item: it, fallbackItemId: it.id, donGia: "", refPrice: null, refLoading: true, lyDoLechGia: "" })
    const qs = new URLSearchParams({ itemId: it.id, excludeRequestId: req.id })
    void authFetch(`/api/purchase/item-insight?${qs}`)
      .then(async (res) => (res.ok ? ((await res.json()) as PurchaseItemInsight) : null))
      .catch(() => null)
      .then((ins) => {
        const ref = referenceSuggestion(ins?.recentPurchases, knownItem || itemById.get(it.id) || it, req.loai_tien || "USD")
        setDraft((d) => {
          const cur = d[g.rootLineId]
          if (!cur) return d
          return {
            ...d,
            [g.rootLineId]: {
              ...cur,
              splits: cur.splits.map((s) => {
                if (s.uid !== uid || s.item?.id !== it.id) return s
                return {
                  ...s,
                  refLoading: false,
                  refPrice: ref ? { value: ref.value, label: ref.label } : null,
                  donGia: s.donGia.trim() === "" && ref ? String(ref.value) : s.donGia,
                }
              }),
            },
          }
        })
      })
  }

  // Xây danh sách cặp (oldItemId → newItemId, transferQty) cần kiểm tồn ở server (debounce 250ms khi gõ SL).
  const checkSpecs = useMemo(() => {
    const specs: { key: string; rootLineId: string; oldItemId: string; newItemId: string; transferQty: number }[] = []
    const seen = new Set<string>()
    for (const g of rootGroups) {
      const gd = draft[g.rootLineId]
      if (!gd?.on) continue
      const resolvedSubs = gd.splits.map((s) => ({
        itemId: (s.item?.id || s.fallbackItemId || "") as string,
        qty: Number(s.soLuong) || 0,
      }))
      for (const eff of g.effs) {
        if (!eff.item_id) continue
        const keepQty = resolvedSubs.filter((s) => s.itemId === eff.item_id).reduce((sum, s) => sum + s.qty, 0)
        const transferQty = Math.max(0, Math.round((eff.received - keepQty) * 10000) / 10000)
        for (const sub of resolvedSubs) {
          if (!sub.itemId || sub.itemId === eff.item_id) continue
          const key = `${g.rootLineId}|${eff.item_id}|${sub.itemId}|${transferQty}`
          if (seen.has(key)) continue
          seen.add(key)
          specs.push({ key, rootLineId: g.rootLineId, oldItemId: eff.item_id, newItemId: sub.itemId, transferQty })
        }
      }
    }
    return specs
  }, [rootGroups, draft])

  const pendingSpecsKey = checkSpecs.map((s) => s.key).join(";;")
  useEffect(() => {
    if (!pendingSpecsKey) return
    const timer = setTimeout(() => {
      for (const raw of pendingSpecsKey.split(";;")) {
        if (!raw || checks[raw]) continue
        const [rootLineId, oldItemId, newItemId, tq] = raw.split("|")
        setChecks((c) => (c[raw] ? c : { ...c, [raw]: { loading: true, result: null, error: null } }))
        void authFetch(
          `/api/purchase/requests/${req.id}/adjust/check?lineId=${encodeURIComponent(rootLineId)}&oldItemId=${encodeURIComponent(oldItemId)}&itemId=${encodeURIComponent(newItemId)}&transferQty=${encodeURIComponent(tq)}`,
        )
          .then(async (res) => {
            const json = await res.json()
            if (!res.ok) throw new Error(json.error || "Không kiểm được")
            setChecks((c) => ({ ...c, [raw]: { loading: false, result: json as ItemChangeCheck, error: null } }))
          })
          .catch((err) =>
            setChecks((c) => ({ ...c, [raw]: { loading: false, result: null, error: err instanceof Error ? err.message : "Không kiểm được" } })),
          )
      }
    }, 250)
    return () => clearTimeout(timer)
  }, [pendingSpecsKey, checks, req.id])

  const groupRows = rootGroups.map((g) => {
    const gd = draft[g.rootLineId]
    const errs: string[] = []
    const seenItemIds = new Set<string>()
    const resolved = gd.splits.map((s) => {
      const item = resolveItem(s)
      const qty = Number(s.soLuong)
      const price = Number(s.donGia)
      const subErrs: string[] = []
      if (gd.on) {
        if (!item) subErrs.push("Chọn vật tư")
        else {
          if (seenItemIds.has(item.id)) subErrs.push(`Trùng mã "${item.name}" trong cùng dòng tách`)
          seenItemIds.add(item.id)
        }
        if (!(qty > 0)) subErrs.push("Số lượng phải > 0")
        if (!(price >= 0) || s.donGia.trim() === "") subErrs.push(s.refLoading ? "Đang lấy giá tham chiếu…" : "Đơn giá không hợp lệ")
        if (s.refPrice && price > 0 && isPriceDeviationExceeded(priceDeviationPct(price, s.refPrice.value)) && !s.lyDoLechGia.trim()) {
          subErrs.push(`Nhập lý do lệch giá cho ${item?.code || "mã mới"}`)
        }
      }
      return { sub: s, item, qty, price, subErrs }
    })

    const sumQty = resolved.reduce((s, r) => s + (r.qty > 0 ? r.qty : 0), 0)
    const totalTransfer = g.effs.reduce((s, eff) => {
      if (!eff.item_id) return s
      const keep = resolved.filter((r) => r.item?.id === eff.item_id).reduce((k, r) => k + (r.qty > 0 ? r.qty : 0), 0)
      return s + Math.max(0, Math.round((eff.received - keep) * 10000) / 10000)
    }, 0)

    const groupChecks: { key: string; loading: boolean; result: ItemChangeCheck | null; error: string | null }[] = []
    if (gd.on) {
      for (const r of resolved) errs.push(...r.subErrs)
      if (sumQty + 1e-9 < g.totalReceived) {
        errs.push(`Tổng SL duyệt mới (${formatQty(sumQty)}) không được nhỏ hơn tổng đã nhập (${formatQty(g.totalReceived)})`)
      }
      const unchanged =
        resolved.length === g.effs.length &&
        g.effs.every((e) => {
          const match = resolved.find((r) => r.item?.id === e.item_id)
          return !!match && match.qty === e.so_luong && match.price === e.don_gia
        })
      if (unchanged) errs.push("Chưa thay đổi gì")

      // Thu thập kết quả kiểm đổi mã từ server cho nhóm này.
      const seenChk = new Set<string>()
      for (const eff of g.effs) {
        if (!eff.item_id) continue
        const keep = resolved.filter((r) => r.item?.id === eff.item_id).reduce((k, r) => k + (r.qty > 0 ? r.qty : 0), 0)
        const transferQty = Math.max(0, Math.round((eff.received - keep) * 10000) / 10000)
        for (const r of resolved) {
          if (!r.item || r.item.id === eff.item_id) continue
          const key = `${g.rootLineId}|${eff.item_id}|${r.item.id}|${transferQty}`
          if (seenChk.has(key)) continue
          seenChk.add(key)
          const st = checks[key]
          if (!st || st.loading) {
            errs.push("Đang kiểm tồn đổi mã…")
          } else {
            groupChecks.push({ key, ...st })
            if (st.error) errs.push(st.error)
            if (st.result && !st.result.ok) errs.push(...st.result.problems)
          }
        }
      }
    }

    const dedupErrs = [...new Set(errs)]
    return { g, gd, resolved, sumQty, totalTransfer, errs: dedupErrs, groupChecks }
  })

  const selectedGroups = groupRows.filter((r) => r.gd.on)
  const blocking = !lyDo.trim() || !selectedGroups.length || selectedGroups.some((r) => r.errs.length > 0)
  const reopens = reopenOnIncrease && selectedGroups.some((r) => r.sumQty > r.g.totalReceived + 1e-9)

  const handleSubmit = async () => {
    setError(null)
    if (blocking) return
    setSaving(true)
    try {
      const adjId = await createAdjustment(req.id, {
        lyDo: lyDo.trim(),
        lines: selectedGroups.flatMap((grp) =>
          grp.resolved.map((r) => ({
            parentLineId: grp.g.rootLineId,
            itemId: r.item!.id,
            soLuong: r.qty,
            donGia: r.price,
            ghiChu: r.sub.ghiChu.trim() || null,
            lyDoLechGia: r.sub.lyDoLechGia.trim() || null,
          })),
        ),
      })
      await onCreated(adjId)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không lập được phiếu điều chỉnh")
      setSaving(false)
    }
  }

  return (
    <ModalShell
      title={`Lập phiếu điều chỉnh — ${formatSoPhieuFull(req.so, req.nam)}`}
      onClose={saving ? () => undefined : onClose}
      maxWidth="4xl"
      closeOnBackdrop={false}
      footer={
        <>
          <button onClick={onClose} disabled={saving} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl disabled:opacity-50">Đóng</button>
          <button onClick={handleSubmit} disabled={saving || blocking} className="flex items-center gap-1.5 px-5 py-2 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-xl disabled:opacity-60">
            {saving && <Loader2 size={14} className="animate-spin" />} {saving ? "Đang tạo & gửi ký..." : "Lập phiếu & gửi ký"}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <div className="whitespace-pre-line rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-sm font-semibold text-red-700">{error}</div>}
        <p className="text-sm text-slate-600">
          Phiếu gốc giữ nguyên. Phiếu điều chỉnh có số mới, ghi rõ <b>Trước / Sau</b>, ký lại đủ 3 bước (Người đề nghị → Giám đốc → Kế toán). Hỗ trợ <b>tách dòng / đổi mã một phần</b> (bấm &quot;+ Tách dòng&quot;): duyệt xong tự tạo <b>cặp phiếu điều chỉnh tồn</b> cho phần chuyển sang mã mới (chỉ cần tồn mã cũ ≥ SL chuyển). Biên bản bảo trì đã ký và phiếu xuất đã ghi sổ không bị sửa.
        </p>
        {detail.perms.isAdmin && req.nguoi_de_nghi_id && (
          <p className="text-xs text-slate-500">Admin lập hộ ⇒ bạn đứng tên người đề nghị trên phiếu điều chỉnh.</p>
        )}
        {reopens && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
            Phiếu đang {req.trang_thai === "dong" ? "Đóng" : "Hoàn tất"} — tăng số lượng ⇒ duyệt xong phiếu gốc mở lại &quot;Đang mua&quot; để nhập tiếp phần còn thiếu.
          </div>
        )}
        <div className="space-y-2.5">
          {groupRows.map(({ g, gd, resolved, sumQty, totalTransfer, errs, groupChecks }) => {
            const isMulti = gd.splits.length > 1
            const alreadySplit = g.effs.length > 1
            return (
              <div key={g.rootLineId} className={`rounded-xl border p-3 ${gd.on ? (errs.length ? "border-red-300 bg-red-50/30" : "border-sky-200 bg-sky-50/10") : "border-slate-200"}`}>
                <div className="flex items-start gap-2">
                  <label className="flex flex-1 min-w-0 items-start gap-2 cursor-pointer">
                    <input type="checkbox" checked={gd.on} onChange={(ev) => toggleGroup(g.rootLineId, ev.target.checked)} className="mt-1" />
                    <span className="flex-1 min-w-0">
                      {alreadySplit ? (
                        <>
                          <span className="font-semibold text-slate-800">
                            {g.effs.map((e) => `${formatQty(e.so_luong)} ${e.item_name}`).join(" + ")}
                          </span>
                          <span className="ml-1.5 rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700">Đã tách {g.effs.length} dòng</span>
                          <span className="block text-xs text-slate-500">
                            Tổng duyệt {formatQty(g.totalApproved)} · đã nhập {formatQty(g.totalReceived)}
                            {g.totalApproved - g.totalReceived <= 0 && <b className="ml-1 text-sky-700">· Đã nhập đủ</b>}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="font-semibold text-slate-800">{g.primary.item_name}</span>
                          <span className="ml-1.5 text-xs font-mono text-slate-500">{g.primary.item_code}</span>
                          <span className="block text-xs text-slate-500">
                            Đang duyệt {formatQty(g.primary.so_luong)} {g.primary.unit} × {formatMoney(g.primary.don_gia, req.loai_tien)} · đã nhập {formatQty(g.primary.received)}
                            {remainingQty(g.primary) <= 0 && <b className="ml-1 text-sky-700">· Đã nhập đủ</b>}
                          </span>
                        </>
                      )}
                    </span>
                  </label>
                  {gd.on && (
                    <button
                      type="button"
                      onClick={() => addSplitLine(g)}
                      className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-700 hover:bg-sky-100"
                      title="Tách thành nhiều mã vật tư khác nhau từ cùng dòng gốc"
                    >
                      <Plus size={13} /> Tách dòng
                    </button>
                  )}
                </div>

                {gd.on && (
                  <div className="mt-2.5 space-y-2">
                    {resolved.map(({ sub, item }, idx) => {
                      const otherPickedIds = new Set(
                        resolved
                          .filter((r) => r.sub.uid !== sub.uid && r.item?.id)
                          .map((r) => r.item!.id),
                      )
                      return (
                        <div key={sub.uid} className={isMulti ? "rounded-lg border border-slate-200 bg-white p-2.5" : ""}>
                          {isMulti && (
                            <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold text-slate-500">
                              <span className="inline-flex items-center gap-1 text-sky-700">
                                <Split size={12} /> Dòng tách {idx + 1}/{resolved.length}
                              </span>
                              <button
                                type="button"
                                onClick={() => removeSplitLine(g.rootLineId, sub.uid)}
                                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                title="Xoá dòng tách này"
                              >
                                <X size={12} /> Xoá
                              </button>
                            </div>
                          )}
                          <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                            <div className="md:col-span-2">
                              <label className="text-[11px] font-bold text-slate-500">Vật tư sau điều chỉnh</label>
                              <ItemPicker
                                items={items}
                                value={item}
                                onSelect={(it) => selectSubItem(g, sub.uid, it)}
                                disabledIds={otherPickedIds}
                                categories={categories}
                                onCreateNew={(name, categoryId, asService) =>
                                  setNewItemFor({ rootLineId: g.rootLineId, uid: sub.uid, name, categoryId, asService: !!asService })}
                              />
                            </div>
                            <div>
                              <label className="text-[11px] font-bold text-slate-500">{isMulti ? "SL dòng này" : "Tổng SL duyệt mới"}</label>
                              <input
                                type="number"
                                inputMode="decimal"
                                min={isMulti ? 0 : g.totalReceived}
                                value={sub.soLuong}
                                onChange={(ev) => patchSub(g.rootLineId, sub.uid, { soLuong: ev.target.value })}
                                className={inputCls}
                              />
                            </div>
                            <div>
                              <label className="text-[11px] font-bold text-slate-500">Đơn giá mới ({req.loai_tien})</label>
                              <input
                                type="number"
                                inputMode="decimal"
                                min={0}
                                value={sub.donGia}
                                onChange={(ev) => patchSub(g.rootLineId, sub.uid, { donGia: ev.target.value })}
                                className={inputCls}
                              />
                            </div>
                            <PriceRefNote sub={sub} itemCode={item?.code || item?.name || ""} currency={req.loai_tien || "USD"}
                              onUse={(v) => patchSub(g.rootLineId, sub.uid, { donGia: String(v) })}
                              onReason={(v) => patchSub(g.rootLineId, sub.uid, { lyDoLechGia: v })} />
                            <div className="md:col-span-4">
                              <input
                                value={sub.ghiChu}
                                onChange={(ev) => patchSub(g.rootLineId, sub.uid, { ghiChu: ev.target.value })}
                                placeholder="Ghi chú dòng (tuỳ chọn)"
                                className={inputCls}
                              />
                            </div>
                          </div>
                        </div>
                      )
                    })}

                    {isMulti && (
                      <div className={`rounded-lg border px-2.5 py-1.5 text-xs ${sumQty + 1e-9 < g.totalReceived ? "border-red-200 bg-red-50 text-red-700" : "border-sky-200 bg-sky-50/70 text-slate-700"}`}>
                        <b>Tóm tắt tách dòng:</b>{" "}
                        Trước: {g.effs.map((e) => `${formatQty(e.so_luong)} ${e.item_name}`).join(" + ")} (đã nhập {formatQty(g.totalReceived)})
                        {" → "}
                        Sau: {resolved.map((r) => `${formatQty(r.qty)} ${r.item?.name || "(chưa chọn)"}`).join(" + ")}
                        {" · "}
                        <b>Tổng: {formatQty(sumQty)}</b>
                        {totalTransfer > 0 && <> · <b className="text-sky-700">Chuyển kho dự kiến: {formatQty(totalTransfer)}</b></>}
                        {sumQty > g.totalApproved && <> · <b className="text-amber-700">Tăng +{formatQty(sumQty - g.totalApproved)}</b></>}
                      </div>
                    )}
                  </div>
                )}

                {gd.on && errs.length > 0 && <p className="mt-1.5 whitespace-pre-line text-xs font-semibold text-red-600">{errs.join(" · ")}</p>}
                {gd.on && groupChecks.map((chk) => chk.result && <ItemChangeInfo key={chk.key} result={chk.result} />)}
              </div>
            )
          })}
        </div>
        <div>
          <label className={labelCls}>Lý do điều chỉnh *</label>
          <textarea value={lyDo} onChange={(e) => setLyDo(e.target.value)} rows={3} placeholder="VD: Giữ 10 Đá cắt, chuyển 20 sang Đá mài; nhà cung cấp tăng giá…" className={inputCls} />
        </div>
      </div>
      {newItemFor && (
        <NewItemModal
          factoryId={factoryId}
          items={items}
          categories={categories}
          warehouses={warehouses}
          initialName={newItemFor.name}
          initialCategoryId={newItemFor.categoryId}
          asService={newItemFor.asService}
          currency={req.loai_tien || "USD"}
          onClose={() => setNewItemFor(null)}
          onCreated={(created) => {
            setItems((prev) => [...prev, created].sort((x, y) => x.code.localeCompare(y.code, "vi")))
            const g = rootGroups.find((x) => x.rootLineId === newItemFor.rootLineId)
            if (g) selectSubItem(g, newItemFor.uid, created, created)
            setNewItemFor(null)
          }}
          onPickExisting={(it) => {
            const g = rootGroups.find((x) => x.rootLineId === newItemFor.rootLineId)
            if (g) selectSubItem(g, newItemFor.uid, it)
            setNewItemFor(null)
          }}
        />
      )}
    </ModalShell>
  )
}

/** Giá tham chiếu của mã mới trên dòng điều chỉnh + cảnh báo lệch > ±10% + ô lý do bắt buộc. */
function PriceRefNote({
  sub, itemCode, currency, onUse, onReason,
}: { sub: AdjustSubLine; itemCode: string; currency: string; onUse: (v: number) => void; onReason: (v: string) => void }) {
  if (sub.refLoading) {
    return <p className="md:col-span-4 text-xs text-slate-500 flex items-center gap-1"><Loader2 size={12} className="animate-spin" /> Đang lấy giá tham chiếu của {itemCode}…</p>
  }
  if (!sub.refPrice) return null
  const price = Number(sub.donGia)
  const pct = price > 0 ? priceDeviationPct(price, sub.refPrice.value) : null
  const exceeded = isPriceDeviationExceeded(pct)
  return (
    <div className="md:col-span-4 space-y-1.5">
      {exceeded ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700">
          <span className="flex-1 min-w-0">
            Giá {formatMoney(price, currency)} lệch {pct! > 0 ? "+" : ""}{(Math.round(pct! * 10) / 10).toLocaleString("vi-VN")}% so với giá tham chiếu {formatMoney(sub.refPrice.value, currency)} của {itemCode} ({sub.refPrice.label})
          </span>
          <button type="button" onClick={() => onUse(sub.refPrice!.value)} className="rounded-md border border-red-300 bg-white px-2 py-0.5 font-bold hover:bg-red-100">Dùng giá này</button>
        </div>
      ) : (
        <p className="text-xs text-slate-500">Giá tham chiếu {itemCode}: <b>{formatMoney(sub.refPrice.value, currency)}</b> ({sub.refPrice.label})</p>
      )}
      {exceeded && (
        <input
          value={sub.lyDoLechGia}
          onChange={(e) => onReason(e.target.value)}
          placeholder="Lý do lệch giá * (bắt buộc khi lệch > 10%)"
          className="w-full px-3 py-2 border border-red-300 rounded-xl text-sm outline-none focus:border-red-500"
        />
      )}
    </div>
  )
}

// ── Modal Đóng phiếu ─────────────────────────────────────────────────────────

export function ClosePurchaseModal({
  detail, onClose, onDone,
}: { detail: PurchaseDetail; onClose: () => void; onDone: () => void }) {
  const req = detail.request
  const [lyDo, setLyDo] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const remaining: PurchaseEffectiveLine[] = detail.effectiveLines.filter((e) => remainingQty(e) > 0)

  const handle = async () => {
    if (!lyDo.trim()) return
    setSaving(true)
    setError(null)
    try {
      await closePurchase(req.id, lyDo.trim())
      onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không đóng được phiếu")
    } finally {
      setSaving(false)
    }
  }

  return (
    <ModalShell
      title={`Đóng phiếu ${formatSoPhieuFull(req.so, req.nam)}`}
      onClose={onClose}
      maxWidth="md"
      footer={
        <>
          <button onClick={onClose} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Huỷ bỏ</button>
          <button onClick={handle} disabled={saving || !lyDo.trim()} className="flex items-center gap-1.5 px-5 py-2 bg-slate-700 hover:bg-slate-800 text-white font-bold rounded-xl disabled:opacity-60">
            {saving && <Loader2 size={14} className="animate-spin" />} Xác nhận đóng phiếu
          </button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-sm font-semibold text-red-700">{error}</div>}
        <p className="text-sm text-slate-600">Phần còn lại sẽ <b>không được nhập kho nữa</b>. Giám đốc và Kế toán nhận thông báo.</p>
        {remaining.length > 0 && (
          <ul className="text-xs text-slate-600 space-y-0.5">
            {remaining.map((e) => <li key={effectiveLineKey(e)}>• {e.item_name}: còn {formatQty(remainingQty(e))} {e.unit}</li>)}
          </ul>
        )}
        <label className={labelCls}>Lý do đóng phiếu *</label>
        <textarea value={lyDo} onChange={(e) => setLyDo(e.target.value)} rows={3} placeholder="VD: Nhà cung cấp hết hàng, không mua tiếp" className={inputCls} />
      </div>
    </ModalShell>
  )
}

// ── Kết quả kiểm đổi mã (AdjustModal) ────────────────────────────────────────

function ItemChangeInfo({ result }: { result: ItemChangeCheck }) {
  const { warehouses, warnings, usage } = result
  const activeWhs = result.ok ? warehouses.filter((w) => w.transfer > 0) : warehouses
  if (!activeWhs.length && !warnings.length && !usage.docs.length && !usage.records.length) return null
  return (
    <div className="mt-2 space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
      {activeWhs.length > 0 && (
        <p>
          <b>Cặp phiếu điều chỉnh tồn khi duyệt:</b>{" "}
          {activeWhs.map((w) =>
            w.transfer > 0
              ? `kho ${w.code}: xuất ${formatQty(w.transfer)} mã cũ (tồn ${formatQty(w.onHand)} / đã nhập ${formatQty(w.received)}) → nhập ${formatQty(w.transfer)} mã mới`
              : `kho ${w.code}: tồn ${formatQty(w.onHand)} / đã nhập ${formatQty(w.received)}`,
          ).join("; ")}
        </p>
      )}
      {warnings.map((w, i) => <p key={i} className="font-semibold text-amber-700">{w}</p>)}
      {usage.docs.length > 0 && (
        <div>
          <b>Phiếu xuất / chuyển đã dùng mã cũ:</b>
          <ul className="ml-4 list-disc">
            {usage.docs.slice(0, 15).map((d) => (
              <li key={d.id}>
                <Link href={d.href} target="_blank" className="font-mono text-sky-700 hover:underline">{d.code}</Link>
                {" "}({fmtDate(d.date)}, kho {d.warehouseCode}, {formatQty(d.quantity)}) — huỷ nếu xuất sai mã
              </li>
            ))}
          </ul>
        </div>
      )}
      {usage.records.length > 0 && (
        <div>
          <b>Biên bản bảo trì có vật tư mã cũ:</b>
          <ul className="ml-4 list-disc">
            {usage.records.slice(0, 15).map((r) => (
              <li key={r.id}>
                <Link href={r.href} target="_blank" className="font-mono text-sky-700 hover:underline">{r.maBb}</Link>
                {" "}({r.ngay ? fmtDate(r.ngay) : "—"}, SL {formatQty(r.soLuong)}, {r.trangThai === "da_duyet" ? "đã ký — dùng \"Hủy sau khi hoàn tất\" → sửa vật tư → ký lại" : "chưa duyệt — sửa vật tư trên biên bản"})
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
