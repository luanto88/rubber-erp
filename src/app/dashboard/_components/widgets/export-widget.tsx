"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { FileOutput } from "lucide-react"
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from "recharts"
import { hasPermission } from "@/lib/auth"
import { CHART_PALETTE, ChartTooltip, formatCompact } from "@/lib/chart-theme"
import {
  WidgetCard,
  WidgetLoading,
  WidgetEmpty,
  getCurrentRanges,
  getRecentExportOrdersWithCustomers,
  type ExportCustomerLiteRow,
  type ExportOrderLiteRow,
  type WidgetProps,
} from "./widget-shared"
import { AnimatedNumber } from "./animated-number"
import { calcOrderKg, type LotSpecInfo } from "@/lib/export-order-specs"
import { normalizeLotCode } from "@/app/dashboard/product/shared"

export function ExportWidget({ factoryId, user }: WidgetProps) {
  const canView = hasPermission(user, "export.view")
  const [loading, setLoading] = useState(true)
  const [orders, setOrders] = useState<ExportOrderLiteRow[]>([])
  const [customers, setCustomers] = useState<ExportCustomerLiteRow[]>([])
  const [lotSpecs, setLotSpecs] = useState<LotSpecInfo[]>([])
  const [pickedCustomerId, setPickedCustomerId] = useState<string>("ALL")

  useEffect(() => {
    if (!factoryId || !canView) {
      setLoading(false)
      return
    }
    let alive = true
    ;(async () => {
      try {
        const bundle = await getRecentExportOrdersWithCustomers(factoryId)
        if (!alive) return
        setOrders(bundle.orders)
        setCustomers(bundle.customers)
        setLotSpecs(bundle.lotSpecs || [])
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [factoryId, canView])

  const lotById = useMemo(() => new Map(lotSpecs.map((l) => [l.id, l] as const)), [lotSpecs])
  const lotByCode = useMemo(() => {
    const m = new Map<string, LotSpecInfo>()
    for (const l of lotSpecs) if (l.ma_lo) m.set(normalizeLotCode(l.ma_lo), l)
    return m
  }, [lotSpecs])

  const customerMap = useMemo(() => {
    return new Map(customers.map((c) => [c.id, c]))
  }, [customers])

  const customerOptions = useMemo(() => {
    const map = new Map<string, { id: string; code: string; banh: number }>()
    for (const o of orders) {
      const cid = o.customer_id || "unknown"
      const c = o.customer_id ? customerMap.get(o.customer_id) : undefined
      const code = c?.ma_kh || c?.ten_kh_en || "Khác"
      const cur = map.get(cid) || { id: cid, code, banh: 0 }
      cur.banh += Number(o.tong_banh || 0)
      map.set(cid, cur)
    }
    return Array.from(map.values()).sort((a, b) => b.banh - a.banh)
  }, [orders, customerMap])

  const effectiveCustomerId =
    pickedCustomerId === "ALL" || customerOptions.some((c) => c.id === pickedCustomerId)
      ? pickedCustomerId
      : "ALL"

  const { monthlyData, topThang, topNam, summary } = useMemo(() => {
    const { monthStart } = getCurrentRanges()
    const now = new Date()
    const yearStart = `${now.getFullYear()}-01-01`
    const monthMap: Record<string, { orders: number; banh: number }> = {}
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`
      monthMap[key] = { orders: 0, banh: 0 }
    }

    const byCustomerThang: Record<string, number> = {}
    const byCustomerNam: Record<string, number> = {}
    let totalOrders = 0
    let totalBanh = 0
    let totalKg = 0

    for (const o of orders) {
      if (!o.ngay) continue
      const cid = o.customer_id || "unknown"
      const banh = Number(o.tong_banh || 0)

      if (o.ngay >= yearStart) byCustomerNam[cid] = (byCustomerNam[cid] || 0) + banh
      if (o.ngay >= monthStart) byCustomerThang[cid] = (byCustomerThang[cid] || 0) + banh

      if (effectiveCustomerId !== "ALL" && cid !== effectiveCustomerId) continue

      totalOrders++
      totalBanh += banh
      totalKg += calcOrderKg(o, { lotById, canonicalLotByCode: lotByCode })

      const mKey = o.ngay.slice(0, 7)
      if (monthMap[mKey]) {
        monthMap[mKey].orders++
        monthMap[mKey].banh += banh
      }
    }

    const nameOf = (id: string) => {
      const c = customerMap.get(id)
      return c ? c.ma_kh || c.ten_kh_en || "—" : "Khác"
    }

    const toTop = (m: Record<string, number>) =>
      Object.entries(m)
        .map(([id, banh]) => ({ id, name: nameOf(id), banh }))
        .sort((a, b) => b.banh - a.banh)
        .slice(0, 5)

    return {
      monthlyData: Object.entries(monthMap).map(([month, v]) => {
        const [y, m] = month.split("-")
        return { month: `T${parseInt(m, 10)}/${y.slice(2)}`, ...v }
      }),
      topThang: toTop(byCustomerThang),
      topNam: toTop(byCustomerNam),
      summary: {
        orders: totalOrders,
        banh: totalBanh,
        tan: totalKg / 1000,
      },
    }
  }, [orders, customerMap, effectiveCustomerId, lotById, lotByCode])

  if (!canView) return null

  const activeCustomerLabel =
    effectiveCustomerId === "ALL"
      ? "Tất cả khách hàng"
      : customerOptions.find((c) => c.id === effectiveCustomerId)?.code || "—"

  return (
    <WidgetCard
      title="Xuất hàng"
      subtitle="Top khách hàng & xu hướng xuất hàng 12 tháng gần nhất"
      theme="ocean"
      icon={FileOutput}
      action={
        <Link href="/dashboard/export" className="text-xs font-semibold text-white/90 hover:text-white">
          Xem tất cả →
        </Link>
      }
    >
      {loading ? (
        <WidgetLoading />
      ) : (
        <div className="space-y-4">
          {/* Quick-select customer buttons */}
          {customerOptions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-400 mr-0.5">Khách hàng:</span>
              <button
                type="button"
                onClick={() => setPickedCustomerId("ALL")}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                  effectiveCustomerId === "ALL"
                    ? "bg-[#1b5590] text-white shadow-xs"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                Tất cả
              </button>
              {customerOptions.slice(0, 8).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setPickedCustomerId(c.id)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    effectiveCustomerId === c.id
                      ? "border-[#1b5590] bg-[#e3f0fb] text-[#144171]"
                      : "border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:bg-blue-50/50"
                  }`}
                >
                  {c.code}
                </button>
              ))}
            </div>
          )}

          {/* Compact summary */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl bg-blue-50/70 p-2.5 sm:p-3">
              <div className="text-[10.5px] font-semibold text-blue-600 truncate">Số đơn (12T)</div>
              <div className="text-base sm:text-lg font-extrabold text-blue-900">
                <AnimatedNumber value={summary.orders} format={formatCompact} />
              </div>
            </div>
            <div className="rounded-xl bg-indigo-50/70 p-2.5 sm:p-3">
              <div className="text-[10.5px] font-semibold text-indigo-600 truncate">Tổng bành (12T)</div>
              <div className="text-base sm:text-lg font-extrabold text-indigo-900">
                <AnimatedNumber value={summary.banh} format={formatCompact} />
              </div>
            </div>
            <div className="rounded-xl bg-cyan-50/70 p-2.5 sm:p-3">
              <div className="text-[10.5px] font-semibold text-cyan-700 truncate">Khối lượng ước tính</div>
              <div className="text-base sm:text-lg font-extrabold text-cyan-900">
                <AnimatedNumber value={summary.tan} format={(v) => `${v.toLocaleString("vi-VN", { maximumFractionDigits: 1 })} tấn`} />
              </div>
            </div>
          </div>

          <div className="h-60">
            {monthlyData.every((m) => m.orders === 0) ? (
              <WidgetEmpty label={`Chưa có đơn xuất cho ${activeCustomerLabel}`} />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={monthlyData} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="gradExportOrders" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={CHART_PALETTE[3]} stopOpacity={0.28} />
                      <stop offset="100%" stopColor={CHART_PALETTE[3]} stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="gradExportBanh" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#1b5590" stopOpacity={0.32} />
                      <stop offset="100%" stopColor="#1b5590" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" strokeOpacity={0.7} vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 10, fontWeight: 600, fill: "#64748b" }} axisLine={false} tickLine={false} />
                  <YAxis yAxisId="left" tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={28} />
                  <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={48} />
                  <Tooltip content={<ChartTooltip />} />
                  <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />
                  <Area
                    yAxisId="right"
                    type="monotone"
                    dataKey="banh"
                    name="Tổng bành"
                    stroke="#1b5590"
                    strokeWidth={2.5}
                    fill="url(#gradExportBanh)"
                    dot={{ r: 3, fill: "#fff", stroke: "#1b5590", strokeWidth: 2 }}
                    activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }}
                    animationDuration={900}
                    animationEasing="ease-out"
                  />
                  <Area
                    yAxisId="left"
                    type="monotone"
                    dataKey="orders"
                    name="Số đơn"
                    stroke={CHART_PALETTE[3]}
                    strokeWidth={2.2}
                    strokeDasharray="4 3"
                    fill="url(#gradExportOrders)"
                    dot={{ r: 2.5, fill: "#fff", stroke: CHART_PALETTE[3], strokeWidth: 2 }}
                    activeDot={{ r: 4.5, stroke: "#fff", strokeWidth: 2 }}
                    animationDuration={900}
                    animationEasing="ease-out"
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div>
              <h3 className="text-sm font-bold text-slate-600 mb-2">Top khách hàng tháng này</h3>
              {topThang.length === 0 ? (
                <WidgetEmpty />
              ) : (
                <div className="space-y-1.5">
                  {topThang.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setPickedCustomerId(effectiveCustomerId === c.id ? "ALL" : c.id)}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm transition-colors ${
                        effectiveCustomerId === c.id
                          ? "bg-[#e3f0fb] text-[#144171] ring-1 ring-blue-300"
                          : "bg-slate-50 text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <span className="font-semibold truncate">{c.name}</span>
                      <AnimatedNumber className="font-bold shrink-0" value={c.banh} format={(v) => `${formatCompact(v)} bành`} />
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-600 mb-2">Top khách hàng năm nay</h3>
              {topNam.length === 0 ? (
                <WidgetEmpty />
              ) : (
                <div className="space-y-1.5">
                  {topNam.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setPickedCustomerId(effectiveCustomerId === c.id ? "ALL" : c.id)}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm transition-colors ${
                        effectiveCustomerId === c.id
                          ? "bg-[#e3f0fb] text-[#144171] ring-1 ring-blue-300"
                          : "bg-slate-50 text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <span className="font-semibold truncate">{c.name}</span>
                      <AnimatedNumber className="font-bold shrink-0" value={c.banh} format={(v) => `${formatCompact(v)} bành`} />
                    </button>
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
