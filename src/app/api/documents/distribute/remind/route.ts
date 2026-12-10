import { NextRequest, NextResponse } from "next/server"
import { requireAuthUser, supabaseAdmin, isSessionExpiredError } from "@/app/api/account/_lib/security"
import nodemailer from "nodemailer"
import { getAllowedChannels } from "@/lib/notification-settings-server"
import { VAN_BAN_DIST_ROLE_LABEL, normalizeDistRole } from "@/lib/documents-distribution"

export const dynamic = "force-dynamic"

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://qlsxkpt.vercel.app"
const TG_TOKEN = process.env.ISO_TELEGRAM_BOT_TOKEN || ""
const TG_CHAT = process.env.ISO_TELEGRAM_CHAT_ID || ""

async function resolveRemindCaller(req: NextRequest) {
  const authUser = await requireAuthUser(req)
  const { data: profile, error } = await supabaseAdmin
    .from("profiles")
    .select("role, factory_id, full_name, username")
    .eq("id", authUser.id)
    .single()
  if (error || !profile?.factory_id) {
    throw new Error("Không tìm thấy hồ sơ người dùng")
  }
  const role = (profile.role as string) || ""
  const isAdmin = role === "admin"
  let hasGlobalDistribute = isAdmin
  if (!isAdmin) {
    const { data: explicitRows } = await supabaseAdmin
      .from("user_permissions")
      .select("permission_code")
      .eq("user_id", authUser.id)
      .eq("granted", true)
    if (explicitRows && explicitRows.length > 0) {
      hasGlobalDistribute = explicitRows.some((r) => r.permission_code === "documents.distribute")
    } else {
      const { data: roleRows } = await supabaseAdmin
        .from("role_permissions")
        .select("permission_code")
        .eq("role", role)
        .eq("permission_code", "documents.distribute")
      hasGlobalDistribute = (roleRows?.length || 0) > 0
    }
  }
  return {
    userId: authUser.id,
    factoryId: profile.factory_id as string,
    actorName: (profile.full_name as string) || (profile.username as string) || "Người dùng",
    hasGlobalDistribute,
  }
}

function fmtDateVN(isoDate: string | null | undefined): string {
  if (!isoDate) return ""
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate)
  if (m) return `${m[3]}/${m[2]}/${m[1]}`
  return isoDate
}

/**
 * POST /api/documents/distribute/remind
 * Gửi nhắc nhở cho 1 hoặc nhiều người nhận chưa xem văn bản (first_viewed_at IS NULL).
 * Cập nhật `last_reminded_at` và tăng `remind_count`.
 */
