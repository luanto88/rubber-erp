import { getSupabaseAdmin } from "@/lib/supabase-admin"
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  isNotificationChannelMuted,
  normalizeNotificationSettings,
  resolveNotificationModuleKey,
  type NotificationChannel,
  type NotificationModuleKey,
  type NotificationMuteSettings,
} from "./notification-settings"

export type AllowedNotificationChannels = {
  telegram: boolean
  email: boolean
  bell: boolean
}

const ALL_ALLOWED: AllowedNotificationChannels = {
  telegram: true,
  email: true,
  bell: true,
}

/**
 * Đọc `factories.notification_settings` từ DB bằng service-role.
 * Fail-open (trả mặc định bật tất cả) nếu chưa chạy migration hoặc factoryId trống để không bao giờ
 * làm gián đoạn luồng vận hành.
 */
export async function getFactoryNotificationSettings(
  factoryId?: string | null,
): Promise<NotificationMuteSettings> {
  if (!factoryId) return DEFAULT_NOTIFICATION_SETTINGS
  try {
    const supabase = getSupabaseAdmin()
    const { data, error } = await supabase
      .from("factories")
      .select("notification_settings")
      .eq("id", factoryId)
      .maybeSingle()

    if (error || !data) return DEFAULT_NOTIFICATION_SETTINGS
    return normalizeNotificationSettings((data as { notification_settings?: unknown }).notification_settings)
  } catch {
    return DEFAULT_NOTIFICATION_SETTINGS
  }
}

/**
 * Trả về trạng thái cho phép gửi cả 3 kênh (telegram / email / bell) cho 1 module trong 1 lần query DB.
 * `true` = ĐƯỢC PHÉP GỬI, `false` = ĐANG BỊ TẮT.
 */
export async function getAllowedChannels(
  factoryId: string | null | undefined,
  modun: NotificationModuleKey | string | null | undefined,
): Promise<AllowedNotificationChannels> {
  if (!factoryId) return ALL_ALLOWED
  const settings = await getFactoryNotificationSettings(factoryId)
  const moduleKey = resolveNotificationModuleKey(modun)
  return {
    telegram: !isNotificationChannelMuted(settings, moduleKey, "telegram"),
    email: !isNotificationChannelMuted(settings, moduleKey, "email"),
    bell: !isNotificationChannelMuted(settings, moduleKey, "bell"),
  }
}

/** Kiểm tra nhanh 1 kênh cụ thể có được phép gửi hay không. */
export async function shouldSendNotification(
  factoryId: string | null | undefined,
  modun: NotificationModuleKey | string | null | undefined,
  channel: NotificationChannel,
): Promise<boolean> {
  const allowed = await getAllowedChannels(factoryId, modun)
  return allowed[channel]
}
