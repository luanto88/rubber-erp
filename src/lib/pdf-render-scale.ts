"use client"

// Độ nét khi vẽ trang PDF bằng pdf.js lên canvas — dùng chung mọi màn xem / ký PDF (sửa 2026-11-30: PDF mờ trên mobile).
// Nguyên nhân mờ cũ: tỉ lệ điểm ảnh bị chặn ở 2 (điện thoại thường 3), kích thước CSS lẻ so với bitmap làm tròn xuống
// (trình duyệt phải co giãn lại), pinch-zoom chỉ phóng to ảnh bitmap có sẵn.

import { useEffect, useState } from "react"

/** Cạnh tối đa của 1 canvas (an toàn mọi trình duyệt). */
export const PDF_CANVAS_MAX_EDGE = 8192
/** Diện tích tối đa 1 canvas (iOS Safari ≈ 16,7 triệu điểm ảnh). */
export const PDF_CANVAS_MAX_AREA = 16_000_000
/** Tỉ lệ điểm ảnh tối đa dùng khi vẽ (DPR 3 của điện thoại × zoom pinch tối đa). */
const MAX_RATIO = 6

/**
 * Tỉ lệ điểm ảnh khi vẽ 1 khung có kích thước CSS cssW × cssH:
 * `min(DPR, 3) × zoom` (zoom = mức pinch của trình duyệt), kẹp theo cạnh + diện tích canvas tối đa.
 */
export function computeRenderRatio(cssW: number, cssH: number, dpr?: number, zoom = 1): number {
  const d = Math.min(Math.max(dpr ?? (typeof window !== "undefined" ? window.devicePixelRatio : 1) ?? 1, 1), 3)
  let ratio = Math.min(MAX_RATIO, d * Math.max(1, zoom))
  if (cssW <= 0 || cssH <= 0) return ratio
  const longEdge = Math.max(cssW, cssH)
  if (longEdge * ratio > PDF_CANVAS_MAX_EDGE) ratio = PDF_CANVAS_MAX_EDGE / longEdge
  if (cssW * cssH * ratio * ratio > PDF_CANVAS_MAX_AREA) ratio = Math.sqrt(PDF_CANVAS_MAX_AREA / (cssW * cssH))
  return Math.max(ratio, 0.5)
}

/**
 * Kích thước canvas (điểm ảnh thật) + tỉ lệ pdf.js cho 1 trang khổ `pageW × pageH` (point) hiển thị ở `cssScale`.
 * CSS làm tròn số nguyên; bitmap = CSS × ratio làm tròn ⇒ trình duyệt không phải co giãn lại.
 */
export function pdfCanvasPlan(pageW: number, pageH: number, cssScale: number, zoom = 1) {
  const cssW = Math.max(1, Math.round(pageW * cssScale))
  const cssH = Math.max(1, Math.round(pageH * cssScale))
  const ratio = computeRenderRatio(cssW, cssH, undefined, zoom)
  const pxW = Math.max(1, Math.round(cssW * ratio))
  const pxH = Math.max(1, Math.round(cssH * ratio))
  return { cssW, cssH, pxW, pxH, renderScale: pxW / pageW }
}

/**
 * Đặt canvas SỐNG (đang gắn DOM) để vẽ 1 trang ở `cssScale` (px CSS / point) cho nét: bitmap = CSS × tỉ lệ điểm ảnh,
 * khung hiển thị giữ đúng CSS (style + data-css-w/h). Trả viewport pdf.js đã nhân tỉ lệ để truyền cho `page.render`.
 * Toạ độ kéo-thả của các màn ký vẫn tính theo px CSS — đọc bằng `canvasCssSize`, KHÔNG đọc `canvas.width`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function prepareSharpCanvas(page: any, canvas: HTMLCanvasElement, cssScale: number, zoom = 1) {
  const base = page.getViewport({ scale: 1 }) as { width: number; height: number }
  const plan = pdfCanvasPlan(base.width, base.height, cssScale, zoom)
  const viewport = page.getViewport({ scale: plan.renderScale })
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  canvas.style.width = `${plan.cssW}px`
  canvas.style.height = `${plan.cssH}px`
  canvas.dataset.cssW = String(plan.cssW)
  canvas.dataset.cssH = String(plan.cssH)
  return { viewport, cssW: plan.cssW, cssH: plan.cssH }
}

/** Kích thước hiển thị (px CSS) của canvas đã chuẩn bị bằng `prepareSharpCanvas` (dự phòng: kích thước bitmap). */
export function canvasCssSize(canvas: HTMLCanvasElement | null | undefined): { w: number; h: number } {
  if (!canvas) return { w: 0, h: 0 }
  const w = Number(canvas.dataset.cssW)
  const h = Number(canvas.dataset.cssH)
  return { w: Number.isFinite(w) && w > 0 ? w : canvas.width, h: Number.isFinite(h) && h > 0 ? h : canvas.height }
}

/**
 * Mức pinch-zoom hiện tại của trình duyệt (visualViewport.scale), làm tròn bậc 0,5 và chờ 250 ms sau khi ngừng
 * phóng — đổi giá trị ⇒ vẽ lại trang đang thấy cho nét. Máy tính / không hỗ trợ ⇒ luôn 1.
 */
export function usePinchZoom(): number {
  const [zoom, setZoom] = useState(1)
  useEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null
    if (!vv) return
    let t: number | undefined
    const onResize = () => {
      window.clearTimeout(t)
      t = window.setTimeout(() => {
        const z = Math.min(4, Math.max(1, Math.round((vv.scale || 1) * 2) / 2))
        setZoom((cur) => (cur === z ? cur : z))
      }, 250)
    }
    vv.addEventListener("resize", onResize)
    return () => {
      window.clearTimeout(t)
      vv.removeEventListener("resize", onResize)
    }
  }, [])
  return zoom
}
