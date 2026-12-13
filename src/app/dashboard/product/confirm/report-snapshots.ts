"use server";

// GĐ7b — "Bản cứng" PDF của F09 / F11 / F12 cho ngày đã KHÓA ĐỦ mọi ca. Xem
// .claude/rules/06-module-production.md mục 4.15 + migration 20261003_product_shift_report_snapshots.sql.
//
// Quy tắc: bản cứng sinh khi mọi ca có phát sinh trong ngày đều đã khóa VÀ có người render lần đầu.
// Đã có bản hiện hành → mọi người (kể cả admin) mở lại đều nhận đúng bản đó. Muốn sửa: admin mở
// khóa rồi khóa lại → bộ khóa (lock_ids) đổi → bản cũ hết hiệu lực, lần render kế tiếp sinh bản mới.
//
// Mọi thao tác chạy bằng service role; client chỉ gửi access token, server tự xác thực + kiểm quyền.
// File PDF KHÔNG đi qua server action (giới hạn body): server phát signed upload URL, client tự tải
// lên bucket private, rồi finalize tải lại object để tự tính sha256 — không tin băm client gửi.

import { createHash, randomUUID } from "crypto";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { mintSignedUrlForPath } from "@/lib/secure-file-url";
import {
  REPORT_DAILY_PERMISSIONS,
  REPORT_SHIFT_PERMISSIONS,
  assertProductAccess,
} from "@/app/dashboard/product/confirm/report-access";
import {
  REPORT_SNAPSHOT_BUCKET,
  REPORT_SNAPSHOT_TABLE,
  computeDayLocks,
  isF09Line,
  loadCurrentSnapshots,
  type ReportSnapshotKind,
  type SnapshotRow,
} from "@/app/dashboard/product/confirm/report-snapshots-core";
import type { SnapshotSignBoxes } from "@/lib/system-report-sign/registry";
import { registerGeneratedRecord } from "@/lib/iso/generated-records";

// Phải dùng `export type { ... } from "..."` (có mệnh đề `from`) trong file `"use server"`,
// nếu viết `export type { ReportSnapshotKind };` không có `from` thì Next.js/SWC server-actions
// transform giữ lại tham chiếu runtime gây lỗi `ReferenceError: ReportSnapshotKind is not defined`.
export type { ReportSnapshotKind } from "@/app/dashboard/product/confirm/report-snapshots-core";

const BUCKET = REPORT_SNAPSHOT_BUCKET;

// Xem bản cứng: ai xem được Thành phẩm, hoặc ai vốn được dựng chính phiếu/báo cáo đó (người trực ca
// quét QR có thể không có product.view nhưng được in F09 — bản cứng thay đúng chỗ bản render sống).
const VIEW_PERMISSIONS = [
  "product.view",
  ...REPORT_SHIFT_PERMISSIONS,
  ...REPORT_DAILY_PERMISSIONS,
  "product.approve_shift",
];
const TABLE = REPORT_SNAPSHOT_TABLE;
const KINDS: ReportSnapshotKind[] = ["F09", "F11", "F12", "F11_F12"];

export type ReportSnapshotInfo = {
  id: string;
  loai: ReportSnapshotKind;
  fileName: string;
  createdAt: string;
  createdByName: string;
  inputs: Record<string, unknown> | null;
  /** sha256 bản cứng — hiện ở thẻ "Bảo chứng" (2026-12-06). */
  sha256?: string | null;
  /** Bản cứng có khung ký (F11/F12 tạo sau GĐ4) ⇒ gửi ký số được. */
  signable?: boolean;
  /** F09 tách dây chuyền (2026-12-12); null = F09 gộp cũ / F11 / F12. */
  dayChuyen?: string | null;
};

export type DayLockState = {
  /** Bảng/bucket chưa tạo (migration chưa chạy) — mọi thứ chạy như chưa khóa. */
  unavailable: boolean;
  fullyLocked: boolean;
  cas: string[];
  lockedCas: string[];
  /** `current.F09` = CHỈ bản F09 gộp cũ (ngày đã lưu trước khi tách dây chuyền). */
  current: Partial<Record<ReportSnapshotKind, ReportSnapshotInfo>>;
  /** F09 bản cứng theo dây chuyền ("Mủ tạp" / "Mủ nước"). */
  f09ByLine: Record<string, ReportSnapshotInfo>;
  /** Người khóa ca muộn nhất + thời điểm (dấu "Đã duyệt" trên F09, chỉ khi khóa đủ). */
  lastLockName?: string | null;
  lastLockAt?: string | null;
};

