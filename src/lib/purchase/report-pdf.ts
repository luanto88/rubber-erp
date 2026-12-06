// Tổng hợp đề nghị mua / gia công vật tư — PDF A4 NGANG bám mẫu `cung_cap_dl/Tổng hợp báo cáo đề nghị mua vật tư.pdf`:
// góc trái 3 dòng (dòng 3 đậm, gạch chân), quốc hiệu phải (dòng 2 gạch chân) + địa danh ngày, tiêu đề giữa, 2 cột
// Từ / Đến ngày ↔ Người lập / Ngày lập, bảng 14 cột + dòng Tổng theo loại tiền + Tổng quy USD, số trang. Không QR.
// jsPDF + autoTable, font NotoSans regular ("đậm" = tô + viền mảnh). Rule 28.

import jsPDF from "jspdf"
import autoTable, { type CellHookData, type RowInput } from "jspdf-autotable"
import { ensurePdfFont, PDF_FONT_NAME } from "@/lib/pdf-qr-shared"
import { COMPANY_HEADING_LINE_1, COMPANY_HEADING_LINE_2, COMPANY_HEADING_LINE_3 } from "@/lib/pdf-company-heading"
import { formatMoney, formatQty, PURCHASE_REQUEST_KIND_LABEL } from "./types"
import { fmtStatsDate, ratesNote, type PurchaseStatsRow, type PurchaseStatsSummary } from "./stats"

const INK: [number, number, number] = [15, 23, 42]
const HEAD_FILL: [number, number, number] = [241, 245, 249]
const TOTAL_FILL: [number, number, number] = [248, 250, 252]
const M = 10

export type PurchaseReportInput = {
  rows: PurchaseStatsRow[]
  summary: PurchaseStatsSummary
  rates: Record<string, number>
  from: string | null
  to: string | null
  nguoiLap: string
  ngayLap: string
  /** Dòng lọc phụ: "Bộ phận: …", "Loại phiếu: …" (chỉ khi đang lọc). */
  extraFilters: string[]
  /** 20261243 — đang xem nhiều nguồn chi ⇒ thêm cột "Nguồn chi" + dòng tổng theo nguồn. */
  showNguon?: boolean
}

function boldAt(doc: jsPDF, s: string, x: number, y: number, size: number, align: "left" | "center" | "right" = "left") {
  doc.setFont(PDF_FONT_NAME, "normal")
  doc.setFontSize(size)
  doc.setLineWidth(size * 0.016)
  doc.setDrawColor(...INK)
  doc.setTextColor(...INK)
  doc.text(s, x, y, { align, renderingMode: "fillThenStroke" })
}

function underline(doc: jsPDF, text: string, x: number, y: number, size: number, align: "left" | "center") {
  doc.setFontSize(size)
  const w = doc.getTextWidth(text)
  const x0 = align === "center" ? x - w / 2 : x
  doc.setLineWidth(0.25)
  doc.setDrawColor(...INK)
  doc.line(x0, y + 0.9, x0 + w, y + 0.9)
}

