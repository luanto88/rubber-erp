"use client"

import {
  EquipmentTag,
  FLOOR_Y,
  TechForklift,
  TechKpiChip,
  TechMiniQr,
  TechPallet,
  TechPeBale,
  TechShed,
  TechTractorContainer,
} from "./industrial-primitives"
import { EXPORT_STEP_S, EXPORT_YARD_S } from "./export-road-scene"
import { clamp01, lerp } from "./types"

type StationProps = {
  x: number
  active: boolean
  opacity: number
  flowTime: number
  p: number
  prefix: string
  onOpenQr?: () => void
}

/** Bành mủ 35 kg cong nhẹ, hở 2 đường cắt (vẽ theo ảnh mẫu của xưởng, khung 654 × 350) */
function CutBale() {
  const outline =
    "M2 217C20 178 38 148 55 119Q62 112 72 107C86 94 96 82 108 73C130 57 152 41 175 29Q188 22 193 31L246 82L253 12Q255 9 270 9L343 8L357 32L366 62L369 2C400 9 425 14 450 14L535 15Q543 17 549 24C592 42 620 74 648 97C653 130 653 165 651 200C650 225 648 245 645 262Q641 271 628 269C590 275 565 266 540 263C480 262 420 260 380 257C358 255 345 252 335 249Q322 246 308 249C292 251 276 254 262 262C222 286 188 322 150 340Q122 353 111 347C92 318 58 280 22 238Q4 226 2 217Z"
  return (
    <g strokeLinejoin="round">
      <defs>
        <linearGradient id="cl-bale-front" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ad5b33" />
          <stop offset="55%" stopColor="#984826" />
          <stop offset="100%" stopColor="#7d391d" />
        </linearGradient>
        <linearGradient id="cl-bale-cut" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#74401f" />
          <stop offset="100%" stopColor="#4a2411" />
        </linearGradient>
        <clipPath id="cl-bale-clip"><path d={outline} /></clipPath>
      </defs>
      <ellipse cx={350} cy={306} rx={300} ry={20} fill="#1c3a32" opacity={0.12} />
      <path d={outline} fill="url(#cl-bale-front)" stroke="#5f2c15" strokeWidth={5} />
      <g clipPath="url(#cl-bale-clip)">
        {/* Mặt trên sáng hơn mặt trước */}
        <path d="M2 217C48 196 118 178 157 121L193 31L108 60L40 120Z" fill="#c4754a" opacity={0.75} />
        <path d="M246 104C300 110 334 106 368 98L357 32L343 4H250Z" fill="#c4754a" opacity={0.75} />
        <path d="M394 93Q400 87 414 88C462 92 500 101 530 97C572 91 610 96 650 97L550 14L369 0Z" fill="#c4754a" opacity={0.75} />
        {/* Vân cốm ép */}
        {Array.from({ length: 90 }, (_, i) => {
          const u = (i * 0.6180339) % 1
          const v = (i * 0.7548776) % 1
          return <ellipse key={i} cx={10 + u * 635} cy={10 + v * 330} rx={5 + (i % 4) * 2.4} ry={2.5 + (i % 3) * 1.3} fill={i % 3 ? "#7a3619" : "#d08a5c"} opacity={i % 3 ? 0.3 : 0.38} transform={`rotate(${(i * 37) % 60 - 30} ${10 + u * 635} ${10 + v * 330})`} />
        })}
        <path d="M2 217C48 196 118 178 157 121M246 104C300 110 334 106 368 98M394 93Q400 87 414 88C462 92 500 101 530 97C572 91 610 96 650 97" fill="none" stroke="#6b3218" strokeWidth={4} />
      </g>
      {/* 2 đường cắt hở, thấy lõi */}
      <path d="M193 31L218 48L246 82L247 203Q243 211 229 205C210 184 178 158 158 133Q153 124 156 116C166 88 182 62 193 31Z" fill="url(#cl-bale-cut)" stroke="#5f2c15" strokeWidth={4} />
      <path d="M369 2C374 24 384 46 389 62L396 92C393 122 392 150 386 174Q382 192 379 186L378 120L374 90C366 60 363 32 369 2Z" fill="url(#cl-bale-cut)" stroke="#5f2c15" strokeWidth={4} />
      <g stroke="#fff6e6" strokeWidth={4} strokeLinecap="round" opacity={0.85}>
        <path d="M201 63l4 1M223 106l1 8M222 164l3 2M384 76v3M382 134l-1 3" />
      </g>
      <g stroke="#a86a42" strokeWidth={3} strokeLinecap="round" opacity={0.6}>
        <path d="M180 100l9 5M196 128l8 3M212 78l7 4M204 152l8 4M228 134l7 3M190 82l6 2M383 104l4 2M382 154l3 1" />
      </g>
    </g>
  )
}

// ── STATION 08: DÒ KL, BÀNH MỦ 3D CẮT HỞ (BỎ NGƯỜI), BỌC PE TRONG SUỐT CSR10, 4 KIỆN ABCD 6 LỚP ──
/** Hiện dần ở đầu vòng, mờ dần ở cuối vòng để vật lặp lại không nhảy hình */
const edgeFade = (u: number) => Number(clamp01(Math.min(u, 1 - u) / 0.07).toFixed(3))

