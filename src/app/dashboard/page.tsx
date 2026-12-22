"use client"
import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { supabase } from "@/lib/supabase"
import { useScrollReveal } from "@/lib/useScrollReveal"
import { getActiveFactoryId, hasPermission, hydrateActiveSession, type SessionUser } from "@/lib/auth"
import { ModuleLauncherFallback } from "./_components/module-launcher-fallback"
import { QuickNotesWidget } from "./_components/quick-notes-widget"
import { OverviewKpiStrip } from "./_components/widgets/overview-kpi-strip"
import { QuickActionsPanel } from "./_components/widgets/quick-actions-panel"
import { ProductionWidget } from "./_components/widgets/production-widget"
import { ProcessDryingWidget } from "./_components/widgets/process-drying-widget"
import { FinishedGoodsWidget } from "./_components/widgets/finished-goods-widget"
import { ExportWidget } from "./_components/widgets/export-widget"
import { QualityWidget } from "./_components/widgets/quality-widget"
import { DispatchWidget } from "./_components/widgets/dispatch-widget"
import { InventoryAlertsWidget } from "./_components/widgets/inventory-alerts-widget"
import { TasksSummaryWidget } from "./_components/widgets/tasks-summary-widget"

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="text-lg font-extrabold text-slate-700 mb-3">{children}</h2>
}

export default function DashboardPage() {
  const router = useRouter()
  const [factoryName, setFactoryName] = useState("")
  const [factoryId, setFactoryId] = useState<string | null>(null)
  const [currentUser, setCurrentUser] = useState<SessionUser | null>(null)
  const [loading, setLoading] = useState(true)
  const revealRef = useScrollReveal()

  useEffect(() => {
    const load = async () => {
      const { user } = await hydrateActiveSession().catch(() => ({ user: null as SessionUser | null }))
      setCurrentUser(user)
      const fid = user?.factory_id || (await getActiveFactoryId())
      if (!fid) {
        setLoading(false)
        return
      }
      setFactoryId(fid)
      const { data: f } = await supabase.from("factories").select("name").eq("id", fid).single()
      if (f) setFactoryName(f.name)
      setLoading(false)
    }
    void load()
  }, [])

  if (loading) {
    return <div className="p-12 text-center text-slate-400 text-sm">Đang tải...</div>
  }

  if (!factoryId) {
    return <div className="p-12 text-center text-slate-400 text-sm">Không xác định được nhà máy hiện tại.</div>
  }

  if (!hasPermission(currentUser, "dashboard.view")) {
    return <ModuleLauncherFallback user={currentUser} factoryName={factoryName} factoryId={factoryId} />
  }

  const widgetProps = { factoryId, user: currentUser }
  const canMap = hasPermission(currentUser, "map.view")
  const canCreatePolygon = hasPermission(currentUser, "settings.manage_config")
  const mapActionCount = (canMap ? 1 : 0) + (canCreatePolygon ? 1 : 0)

  return (
    <div className="space-y-6">
      {/* ── Header ─────────────────────────────────────────────────────── */}
      <div ref={revealRef} className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between scroll-reveal">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">Dashboard</h1>
          <p className="text-sm font-medium text-slate-500 mt-0.5">{factoryName || "—"}</p>
        </div>

        {mapActionCount > 0 && (
          <div
            className={`grid gap-2.5 w-full sm:w-auto ${
              mapActionCount === 2 ? "grid-cols-2 sm:min-w-[380px]" : "grid-cols-1 sm:min-w-[200px]"
            }`}
          >
            {canMap && (
              <button
                type="button"
                onClick={() => router.push("/dashboard/map")}
                className="flex items-center justify-center gap-2 rounded-2xl border border-emerald-700/25 bg-transparent px-3.5 py-2.5 text-sm font-bold text-[#1c3a32] transition-all hover:border-emerald-700/45 hover:bg-emerald-500/[0.07] active:scale-[0.98]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/icons/map-land.gif" alt="" className="h-6 w-6 shrink-0 object-contain" />
                <span className="truncate">Bản đồ lô</span>
              </button>
            )}
            {canCreatePolygon && (
              <button
                type="button"
                onClick={() => router.push("/dashboard/settings?tab=cau_hinh_nha_may&sub=lo_vuon&action=add")}
                className="flex items-center justify-center gap-2 rounded-2xl border border-emerald-700/25 bg-transparent px-3.5 py-2.5 text-sm font-bold text-[#1c3a32] transition-all hover:border-emerald-700/45 hover:bg-emerald-500/[0.07] active:scale-[0.98]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/icons/polygon-land.gif" alt="" className="h-6 w-6 shrink-0 object-contain" />
                <span className="truncate">Tạo Polygon mới</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* ── Tổng quan (6 thẻ KPI theo mẫu mới, đã bỏ thẻ Việc cần làm) ── */}
      <div ref={revealRef} className="scroll-reveal">
        <OverviewKpiStrip {...widgetProps} />
      </div>

      {/* ── Thao tác nhanh (full-width dạng thẻ lớn cá nhân hóa kiểu widget Android) ── */}
      <div ref={revealRef} className="scroll-reveal">
        <QuickActionsPanel {...widgetProps} />
      </div>

      {/* ── Chế độ sấy & đo nhanh chỉ tiêu ─────────────────────────────── */}
      <div ref={revealRef} className="scroll-reveal">
        <ProcessDryingWidget {...widgetProps} />
      </div>

      {/* ── Sản xuất ───────────────────────────────────────────────────── */}
      <div ref={revealRef} className="scroll-reveal">
        <SectionTitle>Sản xuất</SectionTitle>
        <ProductionWidget {...widgetProps} />
      </div>

      {/* ── Kho & Thành phẩm ───────────────────────────────────────────── */}
      <div ref={revealRef} className="scroll-reveal">
        <SectionTitle>Kho & Thành phẩm</SectionTitle>
        <FinishedGoodsWidget {...widgetProps} />
      </div>

      {/* ── Kinh doanh ─────────────────────────────────────────────────── */}
      <div ref={revealRef} className="scroll-reveal">
        <SectionTitle>Kinh doanh</SectionTitle>
        <ExportWidget {...widgetProps} />
      </div>

      {/* ── Chất lượng ─────────────────────────────────────────────────── */}
      <div ref={revealRef} className="scroll-reveal">
        <SectionTitle>Chất lượng</SectionTitle>
        <QualityWidget {...widgetProps} />
      </div>

      {/* ── Vận chuyển ─────────────────────────────────────────────────── */}
      <div ref={revealRef} className="scroll-reveal">
        <SectionTitle>Vận chuyển</SectionTitle>
        <DispatchWidget {...widgetProps} />
      </div>

      {/* ── Cảnh báo & việc cần làm ────────────────────────────────────── */}
      <div ref={revealRef} className="scroll-reveal">
        <SectionTitle>Cảnh báo & việc cần làm</SectionTitle>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <InventoryAlertsWidget {...widgetProps} />
          <TasksSummaryWidget {...widgetProps} />
        </div>
      </div>

      {/* ── Ghi chú nhanh ─────────────────────────────────────────────── */}
      <QuickNotesWidget factoryId={factoryId} user={currentUser} />
    </div>
  )
}
