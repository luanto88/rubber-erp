"use client"

import { memo } from "react"
import { clamp01, lerp, pseudoRand } from "./types"

// Cụm máy cán + băm dùng chung cho Bước 05 (cán thô) và Bước 06 (cán tinh).
// Hình học lấy từ cung_cap_dl/mo-phong-khu-05-can-bam-tho.html (bản đã duyệt): băng tải dốc vượt miệng máy,
// tờ mủ kéo căng vào khe trục, vắt qua trục nhỏ rồi lọt vào khe dao vát / rô-to băm.
// Toạ độ nội bộ: sàn ở y = 430; <MillingLine> tự co về sàn của xưởng.

type Pt = { x: number; y: number }
type Sample = Pt & { nx: number; ny: number }
type Path = { length: number; marks: Record<string, number>; at: (s: number) => Sample }
type Machine = { label: string; x: number; y: number; w: number; h: number; rolls: number[][] }
type Crumb = { s0: number; off: number; r: number; rot: number; sides: number; tone: number }

const TAU = Math.PI * 2
const FLOOR = 430
const HOUSE_BOTTOM = 340
const BELT_LOW = 384
/** Vận tốc chung (đơn vị/giây) của tờ mủ, gờ băng tải và mặt trục cán */
const SPEED = 27
/** Tim tờ mủ cách tim băng tải */
const LIFT = 8

const P = (x: number, y: number): Pt => ({ x, y })
const r1 = (v: number) => Math.round(v * 10) / 10
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

class PathBuilder {
  private pts: (Pt & { s: number })[]
  private marks: Record<string, number> = {}

  constructor(start: Pt) {
    this.pts = [{ ...start, s: 0 }]
  }
  private get last() {
    return this.pts[this.pts.length - 1]
  }
  to(p: Pt) {
    const q = this.last
    const d = Math.hypot(p.x - q.x, p.y - q.y)
    if (d > 0.01) this.pts.push({ x: p.x, y: p.y, s: q.s + d })
    return this
  }
  line(p: Pt) {
    const a = this.last
    for (let i = 1; i <= 24; i++) this.to(P(lerp(a.x, p.x, i / 24), lerp(a.y, p.y, i / 24)))
    return this
  }
  curve(c1: Pt, c2: Pt, p: Pt) {
    const a = this.last
    for (let i = 1; i <= 32; i++) {
      const t = i / 32
      const m = 1 - t
      const k = [m * m * m, 3 * m * m * t, 3 * m * t * t, t * t * t]
      this.to(P(k[0] * a.x + k[1] * c1.x + k[2] * c2.x + k[3] * p.x, k[0] * a.y + k[1] * c1.y + k[2] * c2.y + k[3] * p.y))
    }
    return this
  }
  arc(c: Pt, r: number, a0: number, a1: number) {
    for (let i = 0; i <= 24; i++) {
      const a = lerp(a0, a1, i / 24)
      this.to(P(c.x + Math.cos(a) * r, c.y + Math.sin(a) * r))
    }
    return this
  }
  mark(name: string) {
    this.marks[name] = this.last.s
    return this
  }
  done(): Path {
    const { pts, marks } = this
    const length = this.last.s
    const table: Sample[] = []
    let k = 0
    for (let s = 0; s <= Math.ceil(length) + 1; s++) {
      const v = Math.min(s, length)
      while (k < pts.length - 2 && pts[k + 1].s < v) k++
      const a = pts[k]
      const b = pts[k + 1]
      const d = b.s - a.s
      const t = clamp01((v - a.s) / d)
      table.push({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), nx: -(b.y - a.y) / d, ny: (b.x - a.x) / d })
    }
    return {
      length,
      marks,
      at: (s) => {
        const v = Math.max(0, Math.min(s, length))
        const i = Math.floor(v)
        const t = v - i
        const a = table[i]
        const b = table[i + 1]
        return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), nx: lerp(a.nx, b.nx, t), ny: lerp(a.ny, b.ny, t) }
      },
    }
  }
}

const at = (m: Pt, x: number, y: number) => P(m.x + x, m.y + y)

/** Góc pháp tuyến phía trên của đoạn căng thẳng nối 2 vòng tròn */
function tautAngle(c1: Pt, ra: number, c2: Pt, rb: number) {
  const dx = c2.x - c1.x
  const dy = c2.y - c1.y
  return Math.atan2(dy, dx) - Math.acos((ra - rb) / Math.hypot(dx, dy))
}

