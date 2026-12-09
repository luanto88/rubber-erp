import { NextRequest, NextResponse } from "next/server"
import { requireAuthUser, supabaseAdmin, isSessionExpiredError } from "@/app/api/account/_lib/security"

export const dynamic = "force-dynamic"

/**
 * DELETE /api/documents/distribute/recipient/[recipientId]
 * Thu hồi lượt phân phối văn bản (mirror ISO distribution revoke).
 * Người thường có quyền `documents.distribute` chỉ thu hồi được khi người nhận chưa xem/tải;
 * Admin được thu hồi mọi lúc.
 */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ recipientId: string }> },
) {
  try {
    const authUser = await requireAuthUser(req)
    const { data: profile, error: pErr } = await supabaseAdmin
      .from("profiles")
      .select("role, factory_id")
      .eq("id", authUser.id)
      .single()
    if (pErr || !profile?.factory_id) {
      return NextResponse.json({ error: "Không tìm thấy hồ sơ người dùng" }, { status: 403 })
    }

    const factoryId = profile.factory_id as string
    const role = (profile.role as string) || ""
    const isAdmin = role === "admin"

    if (!isAdmin) {
      const { data: explicitRows } = await supabaseAdmin
        .from("user_permissions")
        .select("permission_code")
        .eq("user_id", authUser.id)
        .eq("granted", true)
      let allowed: boolean
      if (explicitRows && explicitRows.length > 0) {
        allowed = explicitRows.some((r) => r.permission_code === "documents.distribute")
      } else {
        const { data: roleRows } = await supabaseAdmin
          .from("role_permissions")
          .select("permission_code")
          .eq("role", role)
          .eq("permission_code", "documents.distribute")
        allowed = (roleRows?.length || 0) > 0
      }
      if (!allowed) {
        return NextResponse.json({ error: "Bạn không có quyền thu hồi phân phối" }, { status: 403 })
      }
    }

    const { recipientId } = await params
    const { data: row, error: rowErr } = await supabaseAdmin
      .from("van_ban_distribution_recipients")
      .select("id, factory_id, first_viewed_at, first_downloaded_at")
      .eq("id", recipientId)
      .maybeSingle()

    if (rowErr) return NextResponse.json({ error: rowErr.message }, { status: 500 })
    if (!row || row.factory_id !== factoryId) {
      return NextResponse.json({ error: "Không tìm thấy bản ghi phân phối" }, { status: 404 })
    }
    if (!isAdmin && (row.first_viewed_at || row.first_downloaded_at)) {
      return NextResponse.json(
        { error: "Người nhận đã xem hoặc tải văn bản — không thể thu hồi" },
        { status: 400 },
      )
    }

    const { error: delErr } = await supabaseAdmin
      .from("van_ban_distribution_recipients")
      .delete()
      .eq("id", recipientId)
      .eq("factory_id", factoryId)

    if (delErr) return NextResponse.json({ error: delErr.message }, { status: 500 })

    return NextResponse.json({ ok: true })
  } catch (err) {
    const status = isSessionExpiredError(err) ? 401 : 500
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi server" },
      { status },
    )
  }
}
