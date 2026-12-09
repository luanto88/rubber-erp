// Quy chuẩn QR thống nhất cho cả Văn bản nội bộ và ISO (Client + Server).
//
// NGUỒN SỰ THẬT DUY NHẤT (2026-12-09):
// - Khung QR đặt tại màn "Cài đặt vị trí ký" (`mau-vi-tri`) là VÙNG CHO PHÉP (có thể là hình
//   chữ nhật hoặc hình vuông, tối thiểu 8 mm mỗi chiều).
// - Khi ký (lượt ký đầu tiên), người ký di chuyển và co giãn mã QR BÊN TRONG vùng cho phép đó.
//   Mã QR LUÔN cố định là HÌNH VUÔNG (tỉ lệ 1:1), cạnh tối thiểu 8 mm và tối đa bằng cạnh ngắn
//   của vùng cho phép (không ép trần 25 mm).
// - Hệ toạ độ: point PDF (1 inch = 72 pt = 25.4 mm), gốc dưới-trái (khớp pdf-lib).
//
// File THUẦN TypeScript (không import pdf-lib / fs / React) để dùng chung giữa UI và Server.

export type QrRectPt = {
  x: number
  y: number
  width: number
  height: number
}

export type QrPageDimPt = {
  w: number
  h: number
}

/** Hệ số quy đổi milimet sang point PDF (72 pt / 25.4 mm). */
export const PT_PER_MM = 72 / 25.4

/** Cạnh QR tối thiểu (mm) — thống nhất cho Văn bản, ISO tài liệu và ISO thực hiện. */
export const QR_MIN_MM = 8

/** Cạnh QR tối thiểu theo point PDF (8 mm ≈ 22.677 pt). */
export const QR_MIN_PT = QR_MIN_MM * PT_PER_MM

/** Cạnh QR mặc định khi đặt mới (mm) — thống nhất 12 mm × 12 mm trên tất cả module. */
export const QR_DEFAULT_MM = 12

/** Cạnh QR mặc định theo point PDF (12 mm ≈ 34.016 pt). */
export const QR_DEFAULT_PT = QR_DEFAULT_MM * PT_PER_MM

/** Quy đổi mm → pt. */
export function mmToPt(mm: number): number {
  return mm * PT_PER_MM
}

/** Quy đổi pt → mm (làm tròn để hiển thị nhãn UI). */
export function ptToMm(pt: number): number {
  if (!Number.isFinite(pt) || pt <= 0) return 0
  return Math.round(pt / PT_PER_MM)
}

/**
 * Chuẩn hoá VÙNG CHO PHÉP của QR (khung người soạn thảo vẽ ở `mau-vi-tri`):
 * - Mỗi chiều tối thiểu `QR_MIN_PT` (8 mm) để chứa được mã QR vuông nhỏ nhất.
 * - Nằm trọn trong kích thước trang PDF.
 */
export function normalizeQrRegion(rect: QrRectPt, pageDim: QrPageDimPt): QrRectPt {
  const pageW = pageDim.w > 0 ? pageDim.w : 595.28
  const pageH = pageDim.h > 0 ? pageDim.h : 841.89
  const minW = Math.min(QR_MIN_PT, pageW)
  const minH = Math.min(QR_MIN_PT, pageH)
  const width = Math.min(Math.max(Number.isFinite(rect.width) ? rect.width : minW, minW), pageW)
  const height = Math.min(Math.max(Number.isFinite(rect.height) ? rect.height : minH, minH), pageH)
  const x = Math.min(Math.max(Number.isFinite(rect.x) ? rect.x : 0, 0), Math.max(0, pageW - width))
  const y = Math.min(Math.max(Number.isFinite(rect.y) ? rect.y : 0, 0), Math.max(0, pageH - height))
  return { x, y, width, height }
}

/**
 * Khởi tạo hình vuông QR mặc định nằm giữa vùng cho phép.
 * Luôn giới hạn kích thước khởi tạo tối đa bằng `QR_DEFAULT_PT` (12 mm × 12 mm) để kể cả khi
 * người ký bỏ sót một phụ lục trong bộ ISO nhiều biểu mẫu (và khung mẫu cũ rộng hơn), mã QR
 * in ra vẫn gọn gàng 12 mm; người ký vẫn có thể chủ động kéo phóng to hết vùng hoặc thu nhỏ về 8 mm.
 */
export function initSquareQrInRegion(region: QrRectPt): QrRectPt {
  const maxSide = Math.min(region.width, region.height)
  if (!(maxSide > 0)) {
    return { x: region.x, y: region.y, width: QR_DEFAULT_PT, height: QR_DEFAULT_PT }
  }
  const side = Math.min(QR_DEFAULT_PT, maxSide)
  return {
    x: region.x + (region.width - side) / 2,
    y: region.y + (region.height - side) / 2,
    width: side,
    height: side,
  }
}

/**
 * Kẹp 1 khung QR bất kỳ thành HÌNH VUÔNG 1:1 nằm trọn trong `region`:
 * - Cạnh `side` ∈ `[min(QR_MIN_PT, maxSide), maxSide]` với `maxSide = min(region.width, region.height)`.
 * - Không áp trần 25 mm — cho phép co giãn tự do tới hết không gian vùng cho phép.
 * - Dùng chung ở cả UI lúc kéo/co giãn lẫn Server khi sanitize & đóng dấu PDF.
 */