export function Station08QcPack({ x, active, opacity, flowTime, p }: StationProps) {
  const scanBeam = 216 + (((flowTime * 0.6) % 1 + 1) % 1) * 34
  const dLayers = Math.min(6, 1 + Math.floor(clamp01(p / 0.72) * 5.99))
  const dQrDone = p >= 0.72

  // Exact inclined belt geometry (from (308,256) up to (412,188))
  // Slope angle = atan2(188 - 256, 412 - 308) ≈ -33.2°
  const dropPhase = (flowTime * 0.68) % 1
  const beltAngleDeg = -33.2

  const renderCompactPallet = (px: number, tag: string, layers: number, hasQr: boolean) => (
    <g key={tag} transform={`translate(${px}, 256)`}>
      {/* Compact 50% height pallet container (h=48px, w=46px) */}
      <rect x={0} y={0} width={46} height={48} rx={2.5} fill="#eef5f2" stroke="#2f5d52" strokeWidth={1.2} />
      {/* 6 thin stacked brown rubber layers */}
      {Array.from({ length: layers }).map((_, li) => (
        <rect
          key={li}
          x={2.5}
          y={40 - li * 6.5}
          width={41}
          height={5.5}
          rx={1}
          fill={li % 2 === 0 ? "#8c4e24" : "#a1622b"}
          stroke="#ffffff"
          strokeWidth={0.4}
        />
      ))}
      {/* Wooden pallet base */}
      <rect x={-1} y={46} width={48} height={3} rx={0.8} fill="#64748b" />
      {/* Corner tag A/B/C/D */}
      <rect x={2} y={-12} width={14} height={11} rx={2} fill={hasQr ? "#0f766e" : "#475569"} />
      <text x={9} y={-4} textAnchor="middle" fill="#ffffff" fontSize="6.2" fontWeight="800">{tag}</text>
      {/* QR sticker once 6 layers complete! */}
      {hasQr && <TechMiniQr x={24} y={6} size={17} />}
    </g>
  )

  return (
    <g transform={`translate(${x}, 0)`} opacity={opacity} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
      {/* Main horizontal conveyor */}
      <rect x={14} y={256} width={406} height={8} rx={2} fill="#334155" />
      <rect x={26} y={264} width={5} height={40} fill="#64748b" />
      <rect x={384} y={264} width={5} height={40} fill="#64748b" />

      {/* 100% Metal detector tunnel */}
      <rect x={36} y={190} width={66} height={68} rx={6} fill="#1c3a32" stroke="#0f766e" strokeWidth={1.6} />
      <rect x={48} y={214} width={42} height={44} rx={3} fill="#e7eeeb" />
      <line x1={50} y1={scanBeam} x2={88} y2={scanBeam} stroke="#0d9488" strokeWidth={2.2} />
      <circle cx={69} cy={202} r={5} fill="#14b8a6" />
      <EquipmentTag x={69} y={168} label="DÒ KL 100%" active={active} width={72} />

      {/* Horizontal bales: raw brown before PE wrap, CLEAR PE wrapped CSR10 after PE wrap! */}
      {[0, 0.48].map((o, i) => {
        const bt = ((flowTime * 0.15 + o) % 1 + 1) % 1
        const bx = lerp(16, 392, bt)
        const passed = bx > 104
        const wrapped = bx > 334
        return (
          <g key={i} opacity={edgeFade(bt)}>
            {wrapped ? (
              <TechPeBale x={bx} y={237} width={28} height={18} label="CSR10" />
            ) : (
              <rect x={bx} y={237} width={28} height={18} rx={2.5} fill="#8c4e24" stroke="#5c2b0c" strokeWidth={1.1} />
            )}
            {passed && (
              <g>
                <circle cx={bx + 14} cy={227} r={5.2} fill="#0f766e" stroke="#ffffff" strokeWidth={1.1} />
                <path d={`M${bx + 11.7} 227 L${bx + 13.4} 228.8 L${bx + 16.5} 225.2`} fill="none" stroke="#ffffff" strokeWidth={1.4} strokeLinecap="round" />
              </g>
            )}
          </g>
        )
      })}

      <g transform="translate(34 0)">
      {/* KCS 10% Open-Cut 3D Natural Rubber Bale (Page 10 reference — NO human figure!) */}
      <rect x={118} y={50} width={206} height={136} rx={8} fill="#ffffff" stroke="#a7d8c4" strokeWidth={1.3} />
      <path d="M118 72V58A8 8 0 0 1 126 50H316A8 8 0 0 1 324 58V72Z" fill="#2f7d62" />
      <text x={221} y={64.5} textAnchor="middle" fill="#ffffff" fontSize="7" fontWeight="800">CẮT KIỂM TRA HỞ 10% (KCS)</text>
      <g transform="translate(138 77) scale(0.254)">
        <CutBale />
      </g>
      <text x={221} y={178} textAnchor="middle" fill="#0f766e" fontSize="6.2" fontWeight="700">Bành 35 kg · 2 đường cắt kiểm tra · Lưu mẫu Lab</text>

      </g>

      <g transform="translate(110 0)">
      {/* Clear PE Wrap arch */}
      <rect x={224} y={224} width={44} height={32} rx={4} fill="#e0f2fe" fillOpacity={0.5} stroke="#0284c7" strokeWidth={1.2} />
      <EquipmentTag x={246} y={208} label="BỌC PE" active={active} width={48} />

      {/* Seamless inclined elevator belt */}
      <polygon points="306,256 418,184 422,191 310,263" fill="#334155" />
      <line x1={310} y1={255} x2={418} y2={185} stroke="#0d9488" strokeWidth={1.8} strokeDasharray="5 7" strokeDashoffset={-(flowTime * 30)} />

      {/* Clear PE Bale riding STRICTLY ON TOP of the inclined belt aligned at -33.2°! */}
      <g opacity={edgeFade(((dropPhase % 1) + 1) % 1)}>
      {dropPhase < 0.72 ? (
        <TechPeBale
          x={lerp(306, 396, dropPhase / 0.72)}
          y={lerp(235, 176, dropPhase / 0.72)}
          width={24}
          height={14}
          rotateDeg={beltAngleDeg}
          label="CSR10"
        />
      ) : (
        <TechPeBale
          x={434}
          y={lerp(182, 286 - dLayers * 6.5, (dropPhase - 0.72) / 0.28)}
          width={22}
          height={12}
          label="CSR10"
        />
      )}
      </g>

      {/* 4 Compact Physical 6-Layer Pallets Side-by-Side (A, B, C completed w/ QR; D filling!) */}
      {renderCompactPallet(434, "A", 6, true)}
      {renderCompactPallet(500, "B", 6, true)}
      {renderCompactPallet(566, "C", 6, true)}
      {renderCompactPallet(632, "D", dLayers, dQrDone)}

      <TechKpiChip x={484} y={118} value="4 kiện ABCD · 6 lớp" label="Mỗi kiện dán 1 QR khi đầy" tone="teal" width={144} />
      </g>
    </g>
  )
}

