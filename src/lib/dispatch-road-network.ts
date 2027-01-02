// Mạng lưới đường xe tải (500m × 500m / lô) & danh mục 26 Nhà đội + 5 Công trình đã chuẩn hóa
// từ bản đồ xác nhận NT1_final.png, NT2_final.png, NT3_final.png (2027-01-02).
// Dùng chung cho Bản đồ lô (MapClient), Điều xe (dispatch/page.tsx), Modal lộ trình, và các caller tính km.

export type RoadType = "soi_do_8m" | "dat_8m" | "dat_6m" | "nhanh_lo"

export type RoadEdge = {
  r1: number
  c1: number
  r2: number
  c2: number
  type: RoadType
  km: number
  label: string
  custom?: boolean
}

export type CustomRoadEdge = {
  r1: number
  c1: number
  r2: number
  c2: number
  type?: RoadType
  label?: string
}

export type RoadConfig = {
  allowDat8: boolean
  allowDat6: boolean
  /** Danh sách khóa cạnh không hướng bị khóa/đóng (từ roadEdgeKey) */
  disabledEdgeKeys: string[]
  /** Các đoạn đường nhánh người dùng tự thêm trên bản đồ lộ trình */
  customEdges: CustomRoadEdge[]
}

export type SavedRouteTemplate = {
  key: string
  diemGn: string[]
  loTrinh: string[]
  updatedAt?: string
}

export type DispatchRoadSettings = {
  roadConfig: RoadConfig
  /** Ánh xạ routeTemplateKey(diemGn) → thứ tự lo_trinh mặc định cho các lần sau */
  routeTemplates: Record<string, SavedRouteTemplate>
  /** Ánh xạ house.id (vd "E1", "fac_nmcb") → URL ảnh hoặc data URL */
  housePhotos: Record<string, string>
}

export type TeamHouse = {
  id: string
  code: string
  name: string
  oldName: string
  doi: number
  nt: "NT 1" | "NT 2" | "NT 3"
  cell: string
  corner: string
  /** Tọa độ nút giao trên đồ thị đường (dùng cho Dijkstra tính km) */
  r: number
  c: number
  /** Tọa độ hiển thị thực tế bên trong góc của chính lô đó (khớp ô vuông vàng) */
  displayR: number
  displayC: number
  lat: number
  lng: number
  branchKm: number
  roadNote: string
  note: string
}

export type KeyFacility = {
  id: string
  code: string
  name: string
  kind: "factory" | "facility" | "bridge"
  nt: "Công trình" | "Hạ tầng"
  cell: string
  corner: string
  r: number
  c: number
  lat: number
  lng: number
  roadNote: string
  note: string
}

export type RoutePointLike = {
  ma_lo: string
  lat: number
  lng: number
}

export type RouteLegBreakdown = {
  idx: number
  fromCode: string
  toCode: string
  soi: number
  dat8: number
  dat6: number
  branch: number
  newKm: number
  oldManhattanKm: number
  summary: string
  nodes: Array<{ r: number; c: number; lat: number; lng: number }>
  edges: Array<{ r1: number; c1: number; r2: number; c2: number; type: RoadType; km: number; label: string }>
  fallbackSegments: Array<{ r1: number; c1: number; r2: number; c2: number }>
}

export type RouteAnimSegment = {
  r1: number
  c1: number
  r2: number
  c2: number
  lat1: number
  lng1: number
  lat2: number
  lng2: number
  kmStart: number
  kmEnd: number
  label: string
  legIdx: number
  type: RoadType
}

export type ComputedRoadRoute = {
  totalKm: number
  rawTotalKm: number
  oldManhattanKm: number
  breakdown: {
    soi: number
    dat8: number
    dat6: number
    branch: number
    axis: number
  }
  legs: RouteLegBreakdown[]
  animSegments: RouteAnimSegment[]
  orderedStops: string[]
}

// ── Hằng số hệ lưới 23 đường ngang (A→V) × 19 đường dọc (01→18) từ GeoJSON thật ──
export const ROAD_ROW_LINES: readonly number[] = [
  12.639506, 12.634935, 12.63042, 12.625913, 12.621387, 12.61683,
  12.612308, 12.607799, 12.60327, 12.598733, 12.594214, 12.589719,
  12.585182, 12.58064, 12.576135, 12.57162, 12.567118, 12.562606,
  12.558075, 12.553522, 12.549056, 12.54455, 12.539466,
]

export const ROAD_COL_LINES: readonly number[] = [
  105.476008, 105.479965, 105.484026, 105.488631, 105.493254, 105.497822,
  105.502431, 105.507039, 105.511648, 105.516243, 105.520846, 105.525446,
  105.530084, 105.534699, 105.5393, 105.543877, 105.548514, 105.553151,
  105.557693,
]

export const ROAD_TYPE_META: Record<RoadType, { label: string; color: string; dash: string; width: number }> = {
  soi_do_8m: { label: "Sỏi đỏ 8m", color: "#991b1b", dash: "", width: 3.4 },
  dat_8m: { label: "Đất 8m", color: "#0e7490", dash: "7 4", width: 3.0 },
  dat_6m: { label: "Đất 6m", color: "#15803d", dash: "5 4", width: 2.6 },
  nhanh_lo: { label: "Nhánh lô", color: "#ef4444", dash: "", width: 2.6 },
}

export const FACTORY_GRID_R = 12.73
export const FACTORY_GRID_C = 5
export const FACTORY_NODE_KEY = "12.73,5"
export const KM_PER_DEG = 111.32

/** 4 điểm dấu X đen không có nhà đội — giữ dữ liệu lịch sử nhưng chặn chọn mới trong Điều xe. */
export const BLOCKED_DELIVERY_POINT_CODES = ["C2", "G5", "G9", "C16"] as const
export const BLOCKED_DELIVERY_POINT_SET = new Set<string>(BLOCKED_DELIVERY_POINT_CODES)

export function isBlockedDeliveryPoint(code: string | null | undefined): boolean {
  return BLOCKED_DELIVERY_POINT_SET.has(String(code ?? "").trim().toUpperCase())
}

export const DEFAULT_ROAD_CONFIG: RoadConfig = {
  allowDat8: true,
  allowDat6: true,
  disabledEdgeKeys: [],
  customEdges: [],
}