const EMPTY_STATE: DayLockState = {
  unavailable: false,
  fullyLocked: false,
  cas: [],
  lockedCas: [],
  current: {},
  f09ByLine: {},
  lastLockName: null,
  lastLockAt: null,
};

function assertDay(ngay: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ngay)) throw new Error("Ngày sản xuất không hợp lệ.");
}

// Quyền SINH bản cứng theo loại = đúng quyền được dựng chính phiếu/báo cáo đó.
function createPermissionsFor(loai: ReportSnapshotKind): string[] {
  return loai === "F09" ? REPORT_SHIFT_PERMISSIONS : REPORT_DAILY_PERMISSIONS;
}

async function resolveNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const { data } = await getSupabaseAdmin().from("profiles").select("id, full_name, username").in("id", unique);
  return new Map((data || []).map((p) => [p.id as string, (p.full_name || p.username || "—") as string]));
}

/** Trạng thái khóa + bản cứng hiện hành của 1 ngày. Quyền: VIEW_PERMISSIONS. */
export async function loadDayLockState(
  accessToken: string | null,
  factoryId: string,
  ngay: string,
): Promise<DayLockState> {
  assertDay(ngay);
  await assertProductAccess(accessToken, factoryId, VIEW_PERMISSIONS, "xem thành phẩm");
  const locks = await computeDayLocks(factoryId, ngay);
  if (!locks.fullyLocked) return { ...EMPTY_STATE, cas: locks.cas, lockedCas: locks.lockedCas };

  const { missing, rows, f09ByLine } = await loadCurrentSnapshots(factoryId, ngay, locks.lockIds);
  if (missing) return { ...EMPTY_STATE, unavailable: true, cas: locks.cas, lockedCas: locks.lockedCas };

  const names = await resolveNames([
    ...Object.values(rows).map((r) => r?.created_by || ""),
    ...Object.values(f09ByLine).map((r) => r.created_by || ""),
    locks.lastLockBy || "",
  ]);
  const toInfo = (r: SnapshotRow): ReportSnapshotInfo => ({
    id: r.id,
    loai: r.loai,
    fileName: r.file_name,
    createdAt: r.created_at,
    createdByName: names.get(r.created_by || "") || "—",
    inputs: r.inputs,
    sha256: r.sha256,
    signable: !!r.sign_boxes,
    dayChuyen: r.day_chuyen,
  });
  const current: DayLockState["current"] = {};
  for (const kind of KINDS) {
    const r = rows[kind];
    if (r) current[kind] = toInfo(r);
  }
  const lineInfos: DayLockState["f09ByLine"] = {};
  for (const [dc, r] of Object.entries(f09ByLine)) lineInfos[dc] = toInfo(r);
  return {
    unavailable: false,
    fullyLocked: true,
    cas: locks.cas,
    lockedCas: locks.lockedCas,
    current,
    f09ByLine: lineInfos,
    lastLockName: locks.lastLockBy ? names.get(locks.lastLockBy) || "—" : null,
    lastLockAt: locks.lastLockAt,
  };
}

/**
 * Bản cứng F11 / F12 tạo TRƯỚC GĐ4 (chưa có khung ký `sign_boxes`) ⇒ cho "lập lại bản cứng có khung ký" (2026-12-08):
 * bản mới nhất thành hiện hành, bản cũ giữ làm lịch sử. Bản gộp F11_F12 được lập lại khi nó CŨ HƠN F11 / F12 hiện hành
 * (tức vừa có F11 / F12 lập lại).
 */
function canSupersedeUnsignable(
  rows: Partial<Record<ReportSnapshotKind, { sign_boxes: unknown; created_at: string }>>,
  loai: ReportSnapshotKind,
): boolean {
  if (loai === "F11" || loai === "F12") return !!rows[loai] && !rows[loai]!.sign_boxes;
  if (loai === "F11_F12") {
    const at = rows.F11_F12?.created_at || "";
    return [rows.F11?.created_at, rows.F12?.created_at].some((t) => !!t && t > at);
  }
  return false;
}

