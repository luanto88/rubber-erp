"use client"

// GĐ2 — Ghi nhận mua thực tế / nhập kho, phiếu điều chỉnh, đóng phiếu.
// Mọi kiểm tra nghiệp vụ (vượt SL duyệt, lệch giá > 10%, số lô…) có ở cả đây (để báo sớm) lẫn
// ở RPC purchase_receive / route adjust (để chặn thật). Đổi ngưỡng thì đổi cả 2 nơi.

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { CheckCircle2, ExternalLink, Loader2, Lock, PackageCheck, Pencil, XCircle } from "lucide-react"
import { GiaCongIcon } from "./gia-cong-icon"
import { supabase } from "@/lib/supabase"
import { authFetch } from "@/lib/auth-fetch"
import type { ItemChangeCheck } from "@/lib/purchase/item-usage"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { ModalShell } from "@/app/dashboard/_components/modal-shell"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import {
  formatMoney, formatQty, formatSoPhieuFull, priceDeviationPct, PURCHASE_STATUS_CLASS, PURCHASE_STATUS_LABEL,
  RECEIVE_PRICE_TOLERANCE_PCT, remainingQty, PURCHASE_MAX_IMAGES, type PurchaseEffectiveLine,
} from "@/lib/purchase/types"
import { ItemPicker, type ItemOpt } from "./purchase-form"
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

type PriceTarget = { kind: "receipt" | "service"; targetId: string; itemName: string; label: string; oldPrice: number; approvedPrice: number | null; lineId: string | null }