function makeBelt(x0: number, bend: number, end: Pt): Path {
  const d = Math.hypot(end.x - bend, end.y - BELT_LOW)
  const ux = (end.x - bend) / d
  const uy = (end.y - BELT_LOW) / d
  return new PathBuilder(P(x0, BELT_LOW))
    .line(P(bend - 26, BELT_LOW))
    .curve(P(bend - 10, BELT_LOW), P(bend + ux * 10, BELT_LOW + uy * 10), P(bend + ux * 26, BELT_LOW + uy * 26))
    .line(end)
    .done()
}

function polyline(path: Path, s0 = 0, s1 = path.length, step = 4) {
  let d = ""
  for (let s = s0; s < s1; s += step) {
    const p = path.at(s)
    d += `${d ? "L" : "M"}${r1(p.x)} ${r1(p.y)}`
  }
  const e = path.at(s1)
  return `${d}L${r1(e.x)} ${r1(e.y)}`
}

function makeCrumbs(length: number, spacing: number, seed: number): Crumb[] {
  const n = Math.round(length / spacing)
  return Array.from({ length: n }, (_, i) => ({
    s0: (i * length) / n,
    off: pseudoRand(seed + i * 7) - 0.5,
    r: pseudoRand(seed + i * 13),
    rot: pseudoRand(seed + i * 17) * TAU,
    sides: 4 + Math.floor(pseudoRand(seed + i * 19) * 2),
    tone: Math.floor(pseudoRand(seed + i * 23) * 4),
  }))
}

export type MillingConfig = {
  threeRoll: string
  mills: string[]
  crumbler: string
  screen: string
  /** Cỡ hạt đầu vào / sau máy 3 trục / cuối cụm cán */
  grain: [number, number, number]
  /** Bề dày tờ mủ tương ứng */
  sheet: [number, number, number]
  /** Cỡ cốm sau máy băm */
  crumb: number
  tones: [string, string, string, string]
  sheetFill: string
  sheetEdge: string
  /** Cuối sàn rung: băng tải ra hoặc rơi vào thùng sấy */
  exit: "belt" | "box"
}

const MILL_PITCH = 268
/** Mặt băng tải ngang sau sàn rung */
const EXIT_Y = 243

