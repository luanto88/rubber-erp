"use client"

import {
  FLOOR_Y,
  FRESH_PALETTE,
  RUBBER_PALETTE,
  TechBayInfoBoard,
  TechDumpTruck,
  TechKpiChip,
  TechRubberPile,
  TechScrewConveyor,
  TechShed,
  TechShredder,
  TechSteelBasket,
  TechWashTank,
  TechWheelLoader,
} from "./industrial-primitives"
import { COARSE_LINE, COARSE_WORLD_W, FINE_LINE, FINE_WORLD_W, LINE_FLOOR, MillingLine } from "./milling-line"
import { clamp01, lerp } from "./types"

type StationProps = {
  x: number
  active: boolean
  opacity: number
  flowTime: number
  p: number
  prefix: string
}

/** 4 hàng cao su chạy về điểm tụ + vệt nắng xuyên tán trên đường đất */
function PlantationRows({ vx, vy, travel }: { vx: number; vy: number; travel: number }) {
  const N = 11
  const rows = Array.from({ length: N }, (_, i) => (i / N + travel) % 1).sort((a, b) => a - b)
  return (
    <g>
      {rows.map((z, i) => {
        const k = z * z
        const y = lerp(vy + 8, 304, k)
        return <ellipse key={`l${i}`} cx={vx + (i % 2 ? 1 : -1) * lerp(4, 70, k)} cy={y} rx={lerp(3, 46, k)} ry={lerp(0.5, 5, k)} fill="#fff3c4" opacity={0.38 * Math.min(1, z * 3)} />
      })}
      {rows.map((z, i) => {
        const k = z * z
        const y = lerp(vy + 8, 304, k)
        const s = lerp(0.2, 1.05, k).toFixed(3)
        const near = lerp(28, 262, k)
        const far = lerp(48, 440, k)
        return (
          <g key={i} opacity={Math.min(1, z * 4)}>
            {[-far, far, -near, near].map((dx) => (
              <use key={dx} href="#cl-tree" transform={`translate(${(vx + dx).toFixed(1)} ${y.toFixed(1)}) scale(${s})`} />
            ))}
          </g>
        )
      })}
    </g>
  )
}

