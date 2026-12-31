"use client"

import { useEffect, useMemo, useState } from "react"
import { calcOrderKg, isUuid, type ExportAssignmentLike, type LotSpecInfo } from "@/lib/export-order-specs"
import { normalizeLotCode } from "@/app/dashboard/product/shared"
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts"
import {
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  FileOutput,
  Leaf,
  Package,
  RotateCcw,
  Truck,
  Users,
  X,
} from "lucide-react"
import { supabase } from "@/lib/supabase"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { CHART_PALETTE, ChartTooltip } from "@/lib/chart-theme"
import { FilterMultiSelect } from "@/app/dashboard/_components/filter-multi-select"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"

export type ExportStatsOrderRow = {
  id: string
  ma_don: string
  ngay: string | null
  customer_id: string | null
  chung_loai: string | null
  loai_banh: number | null
  tong_banh: number | null
  assignments?: ExportAssignmentLike[] | null
  vehicles: unknown[] | null
  trang_thai: string | null
  is_eudr?: boolean | null
  customers?: { ma_kh?: string | null; ten_kh_en?: string | null } | null
}

type DatePreset = "month" | "quarter" | "year" | "all"
type MetricMode = "tan" | "banh" | "orders"
type TableGroupMode = "customer" | "csr" | "month"

const EUDR_COLOR = "#059669"
const NON_EUDR_COLOR = "#1b5590"
const APPROVED_COLOR = "#059669"
const PENDING_COLOR = "#d97706"

function pad2(n: number) {
  return String(n).padStart(2, "0")
}

function getPresetRange(preset: DatePreset): { from: string; to: string } {
  const now = new Date()
  const y = now.getFullYear()
  const m = now.getMonth() + 1
  const today = `${y}-${pad2(m)}-${pad2(now.getDate())}`
  if (preset === "month") {
    return { from: `${y}-${pad2(m)}-01`, to: today }
  }
  if (preset === "quarter") {
    const qStartMonth = Math.floor((m - 1) / 3) * 3 + 1
    return { from: `${y}-${pad2(qStartMonth)}-01`, to: today }
  }
  if (preset === "year") {
    return { from: `${y}-01-01`, to: today }
  }
  return { from: "", to: "" }
}

function formatTon(v: number) {
  return v.toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 2 })
}

function formatInt(v: number) {
  return Math.round(v).toLocaleString("vi-VN")
}

function formatPct(v: number) {
  return `${v.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`
}

function daysBetween(from: string, to: string): number {
  if (!from || !to) return 999
  const a = new Date(from).getTime()
  const b = new Date(to).getTime()
  if (Number.isNaN(a) || Number.isNaN(b)) return 999
  return Math.abs(Math.round((b - a) / 86400000))
}

function isApprovedOrder(o: ExportStatsOrderRow) {
  return (o.trang_thai || "da_phe_duyet") === "da_phe_duyet"
}

