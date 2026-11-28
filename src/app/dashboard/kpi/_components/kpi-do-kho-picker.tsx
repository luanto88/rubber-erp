"use client"

// C8 B3 — chọn độ khó việc (Dễ 1 · Vừa 2 · Khó 3): trọng số điểm A (hoàn thành) và B (đúng hạn). Rule 27.

import { KPI_DO_KHO_OPTIONS, kpiDoKhoLabel } from "@/lib/kpi-tasks"

const TONE: Record<number, string> = {
  1: "border-emerald-500 bg-emerald-50 text-emerald-800",
  2: "border-amber-500 bg-amber-50 text-amber-800",
  3: "border-rose-500 bg-rose-50 text-rose-800",
}

export function KpiDoKhoPicker({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <div>
      <label className="mb-1.5 block text-xs font-bold text-slate-600">Độ khó</label>
      <div className="grid grid-cols-3 gap-2">
        {KPI_DO_KHO_OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            aria-pressed={value === o.value}
            className={`rounded-xl border px-3 py-2 text-sm font-bold transition-colors ${
              value === o.value ? TONE[o.value] : "border-slate-300 bg-white text-slate-500 hover:bg-slate-50"
            }`}
          >
            {o.label} <span className="text-xs font-semibold opacity-70">×{o.value}</span>
          </button>
        ))}
      </div>
      <p className="mt-1 text-[11px] text-slate-500">Việc khó được tính nặng hơn khi lấy trung bình điểm Hoàn thành và Đúng hạn.</p>
    </div>
  )
}

/** Nhãn nhỏ độ khó (chỉ hiện khi khác Dễ để danh sách không rối). */
export function KpiDoKhoBadge({ value, always = false }: { value: number | null | undefined; always?: boolean }) {
  const v = value === 2 || value === 3 ? value : 1
  if (v === 1 && !always) return null
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold ${TONE[v]}`}>
      {kpiDoKhoLabel(v)}
    </span>
  )
}
