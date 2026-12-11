"use client"
// Điều hướng bàn phím ↓ / ↑ cho form hồ Mủ nước (giữ nguyên Tab):
// - Ô trong bảng (có data-nav-grid, data-nav-row, data-nav-col): ↓ / ↑ chuyển dòng cùng cột.
// - Ô thông số (có data-nav-seq): ↓ / ↑ chuyển ô kế / ô trước.
// - Bỏ qua select, textarea, date, datetime-local, time, number (mũi tên có tác dụng riêng).

import { useCallback, type KeyboardEvent } from "react"

const SKIP_TYPES = new Set(["date", "datetime-local", "time", "month", "week", "number", "checkbox", "radio"])

function focusSelect(el: HTMLElement | null) {
  if (!el) return
  el.focus()
  if (el instanceof HTMLInputElement && el.type !== "number") {
    try { el.select() } catch { /* ignore */ }
  }
}

export function useArrowNav() {
  return useCallback((e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const target = e.target as HTMLElement | null
    if (!target || !(target instanceof HTMLInputElement)) return
    if (SKIP_TYPES.has(target.type)) return
    // Ô có datalist (Vị trí hồ): cho trình duyệt xử lý chọn gợi ý
    if (target.getAttribute("list")) return

    const dir = e.key === "ArrowDown" ? 1 : -1
    const container = e.currentTarget

    const grid = target.dataset.navGrid
    if (grid) {
      const row = Number(target.dataset.navRow)
      const col = target.dataset.navCol
      if (!Number.isFinite(row) || !col) return
      const selector = `input[data-nav-grid="${grid}"][data-nav-row="${row + dir}"][data-nav-col="${col}"]:not(:disabled)`
      const next = container.querySelector<HTMLElement>(selector)
      if (next) {
        e.preventDefault()
        focusSelect(next)
      }
      return
    }

    if ("navSeq" in target.dataset) {
      const list = Array.from(container.querySelectorAll<HTMLElement>("input[data-nav-seq]:not(:disabled)"))
      const idx = list.indexOf(target)
      if (idx < 0) return
      const next = list[idx + dir]
      if (next) {
        e.preventDefault()
        focusSelect(next)
      }
    }
  }, [])
}
