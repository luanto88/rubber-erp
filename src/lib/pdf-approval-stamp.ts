// Dấu duyệt góc PHẢI cuối trang cuối (GĐ3 L4) — cùng kiểu tag "✓ Văn bản được ký dd/mm/yyyy hh:mm:ss" của Văn bản
// nội bộ: 1 dòng, tick xanh vẽ bằng 2 nét (KHÔNG dùng ký tự ✓ — font thiếu glyph) + chữ xám mờ.
// Nội dung: "Phiếu được duyệt bởi {Tên} dd/mm/yyyy hh:mm:ss" (giờ nhà máy). Dùng cho F09 (jsPDF) và F01/F02 (Canvas).

import type jsPDF from "jspdf"
import { formatFactoryDateTimeVN } from "@/lib/date-utils"
import { EQUIPMENT_QR_DEFAULT_ORIGIN } from "@/lib/equipment-qr"

/** Trang xác thực CÔNG KHAI của bản cứng có dấu bảo chứng (F09, F01/F02) — mã lưu ở cột `verify_token` (migration 20261247). */
export function buildSnapshotVerifyUrl(verifyToken: string): string {
  const origin = (process.env.NEXT_PUBLIC_APP_URL || EQUIPMENT_QR_DEFAULT_ORIGIN).replace(/\/+$/, "")
  return `${origin}/xac-thuc-ban-cung/${verifyToken}`
}

export type ApprovalStamp = { ten: string; luc: string }

/** Nhãn mặc định. F09 dùng "Phiếu được xác nhận nhập kho bởi", F01/F02 "Phiếu đã được duyệt bởi" (2026-12-06). */
export const APPROVAL_STAMP_DEFAULT_LABEL = "Phiếu được duyệt bởi"

/** Khung bao của dấu (đơn vị của nơi vẽ) — để đặt link "bảo chứng" đè lên dấu. */
export type ApprovalStampBox = { x: number; y: number; w: number; h: number }

// Đồng bộ màu với TICK_COLOR / DATE_TEXT_COLOR của src/lib/signing/stamp-pdf.ts (rgb 0.06,0.6,0.35 / 0.45 xám).
const TICK_RGB: [number, number, number] = [15, 153, 89]
const TEXT_RGB: [number, number, number] = [115, 115, 115]
const TICK_HEX = "#0f9959"
const TEXT_HEX = "#737373"

export function approvalStampText(stamp: ApprovalStamp, label: string = APPROVAL_STAMP_DEFAULT_LABEL): string {
  const d = new Date(stamp.luc)
  const when = Number.isNaN(d.getTime()) ? "" : formatFactoryDateTimeVN(d)
  return `${label} ${stamp.ten} ${when}`.trim()
}

/** jsPDF (mm). Canh phải tại `rightX`, tâm dòng tại `centerY`. Font hiện hành phải có dấu tiếng Việt. */
export function drawApprovalStampPdf(
  doc: jsPDF,
  stamp: ApprovalStamp,
  rightX: number,
  centerY: number,
  label?: string,
): ApprovalStampBox {
  const text = approvalStampText(stamp, label)
  doc.setFontSize(8.5)
  const textW = doc.getTextWidth(text)
  const tick = 3.4
  const gap = tick * 0.35
  const startX = rightX - textW - gap - tick
  const y0 = centerY - tick / 2
  doc.setDrawColor(...TICK_RGB)
  doc.setLineWidth(Math.max(0.35, tick * 0.12))
  // Toạ độ jsPDF gốc trên-trái ⇒ lật trục y so với drawTick của pdf-lib.
  doc.line(startX + tick * 0.16, y0 + tick * 0.48, startX + tick * 0.42, y0 + tick * 0.76)
  doc.line(startX + tick * 0.42, y0 + tick * 0.76, startX + tick * 0.86, y0 + tick * 0.22)
  doc.setTextColor(...TEXT_RGB)
  doc.text(text, startX + tick + gap, centerY + 1.1)
  doc.setTextColor(0, 0, 0)
  doc.setDrawColor(0, 0, 0)
  return { x: startX, y: centerY - tick / 2 - 0.6, w: rightX - startX, h: tick + 1.2 }
}

/** Canvas 2D (px CSS). Canh phải tại `rightX`, tâm dòng tại `centerY`. */
export function drawApprovalStampCanvas(
  ctx: CanvasRenderingContext2D,
  stamp: ApprovalStamp,
  rightX: number,
  centerY: number,
  fontFamily: string,
  label?: string,
): ApprovalStampBox {
  const text = approvalStampText(stamp, label)
  ctx.save()
  ctx.font = `12px ${fontFamily}`
  ctx.textBaseline = "middle"
  ctx.textAlign = "left"
  const textW = ctx.measureText(text).width
  const tick = 14
  const gap = tick * 0.35
  const startX = rightX - textW - gap - tick
  const y0 = centerY - tick / 2
  ctx.strokeStyle = TICK_HEX
  ctx.lineWidth = Math.max(1.5, tick * 0.14)
  ctx.lineCap = "round"
  ctx.beginPath()
  ctx.moveTo(startX + tick * 0.16, y0 + tick * 0.48)
  ctx.lineTo(startX + tick * 0.42, y0 + tick * 0.76)
  ctx.lineTo(startX + tick * 0.86, y0 + tick * 0.22)
  ctx.stroke()
  ctx.fillStyle = TEXT_HEX
  ctx.fillText(text, startX + tick + gap, centerY)
  ctx.restore()
  return { x: startX, y: centerY - tick / 2 - 2, w: rightX - startX, h: tick + 4 }
}

