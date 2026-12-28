"use client"

import Image from "next/image"
import { useCallback, useEffect, useRef, useState } from "react"
import type { AuthChangeEvent, Session } from "@supabase/supabase-js"
import { usePathname, useRouter } from "next/navigation"
import {
  Activity,
  ArrowLeft,
  CalendarCheck,
  BarChart3,
  Bell,
  BellOff,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Factory,
  FileOutput,
  FileText,
  Home,
  LogOut,
  MonitorSmartphone,
  Map,
  Menu,
  NotebookPen,
  Package,
  Scale,
  Settings,
  Shield,
  ShoppingCart,
  Target,
  Truck,
  Warehouse,
  Wrench,
  X,
} from "lucide-react"
import { supabase } from "@/lib/supabase"
import {
  authBlockReason,
  getFreshAuthSession,
  hasPermission,
  hydrateActiveSession,
  isAuthSessionError,
  isBrowserOffline,
  readCachedSessionUser,
  isSigningOut,
  signOutEverywhere,
  type AppRole,
  type SessionUser,
} from "@/lib/auth"
import { getModuleTasks, type ModuleTaskSummary } from "./_components/module-tasks"
import { logoutWithConfirmQueueCheck } from "@/lib/confirm-logout"
import { logDeviceActivity } from "@/lib/device-log-client"
import { MyDevicesModal } from "./_components/my-devices-modal"
import { DocAiAssistant, canUserUseErpAiAssistant } from "./_components/doc-ai-assistant"
import {
  broadcastCustomerPortalLangChange,
  getStoredCustomerPortalLang,
  onCustomerPortalLangChange,
  tCustomerPortal,
  translateNavLabel,
  type CustomerPortalLang,
} from "@/lib/customer-portal-i18n"
import { CustomerPortalLangToggle } from "./customer-portal/_components/lang-toggle"
import {
  LAUNCHER_UI,
  getStoredLauncherLang,
  onLauncherLangChange,
  setStoredLauncherLang,
  type LauncherLang,
} from "@/lib/launcher-i18n"
import { authFetch } from "@/lib/auth-fetch"
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  NOTIFICATION_SETTINGS_EVENT,
  hasAnyNotificationMuted,
  isNotificationChannelMuted,
  normalizeNotificationSettings,
  resolveNotificationModuleFromPath,
  resolveNotificationModuleFromRow,
  summarizeMutedNotificationState,
  type NotificationMuteSettings,
} from "@/lib/notification-settings"

interface AppNotification {
  id: string
  title: string
  body: string | null
  link: string | null
  doc_type?: string | null
  is_read: boolean
  created_at: string
}

// Bảng cần nghe realtime để tính lại "Việc cần làm" của từng module — chỉ khai báo cho các
// module mà getModuleTasks() thực sự hỗ trợ (xem module-tasks.ts). Module ngoài map này không
// subscribe gì cả, giữ nguyên hành vi cũ. Mọi bảng ở đây bắt buộc phải có cột `factory_id`
// (dùng làm filter) — thêm bảng mới phải kiểm tra điều đó trước.
const MODULE_TASK_TABLES: Record<string, string[]> = {
  "/dashboard/documents": ["van_ban_documents"],
  "/dashboard/iso": ["iso_documents", "iso_form_instances"],
  "/dashboard/maintenance": ["maintenance_records", "nguoi_ky"],
  "/dashboard/quality": ["qc_results"],
  "/dashboard/quality-analytics": ["qc_results"],
  "/dashboard/export": ["export_orders"],
  "/dashboard/inventory": ["inventory_documents"],
  "/dashboard/purchase": ["purchase_requests", "nguoi_ky"],
}

type NavLeaf = {
  key: string
  label: string
  icon: typeof Home
  permission?: string
  // Ẩn mục này hẳn với các role liệt kê, kể cả khi không cần permission (vd "Dashboard"
  // nội bộ không phù hợp cho role="customer" — họ chỉ được thấy "Đơn hàng của tôi").
  hiddenForRoles?: AppRole[]
  // Chỉ hiện mục này cho đúng các role liệt kê — dùng cho mục dành riêng cho customer
  // ("Đơn hàng của tôi"), vì `hasPermission()` cho admin bypass mọi permission check nên
  // chỉ dùng `permission` không đủ để ẩn khỏi admin/manager/user.
  onlyForRoles?: AppRole[]
}

type NavGroup = {
  key: string
  label: string
  icon: typeof Home
  children: NavLeaf[]
}

type NavItem = NavLeaf | NavGroup

function isNavGroup(item: NavItem): item is NavGroup {
  return "children" in item
}

const NAV: NavItem[] = [
  { key: "/dashboard", label: "Dashboard", icon: Home, permission: "dashboard.view", hiddenForRoles: ["customer"] },
  {
    key: "/dashboard/customer-portal",
    label: "Đơn hàng của tôi",
    icon: FileOutput,
    permission: "export.view_own",
    onlyForRoles: ["customer"],
  },
  { key: "/dashboard/notes", label: "Ghi chú nhanh", icon: NotebookPen, permission: "notes.view" },
  { key: "/dashboard/kpi", label: "Công việc & KPI", icon: Target, permission: "kpi.view" },
  { key: "/dashboard/map", label: "Bản đồ lô", icon: Map, permission: "map.view", hiddenForRoles: ["customer"] },
  { key: "/dashboard/eudr", label: "EUDR / Truy xuất", icon: Shield, permission: "eudr.view", hiddenForRoles: ["customer"] },
  {
    key: "production",
    label: "Quản lý sản xuất",
    icon: Factory,
    children: [
      { key: "/dashboard/dispatch", label: "Điều xe", icon: Truck, permission: "dispatch.view" },
      { key: "/dashboard/output", label: "Sản lượng", icon: BarChart3, permission: "output.view" },
      {
        key: "/dashboard/storage",
        label: "Kho nguyên liệu",
        icon: Warehouse,
        permission: "storage.view",
      },
      {
        key: "/dashboard/inventory",
        label: "Quản lý kho",
        icon: Warehouse,
        permission: "inventory.view",
      },
      { key: "/dashboard/product", label: "Thành phẩm", icon: Package, permission: "product.view" },
      { key: "/dashboard/warehouse", label: "Kho thành phẩm", icon: Warehouse, permission: "warehouse.view" },
      {
        key: "/dashboard/quality",
        label: "Chất lượng",
        icon: ClipboardCheck,
        permission: "quality.view",
      },
      { key: "/dashboard/export", label: "Xuất hàng", icon: FileOutput, permission: "export.view" },
      { key: "/dashboard/maintenance", label: "Bảo trì", icon: Wrench, permission: "maintenance.view" },
      { key: "/dashboard/purchase", label: "Đề nghị mua vật tư", icon: ShoppingCart, permission: "purchase.view" },
      { key: "/dashboard/process", label: "Kiểm soát quá trình", icon: Activity, permission: "process.view" },
      { key: "/dashboard/norms", label: "Định mức KTKT", icon: Scale, permission: "norms.view" },
      { key: "/dashboard/attendance", label: "Chấm công", icon: CalendarCheck, permission: "attendance.view" },
    ],
  },
  {
    key: "iso-vanban",
    label: "ISO & Văn bản",
    icon: FileText,
    children: [
      { key: "/dashboard/iso", label: "Quản lý ISO", icon: FileText, permission: "iso.view" },
      { key: "/dashboard/documents", label: "Văn bản nội bộ", icon: FileOutput, permission: "documents.view" },
    ],
  },
  // GĐ2 chuẩn hoá quyền ISO (2026-10-02): trang Cài đặt luôn có tab "ISO & Văn bản" (Chữ ký cá
  // nhân + PIN) cho mọi người đã đăng nhập, nên menu không còn gate theo `settings.view`. Các tab
  // quản trị bên trong vẫn tự ẩn theo quyền riêng.
  { key: "/dashboard/settings", label: "Cài đặt", icon: Settings, hiddenForRoles: ["customer"] },
]

