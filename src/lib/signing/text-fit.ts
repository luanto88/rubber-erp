/**
 * Helper tính toán kích thước khung bao tự co giãn vừa khít (Auto-Fit Snug Box)
 * cho khối Họ tên và Chức vụ trong canvas đặt vị trí chữ ký.
 */

let sharedCanvasContext: CanvasRenderingContext2D | null = null

/**
 * Đo bề rộng chuỗi văn bản theo font chữ và kích thước (pixel).
 * Kết hợp đo trên Canvas 2D thật (khi ở browser) và công thức xấp xỉ dự phòng khi SSR.
 */
export function measureTextWidth(
  text: string,
  fontSizePx: number,
  fontWeight: "normal" | "bold" = "normal",
  fontFamily = '"Times New Roman", Times, serif',
): number {
  if (!text) return 0
  if (typeof document !== "undefined") {
    if (!sharedCanvasContext) {
      const c = document.createElement("canvas")
      sharedCanvasContext = c.getContext("2d")
    }
    if (sharedCanvasContext) {
      sharedCanvasContext.font = `${fontWeight} ${fontSizePx}px ${fontFamily}`
      return sharedCanvasContext.measureText(text).width
    }
  }
  // Công thức dự phòng: Times New Roman trung bình ~0.52em đối với chữ thường, ~0.65em chữ hoa
  const avgCharWidth = fontWeight === "bold" ? fontSizePx * 0.58 : fontSizePx * 0.52
  return Math.ceil(text.length * avgCharWidth)
}

export type SnugBoxSize = {
  w: number
  h: number
}

/**
 * Tính toán kích thước w, h vừa khít text (canvas pixel hoặc PDF point khi scale = 1.0).
 *
 * @param text - Nội dung chữ (họ tên, chức vụ hoặc tiền tố)
 * @param type - "name" (chữ đậm/thường 13pt), "chuc_vu" (13pt), hoặc "prefix" (10pt)
 * @param scale - Tỉ lệ phóng đại canvas so với khổ PDF (1.0 cho point PDF, thường 1.5 cho canvas)
 * @param fontSizePt - Cỡ font point chuẩn (mặc định 13pt cho name/chuc_vu, 10pt cho prefix)
 */
export function computeSnugBoxSize(
  text: string | null | undefined,
  type: "name" | "chuc_vu" | "prefix",
  scale = 1.0,
  fontSizePt?: number,
): SnugBoxSize {
  const fallbackText = type === "name" ? "Người ký" : type === "chuc_vu" ? "Chức vụ" : "KT."
  const content = (text || fallbackText).trim()
  const resolvedPt = fontSizePt ?? (type === "prefix" ? 10 : 13)
  const fontSizePx = resolvedPt * scale
  const isBold = type === "name"

  const measuredWidth = measureTextWidth(
    content,
    fontSizePx,
    isBold ? "bold" : "normal",
    '"Times New Roman", Times, serif',
  )

  // Đệm gọn ~6pt mỗi bên (icon mắt đã chuyển ra ngoài góc trái trên, núm co giãn ra ngoài góc phải dưới)
  const padX = Math.ceil(12 * scale)
  const minW = Math.ceil((type === "prefix" ? 26 : 44) * scale)
  const snugW = Math.max(minW, Math.ceil(measuredWidth + padX))

  // Chiều cao vừa đúng 1 dòng chữ + lề trên/dưới gọn
  const minH = Math.ceil((type === "prefix" ? 14 : 17) * scale)
  const snugH = Math.max(minH, Math.ceil(fontSizePx * 1.2 + 3 * scale))

  return { w: snugW, h: snugH }
}

/**
 * Tính khung chữ nhật (đơn vị POINT PDF, gốc dưới-trái) ôm sát nội dung chữ, căn giữa ngang
 * trong `containerBox` và kẹp gọn không vượt quá kích thước khung chứa.
 */
export function computeSnugTextRectPt(
  text: string | null | undefined,
  type: "name" | "chuc_vu" | "prefix",
  containerBox: { x: number; y: number; width: number; height: number },
  yPt: number,
  fontSizePt?: number,
): { x: number; y: number; width: number; height: number } {
  const { w, h } = computeSnugBoxSize(text, type, 1.0, fontSizePt)
  const width = Math.min(containerBox.width, Math.max(Math.min(24, containerBox.width), w))
  const height = Math.min(containerBox.height, Math.max(Math.min(12, containerBox.height), h))
  const x = containerBox.x + Math.max(0, (containerBox.width - width) / 2)
  const y = Math.min(Math.max(yPt, containerBox.y), containerBox.y + Math.max(0, containerBox.height - height))
  return { x, y, width, height }
}

/**
 * Thuật toán co cỡ chữ tự động (Auto-Shrink Font Size) theo Quy tắc 7.
 * Đo bề rộng text thực tế so với bề rộng khung chữ nhật, tự động giảm cỡ chữ
 * từ initialSizePt (13pt) xuống tối thiểu minSizePt (9pt) để text không bị cắt cụt.
 */
export function computeAutoFitFontSize(
  text: string | null | undefined,
  boxWidthPx: number,
  isBold = false,
  initialSizePt = 13,
  minSizePt = 9,
  scale = 1.0,
): { fontSizePt: number; fontSizePx: number; isTruncated: boolean } {
  const content = (text || "").trim()
  if (!content || boxWidthPx <= 0) {
    return { fontSizePt: initialSizePt, fontSizePx: initialSizePt * scale, isTruncated: false }
  }

  // Padding lề an toàn: 12px
  const targetWidth = Math.max(20, boxWidthPx - 12)

  for (let pt = initialSizePt; pt >= minSizePt; pt -= 0.5) {
    const px = pt * scale
    const measured = measureTextWidth(content, px, isBold ? "bold" : "normal")
    if (measured <= targetWidth) {
      return { fontSizePt: pt, fontSizePx: px, isTruncated: false }
    }
  }

  const minPx = minSizePt * scale
  const finalMeasured = measureTextWidth(content, minPx, isBold ? "bold" : "normal")
  return {
    fontSizePt: minSizePt,
    fontSizePx: minPx,
    isTruncated: finalMeasured > targetWidth,
  }
}
