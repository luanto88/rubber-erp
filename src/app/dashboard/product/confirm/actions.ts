"use server";

import { lotKey as dryerLotKey } from "@/lib/dryer/pacing";
import {
  defaultLotNoteForMaLo,
  makeNguonResolver,
  nguonShortCode,
  resolveAutoOriginCode,
  suffixOfMaLo,
  type LotSuffixRow,
} from "@/lib/lot-source";
import {
  computeLatexTankScanConstraint,
  isLatexDayChuyen,
  LATEX_TANK_CAP_RATIO,
  type KienAllocationEntry,
  type KienAllocationsMap,
  type LatexTankBalance,
} from "@/lib/product-prediction-3tier";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import type { KienLetter } from "@/lib/product-label";
import {
  getExistingRealKg,
  loadSwapCandidateNgans,
  markLotPredictionRealized,
} from "@/app/dashboard/product/predict/prediction-server";
import {
  adminUpdateLotTransaction,
  deleteLotTransaction,
  saveLotTransaction,
} from "@/app/dashboard/product/actions";
import {
  assertProductAccess,
  assertReportAccess,
  resolveProductActor,
  PRODUCT_CREATE_PERMISSIONS,
  PRODUCT_SWAP_NGAN_PERMISSIONS,
  REPORT_DAILY_PERMISSIONS,
  REPORT_SHIFT_PERMISSIONS,
} from "@/app/dashboard/product/confirm/report-access";
import { submitDraftsAs, type SubmitDraftBatchResult } from "@/app/dashboard/product/confirm/draft-submit";
import { normalizeLotStatus } from "@/app/dashboard/product/shared";
import { banhToKg, dayChuyenForCsr, dayChuyenOfLot, getLoaiBanhConfig } from "@/lib/product-lot-config";
import { isNgoaiLe, isThuPham } from "@/lib/ngoai-le";
import { shiftAttendanceStatus, type ShiftAttendanceStatus } from "@/app/dashboard/product/confirm/shift-attendance";
import { bocItemCode, type PackagingConfig } from "@/lib/product-packaging";
import { loadPackagingConfigServer } from "@/lib/product-packaging-server";
import { loadPalletComponentsServer } from "@/lib/pallet-components-server";
import { loadProductionCumulative, type ProductionCumulativeNote, type ProductionCumulativeRow } from "@/app/dashboard/product/confirm/daily-report-actions";
import { formatNapSuffix, isNapCode, lotNapByKien, palletNeedsNap, parseNapMap, type LotNapState, type NapMap } from "@/lib/pallet-nap";
import type { PalletComponentsConfig } from "@/lib/pallet-components";
import type { GradeConfig } from "@/lib/product-grade";
import { loadGradeConfigServer } from "@/lib/product-grade-server";
import { getFactoryProductionDayISO, getFactoryTodayISO, getTodayISODate } from "@/lib/date-utils";
import { resolveShiftNamesAt, SHIFT_CODES } from "@/app/dashboard/product/confirm/shift-names";
import { fetchAllPaginated } from "@/lib/supabase-helpers";
import { assertShiftNotLocked } from "@/app/dashboard/product/shift-lock";
import {
  computeKienLookup,
  makeOfflineSourceKey,
  notFoundLookup,
  pickLookupAmongCsrCandidates,
  type ConfirmKienLookup,
  type KienLookupContext,
  type KienLookupDraft,
  type KienLookupLot,
  type KienLookupNganChange,
  type KienLookupPredicted,
  type KienLookupSource,
  type KienLookupTx,
} from "@/app/dashboard/product/confirm/kien-lookup";

const KIEN_LOWER: Record<KienLetter, "a" | "b" | "c" | "d"> = {
  A: "a",
  B: "b",
  C: "c",
  D: "d",
};


export type { SubmitDraftBatchResult } from "@/app/dashboard/product/confirm/draft-submit";
export type { ConfirmKienLookup, ConfirmKienStatus } from "@/app/dashboard/product/confirm/kien-lookup";

// Gợi ý "Số chỉ thị" cho lô MỚI (chưa từng tồn tại trong `lots`) — mặc định theo lô có ngày
// thành phẩm gần nhất của nhà máy, mirror đúng nguồn `lots[0]?.chi_thi` mà product/page.tsx
// đang dùng (danh sách lots ở đó được order theo ngay_sx desc, created_at desc).
async function loadSuggestedChiThiForNewLot(factoryId: string): Promise<string> {
  const supabase = getSupabaseAdmin();
  const { data } = await supabase
    .from("lots")
    .select("chi_thi")
    .eq("factory_id", factoryId)
    .order("ngay_sx", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data?.chi_thi || "1";
}

type PendingDraftAgg = {
  totalBanh: number;
  lastBoc: string | null;
  lastPallet: string[] | null;
  byNames: string[];
};

// Tổng hợp nháp CHƯA GỬI của đúng (ma_lo, kiện) — từ TẤT CẢ người dùng trong nhà máy, không chỉ
// người đang quét. Đây là phần lõi để "ca sau" biết chính xác "ca trước" đã giữ chỗ bao nhiêu bành
// dù chưa Gửi, tránh nhập vượt maxPerKien khi cộng cả phần đã gửi lẫn phần đang chờ gửi.
async function loadPendingDraftAggregateForKien(
  factoryId: string,
  maLo: string,
  kien: KienLetter,
  loaiCsr?: string | null,
): Promise<PendingDraftAgg> {
  const supabase = getSupabaseAdmin();
  let query = supabase
    .from("product_confirm_drafts")
    .select("so_banh, boc, pallet, created_by, created_at")
    .eq("factory_id", factoryId)
    .eq("ma_lo", maLo)
    .eq("kien", kien);
  if (loaiCsr) query = query.eq("loai_csr", loaiCsr);
  const { data } = await query.order("created_at", { ascending: true });
  const rows = data || [];
  const totalBanh = rows.reduce((sum, r) => sum + Number(r.so_banh || 0), 0);
  const last = rows.length > 0 ? rows[rows.length - 1] : null;
  const creatorIds = [...new Set(rows.map((r) => r.created_by).filter((v): v is string => !!v))];
  const nameMap = creatorIds.length > 0 ? await resolveProfileNames(creatorIds) : new Map<string, string>();
  return {
    totalBanh,
    lastBoc: last?.boc ?? null,
    lastPallet: last?.pallet ?? null,
    byNames: creatorIds.map((id) => nameMap.get(id) || "—"),
  };
}

/**
 * Tính quy khô còn lại (105% QK hồ) và số kiện dự đoán chưa quét cho từng Hồ Mủ nước.
 * Luôn tính từ dữ liệu THẬT gắn đúng `ngan_id` của hồ đó (committed lot_transactions + pending drafts),
 * nên khi kiện bị gán sang hồ khác thì QK còn lại của hồ gốc không bị lệch.
 */
async function loadLatexTankBalancesServer(
  factoryId: string,
  nganIds: string[],
  excludeDraftId?: string | null,
  /** Thông tin ngăn đã có sẵn (id, tong_kho, la_ho) ⇒ bỏ 1 truy vấn ngans. */
  preloaded?: Array<{ id: string; tong_kho: number | null; la_ho: boolean | null }>,
): Promise<Record<string, LatexTankBalance>> {
  const uniq = [...new Set(nganIds.filter(Boolean))];
  if (uniq.length === 0) return {};
  const supabase = getSupabaseAdmin();

  let nganRows: Array<{ id: string; tong_kho: number | null; la_ho: boolean | null }>;
  if (preloaded) {
    const want = new Set(uniq);
    nganRows = preloaded.filter((n) => want.has(n.id));
  } else {
    const { data } = await supabase.from("ngans").select("id, tong_kho, la_ho").eq("factory_id", factoryId).in("id", uniq);
    nganRows = (data || []) as typeof nganRows;
  }

  const tankNgans = nganRows.filter((n) => !!n.la_ho);
  if (tankNgans.length === 0) return {};
  const tankIds = tankNgans.map((n) => n.id as string);
  const tankIdSet = new Set(tankIds);

  const committedKgByNgan = new Map<string, number>();
  const pendingKgByNgan = new Map<string, number>();
  const draftBanhByKey = new Map<string, number>(); // `${nganId}|${csr}|${maLo}|${kienLower}`

  type TankTxRow = {
    id: string;
    ngan_id: string | null;
    so_kg: number | null;
    kien_a: number | null;
    kien_b: number | null;
    kien_c: number | null;
    kien_d: number | null;
    lots: { ma_lo: string | null; loai_csr: string | null } | Array<{ ma_lo: string | null; loai_csr: string | null }> | null;
  };
  type PredTankRow = {
    id: string;
    ma_lo: string;
    loai_csr: string;
    kien_a_ngan_id: string | null;
    kien_b_ngan_id: string | null;
    kien_c_ngan_id: string | null;
    kien_d_ngan_id: string | null;
    kien_allocations?: KienAllocationsMap | null;
  };
  const listStr = tankIds.join(",");
  const predQuery = (cols: string) =>
    fetchAllPaginated<PredTankRow>((from, to) =>
      supabase
        .from("lot_prediction_lots")
        .select(cols)
        .eq("factory_id", factoryId)
        .neq("trang_thai", "Hủy")
        .or(`kien_a_ngan_id.in.(${listStr}),kien_b_ngan_id.in.(${listStr}),kien_c_ngan_id.in.(${listStr}),kien_d_ngan_id.in.(${listStr})`)
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: PredTankRow[] | null; error: unknown }>,
    );

  // 2026-12-16 (màn quét chậm): 3 truy vấn độc lập chạy song song; giao dịch lấy luôn kiện + mã lô/CSR (join lots) nên
  // không còn 2 vòng tuần tự "lots theo mã lô → giao dịch theo lô" như trước.
  const [txRows, draftRows, predRows] = await Promise.all([
    // 1) Committed kg + bành từng kiện từ lot_transactions của các hồ (phân trang)
    fetchAllPaginated<TankTxRow>((from, to) =>
      supabase
        .from("lot_transactions")
        .select("id, ngan_id, so_kg, kien_a, kien_b, kien_c, kien_d, lots(ma_lo, loai_csr)")
        .in("ngan_id", tankIds)
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: TankTxRow[] | null; error: unknown }>,
    ),
    // 2) Pending drafts của mọi user cho đúng các hồ này
    fetchAllPaginated<{
      id: string;
      ngan_id: string;
      so_kg: number | null;
      so_banh: number | null;
      ma_lo: string;
      loai_csr: string;
      kien: string;
    }>((from, to) =>
      supabase
        .from("product_confirm_drafts")
        .select("id, ngan_id, so_kg, so_banh, ma_lo, loai_csr, kien")
        .eq("factory_id", factoryId)
        .in("ngan_id", tankIds)
        .order("id", { ascending: true })
        .range(from, to),
    ),
    // 3) Kiện dự đoán trỏ vào các hồ (để biết khi quét đến kiện cuối của hồ)
    predQuery("id, ma_lo, loai_csr, kien_a_ngan_id, kien_b_ngan_id, kien_c_ngan_id, kien_d_ngan_id, kien_allocations").catch(() =>
      predQuery("id, ma_lo, loai_csr, kien_a_ngan_id, kien_b_ngan_id, kien_c_ngan_id, kien_d_ngan_id"),
    ),
  ]);

  const realBanhByKey = new Map<string, number>();
  for (const t of txRows) {
    if (!t.ngan_id || !tankIdSet.has(t.ngan_id)) continue;
    committedKgByNgan.set(t.ngan_id, (committedKgByNgan.get(t.ngan_id) || 0) + Number(t.so_kg || 0));
    const lotMeta = Array.isArray(t.lots) ? t.lots[0] : t.lots;
    const maLo = (lotMeta?.ma_lo || "").trim().toLowerCase();
    const csr = (lotMeta?.loai_csr || "").trim().toLowerCase();
    if (!maLo) continue;
    for (const l of ["a", "b", "c", "d"] as const) {
      const v = Number(t[`kien_${l}`] || 0);
      if (v > 0) {
        const key = `${t.ngan_id}|${csr}|${maLo}|${l}`;
        realBanhByKey.set(key, (realBanhByKey.get(key) || 0) + v);
      }
    }
  }
  for (const d of draftRows) {
    if (excludeDraftId && d.id === excludeDraftId) continue;
    pendingKgByNgan.set(d.ngan_id, (pendingKgByNgan.get(d.ngan_id) || 0) + Number(d.so_kg || 0));
    const key = `${d.ngan_id}|${(d.loai_csr || "").trim().toLowerCase()}|${(d.ma_lo || "").trim().toLowerCase()}|${(d.kien || "").toLowerCase()}`;
    draftBanhByKey.set(key, (draftBanhByKey.get(key) || 0) + Number(d.so_banh || 0));
  }

  const predSlotsByTank = new Map<string, Set<string>>(); // nganId -> Set<`${csr}|${maLo}|${letter}`>
  for (const p of predRows) {
    const csr = (p.loai_csr || "").trim().toLowerCase();
    const ml = (p.ma_lo || "").trim().toLowerCase();
    for (const l of ["a", "b", "c", "d"] as const) {
      const allocs = p.kien_allocations?.[l];
      if (Array.isArray(allocs) && allocs.length > 0) {
        for (const e of allocs) {
          if (e.ngan_id && tankIdSet.has(e.ngan_id) && Number(e.banh || 0) > 0) {
            const set = predSlotsByTank.get(e.ngan_id) || new Set<string>();
            set.add(`${csr}|${ml}|${l}`);
            predSlotsByTank.set(e.ngan_id, set);
          }
        }
      } else {
        const nid = p[`kien_${l}_ngan_id`];
        if (nid && tankIdSet.has(nid)) {
          const set = predSlotsByTank.get(nid) || new Set<string>();
          set.add(`${csr}|${ml}|${l}`);
          predSlotsByTank.set(nid, set);
        }
      }
    }
  }

  const out: Record<string, LatexTankBalance> = {};
  for (const n of tankNgans) {
    const id = n.id as string;
    const slots = predSlotsByTank.get(id);
    let remainingPredictedKiens: number | undefined;
    if (slots && slots.size > 0) {
      let rem = 0;
      for (const slotKey of slots) {
        const fullKey = `${id}|${slotKey}`;
        if ((realBanhByKey.get(fullKey) || 0) <= 0 && (draftBanhByKey.get(fullKey) || 0) <= 0) {
          rem += 1;
        }
      }
      remainingPredictedKiens = rem;
    }
    out[id] = {
      tongKhoKg: Number(n.tong_kho || 0),
      committedKg: Math.round((committedKgByNgan.get(id) || 0) * 100) / 100,
      pendingDraftKg: Math.round((pendingKgByNgan.get(id) || 0) * 100) / 100,
      remainingPredictedKiens,
    };
  }
  return out;
}

// Tra cứu 1 kiện theo đúng 1 chủng loại CSR (hoặc không lọc nếu factory chỉ có 1 chủng loại cho ma_lo này).
async function resolveKienForSingleCsr(
  factoryId: string,
  maLo: string,
  kien: KienLetter,
  loaiCsr: string,
): Promise<ConfirmKienLookup> {
  const supabase = getSupabaseAdmin();
  let lotQuery = supabase
    .from("lots")
    .select("id,ma_lo,loai_csr,loai_banh,day_chuyen,boc,tham,pallet,chi_thi,ghi_chu,ngan_id")
    .eq("factory_id", factoryId)
    .eq("ma_lo", maLo);
  const buildPredQuery = (withAllocs: boolean) => {
    let q = supabase
      .from("lot_prediction_lots")
      .select(
        withAllocs
          ? "ma_lo,loai_csr,loai_banh,boc,tham,origin_batch_id,kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id,kien_allocations,max_per_kien"
          : "ma_lo,loai_csr,loai_banh,boc,tham,origin_batch_id,kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id",
      )
      .eq("factory_id", factoryId)
      .eq("ma_lo", maLo)
      // P3: lô dự đoán đã Hủy không còn là dự kiến (quét tem cũ không được lưu).
      .neq("trang_thai", "Hủy");
    if (loaiCsr) q = q.eq("loai_csr", loaiCsr);
    return q.order("created_at", { ascending: false }).limit(1).maybeSingle();
  };
  let draftQuery = supabase
    .from("product_confirm_drafts")
    .select("id,kien,so_banh,boc,pallet,created_by,loai_csr,loai_banh,ngan_id,created_at,tham")
    .eq("factory_id", factoryId)
    .eq("ma_lo", maLo);

  if (loaiCsr) {
    lotQuery = lotQuery.eq("loai_csr", loaiCsr);
    draftQuery = draftQuery.eq("loai_csr", loaiCsr);
  }

  const [{ data: lot }, predRes1, { data: draftRows }, { data: changeRows }, { data: suffixRows }] = await Promise.all([
    lotQuery.order("created_at", { ascending: false }).limit(1).maybeSingle(),
    buildPredQuery(true),
    // Nháp CHƯA GỬI của cả lô, từ BẤT KỲ ai — vừa là "kiện trước" để kiểm đồng nhất lô, vừa để ca sau
    // thấy đúng phần ca trước đã giữ chỗ dù chưa Gửi.
    draftQuery.order("created_at", { ascending: true }),
    supabase
      .from("lot_prediction_ngan_changes")
      .select("kien,old_ngan_id,new_ngan_id,created_at")
      .eq("factory_id", factoryId)
      .eq("ma_lo", maLo)
      .order("created_at", { ascending: false })
      .limit(20),
    supabase.from("suffixes").select("code,nguon,name").eq("factory_id", factoryId),
  ]);
  let predicted = predRes1.data as (KienLookupPredicted & { origin_batch_id?: string | null }) | null;
  if (predRes1.error && /kien_allocations|max_per_kien/i.test(predRes1.error.message)) {
    const predRes2 = await buildPredQuery(false);
    predicted = predRes2.data as (KienLookupPredicted & { origin_batch_id?: string | null }) | null;
  }
  if (!lot && !predicted) return notFoundLookup(maLo, kien);

  // day_chuyen của batch dự đoán chỉ cần khi lô thật chưa có (hoặc thiếu) day_chuyen.
  const batchPromise =
    predicted?.origin_batch_id && (!lot || !lot.day_chuyen)
      ? supabase.from("lot_prediction_batches").select("day_chuyen").eq("id", predicted.origin_batch_id).maybeSingle()
      : Promise.resolve({ data: null as { day_chuyen: string | null } | null });
  const txPromise = lot
    ? supabase
        .from("lot_transactions")
        .select("kien_a,kien_b,kien_c,kien_d,boc,pallet,created_at,ngan_id")
        .eq("lot_id", lot.id)
        .order("created_at", { ascending: true })
    : Promise.resolve({ data: [] as KienLookupTx[] });

  const kienKey = KIEN_LOWER[kien];
  const predictedNganId = predicted
    ? ((predicted as Record<string, unknown>)[`kien_${kienKey}_ngan_id`] as string | null)
    : null;
  const allocEntries = (predicted?.kien_allocations?.[kienKey] || []) as KienAllocationEntry[];
  const nganChanges = (changeRows || []) as KienLookupNganChange[];
  const drafts = (draftRows || []) as KienLookupDraft[];
  const creatorIds = drafts.filter((d) => d.kien === kien).map((d) => d.created_by || "");

  // 2026-12-16 (màn quét chậm): ngăn đã biết sau vòng 1 (ngăn lô, kế hoạch, kien_allocations, nháp, đổi ngăn) tra NGAY
  // cùng vòng với giao dịch + tên người — trước đây phải chờ giao dịch xong mới tra ngăn (thêm 1 vòng ~200 ms).
  // Ngăn chỉ xuất hiện trong giao dịch (hiếm) tra bổ sung ở vòng sau.
  type NganInfoRow = { id: string; ma_ngan: string | null; ten_ngan: string | null; ghi_chu: string | null; la_ho: boolean | null };
  type TankNguonRow = { ngan_id: string; nguon_goc: string | null };
  const loadNganBundle = (ids: string[]) =>
    ids.length === 0
      ? Promise.resolve({ ngans: [] as NganInfoRow[], tanks: [] as TankNguonRow[], balances: {} as Record<string, LatexTankBalance> })
      : Promise.all([
          supabase.from("ngans").select("id,ma_ngan,ten_ngan,ghi_chu,la_ho").eq("factory_id", factoryId).in("id", ids),
          supabase.from("latex_tanks").select("ngan_id,nguon_goc").eq("factory_id", factoryId).in("ngan_id", ids),
          loadLatexTankBalancesServer(factoryId, ids),
        ]).then(([n, t, b]) => ({
          ngans: (n.data || []) as NganInfoRow[],
          tanks: (t.data || []) as TankNguonRow[],
          balances: b,
        }));
  const knownNganIds = [
    ...new Set(
      [
        lot?.ngan_id,
        predictedNganId,
        ...allocEntries.map((e) => e.ngan_id),
        ...drafts.map((d) => d.ngan_id),
        ...nganChanges.filter((c) => c.kien === kien).slice(0, 1).map((c) => c.old_ngan_id),
      ].filter((v): v is string => !!v),
    ),
  ];

  const [{ data: batch }, { data: txRows }, nameMap, suggestedChiThi, knownBundle, grade] = await Promise.all([
    batchPromise,
    txPromise,
    resolveProfileNames(creatorIds),
    !lot ? loadSuggestedChiThiForNewLot(factoryId) : Promise.resolve(""),
    loadNganBundle(knownNganIds),
    loadGradeConfigServer(factoryId),
  ]);
  const knownSet = new Set(knownNganIds);
  const extraNganIds = [
    ...new Set(((txRows || []) as KienLookupTx[]).map((t) => t.ngan_id).filter((v): v is string => !!v && !knownSet.has(v))),
  ];
  const extraBundle = await loadNganBundle(extraNganIds);
  const nganRes = { data: [...knownBundle.ngans, ...extraBundle.ngans] };
  const tankRes = { data: [...knownBundle.tanks, ...extraBundle.tanks] };
  const tankBalances = { ...knownBundle.balances, ...extraBundle.balances };
  const tankNguonByNgan = new Map((tankRes.data || []).map((t) => [t.ngan_id, t.nguon_goc ?? null]));

  const source: KienLookupSource = {
    lot: (lot as KienLookupLot | null) ?? null,
    predicted: predicted ?? null,
    batchDayChuyen: batch?.day_chuyen ?? null,
    txRows: (txRows || []) as KienLookupTx[],
    drafts,
    nganChanges,
  };
  const ctx: KienLookupContext = {
    nganInfo: Object.fromEntries(
      (nganRes.data || []).map((n) => [
        n.id,
        {
          ma_ngan: n.ma_ngan,
          ten_ngan: n.ten_ngan,
          ghi_chu: n.ghi_chu ?? null,
          tank_nguon_goc: tankNguonByNgan.get(n.id) ?? null,
        },
      ]),
    ),
    profileNames: Object.fromEntries(nameMap),
    suggestedChiThi,
    grade,
    tankBalances,
    suffixes: (suffixRows || []) as LotSuffixRow[],
  };
  return computeKienLookup(source, maLo, kien, ctx);
}

