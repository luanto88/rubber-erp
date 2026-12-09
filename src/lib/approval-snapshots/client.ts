// Client: lấy PDF của phiếu đã duyệt / ghi sổ theo quy tắc bản cứng (migration 20261249).
//   - Có bản cứng hiện hành ⇒ tải đúng bản đó (mọi người mở lại nhận cùng 1 file).
//   - Đủ điều kiện mà chưa có ⇒ sinh verify_token → dựng PDF có dấu + link → tải lên → server ghi bản cứng.
//   - Chưa đủ điều kiện / migration chưa chạy / lỗi ⇒ dựng PDF sống (không link xác thực).
// Lỗi lưu bản cứng KHÔNG chặn xem (trả `warning` như F09).
import { getFreshAuthSession } from "@/lib/auth"
import { supabase } from "@/lib/supabase"
import {
  finalizeApprovalSnapshot,
  getApprovalPdfState,
  getApprovalSnapshotUrl,
  prepareApprovalSnapshotUpload,
} from "@/lib/approval-snapshots/actions"
import {
  APPROVAL_SNAPSHOT_BUCKET,
  type ApprovalEvent,
  type ApprovalSnapshotInfo,
  type ApprovalSnapshotKind,
} from "@/lib/approval-snapshots/types"
import { formatFactoryDateTimeVN } from "@/lib/date-utils"

export type ApprovedPdfBuild = (events: ApprovalEvent[], verifyToken: string | null) => Promise<Uint8Array>

export type ApprovedPdfResult = {
  bytes: Uint8Array
  /** Bản cứng đang dùng (null = PDF dựng sống). */
  snapshot: ApprovalSnapshotInfo | null
  hint: string | null
  warning: string | null
}

async function accessToken(): Promise<string | null> {
  const s = await getFreshAuthSession()
  return s?.access_token ?? null
}

function errText(err: unknown): string {
  if (err instanceof Error) return err.message
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message)
  return "Lỗi không xác định"
}

function snapshotHint(info: ApprovalSnapshotInfo): string {
  const at = formatFactoryDateTimeVN(new Date(info.createdAt))
  return `Bản cứng đã lưu lúc ${at} · bởi ${info.createdByName}.`
}

async function fetchSnapshotBytes(factoryId: string, id: string): Promise<Uint8Array> {
  const url = await getApprovalSnapshotUrl(await accessToken(), factoryId, id)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Không tải được bản cứng (HTTP ${res.status}).`)
  return new Uint8Array(await res.arrayBuffer())
}

const inflight = new Map<string, Promise<ApprovedPdfResult>>()

export async function resolveApprovedPdf(opts: {
  factoryId: string
  loai: ApprovalSnapshotKind
  nguonId: string
  fileName: string
  /** Sự kiện tự có ở client — dùng khi không hỏi được server (lỗi mạng / quyền). */
  localEvents: ApprovalEvent[]
  build: ApprovedPdfBuild
}): Promise<ApprovedPdfResult> {
  const { factoryId, loai, nguonId, fileName, localEvents, build } = opts
  let state
  try {
    state = await getApprovalPdfState(await accessToken(), factoryId, loai, nguonId)
  } catch (err) {
    console.warn("[approval-snapshot] state", err)
    return { bytes: await build(localEvents, null), snapshot: null, hint: null, warning: null }
  }
  if (state.current) {
    try {
      return { bytes: await fetchSnapshotBytes(factoryId, state.current.id), snapshot: state.current, hint: snapshotHint(state.current), warning: null }
    } catch (err) {
      return { bytes: await build(state.events, null), snapshot: null, hint: null, warning: `Không tải được bản cứng: ${errText(err)}` }
    }
  }
  if (state.eligible && state.unavailable) {
    return {
      bytes: await build(state.events, null),
      snapshot: null,
      hint: null,
      warning: "Chưa bật lưu bản cứng (cần chạy migration 20261249) — PDF này chưa có mã xác thực, dấu duyệt chỉ mở trang chi tiết phiếu.",
    }
  }
  if (!state.eligible || !state.approvalKey) {
    return { bytes: await build(state.events, null), snapshot: null, hint: null, warning: null }
  }

  const key = `${loai}:${nguonId}:${state.approvalKey}`
  const running = inflight.get(key)
  if (running) return running
  const approvalKey = state.approvalKey
  const events = state.events
  const task = (async (): Promise<ApprovedPdfResult> => {
    const verifyToken = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : null
    const bytes = await build(events, verifyToken)
    try {
      const { path, token } = await prepareApprovalSnapshotUpload(await accessToken(), factoryId, loai, nguonId, approvalKey)
      const blob = new Blob([bytes.slice()], { type: "application/pdf" })
      const { error } = await supabase.storage.from(APPROVAL_SNAPSHOT_BUCKET).uploadToSignedUrl(path, token, blob, { contentType: "application/pdf" })
      if (error) throw new Error(error.message)
      const info = await finalizeApprovalSnapshot(await accessToken(), factoryId, loai, nguonId, approvalKey, path, fileName, verifyToken)
      return { bytes, snapshot: info, hint: snapshotHint(info), warning: null }
    } catch (err) {
      // Bản vừa dựng có link tới mã chưa lưu ⇒ dựng lại bản không link để tránh link chết.
      return { bytes: await build(events, null), snapshot: null, hint: null, warning: `Chưa lưu được bản cứng: ${errText(err)}. Mở lại phiếu để thử lại.` }
    }
  })()
  inflight.set(key, task)
  try {
    return await task
  } finally {
    inflight.delete(key)
  }
}

/** Tải bytes PDF về máy với tên file. */
export function downloadPdfBytes(bytes: Uint8Array, fileName: string) {
  const blob = new Blob([bytes.slice()], { type: "application/pdf" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = fileName.toLowerCase().endsWith(".pdf") ? fileName : `${fileName}.pdf`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Dấu duyệt (kiểu cũ {ten, luc}) lấy từ danh sách sự kiện. */
export function duyetStampOf(events: ApprovalEvent[]): { ten: string; luc: string } | null {
  const ev = events.find((e) => e.kind === "duyet")
  return ev ? { ten: ev.ten, luc: ev.luc } : null
}