export function createDefaultRoadSettings(): DispatchRoadSettings {
  return {
    roadConfig: {
      allowDat8: true,
      allowDat6: true,
      disabledEdgeKeys: [],
      customEdges: [],
    },
    routeTemplates: {},
    housePhotos: {},
  }
}

export function normalizeRoadConfig(input?: Partial<RoadConfig> | null): RoadConfig {
  return {
    allowDat8: input?.allowDat8 !== false,
    allowDat6: input?.allowDat6 !== false,
    disabledEdgeKeys: Array.isArray(input?.disabledEdgeKeys)
      ? [...new Set(input.disabledEdgeKeys.map((k) => String(k || "").trim()).filter(Boolean))]
      : [],
    customEdges: Array.isArray(input?.customEdges)
      ? input.customEdges
          .filter((e) => e && [e.r1, e.c1, e.r2, e.c2].every((v) => Number.isFinite(Number(v))))
          .map((e) => ({
            r1: Number(e.r1),
            c1: Number(e.c1),
            r2: Number(e.r2),
            c2: Number(e.c2),
            type: e.type && e.type in ROAD_TYPE_META ? e.type : "nhanh_lo",
            label: typeof e.label === "string" && e.label.trim() ? e.label.trim() : "Nhánh bổ sung",
          }))
      : [],
  }
}

export function gridToLatLng(r: number, c: number): [number, number] {
  const r0 = Math.max(0, Math.min(21, Math.floor(r)))
  const c0 = Math.max(0, Math.min(17, Math.floor(c)))
  const lat = ROAD_ROW_LINES[r0] + (ROAD_ROW_LINES[r0 + 1] - ROAD_ROW_LINES[r0]) * (r - r0)
  const lng = ROAD_COL_LINES[c0] + (ROAD_COL_LINES[c0 + 1] - ROAD_COL_LINES[c0]) * (c - c0)
  return [Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6]
}

export function latLngToGrid(lat: number, lng: number): [number, number] {
  let r = 0
  if (lat >= ROAD_ROW_LINES[0]) r = 0
  else if (lat <= ROAD_ROW_LINES[22]) r = 22
  else {
    for (let i = 0; i < 22; i++) {
      if (lat <= ROAD_ROW_LINES[i] && lat >= ROAD_ROW_LINES[i + 1]) {
        r = i + (ROAD_ROW_LINES[i] - lat) / (ROAD_ROW_LINES[i] - ROAD_ROW_LINES[i + 1])
        break
      }
    }
  }
  let c = 0
  if (lng <= ROAD_COL_LINES[0]) c = 0
  else if (lng >= ROAD_COL_LINES[18]) c = 18
  else {
    for (let i = 0; i < 18; i++) {
      if (lng >= ROAD_COL_LINES[i] && lng <= ROAD_COL_LINES[i + 1]) {
        c = i + (lng - ROAD_COL_LINES[i]) / (ROAD_COL_LINES[i + 1] - ROAD_COL_LINES[i])
        break
      }
    }
  }
  return [Math.round(r * 1000) / 1000, Math.round(c * 1000) / 1000]
}

export function roadNodeKey(r: number, c: number): string {
  const fmt = (n: number) => String(Math.round(n * 100) / 100)
  return `${fmt(r)},${fmt(c)}`
}

export function roadEdgeKey(r1: number, c1: number, r2: number, c2: number): string {
  const a = roadNodeKey(r1, c1)
  const b = roadNodeKey(r2, c2)
  return a < b ? `${a}|${b}` : `${b}|${a}`
}

export function routeTemplateKey(diemGn: string[]): string {
  return [...new Set((diemGn || []).map((s) => String(s || "").trim().toUpperCase()).filter(Boolean))]
    .sort()
    .join("|")
}

