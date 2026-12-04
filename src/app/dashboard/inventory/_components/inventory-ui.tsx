"use client"

import Link from "next/link"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Check, ChevronDown, Plus, type LucideIcon } from "lucide-react"

type MultiSelectOption = {
  value: string
  label: string
  meta?: string
}

type MultiSelectFieldProps = {
  label: string
  options: MultiSelectOption[]
  selectedValues: string[]
  onChange: (values: string[]) => void
  placeholder?: string
  disabled?: boolean
}

type CompactItemSelectorCardProps = {
  code: string
  name: string
  stockText: string
  breakdownText?: string | null
  /** Mã kho chứa vật tư (trong các kho đang chọn) — hiện góc phải dưới thẻ. */
  warehouseText?: string | null
  selected: boolean
  onToggle: () => void
}

const INPUT_CLASS =
  "h-10 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none transition-colors focus:border-emerald-500"

function shouldAlignPopoverRight(el: HTMLElement | null) {
  if (!el || typeof window === "undefined") return false
  const rect = el.getBoundingClientRect()
  const minWidth = window.innerWidth >= 640 ? 300 : 280
  const popoverWidth = Math.min(Math.max(rect.width, minWidth), window.innerWidth - 32)
  const overflowsRight = rect.left + popoverWidth > window.innerWidth - 16
  if (!overflowsRight) return false
  const fitsRightAligned = rect.right - popoverWidth >= 16
  return fitsRightAligned || rect.right > window.innerWidth - rect.left
}

function getSummaryText(options: MultiSelectOption[], selectedValues: string[], placeholder: string) {
  if (selectedValues.length === 0) return placeholder

  const selectedLabels = options
    .filter((option) => selectedValues.includes(option.value))
    .map((option) => option.label)

  if (selectedLabels.length <= 2) {
    return selectedLabels.join(", ")
  }

  return `${selectedLabels.length} mục đã chọn`
}

