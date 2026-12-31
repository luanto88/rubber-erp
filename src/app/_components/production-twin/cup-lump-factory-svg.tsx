"use client"

import { memo } from "react"
import type { Lang } from "@/lib/homepage-i18n"
import {
  FactoryDefs,
  FLOOR_Y,
  RubberTreeShape,
  StationFloorPad,
  TransferLink,
} from "./industrial-primitives"
import {
  Station02Intake,
  Station03Shred1,
  Station04Shred2,
  Station05Coarse,
  Station06Fine,
} from "./cup-lump-stations-a"
import { Station07Drying } from "./drying-station"
import {
  Station08QcPack,
  Station09Pallet,
  Station10Export,
  Station11Eudr,
  Station12Whisp,
} from "./cup-lump-stations-b"
import { stationCamera, stationOpacity, type CameraBox, type TwinStepItem } from "./types"

const PAD_START = 70
const GAP = 16

const STATION_WIDTHS = [
  880, // 02 80T Red-LED Scale + Rear-Tipping Truck
  860, // 03 CASE 570SV + 2-Shaft X1 + Single-Agitator R2 + Rear-Tipping 1B
  800, // 04 CASE 570SV + R3(+50%) + 2-Shaft X2 + R4 + Screw Auger -> Horiz Belt
  880, // 05 Coarse milling line (geometry from approved HTML demo)
  980, // 06 Fine milling line: 3T2 → MC-3/4/5 → fine crumbler → SR-2 → box
  980, // 07 Lò sấy dài, bàn xoay ovan & Page-8 150T Press
  840, // 08 Metal Det, 3D Open-Cut Bale, Clear PE, 4 Compact Pallets ABCD
  840, // 09 QR Lifecycle + CLARK S-25D Forklift Tier-2 Placement
  960, // 10 CLARK S-25D + Tractor-Container + weighbridge longer than the truck
  660, // 11 Professional GIS EUDR Map (Approved)
  720, // 12 Whisp .geojson Analysis & Results
] as const

const STATION_XS: number[] = []
let cursor = PAD_START
for (let i = 0; i < STATION_WIDTHS.length; i++) {
  STATION_XS.push(cursor)
  cursor += STATION_WIDTHS[i] + GAP
}

export const CUP_LUMP_WORLD = {
  w: cursor + PAD_START,
  h: 416,
}

export const CUP_LUMP_CAMERAS: CameraBox[] = STATION_XS.map((x, i) => stationCamera(x, STATION_WIDTHS[i], i === 0))

const PREFIX = "cl"

/** Các trạm trong nhà máy; bước 01 Thu hoạch và 02 Điều xe nằm ở harvest-scene.tsx */
const S = {
  Station02Intake: memo(Station02Intake),
  Station03Shred1: memo(Station03Shred1),
  Station04Shred2: memo(Station04Shred2),
  Station05Coarse: memo(Station05Coarse),
  Station06Fine: memo(Station06Fine),
  Station07Drying: memo(Station07Drying),
  Station08QcPack: memo(Station08QcPack),
  Station09Pallet: memo(Station09Pallet),
  Station10Export: memo(Station10Export),
  Station11Eudr: memo(Station11Eudr),
  Station12Whisp: memo(Station12Whisp),
}

/** Phông nền tươi: mây, đồi xanh và hàng cao su xa phía sau nhà máy (tĩnh, không vẽ lại mỗi khung hình) */
export const FreshBackdrop = memo(function FreshBackdrop({ width }: { width: number }) {
  const hills = (base: number, amp: number, step: number) => {
    let d = `M-160 ${FLOOR_Y}V${base}`
    for (let x = -160; x < width + 160; x += step) {
      d += `Q${x + step / 4} ${base - amp} ${x + step / 2} ${base}T${x + step} ${base}`
    }
    return `${d}V${FLOOR_Y}Z`
  }
  return (
    <g>
      <defs>
        <g id="cl-tree"><RubberTreeShape /></g>
      </defs>
      {Array.from({ length: Math.ceil(width / 420) }, (_, i) => (
        <g key={i} transform={`translate(${120 + i * 420} ${54 + (i % 3) * 16})`} fill="#ffffff" opacity={0.75}>
          <ellipse rx={38} ry={8} />
          <ellipse cx={-12} cy={-6} rx={17} ry={9} />
          <ellipse cx={12} cy={-8} rx={20} ry={11} />
        </g>
      ))}
      <path d={hills(232, 26, 520)} fill="#cdeedb" opacity={0.7} />
      <path d={hills(258, 18, 340)} fill="#b5e4c8" opacity={0.6} />
      <g opacity={0.3}>
        {Array.from({ length: Math.ceil(width / 46) }, (_, i) => (
          <use key={i} href="#cl-tree" transform={`translate(${i * 46 + (i % 3) * 7} ${FLOOR_Y}) scale(${0.62 + (i % 4) * 0.06})`} />
        ))}
      </g>
      <rect x={-160} y={FLOOR_Y - 5} width={width + 320} height={5} fill="#9fdab6" opacity={0.6} />
    </g>
  )
})