// ── 26 Nhà đội chuẩn hóa (tên theo chuẩn 1A) ──
// Tọa độ [lat, lng] được lấy trực tiếp từ đỉnh góc đa giác thực trong Lo cao su - 2026_Full.geojson
// (lùi ~0.00018° ≈ 19–20m vào strictly bên trong lô); (r, c) giữ nguyên làm nút đồ thị đường Dijkstra.
type RawHouse = Omit<TeamHouse, "displayR" | "displayC">
const RAW_TEAM_HOUSES: RawHouse[] = [
  // NT 1 (Đội 1–4: 8 Nhà đội)
  { id: "E1",  code: "E1",  name: "Nhà đội E1 (Đội 1)",  oldName: "Đội 1 - NT1", doi: 1, nt: "NT 1", cell: "E1",  corner: "Góc Đông Bắc trong lô E1", r: 4,     c: 1,  lat: 12.621226, lng: 105.479258, branchKm: 0,    roadNote: "Trực tiếp trên đường CP sỏi đỏ 8m (D/E)", note: "Gần cụm Văn phòng Công ty" },
  { id: "G3",  code: "G3",  name: "Nhà đội G3 (Đội 1)",  oldName: "Đội 5 - NT1", doi: 1, nt: "NT 1", cell: "G3",  corner: "Góc Đông Nam trong lô G3", r: 7,     c: 3,  lat: 12.608098, lng: 105.488473, branchKm: 0.5,  roadNote: "Nhánh lô 0.5 km đi Đông theo G/H → trục sỏi đỏ 04/05", note: "Đã xác nhận theo nét đỏ trên ảnh mẫu" },
  { id: "B5",  code: "B5",  name: "Nhà đội B5 (Đội 2)",  oldName: "Đội 2 - NT1", doi: 2, nt: "NT 1", cell: "B5",  corner: "Góc Đông Nam trong lô B5", r: 2,     c: 5,  lat: 12.630690, lng: 105.497610, branchKm: 0,    roadNote: "Trực tiếp trên đường CP sỏi đỏ 8m (nhánh vòng B/C)", note: "Khu vực phía Bắc nông trường 1" },
  { id: "D9",  code: "D9",  name: "Nhà đội D9 (Đội 2)",  oldName: "Đội 3 - NT1", doi: 2, nt: "NT 1", cell: "D9",  corner: "Góc Tây Bắc trong lô D9", r: 3,     c: 8,  lat: 12.625672, lng: 105.511891, branchKm: 0,    roadNote: "Trực tiếp trên đường CP sỏi đỏ 8m (C/D)", note: "Gần Phân xưởng 1 (khu D7)" },
  { id: "G8",  code: "G8",  name: "Nhà đội G8 (Đội 3)",  oldName: "Đội 4 - NT1", doi: 3, nt: "NT 1", cell: "G8",  corner: "Góc Đông Nam trong lô G8", r: 7,     c: 8,  lat: 12.608048, lng: 105.511411, branchKm: 0.5,  roadNote: "Nhánh lô 0.5 km đi Nam theo 08/09 → sỏi đỏ H/I", note: "Không băng qua suối" },
  { id: "J7",  code: "J7",  name: "Nhà đội J7 (Đội 3)",  oldName: "Đội 6 - NT1", doi: 3, nt: "NT 1", cell: "J7",  corner: "Góc Đông Bắc trong lô J7", r: 9,     c: 7,  lat: 12.598522, lng: 105.506887, branchKm: 0.5,  roadNote: "Nhánh lô 0.5 km đi Tây theo I/J → trục sỏi đỏ 06/07", note: "Phía Đông Nam trụ sở NT1" },
  { id: "L2",  code: "L2",  name: "Nhà đội L2 (Đội 4)",  oldName: "Đội 7 - NT1", doi: 4, nt: "NT 1", cell: "L2",  corner: "Góc Đông Bắc trong lô L1 (sát góc L2)", r: 11,    c: 1,  lat: 12.589553, lng: 105.479207, branchKm: 1.5,  roadNote: "Nhánh lô 1.5 km đi Nam theo 01/02 → sỏi đỏ N/O", note: "Biên Tây khu vực NT1" },
  { id: "N7",  code: "N7",  name: "Nhà đội N7 (Đội 4)",  oldName: "Đội 8 - NT1", doi: 4, nt: "NT 1", cell: "N7",  corner: "Cạnh Đông bên trong lô N7", r: 13.3,  c: 7,  lat: 12.579270, lng: 105.506878, branchKm: 0.35, roadNote: "Nhánh lô 0.35 km đi Nam xuống trục sỏi đỏ N/O", note: "Ngoại lệ giữ vị trí hơi lệch theo xác nhận" },

  // NT 2 (Đội 5–8: 9 Nhà đội)
  { id: "C17", code: "C17", name: "Nhà đội C17 (Đội 5)", oldName: "Đội 6 - NT2", doi: 5, nt: "NT 2", cell: "C17", corner: "Góc Tây Bắc trong lô C17", r: 2,     c: 16, lat: 12.630125, lng: 105.548800, branchKm: 0,    roadNote: "Trực tiếp trên đường đất 6m (B/C)", note: "Đi qua đoạn nối dọc 500m B/C–C/D tại cột 13/14" },
  { id: "D11", code: "D11", name: "Nhà đội D11 (Đội 5)", oldName: "Đội 1 - NT2", doi: 5, nt: "NT 2", cell: "D11", corner: "Góc Đông Bắc trong lô D11", r: 3,     c: 11, lat: 12.625690, lng: 105.525280, branchKm: 0,    roadNote: "Trực tiếp trên đường CP sỏi đỏ 8m (C/D)", note: "Phía Tây Ban chỉ huy NT2" },
  { id: "H11", code: "H11", name: "Nhà đội H11 (Đội 6)", oldName: "Đội 3 - NT2", doi: 6, nt: "NT 2", cell: "H11", corner: "Góc Đông Nam trong lô H11", r: 8,     c: 11, lat: 12.603506, lng: 105.525258, branchKm: 0,    roadNote: "Trực tiếp trên đường CP sỏi đỏ 8m (H/I)", note: "Trung tâm Tây Nam NT2" },
  { id: "K10", code: "K10", name: "Nhà đội K10 (Đội 6)", oldName: "Đội 4 - NT2", doi: 6, nt: "NT 2", cell: "K10", corner: "Góc Đông Bắc trong lô K10", r: 10,    c: 10, lat: 12.594020, lng: 105.520664, branchKm: 1.0,  roadNote: "Nhánh lô 1.0 km đi Bắc theo 10/11 → sỏi đỏ H/I", note: "Tránh 2 suối hai bên (đúng nét đỏ ảnh mẫu)" },
  { id: "L12", code: "L12", name: "Nhà đội L12 (Đội 6)", oldName: "Điểm bổ sung (L12)", doi: 6, nt: "NT 2", cell: "L12", corner: "Góc Đông Nam trong lô L12", r: 12,    c: 12, lat: 12.585400, lng: 105.529855, branchKm: 0,    roadNote: "Trực tiếp trên đường CP sỏi đỏ 8m (12/13)", note: "Bổ sung từ NT2_final.png" },
  { id: "H13", code: "H13", name: "Nhà đội H13 (Đội 7)", oldName: "Đội 7 - NT2", doi: 7, nt: "NT 2", cell: "H13", corner: "Góc Đông Nam trong lô H13", r: 8,     c: 13, lat: 12.603464, lng: 105.534484, branchKm: 0,    roadNote: "Trực tiếp trên đường CP sỏi đỏ 8m (13/14)", note: "Đoạn dọc 13/14" },
  { id: "L14", code: "L14", name: "Nhà đội L14 (Đội 7)", oldName: "Đội 5 - NT2", doi: 7, nt: "NT 2", cell: "L14", corner: "Góc giáp suối trong lô L14", r: 11.4,  c: 14, lat: 12.588150, lng: 105.538969, branchKm: 0.8,  roadNote: "Nhánh lô 0.8 km đi Nam–Đông → đất 6m (15/16)", note: "Ngoại lệ giữ góc giáp suối theo xác nhận" },
  { id: "F16", code: "F16", name: "Nhà đội F16 (Đội 8)", oldName: "Đội 2 - NT2", doi: 8, nt: "NT 2", cell: "F16", corner: "Góc Đông Bắc trong lô F16", r: 5,     c: 16, lat: 12.616492, lng: 105.548307, branchKm: 1.5,  roadNote: "Nhánh lô 1.5 km đi Tây theo E/F → sỏi đỏ 13/14", note: "Tránh 2 suối D16 & G16" },
  { id: "I16", code: "I16", name: "Nhà đội I16 (Đội 8)", oldName: "Đội 8 - NT2", doi: 8, nt: "NT 2", cell: "I16", corner: "Góc Đông Nam trong lô I16", r: 9,     c: 16, lat: 12.598878, lng: 105.548266, branchKm: 0,    roadNote: "Trực tiếp trên đường CP sỏi đỏ 8m (I/J)", note: "Trục ngang Đông NT2" },

  // NT 3 (Đội 9–12: 9 Nhà đội)
  { id: "P3",  code: "P3",  name: "Nhà đội P3 (Đội 9)",  oldName: "Đội 1 - NT3", doi: 9,  nt: "NT 3", cell: "P3",  corner: "Góc Đông Nam trong lô P3", r: 16,    c: 3,  lat: 12.567384, lng: 105.488414, branchKm: 0.5,  roadNote: "Nhánh lô 0.5 km đi Tây theo P/Q → đất 8m (02/03)", note: "Đã xác nhận theo nét đỏ trên ảnh mẫu" },
  { id: "U2",  code: "U2",  name: "Nhà đội U2 (Đội 9)",  oldName: "Đội 2 - NT3", doi: 9,  nt: "NT 3", cell: "U2",  corner: "Góc Đông Nam trong lô U2", r: 21,    c: 2,  lat: 12.544791, lng: 105.483744, branchKm: 0,    roadNote: "Trực tiếp cuối đường đất 8m (02/03)", note: "Cực Tây Nam NT3" },
  { id: "P11", code: "P11", name: "Nhà đội P11 (Đội 10)", oldName: "Đội 5 - NT3", doi: 10, nt: "NT 3", cell: "P11", corner: "Góc Tây Bắc trong lô P11", r: 15,    c: 10, lat: 12.571386, lng: 105.521041, branchKm: 0.5,  roadNote: "Nhánh lô 0.5 km đi Bắc theo 10/11 → sỏi đỏ N/O", note: "Không băng qua suối" },
  { id: "Q7",  code: "Q7",  name: "Nhà đội Q7 (Đội 10)", oldName: "Đội 3 - NT3", doi: 10, nt: "NT 3", cell: "Q7",  corner: "Góc Đông Bắc trong lô Q7", r: 16,    c: 7,  lat: 12.566923, lng: 105.506821, branchKm: 0.5,  roadNote: "Nhánh lô 0.5 km đi Tây theo P/Q → sỏi đỏ 06/07", note: "Gần trục chính 06/07" },
  { id: "T7",  code: "T7",  name: "Nhà đội T7 (Đội 11)", oldName: "Đội 4 - NT3", doi: 11, nt: "NT 3", cell: "T7",  corner: "Góc Đông Nam trong lô T7", r: 20,    c: 7,  lat: 12.549272, lng: 105.506797, branchKm: 0,    roadNote: "Trực tiếp trên đường đất 6m (T/U)", note: "Giữ nguyên theo bản gốc" },
  { id: "U11", code: "U11", name: "Nhà đội U11 (Đội 11)", oldName: "Đội 6 - NT3", doi: 11, nt: "NT 3", cell: "U11", corner: "Góc Tây Bắc trong lô U11", r: 20,    c: 10, lat: 12.548812, lng: 105.520993, branchKm: 0,    roadNote: "Trực tiếp cuối đường đất 6m (T/U)", note: "Phía Nam NT3" },
  { id: "P14", code: "P14", name: "Nhà đội P14 (Đội 12)", oldName: "Đội 7 - NT3", doi: 12, nt: "NT 3", cell: "P14", corner: "Góc Đông Bắc trong lô P14", r: 15,    c: 14, lat: 12.571357, lng: 105.539002, branchKm: 0,    roadNote: "Trực tiếp trên đường đất 8m (14/15)", note: "Kết nối qua trục Q/R (không nối thẳng N/O)" },
  { id: "S12", code: "S12", name: "Nhà đội S12 (Đội 12)", oldName: "Điểm bổ sung (S12)", doi: 12, nt: "NT 3", cell: "S12", corner: "Góc Tây Bắc trong lô S12", r: 18,    c: 11, lat: 12.557798, lng: 105.525613, branchKm: 0.5,  roadNote: "Nhánh lô 0.5 km đi Bắc theo 11/12 → đất 8m Q/R", note: "Bổ sung từ NT3_final.png, không qua suối" },
  { id: "S15", code: "S15", name: "Nhà đội S15 (Đội 12)", oldName: "Đội 8 - NT3", doi: 12, nt: "NT 3", cell: "S15", corner: "Góc Đông Bắc trong lô S15", r: 18,    c: 15, lat: 12.557770, lng: 105.543567, branchKm: 0,    roadNote: "Trực tiếp trên đường đất 6m (R/S)", note: "Vùng khoanh cam trên sơ đồ 2024" },
]

