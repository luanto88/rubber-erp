/**
 * Cân ép, bao gói (phiếu F07) — THUẦN. 1 lô nhập 1 lần, cùng lúc với KT thiết bị (`DryerGate.ep`).
 * Số lô bọc / thảm chưa có trong Kho vật tư ⇒ trực ca nhập, app gợi ý các số vừa dùng.
 */

/** Phần trực ca nhập */
export type PackInput = {
  boc: string
  bocLo: string
  tham: string
  thamLo: string
  /** Bành sau khi ép (cm) */
  dai: number
  ngang: number
  cao: number
  /** Trực ca đã chỉnh chiều cao; không có ⇒ `cao` chỉ là số điền sẵn, KHÔNG phải số đo */
  caoNhap?: boolean
  /** Nhiệt độ bành trước khi ép (°C) */
  nhiet: number
  /** Trực ca đã chỉnh nhiệt độ; không có ⇒ `nhiet` chỉ là số điền sẵn */
  nhietNhap?: boolean
  ghiChu?: string
}
export type PackCheck = PackInput & { /** "CV60" */ csr: string; loai: number }

/** Theo khuôn ép (cm) */
export const PACK_MOULD = { dai: 67, ngang: 33 } as const
/** Nhiệt độ bành trước khi ép tối đa (°C); vượt vẫn lưu được nhưng tô đỏ */
export const packMaxTemp = (latex: boolean): number => (latex ? 45 : 50)
/** Dài, ngang (cm) */
export const PACK_SIZE_TOL = 2
export const THAM_CU = "Cũ"
/** Thảm cũ tận dụng không còn số lô */
export const THAM_CU_LO = "Tận dụng"

/** "csrcv60|07cs/26" ⇒ "CV60"; lô ngoại lệ ⇒ "NL" */
export const hangOf = (key: string): string => key.split("|")[0].toUpperCase().replace("NGOẠI LỆ", "NL").replace(/^[CS]VR|^CSR/, "")

/** Chiều cao yêu cầu (cm). Lệch quá `PACK_CAO_TOL` vẫn lưu được nhưng tô đỏ. */
export const PACK_CAO_TOL = 0.5
export const caoChuan = (loai: number): number => (loai <= 20 ? 11 : 17)

/** Chiều cao điền sẵn: 17–20 cm (bành 20 kg: 11–13 cm), bước 0,5, cố định theo lô. */
export const defaultCao = (key: string, loai: number): number => caoChuan(loai) + (hash(key) % (loai <= 20 ? 5 : 7)) * 0.5

/** Nhiệt độ điền sẵn (°C): Mủ tạp 45–50, Mủ nước 38–45, cố định theo lô. */
export const defaultNhiet = (key: string, latex: boolean): number => (latex ? 38 : 45) + (hash(`${key}|nhiet`) % (latex ? 8 : 6))

function hash(key: string): number {
  let h = 2166136261
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  return h >>> 8
}

const LO_MAX = 30
const inside = (v: unknown, a: number, b: number) => typeof v === "number" && Number.isFinite(v) && v >= a && v <= b
/** Ô còn thiếu / sai đầu tiên; null = đủ */
export function packMissing(p: Partial<PackInput> | null | undefined): "bocLo" | "thamLo" | "nhiet" | "size" | null {
  const text = (v: unknown) => typeof v === "string" && v.trim().length > 0 && v.trim().length <= LO_MAX
  if (!p || !text(p.bocLo)) return "bocLo"
  if (!text(p.thamLo)) return "thamLo"
  if (!inside(p.dai, 40, 90) || !inside(p.ngang, 20, 50) || !inside(p.cao, 5, 40)) return "size"
  return inside(p.nhiet, 10, 120) ? null : "nhiet"
}

export const packBad = (p: Pick<PackInput, "dai" | "ngang" | "cao" | "nhiet">, loai: number, latex: boolean) => ({
  cao: Math.abs(p.cao - caoChuan(loai)) > PACK_CAO_TOL,
  dai: Math.abs(p.dai - PACK_MOULD.dai) > PACK_SIZE_TOL,
  ngang: Math.abs(p.ngang - PACK_MOULD.ngang) > PACK_SIZE_TOL,
  nhiet: p.nhiet > packMaxTemp(latex),
})

/** Số lô bọc / thảm vừa dùng cho đúng loại này, mới nhất trước. `recent`: mới → cũ */
export function recentLots(recent: Partial<PackInput>[], kind: "boc" | "tham", ten: string): string[] {
  const lo = kind === "boc" ? "bocLo" : "thamLo"
  return [...new Set(recent.filter((x) => x[kind] === ten).map((x) => x[lo]?.trim() ?? "").filter(Boolean))].slice(0, 3)
}

/** Dòng phiếu F07 lấy từ các lần KT thiết bị của ca (`F13Row`) */
export type F07Row = PackCheck & { at: number; lo: string }
export const f07Rows = (rows: { at: number; lo: string; ep?: PackCheck }[]): F07Row[] =>
  rows.flatMap((r) => (r.ep ? [{ ...r.ep, at: r.at, lo: r.lo.slice(0, r.lo.lastIndexOf("-")) }] : []))
