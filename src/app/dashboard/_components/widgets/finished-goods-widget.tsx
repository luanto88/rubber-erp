"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Package } from "lucide-react"
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts"
import { hasPermission } from "@/lib/auth"
import { normalizeLotStatus } from "@/app/dashboard/product/shared"
import { makeNguonResolver, suffixOfMaLo } from "@/lib/lot-source"
import { STATUS_COLORS, ChartTooltip, formatKg } from "@/lib/chart-theme"
import {
  WidgetCard,
  WidgetLoading,
  WidgetEmpty,
  getCurrentRanges,
  getFactorySuffixes,
  getFinishedGoodsStockSummary,
  getYearFinishedGoodsTxRows,
  emptyOriginBreakdown,
  addOriginValue,
  originFromNguonLabel,
  OriginBreakdownPills,
  ORIGIN_GROUPS,
  ORIGIN_STYLE,
  type DashboardLotRow,
  type OriginBreakdown,
  type OriginGroup,
  type WidgetProps,
} from "./widget-shared"
import { AnimatedNumber } from "./animated-number"

const CA_LABELS: Record<string, string> = { A: "Ca A", B: "Ca B", C: "Ca C" }

function formatCsrTitle(raw: string) {
  const v = (raw || "").trim()
  if (!v) return "—"
  return /^(CSR|SVR)/i.test(v) ? v : `CSR${v}`
}

type TaggedLot = DashboardLotRow & { origin: OriginGroup }
type TaggedStockRow = { key: string; loai_csr: string; nguon: OriginGroup; loai_banh: number; boc: string; tong_kg: number }
type CaOriginEntry = { ca: string; kg: number; origin: OriginGroup }

