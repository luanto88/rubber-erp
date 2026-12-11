// Sổ theo dõi hóa chất đánh đông F14 (NMCB-QT01-F14) — PDF A4 ngang (landscape),
// in TRẮNG ĐEN sắc nét (không tô màu nền), header chuẩn mẫu (Tên đầy đủ công ty / NHÀ MÁY CHẾ BIẾN,
// QR 15×15 mm, 2 dòng × 6 cột tổng hợp), bảng 17 cột, chân trang NMCB-QT01-F14,
// khối ký 2 cấp NGƯỜI LẬP | BAN GIÁM ĐỐC trả về `signBoxes`.
import jsPDF from "jspdf"
import autoTable, { type RowInput } from "jspdf-autotable"
import { PDF_FONT_NAME, addQrImage, ensurePdfFont } from "@/lib/pdf-qr-shared"
import {
  SIGNATURE_BLOCK_H,
  drawSignatureBlock,
  rememberSignBoxes,
} from "@/lib/system-report-sign/pdf-block"
import { SYSTEM_REPORTS, type SnapshotSignBoxes } from "@/lib/system-report-sign/registry"
import { nguonGocLabel } from "@/lib/latex/tanks-client"
import {
  F14_DOC_CODE,
  F14_PDF_TITLE,
  f14CutChemHeaders,
  f14PdfFileName,
  formatF14CutChemCell,
  formatIsoDateVN,
  type F14PeriodData,
} from "@/lib/latex/f14-model"

export { f14PdfFileName }

const DEFAULT_COMPANY_NAME = "CÔNG TY TNHH PHÁT TRIỂN CAO SU PHƯỚC HÒA KAMPONG THOM"
const INK: [number, number, number] = [15, 15, 15]
const BORDER: [number, number, number] = [30, 30, 30]

const pad = (n: number) => String(n).padStart(2, "0")

function formatCompanyHeading(factoryName: string | null | undefined): string {
  const raw = String(factoryName || "").trim()
  if (!raw || raw.toLowerCase() === "nhà máy chế biến") return DEFAULT_COMPANY_NAME
  const upper = raw.toUpperCase()
  if (upper.includes("CÔNG TY")) return upper
  return `CÔNG TY TNHH PHÁT TRIỂN CAO SU ${upper}`
}

function formatCreatedAtVN(date: Date): string {
  const d = pad(date.getDate())
  const m = pad(date.getMonth() + 1)
  const y = date.getFullYear()
  const hh = pad(date.getHours())
  const mm = pad(date.getMinutes())
  return `${d}/${m}/${y} ${hh}:${mm}`
}

const fmtNum = (v: number | null | undefined, digits = 2) =>
  v == null || !Number.isFinite(Number(v)) || Math.abs(Number(v)) < 1e-9
    ? ""
    : Number(v).toLocaleString("vi-VN", { maximumFractionDigits: digits })

const fmtNumOrZero = (v: number | null | undefined, digits = 2) =>
  v == null || !Number.isFinite(Number(v))
    ? "0"
    : Number(v).toLocaleString("vi-VN", { maximumFractionDigits: digits })

function boldText(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  size: number,
  align: "left" | "center" | "right" = "left",
) {
  doc.setFont(PDF_FONT_NAME, "normal")
  doc.setFontSize(size)
  doc.setTextColor(...INK)
  doc.setDrawColor(...INK)
  doc.setLineWidth(size * 0.016)
  doc.text(text, x, y, { align, renderingMode: "fillThenStroke" })
  doc.setLineWidth(0.2)
}

export type LatexF14PdfInput = {
  data: F14PeriodData
  qrUrl: string
  creatorName?: string | null
  createdAt?: Date
}

export type LatexF14PdfResult = {
  bytes: Uint8Array
  signBoxes: SnapshotSignBoxes
}

