"use client"
// Tab "Hóa chất" trên màn Hồ Mủ nước (Đợt 2B):
// 1) Sổ hóa chất tổ đánh đông theo kỳ (Tồn đầu + Ứng − Dùng = Tồn cuối từ kho tổ KDD) + chi tiết theo hồ
// 2) Báo cáo NH3 cấp xe theo ngày / từng xe (lượng cấp, C%, quy 10%, đã dùng tại hồ, lượng dư / trả lại) + xuất Excel.

import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { ClipboardList, Download, FlaskConical, Truck } from "lucide-react"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"
import { StatCard, StatGrid } from "@/app/dashboard/_components/doc-ui/stat-card"
import { ExpandableRow, ExpandHeaderCell } from "@/app/dashboard/_components/doc-ui/expandable-row"
import type { SessionUser } from "@/lib/auth"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { round3 } from "@/lib/latex/chemicals"
import {
  loadLatexChemicalsLedger,
  loadNh3Returns,
  loadNh3VehicleReport,
  nguonGocLabel,
  type Nh3ReturnRow,
  type LatexChemicalsLedgerData,
  type Nh3VehicleReportRow,
} from "@/lib/latex/tanks-client"
import { LatexF14ReportTab } from "./latex-f14-report-tab"

const fmtDate = (v: string | null | undefined) => (v ? v.split("-").reverse().join("/") : "—")
const fmt3 = (v: number) => v.toLocaleString("vi-VN", { maximumFractionDigits: 3 })
const fmt2 = (v: number) => v.toLocaleString("vi-VN", { maximumFractionDigits: 2 })

function firstDayOfMonth(iso: string): string {
  return iso.length >= 7 ? `${iso.slice(0, 7)}-01` : iso
}

