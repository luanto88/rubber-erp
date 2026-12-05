import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/app/api/account/_lib/security"
import { resolveIsoActor, isoActorHasPermission, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { normalizeNotificationSettings, type NotificationMuteSettings } from "@/lib/notification-settings"

export const dynamic = "force-dynamic"

const MANAGE_CODES = ["settings.manage_config"]

// GET — đọc cấu hình tắt nhanh thông báo của nhà máy hiện tại.
// Mọi tài khoản active đều đọc được (để dashboard/layout.tsx ẩn/tắt chuông tương ứng),
// chỉ admin hoặc người có quyền `settings.manage_config` mới sửa được (`canManage`).
export async function GET(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    const { data, error } = await supabaseAdmin
      .from("factories")
      .select("*")
      .eq("id", actor.factoryId)
      .maybeSingle()
    if (error) throw new Error(error.message)

    const row = (data || {}) as Record<string, unknown>
    const columnReady = "notification_settings" in row
    const settings = normalizeNotificationSettings(row.notification_settings)
    const canManage = await isoActorHasPermission(actor, MANAGE_CODES)

    return NextResponse.json({ settings, columnReady, canManage })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi server" },
      { status: isoAuthErrorStatus(err) },
    )
  }
}

// POST — cập nhật cấu hình tắt nhanh thông báo của nhà máy.
// Chỉ admin hoặc người có quyền `settings.manage_config`.
export async function POST(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    if (!(await isoActorHasPermission(actor, MANAGE_CODES))) {
      return NextResponse.json(
        { error: "Không có quyền thay đổi cấu hình thông báo" },
        { status: 403 },
      )
    }

    const body = (await req.json().catch(() => ({}))) as { settings?: unknown }
    const rawSettings = body && typeof body === "object" && "settings" in body ? body.settings : body
    const normalized = normalizeNotificationSettings(rawSettings)

    const { data: actorProfile } = await supabaseAdmin
      .from("profiles")
      .select("full_name, username")
      .eq("id", actor.userId)
      .maybeSingle()

    const actorName =
      (actorProfile as { full_name?: string | null; username?: string | null } | null)?.full_name ||
      (actorProfile as { full_name?: string | null; username?: string | null } | null)?.username ||
      "Quản trị viên"

    const nextSettings: NotificationMuteSettings = {
      ...normalized,
      updated_at: new Date().toISOString(),
      updated_by_name: actorName,
    }

    const { error } = await supabaseAdmin
      .from("factories")
      .update({ notification_settings: nextSettings })
      .eq("id", actor.factoryId)

    if (error) {
      const missing = /notification_settings/.test(error.message)
      return NextResponse.json(
        {
          error: missing
            ? "Chưa chạy migration 20261241_factories_notification_settings.sql trên Supabase."
            : error.message,
        },
        { status: missing ? 409 : 500 },
      )
    }

    return NextResponse.json({ settings: nextSettings })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi server" },
      { status: isoAuthErrorStatus(err) },
    )
  }
}
