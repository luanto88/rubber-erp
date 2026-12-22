"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { BarChart3, BadgeCheck, Box, FileOutput, Package, Truck, Warehouse } from "lucide-react"
import { hasPermission } from "@/lib/auth"
import { formatKg, formatCompact, formatPercent } from "@/lib/chart-theme"
import { makeNguonResolver, suffixOfMaLo } from "@/lib/lot-source"
import {
  getCurrentRanges,
  getRawStockBreakdown,
  getFinishedGoodsStockSummary,
  getYearFinishedGoodsTxRows,
  getYearProductionRows,
  getRecentExportOrdersWithCustomers,
  getCurrentMonthQualitySummary,
  getFactorySuffixes,
  prodRowKho,
  prodRowOrigin,
  originFromNguonLabel,
  emptyOriginBreakdown,
  addOriginValue,
  ORIGIN_STYLE,
  type OriginBreakdown,
  type OriginGroup,
  type WidgetProps,
} from "./widget-shared"
import { AnimatedNumber } from "./animated-number"

type CsrItem = { csr: string; val: number }
type CustomerItem = { id: string; code: string; banh: number; orders: number }
type RateItem = { label: string; rate: number; origin?: OriginGroup }

type TileData = {
  num: number | null
  sub?: string
  breakdown?: OriginBreakdown
  csrItems?: CsrItem[]
  customerItems?: CustomerItem[]
  originRates?: RateItem[]
  csrRates?: RateItem[]
}

type TileKey = "ton-nl" | "ton-tp" | "tp-thang" | "sl-thang" | "xh-thang" | "cl-thang"

type TileDef = {
  key: TileKey
  label: string
  icon: typeof Package
  href: string
  format: (n: number) => string
  load: () => Promise<TileData>
}

type TileResult = TileData | "error"

function formatCsrShort(raw: string) {
  const v = (raw || "").trim().toUpperCase()
  if (!v) return "—"
  return /^(CSR|SVR)/i.test(v) ? v : `CSR${v}`
}

