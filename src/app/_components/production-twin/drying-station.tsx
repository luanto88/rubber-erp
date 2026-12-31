"use client"

import { EquipmentTag, FLOOR_Y, TechKpiChip, TechPress150T } from "./industrial-primitives"
import { clamp01, lerp } from "./types"

type StationProps = {
  x: number
  active: boolean
  opacity: number
  flowTime: number
  p: number
  prefix: string
}

const r2 = (v: number) => Math.round(v * 100) / 100
const ease = (v: number) => {
  const c = clamp01(v)
  return c * c * (3 - 2 * c)
}

// ── Lò sấy: rút gọn từ màn lò trực tiếp của module Thành phẩm (product/dryer), lật ngang cho mủ đi từ trái sang phải ──
const OVEN_X = 84
const OVEN_W = 384
const OVEN_Y = 204 // nóc lò
const BOX_W = 30
const BOX_H = 34
const BOX_GAP = 35
const BOX_SPEED = 13 // đơn vị / giây
const BOX_Y = 258
const FIRST_X = -52
const UNLOAD_X = 486 // thùng tới đây thì vĩ mủ được đưa lên bàn xoay
/** Vách trong lò: buồng thải ẩm | T1 | T2 | buồng nguội */
const WALLS = [128, 276, 404]
type Hood = { low: number; peak: number; wall: number; fan: number; motor: number; side: 1 | -1; name: string; zone: [number, number] }
const HOODS: Hood[] = [
  { low: 140, peak: 218, wall: 246, fan: 222, motor: 257, side: 1, name: "T1", zone: [128, 276] },
  { low: 398, peak: 334, wall: 306, fan: 330, motor: 295, side: -1, name: "T2", zone: [276, 404] },
]
const HOOD_TOP = 122
const HOOD_LOW = 176

// ── Bàn xoay ovan: đường con lăn khép kín, nhìn hơi từ trên xuống ──
const CX = 690
const CY = 254
const HALF = 82
const RAD = 56
const TRACK = 18
const SQUASH = 0.42
const LAP = 4 * HALF + 2 * Math.PI * RAD
/** 9 chỗ trên bàn, cứ 2 nhịp nhận 1 cặp vĩ, đi 1,5 vòng cho nguội rồi sang máy ép */
const SLOTS = 9
const BEAT = BOX_GAP / BOX_SPEED / 2
const STAY = SLOTS * 1.5
const HOP = 0.75

/** Điểm trên đường ovan: u = số vòng tính từ đầu trái, đi qua phía sau trước */
function ovalPoint(u: number, r = RAD) {
  let d = (((u % 1) + 1) % 1) * LAP
  const arc = (Math.PI * RAD) / 2
  const at = (px: number, py: number) => ({ x: r2(CX + px), y: r2(CY + py * SQUASH), back: py < 0 })
  if (d < arc) {
    const a = Math.PI + d / RAD
    return at(-HALF + Math.cos(a) * r, Math.sin(a) * r)
  }
  d -= arc
  if (d < 2 * HALF) return at(-HALF + d, -r)
  d -= 2 * HALF
  if (d < 2 * arc) {
    const a = -Math.PI / 2 + d / RAD
    return at(HALF + Math.cos(a) * r, Math.sin(a) * r)
  }
  d -= 2 * arc
  if (d < 2 * HALF) return at(HALF - d, r)
  d -= 2 * HALF
  const a = Math.PI / 2 + d / RAD
  return at(-HALF + Math.cos(a) * r, Math.sin(a) * r)
}

const stadium = (r: number, dy = 0) =>
  `M${CX - HALF} ${r2(CY + dy - r * SQUASH)}H${CX + HALF}A${r} ${r2(r * SQUASH)} 0 0 1 ${CX + HALF} ${r2(CY + dy + r * SQUASH)}H${CX - HALF}A${r} ${r2(r * SQUASH)} 0 0 1 ${CX - HALF} ${r2(CY + dy - r * SQUASH)}Z`

