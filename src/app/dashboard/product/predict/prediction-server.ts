// Phần tính sức chứa ngăn + tra cứu dùng chung của màn Dự đoán / màn quét QR — CHỈ chạy server.
// KHÔNG đặt "use server": các hàm ở đây nhận factoryId tin cậy (đã xác thực ở server action gọi tới),
// nếu là server action thì trình duyệt gọi thẳng được với factoryId tuỳ ý (lỗi P1 đợt 2).
// Công thức sức chứa PHẢI khớp SQL lot_prediction_ngans_used_kg (migration 20261236) —
// scripts/check-prediction-capacity.mjs đối chiếu 2 bên.

import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { banhToKg, getLoaiBanhConfig } from "@/lib/product-lot-config";
import { loadGradeConfigServer } from "@/lib/product-grade-server";
import { isThuPham } from "@/lib/ngoai-le";
import { fetchAllPaginated } from "@/lib/supabase-helpers";
import {
  accumulatePredictionRowKgByNgan,
  predictionCapRatioForLine,
  type KienAllocationsMap,
} from "@/lib/product-prediction-3tier";

export type PredictAvailableNgan = {
  id: string;
  ma_ngan: string;
  ten_ngan: string;
  loai_nl: string;
  tong_kho: number;
  trang_thai: string;
  nguon_goc?: string | null;
  ghi_chu?: string | null;
  chung_nhan?: string | null;
  ngay_bd?: string | null;
  ngay_kt?: string | null;
};

export type NganCapacity = { ngan: PredictAvailableNgan; availableKg: number; usedKg: number };

export const PREDICT_VIEW_PERMISSIONS = ["product.predict_view", "product.predict_manage"];
export const PREDICT_MANAGE_PERMISSIONS = ["product.predict_manage"];

const NGAN_COLUMNS = "id,ma_ngan,ten_ngan,loai_nl,tong_kho,trang_thai,nguon_goc,ghi_chu,chung_nhan,ngay_bd,ngay_kt";
const ACTIVE_NGAN_STATUSES = ["Chờ sản xuất", "Đang sản xuất"];

type KienLetterLower = "a" | "b" | "c" | "d";
const KIEN_LETTERS_LOWER: KienLetterLower[] = ["a", "b", "c", "d"];

function chunk<T>(items: T[], size = 200): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function toError(err: unknown): Error {
  if (err instanceof Error) return err;
  const msg = (err as { message?: string } | null)?.message;
  return new Error(msg || "Lỗi truy vấn dữ liệu.");
}

export function dayChuyenFromLoaiNl(loaiNl: string | null | undefined): string {
  const s = (loaiNl || "").toLowerCase();
  return s.includes("nước") || s.includes("nuoc") ? "Mủ nước" : "Mủ tạp";
}

/** Ngăn Chờ / Đang sản xuất, còn nguyên liệu, của nhà máy + Hồ Mủ nước đã Đóng (dự đoán trước khi cán). */
export async function loadActiveProductionNgans(factoryId: string): Promise<PredictAvailableNgan[]> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("ngans")
    .select(NGAN_COLUMNS)
    .eq("factory_id", factoryId)
    .in("trang_thai", [...ACTIVE_NGAN_STATUSES, "Đóng"])
    .gt("tong_kho", 0)
    .order("ten_ngan", { ascending: true });
  if (error) throw new Error(error.message);
  const rows = (data || []) as PredictAvailableNgan[];
  const closed = rows.filter((n) => n.trang_thai === "Đóng").map((n) => n.id);
  // Chỉ Hồ (latex_tanks) mới được dự đoán khi Đóng; bảng chưa có ⇒ bỏ qua mọi ngăn Đóng.
  const tankIds = new Set<string>();
  for (const part of chunk(closed)) {
    const { data: t, error: tErr } = await supabase.from("latex_tanks").select("ngan_id").in("ngan_id", part);
    if (tErr) break;
    for (const r of (t || []) as { ngan_id: string }[]) tankIds.add(r.ngan_id);
  }
  return rows.filter((n) => n.trang_thai !== "Đóng" || tankIds.has(n.id));
}

