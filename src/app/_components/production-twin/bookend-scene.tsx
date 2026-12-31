"use client"

import type { CSSProperties } from "react"
import { Check } from "lucide-react"
import { PRODUCTION_BOOKENDS, type Lang } from "@/lib/homepage-i18n"
import { clamp01 } from "./types"

export type BookendKind = "intro" | "outro"

/** Thời lượng màn mở đầu / màn kết thúc (ms) */
export const BOOKEND_MS: Record<BookendKind, number> = { intro: 8000, outro: 13000 }
const FADE_S = 1.1

const ease = (v: number) => {
  const c = clamp01(v)
  return c * c * (3 - 2 * c)
}

/** Hiện dần từ giây `at`, kéo dài `len` giây, trượt nhẹ từ dưới lên */
function reveal(t: number, at: number, len = 0.9, rise = 3): CSSProperties {
  const k = ease((t - at) / len)
  return { opacity: Number(k.toFixed(3)), transform: `translateY(${((1 - k) * rise).toFixed(2)}cqh)` }
}

/** Hào quang: tia sáng xoay chậm + quầng sáng thở + vòng sóng lan toả */
function Halo({ t, size, glow }: { t: number; size: string; glow: number }) {
  const breathe = 1 + Math.sin(t * 1.5) * 0.045
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute left-1/2 top-1/2"
      style={{ width: size, height: size, marginLeft: `calc(${size} / -2)`, marginTop: `calc(${size} / -2)`, opacity: Number(glow.toFixed(3)) }}
    >
      <div
        className="absolute inset-0 rounded-full"
        style={{
          background: "repeating-conic-gradient(rgba(255,226,130,0.6) 0deg 3deg, rgba(255,226,130,0) 9deg 21deg, rgba(255,226,130,0.6) 24deg)",
          WebkitMaskImage: "radial-gradient(circle, #000 12%, rgba(0,0,0,0.45) 40%, transparent 68%)",
          maskImage: "radial-gradient(circle, #000 12%, rgba(0,0,0,0.45) 40%, transparent 68%)",
          transform: `rotate(${(t * 5).toFixed(2)}deg)`,
        }}
      />
      <div
        className="absolute inset-0 rounded-full"
        style={{
          background: "radial-gradient(circle, rgba(255,255,255,1) 0%, rgba(255,250,222,0.95) 20%, rgba(255,232,150,0.5) 38%, rgba(255,232,150,0) 62%)",
          transform: `scale(${breathe.toFixed(4)})`,
        }}
      />
      {[0, 1, 2].map((i) => {
        const k = (((t / 4.2 + i / 3) % 1) + 1) % 1
        return (
          <div
            key={i}
            className="absolute inset-0 rounded-full border border-[#0f9d58]"
            style={{ transform: `scale(${(0.3 + k * 0.7).toFixed(4)})`, opacity: Number(((1 - k) * Math.min(1, k * 5) * 0.32).toFixed(3)) }}
          />
        )
      })}
    </div>
  )
}

