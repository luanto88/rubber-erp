"use client"

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { Maximize2, Minus, Plus } from "lucide-react"

/**
 * Phóng to / thu nhỏ trang PDF trong màn ký (2026-12-06).
 *
 * Canvas trang vẽ cố định (1.35–1.5 px/pt) nên trên điện thoại rộng hơn màn hình; trình duyệt không thu nhỏ dưới 100%
 * và khung kéo-thả chặn cử chỉ 2 ngón. Cách làm: bọc trang trong `SignZoomFrame` (`transform: scale(zoom)`), toạ độ
 * khung ký vẫn theo canvas GỐC ⇒ logic quy đổi pt không đổi. Mọi `<Draggable>` / `<Resizable>` bên trong phải nhận
 * `scale={zoom}` (lấy qua `useSignZoomValue()`); handler tự viết lấy `clientX` thì chia cho zoom.
 */

export const SIGN_ZOOM_MIN = 0.35
export const SIGN_ZOOM_MAX = 3

const clampZoom = (z: number) => Math.min(SIGN_ZOOM_MAX, Math.max(SIGN_ZOOM_MIN, Math.round(z * 100) / 100))

const SignZoomContext = createContext(1)

/** Hệ số phóng hiện tại (1 nếu không nằm trong `SignZoomProvider`). */
export function useSignZoomValue(): number {
  return useContext(SignZoomContext)
}

export function SignZoomProvider({ zoom, children }: { zoom: number; children: ReactNode }) {
  return <SignZoomContext.Provider value={zoom}>{children}</SignZoomContext.Provider>
}

/**
 * State phóng + ref vùng cuộn. `contentWidth` = bề rộng canvas gốc (px). Khi bề rộng đổi (mở trang khác khổ / mở màn),
 * tự "vừa bề ngang" (không phóng quá 100% trên máy tính). Pinch 2 ngón và Ctrl + lăn chuột trên vùng cuộn đổi zoom;
 * 1 ngón vẫn kéo khung / cuộn như cũ.
 */
export function useSignZoom(contentWidth: number) {
  const [zoom, setZoomState] = useState(1)
  // Callback ref: vùng cuộn có thể gắn muộn (sau khi tải xong) ⇒ effect pinch chạy lại khi phần tử có thật.
  const [areaEl, setAreaEl] = useState<HTMLDivElement | null>(null)
  const areaRef = useCallback((el: HTMLDivElement | null) => setAreaEl(el), [])
  const zoomRef = useRef(1)
  useEffect(() => {
    zoomRef.current = zoom
  }, [zoom])

  const setZoom = useCallback((z: number) => setZoomState(clampZoom(z)), [])

  const fit = useCallback(() => {
    const el = areaEl
    if (!el || !(contentWidth > 0)) return
    const style = window.getComputedStyle(el)
    const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0)
    const avail = el.clientWidth - pad - 4
    if (avail <= 0) return
    setZoomState(clampZoom(Math.min(1, avail / contentWidth)))
  }, [contentWidth, areaEl])

  // Vừa bề ngang mỗi khi khổ trang đổi.
  const lastFitWidth = useRef(0)
  useEffect(() => {
    if (!areaEl || !(contentWidth > 0) || Math.abs(lastFitWidth.current - contentWidth) < 1) return
    lastFitWidth.current = contentWidth
    const id = window.requestAnimationFrame(fit)
    return () => window.cancelAnimationFrame(id)
  }, [contentWidth, fit, areaEl])

  // Pinch 2 ngón + Ctrl/⌘ + lăn chuột.
  useEffect(() => {
    const el = areaEl
    if (!el) return
    let startDist = 0
    let startZoom = 1
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        startDist = dist(e.touches)
        startZoom = zoomRef.current
      }
    }
    const onMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || startDist <= 0) return
      e.preventDefault()
      setZoomState(clampZoom(startZoom * (dist(e.touches) / startDist)))
    }
    const onEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) startDist = 0
    }
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      setZoomState(clampZoom(zoomRef.current * (e.deltaY < 0 ? 1.1 : 1 / 1.1)))
    }
    el.addEventListener("touchstart", onStart, { passive: true, capture: true })
    el.addEventListener("touchmove", onMove, { passive: false, capture: true })
    el.addEventListener("touchend", onEnd, { capture: true })
    el.addEventListener("touchcancel", onEnd, { capture: true })
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => {
      el.removeEventListener("touchstart", onStart, { capture: true })
      el.removeEventListener("touchmove", onMove, { capture: true })
      el.removeEventListener("touchend", onEnd, { capture: true })
      el.removeEventListener("touchcancel", onEnd, { capture: true })
      el.removeEventListener("wheel", onWheel)
    }
  }, [areaEl])

  return {
    zoom,
    setZoom,
    zoomIn: () => setZoomState((z) => clampZoom(z * 1.2)),
    zoomOut: () => setZoomState((z) => clampZoom(z / 1.2)),
    fit,
    areaRef,
  }
}

/** Khung giữ chỗ đúng kích thước sau phóng (để cuộn đúng) + lớp bên trong `scale(zoom)` gốc trên-trái. */
export function SignZoomFrame({
  zoom,
  width,
  height,
  children,
  className = "",
}: {
  zoom: number
  width: number
  height: number
  children: ReactNode
  className?: string
}) {
  return (
    <div className={`mx-auto ${className}`} style={{ width: width * zoom, height: height * zoom }}>
      <div style={{ width, height, transform: `scale(${zoom})`, transformOrigin: "top left" }}>{children}</div>
    </div>
  )
}

/** Cụm nút [−] [85%] [+] [Vừa màn hình] nổi góc phải dưới vùng cuộn. */
export function SignZoomControls({
  zoom,
  onZoomIn,
  onZoomOut,
  onFit,
}: {
  zoom: number
  onZoomIn: () => void
  onZoomOut: () => void
  onFit: () => void
}) {
  const btn =
    "grid h-9 w-9 place-items-center rounded-lg text-slate-700 hover:bg-slate-100 disabled:opacity-40 sm:h-8 sm:w-8"
  return (
    <div className="pointer-events-auto flex items-center gap-0.5 rounded-xl border border-slate-200 bg-white/95 p-1 shadow-lg">
      <button type="button" className={btn} onClick={onZoomOut} disabled={zoom <= SIGN_ZOOM_MIN} aria-label="Thu nhỏ">
        <Minus size={15} />
      </button>
      <button
        type="button"
        onClick={onFit}
        className="min-w-[3.25rem] rounded-lg px-1 text-center text-xs font-bold tabular-nums text-slate-700 hover:bg-slate-100"
        title="Vừa màn hình"
      >
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" className={btn} onClick={onZoomIn} disabled={zoom >= SIGN_ZOOM_MAX} aria-label="Phóng to">
        <Plus size={15} />
      </button>
      <button type="button" className={btn} onClick={onFit} aria-label="Vừa màn hình" title="Vừa màn hình">
        <Maximize2 size={14} />
      </button>
    </div>
  )
}
