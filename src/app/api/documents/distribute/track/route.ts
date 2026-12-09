import { NextRequest, NextResponse } from "next/server"
import { requireAuthUser, supabaseAdmin, isSessionExpiredError } from "@/app/api/account/_lib/security"

export const dynamic = "force-dynamic"

/**
 * POST /api/documents/distribute/track
 * Ghi nhận mốc thời gian đầu tiên người nhận mở xem (`first_viewed_at`) hoặc tải xuống
 * (`first_downloaded_at`) văn bản được phân phối. Idempotent — chỉ ghi lần đầu.
 */
export async function POST(req: NextRequest) {
  try {
    const authUser = await requireAuthUser(req)
    const { docId, action } = (await req.json()) as {
      docId?: string
      action?: "view" | "download"
    }

    if (!docId || (action !== "view" && action !== "download")) {
      return NextResponse.json({ error: "Thiếu tham số docId hoặc action" }, { status: 400 })
    }

    const { data: rows, error: fetchErr } = await supabaseAdmin
      .from("van_ban_distribution_recipients")
      .select("id, first_viewed_at, first_downloaded_at")
      .eq("van_ban_document_id", docId)
      .eq("recipient_user_id", authUser.id)

    if (fetchErr) {
      return NextResponse.json({ error: fetchErr.message }, { status: 500 })
    }
    if (!rows || rows.length === 0) {
      return NextResponse.json({ ok: true, noRecord: true })
    }

    const now = new Date().toISOString()
    let updatedCount = 0

    for (const row of rows as Array<{
      id: string
      first_viewed_at: string | null
      first_downloaded_at: string | null
    }>) {
      const patch: Record<string, string> = {}
      if (!row.first_viewed_at) {
        patch.first_viewed_at = now
      }
      if (action === "download" && !row.first_downloaded_at) {
        patch.first_downloaded_at = now
      }
      if (Object.keys(patch).length > 0) {
        const { error: updErr } = await supabaseAdmin
          .from("van_ban_distribution_recipients")
          .update(patch)
          .eq("id", row.id)
        if (!updErr) updatedCount++
      }
    }

    return NextResponse.json({ ok: true, updated: updatedCount })
  } catch (err) {
    const status = isSessionExpiredError(err) ? 401 : 500
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi server" },
      { status },
    )
  }
}