// ── STATION 01: ĐIỀU XE NMCB — 4-PHASE RED-DIRT PLANTATION CINEMA + SỌT NÂNG ĐỔ + RỜI ĐI ──
export function Station01Dispatch({ x, active, opacity, p }: StationProps) {
  // 0.00–0.18: đường đất đỏ giữa 2 hàng cao su
  // 0.18–0.36: rẽ vào lô, tiến về Điểm E1
  // 0.36–0.82: xe chạy chậm vào nhà đội → dừng hẳn → 2 sọt lần lượt được nâng, đổ mủ lên thùng
  // 0.82–1.00: xe đầy rời đi về trạm cân 80T
  const blinkOn = Math.floor(p * 42) % 2 === 0
  const vx = 449
  const vy = 152

  const isP1 = p < 0.18
  const isP2 = p >= 0.18 && p < 0.36
  const isP3 = p >= 0.36 && p < 0.82
  const isP4 = p >= 0.82

  const t1 = clamp01(p / 0.18)
  const t2 = clamp01((p - 0.18) / 0.18)
  const t3All = clamp01((p - 0.36) / 0.46)
  const t4 = clamp01((p - 0.82) / 0.18)

  // Xe vào chậm dần rồi dừng hẳn; chỉ khi đã dừng mới bắt đầu nâng sọt
  const ARRIVE = 0.3
  const arrive = clamp01(t3All / ARRIVE)
  const arriveEase = 1 - Math.pow(1 - arrive, 2.2)
  const dockX = lerp(150, 356, arriveEase)
  const dockWheel = ((dockX - 356) / 8) * (180 / Math.PI)
  const dockNod = arrive >= 1 ? Math.sin(clamp01((t3All - ARRIVE) / 0.05) * Math.PI) * 0.9 : 0
  const t3 = clamp01((t3All - ARRIVE - 0.05) / (1 - ARRIVE - 0.05))

  // Phase 3 sequential basket lift & pour into truck bed
  const b1Lift = t3 < 0.46 ? clamp01(t3 / 0.14) : t3 < 0.56 ? 1 : 0
  const b1Tip = t3 >= 0.14 && t3 < 0.42 ? Math.sin(((t3 - 0.14) / 0.28) * Math.PI) * 58 : 0
  const b1Empty = t3 >= 0.28

  const b2Lift = t3 >= 0.46 && t3 < 0.92 ? clamp01((t3 - 0.46) / 0.14) : 0
  const b2Tip = t3 >= 0.6 && t3 < 0.86 ? Math.sin(((t3 - 0.6) / 0.26) * Math.PI) * 58 : 0
  const b2Empty = t3 >= 0.74

  const truckBedLoad = t3 < 0.14 ? 0 : t3 < 0.3 ? lerp(0, 0.5, (t3 - 0.14) / 0.16) : t3 < 0.6 ? 0.5 : lerp(0.5, 1, clamp01((t3 - 0.6) / 0.22))

  const phaseLabel = isP1
    ? "1/4 · Đường đất đỏ — Đi thẳng"
    : isP2
      ? t2 < 0.5
        ? "2/4 · Rẽ trái vào lô cao su"
        : "2/4 · Tiến về Điểm E1"
      : isP3
        ? arrive < 1
          ? "3/4 · Điểm E1 — Xe chạy chậm vào nhà đội"
          : "3/4 · Điểm E1 — Dừng xe, nâng sọt đổ mủ"
        : "4/4 · Đầy mủ → Trạm cân 80T"

  return (
    <g transform={`translate(${x}, 0)`} opacity={opacity} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
      <defs>
        <clipPath id="cl-s1-cinema">
          <rect x={194} y={76} width={508} height={212} rx={10} />
        </clipPath>
        <linearGradient id="cl-s1-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#8fd6f5" />
          <stop offset="60%" stopColor="#d5f1fb" />
          <stop offset="100%" stopColor="#fdf9e2" />
        </linearGradient>
        <linearGradient id="cl-s1-dirt" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#d3945f" />
          <stop offset="50%" stopColor="#e0a873" />
          <stop offset="100%" stopColor="#c08250" />
        </linearGradient>
        <linearGradient id="cl-s1-grass" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#b9ecb5" />
          <stop offset="100%" stopColor="#7fd092" />
        </linearGradient>
        <radialGradient id="cl-s1-sun">
          <stop offset="0%" stopColor="#fffbe0" />
          <stop offset="30%" stopColor="#fff0a8" stopOpacity={0.85} />
          <stop offset="100%" stopColor="#fff0a8" stopOpacity={0} />
        </radialGradient>
      </defs>

      {/* Left: Compact ERP Dispatch Console */}
      <rect x={14} y={76} width={168} height={212} rx={8} fill="#ffffff" stroke={active ? "#0f766e" : "#cbd5e1"} strokeWidth={active ? 1.8 : 1.2} />
      <rect x={14} y={76} width={168} height={28} rx={8} fill="#1c3a32" />
      <rect x={14} y={92} width={168} height={12} fill="#1c3a32" />
      <circle cx={30} cy={90} r={4.5} fill="#14b8a6" />
      <text x={41} y={93.5} fill="#ffffff" fontSize="7.4" fontWeight="800" letterSpacing="0.04em">ĐIỀU XE · NMCB</text>
      <rect x={140} y={84} width={32} height={12} rx={6} fill="#0d9488" />
      <text x={156} y={92.5} textAnchor="middle" fill="#ffffff" fontSize="5.8" fontWeight="800">LIVE</text>

      {[
        { fx: 22, fy: 114, k: "PHƯƠNG TIỆN", v: "Xe 15B" },
        { fx: 100, fy: 114, k: "PHIÊN BÓC", v: "Phiên A" },
        { fx: 22, fy: 154, k: "TÀI XẾ", v: "BomBa" },
        { fx: 100, fy: 154, k: "ĐIỂM GN", v: "Điểm E1" },
      ].map((f) => (
        <g key={f.k}>
          <rect x={f.fx} y={f.fy} width={72} height={32} rx={5} fill="#f7f9f8" stroke="#d8e2de" strokeWidth={1} />
          <text x={f.fx + 6} y={f.fy + 11} fill="#64748b" fontSize="5.2" fontWeight="700">{f.k}</text>
          <text x={f.fx + 6} y={f.fy + 24} fill="#1c3a32" fontSize="8.2" fontWeight="800">{f.v}</text>
        </g>
      ))}

      <rect x={22} y={196} width={150} height={42} rx={5} fill="#f7f9f8" stroke="#d8e2de" strokeWidth={1} />
      <text x={29} y={208} fill="#64748b" fontSize="5.2" fontWeight="700">LÔ THU HOẠCH (5 LÔ)</text>
      {["A1", "A2", "B1", "B2", "B3"].map((lot, i) => (
        <g key={lot}>
          <rect x={29 + i * 28} y={215} width={23.5} height={15} rx={3} fill="#2f5d52" />
          <text x={40.7 + i * 28} y={225.2} textAnchor="middle" fill="#ffffff" fontSize="6.2" fontWeight="800">{lot}</text>
        </g>
      ))}
      <rect x={22} y={248} width={150} height={28} rx={6} fill="#0f766e" />
      <text x={97} y={265} textAnchor="middle" fill="#ffffff" fontSize="7" fontWeight="800">✓ LỆNH ĐIỀU XE → ĐIỂM E1</text>

      {/* Right: 4-Phase Red-Dirt Plantation Cinema Viewport */}
      <g clipPath="url(#cl-s1-cinema)">
        <rect x={194} y={76} width={508} height={212} fill="url(#cl-s1-sky)" />
        <circle cx={622} cy={104} r={78} fill="url(#cl-s1-sun)" />
        <circle cx={622} cy={104} r={13} fill="#fff7c4" />
        <g fill="#ffffff" opacity={0.85}>
          <ellipse cx={420} cy={102} rx={24} ry={5} />
          <ellipse cx={428} cy={97} rx={13} ry={6} />
          <ellipse cx={530} cy={122} rx={19} ry={4} />
        </g>

        {/* Phase 1: Side-view red-dirt scrolling road between rubber rows */}
        {isP1 && (
          <g>
            <rect x={194} y={164} width={508} height={124} fill="url(#cl-s1-grass)" />
            {/* 3 lớp rừng cao su, lớp xa trôi chậm hơn */}
            {[
              { n: 22, gap: 27, y: 172, s: 0.44, v: 120, o: 0.6 },
              { n: 16, gap: 38, y: 188, s: 0.64, v: 240, o: 0.85 },
              { n: 11, gap: 58, y: 212, s: 0.9, v: 420, o: 1 },
            ].map((row) => (
              <g key={row.y} opacity={row.o}>
                {Array.from({ length: row.n }, (_, i) => {
                  const span = row.n * row.gap
                  const tx = 164 + ((((i * row.gap - t1 * row.v) % span) + span) % span)
                  return <use key={i} href="#cl-tree" transform={`translate(${tx.toFixed(1)} ${row.y}) scale(${row.s})`} />
                })}
              </g>
            ))}
            {/* Red-dirt road */}
            <rect x={194} y={212} width={508} height={52} fill="#b5794a" />
            <rect x={194} y={216} width={508} height={44} fill="url(#cl-s1-dirt)" />
            <rect x={194} y={226} width={508} height={6} fill="#744d28" opacity={0.25} />
            <rect x={194} y={248} width={508} height={6} fill="#744d28" opacity={0.25} />
            {/* Fork sign near end of Phase 1 */}
            {t1 > 0.62 && (
              <g transform={`translate(${lerp(690, 480, (t1 - 0.62) / 0.38)}, 210)`}>
                <rect x={-2} y={-28} width={4} height={28} fill="#5c422e" />
                <rect x={-34} y={-44} width={68} height={18} rx={4} fill="#1c3a32" stroke="#ffffff" strokeWidth={1} />
                <text x={0} y={-32.5} textAnchor="middle" fill="#ffffff" fontSize="6.8" fontWeight="800">↰ Lô cao su</text>
              </g>
            )}
            {/* Dust clouds */}
            {[0, 0.33, 0.66].map((o, i) => {
              const dp = (t1 * 4 + o) % 1
              return <circle key={i} cx={334 - dp * 58} cy={250 - dp * 8} r={5 + dp * 9} fill="#c49a6c" opacity={(1 - dp) * 0.55} />
            })}
            {/* Side-view Truck 15B */}
            <TechDumpTruck x={lerp(280, 386, t1)} y={200} loadLevel={0} wheelAngle={t1 * 560} plate="15B" />
            {t1 > 0.78 && blinkOn && <circle cx={lerp(280, 386, t1) + 92} cy={240} r={4.5} fill="#f59e0b" />}
            {/* Foreground blurred-alpha row */}
            {[0, 1, 2].map((i) => {
              const tx = 194 + (((i * 210 - t1 * 580) % 660) + 660) % 660 - 50
              return (
                <g key={`pfg-${i}`} opacity={0.5}>
                  <use href="#cl-tree" transform={`translate(${tx.toFixed(1)} 306) scale(0.95)`} />
                </g>
              )
            })}
          </g>
        )}

        {/* Phase 2: 1-point perspective red-dirt road (rear view → front view) between 2 rubber rows! */}
        {isP2 && (
          <g>
            <rect x={194} y={vy} width={508} height={136} fill="url(#cl-s1-grass)" />
            <polygon points={`${vx - 20},${vy} ${vx + 20},${vy} ${vx + 220},288 ${vx - 220},288`} fill="url(#cl-s1-dirt)" />
            <PlantationRows vx={vx} vy={vy} travel={t2 * 1.4} />
            {t2 < 0.5 ? (
              /* Rear view of Truck 15B turning left into plantation */
              <g transform={`translate(${vx}, ${lerp(256, 224, t2 * 2)}) scale(${lerp(0.95, 0.65, t2 * 2)})`}>
                <rect x={-36} y={-20} width={14} height={22} rx={3} fill="#1c2623" />
                <rect x={22} y={-20} width={14} height={22} rx={3} fill="#1c2623" />
                <rect x={-38} y={-72} width={76} height={54} rx={5} fill="#1f5a4a" stroke="#11332a" strokeWidth={2} />
                <line x1={0} y1={-70} x2={0} y2={-18} stroke="#11332a" strokeWidth={1.6} />
                <rect x={-18} y={-54} width={36} height={18} rx={3} fill="#ffffff" />
                <text x={0} y={-41} textAnchor="middle" fill="#11332a" fontSize="11" fontWeight="900">15B</text>
                <rect x={-34} y={-28} width={11} height={6} rx={1.5} fill="#dc2626" />
                <rect x={23} y={-28} width={11} height={6} rx={1.5} fill="#dc2626" />
                {blinkOn && <rect x={-34} y={-36} width={10} height={5} rx={1.5} fill="#f59e0b" />}
              </g>
            ) : (
              /* Front view of Truck 15B approaching Điểm E1 */
              <g transform={`translate(${vx}, ${lerp(224, 260, (t2 - 0.5) * 2)}) scale(${lerp(0.66, 0.96, (t2 - 0.5) * 2)})`}>
                <rect x={-36} y={-20} width={14} height={22} rx={3} fill="#1c2623" />
                <rect x={22} y={-20} width={14} height={22} rx={3} fill="#1c2623" />
                <rect x={-40} y={-80} width={80} height={28} rx={5} fill="#1f5a4a" stroke="#11332a" strokeWidth={1.8} />
                <rect x={-34} y={-62} width={68} height={44} rx={6} fill="#f8fafc" stroke="#1c3a32" strokeWidth={1.8} />
                <rect x={-26} y={-54} width={52} height={20} rx={3} fill="#bfe4ed" stroke="#3b5d66" strokeWidth={1.2} />
                <rect x={-30} y={-28} width={10} height={7} rx={1.5} fill="#fef08a" stroke="#ca8a04" strokeWidth={0.8} />
                <rect x={20} y={-28} width={10} height={7} rx={1.5} fill="#fef08a" stroke="#ca8a04" strokeWidth={0.8} />
                <rect x={-14} y={-22} width={28} height={10} rx={2} fill="#1c3a32" />
                <text x={0} y={-14.5} textAnchor="middle" fill="#ffffff" fontSize="7" fontWeight="800">15B</text>
                {t2 > 0.78 && blinkOn && <rect x={20} y={-19} width={9} height={5} rx={1.5} fill="#f59e0b" />}
              </g>
            )}
            {t2 > 0.65 && (
              <g transform="translate(302, 232)">
                <rect x={-2} y={-34} width={4} height={34} fill="#5c422e" />
                <rect x={-32} y={-50} width={64} height={18} rx={4} fill="#1c3a32" stroke="#ffffff" strokeWidth={1} />
                <text x={0} y={-38.5} textAnchor="middle" fill="#ffffff" fontSize="7" fontWeight="800">↰ ĐIỂM E1</text>
              </g>
            )}
          </g>
        )}

        {/* Phase 3: Stopped at Nhà đội E1 — Baskets lift UP high, tilt, POUR, return EMPTY! */}
        {isP3 && (
          <g>
            <rect x={194} y={172} width={508} height={116} fill="url(#cl-s1-grass)" />
            {Array.from({ length: 19 }, (_, i) => (
              <use key={`a${i}`} href="#cl-tree" opacity={0.65} transform={`translate(${198 + i * 28} 184) scale(0.5)`} />
            ))}
            {Array.from({ length: 13 }, (_, i) => (
              <use key={`b${i}`} href="#cl-tree" opacity={0.9} transform={`translate(${206 + i * 42} 204) scale(${0.68 + (i % 3) * 0.05})`} />
            ))}
            {[218, 282, 344, 404, 660, 698].map((tx) => (
              <use key={tx} href="#cl-tree" transform={`translate(${tx} 224) scale(0.86)`} />
            ))}
            <rect x={194} y={222} width={508} height={66} fill="url(#cl-s1-dirt)" />
            {[230, 330, 440, 650].map((lx, i) => (
              <ellipse key={lx} cx={lx} cy={252 + (i % 2) * 18} rx={34} ry={4} fill="#fff3c4" opacity={0.35} />
            ))}

            {/* Realistic Team E1 Shed */}
            <TechShed x={474} y={146} w={152} h={118} label="ĐIỂM E1 · NHÀ ĐỘI" roofColor="#1c3a32" active={active} />

            {/* Bụi đường tan dần khi xe chậm lại */}
            {arrive < 1 &&
              [0, 0.33, 0.66].map((o, i) => {
                const dp = (t3All * 14 + o) % 1
                return <circle key={i} cx={dockX - 4 - dp * 34} cy={262 - dp * 9} r={3 + dp * 8} fill="#dcae80" opacity={(1 - dp) * 0.6 * (1 - arrive)} />
              })}
            <TechDumpTruck x={dockX} y={206} loadLevel={truckBedLoad} wheelAngle={dockWheel} rotateDeg={dockNod} plate="15B" />
            {/* Đèn phanh */}
            {arrive > 0.45 && t3 < 0.08 && <circle cx={dockX - 1} cy={250} r={4} fill="#ef4444" opacity={0.85} />}

            {/* Basket 1: lifts UP high -> tilts 58° -> pours -> returns EMPTY! */}
            <TechSteelBasket
              x={lerp(504, 396, b1Lift)}
              y={lerp(228, 168, Math.sin((b1Lift * Math.PI) / 2))}
              scale={0.95}
              filled={!b1Empty}
              rotateDeg={-b1Tip}
            />
            {b1Tip > 20 &&
              Array.from({ length: 11 }, (_, i) => {
                const ft = ((t3 * 15 + i / 11) % 1 + 1) % 1
                return <ellipse key={i} cx={398 - ft * 13 + ((i * 7) % 5) * 3 - 6} cy={186 + ft * ft * 38} rx={3.2} ry={2.2} fill={RUBBER_PALETTE[i % RUBBER_PALETTE.length]} stroke="#5c2b0c" strokeWidth={0.3} />
              })}

            {/* Basket 2: lifts UP high -> tilts 58° -> pours -> returns EMPTY! */}
            <TechSteelBasket
              x={lerp(552, 396, b2Lift)}
              y={lerp(228, 168, Math.sin((b2Lift * Math.PI) / 2))}
              scale={0.95}
              filled={!b2Empty}
              rotateDeg={-b2Tip}
            />
            {b2Tip > 20 &&
              Array.from({ length: 11 }, (_, i) => {
                const ft = ((t3 * 15 + i / 11) % 1 + 1) % 1
                return <ellipse key={i} cx={398 - ft * 13 + ((i * 7) % 5) * 3 - 6} cy={186 + ft * ft * 38} rx={3.2} ry={2.2} fill={RUBBER_PALETTE[i % RUBBER_PALETTE.length]} stroke="#5c2b0c" strokeWidth={0.3} />
              })}
          </g>
        )}

        {/* Phase 4: Full Truck 15B drives away through 2 rubber rows → Trạm cân 80T */}
        {isP4 && (
          <g>
            <rect x={194} y={vy} width={508} height={136} fill="url(#cl-s1-grass)" />
            <polygon points={`${vx - 20},${vy} ${vx + 20},${vy} ${vx + 220},288 ${vx - 220},288`} fill="url(#cl-s1-dirt)" />
            <PlantationRows vx={vx} vy={vy} travel={t4 * 1.6} />
            {/* Full truck 15B seen from rear heading into factory weighbridge! */}
            <g transform={`translate(${vx}, ${lerp(262, 220, t4)}) scale(${lerp(0.98, 0.6, t4)})`}>
              <rect x={-36} y={-20} width={14} height={22} rx={3} fill="#1c2623" />
              <rect x={22} y={-20} width={14} height={22} rx={3} fill="#1c2623" />
              {/* Filled rubber mound visible over tailgate */}
              <path d="M-34 -72 Q0 -92 34 -72 Z" fill="#8c4e24" />
              <rect x={-38} y={-72} width={76} height={54} rx={5} fill="#1f5a4a" stroke="#11332a" strokeWidth={2} />
              <rect x={-18} y={-54} width={36} height={18} rx={3} fill="#ffffff" />
              <text x={0} y={-41} textAnchor="middle" fill="#11332a" fontSize="11" fontWeight="900">15B</text>
              <rect x={-34} y={-28} width={11} height={6} rx={1.5} fill="#dc2626" />
              <rect x={23} y={-28} width={11} height={6} rx={1.5} fill="#dc2626" />
            </g>
            <rect x={370} y={114} width={158} height={22} rx={11} fill="#1c3a32" opacity={0.92} />
            <text x={449} y={128} textAnchor="middle" fill="#5eead4" fontSize="7" fontWeight="800">
              ✓ Đầy mủ → Trạm cân 80T
            </text>
          </g>
        )}

        {/* Top-left subtle cinema phase chip */}
        <rect x={202} y={84} width={166} height={19} rx={6} fill="#1c3a32" opacity={0.86} />
        <text x={212} y={96} fill="#ffffff" fontSize="6.4" fontWeight="700">{phaseLabel}</text>
      </g>

      <rect x={194} y={76} width={508} height={212} rx={10} fill="none" stroke={active ? "#0f766e" : "#cbd5e1"} strokeWidth={active ? 1.8 : 1.2} />
      <TechKpiChip x={578} y={46} value="ĐIỂM E1 · 5 LÔ" label="Xe 15B · Phiên A" tone="teal" width={118} />
    </g>
  )
}

