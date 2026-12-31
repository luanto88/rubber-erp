import type { LStr } from "@/lib/homepage-i18n"

export type ProductionLineKey = "cup_lump" | "latex"

export type CameraBox = {
  x: number
  y: number
  w: number
  h: number
}

export type TwinStepItem = {
  id: string
  step: string
  durationMs: number
  title: LStr
  caption: LStr
  equipment: LStr
  spec: LStr
  zoneTag: LStr
}

export type SampleKey = "csr10" | "csr3l"

export type SampleLotInfo = {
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

export const SAMPLE_LOTS: Record<SampleKey, SampleLotInfo> = {
  csr10: {
    lotCode: "XH-KH-161226/1",
    grade: "CSR10",
    palletSpec: "3.456 bành · 24 lô · 4 xe (Kumho)",
    plot: "Lô E1 (5.14PH.01.09.010) · Đội 1 · NT 1",
    area: "17.80 ha · 8.444 cây",
    gps: "12.6192°N, 105.4778°E",
    lab: "Đạt TCCS 112:2022 · Vilas 1472",
    storageLabel: "Giống RRIV 4 · Trồng 2009 · Mở cạo 2023",
    accent: "text-teal-800",
    badgeBg: "bg-teal-50 text-teal-800 border-teal-200",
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
    accent: "text-emerald-800",
    badgeBg: "bg-emerald-50 text-emerald-800 border-emerald-200",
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

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

export function easeInOutCubic(t: number): number {
  const c = clamp01(t)
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2
}

export function pseudoRand(n: number): number {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453
  // Làm tròn để máy chủ và trình duyệt ra đúng cùng một chuỗi số (tránh lỗi hydration)
  return Math.floor((x - Math.floor(x)) * 1000) / 1000
}

export function stationOpacity(idx: number, activeIdx: number): number {
  // Bước vừa qua còn hiện mờ để nối mạch sang bước đang xem
  return idx === activeIdx ? 1 : idx === activeIdx - 1 ? 0.32 : 0
}

/** Phần đuôi của bước trước còn thấy ở mép trái khung hình */
const TAIL = 104

/** Khung máy quay 2:1 ôm trọn một trạm, kèm phần đuôi của bước trước */
export function stationCamera(x: number, width: number, first: boolean): CameraBox {
  const tail = first ? 26 : TAIL
  const w = width + tail + 26
  const h = w / 2
  return { x: x - tail, y: 304 - h * 0.76, w, h }
}