export async function POST(req: NextRequest) {
  try {
    const { userId, factoryId, actorName, hasGlobalDistribute } = await resolveRemindCaller(req)
    const body = (await req.json()) as {
      recipientIds?: string[]
      note?: string
    }

    const recipientIds = Array.isArray(body.recipientIds) ? body.recipientIds.filter(Boolean) : []
    if (recipientIds.length === 0) {
      return NextResponse.json({ error: "Chưa chọn người nhận để nhắc nhở" }, { status: 400 })
    }

    const { data: recRows, error: recErr } = await supabaseAdmin
      .from("van_ban_distribution_recipients")
      .select("id, van_ban_document_id, recipient_user_id, vai_tro, han_xu_ly, first_viewed_at, remind_count")
      .eq("factory_id", factoryId)
      .in("id", recipientIds)

    if (recErr) return NextResponse.json({ error: recErr.message }, { status: 500 })

    const allRecs = (recRows || []) as Array<{
      id: string
      van_ban_document_id: string
      recipient_user_id: string
      vai_tro?: string | null
      han_xu_ly?: string | null
      first_viewed_at: string | null
      remind_count?: number | null
    }>

    if (!hasGlobalDistribute) {
      const targetDocIds = Array.from(new Set(allRecs.map((r) => r.van_ban_document_id)))
      const { data: docsCheck } = targetDocIds.length
        ? await supabaseAdmin
            .from("van_ban_documents")
            .select("id, phe_duyet_user_id")
            .eq("factory_id", factoryId)
            .in("id", targetDocIds)
        : { data: [] }
      const okDocs = (docsCheck || []) as Array<{ id: string; phe_duyet_user_id: string | null }>
      if (targetDocIds.length === 0 || okDocs.length !== targetDocIds.length || !okDocs.every((d) => d.phe_duyet_user_id === userId)) {
        return NextResponse.json({ error: "Bạn không có quyền gửi nhắc nhở phân phối văn bản này" }, { status: 403 })
      }
    }

    const unviewed = allRecs.filter((r) => !r.first_viewed_at)

    if (unviewed.length === 0) {
      return NextResponse.json({ ok: true, reminded: 0, message: "Tất cả người được chọn đã xem văn bản." })
    }

    const docIds = Array.from(new Set(unviewed.map((r) => r.van_ban_document_id)))
    const [docsRes, factoryRes, profilesRes] = await Promise.all([
      supabaseAdmin
        .from("van_ban_documents")
        .select("id, ma_van_ban, ten_van_ban")
        .eq("factory_id", factoryId)
        .in("id", docIds),
      supabaseAdmin.from("factories").select("name").eq("id", factoryId).single(),
      supabaseAdmin
        .from("profiles")
        .select("id, full_name, username")
        .in("id", Array.from(new Set(unviewed.map((r) => r.recipient_user_id)))),
    ])

    const docMap = new Map(
      ((docsRes.data || []) as Array<{ id: string; ma_van_ban: string | null; ten_van_ban: string }>).map((d) => [d.id, d]),
    )
    const factoryName = (factoryRes.data?.name as string) || "Nhà máy"
    const nameMap = new Map(
      ((profilesRes.data || []) as Array<{ id: string; full_name: string | null; username: string | null }>).map((p) => [
        p.id,
        p.full_name || p.username || p.id,
      ]),
    )

    const now = new Date().toISOString()
    const allowed = await getAllowedChannels(factoryId, "documents")
    const errors: string[] = []
    const customNote = body.note?.trim() || ""

    // 1. In-app Bell
    if (allowed.bell) {
      const notifRows = unviewed.map((r) => {
        const doc = docMap.get(r.van_ban_document_id)
        const roleLabel = VAN_BAN_DIST_ROLE_LABEL[normalizeDistRole(r.vai_tro)]
        const docTitle = doc?.ma_van_ban ? `${doc.ma_van_ban} — ${doc.ten_van_ban}` : (doc?.ten_van_ban || "")
        const hanPart = r.han_xu_ly ? ` · Hạn xử lý: ${fmtDateVN(r.han_xu_ly)}` : ""
        return {
          factory_id: factoryId,
          user_id: r.recipient_user_id,
          type: "van_ban_nhac_nho",
          doc_id: r.van_ban_document_id,
          doc_type: "van_ban",
          title: `⏰ Nhắc nhở chưa xem [${roleLabel}]: ${docTitle}`,
          body: `${actorName} nhắc bạn mở xem văn bản đã phân phối${hanPart}${customNote ? ` · ${customNote}` : ""}`,
          is_read: false,
          link: `/dashboard/documents/${r.van_ban_document_id}`,
        }
      })
      const { error: nErr } = await supabaseAdmin.from("notifications").insert(notifRows)
      if (nErr) errors.push(`in-app: ${nErr.message}`)
    }

    // 2. Telegram
    if (allowed.telegram && TG_TOKEN && TG_CHAT) {
      const docTitles = docIds
        .map((id) => {
          const d = docMap.get(id)
          return d?.ma_van_ban || d?.ten_van_ban || id
        })
        .join(", ")
      const targetNames = Array.from(new Set(unviewed.map((r) => nameMap.get(r.recipient_user_id) || ""))).filter(Boolean).join(", ")
      const text =
        `🏭 <b>${factoryName}</b>\n` +
        `⏰ <b>Nhắc nhở xem văn bản đã phân phối</b>\n` +
        `📝 Văn bản: <b>${docTitles}</b>\n` +
        `👥 Người chưa xem: ${targetNames}\n` +
        `👤 Người nhắc: ${actorName}`
      await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: TG_CHAT, text, parse_mode: "HTML" }),
      }).catch((e: unknown) => errors.push(`telegram: ${e instanceof Error ? e.message : String(e)}`))
    }

    // 3. Email
    const gmailUser = process.env.GMAIL_USER
    const gmailPass = process.env.GMAIL_APP_PASSWORD
    if (allowed.email && gmailUser && gmailPass) {
      const targetUids = Array.from(new Set(unviewed.map((r) => r.recipient_user_id)))
      const { data: staffRows } = await supabaseAdmin
        .from("maintenance_staff")
        .select("email, profile_id")
        .in("profile_id", targetUids)
      const emailByUid = new Map<string, string>()
      for (const s of (staffRows || []) as Array<{ email: string | null; profile_id: string | null }>) {
        if (s.profile_id && s.email?.includes("@")) emailByUid.set(s.profile_id, s.email)
      }
      if (emailByUid.size > 0) {
        const transporter = nodemailer.createTransport({
          service: "gmail",
          auth: { user: gmailUser, pass: gmailPass },
        })
        for (const r of unviewed) {
          const to = emailByUid.get(r.recipient_user_id)
          if (!to) continue
          const doc = docMap.get(r.van_ban_document_id)
          const roleLabel = VAN_BAN_DIST_ROLE_LABEL[normalizeDistRole(r.vai_tro)]
          const docTitle = doc?.ma_van_ban ? `${doc.ma_van_ban} — ${doc.ten_van_ban}` : (doc?.ten_van_ban || "")
          const html = `
<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
  <div style="background:#b45309;color:#fff;padding:16px 24px;border-radius:8px 8px 0 0">
    <h2 style="margin:0;font-size:18px">⏰ Nhắc nhở xem văn bản đã phân phối</h2>
    <p style="margin:4px 0 0;opacity:.9;font-size:13px">${factoryName}</p>
  </div>
  <div style="background:#fffbeb;padding:20px 24px;border:1px solid #fde68a;border-top:none">
    <p style="margin:0 0 10px;font-size:14px"><strong>${actorName}</strong> nhắc bạn mở xem văn bản với vai trò <strong>${roleLabel}</strong>:</p>
    <p style="margin:0 0 10px;font-size:15px;font-weight:bold"><a href="${APP_URL}/dashboard/documents/${r.van_ban_document_id}">${docTitle}</a></p>
    ${r.han_xu_ly ? `<p style="margin:0 0 8px;font-size:13px;color:#b91c1c"><strong>Hạn xử lý:</strong> ${fmtDateVN(r.han_xu_ly)}</p>` : ""}
    ${customNote ? `<p style="margin:8px 0 0;font-size:13px;color:#475569">Ghi chú: ${customNote}</p>` : ""}
  </div>
  <div style="padding:16px 24px;border:1px solid #fde68a;border-top:none;border-radius:0 0 8px 8px;text-align:center">
    <a href="${APP_URL}/dashboard/documents/${r.van_ban_document_id}" style="display:inline-block;background:#b45309;color:#fff;padding:10px 24px;border-radius:6px;text-decoration:none;font-weight:bold;font-size:14px">
      Mở xem văn bản ngay
    </a>
  </div>
</div>`
          await transporter
            .sendMail({
              from: `"Rubber ERP" <${gmailUser}>`,
              to,
              subject: `[Nhắc nhở · ${roleLabel}] ${docTitle}`,
              html,
            })
            .catch((e: unknown) => errors.push(`email: ${e instanceof Error ? e.message : String(e)}`))
        }
      }
    }

    // 4. Cập nhật last_reminded_at & remind_count
    for (const r of unviewed) {
      await supabaseAdmin
        .from("van_ban_distribution_recipients")
        .update({
          last_reminded_at: now,
          remind_count: (typeof r.remind_count === "number" ? r.remind_count : 0) + 1,
        })
        .eq("id", r.id)
    }

    return NextResponse.json({
      ok: true,
      reminded: unviewed.length,
      last_reminded_at: now,
      ...(errors.length ? { errors } : {}),
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Lỗi server"
    const status = isSessionExpiredError(err) ? 401 : msg.includes("quyền") ? 403 : 500
    return NextResponse.json({ error: msg }, { status })
  }
}
