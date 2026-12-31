"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { EARTH_CAPTIONS, EARTH_CREDIT, type Lang } from "@/lib/homepage-i18n"
import { createEarth, EARTH_SECONDS, type EarthPlayer } from "./earth-engine"
import { clamp01 } from "./types"

export const EARTH_MS = EARTH_SECONDS * 1000
const FADE_S = 1.3

const ease = (v: number) => {
  const c = clamp01(v)
  return c * c * (3 - 2 * c)
}

/** Từ không gian bay xuống lô cao su; `t` âm khi còn nằm dưới màn mở đầu */
export function EarthScene({ t, lang, onTap }: { t: number; lang: Lang; onTap: () => void }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [player, setPlayer] = useState<EarthPlayer | null>(null)

  useEffect(() => {
    let alive = true
    let made: EarthPlayer | null = null
    if (hostRef.current) {
      createEarth(hostRef.current)
        .then((p) => {
          made = p
          if (alive) setPlayer(p)
          else p.dispose()
        })
        // Máy không có WebGL2 / mất mạng: còn nền trời đêm và chữ địa danh
        .catch(() => {})
    }
    return () => {
      alive = false
      made?.dispose()
    }
  }, [])

  useLayoutEffect(() => {
    player?.draw(t)
  }, [player, t])

  const out = ease((t - (EARTH_SECONDS - FADE_S)) / FADE_S)
  const label = (from: number, to: number) => ease((t - from) / 0.5) * (1 - ease((t - to + 0.45) / 0.45))

  return (
    <div
      onClick={onTap}
      className="absolute inset-0 z-[19] cursor-pointer select-none overflow-hidden bg-[#03060f]"
      style={{ containerType: "size", opacity: Number((1 - out).toFixed(3)) }}
    >
      <div ref={hostRef} className="absolute inset-0" />
      {EARTH_CAPTIONS.map((c) => {
        const o = label(c.from, c.to)
        return o > 0.004 ? (
          <div key={c.from} className="absolute inset-x-0 bottom-[11%] text-center text-white" style={{ opacity: Number(o.toFixed(3)), textShadow: "0 2px 14px rgba(0,0,0,.75), 0 0 3px rgba(0,0,0,.6)" }}>
            {c.kicker && <p className="font-semibold text-[#ffe08a]" style={{ fontSize: "clamp(11px, 2.9cqh, 26px)" }}>{c.kicker[lang]}</p>}
            <p className="font-extrabold leading-tight" style={{ fontSize: "clamp(20px, 7.4cqh, 66px)" }}>{c.name[lang]}</p>
          </div>
        ) : null
      })}
      <p className="absolute bottom-1.5 right-2 text-white/55" style={{ fontSize: "clamp(7px, 1.5cqh, 12px)" }}>{EARTH_CREDIT}</p>
    </div>
  )
}
