"use client";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { authFetch } from "@/lib/auth-fetch";
import {
  DailyReportPreviewBar,
  ShiftReportPreviewBar,
} from "@/app/dashboard/product/confirm/shift-report-preview-bar";
import {
  buildDailyReport,
  loadReportLockState,
  openReportSnapshot,
  openShiftReport,
  loadShiftReportLines,
  prepareDailyReport,
  type DailyReportBundle,
  type DailyReportDraft,
  type ReportSnapshotInfo,
  type ShiftReportBundle,
} from "@/app/dashboard/product/confirm/report-bundle";
import {
  DEFAULT_PACKAGING,
  defaultBoc,
  defaultPallet,
  defaultTham,
  mergeWithLegacy,
  normalizeTham,
  resolvePalletOptions,
  resolveThamOptions,
  type PackagingConfig,
} from "@/lib/product-packaging";
import { loadPackagingConfig } from "@/lib/product-packaging-client";
import { loadPalletComponents } from "@/lib/pallet-components-client";
import { DEFAULT_PALLET_COMPONENTS, type PalletComponentsConfig } from "@/lib/pallet-components";
import {
  lotNapByKien,
  lotNapTotalAfter,
  MAX_NAP_PER_LOT,
  NAP_KIENS,
  palletNeedsNap,
  parseNapMap,
  type NapKien,
  type NapMap,
} from "@/lib/pallet-nap";
import { DayEntriesModal } from "@/app/dashboard/product/_components/day-entries-modal";
import { loadIsPlantDirector } from "@/app/dashboard/product/confirm/actions";
import { NapKienPicker } from "@/app/dashboard/product/_components/nap-kien-picker";
import { useNapLimitConfirm } from "@/app/dashboard/product/_components/nap-limit-banner";
import {
  banhToKg,
  buildMaLo,
  dayChuyenForCsr,
  getBocsForLoaiCSR as getBocsForLoaiCSRFromConfig,
  getLoaiBanhConfig as getLoaiBanhConfigFromConfig,
  getLoaiBanhOptions as getLoaiBanhOptionsFromConfig,
  getLoaiCSRByDayChuyen as getLoaiCSRByDayChuyenFromConfig,
} from "@/lib/product-lot-config";
import { isThuMuaSuffix, THU_MUA_NOTE, type LotSuffixRow } from "@/lib/lot-source";
import { promoteReadyLatexTanks } from "@/lib/latex/tanks-client";
import { storageUnitLabel } from "@/lib/storage-status";
import { isThuPham } from "@/lib/ngoai-le";
import { resolveFactoryPrefix, type GradeConfig } from "@/lib/product-grade";
import { loadGradeConfig } from "@/lib/product-grade-client";
import { ReasonConfirmBanner } from "@/app/dashboard/product/_components/reason-confirm-banner";
import { DailyReportInputForm } from "@/app/dashboard/product/confirm/daily-report-input-form";
import type { DailyReportInputs } from "@/app/dashboard/product/confirm/daily-report-pdf";
import {
  getActiveFactoryId,
  getFreshAuthSession,
  hasPermission,
  hydrateActiveSession,
  type SessionUser,
} from "@/lib/auth";
import {
  adminUpdateLotTransaction,
  deleteLotTransaction,
  loadSkKienAvailability,
  performSangKienThayBoc,
  saveDateHeaderEdits,
  saveLotTransaction,
  loadLotNapStates,
  type SkKienAvailability,
  type SkKienKey,
} from "@/app/dashboard/product/actions";
import {
  loadActiveShiftLocks,
  type ActiveShiftLock,
} from "@/app/dashboard/product/shift-lock";
import {
  dedupeLotsByMaLo,
  normalizeLotCode,
  normalizeLotStatus,
} from "@/app/dashboard/product/shared";
import { loadRequiredNotes } from "@/lib/required-notes";
import { getFactoryTodayISO } from "@/lib/date-utils";
import { EMPTY_NOTE_FILTER, matchesNoteFilterMulti } from "@/lib/note-filter";
import { FilterMultiSelect } from "@/app/dashboard/_components/filter-multi-select";
import { FilterBar } from "@/app/dashboard/_components/filter-bar";
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper";
import { ModalShell } from "@/app/dashboard/_components/modal-shell";
import { RequiredNoteSelect } from "@/app/dashboard/_components/required-note-select";
import { KpiLinkPrompt } from "@/app/dashboard/_components/kpi-link-prompt";
import {
  InventoryImageUploadGroup,
} from "@/app/dashboard/inventory/_components/inventory-image-upload";
import {
  deriveStorageStatus,
  isProductSelectableStorageStatus,
  normalizeStorageStatus,
  STORAGE_STATUS_IN_PRODUCTION,
  STORAGE_STATUS_PRODUCED,
} from "@/lib/storage-status";
import {
  FileOutput,
  Plus,
  Search,
  X,
  ChevronLeft,
  Edit2,
  Package,
  CheckCircle,
  Clock,
  Layers,
  Weight,
  AlertTriangle,
  Lock,
  ArrowLeftRight,
  MoveRight,
  RefreshCw,
  Minus,
  Wand2,
  FileDown,
  ClipboardList,
  Loader2,
  ScanLine,
  Flame,
  ShieldCheck,
} from "lucide-react";
import { LineTabs } from "@/app/dashboard/_components/doc-ui/line-tabs";
import { PageHeaderBanner } from "@/app/dashboard/_components/page-header-banner";
import { QrScanButton, QrScanPortal } from "@/app/dashboard/_components/qr-scan-portal";
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge";
import { moduleThemeClass } from "@/app/dashboard/_components/doc-ui/module-theme";
import { StatCard, StatGrid } from "@/app/dashboard/_components/doc-ui/stat-card";
import { DateGroupHead, DateGroupRow } from "@/app/dashboard/_components/doc-ui/date-group-card";
import { ExpandAllToggle } from "@/app/dashboard/_components/doc-ui/expandable-row";
import { RowAction } from "@/app/dashboard/_components/doc-ui/row-action";
import { IconAction } from "@/app/dashboard/_components/doc-ui/icon-action";
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state";
import { PageBackgroundMotif } from "@/app/dashboard/_components/page-background-motif";

// Types
type Lot = {
  id: string;
  factory_id?: string;
  ma_lo: string;
  num: number;
  suffix: string;
  year: string;
  ngay_sx: string;
  ngay_ht?: string | null;
  ca: string;
  ngan_id: string | null;
  day_chuyen: string;
  loai_csr: string;
  loai_banh: number;
  boc: string;
  tham: string;
  pallet: string[];
  chi_thi: string;
  kien_a: number;
  kien_b: number;
  kien_c: number;
  kien_d: number;
  tong_banh: number;
  tong_kg: number;
  trang_thai: string;
  ghi_chu: string;
  ghi_chu_quet?: string | null;
  image_url_1?: string;
  image_url_2?: string;
  image_code_1?: string;
  image_code_2?: string;
  created_at?: string;
  updated_at?: string;
  ngans?: { ten_ngan: string; ma_ngan: string; loai_nl: string };
  lot_transactions?: LotTransaction[];
};

type LotTransaction = {
  id: string;
  lot_id: string;
  ngan_id: string;
  ca: string;
  ngay_nhap: string;
  kien_a: number;
  kien_b: number;
  kien_c: number;
  kien_d: number;
  so_banh: number;
  so_kg: number;
  // Bọc/pallet/chỉ thị theo giao dịch — sau Thay bọc/Sang kiện tròn kiện có thể khác bản chụp của lô.
  boc?: string | null;
  pallet?: string[] | null;
  chi_thi?: string | null;
  // GĐ3B: nắp theo kiện {"a":"nap_sat"}.
  nap?: Record<string, string> | null;
  ghi_chu_quet?: string | null;
  created_at?: string;
};

type Ngan = {
  id: string;
  ten_ngan: string;
  ma_ngan: string;
  tong_kho: number;
  trang_thai: string;
  ngay_bd: string;
  loai_nl: string;
  chung_nhan: string;
  ngay_kt: string;
  /** Hồ hỗn hợp Mủ nước (migration 20261251) */
  la_ho?: boolean | null;
};

type SuffixItem = {
  code: string;
  name: string;
  nguon: string;
  chung_nhan: string;
};

type SessionHeader = {
  year: string;
  ngay_sx: string;
  day_chuyen: string;
  so_ca: 1 | 2 | 3;
  ngan_id: string;
  suffix: string;
  loai_csr: string;
  loai_banh: number;
  boc: string;
  tham: string;
  chi_thi: string;
  pallet: string[];
  ghi_chu: string;
  image_url_1: string;
  image_url_2: string;
  image_code_1: string;
  image_code_2: string;
};

type LotDraft = {
  num: number;
  role: "dau" | "giua" | "cuoi" | "single";
  kien_a: number;
  kien_b: number;
  kien_c: number;
  kien_d: number;
  prev_a: number;
  prev_b: number;
  prev_c: number;
  prev_d: number;
  locked_a: boolean;
  locked_b: boolean;
  locked_c: boolean;
  locked_d: boolean;
  is_continuation: boolean;
  existing_id?: string;
  is_already_completed?: boolean;
  tong_banh: number;
  tong_kg: number;
  trang_thai: string;
};

type CaBlock = {
  id: string;
  ngan_id: string;
  from_num: number;
  to_num: number;
  loai_csr: string;
  loai_banh: number;
  boc: string;
  tham: string;
  pallet: string[];
  // GĐ3B: nắp theo kiện, áp cho mọi lô của block (chỉ kiện có bành nhập mới).
  nap?: NapMap;
  lots: LotDraft[];
};

type CaSection = {
  ca: "A" | "B" | "C";
  blocks: CaBlock[];
};

type EditForm = {
  ma_lo: string;
  num: number;
  suffix: string;
  year: string;
  ngay_sx: string;
  ca: string;
  ngan_id: string;
  day_chuyen: string;
  loai_csr: string;
  loai_banh: number;
  boc: string;
  tham: string;
  pallet: string[];
  chi_thi: string;
  kien_a: number;
  kien_b: number;
  kien_c: number;
  kien_d: number;
  tong_banh: number;
  tong_kg: number;
  trang_thai: string;
  ghi_chu: string;
  // GĐ3B: nắp của giao dịch đang sửa.
  nap?: NapMap;
};

type DateEditHeaderForm = {
  ngay_sx: string;
  suffix: string;
  chi_thi: string;
  ghi_chu: string;
  image_url_1: string;
  image_url_2: string;
  image_code_1: string;
  image_code_2: string;
};

type EditTransactionContext = {
  transactionId: string;
  before_a: number;
  before_b: number;
  before_c: number;
  before_d: number;
  before_banh: number;
  after_a: number;
  after_b: number;
  after_c: number;
  after_d: number;
  after_banh: number;
};

type PostSaveReadyNgan = {
  id: string;
  ten_ngan: string;
  ma_ngan: string;
  projectedKg: number;
  tong_kho: number;
  projectedPct: number;
};

type CreateRangeConflict = {
  blockId: string;
  ca: string;
  blockIndex: number;
  lotCodes: string[];
};

const EDIT_KIEN_KEYS = ["kien_a", "kien_b", "kien_c", "kien_d"] as const;
const EDIT_KIEN_LABELS = ["A", "B", "C", "D"] as const;
const MAX_PRODUCT_IMAGE_COUNT = 2;

function getEditContextOtherTotals(context: EditTransactionContext | null) {
  return {
    other_a: (context?.before_a || 0) + (context?.after_a || 0),
    other_b: (context?.before_b || 0) + (context?.after_b || 0),
    other_c: (context?.before_c || 0) + (context?.after_c || 0),
    other_d: (context?.before_d || 0) + (context?.after_d || 0),
    other_banh: (context?.before_banh || 0) + (context?.after_banh || 0),
  };
}

function getEditFieldMax(
  key: (typeof EDIT_KIEN_KEYS)[number],
  values: Pick<EditForm, "kien_a" | "kien_b" | "kien_c" | "kien_d">,
  cfg: ReturnType<typeof getLoaiBanhConfig>,
  context: EditTransactionContext | null,
) {
  const otherTotals = getEditContextOtherTotals(context);
  const occupiedByOtherTransactions =
    key === "kien_a"
      ? otherTotals.other_a
      : key === "kien_b"
        ? otherTotals.other_b
        : key === "kien_c"
          ? otherTotals.other_c
          : otherTotals.other_d;
  const perKienRemaining = Math.max(
    0,
    cfg.max_per_kien - occupiedByOtherTransactions,
  );
  const currentFieldValue = values[key];
  const currentLotWithoutField =
    values.kien_a + values.kien_b + values.kien_c + values.kien_d - currentFieldValue;
  const lotRemainingForField = Math.max(
    0,
    cfg.lo_tron - otherTotals.other_banh - currentLotWithoutField,
  );
  return Math.min(perKienRemaining, lotRemainingForField);
}

type LotContribution = Lot & {
  uid: string;
  transaction_id?: string;
  tong_banh_cua_ca: number;
  tong_kg_cua_ca: number;
  locked_a?: boolean;
  locked_b?: boolean;
  locked_c?: boolean;
  locked_d?: boolean;
  disp_a: number;
  disp_b: number;
  disp_c: number;
  disp_d: number;
};

type ContribDisplayGroupNgan = { main: string; sub: string | null };

type ContribDisplayGroup = {
  key: string;
  uids: string[];
  lotId: string;
  maLo: string;
  loaiCsr: string;
  boc: string;
  tongBanhCuaCa: number;
  tongKgCuaCa: number;
  dispA: number;
  dispB: number;
  dispC: number;
  dispD: number;
  trangThai: string;
  nganList: ContribDisplayGroupNgan[];
  ghiChuQuetList: string[];
};

// Dồn các dòng giao dịch (mỗi dòng = 1 kiện quét QR, hoặc 1 phiên nhập tay nhiều kiện) cùng lô +
// pallet + loại bành + chủng loại (CSR) + bọc thành 1 dòng hiển thị trong bảng "Danh sách" — mirror
// đúng cách gộp "Đang chờ gửi" ở confirm/page.tsx (groupPendingDrafts). CHỈ gộp ở tầng hiển thị:
// contributions/filteredContribs/groupedByDateAndCa/stats/dorDangCountByNganId và mọi cảnh báo khác
// vẫn tính trên dữ liệu gốc từng giao dịch, không đổi — hàm này chỉ nhận vào 1 mảng đã lọc sẵn
// (caContribs) và trả về nhóm hiển thị, không ghi ngược lại state nào.
function groupContributionsForDisplay(
  caContribs: LotContribution[],
  resolveNganLabel: (c: LotContribution) => ContribDisplayGroupNgan,
): ContribDisplayGroup[] {
  const map = new Map<
    string,
    {
      uids: string[];
      lotId: string;
      maLo: string;
      loaiCsr: string;
      boc: string;
      tongBanhCuaCa: number;
      tongKgCuaCa: number;
      dispA: number;
      dispB: number;
      dispC: number;
      dispD: number;
      // Trạng thái THẬT của lô chỉ nằm trên đúng 1 contribution (giao dịch cuối cùng của lô — xem
      // contributions useMemo, các giao dịch còn lại luôn hiện "Dở dang"). Group ưu tiên hiển thị
      // đúng trạng thái thật nếu có bất kỳ thành viên nào mang nó.
      trangThaiReal: string | null;
      nganKeys: string[];
      nganByKey: Map<string, ContribDisplayGroupNgan>;
      ghiChuQuetSet: Set<string>;
    }
  >();
  for (const c of caContribs) {
    const palletKey = [...(c.pallet || [])].sort().join(",");
    const nganLabel = resolveNganLabel(c);
    const nganKey = `${c.ngan_id || ""}||${nganLabel.main}||${nganLabel.sub || ""}`;
    const key = `${c.ma_lo}||${c.loai_csr}||${c.loai_banh}||${c.boc || ""}||${palletKey}||${nganKey}`;
    const isRealStatus = normalizeLotStatus(c.trang_thai) !== "Dở dang";
    const noteText = String(c.ghi_chu_quet || "").trim();
    const existing = map.get(key);
    if (existing) {
      existing.uids.push(c.uid);
      existing.tongBanhCuaCa += c.tong_banh_cua_ca;
      existing.tongKgCuaCa += c.tong_kg_cua_ca;
      existing.dispA += c.disp_a || 0;
      existing.dispB += c.disp_b || 0;
      existing.dispC += c.disp_c || 0;
      existing.dispD += c.disp_d || 0;
      if (isRealStatus) existing.trangThaiReal = c.trang_thai;
      if (noteText) existing.ghiChuQuetSet.add(noteText);
      if (!existing.nganByKey.has(nganKey)) {
        existing.nganKeys.push(nganKey);
        existing.nganByKey.set(nganKey, nganLabel);
      }
    } else {
      const ghiChuQuetSet = new Set<string>();
      if (noteText) ghiChuQuetSet.add(noteText);
      map.set(key, {
        uids: [c.uid],
        lotId: c.id,
        maLo: c.ma_lo,
        loaiCsr: c.loai_csr,
        boc: c.boc || "",
        tongBanhCuaCa: c.tong_banh_cua_ca,
        tongKgCuaCa: c.tong_kg_cua_ca,
        dispA: c.disp_a || 0,
        dispB: c.disp_b || 0,
        dispC: c.disp_c || 0,
        dispD: c.disp_d || 0,
        trangThaiReal: isRealStatus ? c.trang_thai : null,
        nganKeys: [nganKey],
        nganByKey: new Map([[nganKey, nganLabel]]),
        ghiChuQuetSet,
      });
    }
  }
  return [...map.entries()].map(([key, g]) => ({
    key,
    uids: g.uids,
    lotId: g.lotId,
    maLo: g.maLo,
    loaiCsr: g.loaiCsr,
    boc: g.boc,
    tongBanhCuaCa: g.tongBanhCuaCa,
    tongKgCuaCa: g.tongKgCuaCa,
    dispA: g.dispA,
    dispB: g.dispB,
    dispC: g.dispC,
    dispD: g.dispD,
    trangThai: g.trangThaiReal || "Dở dang",
    nganList: g.nganKeys.map((k) => g.nganByKey.get(k)!),
    ghiChuQuetList: [...g.ghiChuQuetSet],
  }));
}

type LotSeries = {
  loai_csr: string;
  suffix: string;
  year: string;
};

// Sang kiện / Thay bọc "tròn kiện": kien_x = số bành của kiện nếu được chọn đổi, 0 nếu không.
// avail = null khi đang tải; kiện chỉ chọn được nếu đã có bành và CHƯA gán đơn xuất bành nào.
type SkPendingLot = {
  lot: Lot;
  kien_a: number;
  kien_b: number;
  kien_c: number;
  kien_d: number;
  avail: SkKienAvailability | null;
};

const SK_KIEN_KEYS: SkKienKey[] = ["a", "b", "c", "d"];
const skKienSelectable = (p: SkPendingLot, k: SkKienKey) =>
  !!p.avail && p.avail[k].produced > 0 && p.avail[k].assigned === 0;

type SkLotBreakdown = {
  a: number;
  b: number;
  c: number;
  d: number;
  tong_banh: number;
  tong_kg: number;
};

type SkLotSnapshot = {
  id?: string | null;
  ma_lo: string;
  boc: string | null;
  pallet: string[];
  kien: SkLotBreakdown;
  trang_thai?: string | null;
};

type SkHistoryLotDetail = {
  id?: string;
  ma_lo: string;
  converted?: { a?: number; b?: number; c?: number; d?: number };
  source_snapshot?: SkLotSnapshot | null;
  moved_snapshot?: SkLotSnapshot | null;
  residual_snapshot?: SkLotSnapshot | null;
  moved_breakdown?: SkLotBreakdown | null;
  residual_breakdown?: SkLotBreakdown | null;
  split?: boolean;
  residual_action?: "created" | "existing" | "none";
  actor_id?: string | null;
  actor_name?: string | null;
  actor_username?: string | null;
};

type SkHistoryRow = {
  id: string;
  ngay: string;
  loai: string | null;
  chung_loai: string | null;
  from_boc: string | null;
  to_boc: string | null;
  from_pallet: string | null;
  to_pallet: string | null;
  lots: SkHistoryLotDetail[];
  created_at: string | null;
};

type ErrorWithDigest = Error & { digest?: string };

// Constants
const CA_OPTS = ["A", "B", "C"] as const;
const TRANG_THAI_OPTS = ["Ho\u00e0n th\u00e0nh", "D\u1edf dang", "Xu\u1ea5t h\u00e0ng"];
const DAY_CHUYEN_TAP = "Mủ tạp";
const DAY_CHUYEN_NUOC = "Mủ nước";
const STANDARD_NGAN_MAX = 24;
const PRODUCTION_READY_MIN_PCT = 100;
const PRODUCTION_READY_MAX_PCT = 110;
const PRODUCTION_PCT_EPSILON = 0.0001;

function foldText(value?: string | null) {
  return (value || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase();
}

function normalizeDayChuyen(value?: string | null) {
  const v = foldText(value);
  if (v.includes("nuoc")) return DAY_CHUYEN_NUOC;
  return DAY_CHUYEN_TAP;
}

function normalizeLoaiNl(value?: string | null) {
  const v = foldText(value);
  if (v.includes("nuoc")) return DAY_CHUYEN_NUOC;
  if (v.includes("tap")) return DAY_CHUYEN_TAP;
  return value || "";
}

function getValidLoaiNlOptions(dayChuyenVal: string) {
  return normalizeDayChuyen(dayChuyenVal) === DAY_CHUYEN_TAP
    ? [
        "Mủ chén",
        "Mủ đông chén",
        "Mủ đông khối",
        "Mủ dây",
        "Mủ dơ",
        "Mủ tạp",
      ]
    : ["Mủ nước"];
}

function normalizeNganCode(value?: string | null) {
  return foldText(value).replace(/\s+/g, "");
}

function getStandardNganNumber(ngan: Pick<Ngan, "ten_ngan" | "ma_ngan">): number | null {
  const candidates = [ngan.ma_ngan, ngan.ten_ngan];
  for (const candidate of candidates) {
    const match = normalizeNganCode(candidate).match(/^n(\d{1,2})$/);
    if (!match) continue;
    const num = Number(match[1]);
    if (num >= 1 && num <= STANDARD_NGAN_MAX) return num;
  }
  return null;
}

function getResolvedProductNganStatus(ngan: Pick<Ngan, "ngay_bd" | "ngay_kt" | "trang_thai">) {
  return deriveStorageStatus({
    ngayBd: ngan.ngay_bd,
    ngayKt: ngan.ngay_kt,
    current: normalizeStorageStatus(ngan.trang_thai),
    isTank: (ngan as { la_ho?: boolean | null }).la_ho,
  });
}

function normalizeProjectedPct(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 1000) / 1000;
}

function isReadyForProducedMark(pct: number) {
  const normalizedPct = normalizeProjectedPct(pct);
  return (
    normalizedPct >= PRODUCTION_READY_MIN_PCT - PRODUCTION_PCT_EPSILON &&
    normalizedPct <= PRODUCTION_READY_MAX_PCT + PRODUCTION_PCT_EPSILON
  );
}

function isProjectedPctBlocked(pct: number) {
  return normalizeProjectedPct(pct) > PRODUCTION_READY_MAX_PCT + PRODUCTION_PCT_EPSILON;
}


// Business Logic \u2014 ch\u1ee7ng lo\u1ea1i / lo\u1ea1i b\u00e0nh / b\u00e0nh-ki\u1ec7n / l\u00f4 tr\u00f2n \u0111\u1ecdc c\u1ea5u h\u00ecnh nh\u00e0 m\u00e1y (product_grade_types,
// G\u01102 2026-11-08) qua product-lot-config. `pageGradeConfig` do component n\u1ea1p 1 l\u1ea7n l\u00fac bootstrap
// (setPageGradeConfig) r\u1ed3i set state `gradeCfg` \u0111\u1ec3 render l\u1ea1i; ch\u01b0a n\u1ea1p / l\u1ed7i \u21d2 quy t\u1eafc c\u0169.
let pageGradeConfig: GradeConfig | null = null;
function setPageGradeConfig(cfg: GradeConfig | null) {
  pageGradeConfig = cfg;
}

function getLoaiBanhConfig(loai_csr: string, selected_banh?: number) {
  return getLoaiBanhConfigFromConfig(loai_csr, selected_banh, pageGradeConfig);
}

function getLoaiBanhOptions(loai_csr: string, current?: number | null): number[] {
  return getLoaiBanhOptionsFromConfig(loai_csr, pageGradeConfig, current);
}

function getLoaiCSRByDayChuyen(dc: string, prefix: "CSR" | "SVR"): string[] {
  return getLoaiCSRByDayChuyenFromConfig(dc, prefix, pageGradeConfig);
}

// Mặc định bộ lọc ngày của danh sách: đầu tháng → hôm nay, theo MÚI GIỜ NHÀ MÁY (không dùng
// getTodayISODate — lệch 1 ngày trong khung 00:00–06:59 sáng giờ VN).
function getDefaultListDateRange(): { from: string; to: string } {
  const today = getFactoryTodayISO();
  return { from: `${today.slice(0, 7)}-01`, to: today };
}


function autoTrangThai(
  tong_banh: number,
  lo_tron: number,
  current: string,
): string {
  if (current === "Xu\u1ea5t h\u00e0ng") return "Xu\u1ea5t h\u00e0ng";
  if (tong_banh >= lo_tron) return "Ho\u00e0n th\u00e0nh";
  return "D\u1edf dang";
}

function calcDraftTotals(
  draft: LotDraft,
  loai_banh: number,
  lo_tron: number,
): LotDraft {
  const tb =
    (draft.kien_a || 0) +
    (draft.kien_b || 0) +
    (draft.kien_c || 0) +
    (draft.kien_d || 0);
  return {
    ...draft,
    tong_banh: tb,
    tong_kg: banhToKg(tb, loai_banh),
    trang_thai: autoTrangThai(tb, lo_tron, draft.trang_thai),
  };
}

function yearFromDate(dateStr: string): string {
  return dateStr
    ? dateStr.slice(2, 4)
    : new Date().getFullYear().toString().slice(-2);
}

function normalizeLotYear(year: string, fallback?: string): string {
  const sanitized = year.replace(/\D/g, "").slice(-2);
  if (sanitized.length === 2) return sanitized;
  return fallback ? normalizeLotYear(fallback) : yearFromDate(todayStr());
}

function fmtKg(kg: number): string {
  return Math.round(kg).toLocaleString("vi-VN") + " kg";
}

function getErrorMessage(error: unknown, fallback = "Lỗi không xác định") {
  if (error instanceof Error) {
    const digest = (error as ErrorWithDigest).digest;
    return digest ? `${error.message} [digest: ${digest}]` : error.message;
  }
  if (typeof error === "string") return error;
  return fallback;
}

function compareLotRecency(
  a: Pick<Lot, "ngay_sx" | "ca" | "updated_at" | "created_at">,
  b: Pick<Lot, "ngay_sx" | "ca" | "updated_at" | "created_at">,
) {
  if (b.ngay_sx !== a.ngay_sx) return b.ngay_sx.localeCompare(a.ngay_sx);
  const caDiff = (CA_ORDER_MAP[b.ca] || 0) - (CA_ORDER_MAP[a.ca] || 0);
  if (caDiff !== 0) return caDiff;
  const bStamp = b.updated_at || b.created_at || "";
  const aStamp = a.updated_at || a.created_at || "";
  return bStamp.localeCompare(aStamp);
}

function joinUniqueValues(values: string[]) {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
}

function formatShiftDetailLabel(label: string, values: string[]) {
  if (values.length === 0) return "";
  if (values.length === 1) return `${label} ${values[0]}`;
  return `${label} ${values.join(", ")}`;
}

const CA_ORDER_MAP: Record<string, number> = { A: 1, B: 2, C: 3, D: 4 };

function isCaLabel(value: string): value is "A" | "B" | "C" {
  return CA_OPTS.includes(value as (typeof CA_OPTS)[number]);
}

function getSuggestedCaSequence(
  lots: Pick<Lot, "ngay_sx" | "ca">[],
  targetDate: string,
  count: number,
): ("A" | "B" | "C")[] {
  const recentDate = Array.from(
    new Set(
      lots
        .map((lot) => lot.ngay_sx)
        .filter((date) => Boolean(date) && date <= targetDate),
    ),
  ).sort((a, b) => b.localeCompare(a))[0];

  const ordered = recentDate
    ? Array.from(
        new Set(
          lots
            .filter((lot) => lot.ngay_sx === recentDate)
            .map((lot) => String(lot.ca || "").trim().toUpperCase())
            .filter(isCaLabel)
            .sort((a, b) => (CA_ORDER_MAP[a] || 0) - (CA_ORDER_MAP[b] || 0)),
        ),
      )
    : [];

  for (const ca of CA_OPTS) {
    if (!ordered.includes(ca)) ordered.push(ca);
  }

  return ordered.slice(0, Math.max(1, Math.min(count, CA_OPTS.length)));
}

function getSuggestedFollowUpCa(
  firstCa: "A" | "B" | "C",
  lots: Pick<Lot, "ngay_sx" | "ca">[],
  targetDate: string,
): "A" | "B" | "C" {
  if (firstCa === "A") return "B";
  if (firstCa === "B") return "A";
  return (
    getSuggestedCaSequence(lots, targetDate, CA_OPTS.length).find((ca) => ca !== firstCa) ||
    "A"
  );
}

function normalizeLotSeriesSuffix(value?: string | null) {
  return (value || "").trim().toLowerCase();
}

function isSameLotSeries(
  lot: Pick<Lot, "loai_csr" | "suffix" | "year">,
  series: LotSeries,
) {
  return (
    (lot.loai_csr || "").trim().toLowerCase() === (series.loai_csr || "").trim().toLowerCase() &&
    normalizeLotSeriesSuffix(lot.suffix) === normalizeLotSeriesSuffix(series.suffix) &&
    lot.year === series.year
  );
}

function buildLotSeriesKey(series: LotSeries) {
  return `${(series.loai_csr || "").trim().toLowerCase()}::${normalizeLotSeriesSuffix(series.suffix)}::${series.year}`;
}

function getBlockLotSeries(block: Pick<CaBlock, "loai_csr">, suffix: string, year: string): LotSeries {
  return {
    loai_csr: block.loai_csr,
    suffix: normalizeLotSeriesSuffix(suffix),
    year,
  };
}

function isSameBlockNumberSeries(a: Pick<CaBlock, "loai_csr">, b: Pick<CaBlock, "loai_csr">) {
  return (a.loai_csr || "").trim().toLowerCase() === (b.loai_csr || "").trim().toLowerCase();
}

function isSameBlockSeries(
  a: Pick<CaBlock, "loai_csr" | "loai_banh">,
  b: Pick<CaBlock, "loai_csr" | "loai_banh">,
) {
  return isSameBlockNumberSeries(a, b) && Number(a.loai_banh) === Number(b.loai_banh);
}

function getJumpedLotNums(
  existingNums: number[],
  plannedNums: number[],
): number[] {
  const anchor = existingNums.length > 0 ? Math.max(...existingNums) : 0;
  const futureNums = Array.from(
    new Set(plannedNums.filter((num) => num > anchor)),
  ).sort((a, b) => a - b);
  const missing: number[] = [];
  let cursor = anchor;

  futureNums.forEach((num) => {
    for (let next = cursor + 1; next < num; next++) missing.push(next);
    cursor = Math.max(cursor, num);
  });

  return missing;
}

function generateLotDrafts(
  fromNum: number,
  toNum: number,
  suffix: string,
  loai_csr: string,
  sessionBanh: number,
  existingLots: Lot[],
  yearStr: string,
  prevCaLastDraft?: LotDraft,
  currentDrafts: LotDraft[] = [],
): LotDraft[] {
  if (fromNum > toNum || fromNum < 1) return [];
  const cfg = getLoaiBanhConfig(loai_csr, sessionBanh);
  const { max_per_kien, lo_tron, loai_banh } = cfg;
  const drafts: LotDraft[] = [];
  const series: LotSeries = { loai_csr, suffix: normalizeLotSeriesSuffix(suffix), year: yearStr };
  const currentDraftMap = new Map(currentDrafts.map((draft) => [draft.num, draft]));

  for (let n = fromNum; n <= toNum; n++) {
    const dbLot = existingLots.find(
      (l) => l.num === n && isSameLotSeries(l, series),
    );
    const currentDraft = currentDraftMap.get(n);
    const role: LotDraft["role"] =
      fromNum === toNum
        ? "single"
        : n === fromNum
          ? "dau"
          : n === toNum
            ? "cuoi"
            : "giua";

    const isCompleted =
      dbLot && ["Ho\u00e0n th\u00e0nh", "Xu\u1ea5t h\u00e0ng"].includes(dbLot.trang_thai);
    if (isCompleted) {
      drafts.push({
        num: n,
        role,
        kien_a: dbLot.kien_a,
        kien_b: dbLot.kien_b,
        kien_c: dbLot.kien_c,
        kien_d: dbLot.kien_d,
        prev_a: 0,
        prev_b: 0,
        prev_c: 0,
        prev_d: 0,
        locked_a: true,
        locked_b: true,
        locked_c: true,
        locked_d: true,
        is_continuation: false,
        is_already_completed: true,
        existing_id: dbLot.id,
        tong_banh: dbLot.tong_banh,
        tong_kg: dbLot.tong_kg,
        trang_thai: dbLot.trang_thai,
      });
      continue;
    }

    const fromPrevDraft =
      n === fromNum && prevCaLastDraft?.trang_thai === "D\u1edf dang"
        ? prevCaLastDraft
        : undefined;
    const fromDB =
      n === fromNum &&
      dbLot?.trang_thai === "D\u1edf dang" &&
      Number(dbLot.loai_banh) === Number(loai_banh) &&
      !fromPrevDraft
        ? dbLot
        : undefined;
    const contSource = fromPrevDraft || fromDB;
    const is_continuation = !!contSource;
    const pA = contSource?.kien_a ?? 0;
    const pB = contSource?.kien_b ?? 0;
    const pC = contSource?.kien_c ?? 0;
    const pD = contSource?.kien_d ?? 0;
    const lA = pA >= max_per_kien;
    const lB = pB >= max_per_kien;
    const lC = pC >= max_per_kien;
    const lD = pD >= max_per_kien;

    if (role === "giua") {
      const tb = max_per_kien * 4;
      drafts.push({
        num: n,
        role: "giua",
        kien_a: max_per_kien,
        kien_b: max_per_kien,
        kien_c: max_per_kien,
        kien_d: max_per_kien,
        prev_a: 0,
        prev_b: 0,
        prev_c: 0,
        prev_d: 0,
        locked_a: true,
        locked_b: true,
        locked_c: true,
        locked_d: true,
        is_continuation: false,
        tong_banh: tb,
        tong_kg: banhToKg(tb, loai_banh),
        trang_thai: "Ho\u00e0n th\u00e0nh",
      });
      continue;
    }

    if (currentDraft && currentDraft.role !== "giua") {
      drafts.push(
        calcDraftTotals(
          {
            ...currentDraft,
            role,
            kien_a: is_continuation
              ? lA
                ? pA
                : clampNumber(currentDraft.kien_a, pA, max_per_kien)
              : clampNumber(currentDraft.kien_a, 0, max_per_kien),
            kien_b: is_continuation
              ? lB
                ? pB
                : clampNumber(currentDraft.kien_b, pB, max_per_kien)
              : clampNumber(currentDraft.kien_b, 0, max_per_kien),
            kien_c: is_continuation
              ? lC
                ? pC
                : clampNumber(currentDraft.kien_c, pC, max_per_kien)
              : clampNumber(currentDraft.kien_c, 0, max_per_kien),
            kien_d: is_continuation
              ? lD
                ? pD
                : clampNumber(currentDraft.kien_d, pD, max_per_kien)
              : clampNumber(currentDraft.kien_d, 0, max_per_kien),
            prev_a: is_continuation ? pA : 0,
            prev_b: is_continuation ? pB : 0,
            prev_c: is_continuation ? pC : 0,
            prev_d: is_continuation ? pD : 0,
            locked_a: is_continuation ? lA : false,
            locked_b: is_continuation ? lB : false,
            locked_c: is_continuation ? lC : false,
            locked_d: is_continuation ? lD : false,
            is_continuation,
            is_already_completed: false,
            existing_id:
              currentDraft.existing_id ??
              (fromDB as Lot | undefined)?.id ??
              (fromPrevDraft as LotDraft | undefined)?.existing_id,
          },
          loai_banh,
          lo_tron,
        ),
      );
      continue;
    }

    if (is_continuation && contSource) {
      const initA = lA ? pA : max_per_kien;
      const initB = lB ? pB : max_per_kien;
      const initC = lC ? pC : max_per_kien;
      const initD = lD ? pD : max_per_kien;
      drafts.push(
        calcDraftTotals(
          {
            num: n,
            role,
            kien_a: initA,
            kien_b: initB,
            kien_c: initC,
            kien_d: initD,
            prev_a: pA,
            prev_b: pB,
            prev_c: pC,
            prev_d: pD,
            locked_a: lA,
            locked_b: lB,
            locked_c: lC,
            locked_d: lD,
            is_continuation: true,
            existing_id:
              (fromDB as Lot | undefined)?.id ??
              (fromPrevDraft as LotDraft | undefined)?.existing_id,
            tong_banh: 0,
            tong_kg: 0,
            trang_thai: "D\u1edf dang",
          },
          loai_banh,
          lo_tron,
        ),
      );
    } else {
      drafts.push(
        calcDraftTotals(
          {
            num: n,
            role,
            kien_a: max_per_kien,
            kien_b: max_per_kien,
            kien_c: max_per_kien,
            kien_d: max_per_kien,
            prev_a: 0,
            prev_b: 0,
            prev_c: 0,
            prev_d: 0,
            locked_a: false,
            locked_b: false,
            locked_c: false,
            locked_d: false,
            is_continuation: false,
            tong_banh: 0,
            tong_kg: 0,
            trang_thai: "Ho\u00e0n th\u00e0nh",
          },
          loai_banh,
          lo_tron,
        ),
      );
    }
  }
  return drafts;
}

