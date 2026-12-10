import { NextRequest, NextResponse } from "next/server"
import { requireAuthUser, supabaseAdmin } from "@/app/api/account/_lib/security"
import nodemailer from "nodemailer"
import { getAllowedChannels } from "@/lib/notification-settings-server"
import {
  VAN_BAN_DIST_ROLE_LABEL,
  normalizeDistRole,
  type VanBanDistRole,
} from "@/lib/documents-distribution"

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://qlsxkpt.vercel.app"
const TG_TOKEN = process.env.ISO_TELEGRAM_BOT_TOKEN || ""
const TG_CHAT = process.env.ISO_TELEGRAM_CHAT_ID || ""

async function resolveDistributeCaller(req: NextRequest) {
  const authUser = await requireAuthUser(req)
  const { data: profile, error: profileErr } = await supabaseAdmin
    .from("profiles")
    .select("role, factory_id")
    .eq("id", authUser.id)
    .single()
  if (profileErr || !profile) {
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
    factoryId: profile.factory_id as string | null,
    isAdmin,
    hasGlobalDistribute,
  }
}

async function assertCanDistributeDocs(
  caller: { userId: string; factoryId: string | null; hasGlobalDistribute: boolean },
  factoryId: string,
  docIds: string[],
) {
  if (caller.hasGlobalDistribute) return
  if (docIds.length === 0) {
    throw new Error("Bạn không có quyền phân phối văn bản")
  }
  const { data: rows } = await supabaseAdmin
    .from("van_ban_documents")
    .select("id, phe_duyet_user_id")
    .eq("factory_id", factoryId)
    .in("id", docIds)
  const list = (rows || []) as Array<{ id: string; phe_duyet_user_id: string | null }>
  const isApproverOfAll = list.length === docIds.length && list.every((d) => d.phe_duyet_user_id === caller.userId)
  if (!isApproverOfAll) {
    throw new Error("Bạn không có quyền phân phối văn bản")
  }
}

function errorStatus(msg: string): number {
  if (msg.includes("đăng nhập")) return 401
  if (msg.includes("quyền")) return 403
  return 500
}

function fmtDateVN(isoDate: string | null | undefined): string {
  if (!isoDate) return ""
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate)
  if (m) return `${m[3]}/${m[2]}/${m[1]}`
  const d = new Date(isoDate)
  if (isNaN(d.getTime())) return isoDate
  return d.toLocaleDateString("vi-VN")
}

// GET: Danh sách phòng ban + người dùng active trong nhà máy để chọn nhận phân phối
// kèm trạng thái & vai trò đã nhận cho từng văn bản.
export async function GET(req: NextRequest) {
  try {
    const caller = await resolveDistributeCaller(req)
    const { factoryId: callerFactoryId } = caller

    const { searchParams } = new URL(req.url)
    const factoryId = searchParams.get("factoryId") || callerFactoryId
    const docIds = searchParams.get("docIds")?.split(",").filter(Boolean) || []

    if (!factoryId) return NextResponse.json({ error: "Thiếu factoryId" }, { status: 400 })
    if (factoryId !== callerFactoryId) {
      return NextResponse.json({ error: "Bạn không có quyền truy cập nhà máy này" }, { status: 403 })
    }
    await assertCanDistributeDocs(caller, factoryId, docIds)

    const [profilesRes, deptsRes, existingRes] = await Promise.all([
      supabaseAdmin
        .from("profiles")
        .select("id, full_name, username, department, department_id, role")
        .eq("factory_id", factoryId)
        .eq("status", "active")
        .order("full_name"),
      supabaseAdmin
        .from("departments")
        .select("id, code, name")
        .eq("is_active", true)
        .order("name"),
      docIds.length
        ? supabaseAdmin
            .from("van_ban_distribution_recipients")
            .select("recipient_user_id, van_ban_document_id, vai_tro")
            .in("van_ban_document_id", docIds)
            .eq("factory_id", factoryId)
        : Promise.resolve({ data: [], error: null }),
    ])

    if (profilesRes.error) {
      return NextResponse.json({ error: profilesRes.error.message }, { status: 500 })
    }

    const depts = ((deptsRes.data || []) as Array<{ id: string; code: string; name: string }>)
    const deptById = new Map(depts.map((d) => [d.id, d]))
    const deptByCode = new Map(depts.map((d) => [d.code.toUpperCase(), d]))
    const deptByName = new Map(depts.map((d) => [d.name.trim().toLowerCase(), d]))

    const alreadyReceived: Record<string, string[]> = {}
    const alreadyReceivedRoles: Record<string, Record<string, VanBanDistRole>> = {}

    for (const row of ((existingRes.data || []) as Array<{
      recipient_user_id: string
      van_ban_document_id: string
      vai_tro?: string | null
    }>)) {
      const uid = row.recipient_user_id
      const did = row.van_ban_document_id
      if (!alreadyReceived[uid]) alreadyReceived[uid] = []
      if (!alreadyReceived[uid].includes(did)) alreadyReceived[uid].push(did)
      if (!alreadyReceivedRoles[uid]) alreadyReceivedRoles[uid] = {}
      alreadyReceivedRoles[uid][did] = normalizeDistRole(row.vai_tro)
    }

    const users = ((profilesRes.data || []) as Array<{
      id: string
      full_name: string | null
      username: string | null
      department: string | null
      department_id: string | null
      role: string | null
    }>).map((p) => {
      const rawDept = (p.department || "").trim()
      const matchedDept =
        (p.department_id ? deptById.get(p.department_id) : undefined) ||
        (rawDept ? deptByName.get(rawDept.toLowerCase()) : undefined) ||
        (rawDept ? deptByCode.get(rawDept.toUpperCase()) : undefined)
      return {
        id: p.id,
        full_name: p.full_name || p.username || "",
        username: p.username || "",
        department: matchedDept?.name || rawDept || "",
        department_code: matchedDept?.code || rawDept || "",
        role: p.role || "user",
        alreadyReceived: alreadyReceived[p.id] || [],
        alreadyReceivedRoles: alreadyReceivedRoles[p.id] || {},
      }
    })

    return NextResponse.json({ users, departments: depts })
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Lỗi"
    return NextResponse.json({ error: msg }, { status: errorStatus(msg) })
  }
}

