"use client"
import { useState, useEffect, useMemo, useCallback, useRef } from "react"
import { MapContainer, TileLayer, GeoJSON, Marker, Polyline, Tooltip, useMap } from "react-leaflet"
import L from "leaflet"
import "leaflet/dist/leaflet.css"
import { Layers, Filter, X, MapPin, TreePine, Ruler, Search, Home, Camera, Trash2, Route, Loader2 } from "lucide-react"
import type { Feature, FeatureCollection, Geometry } from "geojson"
import { supabase } from "@/lib/supabase"
import { getActiveFactoryId, readCachedSessionUser } from "@/lib/auth"
import {
  computeRoadRoute,
  createDefaultRoadSettings,
  getEffectiveRoadEdges,
  gridToLatLng,
  KEY_FACILITIES,
  ROAD_TYPE_META,
  roadEdgeKey,
  TEAM_HOUSES,
  type DispatchRoadSettings,
  type KeyFacility,
  type TeamHouse,
} from "@/lib/dispatch-road-network"
import {
  loadDispatchRoadSettings,
  saveDispatchRoadSettings,
  uploadTeamHousePhoto,
} from "@/lib/dispatch-road-settings-client"

// ─── Types ────────────────────────────────────────────────────────────────────
interface LotProperties {
  ID: string
  Ma_lo_2026: string
  Ten: string
  Nong_truong: string
  Doi_2026: string
  Doi_nho: string
  Giong: string
  Dtich2026_ha: string
  Nam_trong: string
  Nam_mo_cao: string
  Tuoi_cao: string
  Tong_so_cay_KK: string
  Mat_cao_2026: string
  CD_cao_2026: string
  ToadoX: string
  ToadoY: string
  Khoang_cach_m: string
  Hang_dat: string
  Ma_lo: string
  Cao_trinh_min_m: string
  Cao_trinh_max_m: string
  [key: string]: string
}

// ─── Color palette for teams ──────────────────────────────────────────────────
const TEAM_COLORS: Record<string, string> = {
  "0": "#6b7280",  // gray
  "1": "#ef4444",  // red
  "2": "#f97316",  // orange
  "3": "#eab308",  // yellow
  "4": "#22c55e",  // green
  "5": "#14b8a6",  // teal
  "6": "#3b82f6",  // blue
  "7": "#8b5cf6",  // violet
  "8": "#ec4899",  // pink
  "9": "#f43f5e",  // rose
  "10": "#06b6d4", // cyan
  "11": "#84cc16", // lime
  "12": "#a855f7", // purple
}

// ─── File list ────────────────────────────────────────────────────────────────
const FILES = [
  { key: "full", label: "Tất cả (Full)", file: "Lo cao su - 2026_Full.geojson" },
  { key: "1", label: "Đội 1", file: "Doi 1.geojson" },
  { key: "2", label: "Đội 2", file: "Doi 2.geojson" },
  { key: "3", label: "Đội 3", file: "Doi 3.geojson" },
  { key: "4", label: "Đội 4", file: "Doi 4.geojson" },
  { key: "5", label: "Đội 5", file: "Doi 5.geojson" },
  { key: "6", label: "Đội 6", file: "Doi 6.geojson" },
  { key: "7", label: "Đội 7", file: "Doi 7.geojson" },
  { key: "8", label: "Đội 8", file: "Doi 8.geojson" },
  { key: "9", label: "Đội 9", file: "Doi 9.geojson" },
  { key: "10", label: "Đội 10", file: "Doi 10.geojson" },
  { key: "11", label: "Đội 11", file: "Doi 11.geojson" },
  { key: "12", label: "Đội 12", file: "Doi 12.geojson" },
]

// ─── FitBounds component ─────────────────────────────────────────────────────
function FitBoundsToGeoJSON({ data }: { data: FeatureCollection | null }) {
  const map = useMap()
  useEffect(() => {
    if (!data || !data.features.length) return
    const geoLayer = L.geoJSON(data)
    const bounds = geoLayer.getBounds()
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 })
    }
  }, [data, map])
  return null
}

// ─── MapResizeFix ─────────────────────────────────────────────────────────────
// Container của MapContainer nằm trong layout flex responsive (flex-col trên mobile,
// flex-row từ lg:) và không có chiều cao cố định trên mobile ngoài min-h-[280px].
// Leaflet đo clientWidth/clientHeight của container ngay lúc mount — nếu layout flex
// chưa ổn định tại thời điểm đó (thường gặp trên mobile do transition CSS của panel
// bộ lọc bên cạnh, viewport height động khi thanh địa chỉ co giãn), map khởi tạo với
// kích thước sai và không tự phục hồi. invalidateSize() + ResizeObserver bắt buộc để
// map luôn tính lại đúng kích thước container thực tế.
function MapResizeFix() {
  const map = useMap()
  useEffect(() => {
    const timer = setTimeout(() => map.invalidateSize(), 200)
    const container = map.getContainer()
    const resizeObserver = new ResizeObserver(() => map.invalidateSize())
    resizeObserver.observe(container)
    return () => {
      clearTimeout(timer)
      resizeObserver.disconnect()
    }
  }, [map])
  return null
}

