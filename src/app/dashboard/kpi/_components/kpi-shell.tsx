"use client"

// Shell điều hướng module "Quản lý công việc & Đánh giá KPI nhân viên".
// Xem kiến trúc đầy đủ + roadmap từng phase tại .claude/rules/27-kpi-module.md.
//
// Phase 1a (2026-07-24): thêm tab "Công việc" (giao việc, A + B). Phase 2 (2026-07-26): thêm
// tab "Đánh giá 5S". Cùng đợt: thêm tab "Khiếu nại" (kpi_appeals — xây trước lịch trong roadmap
// Phase 5 vì không phụ thuộc kpi_monthly_scores). Các tab còn lại (Chấm điểm chuyên môn, Bảng
// điểm KPI) sẽ được thêm dần theo đúng phase — KHÔNG liệt kê link tới route chưa tồn tại ở đây
// để tránh 404 khi bấm nhầm.
//
// Redesign (Part C — giao diện riêng module KPI): mỗi tab có tông pastel đậm riêng (không dùng
// 1 màu tím cho mọi tab như trước) + hover-lift, để phân biệt trực quan nhanh hơn giữa các khu
// vực chức năng khác nhau của module.
//
// Fix 2026-07-29: "Việc định kỳ" TRƯỚC ĐÂY bị ẩn hẳn với người không phải admin/kpi.manage_config/
// lãnh đạo phòng ban (qua canSeeKpiTemplatesTab) — đây là bug thật, vì sub-tab "Người thay thế
// tạm thời" bên trong trang đó dành cho MỌI nhân viên tự đăng ký (RLS kpi_user_substitutions_insert
// vốn đã cho phép ai cũng tự đăng ký cho chính mình). Ẩn cả tab khiến nhân viên thường không có
// cách nào vào trang để đăng ký. Tab giờ hiện cho mọi người như 3 tab còn lại — phần quản trị
// (CRUD kpi_task_templates) vẫn tự gate theo quyền NGAY TRONG trang (canManageTemplates).
//
// Phase 3 (2026-08-11): thêm tab "Chấm điểm chuyên môn" (kpi_daily_evaluations) — nộp chấm điểm
// theo ngày cho từng nhóm chuyên môn, dùng chung khung tiêu chí quản trị ở Cài đặt → KPI & 5S →
// Khung tiêu chí KPI. Trang tự gate nút "Lưu" theo quyền kpi.evaluate; ai có kpi.view cũng xem
// được lịch sử chấm điểm (RLS SELECT rộng trong factory).
//
// Phase 4: thêm tab "Bảng điểm KPI" (kpi_monthly_scores) — xem điểm tháng A/B/C/D + hệ số chuyên
// cần + tổng (bản nháp, chưa khóa sổ). Mọi kpi.view user xem điểm của chính mình; xem toàn nhà
// máy chỉ dành cho admin/kpi.view_all + lãnh đạo phòng ban.
//
// Redesign IA (2026-08-19): thêm badge số đỏ trên từng tab — Shell tự bootstrap (session +
// factory) và tự gọi getKpiTasks() độc lập với trang con (không nhận props, mirror cách Bell ở
// layout.tsx tự fetch độc lập trên mọi route) rồi nhóm items theo field `tab` (gắn sẵn trong
// getKpiTasks, xem module-tasks.ts) — không suy luận qua label. "/dashboard/kpi" cũng đổi thành
// trang chủ tổng hợp thật (xem kpi/page.tsx) thay vì chỉ redirect.

// U11 (2026-11-28, rule 29): 1 màu violet cho cả module (moduleThemeClass), thanh tab chuẩn
// SegmentedTabs (badge số đỏ giữ nguyên nguồn getKpiTasks), banner PageHeaderBanner theo từng trang qua prop `banner`.

import { usePathname } from "next/navigation"
import { Award, ClipboardCheck, ClipboardList, Flag, Repeat, Sparkles } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { getActiveFactoryId, hasPermission, hydrateActiveSession, type SessionUser } from "@/lib/auth"
import { getKpiTasks } from "@/app/dashboard/_components/module-tasks"
import { SegmentedTabs, type SegmentedTabItem } from "@/app/dashboard/_components/doc-ui/segmented-tabs"
import { moduleThemeClass } from "@/app/dashboard/_components/doc-ui/module-theme"
import { useIsDesktop } from "@/app/dashboard/_components/doc-ui/use-is-desktop"