function buildLine(cfg: MillingConfig) {
  const m3: Machine = {
    label: cfg.threeRoll, x: 112, y: 242, w: 152, h: 98,
    rolls: [[76, 22, 18, 12, -1, 1], [39.5, 66, 30, 16, 1, 0], [112.5, 66, 30, 16, -1, 0]],
  }
  const mills: Machine[] = cfg.mills.map((label, i) => ({
    label, x: 400 + i * MILL_PITCH, y: 248, w: 132, h: 92,
    rolls: [[40, 60, 27, 15, 1, 0], [95, 38, 27, 15, -1, 1]],
  }))
  const machines = [m3, ...mills]
  const shift = (cfg.mills.length - 2) * MILL_PITCH
  const shr = { label: cfg.crumbler, x: 986 + shift, y: 172, w: 144, h: 116 }
  const tank = { x: 950 + shift, y: 360, w: 216, h: 70, level: 373 }
  const drain = { x: 1341 + shift, y: 384, w: 180, h: 46, level: 393 }
  const pump = { x: 1220 + shift, y: 386, r: 21 }
  const sx = 1336 + shift

  const feedHead = at(m3, 20, 8)
  // Băng cấp liệu nằm ngang, nối thẳng với băng tải ngang của công đoạn trước
  const feedBelt = new PathBuilder(P(-60, feedHead.y)).line(feedHead).done()
  const heads = [...mills.map((m) => at(m, 32, 12)), at(shr, 20, 28)]
  const belts = machines.map((m, i) => makeBelt(m.x + (i ? 46 : 48), m.x + m.w + 14, heads[i]))

  const onBelt = (b: Path, s: number) => {
    const p = b.at(s)
    return P(p.x - p.nx * LIFT, p.y - p.ny * LIFT)
  }
  const beltUp = (b: Path) => {
    const p = b.at(b.length)
    return Math.atan2(-p.ny, -p.nx)
  }
  const LAND = 22
  const climb = (path: PathBuilder, b: Path, from = LAND) => {
    for (let s = from; s < b.length; s += 3) path.to(onBelt(b, s))
    return path.to(onBelt(b, b.length))
  }
  const pull = (path: PathBuilder, head: Pt, b: Path, nip: Pt) =>
    path.arc(head, LIFT, beltUp(b), tautAngle(head, LIFT, nip, 0)).line(nip)
  const land = belts.map((b) => onBelt(b, LAND))

  // Đường A: băng cấp liệu -> máy 3 trục -> các máy cán -> vắt qua trục nhỏ -> khe dao / rô-to
  const a = climb(new PathBuilder(onBelt(feedBelt, 0)), feedBelt, 2).mark("edge")
  pull(a, feedHead, feedBelt, at(m3, 61.6, 39.4))
    .curve(at(m3, 70, 45), at(m3, 76, 55), at(m3, 76, 68))
    .curve(at(m3, 76, 112), P(land[0].x - 14, land[0].y), land[0])
    .mark("b1")
  climb(a, belts[0]).mark("b1end")
  mills.forEach((m, i) => {
    pull(a, heads[i], belts[i], at(m, 67.5, 49)).curve(at(m, 77, 74), P(land[i + 1].x - 16, land[i + 1].y), land[i + 1])
    climb(a, belts[i + 1])
  })
  const feed = at(shr, 34.5, 63)
  const rotor = at(shr, 98, 56)
  const feedR = 20.9
  const knife = (142 * Math.PI) / 180
  const gapR = Math.hypot(rotor.x - feed.x, rotor.y - feed.y) - feedR
  const tilt = Math.atan2(feed.y - rotor.y, rotor.x - feed.x)
  const lastBelt = belts[belts.length - 1]
  const lastHead = heads[heads.length - 1]
  const aIn = tautAngle(lastHead, LIFT, feed, feedR)
  const pathA = a
    .arc(lastHead, LIFT, beltUp(lastBelt), aIn)
    .line(P(feed.x + Math.cos(aIn) * feedR, feed.y + Math.sin(aIn) * feedR))
    .arc(feed, feedR, aIn, -tilt)
    .arc(rotor, gapR, Math.PI - tilt, knife - 0.08)
    .done()

  // Đường B: mặt vát dao -> bể -> bơm cốm -> ống -> sàn rung -> băng tải ra / thùng sấy
  const dropX = shr.x + 98
  const b = new PathBuilder(P(rotor.x + Math.cos(knife) * gapR, rotor.y + Math.sin(knife) * gapR))
    .arc(rotor, gapR, knife, (108 * Math.PI) / 180)
    .curve(P(dropX - 4, shr.y + 101), P(dropX, shr.y + 106), P(dropX, shr.y + 122))
    .mark("out")
    .line(P(dropX, tank.level))
    .mark("water")
    .curve(P(dropX, 392), P(dropX + 34, pump.y), P(tank.x + tank.w - 6, pump.y))
    .mark("suction")
    .line(P(pump.x + 2, pump.y))
    .line(P(sx - 48, 192))
    .curve(P(sx - 44, 180), P(sx - 41, 179), P(sx - 31, 179))
    .line(P(sx, 179))
    .mark("pipeEnd")
    .curve(P(sx + 10, 179), P(sx + 10, 189), P(sx + 20, 190.5))
    .mark("screen")
    .line(P(sx + 194, 214.5))
    .mark("screenEnd")
  if (cfg.exit === "belt") b.curve(P(sx + 208, 217), P(sx + 210, EXIT_Y), P(sx + 226, EXIT_Y)).line(P(sx + 344, EXIT_Y))
  else b.curve(P(sx + 222, 219), P(sx + 262, 250), P(sx + 268, 376))
  const pathB = b.done()

  const shrinkFrom = pathA.marks.edge - 25
  const shrinkTo = pathA.marks.b1 + (pathA.marks.b1end - pathA.marks.b1) / 3
  const taper = (v: [number, number, number]) => (s: number) =>
    lerp(v[0], lerp(v[1], v[2], clamp01((s - shrinkTo) / (pathA.length - shrinkTo))), smooth(shrinkFrom, shrinkTo, s))
  const grainAt = taper(cfg.grain)
  const sheetAt = taper(cfg.sheet)

  // Tờ mủ: các khúc nối nhau, bề dày giảm từng chút nên mắt không thấy bậc
  const SEG = 60
  const sheetSegments: { d: string; w: number }[] = []
  for (let s = 0; s < pathA.length; s += SEG) {
    const e = Math.min(pathA.length, s + SEG)
    sheetSegments.push({ d: polyline(pathA, s, e, 5), w: r1(sheetAt((s + e) / 2)) })
  }

  const mB = pathB.marks
  const spreadAt = (s: number) => {
    if (s < mB.out) return lerp(3, 12, smooth(mB.out * 0.55, mB.out, s))
    if (s < mB.water) return lerp(12, 32, (s - mB.out) / (mB.water - mB.out))
    if (s < mB.suction) return lerp(32, 9, smooth(mB.water, mB.suction, s))
    if (s < mB.pipeEnd) return 9
    return cfg.exit === "box" && s > mB.screenEnd ? lerp(7, 34, clamp01((s - mB.screenEnd) / 150)) : 7
  }

  return {
    cfg, machines, shr, tank, drain, pump, sx, feed, rotor, dropX, feedBelt, belts, pathA, pathB,
    grainAt, sheetAt, spreadAt, sheetSegments,
    beltShapes: [feedBelt, ...belts].map((belt) => ({ belt, d: polyline(belt, 0, belt.length, 5) })),
    pipe: polyline(pathB, mB.suction, mB.pipeEnd, 5),
    screenBed: polyline(pathB, mB.pipeEnd - 2, cfg.exit === "belt" ? pathB.length : mB.screenEnd, 5),
    crumbsA: makeCrumbs(pathA.length, 3.6, 100),
    crumbsB: makeCrumbs(pathB.length, 1.7, 5000),
    crumbsFall: makeCrumbs(mB.suction, 0.8, 9000),
    drops: Array.from({ length: 16 }, (_, i) => ({ phase: i / 16, dx: (pseudoRand(i * 41) - 0.5) * 118 })),
  }
}

