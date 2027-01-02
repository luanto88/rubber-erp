// Logic tra cứu 1 kiện cho màn quét QR xác nhận sản xuất — hàm THUẦN, dùng chung cho:
//   - server: resolveKienForConfirm (confirm/actions.ts) gom dữ liệu từ DB rồi gọi computeKienLookup;
//   - client: khi mất mạng, dựng lại từ gói tải sẵn (loadConfirmOfflinePack) + hàng đợi trên máy.
// KHÔNG import gì chạy server (supabase-admin, fs...) — file này bị bundle cho trình duyệt.

import type { KienLetter } from "@/lib/product-label";
import { banhToKg, dayChuyenForCsr, dayChuyenOfLot, getLoaiBanhConfig } from "@/lib/product-lot-config";
import type { GradeConfig } from "@/lib/product-grade";
import { resolveAutoOriginCode, type LotSuffixRow } from "@/lib/lot-source";
import {
  computeLatexTankScanConstraint,
  isLatexDayChuyen,
  pickActiveTankForKienScan,
  type KienAllocationsMap,
  type LatexTankBalance,
  type LatexTankScanConstraint,
} from "@/lib/product-prediction-3tier";
import {
  isActionableConfirmStatus,
  makeOfflineSourceKey,
  pickCsrCandidate,
  type AmbiguousCsrCandidate,
  type DisambiguationStatus,
} from "@/lib/confirm-csr-disambiguation";
export { isActionableConfirmStatus, makeOfflineSourceKey, type AmbiguousCsrCandidate };

// "partial_kien": kiện đã có MỘT PHẦN bành (do top-up dở dang trước đó, tính CẢ committed lẫn nháp
// chưa gửi của bất kỳ ai) — vẫn cho quét lại, nhưng số bành tối đa cho phép nhập = maxPerKien -
// (existingBanh + pendingDraftBanh) (mục 5 rule 06-module-production.md).
// "drafted_full": kiện đã đủ maxPerKien nhưng phần lớn/toàn bộ là NHÁP CHƯA GỬI (chưa thật sự sản
// xuất) — khác "produced" (đã gửi thật) để tránh thông báo sai là "đã sản xuất".
// "offline_unknown": CHỈ client dựng khi mất mạng mà mã không có trong gói tải sẵn — server không
// bao giờ trả giá trị này. Người dùng tự chọn CSR/bành/ngăn, server kiểm lại khi đồng bộ.
export type ConfirmKienStatus = DisambiguationStatus;

export type ConfirmKienLookup = {
  status: ConfirmKienStatus;
  maLo: string;
  kien: KienLetter;
  isNewLot: boolean;
  lotId: string | null;
  loaiCsr: string | null;
  loaiBanh: number | null;
  dayChuyen: string | null;
  boc: string | null;
  tham: string | null;
  pallet: string[] | null;
  chiThi: string | null;
  ghiChu: string | null;
  nganId: string | null;
  nganMa: string | null;
  nganTen: string | null;
  maxPerKien: number | null;
  kienWeightKg: number | null;
  // Số bành kiện này ĐÃ GỬI THẬT (committed, lot_transactions) — KHÔNG gồm nháp chưa gửi (xem
  // pendingDraftBanh). remainingBanh đã trừ luôn cả nháp chưa gửi.
  existingBanh: number;
  remainingBanh: number | null;
  // Số bành đang nằm trong nháp CHƯA GỬI của đúng kiện này — tính từ TẤT CẢ người dùng trong nhà
  // máy, để ca sau biết chính xác ca trước đã "giữ chỗ" bao nhiêu dù chưa Gửi.
  pendingDraftBanh: number;
  pendingDraftBy: string[];
  // Bọc/Pallet "gần nhất" của ĐÚNG kiện đang xác nhận (không phải toàn lô) — ưu tiên nháp chưa gửi
  // mới nhất nếu có, else dữ liệu đã gửi gần nhất. Các lần nhập tiếp theo của CÙNG 1 kiện được phép
  // khác Ca SX/Số chỉ thị/Ngày SX, nhưng BẮT BUỘC cùng Bọc/Pallet với lần nhập trước của kiện đó.
  existingKienBoc: string | null;
  existingKienPallet: string[] | null;
  // Thuộc tính đã ghi nhận của lô (từ lots hoặc nháp trước đó) — trong cùng 1 lô, tất cả các kiện
  // bắt buộc cùng Chủng loại, Loại bọc và Loại bành.
  existingLotCsr: string | null;
  existingLotBanh: number | null;
  existingLotBoc: string | null;
  // Ngăn KẾ HOẠCH của đúng kiện này (lot_prediction_lots.kien_X_ngan_id) — chỉ có khi lô có dự đoán.
  predictionNganId?: string | null;
  /** Đợt 2: kiện vừa được chuyển sang ngăn kế hoạch hiện tại từ ngăn này (badge "Đã chuyển ngăn"). */
  transferredFromNganMa?: string | null;
  /** Mã nguồn gốc tự suy diễn từ hồ/ngăn hoặc hậu tố mã lô (chỉ đọc trên màn quét). */
  autoOriginCode?: string;
  /** Ràng buộc quy khô 100% hồ & điều kiện bật nút Tách hồ cho dây chuyền Mủ nước. */
  latexConstraint?: LatexTankScanConstraint | null;
  /** true khi hồ phân bổ trong kien_allocations đã đạt dự kiến nhưng kiện vẫn còn thiếu bành ⇒ cần chọn hồ tiếp theo. */
  needsManualNextTank?: boolean;
  /** Khi QR cũ không có tham số &csr= và cùng mã lô tồn tại ≥ 2 chủng loại còn thao tác được ⇒ người dùng chọn CSR. */
  ambiguousCandidates?: AmbiguousCsrCandidate[];
};

