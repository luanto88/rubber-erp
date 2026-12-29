"use client"

// 1 mẫu trong form phiếu đo nhanh. Dòng quét tem: chỉ để lộ thứ phải nhập, thứ máy điền thu thành 1 dòng + nút Sửa.
// Dòng nhập tay: mở đủ ô, xếp cặp trái / phải.

import { useState, type ReactNode } from "react"
import { Camera, ImageIcon, Pencil, Trash2, Unlink, Upload, X } from "lucide-react"
import { samplesOfKien } from "@/lib/dryer/sample-plan"
import type { MeasurementRowDraft, SampleTem } from "../../_components/process-types"

export type RowNgan = { id: string; ten_ngan: string; ma_ngan: string; tong_kho: number; trang_thai: string }

function shortNganStatus(trang_thai: string): string {
  if (trang_thai.includes("Chờ")) return "Chờ SX"
  if (trang_thai.includes("Đang")) return "Đang SX"
  if (trang_thai.includes("Đã")) return "Đã SX"
  return trang_thai.slice(0, 5)
}

/** Thùng + ca của dòng quét tem theo số mẫu đang chọn */
export function boxPatch(tem: SampleTem, mauSo: number): Partial<MeasurementRowDraft> {
  const at = tem.boxes?.[mauSo]
  const next: SampleTem = { ...tem, mauSo, thungThat: at?.thung ?? null }
  if (tem.nguon === "tay") return { tem: next, mau: String(mauSo) }
  return { tem: { ...next, nguon: at?.nguon ?? "du_kien" }, mau: String(mauSo), ...(tem.boxes ? { thung: at?.thung ?? "" } : {}), ...(at ? { ca_sx: `Ca ${at.ca}` } : {}) }
}

const INPUT = "h-11 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-teal-500"
const vn = (v: number | null) => (v == null ? "—" : String(v).replace(".", ","))

function Field({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <label className={`block min-w-0 ${wide ? "col-span-2" : ""}`}>
      <span className="mb-1 block truncate text-xs font-bold text-slate-600">{label}</span>
      {children}
    </label>
  )
}

type Props = {
  row: MeasurementRowDraft
  index: number
  chiTieuOptions: string[]
  caSxOptions: string[]
  selectableNgans: RowNgan[]
  isMatTap: boolean
  uploading: boolean
  ocrLoading: boolean
  onChange: (patch: Partial<MeasurementRowDraft>) => void
  onRemove: () => void
  onPickImage: () => void
  onOcrImagesAuto: () => void
  onZoomImage: (url: string) => void
}