// Tra cứu 1 kiện để mở form xác nhận — chỉ GOM DỮ LIỆU từ DB, quyết định trạng thái nằm ở hàm thuần
// computeKienLookup (confirm/kien-lookup.ts), dùng chung với chế độ mất mạng ở client.
export async function resolveKienForConfirm(
  factoryId: string,
  maLoRaw: string,
  kien: KienLetter,
  loaiCsrRaw?: string | null,
): Promise<ConfirmKienLookup> {
  const maLo = maLoRaw.trim();
  const loaiCsr = (loaiCsrRaw || "").trim();
  if (!factoryId || !maLo) return notFoundLookup(maLo, kien);

  if (loaiCsr) {
    return resolveKienForSingleCsr(factoryId, maLo, kien, loaiCsr);
  }

  // Khi QR cũ không mang &csr= (hoặc mở link không có &csr=): kiểm tra toàn bộ các chủng loại đang
  // dùng cùng ma_lo (nhờ phạm vi duy nhất theo (factory_id, loai_csr, ma_lo) từ 20261263) để không
  // bao giờ dính nhầm lô đã hoàn thành của chủng loại khác (vd CSR10 chặn CSRCV60).
  const supabase = getSupabaseAdmin();
  const [{ data: predCsrs }, { data: lotCsrs }, { data: draftCsrs }] = await Promise.all([
    supabase
      .from("lot_prediction_lots")
      .select("loai_csr")
      .eq("factory_id", factoryId)
      .eq("ma_lo", maLo)
      .neq("trang_thai", "Hủy"),
    supabase.from("lots").select("loai_csr").eq("factory_id", factoryId).eq("ma_lo", maLo),
    supabase.from("product_confirm_drafts").select("loai_csr").eq("factory_id", factoryId).eq("ma_lo", maLo),
  ]);

  const csrMap = new Map<string, string>();
  for (const row of [...(predCsrs || []), ...(lotCsrs || []), ...(draftCsrs || [])]) {
    const raw = String(row.loai_csr || "").trim();
    if (raw && !csrMap.has(raw.toUpperCase())) csrMap.set(raw.toUpperCase(), raw);
  }
  const distinctCsrs = [...csrMap.values()];
  if (distinctCsrs.length === 0) return notFoundLookup(maLo, kien);
  if (distinctCsrs.length === 1) {
    return resolveKienForSingleCsr(factoryId, maLo, kien, distinctCsrs[0]);
  }
  const candidates = await Promise.all(
    distinctCsrs.map((csr) => resolveKienForSingleCsr(factoryId, maLo, kien, csr)),
  );
  return pickLookupAmongCsrCandidates(maLo, kien, candidates);
}

export type ActiveNganOption = {
  id: string;
  ma_ngan: string;
  ten_ngan: string;
  loai_nl: string;
  tong_kho?: number;
  remainingKg?: number;
  la_ho?: boolean;
  ghi_chu?: string | null;
};

// Fallback khi ngăn dự kiến của kiện này bị null (dữ liệu cũ/đã bị bỏ gán) hoặc khi bấm "Tách hồ" Mủ nước.
export async function loadActiveNgansForFactory(factoryId: string, dayChuyen?: string | null): Promise<ActiveNganOption[]> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("ngans")
    .select("id,ma_ngan,ten_ngan,loai_nl,tong_kho,la_ho,ghi_chu")
    .eq("factory_id", factoryId)
    .in("trang_thai", ["Chờ sản xuất", "Đang sản xuất"])
    .gt("tong_kho", 0)
    .order("ten_ngan", { ascending: true });
  if (error) throw new Error(error.message);
  const rows = ((data || []) as Array<{
    id: string;
    ma_ngan: string;
    ten_ngan: string;
    loai_nl: string;
    tong_kho: number | null;
    la_ho: boolean | null;
    ghi_chu: string | null;
  }>).filter((r) => !dayChuyen || dayChuyenFromLoaiNl(r.loai_nl) === dayChuyen);

  const latexIds = rows.filter((r) => !!r.la_ho).map((r) => r.id);
  const balances = latexIds.length > 0 ? await loadLatexTankBalancesServer(factoryId, latexIds, null, rows) : {};

  return rows.map((r) => {
    const bal = balances[r.id];
    const remainingKg = bal
      ? Math.max(0, Math.round((bal.tongKhoKg * LATEX_TANK_CAP_RATIO - bal.committedKg - bal.pendingDraftKg) * 100) / 100)
      : undefined;
    return {
      id: r.id,
      ma_ngan: r.ma_ngan,
      ten_ngan: r.ten_ngan,
      loai_nl: r.loai_nl,
      tong_kho: Number(r.tong_kho || 0),
      remainingKg,
      la_ho: !!r.la_ho,
      ghi_chu: r.ghi_chu ?? null,
    };
  });
}

// ─── Đổi ngăn nguồn của 1 kiện theo kế hoạch dự đoán (trước khi "Gửi tất cả") ───────────────
// Chỉ làm ở MÀN TRA CỨU NHÃN (/product-label, dòng "Xem chi tiết ngăn nguồn gốc") — trang đó công
// khai nên MỌI server action ở đây tự xác thực access token (assertProductAccess), không tin userId
// client gửi lên. Danh sách ngăn = ngăn ĐÃ CÓ LỊCH SỬ DỰ ĐOÁN, Chờ/Đang SX, cùng dây chuyền với lô
// (loadSwapCandidateNgans). Sức chứa tính như màn Dự đoán (thật + dự kiến + giữ chỗ) cộng thêm đúng
// 1 kiện đang đổi, trần 110% chặn cứng. Ngăn cũ tự được giải phóng vì kế hoạch của kiện chuyển hẳn
// sang ngăn mới (RPC swap_predicted_kien_ngan).

export type SwappableNganOption = {
  id: string;
  ma_ngan: string;
  ten_ngan: string;
  pctAfter: number;
  fits: boolean;
};

/** Lý do không cho đổi ngăn — client dịch theo mã, `reason` là câu tiếng Việt dự phòng. */
export type SwapBlockCode = "not_predicted" | "has_real_banh" | "has_draft" | "ngan_mismatch" | "not_found";

export type KienSwapContext =
  | {
      canSwap: true;
      maLo: string;
      kien: KienLetter;
      currentNganId: string;
      currentNganMa: string | null;
      options: SwappableNganOption[];
    }
  | { canSwap: false; code: SwapBlockCode; reason: string };

function dayChuyenFromLoaiNl(loaiNl: string | null | undefined): string {
  const s = (loaiNl || "").toLowerCase();
  return s.includes("nước") || s.includes("nuoc") ? "Mủ nước" : "Mủ tạp";
}

async function loadPredictionKienWeight(factoryId: string, maLo: string): Promise<number | null> {
  const supabase = getSupabaseAdmin();
  const { data } = await supabase
    .from("lot_prediction_lots")
    .select("kien_weight_kg")
    .eq("factory_id", factoryId)
    .eq("ma_lo", maLo)
    .neq("trang_thai", "Hủy")
    .maybeSingle();
  return data ? Number(data.kien_weight_kg || 0) : null;
}

async function computeSwappableNgans(
  factoryId: string,
  maLo: string,
  currentNganId: string | null,
  dayChuyen: string | null,
  scannedKg?: number | null,
): Promise<SwappableNganOption[]> {
  const kienWeight = scannedKg && scannedKg > 0 ? scannedKg : await loadPredictionKienWeight(factoryId, maLo);
  if (!kienWeight) return [];
  const rows = await loadSwapCandidateNgans(factoryId);
  return rows
    .filter((r) => r.ngan.id !== currentNganId)
    // Kiện đã quét chỉ sang hồ đang sản xuất
    .filter((r) => r.ngan.trang_thai !== "Đóng" && (!scannedKg || r.ngan.trang_thai === "Đang sản xuất"))
    .filter((r) => !dayChuyen || dayChuyenFromLoaiNl(r.ngan.loai_nl) === dayChuyen)
    .map((r) => {
      const tongKho = Number(r.ngan.tong_kho || 0);
      const pctAfter = tongKho > 0 ? ((r.usedKg + kienWeight) / tongKho) * 100 : 0;
      return {
        id: r.ngan.id,
        ma_ngan: r.ngan.ma_ngan,
        ten_ngan: r.ngan.ten_ngan,
        pctAfter: Math.round(pctAfter * 10) / 10,
        fits: r.availableKg - kienWeight >= -0.5,
      };
    })
    .sort((a, b) => Number(b.fits) - Number(a.fits));
}

// Điều kiện đổi ngăn — nguồn sự thật DUY NHẤT (client không tự quyết): kiện theo dự đoán, chưa có
// bành thật lẫn nháp của BẤT KỲ ai, và ngăn đang dùng chính là ngăn kế hoạch (1 kiện 1 ngăn).
function evaluateSwapEligibility(lookup: ConfirmKienLookup):
  | { ok: true; nganId: string; scanned?: boolean }
  | { ok: false; code: SwapBlockCode; reason: string } {
  if (lookup.status === "not_found") {
    return { ok: false, code: "not_found", reason: "Không tìm thấy lô/kiện." };
  }
  // Mủ nước: kiện ĐÃ QUÉT đổi được hồ (RPC swap_scanned_kien_tank tách giao dịch), miễn không còn nháp.
  if (lookup.dayChuyen === "Mủ nước" && lookup.existingBanh > 0 && lookup.pendingDraftBanh <= 0 && lookup.nganId) {
    return { ok: true, nganId: lookup.nganId, scanned: true };
  }
  if (lookup.existingBanh > 0 || lookup.status === "produced") {
    return {
      ok: false,
      code: "has_real_banh",
      reason: `Kiện ${lookup.kien} đã có ${lookup.existingBanh} bành ở ngăn hiện tại — một kiện không được lấy từ 2 ngăn.`,
    };
  }
  if (lookup.pendingDraftBanh > 0 || lookup.status === "drafted_full" || lookup.status === "partial_kien") {
    const by = lookup.pendingDraftBy.join(", ") || "—";
    return {
      ok: false,
      code: "has_draft",
      reason: `Kiện ${lookup.kien} đang có ${lookup.pendingDraftBanh} bành nháp chưa gửi (của ${by}) — gửi hoặc xóa nháp trước.`,
    };
  }
  if (!lookup.predictionNganId) {
    return { ok: false, code: "not_predicted", reason: "Kiện này không thuộc lô dự đoán nên không đổi ngăn được." };
  }
  if (!lookup.nganId || lookup.nganId !== lookup.predictionNganId) {
    return { ok: false, code: "ngan_mismatch", reason: "Ngăn hiện tại của kiện khác ngăn kế hoạch — không đổi ngăn được." };
  }
  return { ok: true, nganId: lookup.nganId };
}

export async function loadKienSwapContext(
  accessToken: string | null,
  factoryId: string,
  maLoRaw: string,
  kien: KienLetter,
  loaiCsr?: string | null,
): Promise<KienSwapContext> {
  await assertProductAccess(accessToken, factoryId, PRODUCT_SWAP_NGAN_PERMISSIONS, "đổi ngăn nguồn");
  const maLo = maLoRaw.trim();
  const lookup = await resolveKienForConfirm(factoryId, maLo, kien, loaiCsr);
  const eligible = evaluateSwapEligibility(lookup);
  if (!eligible.ok) return { canSwap: false, code: eligible.code, reason: eligible.reason };
  const scannedKg = eligible.scanned ? banhToKg(lookup.existingBanh, lookup.loaiBanh || 0) : null;
  const options = await computeSwappableNgans(factoryId, maLo, eligible.nganId, lookup.dayChuyen, scannedKg);
  return {
    canSwap: true,
    maLo,
    kien,
    currentNganId: eligible.nganId,
    currentNganMa: lookup.nganMa,
    options,
  };
}

type SwapResult =
  | { success: true; nganMa: string | null; nganTen: string | null }
  | { success: false; error: string };

// Nội bộ (không export → không phải server action). Gọi từ swapKienNgan (đã xác thực) và từ
// updateDraftKien khi sửa nháp đổi sang ngăn khác.
async function swapKienNganInternal(input: {
  factoryId: string;
  maLo: string;
  kien: KienLetter;
  oldNganId: string;
  newNganId: string;
  dayChuyen: string | null;
  userId: string | null;
  draftId?: string | null;
}): Promise<SwapResult> {
  try {
    if (!input.factoryId || !input.maLo || !input.newNganId) {
      return { success: false, error: "Thiếu thông tin đổi ngăn." };
    }
    // Kiểm sức chứa lại ở server ngay trước khi ghi (danh sách phía client có thể đã cũ).
    const options = await computeSwappableNgans(input.factoryId, input.maLo.trim(), input.oldNganId, input.dayChuyen);
    const target = options.find((o) => o.id === input.newNganId);
    if (!target) {
      return {
        success: false,
        error: "Ngăn này không nằm trong danh sách ngăn được đổi (khác dây chuyền, hết nguyên liệu hoặc không ở trạng thái Chờ/Đang sản xuất).",
      };
    }
    if (!target.fits) {
      return { success: false, error: `Ngăn ${target.ma_ngan} sẽ vượt 110% (${target.pctAfter}%) nếu nhận thêm kiện này.` };
    }
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.rpc("swap_predicted_kien_ngan", {
      p_factory_id: input.factoryId,
      p_ma_lo: input.maLo.trim(),
      p_kien: input.kien,
      p_old_ngan_id: input.oldNganId,
      p_new_ngan_id: input.newNganId,
      p_actor_id: input.userId,
      p_draft_id: input.draftId ?? null,
    });
    if (error) return { success: false, error: error.message };
    return { success: true, nganMa: target.ma_ngan, nganTen: target.ten_ngan };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Lỗi không xác định khi đổi ngăn." };
  }
}

export async function swapKienNgan(input: {
  accessToken: string | null;
  factoryId: string;
  maLo: string;
  kien: KienLetter;
  loaiCsr?: string | null;
  newNganId: string;
}): Promise<SwapResult> {
  let userId: string;
  try {
    userId = await assertProductAccess(input.accessToken, input.factoryId, PRODUCT_SWAP_NGAN_PERMISSIONS, "đổi ngăn nguồn");
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Không có quyền đổi ngăn." };
  }
  // Ngăn cũ + dây chuyền tính lại ở server — không tin giá trị client gửi.
  const lookup = await resolveKienForConfirm(input.factoryId, input.maLo.trim(), input.kien, input.loaiCsr);
  const eligible = evaluateSwapEligibility(lookup);
  if (!eligible.ok) return { success: false, error: eligible.reason };
  if (eligible.scanned) {
    try {
      const scannedKg = banhToKg(lookup.existingBanh, lookup.loaiBanh || 0);
      const options = await computeSwappableNgans(input.factoryId, input.maLo.trim(), eligible.nganId, lookup.dayChuyen, scannedKg);
      const target = options.find((o) => o.id === input.newNganId);
      if (!target) return { success: false, error: "Hồ này không nhận được kiện (khác dây chuyền hoặc không đang sản xuất)." };
      if (!target.fits) return { success: false, error: `${target.ten_ngan || target.ma_ngan} sẽ vượt 110% (${target.pctAfter}%) nếu nhận thêm kiện này.` };
      const supabase = getSupabaseAdmin();
      const { data: prof } = await supabase.from("profiles").select("role").eq("id", userId).maybeSingle();
      const { error } = await supabase.rpc("swap_scanned_kien_tank", {
        p_factory_id: input.factoryId,
        p_ma_lo: input.maLo.trim(),
        p_kien: input.kien,
        p_new_ngan_id: input.newNganId,
        p_actor_id: userId,
        p_is_admin: (prof as { role?: string } | null)?.role === "admin",
      });
      if (error) return { success: false, error: error.message };
      return { success: true, nganMa: target.ma_ngan, nganTen: target.ten_ngan };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : "Lỗi không xác định khi đổi hồ." };
    }
  }
  return swapKienNganInternal({
    factoryId: input.factoryId,
    maLo: input.maLo,
    kien: input.kien,
    oldNganId: eligible.nganId,
    newNganId: input.newNganId,
    dayChuyen: lookup.dayChuyen,
    userId,
  });
}

export type ConfirmKienInput = {
  factoryId: string;
  maLo: string;
  kien: KienLetter;
  isNewLot: boolean;
  nganId: string;
  loaiCsr: string;
  loaiBanh: number;
  dayChuyen: string | null;
  soBanh: number;
  ngaySx: string;
  ca: string;
  // Bọc/Pallet/Số chỉ thị giờ LUÔN được gửi (không chỉ khi isNewLot) — người dùng có thể sửa
  // lại ở mọi kiện, kể cả kiện 2-4 của lô đã tồn tại (xem mục 1 rule 06-module-production.md).
  boc?: string | null;
  pallet?: string[] | null;
  chiThi?: string | null;
  tham?: string | null;
  ghiChu?: string | null;
  userId: string | null;
};

export type ConfirmKienResult =
  | { success: true; lotId: string; soKg: number; createdAt: string | null }
  | { success: false; error: string };