export type KienLookupLot = {
  id: string;
  loai_csr: string | null;
  loai_banh: number | null;
  day_chuyen: string | null;
  boc: string | null;
  tham: string | null;
  pallet: string[] | null;
  chi_thi: string | null;
  ghi_chu: string | null;
  ngan_id: string | null;
};

export type KienLookupPredicted = {
  loai_csr: string;
  loai_banh: number | null;
  boc: string | null;
  tham: string | null;
  kien_a_ngan_id: string | null;
  kien_b_ngan_id: string | null;
  kien_c_ngan_id: string | null;
  kien_d_ngan_id: string | null;
  kien_allocations?: KienAllocationsMap | null;
  max_per_kien?: number | null;
};

export type KienLookupTx = {
  kien_a: number;
  kien_b: number;
  kien_c: number;
  kien_d: number;
  boc: string | null;
  pallet: string[] | null;
  created_at: string | null;
  /** Ngăn của giao dịch (đợt 2 — kiện đã sản xuất hiện đúng ngăn của chính nó). Gói cũ không có. */
  ngan_id?: string | null;
};

/** Nhật ký đổi / chuyển ngăn kế hoạch của lô (lot_prediction_ngan_changes), mới nhất trước. */
export type KienLookupNganChange = {
  kien: string;
  old_ngan_id: string | null;
  new_ngan_id: string;
  created_at: string | null;
};

export type KienLookupDraft = {
  tham?: string | null;
  id: string;
  kien: string;
  so_banh: number;
  boc: string | null;
  pallet: string[] | null;
  created_by: string | null;
  loai_csr: string | null;
  loai_banh: number | null;
  ngan_id?: string | null;
  created_at: string | null;
};

/** Toàn bộ dữ liệu của 1 mã lô cần để tra mọi kiện của lô đó. */
export type KienLookupSource = {
  lot: KienLookupLot | null;
  predicted: KienLookupPredicted | null;
  /** day_chuyen của batch dự đoán gốc (chỉ dùng khi lô thật chưa có day_chuyen). */
  batchDayChuyen: string | null;
  /** Giao dịch thật của lô, sắp created_at tăng dần. */
  txRows: KienLookupTx[];
  /** Nháp CHƯA gửi của cả lô (mọi kiện, mọi người), sắp created_at tăng dần. */
  drafts: KienLookupDraft[];
  /** Nhật ký đổi ngăn kế hoạch (mới nhất trước). Gói cũ không có. */
  nganChanges?: KienLookupNganChange[];
};

