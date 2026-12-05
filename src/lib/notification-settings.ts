/**
 * Cấu hình tắt nhanh thông báo theo nhà máy (Telegram / Email / Chuông).
 *
 * File thuần TypeScript (dùng được ở cả Client lẫn Server):
 * - Định nghĩa danh sách module & kênh thực tế từng module sử dụng.
 * - Chuẩn hoá payload JSON từ `factories.notification_settings`.
 * - Helper kiểm tra trạng thái tắt (`isNotificationChannelMuted`) và ánh xạ từ route / doc_type / modun ký số.
 *
 * Quy ước boolean:
 *   `true`  = ĐANG TẮT (muted)
 *   `false` = ĐANG BẬT (mặc định khi chưa cấu hình)
 */

export type NotificationChannel = "telegram" | "email" | "bell"

export type NotificationModuleKey =
  | "iso"
  | "documents"
  | "maintenance"
  | "purchase"
  | "inventory"
  | "kpi"
  | "dispatch"
  | "quality"
  | "output"
  | "norms"
  | "attendance"
  | "export"
  | "storage"

export type ModuleChannelMuteMap = {
  telegram: boolean
  email: boolean
  bell: boolean
}

export type NotificationMuteSettings = {
  /** Tắt toàn bộ cả 3 kênh trên mọi module */
  mute_all: boolean
  /** Tắt từng kênh trên toàn bộ module */
  channels: ModuleChannelMuteMap
  /** Tắt chi tiết theo từng module + từng kênh */
  modules: Partial<Record<NotificationModuleKey, Partial<ModuleChannelMuteMap>>>
  updated_at?: string | null
  updated_by_name?: string | null
}

export type NotificationModuleMeta = {
  key: NotificationModuleKey
  label: string
  description: string
  /** Các kênh thực tế module này có gửi thông báo */
  channels: {
    telegram: boolean
    email: boolean
    bell: boolean
  }
}

export const NOTIFICATION_MODULES: NotificationModuleMeta[] = [
  {
    key: "iso",
    label: "Tài liệu & Biểu mẫu ISO",
    description: "Trình ký, phê duyệt, phân phối & thu hồi tài liệu/biểu mẫu ISO",
    channels: { telegram: true, email: true, bell: true },
  },
  {
    key: "documents",
    label: "Văn bản nội bộ",
    description: "Ký vòng phòng ban, phê duyệt, trả về & phân phối văn bản",
    channels: { telegram: true, email: true, bell: true },
  },
  {
    key: "maintenance",
    label: "Bảo trì & Thiết bị",
    description: "Biên bản sự cố/bảo dưỡng, phê duyệt, từ chối & ký số bảo trì",
    channels: { telegram: true, email: true, bell: true },
  },
  {
    key: "purchase",
    label: "Mua vật tư & Gia công",
    description: "Đề nghị mua VTHH/gia công ngoài, ký duyệt, nhập hàng & huỷ phiếu",
    channels: { telegram: true, email: true, bell: true },
  },
  {
    key: "inventory",
    label: "Kho vật tư (NXT & Báo cáo)",
    description: "Thay đổi nhập-xuất-chuyển kho, cảnh báo tồn thấp & báo cáo ngày",
    channels: { telegram: true, email: true, bell: true },
  },
  {
    key: "kpi",
    label: "Công việc & KPI / 5S",
    description: "Giao việc, tiến độ, gia hạn, chấm 5S, khiếu nại & chuông việc KPI",
    channels: { telegram: true, email: false, bell: true },
  },
  {
    key: "dispatch",
    label: "Điều xe",
    description: "Gửi duyệt / duyệt / trả về phiếu điều xe & ký bảng phân xe",
    channels: { telegram: true, email: true, bell: true },
  },
  {
    key: "quality",
    label: "Kiểm nghiệm & Chất lượng",
    description: "Ký số phiếu KQKN & cảnh báo lô rớt hạng trên chuông",
    channels: { telegram: true, email: true, bell: true },
  },
  {
    key: "output",
    label: "Sản lượng",
    description: "Duyệt sản lượng ngày & ký duyệt hồ sơ sản lượng",
    channels: { telegram: true, email: true, bell: true },
  },
  {
    key: "norms",
    label: "Định mức KTKT",
    description: "Trình ký & phê duyệt báo cáo định mức (Mẫu 8A, Mẫu 09)",
    channels: { telegram: true, email: true, bell: true },
  },
  {
    key: "attendance",
    label: "Chấm công & Điểm danh",
    description: "Chuông thông báo phiếu điểm danh chờ duyệt / trả về",
    channels: { telegram: false, email: false, bell: true },
  },
  {
    key: "export",
    label: "Xuất hàng",
    description: "Chuông đơn xuất chờ duyệt & ký duyệt chứng từ xuất hàng",
    channels: { telegram: true, email: true, bell: true },
  },
  {
    key: "storage",
    label: "Kho nguyên liệu",
    description: "Ký duyệt chứng từ kho nguyên liệu",
    channels: { telegram: true, email: true, bell: true },
  },
]

