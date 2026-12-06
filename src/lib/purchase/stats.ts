// Thống kê đề nghị mua vật tư — module THUẦN (client + server dùng chung, không import server-only).
// Nguồn: GET /api/purchase/stats trả `rows` phẳng (1 dòng = 1 dòng vật tư HIỆU LỰC của phiếu gốc). Mọi KPI / biểu đồ
// quy USD bằng tỷ giá nhà máy; bảng / PDF / Excel giữ nguyên tệ. Rule 28 mục "Thống kê".

import { convertWithRates } from "@/lib/currency"
import { PURCHASE_REQUEST_KIND_LABEL, type PurchaseRequestKind, type PurchaseStatus } from "./types"

export type PurchaseStatsRow = {
  requestId: string
  so: number
  nam: number
  /** "NN/ĐNMVT (2026)" */
  soPhieu: string
  /** Ngày lập phiếu (YYYY-MM-DD). */
  ngay: string
  /** Ngày duyệt = lượt ký bước cuối (YYYY-MM-DD, giờ nhà máy), dự phòng purchase_requests.ngay_duyet. */
  ngayDuyet: string | null
  trangThai: PurchaseStatus
  kind: PurchaseRequestKind
  boPhan: string | null
  /** 20261243 — phòng ban chi trả; NMCB = Nhà máy. */
  nguonChi: string
  lineId: string
  itemId: string | null
  itemCode: string | null
  itemName: string
  unit: string | null
  laDichVu: boolean
  soLuong: number
  donGia: number
  thanhTien: number
  loaiTien: string
  /** SL đã nhập kho (posted) / đã xác nhận gia công. */
  daMua: number
  /** Giá trị thực chi (theo giá thực tế từng lần nhập / gia công), nguyên tệ của phiếu. */
  thucChi: number
  bienBan: { id: string; ma: string }[]
  ghiChu: string | null
  lapBu: boolean
}

export type PurchaseStatsResponse = {
  rows: PurchaseStatsRow[]
  rates: Record<string, number>
  factoryName: string
  scope: "all" | "mine"
}

export const STATS_DEFAULT_STATUSES: PurchaseStatus[] = ["da_duyet", "dang_mua", "hoan_tat", "dong"]
export const STATS_STATUS_OPTIONS: PurchaseStatus[] = ["cho_ky", "tra_ve", "da_duyet", "dang_mua", "hoan_tat", "dong", "nhap", "huy"]
export const STATS_STATUS_LABEL: Record<PurchaseStatus, string> = {
  nhap: "Nháp",
  cho_ky: "Đang ký",
  tra_ve: "Bị trả về",
  da_duyet: "Đã duyệt",
  dang_mua: "Đang mua",
  hoan_tat: "Hoàn tất",
  dong: "Đóng",
  huy: "Đã huỷ",
}

export type TimeStep = "day" | "week" | "month"

export type StatsBucket = { key: string; label: string; usd: number; requests: number; lines: number }
export type BoPhanStat = { boPhan: string; vatTuUsd: number; giaCongUsd: number; totalUsd: number; requests: number; pct: number }
export type KindStat = { kind: PurchaseRequestKind; label: string; usd: number; requests: number }
export type StatusStat = { status: PurchaseStatus; label: string; usd: number; requests: number }
export type NguonStat = { nguonChi: string; usd: number; thucChiUsd: number; requests: number }
export type TopItem = { key: string; name: string; code: string | null; unit: string | null; usd: number; requests: number; qty: number }

export type PurchaseStatsSummary = {
  totalUsd: number
  vatTuUsd: number
  giaCongUsd: number
  requestCount: number
  lineCount: number
  avgUsdPerRequest: number
  thucChiUsd: number
  /** % khối lượng đã mua theo giá trị (Σ SL đã mua × đơn giá / Σ thành tiền). */
  progressPct: number
  topBoPhan: BoPhanStat | null
  byBoPhan: BoPhanStat[]
  /** 20261243 — tổng theo nguồn chi (NMCB đầu tiên). */
  byNguon: NguonStat[]
  timeStep: TimeStep
  byTime: StatsBucket[]
  byKind: KindStat[]
  byStatus: StatusStat[]
  topByCost: TopItem[]
  topByFreq: TopItem[]
  /** Tổng nguyên tệ theo loại tiền (bảng / PDF / Excel). */
  totalsByCurrency: { loaiTien: string; thanhTien: number; thucChi: number }[]
}

const usd = (amount: number, cur: string, rates: Record<string, number>) => convertWithRates(amount, cur || "USD", "USD", rates)

