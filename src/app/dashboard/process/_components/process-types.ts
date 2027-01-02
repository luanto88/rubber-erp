// Types và helpers cho module Kiểm soát quá trình

import { getFactoryTodayISO } from "@/lib/date-utils"
import type { SampleKien } from "@/lib/dryer/sample-plan"
import type { MeasuredSample, SampleBoxInfo } from "../measurements/sample-actions"

export type ProcessParam = {
  id: string
  factory_id: string
  ngay: string
  day_chuyen: string
  loai_csr: string | null
  nhiet_do_dau_1: number | null
  nhiet_do_dau_2: number | null
  thoi_gian_say: number | null
  /** Công suất dây chuyền (tấn/giờ) — dùng tính giờ cán mương Mủ nước. Migration 20261250. */
  cong_suat_tan_gio?: number | null
  ghi_chu: string | null
  logged_by: string | null
  created_at: string
}

export type QuickMeasurementSheet = {
  id: string
  factory_id: string
  ma_phieu: string | null
  ngay: string
  day_chuyen: string | null
  chung_loai: string | null
  loai_csr: string | null
  created_by: string | null
  created_at: string
  rows?: QuickMeasurementRow[]
}

export type QuickMeasurementRow = {
  id: string
  sheet_id: string
  factory_id: string
  so_mau: number | null
  chi_tieu: string[]
  thung: string | null
  lo: string | null
  mau: string | null
  che_do_say: string | null
  ca_sx: string | null
  ngan_id: string | null
  so_ngay_luu: number | null
  ket_qua: Record<string, number | null>
  image_urls: string[]
  nguoi_do: string | null
  ghi_chu: string | null
  sort_order: number
  created_at: string
  // Mẫu quét tem (migration 20261287); dòng nhập tay để trống
  lo_key?: string | null
  kien?: string | null
  mau_so?: number | null
  do_luc?: string | null
  thung_nguon?: "that" | "du_kien" | "tay" | null
  thung_that?: string | null
  thung_ra?: string | null
}

type SampleText = Pick<QuickMeasurementRow, "thung" | "lo" | "mau" | "kien" | "thung_nguon">
/** Thùng · lô·kiện · mẫu, vd ["47 (dự kiến)", "2349cs·A", "2"] */
export function sampleParts(r: SampleText): string[] {
  const note = !r.kien || !r.thung ? "" : r.thung_nguon === "du_kien" ? " (dự kiến)" : r.thung_nguon === "tay" ? " (sửa tay)" : ""
  return [r.thung && `${r.thung}${note}`, r.lo && `${r.lo}${r.kien ? `·${r.kien}` : ""}`, r.mau].filter((x): x is string => !!x)
}

// Chỉ tiêu có sẵn theo chủng loại (cố định, mirror quality module)
export const CHI_TIEU_BY_CSR: Record<string, string[]> = {
  "10":   ["Po", "Mo"],
  "20":   ["Po", "Mo"],
  "L":    ["Po", "Màu sắc"],
  "3L":   ["Po", "Màu sắc"],
  "5":    ["Po"],
  "CV50": ["Po", "Mo"],
  "CV60": ["Po", "Mo"],
}

export const ALL_CSR_TYPES = ["10", "20", "L", "3L", "5", "CV50", "CV60"]

export const CSR_BY_DAY_CHUYEN: Record<string, string[]> = {
  "Mủ tạp":  ["10", "20"],
  "Mủ nước": ["L", "3L", "5", "CV50", "CV60"],
}

// Prefix mã phiếu theo dây chuyền (hoặc chủng loại — giá trị giống nhau)
export function getMaPhieuPrefix(day_chuyen: string | null): string {
  return day_chuyen === "Mủ tạp" ? "MT" : "MN"
}

// Format ngày ddmmyy cho mã phiếu
export function formatDdMmYy(dateStr: string): string {
  const d = new Date(dateStr)
  const dd = String(d.getDate()).padStart(2, "0")
  const mm = String(d.getMonth() + 1).padStart(2, "0")
  const yy = String(d.getFullYear()).slice(-2)
  return `${dd}${mm}${yy}`
}

// Lấy tên hiển thị chỉ tiêu (2 ký tự đầu cho CT display)
export function getChiTieuShort(ct: string): string {
  return ct.slice(0, 2)
}

// Tính số ngày lưu từ ngày bắt đầu ngăn
export function calcSoNgayLuu(ngayDo: string, ngayBd: string): number {
  const a = new Date(ngayDo)
  const b = new Date(ngayBd)
  return Math.max(0, Math.round((a.getTime() - b.getTime()) / 86400000))
}