export async function confirmKienProduction(input: ConfirmKienInput): Promise<ConfirmKienResult> {
  const supabase = getSupabaseAdmin();
  const maLo = input.maLo.trim();
  const kienKey = KIEN_LOWER[input.kien];

  if (!input.nganId) {
    return { success: false, error: "Chưa xác định ngăn nguồn cho kiện này." };
  }
  if (!input.soBanh || input.soBanh <= 0) {
    return { success: false, error: "Số bành phải lớn hơn 0." };
  }

  try {
    // Chống race: tính lại số bành hiện có của đúng kiện này trước khi ghi (lô có thể vừa được
    // người khác xác nhận thêm giữa lúc mở trang và lúc bấm gửi) — cho phép top-up phần còn
    // thiếu, chỉ chặn khi vượt quá maxPerKien của đúng loại bành/CSR đang gửi lên.
    const config = getLoaiBanhConfig(input.loaiCsr, input.loaiBanh, await loadGradeConfigServer(input.factoryId));
    const maxPerKien = config.max_per_kien;

    // 3 truy vấn ĐỌC đầu tiên không phụ thuộc lẫn nhau (existingLot chỉ cần maLo; ngan và
    // existingRealKg chỉ cần input.nganId) — chạy song song thay vì tuần tự để giảm round-trip.
    // Bước GHI (transaction) vẫn phải đợi validate xong mới chạy, giữ đúng thứ tự đọc-trước-ghi.
    const [{ data: existingLot }, { data: ngan, error: nganError }, existingRealKg] = await Promise.all([
      supabase.from("lots").select("id").eq("factory_id", input.factoryId).eq("ma_lo", maLo).maybeSingle(),
      supabase.from("ngans").select("tong_kho").eq("id", input.nganId).eq("factory_id", input.factoryId).maybeSingle(),
      getExistingRealKg(input.factoryId, input.nganId),
    ]);

    if (nganError || !ngan) {
      return { success: false, error: "Không tìm thấy ngăn nguồn được chọn." };
    }

    if (existingLot) {
      const { data: txRows } = await supabase
        .from("lot_transactions")
        .select("kien_a,kien_b,kien_c,kien_d")
        .eq("lot_id", existingLot.id);
      const existingBanh = (txRows || []).reduce(
        (sum, row) => sum + Number((row as Record<string, unknown>)[`kien_${kienKey}`] || 0),
        0,
      );
      if (existingBanh >= maxPerKien) {
        return { success: false, error: "Kiện này vừa được ghi nhận đủ sản lượng, vui lòng tải lại." };
      }
      if (existingBanh + input.soBanh > maxPerKien) {
        return {
          success: false,
          error: `Kiện ${input.kien} đã có ${existingBanh} bành, lần này chỉ được nhập tối đa ${maxPerKien - existingBanh} bành.`,
        };
      }
    }

    const soKg = banhToKg(input.soBanh, input.loaiBanh);

    const capKg = Number(ngan.tong_kho || 0) * 1.1;
    if (existingRealKg + soKg > capKg + 0.01) {
      return {
        success: false,
        error: "Ngăn sẽ vượt quá 110% sau khi ghi nhận, không thể gửi. Vui lòng kiểm tra lại số bành hoặc liên hệ vận hành.",
      };
    }

    const kienPayload: Record<string, number> = {
      kien_a: 0,
      kien_b: 0,
      kien_c: 0,
      kien_d: 0,
    };
    kienPayload[`kien_${kienKey}`] = input.soBanh;

    // Lookup "có dòng dự đoán khớp mã lô này không" chỉ cần maLo+factoryId, không phụ thuộc kết
    // quả ghi transaction — chạy song song với saveLotTransaction() thay vì đợi nó xong rồi mới
    // tra (markLotPredictionRealized ở dưới mới thực sự cần lotId từ saveResult).
    const [saveResult, { data: predictionRow }] = await Promise.all([
      saveLotTransaction({
        lot: {
          factory_id: input.factoryId,
          ma_lo: maLo,
          ngay_sx: input.ngaySx,
          ca: input.ca,
          loai_csr: input.loaiCsr,
          loai_banh: input.loaiBanh,
          ngan_id: input.nganId,
          day_chuyen: input.dayChuyen ?? undefined,
          boc: input.isNewLot ? (input.boc ?? undefined) : undefined,
          tham: input.isNewLot ? (input.tham ?? undefined) : undefined,
          pallet: input.isNewLot ? (input.pallet ?? undefined) : undefined,
          chi_thi: input.isNewLot ? (input.chiThi ?? undefined) : undefined,
          ghi_chu: input.isNewLot ? (input.ghiChu ?? undefined) : undefined,
        },
        transaction: {
          ngan_id: input.nganId,
          ca: input.ca,
          ngay_nhap: input.ngaySx,
          kien_a: kienPayload.kien_a,
          kien_b: kienPayload.kien_b,
          kien_c: kienPayload.kien_c,
          kien_d: kienPayload.kien_d,
          so_banh: input.soBanh,
          so_kg: soKg,
          created_by: input.userId ?? undefined,
          // Ghi kèm bọc/pallet/chỉ thị theo đúng lựa chọn của kiện này — syncLotMasterSnapshot()
          // sẽ tự cập nhật lại lots.boc/pallet/chi_thi theo giá trị mới nhất (xem product/actions.ts).
          boc: input.boc ?? null,
          pallet: input.pallet ?? null,
          chi_thi: input.chiThi ?? null,
        },
        // Hàm này không còn call site (thay bằng Lưu tạm + Gửi tất cả) và không có token người
        // gọi — saveLotTransaction sẽ từ chối. Giữ chữ ký để không phá build.
        accessToken: null,
      }),
      supabase.from("lot_prediction_lots").select("id").eq("factory_id", input.factoryId).eq("ma_lo", maLo).maybeSingle(),
    ]);

    if (!saveResult.success) {
      return { success: false, error: saveResult.error };
    }

    const lotId = saveResult.lotId as string;

    // Chuyển dự kiến -> thật nếu có dòng dự đoán khớp mã lô này (idempotent, an toàn gọi lại
    // cho các kiện sau của cùng lô).
    if (predictionRow) {
      await markLotPredictionRealized(input.factoryId, maLo, lotId, input.loaiCsr);
    }

    // created_at của giao dịch vừa lưu đã có sẵn trong saveResult.transaction (select() của
    // saveLotTransaction đã bổ sung cột này) — không cần query lại riêng chỉ để lấy giá trị này.
    const createdAt = (saveResult.transaction as Record<string, unknown> | undefined)?.created_at as
      | string
      | null
      | undefined ?? null;

    return { success: true, lotId, soKg, createdAt };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export type RecentConfirmation = {
  id: string;
  maLo: string;
  ngayNhap: string;
  ca: string;
  soBanh: number;
  soKg: number;
  createdAt: string | null;
};

export async function loadRecentConfirmations(
  factoryId: string,
  limitCount = 10,
): Promise<RecentConfirmation[]> {
  const supabase = getSupabaseAdmin();
  const today = getTodayISODate();
  const { data, error } = await supabase
    .from("lot_transactions")
    .select("id,ngay_nhap,ca,so_banh,so_kg,created_at,lots!inner(ma_lo,factory_id)")
    .eq("lots.factory_id", factoryId)
    .eq("ngay_nhap", today)
    .order("created_at", { ascending: false })
    .limit(limitCount);
  if (error) throw new Error(error.message);
  return ((data || []) as unknown as Array<{
    id: string;
    ngay_nhap: string;
    ca: string;
    so_banh: number;
    so_kg: number;
    created_at: string | null;
    lots: { ma_lo: string } | { ma_lo: string }[];
  }>).map((row) => ({
    id: row.id,
    maLo: Array.isArray(row.lots) ? row.lots[0]?.ma_lo ?? "" : row.lots?.ma_lo ?? "",
    ngayNhap: row.ngay_nhap,
    ca: row.ca,
    soBanh: Number(row.so_banh || 0),
    soKg: Number(row.so_kg || 0),
    createdAt: row.created_at,
  }));
}

// Chức danh thật hiển thị ở header (thay "Trực ca" cố định) — tra theo profile_id, mirror
// đúng pattern đã dùng ở src/app/api/documents/dept-leader/route.ts. Trả về null khi tài
// khoản chưa liên kết maintenance_staff hoặc chưa khai chuc_vu — page.tsx tự fallback về
// nhãn "Trực ca" (i18n key shiftLabel) khi null.
export async function loadUserChucVu(factoryId: string, profileId: string | null): Promise<string | null> {
  if (!profileId) return null;
  const supabase = getSupabaseAdmin();
  const { data } = await supabase
    .from("maintenance_staff")
    .select("chuc_vu, chuc_vu_chinh_quyen")
    .eq("factory_id", factoryId)
    .eq("profile_id", profileId)
    .eq("active", true)
    .maybeSingle();
  return data?.chuc_vu_chinh_quyen || data?.chuc_vu || null;
}

// Ca sản xuất được gán sẵn cho user hiện tại theo bảng phân công trực ca cố định (mục 5/6, xem
// production_shift_assignments) — dùng để tự gợi ý đúng "Ca sản xuất" khi mở form quét QR thay
// vì luôn mặc định "A". Trả về null khi chưa được gán/không active — page.tsx tự fallback sang
// Ca đã dùng gần nhất trên chính thiết bị (localStorage), rồi cuối cùng mới về "A".
//
// Dùng .limit(1) thay .maybeSingle() — kể cả trước khi cho phép nhiều người/ca (migration
// 20260721), 1 user vẫn có thể được gán cho NHIỀU ca khác nhau cùng lúc (không có ràng buộc nào
// chặn 1 assigned_user_id xuất hiện ở cả 3 dòng A/B/C), nên .maybeSingle() vốn đã không an toàn
// nếu gặp đúng trường hợp đó. Chỉ cần 1 gợi ý mặc định, lấy dòng cũ nhất cho ổn định.
export async function loadUserShiftAssignment(factoryId: string, userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const supabase = getSupabaseAdmin();
  const { data } = await supabase
    .from("production_shift_assignments")
    .select("ca")
    .eq("factory_id", factoryId)
    .eq("assigned_user_id", userId)
    .eq("is_active", true)
    // Từ 20261210 bảng phân công chứa cả mã Tổ (XLNT, CD…) — chỉ Ca A/B/C là ca sản xuất.
    .in("ca", ["A", "B", "C"])
    .order("created_at", { ascending: true })
    .limit(1);
  return data?.[0]?.ca ?? null;
}

const KIEN_ORDER: KienLetter[] = ["A", "B", "C", "D"];

type ShiftTxRow = {
  id: string;
  lot_id: string;
  ca: string;
  ngay_nhap: string;
  kien_a: number;
  kien_b: number;
  kien_c: number;
  kien_d: number;
  so_banh: number;
  so_kg: number;
  boc: string | null;
  pallet: string[] | null;
  chi_thi: string | null;
  nap?: unknown;
  ghi_chu_quet?: string | null;
  tham?: string | null;
  ngan_id: string | null;
  created_at: string | null;
  /** Giờ quét kiện; kiện qua lò sấy = giờ thùng cuối của kiện ra lò */
  quet_luc?: string | null;
  created_by: string | null;
  lots: ShiftTxLotInfo | ShiftTxLotInfo[];
};
/** Giờ hoàn thành của giao dịch: giờ ra lò / giờ quét; phiếu nhập tay và dữ liệu cũ ⇒ giờ lưu. */
const txAt = (r: Pick<ShiftTxRow, "quet_luc" | "created_at">): string | null => r.quet_luc || r.created_at;

// boc/pallet/chi_thi CỦA LÔ (lot-level, snapshot mới nhất suy bởi sync_lot_master_snapshot) — dùng
// làm fallback khi CHÍNH giao dịch (lot_transactions.boc/pallet/chi_thi) là null, trường hợp luôn
// đúng với các dòng nhập tay qua product/page.tsx (không bao giờ gửi 3 cột này ở cấp giao dịch,
// xem product/actions.ts). Thiếu fallback này khiến "Lịch sử ca" và "Phiếu báo thành phẩm" hiện
// trống Bọc/Pallet/Số chỉ thị cho MỌI lô có ít nhất 1 giao dịch nhập tay (bug đã xác nhận qua dữ
// liệu thật 2026-07-16 — lots.boc/chi_thi không hề rỗng, chỉ lot_transactions.boc/chi_thi rỗng).
type ShiftTxLotInfo = {
  ma_lo: string;
  loai_csr: string;
  loai_banh: number;
  trang_thai: string;
  day_chuyen: string | null;
  boc: string | null;
  pallet: string[] | null;
  chi_thi: string | null;
  tham?: string | null;
};

// Toàn bộ giao dịch của MỘT ngày sản xuất + ca — KHÔNG lọc theo người nhập, vì 1 ca có thể có
// nhiều người trực khác nhau nối tiếp nhau (đã chốt với người dùng). Dùng cho:
// - Hub "Lịch sử ca" (kèm xóa dòng)
// - Xem/tạo lại phiếu cũ theo ngày+ca bất kỳ (qua loadShiftHistory)
async function loadShiftTransactions(factoryId: string, ngaySx: string, ca: string): Promise<ShiftTxRow[]> {
  const supabase = getSupabaseAdmin();
  let { data, error } = await supabase
    .from("lot_transactions")
    .select(
      "*,lots!inner(ma_lo,loai_csr,loai_banh,trang_thai,day_chuyen,boc,pallet,chi_thi,tham,factory_id)",
    )
    .eq("lots.factory_id", factoryId)
    .eq("ngay_nhap", ngaySx)
    .eq("ca", ca)
    .order("created_at", { ascending: true });
  if (error && /ghi_chu_quet/i.test(error.message)) {
    const legacy = await supabase
      .from("lot_transactions")
      .select(
        "id,lot_id,ca,ngay_nhap,kien_a,kien_b,kien_c,kien_d,so_banh,so_kg,boc,pallet,chi_thi,nap,ngan_id,created_at,created_by,lots!inner(ma_lo,loai_csr,loai_banh,trang_thai,day_chuyen,boc,pallet,chi_thi,factory_id)",
      )
      .eq("lots.factory_id", factoryId)
      .eq("ngay_nhap", ngaySx)
      .eq("ca", ca)
      .order("created_at", { ascending: true });
    data = legacy.data as typeof data;
    error = legacy.error;
  }
  if (error) throw new Error(error.message);
  return (data || []) as unknown as ShiftTxRow[];
}

// Toàn bộ giao dịch của MỘT ngày sản xuất, KHÔNG lọc theo ca — 1 ngày có thể có 2 ca (Ca A buổi
// sáng, Ca B buổi chiều chạy xuyên đêm) và phiếu báo thành phẩm phải gộp cả 2 vào cùng 1 phiếu,
// mỗi ca 1 bảng chi tiết riêng + 1 bảng "Tổng hợp" chung cho cả ngày (đã chốt với người dùng).
async function loadDayTransactions(factoryId: string, ngaySx: string): Promise<ShiftTxRow[]> {
  const supabase = getSupabaseAdmin();
  // Phân trang: PostgREST cắt âm thầm ở 1000 dòng (rule 04-code-patterns). Thêm order theo id để
  // các trang không chồng/lọt dòng khi nhiều giao dịch cùng created_at.
  try {
    const rows = await fetchAllPaginated((from, to) =>
      supabase
        .from("lot_transactions")
        .select(
          "id,lot_id,ca,ngay_nhap,kien_a,kien_b,kien_c,kien_d,so_banh,so_kg,boc,pallet,chi_thi,nap,ngan_id,created_at,quet_luc,created_by,lots!inner(ma_lo,loai_csr,loai_banh,trang_thai,day_chuyen,boc,pallet,chi_thi,factory_id)",
        )
        .eq("lots.factory_id", factoryId)
        .eq("ngay_nhap", ngaySx)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    );
    return (rows as unknown as ShiftTxRow[]).sort((a, b) => (txAt(a) || "").localeCompare(txAt(b) || ""));
  } catch (err) {
    throw new Error(err instanceof Error ? err.message : (err as { message?: string })?.message || String(err));
  }
}

export type LotCompletenessWarning = {
  lotId: string;
  maLo: string;
  loaiCsr: string;
  loaiBanh: number;
  dayChuyen: string;
  missingKien: KienLetter[];
};

// Quét tất cả lô CÓ GIAO DỊCH trong 1 ngày sản xuất (mọi ca) để tìm lô nào vẫn "Dở dang" với
// kiện chưa đủ — dùng cho cảnh báo lúc "Kết thúc ca" (mục 3). Không chặn cứng, chỉ để UI hiện
// danh sách và yêu cầu xác nhận rõ ràng trước khi tiếp tục xuất phiếu. Dùng `lots.kien_a-d` (đã
// đồng bộ sẵn) thay vì tự SUM transactions — chỉ cần 1 query bổ sung cho danh sách lot_id.
// `pendingByMaLo`: map ma_lo -> các kiện đang nằm trong nháp CHƯA gửi của lô đó (từ mọi người
// dùng) — cộng thêm vào phần "đã có" khi xét 1 lô có còn thiếu kiện hay không.
// `dayChuyen` (2026-12-16): chỉ giữ lô đúng dây chuyền đang kết thúc ca (trước đây Kết thúc ca Mủ nước
// liệt kê cả lô Mủ tạp). Dây chuyền lô = lots.day_chuyen, thiếu ⇒ suy theo chủng loại.
export async function checkIncompleteLotsForDay(
  factoryId: string,
  ngaySx: string,
  pendingByMaLo: Record<string, KienLetter[]> = {},
  dayChuyen?: string | null,
): Promise<LotCompletenessWarning[]> {
  const dayRows = await loadDayTransactions(factoryId, ngaySx);
  const lotIds = [...new Set(dayRows.map((r) => r.lot_id))];
  if (lotIds.length === 0) return [];

  const supabase = getSupabaseAdmin();
  const grade = await loadGradeConfigServer(factoryId);
  const lots: Array<{
    id: string;
    ma_lo: string;
    loai_csr: string;
    loai_banh: number | null;
    trang_thai: string | null;
    day_chuyen: string | null;
    kien_a: number | null;
    kien_b: number | null;
    kien_c: number | null;
    kien_d: number | null;
  }> = [];
  for (let i = 0; i < lotIds.length; i += 200) {
    const { data, error } = await supabase
      .from("lots")
      .select("id, ma_lo, loai_csr, loai_banh, trang_thai, day_chuyen, kien_a, kien_b, kien_c, kien_d")
      .eq("factory_id", factoryId)
      .in("id", lotIds.slice(i, i + 200));
    if (error) throw new Error(error.message);
    lots.push(...((data || []) as typeof lots));
  }

  const warnings: LotCompletenessWarning[] = [];
  for (const lot of lots) {
    // Lô ngoại lệ gom dần nhiều ca, dở dang là bình thường
    if (normalizeLotStatus(lot.trang_thai) !== "Dở dang" || isThuPham(lot.loai_csr)) continue;
    const lotLine = dayChuyenOfLot(lot, grade);
    if (dayChuyen && lotLine !== dayChuyen) continue;
    const config = getLoaiBanhConfig(lot.loai_csr, Number(lot.loai_banh) || undefined, grade);
    const totals: Record<KienLetter, number> = {
      A: Number(lot.kien_a || 0),
      B: Number(lot.kien_b || 0),
      C: Number(lot.kien_c || 0),
      D: Number(lot.kien_d || 0),
    };
    const pendingKien = pendingByMaLo[lot.ma_lo] || [];
    const missingKien = (Object.keys(totals) as KienLetter[]).filter(
      (k) => totals[k] < config.max_per_kien && !pendingKien.includes(k),
    );
    if (missingKien.length > 0) {
      warnings.push({
        lotId: lot.id,
        maLo: lot.ma_lo,
        loaiCsr: lot.loai_csr,
        loaiBanh: Number(lot.loai_banh) || config.loai_banh,
        dayChuyen: lotLine,
        missingKien,
      });
    }
  }
  return warnings.sort(
    (a, b) =>
      a.loaiCsr.localeCompare(b.loaiCsr) ||
      a.loaiBanh - b.loaiBanh ||
      a.maLo.localeCompare(b.maLo, undefined, { numeric: true }),
  );
}

export type OtherIncompleteLotKien = { kien: KienLetter; missingBanh: number };
export type OtherIncompleteLot = { maLo: string; missing: OtherIncompleteLotKien[] };

// Cảnh báo (KHÔNG chặn) các lô KHÁC cùng loai_csr đang "Dở dang" — bất kể đã làm ngày nào (dù
// cùng ngày hay khác ngày với lô đang quét). Tính cả bành đang nằm trong nháp CHƯA gửi của BẤT
// KỲ ai khi xác định kiện nào còn thiếu, để không báo sai "còn thiếu" nếu thực ra đã có người Lưu
// tạm (chỉ chưa Gửi). Gọi song song với resolveKienForConfirm mỗi lần quét 1 kiện, hiển thị như
// banner nhắc nhở — không chặn thao tác của kiện đang quét.
//
// Fix 2026-07-16: đã bỏ filter phụ theo `day_chuyen` (trước đây `if (dayChuyen) query =
// query.eq("day_chuyen", dayChuyen)`) — đây là nguyên nhân khiến banner hiện KHÔNG NHẤT QUÁN giữa
// các lần quét cùng 1 lô (report thật: quét kiện A không thấy cảnh báo 1 lô dở dang cùng loại,
// quét kiện B của CÙNG lô đó lại thấy). `loai_csr` (CSR10/20 = Mủ tạp, CSRL/3L/CV50/CV60 = Mủ
// nước) đã tự nhiên phân tách 2 dây chuyền, filter `day_chuyen` chỉ thêm rủi ro loại nhầm 1 lô có
// `day_chuyen` không khớp/rỗng do dữ liệu cũ — bỏ hẳn để kết quả xác định (deterministic).
export async function checkOtherIncompleteLotsForCategory(
  factoryId: string,
  loaiCsr: string,
  excludeMaLo: string,
): Promise<OtherIncompleteLot[]> {
  if (!factoryId || !loaiCsr || isThuPham(loaiCsr)) return [];
  const supabase = getSupabaseAdmin();
  // Lô dở dang + nháp cùng chủng loại + cấu hình chạy song song (trước: tuần tự 3–4 vòng mỗi lần quét).
  const [{ data: lots }, { data: draftRows }, grade] = await Promise.all([
    supabase
      .from("lots")
      .select("ma_lo, loai_csr, loai_banh, trang_thai, kien_a, kien_b, kien_c, kien_d")
      .eq("factory_id", factoryId)
      .eq("loai_csr", loaiCsr)
      .neq("ma_lo", excludeMaLo)
      .in("trang_thai", ["Dở dang", "Do dang"]),
    supabase
      .from("product_confirm_drafts")
      .select("ma_lo, kien, so_banh")
      .eq("factory_id", factoryId)
      .eq("loai_csr", loaiCsr),
    loadGradeConfigServer(factoryId),
  ]);
  const rows = lots || [];
  if (rows.length === 0) return [];
  const pendingByKey = new Map<string, number>();
  for (const d of draftRows || []) {
    const key = `${d.ma_lo}::${d.kien}`;
    pendingByKey.set(key, (pendingByKey.get(key) || 0) + Number(d.so_banh || 0));
  }

  const result: OtherIncompleteLot[] = [];
  for (const lot of rows) {
    const config = getLoaiBanhConfig(lot.loai_csr, Number(lot.loai_banh) || undefined, grade);
    const committed: Record<KienLetter, number> = {
      A: Number(lot.kien_a || 0),
      B: Number(lot.kien_b || 0),
      C: Number(lot.kien_c || 0),
      D: Number(lot.kien_d || 0),
    };
    const missing: OtherIncompleteLotKien[] = [];
    for (const k of KIEN_ORDER) {
      const pending = pendingByKey.get(`${lot.ma_lo}::${k}`) || 0;
      const missingBanh = config.max_per_kien - (committed[k] + pending);
      if (missingBanh > 0) missing.push({ kien: k, missingBanh });
    }
    if (missing.length > 0) result.push({ maLo: lot.ma_lo, missing });
  }
  return result.sort((a, b) => a.maLo.localeCompare(b.maLo));
}

async function resolveProfileNames(profileIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(profileIds.filter(Boolean))];
  if (ids.length === 0) return new Map();
  const supabase = getSupabaseAdmin();
  const { data } = await supabase.from("profiles").select("id, full_name, username").in("id", ids);
  const map = new Map<string, string>();
  for (const p of data || []) {
    map.set(p.id, p.full_name || p.username || "—");
  }
  return map;
}

export type ShiftHistoryEntry = {
  transactionId: string;
  lotId: string;
  maLo: string;
  num: number;
  kienLetters: string;
  soBanh: number;
  soKg: number;
  nguoiNhap: string;
  createdAt: string | null;
  canDelete: boolean;
  /** Kiện đã qua lò sấy ⇒ số bành khoá (chốt theo thùng ở lò). */
  isOven: boolean;
  // Sửa dữ liệu quét sai — người quét / ban giám đốc nhà máy sửa thông tin kiện qua lò của mình khi ca chưa phê duyệt; admin được sửa ở
  // MỌI trạng thái TRỪ KHI lô đồng thời đã "Xuất hàng" VÀ đã có qc_results gắn vào (cả 2 điều
  // kiện phải CÙNG đúng mới chặn admin). Xem editShiftHistoryEntry() — server luôn re-check lại,
  // giá trị này chỉ để quyết định hiện/ẩn nút Sửa trên UI.
  canEdit: boolean;
  // Snapshot đầy đủ của giao dịch — dùng để pre-fill modal Sửa mà không phải load lại riêng.
  nganId: string | null;
  nganMa: string | null;
  nganTen: string | null;
  ca: string;
  ngaySx: string;
  boc: string | null;
  pallet: string[] | null;
  chiThi: string | null;
  /** GĐ3B: nắp theo kiện của giao dịch. */
  nap: NapMap;
  /** Ghi chú văn bản tự do lúc quét thành phẩm. */
  ghiChuQuet?: string | null;
  /** Thảm của LÔ. */
  tham: string | null;
  loaiCsr: string;
  loaiBanh: number;
  dayChuyen: string | null;
};

// Batch check "lô nào trong danh sách đã có qc_results" — chỉ dùng cho canEdit của admin ở các
// lô "Xuất hàng" (mục 2, quy tắc chặn admin sửa lô đã xuất hàng VÀ đã kiểm nghiệm).
async function getLotIdsWithQcResults(lotIds: string[]): Promise<Set<string>> {
  if (lotIds.length === 0) return new Set();
  const supabase = getSupabaseAdmin();
  const { data } = await supabase.from("qc_results").select("lot_id").in("lot_id", lotIds);
  return new Set((data || []).map((r) => r.lot_id).filter((v): v is string => !!v));
}

// Danh sách giao dịch (từng lần quét 1 kiện) của 1 ngày SX + ca — dùng cho khối "Lịch sử ca"
// trong Hub, kèm quyền xóa/sửa từng dòng. Sắp xếp theo SỐ LÔ tăng dần rồi theo kiện A→D (không
// còn theo thời gian quét — nếu quét kiện D trước A/B/C, D không còn bị đẩy xuống cuối danh sách,
// dễ theo dõi tiến độ theo lô hơn — mục 4). `isAdmin` cần truyền vào để tính đúng canEdit.
/** Giao dịch nào do lò sấy gửi. */
async function loadOvenTransactionIds(txIds: string[]): Promise<Set<string>> {
  const chunks = Array.from({ length: Math.ceil(txIds.length / 200) }, (_, i) => txIds.slice(i * 200, i * 200 + 200));
  const res = await Promise.all(
    chunks.map((ids) => getSupabaseAdmin().from("dryer_kiens").select("transaction_id").in("transaction_id", ids)),
  );
  return new Set(
    res.flatMap((r) => {
      if (r.error) throw new Error(r.error.message);
      return (r.data || []).map((x) => x.transaction_id as string);
    }),
  );
}

/** Ca đã bấm Kết thúc ca ở màn Lò sấy (chỉ có ở Mủ tạp). */
async function isOvenShiftClosed(factoryId: string, ngaySx: string, ca: string): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin().from("dryer_shifts").select("id")
    .eq("factory_id", factoryId).eq("ngay_sx", ngaySx).eq("ca", ca).limit(1);
  if (error) throw new Error(error.message);
  return data.length > 0;
}