function daysBetween(from: string, to: string): number {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10))
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10))
  return Math.round((b - a) / 86400000)
}

/** Bước thời gian theo độ dài kỳ: ≤ 31 ngày ⇒ ngày, ≤ 90 ⇒ tuần, còn lại ⇒ tháng. */
export function pickTimeStep(from: string | null, to: string | null, rows: Pick<PurchaseStatsRow, "ngay">[]): TimeStep {
  const dates = rows.map((r) => r.ngay).sort()
  const f = from || dates[0]
  const t = to || dates[dates.length - 1]
  if (!f || !t) return "month"
  const d = daysBetween(f, t)
  return d <= 31 ? "day" : d <= 90 ? "week" : "month"
}

/** Khoá + nhãn kỳ của 1 ngày theo bước. Tuần bắt đầu Thứ Hai. */
export function timeBucketOf(dateIso: string, step: TimeStep): { key: string; label: string } {
  const [y, m, d] = dateIso.slice(0, 10).split("-")
  if (step === "day") return { key: dateIso.slice(0, 10), label: `${d}/${m}` }
  if (step === "month") return { key: `${y}-${m}`, label: `${m}/${y}` }
  const dt = new Date(Date.UTC(+y, +m - 1, +d))
  const dow = (dt.getUTCDay() + 6) % 7
  dt.setUTCDate(dt.getUTCDate() - dow)
  const ws = dt.toISOString().slice(0, 10)
  return { key: ws, label: `Tuần ${ws.slice(8, 10)}/${ws.slice(5, 7)}` }
}

function itemKey(r: PurchaseStatsRow): string {
  return r.itemId || `name:${r.itemName.trim().toLowerCase()}`
}

