"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Truck } from "lucide-react"
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts"
import { hasPermission } from "@/lib/auth"
import { supabase } from "@/lib/supabase"
import { toISODate } from "@/lib/dispatch-entry-rows"
import { buildDispatchAnalytics, type DispatchAnalyticsEntry, type DispatchFlatTrip } from "@/lib/dispatch-analytics"
import type { DiemGN } from "@/lib/dispatch-master"
import { ChartTooltip, formatCompact } from "@/lib/chart-theme"
import { WidgetCard, WidgetLoading, WidgetEmpty, getCurrentRanges, fetchAllPaged, TILE_PATTERN_OCEAN, type WidgetProps } from "./widget-shared"
import { AnimatedNumber } from "./animated-number"

type TripStat = {
  trips: number
  chuyen1: number
  chuyenTiep: number
  km: number
  totalKho: number
  quyKhoTb: number
}

function summarizeTrips(trips: DispatchFlatTrip[]): TripStat {
  const chuyen1 = trips.filter((t) => (Number(t.chuyen) || 1) === 1).length
  const chuyenTiep = trips.length - chuyen1
  const km = trips.reduce((s, t) => s + (t.totalKm || 0), 0)
  const totalKho = trips.reduce((s, t) => s + (t.totalKho || 0), 0)
  return {
    trips: trips.length,
    chuyen1,
    chuyenTiep,
    km,
    totalKho,
    quyKhoTb: trips.length > 0 ? totalKho / trips.length : 0,
  }
}