// POST: Tạo batch phân phối kèm vai trò eOffice (xu_ly_chinh / phoi_hop / xem_de_biet) & hạn xử lý
export async function POST(req: NextRequest) {
  try {
    const caller = await resolveDistributeCaller(req)
    const { userId, factoryId: callerFactoryId } = caller

    const body = (await req.json()) as {
      factoryId?: string
      docIds: string[]
      recipients?: Array<{ userId: string; vaiTro?: VanBanDistRole }>
      recipientUserIds?: string[]
      hanXuLy?: string | null
      ghiChu?: string
    }

    const factoryId = body.factoryId || callerFactoryId
    const { docIds, ghiChu } = body
    const hanXuLy = body.hanXuLy && /^\d{4}-\d{2}-\d{2}$/.test(body.hanXuLy) ? body.hanXuLy : null

    // Chuẩn hóa danh sách người nhận kèm vai trò (tương thích ngược với recipientUserIds cũ)
    const recipientMap = new Map<string, VanBanDistRole>()
    if (Array.isArray(body.recipients) && body.recipients.length > 0) {
      for (const r of body.recipients) {
        if (r?.userId) recipientMap.set(r.userId, normalizeDistRole(r.vaiTro))
      }
    } else if (Array.isArray(body.recipientUserIds) && body.recipientUserIds.length > 0) {
      for (const uid of body.recipientUserIds) {
        if (uid) recipientMap.set(uid, "xem_de_biet")
      }
    }

    if (!factoryId || !docIds?.length || recipientMap.size === 0) {
      return NextResponse.json({ error: "Thiếu tham số phân phối" }, { status: 400 })
    }
    if (factoryId !== callerFactoryId) {
      return NextResponse.json({ error: "Bạn không có quyền truy cập nhà máy này" }, { status: 403 })
    }
    await assertCanDistributeDocs(caller, factoryId, docIds)

    // Kiểm tra các văn bản đều thuộc nhà máy này và đã ở trạng thái Đã phê duyệt
    const { data: docRows, error: docErr } = await supabaseAdmin
      .from("van_ban_documents")
      .select("id, ma_van_ban, ten_van_ban, trang_thai")
      .eq("factory_id", factoryId)
      .in("id", docIds)

    if (docErr) return NextResponse.json({ error: docErr.message }, { status: 500 })
    const validDocs = (docRows || []) as Array<{
      id: string
      ma_van_ban: string | null
      ten_van_ban: string
      trang_thai: string
    }>
    if (validDocs.length !== docIds.length) {
      return NextResponse.json({ error: "Một số văn bản không tồn tại hoặc không thuộc nhà máy của bạn" }, { status: 404 })
    }
    const notApproved = validDocs.filter((d) => d.trang_thai !== "da_phe_duyet")
    if (notApproved.length > 0) {
      return NextResponse.json(
        {
          error: `Chỉ phân phối văn bản đã phê duyệt: ${notApproved.map((d) => d.ma_van_ban || d.ten_van_ban).join(", ")}`,
        },
        { status: 400 },
      )
    }

    // Lọc các cặp (docId, userId) đã tồn tại để tránh gửi trùng
    const recipientUserIds = Array.from(recipientMap.keys())
    const { data: existingRows } = await supabaseAdmin
      .from("van_ban_distribution_recipients")
      .select("van_ban_document_id, recipient_user_id")
      .eq("factory_id", factoryId)
      .in("van_ban_document_id", docIds)
      .in("recipient_user_id", recipientUserIds)

    const existingPairs = new Set(
      ((existingRows || []) as Array<{ van_ban_document_id: string; recipient_user_id: string }>).map(
        (r) => `${r.van_ban_document_id}:${r.recipient_user_id}`,
      ),
    )

    const newPairs: Array<{ docId: string; uid: string; vaiTro: VanBanDistRole }> = []
    let skipped = 0
    for (const docId of docIds) {
      for (const [uid, vaiTro] of recipientMap.entries()) {
        if (existingPairs.has(`${docId}:${uid}`)) {
          skipped++
        } else {
          newPairs.push({ docId, uid, vaiTro })
        }
      }
    }

    if (newPairs.length === 0) {
      return NextResponse.json({
        ok: true,
        distributed: 0,
        skipped,
        message: "Tất cả người được chọn đã nhận phân phối văn bản này trước đó.",
      })
    }

    const distributedBy = userId

    // Tạo batch
    const { data: batch, error: batchErr } = await supabaseAdmin
      .from("van_ban_distribution_batches")
      .insert({ factory_id: factoryId, distributed_by: distributedBy, ghi_chu: ghiChu?.trim() || null })
      .select("id")
      .single()

    if (batchErr || !batch) {
      return NextResponse.json({ error: batchErr?.message || "Không tạo được batch phân phối" }, { status: 500 })
    }

    const rows = newPairs.map((p) => ({
      batch_id: batch.id as string,
      van_ban_document_id: p.docId,
      factory_id: factoryId,
      recipient_user_id: p.uid,
      vai_tro: p.vaiTro,
      han_xu_ly: hanXuLy,
    }))

    const { error: recErr } = await supabaseAdmin.from("van_ban_distribution_recipients").insert(rows)
    if (recErr) {
      return NextResponse.json({ error: recErr.message }, { status: 500 })
    }

    const [factoryRes, actorRes] = await Promise.all([
      supabaseAdmin.from("factories").select("name").eq("id", factoryId).single(),
      supabaseAdmin.from("profiles").select("full_name, username").eq("id", distributedBy).single(),
    ])

    const factoryName = (factoryRes.data?.name as string) || "Nhà máy"
    const actorName =
      (actorRes.data?.full_name as string) || (actorRes.data?.username as string) || "Người dùng"
    const docById = new Map(validDocs.map((d) => [d.id, d]))
    const hanStr = hanXuLy ? ` · Hạn xử lý: ${fmtDateVN(hanXuLy)}` : ""

    const allowed = await getAllowedChannels(factoryId, "documents")
    const errors: string[] = []

    // 1. In-app notifications (cá nhân hóa theo vai trò)
    if (allowed.bell) {
      const notifRows = newPairs.map((p) => {
        const doc = docById.get(p.docId)
        const roleLabel = VAN_BAN_DIST_ROLE_LABEL[p.vaiTro]
        const docTitle = doc?.ma_van_ban ? `${doc.ma_van_ban} — ${doc.ten_van_ban}` : (doc?.ten_van_ban || "")
        return {
          factory_id: factoryId,
          user_id: p.uid,
          type: "van_ban_phan_phoi",
          doc_id: p.docId,
          doc_type: "van_ban",
          title: `[${roleLabel}] Văn bản được phân phối: ${docTitle}`,
          body: `${actorName} phân phối (${roleLabel})${hanStr}${ghiChu?.trim() ? ` · ${ghiChu.trim()}` : ""}`,
          is_read: false,
          link: `/dashboard/documents/${p.docId}`,
        }
      })
      const { error: notifErr } = await supabaseAdmin.from("notifications").insert(notifRows)
      if (notifErr) errors.push(`in-app: ${notifErr.message}`)
    }

    // 2. Telegram
    if (allowed.telegram && TG_TOKEN && TG_CHAT) {
      const docNames = validDocs.map((d) => d.ma_van_ban || d.ten_van_ban).join(", ")
      const roleCounts = new Map<VanBanDistRole, number>()
      for (const p of newPairs) {
        roleCounts.set(p.vaiTro, (roleCounts.get(p.vaiTro) || 0) + 1)
      }
      const roleSummary = Array.from(roleCounts.entries())
        .map(([r, cnt]) => `${VAN_BAN_DIST_ROLE_LABEL[r]}: ${cnt}`)
        .join(" · ")
      const text =
        `🏭 <b>${factoryName}</b>\n` +
        `📤 <b>Phân phối văn bản</b>\n` +
        `📝 Tài liệu: <b>${docNames}</b>\n` +
        `👥 ${new Set(newPairs.map((p) => p.uid)).size} người nhận (${roleSummary})\n` +
        (hanXuLy ? `⏰ Hạn xử lý: <b>${fmtDateVN(hanXuLy)}</b>\n` : "") +
        `👤 ${actorName}`

      await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: TG_CHAT, text, parse_mode: "HTML" }),
      }).catch((e: unknown) => errors.push(`telegram: ${e instanceof Error ? e.message : String(e)}`))
    }

    // 3. Email (kèm vai trò)
    const gmailUser = process.env.GMAIL_USER
    const gmailPass = process.env.GMAIL_APP_PASSWORD
    const newlyNotifiedUserIds = Array.from(new Set(newPairs.map((p) => p.uid)))
    if (allowed.email && gmailUser && gmailPass && newlyNotifiedUserIds.length > 0) {
      const { data: staffRows } = await supabaseAdmin
        .from("maintenance_staff")
        .select("email, profile_id")
        .in("profile_id", newlyNotifiedUserIds)

      const emailByUserId = new Map<string, string>()
      for (const r of (staffRows || []) as Array<{ email: string | null; profile_id: string | null }>) {
        if (r.profile_id && r.email?.includes("@")) {
          emailByUserId.set(r.profile_id, r.email)
        }
      }

      if (emailByUserId.size > 0) {
        const transporter = nodemailer.createTransport({
          service: "gmail",
          auth: { user: gmailUser, pass: gmailPass },
        })

        // Nhóm email theo vai trò để mỗi nhóm nhận đúng nhãn vai trò của mình
        const emailsByRole = new Map<VanBanDistRole, string[]>()
        for (const uid of newlyNotifiedUserIds) {
          const email = emailByUserId.get(uid)
          if (!email) continue
          const role = recipientMap.get(uid) || "xem_de_biet"
          const list = emailsByRole.get(role) || []
          list.push(email)
          emailsByRole.set(role, list)
        }

        const docLines = validDocs
          .map(
            (d) =>
              `<li><a href="${APP_URL}/dashboard/documents/${d.id}">${d.ma_van_ban ? `${d.ma_van_ban} — ` : ""}${d.ten_van_ban}</a></li>`,
          )
          .join("")

        for (const [role, toList] of emailsByRole.entries()) {
          const roleLabel = VAN_BAN_DIST_ROLE_LABEL[role]
          const html = `
<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
  <div style="background:#0f5132;color:#fff;padding:16px 24px;border-radius:8px 8px 0 0">
    <h2 style="margin:0;font-size:18px">[${roleLabel}] Văn bản được phân phối đến bạn</h2>
    <p style="margin:4px 0 0;opacity:.9;font-size:13px">${factoryName}</p>
  </div>
  <div style="background:#f8fafc;padding:20px 24px;border:1px solid #e2e8f0;border-top:none">
    <p style="margin:0 0 8px;font-size:14px"><strong>${actorName}</strong> đã phân phối văn bản với vai trò <strong>${roleLabel}</strong>:</p>
    ${hanXuLy ? `<p style="margin:0 0 10px;font-size:13px;color:#b91c1c"><strong>Hạn xử lý:</strong> ${fmtDateVN(hanXuLy)}</p>` : ""}
    <ul style="margin:0;padding-left:20px;font-size:14px">${docLines}</ul>
    ${ghiChu?.trim() ? `<p style="margin:12px 0 0;font-size:13px;color:#475569">Ghi chú: ${ghiChu.trim()}</p>` : ""}
  </div>
  <div style="padding:16px 24px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 8px 8px;text-align:center">
    <a href="${APP_URL}/dashboard/documents" style="display:inline-block;background:#0f5132;color:#fff;padding:10px 24px;border-radius:6px;text-decoration:none;font-weight:bold;font-size:14px">
      Mở Văn bản nội bộ
    </a>
  </div>
</div>`

          await transporter
            .sendMail({
              from: `"Rubber ERP" <${gmailUser}>`,
              to: toList.join(", "),
              subject: `[Văn bản · ${roleLabel}] Phân phối tài liệu từ ${actorName}`,
              html,
            })
            .catch((e: unknown) => errors.push(`email(${role}): ${e instanceof Error ? e.message : String(e)}`))
        }
      }
    }

    if (errors.length) {
      return NextResponse.json(
        { ok: true, batchId: batch.id, distributed: newPairs.length, skipped, errors },
        { status: 207 },
      )
    }
    return NextResponse.json({ ok: true, batchId: batch.id, distributed: newPairs.length, skipped })
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Lỗi không xác định"
    return NextResponse.json({ error: msg }, { status: errorStatus(msg) })
  }
}