// ── STATION 02: CỔNG NHÀ MÁY + TRẠM CÂN 80T LÚN (LED ĐỎ) + BEN ĐỔ RA SAU ĐÚNG LOGIC ──
/** Giây của bước Tiếp nhận: chạy tới bãi → cuốn bạt về phía đầu xe → nâng thùng đổ */
const INTAKE_S = 13.5
const AT_BAY = 7.3
const ROLL_S = 2.3

export function Station02Intake({ x, active, opacity, p: stepP }: StationProps) {
  const sec = stepP * INTAKE_S
  const rolled = clamp01((sec - AT_BAY - 0.1) / (ROLL_S - 0.3))
  const tarp = 1 - rolled * rolled * (3 - 2 * rolled)
  // p chạy theo nhịp cũ, dừng lại trong lúc cuốn bạt
  const p = (sec < AT_BAY ? sec : Math.max(AT_BAY, sec - ROLL_S)) / (INTAKE_S - ROLL_S)
  let truckX = 334
  let tipDeg = 0
  let loadLevel = 1
  let scaleDepress = 0
  let ledRed = false
  let ledText = "00.00 kg"
  let pileH = 18

  if (p < 0.3) {
    // Từ điểm E1 về tới cổng nhà máy, chậm dần rồi leo lên bàn cân
    const k = p / 0.3
    truckX = lerp(-420, 334, 1 - Math.pow(1 - k, 2))
    scaleDepress = k > 0.8 ? ((k - 0.8) / 0.2) * 3 : 0
  } else if (p < 0.5) {
    scaleDepress = 3
    ledRed = true
    const settle = clamp01((p - 0.32) / 0.1)
    ledText = `${Math.round(settle * 8000).toLocaleString("vi-VN")} kg`
  } else if (p < 0.66) {
    // Drive forward PAST the receiving bay mound to the RIGHT side of Bãi tiếp nhận!
    const k = (p - 0.5) / 0.16
    truckX = lerp(334, 734, k * k * (3 - 2 * k))
    scaleDepress = k < 0.25 ? (1 - k / 0.25) * 3 : 0
    ledText = "00.00 kg"
  } else if (p < 0.9) {
    // Rear-tipping! Hinge is at REAR-LEFT -> bed tips UP and dumps BACKWARD (to LEFT) right onto mound!
    truckX = 734
    tipDeg = clamp01((p - 0.66) / 0.1) * 34
    const pour = clamp01((p - 0.7) / 0.18)
    loadLevel = Math.max(0, 1 - pour)
    pileH = 18 + pour * 34
  } else {
    truckX = 734
    tipDeg = 34 * (1 - clamp01((p - 0.9) / 0.1))
    loadLevel = 0
    pileH = 52
  }

  const pouring = p >= 0.7 && p <= 0.88

  // Mặt đường: dốc lên bàn cân, bàn cân, dốc xuống — 2 trục bánh bám theo
  const deckH = 9 - scaleDepress
  const groundAt = (gx: number) => deckH * Math.min(clamp01((gx - 282) / 24), clamp01((479 - gx) / 24))
  const rearH = groundAt(truckX + 24)
  const frontH = groundAt(truckX + 88)
  const truckLift = (rearH + frontH) / 2
  const truckPitch = (Math.atan2(rearH - frontH, 64) * 180) / Math.PI

  return (
    <g transform={`translate(${x}, 0)`} opacity={opacity} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
      {/* Cổng nhà máy */}
      <rect x={8} y={196} width={9} height={FLOOR_Y - 196} fill="#2f7d62" />
      <rect x={134} y={196} width={9} height={FLOOR_Y - 196} fill="#2f7d62" />
      <rect x={2} y={180} width={147} height={22} rx={3} fill="#1c5bb0" />
      <text x={75.5} y={194.5} textAnchor="middle" fill="#ffffff" fontSize="8.6" fontWeight="800">NHÀ MÁY CHẾ BIẾN</text>

      <g transform="translate(110 0)">
      {/* 80T Electronic Weighbridge — physically depresses + RED LED */}
      <rect x={198} y={150} width={5} height={FLOOR_Y - 150} fill="#475569" />
      <rect x={338} y={150} width={5} height={FLOOR_Y - 150} fill="#475569" />
      <rect x={192} y={144} width={157} height={6} rx={2} fill="#334155" />
      <polygon points={`172,${FLOOR_Y} 196,${FLOOR_Y - deckH} 196,${FLOOR_Y}`} fill="#94a3b8" stroke="#475569" strokeWidth={0.8} />
      <polygon points={`369,${FLOOR_Y} 345,${FLOOR_Y - deckH} 345,${FLOOR_Y}`} fill="#94a3b8" stroke="#475569" strokeWidth={0.8} />
      <rect x={206} y={FLOOR_Y - 4} width={12} height={4} fill="#f59e0b" />
      <rect x={322} y={FLOOR_Y - 4} width={12} height={4} fill="#f59e0b" />
      <rect x={196} y={FLOOR_Y - deckH} width={149} height={5.5} rx={1} fill={ledRed ? "#dc2626" : "#475569"} stroke="#0f172a" strokeWidth={0.8} />

      <rect x={206} y={84} width={128} height={60} rx={7} fill="#1e293b" stroke={ledRed ? "#ef4444" : "#475569"} strokeWidth={ledRed ? 2 : 1.4} />
      <text x={270} y={100} textAnchor="middle" fill="#cbd5e1" fontSize="6.6" fontWeight="700" letterSpacing="0.06em">TRẠM CÂN ĐIỆN TỬ 80T</text>
      <rect x={214} y={107} width={112} height={29} rx={4} fill="#09090b" />
      <text x={270} y={127} textAnchor="middle" fill={ledRed ? "#ef4444" : "#64748b"} fontSize="15.5" fontWeight="900" fontFamily="ui-monospace, SFMono-Regular, monospace">
        {ledText}
      </text>

      {ledRed && <TechKpiChip x={212} y={48} value="8.000 kg" label="Đã ghi nhận phiếu cân" tone="red" width={118} />}

      </g>

      <g transform="translate(220 0)">
      {/* Receiving Bay Shed positioned directly BEHIND rear tailgate of parked truck! */}
      <TechShed x={392} y={180} w={132} h={FLOOR_Y - 180} label="BÃI TIẾP NHẬN" roofColor="#2f5d52" active={active} />
      <TechRubberPile x={402} width={110} height={pileH} seed={1} count={54} fresh />

      {/* Rubber chunks falling BACKWARD (LEFT) out the open rear tailgate onto the mound! */}
      {pouring &&
        [0, 0.2, 0.4, 0.6, 0.8].map((o, i) => {
          const ft = ((p * 12 + o) % 1 + 1) % 1
          return (
            <ellipse
              key={i}
              cx={512 - ft * 52 - i * 2}
              cy={262 + ft * 36}
              rx={3.8}
              ry={2.5}
              fill={FRESH_PALETTE[i % FRESH_PALETTE.length]}
              stroke="#b3a676"
              strokeWidth={0.4}
            />
          )
        })}

      </g>

      <TechDumpTruck x={truckX} y={FLOOR_Y - 58 - truckLift} rotateDeg={truckPitch} tipDeg={tipDeg} loadLevel={loadLevel} wheelAngle={(truckX / 8) * (180 / Math.PI)} plate="15B" fresh tarp={tarp} />
    </g>
  )
}

