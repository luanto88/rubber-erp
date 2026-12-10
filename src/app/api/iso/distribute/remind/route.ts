import { NextRequest, NextResponse } from "next/server"
import nodemailer from "nodemailer"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { isoAuthErrorStatus, resolveIsoActor } from "@/app/api/iso/_lib/iso-actor"
import { canActorManageIsoItems } from "@/app/api/iso/distribute/_auth"
import { getAllowedChannels } from "@/lib/notification-settings-server"
import { ISO_DIST_ROLE_LABEL, normalizeDistRole, type IsoDistItemType } from "@/lib/iso-distribution"
import { GENERATED_RECORD_TABLE } from "@/lib/iso/generated-record-types"

export const dynamic = "force-dynamic"

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://qlsxkpt.vercel.app"
const TG_TOKEN = process.env.ISO_TELEGRAM_BOT_TOKEN || ""
const TG_CHAT = process.env.ISO_TELEGRAM_CHAT_ID || ""

function fmtDateVN(isoDate: string | null | undefined): string {
  if (!isoDate) return ""
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : isoDate
}

function itemDetailHref(itemType: IsoDistItemType, id: string): string {
  if (itemType === "form") return `/dashboard/iso/forms/${id}`
  if (itemType === "system") return `/dashboard/iso/forms/he-thong/${id}`
  return `/dashboard/iso/documents/${id}`
}

/**
 * POST /api/iso/distribute/remind
 * Gửi nhắc nhở tới người nhận phân phối ISO chưa xem (`first_viewed_at IS NULL`).
 * Cho phép admin, user có `iso.distribute`, hoặc người phê duyệt của chính tài liệu/hồ sơ đó.
 */