/** Ngăn theo id — CHỈ trong nhà máy (P8), không lọc trạng thái. */
export async function loadNgansByIds(factoryId: string, ids: string[]): Promise<PredictAvailableNgan[]> {
  const uniq = Array.from(new Set(ids.filter(Boolean)));
  if (uniq.length === 0) return [];
  const supabase = getSupabaseAdmin();
  const out: PredictAvailableNgan[] = [];
  for (const part of chunk(uniq)) {
    const { data, error } = await supabase.from("ngans").select(NGAN_COLUMNS).eq("factory_id", factoryId).in("id", part);
    if (error) throw new Error(error.message);
    out.push(...((data || []) as PredictAvailableNgan[]));
  }
  return out;
}

/** Id ngăn đã tick "đã dự kiến xong" (có batch closes_ngan). */
export async function loadClosedNganIds(factoryId: string): Promise<Set<string>> {
  const supabase = getSupabaseAdmin();
  const rows = await fetchAllPaginated<{ id: string; ngan_id: string }>((from, to) =>
    supabase
      .from("lot_prediction_batches")
      .select("id,ngan_id")
      .eq("factory_id", factoryId)
      .eq("closes_ngan", true)
      .order("id", { ascending: true })
      .range(from, to),
  ).catch((e) => {
    throw toError(e);
  });
  return new Set(rows.map((r) => r.ngan_id).filter(Boolean));
}

// Σ so_kg giao dịch thật của ngăn (lô cùng nhà máy), phân trang.
export async function getExistingRealKg(
  factoryId: string,
  nganId: string,
  excludeLotIds: string[] = [],
): Promise<number> {
  const supabase = getSupabaseAdmin();
  const excludeSet = new Set(excludeLotIds);
  const rows = await fetchAllPaginated<{ id: string; so_kg: number; lot_id: string }>((from, to) =>
    supabase
      .from("lot_transactions")
      .select("id,so_kg,lot_id,lots!inner(factory_id)")
      .eq("ngan_id", nganId)
      .eq("lots.factory_id", factoryId)
      .order("id", { ascending: true })
      .range(from, to) as unknown as PromiseLike<{ data: { id: string; so_kg: number; lot_id: string }[] | null; error: unknown }>,
  ).catch((e) => {
    throw toError(e);
  });
  return rows.filter((r) => !excludeSet.has(r.lot_id)).reduce((s, r) => s + Number(r.so_kg || 0), 0);
}

type PredRow = {
  id: string;
  kien_a_ngan_id: string | null;
  kien_b_ngan_id: string | null;
  kien_c_ngan_id: string | null;
  kien_d_ngan_id: string | null;
  kien_weight_kg: number;
  kien_allocations?: KienAllocationsMap | null;
};

// Kg dự kiến theo ngăn: kiện của lô dự kiến (Dự kiến, chưa thành lô thật). Hỗ trợ cả kiện nguyên lẫn kiện chia bành (kien_allocations).
export async function loadPredictedKgMap(factoryId: string, excludeIds: string[] = []): Promise<Record<string, number>> {
  const supabase = getSupabaseAdmin();
  let rows: PredRow[];
  try {
    rows = await fetchAllPaginated<PredRow>((from, to) =>
      supabase
        .from("lot_prediction_lots")
        .select("id,kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id,kien_weight_kg,kien_allocations")
        .eq("factory_id", factoryId)
        .eq("trang_thai", "Dự kiến")
        .is("real_lot_id", null)
        .order("id", { ascending: true })
        .range(from, to),
    );
  } catch (e) {
    const msg = (e as { message?: string } | null)?.message || String(e);
    if (!/kien_allocations/i.test(msg)) throw toError(e);
    rows = await fetchAllPaginated<PredRow>((from, to) =>
      supabase
        .from("lot_prediction_lots")
        .select("id,kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id,kien_weight_kg")
        .eq("factory_id", factoryId)
        .eq("trang_thai", "Dự kiến")
        .is("real_lot_id", null)
        .order("id", { ascending: true })
        .range(from, to),
    ).catch((err) => {
      throw toError(err);
    });
  }
  const exclude = new Set(excludeIds);
  const map: Record<string, number> = {};
  for (const r of rows) {
    if (exclude.has(r.id)) continue;
    accumulatePredictionRowKgByNgan(r, map);
  }
  return map;
}