// ── STATION 03: CASE 570SV + X1 (2 TRỤC RĂNG + NẠP TRÊN) + R2 (1 CÁNH KHUẤY) + VÍT XOẮN + XE 1B ĐỔ RA SAU ──
/** Đồng hồ ngày lưu ủ: nhảy 01 → 21, đủ ngày thì tick xanh "Chờ sản xuất" */
function AgingCounter({ x, y, k }: { x: number; y: number; k: number }) {
  const v = 1 + clamp01(k) * 20
  const day = Math.min(21, Math.floor(v + 1e-6))
  const turn = day === 21 ? 0 : clamp01((v - day - 0.55) / 0.45)
  const done = clamp01((k - 1) / 0.12)
  const pop = done < 1 ? 1 + Math.sin(done * Math.PI) * 0.12 : 1
  const two = (n: number) => String(n).padStart(2, "0")
  const on = done > 0
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width={96} height={66} rx={6} fill="#ffffff" stroke={on ? "#16a34a" : "#d97706"} strokeWidth={1.5} />
      <text x={48} y={11.5} textAnchor="middle" fontSize={6.4} fontWeight={800} fill="#475569">SỐ NGÀY LƯU Ủ</text>
      <clipPath id="cl-day-clip"><rect x={18} y={15} width={60} height={25} rx={4} /></clipPath>
      <rect x={18} y={15} width={60} height={25} rx={4} fill="#12332a" />
      <g clipPath="url(#cl-day-clip)" fill={on ? "#86efac" : "#ffd98a"} fontSize={21} fontWeight={800} textAnchor="middle">
        <text x={48} y={35 - turn * 25}>{two(day)}</text>
        {turn > 0 && <text x={48} y={60 - turn * 25}>{two(day + 1)}</text>}
      </g>
      <rect x={8} y={44} width={80} height={3.6} rx={1.8} fill="#e2e8f0" />
      <rect x={8} y={44} width={80 * clamp01(k)} height={3.6} rx={1.8} fill={on ? "#16a34a" : "#f59e0b"} />
      {on ? (
        <g opacity={done} transform={`translate(48 57) scale(${pop})`}>
          <circle cx={-31} cy={0} r={5.4} fill="#16a34a" />
          <path d="M-33.6 0.2L-31.7 2.1L-28.4 -1.9" fill="none" stroke="#ffffff" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
          <text x={-22} y={2.9} fontSize={8} fontWeight={800} fill="#15803d">Chờ sản xuất</text>
        </g>
      ) : (
        <text x={48} y={59.5} textAnchor="middle" fontSize={6.6} fontWeight={700} fill="#b45309">Đang lưu ủ</text>
      )}
    </g>
  )
}

