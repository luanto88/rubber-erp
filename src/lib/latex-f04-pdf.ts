// Phiếu Tính toán - Ghi nhận số liệu tiếp nhận, đánh đông F04 (NMCB-QT01-F04) — A4 ngang (landscape),
// header gọn ở trang 1, QR 15×15 mm, bảng từng hồ nền trắng viền đen mảnh theo mẫu chuẩn, nối liền dọc nhiều hồ
// + bảng Cân đối thành phẩm + dấu bảo chứng 2 lần duyệt.
import jsPDF from "jspdf"
import autoTable, { type CellDef, type RowInput } from "jspdf-autotable"
import { PDF_FONT_NAME, addQrImage, ensurePdfFont } from "@/lib/pdf-qr-shared"
import { buildSnapshotVerifyUrl, drawApprovalStampPdf, type ApprovalStamp } from "@/lib/pdf-approval-stamp"
import { nguonGocLabel } from "@/lib/latex/tanks-client"
import {
  F04_DOC_CODE,
  f04CodeForDay,
  f04PdfFileName,
  formatF04TruckOrigin,
  isCvCsr,
  type F04DayData,
  type F04TankData,
} from "@/lib/latex/f04-model"

export { f04PdfFileName }

const DEFAULT_COMPANY_NAME = "CÔNG TY TNHH PHÁT TRIỂN CAO SU PHƯỚC HÒA KAMPONG THOM"
const INK: [number, number, number] = [15, 23, 42]
const BORDER: [number, number, number] = [25, 25, 25]

function formatCompanyHeading(factoryName: string | null | undefined): string {
  const raw = String(factoryName || "").trim()
  if (!raw || raw.toLowerCase() === "nhà máy chế biến") return DEFAULT_COMPANY_NAME
  const upper = raw.toUpperCase()
  if (upper.includes("CÔNG TY")) return upper
  return `CÔNG TY TNHH PHÁT TRIỂN CAO SU ${upper}`
}

