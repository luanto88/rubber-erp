"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRightLeft, FileText, History, Lock, Printer, ScanLine, Trash2, Unlock } from "lucide-react";
import {
  forceRefreshAuthSession,
  getActiveFactoryId,
  getFreshAuthSession,
  hasPermission,
  hydrateActiveSession,
  signOutEverywhere,
  type SessionUser,
} from "@/lib/auth";
import { PageHeaderBanner } from "@/app/dashboard/_components/page-header-banner";
import { FilterBar } from "@/app/dashboard/_components/filter-bar";
import { moduleThemeClass } from "@/app/dashboard/_components/doc-ui/module-theme";
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs";
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge";
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state";
import { ExpandableRow, ExpandHeaderCell } from "@/app/dashboard/_components/doc-ui/expandable-row";
import { IconAction, IconActionGroup } from "@/app/dashboard/_components/doc-ui/icon-action";
import { TransferPanel } from "@/app/dashboard/product/predict/_components/transfer-panel";
import { supabase } from "@/lib/supabase";
import { storageUnitLabel } from "@/lib/storage-status";
import { ModalShell } from "@/app/dashboard/_components/modal-shell";
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper";
import { FilterMultiSelect } from "@/app/dashboard/_components/filter-multi-select";
import {
  getLoaiBanhOptions,
  getLoaiCSRByDayChuyen,
  getBocsForLoaiCSR,
} from "@/lib/product-lot-config";
import { DEFAULT_PACKAGING, defaultTham, resolveThamOptions, type PackagingConfig } from "@/lib/product-packaging";
import { loadPackagingConfig } from "@/lib/product-packaging-client";
import { resolveFactoryPrefix, type GradeConfig } from "@/lib/product-grade";
import { loadGradeConfig } from "@/lib/product-grade-client";
import {
  downloadProductLabelPdf,
  downloadProductLabelSmallQrPdf,
  type ProductLabelItem,
} from "@/lib/product-label-pdf";
import { KIEN_LETTERS, type KienLetter } from "@/lib/product-label";
import { countPendingCarryOpenKien } from "@/app/dashboard/product/predict/lot-prediction-utils";
import {
  loadPredictAvailableNgans,
  previewLotPrediction,
  findPendingCarryLot,
  createLotPredictionBatchMulti,
  loadPredictionBatches,
  loadPredictionLotsForBatch,
  loadPredictionLotsForPrint,
  loadNganCumulativeBaselines,
  loadNgansByIdsRaw,
  updatePredictionLot,
  cancelPredictionLot,
  deletePredictionBatch,
  loadClosedNgans,
  reopenNganPrediction,
  suggestNextLotNum,
  checkLotNumTaken,
  updateBatchPdfUrl,
  type PredictAvailableNgan,
  type PredictionBatchRow,
  type PredictionLotRow,
  type PendingCarryLot,
  type ClosedNgan,
  type PredictionBatchFilter,
} from "@/app/dashboard/product/predict/actions";

const AUTH_EXPIRED_RE = /Phiên đăng nhập (đã hết hạn|không hợp lệ)/i;

async function tok(): Promise<string | null> {
  return (await getFreshAuthSession())?.access_token ?? null;
}

async function withFreshTok<T>(fn: (t: string | null) => Promise<T>): Promise<T> {
  const first = await tok();
  try {
    return await fn(first);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!AUTH_EXPIRED_RE.test(msg)) throw err;
    const refreshed = await forceRefreshAuthSession();
    if (!refreshed?.access_token) {
      throw new Error("Phiên đăng nhập đã hết hạn hoặc bị đăng xuất ở tab khác. Vui lòng đăng nhập lại.");
    }
    return await fn(refreshed.access_token);
  }
}

async function reloginPredict() {
  await signOutEverywhere().catch(() => undefined);
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.assign(`/login?next=${next}`);
}

function fmtDateTime(iso: string) {
  return new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
}

const HISTORY_PAGE = 50;

const KIEN_COLS: {
  key: "kien_a_ngan_id" | "kien_b_ngan_id" | "kien_c_ngan_id" | "kien_d_ngan_id";
  // Cột batch attribution tương ứng — xem PredictionLotRow.kien_X_batch_id trong actions.ts.
  batchKey: "kien_a_batch_id" | "kien_b_batch_id" | "kien_c_batch_id" | "kien_d_batch_id";
  letter: KienLetter;
}[] = [
  { key: "kien_a_ngan_id", batchKey: "kien_a_batch_id", letter: "A" },
  { key: "kien_b_ngan_id", batchKey: "kien_b_batch_id", letter: "B" },
  { key: "kien_c_ngan_id", batchKey: "kien_c_batch_id", letter: "C" },
  { key: "kien_d_ngan_id", batchKey: "kien_d_batch_id", letter: "D" },
];

type SuffixOption = { code: string; name: string };

// Giá trị sentinel của option "-- Chọn hậu tố --" (không trùng được mã hậu tố thật nào).
const SUFFIX_UNSET = "__unset__";

function normalizeDayChuyenFromLoaiNl(loaiNl: string) {
  return (loaiNl || "").toLowerCase().includes("nước") || (loaiNl || "").toLowerCase().includes("nuoc")
    ? "Mủ nước"
    : "Mủ tạp";
}

function currentYear2() {
  return new Date().getFullYear().toString().slice(-2);
}

// Mục tiêu mặc định nhắm 100-105% (nghiệp vụ chốt) — dùng 102% làm điểm giữa. Chỉ áp dụng khi
// chọn đúng 1 ngăn (xem canCreate/preview effect); chọn nhiều ngăn vẫn auto-max 110%/ngăn như cũ.
const TARGET_FILL_RATIO = 1.02;

