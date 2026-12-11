import nodemailer from "nodemailer"
import { after } from "next/server"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { escapeHtml } from "@/lib/html-escape"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { purchaseRequestKind, purchaseUrgency, type PurchaseRequestKind } from "@/lib/purchase/types"
import { buildInventoryReportSummary } from "@/lib/inventory-daily-report/server"
import { buildProductReportSummary } from "@/lib/product-report-sign/server"
import { buildLatexF14Summary } from "@/lib/latex/f14-sign-server"
import { getAllowedChannels } from "@/lib/notification-settings-server"
import { signingDocLabel, isUuid, buildMaintenanceDocLabel, formatMaHoSoDisplay } from "./labels"

// Thông báo 3 kênh cho hệ thống ký số dùng chung (Chất lượng / Điều xe / Bảo trì).
//
// Trước file này, TOÀN BỘ luồng ký không gửi bất kỳ thông báo nào: người ký kế tiếp không biết
// tới lượt mình, người bị "Trả về" không biết phải sửa & ký lại. Mirror đúng cách module Bảo trì
// (`api/maintenance/notify`) và Văn bản (`api/documents/notify`) đang làm, cộng thêm chuông
// in-app (bảng `notifications`) — kênh duy nhất làm badge đỏ trên chuông sáng lên.
//
// Kiến trúc: đây là LIB server-side, được gọi thẳng từ 3 route handler ký (không tạo route HTTP
// riêng, không self-fetch — trên Vercel serverless self-fetch là thêm 1 invocation vô ích).
// `requests.ts` (lõi ký) chỉ DỰNG `SigningNotifyPlan` rồi trả về, không gọi hàm ở đây — giữ lõi
// không phụ thuộc `next/server`.

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://qlsxkpt.vercel.app"

export type SigningNotifyEvent = "tao_yeu_cau" | "ky_buoc" | "hoan_tat" | "tra_ve"

/**
 * "Kế hoạch thông báo" — do `requests.ts` dựng (nơi duy nhất biết ai là người nhận). CHỈ chứa ID;
 * toàn bộ metadata (mã hồ sơ, tên người, tên nhà máy, email) được query LẠI bên trong `after()`
 * nên không tốn thêm round-trip nào trên đường đi của response ký.
 */
export type SigningNotifyPlan = {
  event: SigningNotifyEvent
  yeuCauId: string
  actorUserId: string
  recipientUserIds: string[]
  lyDo?: string | null
  buoc?: number | null
}

const EVENT_TITLE: Record<SigningNotifyEvent, string> = {
  tao_yeu_cau: "Hồ sơ chờ bạn ký",
  ky_buoc: "Đến lượt bạn ký hồ sơ",
  hoan_tat: "Hồ sơ đã ký hoàn tất",
  tra_ve: "Hồ sơ bị trả về — cần ký lại",
}

const EVENT_NOTIF_TYPE: Record<SigningNotifyEvent, string> = {
  tao_yeu_cau: "ky_so_cho_ky",
  ky_buoc: "ky_so_den_luot",
  hoan_tat: "ky_so_hoan_tat",
  tra_ve: "ky_so_tra_ve",
}

const EVENT_COLOR: Record<SigningNotifyEvent, string> = {
  tao_yeu_cau: "#f97316",
  ky_buoc: "#f97316",
  hoan_tat: "#16a34a",
  tra_ve: "#dc2626",
}

type NotifyContext = {
  event: SigningNotifyEvent
  yeuCauId: string
  factoryId: string
  modun: string
  loaiTaiLieu: string
  maHoSo: string | null
  docLabel: string
  actorName: string
  factoryName: string
  recipients: string[]
  /** Tên người nhận (nối ", ") — dùng cho kênh NHÓM (Telegram/email) để biết tới lượt ai. */
  recipientNames: string
  lyDo?: string | null
  buoc?: number | null
  /** Dòng tóm tắt nghiệp vụ riêng theo module (chưa escape — escape lúc render). */
  extraLines?: string[]
  /** Nhãn loại chứng từ nổi bật (vd "🛠️ GIA CÔNG NGOÀI") — in ngay dưới tiêu đề, kèm tiền tố tiêu đề email. */
  kindBadge?: string | null
  kindSubjectTag?: string | null
}