export function buildPurchaseStatsSummary(
  rows: PurchaseStatsRow[],
  rates: Record<string, number>,
  range: { from: string | null; to: string | null },
): PurchaseStatsSummary {
  const requestIds = new Set<string>()
  let totalUsd = 0
  let vatTuUsd = 0
  let giaCongUsd = 0
  let thucChiUsd = 0
  let boughtValueUsd = 0
  const boPhanMap = new Map<string, BoPhanStat & { reqSet: Set<string> }>()
  const kindMap = new Map<PurchaseRequestKind, { usd: number; reqSet: Set<string> }>()
  const statusMap = new Map<PurchaseStatus, { usd: number; reqSet: Set<string> }>()
  const timeStep = pickTimeStep(range.from, range.to, rows)
  const timeMap = new Map<string, { label: string; usd: number; reqSet: Set<string>; lines: number }>()
  const itemMap = new Map<string, TopItem & { reqSet: Set<string> }>()
  const curMap = new Map<string, { thanhTien: number; thucChi: number }>()
  const nguonMap = new Map<string, { usd: number; thucChiUsd: number; reqSet: Set<string> }>()

  for (const r of rows) {
    requestIds.add(r.requestId)
    const u = usd(r.thanhTien, r.loaiTien, rates)
    totalUsd += u
    if (r.laDichVu) giaCongUsd += u
    else vatTuUsd += u
    thucChiUsd += usd(r.thucChi, r.loaiTien, rates)
    const boughtQty = Math.min(r.daMua, r.soLuong)
    boughtValueUsd += usd(boughtQty * r.donGia, r.loaiTien, rates)

    const bp = r.boPhan || "Chưa ghi bộ phận"
    const b = boPhanMap.get(bp) || { boPhan: bp, vatTuUsd: 0, giaCongUsd: 0, totalUsd: 0, requests: 0, pct: 0, reqSet: new Set<string>() }
    if (r.laDichVu) b.giaCongUsd += u
    else b.vatTuUsd += u
    b.totalUsd += u
    b.reqSet.add(r.requestId)
    boPhanMap.set(bp, b)

    const k = kindMap.get(r.kind) || { usd: 0, reqSet: new Set<string>() }
    k.usd += u
    k.reqSet.add(r.requestId)
    kindMap.set(r.kind, k)

    const s = statusMap.get(r.trangThai) || { usd: 0, reqSet: new Set<string>() }
    s.usd += u
    s.reqSet.add(r.requestId)
    statusMap.set(r.trangThai, s)

    const tb = timeBucketOf(r.ngay, timeStep)
    const t = timeMap.get(tb.key) || { label: tb.label, usd: 0, reqSet: new Set<string>(), lines: 0 }
    t.usd += u
    t.reqSet.add(r.requestId)
    t.lines += 1
    timeMap.set(tb.key, t)

    const ik = itemKey(r)
    const it = itemMap.get(ik) || { key: ik, name: r.itemName, code: r.itemCode, unit: r.unit, usd: 0, requests: 0, qty: 0, reqSet: new Set<string>() }
    it.usd += u
    it.qty += r.soLuong
    it.reqSet.add(r.requestId)
    itemMap.set(ik, it)

    const ng = nguonMap.get(r.nguonChi) || { usd: 0, thucChiUsd: 0, reqSet: new Set<string>() }
    ng.usd += u
    ng.thucChiUsd += usd(r.thucChi, r.loaiTien, rates)
    ng.reqSet.add(r.requestId)
    nguonMap.set(r.nguonChi, ng)

    const c = curMap.get(r.loaiTien) || { thanhTien: 0, thucChi: 0 }
    c.thanhTien += r.thanhTien
    c.thucChi += r.thucChi
    curMap.set(r.loaiTien, c)
  }

  const byBoPhan = [...boPhanMap.values()]
    .map(({ reqSet, ...b }) => ({ ...b, requests: reqSet.size, pct: totalUsd > 0 ? (b.totalUsd / totalUsd) * 100 : 0 }))
    .sort((a, b) => b.totalUsd - a.totalUsd)
  const items = [...itemMap.values()].map(({ reqSet, ...it }) => ({ ...it, requests: reqSet.size }))

  return {
    totalUsd,
    vatTuUsd,
    giaCongUsd,
    requestCount: requestIds.size,
    lineCount: rows.length,
    avgUsdPerRequest: requestIds.size ? totalUsd / requestIds.size : 0,
    thucChiUsd,
    progressPct: totalUsd > 0 ? Math.min(100, (boughtValueUsd / totalUsd) * 100) : 0,
    topBoPhan: byBoPhan[0] || null,
    byBoPhan,
    byNguon: [...nguonMap.entries()]
      .sort((a, b) => (a[0] === "NMCB" ? -1 : b[0] === "NMCB" ? 1 : a[0].localeCompare(b[0])))
      .map(([nguonChi, v]) => ({ nguonChi, usd: v.usd, thucChiUsd: v.thucChiUsd, requests: v.reqSet.size })),
    timeStep,
    byTime: [...timeMap.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([key, t]) => ({ key, label: t.label, usd: t.usd, requests: t.reqSet.size, lines: t.lines })),
    byKind: (["vat_tu", "gia_cong", "hon_hop"] as PurchaseRequestKind[])
      .filter((k) => kindMap.has(k))
      .map((k) => ({ kind: k, label: PURCHASE_REQUEST_KIND_LABEL[k], usd: kindMap.get(k)!.usd, requests: kindMap.get(k)!.reqSet.size })),
    byStatus: STATS_STATUS_OPTIONS
      .filter((s) => statusMap.has(s))
      .map((s) => ({ status: s, label: STATS_STATUS_LABEL[s], usd: statusMap.get(s)!.usd, requests: statusMap.get(s)!.reqSet.size })),
    topByCost: [...items].sort((a, b) => b.usd - a.usd).slice(0, 10),
    topByFreq: [...items].sort((a, b) => b.requests - a.requests || b.qty - a.qty).slice(0, 10),
    totalsByCurrency: [...curMap.entries()]
      .sort((a, b) => (a[0] === "USD" ? -1 : b[0] === "USD" ? 1 : a[0].localeCompare(b[0])))
      .map(([loaiTien, v]) => ({ loaiTien, ...v })),
  }
}

/** Ngày dd/mm/yyyy cho bảng / PDF / Excel. */
export function fmtStatsDate(iso: string | null | undefined): string {
  if (!iso) return ""
  const [y, m, d] = iso.slice(0, 10).split("-")
  return `${d}/${m}/${y}`
}

/** Dòng tỷ giá áp dụng (chú thích KPI / PDF). */
export function ratesNote(rates: Record<string, number>): string {
  const vnd = rates.VND ? rates.VND.toLocaleString("vi-VN") : "?"
  const khr = rates.KHR ? rates.KHR.toLocaleString("vi-VN") : "?"
  return `Quy đổi USD: 1 USD = ${vnd} VND = ${khr} KHR`
}

/** Lọc nhanh ở client (số phiếu, mã / tên vật tư, số biên bản, bộ phận, ghi chú). */
export function statsRowSearchText(r: PurchaseStatsRow): string[] {
  return [r.soPhieu, `${r.so}/ĐNMVT`, r.itemCode || "", r.itemName, r.boPhan || "", r.ghiChu || "", ...r.bienBan.map((b) => b.ma)]
}
