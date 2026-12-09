"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Package } from "lucide-react"
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
} from "recharts"
import { hasPermission } from "@/lib/auth"
import { normalizeLotStatus } from "@/app/dashboard/product/shared"
import { makeNguonResolver, suffixOfMaLo } from "@/lib/lot-source"
import { CHART_PALETTE, STATUS_COLORS, ChartTooltip, formatKg } from "@/lib/chart-theme"
import {
  WidgetCard,
  WidgetLoading,
  WidgetEmpty,
  getCurrentRanges,
  fetchAllPaged,
  getFactorySuffixes,
  getFinishedGoodsStockSummary,
  emptyOriginBreakdown,
  addOriginValue,
  originFromNguonLabel,
  OriginBreakdownPills,
  ORIGIN_STYLE,
  type DashboardLotRow,
  type OriginBreakdown,
  type OriginGroup,
  type WidgetProps,
} from "./widget-shared"

type TxRow = {
  ngay_nhap: string | null
  ca: string | null
  so_kg: number | null
  lots: { suffix: string | null; ma_lo: string | null } | { suffix: string | null; ma_lo: string | null }[] | null
}

const CA_LABELS: Record<string, string> = { A: "Ca A", B: "Ca B", C: "Ca C" }

function formatCsrTitle(raw: string) {
  const v = (raw || "").trim()
  if (!v) return "—"
  return /^(CSR|SVR)/i.test(v) ? v : `CSR${v}`
}