/** Khung nhà xưởng mờ phía sau các công đoạn trong nhà (tĩnh) */
export const HallBackdrop = memo(function HallBackdrop({ x, width }: { x: number; width: number }) {
  const bays = Math.round(width / 210)
  const bw = width / bays
  const eave = 8
  const truss = Array.from({ length: bays * 4 }, (_, i) => {
    const q = bw / 4
    const a = x + i * q
    return `M${a} ${eave}L${a + q / 2} ${eave - 26}L${a + q} ${eave}`
  }).join("")
  return (
    <g>
      <rect x={x} y={eave - 26} width={width} height={FLOOR_Y - eave + 26} fill="#f4fbf8" opacity={0.55} />
      <path d={`M${x - 26} ${eave - 28}L${x + 8} -240H${x + width - 8}L${x + width + 26} ${eave - 28}Z`} fill="#cfe5dc" />
      <path d={Array.from({ length: Math.floor(width / 34) }, (_, i) => `M${x + 20 + i * 34} -240V${eave - 28}`).join("")} stroke="#bcd8cd" strokeWidth={1.4} />
      {Array.from({ length: bays }, (_, i) => (
        <rect key={i} x={x + bw * i + bw * 0.3} y={-150} width={bw * 0.4} height={96} fill="#eefaf6" opacity={0.85} />
      ))}
      <path d={truss} fill="none" stroke="#a9cdbf" strokeWidth={2.4} />
      <rect x={x - 26} y={eave - 30} width={width + 52} height={6} fill="#9cc4b4" />
      <rect x={x} y={eave - 2} width={width} height={6} fill="#a9cdbf" />
      {Array.from({ length: bays + 1 }, (_, i) => (
        <rect key={i} x={x + bw * i - 5} y={eave} width={10} height={FLOOR_Y - eave} fill="#c3ddd2" />
      ))}
      {Array.from({ length: bays }, (_, i) => (
        <g key={i} transform={`translate(${x + bw * (i + 0.5)} ${eave + 4})`}>
          <path d="M0 0V9M-13 17Q-11 8 0 8T13 17Z" fill="#8fbcaa" stroke="#8fbcaa" strokeWidth={1.4} />
          <ellipse cy={18} rx={12} ry={2.6} fill="#fff6d2" />
        </g>
      ))}
    </g>
  )
})