export type KienLookupContext = {
  nganInfo: Record<
    string,
    { ma_ngan: string | null; ten_ngan: string | null; ghi_chu?: string | null; tank_nguon_goc?: string | null }
  >;
  profileNames: Record<string, string>;
  suggestedChiThi: string;
  /** Quy cách chủng loại / loại bành của nhà máy (product_grade_types); thiếu ⇒ quy tắc cũ. */
  grade?: GradeConfig | null;
  /** Quy khô & tiến độ thực tế theo ngan_id cho hồ Mủ nước (để chặn 100% QK hồ & bật Tách hồ). */
  tankBalances?: Record<string, LatexTankBalance>;
  /** Danh mục hậu tố lô của nhà máy (để tự suy diễn Mã nguồn gốc). */
  suffixes?: LotSuffixRow[];
};

const KIEN_LOWER: Record<KienLetter, "a" | "b" | "c" | "d"> = { A: "a", B: "b", C: "c", D: "d" };

export function notFoundLookup(maLo: string, kien: KienLetter): ConfirmKienLookup {
  return {
    status: "not_found",
    maLo,
    kien,
    isNewLot: false,
    lotId: null,
    loaiCsr: null,
    loaiBanh: null,
    dayChuyen: null,
    boc: null,
    tham: null,
    pallet: null,
    chiThi: null,
    ghiChu: null,
    nganId: null,
    nganMa: null,
    nganTen: null,
    maxPerKien: null,
    kienWeightKg: null,
    existingBanh: 0,
    remainingBanh: null,
    pendingDraftBanh: 0,
    pendingDraftBy: [],
    existingKienBoc: null,
    existingKienPallet: null,
    existingLotCsr: null,
    existingLotBanh: null,
    existingLotBoc: null,
  };
}

function kienWeight(config: { max_per_kien: number; loai_banh: number }) {
  return banhToKg(config.max_per_kien, config.loai_banh);
}

export function computeKienLookup(
  src: KienLookupSource | null | undefined,
  maLoRaw: string,
  kien: KienLetter,
  ctx: KienLookupContext,
): ConfirmKienLookup {
  const r = lookupKien(src, maLoRaw, kien, ctx);
  // Thảm chọn theo từng kiện, đây chỉ là gợi ý: cùng kiện → kiện vừa quét gần nhất của lô → lô → dự đoán
  const drafts = (src?.drafts ?? []).filter((d) => d.tham);
  return { ...r, tham: (drafts.findLast((d) => d.kien === kien) ?? drafts.at(-1))?.tham ?? r.tham };
}