export default function ProductPredictPage() {
  const [loading, setLoading] = useState(true);
  const [factoryId, setFactoryId] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<SessionUser | null>(null);
  const [factoryPrefix, setFactoryPrefix] = useState<"CSR" | "SVR">("CSR");

  const [tab, setTab] = useState<"create" | "transfer" | "history">("create");
  const [ngans, setNgans] = useState<PredictAvailableNgan[]>([]);
  // Thứ tự trong mảng = thứ tự người dùng bấm chọn (FilterMultiSelect luôn append vào cuối)
  const [selectedNganIds, setSelectedNganIds] = useState<string[]>([]);
  // Dây chuyền chọn TRƯỚC; danh sách ngăn / hồ lọc theo dây chuyền (thay việc đoán theo ngăn đầu tiên)
  const [lineFilter, setLineFilter] = useState<"Mủ tạp" | "Mủ nước">("Mủ tạp");
  const [loaiCsr, setLoaiCsr] = useState("");
  const [loaiBanh, setLoaiBanh] = useState(35);
  const [boc, setBoc] = useState("");
  // Thảm bắt buộc, dropdown cứng Cũ/Mới (mặc định Cũ) — cùng bộ giá trị module Thành phẩm dùng.
  const [packaging, setPackaging] = useState<PackagingConfig>(DEFAULT_PACKAGING);
  const [grade, setGrade] = useState<GradeConfig | null>(null);
  const THAM_OPTIONS = useMemo(() => resolveThamOptions(packaging), [packaging]);
  const [tham, setTham] = useState<string>(() => defaultTham(DEFAULT_PACKAGING));
  // null = CHƯA chọn hậu tố (bắt buộc chọn rõ ràng); "" = đã chọn "Trống (không hậu tố)".
  const [suffix, setSuffix] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [suffixOptions, setSuffixOptions] = useState<SuffixOption[]>([]);
  const [requestedLotCount, setRequestedLotCount] = useState<number | "">("");
  // Số kiện lẻ (0-3) của lô "đuôi" — chỉ có ý nghĩa/hiển thị khi chọn đúng 1 ngăn; multi-ngăn
  // luôn giữ "" (null khi gửi server → RPC tự auto-max như hành vi cũ).
  const [trailingKienCount, setTrailingKienCount] = useState<number | "">("");
  // Checkbox "đánh dấu ngăn đã dự kiến xong" — mặc định tick theo yêu cầu nghiệp vụ; KHÔNG tick sẵn cho
  // ngăn vừa được "Mở lại" (P9 — trước đây ngăn vừa mở lại bị đóng ngay ở lần tạo kế tiếp).
  const [closesNganChecked, setClosesNganChecked] = useState(true);
  const [reopenedNganIds, setReopenedNganIds] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<{ kienWeightKg: number; lotWeightKg: number; availableKg: number; suggestedLotCount: number } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [pendingCarry, setPendingCarry] = useState<PendingCarryLot | null>(null);
  const [carryResolution, setCarryResolution] = useState<"continue" | "skip" | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createdBatchIds, setCreatedBatchIds] = useState<string[] | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);
  // Cảnh báo phòng vệ khi in — nếu bất kỳ kiện nào tính ra > 110% dung lượng ngăn TẠI THỜI
  // ĐIỂM IN (có thể do ngăn bị sửa/đồng bộ lại sau khi đã dự đoán) — không chặn tải PDF, chỉ
  // cảnh báo rõ ràng. Xem .claude/rules/06-module-production.md mục "Cập nhật 2026-07-14".
  const [overflowWarning, setOverflowWarning] = useState<string | null>(null);
  // "Số lô bắt đầu" khi chọn "Bỏ qua, bắt đầu lô mới" (hoặc không có carry-over nào) — gợi ý tự
  // động, cho sửa tay, chặn khi trùng.
  const [overrideStartNum, setOverrideStartNum] = useState("");
  const [overrideStartNumSuggested, setOverrideStartNumSuggested] = useState<number | null>(null);
  const [overrideStartNumError, setOverrideStartNumError] = useState<string | null>(null);
  const [overrideStartNumChecking, setOverrideStartNumChecking] = useState(false);

  const [batches, setBatches] = useState<PredictionBatchRow[]>([]);
  const [batchesHasMore, setBatchesHasMore] = useState(false);
  const [batchesLoading, setBatchesLoading] = useState(false);
  const [batchesError, setBatchesError] = useState<string | null>(null);
  const [histFrom, setHistFrom] = useState("");
  const [histTo, setHistTo] = useState("");
  const [histNgans, setHistNgans] = useState<string[]>([]);
  const [histCsr, setHistCsr] = useState<string[]>([]);
  const [histKind, setHistKind] = useState<"all" | "du_doan" | "chuyen_ngan">("all");
  const [closedOpen, setClosedOpen] = useState(false);
  const [closedSearch, setClosedSearch] = useState("");
  const [closedFrom, setClosedFrom] = useState("");
  const [closedTo, setClosedTo] = useState("");
  const [closedLoaiNl, setClosedLoaiNl] = useState<string[]>([]);
  const [closedGhiChu, setClosedGhiChu] = useState<string[]>([]);
  const [closedNgans, setClosedNgans] = useState<ClosedNgan[]>([]);
  const [nganMaById, setNganMaById] = useState<Record<string, string>>({});
  const [reopeningId, setReopeningId] = useState<string | null>(null);
  const [expandedBatchId, setExpandedBatchId] = useState<string | null>(null);
  const [batchLots, setBatchLots] = useState<Record<string, PredictionLotRow[]>>({});
  const [editingLot, setEditingLot] = useState<PredictionLotRow | null>(null);
  const [editKienAssign, setEditKienAssign] = useState<Record<string, string>>({});
  // Danh sách ngăn hiển thị trong dropdown sửa — mở rộng thêm ngăn ĐANG được gán cho lô này
  // dù ngăn đó không còn nằm trong `ngans` (đã đóng dự kiến/hết dung lượng), để không hiển
  // thị sai thành "-- Chưa gán --" khi thực ra đã có ngăn.
  const [editNganOptions, setEditNganOptions] = useState<PredictAvailableNgan[]>([]);
  const [editError, setEditError] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [deleteConfirmBatch, setDeleteConfirmBatch] = useState<PredictionBatchRow | null>(null);
  const [deletingBatch, setDeletingBatch] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const ngansById = useMemo(() => new Map(ngans.map((n) => [n.id, n])), [ngans]);
  const nganMaOf = (id: string) =>
    nganMaById[id] || ngansById.get(id)?.ma_ngan || closedNgans.find((n) => n.id === id)?.ma_ngan || null;
  const selectedNgans = useMemo(
    () => selectedNganIds.map((id) => ngansById.get(id)).filter((n): n is PredictAvailableNgan => !!n),
    [selectedNganIds, ngansById],
  );
  // Thứ tự tiêu thụ thực tế: ngăn "Đang sản xuất" trước, sau đó theo đúng thứ tự đã bấm chọn
  // (Array.prototype.sort ổn định trong V8/Node — giữ nguyên thứ tự tương đối khi cùng ưu tiên)
  const orderedNganIds = useMemo(() => {
    return [...selectedNganIds].sort((a, b) => {
      const prioA = ngansById.get(a)?.trang_thai === "Đang sản xuất" ? 0 : 1;
      const prioB = ngansById.get(b)?.trang_thai === "Đang sản xuất" ? 0 : 1;
      return prioA - prioB;
    });
  }, [selectedNganIds, ngansById]);

  const nganLabels = useMemo(() => {
    const map: Record<string, string> = {};
    ngans.forEach((n) => {
      map[n.id] = `${n.ma_ngan} — ${n.ten_ngan} (${n.trang_thai} · còn ${Math.round(n.tong_kho)} kg)`;
    });
    return map;
  }, [ngans]);

  // day_chuyen dùng chung cho cả nhóm ngăn đã chọn — lấy theo ngăn đầu tiên (đã đảm bảo
  // cùng loại nguyên liệu ở bước chọn, vì UI không cho trộn Mủ tạp/Mủ nước — xem canCreate)
  const dayChuyen = lineFilter;
  const unitLabel = storageUnitLabel(lineFilter);
  const lineNgans = useMemo(
    () => ngans.filter((n) => normalizeDayChuyenFromLoaiNl(n.loai_nl) === lineFilter),
    [ngans, lineFilter],
  );
  const mixedDayChuyen = useMemo(
    () => new Set(selectedNgans.map((n) => normalizeDayChuyenFromLoaiNl(n.loai_nl))).size > 1,
    [selectedNgans],
  );
  const csrOptions = useMemo(
    () => getLoaiCSRByDayChuyen(dayChuyen, factoryPrefix, grade),
    [dayChuyen, factoryPrefix, grade],
  );
  const banhOptions = useMemo(() => (loaiCsr ? getLoaiBanhOptions(loaiCsr, grade) : []), [loaiCsr, grade]);
  const bocOptions = useMemo(
    () => (loaiCsr ? getBocsForLoaiCSR(dayChuyen, loaiCsr, packaging) : []),
    [dayChuyen, loaiCsr, packaging],
  );
  const canManage = hasPermission(currentUser, "product.predict_manage");
  const isAdmin = currentUser?.role === "admin";

  // Gợi ý mặc định "Loại CSR" (thường ra CSR10 cho ngăn Mủ tạp) ngay khi người dùng vừa chọn
  // ngăn đầu tiên (chuyển từ chưa chọn ngăn nào sang đã chọn) — chỉ set khi trường đang trống,
  // không ghi đè lựa chọn thủ công; không tự ép lại nếu sau đó người dùng chủ động xoá về rỗng
  // trong cùng phiên chọn ngăn (chỉ theo dõi đúng thời điểm CHUYỂN từ rỗng sang có chọn).
  const prevHasNganRef = useRef(false);
  useEffect(() => {
    const hasNgan = selectedNganIds.length > 0;
    const justSelected = hasNgan && !prevHasNganRef.current;
    prevHasNganRef.current = hasNgan;
    if (justSelected && !loaiCsr && csrOptions.length > 0) {
      const defaultCsr = csrOptions[0];
      setLoaiCsr(defaultCsr);
      setLoaiBanh(getLoaiBanhOptions(defaultCsr, grade)[0] || 35);
      // Hồ Mủ nước: gợi ý theo chủng loại dự kiến của hồ
      if (lineFilter === "Mủ nước" && selectedNganIds[0]) {
        void supabase
          .from("latex_tanks")
          .select("csr_du_kien")
          .eq("ngan_id", selectedNganIds[0])
          .maybeSingle()
          .then(({ data }) => {
            const c = (data as { csr_du_kien?: string | null } | null)?.csr_du_kien;
            if (c && csrOptions.includes(c)) {
              setLoaiCsr(c);
              setLoaiBanh(getLoaiBanhOptions(c, grade)[0] || 35);
            }
          });
      }
    }
    // Tự động nhận diện hậu tố mã lô theo nguồn gốc ngăn đầu tiên
    if (justSelected && suffix === null && selectedNgans[0]) {
      const firstNgan = selectedNgans[0];
      const nguon = (firstNgan.nguon_goc || "").toUpperCase();
      const ma = (firstNgan.ma_ngan || "").toUpperCase();
      const note = (firstNgan.ghi_chu || "").toUpperCase();
      const isThuMua = nguon === "M" || nguon === "TM" || ma.includes("-TM-") || ma.includes("-M-") || note === "TM";
      const isNongTruong = nguon === "NT" || ma.includes("-NT-");
      if (isThuMua && suffixOptions.some((s) => s.code === "m")) {
        setSuffix("m");
      } else if (isNongTruong && suffixOptions.some((s) => s.code === "cs")) {
        setSuffix("cs");
      } else if (suffixOptions.length > 0) {
        const matched = suffixOptions.find((s) => s.code.toLowerCase() === nguon.toLowerCase());
        if (matched) setSuffix(matched.code);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNganIds.length, csrOptions, selectedNgans, suffix, suffixOptions]);

  useEffect(() => {
    const bootstrap = async () => {
      const fid = await getActiveFactoryId();
      if (!fid) {
        setLoading(false);
        return;
      }
      const { user } = await hydrateActiveSession();
      if (!user || !hasPermission(user, "product.predict_view")) {
        setLoading(false);
        window.location.replace("/dashboard");
        return;
      }
      setFactoryId(fid);
      void loadPackagingConfig(fid).then(setPackaging);
      void loadGradeConfig(fid).then(setGrade);
      setCurrentUser(user);
      const { data: factory } = await supabase.from("factories").select("name, prefix").eq("id", fid).single();
      setFactoryPrefix(resolveFactoryPrefix(factory?.prefix, factory?.name));
      const { data: suffixRows } = await supabase
        .from("suffixes")
        .select("code,name")
        .eq("factory_id", fid)
        .order("code");
      const suffixList = (suffixRows as SuffixOption[]) || [];
      setSuffixOptions(suffixList);
      // Không tự chọn sẵn hậu tố — người dùng phải chọn rõ ràng (kể cả "Trống").
      setLoading(false);
    };
    void bootstrap();
  }, []);

  const loadNgans = useCallback(async (fid: string) => {
    try {
      const data = await withFreshTok((t) => loadPredictAvailableNgans(t, fid));
      setNgans(data);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Không tải được danh sách ngăn.");
    }
  }, []);

  const histFilter = useMemo<PredictionBatchFilter>(
    () => ({ from: histFrom || null, to: histTo || null, nganIds: histNgans, loaiCsr: histCsr, kind: histKind }),
    [histFrom, histTo, histNgans, histCsr, histKind],
  );

  const loadHistory = useCallback(
    async (fid: string, append = false) => {
      setBatchesLoading(true);
      setBatchesError(null);
      try {
        const offset = append ? batchesRef.current.length : 0;
        const res = await withFreshTok((t) => loadPredictionBatches(t, fid, { ...histFilter, offset, limit: HISTORY_PAGE }));
        setBatches((prev) => (append ? [...prev, ...res.rows] : res.rows));
        setBatchesHasMore(res.hasMore);
      } catch (err) {
        setBatchesError(err instanceof Error ? err.message : "Không tải được lịch sử dự đoán.");
      } finally {
        setBatchesLoading(false);
      }
    },
    [histFilter],
  );

  const loadClosed = useCallback(async (fid: string) => {
    try {
      setClosedNgans(await loadClosedNgans(await tok(), fid));
    } catch {
      setClosedNgans([]);
    }
  }, []);

  const batchesRef = useRef<PredictionBatchRow[]>([]);
  useEffect(() => {
    batchesRef.current = batches;
  }, [batches]);

  useEffect(() => {
    if (!factoryId) return;
    void loadNgans(factoryId);
    void loadClosed(factoryId);
  }, [factoryId, loadNgans, loadClosed]);

  useEffect(() => {
    if (!factoryId) return;
    void loadHistory(factoryId);
  }, [factoryId, loadHistory]);

  // Số kiện sẽ được RPC gán cho ngăn tiêu thụ đầu tiên nếu người dùng chọn "Tiếp tục lô dở
  // dang" — dùng cả trong preview effect (tính usedKg) lẫn banner hiển thị breakdown bên dưới.
  const continuationOpenKienCount = useMemo(
    () => (pendingCarry && carryResolution === "continue" ? countPendingCarryOpenKien(pendingCarry) : 0),
    [pendingCarry, carryResolution],
  );

  // Bước 2 → tính preview N_max (ước tính: tổng dung lượng khả dụng của TẤT CẢ ngăn đã
  // chọn / KL 1 lô — kết quả thật có thể lệch chút do làm tròn từng ranh giới ngăn, nhưng
  // đủ để tham khảo trước khi tạo dự đoán thật)
  useEffect(() => {
    if (!factoryId || selectedNgans.length === 0 || !loaiCsr || !loaiBanh) {
      setPreview(null);
      return;
    }
    let alive = true;
    setPreviewLoading(true);
    // Ngăn tiêu thụ ĐẦU TIÊN (theo đúng thứ tự orderedNganIds mà createLotPredictionBatchMulti
    // sẽ dùng) là ngăn duy nhất nhận continuation khi người dùng chọn "Tiếp tục lô dở dang" —
    // cộng đúng KL đó vào preview của riêng ngăn này TRƯỚC khi tạo thật, tránh bug % hiển thị
    // sai lúc chọn ngăn (chỉ đúng sau khi tạo xong, lúc in nhãn mới đọc lại trạng thái ngăn
    // thật). Xem .claude/rules/06-module-production.md mục "Cập nhật 2026-07-21".
    const firstNganId = orderedNganIds[0];
    tok().then((token) => Promise.all(
      selectedNgans.map((n) =>
        previewLotPrediction(token, {
          factoryId,
          nganId: n.id,
          tongKho: n.tong_kho,
          loaiCsr,
          loaiBanh,
          continuationKienCount: n.id === firstNganId ? continuationOpenKienCount : 0,
        }),
      ),
    ))
      .then((results) => {
        if (!alive || results.length === 0) return;
        const totalAvailableKg = results.reduce((sum, r) => sum + r.availableKg, 0);
        const { kienWeightKg, lotWeightKg } = results[0];
        setPreview({
          kienWeightKg,
          lotWeightKg,
          availableKg: totalAvailableKg,
          suggestedLotCount: Math.floor(totalAvailableKg / lotWeightKg),
        });
        // Mặc định nhắm ~102% (giữa khoảng 100-105% nghiệp vụ yêu cầu) — chỉ tính khi chọn
        // đúng 1 ngăn; multi-ngăn giữ "" (auto-max 110%/ngăn như hành vi cũ, không đổi).
        if (selectedNgans.length === 1) {
          const tongKho = selectedNgans[0].tong_kho;
          const capKg = tongKho * 1.1;
          const usedKg = capKg - totalAvailableKg;
          const targetRemainingKg = Math.max(0, Math.min(totalAvailableKg, tongKho * TARGET_FILL_RATIO - usedKg));
          const targetFullLots = Math.floor(targetRemainingKg / lotWeightKg);
          const remainderKg = targetRemainingKg - targetFullLots * lotWeightKg;
          const targetTrailingKien = Math.min(3, Math.max(0, Math.floor(remainderKg / kienWeightKg)));
          setRequestedLotCount(targetFullLots);
          setTrailingKienCount(targetTrailingKien);
        } else {
          setRequestedLotCount("");
          setTrailingKienCount("");
        }
      })
      .catch((err) => {
        if (alive) setCreateError(err instanceof Error ? err.message : "Không tính được đề xuất.");
      })
      .finally(() => {
        if (alive) setPreviewLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [factoryId, selectedNganIds, loaiCsr, loaiBanh, continuationOpenKienCount, orderedNganIds]);

  // Ngăn vừa mở lại ⇒ bỏ tick "đóng dự kiến" mặc định.
  useEffect(() => {
    if (selectedNganIds.some((id) => reopenedNganIds.has(id))) setClosesNganChecked(false);
  }, [selectedNganIds, reopenedNganIds]);

  // Kiểm tra carry-over pending mỗi khi đổi series (CSR + bành + hậu tố)
  useEffect(() => {
    if (!factoryId || !loaiCsr || !loaiBanh || suffix === null) {
      setPendingCarry(null);
      setCarryResolution(null);
      return;
    }
    const year = currentYear2();
    void tok().then((token) => findPendingCarryLot(token, factoryId, loaiCsr, loaiBanh, suffix, year)).then((row) => {
      setPendingCarry(row);
      setCarryResolution(row ? null : "skip");
    });
  }, [factoryId, loaiCsr, loaiBanh, suffix]);

  // Reset "Số lô bắt đầu" mỗi khi đổi series (CSR/bành/hậu tố) — tránh giữ số cũ không còn hợp lệ
  const overrideStartNumTouchedRef = useRef(false);
  useEffect(() => {
    overrideStartNumTouchedRef.current = false;
    setOverrideStartNum("");
    setOverrideStartNumSuggested(null);
    setOverrideStartNumError(null);
  }, [loaiCsr, loaiBanh, suffix]);

  // Gợi ý số lô kế tiếp khi ở chế độ "bắt đầu lô mới" (carryResolution === "skip") — chỉ tự
  // điền vào ô khi người dùng CHƯA tự gõ tay (overrideStartNumTouchedRef), có phân lập theo suffix.
  useEffect(() => {
    if (!factoryId || !loaiCsr || !loaiBanh || suffix === null || carryResolution !== "skip") {
      setOverrideStartNumSuggested(null);
      return;
    }
    let alive = true;
    void tok().then((token) => suggestNextLotNum(token, factoryId, loaiCsr, loaiBanh, suffix, currentYear2())).then((num) => {
      if (!alive) return;
      setOverrideStartNumSuggested(num);
      if (!overrideStartNumTouchedRef.current) setOverrideStartNum(String(num));
    });
    return () => {
      alive = false;
    };
  }, [factoryId, loaiCsr, loaiBanh, suffix, carryResolution]);

  // Kiểm tra trùng mã lô khi người dùng gõ tay "Số lô bắt đầu" — debounce 400ms, chặn Tạo dự
  // đoán nếu trùng.
  useEffect(() => {
    if (!factoryId || !loaiCsr || !loaiBanh || carryResolution !== "skip" || overrideStartNum === "") {
      setOverrideStartNumError(null);
      setOverrideStartNumChecking(false);
      return;
    }
    const num = Number(overrideStartNum);
    if (!Number.isFinite(num) || num <= 0) {
      setOverrideStartNumError("Số lô không hợp lệ.");
      setOverrideStartNumChecking(false);
      return;
    }
    let alive = true;
    setOverrideStartNumChecking(true);
    const timer = window.setTimeout(() => {
      void tok().then((token) => checkLotNumTaken(token, factoryId, suffix ?? "", currentYear2(), num))
        .then((res) => {
          if (!alive) return;
          setOverrideStartNumError(res.taken ? `Mã lô ${res.maLo} đã tồn tại, vui lòng chọn số khác.` : null);
        })
        .finally(() => {
          if (alive) setOverrideStartNumChecking(false);
        });
    }, 400);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      setOverrideStartNumChecking(false);
    };
  }, [factoryId, loaiCsr, loaiBanh, suffix, overrideStartNum, carryResolution]);

  // "Hết dung lượng" nghĩa là không còn đủ chỗ cho dù chỉ 1 KIỆN (kienWeightKg) — không phải
  // không còn đủ cho 1 LÔ đầy đủ (4 kiện). RPC vẫn có thể tạo hợp lệ 1 lô "dở dang" chỉ 1-3
  // kiện khi dung lượng còn giữa 1 và 4 kienWeight (suggestedLotCount lúc đó = 0 nhưng vẫn
  // tạo được — không được chặn nhầm case này, đúng nguyên nhân gây bug "Đề xuất 0 lô" rỗng
  // là khi dung lượng còn LẠI KHÔNG ĐỦ CHO CẢ 1 KIỆN).
  const outOfCapacity = !previewLoading && !!preview && preview.availableKg < preview.kienWeightKg;

  // Tính live % + kẹp số kiện lẻ cuối theo trần 110% — chỉ có ý nghĩa khi chọn đúng 1 ngăn.
  // Tính trực tiếp trong render (không useMemo) vì chỉ là vài phép toán đơn giản.
  const singleNgan = selectedNgans.length === 1 ? selectedNgans[0] : null;
  let liveCalc: { fullLots: number; maxTrailingKien: number; trailingKienClamped: number; livePct: number } | null = null;
  if (singleNgan && preview) {
    const capKg = singleNgan.tong_kho * 1.1;
    const usedKg = capKg - preview.availableKg;
    // Kẹp trần theo preview.suggestedLotCount — trước đây đọc thẳng requestedLotCount không kẹp,
    // nên gõ tay 1 số quá lớn vào ô "Số lô muốn in" làm banner xem trước hiện % vượt xa 110%
    // (RPC vẫn tự kẹp đúng khi tạo thật, đây chỉ là bug hiển thị — xem rule "Cập nhật 2026-07-14").
    const fullLotsRaw = requestedLotCount === "" ? 0 : Number(requestedLotCount);
    const fullLots = Math.min(Math.max(fullLotsRaw, 0), preview.suggestedLotCount);
    const kgAfterFullLots = usedKg + fullLots * preview.lotWeightKg;
    const remainingCapKg = capKg - kgAfterFullLots;
    const maxTrailingKien = Math.min(3, Math.max(0, Math.floor(remainingCapKg / preview.kienWeightKg)));
    const trailingKienRaw = trailingKienCount === "" ? 0 : Number(trailingKienCount);
    const trailingKienClamped = Math.min(Math.max(trailingKienRaw, 0), maxTrailingKien);
    const livePct =
      singleNgan.tong_kho > 0 ? ((kgAfterFullLots + trailingKienClamped * preview.kienWeightKg) / singleNgan.tong_kho) * 100 : 0;
    liveCalc = { fullLots, maxTrailingKien, trailingKienClamped, livePct };
  }
  // Người dùng tự chỉnh về 0 lô đầy đủ + 0 kiện lẻ — chặn sớm với message rõ ràng thay vì để
  // lọt xuống lỗi "hết dung lượng" chung chung của createLotPredictionBatchMulti.
  const singleNganZeroZero = !!liveCalc && liveCalc.fullLots === 0 && liveCalc.trailingKienClamped === 0;

  const canCreate =
    !!factoryId &&
    selectedNgans.length > 0 &&
    !mixedDayChuyen &&
    !!loaiCsr &&
    !!loaiBanh &&
    !!boc &&
    !!tham &&
    suffix !== null &&
    !outOfCapacity &&
    !singleNganZeroZero &&
    !overrideStartNumError &&
    !overrideStartNumChecking &&
    (!pendingCarry || carryResolution !== null);

  const handleCreate = async () => {
    if (!factoryId || selectedNgans.length === 0) return;
    setCreating(true);
    setCreateError(null);
    try {
      const result = await createLotPredictionBatchMulti(await tok(), {
        factoryId,
        nganIds: orderedNganIds,
        dayChuyen,
        loaiCsr,
        loaiBanh,
        boc,
        tham,
        suffix: suffix ?? "",
        year: currentYear2(),
        requestedLotCount: requestedLotCount === "" ? null : Number(requestedLotCount),
        carryResolution: pendingCarry ? carryResolution : null,
        trailingKienCount: singleNgan && trailingKienCount !== "" ? Number(trailingKienCount) : null,
        closesNgan: closesNganChecked,
        overrideStartNum: carryResolution === "skip" && overrideStartNum !== "" ? Number(overrideStartNum) : null,
      });
      if (!result.ok) {
        if ("emptyResult" in result) {
          setCreateError(result.message);
          void loadNgans(factoryId);
          return;
        }
        const err = result.error;
        if (err.needsCarryDecision) {
          setPendingCarry({
            id: err.pendingId,
            ma_lo: err.pendingMaLo,
            num: 0,
            kien_a_ngan_id: null,
            kien_b_ngan_id: null,
            kien_c_ngan_id: null,
            kien_d_ngan_id: null,
            unassignable_kien: [],
          });
          setCarryResolution(null);
        } else {
          setCreateError(err.message);
        }
        return;
      }
      setCreatedBatchIds(result.results.map((r) => r.batchId));
      void loadHistory(factoryId);
      void loadNgans(factoryId);
      void loadClosed(factoryId);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Lỗi không xác định");
    } finally {
      setCreating(false);
    }
  };

  // Thay thế buildLabelItemsFromLots(lots) cũ — vốn build nhãn từ TẤT CẢ 4 cột kien_X_ngan_id
  // của mỗi dòng bất kể dòng đó thuộc batch nào, gây bug: batch continue (vd N4) "nối" 1 kiện
  // của dòng do batch khác (N5) tạo bằng cách UPDATE thẳng lên dòng đó — reprint batch gốc (N5)
  // sau đó vẫn khớp dòng (origin_batch_id không đổi) nên lòi thêm nhãn "phantom" của kiện đã bị
  // batch sau nhận, còn batch sau lại thiếu đúng kiện đó trong lần in đầu. Fix: mỗi KIỆN chỉ
  // được đưa vào nếu kien_X_batch_id của nó nằm trong đúng tập batchIds đang in — không dùng cả
  // dòng làm đơn vị lọc. Xem .claude/rules/06-module-production.md mục "Cập nhật 2026-07-14".
  const buildLabelItemsForBatches = async (batchIds: string[]): Promise<ProductLabelItem[]> => {
    if (!factoryId || batchIds.length === 0) return [];
    const targetBatchIds = new Set(batchIds);
    const token = await tok();
    const lots = await loadPredictionLotsForPrint(token, factoryId, batchIds);
    type RawItem = ProductLabelItem & { nganId: string; kienWeightKg: number }
    const rawItems: RawItem[] = [];
    lots.forEach((lot) => {
      KIEN_COLS.forEach(({ key, batchKey, letter }) => {
        const nganId = lot[key];
        const assigningBatchId = lot[batchKey];
        if (!nganId || !assigningBatchId || !targetBatchIds.has(assigningBatchId)) return;
        rawItems.push({
          factoryId,
          maLo: lot.ma_lo,
          num: lot.num,
          suffix: lot.suffix,
          kien: letter,
          loaiCsr: lot.loai_csr,
          loaiBanh: lot.loai_banh,
          boc: lot.boc || "",
          nganId,
          kienWeightKg: lot.kien_weight_kg,
        });
      });
    });
    // Loại trừ chính các lô đang in khỏi phần "predicted" của baseline — nếu không, KL của
    // chính các kiện đang in sẽ bị tính TRÙNG vào baseline lẫn vào phần cộng dồn bên dưới.
    const lotIds = Array.from(new Set(lots.map((l) => l.id)));
    const baselineMap = await loadNganCumulativeBaselines(token, factoryId, rawItems.map((i) => i.nganId), lotIds);

    // Group theo ngăn, sort theo đúng thứ tự sản xuất (num tăng dần, rồi A→B→C→D), rồi cộng
    // dồn từ baseline để mỗi kiện hiện đúng tỷ lệ LŨY KẾ tại vị trí của chính nó — khớp cách
    // tính trong cung_cap_dl/goi_y.pdf (không phải 1 số cào bằng cho mọi kiện như bản cũ).
    const byNgan = new Map<string, RawItem[]>();
    rawItems.forEach((item) => {
      const arr = byNgan.get(item.nganId);
      if (arr) arr.push(item);
      else byNgan.set(item.nganId, [item]);
    });
    byNgan.forEach((items, nganId) => {
      const baseline = baselineMap[nganId];
      let cumulativeKg = baseline?.baselineKg || 0;
      [...items]
        .sort((a, b) => a.num - b.num || KIEN_LETTERS.indexOf(a.kien) - KIEN_LETTERS.indexOf(b.kien))
        .forEach((item) => {
          cumulativeKg += item.kienWeightKg;
          item.nganFillPercent = baseline && baseline.tongKho > 0 ? (cumulativeKg / baseline.tongKho) * 100 : undefined;
          item.nganMa = baseline?.ma_ngan;
          item.nganTen = baseline?.ten_ngan;
        });
    });

    return rawItems.map((item) => ({
      factoryId: item.factoryId,
      maLo: item.maLo,
      num: item.num,
      suffix: item.suffix,
      kien: item.kien,
      loaiCsr: item.loaiCsr,
      loaiBanh: item.loaiBanh,
      boc: item.boc,
      nganMa: item.nganMa,
      nganTen: item.nganTen,
      nganFillPercent: item.nganFillPercent,
    }));
  };

  // Cảnh báo phòng vệ: dù RPC tạo dự đoán luôn kẹp ≤110% tại THỜI ĐIỂM TẠO, tỷ lệ hiển thị trên
  // nhãn được tính LẠI mỗi lần in (loadNganCumulativeBaselines đọc trạng thái ngăn hiện tại) —
  // nếu ngăn bị sửa/đồng bộ lại khối lượng SAU khi đã dự đoán, % lúc in có thể vượt 110% dù dữ
  // liệu dự đoán ban đầu vốn hợp lệ. Không chặn tải PDF (nhãn có thể đã dán ngoài hiện trường),
  // chỉ cảnh báo rõ ràng. Xem .claude/rules/06-module-production.md mục "Cập nhật 2026-07-14".
  const computeOverflowWarning = (items: ProductLabelItem[]): string | null => {
    const overflowing = items.filter((i) => (i.nganFillPercent ?? 0) > 110);
    if (overflowing.length === 0) return null;
    const worstByNgan = new Map<string, number>();
    overflowing.forEach((i) => {
      const label = i.nganMa || i.nganTen || "?";
      const pct = Math.round(i.nganFillPercent || 0);
      if (pct > (worstByNgan.get(label) || 0)) worstByNgan.set(label, pct);
    });
    const parts = Array.from(worstByNgan.entries()).map(([ma, pct]) => `${ma} (${pct}%)`);
    return `Cảnh báo: ngăn ${parts.join(", ")} đang vượt 110% dung lượng tại thời điểm in — có thể do khối lượng ngăn đã được sửa/đồng bộ lại sau khi dự đoán. Kiểm tra lại trước khi dán nhãn.`;
  };

  // Upload PDF vừa render lên Storage (bucket order-files, cùng convention với operation-notes.ts
  // / process/measurements/page.tsx) rồi lưu URL vào lot_prediction_batches — dùng cho icon "mở
  // lại PDF đã lưu" (không render lại). Lỗi upload không chặn — người dùng vẫn có file vừa tải
  // về qua downloadProductLabel*Pdf(). Xem rule "Cập nhật 2026-07-14".
  const persistBatchPdf = async (batchIds: string[], size: "small" | "large", blob: Blob) => {
    if (!factoryId) return;
    try {
      const path = `${factoryId}/product-predict/${batchIds.join("-")}/${Date.now()}-${size}.pdf`;
      const { error: uploadErr } = await supabase.storage
        .from("order-files")
        .upload(path, blob, { upsert: false, contentType: "application/pdf" });
      if (uploadErr) return;
      const { data: urlData } = supabase.storage.from("order-files").getPublicUrl(path);
      const url = urlData.publicUrl;
      const nowIso = new Date().toISOString();
      const token = await tok();
      for (const batchId of batchIds) {
        void updateBatchPdfUrl(token, factoryId, batchId, size, url).then((result) => {
          if (!result.ok) return;
          setBatches((prev) =>
            prev.map((b) =>
              b.id === batchId
                ? size === "small"
                  ? { ...b, pdf_small_url: url, pdf_small_generated_at: nowIso }
                  : { ...b, pdf_large_url: url, pdf_large_generated_at: nowIso }
                : b,
            ),
          );
        });
      }
    } catch {
      // Bỏ qua lỗi upload — không chặn tải PDF chính
    }
  };

  const handlePrintAfterCreate = async (size: "small" | "large") => {
    if (!createdBatchIds || createdBatchIds.length === 0) return;
    setPrintError(null);
    setOverflowWarning(null);
    const items = await buildLabelItemsForBatches(createdBatchIds);
    if (items.length === 0) {
      setPrintError("Đợt này chưa có kiện nào để in nhãn (có thể chỉ vừa nối tiếp lô dở dang của đợt trước — vào Lịch sử dự đoán để in lại đợt gốc).");
      return;
    }
    setOverflowWarning(computeOverflowWarning(items));
    const blob = size === "small" ? await downloadProductLabelSmallQrPdf(items) : await downloadProductLabelPdf(items);
    void persistBatchPdf(createdBatchIds, size, blob);
  };

  const toggleExpandBatch = async (batchId: string) => {
    if (expandedBatchId === batchId) {
      setExpandedBatchId(null);
      return;
    }
    setExpandedBatchId(batchId);
    if (!batchLots[batchId] && factoryId) {
      try {
        const token = await tok();
        const lots = await loadPredictionLotsForBatch(token, factoryId, batchId);
        const missing = [
          ...new Set(
            lots.flatMap((l) => [l.kien_a_ngan_id, l.kien_b_ngan_id, l.kien_c_ngan_id, l.kien_d_ngan_id]).filter((v): v is string => !!v),
          ),
        ].filter((id) => !nganMaById[id]);
        if (missing.length > 0) {
          const extra = await loadNgansByIdsRaw(token, factoryId, missing);
          setNganMaById((prev) => ({ ...prev, ...Object.fromEntries(extra.map((n) => [n.id, n.ma_ngan])) }));
        }
        setBatchLots((prev) => ({ ...prev, [batchId]: lots }));
      } catch (err) {
        setPrintError(err instanceof Error ? err.message : "Không tải được lô của đợt.");
      }
    }
  };

  const handleReprintBatch = async (batchId: string | string[], size: "small" | "large") => {
    setPrintError(null);
    setOverflowWarning(null);
    const ids = Array.isArray(batchId) ? batchId : [batchId];
    let items: ProductLabelItem[];
    try {
      items = await buildLabelItemsForBatches(ids);
    } catch (err) {
      setPrintError(err instanceof Error ? err.message : "Không in được nhãn.");
      return;
    }
    if (items.length === 0) {
      setPrintError("Đợt này chưa có kiện nào để in nhãn.");
      return;
    }
    setOverflowWarning(computeOverflowWarning(items));
    const blob = size === "small" ? await downloadProductLabelSmallQrPdf(items) : await downloadProductLabelPdf(items);
    void persistBatchPdf(ids, size, blob);
  };

  const openEditLot = async (lot: PredictionLotRow) => {
    setEditingLot(lot);
    setEditKienAssign({
      kien_a_ngan_id: lot.kien_a_ngan_id || "",
      kien_b_ngan_id: lot.kien_b_ngan_id || "",
      kien_c_ngan_id: lot.kien_c_ngan_id || "",
      kien_d_ngan_id: lot.kien_d_ngan_id || "",
    });
    setEditError(null);
    // Bổ sung ngăn ĐANG được gán cho lô này vào danh sách dropdown nếu ngăn đó không còn nằm
    // trong `ngans` (đã đóng dự kiến hoặc hết dung lượng) — nếu không, <select> sẽ không tìm
    // thấy option khớp với value hiện tại và hiển thị sai thành "-- Chưa gán --".
    const assignedIds = Array.from(
      new Set(
        [lot.kien_a_ngan_id, lot.kien_b_ngan_id, lot.kien_c_ngan_id, lot.kien_d_ngan_id].filter(
          (id): id is string => !!id,
        ),
      ),
    );
    const missingIds = assignedIds.filter((id) => !ngansById.has(id));
    if (missingIds.length === 0) {
      setEditNganOptions(ngans);
      return;
    }
    if (!factoryId) return;
    const extra = await loadNgansByIdsRaw(await tok(), factoryId, missingIds);
    setEditNganOptions([...ngans, ...extra]);
  };

  const handleSaveEdit = async () => {
    if (!factoryId || !editingLot) return;
    setEditSaving(true);
    setEditError(null);
    try {
      const assignments: Record<string, string | null> = {};
      KIEN_COLS.forEach(({ key }) => {
        const value = editKienAssign[key] || "";
        const original = editingLot[key] || "";
        // "" nghĩa là bỏ gán (chọn "-- Chưa gán --") — phải gửi null xuống DB, không được bỏ
        // qua như trước (bug cũ: `if (value && ...)` khiến không bao giờ lưu được việc bỏ gán).
        if (value !== original) assignments[key] = value === "" ? null : value;
      });
      const result = await updatePredictionLot(await tok(), {
        factoryId,
        predictionLotId: editingLot.id,
        kienAssignments: assignments,
      });
      if (!result.ok) {
        setEditError(result.message);
        return;
      }
      setEditingLot(null);
      if (expandedBatchId) {
        const lots = await loadPredictionLotsForBatch(await tok(), factoryId, expandedBatchId);
        setBatchLots((prev) => ({ ...prev, [expandedBatchId]: lots }));
      }
    } finally {
      setEditSaving(false);
    }
  };

  const handleCancelLot = async (lot: PredictionLotRow) => {
    if (!factoryId) return;
    if (!window.confirm(`Hủy dự đoán lô ${lot.ma_lo}? Tem đã in của lô này sẽ không quét lưu được nữa.`)) return;
    const token = await tok();
    const res = await cancelPredictionLot(token, factoryId, lot.id);
    if (!res.ok) {
      setPrintError(res.message || "Không hủy được.");
      return;
    }
    if (expandedBatchId) {
      const lots = await loadPredictionLotsForBatch(token, factoryId, expandedBatchId);
      setBatchLots((prev) => ({ ...prev, [expandedBatchId]: lots }));
    }
  };

  const handleConfirmDeleteBatch = async () => {
    if (!factoryId || !deleteConfirmBatch) return;
    setDeletingBatch(true);
    setDeleteError(null);
    try {
      const result = await deletePredictionBatch(await tok(), factoryId, deleteConfirmBatch.id);
      if (!result.ok) {
        setDeleteError(result.message);
        return;
      }
      setBatches((prev) => prev.filter((b) => b.id !== deleteConfirmBatch.id));
      setBatchLots((prev) => {
        const next = { ...prev };
        delete next[deleteConfirmBatch.id];
        return next;
      });
      if (expandedBatchId === deleteConfirmBatch.id) setExpandedBatchId(null);
      setDeleteConfirmBatch(null);
    } finally {
      setDeletingBatch(false);
    }
  };

  const handleReopenNgan = async (nganId: string) => {
    if (!factoryId) return;
    setReopeningId(nganId);
    try {
      const res = await reopenNganPrediction(await tok(), factoryId, nganId);
      if (!res.ok) {
        setPrintError(res.message || "Không mở lại được.");
        return;
      }
      setReopenedNganIds((prev) => new Set(prev).add(nganId));
      void loadClosed(factoryId);
      void loadNgans(factoryId);
    } finally {
      setReopeningId(null);
    }
  };

  if (loading) {
    return <div className="p-12 text-center text-slate-400">Đang tải...</div>;
  }

  return (
    <div className={`mx-auto min-w-0 max-w-7xl overflow-x-hidden space-y-4 px-3 py-4 sm:px-4 sm:py-6 ${moduleThemeClass("forest")}`}>
      <PageHeaderBanner
        theme="forest"
        icon={ScanLine}
        title="Dự đoán số lô thành phẩm"
        subtitle="Chọn ngăn sẽ sản xuất, hệ thống đề xuất dãy số lô và in nhãn QR theo kiện. Ngăn thực tế không đủ ⇒ chuyển dải kiện dự kiến sang ngăn khác."
        action={
          <Link
            href="/dashboard/product"
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/40 bg-white/15 px-3 py-2 text-sm font-bold text-white hover:bg-white/25"
          >
            <ArrowLeft size={15} /> Thành phẩm
          </Link>
        }
      />

      <div className="max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <SegmentedTabs
          value={tab}
          onChange={(k) => setTab(k)}
          items={[
            { key: "create", label: "Tạo dự đoán", icon: ScanLine },
            ...(canManage ? [{ key: "transfer" as const, label: "Chuyển ngăn dự kiến", icon: ArrowRightLeft }] : []),
            { key: "history", label: "Lịch sử dự đoán", icon: History },
          ]}
          ariaLabel="Chức năng dự đoán"
        />
      </div>

      {tab === "create" && (
        <>
          {!canManage ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-slate-400 shadow-sm">
              Bạn không có quyền tạo dự đoán.
            </div>
          ) : createdBatchIds ? (
            <div className="mx-auto max-w-xl space-y-4 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
              <div className="text-lg font-bold text-emerald-700">Đã tạo dự đoán thành công!</div>
              {printError && (
                <div className="rounded-xl bg-amber-50 p-3 text-left text-sm font-bold text-amber-700">{printError}</div>
              )}
              {overflowWarning && (
                <div className="rounded-xl bg-red-50 p-3 text-left text-sm font-bold text-red-700">{overflowWarning}</div>
              )}
              <div className="flex flex-col justify-center gap-3 sm:flex-row">
                <button
                  onClick={() => void handlePrintAfterCreate("small")}
                  className="min-h-[44px] rounded-xl bg-emerald-600 px-5 py-2.5 font-bold text-white hover:bg-emerald-700"
                >
                  In nhãn QR nhỏ
                </button>
                <button
                  onClick={() => void handlePrintAfterCreate("large")}
                  className="min-h-[44px] rounded-xl bg-emerald-700 px-5 py-2.5 font-bold text-white hover:bg-emerald-800"
                >
                  In nhãn QR lớn
                </button>
                <button
                  onClick={() => {
                    setCreatedBatchIds(null);
                    setPrintError(null);
                    setOverflowWarning(null);
                    setSelectedNganIds([]);
                    setLoaiCsr("");
                    setBoc("");
                    setTham(defaultTham(packaging));
                    setRequestedLotCount("");
                    setTrailingKienCount("");
                    setClosesNganChecked(true);
                    setOverrideStartNum("");
                  }}
                  className="min-h-[44px] rounded-xl border border-slate-200 px-5 py-2.5 font-bold text-slate-600 hover:bg-slate-50"
                >
                  Tạo dự đoán khác
                </button>
              </div>
            </div>
          ) : (
            <div className="lg:grid lg:grid-cols-[65fr_35fr] lg:items-start lg:gap-5">
              {/* Cột trái (PC) / trên cùng (mobile): chọn ngăn + thông số lô */}
              <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                <div>
                  <div className="mb-3 flex flex-wrap gap-2">
                    {(["Mủ tạp", "Mủ nước"] as const).map((dc) => (
                      <button
                        key={dc}
                        type="button"
                        onClick={() => {
                          if (dc === lineFilter) return;
                          setLineFilter(dc);
                          setSelectedNganIds([]);
                          setLoaiCsr("");
                          setBoc("");
                        }}
                        className={`rounded-xl border-2 px-4 py-2 text-sm font-bold transition-colors ${
                          lineFilter === dc ? "border-mod-600 bg-mod-50 text-mod-800" : "border-slate-200 bg-white text-slate-500 hover:border-slate-300"
                        }`}
                      >
                        {dc}
                      </button>
                    ))}
                  </div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-600">1. Chọn {unitLabel.toLowerCase()} (được chọn nhiều)</label>
                  <FilterMultiSelect
                    options={lineNgans.map((n) => n.id)}
                    selected={selectedNganIds}
                    onChange={setSelectedNganIds}
                    labels={nganLabels}
                    placeholder={`-- Chọn ${unitLabel.toLowerCase()} --`}
                    searchPlaceholder={`Tìm ${unitLabel.toLowerCase()}...`}
                    className="min-w-0"
                  />
                  {selectedNgans.length > 1 && (
                    <div className="mt-2 rounded-lg bg-slate-50 p-2 text-xs text-slate-600">
                      <span className="font-bold">Thứ tự tiêu thụ:</span>{" "}
                      {orderedNganIds.map((id, i) => (
                        <span key={id}>
                          {i > 0 && " → "}
                          {ngansById.get(id)?.ma_ngan}
                        </span>
                      ))}
                    </div>
                  )}
                  {mixedDayChuyen && (
                    <div className="mt-2 text-xs font-bold text-red-600">
                      Các ngăn đã chọn khác loại nguyên liệu (Mủ tạp/Mủ nước) — chỉ chọn ngăn cùng loại.
                    </div>
                  )}
                </div>

                {selectedNgans.length > 0 && !mixedDayChuyen && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-slate-600">2. Loại CSR</label>
                      <select
                        value={loaiCsr}
                        onChange={(e) => {
                          setLoaiCsr(e.target.value);
                          setLoaiBanh(getLoaiBanhOptions(e.target.value, grade)[0] || 35);
                          setBoc("");
                        }}
                        className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
                      >
                        <option value="">-- Chọn --</option>
                        {csrOptions.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-slate-600">Loại bành</label>
                      <select
                        value={loaiBanh}
                        onChange={(e) => setLoaiBanh(Number(e.target.value))}
                        disabled={!loaiCsr}
                        className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
                      >
                        {banhOptions.map((b) => (
                          <option key={b} value={b}>
                            {b}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-slate-600">Loại bọc *</label>
                      <select
                        value={boc}
                        onChange={(e) => setBoc(e.target.value)}
                        disabled={!loaiCsr}
                        className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
                      >
                        <option value="">-- Chọn --</option>
                        {bocOptions.map((b) => (
                          <option key={b} value={b}>
                            {b}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-slate-600">Thảm *</label>
                      <select
                        value={tham}
                        onChange={(e) => setTham(e.target.value)}
                        className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
                      >
                        {THAM_OPTIONS.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-1.5 block text-xs font-bold text-slate-600">Hậu tố mã lô *</label>
                      <select
                        value={suffix ?? SUFFIX_UNSET}
                        onChange={(e) => setSuffix(e.target.value === SUFFIX_UNSET ? null : e.target.value)}
                        className={`w-full min-h-[42px] rounded-xl border px-3 py-2 text-sm outline-none focus:border-emerald-500 ${suffix === null ? "border-amber-400" : "border-slate-300"}`}
                      >
                        <option value={SUFFIX_UNSET} disabled>
                          -- Chọn hậu tố --
                        </option>
                        <option value="">Trống (không hậu tố)</option>
                        {suffixOptions.map((s) => (
                          <option key={s.code} value={s.code}>
                            {s.code} - {s.name}
                          </option>
                        ))}
                      </select>
                      {suffixOptions.length === 0 && (
                        <p className="mt-1 text-xs text-slate-400">
                          Chưa có hậu tố nào trong danh mục — vào Cài đặt → Danh mục → Hậu tố lô để thêm.
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Cột phải (PC, sticky) / dưới cùng (mobile): carry-over + preview + tạo */}
              <div className="mt-4 space-y-4 rounded-2xl border border-mod-200 bg-white p-4 shadow-sm sm:p-5 lg:sticky lg:top-4 lg:mt-0">
                <div className="text-sm font-bold text-slate-800">Xem trước &amp; tạo</div>
                {selectedNgans.length === 0 || mixedDayChuyen || !loaiCsr ? (
                  <div className="p-4 text-center text-sm text-slate-400">
                    Chọn ngăn và loại CSR bên trái để xem đề xuất số lô.
                  </div>
                ) : (
                  <>
                    {pendingCarry && (
                      <div className="rounded-xl border border-amber-300 bg-amber-50 p-4">
                        <div className="mb-2 text-sm font-bold text-amber-800">
                          Có lô dở dang <span className="font-mono">{pendingCarry.ma_lo}</span> đang chờ nối tiếp cùng CSR/bành/năm này.
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            onClick={() => setCarryResolution("continue")}
                            className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-bold ${carryResolution === "continue" ? "bg-amber-600 text-white" : "border border-amber-300 bg-white text-amber-700"}`}
                          >
                            Tiếp tục lô dở dang {pendingCarry.ma_lo}
                          </button>
                          <button
                            onClick={() => setCarryResolution("skip")}
                            className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-bold ${carryResolution === "skip" ? "bg-slate-700 text-white" : "border border-slate-300 bg-white text-slate-600"}`}
                          >
                            Bỏ qua, bắt đầu lô mới
                          </button>
                        </div>
                      </div>
                    )}

                    {carryResolution === "skip" && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                        <label className="mb-1.5 block text-xs font-bold text-slate-600">
                          Số lô bắt đầu (tuỳ chọn)
                          {overrideStartNumSuggested != null && (
                            <span className="ml-1 font-normal text-slate-400">— gợi ý: {overrideStartNumSuggested}</span>
                          )}
                        </label>
                        <input
                          type="number"
                          min={1}
                          value={overrideStartNum}
                          onChange={(e) => {
                            overrideStartNumTouchedRef.current = true;
                            setOverrideStartNum(e.target.value);
                          }}
                          placeholder={overrideStartNumSuggested != null ? String(overrideStartNumSuggested) : ""}
                          className={`w-40 min-h-[38px] rounded-lg border px-3 py-1.5 text-sm outline-none focus:border-emerald-500 ${overrideStartNumError ? "border-red-400" : "border-slate-300"}`}
                        />
                        {overrideStartNumChecking && (
                          <div className="mt-1 text-xs text-slate-400">Đang kiểm tra trùng mã lô...</div>
                        )}
                        {overrideStartNumError && (
                          <div className="mt-1 text-xs font-bold text-red-600">{overrideStartNumError}</div>
                        )}
                      </div>
                    )}

                    {previewLoading ? (
                      <div className="text-sm text-slate-400">Đang tính toán...</div>
                    ) : preview ? (
                      <div
                        className={`rounded-xl border p-4 text-sm ${outOfCapacity ? "border-red-200 bg-red-50" : "border-emerald-200 bg-emerald-50"}`}
                      >
                        <div className={`font-bold ${outOfCapacity ? "text-red-700" : "text-emerald-800"}`}>
                          {outOfCapacity
                            ? `Ngăn đã chọn không còn đủ dung lượng để tạo thêm dù chỉ 1 kiện (còn khả dụng ~${Math.round(preview.availableKg)} kg, cần tối thiểu ~${Math.round(preview.kienWeightKg)} kg/kiện).`
                            : preview.suggestedLotCount > 0
                              ? `Đề xuất tối đa (ước tính): ${preview.suggestedLotCount} lô (KL kiện ~${Math.round(preview.kienWeightKg)} kg, tổng khả dụng ~${Math.round(preview.availableKg)} kg qua ${selectedNgans.length} ngăn)`
                              : `Chưa đủ dung lượng cho 1 lô đầy đủ (4 kiện), nhưng vẫn có thể tạo lô lẻ dưới 4 kiện (khả dụng ~${Math.round(preview.availableKg)} kg, ~${Math.round(preview.availableKg / preview.kienWeightKg)} kiện).`}
                        </div>
                        {!outOfCapacity && singleNgan && liveCalc && (
                          <div className="mt-1 text-xs font-bold text-emerald-700">
                            Tỷ lệ ngăn sau khi tạo: ~{liveCalc.livePct.toFixed(1)}% (mục tiêu 100-105%)
                          </div>
                        )}
                        {continuationOpenKienCount > 0 && pendingCarry && (
                          <div className="mt-1 text-xs font-semibold text-amber-700">
                            Đã cộng ~{Math.round(continuationOpenKienCount * preview.kienWeightKg)} kg
                            ({continuationOpenKienCount} kiện) tiếp tục lô dở dang{" "}
                            <span className="font-mono">{pendingCarry.ma_lo}</span> vào ngăn{" "}
                            <span className="font-mono">{ngansById.get(orderedNganIds[0])?.ma_ngan}</span> ở trên.
                          </div>
                        )}
                        {!outOfCapacity && (
                          <div className="mt-2 flex flex-wrap gap-4">
                            <div>
                              <label className="mb-1 block text-xs font-bold text-emerald-700">
                                Số lô muốn in (để trống = dùng tối đa)
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={preview.suggestedLotCount}
                                value={requestedLotCount}
                                onChange={(e) =>
                                  setRequestedLotCount(e.target.value === "" ? "" : Number(e.target.value))
                                }
                                className="w-32 min-h-[38px] rounded-lg border border-emerald-300 px-3 py-1.5 text-sm outline-none"
                              />
                            </div>
                            {singleNgan && liveCalc && (
                              <div>
                                <label className="mb-1 block text-xs font-bold text-emerald-700">Kiện lẻ cuối (0-3)</label>
                                <div className="flex min-h-[38px] items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setTrailingKienCount(Math.max(0, liveCalc!.trailingKienClamped - 1))}
                                    disabled={liveCalc.trailingKienClamped <= 0}
                                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-300 bg-white font-bold text-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    −
                                  </button>
                                  <span className="w-5 text-center font-mono font-bold">{liveCalc.trailingKienClamped}</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setTrailingKienCount(Math.min(liveCalc!.maxTrailingKien, liveCalc!.trailingKienClamped + 1))
                                    }
                                    disabled={liveCalc.trailingKienClamped >= liveCalc.maxTrailingKien}
                                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-300 bg-white font-bold text-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    +
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                        {singleNganZeroZero && (
                          <div className="mt-2 text-xs font-bold text-red-600">
                            0 lô đầy đủ và 0 kiện lẻ — không có gì để tạo. Tăng &quot;Số lô muốn in&quot; hoặc &quot;Kiện lẻ cuối&quot;.
                          </div>
                        )}
                      </div>
                    ) : null}

                    {createError && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-600">
                        <span>{createError}</span>
                        {AUTH_EXPIRED_RE.test(createError) ? (
                          <button
                            type="button"
                            onClick={() => void reloginPredict()}
                            className="rounded-lg bg-red-600 px-3 py-1 text-xs font-bold text-white hover:bg-red-700"
                          >
                            Đăng nhập lại
                          </button>
                        ) : null}
                      </div>
                    )}

                    <label className="flex items-start gap-2 text-xs font-bold text-slate-600">
                      <input
                        type="checkbox"
                        checked={closesNganChecked}
                        onChange={(e) => setClosesNganChecked(e.target.checked)}
                        className="mt-0.5 h-4 w-4 shrink-0"
                      />
                      Đánh dấu (các) ngăn đã chọn là đã dự kiến xong (không gợi ý lại)
                    </label>

                    {(!boc || suffix === null) && (
                      <div className="text-xs font-semibold text-amber-700">
                        Vui lòng chọn đủ {[!boc && "Loại bọc", suffix === null && "Hậu tố mã lô"].filter(Boolean).join(" và ")} trước khi tạo.
                      </div>
                    )}

                    <button
                      onClick={() => {
                        setCreateError(null);
                        setConfirmOpen(true);
                      }}
                      disabled={!canCreate || creating}
                      className="min-h-[46px] w-full rounded-xl bg-emerald-600 py-3 font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                    >
                      {creating ? "Đang tạo..." : "Tạo dự đoán"}
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {tab === "transfer" && factoryId && canManage && (
        <>
          {printError && <div className="rounded-xl bg-amber-50 p-3 text-sm font-bold text-amber-700">{printError}</div>}
          {overflowWarning && <div className="rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">{overflowWarning}</div>}
          <TransferPanel
            factoryId={factoryId}
            onPrintBatches={(ids, size) => handleReprintBatch(ids, size)}
            onDone={() => {
              void loadHistory(factoryId);
              void loadNgans(factoryId);
              void loadClosed(factoryId);
            }}
          />
        </>
      )}

      {tab === "history" && (
        <div className="space-y-4">
          {printError && <div className="rounded-xl bg-amber-50 p-3 text-sm font-bold text-amber-700">{printError}</div>}
          {overflowWarning && <div className="rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">{overflowWarning}</div>}

          {closedNgans.length > 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <button
                type="button"
                onClick={() => setClosedOpen((v) => !v)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
              >
                <span className="flex items-center gap-2 text-sm font-bold text-slate-700">
                  <Lock size={15} className="text-slate-500" /> Ngăn đã đóng dự kiến
                  <StatusBadge tone="draft" label={String(closedNgans.length)} size="xs" />
                </span>
                <span className="text-xs font-bold text-mod-800">{closedOpen ? "Thu gọn ▲" : "Xem ▼"}</span>
              </button>
              {closedOpen && (() => {
                const loaiNlOpts = [...new Set(closedNgans.map((n) => n.loai_nl).filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi"));
                const ghiChuOpts = [...new Set(closedNgans.map((n) => (n.ghi_chu || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi"));
                const filteredClosed = closedNgans.filter((n) => {
                  const q = closedSearch.trim().toLowerCase();
                  if (q && !n.ma_ngan.toLowerCase().includes(q) && !(n.ten_ngan || "").toLowerCase().includes(q)) return false;
                  if (closedLoaiNl.length > 0 && !closedLoaiNl.includes(n.loai_nl)) return false;
                  if (closedGhiChu.length > 0 && !closedGhiChu.includes((n.ghi_chu || "").trim())) return false;
                  const fromDate = (n.ngay_bd || n.closed_at || "").slice(0, 10);
                  const toDate = (n.ngay_kt || n.ngay_bd || n.closed_at || "").slice(0, 10);
                  if (closedFrom && (!fromDate || fromDate < closedFrom)) return false;
                  if (closedTo && (!toDate || toDate > closedTo)) return false;
                  return true;
                });
                const hasClosedFilter = Boolean(closedSearch || closedFrom || closedTo || closedLoaiNl.length || closedGhiChu.length);
                const fmtD = (iso: string | null) => {
                  if (!iso) return "—";
                  const [y, m, d] = iso.slice(0, 10).split("-");
                  return y && m && d ? `${d}/${m}/${y}` : iso;
                };
                return (
                  <div className="space-y-3 border-t border-slate-100 p-4">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-6">
                      <div className="min-w-0">
                        <label className="mb-1 block text-[11px] font-bold text-slate-500">Tìm nhanh</label>
                        <input
                          value={closedSearch}
                          onChange={(e) => setClosedSearch(e.target.value)}
                          placeholder="Mã / tên ngăn..."
                          className="h-9 w-full rounded-xl border border-slate-300 px-3 text-xs outline-none focus:border-mod-600"
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="mb-1 block text-[11px] font-bold text-slate-500">Từ ngày</label>
                        <input
                          type="date"
                          value={closedFrom}
                          onChange={(e) => setClosedFrom(e.target.value)}
                          className="h-9 w-full rounded-xl border border-slate-300 px-2.5 text-xs outline-none focus:border-mod-600"
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="mb-1 block text-[11px] font-bold text-slate-500">Đến ngày</label>
                        <input
                          type="date"
                          value={closedTo}
                          onChange={(e) => setClosedTo(e.target.value)}
                          className="h-9 w-full rounded-xl border border-slate-300 px-2.5 text-xs outline-none focus:border-mod-600"
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="mb-1 block text-[11px] font-bold text-slate-500">Loại nguyên liệu</label>
                        <FilterMultiSelect
                          options={loaiNlOpts}
                          selected={closedLoaiNl}
                          onChange={setClosedLoaiNl}
                          placeholder="Tất cả loại NL"
                          searchPlaceholder="Tìm loại NL..."
                          fullWidth
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="mb-1 block text-[11px] font-bold text-slate-500">Ký hiệu KT</label>
                        <FilterMultiSelect
                          options={ghiChuOpts}
                          selected={closedGhiChu}
                          onChange={setClosedGhiChu}
                          placeholder="Tất cả ký hiệu KT"
                          searchPlaceholder="Tìm ký hiệu KT..."
                          fullWidth
                        />
                      </div>
                      <div className="flex items-end">
                        <button
                          type="button"
                          disabled={!hasClosedFilter}
                          onClick={() => {
                            setClosedSearch("");
                            setClosedFrom("");
                            setClosedTo("");
                            setClosedLoaiNl([]);
                            setClosedGhiChu([]);
                          }}
                          className="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                        >
                          Xóa lọc ({filteredClosed.length}/{closedNgans.length})
                        </button>
                      </div>
                    </div>
                    <ResponsiveTableWrapper>
                      <table className="enterprise-table dense min-w-[760px]">
                        <thead>
                          <tr>
                            <th>Ngăn</th>
                            <th>Từ – Đến ngày</th>
                            <th>Loại NL</th>
                            <th>Ký hiệu KT</th>
                            <th>Trạng thái ngăn</th>
                            <th>Đóng dự kiến lúc</th>
                            <th className="text-right">Thao tác</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredClosed.length === 0 ? (
                            <ListState kind="empty" message="Không có ngăn đã đóng nào khớp bộ lọc." asRow colSpan={7} />
                          ) : (
                            filteredClosed.map((n) => (
                              <tr key={n.id}>
                                <td>
                                  <div className="font-mono font-bold">{n.ma_ngan}</div>
                                  <div className="text-xs text-slate-500">{n.ten_ngan}</div>
                                </td>
                                <td className="whitespace-nowrap text-xs text-slate-600">
                                  {fmtD(n.ngay_bd)} – {fmtD(n.ngay_kt)}
                                </td>
                                <td className="text-xs text-slate-700">{n.loai_nl || "—"}</td>
                                <td className="text-xs font-semibold text-slate-600">{n.ghi_chu || "—"}</td>
                                <td><StatusBadge domain="storage" status={n.trang_thai} size="xs" /></td>
                                <td className="whitespace-nowrap text-xs text-slate-600">{n.closed_at ? fmtDateTime(n.closed_at) : "—"}</td>
                                <td className="text-right">
                                  {isAdmin ? (
                                    <button
                                      onClick={() => void handleReopenNgan(n.id)}
                                      disabled={reopeningId === n.id}
                                      className="inline-flex items-center gap-1 rounded-lg border border-mod-200 px-2.5 py-1 text-xs font-bold text-mod-800 hover:bg-mod-50 disabled:opacity-50"
                                    >
                                      <Unlock size={13} /> {reopeningId === n.id ? "Đang mở..." : "Mở lại"}
                                    </button>
                                  ) : (
                                    <span className="text-xs text-slate-400">Chỉ admin mở lại</span>
                                  )}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </ResponsiveTableWrapper>
                  </div>
                );
              })()}
            </section>
          )}

          <FilterBar
            layout="grid"
            activeCount={[histFrom, histTo].filter(Boolean).length + (histNgans.length ? 1 : 0) + (histCsr.length ? 1 : 0) + (histKind !== "all" ? 1 : 0)}
          >
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">Từ ngày</label>
              <input type="date" value={histFrom} onChange={(e) => setHistFrom(e.target.value)} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">Đến ngày</label>
              <input type="date" value={histTo} onChange={(e) => setHistTo(e.target.value)} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">Ngăn</label>
              <FilterMultiSelect
                options={[...new Map([...ngans, ...closedNgans].map((n) => [n.id, n.ma_ngan])).keys()]}
                selected={histNgans}
                onChange={setHistNgans}
                labels={Object.fromEntries([...ngans, ...closedNgans].map((n) => [n.id, n.ma_ngan]))}
                placeholder="Tất cả"
                searchPlaceholder="Tìm ngăn..."
                fullWidth
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">Loại CSR</label>
              <FilterMultiSelect
                options={[...new Set([...csrOptions, ...batches.map((b) => b.loai_csr)])]}
                selected={histCsr}
                onChange={setHistCsr}
                placeholder="Tất cả"
                searchPlaceholder="Tìm CSR..."
                fullWidth
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">Loại đợt</label>
              <select
                value={histKind}
                onChange={(e) => setHistKind(e.target.value as typeof histKind)}
                className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
              >
                <option value="all">Tất cả</option>
                <option value="du_doan">Dự đoán</option>
                <option value="chuyen_ngan">Chuyển ngăn</option>
              </select>
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => {
                  setHistFrom("");
                  setHistTo("");
                  setHistNgans([]);
                  setHistCsr([]);
                  setHistKind("all");
                }}
                className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm font-bold text-slate-600 hover:bg-slate-50"
              >
                Xóa lọc
              </button>
            </div>
          </FilterBar>

          <ResponsiveTableWrapper>
            <table className="enterprise-table dense min-w-[900px]">
              <thead>
                <tr>
                  <th>Thời gian</th>
                  <th>Ngăn</th>
                  <th>Loại đợt</th>
                  <th>CSR / bành / bọc</th>
                  <th className="text-right">Số lô</th>
                  <th>Người tạo</th>
                  <ExpandHeaderCell>Thao tác</ExpandHeaderCell>
                </tr>
              </thead>
              <tbody>
                {batchesError ? (
                  <>
                    <ListState kind="error" message={batchesError} onRetry={() => factoryId && void loadHistory(factoryId)} asRow colSpan={7} />
                    {AUTH_EXPIRED_RE.test(batchesError) ? (
                      <tr>
                        <td colSpan={7} className="pb-4 text-center">
                          <button
                            type="button"
                            onClick={() => void reloginPredict()}
                            className="rounded-xl bg-mod-600 px-4 py-2 text-xs font-bold text-white hover:bg-mod-700"
                          >
                            Đăng nhập lại
                          </button>
                        </td>
                      </tr>
                    ) : null}
                  </>
                ) : batches.length === 0 && batchesLoading ? (
                  <ListState kind="loading" asRow colSpan={7} />
                ) : batches.length === 0 ? (
                  <ListState kind="empty" message="Chưa có đợt dự đoán nào khớp bộ lọc." asRow colSpan={7} />
                ) : (
                  batches.map((batch) => (
                    <ExpandableRow
                      key={batch.id}
                      expanded={expandedBatchId === batch.id}
                      onToggle={() => void toggleExpandBatch(batch.id)}
                      colSpan={7}
                      endCell={
                        <IconActionGroup>
                          {batch.pdf_small_url && (
                            <IconAction icon={FileText} label="Mở PDF nhãn nhỏ đã lưu" href={batch.pdf_small_url} target="_blank" stopPropagation />
                          )}
                          {batch.pdf_large_url && (
                            <IconAction icon={FileText} label="Mở PDF nhãn lớn đã lưu" tone="sky" href={batch.pdf_large_url} target="_blank" stopPropagation />
                          )}
                          {canManage && (
                            <>
                              <IconAction icon={Printer} label="In lại nhãn nhỏ" onClick={() => void handleReprintBatch(batch.id, "small")} stopPropagation />
                              <IconAction icon={Printer} label="In lại nhãn lớn" tone="sky" onClick={() => void handleReprintBatch(batch.id, "large")} stopPropagation />
                            </>
                          )}
                          {isAdmin && !batch.transfer_group_id && (
                            <IconAction
                              icon={Trash2}
                              label="Xóa đợt"
                              tone="danger"
                              onClick={() => {
                                setDeleteError(null);
                                setDeleteConfirmBatch(batch);
                              }}
                              stopPropagation
                            />
                          )}
                        </IconActionGroup>
                      }
                      detail={
                        <div className="py-2">
                          {batch.transfer_reason && (
                            <div className="mb-2 text-xs text-slate-600">
                              <b>Lý do chuyển:</b> {batch.transfer_reason}
                            </div>
                          )}
                          {!batchLots[batch.id] ? (
                            <div className="text-xs text-slate-400">Đang tải...</div>
                          ) : batchLots[batch.id].length === 0 ? (
                            <div className="text-xs text-slate-400">Đợt này chưa có lô nào (có thể chỉ nối tiếp lô dở dang của đợt khác).</div>
                          ) : (
                            <table className="enterprise-table dense min-w-[720px]">
                              <thead>
                                <tr>
                                  <th>Mã lô</th>
                                  {KIEN_COLS.map(({ letter }) => (
                                    <th key={letter} className="text-center">Kiện {letter}</th>
                                  ))}
                                  <th>Trạng thái</th>
                                  <th className="text-right">Thao tác</th>
                                </tr>
                              </thead>
                              <tbody>
                                {batchLots[batch.id].map((lot) => (
                                  <tr key={lot.id}>
                                    <td className="font-mono font-bold">{lot.ma_lo}</td>
                                    {KIEN_COLS.map(({ key, batchKey, letter }) => {
                                      const nid = lot[key];
                                      const mine = lot[batchKey] === batch.id;
                                      const ma = nid ? nganMaOf(nid) : null;
                                      return (
                                        <td key={letter} className={`text-center text-xs ${mine ? "font-bold text-slate-800" : "text-slate-400"}`}>
                                          {ma || ((lot.unassignable_kien || []).map((x) => x.toUpperCase()).includes(letter) ? "Đã có" : "—")}
                                        </td>
                                      );
                                    })}
                                    <td>
                                      <StatusBadge
                                        tone={lot.trang_thai === "Hủy" ? "danger" : lot.trang_thai === "Đã dùng" ? "valid" : "info"}
                                        label={lot.trang_thai}
                                        size="xs"
                                      />
                                    </td>
                                    <td className="text-right">
                                      <div className="flex justify-end gap-2">
                                        {canManage && lot.trang_thai !== "Hủy" && (
                                          <button onClick={() => void openEditLot(lot)} className="text-xs font-bold text-mod-800 hover:underline">
                                            Sửa
                                          </button>
                                        )}
                                        {isAdmin && !lot.real_lot_id && lot.trang_thai !== "Hủy" && (
                                          <button onClick={() => void handleCancelLot(lot)} className="text-xs font-bold text-red-600 hover:underline">
                                            Hủy
                                          </button>
                                        )}
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                          <div className="mt-1 text-[11px] text-slate-400">Ngăn in đậm = kiện do chính đợt này gán; mờ = kiện thuộc đợt khác (nối tiếp / chuyển ngăn).</div>
                        </div>
                      }
                    >
                      <td className="whitespace-nowrap text-xs">{fmtDateTime(batch.created_at)}</td>
                      <td>
                        <div className="font-mono font-bold">{batch.ngans?.ma_ngan || "—"}</div>
                        {batch.closes_ngan && <div className="text-[11px] text-slate-500">đã đóng dự kiến</div>}
                      </td>
                      <td>
                        {batch.transfer_group_id ? (
                          <StatusBadge tone="accent" label={`Chuyển từ ${batch.transfer_from_ma || "?"}`} size="xs" />
                        ) : (
                          <StatusBadge tone="info" label="Dự đoán" size="xs" />
                        )}
                      </td>
                      <td className="text-xs">
                        {batch.loai_csr} · {batch.loai_banh} kg
                        {batch.boc ? <div className="text-slate-500">{batch.boc}</div> : null}
                      </td>
                      <td className="text-right">{batch.suggested_lot_count}</td>
                      <td className="text-xs">{batch.created_by_name || "—"}</td>
                    </ExpandableRow>
                  ))
                )}
              </tbody>
            </table>
          </ResponsiveTableWrapper>
          {batchesHasMore && (
            <div className="text-center">
              <button
                type="button"
                disabled={batchesLoading}
                onClick={() => factoryId && void loadHistory(factoryId, true)}
                className="rounded-xl border border-slate-300 bg-white px-5 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {batchesLoading ? "Đang tải..." : "Tải thêm"}
              </button>
            </div>
          )}
        </div>
      )}

      {confirmOpen && (
        <ModalShell
          title="Xác nhận thông tin dự đoán"
          onClose={() => setConfirmOpen(false)}
          maxWidth="md"
          footer={
            <>
              <button
                onClick={() => setConfirmOpen(false)}
                disabled={creating}
                className="rounded-xl px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100"
              >
                Quay lại sửa
              </button>
              <button
                onClick={() => {
                  setConfirmOpen(false);
                  void handleCreate();
                }}
                disabled={!canCreate || creating}
                className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white shadow-md hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                Xác nhận &amp; tạo
              </button>
            </>
          }
        >
          <p className="mb-3 text-sm text-slate-600">
            Kiểm tra lại các lựa chọn bên dưới. Sau khi xác nhận, hệ thống mới tạo dự đoán và cho in nhãn.
          </p>
          <dl className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
            {(
              [
                ["Ngăn (thứ tự tiêu thụ)", orderedNganIds.map((id) => ngansById.get(id)?.ma_ngan || "?").join(" → ")],
                ["Loại CSR", loaiCsr],
                ["Loại bành", `${loaiBanh} kg`],
                ["Loại bọc", boc],
                ["Thảm", tham],
                ["Hậu tố mã lô", suffix ? `${suffix}${suffixOptions.find((s) => s.code === suffix)?.name ? ` - ${suffixOptions.find((s) => s.code === suffix)?.name}` : ""}` : "Trống (không hậu tố)"],
                [
                  "Số lô",
                  requestedLotCount === ""
                    ? `Tối đa theo đề xuất${preview ? ` (~${preview.suggestedLotCount} lô)` : ""}`
                    : `${requestedLotCount} lô`,
                ],
                ...(singleNgan && liveCalc ? [["Kiện lẻ cuối", String(liveCalc.trailingKienClamped)]] : []),
                ...(pendingCarry
                  ? [
                      [
                        "Lô dở dang",
                        carryResolution === "continue"
                          ? `Tiếp tục ${pendingCarry.ma_lo}`
                          : `Bỏ qua, bắt đầu lô mới${overrideStartNum ? ` từ số ${overrideStartNum}` : ""}`,
                      ],
                    ]
                  : overrideStartNum
                    ? [["Số lô bắt đầu", overrideStartNum]]
                    : []),
                ...(singleNgan && liveCalc ? [["Tỷ lệ ngăn sau khi tạo", `~${liveCalc.livePct.toFixed(1)}%`]] : []),
                ["Đánh dấu ngăn đã dự kiến xong", closesNganChecked ? "Có" : "Không"],
              ] as [string, string][]
            ).map(([label, value]) => (
              <div key={label} className="flex items-start justify-between gap-3 px-3 py-2">
                <dt className="shrink-0 text-slate-500">{label}</dt>
                <dd className="text-right font-bold text-slate-800">{value}</dd>
              </div>
            ))}
          </dl>
        </ModalShell>
      )}

      {editingLot && (
        <ModalShell title={`Sửa lô ${editingLot.ma_lo}`} onClose={() => setEditingLot(null)} maxWidth="md">
          <div className="space-y-3">
            {KIEN_COLS.map(({ key, letter }) => (
              <div key={key}>
                <label className="mb-1 block text-xs font-bold text-slate-600">Kiện {letter} — ngăn nguồn</label>
                <select
                  value={editKienAssign[key] || ""}
                  onChange={(e) => setEditKienAssign((prev) => ({ ...prev, [key]: e.target.value }))}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
                >
                  <option value="">-- Chưa gán --</option>
                  {editNganOptions.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.ma_ngan} — {n.ten_ngan}
                      {!ngansById.has(n.id) ? " (đã đóng/hết dung lượng)" : ""}
                    </option>
                  ))}
                </select>
              </div>
            ))}
            {editError && <div className="rounded-lg bg-red-50 p-2 text-sm font-bold text-red-600">{editError}</div>}
            <button
              onClick={() => void handleSaveEdit()}
              disabled={editSaving}
              className="w-full rounded-xl bg-emerald-600 py-2.5 font-bold text-white hover:bg-emerald-700"
            >
              {editSaving ? "Đang lưu..." : "Lưu thay đổi"}
            </button>
          </div>
        </ModalShell>
      )}

      {deleteConfirmBatch && (
        <ModalShell
          title="Xóa đợt dự đoán"
          onClose={() => (deletingBatch ? null : setDeleteConfirmBatch(null))}
          maxWidth="sm"
        >
          <div className="space-y-4">
            <p className="text-sm text-slate-600">
              Xóa đợt dự đoán <span className="font-mono font-bold">{deleteConfirmBatch.ngans?.ma_ngan || "—"} — {deleteConfirmBatch.loai_csr}/{deleteConfirmBatch.loai_banh}</span> tạo lúc{" "}
              {new Date(deleteConfirmBatch.created_at).toLocaleString("vi-VN")}? Chỉ xóa được khi chưa có lô nào trong đợt được dùng thực tế.
            </p>
            {deleteError && <div className="rounded-lg bg-red-50 p-2 text-sm font-bold text-red-600">{deleteError}</div>}
            <div className="flex gap-2">
              <button
                onClick={() => setDeleteConfirmBatch(null)}
                disabled={deletingBatch}
                className="flex-1 rounded-xl border border-slate-200 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                onClick={() => void handleConfirmDeleteBatch()}
                disabled={deletingBatch}
                className="flex-1 rounded-xl bg-red-600 py-2.5 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deletingBatch ? "Đang xóa..." : "Xóa đợt"}
              </button>
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  );
}