export function CupLumpFactorySvg({
  viewBox,
  activeIdx,
  flowTime,
  stepProgress,
  steps,
  lang,
  onSelectStep,
  onOpenQr,
}: {
  viewBox: string
  activeIdx: number
  flowTime: number
  stepProgress: number
  steps: TwinStepItem[]
  lang: Lang
  onSelectStep: (idx: number) => void
  onOpenQr: () => void
}) {
  // Bước vừa rời giữ nguyên hình cuối trong lúc mờ dần; các bước khác đứng yên (không vẽ lại mỗi khung hình)
  const pFor = (idx: number) => (idx === activeIdx ? stepProgress : idx < activeIdx ? 1 : 0)
  const tFor = (idx: number) => (idx === activeIdx || idx === activeIdx - 1 ? flowTime : 0)

  const linkY = [266, 264, 206, 206, 276, 264, 264, 264, 206, 196]

  return (
    <svg
      viewBox={viewBox}
      className="h-full w-full"
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label="PHK Cup Lump CSR10 Industrial Digital Twin"
    >
      <FactoryDefs prefix={PREFIX} />

      <rect x={-400} y={-240} width={CUP_LUMP_WORLD.w + 800} height={CUP_LUMP_WORLD.h + 480} fill={`url(#${PREFIX}-floor)`} />
      <rect x={-400} y={-240} width={CUP_LUMP_WORLD.w + 800} height={CUP_LUMP_WORLD.h + 480} fill={`url(#${PREFIX}-grid)`} opacity={0.5} />
      <FreshBackdrop width={CUP_LUMP_WORLD.w} />
      <HallBackdrop x={STATION_XS[1] - 6} width={STATION_XS[7] + STATION_WIDTHS[7] - STATION_XS[1] + 12} />
      <line x1={0} y1={FLOOR_Y} x2={CUP_LUMP_WORLD.w} y2={FLOOR_Y} stroke="#cbd5e1" strokeWidth={1.2} />

      {/* Station Floor Pads (01..12) — inactive fade cleanly to 0% */}
      {STATION_XS.map((sx, i) => (
        <StationFloorPad
          key={steps[i]?.id ?? i}
          x={sx}
          width={STATION_WIDTHS[i]}
          stepLabel={steps[i]?.step ?? String(i + 1).padStart(2, "0")}
          zoneLabel={steps[i]?.zoneTag[lang] ?? ""}
          active={i === activeIdx}
          done={i < activeIdx}
          opacity={stationOpacity(i, activeIdx)}
          onClick={() => onSelectStep(i)}
        />
      ))}

      {/* Inter-Station Transfer Links — only softly visible touching active chapter */}
      {linkY.map((ly, i) => (
        <TransferLink
          key={i}
          x1={STATION_XS[i] + STATION_WIDTHS[i] - 12}
          y1={ly}
          x2={STATION_XS[i + 1] + 14}
          y2={ly}
          flowTime={flowTime}
          tone={i >= 8 ? "digital" : "rubber"}
          opacity={i >= 8 && (i === activeIdx || i + 1 === activeIdx) ? 0.35 : 0}
          arrowMarkerId={`${PREFIX}-arrow`}
        />
      ))}

      {/* Stations 01–06 */}
      <S.Station02Intake x={STATION_XS[0]} active={activeIdx === 0} opacity={stationOpacity(0, activeIdx)} flowTime={tFor(0)} p={pFor(0)} prefix={PREFIX} />
      <S.Station03Shred1 x={STATION_XS[1]} active={activeIdx === 1} opacity={stationOpacity(1, activeIdx)} flowTime={tFor(1)} p={pFor(1)} prefix={PREFIX} />
      <S.Station04Shred2 x={STATION_XS[2]} active={activeIdx === 2} opacity={stationOpacity(2, activeIdx)} flowTime={tFor(2)} p={pFor(2)} prefix={PREFIX} />
      <S.Station05Coarse x={STATION_XS[3]} active={activeIdx === 3} opacity={stationOpacity(3, activeIdx)} flowTime={tFor(3)} p={pFor(3)} prefix={PREFIX} />
      <S.Station06Fine x={STATION_XS[4]} active={activeIdx === 4} opacity={stationOpacity(4, activeIdx)} flowTime={tFor(4)} p={pFor(4)} prefix={PREFIX} />

      {/* Stations 07–12 */}
      <S.Station07Drying x={STATION_XS[5]} active={activeIdx === 5} opacity={stationOpacity(5, activeIdx)} flowTime={tFor(5)} p={pFor(5)} prefix={PREFIX} />
      <S.Station08QcPack x={STATION_XS[6]} active={activeIdx === 6} opacity={stationOpacity(6, activeIdx)} flowTime={tFor(6)} p={pFor(6)} prefix={PREFIX} />
      <S.Station09Pallet x={STATION_XS[7]} active={activeIdx === 7} opacity={stationOpacity(7, activeIdx)} flowTime={tFor(7)} p={pFor(7)} prefix={PREFIX} />
      <S.Station10Export x={STATION_XS[8]} active={activeIdx === 8} opacity={stationOpacity(8, activeIdx)} flowTime={tFor(8)} p={pFor(8)} prefix={PREFIX} />
      <S.Station11Eudr x={STATION_XS[9]} active={activeIdx === 9} opacity={stationOpacity(9, activeIdx)} flowTime={tFor(9)} p={pFor(9)} prefix={PREFIX} onOpenQr={onOpenQr} />
      <S.Station12Whisp x={STATION_XS[10]} active={activeIdx === 10} opacity={stationOpacity(10, activeIdx)} flowTime={tFor(10)} p={pFor(10)} prefix={PREFIX} onOpenQr={onOpenQr} />
    </svg>
  )
}
