"use client"

// Mirror src/app/sign-verify/[nguoiKyId]/_components/sign-verify-client.tsx. Dấu bảo chứng KHÔNG phải chữ ký số:
// bằng chứng là bản cứng bất biến đã lưu trên hệ thống + mã SHA-256 — người xem có thể chọn file PDF đang giữ để so.
import { useEffect, useState } from "react"
import { CheckCircle2, FileSearch, Loader2, PenLine, ShieldAlert, XCircle } from "lucide-react"
import type { SnapshotVerifyResponse } from "@/app/api/public/snapshot-verify/[token]/route"

const fmtDate = (iso: string) => (iso ? iso.split("-").reverse().join("/") : "—")
const fmtTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour12: false }) : "—"

async function sha256Hex(file: File): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", await file.arrayBuffer())
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("")
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-slate-100 pb-2 last:border-0 last:pb-0">
      <span className="shrink-0 text-slate-500">{label}</span>
      <span className="text-right font-bold text-slate-800">{children}</span>
    </div>
  )
}

export function SnapshotVerifyClient({ token }: { token: string }) {
  const [data, setData] = useState<SnapshotVerifyResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [match, setMatch] = useState<null | { ok: boolean; name: string }>(null)
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const res = await fetch(`/api/public/snapshot-verify/${encodeURIComponent(token)}`, { cache: "no-store" })
        const json = (await res.json()) as SnapshotVerifyResponse & { error?: string }
        if (!res.ok) throw new Error(json.error || "Không xác thực được")
        if (alive) setData(json)
      } catch (err) {
        if (alive) setLoadError(err instanceof Error ? err.message : "Lỗi không xác định")
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [token])

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-8 text-slate-500 shadow-md">
        <Loader2 size={18} className="animate-spin" /> Đang xác thực…
      </div>
    )
  }
  if (loadError || !data) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center font-semibold text-red-600 shadow-md">
        {loadError || "Không tải được thông tin bản cứng"}
      </div>
    )
  }

  const onPick = async (file: File | undefined) => {
    if (!file) return
    setChecking(true)
    try {
      setMatch({ ok: (await sha256Hex(file)) === data.sha256, name: file.name })
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-md">
      <div className={`flex items-center gap-3 p-6 ${data.hieuLuc ? "bg-emerald-50" : "bg-amber-50"}`}>
        {data.hieuLuc ? (
          <CheckCircle2 size={32} className="shrink-0 text-emerald-600" />
        ) : (
          <ShieldAlert size={32} className="shrink-0 text-amber-600" />
        )}
        <div>
          <p className={`text-lg font-extrabold ${data.hieuLuc ? "text-emerald-700" : "text-amber-700"}`}>
            {data.hieuLuc ? "Bản cứng hợp lệ" : "Bản cứng không còn hiện hành"}
          </p>
          <p className={`mt-0.5 text-sm ${data.hieuLuc ? "text-emerald-700" : "text-amber-700"}`}>{data.ghiChuHieuLuc}</p>
        </div>
      </div>
      <div className="space-y-2 p-6 text-sm">
        <Row label="Phiếu">{data.tenPhieu}</Row>
        {data.maTaiLieu && data.maTaiLieu !== "—" && <Row label="Mã tài liệu">{data.maTaiLieu}</Row>}
        {data.maPhieu && <Row label="Mã phiếu">{data.maPhieu}</Row>}
        {data.nhaMay && <Row label="Nhà máy">{data.nhaMay}</Row>}
        {data.ngay && <Row label="Ngày">{fmtDate(data.ngay)}</Row>}
        {data.suKien && data.suKien.length > 0 ? (
          data.suKien.map((ev, i) => (
            <Row
              key={`${ev.kind}-${i}`}
              label={
                ev.kind === "ghi_so"
                  ? "Ghi sổ"
                  : ev.kind === "duyet_tiep_nhan"
                    ? "Duyệt tiếp nhận"
                    : ev.kind === "chot_can_doi"
                      ? "Chốt cân đối"
                      : "Duyệt"
              }
            >
              <span className="inline-flex items-center gap-1.5">
                {ev.kind === "ghi_so" ? (
                  <PenLine size={14} className="shrink-0 text-blue-600" />
                ) : (
                  <CheckCircle2 size={14} className="shrink-0 text-emerald-600" />
                )}
                {ev.ten} · {fmtTime(ev.luc)}
              </span>
            </Row>
          ))
        ) : (
          <>
            <Row label={data.xacNhanNhan}>{data.nguoiXacNhan || "—"}</Row>
            <Row label="Thời điểm xác nhận">{fmtTime(data.xacNhanLuc)}</Row>
          </>
        )}
        <Row label="Lưu bản cứng lúc">{fmtTime(data.luuLuc)}</Row>
      </div>
      <div className="space-y-3 border-t border-slate-100 bg-slate-50/60 p-6 text-xs">
        <div className="rounded-xl border border-violet-200/70 bg-violet-50/80 p-2.5 font-medium leading-relaxed text-violet-800">
          Dấu xác nhận bảo chứng (không phải chữ ký số): bản PDF gốc được lưu bất biến trên hệ thống Rubber ERP tại thời điểm xác
          nhận. Đối chiếu file đang giữ bằng mã SHA-256 bên dưới.
        </div>
        <div>
          <p className="mb-1 font-bold text-slate-500">Mã SHA-256 bản gốc</p>
          <p className="break-all font-mono text-[11px] text-slate-700">{data.sha256}</p>
        </div>
        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50">
          {checking ? <Loader2 size={16} className="animate-spin" /> : <FileSearch size={16} />}
          So khớp file PDF đang giữ
          <input type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => void onPick(e.target.files?.[0])} />
        </label>
        {match && (
          <div
            className={`flex items-start gap-2 rounded-xl border p-2.5 text-sm font-semibold ${
              match.ok ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-red-200 bg-red-50 text-red-700"
            }`}
          >
            {match.ok ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <XCircle size={16} className="mt-0.5 shrink-0" />}
            <span>
              {match.ok
                ? `"${match.name}" trùng khớp tuyệt đối với bản gốc.`
                : `"${match.name}" KHÔNG trùng với bản gốc — file đã bị sửa hoặc không phải bản cứng này.`}
            </span>
          </div>
        )}
      </div>
    </div>
  )
}
