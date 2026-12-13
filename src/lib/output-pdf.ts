import jsPDF from "jspdf"
import autoTable from "jspdf-autotable"
import { OUTPUT_MATERIALS, type ProductionRecord } from "@/app/dashboard/output/_components/output-types"
import { PDF_FONT_NAME, addQrImage, ensurePdfFont, safeName } from "@/lib/pdf-qr-shared"
import { drawApprovalStampPdf, linkStampPdf, type ApprovalStamp } from "@/lib/pdf-approval-stamp"

const ORG_LINE_1 = "Nhà máy chế biến"
const ORG_LINE_2 = "Báo cáo sản lượng"
const QR_SIZE = 18
const QR_MARGIN = 12

type PdfWithTable = jsPDF & {
  lastAutoTable?: {
    finalY: number
  }
}

const MATERIAL_COLUMNS = OUTPUT_MATERIALS

function fmtDate(iso: string) {
  if (!iso) return ""
  const [y, m, d] = iso.split("-")
  return `${d}/${m}/${y}`
}

function fmtNum(n: number, decimals = 0) {
  return n.toLocaleString("vi-VN", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
}

function totalFresh(record: ProductionRecord) {
  return (
    Number(record.mn_tuoi ?? 0) +
    Number(record.ct_tuoi ?? 0) +
    Number(record.dct_tuoi ?? 0) +
    Number(record.dkt_tuoi ?? 0) +
    Number(record.dt_tuoi ?? 0)
  )
}

function totalDry(record: ProductionRecord) {
  return (
    Number(record.mn_kho ?? 0) +
    Number(record.ct_kho ?? 0) +
    Number(record.dct_kho ?? 0) +
    Number(record.dkt_kho ?? 0) +
    Number(record.dt_kho ?? 0)
  )
}

function renderHeader(doc: jsPDF, title: string, contextLine?: string) {
  const pageW = doc.internal.pageSize.getWidth()
  doc.setFont(PDF_FONT_NAME, "bold")
  doc.setFontSize(10)
  doc.text(ORG_LINE_1, 14, 12)
  doc.text(ORG_LINE_2, 14, 17)
  doc.setFontSize(15)
  doc.text(title, pageW / 2, 18, { align: "center" })

  if (contextLine) {
    doc.setFont(PDF_FONT_NAME, "normal")
    doc.setFontSize(9)
    doc.text(contextLine, pageW / 2, 24, { align: "center" })
  }
}

function renderFooter(doc: jsPDF) {
  const pageCount = doc.getNumberOfPages()
  const pageH = doc.internal.pageSize.getHeight()
  doc.setFont(PDF_FONT_NAME, "normal")
  doc.setFontSize(8)
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i)
    // Góc TRÁI dưới — góc phải dưới dành cho dấu duyệt.
    doc.text(`Trang ${i}/${pageCount}`, 12, pageH - 8)
  }
}

export type OutputDayPdfParams = {
  ngay: string
  records: ProductionRecord[]
  makerName?: string | null
  /** URL trang chi tiết ngày — in QR góc phải trên trang đầu (rule 29 D2). */
  qrUrl?: string | null
  /** Ngày đã duyệt sản lượng (GĐ8b) ⇒ dấu "✓ Phiếu được duyệt bởi …" góc phải dưới; null ⇒ "BẢN CHƯA DUYỆT". */
  approval?: ApprovalStamp | null
  /** Mã xác thực bản cứng (migration 20261249) ⇒ dấu duyệt mang link xác thực. */
  verifyToken?: string | null
}

// A4 NGANG, cố gắng vừa 1 trang: thử lần lượt từng mức mật độ, mức đầu tiên ra đúng 1 trang được dùng.
const DAY_DENSITY = [
  { font: 7.6, pad: 1.8, sumFont: 9, sumPad: 2.2 },
  { font: 6.9, pad: 1.4, sumFont: 8, sumPad: 1.6 },
  { font: 6.2, pad: 1.05, sumFont: 7.4, sumPad: 1.2 },
  { font: 5.6, pad: 0.8, sumFont: 6.8, sumPad: 1 },
  { font: 5, pad: 0.6, sumFont: 6.2, sumPad: 0.8 },
]
const STAMP_RESERVE = 16

async function buildOutputDayDoc(params: OutputDayPdfParams) {
  let doc: jsPDF | null = null
  for (const density of DAY_DENSITY) {
    doc = await buildOutputDayDocAt(params, density)
    if (doc.getNumberOfPages() === 1) break
  }
  return doc as jsPDF
}

