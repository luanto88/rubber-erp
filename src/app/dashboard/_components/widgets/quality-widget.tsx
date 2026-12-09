"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { FlaskConical } from "lucide-react"
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from "recharts"
import { hasPermission } from "@/lib/auth"
import {
  fetchAllQcResults,
  resolveEffectiveQcResults,
  SAN_PHAM_GROUP,
  CHI_TIEU_META,
  toNums,
  mean,
  type ChiTieuKey,
  type QcResultRow,
} from "@/lib/quality-stats"
import { makeNguonResolver, suffixOfMaLo } from "@/lib/lot-source"
import { CHART_PALETTE, ChartTooltip, formatPercent } from "@/lib/chart-theme"
import {
  WidgetCard,
  WidgetLoading,
  WidgetEmpty,
  getCurrentRanges,
  getCurrentMonthQualityReport,
  getFactorySuffixes,
  originFromNguonLabel,
  ORIGIN_GROUPS,
  ORIGIN_STYLE,
  type OriginGroup,
  type WidgetProps,
} from "./widget-shared"
import { AnimatedNumber, GrowBar } from "./animated-number"

type ProductAchievement = { sanPham: string; tyLe: number; tyLeMucTieu: number | null; kl: number }
type TrendSeriesMeta = { key: string; label: string }
type TaggedQcRow = QcResultRow & { origin: OriginGroup }