export const TEAM_HOUSES: TeamHouse[] = RAW_TEAM_HOUSES.map((h) => {
  const [displayR, displayC] = latLngToGrid(h.lat, h.lng)
  return { ...h, displayR, displayC }
})

export const TEAM_HOUSE_BY_CODE = new Map<string, TeamHouse>(
  TEAM_HOUSES.map((h) => [h.code.toUpperCase(), h]),
)

type RawFacility = Omit<KeyFacility, "lat" | "lng">
const RAW_KEY_FACILITIES: RawFacility[] = [
  { id: "fac_nmcb", code: "NMCB", name: "NMCB Phước Hòa (Nhà máy)", kind: "factory", nt: "Công trình", cell: "M5", corner: "Cổng nhà máy M5", r: 12.73, c: 5, roadNote: "Nối ra trục chính CP sỏi đỏ 8m (06/07)", note: "Điểm xuất phát & kết thúc mặc định của mọi chuyến xe" },
  { id: "fac_cty",  code: "C.TY", name: "Văn phòng Công ty (11.32 ha)", kind: "facility", nt: "Công trình", cell: "D1", corner: "Đầu Tây D/E", r: 3.75, c: 0.55, roadNote: "Đầu Tây đường CP sỏi đỏ 8m (D/E)", note: "Khu điều hành Công ty" },
  { id: "fac_nt1",  code: "NT1",  name: "Ban chỉ huy NT 1 (8.2 ha)", kind: "facility", nt: "Công trình", cell: "I6", corner: "Nút H/I × 06/07", r: 8.2, c: 5.85, roadNote: "Nút giao CP sỏi đỏ 8m (06/07 & H/I)", note: "Trung tâm điều hành Nông trường 1" },
  { id: "fac_nt2",  code: "NT2",  name: "Ban chỉ huy NT 2 (14.94 ha)", kind: "facility", nt: "Công trình", cell: "D13", corner: "Nút C/D × 12/13", r: 3.55, c: 12.5, roadNote: "Nút giao CP sỏi đỏ 8m (C/D, D/E, 12/13, 13/14)", note: "Trung tâm điều hành Nông trường 2" },
  { id: "fac_nt3",  code: "NT3",  name: "Ban chỉ huy NT 3 (16.37 ha)", kind: "facility", nt: "Công trình", cell: "S7", corner: "Giáp 06/07", r: 18.35, c: 6.45, roadNote: "Giáp đường CP sỏi đỏ 8m (06/07)", note: "Trung tâm điều hành Nông trường 3" },
  { id: "br_damthep", code: "CẦU", name: "Cầu dầm thép", kind: "bridge", nt: "Hạ tầng", cell: "L/M-06/07", corner: "Trục 06/07", r: 12, c: 6, roadNote: "Trục chính CP sỏi đỏ 8m (06/07)", note: "Vượt suối Đông Bắc NMCB" },
  { id: "br_congban", code: "CỐNG", name: "Cống bản 2.4×3×6m", kind: "bridge", nt: "Hạ tầng", cell: "R/S-06/07", corner: "Trục 06/07", r: 18, c: 6, roadNote: "Trục chính CP sỏi đỏ 8m (06/07)", note: "Ngay phía Bắc BCH NT3" },
]