export function FinishedGoodsWidget({ factoryId, user }: WidgetProps) {
  const canView = hasPermission(user, "product.view")
  const [loading, setLoading] = useState(true)
  const [csrData, setCsrData] = useState<{ name: string; lots: number; banh: number }[]>([])
  const [statusData, setStatusData] = useState<{ name: string; value: number }[]>([])
  const [tonKhoBreakdown, setTonKhoBreakdown] = useState<
    { key: string; loai_csr: string; nguon: OriginGroup; loai_banh: number; boc: string; tong_kg: number }[]
  >([])
  const [recentLots, setRecentLots] = useState<DashboardLotRow[]>([])
  const [dailyChart, setDailyChart] = useState<{ ngay: string; NT: number; TM: number; GC: number }[]>([])
  const [caStats, setCaStats] = useState<{ ca: string; kg: number }[]>([])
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
        const { monthStart, yearStart, today } = getCurrentRanges()

        const [summary, txRows, suffixes] = await Promise.all([
          getFinishedGoodsStockSummary(factoryId),
          fetchAllPaged<TxRow>("lot_transactions", "ngay_nhap,ca,so_kg,lots!inner(factory_id,suffix,ma_lo)", (q) =>
            q.eq("lots.factory_id", factoryId).gte("ngay_nhap", yearStart).lte("ngay_nhap", today),
          ),
          getFactorySuffixes(factoryId),
        ])

        if (!alive) return
        const lots = summary.lots
        const resolveNguon = makeNguonResolver(suffixes)

        // CSR bar + trạng thái pie
        const csrMap: Record<string, { lots: number; banh: number }> = {}
        const statusMap: Record<string, number> = {}
        for (const lot of lots) {
          const csr = lot.loai_csr || "Khác"
          if (!csrMap[csr]) csrMap[csr] = { lots: 0, banh: 0 }
          csrMap[csr].lots++
          csrMap[csr].banh += lot.tong_banh || 0
          const st = normalizeLotStatus(lot.trang_thai)
          statusMap[st] = (statusMap[st] || 0) + 1
        }
        setCsrData(Object.entries(csrMap).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.lots - a.lots))
        setStatusData(Object.entries(statusMap).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value))

        // Tồn kho thực tế theo CSR × Nguồn × Bành × Bọc (đã trừ đơn xuất ngày ≤ hôm nay gồm cả Chờ phê duyệt)
        setTonKhoBreakdown(summary.breakdownRows.slice(0, 8))

        // Lô gần đây
        setRecentLots(
          [...lots]
            .filter((l) => l.ngay_sx)
            .sort((a, b) => (b.ngay_sx || "").localeCompare(a.ngay_sx || ""))
            .slice(0, 5),
        )

        // Biểu đồ theo ngày trong tháng + thống kê theo ca + lũy kế tách NT / TM / GC
        const byDay: Record<string, { NT: number; TM: number; GC: number }> = {}
        const byCa: Record<string, number> = {}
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
            byCa[ca] = (byCa[ca] || 0) + kg
          }
        }
        setThangKg(tAcc)
        setNamKg(nAcc)
        setDailyChart(
          Object.entries(byDay)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([ngay, v]) => ({
              ngay: ngay.slice(8, 10),
              NT: Math.round(v.NT),
              TM: Math.round(v.TM),
              GC: Math.round(v.GC),
            })),
        )
        setCaStats(
          Object.entries(byCa)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([ca, kg]) => ({ ca, kg })),
        )
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [factoryId, canView])

  if (!canView) return null

  const renderPieLabel = ({ name, percent }: { name?: string; percent?: number }) => {
    if (!percent || percent < 0.03) return null
    return `${name} (${(percent * 100).toFixed(0)}%)`
  }

  return (
    <WidgetCard
      title="Thành phẩm"
      subtitle="Tồn kho theo chủng loại & sản lượng theo ngày/ca"
      action={
        <Link href="/dashboard/product" className="text-xs font-semibold text-emerald-600 hover:text-emerald-700">
          Xem tất cả →
        </Link>
      }
    >
      {loading ? (
        <WidgetLoading />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 h-64">
              {csrData.length === 0 ? (
                <WidgetEmpty />
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={csrData} barGap={4}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fontWeight: 600, fill: "#64748b" }} axisLine={false} tickLine={false} />
                    <YAxis yAxisId="left" tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={40} />
                    <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={50} />
                    <Tooltip content={<ChartTooltip />} />
                    <Bar yAxisId="left" dataKey="lots" name="Số lô" fill={CHART_PALETTE[0]} radius={[6, 6, 0, 0]} maxBarSize={40} />
                    <Bar yAxisId="right" dataKey="banh" name="Tổng bành" fill={CHART_PALETTE[1]} radius={[6, 6, 0, 0]} maxBarSize={40} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
            <div className="h-64">
              {statusData.length === 0 ? (
                <WidgetEmpty />
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={statusData} cx="50%" cy="45%" innerRadius={48} outerRadius={78} paddingAngle={3} dataKey="value" label={renderPieLabel} labelLine={{ stroke: "#cbd5e1", strokeWidth: 1 }}>
                      {statusData.map((d, i) => (
                        <Cell key={i} fill={STATUS_COLORS[d.name] || CHART_PALETTE[i % CHART_PALETTE.length]} stroke="white" strokeWidth={2} />
                      ))}
                    </Pie>
                    <Tooltip content={<ChartTooltip />} />
                    <Legend verticalAlign="bottom" height={30} iconType="circle" iconSize={8} formatter={(v: string) => <span className="text-xs font-semibold text-slate-600">{v}</span>} />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-emerald-50 rounded-xl p-3">
              <div className="text-xs font-semibold text-emerald-600 mb-1">Sản lượng tháng này</div>
              <div className="text-lg font-extrabold text-emerald-800">{formatKg(thangKg.total)}</div>
              <OriginBreakdownPills data={thangKg} />
            </div>
            <div className="bg-blue-50 rounded-xl p-3">
              <div className="text-xs font-semibold text-blue-600 mb-1">Lũy kế năm</div>
              <div className="text-lg font-extrabold text-blue-800">{formatKg(namKg.total)}</div>
              <OriginBreakdownPills data={namKg} />
            </div>
            {caStats.map((c) => (
              <div key={c.ca} className="bg-slate-50 rounded-xl p-3">
                <div className="text-xs font-semibold text-slate-500 mb-1">{CA_LABELS[c.ca] || `Ca ${c.ca}`} (tháng)</div>
                <div className="text-lg font-extrabold text-slate-700">{formatKg(c.kg)}</div>
              </div>
            ))}
          </div>

          <div>
            <h3 className="text-sm font-bold text-slate-600 mb-2">Sản lượng theo ngày trong tháng</h3>
            <div className="h-48">
              {dailyChart.length === 0 ? (
                <WidgetEmpty />
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dailyChart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                    <XAxis dataKey="ngay" tick={{ fontSize: 10, fill: "#64748b" }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={44} />
                    <Tooltip content={<ChartTooltip />} />
                    {(() => {
                      const origins = (["NT", "TM", "GC"] as const).filter((k) => dailyChart.some((d) => d[k] > 0))
                      return (
                        <>
                          {origins.length > 1 && <Legend wrapperStyle={{ fontSize: 11 }} />}
                          {origins.map((origin, idx) => (
                            <Bar
                              key={origin}
                              dataKey={origin}
                              stackId="fg"
                              name={`${origin} (kg)`}
                              fill={ORIGIN_STYLE[origin].color}
                              radius={idx === origins.length - 1 ? [6, 6, 0, 0] : [0, 0, 0, 0]}
                              maxBarSize={24}
                            />
                          ))}
                        </>
                      )
                    })()}
                  </BarChart>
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
                    <div key={i} className="flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-slate-50 transition-colors">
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
