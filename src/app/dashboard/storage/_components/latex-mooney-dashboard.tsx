"use client"
// Tab "Độ nhớt CV" (KHÔNG bí mật — quyền storage.view):
// So sánh Mooney đầu vào (test nhanh trên hồ) vs Mooney đầu ra (TB mẫu KQKN mới nhất các lô thành phẩm từ hồ).

import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import dynamic from "next/dynamic"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"
import { StatCard, StatGrid } from "@/app/dashboard/_components/doc-ui/stat-card"
import { ExpandableRow, ExpandHeaderCell } from "@/app/dashboard/_components/doc-ui/expandable-row"
import { fmt2 } from "@/lib/latex/num"
import { loadLatexMooneyDashboard, nguonGocLabel, type LatexMooneyTankRow } from "@/lib/latex/tanks-client"
import type { MonthlyMooneyPoint } from "./latex-mooney-chart"

const LatexMooneyChart = dynamic(() => import("./latex-mooney-chart").then((m) => m.LatexMooneyChart), {
  ssr: false,
  loading: () => <div className="h-72" />,
})

const fmtDate = (v: string | null | undefined) => (v ? v.split("-").reverse().join("/") : "—")
const avgOf = (nums: number[]) => (nums.length ? Math.round((nums.reduce((s, x) => s + x, 0) / nums.length) * 100) / 100 : null)

