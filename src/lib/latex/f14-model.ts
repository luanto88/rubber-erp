// Mô hình dữ liệu & hàm thuần cho Sổ theo dõi hóa chất đánh đông (NMCB-QT01-F14).
// File THUẦN (không import server/supabase) — dùng chung cho server action, PDF, Excel, UI và unit test.

export const F14_DOC_CODE = "NMCB-QT01-F14"
export const F14_TITLE = "Sổ theo dõi hóa chất đánh đông"
export const F14_PDF_TITLE = "BÁO CÁO SỬ DỤNG HÓA CHẤT MỦ NƯỚC"

export type F14CutChemCode = "PR0015" | "LP152"
export type F14CutChemMode = "PR0015" | "LP152" | "MIXED" | "NONE"

export type F14FilterInput = {
  from: string
  to: string
  csrList?: string[]
  nguonList?: string[]
  chungNhanList?: string[]
  search?: string
}

export type F14TankRow = {
  tank_id: string
  ngan_id: string
  ngay: string
  ma_ho: string
  vi_tri: string
  nguon_goc: string
  chung_nhan: string | null
  loai_csr: string | null
  quy_kho_kg: number
  muong_label: string
  ph_dau: number | null
  ph_co_has: number | null
  /** pH sau HAS (CV50/60) hoặc pH đầu (L/3L/5S) */
  ph_sau: number | null
  /** pH đánh đông trung bình của các mương thường */
  ph_dd: number | null
  /** Độ nhớt Mooney test nhanh */
  do_nhot: number | null
  /** Hóa chất cắt mạch hồ này dùng (PR0015 / LP152), null nếu không dùng */
  cat_mach_code: F14CutChemCode | null
  cat_mach_g_per_tan: number | null
  cat_mach_kg: number
  has_kg: number
  acid_formic_kg: number
  nh3_cap_xe_kg: number
  nh3_do_ho_kg: number
  meta_kg: number
}

export type F14Summary = {
  tong_ho: number
  tong_qk_kg: number
  cat_mach_mode: F14CutChemMode
  tong_cat_mach_kg: number
  tong_pr0015_kg: number
  tong_lp152_kg: number
  tong_has_kg: number
  tong_acid_formic_kg: number
  tong_nh3_cap_xe_kg: number
  tong_nh3_do_ho_kg: number
  tong_nh3_kg: number
  tong_meta_kg: number
}

export type F14PeriodData = {
  factoryName: string
  from: string
  to: string
  filters: {
    csrList: string[]
    nguonList: string[]
    chungNhanList: string[]
    search: string
  }
  rows: F14TankRow[]
  summary: F14Summary
  filterOptions: {
    csr: string[]
    nguon: string[]
    chungNhan: string[]
  }
}

export type F14SnapshotStatus = "chua_gui_ky" | "cho_ky" | "tra_ve" | "da_phe_duyet" | "huy"

const r2 = (n: number) => Math.round(n * 100) / 100
const r3 = (n: number) => Math.round(n * 1000) / 1000

/**
 * Gộp danh sách mương của 1 hồ thành chuỗi gọn:
 * - Các mương số liên tiếp gộp thành khoảng `start-end` (vd `[2..13]` ⇒ `"2-13"`, `[2..8, 12]` ⇒ `"2-8, 12"`).
 * - Mương bọt (`la_bot = true`) gắn hậu tố ` bọt` ở cuối (vd `"9 bọt"`).
 * Kết quả mẫu: `"2-13, 9 bọt"` hoặc `"2-8, 12, 9 bọt"`.
 */
export function formatTroughRange(
  troughs: Array<{ so_muong?: string | null; ma_muong?: string | null; la_bot?: boolean | null }>,
): string {
  if (!Array.isArray(troughs) || troughs.length === 0) return ""

  const nums: number[] = []
  const otherNormals: string[] = []
  const foamParts: string[] = []

  for (const t of troughs) {
    const label = String(t.ma_muong ?? t.so_muong ?? "").trim()
    if (t.la_bot) {
      if (label) {
        const clean = label.replace(/\s*bọt$/i, "").trim()
        foamParts.push(clean ? `${clean} bọt` : "bọt")
      } else {
        foamParts.push("bọt")
      }
      continue
    }
    if (!label) continue
    if (/^\d+$/.test(label)) {
      nums.push(Number(label))
    } else {
      otherNormals.push(label)
    }
  }

  const parts: string[] = []
  if (nums.length > 0) {
    const uniqueSorted = [...new Set(nums)].sort((a, b) => a - b)
    let start = uniqueSorted[0]
    let prev = uniqueSorted[0]
    for (let i = 1; i < uniqueSorted.length; i++) {
      const cur = uniqueSorted[i]
      if (cur === prev + 1) {
        prev = cur
      } else {
        parts.push(start === prev ? String(start) : `${start}-${prev}`)
        start = cur
        prev = cur
      }
    }
    parts.push(start === prev ? String(start) : `${start}-${prev}`)
  }

  if (otherNormals.length > 0) {
    parts.push(...[...new Set(otherNormals)])
  }
  if (foamParts.length > 0) {
    parts.push(...[...new Set(foamParts)])
  }

  return parts.join(", ")
}

