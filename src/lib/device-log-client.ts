// C8 — ghi nhật ký thiết bị phía trình duyệt (rule 31 mục C8). Gọi từ dashboard/layout.tsx.
// Mã máy = UUID ngẫu nhiên lưu localStorage (không đọc được ⇒ mã theo phiên). Tối đa 1 lần / 15 phút / tài khoản / máy.

import { authFetch } from "@/lib/auth-fetch"

const DEVICE_KEY = "erp_device_id"
const LAST_KEY = "erp_device_log_at"
const MIN_INTERVAL_MS = 15 * 60 * 1000
let memoryDeviceId: string | null = null
let inFlight = false

function newId(): string {
  try {
    return crypto.randomUUID()
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
  }
}

export function getDeviceId(): string {
  try {
    const cur = localStorage.getItem(DEVICE_KEY)
    if (cur && /^[A-Za-z0-9-]{8,64}$/.test(cur)) return cur
    const id = newId()
    localStorage.setItem(DEVICE_KEY, id)
    return id
  } catch {
    if (!memoryDeviceId) memoryDeviceId = newId()
    return memoryDeviceId
  }
}

/** Ghi nhật ký nếu đã quá 15 phút kể từ lần trước của tài khoản này trên máy này. Lỗi ⇒ bỏ qua lặng. */
export async function logDeviceActivity(userId: string, force = false): Promise<void> {
  if (inFlight || !userId) return
  if (typeof navigator !== "undefined" && navigator.onLine === false) return
  const key = `${LAST_KEY}:${userId}`
  try {
    const last = Number(localStorage.getItem(key) || 0)
    if (!force && last && Date.now() - last < MIN_INTERVAL_MS) return
  } catch {
    /* WebView chặn storage — vẫn gửi */
  }
  inFlight = true
  try {
    const res = await authFetch("/api/device-log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId: getDeviceId() }),
    })
    if (res.ok) {
      try {
        localStorage.setItem(key, String(Date.now()))
      } catch {
        /* bỏ qua */
      }
    }
  } catch {
    /* bỏ qua lặng */
  } finally {
    inFlight = false
  }
}
