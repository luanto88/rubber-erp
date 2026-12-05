"use client"

import { useEffect, useRef, useState } from "react"
import {
  File as FileIcon,
  FileArchive,
  FileImage,
  FileSpreadsheet,
  FileText,
  Loader2,
  Paperclip,
  X,
} from "lucide-react"
import {
  OPERATION_NOTE_MAX_FILES,
  formatAttachmentSize,
  getAttachmentExtension,
  getErrorMessage,
  uploadOperationNoteFile,
  type OperationNoteAttachment,
} from "@/lib/operation-notes"
import { buildStorageDownloadUrl } from "@/lib/storage-download"

export function getNoteFileVisual(nameOrUrl: string) {
  const ext = getAttachmentExtension(nameOrUrl)
  if (ext === "pdf") {
    return { Icon: FileText, tone: "bg-rose-50 text-rose-600", label: "PDF" }
  }
  if (ext === "xls" || ext === "xlsx" || ext === "csv") {
    return { Icon: FileSpreadsheet, tone: "bg-emerald-50 text-emerald-600", label: ext.toUpperCase() }
  }
  if (ext === "doc" || ext === "docx") {
    return { Icon: FileText, tone: "bg-blue-50 text-blue-600", label: ext.toUpperCase() }
  }
  if (ext === "ppt" || ext === "pptx") {
    return { Icon: FileText, tone: "bg-orange-50 text-orange-600", label: ext.toUpperCase() }
  }
  if (ext === "zip" || ext === "rar" || ext === "7z") {
    return { Icon: FileArchive, tone: "bg-amber-50 text-amber-600", label: ext.toUpperCase() }
  }
  if (ext === "png" || ext === "jpg" || ext === "jpeg" || ext === "webp" || ext === "gif") {
    return { Icon: FileImage, tone: "bg-violet-50 text-violet-600", label: ext.toUpperCase() }
  }
  return { Icon: FileIcon, tone: "bg-slate-100 text-slate-600", label: ext ? ext.toUpperCase() : "FILE" }
}

type NoteFilePickerProps = {
  factoryId: string | null
  attachments: OperationNoteAttachment[]
  onChange: (attachments: OperationNoteAttachment[]) => void
  compact?: boolean
  onUploadingChange?: (uploading: boolean) => void
}

/**
 * Chọn/upload nhiều tệp đính kèm (PDF, Word, Excel, ZIP, TXT...) cho 1 ghi chú
 * (tối đa OPERATION_NOTE_MAX_FILES tệp, mỗi tệp <= 20MB).
 * Dùng chung cho widget Dashboard và modal thêm/sửa ở /dashboard/notes.
 */
export function NoteFilePicker({
  factoryId,
  attachments,
  onChange,
  compact = false,
  onUploadingChange,
}: NoteFilePickerProps) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    onUploadingChange?.(uploading)
  }, [uploading, onUploadingChange])

  const remaining = OPERATION_NOTE_MAX_FILES - attachments.length

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList?.length) return
    if (!factoryId) {
      setError("Chưa xác định được nhà máy để tải tệp.")
      return
    }
    if (remaining <= 0) {
      setError(`Tối đa ${OPERATION_NOTE_MAX_FILES} tệp đính kèm mỗi ghi chú.`)
      return
    }
    const files = Array.from(fileList).slice(0, remaining)
    setUploading(true)
    setError(null)
    try {
      const uploaded = await Promise.all(files.map((file) => uploadOperationNoteFile(factoryId, file)))
      onChange([...attachments, ...uploaded])
    } catch (err) {
      setError(getErrorMessage(err, "Không tải được tệp đính kèm."))
    } finally {
      setUploading(false)
    }
  }

  return (
    <div>
      <div className={compact ? "flex flex-wrap items-center gap-1.5" : "space-y-1.5"}>
        {attachments.map((att, i) => {
          const { Icon, tone } = getNoteFileVisual(att.name || att.url)
          const sizeLabel = formatAttachmentSize(att.size)
          const downloadUrl = buildStorageDownloadUrl(att.url, att.name)

          if (compact) {
            return (
              <div
                key={`${att.url}-${i}`}
                className="inline-flex max-w-full items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2 py-1 text-[11px] shadow-2xs"
              >
                <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-md ${tone}`}>
                  <Icon size={11} />
                </span>
                <a
                  href={downloadUrl || att.url}
                  target="_blank"
                  rel="noreferrer"
                  title={att.name}
                  className="max-w-[140px] truncate font-semibold text-slate-700 hover:text-emerald-700 hover:underline"
                >
                  {att.name}
                </a>
                <button
                  type="button"
                  onClick={() => onChange(attachments.filter((_, idx) => idx !== i))}
                  className="rounded-full p-0.5 text-slate-400 transition hover:bg-slate-100 hover:text-red-600"
                  aria-label={`Xóa tệp ${att.name}`}
                >
                  <X size={11} />
                </button>
              </div>
            )
          }

          return (
            <div
              key={`${att.url}-${i}`}
              className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2"
            >
              <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg ${tone}`}>
                <Icon size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <a
                  href={downloadUrl || att.url}
                  target="_blank"
                  rel="noreferrer"
                  title={att.name}
                  className="block truncate text-xs font-bold text-slate-700 hover:text-emerald-700 hover:underline"
                >
                  {att.name}
                </a>
                {sizeLabel && <span className="text-[10px] font-medium text-slate-400">{sizeLabel}</span>}
              </div>
              <button
                type="button"
                onClick={() => onChange(attachments.filter((_, idx) => idx !== i))}
                className="rounded-lg p-1 text-slate-400 transition hover:bg-white hover:text-red-600"
                aria-label={`Xóa tệp ${att.name}`}
              >
                <X size={13} />
              </button>
            </div>
          )
        })}

        {attachments.length < OPERATION_NOTE_MAX_FILES && (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={uploading || !factoryId}
            className={`inline-flex items-center gap-1.5 rounded-xl border border-dashed border-slate-300 font-bold text-slate-500 transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 ${
              compact ? "px-2.5 py-1.5 text-[11px]" : "px-3 py-2 text-xs"
            }`}
            title="Đính kèm tệp (PDF, Word, Excel, ZIP, TXT... tối đa 20MB)"
          >
            {uploading ? <Loader2 size={13} className="animate-spin" /> : <Paperclip size={13} />}
            {uploading ? "Đang tải tệp..." : "Đính kèm tệp"}
          </button>
        )}
      </div>

      {error && <div className="mt-1 text-[11px] font-semibold text-red-600">{error}</div>}

      <input
        ref={inputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleFiles(e.target.files)
          e.target.value = ""
        }}
      />
    </div>
  )
}
