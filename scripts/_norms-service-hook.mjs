// Hook cho script kiểm định mức: chạy code TRÌNH DUYỆT (reconcile-loader dùng `@/lib/supabase` anon + RLS) bằng client
// SERVICE ROLE. Mọi truy vấn trong loader đều lọc factory_id nên kết quả = kết quả người dùng nhà máy đó thấy.
// Chỉ dùng cho script CHỈ ĐỌC. Kèm _ts-alias-hook.mjs — đăng ký hook này SAU alias hook (hook đăng ký sau chạy trước).
import path from "node:path"
import { pathToFileURL } from "node:url"

const STUB = pathToFileURL(path.join(process.cwd(), "scripts", "_service-supabase.mjs")).href

export async function resolve(specifier, context, next) {
  if (specifier === "@/lib/supabase") return { url: STUB, shortCircuit: true }
  return next(specifier, context)
}