/** Giám đốc / Phó giám đốc nhà máy (không gồm Tổng giám đốc) — migration 20261284. */
async function isPlantDirector(factoryId: string, userId: string): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin().rpc("product_is_plant_director", { p_factory_id: factoryId, p_user_id: userId });
  if (error) throw new Error(error.message);
  return !!data;
}

/** Người đăng nhập có phải Giám đốc / Phó giám đốc nhà máy — chỉ để hiện nút, lúc lưu máy chủ kiểm lại. */
export async function loadIsPlantDirector(accessToken: string | null, factoryId: string): Promise<boolean> {
  const { userId } = await resolveProductActor(accessToken, factoryId);
  return isPlantDirector(factoryId, userId);
}

export async function loadShiftHistory(
  accessToken: string | null,
  factoryId: string,
  ngaySx: string,
  ca: string,
): Promise<ShiftHistoryEntry[]> {
  // P1: quyền sửa / xoá tính từ chủ token, không tin cờ isAdmin trình duyệt gửi.
  const { isAdmin, userId } = await resolveProductActor(accessToken, factoryId);
  const rows = await loadShiftTransactions(factoryId, ngaySx, ca);
  const [nameMap, ovenTxIds, isDirector, ovenClosed] = await Promise.all([
    resolveProfileNames(rows.map((r) => r.created_by || "")),
    loadOvenTransactionIds(rows.map((r) => r.id)),
    isAdmin ? false : isPlantDirector(factoryId, userId),
    isAdmin ? false : isOvenShiftClosed(factoryId, ngaySx, ca),
  ]);

  // "Khóa ca sản xuất" — scope của hàm này luôn đúng 1 (ngaySx, ca), chỉ cần 1 query duy nhất
  // (không cần Set/Map theo dòng). Admin bypass, giữ đúng nguyên tắc bypass khóa toàn hệ thống.
  const supabaseLock = getSupabaseAdmin();
  const { data: lockRow } = await supabaseLock
    .from("product_shift_locks")
    .select("id")
    .eq("factory_id", factoryId)
    .eq("ngay_sx", ngaySx)
    .eq("ca", ca)
    .eq("is_active", true)
    .maybeSingle();
  const isShiftLocked = !!lockRow && !isAdmin;

  const xuatHangLotIds = isAdmin
    ? [...new Set(
        rows
          .map((r) => {
            const info = Array.isArray(r.lots) ? r.lots[0] : r.lots;
            return normalizeLotStatus(info?.trang_thai) === "Xuất hàng" ? r.lot_id : null;
          })
          .filter((v): v is string => !!v),
      )]
    : [];
  const lotIdsWithQc = await getLotIdsWithQcResults(xuatHangLotIds);

  // Batch tra tên ngăn cho toàn bộ dòng — dùng để hiển thị/pre-fill dropdown ngăn trong modal
  // Sửa (mục 2) mà không cần query riêng cho từng dòng khi mở modal.
  const nganIds = [...new Set(rows.map((r) => r.ngan_id).filter((v): v is string => !!v))];
  let nganInfoById = new Map<string, { ma_ngan: string; ten_ngan: string }>();
  if (nganIds.length > 0) {
    const supabase = getSupabaseAdmin();
    const { data: nganRows } = await supabase.from("ngans").select("id, ma_ngan, ten_ngan").in("id", nganIds);
    nganInfoById = new Map((nganRows || []).map((n) => [n.id, { ma_ngan: n.ma_ngan, ten_ngan: n.ten_ngan }]));
  }

  return rows
    .map((row) => {
      const lotInfo = Array.isArray(row.lots) ? row.lots[0] : row.lots;
      const letters = KIEN_ORDER.filter((k) => {
        const key = `kien_${KIEN_LOWER[k]}` as "kien_a" | "kien_b" | "kien_c" | "kien_d";
        return Number(row[key] || 0) > 0;
      }).join("");
      const lotStatus = normalizeLotStatus(lotInfo?.trang_thai);
      // GĐ4: giao dịch ĐÃ GỬI chỉ admin sửa/xóa. Riêng kiện qua lò sấy (tự gửi, không có lúc xem lại nháp): người quét sửa
      // tới khi kết thúc ca, Giám đốc / Phó giám đốc nhà máy tới khi ca được phê duyệt — trừ số bành / ngăn / ngày.
      // Cờ này chỉ để hiện nút — server (editShiftHistoryEntry/deleteShiftHistoryEntry) tự xác
      // thực token và kiểm lại.
      const canDelete = isAdmin && !isShiftLocked && lotStatus === "Dở dang";
      const canEdit =
        !isShiftLocked &&
        (isAdmin
          ? !(lotStatus === "Xuất hàng" && lotIdsWithQc.has(row.lot_id))
          : ovenTxIds.has(row.id) && ((row.created_by === userId && !ovenClosed) || isDirector) && lotStatus !== "Xuất hàng");
      const maLo = lotInfo?.ma_lo || "";
      const num = Number(maLo.match(/^(\d+)/)?.[1] || 0);
      return {
        transactionId: row.id,
        lotId: row.lot_id,
        maLo,
        num,
        kienLetters: letters,
        soBanh: Number(row.so_banh || 0),
        soKg: Number(row.so_kg || 0),
        nguoiNhap: row.created_by ? nameMap.get(row.created_by) || "—" : "—",
        createdAt: txAt(row),
        isOven: ovenTxIds.has(row.id),
        canDelete,
        canEdit,
        nganId: row.ngan_id,
        nganMa: row.ngan_id ? nganInfoById.get(row.ngan_id)?.ma_ngan ?? null : null,
        nganTen: row.ngan_id ? nganInfoById.get(row.ngan_id)?.ten_ngan ?? null : null,
        ca: row.ca,
        ngaySx: row.ngay_nhap,
        // Fallback lot-level khi giao dịch không tự mang boc/pallet/chi_thi riêng — luôn đúng với
        // dòng nhập tay qua product/page.tsx (xem ghi chú ở ShiftTxLotInfo).
        boc: row.boc ?? lotInfo?.boc ?? null,
        pallet: row.pallet ?? lotInfo?.pallet ?? null,
        chiThi: row.chi_thi ?? lotInfo?.chi_thi ?? null,
        nap: parseNapMap(row.nap),
        ghiChuQuet: row.ghi_chu_quet ?? null,
        tham: row.tham ?? lotInfo?.tham ?? null,
        loaiCsr: lotInfo?.loai_csr || "",
        loaiBanh: Number(lotInfo?.loai_banh) || 35,
        dayChuyen: lotInfo?.day_chuyen ?? null,
      };
    })
    .sort((a, b) => {
      if (a.num !== b.num) return a.num - b.num;
      if (a.maLo !== b.maLo) return a.maLo.localeCompare(b.maLo);
      const ia = KIEN_ORDER.indexOf((a.kienLetters[0] as KienLetter) || "A");
      const ib = KIEN_ORDER.indexOf((b.kienLetters[0] as KienLetter) || "A");
      return ia - ib;
    });
}

export type ShiftLockStatus = {
  isActive: boolean;
  lockedByName: string;
  lockedAt: string;
};

// Trạng thái khóa (chỉ đọc) của đúng (ngaySx, ca) — dùng cho badge thông tin ở Hub quét QR (Hub
// không có nút hành động khóa/mở khóa, chỉ hiển thị để người dùng hiểu vì sao Sửa/Xóa bị ẩn; xem
// .claude/rules/06-module-production.md mục "Khóa ca sản xuất").
export async function loadShiftLockStatus(
  factoryId: string,
  ngaySx: string,
  ca: string,
): Promise<ShiftLockStatus | null> {
  const supabase = getSupabaseAdmin();
  const { data } = await supabase
    .from("product_shift_locks")
    .select("locked_by, locked_at")
    .eq("factory_id", factoryId)
    .eq("ngay_sx", ngaySx)
    .eq("ca", ca)
    .eq("is_active", true)
    .maybeSingle();
  if (!data) return null;
  const nameMap = await resolveProfileNames([data.locked_by]);
  return {
    isActive: true,
    lockedByName: nameMap.get(data.locked_by) || "—",
    lockedAt: data.locked_at,
  };
}

export type DeleteShiftHistoryResult = { success: true } | { success: false; error: string };

// Xóa 1 giao dịch đã gửi trong Hub — GĐ4: chỉ admin (xác thực token ở server, không tin cờ
// client), và lô vẫn phải "Dở dang". Dùng lại deleteLotTransaction() (product/actions.ts) — đã tự
// đồng bộ lots + trạng thái ngăn.
export async function deleteShiftHistoryEntry(
  transactionId: string,
  factoryId: string,
  accessToken: string | null,
): Promise<DeleteShiftHistoryResult> {
  try {
    const supabase = getSupabaseAdmin();
    const { data: tx, error: txError } = await supabase
      .from("lot_transactions")
      .select("lot_id, ngan_id, lots!inner(trang_thai)")
      .eq("id", transactionId)
      .maybeSingle();
    if (txError || !tx) return { success: false, error: "Không tìm thấy giao dịch cần xóa." };

    const lotInfo = Array.isArray(tx.lots) ? tx.lots[0] : tx.lots;
    if (normalizeLotStatus(lotInfo?.trang_thai) !== "Dở dang") {
      return { success: false, error: "Lô đã qua bước tiếp theo (Hoàn thành/Xuất hàng...), không thể xóa từ đây." };
    }

    const result = await deleteLotTransaction({ transactionId, factoryId, accessToken });
    if (!result.success) return { success: false, error: result.error };
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Lỗi không xác định khi xóa giao dịch.",
    };
  }
}

export type EditShiftHistoryInput = {
  transactionId: string;
  factoryId: string;
  accessToken: string | null;
  nganId: string;
  ca: string;
  ngaySx: string;
  soBanh: number;
  boc: string | null;
  pallet: string[] | null;
  chiThi: string | null;
  tham: string | null;
  ghiChuQuet: string | null;
  /** Admin bắt buộc; người khác để trống. */
  lyDo: string;
  /** GĐ3B: nắp của kiện (dòng 1 kiện). undefined = giữ nguyên; null/"" = bỏ nắp. */
  nap?: string | null;
};

export type EditShiftHistoryResult = { success: true } | { success: false; error: string };

// Sửa 1 dòng giao dịch đã gửi trong Hub.
// - Số bành / ngăn / ngày: chỉ admin, qua adminUpdateLotTransaction (chung với trang Thành phẩm); kiện qua lò khoá số bành.
// - Ca / bọc / pallet / chỉ thị / thảm / ghi chú / nắp: admin, người quét, ban giám đốc nhà máy (kiện qua lò), qua RPC
//   shift_update_lot_transaction_info (tự kiểm người sửa + ca đã phê duyệt, ghi lot_admin_edits).
export async function editShiftHistoryEntry(input: EditShiftHistoryInput): Promise<EditShiftHistoryResult> {
  try {
    const userId = await assertProductAccess(input.accessToken, input.factoryId, PRODUCT_CREATE_PERMISSIONS, "sửa kiện đã gửi");
    const supabase = getSupabaseAdmin();
    const { data: tx, error: txError } = await supabase
      .from("lot_transactions")
      .select("id, kien_a, kien_b, kien_c, kien_d, ngan_id, ca, ngay_nhap, boc, pallet, chi_thi")
      .eq("id", input.transactionId)
      .maybeSingle();
    if (txError || !tx) return { success: false, error: "Không tìm thấy giao dịch cần sửa." };

    // Dòng quét QR thuộc đúng 1 kiện — số bành mới đặt vào đúng kiện đó. Nhưng dòng nhập tay có thể
    // chứa nhiều kiện (vd A+B): KHÔNG được xoá các kiện còn lại về 0. Màn này chỉ có 1 ô số bành nên
    // với dòng nhiều kiện chỉ cho sửa các trường khác (giữ nguyên số bành từng kiện).
    const cur = {
      a: Number(tx.kien_a) || 0,
      b: Number(tx.kien_b) || 0,
      c: Number(tx.kien_c) || 0,
      d: Number(tx.kien_d) || 0,
    };
    const withBales = (["a", "b", "c", "d"] as const).filter((k) => cur[k] > 0);
    if (withBales.length === 0) return { success: false, error: "Không xác định được kiện của giao dịch này." };
    let kien = { ...cur };
    if (withBales.length === 1) {
      kien = { ...cur, [withBales[0]]: input.soBanh };
    } else if (input.soBanh !== cur.a + cur.b + cur.c + cur.d) {
      return {
        success: false,
        error: `Giao dịch này gồm nhiều kiện (${withBales.map((k) => k.toUpperCase()).join(", ")}) — hãy sửa số bành từng kiện ở trang Thành phẩm.`,
      };
    }

    const banhChanged = withBales.some((k) => kien[k] !== cur[k]);
    if (banhChanged && (await loadOvenTransactionIds([tx.id])).size > 0) {
      return { success: false, error: "Kiện này đã chốt số bành ở lò sấy, không sửa số bành ở đây." };
    }
    if (banhChanged || input.nganId !== tx.ngan_id || input.ngaySx !== tx.ngay_nhap) {
      const result = await adminUpdateLotTransaction({
        accessToken: input.accessToken,
        factoryId: input.factoryId,
        transactionId: input.transactionId,
        kien,
        nganId: input.nganId,
        ca: tx.ca,
        ngayNhap: input.ngaySx,
        boc: tx.boc,
        pallet: tx.pallet,
        chiThi: tx.chi_thi,
        lyDo: input.lyDo,
      });
      if (!result.success) return { success: false, error: result.error };
    }
    const { error } = await supabase.rpc("shift_update_lot_transaction_info", {
      p_tx_id: input.transactionId,
      p_actor_id: userId,
      p_ca: input.ca,
      p_boc: input.boc,
      p_pallet: input.pallet ?? [],
      p_chi_thi: input.chiThi,
      p_tham: input.tham,
      p_ghi_chu_quet: input.ghiChuQuet,
      // Dòng nhiều kiện: màn này chỉ có 1 ô nắp ⇒ giữ nguyên nắp (sửa ở trang Thành phẩm).
      p_nap: input.nap !== undefined && withBales.length === 1 ? (input.nap ? { [withBales[0]]: input.nap } : {}) : null,
      p_ly_do: input.lyDo,
    });
    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Lỗi không xác định khi sửa giao dịch.",
    };
  }
}

export type ShiftReportLotRow = {
  maLo: string;
  loaiCsr: string;
  loaiBanh: number;
  kienLetters: string;
  soBanh: number;
  soKg: number;
  boc: string;
  pallet: string;
  // Mã ngăn nguồn của các giao dịch gộp vào dòng này — bình thường 1 giá trị, nhưng 1 kiện có thể
  // được nhập nhiều lần từ 2 ngăn khác nhau (không có ràng buộc cứng nào chặn việc này, xem mục
  // 4.6 rule 06-module-production.md) nên phải gộp đủ, cách nhau ", " khi có nhiều hơn 1 ngăn.
  nganMa: string;
  hoanThanhAt: string | null;
  nguoiNhap: string;
  /** GĐ5 — nguồn theo hậu tố mã lô: "NT" | "TM" | "GC" | "TL" (hoặc nhãn hậu tố lạ). */
  nguon: string;
  /** Nhãn nguồn gốc đầy đủ giống F12: "Công ty" | "Thu mua" | "Gia công" | "Thanh lý". */
  nguonGoc: string;
};

export type ShiftReportGroupRow = {
  loaiCsr: string;
  nguonGoc: string;
  loaiBanh: number;
  boc: string;
  pallet: string;
  soBanh: number;
  soKg: number;
};

// 1 section = 1 ca sản xuất trong ngày (chỉ những ca thực sự có giao dịch trong ngày mới có
// section riêng). caLabel là số thứ tự hiển thị ("Ca 1", "Ca 2"...) suy ra từ giao dịch (created_at)
// SỚM NHẤT của mỗi ca trong đúng ngày đó — ca nào có giao dịch đầu tiên sớm hơn thì là "Ca 1", bất
// kể mã ca (A/B/C) là gì. Không hard-code A luôn là "Ca 1": nếu lịch đảo (Ca B làm ca ngày, Ca A
// làm ca đêm) thì Ca B sẽ tự thành "Ca 1" đúng thực tế hôm đó. caName là tên ca do nhà máy tự đặt
// (Cài đặt → Danh mục → Thông tin công ty → "Tên ca sản xuất"), rỗng nếu chưa cấu hình.
export type ShiftReportCaSection = {
  ca: string;
  caLabel: string;
  caName: string;
  rows: ShiftReportLotRow[];
  tongBanh: number;
  tongKg: number;
  /** GĐ5 — tổng theo nguồn của ca (thứ tự NT, TM, GC, TL, khác). */
  tongTheoNguon: { nguon: string; soBanh: number; soKg: number }[];
};

// 1 lô HOÀN THÀNH trong ngày báo cáo (lots.ngay_ht = ngày) — nguồn của mục 1 "Tên lô sản xuất"
// trong Báo cáo lô sản xuất (F11). Khác `sections` (giao dịch phát sinh trong ngày): lô bắt đầu
// từ hôm trước nhưng tròn lô hôm nay VẪN có mặt; lô mới mở hôm nay còn dở dang thì KHÔNG.
export type CompletedLotRow = {
  maLo: string;
  num: number;
  loaiCsr: string;
  loaiBanh: number;
  boc: string;
  // Tập pallet khác nhau của các kiện (gom từ lot_transactions của lô, mọi ngày) — nối "/".
  pallet: string;
  ghiChu: string;
};