type Line = ReturnType<typeof buildLine>

/** Gom mọi hạt cùng màu vào 1 <path>: hơn 1.000 hạt mà chỉ tốn 4 phần tử SVG */
function crumbPaths(line: Line, t: number): string[] {
  const { pathA, pathB, cfg } = line
  const out = ["", "", "", ""]
  const shift = t * SPEED
  const put = (x: number, y: number, r: number, c: Crumb) => {
    let d = ""
    for (let i = 0; i < c.sides; i++) {
      const a = c.rot + (i / c.sides) * TAU
      const k = i % 2 ? r : r * 0.82
      d += `${i ? "L" : "M"}${r1(x + Math.cos(a) * k)} ${r1(y + Math.sin(a) * k)}`
    }
    out[c.tone] += `${d}Z`
  }
  for (const c of line.crumbsA) {
    const s = (c.s0 + shift) % pathA.length
    const p = pathA.at(s)
    const o = c.off * line.sheetAt(s)
    put(p.x + p.nx * o, p.y + p.ny * o, line.grainAt(s) * (0.88 + c.r * 0.3), c)
  }
  const m = pathB.marks
  const putB = (c: Crumb, length: number) => {
    const s = (c.s0 + shift) % length
    const p = pathB.at(s)
    const o = c.off * line.spreadAt(s)
    let y = p.y + p.ny * o
    if (s > m.screen && s < m.screenEnd) y -= Math.abs(Math.sin(t * 18 + c.s0 * 0.9)) * 2.2
    put(p.x + p.nx * o, y, cfg.crumb * (0.85 + c.r * 0.35), c)
  }
  for (const c of line.crumbsFall) putB(c, m.suction)
  for (const c of line.crumbsB) putB(c, pathB.length)
  return out
}

const Teeth = memo(function Teeth({ r, count, size = 5 }: { r: number; count: number; size?: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <rect key={i} x={r - 2} y={-size / 2} width={size + 0.6} height={size} fill="#1e293b" transform={`rotate(${(i * 360) / count})`} />
      ))}
    </>
  )
})

function Roller({ x, y, r, teeth, dir, dark, t }: { x: number; y: number; r: number; teeth: number; dir: number; dark: boolean; t: number }) {
  const deg = (((dir * t * SPEED) / r) * 180) / Math.PI
  return (
    <g transform={`translate(${x} ${y}) rotate(${r1(deg % 360)})`}>
      <Teeth r={r} count={teeth} />
      <circle r={r} fill={dark ? "#64748b" : "#94a3b8"} stroke="#1e293b" strokeWidth={2.5} />
      <circle r={r * 0.68} fill="none" stroke="#f1f5f9" strokeOpacity={0.45} strokeWidth={1.5} />
      <circle r={r * 0.34} fill="#f8fafc" stroke="#1e293b" strokeWidth={2} />
      <path d={`M${-r * 0.6} 0H${r * 0.6}M0 ${-r * 0.6}V${r * 0.6}`} stroke="#1e293b" strokeWidth={2} />
      <circle r={r * 0.13} fill="#1e293b" />
    </g>
  )
}