function FlyToPoint({ target }: { target: { lat: number; lng: number; seq: number } | null }) {
  const map = useMap()
  useEffect(() => {
    if (!target) return
    map.flyTo([target.lat, target.lng], Math.max(map.getZoom(), 15), { duration: 0.55 })
  }, [target, map])
  return null
}

type MapHouseItem = (TeamHouse & { kind: "house" }) | KeyFacility

const ALL_MAP_HOUSES: MapHouseItem[] = [
  ...TEAM_HOUSES.map((h) => ({ ...h, kind: "house" as const })),
  ...KEY_FACILITIES.filter((f) => f.kind !== "bridge"),
]

const NT_MARKER_COLOR: Record<string, string> = {
  "NT 1": "#059669",
  "NT 2": "#0284c7",
  "NT 3": "#d97706",
  "Công trình": "#7c3aed",
}

function createHouseDivIcon(item: MapHouseItem, isSelected: boolean): L.DivIcon {
  const bg = item.kind === "factory" ? "#e11d48" : (NT_MARKER_COLOR[item.nt] || "#059669")
  const size = item.kind === "factory" ? 30 : (item.kind === "facility" ? 26 : 24)
  const ring = isSelected ? `box-shadow:0 0 0 4px #fbbf24,0 3px 10px rgba(15,23,42,.38);` : `box-shadow:0 2px 8px rgba(15,23,42,.32);`
  const svg =
    item.kind === "factory"
      ? `<svg width="15" height="15" viewBox="0 0 24 24" fill="#fff"><path d="M2 20V10l6 4V10l6 4V6h8v14H2z"/></svg>`
      : item.kind === "facility"
      ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/></svg>`
      : `<svg width="13" height="13" viewBox="0 0 24 24" fill="#fff"><path d="M12 3l9 8h-3v9h-5v-6h-2v6H6v-9H3l9-8z"/></svg>`
  return L.divIcon({
    className: "team-house-div-icon",
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${bg};border:2.2px solid #fff;display:flex;align-items:center;justify-content:center;${ring}transition:transform .12s;">${svg}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  })
}

// ─── Main Component ──────────────────────────────────────────────────────────
export default function MapClient() {
  const [geoData, setGeoData] = useState<FeatureCollection | null>(null)
  const [loading, setLoading] = useState(true)
  const [selectedFile, setSelectedFile] = useState("full")

  // Filters
  const [filterTeam, setFilterTeam] = useState("")
  const [filterVariety, setFilterVariety] = useState("")
  const [filterYear, setFilterYear] = useState("")
  const [searchLot, setSearchLot] = useState("")
  const [showFilters, setShowFilters] = useState(true)

  // Nhà đội & Đường xe tải
  const [factoryId, setFactoryId] = useState<string>("")
  const [roadSettings, setRoadSettings] = useState<DispatchRoadSettings>(() => createDefaultRoadSettings())
  const [showHouses, setShowHouses] = useState(true)
  const [showRoads, setShowRoads] = useState(true)
  const [houseFilterNt, setHouseFilterNt] = useState<string>("all")
  const [houseSearch, setHouseSearch] = useState("")
  const [selectedHouse, setSelectedHouse] = useState<MapHouseItem | null>(null)
  const [flyTarget, setFlyTarget] = useState<{ lat: number; lng: number; seq: number } | null>(null)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [photoNotice, setPhotoNotice] = useState<string | null>(null)
  const photoInputRef = useRef<HTMLInputElement>(null)

  // Selected lot details
  const [selectedLot, setSelectedLot] = useState<LotProperties | null>(null)

  // Phiên bản dữ liệu GeoJSON — tăng mỗi lần tải xong file, dùng làm key buộc <GeoJSON> vẽ lại
  const [geoVersion, setGeoVersion] = useState(0)

  // ── Load road settings & factory id ───────────────────────────────────────
  useEffect(() => {
    let alive = true
    void (async () => {
      const fid = await getActiveFactoryId().catch(() => null)
      if (!alive || !fid) return
      setFactoryId(fid)
      const loaded = await loadDispatchRoadSettings(supabase, fid)
      if (alive) setRoadSettings(loaded)
    })()
    return () => { alive = false }
  }, [])

  // ── Load GeoJSON ────────────────────────────────────────────────────────
  useEffect(() => {
    const loadGeoJSON = async () => {
      setLoading(true)
      const fileInfo = FILES.find(f => f.key === selectedFile)
      if (!fileInfo) return
      try {
        const res = await fetch(`/geojson/${fileInfo.file}`)
        const data = await res.json()
        setGeoData(data)
        setGeoVersion((v) => v + 1)
      } catch (e) {
        console.error("Failed to load GeoJSON:", e)
      }
      setLoading(false)
    }
    loadGeoJSON()
  }, [selectedFile])

  // ── Extract unique values for filters ──────────────────────────────────────
  const { teams, varieties, years } = useMemo(() => {
    if (!geoData) return { teams: [] as string[], varieties: [] as string[], years: [] as string[] }
    const tSet = new Set<string>()
    const vSet = new Set<string>()
    const ySet = new Set<string>()
    geoData.features.forEach(f => {
      const p = f.properties as LotProperties
      if (p.Doi_2026) tSet.add(p.Doi_2026)
      if (p.Giong) vSet.add(p.Giong)
      if (p.Nam_trong) ySet.add(p.Nam_trong)
    })
    return {
      teams: Array.from(tSet).sort((a, b) => parseInt(a) - parseInt(b)),
      varieties: Array.from(vSet).sort(),
      years: Array.from(ySet).sort(),
    }
  }, [geoData])

  // ── Filtered data ──────────────────────────────────────────────────────────
  const filteredData = useMemo(() => {
    if (!geoData) return null
    const filtered: FeatureCollection = {
      type: "FeatureCollection",
      features: geoData.features.filter(f => {
        const p = f.properties as LotProperties
        if (filterTeam && p.Doi_2026 !== filterTeam) return false
        if (filterVariety && p.Giong !== filterVariety) return false
        if (filterYear && p.Nam_trong !== filterYear) return false
        if (searchLot && !p.Ma_lo_2026?.toLowerCase().includes(searchLot.toLowerCase()) &&
            !p.Ten?.toLowerCase().includes(searchLot.toLowerCase())) return false
        return true
      }),
    }
    return filtered
  }, [geoData, filterTeam, filterVariety, filterYear, searchLot])

  // ── Stats ──────────────────────────────────────────────────────────────────
  const stats = useMemo(() => {
    if (!filteredData) return { count: 0, totalArea: 0, totalTrees: 0 }
    let totalArea = 0
    let totalTrees = 0
    filteredData.features.forEach(f => {
      const p = f.properties as LotProperties
      totalArea += parseFloat(p.Dtich2026_ha || "0")
      totalTrees += parseInt(p.Tong_so_cay_KK || "0")
    })
    return { count: filteredData.features.length, totalArea, totalTrees }
  }, [filteredData])

  // ── Style each feature ─────────────────────────────────────────────────────
  const styleFeature = useCallback((feature: Feature<Geometry, LotProperties> | undefined) => {
    if (!feature) return {}
    const team = feature.properties?.Doi_2026 || "0"
    const color = TEAM_COLORS[team] || "#6b7280"
    return {
      fillColor: color,
      weight: 1.5,
      opacity: 0.9,
      color: "#ffffff",
      fillOpacity: 0.55,
    }
  }, [])

  // ── Bind popup/events to each feature ──────────────────────────────────────
  const onEachFeature = useCallback((feature: Feature<Geometry, LotProperties>, layer: L.Layer) => {
    const p = feature.properties
    if (!p) return

    // Tooltip on hover
    layer.bindTooltip(
      `<div style="font-size:12px;font-weight:600">${p.Ten || p.Ma_lo_2026}</div>
       <div style="font-size:11px;color:#666">Đội ${p.Doi_2026} · ${p.Giong} · ${p.Dtich2026_ha} ha</div>`,
      { sticky: true, className: "lot-tooltip" }
    )

    // Click to select
    layer.on("click", () => {
      setSelectedHouse(null)
      setSelectedLot(p)
    })

    // Hover highlight
    layer.on("mouseover", (e) => {
      const target = e.target as L.Path
      target.setStyle({ weight: 3, fillOpacity: 0.75, color: "#fbbf24" })
    })
    layer.on("mouseout", (e) => {
      const target = e.target as L.Path
      target.setStyle({
        weight: 1.5,
        fillOpacity: 0.55,
        color: "#ffffff",
      })
    })
  }, [])

  // ── Filtered team houses & road polylines ─────────────────────────────────
  const filteredHouses = useMemo(() => {
    const q = houseSearch.trim().toLowerCase()
    return ALL_MAP_HOUSES.filter((item) => {
      if (houseFilterNt === "Công trình") {
        if (item.kind !== "factory" && item.kind !== "facility") return false
      } else if (houseFilterNt !== "all" && item.nt !== houseFilterNt) return false
      if (q) {
        const text = `${item.name} ${item.code} ${item.cell} ${item.nt} ${"oldName" in item ? item.oldName : ""}`.toLowerCase()
        if (!text.includes(q)) return false
      }
      return true
    })
  }, [houseFilterNt, houseSearch])

  const activeRoadPolylines = useMemo(() => {
    const cfg = roadSettings.roadConfig
    const disabled = new Set(cfg.disabledEdgeKeys)
    return getEffectiveRoadEdges(cfg)
      .filter((e) => {
        if (e.type === "dat_8m" && !cfg.allowDat8) return false
        if (e.type === "dat_6m" && !cfg.allowDat6) return false
        if (disabled.has(roadEdgeKey(e.r1, e.c1, e.r2, e.c2))) return false
        return true
      })
      .map((e, i) => ({
        key: `${e.r1},${e.c1}-${e.r2},${e.c2}-${e.type}-${i}`,
        positions: [gridToLatLng(e.r1, e.c1), gridToLatLng(e.r2, e.c2)] as [number, number][],
        meta: ROAD_TYPE_META[e.type],
        label: e.label,
        km: e.km,
      }))
  }, [roadSettings.roadConfig])

  const selectedHouseRoute = useMemo(() => {
    if (!selectedHouse || selectedHouse.kind !== "house") return null
    return computeRoadRoute([selectedHouse.code], undefined, roadSettings.roadConfig)
  }, [selectedHouse, roadSettings.roadConfig])

  const handleSelectHouse = useCallback((item: MapHouseItem) => {
    setSelectedLot(null)
    setSelectedHouse(item)
    setPhotoNotice(null)
    setFlyTarget((prev) => ({ lat: item.lat, lng: item.lng, seq: (prev?.seq ?? 0) + 1 }))
  }, [])

  const handleHousePhotoUpload = async (file: File | undefined) => {
    if (!file || !selectedHouse || !factoryId) return
    setPhotoBusy(true)
    setPhotoNotice(null)
    try {
      const res = await uploadTeamHousePhoto(supabase, factoryId, selectedHouse.id, file)
      if (!res.ok) {
        setPhotoNotice(`Không tải lên được: ${res.reason}`)
        return
      }
      const nextSettings: DispatchRoadSettings = {
        ...roadSettings,
        housePhotos: { ...roadSettings.housePhotos, [selectedHouse.id]: res.url },
      }
      setRoadSettings(nextSettings)
      const user = readCachedSessionUser()
      const saved = await saveDispatchRoadSettings(supabase, factoryId, nextSettings, user?.id)
      setPhotoNotice(
        saved.savedToDb
          ? "Đã cập nhật & lưu ảnh Nhà đội."
          : "Đã lưu tạm trên trình duyệt (chưa chạy migration bảng dispatch_road_settings).",
      )
    } finally {
      setPhotoBusy(false)
      if (photoInputRef.current) photoInputRef.current.value = ""
    }
  }

  const handleHousePhotoRemove = async () => {
    if (!selectedHouse || !factoryId) return
    const nextPhotos = { ...roadSettings.housePhotos }
    delete nextPhotos[selectedHouse.id]
    const nextSettings: DispatchRoadSettings = { ...roadSettings, housePhotos: nextPhotos }
    setRoadSettings(nextSettings)
    const user = readCachedSessionUser()
    await saveDispatchRoadSettings(supabase, factoryId, nextSettings, user?.id)
    setPhotoNotice("Đã xóa ảnh Nhà đội.")
  }

  // ── Clear filters ──────────────────────────────────────────────────────────
  const clearFilters = () => {
    setFilterTeam("")
    setFilterVariety("")
    setFilterYear("")
    setSearchLot("")
  }

  const hasFilters = filterTeam || filterVariety || filterYear || searchLot

  return (
    // Chiều cao phải đặt cứng ở MỌI breakpoint (không chỉ lg:) — nếu chỉ có ở lg:, trên
    // mobile container ngoài không có chiều cao xác định, khiến flex-1 của khung bản đồ
    // không có gì để "grow" vào (chỉ còn min-h-[280px] làm sàn, phụ thuộc hành vi flexbox
    // mơ hồ khi cha không có kích thước xác định) — đây là nguyên nhân khiến bản đồ trắng
    // trên mobile dù desktop (đã có lg:h-...) vẫn bình thường.
    <div className="flex flex-col lg:flex-row h-[calc(100dvh-48px)] lg:h-[calc(100vh-48px)] relative">
      {/* ── LEFT: Filter Panel ─────────────────────────────────────────── */}
      <div className={`${showFilters ? "w-full lg:w-80" : "w-0"} transition-all duration-300 overflow-hidden flex-shrink-0`}>
        <div className="w-full lg:w-80 max-h-64 lg:max-h-none lg:h-full overflow-hidden bg-white border-r border-slate-200 flex flex-col">
          {/* Panel header */}
          <div className="p-4 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Filter size={16} className="text-emerald-600" />
              <span className="font-bold text-slate-700 text-sm">Bộ lọc & Thông tin</span>
            </div>
            <button onClick={() => setShowFilters(false)} className="p-1 hover:bg-slate-100 rounded-lg">
              <X size={16} className="text-slate-400" />
            </button>
          </div>

          {/* Scrollable content */}
          <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
            {/* File selector */}
            <div>
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wide block mb-2">Nguồn dữ liệu</label>
              <select
                value={selectedFile}
                onChange={e => setSelectedFile(e.target.value)}
                className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm bg-slate-50 outline-none focus:border-emerald-500 font-semibold"
              >
                {FILES.map(f => (
                  <option key={f.key} value={f.key}>{f.label}</option>
                ))}
              </select>
            </div>

            {/* Search */}
            <div>
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wide block mb-2">Tìm lô</label>
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={searchLot}
                  onChange={e => setSearchLot(e.target.value)}
                  placeholder="Mã lô hoặc tên..."
                  className="w-full pl-9 pr-3 py-2.5 border border-slate-200 rounded-xl text-sm bg-slate-50 outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            {/* Team filter */}
            <div>
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wide block mb-2">Đội</label>
              <select
                value={filterTeam}
                onChange={e => setFilterTeam(e.target.value)}
                className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm bg-slate-50 outline-none focus:border-emerald-500"
              >
                <option value="">Tất cả đội</option>
                {teams.map(t => (
                  <option key={t} value={t}>Đội {t}</option>
                ))}
              </select>
            </div>

            {/* Variety filter */}
            <div>
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wide block mb-2">Giống</label>
              <select
                value={filterVariety}
                onChange={e => setFilterVariety(e.target.value)}
                className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm bg-slate-50 outline-none focus:border-emerald-500"
              >
                <option value="">Tất cả giống</option>
                {varieties.map(v => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>

            {/* Year filter */}
            <div>
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wide block mb-2">Năm trồng</label>
              <select
                value={filterYear}
                onChange={e => setFilterYear(e.target.value)}
                className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm bg-slate-50 outline-none focus:border-emerald-500"
              >
                <option value="">Tất cả năm</option>
                {years.map(y => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>

            {/* Clear filters */}
            {hasFilters && (
              <button
                onClick={clearFilters}
                className="w-full py-2 text-sm font-semibold text-red-500 hover:bg-red-50 rounded-xl transition-colors flex items-center justify-center gap-2"
              >
                <X size={14} /> Xóa bộ lọc
              </button>
            )}

            {/* Stats */}
            <div className="border-t border-slate-200 pt-4">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wide block mb-3">Thống kê</label>
              <div className="space-y-2">
                <div className="flex items-center justify-between bg-emerald-50 rounded-xl px-3.5 py-2.5">
                  <span className="text-xs text-slate-600 flex items-center gap-2"><MapPin size={13} /> Số lô</span>
                  <span className="text-sm font-black text-emerald-700">{stats.count.toLocaleString()}</span>
                </div>
                <div className="flex items-center justify-between bg-blue-50 rounded-xl px-3.5 py-2.5">
                  <span className="text-xs text-slate-600 flex items-center gap-2"><Ruler size={13} /> Diện tích</span>
                  <span className="text-sm font-black text-blue-700">{stats.totalArea.toFixed(2)} ha</span>
                </div>
                <div className="flex items-center justify-between bg-amber-50 rounded-xl px-3.5 py-2.5">
                  <span className="text-xs text-slate-600 flex items-center gap-2"><TreePine size={13} /> Tổng cây</span>
                  <span className="text-sm font-black text-amber-700">{stats.totalTrees.toLocaleString()}</span>
                </div>
              </div>
            </div>

            {/* Layers & Team Houses (26 Nhà đội + 5 Công trình) */}
            <div className="border-t border-slate-200 pt-4 space-y-3">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wide flex items-center gap-1.5">
                <Layers size={13} /> Lớp hạ tầng & Nhà đội
              </label>
              <div className="space-y-1.5">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={showHouses} onChange={(e) => setShowHouses(e.target.checked)} className="accent-emerald-600" />
                  <span>26 Nhà đội & 5 Công trình</span>
                </label>
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={showRoads} onChange={(e) => setShowRoads(e.target.checked)} className="accent-emerald-600" />
                  <span>Đường xe tải (500m/lô + nhánh tránh suối)</span>
                </label>
              </div>
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={houseSearch}
                  onChange={(e) => setHouseSearch(e.target.value)}
                  placeholder="Tìm nhà đội (K10, L12, S12...)"
                  className="w-full pl-8 pr-3 py-1.5 border border-slate-200 rounded-lg text-xs bg-slate-50 outline-none focus:border-emerald-500"
                />
              </div>
              <div className="flex flex-wrap gap-1">
                {["all", "NT 1", "NT 2", "NT 3", "Công trình"].map((nt) => (
                  <button
                    key={nt}
                    type="button"
                    onClick={() => setHouseFilterNt(nt)}
                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold transition-colors ${
                      houseFilterNt === nt
                        ? "bg-slate-800 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {nt === "all" ? "Tất cả" : nt}
                  </button>
                ))}
              </div>
              <div className="max-h-52 overflow-y-auto space-y-1 pr-0.5">
                {filteredHouses.map((item) => {
                  const bg = item.kind === "factory" ? "#e11d48" : (NT_MARKER_COLOR[item.nt] || "#059669")
                  const isSel = selectedHouse?.id === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectHouse(item)}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left transition-all border ${
                        isSel
                          ? "bg-emerald-50 border-emerald-300 text-emerald-900"
                          : "bg-white border-slate-100 hover:bg-slate-50 text-slate-700"
                      }`}
                    >
                      <span
                        className="w-5 h-5 rounded-full flex items-center justify-center text-white flex-shrink-0"
                        style={{ backgroundColor: bg }}
                      >
                        <Home size={11} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-bold truncate">{item.name}</span>
                        <span className="block text-[10px] text-slate-400 truncate">{item.nt} · {item.cell}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Legend */}
            <div className="border-t border-slate-200 pt-4">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wide block mb-3">Chú thích màu</label>
              <div className="grid grid-cols-2 gap-1.5">
                {Object.entries(TEAM_COLORS)
                  .filter(([team]) => team !== "0")
                  .map(([team, color]) => (
                  <button
                    key={team}
                    onClick={() => setFilterTeam(filterTeam === team ? "" : team)}
                    className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      filterTeam === team
                        ? "bg-slate-800 text-white"
                        : "hover:bg-slate-100 text-slate-600"
                    }`}
                  >
                    <span className="w-3 h-3 rounded-sm flex-shrink-0" style={{ backgroundColor: color }} />
                    Đội {team}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── CENTER: Map ────────────────────────────────────────────────── */}
      {/* isolate: chặn z-index nội bộ của Leaflet (pane 200-700, control 1000) tràn lên trên sidebar/backdrop mobile (z-40/z-50) */}
      <div className="flex-1 relative isolate min-h-[280px]">
        {/* Toggle filter button */}
        {!showFilters && (
          <button
            onClick={() => setShowFilters(true)}
            className="absolute top-3 left-3 z-[1000] bg-white shadow-lg rounded-xl p-2.5 hover:bg-slate-50 border border-slate-200 transition-all"
          >
            <Filter size={18} className="text-slate-600" />
          </button>
        )}

        {/* Loading overlay */}
        {loading && (
          <div className="absolute inset-0 z-[1000] bg-white/80 backdrop-blur-sm flex items-center justify-center">
            <div className="text-center">
              <div className="w-10 h-10 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
              <p className="text-sm font-semibold text-slate-600">Đang tải bản đồ...</p>
            </div>
          </div>
        )}

        {/* Map */}
        <MapContainer
          center={[12.6, 105.5]}
          zoom={13}
          className="w-full h-full"
          zoomControl={false}
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <MapResizeFix />
          <FlyToPoint target={flyTarget} />
          {filteredData && (
            <>
              <GeoJSON
                key={`${geoVersion}|${filterTeam}|${filterVariety}|${filterYear}|${searchLot}`}
                data={filteredData}
                style={styleFeature as L.StyleFunction}
                onEachFeature={onEachFeature as L.GeoJSONOptions["onEachFeature"]}
              />
              <FitBoundsToGeoJSON data={filteredData} />
            </>
          )}
          {showRoads &&
            activeRoadPolylines.map((seg) => (
              <Polyline
                key={seg.key}
                positions={seg.positions}
                pathOptions={{
                  color: seg.meta.color,
                  weight: seg.meta.width,
                  dashArray: seg.meta.dash || undefined,
                  opacity: 0.9,
                }}
              >
                <Tooltip sticky>
                  <div style={{ fontSize: 11.5, fontWeight: 700 }}>{seg.label}</div>
                  <div style={{ fontSize: 10.5, color: "#475569" }}>
                    {seg.meta.label} · {seg.km.toFixed(2)} km
                  </div>
                </Tooltip>
              </Polyline>
            ))}
          {showHouses &&
            filteredHouses.map((item) => (
              <Marker
                key={item.id}
                position={[item.lat, item.lng]}
                icon={createHouseDivIcon(item, selectedHouse?.id === item.id)}
                eventHandlers={{ click: () => handleSelectHouse(item) }}
              >
                <Tooltip direction="top" offset={[0, -12]}>
                  <div style={{ fontSize: 12, fontWeight: 700 }}>{item.name}</div>
                  <div style={{ fontSize: 10.5, color: "#475569" }}>{item.corner}</div>
                </Tooltip>
              </Marker>
            ))}
        </MapContainer>

        {/* Top stats bar */}
        <div className="absolute top-3 right-3 z-[1000] flex flex-wrap justify-end gap-2 max-w-[calc(100vw-1.5rem)]">
          <div className="bg-white/95 backdrop-blur-lg shadow-lg rounded-xl px-4 py-2 border border-slate-200 flex flex-wrap items-center gap-3 sm:gap-4">
            <div className="flex items-center gap-2">
              <MapPin size={14} className="text-emerald-600" />
              <span className="text-xs font-bold text-slate-700">{stats.count} lô</span>
            </div>
            <div className="w-px h-4 bg-slate-200" />
            <div className="flex items-center gap-2">
              <Ruler size={14} className="text-blue-600" />
              <span className="text-xs font-bold text-slate-700">{stats.totalArea.toFixed(1)} ha</span>
            </div>
            <div className="w-px h-4 bg-slate-200" />
            <div className="flex items-center gap-2">
              <TreePine size={14} className="text-amber-600" />
              <span className="text-xs font-bold text-slate-700">{stats.totalTrees.toLocaleString()} cây</span>
            </div>
          </div>
        </div>
      </div>

      {/* ── RIGHT: Selected House Detail (File-First chuẩn AGENTS.md) ──── */}
      {selectedHouse && (
        <div className="w-full lg:w-80 max-h-[52vh] lg:max-h-none lg:h-full bg-slate-50 border-l border-slate-200 flex flex-col flex-shrink-0 animate-[slideInRight_0.3s_ease-out]">
          <div className="px-4 py-3 bg-white border-b border-slate-200 flex items-center justify-between">
            <h3 className="font-extrabold text-slate-800 text-sm">
              {selectedHouse.kind === "factory" ? "Thông tin Nhà máy" : selectedHouse.kind === "facility" ? "Thông tin Công trình" : "Chi tiết Nhà đội"}
            </h3>
            <button onClick={() => setSelectedHouse(null)} className="p-1 hover:bg-slate-100 rounded-lg">
              <X size={16} className="text-slate-400" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
            {/* Top Card: Ảnh Nhà đội (File-First) */}
            <div className="bg-white border border-slate-200/90 rounded-2xl p-3 shadow-sm">
              <div className="aspect-video w-full rounded-xl overflow-hidden bg-gradient-to-br from-emerald-50 to-sky-50 border border-dashed border-slate-300 flex flex-col items-center justify-center text-center">
                {roadSettings.housePhotos[selectedHouse.id] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={roadSettings.housePhotos[selectedHouse.id]}
                    alt={selectedHouse.name}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="px-3 text-slate-500">
                    <Home size={30} className="mx-auto mb-1.5 text-emerald-600/70" />
                    <p className="text-xs font-bold text-slate-700">{selectedHouse.name}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">Chưa có ảnh thực tế — cập nhật bên dưới</p>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2 mt-2.5">
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => void handleHousePhotoUpload(e.target.files?.[0])}
                />
                <button
                  type="button"
                  disabled={photoBusy || !factoryId}
                  onClick={() => photoInputRef.current?.click()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold py-2 px-3 disabled:opacity-50 transition-colors"
                >
                  {photoBusy ? <Loader2 size={13} className="animate-spin" /> : <Camera size={13} />}
                  {roadSettings.housePhotos[selectedHouse.id] ? "Đổi ảnh" : "Cập nhật ảnh"}
                </button>
                {roadSettings.housePhotos[selectedHouse.id] && (
                  <button
                    type="button"
                    onClick={() => void handleHousePhotoRemove()}
                    className="inline-flex items-center justify-center rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-600 p-2"
                    title="Xóa ảnh"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
              {photoNotice && <p className="mt-2 text-[11px] font-medium text-emerald-700">{photoNotice}</p>}
            </div>

            {/* Info Card (grid 2 cột) */}
            <div className="bg-white border border-slate-200/90 rounded-2xl p-3.5 shadow-sm">
              <div className="text-base font-extrabold text-slate-800">{selectedHouse.name}</div>
              {"oldName" in selectedHouse && selectedHouse.oldName && (
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Tên bản đồ 2024: <strong className="text-slate-700">{selectedHouse.oldName}</strong>
                </p>
              )}
              <div className="grid grid-cols-2 gap-2 mt-3">
                <div className="rounded-xl bg-amber-50/70 p-2.5 border border-amber-100">
                  <div className="text-[10px] font-bold text-amber-700 uppercase">Khu vực</div>
                  <div className="text-xs font-extrabold text-slate-800 mt-0.5">{selectedHouse.nt}</div>
                </div>
                <div className="rounded-xl bg-rose-50/70 p-2.5 border border-rose-100">
                  <div className="text-[10px] font-bold text-rose-700 uppercase">Lô / Đội</div>
                  <div className="text-xs font-extrabold text-slate-800 mt-0.5">
                    {selectedHouse.cell}
                    {selectedHouse.kind === "house" ? ` · Đội ${selectedHouse.doi}` : ""}
                  </div>
                </div>
                {selectedHouseRoute && (
                  <>
                    <div className="rounded-xl bg-emerald-50/80 p-2.5 border border-emerald-100">
                      <div className="text-[10px] font-bold text-emerald-700 uppercase flex items-center gap-1">
                        <Route size={10} /> Km 2 chiều
                      </div>
                      <div className="text-xs font-extrabold text-emerald-800 mt-0.5">
                        {selectedHouseRoute.totalKm} km
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 p-2.5 border border-slate-200/70">
                      <div className="text-[10px] font-bold text-slate-500 uppercase">Manhattan cũ</div>
                      <div className="text-xs font-extrabold text-slate-700 mt-0.5">
                        {selectedHouseRoute.oldManhattanKm} km
                      </div>
                    </div>
                  </>
                )}
                <div className="col-span-2 rounded-xl bg-sky-50/70 p-2.5 border border-sky-100">
                  <div className="text-[10px] font-bold text-sky-700 uppercase">Vị trí góc & đường tiếp giáp</div>
                  <div className="text-xs font-bold text-slate-800 mt-0.5">{selectedHouse.corner}</div>
                  <div className="text-[11px] text-slate-600 mt-0.5">{selectedHouse.roadNote}</div>
                </div>
                <div className="col-span-2 rounded-xl bg-slate-50 p-2.5 border border-slate-200/70">
                  <div className="text-[10px] font-bold text-slate-500 uppercase">Tọa độ GPS</div>
                  <div className="text-xs font-mono font-bold text-slate-700 mt-0.5">
                    {selectedHouse.lat.toFixed(6)}, {selectedHouse.lng.toFixed(6)}
                  </div>
                </div>
                <div className="col-span-2 rounded-xl bg-slate-50 p-2.5 border border-slate-200/70">
                  <div className="text-[10px] font-bold text-slate-500 uppercase">Ghi chú</div>
                  <div className="text-xs text-slate-700 mt-0.5">{selectedHouse.note}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── RIGHT: Selected Lot Detail ─────────────────────────────────── */}
      {!selectedHouse && selectedLot && (
        <div className="w-full lg:w-80 max-h-[50vh] lg:max-h-none lg:h-full bg-white border-l border-slate-200 flex flex-col flex-shrink-0 animate-[slideInRight_0.3s_ease-out]">
          <div className="p-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="font-bold text-slate-700 text-sm">Chi tiết lô</h3>
            <button onClick={() => setSelectedLot(null)} className="p-1 hover:bg-slate-100 rounded-lg">
              <X size={16} className="text-slate-400" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4">
            {/* Lot header */}
            <div className="mb-4">
              <div className="flex items-center gap-2 mb-2">
                <span
                  className="w-4 h-4 rounded-sm flex-shrink-0"
                  style={{ backgroundColor: TEAM_COLORS[selectedLot.Doi_2026] || "#6b7280" }}
                />
                <span className="text-xl font-black text-slate-800">{selectedLot.Ten}</span>
              </div>
              <p className="text-xs text-slate-500 font-mono">{selectedLot.Ma_lo_2026}</p>
            </div>

            {/* Info grid */}
            <div className="space-y-2.5">
              {[
                { label: "Đội", value: `Đội ${selectedLot.Doi_2026}`, icon: "👥" },
                { label: "Đội nhỏ", value: selectedLot.Doi_nho, icon: "📋" },
                { label: "Nông trường", value: selectedLot.Nong_truong, icon: "🏗️" },
                { label: "Giống", value: selectedLot.Giong, icon: "🌱" },
                { label: "Diện tích", value: `${selectedLot.Dtich2026_ha} ha`, icon: "📐" },
                { label: "Năm trồng", value: selectedLot.Nam_trong, icon: "📅" },
                { label: "Năm mở cạo", value: selectedLot.Nam_mo_cao, icon: "🔓" },
                { label: "Tuổi cạo", value: `${selectedLot.Tuoi_cao} năm`, icon: "⏳" },
                { label: "Tổng cây KK", value: parseInt(selectedLot.Tong_so_cay_KK || "0").toLocaleString(), icon: "🌳" },
                { label: "Mặt cạo", value: selectedLot.Mat_cao_2026, icon: "🔧" },
                { label: "Chế độ cạo", value: selectedLot.CD_cao_2026, icon: "⚙️" },
                { label: "Phương pháp", value: selectedLot.Phuong_phap, icon: "📊" },
                { label: "Hạng đất", value: selectedLot.Hang_dat, icon: "🗺️" },
                { label: "Khoảng cách", value: selectedLot.Khoang_cach_m, icon: "📏" },
                { label: "Cao trình", value: `${selectedLot.Cao_trinh_min_m}–${selectedLot.Cao_trinh_max_m} m`, icon: "⛰️" },
                { label: "Tọa độ", value: `${parseFloat(selectedLot.ToadoY).toFixed(4)}, ${parseFloat(selectedLot.ToadoX).toFixed(4)}`, icon: "📍" },
              ].map(item => (
                <div key={item.label} className="flex items-start gap-2.5 px-3 py-2 bg-slate-50 rounded-xl">
                  <span className="text-sm flex-shrink-0 mt-0.5">{item.icon}</span>
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">{item.label}</div>
                    <div className="text-sm font-semibold text-slate-700 truncate">{item.value || "—"}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── CSS ─────────────────────────────────────────────────────────── */}
      <style jsx global>{`
        .leaflet-container {
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
          background: #f1f5f9;
        }
        .lot-tooltip {
          background: white !important;
          border: 1px solid #e2e8f0 !important;
          border-radius: 10px !important;
          padding: 6px 10px !important;
          box-shadow: 0 4px 12px -2px rgba(0,0,0,0.12) !important;
        }
        .lot-tooltip::before {
          border-top-color: #e2e8f0 !important;
        }
        .leaflet-control-zoom {
          border: none !important;
          box-shadow: 0 2px 10px -2px rgba(0,0,0,0.15) !important;
          border-radius: 12px !important;
          overflow: hidden;
        }
        .leaflet-control-zoom a {
          border: none !important;
          color: #334155 !important;
          width: 34px !important;
          height: 34px !important;
          line-height: 34px !important;
          font-size: 16px !important;
        }
        .leaflet-control-zoom a:hover {
          background: #f1f5f9 !important;
        }
        @keyframes slideInRight {
          from { transform: translateX(20px); opacity: 0; }
          to { transform: translateX(0); opacity: 1; }
        }
      `}</style>
    </div>
  )
}
