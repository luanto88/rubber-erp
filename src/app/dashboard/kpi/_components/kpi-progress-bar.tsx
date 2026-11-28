"use client"

// Thanh tiến độ dùng riêng cho module KPI (U11, 2026-11-28 — người dùng duyệt mockup
// cung_cap_dl/kpi_ui_mockup.html): rãnh là MỘT dải gradient đỏ nhạt → vàng → xanh lá trải
// suốt 100%, phần đã làm chỉ lộ tới đúng % ⇒ đầu thanh mang đúng màu của mức hoàn thành
// (30% dừng ở đỏ cam, 60% ở vàng, 100% ở xanh). Số % đổi màu theo dải: < 50 đỏ, 50–84 vàng, ≥ 85 xanh.
// Chỉ dùng trong /dashboard/kpi/* — không đụng design system chung.

const GRADIENT = "linear-gradient(90deg, #f8a5a5 0%, #f9c97a 45%, #a7e0b8 75%, #5cc79a 100%)"

/** Màu chữ / màu nền nhạt theo mức hoàn thành (giữ export cũ cho nơi khác trong module KPI). */
export function kpiProgressColor(pct: number): { solid: string; soft: string } {
  const p = Math.max(0, Math.min(100, pct))
  if (p >= 85) return { solid: "#2f8f66", soft: "#ecfdf3" }
  if (p >= 50) return { solid: "#b7791f", soft: "#fffbeb" }
  return { solid: "#c2413b", soft: "#fef2f2" }
}

export function KpiProgressBar({
  percent,
  size = "sm",
  showLabel = true,
}: {
  percent: number
  size?: "sm" | "md"
  showLabel?: boolean
}) {
  const pct = Math.max(0, Math.min(100, Math.round(percent)))
  const { solid } = kpiProgressColor(pct)
  const height = size === "md" ? "h-3" : "h-[7px]"

  return (
    <div className="flex w-full items-center gap-2">
      <div className={`relative ${height} w-full overflow-hidden rounded-full bg-[#eef0f4]`}>
        {pct > 0 && (
          <div
            className="h-full rounded-full transition-[width] duration-500 ease-out"
            style={{
              width: `${pct}%`,
              backgroundImage: GRADIENT,
              // Dải gradient luôn rộng bằng cả rãnh ⇒ đầu thanh lấy đúng màu tại vị trí pct.
              backgroundSize: `${(10000 / pct).toFixed(1)}% 100%`,
            }}
          />
        )}
      </div>
      {showLabel && (
        <span className="w-9 shrink-0 text-right text-[11px] font-extrabold tabular-nums" style={{ color: solid }}>
          {pct}%
        </span>
      )}
    </div>
  )
}
