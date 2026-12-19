"use client"

import { Filter, type LucideIcon } from "lucide-react"
import type { ReactNode } from "react"

/**
 * Thẻ số liệu dùng chung (U0). Icon trái trong ô nhạt màu module (`mod-*`, phương án C),
 * nhãn chữ hoa nhỏ, số `text-2xl`. `valueTone` tô màu riêng con số (vd "Chờ duyệt" > 0 ⇒ amber).
 * `onClick` ⇒ cả thẻ là nút (vd bấm để lọc danh sách). `hint` ⇒ giải thích hiện khi rê chuột (thẻ gọn chỉ nhãn + số).
 */
export function StatCard({
  icon: Icon,
  label,
  value,
  sub,
  valueTone = "default",
  loading = false,
  onClick,
  active = false,
  hint,
}: {
  icon?: LucideIcon
  label: string
  value: ReactNode
  sub?: ReactNode
  valueTone?: "default" | "warn" | "danger" | "good"
  loading?: boolean
  onClick?: () => void
  active?: boolean
  hint?: string
}) {
  const valueCls =
    valueTone === "warn"
      ? "text-amber-600"
      : valueTone === "danger"
        ? "text-red-600"
        : valueTone === "good"
          ? "text-emerald-700"
          : "text-slate-900"
  const body = (
    <>
      {Icon && (
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-mod-50 text-mod-600 sm:h-[38px] sm:w-[38px]">
          <Icon size={18} />
        </span>
      )}
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-[11px] font-bold uppercase tracking-[0.05em] text-slate-500">{label}</span>
        {loading ? (
          <span className="mt-1.5 block h-6 w-16 animate-pulse rounded bg-slate-100" />
        ) : (
          <span className={`mt-0.5 block max-w-full break-words text-lg font-extrabold leading-tight tabular-nums sm:text-2xl ${valueCls}`}>{value}</span>
        )}
        {sub && !loading && <span className="mt-0.5 block truncate text-xs text-slate-400">{sub}</span>}
      </span>
    </>
  )
  if (onClick) {
    // Thẻ bấm được: nổi lên khi rê chuột, lún nhẹ khi bấm, icon phễu góc phải báo "bấm để lọc".
    return (
      <button
        type="button"
        onClick={onClick}
        aria-pressed={active}
        title={[hint, active ? "Đang lọc — bấm để bỏ lọc" : "Bấm để lọc"].filter(Boolean).join(" · ")}
        className={`relative flex w-full min-w-0 cursor-pointer items-start gap-2.5 rounded-xl border p-3 shadow-sm sm:gap-3 sm:p-3.5 transition-all duration-150 hover:-translate-y-0.5 hover:border-mod-600 hover:shadow-md active:translate-y-0 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mod-200 ${
          active ? "border-mod-600 bg-mod-50 ring-2 ring-mod-200" : "border-slate-200 bg-white hover:bg-mod-50/60"
        }`}
      >
        {body}
        <Filter
          size={13}
          className={`absolute right-2.5 top-2.5 ${active ? "fill-current text-mod-600" : "text-slate-300"}`}
        />
      </button>
    )
  }
  return <div title={hint} className="flex w-full min-w-0 items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:gap-3 sm:p-3.5">{body}</div>
}

/** Lưới thẻ số liệu: 2 cột (điện thoại) → 3 (sm) → 4 hoặc 5 (lg). */
export function StatGrid({
  cols = 4,
  className = "",
  children,
}: {
  cols?: 3 | 4 | 5 | 6
  className?: string
  children: ReactNode
}) {
  const lg = cols === 6 ? "lg:grid-cols-6" : cols === 5 ? "lg:grid-cols-5" : cols === 3 ? "lg:grid-cols-3" : "lg:grid-cols-4"
  return <div className={`grid grid-cols-2 gap-3 sm:grid-cols-3 ${lg} ${className}`}>{children}</div>
}