export const KEY_FACILITIES: KeyFacility[] = RAW_KEY_FACILITIES.map((f) => {
  const [lat, lng] = gridToLatLng(f.r, f.c)
  return { ...f, lat, lng }
})

// ── Đồ thị đường xe tải chuẩn (148 đoạn, 143 nút liên thông) ──
function buildDefaultRoadEdges(): RoadEdge[] {
  const edges: RoadEdge[] = []
  const addChain = (pts: [number, number][], type: RoadType, label: string) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const [r1, c1] = pts[i]
      const [r2, c2] = pts[i + 1]
      const km = Math.round(Math.hypot(r2 - r1, c2 - c1) * 0.5 * 10000) / 10000
      edges.push({ r1, c1, r2, c2, type, km, label })
    }
  }
  const addLine = (r1: number, c1: number, r2: number, c2: number, type: RoadType, label: string) => {
    const pts: [number, number][] = []
    if (r1 === r2) {
      const step = c2 >= c1 ? 1 : -1
      for (let c = c1; c !== c2 + step; c += step) pts.push([r1, c])
    } else if (c1 === c2) {
      const step = r2 >= r1 ? 1 : -1
      for (let r = r1; r !== r2 + step; r += step) pts.push([r, c1])
    } else {
      pts.push([r1, c1], [r2, c2])
    }
    addChain(pts, type, label)
  }

  // A. Đường CP sỏi đỏ 8m (trục xương sống bắt buộc)
  addLine(4, 0, 4, 13, "soi_do_8m", "Trục ngang D/E (CP sỏi đỏ 8m)")
  addLine(2, 4, 7, 4, "soi_do_8m", "Nhánh dọc 04/05 (CP sỏi đỏ 8m)")
  addLine(2, 4, 2, 6, "soi_do_8m", "Nhánh vòng B/C (CP sỏi đỏ 8m)")
  addLine(2, 6, 3, 6, "soi_do_8m", "Đoạn nối 06/07 B/C–C/D (CP sỏi đỏ 8m)")
  addLine(3, 6, 3, 13, "soi_do_8m", "Trục ngang C/D (CP sỏi đỏ 8m)")
  addChain([[7, 4], [7, 5], [8, 6]], "soi_do_8m", "Đoạn vòng qua BCH NT1 (CP sỏi đỏ 8m)")
  addLine(8, 6, 8, 12, "soi_do_8m", "Trục ngang H/I (CP sỏi đỏ 8m)")
  addLine(8, 6, 12, 6, "soi_do_8m", "Trục chính 06/07 (CP sỏi đỏ 8m)")
  addChain([[12, 6], [12.73, 6], [13, 6]], "soi_do_8m", "Trục chính 06/07 cổng NMCB")
  addLine(13, 6, 22, 6, "soi_do_8m", "Trục chính 06/07 xuống NT3 (CP sỏi đỏ 8m)")
  addChain([[12.73, 5], [12.73, 6]], "soi_do_8m", "Đường vào cổng NMCB Phước Hòa")
  addLine(0, 12, 14, 12, "soi_do_8m", "Trục Đông 12/13 (CP sỏi đỏ 8m)")
  addLine(3, 13, 9, 13, "soi_do_8m", "Trục dọc 13/14 NT2 (CP sỏi đỏ 8m)")
  addLine(9, 12, 9, 18, "soi_do_8m", "Trục ngang I/J Đông NT2 (CP sỏi đỏ 8m)")
  // N/O CHỈ nối cột 0 → 12 (KHÔNG nối thẳng 12/13 sang 14/15 — phải đi vòng)
  addLine(14, 0, 14, 12, "soi_do_8m", "Trục ngang N/O ranh NT1–NT3 (CP sỏi đỏ 8m)")

  // B. Đường đất 8m (NT3)
  addLine(14, 2, 21, 2, "dat_8m", "Trục dọc 02/03 NT3 Tây (Đất 8m)")
  addLine(17, 6, 17, 15, "dat_8m", "Trục ngang Q/R NT3 (Đất 8m)")
  addLine(14, 14, 17, 14, "dat_8m", "Nhánh dọc 14/15 Đội 12 (Đất 8m)")

  // C. Đường đất 6m (Mùa khô — có đoạn nối dọc 500m B/C–C/D tại 13/14)
  addLine(3, 13, 3, 16, "dat_6m", "Nhánh ngang C/D Đông Bắc NT2 (Đất 6m)")
  addLine(2, 13, 2, 17, "dat_6m", "Nhánh ngang B/C vào C17 (Đất 6m)")
  addChain([[2, 13], [3, 13]], "dat_6m", "Đoạn nối 500m B/C → C/D tại 13/14 (Đất 6m)")
  addLine(9, 15, 14, 15, "dat_6m", "Nhánh dọc 15/16 Đông Nam NT2 (Đất 6m)")
  addLine(20, 6, 20, 10, "dat_6m", "Nhánh ngang T/U Nam NT3 (Đất 6m)")
  addLine(18, 14, 18, 16, "dat_6m", "Nhánh ngang R/S vào S15 (Đất 6m)")
  addChain([[17, 14], [18, 14]], "dat_6m", "Đoạn nối 500m Q/R → R/S (Đất 6m)")
  addChain([[17, 15], [18, 15]], "dat_6m", "Đoạn nối 500m Q/R → R/S (Đất 6m)")

  // D. 12 đường nhánh biên lô tránh suối (nhanh_lo)
  addChain([[7, 3], [7, 4]], "nhanh_lo", "Nhánh lô vào Nhà đội G3 (G/H)")
  addChain([[7, 8], [8, 8]], "nhanh_lo", "Nhánh lô vào Nhà đội G8 (08/09)")
  addChain([[9, 7], [9, 6]], "nhanh_lo", "Nhánh lô vào Nhà đội J7 (I/J)")
  addLine(11, 1, 14, 1, "nhanh_lo", "Nhánh lô vào Nhà đội L2 (01/02)")
  addChain([[13.3, 7], [14, 7]], "nhanh_lo", "Nhánh lô vào Nhà đội N7 (07/08)")
  addLine(10, 10, 8, 10, "nhanh_lo", "Nhánh lô vào Nhà đội K10 (10/11, tránh 2 suối)")
  addChain([[11.4, 14], [12, 14], [12, 15]], "nhanh_lo", "Nhánh lô vào Nhà đội L14 (tránh suối)")
  addLine(5, 16, 5, 13, "nhanh_lo", "Nhánh lô vào Nhà đội F16 (E/F, tránh suối D16/G16)")
  addChain([[16, 3], [16, 2]], "nhanh_lo", "Nhánh lô vào Nhà đội P3 (P/Q)")
  addChain([[15, 10], [14, 10]], "nhanh_lo", "Nhánh lô vào Nhà đội P11 (10/11, tránh suối)")
  addChain([[16, 7], [16, 6]], "nhanh_lo", "Nhánh lô vào Nhà đội Q7 (P/Q)")
  addChain([[18, 11], [17, 11]], "nhanh_lo", "Nhánh lô vào Nhà đội S12 (11/12, tránh suối)")

  return edges
}