async function buildOutputDayDocAt(params: OutputDayPdfParams, density: (typeof DAY_DENSITY)[number]) {
  const { ngay, records, makerName, qrUrl, approval, verifyToken } = params
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" })
  await ensurePdfFont(doc)

  const totalTuoi = records.reduce((sum, record) => sum + totalFresh(record), 0)
  const totalKho = records.reduce((sum, record) => sum + totalDry(record), 0)
  const doiSet = [
    ...new Set(
      records
        .map((record) => record.doi)
        .filter((d): d is number => typeof d === "number"),
    ),
  ].sort((a, b) => a - b)
  const warnings = records.reduce((sum, record) => sum + record.warn_codes.length, 0)

  renderHeader(
    doc,
    "Báo cáo sản lượng theo ngày",
    `${fmtDate(ngay)} · ${records.length} dòng · Đội ${doiSet.join(", ") || "-"} · KL tươi ${fmtNum(totalTuoi)} kg · KL khô ${fmtNum(totalKho)} kg`,
  )
  if (qrUrl) {
    const pageW = doc.internal.pageSize.getWidth()
    await addQrImage(doc, qrUrl, pageW - QR_MARGIN - QR_SIZE, 5, QR_SIZE)
  }

  autoTable(doc, {
    startY: 28,
    margin: { left: 10, right: 10, bottom: STAMP_RESERVE },
    theme: "grid",
    styles: { font: PDF_FONT_NAME, fontSize: density.sumFont, cellPadding: density.sumPad, textColor: [30, 41, 59] },
    headStyles: { fillColor: [226, 232, 240], textColor: [15, 23, 42], fontStyle: "bold" },
    body: [
      ["Ngày", fmtDate(ngay), "Số dòng", String(records.length), "Cảnh báo", String(warnings)],
      ["Tổng KL tươi", `${fmtNum(totalTuoi)} kg`, "Tổng KL khô", `${fmtNum(totalKho)} kg`, "Người lập", makerName || "-"],
    ],
  })

  const materialHead = MATERIAL_COLUMNS.flatMap((material) => [`${material.label} tươi`, `${material.label} khô`])

  autoTable(doc, {
    startY: ((doc as PdfWithTable).lastAutoTable?.finalY || 45) + 4,
    margin: { left: 10, right: 10, bottom: STAMP_RESERVE },
    theme: "striped",
    styles: { font: PDF_FONT_NAME, fontSize: density.font, cellPadding: density.pad, valign: "middle" },
    headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: "bold" },
    bodyStyles: { textColor: [30, 41, 59] },
    // Xe / Chuyến / Đội / Tài xế + các cột số: rộng theo nội dung, KHÔNG xuống dòng; Ghi chú / Cảnh báo nhận phần còn lại.
    columnStyles: Object.fromEntries(
      Array.from({ length: 4 + MATERIAL_COLUMNS.length * 2 + 2 }, (_, i) => [
        i,
        i < 4 ? { cellWidth: "wrap" as const } : { cellWidth: "wrap" as const, halign: "right" as const },
      ]),
    ),
    head: [[
      "Xe",
      "Chuyến",
      "Đội",
      "Tài xế",
      ...materialHead,
      "Tổng tươi",
      "Tổng khô",
      "Mã nguồn gốc",
      "Cảnh báo",
    ]],
    body: records.map((record) => [
      record.so_xe || "-",
      String(record.chuyen || 1),
      record.doi ? `Đội ${record.doi}` : (record.ma_nguon === "m" || record.doi === 0 ? "Thu mua" : (record.ma_nguon?.toUpperCase() || "-")),
      record.tai_xe || "-",
      ...MATERIAL_COLUMNS.flatMap((material) => [
        fmtNum(Number(record[material.tuoiKey] ?? 0)),
        fmtNum(Number(record[material.khoKey] ?? 0)),
      ]),
      fmtNum(totalFresh(record)),
      fmtNum(totalDry(record)),
      record.ghi_chu || "-",
      record.warn_codes.join(", ") || "-",
    ]),
  })

  // Dấu duyệt (cùng kiểu Điều xe / F09) góc phải dưới TRANG CUỐI.
  doc.setPage(doc.getNumberOfPages())
  const pageW = doc.internal.pageSize.getWidth()
  const pageH = doc.internal.pageSize.getHeight()
  doc.setFont(PDF_FONT_NAME, "normal")
  if (approval) {
    linkStampPdf(doc, drawApprovalStampPdf(doc, approval, pageW - 12, pageH - 10), verifyToken, qrUrl)
  } else {
    doc.setFontSize(8.5)
    doc.setTextColor(148, 163, 184)
    doc.text("BẢN CHƯA DUYỆT", pageW - 12, pageH - 9, { align: "right" })
    doc.setTextColor(0, 0, 0)
  }

  renderFooter(doc)
  return doc
}

export async function buildOutputDayPdfBytes(params: OutputDayPdfParams): Promise<Uint8Array> {
  const doc = await buildOutputDayDoc(params)
  return new Uint8Array(doc.output("arraybuffer"))
}

export function outputDayPdfFileName(ngay: string): string {
  return `san-luong-${safeName(ngay)}.pdf`
}

export async function downloadOutputDayPdf(params: OutputDayPdfParams) {
  const doc = await buildOutputDayDoc(params)
  doc.save(`san-luong-${safeName(params.ngay)}.pdf`)
}
