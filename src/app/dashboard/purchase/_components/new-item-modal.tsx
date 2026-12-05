"use client"

// Modal tạo nhanh vật tư / dịch vụ gia công vào danh mục kho — dùng chung cho form Đề nghị mua và
// hộp Lập phiếu điều chỉnh (tách dòng / đổi mã). Gọi POST /api/purchase/items.
import { useMemo, useState } from "react"
import { AlertTriangle, Loader2 } from "lucide-react"
import { authFetch } from "@/lib/auth-fetch"
import { findSimilarNames } from "@/lib/similar-name"
import { invalidateUnitOptions } from "@/lib/unit-options"
import { ModalShell } from "@/app/dashboard/_components/modal-shell"
import { UnitCombobox } from "@/app/dashboard/_components/unit-combobox"
import type { ItemOpt } from "./purchase-form"

type Opt = { id: string; code: string; name: string }

export function NewItemModal({
  factoryId, items, categories, warehouses, initialName = "", initialCategoryId = "", asService = false,
  currency, onClose, onCreated, onPickExisting,
}: {
  factoryId: string
  items: ItemOpt[]
  categories: Opt[]
  warehouses: Opt[]
  initialName?: string
  initialCategoryId?: string
  asService?: boolean
  /** Loại tiền của phiếu — đơn giá (tuỳ chọn) nhập vào được lưu làm giá danh mục theo tiền này. */
  currency: string
  onClose: () => void
  onCreated: (item: ItemOpt) => void
  onPickExisting: (item: ItemOpt) => void
}) {
  const [form, setForm] = useState({
    code: "", name: initialName, unit: "", categoryId: initialCategoryId, warehouseId: warehouses[0]?.id || "",
    specification: "", laDichVu: asService, donGia: "",
  })
  const [confirmed, setConfirmed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const similar = useMemo(() => findSimilarNames(form.name, items, (i) => i.name), [form.name, items])
  const code = form.code.trim().toUpperCase()
  const codeClash = code ? items.find((i) => String(i.code || "").toUpperCase() === code) || null : null

  const inputCls = "w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
  const labelCls = "text-xs font-bold text-slate-600 block mb-1"
  const kind = form.laDichVu ? "dịch vụ" : "vật tư"

  const save = async () => {
    if (!code) { setError(`Chưa nhập mã ${kind}.`); return }
    if (similar.length && !confirmed) { setError("Có vật tư tên gần giống — chọn vật tư có sẵn hoặc tick xác nhận không trùng."); return }
    if (codeClash) { setError(`Mã ${code} đã thuộc vật tư "${codeClash.name}" — đổi mã khác hoặc bấm "Dùng vật tư này".`); return }
    const donGia = form.donGia.trim() === "" ? null : Number(form.donGia)
    if (donGia !== null && !(donGia >= 0)) { setError("Đơn giá không hợp lệ."); return }
    setSaving(true)
    setError(null)
    try {
      const res = await authFetch("/api/purchase/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code, name: form.name, unit: form.unit, categoryId: form.categoryId, warehouseId: form.warehouseId,
          specification: form.specification, laDichVu: form.laDichVu,
          donGia: donGia && donGia > 0 ? donGia : null, loaiTien: currency,
        }),
      })
      const json = (await res.json()) as { item?: ItemOpt; error?: string }
      if (!res.ok || !json.item) { setError(json.error || "Không tạo được vật tư"); return }
      invalidateUnitOptions(factoryId)
      onCreated({
        ...json.item,
        nguon_tao: json.item.nguon_tao || (form.laDichVu ? "bao_tri_gia_cong" : "de_nghi_mua"),
        la_dich_vu: json.item.la_dich_vu ?? form.laDichVu,
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <ModalShell
      title={form.laDichVu ? "Tạo dịch vụ gia công mới" : "Tạo vật tư mới vào danh mục kho"}
      onClose={onClose}
      maxWidth="lg"
      zIndexClassName="z-[70]"
      footer={
        <>
          <button onClick={onClose} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Huỷ</button>
          <button onClick={save} disabled={saving} className="flex items-center gap-1.5 px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl disabled:opacity-60">
            {saving && <Loader2 size={14} className="animate-spin" />} Tạo & chọn
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div>
          <label className={labelCls}>Loại</label>
          <div className="grid grid-cols-2 gap-2">
            {([false, true] as const).map((dv) => (
              <button
                key={String(dv)}
                type="button"
                onClick={() => setForm((v) => ({ ...v, laDichVu: dv }))}
                className={`px-3 py-2 rounded-xl border text-sm font-bold ${form.laDichVu === dv ? (dv ? "bg-violet-50 border-violet-400 text-violet-800" : "bg-emerald-50 border-emerald-400 text-emerald-800") : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"}`}
              >
                {dv ? "Dịch vụ gia công ngoài" : "Vật tư nhập kho"}
              </button>
            ))}
          </div>
          {form.laDichVu && (
            <p className="mt-1 text-xs text-violet-700">Không qua kho, không có tồn kho. Sau khi phiếu duyệt, người đề nghị bấm “Xác nhận hoàn thành” thay cho nhập kho.</p>
          )}
        </div>
        <div>
          <label className={labelCls}>Tên {kind} *</label>
          <input className={inputCls} value={form.name} autoFocus onChange={(e) => { setForm((v) => ({ ...v, name: e.target.value })); setConfirmed(false) }} />
        </div>
        {similar.length > 0 && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2">
            <p className="text-xs font-bold text-amber-800 flex items-center gap-1"><AlertTriangle size={13} /> Có thể trùng với vật tư đã có:</p>
            {similar.map(({ item, score }) => (
              <div key={item.id} className="flex items-center gap-2 text-sm">
                <span className="font-mono text-xs text-slate-500">{item.code}</span>
                <span className="flex-1 font-semibold text-slate-800">{item.name}</span>
                <span className="text-xs text-amber-700">{Math.round(score * 100)}%</span>
                <button type="button" onClick={() => onPickExisting(item)} className="px-2 py-1 text-xs font-bold bg-white border border-amber-300 rounded-lg hover:bg-amber-100">Dùng vật tư này</button>
              </div>
            ))}
            <label className="flex items-center gap-2 text-xs font-semibold text-amber-900">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              Tôi xác nhận đây là vật tư KHÁC, không trùng
            </label>
          </div>
        )}
        <div>
          <label className={labelCls}>Mã {kind} *</label>
          <input
            className={`${inputCls} font-mono uppercase`}
            value={form.code}
            placeholder={form.laDichVu ? "VD: GC-TIEN-001" : "VD: PTCB-019"}
            onChange={(e) => setForm((v) => ({ ...v, code: e.target.value.toUpperCase().replace(/\s+/g, "") }))}
          />
          {codeClash && (
            <div className="mt-1.5 flex items-center gap-2 text-xs">
              <span className="flex-1 font-semibold text-red-600">Mã đã có: {codeClash.name}</span>
              <button type="button" onClick={() => onPickExisting(codeClash)} className="px-2 py-1 font-bold bg-white border border-red-300 rounded-lg hover:bg-red-50">Dùng vật tư này</button>
            </div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Đơn vị tính *</label>
            <UnitCombobox factoryId={factoryId} className={inputCls} value={form.unit} onChange={(v) => setForm((f) => ({ ...f, unit: v }))} />
          </div>
          <div>
            <label className={labelCls}>Phân loại *</label>
            <select className={inputCls} value={form.categoryId} onChange={(e) => setForm((v) => ({ ...v, categoryId: e.target.value }))}>
              <option value="">— Chọn —</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          {!form.laDichVu && (
            <div>
              <label className={labelCls}>Kho nhập dự kiến *</label>
              <select className={inputCls} value={form.warehouseId} onChange={(e) => setForm((v) => ({ ...v, warehouseId: e.target.value }))}>
                <option value="">— Chọn —</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
              </select>
            </div>
          )}
          <div>
            <label className={labelCls}>Quy cách</label>
            <input className={inputCls} value={form.specification} onChange={(e) => setForm((v) => ({ ...v, specification: e.target.value }))} />
          </div>
          <div>
            <label className={labelCls}>Đơn giá tham khảo ({currency})</label>
            <input type="number" min={0} className={inputCls} value={form.donGia} placeholder="Để trống nếu chưa biết" onChange={(e) => setForm((v) => ({ ...v, donGia: e.target.value }))} />
          </div>
        </div>
        <p className="text-xs text-slate-500">Mã do người lập nhập theo quy ước mã của kho (in hoa, không dấu cách), không trùng mã đã có. Đơn giá tham khảo được lưu làm giá danh mục và tự điền vào dòng. Vật tư được gắn nhãn &quot;Vật tư mới&quot; để Kế toán rà khi ký.</p>
        {error && <p className="text-sm font-semibold text-red-600">{error}</p>}
      </div>
    </ModalShell>
  )
}
