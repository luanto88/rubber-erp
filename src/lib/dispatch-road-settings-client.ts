"use client"

import type { SupabaseClient } from "@supabase/supabase-js"
import {
  createDefaultRoadSettings,
  normalizeRoadConfig,
  type DispatchRoadSettings,
  type SavedRouteTemplate,
} from "@/lib/dispatch-road-network"
import { prepareImageForUpload } from "@/lib/image-upload"

const STORAGE_BUCKET = "order-files"
const lsKey = (factoryId: string) => `rubber_erp_road_settings_${factoryId}`

function readLocal(factoryId: string): DispatchRoadSettings | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(lsKey(factoryId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<DispatchRoadSettings>
    return normalizeSettings(parsed)
  } catch {
    return null
  }
}

function writeLocal(factoryId: string, settings: DispatchRoadSettings) {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(lsKey(factoryId), JSON.stringify(settings))
  } catch {
    // Bỏ qua nếu đầy bộ nhớ localStorage (ảnh data URL lớn)
  }
}

function normalizeTemplates(input: unknown): Record<string, SavedRouteTemplate> {
  if (!input || typeof input !== "object") return {}
  const out: Record<string, SavedRouteTemplate> = {}
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue
    const rec = v as Partial<SavedRouteTemplate>
    const loTrinh = Array.isArray(rec.loTrinh) ? rec.loTrinh.map((x) => String(x || "").trim()).filter(Boolean) : []
    const diemGn = Array.isArray(rec.diemGn) ? rec.diemGn.map((x) => String(x || "").trim()).filter(Boolean) : []
    if (!k || loTrinh.length === 0) continue
    out[k] = {
      key: k,
      diemGn,
      loTrinh,
      updatedAt: typeof rec.updatedAt === "string" ? rec.updatedAt : undefined,
    }
  }
  return out
}

function normalizePhotos(input: unknown): Record<string, string> {
  if (!input || typeof input !== "object") return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (k && typeof v === "string" && v.trim()) out[k] = v.trim()
  }
  return out
}

function normalizeSettings(raw?: Partial<DispatchRoadSettings> | null): DispatchRoadSettings {
  return {
    roadConfig: normalizeRoadConfig(raw?.roadConfig),
    routeTemplates: normalizeTemplates(raw?.routeTemplates),
    housePhotos: normalizePhotos(raw?.housePhotos),
  }
}

export async function loadDispatchRoadSettings(
  supabase: SupabaseClient,
  factoryId: string,
): Promise<DispatchRoadSettings> {
  if (!factoryId) return createDefaultRoadSettings()
  const localFallback = readLocal(factoryId) ?? createDefaultRoadSettings()
  try {
    const { data, error } = await supabase
      .from("dispatch_road_settings")
      .select("road_config, route_templates, house_photos")
      .eq("factory_id", factoryId)
      .maybeSingle()
    if (error || !data) return localFallback
    const merged = normalizeSettings({
      roadConfig: (data as { road_config?: DispatchRoadSettings["roadConfig"] }).road_config,
      routeTemplates: (data as { route_templates?: DispatchRoadSettings["routeTemplates"] }).route_templates,
      housePhotos: (data as { house_photos?: DispatchRoadSettings["housePhotos"] }).house_photos,
    })
    writeLocal(factoryId, merged)
    return merged
  } catch {
    return localFallback
  }
}

export async function saveDispatchRoadSettings(
  supabase: SupabaseClient,
  factoryId: string,
  settings: DispatchRoadSettings,
  userId?: string | null,
): Promise<{ savedToDb: boolean; message?: string }> {
  const normalized = normalizeSettings(settings)
  writeLocal(factoryId, normalized)
  if (!factoryId) return { savedToDb: false, message: "Thiếu factory_id" }
  try {
    const { error } = await supabase.from("dispatch_road_settings").upsert(
      {
        factory_id: factoryId,
        road_config: normalized.roadConfig,
        route_templates: normalized.routeTemplates,
        house_photos: normalized.housePhotos,
        updated_at: new Date().toISOString(),
        updated_by: userId || null,
      },
      { onConflict: "factory_id" },
    )
    if (error) {
      return { savedToDb: false, message: error.message }
    }
    return { savedToDb: true }
  } catch (err) {
    return { savedToDb: false, message: err instanceof Error ? err.message : "Lỗi lưu cấu hình" }
  }
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ""))
    reader.onerror = () => reject(new Error("Không đọc được file ảnh"))
    reader.readAsDataURL(file)
  })
}

export async function uploadTeamHousePhoto(
  supabase: SupabaseClient,
  factoryId: string,
  houseId: string,
  file: File,
): Promise<{ ok: true; url: string; fallbackLocal?: boolean } | { ok: false; reason: string }> {
  const prepared = await prepareImageForUpload(file, {
    maxBytes: 4 * 1024 * 1024,
    maxDimension: 1600,
    quality: 0.82,
  })
  if (!prepared.ok) return { ok: false, reason: prepared.reason }

  const safeId = houseId.replace(/[^a-zA-Z0-9_-]/g, "_")
  const ext = prepared.file.type === "image/png" ? "png" : (prepared.file.type === "image/webp" ? "webp" : "jpg")
  const objectPath = `team-houses/${factoryId}/${safeId}-${Date.now()}.${ext}`

  try {
    const { error } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(objectPath, prepared.file, { contentType: prepared.file.type, upsert: true })
    if (!error) {
      const { data } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(objectPath)
      if (data?.publicUrl) return { ok: true, url: data.publicUrl }
    }
  } catch {
    // Fallback data URL đã nén
  }

  try {
    const dataUrl = await fileToDataUrl(prepared.file)
    return { ok: true, url: dataUrl, fallbackLocal: true }
  } catch {
    return { ok: false, reason: "Không lưu được ảnh" }
  }
}
