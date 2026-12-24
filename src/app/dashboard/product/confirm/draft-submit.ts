// Lõi ghi nháp quét thành giao dịch thật, đứng tên `ownerId` (người đã quét). CHỈ máy chủ — cố ý KHÔNG "use server" để không
// thành action gọi tự do; nơi gọi (actions.ts, dryer-actions.ts) tự xác thực + kiểm quyền trước.
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getLoaiBanhConfig } from "@/lib/product-lot-config";
import { loadGradeConfigServer } from "@/lib/product-grade-server";
import { markLotPredictionRealized } from "@/app/dashboard/product/predict/prediction-server";

export type SubmitDraftBatchResult =
  | {
      success: true;
      count: number;
      touchedLots: Array<{ maLo: string; lotId: string; isNewLot: boolean }>;
      /** Đợt 2: kiện được ghi theo ngăn kế hoạch mới thay cho ngăn trên nháp. */
      nganChanges: Array<{ maLo: string; kien: string; fromMa: string | null }>;
    }
  | { success: false; error: string };

export async function submitDraftsAs(factoryId: string, ownerId: string, draftIds: string[]): Promise<SubmitDraftBatchResult> {
  const supabase = getSupabaseAdmin();
  const { data: draftRows, error: draftError } = await supabase
    .from("product_confirm_drafts")
    .select("id, ma_lo, loai_csr, loai_banh, is_new_lot")
    .in("id", draftIds)
    .eq("created_by", ownerId)
    .eq("factory_id", factoryId)
    .is("dryer_session_id", null);
  if (draftError) return { success: false, error: draftError.message };
  if (!draftRows || draftRows.length !== draftIds.length) {
    return { success: false, error: "Một số nháp không còn tồn tại — vui lòng tải lại danh sách." };
  }

  // max_per_kien luôn tính MỚI ngay trước khi gửi (không tin cột đã lưu từ lúc Lưu tạm) — tránh
  // lệch dữ liệu nếu mapping loai_csr/loai_banh -> max_per_kien từng thay đổi giữa 2 thời điểm.
  const grade = await loadGradeConfigServer(factoryId);
  const recomputed = draftRows.map((d) => ({
    draft_id: d.id,
    max_per_kien: getLoaiBanhConfig(d.loai_csr, Number(d.loai_banh), grade).max_per_kien,
  }));

  const { data: resultRows, error: rpcError } = await supabase.rpc("submit_confirm_draft_batch", {
    p_draft_ids: draftIds,
    p_user_id: ownerId,
    p_recomputed: recomputed,
  });
  if (rpcError) {
    const isDeadlock = (rpcError as { code?: string }).code === "40P01";
    return {
      success: false,
      error: isDeadlock
        ? "Hệ thống đang bận xử lý một lượt gửi khác, vui lòng thử lại sau vài giây."
        : rpcError.message,
    };
  }

  const rows = (resultRows || []) as Array<{
    draft_id: string;
    lot_id: string;
    ma_lo: string;
    kien: string;
    so_kg: number;
    ngan_doi_tu?: string | null;
  }>;
  const draftById = new Map(draftRows.map((d) => [d.id, d]));
  const touchedLotsMap = new Map<string, { maLo: string; lotId: string; loaiCsr: string | null; isNewLot: boolean }>();
  for (const row of rows) {
    const draft = draftById.get(row.draft_id);
    const isNewLot = !!draft?.is_new_lot;
    const existing = touchedLotsMap.get(row.lot_id);
    touchedLotsMap.set(row.lot_id, {
      maLo: row.ma_lo,
      lotId: row.lot_id,
      loaiCsr: draft?.loai_csr ?? existing?.loaiCsr ?? null,
      isNewLot: isNewLot || existing?.isNewLot || false,
    });
  }
  const touchedLots = [...touchedLotsMap.values()];

  // Chuyển dự kiến -> thật cho các lô mới tạo trong batch — idempotent, best-effort (không chặn
  // kết quả thành công của "Gửi tất cả" nếu bước phụ này lỗi, mirror đúng cách confirmKienProduction
  // đang xử lý markLotPredictionRealized cho luồng không-nháp).
  await Promise.allSettled(
    touchedLots.filter((t) => t.isNewLot).map((t) => markLotPredictionRealized(factoryId, t.maLo, t.lotId, t.loaiCsr)),
  );

  const fromIds = [...new Set(rows.map((r) => r.ngan_doi_tu).filter((v): v is string => !!v))];
  let fromMa = new Map<string, string>();
  if (fromIds.length > 0) {
    const { data: nRows } = await supabase.from("ngans").select("id, ma_ngan").eq("factory_id", factoryId).in("id", fromIds);
    fromMa = new Map((nRows || []).map((n) => [n.id, n.ma_ngan]));
  }
  const nganChanges = rows
    .filter((r) => !!r.ngan_doi_tu)
    .map((r) => ({ maLo: r.ma_lo, kien: r.kien, fromMa: fromMa.get(r.ngan_doi_tu as string) ?? null }));

  return { success: true, count: rows.length, touchedLots, nganChanges };
}