async function assertCanCreate(
  accessToken: string | null,
  factoryId: string,
  ngay: string,
  loai: ReportSnapshotKind,
  dayChuyen: string | null = null,
) {
  assertDay(ngay);
  if (!KINDS.includes(loai)) throw new Error("Loại bản cứng không hợp lệ.");
  if (dayChuyen !== null && (loai !== "F09" || !isF09Line(dayChuyen))) throw new Error("Dây chuyền bản cứng không hợp lệ.");
  const userId = await assertProductAccess(
    accessToken,
    factoryId,
    createPermissionsFor(loai),
    loai === "F09" ? "tạo bản cứng phiếu thành phẩm" : "tạo bản cứng báo cáo ngày",
  );
  const locks = await computeDayLocks(factoryId, ngay);
  if (!locks.fullyLocked) {
    throw new Error("Ngày này chưa khóa đủ tất cả các ca — chưa tạo bản cứng.");
  }
  const { missing, rows, f09ByLine } = await loadCurrentSnapshots(factoryId, ngay, locks.lockIds);
  if (missing) throw new Error("Chưa cấu hình lưu bản cứng (migration 20261003 chưa chạy).");
  if (dayChuyen) {
    // F09 theo dây chuyền: ngày đã có F09 gộp cũ ⇒ giữ bản gộp (bất biến), không lập thêm.
    if (rows.F09 || f09ByLine[dayChuyen]) {
      throw new Error("Ngày này đã có bản cứng phiếu thành phẩm. Muốn tạo lại, admin mở khóa rồi khóa lại ca.");
    }
  } else if (rows[loai] && !canSupersedeUnsignable(rows, loai)) {
    throw new Error("Ngày này đã có bản cứng. Muốn tạo lại, admin mở khóa rồi khóa lại ca.");
  }
  return { userId, lockIds: locks.lockIds };
}

/** Bước 1: kiểm quyền + phát signed upload URL cho 1 file PDF. */
export async function prepareReportSnapshotUpload(
  accessToken: string | null,
  factoryId: string,
  ngay: string,
  loai: ReportSnapshotKind,
  dayChuyen: string | null = null,
): Promise<{ path: string; token: string }> {
  await assertCanCreate(accessToken, factoryId, ngay, loai, dayChuyen);
  const path = `${factoryId}/${ngay}/${loai}-${randomUUID()}.pdf`;
  const { data, error } = await getSupabaseAdmin().storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data?.token) throw new Error(error?.message || "Không tạo được đường dẫn tải lên.");
  return { path, token: data.token };
}

