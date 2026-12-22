"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import {
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Droplets,
  ExternalLink,
  FlaskConical,
  Leaf,
  MapPin,
  Maximize2,
  Pause,
  Play,
  QrCode,
  ShieldCheck,
  Trees,
  X,
} from "lucide-react"
import {
  PRODUCTION_ANIM_SCENES,
  PRODUCTION_ANIM_UI,
  type Lang,
} from "@/lib/homepage-i18n"

// ─── Physics & Deterministic Helpers ───────────────────────────────────────────

const GROUND_Y = 232

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function easeInOut(t: number): number {
  const c = clamp01(t)
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2
}

function seg(p: number, a: number, b: number): number {
  if (b <= a) return p >= b ? 1 : 0
  return clamp01((p - a) / (b - a))
}

// Strict hidden-until-turn reveal helper: returns 0 (completely unrendered) before start!
function reveal(p: number, start: number, span = 0.06): number {
  if (p < start) return 0
  return easeInOut(seg(p, start, start + span))
}

function pseudoRand(n: number): number {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453
  return x - Math.floor(x)
}

function useSceneProgress(
  sceneIdx: number,
  durationMs: number,
  active: boolean,
  onComplete: () => void,
) {
  const [progress, setProgress] = useState(0)
  const progressRef = useRef(0)
  const sceneRef = useRef(sceneIdx)
  const onCompleteRef = useRef(onComplete)

  useEffect(() => {
    onCompleteRef.current = onComplete
  }, [onComplete])

  useEffect(() => {
    if (sceneRef.current !== sceneIdx) {
      sceneRef.current = sceneIdx
      progressRef.current = 0
    }

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches

    if (reducedMotion) {
      const id = window.requestAnimationFrame(() => {
        progressRef.current = 0.95
        setProgress(0.95)
      })
      return () => window.cancelAnimationFrame(id)
    }

    if (!active) {
      const id = window.requestAnimationFrame(() => {
        setProgress(progressRef.current)
      })
      return () => window.cancelAnimationFrame(id)
    }

    const startAt = performance.now() - progressRef.current * durationMs
    let rafId = 0

    const tick = (now: number) => {
      const next = (now - startAt) / durationMs
      if (next >= 1) {
        progressRef.current = 0
        setProgress(0)
        onCompleteRef.current()
        return
      }
      progressRef.current = next
      setProgress(next)
      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [sceneIdx, durationMs, active])

  return progress
}

// ─── Sample Traceability Data ──────────────────────────────────────────────────

type SampleKey = "csr10" | "csr3l"

const SAMPLE_LOTS: Record<
  SampleKey,
  {
    lotCode: string
    grade: string
    palletSpec: string
    plot: string
    area: string
    gps: string
    lab: string
    storageLabel: string
    accent: string
    badgeBg: string
    steps: { vi: string; en: string; km: string; detail: string }[]
  }
> = {
  csr10: {
    lotCode: "XH-KH-161226/1",
    grade: "CSR10",
    palletSpec: "3.456 bành · 24 lô · 4 xe (Kumho)",
    plot: "Lô E1 (5.14PH.01.09.010) · Đội 1 · NT 1",
    area: "17.80 ha · 8.444 cây",
    gps: "12.6418°N, 105.2145°E",
    lab: "Đạt TCCS 112:2022 · Vilas 1472",
    storageLabel: "Giống RRIV 4 · Trồng 2009 · Mở cạo 2023",
    accent: "text-amber-700",
    badgeBg: "bg-amber-100 text-amber-800 border-amber-200",
    steps: [
      { vi: "Điều xe NMCB", en: "NMCB Dispatch", km: "បញ្ជូនឡាន NMCB", detail: "Xe 15B · Tài xế BomBa · Phiên A · Lô A1–B3" },
      { vi: "Điểm E1 & Trạm cân", en: "Point E1 & Scale", km: "ចំណុច E1 & ជញ្ជីង", detail: "Đổ sọt sắt → Cân điện tử 8.000 kg → Bãi" },
      { vi: "Xé 1 & Ngăn lưu ủ", en: "1st Shred & Aging", km: "កាត់ទី១ & ឃ្លាំង", detail: "R1 → X1 → R2 → Xe nội bộ → Ngăn 10" },
      { vi: "Xé 2, Cán & Thùng sấy", en: "Shred 2, Mill & Box", km: "កាត់២, កិន & ធុង", detail: "R3 → X2 → R4 → 7 máy cán → Thùng sấy inox" },
      { vi: "Lò sấy, Ép 150T & Pallet", en: "Oven, 150T & Pallet", km: "ឡ, 150T & ប៉ាឡែត", detail: "DKL 100% · Cắt 10% · Ép 2 thành 1 bành 35 kg" },
      { vi: "Xuất Cont & QR EUDR", en: "Container & EUDR QR", km: "កុងតឺន័រ & QR", detail: "XH-KH-161226/1 · KUMHO TIRES · 434 lô vườn" },
    ],
  },
  csr3l: {
    lotCode: "2045CS/26",
    grade: "CSR3L",
    palletSpec: "36 bành × 35 kg (1.260 kg)",
    plot: "Đội 4 - Điểm E4 · Lô 08B",
    area: "19,2 ha",
    gps: "12.6582°N, 105.2391°E",
    lab: "Đạt TCCS 112:2022 · Vilas 1472",
    storageLabel: "Hồ hỗn hợp H03",
    accent: "text-sky-700",
    badgeBg: "bg-sky-100 text-sky-800 border-sky-200",
    steps: [
      { vi: "Lô rừng mủ nước", en: "Latex Forest Plot", km: "ឡូត៍ទឹកកៅស៊ូ", detail: "Đội 4 - Điểm E4 · 12.6582°N, 105.2391°E" },
      { vi: "Xe bồn & Kiểm DRC", en: "Tanker & DRC", km: "ឡានស៊ីទែន & DRC", detail: "Trạm tiếp nhận mủ nước · Lọc rác" },
      { vi: "Hồ hỗn hợp & Đánh đông", en: "Blend & Coagulate", km: "អាងលាយ & កក", detail: "Hồ H03 · Axit formic định mức" },
      { vi: "Cán kéo & Băm cốm trắng", en: "Crepe & White Crumb", km: "កិន & កិនគ្រាប់ស", detail: "Rửa sạch · Hạt cốm sáng màu" },
      { vi: "Sấy kiểm màu · Ép 150T", en: "Dry & 150T Press", km: "សម្ងួត & ចុច 150T", detail: "DKL 100% · Bọc PE chuẩn CSR3L" },
      { vi: "Kiểm nghiệm & QR EUDR", en: "Lab QC & EUDR QR", km: "ពិសោធន៍ & QR", detail: "Vilas 1472 Đạt · Kiện 2045CS/26" },
    ],
  },
}

// ─── Reusable Grounded & Mechanical SVG Primitives ──────────────────────────────

const RUBBER_SHRED_PALETTE = [
  "#7c3f14",
  "#8c4a19",
  "#9c561e",
  "#aa6324",
  "#b8712c",
  "#c28038",
]

function MiniQrSvg({ x, y, size = 48 }: { x: number; y: number; size?: number }) {
  const cell = size / 9
  const pattern = [
    "111010111",
    "101001101",
    "111011111",
    "000101000",
    "101110101",
    "010101010",
    "111010111",
    "101001010",
    "111011101",
  ]
  return (
    <g transform={`translate(${x},${y})`}>
      <rect x={-3} y={-3} width={size + 6} height={size + 6} rx={4} fill="#ffffff" stroke="#1c3a32" strokeWidth={1.2} />
      {pattern.map((row, r) =>
        row.split("").map((ch, c) =>
          ch === "1" ? (
            <rect
              key={`${r}-${c}`}
              x={c * cell}
              y={r * cell}
              width={cell - 0.35}
              height={cell - 0.35}
              rx={0.45}
              fill={
                (r < 3 && c < 3) || (r < 3 && c > 5) || (r > 5 && c < 3)
                  ? "#065f46"
                  : "#0f172a"
              }
            />
          ) : null,
        ),
      )}
    </g>
  )
}

// Two-bone articulated realistic factory worker (PTCS Phước Hòa Kampong Thom uniform: cn.jpg)
// Anchored strictly at (x, feetY) so shoes ALWAYS rest on the floor!
function RealisticWorker({
  x,
  feetY = GROUND_Y,
  scale = 1,
  facing = "right",
  pose = "stand",
  phase = 0,
}: {
  x: number
  feetY?: number
  scale?: number
  facing?: "right" | "left"
  pose?: "stand" | "lift" | "push" | "hook" | "weigh" | "carry"
  phase?: number
}) {
  const dir = facing === "left" ? -1 : 1
  const s = Math.sin(phase * Math.PI * 2)
  const w01 = s * 0.5 + 0.5

  // Natural leg joints (hip → knee → ankle)
  let bKnee = { x: -6, y: -17 }
  let bFoot = { x: -7, y: -2.5 }
  let fKnee = { x: 6, y: -17 }
  let fFoot = { x: 7, y: -2.5 }
  let torsoLean = 0

  if (pose === "push") {
    torsoLean = 14
    const step = s * 3
    bKnee = { x: -12 - step * 0.5, y: -16 }
    bFoot = { x: -16 - step, y: -2.5 }
    fKnee = { x: 8 + step * 0.4, y: -18 }
    fFoot = { x: 5 + step * 0.7, y: -2.5 }
  } else if (pose === "lift") {
    torsoLean = 6 + w01 * 8
    bKnee = { x: -8, y: -16 }
    bFoot = { x: -10, y: -2.5 }
    fKnee = { x: 8, y: -16 }
    fFoot = { x: 10, y: -2.5 }
  } else if (pose === "hook") {
    torsoLean = -5 + s * 6
    bKnee = { x: -9, y: -17 }
    bFoot = { x: -11, y: -2.5 }
    fKnee = { x: 9, y: -17 }
    fFoot = { x: 11, y: -2.5 }
  } else if (pose === "weigh") {
    torsoLean = 4 + s * 4
    bKnee = { x: -8, y: -17 }
    bFoot = { x: -9, y: -2.5 }
    fKnee = { x: 8, y: -17 }
    fFoot = { x: 9, y: -2.5 }
  } else if (pose === "carry") {
    torsoLean = lerp(-6, 8, phase)
    bKnee = { x: -9, y: -17 }
    bFoot = { x: -11, y: -2.5 }
    fKnee = { x: 9, y: -17 }
    fFoot = { x: 12, y: -2.5 }
  }

  // Two-bone articulated arms (shoulder → elbow → hand) relative to upper body group
  let lElbow = { x: -12, y: -44 }
  let lHand = { x: -10, y: -33 }
  let rElbow = { x: 12, y: -44 }
  let rHand = { x: 10, y: -33 }

  if (pose === "lift") {
    const liftY = lerp(-40, -60, w01)
    lElbow = { x: 6, y: -45 }
    lHand = { x: 16, y: liftY + 2 }
    rElbow = { x: 13, y: -46 }
    rHand = { x: 22, y: liftY }
  } else if (pose === "push") {
    lElbow = { x: 10, y: -47 }
    lHand = { x: 22, y: -45 }
    rElbow = { x: 12, y: -44 }
    rHand = { x: 24, y: -42 }
  } else if (pose === "hook") {
    const reach = s * 8
    lElbow = { x: 9, y: -48 }
    lHand = { x: 18 + reach * 0.7, y: -44 - Math.abs(s) * 4 }
    rElbow = { x: 14, y: -46 }
    rHand = { x: 24 + reach, y: -40 - Math.abs(s) * 5 }
  } else if (pose === "weigh") {
    const sway = s * 10
    lElbow = { x: 8 + sway * 0.3, y: -46 }
    lHand = { x: 16 + sway, y: -45 }
    rElbow = { x: 12 + sway * 0.3, y: -44 }
    rHand = { x: 22 + sway, y: -44 }
  } else if (pose === "carry") {
    const arc = Math.sin(phase * Math.PI) * 10
    const hx = lerp(-18, 22, phase)
    lElbow = { x: lerp(-12, 8, phase), y: -48 - arc * 0.4 }
    lHand = { x: hx - 4, y: -53 - arc }
    rElbow = { x: lerp(-6, 14, phase), y: -46 - arc * 0.4 }
    rHand = { x: hx + 6, y: -52 - arc }
  }

  return (
    <g transform={`translate(${x},${feetY}) scale(${dir * scale},${scale})`}>
      <ellipse cx={0} cy={0} rx={13} ry={2.6} fill="#0f172a" opacity={0.18} />

      {/* Back leg (hip → knee → ankle) */}
      <path
        d={`M-4 -31 L${bKnee.x} ${bKnee.y} L${bFoot.x} ${bFoot.y}`}
        fill="none"
        stroke="#a38b66"
        strokeWidth={7.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <ellipse cx={bFoot.x + 2} cy={-2} rx={5.2} ry={2.4} fill="#3b82f6" stroke="#1e3a8a" strokeWidth={0.9} />

      {/* Front leg (hip → knee → ankle) */}
      <path
        d={`M4 -31 L${fKnee.x} ${fKnee.y} L${fFoot.x} ${fFoot.y}`}
        fill="none"
        stroke="#c2a982"
        strokeWidth={7.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <line x1={4} y1={-30} x2={fKnee.x} y2={fKnee.y} stroke="#7c674a" strokeWidth={0.8} opacity={0.5} />
      <ellipse cx={fFoot.x + 2.4} cy={-2} rx={5.6} ry={2.5} fill="#60a5fa" stroke="#1e3a8a" strokeWidth={0.9} />

      {/* Pelvis / belt */}
      <rect x={-9} y={-34} width={18} height={5} rx={2} fill="#c2a982" stroke="#7c674a" strokeWidth={0.9} />
      <rect x={-9} y={-34} width={18} height={2.5} rx={1} fill="#3f3f46" />

      {/* Articulated upper body */}
      <g transform={`rotate(${torsoLean} 0 -32)`}>
        {/* Back 2-bone arm */}
        <path
          d={`M-6 -55 L${lElbow.x} ${lElbow.y} L${lHand.x} ${lHand.y}`}
          fill="none"
          stroke="#d99a6c"
          strokeWidth={4.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx={lHand.x} cy={lHand.y} r={2.3} fill="#d99a6c" />
        {/* Back short sleeve */}
        <path
          d={`M-7 -57 L${(-7 + lElbow.x) / 2 - 2} ${(-55 + lElbow.y) / 2}`}
          fill="none"
          stroke="#1d4ed8"
          strokeWidth={6.5}
          strokeLinecap="round"
        />

        {/* Tapered blue polo shirt torso */}
        <path
          d="M-9 -57 Q0 -61 9 -57 L11 -45 L8.5 -32 Q0 -30 -8.5 -32 L-11 -45 Z"
          fill="#2563eb"
          stroke="#1e3a8a"
          strokeWidth={1.1}
        />
        <path d="M-4.5 -58 L0 -52.5 L4.5 -58" fill="#1d4ed8" stroke="#1e3a8a" strokeWidth={0.8} />
        <line x1={0} y1={-52.5} x2={0} y2={-44} stroke="#1e3a8a" strokeWidth={0.9} />
        <circle cx={4.2} cy={-49} r={2.3} fill="#ffffff" />
        <path d="M4.2 -50.5 Q5.5 -49 4.2 -47.5 Q3 -49 4.2 -50.5" fill="#15803d" />

        {/* Neck & shaped head */}
        <rect x={-2.8} y={-63} width={5.6} height={6.5} rx={2} fill="#e8b288" />
        <path d="M-5.4 -71 Q-7 -69 -5.4 -66.5" fill="#e0a476" stroke="#b57d54" strokeWidth={0.6} />
        <ellipse cx={0.4} cy={-70} rx={6.4} ry={7.5} fill="#e8b288" stroke="#b57d54" strokeWidth={0.9} />
        <path d="M-5.8 -71 Q-5 -76 -1 -76 L-2 -71 Z" fill="#27272a" />
        <circle cx={2.8} cy={-70.5} r={0.8} fill="#1e293b" />
        <circle cx={-1.1} cy={-70.5} r={0.8} fill="#1e293b" />
        <line x1={1.6} y1={-72.4} x2={4.1} y2={-72.2} stroke="#1e293b" strokeWidth={0.75} strokeLinecap="round" />
        <line x1={-2.2} y1={-72.2} x2={0.1} y2={-72.4} stroke="#1e293b" strokeWidth={0.75} strokeLinecap="round" />
        <path d="M-0.4 -66.5 Q1.8 -65.1 3.4 -66.6" fill="none" stroke="#9a3412" strokeWidth={0.85} strokeLinecap="round" />

        {/* Green VRG Baseball Cap */}
        <path d="M-6.5 -73 Q0 -83 6.8 -73 Z" fill="#15803d" stroke="#065f46" strokeWidth={0.9} />
        <path d="M1 -73 L11.8 -72 Q12.2 -70.6 9.5 -70.4 L1 -71.3 Z" fill="#166534" stroke="#064e3b" strokeWidth={0.7} />
        <circle cx={2.4} cy={-76.2} r={1.8} fill="#ffffff" />

        {/* Front 2-bone arm */}
        <path
          d={`M6.5 -55 L${rElbow.x} ${rElbow.y} L${rHand.x} ${rHand.y}`}
          fill="none"
          stroke="#e8b288"
          strokeWidth={4.8}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx={rHand.x} cy={rHand.y} r={2.5} fill="#e8b288" stroke="#b57d54" strokeWidth={0.5} />
        {/* Front short sleeve */}
        <path
          d={`M7 -57 L${(7 + rElbow.x) / 2 + 1} ${(-55 + rElbow.y) / 2}`}
          fill="none"
          stroke="#2563eb"
          strokeWidth={6.8}
          strokeLinecap="round"
        />

        {/* Object coupled directly to hands! */}
        {pose === "lift" && (
          <g transform={`translate(${rHand.x + 2}, ${rHand.y - 6}) rotate(${-22 - w01 * 38})`}>
            <ellipse cx={0} cy={0} rx={7} ry={2.5} fill="#fef9c3" stroke="#78350f" strokeWidth={0.6} />
            <rect x={-7} y={0} width={14} height={12} rx={1.5} fill="#94a3b8" fillOpacity={0.35} stroke="#334155" strokeWidth={1.1} />
            <line x1={-3} y1={0} x2={-3} y2={12} stroke="#334155" strokeWidth={0.8} />
            <line x1={2} y1={0} x2={2} y2={12} stroke="#334155" strokeWidth={0.8} />
            <line x1={-7} y1={6} x2={7} y2={6} stroke="#334155" strokeWidth={0.8} />
          </g>
        )}

        {pose === "hook" && (
          <g>
            <line x1={rHand.x} y1={rHand.y} x2={rHand.x + 18} y2={rHand.y + 18} stroke="#334155" strokeWidth={2.3} strokeLinecap="round" />
            <path
              d={`M${rHand.x + 18} ${rHand.y + 18} Q${rHand.x + 24} ${rHand.y + 24} ${rHand.x + 16} ${rHand.y + 25}`}
              fill="none"
              stroke="#0f172a"
              strokeWidth={2.2}
              strokeLinecap="round"
            />
          </g>
        )}

        {pose === "weigh" && (
          <g transform={`translate(${rHand.x - 2}, ${rHand.y - 10})`}>
            <rect x={0} y={6} width={18} height={8} rx={1.8} fill="#eab308" stroke="#92400e" strokeWidth={1} />
            <rect x={1} y={0} width={16} height={7} rx={1.8} fill="#facc15" stroke="#92400e" strokeWidth={1} />
          </g>
        )}
      </g>
    </g>
  )
}

function Wheel({
  cx,
  cy,
  r,
  angle,
  rimColor = "#cbd5e1",
  rimStroke = "#475569",
}: {
  cx: number
  cy: number
  r: number
  angle: number
  rimColor?: string
  rimStroke?: string
}) {
  return (
    <g transform={`rotate(${angle} ${cx} ${cy})`}>
      <circle cx={cx} cy={cy} r={r} fill="#0f172a" stroke="#334155" strokeWidth={1.5} />
      <circle cx={cx} cy={cy} r={r * 0.54} fill={rimColor} stroke={rimStroke} strokeWidth={1.1} />
      <line x1={cx - r * 0.45} y1={cy} x2={cx + r * 0.45} y2={cy} stroke="#334155" strokeWidth={1.2} />
      <line x1={cx} y1={cy - r * 0.45} x2={cx} y2={cy + r * 0.45} stroke="#334155" strokeWidth={1.2} />
      <circle cx={cx} cy={cy} r={Math.max(1.7, r * 0.2)} fill="#1e293b" />
    </g>
  )
}

function ToothedRoller({
  cx,
  cy,
  r,
  angle,
  teeth = 16,
  color = "#64748b",
}: {
  cx: number
  cy: number
  r: number
  angle: number
  teeth?: number
  color?: string
}) {
  const toothW = Math.max(2.2, ((r * 2 * Math.PI) / teeth) * 0.44)
  const toothH = Math.max(2.6, r * 0.2)
  return (
    <g transform={`rotate(${angle} ${cx} ${cy})`}>
      {Array.from({ length: teeth }).map((_, i) => {
        const ang = (i * 360) / teeth
        return (
          <rect
            key={i}
            x={cx - toothW / 2}
            y={cy - r - toothH + 1}
            width={toothW}
            height={toothH}
            rx={0.4}
            fill="#1e293b"
            transform={`rotate(${ang} ${cx} ${cy})`}
          />
        )
      })}
      <circle cx={cx} cy={cy} r={r} fill={color} stroke="#1e293b" strokeWidth={1.4} />
      <circle cx={cx} cy={cy} r={r * 0.44} fill="#e2e8f0" stroke="#334155" strokeWidth={1} />
      <line x1={cx - r + 2} y1={cy} x2={cx + r - 2} y2={cy} stroke="#334155" strokeWidth={1.1} />
      <line x1={cx} y1={cy - r + 2} x2={cx} y2={cy + r - 2} stroke="#334155" strokeWidth={1.1} />
      <circle cx={cx} cy={cy} r={Math.max(1.8, r * 0.16)} fill="#1e293b" />
    </g>
  )
}

// Heavy-duty Tiger-Fang (nanh cọp) rotor used on BOTH Shredder X1 (Tab 03) AND Shredder X2 (Tab 04)!
function TigerFangRoller({
  cx,
  cy,
  r = 15,
  angle,
  teeth = 12,
  flip = false,
  color = "#64748b",
}: {
  cx: number
  cy: number
  r?: number
  angle: number
  teeth?: number
  flip?: boolean
  color?: string
}) {
  const fangDir = flip ? -1 : 1
  return (
    <g transform={`rotate(${angle} ${cx} ${cy})`}>
      {Array.from({ length: teeth }).map((_, i) => {
        const ang = (i * 360) / teeth
        return (
          <path
            key={i}
            d={`M${cx - 3.2 * fangDir} ${cy - r + 1.5} Q${cx + 1.5 * fangDir} ${cy - r - 6.2} ${cx + 5.6 * fangDir} ${cy - r - 5} Q${cx + 3 * fangDir} ${cy - r - 0.8} ${cx + 3 * fangDir} ${cy - r + 1.5} Z`}
            fill="#1e293b"
            stroke="#0f172a"
            strokeWidth={0.5}
            transform={`rotate(${ang} ${cx} ${cy})`}
          />
        )
      })}
      <circle cx={cx} cy={cy} r={r} fill={color} stroke="#0f172a" strokeWidth={1.6} />
      <circle cx={cx} cy={cy} r={r * 0.45} fill="#e2e8f0" stroke="#334155" strokeWidth={1.1} />
      <line x1={cx - r + 3} y1={cy} x2={cx + r - 3} y2={cy} stroke="#334155" strokeWidth={1.1} />
      <line x1={cx} y1={cy - r + 3} x2={cx} y2={cy + r - 3} stroke="#334155" strokeWidth={1.1} />
      <circle cx={cx} cy={cy} r={2.6} fill="#0f172a" />
    </g>
  )
}

function ShreddedRubberPile({
  x,
  baseY = GROUND_Y,
  width,
  height,
  seed = 1,
  chunkCount = 68,
}: {
  x: number
  baseY?: number
  width: number
  height: number
  seed?: number
  chunkCount?: number
}) {
  const chunks = Array.from({ length: chunkCount }).map((_, i) => {
    const r1 = pseudoRand(i * 3.1 + seed * 17)
    const r2 = pseudoRand(i * 5.7 + seed * 31)
    const r3 = pseudoRand(i * 9.3 + seed * 47)
    const u = r1
    const envelope = Math.sin(u * Math.PI)
    const localH = Math.max(4, height * Math.pow(envelope, 0.72))
    const cx = x + 4 + u * (width - 8)
    const cy = baseY - 2 - r2 * (localH - 3)
    const rx = 2.6 + r3 * 3.4
    const ry = 1.8 + pseudoRand(i * 11.1 + seed) * 2.2
    const rot = (r1 - 0.5) * 90
    const color = RUBBER_SHRED_PALETTE[Math.floor(pseudoRand(i * 7.7 + seed * 13) * RUBBER_SHRED_PALETTE.length)]
    return { cx, cy, rx, ry, rot, color }
  })

  return (
    <g>
      <path
        d={`M${x} ${baseY} Q${x + width * 0.25} ${baseY - height * 0.92} ${x + width * 0.5} ${baseY - height} Q${x + width * 0.78} ${baseY - height * 0.88} ${x + width} ${baseY} Z`}
        fill="#6e3510"
        stroke="#5c2b0c"
        strokeWidth={1.1}
      />
      {chunks.map((c, i) => (
        <ellipse
          key={i}
          cx={c.cx}
          cy={c.cy}
          rx={c.rx}
          ry={c.ry}
          fill={c.color}
          stroke="#5c2b0c"
          strokeWidth={0.35}
          transform={`rotate(${c.rot} ${c.cx} ${c.cy})`}
        />
      ))}
    </g>
  )
}

function BayInfoBoard({
  x,
  y,
  bayNumber = "10",
  width = 116,
  height = 68,
}: {
  x: number
  y: number
  bayNumber?: string
  width?: number
  height?: number
}) {
  return (
    <g transform={`translate(${x},${y})`}>
      <rect x={0} y={0} width={width} height={height} rx={5} fill="#f8fafc" stroke="#047857" strokeWidth={1.4} />
      <rect x={0} y={0} width={width} height={17} rx={5} fill="#047857" />
      <rect x={0} y={10} width={width} height={7} fill="#047857" />
      <text x={8} y={11.5} fill="#ffffff" fontSize="6.8" fontWeight="900">SỐ NGĂN</text>
      <rect x={width - 42} y={2.5} width={22} height={12} rx={3} fill="#ffffff" stroke="#f97316" strokeWidth={1} />
      <text x={width - 31} y={11.5} textAnchor="middle" fill="#eab308" fontSize="8.8" fontWeight="900">{bayNumber}</text>
      <MiniQrSvg x={width - 16} y={3} size={11} />
      <line x1={5} y1={21} x2={5} y2={36} stroke="#047857" strokeWidth={1.6} strokeLinecap="round" />
      <text x={9} y={26.5} fill="#475569" fontSize="5.6" fontWeight="800">NGUỒN GỐC:</text>
      <text x={width - 5} y={26.5} textAnchor="end" fill="#0f172a" fontSize="5.8" fontWeight="900">CÔNG TY (CS)</text>
      <text x={9} y={35} fill="#475569" fontSize="5.6" fontWeight="800">LOẠI NL:</text>
      <text x={width - 5} y={35} textAnchor="end" fill="#0f172a" fontSize="5.8" fontWeight="900">ĐÔNG CHÉN</text>
      <line x1={3} y1={38.5} x2={width - 3} y2={38.5} stroke="#e2e8f0" strokeWidth={0.8} />
      <line x1={5} y1={41} x2={5} y2={53} stroke="#047857" strokeWidth={1.6} strokeLinecap="round" />
      <text x={9} y={46.5} fill="#475569" fontSize="5.6" fontWeight="800">SỐ LƯỢNG:</text>
      <text x={width - 5} y={46.5} textAnchor="end" fill="#0f172a" fontSize="5.8" fontWeight="900">123,445 tấn</text>
      <text x={9} y={53} fill="#047857" fontSize="5.3" fontWeight="900">EUDR</text>
      <rect x={width - 20} y={48} width={14} height={7} rx={2} fill="#dcfce7" stroke="#16a34a" strokeWidth={0.7} />
      <path d={`M${width - 16} 51.5 L${width - 13.5} 53.6 L${width - 9.5} 49.4`} fill="none" stroke="#15803d" strokeWidth={1.2} strokeLinecap="round" />
      <rect x={0} y={height - 10.5} width={width} height={10.5} rx={4} fill="#047857" />
      <rect x={0} y={height - 10.5} width={width} height={4} fill="#047857" />
      <text x={width / 2} y={height - 3.2} textAnchor="middle" fill="#fef08a" fontSize="5.4" fontWeight="900">
        Lưu ủ theo quy trình
      </text>
    </g>
  )
}

function RoundSteelBasket({ x, y, scale = 1 }: { x: number; y: number; scale?: number }) {
  const lumps = [
    { cx: 10, cy: 13, r: 4.5, f: "#fef9c3" },
    { cx: 18, cy: 11, r: 4.8, f: "#fde68a" },
    { cx: 26, cy: 13, r: 4.4, f: "#e7e5e4" },
    { cx: 14, cy: 7, r: 4.2, f: "#fefce8" },
    { cx: 22, cy: 6, r: 4.5, f: "#d6d3d1" },
    { cx: 18, cy: 3, r: 3.8, f: "#fef3c7" },
    { cx: 8, cy: 19, r: 4.2, f: "#d6d3d1" },
    { cx: 15, cy: 20, r: 4.4, f: "#fef9c3" },
    { cx: 22, cy: 19, r: 4.5, f: "#fde68a" },
    { cx: 29, cy: 20, r: 4.0, f: "#e7e5e4" },
    { cx: 10, cy: 27, r: 4.2, f: "#e7e5e4" },
    { cx: 18, cy: 27, r: 4.6, f: "#fefce8" },
    { cx: 26, cy: 27, r: 4.4, f: "#d6d3d1" },
    { cx: 14, cy: 34, r: 4.2, f: "#fde68a" },
    { cx: 23, cy: 34, r: 4.3, f: "#fef9c3" },
  ]
  return (
    <g transform={`translate(${x},${y}) scale(${scale})`}>
      <ellipse cx={18} cy={14} rx={15} ry={4.5} fill="#57534e" />
      <rect x={3} y={14} width={30} height={26} fill="#78716c" opacity={0.35} />
      {lumps.map((l, i) => (
        <circle key={i} cx={l.cx} cy={l.cy} r={l.r} fill={l.f} stroke="#a8a29e" strokeWidth={0.7} />
      ))}
      {[18, 25, 32, 39].map((ry) => (
        <line key={ry} x1={3} y1={ry} x2={33} y2={ry} stroke="#475569" strokeWidth={1.1} />
      ))}
      {[5, 10, 15, 21, 26, 31].map((rx) => (
        <line key={rx} x1={rx} y1={14} x2={rx} y2={40} stroke="#334155" strokeWidth={0.95} />
      ))}
      <ellipse cx={18} cy={40} rx={15} ry={3.8} fill="none" stroke="#1e293b" strokeWidth={1.5} />
      <line x1={3} y1={14} x2={3} y2={40} stroke="#1e293b" strokeWidth={1.7} />
      <line x1={33} y1={14} x2={33} y2={40} stroke="#1e293b" strokeWidth={1.7} />
      <ellipse cx={18} cy={14} rx={15} ry={4.2} fill="none" stroke="#1e293b" strokeWidth={1.8} />
    </g>
  )
}

function DryingBoxSideView({
  x,
  y,
  width = 136,
  height = 31,
  fillRatio = 1,
  hot = false,
  heatPhase = 0,
}: {
  x: number
  y: number
  width?: number
  height?: number
  fillRatio?: number
  hot?: boolean
  heatPhase?: number
}) {
  const compartments = 14
  const cellW = width / compartments
  const filledCount = Math.round(clamp01(fillRatio) * compartments)
  const wheelR = Math.max(2.6, height * 0.11)
  const frameH = Math.max(3.8, height * 0.16)

  return (
    <g transform={`translate(${x},${y})`}>
      {hot &&
        [0.18, 0.4, 0.62, 0.84].map((u, i) => {
          const hx = width * u
          const shift = Math.sin(heatPhase * Math.PI * 6 + i * 1.4) * 3
          return (
            <path
              key={`heat-${i}`}
              d={`M${hx} -6 Q${hx + shift} -14 ${hx - shift} -22 T${hx + shift * 0.5} -34`}
              fill="none"
              stroke={i % 2 === 0 ? "#ef4444" : "#f97316"}
              strokeWidth={1.8}
              strokeLinecap="round"
              opacity={0.78}
            />
          )
        })}
      {Array.from({ length: filledCount }).map((_, i) => (
        <ellipse
          key={`m-${i}`}
          cx={i * cellW + cellW / 2}
          cy={0}
          rx={cellW * 0.48}
          ry={Math.max(2.2, height * 0.14)}
          fill={hot ? (i % 2 === 0 ? "#fbbf24" : "#f59e0b") : i % 2 === 0 ? "#fef9c3" : "#fde68a"}
          stroke={hot ? "#b45309" : "#ca8a04"}
          strokeWidth={0.45}
        />
      ))}
      <rect
        x={0}
        y={0}
        width={width}
        height={height}
        rx={2}
        fill={hot ? "#d97706" : "#ca8a04"}
        stroke={hot ? "#9a3412" : "#78350f"}
        strokeWidth={1.5}
      />
      <rect
        x={1}
        y={1.5}
        width={width - 2}
        height={Math.max(2.5, height * 0.18)}
        fill={hot ? "#fb923c" : "#eab308"}
        opacity={0.65}
      />
      {Array.from({ length: compartments - 1 }).map((_, i) => (
        <line
          key={`p-${i}`}
          x1={(i + 1) * cellW}
          y1={1}
          x2={(i + 1) * cellW}
          y2={height - 1}
          stroke={hot ? "#7c2d12" : "#78350f"}
          strokeWidth={0.95}
          opacity={0.85}
        />
      ))}
      <line x1={0} y1={0} x2={width} y2={0} stroke="#451a03" strokeWidth={1.6} />
      <line x1={0} y1={height} x2={width} y2={height} stroke="#451a03" strokeWidth={1.5} />
      <rect x={-2} y={height} width={width + 4} height={frameH} rx={1} fill="#15803d" stroke="#064e3b" strokeWidth={0.8} />
      <circle cx={width * 0.14} cy={height + frameH + wheelR - 0.5} r={wheelR} fill="#0f172a" />
      <circle cx={width * 0.86} cy={height + frameH + wheelR - 0.5} r={wheelR} fill="#0f172a" />
    </g>
  )
}

function GroundedDumpTruck({
  x,
  tipDeg = 0,
  loadLevel = 1,
  wheelAngle = 0,
  plate,
  bedColor = "#047857",
  cabColor = "#065f46",
  bedStroke = "#022c22",
}: {
  x: number
  tipDeg?: number
  loadLevel?: number
  wheelAngle?: number
  plate: string
  bedColor?: string
  cabColor?: string
  bedStroke?: string
}) {
  const y = GROUND_Y - 67 // 165
  const clampedLoad = clamp01(loadLevel)
  const loadScaleY = 0.15 + 0.85 * clampedLoad
  const rad = (-tipDeg * Math.PI) / 180
  const bedAnchorX = 62 * Math.cos(rad)
  const bedAnchorY = 49 + 62 * Math.sin(rad)
  const gateOpen = tipDeg > 4 ? Math.min(24, (tipDeg - 4) * 1.1) : 0

  return (
    <g transform={`translate(${x},${y})`}>
      <ellipse cx={54} cy={67} rx={52} ry={3.2} fill="#0f172a" opacity={0.18} />
      <rect x={0} y={48} width={104} height={8} rx={2} fill="#1e293b" />
      {tipDeg > 0.6 && (
        <line x1={62} y1={51} x2={bedAnchorX} y2={bedAnchorY} stroke="#94a3b8" strokeWidth={4.2} strokeLinecap="round" />
      )}
      <g transform={`rotate(${-tipDeg} 0 49)`}>
        {clampedLoad > 0.04 && (
          <g transform={`translate(0, ${49 * (1 - loadScaleY)}) scale(1, ${loadScaleY})`}>
            <path d="M5 22 Q20 6 39 9 Q56 5 70 22 V32 H5 Z" fill="#7c3f14" />
            {[
              { cx: 14, cy: 17, r: 4.2, f: "#8c4a19" },
              { cx: 24, cy: 13, r: 4.6, f: "#aa6324" },
              { cx: 35, cy: 12, r: 4.8, f: "#b8712c" },
              { cx: 47, cy: 11, r: 4.5, f: "#9c561e" },
              { cx: 58, cy: 16, r: 4.3, f: "#c28038" },
            ].map((c, i) => (
              <circle key={i} cx={c.cx} cy={c.cy} r={c.r} fill={c.f} stroke="#5c2b0c" strokeWidth={0.45} />
            ))}
          </g>
        )}
        <path d="M0 18 H74 V49 H0 Z" fill={bedColor} stroke={bedStroke} strokeWidth={1.8} />
        {[18, 36, 54].map((rx) => (
          <line key={rx} x1={rx} y1={19} x2={rx} y2={48} stroke={bedStroke} strokeWidth={1.3} opacity={0.5} />
        ))}
        <g transform={`rotate(${gateOpen} 0 18)`}>
          <rect x={-1.5} y={18} width={4.5} height={31} rx={1} fill={bedStroke} />
        </g>
        <circle cx={0} cy={49} r={3} fill="#fbbf24" stroke="#0f172a" strokeWidth={1} />
        <rect x={20} y={28} width={34} height={13} rx={3} fill="#fef3c7" stroke="#0f172a" strokeWidth={1} />
        <text x={37} y={37.5} textAnchor="middle" fill="#0f172a" fontSize="9" fontWeight="900">
          {plate}
        </text>
      </g>
      <path d="M77 12 H96 L106 28 V49 H77 Z" fill={cabColor} stroke={bedStroke} strokeWidth={1.8} />
      <polygon points="81,16 94,16 102,30 81,30" fill="#bae6fd" stroke="#0369a1" strokeWidth={1} />
      <rect x={84} y={25} width={8} height={5} rx={1.5} fill="#2563eb" />
      <circle cx={88} cy={22.5} r={3} fill="#e8b288" />
      <path d="M84.5 21.5 Q88 18 91.5 21.5 Z" fill="#15803d" />
      <rect x={101} y={39} width={5} height={6} rx={1} fill="#fef08a" />
      <rect x={99} y={45} width={8} height={5} rx={1} fill="#334155" />
      <text x={89} y={44.5} textAnchor="middle" fill="#fde68a" fontSize="6.5" fontWeight="900">
        {plate}
      </text>
      <Wheel cx={22} cy={58} r={9} angle={wheelAngle} rimColor="#e2e8f0" />
      <Wheel cx={86} cy={58} r={9} angle={wheelAngle} rimColor="#e2e8f0" />
    </g>
  )
}

function GroundedLoader({
  x,
  boomDeg = 0,
  bucketDeg = 0,
  hasLoad = true,
  wheelAngle = 0,
}: {
  x: number
  boomDeg?: number
  bucketDeg?: number
  hasLoad?: boolean
  wheelAngle?: number
}) {
  const y = GROUND_Y - 68 // 164
  return (
    <g transform={`translate(${x},${y})`}>
      <ellipse cx={42} cy={68} rx={42} ry={3.2} fill="#0f172a" opacity={0.18} />
      <path d="M0 30 H18 V50 H5 Q0 50 0 43 Z" fill="#b45309" stroke="#78350f" strokeWidth={1.6} />
      <rect x={3} y={35} width={10} height={4} rx={1} fill="#1e293b" />
      <path d="M18 26 H46 L52 34 V50 H18 Z" fill="#f59e0b" stroke="#92400e" strokeWidth={1.6} />
      <rect x={23} y={31} width={17} height={2.8} rx={1} fill="#78350f" />
      <rect x={23} y={37} width={17} height={2.8} rx={1} fill="#78350f" />
      <path d="M36 6 H58 L64 26 H36 Z" fill="#fbbf24" stroke="#78350f" strokeWidth={1.6} />
      <polygon points="40,10 55,10 60,24 40,24" fill="#bae6fd" stroke="#0369a1" strokeWidth={1} />
      <rect x={44} y={19} width={8} height={5} rx={1.5} fill="#2563eb" />
      <circle cx={48} cy={16.5} r={3.1} fill="#e8b288" />
      <path d="M44.5 15.8 Q48 12 51.5 15.8 Z" fill="#15803d" />
      <circle cx={47} cy={3.5} r={2.4} fill="#ef4444" />
      <rect x={26} y={14} width={3.5} height={12} rx={1} fill="#334155" />

      <g transform={`rotate(${boomDeg} 56 36)`}>
        <path d="M52 32 L92 18 L94 24 L56 40 Z" fill="#d97706" stroke="#78350f" strokeWidth={1.4} />
        <line x1={58} y1={42} x2={87} y2={28} stroke="#475569" strokeWidth={3} strokeLinecap="round" />
        <g transform={`rotate(${bucketDeg} 92 22)`}>
          <path d="M90 12 H112 Q116 26 106 34 H88 Z" fill="#475569" stroke="#1e293b" strokeWidth={1.6} />
          {hasLoad && (
            <g>
              <path d="M92 13 Q101 3 110 13 Z" fill="#7c3f14" />
              <circle cx={97} cy={10} r={3} fill="#9c561e" />
              <circle cx={104} cy={9} r={2.8} fill="#b8712c" />
            </g>
          )}
        </g>
      </g>

      <Wheel cx={18} cy={54} r={14} angle={wheelAngle} rimColor="#fbbf24" rimStroke="#78350f" />
      <Wheel cx={56} cy={54} r={14} angle={wheelAngle} rimColor="#fbbf24" rimStroke="#78350f" />
    </g>
  )
}

// Grounded Forklift with REALISTIC SEATED HUMAN OPERATOR (bent legs, torso, bent arm gripping steering wheel!)
function GroundedForklift({
  x,
  liftY = 0,
  wheelAngle = 0,
  load,
}: {
  x: number
  liftY?: number
  wheelAngle?: number
  load?: React.ReactNode
}) {
  const y = GROUND_Y - 88 // 144
  const innerMastOffset = Math.max(0, liftY - 16)
  return (
    <g transform={`translate(${x},${y})`}>
      <ellipse cx={38} cy={88} rx={36} ry={3.2} fill="#0f172a" opacity={0.18} />
      <path d="M0 40 H46 L52 62 V74 H8 Q0 74 0 64 Z" fill="#ea580c" stroke="#9a3412" strokeWidth={1.8} />
      <rect x={4} y={46} width={14} height={5} rx={1.5} fill="#1e293b" />
      <rect x={4} y={55} width={14} height={5} rx={1.5} fill="#1e293b" />
      <rect x={0} y={64} width={52} height={5} fill="#0f172a" />

      {/* Seat & steering column */}
      <path d="M24 30 L28 30 L30 41 L40 41" fill="none" stroke="#1e293b" strokeWidth={3.6} strokeLinecap="round" strokeLinejoin="round" />
      <line x1={52} y1={42} x2={47} y2={28} stroke="#334155" strokeWidth={2.4} strokeLinecap="round" />
      <line x1={43} y1={28} x2={51} y2={26} stroke="#0f172a" strokeWidth={2.6} strokeLinecap="round" />

      {/* Realistic Seated Driver */}
      {/* Bent khaki legs on pedals */}
      <path d="M32 39 L43 39 L48 49" fill="none" stroke="#c2a982" strokeWidth={5.2} strokeLinecap="round" strokeLinejoin="round" />
      <ellipse cx={49.5} cy={50} rx={3.5} ry={1.8} fill="#60a5fa" stroke="#1e3a8a" strokeWidth={0.6} />
      {/* Tapered blue polo torso leaning slightly toward wheel */}
      <path d="M29 22 Q33 20 38 22 L40 39 L30 39 Z" fill="#2563eb" stroke="#1e3a8a" strokeWidth={0.9} />
      {/* Articulated arm: shoulder → elbow → hand gripping steering wheel */}
      <path d="M36 25 L41 31 L47 28" fill="none" stroke="#e8b288" strokeWidth={3.6} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M35 24 L39 29" fill="none" stroke="#2563eb" strokeWidth={5} strokeLinecap="round" />
      {/* Neck, natural head, ear & green VRG cap */}
      <rect x={32} y={18} width={4} height={4.5} rx={1.5} fill="#e8b288" />
      <ellipse cx={34.5} cy={14} rx={4.8} ry={5.6} fill="#e8b288" stroke="#b57d54" strokeWidth={0.7} />
      <circle cx={36.6} cy={13.5} r={0.7} fill="#1e293b" />
      <path d="M29.5 12 Q34.5 5 39.5 12 Z" fill="#15803d" stroke="#065f46" strokeWidth={0.7} />
      <path d="M35 12 L42.5 12.6 L40.8 14 L35 13.4 Z" fill="#166534" />

      {/* Safety cage */}
      <path d="M18 40 L22 5 H56 L62 40" fill="none" stroke="#1e293b" strokeWidth={3.2} strokeLinejoin="round" />
      <line x1={38} y1={5} x2={38} y2={40} stroke="#1e293b" strokeWidth={2} opacity={0.45} />
      <circle cx={26} cy={2} r={2.5} fill="#fbbf24" stroke="#b45309" strokeWidth={0.8} />

      <rect x={63} y={-22} width={6} height={102} rx={1.4} fill="#334155" stroke="#0f172a" strokeWidth={1.3} />
      <rect x={69} y={-14 - innerMastOffset} width={4.5} height={94} rx={1} fill="#64748b" />

      <g transform={`translate(0, ${-liftY})`}>
        <rect x={71} y={56} width={6} height={24} rx={1} fill="#0f172a" />
        <rect x={73} y={76} width={60} height={4.5} rx={1} fill="#334155" stroke="#0f172a" strokeWidth={0.9} />
        {load}
      </g>

      <Wheel cx={52} cy={74} r={14} angle={wheelAngle} rimColor="#cbd5e1" />
      <Wheel cx={14} cy={78} r={10} angle={wheelAngle} rimColor="#cbd5e1" />
    </g>
  )
}

function FinishedPallet({
  x,
  y,
  label,
  tone = "amber",
}: {
  x: number
  y: number
  label: string
  tone?: "amber" | "sky"
}) {
  const fill = tone === "amber" ? "#fef3c7" : "#e0f2fe"
  const stroke = tone === "amber" ? "#b45309" : "#0284c7"
  const inner = tone === "amber" ? "#d97706" : "#38bdf8"
  return (
    <g transform={`translate(${x},${y})`}>
      <rect x={4} y={0} width={76} height={58} rx={4} fill={fill} stroke={stroke} strokeWidth={1.8} />
      <rect x={10} y={6} width={64} height={46} rx={2} fill={inner} opacity={0.86} />
      <line x1={10} y1={22} x2={74} y2={22} stroke="#fff" strokeWidth={0.8} opacity={0.45} />
      <line x1={10} y1={37} x2={74} y2={37} stroke="#fff" strokeWidth={0.8} opacity={0.45} />
      <MiniQrSvg x={30} y={17} size={24} />
      <rect x={14} y={44} width={56} height={11} rx={2.5} fill="#0f172a" opacity={0.88} />
      <text x={42} y={52} textAnchor="middle" fill="#fde68a" fontSize="6.5" fontWeight="900">{label}</text>
      <rect x={0} y={58} width={84} height={8} rx={1.2} fill="#78350f" stroke="#451a03" strokeWidth={1} />
      <rect x={14} y={60} width={16} height={5} fill="#451a03" />
      <rect x={54} y={60} width={16} height={5} fill="#451a03" />
    </g>
  )
}

function SteelCratePallet({ x, y, label }: { x: number; y: number; label: string }) {
  return (
    <g transform={`translate(${x},${y})`}>
      <rect x={4} y={0} width={76} height={58} rx={3} fill="#e2e8f0" stroke="#475569" strokeWidth={1.8} />
      {[19, 34, 49, 64].map((rx) => (
        <line key={rx} x1={rx} y1={2} x2={rx} y2={56} stroke="#94a3b8" strokeWidth={1.6} />
      ))}
      <line x1={5} y1={24} x2={79} y2={24} stroke="#94a3b8" strokeWidth={1.4} />
      <MiniQrSvg x={29} y={11} size={24} />
      <rect x={14} y={43} width={56} height={11} rx={2.5} fill="#065f46" />
      <text x={42} y={51} textAnchor="middle" fill="#fef08a" fontSize="6.2" fontWeight="900">{label}</text>
      <rect x={0} y={58} width={84} height={8} rx={1.2} fill="#92400e" stroke="#451a03" strokeWidth={1} />
    </g>
  )
}

// Surface-mounted rotating paddle wheel matching cung_cap_dl/R1.png
function SurfacePaddleWheel({
  cx,
  cy,
  r = 16,
  angle,
  spokes = 5,
}: {
  cx: number
  cy: number
  r?: number
  angle: number
  spokes?: number
}) {
  return (
    <g transform={`rotate(${angle} ${cx} ${cy})`}>
      {Array.from({ length: spokes }).map((_, i) => {
        const ang = (i * 360) / spokes
        return (
          <line
            key={i}
            x1={cx}
            y1={cy}
            x2={cx}
            y2={cy - r}
            stroke="#1e293b"
            strokeWidth={2.5}
            strokeLinecap="round"
            transform={`rotate(${ang} ${cx} ${cy})`}
          />
        )
      })}
      <circle cx={cx} cy={cy} r={3.2} fill="#0f172a" stroke="#475569" strokeWidth={0.8} />
    </g>
  )
}

// Horizontal rotary surface agitator spinning 360° on the water surface (used on R2 & R4)
function SurfaceRotaryAgitator({
  cx,
  surfaceY,
  radius = 24,
  angle,
}: {
  cx: number
  surfaceY: number
  radius?: number
  angle: number
}) {
  const rad = (angle * Math.PI) / 180
  return (
    <g>
      {/* Overhead motor + vertical drive shaft stopping at water surface */}
      <rect x={cx - 8} y={surfaceY - 22} width={16} height={8} rx={2.5} fill="#334155" stroke="#0f172a" strokeWidth={1} />
      <line x1={cx} y1={surfaceY - 14} x2={cx} y2={surfaceY} stroke="#1e293b" strokeWidth={3} strokeLinecap="round" />
      {/* Swirling water surface rings */}
      <ellipse
        cx={cx}
        cy={surfaceY + 1}
        rx={radius * 0.96}
        ry={radius * 0.24}
        fill="none"
        stroke="#e0f2fe"
        strokeWidth={1.3}
        strokeDasharray="6 4"
        opacity={0.82}
      />
      {/* 4 horizontal blades rotating in perspective on the water surface */}
      {[0, 90, 180, 270].map((offset) => {
        const a = rad + (offset * Math.PI) / 180
        const bx = cx + Math.cos(a) * radius
        const by = surfaceY + Math.sin(a) * radius * 0.26
        return (
          <g key={offset}>
            <line x1={cx} y1={surfaceY} x2={bx} y2={by} stroke="#1e293b" strokeWidth={2.4} strokeLinecap="round" />
            <line x1={bx} y1={by} x2={bx} y2={by + 3.8} stroke="#0f172a" strokeWidth={3} strokeLinecap="round" />
          </g>
        )
      })}
      <ellipse cx={cx} cy={surfaceY} rx={4.2} ry={2.2} fill="#0f172a" stroke="#64748b" strokeWidth={0.8} />
    </g>
  )
}

// 3-Roll Counter-Rotating Crumbler faithful to cung_cap_dl/can_cat.png:
// - Main drum rotates COUNTER-CLOCKWISE (-angle)
// - Small 3rd toothed feed roller on LEFT rotates CLOCKWISE (+angle * 1.4)
// - Stationary beveled counter-blade sits bottom-left with a kissing gap against drum teeth
// - Rubber sheet curves cleanly over the 3rd feed roller down into the cutting gap
function CrumblerMachine({
  cx,
  cy,
  r = 23,
  angle,
  label,
  crumbColor = "#d97706",
  crumbRadius = 3.6,
  crumbCount = 14,
  fallSpeed = 2.0,
  sheetColor = "#fcd34d",
  sheetStroke = "#b45309",
  sheetThickness = 5,
  feedStartX,
  feedStartY,
  progress,
}: {
  cx: number
  cy: number
  r?: number
  angle: number
  label: string
  crumbColor?: string
  crumbRadius?: number
  crumbCount?: number
  fallSpeed?: number
  sheetColor?: string
  sheetStroke?: string
  sheetThickness?: number
  feedStartX?: number
  feedStartY?: number
  progress: number
}) {
  const teeth = 24
  const fr = Math.max(7, Math.round(r * 0.34))
  const fx = cx - r - (r >= 22 ? 18 : 16)
  const fy = cy + Math.round(r * 0.44)
  const bladeTopY = fy + fr + 3
  const bladeBotY = bladeTopY + 6
  const startX = feedStartX ?? fx - fr - 18
  const startY = feedStartY ?? fy - fr - 1.5
  const feedPath = `M${startX} ${startY} L${fx - 2} ${startY} Q${fx + fr + 2} ${startY} ${fx + fr + 3.5} ${fy + 2} L${cx - r - 2} ${bladeTopY - 1}`

  return (
    <g>
      <rect
        x={fx - fr - 12}
        y={cy - r - 12}
        width={cx + r - (fx - fr) + 24}
        height={bladeBotY - (cy - r) + 18}
        rx={10}
        fill="#f1f5f9"
        stroke="#334155"
        strokeWidth={2}
      />

      {/* Curved incoming rubber sheet threading OVER the 3rd feed roller down into cutting gap */}
      <path d={feedPath} fill="none" stroke={sheetStroke} strokeWidth={sheetThickness + 1.0} strokeLinecap="round" strokeLinejoin="round" />
      <path d={feedPath} fill="none" stroke={sheetColor} strokeWidth={Math.max(1.1, sheetThickness - 0.3)} strokeLinecap="round" strokeLinejoin="round" />
      <path
        d={feedPath}
        fill="none"
        stroke={sheetStroke}
        strokeWidth={0.9}
        strokeDasharray="2.5 6.5"
        strokeDashoffset={-progress * 42}
        strokeLinecap="round"
      />

      {/* Small 3rd clockwise toothed feed roller on LEFT */}
      <ToothedRoller cx={fx} cy={fy} r={fr} angle={angle * 1.4} teeth={8} color="#94a3b8" />

      {/* Main toothed cutting drum rotating COUNTER-CLOCKWISE (-angle) */}
      <g transform={`rotate(${-angle} ${cx} ${cy})`}>
        {Array.from({ length: teeth }).map((_, i) => {
          const ang = (i * 360) / teeth
          return (
            <rect
              key={i}
              x={cx - 2.1}
              y={cy - r - 3.6}
              width={4.2}
              height={5.4}
              rx={0.45}
              fill="#1e293b"
              transform={`rotate(${ang} ${cx} ${cy})`}
            />
          )
        })}
        <circle cx={cx} cy={cy} r={r} fill="#cbd5e1" stroke="#1e293b" strokeWidth={2.1} />
        <circle cx={cx} cy={cy} r={r * 0.48} fill="#ffffff" stroke="#1e293b" strokeWidth={1.9} />
        <circle cx={cx} cy={cy} r={r * 0.16} fill="#334155" />
      </g>

      {/* Stationary beveled counter-blade bottom-left kissing drum teeth (~1.5px gap) */}
      <polygon
        points={`${fx - fr - 3},${bladeTopY} ${cx - r - 4},${bladeTopY} ${cx - r + 10},${bladeBotY} ${fx - fr - 3},${bladeBotY}`}
        fill="#475569"
        stroke="#0f172a"
        strokeWidth={1.3}
      />

      {/* Falling crumbs exiting directly beneath the cutting gap into water sump */}
      {Array.from({ length: crumbCount }).map((_, i) => {
        const offset = i / crumbCount + pseudoRand(i * 4.3) * 0.12
        const t = (progress * fallSpeed + offset) % 1
        const dx = (pseudoRand(i * 9.7) - 0.5) * 40
        return (
          <circle
            key={i}
            cx={cx - 2 + dx}
            cy={bladeBotY + 3 + t * 28}
            r={crumbRadius * (0.78 + pseudoRand(i * 2.3) * 0.42)}
            fill={i % 3 === 0 ? crumbColor : i % 3 === 1 ? "#fef3c7" : "#c28038"}
            stroke="#5c2b0c"
            strokeWidth={0.4}
            opacity={1 - t * 0.22}
          />
        )
      })}

      <rect x={cx - 46} y={cy - r - 29} width={88} height={17} rx={6} fill="#1e293b" />
      <text x={cx - 2} y={cy - r - 17.5} textAnchor="middle" fill="#fbbf24" fontSize="8" fontWeight="900">{label}</text>
    </g>
  )
}

function CrumbPump({
  cx,
  cy,
  angle,
  label = "BƠM CỐM",
}: {
  cx: number
  cy: number
  angle: number
  label?: string
}) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={13} fill="#0284c7" stroke="#0c4a6e" strokeWidth={2} />
      <g transform={`rotate(${angle} ${cx} ${cy})`}>
        <path d={`M${cx - 7.5} ${cy} Q${cx} ${cy - 7.5} ${cx + 7.5} ${cy} Q${cx} ${cy + 7.5} ${cx - 7.5} ${cy}`} fill="#e0f2fe" />
        <circle cx={cx} cy={cy} r={2.8} fill="#0c4a6e" />
      </g>
      <text x={cx} y={cy + 23} textAnchor="middle" fill="#0c4a6e" fontSize="7.2" fontWeight="900">{label}</text>
    </g>
  )
}

// ─── 11-Tab Widescreen Animated Scenes (Progressive Step-by-Step Reveal!) ───────

function SceneArtwork({
  sceneIdx,
  progress,
  lang,
  onOpenQr,
}: {
  sceneIdx: number
  progress: number
  lang: Lang
  onOpenQr: () => void
}) {
  const ui = PRODUCTION_ANIM_UI
  const spinSlow = progress * 420
  const spinFast = progress * 1080

  const bg = (
    <>
      <defs>
        <linearGradient id={`pfSky-${sceneIdx}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={sceneIdx === 10 ? "#064e3b" : "#ecfdf5"} />
          <stop offset="65%" stopColor={sceneIdx === 10 ? "#065f46" : "#fffbeb"} />
          <stop offset="100%" stopColor={sceneIdx === 10 ? "#022c22" : "#fef3c7"} />
        </linearGradient>
      </defs>
      <rect width="760" height="280" rx="14" fill={`url(#pfSky-${sceneIdx})`} />
    </>
  )

  const road = (
    <g>
      <rect x={0} y={GROUND_Y} width={760} height={48} fill="#334155" />
      <rect x={0} y={GROUND_Y} width={760} height={3} fill="#475569" />
      <line x1={0} y1={254} x2={760} y2={254} stroke="#94a3b8" strokeWidth={2} strokeDasharray="18 16" opacity={0.55} />
    </g>
  )

  // ── TAB 01: Step 1 App điều xe → Step 2 Đường lô & xe 15B → Step 3 Điểm E1 ──
  if (sceneIdx === 0) {
    const dispatched = progress >= 0.36
    const roadRev = reveal(progress, 0.34, 0.08)
    const e1Rev = reveal(progress, 0.56, 0.08)
    const driveT = easeInOut(seg(progress, 0.38, 0.94))
    const truckX = lerp(346, 618, driveT)
    const wheelAngle = (truckX - 346) * 3.8
    const lots = ["A1", "A2", "B1", "B2", "B3"]

    return (
      <svg viewBox="0 0 760 280" className="h-full w-full">
        {bg}

        {/* Step 2: Plantation road & truck appear ONLY after dispatch */}
        {roadRev > 0 && (
          <g opacity={roadRev}>
            {[362, 420, 478, 536, 594, 652, 710].map((tx, i) => (
              <g key={`far-${tx}`} opacity={i % 2 === 0 ? 0.95 : 0.85}>
                <rect x={tx - 3} y={96} width={6} height={82} rx={1.5} fill="#78350f" />
                <ellipse cx={tx} cy={80} rx={21} ry={26} fill={i % 2 === 0 ? "#15803d" : "#16a34a"} />
                <ellipse cx={tx - 6} cy={72} rx={9} ry={11} fill="#22c55e" opacity={0.6} />
              </g>
            ))}
            <rect x={328} y={176} width={432} height={58} fill="#d6d3d1" />
            <rect x={328} y={208} width={432} height={24} fill="#334155" />
            <rect x={328} y={GROUND_Y} width={432} height={48} fill="#14532d" opacity={0.22} />
            <line x1={328} y1={220} x2={760} y2={220} stroke="#fde68a" strokeWidth={2} strokeDasharray="16 14" opacity={0.75} />

            {/* Step 3: Destination Điểm E1 shed */}
            {e1Rev > 0 && (
              <g opacity={e1Rev} transform={`translate(0, ${(1 - e1Rev) * 8})`}>
                <polygon points="658,136 704,116 750,136" fill="#0f766e" stroke="#134e4a" strokeWidth={1.6} />
                <rect x={662} y={136} width={4} height={GROUND_Y - 136} fill="#334155" />
                <rect x={742} y={136} width={4} height={GROUND_Y - 136} fill="#334155" />
                <rect x={662} y={124} width={84} height={18} rx={4} fill="#064e3b" stroke="#fde68a" strokeWidth={1} />
                <text x={704} y={136} textAnchor="middle" fill="#fef08a" fontSize="8.2" fontWeight="900">ĐIỂM E1</text>
              </g>
            )}

            <rect x={342} y={142} width={52} height={18} rx={4} fill="#0f172a" />
            <text x={368} y={154} textAnchor="middle" fill="#fde68a" fontSize="7.5" fontWeight="900">NMCB</text>
            <rect x={366} y={160} width={4} height={22} fill="#475569" />

            <GroundedDumpTruck x={truckX} tipDeg={0} loadLevel={0} wheelAngle={wheelAngle} plate="15B" />

            <g transform={`translate(${truckX + 18}, 140)`}>
              <rect x={0} y={0} width={86} height={20} rx={6} fill="#059669" stroke="#ecfdf5" strokeWidth={1.2} />
              <text x={43} y={13} textAnchor="middle" fill="#fff" fontSize="7.2" fontWeight="900">✓ Lệnh: E1 · Phiên A</text>
            </g>

            {[378, 462, 546, 630, 714].map((tx, i) => (
              <g key={`near-${tx}`} opacity={0.9}>
                <rect x={tx - 3.5} y={246} width={7} height={34} rx={1.5} fill="#78350f" />
                <ellipse cx={tx} cy={258} rx={24} ry={16} fill={i % 2 === 0 ? "#166534" : "#15803d"} />
                <ellipse cx={tx - 6} cy={252} rx={10} ry={7} fill="#22c55e" opacity={0.55} />
              </g>
            ))}

            <rect x={442} y={12} width={196} height={20} rx={6} fill="#064e3b" opacity={0.92} />
            <text x={540} y={25} textAnchor="middle" fill="#fde68a" fontSize="8.5" fontWeight="900">
              ĐƯỜNG LÔ CAO SU → ĐIỂM E1
            </text>

            {[0, 0.5].map((o, i) => {
              const wt = ((progress - 0.34) * 4 + o) % 1
              return (
                <circle key={i} cx={326 + wt * 28} cy={196} r={4 + wt * 6} fill="none" stroke="#10b981" strokeWidth={2} opacity={1 - wt} />
              )
            })}
          </g>
        )}

        {/* Step 1: NMCB Dispatch App UI (always visible first!) */}
        <g>
          <rect x={14} y={12} width={310} height={256} rx={18} fill="#0f172a" stroke="#334155" strokeWidth={2.5} />
          <rect x={22} y={20} width={294} height={240} rx={12} fill="#f8fafc" />
          <rect x={22} y={20} width={294} height={36} rx={12} fill="#065f46" />
          <rect x={22} y={40} width={294} height={16} fill="#065f46" />
          <circle cx={42} cy={38} r={8} fill="#10b981" />
          <text x={42} y={41} textAnchor="middle" fill="#fff" fontSize="8" fontWeight="900">N</text>
          <text x={58} y={36} fill="#fff" fontSize="10" fontWeight="900">ĐIỀU XE · NMCB</text>
          <text x={58} y={48} fill="#a7f3d0" fontSize="7.2" fontWeight="700">Rubber ERP · Lệnh lấy mủ tự động</text>
          <rect x={252} y={29} width={52} height={18} rx={9} fill="#fef3c7" />
          <text x={278} y={41} textAnchor="middle" fill="#92400e" fontSize="7.4" fontWeight="900">LIVE</text>

          <rect x={34} y={66} width={130} height={38} rx={8} fill={progress > 0.04 ? "#ecfdf5" : "#fff"} stroke={progress > 0.04 ? "#10b981" : "#cbd5e1"} strokeWidth={1.5} />
          <text x={44} y={79} fill="#64748b" fontSize="7" fontWeight="700">BIỂN SỐ XE</text>
          <text x={44} y={96} fill="#065f46" fontSize="12" fontWeight="900">Xe 15B</text>

          <rect x={174} y={66} width={130} height={38} rx={8} fill={progress > 0.10 ? "#fffbeb" : "#fff"} stroke={progress > 0.10 ? "#f59e0b" : "#cbd5e1"} strokeWidth={1.5} />
          <text x={184} y={79} fill="#64748b" fontSize="7" fontWeight="700">PHIÊN BÓC</text>
          <text x={184} y={96} fill="#b45309" fontSize="11.5" fontWeight="900">Phiên A</text>

          <rect x={34} y={112} width={130} height={38} rx={8} fill={progress > 0.14 ? "#eff6ff" : "#fff"} stroke={progress > 0.14 ? "#3b82f6" : "#cbd5e1"} strokeWidth={1.5} />
          <text x={44} y={125} fill="#64748b" fontSize="7" fontWeight="700">TÊN TÀI XẾ</text>
          <text x={44} y={142} fill="#1d4ed8" fontSize="11.5" fontWeight="900">BomBa</text>

          <rect x={174} y={112} width={130} height={38} rx={8} fill={progress > 0.18 ? "#ecfdf5" : "#fff"} stroke={progress > 0.18 ? "#10b981" : "#cbd5e1"} strokeWidth={1.5} />
          <text x={184} y={125} fill="#64748b" fontSize="7" fontWeight="700">ĐIỂM GIAO NHẬN</text>
          <text x={184} y={142} fill="#065f46" fontSize="11" fontWeight="900">Điểm E1</text>

          <rect x={34} y={158} width={270} height={48} rx={8} fill="#fff" stroke="#cbd5e1" strokeWidth={1.4} />
          <text x={44} y={171} fill="#64748b" fontSize="7" fontWeight="700">LÔ THU HOẠCH (5 LÔ)</text>
          {lots.map((lot, i) => {
            const active = progress >= 0.20 + i * 0.03
            return (
              <g key={lot}>
                <rect x={44 + i * 51} y={178} width={44} height={20} rx={6} fill={active ? "#059669" : "#e2e8f0"} />
                <text x={66 + i * 51} y={191} textAnchor="middle" fill={active ? "#fff" : "#475569"} fontSize="8.8" fontWeight="900">{lot}</text>
              </g>
            )
          })}

          <rect x={34} y={216} width={270} height={32} rx={10} fill={dispatched ? "#059669" : "#1e293b"} />
          <text x={169} y={236} textAnchor="middle" fill="#fff" fontSize="9.8" fontWeight="900">
            {dispatched ? "✓ XE 15B ĐÃ NHẬN LỆNH → ĐIỂM E1" : "GỬI LỆNH ĐIỀU XE 15B"}
          </text>
        </g>
      </svg>
    )
  }

  // ── TAB 02: Step 1 Điểm E1 đổ sọt sắt → Step 2 Trạm cân sáng → Step 3 Bãi tiếp nhận ──
  if (sceneIdx === 1) {
    const scaleRev = reveal(progress, 0.25, 0.07)
    const bayRev = reveal(progress, 0.56, 0.07)

    let truckX = 122
    let tipDeg = 0
    let loadLevel = 0.14
    let weightDisplay = "00.00 kg"
    let weightOn = false
    let pileGrowth = 0
    const loadingAtShed = progress < 0.26

    if (loadingAtShed) {
      truckX = 122
      loadLevel = lerp(0.14, 1, seg(progress, 0, 0.26))
    } else if (progress < 0.42) {
      truckX = lerp(122, 312, easeInOut(seg(progress, 0.26, 0.42)))
      loadLevel = 1
    } else if (progress < 0.58) {
      truckX = 312
      const settle = seg(progress, 0.42, 0.47)
      weightOn = true
      weightDisplay = settle < 1 ? `${Math.round(settle * 8000).toLocaleString("vi-VN")} kg` : "8.000 kg"
      loadLevel = 1
    } else if (progress < 0.76) {
      truckX = lerp(312, 616, easeInOut(seg(progress, 0.58, 0.76)))
      weightDisplay = "00.00 kg"
      loadLevel = 1
    } else if (progress < 0.92) {
      truckX = 616
      tipDeg = 28 * easeInOut(seg(progress, 0.76, 0.82))
      const pourT = seg(progress, 0.79, 0.92)
      loadLevel = 1 - pourT * 0.9
      pileGrowth = pourT
    } else {
      truckX = 616
      tipDeg = 28 * (1 - easeInOut(seg(progress, 0.92, 1)))
      loadLevel = 0.1
      pileGrowth = 1
    }

    const wheelAngle = (truckX - 122) * 3.8
    const isPouring = progress >= 0.79 && progress <= 0.92

    return (
      <svg viewBox="0 0 760 280" className="h-full w-full">
        {bg}
        {[18, 48, 78, 108, 138, 168, 198].map((tx, i) => (
          <g key={tx} opacity={i % 2 === 0 ? 0.95 : 0.82}>
            <rect x={tx - 3.2} y={118} width={6.4} height={GROUND_Y - 118} rx={2} fill="#78350f" />
            <line x1={tx - 2.2} y1={164} x2={tx + 3} y2={174} stroke="#fef3c7" strokeWidth={1.5} />
            <circle cx={tx + 4} cy={184} r={2.2} fill="#fefce8" stroke="#92400e" strokeWidth={0.6} />
            <ellipse cx={tx} cy={102} rx={19} ry={27} fill={i % 2 === 0 ? "#15803d" : "#16a34a"} />
            <ellipse cx={tx - 6} cy={94} rx={9} ry={11} fill="#22c55e" opacity={0.6} />
          </g>
        ))}

        {road}

        {/* Step 1: Team Shed + steel baskets + RealisticWorker tipping a basket */}
        <g>
          <polygon points="10,144 82,118 154,144" fill="#0f766e" stroke="#134e4a" strokeWidth={2} />
          <rect x={16} y={144} width={132} height={8} fill="#115e59" />
          <rect x={18} y={152} width={5} height={GROUND_Y - 152} fill="#334155" />
          <rect x={141} y={152} width={5} height={GROUND_Y - 152} fill="#334155" />
          <rect x={14} y={224} width={136} height={8} fill="#cbd5e1" stroke="#64748b" strokeWidth={1} />
          <rect x={24} y={128} width={116} height={19} rx={5} fill="#064e3b" stroke="#fde68a" strokeWidth={1.2} />
          <text x={82} y={141} textAnchor="middle" fill="#fef08a" fontSize="8.8" fontWeight="900">ĐỘI 1 - ĐIỂM E1</text>
          <RoundSteelBasket x={24} y={185} scale={0.95} />
          <RoundSteelBasket x={60} y={185} scale={0.95} />
          <text x={82} y={248} textAnchor="middle" fill="#fde68a" fontSize="7.8" fontWeight="800">
            Đổ từng sọt sắt lên xe 15B
          </text>
        </g>

        <RealisticWorker x={106} feetY={GROUND_Y} scale={0.92} facing="right" pose={loadingAtShed ? "lift" : "stand"} phase={loadingAtShed ? progress * 5 : 0} />
        {loadingAtShed &&
          [0, 0.33, 0.66].map((o, i) => {
            const t = (progress * 7 + o) % 1
            return (
              <circle
                key={i}
                cx={lerp(122, 158, t)}
                cy={178 - Math.sin(t * Math.PI) * 26}
                r={3.5}
                fill={i % 2 === 0 ? "#fef9c3" : "#d6b27c"}
                stroke="#78350f"
                strokeWidth={0.5}
              />
            )
          })}

        {/* Step 2: Weighbridge appears when truck heads to scale */}
        {scaleRev > 0 && (
          <g opacity={scaleRev} transform={`translate(0, ${(1 - scaleRev) * 8})`}>
            <rect x={294} y={118} width={5} height={GROUND_Y - 118} fill="#475569" />
            <rect x={442} y={118} width={5} height={GROUND_Y - 118} fill="#475569" />
            <rect x={286} y={110} width={170} height={8} rx={2} fill="#334155" />
            <rect x={292} y={228} width={156} height={7} rx={1.5} fill="#fbbf24" stroke="#78350f" strokeWidth={1.4} />
            <rect x={298} y={44} width={144} height={66} rx={9} fill="#1e293b" stroke={weightOn ? "#22c55e" : "#475569"} strokeWidth={weightOn ? 2.6 : 2} />
            <text x={370} y={60} textAnchor="middle" fill="#94a3b8" fontSize="8" fontWeight="800">TRẠM CÂN ĐIỆN TỬ</text>
            <rect x={309} y={66} width={122} height={34} rx={5} fill="#09090b" stroke="#334155" strokeWidth={1.5} />
            <text
              x={370}
              y={89}
              textAnchor="middle"
              fill={weightOn ? "#ef4444" : "#991b1b"}
              fontSize="18.5"
              fontFamily="ui-monospace, SFMono-Regular, monospace"
              fontWeight="900"
            >
              {weightDisplay}
            </text>
            <circle cx={322} cy={56} r={3.5} fill={weightOn ? "#22c55e" : "#475569"} />
            <text x={370} y={248} textAnchor="middle" fill="#f8fafc" fontSize="7.8" fontWeight="800">
              {weightOn ? "Đang cân xe 15B" : "Trạm cân 80 tấn"}
            </text>
          </g>
        )}

        {/* Step 3: Receiving bay appears when truck leaves weighbridge */}
        {bayRev > 0 && (
          <g opacity={bayRev} transform={`translate(0, ${(1 - bayRev) * 8})`}>
            <path d="M518 122 L746 122 L752 138 L512 138 Z" fill="#0f766e" stroke="#134e4a" strokeWidth={1.8} />
            <rect x={522} y={138} width={6} height={GROUND_Y - 138} fill="#475569" />
            <rect x={736} y={138} width={6} height={GROUND_Y - 138} fill="#475569" />
            <rect x={528} y={138} width={208} height={GROUND_Y - 138} fill="#fef3c7" opacity={0.28} />
            <rect x={568} y={125} width={128} height={18} rx={4} fill="#134e4a" />
            <text x={632} y={137} textAnchor="middle" fill="#fde68a" fontSize="8.5" fontWeight="900">BÃI TIẾP NHẬN</text>
            <ShreddedRubberPile x={528} baseY={GROUND_Y} width={96} height={22 + pileGrowth * 24} seed={1} chunkCount={72} />
            <text x={632} y={248} textAnchor="middle" fill="#fde68a" fontSize="7.8" fontWeight="800">
              Các loại nguyên liệu được tách riêng
            </text>
          </g>
        )}

        {isPouring &&
          [0, 0.2, 0.4, 0.6, 0.8].map((off, i) => {
            const pt = ((progress - 0.79) * 8 + off) % 1
            return (
              <ellipse
                key={i}
                cx={614 - pt * 38 - i * 3}
                cy={190 + pt * 34}
                rx={4}
                ry={2.8}
                fill={RUBBER_SHRED_PALETTE[(i * 2) % RUBBER_SHRED_PALETTE.length]}
                stroke="#5c2b0c"
                strokeWidth={0.45}
              />
            )
          })}

        <GroundedDumpTruck x={truckX} tipDeg={tipDeg} loadLevel={loadLevel} wheelAngle={wheelAngle} plate="15B" />
      </svg>
    )
  }

  // ── TAB 03: Hồ R1 gấp đôi + 2 rulo lùa mặt nước (R1.png) → X1 → Hồ R2 lệch phải có cánh khuấy mặt nước → Xe nội bộ → Ngăn 10 ──
  if (sceneIdx === 2) {
    const r1Rev = reveal(progress, 0.04, 0.06)
    const x1Rev = reveal(progress, 0.16, 0.06)
    const r2Rev = reveal(progress, 0.24, 0.06)
    const bayRev = reveal(progress, 0.46, 0.07)

    let loaderX = 8
    let boomDeg = -8
    let bucketDeg = -10
    let loaderHasLoad = true
    let dumpIntoR1 = false
    if (progress < 0.16) {
      const t = easeInOut(seg(progress, 0, 0.16))
      loaderX = lerp(8, 58, t)
      boomDeg = lerp(-8, -32, t)
      bucketDeg = lerp(-12, 0, t)
    } else if (progress < 0.30) {
      loaderX = 58
      boomDeg = -32
      bucketDeg = lerp(0, 48, easeInOut(seg(progress, 0.16, 0.26)))
      dumpIntoR1 = progress > 0.19 && progress < 0.30
      loaderHasLoad = progress < 0.25
    } else if (progress < 0.48) {
      const t = easeInOut(seg(progress, 0.30, 0.48))
      loaderX = lerp(58, 8, t)
      boomDeg = lerp(-32, -8, t)
      bucketDeg = lerp(48, -10, t)
      loaderHasLoad = false
    } else {
      loaderX = 8
      boomDeg = -8
      bucketDeg = -10
      loaderHasLoad = true
    }

    let truck1BX = 416
    let tip1B = 0
    let load1B = 0.2
    let bayPile = 0
    let loading1B = false
    if (progress < 0.34) {
      truck1BX = 416
      load1B = lerp(0.18, 1, seg(progress, 0.22, 0.34))
      loading1B = progress >= 0.24
    } else if (progress < 0.62) {
      truck1BX = lerp(416, 636, easeInOut(seg(progress, 0.34, 0.62)))
      load1B = 1
    } else if (progress < 0.86) {
      truck1BX = 636
      tip1B = 28 * easeInOut(seg(progress, 0.62, 0.72))
      const pourT = seg(progress, 0.67, 0.86)
      load1B = 1 - pourT * 0.9
      bayPile = pourT
    } else {
      truck1BX = 636
      tip1B = 28 * (1 - easeInOut(seg(progress, 0.86, 1)))
      load1B = 0.1
      bayPile = 1
    }

    const pourBay1B = progress >= 0.67 && progress <= 0.86

    return (
      <svg viewBox="0 0 760 280" className="h-full w-full">
        {bg}
        {road}

        <ShreddedRubberPile x={4} baseY={GROUND_Y} width={68} height={40} seed={2} chunkCount={54} />
        <text x={38} y={248} textAnchor="middle" fill="#fde68a" fontSize="7.6" fontWeight="800">Bãi tiếp nhận</text>

        <GroundedLoader x={loaderX} boomDeg={boomDeg} bucketDeg={bucketDeg} hasLoad={loaderHasLoad} wheelAngle={(loaderX - 8) * 3.2} />

        {dumpIntoR1 &&
          [0, 0.3, 0.6].map((o, i) => {
            const ft = ((progress - 0.19) * 10 + o) % 1
            return <ellipse key={i} cx={158 + i * 5} cy={156 + ft * 38} rx={4} ry={2.8} fill={RUBBER_SHRED_PALETTE[(i * 2) % RUBBER_SHRED_PALETTE.length]} />
          })}

        {/* Doubled Wash Pit R1 with 2 rotating surface paddle wheels (R1.png) sweeping abundant lumps */}
        {r1Rev > 0 && (
          <g opacity={r1Rev}>
            <rect x={146} y={182} width={128} height={50} rx={7} fill="#0284c7" stroke="#0369a1" strokeWidth={2} />
            <path d="M148 190 Q170 186 194 190 T240 190 T272 190" fill="none" stroke="#bae6fd" strokeWidth={1.8} />
            {/* Abundant floating rubber lumps being swept rightward toward conveyor */}
            {[0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].map((o, i) => {
              const lt = (progress * 1.6 + o) % 1
              return (
                <ellipse
                  key={i}
                  cx={lerp(154, 266, lt)}
                  cy={193 + (i % 3) * 5.5}
                  rx={4.6}
                  ry={3}
                  fill={RUBBER_SHRED_PALETTE[i % RUBBER_SHRED_PALETTE.length]}
                  stroke="#5c2b0c"
                  strokeWidth={0.45}
                />
              )
            })}
            {/* 2 surface paddle wheels right on water surface y=190 */}
            <SurfacePaddleWheel cx={180} cy={190} r={16} angle={spinSlow} spokes={5} />
            <SurfacePaddleWheel cx={234} cy={190} r={16} angle={spinSlow + 36} spokes={5} />
            <text x={210} y={224} textAnchor="middle" fill="#fff" fontSize="10" fontWeight="900">HỒ R1</text>
          </g>
        )}

        {/* MÁY XÉ X1 shifted neatly beside doubled R1 */}
        {x1Rev > 0 && (
          <g opacity={x1Rev} transform={`translate(0, ${(1 - x1Rev) * 8})`}>
            <line x1={264} y1={190} x2={300} y2={118} stroke="#334155" strokeWidth={10} strokeLinecap="round" />
            {[0, 0.25, 0.5, 0.75].map((o, i) => {
              const ct = (progress * 2.4 + o) % 1
              return <ellipse key={i} cx={lerp(266, 298, ct)} cy={lerp(186, 118, ct)} rx={4} ry={2.8} fill="#aa6324" stroke="#5c2b0c" strokeWidth={0.5} />
            })}
            <rect x={286} y={76} width={82} height={60} rx={9} fill="#475569" stroke="#1e293b" strokeWidth={2} />
            <polygon points="296,76 304,58 350,58 358,76" fill="#64748b" stroke="#1e293b" strokeWidth={1.6} />
            <TigerFangRoller cx={310} cy={106} r={13.5} angle={spinFast} teeth={12} flip={false} color="#94a3b8" />
            <TigerFangRoller cx={344} cy={106} r={13.5} angle={-spinFast} teeth={12} flip={true} color="#cbd5e1" />
            <text x={327} y={52} textAnchor="middle" fill="#0f172a" fontSize="9" fontWeight="900">MÁY XÉ X1</text>
            {[0, 0.25, 0.5, 0.75].map((o, i) => {
              const ft = (progress * 4.2 + o) % 1
              return <ellipse key={i} cx={326 + (i - 1.5) * 6} cy={138 + ft * 46} rx={3.2} ry={2.2} fill={RUBBER_SHRED_PALETTE[i % RUBBER_SHRED_PALETTE.length]} />
            })}
          </g>
        )}

        {/* Wash Pit R2 moved RIGHT with surface-mounted rotating paddle wheel! */}
        {r2Rev > 0 && (
          <g opacity={r2Rev}>
            <rect x={306} y={182} width={90} height={50} rx={6} fill="#0ea5e9" stroke="#0369a1" strokeWidth={2} />
            <path d="M308 190 Q332 186 352 190 T394 190" fill="none" stroke="#e0f2fe" strokeWidth={1.8} />
            {[0, 0.2, 0.4, 0.6, 0.8].map((o, i) => {
              const lt = (progress * 1.8 + o) % 1
              return <ellipse key={i} cx={lerp(314, 388, lt)} cy={193 + (i % 2) * 5.5} rx={3.8} ry={2.6} fill={RUBBER_SHRED_PALETTE[(i + 1) % RUBBER_SHRED_PALETTE.length]} />
            })}
            <SurfaceRotaryAgitator cx={352} surfaceY={190} radius={24} angle={spinSlow} />
            <text x={351} y={224} textAnchor="middle" fill="#fff" fontSize="10" fontWeight="900">HỒ R2</text>
            <line x1={388} y1={192} x2={448} y2={136} stroke="#334155" strokeWidth={9} strokeLinecap="round" />
            <rect x={438} y={132} width={16} height={18} rx={3} fill="#475569" stroke="#0f172a" strokeWidth={1.3} />
            {[0, 0.25, 0.5, 0.75].map((o, i) => {
              const ct = (progress * 3.0 + o) % 1
              return <circle key={i} cx={lerp(390, 446, ct)} cy={lerp(188, 134, ct)} r={3.4} fill="#aa6324" />
            })}
            {loading1B &&
              [0, 0.33, 0.66].map((o, i) => {
                const dt = (progress * 5.4 + o) % 1
                return <ellipse key={i} cx={446 + (i - 1) * 5} cy={150 + dt * 36} rx={3.4} ry={2.4} fill={RUBBER_SHRED_PALETTE[(i + 1) % RUBBER_SHRED_PALETTE.length]} />
              })}
          </g>
        )}

        {bayRev > 0 && (
          <g opacity={bayRev} transform={`translate(0, ${(1 - bayRev) * 8})`}>
            <path d="M556 106 L750 106 L756 122 L550 122 Z" fill="#065f46" stroke="#022c22" strokeWidth={1.8} />
            <rect x={560} y={122} width={6} height={GROUND_Y - 122} fill="#475569" />
            <rect x={740} y={122} width={6} height={GROUND_Y - 122} fill="#475569" />
            <rect x={566} y={122} width={174} height={GROUND_Y - 122} fill="#e2e8f0" opacity={0.42} />
            <BayInfoBoard x={596} y={36} bayNumber="10" width={116} height={68} />
            <ShreddedRubberPile x={564} baseY={GROUND_Y} width={84} height={18 + bayPile * 28} seed={3} chunkCount={68} />
            <text x={653} y={248} textAnchor="middle" fill="#fde68a" fontSize="7.8" fontWeight="800">Lưu ủ theo quy trình</text>
          </g>
        )}

        {pourBay1B &&
          [0, 0.2, 0.4, 0.6, 0.8].map((o, i) => {
            const pt = ((progress - 0.67) * 8 + o) % 1
            return <ellipse key={i} cx={634 - pt * 36 - i * 3} cy={190 + pt * 34} rx={3.6} ry={2.6} fill={RUBBER_SHRED_PALETTE[i % RUBBER_SHRED_PALETTE.length]} />
          })}

        {r2Rev > 0 && (
          <g opacity={r2Rev}>
            <GroundedDumpTruck
              x={truck1BX}
              tipDeg={tip1B}
              loadLevel={load1B}
              wheelAngle={(truck1BX - 416) * 3.8}
              plate="1B"
              bedColor="#0369a1"
              cabColor="#075985"
              bedStroke="#0c4a6e"
            />
            <text x={472} y={248} textAnchor="middle" fill="#f8fafc" fontSize="7.8" fontWeight="800">
              Vận chuyển bằng xe nội bộ
            </text>
          </g>
        )}
      </svg>
    )
  }

  // ── TAB 04: Xé rửa lần 2 (progressive step-by-step reveal!) ──
  if (sceneIdx === 3) {
    const r3Rev = reveal(progress, 0.16, 0.07)
    const x2Rev = reveal(progress, 0.36, 0.07)
    const r4Rev = reveal(progress, 0.56, 0.07)

    let loaderX = 114
    let boomDeg = -10
    let bucketDeg = -12
    let hasLoad = true
    let dumping = false
    if (progress < 0.16) {
      loaderX = 114
      boomDeg = lerp(-4, -18, seg(progress, 0, 0.16))
      bucketDeg = lerp(12, -16, seg(progress, 0, 0.16))
    } else if (progress < 0.44) {
      const t = easeInOut(seg(progress, 0.16, 0.44))
      loaderX = lerp(114, 240, t)
      boomDeg = lerp(-18, -32, t)
      bucketDeg = -14
    } else if (progress < 0.64) {
      loaderX = 240
      boomDeg = -32
      bucketDeg = lerp(-14, 48, easeInOut(seg(progress, 0.44, 0.58)))
      dumping = progress > 0.46 && progress < 0.62
      hasLoad = progress < 0.56
    } else {
      const t = easeInOut(seg(progress, 0.64, 1))
      loaderX = lerp(240, 114, t)
      boomDeg = lerp(-32, -4, t)
      bucketDeg = lerp(48, 12, t)
      hasLoad = false
    }

    return (
      <svg viewBox="0 0 760 280" className="h-full w-full">
        {bg}
        {road}

        <g>
          <path d="M12 104 L168 104 L174 122 L6 122 Z" fill="#065f46" stroke="#022c22" strokeWidth={1.8} />
          <rect x={16} y={122} width={6} height={GROUND_Y - 122} fill="#475569" />
          <rect x={156} y={122} width={6} height={GROUND_Y - 122} fill="#475569" />
          <rect x={22} y={122} width={134} height={GROUND_Y - 122} fill="#f1f5f9" opacity={0.48} />
          <ShreddedRubberPile x={24} baseY={GROUND_Y} width={120} height={58} seed={4} chunkCount={84} />
          <BayInfoBoard x={32} y={32} bayNumber="12" width={116} height={68} />
          <text x={90} y={248} textAnchor="middle" fill="#fde68a" fontSize="7.8" fontWeight="800">Lưu ủ theo quy trình</text>
        </g>

        <GroundedLoader x={loaderX} boomDeg={boomDeg} bucketDeg={bucketDeg} hasLoad={hasLoad} wheelAngle={(loaderX - 114) * 3.0} />

        {dumping &&
          [0, 0.3, 0.6].map((o, i) => {
            const ft = ((progress - 0.46) * 9 + o) % 1
            return <ellipse key={i} cx={344 + i * 7} cy={152 + ft * 42} rx={4} ry={2.8} fill={RUBBER_SHRED_PALETTE[(i + 1) % RUBBER_SHRED_PALETTE.length]} />
          })}

        {r3Rev > 0 && (
          <g opacity={r3Rev} transform={`translate(0, ${(1 - r3Rev) * 8})`}>
            <rect x={328} y={176} width={88} height={56} rx={6} fill="#0284c7" stroke="#0369a1" strokeWidth={2} />
            <path d="M332 188 Q354 182 372 188 T412 188" fill="none" stroke="#bae6fd" strokeWidth={2} />
            <text x={372} y={214} textAnchor="middle" fill="#fff" fontSize="10.5" fontWeight="900">HỒ RỬA 3 (R3)</text>
            <text x={372} y={248} textAnchor="middle" fill="#e0f2fe" fontSize="7.8" fontWeight="800">Khuấy rửa lần 3</text>
          </g>
        )}

        {x2Rev > 0 && (
          <g opacity={x2Rev} transform={`translate(0, ${(1 - x2Rev) * 8})`}>
            <line x1={404} y1={182} x2={460} y2={114} stroke="#334155" strokeWidth={11} strokeLinecap="round" />
            {[0, 0.25, 0.5, 0.75].map((o, i) => {
              const ct = (progress * 3.4 + o) % 1
              return <ellipse key={i} cx={lerp(408, 456, ct)} cy={lerp(178, 112, ct)} rx={4} ry={2.8} fill="#9c561e" stroke="#5c2b0c" strokeWidth={0.5} />
            })}
            <rect x={440} y={70} width={96} height={68} rx={10} fill="#334155" stroke="#0f172a" strokeWidth={2.2} />
            <TigerFangRoller cx={468} cy={104} r={15.5} angle={spinFast} teeth={12} flip={false} color="#94a3b8" />
            <TigerFangRoller cx={508} cy={104} r={15.5} angle={-spinFast} teeth={12} flip={true} color="#cbd5e1" />
            <text x={488} y={60} textAnchor="middle" fill="#0f172a" fontSize="9.8" fontWeight="900">MÁY XÉ 2 · X2</text>

            <polygon points="532,118 576,144 570,154 526,128" fill="#cbd5e1" stroke="#475569" strokeWidth={1.8} />
            <line x1={532} y1={121} x2={574} y2={146} stroke="#f8fafc" strokeWidth={2} opacity={0.85} />
            {[0, 0.25, 0.5, 0.75].map((o, i) => {
              const ct = (progress * 3.8 + o) % 1
              return (
                <ellipse
                  key={i}
                  cx={lerp(530, 571, ct)}
                  cy={lerp(122, 146, ct)}
                  rx={3.2}
                  ry={2.2}
                  fill={RUBBER_SHRED_PALETTE[i % RUBBER_SHRED_PALETTE.length]}
                  stroke="#5c2b0c"
                  strokeWidth={0.45}
                />
              )
            })}
            <text x={556} y={113} textAnchor="middle" fill="#334155" fontSize="7.2" fontWeight="900">Máng inox ngắn</text>
          </g>
        )}

        {r4Rev > 0 && (
          <g opacity={r4Rev} transform={`translate(0, ${(1 - r4Rev) * 8})`}>
            <rect x={554} y={136} width={184} height={96} rx={10} fill="#0ea5e9" stroke="#0369a1" strokeWidth={2.5} />
            <path d="M560 148 Q596 144 646 148 T732 148" fill="none" stroke="#e0f2fe" strokeWidth={2.2} />
            {/* Abundant floating crumbs swept across surface by 2 surface paddle wheels! */}
            {[0, 0.14, 0.28, 0.42, 0.57, 0.71, 0.85].map((o, i) => {
              const lt = (progress * 1.4 + o) % 1
              return (
                <ellipse
                  key={i}
                  cx={lerp(568, 724, lt)}
                  cy={154 + (i % 3) * 8}
                  rx={4.2}
                  ry={2.8}
                  fill={RUBBER_SHRED_PALETTE[i % RUBBER_SHRED_PALETTE.length]}
                  stroke="#5c2b0c"
                  strokeWidth={0.45}
                />
              )
            })}
            {/* Horizontal rotary surface agitators right on water surface y=148 (distinct from R1 paddles!) */}
            <SurfaceRotaryAgitator cx={604} surfaceY={148} radius={28} angle={spinSlow} />
            <SurfaceRotaryAgitator cx={686} surfaceY={148} radius={28} angle={-spinSlow + 45} />
            <rect x={579} y={206} width={134} height={18} rx={5} fill="#0c4a6e" />
            <text x={646} y={218} textAnchor="middle" fill="#fff" fontSize="9.5" fontWeight="900">HỒ TRỘN RỬA 4 (R4)</text>
            <text x={646} y={248} textAnchor="middle" fill="#e0f2fe" fontSize="6.8" fontWeight="800">Đảo tách rời, rửa tạp chất nguyên liệu sang 3Tr1</text>
          </g>
        )}
      </svg>
    )
  }

  // ── TAB 05: Cán thô (tờ mủ đi ĐÚNG KHE HỞ GIỮA 2 TRỤC — tho.png!) + Băm thô 3 trục quay ngược (can_cat.png!) ──
  if (sceneIdx === 4) {
    const m3t1Rev = reveal(progress, 0.08, 0.06)
    const mc1Rev = reveal(progress, 0.20, 0.06)
    const mc2Rev = reveal(progress, 0.32, 0.06)
    const crumbRev = reveal(progress, 0.46, 0.06)
    const pumpRev = reveal(progress, 0.60, 0.06)
    const sr1Rev = reveal(progress, 0.72, 0.07)
    const srJitterY = Math.sin(progress * Math.PI * 16) * 1.8
    const srJitterX = Math.cos(progress * Math.PI * 16) * 1.1
    const nipY = 146.6

    return (
      <svg viewBox="0 0 760 280" className="h-full w-full">
        {bg}
        <rect x={0} y={232} width={760} height={48} fill="#e2e8f0" />
        <line x1={0} y1={232} x2={760} y2={232} stroke="#94a3b8" strokeWidth={2} />

        <g>
          <rect x={8} y={136} width={66} height={96} rx={7} fill="#0ea5e9" stroke="#0369a1" strokeWidth={2} />
          <text x={41} y={224} textAnchor="middle" fill="#fff" fontSize="8.2" fontWeight="900">HỒ R4</text>
          <text x={41} y={128} textAnchor="middle" fill="#92400e" fontSize="7.2" fontWeight="800">Cốm vụn R4</text>
        </g>

        {/* LAYER 1: White machine backplates & top header badges */}
        {m3t1Rev > 0 && (
          <g opacity={m3t1Rev}>
            <rect x={84} y={86} width={96} height={146} rx={8} fill="#f1f5f9" stroke="#334155" strokeWidth={2} />
            <rect x={99} y={68} width={66} height={16} rx={5} fill="#1e293b" />
            <text x={132} y={79} textAnchor="middle" fill="#fbbf24" fontSize="7.8" fontWeight="900">MC-3T1</text>
          </g>
        )}
        {mc1Rev > 0 && (
          <g opacity={mc1Rev}>
            <rect x={190} y={88} width={66} height={144} rx={8} fill="#f1f5f9" stroke="#334155" strokeWidth={2} />
            <rect x={200} y={70} width={46} height={16} rx={5} fill="#1e293b" />
            <text x={223} y={81} textAnchor="middle" fill="#fbbf24" fontSize="8" fontWeight="900">MC-1</text>
          </g>
        )}
        {mc2Rev > 0 && (
          <g opacity={mc2Rev}>
            <rect x={266} y={88} width={66} height={144} rx={8} fill="#f1f5f9" stroke="#334155" strokeWidth={2} />
            <rect x={276} y={70} width={46} height={16} rx={5} fill="#1e293b" />
            <text x={299} y={81} textAnchor="middle" fill="#fbbf24" fontSize="8" fontWeight="900">MC-2</text>
          </g>
        )}

        {/* LAYER 2: Gradual transformation: loose coarse crumbs → rough lumpy mat → ultra-thin sheet! */}
        {[0, 0.16, 0.33, 0.5, 0.66, 0.83].map((o, i) => {
          const t = (progress * 1.4 + o) % 1
          return (
            <ellipse
              key={i}
              cx={lerp(20, 124, t)}
              cy={lerp(172, nipY, t) + Math.sin(t * Math.PI * 3 + i) * 2.2}
              rx={3.6}
              ry={2.4}
              fill={RUBBER_SHRED_PALETTE[i % RUBBER_SHRED_PALETTE.length]}
              stroke="#5c2b0c"
              strokeWidth={0.45}
            />
          )
        })}
        {m3t1Rev > 0 && (
          <g opacity={m3t1Rev}>
            {/* Stage B: Rough lumpy semi-pressed mat exiting MC-3T1 (x=134..220) */}
            {mc1Rev > 0 && (
              <g>
                <rect x={134} y={nipY - 1.9} width={86} height={3.8} rx={1.6} fill="#f59e0b" stroke="#92400e" strokeWidth={0.8} />
                {[0, 0.2, 0.4, 0.6, 0.8].map((o, i) => {
                  const st = (progress * 1.35 + o) % 1
                  return (
                    <ellipse
                      key={`rough-${i}`}
                      cx={lerp(138, 216, st)}
                      cy={nipY + (i % 2 === 0 ? -0.6 : 0.6)}
                      rx={3.0}
                      ry={1.9}
                      fill={RUBBER_SHRED_PALETTE[(i + 3) % RUBBER_SHRED_PALETTE.length]}
                      stroke="#78350f"
                      strokeWidth={0.35}
                    />
                  )
                })}
              </g>
            )}
            {/* Stage C: Smoother thinner sheet exiting MC-1 → MC-2 (x=220..299) */}
            {mc2Rev > 0 && (
              <rect x={220} y={nipY - 1.5} width={79} height={3.0} rx={1.2} fill="#fbbf24" stroke="#b45309" strokeWidth={0.75} />
            )}
            {/* Stage D: Ultra-thin smooth finished sheet exiting MC-2 → Băm thô (x=299..380) */}
            {crumbRev > 0 && (
              <rect x={299} y={nipY - 1.2} width={81} height={2.4} rx={1.0} fill="#fcd34d" stroke="#b45309" strokeWidth={0.7} />
            )}
            {mc2Rev > 0 &&
              [0, 0.2, 0.4, 0.6, 0.8].map((o, i) => {
                const st = (progress * 1.35 + o) % 1
                const maxX = crumbRev > 0 ? 376 : 296
                const sx = lerp(224, maxX, st)
                return <path key={i} d={`M${sx} ${nipY - 1.1} L${sx + 3} ${nipY} L${sx} ${nipY + 1.1}`} fill="none" stroke="#92400e" strokeWidth={0.9} />
              })}
            <rect x={122} y={44} width={186} height={17} rx={5} fill="#fef3c7" stroke="#f59e0b" strokeWidth={1} />
            <text x={215} y={55.5} textAnchor="middle" fill="#92400e" fontSize="7.6" fontWeight="900">
              → Tờ mủ qua khe hở MC-1 & MC-2 →
            </text>
          </g>
        )}

        {/* LAYER 3: Tighter kissing toothed rollers framing exact nip channel y=144.6..148.8 (4.1px clearance!) */}
        {m3t1Rev > 0 && (
          <g opacity={m3t1Rev}>
            <ToothedRoller cx={132} cy={130.8} r={12.2} angle={spinSlow} teeth={14} color="#64748b" />
            <ToothedRoller cx={112} cy={168.4} r={17.2} angle={-spinSlow} teeth={16} color="#94a3b8" />
            <ToothedRoller cx={152} cy={168.4} r={17.2} angle={-spinSlow} teeth={16} color="#94a3b8" />
          </g>
        )}
        {mc1Rev > 0 && (
          <g opacity={mc1Rev}>
            <ToothedRoller cx={223} cy={125.0} r={17.2} angle={spinSlow} teeth={16} color="#64748b" />
            <ToothedRoller cx={223} cy={168.4} r={17.2} angle={-spinSlow} teeth={16} color="#94a3b8" />
          </g>
        )}
        {mc2Rev > 0 && (
          <g opacity={mc2Rev}>
            <ToothedRoller cx={299} cy={125.0} r={17.2} angle={spinSlow} teeth={16} color="#64748b" />
            <ToothedRoller cx={299} cy={168.4} r={17.2} angle={-spinSlow} teeth={16} color="#94a3b8" />
          </g>
        )}

        {/* 3-Roll Counter-Rotating Coarse Crumbler (can_cat.png!) */}
        {crumbRev > 0 && (
          <g opacity={crumbRev}>
            <CrumblerMachine
              cx={432}
              cy={145}
              r={23}
              angle={spinFast}
              label="BĂM CỐM THÔ"
              crumbColor="#b8712c"
              crumbRadius={3.8}
              crumbCount={14}
              fallSpeed={1.7}
              sheetColor="#fcd34d"
              sheetStroke="#b45309"
              sheetThickness={2.4}
              feedStartX={330}
              feedStartY={nipY}
              progress={progress}
            />
            <rect x={382} y={196} width={104} height={36} rx={5} fill="#0ea5e9" stroke="#0369a1" strokeWidth={2} />
            <path d="M386 204 Q408 199 432 204 T482 204" fill="none" stroke="#e0f2fe" strokeWidth={1.8} />
            <text x={434} y={224} textAnchor="middle" fill="#fff" fontSize="7.4" fontWeight="900">HỒ NƯỚC BĂM THÔ</text>
          </g>
        )}

        {pumpRev > 0 && (
          <g opacity={pumpRev}>
            <path d="M486 214 H526 L588 86 H614" fill="none" stroke="#38bdf8" strokeWidth={10} strokeLinecap="round" strokeLinejoin="round" />
            {[0, 0.2, 0.4, 0.6, 0.8].map((o, i) => {
              const pt = (progress * 1.4 + o) % 1
              let px = 486
              let py = 214
              if (pt < 0.22) {
                px = lerp(486, 526, pt / 0.22)
              } else if (pt < 0.82) {
                const k = (pt - 0.22) / 0.6
                px = lerp(526, 588, k)
                py = lerp(214, 86, k)
              } else {
                px = lerp(588, 614, (pt - 0.82) / 0.18)
                py = 86
              }
              return <circle key={i} cx={px} cy={py} r={3.8} fill="#b8712c" stroke="#5c2b0c" strokeWidth={0.5} />
            })}
            <CrumbPump cx={522} cy={208} angle={spinFast} label="BƠM CỐM" />
          </g>
        )}

        {sr1Rev > 0 && (
          <g opacity={sr1Rev} transform={`translate(0, ${(1 - sr1Rev) * 8})`}>
            <rect x={622} y={136} width={7} height={96} fill="#475569" />
            <rect x={718} y={136} width={7} height={96} fill="#475569" />
            <rect x={614} y={196} width={118} height={36} rx={5} fill="#bae6fd" stroke="#0284c7" strokeWidth={1.8} />
            <text x={673} y={224} textAnchor="middle" fill="#0369a1" fontSize="7.5" fontWeight="900">TÁCH NƯỚC</text>
            {[0, 0.25, 0.5, 0.75].map((o, i) => {
              const wt = (progress * 2.4 + o) % 1
              return <ellipse key={i} cx={636 + i * 24} cy={142 + wt * 52} rx={2.5} ry={4.5} fill="#0284c7" />
            })}
            <g transform={`translate(${srJitterX}, ${srJitterY})`}>
              <polygon points="604,92 738,108 738,136 604,122" fill="#e2e8f0" stroke="#334155" strokeWidth={2} />
              <line x1={614} y1={108} x2={728} y2={122} stroke="#0284c7" strokeWidth={1.8} strokeDasharray="4 4" />
              {[0, 0.25, 0.5, 0.75].map((o, i) => {
                const ct = (progress * 1.6 + o) % 1
                return <circle key={i} cx={lerp(614, 728, ct)} cy={lerp(101, 115, ct)} r={3.8} fill="#b8712c" stroke="#5c2b0c" strokeWidth={0.5} />
              })}
            </g>
            <rect x={628} y={62} width={88} height={18} rx={6} fill="#1e293b" />
            <text x={672} y={74} textAnchor="middle" fill="#fbbf24" fontSize="8.2" fontWeight="900">SÀN RUNG SR-1</text>
            <text x={718} y={160} textAnchor="middle" fill="#92400e" fontSize="7.5" fontWeight="900">→ MC-3T2</text>
          </g>
        )}
      </svg>
    )
  }

  // ── TAB 06: Cán tinh (tờ mủ đi ĐÚNG KHE HỞ GIỮA 2 TRỤC — tinh.png!) + Băm tinh 3 trục quay ngược (can_cat.png!) ──
  if (sceneIdx === 5) {
    const mc3Rev = reveal(progress, 0.12, 0.06)
    const mc4Rev = reveal(progress, 0.22, 0.06)
    const mc5Rev = reveal(progress, 0.32, 0.06)
    const crumbRev = reveal(progress, 0.44, 0.06)
    const pumpRev = reveal(progress, 0.58, 0.06)
    const sr2Rev = reveal(progress, 0.70, 0.07)
    const sr2JitterY = Math.sin(progress * Math.PI * 16) * 1.8
    const sr2JitterX = Math.cos(progress * Math.PI * 16) * 1.1
    const nipY = 146.3

    return (
      <svg viewBox="0 0 760 280" className="h-full w-full">
        {bg}
        <rect x={0} y={232} width={760} height={48} fill="#e2e8f0" />
        <line x1={0} y1={232} x2={760} y2={232} stroke="#94a3b8" strokeWidth={2} />

        <g>
          <rect x={6} y={138} width={36} height={16} rx={3} fill="#cbd5e1" stroke="#475569" strokeWidth={1.3} />
          <text x={24} y={130} textAnchor="middle" fill="#92400e" fontSize="6.8" fontWeight="900">TỪ SR-1</text>
        </g>

        {/* LAYER 1: White machine backplates & headers */}
        <g>
          <rect x={46} y={94} width={74} height={138} rx={7} fill="#f1f5f9" stroke="#334155" strokeWidth={1.8} />
          <rect x={57} y={76} width={52} height={15} rx={4} fill="#1e293b" />
          <text x={83} y={86.5} textAnchor="middle" fill="#fbbf24" fontSize="7.2" fontWeight="900">MC-3T2</text>
        </g>
        {[
          { x: 126, label: "MC-3", rev: mc3Rev },
          { x: 184, label: "MC-4", rev: mc4Rev },
          { x: 242, label: "MC-5", rev: mc5Rev },
        ].map(
          (m) =>
            m.rev > 0 && (
              <g key={m.label} opacity={m.rev}>
                <rect x={m.x} y={96} width={52} height={136} rx={7} fill="#f1f5f9" stroke="#334155" strokeWidth={1.8} />
                <rect x={m.x + 5} y={78} width={42} height={15} rx={4} fill="#1e293b" />
                <text x={m.x + 26} y={88.5} textAnchor="middle" fill="#fbbf24" fontSize="7.2" fontWeight="900">{m.label}</text>
              </g>
            ),
        )}

        {/* LAYER 2: Gradual transformation: coarse crumbs → rough mat → razor-thin fine cream sheet! */}
        {[0, 0.25, 0.5, 0.75].map((o, i) => {
          const t = (progress * 1.6 + o) % 1
          return <circle key={i} cx={lerp(10, 78, t)} cy={nipY} r={3.2} fill="#aa6324" stroke="#5c2b0c" strokeWidth={0.4} />
        })}
        <g>
          {/* Stage B: Rough lumpy mat exiting MC-3T2 → MC-3 (x=84..152) */}
          {mc3Rev > 0 && (
            <g>
              <rect x={84} y={nipY - 1.6} width={68} height={3.2} rx={1.3} fill="#fcd34d" stroke="#b45309" strokeWidth={0.75} />
              {[0, 0.25, 0.5, 0.75].map((o, i) => {
                const st = (progress * 1.5 + o) % 1
                return (
                  <ellipse
                    key={`fr-${i}`}
                    cx={lerp(88, 148, st)}
                    cy={nipY + (i % 2 === 0 ? -0.5 : 0.5)}
                    rx={2.5}
                    ry={1.5}
                    fill={RUBBER_SHRED_PALETTE[(i + 4) % RUBBER_SHRED_PALETTE.length]}
                    stroke="#92400e"
                    strokeWidth={0.3}
                  />
                )
              })}
            </g>
          )}
          {/* Stage C: Smoother thinner sheet exiting MC-3 → MC-4 (x=152..210) */}
          {mc4Rev > 0 && (
            <rect x={152} y={nipY - 1.25} width={58} height={2.5} rx={1.0} fill="#fde68a" stroke="#ca8a04" strokeWidth={0.7} />
          )}
          {/* Stage D: Razor-thin smooth cream sheet exiting MC-4 → MC-5 → Băm tinh (x=210..330) */}
          {mc5Rev > 0 && (
            <rect x={210} y={nipY - 0.95} width={(crumbRev > 0 ? 330 : 294) - 210} height={1.9} rx={0.9} fill="#fef3c7" stroke="#d97706" strokeWidth={0.65} />
          )}
          {mc4Rev > 0 &&
            [0, 0.2, 0.4, 0.6, 0.8].map((o, i) => {
              const st = (progress * 1.5 + o) % 1
              const maxX = crumbRev > 0 ? 326 : mc5Rev > 0 ? 290 : 206
              const sx = lerp(156, maxX, st)
              return <path key={i} d={`M${sx} ${nipY - 0.9} L${sx + 2.6} ${nipY} L${sx} ${nipY + 0.9}`} fill="none" stroke="#b45309" strokeWidth={0.8} />
            })}
          {mc3Rev > 0 && (
            <g opacity={mc3Rev}>
              <rect x={96} y={48} width={186} height={17} rx={5} fill="#fef3c7" stroke="#f59e0b" strokeWidth={1} />
              <text x={189} y={59.5} textAnchor="middle" fill="#b45309" fontSize="7.4" fontWeight="900">
                Tờ mủ di chuyển đến băm tinh
              </text>
            </g>
          )}
        </g>

        {/* LAYER 3: Tighter kissing toothed rollers framing exact nip channel y=144.5..148.2 (3.7px clearance!) */}
        <g>
          <ToothedRoller cx={83} cy={132.9} r={10.0} angle={spinSlow} teeth={12} color="#64748b" />
          <ToothedRoller cx={67} cy={164.0} r={14.0} angle={-spinSlow} teeth={14} color="#94a3b8" />
          <ToothedRoller cx={99} cy={164.0} r={14.0} angle={-spinSlow} teeth={14} color="#94a3b8" />
        </g>
        {[
          { x: 126, label: "MC-3", rev: mc3Rev },
          { x: 184, label: "MC-4", rev: mc4Rev },
          { x: 242, label: "MC-5", rev: mc5Rev },
        ].map(
          (m) =>
            m.rev > 0 && (
              <g key={`r-${m.label}`} opacity={m.rev}>
                <ToothedRoller cx={m.x + 26} cy={128.7} r={14.0} angle={spinSlow} teeth={14} color="#64748b" />
                <ToothedRoller cx={m.x + 26} cy={164.0} r={14.0} angle={-spinSlow} teeth={14} color="#94a3b8" />
              </g>
            ),
        )}

        {/* 3-Roll Counter-Rotating Fine Crumbler (can_cat.png!) */}
        {crumbRev > 0 && (
          <g opacity={crumbRev}>
            <CrumblerMachine
              cx={376}
              cy={145}
              r={20}
              angle={spinFast}
              label="BĂM TINH"
              crumbColor="#fef08a"
              crumbRadius={1.9}
              crumbCount={16}
              fallSpeed={1.9}
              sheetColor="#fef3c7"
              sheetStroke="#d97706"
              sheetThickness={1.9}
              feedStartX={292}
              feedStartY={nipY}
              progress={progress}
            />
            <rect x={330} y={196} width={96} height={36} rx={5} fill="#0ea5e9" stroke="#0369a1" strokeWidth={2} />
            <path d="M334 204 Q354 199 378 204 T422 204" fill="none" stroke="#e0f2fe" strokeWidth={1.8} />
            <text x={378} y={224} textAnchor="middle" fill="#fff" fontSize="7.2" fontWeight="900">HỒ NƯỚC BĂM TINH</text>
          </g>
        )}

        {pumpRev > 0 && (
          <g opacity={pumpRev}>
            <path d="M426 214 H456 L506 94 H532" fill="none" stroke="#38bdf8" strokeWidth={9} strokeLinecap="round" strokeLinejoin="round" />
            {[0, 0.2, 0.4, 0.6, 0.8].map((o, i) => {
              const pt = (progress * 1.5 + o) % 1
              let px = 426
              let py = 214
              if (pt < 0.2) {
                px = lerp(426, 456, pt / 0.2)
              } else if (pt < 0.85) {
                const k = (pt - 0.2) / 0.65
                px = lerp(456, 506, k)
                py = lerp(214, 94, k)
              } else {
                px = lerp(506, 532, (pt - 0.85) / 0.15)
                py = 94
              }
              return <circle key={i} cx={px} cy={py} r={2.2} fill="#fef9c3" stroke="#ca8a04" strokeWidth={0.45} />
            })}
            <CrumbPump cx={454} cy={208} angle={spinFast} label="BƠM TINH" />
          </g>
        )}

        {sr2Rev > 0 && (
          <g opacity={sr2Rev} transform={`translate(0, ${(1 - sr2Rev) * 8})`}>
            <rect x={536} y={136} width={6} height={96} fill="#475569" />
            <rect x={596} y={136} width={6} height={96} fill="#475569" />
            <rect x={526} y={196} width={82} height={36} rx={4} fill="#bae6fd" stroke="#0284c7" strokeWidth={1.6} />
            {[0, 0.33, 0.66].map((o, i) => {
              const wt = (progress * 2.5 + o) % 1
              return <ellipse key={i} cx={542 + i * 24} cy={140 + wt * 52} rx={2.2} ry={4} fill="#0284c7" />
            })}
            <g transform={`translate(${sr2JitterX}, ${sr2JitterY})`}>
              <polygon points="524,94 648,112 648,132 524,118" fill="#e2e8f0" stroke="#334155" strokeWidth={1.8} />
              {[0, 0.2, 0.4, 0.6, 0.8].map((o, i) => {
                const ct = (progress * 1.9 + o) % 1
                return <circle key={i} cx={lerp(532, 642, ct)} cy={lerp(101, 117, ct)} r={2.1} fill="#fef08a" stroke="#a16207" strokeWidth={0.4} />
              })}
            </g>
            <rect x={536} y={62} width={76} height={17} rx={5} fill="#1e293b" />
            <text x={574} y={73.5} textAnchor="middle" fill="#fbbf24" fontSize="7.6" fontWeight="900">SÀN RUNG SR-2</text>

            {[0, 0.16, 0.33, 0.5, 0.66, 0.83].map((o, i) => {
              const ft = (progress * 2.8 + o) % 1
              return <circle key={i} cx={648 + ((i % 3) - 1) * 4} cy={132 + ft * 56} r={2.1} fill="#fef9c3" stroke="#ca8a04" strokeWidth={0.35} />
            })}

            <DryingBoxSideView x={612} y={191} width={132} height={31} fillRatio={seg(progress, 0.72, 1)} />
            <rect x={638} y={152} width={96} height={18} rx={5} fill="#0f172a" />
            <text x={686} y={164} textAnchor="middle" fill="#fde68a" fontSize="7.8" fontWeight="900">THÙNG SẤY INOX</text>
          </g>
        )}
      </svg>
    )
  }

  // ── TAB 07: Lò sấy → Thùng NÓNG → Hook Worker → Bàn xoay Ovan → Weigh Worker → Máy ép 150T (2→1) ──
  if (sceneIdx === 6) {
    const ovenRev = reveal(progress, 0.10, 0.06)
    const hotRev = reveal(progress, 0.24, 0.06)
    const ovalRev = reveal(progress, 0.38, 0.06)
    const pressRev = reveal(progress, 0.52, 0.06)

    const pushX = lerp(0, 14, easeInOut(seg(progress, 0, 0.24)))
    let ramStroke = 0
    let fused = false
    if (progress < 0.70) {
      ramStroke = 0
      fused = false
    } else if (progress < 0.90) {
      const t = seg(progress, 0.70, 0.90)
      ramStroke = Math.sin(t * Math.PI) * 32
      fused = t >= 0.48
    } else {
      ramStroke = 0
      fused = true
    }

    const cxOval = 396
    const cyOval = 158
    const rxOuter = 96
    const ryOuter = 46
    const rxInner = 52
    const ryInner = 22
    const rxMid = (rxOuter + rxInner) / 2
    const ryMid = (ryOuter + ryInner) / 2

    return (
      <svg viewBox="0 0 760 280" className="h-full w-full">
        {bg}
        <rect x={0} y={GROUND_Y} width={760} height={48} fill="#cbd5e1" />
        <line x1={0} y1={GROUND_Y} x2={760} y2={GROUND_Y} stroke="#64748b" strokeWidth={2} />

        {/* Step 1: RealisticWorker pushing lowered DryingBoxSideView */}
        <g transform={`translate(${pushX},0)`}>
          <RealisticWorker x={18} feetY={GROUND_Y} scale={0.86} facing="right" pose="push" phase={progress * 4} />
          <DryingBoxSideView x={28} y={205} width={46} height={19} fillRatio={1} />
        </g>

        {/* Step 2: 30-Box Oven */}
        {ovenRev > 0 && (
          <g opacity={ovenRev}>
            <rect x={78} y={76} width={96} height={156} rx={9} fill="#475569" stroke="#1e293b" strokeWidth={2.2} />
            <rect x={88} y={92} width={76} height={128} rx={5} fill="#7c2d12" stroke="#ea580c" strokeWidth={1.8} />
            {[116, 148, 178].map((wy, i) => (
              <path
                key={wy}
                d={`M96 ${wy} Q116 ${wy - 7 + Math.sin(progress * Math.PI * 6 + i) * 5} 134 ${wy} T158 ${wy}`}
                fill="none"
                stroke="#fb923c"
                strokeWidth={2.6}
                opacity={0.78}
              />
            ))}
            <DryingBoxSideView x={98} y={196} width={56} height={19} fillRatio={1} hot={true} heatPhase={progress} />
            <rect x={80} y={54} width={92} height={18} rx={5} fill="#9a3412" />
            <text x={126} y={66} textAnchor="middle" fill="#fef08a" fontSize="7.6" fontWeight="900">LÒ SẤY · 30 THÙNG</text>
          </g>
        )}

        {/* Step 3: Post-Oven Hot Box + Articulated Hook Worker */}
        {hotRev > 0 && (
          <g opacity={hotRev} transform={`translate(0, ${(1 - hotRev) * 8})`}>
            <DryingBoxSideView x={182} y={205} width={62} height={19} fillRatio={1 - seg(progress, 0.28, 0.92) * 0.85} hot={true} heatPhase={progress} />
            <RealisticWorker x={264} feetY={GROUND_Y} scale={0.86} facing="left" pose="hook" phase={progress * 4} />
            {(() => {
              const swingT = (progress * 4) % 1
              return (
                <rect
                  x={lerp(212, 316, swingT)}
                  y={186 - Math.sin(swingT * Math.PI) * 34}
                  width={16}
                  height={9}
                  rx={2}
                  fill="#facc15"
                  stroke="#a16207"
                  strokeWidth={1}
                />
              )
            })()}
          </g>
        )}

        {/* Step 4: Oval Stainless Roller Turntable + Centered Digital Scale */}
        {ovalRev > 0 && (
          <g opacity={ovalRev} transform={`translate(0, ${(1 - ovalRev) * 8})`}>
            {[320, 368, 424, 472].map((lx) => (
              <rect key={lx} x={lx} y={182} width={5} height={GROUND_Y - 182} fill="#64748b" stroke="#334155" strokeWidth={1} />
            ))}
            <ellipse cx={cxOval} cy={cyOval} rx={rxOuter} ry={ryOuter} fill="#cbd5e1" stroke="#334155" strokeWidth={2.2} />
            {Array.from({ length: 24 }).map((_, i) => {
              const ang = (i / 24) * Math.PI * 2
              return (
                <line
                  key={i}
                  x1={cxOval + Math.cos(ang) * rxInner}
                  y1={cyOval + Math.sin(ang) * ryInner}
                  x2={cxOval + Math.cos(ang) * rxOuter}
                  y2={cyOval + Math.sin(ang) * ryOuter}
                  stroke="#64748b"
                  strokeWidth={2.4}
                />
              )
            })}
            <ellipse cx={cxOval} cy={cyOval} rx={rxInner} ry={ryInner} fill="#ecfdf5" stroke="#334155" strokeWidth={2} />
            {Array.from({ length: 6 }).map((_, i) => {
              const ang = (progress + i / 6) * Math.PI * 2
              const bx = cxOval + Math.cos(ang) * rxMid
              const by = cyOval + Math.sin(ang) * ryMid
              return (
                <g key={i} transform={`translate(${bx - 11},${by - 13})`}>
                  <rect x={0} y={6} width={22} height={9} rx={2} fill="#eab308" stroke="#a16207" strokeWidth={1} />
                  <rect x={1} y={0} width={20} height={8} rx={2} fill="#facc15" stroke="#a16207" strokeWidth={1} />
                </g>
              )
            })}
            <rect x={cxOval - 28} y={cyOval + 4} width={56} height={9} rx={2.5} fill="#475569" stroke="#1e293b" strokeWidth={1.4} />
            <rect x={cxOval - 14} y={cyOval - 5} width={28} height={9} rx={2} fill="#eab308" stroke="#a16207" strokeWidth={0.9} />
            <rect x={cxOval - 13} y={cyOval - 12} width={26} height={8} rx={2} fill="#facc15" stroke="#a16207" strokeWidth={0.9} />
            <rect x={cxOval - 30} y={cyOval - 36} width={60} height={21} rx={4} fill="#09090b" stroke="#334155" strokeWidth={1.5} />
            <text x={cxOval} y={cyOval - 22} textAnchor="middle" fill="#4ade80" fontSize="10" fontFamily="ui-monospace, SFMono-Regular, monospace" fontWeight="900">
              35,0 kg
            </text>
            <rect x={324} y={84} width={144} height={17} rx={5} fill="#0f172a" />
            <text x={396} y={95.5} textAnchor="middle" fill="#fde68a" fontSize="7.4" fontWeight="900">BÀN XOAY OVAN RULO INOX</text>
          </g>
        )}

        {/* Step 5: Weigh/Press Worker + 150T Press fusing 2 blocks into 1 single 35 kg bale */}
        {pressRev > 0 && (
          <g opacity={pressRev} transform={`translate(0, ${(1 - pressRev) * 8})`}>
            <RealisticWorker x={534} feetY={GROUND_Y} scale={0.86} facing="right" pose="weigh" phase={progress * 2} />
            <rect x={642} y={24} width={44} height={58} rx={4} fill="#0284c7" stroke="#0c4a6e" strokeWidth={2} />
            <path d="M590 82 H738 V232 H704 V142 H624 V232 H590 Z" fill="#0369a1" stroke="#0c4a6e" strokeWidth={2.2} />
            <rect x={656} y={82} width={16} height={44 + ramStroke} fill="#e2e8f0" stroke="#475569" strokeWidth={1.5} />
            <rect x={626} y={126 + ramStroke} width={76} height={15} rx={2} fill="#334155" stroke="#0f172a" strokeWidth={1.6} />
            <rect x={626} y={178} width={76} height={48} rx={3} fill="#075985" stroke="#0c4a6e" strokeWidth={2} />
            {!fused ? (
              <g>
                <rect x={633} y={204} width={62} height={17} rx={2.5} fill="#eab308" stroke="#92400e" strokeWidth={1.3} />
                <rect x={633} y={180 + Math.min(24, ramStroke * 0.6)} width={62} height={17} rx={2.5} fill="#facc15" stroke="#92400e" strokeWidth={1.3} />
              </g>
            ) : (
              <g>
                <rect x={633} y={194} width={62} height={27} rx={3} fill="#f59e0b" stroke="#92400e" strokeWidth={1.6} />
                <text x={664} y={211} textAnchor="middle" fill="#fff" fontSize="8.5" fontWeight="900">35 kg</text>
              </g>
            )}
            <rect x={604} y={6} width={120} height={16} rx={5} fill="#0c4a6e" />
            <text x={664} y={17} textAnchor="middle" fill="#fff" fontSize="8" fontWeight="900">MÁY ÉP THỦY LỰC 150T</text>
          </g>
        )}
      </svg>
    )
  }

  // ── TAB 08: Dò KL (tick xanh sau khi qua!) → Cắt KT → Bọc PE → Vô kiện pallet 6 lớp (progressive reveal!) ──
  if (sceneIdx === 7) {
    const cutRev = reveal(progress, 0.22, 0.06)
    const peRev = reveal(progress, 0.42, 0.06)
    const packRev = reveal(progress, 0.58, 0.07)
    const carriedT = (progress * 1.6) % 1
    const layersVisible = Math.min(6, 4 + Math.floor(seg(progress, 0.58, 1) * 2.5))
    const lowerBales = [0, 0.5]
    const anyScanning = lowerBales.some((o) => {
      const bt = (progress * 1.4 + o) % 1
      const cx = lerp(14, 152, bt) + 17
      return cx >= 80 && cx <= 112
    })

    return (
      <svg viewBox="0 0 760 280" className="h-full w-full">
        {bg}
        <rect x={0} y={GROUND_Y} width={760} height={48} fill="#cbd5e1" />
        <line x1={0} y1={GROUND_Y} x2={760} y2={GROUND_Y} stroke="#64748b" strokeWidth={2} />

        {/* Lower horizontal conveyor */}
        <rect x={14} y={198} width={peRev > 0 ? 460 : cutRev > 0 ? 350 : 156} height={10} rx={3} fill="#334155" />
        <rect x={30} y={208} width={6} height={24} fill="#475569" />
        <rect x={148} y={208} width={6} height={24} fill="#475569" />
        {peRev > 0 && <rect x={368} y={208} width={6} height={24} fill="#475569" />}
        {peRev > 0 && <rect x={456} y={208} width={6} height={24} fill="#475569" />}

        {lowerBales.map((o, i) => {
          const bt = (progress * 1.4 + o) % 1
          const bx = lerp(14, 152, bt)
          const cx = bx + 17
          const passed = cx >= 112
          const scanning = cx >= 80 && cx < 112
          return (
            <g key={i}>
              <rect x={bx} y={176} width={34} height={22} rx={3} fill="#d97706" stroke={scanning ? "#38bdf8" : "#78350f"} strokeWidth={scanning ? 2.2 : 1.3} />
              {passed && (
                <g>
                  <circle cx={cx} cy={167} r={7.5} fill="#16a34a" stroke="#ffffff" strokeWidth={1.4} />
                  <path d={`M${cx - 3.5} 167 L${cx - 1} 169.8 L${cx + 4} 164.2`} fill="none" stroke="#ffffff" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                </g>
              )}
            </g>
          )
        })}

        <g>
          <rect x={58} y={118} width={72} height={82} rx={7} fill="#1d4ed8" stroke="#1e3a8a" strokeWidth={2} />
          <rect x={72} y={154} width={44} height={46} rx={3} fill={anyScanning ? "#dbeafe" : "#eff6ff"} />
          {anyScanning && <line x1={74} y1={156} x2={114} y2={198} stroke="#22d3ee" strokeWidth={2.4} opacity={0.7} />}
          <circle cx={94} cy={136} r={7.5} fill={anyScanning ? "#22c55e" : "#64748b"} stroke="#fff" strokeWidth={1} />
          <rect x={44} y={96} width={100} height={18} rx={5} fill="#1e3a8a" />
          <text x={94} y={108} textAnchor="middle" fill="#fff" fontSize="8" fontWeight="900">DÒ KIM LOẠI 100%</text>
        </g>

        {cutRev > 0 && (
          <g opacity={cutRev} transform={`translate(0, ${(1 - cutRev) * 8})`}>
            <rect x={162} y={36} width={196} height={138} rx={12} fill="#fff7ed" stroke="#ea580c" strokeWidth={2.2} />
            <rect x={176} y={24} width={168} height={20} rx={6} fill="#c2410c" />
            <text x={260} y={37} textAnchor="middle" fill="#fff" fontSize="8.5" fontWeight="900">CẮT KIỂM TRA 10% (KCS)</text>
            <rect x={188} y={64} width={144} height={68} rx={6} fill="#eab308" stroke="#92400e" strokeWidth={2} />
            <line x1={236} y1={64} x2={236} y2={115} stroke="#dc2626" strokeWidth={3.5} strokeDasharray="5 3" />
            <line x1={284} y1={64} x2={284} y2={115} stroke="#dc2626" strokeWidth={3.5} strokeDasharray="5 3" />
            <text x={212} y={58} textAnchor="middle" fill="#9a3412" fontSize="7.5" fontWeight="900">1/3</text>
            <text x={260} y={58} textAnchor="middle" fill="#9a3412" fontSize="7.5" fontWeight="900">1/3</text>
            <text x={308} y={58} textAnchor="middle" fill="#9a3412" fontSize="7.5" fontWeight="900">1/3</text>
            <line x1={340} y1={64} x2={340} y2={115} stroke="#dc2626" strokeWidth={1.6} />
            <text x={343} y={93} fill="#dc2626" fontSize="7" fontWeight="900">3/4</text>
            <text x={260} y={148} textAnchor="middle" fill="#7c2d12" fontSize="8" fontWeight="900">2 đường cắt · Cách đầu 1/3 · Sâu 3/4</text>
            <text x={260} y={162} textAnchor="middle" fill="#047857" fontSize="7.2" fontWeight="800">+ Cắt mẫu kiểm nghiệm phòng Lab</text>
            <rect x={242} y={176} width={36} height={22} rx={3} fill="#d97706" stroke="#78350f" strokeWidth={1.3} />
            <line x1={254} y1={176} x2={254} y2={192} stroke="#dc2626" strokeWidth={2} />
            <line x1={266} y1={176} x2={266} y2={192} stroke="#dc2626" strokeWidth={2} />
          </g>
        )}

        {peRev > 0 && (
          <g opacity={peRev} transform={`translate(0, ${(1 - peRev) * 8})`}>
            <rect x={374} y={128} width={86} height={70} rx={8} fill="#e0f2fe" stroke="#0284c7" strokeWidth={2} />
            <rect x={398} y={168} width={38} height={26} rx={4} fill="#38bdf8" opacity={0.85} stroke="#0369a1" strokeWidth={1.5} />
            <rect x={402} y={172} width={30} height={18} rx={2} fill="#f59e0b" opacity={0.88} />
            <rect x={370} y={106} width={94} height={18} rx={5} fill="#0369a1" />
            <text x={417} y={118} textAnchor="middle" fill="#fff" fontSize="8" fontWeight="900">BỌC PE ĐÚNG LOẠI</text>
          </g>
        )}

        {packRev > 0 && (
          <g opacity={packRev} transform={`translate(0, ${(1 - packRev) * 8})`}>
            <polygon points="468,198 594,162 598,172 472,208" fill="#334155" stroke="#0f172a" strokeWidth={1.3} />
            <rect x={526} y={182} width={6} height={50} fill="#475569" />
            <rect x={586} y={166} width={6} height={66} fill="#475569" />
            {[0, 0.5].map((o, i) => {
              const bt = (progress * 1.8 + o) % 1
              return (
                <g key={i} transform={`translate(${lerp(474, 566, bt)},${lerp(178, 146, bt)}) rotate(-16 16 10)`}>
                  <rect x={0} y={0} width={30} height={18} rx={3} fill="#bae6fd" stroke="#0284c7" strokeWidth={1.4} />
                  <rect x={4} y={3.5} width={22} height={11} rx={2} fill="#d97706" opacity={0.92} />
                </g>
              )
            })}

            <RealisticWorker x={616} feetY={GROUND_Y} scale={1.06} facing="right" pose="carry" phase={carriedT} />
            <g transform={`translate(${lerp(580, 648, carriedT)}, ${154 - Math.sin(carriedT * Math.PI) * 14})`}>
              <rect x={0} y={0} width={24} height={13} rx={2.5} fill="#bae6fd" stroke="#0284c7" strokeWidth={1.3} />
              <rect x={3} y={2.5} width={18} height={8} rx={1.5} fill="#d97706" />
            </g>

            <rect x={658} y={224} width={86} height={8} rx={1.2} fill="#78350f" stroke="#451a03" strokeWidth={1} />
            <rect x={672} y={226} width={16} height={5} fill="#451a03" />
            <rect x={714} y={226} width={16} height={5} fill="#451a03" />
            <rect x={662} y={136} width={78} height={88} rx={2} fill="none" stroke="#92400e" strokeWidth={2} />
            {Array.from({ length: layersVisible }).map((_, idx) => {
              const ly = 224 - (idx + 1) * 14
              return (
                <g key={idx}>
                  {[0, 1, 2].map((col) => (
                    <g key={col}>
                      <rect x={664 + col * 24.5} y={ly + 1} width={23} height={12} rx={1.5} fill={idx % 2 === 0 ? "#bae6fd" : "#7dd3fc"} stroke="#0369a1" strokeWidth={0.8} />
                      <rect x={666 + col * 24.5} y={ly + 3} width={19} height={8} rx={1} fill={idx % 2 === 0 ? "#d97706" : "#b45309"} />
                    </g>
                  ))}
                </g>
              )
            })}
          </g>
        )}
      </svg>
    )
  }

  // ── TAB 09: Dán QR & Xếp kho TP (realistic seated driver + step-by-step warehouse reveal!) ──
  if (sceneIdx === 8) {
    const whRev = reveal(progress, 0.14, 0.08)
    let forkX = 216
    let liftY = 6
    let palletPlaced = false

    if (progress < 0.28) {
      forkX = lerp(216, 428, easeInOut(seg(progress, 0, 0.28)))
      liftY = 6
    } else if (progress < 0.48) {
      forkX = 428
      liftY = lerp(6, 64, easeInOut(seg(progress, 0.28, 0.48)))
    } else if (progress < 0.62) {
      forkX = lerp(428, 518, easeInOut(seg(progress, 0.48, 0.62)))
      liftY = 64
    } else if (progress < 0.74) {
      forkX = 518
      liftY = lerp(64, 54, easeInOut(seg(progress, 0.62, 0.74)))
      palletPlaced = progress >= 0.72
    } else {
      palletPlaced = true
      const t = easeInOut(seg(progress, 0.74, 1))
      forkX = lerp(518, 344, t)
      liftY = lerp(54, 6, t)
    }

    const wheelAngle = (forkX - 216) * 3.4

    return (
      <svg viewBox="0 0 760 280" className="h-full w-full">
        {bg}
        <rect x={0} y={GROUND_Y} width={760} height={48} fill="#475569" />
        <line x1={0} y1={GROUND_Y} x2={760} y2={GROUND_Y} stroke="#94a3b8" strokeWidth={2} />

        <g>
          <rect x={16} y={24} width={196} height={192} rx={14} fill="#ffffff" stroke="#a7f3d0" strokeWidth={2} />
          <rect x={28} y={36} width={172} height={24} rx={7} fill="#065f46" />
          <text x={114} y={51.5} textAnchor="middle" fill="#fff" fontSize="9.2" fontWeight="900">DÁN TEM QR VÒNG ĐỜI</text>
          <MiniQrSvg x={82} y={70} size={64} />
          <text x={114} y={156} textAnchor="middle" fill="#0f172a" fontSize="9" fontWeight="900">36 bành (35 / 33,33 kg)</text>
          <text x={114} y={170} textAnchor="middle" fill="#475569" fontSize="8.2" fontWeight="700">hoặc 60 bành (20 kg)</text>
          <rect x={30} y={180} width={168} height={26} rx={7} fill="#f0fdf4" stroke="#86efac" strokeWidth={1.2} />
          <text x={114} y={191} textAnchor="middle" fill="#b45309" fontSize="7.4" fontWeight="900">CSR10 · 1086CS/26</text>
          <text x={114} y={201.5} textAnchor="middle" fill="#0284c7" fontSize="7.2" fontWeight="900">+ Nhánh mủ nước: CSR3L · 2045CS/26</text>
        </g>

        {whRev > 0 && (
          <g opacity={whRev} transform={`translate(0, ${(1 - whRev) * 8})`}>
            <path d="M538 38 L748 38 L754 54 L532 54 Z" fill="#1e293b" />
            <rect x={544} y={54} width={6} height={GROUND_Y - 54} fill="#64748b" />
            <rect x={738} y={54} width={6} height={GROUND_Y - 54} fill="#64748b" />
            <rect x={550} y={54} width={188} height={GROUND_Y - 54} fill="#e2e8f0" opacity={0.34} />
            <rect x={564} y={32} width={160} height={20} rx={5} fill="#064e3b" />
            <text x={644} y={45} textAnchor="middle" fill="#fde68a" fontSize="8.5" fontWeight="900">KHO TP · XẾP CHỒNG 2 KIỆN</text>
            <FinishedPallet x={594} y={166} label="1086CS/26" tone="amber" />
            <FinishedPallet x={686} y={166} label="2045CS/26" tone="sky" />
            {palletPlaced && (
              <g>
                <FinishedPallet x={594} y={100} label="1086CS/26" tone="amber" />
                <rect x={600} y={81} width={72} height={15} rx={4} fill="#059669" />
                <text x={636} y={91.5} textAnchor="middle" fill="#fff" fontSize="7" fontWeight="900">✓ ĐÃ XẾP TẦNG 2</text>
              </g>
            )}
          </g>
        )}

        <GroundedForklift
          x={forkX}
          liftY={liftY}
          wheelAngle={wheelAngle}
          load={!palletPlaced ? <FinishedPallet x={76} y={10} label="1086CS/26" tone="amber" /> : undefined}
        />

        <text x={384} y={252} textAnchor="middle" fill="#fde68a" fontSize="8.2" fontWeight="800">
          {palletPlaced ? "Đã xếp chồng 2 kiện · Xe nâng lùi ra" : "Xe nâng lô thành phẩm hoàn thành vào kho lưu"}
        </text>
      </svg>
    )
  }

  // ── TAB 10: Xuất hàng Container XH-KH-161226/1 (progressive yard/container reveal!) ──
  if (sceneIdx === 9) {
    const contRev = reveal(progress, 0.24, 0.08)
    let forkX = 38
    let liftY = 54
    let loadedIntoCont = false
    let tier2OnStack = true

    if (progress < 0.14) {
      forkX = 38
      tier2OnStack = progress < 0.06
      liftY = lerp(54, 62, easeInOut(seg(progress, 0.06, 0.14)))
    } else if (progress < 0.32) {
      tier2OnStack = false
      forkX = lerp(38, 168, easeInOut(seg(progress, 0.14, 0.32)))
      liftY = 62
    } else if (progress < 0.44) {
      tier2OnStack = false
      forkX = lerp(168, 224, easeInOut(seg(progress, 0.32, 0.44)))
      liftY = lerp(62, 12, easeInOut(seg(progress, 0.32, 0.44)))
    } else if (progress < 0.62) {
      tier2OnStack = false
      forkX = lerp(224, 344, easeInOut(seg(progress, 0.44, 0.62)))
      liftY = 12
    } else if (progress < 0.74) {
      tier2OnStack = false
      forkX = 344
      liftY = lerp(12, 44, easeInOut(seg(progress, 0.62, 0.74)))
    } else if (progress < 0.85) {
      tier2OnStack = false
      forkX = lerp(344, 398, easeInOut(seg(progress, 0.74, 0.85)))
      liftY = 44
      loadedIntoCont = progress >= 0.84
    } else {
      tier2OnStack = false
      loadedIntoCont = true
      const t = easeInOut(seg(progress, 0.85, 1))
      forkX = lerp(398, 298, t)
      liftY = lerp(44, 8, t)
    }

    const wheelAngle = (forkX - 38) * 3.4

    return (
      <svg viewBox="0 0 760 280" className="h-full w-full">
        {bg}
        <polygon points="0,0 760,0 760,26 0,26" fill="#334155" opacity={0.18} />
        <rect x={0} y={GROUND_Y} width={760} height={48} fill="#475569" />
        <line x1={0} y1={GROUND_Y} x2={760} y2={GROUND_Y} stroke="#94a3b8" strokeWidth={2} />

        <rect x={210} y={12} width={300} height={24} rx={8} fill="#065f46" stroke="#fde68a" strokeWidth={1.3} />
        <text x={360} y={28} textAnchor="middle" fill="#fef08a" fontSize="9.5" fontWeight="900">
          XUẤT HÀNG · ĐƠN: XH-KH-161226/1
        </text>

        <g>
          <rect x={106} y={228} width={100} height={4} fill="#1e293b" />
          <SteelCratePallet x={114} y={166} label="1086CS/26" />
          {tier2OnStack && <SteelCratePallet x={114} y={100} label="1086CS/26" />}
        </g>

        {contRev > 0 && (
          <g opacity={contRev} transform={`translate(0, ${(1 - contRev) * 8})`}>
            <rect x={476} y={48} width={10} height={134} rx={2} fill="#78350f" stroke="#451a03" strokeWidth={1.4} />
            <rect x={486} y={48} width={258} height={134} rx={3} fill="#1e293b" stroke="#0f172a" strokeWidth={2} />
            <rect x={548} y={50} width={194} height={130} fill="#92400e" stroke="#451a03" strokeWidth={1.4} />
            {Array.from({ length: 14 }).map((_, i) => (
              <line key={i} x1={556 + i * 13.5} y1={52} x2={556 + i * 13.5} y2={178} stroke="#78350f" strokeWidth={2} />
            ))}
            <rect x={568} y={84} width={154} height={44} rx={6} fill="#0f172a" opacity={0.82} />
            <text x={645} y={102} textAnchor="middle" fill="#fef08a" fontSize="9.5" fontWeight="900">XH-KH-161226/1</text>
            <text x={645} y={118} textAnchor="middle" fill="#6ee7b7" fontSize="7.8" fontWeight="800">KUMHO · CSR10 · EUDR</text>
            {Array.from({ length: 5 }).map((_, row) => (
              <g key={row}>
                <rect x={492} y={162 - row * 18} width={48} height={15} rx={2} fill="#334155" stroke="#94a3b8" strokeWidth={1} />
                <rect x={495} y={164.5 - row * 18} width={42} height={10} rx={1.5} fill="#b45309" opacity={0.85} />
              </g>
            ))}
            {loadedIntoCont && (
              <g>
                <rect x={492} y={72} width={48} height={15} rx={2} fill="#059669" stroke="#a7f3d0" strokeWidth={1.2} />
                <rect x={552} y={140} width={180} height={24} rx={6} fill="#059669" stroke="#ecfdf5" strokeWidth={1.2} />
                <text x={642} y={155.5} textAnchor="middle" fill="#fff" fontSize="8.5" fontWeight="900">✓ ĐÃ XẾP CONT XH-KH-161226/1</text>
              </g>
            )}
            <rect x={521} y={66} width={10} height={11} rx={2} fill="#2563eb" />
            <circle cx={526} cy={61} r={4.5} fill="#e8b288" />
            <path d="M521 60 Q526 53.5 531 60 Z" fill="#15803d" />

            <rect x={476} y={182} width={270} height={18} rx={3} fill="#d97706" stroke="#78350f" strokeWidth={1.8} />
            <rect x={488} y={185} width={52} height={12} rx={2} fill="#fefce8" stroke="#0f172a" strokeWidth={0.9} />
            <text x={514} y={193.5} textAnchor="middle" fill="#0f172a" fontSize="7" fontWeight="900">4A-2343</text>
            <Wheel cx={566} cy={216} r={16} angle={0} rimColor="#cbd5e1" />
            <Wheel cx={604} cy={216} r={16} angle={0} rimColor="#cbd5e1" />
            <Wheel cx={704} cy={216} r={16} angle={0} rimColor="#cbd5e1" />
            <text x={614} y={252} textAnchor="middle" fill="#fde68a" fontSize="7.8" fontWeight="800">Bãi xuất hàng · Xe Container</text>
          </g>
        )}

        <GroundedForklift
          x={forkX}
          liftY={liftY}
          wheelAngle={wheelAngle}
          load={!loadedIntoCont && !tier2OnStack ? <SteelCratePallet x={76} y={10} label="1086CS/26" /> : undefined}
        />

        <text x={356} y={252} textAnchor="middle" fill="#f8fafc" fontSize="7.8" fontWeight="800">
          {loadedIntoCont ? "Đã xếp kiện lên Container" : "Xe nâng lô hàng được chỉ định ra khu vực xuất hàng"}
        </text>
      </svg>
    )
  }

  // ── TAB 11: STRICT HIDDEN-UNTIL-TURN 4-stage reveal + LÔ E1 LÀ LÔ NGOÀI CÙNG BÊN TRÁI! ──
  const stage2T = reveal(progress, 0.22, 0.08) // Code + Order info appear cleanly
  const stage3T = reveal(progress, 0.44, 0.08) // GIS Plantation map appears cleanly
  const stage4T = reveal(progress, 0.68, 0.08) // Zoom far-left E1 + 22.png detail card!
  const scanY = 78 + ((progress * 4) % 1) * 84
  const scanActive = progress < 0.22

  // Far-left outer boundary row 2, col 0 is explicitly E1 (#fbbf24), with NO plots left of col 0!
  const plotGridColors = [
    ["", "#fb7185", "#fb923c", "#fb923c", "#fb923c", "", "#2dd4bf", "#2dd4bf", "#2dd4bf", "#2dd4bf"],
    ["", "#fb7185", "#fb923c", "#fb923c", "", "#fbbf24", "#2dd4bf", "#2dd4bf", "#f472b6", "#f472b6"],
    ["#fbbf24", "#fb7185", "#fb923c", "#fbbf24", "#fbbf24", "", "#60a5fa", "#60a5fa", "#f472b6", "#f472b6"],
    ["", "#fb7185", "#fbbf24", "#fbbf24", "#60a5fa", "#60a5fa", "#60a5fa", "#a855f7", "#a855f7", "#f472b6"],
    ["", "#34d399", "#fbbf24", "", "#60a5fa", "#60a5fa", "#a855f7", "#a855f7", "#a855f7", "#f472b6"],
    ["", "#34d399", "#34d399", "#34d399", "", "#38bdf8", "#38bdf8", "#a855f7", "#a855f7", "#a855f7"],
    ["", "#f43f5e", "#38bdf8", "#38bdf8", "#38bdf8", "#38bdf8", "#38bdf8", "", "#a855f7", "#a855f7"],
    ["", "#f43f5e", "#4ade80", "#4ade80", "#4ade80", "#4ade80", "#4ade80", "#4ade80", "", ""],
  ]

  return (
    <svg
      viewBox="0 0 760 280"
      className="h-full w-full cursor-pointer"
      onClick={onOpenQr}
      role="button"
      aria-label={ui.tapQrHint[lang]}
    >
      {bg}
      <circle cx={130} cy={140} r={120} fill="#10b981" opacity={0.14} />

      {/* Stage 1: QR Scanner Card */}
      <g>
        <rect x={14} y={24} width={174} height={232} rx={15} fill="#ffffff" stroke="#34d399" strokeWidth={2.4} />
        <rect x={24} y={34} width={154} height={24} rx={7} fill="#065f46" />
        <text x={101} y={49.5} textAnchor="middle" fill="#fff" fontSize="9" fontWeight="900">
          {scanActive ? "1. ĐANG QUÉT QR..." : "✓ 1. ĐÃ QUÉT MÃ QR"}
        </text>
        <MiniQrSvg x={59} y={72} size={84} />
        {scanActive && (
          <line x1={48} y1={scanY} x2={154} y2={scanY} stroke="#10b981" strokeWidth={3.8} strokeLinecap="round" opacity={0.92} />
        )}
        {stage2T > 0 && (
          <g opacity={stage2T}>
            <rect x={24} y={174} width={154} height={26} rx={7} fill="#059669" />
            <text x={101} y={190.5} textAnchor="middle" fill="#fff" fontSize="9.2" fontWeight="900">
              XH-KH-161226/1
            </text>
          </g>
        )}
        <text x={101} y={220} textAnchor="middle" fill="#475569" fontSize="7.5" fontWeight="800">
          Bước 1 → 2 → 3 → 4
        </text>
        <text x={101} y={236} textAnchor="middle" fill="#059669" fontSize="7.2" fontWeight="900">
          {stage4T > 0 ? "Zoom lô E1 (5.14PH.01.09.010)" : stage3T > 0 ? "Hiển thị bản đồ 434 lô" : stage2T > 0 ? "Đã nhận thông tin đơn" : "Quét mã đơn hàng"}
        </text>
      </g>

      {/* Stage 2+: Portal shell & Order Info (COMPLETELY HIDDEN before progress 0.22!) */}
      {stage2T > 0 && (
        <g opacity={stage2T}>
          <path d="M189 140 H210" stroke="#34d399" strokeWidth={3} strokeDasharray="5 4" />
          <rect x={212} y={14} width={534} height={252} rx={14} fill="#f8fafc" stroke="#a7f3d0" strokeWidth={2.2} />
          <rect x={222} y={22} width={514} height={24} rx={12} fill="#ffffff" stroke="#cbd5e1" strokeWidth={1.2} />
          <circle cx={237} cy={34} r={4.2} fill="none" stroke="#64748b" strokeWidth={1.3} />
          <line x1={240} y1={37} x2={244} y2={41} stroke="#64748b" strokeWidth={1.3} />
          <text x={252} y={37.5} fill="#0f172a" fontSize="9" fontWeight="800">XH-KH-161226/1</text>
          <rect x={636} y={26} width={92} height={16} rx={8} fill="#d1fae5" />
          <text x={682} y={36.8} textAnchor="middle" fill="#065f46" fontSize="7" fontWeight="900">✓ 100% EUDR</text>

          <g transform={`translate(${(1 - stage2T) * -10}, 0)`}>
            <rect x={222} y={54} width={142} height={114} rx={9} fill="#ffffff" stroke="#e2e8f0" strokeWidth={1.2} />
            <rect x={222} y={54} width={142} height={24} rx={9} fill="#ecfdf5" />
            <rect x={222} y={68} width={142} height={10} fill="#ecfdf5" />
            <text x={230} y={69.5} fill="#065f46" fontSize="8" fontWeight="900">XH-KH-161226/1</text>
            <text x={230} y={94} fill="#64748b" fontSize="7" fontWeight="700">Ngày xuất:</text>
            <text x={356} y={94} textAnchor="end" fill="#0f172a" fontSize="7.2" fontWeight="900">16/12/2026</text>
            <text x={230} y={110} fill="#64748b" fontSize="7" fontWeight="700">Loại:</text>
            <text x={356} y={110} textAnchor="end" fill="#0f172a" fontSize="7.2" fontWeight="900">CSR10</text>
            <text x={230} y={126} fill="#64748b" fontSize="7" fontWeight="700">Tổng bành:</text>
            <text x={356} y={126} textAnchor="end" fill="#059669" fontSize="8" fontWeight="900">3.456</text>
            <text x={230} y={142} fill="#64748b" fontSize="7" fontWeight="700">Lô / Xe:</text>
            <text x={356} y={142} textAnchor="end" fill="#0f172a" fontSize="7.2" fontWeight="900">24 lô · 4 xe</text>
            <text x={230} y={158} fill="#64748b" fontSize="6.6" fontWeight="700">434 lô vườn · 405 điểm GN</text>

            <rect x={222} y={175} width={142} height={48} rx={9} fill="#ffffff" stroke="#e2e8f0" strokeWidth={1.2} />
            <text x={230} y={190} fill="#0369a1" fontSize="7.2" fontWeight="900">Khách hàng</text>
            <text x={230} y={204} fill="#0f172a" fontSize="8" fontWeight="900">KUMHO TIRES</text>
            <text x={230} y={215} fill="#64748b" fontSize="6.2" fontWeight="600">My Phuoc 3 IP · Vietnam</text>

            <rect x={222} y={230} width={142} height={26} rx={8} fill="#059669" />
            <text x={293} y={246} textAnchor="middle" fill="#fff" fontSize="7.4" fontWeight="900">BẤM XEM HỒ SƠ EUDR</text>
          </g>
        </g>
      )}

      {/* Stage 3+: GIS Plantation Map (COMPLETELY HIDDEN before progress 0.44!) */}
      {stage3T > 0 && (
        <g opacity={stage3T} transform={`translate(0, ${(1 - stage3T) * 8})`}>
          <rect x={372} y={54} width={364} height={202} rx={10} fill="#eef2f6" stroke="#cbd5e1" strokeWidth={1.3} />
          <path d="M372 108 Q440 88 510 124 T690 96" fill="none" stroke="#cbd5e1" strokeWidth={1} strokeDasharray="3 3" />
          <path d="M372 178 Q460 156 540 198 T736 168" fill="none" stroke="#cbd5e1" strokeWidth={1} strokeDasharray="3 3" />
          <path d="M490 54 Q478 134 514 256" fill="none" stroke="#93c5fd" strokeWidth={4} opacity={0.55} />
          <path d="M372 140 Q480 128 736 154" fill="none" stroke="#ffffff" strokeWidth={2.2} />

          {/* Estate plot grid — E1 is at row=2, col=0 (FAR-LEFT OUTERMOST plot!) */}
          {plotGridColors.map((row, r) =>
            row.map((color, c) =>
              color ? (
                <rect
                  key={`${r}-${c}`}
                  x={386 + c * 18}
                  y={64 + r * 20}
                  width={16}
                  height={17.5}
                  rx={1.5}
                  fill={color}
                  stroke="#ffffff"
                  strokeWidth={0.5}
                  opacity={stage4T > 0 && !(r === 2 && c === 0) ? 0.56 : 0.94}
                />
              ) : null,
            ),
          )}

          {/* Compass & zoom tucked cleanly away from far-left E1 */}
          <g transform="translate(718, 72)">
            <circle cx={0} cy={0} r={8.5} fill="#ffffff" stroke="#cbd5e1" strokeWidth={1} />
            <polygon points="0,-6 2.5,2 0,0 -2.5,2" fill="#0f172a" />
            <text x={0} y={-9.5} textAnchor="middle" fill="#334155" fontSize="5.8" fontWeight="900">N</text>
          </g>
          <rect x={380} y={224} width={58} height={12} rx={3} fill="#ffffff" opacity={0.92} />
          <line x1={386} y1={232} x2={414} y2={232} stroke="#0f172a" strokeWidth={1.6} />
          <line x1={386} y1={229.5} x2={386} y2={232} stroke="#0f172a" strokeWidth={1.3} />
          <line x1={414} y1={229.5} x2={414} y2={232} stroke="#0f172a" strokeWidth={1.3} />
          <text x={418} y={233.5} fill="#334155" fontSize="5.6" fontWeight="800">500 m</text>

          {/* Stage 4: Highlight FAR-LEFT E1 plot + callout + 22.png detail card (HIDDEN before progress 0.68!) */}
          {stage4T > 0 && (
            <g opacity={stage4T}>
              <rect
                x={383}
                y={101}
                width={22}
                height={23}
                rx={3}
                fill="#fbbf24"
                fillOpacity={0.42}
                stroke="#0f172a"
                strokeWidth={2.2}
              />
              <circle cx={394} cy={112.5} r={14 + Math.sin(progress * Math.PI * 10) * 2.5} fill="none" stroke="#dc2626" strokeWidth={1.5} opacity={0.78} />
              <text x={394} y={115.5} textAnchor="middle" fill="#0f172a" fontSize="7.4" fontWeight="900">E1</text>
              <line x1={405} y1={112.5} x2={556} y2={88} stroke="#0f172a" strokeWidth={1.4} strokeDasharray="3 2" />

              <g transform={`translate(${(1 - stage4T) * 14}, 0)`}>
                <rect x={556} y={60} width={174} height={190} rx={11} fill="#ffffff" stroke="#cbd5e1" strokeWidth={1.5} />
                <text x={568} y={76} fill="#0f172a" fontSize="11.5" fontWeight="900">E1</text>
                <text x={568} y={87.5} fill="#64748b" fontSize="7" fontFamily="ui-monospace, SFMono-Regular, monospace" fontWeight="700">
                  5.14PH.01.09.010
                </text>
                <line x1={564} y1={93} x2={722} y2={93} stroke="#e2e8f0" strokeWidth={1} />
                {[
                  { label: "ĐỘI", val: "Đội 1", label2: "ĐỘI NHỎ", val2: "1", y: 98 },
                  { label: "NÔNG TRƯỜNG", val: "NT 1", label2: "GIỐNG", val2: "RRIV 4", y: 128 },
                  { label: "DIỆN TÍCH", val: "17.80 ha", label2: "NĂM TRỒNG", val2: "2009", y: 158 },
                  { label: "NĂM MỞ CẠO", val: "2023", label2: "TUỔI CẠO", val2: "10 năm", y: 188 },
                ].map((row) => (
                  <g key={row.label}>
                    <rect x={564} y={row.y} width={76} height={25} rx={5} fill="#f8fafc" stroke="#e2e8f0" strokeWidth={0.8} />
                    <text x={570} y={row.y + 9} fill="#94a3b8" fontSize="5.4" fontWeight="800">{row.label}</text>
                    <text x={570} y={row.y + 19.5} fill="#0f172a" fontSize="7.8" fontWeight="900">{row.val}</text>
                    <rect x={645} y={row.y} width={77} height={25} rx={5} fill="#f8fafc" stroke="#e2e8f0" strokeWidth={0.8} />
                    <text x={651} y={row.y + 9} fill="#94a3b8" fontSize="5.4" fontWeight="800">{row.label2}</text>
                    <text x={651} y={row.y + 19.5} fill="#0f172a" fontSize="7.8" fontWeight="900">{row.val2}</text>
                  </g>
                ))}
                <rect x={564} y={218} width={158} height={24} rx={5} fill="#ecfdf5" stroke="#a7f3d0" strokeWidth={0.9} />
                <text x={572} y={228} fill="#047857" fontSize="5.6" fontWeight="800">TỔNG CÂY KK</text>
                <text x={572} y={238} fill="#064e3b" fontSize="8.2" fontWeight="900">8.444</text>
                <text x={715} y={234} textAnchor="end" fill="#059669" fontSize="6.8" fontWeight="900">✓ EUDR</text>
              </g>
            </g>
          )}
        </g>
      )}
    </svg>
  )
}

// ─── EUDR Demo Modal ───────────────────────────────────────────────────────────

function EudrDemoModal({ lang, onClose }: { lang: Lang; onClose: () => void }) {
  const ui = PRODUCTION_ANIM_UI
  const [sample, setSample] = useState<SampleKey>("csr10")
  const info = SAMPLE_LOTS[sample]

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-6" onClick={onClose}>
      <div className="relative max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-white shadow-2xl border border-emerald-200" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 rounded-t-3xl bg-gradient-to-r from-[#1c3a32] via-[#264c43] to-[#059669] px-5 py-4 text-white">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-0.5 text-[10.5px] font-bold">
              <ShieldCheck size={12} /> {ui.eudrVerified[lang]}
            </div>
            <h3 className="mt-1.5 text-base font-extrabold leading-snug sm:text-lg">{ui.modalTitle[lang]}</h3>
            <p className="mt-0.5 text-[11px] text-emerald-100/85">{ui.modalSubtitle[lang]}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={ui.close[lang]} className="shrink-0 rounded-full bg-white/15 p-2 text-white hover:bg-white/25">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-4 p-4 sm:p-5">
          <div className="grid grid-cols-2 gap-2 rounded-2xl bg-slate-100 p-1.5">
            <button
              type="button"
              onClick={() => setSample("csr10")}
              className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-extrabold transition-all ${
                sample === "csr10" ? "bg-white text-amber-800 shadow-sm ring-1 ring-amber-200" : "text-slate-500 hover:text-slate-700"
              }`}
            >
              <Trees size={14} /> CSR10 · XH-KH-161226/1
            </button>
            <button
              type="button"
              onClick={() => setSample("csr3l")}
              className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-extrabold transition-all ${
                sample === "csr3l" ? "bg-white text-sky-800 shadow-sm ring-1 ring-sky-200" : "text-slate-500 hover:text-slate-700"
              }`}
            >
              <Droplets size={14} /> {ui.sampleLatex[lang]}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
            <div className="sm:col-span-3 overflow-hidden rounded-2xl border border-emerald-200 bg-[#064e3b] p-3">
              <svg viewBox="0 0 280 140" className="w-full h-36">
                <path d="M0 35 H280 M0 70 H280 M0 105 H280 M70 0 V140 M140 0 V140 M210 0 V140" stroke="#10b981" strokeWidth="0.6" opacity="0.28" />
                <polygon
                  points={sample === "csr10" ? "48,30 132,16 226,44 204,114 78,108" : "64,24 164,18 232,68 186,118 84,96"}
                  fill="#10b981"
                  fillOpacity="0.45"
                  stroke="#6ee7b7"
                  strokeWidth="2.5"
                />
                <circle cx={sample === "csr10" ? 132 : 164} cy={sample === "csr10" ? 16 : 18} r="7" fill="#fbbf24" opacity="0.7" />
                <circle cx={sample === "csr10" ? 132 : 164} cy={sample === "csr10" ? 16 : 18} r="4" fill="#fff" />
                <rect x="8" y="114" width="144" height="18" rx="5" fill="#022c22" opacity="0.9" />
                <text x="80" y="126" textAnchor="middle" fill="#a7f3d0" fontSize="9" fontWeight="700">{info.gps}</text>
              </svg>
              <div className="mt-1.5 flex items-center gap-1.5 text-[11px] font-bold text-emerald-100">
                <CheckCircle2 size={13} className="text-emerald-300 shrink-0" />
                <span>{ui.cutoffNote[lang]}</span>
              </div>
            </div>

            <div className="sm:col-span-2 flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400 font-semibold">{ui.labelLot[lang]}</span>
                  <span className={`rounded-md border px-2 py-0.5 font-mono font-extrabold ${info.badgeBg}`}>{info.lotCode}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400 font-semibold">{ui.labelGrade[lang]}</span>
                  <span className={`font-extrabold ${info.accent}`}>{info.grade}</span>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="text-slate-400 font-semibold shrink-0">{ui.labelSpec[lang]}</span>
                  <span className="text-right font-bold text-slate-700">{info.palletSpec}</span>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="text-slate-400 font-semibold shrink-0">{ui.labelPlot[lang]}</span>
                  <span className="text-right font-bold text-slate-700">{info.plot}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400 font-semibold">{ui.labelArea[lang]}</span>
                  <span className="font-bold text-emerald-700">{info.area}</span>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="text-slate-400 font-semibold shrink-0">{ui.labelLab[lang]}</span>
                  <span className="text-right font-bold text-emerald-700">{info.lab}</span>
                </div>
              </div>
              <div className="mt-3 flex items-center gap-1.5 rounded-xl bg-white p-2 border border-slate-200 text-[10.5px] font-bold text-slate-600">
                <MapPin size={13} className="text-emerald-600 shrink-0" />
                <span>{info.storageLabel}</span>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
            <div className="mb-2.5 flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
              <FlaskConical size={14} className="text-emerald-600" />
              <span>{ui.traceChainTitle[lang]}</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {info.steps.map((st, idx) => (
                <div key={idx} className="flex items-start gap-2.5 rounded-xl bg-slate-50 p-2.5 border border-slate-100">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-[10px] font-black text-white">{idx + 1}</span>
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-slate-800">{st[lang]}</div>
                    <div className="text-[11px] text-slate-500">{st.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between pt-1">
            <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-100">
              {ui.close[lang]}
            </button>
            <Link href="/dashboard/eudr/lookup" className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-extrabold text-white shadow-md transition-all hover:bg-emerald-700">
              <ExternalLink size={14} />
              <span>{ui.openErpLookup[lang]}</span>
              <ArrowRight size={14} />
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}

// ─── Main Exported Component ───────────────────────────────────────────────────

export function ProductionFlowAnimation({ lang }: { lang: Lang }) {
  const ui = PRODUCTION_ANIM_UI
  const [sceneIdx, setSceneIdx] = useState(0)
  const [playing, setPlaying] = useState(true)
  const [expanded, setExpanded] = useState(false)
  const [qrModalOpen, setQrModalOpen] = useState(false)

  const scene = PRODUCTION_ANIM_SCENES[sceneIdx]
  const progress = useSceneProgress(
    sceneIdx,
    scene.durationMs,
    playing && !qrModalOpen,
    () => setSceneIdx((prev) => (prev + 1) % PRODUCTION_ANIM_SCENES.length),
  )

  useEffect(() => {
    if (!expanded) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [expanded])

  const openQr = () => setQrModalOpen(true)
  const prevScene = () => setSceneIdx((p) => (p - 1 + PRODUCTION_ANIM_SCENES.length) % PRODUCTION_ANIM_SCENES.length)
  const nextScene = () => setSceneIdx((p) => (p + 1) % PRODUCTION_ANIM_SCENES.length)

  return (
    <>
      <div className="rounded-2xl bg-white/95 p-3 sm:p-4 shadow-xl ring-1 ring-black/10 backdrop-blur-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-xs font-black text-white shadow-xs">
              {scene.step}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 leading-tight">{scene.title[lang]}</h3>
                <div className="hidden md:flex items-center gap-1.5 text-[10px] font-bold">
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-amber-800">
                    <Leaf size={10} /> {ui.branchCupLump[lang]}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 text-sky-800">
                    <Droplets size={10} /> {ui.branchLatex[lang]}
                  </span>
                </div>
              </div>
              <p className="text-[11px] sm:text-xs font-medium text-slate-600 leading-snug">{scene.caption[lang]}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button type="button" onClick={openQr} className="inline-flex items-center gap-1 rounded-xl bg-emerald-50 px-2.5 py-1.5 text-xs font-extrabold text-emerald-700 ring-1 ring-emerald-200 transition-colors hover:bg-emerald-600 hover:text-white">
              <QrCode size={13} />
              <span>{ui.qrBtn[lang]}</span>
            </button>
            <button type="button" onClick={prevScene} aria-label="Prev" className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200">
              <ChevronLeft size={15} />
            </button>
            <button type="button" onClick={() => setPlaying((p) => !p)} aria-label={playing ? ui.pause[lang] : ui.play[lang]} className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-900 text-white hover:bg-slate-800">
              {playing ? <Pause size={13} /> : <Play size={13} />}
            </button>
            <button type="button" onClick={nextScene} aria-label="Next" className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200">
              <ChevronRight size={15} />
            </button>
            <button type="button" onClick={() => setExpanded(true)} aria-label={ui.expand[lang]} className="hidden sm:flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200">
              <Maximize2 size={13} />
            </button>
          </div>
        </div>

        <div className="relative aspect-[76/28] w-full overflow-hidden rounded-xl border border-slate-200/90 bg-slate-50">
          <SceneArtwork sceneIdx={sceneIdx} progress={progress} lang={lang} onOpenQr={openQr} />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-black/10">
            <div className="h-full bg-emerald-500 transition-none" style={{ width: `${Math.round(progress * 1000) / 10}%` }} />
          </div>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1 xl:grid xl:grid-cols-11 xl:overflow-visible xl:pb-0">
          {PRODUCTION_ANIM_SCENES.map((st, idx) => {
            const active = idx === sceneIdx
            const done = idx < sceneIdx
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => setSceneIdx(idx)}
                className={`flex shrink-0 items-center gap-1.5 rounded-xl border px-2 py-1.5 text-left transition-all xl:flex-col xl:items-start xl:gap-1 ${
                  active
                    ? "border-emerald-600 bg-emerald-600 text-white shadow-sm"
                    : done
                      ? "border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
                      : "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 hover:bg-white"
                }`}
              >
                <span
                  className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[10px] font-black ${
                    active ? "bg-white text-emerald-700" : done ? "bg-emerald-200/80 text-emerald-800" : "bg-slate-200 text-slate-600"
                  }`}
                >
                  {st.step}
                </span>
                <span className="whitespace-nowrap text-[10px] font-bold leading-tight xl:whitespace-normal xl:line-clamp-2">{st.title[lang]}</span>
              </button>
            )
          })}
        </div>
      </div>

      {expanded && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/85 p-3 backdrop-blur-sm sm:p-6" onClick={() => setExpanded(false)}>
          <div className="w-full max-w-6xl rounded-3xl bg-white p-4 shadow-2xl sm:p-6" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-xs font-black text-white">{scene.step}</span>
                <div className="min-w-0">
                  <div className="truncate text-base sm:text-lg font-extrabold text-slate-900">{scene.title[lang]}</div>
                  <div className="truncate text-xs sm:text-sm text-slate-500">{scene.caption[lang]}</div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button type="button" onClick={openQr} className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700">
                  <QrCode size={14} /> <span className="hidden sm:inline">{ui.qrBtn[lang]}</span>
                </button>
                <button type="button" onClick={prevScene} className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200">
                  <ChevronLeft size={16} />
                </button>
                <button type="button" onClick={() => setPlaying((p) => !p)} className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white hover:bg-slate-800">
                  {playing ? <Pause size={15} /> : <Play size={15} />}
                </button>
                <button type="button" onClick={nextScene} className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200">
                  <ChevronRight size={16} />
                </button>
                <button type="button" onClick={() => setExpanded(false)} className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200">
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="relative aspect-[76/28] w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-50">
              <SceneArtwork sceneIdx={sceneIdx} progress={progress} lang={lang} onOpenQr={openQr} />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-black/10">
                <div className="h-full bg-emerald-500 transition-none" style={{ width: `${Math.round(progress * 1000) / 10}%` }} />
              </div>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-1.5 sm:grid-cols-6 lg:grid-cols-11">
              {PRODUCTION_ANIM_SCENES.map((st, idx) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setSceneIdx(idx)}
                  className={`flex flex-col items-start gap-1 rounded-xl border px-2 py-1.5 text-left text-[10px] font-bold transition-all ${
                    idx === sceneIdx ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300"
                  }`}
                >
                  <span className={`flex h-5 w-5 items-center justify-center rounded-md text-[10px] font-black ${idx === sceneIdx ? "bg-white text-emerald-700" : "bg-slate-200 text-slate-600"}`}>
                    {st.step}
                  </span>
                  <span className="line-clamp-2 leading-tight">{st.title[lang]}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {qrModalOpen && <EudrDemoModal lang={lang} onClose={() => setQrModalOpen(false)} />}
    </>
  )
}