// ── STATION 09: DÁN QR & KHO TP (XE NÂNG CLARK S-25D ĐẶT LÊN TẦNG 2) ──
export function Station09Pallet({ x, active, opacity, p }: StationProps) {
  let forkX = 190
  let liftY = 4
  let placed = false

  if (p < 0.25) {
    const k = p / 0.25
    forkX = lerp(190, 504, k * k * (3 - 2 * k))
    liftY = 4
  } else if (p < 0.48) {
    forkX = 504
    liftY = lerp(4, 56, (p - 0.25) / 0.23)
  } else if (p < 0.65) {
    forkX = lerp(504, 544, (p - 0.48) / 0.17)
    liftY = 56
  } else if (p < 0.78) {
    forkX = 544
    liftY = lerp(56, 48, (p - 0.65) / 0.13)
    placed = p >= 0.72
  } else {
    placed = true
    const k = (p - 0.78) / 0.22
    forkX = lerp(544, 400, k * k * (3 - 2 * k))
    liftY = lerp(48, 4, k)
  }

  return (
    <g transform={`translate(${x}, 0)`} opacity={opacity} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
      <rect x={18} y={118} width={120} height={164} rx={8} fill="#ffffff" stroke="#2f5d52" strokeWidth={1.3} />
      <rect x={18} y={118} width={120} height={22} rx={8} fill="#1c3a32" />
      <rect x={18} y={130} width={120} height={10} fill="#1c3a32" />
      <text x={78} y={132.5} textAnchor="middle" fill="#ffffff" fontSize="6.6" fontWeight="800">TEM QR VÒNG ĐỜI</text>
      <TechMiniQr x={52} y={152} size={52} />
      <text x={78} y={222} textAnchor="middle" fill="#1e293b" fontSize="6.8" fontWeight="800">36 bành · 35 / 33,33 kg</text>
      <text x={78} y={235} textAnchor="middle" fill="#64748b" fontSize="6.2" fontWeight="600">hoặc 60 bành (20 kg)</text>
      <rect x={32} y={248} width={92} height={20} rx={4} fill="#eef5f2" stroke="#aed1c4" strokeWidth={1} />
      <text x={78} y={261} textAnchor="middle" fill="#2f5d52" fontSize="6.6" fontWeight="800" fontFamily="ui-monospace, monospace">1086CS/26</text>

      <g transform="translate(200 0)">
      <TechShed x={392} y={116} w={186} h={FLOOR_Y - 116} label="KHO THÀNH PHẨM" sub="Xếp chồng 2 tầng" roofColor="#1c3a32" active={active} />
      <TechPallet x={412} y={252} label="1086CS/26" tone="cup" />
      <TechPallet x={492} y={252} label="2045CS/26" tone="latex" />

      {placed ? (
        <g>
          <TechPallet x={412} y={196} label="1086CS/26" tone="cup" />
          <rect x={414} y={178} width={60} height={13} rx={3} fill="#0f766e" />
          <text x={444} y={187} textAnchor="middle" fill="#ffffff" fontSize="5.6" fontWeight="800">✓ ĐÃ XẾP TẦNG 2</text>
        </g>
      ) : (
        <rect x={412} y={196} width={64} height={52} rx={3} fill="none" stroke="#94a3b8" strokeWidth={1} strokeDasharray="4 4" />
      )}

      </g>

      {/* Authentic CLARK S-25D Lime-Green & Black Forklift */}
      <TechForklift
        x={forkX}
        liftY={liftY}
        wheelAngle={p * 360}
        load={!placed ? <TechPallet x={58} y={12} label="1086CS/26" tone="cup" /> : undefined}
      />
    </g>
  )
}