const VALID_MODULE_KEYS = new Set<string>(NOTIFICATION_MODULES.map((m) => m.key))

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationMuteSettings = {
  mute_all: false,
  channels: { telegram: false, email: false, bell: false },
  modules: {},
  updated_at: null,
  updated_by_name: null,
}

export function normalizeNotificationSettings(raw: unknown): NotificationMuteSettings {
  if (!raw || typeof raw !== "object") {
    return {
      mute_all: false,
      channels: { telegram: false, email: false, bell: false },
      modules: {},
      updated_at: null,
      updated_by_name: null,
    }
  }
  const obj = raw as Record<string, unknown>
  const ch = (obj.channels && typeof obj.channels === "object" ? obj.channels : {}) as Record<string, unknown>
  const rawModules = (obj.modules && typeof obj.modules === "object" ? obj.modules : {}) as Record<string, unknown>

  const modules: NotificationMuteSettings["modules"] = {}
  for (const [key, val] of Object.entries(rawModules)) {
    if (!VALID_MODULE_KEYS.has(key) || !val || typeof val !== "object") continue
    const v = val as Record<string, unknown>
    const telegram = Boolean(v.telegram)
    const email = Boolean(v.email)
    const bell = Boolean(v.bell)
    if (telegram || email || bell) {
      modules[key as NotificationModuleKey] = { telegram, email, bell }
    }
  }

  return {
    mute_all: Boolean(obj.mute_all),
    channels: {
      telegram: Boolean(ch.telegram),
      email: Boolean(ch.email),
      bell: Boolean(ch.bell),
    },
    modules,
    updated_at: typeof obj.updated_at === "string" ? obj.updated_at : null,
    updated_by_name: typeof obj.updated_by_name === "string" ? obj.updated_by_name : null,
  }
}

/** Ánh xạ `yeu_cau_ky.modun` (hoặc tên module tự do) sang `NotificationModuleKey` chuẩn. */
export function resolveNotificationModuleKey(modun?: string | null): NotificationModuleKey | null {
  if (!modun) return null
  const m = modun.trim().toLowerCase()
  if (m === "inventory_report") return "inventory"
  if (m === "iso_form" || m === "iso_document") return "iso"
  if (m === "van_ban") return "documents"
  if (VALID_MODULE_KEYS.has(m)) return m as NotificationModuleKey
  return null
}

