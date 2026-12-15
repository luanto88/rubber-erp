// Loader server (service role) cho product_grade_types + factories.prefix — CHỈ server action / API route.
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { loadGradeConfigWith, type GradeConfig } from "@/lib/product-grade"

// Cache ngắn trong tiến trình (2026-12-16): màn quét gọi hàm này nhiều lần cho MỖI kiện (tra kiện, cảnh báo lô dở dang,
// lưu tạm…) ⇒ mỗi lần 2 request. Sửa ở Cài đặt → Quy cách chủng loại có hiệu lực ở màn quét sau tối đa 60 giây.
const TTL_MS = 60_000
const cache = new Map<string, { at: number; value: Promise<GradeConfig> }>()

export function loadGradeConfigServer(factoryId: string | null | undefined): Promise<GradeConfig> {
  if (!factoryId) return loadGradeConfigWith(getSupabaseAdmin(), factoryId)
  const hit = cache.get(factoryId)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value
  const value = loadGradeConfigWith(getSupabaseAdmin(), factoryId)
  cache.set(factoryId, { at: Date.now(), value })
  // Lỗi (không ném, nhưng trả cấu hình mặc định) vẫn giữ 60 s là chấp nhận được; promise bị từ chối thì xoá cache.
  value.catch(() => cache.delete(factoryId))
  return value
}