export function ExportStatsTab({
  factoryId,
  refreshKey = 0,
}: {
  factoryId: string
  refreshKey?: number
}) {
  const [loading, setLoading] = useState(true)
  const [orders, setOrders] = useState<ExportStatsOrderRow[]>([])
  const [lotById, setLotById] = useState<Map<string, LotSpecInfo>>(() => new Map())
  const [lotByCode, setLotByCode] = useState<Map<string, LotSpecInfo>>(() => new Map())
  const [error, setError] = useState<string | null>(null)
  const [missingEudrCol, setMissingEudrCol] = useState(false)

  // Filters
  const [preset, setPreset] = useState<DatePreset>("year")
  const [fromDate, setFromDate] = useState(() => getPresetRange("year").from)
  const [toDate, setToDate] = useState(() => getPresetRange("year").to)
  const [pickedCustomers, setPickedCustomers] = useState<string[]>([])
  const [pickedCsr, setPickedCsr] = useState<string[]>([])
  const [statusFilter, setStatusFilter] = useState<"all" | "da_phe_duyet" | "cho_phe_duyet">("all")
  const [eudrFilter, setEudrFilter] = useState<"all" | "yes" | "no">("all")

  // Display controls
  const [metric, setMetric] = useState<MetricMode>("tan")
  const [tableGroup, setTableGroup] = useState<TableGroupMode>("customer")

  useEffect(() => {
    let alive = true
    ;(async () => {
      setLoading(true)
      setError(null)
      setMissingEudrCol(false)
      try {
        // Thử select có cột is_eudr; nếu migration chưa chạy thì fallback an toàn để vẫn xem được thống kê
        const { error: probeErr } = await supabase
          .from("export_orders")
          .select("is_eudr")
          .eq("factory_id", factoryId)
          .limit(1)

        const hasEudr = !probeErr
        if (probeErr && /is_eudr|column/i.test(probeErr.message || "")) {
          if (alive) setMissingEudrCol(true)
        }

        const all = await fetchAllPaginated<ExportStatsOrderRow>((from, to) => {
          if (hasEudr) {
            return supabase
              .from("export_orders")
              .select("id,ma_don,ngay,customer_id,chung_loai,loai_banh,tong_banh,assignments,vehicles,trang_thai,is_eudr,customers(ma_kh,ten_kh_en)")
              .eq("factory_id", factoryId)
              .order("ngay", { ascending: false })
              .order("id", { ascending: true })
              .range(from, to) as unknown as PromiseLike<{ data: ExportStatsOrderRow[] | null; error: unknown }>
          }
          return supabase
            .from("export_orders")
            .select("id,ma_don,ngay,customer_id,chung_loai,loai_banh,tong_banh,assignments,vehicles,trang_thai,customers(ma_kh,ten_kh_en)")
            .eq("factory_id", factoryId)
            .order("ngay", { ascending: false })
            .order("id", { ascending: true })
            .range(from, to) as unknown as PromiseLike<{ data: ExportStatsOrderRow[] | null; error: unknown }>
        })
        // Tải loại bành thật từ bảng lots cho các đơn cũ chưa có snapshot a.loai_banh
        const missingIds = new Set<string>()
        const missingCodes = new Set<string>()
        for (const o of all) {
          for (const a of o.assignments || []) {
            if (Number(a.loai_banh) > 0) continue
            if (isUuid(a.lot_id)) missingIds.add(a.lot_id.trim())
            if (a.ma_lo) missingCodes.add(a.ma_lo)
          }
        }
        const nextById = new Map<string, LotSpecInfo>()
        const nextByCode = new Map<string, LotSpecInfo>()
        const idList = [...missingIds]
        const codeList = [...missingCodes]
        const CHUNK = 200
        for (let i = 0; i < idList.length; i += CHUNK) {
          const { data: ls } = await supabase
            .from("lots")
            .select("id,ma_lo,loai_banh")
            .eq("factory_id", factoryId)
            .in("id", idList.slice(i, i + CHUNK))
          for (const l of (ls || []) as LotSpecInfo[]) {
            nextById.set(l.id, l)
            if (l.ma_lo) nextByCode.set(normalizeLotCode(l.ma_lo), l)
          }
        }
        const stillMissingCodes = codeList.filter((c) => !nextByCode.has(normalizeLotCode(c)))
        for (let i = 0; i < stillMissingCodes.length; i += CHUNK) {
          const { data: ls } = await supabase
            .from("lots")
            .select("id,ma_lo,loai_banh")
            .eq("factory_id", factoryId)
            .in("ma_lo", stillMissingCodes.slice(i, i + CHUNK))
          for (const l of (ls || []) as LotSpecInfo[]) {
            nextById.set(l.id, l)
            if (l.ma_lo) nextByCode.set(normalizeLotCode(l.ma_lo), l)
          }
        }
        if (alive) {
          setOrders(all)
          setLotById(nextById)
          setLotByCode(nextByCode)
        }
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : "Không tải được dữ liệu thống kê.")
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [factoryId, refreshKey])

  const applyPreset = (p: DatePreset) => {
    setPreset(p)
    const r = getPresetRange(p)
    setFromDate(r.from)
    setToDate(r.to)
  }

  const resetFilters = () => {
    applyPreset("year")
    setPickedCustomers([])
    setPickedCsr([])
    setStatusFilter("all")
    setEudrFilter("all")
  }

  // Filter options derived from full dataset
  const { customerOpts, customerLabels, csrOpts } = useMemo(() => {
    const cMap = new Map<string, string>()
    const csrSet = new Set<string>()
    for (const o of orders) {
      const code = (o.customers?.ma_kh || o.customers?.ten_kh_en || "Khác").trim()
      const cid = o.customer_id || code
      if (!cMap.has(cid)) cMap.set(cid, o.customers?.ma_kh ? `${o.customers.ma_kh}` : code)
      const csr = (o.chung_loai || "").replace(/\s+/g, "").toUpperCase()
      if (csr) csrSet.add(csr)
    }
    const entries = Array.from(cMap.entries()).sort((a, b) => a[1].localeCompare(b[1], "vi"))
    return {
      customerOpts: entries.map(([id]) => id),
      customerLabels: Object.fromEntries(entries),
      csrOpts: Array.from(csrSet).sort((a, b) => a.localeCompare(b)),
    }
  }, [orders])

  const filtered = useMemo(() => {
    return orders.filter((o) => {
      const iso = (o.ngay || "").slice(0, 10)
      if (fromDate && (!iso || iso < fromDate)) return false
      if (toDate && (!iso || iso > toDate)) return false
      if (pickedCustomers.length > 0) {
        const cid = o.customer_id || (o.customers?.ma_kh || o.customers?.ten_kh_en || "Khác").trim()
        if (!pickedCustomers.includes(cid)) return false
      }
      if (pickedCsr.length > 0) {
        const csr = (o.chung_loai || "").replace(/\s+/g, "").toUpperCase()
        if (!pickedCsr.includes(csr)) return false
      }
      const st = isApprovedOrder(o) ? "da_phe_duyet" : "cho_phe_duyet"
      if (statusFilter !== "all" && st !== statusFilter) return false
      const eudr = o.is_eudr === true
      if (eudrFilter === "yes" && !eudr) return false
      if (eudrFilter === "no" && eudr) return false
      return true
    })
  }, [orders, fromDate, toDate, pickedCustomers, pickedCsr, statusFilter, eudrFilter])

  const activeFilterCount =
    (pickedCustomers.length > 0 ? 1 : 0) +
    (pickedCsr.length > 0 ? 1 : 0) +
    (statusFilter !== "all" ? 1 : 0) +
    (eudrFilter !== "all" ? 1 : 0) +
    (preset !== "year" ? 1 : 0)

  // Compute all KPIs, chart series, and breakdown tables
  const stats = useMemo(() => {
    let totalOrders = 0
    let approvedOrders = 0
    let pendingOrders = 0
    let totalBanh = 0
    let totalKg = 0
    let totalVehicles = 0
    let eudrOrders = 0
    let eudrBanh = 0
    let eudrKg = 0
    const custSet = new Set<string>()

    const useDaily = Boolean(fromDate && toDate && daysBetween(fromDate, toDate) <= 45)
    const timeBuckets = new Map<
      string,
      { label: string; eudrKg: number; nonEudrKg: number; eudrBanh: number; nonEudrBanh: number; eudrOrders: number; nonEudrOrders: number }
    >()

    type AggRow = {
      key: string
      label: string
      sub?: string
      orders: number
      approved: number
      pending: number
      banh: number
      kg: number
      vehicles: number
      eudrBanh: number
      eudrKg: number
      eudrOrders: number
    }
    const byCustomer = new Map<string, AggRow>()
    const byCsr = new Map<string, AggRow>()
    const byMonth = new Map<string, AggRow>()

    const bump = (map: Map<string, AggRow>, key: string, label: string, sub: string | undefined, o: ExportStatsOrderRow, banh: number, kg: number, veh: number, eudr: boolean, approved: boolean) => {
      const cur = map.get(key) || {
        key,
        label,
        sub,
        orders: 0,
        approved: 0,
        pending: 0,
        banh: 0,
        kg: 0,
        vehicles: 0,
        eudrBanh: 0,
        eudrKg: 0,
        eudrOrders: 0,
      }
      cur.orders += 1
      if (approved) cur.approved += 1
      else cur.pending += 1
      cur.banh += banh
      cur.kg += kg
      cur.vehicles += veh
      if (eudr) {
        cur.eudrBanh += banh
        cur.eudrKg += kg
        cur.eudrOrders += 1
      }
      map.set(key, cur)
    }

    for (const o of filtered) {
      const banh = Number(o.tong_banh || 0)
      const kg = calcOrderKg(o, { lotById, canonicalLotByCode: lotByCode })
      const veh = Array.isArray(o.vehicles) ? o.vehicles.length : 0
      const eudr = o.is_eudr === true
      const approved = isApprovedOrder(o)
      const iso = (o.ngay || "").slice(0, 10)
      const custCode = (o.customers?.ma_kh || o.customers?.ten_kh_en || "Khác").trim()
      const custKey = o.customer_id || custCode
      const csr = (o.chung_loai || "Khác").replace(/\s+/g, "").toUpperCase() || "KHÁC"

      totalOrders += 1
      if (approved) approvedOrders += 1
      else pendingOrders += 1
      totalBanh += banh
      totalKg += kg
      totalVehicles += veh
      custSet.add(custKey)
      if (eudr) {
        eudrOrders += 1
        eudrBanh += banh
        eudrKg += kg
      }

      if (iso) {
        const tKey = useDaily ? iso : iso.slice(0, 7)
        const tLabel = useDaily ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : `T${parseInt(iso.slice(5, 7), 10)}/${iso.slice(2, 4)}`
        const tb = timeBuckets.get(tKey) || {
          label: tLabel,
          eudrKg: 0,
          nonEudrKg: 0,
          eudrBanh: 0,
          nonEudrBanh: 0,
          eudrOrders: 0,
          nonEudrOrders: 0,
        }
        if (eudr) {
          tb.eudrKg += kg
          tb.eudrBanh += banh
          tb.eudrOrders += 1
        } else {
          tb.nonEudrKg += kg
          tb.nonEudrBanh += banh
          tb.nonEudrOrders += 1
        }
        timeBuckets.set(tKey, tb)

        const mKey = iso.slice(0, 7)
        const mLabel = `Tháng ${parseInt(iso.slice(5, 7), 10)}/${iso.slice(0, 4)}`
        bump(byMonth, mKey, mLabel, undefined, o, banh, kg, veh, eudr, approved)
      }

      bump(byCustomer, custKey, custCode, o.customers?.ten_kh_en || undefined, o, banh, kg, veh, eudr, approved)
      bump(byCsr, csr, csr, undefined, o, banh, kg, veh, eudr, approved)
    }

    const totalTan = totalKg / 1000
    const eudrTan = eudrKg / 1000
    const eudrPct = totalKg > 0 ? (eudrKg / totalKg) * 100 : 0

    const timeline = Array.from(timeBuckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, b]) => ({
        label: b.label,
        eudr: metric === "tan" ? +(b.eudrKg / 1000).toFixed(2) : metric === "banh" ? b.eudrBanh : b.eudrOrders,
        nonEudr: metric === "tan" ? +(b.nonEudrKg / 1000).toFixed(2) : metric === "banh" ? b.nonEudrBanh : b.nonEudrOrders,
      }))

    const customerRows = Array.from(byCustomer.values()).sort((a, b) => b.kg - a.kg)
    const csrRows = Array.from(byCsr.values()).sort((a, b) => b.kg - a.kg)
    const monthRows = Array.from(byMonth.values()).sort((a, b) => b.key.localeCompare(a.key))

    const customerChart = customerRows.slice(0, 8).map((c) => ({
      name: c.label.length > 14 ? `${c.label.slice(0, 12)}…` : c.label,
      eudr: metric === "tan" ? +(c.eudrKg / 1000).toFixed(2) : metric === "banh" ? c.eudrBanh : c.eudrOrders,
      nonEudr:
        metric === "tan"
          ? +((c.kg - c.eudrKg) / 1000).toFixed(2)
          : metric === "banh"
            ? Math.max(0, c.banh - c.eudrBanh)
            : c.orders - c.eudrOrders,
    }))

    const csrChart = csrRows.map((c) => ({
      name: c.label,
      tan: +(c.kg / 1000).toFixed(2),
      banh: c.banh,
      orders: c.orders,
    }))

    const eudrPie = [
      { name: "Hàng EUDR", value: metric === "tan" ? +eudrTan.toFixed(2) : metric === "banh" ? eudrBanh : eudrOrders, color: EUDR_COLOR },
      {
        name: "Hàng thường",
        value: metric === "tan" ? +((totalKg - eudrKg) / 1000).toFixed(2) : metric === "banh" ? totalBanh - eudrBanh : totalOrders - eudrOrders,
        color: NON_EUDR_COLOR,
      },
    ].filter((x) => x.value > 0)

    const statusPie = [
      { name: "Đã phê duyệt", value: approvedOrders, color: APPROVED_COLOR },
      { name: "Chờ phê duyệt", value: pendingOrders, color: PENDING_COLOR },
    ].filter((x) => x.value > 0)

    return {
      totalOrders,
      approvedOrders,
      pendingOrders,
      totalBanh,
      totalTan,
      totalVehicles,
      customerCount: custSet.size,
      eudrOrders,
      eudrBanh,
      eudrTan,
      eudrPct,
      useDaily,
      timeline,
      customerRows,
      csrRows,
      monthRows,
      customerChart,
      csrChart,
      eudrPie,
      statusPie,
      totalKg,
    }
  }, [filtered, fromDate, toDate, metric, lotById, lotByCode])

  const metricUnit = metric === "tan" ? "tấn" : metric === "banh" ? "bành" : "đơn"
  const activeTableRows =
    tableGroup === "customer" ? stats.customerRows : tableGroup === "csr" ? stats.csrRows : stats.monthRows

  if (loading) {
    return <ListState kind="loading" />
  }

  if (error) {
    return <ListState kind="error" message={error} />
  }

  return (
    <div className="space-y-4">
      {missingEudrCol && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-800">
          Cơ sở dữ liệu chưa có cột <b>is_eudr</b>. Vui lòng chạy migration{" "}
          <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[11px]">
            supabase/migrations/20261279_export_orders_is_eudr.sql
          </code>{" "}
          để lưu & thống kê chính xác Hàng EUDR (Có/Không).
        </div>
      )}

      {/* ── Bộ lọc đa chiều thân thiện Mobile ── */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4 space-y-3">
        {/* Preset thời gian + Metric toggle */}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            <Calendar size={14} className="text-mod-600 shrink-0 mr-0.5" />
            {(
              [
                { k: "month", l: "Tháng này" },
                { k: "quarter", l: "Quý này" },
                { k: "year", l: "Năm nay" },
                { k: "all", l: "Tất cả" },
              ] as const
            ).map((p) => (
              <button
                key={p.k}
                type="button"
                onClick={() => applyPreset(p.k)}
                className={`rounded-xl px-2.5 py-1.5 text-xs font-bold transition-all ${
                  preset === p.k
                    ? "bg-[#1b5590] text-white shadow-xs"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {p.l}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 w-fit">
            {(
              [
                { k: "tan", l: "Tấn" },
                { k: "banh", l: "Bành" },
                { k: "orders", l: "Số đơn" },
              ] as const
            ).map((m) => (
              <button
                key={m.k}
                type="button"
                onClick={() => setMetric(m.k)}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-all ${
                  metric === m.k ? "bg-white text-[#1b5590] shadow-xs" : "text-slate-500 hover:text-slate-700"
                }`}
              >
                {m.l}
              </button>
            ))}
          </div>
        </div>

        {/* Inputs grid */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <input
            type="date"
            value={fromDate}
            onChange={(e) => {
              setPreset("all")
              setFromDate(e.target.value)
            }}
            title="Từ ngày"
            className="h-9.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium outline-none focus:border-mod-600 focus:bg-white"
          />
          <input
            type="date"
            value={toDate}
            onChange={(e) => {
              setPreset("all")
              setToDate(e.target.value)
            }}
            title="Đến ngày"
            className="h-9.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium outline-none focus:border-mod-600 focus:bg-white"
          />
          <FilterMultiSelect
            fullWidth
            options={customerOpts}
            labels={customerLabels}
            selected={pickedCustomers}
            onChange={setPickedCustomers}
            placeholder="Khách hàng"
            searchPlaceholder="Tìm KH..."
          />
          <FilterMultiSelect
            fullWidth
            options={csrOpts}
            selected={pickedCsr}
            onChange={setPickedCsr}
            placeholder="Chủng loại CSR"
            searchPlaceholder="Tìm CSR..."
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            className="h-9.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-slate-700 outline-none focus:border-mod-600 focus:bg-white"
          >
            <option value="all">Tất cả trạng thái</option>
            <option value="da_phe_duyet">Đã phê duyệt</option>
            <option value="cho_phe_duyet">Chờ phê duyệt</option>
          </select>
          <div className="flex items-center gap-1.5">
            <select
              value={eudrFilter}
              onChange={(e) => setEudrFilter(e.target.value as typeof eudrFilter)}
              className="h-9.5 min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-slate-700 outline-none focus:border-emerald-600 focus:bg-white"
            >
              <option value="all">Tất cả EUDR</option>
              <option value="yes">Có EUDR</option>
              <option value="no">Không EUDR</option>
            </select>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={resetFilters}
                title="Đặt lại bộ lọc"
                className="flex h-9.5 w-9.5 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:border-red-300 hover:text-red-600"
              >
                <RotateCcw size={14} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── 4 Thẻ KPI tổng hợp ── */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-blue-200/80 bg-gradient-to-br from-blue-50 via-white to-sky-50/60 p-3.5 shadow-sm sm:p-4">
          <div className="flex items-center gap-2 text-xs font-bold text-[#1b5590]">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#1b5590] text-white">
              <FileOutput size={16} />
            </span>
            <span>Tổng đơn xuất</span>
          </div>
          <div className="mt-2.5 text-xl font-extrabold text-slate-900 sm:text-2xl">
            {formatInt(stats.totalOrders)}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1">
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 border border-emerald-200/80">
              <CheckCircle2 size={10} /> {stats.approvedOrders} duyệt
            </span>
            {stats.pendingOrders > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700 border border-amber-200/80">
                <Clock size={10} /> {stats.pendingOrders} chờ
              </span>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-indigo-200/80 bg-gradient-to-br from-indigo-50 via-white to-blue-50/60 p-3.5 shadow-sm sm:p-4">
          <div className="flex items-center gap-2 text-xs font-bold text-indigo-800">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-600 text-white">
              <Package size={16} />
            </span>
            <span>Sản lượng xuất</span>
          </div>
          <div className="mt-2.5 text-xl font-extrabold text-slate-900 sm:text-2xl">
            {formatTon(stats.totalTan)} <span className="text-sm font-bold text-slate-500">tấn</span>
          </div>
          <div className="mt-1 text-xs font-semibold text-indigo-700">
            {formatInt(stats.totalBanh)} bành
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-200/90 bg-gradient-to-br from-emerald-50 via-white to-teal-50/70 p-3.5 shadow-sm sm:p-4">
          <div className="flex items-center gap-2 text-xs font-bold text-emerald-800">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-600 text-white">
              <Leaf size={16} />
            </span>
            <span>Hàng EUDR</span>
          </div>
          <div className="mt-2.5 text-xl font-extrabold text-emerald-950 sm:text-2xl">
            {formatTon(stats.eudrTan)} <span className="text-sm font-bold text-emerald-700/80">tấn</span>
          </div>
          <div className="mt-1.5 flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-emerald-100">
              <div
                className="h-full rounded-full bg-emerald-600 transition-all duration-500"
                style={{ width: `${Math.min(100, stats.eudrPct)}%` }}
              />
            </div>
            <span className="text-[11px] font-extrabold text-emerald-700">{formatPct(stats.eudrPct)}</span>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-gradient-to-br from-slate-50 via-white to-cyan-50/50 p-3.5 shadow-sm sm:p-4">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-700 text-white">
              <Truck size={16} />
            </span>
            <span>Xe & Khách hàng</span>
          </div>
          <div className="mt-2.5 text-xl font-extrabold text-slate-900 sm:text-2xl">
            {formatInt(stats.totalVehicles)} <span className="text-sm font-bold text-slate-500">xe</span>
          </div>
          <div className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-slate-500">
            <Users size={12} /> {stats.customerCount} khách hàng
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-400">
          Không có dữ liệu xuất hàng phù hợp bộ lọc.
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={resetFilters}
              className="mt-2 inline-flex items-center gap-1 rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-200"
            >
              <X size={12} /> Xóa bộ lọc
            </button>
          )}
        </div>
      ) : (
        <>
          {/* ── Biểu đồ 1: Xu hướng theo thời gian (EUDR vs Thường) ── */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-extrabold text-slate-800 sm:text-base">
                  <BarChart3 size={17} className="text-[#1b5590]" />
                  Xu hướng xuất hàng theo {stats.useDaily ? "ngày" : "tháng"}
                </h3>
                <p className="text-xs text-slate-400">So sánh Hàng EUDR và Hàng thường ({metricUnit})</p>
              </div>
            </div>
            <div className="h-64 sm:h-72">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={stats.timeline} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="expStatEudr" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={EUDR_COLOR} stopOpacity={0.35} />
                      <stop offset="100%" stopColor={EUDR_COLOR} stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="expStatNon" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={NON_EUDR_COLOR} stopOpacity={0.28} />
                      <stop offset="100%" stopColor={NON_EUDR_COLOR} stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: "#64748b" }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={44} />
                  <Tooltip content={<ChartTooltip />} />
                  <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />
                  <Area
                    type="monotone"
                    dataKey="eudr"
                    name={`Hàng EUDR (${metricUnit})`}
                    stroke={EUDR_COLOR}
                    strokeWidth={2.5}
                    fill="url(#expStatEudr)"
                    dot={{ r: 3, fill: "#fff", stroke: EUDR_COLOR, strokeWidth: 2 }}
                    activeDot={{ r: 5 }}
                  />
                  <Area
                    type="monotone"
                    dataKey="nonEudr"
                    name={`Hàng thường (${metricUnit})`}
                    stroke={NON_EUDR_COLOR}
                    strokeWidth={2.5}
                    fill="url(#expStatNon)"
                    dot={{ r: 3, fill: "#fff", stroke: NON_EUDR_COLOR, strokeWidth: 2 }}
                    activeDot={{ r: 5 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* ── Biểu đồ 2 & 3: Khách hàng + Chủng loại CSR ── */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
              <h3 className="text-sm font-extrabold text-slate-800 sm:text-base">Theo Khách hàng</h3>
              <p className="mb-3 text-xs text-slate-400">Tách Hàng EUDR & Hàng thường ({metricUnit})</p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={stats.customerChart} layout="vertical" margin={{ top: 4, right: 16, left: 4, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />
                    <XAxis type="number" tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} />
                    <YAxis type="category" dataKey="name" tick={{ fontSize: 11, fontWeight: 700, fill: "#334155" }} axisLine={false} tickLine={false} width={78} />
                    <Tooltip content={<ChartTooltip />} />
                    <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />
                    <Bar dataKey="eudr" stackId="a" name={`EUDR (${metricUnit})`} fill={EUDR_COLOR} radius={[0, 0, 0, 0]} maxBarSize={24} />
                    <Bar dataKey="nonEudr" stackId="a" name={`Thường (${metricUnit})`} fill={NON_EUDR_COLOR} radius={[0, 6, 6, 0]} maxBarSize={24} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
              <h3 className="text-sm font-extrabold text-slate-800 sm:text-base">Theo Chủng loại CSR</h3>
              <p className="mb-3 text-xs text-slate-400">Sản lượng xuất theo từng hạng ({metricUnit})</p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={stats.csrChart} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fontWeight: 700, fill: "#475569" }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={44} />
                    <Tooltip content={<ChartTooltip />} />
                    <Bar dataKey={metric} name={`Sản lượng (${metricUnit})`} radius={[8, 8, 0, 0]} maxBarSize={42}>
                      {stats.csrChart.map((_, i) => (
                        <Cell key={i} fill={CHART_PALETTE[i % CHART_PALETTE.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* ── Biểu đồ 4: 2 Donut (EUDR & Trạng thái duyệt) ── */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
              <h3 className="text-sm font-extrabold text-slate-800 sm:text-base">Tỷ trọng Hàng EUDR</h3>
              <p className="mb-2 text-xs text-slate-400">Phân bổ Có EUDR / Không EUDR ({metricUnit})</p>
              <div className="relative h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={stats.eudrPie}
                      cx="50%"
                      cy="46%"
                      innerRadius={52}
                      outerRadius={78}
                      paddingAngle={3}
                      dataKey="value"
                    >
                      {stats.eudrPie.map((entry, idx) => (
                        <Cell key={idx} fill={entry.color} stroke="#fff" strokeWidth={2} />
                      ))}
                    </Pie>
                    <Tooltip content={<ChartTooltip />} />
                    <Legend verticalAlign="bottom" iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11.5 }} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-x-0 top-[40%] flex flex-col items-center">
                  <span className="text-lg font-extrabold text-emerald-700">{formatPct(stats.eudrPct)}</span>
                  <span className="text-[10px] font-semibold text-slate-400">EUDR</span>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
              <h3 className="text-sm font-extrabold text-slate-800 sm:text-base">Trạng thái phê duyệt</h3>
              <p className="mb-2 text-xs text-slate-400">Tỷ lệ đơn Đã duyệt / Chờ duyệt</p>
              <div className="relative h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={stats.statusPie}
                      cx="50%"
                      cy="46%"
                      innerRadius={52}
                      outerRadius={78}
                      paddingAngle={3}
                      dataKey="value"
                    >
                      {stats.statusPie.map((entry, idx) => (
                        <Cell key={idx} fill={entry.color} stroke="#fff" strokeWidth={2} />
                      ))}
                    </Pie>
                    <Tooltip content={<ChartTooltip />} />
                    <Legend verticalAlign="bottom" iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11.5 }} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-x-0 top-[40%] flex flex-col items-center">
                  <span className="text-lg font-extrabold text-slate-800">{stats.totalOrders}</span>
                  <span className="text-[10px] font-semibold text-slate-400">đơn</span>
                </div>
              </div>
            </div>
          </div>

          {/* ── Bảng chi tiết (Mobile Cards + Desktop Table) ── */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="text-sm font-extrabold text-slate-800 sm:text-base">Bảng tổng hợp chi tiết</h3>
              <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 w-fit">
                {(
                  [
                    { k: "customer", l: "Khách hàng" },
                    { k: "csr", l: "Chủng loại" },
                    { k: "month", l: "Tháng" },
                  ] as const
                ).map((g) => (
                  <button
                    key={g.k}
                    type="button"
                    onClick={() => setTableGroup(g.k)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-all ${
                      tableGroup === g.k ? "bg-white text-[#1b5590] shadow-xs" : "text-slate-500 hover:text-slate-700"
                    }`}
                  >
                    {g.l}
                  </button>
                ))}
              </div>
            </div>

            {/* Mobile Card List */}
            <div className="space-y-2 md:hidden">
              {activeTableRows.map((r) => {
                const share = stats.totalKg > 0 ? (r.kg / stats.totalKg) * 100 : 0
                const eudrShare = r.kg > 0 ? (r.eudrKg / r.kg) * 100 : 0
                return (
                  <div key={r.key} className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-extrabold text-slate-800 truncate">{r.label}</div>
                        {r.sub && <div className="text-[11px] text-slate-400 truncate">{r.sub}</div>}
                      </div>
                      <span className="shrink-0 rounded-full bg-blue-100 px-2 py-0.5 text-[10.5px] font-bold text-[#144171]">
                        {formatPct(share)}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-lg bg-white p-1.5 border border-slate-100">
                        <div className="text-[9.5px] text-slate-400">Đơn</div>
                        <div className="text-xs font-extrabold text-slate-700">{r.orders}</div>
                      </div>
                      <div className="rounded-lg bg-white p-1.5 border border-slate-100">
                        <div className="text-[9.5px] text-slate-400">Bành</div>
                        <div className="text-xs font-extrabold text-slate-700">{formatInt(r.banh)}</div>
                      </div>
                      <div className="rounded-lg bg-white p-1.5 border border-slate-100">
                        <div className="text-[9.5px] text-slate-400">Tấn</div>
                        <div className="text-xs font-extrabold text-[#1b5590]">{formatTon(r.kg / 1000)}</div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-500">
                        Duyệt: <b className="text-emerald-700">{r.approved}</b> · Chờ: <b className="text-amber-600">{r.pending}</b>
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 border border-emerald-200">
                        <Leaf size={10} /> EUDR: {formatPct(eudrShare)}
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block">
              <ResponsiveTableWrapper>
                <table className="enterprise-table dense">
                  <thead>
                    <tr>
                      <th>{tableGroup === "customer" ? "Khách hàng" : tableGroup === "csr" ? "Chủng loại" : "Tháng"}</th>
                      <th className="text-right">Số đơn</th>
                      <th className="text-right">Đã duyệt</th>
                      <th className="text-right">Chờ duyệt</th>
                      <th className="text-right">Xe</th>
                      <th className="text-right">Tổng bành</th>
                      <th className="text-right">Khối lượng (tấn)</th>
                      <th className="text-right">Tỷ trọng</th>
                      <th className="text-right">Tỷ lệ EUDR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeTableRows.map((r) => {
                      const share = stats.totalKg > 0 ? (r.kg / stats.totalKg) * 100 : 0
                      const eudrShare = r.kg > 0 ? (r.eudrKg / r.kg) * 100 : 0
                      return (
                        <tr key={r.key}>
                          <td>
                            <div className="font-bold text-slate-800">{r.label}</div>
                            {r.sub && <div className="text-[11px] text-slate-400">{r.sub}</div>}
                          </td>
                          <td className="text-right font-semibold">{r.orders}</td>
                          <td className="text-right text-emerald-700 font-semibold">{r.approved}</td>
                          <td className="text-right text-amber-600 font-semibold">{r.pending}</td>
                          <td className="text-right text-slate-600">{r.vehicles}</td>
                          <td className="text-right font-semibold">{formatInt(r.banh)}</td>
                          <td className="text-right font-extrabold text-[#1b5590]">{formatTon(r.kg / 1000)}</td>
                          <td className="text-right text-slate-600">{formatPct(share)}</td>
                          <td className="text-right">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                                eudrShare > 0 ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-slate-100 text-slate-500"
                              }`}
                            >
                              {formatPct(eudrShare)}
                            </span>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-50 font-extrabold text-slate-800">
                      <td className="px-3 py-2.5">Tổng cộng</td>
                      <td className="px-3 py-2.5 text-right">{stats.totalOrders}</td>
                      <td className="px-3 py-2.5 text-right text-emerald-700">{stats.approvedOrders}</td>
                      <td className="px-3 py-2.5 text-right text-amber-600">{stats.pendingOrders}</td>
                      <td className="px-3 py-2.5 text-right">{stats.totalVehicles}</td>
                      <td className="px-3 py-2.5 text-right">{formatInt(stats.totalBanh)}</td>
                      <td className="px-3 py-2.5 text-right text-[#1b5590]">{formatTon(stats.totalTan)}</td>
                      <td className="px-3 py-2.5 text-right">100%</td>
                      <td className="px-3 py-2.5 text-right text-emerald-700">{formatPct(stats.eudrPct)}</td>
                    </tr>
                  </tfoot>
                </table>
              </ResponsiveTableWrapper>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
