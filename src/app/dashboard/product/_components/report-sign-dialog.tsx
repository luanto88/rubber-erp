"use client"

// Hộp "Gửi ký" F11 / F12 (GĐ4, 2026-12-06): Người lập (mặc định chính mình) ký trước → Giám đốc (mặc định người tick
// "Người ký mặc định khi trùng chức vụ") phê duyệt. Đổi được cả hai. PDF = bản cứng hiện hành (server tự tải).

import { useEffect, useState } from "react"
import { Send } from "lucide-react"
import { ModalShell } from "@/app/dashboard/_components/modal-shell"
import { authFetch } from "@/lib/auth-fetch"

type Person = { id: string; full_name: string; chuc_vu: string }
type Approvers = { nguoiLap: Person[]; bgd: Person[]; bgdFallback: boolean; defaultBgdId: string | null; defaultNguoiLapId: string }

const inputCls =
  "h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-mod-600 focus:ring-2 focus:ring-mod-200"

export function ProductReportSignDialog({
  ngay,
  kind,
  title,
  onClose,
  onDone,
  zIndexClassName,
}: {
  ngay: string
  kind: "F11" | "F12"
  title: string
  onClose: () => void
  onDone: (yeuCauId: string) => void
  /** Mở lồng trên 1 modal khác (hộp Báo cáo ngày) ⇒ "z-[60]". */
  zIndexClassName?: string
}) {
  const [ap, setAp] = useState<Approvers | null>(null)
  const [nguoiLapId, setNguoiLapId] = useState("")
  const [giamDocId, setGiamDocId] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void (async () => {
      try {
        const res = await authFetch("/api/product/report-sign/approvers")
        const json = (await res.json()) as Approvers & { error?: string }
        if (!res.ok) throw new Error(json.error || "Không tải được danh sách người ký.")
        setAp(json)
        setNguoiLapId(json.defaultNguoiLapId)
        setGiamDocId(json.defaultBgdId || "")
      } catch (e) {
        setError(e instanceof Error ? e.message : "Không tải được danh sách người ký.")
      }
    })()
  }, [])

  const blocked = !nguoiLapId || !giamDocId || nguoiLapId === giamDocId

  const send = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await authFetch("/api/product/report-sign/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ngay, kind, nguoiLapId, giamDocId }),
      })
      const json = (await res.json()) as { yeuCauId?: string; error?: string }
      if (!res.ok || !json.yeuCauId) throw new Error(json.error || "Gửi ký thất bại.")
      onDone(json.yeuCauId)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gửi ký thất bại.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <ModalShell
      title={`Gửi ký ${title}`}
      onClose={() => !busy && onClose()}
      maxWidth="lg"
      zIndexClassName={zIndexClassName}
      footer={
        <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            Để sau
          </button>
          <button
            type="button"
            disabled={busy || blocked}
            onClick={() => void send()}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-brand-700 px-4 text-sm font-bold text-white hover:bg-brand-800 disabled:opacity-50"
          >
            <Send size={15} /> {busy ? "Đang gửi…" : "Gửi ký"}
          </button>
        </div>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="text-slate-600">
          Ký 2 bước trên <b>bản cứng</b> của ngày: <b>Người lập</b> ký trước, <b>Giám đốc</b> phê duyệt cuối.
        </p>
        {!ap && !error && <p className="text-slate-500">Đang tải người ký…</p>}
        {ap && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-600">Người lập (ký bước 1) *</span>
              <span className="block text-[11px] text-slate-400">Mặc định là bạn · chọn trong nhân viên / Ban giám đốc nhà máy</span>
              <select className={inputCls} value={nguoiLapId} onChange={(e) => setNguoiLapId(e.target.value)}>
                <option value="">— Chọn —</option>
                {ap.nguoiLap.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.full_name}
                    {p.chuc_vu ? ` — ${p.chuc_vu}` : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-600">Giám đốc (phê duyệt) *</span>
              <span className="block text-[11px] text-slate-400">Mặc định theo Cài đặt → Nhân sự (người ký mặc định)</span>
              <select className={inputCls} value={giamDocId} onChange={(e) => setGiamDocId(e.target.value)}>
                <option value="">— Chọn —</option>
                {ap.bgd.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.full_name} — {p.chuc_vu}
                  </option>
                ))}
              </select>
              {ap.bgdFallback && <span className="block text-[11px] text-amber-700">Không có Giám đốc thuộc NMCB — đang liệt kê toàn nhà máy.</span>}
            </label>
          </div>
        )}
        {nguoiLapId && nguoiLapId === giamDocId && <p className="font-semibold text-red-700">Người lập và Giám đốc phải là 2 người khác nhau.</p>}
        {error && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 font-semibold text-red-800">{error}</div>}
      </div>
    </ModalShell>
  )
}
