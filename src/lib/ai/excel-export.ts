// Server-only Excel Export Engine (thuần TypeScript + exceljs, chạy mượt trên Vercel Serverless).
// Dùng chung cho mọi giai đoạn của Trợ lý AI ERP (ISO/Văn bản, Bảo trì, Kho, Nguyên liệu, Thành phẩm, Xuất kho).

import crypto from "crypto"
import zlib from "zlib"
import ExcelJS from "exceljs"

export type ExcelColumnSpec = {
  key: string
  header: string
  width?: number
  align?: "left" | "center" | "right"
  numFmt?: string
}

export type ExcelSheetSpec = {
  name: string
  title?: string
  subtitle?: string
  columns: ExcelColumnSpec[]
  rows: Array<Record<string, string | number | null | undefined>>
  totalsRow?: Record<string, string | number | null | undefined> | null
}

export type ExcelWorkbookSpec = {
  fileName: string
  factoryName?: string
  generatedAtVN?: string
  sheets: ExcelSheetSpec[]
}

type SignedExcelEnvelope = {
  uid: string
  fid: string
  exp: number
  spec: ExcelWorkbookSpec
}

const TOKEN_TTL_MS = 30 * 60 * 1000 // 30 phút
const MAX_TOKEN_BYTES = 1_500_000 // 1.5 MB giới hạn an toàn

function getSigningSecret(): string {
  return (
    process.env.AI_EXCEL_SIGNING_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.GEMINI_API_KEY ||
    "rubber-erp-ai-excel-local-secret"
  )
}

function hmacSign(payloadB64: string): string {
  return crypto.createHmac("sha256", getSigningSecret()).update(payloadB64).digest("base64url")
}

export function createSignedExcelToken(
  spec: ExcelWorkbookSpec,
  userId: string,
  factoryId: string,
): string {
  const envelope: SignedExcelEnvelope = {
    uid: userId,
    fid: factoryId,
    exp: Date.now() + TOKEN_TTL_MS,
    spec,
  }
  const compressed = zlib.deflateSync(Buffer.from(JSON.stringify(envelope), "utf8"), { level: 6 })
  const payloadB64 = compressed.toString("base64url")
  const sig = hmacSign(payloadB64)
  return `${payloadB64}.${sig}`
}

export function verifySignedExcelToken(
  token: string,
  expectedUserId: string,
  expectedFactoryId: string,
): { ok: true; spec: ExcelWorkbookSpec } | { ok: false; error: string } {
  if (!token || typeof token !== "string" || token.length > MAX_TOKEN_BYTES) {
    return { ok: false, error: "Token xuất Excel không hợp lệ." }
  }
  const dotIdx = token.indexOf(".")
  if (dotIdx <= 0 || dotIdx >= token.length - 1) {
    return { ok: false, error: "Định dạng token xuất Excel không hợp lệ." }
  }
  const payloadB64 = token.slice(0, dotIdx)
  const sig = token.slice(dotIdx + 1)
  const expectedSig = hmacSign(payloadB64)

  const sigBuf = Buffer.from(sig, "utf8")
  const expBuf = Buffer.from(expectedSig, "utf8")
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { ok: false, error: "Chữ ký xác thực xuất Excel không khớp." }
  }

  try {
    const raw = zlib.inflateSync(Buffer.from(payloadB64, "base64url")).toString("utf8")
    const parsed = JSON.parse(raw) as SignedExcelEnvelope
    if (!parsed || parsed.uid !== expectedUserId || parsed.fid !== expectedFactoryId) {
      return { ok: false, error: "Token xuất Excel không thuộc tài khoản hoặc nhà máy hiện tại." }
    }
    if (typeof parsed.exp !== "number" || parsed.exp < Date.now()) {
      return { ok: false, error: "Liên kết xuất Excel đã hết hạn (30 phút). Vui lòng hỏi lại Trợ lý AI để tạo file mới." }
    }
    if (!parsed.spec || !Array.isArray(parsed.spec.sheets) || parsed.spec.sheets.length === 0) {
      return { ok: false, error: "Dữ liệu bảng tính trống." }
    }
    return { ok: true, spec: parsed.spec }
  } catch {
    return { ok: false, error: "Không giải mã được dữ liệu bảng tính." }
  }
}

