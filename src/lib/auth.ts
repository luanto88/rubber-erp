import type { Session, User as AuthUser } from "@supabase/supabase-js"
import { supabase } from "@/lib/supabase"

export type AppRole = "admin" | "manager" | "user" | "customer"
export type AppStatus = "pending" | "active" | "disabled"

export type Profile = {
  id: string
  username: string
  auth_email: string
  full_name: string
  factory_id: string | null
  department: string | null
  role: AppRole
  status: AppStatus
  approved_by: string | null
  approved_at: string | null
  disabled_by: string | null
  disabled_at: string | null
  // true khi mật khẩu vừa được reset qua luồng "Quên mật khẩu" — bắt buộc đổi sang mật khẩu tự
  // chọn trước khi vào được dashboard (xem dashboard/layout.tsx + force-change-password/page.tsx)
  must_change_password: boolean
}

export type PermissionCode = string

export type SessionUser = Profile & {
  permissions: PermissionCode[]
}

const AUTH_EMAIL_DOMAIN = "auth.rubber-erp.example.com"
const LEGACY_AUTH_EMAIL_DOMAIN = "auth.rubber-erp.local"
const SESSION_REFRESH_LEEWAY_SECONDS = 300

export function normalizeUsername(value: string) {
  return value.trim().toLowerCase()
}

export function usernameToAuthEmail(username: string) {
  return `${normalizeUsername(username)}@${AUTH_EMAIL_DOMAIN}`
}

export function legacyUsernameToAuthEmail(username: string) {
  return `${normalizeUsername(username)}@${LEGACY_AUTH_EMAIL_DOMAIN}`
}

export function authEmailsForUsername(username: string) {
  const primaryEmail = usernameToAuthEmail(username)
  const legacyEmail = legacyUsernameToAuthEmail(username)
  return primaryEmail === legacyEmail ? [primaryEmail] : [primaryEmail, legacyEmail]
}

type HydrateResult =
  | { session: null; user: null }
  | { session: Session; user: SessionUser }
let sessionInFlight: Promise<Session | null> | null = null
let hydrateInFlight: Promise<HydrateResult> | null = null
let recentHydration: { result: HydrateResult; at: number } | null = null
const HYDRATE_COALESCE_MS = 5_000

export function invalidateHydrationCache() {
  recentHydration = null
}

export function clearLegacySession() {
  recentHydration = null
  // try/catch: trình duyệt trong ứng dụng (Telegram...) có thể chặn localStorage — xem supabase.ts.
  try {
    localStorage.removeItem("erp_user")
    localStorage.removeItem("erp_factory")
    // Draft phiếu kho lưu theo thiết bị, không theo user — dọn khi đăng xuất để tránh tên người
    // dùng cũ (Người lập phiếu) rò rỉ sang tài khoản khác đăng nhập sau trên cùng máy.
    localStorage.removeItem("inventory-issue-draft-v4")
    localStorage.removeItem("inventory-receipt-draft-v5")
    localStorage.removeItem("inventory-transfer-draft-v3")
    // Dọn cache chat Trợ lý AI dùng chung bản cũ & mọi phiên chat tạm khi đăng xuất.
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.removeItem("erp_ai_chat_session_v1")
        window.sessionStorage.removeItem("erp_ai_avatar_kind")
        const aiKeys: string[] = []
        for (let i = 0; i < window.sessionStorage.length; i += 1) {
          const k = window.sessionStorage.key(i)
          if (k && (k.startsWith("erp_ai_chat_session_v2:") || k.startsWith("erp_ai_avatar_kind_v2:"))) {
            aiKeys.push(k)
          }
        }
        for (const k of aiKeys) window.sessionStorage.removeItem(k)
      } catch {
        // sessionStorage bị chặn
      }
    }
  } catch {
    // storage bị chặn — không có gì để dọn
  }
}

