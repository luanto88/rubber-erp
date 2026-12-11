"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { ChevronDown, Search, X } from "lucide-react"

type FilterMultiSelectProps = {
  options: readonly string[] | string[]
  selected: string[]
  onChange: (next: string[]) => void
  placeholder: string
  labels?: Record<string, string>
  className?: string
  searchPlaceholder?: string
  /** Chiếm trọn ô chứa ở mọi khổ màn hình (dùng trong FilterBar layout="grid"), kiểu ô đồng bộ với input. */
  fullWidth?: boolean
}

type MenuPos = {
  top: number
  left: number
  width: number
  maxListHeight: number
  openAbove: boolean
}

export function FilterMultiSelect({
  options,
  selected,
  onChange,
  placeholder,
  labels,
  className = "",
  searchPlaceholder = "Tìm loại...",
  fullWidth = false,
}: FilterMultiSelectProps) {
  const [open, setOpen] = useState(false)
  const [menuPos, setMenuPos] = useState<MenuPos | null>(null)
  const [search, setSearch] = useState("")
  const rootRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const computePos = useCallback((): MenuPos | null => {
    const trigger = rootRef.current
    if (!trigger) return null
    const rect = trigger.getBoundingClientRect()
    const viewportW = window.innerWidth
    const viewportH = window.innerHeight
    const pad = 12
    const gap = 8
    const width = Math.min(Math.max(rect.width, 256), viewportW - pad * 2)
    let left = rect.left
    if (left + width > viewportW - pad) {
      left = Math.max(pad, rect.right - width)
    }
    if (left < pad) left = pad

    // Header của menu (ô tìm + nút Chọn tất cả/Bỏ chọn + padding) khoảng ~104px
    const headerChrome = 108
    const spaceBelow = viewportH - rect.bottom - gap - pad
    const spaceAbove = rect.top - gap - pad
    const openAbove = spaceBelow < 220 && spaceAbove > spaceBelow
    const available = Math.max(160, openAbove ? spaceAbove : spaceBelow)
    const maxListHeight = Math.min(288, Math.max(120, available - headerChrome))
    const top = openAbove ? rect.top - gap : rect.bottom + gap

    return { top, left, width, maxListHeight, openAbove }
  }, [])

  const closeMenu = useCallback(() => {
    setOpen(false)
    setMenuPos(null)
    setSearch("")
  }, [])

  useEffect(() => {
    if (!open) return

    const updatePos = () => {
      setMenuPos(computePos())
    }

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        closeMenu()
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeMenu()
      }
    }

    const focusTimer = window.setTimeout(() => searchRef.current?.focus(), 20)
    document.addEventListener("mousedown", handlePointerDown)
    document.addEventListener("keydown", handleKeyDown)
    window.addEventListener("resize", updatePos)
    window.addEventListener("scroll", updatePos, true)

    return () => {
      window.clearTimeout(focusTimer)
      document.removeEventListener("mousedown", handlePointerDown)
      document.removeEventListener("keydown", handleKeyDown)
      window.removeEventListener("resize", updatePos)
      window.removeEventListener("scroll", updatePos, true)
    }
  }, [open, computePos, closeMenu])

  const filteredOptions = useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (!needle) return [...options]
    return options.filter((option) => (labels?.[option] || option).toLowerCase().includes(needle))
  }, [labels, options, search])

  const summary = useMemo(() => {
    if (selected.length === 0) return placeholder
    if (selected.length === 1) return labels?.[selected[0]] || selected[0]
    return `${selected.length} mục đã chọn`
  }, [labels, placeholder, selected])

  const toggleOption = (option: string) => {
    if (selected.includes(option)) {
      onChange(selected.filter((item) => item !== option))
      return
    }
    onChange([...selected, option])
  }

  const menuNode =
    open && menuPos && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={menuRef}
            style={{
              position: "fixed",
              left: menuPos.left,
              top: menuPos.top,
              width: menuPos.width,
              transform: menuPos.openAbove ? "translateY(-100%)" : undefined,
            }}
            className="z-[9999] rounded-2xl border border-slate-200 bg-white p-2 shadow-2xl"
          >
            <div className="mb-2 flex items-center gap-2 rounded-xl border border-slate-200 px-2 py-1.5">
              <Search size={14} className="shrink-0 text-slate-400" />
              <input
                ref={searchRef}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={searchPlaceholder}
                className="w-full bg-transparent text-sm outline-none"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            <div className="mb-2 flex items-center justify-between px-1 text-xs">
              <button
                type="button"
                onClick={() => onChange([...options])}
                className="font-bold text-emerald-700 hover:text-emerald-800"
              >
                Chọn tất cả
              </button>
              <button
                type="button"
                onClick={() => onChange([])}
                className="font-bold text-slate-500 hover:text-slate-700"
              >
                Bỏ chọn
              </button>
            </div>

            <div style={{ maxHeight: menuPos.maxListHeight }} className="space-y-1 overflow-y-auto">
              {filteredOptions.length === 0 ? (
                <div className="rounded-xl px-3 py-4 text-center text-sm text-slate-400">Không có lựa chọn</div>
              ) : (
                filteredOptions.map((option) => {
                  const checked = selected.includes(option)
                  return (
                    <label
                      key={option}
                      className={`flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm transition-colors ${
                        checked ? "bg-emerald-50 text-emerald-700" : "hover:bg-slate-50"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleOption(option)}
                        className="h-4 w-4 shrink-0 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      <span className="min-w-0 break-words">{labels?.[option] || option}</span>
                    </label>
                  )
                })
              )}
            </div>
          </div>,
          document.body,
        )
      : null

  return (
    <div
      ref={rootRef}
      className={`relative w-full min-w-0 ${fullWidth ? "" : "sm:w-auto sm:min-w-52"} ${className}`}
    >
      <button
        type="button"
        onClick={() => {
          if (open) {
            closeMenu()
            return
          }
          setMenuPos(computePos())
          setOpen(true)
        }}
        className={`flex w-full items-center justify-between gap-3 bg-white px-3 text-sm text-slate-700 outline-none transition-colors hover:border-slate-400 focus:border-emerald-500 ${
          fullWidth ? "rounded-lg border border-slate-200 py-2" : "rounded-xl border border-slate-300 py-1.5"
        }`}
      >
        <span className={`truncate text-left ${selected.length === 0 ? "text-slate-400" : ""}`}>{summary}</span>
        <ChevronDown size={15} className={`shrink-0 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {menuNode}
    </div>
  )
}
