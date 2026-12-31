"use client"

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { easeInOutCubic, type CameraBox } from "./types"

type CameraViewportProps = {
  targetCamera: CameraBox
  worldBounds: { w: number; h: number }
  zoomMultiplier: number
  panOffset: { x: number; y: number }
  onPanChange: (next: { x: number; y: number }) => void
  onZoomChange: (next: number) => void
  /** Nhấp (không kéo) vào vùng hình — dùng cho tạm dừng / phát */
  onTap?: () => void
  reducedMotion: boolean
  className?: string
  children: (viewBox: string) => ReactNode
}

const TRANSITION_MS = 1200
/** Lùi máy quay nhẹ ở giữa đường trượt cho cảm giác liền mạch */
const PULL_BACK = 0.05

export function CameraViewport({
  targetCamera,
  worldBounds,
  zoomMultiplier,
  panOffset,
  onPanChange,
  onZoomChange,
  onTap,
  reducedMotion,
  className = "",
  children,
}: CameraViewportProps) {
  const [cam, setCam] = useState<CameraBox>(targetCamera)
  const camRef = useRef<CameraBox>(targetCamera)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originPanX: number
    originPanY: number
    moved: boolean
  } | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)

  // Smooth 750ms camera glide whenever targetCamera changes (Continuous Flow)
  useEffect(() => {
    if (reducedMotion) {
      const id = window.requestAnimationFrame(() => {
        camRef.current = targetCamera
        setCam(targetCamera)
      })
      return () => window.cancelAnimationFrame(id)
    }

    const from = camRef.current
    const moving = Math.abs(from.x - targetCamera.x) > 1
    const startAt = performance.now()
    let rafId = 0

    const tick = (now: number) => {
      const raw = Math.min(1, (now - startAt) / TRANSITION_MS)
      const t = easeInOutCubic(raw)
      const w = from.w + (targetCamera.w - from.w) * t
      const h = from.h + (targetCamera.h - from.h) * t
      const back = moving ? Math.sin(Math.PI * t) * PULL_BACK : 0
      const next: CameraBox = {
        x: from.x + (targetCamera.x - from.x) * t - (w * back) / 2,
        y: from.y + (targetCamera.y - from.y) * t - (h * back) / 2,
        w: w * (1 + back),
        h: h * (1 + back),
      }
      camRef.current = next
      setCam(next)
      if (raw < 1) {
        rafId = window.requestAnimationFrame(tick)
      }
    }

    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [
    targetCamera,
    targetCamera.x,
    targetCamera.y,
    targetCamera.w,
    targetCamera.h,
    reducedMotion,
  ])

  const viewW = cam.w / zoomMultiplier
  const viewH = cam.h / zoomMultiplier
  const rawX = cam.x + (cam.w - viewW) / 2 + panOffset.x
  const rawY = cam.y + (cam.h - viewH) / 2 + panOffset.y
  const clampedX = Math.max(-80, Math.min(worldBounds.w - viewW + 80, rawX))
  const viewBox = `${clampedX.toFixed(1)} ${rawY.toFixed(1)} ${viewW.toFixed(1)} ${viewH.toFixed(1)}`

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      // Allow clicking interactive SVG elements (buttons / EUDR card / station pads)
      const target = e.target as Element | null
      if (target?.closest("[data-interactive='true']") || e.button !== 0) return
      dragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originPanX: panOffset.x,
        originPanY: panOffset.y,
        moved: false,
      }
    },
    [panOffset.x, panOffset.y],
  )

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current
      if (!drag || drag.pointerId !== e.pointerId || !containerRef.current) return
      if (!drag.moved) {
        const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY)
        if (dist <= 4) return
        drag.moved = true
        e.currentTarget.setPointerCapture(e.pointerId)
        setDragging(true)
      }
      const rect = containerRef.current.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const scaleX = viewW / rect.width
      const scaleY = viewH / rect.height
      const dx = (e.clientX - drag.startX) * scaleX
      const dy = (e.clientY - drag.startY) * scaleY
      const nextX = Math.max(-650, Math.min(650, drag.originPanX - dx))
      const nextY = Math.max(-140, Math.min(140, drag.originPanY - dy))
      onPanChange({ x: nextX, y: nextY })
    },
    [viewW, viewH, onPanChange],
  )

  const handlePointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (drag && drag.pointerId === e.pointerId) {
      if (drag.moved && e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
      dragRef.current = null
      setDragging(false)
      if (!drag.moved && e.type === "pointerup") onTap?.()
    }
  }, [onTap])

  // Only zoom with Ctrl/Meta + Wheel so regular landing page scroll is never hijacked
  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const delta = e.deltaY < 0 ? 0.16 : -0.16
      const next = Math.max(0.7, Math.min(1.9, Math.round((zoomMultiplier + delta) * 100) / 100))
      onZoomChange(next)
    },
    [zoomMultiplier, onZoomChange],
  )

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onWheel={handleWheel}
      className={`select-none touch-pan-y ${dragging ? "cursor-grabbing" : "cursor-grab"} ${className}`}
    >
      {children(viewBox)}
    </div>
  )
}
