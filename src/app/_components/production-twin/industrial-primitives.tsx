"use client"

import type { ReactNode } from "react"
import { lerp, pseudoRand } from "./types"

// ─── Shared Geometry & Palette Constants ───────────────────────────────────────
// Modern Industrial Digital Twin:
// Ivory/light-gray drafting floor, Rubber Forest Green (#2f5d52 / #1c3a32),
// Industrial Teal (#0f766e / #0d9488), Technical Steel/Slate, muted natural rubber tones.

export const FLOOR_Y = 304

export const RUBBER_PALETTE = [
  "#783f1c",
  "#8c4e24",
  "#9e5c2c",
  "#b06e35",
  "#bf8040",
  "#c9924d",
]

/** Mủ đông vừa thu hoạch: trắng kem, chưa sậm màu */
export const FRESH_PALETTE = ["#d9cda4", "#e6dcb9", "#efe7ca", "#f5efd8", "#faf6e6", "#e0d5ae"]

// ─── Shared SVG Defs (unique per line prefix) ──────────────────────────────────

export function FactoryDefs({ prefix }: { prefix: string }) {
  return (
    <defs>
      <pattern
        id={`${prefix}-grid`}
        width={32}
        height={32}
        patternUnits="userSpaceOnUse"
      >
        <path
          d="M 32 0 L 0 0 0 32"
          fill="none"
          stroke="#cfe9df"
          strokeWidth={0.6}
        />
        <circle cx={0} cy={0} r={0.8} fill="#b9ddcf" />
      </pattern>

      <linearGradient id={`${prefix}-floor`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#dff4fb" />
        <stop offset="55%" stopColor="#f2fbf6" />
        <stop offset="100%" stopColor="#dcf3e3" />
      </linearGradient>

      <linearGradient id={`${prefix}-steel`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#64748b" />
        <stop offset="50%" stopColor="#475569" />
        <stop offset="100%" stopColor="#334155" />
      </linearGradient>

      <linearGradient id={`${prefix}-steel-light`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#f8fafc" />
        <stop offset="45%" stopColor="#e2e8f0" />
        <stop offset="100%" stopColor="#cbd5e1" />
      </linearGradient>

      <linearGradient id={`${prefix}-inox`} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor="#cbd5e1" />
        <stop offset="28%" stopColor="#f8fafc" />
        <stop offset="55%" stopColor="#e2e8f0" />
        <stop offset="82%" stopColor="#f1f5f9" />
        <stop offset="100%" stopColor="#94a3b8" />
      </linearGradient>

      <linearGradient id={`${prefix}-teal-water`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#5eead4" stopOpacity={0.8} />
        <stop offset="35%" stopColor="#14b8a6" stopOpacity={0.88} />
        <stop offset="100%" stopColor="#0f766e" stopOpacity={0.94} />
      </linearGradient>

      <linearGradient id={`${prefix}-brand`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#3c7565" />
        <stop offset="100%" stopColor="#1c3a32" />
      </linearGradient>

      <linearGradient id={`${prefix}-oven-heat`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#b45309" stopOpacity={0.92} />
        <stop offset="55%" stopColor="#d97706" stopOpacity={0.82} />
        <stop offset="100%" stopColor="#7c2d12" stopOpacity={0.95} />
      </linearGradient>

      <linearGradient id={`${prefix}-latex-liq`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#ffffff" />
        <stop offset="65%" stopColor="#eef4f1" />
        <stop offset="100%" stopColor="#d8e3de" />
      </linearGradient>

      <marker
        id={`${prefix}-arrow`}
        viewBox="0 0 8 8"
        refX="6"
        refY="4"
        markerWidth="5.5"
        markerHeight="5.5"
        orient="auto-start-reverse"
      >
        <path d="M 1 1 L 7 4 L 1 7 z" fill="#0f766e" />
      </marker>

      <marker
        id={`${prefix}-arrow-cyan`}
        viewBox="0 0 8 8"
        refX="6"
        refY="4"
        markerWidth="5"
        markerHeight="5"
        orient="auto-start-reverse"
      >
        <path d="M 1 1 L 7 4 L 1 7 z" fill="#0284c7" />
      </marker>

      <filter id={`${prefix}-soft-shadow`} x="-10%" y="-10%" width="120%" height="130%">
        <feDropShadow dx="0" dy="3" stdDeviation="3" floodColor="#1c3a32" floodOpacity="0.08" />
      </filter>
    </defs>
  )
}

// ─── Architectural Floor Pad (Replaces Cartoon Asphalt Road) ───────────────────

export function StationFloorPad({
  x,
  width,
  stepLabel,
  zoneLabel,
  active,
  done,
  opacity = 1,
  onClick,
}: {
  x: number
  width: number
  stepLabel: string
  zoneLabel: string
  active: boolean
  done: boolean
  opacity?: number
  onClick: () => void
}) {
  const border = active ? "#0f766e" : done ? "#52907d" : "#cbd5e1"
  const slabFill = active ? "#e4f7ec" : "#e9f3ee"
  const topHighlight = active ? "#ffffff" : "#f6f9f7"

  return (
    <g
      onClick={active ? undefined : onClick}
      opacity={opacity}
      className="pointer-events-none"
      style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}
    >
      {active && (
        <rect
          x={x + 8}
          y={42}
          width={width - 16}
          height={FLOOR_Y - 38}
          rx={10}
          fill="#0f766e"
          opacity={0}
          stroke="#0f766e"
          strokeOpacity={0.18}
          strokeWidth={1}
        />
      )}

      <polygon
        points={`${x + 16},${FLOOR_Y} ${x + width - 16},${FLOOR_Y} ${x + width - 6},${FLOOR_Y + 10} ${x + 6},${FLOOR_Y + 10}`}
        fill={topHighlight}
        stroke={border}
        strokeWidth={active ? 1.5 : 1}
      />
      <rect
        x={x + 6}
        y={FLOOR_Y + 10}
        width={width - 12}
        height={18}
        rx={2}
        fill={slabFill}
        stroke={border}
        strokeWidth={active ? 1.4 : 0.9}
      />

      <rect
        x={x + 6}
        y={FLOOR_Y + 10}
        width={width - 12}
        height={3}
        fill={active ? "#0f766e" : done ? "#3c7565" : "#cbd5e1"}
      />

      <g transform={`translate(${x + 20}, ${FLOOR_Y + 21})`}>
        <rect
          x={0}
          y={-7}
          width={22}
          height={12}
          rx={3}
          fill={active ? "#1c3a32" : done ? "#2f5d52" : "#cbd5e1"}
        />
        <text
          x={11}
          y={2}
          textAnchor="middle"
          fill={active || done ? "#ffffff" : "#334155"}
          fontSize="7"
          fontWeight="800"
          fontFamily="ui-monospace, SFMono-Regular, monospace"
        >
          {stepLabel}
        </text>
        <text
          x={28}
          y={2}
          fill={active ? "#1c3a32" : "#64748b"}
          fontSize="7.2"
          fontWeight="700"
          letterSpacing="0.06em"
        >
          {zoneLabel}
        </text>
      </g>

    </g>
  )
}

// ─── Continuous Material Flow Schematic Rail (Bottom Reference Axis) ──────────

// ─── Inter-Station Transfer Pipe / Conveyor ───────────────────────────────────

export function TransferLink({
  x1,
  y1,
  x2,
  y2,
  flowTime,
  tone = "rubber",
  opacity = 1,
  arrowMarkerId,
}: {
  x1: number
  y1: number
  x2: number
  y2: number
  flowTime: number
  tone?: "rubber" | "latex" | "digital"
  opacity?: number
  arrowMarkerId?: string
}) {
  const strokeMain = tone === "latex" ? "#94a3b8" : tone === "digital" ? "#0d9488" : "#475569"
  const strokeFlow = tone === "latex" ? "#0d9488" : tone === "digital" ? "#14b8a6" : "#c48a3f"
  return (
    <g opacity={opacity} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
      <path
        d={`M${x1} ${y1} L${x2} ${y2}`}
        fill="none"
        stroke={strokeMain}
        strokeWidth={tone === "digital" ? 1.8 : 5}
        strokeLinecap="round"
        opacity={tone === "digital" ? 0.55 : 0.25}
      />
      <path
        d={`M${x1} ${y1} L${x2} ${y2}`}
        fill="none"
        stroke={strokeFlow}
        strokeWidth={tone === "digital" ? 1.5 : 2.2}
        strokeDasharray="6 10"
        strokeDashoffset={-(flowTime * 28)}
        strokeLinecap="round"
        markerEnd={arrowMarkerId ? `url(#${arrowMarkerId})` : undefined}
      />
    </g>
  )
}

// ─── Technical Equipment Callout Tag ──────────────────────────────────────────

export function EquipmentTag({
  x,
  y,
  label,
  sub,
  active = false,
  align = "middle",
  width,
}: {
  x: number
  y: number
  label: string
  sub?: string
  active?: boolean
  align?: "start" | "middle" | "end"
  width?: number
}) {
  const w = width ?? Math.max(58, label.length * 5.6 + 18)
  const h = sub ? 25 : 16
  const rx = align === "middle" ? x - w / 2 : align === "end" ? x - w : x

  return (
    <g transform={`translate(${rx}, ${y})`}>
      <rect
        x={0}
        y={0}
        width={w}
        height={h}
        rx={4}
        fill={active ? "#1c3a32" : "#ffffff"}
        stroke={active ? "#0f766e" : "#cbd5e1"}
        strokeWidth={active ? 1.2 : 0.9}
      />
      <text
        x={w / 2}
        y={sub ? 10.5 : 10.8}
        textAnchor="middle"
        fill={active ? "#ffffff" : "#1e293b"}
        fontSize="6.8"
        fontWeight="800"
        letterSpacing="0.04em"
      >
        {label}
      </text>
      {sub && (
        <text x={w / 2} y={20} textAnchor="middle" fill={active ? "#aed1c4" : "#64748b"} fontSize="5.8" fontWeight="600">
          {sub}
        </text>
      )}
    </g>
  )
}

// ─── Precision Mini QR Code ────────────────────────────────────────────────────

export function TechMiniQr({ x, y, size = 48 }: { x: number; y: number; size?: number }) {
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
      <rect x={-3} y={-3} width={size + 6} height={size + 6} rx={4} fill="#ffffff" stroke="#2f5d52" strokeWidth={1.1} />
      {pattern.map((row, r) =>
        row.split("").map((ch, c) =>
          ch === "1" ? (
            <rect
              key={`${r}-${c}`}
              x={c * cell}
              y={r * cell}
              width={cell - 0.35}
              height={cell - 0.35}
              rx={0.4}
              fill={(r < 3 && c < 3) || (r < 3 && c > 5) || (r > 5 && c < 3) ? "#0f766e" : "#1e293b"}
            />
          ) : null,
        ),
      )}
    </g>
  )
}

// ─── Realistic Architectural Rubber Tree (Tapping Groove + Latex Cup) ─────────

/** Thân sáng, tán nhiều lớp có nắng rọi; dùng chung cho cây đơn và <symbol> rừng cao su */
export function RubberTreeShape() {
  return (
    <>
      <path d="M-3.4 0 L-2.6 -36 Q-5.5 -46 -9 -52 L-6.8 -53.5 Q-2.8 -46 0 -38 Q3 -47 7.5 -53 L9.4 -51.4 Q4.8 -44 2.5 -36 L3.6 0 Z" fill="#a08468" stroke="#6b5340" strokeWidth={0.6} />
      <path d="M-2.6 0 L-1.9 -36 L-0.4 -36 L-0.7 0 Z" fill="#c9b096" opacity={0.8} />
      <line x1={-2.2} y1={-20} x2={2.4} y2={-15} stroke="#fffbe8" strokeWidth={1.2} />
      <rect x={1.4} y={-14} width={4.2} height={4} rx={1} fill="#ffffff" stroke="#64748b" strokeWidth={0.5} />
      <ellipse cx={-12} cy={-55} rx={14} ry={10.5} fill="#2e9e63" />
      <ellipse cx={12} cy={-56} rx={13.5} ry={10.5} fill="#37ab6d" />
      <ellipse cx={0} cy={-64} rx={17} ry={13} fill="#3fb877" />
      <ellipse cx={-9} cy={-66} rx={9} ry={6.5} fill="#63cd8f" />
      <ellipse cx={7} cy={-70} rx={8.5} ry={5.5} fill="#86dea6" />
      <ellipse cx={14} cy={-60} rx={6} ry={4} fill="#6fd498" opacity={0.85} />
      <ellipse cx={-3} cy={-73} rx={6} ry={3} fill="#c5f2cd" opacity={0.8} />
      <ellipse cx={-2} cy={-52} rx={12} ry={4} fill="#1f8451" opacity={0.45} />
    </>
  )
}

export function TechRubberTree({
  x,
  y = FLOOR_Y,
  scale = 1,
}: {
  x: number
  y?: number
  scale?: number
}) {
  return (
    <g transform={`translate(${x},${y}) scale(${scale})`}>
      <ellipse cx={0} cy={0} rx={12} ry={2.4} fill="#1c3a32" opacity={0.14} />
      <RubberTreeShape />
    </g>
  )
}

// ─── Realistic Corrugated Industrial Shed (Nhà đội / Bãi / Ngăn / Kho TP) ────

export function TechShed({
  x,
  y,
  w,
  h,
  label,
  sub,
  roofColor = "#1c3a32",
  wallTint = "#f1f5f3",
  active = false,
  showBackWall = true,
  hideSign = false,
}: {
  x: number
  y: number
  w: number
  h: number
  label?: string
  sub?: string
  roofColor?: string
  wallTint?: string
  active?: boolean
  showBackWall?: boolean
  hideSign?: boolean
}) {
  const roofH = 16
  const floorY = y + h
  return (
    <g>
      {showBackWall && (
        <rect x={x + 6} y={y + roofH} width={w - 12} height={h - roofH} fill={wallTint} opacity={0.72} />
      )}
      {/* Corrugated subtle vertical ribs on back wall */}
      {showBackWall &&
        Array.from({ length: Math.max(3, Math.floor((w - 20) / 18)) }).map((_, i) => (
          <line
            key={i}
            x1={x + 16 + i * 18}
            y1={y + roofH + 2}
            x2={x + 16 + i * 18}
            y2={floorY - 2}
            stroke="#cbd5e1"
            strokeWidth={0.7}
            opacity={0.55}
          />
        ))}
      {/* Structural steel truss rafters */}
      <line x1={x + 6} y1={y + roofH + 6} x2={x + w - 6} y2={y + roofH + 6} stroke="#64748b" strokeWidth={1.6} />
      <path
        d={`M${x + 10} ${y + roofH + 6} L${x + w * 0.25} ${y + roofH} L${x + w * 0.5} ${y + roofH + 6} L${x + w * 0.75} ${y + roofH} L${x + w - 10} ${y + roofH + 6}`}
        fill="none"
        stroke="#475569"
        strokeWidth={1}
        opacity={0.7}
      />
      {/* Left & Right Steel I-Beam Columns */}
      <rect x={x + 3} y={y + roofH} width={6} height={h - roofH} fill="#475569" stroke="#1e293b" strokeWidth={0.7} />
      <rect x={x + w - 9} y={y + roofH} width={6} height={h - roofH} fill="#475569" stroke="#1e293b" strokeWidth={0.7} />
      {/* Base concrete curb */}
      <rect x={x} y={floorY - 4} width={w} height={4} fill="#94a3b8" stroke="#475569" strokeWidth={0.6} />
      {/* Sloped corrugated roof fascia */}
      <polygon
        points={`${x - 6},${y + roofH} ${x + 8},${y} ${x + w - 8},${y} ${x + w + 6},${y + roofH}`}
        fill={roofColor}
        stroke="#0f172a"
        strokeWidth={1}
      />
      <rect x={x - 6} y={y + roofH - 3.5} width={w + 12} height={3.5} fill="#0f766e" opacity={active ? 1 : 0.65} />
      {/* Corrugation highlight lines */}
      {Array.from({ length: Math.max(4, Math.floor(w / 14)) }).map((_, i) => (
        <line
          key={i}
          x1={x + 6 + i * 14}
          y1={y + 1.5}
          x2={x + 2 + i * 14}
          y2={y + roofH - 4}
          stroke="#ffffff"
          strokeWidth={0.6}
          opacity={0.18}
        />
      ))}
      {!hideSign && label && (
        <EquipmentTag x={x + w / 2} y={y - (sub ? 27 : 18)} label={label} sub={sub} active={active} width={Math.min(w + 10, Math.max(68, label.length * 5.8 + 18))} />
      )}
    </g>
  )
}

// ─── Micro KPI Floating Telemetry Callout (Màn nhấn A) ────────────────────────

export function TechKpiChip({
  x,
  y,
  value,
  label,
  tone = "teal",
  width,
}: {
  x: number
  y: number
  value: string
  label?: string
  tone?: "teal" | "red" | "amber"
  width?: number
}) {
  const bg = tone === "red" ? "#fef2f2" : tone === "amber" ? "#fffbeb" : "#eef6f3"
  const bd = tone === "red" ? "#ef4444" : tone === "amber" ? "#d97706" : "#0f766e"
  const dot = tone === "red" ? "#dc2626" : tone === "amber" ? "#d97706" : "#0d9488"
  const fg = tone === "red" ? "#991b1b" : tone === "amber" ? "#92400e" : "#1c3a32"
  const w = width ?? Math.max(76, value.length * 5.8 + (label ? label.length * 4.2 + 12 : 24))
  return (
    <g transform={`translate(${x}, ${y})`}>
      <rect x={0} y={0} width={w} height={label ? 28 : 19} rx={6} fill={bg} stroke={bd} strokeWidth={1.1} />
      <circle cx={9} cy={label ? 10 : 9.5} r={2.8} fill={dot} />
      <text x={16} y={label ? 13 : 12.6} fill={fg} fontSize="7.4" fontWeight="800" fontFamily="ui-monospace, SFMono-Regular, monospace">
        {value}
      </text>
      {label && (
        <text x={16} y={22.5} fill="#475569" fontSize="5.4" fontWeight="700">
          {label}
        </text>
      )}
    </g>
  )
}

// ─── Clear PE Wrapped Natural Brown Rubber Bale (CSR10 visible inside) ────────

export function TechPeBale({
  x,
  y,
  width = 28,
  height = 18,
  rotateDeg = 0,
  label = "CSR10",
}: {
  x: number
  y: number
  width?: number
  height?: number
  rotateDeg?: number
  label?: string
}) {
  return (
    <g transform={`translate(${x},${y}) rotate(${rotateDeg} ${width / 2} ${height / 2})`}>
      {/* Natural brown rubber core */}
      <rect x={1.5} y={1.5} width={width - 3} height={height - 3} rx={2} fill="#8c4e24" stroke="#5c2b0c" strokeWidth={0.8} />
      {/* Mini white CSR10 spec label visible inside film */}
      <rect x={width * 0.2} y={height * 0.28} width={width * 0.6} height={height * 0.44} rx={1} fill="#ffffff" opacity={0.9} />
      <text x={width / 2} y={height * 0.62} textAnchor="middle" fill="#1c3a32" fontSize={Math.max(3.8, height * 0.26)} fontWeight="800">
        {label}
      </text>
      {/* Translucent clear PE film wrapper + glossy sheen */}
      <rect x={0} y={0} width={width} height={height} rx={2.5} fill="#e0f2fe" fillOpacity={0.28} stroke="#64748b" strokeWidth={0.9} />
      <line x1={3} y1={2} x2={width * 0.42} y2={height - 2} stroke="#ffffff" strokeWidth={1.3} opacity={0.55} />
    </g>
  )
}

// ─── Realistic Round Steel Mesh Basket (Sọt sắt — filled or empty!) ───────────

export function TechSteelBasket({
  x,
  y,
  scale = 1,
  filled = true,
  rotateDeg = 0,
}: {
  x: number
  y: number
  scale?: number
  filled?: boolean
  rotateDeg?: number
}) {
  return (
    <g transform={`translate(${x},${y}) rotate(${rotateDeg} 16 20) scale(${scale})`}>
      {filled && (
        <>
          <ellipse cx={16} cy={8} rx={13} ry={5} fill="#8c4e24" />
          {[
            { cx: 9, cy: 7, r: 3.4, f: "#c9924d" },
            { cx: 16, cy: 5, r: 3.8, f: "#e5c179" },
            { cx: 23, cy: 7, r: 3.3, f: "#bf8040" },
            { cx: 12, cy: 9, r: 3.2, f: "#b06e35" },
            { cx: 20, cy: 9, r: 3.4, f: "#f1e3c4" },
          ].map((c, i) => (
            <circle key={i} cx={c.cx} cy={c.cy} r={c.r} fill={c.f} stroke="#5c2b0c" strokeWidth={0.4} />
          ))}
        </>
      )}
      <rect x={3} y={9} width={26} height={24} fill={filled ? "#64748b" : "#cbd5e1"} opacity={filled ? 0.28 : 0.14} />
      {filled &&
        [
          { cx: 8, cy: 15, r: 3.2, f: "#b06e35" },
          { cx: 16, cy: 16, r: 3.5, f: "#d9b06c" },
          { cx: 23, cy: 15, r: 3.3, f: "#9e5c2c" },
          { cx: 10, cy: 23, r: 3.4, f: "#e5c179" },
          { cx: 18, cy: 24, r: 3.6, f: "#8c4e24" },
          { cx: 24, cy: 23, r: 3.1, f: "#bf8040" },
          { cx: 13, cy: 29, r: 3.2, f: "#c9924d" },
          { cx: 21, cy: 29, r: 3.1, f: "#a1622b" },
        ].map((c, i) => (
          <circle key={`b-${i}`} cx={c.cx} cy={c.cy} r={c.r} fill={c.f} opacity={0.85} />
        ))}
      {[14, 20, 26, 32].map((ry) => (
        <line key={ry} x1={3} y1={ry} x2={29} y2={ry} stroke="#334155" strokeWidth={1.1} />
      ))}
      {[5, 9, 13, 19, 23, 27].map((rx) => (
        <line key={rx} x1={rx} y1={9} x2={rx} y2={33} stroke="#1e293b" strokeWidth={0.9} />
      ))}
      <ellipse cx={16} cy={33} rx={13} ry={2.8} fill="none" stroke="#1e293b" strokeWidth={1.3} />
      <line x1={3} y1={9} x2={3} y2={33} stroke="#1e293b" strokeWidth={1.5} />
      <line x1={29} y1={9} x2={29} y2={33} stroke="#1e293b" strokeWidth={1.5} />
      <ellipse cx={16} cy={9} rx={13} ry={3.2} fill="none" stroke="#1e293b" strokeWidth={1.6} />
    </g>
  )
}

// ─── Spoked Technical Wheel & Rotating Precision Gears ────────────────────────

export function TechWheel({
  cx,
  cy,
  r,
  angle,
  rim = "#cbd5e1",
}: {
  cx: number
  cy: number
  r: number
  angle: number
  rim?: string
}) {
  return (
    <g transform={`rotate(${angle} ${cx} ${cy})`}>
      <circle cx={cx} cy={cy} r={r} fill="#1e293b" stroke="#0f172a" strokeWidth={1.2} />
      <circle cx={cx} cy={cy} r={r * 0.56} fill={rim} stroke="#475569" strokeWidth={0.9} />
      <line x1={cx - r * 0.45} y1={cy} x2={cx + r * 0.45} y2={cy} stroke="#334155" strokeWidth={1} />
      <line x1={cx} y1={cy - r * 0.45} x2={cx} y2={cy + r * 0.45} stroke="#334155" strokeWidth={1} />
      <circle cx={cx} cy={cy} r={Math.max(1.5, r * 0.2)} fill="#1c3a32" />
    </g>
  )
}

export function TechToothedRoller({
  cx,
  cy,
  r,
  angle,
  teeth = 14,
  color = "#94a3b8",
}: {
  cx: number
  cy: number
  r: number
  angle: number
  teeth?: number
  color?: string
}) {
  const tw = Math.max(2, ((r * 2 * Math.PI) / teeth) * 0.42)
  const th = Math.max(2.2, r * 0.18)
  return (
    <g transform={`rotate(${angle} ${cx} ${cy})`}>
      {Array.from({ length: teeth }).map((_, i) => (
        <rect
          key={i}
          x={cx - tw / 2}
          y={cy - r - th + 1}
          width={tw}
          height={th}
          rx={0.4}
          fill="#334155"
          transform={`rotate(${(i * 360) / teeth} ${cx} ${cy})`}
        />
      ))}
      <circle cx={cx} cy={cy} r={r} fill={color} stroke="#1e293b" strokeWidth={1.2} />
      <circle cx={cx} cy={cy} r={r * 0.44} fill="#f1f5f9" stroke="#334155" strokeWidth={0.9} />
      <line x1={cx - r * 0.34} y1={cy} x2={cx + r * 0.34} y2={cy} stroke="#475569" strokeWidth={0.9} />
      <circle cx={cx} cy={cy} r={Math.max(1.5, r * 0.16)} fill="#1e293b" />
    </g>
  )
}

export function TechTigerRotor({
  cx,
  cy,
  r = 12,
  angle,
  flip = false,
}: {
  cx: number
  cy: number
  r?: number
  angle: number
  flip?: boolean
}) {
  const dir = flip ? -1 : 1
  return (
    <g transform={`rotate(${angle} ${cx} ${cy})`}>
      {Array.from({ length: 10 }).map((_, i) => (
        <path
          key={i}
          d={`M${cx - 2.6 * dir} ${cy - r + 1.2} Q${cx + 1.2 * dir} ${cy - r - 5} ${cx + 4.5 * dir} ${cy - r - 4} Q${cx + 2.4 * dir} ${cy - r - 0.6} ${cx + 2.4 * dir} ${cy - r + 1.2} Z`}
          fill="#1e293b"
          transform={`rotate(${(i * 360) / 10} ${cx} ${cy})`}
        />
      ))}
      <circle cx={cx} cy={cy} r={r} fill="#cbd5e1" stroke="#1e293b" strokeWidth={1.3} />
      <circle cx={cx} cy={cy} r={r * 0.45} fill="#f8fafc" stroke="#334155" strokeWidth={1} />
      <circle cx={cx} cy={cy} r={2} fill="#0f766e" />
    </g>
  )
}

// ─── Semi-3D Technical Vehicles (Realistic, No Cartoon People) ───────────────

/** Cùng dáng với xe 15B ở cảnh ngoài vườn (harvest-scenes.mjs): vẽ theo khổ 760, thu về ~104 đơn vị */
const TRUCK_K = 0.137
const TARP_TOP = (x: number) => -296 - 44 * Math.pow(Math.sin(Math.PI * Math.max(0, Math.min(1, (x + 8) / 538))), 0.7)

/** Bạt phủ thùng: 1 = kín, giảm dần = cuốn về phía cabin */
function TruckTarp({ cover }: { cover: number }) {
  if (cover <= 0.002) return null
  const x0 = lerp(532, -8, cover)
  const xs = Array.from({ length: 21 }, (_, i) => lerp(x0, 530, i / 20))
  const line = (fn: (x: number) => number, rev = false) => (rev ? [...xs].reverse() : xs).map((x) => `${x.toFixed(1)} ${fn(x).toFixed(1)}`).join("L")
  const low = (x: number) => -222 + 4 * Math.sin(x * 0.075)
  const rolled = 1 - cover
  const r = 12 + 24 * Math.sqrt(rolled)
  const folds = Array.from({ length: 7 }, (_, i) => i * 86 + 5).filter((v) => v > x0 + 6 && v < 526)
  return (
    <g>
      {cover > 0.02 && (
        <>
          <path d={`M${line(TARP_TOP)}L${line(low, true)}Z`} fill="#2f74b8" stroke="#1b4a7c" strokeWidth={5} strokeLinejoin="round" />
          <path d={`M${line((x) => TARP_TOP(x) + 5)}L${line((x) => TARP_TOP(x) + 22, true)}Z`} fill="#7fb4e6" opacity={0.55} />
          <path d={folds.map((v) => `M${v} ${TARP_TOP(v) + 4}V${low(v) - 3}`).join("")} stroke="#235d98" strokeWidth={5} opacity={0.6} />
          <path d={folds.filter((v) => v !== 177 && v !== 263).map((v) => `M${v + 12} ${low(v) - 4}L${v + 34} -154L${v + 56} ${low(v + 56) - 4}`).join("")} fill="none" stroke="#f1e6c8" strokeWidth={4} />
        </>
      )}
      {cover < 0.998 && (
        <g transform={`translate(${Math.min(x0, 500).toFixed(1)} ${(TARP_TOP(Math.min(x0, 500)) + 14).toFixed(1)})`}>
          <circle r={r} fill="#245f9c" stroke="#17406b" strokeWidth={5} />
          <circle r={r * 0.62} fill="none" stroke="#5f9bd4" strokeWidth={4} />
          <circle r={r * 0.28} fill="#5f9bd4" />
          <path d={`M0 0L${(Math.cos(rolled * 26) * r).toFixed(1)} ${(Math.sin(rolled * 26) * r).toFixed(1)}`} stroke="#cfe4f7" strokeWidth={4} />
        </g>
      )}
    </g>
  )
}

export function TechDumpTruck({
  x,
  y = FLOOR_Y - 58,
  tipDeg = 0,
  loadLevel = 1,
  wheelAngle = 0,
  plate,
  rotateDeg = 0,
  scale = 1,
  fresh = false,
  tarp = 0,
}: {
  x: number
  y?: number
  tipDeg?: number
  loadLevel?: number
  wheelAngle?: number
  plate: string
  rotateDeg?: number
  scale?: number
  fresh?: boolean
  /** 0 = không bạt, 1 = trùm kín thùng */
  tarp?: number
}) {
  const load = Math.max(0, Math.min(1, loadLevel))
  const gateOpen = tipDeg > 4 ? Math.min(28, (tipDeg - 4) * 1.1) : 0
  const rad = (tipDeg * Math.PI) / 180
  const hx = 400 * Math.cos(rad)
  const hy = -128 - 400 * Math.sin(rad)
  const palette = fresh ? FRESH_PALETTE : RUBBER_PALETTE
  return (
    <g transform={`translate(${x},${y}) rotate(${rotateDeg} 48 50) scale(${scale}) translate(0 58) scale(${TRUCK_K})`}>
      <ellipse cx={380} cy={2} rx={390} ry={16} fill="#1c3a32" opacity={0.16} />
      <rect x={10} y={-112} width={730} height={26} rx={4} fill="#2a302e" />
      {tipDeg > 0.8 && (
        <>
          <line x1={360} y1={-96} x2={lerp(360, hx, 0.58)} y2={lerp(-96, hy, 0.58)} stroke="#64748b" strokeWidth={30} strokeLinecap="round" />
          <line x1={360} y1={-96} x2={hx} y2={hy} stroke="#cbd5e1" strokeWidth={18} strokeLinecap="round" />
        </>
      )}
      <g transform={`rotate(${-tipDeg} 0 -116)`}>
        {load > 0.02 && (
          <g transform={`translate(${(1 - load) * -60} ${(1 - load) * 150})`}>
            <path d="M10 -250Q90 -300 180 -300T360 -306T516 -252V-170H10Z" fill={fresh ? "#e6dcb9" : "#8c4e24"} />
            {Array.from({ length: 22 }, (_, i) => (
              <ellipse key={i} cx={28 + (i % 11) * 47} cy={-264 - Math.sin(((i % 11) / 10) * Math.PI) * 32 + (i > 10 ? 20 : 0)} rx={30} ry={20} fill={palette[i % palette.length]} stroke={fresh ? "#c9bd90" : "#5b2f13"} strokeWidth={3} />
            ))}
          </g>
        )}
        <path d="M0 -152H524V-112H0Z" fill="#103f31" />
        <rect x={0} y={-268} width={524} height={122} rx={5} fill="#23805f" stroke="#0d3a2d" strokeWidth={4} />
        {[-240, -208, -176].map((v) => <rect key={v} x={6} y={v} width={512} height={14} rx={3} fill="#c59a63" />)}
        <path d={Array.from({ length: 7 }, (_, i) => `M${i * 86 + 5} -272V-140`).join("")} stroke="#0d3a2d" strokeWidth={11} />
        <rect x={204} y={-210} width={116} height={54} rx={7} fill="#ffffff" />
        <text x={262} y={-169} textAnchor="middle" fontSize={44} fontWeight={800} fill="#11332a">{plate}</text>
        <TruckTarp cover={tarp} />
        <rect x={-10} y={-268} width={18} height={150} rx={5} fill="#0d3a2d" transform={`rotate(${gateOpen} 0 -266)`} />
      </g>
      <path d="M540 -112V-300Q540 -318 560 -318H668Q690 -318 700 -296L738 -196Q760 -190 760 -170V-112Z" fill="#f8fafc" stroke="#7f918c" strokeWidth={6} />
      <path d="M612 -296H662Q676 -296 682 -282L712 -200H612Z" fill="#a9dbe8" stroke="#4f6b72" strokeWidth={5} />
      <path d="M626 -288H652L628 -206H616Z" fill="#ffffff" opacity={0.45} />
      <rect x={556} y={-292} width={42} height={88} rx={5} fill="#a9dbe8" stroke="#4f6b72" strokeWidth={5} />
      <path d="M604 -310V-120" stroke="#a7b5b1" strokeWidth={4} />
      <rect x={728} y={-168} width={30} height={24} rx={5} fill="#fff2a8" stroke="#a98b2c" strokeWidth={3} />
      <rect x={700} y={-122} width={66} height={20} rx={5} fill="#3a4441" />
      {[112, 236, 640].map((cx) => (
        <g key={cx} transform={`translate(${cx} -58)`}>
          <circle r={58} fill="#1b1e1e" />
          <circle r={33} fill="#c9d2cf" />
          <circle r={28} fill="#7d8885" />
          <g transform={`rotate(${wheelAngle % 360})`}>
            {[0, 1, 2, 3, 4, 5].map((i) => <circle key={i} cx={Math.round(Math.cos(i * 1.047) * 18)} cy={Math.round(Math.sin(i * 1.047) * 18)} r={5} fill="#e9efed" />)}
          </g>
          <circle r={8} fill="#39403e" />
        </g>
      ))}
    </g>
  )
}

export function TechTankerTruck({
  x,
  y = FLOOR_Y - 58,
  wheelAngle = 0,
  plate = "15B",
}: {
  x: number
  y?: number
  wheelAngle?: number
  plate?: string
}) {
  return (
    <g transform={`translate(${x},${y})`}>
      <ellipse cx={50} cy={58} rx={48} ry={2.8} fill="#1c3a32" opacity={0.14} />
      <rect x={0} y={41} width={96} height={7} rx={1.5} fill="#1e293b" />
      <rect x={2} y={13} width={66} height={27} rx={13} fill="#e2e8f0" stroke="#334155" strokeWidth={1.4} />
      <rect x={10} y={16} width={50} height={6} rx={3} fill="#ffffff" opacity={0.85} />
      <rect x={12} y={31} width={46} height={4} rx={2} fill="#0f766e" opacity={0.7} />
      <rect x={28} y={9} width={14} height={5} rx={1.5} fill="#475569" />
      <rect x={2} y={31} width={4} height={8} fill="#0f766e" />
      <rect x={21} y={20} width={28} height={10} rx={2} fill="#ffffff" stroke="#cbd5e1" strokeWidth={0.8} />
      <text x={35} y={27.5} textAnchor="middle" fill="#1c3a32" fontSize="6.6" fontWeight="800" fontFamily="ui-monospace, monospace">
        {plate}
      </text>
      <path d="M71 10 H89 L97 25 V42 H71 Z" fill="#f8fafc" stroke="#334155" strokeWidth={1.3} />
      <path d="M71 10 H89 L93 17 H71 Z" fill="#0f766e" />
      <polygon points="75,18 88,18 93,28 75,28" fill="#0f766e" opacity={0.28} stroke="#334155" strokeWidth={0.9} />
      <TechWheel cx={18} cy={50} r={8} angle={wheelAngle} />
      <TechWheel cx={36} cy={50} r={8} angle={wheelAngle} />
      <TechWheel cx={80} cy={50} r={8} angle={wheelAngle} />
    </g>
  )
}

export function TechTractorContainer({
  x,
  floorY = FLOOR_Y,
  label = "XH-KH-161226/1",
  sub = "KUMHO TIRES · CSR10 · EUDR",
  doorOpen = false,
  hasPalletInside = false,
  wheelAngle = 0,
}: {
  x: number
  floorY?: number
  label?: string
  sub?: string
  doorOpen?: boolean
  hasPalletInside?: boolean
  wheelAngle?: number
}) {
  const y = floorY - 118
  return (
    <g transform={`translate(${x},${y})`}>
      <ellipse cx={126} cy={118} rx={124} ry={3.2} fill="#1c3a32" opacity={0.14} />

      {/* Rear container door open / closed */}
      {doorOpen ? (
        <g>
          <rect x={-12} y={14} width={12} height={74} rx={1} fill="#1c3a32" stroke="#0f172a" strokeWidth={1} />
          <rect x={2} y={16} width={28} height={70} fill="#0f172a" opacity={0.85} />
          {hasPalletInside && (
            <rect x={4} y={44} width={22} height={38} rx={2} fill="#b06e35" stroke="#e2e8f0" strokeWidth={1} />
          )}
        </g>
      ) : (
        <rect x={-2} y={14} width={4} height={74} fill="#0f172a" />
      )}

      {/* Corrugated 40ft container */}
      <rect x={0} y={14} width={174} height={74} rx={2} fill="#2f5d52" stroke="#1c3a32" strokeWidth={1.5} />
      {Array.from({ length: 12 }).map((_, i) => (
        <line key={i} x1={12 + i * 13} y1={16} x2={12 + i * 13} y2={86} stroke="#1c3a32" strokeWidth={1.3} opacity={0.45} />
      ))}
      <rect x={20} y={32} width={136} height={36} rx={4} fill="#122620" opacity={0.92} />
      <text x={88} y={48} textAnchor="middle" fill="#ffffff" fontSize="8.6" fontWeight="800" fontFamily="ui-monospace, monospace">
        {label}
      </text>
      <text x={88} y={61} textAnchor="middle" fill="#5eead4" fontSize="6.1" fontWeight="700">
        {sub}
      </text>

      {/* Trailer chassis & fifth-wheel hitch */}
      <rect x={-2} y={88} width={196} height={10} rx={1.5} fill="#334155" stroke="#0f172a" strokeWidth={0.9} />
      <rect x={174} y={84} width={20} height={6} fill="#1e293b" />

      {/* Realistic Semi-Truck Tractor Cab (đầu kéo) */}
      <g transform="translate(182, 0)">
        {/* Exhaust stack */}
        <rect x={-3} y={16} width={4} height={68} rx={1.5} fill="#64748b" stroke="#334155" strokeWidth={0.8} />
        {/* Fuel tank */}
        <rect x={2} y={84} width={24} height={12} rx={3} fill="#94a3b8" stroke="#334155" strokeWidth={0.9} />
        {/* Cab body */}
        <path d="M2 24 H36 L44 40 L58 50 V94 H2 Z" fill="#f8fafc" stroke="#334155" strokeWidth={1.4} />
        {/* Roof fairing spoiler */}
        <path d="M2 24 Q14 10 34 24 Z" fill="#1c3a32" stroke="#0f172a" strokeWidth={1} />
        {/* Brand door stripe */}
        <rect x={2} y={62} width={56} height={8} fill="#0f766e" />
        {/* Tinted windshield & side window */}
        <polygon points="18,32 34,32 41,46 18,46" fill="#0f766e" opacity={0.34} stroke="#334155" strokeWidth={0.9} />
        <rect x={6} y={32} width={9} height={14} rx={1.5} fill="#0f766e" opacity={0.28} stroke="#334155" strokeWidth={0.8} />
        {/* Front grille & headlights */}
        <rect x={54} y={54} width={4.5} height={24} rx={1} fill="#334155" />
        <rect x={54} y={80} width={5} height={6} rx={1} fill="#fef08a" stroke="#ca8a04" strokeWidth={0.6} />
        <rect x={50} y={88} width={11} height={8} rx={1.5} fill="#1e293b" />
        {/* Side mirror */}
        <rect x={42} y={34} width={2.8} height={10} rx={0.8} fill="#1e293b" />
      </g>

      {/* Rear trailer tandem wheels + tractor drive + steer wheels */}
      <TechWheel cx={26} cy={104} r={12} angle={wheelAngle} />
      <TechWheel cx={56} cy={104} r={12} angle={wheelAngle} />
      <TechWheel cx={178} cy={104} r={12} angle={wheelAngle} />
      <TechWheel cx={224} cy={104} r={12} angle={wheelAngle} />
    </g>
  )
}

export function TechWheelLoader({
  x,
  y = FLOOR_Y - 62,
  boomDeg = -14,
  bucketDeg = 0,
  hasLoad = true,
  wheelAngle = 0,
}: {
  x: number
  y?: number
  boomDeg?: number
  bucketDeg?: number
  hasLoad?: boolean
  wheelAngle?: number
}) {
  // Authentic CASE 570SV Orange-Black Backhoe Loader (Page 4 reference photo!)
  return (
    <g transform={`translate(${x},${y})`}>
      <ellipse cx={50} cy={62} rx={48} ry={3} fill="#1c3a32" opacity={0.14} />

      {/* Rear folded backhoe stabilizer leg */}
      <path d="M16 44 L8 60 L20 60" fill="none" stroke="#1e293b" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />

      {/* Folded rear orange backhoe arm + black excavator bucket (left rear!) */}
      <path d="M22 36 L6 -4 Q2 -10 -4 -4 L-12 24" fill="none" stroke="#ea580c" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M22 36 L6 -4 Q2 -10 -4 -4 L-12 24" fill="none" stroke="#9a3412" strokeWidth={1.2} strokeLinecap="round" strokeLinejoin="round" />
      <line x1={16} y1={22} x2={4} y2={0} stroke="#1e293b" strokeWidth={2.4} />
      <path d="M-16 20 L-5 22 L-4 32 L-15 34 Q-22 28 -16 20 Z" fill="#1e293b" stroke="#0f172a" strokeWidth={1} />
      <text x={3} y={14} textAnchor="middle" fill="#ffffff" fontSize="3.4" fontWeight="800" transform="rotate(-70 3 14)">CASE</text>

      {/* Main black lower chassis */}
      <rect x={18} y={36} width={52} height={11} rx={2} fill="#1e293b" />

      {/* Front CASE orange-amber tapered engine hood (570SV) */}
      <path d="M46 22 H72 L77 32 V42 H46 Z" fill="#f97316" stroke="#9a3412" strokeWidth={1.2} />
      <rect x={72} y={28} width={4.5} height={12} rx={1} fill="#1e293b" />
      <text x={60} y={33} textAnchor="middle" fill="#1e293b" fontSize="4.2" fontWeight="800">570SV</text>
      {/* Exhaust pipe */}
      <rect x={54} y={8} width={2.8} height={14} rx={0.8} fill="#1e293b" />

      {/* Tall matte-black glazed ROPS Cabin */}
      <path d="M20 4 H47 L52 38 H18 Z" fill="#1e293b" stroke="#0f172a" strokeWidth={1.2} />
      <polygon points="24,8 43,8 47,26 23,26" fill="#cbd5e1" fillOpacity={0.78} stroke="#0f172a" strokeWidth={0.9} />
      <line x1={34} y1={8} x2={34} y2={26} stroke="#1e293b" strokeWidth={1.6} />
      <rect x={28} y={0} width={5} height={4} rx={1.5} fill="#f59e0b" />

      {/* Front orange loader boom arms + black toothed scoop bucket */}
      <g transform={`rotate(${boomDeg} 50 32)`}>
        <path d="M46 27 L88 18 L90 24 L50 35 Z" fill="#ea580c" stroke="#9a3412" strokeWidth={1.1} />
        <line x1={52} y1={37} x2={82} y2={26} stroke="#475569" strokeWidth={3} strokeLinecap="round" />
        <line x1={68} y1={31} x2={86} y2={24} stroke="#e2e8f0" strokeWidth={2} strokeLinecap="round" />
        <g transform={`rotate(${bucketDeg} 88 21)`}>
          <path d="M86 10 H108 Q112 22 102 31 H83 Z" fill="#1e293b" stroke="#0f172a" strokeWidth={1.2} />
          <path d="M108 13 L112 14 L109 16 M109 20 L113 21 L109 23" stroke="#0f172a" strokeWidth={1.1} fill="none" />
          {hasLoad && (
            <path d="M87 11 Q96 0 106 11 Z" fill="#9e5c2c" stroke="#5c2b0c" strokeWidth={0.7} />
          )}
        </g>
      </g>

      {/* Authentic Backhoe wheel sizes: LARGE rear drive (r=14), SMALLER front steer (r=10) */}
      <TechWheel cx={26} cy={48} r={14} angle={wheelAngle} rim="#475569" />
      <TechWheel cx={68} cy={52} r={10} angle={wheelAngle} rim="#475569" />
    </g>
  )
}

export function TechForklift({
  x,
  y = FLOOR_Y - 76,
  liftY = 0,
  wheelAngle = 0,
  load,
}: {
  x: number
  y?: number
  liftY?: number
  wheelAngle?: number
  load?: ReactNode
}) {
  // Authentic CLARK S-25D Lime-Green & Black Forklift (Page 13 reference photo!)
  const innerOffset = Math.max(0, liftY - 12)
  return (
    <g transform={`translate(${x},${y})`}>
      <ellipse cx={36} cy={76} rx={36} ry={2.8} fill="#1c3a32" opacity={0.14} />

      {/* Rear vertical black exhaust pipe */}
      <rect x={3} y={8} width={3.2} height={24} rx={1} fill="#1e293b" />

      {/* Curved CLARK lime-green counterweight & body */}
      <path d="M2 34 Q2 28 9 28 H34 L48 48 V64 H9 Q2 64 2 52 Z" fill="#84cc16" stroke="#3f6212" strokeWidth={1.3} />
      <path d="M12 48 H44 V63 H14 Q8 63 8 56 Z" fill="#65a30d" opacity={0.5} />
      {/* Signature black front fender arch + red S-25D badge */}
      <path d="M28 48 Q42 36 53 48 V60 H28 Z" fill="#1e293b" opacity={0.22} />
      <rect x={12} y={40} width={16} height={6} rx={1.5} fill="#1e293b" />
      <text x={20} y={44.6} textAnchor="middle" fill="#ef4444" fontSize="3.8" fontWeight="900">S-25D</text>

      {/* Operator seat, steering wheel & lever inside cab */}
      <path d="M18 30 V16 H22 V28 H30" fill="none" stroke="#1e293b" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
      <line x1={40} y1={34} x2={34} y2={18} stroke="#1e293b" strokeWidth={2.4} strokeLinecap="round" />
      <line x1={30} y1={18} x2={38} y2={16} stroke="#0f172a" strokeWidth={2.8} strokeLinecap="round" />

      {/* Tall matte-black ROPS overhead guard */}
      <path d="M10 30 L14 3 H48 L52 34" fill="none" stroke="#1e293b" strokeWidth={3.2} strokeLinejoin="round" />
      <rect x={13} y={1} width={36} height={3.5} rx={1} fill="#0f172a" />
      <rect x={18} y={-2.5} width={4.5} height={3.5} rx={1.5} fill="#f59e0b" />

      {/* Heavy matte-black dual-stage vertical mast */}
      <rect x={53} y={-18} width={6} height={90} rx={1} fill="#1e293b" stroke="#0f172a" strokeWidth={1} />
      <rect x={59} y={-12 - innerOffset} width={4} height={82} rx={1} fill="#475569" stroke="#0f172a" strokeWidth={0.7} />

      {/* Backrest guard + long tapered black steel forks */}
      <g transform={`translate(0, ${-liftY})`}>
        <rect x={60} y={42} width={5.5} height={24} rx={1} fill="#0f172a" />
        <line x1={62.5} y1={42} x2={62.5} y2={62} stroke="#94a3b8" strokeWidth={0.9} />
        <rect x={62} y={63} width={52} height={4} rx={1} fill="#1e293b" stroke="#0f172a" strokeWidth={0.8} />
        {load}
      </g>

      {/* Authentic Forklift wheel sizes: BIG front drive (r=14), SMALLER rear steer (r=9.5), white rims! */}
      <TechWheel cx={46} cy={62} r={14} angle={wheelAngle} rim="#f8fafc" />
      <TechWheel cx={13} cy={66.5} r={9.5} angle={wheelAngle} rim="#f8fafc" />
    </g>
  )
}

// ─── Storage Pile, Bay Info Board, Pallet & Drying Box ────────────────────────

export function TechRubberPile({
  x,
  baseY = FLOOR_Y,
  width,
  height,
  seed = 1,
  count = 42,
  fresh = false,
}: {
  x: number
  baseY?: number
  width: number
  height: number
  seed?: number
  count?: number
  fresh?: boolean
}) {
  if (height <= 1.5) return null
  return (
    <g>
      <path
        d={`M${x} ${baseY} Q${x + width * 0.25} ${baseY - height * 0.92} ${x + width * 0.5} ${baseY - height} Q${x + width * 0.78} ${baseY - height * 0.88} ${x + width} ${baseY} Z`}
        fill={fresh ? "#cfc194" : "#6e3a18"}
        stroke={fresh ? "#a8996a" : "#4f2910"}
        strokeWidth={1}
      />
      {Array.from({ length: count }).map((_, i) => {
        const r1 = pseudoRand(i * 3.1 + seed * 17)
        const r2 = pseudoRand(i * 5.7 + seed * 31)
        const r3 = pseudoRand(i * 9.3 + seed * 47)
        const env = Math.sin(r1 * Math.PI)
        const lh = Math.max(3, height * Math.pow(env, 0.74))
        const cx = x + 4 + r1 * (width - 8)
        const cy = baseY - 2 - r2 * (lh - 2)
        return (
          <ellipse
            key={i}
            cx={cx}
            cy={cy}
            rx={2.3 + r3 * 2.8}
            ry={1.6 + pseudoRand(i * 11 + seed) * 1.8}
            fill={(fresh ? FRESH_PALETTE : RUBBER_PALETTE)[Math.floor(pseudoRand(i * 7 + seed * 13) * RUBBER_PALETTE.length)]}
            transform={`rotate(${(r1 - 0.5) * 70} ${cx} ${cy})`}
          />
        )
      })}
    </g>
  )
}

export function TechBayInfoBoard({
  x,
  y,
  bayNumber = "10",
  width = 104,
  height = 58,
  foot = "Lưu ủ ≥ 21 ngày · EUDR ✓",
}: {
  x: number
  y: number
  foot?: string
  bayNumber?: string
  width?: number
  height?: number
}) {
  return (
    <g transform={`translate(${x},${y})`}>
      <rect x={0} y={0} width={width} height={height} rx={4} fill="#ffffff" stroke="#2f5d52" strokeWidth={1.1} />
      <rect x={0} y={0} width={width} height={14} rx={4} fill="#1c3a32" />
      <rect x={0} y={8} width={width} height={6} fill="#1c3a32" />
      <text x={6} y={9.5} fill="#ffffff" fontSize="5.8" fontWeight="800" letterSpacing="0.05em">
        SỐ NGĂN
      </text>
      <rect x={width - 36} y={2} width={18} height={10} rx={2} fill="#0d9488" />
      <text x={width - 27} y={9.5} textAnchor="middle" fill="#ffffff" fontSize="7.2" fontWeight="800">
        {bayNumber}
      </text>
      <TechMiniQr x={width - 14} y={2.5} size={9} />
      <text x={6} y={24} fill="#64748b" fontSize="5" fontWeight="700">NGUỒN GỐC</text>
      <text x={width - 6} y={24} textAnchor="end" fill="#1e293b" fontSize="5.2" fontWeight="800">CÔNG TY (CS)</text>
      <text x={6} y={33} fill="#64748b" fontSize="5" fontWeight="700">LOẠI NL</text>
      <text x={width - 6} y={33} textAnchor="end" fill="#1e293b" fontSize="5.2" fontWeight="800">ĐÔNG CHÉN</text>
      <line x1={5} y1={37} x2={width - 5} y2={37} stroke="#e2e8f0" strokeWidth={0.8} />
      <text x={6} y={45} fill="#64748b" fontSize="5" fontWeight="700">KHỐI LƯỢNG</text>
      <text x={width - 6} y={45} textAnchor="end" fill="#1c3a32" fontSize="5.2" fontWeight="800">123,445 tấn</text>
      <rect x={0} y={height - 9} width={width} height={9} rx={3} fill="#eef5f2" />
      <text x={width / 2} y={height - 2.6} textAnchor="middle" fill="#2f5d52" fontSize="4.9" fontWeight="800">
        {foot}
      </text>
    </g>
  )
}

export function TechPallet({
  x,
  y,
  label,
  tone = "cup",
}: {
  x: number
  y: number
  label: string
  tone?: "cup" | "latex"
}) {
  const outerFill = tone === "cup" ? "#f6efe4" : "#eef6f3"
  const stroke = tone === "cup" ? "#9e5c2c" : "#0f766e"
  const body = tone === "cup" ? "#b06e35" : "#2f5d52"
  return (
    <g transform={`translate(${x},${y})`}>
      <rect x={3} y={0} width={58} height={46} rx={3} fill={outerFill} stroke={stroke} strokeWidth={1.3} />
      <rect x={7} y={5} width={50} height={36} rx={2} fill={body} opacity={0.88} />
      <line x1={7} y1={17} x2={57} y2={17} stroke="#ffffff" strokeWidth={0.7} opacity={0.45} />
      <line x1={7} y1={29} x2={57} y2={29} stroke="#ffffff" strokeWidth={0.7} opacity={0.45} />
      <TechMiniQr x={23} y={12} size={18} />
      <rect x={10} y={33} width={44} height={9} rx={2} fill="#1c3a32" />
      <text x={32} y={39.5} textAnchor="middle" fill="#ffffff" fontSize="5" fontWeight="800" fontFamily="ui-monospace, monospace">
        {label}
      </text>
      <rect x={0} y={46} width={64} height={6} rx={1} fill="#64748b" stroke="#334155" strokeWidth={0.8} />
    </g>
  )
}

export function TechDryingBox({
  x,
  y,
  width = 84,
  height = 22,
  fillRatio = 1,
  hot = false,
  tone = "cup",
  flowTime = 0,
}: {
  x: number
  y: number
  width?: number
  height?: number
  fillRatio?: number
  hot?: boolean
  tone?: "cup" | "latex"
  flowTime?: number
}) {
  const cells = 12
  const cw = width / cells
  const filled = Math.round(Math.max(0, Math.min(1, fillRatio)) * cells)
  return (
    <g transform={`translate(${x},${y})`}>
      {hot &&
        [0.2, 0.5, 0.8].map((u, i) => {
          const hx = width * u
          const wave = Math.sin(flowTime * 5 + i * 1.6) * 2.5
          return (
            <path
              key={i}
              d={`M${hx} -4 Q${hx + wave} -11 ${hx - wave} -18 T${hx} -26`}
              fill="none"
              stroke={i === 1 ? "#d97706" : "#ea580c"}
              strokeWidth={1.3}
              strokeLinecap="round"
              opacity={0.7}
            />
          )
        })}
      {Array.from({ length: filled }).map((_, i) => (
        <ellipse
          key={i}
          cx={i * cw + cw / 2}
          cy={0}
          rx={cw * 0.45}
          ry={2.8}
          fill={tone === "latex" ? (hot ? "#f5f0dc" : "#f8fafc") : hot ? "#d99b38" : "#c48a3f"}
          stroke={tone === "latex" ? "#94a3b8" : "#783f1c"}
          strokeWidth={0.4}
        />
      ))}
      <rect x={0} y={0} width={width} height={height} rx={2} fill={hot ? "#b45309" : "#94a3b8"} stroke={hot ? "#7c2d12" : "#334155"} strokeWidth={1.2} />
      {Array.from({ length: cells - 1 }).map((_, i) => (
        <line key={i} x1={(i + 1) * cw} y1={1} x2={(i + 1) * cw} y2={height - 1} stroke={hot ? "#7c2d12" : "#475569"} strokeWidth={0.7} opacity={0.7} />
      ))}
      <rect x={-1} y={height} width={width + 2} height={3.5} rx={0.8} fill="#2f5d52" />
      <circle cx={width * 0.14} cy={height + 5.5} r={2.2} fill="#1e293b" />
      <circle cx={width * 0.86} cy={height + 5.5} r={2.2} fill="#1e293b" />
    </g>
  )
}

// ─── Semi-3D Processing Equipment Units ────────────────────────────────────────

export function TechWashTank({
  x,
  y,
  w,
  h,
  label,
  mode = "paddle",
  flowTime,
  prefix,
  lumpColor = "#9e5c2c",
  active = false,
}: {
  x: number
  y: number
  w: number
  h: number
  label: string
  mode?: "none" | "paddle" | "agitator" | "single-agitator"
  flowTime: number
  prefix: string
  lumpColor?: string
  active?: boolean
}) {
  const spin = flowTime * 72
  const waterY = y + 9

  return (
    <g>
      <polygon
        points={`${x + 5},${y - 5} ${x + w + 5},${y - 5} ${x + w},${y} ${x},${y}`}
        fill="#cbd5e1"
        stroke="#475569"
        strokeWidth={0.9}
      />
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={4}
        fill={`url(#${prefix}-teal-water)`}
        stroke={active ? "#0f766e" : "#334155"}
        strokeWidth={active ? 1.8 : 1.3}
      />
      <path
        d={`M${x + 2} ${waterY} Q${x + w * 0.25} ${waterY - 2.5} ${x + w * 0.5} ${waterY} T${x + w - 2} ${waterY}`}
        fill="none"
        stroke="#ccfbf1"
        strokeWidth={1.5}
      />
      {Array.from({ length: Math.max(4, Math.floor(w / 18)) }).map((_, i, arr) => {
        const u = ((flowTime * 0.34 + i / arr.length) % 1 + 1) % 1
        return (
          <ellipse
            key={i}
            cx={lerp(x + 8, x + w - 8, u)}
            cy={waterY + 4 + (i % 3) * 4.5}
            rx={3.6}
            ry={2.2}
            fill={lumpColor}
            stroke="#334155"
            strokeWidth={0.35}
          />
        )
      })}

      {mode === "paddle" &&
        [0.3, 0.7].map((pos, idx) => {
          const cx = x + w * pos
          return (
            <g key={idx} transform={`rotate(${spin + idx * 36} ${cx} ${waterY})`}>
              {[0, 72, 144, 216, 288].map((a) => (
                <line
                  key={a}
                  x1={cx}
                  y1={waterY}
                  x2={cx}
                  y2={waterY - 12}
                  stroke="#1e293b"
                  strokeWidth={1.9}
                  strokeLinecap="round"
                  transform={`rotate(${a} ${cx} ${waterY})`}
                />
              ))}
              <circle cx={cx} cy={waterY} r={2.6} fill="#0f172a" />
            </g>
          )
        })}

      {mode === "agitator" &&
        (w > 110 ? [0.3, 0.72] : [0.5]).map((pos, idx) => {
          const cx = x + w * pos
          const rad = ((spin * Math.PI) / 180) * (idx % 2 === 0 ? 1 : -1)
          return (
            <g key={idx}>
              <rect x={cx - 6} y={waterY - 18} width={12} height={6} rx={1.5} fill="#334155" />
              <line x1={cx} y1={waterY - 12} x2={cx} y2={waterY} stroke="#1e293b" strokeWidth={2.2} />
              {[0, 90, 180, 270].map((off) => {
                const a = rad + (off * Math.PI) / 180
                const bx = cx + Math.cos(a) * 18
                const by = waterY + Math.sin(a) * 4.5
                return (
                  <g key={off}>
                    <line x1={cx} y1={waterY} x2={bx} y2={by} stroke="#1e293b" strokeWidth={1.8} />
                    <line x1={bx} y1={by} x2={bx} y2={by + 3.2} stroke="#0f172a" strokeWidth={2.2} />
                  </g>
                )
              })}
            </g>
          )
        })}

      {mode === "single-agitator" && (() => {
        const cx = x + w / 2
        const rad = (spin * Math.PI) / 180
        const radius = Math.min(34, w * 0.34)
        return (
          <g>
            <rect x={cx - 9} y={waterY - 22} width={18} height={8} rx={2} fill="#334155" stroke="#0f172a" strokeWidth={0.8} />
            <line x1={cx} y1={waterY - 14} x2={cx} y2={waterY} stroke="#1e293b" strokeWidth={3} />
            {[0, 90, 180, 270].map((off) => {
              const a = rad + (off * Math.PI) / 180
              const bx = cx + Math.cos(a) * radius
              const by = waterY + Math.sin(a) * 5.8
              return (
                <g key={off}>
                  <line x1={cx} y1={waterY} x2={bx} y2={by} stroke="#1e293b" strokeWidth={2.4} strokeLinecap="round" />
                  <line x1={bx} y1={by} x2={bx} y2={by + 4.5} stroke="#0f172a" strokeWidth={2.8} strokeLinecap="round" />
                </g>
              )
            })}
            <circle cx={cx} cy={waterY} r={3.6} fill="#0f172a" />
          </g>
        )
      })()}

      <rect x={x + w / 2 - Math.min(w - 10, 48) / 2} y={y + h - 16} width={Math.min(w - 10, 48)} height={12} rx={2.5} fill="#1c3a32" opacity={0.9} />
      <text x={x + w / 2} y={y + h - 7.5} textAnchor="middle" fill="#ffffff" fontSize="6.5" fontWeight="800">
        {label}
      </text>
    </g>
  )
}

// ─── Grounded Shredder with Steel Support Legs, Top Funnel & Discharge Chute ─

export function TechShredder({
  x,
  y,
  label,
  flowTime,
  active = false,
  floorY = FLOOR_Y,
  withLegs = true,
  chuteTargetX,
  chuteTargetY,
}: {
  x: number
  y: number
  label: string
  flowTime: number
  active?: boolean
  floorY?: number
  withLegs?: boolean
  chuteTargetX?: number
  chuteTargetY?: number
}) {
  const spin = flowTime * 210
  return (
    <g>
      {/* Sturdy steel H-beam support legs grounded to floor */}
      {withLegs && (
        <g>
          <rect x={x + 6} y={y + 50} width={6} height={Math.max(0, floorY - (y + 50))} fill="#475569" stroke="#1e293b" strokeWidth={0.8} />
          <rect x={x + 58} y={y + 50} width={6} height={Math.max(0, floorY - (y + 50))} fill="#475569" stroke="#1e293b" strokeWidth={0.8} />
          <line x1={x + 9} y1={y + 68} x2={x + 61} y2={y + 68} stroke="#334155" strokeWidth={2.5} />
          {/* Foot plates */}
          <rect x={x + 3} y={floorY - 3} width={12} height={3} fill="#1e293b" />
          <rect x={x + 55} y={floorY - 3} width={12} height={3} fill="#1e293b" />
        </g>
      )}

      {/* Angled stainless steel discharge chute under rotors */}
      {chuteTargetX !== undefined && chuteTargetY !== undefined && (
        <g>
          <polygon
            points={`${x + 18},${y + 50} ${x + 52},${y + 50} ${chuteTargetX + 12},${chuteTargetY} ${chuteTargetX - 8},${chuteTargetY}`}
            fill="#cbd5e1"
            stroke="#475569"
            strokeWidth={1.1}
          />
          {[0, 0.33, 0.66].map((o, i) => {
            const ft = ((flowTime * 1.3 + o) % 1 + 1) % 1
            return (
              <ellipse
                key={i}
                cx={lerp(x + 35, chuteTargetX + 2, ft)}
                cy={lerp(y + 52, chuteTargetY - 2, ft)}
                rx={2.8}
                ry={1.9}
                fill={RUBBER_PALETTE[i % RUBBER_PALETTE.length]}
              />
            )
          })}
        </g>
      )}

      {/* Wide flared top intake funnel (phễu nạp trên) */}
      <polygon
        points={`${x + 4},${y} ${x - 8},${y - 22} ${x + 78},${y - 22} ${x + 66},${y}`}
        fill="#64748b"
        stroke="#1e293b"
        strokeWidth={1.2}
      />
      <rect x={x - 10} y={y - 25} width={90} height={3.5} rx={1} fill="#334155" />

      {/* Heavy steel rotor housing with 2 COUNTER-ROTATING TOOTHED SHAFTS */}
      <rect x={x} y={y} width={70} height={54} rx={5} fill="#475569" stroke={active ? "#0f766e" : "#1e293b"} strokeWidth={active ? 1.8 : 1.3} />
      <rect x={x + 5} y={y + 5} width={60} height={44} rx={3} fill="#e2e8f0" stroke="#334155" strokeWidth={0.9} />
      {/* Visible raw rubber lumps falling straight from top funnel into the nip between the 2 shafts */}
      {[0, 0.28, 0.56, 0.84].map((o, i) => {
        const ft = ((flowTime * 1.1 + o) % 1 + 1) % 1
        return (
          <ellipse
            key={`in-${i}`}
            cx={lerp(x + 16 + (i % 3) * 19, x + 35, ft * ft)}
            cy={y - 20 + ft * 44}
            rx={3.4}
            ry={2.3}
            fill={RUBBER_PALETTE[i % RUBBER_PALETTE.length]}
            stroke="#5c2b0c"
            strokeWidth={0.35}
          />
        )
      })}
      {/* 2 trục răng quay ngược chiều, cuốn mủ vào khe giữa */}
      <TechTigerRotor cx={x + 20} cy={y + 28} r={11.5} angle={spin} flip={false} />
      <TechTigerRotor cx={x + 50} cy={y + 28} r={11.5} angle={-spin + 18} flip={true} />

      <EquipmentTag x={x + 35} y={y - 45} label={label} active={active} width={66} />
    </g>
  )
}

// ─── Inclined Screw Auger Conveyor (Băng tải vít xoắn) ────────────────────────

export function TechScrewConveyor({
  x1,
  y1,
  x2,
  y2,
  flowTime,
  label,
}: {
  x1: number
  y1: number
  x2: number
  y2: number
  flowTime: number
  label?: string
}) {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy)
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI
  const offset = (flowTime * 28) % 14

  return (
    <g>
      <g transform={`translate(${x1},${y1}) rotate(${deg.toFixed(2)})`}>
        {/* Outer stainless screw tube */}
        <rect x={0} y={-6} width={len} height={12} rx={4} fill="#e2e8f0" stroke="#475569" strokeWidth={1.1} />
        <line x1={0} y1={0} x2={len} y2={0} stroke="#64748b" strokeWidth={2.4} />
        {Array.from({ length: Math.ceil(len / 14) + 1 }).map((_, i) => {
          const fx = i * 14 + offset - 14
          if (fx < 1 || fx > len - 10) return null
          return (
            <g key={i}>
              <ellipse cx={fx + 7.5} cy={1.6} rx={3.6} ry={2.5} fill={RUBBER_PALETTE[(i + 2) % RUBBER_PALETTE.length]} />
              <path d={`M${fx} -5 Q${fx + 5.5} 0 ${fx + 2} 5`} fill="none" stroke="#0f766e" strokeWidth={2.2} strokeLinecap="round" />
            </g>
          )
        })}
        {/* Motor cap at top end */}
        <rect x={len - 4} y={-7.5} width={10} height={15} rx={2} fill="#2f5d52" stroke="#1c3a32" strokeWidth={0.9} />
      </g>
      {label && (
        <EquipmentTag x={(x1 + x2) / 2} y={Math.min(y1, y2) - 18} label={label} width={58} />
      )}
    </g>
  )
}

// ─── Exact CAD Mills & Crumbler Matching User's Page-5 Diagram ───────────────

export function TechCadThreeRollMill({
  cx,
  baseY = FLOOR_Y,
  label,
  flowTime,
  active = false,
}: {
  cx: number
  baseY?: number
  label: string
  flowTime: number
  active?: boolean
}) {
  const spin = flowTime * 105
  // Tight kissing roller clearances (vừa chạm vào nhau!)
  const botY = baseY - 46
  const topY = botY - 22
  const leftX = cx - 17
  const rightX = cx + 17

  return (
    <g>
      <rect x={cx - 34} y={botY + 10} width={5.5} height={baseY - (botY + 10)} fill="#475569" stroke="#1e293b" strokeWidth={0.8} />
      <rect x={cx + 28.5} y={botY + 10} width={5.5} height={baseY - (botY + 10)} fill="#475569" stroke="#1e293b" strokeWidth={0.8} />
      <rect x={cx - 37} y={baseY - 3} width={11.5} height={3} fill="#1e293b" />
      <rect x={cx + 25.5} y={baseY - 3} width={11.5} height={3} fill="#1e293b" />
      <rect x={cx - 36} y={botY + 10} width={72} height={6} rx={1.5} fill="#cbd5e1" stroke="#334155" strokeWidth={0.9} />
      <rect
        x={cx - 36}
        y={topY - 12}
        width={72}
        height={botY - topY + 25}
        rx={5}
        fill="#f1f5f9"
        fillOpacity={0.78}
        stroke={active ? "#0f766e" : "#64748b"}
        strokeWidth={active ? 1.5 : 1}
      />
      <TechToothedRoller cx={cx} cy={topY} r={8.8} angle={spin} teeth={12} color="#64748b" />
      <TechToothedRoller cx={leftX} cy={botY} r={14.2} angle={-spin} teeth={16} color="#94a3b8" />
      <TechToothedRoller cx={rightX} cy={botY} r={14.2} angle={-spin} teeth={16} color="#94a3b8" />
      <EquipmentTag x={cx} y={topY - 32} label={label} active={active} width={54} />
    </g>
  )
}

export function TechCadDiagonalMill({
  cx,
  baseY = FLOOR_Y,
  label,
  flowTime,
  active = false,
}: {
  cx: number
  baseY?: number
  label: string
  flowTime: number
  active?: boolean
}) {
  const spin = flowTime * 115
  // Tight kissing diagonal rollers (2 trục đặt xéo vừa chạm nhau!)
  const lCx = cx - 12
  const lCy = baseY - 40
  const rCx = cx + 12
  const rCy = baseY - 50

  return (
    <g>
      <rect x={cx - 28} y={baseY - 26} width={5.5} height={26} fill="#475569" stroke="#1e293b" strokeWidth={0.8} />
      <rect x={cx + 22.5} y={baseY - 26} width={5.5} height={26} fill="#475569" stroke="#1e293b" strokeWidth={0.8} />
      <rect x={cx - 31} y={baseY - 3} width={11.5} height={3} fill="#1e293b" />
      <rect x={cx + 19.5} y={baseY - 3} width={11.5} height={3} fill="#1e293b" />
      <rect x={cx - 30} y={baseY - 30} width={60} height={6} rx={1.5} fill="#cbd5e1" stroke="#334155" strokeWidth={0.9} />
      <rect
        x={cx - 30}
        y={rCy - 18}
        width={60}
        height={baseY - 28 - (rCy - 18)}
        rx={5}
        fill="#f1f5f9"
        fillOpacity={0.78}
        stroke={active ? "#0f766e" : "#64748b"}
        strokeWidth={active ? 1.5 : 1}
      />
      <TechToothedRoller cx={lCx} cy={lCy} r={12.8} angle={-spin} teeth={14} color="#94a3b8" />
      <TechToothedRoller cx={rCx} cy={rCy} r={12.8} angle={spin} teeth={14} color="#64748b" />
      <EquipmentTag x={cx} y={rCy - 38} label={label} active={active} width={44} />
    </g>
  )
}

export function TechCadCrumbler({
  cx,
  cy,
  r = 18,
  baseY = FLOOR_Y,
  label,
  crumbColor = "#b06e35",
  flowTime,
  active = false,
}: {
  cx: number
  cy: number
  r?: number
  baseY?: number
  label: string
  crumbColor?: string
  flowTime: number
  active?: boolean
}) {
  const spin = flowTime * 230
  const fx = cx - r - 12
  const fy = cy + 6
  const bladeY = fy + 8.5
  const frameX = fx - 14
  const frameW = r * 2 + 26
  const frameTopY = cy - r - 7
  const frameH = r * 2 + 16
  const legTopY = frameTopY + frameH

  return (
    <g>
      {/* Perfectly SYMMETRIC steel support legs aligned directly under housing left & right edges! */}
      <rect x={frameX + 2} y={legTopY} width={5.5} height={Math.max(0, baseY - legTopY)} fill="#475569" stroke="#1e293b" strokeWidth={0.7} />
      <rect x={frameX + frameW - 7.5} y={legTopY} width={5.5} height={Math.max(0, baseY - legTopY)} fill="#475569" stroke="#1e293b" strokeWidth={0.7} />
      <rect x={frameX} y={baseY - 3} width={9.5} height={3} fill="#1e293b" />
      <rect x={frameX + frameW - 9.5} y={baseY - 3} width={9.5} height={3} fill="#1e293b" />

      {/* Housing */}
      <rect
        x={frameX}
        y={frameTopY}
        width={frameW}
        height={frameH}
        rx={5}
        fill="#f1f5f9"
        stroke={active ? "#0f766e" : "#475569"}
        strokeWidth={active ? 1.6 : 1.1}
      />

      {/* Left small clockwise toothed feed roller */}
      <TechToothedRoller cx={fx} cy={fy} r={7.2} angle={spin * 1.4} teeth={8} color="#94a3b8" />

      {/* Main counter-rotating toothed cutting drum */}
      <g transform={`rotate(${-spin} ${cx} ${cy})`}>
        {Array.from({ length: 18 }).map((_, i) => (
          <rect key={i} x={cx - 1.6} y={cy - r - 2.6} width={3.2} height={4} fill="#1e293b" transform={`rotate(${(i * 360) / 18} ${cx} ${cy})`} />
        ))}
        <circle cx={cx} cy={cy} r={r} fill="#cbd5e1" stroke="#1e293b" strokeWidth={1.5} />
        <circle cx={cx} cy={cy} r={r * 0.46} fill="#ffffff" stroke="#334155" strokeWidth={1.2} />
        <circle cx={cx} cy={cy} r={2.5} fill="#0f766e" />
      </g>

      {/* Fixed cutter blade with `\` bevel (Page 6 CAD sketch: top edge shorter, bottom edge longer!) */}
      <polygon
        points={`${fx - 10},${bladeY} ${cx - r - 3},${bladeY} ${cx - r + 5},${bladeY + 7.5} ${fx - 10},${bladeY + 7.5}`}
        fill="#1e293b"
        stroke="#0f172a"
        strokeWidth={0.9}
      />
      <line x1={fx - 9} y1={bladeY + 1} x2={cx - r - 3.5} y2={bladeY + 1} stroke="#cbd5e1" strokeWidth={1.1} />

      {/* Falling crumb stream */}
      {Array.from({ length: 8 }).map((_, i) => {
        const t = ((flowTime * 1.6 + i / 8) % 1 + 1) % 1
        return (
          <circle
            key={i}
            cx={cx - 7 + (i % 4) * 5}
            cy={bladeY + 9 + t * 24}
            r={crumbColor === "#f1f5f9" ? 1.9 : 2.6}
            fill={crumbColor}
            stroke="#475569"
            strokeWidth={0.3}
            opacity={1 - t * 0.25}
          />
        )
      })}
      <EquipmentTag x={frameX + frameW / 2} y={frameTopY - 21} label={label} active={active} width={66} />
    </g>
  )
}

// ─── Legacy Mill / Crumbler Exports (Kept intact for LatexFactorySvg!) ───────

export function TechMillUnit({
  x,
  y,
  w,
  h,
  label,
  isThreeRoll = false,
  flowTime,
  active = false,
  prefix,
}: {
  x: number
  y: number
  w: number
  h: number
  label: string
  isThreeRoll?: boolean
  flowTime: number
  active?: boolean
  prefix: string
}) {
  const spin = flowTime * 110
  const nipY = y + h * 0.44
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={5} fill={`url(#${prefix}-steel-light)`} stroke={active ? "#0f766e" : "#475569"} strokeWidth={active ? 1.6 : 1.1} />
      <rect x={x} y={y + h - 8} width={w} height={8} rx={2} fill="#334155" />
      <EquipmentTag x={x + w / 2} y={y - 19} label={label} active={active} width={Math.max(40, w - 4)} />
      {isThreeRoll ? (
        <>
          <TechToothedRoller cx={x + w / 2} cy={nipY - 13} r={10} angle={spin} teeth={12} color="#64748b" />
          <TechToothedRoller cx={x + w * 0.32} cy={nipY + 17} r={13} angle={-spin} teeth={14} color="#94a3b8" />
          <TechToothedRoller cx={x + w * 0.68} cy={nipY + 17} r={13} angle={-spin} teeth={14} color="#94a3b8" />
        </>
      ) : (
        <>
          <TechToothedRoller cx={x + w / 2} cy={nipY - 16} r={12.5} angle={spin} teeth={14} color="#64748b" />
          <TechToothedRoller cx={x + w / 2} cy={nipY + 16} r={12.5} angle={-spin} teeth={14} color="#94a3b8" />
        </>
      )}
    </g>
  )
}

export function TechCrumbler({
  cx,
  cy,
  r = 17,
  label,
  crumbColor = "#b06e35",
  flowTime,
  active = false,
}: {
  cx: number
  cy: number
  r?: number
  label: string
  crumbColor?: string
  flowTime: number
  active?: boolean
}) {
  return <TechCadCrumbler cx={cx} cy={cy} r={r} baseY={FLOOR_Y} label={label} crumbColor={crumbColor} flowTime={flowTime} active={active} />
}

// ─── Exact Page-8 150-Ton Hydraulic Press Silhouette ──────────────────────────

export function TechPress150T({
  x,
  floorY = FLOOR_Y,
  ramStroke = 0,
  fused = false,
  active = false,
  loadOpacity = 1,
}: {
  x: number
  floorY?: number
  ramStroke?: number
  fused?: boolean
  active?: boolean
  /** Độ hiện của vĩ mủ / bành trong khuôn */
  loadOpacity?: number
}) {
  const y = floorY - 178
  return (
    <g transform={`translate(${x},${y})`}>
      {/* Twin rounded vertical hydraulic cylinders on top (matching Page 8 sketch!) */}
      <rect x={28} y={6} width={22} height={36} rx={10} fill="#2f5d52" stroke="#1c3a32" strokeWidth={1.5} />
      <rect x={60} y={6} width={22} height={36} rx={10} fill="#2f5d52" stroke="#1c3a32" strokeWidth={1.5} />
      <rect x={33} y={12} width={5} height={20} rx={2.5} fill="#5eead4" opacity={0.28} />
      <rect x={65} y={12} width={5} height={20} rx={2.5} fill="#5eead4" opacity={0.28} />

      {/* Rounded-shoulder inverted-U heavy cast frame */}
      <path
        d="M0 64 Q0 38 26 38 H84 Q110 38 110 64 V178 H88 V100 Q88 86 74 86 H36 Q22 86 22 100 V178 H0 Z"
        fill="#334155"
        stroke={active ? "#0f766e" : "#1e293b"}
        strokeWidth={active ? 1.8 : 1.4}
      />

      {/* Central piston rod + horizontal pressing platen */}
      <rect x={47} y={86} width={16} height={22 + ramStroke} fill="#e2e8f0" stroke="#475569" strokeWidth={1} />
      <rect x={31} y={108 + ramStroke} width={48} height={9} rx={1.5} fill="#1e293b" stroke="#0f172a" strokeWidth={0.9} />

      {/* Open U-shaped steel pressing mold at base */}
      <path
        d="M27 148 V170 H83 V148 H77 V164 H33 V148 Z"
        fill="#cbd5e1"
        stroke="#334155"
        strokeWidth={1.2}
      />

      {/* Rubber slabs compressing: 2 stacked slabs → 1 solid 35 kg bale */}
      {!fused ? (
        <g opacity={loadOpacity}>
          <rect x={35} y={150} width={40} height={13} rx={2} fill="#d99b38" stroke="#783f1c" strokeWidth={1} />
          <rect x={35} y={135 + Math.min(14, ramStroke * 0.5)} width={40} height={13} rx={2} fill="#e5c179" stroke="#783f1c" strokeWidth={1} />
        </g>
      ) : (
        <g opacity={loadOpacity}>
          <rect x={35} y={142} width={40} height={21} rx={2.5} fill="#b06e35" stroke="#783f1c" strokeWidth={1.2} />
          <text x={55} y={155.5} textAnchor="middle" fill="#ffffff" fontSize="6.8" fontWeight="800">
            35 kg
          </text>
        </g>
      )}

      <EquipmentTag x={55} y={-22} label="MÁY ÉP 150T" sub="2 vĩ → 1 bành 35 kg" active={active} width={96} />
    </g>
  )
}

export function TechVibratingScreen({
  x,
  y,
  w,
  label,
  crumbColor = "#b06e35",
  flowTime,
  active = false,
}: {
  x: number
  y: number
  w: number
  label: string
  crumbColor?: string
  flowTime: number
  active?: boolean
}) {
  const jx = Math.cos(flowTime * 22) * 0.8
  const jy = Math.sin(flowTime * 22) * 1.3
  return (
    <g>
      <rect x={x + 8} y={y + 24} width={4.5} height={FLOOR_Y - (y + 24)} fill="#64748b" />
      <rect x={x + w - 12} y={y + 24} width={4.5} height={FLOOR_Y - (y + 24)} fill="#64748b" />
      <rect x={x + 4} y={FLOOR_Y - 22} width={w - 8} height={22} rx={3} fill="#ccfbf1" stroke="#0d9488" strokeWidth={1.1} />
      <g transform={`translate(${jx}, ${jy})`}>
        <polygon points={`${x},${y} ${x + w},${y + 12} ${x + w},${y + 29} ${x},${y + 18}`} fill="#e2e8f0" stroke={active ? "#0f766e" : "#334155"} strokeWidth={active ? 1.5 : 1.1} />
        <line x1={x + 6} y1={y + 11} x2={x + w - 6} y2={y + 22} stroke="#0d9488" strokeWidth={1.2} strokeDasharray="3 3" />
        {[0, 0.25, 0.5, 0.75].map((o, i) => {
          const u = ((flowTime * 0.8 + o) % 1 + 1) % 1
          return <circle key={i} cx={lerp(x + 8, x + w - 8, u)} cy={lerp(y + 6, y + 18, u)} r={2.8} fill={crumbColor} stroke="#475569" strokeWidth={0.35} />
        })}
      </g>
      {[0.25, 0.5, 0.75].map((u, i) => {
        const dt = ((flowTime * 1.8 + i * 0.33) % 1 + 1) % 1
        return <ellipse key={i} cx={x + w * u} cy={y + 30 + dt * (FLOOR_Y - y - 54)} rx={1.8} ry={3.2} fill="#0d9488" opacity={0.7} />
      })}
      <EquipmentTag x={x + w / 2} y={y - 20} label={label} active={active} width={66} />
    </g>
  )
}

export function TechDryingOven({
  x,
  y,
  w,
  h,
  label,
  boxCountText,
  flowTime,
  prefix,
  tone = "cup",
  active = false,
}: {
  x: number
  y: number
  w: number
  h: number
  label: string
  boxCountText?: string
  flowTime: number
  prefix: string
  tone?: "cup" | "latex"
  active?: boolean
}) {
  return (
    <g>
      <polygon points={`${x + 8},${y - 8} ${x + w + 8},${y - 8} ${x + w},${y} ${x},${y}`} fill="#cbd5e1" stroke="#475569" strokeWidth={1} />
      <rect x={x} y={y} width={w} height={h} rx={5} fill={`url(#${prefix}-steel)`} stroke={active ? "#0f766e" : "#1e293b"} strokeWidth={active ? 1.8 : 1.3} />
      <rect x={x + 9} y={y + 14} width={w - 18} height={h - 24} rx={3} fill={`url(#${prefix}-oven-heat)`} stroke="#7c2d12" strokeWidth={1.1} />
      {[0.25, 0.48, 0.7].map((u, i) => {
        const wy = y + 14 + (h - 24) * u
        const shift = Math.sin(flowTime * 5 + i * 1.4) * 3.5
        return <path key={i} d={`M${x + 16} ${wy} Q${x + w * 0.35} ${wy - 6 + shift} ${x + w * 0.55} ${wy} T${x + w - 16} ${wy}`} fill="none" stroke="#fde68a" strokeWidth={1.8} opacity={0.72} />
      })}
      <TechDryingBox x={x + w / 2 - 28} y={y + h - 34} width={56} height={17} hot={true} tone={tone} flowTime={flowTime} />
      <EquipmentTag x={x + w / 2} y={y - (boxCountText ? 30 : 22)} label={label} sub={boxCountText} active={active} width={96} />
    </g>
  )
}

export function TechMixingTank({
  x,
  y,
  w,
  h,
  label,
  sub,
  flowTime,
  prefix,
  active = false,
}: {
  x: number
  y: number
  w: number
  h: number
  label: string
  sub?: string
  flowTime: number
  prefix: string
  active?: boolean
}) {
  const cx = x + w / 2
  const agitX = Math.sin(flowTime * 3.4) * (w * 0.24)
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={8} fill={`url(#${prefix}-inox)`} stroke={active ? "#0f766e" : "#475569"} strokeWidth={active ? 1.8 : 1.3} />
      <rect x={x + 12} y={y + 22} width={w - 24} height={h - 36} rx={4} fill={`url(#${prefix}-latex-liq)`} stroke="#94a3b8" strokeWidth={1} />
      <path d={`M${x + 14} ${y + 38} Q${cx} ${y + 32 + Math.sin(flowTime * 4) * 3} ${x + w - 14} ${y + 38}`} fill="none" stroke="#0d9488" strokeWidth={1.3} opacity={0.7} />
      <rect x={cx - 10} y={y - 12} width={20} height={12} rx={2.5} fill="#2f5d52" stroke="#1c3a32" strokeWidth={1} />
      <line x1={cx} y1={y} x2={cx} y2={y + h - 22} stroke="#334155" strokeWidth={2.4} />
      <line x1={cx - 18 + agitX * 0.35} y1={y + h - 26} x2={cx + 18 + agitX * 0.35} y2={y + h - 26} stroke="#0f766e" strokeWidth={3} strokeLinecap="round" />
      <line x1={cx - 14 - agitX * 0.3} y1={y + h - 42} x2={cx + 14 - agitX * 0.3} y2={y + h - 42} stroke="#334155" strokeWidth={2.6} strokeLinecap="round" />
      <EquipmentTag x={cx} y={y - 40} label={label} sub={sub} active={active} width={96} />
    </g>
  )
}

export function TechCoagulationTrough({
  x,
  y,
  w,
  h,
  label,
  flowTime,
  active = false,
}: {
  x: number
  y: number
  w: number
  h: number
  label: string
  flowTime: number
  active?: boolean
}) {
  const partitions = 7
  const pw = w / partitions
  return (
    <g>
      <polygon points={`${x + 8},${y - 8} ${x + w + 8},${y - 8} ${x + w},${y} ${x},${y}`} fill="#f1f5f9" stroke="#475569" strokeWidth={1} />
      <rect x={x} y={y} width={w} height={h} rx={4} fill="#e2e8f0" stroke={active ? "#0f766e" : "#334155"} strokeWidth={active ? 1.8 : 1.2} />
      {Array.from({ length: partitions }).map((_, i) => {
        const pulse = 0.88 + 0.12 * Math.sin(flowTime * 2 + i * 0.7)
        return (
          <g key={i}>
            <rect x={x + i * pw + 3} y={y + 8} width={pw - 6} height={h - 16} rx={2} fill="#ffffff" stroke="#94a3b8" strokeWidth={0.8} opacity={pulse} />
            {i > 0 && <line x1={x + i * pw} y1={y + 2} x2={x + i * pw} y2={y + h - 2} stroke="#475569" strokeWidth={1.6} />}
          </g>
        )
      })}
      <line x1={x + 8} y1={y - 16} x2={x + w - 8} y2={y - 16} stroke="#0f766e" strokeWidth={2.5} strokeLinecap="round" />
      {[0.2, 0.4, 0.6, 0.8].map((u, i) => {
        const dt = ((flowTime * 1.5 + i * 0.25) % 1 + 1) % 1
        return <circle key={i} cx={x + w * u} cy={y - 14 + dt * 16} r={1.8} fill="#0d9488" />
      })}
      <EquipmentTag x={x + w / 2} y={y - 42} label={label} active={active} width={118} />
    </g>
  )
}