/** Nhãn loại phiếu đề nghị mua cho tin nhóm: phân biệt rõ mua vật tư / gia công / hỗn hợp. */
const PURCHASE_KIND_BADGE: Record<PurchaseRequestKind, { badge: string; tag: string }> = {
  vat_tu: { badge: "🛒 MUA VẬT TƯ", tag: "Mua vật tư" },
  gia_cong: { badge: "🛠️ GIA CÔNG NGOÀI", tag: "Gia công" },
  hon_hop: { badge: "🛒🛠️ MUA VẬT TƯ + GIA CÔNG", tag: "VT + Gia công" },
}

type PurchaseSummary = { lines: string[]; kind: PurchaseRequestKind | null }

/** Tóm tắt phiếu đề nghị mua cho Telegram/email (loại phiếu, số dòng, tổng tiền, cờ cảnh báo). */
async function buildPurchaseSummary(requestId: string): Promise<PurchaseSummary> {
  const supabase = getSupabaseAdmin()
  const [{ data: req }, { data: lines }] = await Promise.all([
    supabase.from("purchase_requests").select("tong_tien, loai_tien, nguoi_de_nghi_ten, bo_phan, ngay_can_hang").eq("id", requestId).maybeSingle(),
    supabase.from("purchase_request_lines").select("item_id, item_name, so_luong, unit, la_vat_tu_moi, lech_gia_pct").eq("request_id", requestId).order("sort_order"),
  ])
  if (!req) return { lines: [], kind: null }
  const rows = (lines || []) as { item_id: string | null; item_name: string; so_luong: number; unit: string | null; la_vat_tu_moi: boolean; lech_gia_pct: number | null }[]
  // Dịch vụ gia công = inventory_items.la_dich_vu (nguồn sự thật, cùng quy tắc API danh sách/chi tiết).
  const itemIds = [...new Set(rows.map((r) => r.item_id).filter(Boolean) as string[])]
  const serviceIds = new Set<string>()
  if (itemIds.length) {
    const { data: svc } = await supabase.from("inventory_items").select("id").in("id", itemIds).eq("la_dich_vu", true)
    for (const s of (svc || []) as { id: string }[]) serviceIds.add(s.id)
  }
  const kind = rows.length ? purchaseRequestKind(rows.map((r) => r.item_id), serviceIds) : null
  const isGiaCong = kind === "gia_cong"
  const loaiTien = (req.loai_tien as string) || "USD"
  const tong = Number(req.tong_tien || 0).toLocaleString("vi-VN", { maximumFractionDigits: loaiTien === "USD" ? 2 : 0 })
  const out = [
    `Người đề nghị: ${req.nguoi_de_nghi_ten || ""}`,
    ...(req.bo_phan ? [`Bộ phận: ${req.bo_phan}`] : []),
    `Số dòng: ${rows.length} — Tổng tiền: ${tong} ${loaiTien}`,
  ]
  const canHang = req.ngay_can_hang as string | null
  if (canHang) {
    const urg = purchaseUrgency(canHang, getFactoryTodayISO())
    const [y, m, d] = canHang.slice(0, 10).split("-")
    const flag = urg && (urg.level === "qua_han" || urg.level === "gap") ? "🔥 " : ""
    out.push(`${flag}${isGiaCong ? "Cần hoàn thành" : "Cần hàng"}: ${d}/${m}/${y}${urg ? ` (${urg.label})` : ""}`)
  }
  const preview = rows.slice(0, 5).map((r) => {
    const svcTag = kind === "hon_hop" && r.item_id && serviceIds.has(r.item_id) ? " (gia công)" : ""
    return `• ${r.item_name}${svcTag}: ${Number(r.so_luong).toLocaleString("vi-VN")} ${r.unit || ""}`.trim()
  })
  out.push(...preview)
  if (rows.length > 5) out.push(`… và ${rows.length - 5} ${isGiaCong ? "dịch vụ" : "vật tư"} khác`)
  const moi = rows.filter((r) => r.la_vat_tu_moi).length
  const lech = rows.filter((r) => r.lech_gia_pct !== null && Math.abs(Number(r.lech_gia_pct)) > 10).length
  if (moi) out.push(`⚠️ ${moi} ${isGiaCong ? "dịch vụ" : "vật tư"} mới tạo từ đề nghị`)
  if (lech) out.push(`⚠️ ${lech} dòng đơn giá lệch hơn 10% so với giá gợi ý`)
  return { lines: out, kind }
}

