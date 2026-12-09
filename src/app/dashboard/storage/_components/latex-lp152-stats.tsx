"use client"
// Thống kê LP152 theo độ nhớt (Mooney) — chỉ người có quyền latex.lp152; xuất Excel chỉ admin.

import { Fragment, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import dynamic from "next/dynamic"
import { Download } from "lucide-react"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"
import { StatCard, StatGrid } from "@/app/dashboard/_components/doc-ui/stat-card"
import { ExpandableRow, ExpandHeaderCell } from "@/app/dashboard/_components/doc-ui/expandable-row"
import { fmt2 } from "@/lib/latex/num"
import { loadLp152History, type Lp152StatRow } from "@/lib/latex/tanks-client"

const Lp152Chart = dynamic(() => import("./latex-lp152-chart").then((m) => m.Lp152Chart), { ssr: false, loading: () => <div className="h-64" /> })

const fmtDate = (v: string) => (v ? v.split("-").reverse().join("/") : "—")

type Group = { mooney: number | null; rows: Lp152StatRow[]; avg: number; min: number; max: number; last: Lp152StatRow }

export function LatexLp152Stats({ factoryId, isAdmin }: { factoryId: string; isAdmin: boolean }) {
  const [rows, setRows] = useState<Lp152StatRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    let alive = true
    setLoading(true)
    loadLp152History(factoryId)
      .then((r) => { if (alive) setRows(r) })
      .catch((e) => { if (alive) setError((e as Error).message) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [factoryId])

  const groups = useMemo<Group[]>(() => {
    const map = new Map<string, Lp152StatRow[]>()
    for (const r of rows) {
      const k = r.mooney == null ? "—" : String(r.mooney)
      map.set(k, [...(map.get(k) || []), r])
    }
    return [...map.values()].map((list) => {
      const vals = list.map((r) => r.lp152)
      return {
        mooney: list[0].mooney, rows: list,
        avg: vals.reduce((a, b) => a + b, 0) / vals.length, min: Math.min(...vals), max: Math.max(...vals), last: list[0],
      }
    }).sort((a, b) => (a.mooney ?? 1e9) - (b.mooney ?? 1e9))
  }, [rows])

  const exportExcel = async () => {
    setExporting(true)
    try {
      const ExcelJS = (await import("exceljs")).default
      const wb = new ExcelJS.Workbook()
      const ws = wb.addWorksheet("LP152")
      ws.columns = [
        { header: "Ngày đánh đông", key: "ngay", width: 15 }, { header: "Hồ", key: "ho", width: 10 },
        { header: "Chủng loại", key: "csr", width: 12 }, { header: "Mooney", key: "mooney", width: 10 },
        { header: "LP152 (g/tấn)", key: "lp", width: 14 },
      ]
      for (const r of rows) ws.addRow({ ngay: fmtDate(r.ngay_danh_dong), ho: r.ma_ho, csr: r.csr || "", mooney: r.mooney, lp: r.lp152 })
      ws.getRow(1).font = { bold: true }
      const buf = await wb.xlsx.writeBuffer()
      const url = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
      const a = document.createElement("a")
      a.href = url
      a.download = "LP152 theo do nhot.xlsx"
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } finally {
      setExporting(false)
    }
  }

  if (loading) return <ListState kind="loading" />
  if (error) return <ListState kind="error" message={error} />
  if (rows.length === 0) return <ListState kind="empty" message="Chưa có lần nhập LP152 nào" />

  return (
    <div className="space-y-5">
      <StatGrid cols={3}>
        <StatCard label="Số lần nhập" value={rows.length} />
        <StatCard label="Mức Mooney" value={groups.filter((g) => g.mooney != null).length} />
        <StatCard label="Lần gần nhất" value={fmtDate(rows[0].ngay_danh_dong)} sub={`${rows[0].ma_ho} · ${fmt2(rows[0].lp152)} g/tấn`} />
      </StatGrid>

      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-black text-slate-800">Liều LP152 theo Mooney</h3>
          {isAdmin && (
            <button onClick={() => void exportExcel()} disabled={exporting}
              className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:border-mod-600 disabled:opacity-50">
              <Download size={14} /> {exporting ? "Đang xuất..." : "Xuất Excel"}
            </button>
          )}
        </div>
        <Lp152Chart rows={rows} />
      </div>

      <ResponsiveTableWrapper>
        <table className="enterprise-table dense min-w-[720px]">
          <thead><tr><th>Mooney</th><th className="text-right">Số lần</th><th className="text-right">Liều gần nhất</th><th className="text-right">Trung bình</th><th className="text-right">Thấp – cao</th><th>Lần cuối</th><ExpandHeaderCell /></tr></thead>
          <tbody>
            {groups.map((g) => {
              const key = g.mooney == null ? "none" : String(g.mooney)
              return (
                <Fragment key={key}>
                  <ExpandableRow colSpan={7} canExpand expanded={expanded.has(key)}
                    onToggle={() => setExpanded((p) => { const n = new Set(p); if (n.has(key)) n.delete(key); else n.add(key); return n })}
                    detail={
                      <table className="enterprise-table dense">
                        <thead><tr><th>Ngày đánh đông</th><th>Hồ</th><th>Chủng loại</th><th className="text-right">LP152 (g/tấn)</th></tr></thead>
                        <tbody>
                          {g.rows.map((r) => (
                            <tr key={r.tank_id}>
                              <td>{fmtDate(r.ngay_danh_dong)}</td>
                              <td className="font-semibold">{r.ma_ho}</td>
                              <td>{r.csr || "—"}</td>
                              <td className="text-right font-code">{fmt2(r.lp152)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    }>
                    <td className="font-bold">{g.mooney ?? "Chưa có Mooney"}</td>
                    <td className="text-right font-code">{g.rows.length}</td>
                    <td className="text-right font-code">{fmt2(g.last.lp152)}</td>
                    <td className="text-right font-code">{fmt2(g.avg)}</td>
                    <td className="text-right font-code">{fmt2(g.min)} – {fmt2(g.max)}</td>
                    <td>{fmtDate(g.last.ngay_danh_dong)} <span className="text-xs text-slate-500">{g.last.ma_ho}</span></td>
                  </ExpandableRow>
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </ResponsiveTableWrapper>
      <p className="text-xs text-slate-500">Gợi ý liều khi nhập hồ: lần gần nhất cùng Mooney; chưa có thì Mooney gần nhất. <Link href="/dashboard/settings" className="font-bold text-brand-700 hover:underline">Dung sai cảnh báo</Link> ở Cài đặt → Dây chuyền Mủ nước.</p>
    </div>
  )
}
