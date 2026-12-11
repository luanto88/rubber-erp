// Sổ cấu hình chữ ký cho PHIẾU HỆ THỐNG (phiếu app tự dựng PDF, không có file gốc để kéo-thả vị trí) — 2026-12-06.
//
// Mỗi loại phiếu khai 1 lần: các vai trò ký (thứ tự, nhãn in trên phiếu, vai trò trong lõi ký). Builder PDF gọi
// `drawSignatureBlock` (pdf-block.ts) với đúng danh sách vai trò ⇒ khối ký chia N cột ở cuối phiếu, trả toạ độ khung
// theo vai trò; route gửi ký + hộp chọn người ký đọc cùng danh sách. Thêm biểu mẫu mới = 1 mục ở đây + 1 lần gọi helper.
// Vị trí khác chuẩn (giữa phiếu, 3 chữ ký trên 2 hàng…) để sau: khi cần, cho dùng màn "Cài đặt vị trí ký" (mau_vi_tri,
// khoá `system:<loai>`) ghi đè vị trí mặc định.
//
// File THUẦN (không import server / jsPDF) — dùng được ở client, route và builder.

export type SystemSignRoleKey = "nguoi_lap" | "giam_doc"

export type SystemSignRole = {
  key: SystemSignRoleKey
  /** Nhãn in trên phiếu (chữ hoa). */
  nhan: string
  /** Nhãn trong hộp gửi ký / tiến trình. */
  nhanChon: string
  thuTu: number
  vaiTro: "ky" | "phe_duyet"
}

export type SystemReportLoai = "product_f11" | "product_f12" | "latex_f14"

export type SystemReportConfig = {
  loai: SystemReportLoai
  maTaiLieu: string
  tenPhieu: string
  /** Bản cứng tương ứng. */
  snapshotKind: "F11" | "F12" | "F14"
  /** Cột trái → phải trên phiếu. */
  roles: SystemSignRole[]
}

const NGUOI_LAP: SystemSignRole = { key: "nguoi_lap", nhan: "NGƯỜI LẬP", nhanChon: "Người lập", thuTu: 10, vaiTro: "ky" }
const GIAM_DOC: SystemSignRole = {
  key: "giam_doc",
  nhan: "GIÁM ĐỐC NHÀ MÁY",
  nhanChon: "Giám đốc",
  thuTu: 20,
  vaiTro: "phe_duyet",
}
const BAN_GIAM_DOC: SystemSignRole = {
  key: "giam_doc",
  nhan: "BAN GIÁM ĐỐC",
  nhanChon: "Ban giám đốc",
  thuTu: 20,
  vaiTro: "phe_duyet",
}

export const SYSTEM_REPORTS: Record<SystemReportLoai, SystemReportConfig> = {
  product_f11: {
    loai: "product_f11",
    maTaiLieu: "NMCB-QT01-F11",
    tenPhieu: "Báo cáo lô sản xuất",
    snapshotKind: "F11",
    roles: [NGUOI_LAP, GIAM_DOC],
  },
  product_f12: {
    loai: "product_f12",
    maTaiLieu: "NMCB-QT01-F12",
    tenPhieu: "Báo cáo sản xuất hằng ngày",
    snapshotKind: "F12",
    roles: [NGUOI_LAP, GIAM_DOC],
  },
  latex_f14: {
    loai: "latex_f14",
    maTaiLieu: "NMCB-QT01-F14",
    tenPhieu: "Sổ theo dõi hóa chất đánh đông",
    snapshotKind: "F14",
    roles: [NGUOI_LAP, BAN_GIAM_DOC],
  },
}

export function systemReportForSnapshot(kind: string): SystemReportConfig | null {
  return Object.values(SYSTEM_REPORTS).find((c) => c.snapshotKind === kind) ?? null
}

export type BoxMm = { x: number; y: number; w: number; h: number }
export type RoleBoxes = { page: number; chuKyBox: BoxMm; tenBox: BoxMm }

/** Toạ độ khung ký lưu kèm bản cứng (`product_shift_report_snapshots.sign_boxes`). Gốc trên-trái, mm. */
export type SnapshotSignBoxes = {
  /** Chiều cao trang chứa khối ký (297 dọc, 210 ngang) — để quy đổi sang point gốc dưới-trái. */
  pageHeightMm: number
  roles: Partial<Record<SystemSignRoleKey, RoleBoxes>>
}