type KpiBadgeTab = "tasks" | "5s" | "templates" | "appeals"
type KpiTabKey = "tasks" | "templates" | "5s" | "evaluate" | "appeals" | "scores"

// Khớp field `tab` của ModuleTaskItem (module-tasks.ts) — tab không có `badgeKey` thì không bao giờ có badge.
const TABS: { key: KpiTabKey; href: string; label: string; shortLabel: string; icon: SegmentedTabItem["icon"]; badgeKey?: KpiBadgeTab }[] = [
  { key: "tasks", href: "/dashboard/kpi/tasks", label: "Công việc chuyên môn", shortLabel: "Công việc", icon: ClipboardList, badgeKey: "tasks" },
  { key: "templates", href: "/dashboard/kpi/templates", label: "Việc định kỳ", shortLabel: "Định kỳ", icon: Repeat, badgeKey: "templates" },
  { key: "5s", href: "/dashboard/kpi/5s", label: "Đánh giá 5S", shortLabel: "5S", icon: Sparkles, badgeKey: "5s" },
  { key: "evaluate", href: "/dashboard/kpi/evaluate", label: "Chấm điểm chuyên môn", shortLabel: "Chấm điểm", icon: ClipboardCheck },
  { key: "appeals", href: "/dashboard/kpi/appeals", label: "Khiếu nại", shortLabel: "Khiếu nại", icon: Flag, badgeKey: "appeals" },
  { key: "scores", href: "/dashboard/kpi/scores", label: "Bảng điểm KPI", shortLabel: "Bảng điểm", icon: Award },
]

// "/dashboard/kpi" (trang chủ tổng hợp) không làm sáng tab nào.
function activeTab(pathname: string): KpiTabKey | null {
  const hit = TABS.find((t) => pathname === t.href || pathname.startsWith(`${t.href}/`))
  return hit ? hit.key : null
}

type KpiShellProps = {
  children?: ReactNode
  /** `PageHeaderBanner theme="violet"` của trang — đặt trên thanh tab. */
  banner?: ReactNode
}

export function KpiShell({ children, banner }: KpiShellProps) {
  const pathname = usePathname()
  const isDesktop = useIsDesktop()

  // Badge số trên tab — Shell tự bootstrap độc lập với trang con, fail-silent hoàn toàn
  // (lỗi/thiếu quyền/thiếu migration chỉ khiến không có badge nào, không phá layout).
  const [session, setSession] = useState<{ factoryId: string; user: SessionUser } | null>(null)
  const [badgeByTab, setBadgeByTab] = useState<Partial<Record<KpiBadgeTab, number>>>({})

  useEffect(() => {
    let cachedUser: SessionUser | null = null
    try {
      cachedUser = JSON.parse(localStorage.getItem("erp_user") || "null") as SessionUser | null
    } catch {
      cachedUser = null
    }
    if (!hasPermission(cachedUser, "kpi.view")) return
    let alive = true
    void (async () => {
      try {
        const fid = await getActiveFactoryId()
        if (!fid) return
        const { user } = await hydrateActiveSession()
        if (!user || !alive) return
        setSession({ factoryId: fid, user })
      } catch {
        // im lặng — không có badge, tab bar vẫn hoạt động bình thường
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  // Refetch mỗi lần đổi route trong module KPI — hoàn thành 1 việc rồi chuyển tab thấy badge giảm ngay.
  useEffect(() => {
    if (!session) return
    let alive = true
    void getKpiTasks(session.factoryId, session.user)
      .then((summary) => {
        if (!alive) return
        const next: Partial<Record<KpiBadgeTab, number>> = {}
        for (const it of summary.items) {
          if (!it.tab) continue
          next[it.tab] = (next[it.tab] || 0) + it.count
        }
        setBadgeByTab(next)
      })
      .catch(() => {
        // im lặng
      })
    return () => {
      alive = false
    }
  }, [session, pathname])

  const items: SegmentedTabItem<KpiTabKey>[] = TABS.map((t) => ({
    key: t.key,
    href: t.href,
    label: isDesktop ? t.label : t.shortLabel,
    icon: t.icon,
    count: t.badgeKey ? badgeByTab[t.badgeKey] || 0 : 0,
    alertCount: true,
  }))

  return (
    <div className={`${moduleThemeClass("violet")} space-y-4`}>
      {banner}
      <SegmentedTabs ariaLabel="Chọn mục Công việc & KPI" value={activeTab(pathname)} items={items} />
      {children}
    </div>
  )
}
