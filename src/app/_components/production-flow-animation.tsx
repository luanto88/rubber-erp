"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import Image from "next/image"
import {
  ArrowUpRight,
  Check,
  Droplets,
  Leaf,
  Maximize2,
  Minimize2,
  Play,
} from "lucide-react"
import {
  CUP_LUMP_STEP_META,
  LATEX_ANIM_SCENES,
  PRODUCTION_ANIM_SCENES,
  PRODUCTION_ANIM_UI,
  type Lang,
} from "@/lib/homepage-i18n"
import { LangSwitcher } from "@/app/_components/lang-switcher"
import { BOOKEND_MS, BookendScene, type BookendKind } from "./production-twin/bookend-scene"
import { CameraViewport } from "./production-twin/camera-viewport"
import {
  CUP_LUMP_CAMERAS,
  CUP_LUMP_WORLD,
  CupLumpFactorySvg,
} from "./production-twin/cup-lump-factory-svg"
import { EudrDemoModal } from "./production-twin/eudr-demo-modal"
import {
  LATEX_CAMERAS,
  LATEX_WORLD,
  LatexFactorySvg,
} from "./production-twin/latex-factory-svg"
import { EARTH_MS, EarthScene } from "./production-twin/earth-scene"
import { ExportRoadScene, exportRoadTime } from "./production-twin/export-road-scene"
import { FIELD_STEPS, HarvestScene, harvestOpacity } from "./production-twin/harvest-scene"
import type { ProductionLineKey, TwinStepItem } from "./production-twin/types"

const CUP_LUMP_STEPS: TwinStepItem[] = PRODUCTION_ANIM_SCENES.map((s) => {
  const meta = CUP_LUMP_STEP_META[s.id]
  return {
    id: s.id,
    step: s.step,
    durationMs: s.durationMs,
    title: s.title,
    caption: s.caption,
    equipment: meta?.equipment ?? s.title,
    spec: meta?.spec ?? s.caption,
    zoneTag: meta?.zoneTag ?? { vi: `BƯỚC ${s.step}`, en: `STEP ${s.step}`, km: `ជំហាន ${s.step}` },
  }
})

const LATEX_STEPS: TwinStepItem[] = LATEX_ANIM_SCENES.map((s) => ({
  id: s.id,
  step: s.step,
  durationMs: s.durationMs,
  title: s.title,
  caption: s.caption,
  equipment: s.equipment,
  spec: s.spec,
  zoneTag: s.zoneTag,
}))

/** Màn mở đầu → bay từ không gian xuống lô → các bước → màn kết thúc */
type Phase = BookendKind | "earth" | "run"
const PHASE_MS = { ...BOOKEND_MS, earth: EARTH_MS }

// Hai bước ngoài vườn dùng chung khung nhìn trạm cân để tan thẳng vào bước Tiếp nhận
const CUP_LUMP_STEP_CAMERAS = [
  ...Array.from({ length: FIELD_STEPS }, () => CUP_LUMP_CAMERAS[0]),
  ...CUP_LUMP_CAMERAS,
]