/** Tóm tắt báo cáo định mức KTKT (rule 30 GĐ4) cho Telegram/email: mẫu, kỳ, số chỉ tiêu vượt. */
async function buildNormsSummary(reportId: string): Promise<string[]> {
  const supabase = getSupabaseAdmin()
  const { data: r } = await supabase.from("tech_norm_reports").select("template_code, template_name, batch_id").eq("id", reportId).maybeSingle()
  if (!r) return []
  const { data: b } = await supabase.from("tech_norm_report_batches").select("tu_ngay, den_ngay, snapshot").eq("id", r.batch_id).maybeSingle()
  const d = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "")
  const lines = ((b?.snapshot as { lines?: Array<{ diff: number | null; allowed: number }> } | null)?.lines || [])
  const over = lines.filter((l) => l.diff !== null && l.diff > 1e-9 && l.allowed > 0).length
  return [
    `${r.template_code} — ${r.template_name}`,
    ...(b ? [`Kỳ: ${d(b.tu_ngay)} – ${d(b.den_ngay)}`] : []),
    ...(over ? [`⚠️ ${over} chỉ tiêu vượt định mức (có giải trình)`] : []),
  ]
}

/**
 * Tiêu đề cho kênh gửi CHUNG (Telegram nhóm, email nhiều người nhận): nêu đích danh người phải
 * ký thay vì "bạn" — tin vào nhóm chung mà ghi "Đến lượt bạn" thì không ai biết tới lượt ai.
 * Chuông in-app (cá nhân) vẫn dùng `EVENT_TITLE` với chữ "bạn".
 */
