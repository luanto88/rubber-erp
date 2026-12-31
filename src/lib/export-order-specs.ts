// Helper thuần (client + server) cho quy cách (loại bành, loại bọc) và tính khối lượng
// chính xác theo từng lô/kiện trên đơn xuất hàng.
// KHÔNG phụ thuộc Supabase hay React; an toàn để import ở mọi nơi.

import { banhToKg, banhToTan, roundBanh } from "@/lib/product-grade"
import { KIEN_KEYS, kienBocOf, type KienBoc, type KienKey } from "@/lib/lot-kien-boc"
import { normalizeLotCode } from "@/app/dashboard/product/shared"

export type ExportSpec = {
  loai_banh: number
  loai_boc: string
}

export type ExportAssignmentLike = {
  lot_id: string
  ma_lo?: string | null
  vehicleIdx?: number
  kien_a?: number | null
  kien_b?: number | null
  kien_c?: number | null
  kien_d?: number | null
  /** Snapshot loại bành của lô tại thời điểm gán (đơn mới luôn ghi). */
  loai_banh?: number | null
  /** Tóm tắt bọc của các kiện được gán trong dòng này (nối "; " nếu nhiều bọc). */
  boc?: string | null
  /** Snapshot bọc theo từng kiện (A/B/C/D) của dòng gán. */
  kien_boc?: Partial<Record<KienKey, string>> | null
}

export type LotSpecInfo = {
  id: string
  ma_lo?: string | null
  loai_banh?: number | null
  boc?: string | null
}

export type ResolveSpecOptions = {
  lotById?: Map<string, LotSpecInfo>
  canonicalLotByCode?: Map<string, LotSpecInfo>
  kienBocMap?: Map<string, KienBoc>
  fallbackLoaiBanh?: number | null
  fallbackLoaiBoc?: string | null
  fallbackTongBanh?: number | null
}

export type SpecBreakdownRow = {
  loai_banh: number
  boc: string
  banh: number
  kg: number
  tan: number
  lotIds: string[]
  lotCount: number
}

export type OrderSpecSummary = {
  bySpec: SpecBreakdownRow[]
  distinctLoaiBanh: number[]
  distinctBoc: string[]
  totalBanh: number
  totalKg: number
  totalTan: number
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Kiểm tra chuỗi có đúng định dạng UUID không (tránh lỗi Postgres 22P02 khi đưa lot_id rác vào `.in("id", ...)`). */
export function isUuid(value?: string | null): value is string {
  return typeof value === "string" && UUID_RE.test(value.trim())
}

/** Chuẩn hoá text bỏ dấu, lowercase, gom khoảng trắng để so khớp bọc không nhạy hoa thường/dấu. */
export function normalizeBocText(value?: string | null): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
}

/** Hiển thị loại bành dạng Việt Nam: 33.33 -> "33,33", 35 -> "35". */
export function formatBanhLabel(v: number | string | null | undefined): string {
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return String(v ?? "").replace(".", ",")
  return String(roundBanh(n)).replace(".", ",")
}

/** Tổng số bành trên 1 dòng assignment (A + B + C + D). */
export function assignmentBanh(a: ExportAssignmentLike): number {
  return (
    (Number(a.kien_a) || 0) +
    (Number(a.kien_b) || 0) +
    (Number(a.kien_c) || 0) +
    (Number(a.kien_d) || 0)
  )
}

/** Tra lô gốc ưu tiên theo lot_id, fallback theo mã lô chuẩn hoá. */
export function resolveLotFromMaps(
  a: Pick<ExportAssignmentLike, "lot_id" | "ma_lo">,
  lotById?: Map<string, LotSpecInfo>,
  canonicalLotByCode?: Map<string, LotSpecInfo>,
): LotSpecInfo | null {
  if (lotById && a.lot_id) {
    const exact = lotById.get(a.lot_id)
    if (exact) return exact
  }
  if (canonicalLotByCode && a.ma_lo) {
    const byCode = canonicalLotByCode.get(normalizeLotCode(a.ma_lo))
    if (byCode) return byCode
  }
  return null
}

/**
 * Xác định loại bành thực tế của 1 dòng assignment.
 * Thứ tự ưu tiên:
 * 1. lot.loai_banh (nguồn thật từ bảng lots)
 * 2. assignment.loai_banh (snapshot lưu trên đơn)
 * 3. fallbackLoaiBanh (cột loai_banh trên export_orders cho đơn cũ)
 * 4. 35
 */
export function resolveAssignmentLoaiBanh(
  a: ExportAssignmentLike,
  opts?: ResolveSpecOptions,
): number {
  const lot = resolveLotFromMaps(a, opts?.lotById, opts?.canonicalLotByCode)
  const fromLot = Number(lot?.loai_banh)
  if (fromLot > 0) return roundBanh(fromLot)
  const fromAssign = Number(a.loai_banh)
  if (fromAssign > 0) return roundBanh(fromAssign)
  const fromOrder = Number(opts?.fallbackLoaiBanh)
  if (fromOrder > 0) return roundBanh(fromOrder)
  return 35
}