/** Bước 2: tải lại object vừa upload, tự tính sha256, ghi bản cứng. */
export async function finalizeReportSnapshot(
  accessToken: string | null,
  factoryId: string,
  ngay: string,
  loai: ReportSnapshotKind,
  path: string,
  fileName: string,
  inputs?: Record<string, unknown> | null,
  signBoxes?: SnapshotSignBoxes | null,
  verifyToken?: string | null,
  dayChuyen: string | null = null,
): Promise<ReportSnapshotInfo> {
  const { userId, lockIds } = await assertCanCreate(accessToken, factoryId, ngay, loai, dayChuyen);
  const prefix = `${factoryId}/${ngay}/${loai}-`;
  if (!path.startsWith(prefix) || !path.endsWith(".pdf") || path.includes("..")) {
    throw new Error("Đường dẫn bản cứng không hợp lệ.");
  }

  const supabase = getSupabaseAdmin();
  const { data: blob, error: dlErr } = await supabase.storage.from(BUCKET).download(path);
  if (dlErr || !blob) throw new Error(dlErr?.message || "Không đọc lại được file vừa tải lên.");
  const bytes = Buffer.from(await blob.arrayBuffer());
  if (bytes.length === 0 || bytes.subarray(0, 4).toString("latin1") !== "%PDF") {
    throw new Error("File tải lên không phải PDF.");
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");

  const payload: Record<string, unknown> = {
    factory_id: factoryId,
    ngay_sx: ngay,
    loai,
    lock_ids: lockIds,
    storage_path: path,
    file_name: (fileName || `${loai}.pdf`).slice(0, 200),
    sha256,
    size_bytes: bytes.length,
    inputs: inputs ?? null,
    created_by: userId,
  };
  if (dayChuyen) payload.day_chuyen = dayChuyen;
  // Khung ký chỉ lưu cho F11 / F12 (phiếu ký số). Cột chưa có (migration 20261246 chưa chạy) ⇒ ghi như cũ.
  const withBoxes = (loai === "F11" || loai === "F12") && signBoxes ? { ...payload, sign_boxes: signBoxes } : payload;
  // Mã xác thực công khai của dấu bảo chứng F09 (migration 20261247) — mã đã in trong link trên PDF.
  const validToken = verifyToken && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(verifyToken) ? verifyToken : null;
  // F09 theo dây chuyền BẮT BUỘC cột day_chuyen (migration 20261268, đã gắn vào payload ở trên) — thiếu cột thì báo lỗi rõ.
  const withToken = validToken ? { ...withBoxes, verify_token: validToken } : withBoxes;
  let { data: row, error } = await supabase.from(TABLE).insert(withToken).select("id, loai, file_name, inputs, created_at").single();
  if (error && dayChuyen && (error.code === "42703" || /day_chuyen/.test(error.message || ""))) {
    throw new Error("Chưa bật bản cứng F09 theo dây chuyền (chưa chạy migration 20261268).");
  }
  if (error && withToken !== withBoxes && (error.code === "42703" || /verify_token/.test(error.message || ""))) {
    ({ data: row, error } = await supabase.from(TABLE).insert(withBoxes).select("id, loai, file_name, inputs, created_at").single());
  }
  if (error && withBoxes !== payload && (error.code === "42703" || /sign_boxes/.test(error.message || ""))) {
    ({ data: row, error } = await supabase.from(TABLE).insert(payload).select("id, loai, file_name, inputs, created_at").single());
  }
  if (error || !row) throw new Error(error?.message || "Không ghi được bản cứng.");

  // GĐ5: đẩy sang Thực hiện hồ sơ ISO (phiếu hệ thống). F11_F12 (bản gộp) không đăng ký. Lỗi chỉ log.
  if (loai === "F09" || loai === "F11" || loai === "F12") {
    let pheDuyetTen: string | null = null;
    let pheDuyetLuc: string | null = null;
    if (loai === "F09") {
      const locks = await computeDayLocks(factoryId, ngay).catch(() => null);
      if (locks?.lastLockBy) pheDuyetTen = (await resolveNames([locks.lastLockBy])).get(locks.lastLockBy) || null;
      pheDuyetLuc = locks?.lastLockAt || null;
    }
    await registerGeneratedRecord({
      factoryId,
      modun: "product",
      loai,
      ngay,
      nguonTable: TABLE,
      nguonId: row.id,
      bucket: BUCKET,
      path,
      fileName: row.file_name,
      sha256,
      verifyToken: validToken,
      nguoiLapId: userId,
      trangThai: loai === "F09" ? "da_phe_duyet" : "chua_gui_ky",
      dayChuyen,
      pheDuyetTen,
      pheDuyetLuc,
    });
  }

  const names = await resolveNames([userId]);
  return {
    id: row.id,
    loai: row.loai as ReportSnapshotKind,
    fileName: row.file_name,
    createdAt: row.created_at,
    createdByName: names.get(userId) || "—",
    inputs: (row.inputs as Record<string, unknown> | null) ?? null,
    sha256,
    signable: withBoxes !== payload,
    dayChuyen,
  };
}

/** Signed URL ngắn hạn để mở/tải 1 bản cứng. Quyền: VIEW_PERMISSIONS. */
export async function getReportSnapshotUrl(
  accessToken: string | null,
  factoryId: string,
  snapshotId: string,
  download = false,
): Promise<string> {
  await assertProductAccess(accessToken, factoryId, VIEW_PERMISSIONS, "xem bản cứng");
  const { data, error } = await getSupabaseAdmin()
    .from(TABLE)
    .select("storage_path, file_name, factory_id")
    .eq("id", snapshotId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.factory_id !== factoryId) throw new Error("Không tìm thấy bản cứng.");
  const url = await mintSignedUrlForPath(data.storage_path, {
    bucket: BUCKET,
    downloadName: download ? data.file_name : undefined,
  });
  if (!url) throw new Error("Không tạo được đường dẫn xem bản cứng.");
  return url;
}