export function QualityWidget({ factoryId, user }: WidgetProps) {
  const canView = hasPermission(user, "quality.view")
  const [loading, setLoading] = useState(true)
  const [achievements, setAchievements] = useState<ProductAchievement[]>([])
  const [tyLeToanNhaMay, setTyLeToanNhaMay] = useState<number | null>(null)
  const [taggedQcRows, setTaggedQcRows] = useState<TaggedQcRow[]>([])
  const [pickedOrigin, setPickedOrigin] = useState<"ALL" | OriginGroup>("ALL")

  useEffect(() => {
    if (!factoryId || !canView) {
      setLoading(false)
      return
    }
    let alive = true
    ;(async () => {
      try {
        const { monthStart, today } = getCurrentRanges()

        const [report, rawQcRows, suffixes] = await Promise.all([
          getCurrentMonthQualityReport(factoryId),
          fetchAllQcResults(factoryId, monthStart, today),
          getFactorySuffixes(factoryId),
        ])
        if (!alive) return
        const resolveNguon = makeNguonResolver(suffixes)
        const qcRows = resolveEffectiveQcResults(rawQcRows).map((r) => ({
          ...r,
          origin: originFromNguonLabel(resolveNguon(suffixOfMaLo(r.ma_lo))),
        }))

        setTyLeToanNhaMay(report.tyLeDatToanNhaMay.thang)
        setTaggedQcRows(qcRows)

        const tccsRow = report.rows.find((r) => r.chiTieu === "tccs_tong")
        const achv: ProductAchievement[] = []
        if (tccsRow) {
          for (const [sp, cell] of Object.entries(tccsRow.bySanPham)) {
            if (!cell.thang.kl || cell.thang.kl <= 0 || cell.thang.tyLe == null) continue
            achv.push({ sanPham: sp, tyLe: cell.thang.tyLe, tyLeMucTieu: tccsRow.tyLeMucTieu, kl: cell.thang.kl })
          }
        }
        achv.sort((a, b) => b.kl - a.kl)
        setAchievements(achv)
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [factoryId, canView])

  const availableOrigins = useMemo(() => {
    const present = new Set(taggedQcRows.map((r) => r.origin))
    return ORIGIN_GROUPS.filter((o) => present.has(o))
  }, [taggedQcRows])

  const effectiveOrigin: "ALL" | OriginGroup =
    pickedOrigin === "ALL" || availableOrigins.includes(pickedOrigin) ? pickedOrigin : "ALL"

  const { trendSeries, trendData } = useMemo(() => {
    const filtered = effectiveOrigin === "ALL" ? taggedQcRows : taggedQcRows.filter((r) => r.origin === effectiveOrigin)
    const csrList = Array.from(new Set(filtered.map((r) => r.loai_csr).filter((v): v is string => !!v)))
    const dayMap: Record<string, Record<string, number>> = {}
    const seriesMeta: TrendSeriesMeta[] = []
    csrList.forEach((csr, idx) => {
      const spKey = csr.replace(/^(CSR|SVR)/i, "")
      const chiTieu: ChiTieuKey = SAN_PHAM_GROUP[spKey] === "mu_tap" ? "tap_chat" : "po"
      const rowsForCsr = filtered.filter((r) => r.loai_csr === csr)
      const byDay: Record<string, number[]> = {}
      for (const r of rowsForCsr) {
        const vals = toNums(r.samples?.[chiTieu])
        if (!vals.length) continue
        const iso = (r.ngay_sx || "").slice(0, 10)
        if (!iso) continue
        if (!byDay[iso]) byDay[iso] = []
        byDay[iso].push(...vals)
      }
      if (Object.keys(byDay).length === 0) return
      const key = `csr_${idx}`
      const csrLabel = /^(CSR|SVR)/i.test(csr) ? csr : `CSR${csr}`
      seriesMeta.push({ key, label: `${CHI_TIEU_META[chiTieu].label} · ${csrLabel}` })
      for (const [iso, vals] of Object.entries(byDay)) {
        if (!dayMap[iso]) dayMap[iso] = {}
        dayMap[iso][key] = Number(mean(vals).toFixed(3))
      }
    })
    return {
      trendSeries: seriesMeta,
      trendData: Object.entries(dayMap)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([iso, vals]) => ({ ngay: iso.slice(8, 10), ...vals })),
    }
  }, [taggedQcRows, effectiveOrigin])

  if (!canView) return null

  return (
    <WidgetCard
      title="Chất lượng"
      subtitle="Tỷ lệ đạt hạng theo mục tiêu & xu hướng chỉ tiêu chính"
      theme="mint"
      icon={FlaskConical}
      action={
        <Link href="/dashboard/quality" className="text-xs font-semibold text-white/90 hover:text-white">
          Xem tất cả →
        </Link>
      }
    >
      {loading ? (
        <WidgetLoading />
      ) : (
        <div className="space-y-5">
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-bold text-slate-600">Tỷ lệ đạt hạng theo mục tiêu (tháng này)</h3>
              <span className="text-sm font-extrabold text-rose-600">
                Toàn nhà máy:{" "}
                {tyLeToanNhaMay == null ? "—" : <AnimatedNumber value={tyLeToanNhaMay} format={formatPercent} />}
              </span>
            </div>
            {achievements.length === 0 ? (
              <WidgetEmpty />
            ) : (
              <div className="space-y-2">
                {achievements.map((a) => {
                  const dat = a.tyLeMucTieu == null || a.tyLe >= a.tyLeMucTieu
                  return (
                    <div key={a.sanPham}>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-semibold text-slate-600">CSR{a.sanPham}</span>
                        <span className="font-bold text-slate-700">
                          <AnimatedNumber value={a.tyLe} format={formatPercent} />
                          {a.tyLeMucTieu != null && <span className="text-slate-400 font-normal"> / mục tiêu {formatPercent(a.tyLeMucTieu)}</span>}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                        <GrowBar percent={a.tyLe} className={dat ? "bg-emerald-500" : "bg-amber-500"} />
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {taggedQcRows.length > 0 && (
            <div>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between mb-2">
                <h3 className="text-sm font-bold text-slate-600">
                  Xu hướng chỉ tiêu chính theo ngày
                  {effectiveOrigin !== "ALL" ? ` · ${effectiveOrigin}` : ""}
                </h3>
                {availableOrigins.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-slate-400 mr-0.5">Nguồn gốc:</span>
                    <button
                      type="button"
                      onClick={() => setPickedOrigin("ALL")}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-bold transition-colors ${
                        effectiveOrigin === "ALL" ? "bg-slate-700 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      Tất cả
                    </button>
                    {availableOrigins.map((origin) => (
                      <button
                        key={origin}
                        type="button"
                        onClick={() => setPickedOrigin(origin)}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold transition-colors border ${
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
              </div>
              {trendSeries.length === 0 ? (
                <WidgetEmpty label="Chưa có dữ liệu cho nguồn gốc đang chọn" />
              ) : (
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={trendData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                      <XAxis dataKey="ngay" tick={{ fontSize: 10, fill: "#64748b" }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={40} />
                      <Tooltip content={<ChartTooltip />} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      {trendSeries.map((s, i) => (
                        <Line
                          key={s.key}
                          type="monotone"
                          dataKey={s.key}
                          name={s.label}
                          stroke={CHART_PALETTE[i % CHART_PALETTE.length]}
                          strokeWidth={2}
                          dot={{ r: 2 }}
                          connectNulls
                          animationDuration={900}
                          animationEasing="ease-out"
                        />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </WidgetCard>
  )
}