export function clampSquareQrInRegion(rect: QrRectPt, region: QrRectPt): QrRectPt {
  const maxSide = Math.min(region.width, region.height)
  if (!(maxSide > 0)) return initSquareQrInRegion(region)

  const minSide = Math.min(QR_MIN_PT, maxSide)
  const rawSide = Math.min(
    Number.isFinite(rect.width) ? rect.width : maxSide,
    Number.isFinite(rect.height) ? rect.height : maxSide,
  )
  const side = Math.min(maxSide, Math.max(minSide, rawSide))
  const x = Math.min(
    Math.max(Number.isFinite(rect.x) ? rect.x : region.x, region.x),
    region.x + region.width - side,
  )
  const y = Math.min(
    Math.max(Number.isFinite(rect.y) ? rect.y : region.y, region.y),
    region.y + region.height - side,
  )
  return { x, y, width: side, height: side }
}

/**
 * Kẹp QR vuông nằm trọn trong toàn trang (dùng cho fallback không có khung mẫu).
 */
export function clampSquareQrOnPage(rect: QrRectPt, pageDim: QrPageDimPt): QrRectPt {
  const pageRegion: QrRectPt = {
    x: 0,
    y: 0,
    width: pageDim.w > 0 ? pageDim.w : 595.28,
    height: pageDim.h > 0 ? pageDim.h : 841.89,
  }
  return clampSquareQrInRegion(rect, pageRegion)
}

/**
 * Tính toạ độ vuông hiệu lực cho 1 khung QR mẫu (có hoặc chưa có `layout` của người ký).
 */
export function resolveEffectiveQrSquare(
  box: QrRectPt & { layout?: QrRectPt | null },
): QrRectPt {
  if (box.layout) {
    return clampSquareQrInRegion(box.layout, box)
  }
  return initSquareQrInRegion(box)
}

export type QrPctBox = {
  xPct: number
  yPct: number
  wPct: number
  hPct: number
}

/**
 * Kích thước `{ wPct, hPct }` tương ứng hình vuông mặc định 12 mm × 12 mm trên đúng khổ trang.
 * Đảm bảo khung QR đặt mới luôn vuông 1:1 bất kể A4 dọc, A4 ngang hay A3.
 */
export function defaultSquareQrPct(pageDim: QrPageDimPt): { wPct: number; hPct: number } {
  const pageW = pageDim.w > 0 ? pageDim.w : 595.28
  const pageH = pageDim.h > 0 ? pageDim.h : 841.89
  const sidePt = Math.min(QR_DEFAULT_PT, pageW, pageH)
  return {
    wPct: (sidePt / pageW) * 100,
    hPct: (sidePt / pageH) * 100,
  }
}

/**
 * Chuẩn hoá 1 khung QR ở đơn vị % trên màn Cài đặt vị trí (`mau-vi-tri`) thành HÌNH VUÔNG 1:1:
 * - Quy đổi `% → pt`, lấy cạnh ngắn (tối thiểu `QR_MIN_PT` = 8 mm, tối đa cạnh ngắn trang),
 * - Giữ nguyên tâm khung (kẹp trọn trong 0..100%), rồi quy đổi lại `%`.
 * - Tự động nắn các mẫu cũ hình chữ nhật về hình vuông hợp lệ.
 */
export function normalizeSquareQrPct(box: QrPctBox, pageDim: QrPageDimPt): QrPctBox {
  const pageW = pageDim.w > 0 ? pageDim.w : 595.28
  const pageH = pageDim.h > 0 ? pageDim.h : 841.89
  const wPt = (box.wPct / 100) * pageW
  const hPt = (box.hPct / 100) * pageH
  const maxSide = Math.min(pageW, pageH)
  const minSide = Math.min(QR_MIN_PT, maxSide)
  const sidePt = Math.min(maxSide, Math.max(minSide, Math.min(wPt, hPt)))

  const cxPt = (box.xPct / 100) * pageW + wPt / 2
  const cyPt = (box.yPct / 100) * pageH + hPt / 2
  const xPt = Math.min(Math.max(0, cxPt - sidePt / 2), Math.max(0, pageW - sidePt))
  const yPt = Math.min(Math.max(0, cyPt - sidePt / 2), Math.max(0, pageH - sidePt))

  return {
    xPct: (xPt / pageW) * 100,
    yPct: (yPt / pageH) * 100,
    wPct: (sidePt / pageW) * 100,
    hPct: (sidePt / pageH) * 100,
  }
}

/**
 * Đưa 1 khung QR nạp từ mẫu cũ về đúng cỡ mặc định vuông 12 mm × 12 mm (`QR_DEFAULT_PT`),
 * giữ nguyên tâm vị trí (kẹp gọn trong 0..100%) và neo trang.
 */
export function resetSquareQrPctToDefault(box: QrPctBox, pageDim: QrPageDimPt): QrPctBox {
  const pageW = pageDim.w > 0 ? pageDim.w : 595.28
  const pageH = pageDim.h > 0 ? pageDim.h : 841.89
  const wPt = (box.wPct / 100) * pageW
  const hPt = (box.hPct / 100) * pageH
  const sidePt = Math.min(QR_DEFAULT_PT, pageW, pageH)

  const cxPt = (box.xPct / 100) * pageW + wPt / 2
  const cyPt = (box.yPct / 100) * pageH + hPt / 2
  const xPt = Math.min(Math.max(0, cxPt - sidePt / 2), Math.max(0, pageW - sidePt))
  const yPt = Math.min(Math.max(0, cyPt - sidePt / 2), Math.max(0, pageH - sidePt))

  return {
    xPct: (xPt / pageW) * 100,
    yPct: (yPt / pageH) * 100,
    wPct: (sidePt / pageW) * 100,
    hPct: (sidePt / pageH) * 100,
  }
}
