"use client"

import { Loader2 } from "lucide-react"
import type { SignAction } from "./sign-action-box"

/** Khoá các hành động "trả lại" (Trả về / Từ chối) — được ghim ở thanh đáy mobile cạnh nút ký. */
const RETURN_KEYS = new Set(["tra_ve", "tra-ve", "khong_xem_xet", "tu_choi_phe_duyet", "tra_ve_nhap"])

/** Hành động Trả về / Từ chối đầu tiên trong danh sách nguy hiểm (null nếu không có). */
export function pickReturnAction(danger?: SignAction[] | null): SignAction | null {
  return (danger || []).find((a) => RETURN_KEYS.has(a.key)) ?? null
}

/**
 * Thanh ký ở đáy màn hình — CHỈ mobile (dưới `lg`), hiện ở cả 2 tab "Tài liệu / Ký duyệt" (chuẩn ký 2026-12-06).
 * Có Trả về / Từ chối ⇒ chia đôi: [Trả về | Ký]. Hộp "Hành động ký" (SignActionBox `mobileDocked`) ẩn 2 nút này trên
 * mobile để không trùng. Render kèm khoảng trống cùng chiều cao để nội dung cuối trang không bị che.
 */
export function MobileSignBar({ action, danger }: { action?: SignAction | null; danger?: SignAction | null }) {
  if (!action && !danger) return null
  const btn = (a: SignAction, kind: "primary" | "danger") => (
    <button
      key={a.key}
      type="button"
      onClick={a.onClick}
      disabled={a.disabled || a.loading}
      title={a.title}
      className={
        kind === "primary"
          ? "flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-br from-brand-600 to-brand-800 px-3 text-sm font-bold text-white shadow-md disabled:opacity-50"
          : "flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-white px-3 text-sm font-bold text-red-600 disabled:opacity-50"
      }
    >
      {a.loading ? <Loader2 size={16} className="animate-spin" /> : a.icon}
      <span className="truncate">{a.label}</span>
    </button>
  )
  return (
    <>
      <div className="h-16 lg:hidden" aria-hidden />
      <div className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-slate-200 bg-white/95 px-3 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-2.5 shadow-[0_-6px_16px_rgba(15,23,42,0.08)] lg:hidden">
        {danger && btn(danger, "danger")}
        {action && btn(action, "primary")}
      </div>
    </>
  )
}
