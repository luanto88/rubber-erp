import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import nodemailer from "nodemailer"
import { isoAuthErrorStatus, resolveIsoActor } from "../_lib/iso-actor"
import { canActorManageIsoItems } from "./_auth"
import { getAllowedChannels } from "@/lib/notification-settings-server"
import {
  ISO_DIST_ROLE_LABEL,
  normalizeDistRole,
  type IsoDistItemType,
  type IsoDistRole,
} from "@/lib/iso-distribution"
import { GENERATED_RECORD_TABLE } from "@/lib/iso/generated-record-types"

export const dynamic = "force-dynamic"

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
)

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://qlsxkpt.vercel.app"

function parseItemType(raw: unknown): IsoDistItemType {
  if (raw === "form" || raw === "system") return raw
  return "document"
}

function fmtDateVN(isoDate: string | null | undefined): string {
  if (!isoDate) return ""
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate)
  if (m) return `${m[3]}/${m[2]}/${m[1]}`
  const d = new Date(isoDate)
  if (isNaN(d.getTime())) return isoDate
  return d.toLocaleDateString("vi-VN")
}

function itemDetailHref(itemType: IsoDistItemType, id: string): string {
  if (itemType === "form") return `/dashboard/iso/forms/${id}`
  if (itemType === "system") return `/dashboard/iso/forms/he-thong/${id}`
  return `/dashboard/iso/documents/${id}`
}

function itemColumn(itemType: IsoDistItemType): "iso_document_id" | "iso_form_instance_id" | "iso_generated_record_id" {
  if (itemType === "form") return "iso_form_instance_id"
  if (itemType === "system") return "iso_generated_record_id"
  return "iso_document_id"
}