export function ProductionFlowAnimation({
  lang,
  onLangChange,
}: {
  lang: Lang
  onLangChange?: (next: Lang) => void
}) {
  const ui = PRODUCTION_ANIM_UI
  const [line, setLine] = useState<ProductionLineKey>("cup_lump")
  const [sceneIdx, setSceneIdx] = useState(0)
  const [playing, setPlaying] = useState(true)
  // Màn mở đầu → các bước → màn kết thúc → lặp lại
  const [phase, setPhase] = useState<Phase>("intro")
  const [phaseTime, setPhaseTime] = useState(0)
  // Biểu tượng dừng / phát hiện giữa hình sau mỗi lần nhấp
  const [tapFlash, setTapFlash] = useState(0)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [qrModalOpen, setQrModalOpen] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [inView, setInView] = useState(true)
  const [reducedMotion, setReducedMotion] = useState(false)
  const [flowTime, setFlowTime] = useState(0)
  const [stepProgress, setStepProgress] = useState(0)

  const shellRef = useRef<HTMLDivElement>(null)
  const timelineRef = useRef<HTMLDivElement>(null)
  const stepBtnRefs = useRef<(HTMLButtonElement | null)[]>([])
  const flowTimeRef = useRef(0)
  const stepElapsedRef = useRef(0)
  const lastFrameRef = useRef<number | null>(null)
  const sceneIdxRef = useRef(0)
  const phaseRef = useRef<Phase>("intro")
  const phaseElapsedRef = useRef(0)

  const steps = useMemo(
    () => (line === "cup_lump" ? CUP_LUMP_STEPS : LATEX_STEPS),
    [line],
  )
  const cameras = line === "cup_lump" ? CUP_LUMP_STEP_CAMERAS : LATEX_CAMERAS
  const worldBounds = line === "cup_lump" ? CUP_LUMP_WORLD : LATEX_WORLD
  const safeIdx = Math.min(sceneIdx, steps.length - 1)
  const targetCamera = cameras[safeIdx]
  const inField = line === "cup_lump" && safeIdx < FIELD_STEPS
  // Xe container ra đường lô: nối cuối bước Xuất hàng sang đầu bước Tra cứu bản đồ
  const stepSec = (stepProgress * (steps[safeIdx]?.durationMs ?? 0)) / 1000
  const exportRoad = line !== "cup_lump" || phase !== "run" || reducedMotion ? null : exportRoadTime(steps[safeIdx]?.id === "export" ? stepSec : null, steps[safeIdx - 1]?.id === "export" ? stepSec : null)
  // Nhà máy bị che kín thì đứng yên, khỏi vẽ lại mỗi khung hình
  const factoryHidden = (inField && harvestOpacity(safeIdx, stepProgress) === 1) || exportRoad?.opacity === 1

  useEffect(() => {
    sceneIdxRef.current = safeIdx
  }, [safeIdx])

  const enterPhase = useCallback((next: Phase) => {
    phaseRef.current = next
    phaseElapsedRef.current = 0
    setPhase(next)
    setPhaseTime(0)
  }, [])

  const jumpTo = useCallback((idx: number) => {
    stepElapsedRef.current = 0
    sceneIdxRef.current = idx
    setStepProgress(0)
    setPan({ x: 0, y: 0 })
    setZoom(1)
    setSceneIdx(idx)
    enterPhase("run")
  }, [enterPhase])

  /** Tới / lui một nấc, tính cả màn mở đầu và màn kết thúc */
  const go = useCallback((dir: 1 | -1) => {
    const last = steps.length - 1
    const cur = sceneIdxRef.current
    if (reducedMotion) jumpTo((cur + dir + steps.length) % steps.length)
    else if (phaseRef.current === "earth") {
      if (dir === 1) jumpTo(0)
      else enterPhase("intro")
    } else if (phaseRef.current === "intro") {
      enterPhase(dir === 1 ? "earth" : "outro")
    } else if (phaseRef.current === "outro") {
      if (dir === 1) {
        jumpTo(0)
        enterPhase("intro")
      } else jumpTo(last)
    } else if (dir === 1 && cur === last) enterPhase("outro")
    else if (dir === -1 && cur === 0) enterPhase("earth")
    else jumpTo(cur + dir)
  }, [steps.length, reducedMotion, enterPhase, jumpTo])

  const togglePlay = useCallback(() => {
    setPlaying((p) => !p)
    setTapFlash((n) => n + 1)
  }, [])

  // Track prefers-reduced-motion cleanly
  useEffect(() => {
    if (typeof window === "undefined") return
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)")
    const sync = () => setReducedMotion(mq.matches)
    const id = window.requestAnimationFrame(sync)
    mq.addEventListener("change", sync)
    return () => {
      window.cancelAnimationFrame(id)
      mq.removeEventListener("change", sync)
    }
  }, [])

  // Pause animation loop when scrolled offscreen for performance
  useEffect(() => {
    const el = shellRef.current
    if (!el || typeof IntersectionObserver === "undefined") return
    const obs = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting)
        setInView(visible)
      },
      { threshold: 0.08 },
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  // Listen to native fullscreen exit
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener("fullscreenchange", onFsChange)
    return () => document.removeEventListener("fullscreenchange", onFsChange)
  }, [])

  // Escape exits overlay fullscreen fallback; arrow keys navigate in fullscreen
  useEffect(() => {
    if (!isFullscreen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {})
        }
        setIsFullscreen(false)
      } else if (e.key === "ArrowRight") {
        go(1)
      } else if (e.key === "ArrowLeft") {
        go(-1)
      } else if (e.key === " " && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault()
        togglePlay()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [isFullscreen, go, togglePlay])

  // Two decoupled clocks in one rAF loop:
  // 1) flowTime (continuous seconds) NEVER resets when switching steps
  // 2) stepElapsed (ms) drives timeline dwell progress and auto-advances
  const shouldTick = inView && !qrModalOpen && !reducedMotion && playing
  useEffect(() => {
    if (!shouldTick) {
      lastFrameRef.current = null
      return
    }
    let rafId = 0
    const tick = (now: number) => {
      if (lastFrameRef.current === null) {
        lastFrameRef.current = now
      }
      const dtMs = Math.min(80, Math.max(0, now - lastFrameRef.current))
      lastFrameRef.current = now

      flowTimeRef.current += dtMs / 1000
      setFlowTime(flowTimeRef.current)

      const curPhase = phaseRef.current
      const curStep = steps[sceneIdxRef.current]
      if (curPhase !== "run") {
        phaseElapsedRef.current += dtMs
        if (phaseElapsedRef.current < PHASE_MS[curPhase]) setPhaseTime(phaseElapsedRef.current / 1000)
        else if (curPhase === "outro") {
          jumpTo(0)
          enterPhase("intro")
        } else enterPhase(curPhase === "intro" ? "earth" : "run")
      } else if (curStep) {
        stepElapsedRef.current += dtMs
        if (stepElapsedRef.current >= curStep.durationMs) {
          if (sceneIdxRef.current === steps.length - 1) {
            // Giữ nguyên hình bước cuối trong lúc màn kết thúc hiện dần
            setStepProgress(1)
            enterPhase("outro")
          } else jumpTo(sceneIdxRef.current + 1)
        } else {
          setStepProgress(stepElapsedRef.current / curStep.durationMs)
        }
      }
      rafId = window.requestAnimationFrame(tick)
    }
    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [shouldTick, steps, jumpTo, enterPhase])

  // Center active milestone horizontally inside timeline ONLY (never vertical scroll jump!)
  useEffect(() => {
    const container = timelineRef.current
    const btn = stepBtnRefs.current[safeIdx]
    if (!container || !btn) return
    const targetLeft = btn.offsetLeft - container.clientWidth / 2 + btn.clientWidth / 2
    container.scrollTo({
      left: Math.max(0, targetLeft),
      behavior: reducedMotion ? "auto" : "smooth",
    })
  }, [safeIdx, line, reducedMotion])

  const factorySteps = useMemo(() => steps.slice(FIELD_STEPS), [steps])
  const selectFactoryStep = useCallback((i: number) => jumpTo(i + FIELD_STEPS), [jumpTo])
  const openQr = useCallback(() => setQrModalOpen(true), [])
  const bookend = (phase === "intro" || phase === "outro") && !reducedMotion ? phase : null
  // Quả đất dựng sẵn bên dưới màn mở đầu để tan sang không bị khựng
  const earthTime = reducedMotion ? null : phase === "earth" ? phaseTime : phase === "intro" && phaseTime > 3 ? phaseTime - BOOKEND_MS.intro / 1000 : null

  const switchLine = useCallback((nextLine: ProductionLineKey) => {
    if (nextLine === line) return
    jumpTo(0)
    setZoom(1)
    setLine(nextLine)
  }, [line, jumpTo])

  const toggleFullscreen = useCallback(() => {
    if (isFullscreen) {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {})
      }
      setIsFullscreen(false)
      return
    }
    const el = shellRef.current
    if (el?.requestFullscreen) {
      el.requestFullscreen().catch(() => {
        setIsFullscreen(true)
      })
      setIsFullscreen(true)
    } else {
      setIsFullscreen(true)
    }
  }, [isFullscreen])

  const progressPct =
    steps.length > 1 ? ((safeIdx + stepProgress) / (steps.length - 1)) * 100 : 100

  return (
    <>
      <section
        ref={shellRef}
        aria-label={ui.headerTitle[lang]}
        className={
          isFullscreen
            ? "fixed inset-0 z-[70] flex h-screen w-screen flex-col bg-[#f7f9f8]"
            : "relative flex w-full flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-sm"
        }
      >
        {/* ── AREA A: Minimalist White Industrial Header ── */}
        <header className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200/80 bg-white px-4 py-2.5 sm:px-5 sm:py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Image
              src="/logo-phk-2.png?v=20261215"
              alt="PHK"
              width={96}
              height={32}
              className="h-6 w-auto shrink-0 object-contain sm:h-7"
            />
            <span className="h-6 w-px shrink-0 bg-slate-200" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold tracking-tight text-slate-900 sm:text-[15px]">
                {ui.headerTitle[lang]}
              </h2>
              <p className="hidden truncate text-[11px] text-slate-500 sm:block">
                {ui.headerSubtitle[lang]}
              </p>
            </div>
          </div>

          {/* Center-Right: Dual Line Switcher + Compact Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="Production lines"
              className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={line === "cup_lump"}
                onClick={() => switchLine("cup_lump")}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-all ${
                  line === "cup_lump"
                    ? "bg-[#1c3a32] text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Leaf size={12} />
                <span className="whitespace-nowrap">{ui.modeCupLump[lang]}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={line === "latex"}
                onClick={() => switchLine("latex")}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-all ${
                  line === "latex"
                    ? "bg-[#0f766e] text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Droplets size={12} />
                <span className="whitespace-nowrap">{ui.modeLatex[lang]}</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <Link
                href="/login"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:border-[#2f5d52] hover:bg-[#eef5f2] hover:text-[#1c3a32]"
              >
                <span className="whitespace-nowrap">{ui.dashboardBtn[lang]}</span>
                <ArrowUpRight size={12} />
              </Link>

              {onLangChange && (
                <LangSwitcher lang={lang} onChange={onLangChange} />
              )}

              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? ui.exitFullscreen[lang] : ui.fullscreen[lang]}
                title={isFullscreen ? ui.exitFullscreen[lang] : ui.fullscreen[lang]}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
              >
                {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            </div>
          </div>
        </header>

        {/* ── AREA B: Open Technical Process Visualization (70–75% focus) ── */}
        <div
          className={`relative w-full bg-[#eaf8f1] ${
            isFullscreen
              ? "min-h-0 flex-1"
              : "aspect-video max-h-[80vh] sm:aspect-[2/1]"
          }`}
        >
          {/* Smooth Continuous Flow Camera Viewport */}
          <CameraViewport
            targetCamera={targetCamera}
            worldBounds={worldBounds}
            zoomMultiplier={zoom}
            panOffset={pan}
            onPanChange={setPan}
            onZoomChange={setZoom}
            onTap={togglePlay}
            reducedMotion={reducedMotion}
            className="h-full w-full"
          >
            {(viewBox) =>
              line === "cup_lump" ? (
                <CupLumpFactorySvg
                  viewBox={viewBox}
                  activeIdx={Math.max(0, safeIdx - FIELD_STEPS)}
                  flowTime={factoryHidden ? 0 : flowTime}
                  stepProgress={inField ? 0 : factoryHidden && steps[safeIdx]?.id === "export" ? 1 : stepProgress}
                  steps={factorySteps}
                  lang={lang}
                  onSelectStep={selectFactoryStep}
                  onOpenQr={openQr}
                />
              ) : (
                <LatexFactorySvg
                  viewBox={viewBox}
                  activeIdx={safeIdx}
                  flowTime={flowTime}
                  steps={steps}
                  lang={lang}
                  onSelectStep={jumpTo}
                  onOpenQr={openQr}
                />
              )
            }
          </CameraViewport>

          {/* Đoạn cuối của bước trước mờ dần ở mép trái, nối vào bước đang xem */}
          {!inField && safeIdx > (line === "cup_lump" ? FIELD_STEPS : 0) && (
            <div className="pointer-events-none absolute inset-y-0 left-0 z-[4] w-[9%] bg-gradient-to-r from-[#e6f7f2] to-transparent" aria-hidden="true" />
          )}

          {inField && (
            <HarvestScene idx={safeIdx} p={reducedMotion ? 0.3 : stepProgress} lang={lang} onTap={togglePlay} />
          )}

          {exportRoad && <ExportRoadScene t={exportRoad.t} opacity={exportRoad.opacity} onTap={togglePlay} />}

          {earthTime !== null && <EarthScene t={earthTime} lang={lang} onTap={togglePlay} />}

          {bookend && (
            <BookendScene key={bookend} kind={bookend} t={phaseTime} lang={lang} onTap={togglePlay} />
          )}

          {/* Biểu tượng dừng / phát giữa hình */}
          {tapFlash > 0 && !reducedMotion && (
            <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center" aria-hidden="true">
              <span
                key={tapFlash}
                className={`flex h-16 w-16 items-center justify-center rounded-full bg-[#0b3b2a]/70 text-white shadow-lg ${
                  playing ? "production-tap-flash" : ""
                }`}
              >
                <Play size={28} fill="currentColor" className="ml-1" />
              </span>
            </div>
          )}
        </div>

        {/* ── AREA C: Slim Horizontal Process Timeline + Unified Controls ── */}
        <div className="border-t border-slate-200/80 bg-[#fbfcfb] px-3 py-2.5 sm:px-5">
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:gap-4">
            {/* Nút dừng / phát cho bàn phím và trình đọc màn hình; bình thường nhấp thẳng vào hình */}
            <button
              type="button"
              onClick={togglePlay}
              className="sr-only focus:not-sr-only focus:rounded-md focus:bg-[#1c3a32] focus:px-2.5 focus:py-1 focus:text-[11px] focus:text-white"
            >
              {playing ? ui.pause[lang] : ui.play[lang]}
            </button>

            {/* Horizontal scrollable milestone timeline */}
            <div
              ref={timelineRef}
              className="relative flex-1 overflow-x-auto pb-1 pt-1 lg:overflow-x-auto"
            >
              <div className="relative flex min-w-max items-start justify-between gap-1 px-1 lg:min-w-0 lg:w-full">
                {/* Đường nối chạy từ tâm mốc đầu tới tâm mốc cuối */}
                <div
                  className="pointer-events-none absolute top-[11px] h-[2px] bg-slate-200"
                  style={{ left: `${50 / steps.length}%`, right: `${50 / steps.length}%` }}
                  aria-hidden="true"
                >
                  <div className="h-full bg-[#2f5d52]" style={{ width: `${Math.max(0, Math.min(100, progressPct))}%` }} />
                </div>

                {steps.map((st, idx) => {
                  const isActive = idx === safeIdx
                  const isDone = idx < safeIdx
                  return (
                    <button
                      key={st.id}
                      ref={(el) => {
                        stepBtnRefs.current[idx] = el
                      }}
                      type="button"
                      onClick={() => jumpTo(idx)}
                      className="group relative z-10 flex w-[76px] shrink-0 flex-col items-center gap-1.5 text-center sm:w-[86px] lg:w-auto lg:flex-1 lg:min-w-[66px]"
                    >
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded-full border transition-all duration-300 ${
                          isActive
                            ? "border-[#1c3a32] bg-[#0f766e] text-white ring-4 ring-[#0f766e]/15"
                            : isDone
                              ? "border-[#2f5d52] bg-[#2f5d52] text-white"
                              : "border-slate-300 bg-white text-slate-400 group-hover:border-[#2f5d52]"
                        }`}
                      >
                        {isDone ? (
                          <Check size={10} strokeWidth={3} />
                        ) : (
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              isActive ? "bg-white" : "bg-slate-300 group-hover:bg-[#2f5d52]"
                            }`}
                          />
                        )}
                      </span>
                      <span
                        className={`line-clamp-2 text-[10px] leading-tight xl:text-[11.5px] transition-colors ${
                          isActive
                            ? "font-semibold text-[#1c3a32]"
                            : isDone
                              ? "font-medium text-slate-700"
                              : "font-normal text-slate-400 group-hover:text-slate-700"
                        }`}
                      >
                        {st.title[lang]}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      {qrModalOpen && (
        <EudrDemoModal
          lang={lang}
          initialSample={line === "cup_lump" ? "csr10" : "csr3l"}
          onClose={() => setQrModalOpen(false)}
        />
      )}
    </>
  )
}