function groupTitle(ctx: NotifyContext): string {
  const who = ctx.recipientNames
  if (!who) return EVENT_TITLE[ctx.event]
  if (ctx.event === "ky_buoc") return `Đến lượt ${who} ký hồ sơ`
  if (ctx.event === "tao_yeu_cau") return `Hồ sơ chờ ${who} ký`
  return EVENT_TITLE[ctx.event]
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function signLink(yeuCauId: string): string {
  return `/dashboard/ky/${yeuCauId}`
}

/**
 * Nhóm Telegram riêng theo module. Hiện CỐ Ý để rỗng: tất cả module đều rơi về nhóm mặc định
 * của Bảo trì (`TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID`) theo đúng quyết định vận hành. Muốn tách
 * nhóm riêng cho Chất lượng/Điều xe sau này thì chỉ cần thêm 1 entry vào map này (và 2 biến môi
 * trường tương ứng), không đụng chỗ nào khác.
 */
const TELEGRAM_BY_MODUN: Record<string, { tokenEnv: string; chatEnv: string }> = {
  // Đề nghị mua vật tư → nhóm "Quản lý chi phí" riêng.
  purchase: { tokenEnv: "QL_CHI_PHI_TOKEN", chatEnv: "QL_CHI_PHI_ID" },
}

function resolveTelegram(modun: string): { token?: string; chat?: string } {
  const cfg = TELEGRAM_BY_MODUN[modun]
  if (cfg) return { token: process.env[cfg.tokenEnv], chat: process.env[cfg.chatEnv] }
  return { token: process.env.TELEGRAM_BOT_TOKEN, chat: process.env.TELEGRAM_CHAT_ID }
}

// ── Kênh 1: chuông in-app ────────────────────────────────────────────────────

async function sendInApp(ctx: NotifyContext): Promise<void> {
  if (!ctx.recipients.length) return

  const title = EVENT_TITLE[ctx.event]
  let body = `${ctx.docLabel} — ${ctx.actorName}`
  if (ctx.event === "tao_yeu_cau") body += " vừa gửi ký duyệt"
  else if (ctx.event === "ky_buoc") body += " đã ký xong bước trước"
  else if (ctx.event === "hoan_tat") body += " đã ký, hồ sơ hoàn tất"
  else if (ctx.event === "tra_ve") body += " trả về"
  if (ctx.event === "tra_ve" && ctx.lyDo) body += `\nLý do: ${ctx.lyDo}`

  const rows = ctx.recipients.map((uid) => ({
    factory_id: ctx.factoryId,
    user_id: uid,
    type: EVENT_NOTIF_TYPE[ctx.event],
    doc_id: ctx.yeuCauId,
    doc_type: "yeu_cau_ky",
    title,
    body,
    is_read: false,
    link: signLink(ctx.yeuCauId),
  }))

  const { error } = await getSupabaseAdmin().from("notifications").insert(rows)
  if (error) throw new Error(error.message)
}

// ── Kênh 2: Telegram ─────────────────────────────────────────────────────────

async function sendTelegram(ctx: NotifyContext): Promise<void> {
  const { token, chat } = resolveTelegram(ctx.modun)
  if (!token || !chat) return

  // BẮT BUỘC escape mọi giá trị đến từ DB: parse_mode="HTML" gặp ký tự & < > chưa escape sẽ trả
  // HTTP 400 "can't parse entities" và mất trắng cả tin nhắn, không chỉ hỏng định dạng.
  const lines = [
    `🔔 <b>${escapeHtml(groupTitle(ctx))}</b>`,
    ctx.kindBadge ? `<b>${escapeHtml(ctx.kindBadge)}</b>` : null,
    ``,
    `🏭 ${escapeHtml(ctx.factoryName)}`,
    `📄 ${escapeHtml(ctx.docLabel)}`,
    `👤 ${escapeHtml(ctx.actorName)}`,
    (ctx.event === "tra_ve" || ctx.event === "hoan_tat") && ctx.recipientNames
      ? `📨 Người nhận: ${escapeHtml(ctx.recipientNames)}`
      : null,
    ctx.event === "tra_ve" && ctx.lyDo ? `⚠️ Lý do: ${escapeHtml(ctx.lyDo)}` : null,
    ...(ctx.extraLines?.length ? [``, ...ctx.extraLines.map((l) => escapeHtml(l))] : []),
    ``,
    `<a href="${APP_URL}${signLink(ctx.yeuCauId)}">📎 Mở hồ sơ ký</a>`,
  ].filter((l) => l !== null)

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chat, text: lines.join("\n"), parse_mode: "HTML" }),
  })
  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as { description?: string } | null
    throw new Error(detail?.description || `HTTP ${res.status}`)
  }
}

// ── Kênh 3: Email (Gmail SMTP) ───────────────────────────────────────────────

