// Đóng dấu "HẾT HIỆU LỰC" lên PDF tài liệu ISO bị thay thế khi phê duyệt bản soát xét.
// Server-only (pdf-lib + pdfjs + fs). Tách khỏi route restamp-pdf để script kiểm tra gọi thẳng được.
//
// Quy cách (chốt 2026-12-15):
//  - Header: "Ngày hiệu lực: …" → "Ngày hết hiệu lực: <ngày>", "Tình trạng: …" → "Tình trạng: Hết hiệu lực" (đỏ).
//    Chỉ phủ trắng đúng ĐOẠN chữ của ô đó (không phủ cả dòng gộp theo toạ độ Y — bug cũ xoá đường kẻ bảng
//    và che chữ ô bên cạnh), khung trắng nằm trong thân chữ, chữ mới tự co cho vừa.
//  - Chân trang hồ sơ con "MÃ (lần-ngày) Có hiệu lực" → "MÃ (lần-ngày hết hiệu lực)", KHÔNG ghi chữ trạng thái.
//  - Dấu: khung + chữ đỏ 38 × 13 mm, nền trong suốt, mờ 45 %, hoà trộn Multiply (trông như chìm dưới chữ,
//    hiện cả trên PDF scan), xoay theo đường chéo trang, đặt giữa mọi trang.
import fs from "fs"
import path from "path"
import { pathToFileURL } from "url"
import { BlendMode, degrees, rgb, type PDFDocument, type PDFFont, type PDFPage } from "pdf-lib"

type PdfjsTextItem = {
  str: string
  transform: number[]
  width: number
  height: number
}

/** Đoạn chữ liền nhau trên 1 dòng (cùng 1 ô bảng) — tính theo toạ độ pdfjs. */
type TextSegment = {
  text: string
  minX: number
  maxX: number
  baseline: number
  fontSize: number
}

const RED = rgb(0.85, 0, 0)
const BLACK = rgb(0, 0, 0)
const WHITE = rgb(1, 1, 1)

export function normalizeInvalidationText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
}

/**
 * Gom item thành dòng (baseline ±2) rồi tách dòng thành ĐOẠN theo khoảng hở ngang: hở lớn hơn
 * max(8pt, 0,9 × cỡ chữ) coi như sang ô khác. Nhờ vậy "CSR 10 & CSR 20" và "Tình trạng: …" cùng độ cao
 * nhưng khác ô sẽ thành 2 đoạn riêng.
 */
export function buildTextSegments(items: PdfjsTextItem[]): TextSegment[] {
  const rows: PdfjsTextItem[][] = []
  const sorted = items
    .filter((it) => it.str && it.str.trim())
    .sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4])
  for (const it of sorted) {
    const row = rows.find((r) => Math.abs(r[0].transform[5] - it.transform[5]) <= 2)
    if (row) row.push(it)
    else rows.push([it])
  }

  const segments: TextSegment[] = []
  for (const row of rows) {
    row.sort((a, b) => a.transform[4] - b.transform[4])
    let cur: { items: PdfjsTextItem[]; text: string; minX: number; maxX: number } | null = null
    const flush = () => {
      if (!cur) return
      const fontSize = Math.max(...cur.items.map((i) => i.height || 10))
      segments.push({
        text: cur.text.replace(/\s+/g, " ").trim(),
        minX: cur.minX,
        maxX: cur.maxX,
        baseline: Math.min(...cur.items.map((i) => i.transform[5])),
        fontSize,
      })
      cur = null
    }
    for (const it of row) {
      const x = it.transform[4]
      const fs = it.height || 10
      if (cur) {
        const gap = x - cur.maxX
        if (gap > Math.max(8, fs * 0.9)) flush()
      }
      if (!cur) {
        cur = { items: [it], text: it.str, minX: x, maxX: x + (it.width || 0) }
      } else {
        const gap = x - cur.maxX
        cur.text += gap > fs * 0.15 && !cur.text.endsWith(" ") && !it.str.startsWith(" ") ? ` ${it.str}` : it.str
        cur.items.push(it)
        cur.maxX = Math.max(cur.maxX, x + (it.width || 0))
      }
    }
    flush()
  }
  return segments
}

export type InvalidationReplacement = {
  /** Các phần chữ vẽ nối tiếp (để "Hết hiệu lực" đỏ, nhãn đen). */
  parts: Array<{ text: string; color: ReturnType<typeof rgb> }>
  /** Căn: header căn trái theo đoạn gốc, chân trang căn giữa đoạn gốc. */
  align: "left" | "center"
  /** Cho phép chữ mới rộng hơn đoạn gốc tối đa bao nhiêu lần (vẫn chặn bởi đoạn kế bên). */
  growRatio: number
}

const FOOTER_STATUS_RE = /(co hieu luc|cho xem xet|cho phe duyet|tra ve|phe duyet tu choi|het hieu luc)/