/** Đích điều hướng khi xác định CHẮC CHẮN người dùng chưa đăng nhập. */
function resolveUnauthenticatedRedirect(): string {
  if (typeof window === "undefined") return "/login"
  // 2026-10-13: tài liệu ISO KHÔNG còn công khai qua QR — mọi route dashboard (kể cả QR đã in
  // và link Telegram/email) đều sang /login rồi quay đúng lại sau khi đăng nhập. Giữ cả query.
  const path = window.location.pathname + window.location.search
  return `/login?next=${encodeURIComponent(path)}`
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const isPublicStorageLookup = pathname.startsWith("/dashboard/storage/")
  const [user, setUser] = useState<SessionUser | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({ production: true })
  const [loading, setLoading] = useState(true)
  // Tách rõ "đang tải" (loading) khỏi kết luận xác thực THẬT — chỉ redirect về /login khi có
  // kết quả xác nhận rõ ràng ("unauthenticated"), không redirect chỉ vì bootstrap hết giờ chờ
  // trong lúc mạng mobile chậm (xem effect fallback bên dưới + hàm syncSession).
  const [authResolved, setAuthResolved] = useState<"pending" | "authenticated" | "unauthenticated">("pending")
  // Chỉ dùng để hiện gợi ý "Tải lại trang" khi mạng thực sự quá chậm/đứng — không kích hoạt
  // bất kỳ redirect/đăng xuất nào, thuần là lối thoát thủ công cho người dùng.
  const [slowNetwork, setSlowNetwork] = useState(false)
  const [userDropdownOpen, setUserDropdownOpen] = useState(false)
  const [myDevicesOpen, setMyDevicesOpen] = useState(false)
  const isLoggingOutRef = useRef(false)
  const userDropdownRef = useRef<HTMLDivElement>(null)

  // Notifications
  const [notifications, setNotifications] = useState<AppNotification[]>([])
  const [notifOpen, setNotifOpen] = useState(false)
  const [notifSettings, setNotifSettings] = useState<NotificationMuteSettings>(DEFAULT_NOTIFICATION_SETTINGS)
  const notifRef = useRef<HTMLDivElement>(null)

  const bellMutedGlobally = isNotificationChannelMuted(notifSettings, null, "bell")
  const currentRouteModule = resolveNotificationModuleFromPath(pathname)
  const bellMutedForCurrentModule = isNotificationChannelMuted(notifSettings, currentRouteModule, "bell")
  const visibleNotifications = bellMutedGlobally
    ? []
    : notifications.filter((n) => !isNotificationChannelMuted(notifSettings, resolveNotificationModuleFromRow(n), "bell"))
  const unreadCount = visibleNotifications.filter((n) => !n.is_read).length
  const canManageNotifSettings = !!user && (user.role === "admin" || hasPermission(user, "settings.manage_config"))
  const anyNotifMuted = hasAnyNotificationMuted(notifSettings)

  // Việc cần làm theo module hiện tại (live-computed theo route, xem module-tasks.ts) —
  // độc lập với bảng notifications, không cần migration.
  const [moduleTasks, setModuleTasks] = useState<ModuleTaskSummary | null>(null)
  const moduleRoutePrefix = pathname.split("/").slice(0, 3).join("/") // "/dashboard/xxx"

  // Song ngữ khung dashboard (sidebar/header/thông báo) — CHỈ áp dụng cho role="customer"
  // (dùng chung key lưu trữ với Customer Portal để đồng bộ lựa chọn ngôn ngữ giữa 2 nơi).
  // Nhân viên nội bộ luôn thấy tiếng Việt như trước, không bị ảnh hưởng gì.
  const isCustomer = user?.role === "customer"
  const hideSidebar = !isCustomer && !hasPermission(user, "dashboard.view")
  const [customerLang, setCustomerLang] = useState<CustomerPortalLang>("en")
  const chromeLang: CustomerPortalLang = isCustomer ? customerLang : "vi"
  const tc = (key: Parameters<typeof tCustomerPortal>[1]) => tCustomerPortal(chromeLang, key)
  const navLabel = (label: string) => translateNavLabel(label, chromeLang)

  const [launcherLangState, setLauncherLangState] = useState<{ uid: string; lang: LauncherLang } | null>(null)
  useEffect(() => {
    const uid = user?.id || ""
    const unsub = onLauncherLangChange((l) => setLauncherLangState({ uid, lang: l }))
    let alive = true
    void Promise.resolve().then(() => {
      if (!alive) return
      setLauncherLangState({ uid, lang: getStoredLauncherLang(uid) })
    })
    return () => {
      alive = false
      unsub()
    }
  }, [user?.id])
  const launcherLang: LauncherLang =
    launcherLangState && launcherLangState.uid === (user?.id || "") ? launcherLangState.lang : "vi"
  const switchLauncherLang = (next: LauncherLang) => {
    setLauncherLangState({ uid: user?.id || "", lang: next })
    setStoredLauncherLang(next, user?.id)
  }

  useEffect(() => {
    setCustomerLang(getStoredCustomerPortalLang())
    return onCustomerPortalLangChange(setCustomerLang)
  }, [])

  useEffect(() => {
    if (isPublicStorageLookup) {
      setLoading(false)
      return
    }

    let alive = true
    let syncing = false
    let lastSyncTime = 0
    let bootstrapDone = false
    // Màn quét QR khi MẤT MẠNG (GĐ-B offline): chạy bằng phiên cache `erp_user`, không kết luận
    // "chưa đăng nhập", không redirect, không xoá gì. Có mạng lại ⇒ full hydration như rule 09.
    // Mọi trang khác giữ nguyên hành vi cũ.
    const isConfirmRoute = () => window.location.pathname.startsWith("/dashboard/product/confirm")
    const holdForOffline = () => isConfirmRoute() && isBrowserOffline()
    let sessionSettled = false

    /**
     * fullHydration=true  → fetch profile + permissions (bootstrap / SIGNED_IN)
     * fullHydration=false → chỉ kiểm tra session token còn hợp lệ (interval / focus)
     *
     * Interval/focus dùng lightweight để tránh 4-5 DB query mỗi 60s.
     * Lỗi DB trong DB query có thể match isAuthSessionError và xóa user nhầm.
     *
     * runSyncOnce tách khỏi syncSession để hỗ trợ thử lại 1 lần khi gặp lỗi auth — trên mobile,
     * tab hay bị hệ điều hành tạm dừng rồi resume đúng lúc access token cần refresh, và nhiều
     * nguồn refresh (interval, focus-listener, autoRefreshToken nền của SDK) có thể đụng độ
     * thoáng qua. Thử lại trước khi kết luận "unauthenticated" giúp tránh đăng xuất oan.
     */
    const runSyncOnce = async (redirectBase: string, fullHydrationArg: boolean, isRetry = false): Promise<void> => {
      // Bootstrap chưa nạp được user (lỗi mạng / treo) ⇒ lượt interval/focus phải hydrate ĐẦY ĐỦ, nếu không
      // bản nhẹ chỉ đặt "authenticated" mà user vẫn null ⇒ spinner quay mãi, mất cả nút "Tải lại trang".
      const fullHydration = fullHydrationArg || !sessionSettled
      try {
        if (!fullHydration) {
          // Lightweight: chỉ verify token còn sống, không gọi DB
          const session = await getFreshAuthSession()
          if (!session?.user) {
            if (holdForOffline()) return
            if (alive) {
              setAuthResolved("unauthenticated")
              setUser(null)
              window.location.replace(redirectBase)
            }
            return
          }
          if (alive) setAuthResolved("authenticated")
          return
        }

        // Full hydration: fetch profile + permissions
        const { session, user: sessionUser } = await hydrateActiveSession()
        if (!session?.user) {
          if (holdForOffline()) return
          if (alive) {
            setAuthResolved("unauthenticated")
            setUser(null)
            window.location.replace(redirectBase)
          }
          return
        }

        const blocked = authBlockReason(sessionUser)
        if (!sessionUser || blocked) {
          await signOutEverywhere()
          if (alive) {
            setAuthResolved("unauthenticated")
            window.location.replace(`/login${blocked ? `?reason=${blocked}` : ""}`)
          }
          return
        }

        if (alive) {
          sessionSettled = true
          setUser(sessionUser)
          setAuthResolved("authenticated")
        }
      } catch (error) {
        console.error("dashboard session sync failed", error)
        if (!isAuthSessionError(error)) {
          // Lỗi mạng tạm thời, không phải lỗi xác thực — giữ nguyên trạng thái "pending",
          // KHÔNG kết luận gì và KHÔNG đăng xuất. Lần sync kế tiếp (interval/focus) sẽ tự thử lại.
          return
        }
        // Lỗi xác thực thật — nhưng rất có thể chỉ là race thoáng qua giữa nhiều nguồn refresh
        // token cùng lúc. Thử lại đúng 1 lần trước khi kết luận hẳn "unauthenticated".
        if (holdForOffline()) return
        if (!isRetry) {
          await new Promise((resolve) => setTimeout(resolve, 800))
          if (alive) await runSyncOnce(redirectBase, fullHydration, true)
          return
        }
        if (alive) {
          setAuthResolved("unauthenticated")
          setUser(null)
          window.location.replace(redirectBase)
        }
      }
    }

    const syncSession = async (redirectBase = "/login", fullHydration = true) => {
      if (syncing) return
      syncing = true
      try {
        await runSyncOnce(redirectBase, fullHydration)
      } finally {
        syncing = false
      }
    }

    const applyCachedUserForConfirm = () => {
      const cached = readCachedSessionUser()
      if (!cached || !alive) return false
      sessionSettled = true
      setUser(cached)
      setAuthResolved("authenticated")
      return true
    }

    const bootstrap = async () => {
      if (holdForOffline() && applyCachedUserForConfirm()) {
        bootstrapDone = true
        setLoading(false)
        return
      }
      try {
        // Timeout 20s: nếu hydrateActiveSession treo do mạng mobile chậm, vẫn hạ `loading` để
        // tránh spinner-blocking-DOM, NHƯNG không kết luận gì về xác thực — `authResolved` vẫn
        // "pending" nên UI tiếp tục hiện spinner (không phải dashboard, không redirect) cho tới
        // khi syncSession thật sự resolve. Điều này khác bản cũ: bản cũ để timeout tự suy ra
        // "không có user" rồi redirect về /login dù session có thể vẫn hợp lệ, chỉ là chậm.
        await Promise.race([
          syncSession(resolveUnauthenticatedRedirect(), true),
          new Promise<void>((resolve) => setTimeout(resolve, 20_000)),
        ])
        // Mạng chập chờn (onLine vẫn true) quá 20s trên màn quét ⇒ dùng phiên cache thay vì spinner.
        if (!sessionSettled && isConfirmRoute()) applyCachedUserForConfirm()
      } finally {
        bootstrapDone = true
        if (alive) setLoading(false)
      }
    }

    // Màn quét: có mạng lại ⇒ đồng bộ phiên đầy đủ (rule 09); phiên thật hết hạn thì về /login như cũ.
    const handleOnline = () => {
      if (isConfirmRoute()) void syncSession(resolveUnauthenticatedRedirect(), true)
    }
    window.addEventListener("online", handleOnline)

    void bootstrap()

    // Gợi ý "Tải lại trang" khi mạng thực sự quá chậm/đứng — thuần UX, không redirect/đăng xuất.
    const slowNetworkTimer = window.setTimeout(() => {
      if (alive) setSlowNetwork(true)
    }, 15_000)

    const handleAuthEvent = async (event: AuthChangeEvent, session: Session | null) => {
      // Chỉ xử lý SIGNED_IN / SIGNED_OUT — bỏ qua TOKEN_REFRESHED để tránh vòng lặp
      if (event === "SIGNED_OUT" || !session?.user) {
        // Bỏ qua nếu đang logout thủ công — handleLogout sẽ navigate
        if (isLoggingOutRef.current) return
        if (holdForOffline()) return
        // Supabase có thể fire SIGNED_OUT khi network blip xảy ra lúc auto-refresh, hoặc khi
        // mobile OS vừa resume tab sau thời gian dài ở nền. Thử lấy lại session, đợi ngắn rồi
        // thử thêm 1 lần nữa trước khi kết luận thật sự đã đăng xuất.
        let recovered = false
        for (let attempt = 0; attempt < 2 && !recovered; attempt++) {
          try {
            const result = await getFreshAuthSession()
            if (result?.user) recovered = true
          } catch {
            // chưa recover được ở lượt này
          }
          if (!recovered && attempt === 0) await new Promise((resolve) => setTimeout(resolve, 800))
        }
        if (recovered) {
          if (alive) setAuthResolved("authenticated")
          return
        }
        if (alive) {
          setAuthResolved("unauthenticated")
          setUser(null)
          window.location.replace(resolveUnauthenticatedRedirect())
        }
        return
      }
      if (event === "SIGNED_IN") {
        // Bỏ qua nếu bootstrap đã hoàn thành — tránh double full hydration
        if (!bootstrapDone) {
          await syncSession(resolveUnauthenticatedRedirect(), true)
        }
      }
    }

    // Supabase giữ khoá phiên và ĐỢI hàm nghe này xong mới nhả: xử lý (có gọi getSession/refresh) phải chạy SAU khi hàm
    // nghe đã trả về, nếu không đăng xuất treo tới hết giờ. Đăng xuất chủ động ⇒ nơi gọi tự chuyển trang, bỏ qua ở đây.
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (isSigningOut() && !session) return
      window.setTimeout(() => {
        if (alive) void handleAuthEvent(event, session)
      }, 0)
    })

    // Interval: lightweight — chỉ verify token, không fetch DB
    const intervalId = window.setInterval(() => {
      if (holdForOffline()) return
      void syncSession(resolveUnauthenticatedRedirect(), false)
    }, 60_000)

    const handleVisibilityOrFocus = () => {
      const now = Date.now()
      if (document.visibilityState === "visible" && now - lastSyncTime > 30_000) {
        if (holdForOffline()) return
        lastSyncTime = now
        void syncSession(resolveUnauthenticatedRedirect(), false)
      }
    }

    window.addEventListener("focus", handleVisibilityOrFocus)
    document.addEventListener("visibilitychange", handleVisibilityOrFocus)

    return () => {
      alive = false
      subscription.unsubscribe()
      window.clearInterval(intervalId)
      window.clearTimeout(slowNetworkTimer)
      window.removeEventListener("online", handleOnline)
      window.removeEventListener("focus", handleVisibilityOrFocus)
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus)
    }
  }, [isPublicStorageLookup])

  // Load notification mute config for current factory (and react immediately to toggles in Settings)
  useEffect(() => {
    if (isPublicStorageLookup) return
    if (!user?.id || !user?.factory_id) return
    let alive = true
    const loadNotifSettings = async () => {
      try {
        const res = await authFetch("/api/settings/notification-config")
        if (!res.ok) return
        const json = (await res.json()) as { settings?: unknown }
        if (alive && json.settings) {
          setNotifSettings(normalizeNotificationSettings(json.settings))
        }
      } catch {
        // fail-open: giữ mặc định bật tất cả
      }
    }
    void loadNotifSettings()
    const onSettingsChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<NotificationMuteSettings>).detail
      if (detail) setNotifSettings(normalizeNotificationSettings(detail))
    }
    const onFocus = () => { void loadNotifSettings() }
    window.addEventListener(NOTIFICATION_SETTINGS_EVENT, onSettingsChanged)
    window.addEventListener("focus", onFocus)
    return () => {
      alive = false
      window.removeEventListener(NOTIFICATION_SETTINGS_EVENT, onSettingsChanged)
      window.removeEventListener("focus", onFocus)
    }
  }, [isPublicStorageLookup, user?.id, user?.factory_id])

  // Load notifications when user is available
  useEffect(() => {
    if (isPublicStorageLookup) return
    if (!user?.id || !user?.factory_id) return
    const load = async () => {
      const { data } = await supabase
        .from("notifications")
        .select("id, title, body, link, doc_type, is_read, created_at")
        .eq("factory_id", user.factory_id as string)
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(15)
      setNotifications((data ?? []) as AppNotification[])
    }
    void load()
  }, [isPublicStorageLookup, user?.id, user?.factory_id])

  // Realtime: append new notifications live
  useEffect(() => {
    if (isPublicStorageLookup) return
    if (!user?.id) return
    const channel = supabase
      .channel(`notif-${user.id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${user.id}` },
        (payload) => {
          setNotifications((prev) => [payload.new as AppNotification, ...prev].slice(0, 15))
        },
      )
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [isPublicStorageLookup, user?.id])

  // Việc cần làm theo module hiện tại — chỉ tính lại khi đổi MODULE (không phải mỗi lần
  // đổi sub-tab trong cùng module), dùng moduleRoutePrefix làm dependency.
  const refreshModuleTasks = useCallback(async () => {
    if (isPublicStorageLookup) return
    if (!user?.id || !user?.factory_id) { setModuleTasks(null); return }
    if (bellMutedForCurrentModule) { setModuleTasks(null); return }
    try {
      const summary = await getModuleTasks(pathname, user.factory_id as string, user)
      setModuleTasks(summary)
    } catch {
      setModuleTasks(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPublicStorageLookup, user?.id, user?.factory_id, pathname, bellMutedForCurrentModule])

  useEffect(() => {
    void refreshModuleTasks()
    // Cố ý KHÔNG phụ thuộc `refreshModuleTasks` (identity đổi theo `pathname` đầy đủ) — chỉ
    // recompute khi đổi MODULE hoặc khi cấu hình tắt chuông thay đổi, giữ đúng chủ đích ban đầu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPublicStorageLookup, user?.id, user?.factory_id, moduleRoutePrefix, bellMutedForCurrentModule])

  // Realtime: dữ liệu nghiệp vụ đổi (ký/duyệt/trả về...) thì tính lại "Việc cần làm" ngay,
  // không để chuông giữ số cũ cho tới lần đổi module kế tiếp. Mirror pattern đã dùng ở
  // documents-shell.tsx (badge tab "Việc của tôi").
  useEffect(() => {
    if (isPublicStorageLookup) return
    if (!user?.id || !user?.factory_id) return
    const tables = MODULE_TASK_TABLES[moduleRoutePrefix]
    if (!tables?.length) return
    const fid = user.factory_id as string
    let timer: ReturnType<typeof setTimeout> | null = null
    const bump = () => {
      if (timer) clearTimeout(timer)
      // Gộp nhiều thay đổi liên tiếp (ký hàng loạt) thành 1 lần tính lại.
      timer = setTimeout(() => { void refreshModuleTasks() }, 800)
    }
    // Tên channel phải KHÁC channel của documents-shell.tsx (cùng bảng van_ban_documents) —
    // trùng tên sẽ khiến 1 trong 2 nơi không nhận được sự kiện.
    let channel = supabase.channel(`module-tasks-${user.id}-${moduleRoutePrefix}`)
    for (const table of tables) {
      channel = channel.on(
        "postgres_changes",
        { event: "*", schema: "public", table, filter: `factory_id=eq.${fid}` },
        bump,
      )
    }
    channel.subscribe()
    return () => {
      if (timer) clearTimeout(timer)
      void supabase.removeChannel(channel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPublicStorageLookup, user?.id, user?.factory_id, moduleRoutePrefix])

  // KPI — "sinh lười" instance công việc định kỳ hôm nay (kpi_task_templates). Gọi 1 lần/phiên/
  // ngày, không cần Vercel Cron thật — RPC tự idempotent nên gọi lặp không tạo trùng, cờ
  // sessionStorage chỉ để đỡ tốn round-trip. Lỗi bỏ qua êm, không được làm chậm/gãy bootstrap
  // chính. Xem .claude/rules/27-kpi-module.md mục "Việc định kỳ theo nhóm".
  useEffect(() => {
    if (isPublicStorageLookup) return
    if (!user?.id || !user?.factory_id) return
    const todayIso = new Date().toISOString().slice(0, 10)
    const flagKey = `kpi_ensured_${user.factory_id}_${todayIso}`
    try {
      if (sessionStorage.getItem(flagKey)) return
      sessionStorage.setItem(flagKey, "1")
    } catch {
      // storage bị chặn (trình duyệt trong ứng dụng) — RPC tự idempotent, gọi lại cũng không sao
    }
    void import("@/lib/kpi-templates")
      .then(({ ensureTodayKpiTaskInstances }) => ensureTodayKpiTaskInstances(user.factory_id as string))
      .catch(() => {})
  }, [isPublicStorageLookup, user?.id, user?.factory_id])

  // count > 0 ở module hiện tại → có đầu việc theo module (ẩn nếu chuông module này đang bị tắt)
  const hasModuleTasks = !bellMutedForCurrentModule && !!moduleTasks && moduleTasks.items.some((i) => i.count > 0)

  const goToNotification = (link: string | null) => {
    setNotifOpen(false)
    if (!link) return
    let target = link
    try {
      if (target.startsWith("http://") || target.startsWith("https://")) {
        const url = new URL(target)
        target = `${url.pathname}${url.search}${url.hash}`
      }
    } catch { /* use raw link */ }
    router.push(target)
  }

  const visibleNav: NavItem[] = NAV.flatMap((item) => {
    if (isNavGroup(item)) {
      const children = item.children.filter((child) => hasPermission(user, child.permission || ""))
      return children.length ? [{ ...item, children }] : []
    }

    if (item.hiddenForRoles?.includes(user?.role as AppRole)) return []
    if (item.onlyForRoles && !item.onlyForRoles.includes(user?.role as AppRole)) return []
    if (item.permission && !hasPermission(user, item.permission)) return []
    return [item]
  })

  const handleLogout = async () => {
    // Kiện quét khi mất mạng còn trên máy ⇒ helper tự hỏi trước khi xoá (dùng chung với màn quét QR).
    await logoutWithConfirmQueueCheck(user, () => {
      isLoggingOutRef.current = true
    })
  }

  useEffect(() => {
    if (isPublicStorageLookup) return
    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      if (userDropdownRef.current && !userDropdownRef.current.contains(e.target as Node)) {
        setUserDropdownOpen(false)
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false)
      }
    }
    document.addEventListener("mousedown", handleClickOutside)
    document.addEventListener("touchstart", handleClickOutside)
    return () => {
      document.removeEventListener("mousedown", handleClickOutside)
      document.removeEventListener("touchstart", handleClickOutside)
    }
  }, [isPublicStorageLookup])

  // Chỉ redirect về /login khi có KẾT QUẢ XÁC NHẬN THẬT là chưa đăng nhập ("unauthenticated") —
  // không redirect chỉ vì bootstrap hết giờ chờ trong lúc mạng mobile chậm. syncSession() đã tự
  // gọi window.location.replace() ngay khi nó set "unauthenticated" (xem useEffect ở trên); effect
  // này chỉ là lớp phòng vệ bổ sung, không phải nguồn suy luận chính.
  useEffect(() => {
    if (isPublicStorageLookup) return
    if (authResolved === "unauthenticated") {
      window.location.replace(resolveUnauthenticatedRedirect())
    }
  }, [isPublicStorageLookup, authResolved, pathname])

  // Tài khoản role="customer" chỉ được dùng "Đơn hàng của tôi" — đây chỉ là UX điều hướng,
  // KHÔNG phải lớp bảo vệ chính. Bảo mật thật nằm ở RESTRICTIVE RLS + API route tự verify
  // quyền (xem supabase/migrations/20260708_customer_portal_export_grants.sql).
  useEffect(() => {
    if (isPublicStorageLookup) return
    if (loading || !user) return
    if (user.role === "customer" && !pathname.startsWith("/dashboard/customer-portal")) {
      router.replace("/dashboard/customer-portal")
    }
  }, [isPublicStorageLookup, loading, user, pathname, router])

  // Tài khoản vừa đăng nhập bằng mật khẩu tạm (do luồng "Quên mật khẩu" sinh ra) bị ép sang
  // trang đổi mật khẩu bắt buộc trước khi dùng bất kỳ trang nào khác — mirror đúng pattern gate
  // của role="customer" ở trên. Không cần permission gì, chỉ cần đăng nhập hợp lệ.
  useEffect(() => {
    if (isPublicStorageLookup) return
    if (loading || !user) return
    if (user.must_change_password && !pathname.startsWith("/dashboard/force-change-password")) {
      router.replace("/dashboard/force-change-password")
    }
  }, [isPublicStorageLookup, loading, user, pathname, router])

  // C8 — nhật ký thiết bị: sau khi có tài khoản + mỗi lần quay lại tab (tối đa 15 phút / lần, rule 31 mục C8).
  const deviceLogUserId = user?.id ?? null
  useEffect(() => {
    if (isPublicStorageLookup || !deviceLogUserId) return
    void logDeviceActivity(deviceLogUserId)
    const onVisible = () => {
      if (document.visibilityState === "visible") void logDeviceActivity(deviceLogUserId)
    }
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("focus", onVisible)
    return () => {
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("focus", onVisible)
    }
  }, [isPublicStorageLookup, deviceLogUserId])

  // Đóng drawer menu mobile khi bấm phím Escape
  useEffect(() => {
    if (!mobileNavOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileNavOpen(false)
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [mobileNavOpen])

  if (isPublicStorageLookup) {
    return <>{children}</>
  }

  if (loading || !user) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-emerald-500 border-t-transparent" />
        {slowNetwork && authResolved === "pending" && (
          <div className="max-w-xs text-sm text-slate-500">
            <p>Kết nối đang chậm hơn bình thường, vui lòng đợi hoặc thử lại.</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-2 rounded-lg bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-200"
            >
              Tải lại trang
            </button>
          </div>
        )}
      </div>
    )
  }

  // Print pages, trang xác nhận quét QR, trang bắt buộc đổi mật khẩu, và màn hình ký
  // số dùng chung (SignScreen — full-screen, tự có topbar riêng theo đúng mockup đã
  // duyệt cung_cap_dl/thiet_ke_man_hinh_ky.html) bypass sidebar hoàn toàn. Vẫn đi qua
  // guard `loading || !user` ở trên — chỉ bypass layout, KHÔNG bypass yêu cầu đăng nhập.
  if (
    pathname.includes("/print") ||
    pathname.startsWith("/dashboard/product/confirm") ||
    pathname.startsWith("/dashboard/product/dryer") ||
    pathname.startsWith("/dashboard/attendance/shift") ||
    pathname.startsWith("/dashboard/force-change-password") ||
    pathname.startsWith("/dashboard/ky/")
  ) {
    return <>{children}</>
  }

  return (
    // font-doc (Plus Jakarta Sans) cho toàn dashboard — U0 đồng bộ giao diện 2026-10-14.
    // Các nhánh /print, /product/confirm, /ky/ ở trên KHÔNG đổi font (PDF/in giữ nguyên).
    <div className="font-doc flex min-h-screen">
      {!hideSidebar && mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 md:hidden"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}
      {!hideSidebar && (
      <aside
        className={
          "fixed inset-y-0 left-0 z-50 flex w-72 flex-shrink-0 flex-col bg-brand text-white transition-transform duration-300 md:relative md:z-auto md:w-auto md:translate-x-0 md:transition-all " +
          (mobileNavOpen ? "translate-x-0" : "-translate-x-full") +
          " " +
          (collapsed ? "md:w-16" : "md:w-64")
        }
      >
        {/* Ảnh cạo mủ thật (r2.jpg) mờ dần từ dưới lên hoà vào nền xanh — không cạnh cứng.
            Đã bỏ hẳn hoa văn sọc chéo "rãnh cạo mủ" từng đặt ở đây (mirror
            TILE_PATTERN_FOREST) — mockup gốc (cung_cap_dl/slidebar.png) chỉ có ảnh thuần,
            không có sọc; kết hợp sọc + ảnh thật gây rối mắt (phản hồi người dùng 2026-08-24).
            Đã duyệt qua file tham khảo cung_cap_dl/thiet_ke_sidebar_moi.html trước khi áp
            dụng. absolute (không phải fixed) nên không đụng landmine containing-block của
            overlay fixed khác trong app (xem .claude/rules/24-notification-bell-module-tasks.md). */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-[52%] overflow-hidden"
          style={{
            WebkitMaskImage:
              "linear-gradient(to top, rgba(0,0,0,.95) 0%, rgba(0,0,0,.85) 28%, rgba(0,0,0,.35) 62%, transparent 100%)",
            maskImage:
              "linear-gradient(to top, rgba(0,0,0,.95) 0%, rgba(0,0,0,.85) 28%, rgba(0,0,0,.35) 62%, transparent 100%)",
          }}
        >
          <Image
            src="/sidebar-bg-forest.jpg"
            alt=""
            fill
            sizes="288px"
            className="object-cover"
            style={{ objectPosition: "62% 30%" }}
          />
          <div
            className="absolute inset-0"
            style={{
              backgroundImage:
                "linear-gradient(180deg, rgba(28,58,50,0) 0%, rgba(20,46,39,.55) 70%, rgba(15,36,30,.75) 100%)",
            }}
          />
        </div>
        <div className="relative flex items-center justify-between gap-2 border-b border-white/10 p-3.5">
          {!collapsed ? (
            <div className="min-w-0 flex-1 rounded-xl bg-white px-2.5 py-1.5 shadow-sm">
              <Image
                src="/logo-phk-2.png?v=20261215"
                alt="VRG Rubber - Phước Hòa Kampong Thom"
                width={200}
                height={69}
                className="h-8 w-full object-contain object-left"
                priority
              />
            </div>
          ) : (
            <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-xl bg-white p-1 shadow-sm">
              <Image
                src="/logo-phk-mark.png?v=20261215"
                alt="Logo VRG PHK"
                width={36}
                height={36}
                className="h-7 w-7 object-contain"
                priority
              />
            </div>
          )}
          <button onClick={() => setCollapsed(!collapsed)} className="hidden shrink-0 text-white/70 hover:text-white md:flex">
            <Menu size={18} />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto py-3">
          {visibleNav.map((item) => {
            if (isNavGroup(item)) {
              const isOpen = expanded[item.key]
              const isChildActive = item.children.some(
                (child) => pathname === child.key || pathname.startsWith(`${child.key}/`),
              )

              return (
                <div key={item.key}>
                  <button
                    onClick={() => setExpanded((prev) => ({ ...prev, [item.key]: !prev[item.key] }))}
                    className={
                      "w-full flex items-center gap-3 px-4 py-2.5 text-sm font-semibold transition-colors " +
                      (isChildActive
                        ? "text-emerald-300"
                        : "text-white/70 hover:bg-white/10 hover:text-white")
                    }
                  >
                    <item.icon size={18} />
                    {!collapsed && (
                      <>
                        <span className="flex-1 text-left">{navLabel(item.label)}</span>
                        <ChevronRight
                          size={14}
                          className={"transition-transform " + (isOpen ? "rotate-90" : "")}
                        />
                      </>
                    )}
                  </button>

                  {isOpen &&
                    !collapsed &&
                    item.children.map((child) => {
                      const childActive = pathname === child.key || pathname.startsWith(`${child.key}/`)
                      return (
                        <button
                          key={child.key}
                          onClick={() => {
                            router.push(child.key)
                            setMobileNavOpen(false)
                          }}
                          className={
                            "w-full flex items-center gap-3 py-2 pl-10 pr-4 text-sm transition-colors " +
                            (childActive
                              ? "bg-white/10 font-bold text-emerald-300"
                              : "text-white/55 hover:bg-white/10 hover:text-white")
                          }
                        >
                          <child.icon size={15} />
                          <span>{navLabel(child.label)}</span>
                        </button>
                      )
                    })}
                </div>
              )
            }

            const itemActive = pathname === item.key || pathname.startsWith(`${item.key}/`)

            return (
              <button
                key={item.key}
                onClick={() => {
                  router.push(item.key)
                  setMobileNavOpen(false)
                }}
                className={
                  "w-full flex items-center gap-3 px-4 py-2.5 text-sm font-semibold transition-colors " +
                  (itemActive
                    ? "bg-white/10 text-emerald-300"
                    : "text-white/70 hover:bg-white/10 hover:text-white")
                }
              >
                <item.icon size={18} />
                {!collapsed && <span>{navLabel(item.label)}</span>}
              </button>
            )
          })}
        </nav>

      </aside>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-emerald-100 bg-white/95 px-4 py-2.5 shadow-sm md:px-6">
          {!hideSidebar ? (
            <button
              onClick={() => setMobileNavOpen(true)}
              className="flex h-8 w-8 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 transition-colors md:hidden"
              aria-label={tc("openNav")}
            >
              <Menu size={18} />
            </button>
          ) : (
            <div className="flex min-w-0 shrink items-center gap-2.5">
              <button
                type="button"
                onClick={() => router.push("/dashboard")}
                className="flex shrink-0 items-center gap-2 rounded-lg p-0.5 transition-colors hover:bg-slate-50"
                title={LAUNCHER_UI[launcherLang].backToLauncher}
              >
                <Image
                  src="/logo-phk-mark.png?v=20261215"
                  alt="Logo VRG PHK"
                  width={28}
                  height={28}
                  className="h-7 w-7 object-contain sm:hidden"
                  priority
                />
                <Image
                  src="/logo-phk-2.png?v=20261215"
                  alt="VRG Rubber - Phước Hòa Kampong Thom"
                  width={150}
                  height={52}
                  className="hidden h-7 w-auto object-contain sm:block"
                  priority
                />
              </button>
              {pathname !== "/dashboard" && (
                <button
                  type="button"
                  onClick={() => router.push("/dashboard")}
                  className="inline-flex max-w-[140px] sm:max-w-none shrink items-center gap-1.5 rounded-xl border border-[#aed1c4] bg-[#eef5f2] px-3 py-1.5 text-xs font-bold text-[#1c3a32] transition-colors hover:bg-[#d6e8e1]"
                >
                  <ArrowLeft size={14} className="shrink-0" />
                  <span className="truncate">{LAUNCHER_UI[launcherLang].backToLauncher}</span>
                </button>
              )}
            </div>
          )}
          <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
          {hideSidebar && pathname === "/dashboard" && (
            <div
              className="inline-flex shrink-0 items-center rounded-xl border border-slate-200 bg-[#eef5f2] p-0.5"
              role="group"
              aria-label="Ngôn ngữ"
            >
              <button
                type="button"
                onClick={() => switchLauncherLang("vi")}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-all ${
                  launcherLang === "vi"
                    ? "bg-[#2f5d52] text-white shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                VI
              </button>
              <button
                type="button"
                onClick={() => switchLauncherLang("km")}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-all ${
                  launcherLang === "km"
                    ? "bg-[#2f5d52] text-white shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                ខ្មែរ
              </button>
            </div>
          )}
          {isCustomer && (
            <CustomerPortalLangToggle lang={customerLang} onChange={broadcastCustomerPortalLangChange} />
          )}
          {/* Nhãn nhắc quản trị viên khi đang bật chế độ tắt thông báo (chế độ Test) */}
          {canManageNotifSettings && anyNotifMuted && !isCustomer && (
            <button
              type="button"
              onClick={() => router.push("/dashboard/settings?tab=cau_hinh_nha_may&sub=thong_bao")}
              className="flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-800 hover:bg-amber-100 transition-colors"
              title={`${summarizeMutedNotificationState(notifSettings)} — Bấm để mở Cài đặt thông báo`}
            >
              <BellOff size={13} className="shrink-0 text-amber-600" />
              <span className="hidden sm:inline max-w-[200px] truncate">{summarizeMutedNotificationState(notifSettings)}</span>
              <span className="sm:hidden">Đang tắt TB</span>
            </button>
          )}
          {/* Bell notifications */}
          <div ref={notifRef} className="relative">
            <button
              onClick={() => {
                const next = !notifOpen
                setNotifOpen(next)
                // Tính lại ngay khi MỞ — lớp bảo vệ chính, không phụ thuộc realtime có kết nối
                // được hay không. Trước đây chuông giữ số cũ tới lần đổi module kế tiếp.
                if (next && !bellMutedForCurrentModule) void refreshModuleTasks()
              }}
              className={
                "relative flex h-10 w-10 items-center justify-center rounded-xl transition-colors " +
                (bellMutedGlobally || bellMutedForCurrentModule
                  ? "bg-amber-50/70 hover:bg-amber-100/70"
                  : "hover:bg-slate-100")
              }
              title={
                bellMutedGlobally
                  ? "Thông báo chuông đang được tạm tắt"
                  : bellMutedForCurrentModule
                    ? "Thông báo chuông của module này đang tạm tắt"
                    : tc("notifications")
              }
            >
              {bellMutedGlobally || bellMutedForCurrentModule ? (
                <BellOff size={17} className="text-amber-600" />
              ) : (
                <Bell size={17} className="text-slate-500" />
              )}
              {unreadCount > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white leading-none">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <>
                {/* Backdrop — chỉ trên mobile, biến panel bên dưới thành bottom-sheet */}
                <div
                  className="fixed inset-0 z-40 bg-black/50 md:hidden"
                  onClick={() => setNotifOpen(false)}
                  aria-hidden="true"
                />
                <div
                  className={
                    "fixed inset-x-0 bottom-0 z-50 rounded-t-2xl border-t border-slate-200 bg-white shadow-2xl overflow-hidden " +
                    "md:absolute md:inset-x-auto md:bottom-auto md:right-2 md:top-full md:z-auto md:mt-2 md:w-80 md:rounded-2xl md:border md:border-slate-200 md:shadow-xl md:ring-1 md:ring-black/5"
                  }
                >
                  <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
                    <span className="text-sm font-bold text-slate-700">
                      {tc("notifications")}
                    </span>
                    <div className="flex items-center gap-3">
                      {unreadCount > 0 && (
                        <button
                          onClick={async () => {
                            const ids = visibleNotifications.filter((n) => !n.is_read).map((n) => n.id)
                            if (ids.length === 0) return
                            await supabase.from("notifications").update({ is_read: true }).in("id", ids)
                            setNotifications((prev) => prev.map((n) => (ids.includes(n.id) ? { ...n, is_read: true } : n)))
                          }}
                          className="text-[11px] font-bold text-emerald-600 hover:text-emerald-800"
                        >
                          {tc("markAllRead")}
                        </button>
                      )}
                      <button
                        onClick={() => setNotifOpen(false)}
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 md:hidden"
                        aria-label={tc("closeLabel")}
                      >
                        <X size={16} />
                      </button>
                    </div>
                  </div>
                  <div className="max-h-[65dvh] overflow-y-auto md:max-h-80">
                    {bellMutedGlobally ? (
                      <div className="px-4 py-6 text-center space-y-2">
                        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-amber-50 text-amber-600">
                          <BellOff size={18} />
                        </div>
                        <p className="text-xs font-bold text-slate-700">Kênh chuông đang được tạm tắt</p>
                        <p className="text-[11px] text-slate-500">
                          Hệ thống đang tạm ngưng hiển thị và ghi mới thông báo chuông.
                        </p>
                        {canManageNotifSettings && (
                          <button
                            type="button"
                            onClick={() => goToNotification("/dashboard/settings?tab=cau_hinh_nha_may&sub=thong_bao")}
                            className="mt-1 inline-flex items-center gap-1 rounded-lg bg-amber-100 px-3 py-1.5 text-[11px] font-bold text-amber-800 hover:bg-amber-200 transition-colors"
                          >
                            Mở cài đặt thông báo
                          </button>
                        )}
                      </div>
                    ) : (
                      <>
                        {bellMutedForCurrentModule && (
                          <div className="flex items-center justify-between gap-2 border-b border-amber-100 bg-amber-50/80 px-4 py-2 text-[11px] text-amber-800">
                            <span className="font-semibold">Chuông của module này đang tạm tắt.</span>
                            {canManageNotifSettings && (
                              <button
                                type="button"
                                onClick={() => goToNotification("/dashboard/settings?tab=cau_hinh_nha_may&sub=thong_bao")}
                                className="shrink-0 font-bold underline hover:text-amber-950"
                              >
                                Cài đặt
                              </button>
                            )}
                          </div>
                        )}
                        {/* 1. Đầu việc cần làm theo module hiện tại */}
                        {hasModuleTasks && (
                          <div className="border-b border-slate-100 bg-slate-50/60">
                            <div className="px-4 pt-2.5 pb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                              {tc("tasksToDoPrefix")} — {moduleTasks!.moduleLabel}
                            </div>
                            {moduleTasks!.items.map((item) => (
                              <button
                                key={item.label}
                                onClick={() => goToNotification(item.link)}
                                disabled={item.count === 0}
                                className="w-full flex items-center justify-between gap-3 text-left px-4 py-2.5 border-b border-slate-100/70 transition-colors hover:bg-slate-100/70 disabled:opacity-40 disabled:hover:bg-transparent"
                              >
                                <span className="text-xs font-semibold text-slate-700">{item.label}</span>
                                <span
                                  className={
                                    "shrink-0 min-w-5 rounded-full px-2 py-0.5 text-center text-[11px] font-bold " +
                                    (item.count > 0 ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-400")
                                  }
                                >
                                  {item.count}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}

                        {/* 2. Danh sách thông báo in-app gần đây */}
                        {visibleNotifications.length === 0 ? (
                          !hasModuleTasks ? (
                            <div className="py-8 text-center text-sm text-slate-400">{tc("noNotifications")}</div>
                          ) : null
                        ) : (
                          <>
                            {hasModuleTasks && (
                              <div className="px-4 pt-2.5 pb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400 bg-white">
                                {tc("notifications")}
                              </div>
                            )}
                            {visibleNotifications.map((n) => (
                              <button
                                key={n.id}
                                onClick={async () => {
                                  if (!n.is_read) {
                                    await supabase.from("notifications").update({ is_read: true }).eq("id", n.id)
                                    setNotifications((prev) => prev.map((x) => x.id === n.id ? { ...x, is_read: true } : x))
                                  }
                                  goToNotification(n.link)
                                }}
                                className={
                                  "w-full text-left px-4 py-3 border-b border-slate-50 transition-colors hover:bg-slate-50 " +
                                  (n.is_read ? "opacity-60" : "")
                                }
                              >
                                <div className="flex items-start gap-2">
                                  {!n.is_read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-emerald-500" />}
                                  <div className={!n.is_read ? "" : "pl-4"}>
                                    <p className="text-xs font-bold text-slate-800 line-clamp-1">{n.title}</p>
                                    {n.body && <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">{n.body}</p>}
                                    <p className="text-[10px] text-slate-400 mt-1">
                                      {new Date(n.created_at).toLocaleDateString(chromeLang === "en" ? "en-US" : "vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                                    </p>
                                  </div>
                                </div>
                              </button>
                            ))}
                          </>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          <div ref={userDropdownRef} className="relative">
            <button
              onClick={() => setUserDropdownOpen(!userDropdownOpen)}
              className="flex min-w-0 items-center gap-2.5 rounded-xl px-3 py-1.5 transition-all duration-200 hover:bg-slate-100 active:scale-95"
            >
              <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-emerald-600 text-xs font-bold text-white shadow-sm">
                {user.full_name?.[0] || "U"}
              </div>
              <span className="hidden max-w-[8rem] truncate text-sm font-semibold text-slate-700 sm:inline sm:max-w-[10rem] md:max-w-[14rem]">
                {user.full_name}
              </span>
              <ChevronDown
                size={14}
                className={
                  "text-slate-400 transition-transform duration-200 " +
                  (userDropdownOpen ? "rotate-180" : "")
                }
              />
            </button>

            {userDropdownOpen && (
              <div className="absolute right-0 top-full mt-2 w-56 rounded-2xl border border-slate-200 bg-white py-2 shadow-xl ring-1 ring-black/5">
                <div className="border-b border-slate-100 px-4 py-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-emerald-600 text-sm font-bold text-white">
                      {user.full_name?.[0] || "U"}
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold text-slate-800">{user.full_name}</div>
                      <div className="truncate text-xs capitalize text-slate-500">{user.role}</div>
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => {
                    setUserDropdownOpen(false)
                    setMyDevicesOpen(true)
                  }}
                  className="flex w-full items-center gap-2.5 px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
                >
                  <MonitorSmartphone size={15} />
                  Thiết bị của tôi
                </button>
                <button
                  onClick={handleLogout}
                  className="flex w-full items-center gap-2.5 px-4 py-2.5 text-sm font-semibold text-red-600 transition-colors hover:bg-red-50"
                >
                  <LogOut size={15} />
                  {tc("logout")}
                </button>
              </div>
            )}
          </div>
          </div>
        </header>
        {myDevicesOpen && <MyDevicesModal userId={user.id} onClose={() => setMyDevicesOpen(false)} />}
        <main className="flex-1 overflow-y-auto">
          <div className={hideSidebar ? "p-2 sm:p-6" : "p-2 md:p-6"}>{children}</div>
        </main>
        {canUserUseErpAiAssistant(user) && !(pathname || "").includes("/print") && <DocAiAssistant user={user} />}
      </div>
    </div>
  )
}