export function DispatchWidget({ factoryId, user }: WidgetProps) {
  const canView = hasPermission(user, "dispatch.view")
  const [loading, setLoading] = useState(true)
  const [yearTrips, setYearTrips] = useState<DispatchFlatTrip[]>([])
  const [monthTrips, setMonthTrips] = useState<DispatchFlatTrip[]>([])
  const [pickedChuyen, setPickedChuyen] = useState<number | "ALL">("ALL")

  useEffect(() => {
    if (!factoryId || !canView) {
      setLoading(false)
      return
    }
    let alive = true
    ;(async () => {
      try {
        const { monthStart } = getCurrentRanges()
        const [entries, deliveryPointsRes] = await Promise.all([
          fetchAllPaged<DispatchAnalyticsEntry>("dispatch_entries", "id,ngay,rows", (q) =>
            q.eq("factory_id", factoryId),
          ),
          supabase.from("dispatch_delivery_points").select("ma_lo,lat,lng,doi,phien_a,phien_b,phien_c,phien_d").eq("factory_id", factoryId),
        ])
        if (!alive) return

        const deliveryPoints = (deliveryPointsRes.data || []) as DiemGN[]
        const yearNow = new Date().getFullYear()
        const yearEntries = entries.filter((e) => toISODate(e.ngay).slice(0, 4) === String(yearNow))
        const monthEntries = yearEntries.filter((e) => toISODate(e.ngay) >= monthStart)

        setYearTrips(buildDispatchAnalytics(yearEntries, deliveryPoints).trips)
        setMonthTrips(buildDispatchAnalytics(monthEntries, deliveryPoints).trips)
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [factoryId, canView])

  const tripNumbers = useMemo(() => {
    const set = new Set<number>()
    for (const t of yearTrips) {
      const n = Math.max(1, Math.round(Number(t.chuyen) || 1))
      set.add(n)
    }
    return Array.from(set).sort((a, b) => a - b)
  }, [yearTrips])

  const effectiveChuyen: number | "ALL" =
    pickedChuyen === "ALL" || tripNumbers.includes(pickedChuyen) ? pickedChuyen : "ALL"

  const { thang, nam, dailyTrend } = useMemo(() => {
    const fYear =
      effectiveChuyen === "ALL"
        ? yearTrips
        : yearTrips.filter((t) => Math.max(1, Math.round(Number(t.chuyen) || 1)) === effectiveChuyen)
    const fMonth =
      effectiveChuyen === "ALL"
        ? monthTrips
        : monthTrips.filter((t) => Math.max(1, Math.round(Number(t.chuyen) || 1)) === effectiveChuyen)

    const byDay = new Map<string, { trips: number; kho: number }>()
    for (const t of fMonth) {
      const iso = toISODate(t.ngay)
      if (!iso) continue
      const cur = byDay.get(iso) || { trips: 0, kho: 0 }
      cur.trips += 1
      cur.kho += Number(t.totalKho || 0)
      byDay.set(iso, cur)
    }

    return {
      thang: summarizeTrips(fMonth),
      nam: summarizeTrips(fYear),
      dailyTrend: Array.from(byDay.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([iso, v]) => ({
          ngay: `${iso.slice(8, 10)}/${iso.slice(5, 7)}`,
          trips: v.trips,
          kho: Math.round(v.kho),
        })),
    }
  }, [yearTrips, monthTrips, effectiveChuyen])

  if (!canView) return null

  return (
    <WidgetCard
      title="Điều xe"
      subtitle="Số chuyến, quãng đường & quy khô trung bình mỗi chuyến"
      theme="ocean"
      icon={Truck}
      action={
        <Link href="/dashboard/dispatch" className="text-xs font-semibold text-white/90 hover:text-white">
          Xem tất cả →
        </Link>
      }
    >
      {loading ? (
        <WidgetLoading />
      ) : yearTrips.length === 0 ? (
        <WidgetEmpty />
      ) : (
        <div className="space-y-4">
          {/* Quick-select trip number chips */}
          {tripNumbers.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-400 mr-0.5">Số chuyến:</span>
              <button
                type="button"
                onClick={() => setPickedChuyen("ALL")}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                  effectiveChuyen === "ALL"
                    ? "bg-[#1b5590] text-white shadow-xs"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                Tất cả
              </button>
              {tripNumbers.map((num) => (
                <button
                  key={num}
                  type="button"
                  onClick={() => setPickedChuyen(num)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    effectiveChuyen === num
                      ? "border-[#1b5590] bg-[#e3f0fb] text-[#144171]"
                      : "border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:bg-blue-50/50"
                  }`}
                >
                  Chuyến {num}
                </button>
              ))}
            </div>
          )}

          {/* Month & Year stat cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {[
              { label: `Tháng này${effectiveChuyen !== "ALL" ? ` · Chuyến ${effectiveChuyen}` : ""}`, stat: thang },
              { label: `Năm nay${effectiveChuyen !== "ALL" ? ` · Chuyến ${effectiveChuyen}` : ""}`, stat: nam },
            ].map(({ label, stat }) => (
              <div key={label} className={`rounded-xl border border-slate-100 p-4 ${TILE_PATTERN_OCEAN}`}>
                <div className="text-xs font-bold text-slate-500 mb-3">{label}</div>
                <div className="grid grid-cols-2 gap-3">
                  {effectiveChuyen === "ALL" ? (
                    <>
                      <div>
                        <div className="text-[11px] text-slate-400">Chuyến 1</div>
                        <div className="text-lg font-extrabold text-slate-800"><AnimatedNumber value={stat.chuyen1} format={formatCompact} /></div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-400">Chuyến 2+</div>
                        <div className="text-lg font-extrabold text-slate-800"><AnimatedNumber value={stat.chuyenTiep} format={formatCompact} /></div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <div className="text-[11px] text-slate-400">Tổng lượt chuyến {effectiveChuyen}</div>
                        <div className="text-lg font-extrabold text-slate-800"><AnimatedNumber value={stat.trips} format={formatCompact} /></div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-400">Tổng quy khô</div>
                        <div className="text-lg font-extrabold text-slate-800"><AnimatedNumber value={Math.round(stat.totalKho)} format={(v) => `${formatCompact(v)} kg`} /></div>
                      </div>
                    </>
                  )}
                  <div>
                    <div className="text-[11px] text-slate-400">Số km</div>
                    <div className="text-lg font-extrabold text-slate-800"><AnimatedNumber value={stat.km} format={(v) => `${formatCompact(v)} km`} /></div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">Quy khô TB/chuyến</div>
                    <div className="text-lg font-extrabold text-slate-800"><AnimatedNumber value={stat.quyKhoTb} format={(v) => `${formatCompact(Math.round(v))} kg`} /></div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Daily trend AreaChart */}
          {dailyTrend.length > 0 && (
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={dailyTrend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="dispatchKhoGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#1b5590" stopOpacity={0.28} />
                      <stop offset="100%" stopColor="#1b5590" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="dispatchTripsGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#0891b2" stopOpacity={0.25} />
                      <stop offset="100%" stopColor="#0891b2" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" strokeOpacity={0.7} vertical={false} />
                  <XAxis dataKey="ngay" tick={{ fontSize: 10, fill: "#64748b" }} axisLine={false} tickLine={false} />
                  <YAxis yAxisId="left" tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={28} />
                  <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={48} />
                  <Tooltip content={<ChartTooltip />} />
                  <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />
                  <Area
                    yAxisId="right"
                    type="monotone"
                    dataKey="kho"
                    name="Quy khô (kg)"
                    stroke="#1b5590"
                    strokeWidth={2.3}
                    fill="url(#dispatchKhoGrad)"
                    dot={{ r: 2.5, fill: "#fff", stroke: "#1b5590", strokeWidth: 2 }}
                    activeDot={{ r: 4.5 }}
                  />
                  <Area
                    yAxisId="left"
                    type="monotone"
                    dataKey="trips"
                    name="Số chuyến"
                    stroke="#0891b2"
                    strokeWidth={2}
                    strokeDasharray="4 3"
                    fill="url(#dispatchTripsGrad)"
                    dot={{ r: 2, fill: "#fff", stroke: "#0891b2", strokeWidth: 1.8 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}
    </WidgetCard>
  )
}
