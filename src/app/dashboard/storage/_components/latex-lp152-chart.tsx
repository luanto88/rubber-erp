"use client"

import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts"
import type { Lp152StatRow } from "@/lib/latex/tanks-client"

/** Điểm (Mooney, liều LP152) mỗi lần nhập. */
export function Lp152Chart({ rows }: { rows: Lp152StatRow[] }) {
  const data = rows.filter((r) => r.mooney != null).map((r) => ({ mooney: r.mooney as number, lp152: r.lp152, label: `${r.ma_ho} ${r.ngay_danh_dong.split("-").reverse().join("/")}` }))
  if (data.length === 0) return <p className="py-8 text-center text-sm text-slate-500">Chưa có lần nhập nào kèm Mooney.</p>
  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <ScatterChart margin={{ top: 8, right: 16, bottom: 8, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
          <XAxis type="number" dataKey="mooney" name="Mooney" domain={["dataMin - 2", "dataMax + 2"]} tick={{ fontSize: 11 }} />
          <YAxis type="number" dataKey="lp152" name="LP152 (g/tấn)" tick={{ fontSize: 11 }} width={44} />
          <Tooltip cursor={{ strokeDasharray: "3 3" }}
            formatter={(v: unknown, name: unknown) => [Number(v).toLocaleString("vi-VN", { maximumFractionDigits: 2 }), String(name)]} />
          <Scatter data={data} fill="#2f5d52" />
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  )
}