export function MeasurementRowForm({
  row, index, chiTieuOptions, caSxOptions, selectableNgans, isMatTap, uploading, ocrLoading,
  onChange, onRemove, onPickImage, onOcrImagesAuto, onZoomImage,
}: Props) {
  const tem = row.tem ?? null
  // Mủ tạp chờ kiện vào lò: chưa có số thùng là đúng, không bắt nhập
  const missing = !tem ? [] : [
    !row.ca_sx && "ca",
    isMatTap && !row.ngan_id && "ngăn",
    !isMatTap && !row.thung && "thùng",
    !row.chi_tieu.length && "chỉ tiêu",
  ].filter((x): x is string => !!x)
  const [editing, setEditing] = useState(() => missing.length > 0 || (isMatTap && tem?.nguon === "tay"))
  const [menu, setMenu] = useState(false)

  const spots = tem ? samplesOfKien(tem.kien, tem.perKien) : []
  const spot = spots.find((x) => x.mau === tem?.mauSo)
  const doneBefore = tem ? tem.measured.filter((m) => m.mau === tem.mauSo) : []
  const box = tem?.mauSo != null ? tem.boxes?.[tem.mauSo] : undefined
  const ngan = selectableNgans.find((n) => n.id === row.ngan_id)
  const busy = uploading || ocrLoading

  const toggleCT = (ct: string) =>
    onChange({ chi_tieu: row.chi_tieu.includes(ct) ? row.chi_tieu.filter((c) => c !== ct) : [...row.chi_tieu, ct] })

  const boxNote = !tem || !isMatTap ? null
    : tem.nguon === "that" ? (box && !box.ra ? "Thật, chưa ra lò" : "Thật")
    : tem.nguon === "tay" ? `Sửa tay${tem.thungThat && tem.thungThat !== row.thung ? `, theo lò là ${tem.thungThat}` : ""}`
    : row.thung ? "Dự kiến" : "Chờ kiện vào lò"
  const boxTone = tem?.nguon === "that" ? "text-emerald-700" : tem?.nguon === "tay" ? "text-slate-600" : "text-amber-700"

  const chiTieu = chiTieuOptions.length ? (
    <div className="flex gap-1.5">
      {chiTieuOptions.map((ct) => (
        <button key={ct} type="button" aria-pressed={row.chi_tieu.includes(ct)} onClick={() => toggleCT(ct)}
          className={`h-8 rounded-lg border px-3 text-sm font-bold transition-colors ${row.chi_tieu.includes(ct) ? "border-teal-600 bg-teal-600 text-white" : "border-slate-300 bg-white text-slate-600 hover:border-teal-400"}`}>
          {ct}
        </button>
      ))}
    </div>
  ) : <span className="text-xs text-slate-500">Chọn loại CSR ở trên</span>

  const ketQua = row.chi_tieu.map((ct) => (
    <Field key={ct} label={`Kết quả ${ct}`} wide={row.chi_tieu.length === 1}>
      <input type="number" step="0.1" inputMode="decimal" value={row.ket_qua[ct] || ""} placeholder={`${ct}...`}
        onChange={(e) => onChange({ ket_qua: { ...row.ket_qua, [ct]: e.target.value } })}
        className={tem ? `${INPUT} !h-12 !text-lg font-bold` : INPUT} />
    </Field>
  ))
  const thung = (
    <Field label="Thùng">
      <input value={row.thung} placeholder="Số thùng" className={INPUT}
        onChange={(e) => onChange({ thung: e.target.value, ...(tem ? { tem: { ...tem, nguon: "tay" as const } } : {}) })} />
    </Field>
  )
  const ca = (
    <Field label="Ca SX">
      <select value={row.ca_sx} onChange={(e) => onChange({ ca_sx: e.target.value })} className={INPUT}>
        <option value="">—</option>
        {[...new Set([...caSxOptions, row.ca_sx].filter(Boolean))].map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </Field>
  )
  const cheDo = (
    <Field label="Chế độ sấy" wide={!isMatTap}>
      <input value={row.che_do_say} placeholder="VD: 122-119-9,5" onChange={(e) => onChange({ che_do_say: e.target.value })} className={INPUT} />
    </Field>
  )
  const nganSelect = isMatTap && (
    <Field label={`Ngăn lưu${row.ngan_id && row.so_ngay_luu != null ? ` · ${row.so_ngay_luu} ngày` : ""}`}>
      <select value={row.ngan_id} onChange={(e) => onChange({ ngan_id: e.target.value })} className={`${INPUT} truncate`}>
        <option value="">— Chọn ngăn —</option>
        {selectableNgans.map((n) => (
          <option key={n.id} value={n.id}>
            {n.ten_ngan} – {n.ma_ngan}{n.trang_thai && ` (${shortNganStatus(n.trang_thai)} · ${Number(n.tong_kho || 0).toLocaleString("vi-VN")} kg)`}
          </option>
        ))}
      </select>
    </Field>
  )
  const extras = (
    <>
      <div className="relative min-w-0">
        <span className="mb-1 block text-xs font-bold text-slate-600">Ảnh ({row.image_urls.length}/6)</span>
        <button type="button" disabled={busy || row.image_urls.length >= 6}
          onClick={() => (row.chi_tieu.length ? setMenu((v) => !v) : onPickImage())}
          title={row.chi_tieu.length ? "Chụp / tải ảnh, có thể đọc số từ ảnh" : "Tải ảnh"}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-slate-400 text-sm font-semibold text-slate-600 transition-colors hover:border-teal-500 hover:text-teal-700 disabled:opacity-50">
          {busy ? <Upload size={16} className="animate-pulse" /> : <Camera size={16} />} {busy ? "Đang tải..." : "Ảnh / OCR"}
        </button>
        {menu && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
            <div className="absolute bottom-full left-0 z-20 mb-2 w-64 space-y-0.5 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
              <button type="button" onClick={() => { setMenu(false); onOcrImagesAuto() }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2.5 text-left text-xs font-semibold text-slate-700 hover:bg-teal-50 hover:text-teal-700">
                <Camera size={14} className="shrink-0" /> OCR ảnh ({row.chi_tieu.join(" + ")}) — chọn nhiều ảnh cùng lúc, AI tự nhận dạng
              </button>
              <button type="button" onClick={() => { setMenu(false); onPickImage() }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2.5 text-left text-xs font-semibold text-slate-600 hover:bg-slate-100">
                <ImageIcon size={14} className="shrink-0" /> Ảnh khác (không OCR)
              </button>
            </div>
          </>
        )}
      </div>
      <Field label="Ghi chú">
        <input value={row.ghi_chu} placeholder="Ghi chú..." onChange={(e) => onChange({ ghi_chu: e.target.value })} className={INPUT} />
      </Field>
    </>
  )
  const thumbs = row.image_urls.length > 0 && (
    <div className="flex flex-wrap gap-2.5">
      {row.image_urls.map((url, j) => (
        <div key={j} className="relative">
          <button type="button" onClick={() => onZoomImage(url)} aria-label={`Phóng to ảnh ${j + 1}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={`Ảnh ${j + 1}`} className="h-14 w-14 rounded-xl border border-slate-200 object-cover" />
          </button>
          <button type="button" aria-label={`Bỏ ảnh ${j + 1}`} onClick={() => onChange({ image_urls: row.image_urls.filter((_, k) => k !== j) })}
            className="absolute -right-2 -top-2 rounded-full bg-red-500 p-1 text-white shadow">
            <X size={11} />
          </button>
        </div>
      ))}
    </div>
  )

  return (
    <section id={`mau-${row.id}`} className="scroll-mt-[72px] rounded-2xl border border-slate-200 bg-white shadow-sm">
      <header className="flex min-h-12 items-center justify-between gap-2 rounded-t-2xl border-b border-teal-100 bg-teal-50 pl-4 pr-1.5">
        <h3 className="min-w-0 truncate text-base font-extrabold text-slate-800">
          <span className="mr-2 text-sm font-bold text-teal-700">#{index + 1}</span>
          {tem ? `${row.lo} · Kiện ${tem.kien}` : "Nhập tay"}
        </h3>
        <div className="flex shrink-0 items-center gap-1">
          {!tem && chiTieu}
          <button type="button" onClick={onRemove} aria-label={`Xóa mẫu ${index + 1}`} title="Xóa mẫu"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600">
            <Trash2 size={16} />
          </button>
        </div>
      </header>

      {!tem ? (
        <div className="space-y-3 p-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Field label="Lô"><input value={row.lo} placeholder="Số lô" onChange={(e) => onChange({ lo: e.target.value })} className={INPUT} /></Field>
            <Field label="Mẫu"><input value={row.mau} placeholder="Số mẫu" onChange={(e) => onChange({ mau: e.target.value })} className={INPUT} /></Field>
            {thung}
            {ca}
            {ketQua}
            {!ketQua.length && <p className="col-span-2 self-center text-sm text-slate-500">Chọn chỉ tiêu ở trên để nhập kết quả.</p>}
            {cheDo}
            {nganSelect}
          </div>
          <div className="grid grid-cols-2 gap-3">{extras}</div>
          {thumbs}
        </div>
      ) : (
        <div className="grid gap-4 p-4 lg:grid-cols-2 lg:gap-6">
          <div className="space-y-3">
            <div>
              <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
                <span className="font-bold text-slate-600">Số mẫu <span className="text-red-500">*</span></span>
                {spot?.lop && <span className="text-slate-600">Lớp {spot.lop}, bành {spot.tu}–{spot.den}</span>}
              </div>
              <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${spots.length}, minmax(0, 1fr))` }}>
                {spots.map((x) => {
                  const on = x.mau === tem.mauSo
                  return (
                    <button key={x.mau} type="button" aria-pressed={on} onClick={() => onChange(boxPatch(tem, x.mau))}
                      className={`h-11 rounded-xl border text-base font-bold transition-colors ${on ? "border-teal-600 bg-teal-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:border-teal-400"}`}>
                      {x.mau}{tem.measured.some((m) => m.mau === x.mau) && <span className={`ml-1 text-xs ${on ? "" : "text-teal-600"}`}>✓</span>}
                    </button>
                  )
                })}
              </div>
              {doneBefore.length > 0 && (
                <p className="mt-1.5 text-xs font-semibold text-amber-700">Mẫu {tem.mauSo} đã đo {doneBefore.map((m) => `${vn(m.po)} / ${vn(m.mo)}`).join(", ")}. Lưu tiếp là đo lần nữa.</p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">{ketQua}</div>
          </div>

          <div className="space-y-3">
            <div className="rounded-xl bg-slate-50 py-2 pl-3 pr-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 text-sm">
                  <p className="font-bold text-slate-800">Thùng {row.thung || "—"}{boxNote && <span className={`font-semibold ${boxTone}`}> · {boxNote}</span>}</p>
                  <p className="mt-0.5 text-slate-600">
                    {[row.ca_sx, row.che_do_say, isMatTap && ngan && `${ngan.ten_ngan}${row.so_ngay_luu != null ? `, ${row.so_ngay_luu} ngày lưu` : ""}`].filter(Boolean).join(" · ") || "Chưa có thông tin"}
                  </p>
                  {missing.length > 0 && <p className="mt-0.5 font-semibold text-amber-700">Còn thiếu: {missing.join(", ")}</p>}
                </div>
                <button type="button" aria-expanded={editing} onClick={() => setEditing((v) => !v)}
                  className="flex h-10 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-bold text-teal-700 hover:bg-white">
                  {editing ? "Xong" : <><Pencil size={14} /> Sửa</>}
                </button>
              </div>
              {editing && (
                <div className="mb-1 mr-1 mt-2 space-y-3 border-t border-slate-200 pt-3">
                  <div className="grid grid-cols-2 gap-3">{thung}{ca}{cheDo}{nganSelect}</div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {chiTieu}
                    <button type="button" onClick={() => onChange({ tem: null, temBo: true })}
                      className="flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-slate-600 hover:bg-white hover:text-red-600">
                      <Unlink size={13} /> Bỏ liên kết tem
                    </button>
                  </div>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">{extras}</div>
            {thumbs}
          </div>
        </div>
      )}
    </section>
  )
}
