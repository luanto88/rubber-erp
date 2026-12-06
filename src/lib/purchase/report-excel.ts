// Tổng hợp đề nghị mua / gia công vật tư — Excel (exceljs nạp ĐỘNG khi bấm "Xuất Excel"). Cùng nguồn với PDF.
// Sheet 1: bảng 14 cột như mẫu giấy + cột "Loại tiền" (để công thức SUMIF tách tổng theo từng loại tiền) + Tổng quy USD.
// Sheet 2: thống kê theo bộ phận / loại phiếu / thời gian / top vật tư (USD). Rule 28.

import { COMPANY_HEADING_LINE_1, COMPANY_HEADING_LINE_2, COMPANY_HEADING_LINE_3 } from "@/lib/pdf-company-heading"
import { PURCHASE_REQUEST_KIND_LABEL } from "./types"
import { fmtStatsDate, ratesNote } from "./stats"
import type { PurchaseReportInput } from "./report-pdf"

export async function buildPurchaseReportXlsx(input: PurchaseReportInput): Promise<Uint8Array> {
  const ExcelJS = (await import("exceljs")).default
  const wb = new ExcelJS.Workbook()
  const font = { name: "Times New Roman", size: 11 }
  const bold = { ...font, bold: true }
  const thin = { style: "thin" as const, color: { argb: "FF64748B" } }
  const border = { top: thin, left: thin, bottom: thin, right: thin }
  type Align = { horizontal: "center" | "right" | "left"; vertical: "middle"; wrapText: boolean }
  const center: Align = { horizontal: "center", vertical: "middle", wrapText: true }
  const left: Align = { horizontal: "left", vertical: "middle", wrapText: true }

  // ── Sheet 1 ───────────────────────────────────────────────────────────
  const ws = wb.addWorksheet("Tổng hợp đề nghị", {
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } },
  })
  const LAST = 15
  const put = (row: number, c1: number, c2: number, text: string, f: object = font, align: Align = center) => {
    if (c2 > c1) ws.mergeCells(row, c1, row, c2)
    const cell = ws.getCell(row, c1)
    cell.value = text
    cell.font = f
    cell.alignment = align
  }
  put(1, 1, 6, COMPANY_HEADING_LINE_1)
  put(2, 1, 6, COMPANY_HEADING_LINE_2)
  put(3, 1, 6, COMPANY_HEADING_LINE_3, { ...bold, underline: true })
  put(1, 10, LAST, "VƯƠNG QUỐC CAMPUCHIA", bold)
  put(2, 10, LAST, "Dân tộc - Tôn giáo - Quốc Vương", { ...bold, underline: true })
  const [yy, mm, dd] = input.ngayLap.split("-")
  put(3, 10, LAST, `Kampong Thom, ngày ${dd} tháng ${mm} năm ${yy}`, { ...font, italic: true })
  put(5, 1, LAST, "TỔNG HỢP ĐỀ NGHỊ MUA/GIA CÔNG VẬT TƯ", { ...bold, size: 13 })
  const leftLines = [
    `Từ ngày: ${input.from ? fmtStatsDate(input.from) : "(đầu dữ liệu)"}`,
    `Đến ngày: ${input.to ? fmtStatsDate(input.to) : "(hiện tại)"}`,
    ...input.extraFilters,
  ]
  const rightLines = [`Người lập: ${input.nguoiLap || ""}`, `Ngày lập: ${fmtStatsDate(input.ngayLap)}`]
  let r = 7
  for (let i = 0; i < Math.max(leftLines.length, rightLines.length); i++, r++) {
    if (leftLines[i]) put(r, 1, 6, leftLines[i], font, left)
    if (rightLines[i]) put(r, 10, LAST, rightLines[i], font, left)
  }
  r++

  const headers = ["STT", "Số đề nghị", "Ngày lập", "Ngày duyệt", "Loại phiếu", "Bộ phận", "Vật tư", "ĐVT", "SL", "Đơn giá", "Thành tiền", "Đã mua", "Số biên bản", "Ghi chú", "Loại tiền", ...(input.showNguon ? ["Nguồn chi"] : [])]
  const headRow = ws.getRow(r)
  headRow.values = headers
  headRow.height = 30
  headRow.eachCell((c) => {
    c.font = bold
    c.alignment = center
    c.border = border
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } }
  })
  const firstData = r + 1
  input.rows.forEach((row, i) => {
    const x = ws.getRow(firstData + i)
    x.values = [
      i + 1,
      `${String(row.so).padStart(2, "0")}/ĐNMVT${row.nguonChi && row.nguonChi !== "NMCB" ? `-${row.nguonChi}` : ""} (${row.nam})${row.lapBu ? " — Lập bù" : ""}`,
      fmtStatsDate(row.ngay),
      fmtStatsDate(row.ngayDuyet),
      PURCHASE_REQUEST_KIND_LABEL[row.kind],
      row.boPhan || "",
      row.itemCode ? `${row.itemName} (${row.itemCode})` : row.itemName,
      row.unit || "",
      row.soLuong,
      row.donGia,
      row.thanhTien,
      row.daMua,
      row.bienBan.map((b) => b.ma).join(", "),
      row.ghiChu || "",
      row.loaiTien,
      ...(input.showNguon ? [row.nguonChi] : []),
    ]
    x.eachCell({ includeEmpty: true }, (c, col) => {
      c.font = font
      c.border = border
      c.alignment = [9, 10, 11, 12].includes(col) ? { horizontal: "right", vertical: "middle", wrapText: false } : [1, 3, 4, 8, 15].includes(col) ? center : left
      if ([10, 11].includes(col)) c.numFmt = "#,##0.##"
      if ([9, 12].includes(col)) c.numFmt = "#,##0.###"
    })
  })
  const lastData = firstData + input.rows.length - 1
  let tr = lastData + 1
  const totalRows: number[] = []
  const curRange = `$O$${firstData}:$O$${Math.max(lastData, firstData)}`
  const amtRange = `$K$${firstData}:$K$${Math.max(lastData, firstData)}`
  for (const t of input.summary.totalsByCurrency) {
    ws.mergeCells(tr, 1, tr, 10)
    ws.getCell(tr, 1).value = `Tổng (${t.loaiTien})`
    ws.getCell(tr, 11).value = { formula: `SUMIF(${curRange},"${t.loaiTien}",${amtRange})`, result: t.thanhTien }
    ws.getCell(tr, 15).value = t.loaiTien
    totalRows.push(tr)
    tr++
  }
  ws.mergeCells(tr, 1, tr, 10)
  ws.getCell(tr, 1).value = "Tổng quy đổi (USD)"
  const usdParts = input.summary.totalsByCurrency
    .map((t) => {
      const rate = input.rates[t.loaiTien] || 1
      return `SUMIF(${curRange},"${t.loaiTien}",${amtRange})/${rate}`
    })
    .join("+")
  ws.getCell(tr, 11).value = { formula: usdParts || "0", result: input.summary.totalUsd }
  ws.getCell(tr, 15).value = "USD"
  ws.mergeCells(tr, 12, tr, 14)
  ws.getCell(tr, 12).value = ratesNote(input.rates)
  totalRows.push(tr)
  for (const rowNo of totalRows) {
    const row = ws.getRow(rowNo)
    for (let c = 1; c <= LAST; c++) {
      const cell = row.getCell(c)
      cell.font = bold
      cell.border = border
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } }
      cell.alignment = c === 1 ? { horizontal: "right", vertical: "middle", wrapText: false } : c === 11 ? { horizontal: "right", vertical: "middle", wrapText: false } : left
      if (c === 11) cell.numFmt = "#,##0.##"
    }
  }
  const widths = [6, 22, 12, 12, 13, 13, 40, 8, 10, 14, 16, 10, 20, 24, 9]
  widths.forEach((w, i) => { ws.getColumn(i + 1).width = w })
  if (input.showNguon) ws.getColumn(16).width = 12
  ws.views = [{ state: "frozen", ySplit: firstData - 1 }]

  // ── Sheet 2 ───────────────────────────────────────────────────────────
  const s2 = wb.addWorksheet("Thống kê chi phí & tần suất")
  let y = 1
  const section = (title: string, cols: string[], rows: (string | number)[][]) => {
    s2.mergeCells(y, 1, y, cols.length)
    s2.getCell(y, 1).value = title
    s2.getCell(y, 1).font = { ...bold, size: 12 }
    y++
    const h = s2.getRow(y)
    h.values = cols
    h.eachCell((c) => { c.font = bold; c.border = border; c.alignment = center; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } } })
    y++
    for (const vals of rows) {
      const row = s2.getRow(y)
      row.values = vals
      row.eachCell({ includeEmpty: true }, (c) => {
        c.font = font
        c.border = border
        if (typeof c.value === "number") { c.numFmt = "#,##0.##"; c.alignment = { horizontal: "right", vertical: "middle", wrapText: false } }
      })
      y++
    }
    y++
  }
  const sm = input.summary
  s2.getCell(y, 1).value = ratesNote(input.rates)
  s2.getCell(y, 1).font = { ...font, italic: true }
  y += 2
  section("Theo bộ phận (USD)", ["Bộ phận", "Mua vật tư", "Gia công", "Tổng", "Tỷ trọng %", "Số phiếu"],
    sm.byBoPhan.map((b) => [b.boPhan, round2(b.vatTuUsd), round2(b.giaCongUsd), round2(b.totalUsd), round2(b.pct), b.requests]))
  if (input.showNguon) {
    section("Theo nguồn chi (USD)", ["Nguồn chi", "Tổng", "Thực chi", "Số phiếu"],
      sm.byNguon.map((n) => [n.nguonChi === "NMCB" ? "NMCB (Nhà máy)" : `${n.nguonChi} chi trả`, round2(n.usd), round2(n.thucChiUsd), n.requests]))
  }
  section("Theo loại phiếu (USD)", ["Loại phiếu", "Tổng", "Số phiếu"], sm.byKind.map((k) => [k.label, round2(k.usd), k.requests]))
  section(`Theo thời gian (${sm.timeStep === "day" ? "ngày" : sm.timeStep === "week" ? "tuần" : "tháng"}, USD)`, ["Kỳ", "Chi phí", "Số phiếu", "Số dòng"],
    sm.byTime.map((t) => [t.label, round2(t.usd), t.requests, t.lines]))
  section("Top 10 vật tư theo chi phí (USD)", ["Vật tư", "Mã", "ĐVT", "Tổng SL", "Chi phí", "Số phiếu"],
    sm.topByCost.map((t) => [t.name, t.code || "", t.unit || "", t.qty, round2(t.usd), t.requests]))
  section("Top 10 vật tư theo tần suất", ["Vật tư", "Mã", "ĐVT", "Số phiếu", "Tổng SL", "Chi phí (USD)"],
    sm.topByFreq.map((t) => [t.name, t.code || "", t.unit || "", t.requests, t.qty, round2(t.usd)]))
  ;[36, 16, 12, 14, 14, 12].forEach((w, i) => { s2.getColumn(i + 1).width = w })

  const buf = await wb.xlsx.writeBuffer()
  return new Uint8Array(buf as ArrayBuffer)
}

const round2 = (n: number) => Math.round(n * 100) / 100