export function clearSupabaseBrowserSession() {
  recentHydration = null
  if (typeof window === "undefined") return

  const clearStore = (store: Storage) => {
    const keysToRemove: string[] = []
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i)
      if (!key) continue
      if (key.startsWith("sb-") || key.includes("supabase")) {
        keysToRemove.push(key)
      }
    }
    for (const key of keysToRemove) {
      store.removeItem(key)
    }
  }

  try { clearStore(window.localStorage) } catch { /* storage bị chặn */ }
  try { clearStore(window.sessionStorage) } catch { /* storage bị chặn */ }
}

export function persistLegacySession(user: SessionUser) {
  try {
    localStorage.setItem("erp_user", JSON.stringify(user))
    localStorage.setItem("erp_factory", user.factory_id || "")
  } catch {
    // storage bị chặn (trình duyệt trong ứng dụng) — cache UI không có, phiên Supabase vẫn chạy
  }
}

// Đọc lại bản cache `erp_user` (KHÔNG gọi mạng) — chỉ dùng cho màn quét QR khi mất mạng
// (GĐ-B offline), để mở được trang bằng phiên đã có trên máy. Không phải source of truth.
export function readCachedSessionUser(): SessionUser | null {
  try {
    const raw = localStorage.getItem("erp_user")
    if (!raw) return null
    const user = JSON.parse(raw) as SessionUser
    if (!user?.id || !user.factory_id || user.status !== "active") return null
    return user
  } catch {
    return null
  }
}

export function isBrowserOffline() {
  return typeof navigator !== "undefined" && navigator.onLine === false
}

export async function getAuthSession() {
  // getSession() chờ SDK khởi tạo xong — với phiên cũ đã hết hạn, bước này làm mới token qua Web Lock và
  // có lúc KHÔNG BAO GIỜ trả về (cùng lỗi SDK với refreshSession() ghi ở dưới). Bug thật 2026-11-10: mở link
  // Telegram/email (trình duyệt trong app = tiến trình mới mang phiên cũ) ⇒ màn "Kết nối đang chậm…" treo mãi,
  // F5 mới vào được /login. Bọc timeout: hết giờ ⇒ lỗi có chữ "session" ⇒ layout coi là lỗi phiên, thử lại 1 lần
  // rồi chuyển về /login?next= (điều hướng tạo ngữ cảnh mới ⇒ khoá bị nhả; /login tự đưa về trang đích nếu phiên còn).
  // Gom các lời gọi getSession() đồng thời (DashboardLayout, IsoLayout, IsoShell, authFetch, React Strict Mode)
  // vào cùng 1 Promise duy nhất để tránh tranh chấp Web Locks API (`navigator.locks`) gây kẹt 5-8s ở dev.
  if (!sessionInFlight) {
    sessionInFlight = withTimeout(supabase.auth.getSession(), AUTH_OP_TIMEOUT_MS, "getSession()")
      .then(({ data, error }) => {
        if (error) throw error
        return data.session
      })
      .finally(() => {
        sessionInFlight = null
      })
  }
  return sessionInFlight
}

function isSessionExpiringSoon(session: Session | null) {
  if (!session?.expires_at) return !session
  return session.expires_at - Math.floor(Date.now() / 1000) <= SESSION_REFRESH_LEEWAY_SECONDS
}

export function isAuthSessionError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || "")
  const normalized = message.toLowerCase()
  return (
    normalized.includes("jwt") ||
    normalized.includes("token") ||
    normalized.includes("session") ||
    normalized.includes("refresh") ||
    normalized.includes("auth") ||
    normalized.includes("401") ||
    normalized.includes("403")
  )
}