function Leg({ x, y, w = 13, to = FLOOR }: { x: number; y: number; w?: number; to?: number }) {
  return (
    <>
      <rect x={x - w / 2} y={y} width={w} height={to - y} fill="#475569" stroke="#1e293b" strokeWidth={1.5} />
      {to === FLOOR && <rect x={x - w / 2 - 6} y={FLOOR - 6} width={w + 12} height={6} fill="#1e293b" />}
    </>
  )
}

function Housing({ m }: { m: { x: number; y: number; w: number; h: number } }) {
  return <rect x={m.x} y={m.y} width={m.w} height={m.h} rx={8} fill="#f4f8fb" stroke="#0f766e" strokeWidth={3} />
}

function Tag({ x, y, label, size = 15 }: { x: number; y: number; label: string; size?: number }) {
  const w = label.length * size * 0.66 + 26
  return (
    <g>
      <rect x={x - w / 2} y={y - size} width={w} height={size * 2} rx={7} fill="#17382f" stroke="#0f766e" strokeWidth={2.5} />
      <text x={x} y={y + size * 0.36} textAnchor="middle" fill="#ffffff" fontSize={size} fontWeight={800}>{label}</text>
    </g>
  )
}

function Tank({ t, level, x, y, w, h, fill, back }: { t: number; level: number; x: number; y: number; w: number; h: number; fill: string; back: string }) {
  let d = `M${x + 2} ${y + h - 2}`
  for (let i = 2; i <= w - 2; i += 9) d += `L${x + i} ${r1(level + Math.sin(i * 0.12 + t * 1.1) * 1.4)}`
  d += `L${x + w - 2} ${level}V${y + h - 2}Z`
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={6} fill={back} />
      <path d={d} fill={fill} />
      <rect x={x} y={y} width={w} height={h} rx={6} fill="none" stroke="#0f766e" strokeWidth={3} />
    </g>
  )
}