// GET /api/iso/distribute?factoryId=xxx&docIds=id1,id2&itemType=document|form|system
// Trả về danh sách phòng ban + nhân sự active + trạng thái & vai trò đã nhận phân phối.
export async function GET(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    const { searchParams } = new URL(req.url)
    const reqFactoryId = searchParams.get("factoryId")
    if (reqFactoryId && reqFactoryId !== actor.factoryId) {
      return NextResponse.json({ error: "Không đúng nhà máy của bạn" }, { status: 403 })
    }
    const factoryId = actor.factoryId
    const itemType = parseItemType(searchParams.get("itemType"))
    const docIdsParam = searchParams.get("docIds")
    const docIds = docIdsParam ? docIdsParam.split(",").filter(Boolean) : []

    const { allowed } = await canActorManageIsoItems(actor, itemType, docIds)
    if (!allowed) {
      return NextResponse.json({ error: "Bạn không có quyền phân phối tài liệu/hồ sơ ISO này" }, { status: 403 })
    }

    const col = itemColumn(itemType)
    const existingPromise = docIds.length > 0
      ? supabaseAdmin
          .from("iso_distribution_recipients")
          .select(`recipient_user_id, ${col}, vai_tro`)
          .eq("factory_id", factoryId)
          .in(col, docIds)
      : Promise.resolve({ data: [], error: null })

    const [profilesRes, deptsRes, existingResRaw] = await Promise.all([
      supabaseAdmin
        .from("profiles")
        .select("id, full_name, username, department, department_id, role")
        .eq("factory_id", factoryId)
        .eq("status", "active")
        .order("full_name"),
      supabaseAdmin.from("departments").select("id, code, name").eq("is_active", true).order("name"),
      existingPromise,
    ])

    // Fallback nếu DB chưa chạy migration 20261254 (chưa có cột vai_tro / iso_generated_record_id)
    let existingRows = (existingResRaw.data || []) as Array<Record<string, unknown>>
    if (existingResRaw.error && docIds.length > 0 && itemType !== "system") {
      const fb = await supabaseAdmin
        .from("iso_distribution_recipients")
        .select(`recipient_user_id, ${col}`)
        .eq("factory_id", factoryId)
        .in(col, docIds)
      existingRows = (fb.data || []) as Array<Record<string, unknown>>
    }

    if (profilesRes.error) {
      return NextResponse.json({ error: profilesRes.error.message }, { status: 500 })
    }

    const depts = (deptsRes.data || []) as Array<{ id: string; code: string; name: string }>
    const deptById = new Map(depts.map((d) => [d.id, d]))
    const deptByCode = new Map(depts.map((d) => [d.code.toUpperCase(), d]))
    const deptByName = new Map(depts.map((d) => [d.name.trim().toLowerCase(), d]))

    const alreadyReceived: Record<string, string[]> = {}
    const alreadyReceivedRoles: Record<string, Record<string, IsoDistRole>> = {}

    for (const r of existingRows) {
      const uid = r.recipient_user_id as string | null
      const did = r[col] as string | null
      if (!uid || !did) continue
      if (!alreadyReceived[uid]) alreadyReceived[uid] = []
      if (!alreadyReceived[uid].includes(did)) alreadyReceived[uid].push(did)
      if (!alreadyReceivedRoles[uid]) alreadyReceivedRoles[uid] = {}
      alreadyReceivedRoles[uid][did] = normalizeDistRole(r.vai_tro)
    }

    const users = (
      (profilesRes.data || []) as Array<{
        id: string
        full_name: string | null
        username: string | null
        department: string | null
        department_id: string | null
        role: string | null
      }>
    ).map((p) => {
      const rawDept = (p.department || "").trim()
      const matched =
        (p.department_id ? deptById.get(p.department_id) : undefined) ||
        (rawDept ? deptByName.get(rawDept.toLowerCase()) : undefined) ||
        (rawDept ? deptByCode.get(rawDept.toUpperCase()) : undefined)
      const receivedList = alreadyReceived[p.id] || []
      return {
        id: p.id,
        full_name: p.full_name || p.username || "",
        username: p.username || "",
        department: matched?.name || rawDept || "",
        department_code: matched?.code || rawDept || "",
        role: p.role || "user",
        alreadyReceived: receivedList,
        alreadyReceivedRoles: alreadyReceivedRoles[p.id] || {},
      }
    })

    // Backward-compatible `recipients` shape
    const recipients = users.map((u) => ({
      id: u.id,
      full_name: u.full_name,
      username: u.username,
      department: u.department || null,
      alreadyReceived: docIds.length > 0 && docIds.every((id) => u.alreadyReceived.includes(id)),
    }))

    return NextResponse.json({ users, recipients, departments: depts })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi server" },
      { status: isoAuthErrorStatus(err) },
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    const body = (await req.json()) as {
      factoryId?: string
      docIds: string[]
      recipients?: Array<{ userId: string; vaiTro?: IsoDistRole }>
      recipientUserIds?: string[]
      hanXuLy?: string | null
      ghiChu?: string
      itemType?: IsoDistItemType
    }

    if (body.factoryId && body.factoryId !== actor.factoryId) {
      return NextResponse.json({ error: "Không đúng nhà máy của bạn" }, { status: 403 })
    }
    const factoryId = actor.factoryId
    const distributorUserId = actor.userId
    const itemType = parseItemType(body.itemType)
    const docIds = Array.isArray(body.docIds) ? body.docIds.filter(Boolean) : []
    const ghiChu = body.ghiChu?.trim() || ""
    const hanXuLy = body.hanXuLy && /^\d{4}-\d{2}-\d{2}$/.test(body.hanXuLy) ? body.hanXuLy : null

    const recipientMap = new Map<string, IsoDistRole>()
    if (Array.isArray(body.recipients) && body.recipients.length > 0) {
      for (const r of body.recipients) {
        if (r?.userId) recipientMap.set(r.userId, normalizeDistRole(r.vaiTro))
      }
    } else if (Array.isArray(body.recipientUserIds) && body.recipientUserIds.length > 0) {
      for (const uid of body.recipientUserIds) {
        if (uid) recipientMap.set(uid, "xem_de_biet")
      }
    }

    if (!docIds.length || recipientMap.size === 0) {
      return NextResponse.json({ error: "Thiếu tham số phân phối" }, { status: 400 })
    }

    const { allowed } = await canActorManageIsoItems(actor, itemType, docIds)
    if (!allowed) {
      return NextResponse.json({ error: "Bạn không có quyền phân phối tài liệu/hồ sơ ISO này" }, { status: 403 })
    }

    type ItemSummary = { id: string; ma: string; ten: string; dateStr: string }
    const itemSummaries: ItemSummary[] = []

    if (itemType === "form") {
      const { data: formRows, error: formErr } = await supabaseAdmin
        .from("iso_form_instances")
        .select("id, tieu_de, trang_thai, template_doc_id, ky_phe_duyet_at")
        .eq("factory_id", factoryId)
        .in("id", docIds)
      if (formErr) return NextResponse.json({ error: formErr.message }, { status: 500 })
      const invalidForms = (formRows || []).filter((f) => (f.trang_thai as string) !== "da_phe_duyet")
      if (invalidForms.length > 0) {
        return NextResponse.json(
          { error: `Chỉ phân phối hồ sơ đã phê duyệt: ${invalidForms.map((f) => f.tieu_de || f.id).join(", ")}` },
          { status: 400 },
        )
      }
      const templateIds = (formRows || []).map((f) => f.template_doc_id).filter(Boolean) as string[]
      const { data: tmplDocs } = templateIds.length
        ? await supabaseAdmin.from("iso_documents").select("id, ma_tai_lieu, ten_tai_lieu").in("id", templateIds)
        : { data: [] }
      const tmplMap = new Map((tmplDocs || []).map((t) => [t.id as string, t]))
      for (const f of formRows || []) {
        const tmpl = f.template_doc_id ? tmplMap.get(f.template_doc_id as string) : null
        itemSummaries.push({
          id: f.id as string,
          ma: (tmpl?.ma_tai_lieu as string | null) || "Biểu mẫu",
          ten: (f.tieu_de as string) || (tmpl?.ten_tai_lieu as string | null) || "Hồ sơ thực hiện",
          dateStr: f.ky_phe_duyet_at ? fmtDateVN(f.ky_phe_duyet_at as string) : "",
        })
      }
    } else if (itemType === "system") {
      const { data: sysRows, error: sysErr } = await supabaseAdmin
        .from(GENERATED_RECORD_TABLE)
        .select("id, ma_tai_lieu, tieu_de, trang_thai, ngay, phe_duyet_luc")
        .eq("factory_id", factoryId)
        .in("id", docIds)
      if (sysErr) return NextResponse.json({ error: sysErr.message }, { status: 500 })
      const invalidSys = (sysRows || []).filter((r) => (r.trang_thai as string) !== "da_phe_duyet")
      if (invalidSys.length > 0) {
        return NextResponse.json(
          { error: `Chỉ phân phối phiếu hệ thống đã phê duyệt: ${invalidSys.map((r) => r.tieu_de || r.id).join(", ")}` },
          { status: 400 },
        )
      }
      for (const r of sysRows || []) {
        itemSummaries.push({
          id: r.id as string,
          ma: (r.ma_tai_lieu as string) || "",
          ten: (r.tieu_de as string) || "",
          dateStr: fmtDateVN((r.phe_duyet_luc as string | null) || (r.ngay as string | null)),
        })
      }
    } else {
      const { data: docs, error: docErr } = await supabaseAdmin
        .from("iso_documents")
        .select("id, ma_tai_lieu, ten_tai_lieu, trang_thai, ngay_hieu_luc")
        .eq("factory_id", factoryId)
        .in("id", docIds)
      if (docErr) return NextResponse.json({ error: docErr.message }, { status: 500 })
      const invalidDocs = (docs || []).filter((d) => (d.trang_thai as string) !== "co_hieu_luc")
      if (invalidDocs.length > 0) {
        return NextResponse.json(
          { error: `Chỉ phân phối tài liệu đang có hiệu lực: ${invalidDocs.map((d) => d.ma_tai_lieu).join(", ")}` },
          { status: 400 },
        )
      }
      for (const d of docs || []) {
        itemSummaries.push({
          id: d.id as string,
          ma: (d.ma_tai_lieu as string | null) || "",
          ten: (d.ten_tai_lieu as string) || "",
          dateStr: fmtDateVN(d.ngay_hieu_luc as string | null),
        })
      }
    }

    if (itemSummaries.length === 0) {
      return NextResponse.json({ error: "Không tìm thấy tài liệu/hồ sơ hợp lệ để phân phối" }, { status: 404 })
    }

    const col = itemColumn(itemType)
    const recipientUserIds = Array.from(recipientMap.keys())
    const { data: existingRows } = await supabaseAdmin
      .from("iso_distribution_recipients")
      .select(`${col}, recipient_user_id`)
      .eq("factory_id", factoryId)
      .in(col, docIds)
      .in("recipient_user_id", recipientUserIds)

    const existingSet = new Set(
      ((existingRows || []) as Array<Record<string, unknown>>).map(
        (r) => `${r[col] as string}|${r.recipient_user_id as string}`,
      ),
    )

    const newPairs: Array<{ docId: string; uid: string; vaiTro: IsoDistRole }> = []
    let skipped = 0
    for (const docId of docIds) {
      for (const [uid, vaiTro] of recipientMap.entries()) {
        if (existingSet.has(`${docId}|${uid}`)) skipped++
        else newPairs.push({ docId, uid, vaiTro })
      }
    }

    if (newPairs.length === 0) {
      return NextResponse.json({
        ok: true,
        distributed: 0,
        skipped,
        message: "Tất cả người được chọn đã nhận phân phối trước đó.",
      })
    }

    const { data: batch, error: batchErr } = await supabaseAdmin
      .from("iso_distribution_batches")
      .insert({
        factory_id: factoryId,
        distributed_by: distributorUserId,
        ghi_chu: ghiChu || null,
      })
      .select("id")
      .single()

    if (batchErr || !batch) {
      return NextResponse.json({ error: batchErr?.message || "Lỗi tạo batch" }, { status: 500 })
    }

    const fullRows = newPairs.map((p) => ({
      batch_id: batch.id as string,
      factory_id: factoryId,
      recipient_user_id: p.uid,
      item_type: itemType,
      iso_document_id: itemType === "document" ? p.docId : null,
      iso_form_instance_id: itemType === "form" ? p.docId : null,
      iso_generated_record_id: itemType === "system" ? p.docId : null,
      vai_tro: p.vaiTro,
      han_xu_ly: hanXuLy,
    }))

    const { error: recErr } = await supabaseAdmin.from("iso_distribution_recipients").insert(fullRows)
    if (recErr) {
      return NextResponse.json({ error: recErr.message }, { status: 500 })
    }

    const errors: string[] = []
    const uniqueRecipientIds = [...new Set(newPairs.map((p) => p.uid))]
    const [recipientProfilesRes, distributorProfileRes, factoryRes] = await Promise.all([
      supabaseAdmin.from("profiles").select("id, full_name, username, auth_email").in("id", uniqueRecipientIds),
      supabaseAdmin.from("profiles").select("full_name, username").eq("id", distributorUserId).single(),
      supabaseAdmin.from("factories").select("name").eq("id", factoryId).single(),
    ])
    const recipientProfiles = (recipientProfilesRes.data || []) as Array<{
      id: string
      full_name: string | null
      username: string | null
      auth_email: string | null
    }>
    const distributorName =
      (distributorProfileRes.data?.full_name as string | null) ||
      (distributorProfileRes.data?.username as string | null) ||
      "Hệ thống"
    const factoryName = (factoryRes.data?.name as string | null) || "Nhà máy"
    const summaryById = new Map(itemSummaries.map((s) => [s.id, s]))
    const hanStr = hanXuLy ? ` · Hạn xử lý: ${fmtDateVN(hanXuLy)}` : ""
    const itemNoun = itemType === "form" ? "Hồ sơ ISO" : itemType === "system" ? "Phiếu hệ thống ISO" : "Tài liệu ISO"
    const notifDocType = itemType === "form" ? "iso_form" : itemType === "system" ? "iso_system" : "iso_document"

    const allowedChannels = await getAllowedChannels(factoryId, "iso")

    // 1. In-app notifications (trỏ thẳng trang chi tiết tài liệu/hồ sơ/phiếu)
    if (allowedChannels.bell) {
      const notifRows = newPairs.map((p) => {
        const itm = summaryById.get(p.docId)
        const roleLabel = ISO_DIST_ROLE_LABEL[p.vaiTro]
        const docTitle = itm?.ma ? `${itm.ma} — ${itm.ten}` : (itm?.ten || "")
        return {
          factory_id: factoryId,
          user_id: p.uid,
          type: "phan_phoi",
          doc_id: p.docId,
          doc_type: notifDocType,
          title: `[${roleLabel}] ${itemNoun} được phân phối: ${docTitle}`,
          body: `${distributorName} phân phối (${roleLabel})${hanStr}${ghiChu ? ` · ${ghiChu}` : ""}`,
          is_read: false,
          link: itemDetailHref(itemType, p.docId),
        }
      })
      const { error: notifErr } = await supabaseAdmin.from("notifications").insert(notifRows)
      if (notifErr) errors.push(`In-app: ${notifErr.message}`)
    }

    // 2. Telegram
    const botToken = process.env.ISO_TELEGRAM_BOT_TOKEN
    const chatId = process.env.ISO_TELEGRAM_CHAT_ID
    if (allowedChannels.telegram && botToken && chatId) {
      const docSummary = itemSummaries.map((d) => `${d.ma ? `${d.ma} — ` : ""}${d.ten}`).join(", ")
      const roleCounts = new Map<IsoDistRole, number>()
      for (const p of newPairs) roleCounts.set(p.vaiTro, (roleCounts.get(p.vaiTro) || 0) + 1)
      const roleSummary = Array.from(roleCounts.entries())
        .map(([r, cnt]) => `${ISO_DIST_ROLE_LABEL[r]}: ${cnt}`)
        .join(" · ")
      const firstHref = `${APP_URL}${itemDetailHref(itemType, itemSummaries[0].id)}`
      const tgMsg = [
        `🏭 <b>${factoryName}</b>`,
        `📤 <b>Phân phối ${itemNoun}</b>`,
        `📋 ${itemNoun}: ${docSummary}`,
        `👥 ${uniqueRecipientIds.length} người nhận (${roleSummary})`,
        hanXuLy ? `⏰ Hạn xử lý: <b>${fmtDateVN(hanXuLy)}</b>` : null,
        `👤 Người phân phối: ${distributorName}`,
        ghiChu ? `📝 Ghi chú: ${ghiChu}` : null,
        `🔗 <a href="${firstHref}">Mở xem chi tiết</a>`,
      ]
        .filter((l): l is string => l !== null)
        .join("\n")
      await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text: tgMsg, parse_mode: "HTML" }),
      }).catch((e: unknown) => errors.push(`Telegram: ${e instanceof Error ? e.message : String(e)}`))
    }

    // 3. Email
    const gmailUser = process.env.GMAIL_USER
    const gmailPass = process.env.GMAIL_APP_PASSWORD
    if (allowedChannels.email && gmailUser && gmailPass && uniqueRecipientIds.length > 0) {
      const { data: staffRows } = await supabaseAdmin
        .from("maintenance_staff")
        .select("email, profile_id")
        .eq("factory_id", factoryId)
        .in("profile_id", uniqueRecipientIds)

      const emailByUid = new Map<string, string>()
      for (const s of (staffRows || []) as Array<{ email: string | null; profile_id: string | null }>) {
        if (s.profile_id && s.email?.includes("@")) emailByUid.set(s.profile_id, s.email)
      }
      for (const p of recipientProfiles) {
        if (!emailByUid.has(p.id) && p.auth_email?.includes("@")) emailByUid.set(p.id, p.auth_email)
      }

      if (emailByUid.size > 0) {
        const transporter = nodemailer.createTransport({
          service: "gmail",
          auth: { user: gmailUser, pass: gmailPass },
        })
        const emailsByRole = new Map<IsoDistRole, string[]>()
        for (const uid of uniqueRecipientIds) {
          const email = emailByUid.get(uid)
          if (!email) continue
          const role = recipientMap.get(uid) || "xem_de_biet"
          emailsByRole.set(role, [...(emailsByRole.get(role) || []), email])
        }
        const docListHtml = itemSummaries
          .map(
            (d) =>
              `<li><a href="${APP_URL}${itemDetailHref(itemType, d.id)}">${d.ma ? `${d.ma} — ` : ""}${d.ten}</a></li>`,
          )
          .join("")

        for (const [role, toList] of emailsByRole.entries()) {
          const roleLabel = ISO_DIST_ROLE_LABEL[role]
          const html = `
<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
  <div style="background:#0f5132;color:#fff;padding:16px 24px;border-radius:8px 8px 0 0">
    <h2 style="margin:0;font-size:18px">[${roleLabel}] ${itemNoun} được phân phối đến bạn</h2>
    <p style="margin:4px 0 0;opacity:.9;font-size:13px">${factoryName}</p>
  </div>
  <div style="background:#f8fafc;padding:20px 24px;border:1px solid #e2e8f0;border-top:none">
    <p style="margin:0 0 8px;font-size:14px"><strong>${distributorName}</strong> đã phân phối với vai trò <strong>${roleLabel}</strong>:</p>
    ${hanXuLy ? `<p style="margin:0 0 10px;font-size:13px;color:#b91c1c"><strong>Hạn xử lý:</strong> ${fmtDateVN(hanXuLy)}</p>` : ""}
    <ul style="margin:0;padding-left:20px;font-size:14px">${docListHtml}</ul>
    ${ghiChu ? `<p style="margin:12px 0 0;font-size:13px;color:#475569">Ghi chú: ${ghiChu}</p>` : ""}
  </div>
</div>`
          await transporter
            .sendMail({
              from: `"ISO Phước Hòa" <${gmailUser}>`,
              to: toList.join(", "),
              subject: `[ISO · ${roleLabel}] Phân phối ${itemNoun} từ ${distributorName}`,
              html,
            })
            .catch((e: unknown) => errors.push(`Email(${role}): ${e instanceof Error ? e.message : String(e)}`))
        }
      }
    }

    return NextResponse.json(
      {
        ok: true,
        batchId: batch.id as string,
        distributed: newPairs.length,
        skipped,
        errors: errors.length > 0 ? errors : undefined,
      },
      { status: errors.length > 0 ? 207 : 200 },
    )
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi server" },
      { status: isoAuthErrorStatus(err) },
    )
  }
}