// ── STATION 10: XE NÂNG CLARK S-25D → ĐẦU KÉO CONTAINER → CÂN XUẤT LED ĐỎ 45.320 KG ──
export function Station10Export({ x, active, opacity, p: stepP }: StationProps) {
  // Phần còn lại của bước là cảnh xe ra đường lô (export-road-scene.tsx)
  const p = active ? clamp01((stepP * EXPORT_STEP_S) / EXPORT_YARD_S) : stepP
  let forkX = 24
  let liftY = 56
  const tier2Taken = p >= 0.1
  let loadedIntoCont = false
  let doorOpen = true
  let truckX = 248
  let scaleDepress = 0
  let ledOn = false
  let ledText = "00.00 kg"

  if (p < 0.1) {
    forkX = 24
    liftY = 56
  } else if (p < 0.28) {
    const k = (p - 0.1) / 0.18
    forkX = lerp(24, 146, k * k * (3 - 2 * k))
    liftY = lerp(56, 20, k)
  } else if (p < 0.44) {
    forkX = lerp(146, 174, (p - 0.28) / 0.16)
    liftY = 20
    loadedIntoCont = p >= 0.4
  } else if (p < 0.56) {
    loadedIntoCont = true
    forkX = lerp(174, 118, (p - 0.44) / 0.12)
    liftY = lerp(20, 4, (p - 0.44) / 0.12)
    doorOpen = p < 0.52
  } else if (p < 0.72) {
    loadedIntoCont = true
    doorOpen = false
    const k = (p - 0.56) / 0.16
    truckX = lerp(248, 596, k * k * (3 - 2 * k))
    scaleDepress = k > 0.72 ? ((k - 0.72) / 0.28) * 3 : 0
  } else if (p < 0.86) {
    loadedIntoCont = true
    doorOpen = false
    truckX = 596
    scaleDepress = 3
    ledOn = true
    const settle = clamp01((p - 0.72) / 0.08)
    ledText = `${Math.round(settle * 45320).toLocaleString("vi-VN")} kg`
  } else {
    loadedIntoCont = true
    doorOpen = false
    const k = (p - 0.86) / 0.14
    truckX = lerp(596, 760, k * k)
    scaleDepress = k < 0.5 ? 3 : (1 - k) * 6
    ledText = "ĐẠT"
  }

  const deckH = 8 - scaleDepress
  const groundAt = (gx: number) => deckH * Math.min(clamp01((gx - 540) / 30), clamp01((900 - gx) / 30))
  const truckLift = (groundAt(truckX + 40) + groundAt(truckX + 224)) / 2
  // Nghiêng nhẹ khi đầu kéo đã lên bàn cân mà rơ-moóc còn dưới dốc
  const truckPitch = (Math.atan2(groundAt(truckX + 40) - groundAt(truckX + 224), 184) * 180) / Math.PI

  return (
    <g transform={`translate(${x}, 0)`} opacity={opacity} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
      <TechPallet x={32} y={252} label="1086CS/26" tone="cup" />
      {!tier2Taken && <TechPallet x={32} y={196} label="1086CS/26" tone="cup" />}

      {/* Bàn cân 300 đơn vị, dài hơn cả xe đầu kéo + container (≈ 246) */}
      <rect x={590} y={124} width={4.5} height={FLOOR_Y - 124} fill="#475569" />
      <rect x={846} y={124} width={4.5} height={FLOOR_Y - 124} fill="#475569" />
      <rect x={584} y={120} width={272} height={6} rx={2} fill="#334155" />
      <rect x={648} y={58} width={144} height={62} rx={7} fill="#1e293b" stroke={ledOn ? "#ef4444" : active ? "#0f766e" : "#475569"} strokeWidth={ledOn ? 2 : 1.6} />
      <text x={720} y={75} textAnchor="middle" fill="#cbd5e1" fontSize="7" fontWeight="700" letterSpacing="0.06em">TRẠM CÂN XUẤT</text>
      <rect x={658} y={82} width={124} height={30} rx={4} fill="#09090b" />
      <text x={720} y={103} textAnchor="middle" fill={ledOn ? "#ef4444" : "#64748b"} fontSize="16" fontWeight="900" fontFamily="ui-monospace, monospace">
        {ledText}
      </text>
      <polygon points={`540,${FLOOR_Y} 570,${FLOOR_Y - deckH} 570,${FLOOR_Y}`} fill="#94a3b8" stroke="#475569" strokeWidth={0.8} />
      <polygon points={`900,${FLOOR_Y} 870,${FLOOR_Y - deckH} 870,${FLOOR_Y}`} fill="#94a3b8" stroke="#475569" strokeWidth={0.8} />
      {[590, 668, 760, 838].map((lx) => <rect key={lx} x={lx} y={FLOOR_Y - 4} width={13} height={4} fill="#f59e0b" />)}
      <rect x={570} y={FLOOR_Y - deckH} width={300} height={5.5} rx={1} fill={ledOn ? "#dc2626" : "#475569"} stroke="#0f172a" strokeWidth={0.8} />

      {ledOn && <TechKpiChip x={808} y={70} value="45.320 kg" label="Đạt tải trọng xuất" tone="red" width={124} />}

      <TechForklift
        x={forkX}
        liftY={liftY}
        wheelAngle={p * 280}
        load={tier2Taken && !loadedIntoCont ? <TechPallet x={58} y={12} label="1086CS/26" tone="cup" /> : undefined}
      />

      {/* Xe đã ra đường lô: đoạn cuối của bước này ở bước sau không còn xe */}
      {active && <g transform={`rotate(${truckPitch.toFixed(3)} ${truckX + 126} ${FLOOR_Y - truckLift})`}>
      <TechTractorContainer
        x={truckX}
        floorY={FLOOR_Y - truckLift}
        doorOpen={doorOpen}
        hasPalletInside={loadedIntoCont}
        wheelAngle={p > 0.56 ? (truckX - 248) * 3.2 : 0}
      />
      </g>}
    </g>
  )
}

