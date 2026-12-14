"use client"
// Điều hướng bàn phím ↓ / ↑ cho form hồ Mủ nước (giữ nguyên Tab):
// - Ô trong bảng (có data-nav-grid, data-nav-row, data-nav-col): ↓ / ↑ chuyển dòng cùng cột.
// - Ô thông số (có data-nav-seq): ↓ / ↑ chuyển ô kế / ô trước.
// - Bỏ qua select, textarea, date, datetime-local, time, number (mũi tên có tác dụng riêng).
// - Enter (2026-12-14): sang ô nhập kế tiếp theo thứ tự trên màn hình (input / select); textarea giữ xuống dòng,
//   nút bấm giữ nguyên. Ô có datalist: chờ trình duyệt điền gợi ý rồi mới chuyển ô.

import { useCallback, type KeyboardEvent } from "react"

const SKIP_TYPES = new Set(["date", "datetime-local", "time", "month", "week", "number", "checkbox", "radio"])

function focusSelect(el: HTMLElement | null) {
  if (!el) return
  el.focus()
  if (el instanceof HTMLInputElement && el.type !== "number") {
    try { el.select() } catch { /* ignore */ }
  }
}

const ENTER_SKIP_TYPES = new Set(["checkbox", "radio", "button", "submit", "reset", "file", "hidden", "range", "color"])

function isEnterTarget(el: Element): el is HTMLInputElement | HTMLSelectElement {
  if (el instanceof HTMLSelectElement) return !el.disabled
  if (!(el instanceof HTMLInputElement)) return false
  return !el.disabled && !el.readOnly && !ENTER_SKIP_TYPES.has(el.type)
}

function moveToNextField(container: HTMLElement, from: HTMLElement) {
  const list = Array.from(container.querySelectorAll("input, select")).filter(
    (el): el is HTMLInputElement | HTMLSelectElement => isEnterTarget(el) && (el as HTMLElement).offsetParent !== null,
  )
  const idx = list.indexOf(from as HTMLInputElement)
  if (idx < 0) return
  focusSelect(list[idx + 1] || null)
}

export function useArrowNav() {
  return useCallback((e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Enter") {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.nativeEvent.isComposing) return
      const target = e.target as HTMLElement | null
      if (!target || !isEnterTarget(target)) return
      const container = e.currentTarget
      if (target instanceof HTMLInputElement && target.getAttribute("list")) {
        // Để trình duyệt điền gợi ý datalist trước
        setTimeout(() => moveToNextField(container, target), 0)
        return
      }
      e.preventDefault()
      moveToNextField(container, target)
      return
    }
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