export async function buildLatexF14Pdf({
  data,
  qrUrl,
  creatorName,
  createdAt,
}: LatexF14PdfInput): Promise<LatexF14PdfResult> {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" })
  await ensurePdfFont(doc)
  doc.setFont(PDF_FONT_NAME, "normal")

  const W = 297
  const H = 210
  const M = 8
  const QR_SIZE = 15
  const CONTENT_W = W - M * 2 // 281 mm

  const companyLine = formatCompanyHeading(data.factoryName)

  // ── Header trang 1 đúng mẫu chuẩn (in trắng đen) ──
  doc.setFont(PDF_FONT_NAME, "normal")
  doc.setFontSize(8.2)
  doc.setTextColor(...INK)
  doc.text(companyLine, M, 10)

  const nmcb = "NHÀ MÁY CHẾ BIẾN"
  boldText(doc, nmcb, M, 14.2, 8.4, "left")
  const nmcbW = doc.getTextWidth(nmcb)
  doc.setDrawColor(...INK)
  doc.setLineWidth(0.28)
  doc.line(M, 15.0, M + nmcbW, 15.0)

  // QR 15 × 15 mm góc trên phải
  await addQrImage(doc, qrUrl, W - M - QR_SIZE, 6.0, QR_SIZE)

  // Tiêu đề căn giữa
  boldText(doc, F14_PDF_TITLE, W / 2, 19.6, 11.4, "center")

  // ── Dải tổng hợp 2 dòng × 6 cột text gọn gàng theo mẫu chuẩn (không tô màu) ──
  const sum = data.summary
  const cutLabel =
    sum.cat_mach_mode === "MIXED"
      ? `PR0015/LP152: ${fmtNumOrZero(sum.tong_pr0015_kg, 3)} / ${fmtNumOrZero(sum.tong_lp152_kg, 3)} kg`
      : sum.cat_mach_mode === "PR0015"
        ? `Tổng PR0015: ${fmtNumOrZero(sum.tong_pr0015_kg, 3)} kg`
        : sum.cat_mach_mode === "LP152"
          ? `Tổng LP152: ${fmtNumOrZero(sum.tong_lp152_kg, 3)} kg`
          : "Tổng cắt mạch: 0 kg"

  const filterBits: string[] = []
  if (data.filters.csrList.length) filterBits.push(data.filters.csrList.join(", "))
  if (data.filters.nguonList.length) filterBits.push(data.filters.nguonList.map(nguonGocLabel).join(", "))
  if (data.filters.chungNhanList.length) filterBits.push(data.filters.chungNhanList.join(", "))
  if (data.filters.search) filterBits.push(`"${data.filters.search}"`)

  const y1 = 25.2
  const y2 = 29.2
  doc.setFont(PDF_FONT_NAME, "normal")
  doc.setFontSize(7.6)
  doc.setTextColor(...INK)

  // Cột 1: Từ ngày / Đến ngày
  doc.text(`Từ ngày: ${formatIsoDateVN(data.from)}`, M, y1)
  doc.text(`Đến ngày: ${formatIsoDateVN(data.to)}`, M, y2)

  // Cột 2: Người tạo / Ngày tạo
  const c2 = M + 40
  doc.text(`Người tạo: ${(creatorName || "").trim() || "—"}`, c2, y1)
  doc.text(`Ngày tạo: ${formatCreatedAtVN(createdAt || new Date())}`, c2, y2)

  // Cột 3: Tổng QK / Tổng số hồ
  const c3 = M + 101
  doc.text(`Tổng QK: ${fmtNumOrZero(sum.tong_qk_kg, 0)} kg`, c3, y1)
  doc.text(`Tổng số hồ: ${pad(sum.tong_ho)}`, c3, y2)

  // Cột 4: Tổng cắt mạch (PR0015 / LP152) / Tổng HAS
  const c4 = M + 141
  doc.text(cutLabel, c4, y1)
  doc.text(`Tổng HAS: ${fmtNumOrZero(sum.tong_has_kg, 2)} kg`, c4, y2)

  // Cột 5: Tổng Acid Formic / Tổng DD NH3
  const c5 = M + 194
  doc.text(`Tổng Acid Formic: ${fmtNumOrZero(sum.tong_acid_formic_kg, 2)} kg`, c5, y1)
  doc.text(`Tổng DD NH3: ${fmtNumOrZero(sum.tong_nh3_kg, 2)} kg`, c5, y2)

  // Cột 6: Tổng Metabisunfit (+ bộ lọc nếu có)
  const c6 = M + 240
  doc.text(`Tổng Metabisunfit: ${fmtNumOrZero(sum.tong_meta_kg, 2)} kg`, c6, y1)
  if (filterBits.length > 0) {
    doc.text(`Lọc: ${filterBits.join(" · ")}`, c6, y2, { maxWidth: 41 })
  }

  // ── Bảng 17 cột chi tiết từng hồ — IN TRẮNG ĐEN ──
  const { doseHeader, kgHeader } = f14CutChemHeaders(sum.cat_mach_mode)
  const body: RowInput[] = data.rows.map((r) => [
    formatIsoDateVN(r.ngay),
    r.ma_ho,
    nguonGocLabel(r.nguon_goc),
    r.chung_nhan || "",
    r.loai_csr || "",
    fmtNum(r.quy_kho_kg, 0),
    r.muong_label,
    fmtNum(r.ph_sau, 2),
    fmtNum(r.ph_dd, 2),
    fmtNum(r.do_nhot, 1),
    formatF14CutChemCell(r, sum.cat_mach_mode, "dose"),
    formatF14CutChemCell(r, sum.cat_mach_mode, "kg"),
    fmtNum(r.has_kg, 2),
    fmtNum(r.acid_formic_kg, 2),
    fmtNum(r.nh3_cap_xe_kg, 2),
    fmtNum(r.nh3_do_ho_kg, 2),
    fmtNum(r.meta_kg, 2),
  ])

  const totalCutCell =
    sum.cat_mach_mode === "MIXED"
      ? `PR: ${fmtNumOrZero(sum.tong_pr0015_kg, 3)}\nLP: ${fmtNumOrZero(sum.tong_lp152_kg, 3)}`
      : fmtNumOrZero(sum.tong_cat_mach_kg, 3)

  const totalIdx = body.length
  body.push([
    { content: `TỔNG CỘNG (${sum.tong_ho} hồ)`, colSpan: 5, styles: { halign: "center", fontStyle: "bold" } },
    fmtNumOrZero(sum.tong_qk_kg, 0),
    "",
    "",
    "",
    "",
    "",
    totalCutCell,
    fmtNumOrZero(sum.tong_has_kg, 2),
    fmtNumOrZero(sum.tong_acid_formic_kg, 2),
    fmtNumOrZero(sum.tong_nh3_cap_xe_kg, 2),
    fmtNumOrZero(sum.tong_nh3_do_ho_kg, 2),
    fmtNumOrZero(sum.tong_meta_kg, 2),
  ])

  autoTable(doc, {
    startY: 32.5,
    margin: { left: M, right: M, top: 10, bottom: 13 },
    theme: "grid",
    showHead: "everyPage",
    rowPageBreak: "avoid",
    styles: {
      font: PDF_FONT_NAME,
      fontSize: 6.9,
      cellPadding: 0.9,
      fillColor: [255, 255, 255],
      textColor: INK,
      lineColor: BORDER,
      lineWidth: 0.16,
      valign: "middle",
      overflow: "linebreak",
    },
    headStyles: {
      font: PDF_FONT_NAME,
      fillColor: [255, 255, 255],
      textColor: INK,
      fontStyle: "bold",
      fontSize: 6.8,
      halign: "center",
      valign: "middle",
      cellPadding: 1.0,
      lineColor: BORDER,
      lineWidth: 0.22,
    },
    head: [[
      "Ngày",
      "Hồ",
      "Nguồn gốc",
      "Chứng\nnhận",
      "Loại\nCSR",
      "Quy khô\n(kg)",
      "Mương",
      "pH\nsau",
      "pH\nđđ",
      "Độ\nnhớt",
      doseHeader.replace(" (", "\n("),
      kgHeader.replace(" (", "\n("),
      "HAS\n(kg)",
      "Acid formic\n(kg)",
      "DD NH3 10%\ncấp xe (kg)",
      "DD NH3 10%\nđổ hồ (kg)",
      "Metabisunfit\n(kg)",
    ]],
    body,
    // Tổng 17 cột = 281 mm (A4 ngang 297 - 2×8)
    columnStyles: {
      0: { cellWidth: 15, halign: "center" },
      1: { cellWidth: 11, halign: "center", fontStyle: "bold" },
      2: { cellWidth: 18, halign: "left" },
      3: { cellWidth: 15, halign: "center" },
      4: { cellWidth: 13, halign: "center" },
      5: { cellWidth: 16, halign: "right" },
      6: { cellWidth: 20, halign: "center" },
      7: { cellWidth: 12, halign: "right" },
      8: { cellWidth: 12, halign: "right" },
      9: { cellWidth: 12, halign: "right" },
      10: { cellWidth: 20, halign: "right" },
      11: { cellWidth: 21, halign: "right" },
      12: { cellWidth: 16, halign: "right" },
      13: { cellWidth: 19, halign: "right" },
      14: { cellWidth: 21, halign: "right" },
      15: { cellWidth: 21, halign: "right" },
      16: { cellWidth: 19, halign: "right" },
    },
    didParseCell(hook) {
      if (hook.section === "body" && hook.row.index === totalIdx) {
        hook.cell.styles.fillColor = [255, 255, 255]
        hook.cell.styles.fontStyle = "bold"
        hook.cell.styles.lineWidth = 0.22
      }
    },
  })

  // ── Khối ký 2 cấp cuối trang cuối: NGƯỜI LẬP | BAN GIÁM ĐỐC ──
  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 55
  let signY = finalY + 6
  if (signY + SIGNATURE_BLOCK_H > H - 12) {
    doc.addPage("a4", "landscape")
    signY = 16
  }
  const signBoxes = drawSignatureBlock(doc, SYSTEM_REPORTS.latex_f14.roles, {
    y: signY,
    left: M,
    width: CONTENT_W,
  })
  rememberSignBoxes(doc, signBoxes)

  // ── Chân trang mọi trang: NMCB-QT01-F14 + số trang ──
  const totalPages = doc.getNumberOfPages()
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p)
    doc.setFont(PDF_FONT_NAME, "normal")
    doc.setFontSize(7.4)
    doc.setTextColor(70, 70, 70)
    doc.text(`${F14_DOC_CODE}  ·  Sổ theo dõi hóa chất đánh đông`, M, H - 5)
    doc.text(`Trang ${p} / ${totalPages}`, W - M, H - 5, { align: "right" })
    doc.setTextColor(...INK)
  }

  return {
    bytes: new Uint8Array(doc.output("arraybuffer")),
    signBoxes,
  }
}
