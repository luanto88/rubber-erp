// Thay `@/lib/supabase` (anon, trình duyệt) bằng client service role cho script CHỈ ĐỌC (_norms-service-hook.mjs).
import { createClient } from "@supabase/supabase-js"

export const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})
export function setRememberMe() {}
