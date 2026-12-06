"use client"

// Tab "Thống kê" — Đề nghị mua vật tư (rule 28 mục Thống kê, rule 29). Mọi KPI / biểu đồ quy USD; bảng / PDF / Excel nguyên tệ.
// Biểu đồ theo skill dataviz: không 2 trục (chi phí và số phiếu là 2 biểu đồ riêng), màu loại phiếu cố định, tooltip mọi mark.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts"
import { BarChart3, Building2, Coins, FileDown, FileSpreadsheet, Loader2, PackageCheck, Search, X } from "lucide-react"
import { authFetch } from "@/lib/auth-fetch"
import { supabase } from "@/lib/supabase"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { matchesSearchQuery } from "@/lib/text-normalize"
import { BO_PHAN_LIST } from "@/lib/bo-phan"
import { ChartTooltip } from "@/lib/chart-theme"
import {
  formatMoney, formatQty, PURCHASE_REQUEST_KIND_LABEL, PURCHASE_REQUEST_KINDS, type PurchaseRequestKind,
} from "@/lib/purchase/types"
import {
  buildPurchaseStatsSummary, fmtStatsDate, ratesNote, statsRowSearchText,
  STATS_DEFAULT_STATUSES, STATS_STATUS_LABEL, STATS_STATUS_OPTIONS,
  type PurchaseStatsResponse,
} from "@/lib/purchase/stats"
import { FilterBar } from "@/app/dashboard/_components/filter-bar"
import { FilterMultiSelect } from "@/app/dashboard/_components/filter-multi-select"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { StatCard, StatGrid } from "@/app/dashboard/_components/doc-ui/stat-card"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { readJson } from "./purchase-client"

/** Màu cố định theo loại (đã chạy validate_palette: PASS light). */
const KIND_COLOR: Record<PurchaseRequestKind, string> = { vat_tu: "#0d9488", gia_cong: "#7c3aed", hon_hop: "#d97706" }
const SERIES = { vatTu: "#0d9488", giaCong: "#7c3aed" }
const AXIS = { fontSize: 11, fill: "#64748b" }
const usd = (n: number) => `$${n.toLocaleString("vi-VN", { maximumFractionDigits: 0 })}`

function downloadBytes(bytes: Uint8Array, name: string, type: string) {
  const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  // Giữ blob 60 giây (thu hồi ngay làm hỏng tải trên mobile).
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

function ChartCard({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-3">
        <h3 className="text-sm font-extrabold text-slate-800">{title}</h3>
        {sub && <p className="text-[11px] text-slate-500">{sub}</p>}
      </div>
      {children}
    </div>
  )
}

function Legend({ items }: { items: { color: string; label: string }[] }) {
  return (
    <div className="mb-2 flex flex-wrap gap-3 text-[11px] text-slate-600">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: i.color }} /> {i.label}
        </span>
      ))}
    </div>
  )
}

