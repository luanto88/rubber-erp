import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import nodemailer from "nodemailer"
import { getAllowedChannels } from "@/lib/notification-settings-server"

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
)

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://qlsxkpt.vercel.app"

type ActionLabel = { title: string; body: (maTl: string, tenTl: string, actor: string, lyDo?: string) => string }

const ACTION_LABELS: Record<string, ActionLabel> = {
  gui_xem_xet: {
    title: "Tài liệu cần xem xét",
    body: (maTl, tenTl, actor) => `Tài liệu ${maTl} — "${tenTl}" đã được ${actor} gửi yêu cầu xem xét.`,
  },
  gui_phe_duyet: {
    title: "Tài liệu cần phê duyệt",
    body: (maTl, tenTl, actor) => `Tài liệu ${maTl} — "${tenTl}" đã được ${actor} gửi yêu cầu phê duyệt.`,
  },
  phe_duyet: {
    title: "Tài liệu đã được phê duyệt",
    body: (maTl, tenTl, actor) => `Tài liệu ${maTl} — "${tenTl}" đã được ${actor} phê duyệt và có hiệu lực.`,
  },
  tra_ve: {
    title: "Tài liệu bị trả về",
    body: (maTl, tenTl, actor, lyDo) => `Tài liệu ${maTl} — "${tenTl}" đã bị ${actor} trả về.${lyDo ? ` Lý do: ${lyDo}` : ""}`,
  },
  khong_xem_xet: {
    title: "Tài liệu bị từ chối xem xét",
    body: (maTl, tenTl, actor, lyDo) => `Tài liệu ${maTl} — "${tenTl}" đã bị ${actor} từ chối xem xét.${lyDo ? ` Lý do: ${lyDo}` : ""}`,
  },
  tu_choi_phe_duyet: {
    title: "Tài liệu bị từ chối phê duyệt",
    body: (maTl, tenTl, actor, lyDo) => `Tài liệu ${maTl} — "${tenTl}" đã bị ${actor} từ chối phê duyệt.${lyDo ? ` Lý do: ${lyDo}` : ""}`,
  },
  gui_lai_phe_duyet: {
    title: "Tài liệu gửi phê duyệt lại",
    body: (maTl, tenTl, actor) => `Tài liệu ${maTl} — "${tenTl}" đã được ${actor} gửi phê duyệt lại sau khi chỉnh sửa.`,
  },
  tra_ve_nhap: {
    title: "Tài liệu trả về Nháp",
    body: (maTl, tenTl, actor) => `Tài liệu ${maTl} — "${tenTl}" đã được ${actor} trả về trạng thái Nháp.`,
  },
  thu_hoi: {
    title: "Tài liệu đã bị thu hồi",
    body: (maTl, tenTl, actor, lyDo) => `Tài liệu ${maTl} — "${tenTl}" đã được ${actor} thu hồi về bản nháp, bạn không cần ký nữa.${lyDo ? ` Lý do: ${lyDo}` : ""}`,
  },
  giao_soan_thao: {
    title: "Phân công soạn thảo tài liệu",
    body: (maTl, tenTl, actor) => `Bạn đã được ${actor} chỉ định làm người soạn thảo tài liệu ${maTl} — "${tenTl}". Vui lòng kiểm tra và thực hiện ký gửi bước 1.`,
  },
}