async function sendEmail(ctx: NotifyContext): Promise<void> {
  const gmailUser = process.env.GMAIL_USER
  const gmailPass = process.env.GMAIL_APP_PASSWORD
  if (!gmailUser || !gmailPass || !ctx.recipients.length) return

  // Tra email theo `profile_id` (KHÔNG theo `maintenance_staff.ten` như api/maintenance/notify —
  // khớp chuỗi tiếng Việt có dấu, sai chính tả là mất email im lặng). Cũng KHÔNG dùng
  // `profiles.auth_email` — đó là email tổng hợp `username@AUTH_EMAIL_DOMAIN`, không phải hòm
  // thư thật (xem src/lib/auth.ts).
  const { data: staffRows } = await getSupabaseAdmin()
    .from("maintenance_staff")
    .select("email, profile_id")
    .in("profile_id", ctx.recipients)

  const emailMap = new Map<string, string>()
  for (const row of (staffRows || []) as { email: string | null; profile_id: string | null }[]) {
    if (row.profile_id && row.email?.includes("@")) emailMap.set(row.profile_id, row.email)
  }

  const toEmails = ctx.recipients.map((uid) => emailMap.get(uid)).filter(Boolean) as string[]
  if (!toEmails.length) {
    // Không phải lỗi hệ thống: người ký chưa được điền email trong Cài đặt → Bảo trì → Nhân sự.
    console.warn(`[signing/notify] ${ctx.event} ${ctx.yeuCauId}: không có hòm thư cho người nhận`)
    return
  }

  const title = groupTitle(ctx)
  const color = EVENT_COLOR[ctx.event]
  const lyDoRow =
    ctx.event === "tra_ve" && ctx.lyDo
      ? `<tr><td style="padding:4px 0;color:#dc2626">Lý do:</td><td style="padding:4px 8px;color:#dc2626;font-weight:600">${escapeHtml(ctx.lyDo)}</td></tr>`
      : ""

  const html = `
<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
  <div style="background:${color};color:#fff;padding:16px 24px;border-radius:8px 8px 0 0">
    <h2 style="margin:0;font-size:18px">${escapeHtml(title)}</h2>
    ${ctx.kindBadge ? `<p style="margin:6px 0 0;display:inline-block;background:rgba(255,255,255,.2);border-radius:999px;padding:2px 10px;font-size:12px;font-weight:bold">${escapeHtml(ctx.kindBadge)}</p>` : ""}
    <p style="margin:4px 0 0;opacity:.9;font-size:13px">${escapeHtml(ctx.factoryName)}</p>
  </div>
  <div style="background:#f8fafc;padding:20px 24px;border:1px solid #e2e8f0;border-top:none">
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <tr><td style="padding:4px 0;color:#64748b;width:150px">Hồ sơ:</td><td style="padding:4px 8px;font-weight:600">${escapeHtml(ctx.docLabel)}</td></tr>
      <tr><td style="padding:4px 0;color:#64748b">Người thực hiện:</td><td style="padding:4px 8px">${escapeHtml(ctx.actorName)}</td></tr>
      ${ctx.recipientNames ? `<tr><td style="padding:4px 0;color:#64748b">Người nhận:</td><td style="padding:4px 8px">${escapeHtml(ctx.recipientNames)}</td></tr>` : ""}
      ${lyDoRow}
    </table>
    ${ctx.extraLines?.length ? `<div style="margin-top:12px;font-size:13px;line-height:1.6;color:#334155">${ctx.extraLines.map((l) => escapeHtml(l)).join("<br>")}</div>` : ""}
  </div>
  <div style="padding:16px 24px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 8px 8px;text-align:center">
    <a href="${APP_URL}${signLink(ctx.yeuCauId)}" style="display:inline-block;background:${color};color:#fff;padding:10px 24px;border-radius:6px;text-decoration:none;font-weight:bold;font-size:14px">
      Mở hồ sơ ký
    </a>
  </div>
</div>`

  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: { user: gmailUser, pass: gmailPass },
  })

  await transporter.sendMail({
    from: `"Ký duyệt điện tử" <${gmailUser}>`,
    to: toEmails.join(", "),
    subject: `[Ký duyệt${ctx.kindSubjectTag ? ` · ${ctx.kindSubjectTag}` : ""}] ${title}: ${ctx.docLabel}`,
    html,
  })
}

// ── Điều phối ────────────────────────────────────────────────────────────────