export type ShiftReportData = {
  ngay: string;
  soChiThi: string;
  sections: ShiftReportCaSection[];
  tongBanh: number;
  tongKg: number;
  byGroup: ShiftReportGroupRow[];
  completedLots: CompletedLotRow[];
  /** F09: lũy kế chế biến tháng/năm theo (CSR, loại bành, bọc) — cùng nguồn F12. Lỗi tính ⇒ undefined (không chặn phiếu). */
  cumulative?: ProductionCumulativeRow[];
  /** Ghi chú dưới khối lũy kế (Thay bọc trong năm, dòng tồn đầu kỳ được tick). */
  cumulativeNotes?: ProductionCumulativeNote[];
  /** GĐ5 — mã vật tư bọc theo `${loaiCsr}||${boc}` (bảng tổng hợp F09); thiếu ⇒ nhãn rút gọn. */
  bocCodes?: Record<string, string>;
  /** 2026-12-12 — F09 tách dây chuyền: dây chuyền của phiếu này (null = gộp, dùng cho F11). */
  dayChuyen?: string | null;
  /** Dây chuyền có giao dịch trong ngày (trước khi lọc) — UI chọn phiếu F09 Mủ tạp / Mủ nước. */
  dayChuyens?: string[];
};

/** Dây chuyền của 1 giao dịch: lots.day_chuyen, thiếu ⇒ suy theo CSR (Quy cách chủng loại). */
function txDayChuyen(lot: ShiftTxLotInfo | undefined, grade: GradeConfig | null): string {
  return dayChuyenOfLot(lot, grade);
}

const DAY_CHUYEN_ORDER = ["Mủ tạp", "Mủ nước"];
function sortDayChuyens(list: Iterable<string>): string[] {
  const rank = (d: string) => (DAY_CHUYEN_ORDER.includes(d) ? DAY_CHUYEN_ORDER.indexOf(d) : DAY_CHUYEN_ORDER.length);
  return [...new Set(list)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, "vi"));
}

function joinUniqueSlash(values: (string | null | undefined)[]): string {
  const out: string[] = [];
  for (const v of values) {
    const t = (v || "").trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out.join("/");
}

// Pallet theo kiện cho F11: "Sắt mỏng A, C / Sắt đế gỗ B, D". Chỉ 1 loại pallet cho cả lô → in
// đúng tên pallet như cũ (không kèm kiện). Giao dịch không mang pallet → dùng pallet của lô.
// Chỉ ghi nhận kiện có số bành > 0 (giao dịch âm/0 không làm kiện "thuộc" pallet đó).
const KIEN_KEYS = ["a", "b", "c", "d"] as const;
function formatPalletByKien(
  txs: { pallet: string[] | null; kien_a: number | null; kien_b: number | null; kien_c: number | null; kien_d: number | null }[],
  lotPallet: string[],
): string {
  const kienByPallet = new Map<string, Set<string>>();
  for (const t of txs) {
    const pallets = (t.pallet && t.pallet.length > 0 ? t.pallet : lotPallet)
      .map((p) => (p || "").trim())
      .filter(Boolean);
    for (const k of KIEN_KEYS) {
      if ((Number(t[`kien_${k}`]) || 0) <= 0) continue;
      for (const p of pallets) {
        const set = kienByPallet.get(p) || new Set<string>();
        set.add(k.toUpperCase());
        kienByPallet.set(p, set);
      }
    }
  }
  if (kienByPallet.size === 0) return joinUniqueSlash(lotPallet);
  if (kienByPallet.size === 1) return [...kienByPallet.keys()][0];
  return [...kienByPallet.entries()]
    .sort((a, b) => Math.min(...[...a[1]].map((x) => x.charCodeAt(0))) - Math.min(...[...b[1]].map((x) => x.charCodeAt(0))))
    .map(([p, set]) => `${p} ${[...set].sort().join(", ")}`)
    .join(" / ");
}

// Lô hoàn thành (tròn lô) đúng ngày `ngaySx` — dựa trên lots.ngay_ht (do sync_lot_master_snapshot
// ghi khi lô đủ kiện). Pallet/bọc gom từ giao dịch thật của lô để thấy đúng lô có kiện dùng pallet
// khác nhau (lots.pallet chỉ là snapshot giao dịch cuối).
async function loadCompletedLotsForDay(factoryId: string, ngaySx: string): Promise<CompletedLotRow[]> {
  const supabase = getSupabaseAdmin();
  const { data: lots, error } = await supabase
    .from("lots")
    .select("id,ma_lo,num,loai_csr,loai_banh,boc,pallet,ghi_chu,trang_thai")
    .eq("factory_id", factoryId)
    .eq("ngay_ht", ngaySx)
    .order("num", { ascending: true })
    .range(0, 999);
  if (error) throw new Error(error.message);
  const done = (lots || []).filter((l) => normalizeLotStatus(l.trang_thai) !== "Dở dang");
  if (done.length === 0) return [];

  const ids = done.map((l) => l.id as string);
  type LotTxLite = {
    lot_id: string; boc: string | null; pallet: string[] | null;
    kien_a: number | null; kien_b: number | null; kien_c: number | null; kien_d: number | null;
    nap?: unknown; created_at?: string | null;
  };
  const txByLot = new Map<string, LotTxLite[]>();
  const palletComps = await loadPalletComponentsServer(factoryId);
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    let txs: LotTxLite[];
    try {
      txs = await fetchAllPaginated<LotTxLite>((from, to) =>
        supabase
          .from("lot_transactions")
          .select("lot_id,boc,pallet,kien_a,kien_b,kien_c,kien_d,nap,created_at,id")
          .in("lot_id", chunk)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      );
    } catch (err) {
      throw new Error((err as { message?: string })?.message || String(err));
    }
    for (const t of txs) {
      const list = txByLot.get(t.lot_id) || [];
      list.push(t);
      txByLot.set(t.lot_id, list);
    }
  }

  // Trùng ma_lo (dữ liệu lịch sử bẩn) → giữ 1 dòng.
  const seen = new Set<string>();
  const rows: CompletedLotRow[] = [];
  for (const l of done) {
    if (!l.ma_lo || seen.has(l.ma_lo)) continue;
    seen.add(l.ma_lo);
    const txs = txByLot.get(l.id) || [];
    rows.push({
      maLo: l.ma_lo,
      num: Number(l.num) || 0,
      loaiCsr: l.loai_csr || "",
      loaiBanh: Number(l.loai_banh) || 0,
      // Sau Thay bọc tròn kiện, 1 lô có thể có kiện khác bọc → in theo kiện như pallet.
      boc: formatPalletByKien(
        txs.map((t) => ({ ...t, pallet: t.boc ? [t.boc] : null })),
        l.boc ? [l.boc] : [],
      ),
      // GĐ3B: kèm nắp theo kiện, vd "Sắt đế gỗ + NS A, C".
      pallet: [formatPalletByKien(txs, l.pallet || []), formatNapSuffix(palletComps, lotNapByKien(txs))]
        .filter(Boolean)
        .join(" "),
      ghiChu: (l.ghi_chu || "").trim(),
    });
  }
  return rows;
}

// Fallback A→B→C — chỉ dùng làm tie-breaker khi 2 ca có cùng (hoặc thiếu) mốc created_at sớm nhất
// (về lý thuyết gần như không xảy ra vì created_at có độ chính xác mili-giây), KHÔNG còn là nguồn
// sắp xếp chính. Xem loadShiftReportData() — nguồn chính là created_at sớm nhất của mỗi ca trong
// đúng ngày đang in phiếu (đã chốt với người dùng 2026-07-21, xem rule mục 3).
const CA_ORDER = ["A", "B", "C"];
function compareCaCode(a: string, b: string): number {
  const ia = CA_ORDER.indexOf(a);
  const ib = CA_ORDER.indexOf(b);
  if (ia !== -1 && ib !== -1) return ia - ib;
  if (ia !== -1) return -1;
  if (ib !== -1) return 1;
  return a.localeCompare(b);
}

// Tên ca theo ca trưởng, hiệu lực tại `ngay` (mặc định hôm nay theo giờ nhà máy) — nguồn là bảng
// lịch sử production_shift_names (Cài đặt → Danh mục → Thông tin công ty), xem shift-names.ts.
// Dùng cho tiêu đề section phiếu báo thành phẩm lẫn dropdown "Ca sản xuất" ở trang quét QR.
/**
 * A2 — màn quét: Ca đang chọn đã điểm danh chưa (banner + khoá Lưu tạm). Xác thực token như Lưu tạm.
 * Lỗi ⇒ trả "không áp" (không chặn nhầm; server vẫn kiểm lại lúc Lưu tạm).
 */
export async function loadShiftAttendanceStatus(
  accessToken: string | null,
  factoryId: string,
  ngay: string,
  ca: string,
): Promise<ShiftAttendanceStatus> {
  try {
    await assertProductAccess(accessToken, factoryId, PRODUCT_CREATE_PERMISSIONS, "kiểm điểm danh");
    return await shiftAttendanceStatus(factoryId, ngay, ca);
  } catch {
    return { applies: false, taken: true, dayChuyens: [] };
  }
}

export async function loadFactoryShiftNames(
  factoryId: string,
  ngay?: string,
): Promise<Record<string, string>> {
  const day = ngay && /^\d{4}-\d{2}-\d{2}$/.test(ngay) ? ngay : getFactoryTodayISO();
  return resolveShiftNamesAt(factoryId, day);
}

function resolveCaName(names: Record<string, string>, ca: string): string {
  if (!(SHIFT_CODES as readonly string[]).includes(ca)) return "";
  return names[ca] || "";
}

// Tổng hợp toàn bộ giao dịch của 1 NGÀY SX (mọi ca, không lọc theo người nhập — 1 ca có thể có
// nhiều người trực) để in phiếu báo thành phẩm — dùng lại cho cả "Kết thúc ca" lẫn "Xem/tạo lại
// phiếu cũ" vì luôn truy vấn lại DB, không phụ thuộc phiên làm việc nào. Trường hợp 2 ca cùng làm
// trong 1 ngày (Ca A buổi sáng, Ca B buổi chiều xuyên đêm), phiếu gộp cả 2 vào cùng 1 lần in —
// mỗi ca 1 bảng chi tiết riêng (section), 1 bảng "Tổng hợp" chung cho cả ngày.
//
// `purpose` quyết định quyền cần kiểm: "shift" = Phiếu báo thành phẩm F09 (quyền tạo thành phẩm);
// "daily" = Báo cáo lô F11 (dựng từ CHÍNH dữ liệu này, nên nhận quyền product.report_daily).
const NGUON_ORDER = ["NT", "TM", "GC", "TL"];
function sumByNguon(rows: ShiftReportLotRow[]): ShiftReportCaSection["tongTheoNguon"] {
  const m = new Map<string, { nguon: string; soBanh: number; soKg: number }>();
  for (const r of rows) {
    const acc = m.get(r.nguon) || { nguon: r.nguon, soBanh: 0, soKg: 0 };
    acc.soBanh += r.soBanh;
    acc.soKg += r.soKg;
    m.set(r.nguon, acc);
  }
  const rank = (n: string) => (NGUON_ORDER.includes(n) ? NGUON_ORDER.indexOf(n) : NGUON_ORDER.length);
  return [...m.values()]
    .map((x) => ({ ...x, soKg: Math.round(x.soKg * 100) / 100 }))
    .sort((a, b) => rank(a.nguon) - rank(b.nguon) || a.nguon.localeCompare(b.nguon, "vi"));
}

export async function loadShiftReportData(
  factoryId: string,
  ngaySx: string,
  accessToken: string | null,
  purpose: "shift" | "daily",
  opts?: { dayChuyen?: string | null; linesOnly?: boolean },
): Promise<ShiftReportData> {
  await assertReportAccess(
    accessToken,
    factoryId,
    purpose === "shift" ? REPORT_SHIFT_PERMISSIONS : REPORT_DAILY_PERMISSIONS,
    purpose === "shift" ? "phiếu báo thành phẩm" : "báo cáo sản xuất hằng ngày",
  );
  const [allRows0, shiftNames, completedLots, suffixRes, grade] = await Promise.all([
    loadDayTransactions(factoryId, ngaySx),
    loadFactoryShiftNames(factoryId, ngaySx),
    loadCompletedLotsForDay(factoryId, ngaySx),
    getSupabaseAdmin().from("suffixes").select("code,nguon,name").eq("factory_id", factoryId),
    loadGradeConfigServer(factoryId).catch(() => null),
  ]);
  if (suffixRes.error) throw new Error(suffixRes.error.message);
  // 2026-12-12 — F09 tách 2 phiếu Mủ tạp / Mủ nước (F11 không truyền dayChuyen ⇒ gộp như cũ).
  const lotOf = (r: ShiftTxRow) => (Array.isArray(r.lots) ? r.lots[0] : r.lots);
  const dayChuyens = sortDayChuyens(allRows0.map((r) => txDayChuyen(lotOf(r), grade)));
  const lineFilter = (opts?.dayChuyen || "").trim() || null;
  // Chỉ cần biết ngày có những dây chuyền nào (UI chọn phiếu F09) ⇒ trả sớm, không dựng phiếu.
  if (opts?.linesOnly) {
    return { ngay: ngaySx, soChiThi: "—", sections: [], tongBanh: 0, tongKg: 0, byGroup: [], completedLots: [], dayChuyen: null, dayChuyens };
  }
  const rows = lineFilter ? allRows0.filter((r) => txDayChuyen(lotOf(r), grade) === lineFilter) : allRows0;
  const nguonOfSuffix = makeNguonResolver((suffixRes.data || []) as LotSuffixRow[]);
  const nameMap = await resolveProfileNames(rows.map((r) => r.created_by || ""));

  // Nhóm theo (ca + ma_lo + boc + pallet) của ĐÚNG giao dịch — KHÔNG chỉ theo ma_lo. Trước đây gộp
  // thuần theo ma_lo rồi ghi đè boc/pallet theo giao dịch cuối cùng (last-wins) khiến 1 lô có
  // các kiện dùng pallet khác nhau (vd A/B/C = "Sắt đế gỗ", D = "MB5") bị hiển thị sai thành MỘT
  // pallet duy nhất cho cả lô, kéo theo "Tổng hợp" cộng nhầm số bành vào sai nhóm pallet (bug đã
  // xác nhận 2026-07-13). Nhóm theo tổ hợp thuộc tính thật của từng giao dịch → khi các kiện của
  // cùng 1 lô khác bọc/pallet, chúng tự tách thành nhiều dòng riêng, mỗi dòng đúng số liệu. Thêm
  // `ca` vào khóa nhóm (mới, 2026-07-13) để 1 lô có kiện làm ở 2 ca khác nhau tự tách đúng section.
  const byGroupKey = new Map<
    string,
    {
      ca: string;
      maLo: string;
      loaiCsr: string;
      loaiBanh: number;
      letters: Set<KienLetter>;
      soBanh: number;
      soKg: number;
      boc: string;
      pallet: string;
      nganMas: Set<string>;
      hoanThanhAt: string | null;
      firstAt: string | null;
      nguoiNhap: string;
    }
  >();
  const nganIdSet = new Set<string>();
  const chiThiSet = new Set<string>();
  // Giờ ra lò / giờ quét (txAt) SỚM NHẤT của mỗi ca trong ngày — dùng để suy ra "Ca 1"/"Ca 2" theo đúng thứ tự
  // sản xuất thật, thay vì hard-code A→B→C (xem CA_ORDER ở trên). `rows` đã được loadDayTransactions
  // sort sẵn theo txAt tăng dần, nên dòng đầu tiên gặp của mỗi ca chính là dòng sớm nhất —
  // không cần query/sort thêm.
  const firstAtByCa = new Map<string, string>();

  for (const row of rows) {
    const lotInfo = Array.isArray(row.lots) ? row.lots[0] : row.lots;
    const maLo = lotInfo?.ma_lo || "";
    if (!maLo) continue;
    if (row.ngan_id) nganIdSet.add(row.ngan_id);
    // Bỏ qua giờ null: nếu lưu "" thì so sánh chuỗi không bao giờ thay được, ca đó luôn
    // bị xếp đầu dù thực tế sản xuất sau.
    const at = txAt(row);
    if (at && !firstAtByCa.has(row.ca)) firstAtByCa.set(row.ca, at);
    // Fallback lot-level khi giao dịch không tự mang boc/pallet/chi_thi riêng — luôn đúng với dòng
    // nhập tay qua product/page.tsx (xem ghi chú ở ShiftTxLotInfo) — nếu không, phiếu báo thành
    // phẩm hiện trống Bọc/Pallet/Số chỉ thị cho mọi lô có ít nhất 1 giao dịch nhập tay.
    const rowChiThi = row.chi_thi || lotInfo?.chi_thi || "";
    if (rowChiThi) chiThiSet.add(rowChiThi);

    // Bọc của lô là thuộc tính chung toàn lô. Ưu tiên lots.boc (master snapshot) trước
    // để khi admin sửa bọc ở bảng lots thì phiếu thành phẩm PDF lập tức cập nhật chính xác,
    // fallback về row.boc của từng giao dịch nếu lotInfo.boc chưa có.
    const rowBoc = lotInfo?.boc || row.boc || "";
    const rowPalletArr = row.pallet && row.pallet.length > 0 ? row.pallet : lotInfo?.pallet || [];
    const rowPallet = rowPalletArr.length > 0 ? rowPalletArr.join(", ") : "";
    const key = `${row.ca}||${maLo}||${rowBoc}||${rowPallet}||${row.ngan_id || ""}`;
    const entry = byGroupKey.get(key) || {
      ca: row.ca,
      maLo,
      loaiCsr: lotInfo?.loai_csr || "",
      loaiBanh: Number(lotInfo?.loai_banh) || 0,
      letters: new Set<KienLetter>(),
      soBanh: 0,
      soKg: 0,
      boc: rowBoc,
      pallet: rowPallet,
      nganMas: new Set<string>(),
      hoanThanhAt: null,
      firstAt: null,
      nguoiNhap: "",
    };
    if (Number(row.kien_a || 0) > 0) entry.letters.add("A");
    if (Number(row.kien_b || 0) > 0) entry.letters.add("B");
    if (Number(row.kien_c || 0) > 0) entry.letters.add("C");
    if (Number(row.kien_d || 0) > 0) entry.letters.add("D");
    entry.soBanh += Number(row.so_banh || 0);
    entry.soKg += Number(row.so_kg || 0);
    if (row.ngan_id) entry.nganMas.add(row.ngan_id);
    if (at && (!entry.firstAt || at < entry.firstAt)) entry.firstAt = at;
    if (!entry.hoanThanhAt || (at && at > entry.hoanThanhAt)) {
      entry.hoanThanhAt = at;
      entry.nguoiNhap = row.created_by ? nameMap.get(row.created_by) || "—" : "—";
    }
    byGroupKey.set(key, entry);
  }

  // Resolve ngan_id -> ma_ngan 1 lần cho toàn bộ report (dùng chung cho mọi dòng/section).
  let nganMaById = new Map<string, string>();
  if (nganIdSet.size > 0) {
    const supabase = getSupabaseAdmin();
    const { data: ngans } = await supabase.from("ngans").select("id, ma_ngan").in("id", [...nganIdSet]);
    nganMaById = new Map((ngans || []).map((n) => [n.id, n.ma_ngan || ""]));
  }

  // Mốc quét SỚM NHẤT của mỗi lô trong từng ca — dùng để xếp lô theo thời gian sản xuất nhưng
  // vẫn gom các dòng cùng lô đứng liền nhau (1 lô bị tách nhiều dòng khi các kiện khác ngăn/pallet).
  const lotFirstAtBySection = new Map<string, string>();
  for (const entry of byGroupKey.values()) {
    const k = `${entry.ca}||${entry.maLo}`;
    const cur = lotFirstAtBySection.get(k);
    if (entry.firstAt && (cur === undefined || entry.firstAt < cur)) lotFirstAtBySection.set(k, entry.firstAt);
  }
  const kienRank = (letters: string) =>
    letters ? KIEN_ORDER.indexOf(letters[0] as KienLetter) : KIEN_ORDER.length;

  const bySection = new Map<string, ShiftReportLotRow[]>();
  for (const entry of byGroupKey.values()) {
    const nganMaList = [...entry.nganMas].map((id) => nganMaById.get(id)).filter((v): v is string => !!v);
    const nguonGoc = nguonOfSuffix(suffixOfMaLo(entry.maLo));
    const row: ShiftReportLotRow = {
      maLo: entry.maLo,
      loaiCsr: entry.loaiCsr,
      loaiBanh: entry.loaiBanh,
      kienLetters: KIEN_ORDER.filter((k) => entry.letters.has(k)).join(""),
      soBanh: entry.soBanh,
      soKg: Math.round(entry.soKg * 100) / 100,
      boc: entry.boc,
      pallet: entry.pallet,
      nganMa: [...new Set(nganMaList)].join(", ") || "—",
      hoanThanhAt: entry.hoanThanhAt,
      nguoiNhap: entry.nguoiNhap,
      nguon: nguonShortCode(nguonGoc),
      nguonGoc,
    };
    const list = bySection.get(entry.ca) || [];
    list.push(row);
    bySection.set(entry.ca, list);
  }

  const sections: ShiftReportCaSection[] = [...bySection.keys()]
    .sort((a, b) => {
      const ta = firstAtByCa.get(a) || "";
      const tb = firstAtByCa.get(b) || "";
      return ta.localeCompare(tb) || compareCaCode(a, b);
    })
    .map((ca, idx) => {
      // Thứ tự in: lô theo mốc quét sớm nhất → cùng lô thì kiện A, B, C, D (dù trực ca quét CD
      // trước AB) → cuối cùng mới theo thời gian.
      const lotFirstAt = (maLo: string) => lotFirstAtBySection.get(`${ca}||${maLo}`) || "";
      const caRows = (bySection.get(ca) || []).sort(
        (a, b) =>
          lotFirstAt(a.maLo).localeCompare(lotFirstAt(b.maLo)) ||
          a.maLo.localeCompare(b.maLo) ||
          kienRank(a.kienLetters) - kienRank(b.kienLetters) ||
          (a.hoanThanhAt || "").localeCompare(b.hoanThanhAt || ""),
      );
      return {
        ca,
        caLabel: `Ca ${idx + 1}`,
        caName: resolveCaName(shiftNames, ca),
        rows: caRows,
        tongBanh: caRows.reduce((s, r) => s + r.soBanh, 0),
        tongKg: Math.round(caRows.reduce((s, r) => s + r.soKg, 0) * 100) / 100,
        tongTheoNguon: sumByNguon(caRows),
      };
    });

  const allRows = sections.flatMap((s) => s.rows);

  // Tổng hợp theo Loại CSR - Nguồn gốc (Công ty / Thu mua / Gia công) - Loại bành - Bọc - Loại pallet,
  // GỘP CHUNG CẢ NGÀY (không tách theo ca).
  const byGroupMap = new Map<string, ShiftReportGroupRow>();
  for (const r of allRows) {
    const key = `${r.loaiCsr}||${r.nguonGoc}||${r.loaiBanh}||${r.boc}||${r.pallet}`;
    const acc = byGroupMap.get(key) || {
      loaiCsr: r.loaiCsr,
      nguonGoc: r.nguonGoc,
      loaiBanh: r.loaiBanh,
      boc: r.boc,
      pallet: r.pallet,
      soBanh: 0,
      soKg: 0,
    };
    acc.soBanh += r.soBanh;
    acc.soKg += r.soKg;
    byGroupMap.set(key, acc);
  }

  const soChiThi = chiThiSet.size > 0 ? [...chiThiSet].join(", ") : "—";

  // F09: lũy kế tháng/năm (chỉ phiếu thành phẩm). Lỗi không chặn phiếu.
  let cumulative: ProductionCumulativeRow[] | undefined;
  let cumulativeNotes: ProductionCumulativeNote[] | undefined;
  if (purpose === "shift") {
    try {
      const cum = await loadProductionCumulative(factoryId, ngaySx, accessToken, lineFilter);
      // Phiếu theo dây chuyền ⇒ lũy kế chỉ CSR thuộc dây chuyền đó.
      const inLine = (csr: string) => !lineFilter || isNgoaiLe(csr) || dayChuyenForCsr(csr, grade) === lineFilter;
      cumulative = cum.rows.filter((r) => inLine(r.loaiCsr));
      cumulativeNotes = cum.notes.filter((n) => inLine(n.loaiCsr));
    } catch (err) {
      console.warn("[F09] không tính được lũy kế:", err);
    }
  }
  // GĐ5 — mã vật tư bọc cho bảng tổng hợp ("CSR10 - B004VC10 - 35kg"). Lỗi ⇒ bỏ qua (dùng nhãn rút gọn).
  let bocCodes: Record<string, string> | undefined;
  if (cumulative && cumulative.length > 0) {
    try {
      const cfg = await loadPackagingConfigServer(factoryId);
      const itemIds = [...new Set(cfg.items.filter((i) => i.kind === "boc").flatMap((i) => i.inventory_item_ids))];
      const itemsById = new Map<string, { code: string | null; name: string | null }>();
      for (let i = 0; i < itemIds.length; i += 200) {
        const { data, error } = await getSupabaseAdmin()
          .from("inventory_items")
          .select("id,code,name")
          .eq("factory_id", factoryId)
          .in("id", itemIds.slice(i, i + 200));
        if (error) throw new Error(error.message);
        for (const it of (data || []) as { id: string; code: string | null; name: string | null }[]) itemsById.set(it.id, it);
      }
      bocCodes = {};
      for (const r of cumulative) {
        const k = `${r.loaiCsr}||${r.boc}`;
        if (k in bocCodes) continue;
        const code = bocItemCode(r.boc, r.loaiCsr, cfg, itemsById);
        if (code) bocCodes[k] = code;
      }
    } catch (err) {
      console.warn("[F09] không tra được mã bọc:", err);
    }
  }

  return {
    ngay: ngaySx,
    soChiThi,
    sections,
    tongBanh: allRows.reduce((s, r) => s + r.soBanh, 0),
    tongKg: Math.round(allRows.reduce((s, r) => s + r.soKg, 0) * 100) / 100,
    byGroup: [...byGroupMap.values()].map((g) => ({ ...g, soKg: Math.round(g.soKg * 100) / 100 })),
    completedLots,
    cumulative,
    cumulativeNotes,
    bocCodes,
    dayChuyen: lineFilter,
    dayChuyens,
  };
}