export function MillingLine({ line, flowTime: t, live, prefix }: { line: Line; flowTime: number; live: boolean; prefix: string }) {
  const { cfg, machines, shr, tank, drain, pump, sx, feed, rotor, dropX } = line
  const deg = (v: number) => r1((((v * 180) / Math.PI) % 360))
  const belts = line.beltShapes.map(({ belt, d }, bi) => {
    let cleats = ""
    for (let s = (t * SPEED) % 28; s < belt.length - 4; s += 28) {
      const p = belt.at(s)
      cleats += `M${r1(p.x)} ${r1(p.y)}L${r1(p.x - p.nx * 14)} ${r1(p.y - p.ny * 14)}`
    }
    const e = belt.at(belt.length)
    const f = belt.at(0)
    return (
      <g key={bi}>
        <path d={cleats} stroke="#64748b" strokeWidth={4} />
        <path d={d} fill="none" stroke="#1e293b" strokeWidth={12} strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={f.x} cy={f.y} r={3.2} fill="#94a3b8" />
        <circle cx={e.x} cy={e.y} r={3.2} fill="#94a3b8" />
      </g>
    )
  })
  const crumbs = live ? crumbPaths(line, t) : null
  const shake = r1(Math.sin(t * 18) * 0.9)

  return (
    <g>
      {machines.map((m) => (
        <g key={m.label}>
          <Leg x={m.x + 13} y={HOUSE_BOTTOM + 6} />
          <Leg x={m.x + m.w - 13} y={HOUSE_BOTTOM + 6} />
          <rect x={m.x - 2} y={HOUSE_BOTTOM} width={m.w + 4} height={9} fill="#cbd5e1" stroke="#334155" strokeWidth={1.5} />
          <Housing m={m} />
          {m.rolls.map(([x, y, r, teeth, dir, dark], i) => (
            <Roller key={i} x={m.x + x} y={m.y + y} r={r} teeth={teeth} dir={dir} dark={dark === 1} t={t} />
          ))}
        </g>
      ))}

      {/* Máy băm: chân, vỏ, trục nhỏ, dao đế vát theo chiều quay rô-to */}
      <Leg x={shr.x + 12} y={shr.y + shr.h} />
      <Leg x={shr.x + shr.w - 12} y={shr.y + shr.h} />
      <Housing m={shr} />
      <Roller x={feed.x} y={feed.y} r={16} teeth={11} dir={1} dark t={t} />
      <path d={`M${shr.x + 6} ${shr.y + 84}H${shr.x + 62}L${shr.x + 84} ${shr.y + 102}H${shr.x + 6}Z`} fill="#1e293b" />

      {belts}

      <Tank {...tank} t={t} fill={`url(#${prefix}-teal-water)`} back="#e2f3ef" />
      <Tank {...drain} t={t} fill="#b5f0e5" back="#f0fbf8" />

      {/* Nước hồi lưu + ống bơm cốm */}
      <path d={`M${drain.x + 16} 418H${tank.x + tank.w - 8}`} stroke="#a9d8f5" strokeWidth={9} />
      <path d={`M${drain.x + 16} 418H${tank.x + tank.w - 8}`} stroke="#0284c7" strokeWidth={2.5} strokeDasharray="11 9" strokeDashoffset={r1(-t * 12)} />
      <path d={line.pipe} fill="none" stroke="#5fb3a7" strokeWidth={20} strokeLinejoin="round" />
      <path d={line.pipe} fill="none" stroke="#e0f6f1" strokeWidth={15} strokeLinejoin="round" />

      {cfg.exit === "belt" && (
        <g>
          <rect x={sx + 210} y={241} width={130} height={12} rx={5} fill="#1e293b" />
          {[222, 256, 290, 324].map((k) => <circle key={k} cx={sx + k} cy={247} r={2.8} fill="#94a3b8" />)}
        </g>
      )}

      {/* Sàn rung */}
      <Leg x={sx + 24} y={200} w={9} to={drain.y} />
      <Leg x={sx + 168} y={222} w={9} to={drain.y} />
      <g transform={`translate(0 ${shake})`}>
        <path d={`M${sx} 164L${sx + 196} 191V230L${sx} 203Z`} fill="#f1f8fa" stroke="#0f766e" strokeWidth={3} strokeLinejoin="round" />
        <path d={`M${sx + 4} 193.5L${sx + 194} 220`} stroke="#0f766e" strokeWidth={2.5} strokeDasharray="6 4" />
      </g>
      {line.drops.map((w, i) => {
        const p = (w.phase + t * 0.21) % 1
        return <ellipse key={i} cx={r1(sx + 96 + w.dx)} cy={r1(236 + p * 152)} rx={2.2} ry={4.4} fill="#2bb3a3" />
      })}

      {/* Tờ mủ: dải nền liền rồi hạt nổi bên trên */}
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        {line.sheetSegments.map((s, i) => <path key={`e${i}`} d={s.d} stroke={cfg.sheetEdge} strokeWidth={s.w + 1.4} />)}
        {line.sheetSegments.map((s, i) => <path key={`f${i}`} d={s.d} stroke={cfg.sheetFill} strokeWidth={s.w} />)}
        <path d={line.pipe} stroke={cfg.sheetFill} strokeOpacity={0.75} strokeWidth={8} />
        <path d={line.screenBed} stroke={cfg.sheetFill} strokeWidth={6.5} strokeLinecap="butt" />
      </g>
      <path
        d={`M${dropX - 6} ${shr.y + 120}H${dropX + 6}L${dropX + 15} ${tank.level}H${dropX - 15}Z`}
        fill={cfg.sheetFill}
        opacity={0.35}
      />
      {crumbs && (
        <g stroke={cfg.sheetEdge} strokeWidth={0.5} strokeOpacity={0.7}>
          {crumbs.map((d, i) => <path key={i} d={d} fill={cfg.tones[i]} />)}
        </g>
      )}

      {/* Mặt vát dao + rô-to băm */}
      <path d={`M${shr.x + 62} ${shr.y + 85.5}L${shr.x + 82} ${shr.y + 101.5}`} stroke="#e2e8f0" strokeWidth={2} strokeLinecap="round" />
      <g transform={`translate(${rotor.x} ${rotor.y}) rotate(${deg(-t * 2)})`}>
        <Teeth r={36} count={26} />
        <circle r={36} fill="#cbd5e1" stroke="#1e293b" strokeWidth={3} />
        {[0, 60, 120, 180, 240, 300].map((a) => <path key={a} d="M15 0H31" stroke="#64748b" strokeWidth={2} transform={`rotate(${a})`} />)}
        <circle r={13} fill="#f8fafc" stroke="#1e293b" strokeWidth={2} />
        <circle r={5} fill="#0f766e" />
      </g>

      {/* Bơm cốm */}
      <circle cx={pump.x} cy={pump.y} r={pump.r} fill="#17382f" stroke="#0f766e" strokeWidth={3} />
      <g transform={`translate(${pump.x} ${pump.y}) rotate(${deg(t * 2.2)})`}>
        {[0, 90, 180, 270].map((a) => <path key={a} d="M7 0Q13 2 15 8" fill="none" stroke="#5fb3a7" strokeWidth={3} transform={`rotate(${a})`} />)}
        <circle r={8} fill="#2dd4bf" />
      </g>

      {cfg.exit === "box" && <DryingBoxFront x={sx + 206} t={t} color={cfg.sheetFill} edge={cfg.sheetEdge} />}

      {machines.map((m) => <Tag key={m.label} x={m.x + m.w / 2} y={m.y - 28} label={m.label} />)}
      <Tag x={shr.x + shr.w / 2} y={shr.y - 28} label={shr.label} />
      <Tag x={sx + 95} y={136} label={cfg.screen} />
      <rect x={pump.x - 96} y={316} width={100} height={30} rx={6} fill="#ffffff" stroke="#cbd5e1" strokeWidth={2} />
      <text x={pump.x - 46} y={336} textAnchor="middle" fill="#17382f" fontSize={15} fontWeight={700}>BƠM CỐM</text>
      <text x={(drain.x + pump.x) / 2 + 12} y={406} textAnchor="middle" fill="#0369a1" fontSize={14} fontWeight={700}>Nước hồi lưu</text>
    </g>
  )
}