function getLotDraftAddedBanh(lot: LotDraft) {
  if (lot.is_already_completed) return 0;
  if (lot.is_continuation) {
    return (
      Math.max(0, lot.kien_a - lot.prev_a) +
      Math.max(0, lot.kien_b - lot.prev_b) +
      Math.max(0, lot.kien_c - lot.prev_c) +
      Math.max(0, lot.kien_d - lot.prev_d)
    );
  }
  return lot.tong_banh;
}

function getLotRoleLabel(role: LotDraft["role"]) {
  switch (role) {
    case "dau":
      return "Lô đầu";
    case "giua":
      return "Lô giữa";
    case "cuoi":
      return "Lô cuối";
    case "single":
    default:
      return "Lô duy nhất";
  }
}

function getLotDraftMode(lot: LotDraft) {
  if (lot.is_already_completed) return "Hoàn thành readonly";
  if (lot.role === "giua") return "Lô giữa tròn readonly";
  if (lot.is_continuation) return "Kế thừa";
  return "Đang nhập";
}

function getLotSectionTone(lot: LotDraft) {
  if (lot.is_already_completed) {
    return {
      wrap: "border-slate-200 bg-slate-50/80 text-slate-400",
      badge: "bg-slate-200 text-slate-500",
      status: "bg-slate-200 text-slate-500",
      input: "border-slate-200 bg-slate-100 text-slate-400",
      warning: "border-slate-200 bg-slate-100 text-slate-500",
      meta: "text-slate-400",
    };
  }
  if (lot.is_continuation) {
    return {
      wrap: "border-amber-300 bg-amber-50/70 text-slate-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)]",
      badge: "bg-amber-100 text-amber-800",
      status: "bg-amber-100 text-amber-800",
      input: "border-amber-300 bg-white text-amber-900",
      warning: "border-amber-300 bg-amber-100/90 text-amber-800",
      meta: "text-amber-700",
    };
  }
  return {
    wrap: "border-slate-200 bg-white text-slate-700",
    badge: "bg-slate-100 text-slate-500",
    status: "bg-emerald-100 text-emerald-700",
    input: "border-emerald-400 bg-emerald-50 text-emerald-700",
    warning: "border-emerald-200 bg-emerald-50 text-emerald-700",
    meta: "text-slate-400",
  };
}

function clampNumber(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function createSkBreakdown(a: number, b: number, c: number, d: number, loaiBanh: number): SkLotBreakdown {
  const tongBanh = a + b + c + d;
  return {
    a,
    b,
    c,
    d,
    tong_banh: tongBanh,
    tong_kg: banhToKg(tongBanh, loaiBanh),
  };
}

function createSkSnapshot(
  id: string | null | undefined,
  maLo: string,
  boc: string | null | undefined,
  pallet: string[] | null | undefined,
  breakdown: SkLotBreakdown,
  trangThai?: string | null,
): SkLotSnapshot {
  return {
    id: id ?? null,
    ma_lo: maLo,
    boc: boc ?? null,
    pallet: [...(pallet || [])],
    kien: breakdown,
    trang_thai: trangThai ?? null,
  };
}

function normalizeSkHistoryLots(value: unknown): SkHistoryLotDetail[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    return {
      id: typeof row.id === "string" ? row.id : undefined,
      ma_lo: typeof row.ma_lo === "string" ? row.ma_lo : "",
      converted:
        row.converted && typeof row.converted === "object"
          ? (row.converted as SkHistoryLotDetail["converted"])
          : undefined,
      source_snapshot:
        row.source_snapshot && typeof row.source_snapshot === "object"
          ? (row.source_snapshot as SkLotSnapshot)
          : null,
      moved_snapshot:
        row.moved_snapshot && typeof row.moved_snapshot === "object"
          ? (row.moved_snapshot as SkLotSnapshot)
          : null,
      residual_snapshot:
        row.residual_snapshot && typeof row.residual_snapshot === "object"
          ? (row.residual_snapshot as SkLotSnapshot)
          : null,
      moved_breakdown:
        row.moved_breakdown && typeof row.moved_breakdown === "object"
          ? (row.moved_breakdown as SkLotBreakdown)
          : null,
      residual_breakdown:
        row.residual_breakdown && typeof row.residual_breakdown === "object"
          ? (row.residual_breakdown as SkLotBreakdown)
          : null,
      split: Boolean(row.split),
      residual_action:
        row.residual_action === "created" ||
        row.residual_action === "existing" ||
        row.residual_action === "none"
          ? row.residual_action
          : undefined,
      actor_id: typeof row.actor_id === "string" ? row.actor_id : null,
      actor_name: typeof row.actor_name === "string" ? row.actor_name : null,
      actor_username: typeof row.actor_username === "string" ? row.actor_username : null,
    };
  });
}

