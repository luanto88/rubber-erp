"use server"

// Server action bản cứng phiếu đã duyệt / ghi sổ (migration 20261249). Mirror report-snapshots.ts (F09):
// client chỉ gửi access token; server tự xác thực, tự đọc trạng thái duyệt thật, tự tính SHA-256.
// File PDF KHÔNG đi qua server action: server phát signed upload URL, client tự tải lên bucket private.

import { createHash, randomUUID } from "crypto"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { mintSignedUrlForPath } from "@/lib/secure-file-url"
import { assertProductAccess } from "@/app/dashboard/product/confirm/report-access"
import { computeApprovalKey, loadApprovalSourceState } from "@/lib/approval-snapshots/source"
import { registerGeneratedRecord } from "@/lib/iso/generated-records"
import { dryerSheetLine, parseDryerSheetId } from "@/lib/dryer/sheet-doc"
import {
  APPROVAL_SNAPSHOT_BUCKET as BUCKET,
  APPROVAL_SNAPSHOT_TABLE as TABLE,
  APPROVAL_SNAPSHOT_VIEW_PERMISSIONS,
  UUID_RE,
  isApprovalSnapshotKind,
  type ApprovalPdfState,
  type ApprovalSnapshotInfo,
  type ApprovalSnapshotKind,
} from "@/lib/approval-snapshots/types"

function isMissingTable(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false
  return err.code === "42P01" || /does not exist|schema cache|approval_snapshots/i.test(err.message || "")
}

function assertSource(loai: ApprovalSnapshotKind, nguonId: string) {
  if (!isApprovalSnapshotKind(loai)) throw new Error("Loại phiếu không hợp lệ.")
  const ok =
    loai === "output_day" || loai === "latex_f04"
      ? /^\d{4}-\d{2}-\d{2}$/.test(nguonId)
      : loai === "dryer_f05" || loai === "dryer_f13"
        ? !!parseDryerSheetId(nguonId)
        : UUID_RE.test(nguonId)
  if (!ok) throw new Error("Mã phiếu không hợp lệ.")
}

async function assertAccess(accessToken: string | null, factoryId: string, loai: ApprovalSnapshotKind): Promise<string> {
  return assertProductAccess(accessToken, factoryId, APPROVAL_SNAPSHOT_VIEW_PERMISSIONS[loai], "xem phiếu này")
}

async function resolveName(id: string | null): Promise<string> {
  if (!id) return "—"
  const { data } = await getSupabaseAdmin().from("profiles").select("full_name, username").eq("id", id).maybeSingle()
  return (data?.full_name as string) || (data?.username as string) || "—"
}

type SnapshotRow = {
  id: string
  file_name: string
  created_at: string
  created_by: string | null
  sha256: string
  verify_token: string | null
  approval_key: string
}

async function loadLatest(
  factoryId: string,
  loai: ApprovalSnapshotKind,
  nguonId: string,
): Promise<{ missing: boolean; row: SnapshotRow | null }> {
  const { data, error } = await getSupabaseAdmin()
    .from(TABLE)
    .select("id, file_name, created_at, created_by, sha256, verify_token, approval_key")
    .eq("factory_id", factoryId)
    .eq("loai", loai)
    .eq("nguon_id", nguonId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) {
    if (isMissingTable(error)) return { missing: true, row: null }
    throw new Error(error.message)
  }
  return { missing: false, row: (data as SnapshotRow | null) ?? null }
}

async function toInfo(row: SnapshotRow): Promise<ApprovalSnapshotInfo> {
  return {
    id: row.id,
    fileName: row.file_name,
    createdAt: row.created_at,
    createdByName: await resolveName(row.created_by),
    sha256: row.sha256,
    verifyToken: row.verify_token,
  }
}

/** Trạng thái duyệt + bản cứng hiện hành của 1 phiếu. */
export async function getApprovalPdfState(
  accessToken: string | null,
  factoryId: string,
  loai: ApprovalSnapshotKind,
  nguonId: string,
): Promise<ApprovalPdfState> {
  assertSource(loai, nguonId)
  await assertAccess(accessToken, factoryId, loai)
  const src = await loadApprovalSourceState(loai, factoryId, nguonId)
  if (!src.exists) throw new Error("Không tìm thấy phiếu.")
  const approvalKey = src.eligible ? computeApprovalKey(src, loai, nguonId) : null
  const { missing, row } = await loadLatest(factoryId, loai, nguonId)
  const current = row && approvalKey && row.approval_key === approvalKey ? await toInfo(row) : null
  return { unavailable: missing, eligible: src.eligible, events: src.events, approvalKey, current }
}

async function assertCanCreate(
  accessToken: string | null,
  factoryId: string,
  loai: ApprovalSnapshotKind,
  nguonId: string,
  expectedKey: string,
) {
  assertSource(loai, nguonId)
  const userId = await assertAccess(accessToken, factoryId, loai)
  const src = await loadApprovalSourceState(loai, factoryId, nguonId)
  if (!src.exists) throw new Error("Không tìm thấy phiếu.")
  if (!src.eligible) throw new Error("Phiếu chưa được duyệt — chưa lưu bản cứng.")
  const key = computeApprovalKey(src, loai, nguonId)
  if (key !== expectedKey) throw new Error("Trạng thái duyệt vừa thay đổi — mở lại phiếu để tạo bản cứng mới.")
  const { missing, row } = await loadLatest(factoryId, loai, nguonId)
  if (missing) throw new Error("Chưa cấu hình lưu bản cứng (migration 20261249 chưa chạy).")
  if (row && row.approval_key === key) throw new Error("Phiếu đã có bản cứng hiện hành.")
  return { userId, src, key }
}