/** Giây của bước Xé 1: đổ mủ xuống ngăn xong mới đếm ngày lưu ủ */
const SHRED1_S = 12.5
const DUMP_END = 7.6

export function Station03Shred1({ x, active, opacity, flowTime, p: stepP, prefix }: StationProps) {
  const sec = stepP * SHRED1_S
  const p = clamp01(sec / DUMP_END)
  const aging = (sec - DUMP_END + 0.3) / 3.1
  const loaderPhase = p < 0.35 ? p / 0.35 : p < 0.6 ? 1 - (p - 0.35) / 0.25 : 0
  let truckX = 454
  let truckTip = 0
  let truckLoad = 0.2
  let bayPile = 20

  if (p < 0.32) {
    truckX = 454
    truckLoad = lerp(0.2, 1, p / 0.32)
  } else if (p < 0.56) {
    // Drive forward PAST Ngăn 10 mound to the RIGHT so rear tailgate dumps BACKWARD onto Ngăn 10!
    const k = (p - 0.32) / 0.24
    truckX = lerp(454, 742, k * k * (3 - 2 * k))
    truckLoad = 1
  } else if (p < 0.88) {
    truckX = 742
    truckTip = clamp01((p - 0.56) / 0.1) * 34
    const pour = clamp01((p - 0.6) / 0.25)
    truckLoad = Math.max(0, 1 - pour)
    bayPile = 20 + pour * 34
  } else {
    truckX = 742
    truckTip = 34 * (1 - clamp01((p - 0.88) / 0.12))
    truckLoad = 0
    bayPile = 54
  }

  return (
    <g transform={`translate(${x}, 0)`} opacity={opacity} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
      <TechRubberPile x={10} width={58} height={34} seed={2} count={28} />
      <TechWheelLoader x={22 + loaderPhase * 58} boomDeg={-10 - loaderPhase * 18} bucketDeg={loaderPhase * 32} wheelAngle={loaderPhase * 160} hasLoad={loaderPhase < 0.85} />

      <g transform="translate(40 0)">
      <TechWashTank x={122} y={248} w={92} h={56} label="HỒ R1" mode="paddle" flowTime={flowTime} prefix={prefix} active={active} />

      {/* Conveyor climbing UP into TOP FUNNEL of X1 */}
      <line x1={206} y1={256} x2={244} y2={132} stroke="#475569" strokeWidth={7} strokeLinecap="round" />
      <line x1={206} y1={256} x2={244} y2={132} stroke="#c48a3f" strokeWidth={2.5} strokeDasharray="5 8" strokeDashoffset={-(flowTime * 28)} strokeLinecap="round" />

      {/* Shredder X1: 2 counter-rotating toothed shafts + visible top feed lumps + steel legs! */}
      <TechShredder x={238} y={158} label="MÁY XÉ X1" flowTime={flowTime} active={active} floorY={FLOOR_Y} withLegs={true} chuteTargetX={298} chuteTargetY={248} />

      {/* Tank R2 widened +50% with ONLY 1 central agitator (matching R4!) */}
      <TechWashTank x={274} y={248} w={116} h={56} label="HỒ R2" mode="single-agitator" flowTime={flowTime} prefix={prefix} active={active} />

      {/* Vít xoắn đưa mủ từ hồ R2 lên thùng xe 1B */}
      <TechScrewConveyor x1={376} y1={272} x2={430} y2={212} flowTime={flowTime} label="VÍT XOẮN" />
      {p < 0.32 &&
        [0, 0.33, 0.66].map((o, i) => {
          const ft = ((flowTime * 1.2 + o) % 1 + 1) % 1
          return <ellipse key={i} cx={438 + i * 2} cy={214 + ft * ft * 42} rx={3.2} ry={2.2} fill={RUBBER_PALETTE[(i + 1) % RUBBER_PALETTE.length]} />
        })}

      </g>

      <g transform="translate(150 0)">
      {/* Aging Bay 10 positioned BEHIND truck 1B's rear tailgate */}
      <TechShed x={476} y={168} w={122} h={FLOOR_Y - 168} roofColor="#1c3a32" active={active} hideSign={true} />
      <TechBayInfoBoard x={485} y={96} bayNumber="10" width={104} height={58} />
      <TechRubberPile x={486} width={102} height={bayPile} seed={3} count={54} />

      {/* Backward pouring stream out the rear tailgate onto Ngăn 10! */}
      {p >= 0.6 && p <= 0.85 &&
        [0, 0.25, 0.5, 0.75].map((o, i) => {
          const ft = ((p * 12 + o) % 1 + 1) % 1
          return <ellipse key={i} cx={590 - ft * 50} cy={262 + ft * 36} rx={3.4} ry={2.4} fill={RUBBER_PALETTE[i % RUBBER_PALETTE.length]} />
        })}

      <AgingCounter x={596} y={92} k={aging} />
      </g>

      <TechDumpTruck x={truckX} tipDeg={truckTip} loadLevel={truckLoad} wheelAngle={p * 300} plate="1B" />
    </g>
  )
}