function formatSkTimestamp(value: string | null | undefined) {
  if (!value) return "Chưa rõ thời gian";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("vi-VN", {
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function defaultSession(prefix: "CSR" | "SVR" = "CSR"): SessionHeader {
  const defaultCsr = `${prefix}10`;
  return {
    year: normalizeLotYear(yearFromDate(todayStr())),
    ngay_sx: todayStr(),
    day_chuyen: "M\u1ee7 t\u1ea1p",
    so_ca: 2,
    ngan_id: "",
    suffix: "cs",
    loai_csr: defaultCsr,
    loai_banh: 35,
    boc: defaultBoc(DEFAULT_PACKAGING, "Mủ tạp", defaultCsr),
    tham: defaultTham(DEFAULT_PACKAGING),
    chi_thi: "1",
    pallet: [defaultPallet(DEFAULT_PACKAGING)],
    ghi_chu: "",
    image_url_1: "",
    image_url_2: "",
    image_code_1: "",
    image_code_2: "",
  };
}

function makeBlockId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function defaultBlock(
  config: Pick<
    SessionHeader,
    "ngan_id" | "loai_csr" | "loai_banh" | "boc" | "tham" | "pallet"
  >,
  fromNum = 1,
): CaBlock {
  return {
    id: makeBlockId(),
    ngan_id: config.ngan_id,
    from_num: fromNum,
    to_num: fromNum,
    loai_csr: config.loai_csr,
    loai_banh: config.loai_banh,
    boc: config.boc,
    tham: config.tham,
    pallet: [...config.pallet],
    lots: [],
  };
}

function defaultCaSection(
  ca: "A" | "B" | "C",
  config: Pick<
    SessionHeader,
    "ngan_id" | "loai_csr" | "loai_banh" | "boc" | "tham" | "pallet"
  >,
  fromNum = 1,
): CaSection {
  return { ca, blocks: [defaultBlock(config, fromNum)] };
}

function emptyEditForm(): EditForm {
  return {
    ma_lo: "",
    num: 0,
    suffix: "cs",
    year: normalizeLotYear(yearFromDate(todayStr())),
    ngay_sx: todayStr(),
    ca: "A",
    ngan_id: "",
    day_chuyen: "M\u1ee7 t\u1ea1p",
    loai_csr: "CSR10",
    loai_banh: 35,
    boc: defaultBoc(DEFAULT_PACKAGING, "Mủ tạp", "CSR10"),
    tham: defaultTham(DEFAULT_PACKAGING),
    pallet: [defaultPallet(DEFAULT_PACKAGING)],
    chi_thi: "1",
    kien_a: 36,
    kien_b: 36,
    kien_c: 36,
    kien_d: 36,
    tong_banh: 144,
    tong_kg: 5040,
    trang_thai: "Ho\u00e0n th\u00e0nh",
    ghi_chu: "",
  };
}

function LotNumberStepper({
  value,
  min,
  onChange,
}: {
  value: number;
  min: number;
  onChange: (next: number) => void;
}) {
  return (
    <div className="flex items-center rounded-2xl border border-slate-300 bg-white overflow-hidden">
      <button
        type="button"
        onClick={() => onChange(Math.max(min, value - 1))}
        className="flex items-center justify-center w-10 h-10 text-slate-500 hover:bg-slate-100 active:bg-slate-200 shrink-0"
        aria-label="Giảm"
      >
        <Minus size={16} />
      </button>
      <input
        type="number"
        min={min}
        value={value}
        onChange={(e) => onChange(Math.max(min, Number(e.target.value) || min))}
        className="w-16 text-center text-[22px] font-extrabold leading-none text-slate-800 outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
      />
      <button
        type="button"
        onClick={() => onChange(value + 1)}
        className="flex items-center justify-center w-10 h-10 text-slate-500 hover:bg-slate-100 active:bg-slate-200 shrink-0"
        aria-label="Tăng"
      >
        <Plus size={16} />
      </button>
    </div>
  );
}

// Main Component
export default function ProductPage() {
  const [lots, setLots] = useState<Lot[]>([]);
  const [skHistory, setSkHistory] = useState<SkHistoryRow[]>([]);
  const [ngans, setNgans] = useState<Ngan[]>([]);
  // "Khóa ca sản xuất" — key `${ngay_sx}|${ca}` -> thông tin khóa (chỉ chứa ca đang active).
  // Xem .claude/rules/06-module-production.md mục "Khóa ca sản xuất".
  const [lockedShiftKeys, setLockedShiftKeys] = useState<Map<string, ActiveShiftLock>>(new Map());
  const [shiftLockModalDate, setShiftLockModalDate] = useState<string | null>(null);
  const [, setLoading] = useState(true);
  const [currentUser, setCurrentUser] = useState<SessionUser | null>(null);
  /** Giám đốc / Phó giám đốc nhà máy: sửa được thông tin kiện qua lò sấy tới khi ca được phê duyệt */
  const [isPlantDirector, setIsPlantDirector] = useState(false);
  const [entriesDate, setEntriesDate] = useState<string | null>(null);
  const [factoryId, setFactoryId] = useState<string | null>(null);
  const [factory, setFactory] = useState<{ id: string; name: string; prefix?: string | null } | null>(
    null,
  );
  const [suffixList, setSuffixList] = useState<SuffixItem[]>([]);
  // Quy cách đóng gói (bọc / pallet SX / thảm) theo nhà máy — bảng product_packaging_types.
  const [packaging, setPackaging] = useState<PackagingConfig>(DEFAULT_PACKAGING);
  const getBocsForLoaiCSR = useCallback(
    (dc: string, loaiCsr: string) => getBocsForLoaiCSRFromConfig(dc, loaiCsr, packaging),
    [packaging],
  );
  const PALLET_OPTS = useMemo(() => resolvePalletOptions(packaging), [packaging]);
  // GĐ3B: thành phần pallet (nắp) theo nhà máy — bảng pallet_components.
  const [palletComps, setPalletComps] = useState<PalletComponentsConfig>(DEFAULT_PALLET_COMPONENTS);
  // GĐ3B: banner cảnh báo lô quá 2 nắp (thay hộp hỏi của trình duyệt).
  const { confirmNap, napBanner } = useNapLimitConfirm();
  const THAM_OPTS = useMemo(() => resolveThamOptions(packaging), [packaging]);

  // "Gắn bản ghi tại chỗ" — gợi ý gắn lô thành phẩm vừa lưu vào công việc KPI đang mở hôm nay
  const [kpiPrompt, setKpiPrompt] = useState<null | { recordId: string; recordLabel: string }>(null);

  // Cấu hình chủng loại / loại bành (product_grade_types). State chỉ để render lại khi nạp xong.
  const [gradeCfg, setGradeCfg] = useState<GradeConfig | null>(null);

  // Factory prefix: factories.prefix (CSR cho NMPHK, SVR cho NMCP); thiếu thì suy từ tên.
  const factoryPrefix = useMemo<"CSR" | "SVR">(() => {
    if (!factory) return "CSR";
    return resolveFactoryPrefix(factory.prefix, factory.name);
  }, [factory]);

  // Quyền 2 nút báo cáo cuối ngày — mirror đúng REPORT_*_PERMISSIONS (confirm/report-access.ts),
  // server action kiểm lại lần nữa.
  const canReportShift =
    hasPermission(currentUser, "product.create") ||
    hasPermission(currentUser, "product.confirm_scan") ||
    hasPermission(currentUser, "product.approve_shift");
  const canReportDaily = hasPermission(currentUser, "product.report_daily");

  // List filters
  const [search, setSearch] = useState("");
  const [filterLoai, setFilterLoai] = useState("");
  const [filterTT, setFilterTT] = useState("");
  const [filterCa, setFilterCa] = useState("");
  // 2026-12-13 — Mủ tạp / Mủ nước hoạt động độc lập ⇒ 2 tab (không còn "Tất cả dây chuyền"). `?dc=Mủ nước` mở tab Mủ nước.
  const [filterDC, setFilterDC] = useState<string>(DAY_CHUYEN_TAP);
  useEffect(() => {
    try {
      const dc = new URLSearchParams(window.location.search).get("dc");
      if (dc && normalizeDayChuyen(dc) === normalizeDayChuyen(DAY_CHUYEN_NUOC)) setFilterDC(DAY_CHUYEN_NUOC);
    } catch {
      /* bỏ qua */
    }
  }, []);
  const [filterBoc, setFilterBoc] = useState("");
  const [filterGhiChu, setFilterGhiChu] = useState<string[]>([]);
  // Mặc định = đầu tháng → hôm nay (chốt 1 lần lúc mở trang). "Xóa lọc" đưa về lại đúng mốc này,
  // và 2 ngày mặc định KHÔNG tính là "đang lọc" trong activeCount của FilterBar.
  const [defaultDateRange] = useState(getDefaultListDateRange);
  const [filterFrom, setFilterFrom] = useState(defaultDateRange.from);
  const [filterTo, setFilterTo] = useState(defaultDateRange.to);
  const isDateFilterCustom =
    filterFrom !== defaultDateRange.from || filterTo !== defaultDateRange.to;
  const [expandedDates, setExpandedDates] = useState<string[]>([]);
  const [requiredNotes, setRequiredNotes] = useState<string[]>([]);

  const [view, setView] = useState<"list" | "create">("list");

  const [editModal, setEditModal] = useState(false);
  const [editForm, setEditForm] = useState<EditForm>(emptyEditForm());
  // GĐ4: lý do bắt buộc khi admin sửa giao dịch đã gửi / sửa theo ngày (ghi vào lot_admin_edits).
  const [editLyDo, setEditLyDo] = useState("");
  const [dateEditLyDo, setDateEditLyDo] = useState("");
  const [editReasonOpen, setEditReasonOpen] = useState(false);
  const [dateReasonOpen, setDateReasonOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [editTransactionId, setEditTransactionId] = useState<string | null>(null);
  const [editContext, setEditContext] = useState<EditTransactionContext | null>(null);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Quét QR ở ô tìm (rule 29 mục D2): nhãn kiện /product-label?f=&lo=&kien= hoặc trang chi tiết lô.
  const [scanning, setScanning] = useState(false);
  const [postSaveReadyNgans, setPostSaveReadyNgans] = useState<PostSaveReadyNgan[]>([]);
  const [selectedReadyNganIds, setSelectedReadyNganIds] = useState<Set<string>>(
    new Set(),
  );
  const [markingProduced, setMarkingProduced] = useState(false);
  const [delConfirm, setDelConfirm] = useState<string | null>(null);
  const [lotsBlockedByKn, setLotsBlockedByKn] = useState<string[]>([]);
  const [preCheckLoading, setPreCheckLoading] = useState(false);
  const [editDateModal, setEditDateModal] = useState<string | null>(null);
  const [dateEditHeader, setDateEditHeader] = useState<DateEditHeaderForm | null>(null);
  const [deleteMode, setDeleteMode] = useState<string | null>(null);
  const [selectedDeleteIds, setSelectedDeleteIds] = useState<Set<string>>(
    new Set(),
  );
  // Mục 7: 2 nút báo cáo ở header nhóm ngày — "Phiếu thành phẩm" (F09) và "Báo cáo ngày" (F11+F12),
  // tách độc lập 2026-09-27 (xem confirm/report-bundle.ts). Xem-trước-rồi-mới-chia-sẻ/tải.
  const [pdfReportDate, setPdfReportDate] = useState<string | null>(null);
  const [pdfReportKind, setPdfReportKind] = useState<"shift" | "daily">("shift");
  const [pdfReportLoading, setPdfReportLoading] = useState(false);
  const [pdfReportError, setPdfReportError] = useState<string | null>(null);
  const [pdfShiftPreview, setPdfShiftPreview] = useState<ShiftReportBundle | null>(null);
  /** F09 tách dây chuyền (2026-12-12): ngày có cả Mủ tạp lẫn Mủ nước ⇒ chọn phiếu. */
  const [pdfLineChoice, setPdfLineChoice] = useState<string[] | null>(null);
  const [pdfDailyPreview, setPdfDailyPreview] = useState<DailyReportBundle | null>(null);
  // Bước nhập dầu DO cho F12 (chỉ "Báo cáo ngày") — giữa lúc nạp dữ liệu và dựng PDF.
  const [pdfReportDraft, setPdfReportDraft] = useState<DailyReportDraft | null>(null);
  const [pdfReportBuilding, setPdfReportBuilding] = useState(false);
  const nganMetaById = useMemo(() => {
    const map = new Map<string, Ngan>();
    ngans.forEach((ngan) => {
      map.set(ngan.id, ngan);
    });
    return map;
  }, [ngans]);

// Sang kien / Thay boc
  const [skOpen, setSkOpen] = useState(false);
  const [skTab, setSkTab] = useState<"sang_kien" | "thay_boc">("sang_kien");
  const [skFilterDC, setSkFilterDC] = useState("");
  const [skFilterLoai, setSkFilterLoai] = useState("");
  const [skFilterBoc, setSkFilterBoc] = useState("");
  const [skFilterPallet, setSkFilterPallet] = useState("");
  const [skSearch, setSkSearch] = useState("");
  // Bọc/pallet/số bành theo TỪNG KIỆN của mọi lô Hoàn thành — lots.boc/pallet chỉ là bản chụp giao dịch cuối.
  const [skKienInfo, setSkKienInfo] = useState<Record<string, SkKienAvailability> | null>(null);
  const [skInfoLoading, setSkInfoLoading] = useState(false);
  const [skToBoc, setSkToBoc] = useState("");
  const [skToPallet, setSkToPallet] = useState<string[]>([]);
  const [skPending, setSkPending] = useState<SkPendingLot[]>([]);
  const [skConfirm, setSkConfirm] = useState(false);
  const [skSaving, setSkSaving] = useState(false);
  const [skError, setSkError] = useState<string | null>(null);
  const [skDone, setSkDone] = useState<Set<string>>(new Set());
  const [skHistoryLoading, setSkHistoryLoading] = useState(false);
  const [session, setSession] = useState<SessionHeader>(defaultSession());
  const sessionYearTouchedRef = useRef(false);
  const [imageCodeLoadingSlots, setImageCodeLoadingSlots] = useState<Set<1 | 2>>(
    new Set(),
  );
  const [caSections, setCaSections] = useState<CaSection[]>([
    defaultCaSection("A", defaultSession()),
    defaultCaSection("B", defaultSession(), 2),
  ]);

// Load data
  const loadData = useCallback(async (fid: string) => {
    setLoading(true);
    setSkHistoryLoading(true);
    try {
      const fetchAllLots = async () => {
        const PAGE_SIZE = 1000;
        let from = 0;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let all: any[] = [];
        for (;;) {
          let { data, error } = await supabase
            .from("lots")
            .select(
              "*, ngans(ten_ngan, ma_ngan, loai_nl), lot_transactions(id, lot_id, ngan_id, ca, ngay_nhap, kien_a, kien_b, kien_c, kien_d, so_banh, so_kg, boc, pallet, chi_thi, nap, ghi_chu_quet, created_at)",
            )
            .eq("factory_id", fid)
            .order("ngay_sx", { ascending: false })
            .order("created_at", { ascending: false })
            .range(from, from + PAGE_SIZE - 1);
          if (error && /ghi_chu_quet/i.test(error.message)) {
            const legacyRes = await supabase
              .from("lots")
              .select(
                "*, ngans(ten_ngan, ma_ngan, loai_nl), lot_transactions(id, lot_id, ngan_id, ca, ngay_nhap, kien_a, kien_b, kien_c, kien_d, so_banh, so_kg, boc, pallet, chi_thi, nap, created_at)",
              )
              .eq("factory_id", fid)
              .order("ngay_sx", { ascending: false })
              .order("created_at", { ascending: false })
              .range(from, from + PAGE_SIZE - 1);
            data = legacyRes.data;
            error = legacyRes.error;
          }
          if (error) throw error;
          all = all.concat(data || []);
          if (!data || data.length < PAGE_SIZE) break;
          from += PAGE_SIZE;
        }
        return all;
      };

      // Hồ Mủ nước tới giờ (cán mương 1 − 2h) ⇒ Đang sản xuất trước khi đọc danh sách
      await promoteReadyLatexTanks(fid);
      const [lotsData, { data: ngansData }, { data: historyData }, activeLocks] = await Promise.all([
        fetchAllLots(),
        supabase
          .from("ngans")
          // "*" để đọc cờ la_ho (hồ Mủ nước) mà vẫn chạy khi chưa có cột
          .select("*")
          .eq("factory_id", fid),
        supabase
          .from("sk_history")
          .select("id, ngay, loai, chung_loai, from_boc, to_boc, from_pallet, to_pallet, lots, created_at")
          .eq("factory_id", fid)
          .order("created_at", { ascending: false })
          .limit(50),
        loadActiveShiftLocks(fid).catch(() => [] as ActiveShiftLock[]),
      ]);
      setLockedShiftKeys(new Map(activeLocks.map((l) => [`${l.ngaySx}|${l.ca}`, l])));
      const normalizedLots = (lotsData || []).map((lot) => ({
        ...lot,
        trang_thai: normalizeLotStatus(lot.trang_thai),
        lot_transactions: [...(lot.lot_transactions || [])].sort((a, b) => {
          const dateDiff =
            new Date(a.ngay_nhap).getTime() - new Date(b.ngay_nhap).getTime();
          if (dateDiff !== 0) return dateDiff;
          return (
            new Date(a.created_at || 0).getTime() -
            new Date(b.created_at || 0).getTime()
          );
        }),
      }));
      setLots(dedupeLotsByMaLo(normalizedLots));
      setNgans(
        ((ngansData || []) as Ngan[]).map((ngan) => ({
          ...ngan,
          trang_thai: getResolvedProductNganStatus(ngan),
        })),
      );
      const normalizedHistory = ((historyData || []) as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id || ""),
        ngay: String(row.ngay || ""),
        loai: typeof row.loai === "string" ? row.loai : null,
        chung_loai: typeof row.chung_loai === "string" ? row.chung_loai : null,
        from_boc: typeof row.from_boc === "string" ? row.from_boc : null,
        to_boc: typeof row.to_boc === "string" ? row.to_boc : null,
        from_pallet: typeof row.from_pallet === "string" ? row.from_pallet : null,
        to_pallet: typeof row.to_pallet === "string" ? row.to_pallet : null,
        lots: normalizeSkHistoryLots(row.lots),
        created_at: typeof row.created_at === "string" ? row.created_at : null,
      }));
      setSkHistory(normalizedHistory);
    } finally {
      setLoading(false);
      setSkHistoryLoading(false);
    }
  }, []);

  // Trạng thái ký số F11 / F12 theo ngày (GĐ4) — chip ở dòng ngày, bấm mở trang ngày đúng tab (sửa sau test 2026-12-06:
  // trước đây không ai tìm ra trang ngày để ký). Bảng chưa có (chưa chạy migration 20261246) ⇒ rỗng.
  const [signByDate, setSignByDate] = useState<Record<string, { F11?: string; F12?: string }>>({});
  useEffect(() => {
    if (!factoryId) return;
    let cancelled = false;
    void (async () => {
      let q = supabase
        .from("product_report_sign_requests")
        .select("ngay_sx, loai, trang_thai, gui_ky_luc")
        .eq("factory_id", factoryId)
        .neq("trang_thai", "huy")
        .order("gui_ky_luc", { ascending: false })
        .limit(1000);
      if (filterFrom) q = q.gte("ngay_sx", filterFrom);
      if (filterTo) q = q.lte("ngay_sx", filterTo);
      const { data, error } = await q;
      if (cancelled || error) return;
      const map: Record<string, { F11?: string; F12?: string }> = {};
      for (const r of (data || []) as Array<{ ngay_sx: string; loai: "F11" | "F12"; trang_thai: string }>) {
        const cur = (map[r.ngay_sx] ||= {});
        if (!cur[r.loai]) cur[r.loai] = r.trang_thai;
      }
      setSignByDate(map);
    })();
    return () => {
      cancelled = true;
    };
  }, [factoryId, filterFrom, filterTo]);

  // Tải lại riêng bảng khóa ca sản xuất — dùng sau khi Khóa/Mở khóa trong ShiftLockModal,
  // tránh gọi lại loadData() nặng (query toàn bộ lots + lot_transactions).
  const refreshShiftLocks = useCallback(async () => {
    if (!factoryId) return;
    const activeLocks = await loadActiveShiftLocks(factoryId).catch(() => [] as ActiveShiftLock[]);
    setLockedShiftKeys(new Map(activeLocks.map((l) => [`${l.ngaySx}|${l.ca}`, l])));
  }, [factoryId]);

  useEffect(() => {
    const bootstrap = async () => {
      const authState = await hydrateActiveSession().catch(() => ({
        session: null,
        user: null as SessionUser | null,
      }));
      setCurrentUser(authState.user);
      if (!hasPermission(authState.user, "product.view")) {
        setLoading(false);
        window.location.replace("/dashboard");
        return;
      }

      const fid = authState.user?.factory_id || (await getActiveFactoryId());
      if (!fid) {
        setLoading(false);
        return;
      }
      setFactoryId(fid);
      loadData(fid);
      if (authState.user?.role !== "admin") {
        void loadIsPlantDirector(authState.session?.access_token ?? null, fid).then(setIsPlantDirector).catch(() => undefined);
      }
      void loadPackagingConfig(fid).then(setPackaging);
      void loadPalletComponents(fid).then(setPalletComps);
      void loadGradeConfig(fid).then((g) => {
        setPageGradeConfig(g);
        setGradeCfg(g);
      });

      supabase
        .from("factories")
        .select("id,name,prefix")
        .eq("id", fid)
        .single()
        .then(({ data }) => {
          if (data) setFactory(data);
        });

      supabase
        .from("suffixes")
        .select("code,name,nguon,chung_nhan")
        .eq("factory_id", fid)
        .order("code")
        .then(({ data }) => {
          if (data) setSuffixList(data);
        });

      loadRequiredNotes(supabase, fid)
        .then((rows) => setRequiredNotes(rows.map((row) => row.content)))
        .catch(() => setRequiredNotes([]));

      supabase
        .from("lots")
        .update({ day_chuyen: DAY_CHUYEN_TAP })
        .eq("factory_id", fid)
        .or("day_chuyen.is.null,day_chuyen.eq.")
        .then(() => {});
    };
    void bootstrap();
  }, [loadData]);

// Computed boc tach san luong (Contributions)
  const contributions = useMemo(() => {
    const arr: LotContribution[] = [];
    lots.forEach((lot) => {
      const transactions = lot.lot_transactions || [];
      if (transactions.length > 0) {
        transactions.forEach((tx, index) => {
          arr.push({
            ...lot,
            uid: tx.id,
            transaction_id: tx.id,
            ngay_sx: tx.ngay_nhap || lot.ngay_sx,
            ca: tx.ca,
            ngan_id: tx.ngan_id || lot.ngan_id,
            tong_banh_cua_ca: tx.so_banh,
            tong_kg_cua_ca: tx.so_kg,
            trang_thai:
              index === transactions.length - 1 ? lot.trang_thai : "D\u1edf dang",
            kien_a: tx.kien_a,
            kien_b: tx.kien_b,
            kien_c: tx.kien_c,
            kien_d: tx.kien_d,
            tong_banh: tx.so_banh,
            disp_a: tx.kien_a,
            disp_b: tx.kien_b,
            disp_c: tx.kien_c,
            disp_d: tx.kien_d,
            ghi_chu_quet: tx.ghi_chu_quet || lot.ghi_chu_quet || null,
          });
        });
      } else {
        arr.push({
          ...lot,
          uid: lot.id,
          tong_banh_cua_ca: lot.tong_banh,
          tong_kg_cua_ca: lot.tong_kg,
          disp_a: lot.kien_a,
          disp_b: lot.kien_b,
          disp_c: lot.kien_c,
          disp_d: lot.kien_d,
        });
      }
    });
    return arr;
  }, [lots]);
  const filteredContribs = useMemo(() => {
    return contributions.filter((c) => {
      const contributionNgan = c.ngan_id ? nganMetaById.get(c.ngan_id) : null;
      const contributionNganText = [
        contributionNgan?.ten_ngan,
        contributionNgan?.ma_ngan,
        c.ngans?.ten_ngan,
        c.ngans?.ma_ngan,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (
        search &&
        !c.ma_lo.toLowerCase().includes(search.toLowerCase()) &&
        !contributionNganText.includes(search.toLowerCase())
      )
        return false;
      if (filterCa && c.ca !== filterCa) return false;
      if (
        filterDC &&
        normalizeDayChuyen(c.day_chuyen) !== normalizeDayChuyen(filterDC)
      ) {
        return false;
      }
      if (filterLoai && c.loai_csr !== filterLoai) return false;
      if (filterBoc && (c.boc || "").trim() !== filterBoc) return false;
      if (filterTT && normalizeLotStatus(c.trang_thai) !== normalizeLotStatus(filterTT)) {
        return false;
      }
      if (!matchesNoteFilterMulti(c.ghi_chu, filterGhiChu)) return false;
      if (filterFrom && c.ngay_sx < filterFrom) return false;
      if (filterTo && c.ngay_sx > filterTo) return false;
      return true;
    });
  }, [
    contributions,
    search,
    filterCa,
    filterDC,
    filterLoai,
    filterBoc,
    filterTT,
    filterGhiChu,
    filterFrom,
    filterTo,
    nganMetaById,
  ]);

  // Option "Loại CSR" theo Dây chuyền (matrix cấu hình, không hard-code) — chưa chọn dây chuyền thì
  // hợp cả 2. Cộng thêm các giá trị loai_csr THỰC TẾ có trong dữ liệu (cùng dây chuyền) để vẫn lọc
  // được lô cũ lệch cấu hình (vd "CSR5").
  const filterLoaiOptions = useMemo(() => {
    const dcs = filterDC ? [filterDC] : [DAY_CHUYEN_TAP, DAY_CHUYEN_NUOC];
    const configured = dcs.flatMap((dc) => getLoaiCSRByDayChuyenFromConfig(dc, factoryPrefix, gradeCfg));
    const actual = contributions
      .filter(
        (c) => !filterDC || normalizeDayChuyen(c.day_chuyen) === normalizeDayChuyen(filterDC),
      )
      .map((c) => (c.loai_csr || "").trim())
      .filter(Boolean);
    return [...new Set([...configured, ...actual])];
  }, [contributions, factoryPrefix, filterDC, gradeCfg]);

  // Option "Loại bọc": theo Dây chuyền + Loại CSR (chưa chọn CSR thì hợp các CSR của dây chuyền),
  // cộng giá trị `boc` thực tế có trong dữ liệu khớp cùng điều kiện (dữ liệu cũ có thể lệch cấu hình).
  const filterBocOptions = useMemo(() => {
    const dcs = filterDC ? [filterDC] : [DAY_CHUYEN_TAP, DAY_CHUYEN_NUOC];
    const configured = dcs.flatMap((dc) => {
      const csrs = filterLoai
        ? [filterLoai]
        : getLoaiCSRByDayChuyenFromConfig(dc, factoryPrefix, gradeCfg).filter((l) => l !== "Ngoại lệ");
      return csrs.flatMap((csr) => getBocsForLoaiCSR(dc, csr));
    });
    const actual = contributions
      .filter(
        (c) =>
          (!filterDC || normalizeDayChuyen(c.day_chuyen) === normalizeDayChuyen(filterDC)) &&
          (!filterLoai || c.loai_csr === filterLoai),
      )
      .map((c) => (c.boc || "").trim())
      .filter(Boolean);
    return [...new Set([...configured, ...actual])];
  }, [contributions, factoryPrefix, filterDC, filterLoai, getBocsForLoaiCSR, gradeCfg]);

  // Đổi Dây chuyền/CSR mà giá trị con đang chọn không còn hợp lệ → reset (điều chỉnh state trong
  // render theo đúng mẫu "adjusting state when a prop changes" của React, không dùng effect).
  if (filterLoai && !filterLoaiOptions.includes(filterLoai)) {
    setFilterLoai("");
    setFilterBoc("");
  } else if (filterBoc && !filterBocOptions.includes(filterBoc)) {
    setFilterBoc("");
  }

  const handleProductScan = (text: string) => {
    setScanning(false);
    const raw = text.trim();
    const lotMatch = raw.match(/\/dashboard\/product\/lot\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    if (lotMatch) {
      window.location.assign(`/dashboard/product/lot/${lotMatch[1]}`);
      return;
    }
    let lo: string | null = null;
    let f: string | null = null;
    try {
      const u = new URL(raw, window.location.origin);
      if (u.pathname.endsWith("/product-label")) {
        lo = u.searchParams.get("lo");
        f = u.searchParams.get("f");
      }
    } catch {
      // không phải URL — dùng nguyên chuỗi làm từ khoá tìm
    }
    if (f && factoryId && f !== factoryId) {
      setSaveError("Mã QR này thuộc nhà máy khác — không tra cứu được ở đây.");
      return;
    }
    const value = (lo || raw).trim();
    setSearch(value);
    // Bỏ lọc ngày để lô cũ (ngoài tháng hiện tại) vẫn hiện.
    setFilterFrom("");
    setFilterTo("");
    const key = value.toLowerCase();
    const hits = contributions.filter((c) => c.ma_lo.toLowerCase() === key);
    // Lô thuộc dây chuyền kia ⇒ chuyển tab cho lô hiện ra.
    if (hits.length > 0 && hits.every((c) => normalizeDayChuyen(c.day_chuyen) !== normalizeDayChuyen(filterDC))) {
      setFilterDC(normalizeDayChuyen(hits[0].day_chuyen) === normalizeDayChuyen(DAY_CHUYEN_NUOC) ? DAY_CHUYEN_NUOC : DAY_CHUYEN_TAP);
    }
    const dates = [...new Set(hits.map((c) => c.ngay_sx || "Chưa có ngày"))];
    if (dates.length) setExpandedDates(dates);
    else if (lo) setSaveError(`Không tìm thấy lô ${lo} trong danh sách thành phẩm.`);
  };

  const groupedByDateAndCa = useMemo(() => {
    const groups: Record<string, Record<string, LotContribution[]>> = {};
    filteredContribs.forEach((c) => {
      const date = c.ngay_sx || "Chưa có ngày";
      if (!groups[date]) groups[date] = {};
      if (!groups[date][c.ca]) groups[date][c.ca] = [];
      groups[date][c.ca].push(c);
    });
    return groups;
  }, [filteredContribs]);

  const stats = {
    total: lots.length,
    hoanThanh: lots.filter(
      (l) => {
        const status = normalizeLotStatus(l.trang_thai);
        return status === "Hoàn thành" || status === "Xuất hàng";
      },
    ).length,
    dorDang: lots.filter((l) => normalizeLotStatus(l.trang_thai) === "Dở dang")
      .length,
    tongBanh: filteredContribs.reduce(
      (s, c) => s + (c.tong_banh_cua_ca || 0),
      0,
    ),
    tongKg: filteredContribs.reduce((s, c) => s + (c.tong_kg_cua_ca || 0), 0),
  };

// Sang kien / Thay boc computed
  // Kiện "còn bành chưa xuất" (produced > assigned) kèm bọc/pallet theo giao dịch. Chưa có số liệu kiện
  // (lô mới tạo sau khi mở modal) → dựa bản chụp của lô.
  const skOpenKiens = useCallback(
    (l: Lot) => {
      const info = skKienInfo?.[l.id];
      if (!info) {
        return SK_KIEN_KEYS.filter((k) => (Number(l[`kien_${k}`]) || 0) > 0).map((k) => ({
          k,
          boc: (l.boc || "").trim(),
          pallet: l.pallet || [],
        }));
      }
      return SK_KIEN_KEYS.filter((k) => info[k].produced > info[k].assigned).map((k) => ({
        k,
        boc: info[k].boc,
        pallet: info[k].pallet,
      }));
    },
    [skKienInfo],
  );
  // Lô qua các lọc không phụ thuộc kiện (dùng để dựng danh sách lựa chọn bọc/pallet nguồn).
  const skBaseLots = useMemo(() => {
    const pendingIds = new Set(skPending.map((p) => p.lot.id));
    const q = skSearch.replace(/\s+/g, "").toLowerCase();
    return lots.filter((l) => {
      if (normalizeLotStatus(l.trang_thai) !== "Hoàn thành") return false;
      if (pendingIds.has(l.id)) return false;
      if (skFilterDC && normalizeDayChuyen(l.day_chuyen) !== normalizeDayChuyen(skFilterDC)) return false;
      if (skFilterLoai && l.loai_csr !== skFilterLoai) return false;
      if (q && !(l.ma_lo || "").replace(/\s+/g, "").toLowerCase().includes(q)) return false;
      return true;
    });
  }, [lots, skPending, skFilterDC, skFilterLoai, skSearch]);
  // Lọc bọc/pallet theo KIỆN: lô hiện nếu có ≥1 kiện còn bành chưa xuất mang đúng bọc / có pallet đang lọc.
  const skEligibleLots = useMemo(
    () =>
      skBaseLots.filter((l) => {
        const kiens = skOpenKiens(l);
        if (kiens.length === 0) return false;
        return kiens.some(
          (x) =>
            (!skFilterBoc || x.boc === skFilterBoc) &&
            (!skFilterPallet || x.pallet.includes(skFilterPallet)),
        );
      }),
    [skBaseLots, skOpenKiens, skFilterBoc, skFilterPallet],
  );

  const skLoaiOptions = useMemo(
    () => [...new Set(lots.filter((l) => normalizeLotStatus(l.trang_thai) === "Hoàn thành").map((l) => l.loai_csr))],
    [lots],
  );
  const skBocOptions = useMemo(
    () =>
      [
        ...new Set(
          skBaseLots
            .flatMap((l) => skOpenKiens(l))
            .filter((x) => !skFilterPallet || x.pallet.includes(skFilterPallet))
            .map((x) => x.boc)
            .filter(Boolean),
        ),
      ].sort() as string[],
    [skBaseLots, skOpenKiens, skFilterPallet],
  );
  const skPalletOptions = useMemo(
    () =>
      [
        ...new Set(
          skBaseLots
            .flatMap((l) => skOpenKiens(l))
            .filter((x) => !skFilterBoc || x.boc === skFilterBoc)
            .flatMap((x) => x.pallet)
            .filter(Boolean),
        ),
      ].sort() as string[],
    [skBaseLots, skOpenKiens, skFilterBoc],
  );
  // Nguồn bắt buộc theo tab: Thay bọc cần bọc hiện tại, Sang kiện cần pallet hiện tại.
  const skSourceReady = skTab === "thay_boc" ? !!skFilterBoc : !!skFilterPallet;
  // Kiện mang đúng nguồn đang chọn (chỉ kiện này được hiện/chọn ở thẻ lô đang chờ).
  const skKienInSource = useCallback(
    (p: SkPendingLot, k: SkKienKey) => {
      if (!p.avail) return false;
      return skTab === "thay_boc"
        ? p.avail[k].boc === skFilterBoc
        : p.avail[k].pallet.includes(skFilterPallet);
    },
    [skTab, skFilterBoc, skFilterPallet],
  );
  const skCanPick = useCallback(
    (p: SkPendingLot, k: SkKienKey) => skKienSelectable(p, k) && skKienInSource(p, k),
    [skKienInSource],
  );
  // Bọc mới hợp lệ = giao getBocsForLoaiCSR theo (dây chuyền, CSR) của các lô đang chờ (chưa có lô → theo
  // lọc), trừ bọc nguồn (không thay nhãn → nhãn). Server cũng kiểm lại.
  const skNewBocOptions = useMemo(() => {
    const inferDc = (csr: string) => dayChuyenForCsr(csr, gradeCfg);
    const pairs: Array<[string, string]> =
      skPending.length > 0
        ? skPending.map((p) => [normalizeDayChuyen(p.lot.day_chuyen), p.lot.loai_csr])
        : skFilterLoai
          ? [[skFilterDC ? normalizeDayChuyen(skFilterDC) : inferDc(skFilterLoai), skFilterLoai]]
          : [];
    let opts: string[] | null = null;
    for (const [dc, csr] of pairs) {
      const list = getBocsForLoaiCSR(dc, csr);
      opts = opts ? opts.filter((b) => list.includes(b)) : list;
    }
    return (opts ?? skBocOptions).filter((b) => b !== skFilterBoc);
  }, [skPending, skFilterLoai, skFilterDC, skBocOptions, skFilterBoc, getBocsForLoaiCSR, gradeCfg]);
  const skToBocValid = !!skToBoc && skNewBocOptions.includes(skToBoc);
  // Sang kiện: lô có kiện đang chọn mà tập pallet hiện tại trùng đúng tập pallet mới.
  const skPalletDupLots = useMemo(() => {
    if (skTab !== "sang_kien" || skToPallet.length === 0) return [] as string[];
    const norm = (arr: string[]) => [...new Set(arr.map((x) => x.trim()).filter(Boolean))].sort().join("|");
    const target = norm(skToPallet);
    return skPending
      .filter((p) => p.avail && SK_KIEN_KEYS.some((k) => p[`kien_${k}`] > 0 && norm(p.avail![k].pallet) === target))
      .map((p) => p.lot.ma_lo);
  }, [skTab, skToPallet, skPending]);

// Create view computed
  const nganKgMap = useMemo(() => {
    const map: Record<string, number> = {};
    contributions.forEach((c) => {
      if (c.ngan_id) {
        map[c.ngan_id] = (map[c.ngan_id] || 0) + (c.tong_kg_cua_ca || 0);
      }
    });
    return map;
  }, [contributions]);

  const bagSuggestionMap = useMemo(() => {
    const exact = new Map<string, string>();
    const byLoai = new Map<string, string>();
    const sortedLots = [...lots].sort(compareLotRecency);

    sortedLots.forEach((lot) => {
      const normalizedDc = normalizeDayChuyen(lot.day_chuyen);
      const exactKey = [normalizedDc, lot.loai_csr, Number(lot.loai_banh)].join("::");
      const loaiKey = [normalizedDc, lot.loai_csr].join("::");
      if (!exact.has(exactKey) && lot.boc) exact.set(exactKey, lot.boc);
      if (!byLoai.has(loaiKey) && lot.boc) byLoai.set(loaiKey, lot.boc);
    });

    return { exact, byLoai };
  }, [lots]);

  const getSuggestedBoc = (
    dayChuyenVal: string,
    loaiCsr: string,
    loaiBanh: number,
    fallback = "",
  ) => {
    const normalizedDc = normalizeDayChuyen(dayChuyenVal);
    const bocOptions = getBocsForLoaiCSR(dayChuyenVal, loaiCsr);
    const exactKey = [normalizedDc, loaiCsr, Number(loaiBanh)].join("::");
    const loaiKey = [normalizedDc, loaiCsr].join("::");
    const historyMatch =
      bagSuggestionMap.exact.get(exactKey) || bagSuggestionMap.byLoai.get(loaiKey) || "";

    if (historyMatch && bocOptions.includes(historyMatch)) return historyMatch;
    return defaultBoc(packaging, dayChuyenVal, loaiCsr) || fallback;
  };

  const latestLotByNganId = useMemo(() => {
    const map = new Map<string, Lot>();
    const sortedLots = [...lots].sort(compareLotRecency);
    sortedLots.forEach((lot) => {
      if (!lot.ngan_id || map.has(lot.ngan_id)) return;
      map.set(lot.ngan_id, lot);
    });
    return map;
  }, [lots]);

  const compareProductNgans = useCallback((a: Ngan, b: Ngan) => {
    const aInProduction = normalizeStorageStatus(a.trang_thai) === STORAGE_STATUS_IN_PRODUCTION;
    const bInProduction = normalizeStorageStatus(b.trang_thai) === STORAGE_STATUS_IN_PRODUCTION;
    if (aInProduction !== bInProduction) return aInProduction ? -1 : 1;

    const latestA = latestLotByNganId.get(a.id);
    const latestB = latestLotByNganId.get(b.id);
    if (latestA && latestB) {
      const recencyDiff = compareLotRecency(latestA, latestB);
      if (recencyDiff !== 0) return recencyDiff;
    } else if (latestA || latestB) {
      return latestA ? -1 : 1;
    }

    const aStandard = getStandardNganNumber(a);
    const bStandard = getStandardNganNumber(b);
    if (aStandard !== null && bStandard !== null) return aStandard - bStandard;
    if (aStandard !== null) return -1;
    if (bStandard !== null) return 1;
    return `${a.ten_ngan} ${a.ma_ngan}`.localeCompare(`${b.ten_ngan} ${b.ma_ngan}`, "vi");
  }, [latestLotByNganId]);

  const productNganOptions = useMemo(() => {
    const validLoaiNl = getValidLoaiNlOptions(session.day_chuyen);

    return ngans
      .filter((n) => {
        if (!validLoaiNl.includes(normalizeLoaiNl(n.loai_nl))) return false;
        if (Number(n.tong_kho || 0) <= 0) return false;
        return isProductSelectableStorageStatus(n.trang_thai);
      })
      .sort(compareProductNgans);
  }, [ngans, session.day_chuyen, compareProductNgans]);
  const editCurrentNgan = useMemo(
    () => ngans.find((item) => item.id === editForm.ngan_id) || null,
    [editForm.ngan_id, ngans],
  );
  const editProductNganOptions = useMemo(() => {
    const validLoaiNl = getValidLoaiNlOptions(editForm.day_chuyen);
    const selectable = ngans.filter((n) => {
      if (!validLoaiNl.includes(normalizeLoaiNl(n.loai_nl))) return false;
      if (Number(n.tong_kho || 0) <= 0) return false;
      return isProductSelectableStorageStatus(n.trang_thai);
    });
    if (
      editCurrentNgan &&
      validLoaiNl.includes(normalizeLoaiNl(editCurrentNgan.loai_nl)) &&
      Number(editCurrentNgan.tong_kho || 0) > 0 &&
      !selectable.some((item) => item.id === editCurrentNgan.id)
    ) {
      selectable.push(editCurrentNgan);
    }
    return selectable.sort(compareProductNgans);
  }, [compareProductNgans, editCurrentNgan, editForm.day_chuyen, ngans]);
  const editProjectedNganMeta = useMemo(() => {
    if (!editForm.ngan_id) return null;
    const ngan = ngans.find((item) => item.id === editForm.ngan_id);
    if (!ngan || Number(ngan.tong_kho || 0) <= 0) return null;
    const targetTxId = editTransactionId;
    const totalKgWithoutTarget = lots.reduce((sum, lot) => {
      const lotTransactions = lot.lot_transactions || [];
      return (
        sum +
        lotTransactions.reduce((inner, tx) => {
          if (targetTxId && tx.id === targetTxId) return inner;
          return inner + (tx.ngan_id === editForm.ngan_id ? Number(tx.so_kg || 0) : 0);
        }, 0)
      );
    }, 0);
    const projectedKg =
      totalKgWithoutTarget + banhToKg(editForm.tong_banh, editForm.loai_banh);
    const projectedPct =
      ngan.tong_kho > 0 ? (projectedKg / Number(ngan.tong_kho || 0)) * 100 : 0;
    return {
      ngan,
      projectedKg,
      projectedPct,
      remainingKg: Math.max(Number(ngan.tong_kho || 0) - projectedKg, 0),
    };
  }, [editForm.loai_banh, editForm.ngan_id, editForm.tong_banh, editTransactionId, lots, ngans]);
  // Giữ bọc đang lưu của giao dịch dù đã tắt trong cấu hình (không làm mất dữ liệu cũ).
  const editBocOptions = useMemo(
    () => mergeWithLegacy(getBocsForLoaiCSR(editForm.day_chuyen, editForm.loai_csr), editForm.boc),
    [editForm.day_chuyen, editForm.loai_csr, editForm.boc, getBocsForLoaiCSR],
  );

  // Lô ngoại lệ, CSR5 gom dần nhiều ca, dở dang là bình thường ⇒ không nhắc
  const allDorDangLots = lots.filter(
    (l) =>
      !isThuPham(l.loai_csr) &&
      normalizeLotStatus(l.trang_thai) === "Dở dang" &&
      l.tong_banh > 0 &&
      (!filterDC ||
        normalizeDayChuyen(l.day_chuyen) === normalizeDayChuyen(filterDC)),
  );
  const createDorDangLots = lots.filter(
    (l) =>
      !isThuPham(l.loai_csr) &&
      normalizeLotStatus(l.trang_thai) === "Dở dang" &&
      l.tong_banh > 0 &&
      normalizeDayChuyen(l.day_chuyen) === normalizeDayChuyen(session.day_chuyen),
  );
  const dorDangCountByNganId = useMemo(() => {
    // Đếm theo TẤT CẢ ngăn thực sự có giao dịch của lô (lot_transactions.ngan_id),
    // không chỉ theo lots.ngan_id đơn — vì syncLotMasterSnapshot() luôn ghi đè
    // lots.ngan_id bằng giao dịch mới nhất, nên 1 lô dở dang trải qua 2 ngăn
    // khác ngày sẽ bị bỏ sót cảnh báo ở ngăn dùng NGÀY ĐẦU nếu chỉ đọc lots.ngan_id.
    const map: Record<string, number> = {};
    createDorDangLots.forEach((lot) => {
      const nganIds = new Set<string>();
      (lot.lot_transactions || []).forEach((tx) => {
        if (tx.ngan_id) nganIds.add(tx.ngan_id);
      });
      if (nganIds.size === 0 && lot.ngan_id) {
        // Lô chưa có giao dịch nào ghi nhận (vd vừa tạo) — fallback dùng ngan_id của lô
        nganIds.add(lot.ngan_id);
      }
      nganIds.forEach((nganId) => {
        map[nganId] = (map[nganId] || 0) + 1;
      });
    });
    return map;
  }, [createDorDangLots]);
  const kgLanNay = useMemo(() => {
    let total = 0;
    caSections.forEach((cs) => {
      cs.blocks.forEach((block) => {
        block.lots.forEach((lot) => {
          total += banhToKg(getLotDraftAddedBanh(lot), block.loai_banh);
        });
      });
    });
    return Math.round(total * 100) / 100;
  }, [caSections]);
  const blockKgById = useMemo(() => {
    const map: Record<string, number> = {};
    caSections.forEach((cs) => {
      cs.blocks.forEach((block) => {
        map[block.id] = Math.round(
          block.lots.reduce(
            (sum, lot) => sum + banhToKg(getLotDraftAddedBanh(lot), block.loai_banh),
            0,
          ) * 100,
        ) / 100;
      });
    });
    return map;
  }, [caSections]);
  const draftKgByNganId = useMemo(() => {
    const map: Record<string, number> = {};
    caSections.forEach((cs) => {
      cs.blocks.forEach((block) => {
        if (!block.ngan_id) return;
        map[block.ngan_id] = (map[block.ngan_id] || 0) + (blockKgById[block.id] || 0);
      });
    });
    return map;
  }, [blockKgById, caSections]);
  const nganProjectionMap = useMemo(() => {
    const map = new Map<
      string,
      {
        ngan: Ngan;
        existingKg: number;
        draftKg: number;
        projectedKg: number;
        projectedPct: number;
        isBlocked: boolean;
        canMarkDone: boolean;
      }
    >();
    ngans.forEach((ngan) => {
      const existingKg = nganKgMap[ngan.id] || 0;
      const draftKg = draftKgByNganId[ngan.id] || 0;
      const projectedKg = existingKg + draftKg;
      const projectedPct =
        Number(ngan.tong_kho || 0) > 0 ? (projectedKg / ngan.tong_kho) * 100 : 0;
      map.set(ngan.id, {
        ngan,
        existingKg,
        draftKg,
        projectedKg,
        projectedPct: normalizeProjectedPct(projectedPct),
        isBlocked: isProjectedPctBlocked(projectedPct),
        canMarkDone: isReadyForProducedMark(projectedPct),
      });
    });
    return map;
  }, [draftKgByNganId, nganKgMap, ngans]);
  const blocksMissingNgan = useMemo(
    () =>
      caSections.flatMap((cs) =>
        cs.blocks
          .filter((block) => !block.ngan_id)
          .map((block, blockIdx) => ({ ca: cs.ca, blockId: block.id, blockIndex: blockIdx })),
      ),
    [caSections],
  );
  const blockedNganProjections = useMemo(
    () =>
      Array.from(nganProjectionMap.values()).filter(
        (item) => item.draftKg > 0 && item.isBlocked,
      ),
    [nganProjectionMap],
  );
  const readyNganProjections = useMemo(
    () =>
      Array.from(nganProjectionMap.values()).filter(
        (item) => item.draftKg > 0 && item.canMarkDone,
      ),
    [nganProjectionMap],
  );
  const sessionYear = normalizeLotYear(session.year, session.ngay_sx);
  const createRangeConflicts = useMemo<CreateRangeConflict[]>(() => {
    const conflicts: CreateRangeConflict[] = [];
    const plannedLots = new Map<string, { blockId: string; num: number }>();

    caSections.forEach((cs, caIdx) => {
      cs.blocks.forEach((block, blockIdx) => {
        const previousBlock = getPreviousBlock(caSections, caIdx, blockIdx);
        const series = getBlockLotSeries(block, session.suffix, sessionYear);
        const draftByNum = new Map(block.lots.map((lot) => [lot.num, lot]));
        const conflictedCodes = new Set<string>();

        lots.forEach((lot) => {
          if (!isSameLotSeries(lot, series)) return;
          if (lot.num < block.from_num || lot.num > block.to_num) return;
          const matchingDraft = draftByNum.get(lot.num);
          const isAllowedContinuation =
            matchingDraft?.is_continuation &&
            matchingDraft.num === block.from_num &&
            Number(lot.loai_banh) === Number(block.loai_banh) &&
            normalizeLotStatus(lot.trang_thai) === "Dở dang";
          if (!isAllowedContinuation) {
            conflictedCodes.add(lot.ma_lo);
          }
        });

        block.lots.forEach((lotDraft) => {
          const planKey = `${buildLotSeriesKey(series)}::${lotDraft.num}`;
          const plannedOwner = plannedLots.get(planKey);
          if (!plannedOwner) {
            plannedLots.set(planKey, { blockId: block.id, num: lotDraft.num });
            return;
          }

          const isAllowedContinuation =
            lotDraft.is_continuation &&
            lotDraft.num === block.from_num &&
            plannedOwner.blockId === previousBlock?.id &&
            previousBlock?.lots.at(-1)?.num === lotDraft.num &&
            isSameBlockSeries(previousBlock, block);

          if (!isAllowedContinuation) {
            conflictedCodes.add(buildMaLo(lotDraft.num, session.suffix, sessionYear));
          }
        });

        if (conflictedCodes.size === 0) return;

        conflicts.push({
          blockId: block.id,
          ca: cs.ca,
          blockIndex: blockIdx,
          lotCodes: Array.from(conflictedCodes).sort((a, b) => a.localeCompare(b, "vi")),
        });
      });
    });

    return conflicts;
  }, [caSections, lots, session.suffix, sessionYear]);
  const createRangeConflictByBlockId = useMemo(
    () => new Map(createRangeConflicts.map((issue) => [issue.blockId, issue])),
    [createRangeConflicts],
  );
  const canSaveCurrentSession =
    blocksMissingNgan.length === 0 &&
    blockedNganProjections.length === 0 &&
    createRangeConflicts.length === 0;
  const sessionTotals = useMemo(() => {
    let lots_count = 0,
      banh = 0;
    caSections.forEach((cs) => {
      cs.blocks.forEach((block) => {
        block.lots.forEach((lot) => {
          if (lot.is_already_completed) return;
          if (!lot.is_continuation) lots_count++;
          banh += getLotDraftAddedBanh(lot);
        });
      });
    });
    return { lots_count, banh };
  }, [caSections]);

  const jumpLotNums = useMemo(() => {
    const missing = new Set<number>();
    const plannedBySeries = new Map<string, number[]>();

    caSections.forEach((cs) => {
      cs.blocks.forEach((block) => {
        const series = getBlockLotSeries(block, session.suffix, sessionYear);
        const seriesKey = buildLotSeriesKey(series);
        const plannedNums = block.lots.map((lot) => lot.num).filter((num) => num > 0);
        if (!plannedNums.length) return;
        const current = plannedBySeries.get(seriesKey) || [];
        plannedBySeries.set(seriesKey, current.concat(plannedNums));
      });
    });

    plannedBySeries.forEach((plannedNums, seriesKey) => {
      const [loai_csr, suffix, year] = seriesKey.split("::");
      const series: LotSeries = {
        loai_csr,
        suffix,
        year,
      };
      const existingNums = lots
        .filter((l) => isSameLotSeries(l, series))
        .map((l) => l.num)
        .filter((num) => num > 0);
      getJumpedLotNums(existingNums, plannedNums).forEach((num) => missing.add(num));
    });

    return Array.from(missing).sort((a, b) => a - b);
  }, [caSections, lots, session.suffix, sessionYear]);

  const getMaxLotNum = (
    loai_csr: string,
    suffix: string,
    year: string,
  ) =>
    lots
      .filter((l) => isSameLotSeries(l, { loai_csr, suffix, year }))
      .reduce((m, l) => Math.max(m, l.num || 0), 0);

  const getSuggestedStartNum = (
    loai_csr: string,
    loai_banh: number,
    suffix: string,
    year: string,
  ) => {
    const latestDang = lots
      .filter(
        (l) =>
          isSameLotSeries(l, { loai_csr, suffix, year }) &&
          Number(l.loai_banh) === Number(loai_banh) &&
          normalizeLotStatus(l.trang_thai) === "Dở dang",
      )
      .sort((a, b) => {
        if (b.ngay_sx !== a.ngay_sx) return b.ngay_sx.localeCompare(a.ngay_sx);
        return (CA_ORDER_MAP[b.ca] || 0) - (CA_ORDER_MAP[a.ca] || 0);
      })[0];

    return latestDang?.num ?? getMaxLotNum(loai_csr, suffix, year) + 1;
  };

  const getSectionLastDraft = (section?: CaSection) =>
    section?.blocks.at(-1)?.lots.at(-1);

  function getPreviousBlock(
    sections: CaSection[],
    caIdx: number,
    blockIdx: number,
  ): CaBlock | undefined {
    if (blockIdx > 0) return sections[caIdx]?.blocks[blockIdx - 1];
    return sections[caIdx - 1]?.blocks.at(-1);
  }

  const getBlockStartPlan = (
    block: Pick<CaBlock, "loai_csr" | "loai_banh" | "from_num" | "to_num">,
    previousBlock?: CaBlock,
  ) => {
    if (!previousBlock || !isSameBlockNumberSeries(previousBlock, block)) {
      const suggested = getSuggestedStartNum(
        block.loai_csr,
        block.loai_banh,
        session.suffix,
        sessionYear,
      );
      return {
        fromNum: block.from_num > 0 ? block.from_num : suggested,
        inheritedDraft: undefined as LotDraft | undefined,
      };
    }

    const prevLastDraft = previousBlock.lots.at(-1);
    if (
      isSameBlockSeries(previousBlock, block) &&
      normalizeLotStatus(prevLastDraft?.trang_thai) === "Dở dang"
    ) {
      return {
        fromNum: previousBlock.to_num,
        inheritedDraft: prevLastDraft,
      };
    }

    return {
      fromNum: previousBlock.to_num + 1,
      inheritedDraft: undefined as LotDraft | undefined,
    };
  };

  const regenerateBlock = (
    block: CaBlock,
    prevDraft?: LotDraft,
    currentDrafts: LotDraft[] = block.lots,
    overrideSuffix?: string,
    overrideYear?: string,
  ): CaBlock => ({
    ...block,
    loai_banh: getLoaiBanhConfig(block.loai_csr, block.loai_banh).loai_banh,
    lots: generateLotDrafts(
      block.from_num,
      block.to_num,
      overrideSuffix ?? session.suffix,
      block.loai_csr,
      block.loai_banh,
      lots,
      overrideYear ?? sessionYear,
      prevDraft,
      currentDrafts,
    ),
  });

  const realignFollowingBlocks = (
    sections: CaSection[],
    startCaIdx: number,
    startBlockIdx: number,
  ) => {
    return sections.reduce<CaSection[]>((acc, section, caIndex) => {
      const nextSection: CaSection = { ...section, blocks: [] };
      section.blocks.forEach((block, blockIndex) => {
        if (
          caIndex < startCaIdx ||
          (caIndex === startCaIdx && blockIndex <= startBlockIdx)
        ) {
          nextSection.blocks.push(block);
          return;
        }
        const previousBlock = getPreviousBlock([...acc, nextSection], caIndex, blockIndex);
        if (!previousBlock || !isSameBlockNumberSeries(previousBlock, block)) {
          nextSection.blocks.push(block);
          return;
        }
        const startPlan = getBlockStartPlan(block, previousBlock);
        const shouldContinue =
          normalizeLotStatus(startPlan.inheritedDraft?.trang_thai) === "Dở dang";
        const currentFirstLot = block.lots[0];
        const needsRealign =
          block.from_num !== startPlan.fromNum ||
          (shouldContinue && !currentFirstLot?.is_continuation) ||
          (!shouldContinue && currentFirstLot?.is_continuation);

        nextSection.blocks.push(
          needsRealign
            ? regenerateBlock(
                {
                  ...block,
                  from_num: startPlan.fromNum,
                  to_num: Math.max(startPlan.fromNum, block.to_num),
                },
                startPlan.inheritedDraft,
              )
            : block,
        );
      });
      acc.push(nextSection);
      return acc;
    }, []);
  };

// Session handlers
  const autoSelectNganId = (dayChuyenVal: string): string => {
    const validLoaiNl = getValidLoaiNlOptions(dayChuyenVal);
    const available = ngans
      .filter((n) => {
        if (!validLoaiNl.includes(normalizeLoaiNl(n.loai_nl))) return false;
        if (Number(n.tong_kho || 0) <= 0) return false;
        return isProductSelectableStorageStatus(n.trang_thai);
      })
      .sort(compareProductNgans);
    return available[0]?.id || "";
  };

  const normalizeImageCode = (value: string) =>
    value
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "")
      .replace(/[^A-Z0-9/.-]/g, "")
      .slice(0, 40);

  const createEmptyImageCodes = (count: number) =>
    Array.from({ length: Math.max(0, count) }, () => "");

  const extractCodesFromImages = useCallback(
    async (imageUrls: string[]) => {
      if (!factoryId || imageUrls.length === 0) return [];
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      if (!data.session?.access_token) {
        throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
      }

      const response = await fetch("/api/product/extract-image-codes", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${data.session.access_token}`,
        },
        body: JSON.stringify({
          factoryId,
          imageUrls: imageUrls.slice(0, MAX_PRODUCT_IMAGE_COUNT),
        }),
      });

      const payload = (await response.json().catch(() => null)) as
        | { error?: string; codes?: string[] }
        | null;

      if (!response.ok) {
        throw new Error(payload?.error || "Không OCR được mã ảnh.");
      }

      return (payload?.codes || []).map((item) => normalizeImageCode(item || ""));
    },
    [factoryId],
  );

  const extractCodesFromImagesBestEffort = useCallback(
    async (imageUrls: string[]) => {
      if (imageUrls.length === 0) return [];
      try {
        const codes = await extractCodesFromImages(imageUrls);
        return Array.from({ length: imageUrls.length }, (_, index) =>
          normalizeImageCode(codes[index] || ""),
        );
      } catch (error) {
        console.warn("[product] OCR skipped, keeping uploaded images", error);
        return createEmptyImageCodes(imageUrls.length);
      }
    },
    [extractCodesFromImages],
  );

  const handleSessionImageUploadComplete = async (slot: 1 | 2, publicUrl: string) => {
    setImageCodeLoadingSlots((prev) => {
      const next = new Set(prev);
      next.add(slot);
      return next;
    });
    try {
      const [detectedCode] = await extractCodesFromImagesBestEffort([publicUrl]);
      updateSession(
        slot === 1
          ? { image_url_1: publicUrl, image_code_1: detectedCode || "" }
          : { image_url_2: publicUrl, image_code_2: detectedCode || "" },
      );
    } finally {
      setImageCodeLoadingSlots((prev) => {
        const next = new Set(prev);
        next.delete(slot);
        return next;
      });
    }
  };

  const applySessionImageUrls = (urls: [string, string]) => {
    updateSession({
      image_url_1: urls[0],
      image_url_2: urls[1],
      image_code_1: session.image_url_1 === urls[0] ? session.image_code_1 : urls[0] ? "" : "",
      image_code_2: session.image_url_2 === urls[1] ? session.image_code_2 : urls[1] ? "" : "",
    });
  };

  const handleSessionImagesUploadComplete = async (
    payloads: Array<{ slot: 1 | 2; publicUrl: string }>,
  ) => {
    await Promise.all(
      payloads.map(({ slot, publicUrl }) => handleSessionImageUploadComplete(slot, publicUrl)),
    );
  };

  const applyDateEditImageUrls = (urls: [string, string]) => {
    setDateEditHeader((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        image_url_1: urls[0],
        image_url_2: urls[1],
        image_code_1: prev.image_url_1 === urls[0] ? prev.image_code_1 : urls[0] ? "" : "",
        image_code_2: prev.image_url_2 === urls[1] ? prev.image_code_2 : urls[1] ? "" : "",
      };
    });
  };

  const handleDateEditImageUploadComplete = async (slot: 1 | 2, publicUrl: string) => {
    setImageCodeLoadingSlots((prev) => {
      const next = new Set(prev);
      next.add(slot);
      return next;
    });
    try {
      const [detectedCode] = await extractCodesFromImagesBestEffort([publicUrl]);
      setDateEditHeader((prev) =>
        prev
          ? {
              ...prev,
              ...(slot === 1
                ? { image_url_1: publicUrl, image_code_1: detectedCode || "" }
                : { image_url_2: publicUrl, image_code_2: detectedCode || "" }),
            }
          : prev,
      );
    } finally {
      setImageCodeLoadingSlots((prev) => {
        const next = new Set(prev);
        next.delete(slot);
        return next;
      });
    }
  };

  const handleDateEditImagesUploadComplete = async (
    payloads: Array<{ slot: 1 | 2; publicUrl: string }>,
  ) => {
    await Promise.all(
      payloads.map(({ slot, publicUrl }) => handleDateEditImageUploadComplete(slot, publicUrl)),
    );
  };

  const updateSession = (patch: Partial<SessionHeader>) => {
    setSession((prev) => {
      const next = { ...prev, ...patch };
      if (patch.year !== undefined) {
        sessionYearTouchedRef.current = true;
        next.year = normalizeLotYear(patch.year, prev.year);
      } else if (patch.ngay_sx !== undefined && !sessionYearTouchedRef.current) {
        next.year = normalizeLotYear(yearFromDate(patch.ngay_sx));
      }
      if (patch.day_chuyen !== undefined) {
        const csrOpts = getLoaiCSRByDayChuyen(patch.day_chuyen, factoryPrefix);
        next.loai_csr = csrOpts[0] || "";
        const cfg = getLoaiBanhConfig(next.loai_csr, next.loai_banh);
        next.loai_banh = cfg.loai_banh;
        next.boc = getSuggestedBoc(patch.day_chuyen, next.loai_csr, next.loai_banh, next.boc);
        next.ngan_id = autoSelectNganId(patch.day_chuyen);
        next.so_ca = 2;
      }
      if (patch.suffix !== undefined) {
        // Hậu tố thu mua ⇒ ký hiệu KT mặc định "TM"; chỉ thay khi ô đang trống / đang là mặc định của hậu tố cũ.
        const defOf = (suffix: string) =>
          isThuMuaSuffix(suffix, suffixList as LotSuffixRow[]) ? THU_MUA_NOTE : "";
        if (!prev.ghi_chu || prev.ghi_chu === defOf(prev.suffix)) next.ghi_chu = defOf(next.suffix);
      }
      if (patch.loai_csr !== undefined || patch.loai_banh !== undefined) {
        const cfg = getLoaiBanhConfig(next.loai_csr, next.loai_banh);
        next.loai_banh = cfg.loai_banh;
        next.boc = getSuggestedBoc(next.day_chuyen, next.loai_csr, next.loai_banh, next.boc);
      }
      return next;
    });
    if (
      patch.loai_csr !== undefined ||
      patch.suffix !== undefined ||
      patch.loai_banh !== undefined ||
      patch.ngay_sx !== undefined ||
      patch.year !== undefined ||
      patch.day_chuyen !== undefined
    ) {
      const newYear =
        patch.year !== undefined
          ? normalizeLotYear(patch.year, session.year)
          : patch.ngay_sx !== undefined && !sessionYearTouchedRef.current
            ? normalizeLotYear(yearFromDate(patch.ngay_sx), session.year)
            : normalizeLotYear(session.year, session.ngay_sx);
      const newSuffix = patch.suffix ?? session.suffix;
      setCaSections((prev) => {
        return prev.map((cs, ci) => {
          const prevLast = ci > 0 ? getSectionLastDraft(prev[ci - 1]) : undefined;
          return {
            ...cs,
            blocks: cs.blocks.map((block, bi) => {
              const nextBlock = { ...block };
              if (patch.day_chuyen !== undefined) {
                const csrOpts = getLoaiCSRByDayChuyen(patch.day_chuyen, factoryPrefix);
                nextBlock.loai_csr = csrOpts[0] || nextBlock.loai_csr;
                const cfg = getLoaiBanhConfig(nextBlock.loai_csr, nextBlock.loai_banh);
                nextBlock.loai_banh = cfg.loai_banh;
                nextBlock.ngan_id = autoSelectNganId(patch.day_chuyen);
                nextBlock.boc = getSuggestedBoc(
                  patch.day_chuyen,
                  nextBlock.loai_csr,
                  nextBlock.loai_banh,
                  nextBlock.boc,
                );
              }
              if (
                ci === 0 &&
                bi === 0 &&
                (patch.suffix !== undefined ||
                  patch.loai_csr !== undefined ||
                  patch.loai_banh !== undefined ||
                  patch.ngay_sx !== undefined ||
                  patch.year !== undefined ||
                  patch.day_chuyen !== undefined)
              ) {
                nextBlock.loai_csr = patch.loai_csr ?? nextBlock.loai_csr;
                nextBlock.loai_banh = patch.loai_banh ?? nextBlock.loai_banh;
                nextBlock.from_num = getSuggestedStartNum(
                  nextBlock.loai_csr,
                  nextBlock.loai_banh,
                  newSuffix,
                  newYear,
                );
                nextBlock.to_num = Math.max(nextBlock.from_num, nextBlock.to_num);
              }
              const inherited =
                bi === 0 && normalizeLotStatus(prevLast?.trang_thai) === "Dở dang"
                  ? prevLast
                  : undefined;
              return regenerateBlock(nextBlock, inherited, block.lots, newSuffix, newYear);
            }),
          };
        });
      });
    }
  };

  const updateSoCa = (so_ca: 1 | 2 | 3) => {
    setSession((prev) => ({ ...prev, so_ca }));
    const suggestedCaOrder = getSuggestedCaSequence(lots, session.ngay_sx, so_ca);
    setCaSections((prev) => {
      const next: CaSection[] = [];
      for (let i = 0; i < so_ca; i++) {
        const preferredCa =
          i === 1 && so_ca === 2
            ? getSuggestedFollowUpCa(
                (next[0]?.ca || suggestedCaOrder[0] || "A") as "A" | "B" | "C",
                lots,
                session.ngay_sx,
              )
            : ((prev[i]?.ca || suggestedCaOrder[i] || CA_OPTS[i]) as "A" | "B" | "C");
        if (prev[i]) {
          next.push({ ...prev[i], ca: preferredCa });
          continue;
        }
        const prevSection = next[i - 1];
        const templateBlock = prevSection?.blocks.at(-1) || defaultBlock(session, getSuggestedStartNum(session.loai_csr, session.loai_banh, session.suffix, sessionYear));
        const previousBlock = prevSection?.blocks.at(-1);
        const startPlan = getBlockStartPlan(templateBlock, previousBlock);
        next.push({
          ca: preferredCa,
          blocks: [
            regenerateBlock(
              {
                ...defaultBlock(templateBlock, startPlan.fromNum),
                loai_csr: templateBlock.loai_csr,
                loai_banh: templateBlock.loai_banh,
                boc: templateBlock.boc,
                tham: templateBlock.tham,
                pallet: [...templateBlock.pallet],
                nap: { ...(templateBlock.nap || {}) },
                from_num: startPlan.fromNum,
                to_num: Math.max(startPlan.fromNum, startPlan.fromNum),
              },
              startPlan.inheritedDraft,
            ),
          ],
        });
      }
      return next;
    });
  };

  const updateCaLabel = (idx: number, ca: "A" | "B" | "C") => {
    setCaSections((prev) => {
      const next = prev.map((cs, i) => (i === idx ? { ...cs, ca } : cs));
      if (idx === 0 && next.length === 2 && next[1]) {
        next[1] = {
          ...next[1],
          ca: getSuggestedFollowUpCa(ca, lots, session.ngay_sx),
        };
      }
      return next;
    });
  };

  const updateCaBlock = (
    caIdx: number,
    blockIdx: number,
    patch: Partial<CaBlock>,
  ) => {
    const affectsLotDrafts =
      patch.loai_csr !== undefined ||
      patch.loai_banh !== undefined ||
      patch.from_num !== undefined ||
      patch.to_num !== undefined;

    setCaSections((prev) =>
      realignFollowingBlocks(prev.map((cs, ci) => {
        if (ci !== caIdx) return cs;
        const blocks = cs.blocks.map((block, bi) => {
          if (bi !== blockIdx) return block;
          const nextBlock = {
            ...block,
            ...patch,
            pallet: patch.pallet ? [...patch.pallet] : block.pallet,
          };
          // GĐ3B: đổi sang pallet không cần nắp ⇒ bỏ nắp.
          if (patch.pallet && !palletNeedsNap(packaging, palletComps, nextBlock.pallet)) nextBlock.nap = {};
          if (patch.loai_csr !== undefined || patch.loai_banh !== undefined) {
            const cfg = getLoaiBanhConfig(nextBlock.loai_csr, nextBlock.loai_banh);
            nextBlock.loai_banh = cfg.loai_banh;
          }
          const previousBlock = getPreviousBlock(prev, caIdx, blockIdx);
          if (patch.loai_csr !== undefined) {
            nextBlock.boc =
              patch.boc ??
              getSuggestedBoc(
                session.day_chuyen,
                nextBlock.loai_csr,
                nextBlock.loai_banh,
                nextBlock.boc,
              );
          }
          if (!affectsLotDrafts) {
            return nextBlock;
          }
          if (patch.loai_csr !== undefined || patch.loai_banh !== undefined) {
            const startPlan = getBlockStartPlan(nextBlock, previousBlock);
            nextBlock.from_num = startPlan.fromNum;
            nextBlock.to_num = Math.max(startPlan.fromNum, nextBlock.to_num);
            return regenerateBlock(nextBlock, startPlan.inheritedDraft, block.lots);
          }
          const inheritedDraft =
            previousBlock &&
            isSameBlockSeries(previousBlock, nextBlock) &&
            normalizeLotStatus(previousBlock.lots.at(-1)?.trang_thai) === "Dở dang" &&
            previousBlock.lots.at(-1)?.num === nextBlock.from_num
              ? previousBlock.lots.at(-1)
              : undefined;
          return regenerateBlock(nextBlock, inheritedDraft, block.lots);
        });
        return { ...cs, blocks };
      }), caIdx, blockIdx),
    );
  };

  const addCaBlock = (caIdx: number) => {
    setCaSections((prev) =>
      prev.map((cs, ci) => {
        if (ci !== caIdx) return cs;
        const lastBlock = cs.blocks.at(-1);
        const template = lastBlock || defaultBlock(session, getSuggestedStartNum(session.loai_csr, session.loai_banh, session.suffix, sessionYear));
        const startPlan = getBlockStartPlan(template, lastBlock);
        const nextBlock = regenerateBlock({
          ...defaultBlock(template, startPlan.fromNum),
          loai_csr: template.loai_csr,
          loai_banh: template.loai_banh,
          boc: template.boc,
          tham: template.tham,
          pallet: [...template.pallet],
          nap: { ...(template.nap || {}) },
          from_num: startPlan.fromNum,
          to_num: startPlan.fromNum,
        }, startPlan.inheritedDraft);
        return { ...cs, blocks: [...cs.blocks, nextBlock] };
      }),
    );
  };

  const removeCaBlock = (caIdx: number, blockIdx: number) => {
    setCaSections((prev) =>
      realignFollowingBlocks(prev.map((cs, ci) => {
        if (ci !== caIdx || cs.blocks.length === 1) return cs;
        return { ...cs, blocks: cs.blocks.filter((_, bi) => bi !== blockIdx) };
      }), caIdx, Math.max(-1, blockIdx - 1)),
    );
  };

// Lot draft handler
  const updateLotDraft = (
    caIdx: number,
    blockIdx: number,
    lotIdx: number,
    patch: Partial<LotDraft>,
  ) => {
    setCaSections((prev) =>
      realignFollowingBlocks(prev.map((cs, ci) => {
        if (ci !== caIdx) return cs;
        return {
          ...cs,
          blocks: cs.blocks.map((block, bi) => {
            if (bi !== blockIdx) return block;
            const cfg = getLoaiBanhConfig(block.loai_csr, block.loai_banh);
            const newLots = block.lots.map((lot, li) => {
              if (li !== lotIdx) return lot;
              const next = { ...lot, ...patch };
              if (next.is_continuation) {
                next.kien_a = next.locked_a
                  ? next.prev_a
                  : Math.min(Math.max(next.kien_a, next.prev_a), cfg.max_per_kien);
                next.kien_b = next.locked_b
                  ? next.prev_b
                  : Math.min(Math.max(next.kien_b, next.prev_b), cfg.max_per_kien);
                next.kien_c = next.locked_c
                  ? next.prev_c
                  : Math.min(Math.max(next.kien_c, next.prev_c), cfg.max_per_kien);
                next.kien_d = next.locked_d
                  ? next.prev_d
                  : Math.min(Math.max(next.kien_d, next.prev_d), cfg.max_per_kien);
              } else {
                next.kien_a = Math.min(Math.max(0, next.kien_a), cfg.max_per_kien);
                next.kien_b = Math.min(Math.max(0, next.kien_b), cfg.max_per_kien);
                next.kien_c = Math.min(Math.max(0, next.kien_c), cfg.max_per_kien);
                next.kien_d = Math.min(Math.max(0, next.kien_d), cfg.max_per_kien);
              }
              return calcDraftTotals(next, block.loai_banh, cfg.lo_tron);
            });
            return { ...block, lots: newLots };
          }),
        };
      }), caIdx, blockIdx),
    );
  };

// Sang kien / Thay boc handlers
  // Nạp bọc/pallet/số bành theo kiện cho mọi lô Hoàn thành (1 lần khi mở modal + sau mỗi lần lưu).
  const loadSkKienInfo = async () => {
    if (!factoryId) return;
    const ids = lots.filter((l) => normalizeLotStatus(l.trang_thai) === "Hoàn thành").map((l) => l.id);
    setSkInfoLoading(true);
    try {
      const token = (await getFreshAuthSession())?.access_token ?? null;
      setSkKienInfo(await loadSkKienAvailability(factoryId, token, ids));
    } catch (e) {
      setSkError(getErrorMessage(e));
    } finally {
      setSkInfoLoading(false);
    }
  };
  const openSk = () => {
    setSkDone(new Set());
    setSkPending([]);
    setSkTab("sang_kien");
    setSkFilterDC(""); setSkFilterLoai(""); setSkFilterBoc(""); setSkFilterPallet(""); setSkSearch("");
    setSkToBoc(""); setSkToPallet([]);
    setSkConfirm(false); setSkError(null);
    setSkKienInfo(null);
    setSkOpen(true);
    void loadSkKienInfo();
  };
  // Đổi tab / đổi nguồn → bỏ các lô đang chờ (kiện hiển thị phụ thuộc nguồn, tránh lẫn).
  const changeSkTab = (tab: "sang_kien" | "thay_boc") => {
    if (tab === skTab) return;
    setSkTab(tab); setSkPending([]); setSkConfirm(false); setSkError(null);
  };
  const changeSkSourceBoc = (v: string) => {
    setSkFilterBoc(v);
    if (skTab === "thay_boc") { setSkPending([]); setSkConfirm(false); }
  };
  const changeSkSourcePallet = (v: string) => {
    setSkFilterPallet(v);
    if (skTab === "sang_kien") { setSkPending([]); setSkConfirm(false); }
  };
  const closeSk = () => {
    setSkOpen(false);
    setSkConfirm(false); setSkError(null);
  };
  // Tròn kiện: thêm lô thì tải số bành đã sản xuất / đã gán đơn xuất theo kiện (server), mặc định
  // chọn mọi kiện đổi được. Kiện đã gán đơn xuất (dù 1 bành) không chọn được.
  const skAddLot = async (lot: Lot) => {
    if (!factoryId || skPending.some((p) => p.lot.id === lot.id)) return;
    if (!skSourceReady) {
      setSkError(skTab === "thay_boc" ? "Chọn bọc hiện tại trước khi thêm lô." : "Chọn pallet hiện tại trước khi thêm lô.");
      return;
    }
    setSkPending((prev) => [...prev, { lot, kien_a: 0, kien_b: 0, kien_c: 0, kien_d: 0, avail: null }]);
    try {
      let avail = skKienInfo?.[lot.id];
      if (!avail) {
        const token = (await getFreshAuthSession())?.access_token ?? null;
        const map = await loadSkKienAvailability(factoryId, token, [lot.id]);
        avail = map[lot.id];
      }
      if (!avail) throw new Error(`Không tải được số liệu kiện của lô ${lot.ma_lo}.`);
      const loaded = avail;
      setSkPending((prev) =>
        prev.map((p) => {
          if (p.lot.id !== lot.id) return p;
          const next: SkPendingLot = { ...p, avail: loaded };
          for (const k of SK_KIEN_KEYS) next[`kien_${k}`] = skCanPick(next, k) ? loaded[k].produced : 0;
          return next;
        }),
      );
    } catch (e) {
      setSkPending((prev) => prev.filter((p) => p.lot.id !== lot.id));
      setSkError(getErrorMessage(e));
    }
  };
  const skRemoveLot = (lotId: string) => {
    setSkPending((prev) => prev.filter((p) => p.lot.id !== lotId));
  };
  const skToggleKien = (lotId: string, k: SkKienKey) => {
    setSkPending((prev) =>
      prev.map((p) => {
        if (p.lot.id !== lotId || !p.avail || !skCanPick(p, k)) return p;
        const field = `kien_${k}` as const;
        return { ...p, [field]: p[field] > 0 ? 0 : p.avail[k].produced };
      }),
    );
  };
  const skSetAll = (lotId: string) => {
    setSkPending((prev) =>
      prev.map((p) => {
        if (p.lot.id !== lotId || !p.avail) return p;
        const next = { ...p };
        for (const k of SK_KIEN_KEYS) next[`kien_${k}`] = skCanPick(p, k) ? p.avail[k].produced : 0;
        return next;
      }),
    );
  };

  const handleSkSave = async () => {
    if (!factoryId || skPending.length === 0) return;
    if (skTab === "thay_boc" && !skToBoc) { setSkError("Chưa chọn bọc mới"); return; }
    if (skTab === "sang_kien" && skToPallet.length === 0) { setSkError("Chưa chọn pallet mới"); return; }
    if (!skSourceReady) { setSkError("Chưa chọn bọc/pallet hiện tại (nguồn)."); return; }
    if (skTab === "thay_boc" && !skToBocValid) { setSkError("Bọc mới trùng bọc hiện tại hoặc không hợp lệ cho CSR của lô."); return; }
    if (skTab === "sang_kien" && skPalletDupLots.length > 0) {
      setSkError(`Pallet mới trùng pallet hiện tại của lô ${skPalletDupLots.join(", ")}.`);
      return;
    }

    setSkSaving(true); setSkError(null);
    try {
      const actorName = currentUser?.full_name || currentUser?.username || null;
      const actorUsername = currentUser?.username || null;
      const convertedIds: string[] = [];
      const historyLots: SkHistoryLotDetail[] = [];
      const lotsPayload: { lotId: string; kiens: SkKienKey[] }[] = [];

      for (const p of skPending) {
        if (!p.avail) { setSkError(`Lô ${p.lot.ma_lo} đang tải số liệu kiện, vui lòng đợi.`); return; }
        const { lot, kien_a, kien_b, kien_c, kien_d } = p;
        const kiens = SK_KIEN_KEYS.filter((k) => p[`kien_${k}`] > 0);
        if (kiens.length === 0) { setSkError(`Lô ${lot.ma_lo} chưa chọn kiện nào.`); return; }

        const movedBreakdown = createSkBreakdown(kien_a, kien_b, kien_c, kien_d, lot.loai_banh);
        const newBoc = skTab === "thay_boc" ? skToBoc : lot.boc;
        const newPallet = skTab === "sang_kien" ? skToPallet : lot.pallet;
        const sourceSnapshot = createSkSnapshot(
          lot.id,
          lot.ma_lo,
          lot.boc,
          lot.pallet,
          createSkBreakdown(lot.kien_a, lot.kien_b, lot.kien_c, lot.kien_d, lot.loai_banh),
          lot.trang_thai,
        );
        const movedSnapshot = createSkSnapshot(lot.id, lot.ma_lo, newBoc, newPallet, movedBreakdown, lot.trang_thai);

        // Tròn kiện: không còn tách lô tồn dư — kiện không chọn giữ nguyên bọc/pallet cũ trong CÙNG lô.
        lotsPayload.push({ lotId: lot.id, kiens });
        convertedIds.push(lot.id);
        historyLots.push({
          id: lot.id,
          ma_lo: lot.ma_lo,
          source_snapshot: sourceSnapshot,
          moved_snapshot: movedSnapshot,
          residual_snapshot: null,
          moved_breakdown: movedBreakdown,
          residual_breakdown: null,
          split: false,
          residual_action: "none",
          actor_id: currentUser?.id ?? null,
          actor_name: actorName,
          actor_username: actorUsername,
        });
      }

      const historyPayload = {
        // RPC tự dùng ngày theo giờ nhà máy (migration 20261004); gửi kèm cho bản RPC cũ.
        ngay: getFactoryTodayISO(),
        chung_loai: skFilterLoai || skPending[0]?.lot.loai_csr || "",
        from_boc: skTab === "thay_boc" ? skFilterBoc : null,
        to_boc: skTab === "thay_boc" ? skToBoc : null,
        from_pallet: skTab === "sang_kien" ? skFilterPallet : null,
        to_pallet: skTab === "sang_kien" ? skToPallet.join(", ") : null,
        lots: historyLots,
      };

      const result = await performSangKienThayBoc({
        factoryId,
        accessToken: (await getFreshAuthSession())?.access_token ?? null,
        loai: skTab === "sang_kien" ? "Sang kiện" : "Thay bọc",
        lots: lotsPayload,
        newBoc: skTab === "thay_boc" ? skToBoc : null,
        newPallet: skTab === "sang_kien" ? skToPallet : null,
        history: historyPayload,
      });
      if (!result.success) { setSkError(result.error); return; }

      setSkDone((prev) => new Set([...prev, ...convertedIds]));
      setSkPending([]);
      setSkConfirm(false);
      void loadData(factoryId);
      void loadSkKienInfo();
    } catch (e) {
      setSkError(getErrorMessage(e));
    } finally {
      setSkSaving(false);
    }
  };

// Open create
  const openCreate = async (presetDate?: string) => {
    if (!factoryId) return;
    setPostSaveReadyNgans([]);
    setSelectedReadyNganIds(new Set());
    const maxDate =
      lots.length > 0
        ? lots.reduce(
            (max, l) => (l.ngay_sx > max ? l.ngay_sx : max),
            "2000-01-01",
          )
        : todayStr();
    const nextDay = new Date(maxDate);
    nextDay.setDate(nextDay.getDate() + 1);
    const ngaySX = presetDate || nextDay.toISOString().slice(0, 10);
    sessionYearTouchedRef.current = false;
    const yrStr = normalizeLotYear(yearFromDate(ngaySX));
    const suggestedCaOrder = getSuggestedCaSequence(lots, ngaySX, 2);

    const lastChiThi = lots.length > 0 ? lots[0]?.chi_thi || "1" : "1";
    const defaultSuffix =
      suffixList.find((s) => s.code !== "")?.code ||
      suffixList[0]?.code ||
      "cs";

    const defaultCsr =
      getLoaiCSRByDayChuyen(DAY_CHUYEN_TAP, factoryPrefix)[0] || `${factoryPrefix}10`;
    const cfg = getLoaiBanhConfig(defaultCsr);
    const latestDang = lots
      .filter(
        (l) =>
          isSameLotSeries(l, { loai_csr: defaultCsr, suffix: defaultSuffix, year: yrStr }) &&
          Number(l.loai_banh) === Number(cfg.loai_banh) &&
          normalizeLotStatus(l.trang_thai) === "Dở dang",
      )
      .sort((a, b) => {
        if (b.ngay_sx !== a.ngay_sx) return b.ngay_sx.localeCompare(a.ngay_sx);
        return (CA_ORDER_MAP[b.ca] || 0) - (CA_ORDER_MAP[a.ca] || 0);
      })[0];
    const fromNum = latestDang
      ? latestDang.num
      : getMaxLotNum(defaultCsr, defaultSuffix, yrStr) + 1;

    const s: SessionHeader = {
      year: yrStr,
      ngay_sx: ngaySX,
      day_chuyen: DAY_CHUYEN_TAP,
      so_ca: 2,
      ngan_id: autoSelectNganId(DAY_CHUYEN_TAP),
      suffix: defaultSuffix,
      loai_csr: defaultCsr,
      loai_banh: cfg.loai_banh,
      boc:
        getSuggestedBoc(DAY_CHUYEN_TAP, defaultCsr, cfg.loai_banh),
      tham: defaultTham(packaging),
      chi_thi: lastChiThi,
    pallet: [defaultPallet(packaging)],
    ghi_chu: isThuMuaSuffix(defaultSuffix, suffixList as LotSuffixRow[]) ? THU_MUA_NOTE : "",
    image_url_1: "",
    image_url_2: "",
    image_code_1: "",
    image_code_2: "",
    };
    setSession(s);
    const firstBlock = regenerateBlock(
      {
        ...defaultBlock(s, fromNum),
        from_num: fromNum,
        to_num: fromNum,
      },
      undefined,
      [],
      defaultSuffix,
      yrStr,
    );
    const secondPlan = getBlockStartPlan(firstBlock, firstBlock);
    const secondBlock = regenerateBlock(
      {
        ...defaultBlock(s, secondPlan.fromNum),
        from_num: secondPlan.fromNum,
        to_num: secondPlan.fromNum,
      },
      secondPlan.inheritedDraft,
      [],
      defaultSuffix,
      yrStr,
    );
    setCaSections([
      { ca: suggestedCaOrder[0] || "A", blocks: [firstBlock] },
      { ca: suggestedCaOrder[1] || getSuggestedFollowUpCa(suggestedCaOrder[0] || "A", lots, ngaySX), blocks: [secondBlock] },
    ]);
    setView("create");
  };

  // GĐ3B: nắp của block cho đúng các kiện có bành nhập mới trong lần này.
  const blockNapFor = (block: CaBlock, delta: Record<NapKien, number>): NapMap => {
    if (!block.nap || !palletNeedsNap(packaging, palletComps, block.pallet)) return {};
    const out: NapMap = {};
    for (const k of NAP_KIENS) if (block.nap[k] && delta[k] > 0) out[k] = block.nap[k];
    return out;
  };

  const confirmCreateNapLimit = async (year: string): Promise<boolean> => {
    if (!factoryId) return true;
    const planned = new Map<string, NapMap>();
    for (const cs of caSections) {
      for (const block of cs.blocks) {
        for (const draft of block.lots) {
          if (draft.is_already_completed) continue;
          const delta: Record<NapKien, number> = {
            a: draft.is_continuation ? Math.max(0, draft.kien_a - draft.prev_a) : draft.kien_a,
            b: draft.is_continuation ? Math.max(0, draft.kien_b - draft.prev_b) : draft.kien_b,
            c: draft.is_continuation ? Math.max(0, draft.kien_c - draft.prev_c) : draft.kien_c,
            d: draft.is_continuation ? Math.max(0, draft.kien_d - draft.prev_d) : draft.kien_d,
          };
          const nap = blockNapFor(block, delta);
          if (Object.keys(nap).length === 0) continue;
          const maLo = buildMaLo(draft.num, session.suffix, year);
          planned.set(maLo, { ...(planned.get(maLo) || {}), ...nap });
        }
      }
    }
    if (planned.size === 0) return true;
    const res = await loadLotNapStates({
      accessToken: (await getFreshAuthSession())?.access_token ?? null,
      factoryId,
      maLos: [...planned.keys()],
    });
    const states = res.success ? res.states : {};
    const over = [...planned.entries()]
      .map(([maLo, nap]) => ({ maLo, total: lotNapTotalAfter(states[maLo], nap) }))
      .filter((x) => x.total > MAX_NAP_PER_LOT);
    if (over.length === 0) return true;
    return confirmNap(over.map((x) => `Lô ${x.maLo} sẽ có ${x.total} nắp`));
  };

// Save create
  const handleCreateSave = async () => {
    if (!factoryId) return;
    const lotYear = normalizeLotYear(session.year, session.ngay_sx);
    if (lotYear.length !== 2) {
      setSaveError("Năm lô phải có đúng 2 chữ số.");
      return;
    }
    if (blocksMissingNgan.length > 0) {
      setSaveError("Vui lòng chọn ngăn lưu cho tất cả block trước khi lưu.");
      return;
    }
    if (blockedNganProjections.length > 0) {
      const firstBlocked = blockedNganProjections[0];
      setSaveError(
        `Ngăn ${firstBlocked.ngan.ten_ngan} sẽ lên ${firstBlocked.projectedPct.toFixed(1)}%, vượt 110%.`,
      );
      return;
    }
    if (createRangeConflicts.length > 0) {
      const firstConflict = createRangeConflicts[0];
      setSaveError(
        `Khoảng lô đang chọn bị trùng với lô đã có hoặc block trước: ${firstConflict.lotCodes.join(", ")}. Hãy đổi lại Từ lô/Đến lô trước khi lưu.`,
      );
      return;
    }
    // GĐ3B: cảnh báo (không chặn) lô sẽ có quá MAX_NAP_PER_LOT nắp.
    if (!(await confirmCreateNapLimit(lotYear))) return;
    setSaving(true);
    setSaveError(null);
    let hasError = false;
    let firstSavedLot: { lotId: string; maLo: string } | null = null;
    const affectedNganIds = new Set<string>();
    const savedKgByNganId = new Map<string, number>();
    try {
      const year = lotYear;
      for (const cs of caSections) {
        for (const block of cs.blocks) {
          const blockNganId = block.ngan_id;
          const blockNgan = ngans.find((item) => item.id === blockNganId);
          if (!blockNganId || !blockNgan || Number(blockNgan.tong_kho || 0) <= 0) {
            setSaveError(`Block ca ${cs.ca} chưa có ngăn hợp lệ để lưu thành phẩm.`);
            hasError = true;
            break;
          }
          const blockCfg = getLoaiBanhConfig(block.loai_csr, block.loai_banh);
          for (const draft of block.lots) {
            if (draft.is_already_completed) continue;

            const deltaA = draft.is_continuation
              ? Math.max(0, draft.kien_a - draft.prev_a)
              : draft.kien_a;
            const deltaB = draft.is_continuation
              ? Math.max(0, draft.kien_b - draft.prev_b)
              : draft.kien_b;
            const deltaC = draft.is_continuation
              ? Math.max(0, draft.kien_c - draft.prev_c)
              : draft.kien_c;
            const deltaD = draft.is_continuation
              ? Math.max(0, draft.kien_d - draft.prev_d)
              : draft.kien_d;
            const added_banh = deltaA + deltaB + deltaC + deltaD;

            if (added_banh <= 0) continue;
            const addedKg = banhToKg(added_banh, block.loai_banh);

            const ma_lo = buildMaLo(draft.num, session.suffix, year);
            const duplicateLot = lots.find(
              (lot) =>
                (lot.loai_csr || "").trim().toLowerCase() === (block.loai_csr || "").trim().toLowerCase() &&
                (normalizeLotCode(lot.ma_lo) === normalizeLotCode(ma_lo) ||
                  (Number(lot.num) === Number(draft.num) &&
                    normalizeLotSeriesSuffix(lot.suffix) === normalizeLotSeriesSuffix(session.suffix) &&
                    lot.year === year)),
            );
            if (!draft.is_continuation && duplicateLot) {
              setSaveError(
                duplicateLot.trang_thai === "D\u1edf dang"
                  ? `L\u00f4 ${ma_lo} \u0111ang t\u1ed3n t\u1ea1i \u1edf tr\u1ea1ng th\u00e1i D\u1edf dang. H\u00e3y ti\u1ebfp t\u1ee5c l\u00f4 hi\u1ec7n c\u00f3 thay v\u00ec t\u1ea1o m\u1edbi.`
                  : `L\u00f4 ${ma_lo} \u0111\u00e3 t\u1ed3n t\u1ea1i trong th\u00e0nh ph\u1ea9m, kh\u00f4ng th\u1ec3 t\u1ea1o tr\u00f9ng.`,
              );
              hasError = true;
              break;
            }
            if (draft.is_continuation && duplicateLot) {
              if (duplicateLot.loai_csr && block.loai_csr && duplicateLot.loai_csr !== block.loai_csr) {
                setSaveError(`Lô ${ma_lo} đã có chủng loại là ${duplicateLot.loai_csr}, không thể chọn ${block.loai_csr}.`);
                hasError = true;
                break;
              }
              if (duplicateLot.loai_banh && block.loai_banh && Number(duplicateLot.loai_banh) !== Number(block.loai_banh)) {
                setSaveError(`Lô ${ma_lo} đã có loại bành là ${duplicateLot.loai_banh}kg, không thể chọn ${block.loai_banh}kg.`);
                hasError = true;
                break;
              }
              if (duplicateLot.boc && block.boc && duplicateLot.boc !== block.boc) {
                setSaveError(`Lô ${ma_lo} đã có bọc là "${duplicateLot.boc}", không thể chọn "${block.boc}".`);
                hasError = true;
                break;
              }
            }

            const tb = draft.kien_a + draft.kien_b + draft.kien_c + draft.kien_d;
            const trang_thai = autoTrangThai(tb, blockCfg.lo_tron, "D\u1edf dang");

            const saveResult = await saveLotTransaction({
              lot: {
                factory_id: factoryId,
                ma_lo,
                num: draft.num,
                suffix: session.suffix,
                year,
                ngay_sx: session.ngay_sx,
                ca: cs.ca,
                ngan_id: blockNganId,
                day_chuyen: session.day_chuyen,
                loai_csr: block.loai_csr,
                loai_banh: block.loai_banh,
                boc: block.boc,
                tham: normalizeTham(block.tham),
                chi_thi: session.chi_thi,
                pallet: block.pallet,
                ghi_chu: session.ghi_chu,
                image_url_1: session.image_url_1 || null,
                image_url_2: session.image_url_2 || null,
                image_code_1: session.image_code_1 || null,
                image_code_2: session.image_code_2 || null,
                trang_thai,
              },
              transaction: {
                ngan_id: blockNganId,
                ca: cs.ca,
                ngay_nhap: session.ngay_sx,
                kien_a: deltaA,
                kien_b: deltaB,
                kien_c: deltaC,
                kien_d: deltaD,
                so_banh: added_banh,
                so_kg: addedKg,
                boc: block.boc,
                pallet: block.pallet,
                chi_thi: session.chi_thi,
                nap: blockNapFor(block, { a: deltaA, b: deltaB, c: deltaC, d: deltaD }),
              },
              accessToken: (await getFreshAuthSession())?.access_token ?? null,
            });
            if (!saveResult.success) {
              setSaveError(`Không lưu được lô ${ma_lo}: ${saveResult.error}`);
              hasError = true;
              break;
            }
            if (!firstSavedLot) firstSavedLot = { lotId: saveResult.lotId, maLo: ma_lo };
            affectedNganIds.add(blockNganId);
            savedKgByNganId.set(
              blockNganId,
              Math.round(((savedKgByNganId.get(blockNganId) || 0) + addedKg) * 100) / 100,
            );
          }
          if (hasError) break;
        }
        if (hasError) break;
      }
    } catch (err) {
      setSaveError(getErrorMessage(err));
      hasError = true;
    }
    if (!hasError) {
      for (const nganId of affectedNganIds) {
        await syncNganStatusAfterLotEdit(nganId);
      }
      const readyCandidates = (await buildPostSaveReadyNgans(Array.from(affectedNganIds))).filter(
        (item) => (savedKgByNganId.get(item.id) || 0) > 0,
      );
      setPostSaveReadyNgans(readyCandidates);
      setSelectedReadyNganIds(new Set(readyCandidates.map((item) => item.id)));
      setSaving(false);
      setView("list");
      loadData(factoryId);
      if (firstSavedLot) {
        setKpiPrompt({ recordId: firstSavedLot.lotId, recordLabel: `Lô thành phẩm ${firstSavedLot.maLo}` });
      }
    } else {
      setSaving(false);
    }
  };

  const handleMarkProducedReadyNgans = async () => {
    if (selectedReadyNganIds.size === 0 || !factoryId) {
      setPostSaveReadyNgans([]);
      return;
    }
    setMarkingProduced(true);
    try {
      const ids = Array.from(selectedReadyNganIds);
      const { error } = await supabase
        .from("ngans")
        .update({ trang_thai: STORAGE_STATUS_PRODUCED })
        .in("id", ids);
      if (error) throw new Error(error.message);
      await loadData(factoryId);
      setPostSaveReadyNgans([]);
      setSelectedReadyNganIds(new Set());
    } catch (err) {
      setSaveError(getErrorMessage(err));
    } finally {
      setMarkingProduced(false);
    }
  };
  const openEdit = (lot: Lot, transactionId?: string) => {
    if (currentUser?.role !== "admin") {
      setSaveError("Chỉ admin được sửa giao dịch thành phẩm đã gửi.");
      return;
    }
    setEditLyDo("");
    setEditReasonOpen(false);
    if (normalizeLotStatus(lot.trang_thai) === "Xuất hàng") {
      setSaveError("Lô đã xuất hàng, không thể sửa.");
      return;
    }
    const transactions = lot.lot_transactions || [];
    const targetIndex = transactionId
      ? transactions.findIndex((tx) => tx.id === transactionId)
      : transactions.length - 1;
    const targetTx = targetIndex >= 0 ? transactions[targetIndex] : null;
    const previousTransactions =
      targetIndex >= 0 ? transactions.slice(0, targetIndex) : [];
    const laterTransactions =
      targetIndex >= 0 ? transactions.slice(targetIndex + 1) : [];
    const beforeA = previousTransactions.reduce((sum, tx) => sum + (tx.kien_a || 0), 0);
    const beforeB = previousTransactions.reduce((sum, tx) => sum + (tx.kien_b || 0), 0);
    const beforeC = previousTransactions.reduce((sum, tx) => sum + (tx.kien_c || 0), 0);
    const beforeD = previousTransactions.reduce((sum, tx) => sum + (tx.kien_d || 0), 0);
    const beforeBanh = previousTransactions.reduce((sum, tx) => sum + (tx.so_banh || 0), 0);
    const afterA = laterTransactions.reduce((sum, tx) => sum + (tx.kien_a || 0), 0);
    const afterB = laterTransactions.reduce((sum, tx) => sum + (tx.kien_b || 0), 0);
    const afterC = laterTransactions.reduce((sum, tx) => sum + (tx.kien_c || 0), 0);
    const afterD = laterTransactions.reduce((sum, tx) => sum + (tx.kien_d || 0), 0);
    const afterBanh = laterTransactions.reduce((sum, tx) => sum + (tx.so_banh || 0), 0);
    const loTron = getLoaiBanhConfig(lot.loai_csr, lot.loai_banh).lo_tron;
    const derivedStatus = autoTrangThai(lot.tong_banh, loTron, lot.trang_thai);
    setEditForm({
      ma_lo: lot.ma_lo,
      num: lot.num,
      suffix: lot.suffix,
      year: lot.year,
      ngay_sx: (targetTx?.ngay_nhap || lot.ngay_sx)?.slice(0, 10) || "",
      ca: targetTx?.ca || lot.ca,
      ngan_id: targetTx?.ngan_id || lot.ngan_id || "",
      day_chuyen: normalizeDayChuyen(lot.day_chuyen) || DAY_CHUYEN_TAP,
      loai_csr: lot.loai_csr,
      loai_banh: lot.loai_banh || 35,
      // Lấy theo CHÍNH giao dịch đang sửa: lots.boc/pallet chỉ là bản chụp giao dịch cuối — điền sẵn
      // bản chụp rồi lưu sẽ ghi đè bọc/pallet riêng của kiện (bug 2026-09-29).
      boc: targetTx?.boc || lot.boc,
      tham: lot.tham,
      pallet: (targetTx?.pallet && targetTx.pallet.length ? targetTx.pallet : lot.pallet) || [],
      chi_thi: targetTx?.chi_thi || lot.chi_thi,
      kien_a: targetTx ? targetTx.kien_a : lot.kien_a,
      kien_b: targetTx ? targetTx.kien_b : lot.kien_b,
      kien_c: targetTx ? targetTx.kien_c : lot.kien_c,
      kien_d: targetTx ? targetTx.kien_d : lot.kien_d,
      tong_banh: targetTx ? targetTx.so_banh : lot.tong_banh,
      tong_kg: targetTx ? targetTx.so_kg : lot.tong_kg,
      trang_thai: targetTx ? derivedStatus : lot.trang_thai,
      ghi_chu: lot.ghi_chu || "",
      nap: parseNapMap(targetTx?.nap),
    });
    setEditId(lot.id);
    setEditTransactionId(targetTx?.id || null);
    setEditContext(
      targetTx
        ? {
            transactionId: targetTx.id,
            before_a: beforeA,
            before_b: beforeB,
            before_c: beforeC,
            before_d: beforeD,
            before_banh: beforeBanh,
            after_a: afterA,
            after_b: afterB,
            after_c: afterC,
            after_d: afterD,
            after_banh: afterBanh,
          }
        : null,
    );
    setEditModal(true);
  };

  /** Các lô đang hiện ở dòng ngày `date`: nhóm theo ngày GIAO DỊCH, lô chưa có giao dịch thì theo ngày mở lô. */
  const lotsOfDate = (date: string) =>
    lots.filter((lot) =>
      lot.lot_transactions?.length
        ? lot.lot_transactions.some((tx) => (tx.ngay_nhap || lot.ngay_sx) === date)
        : lot.ngay_sx === date,
    );

  const openEditDate = (date: string) => {
    const dateLots = lotsOfDate(date)
      .filter((lot) => lot.ngay_sx === date)
      .sort((a, b) => (CA_ORDER_MAP[a.ca] || 0) - (CA_ORDER_MAP[b.ca] || 0));
    const firstLot = dateLots[0];
    setSaveError(null);
    setDateEditHeader({
      ngay_sx: date,
      suffix: firstLot?.suffix || session.suffix,
      chi_thi: firstLot?.chi_thi || "",
      ghi_chu: firstLot?.ghi_chu || "",
      image_url_1: firstLot?.image_url_1 || "",
      image_url_2: firstLot?.image_url_2 || "",
      image_code_1: firstLot?.image_code_1 || "",
      image_code_2: firstLot?.image_code_2 || "",
    });
    setEditDateModal(date);
  };

  // Mục 7: "Xem phiếu PDF" — dựng phiếu báo thành phẩm của đúng ngày này (gồm tất cả ca có phát
  // sinh trong ngày, giống hệt "Xem/Tạo lại phiếu" ở Hub quét QR), mở xem trước ở tab mới trước
  // khi cho Chia sẻ/Tải xuống — không điều hướng sang route confirm.
  const openReportPdfModal = async (date: string, kind: "shift" | "daily", pickedLine?: string) => {
    if (!factoryId || date === "Chưa có ngày") return;
    setPdfReportDate(date);
    setPdfReportKind(kind);
    setPdfReportLoading(true);
    setPdfReportError(null);
    setPdfShiftPreview(null);
    setPdfDailyPreview(null);
    setPdfReportDraft(null);
    setPdfLineChoice(null);
    try {
      // GĐ7b: ngày đã khóa đủ ca → bản cứng (mở lại hoặc tạo ở lần render đầu), xem report-bundle.ts.
      if (kind === "shift") {
        // F09 tách Mủ tạp / Mủ nước: ngày có cả 2 (và chưa có bản cứng gộp cũ) ⇒ cho chọn phiếu.
        let line = pickedLine || "";
        if (!line) {
          const info = await loadShiftReportLines(factoryId, date);
          if (info.lines.length === 0) {
            setPdfReportError("Ngày này chưa có dữ liệu để lập phiếu báo thành phẩm.");
            return;
          }
          // Sau test 2026-12-13: đang ở tab nào thì lập phiếu dây chuyền đó, không hỏi chọn
          // (ngày có bản F09 GỘP cũ vẫn mở bản gộp).
          const tabLine = filterDC ? info.lines.find((l) => normalizeDayChuyen(l) === normalizeDayChuyen(filterDC)) : undefined;
          if (filterDC && !info.legacy) {
            if (!tabLine) {
              setPdfReportError(`Ngày này chưa có thành phẩm ${filterDC} để lập phiếu báo thành phẩm.`);
              return;
            }
            line = tabLine;
          } else if (info.lines.length > 1 && !info.legacy) {
            setPdfLineChoice(info.lines);
            return;
          } else {
            line = info.lines[0];
          }
        }
        const bundle = await openShiftReport(factoryId, date, line);
        if (!bundle) {
          setPdfReportError("Ngày này chưa có dữ liệu để lập phiếu báo thành phẩm.");
          return;
        }
        setPdfShiftPreview(bundle);
        return;
      }
      const prep = await prepareDailyReport(factoryId, date);
      if (prep.kind === "empty") {
        setPdfReportError("Ngày này chưa có dữ liệu để lập báo cáo sản xuất.");
        return;
      }
      if (prep.kind === "snapshot") {
        setPdfDailyPreview(prep.bundle);
        return;
      }
      setPdfReportDraft(prep.draft);
    } catch (err) {
      setPdfReportError(err instanceof Error ? err.message : "Lỗi không xác định");
    } finally {
      setPdfReportLoading(false);
    }
  };

  const handlePdfReportInputsSubmit = async (inputs: DailyReportInputs) => {
    if (!pdfReportDraft) return;
    setPdfReportBuilding(true);
    setPdfReportError(null);
    try {
      setPdfDailyPreview(await buildDailyReport(pdfReportDraft, inputs));
      setPdfReportDraft(null);
    } catch (err) {
      setPdfReportError(err instanceof Error ? err.message : "Lỗi không xác định");
    } finally {
      setPdfReportBuilding(false);
    }
  };

  // GĐ4: "Sửa theo ngày" chỉ admin, chạy ở server (saveDateHeaderEdits) + đồng bộ snapshot lô và
  // trạng thái ngăn. KHÔNG còn đổi hậu tố/năm (= đổi mã lô): mã lô là khóa QR của nhãn đã in, đổi ở
  // đây không lan sang lot_prediction_lots → quét nhãn cũ sinh lô trùng.
  const handleDateHeaderSave = async () => {
    if (!factoryId || !editDateModal || !dateEditHeader) return;
    if (currentUser?.role !== "admin") {
      setSaveError("Chỉ admin được sửa phiếu thành phẩm theo ngày.");
      return;
    }
    if (!dateEditLyDo.trim()) {
      setSaveError("Vui lòng nhập lý do sửa.");
      return;
    }
    const previousDate = editDateModal;
    const nextDate = dateEditHeader.ngay_sx;
    const dateLots = lotsOfDate(editDateModal);
    const editableLots = dateLots.filter((lot) => normalizeLotStatus(lot.trang_thai) !== "Xuất hàng");
    if (editableLots.length === 0) {
      setSaveError(dateLots.length ? "Mọi lô của ngày này đã Xuất hàng, không sửa được." : "Không tìm thấy lô nào của ngày này, vui lòng tải lại trang.");
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      const result = await saveDateHeaderEdits({
        accessToken: (await getFreshAuthSession())?.access_token ?? null,
        factoryId,
        oldDate: previousDate,
        lotIds: editableLots.map((lot) => lot.id),
        patch: {
          ngay_sx: dateEditHeader.ngay_sx,
          chi_thi: dateEditHeader.chi_thi || null,
          ghi_chu: dateEditHeader.ghi_chu || null,
          image_url_1: dateEditHeader.image_url_1 || null,
          image_url_2: dateEditHeader.image_url_2 || null,
          image_code_1: dateEditHeader.image_code_1 || null,
          image_code_2: dateEditHeader.image_code_2 || null,
        },
        lyDo: dateEditLyDo,
      });
      if (!result.success) {
        setSaveError(result.error);
        return;
      }
      if (result.skipped.length > 0) {
        setSaveError(
          `Đã sửa ${result.updated.length} lô. Bỏ qua ${result.skipped.length} lô: ` +
            result.skipped.map((item) => `${item.maLo} (${item.reason})`).join("; "),
        );
      }

      setExpandedDates((prev) => {
        const next = prev.filter((date) => date !== previousDate);
        return nextDate && !next.includes(nextDate) ? [...next, nextDate] : next;
      });
      await loadData(factoryId);
      setEditDateModal(null);
      setDateEditHeader(null);
      setDateEditLyDo("");
      setDateReasonOpen(false);
    } catch (err) {
      setSaveError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const updateEditForm = (patch: Partial<EditForm>) => {
    setEditForm((prev) => {
      const next = { ...prev, ...patch };
      if (patch.loai_csr !== undefined) {
        const cfg = getLoaiBanhConfig(patch.loai_csr, next.loai_banh);
        next.loai_banh = cfg.loai_banh;
      }
      const cfg = getLoaiBanhConfig(next.loai_csr, next.loai_banh);
      EDIT_KIEN_KEYS.forEach((key) => {
        const fieldMax = getEditFieldMax(key, next, cfg, editContext);
        next[key] = Math.min(Math.max(0, next[key]), fieldMax);
      });
      const tb = next.kien_a + next.kien_b + next.kien_c + next.kien_d;
      const projectedBanh = tb + getEditContextOtherTotals(editContext).other_banh;
      next.tong_banh = tb;
      next.tong_kg = banhToKg(tb, next.loai_banh);
      next.trang_thai = autoTrangThai(projectedBanh, cfg.lo_tron, next.trang_thai);

      if (
        patch.num !== undefined ||
        patch.suffix !== undefined ||
        patch.year !== undefined
      ) {
        const yr = normalizeLotYear(patch.year ?? next.year, prev.year);
        next.year = yr;
        next.ma_lo = buildMaLo(next.num, next.suffix, yr);
      }
      return next;
    });
  };

  const syncNganStatusAfterLotEdit = async (nganId: string) => {
    const ngan = ngans.find((item) => item.id === nganId);
    if (!ngan) return;
    if (ngan.la_ho) {
      // Hồ Mủ nước: trạng thái theo kiện dự đoán (RPC), không theo % lấp đầy.
      const { error: tankSyncError } = await supabase.rpc("sync_ngan_production_status", { p_ngan_id: nganId });
      if (tankSyncError) console.error("sync_ngan_production_status:", tankSyncError);
      return;
    }

    const { data: lotsWithTx, error: lotsError } = await supabase
      .from("lots")
      .select("lot_transactions(ngan_id,so_kg)")
      .eq("factory_id", factoryId!);
    if (lotsError) throw new Error(lotsError.message);

    const totalKg =
      lotsWithTx?.reduce((sum, lot) => {
        const txs = (lot.lot_transactions || []) as { ngan_id: string; so_kg: number }[];
        return (
          sum +
          txs
            .filter((tx) => tx.ngan_id === nganId)
            .reduce((inner, tx) => inner + Number(tx.so_kg || 0), 0)
        );
      }, 0) || 0;

    if (totalKg <= 0) {
      const resetStatus = deriveStorageStatus({
        ngayBd: ngan.ngay_bd,
        ngayKt: ngan.ngay_kt,
        current: "",
      });
      const { error: emptyStatusError } = await supabase
        .from("ngans")
        .update({ trang_thai: resetStatus })
        .eq("id", nganId);
      if (emptyStatusError) throw new Error(emptyStatusError.message);
      return;
    }

    const pct = ngan.tong_kho > 0 ? (totalKg / ngan.tong_kho) * 100 : 0;

    if (pct < PRODUCTION_READY_MIN_PCT - PRODUCTION_PCT_EPSILON) {
      const { error: underStatusError } = await supabase
        .from("ngans")
        .update({ trang_thai: STORAGE_STATUS_IN_PRODUCTION })
        .eq("id", nganId);
      if (underStatusError) throw new Error(underStatusError.message);
      return;
    }

    if (isReadyForProducedMark(pct)) {
      if (ngan.trang_thai === STORAGE_STATUS_PRODUCED) {
        return;
      }
      return;
    }
  };

  const buildPostSaveReadyNgans = useCallback(
    async (candidateNganIds: string[]) => {
      if (!factoryId) return [] as PostSaveReadyNgan[];

      const uniqueNganIds = Array.from(new Set(candidateNganIds.filter(Boolean)));
      if (uniqueNganIds.length === 0) return [] as PostSaveReadyNgan[];

      const { data: lotsWithTx, error } = await supabase
        .from("lots")
        .select("lot_transactions(ngan_id,so_kg)")
        .eq("factory_id", factoryId);
      if (error) throw new Error(error.message);

      const totalKgByNganId = new Map<string, number>();
      (lotsWithTx || []).forEach((lot) => {
        const txs = (lot.lot_transactions || []) as { ngan_id: string; so_kg: number }[];
        txs.forEach((tx) => {
          if (!tx.ngan_id) return;
          totalKgByNganId.set(
            tx.ngan_id,
            Math.round(((totalKgByNganId.get(tx.ngan_id) || 0) + Number(tx.so_kg || 0)) * 100) / 100,
          );
        });
      });

      return uniqueNganIds
        .map((nganId) => {
          const ngan = ngans.find((item) => item.id === nganId);
          if (!ngan || Number(ngan.tong_kho || 0) <= 0) return null;
          if (normalizeStorageStatus(ngan.trang_thai) === STORAGE_STATUS_PRODUCED) return null;

          const projectedKg = totalKgByNganId.get(nganId) || 0;
          if (projectedKg <= 0) return null;

          const projectedPct =
            Number(ngan.tong_kho || 0) > 0 ? (projectedKg / Number(ngan.tong_kho || 0)) * 100 : 0;
          if (!isReadyForProducedMark(projectedPct)) return null;

          return {
            id: ngan.id,
            ten_ngan: ngan.ten_ngan,
            ma_ngan: ngan.ma_ngan,
            projectedKg,
            tong_kho: ngan.tong_kho,
            projectedPct: normalizeProjectedPct(projectedPct),
          };
        })
        .filter((item): item is PostSaveReadyNgan => Boolean(item));
    },
    [factoryId, ngans],
  );

  // GĐ4: sửa giao dịch ĐÃ GỬI — chỉ admin, gọi 1 RPC atomic (adminUpdateLotTransaction) thay chuỗi
  // 3 bước rời trước đây (saveLotTransaction + update lots từ trình duyệt + lan bọc lần 2). Không đổi
  // mã lô / CSR / loại bành. RPC tự đồng bộ lots, dự đoán, nháp, trạng thái 2 ngăn + ghi nhật ký.
  const handleEditSave = async () => {
    if (!factoryId || !editId) return;
    if (currentUser?.role !== "admin") {
      setSaveError("Chỉ admin được sửa giao dịch thành phẩm đã gửi.");
      return;
    }
    if (!editLyDo.trim()) {
      setSaveError("Vui lòng nhập lý do sửa.");
      return;
    }
    setSaving(true);
    try {
      const dbLot = lots.find((l) => l.id === editId);
      if (!dbLot) {
        setSaveError("Không tìm thấy lô cần sửa.");
        return;
      }

      const transactions = dbLot.lot_transactions || [];
      const fallbackTx = transactions[transactions.length - 1];
      const targetTxId = editTransactionId || fallbackTx?.id;
      const targetTx = transactions.find((tx) => tx.id === targetTxId) || fallbackTx;
      if (!targetTx) {
        setSaveError("Lô này chưa có giao dịch để sửa.");
        return;
      }

      const otherTransactions = transactions.filter((tx) => tx.id !== targetTx.id);
      const otherA = otherTransactions.reduce((sum, tx) => sum + (tx.kien_a || 0), 0);
      const otherB = otherTransactions.reduce((sum, tx) => sum + (tx.kien_b || 0), 0);
      const otherC = otherTransactions.reduce((sum, tx) => sum + (tx.kien_c || 0), 0);
      const otherD = otherTransactions.reduce((sum, tx) => sum + (tx.kien_d || 0), 0);
      const cfg = getLoaiBanhConfig(editForm.loai_csr, editForm.loai_banh);
      if (
        editForm.kien_a > Math.max(0, cfg.max_per_kien - otherA) ||
        editForm.kien_b > Math.max(0, cfg.max_per_kien - otherB) ||
        editForm.kien_c > Math.max(0, cfg.max_per_kien - otherC) ||
        editForm.kien_d > Math.max(0, cfg.max_per_kien - otherD)
      ) {
        setSaveError("Số kiện của ca đang sửa vượt phần còn lại của lô. Vui lòng giảm về đúng sản lượng ca này.");
        return;
      }
      if (editForm.tong_banh <= 0) {
        setSaveError("Số bành phải lớn hơn 0.");
        return;
      }

      // GĐ3B: nắp chỉ giữ cho kiện còn bành + pallet cần nắp; cảnh báo > MAX_NAP_PER_LOT nắp/lô.
      const editNapToSave: NapMap = {};
      if (palletNeedsNap(packaging, palletComps, editForm.pallet)) {
        const banh: Record<NapKien, number> = {
          a: editForm.kien_a,
          b: editForm.kien_b,
          c: editForm.kien_c,
          d: editForm.kien_d,
        };
        for (const k of NAP_KIENS) if (editForm.nap?.[k] && banh[k] > 0) editNapToSave[k] = editForm.nap[k];
      }
      {
        const editLot = lots.find((l) => l.id === editId);
        const others = lotNapByKien((editLot?.lot_transactions || []).filter((tx) => tx.id !== targetTx.id));
        const total = lotNapTotalAfter({ sent: others, drafts: {} }, editNapToSave);
        if (total > MAX_NAP_PER_LOT && !(await confirmNap([`Lô ${editForm.ma_lo} sẽ có ${total} nắp`]))) return;
      }

      const result = await adminUpdateLotTransaction({
        accessToken: (await getFreshAuthSession())?.access_token ?? null,
        factoryId,
        transactionId: targetTx.id,
        kien: { a: editForm.kien_a, b: editForm.kien_b, c: editForm.kien_c, d: editForm.kien_d },
        nganId: editForm.ngan_id || targetTx.ngan_id,
        ca: editForm.ca,
        ngayNhap: editForm.ngay_sx,
        boc: editForm.boc || null,
        pallet: editForm.pallet || null,
        chiThi: editForm.chi_thi || null,
        lyDo: editLyDo,
        nap: editNapToSave,
      });
      if (!result.success) {
        setSaveError(`Không sửa được giao dịch: ${result.error}`);
        return;
      }

      const affectedNganIds = Array.from(
        new Set([result.oldNganId, result.newNganId].filter(Boolean) as string[]),
      );
      const readyCandidates = await buildPostSaveReadyNgans(affectedNganIds);
      setPostSaveReadyNgans(readyCandidates);
      setSelectedReadyNganIds(new Set(readyCandidates.map((item) => item.id)));
      setEditModal(false);
      setEditTransactionId(null);
      setEditContext(null);
      setEditLyDo("");
      setEditReasonOpen(false);
      void loadData(factoryId);
      setSaveError(null);
    } catch (err) {
      setSaveError(`Lỗi sửa giao dịch: ${getErrorMessage(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (
    uid: string,
    options?: { skipReload?: boolean },
  ): Promise<{ success: boolean; maLo: string; error?: string }> => {
    if (!factoryId) return { success: false, maLo: "", error: "Chưa xác định được nhà máy." };

    const contribution = contributions.find((item) => item.uid === uid);
    if (!contribution) {
      const msg = "Không tìm thấy dòng session cần xóa.";
      setSaveError(msg);
      setDelConfirm(null);
      return { success: false, maLo: "", error: msg };
    }
    const maLoFallback = contribution.ma_lo || "";

    const lot = lots.find((l) => l.id === contribution.id);
    if (!lot) {
      const msg = "Không tìm thấy lô gốc của dòng session này.";
      setSaveError(msg);
      setDelConfirm(null);
      return { success: false, maLo: maLoFallback, error: msg };
    }
    const maLo = lot.ma_lo || maLoFallback;

    const transactionId = contribution?.transaction_id;
    const transactionCount = lot.lot_transactions?.length || 0;

    if (transactionId) {
      try {
        const result = await deleteLotTransaction({
          transactionId,
          factoryId,
          accessToken: (await getFreshAuthSession())?.access_token ?? null,
        });
        if (!result.success) {
          setSaveError(result.error);
          setDelConfirm(null);
          return { success: false, maLo, error: result.error };
        }
        // Trạng thái ngăn đã được server đồng bộ (sync_ngan_production_status) trong deleteLotTransaction.
      } catch (err) {
        const msg = getErrorMessage(err);
        setSaveError(msg);
        setDelConfirm(null);
        return { success: false, maLo, error: msg };
      }
      setDelConfirm(null);
      if (!options?.skipReload) loadData(factoryId);
      return { success: true, maLo };
    }

    if (transactionCount === 0) {
      // RPC atomic (không phải .delete() thô) — tự gỡ liên kết lot_prediction_lots.real_lot_id
      // trước khi xóa lots, tránh đúng bug "lô ma" đã fix 2026-07-13 (xem product/actions.ts
      // deleteLotTransaction). Trước đây gọi thẳng .from("lots").delete() luôn báo nhầm "đã có
      // phiếu kiểm nghiệm liên quan" cho lô có liên kết dự đoán (lỗi 23503 nhưng không phải do
      // qc_results), khiến người dùng không bao giờ xóa được.
      try {
        const { error: delError } = await supabase.rpc("delete_orphan_lot", { p_lot_id: contribution.id });
        if (delError) {
          const msg =
            delError.code === "23503"
              ? "Không thể xóa lô này vì đã có phiếu kiểm nghiệm hoặc đơn xuất hàng liên quan. Xóa các dữ liệu đó trước."
              : delError.message;
          setSaveError(msg);
          setDelConfirm(null);
          return { success: false, maLo, error: msg };
        }
        // Lô mồ côi không có giao dịch → không đổi khối lượng ngăn, không cần đồng bộ trạng thái ngăn.
      } catch (err) {
        const msg = getErrorMessage(err);
        setSaveError(msg);
        setDelConfirm(null);
        return { success: false, maLo, error: msg };
      }
    } else {
      const msg = "Dòng session này không có transaction_id hợp lệ để xóa riêng.";
      setSaveError(msg);
      setDelConfirm(null);
      return { success: false, maLo, error: msg };
    }

    setDelConfirm(null);
    if (!options?.skipReload) loadData(factoryId);
    return { success: true, maLo };
  };
  const handleBulkDelete = async () => {
    if (!factoryId) return;
    setSaveError(null);
    setSyncMsg(null);

    const selectedIds = Array.from(selectedDeleteIds);
    const maLoOf = (id: string) => contributions.find((item) => item.uid === id)?.ma_lo || id;

    const blockedIds = selectedIds.filter((id) => {
      const contribution = contributions.find((item) => item.uid === id);
      return lotsBlockedByKn.includes(contribution?.id || id);
    });
    const deletable = selectedIds.filter((id) => !blockedIds.includes(id));

    const blockedMaLos = Array.from(new Set(blockedIds.map(maLoOf)));
    const succeeded: string[] = [];
    const failed: { maLo: string; error: string }[] = [];

    for (const id of deletable) {
      const result = await handleDelete(id, { skipReload: true });
      if (result.success) {
        succeeded.push(result.maLo || maLoOf(id));
      } else {
        failed.push({ maLo: result.maLo || maLoOf(id), error: result.error || "Lỗi không xác định" });
      }
    }

    if (succeeded.length > 0) {
      void loadData(factoryId);
    }

    setLotsBlockedByKn([]);
    setDeleteMode(null);
    setSelectedDeleteIds(new Set());
    setDelConfirm(null);

    if (failed.length === 0 && blockedMaLos.length === 0) {
      if (succeeded.length > 0) {
        setSyncMsg(`Đã xóa thành công ${succeeded.length} dòng.`);
      }
      return;
    }

    const parts: string[] = [];
    if (succeeded.length > 0) parts.push(`Đã xóa ${succeeded.length} dòng.`);
    if (blockedMaLos.length > 0) {
      parts.push(
        `Bỏ qua ${blockedIds.length} dòng vì đã có phiếu kiểm nghiệm liên quan (mã lô: ${blockedMaLos.join(", ")}).`,
      );
    }
    if (failed.length > 0) {
      const uniqueErrors = Array.from(new Set(failed.map((f) => `${f.maLo}: ${f.error}`)));
      parts.push(`Lỗi ${failed.length} dòng — ${uniqueErrors.join("; ")}`);
    }
    setSaveError(parts.join(" "));
  };

  const handleDeletePreCheck = async () => {
    if (!factoryId || selectedDeleteIds.size === 0) return;
    setPreCheckLoading(true);
    const ids = Array.from(
      new Set(
        Array.from(selectedDeleteIds).map((id) => {
          const contribution = contributions.find((item) => item.uid === id);
          return contribution?.id || id;
        }),
      ),
    );
    const { data } = await supabase
      .from("qc_results")
      .select("lot_id")
      .in("lot_id", ids)
      .eq("factory_id", factoryId);
    const blocked = [...new Set((data || []).map((r) => r.lot_id as string))];
    setLotsBlockedByKn(blocked);
    setPreCheckLoading(false);
    setDelConfirm("bulk");
  };

  const blockedSelectedCount = Array.from(selectedDeleteIds).filter((id) => {
    const contribution = contributions.find((item) => item.uid === id);
    return contribution ? lotsBlockedByKn.includes(contribution.id) : false;
  }).length;

  const toggleDate = (date: string) => {
    setExpandedDates((prev) =>
      prev.includes(date) ? prev.filter((d) => d !== date) : [...prev, date],
    );
  };

  // Admin: đồng bộ lại trạng thái tất cả lô từ export_orders thực tế trong DB
  const handleSyncAllLotStatuses = async () => {
    if (!factoryId) return;
    setSyncing(true);
    setSyncMsg(null);
    try {
      const { data: allLots } = await supabase
        .from("lots")
        .select("id, tong_banh, trang_thai")
        .eq("factory_id", factoryId)
        // "Hoan thanh" (khong dau) la gia tri sai do trigger DB cu tung ghi —
        // giu them de nut nay tu sua duoc luon ca cac lo con sot gia tri sai.
        .in("trang_thai", ["Hoàn thành", "Xuất hàng", "Hoan thanh"]);

      const { data: allOrders } = await supabase
        .from("export_orders")
        .select("assignments")
        .eq("factory_id", factoryId);

      let fixedCount = 0;
      for (const lot of allLots ?? []) {
        const assigned = (allOrders ?? []).reduce((sum, order) => {
          const assgns = (order.assignments as Array<{lot_id:string;kien_a:number;kien_b:number;kien_c:number;kien_d:number}>) ?? [];
          return sum + assgns
            .filter(a => a.lot_id === lot.id)
            .reduce((s, a) => s + (a.kien_a||0) + (a.kien_b||0) + (a.kien_c||0) + (a.kien_d||0), 0);
        }, 0);
        const nextStatus = assigned > 0 && assigned >= Number(lot.tong_banh || 0)
          ? "Xuất hàng"
          : "Hoàn thành";
        if (lot.trang_thai !== nextStatus) {
          await supabase.from("lots").update({ trang_thai: nextStatus }).eq("id", lot.id);
          fixedCount++;
        }
      }

      void loadData(factoryId);
      const msg = fixedCount > 0
        ? `Đã đồng bộ ${fixedCount} lô về đúng trạng thái`
        : "Tất cả lô đã đúng trạng thái";
      setSyncMsg(msg);
      setTimeout(() => setSyncMsg(null), 4000);
    } finally {
      setSyncing(false);
    }
  };

  // ------------------------------
  // CREATE VIEW
  // ------------------------------
  if (view === "create") {
    const hasAllBlockNgans = blocksMissingNgan.length === 0;
    const displaySuffixes: SuffixItem[] =
      suffixList.length > 0
        ? suffixList
        : [
            {
              code: "cs",
              name: "Nội tuyển PEFC",
              nguon: "NT",
              chung_nhan: "PEFC CS",
            },
            { code: "m", name: "Mua ngoài", nguon: "M", chung_nhan: "" },
          ];

    const shiftSummaries = caSections.map((cs) => {
      const summary = cs.blocks.reduce(
        (acc, block) => {
          const blockBanh = block.lots.reduce((sum, lot) => sum + getLotDraftAddedBanh(lot), 0);
          if (blockBanh <= 0) return acc;

          acc.loaiBanh.push(String(block.loai_banh));
          if (block.boc) acc.bocs.push(block.boc);
          acc.pallets.push(...block.pallet);
          block.lots.forEach((lot) => {
            const addedBanh = getLotDraftAddedBanh(lot);
            acc.banh += addedBanh;
            acc.kg += banhToKg(addedBanh, block.loai_banh);
          });
          return acc;
        },
        { banh: 0, kg: 0, loaiBanh: [] as string[], bocs: [] as string[], pallets: [] as string[] },
      );
      const loaiBanhValues = joinUniqueValues(summary.loaiBanh);
      const bocValues = joinUniqueValues(summary.bocs);
      const palletValues = joinUniqueValues(summary.pallets);
      const detailParts = [
        formatShiftDetailLabel("Bành", loaiBanhValues),
        formatShiftDetailLabel("Bọc", bocValues),
        formatShiftDetailLabel("Pallet", palletValues),
      ].filter(Boolean);
      return {
        ...cs,
        totalBanh: summary.banh,
        totalKg: Math.round(summary.kg * 100) / 100,
        detailParts,
        footerText: detailParts.join(" · "),
        compactFooterText: detailParts.join(" / "),
      };
    });

    return (
      <div className="pb-32">
        <div className="flex items-center gap-3 mb-6">
          <button
            onClick={() => setView("list")}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold rounded-xl text-sm transition-all"
          >
            <ChevronLeft size={16} /> Quay lại
          </button>
          <div>
            <h1 className="text-2xl font-extrabold text-slate-800">
              Nhập thành phẩm
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Phiếu theo ngày sản xuất, mỗi ca có thể có nhiều block lô
            </p>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-md p-5 mb-4">
          <div className="flex flex-wrap items-end gap-6">
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-2">
                Dây chuyền <span className="text-red-500">*</span>
              </label>
              <div className="flex gap-3">
                {[DAY_CHUYEN_TAP, DAY_CHUYEN_NUOC].map((dc) => (
                  <button
                    key={dc}
                    onClick={() => {
                      updateSession({ day_chuyen: dc });
                      updateSoCa(2);
                    }}
                    className={`px-5 py-2.5 rounded-xl text-sm font-bold border-2 transition-all ${
                      session.day_chuyen === dc
                        ? "border-emerald-500 bg-emerald-50 text-emerald-700"
                        : "border-slate-200 bg-white text-slate-500 hover:border-slate-300"
                    }`}
                  >
                    {dc}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-2">
                Số ca <span className="text-red-500">*</span>
              </label>
              <div className="flex gap-3">
                {([1, 2, 3] as const).map((n) => (
                  <button
                    key={n}
                    onClick={() => updateSoCa(n)}
                    className={`w-12 h-10 rounded-xl text-sm font-bold border-2 transition-all ${
                      session.so_ca === n
                        ? "border-emerald-500 bg-emerald-50 text-emerald-700"
                        : "border-slate-200 bg-white text-slate-500 hover:border-slate-300"
                    }`}
                  >
                    {n} ca
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-md p-5 mb-4">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold text-slate-700 flex items-center gap-2">
                <Package size={15} className="text-emerald-600" /> Header chung
                của phiếu
              </h3>
              <p className="mt-1 text-[11px] text-slate-400">
                Phiếu theo ngày sản xuất, mỗi ca có thể có nhiều block lô
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-3">
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1.5">
                Ngày sản xuất <span className="text-red-500">*</span>
              </label>
              <input
                type="date"
                max={getFactoryTodayISO()}
                value={session.ngay_sx}
                onChange={(e) => updateSession({ ngay_sx: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1.5">
                Năm lô <span className="text-red-500">*</span>
              </label>
              <select
                value={sessionYear}
                onChange={(e) => updateSession({ year: e.target.value })}
                className={`w-full px-3 py-2 border rounded-xl text-sm font-semibold outline-none focus:border-emerald-500 ${
                  sessionYear !== yearFromDate(session.ngay_sx)
                    ? "border-amber-400 bg-amber-50/40 text-amber-800"
                    : "border-slate-300"
                }`}
              >
                {Array.from(
                  new Set([
                    String(new Date().getFullYear() - 1).slice(-2),
                    String(new Date().getFullYear()).slice(-2),
                    String(new Date().getFullYear() + 1).slice(-2),
                    sessionYear,
                  ]),
                )
                  .sort()
                  .map((yy) => (
                    <option key={yy} value={yy}>
                      20{yy} (/{yy})
                    </option>
                  ))}
              </select>
              {sessionYear !== yearFromDate(session.ngay_sx) && (
                <p className="text-[10px] font-semibold text-amber-700 mt-1">
                  Khác năm ngày SX (/{yearFromDate(session.ngay_sx)})
                </p>
              )}
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1.5">
                Hậu tố *
              </label>
              <select
                value={session.suffix}
                onChange={(e) => updateSession({ suffix: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
              >
                <option value="">Trống (không hậu tố)</option>
                {displaySuffixes.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.code} - {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1.5">
                Số chỉ thị
              </label>
              <input
                value={session.chi_thi}
                onChange={(e) => updateSession({ chi_thi: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div className="mb-3">
            <label className="text-xs font-bold text-slate-600 block mb-1.5">
              Mã nguồn gốc <span className="text-slate-400 font-normal">(VD: T, Tr...)</span>
            </label>
            <RequiredNoteSelect
              factoryId={factoryId}
              value={session.ghi_chu}
              onChange={(v) => updateSession({ ghi_chu: v })}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
              onError={setSaveError}
            />
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
            <div>
              <div className="text-xs font-extrabold uppercase tracking-[0.16em] text-slate-500">
                Ảnh phiếu
              </div>
              <div className="mt-1 text-xs text-slate-500">
                Chạm ô nét đứt để chọn tối đa 2 ảnh. Hệ thống sẽ OCR tự động nếu khả dụng, nhưng ảnh vẫn được lưu ngay cả khi OCR không chạy.
              </div>
            </div>
            <div className="mt-3 rounded-2xl border border-slate-200 bg-white p-3">
              <InventoryImageUploadGroup
                factoryId={factoryId}
                bucket="product-files"
                documentType="lots"
                label="Hình ảnh (tối đa 2)"
                values={[session.image_url_1, session.image_url_2]}
                helperText={
                  imageCodeLoadingSlots.size > 0
                    ? "Đang OCR nền cho ảnh vừa tải..."
                    : "Có thể xóa từng thumbnail để tải ảnh khác vào đúng vị trí trống."
                }
                onChange={applySessionImageUrls}
                onUploadComplete={(payloads) => void handleSessionImagesUploadComplete(payloads)}
              />
            </div>
          </div>
          <div className="mt-4 space-y-3">
            {createDorDangLots.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5">
                <div className="flex items-center gap-2 text-xs font-bold text-amber-700">
                  <AlertTriangle size={13} className="text-amber-600" />
                  Lô dở dang cần hoàn thành ({createDorDangLots.length} lô)
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {createDorDangLots.map((l) => (
                    <span
                      key={l.id}
                      className="rounded-lg bg-amber-100 px-2 py-1 text-[11px] font-bold text-amber-700"
                    >
                      {l.ma_lo} · {l.tong_banh} bành
                    </span>
                  ))}
                </div>
              </div>
            )}

            {jumpLotNums.length > 0 && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5">
                <div className="flex items-center gap-2 text-xs font-bold text-rose-700">
                  <AlertTriangle size={13} className="text-rose-600" />
                  Cảnh báo nhảy lô cần kiểm tra ({jumpLotNums.length} số)
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {jumpLotNums.map((num) => (
                    <span
                      key={num}
                      className="rounded-lg bg-rose-100 px-2 py-1 text-[11px] font-bold text-rose-700"
                    >
                      {buildMaLo(num, session.suffix, sessionYear)}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {createRangeConflicts.length > 0 && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5">
                <div className="flex items-center gap-2 text-xs font-bold text-red-700">
                  <AlertTriangle size={13} className="text-red-600" />
                  Khoảng lô đang bị trùng với lô đã có hoặc block trước
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {createRangeConflicts.flatMap((issue) =>
                    issue.lotCodes.map((maLo) => (
                      <span
                        key={`${issue.blockId}-${maLo}`}
                        className="rounded-lg bg-red-100 px-2 py-1 text-[11px] font-bold text-red-700"
                      >
                        Ca {issue.ca} · Block {issue.blockIndex + 1} · {maLo}
                      </span>
                    )),
                  )}
                </div>
              </div>
            )}

            {blockedNganProjections.length > 0 && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5">
                <div className="flex items-center gap-2 text-xs font-bold text-red-700">
                  <AlertTriangle size={13} className="text-red-600" />
                  Có ngăn sẽ vượt 110% sau khi lưu
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {blockedNganProjections.map((item) => (
                    <span
                      key={item.ngan.id}
                      className="rounded-lg bg-red-100 px-2 py-1 text-[11px] font-bold text-red-700"
                    >
                      {item.ngan.ma_ngan || item.ngan.ten_ngan} · {item.projectedPct.toFixed(1)}%
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {shiftSummaries.map((cs, caIdx) => (
            <div
              key={`${cs.ca}-${caIdx}`}
              className="bg-white rounded-2xl border border-slate-200 shadow-md mb-4 overflow-hidden"
            >
              <div className="bg-gradient-to-r from-blue-50 to-cyan-50 px-6 py-3.5 border-b border-slate-200 flex items-center gap-3 flex-wrap">
                <span className="text-base font-extrabold text-blue-700">Ca</span>
                <select
                  value={cs.ca}
                  onChange={(e) =>
                    updateCaLabel(caIdx, e.target.value as "A" | "B" | "C")
                  }
                  className="px-4 py-2 border border-blue-200 rounded-xl text-base font-extrabold text-blue-700 bg-white outline-none focus:border-blue-400 shadow-sm"
                >
                  {CA_OPTS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <span className="text-sm font-bold text-slate-600">
                  {cs.totalBanh} bành · {fmtKg(cs.totalKg)}
                </span>
                {cs.footerText && (
                  <span className="text-sm font-semibold text-slate-500">
                    {cs.footerText}
                  </span>
                )}
                <button
                  onClick={() => addCaBlock(caIdx)}
                  className="ml-auto px-4 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-sm font-bold rounded-xl"
                >
                  + Thêm lô mới trong ca
                </button>
              </div>

              <div className="p-5 space-y-4">
                {cs.blocks.map((block, blockIdx) => {
                  const cfg = getLoaiBanhConfig(block.loai_csr, block.loai_banh);
                  const blockBanh = block.lots.reduce(
                    (sum, lot) => sum + getLotDraftAddedBanh(lot),
                    0,
                  );
                  const blockKg = banhToKg(blockBanh, block.loai_banh);
                  const banhOpts = getLoaiBanhOptions(block.loai_csr);
                  const bocOpts = mergeWithLegacy(getBocsForLoaiCSR(session.day_chuyen, block.loai_csr), block.boc);
                  const firstLot = block.lots[0];
                  const lastLot = block.lots.at(-1);
                  const middleLots = block.lots.filter((lot) => lot.role === "giua");
                  const middleCount = middleLots.length;
                  const middleKg = banhToKg(middleCount * cfg.lo_tron, block.loai_banh);
                  const blockConflict = createRangeConflictByBlockId.get(block.id);
                  const previousBlock = getPreviousBlock(caSections, caIdx, blockIdx);
                  const suggestedBlockNganId =
                    previousBlock?.ngan_id || autoSelectNganId(session.day_chuyen);
                  const blockProjection = block.ngan_id
                    ? nganProjectionMap.get(block.ngan_id) || null
                    : null;
                  const blockNgan = blockProjection?.ngan || ngans.find((n) => n.id === block.ngan_id);
                  const blockDraftKg = blockKgById[block.id] || 0;
                  const blockDangLots = block.ngan_id ? dorDangCountByNganId[block.ngan_id] || 0 : 0;
                  const isSuggestedBlockNgan =
                    Boolean(block.ngan_id) && block.ngan_id === suggestedBlockNganId;

                  return (
                    <div
                      key={block.id}
                      className={`rounded-[28px] border bg-white p-4 shadow-sm ${
                        blockConflict ? "border-red-300" : "border-slate-200"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 mb-4">
                        <div>
                          <div className="text-sm font-extrabold text-slate-700">
                            Block lô {blockIdx + 1}
                          </div>
                          <div className="text-xs text-slate-400">
                            {buildMaLo(block.from_num, session.suffix, sessionYear)} →{" "}
                            {buildMaLo(block.to_num, session.suffix, sessionYear)}
                          </div>
                        </div>
                        {cs.blocks.length > 1 && (
                          <button
                            onClick={() => removeCaBlock(caIdx, blockIdx)}
                            className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold rounded-xl"
                          >
                            Xóa block
                          </button>
                        )}
                      </div>

                      <div className="mb-3 rounded-[24px] border border-slate-200 bg-slate-50 px-4 py-3.5">
                        <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
                          <div>
                            <label className="text-xs font-bold text-slate-600 block mb-1.5">
                              {storageUnitLabel(session.day_chuyen) === "Hồ" ? "Hồ của block" : "Ngăn lưu của block"}
                            </label>
                            <select
                              value={block.ngan_id}
                              onChange={(e) =>
                                updateCaBlock(caIdx, blockIdx, { ngan_id: e.target.value })
                              }
                              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                            >
                              <option value="">{storageUnitLabel(session.day_chuyen) === "Hồ" ? "Chọn hồ" : "Chọn ngăn lưu"}</option>
                              {productNganOptions.map((n) => (
                                <option key={n.id} value={n.id}>
                                  {(n.ma_ngan || n.ten_ngan) +
                                    ` · ${n.trang_thai} · còn ${fmtKg(Math.max((n.tong_kho || 0) - (nganKgMap[n.id] || 0), 0))}`}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="rounded-2xl border border-slate-200 bg-white px-3 py-2.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-extrabold uppercase tracking-[0.16em] text-slate-500">
                                Tỷ lệ theo ngăn
                              </span>
                              {isSuggestedBlockNgan && (
                                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700">
                                  Gợi ý từ block trên
                                </span>
                              )}
                            </div>
                            {blockProjection && blockNgan ? (
                              <>
                                <div className="mt-1 flex items-baseline gap-2">
                                  <span
                                    className={`text-lg font-extrabold ${
                                      blockProjection.isBlocked
                                        ? "text-red-600"
                                        : isReadyForProducedMark(blockProjection.projectedPct)
                                          ? "text-amber-600"
                                          : "text-emerald-600"
                                    }`}
                                  >
                                    {blockProjection.projectedPct.toFixed(1)}%
                                  </span>
                                  <span className="text-[11px] font-semibold text-slate-400">
                                    {blockNgan.ma_ngan || blockNgan.ten_ngan}
                                  </span>
                                </div>
                                <div className="mt-1 text-[11px] text-slate-500">
                                  {fmtKg(blockProjection.existingKg)}
                                  {blockDraftKg > 0 ? ` + ${fmtKg(blockDraftKg)}` : ""} / {fmtKg(blockNgan.tong_kho)}
                                </div>
                                <div className="mt-1 text-[11px] font-bold text-slate-400">
                                  {blockDangLots > 0
                                    ? `Ngăn này cần ${blockDangLots} lô dở dang.`
                                    : "Chưa có lô dở dang treo ở ngăn này."}
                                </div>
                              </>
                            ) : (
                              <div className="mt-1 text-[11px] font-bold text-amber-600">
                                  Chọn ngăn để tính tỷ lệ và kiểm tra giới hạn 110%.
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-3">
                        <div>
                          <label className="text-xs font-bold text-slate-600 block mb-1.5">
                            Loại CSR
                          </label>
                          <select
                            value={block.loai_csr}
                            onChange={(e) =>
                              updateCaBlock(caIdx, blockIdx, { loai_csr: e.target.value })
                            }
                            className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                          >
                            {getLoaiCSRByDayChuyen(session.day_chuyen, factoryPrefix).map((c) => (
                              <option key={c}>{c}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="text-xs font-bold text-slate-600 block mb-1.5">
                            Bành
                          </label>
                          {banhOpts.length > 1 ? (
                            <select
                              value={block.loai_banh}
                              onChange={(e) =>
                                updateCaBlock(caIdx, blockIdx, { loai_banh: Number(e.target.value) })
                              }
                              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                            >
                              {banhOpts.map((b) => (
                                <option key={b} value={b}>
                                  {b} kg
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              readOnly
                              value={`${cfg.loai_banh} kg`}
                              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm bg-slate-100 text-slate-500"
                            />
                          )}
                        </div>
                        <div>
                          <label className="text-xs font-bold text-slate-600 block mb-1.5">
                            Bọc
                          </label>
                          <select
                            value={block.boc}
                            onChange={(e) =>
                              updateCaBlock(caIdx, blockIdx, { boc: e.target.value })
                            }
                            className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                          >
                            {bocOpts.map((b) => (
                              <option key={b}>{b}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="text-xs font-bold text-slate-600 block mb-1.5">
                            Thảm
                          </label>
                          <select
                            value={normalizeTham(block.tham)}
                            onChange={(e) =>
                              updateCaBlock(caIdx, blockIdx, { tham: e.target.value })
                            }
                            className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                          >
                            {mergeWithLegacy(THAM_OPTS, block.tham).map((t) => (
                              <option key={t}>{t}</option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="mb-4 rounded-[24px] border border-slate-200 bg-slate-50 px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-3 text-sm">
                          <span className="font-extrabold text-slate-600">Khoảng lô:</span>
                          <span className="text-slate-400">Từ lô</span>
                          <LotNumberStepper
                            min={1}
                            value={block.from_num}
                            onChange={(nextFrom) => {
                              updateCaBlock(caIdx, blockIdx, {
                                from_num: nextFrom,
                                to_num: Math.max(block.to_num, nextFrom),
                              });
                            }}
                          />
                          <span className="text-slate-400">Đến lô</span>
                          <LotNumberStepper
                            min={block.from_num}
                            value={block.to_num}
                            onChange={(nextTo) => {
                              updateCaBlock(caIdx, blockIdx, { to_num: nextTo });
                            }}
                          />
                          <span className="font-extrabold text-slate-500">
                            {session.suffix}/{sessionYear}
                          </span>
                          <span className="text-xs font-semibold italic text-slate-400">
                            (gần nhất: {buildMaLo(block.from_num, session.suffix, sessionYear)})
                          </span>
                          <span className="ml-auto rounded-full bg-indigo-100 px-3 py-1 text-sm font-extrabold text-indigo-600">
                            {block.lots.length} lô
                          </span>
                        </div>
                        {blockConflict && (
                          <div className="mt-3 rounded-2xl border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-bold text-red-700">
                            Khoảng lô này đang bị trùng với lô đã có hoặc block/ca trước: {blockConflict.lotCodes.join(", ")}. 
                            Đổi lại `Từ lô/Đến lô` trước khi nhập tiếp.
                          </div>
                        )}
                      </div>

                      <div className="mb-3">
                        <label className="text-xs font-bold text-slate-600 block mb-1.5">
                          Pallet
                        </label>
                        <div className="flex flex-wrap gap-2.5">
                          {mergeWithLegacy(PALLET_OPTS, block.pallet).map((p) => {
                            const checked = block.pallet.includes(p);
                            return (
                              <button
                                key={p}
                                onClick={() =>
                                  updateCaBlock(caIdx, blockIdx, {
                                    pallet: checked
                                      ? block.pallet.filter((x) => x !== p)
                                      : [...block.pallet, p],
                                  })
                                }
                                className={`px-4 py-2 rounded-xl text-sm font-extrabold border shadow-sm transition ${
                                  checked
                                    ? "border-emerald-500 bg-emerald-100 text-emerald-800 shadow-emerald-100"
                                    : "border-slate-300 bg-white text-slate-600 hover:border-slate-400"
                                }`}
                              >
                                {checked ? "✓ " : ""}
                                {p}
                              </button>
                            );
                          })}
                        </div>
                        {palletNeedsNap(packaging, palletComps, block.pallet) && (
                          <div className="mt-3">
                            <NapKienPicker
                              components={palletComps}
                              value={block.nap}
                              onChange={(nap) => updateCaBlock(caIdx, blockIdx, { nap })}
                              hint="Áp cho mọi lô của block, chỉ kiện có bành nhập lần này. Thường 4 kiện DPH có 2 nắp."
                            />
                          </div>
                        )}
                      </div>

                      <div className="space-y-4">
                        {([
                          firstLot,
                          middleCount > 0 ? "middle" : null,
                          lastLot && lastLot.num !== firstLot?.num ? lastLot : null,
                        ] satisfies Array<LotDraft | "middle" | null>).map((entry, sectionIdx) => {
                          if (!entry) return null;
                          if (entry === "middle") {
                            return (
                              <div
                                key={`${block.id}-middle`}
                                className="rounded-[22px] border border-slate-200 bg-slate-50/80 px-4 py-3.5"
                              >
                                <div className="mb-3 flex items-center justify-between gap-3">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-xs font-extrabold uppercase tracking-[0.14em] text-slate-500">
                                      Lô giữa: {buildMaLo(block.from_num + 1, session.suffix, sessionYear)} →{" "}
                                      {buildMaLo(block.to_num - 1, session.suffix, sessionYear)}
                                    </span>
                                    <span className="rounded-full bg-slate-200 px-2.5 py-1 text-[11px] font-extrabold text-slate-500">
                                      {middleCount} lô tròn
                                    </span>
                                  </div>
                                  <div className="text-xs font-extrabold text-slate-500">
                                    {middleCount} × {cfg.lo_tron} bành = {fmtKg(middleKg)}
                                  </div>
                                </div>
                                <div className="grid gap-2.5 md:grid-cols-4">
                                  {(["A", "B", "C", "D"] as const).map((label) => (
                                    <div
                                      key={label}
                                      className="rounded-[18px] border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-center"
                                    >
                                      <div className="text-xs font-extrabold uppercase tracking-[0.18em] text-emerald-700">Kiện {label}</div>
                                      <div className="mt-1 text-[18px] font-extrabold leading-none text-emerald-700">
                                        {cfg.max_per_kien}
                                      </div>
                                      <div className="mt-1 text-[11px] font-bold text-emerald-600">
                                        {fmtKg(banhToKg(cfg.max_per_kien, block.loai_banh))}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            );
                          }

                          const lot = entry;
                          const lotIdx = block.lots.findIndex((candidate) => candidate.num === lot.num);

                          const kienKeys = ["kien_a", "kien_b", "kien_c", "kien_d"] as const;
                          const lotMode = getLotDraftMode(lot);
                          const tone = getLotSectionTone(lot);
                          const isReadOnlyLot = lot.is_already_completed;
                          return (
                            <div
                              key={`${block.id}-${lot.num}-${sectionIdx}`}
                              className={`rounded-[22px] border px-3.5 py-3 ${tone.wrap}`}
                            >
                              <div className="mb-2.5 flex items-start justify-between gap-3">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-extrabold uppercase tracking-[0.14em] text-slate-500">
                                    {buildMaLo(lot.num, session.suffix, sessionYear)}
                                  </span>
                                  <span className="text-xs font-semibold text-slate-300">·</span>
                                  <span className="text-xs font-semibold text-slate-400">
                                    {getLotRoleLabel(lot.role)}
                                  </span>
                                  <span className="text-xs font-semibold text-slate-300">·</span>
                                  <span className="text-xs font-semibold text-slate-400">
                                    {lotMode}
                                  </span>
                                  {lot.is_continuation && (
                                    <span className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${tone.badge}`}>
                                      Kế thừa ca trước
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-3 text-right">
                                  <span className="text-xs text-slate-500">
                                    Tổng: <strong className="font-extrabold text-emerald-600">{lot.tong_banh} bành</strong>
                                  </span>
                                  <span className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${tone.status}`}>
                                    {normalizeLotStatus(lot.trang_thai)}
                                  </span>
                                </div>
                              </div>

                              <div className="grid gap-2.5 md:grid-cols-4">
                                {kienKeys.map((key, keyIdx) => {
                                  const prevValue = [lot.prev_a, lot.prev_b, lot.prev_c, lot.prev_d][keyIdx];
                                  const locked = [lot.locked_a, lot.locked_b, lot.locked_c, lot.locked_d][keyIdx];
                                  const rawValue = lot[key];
                                  const shownValue =
                                    lot.is_continuation && !locked
                                      ? Math.max(0, rawValue - prevValue)
                                      : rawValue;
                                  const fieldDisabled =
                                    isReadOnlyLot || (lot.is_continuation && locked);
                                  return (
                                    <div key={key} className="relative rounded-[18px] border border-black/5 bg-white/70 px-2.5 py-2 text-center">
                                      {!fieldDisabled && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            updateLotDraft(caIdx, blockIdx, lotIdx, {
                                              [key]: lot.is_continuation ? prevValue : 0,
                                            } as Partial<LotDraft>)
                                          }
                                          className="absolute right-2 top-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-200 text-slate-500 transition hover:bg-rose-100 hover:text-rose-600"
                                          aria-label={`Reset kiện ${["A", "B", "C", "D"][keyIdx]}`}
                                        >
                                          <X size={12} />
                                        </button>
                                      )}
                                      <div className="mb-1.5 flex items-center justify-start gap-2">
                                        <span className="text-xs font-extrabold uppercase tracking-[0.2em] text-emerald-700">
                                          {["A", "B", "C", "D"][keyIdx]}
                                        </span>
                                      </div>
                                      <input
                                        type="number"
                                        min={0}
                                        max={lot.is_continuation && !locked ? cfg.max_per_kien - prevValue : cfg.max_per_kien}
                                        disabled={fieldDisabled}
                                        value={shownValue}
                                        onChange={(e) => {
                                          const nextValue = Number(e.target.value) || 0;
                                          updateLotDraft(caIdx, blockIdx, lotIdx, {
                                            [key]:
                                              lot.is_continuation && !locked
                                                ? prevValue + nextValue
                                                : nextValue,
                                          } as Partial<LotDraft>);
                                        }}
                                        className={`w-full rounded-2xl border px-3 py-2 text-center text-[18px] font-extrabold leading-none outline-none disabled:cursor-not-allowed ${tone.input}`}
                                      />
                                      {lot.is_continuation && (
                                        <div className={`mt-2 rounded-xl border px-2 py-1.5 text-left text-[11px] font-bold ${tone.warning}`}>
                                          <div>Ca trước đã làm {prevValue} bành</div>
                                          <div>{fmtKg(banhToKg(prevValue, block.loai_banh))}</div>
                                        </div>
                                      )}
                                      <div className={`mt-1 text-[11px] font-bold ${tone.meta}`}>
                                        {lot.is_continuation
                                          ? locked
                                            ? "Đã đủ từ ca trước · khóa"
                                            : `Ca này thêm ${shownValue} bành`
                                          : fmtKg(banhToKg(rawValue, block.loai_banh))}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>

                              <div className="mt-2.5 text-right text-[11px] font-bold text-slate-400">
                                {fmtKg(lot.tong_kg)} · {lot.tong_banh} bành
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">
                        <span className="px-2 py-1 rounded-full bg-blue-100 text-blue-700 font-bold">
                          {block.lots.length} lô
                        </span>
                        <span>{blockBanh} bành</span>
                        <span>·</span>
                        <span>{fmtKg(blockKg)}</span>
                      </div>
                    </div>
                  );
                })}

                <div className="mt-3 flex items-center flex-wrap gap-2 px-4 py-2.5 bg-blue-50 border border-blue-200 rounded-xl">
                  <span className="text-xs font-extrabold text-blue-700">
                    Tổng Ca {cs.ca}:
                  </span>
                  <span className="text-sm font-extrabold text-blue-800">
                    {cs.totalBanh} bành
                  </span>
                  <span className="text-xs text-blue-400">·</span>
                  <span className="text-sm font-extrabold text-blue-800">
                    {Math.round(cs.totalKg).toLocaleString("vi-VN")} kg
                  </span>
                  {cs.footerText && (
                    <>
                      <span className="text-xs text-blue-400">·</span>
                      <span className="text-xs font-bold text-blue-700">
                        {cs.footerText}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}

        {napBanner}
        {saveError && (
          <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-5 py-3 bg-red-600 text-white rounded-2xl shadow-2xl max-w-xl">
            <AlertTriangle size={16} className="shrink-0" />
            <span className="text-sm font-bold">{saveError}</span>
            <button
              onClick={() => setSaveError(null)}
              className="ml-2 hover:opacity-70"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {syncMsg && (
          <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-5 py-3 bg-emerald-600 text-white rounded-2xl shadow-2xl max-w-xl">
            <RefreshCw size={16} className="shrink-0" />
            <span className="text-sm font-bold">{syncMsg}</span>
            <button onClick={() => setSyncMsg(null)} className="ml-2 hover:opacity-70">
              <X size={14} />
            </button>
          </div>
        )}

        <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 shadow-lg z-40">
          <div className="max-w-7xl mx-auto px-6 py-3">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="px-2.5 py-1 bg-slate-100 text-slate-600 text-[11px] font-semibold rounded-full whitespace-nowrap">
                {new Date(session.ngay_sx + "T00:00:00").toLocaleDateString("vi-VN")}
              </span>
              <span className="px-2.5 py-1 bg-slate-100 text-slate-600 text-[11px] font-semibold rounded-full whitespace-nowrap">
                Hậu tố: {session.suffix || "Trống"}
              </span>
              <span className="px-2.5 py-1 bg-slate-100 text-slate-600 text-[11px] font-semibold rounded-full whitespace-nowrap">
                CT: {session.chi_thi || "-"}
              </span>
              <span className="px-2.5 py-1 bg-slate-100 text-slate-600 text-[11px] font-semibold rounded-full whitespace-nowrap">
                {caSections.reduce((sum, cs) => sum + cs.blocks.length, 0)} block
              </span>
              {!hasAllBlockNgans && (
                <span className="px-2.5 py-1 bg-amber-100 text-amber-700 text-[11px] font-extrabold rounded-full whitespace-nowrap">
                  Cần {blocksMissingNgan.length} block chưa chọn ngăn
                </span>
              )}
              {readyNganProjections.length > 0 && (
                <span className="px-2.5 py-1 bg-blue-100 text-blue-700 text-[11px] font-extrabold rounded-full whitespace-nowrap">
                  {readyNganProjections.length} ngăn đạt 100-110% để đánh dấu sau lưu
                </span>
              )}
              {shiftSummaries.map((cs, idx) =>
                cs.totalKg > 0 ? (
                  <span
                    key={idx}
                    className="px-2.5 py-1 bg-blue-100 text-blue-700 text-[11px] font-bold rounded-full whitespace-nowrap"
                  >
                    Ca {cs.ca}: {Math.round(cs.totalKg).toLocaleString("vi-VN")} kg
                    {cs.compactFooterText ? ` / ${cs.compactFooterText}` : ""}
                  </span>
                ) : null,
              )}
              {kgLanNay > 0 && (
                <span className="px-3 py-1 bg-emerald-100 text-emerald-700 text-[11px] font-extrabold rounded-full whitespace-nowrap">
                  Tổng: {Math.round(kgLanNay).toLocaleString("vi-VN")} kg
                </span>
              )}
              <div className="ml-auto flex gap-2 shrink-0">
                <button
                  onClick={() => setView("list")}
                  className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-all"
                >
                  Hủy
                </button>
                <button
                  onClick={handleCreateSave}
                  disabled={saving || !canSaveCurrentSession}
                  className="flex items-center gap-2 px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-xl shadow-md transition-all disabled:opacity-50"
                >
                  {saving
                    ? "Đang lưu..."
                    : `Lưu ${sessionTotals.banh > 0 ? `${sessionTotals.banh} bành` : "phiếu"}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ------------------------------
  // LIST VIEW
  // ------------------------------
  return (
    <div className={moduleThemeClass("forest")}>
      <PageBackgroundMotif theme="forest"/>
      {napBanner}
      {saveError && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-5 py-3 bg-red-600 text-white rounded-2xl shadow-2xl max-w-xl">
          <AlertTriangle size={16} className="shrink-0" />
          <span className="text-sm font-bold">{saveError}</span>
          <button onClick={() => setSaveError(null)} className="ml-2 hover:opacity-70">
            <X size={14} />
          </button>
        </div>
      )}

      {syncMsg && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-5 py-3 bg-emerald-600 text-white rounded-2xl shadow-2xl max-w-xl">
          <RefreshCw size={16} className="shrink-0" />
          <span className="text-sm font-bold">{syncMsg}</span>
          <button onClick={() => setSyncMsg(null)} className="ml-2 hover:opacity-70">
            <X size={14} />
          </button>
        </div>
      )}

      {kpiPrompt && (
        <KpiLinkPrompt
          factoryId={factoryId}
          moduleCode="product:create"
          recordId={kpiPrompt.recordId}
          recordLabel={kpiPrompt.recordLabel}
          recordUrl="/dashboard/product"
          onDone={() => setKpiPrompt(null)}
        />
      )}

      <PageHeaderBanner
        title="Thành phẩm"
        subtitle="Quản lý lô và phân tách sản lượng theo ca"
        theme="forest"
        icon={Package}
        action={
          <>
            {currentUser?.role === "admin" && (
              <button
                onClick={handleSyncAllLotStatuses}
                disabled={syncing}
                title="Đồng bộ trạng thái lô — tính lại trạng thái tất cả lô từ đơn xuất thực tế trong DB"
                aria-label="Đồng bộ trạng thái lô"
                className="flex h-10 shrink-0 items-center justify-center gap-1.5 border border-white/40 bg-white/15 px-3 text-sm font-bold text-white rounded-xl disabled:opacity-50 transition-all hover:bg-white/25 lg:w-10 lg:px-0"
              >
                <RefreshCw size={16} className={syncing ? "animate-spin" : ""} /> <span className="lg:hidden">Đồng bộ</span>
              </button>
            )}
            {hasPermission(currentUser, "product.predict_view") && (
              <Link
                href={`/dashboard/product/predict?dc=${encodeURIComponent(filterDC === DAY_CHUYEN_TAP ? "Mủ tạp" : "Mủ nước")}`}
                className="flex items-center gap-1.5 px-3 py-2 border border-white/40 bg-white/15 text-white text-sm font-bold rounded-xl shadow-sm transition-all btn-press whitespace-nowrap hover:bg-white/25"
              >
                <Wand2 size={15} /> Dự đoán số lô
              </Link>
            )}
            <Link
              href={`/dashboard/product/dryer${filterDC === DAY_CHUYEN_TAP ? "" : `?dc=${encodeURIComponent(filterDC)}`}`}
              className="flex items-center gap-1.5 px-3 py-2 border border-white/40 bg-white/15 text-white text-sm font-bold rounded-xl shadow-sm transition-all btn-press whitespace-nowrap hover:bg-white/25"
            >
              <Flame size={15} /> {filterDC === DAY_CHUYEN_TAP ? "Lò Mủ tạp" : "Lò Mủ nước"}
            </Link>
            {hasPermission(currentUser, "product.confirm_scan") && (
              <Link
                href={`/dashboard/product/confirm?dc=${encodeURIComponent(filterDC === DAY_CHUYEN_TAP ? "Mủ tạp" : "Mủ nước")}`}
                className="flex items-center gap-1.5 px-3 py-2 border border-white/40 bg-white/15 text-white text-sm font-bold rounded-xl shadow-sm transition-all btn-press whitespace-nowrap hover:bg-white/25"
              >
                <ScanLine size={15} /> Quét QR xác nhận SX
              </Link>
            )}
            {hasPermission(currentUser, "product.edit") && (
              <button
                onClick={openSk}
                className="flex items-center gap-1.5 px-3 py-2 border border-white/40 bg-white/15 text-white text-sm font-bold rounded-xl shadow-sm transition-all btn-press whitespace-nowrap hover:bg-white/25"
              >
                <ArrowLeftRight size={15} /> Sang kiện/Thay bọc
              </button>
            )}
            <button
              onClick={() => openCreate()}
              className="flex items-center gap-1.5 px-3 py-2 bg-white text-brand text-sm font-bold rounded-xl shadow-sm transition-all btn-press whitespace-nowrap hover:bg-white/90"
            >
              <Plus size={15} /> Thêm lô
            </button>
          </>
        }
      />

      {postSaveReadyNgans.length > 0 && (
        <div className="fixed inset-x-4 bottom-4 z-[60] md:inset-x-auto md:right-6 md:w-[34rem]">
          <div className="rounded-3xl border border-emerald-200 bg-white/95 p-4 shadow-[0_24px_70px_rgba(15,23,42,0.18)] backdrop-blur">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-extrabold text-emerald-800">
                  <CheckCircle size={16} className="text-emerald-600" />
                  Ngăn vừa đạt tỷ lệ đủ chốt đã sản xuất
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  Sau khi lưu phiếu, các ngăn dưới đây đang nằm trong mức 100%-110%. Chọn ngăn cần chuyển sang trạng thái Đã sản xuất ngay bây giờ.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPostSaveReadyNgans([]);
                  setSelectedReadyNganIds(new Set());
                }}
                className="rounded-xl border border-slate-200 p-2 text-slate-400 transition hover:bg-slate-50 hover:text-slate-600"
                aria-label="Đóng banner"
              >
                <X size={14} />
              </button>
            </div>

            <div className="mt-3 max-h-64 space-y-2 overflow-y-auto pr-1">
              {postSaveReadyNgans.map((item) => {
                const checked = selectedReadyNganIds.has(item.id);
                return (
                  <label
                    key={item.id}
                    className={`flex cursor-pointer items-start gap-3 rounded-2xl border px-3 py-3 transition-all ${
                      checked
                        ? "border-emerald-300 bg-emerald-50"
                        : "border-slate-200 bg-white"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedReadyNganIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(item.id)) {
                            next.delete(item.id);
                          } else {
                            next.add(item.id);
                          }
                          return next;
                        })
                      }
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-extrabold text-slate-800">
                          {item.ma_ngan || item.ten_ngan}
                        </span>
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700">
                          {item.projectedPct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">{item.ten_ngan}</div>
                      <div className="mt-1 text-[11px] font-bold text-slate-600">
                        {fmtKg(item.projectedKg)} / {fmtKg(item.tong_kho)}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>

            <div className="mt-4 flex items-center justify-between gap-3">
              <div className="text-xs font-semibold text-slate-500">
                Đã chọn {selectedReadyNganIds.size}/{postSaveReadyNgans.length} ngăn
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPostSaveReadyNgans([]);
                    setSelectedReadyNganIds(new Set());
                  }}
                  className="rounded-xl px-3 py-2 text-xs font-bold text-slate-600 transition hover:bg-slate-100"
                >
                  Để sau
                </button>
                <button
                  type="button"
                  onClick={handleMarkProducedReadyNgans}
                  disabled={markingProduced || selectedReadyNganIds.size === 0}
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  {markingProduced
                    ? "Đang cập nhật..."
                    : `Đánh dấu ${selectedReadyNganIds.size} ngăn`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <LineTabs
        value={filterDC === DAY_CHUYEN_NUOC ? "Mủ nước" : "Mủ tạp"}
        onChange={(k) => {
          setFilterDC(k === "Mủ nước" ? DAY_CHUYEN_NUOC : DAY_CHUYEN_TAP);
          setFilterLoai("");
          setFilterBoc("");
        }}
      />

      <StatGrid cols={5} className="mb-6">
        <StatCard icon={Package} label="Tổng lô" value={stats.total} />
        <StatCard icon={CheckCircle} label="Hoàn thành" value={stats.hoanThanh} valueTone="good" />
        <StatCard
          icon={Clock}
          label="Dở dang"
          value={stats.dorDang}
          valueTone={stats.dorDang > 0 ? "warn" : "default"}
        />
        <StatCard icon={Layers} label="Tổng bành (lọc)" value={stats.tongBanh.toLocaleString("vi-VN")} />
        <StatCard icon={Weight} label="Tổng tấn (lọc)" value={fmtKg(stats.tongKg)} />
      </StatGrid>

      {(() => {
        const allDorDang = allDorDangLots;
        return allDorDang.length > 0 ? (
          <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-2">
            <AlertTriangle
              size={15}
              className="text-amber-600 mt-0.5 shrink-0"
            />
            <div>
              <span className="text-xs font-bold text-amber-700 block mb-1">
                {allDorDang.length} lô dở dang cần hoàn thành
                {filterDC ? ` (${filterDC})` : ""}:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {allDorDang.map((l) => (
                  <span
                    key={l.id}
                    className="px-2 py-0.5 bg-amber-100 text-amber-800 rounded-lg text-xs font-bold"
                  >
                    {l.ma_lo} · {l.tong_banh} bành
                  </span>
                ))}
              </div>
            </div>
          </div>
        ) : null;
      })()}

      {/* Bộ lọc — FilterBar layout="grid" (rule 29 mục A.1) */}
      <QrScanPortal
        open={scanning}
        onClose={() => setScanning(false)}
        onDecoded={handleProductScan}
        hintText="Đưa camera vào mã QR trên nhãn kiện thành phẩm"
      />
      <FilterBar
        layout="grid"
        activeCount={
          [search, filterLoai, filterBoc, filterTT, filterCa].filter(Boolean).length +
          (filterGhiChu.length > 0 ? 1 : 0) +
          (isDateFilterCustom ? 1 : 0)
        }
      >
        <div className="flex h-10 w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 focus-within:border-mod-600 sm:col-span-2">
          <Search size={15} className="shrink-0 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={filterDC === DAY_CHUYEN_NUOC ? "Tìm mã lô, hồ..." : "Tìm mã lô, ngăn..."}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none"
          />
          <QrScanButton onClick={() => setScanning(true)} title="Quét QR nhãn kiện / chi tiết lô" />
          {search && (
            <button type="button" onClick={() => setSearch("")} aria-label="Xóa ô tìm" className="shrink-0 text-slate-400 hover:text-slate-600">
              <X size={14} />
            </button>
          )}
        </div>
        <input
          type="date"
          value={filterFrom}
          onChange={(e) => setFilterFrom(e.target.value)}
          title="Từ ngày"
          className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-mod-600"
        />
        <input
          type="date"
          value={filterTo}
          onChange={(e) => setFilterTo(e.target.value)}
          title="Đến ngày"
          className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-mod-600"
        />
        <select
          value={filterLoai}
          onChange={(e) => setFilterLoai(e.target.value)}
          className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-mod-600"
        >
          <option value="">Tất cả loại CSR</option>
          {filterLoaiOptions.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>
        <select
          value={filterBoc}
          onChange={(e) => setFilterBoc(e.target.value)}
          className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-mod-600"
        >
          <option value="">Tất cả loại bọc</option>
          {filterBocOptions.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
        <select
          value={filterTT}
          onChange={(e) => setFilterTT(e.target.value)}
          className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-mod-600"
        >
          <option value="">Tất cả trạng thái</option>
          {TRANG_THAI_OPTS.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <select
          value={filterCa}
          onChange={(e) => setFilterCa(e.target.value)}
          className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-mod-600"
        >
          <option value="">Tất cả ca</option>
          {CA_OPTS.map((c) => (
            <option key={c} value={c}>
              Ca {c}
            </option>
          ))}
        </select>
        <FilterMultiSelect
          options={[EMPTY_NOTE_FILTER, ...requiredNotes]}
          selected={filterGhiChu}
          onChange={setFilterGhiChu}
          labels={{ [EMPTY_NOTE_FILTER]: "Không có mã nguồn gốc" }}
          placeholder="Tất cả mã nguồn gốc"
          searchPlaceholder="Tìm mã nguồn gốc..."
          fullWidth
        />
        <button
          type="button"
          disabled={
            !(filterLoai || filterBoc || filterTT || filterCa || filterGhiChu.length > 0 || isDateFilterCustom || search)
          }
          onClick={() => {
            setFilterLoai("");
            setFilterBoc("");
            setFilterTT("");
            setFilterCa("");
            setFilterGhiChu([]);
            setFilterFrom(defaultDateRange.from);
            setFilterTo(defaultDateRange.to);
            setSearch("");
          }}
          className="flex h-10 w-full items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-600 hover:border-red-300 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-slate-200 disabled:hover:text-slate-600"
        >
          <X size={14} /> Xóa lọc
        </button>
      </FilterBar>

      <div className="pb-32">
        {(() => {
          const sortedDates = Object.keys(groupedByDateAndCa).sort((a, b) => b.localeCompare(a));
          if (sortedDates.length === 0) {
            return (
              <div className="bg-white rounded-2xl border border-slate-200">
                <ListState kind="empty" />
              </div>
            );
          }
          const isAdminUser = currentUser?.role === "admin";
          const canApproveShift = isAdminUser || hasPermission(currentUser, "product.approve_shift");
          const allExpanded = sortedDates.every((d) => expandedDates.includes(d));
          return (
            <>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-500">{sortedDates.length} ngày sản xuất</span>
                <ExpandAllToggle
                  allExpanded={allExpanded}
                  onExpandAll={() => setExpandedDates(sortedDates)}
                  onCollapseAll={() => setExpandedDates([])}
                />
              </div>
              <ResponsiveTableWrapper>
                <table className="enterprise-table dense min-w-[760px]">
                  <DateGroupHead dateLabel="Ngày sản xuất" summaryLabel="Sản lượng · Ca" hideSign />
                  <tbody>
                    {sortedDates.map((date) => {
                      const isExpanded = expandedDates.includes(date);
                      const dateGroups = groupedByDateAndCa[date];
                      const allContribs = Object.values(dateGroups).flat();
                      const dayBanh = allContribs.reduce((sum, c) => sum + c.tong_banh_cua_ca, 0);
                      const dayKg = allContribs.reduce((sum, c) => sum + c.tong_kg_cua_ca, 0);
                      const hasDate = date !== "Chưa có ngày";

                      // "Khóa ca sản xuất" — icon ở dòng Ngày đại diện cho tổng trạng thái khóa của cả
                      // ngày (mở modal chi tiết theo từng ca). Xem .claude/rules/06-module-production.md
                      // mục "Khóa ca sản xuất".
                      const casInDate = Object.keys(dateGroups).sort();
                      const lockedCasInDate = casInDate.filter((ca) => lockedShiftKeys.has(`${date}|${ca}`));
                      const dateHasAnyLockedCa = lockedCasInDate.length > 0;
                      const dateEditDisabled = dateHasAnyLockedCa && !isAdminUser;
                      const allCaLocked = dateHasAnyLockedCa && lockedCasInDate.length === casInDate.length;

                      return (
                        <DateGroupRow
                          key={date}
                          hideSign
                          open={isExpanded}
                          onToggle={() => toggleDate(date)}
                          title={hasDate ? new Date(date).toLocaleDateString("vi-VN") : date}
                          subtitle={`${allContribs.length} lần nhập`}
                          summary={
                            <>
                              <span className="text-sm font-bold text-slate-700 tabular-nums">
                                {dayBanh.toLocaleString("vi-VN")} bành
                              </span>
                              <span className="text-slate-300">|</span>
                              <span className="text-sm font-bold text-mod-800 tabular-nums">{fmtKg(dayKg)}</span>
                              {casInDate.map((ca) => (
                                <span
                                  key={ca}
                                  className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold text-slate-600"
                                >
                                  Ca {ca}
                                </span>
                              ))}
                              {dateHasAnyLockedCa && (
                                <StatusBadge
                                  tone={allCaLocked ? "valid" : "warn"}
                                  label={allCaLocked ? "Đã phê duyệt" : `${lockedCasInDate.length}/${casInDate.length} ca đã phê duyệt`}
                                  size="xs"
                                />
                              )}
                              {hasDate && allCaLocked &&
                                (["F11", "F12"] as const).map((k) => {
                                  const st = signByDate[date]?.[k];
                                  const label = st === "da_ky" ? "đã ký" : st === "tra_ve" ? "trả về" : st === "cho_ky" ? "chờ ký" : "chưa gửi ký";
                                  const cls =
                                    st === "da_ky"
                                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                      : st === "tra_ve"
                                        ? "border-rose-200 bg-rose-50 text-rose-700"
                                        : st === "cho_ky"
                                          ? "border-amber-200 bg-amber-50 text-amber-700"
                                          : "border-slate-200 bg-white text-slate-600";
                                  return (
                                    <Link
                                      key={k}
                                      href={`/dashboard/product/day/${date}?tab=${k}`}
                                      onClick={(e) => e.stopPropagation()}
                                      title={`Mở trang ngày để xem / gửi ký ${k}`}
                                      className={`rounded-md border px-1.5 py-0.5 text-[11px] font-bold hover:underline ${cls}`}
                                    >
                                      {k} {label}
                                    </Link>
                                  );
                                })}
                            </>
                          }
                          actions={
                            deleteMode === date ? (
                              <>
                                <span className="text-xs font-bold text-red-600">Chọn dòng cần xóa…</span>
                                <RowAction
                                  kind="delete"
                                  variant="text"
                                  label={preCheckLoading ? "Đang kiểm tra..." : `Xóa ${selectedDeleteIds.size} dòng`}
                                  disabled={selectedDeleteIds.size === 0 || preCheckLoading}
                                  onClick={() => void handleDeletePreCheck()}
                                />
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setDeleteMode(null);
                                    setSelectedDeleteIds(new Set());
                                    setLotsBlockedByKn([]);
                                  }}
                                  className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-3 text-[12.5px] font-bold text-slate-600 hover:bg-slate-50"
                                >
                                  Hủy
                                </button>
                              </>
                            ) : (
                              <>
                                {hasDate && (
                                  <RowAction
                                    kind="view"
                                    label="Xem / ký báo cáo ngày (F09 · F11 · F12)"
                                    href={`/dashboard/product/day/${date}`}
                                  />
                                )}
                                {hasDate && canReportShift && (
                                  <IconAction
                                    icon={FileDown}
                                    tone="neutral"
                                    label="Phiếu báo thành phẩm (PDF) của ngày này"
                                    onClick={() => void openReportPdfModal(date, "shift")}
                                  />
                                )}
                                {hasDate && canReportDaily && (
                                  <IconAction
                                    icon={ClipboardList}
                                    tone="sky"
                                    label="Báo cáo ngày: Báo cáo lô + Báo cáo sản xuất hằng ngày (PDF)"
                                    onClick={() => void openReportPdfModal(date, "daily")}
                                  />
                                )}
                                {hasDate && (dateHasAnyLockedCa || canApproveShift) && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setShiftLockModalDate(date);
                                    }}
                                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                                      !dateHasAnyLockedCa
                                        ? "text-slate-500 hover:bg-slate-100"
                                        : allCaLocked
                                          ? "text-emerald-600 hover:bg-emerald-50"
                                          : "text-amber-600 hover:bg-amber-50"
                                    }`}
                                    aria-label="Phê duyệt ca sản xuất"
                                    title={
                                      !dateHasAnyLockedCa
                                        ? "Phê duyệt ca sản xuất ngày này"
                                        : `${lockedCasInDate.length}/${casInDate.length} ca đã phê duyệt — bấm để xem chi tiết`
                                    }
                                  >
                                    {allCaLocked ? <ShieldCheck size={16} /> : !dateHasAnyLockedCa ? <ShieldCheck size={16} /> : <Lock size={16} />}
                                  </button>
                                )}
                                <RowAction
                                  kind="add"
                                  label="Thêm ca sản xuất cho ngày này"
                                  onClick={() => openCreate(date)}
                                />
                                {!isAdminUser && isPlantDirector && hasDate && !allCaLocked && normalizeDayChuyen(filterDC) === DAY_CHUYEN_TAP && (
                                  <RowAction kind="edit" label="Sửa thông tin kiện trong ngày này" onClick={() => setEntriesDate(date)} />
                                )}
                                {/* GĐ4: giao dịch đã gửi chỉ admin sửa/xóa. */}
                                {isAdminUser && (
                                  <>
                                    <span
                                      title={
                                        dateEditDisabled
                                          ? "Ngày này có ca đã được phê duyệt — chỉ admin sửa được"
                                          : undefined
                                      }
                                    >
                                      <RowAction
                                        kind="edit"
                                        label="Sửa lô trong ngày này"
                                        disabled={dateEditDisabled}
                                        onClick={() => openEditDate(date)}
                                      />
                                    </span>
                                    <RowAction
                                      kind="delete"
                                      label="Xóa lô trong ngày này"
                                      onClick={() => {
                                        setDeleteMode(date);
                                        setSelectedDeleteIds(new Set());
                                        setExpandedDates((prev) => (prev.includes(date) ? prev : [...prev, date]));
                                      }}
                                    />
                                  </>
                                )}
                              </>
                            )
                          }
                        >
                          <div className="space-y-4 py-1">
                            {casInDate.map((ca) => {
                              const caContribs = dateGroups[ca];
                              const caBanh = caContribs.reduce((sum, c) => sum + c.tong_banh_cua_ca, 0);
                              const caKg = caContribs.reduce((sum, c) => sum + c.tong_kg_cua_ca, 0);
                              const caLock = lockedShiftKeys.get(`${date}|${ca}`);
                              const isCaLocked = !!caLock;
                              const caCheckboxDisabled = isCaLocked && !isAdminUser;

                              return (
                                <div key={ca}>
                                  <div className="mb-2 flex flex-wrap items-center gap-2">
                                    <span className="rounded-lg bg-mod-50 px-2.5 py-1 text-sm font-extrabold text-mod-800">
                                      Ca {ca}
                                    </span>
                                    <span className="text-xs font-bold text-slate-500">
                                      {caBanh.toLocaleString("vi-VN")} bành · {fmtKg(caKg)}
                                    </span>
                                    {isCaLocked && (
                                      <span
                                        className="flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700"
                                        title={`Đã phê duyệt bởi ${caLock.lockedByName} · ${new Date(caLock.lockedAt).toLocaleString("vi-VN")}`}
                                      >
                                        <ShieldCheck size={10} /> Đã phê duyệt
                                      </span>
                                    )}
                                  </div>
                                  <table className="enterprise-table dense min-w-[800px] rounded-lg border border-slate-200 bg-white">
                                    <thead>
                                      <tr>
                                        {deleteMode === date && <th className="w-10" />}
                                        <th>Mã lô</th>
                                        <th>Ngăn</th>
                                        <th>Loại</th>
                                        <th>Bọc</th>
                                        <th className="text-right">SL thực tế ca này</th>
                                        <th>Kiện (A/B/C/D) thời điểm</th>
                                        <th>Trạng thái</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {groupContributionsForDisplay(caContribs, (c) => {
                                        const contributionNgan = c.ngan_id ? nganMetaById.get(c.ngan_id) : null;
                                        const main =
                                          contributionNgan?.ma_ngan ||
                                          contributionNgan?.ten_ngan ||
                                          c.ngans?.ma_ngan ||
                                          c.ngans?.ten_ngan ||
                                          "-";
                                        const sub =
                                          contributionNgan?.ma_ngan && contributionNgan?.ten_ngan
                                            ? contributionNgan.ten_ngan
                                            : contributionNgan?.ma_ngan
                                              ? null
                                              : contributionNgan?.ten_ngan || c.ngans?.ten_ngan || null;
                                        return { main, sub };
                                      }).map((g) => {
                                        const allSelected =
                                          g.uids.length > 0 && g.uids.every((id) => selectedDeleteIds.has(id));
                                        return (
                                          <tr
                                            key={g.key}
                                            className={deleteMode === date && allSelected ? "bg-red-50" : undefined}
                                          >
                                            {deleteMode === date && (
                                              <td>
                                                <input
                                                  type="checkbox"
                                                  checked={allSelected}
                                                  disabled={caCheckboxDisabled}
                                                  title={
                                                    caCheckboxDisabled
                                                      ? "Ca này đã được phê duyệt — chỉ admin xóa được"
                                                      : undefined
                                                  }
                                                  onChange={() =>
                                                    setSelectedDeleteIds((prev) => {
                                                      const next = new Set(prev);
                                                      g.uids.forEach((id) => {
                                                        if (allSelected) next.delete(id);
                                                        else next.add(id);
                                                      });
                                                      return next;
                                                    })
                                                  }
                                                  className="h-4 w-4 rounded accent-red-500 disabled:cursor-not-allowed disabled:opacity-30"
                                                />
                                              </td>
                                            )}
                                            <td className="font-bold text-slate-800">
                                              <Link
                                                href={`/dashboard/product/lot/${g.lotId}`}
                                                onClick={(e) => e.stopPropagation()}
                                                className="text-mod-800 hover:underline"
                                                title={`Xem chi tiết lô ${g.maLo}`}
                                              >
                                                {g.maLo}
                                              </Link>
                                              {g.ghiChuQuetList.length > 0 && (
                                                <div
                                                  className="mt-0.5 max-w-[200px] truncate text-[11px] font-medium text-amber-700"
                                                  title={`Ghi chú: ${g.ghiChuQuetList.join("; ")}`}
                                                >
                                                  {g.ghiChuQuetList.join("; ")}
                                                </div>
                                              )}
                                            </td>
                                            <td className="text-xs">
                                              {g.nganList.map((n, idx) => (
                                                <div key={`${n.main}-${idx}`}>
                                                  <div className="font-bold text-slate-700">{n.main}</div>
                                                  {n.sub ? <div className="text-slate-500">{n.sub}</div> : null}
                                                </div>
                                              ))}
                                            </td>
                                            <td>
                                              <span className="rounded-full bg-mod-50 px-2 py-0.5 text-[10px] font-bold text-mod-800">
                                                {g.loaiCsr}
                                              </span>
                                            </td>
                                            <td className="max-w-[160px] truncate text-xs text-slate-500" title={g.boc || ""}>
                                              {g.boc || "-"}
                                            </td>
                                            <td className="text-right font-extrabold tabular-nums text-slate-800">
                                              +{g.tongBanhCuaCa}{" "}
                                              <span className="text-xs font-normal text-slate-500">
                                                ({fmtKg(g.tongKgCuaCa)})
                                              </span>
                                            </td>
                                            <td className="text-xs text-slate-500 tabular-nums">
                                              {g.dispA} / {g.dispB} / {g.dispC} / {g.dispD}
                                            </td>
                                            <td>
                                              <StatusBadge domain="lot" status={normalizeLotStatus(g.trangThai)} size="xs" />
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              );
                            })}
                          </div>
                        </DateGroupRow>
                      );
                    })}
                  </tbody>
                </table>
              </ResponsiveTableWrapper>
            </>
          );
        })()}
      </div>

      {pdfReportDate && (
        <ModalShell
          title={`${pdfReportKind === "shift" ? "Phiếu báo thành phẩm" : "Báo cáo ngày (lô + sản xuất)"} — ${new Date(pdfReportDate).toLocaleDateString("vi-VN")}`}
          onClose={() => {
            setPdfReportDate(null);
            setPdfShiftPreview(null);
            setPdfDailyPreview(null);
            setPdfReportDraft(null);
            setPdfReportError(null);
            setPdfLineChoice(null);
          }}
          maxWidth="sm"
        >
          {pdfReportLoading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-500">
              <Loader2 size={18} className="animate-spin" /> Đang tổng hợp phiếu...
            </div>
          ) : pdfReportError ? (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-600">
              {pdfReportError}
            </div>
          ) : pdfLineChoice ? (
            <div className="space-y-3">
              <p className="text-sm text-slate-600">Ngày này có thành phẩm cả 2 dây chuyền — mỗi dây chuyền một phiếu F09 riêng:</p>
              <div className="grid grid-cols-2 gap-2">
                {pdfLineChoice.map((dc) => (
                  <button
                    key={dc}
                    type="button"
                    onClick={() => pdfReportDate && void openReportPdfModal(pdfReportDate, "shift", dc)}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm font-bold text-slate-700 hover:border-brand-300 hover:bg-brand-50"
                  >
                    <FileDown size={16} /> F09 {dc}
                  </button>
                ))}
              </div>
            </div>
          ) : pdfShiftPreview ? (
            <ShiftReportPreviewBar {...pdfShiftPreview} />
          ) : pdfDailyPreview ? (
            <DailyReportPreviewBar {...pdfDailyPreview} />
          ) : pdfReportDraft ? (
            <DailyReportInputForm
              data={pdfReportDraft.daily}
              submitting={pdfReportBuilding}
              notice={pdfReportDraft.notice}
              onSubmit={(inputs) => void handlePdfReportInputsSubmit(inputs)}
            />
          ) : null}
        </ModalShell>
      )}

      {editModal && (
        <ModalShell
          title={
            <div>
              <h2 className="text-lg font-extrabold text-slate-800">
                Sửa transaction thành phẩm
              </h2>
              <p className="text-sm text-slate-500 mt-0.5 font-normal">
                Dòng đang sửa: <span className="font-bold text-slate-700">{editForm.ma_lo}</span>
                {editTransactionId ? ` · TX ${editTransactionId.slice(0, 8)}` : ""}
              </p>
            </div>
          }
          onClose={() => {
            setEditModal(false);
            setEditTransactionId(null);
            setEditContext(null);
            setEditLyDo("");
            setEditReasonOpen(false);
          }}
          maxWidth="6xl"
          zIndexClassName="z-[60]"
          footer={
            editReasonOpen ? (
              <ReasonConfirmBanner
                value={editLyDo}
                onChange={setEditLyDo}
                onConfirm={() => void handleEditSave()}
                onBack={() => setEditReasonOpen(false)}
                saving={saving}
              />
            ) : (
              <>
                <button
                  onClick={() => {
                    setEditModal(false);
                    setEditTransactionId(null);
                    setEditContext(null);
                    setEditLyDo("");
                    setEditReasonOpen(false);
                  }}
                  className="px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-all"
                >
                  Hủy
                </button>
                <button
                  onClick={() => setEditReasonOpen(true)}
                  disabled={saving}
                  className="px-6 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-xl shadow-md transition-all disabled:opacity-50"
                >
                  Lưu thay đổi
                </button>
              </>
            )
          }
        >
            <div className="space-y-6">
              <div className="bg-amber-50 border border-amber-200 p-3 rounded-xl flex items-start gap-2">
                <AlertTriangle
                  size={16}
                  className="text-amber-600 mt-0.5 shrink-0"
                />
                <p className="text-xs text-amber-700">
                  <strong>Lưu ý:</strong> Chỉ admin sửa được giao dịch đã gửi. Không đổi mã lô,
                  loại CSR, loại bành, thảm. Đổi ngăn/bọc sẽ tự đồng bộ kế hoạch dự đoán, nháp và
                  trạng thái ngăn; mọi lần sửa được ghi nhật ký kèm lý do.
                </p>
              </div>
              {saveError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
                  {saveError}
                </div>
              )}
              <div className="grid gap-6 xl:grid-cols-[1.05fr_0.95fr]">
                <div className="space-y-4">
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                    <div className="flex items-center justify-between gap-3 mb-4">
                      <div>
                        <div className="text-xs font-extrabold uppercase tracking-[0.18em] text-slate-500">
                          Nhận diện lô
                        </div>
                        <div className="text-lg font-extrabold text-slate-800 mt-1">
                          {editForm.ma_lo}
                        </div>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-right">
                        <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-400">
                          Ngày nhập
                        </div>
                        <div className="text-sm font-bold text-slate-700">
                          {new Date(editForm.ngay_sx).toLocaleDateString("vi-VN")}
                        </div>
                      </div>
                    </div>

                    <div className="grid gap-3 md:grid-cols-2">
                      <div>
                        <label className="text-xs font-bold text-slate-600 block mb-1.5">
                          Ngày nhập *
                        </label>
                        <input
                          type="date"
                          max={getFactoryTodayISO()}
                          value={editForm.ngay_sx}
                          onChange={(e) => updateEditForm({ ngay_sx: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500 bg-white"
                        />
                      </div>
                      <div>
                        <label className="text-xs font-bold text-slate-600 block mb-1.5">
                          Loại bành
                        </label>
                        <input
                          readOnly
                          value={`${editForm.loai_banh} kg/bành`}
                          className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm bg-slate-100 text-slate-500"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200 bg-white p-4">
                    <div className="text-xs font-extrabold uppercase tracking-[0.18em] text-slate-500 mb-3">
                      Giao dịch đang sửa
                    </div>

                    <div className="space-y-4">
                      <div>
                        <label className="text-xs font-bold text-slate-600 block mb-2">
                          Dây chuyền
                        </label>
                        <input readOnly value={editForm.day_chuyen} className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm bg-slate-100 text-slate-500" />
                      </div>

                      <div>
                        <label className="text-xs font-bold text-slate-600 block mb-2">
                          Ca sản xuất *
                        </label>
                        <div className="flex flex-wrap gap-2">
                          {CA_OPTS.map((c) => (
                            <button
                              key={c}
                              onClick={() => updateEditForm({ ca: c })}
                              className={`min-w-14 rounded-xl border px-4 py-2 text-sm font-extrabold transition-all ${
                                editForm.ca === c
                                  ? "border-blue-500 bg-blue-50 text-blue-700 shadow-sm"
                                  : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-white"
                              }`}
                            >
                              Ca {c}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid gap-3 md:grid-cols-2">
                        <div>
                          <label className="text-xs font-bold text-slate-600 block mb-1.5">
                            Loại CSR
                          </label>
                          <input readOnly value={editForm.loai_csr} className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm bg-slate-100 text-slate-500" />
                        </div>
                        <div>
                          <label className="text-xs font-bold text-slate-600 block mb-1.5">
                            Thảm
                          </label>
                          <input readOnly value={editForm.tham} className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm bg-slate-100 text-slate-500" />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200 bg-white p-4">
                    <div className="flex items-start justify-between gap-3 mb-3">
                      <div>
                        <div className="text-xs font-extrabold uppercase tracking-[0.18em] text-slate-500">
                          Ngăn của transaction
                        </div>
                        <div className="text-sm text-slate-500 mt-1">
                          Mỗi dòng sửa là một transaction độc lập, nên ngăn được đổi trực tiếp tại đây.
                        </div>
                      </div>
                      {editProjectedNganMeta && (
                        <div
                          className={`rounded-xl px-3 py-2 text-right ${
                            isProjectedPctBlocked(editProjectedNganMeta.projectedPct)
                              ? "bg-red-50 text-red-700"
                              : isReadyForProducedMark(editProjectedNganMeta.projectedPct)
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-blue-50 text-blue-700"
                          }`}
                        >
                          <div className="text-[11px] font-extrabold uppercase tracking-[0.16em]">
                            Tỷ lệ sau lưu
                          </div>
                          <div className="text-base font-extrabold">
                            {editProjectedNganMeta.projectedPct.toFixed(1)}%
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="grid gap-3 md:grid-cols-[1.25fr_0.75fr]">
                      <div>
                        <label className="text-xs font-bold text-slate-600 block mb-1.5">
                          Chọn {storageUnitLabel(editForm.day_chuyen, true)} *
                        </label>
                        <select
                          value={editForm.ngan_id}
                          onChange={(e) => updateEditForm({ ngan_id: e.target.value })}
                          className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500 bg-white"
                        >
                          <option value="">-- Chọn {storageUnitLabel(editForm.day_chuyen, true)} --</option>
                          {editProductNganOptions.map((n) => (
                            <option key={n.id} value={n.id}>
                              {(n.ma_ngan || n.ten_ngan) +
                                ` · ${n.trang_thai} · cần ${fmtKg(Math.max((n.tong_kho || 0) - (nganKgMap[n.id] || 0), 0))}`}
                            </option>
                          ))}
                        </select>
                        {editCurrentNgan &&
                          !isProductSelectableStorageStatus(editCurrentNgan.trang_thai) && (
                            <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                              Ngăn hiện tại đang ở trạng thái <strong>{editCurrentNgan.trang_thai}</strong>,
                              được giữ lại trong danh sách để bạn thấy đúng transaction đang sửa.
                            </div>
                          )}
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                        <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-slate-500">
                          Thông tin nhanh
                        </div>
                        <div className="mt-2 text-sm font-bold text-slate-700">
                          {editCurrentNgan?.ma_ngan || editCurrentNgan?.ten_ngan || "Chưa chọn ngăn"}
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          {editCurrentNgan?.ten_ngan && editCurrentNgan?.ma_ngan
                            ? editCurrentNgan.ten_ngan
                            : editCurrentNgan?.ma_ngan || editCurrentNgan?.ten_ngan || "Ngăn sẽ quyết định tỷ lệ lấp đầy của dòng này."}
                        </div>
                        {editProjectedNganMeta && (
                          <div className="mt-3 space-y-1 text-xs text-slate-600">
                            <div>
                              Đã/đang ghi nhận: <strong>{fmtKg(editProjectedNganMeta.projectedKg)}</strong>
                            </div>
                            <div>
                              Còn lại sau lưu: <strong>{fmtKg(editProjectedNganMeta.remainingKg)}</strong>
                            </div>
                            <div>
                              Trạng thái nền: <strong>{editProjectedNganMeta.ngan.trang_thai}</strong>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="rounded-2xl border border-slate-200 bg-white p-4">
                    <div className="text-xs font-extrabold uppercase tracking-[0.18em] text-slate-500 mb-3">
                      Đóng gói
                    </div>

                    <div className="space-y-4">
                      <div>
                        <label className="text-xs font-bold text-slate-600 block mb-2">
                          Loại bọc
                        </label>
                        <div className="flex flex-wrap gap-2">
                          {editBocOptions.map((b) => (
                            <button
                              key={b}
                              onClick={() => updateEditForm({ boc: b })}
                              className={`rounded-xl border px-3 py-2 text-sm font-bold transition-all ${
                                editForm.boc === b
                                  ? "border-amber-400 bg-amber-50 text-amber-700 shadow-sm"
                                  : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-white"
                              }`}
                            >
                              {b}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-3 mb-2">
                          <label className="text-xs font-bold text-slate-600">
                            Pallet
                          </label>
                          <span className="text-xs text-slate-400">
                            Chọn nhiều giá trị nếu transaction đang dùng nhiều pallet
                          </span>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {mergeWithLegacy(PALLET_OPTS, editForm.pallet).map((p) => {
                            const checked = editForm.pallet.includes(p);
                            return (
                              <button
                                key={p}
                                onClick={() =>
                                  updateEditForm({
                                    pallet: checked
                                      ? editForm.pallet.filter((x) => x !== p)
                                      : [...editForm.pallet, p],
                                  })
                                }
                                className={`rounded-xl border px-3 py-2 text-sm font-bold text-left transition-all ${
                                  checked
                                    ? "border-violet-500 bg-violet-50 text-violet-700 shadow-sm"
                                    : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-white"
                                }`}
                              >
                                {p}
                              </button>
                            );
                          })}
                        </div>
                        {editForm.pallet.length > 0 && (
                          <div className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
                            Đang chọn: <strong>{editForm.pallet.join(" · ")}</strong>
                          </div>
                        )}
                        {palletNeedsNap(packaging, palletComps, editForm.pallet) && (
                          <div className="mt-3">
                            <NapKienPicker
                              components={palletComps}
                              value={editForm.nap}
                              onChange={(nap) => setEditForm((prev) => ({ ...prev, nap }))}
                              enabledKiens={NAP_KIENS.filter(
                                (k) =>
                                  ({ a: editForm.kien_a, b: editForm.kien_b, c: editForm.kien_c, d: editForm.kien_d })[k] > 0,
                              )}
                              hint="Chỉ kiện có bành trong giao dịch này. Thường 4 kiện DPH có 2 nắp."
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {(() => {
                    const cfg2 = getLoaiBanhConfig(
                      editForm.loai_csr,
                      editForm.loai_banh,
                    );
                    const otherTotals = getEditContextOtherTotals(editContext);
                    const maxByKien = EDIT_KIEN_KEYS.map((key) =>
                      getEditFieldMax(key, editForm, cfg2, editContext),
                    );
                    const lotTongSauLuu =
                      editForm.tong_banh + otherTotals.other_banh;
                    const remainingLotBanh = Math.max(
                      0,
                      cfg2.lo_tron - otherTotals.other_banh,
                    );
                    return (
                      <div className="rounded-2xl border border-slate-200 bg-white p-4">
                        <div className="flex items-center justify-between gap-3 mb-3">
                          <div>
                            <div className="text-xs font-extrabold uppercase tracking-[0.18em] text-slate-500">
                              Sản lượng transaction
                            </div>
                            <div className="text-sm text-slate-500 mt-1">
                              Mỗi phần dở dang được quản lý độc lập theo transaction.
                            </div>
                          </div>
                          <span className="text-[11px] px-3 py-1 bg-blue-50 text-blue-700 rounded-full font-bold">
                            Lô tròn {cfg2.lo_tron} bành
                          </span>
                        </div>

                        {editContext && (
                          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-800">
                            Ca trước đã có {editContext.before_banh} bành, ca sau đang giữ {editContext.after_banh} bành.
                            Phần này được sửa riêng, miễn tổng sau lưu không vượt tổng kiện và không vượt {remainingLotBanh} bành còn trống của lô.
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          {EDIT_KIEN_KEYS.map((k, i) => {
                            const val = editForm[k];
                            const maxK = maxByKien[i];
                            const isLocked = maxK === 0 || val >= maxK;
                            return (
                              <div key={k} className="relative">
                                <span
                                  className={`absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold ${
                                    isLocked ? "text-emerald-500" : "text-slate-400"
                                  }`}
                                >
                                  {EDIT_KIEN_LABELS[i]}
                                </span>
                                <input
                                  type="number"
                                  value={val}
                                  min={0}
                                  max={maxK}
                                  onChange={(e) =>
                                    updateEditForm({
                                      [k]: +e.target.value,
                                    } as Partial<EditForm>)
                                  }
                                  className={`w-full pl-7 pr-8 py-3 border rounded-xl text-sm outline-none transition-colors ${
                                    isLocked
                                      ? "border-emerald-300 bg-emerald-50 text-emerald-700 font-bold"
                                      : val > 0
                                        ? "border-amber-300 bg-amber-50 text-amber-700 font-semibold focus:border-amber-500"
                                        : "border-slate-300 bg-slate-50 focus:border-emerald-500"
                                  }`}
                                />
                                {isLocked && (
                                  <Lock
                                    size={14}
                                    className="absolute right-3 top-1/2 -translate-y-1/2 text-emerald-500"
                                  />
                                )}
                              </div>
                            );
                          })}
                        </div>

                        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                          <div className="rounded-xl bg-slate-50 px-3 py-3">
                            <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-slate-400">
                              Ca này
                            </div>
                            <div className="mt-1 text-lg font-extrabold text-slate-800">
                              {editForm.tong_banh} bành
                            </div>
                          </div>
                          <div className="rounded-xl bg-slate-50 px-3 py-3">
                            <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-slate-400">
                              Kg ca này
                            </div>
                            <div className="mt-1 text-lg font-extrabold text-slate-800">
                              {fmtKg(editForm.tong_kg)}
                            </div>
                          </div>
                          <div className="rounded-xl bg-slate-50 px-3 py-3">
                            <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-slate-400">
                              Toàn lô sau lưu
                            </div>
                            <div className="mt-1 text-lg font-extrabold text-slate-800">
                              {lotTongSauLuu} bành
                            </div>
                          </div>
                          <div className="rounded-xl bg-slate-50 px-3 py-3">
                            <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-slate-400">
                              Trạng thái lô
                            </div>
                            <div
                              className={`mt-1 text-lg font-extrabold ${
                                normalizeLotStatus(editForm.trang_thai) === "Hoàn thành"
                                  ? "text-emerald-600"
                                  : "text-amber-600"
                              }`}
                            >
                              {normalizeLotStatus(editForm.trang_thai)}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>

            </div>
        </ModalShell>
      )}

      {editDateModal &&
        (() => {
          const dateLots = contributions.filter(
            (c) => c.ngay_sx === editDateModal,
          );
          const grouped: Record<string, typeof dateLots> = {};
          dateLots.forEach((c) => {
            const k = c.ca || "?";
            if (!grouped[k]) grouped[k] = [];
            grouped[k].push(c);
          });
          return (
            <ModalShell
              title={
                <div>
                  <h3 className="font-extrabold text-slate-800">
                    Sửa ngày{" "}
                    {new Date(editDateModal).toLocaleDateString("vi-VN")}
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5 font-normal">
                    Sửa thông tin chung của phiếu. Mỗi dòng bên dưới vẫn giữ
                    ngăn riêng theo từng giao dịch.
                  </p>
                </div>
              }
              onClose={() => {
                setEditDateModal(null);
                setDateEditHeader(null);
                setDateEditLyDo("");
                setDateReasonOpen(false);
              }}
              maxWidth="2xl"
              bodyClassName="p-0"
            >
                <div>
                  {dateEditHeader && (
                    <div className="p-6 border-b border-slate-100 space-y-4 bg-slate-50">
                      <div className="flex items-start justify-between gap-3">
                        <div className="grid flex-1 grid-cols-2 gap-3">
                          <div>
                            <label className="text-xs font-bold text-slate-600 block mb-1.5">
                              Ngày sản xuất
                            </label>
                            <input
                              type="date"
                              max={getFactoryTodayISO()}
                              value={dateEditHeader.ngay_sx}
                              onChange={(e) =>
                                setDateEditHeader((prev) =>
                                  prev ? { ...prev, ngay_sx: e.target.value } : prev,
                                )
                              }
                              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                            />
                          </div>
                          <div>
                            <div className="rounded-xl border border-dashed border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-500">
                              Header ngày không đổi ngăn nữa. Nếu cần chuyển
                              ngăn, hãy sửa trực tiếp từng dòng giao dịch bên
                              dưới.
                            </div>
                          </div>
                        </div>
                        <button
                          onClick={() => setDateReasonOpen(true)}
                          disabled={saving || dateReasonOpen}
                          className="shrink-0 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-xl disabled:opacity-50"
                        >
                          Lưu thay đổi
                        </button>
                      </div>
                      {dateReasonOpen && (
                        <ReasonConfirmBanner
                          value={dateEditLyDo}
                          onChange={setDateEditLyDo}
                          onConfirm={() => void handleDateHeaderSave()}
                          onBack={() => setDateReasonOpen(false)}
                          saving={saving}
                        />
                      )}
                      <div className="grid grid-cols-2 gap-3">
                        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-500">
                          Hậu tố / năm (mã lô) không sửa ở đây — mã lô là khóa QR của nhãn đã in.
                        </div>
                        <div>
                          <label className="text-xs font-bold text-slate-600 block mb-1.5">
                            Số chỉ thị
                          </label>
                          <input
                            value={dateEditHeader.chi_thi}
                            onChange={(e) =>
                              setDateEditHeader((prev) =>
                                prev ? { ...prev, chi_thi: e.target.value } : prev,
                              )
                            }
                            className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="text-xs font-bold text-slate-600 block mb-1.5">
                          Mã nguồn gốc <span className="text-slate-400 font-normal">(VD: T, Tr...)</span>
                        </label>
                        <RequiredNoteSelect
                          factoryId={factoryId}
                          value={dateEditHeader.ghi_chu}
                          onChange={(v) =>
                            setDateEditHeader((prev) =>
                              prev ? { ...prev, ghi_chu: v } : prev,
                            )
                          }
                          className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                          onError={setSaveError}
                        />
                      </div>
                      <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
                        <div>
                          <div className="text-xs font-extrabold uppercase tracking-[0.16em] text-slate-500">
                            Ảnh phiếu
                          </div>
                          <div className="mt-1 text-xs text-slate-500">
                            Cập nhật tối đa 2 ảnh. OCR chạy nền khi khả dụng và sẽ không chặn việc lưu ảnh.
                          </div>
                        </div>
                        <div className="mt-3 rounded-2xl border border-slate-200 bg-white p-3">
                          <InventoryImageUploadGroup
                            factoryId={factoryId}
                            bucket="product-files"
                            documentType="lots"
                            label="Hình ảnh (tối đa 2)"
                            values={[dateEditHeader.image_url_1, dateEditHeader.image_url_2]}
                            helperText={
                              imageCodeLoadingSlots.size > 0
                                ? "Đang OCR nền cho ảnh vừa cập nhật..."
                                : "Xóa thumbnail cần thay rồi chọn lại ảnh mới."
                            }
                            onChange={applyDateEditImageUrls}
                            onUploadComplete={(payloads) => void handleDateEditImagesUploadComplete(payloads)}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                  {Object.keys(grouped)
                    .sort()
                    .map((ca) => (
                      <div key={ca}>
                        <div className="px-6 py-2 bg-slate-50 border-b border-slate-100 flex items-center gap-2">
                          <span className="px-2 py-0.5 bg-blue-100 text-blue-700 text-xs font-extrabold rounded-lg">
                            Ca {ca}
                          </span>
                          <span className="text-xs text-slate-500">
                            {grouped[ca].reduce(
                              (s, c) => s + c.tong_banh_cua_ca,
                              0,
                            )}{" "}
                            bành
                          </span>
                        </div>
                        {grouped[ca].map((c) => {
                          const lot = lots.find((l) => l.id === c.id);
                          const isExported =
                            normalizeLotStatus(c.trang_thai) === "Xuất hàng";
                          const canEdit = !isExported;
                          const contributionNgan = c.ngan_id
                            ? nganMetaById.get(c.ngan_id)
                            : null;
                          const contributionNganLabel =
                            contributionNgan?.ma_ngan ||
                            contributionNgan?.ten_ngan ||
                            c.ngans?.ma_ngan ||
                            c.ngans?.ten_ngan ||
                            "Chưa có ngăn";
                          const contributionNganDetail =
                            contributionNgan?.ma_ngan && contributionNgan?.ten_ngan
                              ? contributionNgan.ten_ngan
                              : contributionNgan?.ma_ngan
                                ? null
                                : contributionNgan?.ten_ngan || c.ngans?.ten_ngan || null;
                          const kienParts: string[] = [];
                          if (c.disp_a) kienParts.push(`A+${c.disp_a}`);
                          if (c.disp_b) kienParts.push(`B+${c.disp_b}`);
                          if (c.disp_c) kienParts.push(`C+${c.disp_c}`);
                          if (c.disp_d) kienParts.push(`D+${c.disp_d}`);
                          const kienText = kienParts.length > 0 ? kienParts.join(" ") : `+${c.tong_banh_cua_ca}`;

                          return (
                            <div
                              key={c.uid}
                              className="px-6 py-3 flex items-center justify-between border-b border-slate-100 hover:bg-slate-50 transition-colors"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <span className="font-bold text-slate-800 shrink-0">
                                  {c.ma_lo}
                                </span>
                                <span className="text-xs text-slate-500 font-medium shrink-0">
                                  {kienText} bành ·{" "}
                                  {fmtKg(c.tong_kg_cua_ca)}
                                </span>
                                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600 shrink-0">
                                  {contributionNganLabel}
                                </span>
                                {contributionNganDetail ? (
                                  <span className="text-xs text-slate-400 min-w-0 truncate">
                                    {contributionNganDetail}
                                  </span>
                                ) : null}
                                <StatusBadge domain="lot" status={normalizeLotStatus(c.trang_thai)} size="xs" />
                              </div>
                              {canEdit && lot ? (
                                <button
                                  onClick={() => {
                                    openEdit(lot, c.transaction_id);
                                  }}
                                  className="flex items-center gap-1 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold rounded-lg transition-colors shrink-0"
                                >
                                  <Edit2 size={12} /> Sửa lô
                                </button>
                              ) : isExported ? (
                                <Link
                                  href={`/dashboard/export?search=${encodeURIComponent(c.ma_lo)}`}
                                  className="flex items-center gap-1 px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-bold rounded-lg transition-colors shrink-0 border border-amber-200 shadow-sm"
                                  title={`Xem đơn xuất hàng của lô ${c.ma_lo}`}
                                >
                                  <FileOutput size={12} className="text-amber-600" />
                                  <span>Đơn xuất</span>
                                </Link>
                              ) : !lot ? (
                                // isExported đã hiện rõ qua badge trạng thái bên trái —
                                // không lặp lại "Đã xuất hàng" ở đây để tránh 2 nhãn chồng nhau.
                                <span className="text-xs text-slate-400 shrink-0">
                                  Không thể sửa
                                </span>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    ))}
                  {dateLots.length === 0 && (
                    <div className="p-8 text-center text-slate-400 text-sm">
                      Không có lô nào
                    </div>
                  )}
                </div>
        </ModalShell>
          );
        })()}

      {delConfirm && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl p-6 max-w-sm w-full">
            <h3 className="font-extrabold text-slate-800 mb-2">
              Xác nhận xóa?
            </h3>
            {lotsBlockedByKn.length > 0 && (
              <div className="mb-3 p-3 bg-amber-50 border border-amber-200 rounded-xl">
                <p className="text-xs font-bold text-amber-700">
                  {lotsBlockedByKn.length} lô đã có phiếu KN - sẽ không được
                  xóa:
                </p>
                <p className="text-xs text-amber-600 mt-1 break-all">
                  {lotsBlockedByKn
                    .map((id) => lots.find((l) => l.id === id)?.ma_lo)
                    .filter(Boolean)
                    .join(", ")}
                </p>
              </div>
            )}
            <p className="text-sm text-slate-500 mb-5">
              {delConfirm === "bulk"
                ? blockedSelectedCount === selectedDeleteIds.size
                  ? "Tất cả dòng đã chọn đều có phiếu KN, không thể xóa."
                  : blockedSelectedCount > 0
                    ? `${selectedDeleteIds.size - blockedSelectedCount} dòng chưa có KN sẽ bị xóa vĩnh viễn.`
                    : `${selectedDeleteIds.size} dòng đã chọn sẽ bị xóa vĩnh viễn.`
                : "Dòng này sẽ bị xóa vĩnh viễn."}{" "}
              {(delConfirm !== "bulk" ||
                blockedSelectedCount < selectedDeleteIds.size) &&
                "Ngăn lưu liên quan sẽ được cập nhật trạng thái tự động."}
            </p>
            <div className="flex gap-3">
              {delConfirm === "bulk" &&
              blockedSelectedCount === selectedDeleteIds.size ? (
                <button
                  onClick={() => {
                    setDelConfirm(null);
                    setLotsBlockedByKn([]);
                  }}
                  className="w-full py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
                >
                  Đóng
                </button>
              ) : (
                <>
                  <button
                    onClick={() => setDelConfirm(null)}
                    className="flex-1 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
                  >
                    Hủy
                  </button>
                  <button
                    onClick={() =>
                      delConfirm === "bulk"
                        ? handleBulkDelete()
                        : handleDelete(delConfirm)
                    }
                    className="flex-1 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-bold rounded-xl shadow-md"
                  >
                    Xóa
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          OVERLAY: Sang kiện / Thay bọc
          ============================================================ */}
      {skOpen && (() => {
        const newBocOpts = skNewBocOptions;

        const totalConvertBanh = skPending.reduce(
          (s, p) => s + p.kien_a + p.kien_b + p.kien_c + p.kien_d,
          0,
        );
        // Lô chỉ đổi một số kiện → sau khi đổi, lô có kiện khác bọc/pallet (được phép sau sản xuất).
        const hasPartial = skPending.some(
          (p) => !!p.avail && SK_KIEN_KEYS.some((k) => p.avail![k].produced > 0 && p[`kien_${k}`] === 0),
        );

        const canConfirm =
          skPending.length > 0 &&
          skPending.every((p) => !!p.avail && SK_KIEN_KEYS.some((k) => p[`kien_${k}`] > 0)) &&
          skSourceReady &&
          (skTab === "thay_boc" ? skToBocValid : skToPallet.length > 0 && skPalletDupLots.length === 0);

        return (
          <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex justify-end">
            <div className="w-full max-w-5xl bg-white flex flex-col shadow-2xl overflow-hidden relative">

              {/* Header */}
              <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 shrink-0">
                <div className="flex items-center gap-3">
                  <ArrowLeftRight size={18} className="text-violet-600" />
                  <h2 className="text-lg font-extrabold text-slate-800">Sang kiện / Thay bọc</h2>
                  {skPending.length > 0 && (
                    <span className="px-2 py-0.5 bg-violet-100 text-violet-700 text-xs font-bold rounded-full">
                      {skPending.length} lô đang xử lý
                    </span>
                  )}
                </div>
                <button
                  onClick={closeSk}
                  className="p-2 hover:bg-slate-100 rounded-xl transition-colors"
                >
                  <X size={18} className="text-slate-500" />
                </button>
              </div>

              {/* Body */}
              <div className="flex flex-1 overflow-hidden">

                {/* Panel trái */}
                <div className="flex flex-col border-r border-slate-200 overflow-hidden" style={{ width: "60%" }}>

                  {/* Filter bar */}
                  <div className="p-3 border-b border-slate-100 flex flex-wrap gap-2 items-center shrink-0">
                    <div className="relative">
                      <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        value={skSearch}
                        onChange={(e) => setSkSearch(e.target.value)}
                        placeholder="Tìm lô nhanh (vd 1679)"
                        className="w-40 text-sm border border-slate-200 rounded-lg pl-7 pr-2 py-1.5 outline-none focus:border-violet-400"
                      />
                    </div>
                    <select
                      value={skFilterDC}
                      onChange={(e) => setSkFilterDC(e.target.value)}
                      className="text-sm border border-slate-200 rounded-lg px-2 py-1.5 outline-none focus:border-violet-400"
                    >
                      <option value="">Tất cả dây chuyền</option>
                      <option value={DAY_CHUYEN_TAP}>{DAY_CHUYEN_TAP}</option>
                      <option value={DAY_CHUYEN_NUOC}>{DAY_CHUYEN_NUOC}</option>
                    </select>
                    <select
                      value={skFilterLoai}
                      onChange={(e) => setSkFilterLoai(e.target.value)}
                      className="text-sm border border-slate-200 rounded-lg px-2 py-1.5 outline-none focus:border-violet-400"
                    >
                      <option value="">Tất cả chủng loại</option>
                      {skLoaiOptions.map((l) => <option key={l}>{l}</option>)}
                    </select>
                    <select
                      value={skFilterBoc}
                      onChange={(e) => changeSkSourceBoc(e.target.value)}
                      className={`text-sm border rounded-lg px-2 py-1.5 outline-none focus:border-violet-400 ${
                        skTab === "thay_boc" && !skFilterBoc ? "border-amber-400 bg-amber-50" : "border-slate-200"
                      }`}
                    >
                      <option value="">Bọc hiện tại</option>
                      {skBocOptions.map((b) => <option key={b}>{b}</option>)}
                    </select>
                    <select
                      value={skFilterPallet}
                      onChange={(e) => changeSkSourcePallet(e.target.value)}
                      className={`text-sm border rounded-lg px-2 py-1.5 outline-none focus:border-violet-400 ${
                        skTab === "sang_kien" && !skFilterPallet ? "border-amber-400 bg-amber-50" : "border-slate-200"
                      }`}
                    >
                      <option value="">Pallet hiện tại</option>
                      {skPalletOptions.map((p) => <option key={p}>{p}</option>)}
                    </select>
                    {(skFilterDC || skFilterLoai || skFilterBoc || skFilterPallet || skSearch) && (
                      <button
                        onClick={() => {
                          setSkFilterDC(""); setSkFilterLoai(""); setSkFilterBoc(""); setSkFilterPallet(""); setSkSearch("");
                          setSkPending([]); setSkConfirm(false);
                        }}
                        className="flex items-center gap-1 text-xs text-slate-400 hover:text-red-500"
                      >
                        <X size={12} /> Xóa lọc
                      </button>
                    )}
                    <span className="ml-auto text-xs text-slate-400 font-bold">
                      {skEligibleLots.length} lô
                    </span>
                  </div>

                  {/* Lot list */}
                  <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
                    {skInfoLoading && !skKienInfo ? (
                      <div className="py-12 text-center text-slate-400">
                        <Loader2 size={24} className="mx-auto mb-2 animate-spin" />
                        <p className="text-sm">Đang tải số liệu bọc/pallet theo kiện...</p>
                      </div>
                    ) : !skSourceReady ? (
                      <div className="py-12 text-center text-amber-600">
                        <Package size={32} className="mx-auto mb-2 opacity-40" />
                        <p className="text-sm font-bold">
                          {skTab === "thay_boc"
                            ? "Chọn \"Bọc hiện tại\" (bọc nguồn) trước khi thêm lô"
                            : "Chọn \"Pallet hiện tại\" (pallet nguồn) trước khi thêm lô"}
                        </p>
                        <p className="mt-1 text-xs text-slate-400">Lọc theo từng kiện — lô hiện ra nếu có kiện còn bành chưa xuất mang đúng nguồn.</p>
                      </div>
                    ) : skEligibleLots.length === 0 ? (
                      <div className="py-12 text-center text-slate-400">
                        <Package size={32} className="mx-auto mb-2 opacity-30" />
                        <p className="text-sm">Không có lô phù hợp với bộ lọc</p>
                      </div>
                    ) : (
                      skEligibleLots.map((lot) => {
                        const isDone = skDone.has(lot.id);
                        return (
                          <button
                            key={lot.id}
                            onClick={() => void skAddLot(lot)}
                            className={`w-full text-left p-3 rounded-xl border transition-all ${
                              isDone
                                ? "border-violet-200 bg-violet-50 cursor-default"
                                : "border-slate-200 bg-white hover:border-violet-400 hover:bg-violet-50 cursor-pointer"
                            }`}
                          >
                            <div className="flex items-center gap-2 mb-1">
                              <span className="font-extrabold text-slate-800 text-sm">
                                {lot.ma_lo}
                              </span>
                              <span className="px-1.5 py-0.5 bg-slate-100 text-slate-600 text-[10px] font-bold rounded">
                                {lot.loai_csr}
                              </span>
                              <span className="text-xs text-slate-500">
                                {lot.loai_banh}kg · {lot.tong_banh} bành
                              </span>
                              {isDone && (
                                <span className="ml-auto px-1.5 py-0.5 bg-violet-100 text-violet-600 text-[10px] font-bold rounded">
                                  Đã chuyển
                                </span>
                              )}
                              {!isDone && (
                                <MoveRight size={14} className="ml-auto text-violet-400 shrink-0" />
                              )}
                            </div>
                            <div className="flex flex-wrap gap-x-3 text-[11px] text-slate-400">
                              <span>A={lot.kien_a} B={lot.kien_b} C={lot.kien_c} D={lot.kien_d}</span>
                              {lot.boc && <span className="truncate max-w-[160px]">{lot.boc}</span>}
                              {lot.pallet?.length > 0 && <span>{lot.pallet.join(" · ")}</span>}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Panel phải */}
                <div className="flex flex-col overflow-hidden" style={{ width: "40%" }}>

                  {/* Tab selector */}
                  <div className="flex gap-1 px-5 pt-4 pb-3 border-b border-slate-100 shrink-0">
                    {(["sang_kien", "thay_boc"] as const).map((tab) => (
                      <button
                        key={tab}
                        onClick={() => changeSkTab(tab)}
                        className={`px-4 py-1.5 rounded-xl text-sm font-bold transition-all ${
                          skTab === tab
                            ? "bg-violet-600 text-white shadow-sm"
                            : "text-slate-500 hover:bg-slate-100"
                        }`}
                      >
                        {tab === "sang_kien" ? "Sang kiện" : "Thay bọc"}
                      </button>
                    ))}
                  </div>

                  {/* New boc/pallet selector */}
                  <div className="px-5 py-3 border-b border-slate-100 shrink-0">
                    {skTab === "thay_boc" ? (
                      <div>
                        <label className="text-xs font-bold text-slate-600 block mb-1.5">
                          Bọc mới
                        </label>
                        <select
                          value={skToBocValid ? skToBoc : ""}
                          onChange={(e) => setSkToBoc(e.target.value)}
                          className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-violet-500"
                        >
                          <option value="">— Chọn bọc mới —</option>
                          {newBocOpts.map((b) => <option key={b}>{b}</option>)}
                        </select>
                        {skFilterBoc && (
                          <p className="mt-1 text-[11px] text-slate-400">Đã loại bọc nguồn “{skFilterBoc}”.</p>
                        )}
                      </div>
                    ) : (
                      <div>
                        <label className="text-xs font-bold text-slate-600 block mb-1.5">
                          Pallet mới
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {PALLET_OPTS.map((p) => {
                            const checked = skToPallet.includes(p);
                            return (
                              <button
                                key={p}
                                onClick={() =>
                                  setSkToPallet(
                                    checked
                                      ? skToPallet.filter((x) => x !== p)
                                      : [...skToPallet, p],
                                  )
                                }
                                className={`px-3 py-1 rounded-lg text-xs font-bold border transition-all ${
                                  checked
                                    ? "border-violet-500 bg-violet-50 text-violet-700"
                                    : "border-slate-200 text-slate-500 hover:border-slate-300"
                                }`}
                              >
                                {checked ? "✓ " : ""}{p}
                              </button>
                            );
                          })}
                        </div>
                        {skPalletDupLots.length > 0 && (
                          <p className="mt-1.5 text-[11px] font-bold text-red-600">
                            Pallet mới trùng pallet hiện tại của lô {skPalletDupLots.join(", ")} — chọn pallet khác.
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Pending lot list */}
                  <div className="flex-1 overflow-y-auto p-4 space-y-3">
                    {skPending.length === 0 ? (
                      <div className="py-10 text-center text-slate-400">
                        <MoveRight size={28} className="mx-auto mb-2 opacity-30 rotate-180" />
                        <p className="text-sm">Nhấn lô bên trái để thêm vào</p>
                      </div>
                    ) : (
                      skPending.map((p) => {
                        const keptKiens = p.avail
                          ? SK_KIEN_KEYS.filter((k) => p.avail![k].produced > 0 && p[`kien_${k}`] === 0)
                          : [];
                        const convertBanh = p.kien_a + p.kien_b + p.kien_c + p.kien_d;
                        return (
                          <div
                            key={p.lot.id}
                            className="bg-white border border-violet-200 rounded-xl p-3 shadow-sm"
                          >
                            <div className="flex items-center justify-between mb-2">
                              <div className="flex items-center gap-2">
                                <span className="font-extrabold text-slate-800 text-sm">
                                  {p.lot.ma_lo}
                                </span>
                                <span className="text-[10px] text-slate-400">
                                  {p.lot.loai_csr} · {p.lot.loai_banh}kg
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  onClick={() => skSetAll(p.lot.id)}
                                  className="px-2 py-0.5 text-[10px] font-bold bg-violet-50 hover:bg-violet-100 text-violet-600 rounded border border-violet-200 transition-colors"
                                >
                                  Chọn hết
                                </button>
                                <button
                                  onClick={() => skRemoveLot(p.lot.id)}
                                  className="p-1 text-slate-300 hover:text-red-400 rounded transition-colors"
                                >
                                  <X size={13} />
                                </button>
                              </div>
                            </div>

                            {/* Chọn kiện — tròn kiện: đổi nguyên kiện, không nhập số bành */}
                            {!p.avail ? (
                              <div className="mb-2 rounded-lg bg-slate-50 px-2 py-2 text-center text-xs text-slate-400">
                                Đang tải số liệu kiện...
                              </div>
                            ) : (
                              <div className="grid grid-cols-4 gap-1.5 mb-2">
                                {SK_KIEN_KEYS.filter((k) => p.avail![k].produced > 0 && skKienInSource(p, k)).length === 0 && (
                                  <div className="col-span-4 rounded-lg bg-amber-50 px-2 py-2 text-center text-xs text-amber-700">
                                    Lô không có kiện mang {skTab === "thay_boc" ? `bọc “${skFilterBoc}”` : `pallet “${skFilterPallet}”`}.
                                  </div>
                                )}
                                {/* Chỉ hiện kiện đang mang đúng bọc/pallet nguồn — kiện khác giữ nguyên. */}
                                {SK_KIEN_KEYS.filter((k) => p.avail![k].produced > 0 && skKienInSource(p, k)).map((k) => {
                                  const a = p.avail![k];
                                  const selectable = skCanPick(p, k);
                                  const selected = p[`kien_${k}`] > 0;
                                  const note = a.produced <= 0 ? "Trống" : a.assigned > 0 ? `Đã xuất ${a.assigned}` : `${a.produced} bành`;
                                  return (
                                    <button
                                      key={k}
                                      type="button"
                                      disabled={!selectable}
                                      onClick={() => skToggleKien(p.lot.id, k)}
                                      title={!selectable && a.assigned > 0 ? "Kiện đã gán đơn xuất — không đổi được" : undefined}
                                      className={`rounded-lg border px-1.5 py-1.5 text-center transition-all ${
                                        !selectable
                                          ? "border-slate-100 bg-slate-50 text-slate-300 cursor-not-allowed"
                                          : selected
                                            ? "border-violet-500 bg-violet-50 text-violet-700"
                                            : "border-slate-200 bg-white text-slate-500 hover:border-violet-300"
                                      }`}
                                    >
                                      <span className="block text-sm font-extrabold">
                                        {selected ? "✓ " : ""}{k.toUpperCase()}
                                      </span>
                                      <span className="block text-[10px]">{note}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-violet-600 font-bold">
                                Đổi: {convertBanh} bành
                              </span>
                              {keptKiens.length > 0 && (
                                <span className="text-amber-600 font-bold">
                                  Giữ nguyên: kiện {keptKiens.map((k) => k.toUpperCase()).join(", ")}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-3 shrink-0">
                    <div className="flex items-center justify-between mb-2">
                      <div>
                        <h3 className="text-sm font-extrabold text-slate-700">Lịch sử sang kiện / thay bọc</h3>
                        <p className="text-[11px] text-slate-400">
                          Truy vết lô đã chuyển, phần tồn dư và người thực hiện.
                        </p>
                      </div>
                      <span className="text-[11px] font-bold text-slate-400">
                        {skHistory.length} bản ghi
                      </span>
                    </div>

                    <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
                      {skHistoryLoading ? (
                        <div className="rounded-xl border border-slate-200 bg-white px-3 py-4 text-center text-xs text-slate-400">
                          Đang tải lịch sử...
                        </div>
                      ) : skHistory.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-slate-200 bg-white px-3 py-4 text-center text-xs text-slate-400">
                          Chưa có lịch sử sang kiện / thay bọc.
                        </div>
                      ) : (
                        skHistory.map((row) => {
                          const firstLot = row.lots[0];
                          const actor = firstLot?.actor_name || firstLot?.actor_username || "Không rõ";
                          return (
                            <div key={row.id} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                              <div className="flex items-start justify-between gap-3">
                                <div>
                                  <div className="flex items-center gap-2">
                                    <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-700">
                                      {row.loai || "Chuyển lô"}
                                    </span>
                                    {row.chung_loai && (
                                      <span className="text-[10px] font-bold text-slate-400">{row.chung_loai}</span>
                                    )}
                                  </div>
                                  <p className="mt-1 text-[11px] text-slate-500">
                                    {actor} · {formatSkTimestamp(row.created_at || row.ngay)}
                                  </p>
                                </div>
                                <span className="text-[10px] font-bold text-slate-400">
                                  {row.lots.length} lô
                                </span>
                              </div>

                              {(row.to_boc || row.to_pallet) && (
                                <p className="mt-2 text-[11px] text-slate-500">
                                  {row.to_boc ? `Bọc: ${row.from_boc || "—"} → ${row.to_boc}` : ""}
                                  {row.to_boc && row.to_pallet ? " · " : ""}
                                  {row.to_pallet ? `Pallet: ${row.from_pallet || "—"} → ${row.to_pallet}` : ""}
                                </p>
                              )}

                              <div className="mt-2 space-y-2">
                                {row.lots.map((detail, index) => {
                                  const moved =
                                    detail.moved_breakdown ||
                                    (detail.converted
                                      ? createSkBreakdown(
                                          Number(detail.converted.a || 0),
                                          Number(detail.converted.b || 0),
                                          Number(detail.converted.c || 0),
                                          Number(detail.converted.d || 0),
                                          detail.moved_snapshot?.kien.tong_banh
                                            ? detail.moved_snapshot.kien.tong_kg / detail.moved_snapshot.kien.tong_banh
                                            : detail.source_snapshot?.kien.tong_banh
                                              ? detail.source_snapshot.kien.tong_kg / detail.source_snapshot.kien.tong_banh
                                              : 0,
                                        )
                                      : null);
                                  const residual = detail.residual_breakdown;
                                  return (
                                    <div key={`${row.id}-${detail.id || detail.ma_lo || index}`} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-xs font-extrabold text-slate-700">
                                          {detail.ma_lo || detail.source_snapshot?.ma_lo || "Lô không rõ"}
                                        </span>
                                        {detail.split && (
                                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700">
                                            Tách một phần
                                          </span>
                                        )}
                                      </div>
                                      <p className="mt-1 text-[11px] text-slate-500">
                                        Trước:
                                        {" "}
                                        {detail.source_snapshot
                                          ? `A=${detail.source_snapshot.kien.a} B=${detail.source_snapshot.kien.b} C=${detail.source_snapshot.kien.c} D=${detail.source_snapshot.kien.d}`
                                          : "Không có snapshot cũ"}
                                      </p>
                                      <p className="text-[11px] text-slate-600">
                                        Sau chuyển:
                                        {" "}
                                        {detail.moved_snapshot
                                          ? `${detail.moved_snapshot.ma_lo} · A=${detail.moved_snapshot.kien.a} B=${detail.moved_snapshot.kien.b} C=${detail.moved_snapshot.kien.c} D=${detail.moved_snapshot.kien.d}`
                                          : moved
                                            ? `A=${moved.a} B=${moved.b} C=${moved.c} D=${moved.d}`
                                            : "Không rõ"}
                                      </p>
                                      {detail.moved_snapshot && (
                                        <p className="text-[11px] text-slate-400">
                                          {detail.moved_snapshot.boc || "Chưa có bọc"} · {(detail.moved_snapshot.pallet || []).join(" · ") || "Chưa có pallet"}
                                        </p>
                                      )}
                                      {detail.split && residual && detail.residual_snapshot && (
                                        <p className="mt-1 text-[11px] font-medium text-amber-700">
                                          {detail.residual_action === "existing" ? " · đã có sẵn" : ""}
                                          {detail.residual_action === "existing" ? " · đã có sẵn" : ""}
                                        </p>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Bottom action bar */}
                  <div className="border-t border-slate-200 px-5 py-3 bg-slate-50 shrink-0">
                    {skError && (
                      <div className="flex items-center gap-2 mb-2 px-3 py-2 bg-red-50 border border-red-200 rounded-xl text-xs text-red-600 font-bold">
                        <AlertTriangle size={13} className="shrink-0" />
                        {skError}
                        <button onClick={() => setSkError(null)} className="ml-auto hover:opacity-70">
                          <X size={12} />
                        </button>
                      </div>
                    )}
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-slate-500 font-bold">
                        {skPending.length > 0
                          ? `${skPending.length} lô · ${totalConvertBanh} bành`
                          : "Chưa có lô nào"}
                      </span>
                      <button
                        onClick={() => { if (canConfirm) setSkConfirm(true); }}
                        disabled={!canConfirm}
                        className={`flex items-center gap-2 px-5 py-2 text-sm font-bold rounded-xl shadow-sm transition-all ${
                          canConfirm
                            ? "bg-violet-600 hover:bg-violet-700 text-white"
                            : "bg-slate-200 text-slate-400 cursor-not-allowed"
                        }`}
                      >
                        Xác nhận chuyển <MoveRight size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Confirm dialog */}
              {skConfirm && (
                <div className="absolute inset-0 bg-white/90 z-10 flex items-center justify-center p-8 backdrop-blur-sm">
                  <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl p-6 max-w-sm w-full">
                    <h3 className="font-extrabold text-slate-800 mb-3 text-base">
                      Xác nhận chuyển?
                    </h3>
                    <div className="space-y-1 mb-3 text-sm text-slate-600">
                      <p>
                        <span className="font-bold">{skPending.length} lô</span>
                        {" · "}
                        {skTab === "sang_kien" ? "Sang kiện" : "Thay bọc"}
                        {" · "}
                        <span className="font-bold">{totalConvertBanh} bành</span>
                      </p>
                      {skTab === "thay_boc" && skToBoc && (
                        <p className="text-xs text-slate-400">
                          Bọc mới: <span className="font-bold text-violet-600">{skToBoc}</span>
                        </p>
                      )}
                      {skTab === "sang_kien" && skToPallet.length > 0 && (
                        <p className="text-xs text-slate-400">
                          Pallet mới: <span className="font-bold text-violet-600">{skToPallet.join(", ")}</span>
                        </p>
                      )}
                    </div>
                    {hasPartial && (
                      <div className="flex items-start gap-2 mb-4 p-2.5 bg-amber-50 border border-amber-200 rounded-xl">
                        <AlertTriangle size={13} className="text-amber-600 mt-0.5 shrink-0" />
                        <p className="text-xs text-amber-700 font-bold">
                          Một số lô chỉ đổi vài kiện — sau khi đổi, các kiện trong cùng lô sẽ khác bọc/pallet (không tách lô).
                        </p>
                      </div>
                    )}
                    <div className="flex gap-2 justify-end">
                      <button
                        onClick={() => setSkConfirm(false)}
                        disabled={skSaving}
                        className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors disabled:opacity-50"
                      >
                        Hủy
                      </button>
                      <button
                        onClick={() => void handleSkSave()}
                        disabled={skSaving}
                        className="px-5 py-2 bg-violet-600 hover:bg-violet-700 text-white text-sm font-bold rounded-xl shadow-md transition-all disabled:opacity-50"
                      >
                        {skSaving ? "Đang lưu..." : "Xác nhận"}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {entriesDate && factoryId && (
        <DayEntriesModal
          factoryId={factoryId}
          date={entriesDate}
          cas={Object.keys(groupedByDateAndCa[entriesDate] || {}).sort()}
          isCaLocked={(ca) => lockedShiftKeys.has(`${entriesDate}|${ca}`)}
          onClose={() => setEntriesDate(null)}
          onSaved={() => void loadData(factoryId)}
        />
      )}

      {shiftLockModalDate && factoryId && (
        <ShiftLockModal
          factoryId={factoryId}
          date={shiftLockModalDate}
          cas={Object.keys(groupedByDateAndCa[shiftLockModalDate] || {}).sort()}
          lockedShiftKeys={lockedShiftKeys}
          canApproveShift={hasPermission(currentUser, "product.approve_shift") || currentUser?.role === "admin"}
          isAdmin={currentUser?.role === "admin"}
          onClose={() => setShiftLockModalDate(null)}
          onChanged={() => void refreshShiftLocks()}
        />
      )}
    </div>
  );
}

// Modal chi tiết "Khóa ca sản xuất" — mở từ icon header Ngày (mục 6.2). Xem
// .claude/rules/06-module-production.md mục "Khóa ca sản xuất".
function ShiftLockModal({
  factoryId,
  date,
  cas,
  lockedShiftKeys,
  canApproveShift,
  isAdmin,
  onClose,
  onChanged,
}: {
  factoryId: string;
  date: string;
  cas: string[];
  lockedShiftKeys: Map<string, ActiveShiftLock>;
  canApproveShift: boolean;
  isAdmin: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [busyCa, setBusyCa] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unlockCa, setUnlockCa] = useState<string | null>(null);
  const [unlockReason, setUnlockReason] = useState("");
  // GĐ7b: trạng thái bản cứng của ngày (đọc lại mỗi khi bộ khóa đổi). Khóa ca KHÔNG sinh PDF —
  // bản cứng chỉ tạo ở lần render đầu tiên sau khi khóa đủ mọi ca (report-bundle.ts).
  const [dayState, setDayState] = useState<Awaited<ReturnType<typeof loadReportLockState>>>(null);
  const [openingSnapshot, setOpeningSnapshot] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void loadReportLockState(factoryId, date).then((state) => {
      if (alive) setDayState(state);
    });
    return () => {
      alive = false;
    };
  }, [factoryId, date, lockedShiftKeys]);

  const handleOpenSnapshot = async (snapshotId: string) => {
    setOpeningSnapshot(snapshotId);
    setError(null);
    try {
      await openReportSnapshot(factoryId, snapshotId);
    } catch (err) {
      setError(getErrorMessage(err, "Không mở được bản cứng."));
    } finally {
      setOpeningSnapshot(null);
    }
  };

  const handleLock = async (ca: string) => {
    setBusyCa(ca);
    setError(null);
    try {
      const { error: rpcError } = await supabase.rpc("product_lock_shift", {
        p_factory_id: factoryId,
        p_ngay_sx: date,
        p_ca: ca,
      });
      if (rpcError) throw rpcError;
      onChanged();
    } catch (err) {
      setError(getErrorMessage(err, "Không phê duyệt được ca sản xuất này."));
    } finally {
      setBusyCa(null);
    }
  };

  const handleUnlock = async (ca: string) => {
    if (!unlockReason.trim()) {
      setError("Vui lòng nhập lý do hủy phê duyệt.");
      return;
    }
    setBusyCa(ca);
    setError(null);
    try {
      const { error: rpcError } = await supabase.rpc("product_unlock_shift", {
        p_factory_id: factoryId,
        p_ngay_sx: date,
        p_ca: ca,
        p_reason: unlockReason.trim(),
      });
      if (rpcError) throw rpcError;
      setDayState(null);
      onChanged();
      // Bản cứng của ngày hết hiệu lực ⇒ huỷ yêu cầu ký F11/F12 đang chạy (GĐ4, 2026-12-06). Lỗi không chặn mở khoá.
      try {
        await authFetch("/api/product/report-sign/cancel-day", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ngay: date, ca, lyDo: unlockReason.trim() }),
        });
      } catch {
        /* bỏ qua — trang ngày vẫn chặn ký bản cứng không còn hiện hành */
      }
      setUnlockCa(null);
      setUnlockReason("");
    } catch (err) {
      setError(getErrorMessage(err, "Không hủy phê duyệt được ca sản xuất này."));
    } finally {
      setBusyCa(null);
    }
  };

  return (
    <ModalShell
      title={`Phê duyệt ca sản xuất — ${new Date(date).toLocaleDateString("vi-VN")}`}
      onClose={onClose}
      maxWidth="md"
    >
      <div className="space-y-3">
        {error && (
          <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl text-xs font-bold text-red-600">
            {error}
          </div>
        )}
        {cas.map((ca) => {
          const lock = lockedShiftKeys.get(`${date}|${ca}`);
          const isBusy = busyCa === ca;
          return (
            <div key={ca} className="p-3 border border-slate-200 rounded-xl">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-1 bg-blue-100 text-blue-700 font-extrabold rounded-lg text-sm">
                    Ca {ca}
                  </span>
                  {lock ? (
                    <span className="text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                        <ShieldCheck size={12} /> Đã phê duyệt
                      </span>{" "}
                      bởi {lock.lockedByName} · {new Date(lock.lockedAt).toLocaleString("vi-VN")}
                    </span>
                  ) : (
                    <span className="text-xs text-slate-400 font-bold">Chưa phê duyệt</span>
                  )}
                </div>
                {!lock && canApproveShift && (
                  <button
                    onClick={() => void handleLock(ca)}
                    disabled={isBusy}
                    className="flex items-center gap-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg transition-colors shrink-0"
                  >
                    <ShieldCheck size={13} /> {isBusy ? "Đang phê duyệt..." : "Phê duyệt"}
                  </button>
                )}
                {lock && isAdmin && unlockCa !== ca && (
                  <button
                    onClick={() => {
                      setUnlockCa(ca);
                      setUnlockReason("");
                      setError(null);
                    }}
                    className="flex items-center gap-1 px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-700 text-xs font-bold rounded-lg transition-colors shrink-0"
                  >
                    Hủy phê duyệt
                  </button>
                )}
              </div>
              {lock && isAdmin && unlockCa === ca && (
                <div className="mt-2.5 space-y-2">
                  <textarea
                    value={unlockReason}
                    onChange={(e) => setUnlockReason(e.target.value)}
                    placeholder="Lý do hủy phê duyệt (bắt buộc)..."
                    rows={2}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs outline-none focus:border-amber-500"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      onClick={() => {
                        setUnlockCa(null);
                        setUnlockReason("");
                      }}
                      className="px-3 py-1.5 text-xs font-bold text-slate-500 hover:bg-slate-100 rounded-lg"
                    >
                      Hủy
                    </button>
                    <button
                      onClick={() => void handleUnlock(ca)}
                      disabled={isBusy || !unlockReason.trim()}
                      className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg"
                    >
                      {isBusy ? "Đang hủy..." : "Xác nhận hủy phê duyệt"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {dayState?.fullyLocked && cas.every((ca) => lockedShiftKeys.has(`${date}|${ca}`)) && (
          <div className="p-3 border border-emerald-200 bg-emerald-50 rounded-xl space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-emerald-800">
                Ngày đã phê duyệt đủ tất cả các ca — bản cứng PDF
              </p>
              <Link
                href={`/dashboard/product/day/${date}?tab=F11`}
                className="inline-flex h-7 items-center rounded-lg bg-brand-700 px-2.5 text-xs font-bold text-white hover:bg-brand-800"
              >
                Mở trang ngày để ký F11 / F12
              </Link>
            </div>
            {dayState.unavailable ? (
              <p className="text-xs text-amber-700 font-semibold">
                Chưa bật lưu bản cứng (migration 20261003 chưa chạy).
              </p>
            ) : (
              // F09 tách dây chuyền (2026-12-12): ngày cũ có bản gộp ⇒ 1 dòng "F09"; ngày mới ⇒ mỗi dây chuyền đã lập 1 dòng.
              ([
                ...(dayState.current.F09
                  ? [{ key: "F09", label: "Phiếu thành phẩm (F09, gộp)", snap: dayState.current.F09 }]
                  : Object.keys(dayState.f09ByLine || {}).length > 0
                    ? Object.entries(dayState.f09ByLine).map(([dc, s]) => ({ key: `F09-${dc}`, label: `Phiếu thành phẩm F09 · ${dc}`, snap: s }))
                    : [{ key: "F09", label: "Phiếu thành phẩm (F09)", snap: undefined }]),
                { key: "F11_F12", label: "Báo cáo lô + Báo cáo ngày (F11 + F12)", snap: dayState.current.F11_F12 },
              ] as { key: string; label: string; snap: ReportSnapshotInfo | undefined }[]).map(({ key: kind, label, snap }) => {
                return (
                  <div key={kind} className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-700">
                      <span className="font-bold">{label}:</span>{" "}
                      {snap
                        ? `tạo ${new Date(snap.createdAt).toLocaleString("vi-VN")} – ${snap.createdByName}`
                        : "chưa tạo (tạo ở lần mở phiếu đầu tiên)"}
                    </span>
                    {snap && (
                      <button
                        onClick={() => void handleOpenSnapshot(snap.id)}
                        disabled={openingSnapshot === snap.id}
                        className="px-2.5 py-1 bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-700 font-bold rounded-lg shrink-0 disabled:opacity-50"
                      >
                        {openingSnapshot === snap.id ? "Đang mở..." : "Xem"}
                      </button>
                    )}
                  </div>
                );
              })
            )}
            <p className="text-[11px] text-slate-500">
              Muốn sửa: admin hủy phê duyệt ca, sửa dữ liệu rồi phê duyệt lại — lần mở phiếu kế tiếp sẽ tạo bản cứng mới.
            </p>
          </div>
        )}
      </div>
    </ModalShell>
  );
}