export function MultiSelectField({
  label,
  options,
  selectedValues,
  onChange,
  placeholder = "Tất cả",
  disabled = false,
}: MultiSelectFieldProps) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  const [alignRight, setAlignRight] = useState(false)
  const [searchTerm, setSearchTerm] = useState("")

  useEffect(() => {
    if (!open) return

    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false)
        setSearchTerm("")
      }
    }

    const handleResize = () => {
      setAlignRight(shouldAlignPopoverRight(rootRef.current))
    }

    document.addEventListener("pointerdown", handlePointerDown)
    window.addEventListener("resize", handleResize)
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown)
      window.removeEventListener("resize", handleResize)
    }
  }, [open])

  const toggleValue = (value: string) => {
    if (selectedValues.includes(value)) {
      onChange(selectedValues.filter((entry) => entry !== value))
      return
    }

    onChange([...selectedValues, value])
  }

  const summaryText = getSummaryText(options, selectedValues, placeholder)
  const allSelected = options.length > 0 && selectedValues.length === options.length
  const normalizedSearch = searchTerm.trim().toLowerCase()
  const filteredOptions = useMemo(() => {
    if (!normalizedSearch) return options

    return options.filter((option) => {
      const haystacks = [option.label, option.meta || ""]
      return haystacks.some((value) => value.toLowerCase().includes(normalizedSearch))
    })
  }, [normalizedSearch, options])

  return (
    // z-index nâng lên khi mở (thay vì cố định z-[70] cho mọi instance) — 2 MultiSelectField xếp
    // chồng theo chiều dọc (vd "Phân loại vật tư" trên "Mã vật tư" ở màn hẹp) có cùng z-index tĩnh
    // sẽ để phần tử đứng sau trong DOM (Mã vật tư) đè lên dropdown đang mở của phần tử đứng trước.
    <div ref={rootRef} className={`relative ${open ? "z-[130]" : "z-[70]"}`}>
      <label className="mb-1.5 block text-xs font-bold text-slate-600">{label}</label>
      <div className="group relative z-[70]">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            if (disabled) return
            if (open) {
              setSearchTerm("")
              setOpen(false)
              return
            }
            setAlignRight(shouldAlignPopoverRight(rootRef.current))
            setOpen(true)
          }}
          className={`${INPUT_CLASS} flex cursor-pointer items-center justify-between gap-2 ${
            disabled ? "pointer-events-none bg-slate-100 text-slate-400" : "bg-white text-slate-700"
          }`}
        >
          <span className="min-w-0 truncate">{summaryText}</span>
          <ChevronDown size={16} className={`shrink-0 text-slate-400 transition ${open ? "rotate-180" : ""}`} />
        </button>

        {open ? (
          <div
            className={`absolute top-full z-[120] mt-2 w-full min-w-[280px] sm:min-w-[300px] max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-white p-3 shadow-xl ${
              alignRight ? "right-0" : "left-0"
            }`}
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onChange(options.map((option) => option.value))}
                className="shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-bold text-emerald-700 hover:bg-emerald-50"
              >
                Chọn tất cả
              </button>
              <button
                type="button"
                onClick={() => onChange([])}
                className="shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-bold text-slate-600 hover:bg-slate-100"
              >
                Bỏ chọn
              </button>
            </div>

            <div className="mb-2">
              <input
                type="text"
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
                placeholder={`Tìm nhanh ${label.toLowerCase()}...`}
                className={INPUT_CLASS}
              />
            </div>

            <div className="max-h-64 space-y-2 overflow-y-auto overflow-x-hidden pr-1">
              {options.length === 0 ? (
                <div className="rounded-xl bg-slate-50 px-3 py-3 text-sm text-slate-500">Chưa có dữ liệu để chọn.</div>
              ) : filteredOptions.length === 0 ? (
                <div className="rounded-xl bg-slate-50 px-3 py-3 text-sm text-slate-500">Không tìm thấy mục phù hợp.</div>
              ) : (
                filteredOptions.map((option) => {
                  const checked = selectedValues.includes(option.value)
                  return (
                    <label
                      key={option.value}
                      className={`flex min-w-0 cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2 transition ${
                        checked ? "border-emerald-200 bg-emerald-50" : "border-slate-200 hover:border-slate-300"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleValue(option.value)}
                        className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-sm font-semibold text-slate-700">{option.label}</span>
                        {option.meta ? <span className="block break-words text-xs text-slate-500">{option.meta}</span> : null}
                      </span>
                    </label>
                  )
                })
              )}
            </div>

            {allSelected ? (
              <div className="mt-2 text-right text-xs font-semibold text-emerald-700">Đang chọn toàn bộ danh sách</div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}

export function CompactItemSelectorCard({
  code,
  name,
  stockText,
  breakdownText,
  warehouseText,
  selected,
  onToggle,
}: CompactItemSelectorCardProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      title={`${code} — ${name}${warehouseText ? ` (${warehouseText})` : ""}`}
      className={`relative flex min-h-[76px] min-w-0 flex-col rounded-xl border p-2 text-left transition-all duration-150 hover:-translate-y-0.5 hover:shadow-md ${
        selected
          ? "border-emerald-500 bg-emerald-50 shadow-sm"
          : "border-slate-200 bg-white hover:border-emerald-300 hover:bg-emerald-50/40"
      }`}
    >
      <div
        className={`absolute right-1.5 top-1.5 rounded-full p-0.5 ${
          selected ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-400"
        }`}
      >
        <Check size={10} />
      </div>

      <div className="min-w-0 pr-5">
        <div className="truncate text-xs font-bold text-slate-800">{code}</div>
        <div className="mt-0.5 truncate text-[11px] text-slate-600">{name}</div>
      </div>
      <div className="mt-auto flex min-w-0 items-end justify-between gap-1 pt-1">
        <div className="min-w-0">
          <div className="truncate text-[10px] font-semibold text-slate-500">{stockText}</div>
          {breakdownText ? <div className="truncate text-[10px] text-slate-400">{breakdownText}</div> : null}
        </div>
        {warehouseText ? (
          <span className="max-w-[55%] shrink-0 truncate rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">
            {warehouseText}
          </span>
        ) : null}
      </div>
    </button>
  )
}

export function AddItemButton({
  disabled,
  onClick,
}: {
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title="Thêm mới"
      className="inline-flex h-[42px] items-center justify-center gap-0 sm:gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 sm:px-4 text-sm font-bold text-emerald-700 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <Plus size={16} />
      <span className="hidden sm:inline">Thêm mới</span>
    </button>
  )
}

// ─── Nút thao tác thống nhất toàn module Kho (kiểu "viên thuốc" nền nhạt + viền + icon) ───
// Bảng màu viết LITERAL (không ghép chuỗi `bg-${tone}-50`) để Tailwind JIT nhận diện được class.
export type InventoryActionTone = "emerald" | "amber" | "sky" | "violet" | "rose" | "slate" | "indigo" | "teal"

const ACTION_TONE_CLASS: Record<InventoryActionTone, string> = {
  emerald: "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 hover:border-emerald-300",
  amber: "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 hover:border-amber-300",
  sky: "border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 hover:border-sky-300",
  violet: "border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100 hover:border-violet-300",
  rose: "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 hover:border-rose-300",
  slate: "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 hover:border-slate-300",
  indigo: "border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 hover:border-indigo-300",
  teal: "border-teal-200 bg-teal-50 text-teal-700 hover:bg-teal-100 hover:border-teal-300",
}

type ActionBaseProps = {
  icon: LucideIcon
  label: string
  tone?: InventoryActionTone
  /** "md" = nút header (icon + chữ); "sm" = nút có chữ trong dòng bảng; "icon" = nút tròn chỉ icon. */
  size?: "md" | "sm" | "icon"
  disabled?: boolean
  title?: string
  className?: string
}

function actionClassName(tone: InventoryActionTone, size: "md" | "sm" | "icon", className?: string) {
  const base =
    "inline-flex min-w-0 shrink-0 items-center justify-center rounded-full border font-bold transition-colors " +
    "disabled:pointer-events-none disabled:opacity-45 " +
    ACTION_TONE_CLASS[tone]
  // "md": nút đầu trang — trên mobile chữ được xuống dòng trong nút (nút tự cao lên), từ md giữ 1 dòng.
  const sizing =
    size === "icon"
      ? "h-8 w-8"
      : size === "sm"
        ? "h-8 gap-1 px-3 text-xs"
        : "min-h-9 gap-1.5 px-4 py-1.5 text-sm"
  return `${base} ${sizing}${className ? ` ${className}` : ""}`
}

// Không bao giờ cắt chữ ("…") trên nút: nút "sm" (trong bảng có cuộn ngang) giữ 1 dòng,
// nút "md" cho xuống dòng trên mobile.
function actionLabelClassName(size: "md" | "sm") {
  return size === "sm" ? "whitespace-nowrap" : "text-center leading-tight md:whitespace-nowrap"
}

export function InventoryActionButton({
  icon: Icon,
  label,
  tone = "slate",
  size = "md",
  disabled,
  title,
  className,
  onClick,
  type = "button",
}: ActionBaseProps & { onClick?: () => void; type?: "button" | "submit" }) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title ?? label}
      aria-label={label}
      className={actionClassName(tone, size, className)}
    >
      <Icon size={size === "md" ? 16 : size === "sm" ? 13 : 15} strokeWidth={2.4} />
      {size === "icon" ? null : <span className={actionLabelClassName(size)}>{label}</span>}
    </button>
  )
}

export function InventoryActionLink({
  icon: Icon,
  label,
  tone = "slate",
  size = "md",
  title,
  className,
  href,
  target,
}: ActionBaseProps & { href: string; target?: "_blank" }) {
  return (
    <Link
      href={href}
      target={target}
      title={title ?? label}
      aria-label={label}
      className={actionClassName(tone, size, className)}
    >
      <Icon size={size === "md" ? 16 : size === "sm" ? 13 : 15} strokeWidth={2.4} />
      {size === "icon" ? null : <span className={actionLabelClassName(size)}>{label}</span>}
    </Link>
  )
}

/**
 * Cụm nút hành động cân đối trên mọi màn hình — KHÔNG BAO GIỜ cắt chữ trên nút:
 * - Mobile: lưới 2 cột, mỗi nút chiếm trọn ô; số nút lẻ thì nút cuối trải 2 cột; chữ dài xuống dòng trong nút.
 * - Từ md: các nút xếp hàng ngang canh phải, rộng theo chữ; không đủ chỗ thì tự xuống hàng sau.
 */
export const INVENTORY_ACTION_BAR_CLASS =
  "grid w-full grid-cols-2 gap-2 [&>*]:w-full [&>*:last-child:nth-child(odd)]:col-span-2 " +
  "md:flex md:w-auto md:flex-wrap md:items-center md:justify-end md:[&>*]:w-auto"

export function InventoryActionBar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={`${INVENTORY_ACTION_BAR_CLASS}${className ? ` ${className}` : ""}`}>{children}</div>
}