function lookupKien(
  src: KienLookupSource | null | undefined,
  maLoRaw: string,
  kien: KienLetter,
  ctx: KienLookupContext,
): ConfirmKienLookup {
  const maLo = maLoRaw.trim();
  if (!src || !maLo) return notFoundLookup(maLo, kien);
  const { lot, predicted, txRows, drafts } = src;
  const kienKey = KIEN_LOWER[kien];
  const kienField = `kien_${kienKey}` as "kien_a" | "kien_b" | "kien_c" | "kien_d";

  const ngan = (id: string | null) => {
    if (!id) return { nganMa: null as string | null, nganTen: null as string | null };
    const info = ctx.nganInfo[id];
    return { nganMa: info?.ma_ngan ?? null, nganTen: info?.ten_ngan ?? null };
  };

  const predictedNganId = predicted ? (predicted[`${kienField}_ngan_id` as keyof KienLookupPredicted] as string | null) : null;
  const kienAllocationsForLetter = predicted?.kien_allocations?.[kienKey] ?? null;
  const dayChuyenFromBatch = src.batchDayChuyen;
  // Kiện vừa chuyển sang ngăn kế hoạch hiện tại ⇒ ngăn cũ (để hiện badge, tem giấy cũ còn ghi ngăn cũ).
  const lastChange = (src.nganChanges || []).find((c) => c.kien === kien);
  const transferredFromNganMa =
    lastChange && predictedNganId && lastChange.new_ngan_id === predictedNganId && lastChange.old_ngan_id
      ? ctx.nganInfo[lastChange.old_ngan_id]?.ma_ngan ?? null
      : null;

  // Thuộc tính toàn lô: lô thật trước, thiếu thì lấy nháp SỚM NHẤT của lô (mọi kiện).
  let existingLotCsr: string | null = lot?.loai_csr ?? null;
  let existingLotBanh: number | null = lot?.loai_banh ? Number(lot.loai_banh) : null;
  let existingLotBoc: string | null = lot?.boc ?? null;
  if (!existingLotCsr || !existingLotBoc || !existingLotBanh) {
    const siblingDraft = drafts[0];
    if (siblingDraft) {
      if (!existingLotCsr) existingLotCsr = siblingDraft.loai_csr;
      if (!existingLotBanh) existingLotBanh = Number(siblingDraft.loai_banh);
      if (!existingLotBoc) existingLotBoc = siblingDraft.boc;
    }
  }

  // Nháp CHƯA GỬI của đúng kiện này, từ BẤT KỲ ai.
  const kienDrafts = drafts.filter((d) => d.kien === kien);
  const lastDraft = kienDrafts.length > 0 ? kienDrafts[kienDrafts.length - 1] : null;
  const creatorIds = [...new Set(kienDrafts.map((d) => d.created_by).filter((v): v is string => !!v))];
  const pendingAgg = {
    totalBanh: kienDrafts.reduce((sum, d) => sum + Number(d.so_banh || 0), 0),
    lastBoc: lastDraft?.boc ?? null,
    lastPallet: lastDraft?.pallet ?? null,
    byNames: creatorIds.map((id) => ctx.profileNames[id] || "—"),
  };

  // Tổng bành đã gửi + nháp theo từng ngăn/hồ trên ĐÚNG kiện này (hỗ trợ kiện chia bành Mủ nước).
  const claimedBanhByNganOnKien: Record<string, number> = {};
  for (const row of txRows) {
    const v = Number(row[kienField] || 0);
    if (v > 0 && row.ngan_id) {
      claimedBanhByNganOnKien[row.ngan_id] = (claimedBanhByNganOnKien[row.ngan_id] || 0) + v;
    }
  }
  for (const d of kienDrafts) {
    const v = Number(d.so_banh || 0);
    if (v > 0 && d.ngan_id) {
      claimedBanhByNganOnKien[d.ngan_id] = (claimedBanhByNganOnKien[d.ngan_id] || 0) + v;
    }
  }

  const resolveOriginForNgan = (nid: string | null, existingLotNote?: string | null) => {
    if (existingLotNote != null && existingLotNote.trim() !== "") return existingLotNote.trim();
    const meta = nid ? ctx.nganInfo[nid] : undefined;
    return resolveAutoOriginCode({
      nganGhiChu: meta?.ghi_chu ?? null,
      tankNguonGoc: meta?.tank_nguon_goc ?? null,
      maLo,
      suffixes: ctx.suffixes,
    });
  };

  if (lot) {
    const effectiveDayChuyen = lot.day_chuyen ?? dayChuyenFromBatch ?? (lot.loai_csr ? dayChuyenOfLot({ ma_lo: maLo, loai_csr: lot.loai_csr }, ctx.grade) : null);
    const existingBanh = txRows.reduce((sum, row) => sum + Number(row[kienField] || 0), 0);
    const lastKienTx = [...txRows].reverse().find((row) => Number(row[kienField] || 0) > 0) || null;
    const existingKienBoc = pendingAgg.lastBoc ?? lastKienTx?.boc ?? null;
    const existingKienPallet = pendingAgg.lastPallet ?? lastKienTx?.pallet ?? null;

    const config = lot.loai_csr ? getLoaiBanhConfig(lot.loai_csr, Number(lot.loai_banh) || undefined, ctx.grade) : null;
    const maxPerKien = config?.max_per_kien ?? 36;
    const totalClaimed = existingBanh + pendingAgg.totalBanh;
    const kienRemainingBanh = Math.max(0, maxPerKien - totalClaimed);

    const fallbackNganForPartial = predictedNganId || lot.ngan_id || null;
    const activePick = isLatexDayChuyen(effectiveDayChuyen)
      ? pickActiveTankForKienScan({
          fallbackNganId: fallbackNganForPartial,
          kienAllocations: kienAllocationsForLetter,
          claimedBanhByNganOnKien,
          tankBalances: ctx.tankBalances || {},
          loaiBanh: Number(lot.loai_banh || config?.loai_banh || 35),
          kienRemainingBanh,
        })
      : { tankId: fallbackNganForPartial, needsManualNextTank: false };
    const nganIdForPartial = activePick.tankId;

    const latexConstraint =
      kienRemainingBanh > 0
        ? computeLatexTankScanConstraint({
            dayChuyen: effectiveDayChuyen,
            loaiBanh: Number(lot.loai_banh || config?.loai_banh || 35),
            maxPerKien,
            kienRemainingBanh,
            tankId: nganIdForPartial,
            tankBalance: nganIdForPartial ? ctx.tankBalances?.[nganIdForPartial] ?? null : null,
            kienAllocations: kienAllocationsForLetter,
            claimedBanhOnTankForKien: nganIdForPartial ? claimedBanhByNganOnKien[nganIdForPartial] || 0 : 0,
            claimedBanhByNganOnKien,
          })
        : null;

    const common = {
      maLo,
      kien,
      isNewLot: false,
      lotId: lot.id,
      loaiCsr: lot.loai_csr,
      loaiBanh: lot.loai_banh,
      tham: lot.tham,
      chiThi: lot.chi_thi,
      ghiChu: lot.ghi_chu,
      autoOriginCode: lot.ghi_chu?.trim() || "",
      maxPerKien: config?.max_per_kien ?? null,
      kienWeightKg: config ? kienWeight(config) : null,
      existingBanh,
      pendingDraftBanh: pendingAgg.totalBanh,
      pendingDraftBy: pendingAgg.byNames,
      existingKienBoc,
      existingKienPallet,
      existingLotCsr,
      existingLotBanh,
      existingLotBoc,
    };

    if (existingBanh >= maxPerKien) {
      // P4: ngăn của CHÍNH kiện (giao dịch gần nhất có bành), không phải lots.ngan_id (= ngăn kiện khác).
      const producedNganId = lastKienTx?.ngan_id ?? lot.ngan_id;
      return {
        ...common,
        status: "produced",
        dayChuyen: lot.day_chuyen,
        boc: lot.boc,
        pallet: lot.pallet,
        nganId: producedNganId,
        ...ngan(producedNganId),
        remainingBanh: 0,
      };
    }

    // Đủ maxPerKien nếu tính cả nháp chưa gửi (nhưng chưa thật sự sản xuất).
    if (totalClaimed >= maxPerKien) {
      return {
        ...common,
        status: "drafted_full",
        dayChuyen: effectiveDayChuyen,
        boc: existingKienBoc ?? lot.boc,
        pallet: existingKienPallet ?? lot.pallet,
        nganId: nganIdForPartial,
        ...ngan(nganIdForPartial),
        remainingBanh: 0,
      };
    }

    const isPartialKien = totalClaimed > 0;
    return {
      ...common,
      status: isPartialKien ? "partial_kien" : "partial",
      dayChuyen: effectiveDayChuyen,
      // Kiện đã có một phần hoặc lô đã có bọc chuẩn: ưu tiên existingLotBoc để toàn lô đồng nhất
      boc: existingLotBoc ?? (isPartialKien ? existingKienBoc ?? lot.boc : lot.boc),
      pallet: isPartialKien ? existingKienPallet ?? lot.pallet : lot.pallet,
      nganId: nganIdForPartial,
      ...ngan(nganIdForPartial),
      remainingBanh: kienRemainingBanh,
      predictionNganId: predictedNganId,
      transferredFromNganMa: nganIdForPartial === predictedNganId ? transferredFromNganMa : null,
      latexConstraint,
      needsManualNextTank: activePick.needsManualNextTank,
    };
  }

  if (predicted) {
    const config = getLoaiBanhConfig(predicted.loai_csr, Number(predicted.loai_banh) || undefined, ctx.grade);
    const effectiveDayChuyen = dayChuyenFromBatch ?? dayChuyenOfLot({ ma_lo: maLo, loai_csr: predicted.loai_csr }, ctx.grade);
    const totalClaimed = pendingAgg.totalBanh; // lô chưa tồn tại nên committed = 0
    const kienRemainingBanh = Math.max(0, config.max_per_kien - totalClaimed);

    const activePick = isLatexDayChuyen(effectiveDayChuyen)
      ? pickActiveTankForKienScan({
          fallbackNganId: predictedNganId,
          kienAllocations: kienAllocationsForLetter,
          claimedBanhByNganOnKien,
          tankBalances: ctx.tankBalances || {},
          loaiBanh: Number(predicted.loai_banh || config.loai_banh || 35),
          kienRemainingBanh,
        })
      : { tankId: predictedNganId, needsManualNextTank: false };
    const activeNganId = activePick.tankId;

    const latexConstraint =
      kienRemainingBanh > 0
        ? computeLatexTankScanConstraint({
            dayChuyen: effectiveDayChuyen,
            loaiBanh: Number(predicted.loai_banh || config.loai_banh || 35),
            maxPerKien: config.max_per_kien,
            kienRemainingBanh,
            tankId: activeNganId,
            tankBalance: activeNganId ? ctx.tankBalances?.[activeNganId] ?? null : null,
            kienAllocations: kienAllocationsForLetter,
            claimedBanhOnTankForKien: activeNganId ? claimedBanhByNganOnKien[activeNganId] || 0 : 0,
            claimedBanhByNganOnKien,
          })
        : null;

    const autoOriginCode = resolveOriginForNgan(activeNganId ?? predictedNganId);
    const base = {
      maLo,
      kien,
      isNewLot: true,
      lotId: null,
      loaiCsr: predicted.loai_csr,
      loaiBanh: predicted.loai_banh,
      dayChuyen: effectiveDayChuyen,
      boc: existingLotBoc ?? pendingAgg.lastBoc ?? predicted.boc,
      tham: predicted.tham,
      pallet: pendingAgg.lastPallet,
      chiThi: ctx.suggestedChiThi,
      ghiChu: autoOriginCode || null,
      autoOriginCode,
      nganId: activeNganId,
      ...ngan(activeNganId),
      maxPerKien: config.max_per_kien,
      kienWeightKg: kienWeight(config),
      existingBanh: 0,
      pendingDraftBanh: pendingAgg.totalBanh,
      pendingDraftBy: pendingAgg.byNames,
      existingKienBoc: pendingAgg.lastBoc,
      existingKienPallet: pendingAgg.lastPallet,
      existingLotCsr,
      existingLotBanh,
      existingLotBoc,
    };
    if (totalClaimed >= config.max_per_kien) {
      return { ...base, status: "drafted_full", remainingBanh: 0 };
    }
    return {
      ...base,
      // Đã có nháp chưa gửi cho kiện này ⇒ "partial_kien" để bắt buộc đồng nhất Bọc/Pallet với nháp đó.
      status: totalClaimed > 0 ? "partial_kien" : "predicted",
      remainingBanh: kienRemainingBanh,
      predictionNganId: predictedNganId,
      transferredFromNganMa: activeNganId === predictedNganId ? transferredFromNganMa : null,
      latexConstraint,
      needsManualNextTank: activePick.needsManualNextTank,
    };
  }

  return notFoundLookup(maLo, kien);
}

