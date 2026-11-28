"use client"

// C8 B2 — biểu đồ cột thao tác theo ngày (nạp lười qua next/dynamic). 5 ngày cuối tháng tô màu cam.

import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

export default function ActivityDayChart({ data }: { data: Array<{ ngay: string; label: string; n: number; cuoi: boolean }> }) {
  return (
    <div className="h-48 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 10, fill: "#64748b" }} interval={0} tickLine={false} />
          <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: "#64748b" }} tickLine={false} axisLine={false} />
          <Tooltip formatter={(v) => [`${v} thao tác`, ""]} labelFormatter={(l) => `Ngày ${l}`} />
          <Bar dataKey="n" radius={[3, 3, 0, 0]}>
            {data.map((d) => (
              <Cell key={d.ngay} fill={d.cuoi ? "#f59e0b" : "#2f5d52"} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
