"use client"

import { useState, useEffect, useMemo, useRef, useCallback } from "react"
import {
  X, Play, Pause, RotateCcw, ArrowUp, ArrowDown, Sparkles, Save,
  Lock, Plus, ZoomIn, ZoomOut, Maximize2, Check, Route, Trash2,
} from "lucide-react"
import type { DiemGN } from "@/lib/dispatch-master"
import {
  BLOCKED_DELIVERY_POINT_CODES,
  computeRoadRoute,
  DEFAULT_ROAD_CONFIG,
  FACTORY_GRID_C,
  FACTORY_GRID_R,
  getEffectiveRoadEdges,
  gridToLatLng,
  isBlockedDeliveryPoint,
  KEY_FACILITIES,
  ROAD_COL_LINES,
  ROAD_ROW_LINES,
  ROAD_TYPE_META,
  roadEdgeKey,
  routeTemplateKey,
  suggestOptimalStopOrder,
  TEAM_HOUSES,
  type CustomRoadEdge,
  type DispatchRoadSettings,
  type RoadConfig,
  type RoadEdge,
} from "@/lib/dispatch-road-network"

type GeoLot = {
  t: string
  d: string
  nt: string
  g: string
  a: string
  r: Array<Array<[number, number]>>
}

let cachedLotsPromise: Promise<GeoLot[]> | null = null
function loadGeoLotsOnce(): Promise<GeoLot[]> {
  if (cachedLotsPromise) return cachedLotsPromise
  cachedLotsPromise = fetch("/geojson/Lo%20cao%20su%20-%202026_Full.geojson")
    .then((res) => res.json())
    .then((gj: { features?: Array<{ properties?: Record<string, string>; geometry?: { type?: string; coordinates?: unknown } }> }) => {
      return (gj.features || []).map((f) => {
        const p = f.properties || {}
        const g = f.geometry
        let rings: Array<Array<[number, number]>> = []
        if (g?.type === "Polygon") {
          rings = [(g.coordinates as Array<Array<[number, number]>>)[0] || []]
        } else if (g?.type === "MultiPolygon") {
          rings = (g.coordinates as Array<Array<Array<[number, number]>>>).map((poly) => poly[0] || [])
        }
        return {
          t: p.Ten || "",
          d: String(p.Doi_2026 || "0"),
          nt: p.Nong_truong || "",
          g: p.Giong || "",
          a: p.Dtich2026_ha || "",
          r: rings,
        }
      })
    })
    .catch(() => {
      cachedLotsPromise = null
      return []
    })
  return cachedLotsPromise
}

const TEAM_COLORS: Record<string, string> = {
  "0": "#94a3b8", "1": "#ef4444", "2": "#f97316", "3": "#eab308",
  "4": "#22c55e", "5": "#14b8a6", "6": "#3b82f6", "7": "#8b5cf6",
  "8": "#ec4899", "9": "#f43f5e", "10": "#06b6d4", "11": "#84cc16", "12": "#a855f7",
}
const NT_COLORS: Record<string, string> = {
  "NT 1": "#059669",
  "NT 2": "#0284c7",
  "NT 3": "#d97706",
  "Công trình": "#7c3aed",
}

const WORLD_W = 1100
const MIN_LNG = ROAD_COL_LINES[0] - 0.004
const MAX_LNG = ROAD_COL_LINES[18] + 0.004
const MIN_LAT = ROAD_ROW_LINES[22] - 0.004
const MAX_LAT = ROAD_ROW_LINES[0] + 0.004
const COS_LAT = Math.cos(12.58187 * Math.PI / 180)
const WORLD_H = Math.round(WORLD_W * ((MAX_LAT - MIN_LAT) / ((MAX_LNG - MIN_LNG) * COS_LAT)))
const PAD = 34

const pxLng = (lng: number) => PAD + ((lng - MIN_LNG) / (MAX_LNG - MIN_LNG)) * (WORLD_W - PAD * 2)
const pxLat = (lat: number) => WORLD_H - PAD - ((lat - MIN_LAT) / (MAX_LAT - MIN_LAT)) * (WORLD_H - PAD * 2)
const pxGrid = (r: number, c: number): [number, number] => {
  const [lat, lng] = gridToLatLng(r, c)
  return [pxLng(lng), pxLat(lat)]
}

export type DispatchRouteModalProps = {
  open: boolean
  onClose: () => void
  tripLabel: string
  diemGn: string[]
  loTrinh: string[]
  deliveryPoints: DiemGN[]
  roadSettings: DispatchRoadSettings
  canEditTrip: boolean
  canEditRoadNetwork?: boolean
  onApplyTrip?: (nextLoTrinh: string[], nextKm: number) => void
  onSaveRoadSettings: (nextSettings: DispatchRoadSettings, toastMsg?: string) => Promise<void>
}

