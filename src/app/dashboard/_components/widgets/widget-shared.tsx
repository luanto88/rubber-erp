"use client"

// Tiện ích dùng chung cho các widget Dashboard (mỗi widget tự chứa, tự gate quyền,
// tự tải dữ liệu — xem plan "Cải tiến Dashboard"). Không dùng cho trang/module khác.

import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"
import { supabase } from "@/lib/supabase"
import {
  buildMonthlyQualityReport,
  fetchAllQcResults,
  resolveEffectiveQcResults,
  SAN_PHAM_GROUP,
  TIEU_CHUAN_OPTIONS,
  type QcResultRow,
} from "@/lib/quality-stats"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { formatKg } from "@/lib/chart-theme"
import { makeNguonResolver, nguonShortCode, suffixOfMaLo, type LotSuffixRow } from "@/lib/lot-source"
import { banhToKg, effectiveBaleKg } from "@/lib/product-lot-config"
import { isUuid, type ExportAssignmentLike, type LotSpecInfo } from "@/lib/export-order-specs"
import { normalizeLotCode } from "@/app/dashboard/product/shared"
import { cachedQuery } from "./dashboard-cache"
import type { SessionUser } from "@/lib/auth"

export type WidgetProps = { factoryId: string | null; user: SessionUser | null }

// Theme banner cho 3/8 khu vực Dashboard khớp đúng module đã thiết kế trong mockup
// "Pastel Rừng Cao Su" — xem .claude/rules/05-ui-components.md mục cùng tên. Không dùng
// cho widget nào khác ngoài Sản lượng (forest), Xuất hàng + Điều xe (ocean), Chất lượng (mint).
export type WidgetTheme = "forest" | "ocean" | "mint"

// Màu "from"/"to" ghi literal hex (không dùng `var(--color-X)`) — inline style bên dưới
// build background-image tại render time, còn `@theme` chỉ sinh custom property trên
// `:root` để Tailwind DÙNG NỘI BỘ khi biên dịch class (bg-X/text-X...); không có gì đảm
// bảo `var(--color-X)` luôn resolve đúng khi đọc từ style attribute runtime qua mọi trình
// duyệt/cấu hình build — đã xác nhận lỗi thật (banner render trắng/mờ) khi dùng var(),
// nên đổi sang literal để khớp đúng pattern an toàn `TILE_PATTERN_FOREST`/`TILE_PATTERN_OCEAN`
// bên dưới (vốn đã dùng rgb literal, không phải var(), và hoạt động đúng).
const THEME_BANNER: Record<WidgetTheme, { pattern: string; from: string; to: string; bgSize?: string }> = {
  forest: {
    pattern: "repeating-linear-gradient(52deg, rgba(255,255,255,0.12) 0 2px, transparent 2px 18px)",
    from: "#2f5d52",
    to: "#1c3a32",
  },
  ocean: {
    pattern: "repeating-linear-gradient(-8deg, rgba(255,255,255,0.14) 0 3px, transparent 3px 22px)",
    from: "#1b5590",
    to: "#144171",
  },
  mint: {
    pattern: "radial-gradient(rgba(255,255,255,0.22) 1.6px, transparent 1.7px)",
    from: "#34a68d",
    to: "#1f6a58",
    bgSize: "14px 14px",
  },
}

// Hoa văn nhẹ cho tile/stat-box muốn khớp theme mà không cần cả banner — cộng thêm vào
// className hiện có của tile (không thay bg-*-50 gốc). Tự chứa trong Tailwind arbitrary-value,
// không cần thêm CSS toàn cục.
export const TILE_PATTERN_FOREST =
  "relative overflow-hidden before:content-[''] before:absolute before:inset-0 before:-z-10 before:pointer-events-none before:[background-image:repeating-linear-gradient(52deg,rgba(47,93,82,0.07)_0_2px,transparent_2px_16px)]"
export const TILE_PATTERN_OCEAN =
  "relative overflow-hidden before:content-[''] before:absolute before:inset-0 before:-z-10 before:pointer-events-none before:[background-image:repeating-linear-gradient(-8deg,rgba(27,85,144,0.07)_0_3px,transparent_3px_20px)]"

