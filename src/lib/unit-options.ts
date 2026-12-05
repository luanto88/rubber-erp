// Danh sách gợi ý Đơn vị tính (ĐVT): các ĐVT đang dùng trong danh mục vật tư của nhà máy (sắp theo số
// vật tư dùng, rồi A–Z) + vài ĐVT cơ bản. Chỉ để gợi ý — ô ĐVT vẫn cho nhập giá trị mới (UnitCombobox).
import type { SupabaseClient } from "@supabase/supabase-js"
import { fetchAllPaginated } from "@/lib/supabase-helpers"

export const BASE_UNITS = ["Cái", "Bộ", "Chiếc", "Kg", "Lít", "Mét", "Hộp", "Cuộn", "Lần", "Tấm", "Thùng", "Bao", "Can", "Cặp", "Sợi", "m²"]

const cache = new Map<string, Promise<string[]>>()

/** Gộp không phân biệt hoa/thường, giữ cách viết phổ biến nhất. */
export function buildUnitOptions(units: (string | null | undefined)[]): string[] {
  const byKey = new Map<string, { count: number; forms: Map<string, number> }>()
  for (const raw of units) {
    const u = String(raw || "").trim()
    if (!u) continue
    const key = u.toLocaleLowerCase("vi")
    const e = byKey.get(key) || { count: 0, forms: new Map<string, number>() }
    e.count++
    e.forms.set(u, (e.forms.get(u) || 0) + 1)
    byKey.set(key, e)
  }
  const used = [...byKey.values()]
    .map((e) => ({ label: [...e.forms.entries()].sort((a, b) => b[1] - a[1])[0][0], count: e.count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "vi"))
    .map((x) => x.label)
  const seen = new Set(used.map((u) => u.toLocaleLowerCase("vi")))
  const base = BASE_UNITS.filter((u) => !seen.has(u.toLocaleLowerCase("vi")))
  return [...used, ...base]
}

export function loadUnitOptions(client: SupabaseClient, factoryId: string): Promise<string[]> {
  const hit = cache.get(factoryId)
  if (hit) return hit
  const p = fetchAllPaginated<{ unit: string | null }>((from, to) =>
    client.from("inventory_items").select("unit").eq("factory_id", factoryId).order("id").range(from, to),
  )
    .then((rows) => buildUnitOptions(rows.map((r) => r.unit)))
    .catch(() => {
      cache.delete(factoryId)
      return buildUnitOptions([])
    })
  cache.set(factoryId, p)
  return p
}

/** Gọi sau khi tạo vật tư có ĐVT mới để lần mở sau thấy ngay. */
export function invalidateUnitOptions(factoryId: string) {
  cache.delete(factoryId)
}
