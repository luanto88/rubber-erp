"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { clamp01 } from "./types"

/** Bước Xuất hàng (giây): phần ở cổng cân, rồi xe container quẹo trái vào đường lô và chạy khuất */
export const EXPORT_YARD_S = 10.5
const ROAD_FROM = 9.9
const ROAD_S = 10.4
export const EXPORT_STEP_S = ROAD_FROM + ROAD_S
/** Sang bước Tra cứu bản đồ: giữ hình đường lô một nhịp rồi tan, che lúc máy quay lướt sang */
const TAIL_S = 1.6

const ease = (v: number) => {
  const c = clamp01(v)
  return c * c * (3 - 2 * c)
}

/** Độ hiện theo giây của bước Xuất hàng; `after` = giây đã sang bước kế tiếp */
export function exportRoadTime(exportSec: number | null, afterSec: number | null) {
  if (exportSec !== null && exportSec > ROAD_FROM - 4) return { t: Math.max(0, exportSec - ROAD_FROM), opacity: ease((exportSec - ROAD_FROM) / 0.9) }
  if (afterSec !== null && afterSec < TAIL_S) return { t: ROAD_S + afterSec, opacity: 1 - ease((afterSec - 0.6) / (TAIL_S - 0.6)) }
  return null
}

export function ExportRoadScene({ t, opacity, onTap }: { t: number; opacity: number; onTap: () => void }) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [draw, setDraw] = useState<((t: number) => void) | null>(null)

  useEffect(() => {
    let alive = true
    void import("./harvest-scenes.mjs")
      .then((m) => {
        if (alive && svgRef.current) {
          const player = m.createExportPlayer(svgRef.current)
          setDraw(() => player)
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  useLayoutEffect(() => {
    draw?.(t)
  }, [draw, t])

  return (
    <div
      onClick={onTap}
      className="harvest-scene absolute inset-0 z-[5] cursor-pointer select-none overflow-hidden bg-[#cfeccb]"
      style={{ opacity: draw ? Number(opacity.toFixed(3)) : 0, pointerEvents: opacity > 0.5 ? undefined : "none" }}
      aria-hidden="true"
    >
      <svg ref={svgRef} viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" className="h-full w-full" />
    </div>
  )
}
