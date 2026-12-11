// Xuất Excel (.xlsx) Sổ theo dõi hóa chất đánh đông (NMCB-QT01-F14) — 17 cột chuẩn mẫu in trắng đen.
import { nguonGocLabel } from "@/lib/latex/tanks-client"
import {
  F14_DOC_CODE,
  F14_PDF_TITLE,
  f14CutChemHeaders,
  f14ExcelFileName,
  formatF14CutChemCell,
  formatIsoDateVN,
  type F14PeriodData,
} from "@/lib/latex/f14-model"

export { f14ExcelFileName }

const DEFAULT_COMPANY_NAME = "CÔNG TY TNHH PHÁT TRIỂN CAO SU PHƯỚC HÒA KAMPONG THOM"
const pad = (n: number) => String(n).padStart(2, "0")

function formatCompanyHeading(factoryName: string | null | undefined): string {
  const raw = String(factoryName || "").trim()
  if (!raw || raw.toLowerCase() === "nhà máy chế biến") return DEFAULT_COMPANY_NAME
  const upper = raw.toUpperCase()
  if (upper.includes("CÔNG TY")) return upper
  return `CÔNG TY TNHH PHÁT TRIỂN CAO SU ${upper}`
}

function formatCreatedAtVN(date: Date): string {
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export async function exportLatexF14Excel(
  data: F14PeriodData,
  opts?: { creatorName?: string | null },
): Promise<void> {
  const ExcelJS = (await import("exceljs")).default
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet("So hoa chat F14", {
    pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  })

  const sum = data.summary
  const { doseHeader, kgHeader } = f14CutChemHeaders(sum.cat_mach_mode)

  // Dòng 1-2: Tên đầy đủ công ty + NHÀ MÁY CHẾ BIẾN
  ws.mergeCells("A1:I1")
  const c1 = ws.getCell("A1")
  c1.value = formatCompanyHeading(data.factoryName)
  c1.font = { name: "Arial", size: 10, bold: false }

  ws.mergeCells("A2:I2")
  const c2 = ws.getCell("A2")
  c2.value = "NHÀ MÁY CHẾ BIẾN"
  c2.font = { name: "Arial", size: 10, bold: true, underline: true }

  // Dòng 3: Tiêu đề căn giữa
  ws.mergeCells("A3:Q3")
  const c3 = ws.getCell("A3")
  c3.value = F14_PDF_TITLE
  c3.font = { name: "Arial", size: 13, bold: true }
  c3.alignment = { horizontal: "center", vertical: "middle" }

  // Dòng 4-5: Dải 2 dòng × 6 cột tổng hợp chuẩn mẫu
  const cutLabel =
    sum.cat_mach_mode === "MIXED"
      ? `PR0015/LP152: ${sum.tong_pr0015_kg.toLocaleString("vi-VN", { maximumFractionDigits: 3 })} / ${sum.tong_lp152_kg.toLocaleString("vi-VN", { maximumFractionDigits: 3 })} kg`
      : sum.cat_mach_mode === "PR0015"
        ? `Tổng PR0015: ${sum.tong_pr0015_kg.toLocaleString("vi-VN", { maximumFractionDigits: 3 })} kg`
        : sum.cat_mach_mode === "LP152"
          ? `Tổng LP152: ${sum.tong_lp152_kg.toLocaleString("vi-VN", { maximumFractionDigits: 3 })} kg`
          : "Tổng cắt mạch: 0 kg"

  ws.mergeCells("A4:B4")
  ws.getCell("A4").value = `Từ ngày: ${formatIsoDateVN(data.from)}`
  ws.mergeCells("C4:E4")
  ws.getCell("C4").value = `Người tạo: ${(opts?.creatorName || "").trim() || "—"}`
  ws.mergeCells("F4:H4")
  ws.getCell("F4").value = `Tổng QK: ${sum.tong_qk_kg.toLocaleString("vi-VN", { maximumFractionDigits: 0 })} kg`
  ws.mergeCells("I4:K4")
  ws.getCell("I4").value = cutLabel
  ws.mergeCells("L4:N4")
  ws.getCell("L4").value = `Tổng Acid Formic: ${sum.tong_acid_formic_kg.toLocaleString("vi-VN", { maximumFractionDigits: 2 })} kg`
  ws.mergeCells("O4:Q4")
  ws.getCell("O4").value = `Tổng Metabisunfit: ${sum.tong_meta_kg.toLocaleString("vi-VN", { maximumFractionDigits: 2 })} kg`

  ws.mergeCells("A5:B5")
  ws.getCell("A5").value = `Đến ngày: ${formatIsoDateVN(data.to)}`
  ws.mergeCells("C5:E5")
  ws.getCell("C5").value = `Ngày tạo: ${formatCreatedAtVN(new Date())}`
  ws.mergeCells("F5:H5")
  ws.getCell("F5").value = `Tổng số hồ: ${pad(sum.tong_ho)}`
  ws.mergeCells("I5:K5")
  ws.getCell("I5").value = `Tổng HAS: ${sum.tong_has_kg.toLocaleString("vi-VN", { maximumFractionDigits: 2 })} kg`
  ws.mergeCells("L5:N5")
  ws.getCell("L5").value = `Tổng DD NH3: ${sum.tong_nh3_kg.toLocaleString("vi-VN", { maximumFractionDigits: 2 })} kg`

  for (const rNum of [4, 5]) {
    ws.getRow(rNum).eachCell((cell) => {
      cell.font = { name: "Arial", size: 9.5 }
    })
  }

  ws.addRow([])

  const headers = [
    "Ngày",
    "Hồ",
    "Nguồn gốc",
    "Chứng nhận",
    "Loại CSR",
    "Quy khô (kg)",
    "Mương",
    "pH sau",
    "pH đđ",
    "Độ nhớt",
    doseHeader,
    kgHeader,
    "HAS (kg)",
    "Acid formic (kg)",
    "DD NH3 10% cấp xe (kg)",
    "DD NH3 10% đổ hồ (kg)",
    "Metabisunfit (kg)",
  ]

  // Bảng in trắng đen: nền trắng, chữ đen đậm, viền đen mảnh
  const headerRow = ws.addRow(headers)
  headerRow.height = 28
  headerRow.eachCell((cell) => {
    cell.font = { name: "Arial", size: 9.5, bold: true, color: { argb: "FF000000" } }
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true }
    cell.border = {
      top: { style: "thin", color: { argb: "FF000000" } },
      bottom: { style: "thin", color: { argb: "FF000000" } },
      left: { style: "thin", color: { argb: "FF000000" } },
      right: { style: "thin", color: { argb: "FF000000" } },
    }
  })

  const isMixed = sum.cat_mach_mode === "MIXED"
  for (const r of data.rows) {
    const row = ws.addRow([
      formatIsoDateVN(r.ngay),
      r.ma_ho,
      nguonGocLabel(r.nguon_goc),
      r.chung_nhan || "",
      r.loai_csr || "",
      r.quy_kho_kg || null,
      r.muong_label,
      r.ph_sau ?? null,
      r.ph_dd ?? null,
      r.do_nhot ?? null,
      isMixed ? formatF14CutChemCell(r, "MIXED", "dose") : r.cat_mach_g_per_tan ?? null,
      isMixed ? formatF14CutChemCell(r, "MIXED", "kg") : r.cat_mach_kg > 0 ? r.cat_mach_kg : null,
      r.has_kg > 0 ? r.has_kg : null,
      r.acid_formic_kg > 0 ? r.acid_formic_kg : null,
      r.nh3_cap_xe_kg > 0 ? r.nh3_cap_xe_kg : null,
      r.nh3_do_ho_kg > 0 ? r.nh3_do_ho_kg : null,
      r.meta_kg > 0 ? r.meta_kg : null,
    ])
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      cell.font = { name: "Arial", size: 9.5, color: { argb: "FF000000" } }
      cell.border = {
        top: { style: "thin", color: { argb: "FF333333" } },
        bottom: { style: "thin", color: { argb: "FF333333" } },
        left: { style: "thin", color: { argb: "FF333333" } },
        right: { style: "thin", color: { argb: "FF333333" } },
      }
      if ([1, 2, 4, 5, 7].includes(colNumber)) {
        cell.alignment = { horizontal: "center", vertical: "middle" }
      } else if (colNumber === 3) {
        cell.alignment = { horizontal: "left", vertical: "middle" }
      } else {
        cell.alignment = { horizontal: "right", vertical: "middle" }
      }
      if (colNumber === 6 && typeof cell.value === "number") cell.numFmt = "#,##0"
      if ([8, 9, 13, 14, 15, 16, 17].includes(colNumber) && typeof cell.value === "number") cell.numFmt = "#,##0.00"
      if ([10, 11].includes(colNumber) && typeof cell.value === "number") cell.numFmt = "#,##0.0"
      if (colNumber === 12 && typeof cell.value === "number") cell.numFmt = "#,##0.000"
    })
  }

  const totalRow = ws.addRow([
    `TỔNG CỘNG (${sum.tong_ho} hồ)`,
    "",
    "",
    "",
    "",
    sum.tong_qk_kg,
    "",
    "",
    "",
    "",
    "",
    isMixed
      ? `PR0015: ${sum.tong_pr0015_kg.toLocaleString("vi-VN", { maximumFractionDigits: 3 })} | LP152: ${sum.tong_lp152_kg.toLocaleString("vi-VN", { maximumFractionDigits: 3 })}`
      : sum.tong_cat_mach_kg,
    sum.tong_has_kg,
    sum.tong_acid_formic_kg,
    sum.tong_nh3_cap_xe_kg,
    sum.tong_nh3_do_ho_kg,
    sum.tong_meta_kg,
  ])
  ws.mergeCells(totalRow.number, 1, totalRow.number, 5)
  totalRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    cell.font = { name: "Arial", size: 9.5, bold: true, color: { argb: "FF000000" } }
    cell.border = {
      top: { style: "thin", color: { argb: "FF000000" } },
      bottom: { style: "thin", color: { argb: "FF000000" } },
      left: { style: "thin", color: { argb: "FF000000" } },
      right: { style: "thin", color: { argb: "FF000000" } },
    }
    cell.alignment = { horizontal: colNumber <= 5 ? "center" : "right", vertical: "middle" }
    if (colNumber === 6) cell.numFmt = "#,##0"
    if ([13, 14, 15, 16, 17].includes(colNumber)) cell.numFmt = "#,##0.00"
    if (colNumber === 12 && typeof cell.value === "number") cell.numFmt = "#,##0.000"
  })

  // Chân trang mã tài liệu
  const footerRow = ws.addRow([`${F14_DOC_CODE} — Sổ theo dõi hóa chất đánh đông`])
  footerRow.getCell(1).font = { name: "Arial", size: 8.5, italic: true, color: { argb: "FF333333" } }

  const widths = [12, 8, 15, 13, 11, 13, 16, 9, 9, 10, 16, 17, 11, 14, 16, 16, 14]
  widths.forEach((w, idx) => {
    ws.getColumn(idx + 1).width = w
  })

  const buf = await wb.xlsx.writeBuffer()
  const url = URL.createObjectURL(
    new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
  )
  const a = document.createElement("a")
  a.href = url
  a.download = f14ExcelFileName(data.from, data.to)
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
