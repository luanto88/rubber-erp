"use client"

import { useLayoutEffect, useRef, useState, type ReactNode } from "react"

/**
 * Thanh nút ghim đầu màn hình khi cuộn qua. `position: sticky` không dùng được ở đây: `<main>` của dashboard có
 * overflow-y-auto nhưng cả trang mới là thứ cuộn. `extra` chỉ hiện khi đang ghim.
 */
export function PinnedBar({ children, extra }: { children: ReactNode; extra?: ReactNode }) {
  const holder = useRef<HTMLDivElement>(null)
  const [pin, setPin] = useState<{ left: number; width: number; height: number } | null>(null)

  useLayoutEffect(() => {
    const check = () => {
      const el = holder.current
      const page = el?.closest("main")?.getBoundingClientRect()
      if (!el || !page) return
      const box = el.getBoundingClientRect()
      const next = box.top < 0 ? { left: page.left, width: page.width, height: box.height } : null
      setPin((old) => (old?.left === next?.left && old?.width === next?.width && !!old === !!next ? old : next))
    }
    check()
    window.addEventListener("scroll", check, { passive: true, capture: true })
    window.addEventListener("resize", check)
    return () => {
      window.removeEventListener("scroll", check, { capture: true })
      window.removeEventListener("resize", check)
    }
  }, [])

  return (
    <div ref={holder} style={pin ? { height: pin.height } : undefined}>
      <div style={pin ? { left: pin.left, width: pin.width } : undefined}
        className={pin ? "fixed top-0 z-30 flex gap-2 border-b border-slate-200 bg-white px-2 py-2 shadow-md lg:gap-3 lg:px-6" : ""}>
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 lg:gap-3">{children}</div>
        {pin && extra}
      </div>
    </div>
  )
}