// ============================================================================
// "Lưu tạm nhiều kiện rồi Gửi 1 lần" — xem .claude/rules/06-module-production.md mục
// "Quét theo lượt: 'Lưu tạm' nhiều kiện rồi 'Gửi' 1 lần".
// ============================================================================

export type SaveDraftKienInput = {
  factoryId: string;
  maLo: string;
  kien: KienLetter;
  isNewLot: boolean;
  nganId: string;
  loaiCsr: string;
  loaiBanh: number;
  dayChuyen: string | null;
  soBanh: number;
  ngaySx: string;
  ca: string;
  boc: string;
  pallet: string[];
  chiThi: string | null;
  tham: string | null;
  ghiChu: string | null;
  /** Ghi chú văn bản tự do khi quét thành phẩm (khác ghiChu = Mã nguồn gốc). */
  ghiChuQuet?: string | null;
  /** true khi nháp là phần tách sang hồ thứ 2 của 1 kiện Mủ nước. */
  isTankSplit?: boolean;
  /** Quét bằng nút "Lô khác" ở màn Lò sấy ⇒ lò không tự nhận như kiện thường. */
  dryerManual?: boolean;
  /** GĐ3B: mã nắp của kiện (pallet cần nắp). Rỗng = không nắp. */
  nap?: string | null;
  /** Access token của phiên — server tự xác thực người lưu, không tin userId client gửi. */
  accessToken: string | null;
  /**
   * Khoá chống bấm lặp: client sinh 1 UUID cho mỗi lần mở form và dùng làm id của nháp. Mạng chập
   * chờn (lưu xong nhưng mất phản hồi) rồi bấm lại ⇒ nhận ra nháp đã có, không tạo bản thứ 2.
   */
  draftId?: string;
  /**
   * Mục lưu khi MẤT MẠNG cho mã không có trong gói tải sẵn ("Chưa kiểm tra") — người dùng tự chọn
   * ngăn/CSR/loại bành, nên server đối chiếu lại với dự đoán và từ chối nếu lệch.
   */
  unverified?: boolean;
  /** A2: mục lưu lúc mất mạng ⇒ không kiểm "đã điểm danh Ca" (người dùng chốt 2026-11-26). */
  savedOffline?: boolean;
  /** Đợt 2 (P2): giờ quét trên máy (ISO) — chỉ tin `savedOffline` khi đã quét trước lúc gửi ≥ 30 giây. */
  queuedAt?: string | null;
};

// GĐ3B: kiểm nắp của nháp ở server — mã phải là thành phần nắp; pallet không cần nắp ⇒ bỏ nắp.
async function resolveDraftNap(
  factoryId: string,
  nap: string | null | undefined,
  pallet: string[] | null | undefined,
): Promise<{ ok: true; nap: string | null } | { ok: false; error: string }> {
  const code = String(nap ?? "").trim();
  if (!code) return { ok: true, nap: null };
  const [packCfg, compCfg] = await Promise.all([
    loadPackagingConfigServer(factoryId),
    loadPalletComponentsServer(factoryId),
  ]);
  if (!isNapCode(compCfg, code)) return { ok: false, error: `Mã nắp "${code}" không hợp lệ — tải lại trang để lấy danh sách nắp mới.` };
  if (!palletNeedsNap(packCfg, compCfg, pallet || [])) return { ok: true, nap: null };
  return { ok: true, nap: code };
}

export type SaveDraftKienResult =
  | {
      success: true;
      draftId: string;
      alreadySaved?: boolean;
      /** Đợt 2: kiện quét lúc mất mạng theo ngăn cũ — đã ghi theo ngăn kế hoạch mới. */
      nganChanged?: { fromMa: string | null; toMa: string | null };
    }
  | { success: false; error: string };

/** P2: `savedOffline` do máy tự khai ⇒ chỉ tin khi giờ quét cách lúc gửi ≥ 30 giây và ngày SX không ở tương lai. */
function trustOfflineFlag(input: { savedOffline?: boolean; queuedAt?: string | null; ngaySx: string }): boolean {
  if (!input.savedOffline || !input.queuedAt) return false;
  const t = Date.parse(input.queuedAt);
  if (!Number.isFinite(t)) return false;
  const age = Date.now() - t;
  if (age < 30_000 || age > 7 * 24 * 3600_000) return false;
  return input.ngaySx <= getFactoryTodayISO();
}

/**
 * Đợt 2 (2026-12-23): ngày SX phải đúng "ngày sản xuất" của thời điểm quét (giờ nhà máy, mốc 05:00).
 * Quét lúc mất mạng ⇒ so theo giờ quét trên máy (`queuedAt`) khi đã tin được cờ offline; còn lại so giờ
 * máy chủ. Admin nhập bù được. Trả câu báo lỗi hoặc null.
 */
async function backdateError(
  factoryId: string,
  userId: string,
  ngaySx: string,
  scanAt: Date,
): Promise<string | null> {
  const expected = getFactoryProductionDayISO(scanAt);
  if (ngaySx === expected) return null;
  const { data: profile } = await getSupabaseAdmin()
    .from("profiles")
    .select("role")
    .eq("id", userId)
    .eq("factory_id", factoryId)
    .maybeSingle();
  if (profile?.role === "admin") return null;
  const vn = (iso: string) => iso.split("-").reverse().join("/");
  return `Ngày sản xuất phải là ${vn(expected)} (ngày sản xuất hiện tại, đổi ngày lúc 05:00). Nhập bù ngày ${vn(ngaySx)} cần admin.`;
}

/** Ngày SX của ca đang chạy ở lò, khi nó là HÔM TRƯỚC của ngày trên form; ngoài ra null. */
async function runningOvenDay(input: { factoryId: string; dayChuyen: string | null; ca: string; ngaySx: string }): Promise<string | null> {
  if (!input.dayChuyen) return null;
  const { data } = await getSupabaseAdmin()
    .from("dryer_sessions")
    .select("ngay_sx, ca:state->>ca, pend:state->pend")
    .eq("factory_id", input.factoryId)
    .eq("day_chuyen", input.dayChuyen)
    .eq("trang_thai", "dang_chay")
    .maybeSingle();
  if (!data) return null;
  const late = (ngay: string) => Date.parse(input.ngaySx) - Date.parse(ngay) === 86_400_000;
  // Ca vừa giao lò quét bù kiện cuối: vẫn thuộc ngày SX của ca đó, kể cả đã qua 05:00
  const pend = data.pend as { ca: string; ngaySx?: string } | null;
  if (pend?.ngaySx && pend.ca === input.ca && (data.ca !== input.ca || input.ngaySx === pend.ngaySx)) return input.ngaySx === pend.ngaySx || late(pend.ngaySx) ? pend.ngaySx : null;
  return data.ca === input.ca && late(data.ngay_sx) ? data.ngay_sx : null;
}

/** Kiện của ca vừa giao lò, chưa nhập số bành cuối ca ⇒ trả ca đó */
async function pendingKien(factoryId: string, dayChuyen: string | null, loaiCsr: string, maLo: string, kien: string): Promise<string | null> {
  if (!dayChuyen) return null;
  const db = getSupabaseAdmin();
  const { data } = await db.from("dryer_sessions").select("id, pend:state->pend").eq("factory_id", factoryId).eq("day_chuyen", dayChuyen)
    .eq("trang_thai", "dang_chay").maybeSingle();
  const pend = data?.pend as { ca: string; shiftIdx: number } | null | undefined;
  if (!data || !pend) return null;
  const { data: rows } = await db.from("dryer_kiens").select("id").eq("session_id", data.id).eq("shift_idx", pend.shiftIdx).is("sent_at", null)
    .eq("lo_key", dryerLotKey(loaiCsr, maLo)).eq("kien", kien).limit(1);
  return rows?.length ? pend.ca : null;
}

function draftScanTime(input: { savedOffline?: boolean; queuedAt?: string | null; ngaySx: string }): Date {
  if (trustOfflineFlag(input) && input.queuedAt) return new Date(Date.parse(input.queuedAt));
  return new Date();
}