const pad = (n: number) => String(n).padStart(2, "0")
const fmtDate = (iso: string | null | undefined) => {
  const v = String(iso || "").slice(0, 10)
  if (!v) return ""
  const [y, m, d] = v.split("-")
  return `${d}/${m}/${y}`
}
const fmtClock = (iso: string | null | undefined) => {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const fmtNum = (v: number | null | undefined, digits = 2) =>
  v == null || !Number.isFinite(Number(v))
    ? ""
    : Number(v).toLocaleString("vi-VN", { maximumFractionDigits: digits })
const fmtNumFixed = (v: number | null | undefined, digits = 2) =>
  v == null || !Number.isFinite(Number(v))
    ? ""
    : Number(v).toLocaleString("vi-VN", { minimumFractionDigits: digits, maximumFractionDigits: digits })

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

export type LatexF04PdfInput = {
  data: F04DayData
  qrUrl: string
  stamps?: {
    tiepNhan?: ApprovalStamp | null
    canDoi?: ApprovalStamp | null
  }
  verifyToken?: string | null
}

function buildDryingHeaderText(tank: F04TankData): string {
  const drySec = tank.thoi_gian_say_phut != null ? Math.round(tank.thoi_gian_say_phut * 60) : null
  const parts = [
    tank.nhiet_do_dau_1 != null ? `T1: ${fmtNum(tank.nhiet_do_dau_1, 0)}` : "",
    tank.nhiet_do_dau_2 != null ? `T2: ${fmtNum(tank.nhiet_do_dau_2, 0)}` : "",
    drySec != null ? `t: ${drySec}s` : "",
  ].filter(Boolean)
  return parts.length > 0 ? `Chế độ sấy:  ${parts.join("   ")}` : "Chế độ sấy:"
}

function buildTankBody(tank: F04TankData): { body: RowInput[]; totalRowIndex: number } {
  const cv = isCvCsr(tank.csr_du_kien)
  const bySlot = new Map(tank.chemicals.map((c) => [c.slot_code, c]))
  const acid = bySlot.get("acid_formic")
  const nh3 = bySlot.get("nh3_10")
  const meta = bySlot.get("meta_10")
  const has = bySlot.get("has")
  const lp = bySlot.get("lp152")

  const cutLabel = tank.cat_mach_code || "PR0015"

  // Khu 1 — Hồ hỗn hợp: bỏ STT Thời gian sấy, gộp TG khuấy/lắng theo chủng loại CSR
  const rawParams: [string, string][] = [
    ["Hồ hỗn hợp", tank.ma_ho],
    ["CSR dự kiến", tank.csr_du_kien || ""],
    ["Mã nguồn gốc", nguonGocLabel(tank.nguon_goc)],
    ["Chứng nhận", tank.chung_nhan || ""],
    ["Thể tích hồ (lít):", fmtNum(tank.the_tich_lit, 0)],
    ...(tank.tsc_ho_g != null ? ([["TSC hồ (g)", fmtNumFixed(tank.tsc_ho_g, 2)]] as [string, string][]) : []),
    ["DRC (%)", fmtNumFixed(tank.drc_ho_pct ?? tank.drc_nm_bq, 2)],
    ["Quy khô (kg)", fmtNum(tank.quy_kho_ho_kg ?? tank.quy_kho_nm_kg, 0)],
    ["pH đầu", fmtNumFixed(tank.ph_dau, 2)],
    ...(cv ? ([["pH có HAS", fmtNumFixed(tank.ph_co_has, 2)]] as [string, string][]) : []),
    cv
      ? ["TG khuấy (phút)", fmtNum(tank.tg_khuay_phut, 1)]
      : ["TG lắng (phút)", fmtNum(tank.tg_lang_phut, 1)],
    ...(cv
      ? ([
          ["Mooney test nhanh", fmtNum(tank.mooney_test_nhanh, 1)],
          [`${cutLabel} (g/tấn):`, fmtNum(tank.cat_mach_g_per_tan, 1)],
          [`Lô ${cutLabel}:`, lp?.lo_hc || ""],
        ] as [string, string][])
      : []),
    ["Lô acid:", acid?.lo_hc || ""],
    ...(cv ? ([["Lô HAS:", has?.lo_hc || ""]] as [string, string][]) : []),
    ["Lô Meta:", meta?.lo_hc || ""],
  ]

  const params: [string, string, string][] = rawParams.map(([label, val], idx) => [String(idx + 1), label, val])

  const normalTroughs = tank.troughs.filter((m) => !m.la_bot)
  const botTrough = tank.troughs.find((m) => m.la_bot) || null

  const nh3LeftVal =
    nh3 && (nh3.cap_xe_kg > 0 || nh3.do_ho_kg > 0)
      ? nh3.cap_xe_kg > 0
        ? fmtNum(nh3.cap_xe_kg, 2)
        : ""
      : fmtNum(nh3?.su_dung_kg, 2)
  const nh3RightVal = nh3 && nh3.do_ho_kg > 0 ? fmtNum(nh3.do_ho_kg, 2) : ""

  // Khu 4 — Sử dụng hóa chất (chỉ in HAS và hóa chất cắt mạch cho CV50/60)
  const chemRows: [string, string, string, string, string][] = [
    [
      "Acid formic",
      fmtNum(acid?.c_pct ?? tank.c_formic_pct, 2),
      acid && acid.su_dung_kg > 0 ? fmtNum(acid.su_dung_kg, 2) : "",
      "",
      fmtNum(acid?.bq_kg_per_tan, 2),
    ],
    [
      "Amoniac",
      fmtNum(nh3?.c_pct ?? 10, 0),
      nh3LeftVal,
      nh3RightVal,
      fmtNum(nh3?.bq_kg_per_tan, 2),
    ],
    [
      "Meta",
      fmtNum(meta?.c_pct ?? 10, 0),
      meta && meta.su_dung_kg > 0 ? fmtNum(meta.su_dung_kg, 2) : "",
      "",
      fmtNum(meta?.bq_kg_per_tan, 2),
    ],
    ...(cv
      ? ([
          [
            "HAS",
            fmtNum(has?.c_pct, 1),
            has && has.su_dung_kg > 0 ? fmtNum(has.su_dung_kg, 2) : "",
            "",
            fmtNum(has?.bq_kg_per_tan, 2),
          ],
          [
            cutLabel,
            fmtNum(lp?.c_pct, 1),
            lp && lp.su_dung_kg > 0 ? fmtNum(lp.su_dung_kg, 3) : "",
            "",
            fmtNum(lp?.bq_kg_per_tan, 3),
          ],
        ] as [string, string, string, string, string][])
      : []),
  ]

  const freeNote = (tank.ghi_chu || "").trim()
  const rightMinRows = 3 + chemRows.length + (freeNote ? 1 : 0)
  const rowCount = Math.max(params.length, tank.trucks.length, normalTroughs.length, rightMinRows)

  const body: RowInput[] = []

  for (let i = 0; i < rowCount; i++) {
    const p = params[i] || ["", "", ""]
    const tr = tank.trucks[i]
    const tg = normalTroughs[i]

    const truckPlate = tr ? (tr.chuyen > 1 ? `${tr.so_xe} c${tr.chuyen}` : tr.so_xe) : ""

    const row: (string | CellDef)[] = [
      p[0],
      p[1],
      p[2],
      truckPlate,
      tr ? formatF04TruckOrigin(tr) : "",
      tr ? fmtNum(tr.khoi_luong_kg, 0) : "",
      tr ? fmtNumFixed(tr.tsc_nm_g, 2) : "",
      tr ? fmtNumFixed(tr.drc_nha_may_pct, 2) : "",
      tr ? fmtNum(tr.quy_kho_nm_kg, 0) : "",
      tg ? tg.ma_muong || tg.so_muong : "",
      tg ? fmtNumFixed(tg.ph_danh_dong, 2) : "",
      tg ? fmtClock(tg.gio_danh_dong) : "",
      tg ? fmtNumFixed(tg.tg_thanh_thuc_gio, 2) : "",
      tg ? fmtClock(tg.gio_can_du_kien) : "",
    ]

    if (i === 0) {
      row.push({
        content: "Sử dụng hóa chất",
        colSpan: 5,
        styles: { halign: "center", fontStyle: "bold" },
      })
    } else if (i === 1) {
      row.push(
        { content: "Tên hóa chất", rowSpan: 2, styles: { halign: "center", valign: "middle", fontStyle: "bold" } },
        { content: "C%", rowSpan: 2, styles: { halign: "center", valign: "middle", fontStyle: "bold" } },
        { content: "Sử dụng (kg)", colSpan: 2, styles: { halign: "center", valign: "middle", fontStyle: "bold" } },
        { content: "BQ kg/tấn\nQK", rowSpan: 2, styles: { halign: "center", valign: "middle", fontStyle: "bold" } },
      )
    } else if (i === 2) {
      // Cột 13, 14, 17 đang được gộp rowSpan từ hàng 1
      row.push(
        { content: "Tổng/xe", styles: { halign: "center", fontSize: 6.5 } },
        { content: "Đổ hồ", styles: { halign: "center", fontSize: 6.5 } },
      )
    } else if (i >= 3 && i < 3 + chemRows.length) {
      const c = chemRows[i - 3]
      row.push(c[0], c[1], c[2], c[3], c[4])
    } else if (freeNote && i === 3 + chemRows.length) {
      row.push({
        content: `Ghi chú: ${freeNote}`,
        colSpan: 5,
        styles: { halign: "left" },
      })
    } else {
      row.push("", "", "", "", "")
    }

    body.push(row)
  }

  // Dòng tổng cuối khối hồ: so sánh QK QLCL kế bên QK NM + dòng mương bọt
  const totalRowIndex = body.length
  body.push([
    "",
    "",
    "",
    {
      content: `Tổng tươi: ${fmtNum(tank.tong_tuoi_kg, 0)}`,
      colSpan: 3,
      styles: { halign: "left", fontSize: 6.6 },
    },
    { content: "QK QLCL", styles: { halign: "right", fontStyle: "normal" } },
    { content: fmtNum(tank.quy_kho_qlcl_kg, 0), styles: { halign: "right", fontStyle: "bold" } },
    { content: fmtNum(tank.quy_kho_nm_kg, 0), styles: { halign: "right", fontStyle: "bold" } },
    { content: botTrough ? botTrough.ma_muong || botTrough.so_muong || "" : "", styles: { halign: "center" } },
    { content: "bọt", styles: { halign: "center" } },
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
  ])

  return { body, totalRowIndex }
}

async function buildF04Doc({ data, qrUrl, stamps, verifyToken }: LatexF04PdfInput): Promise<jsPDF> {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" })
  await ensurePdfFont(doc)
  doc.setFont(PDF_FONT_NAME, "normal")

  const W = 297
  const H = 210
  const M = 10
  const QR_SIZE = 15

  const companyLine = formatCompanyHeading(data.factoryName)

  // ── Header gọn gàng theo mẫu chuẩn (chỉ in 1 lần duy nhất ở đầu trang 1) ──
  doc.setFont(PDF_FONT_NAME, "normal")
  doc.setFontSize(8.2)
  doc.setTextColor(...INK)
  doc.text(companyLine, M, 10)

  const nmcbLabel = "NHÀ MÁY CHẾ BIẾN"
  boldText(doc, nmcbLabel, M, 14.2, 8.4, "left")
  const nmcbW = doc.getTextWidth(nmcbLabel)
  doc.setDrawColor(...INK)
  doc.setLineWidth(0.28)
  doc.line(M, 15.0, M + nmcbW, 15.0)

  // Mã QR đúng 15 × 15 mm góc trên phải
  await addQrImage(doc, qrUrl, W - M - QR_SIZE, 6.0, QR_SIZE)

  // Tiêu đề căn giữa
  boldText(doc, "PHIẾU TÍNH TOÁN - GHI NHẬN SỐ LIỆU TIẾP NHẬN, ĐÁNH ĐÔNG", W / 2, 19.5, 11.2, "center")

  // 2 cột × 2 dòng tóm tắt dưới tiêu đề đúng mẫu chuẩn
  const dayLabel = fmtDate(data.ngay)
  const code = f04CodeForDay(data.ngay)
  doc.setFont(PDF_FONT_NAME, "normal")
  doc.setFontSize(8.4)
  doc.setTextColor(...INK)
  const col2X = M + 74
  doc.text(`Ngày đánh đông: ${dayLabel}`, M, 25.0)
  doc.text(`Mã phiếu: ${code}`, M, 29.2)
  doc.text(`Tổng quy khô: ${fmtNum(data.totals.qk_nm_kg, 0)} kg`, col2X, 25.0)
  doc.text(`Tổng số hồ: ${pad(data.tanks.length)}`, col2X, 29.2)

  // ── Render liền mạch từng hồ từ trên xuống dưới ──
  let currentY = 31.0
  const pageBottomLimit = H - 11

  for (let idx = 0; idx < data.tanks.length; idx++) {
    const tank = data.tanks[idx]
    const { body } = buildTankBody(tank)

    // Ước lượng chiều cao khối hồ: header 2 tầng (~10mm) + số dòng body (~4.45mm/dòng) + dòng trạng thái (~4mm)
    const estHeight = 14 + body.length * 4.55
    if (idx > 0 && currentY + estHeight > pageBottomLimit) {
      doc.addPage("a4", "landscape")
      currentY = 11
    }

    // Dòng trạng thái gọn gàng góc phải trên bảng hồ (không lặp thanh tiêu đề hồ)
    doc.setFont(PDF_FONT_NAME, "normal")
    doc.setFontSize(7.4)
    doc.setTextColor(71, 85, 105)
    doc.text(`Trạng thái: ${tank.trang_thai}`, W - M, currentY + 2.5, { align: "right" })
    doc.setTextColor(...INK)

    autoTable(doc, {
      startY: currentY + 3.6,
      margin: { left: M, right: M, top: 10, bottom: 11 },
      theme: "grid",
      rowPageBreak: "avoid",
      styles: {
        font: PDF_FONT_NAME,
        fontSize: 7.1,
        cellPadding: 0.85,
        fillColor: [255, 255, 255],
        lineColor: BORDER,
        lineWidth: 0.16,
        textColor: INK,
        valign: "middle",
        overflow: "linebreak",
      },
      headStyles: {
        font: PDF_FONT_NAME,
        fillColor: [255, 255, 255],
        textColor: INK,
        fontStyle: "bold",
        fontSize: 7.0,
        halign: "center",
        valign: "middle",
        cellPadding: 0.85,
        lineColor: BORDER,
        lineWidth: 0.18,
      },
      head: [
        [
          { content: "STT", rowSpan: 2 },
          { content: "Hồ hỗn hợp\n(tên hồ/lần)", colSpan: 2, rowSpan: 2 },
          { content: "Xe mủ", colSpan: 6 },
          { content: "Mương mủ", colSpan: 5 },
          { content: "Ghi chú", colSpan: 5 },
        ],
        [
          "Số xe",
          "Nguồn\ngốc",
          "Kh/lượng\n(kg)",
          "TSC\n(g)",
          "DRC\n(%)",
          "Quy khô\n(kg)",
          "Số\nmương",
          "pH đđ",
          "Giờ đđ",
          "T/gian\nTT",
          "Dự kiến\ngiờ cán",
          { content: buildDryingHeaderText(tank), colSpan: 5, styles: { halign: "left", fontStyle: "normal" } },
        ],
      ],
      body,
      // Tổng bề rộng 19 cột = 277 mm (A4 ngang 297 - 2×10). Cột 6 = TSC (g) (2026-12-14).
      columnStyles: {
        0: { cellWidth: 6.5, halign: "center" },
        1: { cellWidth: 24.5, halign: "left" },
        2: { cellWidth: 17.0, halign: "right" },
        3: { cellWidth: 16.5, halign: "left" },
        4: { cellWidth: 12.0, halign: "center" },
        5: { cellWidth: 14.5, halign: "right" },
        6: { cellWidth: 10.0, halign: "right" },
        7: { cellWidth: 11.5, halign: "right" },
        8: { cellWidth: 14.5, halign: "right" },
        9: { cellWidth: 10.5, halign: "center" },
        10: { cellWidth: 10.5, halign: "center" },
        11: { cellWidth: 11.5, halign: "center" },
        12: { cellWidth: 12.0, halign: "right" },
        13: { cellWidth: 14.5, halign: "center" },
        14: { cellWidth: 24.0, halign: "left" },
        15: { cellWidth: 10.0, halign: "center" },
        16: { cellWidth: 18.0, halign: "right" },
        17: { cellWidth: 16.5, halign: "right" },
        18: { cellWidth: 22.5, halign: "right" },
      },
    })

    const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? currentY + estHeight
    currentY = finalY + 5
  }

  // ── Bảng Cân đối thành phẩm (tiếp sau hồ cuối cùng, sang trang mới nếu không đủ chỗ) ──
  const balBody = data.balances.map((b) => [
    b.ma_ho,
    b.csr_du_kien || "—",
    nguonGocLabel(b.nguon_goc),
    b.chung_nhan || "—",
    fmtNum(b.qk_nm_kg, 0),
    fmtNum(b.qk_qlcl_kg, 0),
    b.chenh_drc != null ? `${b.chenh_drc >= 0 ? "+" : ""}${fmtNumFixed(b.chenh_drc, 2)}` : "—",
    fmtNum(b.tp_chinh_pham_kg, 0),
    fmtNum(b.tp_ha_cap_kg, 0),
    fmtNum(b.tp_tong_kg, 0),
    b.thu_hoi_nm_pct != null ? `${fmtNum(b.thu_hoi_nm_pct, 1)}%` : "—",
    b.thu_hoi_qlcl_pct != null ? `${fmtNum(b.thu_hoi_qlcl_pct, 1)}%` : "—",
    b.cho_ra_lo
      ? `Chờ ra lò (đã ra ${fmtNum(b.tp_tong_kg, 0)} / QK ${fmtNum(b.qk_nm_kg, 0)})`
      : b.lot_codes.length > 0
        ? `Đủ (${b.lot_codes.join(", ")})`
        : "Đã sản xuất",
  ])

  balBody.push([
    "TỔNG NGÀY",
    `${data.balances.length} hồ`,
    "",
    "",
    fmtNum(data.totals.qk_nm_kg, 0),
    fmtNum(data.totals.qk_qlcl_kg, 0),
    "",
    fmtNum(data.totals.tp_chinh_pham_kg, 0),
    fmtNum(data.totals.tp_ha_cap_kg, 0),
    fmtNum(data.totals.tp_tong_kg, 0),
    data.totals.thu_hoi_nm_pct != null ? `${fmtNum(data.totals.thu_hoi_nm_pct, 1)}%` : "—",
    data.totals.thu_hoi_qlcl_pct != null ? `${fmtNum(data.totals.thu_hoi_qlcl_pct, 1)}%` : "—",
    data.allProduced ? "Đã hoàn tất ra lò" : "Đang sản xuất / chờ ra lò",
  ])

  const hasStamps = Boolean(stamps?.tiepNhan || stamps?.canDoi)
  const estBalHeight = 14 + balBody.length * 5.8 + (hasStamps ? 22 : 4)
  let balY = currentY + 2
  if (data.tanks.length > 0 && balY + estBalHeight > pageBottomLimit) {
    doc.addPage("a4", "landscape")
    balY = 14
  }

  boldText(doc, `CÂN ĐỐI THÀNH PHẨM MỦ NƯỚC — NGÀY ĐÁNH ĐÔNG ${dayLabel}`, M, balY, 10, "left")

  autoTable(doc, {
    startY: balY + 3,
    margin: { left: M, right: M, bottom: 24 },
    theme: "grid",
    rowPageBreak: "avoid",
    styles: {
      font: PDF_FONT_NAME,
      fontSize: 7.4,
      cellPadding: 1.25,
      fillColor: [255, 255, 255],
      lineColor: BORDER,
      lineWidth: 0.16,
      textColor: INK,
      valign: "middle",
    },
    headStyles: {
      font: PDF_FONT_NAME,
      fillColor: [243, 246, 244],
      textColor: INK,
      fontStyle: "bold",
      fontSize: 7.3,
      halign: "center",
      valign: "middle",
      lineColor: BORDER,
      lineWidth: 0.18,
    },
    head: [
      [
        "Hồ",
        "Chủng loại",
        "Mã nguồn",
        "Chứng nhận",
        "QK NM (kg)",
        "QK QLCL (kg)",
        "Chênh DRC",
        "TP chính phẩm",
        "Hạ cấp / bọt",
        "Tổng TP (kg)",
        "Thu hồi /NM",
        "Thu hồi /QLCL",
        "Tình trạng / Lô TP",
      ],
    ],
    body: balBody,
    columnStyles: {
      0: { cellWidth: 14, halign: "center", fontStyle: "bold" },
      1: { cellWidth: 18 },
      2: { cellWidth: 20 },
      3: { cellWidth: 18 },
      4: { cellWidth: 21, halign: "right" },
      5: { cellWidth: 21, halign: "right" },
      6: { cellWidth: 16, halign: "right" },
      7: { cellWidth: 22, halign: "right" },
      8: { cellWidth: 20, halign: "right" },
      9: { cellWidth: 21, halign: "right", fontStyle: "bold" },
      10: { cellWidth: 17, halign: "right" },
      11: { cellWidth: 18, halign: "right" },
      12: { cellWidth: 51 },
    },
    didParseCell(hook) {
      if (hook.section === "body" && hook.row.index === balBody.length - 1) {
        hook.cell.styles.fillColor = [243, 246, 244]
        hook.cell.styles.fontStyle = "bold"
      }
    },
  })

  // Dấu bảo chứng 2 lần duyệt góc phải dưới trang cuối
  const lastTableY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? balY + 30
  let stampY = Math.min(H - 18, lastTableY + 10)
  const verifyUrl = verifyToken ? buildSnapshotVerifyUrl(verifyToken) : null

  if (stamps?.tiepNhan) {
    const box = drawApprovalStampPdf(doc, stamps.tiepNhan, W - M, stampY, "Duyệt tiếp nhận bởi")
    if (verifyUrl) doc.link(box.x, box.y, box.w, box.h, { url: verifyUrl })
    stampY += 6
  }
  if (stamps?.canDoi) {
    const box = drawApprovalStampPdf(doc, stamps.canDoi, W - M, stampY, "Chốt cân đối bởi")
    if (verifyUrl) doc.link(box.x, box.y, box.w, box.h, { url: verifyUrl })
  }

  // Chân trang mọi trang: mã tài liệu NMCB-QT01-F04 + số trang
  const totalPages = doc.getNumberOfPages()
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p)
    doc.setFont(PDF_FONT_NAME, "normal")
    doc.setFontSize(7.5)
    doc.setTextColor(100, 110, 120)
    doc.text(`${F04_DOC_CODE}  ·  ${code}`, M, H - 5)
    doc.text(`Trang ${p} / ${totalPages}`, W - M, H - 5, { align: "right" })
    doc.setTextColor(...INK)
  }

  return doc
}

export async function buildLatexF04PdfBytes(input: LatexF04PdfInput): Promise<Uint8Array> {
  const doc = await buildF04Doc(input)
  return new Uint8Array(doc.output("arraybuffer"))
}