export function getInvalidationReplacement(
  segmentText: string,
  maTl: string,
  revision: string,
  expiredDate: string,
): InvalidationReplacement | null {
  const norm = normalizeInvalidationText(segmentText)
  // Đã đóng dấu trước đó: chữ cũ vẫn còn dưới khung trắng nên đoạn gộp cả chữ cũ lẫn chữ mới.
  if (!norm || norm.includes("het hieu luc")) return null
  if (segmentText.includes(`${maTl} (${revision}-${expiredDate})`)) return null

  // Chân trang hồ sơ con: "MÃ (lần-ngày) <trạng thái>" — 1 đoạn có ngày trong ngoặc + chữ trạng thái.
  if (/\(\s*[^)]*\d{1,2}\/\d{1,2}\/\d{4}\s*\)/.test(segmentText) && FOOTER_STATUS_RE.test(norm) && !norm.startsWith("tinh trang")) {
    return { parts: [{ text: `${maTl} (${revision}-${expiredDate})`, color: BLACK }], align: "center", growRatio: 1.5 }
  }

  if (norm.startsWith("ngay hieu luc")) {
    return { parts: [{ text: `Ngày hết hiệu lực: ${expiredDate}`, color: BLACK }], align: "left", growRatio: 1.2 }
  }
  if (norm.startsWith("tinh trang") || norm.startsWith("trang thai")) {
    const label = norm.startsWith("trang thai") ? "Trạng thái: " : "Tình trạng: "
    return {
      parts: [
        { text: label, color: BLACK },
        { text: "Hết hiệu lực", color: RED },
      ],
      align: "left",
      growRatio: 1.2,
    }
  }
  return null
}

function partsWidth(font: PDFFont, parts: InvalidationReplacement["parts"], size: number): number {
  return parts.reduce((sum, p) => sum + font.widthOfTextAtSize(p.text, size), 0)
}

/** Thay chữ Ngày hiệu lực / Tình trạng / chân trang. Best effort: lỗi đọc chữ thì bỏ qua. */
export async function replaceInvalidatedPdfText(
  pdfDoc: PDFDocument,
  pdfBytes: ArrayBuffer | Uint8Array,
  font: PDFFont,
  maTl: string,
  revision: string,
  expiredDate: string,
): Promise<number> {
  let replaced = 0
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pdfjsLib: any = await import("pdfjs-dist/legacy/build/pdf.mjs")
    const cmapsDir = path.join(process.cwd(), "node_modules", "pdfjs-dist", "cmaps")
    const cMapUrl = fs.existsSync(cmapsDir) ? pathToFileURL(cmapsDir).href + "/" : undefined
    // Bản sao: pdfjs chuyển ArrayBuffer sang worker/giải phóng mảng gốc.
    const data = pdfBytes instanceof Uint8Array ? pdfBytes.slice() : new Uint8Array(pdfBytes.slice(0))
    const pdfJsDoc = await pdfjsLib.getDocument({
      data,
      disableWorker: true,
      useWorkerFetch: false,
      isEvalSupported: false,
      disableFontFace: true,
      ...(cMapUrl ? { cMapUrl, cMapPacked: true } : {}),
    }).promise
    const pages = pdfDoc.getPages()

    for (let pageIdx = 0; pageIdx < pdfJsDoc.numPages; pageIdx++) {
      const page = pages[pageIdx]
      if (!page) continue
      const pdfJsPage = await pdfJsDoc.getPage(pageIdx + 1)
      const textContent = await pdfJsPage.getTextContent()
      const { width: pageWidth, height: pageHeight } = page.getSize()
      const viewport = pdfJsPage.getViewport({ scale: 1 })
      const sx = viewport.width / pageWidth || 1
      const sy = viewport.height / pageHeight || 1
      const segments = buildTextSegments(textContent.items as PdfjsTextItem[])

      for (const seg of segments) {
        const rep = getInvalidationReplacement(seg.text, maTl, revision, expiredDate)
        if (!rep) continue

        const x = seg.minX / sx
        const segWidth = (seg.maxX - seg.minX) / sx
        const baseline = seg.baseline / sy
        const origSize = Math.max(seg.fontSize / sy, 6)

        // Bề rộng được phép: chặn bởi đoạn kế bên phải trên cùng dòng (ô khác) và mép trang.
        const nextOnRow = segments
          .filter((o) => o !== seg && Math.abs(o.baseline - seg.baseline) <= 2 && o.minX > seg.maxX)
          .sort((a, b) => a.minX - b.minX)[0]
        const rightLimit = nextOnRow ? nextOnRow.minX / sx - 4 : pageWidth - 12
        const maxWidth = rep.align === "center"
          ? segWidth
          : Math.max(segWidth, Math.min(segWidth * rep.growRatio, rightLimit - x))

        let size = origSize
        while (size > 6 && partsWidth(font, rep.parts, size) > maxWidth) size -= 0.25
        const textWidth = partsWidth(font, rep.parts, size)

        // Khung trắng: đúng bề ngang đoạn gốc, chiều dọc trong thân chữ (không chạm đường kẻ ô).
        page.drawRectangle({
          x: x - 0.5,
          y: baseline - origSize * 0.24,
          width: segWidth + 1,
          height: origSize * 1.06,
          color: WHITE,
          opacity: 1,
        })

        let drawX = rep.align === "center" ? x + (segWidth - textWidth) / 2 : x
        for (const part of rep.parts) {
          page.drawText(part.text, { x: drawX, y: baseline, size, font, color: part.color })
          drawX += font.widthOfTextAtSize(part.text, size)
        }
        replaced++
      }
    }
  } catch (error) {
    console.warn("[invalidated-pdf-stamp] không đọc được chữ PDF:", error instanceof Error ? error.message : error)
  }
  return replaced
}