/** Đã chuyển sang product-lot-config.ts (dùng chung); giữ re-export cho nơi đang import. */
export { dayChuyenForCsr };

/** Lookup tạm cho mã KHÔNG có trong gói tải sẵn khi mất mạng — người dùng tự chọn CSR/bành/ngăn. */
export function offlineUnknownLookup(
  maLo: string,
  kien: KienLetter,
  loaiCsr: string,
  loaiBanh: number,
  grade?: GradeConfig | null,
): ConfirmKienLookup {
  const config = getLoaiBanhConfig(loaiCsr, loaiBanh, grade);
  return {
    ...notFoundLookup(maLo.trim(), kien),
    status: "offline_unknown",
    isNewLot: true,
    loaiCsr,
    loaiBanh: config.loai_banh,
    dayChuyen: dayChuyenForCsr(loaiCsr, grade),
    maxPerKien: config.max_per_kien,
    kienWeightKg: kienWeight(config),
    remainingBanh: config.max_per_kien,
  };
}

export function pickLookupAmongCsrCandidates(
  maLo: string,
  kien: KienLetter,
  candidates: ConfirmKienLookup[],
): ConfirmKienLookup {
  return pickCsrCandidate(
    candidates,
    () => notFoundLookup(maLo, kien),
    (ambiguousCandidates) => ({
      ...notFoundLookup(maLo, kien),
      status: "ambiguous",
      ambiguousCandidates,
    }),
  );
}
