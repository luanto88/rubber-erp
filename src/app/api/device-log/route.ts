import { NextRequest, NextResponse } from "next/server"
import { requireAuthUser, isSessionExpiredError } from "@/app/api/account/_lib/security"
import { getSupabaseAdmin } from "@/lib/supabase-admin"

export const dynamic = "force-dynamic"

// POST /api/device-log { deviceId } — C8 nhật ký thiết bị (rule 31 mục C8). Ghi 1 dòng / tài khoản / máy / ngày
// (giờ nhà máy): giữ giờ đầu, cập nhật giờ cuối + số lần. IP + trình duyệt lấy từ header (không tin client).
// Chỉ ghi khi hồ sơ active + có nhà máy. Bảng chưa có (chưa chạy migration 20261227) ⇒ trả ok lặng.
export async function POST(req: NextRequest) {
  try {
    const user = await requireAuthUser(req)
    const body = (await req.json().catch(() => ({}))) as { deviceId?: unknown }
    const deviceId = typeof body.deviceId === "string" ? body.deviceId.trim() : ""
    if (!/^[A-Za-z0-9-]{8,64}$/.test(deviceId)) {
      return NextResponse.json({ error: "Mã thiết bị không hợp lệ" }, { status: 400 })
    }
    const admin = getSupabaseAdmin()
    const { data: profile, error: pErr } = await admin
      .from("profiles")
      .select("factory_id, status")
      .eq("id", user.id)
      .maybeSingle()
    if (pErr) throw pErr
    if (!profile?.factory_id || profile.status !== "active") return NextResponse.json({ ok: false })

    const forwarded = req.headers.get("x-forwarded-for") || ""
    const ip = forwarded.split(",")[0]?.trim() || req.headers.get("x-real-ip") || null
    const ua = req.headers.get("user-agent") || null

    const { error } = await admin.rpc("app_device_log_upsert", {
      p_factory_id: profile.factory_id,
      p_user_id: user.id,
      p_device_id: deviceId,
      p_ip: ip,
      p_user_agent: ua,
    })
    if (error) {
      if (/app_device_log_upsert|app_device_sessions/.test(error.message)) return NextResponse.json({ ok: false })
      throw error
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (isSessionExpiredError(err)) return NextResponse.json({ error: "Phiên hết hạn" }, { status: 401 })
    const message = err instanceof Error ? err.message : "Lỗi ghi nhật ký thiết bị"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
