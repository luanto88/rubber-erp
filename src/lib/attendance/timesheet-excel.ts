// C6 — Excel Bảng công tháng (3 sheet) và Thi đua năm (1 sheet). exceljs nạp ĐỘNG khi bấm xuất. Rule 31 mục C6.

import type { Worksheet } from "exceljs"
import { COMPANY_HEADING_LINE_1, COMPANY_HEADING_LINE_2 } from "@/lib/pdf-company-heading"

export type TimesheetExcelRow = {
  ma: string
  ten: string
  loai: string
  phongBan: string
  caTo: string
  congChuan: number | null
  coMat: number
  xepA: number
  xepB: number
  tua: number
  coPhep: number
  phepThuong: number
  khongPhep: number
  chuaGhiNhan: number
  ghiChu: string
  /** Ký hiệu từng ngày theo thứ tự `days`. */
  grid: string[]
  /** [tên việc, số ngày, xe] */
  jobs: Array<[string, number, string]>
}

type Cell = string | number | null

async function newWorkbook() {
  const ExcelJS = (await import("exceljs")).default
  return new ExcelJS.Workbook()
}

function download(buf: ArrayBuffer, fileName: string) {
  const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

type WS = Worksheet

function headerBlock(ws: WS, title: string, subtitle: string, width: number) {
  ws.addRow([COMPANY_HEADING_LINE_1])
  ws.addRow([COMPANY_HEADING_LINE_2])
  ws.addRow([title]).font = { bold: true, size: 14 }
  ws.addRow([subtitle]).font = { italic: true, color: { argb: "FF475569" } }
  ws.addRow([])
  for (let r = 1; r <= 4; r++) ws.mergeCells(r, 1, r, Math.max(width, 2))
}

function tableHeader(ws: WS, cols: string[]) {
  const row = ws.addRow(cols)
  row.font = { bold: true }
  row.alignment = { vertical: "middle", horizontal: "center", wrapText: true }
  row.eachCell((c) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } }
    c.border = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } }
  })
  return row.number
}

function borderRow(ws: WS, values: Cell[]) {
  const row = ws.addRow(values)
  row.eachCell({ includeEmpty: true }, (c) => {
    c.border = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } }
  })
  return row
}

export async function downloadTimesheetXlsx(input: {
  monthLabel: string
  statusText: string
  days: string[]
  rows: TimesheetExcelRow[]
  fileName: string
}) {
  const wb = await newWorkbook()
  const sub = `Tháng ${input.monthLabel} · ${input.statusText}`

  // Sheet 1 — Tổng hợp
  const cols = ["STT", "Mã", "Họ tên", "Loại", "Phòng ban", "Ca/Tổ", "Công chuẩn", "Có mặt", "Trong đó A", "Trong đó B",
    "Nghỉ tua", "Có phép", "Trong đó phép thưởng", "Không phép", "Chưa ghi nhận", "Ghi chú"]
  const ws1 = wb.addWorksheet("Tổng hợp", { views: [{ state: "frozen", ySplit: 6 }] })
  headerBlock(ws1, "BẢNG CÔNG THÁNG", sub, cols.length)
  tableHeader(ws1, cols)
  input.rows.forEach((r, i) =>
    borderRow(ws1, [i + 1, r.ma, r.ten, r.loai, r.phongBan, r.caTo, r.congChuan, r.coMat, r.xepA, r.xepB, r.tua, r.coPhep,
      r.phepThuong, r.khongPhep, r.chuaGhiNhan, r.ghiChu]),
  )
  ;[6, 12, 26, 12, 22, 12, 10, 9, 9, 9, 9, 9, 12, 10, 11, 30].forEach((w, i) => (ws1.getColumn(i + 1).width = w))

  // Sheet 2 — Lưới ngày
  const ws2 = wb.addWorksheet("Lưới ngày", { views: [{ state: "frozen", xSplit: 3, ySplit: 6 }] })
  const dayCols = input.days.map((d) => d.slice(8, 10))
  headerBlock(ws2, "LƯỚI NGÀY CÔNG", `${sub} · + có mặt (A), B có mặt xếp B, T nghỉ tua, P có phép, P* phép thưởng, K không phép`, dayCols.length + 3)
  tableHeader(ws2, ["Mã", "Họ tên", "Ca/Tổ", ...dayCols])
  for (const r of input.rows) {
    const row = borderRow(ws2, [r.ma, r.ten, r.caTo, ...r.grid])
    row.eachCell((c, n) => {
      if (n > 3) c.alignment = { horizontal: "center" }
      const v = String(c.value ?? "")
      if (n > 3 && v === "K") c.font = { color: { argb: "FFBE123C" }, bold: true }
    })
  }
  ws2.getColumn(1).width = 12
  ws2.getColumn(2).width = 26
  ws2.getColumn(3).width = 10
  for (let i = 0; i < dayCols.length; i++) ws2.getColumn(i + 4).width = 4.2

  // Sheet 3 — Công việc
  const ws3 = wb.addWorksheet("Công việc", { views: [{ state: "frozen", ySplit: 6 }] })
  headerBlock(ws3, "SỐ NGÀY THEO CÔNG VIỆC (phiếu điểm danh đã duyệt)", sub, 6)
  tableHeader(ws3, ["Mã", "Họ tên", "Ca/Tổ", "Công việc", "Số ngày", "Xe"])
  for (const r of input.rows) for (const [job, n, xe] of r.jobs) borderRow(ws3, [r.ma, r.ten, r.caTo, job, n, xe])
  ;[12, 26, 10, 34, 9, 18].forEach((w, i) => (ws3.getColumn(i + 1).width = w))

  download(await wb.xlsx.writeBuffer() as ArrayBuffer, input.fileName)
}

export type YearlyExcelRow = {
  hang: number
  ma: string
  ten: string
  caTo: string
  coMat: number
  xepA: number
  xepB: number
  pctA: number
  coPhep: number
  khongPhep: number
  chuaGhiNhan: number
}

export async function downloadYearlyXlsx(input: { nam: number; statusText: string; rows: YearlyExcelRow[]; fileName: string }) {
  const wb = await newWorkbook()
  const cols = ["Hạng", "Mã", "Họ tên", "Ca/Tổ", "Ngày có mặt", "A", "B", "% A", "Có phép", "Không phép", "Chưa ghi nhận"]
  const ws = wb.addWorksheet("Thi đua năm", { views: [{ state: "frozen", ySplit: 6 }] })
  headerBlock(ws, `TỔNG HỢP THI ĐUA NĂM ${input.nam} — CÔNG NHÂN`,
    `${input.statusText} · Sắp theo: không phép ít → có phép ít → % ngày A cao`, cols.length)
  tableHeader(ws, cols)
  for (const r of input.rows) {
    borderRow(ws, [r.hang, r.ma, r.ten, r.caTo, r.coMat, r.xepA, r.xepB, Math.round(r.pctA * 10) / 10, r.coPhep, r.khongPhep, r.chuaGhiNhan])
  }
  ;[7, 12, 26, 10, 11, 8, 8, 8, 9, 10, 12].forEach((w, i) => (ws.getColumn(i + 1).width = w))
  download(await wb.xlsx.writeBuffer() as ArrayBuffer, input.fileName)
}