export async function buildPurchaseReportPdf(input: PurchaseReportInput): Promise<Uint8Array> {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" })
  doc.setDisplayMode("fullwidth", "continuous")
  await ensurePdfFont(doc)
  const W = 297
  const H = 210

  // ── Đầu trang ─────────────────────────────────────────────────────────
  doc.setTextColor(...INK)
  const lx = M + 8
  doc.setFont(PDF_FONT_NAME, "normal")
  doc.setFontSize(8.5)
  doc.text(COMPANY_HEADING_LINE_1, lx, M + 2)
  doc.text(COMPANY_HEADING_LINE_2, lx, M + 5.6)
  boldAt(doc, COMPANY_HEADING_LINE_3, lx, M + 9.4, 8.5)
  underline(doc, COMPANY_HEADING_LINE_3, lx, M + 9.4, 8.5, "left")

  const rx = W - M - 45
  boldAt(doc, "VƯƠNG QUỐC CAMPUCHIA", rx, M + 2, 8.5, "center")
  boldAt(doc, "Dân tộc - Tôn giáo - Quốc Vương", rx, M + 5.6, 8.5, "center")
  underline(doc, "Dân tộc - Tôn giáo - Quốc Vương", rx, M + 5.6, 8.5, "center")
  const [yy, mm, dd] = input.ngayLap.split("-")
  doc.setFont(PDF_FONT_NAME, "normal")
  doc.setFontSize(8.5)
  doc.text(`Kampong Thom, ngày ${dd} tháng ${mm} năm ${yy}`, rx, M + 10.6, { align: "center" })

  boldAt(doc, "TỔNG HỢP ĐỀ NGHỊ MUA/GIA CÔNG VẬT TƯ", W / 2, M + 20, 12, "center")

  // ── 2 cột thông tin ───────────────────────────────────────────────────
  doc.setFont(PDF_FONT_NAME, "normal")
  doc.setFontSize(8.5)
  let iy = M + 27
  const leftLines = [
    `Từ ngày: ${input.from ? fmtStatsDate(input.from) : "(đầu dữ liệu)"}`,
    `Đến ngày: ${input.to ? fmtStatsDate(input.to) : "(hiện tại)"}`,
    ...input.extraFilters,
  ]
  const rightLines = [`Người lập: ${input.nguoiLap || ""}`, `Ngày lập: ${fmtStatsDate(input.ngayLap)}`]
  const infoRows = Math.max(leftLines.length, rightLines.length)
  for (let i = 0; i < infoRows; i++) {
    if (leftLines[i]) doc.text(leftLines[i], lx, iy)
    if (rightLines[i]) doc.text(rightLines[i], 192, iy)
    iy += 4.2
  }

  // ── Bảng 14 cột ───────────────────────────────────────────────────────
  const sn = !!input.showNguon
  const off = sn ? 1 : 0
  const head: RowInput[] = [[
    "STT", "Số đề nghị", "Ngày lập", "Ngày duyệt", "Loại phiếu", ...(sn ? ["Nguồn chi"] : []), "Bộ phận", "Vật tư", "ĐVT", "SL",
    "Đơn giá", "Thành tiền", "Đã mua", "Số biên bản", "Ghi chú",
  ]]
  const body: RowInput[] = input.rows.map((r, i) => [
    String(i + 1),
    `${String(r.so).padStart(2, "0")}/ĐNMVT${r.nguonChi && r.nguonChi !== "NMCB" ? `-${r.nguonChi}` : ""}${r.lapBu ? "\n(Lập bù)" : ""}`,
    fmtStatsDate(r.ngay),
    fmtStatsDate(r.ngayDuyet),
    PURCHASE_REQUEST_KIND_LABEL[r.kind],
    ...(sn ? [r.nguonChi] : []),
    r.boPhan || "",
    r.itemCode ? `${r.itemName}\n${r.itemCode}` : r.itemName,
    r.unit || "",
    formatQty(r.soLuong),
    `${formatMoney(r.donGia, r.loaiTien)} ${r.loaiTien}`,
    `${formatMoney(r.thanhTien, r.loaiTien)} ${r.loaiTien}`,
    formatQty(r.daMua),
    r.bienBan.map((b) => b.ma).join(", "),
    r.ghiChu || "",
  ])
  const totalStart = body.length
  for (const t of input.summary.totalsByCurrency) {
    body.push([
      { content: `Tổng (${t.loaiTien})`, colSpan: 10 + off, styles: { halign: "right" } },
      `${formatMoney(t.thanhTien, t.loaiTien)} ${t.loaiTien}`,
      { content: `Thực chi: ${formatMoney(t.thucChi, t.loaiTien)} ${t.loaiTien}`, colSpan: 3 },
    ])
  }
  if (sn) {
    for (const n of input.summary.byNguon) {
      body.push([
        { content: `Tổng nguồn ${n.nguonChi} (quy USD)`, colSpan: 10 + off, styles: { halign: "right" } },
        `${formatMoney(n.usd, "USD")} USD`,
        { content: `Thực chi ${formatMoney(n.thucChiUsd, "USD")} USD · ${n.requests} phiếu`, colSpan: 3 },
      ])
    }
  }
  body.push([
    { content: "Tổng quy đổi (USD)", colSpan: 10 + off, styles: { halign: "right" } },
    `${formatMoney(input.summary.totalUsd, "USD")} USD`,
    { content: ratesNote(input.rates), colSpan: 3 },
  ])
  // Bề rộng theo tỷ lệ cột của mẫu giấy, tổng = W − 2M = 277 mm.
  const widths = sn
    ? [9, 23, 15, 15, 15, 13, 15, 40, 10, 12, 21, 24, 13, 24, 28]
    : [9, 21, 16, 16, 16, 17, 46, 11, 13, 22, 25, 14, 25, 26]
  const colStyles: Record<number, { halign?: "left" | "right" | "center"; cellWidth?: number }> = {}
  widths.forEach((w, i) => { colStyles[i] = { cellWidth: w } })
  ;[0, 2, 3, 7 + off].forEach((i) => { colStyles[i].halign = "center" })
  ;[8 + off, 9 + off, 10 + off, 11 + off].forEach((i) => { colStyles[i].halign = "right" })

  autoTable(doc, {
    startY: iy + 1,
    margin: { left: M, right: M, top: M + 4, bottom: M + 4 },
    head,
    body,
    theme: "grid",
    showHead: "everyPage",
    rowPageBreak: "avoid",
    styles: { font: PDF_FONT_NAME, fontStyle: "normal", fontSize: 7, cellPadding: { top: 0.6, bottom: 0.6, left: 0.9, right: 0.9 }, textColor: INK, lineColor: [100, 116, 139], lineWidth: 0.15, valign: "middle" },
    headStyles: { fillColor: HEAD_FILL, textColor: INK, fontStyle: "normal", halign: "center", fontSize: 7.4 },
    columnStyles: colStyles,
    didParseCell: (h: CellHookData) => {
      if (h.section === "body" && h.row.index >= totalStart) h.cell.styles.fillColor = TOTAL_FILL
    },
  })

  // ── Số trang ──────────────────────────────────────────────────────────
  const pages = doc.getNumberOfPages()
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p)
    doc.setFont(PDF_FONT_NAME, "normal")
    doc.setFontSize(7)
    doc.setTextColor(100, 116, 139)
    doc.text(`Trang ${p}/${pages}`, W - M, H - 5, { align: "right" })
  }
  return new Uint8Array(doc.output("arraybuffer"))
}