/** Tổng hợp 17 cột Sổ theo dõi hóa chất đánh đông F14 và tự nhận diện chế độ PR0015 / LP152 / MIXED. */
export function summarizeF14Rows(rows: F14TankRow[]): F14Summary {
  let tongQk = 0
  let tongPr0015 = 0
  let tongLp152 = 0
  let tongHas = 0
  let tongAcid = 0
  let tongNh3Xe = 0
  let tongNh3Ho = 0
  let tongMeta = 0
  let hasPr0015 = false
  let hasLp152 = false

  for (const r of rows) {
    tongQk += Number(r.quy_kho_kg || 0)
    tongHas += Number(r.has_kg || 0)
    tongAcid += Number(r.acid_formic_kg || 0)
    tongNh3Xe += Number(r.nh3_cap_xe_kg || 0)
    tongNh3Ho += Number(r.nh3_do_ho_kg || 0)
    tongMeta += Number(r.meta_kg || 0)

    const usedCut = (r.cat_mach_g_per_tan != null && r.cat_mach_g_per_tan > 0) || r.cat_mach_kg > 0
    if (usedCut) {
      if (r.cat_mach_code === "PR0015") {
        hasPr0015 = true
        tongPr0015 += Number(r.cat_mach_kg || 0)
      } else if (r.cat_mach_code === "LP152") {
        hasLp152 = true
        tongLp152 += Number(r.cat_mach_kg || 0)
      }
    }
  }

  const cat_mach_mode: F14CutChemMode =
    hasPr0015 && hasLp152 ? "MIXED" : hasPr0015 ? "PR0015" : hasLp152 ? "LP152" : "NONE"

  const pr = r3(tongPr0015)
  const lp = r3(tongLp152)
  const nh3Xe = r3(tongNh3Xe)
  const nh3Ho = r3(tongNh3Ho)

  return {
    tong_ho: rows.length,
    tong_qk_kg: r2(tongQk),
    cat_mach_mode,
    tong_cat_mach_kg: r3(pr + lp),
    tong_pr0015_kg: pr,
    tong_lp152_kg: lp,
    tong_has_kg: r3(tongHas),
    tong_acid_formic_kg: r3(tongAcid),
    tong_nh3_cap_xe_kg: nh3Xe,
    tong_nh3_do_ho_kg: nh3Ho,
    tong_nh3_kg: r3(nh3Xe + nh3Ho),
    tong_meta_kg: r3(tongMeta),
  }
}

/** Tiêu đề 2 cột hóa chất cắt mạch theo thực tế kỳ báo cáo. */
export function f14CutChemHeaders(mode: F14CutChemMode): { doseHeader: string; kgHeader: string } {
  if (mode === "PR0015") return { doseHeader: "PR0015 (g/tấn)", kgHeader: "PR0015 (kg)" }
  if (mode === "LP152") return { doseHeader: "LP152 (g/tấn)", kgHeader: "LP152 (kg)" }
  return { doseHeader: "Cắt mạch (g/tấn)", kgHeader: "Cắt mạch (kg)" }
}

/** Hiển thị giá trị ô hóa chất cắt mạch (gắn tiền tố mã khi kỳ có cả PR0015 và LP152). */
export function formatF14CutChemCell(
  row: Pick<F14TankRow, "cat_mach_code" | "cat_mach_g_per_tan" | "cat_mach_kg">,
  mode: F14CutChemMode,
  kind: "dose" | "kg",
): string {
  const val = kind === "dose" ? row.cat_mach_g_per_tan : row.cat_mach_kg
  if (val == null || !(val > 0) || !Number.isFinite(val)) return ""
  const numStr = val.toLocaleString("vi-VN", { maximumFractionDigits: kind === "dose" ? 1 : 3 })
  if (mode === "MIXED" && row.cat_mach_code) {
    return `${row.cat_mach_code}: ${numStr}`
  }
  return numStr
}

export function formatIsoDateVN(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""))
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || "")
}

export function f14PeriodLabel(from: string, to: string): string {
  if (from && to && from === to) return `Ngày ${formatIsoDateVN(from)}`
  return `${formatIsoDateVN(from)} – ${formatIsoDateVN(to)}`
}

export function f14PdfFileName(from: string, to: string): string {
  const f = formatIsoDateVN(from).replace(/\//g, "-")
  const t = formatIsoDateVN(to).replace(/\//g, "-")
  return `${F14_DOC_CODE} ${f} den ${t}.pdf`
}

export function f14ExcelFileName(from: string, to: string): string {
  const f = formatIsoDateVN(from).replace(/\//g, "-")
  const t = formatIsoDateVN(to).replace(/\//g, "-")
  return `${F14_DOC_CODE}_${f}_den_${t}.xlsx`
}
