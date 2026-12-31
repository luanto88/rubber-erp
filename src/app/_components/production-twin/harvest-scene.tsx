"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { HARVEST_SCENES, type Lang } from "@/lib/homepage-i18n"
import { clamp01 } from "./types"

const OVERLAP = 0.9
const STARTS = HARVEST_SCENES.map((_, i) => HARVEST_SCENES.slice(0, i).reduce((a, s) => a + s.seconds - OVERLAP, 0))
const TOTAL = STARTS[STARTS.length - 1] + HARVEST_SCENES[HARVEST_SCENES.length - 1].seconds
/** Cảnh đầu tiên của bước Điều xe */
const DISPATCH_FROM = 6
const SPLIT = STARTS[DISPATCH_FROM] + OVERLAP / 2
const FADE = 0.036

/** Số bước đầu dây chuyền Mủ tạp diễn ra ngoài vườn (thu hoạch, điều xe), trước khi vào nhà máy */
export const FIELD_STEPS = 2

/** Độ hiện của cảnh ngoài vườn: cuối bước Điều xe tan dần để lộ trạm cân */
export function harvestOpacity(idx: number, p: number) {
  if (idx < FIELD_STEPS - 1) return 1
  const k = clamp01((p - (1 - FADE)) / FADE)
  return 1 - k * k * (3 - 2 * k)
}

export function HarvestScene({ idx, p, lang, onTap }: { idx: number; p: number; lang: Lang; onTap: () => void }) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [draw, setDraw] = useState<((t: number) => void) | null>(null)
  const t = idx === 0 ? p * SPLIT : SPLIT + p * (TOTAL - SPLIT)

  useEffect(() => {
    let alive = true
    void import("./harvest-scenes.mjs")
      .then((m) => {
        if (alive && svgRef.current) {
          const player = m.createHarvestPlayer(svgRef.current)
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

  const from = idx === 0 ? 0 : DISPATCH_FROM
  const list = HARVEST_SCENES.slice(from, idx === 0 ? DISPATCH_FROM : undefined)
  const cur = list.reduce((a, _, i) => (t >= STARTS[from + i] + (i ? OVERLAP / 2 : -1) ? i : a), 0)

  return (
    <div
      onClick={onTap}
      className="harvest-scene absolute inset-0 z-[5] cursor-pointer select-none overflow-hidden bg-[#cfeccb]"
      style={{ opacity: Number(harvestOpacity(idx, p).toFixed(3)) }}
    >
      <svg ref={svgRef} viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" className="h-full w-full" role="img" aria-label={list[cur].name[lang]} />
    </div>
  )
}
