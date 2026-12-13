// Phần lõi (KHÔNG "use server") của bản cứng F09/F11/F12 — dùng chung giữa server action report-snapshots.ts và
// route ký số /api/product/report-sign/*. Không export từ file "use server" để khỏi thành server action gọi tự do.
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { fetchAllPaginated } from "@/lib/supabase-helpers";
import type { SnapshotSignBoxes } from "@/lib/system-report-sign/registry";

export type ReportSnapshotKind = "F09" | "F11" | "F12" | "F11_F12";
export const REPORT_SNAPSHOT_BUCKET = "product-shift-reports";
export const REPORT_SNAPSHOT_TABLE = "product_shift_report_snapshots";
const TABLE = REPORT_SNAPSHOT_TABLE;

export function isMissingRelation(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return err.code === "42P01" || err.code === "PGRST205" || /does not exist|schema cache/i.test(err.message || "");
}

/** Ca có phát sinh + bộ khóa active của ngày. `lockIds` đã sắp xếp. */
export async function computeDayLocks(factoryId: string, ngay: string) {
  const supabase = getSupabaseAdmin();
  const [txRows, locksRes] = await Promise.all([
    fetchAllPaginated((from, to) =>
      supabase
        .from("lot_transactions")
        .select("id, ca, lots!inner(factory_id)")
        .eq("lots.factory_id", factoryId)
        .eq("ngay_nhap", ngay)
        .order("id", { ascending: true })
        .range(from, to),
    ),
    supabase
      .from("product_shift_locks")
      .select("id, ca, locked_by, locked_at")
      .eq("factory_id", factoryId)
      .eq("ngay_sx", ngay)
      .eq("is_active", true),
  ]);
  if (locksRes.error) throw new Error(locksRes.error.message);

  const cas = [
    ...new Set(
      (txRows as Array<{ ca: string | null }>).map((r) => String(r.ca || "").trim()).filter(Boolean),
    ),
  ].sort();
  const locks = (locksRes.data || []) as Array<{ id: string; ca: string; locked_by: string | null; locked_at: string | null }>;
  const lockedCas = [...new Set(locks.map((l) => l.ca))].sort();
  const fullyLocked = cas.length > 0 && cas.every((ca) => lockedCas.includes(ca));
  const lockIds = locks.map((l) => l.id).sort();
  const last = [...locks].sort((a, b) => (b.locked_at || "").localeCompare(a.locked_at || ""))[0];
  return { cas, lockedCas, fullyLocked, lockIds, lastLockBy: last?.locked_by || null, lastLockAt: last?.locked_at || null };
}

export function sameIds(a: string[] | null | undefined, b: string[]): boolean {
  if (!a || a.length !== b.length) return false;
  const sorted = [...a].sort();
  return sorted.every((v, i) => v === b[i]);
}

export type SnapshotRow = {
  id: string;
  loai: ReportSnapshotKind;
  lock_ids: string[];
  file_name: string;
  storage_path: string;
  inputs: Record<string, unknown> | null;
  created_by: string | null;
  created_at: string;
  sha256: string | null;
  /** Toạ độ khung ký (migration 20261246) — NULL ở bản cứng tạo trước khi có ký số ⇒ không ký được. */
  sign_boxes: SnapshotSignBoxes | null;
  /** 2026-12-12 (migration 20261268) — F09 tách dây chuyền; NULL = bản F09 gộp cũ / F11 / F12. */
  day_chuyen: string | null;
};

/** Dây chuyền hợp lệ của F09 tách. */
export const F09_LINES = ["Mủ tạp", "Mủ nước"] as const;
export function isF09Line(v: string | null | undefined): v is (typeof F09_LINES)[number] {
  return !!v && (F09_LINES as readonly string[]).includes(v);
}

function isMissingColumn(err: { code?: string; message?: string } | null | undefined): boolean {
  return !!err && (err.code === "42703" || /column .* does not exist/i.test(err.message || ""));
}

/** Bản hiện hành theo từng loại (mới nhất có lock_ids trùng bộ khóa hiện tại). */
export async function loadCurrentSnapshots(
  factoryId: string,
  ngay: string,
  lockIds: string[],
): Promise<{
  missing: boolean;
  /** F09 ở đây CHỈ là bản gộp cũ (day_chuyen NULL). */
  rows: Partial<Record<ReportSnapshotKind, SnapshotRow>>;
  /** F09 tách theo dây chuyền (Mủ tạp / Mủ nước). */
  f09ByLine: Record<string, SnapshotRow>;
}> {
  const supabase = getSupabaseAdmin();
  const base = "id, loai, lock_ids, file_name, storage_path, inputs, created_by, created_at, sha256";
  const query = (cols: string) =>
    supabase.from(TABLE).select(cols).eq("factory_id", factoryId).eq("ngay_sx", ngay).order("created_at", { ascending: false });
  // Thử đủ cột → bỏ day_chuyen (migration 20261268 chưa chạy) → bỏ sign_boxes (20261246 chưa chạy).
  let { data, error } = await query(`${base}, sign_boxes, day_chuyen`);
  if (error && isMissingColumn(error)) ({ data, error } = await query(`${base}, sign_boxes`));
  if (error && isMissingColumn(error)) ({ data, error } = await query(base));
  if (error) {
    if (isMissingRelation(error)) return { missing: true, rows: {}, f09ByLine: {} };
    throw new Error(error.message);
  }
  const rows: Partial<Record<ReportSnapshotKind, SnapshotRow>> = {};
  const f09ByLine: Record<string, SnapshotRow> = {};
  for (const raw of (data || []) as unknown as SnapshotRow[]) {
    const r: SnapshotRow = {
      ...raw,
      sign_boxes: raw.sign_boxes ?? null,
      sha256: raw.sha256 ?? null,
      day_chuyen: raw.day_chuyen ?? null,
    };
    if (!sameIds(r.lock_ids, lockIds)) continue;
    if (r.loai === "F09" && r.day_chuyen) {
      if (!f09ByLine[r.day_chuyen]) f09ByLine[r.day_chuyen] = r;
      continue;
    }
    if (!rows[r.loai]) rows[r.loai] = r;
  }
  return { missing: false, rows, f09ByLine };
}