// ── STATION 04: CASE 570SV + R3 (+50%, KHÔNG CÁNH KHUẤY) + X2 (2 TRỤC RĂNG) + R4 + VÍT XOẮN → BĂNG TẢI NGANG ──
export function Station04Shred2({ x, active, opacity, flowTime, p, prefix }: StationProps) {
  const loaderPhase = p < 0.45 ? p / 0.45 : 1 - (p - 0.45) / 0.55

  return (
    <g transform={`translate(${x}, 0)`} opacity={opacity} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
      <TechShed x={12} y={168} w={126} h={FLOOR_Y - 168} roofColor="#1c3a32" active={active} hideSign={true} />
      <TechBayInfoBoard x={23} y={96} bayNumber="12" width={104} height={58} foot="Đủ 21 ngày · Đang sản xuất ✓" />
      <TechRubberPile x={22} width={104} height={48} seed={4} count={48} />

      <TechWheelLoader x={80 + loaderPhase * 138} boomDeg={-8 - loaderPhase * 20} bucketDeg={loaderPhase * 30} wheelAngle={loaderPhase * 160} hasLoad={loaderPhase < 0.85} />

      <g transform="translate(110 0)">
      <TechWashTank x={196} y={248} w={118} h={56} label="HỒ R3" mode="none" flowTime={flowTime} prefix={prefix} active={active} />

      {/* Conveyor R3 → TOP FUNNEL of Shredder X2 */}
      <line x1={308} y1={256} x2={342} y2={132} stroke="#475569" strokeWidth={7} strokeLinecap="round" />
      <line x1={308} y1={256} x2={342} y2={132} stroke="#c48a3f" strokeWidth={2.5} strokeDasharray="5 8" strokeDashoffset={-(flowTime * 28)} strokeLinecap="round" />

      <TechShredder x={336} y={158} label="MÁY XÉ X2" flowTime={flowTime} active={active} floorY={FLOOR_Y} withLegs={true} chuteTargetX={430} chuteTargetY={248} />

      <TechWashTank x={428} y={248} w={118} h={56} label="HỒ R4" mode="single-agitator" flowTime={flowTime} prefix={prefix} active={active} />

      {/* Screw auger lifting rubber onto horizontal transfer belt → MC-3T1 */}
      <TechScrewConveyor x1={538} y1={264} x2={610} y2={204} flowTime={flowTime} label="VÍT XOẮN" />
      {/* Horizontal receiving conveyor belt (băng tải ngang) carrying rubber into MC-3T1 */}
      <rect x={608} y={208} width={64} height={6} rx={2} fill="#334155" />
      <line x1={610} y1={206} x2={668} y2={206} stroke="#c9924d" strokeWidth={2.4} strokeDasharray="5 7" strokeDashoffset={-(flowTime * 34)} />
      </g>
    </g>
  )
}

// ── STATION 05 & 06: CỤM CÁN + BĂM (hình học theo bản HTML đã duyệt, xem milling-line.tsx) ──
function MillingStation({ x, opacity, active, flowTime, prefix, line, worldW, width, clipId }: StationProps & { line: typeof COARSE_LINE; worldW: number; width: number; clipId: string }) {
  const k = width / worldW
  return (
    <g transform={`translate(${x}, 0)`} opacity={opacity} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
      <defs>
        <clipPath id={clipId}>
          <rect x={6} y={0} width={width - 12} height={FLOOR_Y + 4} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <g transform={`translate(0 ${FLOOR_Y - LINE_FLOOR * k}) scale(${k})`}>
          <MillingLine line={line} flowTime={flowTime} live={active} prefix={prefix} />
        </g>
      </g>
    </g>
  )
}

export function Station05Coarse(props: StationProps) {
  return <MillingStation {...props} line={COARSE_LINE} worldW={COARSE_WORLD_W} width={880} clipId="cl-s5-clip" />
}

export function Station06Fine(props: StationProps) {
  return <MillingStation {...props} line={FINE_LINE} worldW={FINE_WORLD_W} width={980} clipId="cl-s6-clip" />
}