export function BookendScene({ kind, t, lang, onTap }: { kind: BookendKind; t: number; lang: Lang; onTap: () => void }) {
  const txt = PRODUCTION_BOOKENDS
  const end = BOOKEND_MS[kind] / 1000
  // Màn kết hoà vào màn mở (cùng phông) nên chỉ mờ chữ; màn mở tan dần ra Bước 01
  const fadeOut = 1 - ease((t - (end - FADE_S)) / FADE_S)
  const root = kind === "intro" ? fadeOut : ease(t / FADE_S)
  const body = kind === "outro" ? fadeOut : 1
  const zoom = kind === "intro" ? 1 + ease((t - (end - FADE_S)) / FADE_S) * 0.08 : 1

  return (
    <div
      onClick={onTap}
      className="absolute inset-0 z-20 cursor-pointer select-none overflow-hidden"
      style={{
        containerType: "size",
        opacity: Number(root.toFixed(3)),
        background: "radial-gradient(ellipse at 50% 38%, #ffffff 0%, #effbf3 34%, #c9eed8 72%, #a9dfc1 100%)",
      }}
    >
      <svg aria-hidden="true" viewBox="0 0 1000 200" preserveAspectRatio="none" className="absolute inset-x-0 bottom-0 h-[34%] w-full">
        <path d="M0 200V96Q120 40 260 88T520 78T780 70T1000 92V200Z" fill="#8fd3ad" opacity={0.45} />
        <path d="M0 200V138Q150 92 330 130T660 122T1000 134V200Z" fill="#5cb98a" opacity={0.42} />
        <path d="M0 200V172Q200 146 420 168T800 160T1000 170V200Z" fill="#2f8f66" opacity={0.42} />
      </svg>

      <div
        className="absolute inset-0 flex flex-col items-center justify-center text-center"
        style={{ opacity: Number(body.toFixed(3)), transform: `scale(${zoom.toFixed(4)})`, padding: "3cqh 5cqw" }}
      >
        {kind === "intro" ? (
          <>
            <div className="relative" style={{ width: "min(46cqw, 92cqh)", marginBottom: "7cqh" }}>
              <Halo t={t} size="min(100cqw, 165cqh)" glow={ease((t - 0.2) / 1.6)} />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo-phk-2.png?v=20261215"
                alt="VRG Rubber — Phuoc Hoa Kampong Thom"
                draggable={false}
                className="relative w-full"
                style={{
                  opacity: Number(ease((t - 0.3) / 1.2).toFixed(3)),
                  transform: `scale(${(0.9 + 0.1 * ease((t - 0.3) / 1.6)).toFixed(4)})`,
                }}
              />
            </div>
            <p className="relative z-10 text-balance font-bold text-[#0b3b2a]" style={{ ...reveal(t, 1.7), fontSize: "min(4.6cqw, 7.4cqh)", lineHeight: 1.25 }}>
              {txt.introTitle[lang]}
            </p>
            <p className="relative z-10 text-balance font-medium text-[#23594a]" style={{ ...reveal(t, 2.7), fontSize: "max(11px, min(2.3cqw, 3.9cqh))", lineHeight: 1.5, marginTop: "2cqh", maxWidth: "82cqw" }}>
              {txt.introText[lang]}
            </p>
          </>
        ) : (
          <>
            <p className="relative z-10 text-balance font-bold text-[#0b3b2a]" style={{ ...reveal(t, 0.7), fontSize: "min(4.3cqw, 6.6cqh)", lineHeight: 1.25 }}>
              {txt.outroTitle[lang]}
            </p>
            <div className="relative grid w-full grid-cols-2 sm:grid-cols-3" style={{ gap: "min(1.4cqw, 2.2cqh)", marginTop: "3.4cqh", maxWidth: "min(94cqw, 175cqh)" }}>
              {txt.proofs.map((pr, i) => (
                <div
                  key={pr.name}
                  className="flex items-center rounded-lg border border-[#8fd3ad] bg-white/90 text-left shadow-sm"
                  style={{ ...reveal(t, 1.5 + i * 0.35, 0.7), gap: "min(1.2cqw, 2cqh)", padding: "1.5cqh 1.4cqw" }}
                >
                  <span className="flex shrink-0 items-center justify-center rounded-full bg-[#0f9d58] text-white" style={{ width: "max(14px, 4.6cqh)", height: "max(14px, 4.6cqh)" }}>
                    <Check strokeWidth={3} style={{ width: "62%", height: "62%" }} />
                  </span>
                  <span className="min-w-0">
                    <span className="block font-bold text-[#0b3b2a]" style={{ fontSize: "max(9.5px, min(2.1cqw, 3.5cqh))", lineHeight: 1.25 }}>{pr.name}</span>
                    <span className="block text-[#3d6b5c]" style={{ fontSize: "max(8.5px, min(1.65cqw, 2.8cqh))", lineHeight: 1.3 }}>{pr.desc[lang]}</span>
                  </span>
                </div>
              ))}
            </div>
            <p className="relative z-10 text-balance font-semibold text-[#0b5c3c]" style={{ ...reveal(t, 4.6, 1.1), fontSize: "max(11px, min(2.6cqw, 4.2cqh))", lineHeight: 1.4, marginTop: "3.2cqh", maxWidth: "88cqw" }}>
              {txt.outroText[lang]}
            </p>
            <div className="relative" style={{ ...reveal(t, 5.9, 1.1), width: "min(26cqw, 44cqh)", marginTop: "4cqh" }}>
              <Halo t={t} size="min(42cqw, 72cqh)" glow={0.75} />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo-phk-2.png?v=20261215" alt="" draggable={false} className="relative w-full" />
            </div>
          </>
        )}
      </div>
    </div>
  )
}