const ROLLERS = Array.from({ length: 58 }, (_, i) => ({
  a: ovalPoint(i / 58, RAD - TRACK + 2),
  b: ovalPoint(i / 58, RAD + TRACK - 2),
}))

/** Cốm ướt trắng kem → vàng → nâu hổ phách khi khô */
// Màu mủ theo màn lò trực tiếp: vào lò trắng ngà → nóng cam → qua quạt nguội thành nâu
const DRY_RAMP: [number, number[]][] = [[0, [226, 209, 170]], [0.13, [214, 176, 118]], [0.33, [232, 138, 52]], [0.7, [240, 130, 36]], [0.83, [214, 112, 32]], [1, [146, 88, 42]]]
function dryColor(k: number, shade = 1) {
  const at = clamp01(k)
  let i = 1
  while (i < DRY_RAMP.length - 1 && at > DRY_RAMP[i][0]) i++
  const [a, from] = DRY_RAMP[i - 1]
  const [b, to] = DRY_RAMP[i]
  const u = clamp01((at - a) / (b - a))
  return `rgb(${from.map((v, n) => Math.round(Math.min(255, lerp(v, to[n], u) * shade))).join(",")})`
}

function Steam({ x, y, t, strength, seed = 0, size = 1 }: { x: number; y: number; t: number; strength: number; seed?: number; size?: number }) {
  if (strength <= 0.02) return null
  return (
    <g>
      {[0, 1, 2, 3, 4].map((i) => {
        const u = (((t * 0.34 + i / 5 + seed * 0.37) % 1) + 1) % 1
        return (
          <ellipse
            key={i}
            cx={r2(x + Math.sin(u * 5 + i * 2 + seed) * 7 * size + (i - 2) * 4 * size)}
            cy={r2(y - u * 62 * size)}
            rx={r2((5 + u * 13) * size)}
            ry={r2((4 + u * 9) * size)}
            fill="#eaf1ef"
            stroke="#bccdc8"
            strokeWidth={0.4}
            opacity={r2(Math.sin(u * Math.PI) * 0.8 * strength)}
          />
        )
      })}
    </g>
  )
}

function DryBox({ x, n, dry, load, opacity, spin, gate }: { x: number; n: number; dry: number; load: number; opacity: number; spin: number; gate: boolean }) {
  const h = 26 * load
  return (
    <g transform={`translate(${r2(x)} ${BOX_Y})`} opacity={r2(opacity)}>
      <text x={BOX_W / 2} y={-3.5} textAnchor="middle" fontSize={7} fontWeight={700} fill={gate ? "#16a34a" : x > OVEN_X - 8 && x < OVEN_X + OVEN_W - 22 ? "#b6c3d6" : "#64748b"}>{n}</text>
      <path d={`M0 0V${BOX_H - 4}q0 4 4 4h${BOX_W - 8}q4 0 4 -4V0`} fill="#1a2740" />
      {h > 1 && <rect x={2} y={r2(BOX_H - 2.5 - h)} width={BOX_W - 4} height={r2(h)} rx={1.6} fill={dryColor(dry)} />}
      {h > 6 && [0, 1].map((k) => <path key={k} d={[0, 1, 2, 3].map((q) => { const i = q * 2 + k; return `M${5 + ((i * 11) % 21)} ${r2(BOX_H - 6 - ((i * 7.3) % (h - 5)))}h.01` }).join("")} stroke={dryColor(dry, k ? 1.12 : 0.86)} strokeWidth={3} strokeLinecap="round" />)}
      <path d={`M0 0V${BOX_H - 4}q0 4 4 4h${BOX_W - 8}q4 0 4 -4V0`} fill="none" stroke={gate ? "#22c55e" : "#94a3b8"} strokeWidth={gate ? 2 : 1.4} />
      <path d={`M${BOX_W / 2} 2V${BOX_H}`} stroke="#94a3b8" strokeWidth={0.9} />
      {[7, 23].map((wx) => (
        <g key={wx} transform={`translate(${wx} ${BOX_H + 5}) rotate(${spin})`}>
          <circle r={3.6} fill="#e2e8f0" stroke="#475569" strokeWidth={1} />
          <path d="M-2.6 0H2.6" stroke="#475569" strokeWidth={0.8} />
        </g>
      ))}
    </g>
  )
}