export function DispatchRouteModal({
  open,
  onClose,
  tripLabel,
  diemGn,
  loTrinh,
  deliveryPoints,
  roadSettings,
  canEditTrip,
  canEditRoadNetwork = true,
  onApplyTrip,
  onSaveRoadSettings,
}: DispatchRouteModalProps) {
  const [lots, setLots] = useState<GeoLot[]>([])
  const [draftStops, setDraftStops] = useState<string[]>([])
  const [draftRoadCfg, setDraftRoadCfg] = useState<RoadConfig>(roadSettings.roadConfig)
  const [editRoadMode, setEditRoadMode] = useState(false)
  const [addStartNode, setAddStartNode] = useState<{ r: number; c: number } | null>(null)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  // Layers
  const [showLots, setShowLots] = useState(true)
  const [showBranches, setShowBranches] = useState(true)
  const [showGrid, setShowGrid] = useState(false)
  const [showOldMan, setShowOldMan] = useState(false)

  // Pan & Zoom viewBox
  const [vb, setVb] = useState({ x: 0, y: 0, w: WORLD_W, h: WORLD_H })
  const dragRef = useRef<{ cx: number; cy: number; vb: typeof vb } | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  // Animation
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<1 | 2 | 4>(1)
  const [animKm, setAnimKm] = useState(0)
  const lastTsRef = useRef<number | null>(null)
  const rafRef = useRef<number | null>(null)

  // Sync draft state when modal opens
  useEffect(() => {
    if (!open) return
    const initial = loTrinh.length > 0 ? loTrinh : diemGn
    setDraftStops([...initial])
    setDraftRoadCfg({
      allowDat8: roadSettings.roadConfig.allowDat8,
      allowDat6: roadSettings.roadConfig.allowDat6,
      disabledEdgeKeys: [...roadSettings.roadConfig.disabledEdgeKeys],
      customEdges: [...roadSettings.roadConfig.customEdges],
    })
    setEditRoadMode(false)
    setAddStartNode(null)
    setNotice(null)
    setPlaying(false)
    setAnimKm(0)
    setVb({ x: 0, y: 0, w: WORLD_W, h: WORLD_H })
    void loadGeoLotsOnce().then(setLots)
  }, [open, loTrinh, diemGn, roadSettings.roadConfig])

  // Escape to close
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, onClose])

  const route = useMemo(
    () => computeRoadRoute(draftStops, deliveryPoints, draftRoadCfg),
    [draftStops, deliveryPoints, draftRoadCfg],
  )

  const allEdges = useMemo(() => getEffectiveRoadEdges(draftRoadCfg), [draftRoadCfg])
  const disabledSet = useMemo(() => new Set(draftRoadCfg.disabledEdgeKeys), [draftRoadCfg.disabledEdgeKeys])

  // Animation loop
  useEffect(() => {
    if (!playing) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
      lastTsRef.current = null
      return
    }
    const maxK = route.rawTotalKm
    if (maxK <= 0) {
      setPlaying(false)
      return
    }
    const step = (ts: number) => {
      if (lastTsRef.current === null) lastTsRef.current = ts
      const dt = (ts - lastTsRef.current) / 1000
      lastTsRef.current = ts
      setAnimKm((prev) => {
        const next = prev + dt * 3.8 * speed
        if (next >= maxK) {
          setPlaying(false)
          return maxK
        }
        return next
      })
      rafRef.current = requestAnimationFrame(step)
    }
    rafRef.current = requestAnimationFrame(step)
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [playing, speed, route.rawTotalKm])

  const truckPos = useMemo(() => {
    if (route.animSegments.length === 0) return null
    const k = Math.max(0, Math.min(animKm, route.rawTotalKm))
    const seg = route.animSegments.find((s) => k >= s.kmStart && k <= s.kmEnd) || route.animSegments[route.animSegments.length - 1]
    const t = Math.max(0, Math.min(1, (k - seg.kmStart) / (seg.kmEnd - seg.kmStart || 1)))
    const [x1, y1] = pxGrid(seg.r1, seg.c1)
    const [x2, y2] = pxGrid(seg.r2, seg.c2)
    return { x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t, label: k >= route.rawTotalKm ? "Hoàn thành về NMCB" : seg.label }
  }, [route, animKm])

  const zoomBy = useCallback((factor: number) => {
    setVb((prev) => {
      const nw = Math.max(160, Math.min(WORLD_W * 1.5, prev.w * factor))
      const nh = (nw / WORLD_W) * WORLD_H
      return {
        x: prev.x + (prev.w - nw) / 2,
        y: prev.y + (prev.h - nh) / 2,
        w: nw,
        h: nh,
      }
    })
  }, [])

  const stopPlayback = () => {
    setPlaying(false)
    setAnimKm(0)
  }

  const moveStop = (idx: number, dir: -1 | 1) => {
    const t = idx + dir
    if (t < 0 || t >= draftStops.length) return
    setDraftStops((prev) => {
      const next = [...prev]
      ;[next[idx], next[t]] = [next[t], next[idx]]
      return next
    })
    stopPlayback()
  }

  const toggleStop = (code: string) => {
    if (!canEditTrip) return
    if (isBlockedDeliveryPoint(code) && !draftStops.includes(code)) {
      setNotice(`Điểm ${code} không có nhà đội — bị chặn chọn mới.`)
      return
    }
    setDraftStops((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]))
    stopPlayback()
  }

  const handleSuggestOptimal = () => {
    if (draftStops.length < 2) return
    const best = suggestOptimalStopOrder(draftStops, deliveryPoints, draftRoadCfg)
    setDraftStops(best.order)
    stopPlayback()
    setNotice(`Đã sắp thứ tự ngắn nhất: ${best.order.join(" → ")} (${best.totalKm} km)`)
  }

  const handleEdgeClick = (e: RoadEdge) => {
    if (!editRoadMode || !canEditRoadNetwork) return
    if (e.custom) {
      setDraftRoadCfg((prev) => ({
        ...prev,
        customEdges: prev.customEdges.filter((ce) => roadEdgeKey(ce.r1, ce.c1, ce.r2, ce.c2) !== roadEdgeKey(e.r1, e.c1, e.r2, e.c2)),
      }))
      setNotice("Đã xóa đoạn đường tự thêm.")
      stopPlayback()
      return
    }
    const key = roadEdgeKey(e.r1, e.c1, e.r2, e.c2)
    setDraftRoadCfg((prev) => {
      const exists = prev.disabledEdgeKeys.includes(key)
      const disabledEdgeKeys = exists
        ? prev.disabledEdgeKeys.filter((k) => k !== key)
        : [...prev.disabledEdgeKeys, key]
      return { ...prev, disabledEdgeKeys }
    })
    stopPlayback()
    setNotice(disabledSet.has(key) ? `Đã mở lại đoạn ${e.label}` : `Đã khóa đoạn ${e.label}`)
  }

  const handleGridNodeClick = (r: number, c: number) => {
    if (!editRoadMode || !canEditRoadNetwork) return
    if (!addStartNode) {
      setAddStartNode({ r, c })
      setNotice(`Đã chọn đầu đoạn (${r}, ${c}) — bấm 1 nút liền kề để nối thêm đường nhánh.`)
      return
    }
    if (addStartNode.r === r && addStartNode.c === c) {
      setAddStartNode(null)
      return
    }
    const newEdge: CustomRoadEdge = {
      r1: addStartNode.r,
      c1: addStartNode.c,
      r2: r,
      c2: c,
      type: "nhanh_lo",
      label: `Nhánh tự thêm (${addStartNode.r},${addStartNode.c})–(${r},${c})`,
    }
    const key = roadEdgeKey(newEdge.r1, newEdge.c1, newEdge.r2, newEdge.c2)
    setDraftRoadCfg((prev) => {
      if (prev.customEdges.some((ce) => roadEdgeKey(ce.r1, ce.c1, ce.r2, ce.c2) === key)) return prev
      return { ...prev, customEdges: [...prev.customEdges, newEdge] }
    })
    setAddStartNode(null)
    stopPlayback()
    setNotice(`Đã thêm nhánh đường mới (${(Math.hypot(r - addStartNode.r, c - addStartNode.c) * 0.5).toFixed(2)} km). Nhớ bấm "Lưu mạng đường cho các lần sau"!`)
  }

  const handleSaveTemplate = async () => {
    if (draftStops.length === 0) return
    setSaving(true)
    try {
      const tplKey = routeTemplateKey(diemGn.length > 0 ? diemGn : draftStops)
      const nextSettings: DispatchRoadSettings = {
        ...roadSettings,
        roadConfig: draftRoadCfg,
        routeTemplates: {
          ...roadSettings.routeTemplates,
          [tplKey]: {
            key: tplKey,
            diemGn: diemGn.length > 0 ? [...diemGn] : [...draftStops],
            loTrinh: [...draftStops],
            updatedAt: new Date().toISOString(),
          },
        },
      }
      await onSaveRoadSettings(nextSettings, `Đã lưu lộ trình mẫu "${draftStops.join(" → ")}" cho các lần sau`)
      if (canEditTrip && onApplyTrip) onApplyTrip(draftStops, route.totalKm)
      setNotice("Đã lưu lộ trình mặc định cho nhóm điểm GN này.")
    } finally {
      setSaving(false)
    }
  }

  const handleSaveRoadConfig = async () => {
    setSaving(true)
    try {
      const nextSettings: DispatchRoadSettings = {
        ...roadSettings,
        roadConfig: draftRoadCfg,
      }
      await onSaveRoadSettings(nextSettings, "Đã lưu mạng đường xe tải cho các lần sau")
      setNotice("Đã lưu mạng lưới đường xe tải cho toàn bộ các lần sau.")
    } finally {
      setSaving(false)
    }
  }

  const handleResetRoads = () => {
    setDraftRoadCfg({ ...DEFAULT_ROAD_CONFIG, disabledEdgeKeys: [], customEdges: [] })
    setAddStartNode(null)
    stopPlayback()
    setNotice("Đã khôi phục mạng đường mặc định (bấm Lưu để áp dụng lâu dài).")
  }

  const lotPaths = useMemo(
    () =>
      lots.map((lot, idx) => ({
        key: `${lot.t}-${idx}`,
        d: lot.r
          .map((ring) => ring.map(([lng, lat], i) => `${i === 0 ? "M" : "L"}${pxLng(lng).toFixed(1)},${pxLat(lat).toFixed(1)}`).join("") + "Z")
          .join(""),
        fill: TEAM_COLORS[lot.d] || "#94a3b8",
      })),
    [lots],
  )

  if (!open) return null

  const diffKm = Math.round((route.totalKm - route.oldManhattanKm) * 10) / 10
  const tplExists = Boolean(roadSettings.routeTemplates[routeTemplateKey(diemGn.length > 0 ? diemGn : draftStops)])
  const roadDirty =
    draftRoadCfg.allowDat8 !== roadSettings.roadConfig.allowDat8 ||
    draftRoadCfg.allowDat6 !== roadSettings.roadConfig.allowDat6 ||
    draftRoadCfg.disabledEdgeKeys.length !== roadSettings.roadConfig.disabledEdgeKeys.length ||
    draftRoadCfg.customEdges.length !== roadSettings.roadConfig.customEdges.length

  return (
    <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-2 sm:p-4">
      <div className="flex h-[94vh] w-full max-w-[1440px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-emerald-900 via-emerald-700 to-sky-700 px-4 py-3 text-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15 border border-white/30">
              <Route size={18} />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-extrabold sm:text-base">
                Xem & điều chỉnh lộ trình thực tế — {tripLabel}
              </h2>
              <p className="truncate text-[11px] text-white/85">
                Đường xe tải 500m/lô + 12 nhánh tránh suối · Cột Lộ trình quy định thứ tự xe đi trước/sau
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {canEditTrip && onApplyTrip && (
              <button
                type="button"
                onClick={() => {
                  onApplyTrip(draftStops, route.totalKm)
                  onClose()
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs font-extrabold text-emerald-800 hover:bg-emerald-50"
              >
                <Check size={14} /> Áp dụng cho dòng ({route.totalKm} km)
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-white/15 p-1.5 text-white hover:bg-white/25"
              title="Đóng"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {/* Left Panel */}
          <div className="w-full shrink-0 overflow-y-auto border-b border-slate-200 bg-slate-50 p-3 space-y-3 lg:w-[340px] lg:border-b-0 lg:border-r">
            {notice && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11.5px] font-semibold text-emerald-800">
                {notice}
              </div>
            )}

            {/* KPI Comparison */}
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5">
                <div className="text-[10.5px] font-bold text-emerald-700">Đường thực (MỚI)</div>
                <div className="text-xl font-black text-emerald-800 tabular-nums">{route.totalKm} km</div>
                <div className="text-[10.5px] text-slate-600 tabular-nums">
                  Trục {route.breakdown.axis} · Nhánh {route.breakdown.branch}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                <div className="text-[10.5px] font-bold text-slate-500">Manhattan (CŨ)</div>
                <div className="text-xl font-black text-slate-700 tabular-nums">{route.oldManhattanKm} km</div>
                <div className={`text-[10.5px] font-bold tabular-nums ${diffKm >= 0 ? "text-rose-600" : "text-emerald-600"}`}>
                  {diffKm >= 0 ? "+" : ""}{diffKm} km
                </div>
              </div>
            </div>

            {/* Stops ordering */}
            <div className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wide text-slate-500">
                  Thứ tự đi ({draftStops.length} điểm)
                </span>
                {canEditTrip && draftStops.length >= 2 && (
                  <button
                    type="button"
                    onClick={handleSuggestOptimal}
                    className="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2 py-1 text-[10.5px] font-bold text-sky-700 hover:bg-sky-100"
                  >
                    <Sparkles size={11} /> Ngắn nhất
                  </button>
                )}
              </div>
              <div className="text-[10.5px] text-slate-500">
                Xuất phát &amp; quay về: <strong>NMCB Phước Hòa</strong>
                {tplExists && <span className="ml-1 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">Đã lưu mẫu</span>}
              </div>
              <div className="space-y-1">
                {draftStops.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-300 py-3 text-center text-[11px] text-slate-400">
                    Chưa có điểm dừng
                  </div>
                ) : (
                  draftStops.map((code, idx) => (
                    <div key={`${code}-${idx}`} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs">
                      <span className="flex items-center gap-2 min-w-0 font-bold text-slate-800">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-sky-600 text-[10px] font-black text-white">
                          {idx + 1}
                        </span>
                        <span className="truncate">{code}</span>
                      </span>
                      {canEditTrip && (
                        <span className="flex items-center gap-0.5">
                          <button type="button" onClick={() => moveStop(idx, -1)} disabled={idx === 0} className="rounded p-1 hover:bg-slate-200 disabled:opacity-30">
                            <ArrowUp size={12} />
                          </button>
                          <button type="button" onClick={() => moveStop(idx, 1)} disabled={idx === draftStops.length - 1} className="rounded p-1 hover:bg-slate-200 disabled:opacity-30">
                            <ArrowDown size={12} />
                          </button>
                          <button type="button" onClick={() => toggleStop(code)} className="rounded p-1 text-rose-500 hover:bg-rose-100">
                            <Trash2 size={12} />
                          </button>
                        </span>
                      )}
                    </div>
                  ))
                )}
              </div>

              {canEditTrip && (
                <>
                  <div className="pt-1 flex flex-wrap gap-1 max-h-24 overflow-y-auto">
                    {TEAM_HOUSES.map((h) => {
                      const on = draftStops.includes(h.code)
                      return (
                        <button
                          key={h.code}
                          type="button"
                          onClick={() => toggleStop(h.code)}
                          className={`rounded-md border px-1.5 py-0.5 text-[10.5px] font-bold transition-colors ${
                            on
                              ? "border-sky-600 bg-sky-600 text-white"
                              : "border-slate-200 bg-white text-slate-600 hover:bg-sky-50"
                          }`}
                        >
                          {h.code}
                        </button>
                      )
                    })}
                  </div>
                  <div className="text-[10px] text-rose-700 font-semibold">
                    Chặn chọn mới: {BLOCKED_DELIVERY_POINT_CODES.join(", ")} (không có nhà đội)
                  </div>
                  <button
                    type="button"
                    disabled={saving || draftStops.length === 0}
                    onClick={() => void handleSaveTemplate()}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white py-2 text-xs font-bold disabled:opacity-50"
                  >
                    <Save size={13} /> Lưu lộ trình này cho các lần sau
                  </button>
                </>
              )}
            </div>

            {/* Road Network Editor (applies globally for future trips) */}
            <div className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold uppercase tracking-wide text-slate-500">
                  Mạng đường xe tải
                </span>
                {canEditRoadNetwork && (
                  <button
                    type="button"
                    onClick={() => { setEditRoadMode((v) => !v); setAddStartNode(null) }}
                    className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-bold border ${
                      editRoadMode
                        ? "border-amber-400 bg-amber-100 text-amber-900"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {editRoadMode ? <Lock size={11} /> : <Plus size={11} />}
                    {editRoadMode ? "Đang sửa đường" : "Sửa đoạn đường"}
                  </button>
                )}
              </div>

              <div className="space-y-1 text-xs">
                <label className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-semibold text-slate-700">
                    <span className="inline-block h-1 w-4 rounded bg-[#991b1b]" /> Sỏi đỏ 8m
                  </span>
                  <span className="tabular-nums font-bold">{route.breakdown.soi} km</span>
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="flex items-center gap-1.5 font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={draftRoadCfg.allowDat8}
                      onChange={(e) => { setDraftRoadCfg((p) => ({ ...p, allowDat8: e.target.checked })); stopPlayback() }}
                      className="accent-emerald-600"
                    />
                    <span className="inline-block w-4 border-t-2 border-dashed border-[#0e7490]" /> Đất 8m
                  </span>
                  <span className="tabular-nums font-bold">{route.breakdown.dat8} km</span>
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="flex items-center gap-1.5 font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={draftRoadCfg.allowDat6}
                      onChange={(e) => { setDraftRoadCfg((p) => ({ ...p, allowDat6: e.target.checked })); stopPlayback() }}
                      className="accent-emerald-600"
                    />
                    <span className="inline-block w-4 border-t-2 border-dashed border-[#15803d]" /> Đất 6m
                  </span>
                  <span className="tabular-nums font-bold">{route.breakdown.dat6} km</span>
                </label>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-semibold text-slate-700">
                    <span className="inline-block h-0.5 w-4 rounded bg-[#ef4444]" /> Nhánh biên lô
                  </span>
                  <span className="tabular-nums font-bold">{route.breakdown.branch} km</span>
                </div>
              </div>

              {editRoadMode && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-[10.5px] text-amber-900">
                  • Click lên <strong>đoạn đường</strong> trên bản đồ để <strong>Khóa / Mở</strong>.<br />
                  • Click <strong>2 chấm góc lô</strong> liền kề để <strong>thêm nhánh đường mới</strong>.<br />
                  • Đoạn đang khóa: <b>{draftRoadCfg.disabledEdgeKeys.length}</b> · Nhánh tự thêm: <b>{draftRoadCfg.customEdges.length}</b>
                </div>
              )}

              {canEditRoadNetwork && (
                <div className="flex gap-1.5 pt-1">
                  <button
                    type="button"
                    disabled={saving || !roadDirty}
                    onClick={() => void handleSaveRoadConfig()}
                    className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-slate-800 hover:bg-slate-900 text-white py-1.5 text-[11px] font-bold disabled:opacity-40"
                  >
                    <Save size={12} /> Lưu mạng đường
                  </button>
                  <button
                    type="button"
                    onClick={handleResetRoads}
                    className="rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 px-2.5 py-1.5 text-[11px] font-bold text-slate-600"
                    title="Khôi phục mạng đường mặc định"
                  >
                    Mặc định
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Right Map + Breakdown */}
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Layer Toolbar */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-600">
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={showLots} onChange={(e) => setShowLots(e.target.checked)} className="accent-emerald-600" /> 446 Lô thật</label>
                <label className="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={showBranches} onChange={(e) => setShowBranches(e.target.checked)} className="accent-emerald-600" /> 12 Nhánh lô</label>
                <label className="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} className="accent-emerald-600" /> Lưới 500m</label>
                <label className="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={showOldMan} onChange={(e) => setShowOldMan(e.target.checked)} className="accent-emerald-600" /> Manhattan cũ</label>
              </div>
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => zoomBy(0.78)} className="rounded-lg border border-slate-200 p-1 hover:bg-slate-100"><ZoomIn size={14} /></button>
                <button type="button" onClick={() => zoomBy(1.28)} className="rounded-lg border border-slate-200 p-1 hover:bg-slate-100"><ZoomOut size={14} /></button>
                <button type="button" onClick={() => setVb({ x: 0, y: 0, w: WORLD_W, h: WORLD_H })} className="rounded-lg border border-slate-200 p-1 hover:bg-slate-100"><Maximize2 size={14} /></button>
              </div>
            </div>

            {/* Interactive SVG Map */}
            <div
              className="relative min-h-[260px] flex-1 overflow-hidden bg-slate-100 cursor-grab active:cursor-grabbing"
              onMouseDown={(e) => {
                if (e.button !== 0) return
                dragRef.current = { cx: e.clientX, cy: e.clientY, vb }
              }}
              onMouseMove={(e) => {
                if (!dragRef.current || !svgRef.current) return
                const rect = svgRef.current.getBoundingClientRect()
                const start = dragRef.current
                setVb({
                  ...start.vb,
                  x: start.vb.x - ((e.clientX - start.cx) / rect.width) * start.vb.w,
                  y: start.vb.y - ((e.clientY - start.cy) / rect.height) * start.vb.h,
                })
              }}
              onMouseUp={() => { dragRef.current = null }}
              onMouseLeave={() => { dragRef.current = null }}
              onWheel={(e) => {
                e.preventDefault()
                zoomBy(e.deltaY > 0 ? 1.15 : 0.87)
              }}
            >
              <svg
                ref={svgRef}
                viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
                className="h-full w-full select-none"
              >
                <rect x={-400} y={-400} width={WORLD_W + 800} height={WORLD_H + 800} fill="#edf2f7" />

                {/* 500m grid overlay */}
                {(showGrid || editRoadMode) && (
                  <g opacity={editRoadMode ? 0.55 : 0.4}>
                    {ROAD_ROW_LINES.map((lat, r) => (
                      <line key={`r-${r}`} x1={pxLng(ROAD_COL_LINES[0])} y1={pxLat(lat)} x2={pxLng(ROAD_COL_LINES[18])} y2={pxLat(lat)} stroke="#64748b" strokeWidth={0.7} strokeDasharray="2 2" />
                    ))}
                    {ROAD_COL_LINES.map((lng, c) => (
                      <line key={`c-${c}`} x1={pxLng(lng)} y1={pxLat(ROAD_ROW_LINES[0])} x2={pxLng(lng)} y2={pxLat(ROAD_ROW_LINES[22])} stroke="#64748b" strokeWidth={0.7} strokeDasharray="2 2" />
                    ))}
                  </g>
                )}

                {/* 446 Lots */}
                {showLots && lotPaths.map((lp) => (
                  <path key={lp.key} d={lp.d} fill={lp.fill} fillOpacity={0.34} stroke="#fff" strokeWidth={0.8} />
                ))}

                {/* Road Edges */}
                <g strokeLinecap="round" strokeLinejoin="round">
                  {allEdges.map((e, i) => {
                    if (e.type === "nhanh_lo" && !showBranches && !e.custom) return null
                    const k = roadEdgeKey(e.r1, e.c1, e.r2, e.c2)
                    const isDisabled = disabledSet.has(k) || (e.type === "dat_8m" && !draftRoadCfg.allowDat8) || (e.type === "dat_6m" && !draftRoadCfg.allowDat6)
                    const meta = ROAD_TYPE_META[e.type]
                    const [x1, y1] = pxGrid(e.r1, e.c1)
                    const [x2, y2] = pxGrid(e.r2, e.c2)
                    return (
                      <g key={`${k}-${i}`} onClick={(ev) => { if (editRoadMode) { ev.stopPropagation(); handleEdgeClick(e) } }} style={{ cursor: editRoadMode ? "pointer" : "default" }}>
                        {!isDisabled && <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="rgba(255,255,255,0.9)" strokeWidth={meta.width + 2.4} />}
                        <line
                          x1={x1} y1={y1} x2={x2} y2={y2}
                          stroke={isDisabled ? "#94a3b8" : e.custom ? "#7c3aed" : meta.color}
                          strokeWidth={isDisabled ? 2 : meta.width}
                          strokeDasharray={isDisabled ? "3 4" : meta.dash || undefined}
                          opacity={isDisabled ? 0.45 : 0.96}
                        />
                        {editRoadMode && <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={12} />}
                      </g>
                    )
                  })}
                </g>

                {/* Grid nodes when editing road network */}
                {editRoadMode && (
                  <g>
                    {ROAD_ROW_LINES.map((_, r) =>
                      ROAD_COL_LINES.map((__, c) => {
                        const [x, y] = pxGrid(r, c)
                        const active = addStartNode?.r === r && addStartNode?.c === c
                        return (
                          <circle
                            key={`n-${r}-${c}`}
                            cx={x} cy={y} r={active ? 6.5 : 3.2}
                            fill={active ? "#f59e0b" : "#334155"}
                            stroke="#fff" strokeWidth={1.2}
                            opacity={active ? 1 : 0.5}
                            style={{ cursor: "pointer" }}
                            onClick={(ev) => { ev.stopPropagation(); handleGridNodeClick(r, c) }}
                          />
                        )
                      }),
                    )}
                  </g>
                )}

                {/* Old Manhattan dashed comparison */}
                {showOldMan && route.legs.map((leg) => {
                  const first = leg.nodes[0]
                  const last = leg.nodes[leg.nodes.length - 1]
                  if (!first || !last) return null
                  const x1 = pxLng(first.lng), y1 = pxLat(first.lat)
                  const x2 = pxLng(last.lng), y2 = pxLat(last.lat)
                  return (
                    <polyline
                      key={`old-${leg.idx}`}
                      points={`${x1},${y1} ${x2},${y1} ${x2},${y2}`}
                      fill="none" stroke="#475569" strokeWidth={2.2} strokeDasharray="5 5" opacity={0.75}
                    />
                  )
                })}

                {/* Highlighted Dijkstra Route */}
                {route.legs.map((leg) => {
                  const pts = leg.nodes.map((n) => {
                    const [x, y] = pxGrid(n.r, n.c)
                    return `${x.toFixed(1)},${y.toFixed(1)}`
                  }).join(" ")
                  return (
                    <g key={`rt-${leg.idx}`} strokeLinecap="round" strokeLinejoin="round">
                      <polyline points={pts} fill="none" stroke="rgba(254,240,138,0.9)" strokeWidth={8.5} />
                      <polyline points={pts} fill="none" stroke="#0284c7" strokeWidth={4.2} />
                      <polyline points={pts} fill="none" stroke="#fff" strokeWidth={1.6} strokeDasharray="6 8" className="dispatch-route-dash" />
                    </g>
                  )
                })}

                {/* Facilities & 26 Team Houses */}
                {KEY_FACILITIES.filter((f) => f.kind !== "bridge").map((f) => {
                  const [x, y] = pxGrid(f.r, f.c)
                  const bg = f.kind === "factory" ? "#e11d48" : "#7c3aed"
                  const rs = f.kind === "factory" ? 13 : 10.5
                  return (
                    <g key={f.id} transform={`translate(${x},${y})`}>
                      <circle r={rs} fill={bg} stroke="#fff" strokeWidth={2} />
                      <text y={rs + 9} textAnchor="middle" fontSize={8.5} fontWeight={800} fill={f.kind === "factory" ? "#9f1239" : "#334155"} stroke="#fff" strokeWidth={2.5} paintOrder="stroke">
                        {f.code}
                      </text>
                    </g>
                  )
                })}

                {TEAM_HOUSES.map((h) => {
                  const x = pxLng(h.lng)
                  const y = pxLat(h.lat)
                  const orderIdx = draftStops.indexOf(h.code)
                  const isStop = orderIdx >= 0
                  const bg = NT_COLORS[h.nt] || "#059669"
                  return (
                    <g
                      key={h.id}
                      transform={`translate(${x},${y})`}
                      style={{ cursor: canEditTrip ? "pointer" : "default" }}
                      onClick={(ev) => { ev.stopPropagation(); toggleStop(h.code) }}
                    >
                      {isStop && <circle r={14.5} fill="#38bdf8" opacity={0.5} />}
                      <circle r={isStop ? 10.5 : 8.5} fill={bg} stroke="#fff" strokeWidth={2} />
                      {isStop ? (
                        <text y={3.8} textAnchor="middle" fontSize={10} fontWeight={900} fill="#fff">
                          {orderIdx + 1}
                        </text>
                      ) : (
                        <path d="M-4.2,0.4 L0,-3.8 L4.2,0.4 L3.2,0.4 L3.2,4 L-3.2,4 L-3.2,0.4 Z" fill="#fff" />
                      )}
                      <text y={isStop ? 20 : 17} textAnchor="middle" fontSize={7.8} fontWeight={800} fill="#0f172a" stroke="#fff" strokeWidth={2.6} paintOrder="stroke">
                        {h.code}
                      </text>
                    </g>
                  )
                })}

                {/* Truck sprite */}
                {truckPos && (
                  <g transform={`translate(${truckPos.x},${truckPos.y})`}>
                    <circle r={10.5} fill="#0f172a" stroke="#fde047" strokeWidth={2.4} />
                    <text y={3.5} textAnchor="middle" fontSize={10} fill="#fff">🚚</text>
                  </g>
                )}

                {/* NMCB node helper marker */}
                <circle cx={pxGrid(FACTORY_GRID_R, FACTORY_GRID_C)[0]} cy={pxGrid(FACTORY_GRID_R, FACTORY_GRID_C)[1]} r={0} />
              </svg>

              {/* Floating Playback Controls */}
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex flex-wrap items-center gap-2 rounded-2xl bg-slate-900/92 px-3 py-1.5 text-white shadow-xl">
                <button
                  type="button"
                  disabled={route.animSegments.length === 0}
                  onClick={() => {
                    if (!playing && animKm >= route.rawTotalKm) setAnimKm(0)
                    setPlaying((v) => !v)
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 hover:bg-emerald-600 px-2.5 py-1 text-[11px] font-bold disabled:opacity-40"
                >
                  {playing ? <Pause size={12} /> : <Play size={12} />}
                  {playing ? "Tạm dừng" : "Chạy xe"}
                </button>
                <button type="button" onClick={stopPlayback} className="rounded-lg bg-white/15 hover:bg-white/25 p-1">
                  <RotateCcw size={12} />
                </button>
                <div className="flex rounded-lg bg-white/10 p-0.5 text-[10.5px] font-bold">
                  {([1, 2, 4] as const).map((s) => (
                    <button key={s} type="button" onClick={() => setSpeed(s)} className={`rounded px-1.5 py-0.5 ${speed === s ? "bg-sky-500 text-white" : "text-slate-300"}`}>
                      {s}×
                    </button>
                  ))}
                </div>
                <span className="font-mono text-[11px] font-bold text-emerald-300 tabular-nums">
                  {animKm.toFixed(1)} / {route.totalKm.toFixed(1)} km
                </span>
                {truckPos && <span className="hidden sm:inline max-w-[180px] truncate text-[10.5px] text-slate-200">{truckPos.label}</span>}
              </div>
            </div>

            {/* Bottom Breakdown Table */}
            <div className="max-h-36 shrink-0 overflow-auto border-t border-slate-200 bg-white">
              <table className="w-full border-collapse text-[11.5px]">
                <thead className="sticky top-0 bg-slate-50 text-[10px] font-bold uppercase text-slate-500">
                  <tr>
                    <th className="px-2.5 py-1.5 text-left">Chặng</th>
                    <th className="px-2.5 py-1.5 text-left">Đường đi qua</th>
                    <th className="px-2 py-1.5 text-right">Sỏi đỏ</th>
                    <th className="px-2 py-1.5 text-right">Đất 8m</th>
                    <th className="px-2 py-1.5 text-right">Đất 6m</th>
                    <th className="px-2 py-1.5 text-right">Nhánh lô</th>
                    <th className="px-2 py-1.5 text-right">Mới</th>
                    <th className="px-2 py-1.5 text-right">Cũ</th>
                  </tr>
                </thead>
                <tbody>
                  {route.legs.map((l) => (
                    <tr key={l.idx} className="border-t border-slate-100">
                      <td className="px-2.5 py-1 font-bold whitespace-nowrap">{l.fromCode} → {l.toCode}</td>
                      <td className="px-2.5 py-1 text-slate-600">{l.summary}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{l.soi.toFixed(1)}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{l.dat8.toFixed(1)}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{l.dat6.toFixed(1)}</td>
                      <td className="px-2 py-1 text-right tabular-nums text-rose-600 font-semibold">{l.branch.toFixed(2)}</td>
                      <td className="px-2 py-1 text-right tabular-nums font-extrabold text-emerald-700">{l.newKm.toFixed(2)}</td>
                      <td className="px-2 py-1 text-right tabular-nums text-slate-500">{l.oldManhattanKm.toFixed(2)}</td>
                    </tr>
                  ))}
                  {route.legs.length === 0 && (
                    <tr><td colSpan={8} className="py-4 text-center text-slate-400">Chưa có chặng đường nào</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <style jsx global>{`
        @keyframes dispatchRouteDash {
          to { stroke-dashoffset: -28; }
        }
        .dispatch-route-dash {
          animation: dispatchRouteDash 1.1s linear infinite;
        }
      `}</style>
    </div>
  )
}
