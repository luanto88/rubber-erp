"use client"

// Mẫu nóng Po / Mo của lô (phiếu đo nhanh quét tem): 14 mẫu theo kiện, so trung bình với kiểm nghiệm mới nhất. Chỉ xem.

import { useEffect, useState } from "react"
import { supabase } from "@/lib/supabase"
import { SAMPLES_PER_LOT, SAMPLE_KIENS, samplesOfKien, type SampleKien } from "@/lib/dryer/sample-plan"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"

type Row = {
  id: string; sheet_id: string; kien: SampleKien; mau_so: number; ket_qua: Record<string, number> | null; do_luc: string | null
  thung: string | null; thung_nguon: string | null; ca_sx: string | null; nguoi_do: string | null
}

const GIO = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })
const so = (v: number | null | undefined) => (v == null ? "—" : (Math.round(v * 10) / 10).toLocaleString("vi-VN"))
const avg = (xs: unknown): number | null => {
  const v = (Array.isArray(xs) ? xs : []).filter((x) => x !== null && x !== "").map(Number).filter(Number.isFinite)
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
}

export function LotSamples({ factoryId, loKey, perKien, qcSamples }: {
  factoryId: string
  loKey: string
  perKien: number
  /** `qc_results.samples` của lần kiểm mới nhất */
  qcSamples: Record<string, unknown> | null
}) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [tick, setTick] = useState(0)

  useEffect(() => {
    let alive = true
    void supabase
      .from("quick_measurement_rows")
      .select("id, sheet_id, kien, mau_so, ket_qua, do_luc, thung, thung_nguon, ca_sx, nguoi_do")
      .eq("factory_id", factoryId)
      .eq("lo_key", loKey)
      .order("do_luc", { ascending: true })
      .then(({ data, error: err }) => {
        if (!alive) return
        // 42703: chưa chạy migration 20261287 ⇒ coi như chưa có mẫu
        const failed = err && err.code !== "42703"
        setError(failed ? err.message : null)
        if (!failed) setRows((data as Row[] | null) ?? [])
      })
    return () => {
      alive = false
    }
  }, [factoryId, loKey, tick])

  if (error) return <ListState kind="error" message={error} onRetry={() => setTick((t) => t + 1)} />
  if (!rows) return <ListState kind="loading" message="Đang tải mẫu nóng…" />

  const done = new Set(rows.map((r) => r.mau_so)).size
  const compare = [
    { label: "Po", nong: avg(rows.map((r) => r.ket_qua?.Po ?? null)), kn: avg(qcSamples?.po) },
    { label: "Mooney", nong: avg(rows.map((r) => r.ket_qua?.Mo ?? null)), kn: avg(qcSamples?.mooney) },
  ]

  return (
    <div className="space-y-3">
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="text-[13.5px] font-extrabold text-slate-800">Đã đo {done}/{SAMPLES_PER_LOT} mẫu</div>
        <table className="mt-2 w-full max-w-md text-[13px] tabular-nums">
          <thead>
            <tr className="text-left text-[12px] text-slate-500">
              <th className="py-1 font-semibold">Trung bình</th>
              <th className="py-1 text-right font-semibold">Mẫu nóng</th>
              <th className="py-1 text-right font-semibold">Kiểm nghiệm</th>
              <th className="py-1 text-right font-semibold">Chênh</th>
            </tr>
          </thead>
          <tbody>
            {compare.map((c) => (
              <tr key={c.label} className="border-t border-slate-100">
                <td className="py-1.5 font-semibold text-slate-700">{c.label}</td>
                <td className="py-1.5 text-right font-bold text-slate-800">{so(c.nong)}</td>
                <td className="py-1.5 text-right">{so(c.kn)}</td>
                <td className="py-1.5 text-right">{c.nong != null && c.kn != null ? `${c.nong > c.kn ? "+" : ""}${so(c.nong - c.kn)}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {SAMPLE_KIENS.map((k) => (
        <section key={k} className="rounded-2xl border border-slate-200 bg-white">
          <header className="border-b border-slate-100 px-4 py-2 text-[13px] font-extrabold text-slate-800">Kiện {k}</header>
          <div className="grid gap-2 p-3 sm:grid-cols-2 xl:grid-cols-4">
            {samplesOfKien(k, perKien).map((s) => {
              const hits = rows.filter((r) => r.mau_so === s.mau)
              return (
                <div key={s.mau} className={`rounded-xl border px-3 py-2 ${hits.length ? "border-emerald-200 bg-emerald-50/50" : "border-dashed border-slate-300"}`}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[13px] font-extrabold text-slate-800">Mẫu {s.mau}</span>
                    {s.tu && <span className="text-[11px] text-slate-500">bành {s.tu}–{s.den}</span>}
                  </div>
                  {hits.length === 0 && <div className="mt-1 text-[12px] text-slate-500">Chưa đo</div>}
                  {hits.map((r) => (
                    <a key={r.id} href={`/dashboard/process/measurements/${r.sheet_id}`} title="Mở phiếu đo nhanh" className="mt-1 block text-[12px] text-slate-600 hover:underline">
                      <span className="block text-[14px] font-bold tabular-nums text-slate-800">Po {so(r.ket_qua?.Po)} · Mo {so(r.ket_qua?.Mo)}</span>
                      {r.thung ? `Thùng ${r.thung}${r.thung_nguon === "du_kien" ? " (dự kiến)" : r.thung_nguon === "tay" ? " (sửa tay)" : ""}` : "Chưa có thùng"}
                      {r.ca_sx ? ` · ${r.ca_sx}` : ""}
                      {r.do_luc ? ` · ${GIO.format(new Date(r.do_luc))}` : ""}
                      {r.nguoi_do ? ` · ${r.nguoi_do}` : ""}
                    </a>
                  ))}
                </div>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