const DRAFT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// "Lưu tạm" — ghi nhanh 1 nháp, KHÔNG validate tồn kho/capacity (rẻ, để quét liên tục nhiều kiện
// trước khi gửi cả lượt). Chỉ chặn khi thiếu các trường bắt buộc (giống canSubmit hiện có, trừ phần
// capacity). Validate đầy đủ (max_per_kien, 110% ngăn, đồng nhất bọc/pallet theo kiện) chỉ diễn ra
// atomic lúc "Gửi tất cả" qua RPC submit_confirm_draft_batch (xem submitConfirmDraftBatch bên dưới).
export async function saveDraftKien(input: SaveDraftKienInput): Promise<SaveDraftKienResult> {
  const maLo = input.maLo.trim();
  if (!maLo) return { success: false, error: "Thiếu mã lô." };
  if (isThuPham(input.loaiCsr) && !input.dryerManual) return { success: false, error: "Bành ngoại lệ, CSR5 ghi ở màn Lò sấy: chạm thùng vừa ra, bấm Bành ngoại lệ." };
  if (!input.nganId) return { success: false, error: "Chưa xác định ngăn nguồn cho kiện này." };
  if (!input.soBanh || input.soBanh <= 0) return { success: false, error: "Số bành phải lớn hơn 0." };
  if (!input.boc) return { success: false, error: "Chưa chọn bọc." };
  if (!input.pallet || input.pallet.length === 0) return { success: false, error: "Chưa chọn loại pallet." };
  const draftId = input.draftId && DRAFT_ID_RE.test(input.draftId) ? input.draftId : undefined;

  try {
    const userId = await assertProductAccess(input.accessToken, input.factoryId, PRODUCT_CREATE_PERMISSIONS, "lưu tạm");
    const supabase = getSupabaseAdmin();

    // Bấm lại sau lần lưu đã thành công nhưng mất phản hồi: nháp cùng id đã có ⇒ trả thành công
    // luôn (phải kiểm TRƯỚC bước tính bành, nếu không chính nháp đó bị tính vào và báo "vượt").
    if (draftId) {
      const { data: prior, error: priorErr } = await supabase
        .from("product_confirm_drafts")
        .select("id, created_by")
        .eq("id", draftId)
        .maybeSingle();
      if (priorErr) return { success: false, error: priorErr.message };
      if (prior) {
        if (prior.created_by !== userId) return { success: false, error: "Mã nháp không hợp lệ, vui lòng quét lại." };
        return { success: true, draftId: prior.id, alreadySaved: true };
      }
    }

    // Ca đêm quét sau 05:00 trong khi lò vẫn chạy ca đó ⇒ kiện thuộc ngày SX của ca ở lò, không nhảy sang ngày mới.
    const ovenDay = await runningOvenDay(input);
    const waiting = await pendingKien(input.factoryId, input.dayChuyen, input.loaiCsr, maLo, input.kien);
    if (waiting && waiting !== input.ca) {
      return { success: false, error: `Kiện ${maLo}-${input.kien}: chờ Ca ${waiting} nhập số bành cuối ca. Nhập xong phần còn lại tự sang ca này, không phải quét lại.` };
    }
    if (ovenDay) input = { ...input, ngaySx: ovenDay };

    // Ca đã phê duyệt (khoá) ⇒ chặn ngay khi lưu tạm, không đợi tới lúc "Gửi tất cả" (admin vẫn qua).
    // Đặt SAU nhánh alreadySaved: nháp đã lưu trước khi khoá vẫn được xác nhận lại bình thường.
    await assertShiftNotLocked({ factoryId: input.factoryId, ngaySx: input.ngaySx, ca: input.ca, actorUserId: userId });

    // Đợt 2: chặn ngày SX lùi (chỉ admin nhập bù).
    if (!ovenDay) {
      const err = await backdateError(input.factoryId, userId, input.ngaySx, draftScanTime(input));
      if (err) return { success: false, error: err };
    }

    // A2 (chốt 2026-11-26): phải điểm danh Ca trước khi quét thành phẩm — phiếu Ca này (ngày + dây chuyền của kiện) phải có
    // ít nhất 1 người. Không ngoại lệ (kể cả admin); mục lưu lúc mất mạng thì bỏ qua.
    {
      const dc = dayChuyenOfLot({ day_chuyen: input.dayChuyen, ma_lo: maLo, loai_csr: input.loaiCsr }, await loadGradeConfigServer(input.factoryId));
      const att = await shiftAttendanceStatus(input.factoryId, input.ngaySx, input.ca, dc ? [dc] : []);
      // 20261235 — Ca đã "Báo nghỉ" ⇒ chặn cứng (kể cả mục lưu lúc mất mạng, kể cả Tổ phân ca có dòng Cả ngày).
      if (att.applies && (att.offDayChuyens || []).length > 0) {
        return { success: false, error: `Ca ${input.ca} ngày ${input.ngaySx.split("-").reverse().join("/")}${dc ? ` (${dc})` : ""} đã báo nghỉ${att.offReason ? ` (${att.offReason})` : ""} — không quét thành phẩm được. Cần thay đổi: báo quản trị viên mở lại ca.` };
      }
      if (!trustOfflineFlag(input) && att.applies && !att.taken) {
        return { success: false, error: `Chưa điểm danh Ca ${input.ca} ngày ${input.ngaySx.split("-").reverse().join("/")}${dc ? ` (${dc})` : ""} — trực ca điểm danh trước rồi mới quét thành phẩm.` };
      }
    }

    const config = getLoaiBanhConfig(input.loaiCsr, input.loaiBanh, await loadGradeConfigServer(input.factoryId));
    const soKg = banhToKg(input.soBanh, input.loaiBanh);

    // Chặn cứng vượt max_per_kien NGAY LÚC LƯU TẠM (khác 110% ngăn/hạn mức tổng thể — vẫn để RPC
    // Gửi validate cuối cùng) — tính cả bành đã gửi thật lẫn bành đang nằm trong nháp CHƯA gửi của
    // BẤT KỲ ai khác cho đúng (ma_lo, kiện) này, để "ca sau" không thể nhập vượt số còn lại dù
    // "ca trước" chưa Gửi (mục đích chính của tính năng này).
    const kienKey = KIEN_LOWER[input.kien];
    let lotQ = supabase
      .from("lots")
      .select("id, loai_csr, loai_banh, boc")
      .eq("factory_id", input.factoryId)
      .eq("ma_lo", maLo);
    let siblingQ = supabase
      .from("product_confirm_drafts")
      .select("loai_csr, loai_banh, boc, kien")
      .eq("factory_id", input.factoryId)
      .eq("ma_lo", maLo);
    const buildSavePredQ = (withAllocs: boolean) => {
      let q = supabase
        .from("lot_prediction_lots")
        .select(withAllocs ? `loai_csr, loai_banh, kien_${kienKey}_ngan_id, kien_allocations, max_per_kien` : `loai_csr, loai_banh, kien_${kienKey}_ngan_id`)
        .eq("factory_id", input.factoryId)
        .eq("ma_lo", maLo)
        .neq("trang_thai", "Hủy");
      if (input.loaiCsr) q = q.eq("loai_csr", input.loaiCsr);
      return q.order("created_at", { ascending: false }).limit(1).maybeSingle();
    };
    if (input.loaiCsr) {
      lotQ = lotQ.eq("loai_csr", input.loaiCsr);
      siblingQ = siblingQ.eq("loai_csr", input.loaiCsr);
    }
    const [{ data: existingLot }, { data: siblingDrafts }, pendingAgg, predRes1] = await Promise.all([
      lotQ.order("created_at", { ascending: false }).limit(1).maybeSingle(),
      siblingQ.order("created_at", { ascending: true }).limit(1),
      loadPendingDraftAggregateForKien(input.factoryId, maLo, input.kien, input.loaiCsr),
      buildSavePredQ(true),
    ]);
    let predictedLot = predRes1.data as Record<string, unknown> | null;
    if (predRes1.error && /kien_allocations|max_per_kien/i.test(predRes1.error.message)) {
      const predRes2 = await buildSavePredQ(false);
      predictedLot = predRes2.data as Record<string, unknown> | null;
    }

    // Mã lô phải có lô thật hoặc dự đoán (online vốn đã chặn ở bước tra cứu; mục lưu khi mất mạng
    // cho mã ngoài gói tải sẵn chỉ bị kiểm ở đây).
    if (!existingLot && !predictedLot) {
      return { success: false, error: `Mã lô ${maLo} chưa có dự đoán và chưa có lô thật — kiểm tra lại nhãn QR.` };
    }

    // Mục "Chưa kiểm tra": người dùng tự chọn ngăn/CSR/loại bành khi mất mạng ⇒ đối chiếu với dự đoán,
    // lệch thì từ chối kèm giá trị đúng (không tự sửa âm thầm).
    if (input.unverified && predictedLot) {
      const plan = predictedLot as Record<string, unknown>;
      if (!existingLot && plan.loai_csr && plan.loai_csr !== input.loaiCsr) {
        return { success: false, error: `Lô ${maLo} dự đoán chủng loại "${plan.loai_csr}", đang chọn "${input.loaiCsr}".` };
      }
      if (!existingLot && plan.loai_banh && Number(plan.loai_banh) !== Number(input.loaiBanh)) {
        return { success: false, error: `Lô ${maLo} dự đoán loại bành ${plan.loai_banh}kg, đang chọn ${input.loaiBanh}kg.` };
      }
    }

    // Đồng nhất thuộc tính toàn lô: Nếu kiện A chủng loại gì, loại bọc gì, loại bành gì thì
    // các kiện còn lại khác KHÔNG THỂ LƯU.
    const refCsr = existingLot?.loai_csr || siblingDrafts?.[0]?.loai_csr;
    const refBanh = existingLot?.loai_banh
      ? Number(existingLot.loai_banh)
      : siblingDrafts?.[0]?.loai_banh
      ? Number(siblingDrafts[0].loai_banh)
      : null;
    const refBoc = existingLot?.boc || siblingDrafts?.[0]?.boc;

    if (refCsr && refCsr !== input.loaiCsr) {
      return {
        success: false,
        error: `Cùng lô ${maLo} không thể khác Chủng loại (kiện trước là "${refCsr}", đang chọn "${input.loaiCsr}").`,
      };
    }
    if (refBanh && Number(refBanh) !== Number(input.loaiBanh)) {
      return {
        success: false,
        error: `Cùng lô ${maLo} không thể khác Loại bành (kiện trước là ${refBanh}kg, đang chọn ${input.loaiBanh}kg).`,
      };
    }
    if (refBoc && input.boc && refBoc !== input.boc) {
      return {
        success: false,
        error: `Cùng lô ${maLo} không thể khác Loại bọc (kiện trước là "${refBoc}", đang chọn "${input.boc}").`,
      };
    }

    let committedBanh = 0;
    const committedBanhByNgan: Record<string, number> = {};
    if (existingLot) {
      const { data: txRows } = await supabase
        .from("lot_transactions")
        .select(`kien_${kienKey}, ngan_id`)
        .eq("lot_id", existingLot.id);
      for (const row of txRows || []) {
        const rec = row as Record<string, unknown>;
        const v = Number(rec[`kien_${kienKey}`] || 0);
        committedBanh += v;
        const nid = rec.ngan_id as string | null;
        if (v > 0 && nid) committedBanhByNgan[nid] = (committedBanhByNgan[nid] || 0) + v;
      }
    }
    const totalClaimed = committedBanh + pendingAgg.totalBanh;
    if (totalClaimed + input.soBanh > config.max_per_kien) {
      const remaining = Math.max(0, config.max_per_kien - totalClaimed);
      return {
        success: false,
        error: `Kiện ${input.kien} của lô ${maLo} đã có ${totalClaimed} bành (đã gửi + đang chờ gửi), chỉ được lưu thêm tối đa ${remaining} bành.`,
      };
    }

    // Đợt 2: kiện chưa có bành thật mà ngăn gửi lên ≠ ngăn kế hoạch (kế hoạch vừa bị chuyển / đổi ngăn).
    // Riêng kiện Mủ nước có `kien_allocations` hoặc nháp tách hồ (`isTankSplit = true`) được phép dùng hồ khác Hồ 1.
    let nganIdToSave = input.nganId;
    let nganChanged: { fromMa: string | null; toMa: string | null } | undefined;
    const allocsForLetter =
      ((predictedLot?.kien_allocations as KienAllocationsMap | null | undefined)?.[kienKey] as KienAllocationEntry[] | undefined) || null;
    const inputInAllocs = Array.isArray(allocsForLetter) && allocsForLetter.some((e) => e.ngan_id === input.nganId);
    {
      const planNganId = predictedLot ? (predictedLot[`kien_${kienKey}_ngan_id`] as string | null) : null;
      if (!input.isTankSplit && !inputInAllocs && planNganId && planNganId !== input.nganId && committedBanh === 0) {
        const { data: nRows } = await supabase
          .from("ngans")
          .select("id, ma_ngan")
          .eq("factory_id", input.factoryId)
          .in("id", [planNganId, input.nganId]);
        const maOf = (id: string) => (nRows || []).find((n) => n.id === id)?.ma_ngan ?? null;
        if (input.savedOffline || input.unverified) {
          nganIdToSave = planNganId;
          nganChanged = { fromMa: maOf(input.nganId), toMa: maOf(planNganId) };
        } else {
          return {
            success: false,
            error: `Kiện ${input.kien} lô ${maLo} vừa được chuyển sang ngăn ${maOf(planNganId) || "khác"} — quét lại tem để lấy đúng ngăn.`,
          };
        }
      }
    }

    // Thông tin ngăn/hồ nguồn: dùng cho (1) kiểm tra 105% QK hồ Mủ nước & phân bổ bành lẻ, (2) tự điền Mã nguồn gốc.
    const [{ data: targetNgan }, { data: targetTank }] = await Promise.all([
      supabase
        .from("ngans")
        .select("id, ma_ngan, tong_kho, la_ho, ghi_chu")
        .eq("factory_id", input.factoryId)
        .eq("id", nganIdToSave)
        .maybeSingle(),
      supabase
        .from("latex_tanks")
        .select("nguon_goc")
        .eq("factory_id", input.factoryId)
        .eq("ngan_id", nganIdToSave)
        .maybeSingle(),
    ]);

    // Chặn cứng vượt 105% quy khô hồ & vượt phân bổ dự kiến (kien_allocations) đối với Hồ Mủ nước ngay lúc Lưu tạm.
    if (targetNgan?.la_ho || isLatexDayChuyen(input.dayChuyen)) {
      const [tankBalances, { data: kienDraftsOnTank }] = await Promise.all([
        loadLatexTankBalancesServer(input.factoryId, [nganIdToSave]),
        supabase
          .from("product_confirm_drafts")
          .select("so_banh")
          .eq("factory_id", input.factoryId)
          .eq("ma_lo", maLo)
          .eq("loai_csr", input.loaiCsr)
          .eq("kien", input.kien)
          .eq("ngan_id", nganIdToSave),
      ]);
      const pendingBanhOnTank = (kienDraftsOnTank || []).reduce((s, r) => s + Number(r.so_banh || 0), 0);
      const claimedOnTank = (committedBanhByNgan[nganIdToSave] || 0) + pendingBanhOnTank;
      const constraint = computeLatexTankScanConstraint({
        dayChuyen: "Mủ nước",
        loaiBanh: input.loaiBanh,
        maxPerKien: config.max_per_kien,
        kienRemainingBanh: Math.max(0, config.max_per_kien - totalClaimed),
        tankId: nganIdToSave,
        tankBalance: tankBalances[nganIdToSave] ?? null,
        kienAllocations: allocsForLetter,
        claimedBanhOnTankForKien: claimedOnTank,
      });
      if (input.soBanh > constraint.maxBanhForTank) {
        const tankLabel = targetNgan?.ma_ngan || "hồ này";
        const remKgTxt = constraint.tankRemainingKg !== null ? `${Math.round(constraint.tankRemainingKg).toLocaleString("vi-VN")} kg` : "";
        return {
          success: false,
          error:
            constraint.allocRemainingBanhForTank !== null && constraint.allocRemainingBanhForTank <= constraint.maxBanhForTank
              ? `Hồ ${tankLabel} chỉ được dự kiến tối đa ${constraint.allocBanhForTank} bành cho kiện ${input.kien} lô ${maLo} (còn ${constraint.maxBanhForTank} bành) — không được nhập quá dự kiến.`
              : `Hồ ${tankLabel} chỉ còn ${remKgTxt} quy khô (tối đa ${constraint.maxBanhForTank} bành) — không được nhập quá 105% quy khô hồ, hãy giảm số bành hoặc tách hồ.`,
        };
      }
    }

    const napCheck = await resolveDraftNap(input.factoryId, input.nap, input.pallet);
    if (!napCheck.ok) return { success: false, error: napCheck.error };

    // Mã nguồn gốc (`ghi_chu`): tự suy diễn từ Hồ/Ngăn nguồn hoặc Hậu tố mã lô cho lô mới (phủ cả offline).
    let ghiChuToSave = (input.ghiChu || "").trim() || null;
    if (!existingLot && !ghiChuToSave) {
      const { data: suffixRows } = await supabase
        .from("suffixes")
        .select("code,nguon,name")
        .eq("factory_id", input.factoryId);
      const autoCode = resolveAutoOriginCode({
        // CSR5 gom bành của nhiều hồ ⇒ nguồn chỉ theo hậu tố, như ngoại lệ
        ...(isThuPham(input.loaiCsr) ? {} : { nganGhiChu: targetNgan?.ghi_chu ?? null, tankNguonGoc: targetTank?.nguon_goc ?? null }),
        maLo,
        suffixes: (suffixRows || []) as LotSuffixRow[],
      });
      ghiChuToSave = autoCode || defaultLotNoteForMaLo(maLo, (suffixRows || []) as LotSuffixRow[]) || null;
    }

    const ghiChuQuetToSave = (input.ghiChuQuet || "").trim() || null;
    const basePayload = {
      ...(draftId ? { id: draftId } : {}),
      nap: napCheck.nap,
      factory_id: input.factoryId,
      created_by: userId,
      ma_lo: maLo,
      kien: input.kien,
      // Tính ở server, không tin client (mục lưu khi mất mạng có thể đoán sai).
      is_new_lot: !existingLot,
      ngan_id: nganIdToSave,
      loai_csr: input.loaiCsr,
      loai_banh: input.loaiBanh,
      day_chuyen: input.dayChuyen,
      so_banh: input.soBanh,
      so_kg: soKg,
      max_per_kien: config.max_per_kien,
      ngay_sx: input.ngaySx,
      ca: input.ca,
      boc: input.boc,
      pallet: input.pallet,
      chi_thi: input.chiThi,
      tham: input.tham,
      ghi_chu: ghiChuToSave,
      ...(input.dryerManual ? { dryer_manual: true } : {}),
    };

    let { data, error } = await supabase
      .from("product_confirm_drafts")
      .insert({
        ...basePayload,
        ghi_chu_quet: ghiChuQuetToSave,
        is_tank_split: input.isTankSplit === true,
      })
      .select("id")
      .single();
    if (error && /ghi_chu_quet|is_tank_split/i.test(error.message)) {
      const retry = await supabase.from("product_confirm_drafts").insert(basePayload).select("id").single();
      data = retry.data;
      error = retry.error;
    }
    // Hai lần bấm gần như đồng thời cùng id: lần sau đụng khoá chính ⇒ coi như đã lưu.
    if (error?.code === "23505" && draftId) return { success: true, draftId, alreadySaved: true };
    if (error || !data) return { success: false, error: error?.message || "Không lưu được nháp." };
    return { success: true, draftId: data.id, ...(nganChanged ? { nganChanged } : {}) };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Lỗi không xác định khi lưu nháp.",
    };
  }
}

export type ConfirmDraftRow = {
  id: string;
  maLo: string;
  kien: KienLetter;
  isNewLot: boolean;
  nganId: string;
  nganMa: string | null;
  nganTen: string | null;
  loaiCsr: string;
  loaiBanh: number;
  dayChuyen: string | null;
  soBanh: number;
  soKg: number;
  maxPerKien: number;
  ngaySx: string;
  ca: string;
  boc: string | null;
  pallet: string[] | null;
  chiThi: string | null;
  tham: string | null;
  ghiChu: string | null;
  /** Ghi chú văn bản tự do lúc quét thành phẩm. */
  ghiChuQuet?: string | null;
  /** true khi nháp là phần tách sang hồ thứ 2 của 1 kiện Mủ nước. */
  isTankSplit?: boolean;
  /** GĐ3B: mã nắp của kiện. */
  nap: string | null;
  createdAt: string | null;
};

// Danh sách nháp CHƯA gửi của đúng user hiện tại — dùng cho khối "Đang chờ gửi" trong Hub.
export async function loadDrafts(accessToken: string | null, factoryId: string): Promise<ConfirmDraftRow[]> {
  // P1: người xem = chủ token (không tin userId trình duyệt gửi).
  const { userId } = await resolveProductActor(accessToken, factoryId);
  const supabase = getSupabaseAdmin();
  let { data, error } = await supabase
    .from("product_confirm_drafts")
    .select(
      "id,ma_lo,kien,is_new_lot,ngan_id,loai_csr,loai_banh,day_chuyen,so_banh,so_kg,max_per_kien,ngay_sx,ca,boc,pallet,chi_thi,tham,ghi_chu,ghi_chu_quet,is_tank_split,nap,created_at",
    )
    .eq("factory_id", factoryId)
    .eq("created_by", userId)
    .is("dryer_session_id", null) // kiện đã vào lò: màn Lò sấy tự gửi
    .order("created_at", { ascending: true });
  if (error && /ghi_chu_quet|is_tank_split/i.test(error.message)) {
    const legacy = await supabase
      .from("product_confirm_drafts")
      .select(
        "id,ma_lo,kien,is_new_lot,ngan_id,loai_csr,loai_banh,day_chuyen,so_banh,so_kg,max_per_kien,ngay_sx,ca,boc,pallet,chi_thi,tham,ghi_chu,nap,created_at",
      )
      .eq("factory_id", factoryId)
      .eq("created_by", userId)
      .is("dryer_session_id", null)
      .order("created_at", { ascending: true });
    data = legacy.data as typeof data;
    error = legacy.error;
  }
  if (error) throw new Error(error.message);
  const rows = data || [];

  const nganIds = [...new Set(rows.map((r) => r.ngan_id).filter(Boolean))];
  let nganInfoById = new Map<string, { ma_ngan: string; ten_ngan: string }>();
  if (nganIds.length > 0) {
    const { data: nganRows } = await supabase.from("ngans").select("id, ma_ngan, ten_ngan").eq("factory_id", factoryId).in("id", nganIds);
    nganInfoById = new Map((nganRows || []).map((n) => [n.id, { ma_ngan: n.ma_ngan, ten_ngan: n.ten_ngan }]));
  }

  return rows.map((r) => ({
    id: r.id,
    maLo: r.ma_lo,
    kien: r.kien as KienLetter,
    isNewLot: r.is_new_lot,
    nganId: r.ngan_id,
    nganMa: nganInfoById.get(r.ngan_id)?.ma_ngan ?? null,
    nganTen: nganInfoById.get(r.ngan_id)?.ten_ngan ?? null,
    loaiCsr: r.loai_csr,
    loaiBanh: Number(r.loai_banh),
    dayChuyen: r.day_chuyen,
    soBanh: Number(r.so_banh),
    soKg: Number(r.so_kg),
    maxPerKien: Number(r.max_per_kien),
    ngaySx: r.ngay_sx,
    ca: r.ca,
    boc: r.boc,
    pallet: r.pallet,
    chiThi: r.chi_thi,
    tham: r.tham,
    ghiChu: r.ghi_chu,
    ghiChuQuet: (r as { ghi_chu_quet?: string | null }).ghi_chu_quet ?? null,
    isTankSplit: !!(r as { is_tank_split?: boolean | null }).is_tank_split,
    nap: r.nap ?? null,
    createdAt: r.created_at,
  }));
}

export type DeleteDraftResult = { success: true } | { success: false; error: string };

// Xóa 1 nháp CHƯA gửi — chỉ chủ nháp mới xóa được (re-check qua created_by, không tin caller).
export async function deleteDraft(accessToken: string | null, factoryId: string, draftId: string): Promise<DeleteDraftResult> {
  try {
    const { userId } = await resolveProductActor(accessToken, factoryId);
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("product_confirm_drafts")
      .delete()
      .eq("id", draftId)
      .eq("factory_id", factoryId)
      .eq("created_by", userId)
      .select("id");
    if (error) return { success: false, error: error.message };
    if (!data || data.length === 0) {
      return { success: false, error: "Không tìm thấy nháp hoặc không có quyền xóa." };
    }
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Lỗi không xác định khi xóa nháp.",
    };
  }
}

export type UpdateDraftKienInput = {
  draftId: string;
  factoryId: string;
  /** Người sửa lấy từ token (không tin userId trình duyệt gửi). */
  accessToken: string | null;
  nganId: string;
  soBanh: number;
  ngaySx: string;
  ca: string;
  boc: string;
  pallet: string[];
  chiThi: string | null;
  tham: string | null;
  ghiChu: string | null;
  /** Ghi chú văn bản tự do lúc quét thành phẩm; undefined = giữ nguyên. */
  ghiChuQuet?: string | null;
  /** GĐ3B: mã nắp; undefined = giữ nguyên. */
  nap?: string | null;
};

export type UpdateDraftKienResult = { success: true } | { success: false; error: string };

