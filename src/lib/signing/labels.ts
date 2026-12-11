// Nhãn tiếng Việt dùng chung cho hệ thống ký số (`yeu_cau_ky.modun` / `.loai_tai_lieu`).
//
// Trước đây 2 bảng map này nằm cục bộ trong `src/app/dashboard/ky/[id]/page.tsx`; tách ra đây
// để phần thông báo server-side (`src/lib/signing/notify.ts`) dùng lại đúng CÙNG một nguồn —
// tránh tình trạng chuông/Telegram hiển thị mã snake_case nội bộ trong khi SignScreen hiển thị
// tiếng Việt. File thuần const, không import gì server-only nên client vẫn dùng được.

export const MODUN_LABEL: Record<string, string> = {
  quality: "Chất lượng",
  export: "Xuất hàng",
  maintenance: "Bảo trì",
  dispatch: "Điều xe",
  output: "Sản lượng",
  storage: "Kho nguyên liệu",
  purchase: "Mua vật tư",
  norms: "Định mức KTKT",
  inventory_report: "Kho vật tư",
  product: "Thành phẩm",
}

// Nhãn tiếng Việt cho yeu_cau_ky.loai_tai_lieu — trước đây in thẳng mã snake_case nội bộ
// (vd "dispatch_bang_phan_xe") ra màn hình (bug đã báo 2026-09-01). Danh sách đủ 6 giá trị
// đang tồn tại trong hệ thống (grep toàn bộ nơi gọi createSigningRequest với loaiTaiLieu:).
export const LOAI_TAI_LIEU_LABEL: Record<string, string> = {
  dispatch_bang_phan_xe: "Bảng phân xe",
  quality_kqkn: "Phiếu KQKN",
  su_co_nho: "Biên bản sự cố",
  bao_duong: "Biên bản bảo dưỡng",
  bao_duong_xe: "Biên bản bảo dưỡng xe",
  sua_chua_nho_xe: "Biên bản sửa chữa nhỏ xe",
  purchase_request: "Phiếu đề nghị mua VTHH",
  norm_report_8a: "Báo cáo kết quả sản xuất (Mẫu 8A)",
  norm_report_09: "Báo cáo điện nước (Mẫu 09)",
  inventory_daily_vt_hc: "Báo cáo sử dụng vật tư hóa chất theo ngày",
  inventory_daily_dau_12b: "Báo cáo sử dụng dầu theo ngày (Mẫu 12B)",
  product_f11: "Báo cáo lô sản xuất (F11)",
  product_f12: "Báo cáo sản xuất hằng ngày (F12)",
  latex_f14: "Sổ theo dõi hóa chất đánh đông (F14)",
}

export function modunLabel(modun: string): string {
  return MODUN_LABEL[modun] || modun
}

export function loaiTaiLieuLabel(loaiTaiLieu: string): string {
  return LOAI_TAI_LIEU_LABEL[loaiTaiLieu] || loaiTaiLieu
}

/** Kiểm tra chuỗi có phải UUID không */
export function isUuid(val?: string | null): boolean {
  if (!val) return false
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim())
}

/**
 * Format mã hồ sơ hiển thị:
 * - Nếu rỗng hoặc là raw UUID thì trả về rỗng (tránh in ID kỹ thuật ra giao diện người dùng).
 * - Nếu là ngày YYYY-MM-DD thuần túy thì chuyển sang DD/MM/YYYY.
 */
export function formatMaHoSoDisplay(maHoSo?: string | null): string {
  if (!maHoSo) return ""
  const trimmed = maHoSo.trim()
  if (isUuid(trimmed)) return ""
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split("-")
    return `${d}/${m}/${y}`
  }
  return trimmed
}

/**
 * Tạo nhãn nghiệp vụ tiêu chuẩn cho biên bản bảo trì:
 * - Ưu tiên ma_bb nếu có: "[ma_bb] ([Bộ phận] - [Mã TB])" hoặc "[ma_bb]"
 * - Hoặc: "DD/MM/YYYY - [Bộ phận] - [Mã TB]"
 */
export function buildMaintenanceDocLabel(rec: {
  ma_bb?: string | null
  ngay?: string | null
  bo_phan?: string | null
  lines?: { ma_tb?: string | null }[]
}): string {
  const dateFormatted = formatMaHoSoDisplay(rec.ngay)
  const boPhan = (rec.bo_phan || "").trim()
  const lines = rec.lines || []
  const maTbList = Array.from(new Set(lines.map((l) => l.ma_tb?.trim()).filter(Boolean)))
  const maTbStr = maTbList.join(", ")

  if (rec.ma_bb?.trim()) {
    const sub = [boPhan, maTbStr].filter(Boolean).join(" - ")
    return sub ? `${rec.ma_bb.trim()} (${sub})` : rec.ma_bb.trim()
  }

  const parts = [dateFormatted, boPhan, maTbStr].filter(Boolean)
  return parts.length > 0 ? parts.join(" - ") : ""
}

/** Nhãn 1 dòng mô tả hồ sơ, vd: "Bảng phân xe 25/09/2026 · Điều xe" hoặc "Biên bản sự cố 25/09/2026 - Mủ tạp - MC1 · Bảo trì" */
export function signingDocLabel(modun: string, loaiTaiLieu: string, maHoSo?: string | null): string {
  const displayMaHoSo = formatMaHoSoDisplay(maHoSo)
  return `${loaiTaiLieuLabel(loaiTaiLieu)}${displayMaHoSo ? ` ${displayMaHoSo}` : ""} · ${modunLabel(modun)}`
}