export async function POST(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    const factoryId = actor.factoryId
    const body = (await req.json()) as { recipientIds?: string[]; note?: string }
    const recipientIds = Array.isArray(body.recipientIds) ? body.recipientIds.filter(Boolean) : []
    if (recipientIds.length === 0) {
      return NextResponse.json({ error: "Chưa chọn người nhận để nhắc nhở" }, { status: 400 })
    }

    const sb = getSupabaseAdmin()
    const { data: recRows, error: recErr } = await sb
      .from("iso_distribution_recipients")
      .select(
        "id, iso_document_id, iso_form_instance_id, iso_generated_record_id, item_type, recipient_user_id, vai_tro, han_xu_ly, first_viewed_at, remind_count",
      )
      .eq("factory_id", factoryId)
      .in("id", recipientIds)

    if (recErr) return NextResponse.json({ error: recErr.message }, { status: 500 })

    type RecRow = {
      id: string
      iso_document_id: string | null
      iso_form_instance_id: string | null
      iso_generated_record_id: string | null
      item_type: string | null
      recipient_user_id: string
      vai_tro?: string | null
      han_xu_ly?: string | null
      first_viewed_at: string | null
      remind_count?: number | null
    }
    const allRecs = (recRows || []) as RecRow[]
    if (allRecs.length === 0) {
      return NextResponse.json({ error: "Không tìm thấy bản ghi phân phối" }, { status: 404 })
    }

    // Kiểm tra quyền quản lý trên từng nhóm itemType
    const idsByType: Record<IsoDistItemType, Set<string>> = { document: new Set(), form: new Set(), system: new Set() }
    for (const r of allRecs) {
      if (r.item_type === "system" || r.iso_generated_record_id) {
        if (r.iso_generated_record_id) idsByType.system.add(r.iso_generated_record_id)
      } else if (r.item_type === "form" || r.iso_form_instance_id) {
        if (r.iso_form_instance_id) idsByType.form.add(r.iso_form_instance_id)
      } else if (r.iso_document_id) {
        idsByType.document.add(r.iso_document_id)
      }
    }
    for (const t of ["document", "form", "system"] as const) {
      const ids = [...idsByType[t]]
      if (ids.length === 0) continue
      const { allowed } = await canActorManageIsoItems(actor, t, ids)
      if (!allowed) {
        return NextResponse.json({ error: "Bạn không có quyền gửi nhắc nhở phân phối này" }, { status: 403 })
      }
    }

    const unviewed = allRecs.filter((r) => !r.first_viewed_at)
    if (unviewed.length === 0) {
      return NextResponse.json({ ok: true, reminded: 0, message: "Tất cả người được chọn đã xem tài liệu." })
    }

    const [docsRes, formsRes, sysRes, factoryRes, actorProfRes, recProfsRes] = await Promise.all([
      idsByType.document.size
        ? sb.from("iso_documents").select("id, ma_tai_lieu, ten_tai_lieu").in("id", [...idsByType.document])
        : Promise.resolve({ data: [] }),
      idsByType.form.size
        ? sb.from("iso_form_instances").select("id, tieu_de").in("id", [...idsByType.form])
        : Promise.resolve({ data: [] }),
      idsByType.system.size
        ? sb.from(GENERATED_RECORD_TABLE).select("id, ma_tai_lieu, tieu_de").in("id", [...idsByType.system])
        : Promise.resolve({ data: [] }),
      sb.from("factories").select("name").eq("id", factoryId).single(),
      sb.from("profiles").select("full_name, username").eq("id", actor.userId).single(),
      sb
        .from("profiles")
        .select("id, full_name, username, auth_email")
        .in("id", [...new Set(unviewed.map((r) => r.recipient_user_id))]),
    ])

    const titleMap = new Map<string, string>()
    for (const d of (docsRes.data || []) as Array<{ id: string; ma_tai_lieu: string | null; ten_tai_lieu: string }>) {
      titleMap.set(`document:${d.id}`, d.ma_tai_lieu ? `${d.ma_tai_lieu} — ${d.ten_tai_lieu}` : d.ten_tai_lieu)
    }
    for (const f of (formsRes.data || []) as Array<{ id: string; tieu_de: string | null }>) {
      titleMap.set(`form:${f.id}`, f.tieu_de || "Hồ sơ thực hiện ISO")
    }
    for (const s of (sysRes.data || []) as Array<{ id: string; ma_tai_lieu: string; tieu_de: string }>) {
      titleMap.set(`system:${s.id}`, `${s.ma_tai_lieu} — ${s.tieu_de}`)
    }

    const factoryName = (factoryRes.data?.name as string) || "Nhà máy"
    const actorName =
      (actorProfRes.data?.full_name as string) || (actorProfRes.data?.username as string) || "Người dùng"
    const recProfs = (recProfsRes.data || []) as Array<{
      id: string
      full_name: string | null
      username: string | null
      auth_email: string | null
    }>
    const nameMap = new Map(recProfs.map((p) => [p.id, p.full_name || p.username || p.id]))

    const now = new Date().toISOString()
    const allowedChannels = await getAllowedChannels(factoryId, "iso")
    const errors: string[] = []
    const customNote = body.note?.trim() || ""

    const resolveRef = (r: RecRow): { itemType: IsoDistItemType; itemId: string } => {
      if (r.item_type === "system" || r.iso_generated_record_id) {
        return { itemType: "system", itemId: r.iso_generated_record_id! }
      }
      if (r.item_type === "form" || r.iso_form_instance_id) {
        return { itemType: "form", itemId: r.iso_form_instance_id! }
      }
      return { itemType: "document", itemId: r.iso_document_id! }
    }

    // 1. In-app Bell
    if (allowedChannels.bell) {
      const notifRows = unviewed.map((r) => {
        const { itemType, itemId } = resolveRef(r)
        const roleLabel = ISO_DIST_ROLE_LABEL[normalizeDistRole(r.vai_tro)]
        const docTitle = titleMap.get(`${itemType}:${itemId}`) || "Tài liệu ISO"
        const hanPart = r.han_xu_ly ? ` · Hạn xử lý: ${fmtDateVN(r.han_xu_ly)}` : ""
        return {
          factory_id: factoryId,
          user_id: r.recipient_user_id,
          type: "iso_nhac_nho",
          doc_id: itemId,
          doc_type: itemType === "form" ? "iso_form" : itemType === "system" ? "iso_system" : "iso_document",
          title: `⏰ Nhắc nhở chưa xem [${roleLabel}]: ${docTitle}`,
          body: `${actorName} nhắc bạn mở xem tài liệu ISO đã phân phối${hanPart}${customNote ? ` · ${customNote}` : ""}`,
          is_read: false,
          link: itemDetailHref(itemType, itemId),
        }
      })
      const { error: nErr } = await sb.from("notifications").insert(notifRows)
      if (nErr) errors.push(`in-app: ${nErr.message}`)
    }

    // 2. Telegram
    if (allowedChannels.telegram && TG_TOKEN && TG_CHAT) {
      const titles = [...new Set(unviewed.map((r) => {
        const { itemType, itemId } = resolveRef(r)
        return titleMap.get(`${itemType}:${itemId}`) || itemId
      }))].join(", ")
      const targetNames = [...new Set(unviewed.map((r) => nameMap.get(r.recipient_user_id) || ""))].filter(Boolean).join(", ")
      const text =
        `🏭 <b>${factoryName}</b>\n` +
        `⏰ <b>Nhắc nhở xem tài liệu/hồ sơ ISO đã phân phối</b>\n` +
        `📋 Tài liệu: <b>${titles}</b>\n` +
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
    if (allowedChannels.email && gmailUser && gmailPass) {
      const targetUids = [...new Set(unviewed.map((r) => r.recipient_user_id))]
      const { data: staffRows } = await sb
        .from("maintenance_staff")
        .select("email, profile_id")
        .eq("factory_id", factoryId)
        .in("profile_id", targetUids)
      const emailByUid = new Map<string, string>()
      for (const s of (staffRows || []) as Array<{ email: string | null; profile_id: string | null }>) {
        if (s.profile_id && s.email?.includes("@")) emailByUid.set(s.profile_id, s.email)
      }
      for (const p of recProfs) {
        if (!emailByUid.has(p.id) && p.auth_email?.includes("@")) emailByUid.set(p.id, p.auth_email)
      }
      if (emailByUid.size > 0) {
        const transporter = nodemailer.createTransport({
          service: "gmail",
          auth: { user: gmailUser, pass: gmailPass },
        })
        for (const r of unviewed) {
          const to = emailByUid.get(r.recipient_user_id)
          if (!to) continue
          const { itemType, itemId } = resolveRef(r)
          const roleLabel = ISO_DIST_ROLE_LABEL[normalizeDistRole(r.vai_tro)]
          const docTitle = titleMap.get(`${itemType}:${itemId}`) || "Tài liệu ISO"
          const href = `${APP_URL}${itemDetailHref(itemType, itemId)}`
          const html = `
<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
  <div style="background:#b45309;color:#fff;padding:16px 24px;border-radius:8px 8px 0 0">
    <h2 style="margin:0;font-size:18px">⏰ Nhắc nhở xem tài liệu ISO đã phân phối</h2>
    <p style="margin:4px 0 0;opacity:.9;font-size:13px">${factoryName}</p>
  </div>
  <div style="background:#fffbeb;padding:20px 24px;border:1px solid #fde68a;border-top:none">
    <p style="margin:0 0 10px;font-size:14px"><strong>${actorName}</strong> nhắc bạn mở xem với vai trò <strong>${roleLabel}</strong>:</p>
    <p style="margin:0 0 10px;font-size:15px;font-weight:bold"><a href="${href}">${docTitle}</a></p>
    ${r.han_xu_ly ? `<p style="margin:0 0 8px;font-size:13px;color:#b91c1c"><strong>Hạn xử lý:</strong> ${fmtDateVN(r.han_xu_ly)}</p>` : ""}
    ${customNote ? `<p style="margin:8px 0 0;font-size:13px;color:#475569">Ghi chú: ${customNote}</p>` : ""}
  </div>
  <div style="padding:16px 24px;border:1px solid #fde68a;border-top:none;border-radius:0 0 8px 8px;text-align:center">
    <a href="${href}" style="display:inline-block;background:#b45309;color:#fff;padding:10px 24px;border-radius:6px;text-decoration:none;font-weight:bold;font-size:14px">
      Mở xem ngay
    </a>
  </div>
</div>`
          await transporter
            .sendMail({
              from: `"ISO Phước Hòa" <${gmailUser}>`,
              to,
              subject: `[ISO · Nhắc nhở · ${roleLabel}] ${docTitle}`,
              html,
            })
            .catch((e: unknown) => errors.push(`email: ${e instanceof Error ? e.message : String(e)}`))
        }
      }
    }

    // 4. Cập nhật last_reminded_at & remind_count
    for (const r of unviewed) {
      await sb
        .from("iso_distribution_recipients")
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
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi server" },
      { status: isoAuthErrorStatus(err) },
    )
  }
}
