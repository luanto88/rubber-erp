"use client"
/* eslint-disable @next/next/no-img-element */

import { memo } from "react"
import { Download, ExternalLink, Pencil, Share2, Trash2, Users } from "lucide-react"
import { formatDateDisplay } from "@/lib/date-utils"
import {
  formatAttachmentSize,
  getAttachmentExtension,
  notePastelBg,
  type OperationNote,
} from "@/lib/operation-notes"
import { buildStorageDownloadUrl } from "@/lib/storage-download"
import { getNoteFileVisual } from "./note-file-picker"

const INLINE_VIEWABLE_EXTS = new Set(["pdf", "png", "jpg", "jpeg", "webp", "gif", "txt", "md", "json", "xml"])

type NoteCardProps = {
  note: OperationNote
  index: number
  compact?: boolean
  canManage?: boolean
  sharedCount?: number
  // Nhận tham số (note/noteId) thay vì đã bind sẵn — để component cha chỉ cần 1 useCallback([])
  // ổn định dùng chung cho cả danh sách, thay vì tạo N closure mới mỗi lần render (bắt buộc để
  // React.memo bên dưới thực sự chặn được re-render thừa).
  onEdit?: (note: OperationNote) => void
  onDelete?: (noteId: string) => void
  onShare?: (note: OperationNote) => void
  onImageClick?: (url: string) => void
}

/**
 * Thẻ ghi chú kiểu "giấy nhớ" — pastel, bo góc mềm, chỉ đổ bóng nhẹ, không viền cứng.
 * Dùng chung cho widget Dashboard (compact) và grid đầy đủ ở /dashboard/notes.
 */
function NoteCardBase({
  note,
  index,
  compact = false,
  canManage = false,
  sharedCount = 0,
  onEdit,
  onDelete,
  onShare,
  onImageClick,
}: NoteCardProps) {
  return (
    <div className={`${notePastelBg(index)} rounded-2xl shadow-sm transition-shadow hover:shadow-md ${compact ? "p-3" : "p-4"}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center rounded-full bg-white/70 px-2.5 py-1 text-[11px] font-bold text-slate-600">
            {formatDateDisplay(note.ngay_xay_ra) || note.ngay_xay_ra}
          </span>
          {canManage && sharedCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-white/70 px-2 py-1 text-[10px] font-bold text-slate-500">
              <Users size={10} /> {sharedCount}
            </span>
          )}
        </div>
        {canManage && (onEdit || onDelete || onShare) && (
          <div className="flex items-center gap-1">
            {onShare && (
              <button
                type="button"
                onClick={() => onShare(note)}
                className="rounded-lg p-1.5 text-slate-500 transition hover:bg-white/70"
                aria-label="Chia sẻ ghi chú"
              >
                <Share2 size={13} />
              </button>
            )}
            {onEdit && (
              <button
                type="button"
                onClick={() => onEdit(note)}
                className="rounded-lg p-1.5 text-slate-500 transition hover:bg-white/70"
                aria-label="Sửa ghi chú"
              >
                <Pencil size={13} />
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                onClick={() => onDelete(note.id)}
                className="rounded-lg p-1.5 text-red-500 transition hover:bg-white/70"
                aria-label="Xóa ghi chú"
              >
                <Trash2 size={13} />
              </button>
            )}
          </div>
        )}
      </div>

      <p className={`mt-2 whitespace-pre-wrap text-sm text-slate-700 ${compact ? "line-clamp-3" : ""}`}>
        {note.noi_dung}
      </p>

      {note.image_urls.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {note.image_urls.map((url, i) => (
            <img
              key={`${url}-${i}`}
              src={url}
              alt=""
              loading="lazy"
              className="h-12 w-12 cursor-zoom-in rounded-lg object-cover shadow-sm"
              onClick={() => onImageClick?.(url)}
            />
          ))}
        </div>
      )}

      {note.attachments.length > 0 && (
        <div className={compact ? "mt-2.5 flex flex-wrap gap-1.5" : "mt-3 space-y-1.5"}>
          {note.attachments.map((att, i) => {
            const { Icon, tone } = getNoteFileVisual(att.name || att.url)
            const ext = getAttachmentExtension(att.name || att.url)
            const canViewInline = INLINE_VIEWABLE_EXTS.has(ext)
            const downloadUrl = buildStorageDownloadUrl(att.url, att.name) || att.url
            const sizeLabel = formatAttachmentSize(att.size)

            if (compact) {
              return (
                <a
                  key={`${att.url}-${i}`}
                  href={canViewInline ? att.url : downloadUrl}
                  target="_blank"
                  rel="noreferrer"
                  title={sizeLabel ? `${att.name} (${sizeLabel})` : att.name}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-lg bg-white/75 px-2 py-1 text-[11px] font-semibold text-slate-700 shadow-2xs transition hover:bg-white hover:text-emerald-700"
                >
                  <span className={`grid h-4 w-4 shrink-0 place-items-center rounded ${tone}`}>
                    <Icon size={10} />
                  </span>
                  <span className="max-w-[160px] truncate">{att.name}</span>
                  <Download size={10} className="shrink-0 text-slate-400" />
                </a>
              )
            }

            return (
              <div
                key={`${att.url}-${i}`}
                className="flex items-center gap-2 rounded-xl bg-white/75 px-2.5 py-1.5 shadow-2xs transition hover:bg-white"
              >
                <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-lg ${tone}`}>
                  <Icon size={13} />
                </span>
                <a
                  href={canViewInline ? att.url : downloadUrl}
                  target="_blank"
                  rel="noreferrer"
                  title={att.name}
                  className="min-w-0 flex-1"
                >
                  <span className="block truncate text-xs font-bold text-slate-700 hover:text-emerald-700 hover:underline">
                    {att.name}
                  </span>
                  {sizeLabel && <span className="text-[10px] font-medium text-slate-400">{sizeLabel}</span>}
                </a>
                <div className="flex shrink-0 items-center gap-0.5">
                  {canViewInline && (
                    <a
                      href={att.url}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-lg p-1 text-slate-500 transition hover:bg-slate-100 hover:text-emerald-700"
                      title="Mở xem tệp"
                      aria-label={`Xem tệp ${att.name}`}
                    >
                      <ExternalLink size={12} />
                    </a>
                  )}
                  <a
                    href={downloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg p-1 text-slate-500 transition hover:bg-slate-100 hover:text-emerald-700"
                    title="Tải xuống"
                    aria-label={`Tải tệp ${att.name}`}
                  >
                    <Download size={12} />
                  </a>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <div className="mt-3 text-[10px] font-semibold text-slate-400">{note.nguoi_tao || "Không rõ người ghi"}</div>
    </div>
  )
}

export const NoteCard = memo(NoteCardBase)
