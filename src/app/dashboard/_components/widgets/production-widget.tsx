"use client"

import { useEffect, useMemo, useState } from "react"
import { Droplet } from "lucide-react"
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts"
import { hasPermission } from "@/lib/auth"
import { ChartTooltip, formatKg } from "@/lib/chart-theme"
import {
  WidgetCard,
  WidgetLoading,
  WidgetEmpty,
  getCurrentRanges,
  getRawStockBreakdown,
  getYearProductionRows,
  prodRowKho,
  prodRowOrigin,
  emptyOriginBreakdown,
  addOriginValue,
  OriginBreakdownPills,
  ORIGIN_GROUPS,
  ORIGIN_STYLE,
  TILE_PATTERN_FOREST,
  type OriginBreakdown,
  type OriginGroup,
  type WidgetProps,
} from "./widget-shared"
import { AnimatedNumber } from "./animated-number"

type DailyOriginPoint = { ngay: string; NT: number; TM: number; GC: number }

export function ProductionWidget({ factoryId, user }: WidgetProps) {
  const canView = hasPermission(user, "output.view")
  const canViewStorage = hasPermission(user, "storage.view")
  const [loading, setLoading] = useState(true)
  const [tonKho, setTonKho] = useState<OriginBreakdown | null>(null)
  const [thangKho, setThangKho] = useState<OriginBreakdown>(emptyOriginBreakdown())
  const [namKho, setNamKho] = useState<OriginBreakdown>(emptyOriginBreakdown())
  const [chartData, setChartData] = useState<DailyOriginPoint[]>([])
  const [pickedOrigin, setPickedOrigin] = useState<"ALL" | OriginGroup>("ALL")

  useEffect(() => {
    if (!factoryId || !canView) {
      setLoading(false)
      return
    }
    let alive = true
    ;(async () => {
      try {
        const { monthStart } = getCurrentRanges()
        const jobs: Promise<void>[] = []

        jobs.push(
          (async () => {
            const rows = await getYearProductionRows(factoryId)
            const tAcc = emptyOriginBreakdown()
            const nAcc = emptyOriginBreakdown()
            const byDay: Record<string, { NT: number; TM: number; GC: number }> = {}
            for (const r of rows) {
              const v = prodRowKho(r)
              if (v <= 0) continue
              const origin = prodRowOrigin(r)
              addOriginValue(nAcc, origin, v)
              if (r.ngay >= monthStart) {
                addOriginValue(tAcc, origin, v)
                if (!byDay[r.ngay]) byDay[r.ngay] = { NT: 0, TM: 0, GC: 0 }
                byDay[r.ngay][origin] += v
              }
            }
            if (alive) {
              setThangKho(tAcc)
              setNamKho(nAcc)
              setChartData(
                Object.entries(byDay)
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([ngay, vals]) => ({
                    ngay: `${ngay.slice(8, 10)}/${ngay.slice(5, 7)}`,
                    NT: Math.round(vals.NT),
                    TM: Math.round(vals.TM),
                    GC: Math.round(vals.GC),
                  })),
              )
            }
          })(),
        )

        if (canViewStorage) {
          jobs.push(
            (async () => {
              const kho = await getRawStockBreakdown(factoryId)
              if (alive) setTonKho(kho)
            })(),
          )
        }

        await Promise.allSettled(jobs)
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [factoryId, canView, canViewStorage])

  const availableOrigins = useMemo(() => {
    return ORIGIN_GROUPS.filter(
      (k) =>
        (k === "NT" && (namKho.nt > 0 || (tonKho?.nt || 0) > 0)) ||
        (k === "TM" && (namKho.tm > 0 || (tonKho?.tm || 0) > 0)) ||
        (k === "GC" && (namKho.gc > 0 || (tonKho?.gc || 0) > 0)),
    )
  }, [namKho, tonKho])

  const effectiveOrigin: "ALL" | OriginGroup =
    pickedOrigin === "ALL" || availableOrigins.includes(pickedOrigin) ? pickedOrigin : "ALL"

  const pickVal = (b: OriginBreakdown | null): number => {
    if (!b) return 0
    if (effectiveOrigin === "NT") return b.nt
    if (effectiveOrigin === "TM") return b.tm
    if (effectiveOrigin === "GC") return b.gc
    return b.total
  }

  const chartOrigins = useMemo(() => {
    const base = effectiveOrigin === "ALL" ? ORIGIN_GROUPS : [effectiveOrigin]
    return base.filter((k) => chartData.some((d) => d[k] > 0))
  }, [chartData, effectiveOrigin])

  if (!canView) return null

  return (
    <WidgetCard
      title="Sản lượng"
      subtitle="Nguyên liệu tồn kho & xu hướng sản lượng khô theo ngày trong tháng"
      theme="forest"
      icon={Droplet}
      action={
        availableOrigins.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPickedOrigin("ALL")}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-all ${
                effectiveOrigin === "ALL"
                  ? "bg-white text-[#1c3a32] shadow-xs"
                  : "bg-white/15 text-white hover:bg-white/25"
              }`}
            >
              Tất cả
            </button>
            {availableOrigins.map((origin) => (
              <button
                key={origin}
                type="button"
                onClick={() => setPickedOrigin(origin)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-all ${
                  effectiveOrigin === origin
                    ? "bg-white text-[#1c3a32] shadow-xs"
                    : "bg-white/15 text-white hover:bg-white/25"
                }`}
              >
                {origin}
              </button>
            ))}
          </div>
        ) : undefined
      }
    >
      {loading ? (
        <WidgetLoading />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {canViewStorage && (
              <div className={`bg-blue-50 rounded-xl p-3 ${TILE_PATTERN_FOREST}`}>
                <div className="text-xs font-semibold text-blue-600 mb-1">
                  Tồn kho NL hiện tại {effectiveOrigin !== "ALL" ? `· ${effectiveOrigin}` : ""}
                </div>
                <div className="text-lg font-extrabold text-blue-800">
                  {tonKho == null ? "—" : <AnimatedNumber value={pickVal(tonKho)} format={formatKg} />}
                </div>
                {effectiveOrigin === "ALL" && <OriginBreakdownPills data={tonKho} />}
              </div>
            )}
            <div className={`bg-amber-50 rounded-xl p-3 ${TILE_PATTERN_FOREST}`}>
              <div className="text-xs font-semibold text-amber-600 mb-1">
                Khô tháng này {effectiveOrigin !== "ALL" ? `· ${effectiveOrigin}` : ""}
              </div>
              <div className="text-lg font-extrabold text-amber-800">
                <AnimatedNumber value={pickVal(thangKho)} format={formatKg} />
              </div>
              {effectiveOrigin === "ALL" && <OriginBreakdownPills data={thangKho} />}
            </div>
            <div className={`bg-emerald-50 rounded-xl p-3 ${TILE_PATTERN_FOREST}`}>
              <div className="text-xs font-semibold text-emerald-600 mb-1">
                Lũy kế năm {effectiveOrigin !== "ALL" ? `· ${effectiveOrigin}` : ""}
              </div>
              <div className="text-lg font-extrabold text-emerald-800">
                <AnimatedNumber value={pickVal(namKho)} format={formatKg} />
              </div>
              {effectiveOrigin === "ALL" && <OriginBreakdownPills data={namKho} />}
            </div>
          </div>

          <div className="h-64">
            {chartData.length === 0 || chartOrigins.length === 0 ? (
              <WidgetEmpty label={effectiveOrigin === "ALL" ? "Chưa có dữ liệu" : `Chưa có dữ liệu ${effectiveOrigin} trong tháng`} />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    {ORIGIN_GROUPS.map((origin) => (
                      <linearGradient key={origin} id={`prodGrad_${origin}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={ORIGIN_STYLE[origin].color} stopOpacity={0.32} />
                        <stop offset="100%" stopColor={ORIGIN_STYLE[origin].color} stopOpacity={0.02} />
                      </linearGradient>
                    ))}
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" strokeOpacity={0.7} vertical={false} />
                  <XAxis dataKey="ngay" tick={{ fontSize: 10, fill: "#64748b" }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={48} />
                  <Tooltip content={<ChartTooltip />} />
                  {chartOrigins.length > 1 && <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />}
                  {chartOrigins.map((origin) => (
                    <Area
                      key={origin}
                      type="monotone"
                      dataKey={origin}
                      name={`${origin} (kg)`}
                      stroke={ORIGIN_STYLE[origin].color}
                      strokeWidth={2.5}
                      fill={`url(#prodGrad_${origin})`}
                      dot={{ r: 3, fill: "#fff", stroke: ORIGIN_STYLE[origin].color, strokeWidth: 2 }}
                      activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }}
                      animationDuration={900}
                      animationEasing="ease-out"
                    />
                  ))}
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      )}
    </WidgetCard>
  )
}
