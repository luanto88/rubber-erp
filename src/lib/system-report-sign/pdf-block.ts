// Khối ký cuối phiếu cho phiếu hệ thống (jsPDF, mm) — 2026-12-06. Chép cách làm của
// src/lib/inventory-daily-report/pdf.ts (khối ký): N cột đều, tiêu đề vai trò, khoảng ký, dòng tên.
import type jsPDF from "jspdf"
import { PDF_FONT_NAME } from "@/lib/pdf-qr-shared"
import type { RoleBoxes, SnapshotSignBoxes, SystemSignRole, SystemSignRoleKey } from "./registry"

/** Chiều cao khối ký (mm). Builder cộng vào phép thử "vừa trang". */
export const SIGNATURE_BLOCK_H = 26

/**
 * Vẽ khối ký tại `y` (mm, gốc trên-trái) trên TRANG HIỆN TẠI của doc, chia đều `width` cho các vai trò.
 * Trả toạ độ khung chữ ký + khung tên theo vai trò (trang = trang hiện tại).
 */
export function drawSignatureBlock(
  doc: jsPDF,
  roles: SystemSignRole[],
  opts: { y: number; left: number; width: number },
): SnapshotSignBoxes {
  const page = doc.getCurrentPageInfo().pageNumber
  const pageH = doc.internal.pageSize.getHeight()
  const n = Math.max(1, roles.length)
  const colW = opts.width / n
  const boxW = Math.min(80, colW - 6)
  const out: Partial<Record<SystemSignRoleKey, RoleBoxes>> = {}
  roles.forEach((role, i) => {
    const cx = opts.left + colW * i + colW / 2
    doc.setFont(PDF_FONT_NAME, "normal")
    doc.setFontSize(9.5)
    doc.setTextColor(15, 23, 42)
    doc.setDrawColor(15, 23, 42)
    doc.setLineWidth(9.5 * 0.016)
    doc.text(role.nhan, cx, opts.y + 3, { align: "center", renderingMode: "fillThenStroke" })
    doc.setFontSize(7.5)
    doc.setTextColor(100, 116, 139)
    doc.text("(Ký, ghi rõ họ tên)", cx, opts.y + 6.4, { align: "center" })
    doc.setTextColor(0, 0, 0)
    const headBottom = opts.y + 6.4
    const nameY = opts.y + SIGNATURE_BLOCK_H - 1
    const boxX = cx - boxW / 2
    out[role.key] = {
      page,
      chuKyBox: { x: boxX, y: headBottom + 1.2, w: boxW, h: nameY - headBottom - 5.5 },
      tenBox: { x: boxX, y: nameY - 3.5, w: boxW, h: 5.5 },
    }
  })
  doc.setLineWidth(0.2)
  return { pageHeightMm: pageH, roles: out }
}

// Builder giữ nguyên kiểu trả về (jsPDF); toạ độ khối ký gắn kèm doc qua WeakMap để nơi lưu bản cứng đọc ra.
const SIGN_BOXES = new WeakMap<object, SnapshotSignBoxes>()

export function rememberSignBoxes(doc: jsPDF, boxes: SnapshotSignBoxes) {
  SIGN_BOXES.set(doc, boxes)
}

export function signBoxesOf(doc: unknown): SnapshotSignBoxes | null {
  return doc && typeof doc === "object" ? SIGN_BOXES.get(doc) ?? null : null
}