export const DEFAULT_ROAD_EDGES: readonly RoadEdge[] = buildDefaultRoadEdges()

export function getEffectiveRoadEdges(roadConfig?: Partial<RoadConfig> | null): RoadEdge[] {
  const cfg = normalizeRoadConfig(roadConfig)
  const edges: RoadEdge[] = DEFAULT_ROAD_EDGES.map((e) => ({ ...e }))
  for (const ce of cfg.customEdges) {
    const km = Math.round(Math.hypot(ce.r2 - ce.r1, ce.c2 - ce.c1) * 0.5 * 10000) / 10000
    if (km <= 0) continue
    edges.push({
      r1: ce.r1,
      c1: ce.c1,
      r2: ce.r2,
      c2: ce.c2,
      type: ce.type || "nhanh_lo",
      km,
      label: ce.label || "Nhánh bổ sung",
      custom: true,
    })
  }
  return edges
}

// ── Thuật toán Dijkstra khép kín NMCB → stops[0] → ... → stops[n-1] → NMCB ──
type AdjEntry = { to: string; edge: RoadEdge }

function runDijkstra(adj: Map<string, AdjEntry[]>, startKey: string) {
  const dist = new Map<string, number>()
  const prev = new Map<string, string>()
  const prevEdge = new Map<string, RoadEdge>()
  const visited = new Set<string>()
  dist.set(startKey, 0)

  while (true) {
    let u: string | null = null
    let best = Infinity
    for (const [k, d] of dist.entries()) {
      if (!visited.has(k) && d < best) {
        best = d
        u = k
      }
    }
    if (u === null) break
    visited.add(u)
    const list = adj.get(u)
    if (!list) continue
    for (const item of list) {
      if (visited.has(item.to)) continue
      const alt = best + item.edge.km
      if (alt < (dist.get(item.to) ?? Infinity)) {
        dist.set(item.to, alt)
        prev.set(item.to, u)
        prevEdge.set(item.to, item.edge)
      }
    }
  }
  return { dist, prev, prevEdge }
}

function reconstructPath(
  res: ReturnType<typeof runDijkstra>,
  startKey: string,
  endKey: string,
): { km: number; nodes: string[]; edges: RoadEdge[] } | null {
  if (!res.dist.has(endKey)) return null
  const nodes: string[] = []
  const edges: RoadEdge[] = []
  let cur = endKey
  while (cur !== startKey) {
    nodes.push(cur)
    const pe = res.prevEdge.get(cur)
    if (pe) edges.push(pe)
    const next = res.prev.get(cur)
    if (!next) return null
    cur = next
  }
  nodes.push(startKey)
  nodes.reverse()
  edges.reverse()
  return { km: res.dist.get(endKey) || 0, nodes, edges }
}

function resolveStopCoords(
  code: string,
  points?: RoutePointLike[],
): { code: string; r: number; c: number; lat: number; lng: number } | null {
  const norm = String(code || "").trim().toUpperCase()
  if (!norm) return null
  const house = TEAM_HOUSE_BY_CODE.get(norm)
  if (house) {
    return { code: house.code, r: house.r, c: house.c, lat: house.lat, lng: house.lng }
  }
  const pt = points?.find((p) => String(p.ma_lo || "").trim().toUpperCase() === norm)
  if (pt) {
    const [r, c] = latLngToGrid(pt.lat, pt.lng)
    return { code: pt.ma_lo, r, c, lat: pt.lat, lng: pt.lng }
  }
  return null
}

