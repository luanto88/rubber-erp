"use client"

// Thẻ "Tệp tài liệu" dùng chung (chuẩn 2026-12-15, rule 29 mục L): Tạo tài liệu ISO, Thực hiện hồ sơ ISO,
// Soạn thảo văn bản, Upload văn bản ký tay. Vị trí: CỘT PHẢI — màn tạo mới là thẻ đầu tiên (mobile lên
// đầu trang), màn chi tiết đứng sau "Trạng thái" + "Hành động ký".
// Thẻ KHÔNG tự tải lên: trang nhận file qua onPick rồi tự xử lý (upload / auto-fill tên).
import { useRef, useState, type DragEvent, type ReactNode } from "react"
import { Eye, FileText, Loader2, Plus, Upload, X } from "lucide-react"

export const DOC_FILE_ACCEPT =
  ".pdf,.docx,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

export function fileExtOf(name: string | null | undefined): string {
  const clean = String(name || "").split("?")[0]
  const ext = clean.includes(".") ? clean.split(".").pop() || "" : ""
  return ext.toLowerCase()
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return ""
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function DocFileCard({
  id,
  title = "Tệp tài liệu",
  formats = "PDF · DOCX · XLSX",
  accept = DOC_FILE_ACCEPT,
  hint,
  fileName,
  fileMeta,
  fileNote,
  canChange = true,
  uploading = false,
  onPick,
  onView,
  onRemove,
  emptyText = "Chọn hoặc kéo thả file",
  readOnlyEmptyText = "Chưa có tệp",
  children,
  className = "",
}: {
  id?: string
  title?: string
  formats?: string
  accept?: string
  /** Dòng gợi ý dưới vùng chọn file (vd "Tên file tự điền tên & mã nếu đang trống"). */
  hint?: ReactNode
  /** Tên file đang có; trống ⇒ trạng thái chưa có file. */
  fileName?: string | null
  /** Dòng phụ dưới tên (dung lượng, ngày tải…). */
  fileMeta?: ReactNode
  /** Nhãn nhỏ cạnh tên (vd "Đã ký PAdES"). */
  fileNote?: ReactNode
  /** Được chọn / thay file. */
  canChange?: boolean
  uploading?: boolean
  onPick?: (file: File) => void
  onView?: () => void
  /** Có ⇒ hiện nút "Gỡ" (chỉ nên truyền khi file chưa lưu). */
  onRemove?: () => void
  emptyText?: string
  readOnlyEmptyText?: string
  /** Phần riêng của từng màn: Cài đặt vị trí ký, Tự chuyển PDF, hồ sơ con… */
  children?: ReactNode
  className?: string
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)
  const ext = fileExtOf(fileName)
  const hasFile = !!fileName
  const picking = canChange && !!onPick

  const openPicker = () => {
    if (!picking || uploading) return
    inputRef.current?.click()
  }
  const onDrop = (e: DragEvent) => {
    if (!picking) return
    e.preventDefault()
    setDragOver(false)
    const f = e.dataTransfer.files?.[0]
    if (f && !uploading) onPick?.(f)
  }
  const dragProps = picking
    ? {
        onDragOver: (e: DragEvent) => { e.preventDefault(); setDragOver(true) },
        onDragLeave: () => setDragOver(false),
        onDrop,
      }
    : {}

  const actionCount = (onView ? 1 : 0) + (picking ? 1 : 0) + (onRemove && canChange ? 1 : 0)

  return (
    <div id={id} className={`w-full overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-sm ${className}`}>
      <div className="flex items-center gap-2.5 border-b border-slate-100 bg-slate-50/80 px-4 py-3">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-sky-100 text-sky-800">
          <FileText size={16} />
        </span>
        <h2 className="min-w-0 truncate text-sm font-extrabold text-slate-800">{title}</h2>
        <span className="ml-auto shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold uppercase text-slate-600">
          {hasFile && ext ? ext : formats}
        </span>
      </div>

      <div className="space-y-3 p-4" {...dragProps}>
        {picking && (
          <input
            ref={inputRef}
            type="file"
            accept={accept}
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) onPick?.(f)
              e.target.value = ""
            }}
          />
        )}

        {hasFile ? (
          <>
            <div className={`flex items-center gap-3 rounded-xl border p-2.5 transition-colors ${dragOver ? "border-brand-500 bg-brand-100/60" : "border-brand-200 bg-brand-50/60"}`}>
              <span className="grid h-10 w-9 shrink-0 place-items-center rounded-md border border-brand-200 bg-white text-[10px] font-extrabold uppercase text-brand-800">
                {ext || "file"}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-bold text-slate-800" title={fileName || undefined}>{fileName}</p>
                {(fileMeta || fileNote) && (
                  <p className="truncate text-[11px] text-slate-500">
                    {fileNote && <span className="font-semibold text-brand-800">{fileNote}</span>}
                    {fileNote && fileMeta ? " · " : ""}
                    {fileMeta}
                  </p>
                )}
              </div>
            </div>
            {actionCount > 0 && (
              <div className={`grid gap-2 ${actionCount === 3 ? "grid-cols-3" : actionCount === 2 ? "grid-cols-2" : "grid-cols-1"}`}>
                {onView && (
                  <button type="button" onClick={onView} className={btnCls("neutral")}>
                    <Eye size={14} /> Xem
                  </button>
                )}
                {picking && (
                  <button type="button" onClick={openPicker} disabled={uploading} className={btnCls("neutral")}>
                    {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                    {uploading ? "Đang tải…" : "Thay file"}
                  </button>
                )}
                {onRemove && canChange && (
                  <button type="button" onClick={onRemove} disabled={uploading} className={btnCls("danger")}>
                    <X size={14} /> Gỡ
                  </button>
                )}
              </div>
            )}
          </>
        ) : picking ? (
          <button
            type="button"
            onClick={openPicker}
            disabled={uploading}
            className={`group flex w-full items-center gap-3 rounded-xl border-2 border-dashed px-3 py-3.5 text-left transition-colors disabled:opacity-60 ${
              dragOver ? "border-brand-500 bg-brand-50" : "border-slate-300 bg-white hover:border-brand-500 hover:bg-brand-50/40"
            }`}
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700">
              {uploading ? <Loader2 size={18} className="animate-spin" /> : <Plus size={18} />}
            </span>
            <span className="min-w-0">
              <span className="block text-[13px] font-bold text-slate-700 group-hover:text-brand-800">
                {uploading ? "Đang tải lên…" : emptyText}
              </span>
              {hint && <span className="mt-0.5 block text-[11px] text-slate-400">{hint}</span>}
            </span>
          </button>
        ) : (
          <p className="rounded-xl border border-dashed border-slate-200 px-3 py-3 text-center text-xs text-slate-400">{readOnlyEmptyText}</p>
        )}

        {children}
      </div>
    </div>
  )
}

function btnCls(tone: "neutral" | "danger") {
  return `inline-flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-xl border px-2 text-[13px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
    tone === "danger"
      ? "border-red-200 bg-white text-red-600 hover:border-red-300 hover:bg-red-50"
      : "border-slate-200 bg-white text-slate-700 hover:border-brand-300 hover:bg-brand-50 hover:text-brand-800"
  }`
}