// ── STATION 11: TRUY XUẤT EUDR (GIỮ NGUYÊN — ĐÃ DUYỆT "CHAP 11 ĐẠT") ──
export function Station11Eudr({ x, active, opacity, p, onOpenQr }: StationProps) {
  const scanDone = p >= 0.24
  const scanLineY = 122 + (Math.sin(p * Math.PI * 5) * 0.5 + 0.5) * 68
  const drawBorder = clamp01((p - 0.28) / 0.28)
  const zoomT = clamp01((p - 0.48) / 0.28)
  const zScale = lerp(1, 1.52, zoomT * zoomT * (3 - 2 * zoomT))
  const zTx = lerp(0, 126 - 68 * zScale, zoomT * zoomT * (3 - 2 * zoomT))
  const zTy = lerp(0, 88 - 84 * zScale, zoomT * zoomT * (3 - 2 * zoomT))
  const perim = 280
  const dashOff = (1 - drawBorder) * perim

  return (
    <g
      transform={`translate(${x}, 0)`}
      opacity={opacity}
      style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}
    >
      <defs>
        <clipPath id="cl-eudr-map-clip">
          <rect x={188} y={114} width={254} height={164} rx={6} />
        </clipPath>
      </defs>

      <g data-interactive="true" onClick={onOpenQr} className="cursor-pointer">
      <rect x={18} y={84} width={148} height={204} rx={10} fill="#ffffff" stroke={active ? "#0f766e" : "#cbd5e1"} strokeWidth={1.6} />
      <rect x={18} y={84} width={148} height={24} rx={10} fill="#1c3a32" />
      <rect x={18} y={96} width={148} height={12} fill="#1c3a32" />
      <text x={92} y={100} textAnchor="middle" fill="#ffffff" fontSize="6.8" fontWeight="800">
        {scanDone ? "✓ ĐÃ QUÉT QR ĐƠN HÀNG" : "QUÉT MÃ QR EUDR"}
      </text>
      <TechMiniQr x={56} y={122} size={72} />
      {!scanDone && <line x1={48} y1={scanLineY} x2={136} y2={scanLineY} stroke="#0d9488" strokeWidth={2.5} />}
      <rect x={30} y={216} width={124} height={22} rx={5} fill="#0f766e" />
      <text x={92} y={230} textAnchor="middle" fill="#ffffff" fontSize="7.4" fontWeight="800" fontFamily="ui-monospace, monospace">
        XH-KH-161226/1
      </text>
      <text x={92} y={260} textAnchor="middle" fill="#2f5d52" fontSize="6.4" fontWeight="700">
        Bấm xem hồ sơ mẫu →
      </text>
      </g>

      <rect x={178} y={84} width={462} height={204} rx={10} fill="#ffffff" stroke="#0f766e" strokeWidth={1.5} />
      <rect x={178} y={84} width={462} height={24} rx={10} fill="#2f5d52" />
      <rect x={178} y={96} width={462} height={12} fill="#2f5d52" />
      <text x={190} y={99.5} fill="#ffffff" fontSize="6.8" fontWeight="800">
        Bản đồ vùng trồng GeoJSON · Tuân thủ EUDR (434 lô)
      </text>
      <rect x={556} y={89} width={72} height={14} rx={4} fill="#d9c65a" />
      <text x={592} y={98.5} textAnchor="middle" fill="#0f261c" fontSize="5.8" fontWeight="800">
        {zoomT > 0.2 ? `Zoom ${(1 + zoomT * 0.52).toFixed(1)}x · E1` : "434 LÔ"}
      </text>

      <g clipPath="url(#cl-eudr-map-clip)">
        <rect x={188} y={114} width={254} height={164} fill={scanDone ? "#eef7f2" : "#e5ebe8"} />
        <g transform={`translate(188,114) translate(${zTx.toFixed(1)},${zTy.toFixed(1)}) scale(${zScale.toFixed(3)})`}>
          <path d="M0 40 H254 M0 82 H254 M0 124 H254 M64 0 V164 M128 0 V164 M192 0 V164" stroke="#cfe3d7" strokeWidth={0.7} />
          <path d="M188 0 Q174 72 204 164" fill="none" stroke="#93c5fd" strokeWidth={3.5} opacity={0.55} />
          <polygon points="104,32 162,22 192,60 168,108 98,104" fill="#42b994" fillOpacity={0.22} stroke="#42b994" strokeWidth={1.1} />
          <text x={146} y={66} textAnchor="middle" fill="#435a4e" fontSize="8" fontWeight="600">E2</text>
          <polygon points="192,60 242,46 244,116 168,108" fill="#d9c65a" fillOpacity={0.24} stroke="#9fb08e" strokeWidth={1} />
          <text x={212} y={84} textAnchor="middle" fill="#435a4e" fontSize="8" fontWeight="600">F1</text>
          <polygon points="24,108 98,104 114,148 32,152" fill="#0d9488" fillOpacity={0.14} stroke="#7fb3a1" strokeWidth={1} />
          <text x={68} y={132} textAnchor="middle" fill="#435a4e" fontSize="8" fontWeight="600">E3</text>
          <polygon points="118,112 184,114 202,156 122,156" fill="#2f5d52" fillOpacity={0.15} stroke="#52907d" strokeWidth={1} />
          <text x={160} y={138} textAnchor="middle" fill="#435a4e" fontSize="8" fontWeight="600">D4</text>

          <polygon points="24,96 46,38 104,32 98,104 34,110" fill="#008b5a" fillOpacity={0.08 + drawBorder * 0.34} stroke="none" />
          <polygon points="24,96 46,38 104,32 98,104 34,110" fill="none" stroke="#07583f" strokeWidth={2.5} strokeLinejoin="round" strokeDasharray={perim} strokeDashoffset={dashOff} />
          {drawBorder > 0.3 && (
            <g transform="translate(66, 72)">
              <circle cx={0} cy={0} r={8 + ((p * 20) % 10)} fill="none" stroke="#008b5a" strokeWidth={1.3} opacity={0.65} />
              <circle cx={0} cy={0} r={4.5} fill="#d9c65a" stroke="#07583f" strokeWidth={1.6} />
              <rect x={-14} y={8} width={28} height={11} rx={3} fill="#07583f" />
              <text x={0} y={16} textAnchor="middle" fill="#ffffff" fontSize="6.4" fontWeight="800">Lô E1</text>
            </g>
          )}
        </g>
        <rect x={188} y={114} width={254} height={164} rx={6} fill="none" stroke="#0f766e" strokeWidth={1} />
      </g>

      <rect x={454} y={114} width={174} height={164} rx={7} fill="#eef5f2" stroke="#0f766e" strokeWidth={1.2} />
      <rect x={464} y={122} width={86} height={16} rx={4} fill="#1c3a32" />
      <text x={507} y={132.5} textAnchor="middle" fill="#ffffff" fontSize="6.4" fontWeight="800">Lô E1 · 5.14PH.01</text>
      <rect x={558} y={122} width={60} height={16} rx={4} fill="#d9c65a" />
      <text x={588} y={132.5} textAnchor="middle" fill="#0f261c" fontSize="6" fontWeight="800">GPS Verified</text>

      {[
        { lx: 466, ly: 154, k: "DIỆN TÍCH", v: "17,80 ha" },
        { lx: 550, ly: 154, k: "ĐỘI / NT", v: "Đội 1 · NT 1" },
        { lx: 466, ly: 186, k: "GIỐNG CÂY", v: "RRIV 4" },
        { lx: 550, ly: 186, k: "NĂM TRỒNG", v: "2009" },
        { lx: 466, ly: 218, k: "TỔNG CÂY KK", v: "8.444 cây" },
        { lx: 550, ly: 218, k: "MỞ CẠO", v: "2023" },
      ].map((f) => (
        <g key={f.k}>
          <text x={f.lx} y={f.ly} fill="#435a4e" fontSize="5.2" fontWeight="700">{f.k}</text>
          <text x={f.lx} y={f.ly + 11} fill="#1c3a32" fontSize="7.4" fontWeight="800">{f.v}</text>
        </g>
      ))}
      <rect x={464} y={244} width={154} height={24} rx={5} fill="#ffffff" stroke="#0f766e" strokeWidth={0.9} />
      <text x={541} y={259} textAnchor="middle" fill="#0f766e" fontSize="6.4" fontWeight="800">
        12.6192°N, 105.4778°E · ✓ EUDR
      </text>
    </g>
  )
}

