"use client"

import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

export type MonthlyMooneyPoint = {
  monthLabel: string
  [key: string]: string | number | null
}

const YEAR_COLORS = ["#2f5d52", "#0284c7", "#d97706", "#7c3aed", "#dc2626"]

/** Biểu đồ Mooney đầu vào (nét đứt) vs đầu ra KQKN (nét liền) theo 12 tháng, hỗ trợ so sánh nhiều năm. */
export function LatexMooneyChart({ data, years }: { data: MonthlyMooneyPoint[]; years: number[] }) {
  if (years.length === 0) {
    return <p className="py-8 text-center text-sm text-slate-500">Chọn ít nhất 1 năm để xem biểu đồ.</p>
  }
  return (
    <div className="h-72">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 10, right: 20, bottom: 8, left: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
          <XAxis dataKey="monthLabel" tick={{ fontSize: 11 }} />
          <YAxis domain={["auto", "auto"]} tick={{ fontSize: 11 }} width={40} />
          <Tooltip
            formatter={(v: unknown, name: unknown) => [
              v == null ? "—" : Number(v).toLocaleString("vi-VN", { maximumFractionDigits: 2 }),
              String(name),
            ]}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {years.map((y, idx) => {
            const color = YEAR_COLORS[idx % YEAR_COLORS.length]
            return (
              <Line
                key={`in-${y}`}
                type="monotone"
                dataKey={`in_${y}`}
                name={`Vào ${y}`}
                stroke={color}
                strokeWidth={2}
                strokeDasharray="5 4"
                dot={{ r: 3 }}
                connectNulls
              />
            )
          })}
          {years.map((y, idx) => {
            const color = YEAR_COLORS[idx % YEAR_COLORS.length]
            return (
              <Line
                key={`out-${y}`}
                type="monotone"
                dataKey={`out_${y}`}
                name={`Ra (KQKN) ${y}`}
                stroke={color}
                strokeWidth={2.5}
                dot={{ r: 3.5 }}
                connectNulls
              />
            )
          })}
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