/**
 * Xác định bọc thực tế của 1 kiện trên 1 dòng assignment.
 * Thứ tự ưu tiên:
 * 1. kienBocOf(kienBocMap, lot.id, k, lot.boc) khi có lot + kienBocMap
 * 2. assignment.kien_boc?.[k]
 * 3. assignment.boc
 * 4. lot.boc
 * 5. ""
 */
export function resolveKienBocForAssignment(
  a: ExportAssignmentLike,
  k: KienKey,
  opts?: ResolveSpecOptions,
): string {
  const lot = resolveLotFromMaps(a, opts?.lotById, opts?.canonicalLotByCode)
  if (lot && opts?.kienBocMap) {
    const fromTx = kienBocOf(opts.kienBocMap, lot.id, k, lot.boc)
    if (fromTx) return fromTx
  }
  const fromSnapKien = String(a.kien_boc?.[k] ?? "").trim()
  if (fromSnapKien) return fromSnapKien
  const fromSnapBoc = String(a.boc ?? "").trim()
  if (fromSnapBoc) return fromSnapBoc
  const fromLotBoc = String(lot?.boc ?? "").trim()
  if (fromLotBoc) return fromLotBoc
  return ""
}

/**
 * Tính tổng khối lượng (kg) của danh sách assignments bằng cách NHÓM tổng số bành
 * theo từng loại bành trước rồi mới gọi banhToKg() — đảm bảo 3 bành 33,33 kg luôn = đúng 100,00 kg
 * kể cả khi nằm ở 3 lô khác nhau.
 */
export function calcAssignmentsKg(
  assignments: ExportAssignmentLike[] | null | undefined,
  opts?: ResolveSpecOptions,
): number {
  const list = Array.isArray(assignments) ? assignments : []
  if (list.length === 0) {
    const fbBanh = Number(opts?.fallbackTongBanh) || 0
    if (fbBanh > 0) {
      return banhToKg(fbBanh, Number(opts?.fallbackLoaiBanh) > 0 ? opts!.fallbackLoaiBanh : 35)
    }
    return 0
  }
  const banhByWeight = new Map<number, number>()
  let totalBanh = 0
  for (const a of list) {
    const b = assignmentBanh(a)
    if (b <= 0) continue
    totalBanh += b
    const w = resolveAssignmentLoaiBanh(a, opts)
    banhByWeight.set(w, (banhByWeight.get(w) || 0) + b)
  }
  if (totalBanh === 0) {
    const fbBanh = Number(opts?.fallbackTongBanh) || 0
    if (fbBanh > 0) {
      return banhToKg(fbBanh, Number(opts?.fallbackLoaiBanh) > 0 ? opts!.fallbackLoaiBanh : 35)
    }
    return 0
  }
  let kg = 0
  for (const [w, b] of banhByWeight.entries()) {
    kg += banhToKg(b, w)
  }
  return Math.round(kg * 100) / 100
}

/** Tính tổng khối lượng (tấn) của danh sách assignments. */
export function calcAssignmentsTan(
  assignments: ExportAssignmentLike[] | null | undefined,
  opts?: ResolveSpecOptions,
): number {
  return calcAssignmentsKg(assignments, opts) / 1000
}

/** Wrapper tính kg cho 1 bản ghi export_orders. */
export function calcOrderKg(
  order: {
    assignments?: ExportAssignmentLike[] | null
    tong_banh?: number | null
    loai_banh?: number | null
  },
  opts?: Omit<ResolveSpecOptions, "fallbackLoaiBanh" | "fallbackTongBanh">,
): number {
  return calcAssignmentsKg(order.assignments, {
    ...opts,
    fallbackLoaiBanh: order.loai_banh,
    fallbackTongBanh: order.tong_banh,
  })
}

/** Wrapper tính tấn cho 1 bản ghi export_orders. */
export function calcOrderTan(
  order: {
    assignments?: ExportAssignmentLike[] | null
    tong_banh?: number | null
    loai_banh?: number | null
  },
  opts?: Omit<ResolveSpecOptions, "fallbackLoaiBanh" | "fallbackTongBanh">,
): number {
  return calcOrderKg(order, opts) / 1000
}

/** Tách chuỗi bọc lưu trong export_orders.loai_boc (ngăn cách bởi "; "). */
export function splitSavedLoaiBoc(raw?: string | null): string[] {
  const s = String(raw ?? "").trim()
  if (!s) return []
  return [...new Set(s.split(";").map((x) => x.trim()).filter(Boolean))]
}

/** Tóm tắt danh sách loại bành: vd "35 kg" hoặc "35 kg, 33,33 kg". */
export function formatLoaiBanhSummary(
  distinctLoaiBanh: number[],
  fallback?: number | null,
): string {
  const list =
    distinctLoaiBanh.length > 0
      ? distinctLoaiBanh
      : Number(fallback) > 0
        ? [roundBanh(Number(fallback))]
        : []
  if (list.length === 0) return "—"
  return list.map((w) => `${formatBanhLabel(w)} kg`).join(", ")
}