// ─── Dấu theo SỰ KIỆN (2026-12-07): 🖊 "X đã ghi sổ vào lúc …" / ✓ "Y đã duyệt vào lúc …" ─────────────────────
// Dùng cho phiếu kho (ghi sổ + duyệt) và các phiếu có bản cứng mới (migration 20261249). Icon vẽ bằng nét — không glyph.

export type StampEventKind = "ghi_so" | "duyet" | "duyet_tiep_nhan" | "chot_can_doi"
export type StampEvent = { kind: StampEventKind; ten: string; luc: string }

const PEN_RGB: [number, number, number] = [37, 99, 235]

/** dd/mm/yy hh:mm:ss theo giờ nhà máy. */
export function formatStampShortDateTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(d)
  const p = (t: string) => parts.find((x) => x.type === t)?.value || ""
  return `${p("day")}/${p("month")}/${p("year")} ${p("hour") === "24" ? "00" : p("hour")}:${p("minute")}:${p("second")}`
}

export function stampEventText(ev: StampEvent): string {
  const verb =
    ev.kind === "ghi_so"
      ? "đã ghi sổ vào lúc"
      : ev.kind === "duyet_tiep_nhan"
        ? "đã duyệt tiếp nhận vào lúc"
        : ev.kind === "chot_can_doi"
          ? "đã chốt cân đối vào lúc"
          : "đã duyệt vào lúc"
  return `${ev.ten} ${verb} ${formatStampShortDateTime(ev.luc)}`.trim()
}

function drawPenIcon(doc: jsPDF, x: number, y0: number, s: number) {
  doc.setDrawColor(...PEN_RGB)
  doc.setLineWidth(Math.max(0.45, s * 0.2))
  doc.line(x + s * 0.28, y0 + s * 0.72, x + s * 0.86, y0 + s * 0.14)
  doc.setLineWidth(Math.max(0.25, s * 0.08))
  // ngòi bút
  doc.line(x + s * 0.28, y0 + s * 0.72, x + s * 0.12, y0 + s * 0.88)
  // gạch chân chữ ký
  doc.line(x + s * 0.06, y0 + s * 0.97, x + s * 0.62, y0 + s * 0.97)
}

function drawTickIcon(doc: jsPDF, x: number, y0: number, s: number) {
  doc.setDrawColor(...TICK_RGB)
  doc.setLineWidth(Math.max(0.35, s * 0.12))
  doc.line(x + s * 0.16, y0 + s * 0.48, x + s * 0.42, y0 + s * 0.76)
  doc.line(x + s * 0.42, y0 + s * 0.76, x + s * 0.86, y0 + s * 0.22)
}

/**
 * jsPDF (mm). Vẽ 1 dấu sự kiện, canh `align` quanh `anchorX`, tâm dòng `centerY`.
 * `maxWidth` ⇒ tự thu chữ (tối thiểu 5 pt) cho vừa. Trả khung bao để đặt link xác thực.
 */
export function drawStampEventPdf(
  doc: jsPDF,
  ev: StampEvent,
  anchorX: number,
  centerY: number,
  opts: { align?: "left" | "center" | "right"; maxWidth?: number; fontSize?: number } = {},
): ApprovalStampBox {
  const text = stampEventText(ev)
  let size = opts.fontSize ?? 8
  doc.setFontSize(size)
  const iconFor = (fs: number) => fs * 0.42
  const widthAt = (fs: number) => {
    doc.setFontSize(fs)
    const ic = iconFor(fs)
    return ic + ic * 0.35 + doc.getTextWidth(text)
  }
  if (opts.maxWidth) {
    while (size > 5 && widthAt(size) > opts.maxWidth) size -= 0.25
  }
  const totalW = widthAt(size)
  const icon = iconFor(size)
  const gap = icon * 0.35
  const startX = opts.align === "left" ? anchorX : opts.align === "center" ? anchorX - totalW / 2 : anchorX - totalW
  const y0 = centerY - icon / 2
  if (ev.kind === "ghi_so") drawPenIcon(doc, startX, y0, icon)
  else drawTickIcon(doc, startX, y0, icon)
  doc.setTextColor(...TEXT_RGB)
  doc.setFontSize(size)
  doc.text(text, startX + icon + gap, centerY + size * 0.12)
  doc.setTextColor(0, 0, 0)
  doc.setDrawColor(0, 0, 0)
  return { x: startX, y: centerY - icon / 2 - 0.6, w: totalW, h: icon + 1.2 }
}

/**
 * Gắn link lên khung dấu: có mã bản cứng ⇒ trang xác thực công khai; chưa có (chưa duyệt / chưa bật bản cứng) ⇒
 * `fallbackUrl` (trang chi tiết phiếu trong app). Không có cả hai ⇒ không gắn.
 */
export function linkStampPdf(
  doc: jsPDF,
  box: ApprovalStampBox,
  verifyToken: string | null | undefined,
  fallbackUrl?: string | null,
) {
  const url = verifyToken ? buildSnapshotVerifyUrl(verifyToken) : fallbackUrl || null
  if (!url) return
  doc.link(box.x, box.y, box.w, box.h, { url })
}

/** URL tuyệt đối tới 1 trang trong app (domain production như QR — mở được cả từ file PDF đã tải về). */
export function appAbsoluteUrl(path: string): string {
  const origin = (process.env.NEXT_PUBLIC_APP_URL || EQUIPMENT_QR_DEFAULT_ORIGIN).replace(/\/+$/, "")
  return `${origin}${path.startsWith("/") ? path : `/${path}`}`
}
