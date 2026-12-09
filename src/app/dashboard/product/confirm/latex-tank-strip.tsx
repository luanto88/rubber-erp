"use client"

import { useCallback, useEffect, useState } from "react"
import { CheckCircle2, Droplets } from "lucide-react"
import { supabase } from "@/lib/supabase"
import { hasPermission, type SessionUser } from "@/lib/auth"
import { STORAGE_STATUS_IN_PRODUCTION } from "@/lib/storage-status"
import { loadLatexTankProgress, markLatexTankDone, promoteReadyLatexTanks } from "@/lib/latex/tanks-client"

type TankProgress = {
  tankId: string
  nganId: string
  maHo: string
  csr: string | null
  tongKho: number
  duKien: number
  daQuet: number
  realKg: number
}

const fmtTon = (kg: number) => (kg / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 2 })

/** Hub màn quét: hồ Mủ nước đang sản xuất — kiện đã quét / dự kiến, nút "Đã sản xuất" khi TP ≥ 90%. */
export function LatexTankStrip({ factoryId, user }: { factoryId: string; user: SessionUser | null }) {
  const [items, setItems] = useState<TankProgress[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const canDone = user?.role === "admin" || hasPermission(user, "product.confirm_scan") || hasPermission(user, "storage.edit")

  const load = useCallback(async () => {
    await promoteReadyLatexTanks(factoryId)
    const { data: tanks, error: tErr } = await supabase
      .from("latex_tanks")
      .select("id,ngan_id,ma_ho,csr_du_kien,ngans!inner(trang_thai,tong_kho)")
      .eq("factory_id", factoryId)
      .eq("ngans.trang_thai", STORAGE_STATUS_IN_PRODUCTION)
    if (tErr) { setItems([]); return }
    const rows = (tanks || []) as unknown as { id: string; ngan_id: string; ma_ho: string; csr_du_kien: string | null; ngans: { tong_kho: number | null } }[]
    const out = await Promise.all(rows.map(async (t) => {
      const p = await loadLatexTankProgress(t.ngan_id)
      return {
        tankId: t.id, nganId: t.ngan_id, maHo: t.ma_ho, csr: t.csr_du_kien, tongKho: Number(t.ngans?.tong_kho || 0),
        duKien: p?.duKien ?? 0, daQuet: p?.daQuet ?? 0, realKg: p?.realKg ?? 0,
      }
    }))
    setItems(out.sort((a, b) => a.maHo.localeCompare(b.maHo)))
  }, [factoryId])

  useEffect(() => {
    void load()
    const t = window.setInterval(() => void load(), 60_000)
    return () => window.clearInterval(t)
  }, [load])

  if (items.length === 0) return null

  const markDone = async (it: TankProgress) => {
    setBusyId(it.tankId)
    setError(null)
    try {
      await markLatexTankDone(it.tankId)
      await load()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-2">
      {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>}
      {items.map((it) => {
        const pct = it.tongKho > 0 ? Math.min(100, (it.realKg / it.tongKho) * 100) : 0
        const ready = it.tongKho > 0 && it.realKg >= 0.9 * it.tongKho
        return (
          <div key={it.tankId} className="flex items-center gap-3 rounded-2xl border border-sky-200 bg-sky-50 px-3 py-2.5">
            <Droplets size={18} className="shrink-0 text-sky-600" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <span className="font-black text-slate-800">{it.maHo}</span>
                {it.csr && <span className="text-xs font-semibold text-slate-500">{it.csr}</span>}
                <span className="text-xs text-slate-600">
                  {it.duKien > 0 ? `${it.daQuet}/${it.duKien} kiện · ` : ""}{fmtTon(it.realKg)}/{fmtTon(it.tongKho)} t
                </span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white">
                <div className={`h-1.5 rounded-full ${ready ? "bg-emerald-500" : "bg-sky-500"}`} style={{ width: `${pct}%` }} />
              </div>
            </div>
            {ready && canDone && (
              <button
                type="button"
                disabled={busyId === it.tankId}
                onClick={() => void markDone(it)}
                className="flex shrink-0 items-center gap-1 rounded-xl bg-brand-600 px-3 py-2 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-60"
              >
                <CheckCircle2 size={14} /> {busyId === it.tankId ? "..." : "Đã sản xuất"}
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}