export async function sendSigningNotifications(plan: SigningNotifyPlan): Promise<void> {
  const supabase = getSupabaseAdmin()

  const { data: yeuCau } = await supabase
    .from("yeu_cau_ky")
    .select("id, factory_id, ma_ho_so, ban_ghi_id, modun, loai_tai_lieu")
    .eq("id", plan.yeuCauId)
    .maybeSingle()
  if (!yeuCau) return

  let resolvedMaHoSo = (yeuCau.ma_ho_so as string | null) ?? null
  if (resolvedMaHoSo && isUuid(resolvedMaHoSo)) {
    const targetId = (yeuCau.ban_ghi_id as string | null) || resolvedMaHoSo
    if (yeuCau.modun === "maintenance" && targetId) {
      const { data: rec } = await supabase
        .from("maintenance_records")
        .select("id, ma_bb, ngay, bo_phan, maintenance_record_lines(ma_tb)")
        .eq("id", targetId)
        .maybeSingle()
      if (rec) {
        const lines = (rec.maintenance_record_lines || []) as { ma_tb?: string | null }[]
        const label = buildMaintenanceDocLabel({
          ma_bb: rec.ma_bb,
          ngay: rec.ngay,
          bo_phan: rec.bo_phan,
          lines,
        })
        if (label) resolvedMaHoSo = label
      }
    } else if (yeuCau.modun === "dispatch" && targetId) {
      const { data: entry } = await supabase
        .from("dispatch_entries")
        .select("id, ngay")
        .eq("id", targetId)
        .maybeSingle()
      if (entry?.ngay) {
        resolvedMaHoSo = formatMaHoSoDisplay(entry.ngay)
      }
    }

    if (resolvedMaHoSo && resolvedMaHoSo !== yeuCau.ma_ho_so) {
      await supabase
        .from("yeu_cau_ky")
        .update({
          ma_ho_so: resolvedMaHoSo,
          ban_ghi_id: targetId,
        })
        .eq("id", yeuCau.id)
    }
  }

  if (resolvedMaHoSo && isUuid(resolvedMaHoSo)) {
    resolvedMaHoSo = null
  }

  // Không tự báo cho chính người vừa thao tác + khử trùng lặp.
  const recipients = [...new Set(plan.recipientUserIds)].filter(
    (id) => !!id && id !== plan.actorUserId,
  )
  if (!recipients.length) return

  const [actorRes, factoryRes, recipientRes] = await Promise.all([
    supabase.from("profiles").select("full_name, username").eq("id", plan.actorUserId).maybeSingle(),
    supabase.from("factories").select("name").eq("id", yeuCau.factory_id).maybeSingle(),
    supabase.from("profiles").select("id, full_name, username").in("id", recipients),
  ])
  const actor = actorRes.data as { full_name?: string | null; username?: string | null } | null
  const recipientNameById = new Map<string, string>()
  for (const p of (recipientRes.data || []) as { id: string; full_name?: string | null; username?: string | null }[]) {
    const name = (p.full_name || p.username || "").trim()
    if (name) recipientNameById.set(p.id, name)
  }
  // Giữ đúng thứ tự người nhận (thứ tự ký) khi ghép tên.
  const recipientNames = recipients.map((id) => recipientNameById.get(id)).filter(Boolean).join(", ")

  const purchaseSummary: PurchaseSummary | null =
    yeuCau.modun === "purchase" && yeuCau.ban_ghi_id
      ? await buildPurchaseSummary(yeuCau.ban_ghi_id as string).catch(() => null)
      : null
  const purchaseKind = purchaseSummary?.kind ? PURCHASE_KIND_BADGE[purchaseSummary.kind] : null
  const normsLines: string[] | null =
    yeuCau.modun === "norms" && yeuCau.ban_ghi_id
      ? await buildNormsSummary(yeuCau.ban_ghi_id as string).catch(() => null)
      : yeuCau.modun === "inventory_report" && yeuCau.ban_ghi_id
        ? await buildInventoryReportSummary(yeuCau.ban_ghi_id as string).catch(() => null)
        : yeuCau.modun === "product" && yeuCau.ban_ghi_id
          ? await buildProductReportSummary(yeuCau.ban_ghi_id as string).catch(() => null)
          : yeuCau.modun === "storage" && yeuCau.loai_tai_lieu === "latex_f14" && yeuCau.ban_ghi_id
            ? await buildLatexF14Summary(yeuCau.ban_ghi_id as string).catch(() => null)
            : null

  const ctx: NotifyContext = {
    event: plan.event,
    yeuCauId: plan.yeuCauId,
    factoryId: yeuCau.factory_id as string,
    modun: yeuCau.modun as string,
    loaiTaiLieu: yeuCau.loai_tai_lieu as string,
    maHoSo: resolvedMaHoSo,
    docLabel: signingDocLabel(
      yeuCau.modun as string,
      yeuCau.loai_tai_lieu as string,
      resolvedMaHoSo,
    ),
    actorName: actor?.full_name || actor?.username || "Người dùng",
    factoryName: ((factoryRes.data as { name?: string } | null)?.name as string) || "Nhà máy",
    recipients,
    recipientNames,
    lyDo: plan.lyDo,
    buoc: plan.buoc,
    extraLines: purchaseSummary?.lines ?? normsLines ?? undefined,
    kindBadge: purchaseKind?.badge ?? null,
    kindSubjectTag: purchaseKind?.tag ?? null,
  }

  // 3 kênh độc lập: lỗi 1 kênh không được chặn 2 kênh còn lại, và không kênh nào được ném ra
  // ngoài — thông báo tuyệt đối không được làm hỏng hành động ký ĐÃ thành công.
  const allowed = await getAllowedChannels(ctx.factoryId, ctx.modun)
  if (!allowed.bell && !allowed.telegram && !allowed.email) return

  const errors: string[] = []
  if (allowed.bell) await sendInApp(ctx).catch((e) => errors.push(`in-app: ${errMsg(e)}`))
  if (allowed.telegram) await sendTelegram(ctx).catch((e) => errors.push(`telegram: ${errMsg(e)}`))
  if (allowed.email) await sendEmail(ctx).catch((e) => errors.push(`email: ${errMsg(e)}`))

  if (errors.length) {
    console.error(`[signing/notify] ${plan.event} ${plan.yeuCauId}: ${errors.join(" | ")}`)
  }
}