/** Quạt ly tâm kéo dây đai: vỏ tròn, giá chữ A, motor thấp hơn trên cùng khung đế (theo màn lò trực tiếp) */
function BeltFan({ cx, mx, R, spin, hot }: { cx: number; mx: number; R: number; spin: number; hot?: boolean }) {
  const roof = OVEN_Y - 2
  const skid = R * 0.16
  const base = roof - skid
  const y = roof - skid * 0.55 - R
  const mr = R * 0.34
  const my = base - mr * 1.12
  const fl = R * 0.62
  const x0 = Math.min(cx - R * 0.72, mx - mr * 1.25)
  const x1 = Math.max(cx + R * 0.72, mx + mr * 1.25)
  const ra = R * 0.26
  const rb = mr * 0.92
  const th = Math.atan2(my - y, mx - cx)
  const al = Math.acos((ra - rb) / Math.hypot(mx - cx, my - y))
  const pt = (px: number, py: number, q: number, a: number) => `${r2(px + q * Math.cos(a))} ${r2(py + q * Math.sin(a))}`
  const w = R / 34
  const blade = `M0 0c${r2(fl * 0.1)} ${r2(-fl * 0.52)} ${r2(fl * 0.7)} ${r2(-fl * 0.7)} ${r2(fl * 0.58)} ${r2(-fl * 0.26)}s${r2(-fl * 0.28)} ${r2(fl * 0.28)} ${r2(-fl * 0.58)} ${r2(fl * 0.26)}z`
  return (
    <g strokeLinejoin="round">
      <rect x={r2(x0)} y={r2(base)} width={r2(x1 - x0)} height={r2(skid)} rx={1} fill="#475569" stroke="#94a3b8" strokeWidth={w} />
      <circle cx={cx} cy={r2(y)} r={R} fill="#1b2942" stroke="#94a3b8" strokeWidth={w * 1.8} />
      <circle cx={cx} cy={r2(y)} r={r2(R * 0.8)} fill="none" stroke="#3b4d69" strokeWidth={w * 4} />
      {R > 12 && <path d={Array.from({ length: 12 }, (_, i) => `M${r2(cx + R * 0.8 * Math.cos((i * Math.PI) / 6))} ${r2(y + R * 0.8 * Math.sin((i * Math.PI) / 6))}h.01`).join("")} stroke="#cbd5e1" strokeWidth={w * 2} strokeLinecap="round" />}
      <circle cx={cx} cy={r2(y)} r={r2(fl)} fill="#0b1220" stroke="#94a3b8" strokeWidth={w} />
      {hot && <circle cx={cx} cy={r2(y)} r={r2(fl * 0.62)} fill="none" stroke="#fb923c" strokeOpacity={0.35} strokeWidth={r2(fl * 0.5)} />}
      <g transform={`translate(${cx} ${r2(y)}) rotate(${spin})`}>
        {[0, 90, 180, 270].map((a) => <path key={a} d={blade} transform={`rotate(${a})`} fill="#cbd5e1" />)}
      </g>
      <path d={`M${r2(cx - R * 0.5)} ${r2(base)}L${r2(cx - R * 0.2)} ${r2(y + R * 0.16)}H${r2(cx + R * 0.2)}L${r2(cx + R * 0.5)} ${r2(base)}`} fill="none" stroke="#7f8ea6" strokeWidth={r2(R * 0.13)} />
      <circle cx={mx} cy={r2(my)} r={r2(mr)} fill="#3f6797" stroke="#94a3b8" strokeWidth={w} />
      <path d={`M${pt(cx, y, ra, th + al)}A${r2(ra)} ${r2(ra)} 0 1 1 ${pt(cx, y, ra, th - al)}L${pt(mx, my, rb, th - al)}A${r2(rb)} ${r2(rb)} 0 0 1 ${pt(mx, my, rb, th + al)}z`} fill="#5b6f8d" fillOpacity={0.92} stroke="#94a3b8" strokeWidth={w} />
      <circle cx={cx} cy={r2(y)} r={r2(ra * 0.42)} fill="#e2e8f0" />
      <circle cx={mx} cy={r2(my)} r={r2(rb * 0.3)} fill="#e2e8f0" />
    </g>
  )
}

