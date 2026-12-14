"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Send, X } from "lucide-react"
import type { SessionUser } from "@/lib/auth"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { at, bilingual, type AttLang } from "@/lib/attendance/i18n"
import {
  canUserCheckAttendance,
  fetchMyUnsentSections,
  type UnsentAttendanceItem,
} from "@/lib/attendance/pending-submit"

function addDaysISO(iso: string, delta: number): string {
  const [y, m, d] = iso.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10)
}

function fmtDdMm(iso: string): string {
  const parts = iso.split("-")
  if (parts.length !== 3) return iso
  return `${parts[2]}/${parts[1]}`
}

function dayChuyenLabel(lang: AttLang, dc: string): string {
  if (dc === "Mủ tạp") return at(lang, "dcMuTap")
  if (dc === "Mủ nước") return at(lang, "dcMuNuoc")
  return dc
}

export function UnsentAttendanceBanner({
  factoryId,
  user,
  lang = "vi",
  refreshKey = 0,
  currentSectionId = null,
  onSendNow,
  compact = false,
}: {
  factoryId: string | null
  user: SessionUser | null
  lang?: AttLang
  refreshKey?: number
  currentSectionId?: string | null
  onSendNow?: (item: UnsentAttendanceItem) => void
  compact?: boolean
}) {
  const [items, setItems] = useState<UnsentAttendanceItem[]>([])
  const [hasRecentSubmitted, setHasRecentSubmitted] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [dismissedOk, setDismissedOk] = useState(false)

  const canCheck = canUserCheckAttendance(user)

  const reload = useCallback(async () => {
    if (!factoryId || !user?.id || !canCheck) {
      setItems([])
      setHasRecentSubmitted(false)
      setLoaded(true)
      return
    }
    try {
      const summary = await fetchMyUnsentSections(factoryId, user, 14)
      setItems(summary.items)
      setHasRecentSubmitted(summary.hasRecentSubmitted)
      if (summary.items.length > 0) setDismissedOk(false)
    } catch {
      // Lỗi mạng tạm thời khi kiểm tra cảnh báo phụ — không làm vỡ màn hình chính.
    } finally {
      setLoaded(true)
    }
  }, [factoryId, user, canCheck])

  useEffect(() => {
    void reload()
  }, [reload, refreshKey])

  if (!loaded || !canCheck) return null

  const today = getFactoryTodayISO()
  const yesterday = addDaysISO(today, -1)
  const T = (key: string, vars?: Record<string, string | number>) => at(lang, key, vars)

  const formatDateTag = (iso: string) => {
    const base = fmtDdMm(iso)
    if (iso === today) return `${base} (${T("homNay")})`
    if (iso === yesterday) return `${base} (${T("homQua")})`
    return base
  }

  const renderActionButton = (item: UnsentAttendanceItem) => {
    const cls =
      "inline-flex shrink-0 items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1.5 text-xs font-bold text-white shadow-2xs transition-all hover:bg-amber-700 active:scale-95"
    if (onSendNow) {
      return (
        <button type="button" onClick={() => onSendNow(item)} className={cls}>
          <Send size={12} />
          <span>{T("guiNgay")}</span>
        </button>
      )
    }
    return (
      <Link href={`/dashboard/attendance/shift?section=${item.sectionId}&openReview=1`} className={cls}>
        <Send size={12} />
        <span>{T("guiNgay")}</span>
      </Link>
    )
  }

  // Không còn phiếu nào đang chấm dở chưa gửi — hiện xác nhận xanh siêu gọn nếu có phiếu đã gửi gần đây.
  if (items.length === 0) {
    if (!hasRecentSubmitted || dismissedOk) return null
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/75 px-3 py-2 text-xs font-semibold text-emerald-800">
        <div className="flex min-w-0 items-center gap-2">
          <CheckCircle2 size={14} className="shrink-0 text-emerald-600" />
          <span className="truncate">{T("daGuiDuGanDay")}</span>
        </div>
        <button
          type="button"
          onClick={() => setDismissedOk(true)}
          aria-label={T("close")}
          className="shrink-0 rounded p-0.5 text-emerald-600/70 transition-colors hover:bg-emerald-100 hover:text-emerald-900"
        >
          <X size={13} />
        </button>
      </div>
    )
  }

  // Đúng 1 phiếu chưa gửi — hiển thị dải cảnh báo 1 dòng gọn gàng.
  if (items.length === 1) {
    const item = items[0]
    const unitText = bilingual(lang, item.unitName, item.unitNameKhmer)
    const dcText = dayChuyenLabel(lang, item.dayChuyen)
    const isCurrent = currentSectionId === item.sectionId
    return (
      <div
        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300/90 bg-amber-50/90 text-amber-950 shadow-2xs ${
          compact ? "px-3 py-2" : "px-3.5 py-2.5"
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 text-xs">
          <span className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
            <AlertTriangle size={14} />
            <span className="doc-pulse-dot absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-amber-500" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5 font-semibold leading-snug">
              <span>
                {T("chuaGuiVpMot", {
                  ngay: formatDateTag(item.ngay),
                  donVi: unitText,
                  dc: dcText,
                  n: item.pendingCount,
                })}
              </span>
              {item.status === "tra_ve" ? (
                <span className="rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                  {T("stTraVe")}
                </span>
              ) : null}
              {isCurrent ? (
                <span className="rounded-full bg-amber-200/70 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                  Đang mở
                </span>
              ) : null}
            </div>
          </div>
        </div>
        {renderActionButton(item)}
      </div>
    )
  }

  // Nhiều phiếu chưa gửi — hiển thị tóm tắt + danh sách tối đa 3 dòng (mở rộng được).
  const visible = expanded ? items : items.slice(0, 3)
  const hiddenCount = items.length - visible.length

  return (
    <div
      className={`rounded-xl border border-amber-300/90 bg-amber-50/90 text-amber-950 shadow-2xs ${
        compact ? "p-2.5" : "p-3"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-xs font-bold text-amber-900">
          <span className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
            <AlertTriangle size={14} />
            <span className="doc-pulse-dot absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-amber-500" />
          </span>
          <span>{T("chuaGuiVpNhieu", { n: items.length })}</span>
        </div>
        {items.length > 3 ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-100"
          >
            {expanded ? (
              <>
                <ChevronUp size={13} />
                <span>{T("thuGonDs")}</span>
              </>
            ) : (
              <>
                <ChevronDown size={13} />
                <span>{T("xemThem", { n: hiddenCount })}</span>
              </>
            )}
          </button>
        ) : null}
      </div>

      <div className="mt-2 space-y-1.5">
        {visible.map((item) => {
          const unitText = bilingual(lang, item.unitName, item.unitNameKhmer)
          const dcText = dayChuyenLabel(lang, item.dayChuyen)
          const isCurrent = currentSectionId === item.sectionId
          return (
            <div
              key={item.sectionId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200/80 bg-white/85 px-2.5 py-1.5 text-xs"
            >
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-bold text-amber-900">{formatDateTag(item.ngay)}</span>
                <span className="font-bold text-slate-800">{unitText}</span>
                <span className="text-slate-500">· {dcText}</span>
                <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10.5px] font-bold text-amber-800">
                  {item.pendingCount} {T("nguoi")}
                </span>
                {item.status === "tra_ve" ? (
                  <span className="rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                    {T("stTraVe")}
                  </span>
                ) : null}
                {isCurrent ? (
                  <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                    Đang mở
                  </span>
                ) : null}
              </div>
              {renderActionButton(item)}
            </div>
          )
        })}
      </div>
    </div>
  )
}