// Sửa 1 nháp CHƯA gửi — chỉ chủ nháp mới sửa được (re-check qua created_by, không tin caller).
// Vì nháp chưa từng qua RPC submit_confirm_draft_batch (chưa ghi lot_transactions/sync trạng
// thái lô), sửa nháp đơn giản hơn nhiều so với sửa giao dịch đã gửi (editShiftHistoryEntry) —
// không cần lo sync_lot_master_snapshot hay điều kiện "lô còn Dở dang" (draft luôn thuộc lô
// chưa tròn theo bản chất), chỉ UPDATE thẳng product_confirm_drafts sau khi re-check lại đúng
// max_per_kien (cộng bành đã gửi thật + nháp KHÁC của BẤT KỲ ai cho cùng kiện, TRỪ chính nháp
// đang sửa — mirror cách saveDraftKien tính totalClaimed). Xem
// .claude/rules/06-module-production.md mục "4b".
export async function updateDraftKien(input: UpdateDraftKienInput): Promise<UpdateDraftKienResult> {
  if (!input.soBanh || input.soBanh <= 0) return { success: false, error: "Số bành phải lớn hơn 0." };
  if (!input.nganId) return { success: false, error: "Chưa xác định ngăn nguồn cho kiện này." };
  if (!input.boc) return { success: false, error: "Chưa chọn bọc." };
  if (!input.pallet || input.pallet.length === 0) return { success: false, error: "Chưa chọn loại pallet." };

  try {
    const userId = await assertProductAccess(input.accessToken, input.factoryId, PRODUCT_CREATE_PERMISSIONS, "sửa nháp");
    const supabase = getSupabaseAdmin();
    const { data: draft, error: draftErr } = await supabase
      .from("product_confirm_drafts")
      .select("id, ma_lo, kien, loai_csr, loai_banh, created_by, factory_id, ngan_id, day_chuyen, ngay_sx, created_at")
      .eq("id", input.draftId)
      .maybeSingle();
    if (draftErr || !draft) return { success: false, error: "Không tìm thấy nháp cần sửa." };
    if (draft.created_by !== userId) return { success: false, error: "Không có quyền sửa nháp này." };
    if (draft.factory_id !== input.factoryId) return { success: false, error: "Nháp không thuộc nhà máy hiện tại." };
    // Đợt 2: đổi ngày SX của nháp ⇒ phải khớp ngày sản xuất lúc quét nháp (admin nhập bù được).
    if (input.ngaySx !== draft.ngay_sx) {
      const scanAt = draft.created_at ? new Date(draft.created_at) : new Date();
      const err = await backdateError(input.factoryId, userId, input.ngaySx, scanAt);
      if (err) return { success: false, error: err };
    }

    const kien = draft.kien as KienLetter;
    const config = getLoaiBanhConfig(draft.loai_csr, Number(draft.loai_banh), await loadGradeConfigServer(input.factoryId));
    const soKg = banhToKg(input.soBanh, Number(draft.loai_banh));

    let updLotQ = supabase
      .from("lots")
      .select("id, boc, loai_csr, loai_banh")
      .eq("factory_id", input.factoryId)
      .eq("ma_lo", draft.ma_lo);
    let updSibQ = supabase
      .from("product_confirm_drafts")
      .select("boc")
      .eq("factory_id", input.factoryId)
      .eq("ma_lo", draft.ma_lo)
      .neq("id", input.draftId);
    let updOtherQ = supabase
      .from("product_confirm_drafts")
      .select("so_banh")
      .eq("factory_id", input.factoryId)
      .eq("ma_lo", draft.ma_lo)
      .eq("kien", kien)
      .neq("id", input.draftId);
    if (draft.loai_csr) {
      updLotQ = updLotQ.eq("loai_csr", draft.loai_csr);
      updSibQ = updSibQ.eq("loai_csr", draft.loai_csr);
      updOtherQ = updOtherQ.eq("loai_csr", draft.loai_csr);
    }
    const [{ data: existingLot }, { data: siblingDrafts }, { data: otherDraftRows }] = await Promise.all([
      updLotQ.order("created_at", { ascending: false }).limit(1).maybeSingle(),
      updSibQ.limit(1),
      updOtherQ,
    ]);

    const refBoc = existingLot?.boc || siblingDrafts?.[0]?.boc;
    if (refBoc && input.boc && refBoc !== input.boc) {
      return {
        success: false,
        error: `Cùng lô ${draft.ma_lo} không thể khác Loại bọc (đã có: "${refBoc}", đang chọn "${input.boc}").`,
      };
    }
    let committedBanh = 0;
    if (existingLot) {
      const kienKey = KIEN_LOWER[kien];
      const { data: txRows } = await supabase
        .from("lot_transactions")
        .select(`kien_${kienKey}`)
        .eq("lot_id", existingLot.id);
      committedBanh = (txRows || []).reduce(
        (sum, row) => sum + Number((row as Record<string, unknown>)[`kien_${kienKey}`] || 0),
        0,
      );
    }
    const otherDraftBanh = (otherDraftRows || []).reduce((sum, r) => sum + Number(r.so_banh || 0), 0);
    const totalClaimed = committedBanh + otherDraftBanh;
    if (totalClaimed + input.soBanh > config.max_per_kien) {
      const remaining = Math.max(0, config.max_per_kien - totalClaimed);
      return {
        success: false,
        error: `Kiện ${kien} của lô ${draft.ma_lo} đã có ${totalClaimed} bành (đã gửi + nháp khác), chỉ được sửa tối đa ${remaining} bành.`,
      };
    }

    // Đổi ngăn của nháp: nếu nháp đang đúng ngăn KẾ HOẠCH của kiện, bắt buộc đi qua đổi ngăn theo
    // kế hoạch (kiểm sức chứa + chuyển chỗ giữ sang ngăn mới) — không cho đổi tự do, tránh ngăn cũ vẫn
    // giữ chỗ kiện này trong khi nháp đã sang ngăn khác (tính trùng).
    if (input.nganId !== draft.ngan_id) {
      let planQ = supabase
        .from("lot_prediction_lots")
        .select("kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id")
        .eq("factory_id", input.factoryId)
        .eq("ma_lo", draft.ma_lo)
        .neq("trang_thai", "Hủy");
      if (draft.loai_csr) planQ = planQ.eq("loai_csr", draft.loai_csr);
      const { data: plan } = await planQ.order("created_at", { ascending: false }).limit(1).maybeSingle();
      const planNgan = plan ? ((plan as Record<string, unknown>)[`kien_${KIEN_LOWER[kien]}_ngan_id`] as string | null) : null;
      if (planNgan && planNgan === draft.ngan_id) {
        if (committedBanh > 0) {
          return { success: false, error: `Kiện ${kien} lô ${draft.ma_lo} đã gửi bành ở ngăn cũ — một kiện không được lấy từ 2 ngăn.` };
        }
        // Đổi ngăn kế hoạch cần đúng quyền như màn đổi ngăn (không chỉ quyền nhập nháp).
        await assertProductAccess(input.accessToken, input.factoryId, PRODUCT_SWAP_NGAN_PERMISSIONS, "đổi ngăn nguồn");
        const swap = await swapKienNganInternal({
          factoryId: input.factoryId,
          maLo: draft.ma_lo,
          kien,
          oldNganId: planNgan,
          newNganId: input.nganId,
          dayChuyen: draft.day_chuyen ?? null,
          userId: userId,
          draftId: input.draftId,
        });
        if (!swap.success) return { success: false, error: swap.error };
      }
    }

    let napPatch: { nap?: string | null } = {};
    if (input.nap !== undefined) {
      const napCheck = await resolveDraftNap(input.factoryId, input.nap, input.pallet);
      if (!napCheck.ok) return { success: false, error: napCheck.error };
      napPatch = { nap: napCheck.nap };
    } else {
      // Đổi sang pallet không cần nắp ⇒ bỏ nắp đang có.
      const [packCfg, compCfg] = await Promise.all([
        loadPackagingConfigServer(input.factoryId),
        loadPalletComponentsServer(input.factoryId),
      ]);
      if (!palletNeedsNap(packCfg, compCfg, input.pallet)) napPatch = { nap: null };
    }

    // Chặn vượt 105% quy khô hồ đối với Hồ Mủ nước khi sửa nháp (trừ phần kg của chính nháp đang sửa)
    const { data: targetNganForUpd } = await supabase
      .from("ngans")
      .select("id, ma_ngan, la_ho")
      .eq("factory_id", input.factoryId)
      .eq("id", input.nganId)
      .maybeSingle();
    if (targetNganForUpd?.la_ho || isLatexDayChuyen(draft.day_chuyen)) {
      const tankBalances = await loadLatexTankBalancesServer(input.factoryId, [input.nganId], input.draftId);
      const bal = tankBalances[input.nganId];
      if (bal) {
        const remKg = Math.max(0, bal.tongKhoKg * LATEX_TANK_CAP_RATIO - bal.committedKg - bal.pendingDraftKg);
        const maxBanh = Math.floor((remKg + 1e-6) / Math.max(0.01, Number(draft.loai_banh) || 35));
        if (input.soBanh > maxBanh) {
          return {
            success: false,
            error: `Hồ ${targetNganForUpd?.ma_ngan || "này"} chỉ còn ${Math.round(remKg).toLocaleString("vi-VN")} kg quy khô (tối đa ${maxBanh} bành) — không được nhập quá 105% quy khô hồ.`,
          };
        }
      }
    }

    const baseUpdate = {
      ...napPatch,
      ngan_id: input.nganId,
      so_banh: input.soBanh,
      so_kg: soKg,
      ngay_sx: input.ngaySx,
      ca: input.ca,
      boc: input.boc,
      pallet: input.pallet,
      chi_thi: input.chiThi,
      tham: input.tham,
      ghi_chu: input.ghiChu,
    };
    let { error: updateError } = await supabase
      .from("product_confirm_drafts")
      .update({
        ...baseUpdate,
        ...(input.ghiChuQuet !== undefined ? { ghi_chu_quet: (input.ghiChuQuet || "").trim() || null } : {}),
      })
      .eq("id", input.draftId)
      .eq("created_by", userId);
    if (updateError && /ghi_chu_quet/i.test(updateError.message)) {
      const retry = await supabase
        .from("product_confirm_drafts")
        .update(baseUpdate)
        .eq("id", input.draftId)
        .eq("created_by", userId);
      updateError = retry.error;
    }
    if (updateError) return { success: false, error: updateError.message };
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Lỗi không xác định khi sửa nháp.",
    };
  }
}

// "Gửi tất cả" — validate + ghi atomic toàn bộ nháp đã chọn qua RPC submit_confirm_draft_batch.
// All-or-nothing: 1 nháp lỗi thì toàn bộ batch rollback ở tầng DB, không nháp nào bị xóa/ghi.
export async function submitConfirmDraftBatch(
  accessToken: string | null,
  factoryId: string,
  draftIds: string[],
): Promise<SubmitDraftBatchResult> {
  if (draftIds.length === 0) return { success: false, error: "Không có nháp nào để gửi." };
  try {
    // P1: người gửi = chủ token, phải có quyền tạo thành phẩm (trước đây tin userId trình duyệt gửi).
    const userId = await assertProductAccess(accessToken, factoryId, PRODUCT_CREATE_PERMISSIONS, "gửi thành phẩm");
    // Lò sấy tự gửi khi kiện ra lò. Màn quét không còn nút gửi: chỉ điện thoại đang mở bản cũ tới được đây, và gửi tay thì
    // lò không biết kiện, phiếu F05 / F06 sai lô. Chỉ admin nhập bù.
    if (!(await resolveProductActor(accessToken, factoryId)).isAdmin) {
      return { success: false, error: "Kiện do lò sấy tự gửi khi ra lò, không gửi ở màn quét. Tải lại trang nếu vẫn thấy nút gửi." };
    }
    return await submitDraftsAs(factoryId, userId, draftIds);
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Lỗi không xác định khi gửi nháp.",
    };
  }
}

// ============================================================================
// Gói dữ liệu tải sẵn cho chế độ MẤT MẠNG ở màn quét QR (xem .claude/plans/quet-qr-offline.md, GĐ-A).
// Client lưu vào IndexedDB rồi tra kiện bằng computeKienLookup khi offline — số bành còn lại chỉ là
// ƯỚC TÍNH (không thấy nháp máy khác tạo sau thời điểm tải). Server vẫn kiểm đầy đủ khi đồng bộ.
// ============================================================================

export type ConfirmOfflinePack = {
  generatedAt: string;
  sources: Record<string, KienLookupSource>;
  ctx: KienLookupContext;
  ngans: ActiveNganOption[];
  /** Tên ca theo ngày (hôm nay + hôm qua theo giờ nhà máy). */
  shiftNames: Record<string, Record<string, string>>;
  /** Khoá ca đang active, khoá `${ngay_sx}|${ca}`. */
  lockedShifts: string[];
  /** Các loại CSR đang có trong dữ liệu (để chọn tay khi mã ngoài gói). */
  csrOptions: string[];
  /** Quy cách đóng gói (bọc / pallet SX / thảm) — gói tải trước 2026-11-08 không có ⇒ mặc định. */
  packaging?: PackagingConfig;
  /** Quy cách chủng loại / loại bành (product_grade_types) — gói cũ không có ⇒ quy tắc cũ. */
  grade?: GradeConfig;
  /** GĐ3B: thành phần pallet (nắp) — gói cũ không có ⇒ mặc định. */
  palletComponents?: PalletComponentsConfig;
  /** GĐ3B: nắp đã ghi của các lô trong gói (giao dịch + nháp) — để cảnh báo > 2 nắp khi mất mạng. */
  lotNap?: Record<string, LotNapState>;
};

export type LoadConfirmOfflinePackResult =
  | { success: true; pack: ConfirmOfflinePack }
  | { success: false; error: string };

function chunkIds<T>(items: T[], size = 200): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function shiftIsoDate(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function loadConfirmOfflinePack(
  factoryId: string,
  accessToken: string | null,
): Promise<LoadConfirmOfflinePackResult> {
  try {
    await assertProductAccess(accessToken, factoryId, PRODUCT_CREATE_PERMISSIONS, "tải dữ liệu quét khi mất mạng");
    const supabase = getSupabaseAdmin();
    const today = getFactoryTodayISO();
    const yesterday = shiftIsoDate(today, -1);

    const ngans = await loadActiveNgansForFactory(factoryId);
    const nganIds = ngans.map((n) => n.id);

    type PredRow = KienLookupPredicted & { ma_lo: string; origin_batch_id: string | null };
    let predRows: PredRow[] = [];
    if (nganIds.length > 0) {
      const list = nganIds.join(",");
      try {
        predRows = await fetchAllPaginated<PredRow>((from, to) =>
          supabase
            .from("lot_prediction_lots")
            .select(
              "ma_lo,loai_csr,loai_banh,boc,tham,origin_batch_id,kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id,kien_allocations,max_per_kien",
            )
            .eq("factory_id", factoryId)
            .neq("trang_thai", "Hủy")
            .or(`kien_a_ngan_id.in.(${list}),kien_b_ngan_id.in.(${list}),kien_c_ngan_id.in.(${list}),kien_d_ngan_id.in.(${list})`)
            .order("ma_lo", { ascending: true })
            .range(from, to) as unknown as PromiseLike<{ data: PredRow[] | null; error: unknown }>,
        );
      } catch {
        predRows = await fetchAllPaginated<PredRow>((from, to) =>
          supabase
            .from("lot_prediction_lots")
            .select(
              "ma_lo,loai_csr,loai_banh,boc,tham,origin_batch_id,kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id",
            )
            .eq("factory_id", factoryId)
            .neq("trang_thai", "Hủy")
            .or(`kien_a_ngan_id.in.(${list}),kien_b_ngan_id.in.(${list}),kien_c_ngan_id.in.(${list}),kien_d_ngan_id.in.(${list})`)
            .order("ma_lo", { ascending: true })
            .range(from, to) as unknown as PromiseLike<{ data: PredRow[] | null; error: unknown }>,
        );
      }
    }

    type LotRow = KienLookupLot & { ma_lo: string };
    const lotCols = "id,ma_lo,loai_csr,loai_banh,day_chuyen,boc,tham,pallet,chi_thi,ghi_chu,ngan_id";
    const lotById = new Map<string, LotRow>();
    const dangLots = await fetchAllPaginated<LotRow>((from, to) =>
      supabase
        .from("lots")
        .select(lotCols)
        .eq("factory_id", factoryId)
        .in("trang_thai", ["Dở dang", "Do dang"])
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: LotRow[] | null; error: unknown }>,
    );
    for (const l of dangLots) lotById.set(l.id, l);
    for (const part of chunkIds([...new Set(predRows.map((p) => p.ma_lo))])) {
      const { data, error } = await supabase.from("lots").select(lotCols).eq("factory_id", factoryId).in("ma_lo", part);
      if (error) throw new Error(error.message);
      for (const l of (data || []) as LotRow[]) lotById.set(l.id, l);
    }
    const lots = [...lotById.values()];

    type TxRow = KienLookupTx & { lot_id: string; id: string; nap?: unknown };
    const txByLot = new Map<string, KienLookupTx[]>();
    for (const part of chunkIds(lots.map((l) => l.id))) {
      const rows = await fetchAllPaginated<TxRow>((from, to) =>
        supabase
          .from("lot_transactions")
          .select("id,lot_id,kien_a,kien_b,kien_c,kien_d,boc,pallet,nap,created_at,ngan_id")
          .in("lot_id", part)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to) as unknown as PromiseLike<{ data: TxRow[] | null; error: unknown }>,
      );
      for (const r of rows) {
        const list = txByLot.get(r.lot_id) || [];
        list.push(r);
        txByLot.set(r.lot_id, list);
      }
    }

    type DraftRow = KienLookupDraft & { ma_lo: string; nap?: string | null };
    const draftRows = await fetchAllPaginated<DraftRow>((from, to) =>
      supabase
        .from("product_confirm_drafts")
        .select("*")
        .eq("factory_id", factoryId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: DraftRow[] | null; error: unknown }>,
    );

    const batchIds = [...new Set(predRows.map((p) => p.origin_batch_id).filter((v): v is string => !!v))];
    const batchDc = new Map<string, string | null>();
    for (const part of chunkIds(batchIds)) {
      const { data, error } = await supabase.from("lot_prediction_batches").select("id, day_chuyen").in("id", part);
      if (error) throw new Error(error.message);
      for (const b of data || []) batchDc.set(b.id, b.day_chuyen ?? null);
    }

    const sources: Record<string, KienLookupSource> = {};
    const keysByMaLo = new Map<string, string[]>();
    const ensure = (loaiCsr: string | null | undefined, maLo: string) => {
      const key = makeOfflineSourceKey(loaiCsr, maLo);
      if (!sources[key]) {
        sources[key] = { lot: null, predicted: null, batchDayChuyen: null, txRows: [], drafts: [] };
        const maKey = maLo.trim().toLowerCase();
        const list = keysByMaLo.get(maKey) || [];
        if (!list.includes(key)) list.push(key);
        keysByMaLo.set(maKey, list);
      }
      return sources[key];
    };
    const allMaLos = new Set<string>();
    for (const p of predRows) {
      allMaLos.add(p.ma_lo);
      const s = ensure(p.loai_csr, p.ma_lo);
      s.predicted = {
        loai_csr: p.loai_csr,
        loai_banh: p.loai_banh,
        boc: p.boc,
        tham: p.tham,
        kien_a_ngan_id: p.kien_a_ngan_id,
        kien_b_ngan_id: p.kien_b_ngan_id,
        kien_c_ngan_id: p.kien_c_ngan_id,
        kien_d_ngan_id: p.kien_d_ngan_id,
        kien_allocations: p.kien_allocations ?? null,
        max_per_kien: p.max_per_kien ?? null,
      };
      s.batchDayChuyen = p.origin_batch_id ? batchDc.get(p.origin_batch_id) ?? null : null;
    }
    for (const l of lots) {
      allMaLos.add(l.ma_lo);
      const s = ensure(l.loai_csr, l.ma_lo);
      const { ma_lo: _maLo, ...lot } = l;
      void _maLo;
      s.lot = lot;
      s.txRows = txByLot.get(l.id) || [];
    }
    // Nhật ký đổi / chuyển ngăn kế hoạch (badge "Đã chuyển ngăn" khi mất mạng) — chỉ mã đã có trong gói.
    for (const part of chunkIds([...allMaLos])) {
      const { data: chRows, error: chErr } = await supabase
        .from("lot_prediction_ngan_changes")
        .select("ma_lo,kien,old_ngan_id,new_ngan_id,created_at")
        .eq("factory_id", factoryId)
        .in("ma_lo", part)
        .order("created_at", { ascending: false });
      if (chErr) throw new Error(chErr.message);
      for (const c of (chRows || []) as Array<KienLookupNganChange & { ma_lo: string }>) {
        const matchedKeys = keysByMaLo.get(c.ma_lo.trim().toLowerCase()) || [];
        for (const k of matchedKeys) {
          const src = sources[k];
          if (!src) continue;
          (src.nganChanges ||= []).push({ kien: c.kien, old_ngan_id: c.old_ngan_id, new_ngan_id: c.new_ngan_id, created_at: c.created_at });
        }
      }
    }

    for (const d of draftRows) {
      // Chỉ gắn nháp vào đúng (loai_csr, ma_lo) đã có trong gói — mã lạ đằng nào cũng ra "không tìm thấy".
      const key = makeOfflineSourceKey(d.loai_csr, d.ma_lo);
      const target = sources[key];
      if (!target) continue;
      const { ma_lo: _maLo, ...draft } = d;
      void _maLo;
      target.drafts.push(draft);
    }

    // Ngăn: cả ngăn đang hoạt động lẫn ngăn mà lô/dự đoán đang trỏ tới (có thể đã đổi trạng thái).
    const nganInfo: KienLookupContext["nganInfo"] = {};
    for (const n of ngans) nganInfo[n.id] = { ma_ngan: n.ma_ngan, ten_ngan: n.ten_ngan, ghi_chu: n.ghi_chu ?? null };
    const extraNganIds = new Set<string>();
    for (const s of Object.values(sources)) {
      const allocIds: (string | null | undefined)[] = [];
      if (s.predicted?.kien_allocations) {
        for (const list of Object.values(s.predicted.kien_allocations)) {
          if (Array.isArray(list)) for (const e of list) allocIds.push(e.ngan_id);
        }
      }
      for (const id of [
        s.lot?.ngan_id,
        s.predicted?.kien_a_ngan_id,
        s.predicted?.kien_b_ngan_id,
        s.predicted?.kien_c_ngan_id,
        s.predicted?.kien_d_ngan_id,
        ...allocIds,
        ...s.txRows.map((t) => t.ngan_id),
        ...(s.nganChanges || []).map((c) => c.old_ngan_id),
      ]) {
        if (id && !nganInfo[id]) extraNganIds.add(id);
      }
    }
    for (const part of chunkIds([...extraNganIds])) {
      const { data } = await supabase.from("ngans").select("id,ma_ngan,ten_ngan,ghi_chu").eq("factory_id", factoryId).in("id", part);
      for (const n of data || []) nganInfo[n.id] = { ma_ngan: n.ma_ngan, ten_ngan: n.ten_ngan, ghi_chu: n.ghi_chu ?? null };
    }
    const allKnownNganIds = Object.keys(nganInfo);
    const [tankNguonRes, tankBalances, { data: suffixRows }] = await Promise.all([
      allKnownNganIds.length > 0
        ? supabase.from("latex_tanks").select("ngan_id,nguon_goc").eq("factory_id", factoryId).in("ngan_id", allKnownNganIds)
        : Promise.resolve({ data: [] as Array<{ ngan_id: string; nguon_goc: string | null }> }),
      loadLatexTankBalancesServer(factoryId, allKnownNganIds),
      supabase.from("suffixes").select("code,nguon,name").eq("factory_id", factoryId),
    ]);
    for (const t of tankNguonRes.data || []) {
      if (nganInfo[t.ngan_id]) nganInfo[t.ngan_id].tank_nguon_goc = t.nguon_goc ?? null;
    }

    const [nameMap, suggestedChiThi, namesToday, namesYesterday, { data: lockRows }] = await Promise.all([
      resolveProfileNames(draftRows.map((d) => d.created_by || "")),
      loadSuggestedChiThiForNewLot(factoryId),
      resolveShiftNamesAt(factoryId, today),
      resolveShiftNamesAt(factoryId, yesterday),
      supabase
        .from("product_shift_locks")
        .select("ngay_sx, ca")
        .eq("factory_id", factoryId)
        .eq("is_active", true)
        .gte("ngay_sx", shiftIsoDate(today, -3)),
    ]);

    const csrSet = new Set<string>();
    for (const s of Object.values(sources)) {
      if (s.lot?.loai_csr) csrSet.add(s.lot.loai_csr);
      if (s.predicted?.loai_csr) csrSet.add(s.predicted.loai_csr);
    }
    const grade = await loadGradeConfigServer(factoryId);

    const lotNap: Record<string, LotNapState> = {};
    for (const l of lots) {
      const sent = lotNapByKien((txByLot.get(l.id) || []) as Parameters<typeof lotNapByKien>[0]);
      if (Object.keys(sent).length > 0) lotNap[makeOfflineSourceKey(l.loai_csr, l.ma_lo)] = { sent, drafts: {} };
    }
    for (const d of draftRows) {
      const code = String(d.nap || "").trim();
      const key = makeOfflineSourceKey(d.loai_csr, d.ma_lo);
      if (!code || !sources[key]) continue;
      const st = (lotNap[key] ||= { sent: {}, drafts: {} });
      st.drafts[String(d.kien).toLowerCase() as keyof NapMap] = code;
    }

    return {
      success: true,
      pack: {
        generatedAt: new Date().toISOString(),
        sources,
        ctx: {
          nganInfo,
          profileNames: Object.fromEntries(nameMap),
          suggestedChiThi,
          grade,
          tankBalances,
          suffixes: (suffixRows || []) as LotSuffixRow[],
        },
        ngans,
        shiftNames: { [today]: namesToday, [yesterday]: namesYesterday },
        lockedShifts: (lockRows || []).map((r) => `${r.ngay_sx}|${r.ca}`),
        csrOptions: [...csrSet].sort(),
        packaging: await loadPackagingConfigServer(factoryId),
        grade,
        palletComponents: await loadPalletComponentsServer(factoryId),
        lotNap,
      },
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Không tải được dữ liệu quét khi mất mạng.",
    };
  }
}