function DryingBoxFront({ x, t, color, edge }: { x: number; t: number; color: string; edge: string }) {
  const w = 158
  // Mặt cốm trong thùng dâng chậm rồi đổi thùng mới
  const fill = (t * 0.06) % 1
  const top = lerp(404, 374, fill)
  return (
    <g>
      <path d={`M${x + 5} 416V${r1(top + 5)}Q${x + w * 0.42} ${r1(top - 9)} ${x + w - 5} ${r1(top + 5)}V416Z`} fill={color} stroke={edge} strokeWidth={1} />
      <path d={`M${x} 368V418H${x + w}V368`} fill="#cbd5e1" fillOpacity={0.38} stroke="#475569" strokeWidth={3.5} strokeLinejoin="round" />
      {[1, 2, 3, 4, 5, 6].map((i) => <path key={i} d={`M${x + (w / 7) * i} 376V416`} stroke="#64748b" strokeWidth={1.8} opacity={0.75} />)}
      <circle cx={x + 24} cy={423} r={6} fill="#1e293b" />
      <circle cx={x + w - 24} cy={423} r={6} fill="#1e293b" />
      <Tag x={x + w / 2} y={336} label="THÙNG SẤY INOX" size={13} />
    </g>
  )
}

export const COARSE_LINE = buildLine({
  threeRoll: "MC-3T1", mills: ["MC-1", "MC-2"], crumbler: "BĂM THÔ", screen: "SÀN RUNG SR-1",
  grain: [2.7, 1.6, 1.35], sheet: [5.6, 3.7, 3.2], crumb: 1.6,
  tones: ["#ecd6a8", "#dfc08a", "#cfa869", "#c0965a"], sheetFill: "#cda76b", sheetEdge: "#8f6a3a",
  exit: "belt",
})

// Cán tinh: tờ mủ mỏng hơn, cốm mịn và sáng màu hơn cán thô
export const FINE_LINE = buildLine({
  threeRoll: "MC-3T2", mills: ["MC-3", "MC-4", "MC-5"], crumbler: "BĂM TINH", screen: "SÀN RUNG SR-2",
  grain: [1.55, 1.05, 0.8], sheet: [4.2, 2.6, 1.9], crumb: 1.05,
  tones: ["#f7e8c6", "#efd9a8", "#e3c68c", "#d6b577"], sheetFill: "#e3c68e", sheetEdge: "#a98350",
  exit: "box",
})

/** Bề rộng thế giới nội bộ để tính tỉ lệ co */
export const COARSE_WORLD_W = 1676
export const FINE_WORLD_W = 1990
export const LINE_FLOOR = FLOOR