export function WidgetCard({
  title,
  subtitle,
  action,
  children,
  className = "",
  theme,
  icon,
}: {
  title: string
  subtitle?: string
  action?: ReactNode
  children: ReactNode
  className?: string
  theme?: WidgetTheme
  icon?: LucideIcon
}) {
  if (theme) {
    const t = THEME_BANNER[theme]
    const Icon = icon
    return (
      <div className={`rounded-2xl border border-slate-200 shadow-md overflow-hidden ${className}`}>
        <div
          className="relative px-5 py-4"
          style={{
            backgroundImage: `${t.pattern}, linear-gradient(to bottom right, ${t.from}, ${t.to})`,
            backgroundSize: t.bgSize,
          }}
        >
          {Icon && <Icon className="absolute -right-2 -bottom-3 text-white opacity-15" size={80} strokeWidth={1.5} />}
          <div className="relative z-10 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              {Icon && (
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/20 text-white">
                  <Icon size={18} />
                </span>
              )}
              <div>
                <h2 className="text-sm font-bold text-white">{title}</h2>
                {subtitle && <p className="text-xs text-white/75 mt-0.5">{subtitle}</p>}
              </div>
            </div>
            {action}
          </div>
        </div>
        <div className="bg-white p-5">{children}</div>
      </div>
    )
  }
  return (
    <div className={`bg-white rounded-2xl border border-slate-200 shadow-md p-5 ${className}`}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between mb-4">
        <div>
          <h2 className="text-base font-bold text-slate-700">{title}</h2>
          {subtitle && <p className="text-xs text-slate-400 mt-0.5">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </div>
  )
}

/** Khung chờ có hình dạng (vài ô số + vùng biểu đồ) thay cho chữ "Đang tải...". */
export function WidgetLoading() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Đang tải">
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="rounded-xl bg-slate-50 p-3 space-y-2">
            <div className="skeleton h-3 w-2/3 rounded" />
            <div className="skeleton h-5 w-1/2 rounded" />
          </div>
        ))}
      </div>
      <div className="skeleton h-48 w-full rounded-xl" />
    </div>
  )
}

/** Khung chờ nguyên 1 card — dùng cho khối chưa cuộn tới (LazySection). */
export function WidgetSkeleton({ height = 320 }: { height?: number }) {
  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-md overflow-hidden" style={{ minHeight: height }}>
      <div className="skeleton h-16 w-full" />
      <div className="p-5">
        <WidgetLoading />
      </div>
    </div>
  )
}

export function WidgetEmpty({ label = "Chưa có dữ liệu" }: { label?: string }) {
  return <div className="flex items-center justify-center py-10 text-slate-400 text-sm">{label}</div>
}

function pad2(n: number) {
  return String(n).padStart(2, "0")
}

/** Khoảng ngày tháng-tới-nay và năm-tới-nay theo giờ nhà máy, dạng "YYYY-MM-DD". */
export function getCurrentRanges() {
  const today = getFactoryTodayISO()
  const y = Number(today.slice(0, 4))
  const m = Number(today.slice(5, 7))
  const monthStart = `${y}-${pad2(m)}-01`
  const yearStart = `${y}-01-01`
  return { nam: y, thang: m, today, monthStart, yearStart }
}