const MM_TO_PT = 72 / 25.4
export const STAMP_BOX_WIDTH_PT = 38 * MM_TO_PT // ~107,7pt
export const STAMP_BOX_HEIGHT_PT = 13 * MM_TO_PT // ~36,9pt
const STAMP_BORDER_PT = 1.5
const STAMP_INNER_PADDING_PT = 3
export const STAMP_OPACITY = 0.45
const STAMP_TEXT = "HẾT HIỆU LỰC"

/** Toạ độ góc dưới-trái của khối bw×bh xoay θ (rad) sao cho tâm khối trùng (cx, cy). */
function rotatedOrigin(cx: number, cy: number, bw: number, bh: number, theta: number) {
  const cos = Math.cos(theta)
  const sin = Math.sin(theta)
  return {
    x: cx - (bw / 2) * cos + (bh / 2) * sin,
    y: cy - (bw / 2) * sin - (bh / 2) * cos,
    cos,
    sin,
  }
}

/** Khoảng cách giữa 2 dấu liền nhau dọc đường chéo (mép tới mép). */
export const STAMP_GAP_PT = 20 * MM_TO_PT // 2 cm
/** Chừa ở 2 đầu đường chéo để góc khung xoay không lẹm ra ngoài trang. */
const STAMP_DIAGONAL_MARGIN_PT = 15 * MM_TO_PT

function drawStampAt(page: PDFPage, font: PDFFont, cx: number, cy: number, theta: number, bw: number, bh: number) {
  const o = rotatedOrigin(cx, cy, bw, bh, theta)
  const rotate = degrees((theta * 180) / Math.PI)

  page.drawRectangle({
    x: o.x,
    y: o.y,
    width: bw,
    height: bh,
    rotate,
    borderColor: RED,
    borderWidth: STAMP_BORDER_PT,
    borderOpacity: STAMP_OPACITY,
    blendMode: BlendMode.Multiply,
  })

  const innerWidth = bw - 2 * (STAMP_BORDER_PT + STAMP_INNER_PADDING_PT)
  let fontSize = 18
  while (fontSize > 6 && font.widthOfTextAtSize(STAMP_TEXT, fontSize) > innerWidth) fontSize -= 0.5
  const textWidth = font.widthOfTextAtSize(STAMP_TEXT, fontSize)
  const glyphHeight = font.heightAtSize(fontSize)
  const descender = glyphHeight - font.heightAtSize(fontSize, { descender: false })
  // Toạ độ chân chữ trong hệ của khung (chưa xoay), rồi quay sang hệ trang.
  const lx = (bw - textWidth) / 2
  const ly = (bh - glyphHeight) / 2 + descender
  page.drawText(STAMP_TEXT, {
    x: o.x + lx * o.cos - ly * o.sin,
    y: o.y + lx * o.sin + ly * o.cos,
    size: fontSize,
    font,
    color: RED,
    rotate,
    opacity: STAMP_OPACITY,
    blendMode: BlendMode.Multiply,
  })
}

/**
 * Vị trí tâm các dấu dọc đường chéo dưới-trái → trên-phải: dấu cách nhau STAMP_GAP_PT,
 * cả dãy căn giữa đường chéo. Hàm thuần (để kiểm).
 */
export function diagonalStampCenters(width: number, height: number, bw: number, gap = STAMP_GAP_PT) {
  const diag = Math.hypot(width, height)
  const usable = diag - 2 * STAMP_DIAGONAL_MARGIN_PT
  const count = Math.max(1, Math.floor((usable + gap) / (bw + gap)))
  const total = count * bw + (count - 1) * gap
  const start = (diag - total) / 2 + bw / 2
  const centers: Array<{ x: number; y: number }> = []
  for (let i = 0; i < count; i++) {
    const s = start + i * (bw + gap)
    centers.push({ x: (s / diag) * width, y: (s / diag) * height })
  }
  return centers
}

export function stampInvalidatedWatermark(page: PDFPage, font: PDFFont) {
  const { width, height } = page.getSize()
  const bw = Math.min(STAMP_BOX_WIDTH_PT, width - 24)
  const bh = STAMP_BOX_HEIGHT_PT
  const theta = Math.atan2(height, width) // đường chéo dưới-trái → trên-phải
  for (const c of diagonalStampCenters(width, height, bw)) drawStampAt(page, font, c.x, c.y, theta, bw, bh)
}

export function stampPdfInvalidatedMark(pdfDoc: PDFDocument, font: PDFFont) {
  for (const page of pdfDoc.getPages()) stampInvalidatedWatermark(page, font)
}
