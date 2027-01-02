"use server";

// Server action màn Dự đoán số lô. MỌI hàm export nhận access token và tự xác thực (đợt 2, P1) —
// không tin factoryId / isAdmin / userId trình duyệt gửi. Phần tính sức chứa dùng chung nằm ở
// predict/prediction-server.ts (không phải server action).

import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { resolveTankSuffix, type SuffixWithCert } from "@/lib/lot-source";
import { banhToKg, buildMaLo, compareLotYearNum, getLoaiBanhConfig, kienWeightKg as calcKienWeightKg } from "@/lib/product-lot-config";
import { loadGradeConfigServer } from "@/lib/product-grade-server";
import { fetchAllPaginated } from "@/lib/supabase-helpers";
import {
  computeCarryOpenSlots,
  computeLatex3TierBreakdown,
  isLatexDayChuyen,
  predictionCapRatioForLine,
  type KienAllocationsMap,
} from "@/lib/product-prediction-3tier";
import {
  assertProductAccess,
  assertProductAdmin,
  resolveProductActor,
} from "@/app/dashboard/product/confirm/report-access";
import {
  PREDICT_MANAGE_PERMISSIONS,
  PREDICT_VIEW_PERMISSIONS,
  computeNganCapacities,
  dayChuyenFromLoaiNl,
  getExistingRealKg,
  getNganReservedKg,
  getReservedKgForPartialKien,
  loadActiveProductionNgans,
  loadClosedNganIds,
  loadNgansByIds,
  loadPredictNgansWithCapacity,
  loadPredictedKgMap,
  type PredictAvailableNgan,
} from "@/app/dashboard/product/predict/prediction-server";
import { createNlBatch, loadNlLots, type NlBatchInput } from "@/app/dashboard/product/predict/nl-server";
import { isThuPham, sameMainGrade, type NlLine, type NlLot } from "@/lib/ngoai-le";

export type { PredictAvailableNgan } from "@/app/dashboard/product/predict/prediction-server";

type Token = string | null;

async function viewer(token: Token, factoryId: string): Promise<string> {
  return assertProductAccess(token, factoryId, PREDICT_VIEW_PERMISSIONS, "xem dự đoán số lô");
}
async function manager(token: Token, factoryId: string, action = "quản lý dự đoán số lô"): Promise<string> {
  return assertProductAccess(token, factoryId, PREDICT_MANAGE_PERMISSIONS, action);
}
function errMsg(err: unknown, fallback: string): string {
  if (err instanceof Error) return err.message;
  const m = (err as { message?: string } | null)?.message;
  return m || fallback;
}

function chunk<T>(items: T[], size = 200): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export async function loadPredictAvailableNgans(token: Token, factoryId: string): Promise<PredictAvailableNgan[]> {
  await viewer(token, factoryId);
  const rows = await loadPredictNgansWithCapacity(factoryId);
  return rows.filter((x) => x.availableKg > 0.5).map((x) => x.ngan);
}

export async function loadNlPredictionLots(token: Token, factoryId: string, line: NlLine): Promise<NlLot[]> {
  await viewer(token, factoryId);
  return loadNlLots(factoryId, line);
}

export async function createNlPrediction(token: Token, factoryId: string, input: NlBatchInput): Promise<{ ok: true; batchId: string } | { ok: false; message: string }> {
  try {
    const userId = await manager(token, factoryId, "tạo dự đoán số lô");
    return { ok: true, batchId: await createNlBatch(factoryId, userId, input) };
  } catch (err) {
    return { ok: false, message: errMsg(err, "Không tạo được lô ngoại lệ.") };
  }
}

// Lấy ngăn theo id (kể cả đã đóng dự kiến / hết dung lượng) — CHỈ trong nhà máy (P8).
export async function loadNgansByIdsRaw(token: Token, factoryId: string, ids: string[]): Promise<PredictAvailableNgan[]> {
  await viewer(token, factoryId);
  return loadNgansByIds(factoryId, ids);
}

type KienLetterLower = "a" | "b" | "c" | "d";

type KienFillInfo = {
  letter: KienLetterLower;
  realCount: number;
  originNganId: string | null;
  status: "empty" | "partial" | "full";
};

export type RealContinuation = {
  maLo: string;
  num: number;
  unassignableLetters: KienLetterLower[];
  openLetters: KienLetterLower[];
};

const KIEN_LETTERS_LOWER: KienLetterLower[] = ["a", "b", "c", "d"];

// Phát hiện lô thật "Dở dang" cùng series (loai_csr+loai_banh+suffix+year) CHƯA từng được bridge
// vào lot_prediction_lots — dùng để RPC tự tạo dòng nối tiếp đúng kiện còn trống (vd kiện D).
// Xem .claude/rules/06-module-production.md mục "4.6".
async function findRealContinuationForSeries(
  factoryId: string,
  loaiCsr: string,
  loaiBanh: number,
  suffix: string,
  year: string,
  maxPerKien: number,
): Promise<RealContinuation | null> {
  const supabase = getSupabaseAdmin();
  const { data: realLot } = await supabase
    .from("lots")
    .select("id,ma_lo,num")
    .eq("factory_id", factoryId)
    .eq("loai_csr", loaiCsr)
    .eq("loai_banh", loaiBanh)
    .eq("suffix", suffix)
    .eq("year", year)
    .eq("trang_thai", "Dở dang")
    .order("num", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!realLot) return null;

  const { data: existingBridge } = await supabase
    .from("lot_prediction_lots")
    .select("id")
    .eq("factory_id", factoryId)
    .eq("loai_csr", loaiCsr)
    .eq("ma_lo", realLot.ma_lo)
    .neq("trang_thai", "Hủy")
    .maybeSingle();
  if (existingBridge) return null;

  const { data: txs } = await supabase
    .from("lot_transactions")
    .select("ngan_id,ngay_nhap,kien_a,kien_b,kien_c,kien_d,created_at")
    .eq("lot_id", realLot.id)
    .order("ngay_nhap", { ascending: true })
    .order("created_at", { ascending: true });

  const kienInfo: KienFillInfo[] = KIEN_LETTERS_LOWER.map((letter) => {
    let sum = 0;
    let originNganId: string | null = null;
    (txs || []).forEach((tx) => {
      const val = Number((tx as unknown as Record<string, number>)[`kien_${letter}`] || 0);
      if (val > 0) {
        sum += val;
        originNganId = tx.ngan_id;
      }
    });
    const status: KienFillInfo["status"] = sum <= 0 ? "empty" : sum >= maxPerKien ? "full" : "partial";
    return { letter, realCount: sum, originNganId, status };
  });

  const unassignableLetters = kienInfo.filter((k) => k.status !== "empty").map((k) => k.letter);
  const openLetters = kienInfo.filter((k) => k.status === "empty").map((k) => k.letter);
  return { maLo: realLot.ma_lo, num: realLot.num, unassignableLetters, openLetters };
}

export type PendingCarryLot = {
  id: string;
  ma_lo: string;
  num: number;
  kien_a_ngan_id: string | null;
  kien_b_ngan_id: string | null;
  kien_c_ngan_id: string | null;
  kien_d_ngan_id: string | null;
  // Kiện đã có thật ngoài đời (không qua dự đoán) — không được tính vào số kiện "sẽ tiếp tục".
  unassignable_kien: string[];
  kien_allocations?: KienAllocationsMap | null;
  max_per_kien?: number | null;
  carry_over_status?: string;
};

export type SeriesCarryState = {
  /** Lô dở dang đang chờ nối tiếp (carry_over_status !== 'abandoned' và thực tế còn kiện/bành trống). */
  pending: PendingCarryLot | null;
  /** Các lô từng bị đánh dấu 'abandoned' nhưng thực tế vẫn còn kiện/bành trống — cho phép chọn nối lại thủ công. */
  abandonedOpen: PendingCarryLot[];
};

function hasOpenKienOnPredRow(
  row: {
    kien_a_ngan_id: string | null;
    kien_b_ngan_id: string | null;
    kien_c_ngan_id: string | null;
    kien_d_ngan_id: string | null;
    unassignable_kien: string[] | null;
    kien_allocations?: KienAllocationsMap | null;
    max_per_kien?: number | null;
  },
  maxPerKien = 36,
): boolean {
  return computeCarryOpenSlots(row, maxPerKien).length > 0;
}