export async function getExistingPredictedKg(factoryId: string, nganId: string, excludeIds: string[] = []): Promise<number> {
  const map = await loadPredictedKgMap(factoryId, excludeIds);
  return map[nganId] || 0;
}

// KL "có chủ" của kiện lô thật Dở dang (xem rule 06 mục 4.6): kiện có 1 phần bành ⇒ phần còn thiếu × loai_banh
// ở ngăn của giao dịch gần nhất (trừ lô ngoại lệ, CSR5: bành lấy từ nhiều ngăn); kiện chưa có bành nhưng đã có ngăn kế hoạch ⇒ trọn kien_weight_kg ở ngăn đó.
export async function getReservedKgForPartialKien(
  factoryId: string,
  excludeLotIds: string[] = [],
): Promise<Record<string, number>> {
  const supabase = getSupabaseAdmin();
  const dodangLots = await fetchAllPaginated<{ id: string; loai_csr: string; loai_banh: number }>((from, to) =>
    supabase
      .from("lots")
      .select("id,loai_csr,loai_banh")
      .eq("factory_id", factoryId)
      .eq("trang_thai", "Dở dang")
      .order("id", { ascending: true })
      .range(from, to),
  ).catch((e) => {
    throw toError(e);
  });
  const excludeSet = new Set(excludeLotIds);
  const activeDodangLots = dodangLots.filter((l) => !excludeSet.has(l.id) && !isThuPham(l.loai_csr));
  const reservedByNgan: Record<string, number> = {};
  if (activeDodangLots.length === 0) return reservedByNgan;

  type PredOfLot = {
    real_lot_id: string | null;
    kien_weight_kg: number;
    unassignable_kien: string[] | null;
    kien_a_ngan_id: string | null;
    kien_b_ngan_id: string | null;
    kien_c_ngan_id: string | null;
    kien_d_ngan_id: string | null;
  };
  type TxRow = {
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

  const ids = activeDodangLots.map((l) => l.id);
  const predByLotId = new Map<string, PredOfLot>();
  const txByLot = new Map<string, TxRow[]>();
  for (const part of chunk(ids)) {
    const [{ data: predRows, error: predErr }, txRows] = await Promise.all([
      supabase
        .from("lot_prediction_lots")
        .select("real_lot_id,kien_weight_kg,unassignable_kien,kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id")
        .eq("factory_id", factoryId)
        .neq("trang_thai", "Hủy")
        .in("real_lot_id", part),
      fetchAllPaginated<TxRow>((from, to) =>
        supabase
          .from("lot_transactions")
          .select("id,lot_id,ngan_id,kien_a,kien_b,kien_c,kien_d,ngay_nhap,created_at")
          .in("lot_id", part)
          .order("id", { ascending: true })
          .range(from, to),
      ).catch((e) => {
        throw toError(e);
      }),
    ]);
    if (predErr) throw new Error(predErr.message);
    for (const r of (predRows || []) as PredOfLot[]) if (r.real_lot_id) predByLotId.set(r.real_lot_id, r);
    for (const t of txRows) {
      const arr = txByLot.get(t.lot_id);
      if (arr) arr.push(t);
      else txByLot.set(t.lot_id, [t]);
    }
  }

  // Thứ tự giao dịch như bản cũ: ngay_nhap tăng dần (null cuối), rồi created_at tăng dần (null cuối).
  const cmp = (a: string | null, b: string | null) => {
    if (a === b) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return a < b ? -1 : 1;
  };

  const grade = await loadGradeConfigServer(factoryId);
  for (const lot of activeDodangLots) {
    const cfg = getLoaiBanhConfig(lot.loai_csr, lot.loai_banh, grade);
    const txs = [...(txByLot.get(lot.id) || [])].sort(
      (a, b) => cmp(a.ngay_nhap, b.ngay_nhap) || cmp(a.created_at, b.created_at),
    );
    KIEN_LETTERS_LOWER.forEach((letter) => {
      let sum = 0;
      let originNganId: string | null = null;
      txs.forEach((tx) => {
        const val = Number(tx[`kien_${letter}`] || 0);
        if (val > 0) {
          sum += val;
          originNganId = tx.ngan_id;
        }
      });
      if (sum > 0 && sum < cfg.max_per_kien && originNganId) {
        const missingBanh = cfg.max_per_kien - sum;
        reservedByNgan[originNganId] = (reservedByNgan[originNganId] || 0) + banhToKg(missingBanh, Number(lot.loai_banh));
      }
      if (sum === 0) {
        const pred = predByLotId.get(lot.id);
        const plannedNgan = pred ? (pred[`kien_${letter}_ngan_id`] as string | null) : null;
        const unassignable = (pred?.unassignable_kien || []).map((x) => x.toLowerCase());
        if (pred && plannedNgan && !unassignable.includes(letter)) {
          reservedByNgan[plannedNgan] = (reservedByNgan[plannedNgan] || 0) + Number(pred.kien_weight_kg || 0);
        }
      }
    });
  }
  return reservedByNgan;
}

export async function getNganReservedKg(factoryId: string, nganId: string): Promise<number> {
  const map = await getReservedKgForPartialKien(factoryId);
  return map[nganId] || 0;
}

// Sức chứa đã dùng / còn lại của từng ngăn — real + dự kiến + giữ chỗ.
// useLinePredictCap = true (màn Dự đoán): Mủ nước dùng 105% QK hồ, Mủ tạp dùng 110%.
export async function computeNganCapacities(
  factoryId: string,
  ngans: PredictAvailableNgan[],
  opts?: { useLinePredictCap?: boolean },
): Promise<NganCapacity[]> {
  if (ngans.length === 0) return [];
  const [reservedMap, predictedMap] = await Promise.all([
    getReservedKgForPartialKien(factoryId),
    loadPredictedKgMap(factoryId),
  ]);
  return Promise.all(
    ngans.map(async (n) => {
      const realKg = await getExistingRealKg(factoryId, n.id);
      const usedKg = realKg + (predictedMap[n.id] || 0) + (reservedMap[n.id] || 0);
      const ratio = opts?.useLinePredictCap ? predictionCapRatioForLine(dayChuyenFromLoaiNl(n.loai_nl)) : 1.1;
      const capKg = Number(n.tong_kho || 0) * ratio;
      return { ngan: n, availableKg: capKg - usedKg, usedKg };
    }),
  );
}

// Ngăn Chờ/Đang SX còn nguyên liệu, chưa "đóng dự kiến", kèm sức chứa (màn Dự đoán).
export async function loadPredictNgansWithCapacity(factoryId: string): Promise<NganCapacity[]> {
  const [ngans, closed] = await Promise.all([loadActiveProductionNgans(factoryId), loadClosedNganIds(factoryId)]);
  return computeNganCapacities(
    factoryId,
    ngans.filter((n) => !closed.has(n.id)),
    { useLinePredictCap: true },
  );
}

// Ngăn cho "Đổi ngăn" khi quét QR: Chờ/Đang SX, còn nguyên liệu — KỂ CẢ ngăn chưa từng dự đoán và ngăn đã
// tick "đã dự kiến xong" (đợt 2: bỏ điều kiện "đã có lịch sử dự đoán"). Trần 110% là chốt chặn cứng.
export async function loadSwapCandidateNgans(factoryId: string): Promise<NganCapacity[]> {
  const ngans = await loadActiveProductionNgans(factoryId);
  return computeNganCapacities(factoryId, ngans);
}

// Lô dự đoán → "Đã dùng" khi lô thật được tạo (bỏ qua lô đã Hủy — P3).
export async function markLotPredictionRealized(
  factoryId: string,
  maLo: string,
  realLotId: string,
  loaiCsr?: string | null,
): Promise<{ ok: boolean; message?: string }> {
  const supabase = getSupabaseAdmin();
  let query = supabase
    .from("lot_prediction_lots")
    .update({ real_lot_id: realLotId, trang_thai: "Đã dùng" })
    .eq("factory_id", factoryId)
    .eq("ma_lo", maLo)
    .neq("trang_thai", "Hủy");
  if (loaiCsr) {
    query = query.eq("loai_csr", loaiCsr);
  }
  const { error } = await query;
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}