/**
 * Thông báo nghiệp vụ NGOÀI vòng ký (vd admin huỷ phiếu đề nghị mua): chuông + Telegram nhóm
 * của module + email người nhận. Cùng kênh/env với thông báo ký, lỗi từng kênh không ném ra.
 */
export async function sendModuleBroadcast(params: {
  modun: string
  factoryId: string
  title: string
  docLabel: string
  actorUserId: string
  recipientUserIds: string[]
  lines: string[]
  link: string
  notifType: string
  docId: string
  docType: string
}): Promise<void> {
  const allowed = await getAllowedChannels(params.factoryId, params.modun)
  if (!allowed.bell && !allowed.telegram && !allowed.email) return

  const supabase = getSupabaseAdmin()
  const recipients = [...new Set(params.recipientUserIds)].filter((id) => !!id && id !== params.actorUserId)
  const [{ data: actor }, { data: factory }] = await Promise.all([
    supabase.from("profiles").select("full_name, username").eq("id", params.actorUserId).maybeSingle(),
    supabase.from("factories").select("name").eq("id", params.factoryId).maybeSingle(),
  ])
  const actorName = (actor?.full_name || actor?.username || "Người dùng") as string
  const factoryName = ((factory?.name as string) || "Nhà máy")
  const errors: string[] = []

  if (allowed.bell && recipients.length) {
    const { error } = await supabase.from("notifications").insert(
      recipients.map((uid) => ({
        factory_id: params.factoryId, user_id: uid, type: params.notifType, doc_id: params.docId,
        doc_type: params.docType, title: params.title, body: `${params.docLabel} — ${actorName}`,
        is_read: false, link: params.link,
      })),
    )
    if (error) errors.push(`in-app: ${error.message}`)
  }

  const { token, chat } = resolveTelegram(params.modun)
  if (allowed.telegram && token && chat) {
    const text = [
      `🔔 <b>${escapeHtml(params.title)}</b>`, ``,
      `🏭 ${escapeHtml(factoryName)}`, `📄 ${escapeHtml(params.docLabel)}`, `👤 ${escapeHtml(actorName)}`,
      ...(params.lines.length ? [``, ...params.lines.map((l) => escapeHtml(l))] : []),
      ``, `<a href="${APP_URL}${params.link}">📎 Mở phiếu</a>`,
    ].join("\n")
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text, parse_mode: "HTML" }),
    }).catch((e) => { errors.push(`telegram: ${errMsg(e)}`); return null })
    if (res && !res.ok) errors.push(`telegram: HTTP ${res.status}`)
  }

  const gmailUser = process.env.GMAIL_USER
  const gmailPass = process.env.GMAIL_APP_PASSWORD
  if (allowed.email && gmailUser && gmailPass && recipients.length) {
    try {
      const { data: staffRows } = await supabase.from("maintenance_staff").select("email, profile_id").in("profile_id", recipients)
      const to = ((staffRows || []) as { email: string | null }[]).map((r) => r.email).filter((e): e is string => !!e && e.includes("@"))
      if (to.length) {
        const html = `
<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
  <div style="background:#dc2626;color:#fff;padding:16px 24px;border-radius:8px 8px 0 0">
    <h2 style="margin:0;font-size:18px">${escapeHtml(params.title)}</h2>
    <p style="margin:4px 0 0;opacity:.9;font-size:13px">${escapeHtml(factoryName)}</p>
  </div>
  <div style="background:#f8fafc;padding:20px 24px;border:1px solid #e2e8f0;border-top:none;font-size:14px;line-height:1.6">
    <b>${escapeHtml(params.docLabel)}</b><br>Người thực hiện: ${escapeHtml(actorName)}<br>
    ${params.lines.map((l) => escapeHtml(l)).join("<br>")}
  </div>
  <div style="padding:16px 24px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 8px 8px;text-align:center">
    <a href="${APP_URL}${params.link}" style="display:inline-block;background:#dc2626;color:#fff;padding:10px 24px;border-radius:6px;text-decoration:none;font-weight:bold">Mở phiếu</a>
  </div>
</div>`
        const transporter = nodemailer.createTransport({ service: "gmail", auth: { user: gmailUser, pass: gmailPass } })
        await transporter.sendMail({
          from: `"Ký duyệt điện tử" <${gmailUser}>`, to: to.join(", "),
          subject: `[${params.title}] ${params.docLabel}`, html,
        })
      }
    } catch (e) {
      errors.push(`email: ${errMsg(e)}`)
    }
  }

  if (errors.length) console.error(`[module-broadcast] ${params.modun} ${params.docId}: ${errors.join(" | ")}`)
}