function TileWatermark({ kind }: { kind: TileKey }) {
  switch (kind) {
    case "ton-nl":
      return (
        <svg viewBox="0 0 120 120" fill="none" stroke="currentColor" strokeWidth="2.2" className="pointer-events-none absolute -right-2 -bottom-2 h-24 w-24 text-slate-600/15 sm:h-28 sm:w-28">
          <path d="M52 24c10 14 18 24 18 35a18 18 0 1 1-36 0c0-11 8-21 18-35z" />
          <path d="M84 48c7 10 12 17 12 25a12 12 0 1 1-24 0c0-8 5-15 12-25z" />
          <path d="M26 98c18-10 34 6 52-4s28-4 36 4" strokeWidth="2.5" opacity="0.7" />
        </svg>
      )
    case "ton-tp":
      return (
        <svg viewBox="0 0 120 120" fill="none" stroke="currentColor" strokeWidth="2" className="pointer-events-none absolute -right-1 -bottom-2 h-24 w-24 text-emerald-200/18 sm:h-28 sm:w-28">
          <path d="M24 72l36-18 36 18v24L60 114 24 96z" />
          <path d="M24 72l36 18 36-18M60 90v24" />
          <path d="M72 18c18 2 32 14 34 32-18-2-32-14-34-32z" opacity="0.75" />
          <path d="M72 18l34 32" opacity="0.6" />
        </svg>
      )
    case "tp-thang":
      return (
        <svg viewBox="0 0 120 120" fill="none" stroke="currentColor" strokeWidth="2.2" className="pointer-events-none absolute -right-1 -bottom-1 h-24 w-24 text-teal-700/14 sm:h-28 sm:w-28">
          <path d="M36 38l28-14 28 14v32L64 84 36 70z" />
          <path d="M36 38l28 14 28-14M64 52v32" />
          <rect x="20" y="76" width="32" height="28" rx="4" />
          <path d="M28 84h16M28 92h10" />
        </svg>
      )
    case "sl-thang":
      return (
        <svg viewBox="0 0 120 120" fill="none" stroke="currentColor" strokeWidth="2.4" className="pointer-events-none absolute -right-1 -bottom-1 h-24 w-24 text-amber-700/18 sm:h-28 sm:w-28">
          <path d="M62 12c20 4 34 18 36 38-20-4-34-18-36-38z" opacity="0.65" />
          <path d="M62 12l36 38" opacity="0.5" />
          <path d="M26 98l22-22 18 14 32-34" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M84 56h14v14" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    case "xh-thang":
      return (
        <svg viewBox="0 0 120 120" fill="none" stroke="currentColor" strokeWidth="2.2" className="pointer-events-none absolute -right-1 -bottom-1 h-24 w-24 text-indigo-700/14 sm:h-28 sm:w-28">
          <rect x="22" y="54" width="48" height="32" rx="4" />
          <path d="M70 64h18l12 12v10H70z" />
          <circle cx="38" cy="92" r="7" />
          <circle cx="84" cy="92" r="7" />
          <path d="M12 64h6M8 74h10M14 84h4" strokeLinecap="round" />
          <path d="M56 26l18-9 18 9v18L74 53 56 44z" opacity="0.7" />
        </svg>
      )
    case "cl-thang":
    default:
      return (
        <svg viewBox="0 0 120 120" fill="none" stroke="currentColor" strokeWidth="2.2" className="pointer-events-none absolute -right-2 -bottom-2 h-24 w-24 text-emerald-700/15 sm:h-28 sm:w-28">
          <circle cx="72" cy="70" r="34" strokeDasharray="8 6" />
          <path d="M56 96c0-20 12-34 30-38-2 20-12 34-30 38z" />
          <path d="M56 96l26-30" />
          <path d="M40 52l6 6 12-12" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" opacity="0.65" />
        </svg>
      )
  }
}

function TileSurfaceStyle(key: TileKey): {
  card: string
  iconWrap: string
  title: string
  value: string
  sub: string
  dark?: boolean
} {
  switch (key) {
    case "ton-nl":
      return {
        card: "border-slate-200/90 bg-gradient-to-br from-slate-100 via-sky-50/80 to-slate-200/70",
        iconWrap: "bg-slate-600/80 text-white shadow-sm",
        title: "text-slate-700",
        value: "text-slate-900",
        sub: "text-slate-500",
      }
    case "ton-tp":
      return {
        card: "border-[#1c3a32] bg-gradient-to-br from-[#2f5d52] via-[#264c43] to-[#1c3a32] text-white shadow-emerald-950/15",
        iconWrap: "bg-white text-[#2f5d52] shadow-sm",
        title: "text-emerald-50",
        value: "text-white",
        sub: "text-emerald-100/80",
        dark: true,
      }
    case "tp-thang":
      return {
        card: "border-teal-200/80 bg-gradient-to-br from-teal-50 via-emerald-50/75 to-cyan-50/80",
        iconWrap: "bg-gradient-to-br from-teal-500 to-emerald-600 text-white shadow-sm",
        title: "text-teal-900",
        value: "text-teal-950",
        sub: "text-teal-700/80",
      }
    case "sl-thang":
      return {
        card: "border-amber-200/85 bg-gradient-to-br from-amber-50 via-orange-50/60 to-amber-100/70",
        iconWrap: "bg-gradient-to-br from-amber-500 to-orange-500 text-white shadow-sm",
        title: "text-amber-950",
        value: "text-slate-900",
        sub: "text-amber-800/75",
      }
    case "xh-thang":
      return {
        card: "border-blue-200/85 bg-gradient-to-br from-blue-50 via-indigo-50/60 to-sky-100/65",
        iconWrap: "bg-gradient-to-br from-indigo-500 to-blue-600 text-white shadow-sm",
        title: "text-slate-800",
        value: "text-slate-900",
        sub: "text-slate-600",
      }
    case "cl-thang":
    default:
      return {
        card: "border-emerald-200/85 bg-gradient-to-br from-emerald-50 via-teal-50/70 to-emerald-100/60",
        iconWrap: "bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-sm",
        title: "text-emerald-950",
        value: "text-emerald-900",
        sub: "text-emerald-700/80",
      }
  }
}

function QualityRing({ value }: { value: number }) {
  const clamped = Math.max(0, Math.min(100, value))
  const r = 28
  const c = 2 * Math.PI * r
  const offset = c - (clamped / 100) * c
  const ringColor = clamped >= 95 ? "#059669" : clamped >= 85 ? "#d97706" : "#e11d48"

  return (
    <div className="relative flex h-[68px] w-[68px] shrink-0 items-center justify-center">
      <svg viewBox="0 0 68 68" className="h-full w-full -rotate-90">
        <circle cx="34" cy="34" r={r} fill="none" stroke="rgba(16,185,129,0.18)" strokeWidth="6" />
        <circle
          cx="34"
          cy="34"
          r={r}
          fill="none"
          stroke={ringColor}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
          className="transition-all duration-700 ease-out"
        />
      </svg>
      <span className="absolute text-sm font-extrabold text-emerald-900">
        <AnimatedNumber value={value} format={(v) => formatPercent(v)} />
      </span>
    </div>
  )
}

function OriginPillsCompact({
  data,
  dark,
}: {
  data: OriginBreakdown
  dark?: boolean
}) {
  const items = ([
    { key: "NT" as const, val: data.nt },
    { key: "TM" as const, val: data.tm },
    { key: "GC" as const, val: data.gc },
  ]).filter((x) => x.val > 0)
  if (items.length === 0) return null
  return (
    <div className="mt-2 flex flex-wrap gap-1">
      {items.map((it) => (
        <span
          key={it.key}
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold leading-tight ${
            dark
              ? it.key === "NT"
                ? "border-emerald-200/40 bg-white/95 text-emerald-800"
                : it.key === "TM"
                  ? "border-amber-200/40 bg-amber-50/95 text-amber-800"
                  : "border-violet-200/40 bg-violet-50/95 text-violet-800"
              : ORIGIN_STYLE[it.key].badge
          }`}
        >
          <span className="font-extrabold">{it.key}:</span>
          <span>{formatKg(it.val)}</span>
        </span>
      ))}
    </div>
  )
}

export function OverviewKpiStrip({ factoryId, user }: WidgetProps) {
  const [results, setResults] = useState<Partial<Record<TileKey, TileResult>>>({})

  const defs = useMemo<TileDef[]>(() => {
    if (!factoryId || !user) return []
    const currentUser = user
    const { monthStart, today } = getCurrentRanges()
    const list: TileDef[] = []

    // 1. Tồn kho nguyên liệu
    if (hasPermission(currentUser, "storage.view")) {
      list.push({
        key: "ton-nl",
        label: "Tồn kho nguyên liệu",
        icon: Warehouse,
        href: "/dashboard/storage",
        format: formatKg,
        load: async () => {
          const breakdown = await getRawStockBreakdown(factoryId)
          return { num: breakdown.total, breakdown }
        },
      })
    }

    // 2. Tồn kho thành phẩm (Thẻ điểm nhấn xanh rừng đậm)
    if (hasPermission(currentUser, "product.view")) {
      list.push({
        key: "ton-tp",
        label: "Tồn kho thành phẩm",
        icon: Box,
        href: "/dashboard/product",
        format: formatKg,
        load: async () => {
          const summary = await getFinishedGoodsStockSummary(factoryId)
          return { num: summary.stockByOrigin.total, breakdown: summary.stockByOrigin }
        },
      })
    }

    // 3. Thành phẩm tháng này (MỚI — kèm NT/TM/GC & CSR)
    if (hasPermission(currentUser, "product.view")) {
      list.push({
        key: "tp-thang",
        label: "Thành phẩm tháng này",
        icon: Package,
        href: "/dashboard/product",
        format: formatKg,
        load: async () => {
          const [txRows, suffixes] = await Promise.all([
            getYearFinishedGoodsTxRows(factoryId),
            getFactorySuffixes(factoryId),
          ])
          const resolveNguon = makeNguonResolver(suffixes)
          const breakdown = emptyOriginBreakdown()
          const csrMap = new Map<string, number>()

          for (const tx of txRows) {
            if (!tx.ngay_nhap || tx.ngay_nhap < monthStart) continue
            const kg = Number(tx.so_kg || 0)
            if (kg <= 0) continue
            const lotRef = Array.isArray(tx.lots) ? tx.lots[0] : tx.lots
            const suffix = (lotRef?.suffix || suffixOfMaLo(lotRef?.ma_lo) || "").trim()
            addOriginValue(breakdown, originFromNguonLabel(resolveNguon(suffix)), kg)
            const csr = formatCsrShort(lotRef?.loai_csr || "")
            if (csr && csr !== "—") {
              csrMap.set(csr, (csrMap.get(csr) || 0) + kg)
            }
          }

          const csrItems = Array.from(csrMap.entries())
            .map(([csr, val]) => ({ csr, val }))
            .sort((a, b) => b.val - a.val)

          return { num: breakdown.total, breakdown, csrItems }
        },
      })
    }

    // 4. Sản lượng tháng này
    if (hasPermission(currentUser, "output.view")) {
      list.push({
        key: "sl-thang",
        label: "Sản lượng tháng này",
        icon: BarChart3,
        href: "/dashboard/output",
        format: formatKg,
        load: async () => {
          const rows = await getYearProductionRows(factoryId)
          const breakdown = emptyOriginBreakdown()
          for (const r of rows) {
            if (r.ngay < monthStart) continue
            addOriginValue(breakdown, prodRowOrigin(r), prodRowKho(r))
          }
          return { num: breakdown.total, breakdown }
        },
      })
    }

    // 5. Xuất hàng tháng này (kèm thống kê nhanh theo từng khách)
    if (hasPermission(currentUser, "export.view")) {
      list.push({
        key: "xh-thang",
        label: "Xuất hàng tháng này",
        icon: FileOutput,
        href: "/dashboard/export",
        format: (n) => `${formatCompact(n)} bành`,
        load: async () => {
          const { orders, customers } = await getRecentExportOrdersWithCustomers(factoryId)
          const custById = new Map(customers.map((c) => [c.id, c]))
          const byCust = new Map<string, CustomerItem>()
          let totalBanh = 0
          let orderCount = 0

          for (const o of orders) {
            if (!o.ngay || o.ngay < monthStart || o.ngay > today) continue
            const banh = Number(o.tong_banh || 0)
            totalBanh += banh
            orderCount++
            const cid = o.customer_id || "unknown"
            const cust = o.customer_id ? custById.get(o.customer_id) : undefined
            const code = cust?.ma_kh || cust?.ten_kh_en || "Khác"
            const cur = byCust.get(cid) || { id: cid, code, banh: 0, orders: 0 }
            cur.banh += banh
            cur.orders++
            byCust.set(cid, cur)
          }

          const customerItems = Array.from(byCust.values()).sort((a, b) => b.banh - a.banh)
          return {
            num: totalBanh,
            sub: `${orderCount} đơn`,
            customerItems,
          }
        },
      })
    }

    // 6. Tỷ lệ đạt hạng tháng này (vòng tròn % + NT/TM/GC + CSR)
    if (hasPermission(currentUser, "quality.view")) {
      list.push({
        key: "cl-thang",
        label: "Tỷ lệ đạt hạng tháng này",
        icon: BadgeCheck,
        href: "/dashboard/quality",
        format: formatPercent,
        load: async () => {
          const q = await getCurrentMonthQualitySummary(factoryId)
          return {
            num: q.overallRate,
            originRates: q.byOrigin.map((o) => ({ label: o.origin, rate: o.rate, origin: o.origin })),
            csrRates: q.byCsr.map((c) => ({ label: c.csr, rate: c.rate })),
          }
        },
      })
    }

    return list
  }, [factoryId, user])

  useEffect(() => {
    let alive = true
    for (const def of defs) {
      def
        .load()
        .then((r) => {
          if (alive) setResults((prev) => ({ ...prev, [def.key]: r }))
        })
        .catch(() => {
          if (alive) setResults((prev) => ({ ...prev, [def.key]: "error" }))
        })
    }
    return () => {
      alive = false
    }
  }, [defs])

  if (defs.length === 0) return null

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4">
      {defs.map((t) => {
        const r = results[t.key]
        const style = TileSurfaceStyle(t.key)
        const isLoading = r === undefined
        const isError = r === "error"
        const data = !isLoading && !isError ? r : null

        return (
          <Link
            key={t.key}
            href={t.href}
            className={`group relative flex h-full flex-col justify-between overflow-hidden rounded-2xl border p-3.5 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md sm:p-5 ${style.card}`}
          >
            <TileWatermark kind={t.key} />

            {/* Header row: icon + title */}
            <div className="relative z-10 flex items-center gap-2.5 sm:gap-3">
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-transform duration-300 group-hover:scale-105 sm:h-10 sm:w-10 ${style.iconWrap}`}
              >
                <t.icon size={18} strokeWidth={2.2} />
              </div>
              <span className={`text-xs font-extrabold leading-tight sm:text-sm ${style.title}`}>
                {t.label}
              </span>
            </div>

            {/* Body */}
            <div className="relative z-10 mt-3 flex-1">
              {t.key === "cl-thang" ? (
                <div className="flex flex-col items-start gap-2.5 sm:flex-row sm:items-center sm:gap-4">
                  {isLoading ? (
                    <div className="skeleton h-[68px] w-[68px] rounded-full" />
                  ) : isError || data?.num == null ? (
                    <div className="text-xl font-extrabold text-emerald-900">—</div>
                  ) : (
                    <QualityRing value={data.num} />
                  )}

                  {data && ((data.originRates && data.originRates.length > 0) || (data.csrRates && data.csrRates.length > 0)) && (
                    <div className="flex flex-wrap gap-1">
                      {data.originRates?.map((item) => (
                        <span
                          key={`o:${item.label}`}
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold leading-tight ${
                            item.origin ? ORIGIN_STYLE[item.origin].badge : "border-emerald-200 bg-white/80 text-emerald-800"
                          }`}
                        >
                          <span className="font-extrabold">{item.label}:</span>
                          <span>{formatPercent(item.rate)}</span>
                        </span>
                      ))}
                      {data.csrRates?.slice(0, 4).map((item) => (
                        <span
                          key={`c:${item.label}`}
                          className="inline-flex items-center gap-1 rounded-full border border-emerald-200/80 bg-white/80 px-2 py-0.5 text-[10px] font-bold leading-tight text-emerald-800"
                        >
                          <span>{item.label}:</span>
                          <span>{formatPercent(item.rate)}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className={`text-lg font-extrabold tracking-tight sm:text-2xl ${style.value}`}>
                    {isLoading ? (
                      <div className="skeleton h-6 w-24 rounded-lg" />
                    ) : isError || data?.num == null ? (
                      "—"
                    ) : (
                      <AnimatedNumber value={data.num} format={t.format} />
                    )}
                  </div>

                  {/* Origin breakdown pills */}
                  {data?.breakdown && <OriginPillsCompact data={data.breakdown} dark={style.dark} />}

                  {/* CSR pills for Thành phẩm tháng này */}
                  {data?.csrItems && data.csrItems.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {data.csrItems.slice(0, 5).map((item) => (
                        <span
                          key={item.csr}
                          className="inline-flex items-center gap-1 rounded-full border border-teal-200/90 bg-white/85 px-2 py-0.5 text-[10px] font-bold leading-tight text-teal-800"
                        >
                          <span>{item.csr}:</span>
                          <span>{formatCompact(item.val)} kg</span>
                        </span>
                      ))}
                      {data.csrItems.length > 5 && (
                        <span className="inline-flex items-center rounded-full border border-teal-200/80 bg-white/70 px-1.5 py-0.5 text-[10px] font-bold text-teal-700">
                          +{data.csrItems.length - 5}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Export order count & per-customer pills */}
                  {t.key === "xh-thang" && data && (
                    <div className="mt-2 space-y-1.5">
                      {data.sub && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-blue-200/80 bg-white/80 px-2 py-0.5 text-[10.5px] font-bold text-slate-700">
                          <Truck size={11} className="text-indigo-500" />
                          <span>{data.sub}</span>
                        </span>
                      )}
                      {data.customerItems && data.customerItems.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {data.customerItems.slice(0, 4).map((c) => (
                            <span
                              key={c.id}
                              className="inline-flex items-center gap-1 rounded-full border border-indigo-200/80 bg-white/85 px-2 py-0.5 text-[10px] font-bold leading-tight text-indigo-800"
                            >
                              <span className="max-w-[70px] truncate">{c.code}:</span>
                              <span>{formatCompact(c.banh)}</span>
                            </span>
                          ))}
                          {data.customerItems.length > 4 && (
                            <span className="inline-flex items-center rounded-full border border-indigo-200/80 bg-white/70 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700">
                              +{data.customerItems.length - 4}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </Link>
        )
      })}
    </div>
  )
}