export function PurchaseStatsView({ userName }: { userName: string }) {
  const today = getFactoryTodayISO()
  const [from, setFrom] = useState(() => `${today.slice(0, 7)}-01`)
  const [to, setTo] = useState(today)
  const [boPhan, setBoPhan] = useState<string[]>([])
  const [kinds, setKinds] = useState<string[]>([])
  // 20261243 — nguồn chi (phòng ban chi trả), mặc định NMCB; rỗng = mọi nguồn.
  const [nguon, setNguon] = useState<string[]>(["NMCB"])
  const [nguonOptions, setNguonOptions] = useState<string[]>(["NMCB"])
  useEffect(() => {
    void supabase
      .from("departments")
      .select("code, sort_order")
      .eq("is_active", true)
      .order("sort_order")
      .then(({ data }) => setNguonOptions(["NMCB", ...((data || []) as { code: string }[]).map((d) => d.code).filter((c) => c !== "NMCB")]))
  }, [])
  const nguonDefault = nguon.length === 1 && nguon[0] === "NMCB"
  const [statuses, setStatuses] = useState<string[]>([...STATS_DEFAULT_STATUSES])
  const [search, setSearch] = useState("")
  const [topMode, setTopMode] = useState<"cost" | "freq">("cost")
  const [data, setData] = useState<PurchaseStatsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [exporting, setExporting] = useState<"" | "pdf" | "xlsx">("")

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams()
      if (from) qs.set("from", from)
      if (to) qs.set("to", to)
      if (boPhan.length) qs.set("bo_phan", boPhan.join(","))
      if (kinds.length) qs.set("kind", kinds.join(","))
      qs.set("nguon", nguon.join(","))
      qs.set("status", statuses.join(","))
      setData(await readJson<PurchaseStatsResponse>(await authFetch(`/api/purchase/stats?${qs}`)))
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không tải được thống kê")
    } finally {
      setLoading(false)
    }
  }, [from, to, boPhan, kinds, statuses, nguon])

  useEffect(() => { void load() }, [load])

  const rows = useMemo(
    () => (data?.rows || []).filter((r) => !search.trim() || matchesSearchQuery(search, statsRowSearchText(r))),
    [data, search],
  )
  const rates = useMemo(() => data?.rates || { USD: 1 }, [data])
  const summary = useMemo(() => buildPurchaseStatsSummary(rows, rates, { from: from || null, to: to || null }), [rows, rates, from, to])

  const defaultStatuses = statuses.length === STATS_DEFAULT_STATUSES.length && STATS_DEFAULT_STATUSES.every((s) => statuses.includes(s))
  const monthStart = `${today.slice(0, 7)}-01`
  const activeCount = (boPhan.length ? 1 : 0) + (kinds.length ? 1 : 0) + (search ? 1 : 0) + (defaultStatuses ? 0 : 1) + (from !== monthStart || to !== today ? 1 : 0) + (nguonDefault ? 0 : 1)
  const clearFilters = () => {
    setFrom(monthStart); setTo(today); setBoPhan([]); setKinds([]); setSearch(""); setStatuses([...STATS_DEFAULT_STATUSES]); setNguon(["NMCB"])
  }

  const toggleBoPhan = (bp: string) => {
    if (!(BO_PHAN_LIST as readonly string[]).includes(bp)) return
    setBoPhan((prev) => (prev.length === 1 && prev[0] === bp ? [] : [bp]))
  }

  /** Đang xem nhiều nguồn chi ⇒ hiện cột "Nguồn chi" + tổng theo nguồn. */
  const multiNguon = nguon.length !== 1 || summary.byNguon.length > 1
  const exportInput = () => ({
    rows,
    summary,
    rates,
    from: from || null,
    to: to || null,
    nguoiLap: userName,
    ngayLap: today,
    showNguon: multiNguon,
    extraFilters: [
      `Nguồn chi: ${nguon.length ? nguon.join(", ") : "Tất cả"}`,
      ...(boPhan.length ? [`Bộ phận: ${boPhan.join(", ")}`] : []),
      ...(kinds.length ? [`Loại phiếu: ${kinds.map((k) => PURCHASE_REQUEST_KIND_LABEL[k as PurchaseRequestKind]).join(", ")}`] : []),
      ...(!defaultStatuses ? [`Trạng thái: ${statuses.map((s) => STATS_STATUS_LABEL[s as keyof typeof STATS_STATUS_LABEL]).join(", ")}`] : []),
    ],
  })
  const fileBase = `Tong hop de nghi mua ${from || "dau"}_${to || today}`
  const exportPdf = async () => {
    setExporting("pdf")
    try {
      const { buildPurchaseReportPdf } = await import("@/lib/purchase/report-pdf")
      downloadBytes(await buildPurchaseReportPdf(exportInput()), `${fileBase}.pdf`, "application/pdf")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không xuất được PDF")
    } finally { setExporting("") }
  }
  const exportXlsx = async () => {
    setExporting("xlsx")
    try {
      const { buildPurchaseReportXlsx } = await import("@/lib/purchase/report-excel")
      downloadBytes(await buildPurchaseReportXlsx(exportInput()), `${fileBase}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không xuất được Excel")
    } finally { setExporting("") }
  }

  const statusTotal = summary.byStatus.reduce((s, x) => s + x.requests, 0)
  const top = topMode === "cost" ? summary.topByCost : summary.topByFreq
  const stepLabel = summary.timeStep === "day" ? "ngày" : summary.timeStep === "week" ? "tuần" : "tháng"
  const btn = "inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-sm font-bold transition-colors disabled:opacity-50"

  return (
    <div className="space-y-4">
      <FilterBar layout="grid" activeCount={activeCount} gridCols="lg:grid-cols-4 xl:grid-cols-9">
        <div className="flex h-10 w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 focus-within:border-mod-600 sm:col-span-2">
          <Search size={15} className="shrink-0 text-slate-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Số phiếu, vật tư, mã VT, biên bản..." className="w-full min-w-0 bg-transparent text-sm outline-none" />
          {search && <button type="button" aria-label="Xóa tìm kiếm" onClick={() => setSearch("")} className="rounded-md p-1 text-slate-400 hover:bg-slate-100"><X size={13} /></button>}
        </div>
        <input type="date" aria-label="Từ ngày" value={from} onChange={(e) => setFrom(e.target.value)} className="h-10 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-mod-600" />
        <input type="date" aria-label="Đến ngày" value={to} onChange={(e) => setTo(e.target.value)} className="h-10 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-mod-600" />
        <div className="h-10 w-full">
          <FilterMultiSelect placeholder="Tất cả bộ phận" options={[...BO_PHAN_LIST]} selected={boPhan} onChange={setBoPhan} searchPlaceholder="Tìm bộ phận..." fullWidth />
        </div>
        <div className="h-10 w-full">
          <FilterMultiSelect placeholder="Mọi nguồn chi" options={nguonOptions} labels={{ NMCB: "NMCB (Nhà máy)" }} selected={nguon} onChange={setNguon} searchPlaceholder="Tìm phòng ban..." fullWidth />
        </div>
        <div className="h-10 w-full">
          <FilterMultiSelect placeholder="Tất cả loại phiếu" options={[...PURCHASE_REQUEST_KINDS]} labels={PURCHASE_REQUEST_KIND_LABEL} selected={kinds} onChange={setKinds} searchPlaceholder="Tìm loại..." fullWidth />
        </div>
        <div className="h-10 w-full">
          <FilterMultiSelect placeholder="Mọi trạng thái" options={[...STATS_STATUS_OPTIONS]} labels={STATS_STATUS_LABEL} selected={statuses} onChange={setStatuses} searchPlaceholder="Tìm trạng thái..." fullWidth />
        </div>
        <div className="flex items-center gap-2 sm:col-span-2 lg:col-span-4 xl:col-span-9 xl:justify-end">
          <button type="button" onClick={clearFilters} disabled={activeCount === 0} className={`${btn} border-slate-200 bg-white text-slate-600 hover:bg-slate-50`}>
            <X size={14} /> Xóa lọc
          </button>
          <button type="button" onClick={() => void exportPdf()} disabled={!rows.length || !!exporting} className={`${btn} border-brand-600 bg-brand-600 text-white hover:bg-brand-700`}>
            {exporting === "pdf" ? <Loader2 size={14} className="animate-spin" /> : <FileDown size={14} />} Xuất PDF
          </button>
          <button type="button" onClick={() => void exportXlsx()} disabled={!rows.length || !!exporting} className={`${btn} border-slate-200 bg-white text-slate-700 hover:bg-slate-50`}>
            {exporting === "xlsx" ? <Loader2 size={14} className="animate-spin" /> : <FileSpreadsheet size={14} />} Xuất Excel
          </button>
        </div>
      </FilterBar>

      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
        {data?.scope === "mine" && <StatusBadge tone="info" label="Phạm vi: Phiếu của bạn" size="xs" />}
        <span>{ratesNote(rates)} · Chỉ tính phiếu gốc (đã áp phiếu điều chỉnh đã duyệt).</span>
      </div>

      {loading && !data ? (
        <ListState kind="loading" />
      ) : error ? (
        <ListState kind="error" message={error} onRetry={() => void load()} />
      ) : !rows.length ? (
        <ListState kind="empty" message="Không có phiếu đề nghị nào khớp bộ lọc" />
      ) : (
        <>
          <StatGrid cols={4}>
            <StatCard icon={Coins} label="Tổng chi phí đề nghị" value={usd(summary.totalUsd)}
              sub={`Mua vật tư ${usd(summary.vatTuUsd)} · Gia công ${usd(summary.giaCongUsd)}`} />
            <StatCard icon={BarChart3} label="Tần suất đề nghị" value={`${summary.requestCount} phiếu`}
              sub={`${summary.lineCount} dòng · TB ${usd(summary.avgUsdPerRequest)} / phiếu`} />
            <StatCard icon={PackageCheck} label="Tiến độ đã mua" value={`${summary.progressPct.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`}
              sub={`Thực chi ${usd(summary.thucChiUsd)}`} valueTone={summary.progressPct >= 99.9 ? "good" : "default"} />
            <StatCard icon={Building2} label="Bộ phận chi phí cao nhất" value={summary.topBoPhan?.boPhan || "—"}
              sub={summary.topBoPhan ? `${usd(summary.topBoPhan.totalUsd)} · ${summary.topBoPhan.pct.toFixed(1)}%` : undefined} />
          </StatGrid>
          {multiNguon && summary.byNguon.length > 0 && (
            <div className="flex flex-wrap gap-2 text-xs">
              {summary.byNguon.map((n) => (
                <span key={n.nguonChi} className={`rounded-full border px-2.5 py-1 font-semibold ${n.nguonChi === "NMCB" ? "border-slate-200 bg-white text-slate-700" : "border-violet-200 bg-violet-50 text-violet-700"}`}>
                  {n.nguonChi === "NMCB" ? "NMCB (Nhà máy)" : `${n.nguonChi} chi trả`}: {usd(n.usd)} · {n.requests} phiếu
                </span>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <ChartCard title="Chi phí theo bộ phận (USD)" sub="Bấm thanh để lọc nhanh bộ phận đó">
              <Legend items={[{ color: SERIES.vatTu, label: "Mua vật tư" }, { color: SERIES.giaCong, label: "Gia công ngoài" }]} />
              <ResponsiveContainer width="100%" height={Math.max(160, summary.byBoPhan.length * 38 + 30)}>
                <BarChart data={summary.byBoPhan} layout="vertical" margin={{ left: 8, right: 24 }} barCategoryGap={8}>
                  <CartesianGrid horizontal={false} stroke="#e2e8f0" />
                  <XAxis type="number" tick={AXIS} tickFormatter={(v: number) => usd(v)} />
                  <YAxis type="category" dataKey="boPhan" tick={AXIS} width={88} />
                  <Tooltip content={<ChartTooltip />} formatter={(v) => usd(Number(v))} />
                  <Bar dataKey="vatTuUsd" name="Mua vật tư" stackId="a" fill={SERIES.vatTu} stroke="#fff" strokeWidth={1} onClick={(d) => { const bp = (d as { boPhan?: string; payload?: { boPhan?: string } })?.payload?.boPhan || (d as { boPhan?: string })?.boPhan || ""; if (bp) toggleBoPhan(bp) }} cursor="pointer" />
                  <Bar dataKey="giaCongUsd" name="Gia công ngoài" stackId="a" fill={SERIES.giaCong} stroke="#fff" strokeWidth={1} radius={[0, 4, 4, 0]} onClick={(d) => { const bp = (d as { boPhan?: string; payload?: { boPhan?: string } })?.payload?.boPhan || (d as { boPhan?: string })?.boPhan || ""; if (bp) toggleBoPhan(bp) }} cursor="pointer" />
                </BarChart>
              </ResponsiveContainer>
              <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-slate-500">
                {summary.byBoPhan.map((b) => <span key={b.boPhan}>{b.boPhan}: {b.requests} phiếu · {b.pct.toFixed(1)}%</span>)}
              </div>
            </ChartCard>

            <ChartCard title={`Diễn biến theo ${stepLabel}`} sub="Chi phí (USD) và số phiếu — 2 biểu đồ riêng, cùng trục thời gian">
              <ResponsiveContainer width="100%" height={150}>
                <BarChart data={summary.byTime} margin={{ left: 0, right: 8 }}>
                  <CartesianGrid vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={AXIS} />
                  <YAxis tick={AXIS} tickFormatter={(v: number) => usd(v)} width={64} />
                  <Tooltip content={<ChartTooltip />} formatter={(v) => usd(Number(v))} />
                  <Bar dataKey="usd" name="Chi phí" fill={SERIES.vatTu} radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
              <ResponsiveContainer width="100%" height={120}>
                <LineChart data={summary.byTime} margin={{ left: 0, right: 8, top: 8 }}>
                  <CartesianGrid vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={AXIS} />
                  <YAxis tick={AXIS} allowDecimals={false} width={64} />
                  <Tooltip content={<ChartTooltip />} />
                  <Line dataKey="requests" name="Số phiếu" stroke="#334155" strokeWidth={2} dot={{ r: 4 }} />
                </LineChart>
              </ResponsiveContainer>
            </ChartCard>

            <ChartCard title="Cơ cấu theo loại phiếu & trạng thái">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="relative">
                  <ResponsiveContainer width="100%" height={200}>
                    <PieChart>
                      <Tooltip content={<ChartTooltip />} formatter={(v) => usd(Number(v))} />
                      <Pie data={summary.byKind} dataKey="usd" nameKey="label" innerRadius={55} outerRadius={80} paddingAngle={2} stroke="#fff" strokeWidth={2}>
                        {summary.byKind.map((k) => <Cell key={k.kind} fill={KIND_COLOR[k.kind]} />)}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-lg font-extrabold text-slate-800">{usd(summary.totalUsd)}</span>
                    <span className="text-[10px] text-slate-500">tổng</span>
                  </div>
                  <Legend items={summary.byKind.map((k) => ({ color: KIND_COLOR[k.kind], label: `${k.label} · ${k.requests} phiếu` }))} />
                </div>
                <div className="space-y-2">
                  {summary.byStatus.map((s) => {
                    const pct = statusTotal ? (s.requests / statusTotal) * 100 : 0
                    return (
                      <div key={s.status}>
                        <div className="flex justify-between text-xs text-slate-700">
                          <span className="font-semibold">{s.label}</span>
                          <span className="tabular-nums">{s.requests} phiếu · {usd(s.usd)}</span>
                        </div>
                        <div className="mt-1 h-2 rounded-full bg-slate-100">
                          <div className="h-2 rounded-full bg-mod-600" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            </ChartCard>

            <ChartCard title="Top 10 vật tư / dịch vụ">
              <SegmentedTabs
                size="sm"
                items={[{ key: "cost", label: "Theo chi phí" }, { key: "freq", label: "Theo tần suất" }]}
                value={topMode}
                onChange={(k) => setTopMode(k as "cost" | "freq")}
                ariaLabel="Chế độ top vật tư"
              />
              <ResponsiveContainer width="100%" height={Math.max(160, top.length * 30 + 20)}>
                <BarChart data={top.map((t) => ({ ...t, label: t.name.length > 26 ? `${t.name.slice(0, 25)}…` : t.name }))} layout="vertical" margin={{ left: 8, right: 24, top: 8 }}>
                  <CartesianGrid horizontal={false} stroke="#e2e8f0" />
                  <XAxis type="number" tick={AXIS} allowDecimals={false} tickFormatter={(v: number) => (topMode === "cost" ? usd(v) : String(v))} />
                  <YAxis type="category" dataKey="label" tick={AXIS} width={150} />
                  <Tooltip content={<ChartTooltip />} formatter={(v) => (topMode === "cost" ? usd(Number(v)) : `${v} phiếu`)} />
                  <Bar dataKey={topMode === "cost" ? "usd" : "requests"} name={topMode === "cost" ? "Chi phí" : "Số phiếu"} fill={SERIES.vatTu} radius={[0, 4, 4, 0]} maxBarSize={18} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
          </div>

          <ResponsiveTableWrapper>
            <table className="enterprise-table dense min-w-[1280px]">
              <thead>
                <tr>
                  <th>STT</th><th>Số đề nghị</th><th>Ngày lập</th><th>Ngày duyệt</th><th>Loại phiếu</th>{multiNguon && <th>Nguồn chi</th>}<th>Bộ phận</th>
                  <th>Vật tư</th><th>ĐVT</th><th className="text-right">SL</th><th className="text-right">Đơn giá</th>
                  <th className="text-right">Thành tiền</th><th className="text-right">Đã mua</th><th>Số biên bản</th><th>Ghi chú</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={`${r.lineId}`}>
                    <td className="tabular-nums text-slate-500">{i + 1}</td>
                    <td className="whitespace-nowrap">
                      <Link href={`/dashboard/purchase/${r.requestId}`} className="font-code text-xs font-bold text-brand-700 hover:underline">{r.soPhieu}</Link>
                      {r.lapBu && <StatusBadge tone="warn" label="Lập bù" size="xs" className="ml-1" />}
                    </td>
                    <td className="whitespace-nowrap">{fmtStatsDate(r.ngay)}</td>
                    <td className="whitespace-nowrap">{fmtStatsDate(r.ngayDuyet) || "—"}</td>
                    <td className="whitespace-nowrap">{PURCHASE_REQUEST_KIND_LABEL[r.kind]}</td>
                    {multiNguon && <td className="whitespace-nowrap">{r.nguonChi}</td>}
                    <td className="whitespace-nowrap">{r.boPhan || "—"}</td>
                    <td>
                      <div className="font-semibold text-slate-800">{r.itemName}</div>
                      {r.itemCode && <div className="font-code text-[11px] text-slate-500">{r.itemCode}</div>}
                    </td>
                    <td>{r.unit || "—"}</td>
                    <td className="text-right tabular-nums">{formatQty(r.soLuong)}</td>
                    <td className="whitespace-nowrap text-right tabular-nums">{formatMoney(r.donGia, r.loaiTien)} {r.loaiTien}</td>
                    <td className="whitespace-nowrap text-right font-semibold tabular-nums">{formatMoney(r.thanhTien, r.loaiTien)} {r.loaiTien}</td>
                    <td className="text-right tabular-nums">{formatQty(r.daMua)}</td>
                    <td className="text-xs">
                      {r.bienBan.length ? r.bienBan.map((b, k) => (
                        <span key={b.id}>{k > 0 && ", "}<Link href={`/dashboard/maintenance/records/${b.id}`} className="font-code text-brand-700 hover:underline">{b.ma}</Link></span>
                      )) : "—"}
                    </td>
                    <td className="text-xs text-slate-600">{r.ghiChu || ""}</td>
                  </tr>
                ))}
                {summary.totalsByCurrency.map((t) => (
                  <tr key={t.loaiTien} className="bg-slate-50 font-bold">
                    <td colSpan={multiNguon ? 11 : 10} className="text-right">Tổng ({t.loaiTien})</td>
                    <td className="whitespace-nowrap text-right tabular-nums">{formatMoney(t.thanhTien, t.loaiTien)} {t.loaiTien}</td>
                    <td colSpan={3} className="text-xs font-semibold text-slate-600">Thực chi: {formatMoney(t.thucChi, t.loaiTien)} {t.loaiTien}</td>
                  </tr>
                ))}
                {multiNguon && summary.byNguon.map((n) => (
                  <tr key={`ng-${n.nguonChi}`} className="bg-violet-50/50 font-semibold">
                    <td colSpan={11} className="text-right">Tổng nguồn {n.nguonChi} (quy USD)</td>
                    <td className="whitespace-nowrap text-right tabular-nums">{formatMoney(n.usd, "USD")} USD</td>
                    <td colSpan={3} className="text-xs font-normal text-slate-500">Thực chi {formatMoney(n.thucChiUsd, "USD")} USD · {n.requests} phiếu</td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-bold">
                  <td colSpan={multiNguon ? 11 : 10} className="text-right">Tổng quy đổi (USD)</td>
                  <td className="whitespace-nowrap text-right tabular-nums">{formatMoney(summary.totalUsd, "USD")} USD</td>
                  <td colSpan={3} className="text-xs font-normal text-slate-500">{ratesNote(rates)}</td>
                </tr>
              </tbody>
            </table>
          </ResponsiveTableWrapper>
        </>
      )}
    </div>
  )
}
