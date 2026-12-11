"use client"
// Thống kê LP152 theo độ nhớt (Mooney) + Bảng tham khảo CV50/CV60 × NT/TM + Hồi quy tuyến tính.
// CHỈ người có quyền latex.lp152 (bí mật); xuất Excel chỉ admin.

import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import dynamic from "next/dynamic"
import { Download, Plus, Save, Trash2 } from "lucide-react"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"
import { StatCard, StatGrid } from "@/app/dashboard/_components/doc-ui/stat-card"
import { ExpandableRow, ExpandHeaderCell } from "@/app/dashboard/_components/doc-ui/expandable-row"
import { fmt2, parseDecimal, toInputText } from "@/lib/latex/num"
import { fitLinearRegression, type Lp152CsrCode, type Lp152NguonCode, type VisChemCode } from "@/lib/latex/regression"
import {
  deleteLp152Reference,
  loadLp152History,
  loadLp152References,
  saveLp152Reference,
  type Lp152RefRow,
  type Lp152StatRow,
} from "@/lib/latex/tanks-client"

const Lp152Chart = dynamic(() => import("./latex-lp152-chart").then((m) => m.Lp152Chart), { ssr: false, loading: () => <div className="h-72" /> })

const fmtDate = (v: string) => (v ? v.split("-").reverse().join("/") : "—")
const BUCKETS: { csr: Lp152CsrCode; nguon: Lp152NguonCode; label: string }[] = [
  { csr: "CV60", nguon: "NT", label: "CV60 · NT" },
  { csr: "CV60", nguon: "TM", label: "CV60 · TM" },
  { csr: "CV50", nguon: "NT", label: "CV50 · NT" },
  { csr: "CV50", nguon: "TM", label: "CV50 · TM" },
]

type Group = { mooney: number | null; rows: Lp152StatRow[]; avg: number; min: number; max: number; last: Lp152StatRow }
type RefEditDraft = { lp: string; ghiChu: string }

