// Tiện ích dùng chung giữa client (`src/lib/operation-notes.ts`) và server
// (`src/app/api/notes/upload-file/route.ts`) cho tệp đính kèm của module Ghi chú nhanh.
// Không gắn `"use client"` để có thể import an toàn từ API Route.

export const OPERATION_NOTE_MAX_IMAGES = 10
export const OPERATION_NOTE_MAX_FILES = 10
export const OPERATION_NOTE_MAX_FILE_BYTES = 20 * 1024 * 1024 // 20MB — khớp file_size_limit của bucket note-files
export const OPERATION_NOTE_FILES_BUCKET = "note-files"

export type OperationNoteAttachment = {
  url: string
  path?: string
  name: string
  size?: number
  type?: string
}

const BLOCKED_EXTENSIONS = new Set([
  "exe",
  "msi",
  "bat",
  "cmd",
  "sh",
  "ps1",
  "vbs",
  "scr",
  "com",
  "pif",
  "dll",
  "jar",
])

export function sanitizeNoteSegment(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9_-]/g, "_")
}

/**
 * Chuẩn hóa tên file sang ASCII an toàn cho storage key Supabase (bỏ dấu tiếng Việt,
 * thay khoảng trắng và ký tự đặc biệt bằng `_`, giữ nguyên phần mở rộng nếu có).
 * Tên gốc có dấu vẫn được lưu trong `OperationNoteAttachment.name` để hiển thị/tải về.
 */
export function sanitizeNoteStorageFileName(name: string): string {
  const trimmed = (name || "file").trim()
  const lastDot = trimmed.lastIndexOf(".")
  const rawBase = lastDot > 0 ? trimmed.slice(0, lastDot) : trimmed
  const rawExt = lastDot > 0 ? trimmed.slice(lastDot + 1) : ""

  const asciiBase = rawBase
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[_.-]+|[_.-]+$/g, "")
    .slice(0, 80)

  const asciiExt = rawExt
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 12)

  const base = asciiBase || "file"
  return asciiExt ? `${base}.${asciiExt}` : base
}

export function buildOperationNoteFilePath(factoryId: string, fileName: string): string {
  const safeFactory = sanitizeNoteSegment(factoryId)
  const rand = Math.random().toString(36).slice(2, 8)
  const safeName = sanitizeNoteStorageFileName(fileName)
  return `${safeFactory}/notes/${Date.now()}_${rand}_${safeName}`
}

export function getAttachmentExtension(nameOrUrl: string): string {
  const clean = (nameOrUrl || "").split("?")[0].split("#")[0]
  const lastDot = clean.lastIndexOf(".")
  if (lastDot <= 0 || lastDot === clean.length - 1) return ""
  return clean.slice(lastDot + 1).toLowerCase()
}

export function validateOperationNoteFile(file: { name: string; size: number }): string | null {
  if (file.size <= 0) {
    return `${file.name}: tệp rỗng, không thể tải lên.`
  }
  if (file.size > OPERATION_NOTE_MAX_FILE_BYTES) {
    const maxMb = (OPERATION_NOTE_MAX_FILE_BYTES / 1024 / 1024).toFixed(0)
    const actualMb = (file.size / 1024 / 1024).toFixed(1)
    return `${file.name}: vượt quá dung lượng cho phép (tối đa ${maxMb}MB, tệp này ${actualMb}MB).`
  }
  const ext = getAttachmentExtension(file.name)
  if (ext && BLOCKED_EXTENSIONS.has(ext)) {
    return `${file.name}: định dạng .${ext} không được phép tải lên vì lý do bảo mật.`
  }
  return null
}

export function formatAttachmentSize(bytes?: number | null): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return ""
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function normalizeOperationNoteAttachments(raw: unknown): OperationNoteAttachment[] {
  if (!Array.isArray(raw)) return []
  const result: OperationNoteAttachment[] = []
  for (const item of raw) {
    if (!item || typeof item !== "object") continue
    const rec = item as Record<string, unknown>
    const url = typeof rec.url === "string" ? rec.url.trim() : ""
    if (!url) continue
    const name = typeof rec.name === "string" && rec.name.trim() ? rec.name.trim() : "Tệp đính kèm"
    const path = typeof rec.path === "string" && rec.path.trim() ? rec.path.trim() : undefined
    const size = typeof rec.size === "number" && Number.isFinite(rec.size) ? rec.size : undefined
    const type = typeof rec.type === "string" && rec.type.trim() ? rec.type.trim() : undefined
    result.push({ url, ...(path ? { path } : {}), name, ...(size !== undefined ? { size } : {}), ...(type ? { type } : {}) })
  }
  return result
}