export async function POST(req: NextRequest) {
  try {
    const { docId, factoryId, action, recipientUserIds, lyDo, actorUserId } =
      await req.json() as {
        docId: string
        factoryId: string
        action: string
        recipientUserIds: string[]
        lyDo?: string
        actorUserId?: string
      }

    if (!docId || !factoryId || !action || !recipientUserIds?.length) {
      return NextResponse.json({ error: "Thiếu tham số" }, { status: 400 })
    }

    const { data: doc, error: docErr } = await supabaseAdmin
      .from("iso_documents")
      .select("ma_tai_lieu, ten_tai_lieu")
      .eq("id", docId)
      .eq("factory_id", factoryId)
      .single()

    if (docErr || !doc) {
      return NextResponse.json({ error: "Không tìm thấy tài liệu" }, { status: 404 })
    }

    const maTl = (doc.ma_tai_lieu as string) || "—"
    const tenTl = doc.ten_tai_lieu as string

    // Lấy tên người thực hiện action
    let actorName = "Hệ thống"
    if (actorUserId) {
      const { data: actorProfile } = await supabaseAdmin
        .from("profiles")
        .select("full_name, username")
        .eq("id", actorUserId)
        .single()
      if (actorProfile) {
        actorName = (actorProfile.full_name as string) || (actorProfile.username as string) || "Hệ thống"
      }
    }

    const labelInfo = ACTION_LABELS[action] || {
      title: `ISO: ${action}`,
      body: (m: string, t: string) => `Tài liệu ${m} — "${t}" có cập nhật mới.`,
    }

    const title = `[ISO] ${labelInfo.title}: ${maTl}`
    const body = labelInfo.body(maTl, tenTl, actorName, lyDo)
    const link = `${APP_URL}/dashboard/iso/documents/${docId}`

    const allowed = await getAllowedChannels(factoryId, "iso")
    if (!allowed.bell && !allowed.telegram && !allowed.email) {
      return NextResponse.json({ ok: true, skipped: "muted" })
    }

    const errors: string[] = []

    // ── 1. In-app notifications ────────────────────────────────────────────────
    if (allowed.bell) {
      const notifRows = recipientUserIds.map((uid) => ({
        factory_id: factoryId,
        user_id: uid,
        type: "cho_ky",
        doc_id: docId,
        doc_type: "iso",
        title,
        body,
        is_read: false,
        link,
      }))

      const { error: notifErr } = await supabaseAdmin.from("notifications").insert(notifRows)
      if (notifErr) {
        errors.push(`In-app: ${notifErr.message}`)
      }
    }

    // Lấy profiles người nhận (cần full_name để tra email)
    const { data: recipientProfiles } = (allowed.telegram || allowed.email)
      ? await supabaseAdmin
          .from("profiles")
          .select("id, full_name, username")
          .in("id", recipientUserIds)
      : { data: [] }

    // ── 2. Telegram ────────────────────────────────────────────────────────────
    const botToken = process.env.ISO_TELEGRAM_BOT_TOKEN
    const chatId = process.env.ISO_TELEGRAM_CHAT_ID

    if (allowed.telegram && botToken && chatId) {
      const recipientNames = (recipientProfiles || [])
        .map((p: { full_name: string | null; username: string | null }) => p.full_name || p.username || "")
        .filter(Boolean)
        .join(", ")

      const tgMsg = [
        `🔔 <b>${labelInfo.title}</b>`,
        ``,
        `📄 Mã tài liệu: <code>${maTl}</code>`,
        `📋 Tên tài liệu: ${tenTl}`,
        `👤 Người thực hiện: ${actorName}`,
        recipientNames ? `📬 Gửi đến: ${recipientNames}` : null,
        lyDo ? `📝 Lý do: ${lyDo}` : null,
        ``,
        `🔗 <a href="${link}">Xem tài liệu</a>`,
      ]
        .filter((l) => l !== null)
        .join("\n")

      const tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text: tgMsg, parse_mode: "HTML" }),
      })
      if (!tgRes.ok) {
        const err = await tgRes.json()
        errors.push(`Telegram: ${(err as { description?: string }).description || "Lỗi không xác định"}`)
      }
    }

    // ── 3. Email ────────────────────────────────────────────────────────────────
    const gmailUser = process.env.GMAIL_USER
    const gmailPass = process.env.GMAIL_APP_PASSWORD

    if (allowed.email && gmailUser && gmailPass) {
      const recipientFullNames = (recipientProfiles || [])
        .map((p: { full_name: string | null; username: string | null }) => p.full_name || p.username)
        .filter(Boolean) as string[]

        if (recipientFullNames.length > 0) {
          const [staffByProfileRes, staffByNameRes] = await Promise.all([
            supabaseAdmin
              .from("maintenance_staff")
              .select("id, ten, email, profile_id")
              .eq("factory_id", factoryId)
              .in("profile_id", recipientUserIds),
            supabaseAdmin
              .from("maintenance_staff")
              .select("id, ten, email, profile_id")
              .eq("factory_id", factoryId)
              .in("ten", recipientFullNames),
          ])

          const staffMap = new Map<string, { ten: string; email: string | null; profile_id: string | null }>()
          for (const row of [...(staffByProfileRes.data || []), ...(staffByNameRes.data || [])] as Array<{ id: string; ten: string; email: string | null; profile_id: string | null }>) {
            staffMap.set(row.id, { ten: row.ten, email: row.email, profile_id: row.profile_id })
          }

          const emails = [...staffMap.values()]
            .map((s) => s.email)
            .filter((e): e is string => !!e && e.includes("@"))

        if (emails.length > 0) {
          const isWarning = action === "tra_ve" || action === "khong_xem_xet" || action === "tu_choi_phe_duyet" || action === "tra_ve_nhap" || action === "thu_hoi"
          const headerColor = isWarning ? "#e11d48" : "#7c3aed"
          const subject = `[ISO] ${labelInfo.title} — ${maTl}`

          const htmlBody = `
<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden">
  <div style="background:${headerColor};padding:16px 24px">
    <h2 style="color:white;margin:0;font-size:16px">🔔 ${labelInfo.title}</h2>
  </div>
  <div style="padding:24px;background:white">
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <tr><td style="padding:6px 0;color:#64748b;width:160px">Mã tài liệu</td><td style="padding:6px 0;font-weight:bold;font-family:monospace">${maTl}</td></tr>
      <tr><td style="padding:6px 0;color:#64748b">Tên tài liệu</td><td style="padding:6px 0;font-weight:bold">${tenTl}</td></tr>
      <tr><td style="padding:6px 0;color:#64748b">Người thực hiện</td><td style="padding:6px 0">${actorName}</td></tr>
      ${lyDo ? `<tr><td style="padding:6px 0;color:#64748b">Lý do</td><td style="padding:6px 0;color:#e11d48">${lyDo}</td></tr>` : ""}
    </table>
    <div style="margin-top:24px">
      <a href="${link}" style="display:inline-block;padding:10px 20px;background:${headerColor};color:white;text-decoration:none;border-radius:6px;font-weight:bold;font-size:14px">
        Xem tài liệu →
      </a>
    </div>
  </div>
  <div style="padding:12px 24px;background:#f8fafc;font-size:12px;color:#94a3b8;border-top:1px solid #e2e8f0">
    Hệ thống ISO — Nhà máy chế biến Phước Hòa KPT
  </div>
</div>`

          const transporter = nodemailer.createTransport({
            service: "gmail",
            auth: { user: gmailUser, pass: gmailPass },
          })

          try {
            await transporter.sendMail({
              from: `"ISO Phước Hòa" <${gmailUser}>`,
              to: emails.join(", "),
              subject,
              html: htmlBody,
            })
          } catch (emailErr) {
            errors.push(`Email: ${emailErr instanceof Error ? emailErr.message : "Lỗi gửi mail"}`)
          }
        }
      }
    }

    if (errors.length > 0) {
      return NextResponse.json({ ok: false, errors }, { status: 207 })
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi server" },
      { status: 500 },
    )
  }
}