function sanitizeSheetName(name: string, usedNames: Set<string>, idx: number): string {
  const cleaned = (name || `Sheet ${idx + 1}`)
    .replace(/[\\/?*[\]:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 28) || `Sheet ${idx + 1}`
  let candidate = cleaned
  let n = 2
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${cleaned.slice(0, 25)} ${n++}`
  }
  usedNames.add(candidate.toLowerCase())
  return candidate
}

export function sanitizeExcelFileName(name: string): string {
  const base = (name || "Bao_cao_AI")
    .replace(/[\\/:*?"<>|\r\n\t]+/g, "-")
    .replace(/\s+/g, "_")
    .replace(/\.xlsx$/i, "")
    .trim()
    .slice(0, 110)
  return `${base || "Bao_cao_AI"}.xlsx`
}

export async function buildExcelBuffer(spec: ExcelWorkbookSpec): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  wb.creator = "Rubber ERP AI Assistant"
  wb.created = new Date()

  const usedSheetNames = new Set<string>()
  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: "thin", color: { argb: "FFCBD5E1" } },
    left: { style: "thin", color: { argb: "FFCBD5E1" } },
    bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
    right: { style: "thin", color: { argb: "FFCBD5E1" } },
  }

  spec.sheets.forEach((sheetSpec, idx) => {
    const sheetName = sanitizeSheetName(sheetSpec.name, usedSheetNames, idx)
    const ws = wb.addWorksheet(sheetName)
    const cols = sheetSpec.columns
    const colCount = Math.max(1, cols.length)

    let currentRow = 1

    if (spec.factoryName) {
      const r = ws.getRow(currentRow)
      r.getCell(1).value = spec.factoryName.toUpperCase()
      r.getCell(1).font = { name: "Arial", size: 10, bold: true, color: { argb: "FF15803D" } }
      if (colCount > 1) ws.mergeCells(currentRow, 1, currentRow, colCount)
      currentRow++
    }

    if (sheetSpec.title) {
      const r = ws.getRow(currentRow)
      r.getCell(1).value = sheetSpec.title
      r.getCell(1).font = { name: "Arial", size: 13, bold: true, color: { argb: "FF0F172A" } }
      r.height = 22
      if (colCount > 1) ws.mergeCells(currentRow, 1, currentRow, colCount)
      currentRow++
    }

    const subText = [
      sheetSpec.subtitle || "",
      spec.generatedAtVN ? `Xuất lúc: ${spec.generatedAtVN}` : "",
    ]
      .filter(Boolean)
      .join(" · ")

    if (subText) {
      const r = ws.getRow(currentRow)
      r.getCell(1).value = subText
      r.getCell(1).font = { name: "Arial", size: 9.5, italic: true, color: { argb: "FF475569" } }
      if (colCount > 1) ws.mergeCells(currentRow, 1, currentRow, colCount)
      currentRow++
    }

    if (currentRow > 1) currentRow++ // dòng trống ngăn cách

    // Header row
    const headerRowIndex = currentRow
    const headerRow = ws.getRow(headerRowIndex)
    headerRow.height = 26
    cols.forEach((col, cIdx) => {
      const cell = headerRow.getCell(cIdx + 1)
      cell.value = col.header
      cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } }
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF15803D" } }
      cell.alignment = { vertical: "middle", horizontal: col.align || "center", wrapText: true }
      cell.border = thinBorder
    })
    currentRow++

    // Data rows
    const maxLengths = cols.map((c) => Math.max(c.header.length + 2, c.width || 12))
    sheetSpec.rows.forEach((rowData, rIdx) => {
      const row = ws.getRow(currentRow)
      const isAlt = rIdx % 2 === 1
      cols.forEach((col, cIdx) => {
        const val = rowData[col.key] ?? ""
        const cell = row.getCell(cIdx + 1)
        cell.value = val
        cell.font = { name: "Arial", size: 10, color: { argb: "FF1E293B" } }
        if (isAlt) {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } }
        }
        cell.alignment = {
          vertical: "middle",
          horizontal: col.align || (typeof val === "number" ? "right" : "left"),
          wrapText: true,
        }
        if (col.numFmt && typeof val === "number") {
          cell.numFmt = col.numFmt
        }
        cell.border = thinBorder

        const strLen = String(val ?? "").length
        if (strLen + 2 > maxLengths[cIdx]) {
          maxLengths[cIdx] = Math.min(48, strLen + 2)
        }
      })
      currentRow++
    })

    // Totals row
    if (sheetSpec.totalsRow) {
      const tRow = ws.getRow(currentRow)
      tRow.height = 22
      cols.forEach((col, cIdx) => {
        const val = sheetSpec.totalsRow?.[col.key] ?? ""
        const cell = tRow.getCell(cIdx + 1)
        cell.value = val
        cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FF065F46" } }
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFECFDF5" } }
        cell.alignment = {
          vertical: "middle",
          horizontal: col.align || (typeof val === "number" ? "right" : "left"),
        }
        if (col.numFmt && typeof val === "number") {
          cell.numFmt = col.numFmt
        }
        cell.border = {
          ...thinBorder,
          top: { style: "medium", color: { argb: "FF15803D" } },
          bottom: { style: "medium", color: { argb: "FF15803D" } },
        }
      })
    }

    // Column widths + freeze header
    cols.forEach((col, cIdx) => {
      ws.getColumn(cIdx + 1).width = col.width ? Math.max(col.width, Math.min(48, maxLengths[cIdx])) : Math.max(10, Math.min(48, maxLengths[cIdx]))
    })
    ws.views = [{ state: "frozen", ySplit: headerRowIndex }]
  })

  const arrayBuffer = await wb.xlsx.writeBuffer()
  return Buffer.from(arrayBuffer)
}