export function LatexMooneyDashboard({ factoryId }: { factoryId: string }) {
  const [rows, setRows] = useState<LatexMooneyTankRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filterCsr, setFilterCsr] = useState<"" | "CV50" | "CV60">("")
  const [filterNguon, setFilterNguon] = useState<"" | "NT" | "TM">("")
  const [selectedYears, setSelectedYears] = useState<number[]>([])
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await loadLatexMooneyDashboard(factoryId)
      setRows(data)
      const yrs = [...new Set(data.map((r) => Number(r.ngay_danh_dong.slice(0, 4))).filter((n) => n > 2000))].sort((a, b) => b - a)
      setSelectedYears((prev) => (prev.length ? prev.filter((y) => yrs.includes(y)) : yrs.slice(0, 2)))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [factoryId])
  useEffect(() => { void load() }, [load])

  const allYears = useMemo(
    () => [...new Set(rows.map((r) => Number(r.ngay_danh_dong.slice(0, 4))).filter((n) => n > 2000))].sort((a, b) => b - a),
    [rows],
  )

  const toggleYear = (y: number) =>
    setSelectedYears((prev) => (prev.includes(y) ? prev.filter((x) => x !== y) : [...prev, y].sort((a, b) => b - a)))

  const filtered = useMemo(
    () =>
      rows.filter((r) => {
        if (filterCsr && r.csr_code !== filterCsr) return false
        if (filterNguon && r.nguon_code !== filterNguon) return false
        const yr = Number(r.ngay_danh_dong.slice(0, 4))
        if (selectedYears.length > 0 && !selectedYears.includes(yr)) return false
        return true
      }),
    [rows, filterCsr, filterNguon, selectedYears],
  )

  const stats = useMemo(() => {
    const ins = filtered.map((r) => r.mooney_in).filter((v): v is number => v != null)
    const outs = filtered.map((r) => r.mooney_out).filter((v): v is number => v != null)
    const diffs = filtered.map((r) => r.chenh).filter((v): v is number => v != null)
    return {
      total: filtered.length,
      withQc: outs.length,
      avgIn: avgOf(ins),
      avgOut: avgOf(outs),
      avgDiff: avgOf(diffs),
    }
  }, [filtered])

  const chartData = useMemo<MonthlyMooneyPoint[]>(() => {
    const pts: MonthlyMooneyPoint[] = []
    for (let m = 1; m <= 12; m++) {
      const mm = String(m).padStart(2, "0")
      const p: MonthlyMooneyPoint = { monthLabel: `T${m}` }
      for (const y of selectedYears) {
        const sub = filtered.filter((r) => r.ngay_danh_dong.startsWith(`${y}-${mm}`))
        p[`in_${y}`] = avgOf(sub.map((r) => r.mooney_in).filter((v): v is number => v != null))
        p[`out_${y}`] = avgOf(sub.map((r) => r.mooney_out).filter((v): v is number => v != null))
      }
      pts.push(p)
    }
    return pts
  }, [filtered, selectedYears])

  if (loading) return <ListState kind="loading" />
  if (error) return <ListState kind="error" message={error} onRetry={() => void load()} />
  if (rows.length === 0) return <ListState kind="empty" message="Chưa có hồ CV50 / CV60 nào để thống kê độ nhớt" />

  return (
    <div className="space-y-5">
      {/* Bộ lọc chip */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-bold text-slate-500">Chủng loại:</span>
          {([["", "Tất cả"], ["CV50", "CV50"], ["CV60", "CV60"]] as const).map(([v, label]) => (
            <button key={v || "all"} type="button" onClick={() => setFilterCsr(v)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-bold ${filterCsr === v ? "border-mod-600 bg-mod-600 text-white" : "border-slate-300 bg-white text-slate-600 hover:border-mod-600"}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-bold text-slate-500">Nguồn:</span>
          {([["", "Tất cả"], ["NT", "NT / GC"], ["TM", "TM"]] as const).map(([v, label]) => (
            <button key={v || "all"} type="button" onClick={() => setFilterNguon(v)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-bold ${filterNguon === v ? "border-mod-600 bg-mod-600 text-white" : "border-slate-300 bg-white text-slate-600 hover:border-mod-600"}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-bold text-slate-500">So sánh năm:</span>
          {allYears.map((y) => {
            const on = selectedYears.includes(y)
            return (
              <button key={y} type="button" onClick={() => toggleYear(y)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-bold ${on ? "border-brand-600 bg-brand-600 text-white" : "border-slate-300 bg-white text-slate-600 hover:border-brand-600"}`}>
                {y}
              </button>
            )
          })}
        </div>
      </div>

      <StatGrid cols={4}>
        <StatCard label="Hồ CV (có KQKN)" value={`${stats.withQc} / ${stats.total}`} />
        <StatCard label="TB Mooney đầu vào" value={stats.avgIn != null ? fmt2(stats.avgIn) : "—"} sub="Test nhanh tại hồ" />
        <StatCard label="TB Mooney đầu ra" value={stats.avgOut != null ? fmt2(stats.avgOut) : "—"} sub="TB mẫu KQKN lô TP" />
        <StatCard
          label="Chênh lệch TB (ra − vào)"
          value={stats.avgDiff != null ? `${stats.avgDiff > 0 ? "+" : ""}${fmt2(stats.avgDiff)}` : "—"}
          valueTone={stats.avgDiff != null && Math.abs(stats.avgDiff) > 5 ? "warn" : "default"}
        />
      </StatGrid>

      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="mb-2">
          <h3 className="text-sm font-black text-slate-800">Biến thiên độ nhớt Mooney theo tháng</h3>
          <p className="text-xs text-slate-500">Nét đứt: Mooney đầu vào (test nhanh tại hồ) · Nét liền: Mooney đầu ra (KQKN lô thành phẩm).</p>
        </div>
        <LatexMooneyChart data={chartData} years={selectedYears} />
      </div>

      {filtered.length === 0 ? (
        <ListState kind="empty" message="Không có hồ CV nào khớp bộ lọc" />
      ) : (
        <ResponsiveTableWrapper>
          <table className="enterprise-table dense min-w-[780px]">
            <thead>
              <tr>
                <th>Hồ · Ngày đđ</th>
                <th>Chủng loại · Nguồn</th>
                <th className="text-right">Mooney vào</th>
                <th className="text-right">Mooney ra (KQKN)</th>
                <th className="text-right">Chênh (ra − vào)</th>
                <th className="text-right">Lô thành phẩm</th>
                <ExpandHeaderCell />
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => {
                const open = expanded.has(r.tank_id)
                return (
                  <Fragment key={r.tank_id}>
                    <ExpandableRow
                      colSpan={7}
                      canExpand={r.lots.length > 0}
                      expanded={open}
                      onToggle={() => setExpanded((p) => { const n = new Set(p); if (n.has(r.tank_id)) n.delete(r.tank_id); else n.add(r.tank_id); return n })}
                      detail={
                        <table className="enterprise-table dense">
                          <thead>
                            <tr>
                              <th>Mã lô</th>
                              <th>Chủng loại</th>
                              <th className="text-right">KL từ hồ (kg)</th>
                              <th>Ngày KN</th>
                              <th>Đạt hạng</th>
                              <th className="text-right">Số mẫu</th>
                              <th className="text-right">Mooney TB</th>
                              <th className="text-right">Min – Max</th>
                            </tr>
                          </thead>
                          <tbody>
                            {r.lots.map((l) => (
                              <tr key={l.lot_id}>
                                <td className="font-bold text-slate-800">{l.ma_lo}</td>
                                <td>{l.loai_csr}</td>
                                <td className="text-right font-code">{l.so_kg.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}</td>
                                <td>{fmtDate(l.ngay_kn)}</td>
                                <td>{l.dat_hang || "—"}</td>
                                <td className="text-right font-code">{l.sample_count || "—"}</td>
                                <td className="text-right font-bold font-code">{l.mooney_avg != null ? fmt2(l.mooney_avg) : "Chưa KN"}</td>
                                <td className="text-right font-code text-slate-500">
                                  {l.mooney_min != null && l.mooney_max != null ? `${fmt2(l.mooney_min)} – ${fmt2(l.mooney_max)}` : "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      }
                    >
                      <td>
                        <Link href={`/dashboard/storage/${r.ngan_id}`} onClick={(e) => e.stopPropagation()} className="font-bold text-slate-800 hover:text-brand-700">{r.ma_ho}</Link>
                        <span className="block text-xs text-slate-500">{fmtDate(r.ngay_danh_dong)}</span>
                      </td>
                      <td>
                        {r.csr}
                        <span className="block text-xs text-slate-500">{nguonGocLabel(r.nguon_goc)}</span>
                      </td>
                      <td className="text-right font-code">{r.mooney_in != null ? fmt2(r.mooney_in) : "—"}</td>
                      <td className="text-right font-bold font-code text-brand-700">{r.mooney_out != null ? fmt2(r.mooney_out) : "—"}</td>
                      <td className={`text-right font-code ${r.chenh != null && Math.abs(r.chenh) > 5 ? "font-bold text-amber-700" : "text-slate-600"}`}>
                        {r.chenh != null ? `${r.chenh > 0 ? "+" : ""}${fmt2(r.chenh)}` : "—"}
                      </td>
                      <td className="text-right font-code">{r.lots.length} lô</td>
                    </ExpandableRow>
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </ResponsiveTableWrapper>
      )}
    </div>
  )
}