// Bug thật đã xác nhận 2026-08-07 qua console log + stack trace đầy đủ (không phải suy đoán):
// khi refresh token đã bị Supabase server thu hồi thật sự (AuthSessionMissingError / error_code
// "session_not_found", status 400 — đã verify token?grant_type=refresh_token trả về đúng 400
// này qua tab Network, không phải bị treo ở tầng mạng), lệnh gọi supabase.auth.refreshSession()
// đôi khi KHÔNG BAO GIỜ resolve/reject phía JS dù request HTTP bên dưới đã hoàn tất — đã đối
// chiếu source `@supabase/auth-js` (GoTrueClient.ts _refreshAccessToken/_callRefreshToken,
// dùng `_acquireLock` qua Web Locks API ở locks.ts) nhưng không xác định được chắc chắn nút thắt
// chính xác nằm ở đâu bên trong SDK. Vì đây là code vendor (node_modules), không sửa trực tiếp
// được — giải pháp phòng thủ là bọc timeout cứng ở TẦNG APP để đảm bảo UI luôn thoát khỏi trạng
// thái "Đang xử lý..." trong một khoảng thời gian xác định, bất kể nguyên nhân treo bên trong SDK
// là gì. Timeout không "hủy" được promise gốc (JS không có cơ chế hủy Promise thật), chỉ ngừng
// chờ nó ở phía app — nếu SDK thực sự bị kẹt 1 Web Lock ở nền, lock đó sẽ tự giải phóng khi tab
// được tải lại/điều hướng đi nơi khác (vd sau khi bị đăng xuất và chuyển về /login).
const AUTH_OP_TIMEOUT_MS = 8_000

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label}: hết thời gian chờ sau ${ms}ms — có thể do phiên đăng nhập đã bị thu hồi`))
    }, ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

// Nhiều nơi trong app gọi getFreshAuthSession() độc lập với nhau (interval 60s, focus/visibility
// listener trong dashboard/layout.tsx, các lệnh gọi trực tiếp từ settings.tsx khi đổi PIN/chữ
// ký/mật khẩu...). Nếu 2 lệnh gọi này rơi đúng lúc access token sắp hết hạn, cả 2 có thể cùng
// gọi refreshSession() gần như đồng thời — supabase-js rotate refresh token sau mỗi lần dùng nên
// lệnh chạy sau có thể nhận phải refresh token đã bị lệnh chạy trước "đốt", ra lỗi
// "Invalid Refresh Token: Already Used" dù phiên đăng nhập thực ra vẫn còn hợp lệ. Dùng 1 promise
// dùng chung để mọi lệnh gọi đồng thời "ăn theo" đúng 1 lượt refresh thật duy nhất.
let refreshInFlight: Promise<Session | null> | null = null

async function refreshSessionOnce(): Promise<Session | null> {
  const { data, error } = await withTimeout(
    supabase.auth.refreshSession(),
    AUTH_OP_TIMEOUT_MS,
    "refreshSession()",
  )
  if (error) {
    if (error.name === "AuthSessionMissingError" || (error as { status?: number }).status === 400 || error.message?.includes("Auth session missing")) {
      console.warn(`getFreshAuthSession: refreshSession() — ${error.name}: ${error.message}`)
      return null
    }
    console.error(
      `getFreshAuthSession: refreshSession() thất bại — ${error.name}: ${error.message}` +
        ("status" in error && error.status ? ` (status=${error.status})` : ""),
    )
    return null
  }
  return data.session
}

export async function getFreshAuthSession() {
  const session = await getAuthSession()
  if (session && !isSessionExpiringSoon(session)) return session
  return forceRefreshAuthSession()
}

// Dùng khi ĐÃ BIẾT access token hiện tại bị server từ chối (vd verify-otp trả về "Phiên đăng
// nhập đã hết hạn") dù phía client vẫn tưởng token còn hạn — nghĩa là `session.expires_at` đang
// giữ chưa rơi vào khoảng SESSION_REFRESH_LEEWAY_SECONDS. getFreshAuthSession() bình thường sẽ
// KHÔNG refresh trong trường hợp này (vì isSessionExpiringSoon() vẫn false) nên trả về nguyên
// token cũ đã bị từ chối — bug thật đã xác nhận qua console log (retry gọi lại getAccessToken()
// mà không hề có log lỗi refresh nào, tức getFreshAuthSession() coi token vẫn hợp lệ và trả về y
// nguyên). Gọi thẳng hàm này ở các nhánh "server vừa báo hết hạn" để ép refresh thật, bỏ qua bước
// kiểm tra "còn hạn hay chưa".
export async function forceRefreshAuthSession() {
  if (!refreshInFlight) {
    refreshInFlight = refreshSessionOnce().finally(() => {
      refreshInFlight = null
    })
  }
  return refreshInFlight
}

// signOut() cũng đi qua cùng client Supabase (và có thể cùng Web Lock) như refreshSession() —
// bọc timeout tương tự để không lặp lại đúng kiểu treo vô thời hạn khi phiên đăng nhập đã hỏng.
// Dọn sạch storage cục bộ (clearLegacySession/clearSupabaseBrowserSession) không phụ thuộc mạng
// nên luôn chạy được trong `finally`, đảm bảo hàm này luôn kết thúc trong khoảng SIGN_OUT_TIMEOUT_MS
// dù supabase.auth.signOut() có treo hay không.
//
// Bug 2026-12-28: signOut() giữ khoá phiên và ĐỢI mọi hàm nghe onAuthStateChange chạy xong; hàm nghe nào gọi lại
// getSession()/refreshSession() sẽ chờ đúng khoá đó ⇒ hai bên chờ nhau tới hết giờ. Vì vậy hàm nghe phải trả về ngay
// (xem dashboard/layout.tsx) và dùng isSigningOut() để biết đây là đăng xuất chủ động.
const SIGN_OUT_TIMEOUT_MS = 3_000
let signingOut = 0
export const isSigningOut = () => signingOut > 0

export async function signOutEverywhere() {
  clearLegacySession()
  signingOut++
  try {
    await withTimeout(supabase.auth.signOut(), SIGN_OUT_TIMEOUT_MS, "signOut()")
  } catch (error) {
    console.error(
      `signOutEverywhere: signOut() thất bại hoặc hết thời gian chờ — ${error instanceof Error ? error.message : error}`,
    )
  } finally {
    clearSupabaseBrowserSession()
    signingOut--
  }
}

export async function fetchProfileByAuthId(authUserId: string) {
  const { data, error } = await supabase
    .from("profiles")
    .select(
      "id, username, auth_email, full_name, factory_id, department, role, status, approved_by, approved_at, disabled_by, disabled_at, must_change_password",
    )
    .eq("id", authUserId)
    .single()

  if (error) throw error
  return data as Profile
}

async function fetchRolePermissionCodes(role: AppRole): Promise<string[]> {
  const rolePermissionResult = await supabase
    .from("role_permissions")
    .select("permission_code")
    .eq("role", role)

  if (rolePermissionResult.error) throw rolePermissionResult.error

  const codes = new Set<string>()
  const rolePermissions = Array.isArray(rolePermissionResult.data)
    ? rolePermissionResult.data
    : []

  for (const row of rolePermissions) {
    if (row.permission_code) codes.add(row.permission_code)
  }

  // Fallback: nếu DB chưa có permissions cho role này (chưa seed), dùng ROLE_DEFAULTS
  if (codes.size === 0 && role in ROLE_DEFAULTS) {
    for (const code of ROLE_DEFAULTS[role]) codes.add(code)
  }

  return [...codes].sort()
}

export async function fetchPermissionCodesForUser(userId: string, knownRole?: AppRole) {
  const [directResult, profileResult] = await Promise.all([
    supabase
      .from("user_permissions")
      .select("permission_code")
      .eq("user_id", userId)
      .eq("granted", true),
    knownRole
      ? Promise.resolve({ data: { role: knownRole }, error: null })
      : supabase
          .from("profiles")
          .select("role")
          .eq("id", userId)
          .single(),
  ])

  if (directResult.error) throw directResult.error
  if (profileResult.error) throw profileResult.error

  const codes = new Set<string>()

  for (const row of directResult.data || []) {
    if (row.permission_code) codes.add(row.permission_code)
  }

  if (codes.size > 0) {
    return [...codes].sort()
  }

  return fetchRolePermissionCodes(profileResult.data.role as AppRole)
}

export async function buildSessionUser(authUser: AuthUser) {
  // Chạy song song profile + user_permissions thay vì tuần tự và bỏ query profiles trùng lần 2.
  const [profile, directResult] = await Promise.all([
    fetchProfileByAuthId(authUser.id),
    supabase
      .from("user_permissions")
      .select("permission_code")
      .eq("user_id", authUser.id)
      .eq("granted", true),
  ])
  if (directResult.error) throw directResult.error

  const codes = new Set<string>()
  for (const row of directResult.data || []) {
    if (row.permission_code) codes.add(row.permission_code)
  }
  if (codes.size > 0) {
    return { ...profile, permissions: [...codes].sort() }
  }

  const permissions = await fetchRolePermissionCodes(profile.role)
  return { ...profile, permissions }
}

async function runHydrateActiveSession(): Promise<HydrateResult> {
  const session = await getFreshAuthSession()
  if (!session?.user) {
    clearLegacySession()
    return { session: null, user: null }
  }

  const user = await buildSessionUser(session.user)

  if (user.status !== "active") {
    clearLegacySession()
    return { session, user }
  }

  persistLegacySession(user)
  const result: HydrateResult = { session, user }
  recentHydration = { result, at: Date.now() }
  return result
}

export async function hydrateActiveSession(): Promise<HydrateResult> {
  // Tái dùng kết quả vừa hydrate trong 5s gần nhất (ví dụ DashboardLayout vừa xong thì
  // IsoLayout / InventoryLayout gọi tiếp ngay sau đó) để tránh lặp 3-4 query DB thừa.
  if (
    recentHydration &&
    Date.now() - recentHydration.at < HYDRATE_COALESCE_MS &&
    recentHydration.result.session?.user &&
    recentHydration.result.user?.status === "active" &&
    !isSessionExpiringSoon(recentHydration.result.session)
  ) {
    return recentHydration.result
  }

  if (!hydrateInFlight) {
    hydrateInFlight = runHydrateActiveSession().finally(() => {
      hydrateInFlight = null
    })
  }
  return hydrateInFlight
}

export async function getActiveFactoryId() {
  const session = await getFreshAuthSession()
  if (!session?.user) {
    clearLegacySession()
    return null
  }

  let cachedFactoryId: string | null = null
  try { cachedFactoryId = localStorage.getItem("erp_factory") } catch { cachedFactoryId = null }
  if (cachedFactoryId) return cachedFactoryId

  const user = await buildSessionUser(session.user)
  if (user.status === "active" && user.factory_id) {
    persistLegacySession(user)
    return user.factory_id
  }

  clearLegacySession()
  return null
}

export async function signInWithUsername(username: string, password: string) {
  recentHydration = null
  let lastError: Error | null = null

  for (const authEmail of authEmailsForUsername(username)) {
    const result = await supabase.auth.signInWithPassword({ email: authEmail, password })
    if (!result.error) return result

    lastError = result.error
    const message = result.error.message.toLowerCase()
    const isInvalidCredentialError =
      message.includes("invalid login credentials") ||
      message.includes("email not confirmed") ||
      message.includes("invalid email or password")

    if (!isInvalidCredentialError) {
      return result
    }
  }

  return {
    data: { session: null, user: null },
    error: lastError,
  }
}

export async function signUpWithUsername(input: {
  username: string
  password: string
  fullName: string
  email: string
  department: string
  factoryId: string
}) {
  const response = await fetch("/api/register", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      username: normalizeUsername(input.username),
      password: input.password,
      fullName: input.fullName.trim(),
      email: input.email.trim(),
      department: input.department.trim(),
      factoryId: input.factoryId,
    }),
  })

  const result = await response.json().catch(() => null)

  if (!response.ok) {
    return {
      data: null,
      error: new Error(result?.error || "Khong the dang ky tai khoan"),
    }
  }

  return { data: result, error: null }
}

export function describeAuthError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error || "")
  const lower = message.toLowerCase()
  const status = (error as { status?: number } | null)?.status

  if (
    lower.includes("invalid login credentials") ||
    lower.includes("invalid email or password")
  ) {
    return "Sai tên đăng nhập hoặc mật khẩu"
  }
  if (lower.includes("email not confirmed")) {
    return "Tài khoản chưa được xác thực email. Vui lòng liên hệ admin."
  }
  if (status === 402 || lower.includes("restricted") || lower.includes("quota")) {
    return "Hệ thống đang gặp sự cố hạ tầng (vượt hạn mức dịch vụ). Vui lòng thử lại sau hoặc liên hệ quản trị viên."
  }
  if (status === 429 || lower.includes("rate limit") || lower.includes("too many requests")) {
    return "Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút."
  }
  if (lower.includes("fetch") || lower.includes("network")) {
    return "Không kết nối được máy chủ. Vui lòng kiểm tra mạng và thử lại."
  }
  if (!message) return "Sai tên đăng nhập hoặc mật khẩu"
  return `Không thể đăng nhập: ${message}`
}

export function authBlockReason(user: SessionUser | Profile | null) {
  if (!user) return "missing"
  if (user.status === "pending") return "pending"
  if (user.status === "disabled") return "disabled"
  if (!user.factory_id) return "no_factory"
  return null
}

export function hasPermission(
  user: Pick<SessionUser, "role" | "permissions"> | null | undefined,
  code: string,
) {
  if (!user) return false
  if (user.role === "admin") return true
  return user.permissions.includes(code)
}

export const DEFAULT_PERMISSION_CODES = [
  "dashboard.view",
  "dispatch.view",
  "dispatch.create",
  "dispatch.edit",
  "dispatch.delete",
  "dispatch.import",
  "dispatch.phe_duyet",
  "storage.view",
  "storage.create",
  "storage.edit",
  "storage.delete",
  "storage.latex_f04_approve",
  "inventory.view",
  "inventory.create",
  "inventory.edit",
  "inventory.delete",
  "inventory.post",
  "inventory.cancel",
  "inventory.analytics",
  "inventory.settings",
  "inventory.daily_report",
  // Xem tất cả phiếu nhập / xuất / chuyển (mặc định chỉ "Của tôi") — migration 20261233
  "inventory.view_all",
  "latex.lp152",
  "product.view",
  "product.create",
  "product.edit",
  "product.delete",
  "product.mark_completed",
  "product.predict_view",
  "product.predict_manage",
  "product.confirm_scan",
  "product.approve_shift",
  // Báo cáo lô F11 + Báo cáo sản xuất hằng ngày F12 (migration 20260927). Cố ý KHÔNG có trong
  // ROLE_DEFAULTS.manager/user — chỉ admin, cấp tay cho nhân viên văn phòng qua Cài đặt → Phân quyền.
  // (Phiếu báo thành phẩm F09 KHÔNG cần quyền riêng: ai có product.create/confirm_scan là in được.)
  "product.report_daily",
  "quality.view",
  "quality.create",
  "quality.edit",
  "quality.delete",
  "quality.print",
  "quality.import",
  "quality.phe_duyet",
  "quality.tech_support",
  "export.view",
  "export.create",
  "export.edit",
  "export.delete",
  "export.delete_order",
  "export.quick_add_customer",
  "export.view_own",
  "settings.view",
  "settings.manage_config",
  "settings.master_data",
  "settings.maintenance_config",
  "users.view",
  "users.approve",
  "users.edit_permission",
  "suffixes.quick_add",
  // Bộ quyền ISO sau GĐ2 chuẩn hoá (migration 20261006). Đã BỎ: iso.edit, iso.delete,
  // iso.print, iso.soat_xet (→ iso.xem_xet), iso.signature (tab Chữ ký cá nhân mở cho mọi người),
  // iso.forms.view/edit/delete (sửa/xoá hồ sơ của mình là quyền chủ sở hữu, không cần mã).
  "iso.view",
  "iso.view_library",
  "iso.create",
  "iso.xem_xet",
  "iso.phe_duyet",
  "iso.distribute",
  "iso.forms.create",
  "iso.forms.approve",
  "iso.forms.view_all",
  // Gate nút mở/tải FILE của tài liệu đã hết hiệu lực (migration 20260915). Người chỉ có
  // iso.view vẫn xem được thông tin chi tiết, chỉ không mở được nội dung bản cũ.
  // Cố ý KHÔNG có trong ROLE_DEFAULTS.manager/user — chỉ admin, cấp tay cho từng người.
  "iso.view_het_hieu_luc",
  // Nhóm documents.* đã được seed vào bảng `permissions`/`role_permissions` từ migration
  // 20260522 nhưng bị bỏ quên ở danh sách fallback này — nghĩa là khi DB chưa seed kịp,
  // `ROLE_DEFAULTS` sinh ra bộ quyền KHÔNG có module Văn bản. Bổ sung cho khớp đúng DB thật.
  "documents.view",
  "documents.create",
  "documents.edit",
  "documents.delete",
  "documents.ky_phong_ban",
  "documents.phe_duyet",
  "documents.print",
  "documents.upload_signed",
  "documents.distribute",
  // 4 nhóm dưới đây bị bỏ quên ở danh sách fallback này suốt thời gian dài (cùng loại thiếu
  // sót đã vá cho documents.*). Hệ quả THẬT không nằm ở runtime — mọi tài khoản active đều có
  // `user_permissions` tường minh nên `fetchPermissionCodesForUser` early-return, không chạm
  // `ROLE_DEFAULTS`. Hệ quả nằm ở Cài đặt → Phân quyền: danh sách checkbox thiếu hẳn 4 nhóm,
  // và `handleRoleChange()` ghi đè `permissions` bằng `ROLE_DEFAULTS[role]` ⇒ đổi dropdown Role
  // là bỏ tick sạch 4 nhóm này, `saveUserApproval()` DELETE+INSERT sau đó xoá vĩnh viễn.
  // Danh sách dưới đây khớp đúng bảng `permissions` thật trên DB (đã đối chiếu 2026-09-07).
  "maintenance.view",
  "maintenance.create",
  "maintenance.edit",
  "maintenance.delete",
  "maintenance.approve",
  "maintenance.phe_duyet",
  "maintenance.print",
  "maintenance.export_file",
  // Tra cứu lý lịch thiết bị bằng QR (/tb/<token>) — migration 20261112
  "maintenance.qr_lookup",
  // Xem giá / chi phí trên trang QR thiết bị — migration 20261113
  "maintenance.view_cost",
  // Xem tất cả biên bản (mặc định chỉ "Của tôi") — migration 20261233. KHÔNG đưa vào ROLE_DEFAULTS.
  "maintenance.view_all",
  "output.view",
  "output.create",
  "output.edit",
  "output.delete",
  "output.import",
  "output.tech_support",
  "output.phe_duyet",
  "process.view",
  "process.create",
  "process.edit",
  "process.delete",
  "process.print",
  // warehouse.* có trong bảng `permissions` nhưng KHÔNG có dòng seed nào trong
  // `role_permissions` cho bất kỳ role nào — nên chỉ xuất hiện ở đây (để hiện checkbox), cố ý
  // KHÔNG đưa vào ROLE_DEFAULTS.manager/user bên dưới. Muốn cấp thì cấp tay từng tài khoản.
  "warehouse.view",
  "warehouse.manage",
  "notes.view",
  "notes.create",
  "notes.edit",
  "notes.delete",
  "kpi.view",
  "kpi.assign",
  "kpi.evaluate",
  "kpi.view_all",
  "kpi.manage_config",
  // Đề nghị mua vật tư hàng hóa (migration 20261007)
  "purchase.view",
  "purchase.create",
  "purchase.view_all",
  // Định mức KTKT (migration 20261121)
  "norms.view",
  "norms.manage_config",
  "norms.approve",
  "norms.periodic_entry",
  "norms.report",
  // Chấm công (migration 20261201)
  "attendance.view",
  "attendance.shift_check",
  "attendance.mark",
  "attendance.mark_all",
  "attendance.approve",
  "attendance.manage_config",
  "attendance.close_month", "attendance.audit",
  // Bản đồ lô & Truy xuất EUDR (migration 20261276)
  "map.view",
  "eudr.view",
]

export const ROLE_DEFAULTS: Record<AppRole, string[]> = {
  admin: DEFAULT_PERMISSION_CODES,
  manager: [
    "dashboard.view",
    "dispatch.view",
    "dispatch.create",
    "dispatch.edit",
    "storage.view",
    "storage.create",
    "storage.edit",
    "inventory.view",
    "inventory.create",
    "inventory.edit",
    "inventory.post",
    "inventory.analytics",
    "inventory.settings",
    "product.view",
    "product.create",
    "product.edit",
    "product.mark_completed",
    "product.predict_view",
    "product.predict_manage",
    "product.confirm_scan",
    "product.approve_shift",
    "quality.view",
    "quality.create",
    "quality.edit",
    "quality.print",
    "export.view",
    "export.create",
    "export.edit",
    "settings.view",
    "settings.master_data",
    "settings.maintenance_config",
    "users.view",
    // Khớp role_permissions sau migration 20261006 (đã đối chiếu bằng audit-iso-permissions.mjs)
    "iso.view",
    "iso.view_library",
    "iso.create",
    "iso.xem_xet",
    "iso.phe_duyet",
    "iso.distribute",
    "iso.forms.create",
    "iso.forms.approve",
    "iso.forms.view_all",
    // Khớp đúng role_permissions trên DB: manager có đủ trừ documents.delete
    "documents.view",
    "documents.create",
    "documents.edit",
    "documents.ky_phong_ban",
    "documents.phe_duyet",
    "documents.print",
    "documents.upload_signed",
    "documents.distribute",
    // Khớp đúng role_permissions trên DB (đối chiếu 2026-09-07): manager có maintenance trừ
    // delete/phe_duyet, output trừ delete, process trừ delete. warehouse.* không có dòng seed
    // nào cho bất kỳ role nào nên cố ý KHÔNG liệt kê ở đây.
    "maintenance.view",
    "maintenance.create",
    "maintenance.edit",
    "maintenance.approve",
    "maintenance.print",
    "maintenance.export_file",
  // Tra cứu lý lịch thiết bị bằng QR (/tb/<token>) — migration 20261112
  "maintenance.qr_lookup",
  // Xem giá / chi phí trên trang QR thiết bị — migration 20261113
  "maintenance.view_cost",
    "output.view",
    "output.create",
    "output.edit",
    "output.import",
    "process.view",
    "process.create",
    "process.edit",
    "process.print",
    "notes.view",
    "notes.create",
    "notes.edit",
    "notes.delete",
    "kpi.view",
    "kpi.assign",
    "kpi.evaluate",
    "kpi.view_all",
    "purchase.view",
    "purchase.create",
    "attendance.view",
  ],
  user: [
    "dashboard.view",
    "dispatch.view",
    "storage.view",
    "inventory.view",
    "inventory.analytics",
    "product.view",
    "product.confirm_scan",
    "quality.view",
    "export.view",
    "iso.view",
    "iso.view_library",
    "iso.forms.create",
    // Khớp đúng role_permissions trên DB: role `user` chỉ được xem văn bản
    "documents.view",
    // Khớp đúng role_permissions trên DB (đối chiếu 2026-09-07): user chỉ có 3 mã maintenance
    // và output.view; process.* và warehouse.* không có dòng seed nào cho role này.
    "maintenance.view",
    "maintenance.create",
    "maintenance.print",
    "output.view",
    "notes.view",
    "notes.create",
    "notes.edit",
    "notes.delete",
    "kpi.view",
    "purchase.view",
    "purchase.create",
    "attendance.view",
  ],
  customer: ["export.view_own"],
}

export type AuthHydration = {
  session: Session | null
  user: SessionUser | Profile | null
}