/** Nối danh sách bọc bằng "; " (an toàn vì tên bọc có dấu phẩy như "0,04"). */
export function formatLoaiBocSummary(
  distinctBoc: string[],
  fallback?: string | null,
): string {
  const cleaned = [...new Set(distinctBoc.map((x) => x.trim()).filter(Boolean))]
  if (cleaned.length > 0) return cleaned.join("; ")
  const fb = String(fallback ?? "").trim()
  return fb
}

/**
 * Tổng hợp phân bổ theo từng quy cách (loại bành + loại bọc) của danh sách assignments.
 * Tổng totalKg luôn khớp với calcAssignmentsKg (gom theo loai_banh trước khi nhân).
 */
export function summarizeOrderSpecs(
  assignments: ExportAssignmentLike[] | null | undefined,
  opts?: ResolveSpecOptions,
): OrderSpecSummary {
  const list = Array.isArray(assignments) ? assignments : []
  const groupMap = new Map<
    string,
    { loai_banh: number; boc: string; banh: number; lotIds: Set<string> }
  >()
  const distinctLoaiBanh: number[] = []
  const seenBanh = new Set<number>()
  const distinctBoc: string[] = []
  const seenBoc = new Set<string>()
  let totalBanh = 0

  for (const a of list) {
    const loaiBanh = resolveAssignmentLoaiBanh(a, opts)
    const lot = resolveLotFromMaps(a, opts?.lotById, opts?.canonicalLotByCode)
    const lotKey = lot?.id || a.lot_id || a.ma_lo || ""

    for (const k of KIEN_KEYS) {
      const n = Number(a[`kien_${k}`]) || 0
      if (n <= 0) continue
      totalBanh += n
      const boc = resolveKienBocForAssignment(a, k, opts)
      const bocNorm = normalizeBocText(boc)
      const key = `${loaiBanh}||${bocNorm}`
      let row = groupMap.get(key)
      if (!row) {
        row = { loai_banh: loaiBanh, boc, banh: 0, lotIds: new Set<string>() }
        groupMap.set(key, row)
      } else if (!row.boc && boc) {
        row.boc = boc
      }
      row.banh += n
      if (lotKey) row.lotIds.add(lotKey)

      if (!seenBanh.has(loaiBanh)) {
        seenBanh.add(loaiBanh)
        distinctLoaiBanh.push(loaiBanh)
      }
      if (boc && !seenBoc.has(bocNorm)) {
        seenBoc.add(bocNorm)
        distinctBoc.push(boc)
      }
    }
  }

  const bySpec: SpecBreakdownRow[] = Array.from(groupMap.values()).map((r) => {
    const kg = banhToKg(r.banh, r.loai_banh)
    return {
      loai_banh: r.loai_banh,
      boc: r.boc,
      banh: r.banh,
      kg,
      tan: banhToTan(r.banh, r.loai_banh),
      lotIds: Array.from(r.lotIds),
      lotCount: r.lotIds.size,
    }
  })

  if (distinctLoaiBanh.length === 0 && Number(opts?.fallbackLoaiBanh) > 0) {
    distinctLoaiBanh.push(roundBanh(Number(opts!.fallbackLoaiBanh)))
  }
  if (distinctBoc.length === 0 && opts?.fallbackLoaiBoc) {
    for (const b of splitSavedLoaiBoc(opts.fallbackLoaiBoc)) {
      const bn = normalizeBocText(b)
      if (!seenBoc.has(bn)) {
        seenBoc.add(bn)
        distinctBoc.push(b)
      }
    }
  }

  const totalKg = calcAssignmentsKg(list, opts)
  const effectiveTotalBanh =
    totalBanh > 0 ? totalBanh : Number(opts?.fallbackTongBanh) || 0

  return {
    bySpec,
    distinctLoaiBanh,
    distinctBoc,
    totalBanh: effectiveTotalBanh,
    totalKg,
    totalTan: totalKg / 1000,
  }
}

/** Kiểm tra 1 kiện (loại bành của lô + bọc của kiện) có khớp ít nhất 1 quy cách đã chọn không. */
export function kienMatchesSpecs(
  lotLoaiBanh: number,
  kienBoc: string,
  specs: ExportSpec[],
): boolean {
  if (!specs || specs.length === 0) return true
  const lw = roundBanh(Number(lotLoaiBanh) || 0)
  const kb = normalizeBocText(kienBoc)
  return specs.some((s) => {
    if (roundBanh(Number(s.loai_banh) || 0) !== lw) return false
    const sb = normalizeBocText(s.loai_boc)
    return !sb || kb === sb
  })
}

/** Rút gọn tên bọc để hiển thị trên chip/badge gọn gàng trên UI. */
export function shortBocLabel(boc: string | null | undefined, csr?: string | null): string {
  const s = String(boc ?? "").trim()
  if (!s) return "Không rõ bọc"
  let out = s.replace(/^Bọc nhãn\s*/i, "").replace(/^Bọc\s+/i, "")
  if (csr) {
    const escaped = csr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    out = out.replace(new RegExp(`\\s+${escaped}$`, "i"), "").trim()
  }
  return out || s
}