export function computeRoadRoute(
  stops: string[],
  points?: RoutePointLike[],
  roadConfig?: Partial<RoadConfig> | null,
  factoryLat = 12.58187,
  factoryLng = 105.497249,
): ComputedRoadRoute {
  const cfg = normalizeRoadConfig(roadConfig)
  const cleanStops = (stops || []).map((s) => String(s || "").trim()).filter(Boolean)
  if (cleanStops.length === 0) {
    return {
      totalKm: 0,
      rawTotalKm: 0,
      oldManhattanKm: 0,
      breakdown: { soi: 0, dat8: 0, dat6: 0, branch: 0, axis: 0 },
      legs: [],
      animSegments: [],
      orderedStops: [],
    }
  }

  const allowedTypes = new Set<RoadType>(["soi_do_8m", "nhanh_lo"])
  if (cfg.allowDat8) allowedTypes.add("dat_8m")
  if (cfg.allowDat6) allowedTypes.add("dat_6m")
  const disabledSet = new Set(cfg.disabledEdgeKeys)

  const allEdges = getEffectiveRoadEdges(cfg)
  const nodeCoords = new Map<string, [number, number]>()
  const adj = new Map<string, AdjEntry[]>()
  const pushAdj = (u: string, v: string, edge: RoadEdge) => {
    let list = adj.get(u)
    if (!list) {
      list = []
      adj.set(u, list)
    }
    list.push({ to: v, edge })
  }

  for (const e of allEdges) {
    const u = roadNodeKey(e.r1, e.c1)
    const v = roadNodeKey(e.r2, e.c2)
    nodeCoords.set(u, [e.r1, e.c1])
    nodeCoords.set(v, [e.r2, e.c2])
    if (!allowedTypes.has(e.type)) continue
    if (disabledSet.has(roadEdgeKey(e.r1, e.c1, e.r2, e.c2))) continue
    pushAdj(u, v, e)
    pushAdj(v, u, e)
  }

  const baseDijk = runDijkstra(adj, FACTORY_NODE_KEY)
  const reachable = new Set(baseDijk.dist.keys())
  if (!reachable.has(FACTORY_NODE_KEY)) reachable.add(FACTORY_NODE_KEY)
  const cache = new Map<string, ReturnType<typeof runDijkstra>>([[FACTORY_NODE_KEY, baseDijk]])
  const getDijk = (key: string) => {
    let hit = cache.get(key)
    if (!hit) {
      hit = runDijkstra(adj, key)
      cache.set(key, hit)
    }
    return hit
  }

  const snap = (r: number, c: number) => {
    const exact = roadNodeKey(r, c)
    if (reachable.has(exact)) {
      return { key: exact, r, c, extraKm: 0 }
    }
    let bestKey = FACTORY_NODE_KEY
    let bestKm = Infinity
    for (const k of reachable) {
      const coords = nodeCoords.get(k)
      if (!coords) continue
      const km = (Math.abs(r - coords[0]) + Math.abs(c - coords[1])) * 0.5
      if (km < bestKm) {
        bestKm = km
        bestKey = k
      }
    }
    const coords = nodeCoords.get(bestKey) || [FACTORY_GRID_R, FACTORY_GRID_C]
    return { key: bestKey, r: coords[0], c: coords[1], extraKm: Math.round(bestKm * 100) / 100 }
  }

  const resolvedStops = cleanStops
    .map((code) => resolveStopCoords(code, points))
    .filter((item): item is NonNullable<typeof item> => item !== null)

  if (resolvedStops.length === 0) {
    return {
      totalKm: 0,
      rawTotalKm: 0,
      oldManhattanKm: 0,
      breakdown: { soi: 0, dat8: 0, dat6: 0, branch: 0, axis: 0 },
      legs: [],
      animSegments: [],
      orderedStops: [],
    }
  }

  const nmcb = {
    code: "NMCB",
    r: FACTORY_GRID_R,
    c: FACTORY_GRID_C,
    lat: factoryLat,
    lng: factoryLng,
    snap: { key: FACTORY_NODE_KEY, r: FACTORY_GRID_R, c: FACTORY_GRID_C, extraKm: 0 },
  }

  const seq = [
    nmcb,
    ...resolvedStops.map((s) => ({ ...s, snap: snap(s.r, s.c) })),
    nmcb,
  ]

  let soi = 0
  let dat8 = 0
  let dat6 = 0
  let branch = 0
  let oldManhattanRaw = 0
  let cumKm = 0
  const legs: RouteLegBreakdown[] = []
  const animSegments: RouteAnimSegment[] = []

  for (let i = 0; i < seq.length - 1; i++) {
    const from = seq[i]
    const to = seq[i + 1]
    const path = reconstructPath(getDijk(from.snap.key), from.snap.key, to.snap.key) || {
      km: 0,
      nodes: [from.snap.key],
      edges: [],
    }

    const tc: Record<RoadType, number> = { soi_do_8m: 0, dat_8m: 0, dat_6m: 0, nhanh_lo: 0 }
    for (const e of path.edges) tc[e.type] += e.km
    const fallbackOut = i > 0 ? from.snap.extraKm : 0
    const fallbackIn = i < seq.length - 2 ? to.snap.extraKm : 0
    tc.nhanh_lo += fallbackOut + fallbackIn

    const legNew = tc.soi_do_8m + tc.dat_8m + tc.dat_6m + tc.nhanh_lo
    const legOld = (Math.abs(from.lat - to.lat) + Math.abs(from.lng - to.lng)) * KM_PER_DEG

    soi += tc.soi_do_8m
    dat8 += tc.dat_8m
    dat6 += tc.dat_6m
    branch += tc.nhanh_lo
    oldManhattanRaw += legOld

    const legNodes = path.nodes.map((k) => {
      const [nr, nc] = nodeCoords.get(k) || [FACTORY_GRID_R, FACTORY_GRID_C]
      const [lat, lng] = gridToLatLng(nr, nc)
      return { r: nr, c: nc, lat, lng }
    })

    const fallbackSegments: Array<{ r1: number; c1: number; r2: number; c2: number }> = []
    if (fallbackOut > 0) {
      fallbackSegments.push({ r1: from.r, c1: from.c, r2: from.snap.r, c2: from.snap.c })
      const [lat1, lng1] = gridToLatLng(from.r, from.c)
      const [lat2, lng2] = gridToLatLng(from.snap.r, from.snap.c)
      animSegments.push({
        r1: from.r, c1: from.c, r2: from.snap.r, c2: from.snap.c,
        lat1, lng1, lat2, lng2,
        kmStart: cumKm, kmEnd: cumKm + fallbackOut,
        label: `${from.code} → đường mở`, legIdx: i + 1, type: "nhanh_lo",
      })
      cumKm += fallbackOut
    }

    const legEdges = path.edges.map((e, ei) => {
      const [ar, ac] = nodeCoords.get(path.nodes[ei]) || [e.r1, e.c1]
      const [br, bc] = nodeCoords.get(path.nodes[ei + 1]) || [e.r2, e.c2]
      const [lat1, lng1] = gridToLatLng(ar, ac)
      const [lat2, lng2] = gridToLatLng(br, bc)
      animSegments.push({
        r1: ar, c1: ac, r2: br, c2: bc,
        lat1, lng1, lat2, lng2,
        kmStart: cumKm, kmEnd: cumKm + e.km,
        label: `${from.code} → ${to.code} (${ROAD_TYPE_META[e.type].label})`, legIdx: i + 1, type: e.type,
      })
      cumKm += e.km
      return { r1: ar, c1: ac, r2: br, c2: bc, type: e.type, km: e.km, label: e.label }
    })

    if (fallbackIn > 0) {
      fallbackSegments.push({ r1: to.snap.r, c1: to.snap.c, r2: to.r, c2: to.c })
      const [lat1, lng1] = gridToLatLng(to.snap.r, to.snap.c)
      const [lat2, lng2] = gridToLatLng(to.r, to.c)
      animSegments.push({
        r1: to.snap.r, c1: to.snap.c, r2: to.r, c2: to.c,
        lat1, lng1, lat2, lng2,
        kmStart: cumKm, kmEnd: cumKm + fallbackIn,
        label: `đường mở → ${to.code}`, legIdx: i + 1, type: "nhanh_lo",
      })
      cumKm += fallbackIn
    }

    const summaryParts: string[] = []
    if (tc.soi_do_8m > 0) summaryParts.push(`Sỏi đỏ ${tc.soi_do_8m.toFixed(1)}`)
    if (tc.dat_8m > 0) summaryParts.push(`Đất 8m ${tc.dat_8m.toFixed(1)}`)
    if (tc.dat_6m > 0) summaryParts.push(`Đất 6m ${tc.dat_6m.toFixed(1)}`)
    if (tc.nhanh_lo > 0) summaryParts.push(`Nhánh lô ${tc.nhanh_lo.toFixed(2)}`)

    legs.push({
      idx: i + 1,
      fromCode: from.code,
      toCode: to.code,
      soi: Math.round(tc.soi_do_8m * 100) / 100,
      dat8: Math.round(tc.dat_8m * 100) / 100,
      dat6: Math.round(tc.dat_6m * 100) / 100,
      branch: Math.round(tc.nhanh_lo * 100) / 100,
      newKm: Math.round(legNew * 100) / 100,
      oldManhattanKm: Math.round(legOld * 100) / 100,
      summary: summaryParts.join(" + ") || "Cùng nút",
      nodes: legNodes,
      edges: legEdges,
      fallbackSegments,
    })
  }

  const r1 = (n: number) => Math.round(n * 10) / 10
  const rawTotalKm = soi + dat8 + dat6 + branch
  return {
    totalKm: r1(rawTotalKm),
    rawTotalKm,
    oldManhattanKm: r1(oldManhattanRaw),
    breakdown: {
      soi: r1(soi),
      dat8: r1(dat8),
      dat6: r1(dat6),
      branch: r1(branch),
      axis: r1(soi + dat8 + dat6),
    },
    legs,
    animSegments,
    orderedStops: resolvedStops.map((s) => s.code),
  }
}