/**
 * Fetch phân trang toàn bộ dòng của 1 bảng — PostgREST mặc định cắt kết quả ở 1000 dòng
 * (xem .claude/rules/04-code-patterns.md). Dùng cho mọi widget query không chắc dưới 1000 dòng.
 * Mirror đúng pattern `fetchAll` chuẩn của rule 04 (filter callback dùng `any` vì kiểu
 * PostgrestFilterBuilder đổi generic sau mỗi lần chain — không cố ép kiểu chặt ở đây).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchAllPaged<T>(table: string, selectCols: string, applyFilters?: (q: any) => any): Promise<T[]> {
  const PAGE_SIZE = 1000
  let all: T[] = []
  let from = 0
  for (;;) {
    let q = supabase.from(table).select(selectCols).range(from, from + PAGE_SIZE - 1)
    if (applyFilters) q = applyFilters(q)
    const { data, error } = await q
    if (error) break
    all = all.concat(((data as T[]) || []))
    if (!data || data.length < PAGE_SIZE) break
    from += PAGE_SIZE
  }
  return all
}

// ── Chuẩn hóa & hiển thị tách nguồn gốc NT / TM / GC trên Dashboard ──────────────────

export type OriginGroup = "NT" | "TM" | "GC"
export const ORIGIN_GROUPS: readonly OriginGroup[] = ["NT", "TM", "GC"] as const

export type OriginBreakdown = { total: number; nt: number; tm: number; gc: number }

export const ORIGIN_STYLE: Record<OriginGroup, { badge: string; chipActive: string; color: string; label: string }> = {
  NT: {
    badge: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
    chipActive: "bg-emerald-600 text-white",
    color: "#059669",
    label: "NT",
  },
  TM: {
    badge: "bg-amber-50 text-amber-700 border-amber-200/80",
    chipActive: "bg-amber-600 text-white",
    color: "#d97706",
    label: "TM",
  },
  GC: {
    badge: "bg-violet-50 text-violet-700 border-violet-200/80",
    chipActive: "bg-violet-600 text-white",
    color: "#7c3aed",
    label: "GC",
  },
}

export function emptyOriginBreakdown(): OriginBreakdown {
  return { total: 0, nt: 0, tm: 0, gc: 0 }
}

export function addOriginValue(acc: OriginBreakdown, origin: OriginGroup, value: number) {
  const v = Number(value) || 0
  acc.total += v
  if (origin === "TM") acc.tm += v
  else if (origin === "GC") acc.gc += v
  else acc.nt += v
}

/** Chuẩn hóa nguồn gốc cho ngăn/hồ nguyên liệu (ngans.nguon_goc / latex_tanks.nguon_goc / ghi_chu). */
export function normalizeRawOrigin(primary?: string | null, fallback?: string | null): OriginGroup {
  for (const raw of [primary, fallback]) {
    const v = String(raw || "").trim().toUpperCase()
    if (!v) continue
    if (v.startsWith("GC") || v.includes("GIA CÔNG") || v.includes("GIA CONG")) return "GC"
    if (v === "M" || v.startsWith("TM") || v.includes("THU MUA")) return "TM"
    if (v === "NT" || v === "CS" || v.includes("NÔNG TRƯỜNG") || v.includes("CÔNG TY")) return "NT"
  }
  return "NT"
}

/** Chuẩn hóa nguồn gốc cho dòng Sản lượng (production_records). */
export function prodRowOrigin(r: { doi?: number | null; ma_nguon?: string | null; ghi_chu?: string | null }): OriginGroup {
  const note = String(r.ghi_chu || "").trim().toUpperCase()
  const ma = String(r.ma_nguon || "").trim().toUpperCase()
  if (note.startsWith("GC") || ma.startsWith("GC")) return "GC"
  if (r.doi === 0 || note.startsWith("TM") || ma === "M" || ma === "TM") return "TM"
  return "NT"
}

/** Chuyển nhãn nguồn từ makeNguonResolver / nguonShortCode về 3 nhóm chính NT / TM / GC. */
export function originFromNguonLabel(label?: string | null): OriginGroup {
  const code = nguonShortCode(label)
  if (code === "TM") return "TM"
  if (code === "GC") return "GC"
  return "NT"
}

