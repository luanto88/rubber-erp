// Nguồn DUY NHẤT cho chủng loại / loại bành / bành-kiện / lô tròn của Thành phẩm (client + server).
// Từ GĐ2 (2026-11-08) đọc cấu hình nhà máy `product_grade_types` qua tham số `cfg` (product-grade.ts);
// không truyền `cfg` ⇒ đúng quy tắc hard-code cũ. Hàm SQL product_grade_lo_tron() phải khớp logic này.

import { nlLineOf } from "@/lib/ngoai-le"
import { DEFAULT_PACKAGING, resolveBocOptions, type PackagingConfig } from "@/lib/product-packaging"
import {
  banhToKg,
  banhToTan,
  effectiveBaleKg,
  gradeLoaiBanhConfig,
  gradeLoaiBanhOptions,
  gradeLoaiCSRByDayChuyen,
  gradeDayChuyenOf,
  isBanh3333,
  type CsrPrefix,
  type GradeConfig,
  type LoaiBanhConfig,
} from "@/lib/product-grade"

export type { LoaiBanhConfig } from "@/lib/product-grade"
export { banhToKg, banhToTan, effectiveBaleKg, isBanh3333 }

export function getLoaiBanhConfig(loai_csr: string, selected_banh?: number, cfg?: GradeConfig | null): LoaiBanhConfig {
  return gradeLoaiBanhConfig(cfg, loai_csr, selected_banh)
}

/** `current` = loại bành đang lưu trên lô/phiếu — luôn giữ trong danh sách (dữ liệu cũ không mất). */
export function getLoaiBanhOptions(loai_csr: string, cfg?: GradeConfig | null, current?: number | null): number[] {
  return gradeLoaiBanhOptions(cfg, loai_csr, current)
}

export function getLoaiCSRByDayChuyen(dc: string, prefix: CsrPrefix, cfg?: GradeConfig | null): string[] {
  return gradeLoaiCSRByDayChuyen(cfg, dc, prefix)
}

/**
 * Danh sách bọc của (dây chuyền, chủng loại). Nguồn = bảng product_packaging_types (truyền `cfg` đã tải);
 * không truyền ⇒ danh sách mặc định (đúng hành vi hard-code cũ).
 */
export function getBocsForLoaiCSR(dc: string, loai_csr: string, cfg?: PackagingConfig | null): string[] {
  return resolveBocOptions(cfg ?? DEFAULT_PACKAGING, dc, loai_csr)
}

const MU_NUOC_CSR_SUFFIX = ["L", "3L", "5", "CV50", "CV60"]

/** Dây chuyền suy từ loại CSR (CSRL/SVR3L/CSRCV50… ⇒ Mủ nước, còn lại Mủ tạp); có cấu hình thì theo cấu hình. */
export function dayChuyenForCsr(loaiCsr: string, cfg?: GradeConfig | null): string {
  const fromCfg = gradeDayChuyenOf(cfg, loaiCsr)
  if (fromCfg) return fromCfg
  const suffix = String(loaiCsr || "").replace(/\s+/g, "").toUpperCase().replace(/^(CSR|SVR)/, "")
  return MU_NUOC_CSR_SUFFIX.includes(suffix) ? "Mủ nước" : "Mủ tạp"
}

/** Dây chuyền của 1 lô: theo lô → đuôi NLT / NLN của lô ngoại lệ → chủng loại */
export function dayChuyenOfLot(
  lot: { day_chuyen?: string | null; ma_lo?: string | null; suffix?: string | null; loai_csr?: string | null } | null | undefined,
  cfg?: GradeConfig | null,
): string {
  return (lot?.day_chuyen || "").trim() || nlLineOf(lot?.ma_lo) || nlLineOf(lot?.suffix) || dayChuyenForCsr(lot?.loai_csr || "", cfg)
}

/** Đệm số lô 1 chữ số thành 2 chữ số (1..9 → "01".."09"; 10+ giữ nguyên). */
export function formatLotNum(num: number): string {
  if (!Number.isFinite(num)) return String(num)
  const n = Math.trunc(num)
  if (n >= 0 && n < 10) return String(n).padStart(2, "0")
  return String(n)
}

export function buildMaLo(num: number, suffix: string, year: string): string {
  const formatted = formatLotNum(num)
  return suffix === "" ? `${formatted}/${year}` : `${formatted}${suffix}/${year}`
}

// Nhãn in bỏ phần năm — vì nhãn đã có dòng "Ngày:" ghi tay, không cần lặp lại năm
export function buildShortLotLabel(num: number, suffix: string): string {
  return `${formatLotNum(num)}${suffix}`
}

/** Lấy 2 chữ số năm từ mã lô (vd "01cs/27" → "27", "01cs/2027" → "27", không có "/" → ""). */
export function extractLotYear(maLo?: string | null): string {
  const s = String(maLo || "").trim()
  const idx = s.lastIndexOf("/")
  if (idx < 0) return ""
  const tail = s.slice(idx + 1).replace(/\D/g, "")
  if (!tail) return ""
  return tail.length >= 2 ? tail.slice(-2) : tail
}

/** Sắp xếp lô đa năm tăng dần theo năm rồi tới số lô (2064cs/26 luôn đứng trước 01cs/27). */
export function compareLotYearNum(
  a: { year?: string | null; ma_lo?: string | null; num?: number | null },
  b: { year?: string | null; ma_lo?: string | null; num?: number | null },
): number {
  const ya = Number((a.year || extractLotYear(a.ma_lo) || "").replace(/\D/g, "").slice(-2)) || 0
  const yb = Number((b.year || extractLotYear(b.ma_lo) || "").replace(/\D/g, "").slice(-2)) || 0
  if (ya !== yb) return ya - yb
  const na = Number(a.num || 0)
  const nb = Number(b.num || 0)
  if (na !== nb) return na - nb
  return String(a.ma_lo || "").localeCompare(String(b.ma_lo || ""), "vi")
}

export function kienWeightKg(cfg: LoaiBanhConfig): number {
  return banhToKg(cfg.max_per_kien, cfg.loai_banh)
}
