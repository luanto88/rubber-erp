"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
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
import { LineTabs } from "@/app/dashboard/_components/doc-ui/line-tabs";
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs";
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge";
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state";
import { ExpandableRow, ExpandHeaderCell } from "@/app/dashboard/_components/doc-ui/expandable-row";
import { IconAction, IconActionGroup } from "@/app/dashboard/_components/doc-ui/icon-action";
import { NlPanel } from "@/app/dashboard/product/predict/_components/nl-panel";
import { isThuPham, sameMainGrade } from "@/lib/ngoai-le";
import { TransferPanel } from "@/app/dashboard/product/predict/_components/transfer-panel";
import { supabase } from "@/lib/supabase";
import { storageUnitLabel } from "@/lib/storage-status";
import { ModalShell } from "@/app/dashboard/_components/modal-shell";
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper";
import { FilterMultiSelect } from "@/app/dashboard/_components/filter-multi-select";
import {
  banhToKg,
  buildMaLo,
  effectiveBaleKg,
  getLoaiBanhConfig,
  getLoaiBanhOptions,
  getLoaiCSRByDayChuyen,
  getBocsForLoaiCSR,
  kienWeightKg as calcKienWeightKg,
} from "@/lib/product-lot-config";
import { DEFAULT_PACKAGING, defaultTham, resolveThamOptions, type PackagingConfig } from "@/lib/product-packaging";
import { loadPackagingConfig } from "@/lib/product-packaging-client";
import { NGOAI_LE_CSR, resolveFactoryPrefix, type GradeConfig } from "@/lib/product-grade";
import { loadGradeConfig } from "@/lib/product-grade-client";
import { resolveTankSuffix, type SuffixWithCert } from "@/lib/lot-source";
import {
  downloadProductLabelPdf,
  downloadProductLabelSmallQrPdf,
  type ProductLabelItem,
} from "@/lib/product-label-pdf";
import { type KienLetter } from "@/lib/product-label";
import {
  countPendingCarryOpenKien,
  getPendingCarryContinuationKg,
  getPendingCarryOpenLabel,
} from "@/app/dashboard/product/predict/lot-prediction-utils";
import {
  computeLatex3TierBreakdown,
  format3TierSummary,
  isLatexDayChuyen,
  type KienLetterLower,
} from "@/lib/product-prediction-3tier";
import {
  loadPredictAvailableNgans,
  previewLotPrediction,
  findSeriesCarryState,
  createLotPredictionBatchMulti,
  loadPredictionBatches,
  loadPredictionLotsForBatch,
  loadPredictionLotsForPrint,
  loadNganLabelFillLookup,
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
  type PredictPreview,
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

type SuffixOption = { code: string; name: string; nguon?: string | null; chung_nhan?: string | null };
/** Hồ Mủ nước: CSR chỉ trong dòng của hồ (L ↔ 3L, CV50 ↔ CV60), hậu tố khoá theo hồ. error ⇒ chặn tạo dự đoán. */
type TankLock = { csr: string | null; suffix: string | null; suffixName: string; label: string; error: string | null };

// Tự nhận diện hậu tố mã lô từ nguồn gốc ngăn / hồ (NT, Thu mua, Gia công, Thanh lý, Mủ nước).
function detectSuffixForNgan(
  ngan: PredictAvailableNgan,
  suffixOptions: SuffixOption[],
  overrideNguonGoc?: string | null,
): string | null {
  if (suffixOptions.length === 0) return null;
  const nguon = (overrideNguonGoc || ngan.nguon_goc || "").trim().toUpperCase();
  const ma = (ngan.ma_ngan || "").trim().toUpperCase();
  const note = (ngan.ghi_chu || "").trim().toUpperCase();

  // 1. Khớp trực tiếp theo cột suffixes.nguon hoặc suffixes.code (chính xác nhất cho Gia công: GCTPK/GCCPK/...)
  if (nguon) {
    const byNguon = suffixOptions.find((s) => (s.nguon || "").trim().toUpperCase() === nguon);
    if (byNguon) return byNguon.code;
    const byCode = suffixOptions.find((s) => s.code.trim().toUpperCase() === nguon);
    if (byCode) return byCode.code;
  }
  if (note) {
    const byNoteNguon = suffixOptions.find((s) => (s.nguon || "").trim().toUpperCase() === note);
    if (byNoteNguon) return byNoteNguon.code;
    const byNoteCode = suffixOptions.find((s) => s.code.trim().toUpperCase() === note);
    if (byNoteCode) return byNoteCode.code;
  }

  // 2. Khớp theo mã ngăn cho các mã Gia công / Thanh lý (vd ...-GCTPK-..., ...-GCCPK-..., ...-TL-...)
  const maTokens = ma.split(/[^A-Z0-9]+/).filter(Boolean);
  for (const tok of maTokens) {
    if (tok.startsWith("GC") || tok === "TL") {
      const m = suffixOptions.find(
        (s) => (s.nguon || "").trim().toUpperCase() === tok || s.code.trim().toUpperCase() === tok,
      );
      if (m) return m.code;
    }
  }

  // 3. Nhóm Thu mua / Nông trường / Gia công chung / Thanh lý
  const isThuMua = nguon === "M" || nguon === "TM" || ma.includes("-TM-") || ma.includes("-M-") || note === "TM";
  if (isThuMua) {
    const tm = suffixOptions.find(
      (s) => ["M", "TM"].includes((s.nguon || "").trim().toUpperCase()) || s.code.trim().toLowerCase() === "m",
    );
    if (tm) return tm.code;
  }
  const isNongTruong = nguon === "NT" || nguon === "CS" || ma.includes("-NT-");
  if (isNongTruong) {
    const nt = suffixOptions.find(
      (s) => ["NT", "CS"].includes((s.nguon || "").trim().toUpperCase()) || s.code.trim().toLowerCase() === "cs",
    );
    if (nt) return nt.code;
  }
  const isGiaCong = nguon.startsWith("GC") || note.startsWith("GC") || ma.includes("-GC");
  if (isGiaCong) {
    const gcMatches = suffixOptions.filter(
      (s) =>
        (s.nguon || "").trim().toUpperCase().startsWith("GC") || s.code.trim().toLowerCase().startsWith("gc"),
    );
    // Nếu chỉ có đúng 1 hậu tố gia công thì tự chọn; nếu có nhiều (gctpk/gccpk...) để user chọn rõ
    if (gcMatches.length === 1) return gcMatches[0].code;
  }
  const isThanhLy = nguon === "TL" || note === "TL" || ma.includes("-TL-");
  if (isThanhLy) {
    const tl = suffixOptions.find(
      (s) => (s.nguon || "").trim().toUpperCase() === "TL" || s.code.trim().toLowerCase() === "tl",
    );
    if (tl) return tl.code;
  }
  return null;
}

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

function lotYearOptions(): Array<{ value: string; label: string }> {
  const y = new Date().getFullYear();
  return [y - 1, y, y + 1].map((full) => {
    const yy = String(full).slice(-2);
    return { value: yy, label: `${full} (/${yy})` };
  });
}

// Mục tiêu mặc định nhắm 100-105% (nghiệp vụ chốt) — dùng 102% làm điểm giữa. Chỉ áp dụng khi
// chọn đúng 1 ngăn (xem canCreate/preview effect); chọn nhiều ngăn vẫn auto-max 110%/ngăn như cũ.
const TARGET_FILL_RATIO = 1.02;

export default function ProductPredictPage() {
  // Mở từ tab dây chuyền ở Thành phẩm (`?dc=`) thì theo đúng tab đó, không cho đổi. Vào thẳng (trang chủ) mới hiện 2 lựa chọn.
  const lineParam = useSearchParams().get("dc");
  const [loading, setLoading] = useState(true);
  const [factoryId, setFactoryId] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<SessionUser | null>(null);
  const [factoryPrefix, setFactoryPrefix] = useState<"CSR" | "SVR">("CSR");

  const [tab, setTab] = useState<"create" | "transfer" | "history">("create");
  const [nl, setNl] = useState(false);
  const [ngans, setNgans] = useState<PredictAvailableNgan[]>([]);
  // Thứ tự trong mảng = thứ tự người dùng bấm chọn (FilterMultiSelect luôn append vào cuối)
  const [selectedNganIds, setSelectedNganIds] = useState<string[]>([]);
  // Dây chuyền chọn TRƯỚC; danh sách ngăn / hồ lọc theo dây chuyền (thay việc đoán theo ngăn đầu tiên)
  const [lineFilter, setLineFilter] = useState<"Mủ tạp" | "Mủ nước">(lineParam === "Mủ nước" ? "Mủ nước" : "Mủ tạp");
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
  const yearOptions = useMemo(() => lotYearOptions(), []);
  const [lotYear, setLotYear] = useState<string>(() => currentYear2());
  const isCustomYear = lotYear !== currentYear2();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [suffixOptions, setSuffixOptions] = useState<SuffixOption[]>([]);
  const [requestedLotCount, setRequestedLotCount] = useState<number | "">("");
  // Số kiện lẻ (0-3) và số bành lẻ (0..maxPerKien-1, riêng Mủ nước) của lô "đuôi" — chỉ áp dụng khi chọn 1 ngăn/hồ.
  const [trailingKienCount, setTrailingKienCount] = useState<number | "">("");
  const [trailingBanhCount, setTrailingBanhCount] = useState<number | "">("");
  // Checkbox "đánh dấu ngăn đã dự kiến xong" — mặc định tick theo yêu cầu nghiệp vụ; KHÔNG tick sẵn cho
  // ngăn vừa được "Mở lại" (P9 — trước đây ngăn vừa mở lại bị đóng ngay ở lần tạo kế tiếp).
  const [closesNganChecked, setClosesNganChecked] = useState(true);
  const [reopenedNganIds, setReopenedNganIds] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<PredictPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [pendingCarry, setPendingCarry] = useState<PendingCarryLot | null>(null);
  const [abandonedOpenLots, setAbandonedOpenLots] = useState<PendingCarryLot[]>([]);
  const [carryRefreshTick, setCarryRefreshTick] = useState(0);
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

  // Hồ Mủ nước: nhãn kèm chủng loại dự kiến + ngày đánh đông (vd "H11 · CV60 · 14/12/2026 — H11 (Đóng · còn 10538 kg)")
  const [tankInfoById, setTankInfoById] = useState<Record<string, { ma_ho: string; csr: string | null; ngay: string }>>({});
  const nganIdsKey = useMemo(() => ngans.map((n) => n.id).sort().join(","), [ngans]);
  useEffect(() => {
    if (!factoryId || !nganIdsKey) return;
    let alive = true;
    void supabase
      .from("latex_tanks")
      .select("ngan_id,ma_ho,csr_du_kien,ngay_danh_dong")
      .eq("factory_id", factoryId)
      .in("ngan_id", nganIdsKey.split(","))
      .then(({ data }) => {
        if (!alive) return;
        const m: Record<string, { ma_ho: string; csr: string | null; ngay: string }> = {};
        for (const t of (data || []) as Array<{ ngan_id: string; ma_ho: string; csr_du_kien: string | null; ngay_danh_dong: string }>) {
          m[t.ngan_id] = { ma_ho: t.ma_ho, csr: t.csr_du_kien, ngay: t.ngay_danh_dong };
        }
        setTankInfoById(m);
      });
    return () => { alive = false; };
  }, [factoryId, nganIdsKey]);
  const nganLabels = useMemo(() => {
    const map: Record<string, string> = {};
    ngans.forEach((n) => {
      const t = tankInfoById[n.id];
      const head = t
        ? [t.ma_ho, t.csr ? t.csr.replace(/^(CSR|SVR)/i, "") : "chưa chọn chủng loại", t.ngay.split("-").reverse().join("/")].join(" · ")
        : n.ma_ngan;
      map[n.id] = `${head} — ${n.ten_ngan} (${n.trang_thai} · còn ${Math.round(n.tong_kho)} kg)`;
    });
    return map;
  }, [ngans, tankInfoById]);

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
    () => getLoaiCSRByDayChuyen(dayChuyen, factoryPrefix, grade).filter((c) => !isThuPham(c)),
    [dayChuyen, factoryPrefix, grade],
  );
  const banhOptions = useMemo(() => (loaiCsr ? getLoaiBanhOptions(loaiCsr, grade) : []), [loaiCsr, grade]);
  const bocOptions = useMemo(
    () => (loaiCsr ? getBocsForLoaiCSR(dayChuyen, loaiCsr, packaging) : []),
    [dayChuyen, loaiCsr, packaging],
  );
  // Hồ Mủ nước: khoá Loại CSR = chủng loại dự kiến của hồ, hậu tố = theo (nguồn gốc, chứng nhận) của hồ
  const [tankLock, setTankLock] = useState<TankLock | null>(null);
  const tankIdsKey = lineFilter === "Mủ nước" ? [...selectedNganIds].sort().join(",") : "";
  useEffect(() => {
    if (!tankIdsKey || !factoryId) { setTankLock(null); return; }
    let alive = true;
    void (async () => {
      const ids = tankIdsKey.split(",");
      const { data } = await supabase
        .from("latex_tanks")
        .select("ngan_id,ma_ho,csr_du_kien,nguon_goc")
        .eq("factory_id", factoryId)
        .in("ngan_id", ids);
      if (!alive) return;
      const tanks = (data || []) as Array<{ ngan_id: string; ma_ho: string; csr_du_kien: string | null; nguon_goc: string | null }>;
      if (tanks.length === 0) { setTankLock(null); return; }
      const label = tanks.map((t) => t.ma_ho).join(", ");
      let error: string | null = null;
      const csrs = [...new Set(tanks.map((t) => t.csr_du_kien || ""))];
      if (csrs.includes("")) error = `Hồ ${tanks.filter((t) => !t.csr_du_kien).map((t) => t.ma_ho).join(", ")} chưa chọn chủng loại dự kiến (form hồ).`;
      else if (csrs.some((c) => !sameMainGrade(c, csrs[0]))) error = `Các hồ đã chọn khác chủng loại dự kiến (${csrs.join(", ")}) — chọn hồ cùng chủng loại.`;
      const sfx: string[] = [];
      let sfxName = "";
      for (const t of tanks) {
        const cert = ngansById.get(t.ngan_id)?.chung_nhan ?? null;
        const r = resolveTankSuffix(t.nguon_goc, cert, suffixOptions as SuffixWithCert[]);
        if (!r.ok) { error = error || `Hồ ${t.ma_ho}: ${r.reason}`; continue; }
        sfx.push(r.code);
        sfxName = r.name;
      }
      if (!error && new Set(sfx).size > 1) error = "Các hồ đã chọn khác hậu tố (nguồn gốc / chứng nhận) — chọn hồ cùng nguồn.";
      const csr = !error && csrs[0] ? csrs[0] : null;
      const suffixCode = !error && sfx.length > 0 ? sfx[0] : null;
      setTankLock({ csr, suffix: suffixCode, suffixName: sfxName, label, error });
      if (csr) {
        setLoaiCsr((prev) => {
          if (prev !== csr) setLoaiBanh(getLoaiBanhOptions(csr, grade)[0] || 35);
          return csr;
        });
      }
      setSuffix(suffixCode);
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tankIdsKey, factoryId, suffixOptions, grade]);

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
    const justCleared = !hasNgan && prevHasNganRef.current;
    prevHasNganRef.current = hasNgan;
    if (justCleared) {
      setSuffix(null);
      return;
    }
    if (justSelected && !loaiCsr && csrOptions.length > 0) {
      const defaultCsr = csrOptions[0];
      setLoaiCsr(defaultCsr);
      setLoaiBanh(getLoaiBanhOptions(defaultCsr, grade)[0] || 35);
      // Hồ Mủ nước: gợi ý cả chủng loại dự kiến lẫn hậu tố theo nguồn gốc của hồ
      if (lineFilter === "Mủ nước" && selectedNganIds[0]) {
        const firstNgan = selectedNgans[0];
        void supabase
          .from("latex_tanks")
          .select("csr_du_kien,nguon_goc")
          .eq("ngan_id", selectedNganIds[0])
          .maybeSingle()
          .then(({ data }) => {
            const row = data as { csr_du_kien?: string | null; nguon_goc?: string | null } | null;
            const c = row?.csr_du_kien;
            if (c && csrOptions.includes(c)) {
              setLoaiCsr(c);
              setLoaiBanh(getLoaiBanhOptions(c, grade)[0] || 35);
            }
            if (firstNgan && row?.nguon_goc) {
              const detected = detectSuffixForNgan(firstNgan, suffixOptions, row.nguon_goc);
              if (detected !== null) setSuffix((prev) => (prev === null ? detected : prev));
            }
          });
      }
    }
    // Tự động nhận diện hậu tố mã lô theo nguồn gốc ngăn/hồ đầu tiên (NT, Thu mua, Gia công, Thanh lý)
    if (justSelected && suffix === null && selectedNgans[0]) {
      const detected = detectSuffixForNgan(selectedNgans[0], suffixOptions);
      if (detected !== null) setSuffix(detected);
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
        .select("code,name,nguon,chung_nhan")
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

  const lineClosedNgans = useMemo(
    () => closedNgans.filter((n) => normalizeDayChuyenFromLoaiNl(n.loai_nl) === lineFilter),
    [closedNgans, lineFilter],
  );

  const histFilter = useMemo<PredictionBatchFilter>(
    () => ({
      from: histFrom || null,
      to: histTo || null,
      nganIds: histNgans,
      loaiCsr: histCsr,
      kind: histKind,
      dayChuyen: lineFilter,
    }),
    [histFrom, histTo, histNgans, histCsr, histKind, lineFilter],
  );

  // Số thứ tự lượt tải: đổi dây chuyền / bộ lọc ⇒ bỏ phản hồi của lượt cũ (về muộn từng đè danh sách mới,
  // làm tab Mủ nước hiện thoáng đợt của ngăn Mủ tạp).
  const histSeqRef = useRef(0);
  const loadHistory = useCallback(
    async (fid: string, append = false) => {
      const seq = ++histSeqRef.current;
      setBatchesLoading(true);
      setBatchesError(null);
      if (!append) {
        setBatches([]);
        setBatchesHasMore(false);
      }
      try {
        const offset = append ? batchesRef.current.length : 0;
        const res = await withFreshTok((t) => loadPredictionBatches(t, fid, { ...histFilter, offset, limit: HISTORY_PAGE }));
        if (seq !== histSeqRef.current) return;
        setBatches((prev) => (append ? [...prev, ...res.rows] : res.rows));
        setBatchesHasMore(res.hasMore);
      } catch (err) {
        if (seq !== histSeqRef.current) return;
        setBatchesError(err instanceof Error ? err.message : "Không tải được lịch sử dự đoán.");
      } finally {
        if (seq === histSeqRef.current) setBatchesLoading(false);
      }
    },
    [histFilter],
  );
  // Lưới an toàn: chỉ hiện đợt đúng dây chuyền đang xem (cùng quy tắc lọc ở server — null ⇒ Mủ tạp).
  const lineBatches = useMemo(
    () => batches.filter((b) => ((b.day_chuyen || "").toLowerCase().includes("nước") ? "Mủ nước" : "Mủ tạp") === lineFilter),
    [batches, lineFilter],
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

  const isLatexLine = isLatexDayChuyen(dayChuyen);
  const activeGradeCfg = useMemo(
    () => (loaiCsr ? getLoaiBanhConfig(loaiCsr, loaiBanh, grade) : null),
    [loaiCsr, loaiBanh, grade],
  );
  const activeMaxPerKien = activeGradeCfg?.max_per_kien ?? 36;
  const activeKienWeightKg = activeGradeCfg ? calcKienWeightKg(activeGradeCfg) : banhToKg(36, loaiBanh);

  // Số kiện / khối lượng sẽ được RPC gán cho ngăn tiêu thụ đầu tiên nếu người dùng chọn "Tiếp tục lô dở dang".
  const continuationOpenKienCount = useMemo(
    () => (pendingCarry && carryResolution === "continue" ? countPendingCarryOpenKien(pendingCarry, activeMaxPerKien) : 0),
    [pendingCarry, carryResolution, activeMaxPerKien],
  );
  const continuationKg = useMemo(
    () =>
      pendingCarry && carryResolution === "continue"
        ? getPendingCarryContinuationKg(pendingCarry, loaiBanh, activeMaxPerKien, activeKienWeightKg)
        : 0,
    [pendingCarry, carryResolution, loaiBanh, activeMaxPerKien, activeKienWeightKg],
  );

  // Bước 2 → tính preview N_max (Mủ nước: 3 tầng lô/kiện/bành trên 105% QK hồ; Mủ tạp: 2 tầng trên 110%).
  useEffect(() => {
    if (!factoryId || selectedNgans.length === 0 || !loaiCsr || !loaiBanh) {
      setPreview(null);
      return;
    }
    let alive = true;
    setPreviewLoading(true);
    const firstNganId = orderedNganIds[0];
    tok().then((token) => Promise.all(
      selectedNgans.map((n) =>
        previewLotPrediction(token, {
          factoryId,
          nganId: n.id,
          tongKho: n.tong_kho,
          dayChuyen,
          loaiCsr,
          loaiBanh,
          continuationKienCount: n.id === firstNganId ? continuationOpenKienCount : 0,
          continuationKg: n.id === firstNganId ? continuationKg : 0,
        }),
      ),
    ))
      .then((results) => {
        if (!alive || results.length === 0) return;
        const totalAvailableKg = results.reduce((sum, r) => sum + r.availableKg, 0);
        const first = results[0];
        const totalBd = computeLatex3TierBreakdown({
          availableKg: totalAvailableKg,
          loaiBanh: first.loaiBanh,
          maxPerKien: first.maxPerKien,
          kienWeightKg: first.kienWeightKg,
        });
        const sumOf = (k: "capKg" | "existingRealKg" | "predictedKg" | "reservedKg" | "continuationKg") =>
          results.reduce((s, r) => s + (Number(r[k]) || 0), 0);
        setPreview({
          ...first,
          capKg: sumOf("capKg"),
          existingRealKg: sumOf("existingRealKg"),
          predictedKg: sumOf("predictedKg"),
          reservedKg: sumOf("reservedKg"),
          continuationKg: sumOf("continuationKg"),
          availableKg: totalAvailableKg,
          suggestedLotCount: totalBd.maxFullLots,
          suggestedTrailingKien: totalBd.maxTrailingKien,
          suggestedTrailingBanh: isLatexLine ? totalBd.maxTrailingBanh : 0,
        });
        if (selectedNgans.length === 1) {
          if (isLatexLine) {
            // Mủ nước: tự đề xuất đủ 3 tầng (lô · kiện · bành) trên 105% QK hồ
            setRequestedLotCount(totalBd.maxFullLots);
            setTrailingKienCount(totalBd.maxTrailingKien);
            setTrailingBanhCount(totalBd.maxTrailingBanh);
          } else {
            // Mủ tạp: giữ nguyên mục tiêu ~102% (2 tầng)
            const tongKho = selectedNgans[0].tong_kho;
            const capKg = tongKho * first.capRatio;
            const usedKg = capKg - totalAvailableKg;
            const targetRemainingKg = Math.max(0, Math.min(totalAvailableKg, tongKho * TARGET_FILL_RATIO - usedKg));
            const targetFullLots = Math.floor(targetRemainingKg / first.lotWeightKg);
            const remainderKg = targetRemainingKg - targetFullLots * first.lotWeightKg;
            const targetTrailingKien = Math.min(3, Math.max(0, Math.floor(remainderKg / first.kienWeightKg)));
            setRequestedLotCount(targetFullLots);
            setTrailingKienCount(targetTrailingKien);
            setTrailingBanhCount("");
          }
        } else {
          setRequestedLotCount("");
          setTrailingKienCount("");
          setTrailingBanhCount("");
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
  }, [factoryId, selectedNganIds, dayChuyen, loaiCsr, loaiBanh, continuationOpenKienCount, continuationKg, orderedNganIds]);

  // Ngăn vừa mở lại ⇒ bỏ tick "đóng dự kiến" mặc định.
  useEffect(() => {
    if (selectedNganIds.some((id) => reopenedNganIds.has(id))) setClosesNganChecked(false);
  }, [selectedNganIds, reopenedNganIds]);

  // Kiểm tra carry-over còn kiện trống mỗi khi đổi series (CSR + bành + hậu tố) hoặc sau khi
  // sửa/xóa/tạo đợt dự đoán — dùng withFreshTok + alive guard để không âm thầm rơi về "skip".
  useEffect(() => {
    if (!factoryId || !loaiCsr || !loaiBanh || suffix === null) {
      setPendingCarry(null);
      setAbandonedOpenLots([]);
      setCarryResolution(null);
      return;
    }
    let alive = true;
    void withFreshTok((token) => findSeriesCarryState(token, factoryId, loaiCsr, loaiBanh, suffix, lotYear))
      .then((state) => {
        if (!alive) return;
        setPendingCarry(state.pending);
        setAbandonedOpenLots(state.abandonedOpen);
        setCarryResolution(state.pending ? null : "skip");
      })
      .catch((err) => {
        if (!alive) return;
        setCreateError(err instanceof Error ? err.message : "Không kiểm tra được lô dở dang.");
      });
    return () => {
      alive = false;
    };
  }, [factoryId, loaiCsr, loaiBanh, suffix, lotYear, carryRefreshTick]);

  // Reset "Số lô bắt đầu" mỗi khi đổi series (CSR/bành/hậu tố/năm) — tránh giữ số cũ không còn hợp lệ
  const overrideStartNumTouchedRef = useRef(false);
  useEffect(() => {
    overrideStartNumTouchedRef.current = false;
    setOverrideStartNum("");
    setOverrideStartNumSuggested(null);
    setOverrideStartNumError(null);
  }, [loaiCsr, loaiBanh, suffix, lotYear]);

  // Gợi ý số lô kế tiếp khi ở chế độ "bắt đầu lô mới" (carryResolution === "skip") — chỉ tự
  // điền vào ô khi người dùng CHƯA tự gõ tay (overrideStartNumTouchedRef), có phân lập theo suffix + năm.
  useEffect(() => {
    if (!factoryId || !loaiCsr || !loaiBanh || suffix === null || carryResolution !== "skip") {
      setOverrideStartNumSuggested(null);
      return;
    }
    let alive = true;
    void tok().then((token) => suggestNextLotNum(token, factoryId, loaiCsr, loaiBanh, suffix, lotYear)).then((num) => {
      if (!alive) return;
      setOverrideStartNumSuggested(num);
      if (!overrideStartNumTouchedRef.current) setOverrideStartNum(String(num));
    });
    return () => {
      alive = false;
    };
  }, [factoryId, loaiCsr, loaiBanh, suffix, lotYear, carryResolution]);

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
      void withFreshTok((token) => checkLotNumTaken(token, factoryId, loaiCsr, suffix ?? "", lotYear, num))
        .then((res) => {
          if (!alive) return;
          setOverrideStartNumError(res.taken ? `Mã lô ${res.maLo} (${loaiCsr}) đã tồn tại, vui lòng chọn số khác.` : null);
        })
        .catch(() => {
          // lỗi mạng tạm thời — RPC sẽ kiểm tra lại lần cuối khi tạo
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
  }, [factoryId, loaiCsr, loaiBanh, suffix, lotYear, overrideStartNum, carryResolution]);

  // "Hết dung lượng": Mủ nước cần tối thiểu 1 bành (effectiveBaleKg kg); Mủ tạp cần tối thiểu 1 kiện (kienWeightKg).
  const minUnitKg = preview ? (isLatexLine ? effectiveBaleKg(preview.loaiBanh) : preview.kienWeightKg) : 0;
  const outOfCapacity =
    !previewLoading && !!preview && continuationOpenKienCount === 0 && preview.availableKg < minUnitKg;

  // Tính live % + kẹp số kiện lẻ & bành lẻ (riêng Mủ nước) theo hạn mức dự đoán — chỉ khi chọn 1 ngăn/hồ.
  const singleNgan = selectedNgans.length === 1 ? selectedNgans[0] : null;
  let liveCalc: {
    fullLots: number;
    maxTrailingKien: number;
    trailingKienClamped: number;
    maxTrailingBanh: number;
    trailingBanhClamped: number;
    allocatedKg: number;
    livePct: number;
  } | null = null;
  if (singleNgan && preview) {
    const capKg = singleNgan.tong_kho * preview.capRatio;
    const usedKg = capKg - preview.availableKg;
    const fullLotsRaw = requestedLotCount === "" ? 0 : Number(requestedLotCount);
    const trailingKienRaw = trailingKienCount === "" ? 0 : Number(trailingKienCount);
    const trailingBanhRaw = isLatexLine ? (trailingBanhCount === "" ? 0 : Number(trailingBanhCount)) : 0;
    const bd = computeLatex3TierBreakdown({
      availableKg: preview.availableKg,
      loaiBanh: preview.loaiBanh,
      maxPerKien: preview.maxPerKien,
      kienWeightKg: preview.kienWeightKg,
      requestedLots: fullLotsRaw,
      requestedKien: trailingKienRaw,
      requestedBanh: isLatexLine ? trailingBanhRaw : 0,
    });
    const allocatedKg = isLatexLine
      ? bd.allocatedKg
      : bd.fullLots * preview.lotWeightKg + bd.trailingKien * preview.kienWeightKg;
    const livePct = singleNgan.tong_kho > 0 ? ((usedKg + allocatedKg) / singleNgan.tong_kho) * 100 : 0;
    liveCalc = {
      fullLots: bd.fullLots,
      maxTrailingKien: bd.maxTrailingKien,
      trailingKienClamped: bd.trailingKien,
      maxTrailingBanh: isLatexLine ? bd.maxTrailingBanh : 0,
      trailingBanhClamped: isLatexLine ? bd.trailingBanh : 0,
      allocatedKg,
      livePct,
    };
  }
  const singleNganZeroZero =
    !!liveCalc &&
    continuationOpenKienCount === 0 &&
    liveCalc.fullLots === 0 &&
    liveCalc.trailingKienClamped === 0 &&
    liveCalc.trailingBanhClamped === 0;

  const canCreate =
    !!factoryId &&
    selectedNgans.length > 0 &&
    !mixedDayChuyen &&
    !!loaiCsr &&
    !!loaiBanh &&
    !!boc &&
    !!tham &&
    suffix !== null &&
    !tankLock?.error &&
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
        year: lotYear,
        requestedLotCount: requestedLotCount === "" ? null : Number(requestedLotCount),
        carryResolution: pendingCarry ? carryResolution : null,
        continueLotId: pendingCarry && carryResolution === "continue" ? pendingCarry.id : null,
        trailingKienCount: singleNgan && trailingKienCount !== "" ? Number(trailingKienCount) : null,
        trailingBanhCount: singleNgan && isLatexLine && trailingBanhCount !== "" ? Number(trailingBanhCount) : null,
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
      setCarryRefreshTick((t) => t + 1);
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
        const lower = letter.toLowerCase() as KienLetterLower;
        const allocs = lot.kien_allocations?.[lower];
        if (Array.isArray(allocs) && allocs.length > 0) {
          const matchedNgans = new Set<string>();
          for (const e of allocs) {
            if (e.batch_id && targetBatchIds.has(e.batch_id) && e.ngan_id && !matchedNgans.has(e.ngan_id)) {
              matchedNgans.add(e.ngan_id);
              rawItems.push({
                factoryId,
                maLo: lot.ma_lo,
                num: lot.num,
                suffix: lot.suffix,
                kien: letter,
                loaiCsr: lot.loai_csr,
                loaiBanh: lot.loai_banh,
                boc: lot.boc || "",
                nganId: e.ngan_id,
                kienWeightKg: Number(e.kg || lot.kien_weight_kg),
              });
            }
          }
          return;
        }
        const nganId = lot[key] ?? (isThuPham(lot.loai_csr) ? "" : null);
        const assigningBatchId = lot[batchKey];
        if (nganId === null || !assigningBatchId || !targetBatchIds.has(assigningBatchId)) return;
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
    // Tính % lũy kế TOÀN CỤC theo từng ngăn (xếp toàn bộ kiện thật + dự kiến của ngăn theo thứ tự
    // sản xuất year/num/suffix/A→D rồi cộng dồn từ 0) — đảm bảo in lại đợt trước (hoặc sau khi
    // sửa lô / chuyển ngăn) không bao giờ cộng nhầm các lô đứng sau của ngăn vào % của kiện trước.
    const fillLookup = await loadNganLabelFillLookup(token, factoryId, rawItems.map((i) => i.nganId).filter(Boolean));
    rawItems.forEach((item) => {
      const info = fillLookup[item.nganId];
      item.nganMa = item.nganId ? info?.ma_ngan : `Nhiều ${unitLabel.toLowerCase()}`;
      item.nganTen = info?.ten_ngan;
      item.nganFillPercent = info?.pctByMaLoKien[`${item.maLo}|${item.kien}`];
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
      setCarryRefreshTick((t) => t + 1);
      void loadNgans(factoryId);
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
    setCarryRefreshTick((t) => t + 1);
    void loadNgans(factoryId);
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
      setCarryRefreshTick((t) => t + 1);
      void loadNgans(factoryId);
      void loadClosed(factoryId);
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

  const modeTabs = (
    <SegmentedTabs
      value={tab}
      onChange={(k) => {
        setTab(k);
        if (k === "create") setCarryRefreshTick((t) => t + 1);
      }}
      items={[
        { key: "create", label: "Tạo dự đoán", icon: ScanLine },
        ...(canManage
          ? [{ key: "transfer" as const, label: isLatexLine ? "Chuyển hồ dự kiến" : "Chuyển ngăn dự kiến", icon: ArrowRightLeft }]
          : []),
        { key: "history", label: "Lịch sử dự đoán", icon: History },
      ]}
      ariaLabel="Chức năng dự đoán"
    />
  );

  return (
    <div className={`mx-auto min-w-0 max-w-7xl overflow-x-clip space-y-4 px-3 py-4 sm:px-4 sm:py-6 ${moduleThemeClass("forest")}`}>
      <PageHeaderBanner
        theme="forest"
        icon={ScanLine}
        title="Dự đoán số lô thành phẩm"
        subtitle="Chọn ngăn sẽ sản xuất, hệ thống đề xuất dãy số lô và in nhãn QR theo kiện. Ngăn thực tế không đủ ⇒ chuyển dải kiện dự kiến sang ngăn khác."
        action={
          <Link
            href={`/dashboard/product?dc=${encodeURIComponent(lineFilter)}`}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/40 bg-white/15 px-3 py-2 text-sm font-bold text-white hover:bg-white/25"
          >
            <ArrowLeft size={15} /> Thành phẩm
          </Link>
        }
      />

      {lineParam ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <span className={`text-lg font-extrabold ${isLatexLine ? "text-teal-800" : "text-emerald-800"}`}>{lineFilter}</span>
          {modeTabs}
        </div>
      ) : (
        <LineTabs
          className=""
          value={lineFilter}
          onChange={(dc) => {
            setLineFilter(dc);
            setBatches([]);
            setBatchesHasMore(false);
            setSelectedNganIds([]);
            setLoaiCsr("");
            setBoc("");
            setSuffix(null);
            setHistNgans([]);
            setHistCsr([]);
            setClosedLoaiNl([]);
            setClosedGhiChu([]);
            setExpandedBatchId(null);
          }}
          trailing={modeTabs}
        />
      )}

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
                    setSuffix(null);
                    setTham(defaultTham(packaging));
                    setRequestedLotCount("");
                    setTrailingKienCount("");
                    setClosesNganChecked(true);
                    setOverrideStartNum("");
                    setPendingCarry(null);
                    setAbandonedOpenLots([]);
                    setCarryResolution(null);
                    setCarryRefreshTick((t) => t + 1);
                  }}
                  className="min-h-[44px] rounded-xl border border-slate-200 px-5 py-2.5 font-bold text-slate-600 hover:bg-slate-50"
                >
                  Tạo dự đoán khác
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <SegmentedTabs
                value={nl ? "nl" : "ngan"}
                onChange={(k) => setNl(k === "nl")}
                items={[{ key: "ngan", label: `Lô theo ${unitLabel.toLowerCase()}` }, { key: "nl", label: lineFilter === "Mủ nước" ? "Lô ngoại lệ, CSR5" : "Lô ngoại lệ (NL)" }]}
                ariaLabel="Loại lô dự kiến"
              />
              {nl && factoryId ? (
                <NlPanel
                  key={lineFilter}
                  factoryId={factoryId}
                  line={lineFilter}
                  packaging={packaging}
                  csr5={lineFilter === "Mủ nước" ? `${factoryPrefix}5` : undefined}
                  suffixes={suffixOptions}
                  years={yearOptions}
                  year={currentYear2()}
                  token={withFreshTok}
                  onCreated={(id) => {
                    setCreatedBatchIds([id]);
                    void loadHistory(factoryId);
                  }}
                />
              ) : (
            <div className="lg:grid lg:grid-cols-[65fr_35fr] lg:items-start lg:gap-5">
              {/* Cột trái (PC) / trên cùng (mobile): chọn ngăn + thông số lô */}
              <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                <div>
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
                      <label className="mb-1.5 block text-xs font-bold text-slate-600">
                        2. Loại CSR{tankLock?.csr ? <span className="ml-1 font-semibold text-slate-400">· theo {tankLock.label}</span> : null}
                      </label>
                      <select
                        value={loaiCsr}
                        disabled={!!tankLock && !tankLock.csr}
                        onChange={(e) => {
                          setLoaiCsr(e.target.value);
                          setLoaiBanh(getLoaiBanhOptions(e.target.value, grade)[0] || 35);
                          setBoc("");
                        }}
                        className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
                      >
                        <option value="">-- Chọn --</option>
                        {/* Hồ dự kiến L ra được cả 3L, CV60 ra được cả CV50 */}
                        {csrOptions.filter((c) => !tankLock?.csr || sameMainGrade(c, tankLock.csr)).map((c) => (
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
                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-slate-600">Hậu tố mã lô *</label>
                      <select
                        value={suffix ?? SUFFIX_UNSET}
                        disabled={!!tankLock}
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
                      {tankLock && !tankLock.error && (
                        <p className="mt-1 text-xs text-slate-500">
                          Theo nguồn gốc + chứng nhận của {tankLock.label}{tankLock.suffixName ? ` (${tankLock.suffixName})` : ""} — sửa ở form hồ hoặc Cài đặt → Danh mục → Hậu tố lô.
                        </p>
                      )}
                      {tankLock?.error && (
                        <p className="mt-1 text-xs font-semibold text-red-600">{tankLock.error}</p>
                      )}
                      {suffixOptions.length === 0 && (
                        <p className="mt-1 text-xs text-slate-400">
                          Chưa có hậu tố nào trong danh mục — vào Cài đặt → Danh mục → Hậu tố lô để thêm.
                        </p>
                      )}
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-slate-600">Năm lô *</label>
                      <select
                        value={lotYear}
                        onChange={(e) => setLotYear(e.target.value)}
                        className={`w-full min-h-[42px] rounded-xl border px-3 py-2 text-sm font-semibold outline-none focus:border-emerald-500 ${isCustomYear ? "border-amber-400 bg-amber-50/40 text-amber-800" : "border-slate-300"}`}
                      >
                        {yearOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      {isCustomYear && (
                        <p className="mt-1 text-xs font-semibold text-amber-700">
                          Đang dự đoán cho năm 20{lotYear} (khác năm hiện tại)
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
                          Có lô dở dang <span className="font-mono">{pendingCarry.ma_lo}</span>{" "}
                          {(() => {
                            const openLabel = getPendingCarryOpenLabel(pendingCarry, activeMaxPerKien);
                            return openLabel ? `(còn kiện ${openLabel}) ` : "";
                          })()}
                          đang chờ nối tiếp cùng CSR/bành/hậu tố/năm này.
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

                    {!pendingCarry && abandonedOpenLots.length > 0 && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs">
                        <div className="mb-1.5 font-bold text-amber-800">
                          Có lô cũ từng bỏ qua nhưng vẫn còn kiện trống cùng CSR/bành/hậu tố/năm:
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {abandonedOpenLots.slice(0, 5).map((lot) => {
                            const openLabel = getPendingCarryOpenLabel(lot, activeMaxPerKien);
                            return (
                              <button
                                key={lot.id}
                                type="button"
                                onClick={() => {
                                  setPendingCarry(lot);
                                  setCarryResolution("continue");
                                }}
                                className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 font-bold text-amber-800 hover:bg-amber-100"
                              >
                                Nối tiếp {lot.ma_lo} (còn {openLabel})
                              </button>
                            );
                          })}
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
                        <div className="flex flex-wrap items-center gap-3">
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
                          {suffix !== null && (
                            <span className="font-mono text-sm font-bold text-slate-700">
                              → {buildMaLo(Number(overrideStartNum) || overrideStartNumSuggested || 1, suffix, lotYear)}
                            </span>
                          )}
                        </div>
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
                            ? isLatexLine
                              ? `Hồ đã chọn không còn đủ quy khô để tạo thêm dù chỉ 1 bành (còn khả dụng ~${Math.round(preview.availableKg)} kg, cần tối thiểu ~${preview.loaiBanh} kg/bành).`
                              : `Ngăn đã chọn không còn đủ dung lượng để tạo thêm dù chỉ 1 kiện (còn khả dụng ~${Math.round(preview.availableKg)} kg, cần tối thiểu ~${Math.round(preview.kienWeightKg)} kg/kiện).`
                            : isLatexLine
                              ? `Đề xuất tối đa (105% QK hồ): ${format3TierSummary(preview.suggestedLotCount, preview.suggestedTrailingKien, preview.suggestedTrailingBanh)} (KL kiện ${Math.round(preview.kienWeightKg).toLocaleString("vi-VN")} kg = ${preview.maxPerKien} bành × ${preview.loaiBanh} kg, khả dụng ${Math.round(preview.availableKg).toLocaleString("vi-VN")} kg qua ${selectedNgans.length} hồ)`
                              : preview.suggestedLotCount > 0
                                ? `Đề xuất tối đa (ước tính): ${preview.suggestedLotCount} lô (KL kiện ~${Math.round(preview.kienWeightKg)} kg, tổng khả dụng ~${Math.round(preview.availableKg)} kg qua ${selectedNgans.length} ngăn)`
                                : `Chưa đủ dung lượng cho 1 lô đầy đủ (4 kiện), nhưng vẫn có thể tạo lô lẻ dưới 4 kiện (khả dụng ~${Math.round(preview.availableKg)} kg, ~${Math.round(preview.availableKg / preview.kienWeightKg)} kiện).`}
                        </div>
                        {!outOfCapacity && singleNgan && liveCalc && (
                          <div className="mt-1 text-xs font-bold text-emerald-700">
                            {isLatexLine
                              ? `Tỷ lệ hồ sau khi tạo: ~${liveCalc.livePct.toFixed(1)}% (${Math.round(liveCalc.allocatedKg).toLocaleString("vi-VN")} kg · hạn mức dự đoán ≤ 105% QK hồ)`
                              : `Tỷ lệ ngăn sau khi tạo: ~${liveCalc.livePct.toFixed(1)}% (mục tiêu 100-105%)`}
                          </div>
                        )}
                        {(() => {
                          // Phân rã sức chứa (2026-12-12): phần nối tiếp lô dở dang nằm TRONG sức chứa hồ, tách riêng với lô mới.
                          const fmt = (v: number) => Math.round(v).toLocaleString("vi-VN");
                          const newLotsKg =
                            preview.suggestedLotCount * preview.lotWeightKg +
                            preview.suggestedTrailingKien * preview.kienWeightKg +
                            banhToKg(preview.suggestedTrailingBanh, preview.loaiBanh);
                          const unit = isLatexLine ? "hồ" : "ngăn";
                          return (
                            <div className="mt-2 space-y-0.5 rounded-lg border border-emerald-200 bg-white/70 px-3 py-2 text-xs text-slate-700">
                              <div>Trần dự đoán {unit}{isLatexLine ? " (105% QK)" : ` (${Math.round(preview.capRatio * 100)}%)`}: <b>{fmt(preview.capKg)} kg</b></div>
                              {preview.existingRealKg > 0 && <div>− Thành phẩm đã quét vào {unit}: {fmt(preview.existingRealKg)} kg</div>}
                              {preview.predictedKg > 0 && <div>− Đã dự kiến ở đợt trước: {fmt(preview.predictedKg)} kg</div>}
                              {preview.reservedKg > 0 && <div>− Giữ chỗ phần còn thiếu của lô dở dang: {fmt(preview.reservedKg)} kg</div>}
                              {preview.continuationKg > 0 && pendingCarry && (
                                <div className="font-semibold text-amber-700">
                                  − Tiếp tục lô <span className="font-mono">{pendingCarry.ma_lo}</span>{" "}
                                  ({getPendingCarryOpenLabel(pendingCarry, activeMaxPerKien) || `${continuationOpenKienCount} kiện`}):{" "}
                                  {fmt(preview.continuationKg)} kg — vào <span className="font-mono">{ngansById.get(orderedNganIds[0])?.ma_ngan}</span>
                                </div>
                              )}
                              <div>= Còn cho lô mới: <b>{fmt(preview.availableKg)} kg</b>{newLotsKg > 0 && <> → lô mới tối đa {fmt(newLotsKg)} kg</>}</div>
                              {preview.continuationKg > 0 && (
                                <div className="font-semibold text-emerald-800">
                                  Tổng dự kiến lần này: {fmt(preview.continuationKg + newLotsKg)} kg (gồm phần tiếp tục lô dở dang)
                                </div>
                              )}
                            </div>
                          );
                        })()}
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
                            {singleNgan && isLatexLine && liveCalc && (
                              <div>
                                <label className="mb-1 block text-xs font-bold text-emerald-700">
                                  Bành lẻ cuối (0–{preview.maxPerKien - 1})
                                </label>
                                <div className="flex min-h-[38px] items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setTrailingBanhCount(Math.max(0, liveCalc!.trailingBanhClamped - 1))}
                                    disabled={liveCalc.trailingBanhClamped <= 0}
                                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-300 bg-white font-bold text-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    −
                                  </button>
                                  <input
                                    type="number"
                                    min={0}
                                    max={liveCalc.maxTrailingBanh}
                                    value={liveCalc.trailingBanhClamped}
                                    onChange={(e) => {
                                      const raw = e.target.value === "" ? 0 : Math.floor(Number(e.target.value));
                                      setTrailingBanhCount(
                                        Number.isFinite(raw) ? Math.max(0, Math.min(liveCalc!.maxTrailingBanh, raw)) : 0,
                                      );
                                    }}
                                    className="w-16 min-h-[32px] rounded-lg border border-emerald-300 bg-white px-2 py-1 text-center font-mono text-sm font-bold text-slate-800 outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setTrailingBanhCount(Math.min(liveCalc!.maxTrailingBanh, liveCalc!.trailingBanhClamped + 1))
                                    }
                                    disabled={liveCalc.trailingBanhClamped >= liveCalc.maxTrailingBanh}
                                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-300 bg-white font-bold text-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    +
                                  </button>
                                </div>
                                <div className="mt-0.5 text-[11px] text-emerald-700/80">
                                  tối đa {liveCalc.maxTrailingBanh} bành (~{Math.round(banhToKg(liveCalc.trailingBanhClamped, preview.loaiBanh)).toLocaleString("vi-VN")} kg)
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                        {singleNganZeroZero && (
                          <div className="mt-2 text-xs font-bold text-red-600">
                            {isLatexLine
                              ? `0 lô, 0 kiện và 0 bành — không có gì để tạo. Tăng "Số lô muốn in", "Kiện lẻ cuối" hoặc "Bành lẻ cuối".`
                              : `0 lô đầy đủ và 0 kiện lẻ — không có gì để tạo. Tăng "Số lô muốn in" hoặc "Kiện lẻ cuối".`}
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
            dayChuyen={lineFilter}
            onPrintBatches={(ids, size) => handleReprintBatch(ids, size)}
            onDone={() => {
              setCarryRefreshTick((t) => t + 1);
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

          {lineClosedNgans.length > 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <button
                type="button"
                onClick={() => setClosedOpen((v) => !v)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
              >
                <span className="flex items-center gap-2 text-sm font-bold text-slate-700">
                  <Lock size={15} className="text-slate-500" /> {unitLabel} đã đóng dự kiến ({lineFilter})
                  <StatusBadge tone="draft" label={String(lineClosedNgans.length)} size="xs" />
                </span>
                <span className="text-xs font-bold text-mod-800">{closedOpen ? "Thu gọn ▲" : "Xem ▼"}</span>
              </button>
              {closedOpen && (() => {
                const loaiNlOpts = [...new Set(lineClosedNgans.map((n) => n.loai_nl).filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi"));
                const ghiChuOpts = [...new Set(lineClosedNgans.map((n) => (n.ghi_chu || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi"));
                const filteredClosed = lineClosedNgans.filter((n) => {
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
                          placeholder={`Mã / tên ${unitLabel.toLowerCase()}...`}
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
                        <label className="mb-1 block text-[11px] font-bold text-slate-500">Mã nguồn gốc</label>
                        <FilterMultiSelect
                          options={ghiChuOpts}
                          selected={closedGhiChu}
                          onChange={setClosedGhiChu}
                          placeholder="Tất cả mã nguồn gốc"
                          searchPlaceholder="Tìm mã nguồn gốc..."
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
                          Xóa lọc ({filteredClosed.length}/{lineClosedNgans.length})
                        </button>
                      </div>
                    </div>
                    <ResponsiveTableWrapper>
                      <table className="enterprise-table dense min-w-[760px]">
                        <thead>
                          <tr>
                            <th>{unitLabel}</th>
                            <th>Từ – Đến ngày</th>
                            <th>Loại NL</th>
                            <th>Mã nguồn gốc</th>
                            <th>Trạng thái {unitLabel.toLowerCase()}</th>
                            <th>Đóng dự kiến lúc</th>
                            <th className="text-right">Thao tác</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredClosed.length === 0 ? (
                            <ListState kind="empty" message={`Không có ${unitLabel.toLowerCase()} đã đóng nào khớp bộ lọc.`} asRow colSpan={7} />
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
              <label className="mb-1 block text-xs font-bold text-slate-600">{unitLabel}</label>
              <FilterMultiSelect
                options={[...new Map([...lineNgans, ...lineClosedNgans].map((n) => [n.id, n.ma_ngan])).keys()]}
                selected={histNgans}
                onChange={setHistNgans}
                labels={Object.fromEntries([...lineNgans, ...lineClosedNgans].map((n) => [n.id, n.ma_ngan]))}
                placeholder="Tất cả"
                searchPlaceholder={`Tìm ${unitLabel.toLowerCase()}...`}
                fullWidth
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">Loại CSR</label>
              <FilterMultiSelect
                options={[...new Set([...csrOptions, NGOAI_LE_CSR, ...lineBatches.map((b) => b.loai_csr)])]}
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
                <option value="chuyen_ngan">{isLatexLine ? "Chuyển hồ" : "Chuyển ngăn"}</option>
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
                  <th>{unitLabel}</th>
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
                ) : lineBatches.length === 0 && batchesLoading ? (
                  <ListState kind="loading" asRow colSpan={7} />
                ) : lineBatches.length === 0 ? (
                  <ListState kind="empty" message="Chưa có đợt dự đoán nào khớp bộ lọc." asRow colSpan={7} />
                ) : (
                  lineBatches.map((batch) => (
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
                                      const lower = letter.toLowerCase() as "a" | "b" | "c" | "d";
                                      const allocs = lot.kien_allocations?.[lower];
                                      if (Array.isArray(allocs) && allocs.length > 0) {
                                        return (
                                          <td key={letter} className="text-center text-xs">
                                            {allocs.map((entry, idx) => {
                                              const isMine = entry.batch_id === batch.id;
                                              return (
                                                <span key={`${entry.ngan_id}-${idx}`}>
                                                  {idx > 0 ? <span className="text-slate-400"> + </span> : null}
                                                  <span className={isMine ? "font-bold text-slate-800" : "text-slate-400"}>
                                                    {nganMaOf(entry.ngan_id)} ({entry.banh}b)
                                                  </span>
                                                </span>
                                              );
                                            })}
                                          </td>
                                        );
                                      }
                                      const nid = lot[key];
                                      const mine = lot[batchKey] === batch.id;
                                      const ma = nid ? nganMaOf(nid) : null;
                                      return (
                                        <td key={letter} className={`text-center text-xs ${mine ? "font-bold text-slate-800" : "text-slate-400"}`}>
                                          {ma || (isThuPham(lot.loai_csr) ? "Lấy ở thùng" : (lot.unassignable_kien || []).map((x) => x.toUpperCase()).includes(letter) ? "Đã có" : "—")}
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
                                        {canManage && lot.trang_thai !== "Hủy" && !isThuPham(lot.loai_csr) && (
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
                        <div className="font-mono font-bold">{batch.ngans?.ma_ngan || (isThuPham(batch.loai_csr) ? `Nhiều ${unitLabel.toLowerCase()}` : "—")}</div>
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
                        {batch.year ? <span className="font-mono font-bold text-slate-600"> · /{batch.year}</span> : null}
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
                ["Năm lô", `20${lotYear} (/${lotYear})`],
                [
                  "Số lô",
                  requestedLotCount === ""
                    ? isLatexLine && preview
                      ? `Tối đa (${format3TierSummary(preview.suggestedLotCount, preview.suggestedTrailingKien, preview.suggestedTrailingBanh)})`
                      : `Tối đa theo đề xuất${preview ? ` (~${preview.suggestedLotCount} lô)` : ""}`
                    : `${requestedLotCount} lô`,
                ],
                ...(singleNgan && liveCalc ? [["Kiện lẻ cuối", String(liveCalc.trailingKienClamped)]] : []),
                ...(singleNgan && isLatexLine && liveCalc && preview
                  ? [
                      [
                        "Bành lẻ cuối",
                        `${liveCalc.trailingBanhClamped} bành (${Math.round(banhToKg(liveCalc.trailingBanhClamped, preview.loaiBanh)).toLocaleString("vi-VN")} kg)`,
                      ],
                    ]
                  : []),
                ...(pendingCarry
                  ? [
                      [
                        "Lô dở dang",
                        carryResolution === "continue"
                          ? `Tiếp tục ${pendingCarry.ma_lo}`
                          : `Bỏ qua, bắt đầu lô mới${overrideStartNum ? ` từ ${buildMaLo(Number(overrideStartNum), suffix ?? "", lotYear)}` : ""}`,
                      ],
                    ]
                  : overrideStartNum
                    ? [["Số lô bắt đầu", buildMaLo(Number(overrideStartNum), suffix ?? "", lotYear)]]
                    : []),
                ...(singleNgan && liveCalc
                  ? [[`Tỷ lệ ${isLatexLine ? "hồ" : "ngăn"} sau khi tạo`, `~${liveCalc.livePct.toFixed(1)}%`]]
                  : []),
                [`Đánh dấu ${isLatexLine ? "hồ" : "ngăn"} đã dự kiến xong`, closesNganChecked ? "Có" : "Không"],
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
              Xóa đợt dự đoán <span className="font-mono font-bold">{deleteConfirmBatch.ngans?.ma_ngan || "Ngoại lệ"} — {deleteConfirmBatch.loai_csr}/{deleteConfirmBatch.loai_banh}</span> tạo lúc{" "}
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
