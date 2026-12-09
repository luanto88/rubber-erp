"use client"

import { useEffect, useState } from "react"
import { Droplet } from "lucide-react"
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from "recharts"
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
  ORIGIN_STYLE,
  TILE_PATTERN_FOREST,
  type OriginBreakdown,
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
                    ngay: ngay.slice(8, 10),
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

  if (!canView) return null

  const activeOrigins = (["NT", "TM", "GC"] as const).filter((k) =>
    chartData.some((d) => d[k] > 0),
  )

  return (
    <WidgetCard
      title="Sản lượng"
      subtitle="Nguyên liệu tồn kho & sản lượng khô theo ngày trong tháng (tách NT / TM / GC)"
      theme="forest"
      icon={Droplet}
    >
      {loading ? (
        <WidgetLoading />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {canViewStorage && (
              <div className={`bg-blue-50 rounded-xl p-3 ${TILE_PATTERN_FOREST}`}>
                <div className="text-xs font-semibold text-blue-600 mb-1">Tồn kho NL hiện tại</div>
                <div className="text-lg font-extrabold text-blue-800">
                  {tonKho == null ? "—" : <AnimatedNumber value={tonKho.total} format={formatKg} />}
                </div>
                <OriginBreakdownPills data={tonKho} />
              </div>
            )}
            <div className={`bg-amber-50 rounded-xl p-3 ${TILE_PATTERN_FOREST}`}>
              <div className="text-xs font-semibold text-amber-600 mb-1">Khô tháng này</div>
              <div className="text-lg font-extrabold text-amber-800">
                <AnimatedNumber value={thangKho.total} format={formatKg} />
              </div>
              <OriginBreakdownPills data={thangKho} />
            </div>
            <div className={`bg-emerald-50 rounded-xl p-3 ${TILE_PATTERN_FOREST}`}>
              <div className="text-xs font-semibold text-emerald-600 mb-1">Lũy kế năm</div>
              <div className="text-lg font-extrabold text-emerald-800">
                <AnimatedNumber value={namKho.total} format={formatKg} />
              </div>
              <OriginBreakdownPills data={namKho} />
            </div>
          </div>
          <div className="h-56">
            {chartData.length === 0 ? (
              <WidgetEmpty />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                  <XAxis dataKey="ngay" tick={{ fontSize: 10, fill: "#64748b" }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={44} />
                  <Tooltip content={<ChartTooltip />} />
                  {activeOrigins.length > 1 && <Legend wrapperStyle={{ fontSize: 11 }} />}
                  {activeOrigins.map((origin, idx) => (
                    <Bar
                      key={origin}
                      dataKey={origin}
                      stackId="origin"
                      name={`${origin} (kg)`}
                      fill={ORIGIN_STYLE[origin].color}
                      radius={idx === activeOrigins.length - 1 ? [6, 6, 0, 0] : [0, 0, 0, 0]}
                      maxBarSize={28}
                      animationDuration={900}
                      animationEasing="ease-out"
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      )}
    </WidgetCard>
  )
}