// Tìm trạng thái carry-over của series (loai_csr + loai_banh + suffix + year):
// Dựa trên KIỆN / BÀNH THỰC TẾ CÒN TRỐNG (hỗ trợ cả kiện chia bành Mủ nước qua kien_allocations),
// lọc bỏ kiện đã có bành thật (nếu lô đã gắn real_lot_id).
export async function findSeriesCarryState(
  token: Token,
  factoryId: string,
  loaiCsr: string,
  loaiBanh: number,
  suffix: string,
  year: string,
): Promise<SeriesCarryState> {
  await viewer(token, factoryId);
  const supabase = getSupabaseAdmin();
  const cfg = getLoaiBanhConfig(loaiCsr, loaiBanh, await loadGradeConfigServer(factoryId));
  const maxPerKien = cfg.max_per_kien;

  const baseQuery = (cols: string) =>
    supabase
      .from("lot_prediction_lots")
      .select(cols)
      .eq("factory_id", factoryId)
      .eq("loai_csr", loaiCsr)
      .eq("loai_banh", loaiBanh)
      .eq("suffix", suffix)
      .eq("year", year)
      .neq("trang_thai", "Hủy")
      .or(
        "kien_a_ngan_id.is.null,kien_b_ngan_id.is.null,kien_c_ngan_id.is.null,kien_d_ngan_id.is.null,carry_over_status.eq.pending",
      )
      .order("num", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(30);

  let { data, error } = await baseQuery(
    "id,ma_lo,num,kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id,unassignable_kien,kien_allocations,max_per_kien,carry_over_status,real_lot_id,created_at",
  );
  if (error && /kien_allocations|max_per_kien/i.test(error.message || "")) {
    const fb = await baseQuery(
      "id,ma_lo,num,kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id,unassignable_kien,carry_over_status,real_lot_id,created_at",
    );
    data = fb.data;
    error = fb.error;
  }
  if (error) throw new Error(error.message);

  type RawCarryRow = PendingCarryLot & {
    carry_over_status: string;
    real_lot_id: string | null;
    created_at: string;
  };
  const candidates = ((data || []) as unknown as RawCarryRow[]).filter((r) => hasOpenKienOnPredRow(r, maxPerKien));
  if (candidates.length === 0) return { pending: null, abandonedOpen: [] };

  // Nếu lô dự kiến đã liên kết real_lot_id, trừ thêm các kiện thực tế đã đủ bành trong lot_transactions
  const realLotIds = candidates.map((c) => c.real_lot_id).filter((id): id is string => !!id);
  const realProducedByLot = new Map<string, Set<string>>();
  if (realLotIds.length > 0) {
    const { data: txRows, error: txErr } = await supabase
      .from("lot_transactions")
      .select("lot_id,kien_a,kien_b,kien_c,kien_d")
      .in("lot_id", realLotIds);
    if (txErr) throw new Error(txErr.message);
    const sumByLot = new Map<string, { a: number; b: number; c: number; d: number }>();
    for (const tx of txRows || []) {
      const cur = sumByLot.get(tx.lot_id) || { a: 0, b: 0, c: 0, d: 0 };
      cur.a += Number(tx.kien_a || 0);
      cur.b += Number(tx.kien_b || 0);
      cur.c += Number(tx.kien_c || 0);
      cur.d += Number(tx.kien_d || 0);
      sumByLot.set(tx.lot_id, cur);
    }
    for (const [lotId, sums] of sumByLot) {
      const set = new Set<string>();
      if (sums.a >= maxPerKien) set.add("a");
      if (sums.b >= maxPerKien) set.add("b");
      if (sums.c >= maxPerKien) set.add("c");
      if (sums.d >= maxPerKien) set.add("d");
      realProducedByLot.set(lotId, set);
    }
  }

  const normalized: PendingCarryLot[] = [];
  for (const row of candidates) {
    const extraProduced = row.real_lot_id ? realProducedByLot.get(row.real_lot_id) : undefined;
    const mergedUnassignable = Array.from(
      new Set([
        ...(row.unassignable_kien || []).map((x) => x.toLowerCase()),
        ...(extraProduced ? [...extraProduced] : []),
      ]),
    );
    const normRow: PendingCarryLot = {
      id: row.id,
      ma_lo: row.ma_lo,
      num: row.num,
      kien_a_ngan_id: row.kien_a_ngan_id,
      kien_b_ngan_id: row.kien_b_ngan_id,
      kien_c_ngan_id: row.kien_c_ngan_id,
      kien_d_ngan_id: row.kien_d_ngan_id,
      unassignable_kien: mergedUnassignable,
      kien_allocations: row.kien_allocations ?? null,
      max_per_kien: row.max_per_kien ?? maxPerKien,
      carry_over_status: row.carry_over_status,
    };
    if (hasOpenKienOnPredRow(normRow, maxPerKien)) normalized.push(normRow);
  }

  const activeOpen = normalized
    .filter((r) => r.carry_over_status !== "abandoned")
    .sort((a, b) => {
      const pa = a.carry_over_status === "pending" ? 0 : 1;
      const pb = b.carry_over_status === "pending" ? 0 : 1;
      return pa - pb || b.num - a.num;
    });
  const abandonedOpen = normalized.filter((r) => r.carry_over_status === "abandoned");

  return {
    pending: activeOpen[0] || null,
    abandonedOpen,
  };
}

export async function findPendingCarryLot(
  token: Token,
  factoryId: string,
  loaiCsr: string,
  loaiBanh: number,
  suffix: string,
  year: string,
): Promise<PendingCarryLot | null> {
  const state = await findSeriesCarryState(token, factoryId, loaiCsr, loaiBanh, suffix, year);
  return state.pending;
}

export type PredictPreviewInput = {
  factoryId: string;
  nganId: string;
  tongKho: number;
  dayChuyen?: string;
  loaiCsr: string;
  loaiBanh: number;
  // Số kiện sẽ được RPC gán cho ĐÚNG ngăn này nếu người dùng chọn "Tiếp tục lô dở dang" (chỉ ngăn đầu).
  continuationKienCount?: number;
  // Khối lượng (kg) nối tiếp chính xác (bao gồm trường hợp nối kiện lẻ bành Mủ nước).
  continuationKg?: number;
};

export type PredictPreview = {
  kienWeightKg: number;
  lotWeightKg: number;
  maxPerKien: number;
  loaiBanh: number;
  capRatio: number;
  availableKg: number;
  suggestedLotCount: number;
  suggestedTrailingKien: number;
  suggestedTrailingBanh: number;
  /** Phân rã sức chứa (kg) để hiển thị rõ: trần dự đoán − (thành phẩm thật + đã dự kiến + giữ chỗ + nối tiếp lô dở dang). */
  capKg: number;
  existingRealKg: number;
  predictedKg: number;
  reservedKg: number;
  continuationKg: number;
};

export async function previewLotPrediction(token: Token, input: PredictPreviewInput): Promise<PredictPreview> {
  await viewer(token, input.factoryId);
  const cfg = getLoaiBanhConfig(input.loaiCsr, input.loaiBanh, await loadGradeConfigServer(input.factoryId));
  const kienW = calcKienWeightKg(cfg);
  const lotW = kienW * 4;
  const capRatio = predictionCapRatioForLine(input.dayChuyen);
  const [existingRealKg, predictedMap, reservedKg] = await Promise.all([
    getExistingRealKg(input.factoryId, input.nganId),
    loadPredictedKgMap(input.factoryId),
    getNganReservedKg(input.factoryId, input.nganId),
  ]);
  const capKg = Number(input.tongKho || 0) * capRatio;
  const continuationKg =
    input.continuationKg != null ? Number(input.continuationKg) : (input.continuationKienCount || 0) * kienW;
  const usedKg = existingRealKg + (predictedMap[input.nganId] || 0) + reservedKg + continuationKg;
  const availableKg = Math.max(0, capKg - usedKg);
  const breakdown = computeLatex3TierBreakdown({
    availableKg,
    loaiBanh: cfg.loai_banh,
    maxPerKien: cfg.max_per_kien,
    kienWeightKg: kienW,
  });
  return {
    kienWeightKg: kienW,
    lotWeightKg: lotW,
    maxPerKien: cfg.max_per_kien,
    loaiBanh: cfg.loai_banh,
    capRatio,
    availableKg,
    suggestedLotCount: breakdown.maxFullLots,
    suggestedTrailingKien: breakdown.maxTrailingKien,
    suggestedTrailingBanh: isLatexDayChuyen(input.dayChuyen) ? breakdown.maxTrailingBanh : 0,
    capKg,
    existingRealKg,
    predictedKg: predictedMap[input.nganId] || 0,
    reservedKg,
    continuationKg,
  };
}

type CreateLotPredictionBatchInput = {
  factoryId: string;
  nganId: string;
  dayChuyen: string;
  loaiCsr: string;
  loaiBanh: number;
  boc: string;
  tham: string;
  suffix: string;
  year: string;
  requestedLotCount: number | null;
  carryResolution: "continue" | "skip" | null;
  /** Chỉ định rõ lô dở dang cần nối tiếp (vd nối lại lô từng bị đánh dấu 'abandoned'). */
  continueLotId?: string | null;
  createdBy: string | null;
  trailingKienCount: number | null;
  trailingBanhCount?: number | null;
  closesNgan: boolean;
  overrideStartNum: number | null;
};

export type CreateLotPredictionBatchResult =
  | {
      ok: true;
      batchId: string;
      suggestedLotCount: number;
      createdCount: number;
      nextNum: number;
      createdIds: string[];
      carryContinued: boolean;
    }
  | { ok: false; needsCarryDecision: true; pendingId: string; pendingMaLo: string }
  | { ok: false; needsCarryDecision: false; message: string };

async function createLotPredictionBatch(input: CreateLotPredictionBatchInput): Promise<CreateLotPredictionBatchResult> {
  const supabase = getSupabaseAdmin();
  const cfg = getLoaiBanhConfig(input.loaiCsr, input.loaiBanh, await loadGradeConfigServer(input.factoryId));
  const kienW = calcKienWeightKg(cfg);
  const [existingRealKg, reservedKg, continuation] = await Promise.all([
    getExistingRealKg(input.factoryId, input.nganId),
    getNganReservedKg(input.factoryId, input.nganId),
    findRealContinuationForSeries(input.factoryId, input.loaiCsr, input.loaiBanh, input.suffix, input.year, cfg.max_per_kien),
  ]);

  const rpcParams: Record<string, unknown> = {
    p_factory_id: input.factoryId,
    p_ngan_id: input.nganId,
    p_day_chuyen: input.dayChuyen,
    p_loai_csr: input.loaiCsr,
    p_loai_banh: input.loaiBanh,
    p_boc: input.boc,
    p_tham: input.tham,
    p_suffix: input.suffix,
    p_year: input.year,
    p_kien_weight_kg: kienW,
    p_existing_real_kg: existingRealKg,
    p_requested_lot_count: input.requestedLotCount,
    p_carry_resolution: input.carryResolution,
    p_created_by: input.createdBy,
    p_reserved_kg: reservedKg,
    p_real_lot_ma_lo: continuation?.maLo ?? null,
    p_real_lot_num: continuation?.num ?? null,
    p_real_unassignable_kien: continuation?.unassignableLetters ?? null,
    p_requested_trailing_kien: input.trailingKienCount,
    p_closes_ngan: input.closesNgan,
    p_override_start_num: input.overrideStartNum,
  };
  if (input.continueLotId) {
    rpcParams.p_continue_lot_id = input.continueLotId;
  }
  if (isLatexDayChuyen(input.dayChuyen) || input.trailingBanhCount != null) {
    rpcParams.p_requested_trailing_banh = input.trailingBanhCount ?? null;
    rpcParams.p_max_per_kien = cfg.max_per_kien;
  }

  const { data, error } = await supabase.rpc("create_lot_prediction_batch", rpcParams);

  if (error) {
    const match = /CARRY_PENDING:([0-9a-fA-F-]+):(.+)/.exec(error.message || "");
    if (match) {
      return { ok: false, needsCarryDecision: true, pendingId: match[1], pendingMaLo: match[2] };
    }
    return { ok: false, needsCarryDecision: false, message: error.message };
  }

  const result = data as {
    batch_id: string;
    suggested_lot_count: number;
    created_count: number;
    next_num: number;
    created_ids: string[];
    carry_continued: boolean;
  };
  return {
    ok: true,
    batchId: result.batch_id,
    suggestedLotCount: result.suggested_lot_count,
    createdCount: result.created_count,
    nextNum: result.next_num,
    createdIds: result.created_ids || [],
    carryContinued: !!result.carry_continued,
  };
}

export type CreateLotPredictionBatchMultiInput = Omit<CreateLotPredictionBatchInput, "nganId" | "createdBy"> & {
  // Danh sách ngăn ĐÃ SẮP XẾP đúng thứ tự tiêu thụ (Đang sản xuất trước, rồi theo thứ tự bấm chọn).
  nganIds: string[];
};

export type CreateLotPredictionBatchMultiResult =
  | { ok: true; results: Array<CreateLotPredictionBatchResult & { ok: true }> }
  | {
      ok: false;
      completedResults: Array<CreateLotPredictionBatchResult & { ok: true }>;
      failedNganId: string;
      error: CreateLotPredictionBatchResult & { ok: false };
    }
  | { ok: false; emptyResult: true; message: string };

async function cleanupEmptyBatches(batchIds: string[]): Promise<void> {
  if (batchIds.length === 0) return;
  const supabase = getSupabaseAdmin();
  await supabase.from("lot_prediction_batches").delete().in("id", batchIds);
}

// Xử lý tuần tự nhiều ngăn: dùng hết ngăn 1 rồi mới sang ngăn 2 (gọi lại RPC 1-ngăn). Carry-over phát sinh
// trong cùng thao tác tự "continue"; chỉ ngăn ĐẦU TIÊN có thể cần hỏi người dùng (needsCarryDecision).
async function checkTankCsrSuffix(factoryId: string, nganIds: string[], loaiCsr: string, suffix: string): Promise<string | null> {
  const supabase = getSupabaseAdmin();
  const { data: tanks, error } = await supabase
    .from("latex_tanks")
    .select("ngan_id,ma_ho,csr_du_kien,nguon_goc")
    .eq("factory_id", factoryId)
    .in("ngan_id", nganIds);
  if (error || !tanks || tanks.length === 0) return null;
  const { data: ngRows } = await supabase.from("ngans").select("id,chung_nhan").in("id", tanks.map((t) => t.ngan_id));
  const certOf = new Map((ngRows || []).map((n) => [n.id as string, (n.chung_nhan as string | null) ?? null]));
  const { data: sfx } = await supabase.from("suffixes").select("code,name,nguon,chung_nhan").eq("factory_id", factoryId);
  for (const t of tanks) {
    if (!t.csr_du_kien) return `Hồ ${t.ma_ho} chưa chọn chủng loại dự kiến — chọn ở form hồ trước khi dự đoán.`;
    if (!sameMainGrade(t.csr_du_kien, loaiCsr)) return `Hồ ${t.ma_ho} dự kiến ${t.csr_du_kien} — không dự đoán ${loaiCsr} được.`;
    const r = resolveTankSuffix(t.nguon_goc, certOf.get(t.ngan_id as string), (sfx || []) as SuffixWithCert[]);
    if (!r.ok) return `Hồ ${t.ma_ho}: ${r.reason}`;
    if (r.code !== String(suffix || "").trim().toLowerCase()) {
      return `Hồ ${t.ma_ho} phải dùng hậu tố "${r.code || "trống"}" (theo nguồn gốc + chứng nhận của hồ).`;
    }
  }
  return null;
}

export async function createLotPredictionBatchMulti(
  token: Token,
  input: CreateLotPredictionBatchMultiInput,
): Promise<CreateLotPredictionBatchMultiResult> {
  let createdBy: string;
  try {
    createdBy = await manager(token, input.factoryId, "tạo dự đoán số lô");
  } catch (err) {
    return { ok: false, emptyResult: true, message: errMsg(err, "Không có quyền tạo dự đoán.") };
  }
  // Ngăn phải thuộc nhà máy (P8).
  const owned = await loadNgansByIds(input.factoryId, input.nganIds);
  if (owned.length !== new Set(input.nganIds).size) {
    return { ok: false, emptyResult: true, message: "Có ngăn không thuộc nhà máy hiện tại — tải lại trang." };
  }
  // Hồ Mủ nước (sau test 2026-12-13): CSR = chủng loại dự kiến của hồ, hậu tố = theo (nguồn gốc, chứng nhận) hồ.
  const tankErr = await checkTankCsrSuffix(input.factoryId, input.nganIds, input.loaiCsr, input.suffix);
  if (tankErr) return { ok: false, emptyResult: true, message: tankErr };

  const results: Array<CreateLotPredictionBatchResult & { ok: true }> = [];
  let remainingCap = input.requestedLotCount;

  for (let i = 0; i < input.nganIds.length; i++) {
    const nganId = input.nganIds[i];
    const isFirst = i === 0;
    const result = await createLotPredictionBatch({
      ...input,
      nganId,
      createdBy,
      requestedLotCount: remainingCap,
      carryResolution: isFirst ? input.carryResolution : "continue",
      continueLotId: isFirst ? input.continueLotId : null,
      overrideStartNum: isFirst ? input.overrideStartNum : null,
    });
    if (!result.ok) {
      return { ok: false, completedResults: results, failedNganId: nganId, error: result };
    }
    results.push(result);
    if (remainingCap != null) {
      remainingCap = Math.max(0, remainingCap - result.createdCount);
      if (remainingCap === 0) break;
    }
  }

  const totalCreatedRows = results.reduce((sum, r) => sum + r.createdIds.length, 0);
  const anyContinued = results.some((r) => r.carryContinued);
  if (totalCreatedRows === 0 && !anyContinued) {
    await cleanupEmptyBatches(results.map((r) => r.batchId));
    return {
      ok: false,
      emptyResult: true,
      message: "Ngăn đã chọn không còn đủ dung lượng để tạo thêm lô dự kiến nào (kể cả lô lẻ).",
    };
  }

  return { ok: true, results };
}

// Gợi ý số lô kế tiếp cho "bắt đầu lô mới" — mirror fallback MAX+1 của RPC theo (loai_csr, suffix, year), không tách theo loai_banh.
export async function suggestNextLotNum(
  token: Token,
  factoryId: string,
  loaiCsr: string,
  _loaiBanh: number,
  suffix: string,
  year: string,
): Promise<number> {
  await viewer(token, factoryId);
  const supabase = getSupabaseAdmin();
  const [lotsRes, predictionRes] = await Promise.all([
    supabase
      .from("lots")
      .select("num")
      .eq("factory_id", factoryId)
      .eq("loai_csr", loaiCsr)
      .eq("suffix", suffix)
      .eq("year", year)
      .order("num", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("lot_prediction_lots")
      .select("num")
      .eq("factory_id", factoryId)
      .eq("loai_csr", loaiCsr)
      .eq("suffix", suffix)
      .eq("year", year)
      .neq("trang_thai", "Hủy")
      .order("num", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const maxLots = Number(lotsRes.data?.num || 0);
  const maxPrediction = Number(predictionRes.data?.num || 0);
  return Math.max(maxLots, maxPrediction) + 1;
}

export async function checkLotNumTaken(
  token: Token,
  factoryId: string,
  loaiCsr: string,
  suffix: string,
  year: string,
  num: number,
): Promise<{ taken: boolean; maLo: string }> {
  await viewer(token, factoryId);
  const normSuffix = (suffix || "").trim();
  const maLo = buildMaLo(num, normSuffix, year);
  const supabase = getSupabaseAdmin();
  let lotsQuery = supabase
    .from("lots")
    .select("id,suffix,ma_lo")
    .eq("factory_id", factoryId)
    .eq("year", year)
    .eq("num", num);
  let predQuery = supabase
    .from("lot_prediction_lots")
    .select("id,suffix,ma_lo")
    .eq("factory_id", factoryId)
    .eq("year", year)
    .eq("num", num)
    .neq("trang_thai", "Hủy");
  if (loaiCsr) {
    lotsQuery = lotsQuery.eq("loai_csr", loaiCsr);
    predQuery = predQuery.eq("loai_csr", loaiCsr);
  }
  const [lotsRes, predictionRes] = await Promise.all([lotsQuery, predQuery]);
  const suffixKey = normSuffix.toLowerCase();
  const matchRow = (r: { suffix: string | null; ma_lo: string | null }) =>
    String(r.suffix || "").trim().toLowerCase() === suffixKey ||
    String(r.ma_lo || "").trim().toLowerCase() === maLo.toLowerCase();
  const takenInLots = (lotsRes.data || []).some(matchRow);
  const takenInPred = (predictionRes.data || []).some(matchRow);
  return { taken: takenInLots || takenInPred, maLo };
}

// Lưu URL PDF nhãn vừa render (icon "mở lại PDF đã lưu"). In / in lại tem cần quyền quản lý (P9).
export async function updateBatchPdfUrl(
  token: Token,
  factoryId: string,
  batchId: string,
  size: "small" | "large",
  url: string,
): Promise<{ ok: boolean; message?: string }> {
  try {
    await manager(token, factoryId, "in nhãn dự đoán");
  } catch (err) {
    return { ok: false, message: errMsg(err, "Không có quyền.") };
  }
  const supabase = getSupabaseAdmin();
  const payload =
    size === "small"
      ? { pdf_small_url: url, pdf_small_generated_at: new Date().toISOString() }
      : { pdf_large_url: url, pdf_large_generated_at: new Date().toISOString() };
  const { error } = await supabase.from("lot_prediction_batches").update(payload).eq("id", batchId).eq("factory_id", factoryId);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

export type PredictionBatchRow = {
  id: string;
  /** null = lô ngoại lệ, không gắn ngăn */
  ngan_id: string | null;
  day_chuyen: string | null;
  loai_csr: string;
  loai_banh: number;
  boc: string | null;
  tham: string | null;
  suffix: string | null;
  year: string | null;
  suggested_lot_count: number;
  requested_lot_count: number | null;
  status: string;
  closes_ngan: boolean;
  created_at: string;
  created_by: string | null;
  pdf_small_url: string | null;
  pdf_small_generated_at: string | null;
  pdf_large_url: string | null;
  pdf_large_generated_at: string | null;
  /** Đợt sinh ra khi CHUYỂN dải kiện từ ngăn khác (migration 20261236). */
  transfer_group_id: string | null;
  transfer_from_ngan_id: string | null;
  transfer_reason: string | null;
  ngans?: { ma_ngan: string; ten_ngan: string } | null;
  transfer_from_ma?: string | null;
  created_by_name?: string | null;
};

export type PredictionBatchFilter = {
  from?: string | null;
  to?: string | null;
  nganIds?: string[];
  loaiCsr?: string[];
  kind?: "all" | "du_doan" | "chuyen_ngan";
  dayChuyen?: "Mủ tạp" | "Mủ nước" | null;
  offset?: number;
  limit?: number;
};

const BATCH_COLUMNS =
  "id,ngan_id,day_chuyen,loai_csr,loai_banh,boc,tham,suffix,year,suggested_lot_count,requested_lot_count,status,closes_ngan,created_at,created_by,pdf_small_url,pdf_small_generated_at,pdf_large_url,pdf_large_generated_at,transfer_group_id,transfer_from_ngan_id,transfer_reason,ngans!lot_prediction_batches_ngan_id_fkey(ma_ngan,ten_ngan)";

// Lịch sử dự đoán — lọc + phân trang "Tải thêm" (trước: cứng 50 dòng mới nhất).
export async function loadPredictionBatches(
  token: Token,
  factoryId: string,
  filter: PredictionBatchFilter = {},
): Promise<{ rows: PredictionBatchRow[]; hasMore: boolean }> {
  await viewer(token, factoryId);
  const supabase = getSupabaseAdmin();
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
  const offset = Math.max(filter.offset ?? 0, 0);
  let q = supabase
    .from("lot_prediction_batches")
    .select(BATCH_COLUMNS)
    .eq("factory_id", factoryId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });
  if (filter.from) q = q.gte("created_at", `${filter.from}T00:00:00+07:00`);
  if (filter.to) q = q.lte("created_at", `${filter.to}T23:59:59.999+07:00`);
  if (filter.nganIds && filter.nganIds.length > 0) q = q.in("ngan_id", filter.nganIds);
  if (filter.loaiCsr && filter.loaiCsr.length > 0) q = q.in("loai_csr", filter.loaiCsr);
  if (filter.kind === "du_doan") q = q.is("transfer_group_id", null);
  if (filter.kind === "chuyen_ngan") q = q.not("transfer_group_id", "is", null);
  if (filter.dayChuyen === "Mủ nước") {
    q = q.ilike("day_chuyen", "%nước%");
  } else if (filter.dayChuyen === "Mủ tạp") {
    q = q.or("day_chuyen.is.null,day_chuyen.not.ilike.%nước%");
  }
  const { data, error } = await q.range(offset, offset + limit);
  if (error) throw new Error(error.message);
  const all = (data || []) as unknown as PredictionBatchRow[];
  const rows = all.slice(0, limit);

  const fromIds = [...new Set(rows.map((r) => r.transfer_from_ngan_id).filter((v): v is string => !!v))];
  const creatorIds = [...new Set(rows.map((r) => r.created_by).filter((v): v is string => !!v))];
  const [fromNgans, profileRes] = await Promise.all([
    loadNgansByIds(factoryId, fromIds),
    creatorIds.length > 0
      ? supabase.from("profiles").select("id,full_name,username").in("id", creatorIds)
      : Promise.resolve({ data: [] as Array<{ id: string; full_name: string | null; username: string | null }> }),
  ]);
  const fromMa = new Map(fromNgans.map((n) => [n.id, n.ma_ngan]));
  const names = new Map((profileRes.data || []).map((p) => [p.id, p.full_name || p.username || "—"]));
  return {
    rows: rows.map((r) => ({
      ...r,
      transfer_from_ma: r.transfer_from_ngan_id ? fromMa.get(r.transfer_from_ngan_id) ?? null : null,
      created_by_name: r.created_by ? names.get(r.created_by) ?? null : null,
    })),
    hasMore: all.length > limit,
  };
}

export type PredictionLotRow = {
  id: string;
  ma_lo: string;
  num: number;
  suffix: string;
  year: string;
  loai_csr: string;
  loai_banh: number;
  boc: string | null;
  tham: string | null;
  kien_weight_kg: number;
  kien_a_ngan_id: string | null;
  kien_b_ngan_id: string | null;
  kien_c_ngan_id: string | null;
  kien_d_ngan_id: string | null;
  // Batch nào THỰC SỰ gán ngăn cho từng kiện (độc lập origin_batch_id) — in đúng nhãn theo đợt.
  kien_a_batch_id: string | null;
  kien_b_batch_id: string | null;
  kien_c_batch_id: string | null;
  kien_d_batch_id: string | null;
  unassignable_kien: string[] | null;
  kien_allocations?: KienAllocationsMap | null;
  max_per_kien?: number | null;
  carry_over_status: string;
  trang_thai: string;
  real_lot_id: string | null;
  origin_batch_id: string;
};

const PREDICTION_LOT_COLUMNS =
  "id,ma_lo,num,suffix,year,loai_csr,loai_banh,boc,tham,kien_weight_kg,kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id,kien_a_batch_id,kien_b_batch_id,kien_c_batch_id,kien_d_batch_id,unassignable_kien,kien_allocations,max_per_kien,carry_over_status,trang_thai,real_lot_id,origin_batch_id";

const PREDICTION_LOT_COLUMNS_LEGACY =
  "id,ma_lo,num,suffix,year,loai_csr,loai_banh,boc,tham,kien_weight_kg,kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id,kien_a_batch_id,kien_b_batch_id,kien_c_batch_id,kien_d_batch_id,unassignable_kien,carry_over_status,trang_thai,real_lot_id,origin_batch_id";

async function loadLotsTouchingBatches(factoryId: string, batchIds: string[]): Promise<PredictionLotRow[]> {
  if (batchIds.length === 0) return [];
  const supabase = getSupabaseAdmin();
  const byId = new Map<string, PredictionLotRow>();
  for (const part of chunk(batchIds, 50)) {
    const idList = part.join(",");
    const orFilter = `origin_batch_id.in.(${idList}),last_batch_id.in.(${idList}),kien_a_batch_id.in.(${idList}),kien_b_batch_id.in.(${idList}),kien_c_batch_id.in.(${idList}),kien_d_batch_id.in.(${idList})`;
    let rows: PredictionLotRow[];
    try {
      rows = await fetchAllPaginated<PredictionLotRow>((from, to) =>
        supabase
          .from("lot_prediction_lots")
          .select(PREDICTION_LOT_COLUMNS)
          .eq("factory_id", factoryId)
          .or(orFilter)
          .order("num", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      );
    } catch (e) {
      const msg = (e as { message?: string } | null)?.message || String(e);
      if (!/kien_allocations|max_per_kien/i.test(msg)) throw new Error(errMsg(e, "Không tải được lô dự kiến."));
      rows = await fetchAllPaginated<PredictionLotRow>((from, to) =>
        supabase
          .from("lot_prediction_lots")
          .select(PREDICTION_LOT_COLUMNS_LEGACY)
          .eq("factory_id", factoryId)
          .or(orFilter)
          .order("num", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      ).catch((err) => {
        throw new Error(errMsg(err, "Không tải được lô dự kiến."));
      });
    }
    for (const r of rows) byId.set(r.id, r);
  }
  return [...byId.values()].sort((a, b) => compareLotYearNum(a, b));
}

// Lô thuộc 1 đợt: do đợt tạo HOẶC có kiện được đợt gán (đợt nối tiếp / đợt chuyển ngăn).
export async function loadPredictionLotsForBatch(token: Token, factoryId: string, batchId: string): Promise<PredictionLotRow[]> {
  await viewer(token, factoryId);
  return loadLotsTouchingBatches(factoryId, [batchId]);
}

// Dùng riêng cho IN NHÃN — page lọc từng KIỆN theo kien_X_batch_id.
export async function loadPredictionLotsForPrint(token: Token, factoryId: string, batchIds: string[]): Promise<PredictionLotRow[]> {
  await manager(token, factoryId, "in nhãn dự đoán");
  return loadLotsTouchingBatches(factoryId, batchIds);
}

export type UpdatePredictionLotInput = {
  factoryId: string;
  predictionLotId: string;
  // CHỈ các kiện thay đổi: string = gán ngăn mới; null = bỏ gán.
  kienAssignments: Partial<Record<"kien_a_ngan_id" | "kien_b_ngan_id" | "kien_c_ngan_id" | "kien_d_ngan_id", string | null>>;
};

export type UpdatePredictionLotResult = { ok: true } | { ok: false; message: string };

// Sửa ngăn từng kiện — RPC update_predicted_lot_kiens (P10): chặn kiện đã sản xuất / có nháp, ghi nhật ký,
// kiểm 110% trong khoá, giữ nguyên batch của kiện không đổi.
export async function updatePredictionLot(token: Token, input: UpdatePredictionLotInput): Promise<UpdatePredictionLotResult> {
  try {
    const actor = await resolveProductActor(token, input.factoryId);
    if (!actor.isAdmin) await manager(token, input.factoryId, "sửa lô dự kiến");
    const assign: Record<string, string | null> = {};
    for (const [key, value] of Object.entries(input.kienAssignments)) {
      const letter = key.replace("kien_", "").replace("_ngan_id", "").toUpperCase();
      if (!["A", "B", "C", "D"].includes(letter)) continue;
      assign[letter] = value || null;
    }
    if (Object.keys(assign).length === 0) return { ok: true };
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.rpc("update_predicted_lot_kiens", {
      p_factory_id: input.factoryId,
      p_pred_id: input.predictionLotId,
      p_assign: assign,
      p_actor_id: actor.userId,
      p_is_admin: actor.isAdmin,
    });
    if (error) return { ok: false, message: error.message };
    return { ok: true };
  } catch (err) {
    return { ok: false, message: errMsg(err, "Không lưu được.") };
  }
}

// Huỷ dự đoán 1 lô — chỉ admin (kiểm ở server, P1).
export async function cancelPredictionLot(token: Token, factoryId: string, predictionLotId: string): Promise<{ ok: boolean; message?: string }> {
  try {
    await assertProductAdmin(token, factoryId, "hủy dự đoán");
  } catch (err) {
    return { ok: false, message: errMsg(err, "Chỉ admin mới được hủy dự đoán.") };
  }
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("lot_prediction_lots")
    .update({ trang_thai: "Hủy" })
    .eq("id", predictionLotId)
    .eq("factory_id", factoryId)
    .is("real_lot_id", null)
    .select("id");
  if (error) return { ok: false, message: error.message };
  if (!data || data.length === 0) return { ok: false, message: "Lô đã thành lô thật hoặc không còn tồn tại — không hủy được." };
  return { ok: true };
}

export type ClosedNgan = {
  id: string;
  ma_ngan: string;
  ten_ngan: string;
  trang_thai: string;
  loai_nl: string;
  ghi_chu: string | null;
  ngay_bd: string | null;
  ngay_kt: string | null;
  tong_kho: number;
  closed_at: string | null;
};

// Ngăn đang "đóng dự kiến" (có batch closes_ngan) — panel ở tab Lịch sử.
export async function loadClosedNgans(token: Token, factoryId: string): Promise<ClosedNgan[]> {
  await viewer(token, factoryId);
  const supabase = getSupabaseAdmin();
  const rows = await fetchAllPaginated<{ id: string; ngan_id: string; created_at: string }>((from, to) =>
    supabase
      .from("lot_prediction_batches")
      .select("id,ngan_id,created_at")
      .eq("factory_id", factoryId)
      .eq("closes_ngan", true)
      .order("id", { ascending: true })
      .range(from, to),
  ).catch((e) => {
    throw new Error(errMsg(e, "Không tải được ngăn đã đóng."));
  });
  const lastClosed = new Map<string, string>();
  for (const r of rows) {
    const prev = lastClosed.get(r.ngan_id);
    if (!prev || r.created_at > prev) lastClosed.set(r.ngan_id, r.created_at);
  }
  const ngans = await loadNgansByIds(factoryId, [...lastClosed.keys()]);
  return ngans
    .map((n) => ({
      id: n.id,
      ma_ngan: n.ma_ngan,
      ten_ngan: n.ten_ngan,
      trang_thai: n.trang_thai,
      loai_nl: n.loai_nl,
      ghi_chu: n.ghi_chu ?? null,
      ngay_bd: n.ngay_bd ?? null,
      ngay_kt: n.ngay_kt ?? null,
      tong_kho: Number(n.tong_kho || 0),
      closed_at: lastClosed.get(n.id) ?? null,
    }))
    .sort((a, b) => a.ma_ngan.localeCompare(b.ma_ngan, "vi", { numeric: true }));
}

// Mở lại ngăn đã đóng dự kiến — chỉ admin (P9).
export async function reopenNganPrediction(token: Token, factoryId: string, nganId: string): Promise<{ ok: boolean; message?: string }> {
  try {
    await assertProductAdmin(token, factoryId, "mở lại ngăn đã đóng dự kiến");
  } catch (err) {
    return { ok: false, message: errMsg(err, "Chỉ admin mới được mở lại.") };
  }
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("lot_prediction_batches")
    .update({ closes_ngan: false })
    .eq("factory_id", factoryId)
    .eq("ngan_id", nganId)
    .eq("closes_ngan", true);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

export type NganLabelFillLookup = {
  id: string;
  ma_ngan: string;
  ten_ngan: string;
  tongKho: number;
  /** Map `${ma_lo}|${A|B|C|D}` -> tỷ lệ % lũy kế TOÀN CỤC của ngăn tại đúng kiện đó (theo thứ tự sản xuất). */
  pctByMaLoKien: Record<string, number>;
};

const KIEN_UPPER_LIST = ["A", "B", "C", "D"] as const;
const KIEN_ORDER_MAP: Record<string, number> = { A: 0, B: 1, C: 2, D: 3 };

// Tính tỷ lệ % lũy kế TOÀN CỤC theo từng ngăn cho màn in nhãn QR:
// Thay vì lấy "tổng mọi lô dự kiến khác của ngăn" làm baseline (gây lỗi in lại đợt cũ bị cộng
// luôn các lô đứng sau như 2255cs… vào 2254cs → 102%/104%), hàm gom TOÀN BỘ kiện thật + dự kiến
// của từng ngăn, sắp đúng thứ tự sản xuất (year, num, suffix, A→B→C→D) rồi cộng dồn từ 0.
export async function loadNganLabelFillLookup(
  token: Token,
  factoryId: string,
  nganIds: string[],
): Promise<Record<string, NganLabelFillLookup>> {
  await viewer(token, factoryId);
  const uniqNganIds = Array.from(new Set(nganIds.filter(Boolean)));
  if (uniqNganIds.length === 0) return {};

  const supabase = getSupabaseAdmin();
  const [ngans, grade] = await Promise.all([
    loadNgansByIds(factoryId, uniqNganIds),
    loadGradeConfigServer(factoryId),
  ]);
  const nganIdSet = new Set(uniqNganIds);

  type TxJoinRow = {
    id: string;
    lot_id: string;
    ngan_id: string | null;
    kien_a: number;
    kien_b: number;
    kien_c: number;
    kien_d: number;
    so_kg: number;
    ngay_nhap: string | null;
    created_at: string | null;
    lots: {
      id: string;
      factory_id: string;
      ma_lo: string;
      num: number;
      suffix: string | null;
      year: string | null;
      loai_csr: string;
      loai_banh: number;
      trang_thai: string;
    };
  };

  type PredNganRow = {
    id: string;
    ma_lo: string;
    num: number;
    suffix: string | null;
    year: string | null;
    kien_weight_kg: number;
    kien_a_ngan_id: string | null;
    kien_b_ngan_id: string | null;
    kien_c_ngan_id: string | null;
    kien_d_ngan_id: string | null;
    unassignable_kien: string[] | null;
    kien_allocations?: KienAllocationsMap | null;
    real_lot_id: string | null;
  };

  const txRows: TxJoinRow[] = [];
  const predById = new Map<string, PredNganRow>();
  for (const part of chunk(uniqNganIds, 50)) {
    const idList = part.join(",");
    const fetchPred = async (withAllocs: boolean) =>
      fetchAllPaginated<PredNganRow>((from, to) => {
        const base = supabase.from("lot_prediction_lots");
        const q = withAllocs
          ? base.select(
              "id,ma_lo,num,suffix,year,kien_weight_kg,kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id,unassignable_kien,kien_allocations,real_lot_id",
            )
          : base.select(
              "id,ma_lo,num,suffix,year,kien_weight_kg,kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id,unassignable_kien,real_lot_id",
            );
        return q
          .eq("factory_id", factoryId)
          .neq("trang_thai", "Hủy")
          .or(
            `kien_a_ngan_id.in.(${idList}),kien_b_ngan_id.in.(${idList}),kien_c_ngan_id.in.(${idList}),kien_d_ngan_id.in.(${idList})`,
          )
          .order("id", { ascending: true })
          .range(from, to);
      });
    const [txPart, predPart] = await Promise.all([
      fetchAllPaginated<TxJoinRow>((from, to) =>
        supabase
          .from("lot_transactions")
          .select(
            "id,lot_id,ngan_id,kien_a,kien_b,kien_c,kien_d,so_kg,ngay_nhap,created_at,lots!inner(id,factory_id,ma_lo,num,suffix,year,loai_csr,loai_banh,trang_thai)",
          )
          .in("ngan_id", part)
          .eq("lots.factory_id", factoryId)
          .order("id", { ascending: true })
          .range(from, to) as unknown as PromiseLike<{ data: TxJoinRow[] | null; error: unknown }>,
      ).catch((e) => {
        throw new Error(errMsg(e, "Không tải được giao dịch ngăn."));
      }),
      fetchPred(true).catch((e) => {
        const msg = (e as { message?: string } | null)?.message || String(e);
        if (/kien_allocations/i.test(msg)) return fetchPred(false);
        throw new Error(errMsg(e, "Không tải được dự đoán của ngăn."));
      }),
    ]);
    txRows.push(...txPart);
    for (const p of predPart) predById.set(p.id, p);
  }

  // Tải đủ giao dịch cho các lô liên quan (lô Dở dang + lô dự kiến đã có real_lot_id) để:
  // (1) tính đúng KL giữ chỗ của kiện dở dang 1 phần; (2) biết kiện nào đã sản xuất thật ở ngăn khác.
  const detailLotIds = Array.from(
    new Set([
      ...txRows.filter((t) => t.lots.trang_thai === "Dở dang").map((t) => t.lot_id),
      ...[...predById.values()].map((p) => p.real_lot_id).filter((id): id is string => !!id),
    ]),
  );
  type SimpleTx = {
    id: string;
    lot_id: string;
    ngan_id: string | null;
    kien_a: number;
    kien_b: number;
    kien_c: number;
    kien_d: number;
    ngay_nhap: string | null;
    created_at: string | null;
  };
  const allTxByLotId = new Map<string, SimpleTx[]>();
  for (const part of chunk(detailLotIds)) {
    const rows = await fetchAllPaginated<SimpleTx>((from, to) =>
      supabase
        .from("lot_transactions")
        .select("id,lot_id,ngan_id,kien_a,kien_b,kien_c,kien_d,ngay_nhap,created_at")
        .in("lot_id", part)
        .order("id", { ascending: true })
        .range(from, to),
    ).catch((e) => {
      throw new Error(errMsg(e, "Không tải được giao dịch lô."));
    });
    for (const r of rows) {
      const arr = allTxByLotId.get(r.lot_id);
      if (arr) arr.push(r);
      else allTxByLotId.set(r.lot_id, [r]);
    }
  }

  const cmpNullable = (a: string | null, b: string | null) => {
    if (a === b) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return a < b ? -1 : 1;
  };

  // Kiện đã sản xuất thật trên BẤT KỲ ngăn nào (theo real_lot_id)
  const producedAnywhere = new Map<string, Set<string>>();
  for (const [lotId, list] of allTxByLotId.entries()) {
    const set = new Set<string>();
    for (const tx of list) {
      if (Number(tx.kien_a || 0) > 0) set.add("A");
      if (Number(tx.kien_b || 0) > 0) set.add("B");
      if (Number(tx.kien_c || 0) > 0) set.add("C");
      if (Number(tx.kien_d || 0) > 0) set.add("D");
    }
    producedAnywhere.set(lotId, set);
  }

  type TimelineEntry = {
    maLo: string;
    year: string;
    num: number;
    suffix: string;
    kien: "A" | "B" | "C" | "D";
    kg: number;
  };
  const entriesByNgan = new Map<string, Map<string, TimelineEntry>>();
  const unallocatedKgByNgan = new Map<string, number>();
  const ensureNganMap = (nid: string) => {
    let m = entriesByNgan.get(nid);
    if (!m) {
      m = new Map<string, TimelineEntry>();
      entriesByNgan.set(nid, m);
    }
    return m;
  };

  // Bước 1: giao dịch sản xuất thật theo từng ngăn
  const dodangMetaById = new Map<string, TxJoinRow["lots"]>();
  for (const tx of txRows) {
    const nid = tx.ngan_id;
    if (!nid || !nganIdSet.has(nid)) continue;
    if (tx.lots.trang_thai === "Dở dang" && !isThuPham(tx.lots.loai_csr)) dodangMetaById.set(tx.lot_id, tx.lots);
    const counts = [
      Number(tx.kien_a || 0),
      Number(tx.kien_b || 0),
      Number(tx.kien_c || 0),
      Number(tx.kien_d || 0),
    ];
    const sumBanh = counts[0] + counts[1] + counts[2] + counts[3];
    const soKg = Number(tx.so_kg || 0);
    if (sumBanh <= 0) {
      if (soKg > 0) unallocatedKgByNgan.set(nid, (unallocatedKgByNgan.get(nid) || 0) + soKg);
      continue;
    }
    const nMap = ensureNganMap(nid);
    KIEN_UPPER_LIST.forEach((L, idx) => {
      const val = counts[idx];
      if (val <= 0) return;
      const partKg = soKg * (val / sumBanh);
      const key = `${tx.lots.ma_lo}|${L}`;
      const existing = nMap.get(key);
      if (existing) {
        existing.kg += partKg;
      } else {
        nMap.set(key, {
          maLo: tx.lots.ma_lo,
          year: tx.lots.year || "",
          num: Number(tx.lots.num || 0),
          suffix: tx.lots.suffix || "",
          kien: L,
          kg: partKg,
        });
      }
    });
  }

  // Bước 2: cộng phần bành còn thiếu ("có chủ") của kiện dở dang 1 phần vào đúng ngăn gốc
  for (const [lotId, lot] of dodangMetaById.entries()) {
    const cfg = getLoaiBanhConfig(lot.loai_csr, lot.loai_banh, grade);
    const txs = [...(allTxByLotId.get(lotId) || [])].sort(
      (a, b) => cmpNullable(a.ngay_nhap, b.ngay_nhap) || cmpNullable(a.created_at, b.created_at),
    );
    KIEN_UPPER_LIST.forEach((L, idx) => {
      const col = `kien_${KIEN_LETTERS_LOWER[idx]}` as "kien_a";
      let sum = 0;
      let originNganId: string | null = null;
      for (const tx of txs) {
        const val = Number(tx[col] || 0);
        if (val > 0) {
          sum += val;
          originNganId = tx.ngan_id;
        }
      }
      if (sum > 0 && sum < cfg.max_per_kien && originNganId && nganIdSet.has(originNganId)) {
        const missingKg = banhToKg(cfg.max_per_kien - sum, Number(lot.loai_banh));
        const nMap = ensureNganMap(originNganId);
        const key = `${lot.ma_lo}|${L}`;
        const existing = nMap.get(key);
        if (existing) existing.kg += missingKg;
        else {
          nMap.set(key, {
            maLo: lot.ma_lo,
            year: lot.year || "",
            num: Number(lot.num || 0),
            suffix: lot.suffix || "",
            kien: L,
            kg: missingKg,
          });
        }
      }
    });
  }

  // Bước 3: toàn bộ kiện dự kiến còn hiệu lực của ngăn (chưa có bành thật) — hỗ trợ kiện chia bành (kien_allocations)
  for (const pred of predById.values()) {
    const unassignable = new Set((pred.unassignable_kien || []).map((x) => x.toUpperCase()));
    const prodSet = pred.real_lot_id ? producedAnywhere.get(pred.real_lot_id) : undefined;
    const w = Number(pred.kien_weight_kg || 0);
    const allocs = pred.kien_allocations || {};
    KIEN_UPPER_LIST.forEach((L, idx) => {
      const lower = KIEN_LETTERS_LOWER[idx];
      if (unassignable.has(L)) return;
      if (prodSet?.has(L)) return;
      const list = Array.isArray(allocs[lower]) ? allocs[lower]! : [];
      if (list.length > 0) {
        const kgByNgan = new Map<string, number>();
        for (const e of list) {
          if (e.ngan_id && nganIdSet.has(e.ngan_id) && Number(e.kg || 0) > 0) {
            kgByNgan.set(e.ngan_id, (kgByNgan.get(e.ngan_id) || 0) + Number(e.kg));
          }
        }
        for (const [nid, partialKg] of kgByNgan) {
          const nMap = ensureNganMap(nid);
          const key = `${pred.ma_lo}|${L}`;
          if (nMap.has(key)) continue;
          nMap.set(key, {
            maLo: pred.ma_lo,
            year: pred.year || "",
            num: Number(pred.num || 0),
            suffix: pred.suffix || "",
            kien: L,
            kg: partialKg,
          });
        }
        return;
      }
      const nid = pred[`kien_${lower}_ngan_id` as "kien_a_ngan_id"];
      if (!nid || !nganIdSet.has(nid)) return;
      const nMap = ensureNganMap(nid);
      const key = `${pred.ma_lo}|${L}`;
      if (nMap.has(key)) return;
      nMap.set(key, {
        maLo: pred.ma_lo,
        year: pred.year || "",
        num: Number(pred.num || 0),
        suffix: pred.suffix || "",
        kien: L,
        kg: w,
      });
    });
  }

  // Bước 4: sắp toàn cục từng ngăn theo (year, num, suffix, A→B→C→D) và tính % lũy kế
  const result: Record<string, NganLabelFillLookup> = {};
  for (const n of ngans) {
    const tongKho = Number(n.tong_kho || 0);
    const nMap = entriesByNgan.get(n.id);
    const sorted = nMap
      ? [...nMap.values()].sort(
          (a, b) =>
            a.year.localeCompare(b.year, undefined, { numeric: true }) ||
            a.num - b.num ||
            a.suffix.localeCompare(b.suffix) ||
            KIEN_ORDER_MAP[a.kien] - KIEN_ORDER_MAP[b.kien],
        )
      : [];
    let cumulativeKg = unallocatedKgByNgan.get(n.id) || 0;
    const pctByMaLoKien: Record<string, number> = {};
    for (const e of sorted) {
      cumulativeKg += e.kg;
      if (tongKho > 0) {
        pctByMaLoKien[`${e.maLo}|${e.kien}`] = (cumulativeKg / tongKho) * 100;
      }
    }
    result[n.id] = {
      id: n.id,
      ma_ngan: n.ma_ngan,
      ten_ngan: n.ten_ngan,
      tongKho,
      pctByMaLoKien,
    };
  }
  return result;
}

export type NganCumulativeBaseline = {
  id: string;
  ma_ngan: string;
  ten_ngan: string;
  tongKho: number;
  // KL nền của ngăn — mọi thứ tính vào tỷ lệ NGOẠI TRỪ các kiện nằm trong chính đợt in hiện tại.
  baselineKg: number;
};

// mã/tên/tong_kho + baselineKg theo ngăn, LOẠI các lô đang in khỏi phần dự kiến (cộng dồn % theo từng kiện).
export async function loadNganCumulativeBaselines(
  token: Token,
  factoryId: string,
  nganIds: string[],
  excludePredictionLotIds: string[],
): Promise<Record<string, NganCumulativeBaseline>> {
  await viewer(token, factoryId);
  if (nganIds.length === 0) return {};
  const supabase = getSupabaseAdmin();
  const ngans = await loadNgansByIds(factoryId, nganIds);

  // Lô đang in đã thành lô thật ⇒ KL thật của chúng nằm trong lot_transactions — loại khỏi real + giữ chỗ
  // để không tính 2 lần (1 ở baseline, 1 ở vòng cộng dồn từng kiện).
  const excludeRealLotIds: string[] = [];
  for (const part of chunk(excludePredictionLotIds)) {
    const { data: predLots, error } = await supabase
      .from("lot_prediction_lots")
      .select("real_lot_id")
      .eq("factory_id", factoryId)
      .in("id", part)
      .not("real_lot_id", "is", null);
    if (error) throw new Error(error.message);
    (predLots || []).forEach((r) => {
      if (r.real_lot_id) excludeRealLotIds.push(r.real_lot_id);
    });
  }

  const [reservedMap, predictedMap] = await Promise.all([
    getReservedKgForPartialKien(factoryId, excludeRealLotIds),
    loadPredictedKgMap(factoryId, excludePredictionLotIds),
  ]);
  const map: Record<string, NganCumulativeBaseline> = {};
  await Promise.all(
    ngans.map(async (n) => {
      const realKg = await getExistingRealKg(factoryId, n.id, excludeRealLotIds);
      map[n.id] = {
        id: n.id,
        ma_ngan: n.ma_ngan,
        ten_ngan: n.ten_ngan,
        tongKho: Number(n.tong_kho || 0),
        baselineKg: realKg + (predictedMap[n.id] || 0) + (reservedMap[n.id] || 0),
      };
    }),
  );
  return map;
}

export type DeletePredictionBatchResult = { ok: true } | { ok: false; message: string };

const KIEN_NGAN_KEYS = ["kien_a_ngan_id", "kien_b_ngan_id", "kien_c_ngan_id", "kien_d_ngan_id"] as const;
const KIEN_BATCH_KEYS = ["kien_a_batch_id", "kien_b_batch_id", "kien_c_batch_id", "kien_d_batch_id"] as const;

// Xoá 1 đợt dự đoán (admin). Chỉ khi mọi lô liên quan chưa dùng thực tế. Lô do đợt khác tạo mà đợt này nối
// tiếp ⇒ hoàn tác đúng phần kiện đợt này gán. Đợt CHUYỂN NGĂN không xoá được (sẽ làm kiện mất ngăn).
export async function deletePredictionBatch(token: Token, factoryId: string, batchId: string): Promise<DeletePredictionBatchResult> {
  try {
    await assertProductAdmin(token, factoryId, "xóa đợt dự đoán");
  } catch (err) {
    return { ok: false, message: errMsg(err, "Chỉ admin mới được xóa đợt dự đoán.") };
  }
  const supabase = getSupabaseAdmin();

  const { data: batch, error: batchErr } = await supabase
    .from("lot_prediction_batches")
    .select("id,transfer_group_id,carry_from_prediction_lot_id")
    .eq("id", batchId)
    .eq("factory_id", factoryId)
    .maybeSingle();
  if (batchErr) return { ok: false, message: batchErr.message };
  if (!batch) return { ok: false, message: "Không tìm thấy đợt dự đoán." };
  if (batch.transfer_group_id) {
    return { ok: false, message: "Đợt chuyển ngăn không xoá được — muốn trả lại, dùng \"Chuyển ngăn dự kiến\" chuyển ngược về ngăn cũ." };
  }

  const { data: ownLots, error: ownErr } = await supabase
    .from("lot_prediction_lots")
    .select("id,real_lot_id,origin_batch_id,kien_a_batch_id,kien_b_batch_id,kien_c_batch_id,kien_d_batch_id")
    .eq("factory_id", factoryId)
    .eq("origin_batch_id", batchId);
  if (ownErr) return { ok: false, message: ownErr.message };
  if ((ownLots || []).some((l) => l.real_lot_id)) {
    return { ok: false, message: "Đợt này có lô đã được dùng thực tế, không thể xóa." };
  }
  if ((ownLots || []).some((l) => KIEN_BATCH_KEYS.some((k) => l[k] && l[k] !== batchId))) {
    return { ok: false, message: "Đợt này có kiện đã được chuyển / nối tiếp sang đợt khác — không xoá được." };
  }

  const kienTouchedQuery = await supabase
    .from("lot_prediction_lots")
    .select(
      "id,real_lot_id,origin_batch_id,unassignable_kien,carry_over_status,kien_allocations,max_per_kien,kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id,kien_a_batch_id,kien_b_batch_id,kien_c_batch_id,kien_d_batch_id",
    )
    .eq("factory_id", factoryId)
    .neq("origin_batch_id", batchId)
    .or(
      `kien_a_batch_id.eq.${batchId},kien_b_batch_id.eq.${batchId},kien_c_batch_id.eq.${batchId},kien_d_batch_id.eq.${batchId}`,
    );
  let kienTouchedLots: Record<string, unknown>[] | null = (kienTouchedQuery.data as Record<string, unknown>[] | null) ?? null;
  let kienTouchedErr = kienTouchedQuery.error;
  let hasAllocCol = true;
  if (kienTouchedErr && /kien_allocations|max_per_kien/i.test(kienTouchedErr.message)) {
    hasAllocCol = false;
    const legacy = await supabase
      .from("lot_prediction_lots")
      .select(
        "id,real_lot_id,origin_batch_id,unassignable_kien,carry_over_status,kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id,kien_a_batch_id,kien_b_batch_id,kien_c_batch_id,kien_d_batch_id",
      )
      .eq("factory_id", factoryId)
      .neq("origin_batch_id", batchId)
      .or(
        `kien_a_batch_id.eq.${batchId},kien_b_batch_id.eq.${batchId},kien_c_batch_id.eq.${batchId},kien_d_batch_id.eq.${batchId}`,
      );
    kienTouchedLots = (legacy.data as Record<string, unknown>[] | null) ?? null;
    kienTouchedErr = legacy.error;
  }
  if (kienTouchedErr) return { ok: false, message: kienTouchedErr.message };
  if ((kienTouchedLots || []).some((l) => l.real_lot_id)) {
    return {
      ok: false,
      message: "Đợt này đã có kiện được dùng thực tế qua một lô liên kết (nối tiếp từ đợt khác), không thể xóa.",
    };
  }

  for (const lot of kienTouchedLots || []) {
    const revertPayload: Record<string, unknown> = { last_batch_id: lot.origin_batch_id };
    const existingAllocs: KienAllocationsMap = hasAllocCol && lot.kien_allocations
      ? { ...(lot.kien_allocations as KienAllocationsMap) }
      : {};
    let allocChanged = false;

    KIEN_NGAN_KEYS.forEach((nganKey, i) => {
      const batchKey = KIEN_BATCH_KEYS[i];
      const letter = KIEN_LETTERS_LOWER[i];
      const letterEntries = Array.isArray(existingAllocs[letter]) ? existingAllocs[letter]! : [];
      if (letterEntries.length > 0 && letterEntries.some((e) => e.batch_id === batchId)) {
        const remaining = letterEntries.filter((e) => e.batch_id !== batchId);
        allocChanged = true;
        if (remaining.length > 0) {
          existingAllocs[letter] = remaining;
          revertPayload[nganKey] = remaining[0].ngan_id;
          revertPayload[batchKey] = remaining[remaining.length - 1].batch_id;
        } else {
          delete existingAllocs[letter];
          revertPayload[nganKey] = null;
          revertPayload[batchKey] = null;
        }
      } else if (lot[batchKey] === batchId) {
        revertPayload[nganKey] = null;
        revertPayload[batchKey] = null;
      }
    });

    if (hasAllocCol && allocChanged) {
      revertPayload.kien_allocations = existingAllocs;
    }

    const openAfterRevert = computeCarryOpenSlots(
      {
        kien_a_ngan_id: ("kien_a_ngan_id" in revertPayload ? revertPayload.kien_a_ngan_id : lot.kien_a_ngan_id) as string | null,
        kien_b_ngan_id: ("kien_b_ngan_id" in revertPayload ? revertPayload.kien_b_ngan_id : lot.kien_b_ngan_id) as string | null,
        kien_c_ngan_id: ("kien_c_ngan_id" in revertPayload ? revertPayload.kien_c_ngan_id : lot.kien_c_ngan_id) as string | null,
        kien_d_ngan_id: ("kien_d_ngan_id" in revertPayload ? revertPayload.kien_d_ngan_id : lot.kien_d_ngan_id) as string | null,
        unassignable_kien: (lot.unassignable_kien as string[] | null) || null,
        kien_allocations: hasAllocCol ? existingAllocs : null,
        max_per_kien: (lot.max_per_kien as number | null) ?? null,
      },
      36,
    );
    revertPayload.carry_over_status = openAfterRevert.length === 0 ? "none" : "pending";
    const { error: revertErr } = await supabase
      .from("lot_prediction_lots")
      .update(revertPayload)
      .eq("id", String(lot.id));
    if (revertErr) return { ok: false, message: revertErr.message };
  }

  const kienTouchedIds = new Set((kienTouchedLots || []).map((l) => l.id));
  const { data: staleLastBatchLots, error: staleErr } = await supabase
    .from("lot_prediction_lots")
    .select("id,origin_batch_id")
    .eq("factory_id", factoryId)
    .eq("last_batch_id", batchId)
    .neq("origin_batch_id", batchId);
  if (staleErr) return { ok: false, message: staleErr.message };
  for (const lot of staleLastBatchLots || []) {
    if (kienTouchedIds.has(lot.id)) continue;
    const { error: healErr } = await supabase.from("lot_prediction_lots").update({ last_batch_id: lot.origin_batch_id }).eq("id", lot.id);
    if (healErr) return { ok: false, message: healErr.message };
  }

  if ((ownLots || []).length > 0) {
    const { error: delLotsErr } = await supabase
      .from("lot_prediction_lots")
      .delete()
      .eq("factory_id", factoryId)
      .eq("origin_batch_id", batchId);
    if (delLotsErr) return { ok: false, message: delLotsErr.message };
  }

  // Nếu đợt bị xóa từng đánh dấu 'abandoned' cho lô dở dang trước đó (do chọn Bỏ qua) và lô
  // đó vẫn còn kiện trống, khôi phục lại 'pending' để đợt tiếp theo có thể nối tiếp bình thường.
  if (batch.carry_from_prediction_lot_id) {
    const prevCarryQ = await supabase
      .from("lot_prediction_lots")
      .select(
        "id,trang_thai,carry_over_status,kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id,unassignable_kien,kien_allocations,max_per_kien",
      )
      .eq("id", batch.carry_from_prediction_lot_id)
      .eq("factory_id", factoryId)
      .maybeSingle();
    let prevCarry = prevCarryQ.data as {
      id: string;
      trang_thai: string;
      carry_over_status: string;
      kien_a_ngan_id: string | null;
      kien_b_ngan_id: string | null;
      kien_c_ngan_id: string | null;
      kien_d_ngan_id: string | null;
      unassignable_kien: string[] | null;
      kien_allocations?: KienAllocationsMap | null;
      max_per_kien?: number | null;
    } | null;
    if (prevCarryQ.error && /kien_allocations|max_per_kien/i.test(prevCarryQ.error.message)) {
      const legacyPrev = await supabase
        .from("lot_prediction_lots")
        .select(
          "id,trang_thai,carry_over_status,kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id,unassignable_kien",
        )
        .eq("id", batch.carry_from_prediction_lot_id)
        .eq("factory_id", factoryId)
        .maybeSingle();
      prevCarry = legacyPrev.data as typeof prevCarry;
    }
    if (
      prevCarry &&
      prevCarry.trang_thai !== "Hủy" &&
      prevCarry.carry_over_status === "abandoned" &&
      hasOpenKienOnPredRow(prevCarry, Number(prevCarry.max_per_kien || 36))
    ) {
      await supabase
        .from("lot_prediction_lots")
        .update({ carry_over_status: "pending" })
        .eq("id", prevCarry.id);
    }
  }

  const { error: delBatchErr } = await supabase.from("lot_prediction_batches").delete().eq("id", batchId).eq("factory_id", factoryId);
  if (delBatchErr) return { ok: false, message: delBatchErr.message };
  return { ok: true };
}

// ─── Chuyển ngăn dự kiến (đợt 2 GĐ2) ─────────────────────────────────────────────────────────

export type TransferKienState = "movable" | "drafted" | "produced" | "locked" | "elsewhere" | "none";

export type TransferKienCell = {
  letter: "A" | "B" | "C" | "D";
  state: TransferKienState;
  nganId: string | null;
  realBanh: number;
  draftBanh: number;
  draftBy: string[];
};

export type TransferLotRow = {
  id: string;
  ma_lo: string;
  num: number;
  loai_csr: string;
  loai_banh: number;
  boc: string | null;
  kien_weight_kg: number;
  kiens: TransferKienCell[];
};

export type TransferSourceNgan = {
  id: string;
  ma_ngan: string;
  ten_ngan: string;
  trang_thai: string;
  loai_nl: string;
  movableCount: number;
  draftedCount: number;
};

type PredFull = PredictionLotRow;

async function loadKienStates(factoryId: string, preds: PredFull[]): Promise<TransferLotRow[]> {
  if (preds.length === 0) return [];
  const supabase = getSupabaseAdmin();
  const maLos = [...new Set(preds.map((p) => p.ma_lo))];
  const realBanh = new Map<string, number>(); // `${ma_lo}|A`
  const drafts = new Map<string, { banh: number; by: Set<string> }>();
  const maLoByLotId = new Map<string, string>();
  for (const part of chunk(maLos)) {
    const [{ data: lots, error: lotErr }, { data: draftRows, error: draftErr }] = await Promise.all([
      supabase.from("lots").select("id,ma_lo").eq("factory_id", factoryId).in("ma_lo", part),
      supabase.from("product_confirm_drafts").select("ma_lo,kien,so_banh,created_by").eq("factory_id", factoryId).in("ma_lo", part),
    ]);
    if (lotErr) throw new Error(lotErr.message);
    if (draftErr) throw new Error(draftErr.message);
    for (const l of lots || []) maLoByLotId.set(l.id, l.ma_lo);
    for (const d of draftRows || []) {
      const key = `${d.ma_lo}|${d.kien}`;
      const cur = drafts.get(key) || { banh: 0, by: new Set<string>() };
      cur.banh += Number(d.so_banh || 0);
      if (d.created_by) cur.by.add(d.created_by);
      drafts.set(key, cur);
    }
  }
  const lotIds = [...maLoByLotId.keys()];
  for (const part of chunk(lotIds)) {
    const txs = await fetchAllPaginated<{ id: string; lot_id: string; kien_a: number; kien_b: number; kien_c: number; kien_d: number }>(
      (from, to) =>
        supabase
          .from("lot_transactions")
          .select("id,lot_id,kien_a,kien_b,kien_c,kien_d")
          .in("lot_id", part)
          .order("id", { ascending: true })
          .range(from, to),
    ).catch((e) => {
      throw new Error(errMsg(e, "Không tải được giao dịch."));
    });
    for (const t of txs) {
      const maLo = maLoByLotId.get(t.lot_id);
      if (!maLo) continue;
      for (const L of ["A", "B", "C", "D"] as const) {
        const v = Number(t[`kien_${L.toLowerCase()}` as "kien_a"] || 0);
        if (v > 0) realBanh.set(`${maLo}|${L}`, (realBanh.get(`${maLo}|${L}`) || 0) + v);
      }
    }
  }
  const creatorIds = [...new Set([...drafts.values()].flatMap((d) => [...d.by]))];
  const names = new Map<string, string>();
  if (creatorIds.length > 0) {
    const { data: profs } = await supabase.from("profiles").select("id,full_name,username").in("id", creatorIds);
    (profs || []).forEach((p) => names.set(p.id, p.full_name || p.username || "—"));
  }

  return preds
    .map((p) => {
      const unassignable = new Set((p.unassignable_kien || []).map((x) => x.toUpperCase()));
      const kiens: TransferKienCell[] = (["A", "B", "C", "D"] as const).map((L) => {
        const nganId = p[`kien_${L.toLowerCase()}_ngan_id` as "kien_a_ngan_id"];
        const real = realBanh.get(`${p.ma_lo}|${L}`) || 0;
        const dr = drafts.get(`${p.ma_lo}|${L}`);
        let state: TransferKienState;
        if (unassignable.has(L)) state = "locked";
        else if (real > 0) state = "produced";
        else if (!nganId) state = "none";
        else if (dr && dr.banh > 0) state = "drafted";
        else state = "movable";
        return {
          letter: L,
          state,
          nganId: nganId ?? null,
          realBanh: real,
          draftBanh: dr?.banh || 0,
          draftBy: dr ? [...dr.by].map((id) => names.get(id) || "—") : [],
        };
      });
      return {
        id: p.id,
        ma_lo: p.ma_lo,
        num: p.num,
        loai_csr: p.loai_csr,
        loai_banh: Number(p.loai_banh),
        boc: p.boc,
        kien_weight_kg: Number(p.kien_weight_kg || 0),
        kiens,
      };
    })
    .sort((a, b) => compareLotYearNum(a, b));
}

async function loadActivePredRows(factoryId: string, nganId?: string): Promise<PredFull[]> {
  const supabase = getSupabaseAdmin();
  return fetchAllPaginated<PredFull>((from, to) => {
    let q = supabase
      .from("lot_prediction_lots")
      .select(PREDICTION_LOT_COLUMNS)
      .eq("factory_id", factoryId)
      .neq("trang_thai", "Hủy");
    if (nganId) {
      q = q.or(`kien_a_ngan_id.eq.${nganId},kien_b_ngan_id.eq.${nganId},kien_c_ngan_id.eq.${nganId},kien_d_ngan_id.eq.${nganId}`);
    }
    return q.order("id", { ascending: true }).range(from, to);
  }).catch((e) => {
    throw new Error(errMsg(e, "Không tải được lô dự kiến."));
  });
}

// Ngăn nguồn: có ít nhất 1 kiện dự kiến chưa sản xuất (kể cả ngăn đã Đã SX / đã đóng dự kiến — còn kiện treo).
export async function loadTransferSourceNgans(token: Token, factoryId: string): Promise<TransferSourceNgan[]> {
  await manager(token, factoryId, "chuyển ngăn dự kiến");
  const preds = await loadActivePredRows(factoryId);
  // Chỉ lô chưa có bành ở mọi kiện mới chắc chắn "dự kiến"; lô đã thành lô thật phải kiểm từng kiện.
  const rows = await loadKienStates(factoryId, preds);
  const counts = new Map<string, { movable: number; drafted: number }>();
  for (const r of rows) {
    for (const k of r.kiens) {
      if (!k.nganId || (k.state !== "movable" && k.state !== "drafted")) continue;
      const c = counts.get(k.nganId) || { movable: 0, drafted: 0 };
      if (k.state === "movable") c.movable += 1;
      else c.drafted += 1;
      counts.set(k.nganId, c);
    }
  }
  const ngans = await loadNgansByIds(factoryId, [...counts.keys()]);
  return ngans
    .map((n) => ({
      id: n.id,
      ma_ngan: n.ma_ngan,
      ten_ngan: n.ten_ngan,
      trang_thai: n.trang_thai,
      loai_nl: n.loai_nl,
      movableCount: counts.get(n.id)?.movable || 0,
      draftedCount: counts.get(n.id)?.drafted || 0,
    }))
    .sort((a, b) => a.ma_ngan.localeCompare(b.ma_ngan, "vi", { numeric: true }));
}

// Ma trận Lô × kiện A–D của các lô có kiện kế hoạch ở ngăn nguồn.
export async function loadTransferSourceLots(token: Token, factoryId: string, sourceNganId: string): Promise<TransferLotRow[]> {
  await manager(token, factoryId, "chuyển ngăn dự kiến");
  const preds = await loadActivePredRows(factoryId, sourceNganId);
  return loadKienStates(factoryId, preds);
}

export type TransferTargetNgan = {
  id: string;
  ma_ngan: string;
  ten_ngan: string;
  trang_thai: string;
  tong_kho: number;
  usedKg: number;
  availableKg: number;
  closed: boolean;
};

// Ngăn đích: Chờ/Đang SX, còn nguyên liệu, cùng dây chuyền, khác ngăn nguồn — KỂ CẢ ngăn chưa từng dự đoán.
export async function loadTransferTargetNgans(token: Token, factoryId: string, sourceNganId: string): Promise<TransferTargetNgan[]> {
  await manager(token, factoryId, "chuyển ngăn dự kiến");
  const [[source], active, closed] = await Promise.all([
    loadNgansByIds(factoryId, [sourceNganId]),
    loadActiveProductionNgans(factoryId),
    loadClosedNganIds(factoryId),
  ]);
  if (!source) return [];
  const dc = dayChuyenFromLoaiNl(source.loai_nl);
  const candidates = active.filter((n) => n.id !== sourceNganId && dayChuyenFromLoaiNl(n.loai_nl) === dc);
  const caps = await computeNganCapacities(factoryId, candidates);
  return caps
    .map((c) => ({
      id: c.ngan.id,
      ma_ngan: c.ngan.ma_ngan,
      ten_ngan: c.ngan.ten_ngan,
      trang_thai: c.ngan.trang_thai,
      tong_kho: Number(c.ngan.tong_kho || 0),
      usedKg: c.usedKg,
      availableKg: c.availableKg,
      closed: closed.has(c.ngan.id),
    }))
    .sort((a, b) => a.ma_ngan.localeCompare(b.ma_ngan, "vi", { numeric: true }));
}

export type TransferKiensInput = {
  factoryId: string;
  sourceNganId: string;
  targetNganId: string;
  items: Array<{ ma_lo: string; kien: "A" | "B" | "C" | "D" }>;
  moveDrafts: boolean;
  closeSource: boolean;
  reason: string;
};

export type TransferKiensResult =
  | { ok: true; groupId: string; moved: number; movedDrafts: number; usedKg: number; tongKho: number; batchIds: string[] }
  | { ok: false; message: string };

export async function transferPredictedKiens(token: Token, input: TransferKiensInput): Promise<TransferKiensResult> {
  try {
    const actorId = await manager(token, input.factoryId, "chuyển ngăn dự kiến");
    if (!input.reason.trim()) return { ok: false, message: "Nhập lý do chuyển ngăn." };
    if (input.items.length === 0) return { ok: false, message: "Chưa chọn kiện nào để chuyển." };
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("transfer_predicted_kiens_ngan", {
      p_factory_id: input.factoryId,
      p_source_ngan_id: input.sourceNganId,
      p_target_ngan_id: input.targetNganId,
      p_items: input.items,
      p_move_drafts: input.moveDrafts,
      p_close_source: input.closeSource,
      p_reason: input.reason.trim(),
      p_actor_id: actorId,
    });
    if (error) return { ok: false, message: error.message };
    const r = data as { group_id: string; moved: number; moved_drafts: number; target_used_kg: number; target_tong_kho: number; batch_ids: string[] };
    return {
      ok: true,
      groupId: r.group_id,
      moved: r.moved,
      movedDrafts: r.moved_drafts,
      usedKg: Number(r.target_used_kg || 0),
      tongKho: Number(r.target_tong_kho || 0),
      batchIds: r.batch_ids || [],
    };
  } catch (err) {
    return { ok: false, message: errMsg(err, "Không chuyển được ngăn.") };
  }
}