/** Lên lịch `sendModuleBroadcast` sau khi response đã trả về (cùng cơ chế `after()`). */
export function scheduleModuleBroadcast(params: Parameters<typeof sendModuleBroadcast>[0]): void {
  const task = () => sendModuleBroadcast(params).catch((e) => console.error("[module-broadcast]", errMsg(e)))
  try {
    after(task)
  } catch {
    void task()
  }
}

/**
 * Lên lịch gửi thông báo SAU khi response đã trả về (`after()` map sang `waitUntil` trên Vercel,
 * giữ invocation sống tới khi task xong). Gửi Telegram + SMTP mất 1-3s — không được cộng vào
 * thời gian chờ của người vừa bấm "Ký".
 *
 * `after()` ném lỗi nếu gọi ngoài request scope (vd script/cron sau này) — khi đó chạy inline và
 * nuốt lỗi, vì mất thông báo vẫn tốt hơn làm hỏng một lượt ký đã thành công.
 */
export function scheduleSigningNotify(plan: SigningNotifyPlan | null): void {
  if (!plan) return
  const task = () =>
    sendSigningNotifications(plan).catch((e) => {
      console.error("[signing/notify] lỗi gửi thông báo:", errMsg(e))
    })
  try {
    after(task)
  } catch {
    void task()
  }
}
