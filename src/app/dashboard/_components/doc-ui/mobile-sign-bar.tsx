"use client"

import { Loader2 } from "lucide-react"
import type { SignAction } from "./sign-action-box"

/**
 * Nút ký chính nổi ở đáy màn hình — CHỈ mobile (dưới `lg`), hiện ở cả 2 tab "Tài liệu / Ký duyệt"
 * để người dùng đọc xong tài liệu bấm ký ngay, không phải quay lại tab Ký duyệt (chuẩn ký 2026-12-06).
 * Render kèm 1 khoảng trống cùng chiều cao để nội dung cuối trang không bị che.
 */
export function MobileSignBar({ action }: { action?: SignAction | null }) {
  if (!action) return null
  return (
    <>
      <div className="h-16 lg:hidden" aria-hidden />
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-3 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-2.5 shadow-[0_-6px_16px_rgba(15,23,42,0.08)] lg:hidden">
        <button
          type="button"
          onClick={action.onClick}
          disabled={action.disabled || action.loading}
          title={action.title}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-br from-brand-600 to-brand-800 text-sm font-bold text-white shadow-md disabled:opacity-50"
        >
          {action.loading ? <Loader2 size={16} className="animate-spin" /> : action.icon}
          {action.label}
        </button>
      </div>
    </>
  )
}