/** Bước 1: kiểm quyền + phát signed upload URL. */
export async function prepareApprovalSnapshotUpload(
  accessToken: string | null,
  factoryId: string,
  loai: ApprovalSnapshotKind,
  nguonId: string,
  expectedKey: string,
): Promise<{ path: string; token: string }> {
  await assertCanCreate(accessToken, factoryId, loai, nguonId, expectedKey)
  const path = `${factoryId}/${loai}/${nguonId}-${randomUUID()}.pdf`
  const { data, error } = await getSupabaseAdmin().storage.from(BUCKET).createSignedUploadUrl(path)
  if (error || !data?.token) throw new Error(error?.message || "Không tạo được đường dẫn tải lên.")
  return { path, token: data.token }
}

/** Bước 2: tải lại object vừa upload, tự tính SHA-256, ghi bản cứng. */
export async function finalizeApprovalSnapshot(
  accessToken: string | null,
  factoryId: string,
  loai: ApprovalSnapshotKind,
  nguonId: string,
  expectedKey: string,
  path: string,
  fileName: string,
  verifyToken: string | null,
): Promise<ApprovalSnapshotInfo> {
  const { userId, src, key } = await assertCanCreate(accessToken, factoryId, loai, nguonId, expectedKey)
  const prefix = `${factoryId}/${loai}/${nguonId}-`
  if (!path.startsWith(prefix) || !path.endsWith(".pdf") || path.includes("..")) {
    throw new Error("Đường dẫn bản cứng không hợp lệ.")
  }
  const sb = getSupabaseAdmin()
  const { data: blob, error: dlErr } = await sb.storage.from(BUCKET).download(path)
  if (dlErr || !blob) throw new Error(dlErr?.message || "Không đọc lại được file vừa tải lên.")
  const bytes = Buffer.from(await blob.arrayBuffer())
  if (bytes.length === 0 || bytes.subarray(0, 4).toString("latin1") !== "%PDF") {
    throw new Error("File tải lên không phải PDF.")
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex")
  const { data: row, error } = await sb
    .from(TABLE)
    .insert({
      factory_id: factoryId,
      loai,
      nguon_id: nguonId,
      ma_phieu: src.maPhieu,
      ngay: src.ngay,
      approval_key: key,
      su_kien: src.events,
      storage_path: path,
      file_name: (fileName || "phieu.pdf").slice(0, 200),
      sha256,
      size_bytes: bytes.length,
      verify_token: verifyToken && UUID_RE.test(verifyToken) ? verifyToken : null,
      created_by: userId,
    })
    .select("id, file_name, created_at, created_by, sha256, verify_token, approval_key")
    .single()
  if (error?.code === "23514") throw new Error("chưa bật lưu bản cứng cho loại phiếu này (cần chạy migration 20261282)")
  if (error || !row) throw new Error(error?.message || "Không ghi được bản cứng.")
  // Phiếu F04 / F05 / F13: tự đẩy sang "Phiếu hệ thống" trong Thực hiện hồ sơ ISO (bản mới thay bản cũ cùng ngày, cùng ca).
  const dryer = parseDryerSheetId(nguonId)
  const iso =
    loai === "latex_f04"
      ? ({ modun: "storage", loai: "F04", dayChuyen: "Mủ nước" } as const)
      : dryer
        ? ({ modun: "product", loai: loai === "dryer_f05" ? "F05" : "F13", dayChuyen: dryerSheetLine(dryer.ca) } as const)
        : null
  if (iso && src.ngay) {
    const lastEv = src.events[src.events.length - 1]
    await registerGeneratedRecord({
      factoryId,
      ...iso,
      ngay: src.ngay,
      nguonTable: TABLE,
      nguonId: String((row as SnapshotRow).id),
      bucket: BUCKET,
      path,
      fileName: (fileName || `${iso.loai}.pdf`).slice(0, 200),
      sha256,
      verifyToken: verifyToken && UUID_RE.test(verifyToken) ? verifyToken : null,
      nguoiLapId: userId,
      trangThai: "da_phe_duyet",
      pheDuyetTen: lastEv?.ten ?? null,
      pheDuyetLuc: lastEv?.luc ?? null,
    })
  }
  return toInfo(row as SnapshotRow)
}

/** Signed URL ngắn hạn để mở / tải 1 bản cứng. */
export async function getApprovalSnapshotUrl(
  accessToken: string | null,
  factoryId: string,
  snapshotId: string,
  download = false,
): Promise<string> {
  if (!UUID_RE.test(snapshotId)) throw new Error("Mã bản cứng không hợp lệ.")
  const { data, error } = await getSupabaseAdmin()
    .from(TABLE)
    .select("storage_path, file_name, factory_id, loai")
    .eq("id", snapshotId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data || data.factory_id !== factoryId) throw new Error("Không tìm thấy bản cứng.")
  await assertAccess(accessToken, factoryId, data.loai as ApprovalSnapshotKind)
  const url = await mintSignedUrlForPath(data.storage_path as string, {
    bucket: BUCKET,
    downloadName: download ? (data.file_name as string) : undefined,
  })
  if (!url) throw new Error("Không tạo được đường dẫn xem bản cứng.")
  return url
}