/** Điền sẵn cho "Lập phiếu điều chỉnh" mở từ modal Sửa giá (lệch > 10%). */
export type AdjustPrefill = { lineId: string; donGia: number }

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
  const approvedOf = (lineId: string | null | undefined) =>
    detail.effectiveLines.find((e) => e.root_line_id === lineId)?.don_gia ?? null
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
                return (
                  <tr key={e.root_line_id} className="border-t border-slate-100 align-top">
                    <td className="px-2 py-2">
                      <p className="font-semibold text-slate-800">{e.item_name}</p>
                      <p className="text-xs text-slate-500 font-mono">{e.item_code} · {e.unit}</p>
                      <div className="mt-1 h-1.5 w-full max-w-[180px] rounded-full bg-slate-100 overflow-hidden">
                        <div className={`h-full ${rem === 0 ? "bg-emerald-500" : "bg-blue-500"}`} style={{ width: `${pct}%` }} />
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {e.la_dich_vu && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-violet-100 text-violet-700">Dịch vụ — không qua kho</span>}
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
            {detail.receipts.map((r) => (
              <li key={r.id} className={`rounded-xl border p-3 ${r.cancelled ? "border-red-200 bg-red-50/40" : "border-slate-200"}`}>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <PackageCheck size={15} className="text-emerald-600" />
                  {r.inventory_document_id ? (
                    <Link href={`/dashboard/inventory/receipts?documentId=${r.inventory_document_id}`} className="font-mono font-bold text-teal-700 hover:underline inline-flex items-center gap-1">
                      {r.document_code} <ExternalLink size={12} />
                    </Link>
                  ) : <span className="font-mono font-bold">{r.document_code}</span>}
                  {r.cancelled && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-red-100 text-red-600">Phiếu nhập đã huỷ — không tính</span>}
                  <span className="text-slate-500">· {fmtDate(r.ngay)} · {r.warehouse_label}</span>
                  <span className="ml-auto font-semibold text-slate-800">{formatMoney(r.tong_tien, r.loai_tien || req.loai_tien)} {r.loai_tien || req.loai_tien}</span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {r.created_by ? `${detail.names[r.created_by] || ""} · ` : ""}{fmtDateTime(r.created_at)}
                  {r.nha_cung_cap ? ` · NCC: ${r.nha_cung_cap}` : ""}
                </p>
                {r.lines.length > 0 && (
                  <ul className="mt-1.5 text-xs text-slate-600 space-y-0.5">
                    {r.lines.map((l, i) => (
                      <li key={i} className="flex flex-wrap items-center gap-x-2">
                        <span>• {l.item_name}: <b>{formatQty(l.quantity)}</b> {l.unit} × {formatMoney(l.don_gia, r.loai_tien || req.loai_tien)}{l.lot_no ? ` (lô ${l.lot_no})` : ""}</span>
                        {canEditPrice && !r.cancelled && l.id && (
                          <button
                            type="button"
                            onClick={() => setPriceTarget({
                              kind: "receipt", targetId: l.id as string, itemName: l.item_name, label: `phiếu nhập ${r.document_code || ""}`,
                              oldPrice: Number(l.don_gia) || 0, approvedPrice: approvedOf(l.line_id), lineId: l.line_id || null,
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
            ))}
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
            ? (price) => { const lineId = priceTarget.lineId as string; setPriceTarget(null); onRequestAdjust({ lineId, donGia: price }) }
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
    Object.fromEntries(lines.map((e) => [e.root_line_id, {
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
    const d = draft[e.root_line_id]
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
    return { e, d, qty, price, rem, pct, errs }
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
          lineId: r.e.root_line_id, soLuong: r.qty, donGia: r.price,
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
          {rows.map(({ e, d, rem, errs }) => (
            <div key={e.root_line_id} className={`rounded-xl border p-3 ${d.on ? (errs.length ? "border-red-300 bg-red-50/30" : "border-emerald-200") : "border-slate-200 opacity-60"}`}>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" checked={d.on} onChange={(ev) => patch(e.root_line_id, { on: ev.target.checked })} className="mt-1" />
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
                    <input type="number" inputMode="decimal" min={0} max={rem} value={d.soLuong} onChange={(ev) => patch(e.root_line_id, { soLuong: ev.target.value })} className={inputCls} />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-500">Đơn giá thực tế ({req.loai_tien})</label>
                    <input type="number" inputMode="decimal" min={0} value={d.donGia} onChange={(ev) => patch(e.root_line_id, { donGia: ev.target.value })} className={inputCls} />
                  </div>
                  {e.item_id && manageLot.has(e.item_id) && (
                    <>
                      <div>
                        <label className="text-[11px] font-bold text-slate-500">Số lô *</label>
                        <input value={d.lotNo} onChange={(ev) => patch(e.root_line_id, { lotNo: ev.target.value })} className={inputCls} />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-slate-500">Hạn sử dụng</label>
                        <input type="date" value={d.expiry} onChange={(ev) => patch(e.root_line_id, { expiry: ev.target.value })} className={inputCls} />
                      </div>
                    </>
                  )}
                  <div className="col-span-2 md:col-span-1">
                    <label className="text-[11px] font-bold text-slate-500">Ghi chú dòng</label>
                    <input value={d.ghiChu} onChange={(ev) => patch(e.root_line_id, { ghiChu: ev.target.value })} className={inputCls} />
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
    Object.fromEntries(lines.map((e) => [e.root_line_id, { on: true, soLuong: String(remainingQty(e)), donGia: String(e.don_gia), ghiChu: "" }])),
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const patch = (id: string, p: Partial<ServiceDraftLine>) => setDraft((d) => ({ ...d, [id]: { ...d[id], ...p } }))

  const rows = lines.map((e) => {
    const d = draft[e.root_line_id]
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
    return { e, d, qty, price, rem, errs }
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
        lines: selected.map((r) => ({ lineId: r.e.root_line_id, soLuong: r.qty, donGia: r.price, ghiChu: r.d.ghiChu.trim() || null })),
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
          {rows.map(({ e, d, rem, errs }) => (
            <div key={e.root_line_id} className={`rounded-xl border p-3 ${d.on ? (errs.length ? "border-red-300 bg-red-50/30" : "border-violet-200") : "border-slate-200 opacity-60"}`}>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" checked={d.on} onChange={(ev) => patch(e.root_line_id, { on: ev.target.checked })} className="mt-1" />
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
                    <input type="number" inputMode="decimal" min={0} max={rem} value={d.soLuong} onChange={(ev) => patch(e.root_line_id, { soLuong: ev.target.value })} className={inputCls} />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-500">Đơn giá thực tế ({req.loai_tien})</label>
                    <input type="number" inputMode="decimal" min={0} value={d.donGia} onChange={(ev) => patch(e.root_line_id, { donGia: ev.target.value })} className={inputCls} />
                  </div>
                  <div className="col-span-2 md:col-span-1">
                    <label className="text-[11px] font-bold text-slate-500">Ghi chú dòng</label>
                    <input value={d.ghiChu} onChange={(ev) => patch(e.root_line_id, { ghiChu: ev.target.value })} className={inputCls} />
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

// ── Modal Lập phiếu điều chỉnh ───────────────────────────────────────────────

type AdjustDraftLine = { on: boolean; item: ItemOpt | null; soLuong: string; donGia: string; ghiChu: string }

export function AdjustModal({
  detail, factoryId, onClose, onCreated, prefill,
}: { detail: PurchaseDetail; factoryId: string; onClose: () => void; onCreated: (adjId: string) => Promise<void>; prefill?: AdjustPrefill | null }) {
  const req = detail.request
  // Đợt 2 GĐ3: mọi dòng đổi được mã / SL (tăng hoặc giảm) / giá. Đổi mã dòng đã nhập kho ⇒ duyệt xong tạo cặp phiếu
  // điều chỉnh tồn — kiểm trước bằng route …/adjust/check.
  const lines = detail.effectiveLines
  const reopenOnIncrease = req.trang_thai === "dong" || req.trang_thai === "hoan_tat"
  const [items, setItems] = useState<ItemOpt[]>([])
  const [lyDo, setLyDo] = useState("")
  const [draft, setDraft] = useState<Record<string, AdjustDraftLine>>(() =>
    Object.fromEntries(lines.map((e) => [e.root_line_id, {
      on: prefill?.lineId === e.root_line_id, item: null, soLuong: String(e.so_luong),
      donGia: String(prefill?.lineId === e.root_line_id ? prefill.donGia : e.don_gia), ghiChu: "",
    }])),
  )
  // Kết quả kiểm đổi mã theo dòng (khoá = lineId:itemId mới).
  const [checks, setChecks] = useState<Record<string, { loading: boolean; result: ItemChangeCheck | null; error: string | null }>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const run = async () => {
      const all: ItemOpt[] = []
      for (let from = 0; ; from += 1000) {
        const { data, error: e } = await supabase
          .from("inventory_items")
          .select("id, code, name, unit, category_id, don_gia, loai_tien, nguon_tao")
          .eq("factory_id", factoryId).eq("is_active", true).order("code").range(from, from + 999)
        if (e) break
        all.push(...((data || []) as ItemOpt[]))
        if (!data || data.length < 1000) break
      }
      setItems(all)
    }
    void run()
  }, [factoryId])

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const patch = (id: string, p: Partial<AdjustDraftLine>) => setDraft((d) => ({ ...d, [id]: { ...d[id], ...p } }))

  // Đổi mã ⇒ kiểm ở server (vật tư ↔ dịch vụ, dầu bồn / quản lý lô, đủ tồn mã cũ + chứng từ đã dùng mã cũ).
  const pendingChecks = lines
    .filter((e) => draft[e.root_line_id]?.on && draft[e.root_line_id]?.item && draft[e.root_line_id]!.item!.id !== e.item_id)
    .map((e) => `${e.root_line_id}:${draft[e.root_line_id]!.item!.id}`)
  const pendingKey = pendingChecks.join("|")
  useEffect(() => {
    for (const key of pendingKey ? pendingKey.split("|") : []) {
      if (checks[key]) continue
      const [lineId, itemId] = key.split(":")
      setChecks((c) => ({ ...c, [key]: { loading: true, result: null, error: null } }))
      void authFetch(`/api/purchase/requests/${req.id}/adjust/check?lineId=${lineId}&itemId=${itemId}`)
        .then(async (res) => {
          const json = await res.json()
          if (!res.ok) throw new Error(json.error || "Không kiểm được")
          setChecks((c) => ({ ...c, [key]: { loading: false, result: json as ItemChangeCheck, error: null } }))
        })
        .catch((err) => setChecks((c) => ({ ...c, [key]: { loading: false, result: null, error: err instanceof Error ? err.message : "Không kiểm được" } })))
    }
  }, [pendingKey, checks, req.id])

  const rows = lines.map((e) => {
    const d = draft[e.root_line_id]
    const item = d.item || (e.item_id ? itemById.get(e.item_id) || null : null)
    const qty = Number(d.soLuong)
    const price = Number(d.donGia)
    const errs: string[] = []
    if (d.on) {
      if (!item) errs.push("Chọn vật tư")
      if (!(qty > 0)) errs.push("Số lượng phải > 0")
      else if (qty < e.received) errs.push(`Không nhỏ hơn số đã nhập (${formatQty(e.received)})`)
      if (!(price >= 0) || d.donGia.trim() === "") errs.push("Đơn giá không hợp lệ")
      if (item && item.id === e.item_id && qty === e.so_luong && price === e.don_gia) errs.push("Chưa thay đổi gì")
    }
    const check = d.on && item && item.id !== e.item_id ? checks[`${e.root_line_id}:${item.id}`] : undefined
    if (check?.loading) errs.push("Đang kiểm đổi mã…")
    if (check?.error) errs.push(check.error)
    if (check?.result && !check.result.ok) errs.push(...check.result.problems)
    return { e, d, item, qty, price, errs, check }
  })
  const selected = rows.filter((r) => r.d.on)
  const blocking = !lyDo.trim() || !selected.length || selected.some((r) => r.errs.length > 0)
  const reopens = reopenOnIncrease && selected.some((r) => r.qty > r.e.so_luong)

  const handleSubmit = async () => {
    setError(null)
    if (blocking) return
    setSaving(true)
    try {
      const adjId = await createAdjustment(req.id, {
        lyDo: lyDo.trim(),
        lines: selected.map((r) => ({
          parentLineId: r.e.root_line_id, itemId: r.item!.id, soLuong: r.qty, donGia: r.price, ghiChu: r.d.ghiChu.trim() || null,
        })),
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
          Phiếu gốc giữ nguyên. Phiếu điều chỉnh có số mới, ghi rõ <b>Trước / Sau</b>, ký lại đủ 3 bước (Người đề nghị → Giám đốc → Kế toán). Duyệt xong mới áp dụng: đổi giá áp cho mọi lần nhập; đổi mã dòng đã nhập kho tự tạo <b>cặp phiếu điều chỉnh tồn</b> (Xuất mã cũ + Nhập mã mới). Biên bản bảo trì đã ký và phiếu xuất đã ghi sổ không bị sửa.
        </p>
        {detail.perms.isAdmin && req.nguoi_de_nghi_id && (
          <p className="text-xs text-slate-500">Admin lập hộ ⇒ bạn đứng tên người đề nghị trên phiếu điều chỉnh.</p>
        )}
        {reopens && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
            Phiếu đang {req.trang_thai === "dong" ? "Đóng" : "Hoàn tất"} — tăng số lượng ⇒ duyệt xong phiếu gốc mở lại &quot;Đang mua&quot; để nhập tiếp phần tăng.
          </div>
        )}
        <div className="space-y-2">
          {rows.map(({ e, d, item, errs, check }) => (
            <div key={e.root_line_id} className={`rounded-xl border p-3 ${d.on ? (errs.length ? "border-red-300 bg-red-50/30" : "border-sky-200") : "border-slate-200"}`}>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" checked={d.on} onChange={(ev) => patch(e.root_line_id, { on: ev.target.checked })} className="mt-1" />
                <span className="flex-1 min-w-0">
                  <span className="font-semibold text-slate-800">{e.item_name}</span>
                  <span className="ml-1.5 text-xs font-mono text-slate-500">{e.item_code}</span>
                  <span className="block text-xs text-slate-500">
                    Đang duyệt {formatQty(e.so_luong)} {e.unit} × {formatMoney(e.don_gia, req.loai_tien)} · đã nhập {formatQty(e.received)}
                    {remainingQty(e) <= 0 && <b className="ml-1 text-sky-700">· Đã nhập đủ</b>}
                  </span>
                </span>
              </label>
              {d.on && (
                <div className="mt-2 grid grid-cols-1 md:grid-cols-4 gap-2">
                  <div className="md:col-span-2">
                    <label className="text-[11px] font-bold text-slate-500">Vật tư sau điều chỉnh</label>
                    <ItemPicker
                      items={items}
                      value={item}
                      onSelect={(it) => patch(e.root_line_id, { item: it })}
                      disabledIds={new Set()}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-500">Tổng SL duyệt mới</label>
                    <input type="number" inputMode="decimal" min={e.received} value={d.soLuong} onChange={(ev) => patch(e.root_line_id, { soLuong: ev.target.value })} className={inputCls} />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-500">Đơn giá mới ({req.loai_tien})</label>
                    <input type="number" inputMode="decimal" min={0} value={d.donGia} onChange={(ev) => patch(e.root_line_id, { donGia: ev.target.value })} className={inputCls} />
                  </div>
                  <div className="md:col-span-4">
                    <input value={d.ghiChu} onChange={(ev) => patch(e.root_line_id, { ghiChu: ev.target.value })} placeholder="Ghi chú dòng (tuỳ chọn)" className={inputCls} />
                  </div>
                </div>
              )}
              {d.on && errs.length > 0 && <p className="mt-1.5 whitespace-pre-line text-xs font-semibold text-red-600">{errs.join(" · ")}</p>}
              {d.on && check?.result && <ItemChangeInfo result={check.result} />}
            </div>
          ))}
        </div>
        <div>
          <label className={labelCls}>Lý do điều chỉnh *</label>
          <textarea value={lyDo} onChange={(e) => setLyDo(e.target.value)} rows={3} placeholder="VD: Nhà cung cấp tăng giá; hết mã cũ, thay bằng mã tương đương…" className={inputCls} />
        </div>
      </div>
    </ModalShell>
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
            {remaining.map((e) => <li key={e.root_line_id}>• {e.item_name}: còn {formatQty(remainingQty(e))} {e.unit}</li>)}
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
  if (!warehouses.length && !warnings.length && !usage.docs.length && !usage.records.length) return null
  return (
    <div className="mt-2 space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
      {warehouses.length > 0 && (
        <p>
          <b>Cặp phiếu điều chỉnh tồn khi duyệt:</b>{" "}
          {warehouses.map((w) => `kho ${w.code}: xuất ${formatQty(w.received)} mã cũ (tồn ${formatQty(w.onHand)}) → nhập ${formatQty(w.received)} mã mới`).join("; ")}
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