export function FinishedGoodsWidget({ factoryId, user }: WidgetProps) {
  const canView = hasPermission(user, "product.view")
  const [loading, setLoading] = useState(true)
  const [pickedOrigin, setPickedOrigin] = useState<"ALL" | OriginGroup>("ALL")

  const [allStockRows, setAllStockRows] = useState<TaggedStockRow[]>([])
  const [allLots, setAllLots] = useState<TaggedLot[]>([])
  const [dailyChart, setDailyChart] = useState<{ ngay: string; NT: number; TM: number; GC: number }[]>([])
  const [caEntries, setCaEntries] = useState<CaOriginEntry[]>([])
  const [thangKg, setThangKg] = useState<OriginBreakdown>(emptyOriginBreakdown())
  const [namKg, setNamKg] = useState<OriginBreakdown>(emptyOriginBreakdown())

  useEffect(() => {
    if (!factoryId || !canView) {
      setLoading(false)
      return
    }
    let alive = true
    ;(async () => {
      try {
        const { monthStart } = getCurrentRanges()
        const [summary, txRows, suffixes] = await Promise.all([
          getFinishedGoodsStockSummary(factoryId),
          getYearFinishedGoodsTxRows(factoryId),
          getFactorySuffixes(factoryId),
        ])
        if (!alive) return

        const resolveNguon = makeNguonResolver(suffixes)

        setAllStockRows(summary.breakdownRows)
        setAllLots(
          summary.lots.map((l) => ({
            ...l,
            origin: originFromNguonLabel(resolveNguon((l.suffix || suffixOfMaLo(l.ma_lo) || "").trim())),
          })),
        )

        const byDay: Record<string, { NT: number; TM: number; GC: number }> = {}
        const byCaOrigin = new Map<string, CaOriginEntry>()
        const tAcc = emptyOriginBreakdown()
        const nAcc = emptyOriginBreakdown()

        for (const tx of txRows) {
          const kg = Number(tx.so_kg || 0)
          if (kg <= 0) continue
          const lotRef = Array.isArray(tx.lots) ? tx.lots[0] : tx.lots
          const suffix = (lotRef?.suffix || suffixOfMaLo(lotRef?.ma_lo) || "").trim()
          const origin = originFromNguonLabel(resolveNguon(suffix))
          addOriginValue(nAcc, origin, kg)
          if (tx.ngay_nhap && tx.ngay_nhap >= monthStart) {
            addOriginValue(tAcc, origin, kg)
            if (!byDay[tx.ngay_nhap]) byDay[tx.ngay_nhap] = { NT: 0, TM: 0, GC: 0 }
            byDay[tx.ngay_nhap][origin] += kg
            const ca = tx.ca || "?"
            const key = `${ca}|${origin}`
            const cur = byCaOrigin.get(key) || { ca, origin, kg: 0 }
            cur.kg += kg
            byCaOrigin.set(key, cur)
          }
        }

        setThangKg(tAcc)
        setNamKg(nAcc)
        setDailyChart(
          Object.entries(byDay)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([ngay, v]) => ({
              ngay: `${ngay.slice(8, 10)}/${ngay.slice(5, 7)}`,
              NT: Math.round(v.NT),
              TM: Math.round(v.TM),
              GC: Math.round(v.GC),
            })),
        )
        setCaEntries(Array.from(byCaOrigin.values()))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [factoryId, canView])

  const availableOrigins = useMemo(() => {
    return ORIGIN_GROUPS.filter(
      (o) =>
        (o === "NT" && namKg.nt > 0) ||
        (o === "TM" && namKg.tm > 0) ||
        (o === "GC" && namKg.gc > 0) ||
        allStockRows.some((r) => r.nguon === o),
    )
  }, [namKg, allStockRows])

  const effectiveOrigin: "ALL" | OriginGroup =
    pickedOrigin === "ALL" || availableOrigins.includes(pickedOrigin) ? pickedOrigin : "ALL"

  const pickVal = (b: OriginBreakdown) => {
    if (effectiveOrigin === "NT") return b.nt
    if (effectiveOrigin === "TM") return b.tm
    if (effectiveOrigin === "GC") return b.gc
    return b.total
  }

  const caStats = useMemo(() => {
    const map = new Map<string, number>()
    for (const e of caEntries) {
      if (effectiveOrigin !== "ALL" && e.origin !== effectiveOrigin) continue
      map.set(e.ca, (map.get(e.ca) || 0) + e.kg)
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([ca, kg]) => ({ ca, kg }))
  }, [caEntries, effectiveOrigin])

  const tonKhoBreakdown = useMemo(() => {
    const list = effectiveOrigin === "ALL" ? allStockRows : allStockRows.filter((r) => r.nguon === effectiveOrigin)
    return list.slice(0, 8)
  }, [allStockRows, effectiveOrigin])

  const recentLots = useMemo(() => {
    const list = effectiveOrigin === "ALL" ? allLots : allLots.filter((l) => l.origin === effectiveOrigin)
    return [...list]
      .filter((l) => l.ngay_sx)
      .sort((a, b) => (b.ngay_sx || "").localeCompare(a.ngay_sx || ""))
      .slice(0, 5)
  }, [allLots, effectiveOrigin])

  const chartOrigins = useMemo(() => {
    const base = effectiveOrigin === "ALL" ? ORIGIN_GROUPS : [effectiveOrigin]
    return base.filter((k) => dailyChart.some((d) => d[k] > 0))
  }, [dailyChart, effectiveOrigin])

  if (!canView) return null

  return (
    <WidgetCard
      title="Thành phẩm"
      subtitle="Sản lượng theo ngày/ca, tồn kho theo quy cách & lô gần đây"
      action={
        <div className="flex flex-wrap items-center gap-2">
          {availableOrigins.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[11px] font-semibold text-slate-400 mr-0.5">Nguồn gốc:</span>
              <button
                type="button"
                onClick={() => setPickedOrigin("ALL")}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                  effectiveOrigin === "ALL"
                    ? "bg-slate-800 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                Tất cả
              </button>
              {availableOrigins.map((origin) => (
                <button
                  key={origin}
                  type="button"
                  onClick={() => setPickedOrigin(origin)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    effectiveOrigin === origin
                      ? `${ORIGIN_STYLE[origin].chipActive} border-transparent`
                      : `${ORIGIN_STYLE[origin].badge} hover:opacity-80`
                  }`}
                >
                  {origin}
                </button>
              ))}
            </div>
          )}
          <Link href="/dashboard/product" className="text-xs font-semibold text-emerald-600 hover:text-emerald-700 whitespace-nowrap">
            Xem tất cả →
          </Link>
        </div>
      }
    >
      {loading ? (
        <WidgetLoading />
      ) : (
        <div className="space-y-5">
          {/* KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-emerald-50 rounded-xl p-3">
              <div className="text-xs font-semibold text-emerald-600 mb-1">
                Sản lượng tháng này {effectiveOrigin !== "ALL" ? `· ${effectiveOrigin}` : ""}
              </div>
              <div className="text-lg font-extrabold text-emerald-800">
                <AnimatedNumber value={pickVal(thangKg)} format={formatKg} />
              </div>
              {effectiveOrigin === "ALL" && <OriginBreakdownPills data={thangKg} />}
            </div>
            <div className="bg-blue-50 rounded-xl p-3">
              <div className="text-xs font-semibold text-blue-600 mb-1">
                Lũy kế năm {effectiveOrigin !== "ALL" ? `· ${effectiveOrigin}` : ""}
              </div>
              <div className="text-lg font-extrabold text-blue-800">
                <AnimatedNumber value={pickVal(namKg)} format={formatKg} />
              </div>
              {effectiveOrigin === "ALL" && <OriginBreakdownPills data={namKg} />}
            </div>
            {caStats.map((c) => (
              <div key={c.ca} className="bg-slate-50 rounded-xl p-3">
                <div className="text-xs font-semibold text-slate-500 mb-1">{CA_LABELS[c.ca] || `Ca ${c.ca}`} (tháng)</div>
                <div className="text-lg font-extrabold text-slate-700">
                  <AnimatedNumber value={c.kg} format={formatKg} />
                </div>
              </div>
            ))}
          </div>

          {/* Smooth AreaChart sản lượng thành phẩm theo ngày trong tháng */}
          <div>
            <h3 className="text-sm font-bold text-slate-600 mb-2">
              Sản lượng thành phẩm theo ngày trong tháng
              {effectiveOrigin !== "ALL" ? ` · ${effectiveOrigin}` : ""}
            </h3>
            <div className="h-60">
              {dailyChart.length === 0 || chartOrigins.length === 0 ? (
                <WidgetEmpty label={effectiveOrigin === "ALL" ? "Chưa có dữ liệu" : `Chưa có dữ liệu ${effectiveOrigin}`} />
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={dailyChart} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                    <defs>
                      {ORIGIN_GROUPS.map((origin) => (
                        <linearGradient key={origin} id={`fgGrad_${origin}`} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={ORIGIN_STYLE[origin].color} stopOpacity={0.3} />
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
                        fill={`url(#fgGrad_${origin})`}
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

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div>
              <h3 className="text-sm font-bold text-slate-600 mb-2">Tồn kho theo CSR × Nguồn × Bành × Bọc</h3>
              {tonKhoBreakdown.length === 0 ? (
                <WidgetEmpty />
              ) : (
                <div className="space-y-1.5">
                  {tonKhoBreakdown.map((r) => (
                    <div key={r.key} className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 text-sm">
                      <span className="font-semibold text-slate-700 flex items-center gap-1.5 min-w-0 truncate">
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] font-extrabold shrink-0 ${ORIGIN_STYLE[r.nguon].badge}`}>
                          {r.nguon}
                        </span>
                        <span className="truncate">
                          {formatCsrTitle(r.loai_csr)} · {r.loai_banh} · {r.boc}
                        </span>
                      </span>
                      <span className="font-bold text-slate-800 shrink-0">{formatKg(r.tong_kg)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-600 mb-2">Lô gần đây</h3>
              {recentLots.length === 0 ? (
                <WidgetEmpty />
              ) : (
                <div className="space-y-1.5">
                  {recentLots.map((lot, i) => (
                    <div key={lot.id || i} className="flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-slate-50 transition-colors">
                      <div className="w-8 h-8 bg-emerald-50 rounded-lg flex items-center justify-center flex-shrink-0">
                        <Package size={14} className="text-emerald-600" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-bold text-slate-700 truncate">{lot.ma_lo}</div>
                        <div className="text-[10px] text-slate-400">
                          {lot.ngay_sx ? new Date(lot.ngay_sx).toLocaleDateString("vi-VN") : "—"} · {lot.loai_csr}
                        </div>
                      </div>
                      <span
                        className="px-2 py-0.5 rounded-full text-[10px] font-bold"
                        style={{
                          backgroundColor: `${STATUS_COLORS[normalizeLotStatus(lot.trang_thai)]}1a`,
                          color: STATUS_COLORS[normalizeLotStatus(lot.trang_thai)],
                        }}
                      >
                        {normalizeLotStatus(lot.trang_thai)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </WidgetCard>
  )
}