// ── STATION 12: KHÁCH HÀNG TẢI .GEOJSON → WHISP ANALYSIS → ✓ 434 LÔ HỢP LỆ ──
export function Station12Whisp({ x, active, opacity, flowTime, p, onOpenQr }: StationProps) {
  const dlDone = p >= 0.2
  const pct = Math.round(clamp01((p - 0.22) / 0.34) * 100)
  const batchDone = Math.round((pct / 100) * 44)
  // Màn phân tích tan sang màn kết quả
  const resultK = Number(clamp01((p - 0.56) / 0.08).toFixed(3))
  const spinDeg = (flowTime * 260) % 360

  const logs = [
    { at: 0.22, txt: "[01:22:55] Position 1 in queue" },
    { at: 0.26, txt: "[01:22:55] Loaded 434 features" },
    { at: 0.32, txt: "[01:23:02] Progress: 9/44 batches (20%)" },
    { at: 0.42, txt: "[01:23:12] Progress: 28/44 batches (64%)" },
    { at: 0.52, txt: "[01:23:37] Progress: 44/44 batches (100%)" },
    { at: 0.56, txt: "[01:23:37] Complete: 434 valid plots" },
  ]
  const visLogs = logs.filter((l) => p >= l.at).slice(-4)

  const mapRows = [
    [0, 1, 2, 3, 4, 5, 6],
    [0, 1, 2, 3, 4, 5, 6],
    [0, 1, 2, 4, 5, 6],
    [0, 2, 3, 4, 5, 6],
    [0, 1, 2, 4, 5, 6],
    [1, 2, 3, 4, 5],
  ]

  return (
    <g
      transform={`translate(${x}, 0)`}
      opacity={opacity}
      style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}
    >
      {resultK < 1 && (
        <g>
          <g data-interactive="true" onClick={onOpenQr} className="cursor-pointer">
          <rect x={18} y={82} width={226} height={206} rx={10} fill="#ffffff" stroke={active ? "#0f766e" : "#cbd5e1"} strokeWidth={1.6} />
          <rect x={18} y={82} width={226} height={26} rx={10} fill="#1c3a32" />
          <rect x={18} y={96} width={226} height={12} fill="#1c3a32" />
          <text x={30} y={99} fill="#ffffff" fontSize="6.8" fontWeight="800">Đơn hàng XH-KH-161226/1</text>
          <rect x={198} y={88} width={36} height={14} rx={7} fill="#d9c65a" />
          <text x={216} y={97.5} textAnchor="middle" fill="#0f261c" fontSize="5.8" fontWeight="800">EUDR</text>

          <rect x={30} y={124} width={202} height={74} rx={7} fill="#eef5f2" stroke="#0f766e" strokeWidth={1.1} />
          <rect x={40} y={136} width={34} height={48} rx={5} fill="#1c3a32" />
          <text x={57} y={158} textAnchor="middle" fill="#d9c65a" fontSize="6.6" fontWeight="800">GEO</text>
          <text x={57} y={170} textAnchor="middle" fill="#ffffff" fontSize="5.8" fontWeight="700">JSON</text>
          <text x={82} y={152} fill="#1c3a32" fontSize="7.4" fontWeight="800">XH-KH-161226-1.geojson</text>
          <text x={82} y={166} fill="#334155" fontSize="6.4">434 lô · Polygon · WGS84</text>
          <text x={82} y={180} fill="#0f766e" fontSize="6" fontWeight="700">Kampong Thom · EUDR Ready</text>

          <rect x={30} y={214} width={202} height={34} rx={7} fill={dlDone ? "#0f766e" : "#1c3a32"} />
          <text x={131} y={234.5} textAnchor="middle" fill="#ffffff" fontSize="7.8" fontWeight="800">
            {dlDone ? "✓ Đã tải & gửi lên Whisp" : "↓ Tải file .geojson"}
          </text>
          </g>

          <path d="M250 185 H280" fill="none" stroke={dlDone ? "#0f766e" : "#cbd5e1"} strokeWidth={2.5} strokeDasharray="5 4" />

          <rect x={286} y={82} width={416} height={206} rx={10} fill="#ffffff" stroke="#cbd5e1" strokeWidth={1.6} />
          <g transform="translate(494, 114)">
            <circle cx={0} cy={0} r={14} fill="none" stroke="#d6e8e1" strokeWidth={4} />
            <path d="M0 -14 A14 14 0 0 1 12.1 7" fill="none" stroke="#0f766e" strokeWidth={4} strokeLinecap="round" transform={`rotate(${spinDeg})`} />
          </g>
          <text x={494} y={144} textAnchor="middle" fill="#0f261c" fontSize="9.8" fontWeight="800">Whisp · Analysis in Progress</text>
          <text x={494} y={157} textAnchor="middle" fill="#64748b" fontSize="6.6">Processing 434 features in Concurrent Mode</text>

          <text x={304} y={176} fill="#475569" fontSize="6.2" fontWeight="700">PROGRESS</text>
          <text x={684} y={176} textAnchor="end" fill="#1c3a32" fontSize="6.6" fontWeight="800">{pct}% ({batchDone}/44 batches)</text>
          <rect x={304} y={182} width={380} height={8} rx={4} fill="#e2e8f0" />
          <rect x={304} y={182} width={(380 * pct) / 100} height={8} rx={4} fill="#0f766e" />

          <rect x={304} y={202} width={380} height={68} rx={6} fill="#f1f5f3" stroke="#cbd5e1" strokeWidth={1} />
          {visLogs.map((lg, i) => (
            <text key={lg.txt} x={314} y={220 + i * 13} fill={i === visLogs.length - 1 ? "#0f766e" : "#475569"} fontSize="6.8" fontFamily="ui-monospace, monospace" fontWeight={i === visLogs.length - 1 ? "700" : "400"}>
              {lg.txt}
            </text>
          ))}
        </g>
      )}
      {resultK > 0 && (
        <g opacity={resultK}>
          <TechKpiChip x={552} y={46} value="434/434 lô hợp lệ" label="Đạt EUDR 100% · 0 mất rừng" tone="teal" width={148} />

          <rect x={18} y={82} width={684} height={206} rx={10} fill="#ffffff" stroke="#0f766e" strokeWidth={1.8} />
          <rect x={18} y={82} width={684} height={30} rx={10} fill="#f8fafc" />
          <line x1={18} y1={112} x2={702} y2={112} stroke="#cbd5e1" strokeWidth={1} />
          <text x={32} y={101} fill="#0f172a" fontSize="9.5" fontWeight="800">Whisp Results</text>
          <rect x={110} y={89} width={66} height={16} rx={8} fill="#eef5f2" stroke="#0f766e" strokeWidth={1} />
          <text x={143} y={99.5} textAnchor="middle" fill="#1c3a32" fontSize="6.8" fontWeight="800">✓ 434 plots</text>
          <rect x={470} y={88} width={218} height={18} rx={9} fill="#0f766e" />
          <text x={579} y={99.5} textAnchor="middle" fill="#ffffff" fontSize="6.8" fontWeight="800">✓ FILE .GEOJSON HỢP LỆ · ĐẠT EUDR 100%</text>

          <rect x={30} y={120} width={434} height={22} rx={5} fill="#f1f5f3" stroke="#d8e2de" />
          <text x={40} y={134} fill="#334155" fontSize="6.4" fontWeight="700">PERENNIAL: <tspan fill="#0f766e" fontWeight="800">434 ✓</tspan> · 0 rủi ro</text>
          <text x={196} y={134} fill="#334155" fontSize="6.4" fontWeight="700">ANNUAL: <tspan fill="#0f766e" fontWeight="800">434 ✓</tspan> · 0 mất rừng</text>
          <rect x={348} y={124} width={108} height={14} rx={7} fill="#d6e8e1" />
          <text x={402} y={133.5} textAnchor="middle" fill="#1c3a32" fontSize="5.8" fontWeight="800">0 lỗi hình học</text>

          <rect x={30} y={150} width={434} height={20} fill="#eef5f2" stroke="#cbd5e1" />
          <text x={52} y={162.5} textAnchor="middle" fill="#1c3a32" fontSize="6" fontWeight="800">PLOTID</text>
          <text x={108} y={162.5} textAnchor="middle" fill="#1c3a32" fontSize="6" fontWeight="800">AREA</text>
          <text x={176} y={162.5} textAnchor="middle" fill="#1c3a32" fontSize="6" fontWeight="800">GEOMETRY</text>
          <text x={256} y={162.5} textAnchor="middle" fill="#1c3a32" fontSize="6" fontWeight="800">PROVINCE</text>
          <text x={350} y={162.5} textAnchor="middle" fill="#1c3a32" fontSize="6" fontWeight="800">LON</text>
          <text x={424} y={162.5} textAnchor="middle" fill="#1c3a32" fontSize="6" fontWeight="800">LAT</text>
          {[
            { id: "1", area: "13.28", lon: "105.4777", lat: "12.6277" },
            { id: "2", area: "0.99", lon: "105.4790", lat: "12.6298" },
            { id: "3", area: "24.19", lon: "105.4817", lat: "12.6282" },
            { id: "4", area: "24.26", lon: "105.4863", lat: "12.6282" },
          ].map((rw, ri) => {
            const ry = 170 + ri * 21
            return (
              <g key={rw.id}>
                <rect x={30} y={ry} width={434} height={21} fill={ri % 2 === 0 ? "#ffffff" : "#f8fafc"} stroke="#e2e8f0" />
                <text x={52} y={ry + 13} textAnchor="middle" fill="#0f172a" fontSize="6.5" fontWeight="600">{rw.id}</text>
                <text x={108} y={ry + 13} textAnchor="middle" fill="#0f766e" fontSize="6.5" fontWeight="700">{rw.area} ha</text>
                <text x={176} y={ry + 13} textAnchor="middle" fill="#475569" fontSize="6.2">Polygon</text>
                <text x={256} y={ry + 13} textAnchor="middle" fill="#334155" fontSize="6.2">Kampong Thom</text>
                <text x={350} y={ry + 13} textAnchor="middle" fill="#475569" fontSize="6" fontFamily="ui-monospace, monospace">{rw.lon}</text>
                <text x={424} y={ry + 13} textAnchor="middle" fill="#475569" fontSize="6" fontFamily="ui-monospace, monospace">{rw.lat}</text>
              </g>
            )
          })}
          <text x={32} y={272} fill="#64748b" fontSize="6.2">Page 1 of 44 · 1–10 of 434</text>
          <text x={462} y={272} textAnchor="end" fill="#0f766e" fontSize="6.4" fontWeight="800">Sẵn sàng nộp hồ sơ DDS ✓</text>

          <rect x={476} y={120} width={212} height={156} rx={7} fill="#edf3f0" stroke="#cbd5e1" strokeWidth={1.1} />
          <path d="M482 222 Q536 196 588 212 T682 200" fill="none" stroke="#cbd5e1" strokeWidth={2} />
          {mapRows.map((cols, ry) =>
            cols.map((cx) => {
              const shade = (ry * 7 + cx * 11) % 4
              const fill = shade === 0 ? "#166534" : shade === 1 ? "#2e7d32" : shade === 2 ? "#3b8132" : "#52907d"
              return (
                <rect key={`${ry}-${cx}`} x={504 + cx * 22} y={132 + ry * 18} width={19} height={15} rx={1.5} fill={fill} fillOpacity={0.86} stroke="#ffffff" strokeWidth={0.6} />
              )
            }),
          )}
          <rect x={496} y={250} width={172} height={18} rx={9} fill="#1c3a32" opacity={0.93} />
          <text x={582} y={261.5} textAnchor="middle" fill="#ffffff" fontSize="6.4" fontWeight="800">
            434 / 434 lô hợp lệ · Kampong Thom (KHM)
          </text>
        </g>
      )}
    </g>
  )
}
