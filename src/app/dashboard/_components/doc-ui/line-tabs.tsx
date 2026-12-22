"use client"

import type { ReactNode } from "react"
import { Droplets, Layers } from "lucide-react"

export type LineKey = "Mủ tạp" | "Mủ nước"

const LINES: LineKey[] = ["Mủ tạp", "Mủ nước"]

/**
 * Bộ chọn dây chuyền Mủ tạp | Mủ nước dùng chung (đặt NGAY DƯỚI banner module).
 * - 2 nút bằng nhau (cân trái–phải): mobile trải đủ bề ngang, desktop rộng cố định 28rem.
 * - Nút đang chọn nền đặc: Mủ tạp emerald, Mủ nước teal; có số đếm tuỳ chọn.
 * - `trailing` (vd tab Danh sách / Thống kê) đứng bên phải cùng hàng trên desktop,
 *   xuống dòng dưới và trải đủ bề ngang trên mobile.
 */
export function LineTabs({
  value,
  onChange,
  counts,
  labels,
  hints,
  trailing,
  className = "mb-4",
}: {
  value: LineKey
  onChange: (line: LineKey) => void
  counts?: Partial<Record<LineKey, number>>
  /** Đổi nhãn hiển thị (vd "Kho 1 · Mủ tạp"); giá trị vẫn là Mủ tạp / Mủ nước. */
  labels?: Partial<Record<LineKey, string>>
  /** Dòng phụ nhỏ dưới nhãn (vd "Ngăn lưu" / "Hồ chứa"). */
  hints?: Partial<Record<LineKey, string>>
  trailing?: ReactNode
  className?: string
}) {
  return (
    <div className={`flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between ${className}`}>
      <div
        role="tablist"
        aria-label="Chọn dây chuyền"
        className="grid w-full grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-xs sm:w-[28rem]"
      >
        {LINES.map((line) => {
          const active = value === line
          const Icon = line === "Mủ nước" ? Droplets : Layers
          const count = counts?.[line]
          const hint = hints?.[line]
          return (
            <button
              key={line}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => { if (!active) onChange(line) }}
              className={`flex min-w-0 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-bold transition-all ${
                active
                  ? line === "Mủ nước"
                    ? "bg-teal-600 text-white shadow-sm"
                    : "bg-emerald-600 text-white shadow-sm"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Icon size={15} className="shrink-0" />
              <span className="flex min-w-0 flex-col items-start leading-tight">
                <span className="truncate">{labels?.[line] ?? line}</span>
                {hint && (
                  <span className={`truncate text-[11px] font-medium ${active ? "text-white/80" : "text-slate-400"}`}>
                    {hint}
                  </span>
                )}
              </span>
              {typeof count === "number" && (
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-extrabold ${
                    active ? "bg-white/20 text-white" : "bg-slate-100 text-slate-500"
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          )
        })}
      </div>
      {trailing && <div className="flex min-w-0 items-center gap-2 sm:justify-end">{trailing}</div>}
    </div>
  )
}
