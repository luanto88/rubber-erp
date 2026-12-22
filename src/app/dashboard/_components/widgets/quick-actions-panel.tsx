"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { ChevronDown, ChevronUp, QrCode, Search, X } from "lucide-react"
import { supabase } from "@/lib/supabase"
import { hasPermission } from "@/lib/auth"
import { downloadStorageBulkQrPdf } from "@/lib/storage-pdf"
import { CustomizableModuleGrid } from "../customizable-module-grid"
import { WidgetCard, type WidgetProps } from "./widget-shared"

type NganOption = { id: string; ma_ngan: string; ten_ngan: string }

function QuickQrPrintPill({ factoryId, canUse }: { factoryId: string | null; canUse: boolean }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [ngans, setNgans] = useState<NganOption[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [printing, setPrinting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", onClickOutside)
    return () => document.removeEventListener("mousedown", onClickOutside)
  }, [])

  const toggleOpen = async () => {
    const next = !open
    setOpen(next)
    if (next && ngans.length === 0 && factoryId) {
      setLoading(true)
      const { data } = await supabase
        .from("ngans")
        .select("id,ma_ngan,ten_ngan")
        .eq("factory_id", factoryId)
        .neq("trang_thai", "Đã sản xuất")
        .order("ma_ngan", { ascending: true })
      setNgans((data as NganOption[]) || [])
      setLoading(false)
    }
  }

  const handlePrint = async () => {
    const chosen = ngans.filter((n) => selected.has(n.id))
    if (chosen.length === 0) return
    setPrinting(true)
    setError(null)
    try {
      await downloadStorageBulkQrPdf(chosen)
      setOpen(false)
      setSelected(new Set())
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không in được QR.")
    } finally {
      setPrinting(false)
    }
  }

  if (!canUse) return null

  return (
    <div className="relative" ref={boxRef}>
      <button
        type="button"
        onClick={toggleOpen}
        className="inline-flex items-center gap-1 rounded-lg border border-cyan-200/90 bg-cyan-50 px-2 py-1 text-[10.5px] font-bold text-cyan-700 transition-all hover:border-cyan-600 hover:bg-cyan-600 hover:text-white active:scale-[0.98]"
      >
        <QrCode size={11} strokeWidth={2.5} />
        <span>In QR ngăn</span>
      </button>

      {open && (
        <div className="fixed inset-x-4 bottom-4 z-50 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xl sm:absolute sm:inset-x-auto sm:bottom-full sm:left-0 sm:mb-2 sm:w-72">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-600">Chọn ngăn cần in QR</span>
            <button type="button" onClick={() => setOpen(false)} className="text-slate-400 hover:text-slate-600">
              <X size={14} />
            </button>
          </div>
          {loading ? (
            <p className="py-3 text-center text-xs text-slate-400">Đang tải...</p>
          ) : ngans.length === 0 ? (
            <p className="py-3 text-center text-xs text-slate-400">Không có ngăn đang hoạt động.</p>
          ) : (
            <div className="mb-2 max-h-52 space-y-1 overflow-y-auto">
              {ngans.map((n) => (
                <label key={n.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={selected.has(n.id)}
                    onChange={(e) => {
                      const next = new Set(selected)
                      if (e.target.checked) next.add(n.id)
                      else next.delete(n.id)
                      setSelected(next)
                    }}
                  />
                  <span className="font-bold text-slate-700">{n.ma_ngan}</span>
                  <span className="truncate text-slate-400">{n.ten_ngan}</span>
                </label>
              ))}
            </div>
          )}
          {error && <p className="mb-2 text-xs text-red-600">{error}</p>}
          <button
            type="button"
            onClick={handlePrint}
            disabled={selected.size === 0 || printing}
            className="w-full rounded-xl bg-cyan-600 px-3 py-2 text-xs font-bold text-white transition-all hover:bg-cyan-700 disabled:bg-slate-200 disabled:text-slate-400"
          >
            {printing ? "Đang tạo PDF..." : `In QR (${selected.size} ngăn)`}
          </button>
        </div>
      )}
    </div>
  )
}

export function QuickActionsPanel({ factoryId, user }: WidgetProps) {
  const [search, setSearch] = useState("")
  const [collapsed, setCollapsed] = useState(false)

  const canStorageQr = hasPermission(user, "storage.view")
  const customQuickActions = useMemo(() => {
    if (!canStorageQr) return undefined
    return {
      "/dashboard/storage": <QuickQrPrintPill factoryId={factoryId} canUse={canStorageQr} />,
    }
  }, [factoryId, canStorageQr])

  const highlightPaths = useMemo(
    () => (hasPermission(user, "purchase.create") ? ["/dashboard/purchase"] : undefined),
    [user],
  )

  return (
    <WidgetCard
      title="Thao tác nhanh"
      subtitle="Nhấn giữ thẻ 2 giây để co giãn kích thước & kéo thả vị trí (lưu riêng Desktop / Mobile)"
      action={
        <div className="flex w-full items-center gap-2 sm:w-auto">
          {!collapsed && (
            <div className="relative flex-1 sm:w-56">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm nhanh phân hệ..."
                className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50 pl-8 pr-7 text-xs font-semibold text-slate-700 outline-none transition-colors focus:border-emerald-500 focus:bg-white"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Xóa tìm kiếm"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600 transition-colors hover:bg-slate-50"
            aria-expanded={!collapsed}
          >
            {collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
            <span className="hidden sm:inline">{collapsed ? "Mở rộng" : "Thu gọn"}</span>
          </button>
        </div>
      }
    >
      {!collapsed && (
        <CustomizableModuleGrid
          user={user}
          storageScope="dashboard_quick"
          search={search}
          customQuickActions={customQuickActions}
          highlightPaths={highlightPaths}
        />
      )}
    </WidgetCard>
  )
}