const hoodPath = (h: Hood) => `M${h.low} ${OVEN_Y}V${HOOD_LOW}L${h.peak} ${HOOD_TOP}H${h.wall}V${OVEN_Y}Z`

/** Sương nóng: quạt thổi trong chụp → theo ống xuống → toả dọc buồng, trên và dưới thùng */
function HotAir({ h, t }: { h: Hood; t: number }) {
  const [z0, z1] = h.zone
  const out = h.side > 0 ? z0 : z1
  const back = h.side > 0 ? z1 : z0
  return (
    <g>
      <g clipPath={`url(#cl-s7-hood-${h.name})`}>
        {Array.from({ length: 11 }, (_, i) => {
          const u = (((t * 0.2 + i / 11) % 1) + 1) % 1
          const px = lerp(h.fan - h.side * 12, h.low + h.side * 16, ease(u * 1.15))
          const py = 158 + Math.sin(u * 5 + i * 1.7) * 9 + ease((u - 0.55) / 0.45) * 48
          return <ellipse key={i} cx={r2(px)} cy={r2(py)} rx={r2(15 + u * 8)} ry={r2(9 + u * 5)} fill="url(#cl-s7-fog)" opacity={r2(Math.sin(u * Math.PI) * 0.85)} />
        })}
      </g>
      {[222, 299].map((cy, band) => (
        <g key={cy}>
          <ellipse cx={(z0 + z1) / 2} cy={cy} rx={(z1 - z0) * 0.56} ry={band ? 7 : 17} fill="url(#cl-s7-fog)" opacity={r2(0.75 + Math.sin(t * 1.6 + band * 2) * 0.12)} />
          {Array.from({ length: 5 }, (_, i) => {
            const u = (((t * 0.17 + i / 5 + band * 0.1) % 1) + 1) % 1
            return <ellipse key={i} cx={r2(lerp(out + h.side * 14, back - h.side * 8, u))} cy={r2(cy + Math.sin(u * 7 + i) * (band ? 1 : 4))} rx={22} ry={band ? 5 : 10} fill="url(#cl-s7-fog)" opacity={r2(Math.sin(u * Math.PI) * 0.8)} />
          })}
        </g>
      ))}
    </g>
  )
}

/** Gió nguội thổi xuyên thùng trước cửa ra */
function CoolAir({ x, t }: { x: number; t: number }) {
  return (
    <g>
      {Array.from({ length: 9 }, (_, i) => {
        const u = (((t * 0.55 + i / 9) % 1) + 1) % 1
        return <ellipse key={i} cx={r2(x + Math.sin(i * 2.4) * 8 + Math.sin(t * 3 + i) * 1.5)} cy={r2(210 + u * 86)} rx={2.2} ry={7} fill="#7dd3fc" opacity={r2(Math.sin(u * Math.PI) * 0.6)} />
      })}
    </g>
  )
}

function SlabPair({ x, y, s = 1, opacity = 1 }: { x: number; y: number; s?: number; opacity?: number }) {
  return (
    <g transform={`translate(${r2(x)} ${r2(y)}) scale(${r2(s)})`} opacity={r2(opacity)}>
      <ellipse cy={1} rx={17} ry={3.8} fill="#0f172a" opacity={0.2} />
      {[0, -7].map((dy, li) => (
        <g key={li} transform={`translate(${li ? 0.8 : 0} ${dy})`} stroke="#7d4a1e" strokeWidth={0.5} strokeLinejoin="round">
          <path d="M-15 -6L-10 -10.5H15.5L12 -6Z" fill={li ? "#c58440" : "#a56a2e"} />
          <path d="M12 -6L15.5 -10.5V-4.5L12 0.4Z" fill="#74431b" />
          <path d="M-15 -6H12V0.4H-15Z" fill={li ? "#a86c30" : "#935a25"} />
        </g>
      ))}
    </g>
  )
}