/** Ánh xạ pathname (`/dashboard/...`) sang `NotificationModuleKey` để tắt chuông live theo module. */
export function resolveNotificationModuleFromPath(pathname: string): NotificationModuleKey | null {
  const match = (base: string) => pathname === base || pathname.startsWith(`${base}/`)
  if (match("/dashboard/iso")) return "iso"
  if (match("/dashboard/documents")) return "documents"
  if (match("/dashboard/maintenance")) return "maintenance"
  if (match("/dashboard/purchase")) return "purchase"
  if (match("/dashboard/inventory")) return "inventory"
  if (match("/dashboard/kpi")) return "kpi"
  if (match("/dashboard/dispatch")) return "dispatch"
  if (match("/dashboard/quality") || match("/dashboard/quality-analytics")) return "quality"
  if (match("/dashboard/output")) return "output"
  if (match("/dashboard/norms")) return "norms"
  if (match("/dashboard/attendance")) return "attendance"
  if (match("/dashboard/export")) return "export"
  if (match("/dashboard/storage")) return "storage"
  return null
}

/** Ánh xạ 1 dòng `notifications` (doc_type, link) sang `NotificationModuleKey` để lọc chuông client nếu cần. */
export function resolveNotificationModuleFromRow(row: {
  doc_type?: string | null
  link?: string | null
}): NotificationModuleKey | null {
  const dt = (row.doc_type || "").toLowerCase()
  if (dt === "iso" || dt === "iso_document" || dt === "iso_form") return "iso"
  if (dt === "van_ban") return "documents"
  if (dt === "attendance_sheet") return "attendance"
  if (dt === "dispatch_entry") return "dispatch"
  if (dt === "output_day") return "output"
  if (dt === "purchase_request") return "purchase"
  if (row.link) {
    try {
      const urlPath = row.link.startsWith("http") ? new URL(row.link).pathname : row.link
      const byPath = resolveNotificationModuleFromPath(urlPath)
      if (byPath) return byPath
    } catch {
      // ignore malformed link
    }
  }
  return null
}

/** Kiểm tra 1 kênh của 1 module có đang bị TẮT không (tính cả mức toàn hệ thống & mức kênh). */
export function isNotificationChannelMuted(
  settings: NotificationMuteSettings | null | undefined,
  moduleKey: NotificationModuleKey | null,
  channel: NotificationChannel,
): boolean {
  if (!settings) return false
  if (settings.mute_all) return true
  if (settings.channels[channel]) return true
  if (moduleKey && settings.modules[moduleKey]?.[channel]) return true
  return false
}

/** Kiểm tra có BẤT KỲ kênh hoặc module nào đang bị tắt hay không (để hiển thị cảnh báo cho admin). */
export function hasAnyNotificationMuted(settings: NotificationMuteSettings | null | undefined): boolean {
  if (!settings) return false
  if (settings.mute_all) return true
  if (settings.channels.telegram || settings.channels.email || settings.channels.bell) return true
  return Object.values(settings.modules).some((m) => Boolean(m?.telegram || m?.email || m?.bell))
}

/** Đếm số lượng mục đang bị tắt để tóm tắt ngắn gọn trên thanh tiêu đề / banner. */
export function summarizeMutedNotificationState(settings: NotificationMuteSettings): string {
  if (settings.mute_all) return "Đang tắt TẤT CẢ (Tele, Email, Chuông)"
  const parts: string[] = []
  if (settings.channels.telegram) parts.push("Tele")
  if (settings.channels.email) parts.push("Email")
  if (settings.channels.bell) parts.push("Chuông")
  const mutedModCount = Object.values(settings.modules).filter(
    (m) => Boolean(m?.telegram || m?.email || m?.bell),
  ).length
  if (parts.length && mutedModCount > 0) {
    return `Tắt ${parts.join(", ")} + ${mutedModCount} module`
  }
  if (parts.length) return `Đang tắt ${parts.join(", ")}`
  if (mutedModCount > 0) return `Đang tắt ${mutedModCount} module`
  return "Đang bật tất cả"
}

export const NOTIFICATION_SETTINGS_EVENT = "erp-notification-settings-changed"

export function broadcastNotificationSettingsChange(settings: NotificationMuteSettings): void {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent<NotificationMuteSettings>(NOTIFICATION_SETTINGS_EVENT, { detail: settings }))
}
