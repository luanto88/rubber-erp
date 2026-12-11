"use client"

import { CartesianGrid, Legend, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts"
import type { LinearRegression } from "@/lib/latex/regression"
import type { Lp152RefRow, Lp152StatRow } from "@/lib/latex/tanks-client"

type Props = {
  historyRows: Lp152StatRow[]
  refRows: Lp152RefRow[]
  regression: LinearRegression | null
}

type PlotPoint = { mooney: number; lp152: number; label: string }

const fmtMooney = (v: number) => Number(v).toLocaleString("vi-VN", { maximumFractionDigits: 1 })

/** Sinh mảng mốc độ nhớt cách đều đúng 0,5 từ min tới max. */
function buildHalfStepTicks(xs: number[]): number[] {
  if (xs.length === 0) return []
  const minT = Math.floor(Math.min(...xs) * 2) / 2
  const maxT = Math.ceil(Math.max(...xs) * 2) / 2
  const lo = Math.min(minT, maxT - 0.5)
  const hi = Math.max(maxT, minT + 0.5)
  const ticks: number[] = []
  const steps = Math.min(80, Math.round((hi - lo) * 2))
  for (let i = 0; i <= steps; i++) {
    ticks.push(Math.round((lo + i * 0.5) * 10) / 10)
  }
  return ticks
}

/** Biểu đồ phân tán LP152 / PR0015 theo Mooney (đủ mốc cách nhau 0,5 + đường & phương trình hồi quy). */
export function Lp152Chart({ historyRows, refRows, regression }: Props) {
  const refData: PlotPoint[] = refRows.map((r) => ({
    mooney: r.mooney,
    lp152: r.lp152_g_per_tan,
    label: `Bảng chuẩn (${r.csr} ${r.nguon})`,
  }))
  const histData: PlotPoint[] = historyRows
    .filter((r) => r.mooney != null)
    .map((r) => ({
      mooney: r.mooney as number,
      lp152: r.lp152,
      label: `${r.ma_ho} · ${r.ngay_danh_dong.split("-").reverse().join("/")}`,
    }))

  const allX = [...refData.map((d) => d.mooney), ...histData.map((d) => d.mooney)]
  if (allX.length === 0) {
    return <p className="py-8 text-center text-sm text-slate-500">Chưa có dữ liệu bảng chuẩn hoặc lịch sử nhập LP152 / PR0015 cho nhóm này.</p>
  }

  const xTicks = buildHalfStepTicks(allX)
  const minX = xTicks[0]
  const maxX = xTicks[xTicks.length - 1]

  // Sinh các điểm đường hồi quy theo đúng bước 0,5 để rê chuột mốc nào cũng xem được liều dự đoán
  const lineData: PlotPoint[] = regression
    ? xTicks.map((x) => ({ mooney: x, lp152: regression.predict(x), label: "Đường hồi quy" }))
    : []

  const minWidth = Math.max(640, xTicks.length * 36)

  return (
    <div className="space-y-2">
      {regression && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-xs">
          <span className="font-bold text-amber-900">
            Phương trình hồi quy: <span className="font-code text-amber-800">{regression.equation}</span>
          </span>
          <span className="font-semibold text-amber-800">R² = {regression.r2.toFixed(4)}</span>
          <span className="text-amber-700">n = {regression.n} điểm · bước độ nhớt 0,5</span>
        </div>
      )}
      <div className="overflow-x-auto">
        <div className="h-80" style={{ minWidth }}>
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 12, right: 20, bottom: 26, left: 6 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis
                type="number"
                dataKey="mooney"
                name="Mooney"
                domain={[minX, maxX]}
                ticks={xTicks}
                interval={0}
                tickFormatter={fmtMooney}
                angle={-35}
                textAnchor="end"
                height={48}
                tick={{ fontSize: 10 }}
              />
              <YAxis type="number" dataKey="lp152" name="Liều (g/tấn)" domain={[0, "auto"]} tick={{ fontSize: 11 }} width={48} />
              <Tooltip
                cursor={{ strokeDasharray: "3 3" }}
                formatter={(v: unknown, name: unknown) => [Number(v).toLocaleString("vi-VN", { maximumFractionDigits: 2 }), String(name)]}
              />
              <Legend wrapperStyle={{ fontSize: 12, paddingTop: 6 }} />
              {refData.length > 0 && <Scatter name="Bảng chuẩn" data={refData} fill="#0284c7" />}
              {histData.length > 0 && <Scatter name="Thực tế hồ" data={histData} fill="#2f5d52" />}
              {lineData.length > 0 && (
                <Scatter
                  name="Đường hồi quy"
                  data={lineData}
                  fill="#d97706"
                  line={{ stroke: "#d97706", strokeWidth: 2, strokeDasharray: "6 4" }}
                  lineType="joint"
                  legendType="plainline"
                  shape={() => <g />}
                />
              )}
            </ScatterChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  )
}