export function LatexChemicalsLedger({
  factoryId,
  currentUser = null,
}: {
  factoryId: string
  currentUser?: SessionUser | null
}) {
  const today = getFactoryTodayISO()
  const [from, setFrom] = useState(() => firstDayOfMonth(today))
  const [to, setTo] = useState(today)
  const [subTab, setSubTab] = useState<"f14" | "kdd" | "nh3">("f14")
  const [ledger, setLedger] = useState<LatexChemicalsLedgerData | null>(null)
  const [nh3Rows, setNh3Rows] = useState<Nh3VehicleReportRow[]>([])
  const [nh3Returns, setNh3Returns] = useState<Nh3ReturnRow[]>([])
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search)
    const st = sp.get("subtab")
    if (st === "f14" || st === "kdd" || st === "nh3") setSubTab(st)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [led, nh3, rets] = await Promise.all([
        loadLatexChemicalsLedger(factoryId, from, to),
        loadNh3VehicleReport(factoryId, from, to),
        loadNh3Returns(factoryId, from, to),
      ])
      setLedger(led)
      setNh3Rows(nh3)
      setNh3Returns(rets)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [factoryId, from, to])
  useEffect(() => { void load() }, [load])

  const nh3Totals = useMemo(() => {
    return nh3Rows.reduce(
      (acc, r) => ({
        cap10: round3(acc.cap10 + r.nh3_cap_10_kg),
        used10: round3(acc.used10 + r.nh3_su_dung_10_kg),
        tra10: round3(acc.tra10 + r.nh3_tra_lai_10_kg),
      }),
      { cap10: 0, used10: 0, tra10: 0 },
    )
  }, [nh3Rows])

  const exportNh3Excel = async () => {
    setExporting(true)
    try {
      const ExcelJS = (await import("exceljs")).default
      const wb = new ExcelJS.Workbook()
      const ws = wb.addWorksheet("NH3 cap xe")
      ws.columns = [
        { header: "Ngày", key: "ngay", width: 13 },
        { header: "Số xe", key: "xe", width: 12 },
        { header: "Chuyến", key: "chuyen", width: 9 },
        { header: "Tài xế", key: "tai_xe", width: 20 },
        { header: "Nguồn gốc", key: "nguon", width: 15 },
        { header: "Lượng cấp (thực pha)", key: "cap_raw", width: 18 },
        { header: "Nồng độ C%", key: "c_pct", width: 12 },
        { header: "Quy chuẩn 10% (kg)", key: "cap_10", width: 18 },
        { header: "Hồ tiếp nhận", key: "hos", width: 16 },
        { header: "Đã sử dụng 10% (kg)", key: "used_10", width: 18 },
        { header: "Trả lại 10% (kg)", key: "tra_10", width: 16 },
        { header: "Trả lại theo C% cấp", key: "tra_raw", width: 18 },
      ]
      for (const r of nh3Rows) {
        ws.addRow({
          ngay: fmtDate(r.ngay),
          xe: r.so_xe,
          chuyen: r.chuyen,
          tai_xe: r.tai_xe,
          nguon: nguonGocLabel(r.nguon_goc),
          cap_raw: r.nh3_cap_raw,
          c_pct: r.nh3_c_pct,
          cap_10: r.nh3_cap_10_kg,
          hos: r.ma_ho_list.join(", "),
          used_10: r.nh3_su_dung_10_kg,
          tra_10: r.nh3_tra_lai_10_kg,
          tra_raw: r.nh3_tra_lai_raw,
        })
      }
      ws.addRow({
        ngay: "TỔNG CỘNG",
        cap_10: nh3Totals.cap10,
        used_10: nh3Totals.used10,
        tra_10: nh3Totals.tra10,
      })
      ws.getRow(1).font = { bold: true }
      ws.getRow(ws.rowCount).font = { bold: true }
      const buf = await wb.xlsx.writeBuffer()
      const url = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
      const a = document.createElement("a")
      a.href = url
      a.download = `Bao_cao_NH3_cap_xe_${from}_${to}.xlsx`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="space-y-5">
      {/* Thanh chọn kỳ + 3 sub-tab: Sổ hóa chất (F14), Sổ tồn kho tổ KDD, Theo dõi NH3 cấp xe */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setSubTab("f14")}
            className={`flex items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-bold transition-colors ${subTab === "f14" ? "border-mod-600 bg-mod-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:border-mod-600"}`}>
            <ClipboardList size={14} /> Sổ hóa chất (F14)
          </button>
          <button type="button" onClick={() => setSubTab("kdd")}
            className={`flex items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-bold transition-colors ${subTab === "kdd" ? "border-mod-600 bg-mod-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:border-mod-600"}`}>
            <FlaskConical size={14} /> Sổ tồn kho tổ KDD
          </button>
          <button type="button" onClick={() => setSubTab("nh3")}
            className={`flex items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-bold transition-colors ${subTab === "nh3" ? "border-mod-600 bg-mod-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:border-mod-600"}`}>
            <Truck size={14} /> Theo dõi NH3 cấp xe ({nh3Rows.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Từ ngày"
            className="h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-sm outline-none focus:border-mod-600" />
          <span className="text-xs font-bold text-slate-400">→</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Đến ngày"
            className="h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-sm outline-none focus:border-mod-600" />
          {subTab === "nh3" && nh3Rows.length > 0 && (
            <button type="button" onClick={() => void exportNh3Excel()} disabled={exporting}
              className="flex h-9 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:border-mod-600 disabled:opacity-50">
              <Download size={14} /> {exporting ? "Đang xuất..." : "Xuất Excel NH3"}
            </button>
          )}
        </div>
      </div>

      {subTab === "f14" ? (
        <LatexF14ReportTab factoryId={factoryId} currentUser={currentUser} from={from} to={to} />
      ) : loading ? <ListState kind="loading" /> : error ? <ListState kind="error" message={error} onRetry={() => void load()} /> : subTab === "kdd" ? (
        !ledger?.warehouse ? (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
            <p className="font-bold">Chưa cấu hình kho tổ đánh đông (KDD).</p>
            <p className="mt-1 text-xs">
              Tạo kho tổ trong module Kho vật tư rồi chọn tại{" "}
              <Link href="/dashboard/settings" className="font-bold underline">Cài đặt → Cấu hình nhà máy → Dây chuyền Mủ nước</Link>.
            </p>
          </div>
        ) : (
          <>
            <StatGrid cols={4}>
              <StatCard label="Kho tổ đánh đông" value={ledger.warehouse.code} sub={ledger.warehouse.name} />
              <StatCard label="Tổng QK hồ trong kỳ" value={`${fmt3(ledger.totalQkTon)} tấn`} sub={`${ledger.tankUsages.length} hồ có hóa chất`} />
              <StatCard label="Số mặt hàng hóa chất" value={ledger.summary.length} />
              <StatCard label="Kỳ theo dõi" value={`${fmtDate(from)} – ${fmtDate(to)}`} sub="Đọc trực tiếp từ sổ Kho KDD" />
            </StatGrid>

            {/* Sổ Tồn đầu + Ứng − Dùng = Tồn cuối */}
            <section className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-black text-slate-800">Bảng cân đối hóa chất tại kho {ledger.warehouse.code}</h3>
                <Link href="/dashboard/inventory/transfers" className="text-xs font-bold text-brand-700 hover:underline">
                  Lập phiếu chuyển kho ứng về {ledger.warehouse.code} →
                </Link>
              </div>
              {ledger.summary.length === 0 ? (
                <ListState kind="empty" message="Chưa có phát sinh hóa chất tại kho tổ trong kỳ này" />
              ) : (
                <ResponsiveTableWrapper>
                  <table className="enterprise-table dense min-w-[780px]">
                    <thead>
                      <tr>
                        <th>Mã VT</th>
                        <th>Tên hóa chất</th>
                        <th>ĐVT</th>
                        <th className="text-right">Tồn đầu kỳ</th>
                        <th className="text-right">Ứng về tổ (+)</th>
                        <th className="text-right">Dùng tại hồ (−)</th>
                        <th className="text-right">Tồn cuối kỳ</th>
                        <th className="text-right">BQ / tấn QK</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledger.summary.map((s) => (
                        <tr key={s.item_id}>
                          <td className="font-bold font-code text-slate-800">{s.item_code}</td>
                          <td>{s.item_name}</td>
                          <td>{s.unit}</td>
                          <td className="text-right font-code">{fmt3(s.opening)}</td>
                          <td className="text-right font-code text-emerald-700">{s.received > 0 ? `+${fmt3(s.received)}` : "0"}</td>
                          <td className="text-right font-code text-amber-800">{s.issued > 0 ? fmt3(s.issued) : "0"}</td>
                          <td className={`text-right font-bold font-code ${s.closing <= 0 ? "text-red-600" : "text-slate-900"}`}>{fmt3(s.closing)}</td>
                          <td className="text-right font-code text-slate-600">{s.avg_per_ton_qk != null ? fmt3(s.avg_per_ton_qk) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ResponsiveTableWrapper>
              )}
            </section>

            {/* Chi tiết tiêu hao theo hồ */}
            <section className="space-y-2">
              <h3 className="text-sm font-black text-slate-800">Chi tiết tiêu hao theo từng hồ ({ledger.tankUsages.length} hồ)</h3>
              {ledger.tankUsages.length === 0 ? (
                <ListState kind="empty" message="Chưa có hồ nào ghi nhận hóa chất trong kỳ này" />
              ) : (
                <ResponsiveTableWrapper>
                  <table className="enterprise-table dense min-w-[780px]">
                    <thead>
                      <tr>
                        <th>Hồ · Ngày đđ</th>
                        <th>Chủng loại · Nguồn</th>
                        <th className="text-right">QK NM (kg)</th>
                        <th>Phiếu xuất kho</th>
                        <th>Tóm tắt hóa chất</th>
                        <ExpandHeaderCell />
                      </tr>
                    </thead>
                    <tbody>
                      {ledger.tankUsages.map((t) => {
                        const open = expanded.has(t.tank_id)
                        return (
                          <Fragment key={t.tank_id}>
                            <ExpandableRow
                              colSpan={6}
                              canExpand
                              expanded={open}
                              onToggle={() => setExpanded((p) => { const n = new Set(p); if (n.has(t.tank_id)) n.delete(t.tank_id); else n.add(t.tank_id); return n })}
                              detail={
                                <table className="enterprise-table dense">
                                  <thead>
                                    <tr>
                                      <th>Mã VT</th>
                                      <th>Tên hóa chất</th>
                                      <th className="text-right">C%</th>
                                      <th className="text-right">Cấp xe (kg)</th>
                                      <th className="text-right">Đổ hồ (kg)</th>
                                      <th className="text-right">Tổng dùng (kg)</th>
                                      <th>Lô HC</th>
                                      <th className="text-right">BQ kg/t QK</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {t.items.map((it, idx) => (
                                      <tr key={`${it.slot_code}-${idx}`}>
                                        <td className="font-bold font-code">{it.item_code}</td>
                                        <td>{it.item_name}</td>
                                        <td className="text-right font-code">{it.c_pct != null ? `${it.c_pct}%` : "—"}</td>
                                        <td className="text-right font-code">{it.cap_xe_kg > 0 ? fmt3(it.cap_xe_kg) : "—"}</td>
                                        <td className="text-right font-code">{it.do_ho_kg > 0 ? fmt3(it.do_ho_kg) : "—"}</td>
                                        <td className="text-right font-bold font-code">{fmt3(it.su_dung_kg)}</td>
                                        <td>{it.lo_hc || "—"}</td>
                                        <td className="text-right font-code">{it.avg_per_ton != null ? fmt3(it.avg_per_ton) : "—"}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              }
                            >
                              <td>
                                <Link href={`/dashboard/storage/${t.ngan_id}`} onClick={(e) => e.stopPropagation()} className="font-bold text-slate-800 hover:text-brand-700">{t.ma_ho}</Link>
                                <span className="block text-xs text-slate-500">{fmtDate(t.ngay_danh_dong)}</span>
                              </td>
                              <td>
                                {t.csr || "—"}
                                <span className="block text-xs text-slate-500">{nguonGocLabel(t.nguon_goc)}</span>
                              </td>
                              <td className="text-right font-code">{fmt2(t.quy_kho_kg)}</td>
                              <td className="font-code text-xs font-semibold text-teal-700">{t.issue_doc_code || "—"}</td>
                              <td className="text-xs text-slate-600">
                                {t.items.map((it) => `${it.item_code}: ${fmt3(it.su_dung_kg)} kg`).join(" · ")}
                              </td>
                            </ExpandableRow>
                          </Fragment>
                        )
                      })}
                    </tbody>
                  </table>
                </ResponsiveTableWrapper>
              )}
            </section>
          </>
        )
      ) : (
        /* Sub-tab 2: Theo dõi NH3 cấp xe & lượng trả lại */
        <>
          <StatGrid cols={4}>
            <StatCard label="Số chuyến có cấp NH3" value={nh3Rows.length} />
            <StatCard label="Tổng cấp quy 10%" value={`${fmt3(nh3Totals.cap10)} kg`} />
            <StatCard label="Đã dùng tại hồ (10%)" value={`${fmt3(nh3Totals.used10)} kg`} />
            <StatCard label="Lượng dư / Trả lại (10%)" value={`${fmt3(nh3Totals.tra10)} kg`} valueTone={nh3Totals.tra10 > 0 ? "warn" : "default"} />
          </StatGrid>

          {nh3Rows.length === 0 ? (
            <ListState kind="empty" message="Chưa có chuyến xe Mủ nước nào được cấp NH3 trong khoảng ngày đã chọn" />
          ) : (
            <ResponsiveTableWrapper>
              <table className="enterprise-table dense min-w-[960px]">
                <thead>
                  <tr>
                    <th>Ngày</th>
                    <th>Xe · Chuyến</th>
                    <th>Tài xế · Nguồn</th>
                    <th className="text-right">Lượng cấp</th>
                    <th className="text-right">C%</th>
                    <th className="text-right">Quy 10% (kg)</th>
                    <th>Hồ tiếp nhận</th>
                    <th className="text-right">Đã dùng (10%)</th>
                    <th className="text-right">Dư (10%)</th>
                    <th className="text-right">Dư theo C%</th>
                  </tr>
                </thead>
                <tbody>
                  {nh3Rows.map((r) => (
                    <tr key={r.trip_ref}>
                      <td className="whitespace-nowrap">{fmtDate(r.ngay)}</td>
                      <td className="whitespace-nowrap font-bold text-slate-800">{r.so_xe} · c{r.chuyen}</td>
                      <td>
                        {r.tai_xe || "—"}
                        <span className="block text-xs text-slate-500">{nguonGocLabel(r.nguon_goc)}</span>
                      </td>
                      <td className="text-right font-code">{fmt2(r.nh3_cap_raw)}</td>
                      <td className="text-right font-code">{r.nh3_c_pct}%</td>
                      <td className="text-right font-bold font-code">{fmt3(r.nh3_cap_10_kg)}</td>
                      <td className="text-xs font-semibold text-slate-700">{r.ma_ho_list.length ? r.ma_ho_list.join(", ") : <span className="text-slate-400">Chưa vào hồ</span>}</td>
                      <td className="text-right font-code text-emerald-700">{fmt3(r.nh3_su_dung_10_kg)}</td>
                      <td className={`text-right font-bold font-code ${r.nh3_tra_lai_10_kg > 0 ? "text-amber-700" : "text-slate-400"}`}>
                        {fmt3(r.nh3_tra_lai_10_kg)}
                      </td>
                      <td className="text-right font-code text-slate-500">
                        {r.nh3_tra_lai_raw > 0 ? `${fmt2(r.nh3_tra_lai_raw)} (${r.nh3_c_pct}%)` : "—"}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-bold">
                    <td colSpan={5} className="text-right">Tổng cộng</td>
                    <td className="text-right font-code">{fmt3(nh3Totals.cap10)}</td>
                    <td />
                    <td className="text-right font-code text-emerald-700">{fmt3(nh3Totals.used10)}</td>
                    <td className="text-right font-code text-amber-700">{fmt3(nh3Totals.tra10)}</td>
                    <td />
                  </tr>
                </tbody>
              </table>
            </ResponsiveTableWrapper>
          )}
          {nh3Returns.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-black text-slate-800">Đã xác nhận trả NH3 dư (nút &quot;Đã trả&quot; ở Điều xe)</h3>
              <ResponsiveTableWrapper>
                <table className="enterprise-table dense min-w-[520px]">
                  <thead><tr><th>Ngày</th><th>Xe</th><th className="text-right">Lượng trả (10%)</th><th>Xác nhận lúc</th></tr></thead>
                  <tbody>
                    {nh3Returns.map((r) => (
                      <tr key={r.id}>
                        <td>{fmtDate(r.ngay)}</td>
                        <td className="font-bold">{r.so_xe}</td>
                        <td className="text-right font-code">{fmt3(r.luong_quy10)}</td>
                        <td className="text-xs text-slate-500">{new Date(r.xac_nhan_luc).toLocaleString("vi-VN")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ResponsiveTableWrapper>
            </section>
          )}
        </>
      )}
    </div>
  )
}