/** Hiển thị tách nguồn NT / TM / GC — chỉ hiện các nguồn có giá trị > 0. */
export function OriginBreakdownPills({
  data,
  format = formatKg,
  className = "",
}: {
  data: OriginBreakdown | null | undefined
  format?: (n: number) => string
  className?: string
}) {
  if (!data) return null
  const rawItems: { key: OriginGroup; val: number }[] = [
    { key: "NT", val: data.nt },
    { key: "TM", val: data.tm },
    { key: "GC", val: data.gc },
  ]
  const items = rawItems.filter((x) => x.val > 0)
  if (items.length === 0) return null
  return (
    <div className={`flex flex-wrap gap-1 mt-1.5 ${className}`}>
      {items.map((it) => (
        <span
          key={it.key}
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-semibold leading-tight ${ORIGIN_STYLE[it.key].badge}`}
        >
          <span className="font-extrabold">{it.key}:</span>
          <span>{format(it.val)}</span>
        </span>
      ))}
    </div>
  )
}

// ── Dữ liệu dùng chung nhiều widget (cache Promise, xem dashboard-cache.ts) ──────────

/** Danh mục hậu tố mã lô (suffixes) của nhà máy. */
export function getFactorySuffixes(factoryId: string): Promise<LotSuffixRow[]> {
  return cachedQuery(`suffixes:${factoryId}`, async () => {
    const { data, error } = await supabase.from("suffixes").select("code,nguon,name").eq("factory_id", factoryId)
    if (error) return []
    return (data || []) as LotSuffixRow[]
  })
}

/** Tổng KL khô nguyên liệu còn trong các ngăn/hồ chưa sản xuất xong, tách theo NT / TM / GC. */
export function getRawStockBreakdown(factoryId: string): Promise<OriginBreakdown> {
  return cachedQuery(`ton-nl-origin:${factoryId}`, async () => {
    const [ngans, tanks] = await Promise.all([
      fetchAllPaged<{ id: string; tong_kho: number | null; nguon_goc: string | null; ghi_chu: string | null; la_ho?: boolean | null }>(
        "ngans",
        "id,tong_kho,nguon_goc,ghi_chu,la_ho",
        (q) => q.eq("factory_id", factoryId).neq("trang_thai", "Đã sản xuất"),
      ),
      fetchAllPaged<{ ngan_id: string; nguon_goc: string | null }>("latex_tanks", "ngan_id,nguon_goc", (q) =>
        q.eq("factory_id", factoryId),
      ).catch(() => [] as { ngan_id: string; nguon_goc: string | null }[]),
    ])
    const tankMap = new Map(tanks.map((t) => [t.ngan_id, t.nguon_goc]))
    const acc = emptyOriginBreakdown()
    for (const r of ngans) {
      const kg = Number(r.tong_kho || 0)
      if (kg <= 0) continue
      const tankNguon = tankMap.get(r.id)
      const origin = r.la_ho || tankNguon !== undefined
        ? normalizeRawOrigin(tankNguon, r.nguon_goc || r.ghi_chu)
        : normalizeRawOrigin(r.nguon_goc, r.ghi_chu)
      addOriginValue(acc, origin, kg)
    }
    return acc
  })
}

/** Tổng KL khô nguyên liệu còn trong các ngăn chưa sản xuất xong. */
export async function getRawStockKho(factoryId: string): Promise<number> {
  return (await getRawStockBreakdown(factoryId)).total
}

export type ProdKhoRow = {
  ngay: string
  doi: number | null
  ma_nguon: string | null
  ghi_chu: string | null
  mn_kho: number | null
  ct_kho: number | null
  dct_kho: number | null
  dkt_kho: number | null
  dt_kho: number | null
}

export function prodRowKho(r: ProdKhoRow) {
  return Number(r.mn_kho || 0) + Number(r.ct_kho || 0) + Number(r.dct_kho || 0) + Number(r.dkt_kho || 0) + Number(r.dt_kho || 0)
}

/** Sản lượng từ đầu năm tới hôm nay (widget tự lọc phần tháng nếu cần). */
export function getYearProductionRows(factoryId: string): Promise<ProdKhoRow[]> {
  const { yearStart, today } = getCurrentRanges()
  return cachedQuery(`sl-nam-v2:${factoryId}:${yearStart}:${today}`, () =>
    fetchAllPaged<ProdKhoRow>("production_records", "ngay,doi,ma_nguon,ghi_chu,mn_kho,ct_kho,dct_kho,dkt_kho,dt_kho", (q) =>
      q.eq("factory_id", factoryId).gte("ngay", yearStart).lte("ngay", today),
    ),
  )
}

export type DashboardLotRow = {
  id: string
  ma_lo: string | null
  loai_csr: string | null
  loai_banh: number | null
  boc: string | null
  suffix: string | null
  tong_kg: number | null
  tong_banh: number | null
  trang_thai: string | null
  ngay_sx: string | null
}

export type FinishedGoodsStockSummary = {
  stockByOrigin: OriginBreakdown
  breakdownRows: { key: string; loai_csr: string; nguon: OriginGroup; loai_banh: number; boc: string; tong_kg: number }[]
  lots: DashboardLotRow[]
}

/**
 * Tồn kho thành phẩm thực tế (kg), tách theo NT / TM / GC và theo (CSR × Nguồn × Bành × Bọc):
 * trừ mọi đơn xuất có ngày xuất ≤ hôm nay ở cả trạng thái Đã phê duyệt & Chờ phê duyệt
 * (đồng bộ tuyệt đối với tồn pallet ở pallet-flow-actions.ts).
 */
export function getFinishedGoodsStockSummary(factoryId: string): Promise<FinishedGoodsStockSummary> {
  const { today } = getCurrentRanges()
  return cachedQuery(`ton-tp-v2:${factoryId}:${today}`, async () => {
    type ExportOrderLite = {
      id: string
      ngay: string | null
      trang_thai?: string | null
      assignments: Array<{ lot_id?: string; ma_lo?: string; kien_a?: number; kien_b?: number; kien_c?: number; kien_d?: number }> | null
    }
    const [lots, orders, suffixes] = await Promise.all([
      fetchAllPaged<DashboardLotRow>(
        "lots",
        "id,ma_lo,loai_csr,loai_banh,boc,suffix,tong_kg,tong_banh,trang_thai,ngay_sx",
        (q) => q.eq("factory_id", factoryId).order("id", { ascending: true }),
      ),
      fetchAllPaged<ExportOrderLite>("export_orders", "id,ngay,trang_thai,assignments", (q) =>
        q.eq("factory_id", factoryId).lte("ngay", today).order("id", { ascending: true }),
      ),
      getFactorySuffixes(factoryId),
    ])

    const resolveNguon = makeNguonResolver(suffixes)
    const lotIds = new Set(lots.map((l) => l.id))
    const maToId = new Map<string, string>()
    for (const l of lots) {
      if (l.ma_lo) maToId.set(l.ma_lo.trim().toLowerCase(), l.id)
    }

    const exportedBalesByLot = new Map<string, number>()
    for (const o of orders) {
      const st = (o.trang_thai || "").trim().toLowerCase()
      if (st && st !== "da_phe_duyet" && st !== "cho_phe_duyet") continue
      const list = Array.isArray(o.assignments) ? o.assignments : []
      for (const a of list) {
        if (!a) continue
        const byId = typeof a.lot_id === "string" && lotIds.has(a.lot_id) ? a.lot_id : null
        const byMa = typeof a.ma_lo === "string" ? maToId.get(a.ma_lo.trim().toLowerCase()) : undefined
        const lotId = byId || byMa
        if (!lotId) continue
        const bales = (Number(a.kien_a) || 0) + (Number(a.kien_b) || 0) + (Number(a.kien_c) || 0) + (Number(a.kien_d) || 0)
        if (bales > 0) exportedBalesByLot.set(lotId, (exportedBalesByLot.get(lotId) || 0) + bales)
      }
    }

    const stockByOrigin = emptyOriginBreakdown()
    const tonMap = new Map<
      string,
      { loai_csr: string; nguon: OriginGroup; loai_banh: number; boc: string; tong_kg: number }
    >()

    for (const lot of lots) {
      const loaiBanh = Number(lot.loai_banh) || 35
      const tongKg = Number(lot.tong_kg) || 0
      const tongBanh = Number(lot.tong_banh) || (loaiBanh > 0 ? Math.round(tongKg / effectiveBaleKg(loaiBanh)) : 0)
      if (tongBanh <= 0 && tongKg <= 0) continue
      const exportedBales = exportedBalesByLot.get(lot.id) || 0
      const remainBales = Math.max(0, tongBanh - exportedBales)
      if (remainBales <= 0) continue
      const remainKg = exportedBales === 0 ? tongKg : banhToKg(remainBales, loaiBanh)
      if (remainKg <= 0) continue

      const suffix = (lot.suffix || suffixOfMaLo(lot.ma_lo) || "").trim()
      const origin = originFromNguonLabel(resolveNguon(suffix))
      addOriginValue(stockByOrigin, origin, remainKg)

      const csr = (lot.loai_csr || "?").trim()
      const boc = (lot.boc || "—").trim() || "—"
      const key = `${csr}|${origin}|${loaiBanh}|${boc}`
      const cur = tonMap.get(key) || { loai_csr: csr, nguon: origin, loai_banh: loaiBanh, boc, tong_kg: 0 }
      cur.tong_kg += remainKg
      tonMap.set(key, cur)
    }

    const breakdownRows = [...tonMap.entries()]
      .map(([key, v]) => ({ key, ...v, tong_kg: Math.round(v.tong_kg * 100) / 100 }))
      .sort((a, b) => b.tong_kg - a.tong_kg)

    return { stockByOrigin, breakdownRows, lots }
  })
}

/** Báo cáo chất lượng tháng hiện tại, tiêu chuẩn mặc định, mọi sản phẩm. */
export function getCurrentMonthQualityReport(factoryId: string) {
  const { nam, thang } = getCurrentRanges()
  return cachedQuery(`cl-thang:${factoryId}:${nam}-${thang}`, () =>
    buildMonthlyQualityReport({
      factoryId,
      nam,
      thang,
      sanPhamList: Object.keys(SAN_PHAM_GROUP),
      tieuChuan: TIEU_CHUAN_OPTIONS[0],
      chiTieuList: [],
    }),
  )
}

export type FinishedGoodsTxRow = {
  ngay_nhap: string | null
  ca: string | null
  so_kg: number | null
  lots:
    | { suffix: string | null; ma_lo: string | null; loai_csr: string | null }
    | { suffix: string | null; ma_lo: string | null; loai_csr: string | null }[]
    | null
}

/** Giao dịch thành phẩm từ đầu năm tới hôm nay (dùng chung cho KPI strip & FinishedGoodsWidget). */
export function getYearFinishedGoodsTxRows(factoryId: string): Promise<FinishedGoodsTxRow[]> {
  const { yearStart, today } = getCurrentRanges()
  return cachedQuery(`tp-tx-nam:${factoryId}:${yearStart}:${today}`, () =>
    fetchAllPaged<FinishedGoodsTxRow>(
      "lot_transactions",
      "ngay_nhap,ca,so_kg,lots!inner(factory_id,suffix,ma_lo,loai_csr)",
      (q) => q.eq("lots.factory_id", factoryId).gte("ngay_nhap", yearStart).lte("ngay_nhap", today),
    ),
  )
}

export type ExportOrderLiteRow = {
  id: string
  customer_id: string | null
  ngay: string | null
  tong_banh: number | null
  loai_banh: number | null
  assignments?: ExportAssignmentLike[] | null
  chung_loai: string | null
  trang_thai: string | null
}

export type ExportCustomerLiteRow = {
  id: string
  ma_kh: string | null
  ten_kh_en: string | null
}

export type RecentExportOrdersBundle = {
  orders: ExportOrderLiteRow[]
  customers: ExportCustomerLiteRow[]
  lotSpecs?: LotSpecInfo[]
}

/** Đơn xuất hàng 12 tháng gần nhất + danh sách khách hàng (dùng chung cho KPI strip & ExportWidget). */
export function getRecentExportOrdersWithCustomers(factoryId: string): Promise<RecentExportOrdersBundle> {
  const { today } = getCurrentRanges()
  const now = new Date()
  const from12mo = new Date(now.getFullYear(), now.getMonth() - 11, 1).toISOString().slice(0, 10)
  return cachedQuery(`export-12m:${factoryId}:${from12mo}:${today}`, async () => {
    const [orders, customersRaw] = await Promise.all([
      fetchAllPaged<ExportOrderLiteRow>(
        "export_orders",
        "id,customer_id,ngay,tong_banh,loai_banh,assignments,chung_loai,trang_thai",
        (q) => q.eq("factory_id", factoryId).gte("ngay", from12mo).lte("ngay", today),
      ),
      supabase.from("customers").select("id,ma_kh,ten_kh_en").eq("factory_id", factoryId),
    ])
    const missingIds = new Set<string>()
    const missingCodes = new Set<string>()
    for (const o of orders) {
      for (const a of o.assignments || []) {
        if (Number(a.loai_banh) > 0) continue
        if (isUuid(a.lot_id)) missingIds.add(a.lot_id.trim())
        if (a.ma_lo) missingCodes.add(a.ma_lo)
      }
    }
    const lotSpecs: LotSpecInfo[] = []
    const seenCodes = new Set<string>()
    const idList = [...missingIds]
    for (let i = 0; i < idList.length; i += 200) {
      const { data: ls } = await supabase
        .from("lots")
        .select("id,ma_lo,loai_banh")
        .eq("factory_id", factoryId)
        .in("id", idList.slice(i, i + 200))
      for (const l of (ls || []) as LotSpecInfo[]) {
        lotSpecs.push(l)
        if (l.ma_lo) seenCodes.add(normalizeLotCode(l.ma_lo))
      }
    }
    const stillMissingCodes = [...missingCodes].filter((c) => !seenCodes.has(normalizeLotCode(c)))
    for (let i = 0; i < stillMissingCodes.length; i += 200) {
      const { data: ls } = await supabase
        .from("lots")
        .select("id,ma_lo,loai_banh")
        .eq("factory_id", factoryId)
        .in("ma_lo", stillMissingCodes.slice(i, i + 200))
      for (const l of (ls || []) as LotSpecInfo[]) lotSpecs.push(l)
    }
    return {
      orders,
      customers: ((customersRaw.data || []) as ExportCustomerLiteRow[]),
      lotSpecs,
    }
  })
}

export type TaggedQcResultRow = QcResultRow & { origin: OriginGroup }

export type CurrentMonthQualitySummary = {
  overallRate: number | null
  byOrigin: { origin: OriginGroup; rate: number; kg: number }[]
  byCsr: { csr: string; rate: number; kg: number }[]
  taggedQcRows: TaggedQcResultRow[]
}

/** Tổng hợp tỷ lệ đạt hạng tháng này theo NT/TM/GC và theo chủng loại CSR (dùng chung cho KPI strip & QualityWidget). */
export function getCurrentMonthQualitySummary(factoryId: string): Promise<CurrentMonthQualitySummary> {
  const { monthStart, today } = getCurrentRanges()
  return cachedQuery(`cl-summary-v1:${factoryId}:${monthStart}:${today}`, async () => {
    const [report, rawQcRows, suffixes, stockSummary] = await Promise.all([
      getCurrentMonthQualityReport(factoryId),
      fetchAllQcResults(factoryId, monthStart, today),
      getFactorySuffixes(factoryId),
      getFinishedGoodsStockSummary(factoryId).catch(() => null),
    ])

    const resolveNguon = makeNguonResolver(suffixes)
    const lotKgById = new Map<string, number>()
    const lotKgByMa = new Map<string, number>()
    for (const l of stockSummary?.lots || []) {
      const kg = Number(l.tong_kg || 0)
      if (l.id) lotKgById.set(l.id, kg)
      if (l.ma_lo) lotKgByMa.set(l.ma_lo.trim().toLowerCase(), kg)
    }

    const effective = resolveEffectiveQcResults(rawQcRows)
    const taggedQcRows: TaggedQcResultRow[] = effective.map((r) => ({
      ...r,
      origin: originFromNguonLabel(resolveNguon(suffixOfMaLo(r.ma_lo))),
    }))

    const originBuckets = new Map<OriginGroup, { pass: number; total: number }>()
    const csrBuckets = new Map<string, { pass: number; total: number }>()

    for (const r of taggedQcRows) {
      const w =
        (r.lot_id && lotKgById.get(r.lot_id)) ||
        (r.ma_lo && lotKgByMa.get(r.ma_lo.trim().toLowerCase())) ||
        1
      if (w <= 0) continue
      const isPass = r.trang_thai === "dat"

      const ob = originBuckets.get(r.origin) || { pass: 0, total: 0 }
      ob.total += w
      if (isPass) ob.pass += w
      originBuckets.set(r.origin, ob)

      const rawCsr = (r.loai_csr || "").trim().toUpperCase()
      const csr = rawCsr ? (/^(CSR|SVR)/i.test(rawCsr) ? rawCsr : `CSR${rawCsr}`) : ""
      if (csr) {
        const cb = csrBuckets.get(csr) || { pass: 0, total: 0 }
        cb.total += w
        if (isPass) cb.pass += w
        csrBuckets.set(csr, cb)
      }
    }

    const byOrigin = ORIGIN_GROUPS.filter((o) => {
      const b = originBuckets.get(o)
      return !!b && b.total > 0
    }).map((o) => {
      const b = originBuckets.get(o)!
      return { origin: o, rate: +((b.pass / b.total) * 100).toFixed(1), kg: b.total }
    })

    const byCsr = Array.from(csrBuckets.entries())
      .filter(([, b]) => b.total > 0)
      .map(([csr, b]) => ({ csr, rate: +((b.pass / b.total) * 100).toFixed(1), kg: b.total }))
      .sort((a, b) => b.kg - a.kg)

    return {
      overallRate: report.tyLeDatToanNhaMay.thang,
      byOrigin,
      byCsr,
      taggedQcRows,
    }
  })
}
