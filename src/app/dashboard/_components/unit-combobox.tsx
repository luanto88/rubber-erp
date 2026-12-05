"use client"

// Ô Đơn vị tính dùng chung: gõ tự do + danh sách gợi ý ĐVT đang dùng trong danh mục vật tư của nhà máy.
// Danh sách nổi qua portal + position:fixed để không bị cắt trong modal / bảng cuộn.
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Plus } from "lucide-react"
import { supabase } from "@/lib/supabase"
import { normalizeSearchText } from "@/lib/text-normalize"
import { buildUnitOptions, loadUnitOptions } from "@/lib/unit-options"

type Props = {
  factoryId: string | null
  value: string
  onChange: (value: string) => void
  className?: string
  placeholder?: string
  disabled?: boolean
  autoFocus?: boolean
}

export function UnitCombobox({ factoryId, value, onChange, className = "", placeholder = "Cái, Bộ, Kg, Lít...", disabled, autoFocus }: Props) {
  const [options, setOptions] = useState<string[]>(() => buildUnitOptions([]))
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [pos, setPos] = useState({ top: 0, left: 0, width: 220, maxHeight: 240 })
  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!factoryId) return
    let alive = true
    void loadUnitOptions(supabase, factoryId).then((o) => { if (alive) setOptions(o) })
    return () => { alive = false }
  }, [factoryId])

  const q = normalizeSearchText(value)
  const filtered = useMemo(() => {
    if (!q) return options.slice(0, 50)
    return options.filter((o) => normalizeSearchText(o).includes(q)).slice(0, 50)
  }, [options, q])
  const exact = options.some((o) => normalizeSearchText(o) === q)
  const showNew = !!value.trim() && !exact

  const place = useCallback(() => {
    const el = inputRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const below = window.innerHeight - r.bottom - 12
    const above = r.top - 12
    const up = below < 180 && above > below
    const maxHeight = Math.max(140, Math.min(260, (up ? above : below) - 6))
    setPos({ top: up ? r.top - maxHeight - 6 : r.bottom + 4, left: r.left, width: Math.max(r.width, 200), maxHeight })
  }, [])

  useEffect(() => {
    if (!open) return
    place()
    const onScroll = () => place()
    const onDown = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node
      if (inputRef.current?.contains(t) || panelRef.current?.contains(t)) return
      setOpen(false)
    }
    window.addEventListener("resize", onScroll)
    window.addEventListener("scroll", onScroll, true)
    document.addEventListener("mousedown", onDown)
    document.addEventListener("touchstart", onDown)
    return () => {
      window.removeEventListener("resize", onScroll)
      window.removeEventListener("scroll", onScroll, true)
      document.removeEventListener("mousedown", onDown)
      document.removeEventListener("touchstart", onDown)
    }
  }, [open, place])

  const pick = (v: string) => {
    onChange(v)
    setOpen(false)
    setActive(-1)
  }

  return (
    <>
      <input
        ref={inputRef}
        value={value}
        disabled={disabled}
        autoFocus={autoFocus}
        placeholder={placeholder}
        autoComplete="off"
        className={className}
        onFocus={() => setOpen(true)}
        onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(-1) }}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) { setOpen(true); return }
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, filtered.length - 1)) }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, -1)) }
          else if (e.key === "Enter" && open && active >= 0 && filtered[active]) { e.preventDefault(); pick(filtered[active]) }
          else if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false) }
          else if (e.key === "Tab") setOpen(false)
        }}
      />
      {open && !disabled && typeof document !== "undefined" && (filtered.length > 0 || showNew) &&
        createPortal(
          <div
            ref={panelRef}
            style={{ position: "fixed", top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight, zIndex: 300 }}
            className="overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl"
          >
            {showNew && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(value.trim())}
                className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-sm font-semibold text-emerald-700 hover:bg-emerald-50"
              >
                <Plus size={13} /> Dùng đơn vị mới: “{value.trim()}”
              </button>
            )}
            {filtered.map((o, i) => (
              <button
                key={o}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(o)}
                className={`block w-full px-3 py-1.5 text-left text-sm ${i === active ? "bg-slate-100" : "hover:bg-slate-50"} ${o === value ? "font-bold text-emerald-700" : "text-slate-700"}`}
              >
                {o}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  )
}