export function LatexLp152Stats({ factoryId, isAdmin, userId }: { factoryId: string; isAdmin: boolean; userId: string | null }) {
  const [history, setHistory] = useState<Lp152StatRow[]>([])
  const [refs, setRefs] = useState<Lp152RefRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selChem, setSelChem] = useState<VisChemCode>("PR0015")
  const [bucketKey, setBucketKey] = useState("CV60|NT")
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [exporting, setExporting] = useState(false)

  // Sửa bảng tham khảo tại chỗ
  const [newMooney, setNewMooney] = useState("")
  const [newLp, setNewLp] = useState("")
  const [newNote, setNewNote] = useState("")
  const [edits, setEdits] = useState<Record<string, RefEditDraft>>({})
  const [savingId, setSavingId] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [probeMooney, setProbeMooney] = useState("")

  const [selCsr, selNguon] = bucketKey.split("|") as [Lp152CsrCode, Lp152NguonCode]

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [h, r] = await Promise.all([loadLp152History(factoryId), loadLp152References(factoryId)])
      setHistory(h)
      setRefs(r)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [factoryId])
  useEffect(() => { void load() }, [load])

  const filteredHistory = useMemo(
    () => history.filter((r) => r.chem_code === selChem && r.csr_code === selCsr && r.nguon_code === selNguon),
    [history, selChem, selCsr, selNguon],
  )
  const filteredRefs = useMemo(
    () => refs.filter((r) => r.chem_code === selChem && r.csr === selCsr && r.nguon === selNguon).sort((a, b) => a.mooney - b.mooney),
    [refs, selChem, selCsr, selNguon],
  )

  const regression = useMemo(() => {
    const pts = [
      ...filteredRefs.map((r) => ({ x: r.mooney, y: r.lp152_g_per_tan })),
      ...filteredHistory.filter((r) => r.mooney != null).map((r) => ({ x: r.mooney as number, y: r.lp152 })),
    ]
    return fitLinearRegression(pts)
  }, [filteredRefs, filteredHistory])

  const groups = useMemo<Group[]>(() => {
    const map = new Map<string, Lp152StatRow[]>()
    for (const r of filteredHistory) {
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
  }, [filteredHistory])

  const probeVal = parseDecimal(probeMooney)
  const probePredicted = probeVal != null && regression ? regression.predict(probeVal) : null

  const addRefRow = async () => {
    const m = parseDecimal(newMooney)
    const lp = parseDecimal(newLp)
    if (m == null || m <= 0 || lp == null || lp < 0) {
      setMsg({ ok: false, text: "Nhập Mooney (> 0) và liều LP152 (≥ 0)." })
      return
    }
    setSavingId("__new__")
    setMsg(null)
    try {
      await saveLp152Reference(factoryId, { chem_code: selChem, csr: selCsr, nguon: selNguon, mooney: m, lp152_g_per_tan: lp, ghi_chu: newNote }, userId)
      setNewMooney(""); setNewLp(""); setNewNote("")
      setMsg({ ok: true, text: `Đã lưu ${selChem} Mooney ${m} → ${fmt2(lp)} g/tấn (${selCsr} ${selNguon}).` })
      await load()
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    } finally {
      setSavingId(null)
    }
  }

  const saveEditRow = async (r: Lp152RefRow) => {
    const d = edits[r.id]
    if (!d) return
    const lp = parseDecimal(d.lp)
    if (lp == null || lp < 0) {
      setMsg({ ok: false, text: "Liều LP152 phải ≥ 0." })
      return
    }
    setSavingId(r.id)
    setMsg(null)
    try {
      await saveLp152Reference(factoryId, { id: r.id, chem_code: r.chem_code, csr: r.csr, nguon: r.nguon, mooney: r.mooney, lp152_g_per_tan: lp, ghi_chu: d.ghiChu }, userId)
      setEdits((p) => { const n = { ...p }; delete n[r.id]; return n })
      setMsg({ ok: true, text: `Đã cập nhật Mooney ${r.mooney}.` })
      await load()
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    } finally {
      setSavingId(null)
    }
  }

  const removeRefRow = async (r: Lp152RefRow) => {
    if (!window.confirm(`Xoá mức Mooney ${r.mooney} (${r.csr} ${r.nguon}) khỏi bảng tham khảo?`)) return
    setSavingId(r.id)
    setMsg(null)
    try {
      await deleteLp152Reference(factoryId, r.id)
      setMsg({ ok: true, text: `Đã xoá Mooney ${r.mooney}.` })
      await load()
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    } finally {
      setSavingId(null)
    }
  }

  const exportExcel = async () => {
    setExporting(true)
    try {
      const ExcelJS = (await import("exceljs")).default
      const wb = new ExcelJS.Workbook()
      const ws1 = wb.addWorksheet("Lich su cat mach")
      ws1.columns = [
        { header: "Hóa chất", key: "chem", width: 10 },
        { header: "Ngày đánh đông", key: "ngay", width: 15 }, { header: "Hồ", key: "ho", width: 10 },
        { header: "Chủng loại", key: "csr", width: 12 }, { header: "Nguồn", key: "nguon", width: 10 },
        { header: "Mooney", key: "mooney", width: 10 }, { header: "Liều (g/tấn)", key: "lp", width: 14 },
      ]
      for (const r of history) ws1.addRow({ chem: r.chem_code, ngay: fmtDate(r.ngay_danh_dong), ho: r.ma_ho, csr: r.csr || "", nguon: r.nguon_code, mooney: r.mooney, lp: r.lp152 })
      ws1.getRow(1).font = { bold: true }

      const ws2 = wb.addWorksheet("Bang tham khao")
      ws2.columns = [
        { header: "Hóa chất", key: "chem", width: 10 },
        { header: "Chủng loại", key: "csr", width: 12 }, { header: "Nguồn", key: "nguon", width: 10 },
        { header: "Mooney", key: "mooney", width: 10 }, { header: "Liều (g/tấn)", key: "lp", width: 14 },
        { header: "Ghi chú", key: "ghiChu", width: 28 },
      ]
      for (const r of refs) ws2.addRow({ chem: r.chem_code, csr: r.csr, nguon: r.nguon, mooney: r.mooney, lp: r.lp152_g_per_tan, ghiChu: r.ghi_chu || "" })
      ws2.getRow(1).font = { bold: true }

      const buf = await wb.xlsx.writeBuffer()
      const url = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
      const a = document.createElement("a")
      a.href = url
      a.download = "Hoa chat cat mach theo do nhot.xlsx"
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } finally {
      setExporting(false)
    }
  }

  if (loading) return <ListState kind="loading" />
  if (error) return <ListState kind="error" message={error} onRetry={() => void load()} />

  return (
    <div className="space-y-5">
      {/* Chọn loại hóa chất (PR0015 / LP152) + nhóm CV50/CV60 × NT/TM */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-300 bg-slate-100 p-0.5">
            {(["PR0015", "LP152"] as VisChemCode[]).map((code) => (
              <button key={code} type="button" onClick={() => setSelChem(code)}
                className={`rounded-lg px-3 py-1 text-xs font-black transition-colors ${selChem === code ? "bg-brand-600 text-white shadow-sm" : "text-slate-600 hover:text-slate-900"}`}>
                {code}
              </button>
            ))}
          </div>
          {BUCKETS.map((b) => {
            const k = `${b.csr}|${b.nguon}`
            const refCnt = refs.filter((r) => r.chem_code === selChem && r.csr === b.csr && r.nguon === b.nguon).length
            const histCnt = history.filter((r) => r.chem_code === selChem && r.csr_code === b.csr && r.nguon_code === b.nguon).length
            const active = bucketKey === k
            return (
              <button key={k} type="button" onClick={() => setBucketKey(k)}
                className={`rounded-xl border px-3.5 py-1.5 text-xs font-bold transition-colors ${active ? "border-mod-600 bg-mod-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:border-mod-600"}`}>
                {b.label} <span className={active ? "text-white/80" : "text-slate-400"}>({refCnt + histCnt})</span>
              </button>
            )
          })}
        </div>
        {isAdmin && (
          <button onClick={() => void exportExcel()} disabled={exporting}
            className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:border-mod-600 disabled:opacity-50">
            <Download size={14} /> {exporting ? "Đang xuất..." : "Xuất Excel"}
          </button>
        )}
      </div>

      {msg && (
        <div className={`rounded-xl px-3 py-2 text-sm font-semibold ${msg.ok ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
          {msg.text}
        </div>
      )}

      <StatGrid cols={4}>
        <StatCard label="Điểm bảng chuẩn" value={filteredRefs.length} sub={`${selCsr} · ${selNguon}`} />
        <StatCard label="Lần nhập thực tế" value={filteredHistory.length} sub={filteredHistory[0] ? `Gần nhất ${fmtDate(filteredHistory[0].ngay_danh_dong)}` : "Chưa có hồ"} />
        <StatCard label="Đường hồi quy" value={regression ? regression.equation : "Chưa đủ 3 điểm"} sub={regression ? `n = ${regression.n} điểm (gồm điểm 0)` : undefined} />
        <StatCard label="Hệ số R²" value={regression ? regression.r2.toFixed(4) : "—"} sub={regression ? (regression.r2 >= 0.9 ? "Tương quan rất chặt" : regression.r2 >= 0.75 ? "Tương quan tốt" : "Phân tán") : undefined} />
      </StatGrid>

      {/* Biểu đồ phân tán + Đường hồi quy + Tra nhanh */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-800">Biểu đồ {selChem} theo độ nhớt Mooney — {selCsr} · {selNguon}</h3>
            <p className="text-xs text-slate-500">Hồ Gia công (GC) dùng chung bảng gợi ý NT. Giữ điểm 0 vì điểm 0 dao động vùng Mooney 60–64.</p>
          </div>
          {regression && (
            <div className="flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-1.5 text-xs">
              <span className="font-bold text-amber-900">Thử Mooney:</span>
              <input inputMode="decimal" value={probeMooney} onChange={(e) => setProbeMooney(e.target.value)} placeholder="vd 66,5"
                className="h-7 w-20 rounded-lg border border-amber-300 bg-white px-2 text-right font-semibold outline-none focus:border-amber-500" />
              <span className="font-bold text-amber-800">⇒ {probePredicted != null ? `${fmt2(probePredicted)} g/tấn` : "—"}</span>
            </div>
          )}
        </div>
        <Lp152Chart historyRows={filteredHistory} refRows={filteredRefs} regression={regression} />
      </div>

      {/* Bảng tham khảo sửa tại chỗ */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-800">Bảng tham khảo {selChem} · {selCsr} · {selNguon}</h3>
            <p className="text-xs text-slate-500">Nhập / sửa trực tiếp; dùng cho gợi ý tự động và tính đường hồi quy khi lập hồ.</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 sm:grid-cols-4">
          <input inputMode="decimal" value={newMooney} onChange={(e) => setNewMooney(e.target.value)} placeholder="Mooney (vd 65,5)"
            className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm outline-none focus:border-mod-600" />
          <input inputMode="decimal" value={newLp} onChange={(e) => setNewLp(e.target.value)} placeholder="LP152 g/tấn (vd 100)"
            className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm outline-none focus:border-mod-600" />
          <input value={newNote} onChange={(e) => setNewNote(e.target.value)} placeholder="Ghi chú (tuỳ chọn)"
            className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm outline-none focus:border-mod-600" />
          <button type="button" onClick={() => void addRefRow()} disabled={savingId === "__new__"}
            className="flex h-9 items-center justify-center gap-1.5 rounded-lg bg-brand-600 px-3 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-60">
            <Plus size={14} /> Thêm / Cập nhật
          </button>
        </div>

        {filteredRefs.length === 0 ? (
          <p className="py-4 text-center text-sm text-slate-400">Chưa có dòng tham khảo nào cho {selCsr} · {selNguon}.</p>
        ) : (
          <ResponsiveTableWrapper>
            <table className="enterprise-table dense min-w-[600px]">
              <thead>
                <tr>
                  <th className="w-28 text-right">Mooney</th>
                  <th className="w-40 text-right">LP152 (g/tấn)</th>
                  <th>Ghi chú</th>
                  <th className="w-28 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filteredRefs.map((r) => {
                  const d = edits[r.id]
                  const lpText = d ? d.lp : toInputText(r.lp152_g_per_tan, 1)
                  const noteText = d ? d.ghiChu : r.ghi_chu || ""
                  const dirty = !!d
                  return (
                    <tr key={r.id}>
                      <td className="text-right font-bold font-code">{r.mooney.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}</td>
                      <td className="text-right">
                        <input inputMode="decimal" value={lpText}
                          onChange={(e) => setEdits((p) => ({ ...p, [r.id]: { lp: e.target.value, ghiChu: noteText } }))}
                          className="h-8 w-28 rounded-lg border border-slate-300 bg-white px-2 text-right text-sm outline-none focus:border-mod-600" />
                      </td>
                      <td>
                        <input value={noteText}
                          onChange={(e) => setEdits((p) => ({ ...p, [r.id]: { lp: lpText, ghiChu: e.target.value } }))}
                          className="h-8 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm outline-none focus:border-mod-600" />
                      </td>
                      <td className="whitespace-nowrap text-right">
                        {dirty && (
                          <button type="button" onClick={() => void saveEditRow(r)} disabled={savingId === r.id}
                            className="mr-1 rounded-lg bg-brand-600 px-2 py-1 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-50" title="Lưu dòng">
                            <Save size={13} className="inline" />
                          </button>
                        )}
                        <button type="button" onClick={() => void removeRefRow(r)} disabled={savingId === r.id}
                          className="rounded-lg p-1.5 text-red-600 hover:bg-red-50 disabled:opacity-50" title="Xoá dòng">
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </ResponsiveTableWrapper>
        )}
      </section>

      {/* Lịch sử thực tế theo Mooney */}
      <section className="space-y-2">
        <h3 className="text-sm font-black text-slate-800">Lịch sử nhập thực tế tại hồ ({selCsr} · {selNguon})</h3>
        {groups.length === 0 ? (
          <ListState kind="empty" message={`Chưa có lần nhập LP152 thực tế nào cho ${selCsr} · ${selNguon}`} />
        ) : (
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
        )}
      </section>

      <p className="text-xs text-slate-500">
        Thứ tự gợi ý khi lập hồ: lịch sử đúng Mooney → bảng tham khảo → hồi quy tuyến tính (≥ 3 điểm) → Mooney gần nhất.{" "}
        <Link href="/dashboard/settings" className="font-bold text-brand-700 hover:underline">Dung sai cảnh báo</Link> ở Cài đặt → Dây chuyền Mủ nước.
      </p>
    </div>
  )
}