// ── STATION 07: LÒ SẤY 30 THÙNG → BÀN XOAY OVAN → MÁY ÉP 150T ──
export function Station07Drying({ x, active, opacity, flowTime: t }: StationProps) {
  const headBox = Math.floor((t * BOX_SPEED) / BOX_GAP)
  const boxes = Array.from({ length: 18 }, (_, i) => headBox + 1 - i).map((j) => ({ j, x: FIRST_X + t * BOX_SPEED - (j - 1) * BOX_GAP }))

  // Nhịp bàn xoay khớp đúng lúc từng thùng tới chỗ dỡ
  const beat = (t - (UNLOAD_X - FIRST_X - BOX_GAP) / BOX_SPEED) / BEAT
  const lastEven = Math.floor((beat + HOP) / 2) * 2
  const items = Array.from({ length: 9 }, (_, i) => lastEven - i * 2)
    .map((n) => ({ n, age: beat - n }))
    .filter((it) => it.age > -HOP && it.age < STAY + HOP)
    .map((it) => {
      if (it.age < 0) {
        const k = ease(1 + it.age / HOP)
        const to = ovalPoint(0)
        return { ...it, x: lerp(UNLOAD_X + BOX_W / 2, to.x, k), y: lerp(268, to.y, k) - Math.sin(k * Math.PI) * 40, back: false, s: 1 }
      }
      if (it.age > STAY) {
        const k = ease((it.age - STAY) / HOP)
        const from = ovalPoint(0.5)
        return { ...it, x: lerp(from.x, 917, k), y: lerp(from.y, 290, k) - Math.sin(k * Math.PI) * 30, back: false, s: 1 }
      }
      const q = ovalPoint(it.age / SLOTS)
      return { ...it, ...q, s: 1 + ((q.y - CY) / 24) * 0.09 }
    })
    .sort((a, b) => a.y - b.y)

  // Máy ép: mỗi cặp vĩ vào khuôn → ép → ra bành 35 kg
  const c = ((((beat - STAY - HOP) / 2) % 1) + 1) % 1
  const ram = c > 0.08 && c < 0.62 ? Math.sin(((c - 0.08) / 0.54) * Math.PI) * 28 : 0
  const loadOpacity = r2(c > 0.8 ? 1 - clamp01((c - 0.8) / 0.14) : clamp01(c / 0.03))

  const dryAt = (bx: number) => clamp01((bx + BOX_W / 2 - OVEN_X) / OVEN_W)
  const renderBox = (b: (typeof boxes)[number]) => (
    <DryBox
      key={b.j}
      x={b.x}
      n={((((b.j - 1) % 90) + 90) % 90) + 1}
      spin={Math.round((t * BOX_SPEED * 16) % 360)}
      gate={b.x > OVEN_X + OVEN_W - BOX_W * 0.7 && b.x < UNLOAD_X}
      dry={dryAt(b.x)}
      load={1 - ease((b.x - UNLOAD_X + 6) / 12)}
      opacity={Math.min(ease((b.x + 20) / 24), 1 - ease((b.x - UNLOAD_X - 6) / 18))}
    />
  )
  const front = items.filter((it) => !it.back)
  const spin = r2((t * 420) % 360)

  return (
    <g transform={`translate(${x}, 0)`} opacity={opacity} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
      <defs>
        <linearGradient id="cl-s7-heat" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#1b2338" />
          <stop offset="18%" stopColor="#4a2a1c" />
          <stop offset="50%" stopColor="#5a2d18" />
          <stop offset="78%" stopColor="#4a2618" />
          <stop offset="88%" stopColor="#1b2b44" />
          <stop offset="100%" stopColor="#12405e" />
        </linearGradient>
        <linearGradient id="cl-s7-hood" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#33466a" />
          <stop offset="100%" stopColor="#1a2740" />
        </linearGradient>
        <radialGradient id="cl-s7-fog">
          <stop offset="0%" stopColor="#ffb054" stopOpacity={0.95} />
          <stop offset="55%" stopColor="#f58a2a" stopOpacity={0.45} />
          <stop offset="100%" stopColor="#f58a2a" stopOpacity={0} />
        </radialGradient>
        {HOODS.map((h) => <clipPath key={h.name} id={`cl-s7-hood-${h.name}`}><path d={hoodPath(h)} /></clipPath>)}
        <linearGradient id="cl-s7-rim" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#64748b" />
          <stop offset="30%" stopColor="#dbe4ec" />
          <stop offset="60%" stopColor="#94a3b8" />
          <stop offset="100%" stopColor="#475569" />
        </linearGradient>
      </defs>

      {/* Ống khói quạt thải ở đầu vào */}
      <Steam x={117} y={104} t={t} strength={0.9} seed={3} size={1.25} />
      <g fill="#33435c" stroke="#94a3b8" strokeWidth={1.2} strokeLinejoin="round">
        <rect x={111} y={104} width={12} height={OVEN_Y - 104} />
        <path d={`M88 ${OVEN_Y}V${OVEN_Y - 6}L98 ${OVEN_Y - 20}V${OVEN_Y}Z`} />
        <rect x={98} y={OVEN_Y - 27} width={25} height={27} rx={1.5} />
      </g>
      <circle cx={110} cy={OVEN_Y - 13.5} r={10} fill="#0b1220" stroke="#64748b" strokeWidth={1.2} />
      <g transform={`translate(110 ${OVEN_Y - 13.5}) rotate(${spin})`}>
        {[0, 90, 180, 270].map((a) => <path key={a} d="M0 0c.9 -4.700 6.300 -6.300 5.200 -2.300s-2.500 2.500 -5.200 2.300z" transform={`rotate(${a})`} fill="#e2e8f0" />)}
      </g>

      {/* Hai chụp gió nóng T1, T2 */}
      {HOODS.map((h) => <path key={h.name} d={hoodPath(h)} fill="url(#cl-s7-hood)" stroke="#64748b" strokeWidth={1.3} />)}

      {/* Thân lò cắt dọc, thấy thùng bên trong */}
      <rect x={OVEN_X} y={OVEN_Y} width={OVEN_W} height={FLOOR_Y - OVEN_Y} fill="#141d30" />
      <rect x={OVEN_X} y={OVEN_Y} width={OVEN_W} height={FLOOR_Y - OVEN_Y} fill="url(#cl-s7-heat)" />
      {HOODS.map((h) => <HotAir key={h.name} h={h} t={t} />)}
      {HOODS.map((h) => <BeltFan key={h.name} cx={h.fan} mx={h.motor} R={23} spin={spin * h.side} hot />)}
      {[420, 448].map((fx) => <BeltFan key={fx} cx={fx} mx={fx + 11.5} R={8.5} spin={spin} />)}

      {/* Đường ray thùng sấy */}
      <rect x={8} y={FLOOR_Y - 3} width={518} height={3} fill="#64748b" />
      {boxes.map(renderBox)}
      <CoolAir x={420} t={t} />
      <CoolAir x={448} t={t + 0.7} />

      {/* Vỏ lò và vách ngăn */}
      <path d={`M${OVEN_X} 243V${OVEN_Y}H${OVEN_X + OVEN_W}V243${WALLS.map((w) => `M${w} ${OVEN_Y}V243`).join("")}`} fill="none" stroke={active ? "#a8b5c8" : "#94a3b8"} strokeWidth={4.5} strokeLinejoin="round" />
      {HOODS.map((h) => <text key={h.name} x={h.fan} y={HOOD_TOP - 7} textAnchor="middle" fontSize={13} fontWeight={800} fill="#ea580c">{h.name}</text>)}
      <text x={434} y={OVEN_Y - 25} textAnchor="middle" fontSize={7.4} fontWeight={700} fill="#334155">Quạt nguội</text>
      <text x={106} y={OVEN_Y - 33} textAnchor="end" fontSize={7.4} fontWeight={700} fill="#334155">Quạt thải</text>
      <EquipmentTag x={276} y={82} label="LÒ SẤY 30 THÙNG" active={active} width={104} />

      {/* Khói bốc khi thùng ra lò */}
      {boxes
        .filter((b) => b.x > OVEN_X + OVEN_W - 24)
        .map((b) => (
          <Steam key={b.j} x={b.x + BOX_W / 2} y={256} t={t} seed={b.j % 7} size={0.95} strength={ease((b.x - OVEN_X - OVEN_W + 24) / 20) * (1 - ease((b.x - UNLOAD_X - 4) / 20))} />
        ))}

      {/* ── Bàn xoay ovan ── */}
      <ellipse cx={CX} cy={FLOOR_Y} rx={HALF + RAD + TRACK} ry={5} fill="#1c3a32" opacity={0.14} />
      {[-118, -60, 0, 60, 118].map((dx) => (
        <g key={dx}>
          <rect x={CX + dx - 3.5} y={CY + 18} width={7} height={FLOOR_Y - CY - 18} fill="#64748b" stroke="#334155" strokeWidth={0.7} />
          <rect x={CX + dx - 7} y={FLOOR_Y - 3} width={14} height={3} fill="#1e293b" />
        </g>
      ))}
      <rect x={CX - 42} y={CY + 28} width={24} height={14} rx={2} fill="#2f8f6b" stroke="#1c3a32" strokeWidth={0.8} />
      <path d={stadium(RAD + TRACK + 3, 8)} fill="url(#cl-s7-rim)" stroke="#334155" strokeWidth={1} />
      <path d={stadium(RAD + TRACK + 3)} fill="#e2e8f0" stroke="#334155" strokeWidth={1.2} />
      <path d={stadium(RAD + TRACK)} fill="#334155" />
      {ROLLERS.map((q, i) => (
        <g key={i} strokeLinecap="round">
          <line x1={q.a.x} y1={q.a.y} x2={q.b.x} y2={q.b.y} stroke="#94a3b8" strokeWidth={3.4} />
          <line x1={q.a.x} y1={r2(q.a.y - 0.7)} x2={q.b.x} y2={r2(q.b.y - 0.7)} stroke="#f8fafc" strokeWidth={0.9} />
        </g>
      ))}
      <path d={stadium(RAD - TRACK)} fill="#dfeee7" stroke="#334155" strokeWidth={1.1} />
      {items.filter((it) => it.back).map((it) => <SlabPair key={it.n} x={it.x} y={it.y} s={it.s} />)}
      <rect x={CX - 3} y={CY - 30} width={6} height={30} fill="#64748b" stroke="#334155" strokeWidth={0.6} />
      <rect x={CX - 25} y={CY - 42} width={50} height={16} rx={3} fill="#0f172a" stroke="#475569" strokeWidth={1} />
      <text x={CX} y={CY - 30.5} textAnchor="middle" fill="#5eead4" fontSize="9" fontWeight="800" fontFamily="ui-monospace, monospace">35,0 kg</text>
      {front.map((it) => <SlabPair key={it.n} x={it.x} y={it.y} s={it.s} opacity={it.age > STAY ? 1 - ease((it.age - STAY - HOP * 0.8) / (HOP * 0.2)) : 1} />)}
      {items.filter((it) => it.age < 4).map((it) => <Steam key={it.n} x={it.x} y={it.y - 14} t={t} seed={it.n % 5} size={0.7} strength={0.7 * (1 - clamp01(it.age / 4))} />)}
      <EquipmentTag x={CX} y={172} label="BÀN XOAY RULO" sub="2 vĩ chồng nhau" active={active} width={96} />

      <TechPress150T x={862} floorY={FLOOR_Y} ramStroke={ram} fused={c > 0.35} active={active} loadOpacity={loadOpacity} />
      <TechKpiChip x={858} y={58} value="150T → 35 kg" label="Ép 2 vĩ thành 1 bành" tone="amber" width={118} />
    </g>
  )
}