// Dòng process_params dùng để gợi ý chế độ sấy — kèm ngay/created_at/loai_csr để so sánh "mới hơn"
export type CheDoRow = {
  nhiet_do_dau_1: number | null
  nhiet_do_dau_2: number | null
  thoi_gian_say: number | null
  cong_suat_tan_gio?: number | null
  ngay: string
  created_at: string
  loai_csr: string | null
}

export type CheDoSuggestion = {
  row: CheDoRow | null
  warning: string | null
}

// So 2 bản ghi process_params: bản khớp đúng Loại CSR đang chọn (csrMatch) và bản mới nhất
// của cả dây chuyền bất kể CSR (latestAny). Ưu tiên dùng csrMatch làm gợi ý chính thức (giữ
// đúng nghiệp vụ "chế độ sấy có thể khác nhau theo CSR"), nhưng cảnh báo nếu latestAny mới hơn
// và khác CSR — vì có thể người vận hành vừa cập nhật chế độ mới mà quên chọn đúng CSR.
export function resolveCheDoSuggestion(
  csrMatch: CheDoRow | null,
  latestAny: CheDoRow | null,
  formLoaiCsr: string,
  formatDateFn: (iso: string) => string,
): CheDoSuggestion {
  const isNewer = (a: CheDoRow, b: CheDoRow) => {
    if (a.ngay !== b.ngay) return a.ngay > b.ngay
    return new Date(a.created_at).getTime() > new Date(b.created_at).getTime()
  }
  if (csrMatch) {
    const hasNewerOtherCsr = !!latestAny && latestAny.loai_csr !== formLoaiCsr && isNewer(latestAny, csrMatch)
    return {
      row: csrMatch,
      warning: hasNewerOtherCsr
        ? `Có chế độ mới hơn ngày ${formatDateFn(latestAny!.ngay)} ghi nhận cho CSR ${latestAny!.loai_csr || "chưa chọn"} — kiểm tra lại nếu dây chuyền chỉ chạy 1 chế độ.`
        : null,
    }
  }
  if (latestAny) {
    return {
      row: latestAny,
      warning: `Chưa có dữ liệu riêng cho CSR ${formLoaiCsr}, đang dùng chế độ gần nhất của dây chuyền (ngày ${formatDateFn(latestAny.ngay)}, CSR ${latestAny.loai_csr || "chưa chọn"}).`,
    }
  }
  return { row: null, warning: null }
}

export type EmptyProcessParamForm = {
  ngay: string
  day_chuyen: string
  loai_csr: string
  nhiet_do_dau_1: string
  nhiet_do_dau_2: string
  thoi_gian_say: string
  cong_suat_tan_gio: string
  ghi_chu: string
}

export function emptyProcessParamForm(): EmptyProcessParamForm {
  return {
    ngay: getFactoryTodayISO(),
    day_chuyen: "",
    loai_csr: "",
    nhiet_do_dau_1: "",
    nhiet_do_dau_2: "",
    thoi_gian_say: "",
    cong_suat_tan_gio: "",
    ghi_chu: "",
  }
}

/** Liên kết tem kiện của 1 dòng đo */
export type SampleTem = {
  loKey: string
  kien: SampleKien
  mauSo: number | null
  doLuc: string
  nguon: "that" | "du_kien" | "tay"
  /** null / rỗng khi mở lại dòng đã lưu: máy chủ tính lại sau khi lưu */
  perKien: number | null
  boxes: Record<number, SampleBoxInfo> | null
  measured: MeasuredSample[]
  thungThat: string | null
}

export type MeasurementRowDraft = {
  tem?: SampleTem | null
  /** Vừa bỏ liên kết tem ⇒ xoá các cột liên kết khi lưu */
  temBo?: boolean
  /** Đã bấm "Nhập tay" (hoặc dòng đã lưu) ⇒ hiện form dù còn trống */
  mo?: boolean
  id: string  // temp id for UI key
  chi_tieu: string[]
  thung: string
  lo: string
  mau: string
  che_do_say: string
  ca_sx: string
  ngan_id: string
  so_ngay_luu: number | null
  ket_qua: Record<string, string>
  image_urls: string[]
  nguoi_do: string
  ghi_chu: string
}

export function emptyMeasurementRow(defaultNguoiDo = "", defaultCheDo = "", defaultChiTieu: string[] = []): MeasurementRowDraft {
  return {
    id: Math.random().toString(36).slice(2),
    chi_tieu: [...defaultChiTieu],
    thung: "",
    lo: "",
    mau: "",
    che_do_say: defaultCheDo,
    ca_sx: "",
    ngan_id: "",
    so_ngay_luu: null,
    ket_qua: Object.fromEntries(defaultChiTieu.map(ct => [ct, ""])),
    image_urls: [],
    nguoi_do: defaultNguoiDo,
    ghi_chu: "",
  }
}