/** Gợi ý thứ tự điểm đi ngắn nhất (hoán vị đầy đủ khi 2..7 điểm; >7 dùng nearest-neighbor). */
export function suggestOptimalStopOrder(
  stops: string[],
  points?: RoutePointLike[],
  roadConfig?: Partial<RoadConfig> | null,
): { order: string[]; totalKm: number } {
  const unique = [...new Set((stops || []).map((s) => String(s || "").trim()).filter(Boolean))]
  if (unique.length <= 1) {
    return { order: unique, totalKm: computeRoadRoute(unique, points, roadConfig).totalKm }
  }
  if (unique.length <= 6) {
    let bestOrder = unique
    let bestKm = Infinity
    const permute = (arr: string[], l: number) => {
      if (l === arr.length) {
        const km = computeRoadRoute(arr, points, roadConfig).rawTotalKm
        if (km < bestKm - 1e-6) {
          bestKm = km
          bestOrder = [...arr]
        }
        return
      }
      for (let i = l; i < arr.length; i++) {
        ;[arr[l], arr[i]] = [arr[i], arr[l]]
        permute(arr, l + 1)
        ;[arr[l], arr[i]] = [arr[i], arr[l]]
      }
    }
    permute([...unique], 0)
    return { order: bestOrder, totalKm: Math.round(bestKm * 10) / 10 }
  }
  // >6 điểm: tham lam chọn điểm gần nhất chưa thăm
  const remaining = new Set(unique)
  const order: string[] = []
  let last = "NMCB"
  while (remaining.size > 0) {
    let bestCode = ""
    let bestDist = Infinity
    for (const cand of remaining) {
      const pair = last === "NMCB" ? [cand] : [last, cand]
      const res = computeRoadRoute(pair, points, roadConfig)
      const legKm = last === "NMCB" ? (res.legs[0]?.newKm ?? Infinity) : (res.legs[1]?.newKm ?? Infinity)
      if (legKm < bestDist) {
        bestDist = legKm
        bestCode = cand
      }
    }
    order.push(bestCode)
    remaining.delete(bestCode)
    last = bestCode
  }
  return { order, totalKm: computeRoadRoute(order, points, roadConfig).totalKm }
}
