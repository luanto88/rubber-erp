"use client"

import type { Lang } from "@/lib/homepage-i18n"
import {
  EquipmentTag,
  FactoryDefs,
  FLOOR_Y,
  StationFloorPad,
  TechCoagulationTrough,
  TechCrumbler,
  TechDryingBox,
  TechDryingOven,
  TechForklift,
  TechMillUnit,
  TechMiniQr,
  TechMixingTank,
  TechPallet,
  TechTankerTruck,
  TechVibratingScreen,
  TransferLink,
} from "./industrial-primitives"
import { FreshBackdrop, HallBackdrop } from "./cup-lump-factory-svg"
import { lerp, stationCamera, stationOpacity, type CameraBox, type TwinStepItem } from "./types"

const STATION_W = 480
const PAD_START = 70
const STATION_COUNT = 10

export const LATEX_WORLD = {
  w: PAD_START * 2 + STATION_W * STATION_COUNT + 40, // 4980
  h: 416,
}

const STATION_XS = Array.from({ length: STATION_COUNT }, (_, i) => PAD_START + i * STATION_W)
export const LATEX_CAMERAS: CameraBox[] = STATION_XS.map((x, i) => stationCamera(x, STATION_W, i === 0))

const PREFIX = "lx"

export function LatexFactorySvg({
  viewBox,
  activeIdx,
  flowTime,
  steps,
  lang,
  onSelectStep,
  onOpenQr,
}: {
  viewBox: string
  activeIdx: number
  flowTime: number
  steps: TwinStepItem[]
  lang: Lang
  onSelectStep: (idx: number) => void
  onOpenQr: () => void
}) {
  const cyc = (speed: number) => ((flowTime * speed) % 1 + 1) % 1
  const pulse = (speed: number) => 0.5 - 0.5 * Math.cos(flowTime * speed * Math.PI * 2)

  const tanker1X = STATION_XS[0] + lerp(225, 360, cyc(0.11))
  const tanker2P = cyc(0.1)
  const tanker2X =
    tanker2P < 0.45
      ? STATION_XS[1] + lerp(16, 130, tanker2P / 0.45)
      : STATION_XS[1] + 130
  const drcActive = tanker2P >= 0.4
  const pressPhase = pulse(0.32)
  const ramStroke = pressPhase * 24
  const forkX = STATION_XS[8] + lerp(128, 250, pulse(0.14))
  const forkLift = pulse(0.14) * 34
  const scanBeam = 128 + cyc(0.55) * 44

  return (
    <svg
      viewBox={viewBox}
      className="h-full w-full"
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label="PHK Field Latex CSRL/3L/CSRCV50/60 Industrial Digital Twin"
    >
      <FactoryDefs prefix={PREFIX} />

      <rect x={-400} y={-240} width={LATEX_WORLD.w + 800} height={LATEX_WORLD.h + 480} fill={`url(#${PREFIX}-floor)`} />
      <rect x={-400} y={-240} width={LATEX_WORLD.w + 800} height={LATEX_WORLD.h + 480} fill={`url(#${PREFIX}-grid)`} opacity={0.5} />
      <FreshBackdrop width={LATEX_WORLD.w} />
      <HallBackdrop x={STATION_XS[2] - 6} width={STATION_W * 5 + 12} />

      <line x1={0} y1={FLOOR_Y} x2={LATEX_WORLD.w} y2={FLOOR_Y} stroke="#cbd5e1" strokeWidth={1.2} />

      {STATION_XS.map((sx, i) => (
        <StationFloorPad
          key={steps[i]?.id ?? i}
          x={sx}
          width={STATION_W}
          stepLabel={steps[i]?.step ?? String(i + 1).padStart(2, "0")}
          zoneLabel={steps[i]?.zoneTag[lang] ?? ""}
          active={i === activeIdx}
          done={i < activeIdx}
          opacity={stationOpacity(i, activeIdx)}
          onClick={() => onSelectStep(i)}
        />
      ))}

      {/* Inter-Station Continuous Pipelines */}
      <TransferLink x1={STATION_XS[0] + 455} y1={264} x2={STATION_XS[1] + 24} y2={264} flowTime={flowTime} tone="latex" opacity={activeIdx === 0 || activeIdx === 1 ? 0.35 : 0} arrowMarkerId={`${PREFIX}-arrow`} />
      <TransferLink x1={STATION_XS[1] + 454} y1={244} x2={STATION_XS[2] + 34} y2={244} flowTime={flowTime} tone="latex" opacity={activeIdx === 1 || activeIdx === 2 ? 0.35 : 0} arrowMarkerId={`${PREFIX}-arrow`} />
      <TransferLink x1={STATION_XS[2] + 454} y1={244} x2={STATION_XS[3] + 30} y2={244} flowTime={flowTime} tone="latex" opacity={activeIdx === 2 || activeIdx === 3 ? 0.35 : 0} arrowMarkerId={`${PREFIX}-arrow`} />
      <TransferLink x1={STATION_XS[3] + 454} y1={242} x2={STATION_XS[4] + 28} y2={242} flowTime={flowTime} tone="latex" opacity={activeIdx === 3 || activeIdx === 4 ? 0.35 : 0} arrowMarkerId={`${PREFIX}-arrow`} />
      <TransferLink x1={STATION_XS[4] + 454} y1={234} x2={STATION_XS[5] + 28} y2={234} flowTime={flowTime} tone="latex" opacity={activeIdx === 4 || activeIdx === 5 ? 0.35 : 0} arrowMarkerId={`${PREFIX}-arrow`} />
      <TransferLink x1={STATION_XS[5] + 454} y1={266} x2={STATION_XS[6] + 24} y2={266} flowTime={flowTime} tone="latex" opacity={activeIdx === 5 || activeIdx === 6 ? 0.35 : 0} arrowMarkerId={`${PREFIX}-arrow`} />
      <TransferLink x1={STATION_XS[6] + 454} y1={264} x2={STATION_XS[7] + 24} y2={264} flowTime={flowTime} tone="latex" opacity={activeIdx === 6 || activeIdx === 7 ? 0.35 : 0} arrowMarkerId={`${PREFIX}-arrow`} />
      <TransferLink x1={STATION_XS[7] + 454} y1={264} x2={STATION_XS[8] + 24} y2={264} flowTime={flowTime} tone="latex" opacity={activeIdx === 7 || activeIdx === 8 ? 0.35 : 0} arrowMarkerId={`${PREFIX}-arrow`} />
      <TransferLink x1={STATION_XS[8] + 454} y1={210} x2={STATION_XS[9] + 24} y2={210} flowTime={flowTime} tone="digital" opacity={activeIdx === 8 || activeIdx === 9 ? 0.35 : 0} arrowMarkerId={`${PREFIX}-arrow`} />

      {/* ══ 01: ĐIỀU XE BỒN ══════════════════════════════════════════════════ */}
      <g transform={`translate(${STATION_XS[0]}, 0)`} opacity={stationOpacity(0, activeIdx)} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
        <rect x={24} y={84} width={174} height={204} rx={8} fill="#ffffff" stroke={activeIdx === 0 ? "#0f766e" : "#cbd5e1"} strokeWidth={activeIdx === 0 ? 1.8 : 1.2} />
        <rect x={24} y={84} width={174} height={26} rx={8} fill="#0f766e" />
        <rect x={24} y={98} width={174} height={12} fill="#0f766e" />
        <text x={40} y={101} fill="#ffffff" fontSize="7.4" fontWeight="800" letterSpacing="0.04em">ĐIỀU XE BỒN · MỦ NƯỚC</text>
        {[
          { k: "PHƯƠNG TIỆN", v: "Xe bồn 15B", y: 122 },
          { k: "ĐIỂM NHẬN", v: "Đội 4 · Điểm E4", y: 162 },
          { k: "HÓA CHẤT CẤP", v: "Amoniac NH3 10%", y: 202 },
        ].map((r) => (
          <g key={r.k}>
            <rect x={36} y={r.y} width={150} height={32} rx={5} fill="#f7f9f8" stroke="#d8e2de" strokeWidth={1} />
            <text x={44} y={r.y + 11} fill="#64748b" fontSize="5.4" fontWeight="700">{r.k}</text>
            <text x={44} y={r.y + 24} fill="#1c3a32" fontSize="8.4" fontWeight="800">{r.v}</text>
          </g>
        ))}
        <rect x={36} y={248} width={150} height={26} rx={6} fill="#2f5d52" />
        <text x={111} y={264} textAnchor="middle" fill="#ffffff" fontSize="7.2" fontWeight="800">✓ LỆNH ĐIỂM E4 · NH3 10%</text>

        <polygon points="392,208 424,192 456,208" fill="#0f766e" />
        <rect x={396} y={208} width={4} height={FLOOR_Y - 208} fill="#475569" />
        <rect x={448} y={208} width={4} height={FLOOR_Y - 208} fill="#475569" />
        <EquipmentTag x={424} y={176} label="ĐIỂM E4" active={activeIdx === 0} width={58} />
        <TechTankerTruck x={tanker1X - STATION_XS[0]} wheelAngle={cyc(0.11) * 420} plate="15B" />
      </g>

      {/* ══ 02: TIẾP NHẬN, CÂN & KIỂM DRC ════════════════════════════════════ */}
      <g transform={`translate(${STATION_XS[1]}, 0)`} opacity={stationOpacity(1, activeIdx)} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
        <rect x={92} y={102} width={120} height={54} rx={6} fill="#1e293b" stroke={drcActive ? "#14b8a6" : "#475569"} strokeWidth={1.6} />
        <text x={152} y={116} textAnchor="middle" fill="#94a3b8" fontSize="6.5" fontWeight="700">TRẠM CÂN 80T</text>
        <rect x={102} y={122} width={100} height={24} rx={4} fill="#0f172a" />
        <text x={152} y={138} textAnchor="middle" fill="#5eead4" fontSize="13.5" fontWeight="800" fontFamily="ui-monospace, monospace">
          {drcActive ? "DRC 31.2%" : "CÂN XE"}
        </text>
        <rect x={84} y={FLOOR_Y - 5} width={136} height={6} rx={1} fill="#0f766e" />
        <TechTankerTruck x={tanker2X - STATION_XS[1]} wheelAngle={tanker2P * 240} plate="15B" />

        {/* Stainless mesh filter + receiving sump */}
        <rect x={280} y={208} width={88} height={96} rx={6} fill={`url(#${PREFIX}-inox)`} stroke="#475569" strokeWidth={1.3} />
        <line x1={288} y1={226} x2={360} y2={226} stroke="#0f766e" strokeWidth={2.2} strokeDasharray="3 3" />
        <rect x={290} y={232} width={68} height={62} rx={3} fill={`url(#${PREFIX}-latex-liq)`} stroke="#94a3b8" strokeWidth={0.9} />
        <EquipmentTag x={324} y={184} label="LỌC INOX" sub="Loại rác thô" active={activeIdx === 1} width={74} />

        {/* NH3 / DRC readout card */}
        <rect x={386} y={180} width={76} height={110} rx={6} fill="#ffffff" stroke="#cbd5e1" strokeWidth={1.2} />
        <text x={424} y={198} textAnchor="middle" fill="#0f766e" fontSize="6.6" fontWeight="800">CHỈ TIÊU</text>
        <line x1={396} y1={205} x2={452} y2={205} stroke="#e2e8f0" strokeWidth={1} />
        <text x={396} y={222} fill="#64748b" fontSize="5.4" fontWeight="700">DRC</text>
        <text x={452} y={222} textAnchor="end" fill="#1c3a32" fontSize="6.8" fontWeight="800">31,2%</text>
        <text x={396} y={244} fill="#64748b" fontSize="5.4" fontWeight="700">NH3 QUY</text>
        <text x={452} y={244} textAnchor="end" fill="#1c3a32" fontSize="6.8" fontWeight="800">10%</text>
        <text x={396} y={266} fill="#64748b" fontSize="5.4" fontWeight="700">NGUỒN</text>
        <text x={452} y={266} textAnchor="end" fill="#1c3a32" fontSize="6.8" fontWeight="800">Đội 4</text>
      </g>

      {/* ══ 03: HỒ HỖN HỢP H03 & HÓA CHẤT ════════════════════════════════════ */}
      <g transform={`translate(${STATION_XS[2]}, 0)`} opacity={stationOpacity(2, activeIdx)} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
        <TechMixingTank x={44} y={144} w={132} h={160} label="HỒ HỖN HỢP H03" sub="Đồng nhất mủ nước" flowTime={flowTime} prefix={PREFIX} active={activeIdx === 2} />

        {/* Chemical dosing tanks: Meta 10%, HAS, LP152 */}
        {[
          { x: 226, code: "META 10%", sub: "Ổn định màu", c: "#0d9488" },
          { x: 304, code: "HAS", sub: "CV50 / CV60", c: "#2f5d52" },
          { x: 382, code: "LP152", sub: "Ổn định nhớt", c: "#475569" },
        ].map((t) => (
          <g key={t.code}>
            <rect x={t.x} y={182} width={58} height={122} rx={6} fill="#ffffff" stroke={t.c} strokeWidth={1.4} />
            <rect x={t.x + 8} y={224} width={42} height={68} rx={3} fill={t.c} opacity={0.18} />
            <line x1={t.x + 29} y1={182} x2={t.x + 29} y2={132} stroke={t.c} strokeWidth={1.8} strokeDasharray="4 4" />
            <EquipmentTag x={t.x + 29} y={114} label={t.code} sub={t.sub} active={activeIdx === 2} width={66} />
          </g>
        ))}
        <line x1={176} y1={132} x2={411} y2={132} stroke="#0f766e" strokeWidth={2.4} />
      </g>

      {/* ══ 04: MƯƠNG ĐÁNH ĐÔNG ACID FORMIC ══════════════════════════════════ */}
      <g transform={`translate(${STATION_XS[3]}, 0)`} opacity={stationOpacity(3, activeIdx)} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
        <rect x={28} y={154} width={62} height={150} rx={5} fill="#ffffff" stroke="#0f766e" strokeWidth={1.4} />
        <rect x={36} y={188} width={46} height={106} rx={3} fill="#ccfbf1" stroke="#0d9488" strokeWidth={0.9} />
        <EquipmentTag x={59} y={128} label="ACID FORMIC" sub="Định mức" active={activeIdx === 3} width={76} />

        <line x1={90} y1={164} x2={132} y2={164} stroke="#0f766e" strokeWidth={2.2} strokeDasharray="4 4" />

        <TechCoagulationTrough x={122} y={184} w={328} h={120} label="MƯƠNG ĐÁNH ĐÔNG INOX" flowTime={flowTime} active={activeIdx === 3} />
      </g>

      {/* ══ 05: CÁN KÉO MC-1 → MC-3 (7,5–10,5 mm) ════════════════════════════ */}
      <g transform={`translate(${STATION_XS[4]}, 0)`} opacity={stationOpacity(4, activeIdx)} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
        <TechMillUnit x={36} y={178} w={74} h={126} label="MC-1" flowTime={flowTime} active={activeIdx === 4} prefix={PREFIX} />
        <TechMillUnit x={150} y={178} w={74} h={126} label="MC-2" flowTime={flowTime} active={activeIdx === 4} prefix={PREFIX} />
        <TechMillUnit x={264} y={178} w={74} h={126} label="MC-3" flowTime={flowTime} active={activeIdx === 4} prefix={PREFIX} />

        {/* Bright white latex crepe sheet passing through nip */}
        <rect x={14} y={230} width={110} height={6} rx={2} fill="#ffffff" stroke="#64748b" strokeWidth={0.9} />
        <rect x={124} y={231.2} width={120} height={4.2} rx={1.5} fill="#ffffff" stroke="#64748b" strokeWidth={0.9} />
        <rect x={244} y={232.2} width={140} height={3} rx={1.2} fill="#f8fafc" stroke="#0f766e" strokeWidth={1} />

        {/* Thickness gauge badge */}
        <rect x={368} y={178} width={92} height={74} rx={7} fill="#ffffff" stroke="#0f766e" strokeWidth={1.5} />
        <text x={414} y={197} textAnchor="middle" fill="#64748b" fontSize="6" fontWeight="700">BỀ DÀY SAU MC-3</text>
        <text x={414} y={222} textAnchor="middle" fill="#1c3a32" fontSize="13.5" fontWeight="800" fontFamily="ui-monospace, monospace">
          7,5–10,5
        </text>
        <text x={414} y={238} textAnchor="middle" fill="#0f766e" fontSize="7" fontWeight="800">mm · ĐẠT CHUẨN</text>
      </g>

      {/* ══ 06: BĂM CỐM TRẮNG & ĐỂ RÁO ≤ 60 PHÚT ════════════════════════════ */}
      <g transform={`translate(${STATION_XS[5]}, 0)`} opacity={stationOpacity(5, activeIdx)} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
        <rect x={12} y={232} width={58} height={3} rx={1} fill="#f8fafc" stroke="#0f766e" strokeWidth={0.9} />
        <TechCrumbler cx={94} cy={222} r={18} label="BĂM CỐM" crumbColor="#f1f5f9" flowTime={flowTime} active={activeIdx === 5} />
        <rect x={60} y={272} width={72} height={32} rx={3} fill={`url(#${PREFIX}-teal-water)`} stroke="#0f766e" strokeWidth={1.1} />

        <path d="M132 288 H164 L210 182 H232" fill="none" stroke="#0d9488" strokeWidth={6} strokeLinecap="round" opacity={0.35} />
        <path d="M132 288 H164 L210 182 H232" fill="none" stroke="#0f766e" strokeWidth={2} strokeDasharray="6 8" strokeDashoffset={-(flowTime * 36)} />

        <TechVibratingScreen x={224} y={178} w={92} label="SÀN RUNG" crumbColor="#f8fafc" flowTime={flowTime} active={activeIdx === 5} />
        {[0, 0.33, 0.66].map((o, i) => {
          const ft = ((flowTime * 1.4 + o) % 1 + 1) % 1
          return <circle key={i} cx={316 + (i - 1) * 3} cy={208 + ft * 64} r={2.2} fill="#f8fafc" stroke="#64748b" strokeWidth={0.4} />
        })}

        <TechDryingBox x={312} y={274} width={118} height={24} fillRatio={0.6 + pulse(0.15) * 0.4} tone="latex" flowTime={flowTime} />
        <EquipmentTag x={371} y={240} label="ĐỂ RÁO ≤ 60 PHÚT" active={activeIdx === 5} width={104} />
      </g>

      {/* ══ 07: LÒ SẤY 18 THÙNG & ÉP 150T ════════════════════════════════════ */}
      <g transform={`translate(${STATION_XS[6]}, 0)`} opacity={stationOpacity(6, activeIdx)} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
        <TechDryingBox x={16} y={276} width={52} height={20} fillRatio={1} tone="latex" flowTime={flowTime} />
        <TechDryingOven x={80} y={144} w={106} h={160} label="LÒ SẤY 18 THÙNG" boxCountText="Kiểm màu · ≤ 45°C" flowTime={flowTime} prefix={PREFIX} tone="latex" active={activeIdx === 6} />

        {/* Rotary cooling table */}
        {[218, 260, 304].map((lx) => (
          <rect key={lx} x={lx} y={244} width={4.5} height={FLOOR_Y - 244} fill="#64748b" />
        ))}
        <ellipse cx={264} cy={224} rx={62} ry={30} fill="#cbd5e1" stroke="#475569" strokeWidth={1.6} />
        <ellipse cx={264} cy={224} rx={34} ry={15} fill="#f7f9f8" stroke="#475569" strokeWidth={1.2} />
        {Array.from({ length: 6 }).map((_, i) => {
          const ang = (flowTime * 0.45 + i / 6) * Math.PI * 2
          const bx = 264 + Math.cos(ang) * 48
          const by = 224 + Math.sin(ang) * 22
          return <rect key={i} x={bx - 8} y={by - 5} width={16} height={10} rx={2} fill="#f8fafc" stroke="#64748b" strokeWidth={0.8} />
        })}
        <rect x={236} y={208} width={56} height={18} rx={3} fill="#0f172a" />
        <text x={264} y={220} textAnchor="middle" fill="#5eead4" fontSize="8" fontWeight="800" fontFamily="ui-monospace, monospace">
          ±20 / ±10g
        </text>

        {/* 150T Hydraulic Press */}
        <rect x={378} y={108} width={38} height={38} rx={3} fill="#0f766e" stroke="#134e4a" strokeWidth={1.4} />
        <path d="M344 146 H450 V304 H426 V218 H368 V304 H344 Z" fill="#334155" stroke="#1e293b" strokeWidth={1.5} />
        <rect x={391} y={146} width={12} height={38 + ramStroke} fill="#e2e8f0" stroke="#475569" strokeWidth={1} />
        <rect x={370} y={184 + ramStroke} width={54} height={12} rx={2} fill="#1e293b" />
        <rect x={370} y={260} width={54} height={42} rx={2} fill="#475569" />
        <rect x={376} y={236} width={42} height={22} rx={2} fill="#f1f5f9" stroke="#0f766e" strokeWidth={1.2} />
        <EquipmentTag x={397} y={84} label="MÁY ÉP 150T" sub="35 / 33,33 / 20 kg" active={activeIdx === 6} width={96} />
      </g>

      {/* ══ 08: DÒ KL 100%, KIỂM MÀU & BỌC PE ════════════════════════════════ */}
      <g transform={`translate(${STATION_XS[7]}, 0)`} opacity={stationOpacity(7, activeIdx)} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
        <rect x={18} y={256} width={434} height={8} rx={2} fill="#334155" />
        <rect x={48} y={190} width={72} height={68} rx={6} fill="#1c3a32" stroke="#0f766e" strokeWidth={1.6} />
        <rect x={60} y={214} width={48} height={44} rx={3} fill="#e7eeeb" />
        <line x1={62} y1={216 + (scanBeam - 128) * 0.8} x2={106} y2={216 + (scanBeam - 128) * 0.8} stroke="#0d9488" strokeWidth={2.2} />
        <EquipmentTag x={84} y={168} label="DÒ KL 100%" active={activeIdx === 7} width={76} />

        {/* Lovibond / Po-Mo Lab Check Card */}
        <rect x={160} y={114} width={166} height={116} rx={7} fill="#ffffff" stroke="#0f766e" strokeWidth={1.3} />
        <rect x={160} y={114} width={166} height={22} rx={7} fill="#0f766e" />
        <rect x={160} y={126} width={166} height={10} fill="#0f766e" />
        <text x={243} y={128.5} textAnchor="middle" fill="#ffffff" fontSize="6.8" fontWeight="800">KCS MÀU LOVIBOND & PO-MO</text>
        {[
          { label: "CSR3L / CSRL", val: "Màu sáng · Lovibond ≤ 6", y: 158 },
          { label: "CSRCV50 / CV60", val: "Ổn định độ nhớt ML", y: 184 },
          { label: "VILAS 1472", val: "ISO/IEC 17025 Đạt", y: 210 },
        ].map((item) => (
          <g key={item.label}>
            <text x={172} y={item.y} fill="#1c3a32" fontSize="6.5" fontWeight="800">{item.label}</text>
            <text x={314} y={item.y} textAnchor="end" fill="#0f766e" fontSize="6" fontWeight="700">{item.val}</text>
          </g>
        ))}

        {/* PE Wrap */}
        <rect x={364} y={208} width={66} height={48} rx={5} fill="#eef6f3" stroke="#0f766e" strokeWidth={1.5} />
        <rect x={378} y={222} width={38} height={26} rx={3} fill="#ffffff" stroke="#64748b" strokeWidth={1} />
        <EquipmentTag x={397} y={184} label="BỌC PE" active={activeIdx === 7} width={58} />
      </g>

      {/* ══ 09: DÁN QR & KHO TP ══════════════════════════════════════════════ */}
      <g transform={`translate(${STATION_XS[8]}, 0)`} opacity={stationOpacity(8, activeIdx)} style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}>
        <rect x={18} y={118} width={116} height={164} rx={8} fill="#ffffff" stroke="#0f766e" strokeWidth={1.3} />
        <rect x={18} y={118} width={116} height={22} rx={8} fill="#0f766e" />
        <rect x={18} y={130} width={116} height={10} fill="#0f766e" />
        <text x={76} y={132.5} textAnchor="middle" fill="#ffffff" fontSize="6.6" fontWeight="800">TEM QR MỦ NƯỚC</text>
        <TechMiniQr x={50} y={152} size={52} />
        <text x={76} y={222} textAnchor="middle" fill="#1e293b" fontSize="6.8" fontWeight="800">CSR3L · 36 bành × 35 kg</text>
        <rect x={30} y={248} width={92} height={20} rx={4} fill="#eef6f3" stroke="#0d9488" strokeWidth={1} />
        <text x={76} y={261} textAnchor="middle" fill="#0f766e" fontSize="6.8" fontWeight="800" fontFamily="ui-monospace, monospace">
          2045CS/26
        </text>

        <polygon points="300,118 462,118 468,132 294,132" fill="#0f766e" />
        <rect x={304} y={132} width={5} height={FLOOR_Y - 132} fill="#475569" />
        <rect x={452} y={132} width={5} height={FLOOR_Y - 132} fill="#475569" />
        <rect x={309} y={132} width={143} height={FLOOR_Y - 132} fill="#f1f5f3" opacity={0.8} />
        <TechPallet x={316} y={252} label="2045CS/26" tone="latex" />
        <TechPallet x={316} y={196} label="2045CS/26" tone="latex" />
        <TechPallet x={386} y={252} label="CV50/CV60" tone="latex" />
        <EquipmentTag x={381} y={96} label="KHO TP MỦ NƯỚC" active={activeIdx === 8} width={104} />

        <TechForklift
          x={forkX - STATION_XS[8]}
          liftY={forkLift}
          wheelAngle={pulse(0.14) * 200}
          load={<TechPallet x={52} y={10} label="2045CS/26" tone="latex" />}
        />
      </g>

      {/* ══ 10: XUẤT HÀNG & TRUY XUẤT EUDR (CLICKABLE) ═══════════════════════ */}
      <g
        transform={`translate(${STATION_XS[9]}, 0)`}
        opacity={stationOpacity(9, activeIdx)}
        style={{ transition: "opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)" }}
      >
        {/* Export Container */}
        <rect x={16} y={154} width={166} height={114} rx={3} fill="#0f766e" stroke="#134e4a" strokeWidth={1.6} />
        <rect x={32} y={182} width={134} height={46} rx={5} fill="#122620" opacity={0.88} />
        <text x={99} y={201} textAnchor="middle" fill="#ffffff" fontSize="9" fontWeight="800" fontFamily="ui-monospace, monospace">
          2045CS/26
        </text>
        <text x={99} y={217} textAnchor="middle" fill="#5eead4" fontSize="6.8" fontWeight="700">
          CSR3L · VILAS 1472
        </text>
        <rect x={12} y={268} width={174} height={12} rx={2} fill="#334155" />
        <circle cx={46} cy={292} r={12} fill="#1e293b" />
        <circle cx={46} cy={292} r={5.5} fill="#cbd5e1" />
        <circle cx={152} cy={292} r={12} fill="#1e293b" />
        <circle cx={152} cy={292} r={5.5} fill="#cbd5e1" />

        {/* EUDR QR Card */}
        <rect x={202} y={84} width={262} height={204} rx={10} fill="#ffffff" stroke="#0f766e" strokeWidth={1.8} />
        <rect x={202} y={84} width={262} height={24} rx={10} fill="#1c3a32" />
        <rect x={202} y={96} width={262} height={12} fill="#1c3a32" />
        <text x={333} y={100} textAnchor="middle" fill="#ffffff" fontSize="7" fontWeight="800">
          TRUY XUẤT NGUỒN GỐC EUDR · MỦ NƯỚC
        </text>
        <TechMiniQr x={222} y={128} size={76} />
        <line x1={214} y1={scanBeam} x2={306} y2={scanBeam} stroke="#0d9488" strokeWidth={2.5} opacity={0.85} />
        <text x={260} y={230} textAnchor="middle" fill="#1c3a32" fontSize="8" fontWeight="800" fontFamily="ui-monospace, monospace">
          2045CS/26
        </text>
        <g data-interactive="true" onClick={onOpenQr} className="cursor-pointer">
          <rect x={210} y={240} width={100} height={20} rx={5} fill="#eef5f2" stroke="#0f766e" strokeWidth={0.9} />
          <text x={260} y={252.5} textAnchor="middle" fill="#0f766e" fontSize="6.4" fontWeight="700">
            Bấm xem hồ sơ EUDR →
          </text>
        </g>

        <line x1={322} y1={122} x2={322} y2={268} stroke="#e2e8f0" strokeWidth={1} />
        {[
          { k: "CHỦNG LOẠI", v: "CSR3L / CSRL / CV50/60" },
          { k: "ĐIỂM THU GOM", v: "Đội 4 · Điểm E4" },
          { k: "LÔ VƯỜN", v: "Lô 08B · 19,2 ha" },
          { k: "GPS", v: "12.6582°N, 105.2391°E" },
          { k: "LAB", v: "Vilas 1472 · Đạt" },
        ].map((row, idx) => (
          <g key={row.k}>
            <text x={334} y={134 + idx * 28} fill="#64748b" fontSize="5.2" fontWeight="700">{row.k}</text>
            <text x={334} y={146 + idx * 28} fill="#1e293b" fontSize="6.8" fontWeight="800">{row.v}</text>
          </g>
        ))}
      </g>
    </svg>
  )
}
