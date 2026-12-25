"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeftRight,
  Boxes,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ClipboardList,
  Clock,
  FileDown,
  Hash,
  History,
  Inbox,
  Layers,
  Loader2,
  LogOut,
  LayoutDashboard,
  Lock,
  Minus,
  Package,
  Pencil,
  Plus,
  Power,
  Save,
  ScanLine,
  Scissors,
  Send,
  Sun,
  Tag,
  Trash2,
  User,
  Warehouse,
  Weight,
  X as XIcon,
} from "lucide-react";
import { ReasonConfirmBanner } from "@/app/dashboard/product/_components/reason-confirm-banner";
import {
  getActiveFactoryId,
  getFreshAuthSession,
  hasPermission,
  hydrateActiveSession,
  isBrowserOffline,
  readCachedSessionUser,
  type SessionUser,
} from "@/lib/auth";
import { logoutWithConfirmQueueCheck } from "@/lib/confirm-logout";
import { getFactoryProductionDayISO, getTodayISODate } from "@/lib/date-utils";
import { getBocsForLoaiCSR, getLoaiBanhConfig, getLoaiBanhOptions, getLoaiCSRByDayChuyen } from "@/lib/product-lot-config";
import { mergeWithLegacy, normalizeTham, resolvePalletOptions, resolveThamOptions } from "@/lib/product-packaging";
import { loadDryerBrief, syncDryer } from "@/app/dashboard/product/confirm/dryer-actions";
import type { DryerTask } from "@/app/dashboard/product/confirm/dryer/dryer-view";
import { usePackaging } from "@/app/dashboard/product/confirm/use-packaging";
import { useGradeConfig } from "@/app/dashboard/product/confirm/use-grade";
import type { PalletComponentsConfig } from "@/lib/pallet-components";
import { usePalletComponents } from "@/app/dashboard/product/confirm/use-pallet-components";
import { NapSelect } from "@/app/dashboard/product/_components/nap-select";
import { useNapLimitConfirm } from "@/app/dashboard/product/_components/nap-limit-banner";
import { lotNapTotalAfter, MAX_NAP_PER_LOT, palletNeedsNap, type LotNapState, type NapKien } from "@/lib/pallet-nap";
import { loadLotNapStates } from "@/app/dashboard/product/actions";
import { supabase } from "@/lib/supabase";
import { defaultLotNoteForMaLo, type LotSuffixRow } from "@/lib/lot-source";
import type { ConfirmQueueItem } from "@/lib/confirm-offline-store";
import {
  computeKienLookup,
  makeOfflineSourceKey,
  offlineUnknownLookup,
  pickLookupAmongCsrCandidates,
  type KienLookupDraft,
  type KienLookupSource,
} from "@/app/dashboard/product/confirm/kien-lookup";
import { PACK_STALE_MS, useOfflineQueue } from "@/app/dashboard/product/confirm/use-offline-queue";
import { NetworkStatusBar } from "@/app/dashboard/product/confirm/network-status-bar";
import { OfflineQueueCard } from "@/app/dashboard/product/confirm/offline-queue-card";
import { LatexTankStrip } from "@/app/dashboard/product/confirm/latex-tank-strip";
import { buildProductLabelLookupPath, KIEN_LETTERS, type KienLetter } from "@/lib/product-label";
import {
  checkIncompleteLotsForDay,
  checkOtherIncompleteLotsForCategory,
  deleteDraft,
  deleteShiftHistoryEntry,
  editShiftHistoryEntry,
  loadActiveNgansForFactory,
  loadDrafts,
  loadFactoryShiftNames,
  loadShiftHistory,
  loadShiftAttendanceStatus,
  loadShiftLockStatus,
  loadUserChucVu,
  loadUserShiftAssignment,
  resolveKienForConfirm,
  saveDraftKien,
  submitConfirmDraftBatch,
  updateDraftKien,
  type ActiveNganOption,
  type ConfirmDraftRow,
  type ConfirmKienLookup,
  type LotCompletenessWarning,
  type OtherIncompleteLot,
  type ShiftHistoryEntry,
  type ShiftLockStatus,
} from "@/app/dashboard/product/confirm/actions";
import type { ShiftAttendanceStatus } from "@/app/dashboard/product/confirm/shift-attendance";
import {
  DailyReportPreviewBar,
  ShiftReportPreviewBar,
} from "@/app/dashboard/product/confirm/shift-report-preview-bar";
import {
  buildDailyReport,
  buildShiftReport,
  loadShiftReport,
  loadShiftReportLines,
  openShiftReport,
  prepareDailyReport,
  type DailyReportBundle,
  type DailyReportDraft,
  type ShiftReportBundle,
} from "@/app/dashboard/product/confirm/report-bundle";
import { DailyReportInputForm } from "@/app/dashboard/product/confirm/daily-report-input-form";
import type { DailyReportInputs } from "@/app/dashboard/product/confirm/daily-report-pdf";
import { loadStoredLang, storeLang, t, tUnit, palletLabel, LANG_OPTIONS, type Lang } from "@/app/dashboard/product/confirm/i18n";
import { KpiLinkPrompt } from "@/app/dashboard/_components/kpi-link-prompt";
import { dayChuyenForCsr } from "@/lib/product-lot-config";

const LAST_CA_STORAGE_KEY = "product_confirm_last_ca";

/** Loại bành hiển thị kiểu Việt Nam: 35 → "35", 33.33 → "33,33". */
function formatBanhKg(v: number): string {
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100).replace(".", ",");
}

/** Dây chuyền của kiện quét gần nhất trong lịch sử ca (chỉ nhận dây chuyền có trong `lines`). */
const draftLineOf = (d: ConfirmDraftRow) => d.dayChuyen || dayChuyenForCsr(d.loaiCsr);
const CA_STORAGE_VALUES = ["A", "B", "C"] as const;

// Mục 6 (2026-07-15): gợi ý "Ca sản xuất" — ưu tiên phân công trực ca cố định theo tài khoản
// (production_shift_assignments), fallback về Ca đã dùng gần nhất TRÊN CHÍNH THIẾT BỊ/trình
// duyệt này (đã chốt với người dùng — không đoán theo khung giờ), cuối cùng mới về "A".
function loadStoredCa(): string | null {
  if (typeof window === "undefined") return null;
  // WebView Telegram/Zalo có thể chặn localStorage (SecurityError) — không được làm vỡ trang quét.
  try {
    const stored = window.localStorage.getItem(LAST_CA_STORAGE_KEY);
    return stored && (CA_STORAGE_VALUES as readonly string[]).includes(stored) ? stored : null;
  } catch {
    return null;
  }
}
function storeCa(ca: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LAST_CA_STORAGE_KEY, ca);
  } catch {
    /* bỏ qua — chỉ là gợi ý ca */
  }
}

const QrScanner = dynamic(
  () => import("@/app/dashboard/product/confirm/qr-scanner").then((m) => m.QrScanner),
  { ssr: false },
);

const DryerView = dynamic(
  () => import("@/app/dashboard/product/confirm/dryer/dryer-view").then((m) => m.DryerView),
  { ssr: false },
);

const CA_OPTS = ["A", "B", "C"] as const;

// Style dùng chung cho các trường cần "nổi bật hơn" (Ngày SX, Ca SX, Số chỉ thị, Bọc): cỡ chữ
// +10% so với chuẩn text-sm (14px -> 15.4px), viền dày 2px, nền nhấn nhẹ — tương phản rõ với các
// trường phụ (Giờ SX, Ghi chú) vẫn giữ style mặc định.
const highlightFieldClass =
  "w-full rounded-xl border-2 border-emerald-300 bg-emerald-50/50 px-3.5 py-3 text-[15.4px] font-semibold text-slate-800 outline-none transition-colors focus:border-emerald-500 focus:bg-white";
const highlightFieldClassAmber =
  "w-full rounded-xl border-2 border-amber-400 bg-amber-50 px-3.5 py-3 text-[15.4px] font-semibold text-slate-800 outline-none transition-colors focus:border-amber-500 focus:bg-white";

type ViewMode = "hub" | "scanning" | "form" | "dryer";

function pad2(n: number) {
  return n.toString().padStart(2, "0");
}

// "dd/mm/yyyy hh:mm:ss" — dùng riêng cho đồng hồ sống, không qua toLocaleString (locale thiết
// bị có thể trả thứ tự khác nhau).
function formatDMYHMS(d: Date) {
  const dd = pad2(d.getDate());
  const mm = pad2(d.getMonth() + 1);
  const yyyy = d.getFullYear();
  const hh = pad2(d.getHours());
  const mi = pad2(d.getMinutes());
  const ss = pad2(d.getSeconds());
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}:${ss}`;
}

// So khớp 2 mảng string như tập hợp (không phân biệt thứ tự) — dùng để so pallet đa chọn.
function sameStringSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((x) => setB.has(x));
}

function formatHMS(iso: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

// Ca đêm kéo dài qua nửa đêm — mặc định "Ngày sản xuất" vẫn tính là hôm qua khi đang trong
// khoảng 00:00-04:59, chỉ chuyển sang hôm nay từ 05:00 trở đi (đã chốt với người dùng).
// Đợt 2: dùng chung hàm của server (giờ nhà máy, không theo múi giờ của điện thoại).
function getDefaultNgaySx(d: Date): string {
  return getFactoryProductionDayISO(d);
}

// Đọc QR đã quét: nội dung là URL đầy đủ dạng ".../product-label?f=...&lo=...&kien=..." (xem
// buildProductLabelLookupUrl trong src/lib/product-label.ts) — chỉ cần phần query string, không
// cần new URL() (tránh lỗi nếu html5-qrcode trả về chuỗi không phải URL tuyệt đối hợp lệ).
function parseScannedQr(text: string): { lo: string; kien: KienLetter; f?: string; csr?: string } | null {
  const qIndex = text.indexOf("?");
  if (qIndex === -1) return null;
  const params = new URLSearchParams(text.substring(qIndex + 1));
  const lo = (params.get("lo") || "").trim();
  if (!lo) return null;
  const kienRaw = (params.get("kien") || "A").toUpperCase();
  const kien: KienLetter = (KIEN_LETTERS as string[]).includes(kienRaw) ? (kienRaw as KienLetter) : "A";
  const f = params.get("f") || undefined;
  const csr = (params.get("csr") || "").trim() || undefined;
  return { lo, kien, f, csr };
}

// 2026-12-13 — Ô "Ghi chú" khi quét nhớ 5 ghi chú gần nhất theo tài khoản (localStorage, không lưu DB nghiệp vụ).
const RECENT_NOTE_LIMIT = 5;
const recentNoteKey = (uid: string) => `confirm_note_recent:${uid}`;
function loadRecentNotes(uid: string): string[] {
  if (!uid) return [];
  try {
    const v = JSON.parse(window.localStorage.getItem(recentNoteKey(uid)) || "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, RECENT_NOTE_LIMIT) : [];
  } catch {
    return [];
  }
}
function saveRecentNotes(uid: string, list: string[]) {
  if (!uid) return;
  try {
    window.localStorage.setItem(recentNoteKey(uid), JSON.stringify(list.slice(0, RECENT_NOTE_LIMIT)));
  } catch {
    /* WebView chặn localStorage — bỏ qua */
  }
}

export default function ConfirmKienProductionPage() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [lang, setLang] = useState<Lang>("vi");
  useEffect(() => {
    setLang(loadStoredLang());
  }, []);
  const switchLang = (l: Lang) => {
    setLang(l);
    storeLang(l);
  };
  const tt = useCallback((key: string, vars?: Record<string, string | number>) => t(lang, key, vars), [lang]);

  const [loading, setLoading] = useState(true);
  const [factoryId, setFactoryId] = useState<string | null>(null);
  // Hậu tố lô (để biết lô thu mua ⇒ ghi chú "TM"). Mất mạng ⇒ rỗng: ô ghi chú bị ẩn, server tự điền.
  const suffixRowsRef = useRef<LotSuffixRow[]>([]);
  useEffect(() => {
    if (!factoryId) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    void supabase
      .from("suffixes")
      .select("code,nguon,name")
      .eq("factory_id", factoryId)
      .then(({ data }) => {
        if (data) suffixRowsRef.current = data as LotSuffixRow[];
      });
  }, [factoryId]);
  const [currentUser, setCurrentUser] = useState<SessionUser | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [factoryMismatch, setFactoryMismatch] = useState(false);

  // Quét khi MẤT MẠNG (GĐ-A, .claude/plans/quet-qr-offline.md): "Lưu tạm" luôn ghi vào hàng đợi trên
  // máy trước rồi mới gửi; gói tra cứu tải sẵn để tra kiện khi offline. onSynced đi qua ref vì
  // refreshPendingDrafts khai báo phía dưới.
  const onQueueSyncedRef = useRef<(() => void) | null>(null);
  const offline = useOfflineQueue({
    factoryId,
    userId: currentUser?.id ?? null,
    onSynced: useCallback(() => onQueueSyncedRef.current?.(), []),
  });
  const isOnline = offline.online;
  // Lookup đang hiển thị được dựng từ gói tải sẵn (không phải server) ⇒ hiện cảnh báo "ước tính".
  const [lookupFromPack, setLookupFromPack] = useState(false);
  const [editingQueueItem, setEditingQueueItem] = useState<ConfirmQueueItem | null>(null);

  // "Gắn bản ghi tại chỗ" — gợi ý gắn lô vừa gửi vào công việc KPI đang mở hôm nay
  const [kpiPrompt, setKpiPrompt] = useState<null | { recordId: string; recordLabel: string }>(null);

  const [chucVu, setChucVu] = useState<string | null>(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!userMenuOpen) return;
    const close = (e: MouseEvent | TouchEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) setUserMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
    };
  }, [userMenuOpen]);
  // Tên ca sản xuất theo cấu hình nhà máy (Cài đặt → Danh mục → Thông tin công ty → "Tên ca sản
  // xuất") — chỉ dùng để làm nhãn gợi ý trong 2 dropdown "Ca sản xuất" (form quét + Hub), không
  // ảnh hưởng dữ liệu lưu (vẫn lưu mã ca "A"/"B"/"C" như trước).
  const [shiftNames, setShiftNames] = useState<Record<string, string>>({});
  const caLabel = useCallback(
    (c: string) => (shiftNames[c] ? `Ca ${c} — ${shiftNames[c]}` : `Ca ${c}`),
    [shiftNames],
  );
  // Mục 6: Ca được gán sẵn cho tài khoản hiện tại qua bảng phân công trực ca cố định (Cài đặt →
  // Cấu hình nhà máy → Phân công trực ca) — ưu tiên cao nhất khi gợi ý "Ca sản xuất" lúc mở form.
  const [assignedCa, setAssignedCa] = useState<string | null>(null);
  const getDefaultCa = useCallback((): string => assignedCa || loadStoredCa() || "A", [assignedCa]);

  const [view, setView] = useState<ViewMode>("hub");
  // Lò sấy (Mủ tạp): màn lò mở rồi thì giữ nguyên phía sau màn quét / form Lưu tạm; `dryerScanRef` = đang quét cho lò
  // (`box` = bành lô khác vào thùng đó) ⇒ lưu xong quay lại lò.
  const [dryerOpen, setDryerOpen] = useState(false);
  const [dryerTask, setDryerTask] = useState<DryerTask | null>(null);
  const [dryerBrief, setDryerBrief] = useState<{ ca: string; ngaySx: string } | null>(null);
  const [latexOnly, setLatexOnly] = useState(false);
  const [staffLine, setStaffLine] = useState<string | null>(null);
  const dryerScanRef = useRef<{ ca: string; box?: number } | null>(null);
  const openDryer = (task: DryerTask | null = null) => {
    setDryerTask(task);
    setDryerOpen(true);
    setView("dryer");
  };
  const leaveScan = () => {
    setView(dryerScanRef.current ? "dryer" : "hub");
    dryerScanRef.current = null;
  };
  const [endShiftConfirmOpen, setEndShiftConfirmOpen] = useState(false);
  // Mục 3: "confirm" (xác nhận ban đầu) -> "warning" (nếu phát hiện lô dở dang thiếu kiện, chờ
  // xác nhận rõ ràng) -> "preview" (PDF đã dựng xong, chờ người dùng Chia sẻ/Tải/Hoàn tất).
  // Kết thúc ca CHỈ xuất Phiếu báo thành phẩm (F09) — Báo cáo ngày F11+F12 là việc của văn phòng,
  // làm ở nút riêng trong Hub / module Thành phẩm (tách 2026-09-27).
  const [endShiftPhase, setEndShiftPhase] = useState<"confirm" | "pendingDrafts" | "warning" | "preview">(
    "confirm",
  );
  const [endShiftIncomplete, setEndShiftIncomplete] = useState<LotCompletenessWarning[]>([]);
  // Dây chuyền của lần "Kết thúc ca" đang mở (Hub = Mủ nước, chốt ca ở lò sấy = Mủ tạp) — đặt 1 lần lúc bấm Xác nhận, dùng chung cho cảnh báo nháp /
  // lô dở dang lẫn phiếu F09 (trước đây cảnh báo dở dang không lọc dây chuyền ⇒ Mủ nước lẫn lô Mủ tạp).
  const [endShiftLine, setEndShiftLine] = useState<string | null>(null);
  const [endShiftReportPreview, setEndShiftReportPreview] = useState<ShiftReportBundle | null>(null);
  const [endShiftGenerating, setEndShiftGenerating] = useState(false);
  const [endShiftError, setEndShiftError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; variant: "success" | "error" } | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  const [maLo, setMaLo] = useState("");
  const [qrCsr, setQrCsr] = useState<string | null>(null);
  const [kien, setKien] = useState<KienLetter>("A");

  const [lookup, setLookup] = useState<ConfirmKienLookup | null>(null);
  // Khoá chống bấm lặp "Lưu tạm": 1 UUID cho mỗi lần mở form (xem saveDraftKien). Giữ nguyên qua
  // các lần bấm lại khi lỗi mạng; đổi khi tra cứu kiện mới hoặc sau khi lưu thành công.
  const draftKeyRef = useRef<string | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  // Cảnh báo (không chặn) các lô KHÁC cùng chủng loại (loai_csr) đang dở dang — tính cả nháp chưa
  // gửi của bất kỳ ai — để "ca sau" biết ngay còn lô nào cần hoàn tất, dù cùng ngày hay khác ngày.
  const [otherIncompleteLots, setOtherIncompleteLots] = useState<OtherIncompleteLot[]>([]);

  const [soBanh, setSoBanh] = useState(1);
  const [ngaySx, setNgaySx] = useState(getTodayISODate());
  const [ca, setCa] = useState<string>("A");
  const [boc, setBoc] = useState("");
  const [pallet, setPallet] = useState<string[]>([]);
  // GĐ3B: nắp của kiện đang quét (chỉ có nghĩa khi pallet cần nắp).
  const [nap, setNap] = useState("");
  const [chiThi, setChiThi] = useState("");

  // Tên ca trưởng có ngày hiệu lực (bảng production_shift_names) — nạp lại theo đúng ngày sản xuất
  // đang chọn trên form quét, để nhãn dropdown khớp ca trưởng của ngày đó.
  // Mất mạng ⇒ lấy tên ca từ gói tải sẵn (hôm nay / hôm qua), không gọi server.
  const packShiftNames = offline.pack?.shiftNames;

  // A2 (chốt 2026-11-26): Ca đang chọn ở Hub đã điểm danh chưa — chỉ kiểm khi có mạng (offline không chặn).
  // Theo NGÀY + CA người dùng chọn ở Hub (sửa 2026-11-29: trước theo ngày/ca của form quét ⇒ đổi ngày ở Hub
  // không làm mất cảnh báo). Kiểm lại khi đổi ngày/ca, có mạng lại, quay lại trang (từ màn điểm danh)
  // và mỗi 60 giây. "Đã điểm danh" = phiếu Ca có ≥ 1 dòng người đã lưu (không cần Gửi).
  const [attTick, setAttTick] = useState(0);
  const attSeqRef = useRef(0);
  useEffect(() => {
    const bump = () => setAttTick((x) => x + 1);
    const onVisible = () => {
      if (document.visibilityState === "visible") bump();
    };
    const t = window.setInterval(bump, 60_000);
    window.addEventListener("focus", bump);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(t);
      window.removeEventListener("focus", bump);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  // (effect kiểm điểm danh nằm sau khai báo historyNgay / historyCa bên dưới)
  // Quy cách đóng gói theo nhà máy (bảng product_packaging_types; offline ⇒ lấy từ gói tải sẵn).
  const packaging = usePackaging(factoryId, offline.pack?.packaging);
  const PALLET_OPTS = useMemo(() => resolvePalletOptions(packaging), [packaging]);
  // GĐ3B: thành phần pallet (nắp) — offline ⇒ lấy từ gói tải sẵn.
  const palletComps = usePalletComponents(factoryId, offline.pack?.palletComponents);
  // GĐ3B: banner cảnh báo lô quá 2 nắp (song ngữ).
  const { confirmNap, napBanner } = useNapLimitConfirm({
    title: tt("napBannerTitle"),
    note: tt("napHint"),
    confirm: tt("napBannerConfirm"),
    back: tt("napBannerBack"),
  });
  const needsNap = palletNeedsNap(packaging, palletComps, pallet);
  const effectiveNap = needsNap ? nap : "";

  // Nắp đã ghi của 1 lô = giao dịch đã gửi + nháp (mọi người) + mục đang chờ đồng bộ trên máy này.
  // Có mạng ⇒ hỏi server; lỗi / mất mạng ⇒ gói tải sẵn. Dùng cho cảnh báo > 2 nắp và điền sẵn nắp kiện.
  const loadMergedLotNapState = async (
    fid: string,
    code: string,
    csrHint?: string | null,
  ): Promise<LotNapState> => {
    const readPackNap = () => {
      const napMap = offline.pack?.lotNap;
      if (!napMap) return undefined;
      if (csrHint) {
        return napMap[makeOfflineSourceKey(csrHint, code)] ?? napMap[code];
      }
      return napMap[code];
    };
    let state: LotNapState | undefined;
    if (navigator.onLine) {
      try {
        const res = await loadLotNapStates({
          accessToken: (await getFreshAuthSession())?.access_token ?? null,
          factoryId: fid,
          maLos: [code],
          loaiCsr: csrHint,
        });
        if (res.success) state = res.states[code];
      } catch {
        state = readPackNap();
      }
    } else {
      state = readPackNap();
    }
    const merged: LotNapState = { sent: { ...(state?.sent || {}) }, drafts: { ...(state?.drafts || {}) } };
    const normCsr = (csrHint || "").trim().toLowerCase();
    for (const q of offline.queue) {
      if (q.maLo !== code || !q.nap) continue;
      if (normCsr && q.loaiCsr && q.loaiCsr.trim().toLowerCase() !== normCsr) continue;
      merged.drafts[q.kien.toLowerCase() as NapKien] = q.nap;
    }
    return merged;
  };
  // Quy cách chủng loại / loại bành theo nhà máy (product_grade_types; offline ⇒ lấy từ gói tải sẵn).
  const grade = useGradeConfig(factoryId, offline.pack?.grade);
  useEffect(() => {
    if (!factoryId) return;
    if (!isOnline) {
      setShiftNames(packShiftNames?.[ngaySx] ?? {});
      return;
    }
    let alive = true;
    loadFactoryShiftNames(factoryId, ngaySx)
      .then((names) => { if (alive) setShiftNames(names); })
      .catch(() => { if (alive) setShiftNames(packShiftNames?.[ngaySx] ?? {}); });
    return () => { alive = false; };
  }, [factoryId, ngaySx, isOnline, packShiftNames]);
  const [ghiChu, setGhiChu] = useState("");
  // Ghi chú văn bản tự do khi quét thành phẩm (vd "pallet chưa nghiệm thu"), tách biệt với Mã nguồn gốc (`ghiChu`).
  const [ghiChuQuet, setGhiChuQuet] = useState("");
  const [recentNotes, setRecentNotes] = useState<string[]>([]);
  const [manualNganId, setManualNganId] = useState("");
  const [activeNgans, setActiveNgans] = useState<ActiveNganOption[]>([]);
  // Thao tác "Tách hồ" cho dây chuyền Mủ nước (chỉ hiện khi quét đến kiện cuối hoặc gán đủ kiện vượt QK hồ).
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [splitNganId, setSplitNganId] = useState("");
  const [splitSoBanh, setSplitSoBanh] = useState(0);
  const splitDraftKeyRef = useRef<string | null>(null);

  // "Lưu tạm" — ghi nhanh 1 nháp, không validate tồn kho/capacity (xem saveDraftKien).
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftSaveError, setDraftSaveError] = useState<string | null>(null);

  // Khối "Đang chờ gửi" trong Hub — danh sách nháp CHƯA gửi của user hiện tại + "Gửi tất cả".
  const [pendingDrafts, setPendingDrafts] = useState<ConfirmDraftRow[]>([]);
  // Mủ nước gửi / chốt ca ở Hub; Mủ tạp do lò sấy gửi
  const latexDrafts = useMemo(() => pendingDrafts.filter((d) => draftLineOf(d) !== "Mủ tạp"), [pendingDrafts]);
  const ovenDrafts = useMemo(() => pendingDrafts.filter((d) => draftLineOf(d) === "Mủ tạp"), [pendingDrafts]);
  const [pendingDraftsLoading, setPendingDraftsLoading] = useState(false);
  const [pendingDraftsError, setPendingDraftsError] = useState<string | null>(null);
  const [deletingDraftId, setDeletingDraftId] = useState<string | null>(null);
  const [submittingBatch, setSubmittingBatch] = useState(false);
  const [submitBatchError, setSubmitBatchError] = useState<string | null>(null);
  // Sửa 1 nháp CHƯA gửi (mục 4b rule 06-module-production.md) — chỉ áp dụng cho nhóm hiển thị
  // đúng 1 draft gốc (groupPendingDrafts có thể gộp nhiều kiện vào 1 dòng hiển thị; sửa nhiều
  // kiện cùng lúc không có ý nghĩa 1 form đơn, nên chỉ cho sửa khi nhóm không bị gộp).
  const [editingDraft, setEditingDraft] = useState<ConfirmDraftRow | null>(null);
  const [draftEditSaving, setDraftEditSaving] = useState(false);
  const [draftEditError, setDraftEditError] = useState<string | null>(null);

  // "Lịch sử ca" trong Hub — luôn truy vấn lại DB theo (Ngày SX, Ca), KHÔNG theo người nhập, vì
  // 1 ca có thể có nhiều người trực nối tiếp nhau (đã chốt với người dùng). Selector này cũng
  // được tái dùng làm tham số cho nút "Xem/Tạo lại phiếu" và cho "Kết thúc ca".
  const [historyNgay, setHistoryNgay] = useState(() => getDefaultNgaySx(new Date()));
  const [historyCa, setHistoryCa] = useState<string>("A");
  const [history, setHistory] = useState<ShiftHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  // "Khóa ca sản xuất" — CHỈ hiển thị trạng thái (đọc), không có nút hành động ở Hub. Hành động
  // Duyệt/Khóa/Mở khóa đặt ở module Thành phẩm chính (product/page.tsx), xem
  // .claude/rules/06-module-production.md mục "Khóa ca sản xuất".
  const [shiftLock, setShiftLock] = useState<ShiftLockStatus | null>(null);
  // A2 — Ca đang chọn ở Hub (historyNgay + historyCa) đã điểm danh chưa. Chỉ kiểm khi có mạng.
  const [attStatus, setAttStatus] = useState<ShiftAttendanceStatus | null>(null);
  // Khoá (ngày|ca) của kết quả đang giữ — chỉ hiện cảnh báo khi khớp lựa chọn hiện tại (đổi ngày ⇒ ẩn ngay).
  const [attCheckedKey, setAttCheckedKey] = useState<string | null>(null);
  const attKey = `${historyNgay}|${historyCa}`;
  useEffect(() => {
    if (!factoryId || !isOnline || !historyNgay || !historyCa) {
      setAttStatus(null);
      setAttCheckedKey(null);
      return;
    }
    const seq = ++attSeqRef.current;
    void (async () => {
      const token = (await getFreshAuthSession())?.access_token ?? null;
      const st = await loadShiftAttendanceStatus(token, factoryId, historyNgay, historyCa);
      // Bỏ kết quả của lượt cũ (đổi ngày nhanh) — chỉ nhận lượt mới nhất.
      if (seq !== attSeqRef.current) return;
      setAttStatus(st);
      setAttCheckedKey(`${historyNgay}|${historyCa}`);
    })();
  }, [factoryId, isOnline, historyNgay, historyCa, attTick]);
  useEffect(() => {
    if (view !== "hub" || !factoryId || !isOnline) return;
    let alive = true;
    void (async () => {
      const brief = await loadDryerBrief((await getFreshAuthSession())?.access_token ?? null, factoryId).catch(() => null);
      if (!alive) return;
      setDryerBrief(brief?.running ?? null);
      if (brief) {
        setLatexOnly(brief.latexOnly);
        setStaffLine(brief.staffLine);
      }
    })();
    return () => { alive = false; };
  }, [view, factoryId, isOnline, attTick]);
  const attendanceMissingNow = isOnline && attCheckedKey === attKey && !!attStatus?.applies && !attStatus.taken;
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // Mục 2: sửa 1 dòng lịch sử đã gửi (thay vì phải xóa rồi quét lại)
  const [editingEntry, setEditingEntry] = useState<ShiftHistoryEntry | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Mục 7: 2 hành động báo cáo độc lập trong Hub (tách 2026-09-27) — PDF dựng sẵn, Chia sẻ/Tải dùng
  // lại đúng doc. "shift" = Phiếu thành phẩm F09; "daily" = Báo cáo lô F11 + sản xuất hằng ngày F12.
  const [reportGenerating, setReportGenerating] = useState<"shift" | "daily" | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);
  const [reportPreview, setReportPreview] = useState<ShiftReportBundle | null>(null);
  /** F09 tách dây chuyền: ngày có cả 2 ⇒ danh sách để chọn. */
  const [reportLineChoice, setReportLineChoice] = useState<string[] | null>(null);
  const [dailyPreview, setDailyPreview] = useState<DailyReportBundle | null>(null);
  const [reportDraft, setReportDraft] = useState<DailyReportDraft | null>(null);

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.variant === "error" ? 4000 : 2500);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    // Mở trang khi MẤT MẠNG (GĐ-B): dùng phiên cache erp_user — layout cũng đã giữ phiên này, không
    // redirect. Có mạng thì đi luồng cũ; luồng cũ ném lỗi mạng mà có cache thì cũng rơi về cache.
    const resolveSession = async (): Promise<{ fid: string | null; user: SessionUser | null; fromCache: boolean }> => {
      const cached = readCachedSessionUser();
      if (isBrowserOffline() && cached) return { fid: cached.factory_id, user: cached, fromCache: true };
      try {
        const fid = await getActiveFactoryId();
        if (!fid) return { fid: null, user: null, fromCache: false };
        const { user } = await hydrateActiveSession();
        return { fid, user, fromCache: false };
      } catch (err) {
        if (cached) return { fid: cached.factory_id, user: cached, fromCache: true };
        throw err;
      }
    };

    const bootstrap = async () => {
      let resolved: Awaited<ReturnType<typeof resolveSession>>;
      try {
        resolved = await resolveSession();
      } catch {
        setLoading(false);
        return;
      }
      const { fid, user, fromCache } = resolved;
      if (!fid) {
        setLoading(false);
        return;
      }
      if (!user || !hasPermission(user, "product.confirm_scan")) {
        setPermissionDenied(true);
        setLoading(false);
        return;
      }
      const paramF = searchParams.get("f") || "";
      if (paramF && paramF !== fid) {
        setFactoryMismatch(true);
        setLoading(false);
        return;
      }
      setFactoryId(fid);
      setCurrentUser(user);
      // Chức vụ thật (Cài đặt → Nhân sự) — cache trên máy để mở offline vẫn hiện.
      const chucVuKey = `confirm_chuc_vu:${user.id}`;
      try { setChucVu(localStorage.getItem(chucVuKey)); } catch { /* storage bị chặn */ }
      if (!fromCache) {
        loadUserChucVu(fid, user.id)
          .then((value) => {
            setChucVu(value);
            try {
              if (value) localStorage.setItem(chucVuKey, value);
              else localStorage.removeItem(chucVuKey);
            } catch { /* storage bị chặn */ }
          })
          .catch(() => { /* giữ bản cache */ });
        loadUserShiftAssignment(fid, user.id).then(setAssignedCa).catch(() => setAssignedCa(null));
      }

      const paramLo = (searchParams.get("lo") || "").trim();
      if (paramLo) {
        const kienParam = (searchParams.get("kien") || "").toUpperCase();
        const kienValue: KienLetter = (KIEN_LETTERS as string[]).includes(kienParam) ? (kienParam as KienLetter) : "A";
        const paramCsr = (searchParams.get("csr") || "").trim() || null;
        setMaLo(paramLo);
        setQrCsr(paramCsr);
        setKien(kienValue);
        setView("form");
      } else {
        setView("hub");
      }
      setLoading(false);
    };
    void bootstrap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isAdmin = currentUser?.role === "admin";
  // Đợt 2: người không phải admin — form để mở qua 05:00 thì ô Ngày SX tự sang ngày sản xuất mới.
  const productionDayNow = getDefaultNgaySx(now);
  useEffect(() => {
    if (currentUser && !isAdmin) setNgaySx((prev) => (prev === productionDayNow ? prev : productionDayNow));
  }, [currentUser, isAdmin, productionDayNow]);
  useEffect(() => {
    setRecentNotes(loadRecentNotes(currentUser?.id || ""));
  }, [currentUser?.id]);
  const rememberNote = (note: string) => {
    const uid = currentUser?.id || "";
    const v = note.trim();
    if (!uid || !v) return;
    const next = [v, ...loadRecentNotes(uid).filter((x) => x.trim().toLowerCase() !== v.toLowerCase())].slice(0, RECENT_NOTE_LIMIT);
    saveRecentNotes(uid, next);
    setRecentNotes(next);
  };
  const forgetNote = (note: string) => {
    const uid = currentUser?.id || "";
    const next = recentNotes.filter((x) => x !== note);
    saveRecentNotes(uid, next);
    setRecentNotes(next);
  };

  // GĐ-B: khi có mạng, nạp sẵn chunk máy quét QR (nạp lười qua next/dynamic) rồi nhờ service worker
  // lưu HTML trang quét + mọi chunk đã tải vào cache. Không dựa vào việc SW chặn điều hướng: lần mở đầu
  // SW chưa kiểm soát trang, còn vào bằng link trong app thì Next.js tải RSC chứ không tải HTML.
  useEffect(() => {
    if (loading || !isOnline) return;
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    let cancelled = false;
    const run = async () => {
      try {
        await Promise.all([
          import("@/app/dashboard/product/confirm/qr-scanner"),
          import("@/app/dashboard/product/confirm/dryer/dryer-view"),
        ]);
      } catch {
        /* chunk máy quét không tải được — vẫn lưu phần còn lại */
      }
      if (cancelled) return;
      try {
        const reg = await navigator.serviceWorker.ready;
        const statics = performance
          .getEntriesByType("resource")
          .map((e) => {
            try {
              return new URL(e.name).pathname;
            } catch {
              return "";
            }
          })
          .filter((p) => p.startsWith("/_next/static/"));
        reg.active?.postMessage({ type: "cache-confirm", statics });
      } catch {
        /* trình duyệt chặn SW (WebView) — chỉ còn hàng đợi GĐ-A */
      }
    };
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(() => void run());
    else window.setTimeout(() => void run(), 2000);
    return () => {
      cancelled = true;
    };
  }, [loading, isOnline]);

  const refreshHistory = useCallback(async () => {
    if (!factoryId) return;
    if (!isOnline) {
      setHistoryError(tt("hubOfflineNotice"));
      return;
    }
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const token = (await getFreshAuthSession())?.access_token ?? null;
      const [rows, lockStatus] = await Promise.all([
        loadShiftHistory(token, factoryId, historyNgay, historyCa),
        loadShiftLockStatus(factoryId, historyNgay, historyCa),
      ]);
      setHistory(rows);
      setShiftLock(lockStatus);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : "Lỗi không xác định");
    } finally {
      setHistoryLoading(false);
    }
  }, [factoryId, historyNgay, historyCa, isOnline, tt]);

  useEffect(() => {
    if (view !== "hub" || !factoryId) return;
    void refreshHistory();
  }, [view, factoryId, historyNgay, historyCa, refreshHistory]);

  const refreshPendingDrafts = useCallback(async () => {
    if (!factoryId || !currentUser) return;
    if (!isOnline) {
      setPendingDraftsError(tt("hubOfflineNotice"));
      return;
    }
    setPendingDraftsLoading(true);
    setPendingDraftsError(null);
    try {
      const rows = await loadDrafts((await getFreshAuthSession())?.access_token ?? null, factoryId);
      setPendingDrafts(rows);
    } catch (err) {
      setPendingDraftsError(err instanceof Error ? err.message : "Lỗi không xác định");
    } finally {
      setPendingDraftsLoading(false);
    }
  }, [factoryId, currentUser, isOnline, tt]);

  useEffect(() => {
    onQueueSyncedRef.current = () => void refreshPendingDrafts();
  }, [refreshPendingDrafts]);

  useEffect(() => {
    if (view !== "hub" || !factoryId || !currentUser) return;
    void refreshPendingDrafts();
  }, [view, factoryId, currentUser, refreshPendingDrafts]);

  // CSR chọn tay cho mã ngoài gói khi offline: các CSR đang có trong gói, thiếu thì danh mục mặc định.
  const offlineCsrOptions = useMemo(() => {
    const fromPack = offline.pack?.csrOptions || [];
    if (fromPack.length > 0) return fromPack;
    return [
      ...getLoaiCSRByDayChuyen("Mủ tạp", grade.prefix, grade),
      ...getLoaiCSRByDayChuyen("Mủ nước", grade.prefix, grade),
    ].filter((c) => c !== "Ngoại lệ");
  }, [offline.pack, grade]);

  // Tra kiện khi mất mạng: cùng logic với server (computeKienLookup) trên gói tải sẵn, cộng thêm các
  // kiện CHÍNH MÁY NÀY đã lưu trong hàng đợi (chưa có trên server) để không đếm hụt số bành đã nhập.
  const buildOfflineLookup = (
    maLoRaw: string,
    kienValue: KienLetter,
    csrHint?: string | null,
  ): ConfirmKienLookup => {
    const code = maLoRaw.trim();
    const pack = offline.pack;
    const normCode = code.toLowerCase();
    const normHint = (csrHint || "").trim().toLowerCase();

    const matchedSources: KienLookupSource[] = [];
    if (pack) {
      if (normHint) {
        const byComposite = pack.sources[makeOfflineSourceKey(csrHint, code)];
        if (byComposite) {
          matchedSources.push(byComposite);
        } else {
          // Tương thích ngược với gói offline cũ lưu theo khóa maLo trần
          const legacy = pack.sources[code];
          const legacyCsr = (legacy?.predicted?.loai_csr || legacy?.lot?.loai_csr || "").trim().toLowerCase();
          if (legacy && (!legacyCsr || legacyCsr === normHint)) matchedSources.push(legacy);
        }
      } else {
        for (const [k, s] of Object.entries(pack.sources)) {
          const sep = k.indexOf("::");
          const keyCode = sep >= 0 ? k.slice(sep + 2) : k.toLowerCase();
          if (keyCode === normCode) matchedSources.push(s);
        }
      }
    }

    if (!pack || matchedSources.length === 0) {
      const csr = csrHint?.trim() || offlineCsrOptions[0] || `${grade.prefix}10`;
      return offlineUnknownLookup(code, kienValue, csr, getLoaiBanhOptions(csr, grade)[0], grade);
    }

    const userId = currentUser?.id || "";
    // Cộng thêm kg trên máy chưa đồng bộ vào tankBalances để chặn 105% QK hồ ngay cả khi mất mạng.
    const adjustedBalances = pack.ctx.tankBalances ? { ...pack.ctx.tankBalances } : undefined;
    if (adjustedBalances) {
      for (const q of offline.queue) {
        if (!q.nganId || !adjustedBalances[q.nganId]) continue;
        const cur = adjustedBalances[q.nganId];
        adjustedBalances[q.nganId] = {
          ...cur,
          pendingDraftKg: Math.round((cur.pendingDraftKg + q.soBanh * q.loaiBanh) * 100) / 100,
        };
      }
    }
    const ctx = {
      ...pack.ctx,
      tankBalances: adjustedBalances,
      grade: pack.ctx.grade ?? grade,
      profileNames: { ...pack.ctx.profileNames, [userId]: currentUser?.full_name || currentUser?.username || "—" },
    };

    const evalSource = (src: KienLookupSource): ConfirmKienLookup => {
      const srcCsr = (src.predicted?.loai_csr || src.lot?.loai_csr || "").trim().toLowerCase();
      const known = new Set(src.drafts.map((d) => d.id));
      const local: KienLookupDraft[] = offline.queue
        .filter((q) => {
          if (q.maLo !== code || known.has(q.id)) return false;
          if (srcCsr && q.loaiCsr && q.loaiCsr.trim().toLowerCase() !== srcCsr) return false;
          return true;
        })
        .map((q) => ({
          id: q.id,
          kien: q.kien,
          so_banh: q.soBanh,
          boc: q.boc,
          pallet: q.pallet,
          created_by: userId,
          loai_csr: q.loaiCsr,
          loai_banh: q.loaiBanh,
          ngan_id: q.nganId,
          created_at: q.scannedAt,
        }));
      const drafts = [...src.drafts, ...local].sort((a, b) => (a.created_at || "").localeCompare(b.created_at || ""));
      return computeKienLookup({ ...src, drafts }, code, kienValue, ctx);
    };

    if (matchedSources.length === 1) return evalSource(matchedSources[0]);
    return pickLookupAmongCsrCandidates(code, kienValue, matchedSources.map(evalSource));
  };

  // Đổi CSR / loại bành cho mã ngoài gói ⇒ dựng lại lookup tạm (bọc, số bành tối đa đổi theo).
  const changeOfflineUnknown = (loaiCsr: string, loaiBanh: number) => {
    if (!lookup) return;
    const next = offlineUnknownLookup(lookup.maLo, lookup.kien, loaiCsr, loaiBanh, grade);
    setLookup(next);
    setBoc("");
    setSoBanh(next.maxPerKien || 36);
  };

  useEffect(() => {
    if (!factoryId || !maLo || view !== "form") return;
    let alive = true;

    setOtherIncompleteLots([]);

    const run = async () => {
      setLookupLoading(true);
      setLookupError(null);
      setLookup(null);
      draftKeyRef.current = null;
      splitDraftKeyRef.current = null;
      setDraftSaveError(null);
      setManualNganId("");
      setSplitEnabled(false);
      setSplitNganId("");
      setSplitSoBanh(0);
      setGhiChuQuet("");
      setLookupFromPack(false);
      try {
        let result: ConfirmKienLookup;
        let fromPack = false;
        if (navigator.onLine) {
          try {
            result = await resolveKienForConfirm(factoryId, maLo, kien, qrCsr);
          } catch {
            // Không tới được server (mạng chập chờn dù onLine=true) ⇒ tra bằng gói tải sẵn.
            result = buildOfflineLookup(maLo, kien, qrCsr);
            fromPack = true;
          }
        } else {
          result = buildOfflineLookup(maLo, kien, qrCsr);
          fromPack = true;
        }
        if (!alive) return;
        // Quét cho lò sấy Mủ tạp mà ra tem Mủ nước ⇒ báo ngay, không cho lưu
        if (dryerScanRef.current && result.loaiCsr && (result.dayChuyen || dayChuyenForCsr(result.loaiCsr, grade)) !== "Mủ tạp") {
          setLookupError(tt("dryerWrongLine", { lo: `${maLo} · ${result.loaiCsr}` }));
          return;
        }
        setLookup(result);
        setLookupFromPack(fromPack);
        if (
          result.status === "predicted" ||
          result.status === "partial" ||
          result.status === "partial_kien" ||
          result.status === "offline_unknown"
        ) {
          const baseRem = result.status === "partial_kien" ? Math.max(0, result.remainingBanh ?? 0) : (result.remainingBanh ?? result.maxPerKien ?? 36);
          const initialMax = result.latexConstraint?.isLatex && result.nganId
            ? result.latexConstraint.maxBanhForTank
            : baseRem;
          // Quét cho lò: ca = ca đang chạy ở lò; bành lô khác trong thùng thường chỉ 1
          const forDryer = dryerScanRef.current;
          setSoBanh(initialMax <= 0 ? 0 : forDryer?.box ? 1 : initialMax);
          setNgaySx(getDefaultNgaySx(new Date()));
          setCa(forDryer?.ca ?? getDefaultCa());
          setBoc(result.existingLotBoc || result.boc || "");
          setPallet(result.pallet || []);
          setNap("");
          setChiThi(result.chiThi || "");
          // Mã nguồn gốc tự động điền theo hồ/ngăn hoặc hậu tố (chỉ đọc trên màn quét).
          const resolvedOrigin =
            result.autoOriginCode !== undefined
              ? result.autoOriginCode
              : result.isNewLot
                ? defaultLotNoteForMaLo(maLo, suffixRowsRef.current)
                : (result.ghiChu || "");
          setGhiChu(resolvedOrigin);
          setGhiChuQuet("");
          // Chuẩn bị gợi ý hồ thứ 2 nếu kiện có phân bổ nối tiếp sẵn trong kien_allocations.
          if (result.latexConstraint?.suggestedSecondTankId) {
            setSplitNganId(result.latexConstraint.suggestedSecondTankId);
          }
          // Quét bổ sung kiện đã có nắp ⇒ điền sẵn nắp đang có của đúng kiện (vẫn đổi/bỏ được).
          if (result.status === "partial_kien") {
            const kienKey = kien.toLowerCase() as NapKien;
            void loadMergedLotNapState(factoryId, maLo.trim(), result.loaiCsr)
              .then((st) => {
                const existing = st.sent[kienKey] || st.drafts[kienKey] || "";
                if (alive && existing) setNap((cur) => cur || existing);
              })
              .catch(() => {});
          }
          if (!result.nganId || result.latexConstraint?.canShowSplitTank) {
            if (fromPack) {
              setActiveNgans(
                (offline.pack?.ngans || []).filter(
                  (n) => !result.dayChuyen || ((n.loai_nl || "").toLowerCase().includes("nước") ? "Mủ nước" : "Mủ tạp") === result.dayChuyen,
                ),
              );
            } else {
              // Tải nền — không giữ spinner chờ danh sách ngăn (2026-12-16: màn quét chậm).
              setActiveNgans([]);
              void loadActiveNgansForFactory(factoryId, result.dayChuyen)
                .then((ngans) => {
                  if (alive) setActiveNgans(ngans);
                })
                .catch(() => {});
            }
          }
        }
        // Cảnh báo lô khác cùng chủng loại còn dở dang — không chặn thao tác, không đợi trước khi
        // hạ lookupLoading (chạy độc lập, có thể trễ hơn 1 nhịp so với form chính).
        if (!fromPack && result.status !== "not_found" && result.loaiCsr) {
          checkOtherIncompleteLotsForCategory(factoryId, result.loaiCsr, maLo)
            .then((rows) => {
              if (alive) setOtherIncompleteLots(rows);
            })
            .catch(() => {});
        }
      } catch (err) {
        if (alive) setLookupError(err instanceof Error ? err.message : "Lỗi không xác định");
      } finally {
        if (alive) setLookupLoading(false);
      }
    };
    void run();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [factoryId, maLo, kien, qrCsr, view]);

  const bocOptions = useMemo(() => {
    if (!lookup?.loaiCsr) return [];
    return getBocsForLoaiCSR(lookup.dayChuyen || "Mủ tạp", lookup.loaiCsr, packaging);
  }, [lookup?.dayChuyen, lookup?.loaiCsr, packaging]);

  const effectiveNganId = lookup?.nganId || manualNganId || "";

  const maxPerKien = lookup?.maxPerKien || 36;
  const loaiBanhNum = Math.max(0.01, Number(lookup?.loaiBanh) || 35);
  const kienRemaining = lookup?.status === "partial_kien"
    ? Math.max(0, lookup.remainingBanh ?? maxPerKien)
    : Math.max(0, lookup?.remainingBanh ?? maxPerKien);

  // Trần bành thực tế cho Hồ/Ngăn hiện tại:
  // - Mủ nước (hồ đã xác định): bị khóa theo 105% quy khô còn lại của hồ & kien_allocations (không nhập quá dự kiến).
  // - Mủ nước (chọn tay hồ tiếp theo khi needsManualNextTank / !lookup.nganId): bị khóa theo remainingKg của hồ chọn.
  // - Mủ tạp: giữ nguyên theo kienRemaining.
  const manualNganObj = useMemo(
    () => (manualNganId ? activeNgans.find((n) => n.id === manualNganId) ?? null : null),
    [activeNgans, manualNganId],
  );
  const manualTankMaxBanh = useMemo(() => {
    if (!manualNganObj || !lookup?.latexConstraint?.isLatex) return kienRemaining;
    if (manualNganObj.remainingKg === undefined) return kienRemaining;
    return Math.min(kienRemaining, Math.max(0, Math.floor((manualNganObj.remainingKg + 1e-6) / loaiBanhNum)));
  }, [manualNganObj, lookup?.latexConstraint?.isLatex, kienRemaining, loaiBanhNum]);

  const stepperMax = lookup?.latexConstraint?.isLatex
    ? lookup.nganId
      ? lookup.latexConstraint.maxBanhForTank
      : manualTankMaxBanh
    : kienRemaining;

  // Danh sách hồ Mủ nước hợp lệ cho phần tách sang hồ thứ 2 (loại trừ hồ hiện tại, chỉ lấy hồ còn quy khô > 0).
  const splitCandidateTanks = useMemo(
    () => activeNgans.filter((n) => n.id !== effectiveNganId && (n.remainingKg === undefined || n.remainingKg >= loaiBanhNum - 1e-6)),
    [activeNgans, effectiveNganId, loaiBanhNum],
  );
  const selectedSplitTank = useMemo(
    () => splitCandidateTanks.find((n) => n.id === splitNganId) ?? null,
    [splitCandidateTanks, splitNganId],
  );
  const splitTankCapBanh = useMemo(() => {
    if (!selectedSplitTank) return 0;
    const byKg =
      selectedSplitTank.remainingKg !== undefined
        ? Math.max(0, Math.floor((selectedSplitTank.remainingKg + 1e-6) / loaiBanhNum))
        : kienRemaining;
    const byAlloc =
      lookup?.latexConstraint?.suggestedSecondTankId === selectedSplitTank.id &&
      lookup.latexConstraint.suggestedSecondTankBanh !== null
        ? lookup.latexConstraint.suggestedSecondTankBanh
        : kienRemaining;
    return Math.min(byKg, byAlloc);
  }, [selectedSplitTank, loaiBanhNum, kienRemaining, lookup?.latexConstraint]);
  const splitMaxBanh = Math.max(0, Math.min(kienRemaining - soBanh, splitTankCapBanh));

  // Tự kẹp splitSoBanh khi người dùng thay đổi soBanh hồ 1 hoặc đổi hồ thứ 2
  useEffect(() => {
    if (!splitEnabled) return;
    setSplitSoBanh((prev) => {
      if (splitMaxBanh <= 0) return 0;
      if (prev <= 0 || prev > splitMaxBanh) return splitMaxBanh;
      return prev;
    });
  }, [splitEnabled, splitMaxBanh]);

  // Khi chọn tay hồ tiếp theo (needsManualNextTank / !lookup.nganId), tự gợi ý số bành theo trần QK của hồ đó
  useEffect(() => {
    if (!lookup || lookup.nganId || !manualNganId || !lookup.latexConstraint?.isLatex) return;
    setSoBanh(manualTankMaxBanh > 0 ? manualTankMaxBanh : 0);
  }, [lookup, manualNganId, manualTankMaxBanh]);

  // Kiện đang nhập là lần thứ 2+ (top-up dở dang) — Ca SX/Số chỉ thị/Ngày SX được phép khác lần
  // trước, nhưng Bọc/Loại pallet BẮT BUỘC đồng nhất với chính kiện đó (không phải toàn lô — xem
  // ConfirmKienLookup trong confirm/actions.ts). So khớp bằng tập hợp, không phân biệt thứ tự.
  const bocMismatch =
    lookup?.status === "partial_kien" && !!lookup.existingKienBoc && boc !== lookup.existingKienBoc;
  const palletMismatch =
    lookup?.status === "partial_kien" &&
    !!lookup.existingKienPallet &&
    lookup.existingKienPallet.length > 0 &&
    !sameStringSet(pallet, lookup.existingKienPallet);
  const kienMismatch = bocMismatch || palletMismatch;

  // Kiểm tra tính đồng nhất của toàn lô: Nếu kiện A chủng loại gì, loại bọc gì, loại bành gì thì
  // các kiện còn lại khác KHÔNG THỂ LƯU.
  const lotCsrMismatch = !!lookup?.existingLotCsr && !!lookup.loaiCsr && lookup.loaiCsr !== lookup.existingLotCsr;
  const lotBanhMismatch =
    !!lookup?.existingLotBanh &&
    !!lookup.loaiBanh &&
    Number(lookup.loaiBanh) !== Number(lookup.existingLotBanh);
  const lotBocMismatch = !!lookup?.existingLotBoc && !!boc && boc !== lookup.existingLotBoc;
  const lotPropsMismatch = lotCsrMismatch || lotBanhMismatch || lotBocMismatch;

  const resetToKienValue = () => {
    if (!lookup) return;
    if (lookup.existingKienBoc) setBoc(lookup.existingKienBoc);
    if (lookup.existingKienPallet) setPallet(lookup.existingKienPallet);
  };

  const resetToLotValue = () => {
    if (!lookup) return;
    if (lookup.existingLotBoc) setBoc(lookup.existingLotBoc);
  };

  // Điều kiện cho phép "Lưu tạm" — chỉ check field bắt buộc + !kienMismatch + !lotPropsMismatch,
  // KHÔNG check tồn kho/capacity (110% ngăn) vì đó là validate atomic dành riêng cho lúc "Gửi tất cả"
  // qua RPC submit_confirm_draft_batch (xem confirm/actions.ts).
  const splitValid =
    !splitEnabled ||
    (!!splitNganId &&
      splitNganId !== effectiveNganId &&
      splitSoBanh > 0 &&
      splitSoBanh <= splitMaxBanh &&
      soBanh + splitSoBanh <= kienRemaining);
  const primaryBanhValid = splitEnabled
    ? (soBanh >= 0 && soBanh <= stepperMax && soBanh + splitSoBanh > 0)
    : (soBanh > 0 && soBanh <= stepperMax);

  const canSaveDraft =
    !!lookup &&
    (lookup.status === "predicted" ||
      lookup.status === "partial" ||
      lookup.status === "partial_kien" ||
      lookup.status === "offline_unknown") &&
    !!effectiveNganId &&
    primaryBanhValid &&
    splitValid &&
    !!ngaySx &&
    !!ca &&
    !!boc &&
    pallet.length > 0 &&
    !kienMismatch &&
    !lotPropsMismatch;

  const handleDecoded = useCallback(
    (text: string) => {
      const parsed = parseScannedQr(text);
      if (!parsed) {
        setScanError(tt("scanInvalid"));
        return;
      }
      if (parsed.f && factoryId && parsed.f !== factoryId) {
        setScanError(tt("saiNhaMayMsg"));
        return;
      }
      setScanError(null);
      setMaLo(parsed.lo);
      setQrCsr(parsed.csr ?? null);
      setKien(parsed.kien);
      setView("form");
    },
    [factoryId, tt],
  );

  // "Lưu tạm" — thay cho gửi ngay: ghi 1 nháp rẻ (không validate tồn kho/capacity), cho phép quét
  // liên tục nhiều kiện rồi mới "Gửi tất cả" 1 lần từ Hub (xem saveDraftKien, submitConfirmDraftBatch).
  const handleSaveDraft = async () => {
    if (!factoryId || !lookup || !currentUser) return;
    // Bành lô khác: lò phải nhận nháp ngay để gán vào thùng ⇒ gửi thẳng, không qua hàng đợi trên máy
    const dryerManual = !!dryerScanRef.current?.box;
    if (dryerManual && !navigator.onLine) {
      setDraftSaveError(tt("dryerOtherNeedNet"));
      return;
    }
    // Mất mạng: kiểm khoá ca theo gói tải sẵn (server kiểm lại khi đồng bộ; admin vẫn được lưu).
    if (!isOnline && !isAdmin && offline.pack?.lockedShifts.includes(`${ngaySx}|${ca}`)) {
      setDraftSaveError(tt("offlineShiftLocked", { ngay: ngaySx, ca }));
      return;
    }
    // GĐ3B: cảnh báo (không chặn) lô sẽ có quá MAX_NAP_PER_LOT nắp — tính cả giao dịch đã gửi, nháp
    // chưa gửi (mọi người) và kiện của chính máy này đang chờ đồng bộ.
    if (effectiveNap) {
      const code = maLo.trim();
      const merged = await loadMergedLotNapState(factoryId, code, lookup?.loaiCsr || qrCsr);
      const total = lotNapTotalAfter(merged, { [kien.toLowerCase() as NapKien]: effectiveNap });
      if (total > MAX_NAP_PER_LOT && !(await confirmNap([tt("napOverLimitLine", { lo: code, n: total })]))) {
        return;
      }
    }
    setSavingDraft(true);
    setDraftSaveError(null);
    try {
      if (!draftKeyRef.current) draftKeyRef.current = crypto.randomUUID();
      if (splitEnabled && !splitDraftKeyRef.current) splitDraftKeyRef.current = crypto.randomUUID();

      const finishSaved = (message: string) => {
        const forDryer = dryerScanRef.current;
        const savedId = draftKeyRef.current;
        if (forDryer) {
          const key = crypto.randomUUID();
          setDryerTask(forDryer.box && savedId ? { key, t: "manual", id: savedId, box: forDryer.box } : { key, t: "sync" });
        }
        draftKeyRef.current = null;
        splitDraftKeyRef.current = null;
        setToast({ message, variant: "success" });
        if (trimmedNoteQuet) rememberNote(trimmedNoteQuet);
        if (!assignedCa) storeCa(ca);
        leaveScan();
      };

      const manualNgan = activeNgans.find((n) => n.id === effectiveNganId);
      const trimmedNoteQuet = ghiChuQuet.trim() || null;
      const originToSave = lookup.isNewLot ? (ghiChu.trim() || null) : null;

      type EntryToSave = {
        id: string;
        nganId: string;
        nganMa: string | null;
        nganTen: string | null;
        soBanh: number;
        nap: string | null;
        isTankSplit: boolean;
      };
      const entriesToSave: EntryToSave[] = [];
      if (soBanh > 0) {
        entriesToSave.push({
          id: draftKeyRef.current,
          nganId: effectiveNganId,
          nganMa: lookup.nganId ? lookup.nganMa : manualNgan?.ma_ngan ?? null,
          nganTen: lookup.nganId ? lookup.nganTen : manualNgan?.ten_ngan ?? null,
          soBanh,
          nap: effectiveNap || null,
          isTankSplit: !!lookup.needsManualNextTank,
        });
      }
      if (splitEnabled && splitSoBanh > 0 && splitNganId) {
        const tank2 = splitCandidateTanks.find((n) => n.id === splitNganId);
        entriesToSave.push({
          id: splitDraftKeyRef.current || crypto.randomUUID(),
          nganId: splitNganId,
          nganMa: tank2?.ma_ngan ?? null,
          nganTen: tank2?.ten_ngan ?? null,
          soBanh: splitSoBanh,
          nap: entriesToSave.length === 0 ? (effectiveNap || null) : null,
          isTankSplit: true,
        });
      }
      if (entriesToSave.length === 0) {
        setDraftSaveError("Số bành phải lớn hơn 0.");
        return;
      }

      // Ghi vào hàng đợi trên máy TRƯỚC (tab chết giữa chừng cũng không mất), rồi có mạng thì gửi ngay.
      if (offline.available && !dryerManual) {
        let allAlreadySaved = true;
        let savedAnyOffline = false;
        for (const entry of entriesToSave) {
          const item = await offline.enqueue({
            id: entry.id,
            factoryId,
            maLo: maLo.trim(),
            kien,
            isNewLot: lookup.isNewLot,
            nganId: entry.nganId,
            nganMa: entry.nganMa,
            nganTen: entry.nganTen,
            loaiCsr: lookup.loaiCsr || "",
            loaiBanh: Number(lookup.loaiBanh) || 35,
            dayChuyen: lookup.dayChuyen,
            soBanh: entry.soBanh,
            ngaySx,
            ca,
            boc,
            pallet,
            chiThi: chiThi || null,
            tham: lookup.tham,
            ghiChu: originToSave,
            ghiChuQuet: trimmedNoteQuet,
            isTankSplit: entry.isTankSplit,
            nap: entry.nap,
            unverified: lookup.status === "offline_unknown",
          });
          if (!item) {
            setDraftSaveError(tt("queueSaveFailed"));
            return;
          }
          if (!navigator.onLine) {
            savedAnyOffline = true;
            continue;
          }
          const outcome = await offline.sendNow(item);
          if (outcome.kind === "ok") {
            if (!outcome.alreadySaved) allAlreadySaved = false;
          } else if (outcome.kind === "error") {
            await offline.removeItem(item.id);
            setDraftSaveError(outcome.error);
            return;
          } else {
            savedAnyOffline = true;
          }
        }
        if (savedAnyOffline) {
          finishSaved(tt("queueSavedOffline"));
        } else {
          finishSaved(allAlreadySaved ? tt("daLuuTamTruocDo") : tt("daLuuTamThanhCong"));
        }
        return;
      }
      if (!navigator.onLine) {
        setDraftSaveError(tt("queueSaveFailed"));
        return;
      }

      // IndexedDB không dùng được (WebView chặn...) ⇒ gửi thẳng như trước.
      const session = await getFreshAuthSession();
      let allAlreadySaved = true;
      for (const entry of entriesToSave) {
        const result = await saveDraftKien({
          draftId: entry.id,
          accessToken: session?.access_token ?? null,
          factoryId,
          maLo,
          kien,
          isNewLot: lookup.isNewLot,
          nganId: entry.nganId,
          loaiCsr: lookup.loaiCsr || "",
          loaiBanh: Number(lookup.loaiBanh) || 35,
          dayChuyen: lookup.dayChuyen,
          soBanh: entry.soBanh,
          ngaySx,
          ca,
          boc,
          pallet,
          chiThi,
          tham: lookup.tham,
          ghiChu: originToSave,
          ghiChuQuet: trimmedNoteQuet,
          isTankSplit: entry.isTankSplit,
          dryerManual,
          nap: entry.nap,
        });
        if (!result.success) {
          setDraftSaveError(result.error);
          return;
        }
        if (!result.alreadySaved) allAlreadySaved = false;
      }
      finishSaved(allAlreadySaved ? tt("daLuuTamTruocDo") : tt("daLuuTamThanhCong"));
    } catch (err) {
      setDraftSaveError(err instanceof Error ? err.message : "Lỗi không xác định");
    } finally {
      setSavingDraft(false);
    }
  };

  // Nhận cả 1 hoặc nhiều draftId cùng lúc — dòng đã gộp trong "Đang chờ gửi" (cùng lô + pallet +
  // loại bành + chủng loại + bọc) xóa nguyên nhóm chỉ bằng 1 lần bấm.
  const handleDeleteDraft = async (draftIds: string[]) => {
    if (!currentUser || draftIds.length === 0) return;
    setDeletingDraftId(draftIds[0]);
    try {
      const token = (await getFreshAuthSession())?.access_token ?? null;
      for (const draftId of draftIds) {
        if (!factoryId) return;
        const result = await deleteDraft(token, factoryId, draftId);
        if (!result.success) {
          setPendingDraftsError(result.error);
          return;
        }
      }
      await refreshPendingDrafts();
    } catch (err) {
      setPendingDraftsError(err instanceof Error ? err.message : "Lỗi không xác định khi xóa nháp.");
    } finally {
      setDeletingDraftId(null);
    }
  };

  const openEditDraft = (draft: ConfirmDraftRow) => {
    setDraftEditError(null);
    setEditingDraft(draft);
  };

  const handleSaveEditDraft = async (input: {
    nganId: string;
    ca: string;
    ngaySx: string;
    soBanh: number;
    boc: string;
    pallet: string[];
    chiThi: string;
    nap: string;
    ghiChuQuet: string;
  }) => {
    if (!factoryId || !currentUser || !editingDraft) return;
    setDraftEditSaving(true);
    setDraftEditError(null);
    try {
      const session = await getFreshAuthSession();
      const result = await updateDraftKien({
        draftId: editingDraft.id,
        factoryId,
        accessToken: session?.access_token ?? null,
        nganId: input.nganId,
        soBanh: input.soBanh,
        ngaySx: input.ngaySx,
        ca: input.ca,
        boc: input.boc,
        pallet: input.pallet,
        chiThi: input.chiThi || null,
        tham: editingDraft.tham,
        ghiChu: editingDraft.ghiChu,
        ghiChuQuet: input.ghiChuQuet.trim() || null,
        nap: input.nap || null,
      });
      if (!result.success) {
        setDraftEditError(result.error);
        return;
      }
      setEditingDraft(null);
      setToast({ message: tt("editSave"), variant: "success" });
      await refreshPendingDrafts();
    } catch (err) {
      setDraftEditError(err instanceof Error ? err.message : tt("editSaveError"));
    } finally {
      setDraftEditSaving(false);
    }
  };

  // "Gửi tất cả" — validate + ghi atomic toàn bộ nháp qua submitConfirmDraftBatch. All-or-nothing:
  // 1 nháp lỗi thì hiện đúng 1 message lỗi, giữ nguyên toàn bộ danh sách nháp để sửa/xóa rồi thử lại.
  const handleSubmitAllDrafts = async () => {
    if (!factoryId || !currentUser || latexDrafts.length === 0) return;
    if (!navigator.onLine || offline.queue.length > 0) return;
    setSubmittingBatch(true);
    setSubmitBatchError(null);
    try {
      const result = await submitConfirmDraftBatch(
        (await getFreshAuthSession())?.access_token ?? null,
        factoryId,
        latexDrafts.map((d) => d.id),
      );
      if (!result.success) {
        setSubmitBatchError(result.error);
        return;
      }
      const moved = result.nganChanges.map((c) => `${c.maLo} ${c.kien}${c.fromMa ? ` (từ ${c.fromMa})` : ""}`);
      setToast({
        message: moved.length > 0
          ? `${tt("submitAllSuccess", { count: result.count })} · Đã ghi theo ngăn kế hoạch mới: ${moved.join(", ")}`
          : tt("submitAllSuccess", { count: result.count }),
        variant: "success",
      });
      if (result.touchedLots.length > 0) {
        const first = result.touchedLots[0];
        const extra = result.touchedLots.length > 1 ? ` (+${result.touchedLots.length - 1} lô khác)` : "";
        setKpiPrompt({ recordId: first.lotId, recordLabel: `Lô thành phẩm ${first.maLo}${extra}` });
      }
      await Promise.all([refreshPendingDrafts(), refreshHistory()]);
    } catch (err) {
      setSubmitBatchError(err instanceof Error ? err.message : "Lỗi không xác định khi gửi nháp.");
    } finally {
      setSubmittingBatch(false);
    }
  };

  // Ca đang xem có làm Mủ nước không — chỉ khi đó Hub mới cần "Gửi tất cả" và "Kết thúc ca"
  const latexShift = staffLine !== "Mủ tạp" && (staffLine === "Mủ nước" || (attCheckedKey === attKey && !!attStatus?.dayChuyens?.includes("Mủ nước")));
  const latexWork = latexShift || latexDrafts.length > 0 || history.some((h) => (h.dayChuyen || dayChuyenForCsr(h.loaiCsr)) === "Mủ nước");

  // Lò đang chạy đúng ca của kiện vừa Lưu tạm ⇒ đưa vào lò ngay, không cần ai đang mở màn Lò sấy. Mỗi kiện thử 1 lần.
  const ovenTriedRef = useRef(new Set<string>());
  useEffect(() => {
    if (view !== "hub" || !factoryId || !isOnline || !dryerBrief) return;
    const tried = ovenTriedRef.current;
    const fresh = ovenDrafts.filter((d) => d.ca === dryerBrief.ca && !tried.has(d.id));
    if (!fresh.length) return;
    fresh.forEach((d) => tried.add(d.id));
    void (async () => {
      const r = await syncDryer((await getFreshAuthSession())?.access_token ?? null, factoryId).catch(() => null);
      if (r?.ok) await refreshPendingDrafts();
      else fresh.forEach((d) => tried.delete(d.id));
    })();
  }, [view, factoryId, isOnline, dryerBrief, ovenDrafts, refreshPendingDrafts]);

  const userDisplayName = currentUser?.full_name || currentUser?.username || "";

  const handleDeleteEntry = async (entry: ShiftHistoryEntry) => {
    setDeletingId(entry.transactionId);
    try {
      if (!factoryId) return;
      const session = await getFreshAuthSession();
      const result = await deleteShiftHistoryEntry(entry.transactionId, factoryId, session?.access_token ?? null);
      if (!result.success) {
        setHistoryError(result.error);
        setToast({ message: result.error, variant: "error" });
        return;
      }
      setDeleteConfirmId(null);
      await refreshHistory();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Lỗi không xác định khi xóa giao dịch.";
      setHistoryError(message);
      setToast({ message, variant: "error" });
    } finally {
      setDeletingId(null);
    }
  };

  // Mục 2: sửa 1 dòng lịch sử đã gửi. openEditEntry chỉ pre-fill state của modal Sửa (component
  // EditEntryModal quản lý state form riêng, xem bên dưới) — không đụng tới state của form quét.
  const openEditEntry = (entry: ShiftHistoryEntry) => {
    setEditError(null);
    setEditingEntry(entry);
  };

  const handleSaveEdit = async (input: {
    nganId: string;
    ca: string;
    ngaySx: string;
    soBanh: number;
    boc: string;
    pallet: string[];
    chiThi: string;
    tham: string;
    ghiChuQuet: string;
    lyDo: string;
    nap?: string;
  }) => {
    if (!factoryId || !editingEntry) return;
    setEditSaving(true);
    setEditError(null);
    try {
      const session = await getFreshAuthSession();
      const result = await editShiftHistoryEntry({
        transactionId: editingEntry.transactionId,
        factoryId,
        accessToken: session?.access_token ?? null,
        nganId: input.nganId,
        ca: input.ca,
        ngaySx: input.ngaySx,
        soBanh: input.soBanh,
        boc: input.boc || null,
        pallet: input.pallet,
        chiThi: input.chiThi || null,
        tham: input.tham || null,
        ghiChuQuet: input.ghiChuQuet.trim() || null,
        lyDo: input.lyDo,
        ...(input.nap !== undefined ? { nap: input.nap || null } : {}),
      });
      if (!result.success) {
        setEditError(result.error);
        return;
      }
      setEditingEntry(null);
      setToast({ message: tt("editSave"), variant: "success" });
      await refreshHistory();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : tt("editSaveError"));
    } finally {
      setEditSaving(false);
    }
  };

  const resetReportState = () => {
    setReportError(null);
    setReportPreview(null);
    setDailyPreview(null);
    setReportDraft(null);
    setReportLineChoice(null);
  };

  // 2026-12-12: F09 tách Mủ tạp / Mủ nước. Bấm "Phiếu TP" ⇒ ngày chỉ 1 dây chuyền (hoặc có bản cứng gộp cũ) mở luôn;
  // có cả 2 ⇒ hiện 2 nút chọn (`reportLineChoice`). Truyền `pickedLine` = mở đúng phiếu dây chuyền đó.
  const handleGenerateReportNow = async (pickedLine?: string) => {
    if (!factoryId) return;
    resetReportState();
    setReportGenerating("shift");
    try {
      let line = pickedLine || "";
      if (!line) {
        const info = await loadShiftReportLines(factoryId, historyNgay);
        if (info.lines.length === 0) {
          setReportError(tt("endShiftNoData"));
          return;
        }
        if (info.lines.length > 1 && !info.legacy) {
          setReportLineChoice(info.lines);
          return;
        }
        line = info.lines[0];
      }
      // GĐ7b: ngày đã khóa đủ ca → bản cứng (report-bundle.ts).
      const bundle = await openShiftReport(factoryId, historyNgay, line);
      if (!bundle) {
        setReportError(tt("endShiftNoData"));
        return;
      }
      setReportPreview(bundle);
    } catch (err) {
      setReportError(err instanceof Error ? err.message : tt("endShiftReportError"));
    } finally {
      setReportGenerating(null);
    }
  };

  const handleGenerateDailyReport = async () => {
    if (!factoryId) return;
    resetReportState();
    setReportGenerating("daily");
    try {
      const prep = await prepareDailyReport(factoryId, historyNgay);
      if (prep.kind === "empty") {
        setReportError(tt("endShiftNoData"));
        return;
      }
      if (prep.kind === "snapshot") {
        setDailyPreview(prep.bundle);
        return;
      }
      setReportDraft(prep.draft);
    } catch (err) {
      setReportError(err instanceof Error ? err.message : tt("dailyReportError"));
    } finally {
      setReportGenerating(null);
    }
  };

  const handleReportInputsSubmit = async (inputs: DailyReportInputs) => {
    if (!reportDraft) return;
    setReportGenerating("daily");
    setReportError(null);
    try {
      setDailyPreview(await buildDailyReport(reportDraft, inputs));
      setReportDraft(null);
    } catch (err) {
      setReportError(err instanceof Error ? err.message : tt("dailyReportError"));
    } finally {
      setReportGenerating(null);
    }
  };

  // Mục 3 + 7: "Kết thúc ca" giờ có 4 giai đoạn — xem khai báo endShiftPhase ở trên. Bước 1 (bấm
  // "Xác nhận" lần đầu) kiểm tra còn nháp CHƯA gửi trước, rồi mới tới lô dở dang thiếu kiện, trước
  // khi cho phép xuất phiếu.
  const openEndShiftModal = (line = "Mủ nước") => {
    setEndShiftPhase("confirm");
    setEndShiftIncomplete([]);
    setEndShiftLine(line);
    setEndShiftReportPreview(null);
    setEndShiftError(null);
    setEndShiftConfirmOpen(true);
  };

  const proceedGenerateEndShiftReport = async (line: string, ngay = historyNgay, caEnd = historyCa) => {
    if (!factoryId) return;
    setEndShiftGenerating(true);
    setEndShiftError(null);
    try {
      const shift = await loadShiftReport(factoryId, ngay, line);
      if (shift.sections.length === 0) {
        setEndShiftError(tt("endShiftNoData"));
        setEndShiftPhase("confirm");
        return;
      }
      setEndShiftReportPreview(await buildShiftReport(shift));
      setEndShiftPhase("preview");
      // Chấm công GĐ3: ghi giờ kết thúc ca vào phiếu điểm danh ca (mọi dây chuyền) — best-effort, không chặn.
      if (isOnline) {
        void supabase
          .rpc("attendance_close_shift", { p_factory_id: factoryId, p_ngay: ngay, p_ca: caEnd })
          .then(({ error: closeErr }) => {
            if (closeErr) console.warn("Không ghi được giờ kết thúc ca (chấm công):", closeErr.message);
          });
      }
    } catch (err) {
      setEndShiftError(err instanceof Error ? err.message : tt("endShiftReportError"));
      setEndShiftPhase("confirm");
    } finally {
      setEndShiftGenerating(false);
    }
  };

  // Tiếp tục luồng Kết thúc ca SAU KHI đã xử lý xong phần nháp (gửi hết hoặc người dùng chủ động bỏ
  // qua) — kiểm tra lô dở dang thiếu kiện như cũ rồi mới xuất phiếu.
  const continueEndShiftAfterDrafts = async (line: string, ngay = historyNgay, caEnd = historyCa) => {
    if (!factoryId) return;
    setEndShiftGenerating(true);
    setEndShiftError(null);
    try {
      const incomplete = await checkIncompleteLotsForDay(factoryId, ngay, {}, line);
      if (incomplete.length > 0) {
        setEndShiftIncomplete(incomplete);
        setEndShiftPhase("warning");
        setEndShiftGenerating(false);
        return;
      }
      await proceedGenerateEndShiftReport(line, ngay, caEnd);
    } catch (err) {
      setEndShiftError(err instanceof Error ? err.message : tt("endShiftReportError"));
      setEndShiftGenerating(false);
    }
  };

  // Còn kiện trên máy chưa đồng bộ (hoặc đang mất mạng) ⇒ khoá cứng "Gửi tất cả" và "Kết thúc ca"
  // (đã chốt 2026-10-31) — phiếu F09 không được thiếu kiện còn nằm trên máy.
  const sendBlockedReason = !isOnline
    ? tt("blockedOffline")
    : offline.queue.length > 0
      ? tt("blockedByQueue", { count: offline.queue.length })
      : null;

  const handleEndShiftFirstConfirm = async () => {
    if (sendBlockedReason) {
      setEndShiftError(sendBlockedReason);
      return;
    }
    if (!factoryId) {
      setEndShiftConfirmOpen(false);
      router.push("/dashboard/product");
      return;
    }
    // Mục "Kết thúc ca nên cảnh báo còn nháp chưa gửi": dùng lại state pendingDrafts đã được Hub
    // tự tải (view vẫn là "hub" trong lúc modal này mở) — nếu còn nháp, chặn lại ở giai đoạn riêng
    // trước khi kiểm tra lô dở dang, để tránh xuất phiếu thiếu dữ liệu do quên gửi.
    // Mủ tạp: kiện do lò gửi, kiện còn chờ thuộc ca khác nên không hỏi.
    const line = endShiftLine ?? "Mủ nước";
    if (line === "Mủ nước" && latexDrafts.length > 0) {
      setEndShiftPhase("pendingDrafts");
      return;
    }
    await continueEndShiftAfterDrafts(line);
  };

  // "Gửi nháp ngay" từ giai đoạn cảnh báo còn nháp — gửi xong mới tiếp tục kiểm tra lô dở dang.
  const handleEndShiftSendDraftsAndContinue = async () => {
    if (!factoryId || !currentUser) return;
    setEndShiftGenerating(true);
    setEndShiftError(null);
    try {
      const result = await submitConfirmDraftBatch(
        (await getFreshAuthSession())?.access_token ?? null,
        factoryId,
        latexDrafts.map((d) => d.id),
      );
      if (!result.success) {
        setEndShiftError(result.error);
        setEndShiftGenerating(false);
        return;
      }
      await Promise.all([refreshPendingDrafts(), refreshHistory()]);
      await continueEndShiftAfterDrafts("Mủ nước");
    } catch (err) {
      setEndShiftError(err instanceof Error ? err.message : tt("endShiftReportError"));
      setEndShiftGenerating(false);
    }
  };

  // "Bỏ qua, vẫn kết thúc ca" từ giai đoạn cảnh báo còn nháp — không gửi nháp, tiếp tục như bình
  // thường (dữ liệu trong các nháp bị bỏ qua này sẽ KHÔNG có trong phiếu vì chưa từng ghi vào DB).
  const handleEndShiftIgnoreDraftsAndContinue = async () => {
    await continueEndShiftAfterDrafts("Mủ nước");
  };

  const handleFinishEndShift = () => {
    setEndShiftConfirmOpen(false);
    setEndShiftPhase("confirm");
    setEndShiftReportPreview(null);
    router.push("/dashboard/product");
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-emerald-500 border-t-transparent" />
      </div>
    );
  }

  if (permissionDenied) {
    return <CenteredMessage icon={<AlertTriangle size={28} />} title={tt("khongCoQuyen")} message={tt("khongCoQuyenMsg")} />;
  }

  if (factoryMismatch) {
    return <CenteredMessage icon={<AlertTriangle size={28} />} title={tt("saiNhaMay")} message={tt("saiNhaMayMsg")} />;
  }

  return (
    <div className="min-h-screen bg-slate-100">
      {napBanner}
      {toast && (
        <div
          className={`fixed left-1/2 top-4 z-50 -translate-x-1/2 rounded-xl px-4 py-2 text-sm font-bold text-white shadow-lg ${
            toast.variant === "error" ? "bg-red-600" : "bg-emerald-600"
          }`}
        >
          {toast.message}
        </div>
      )}

      {dryerOpen && factoryId && currentUser && (
        <DryerView
          factoryId={factoryId}
          userId={currentUser.id}
          userName={userDisplayName}
          isAdmin={isAdmin}
          defaultCa={getDefaultCa()}
          lang={lang}
          onLang={switchLang}
          hidden={view !== "dryer"}
          task={dryerTask}
          onBack={() => {
            setDryerOpen(false);
            setView("hub");
          }}
          onScan={(target) => {
            dryerScanRef.current = target;
            setScanError(null);
            setView("scanning");
          }}
          onShiftEnded={({ ca: endedCa, ngaySx: endedNgay }) => {
            // Chốt xong ở lò ⇒ về Hub, mở luôn phần phiếu F09 của đúng ca vừa đóng
            setDryerOpen(false);
            setDryerBrief(null);
            setHistoryNgay(endedNgay);
            setHistoryCa(endedCa);
            setView("hub");
            // Đã xác nhận ở màn lò ⇒ không hỏi lại, kiểm lô dở dang rồi ra phiếu luôn
            openEndShiftModal("Mủ tạp");
            if (!sendBlockedReason) void continueEndShiftAfterDrafts("Mủ tạp", endedNgay, endedCa);
          }}
        />
      )}

      {view === "dryer" ? null : view === "scanning" ? (
        <QrScanner
          onDecoded={handleDecoded}
          onCancel={() => {
            setScanError(null);
            leaveScan();
          }}
          hintText={tt("scanningHint")}
          cancelText={tt("scanCancel")}
          cameraErrorText={tt("cameraError")}
          uploadButtonText={tt("uploadQrImage")}
          uploadScanningText={tt("uploadQrImageScanning")}
          uploadNotFoundText={tt("uploadQrImageNotFound")}
          orDividerText={tt("orDivider")}
          scanError={scanError}
        />
      ) : (
        <>
          <div className="sticky top-0 z-10 border-b border-slate-200 bg-white px-4 py-3 shadow-sm">
            <div className="mb-2 flex justify-end">
              <LangToggle lang={lang} onChange={switchLang} />
            </div>
            <div className="flex items-center gap-3">
              {view === "form" && (
                <button
                  type="button"
                  onClick={leaveScan}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-emerald-700 hover:bg-emerald-50"
                >
                  <ChevronLeft size={22} />
                </button>
              )}
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-lg font-extrabold text-emerald-700">
                  {view === "form" ? tt("formTitle") : tt("appTitle")}
                </h1>
                <p className="truncate text-xs text-slate-500">
                  {view === "form" ? tt("formSubtitle") : tt("appSubtitle")}
                </p>
              </div>
              {currentUser && (
                <div ref={userMenuRef} className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => setUserMenuOpen((v) => !v)}
                    aria-haspopup="menu"
                    aria-expanded={userMenuOpen}
                    className="flex items-center gap-2 rounded-full py-0.5 pl-2 pr-0.5 hover:bg-slate-50"
                  >
                    <div className="text-right">
                      <div className="text-sm font-extrabold leading-tight text-slate-700">{userDisplayName}</div>
                      {/* Chức vụ đúng nguyên văn Cài đặt → Nhân sự; "Trực ca" chỉ khi chưa liên kết nhân sự. */}
                      <div className="text-[11px] font-bold tracking-wide text-amber-600">
                        {chucVu || tt("shiftLabel")}
                      </div>
                    </div>
                    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                      <User size={18} />
                    </div>
                  </button>
                  {userMenuOpen && (
                    <div
                      role="menu"
                      className="absolute right-0 top-full z-50 mt-2 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setUserMenuOpen(false);
                          router.push("/dashboard");
                        }}
                        disabled={!isOnline}
                        className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                      >
                        <LayoutDashboard size={16} />
                        {tt("backToDashboard")}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setUserMenuOpen(false);
                          // Hiện lớp "Đang đăng xuất" ngay sau khi người dùng xác nhận (signOut + chuyển trang
                          // có thể mất vài giây); huỷ hộp xác nhận thì không hiện gì.
                          void logoutWithConfirmQueueCheck(currentUser, () => setLoggingOut(true));
                        }}
                        disabled={loggingOut}
                        className="flex w-full items-center gap-2 border-t border-slate-100 px-4 py-3 text-left text-sm font-semibold text-red-600 hover:bg-red-50"
                      >
                        <LogOut size={16} />
                        {tt("logout")}
                      </button>
                    </div>
                  )}
                </div>
              )}
              {loggingOut &&
                createPortal(
                  <div
                    role="status"
                    aria-live="polite"
                    className="fixed inset-0 z-[200] flex flex-col items-center justify-center gap-3 bg-slate-900/60 text-white"
                  >
                    <Loader2 size={36} className="animate-spin" />
                    <span className="text-base font-semibold">{tt("loggingOut")}</span>
                  </div>,
                  document.body,
                )}
            </div>
            {/* Thanh trạng thái mạng nằm TRONG header dính (tràn lề bằng margin âm) để luôn thấy. */}
            <div className="-mx-4 -mb-3 mt-3 empty:hidden">
              <NetworkStatusBar
                tt={tt}
                online={isOnline}
                queueCount={offline.queue.length}
                syncProgress={offline.syncProgress}
                authExpired={offline.authExpired}
              />
            </div>
          </div>

          <div className="mx-auto max-w-xl px-4 py-5">
            {/* Cảnh báo (không chặn) các lô KHÁC cùng chủng loại còn dở dang — kể cả nháp chưa gửi
                của bất kỳ ai đều được tính, để "ca sau" luôn thấy đúng tiến độ dù cùng ngày hay khác
                ngày với lô đang quét. Hiện xuyên suốt mọi trạng thái của kiện đang quét. */}
            {view === "form" && otherIncompleteLots.length > 0 && (
              <div className="mb-4 rounded-xl border border-sky-300 bg-sky-50 px-3.5 py-3">
                <div className="flex items-start gap-2">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0 text-sky-500" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-extrabold text-sky-800">{tt("otherIncompleteLotsTitle")}</div>
                    <div className="mt-1 space-y-0.5">
                      {otherIncompleteLots.map((lot) => (
                        <div key={lot.maLo} className="text-xs font-semibold text-sky-700">
                          {lot.maLo}:{" "}
                          {lot.missing
                            .map((m) => `${tt("kienLabel")} ${m.kien} (${tt("missingBanhLabel", { missingBanh: m.missingBanh })})`)
                            .join(", ")}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
            {view === "hub" &&
              factoryId &&
              isOnline &&
              latexShift && (
              <div className="mb-3"><LatexTankStrip factoryId={factoryId} user={currentUser} /></div>
            )}
            {view === "hub" ? (
              <HubView
                tt={tt}
                caLabel={caLabel}
                historyNgay={historyNgay}
                historyCa={historyCa}
                onChangeNgay={setHistoryNgay}
                onChangeCa={setHistoryCa}
                history={history}
                historyLoading={historyLoading}
                historyError={historyError}
                shiftLock={shiftLock}
                attendanceMissing={
                  attendanceMissingNow
                    ? tt((attStatus?.offDayChuyens || []).length > 0 ? "caDaBaoNghi" : "chuaDiemDanhCa", {
                        ca: caLabel(historyCa),
                        ngay: historyNgay.split("-").reverse().join("/"),
                      })
                    : null
                }
                attendanceHref={`/dashboard/attendance/shift?ngay=${historyNgay}&ca=${encodeURIComponent(historyCa)}${
                  (attStatus?.offDayChuyens || []).length === 1
                    ? `&dc=${encodeURIComponent((attStatus?.offDayChuyens || [])[0])}`
                    : (attStatus?.dayChuyens || []).length === 1
                      ? `&dc=${encodeURIComponent((attStatus?.dayChuyens || [])[0])}`
                      : ""
                }&from=product`}
                deleteConfirmId={deleteConfirmId}
                deletingId={deletingId}
                onAskDelete={setDeleteConfirmId}
                onCancelDelete={() => setDeleteConfirmId(null)}
                onConfirmDelete={handleDeleteEntry}
                onEdit={openEditEntry}
                reportGenerating={reportGenerating}
                reportError={reportError}
                reportPreview={reportPreview}
                dailyPreview={dailyPreview}
                reportDraft={reportDraft}
                canReportDaily={hasPermission(currentUser, "product.report_daily")}
                onReportInputsSubmit={(inputs) => void handleReportInputsSubmit(inputs)}
                onGenerateReport={() => void handleGenerateReportNow()}
                reportLineChoice={reportLineChoice}
                onPickReportLine={(dc) => void handleGenerateReportNow(dc)}
                onGenerateDailyReport={handleGenerateDailyReport}
                onScan={() => {
                  setScanError(null);
                  setView("scanning");
                }}
                onEndShift={latexWork ? () => openEndShiftModal() : null}
                pendingDrafts={latexDrafts}
                ovenDrafts={ovenDrafts}
                onOpenDryer={() => openDryer()}
                pendingDraftsLoading={pendingDraftsLoading}
                pendingDraftsError={pendingDraftsError}
                deletingDraftId={deletingDraftId}
                onDeleteDraft={handleDeleteDraft}
                onEditDraft={openEditDraft}
                submittingBatch={submittingBatch}
                submitBatchError={submitBatchError}
                onSubmitAllDrafts={handleSubmitAllDrafts}
                factoryId={factoryId}
                kpiPrompt={kpiPrompt}
                onKpiPromptDone={() => setKpiPrompt(null)}
                sendBlockedReason={sendBlockedReason}
                queueSlot={
                  <>
                  <button
                    type="button"
                    onClick={() => openDryer()}
                    className={`mb-3 flex items-center justify-center gap-2 border-orange-300 bg-orange-50 font-extrabold text-orange-900 hover:bg-orange-100 ${
                      latexOnly ? "ml-auto rounded-full border px-3 py-1.5 text-xs" : "w-full rounded-2xl border-2 py-3.5 text-base"
                    }`}
                  >
                    🔥 {tt("dryerButton")}
                    {dryerBrief && (
                      <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-xs font-bold text-white">
                        {tt("dryerRunning", { ca: dryerBrief.ca })}
                      </span>
                    )}
                  </button>
                  {offline.nganNotices.length > 0 && (
                    <div className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">
                      <div className="mb-1 flex items-center justify-between gap-2 font-bold">
                        <span>Kiện quét lúc mất mạng đã được ghi theo ngăn kế hoạch mới</span>
                        <button type="button" onClick={offline.clearNganNotices} className="text-amber-700 underline">
                          Đã hiểu
                        </button>
                      </div>
                      <ul className="list-disc space-y-0.5 pl-4">
                        {offline.nganNotices.map((m, i) => (
                          <li key={i}>{m}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <OfflineQueueCard
                    tt={tt}
                    caLabel={caLabel}
                    queue={offline.queue}
                    online={isOnline}
                    syncing={!!offline.syncProgress}
                    onSyncNow={() => void offline.syncNow()}
                    onEdit={setEditingQueueItem}
                    onDelete={(item) => {
                      if (window.confirm(tt("queueDeleteConfirm"))) void offline.removeItem(item.id);
                    }}
                  />
                  </>
                }
              />
            ) : lookupLoading ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-sm">
                {tt("dangTai")}
              </div>
            ) : lookupError || !lookup ? (
              <>
                <CardMessage icon={<AlertTriangle size={24} className="text-amber-500" />} text={lookupError || "—"} />
                {view === "form" && (
                  <button
                    type="button"
                    onClick={() => setView("scanning")}
                    className="mt-3 w-full rounded-2xl bg-brand-600 py-3.5 text-base font-extrabold text-white"
                  >
                    {tt("scanQr")}
                  </button>
                )}
              </>
            ) : lookup.status === "ambiguous" ? (
              <div className="space-y-4 rounded-2xl border border-amber-200 bg-white p-5 shadow-sm">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle size={20} className="mt-0.5 shrink-0 text-amber-500" />
                  <div>
                    <div className="text-sm font-extrabold text-slate-800">
                      Mã lô {lookup.maLo} có nhiều chủng loại đang mở
                    </div>
                    <p className="mt-0.5 text-xs font-medium text-slate-500">
                      Tem QR cũ không kèm mã chủng loại. Vui lòng chọn đúng chủng loại đang sản xuất:
                    </p>
                  </div>
                </div>
                <div className="space-y-2">
                  {(lookup.ambiguousCandidates || []).map((c) => (
                    <button
                      key={c.loaiCsr}
                      type="button"
                      onClick={() => setQrCsr(c.loaiCsr)}
                      className="flex w-full items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-left transition-colors hover:border-emerald-400 hover:bg-emerald-50"
                    >
                      <div>
                        <div className="text-sm font-extrabold text-slate-800">{c.loaiCsr}</div>
                        <div className="text-xs font-medium text-slate-500">
                          {c.dayChuyen || "—"}
                          {c.nganMa ? ` · Ngăn/Hồ ${c.nganMa}` : ""}
                        </div>
                      </div>
                      <span className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white">
                        Chọn
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : lookup.status === "not_found" ? (
              <CardMessage icon={<AlertTriangle size={24} className="text-red-500" />} text={tt("khongTimThay")} />
            ) : lookup.status === "produced" ? (
              <div className="space-y-4">
                <CardMessage
                  icon={<CheckCircle2 size={24} className="text-emerald-600" />}
                  text={
                    lookup.loaiCsr
                      ? `[${lookup.loaiCsr}] ${tt("daSanXuatRoi", { kien: lookup.kien, maLo: lookup.maLo })}`
                      : tt("daSanXuatRoi", { kien: lookup.kien, maLo: lookup.maLo })
                  }
                />
                <button
                  type="button"
                  onClick={() => {
                    setScanError(null);
                    setView("scanning");
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-3.5 text-base font-extrabold text-white shadow-md transition-all hover:bg-emerald-700"
                >
                  <ScanLine size={20} />
                  {tt("scanAnotherKien")}
                </button>
              </div>
            ) : lookup.status === "drafted_full" ? (
              <div className="space-y-4">
                <CardMessage
                  icon={<Inbox size={24} className="text-amber-500" />}
                  text={tt("kienDaDuNhap", {
                    kien: lookup.kien,
                    maLo: lookup.maLo,
                    max: lookup.maxPerKien ?? 0,
                    by: lookup.pendingDraftBy.join(", ") || "—",
                  })}
                />
                <button
                  type="button"
                  onClick={() => {
                    setScanError(null);
                    setView("scanning");
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-3.5 text-base font-extrabold text-white shadow-md transition-all hover:bg-emerald-700"
                >
                  <ScanLine size={20} />
                  {tt("scanAnotherKien")}
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {lookupFromPack && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs font-semibold text-amber-800">
                    <div>{tt("offlineFormNotice")}</div>
                    {!offline.pack ? (
                      <div className="mt-1">{tt("offlineNoPack")}</div>
                    ) : Date.now() - new Date(offline.pack.generatedAt).getTime() > PACK_STALE_MS ? (
                      <div className="mt-1">
                        {tt("offlinePackStale", { time: formatDMYHMS(new Date(offline.pack.generatedAt)) })}
                      </div>
                    ) : null}
                  </div>
                )}
                {lookup.status === "offline_unknown" && (
                  <div className="space-y-3 rounded-xl border-2 border-amber-400 bg-amber-50 p-3">
                    <div className="flex items-start gap-2 text-sm font-extrabold text-amber-800">
                      <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                      {tt("offlineUnknownTitle")}
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label={tt("offlineChonCsr")}>
                        <select
                          value={lookup.loaiCsr || ""}
                          onChange={(e) =>
                            changeOfflineUnknown(e.target.value, getLoaiBanhOptions(e.target.value, grade)[0])
                          }
                          className={highlightFieldClassAmber}
                        >
                          {offlineCsrOptions.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label={tt("offlineChonBanh")}>
                        <select
                          value={String(lookup.loaiBanh ?? "")}
                          onChange={(e) => changeOfflineUnknown(lookup.loaiCsr || "", Number(e.target.value))}
                          className={highlightFieldClassAmber}
                        >
                          {getLoaiBanhOptions(lookup.loaiCsr || "", grade).map((b) => (
                            <option key={b} value={String(b)}>
                              {b}
                            </option>
                          ))}
                        </select>
                      </Field>
                    </div>
                  </div>
                )}
                <Field label={tt("ngaySanXuat")} icon={<Calendar size={13} />}>
                  {/* Đợt 2: ngày SX khoá theo ngày sản xuất hiện tại (mốc 05:00); chỉ admin nhập bù. */}
                  <input
                    type="date"
                    value={ngaySx}
                    disabled={!isAdmin}
                    title={!isAdmin ? tt("ngaySxKhoa") : undefined}
                    onChange={(e) => setNgaySx(e.target.value)}
                    className={`${highlightFieldClass} disabled:cursor-not-allowed disabled:opacity-80`}
                  />
                  {isAdmin && ngaySx !== getDefaultNgaySx(now) && (
                    <p className="mt-1 text-xs font-semibold text-amber-700">{tt("ngaySxNhapBu")}</p>
                  )}
                </Field>
                <Field label={tt("gioSanXuat")} icon={<Clock size={13} />}>
                  <div className="flex h-[42px] items-center rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm font-semibold text-slate-600">
                    {formatDMYHMS(now)}
                  </div>
                </Field>

                <div className="grid grid-cols-5 gap-3">
                  <div className="col-span-3">
                    <Field label={tt("caSanXuat")} icon={<Sun size={13} />}>
                      <select
                        value={ca}
                        onChange={(e) => setCa(e.target.value)}
                        className={highlightFieldClass}
                      >
                        {CA_OPTS.map((c) => (
                          <option key={c} value={c}>
                            {caLabel(c)}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  <div className="col-span-2">
                    <Field label={tt("chiThi")} icon={<Hash size={13} />}>
                      <input
                        type="text"
                        value={chiThi}
                        onChange={(e) => setChiThi(e.target.value)}
                        className={highlightFieldClass}
                      />
                    </Field>
                  </div>
                </div>

                {/* Thẻ gộp Mã lô + Kiện + Số bành — số bành nhập tay được (xóa/gõ số khác), không
                    chỉ tăng giảm bằng nút +/-. */}
                <div className="rounded-2xl bg-emerald-600 p-5 text-white shadow-md">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wide text-emerald-100">{tt("soLo")}</div>
                      <div className="text-2xl font-extrabold">{lookup.maLo}</div>
                    </div>
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wide text-emerald-100">
                        {tt("kienLabel")}
                      </div>
                      <div className="text-2xl font-extrabold">{lookup.kien}</div>
                    </div>
                  </div>

                  <div className="mt-4 border-t border-white/20 pt-4">
                    <div className="flex items-center gap-1 text-xs font-bold uppercase tracking-wide text-emerald-100">
                      <Package size={12} /> {tt("soBanh")}
                    </div>
                    <div className="mt-1.5 flex items-center justify-center gap-3">
                      <button
                        type="button"
                        onClick={() => setSoBanh((v) => Math.max(0, v - 1))}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/20 hover:bg-white/30"
                      >
                        <Minus size={18} />
                      </button>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={stepperMax}
                        value={soBanh === 0 ? "" : soBanh}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw === "") {
                            setSoBanh(0);
                            return;
                          }
                          const parsed = Math.floor(Number(raw));
                          if (!Number.isFinite(parsed)) return;
                          setSoBanh(Math.max(0, Math.min(stepperMax, parsed)));
                        }}
                        className="w-20 rounded-xl border border-white/30 bg-white/10 py-1.5 text-center text-3xl font-extrabold text-white outline-none focus:border-white [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                      />
                      <button
                        type="button"
                        onClick={() => setSoBanh((v) => Math.min(stepperMax, v + 1))}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/20 hover:bg-white/30"
                      >
                        <Plus size={18} />
                      </button>
                    </div>
                    <div className="mt-1 text-center text-[11px] text-emerald-100">
                      {tt("stepperHint", { max: stepperMax })}
                    </div>
                  </div>
                </div>

                {lookup.status === "partial_kien" && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm font-semibold text-amber-700">
                    {lookup.pendingDraftBanh > 0
                      ? tt("kienDaCoMotPhanWithPending", {
                          kien: lookup.kien,
                          existingBanh: lookup.existingBanh,
                          pendingBanh: lookup.pendingDraftBanh,
                          by: lookup.pendingDraftBy.join(", ") || "—",
                          max: lookup.remainingBanh ?? 0,
                        })
                      : tt("kienDaCoMotPhan", {
                          kien: lookup.kien,
                          existingBanh: lookup.existingBanh,
                          max: lookup.remainingBanh ?? 0,
                        })}
                  </div>
                )}

                {kienMismatch && (
                  <div className="rounded-xl border-2 border-red-300 bg-red-50 px-3.5 py-3">
                    <div className="flex items-start gap-2">
                      <AlertTriangle size={16} className="mt-0.5 shrink-0 text-red-500" />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-extrabold text-red-700">
                          {tt("kienBocPalletMismatchTitle")}
                        </div>
                        <div className="mt-1 text-xs font-semibold text-red-600">
                          {tt("kienBocPalletMismatchBody", {
                            kien: lookup.kien,
                            boc: lookup.existingKienBoc || "—",
                            pallet: (lookup.existingKienPallet || []).join(", ") || "—",
                          })}
                        </div>
                        <button
                          type="button"
                          onClick={resetToKienValue}
                          className="mt-2 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-700"
                        >
                          {tt("resetToKienValue")}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {lotPropsMismatch && (
                  <div className="rounded-xl border-2 border-red-300 bg-red-50 px-3.5 py-3">
                    <div className="flex items-start gap-2">
                      <AlertTriangle size={16} className="mt-0.5 shrink-0 text-red-500" />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-extrabold text-red-700">
                          {tt("lotPropsMismatchTitle")}
                        </div>
                        <div className="mt-1 text-xs font-semibold text-red-600">
                          {tt("lotPropsMismatchBody", {
                            maLo: lookup.maLo,
                            csr: lookup.existingLotCsr || lookup.loaiCsr || "—",
                            boc: lookup.existingLotBoc || "—",
                            banh: lookup.existingLotBanh || lookup.loaiBanh || "—",
                          })}
                        </div>
                        {lotBocMismatch && lookup.existingLotBoc && (
                          <button
                            type="button"
                            onClick={resetToLotValue}
                            className="mt-2 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-700"
                          >
                            {tt("resetToLotValue")}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {!lookup.nganId && (
                  <Field
                    label={
                      lookup.needsManualNextTank
                        ? tt("hoTiepTheo")
                        : tUnit(lang, "chonNganNguon", lookup.dayChuyen === "Mủ nước")
                    }
                    icon={<Warehouse size={13} />}
                  >
                    <select
                      value={manualNganId}
                      onChange={(e) => setManualNganId(e.target.value)}
                      className={highlightFieldClassAmber}
                    >
                      <option value="">{lookup.latexConstraint?.isLatex ? tt("chonHoTiepTheo") : tt("chonNgan")}</option>
                      {activeNgans.map((n) => {
                        const remB =
                          n.remainingKg !== undefined
                            ? Math.max(0, Math.floor((n.remainingKg + 1e-6) / loaiBanhNum))
                            : null;
                        return (
                          <option key={n.id} value={n.id} disabled={remB !== null && remB <= 0}>
                            {n.ma_ngan}
                            {n.ten_ngan ? ` — ${n.ten_ngan}` : ""}
                            {n.remainingKg !== undefined
                              ? ` · còn ${Math.round(n.remainingKg).toLocaleString("vi-VN")} kg (≤ ${remB} bành)`
                              : ""}
                          </option>
                        );
                      })}
                    </select>
                  </Field>
                )}
                {lookup.nganId && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 rounded-xl border-2 border-emerald-200 bg-emerald-50/50 px-3.5 py-3">
                      <Warehouse size={16} className="shrink-0 text-emerald-500" />
                      <span className="text-[15.4px] font-bold text-slate-500">{tt(lookup.dayChuyen === "Mủ nước" ? "hoNguon" : "nganNguon")}: </span>
                      <span className="min-w-0 flex-1 truncate text-[15.4px] font-extrabold text-slate-800">
                        {lookup.nganMa || "—"} {lookup.nganTen ? `— ${lookup.nganTen}` : ""}
                      </span>
                      {lookup.latexConstraint?.canShowSplitTank && (
                        <button
                          type="button"
                          onClick={() => {
                            setSplitEnabled((prev) => {
                              const next = !prev;
                              if (next && !splitNganId) {
                                const sug = lookup.latexConstraint?.suggestedSecondTankId;
                                if (sug && splitCandidateTanks.some((t) => t.id === sug)) {
                                  setSplitNganId(sug);
                                } else if (splitCandidateTanks.length === 1) {
                                  setSplitNganId(splitCandidateTanks[0].id);
                                }
                              }
                              return next;
                            });
                          }}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-extrabold transition-colors ${
                            splitEnabled
                              ? "border border-slate-300 bg-white text-slate-600 hover:bg-slate-100"
                              : "bg-sky-600 text-white shadow-sm hover:bg-sky-700"
                          }`}
                        >
                          <Scissors size={13} />
                          {splitEnabled ? tt("huyTachHo") : tt("tachHo")}
                        </button>
                      )}
                    </div>
                    {lookup.latexConstraint?.isLatex && lookup.latexConstraint.tankRemainingKg !== null && (
                      <div
                        className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                          stepperMax <= 0
                            ? "border-red-300 bg-red-50 text-red-700"
                            : lookup.latexConstraint.canShowSplitTank
                              ? "border-sky-200 bg-sky-50 text-sky-800"
                              : "border-emerald-200 bg-emerald-50/70 text-emerald-800"
                        }`}
                      >
                        {stepperMax <= 0
                          ? tt("hoHetQuyKho", { ho: lookup.nganMa || "—" })
                          : tt("hoConLaiHint", {
                              ho: lookup.nganMa || "—",
                              kg: Math.round(lookup.latexConstraint.tankRemainingKg).toLocaleString("vi-VN"),
                              banh: stepperMax,
                            })}
                      </div>
                    )}
                    {lookup.transferredFromNganMa && (
                      <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800">
                        Đã chuyển ngăn {lookup.transferredFromNganMa} → {lookup.nganMa || "?"} — tem giấy có thể còn ghi ngăn cũ.
                      </div>
                    )}
                    {/* Đổi ngăn chỉ làm ở màn tra cứu nhãn (dòng "Xem chi tiết ngăn nguồn gốc") — 1 lối vào duy nhất. */}
                    {factoryId && (lookup.status === "predicted" || lookup.status === "partial") && (
                      <a
                        href={buildProductLabelLookupPath(factoryId, lookup.maLo, lookup.kien, lookup.loaiCsr)}
                        className="flex items-center gap-1.5 px-1 text-xs font-semibold text-emerald-700 hover:underline"
                      >
                        <ArrowLeftRight size={12} /> {tUnit(lang, "doiNganHuongDan", lookup.dayChuyen === "Mủ nước")}
                      </a>
                    )}
                  </div>
                )}

                {splitEnabled && lookup.latexConstraint?.canShowSplitTank && (
                  <div className="space-y-3 rounded-2xl border-2 border-sky-300 bg-sky-50/70 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-sky-800">
                        <Scissors size={13} /> {tt("hoTiepTheo")}
                      </span>
                      <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-sky-700">
                        {soBanh + splitSoBanh}/{maxPerKien} {tt("banhUnit")}
                      </span>
                    </div>
                    <select
                      value={splitNganId}
                      onChange={(e) => setSplitNganId(e.target.value)}
                      className="w-full rounded-xl border border-sky-300 bg-white px-3 py-2.5 text-sm font-semibold text-slate-800 outline-none focus:border-sky-500"
                    >
                      <option value="">{tt("chonHoTiepTheo")}</option>
                      {splitCandidateTanks.map((n) => {
                        const remB =
                          n.remainingKg !== undefined
                            ? Math.max(0, Math.floor((n.remainingKg + 1e-6) / loaiBanhNum))
                            : null;
                        return (
                          <option key={n.id} value={n.id}>
                            {n.ma_ngan}
                            {n.ten_ngan ? ` — ${n.ten_ngan}` : ""}
                            {n.remainingKg !== undefined
                              ? ` · còn ${Math.round(n.remainingKg).toLocaleString("vi-VN")} kg (≤ ${remB} bành)`
                              : ""}
                          </option>
                        );
                      })}
                    </select>
                    {splitNganId && (
                      <div>
                        <div className="mb-1 text-xs font-bold text-sky-800">{tt("soBanhHo2")}</div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSplitSoBanh((v) => Math.max(0, v - 1))}
                            disabled={splitSoBanh <= 0}
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-300 bg-white font-bold text-sky-700 disabled:opacity-40"
                          >
                            <Minus size={16} />
                          </button>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            max={splitMaxBanh}
                            value={splitSoBanh === 0 ? "" : splitSoBanh}
                            onChange={(e) => {
                              const raw = e.target.value;
                              if (raw === "") {
                                setSplitSoBanh(0);
                                return;
                              }
                              const parsed = Math.floor(Number(raw));
                              if (!Number.isFinite(parsed)) return;
                              setSplitSoBanh(Math.max(0, Math.min(splitMaxBanh, parsed)));
                            }}
                            className="w-20 rounded-xl border border-sky-300 bg-white py-1.5 text-center text-lg font-extrabold text-slate-800 outline-none focus:border-sky-500"
                          />
                          <button
                            type="button"
                            onClick={() => setSplitSoBanh((v) => Math.min(splitMaxBanh, v + 1))}
                            disabled={splitSoBanh >= splitMaxBanh}
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-300 bg-white font-bold text-sky-700 disabled:opacity-40"
                          >
                            <Plus size={16} />
                          </button>
                          <span className="text-xs font-semibold text-sky-700">
                            tối đa {splitMaxBanh} {tt("banhUnit")}
                          </span>
                        </div>
                      </div>
                    )}
                    <p className="text-[11px] font-medium text-sky-700/90">
                      {tt("hoTachHint", { max: kienRemaining })}
                    </p>
                  </div>
                )}

                <Field label={tt("boc")} icon={<Layers size={13} />}>
                  <select
                    value={boc}
                    onChange={(e) => setBoc(e.target.value)}
                    className={highlightFieldClass}
                  >
                    <option value="">{tt("chonBoc")}</option>
                    {bocOptions.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                    {boc && !bocOptions.includes(boc) && <option value={boc}>{boc}</option>}
                  </select>
                </Field>

                {/* Loại pallet: chọn 1, không phải chọn nhiều — click lại pallet đang chọn để bỏ
                    chọn, click pallet khác thì thay thế hoàn toàn lựa chọn cũ. Kiểu dữ liệu vẫn
                    giữ string[] (khớp cột DB TEXT[] và logic so khớp kienMismatch dùng chung với
                    modal sửa lô ở product/page.tsx cho phép nhiều pallet) — chỉ ràng buộc UI ở màn
                    quét QR này còn tối đa 1 phần tử. */}
                <Field label={tt("loaiPallet")} icon={<Boxes size={13} />}>
                  <div className="flex flex-wrap gap-2 rounded-xl border-2 border-emerald-200 bg-emerald-50/40 p-2.5">
                    {mergeWithLegacy(PALLET_OPTS, pallet).map((p) => {
                      const checked = pallet.length === 1 && pallet[0] === p;
                      return (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setPallet(checked ? [] : [p])}
                          className={`rounded-full px-3.5 py-2 text-[13.2px] font-bold transition-colors ${
                            checked
                              ? "bg-emerald-600 text-white shadow-sm"
                              : "bg-white text-slate-600 hover:bg-slate-100"
                          }`}
                        >
                          {palletLabel(lang, p)}
                        </button>
                      );
                    })}
                  </div>
                </Field>

                {needsNap && (
                  <NapSelect
                    components={palletComps}
                    value={nap}
                    onChange={setNap}
                    label={`${tt("napPallet")} — ${tt("kienLabel")} ${kien}`}
                    noneLabel={tt("khongNap")}
                    hint={tt("napHint")}
                  />
                )}

                {!lookup.isNewLot && (
                  <div className="text-xs text-slate-400">{tt("lotExistsNote")}</div>
                )}

                {/* Mã nguồn gốc: tự động điền từ hồ/ngăn hoặc hậu tố, chỉ đọc — không cho gõ bừa vào danh mục required_notes. */}
                <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <Tag size={14} className="shrink-0 text-slate-400" />
                    <span className="text-xs font-bold text-slate-500">{tt("maNguonGoc")}:</span>
                    <span className="truncate text-sm font-extrabold text-slate-800">
                      {ghiChu.trim() || tt("nongTruongDefault")}
                    </span>
                  </div>
                  <span className="shrink-0 rounded-full bg-slate-200/70 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                    {tt("maNguonGocAuto")}
                  </span>
                </div>

                {/* Ghi chú văn bản tự do thật (lưu vào ghi_chu_quet, tách biệt hoàn toàn với Mã nguồn gốc). */}
                <Field label={tt("ghiChu")}>
                  <input
                    type="text"
                    value={ghiChuQuet}
                    onChange={(e) => setGhiChuQuet(e.target.value)}
                    placeholder={tt("ghiChuPlaceholder")}
                    maxLength={240}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-800 outline-none focus:border-emerald-500"
                  />
                  {recentNotes.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {recentNotes.map((n) => (
                        <span
                          key={n}
                          className={`inline-flex max-w-full items-center rounded-full border text-xs font-semibold ${ghiChuQuet.trim() === n ? "border-emerald-500 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-600"}`}
                        >
                          <button type="button" onClick={() => setGhiChuQuet(n)} title={n} className="max-w-[14rem] truncate py-1 pl-2.5 pr-1">
                            {n}
                          </button>
                          <button type="button" onClick={() => forgetNote(n)} aria-label="Xoá" className="py-1 pl-0.5 pr-2 text-slate-400 hover:text-red-500">
                            <XIcon size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </Field>

                {draftSaveError && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-sm font-semibold text-red-600">
                    {draftSaveError}
                  </div>
                )}

                <button
                  type="button"
                  disabled={!canSaveDraft || savingDraft}
                  onClick={handleSaveDraft}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-3.5 text-base font-extrabold text-white shadow-md transition-all hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                >
                  <Save size={20} />
                  {savingDraft ? tt("dangLuu") : tt("luuTam")}
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {endShiftConfirmOpen && (
        <EndShiftConfirmModal
          tt={tt}
          phase={endShiftPhase}
          generating={endShiftGenerating}
          error={endShiftError}
          incomplete={endShiftIncomplete}
          line={endShiftLine}
          pendingDrafts={latexDrafts}
          reportPreview={endShiftReportPreview}
          onCancel={() => {
            if (endShiftGenerating) return;
            setEndShiftConfirmOpen(false);
            setEndShiftError(null);
          }}
          onConfirm={handleEndShiftFirstConfirm}
          onSendDraftsAndContinue={handleEndShiftSendDraftsAndContinue}
          onIgnoreDraftsAndContinue={handleEndShiftIgnoreDraftsAndContinue}
          onProceedAnyway={() => void proceedGenerateEndShiftReport(endShiftLine ?? "Mủ nước")}
          onFinish={handleFinishEndShift}
        />
      )}

      {editingEntry && factoryId && (
        <EditEntryModal
          tt={tt}
          lang={lang}
          caLabel={caLabel}
          factoryId={factoryId}
          entry={editingEntry}
          isAdmin={isAdmin}
          saving={editSaving}
          error={editError}
          onCancel={() => {
            if (editSaving) return;
            setEditingEntry(null);
            setEditError(null);
          }}
          onSave={handleSaveEdit}
        />
      )}

      {editingDraft && factoryId && (
        <EditDraftModal
          tt={tt}
          lang={lang}
          caLabel={caLabel}
          factoryId={factoryId}
          draft={editingDraft}
          canChangeDate={isAdmin}
          saving={draftEditSaving}
          error={draftEditError}
          onCancel={() => {
            if (draftEditSaving) return;
            setEditingDraft(null);
            setDraftEditError(null);
          }}
          onSave={handleSaveEditDraft}
        />
      )}

      {/* Sửa 1 kiện còn trong hàng đợi trên máy — ghi lại IndexedDB, đặt về "Chờ đồng bộ" (có mạng thì
          đồng bộ ngay). Ngăn lấy từ gói tải sẵn nên dùng được cả khi mất mạng. */}
      {editingQueueItem && factoryId && (
        <EditDraftModal
          key={editingQueueItem.id}
          canChangeDate={isAdmin}
          tt={tt}
          lang={lang}
          caLabel={caLabel}
          factoryId={factoryId}
          draft={{
            id: editingQueueItem.id,
            maLo: editingQueueItem.maLo,
            kien: editingQueueItem.kien,
            isNewLot: editingQueueItem.isNewLot,
            nganId: editingQueueItem.nganId,
            nganMa: editingQueueItem.nganMa,
            nganTen: editingQueueItem.nganTen,
            loaiCsr: editingQueueItem.loaiCsr,
            loaiBanh: editingQueueItem.loaiBanh,
            dayChuyen: editingQueueItem.dayChuyen,
            soBanh: editingQueueItem.soBanh,
            soKg: Math.round(editingQueueItem.soBanh * editingQueueItem.loaiBanh * 100) / 100,
            maxPerKien: getLoaiBanhConfig(editingQueueItem.loaiCsr, editingQueueItem.loaiBanh, grade).max_per_kien,
            ngaySx: editingQueueItem.ngaySx,
            ca: editingQueueItem.ca,
            boc: editingQueueItem.boc,
            pallet: editingQueueItem.pallet,
            chiThi: editingQueueItem.chiThi,
            tham: editingQueueItem.tham,
            ghiChu: editingQueueItem.ghiChu,
            ghiChuQuet: editingQueueItem.ghiChuQuet ?? null,
            nap: editingQueueItem.nap ?? null,
            createdAt: editingQueueItem.scannedAt,
          }}
          nganOptionsOverride={offline.pack?.ngans || []}
          palletCompsOverride={offline.pack?.palletComponents}
          saving={false}
          error={null}
          onCancel={() => setEditingQueueItem(null)}
          onSave={(input) => {
            const item = editingQueueItem;
            const ngan = offline.pack?.ngans.find((n) => n.id === input.nganId);
            setEditingQueueItem(null);
            void offline.updateItem({
              ...item,
              ...input,
              chiThi: input.chiThi || null,
              ghiChuQuet: input.ghiChuQuet.trim() || null,
              nganMa: ngan ? ngan.ma_ngan : input.nganId === item.nganId ? item.nganMa : null,
              nganTen: ngan ? ngan.ten_ngan : input.nganId === item.nganId ? item.nganTen : null,
            });
          }}
        />
      )}
    </div>
  );
}

function LangToggle({ lang, onChange }: { lang: Lang; onChange: (l: Lang) => void }) {
  return (
    <div className="inline-flex overflow-hidden rounded-full border border-slate-300 text-xs font-bold">
      {LANG_OPTIONS.map((opt) => (
        <button
          key={opt.code}
          type="button"
          onClick={() => onChange(opt.code)}
          className={`px-3 py-1 transition-colors ${
            lang === opt.code ? "bg-emerald-600 text-white" : "bg-white text-slate-500 hover:bg-slate-100"
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

function Field({ label, icon, children }: { label: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1 text-xs font-bold text-slate-500">
        {icon}
        {label}
      </div>
      {children}
    </div>
  );
}

function CenteredMessage({ icon, title, message }: { icon: React.ReactNode; title: string; message: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-6">
      <div className="max-w-sm rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-md">
        <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-amber-500">
          {icon}
        </div>
        <h2 className="text-lg font-extrabold text-slate-800">{title}</h2>
        <p className="mt-2 text-sm text-slate-500">{message}</p>
      </div>
    </div>
  );
}

function CardMessage({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
      <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-slate-50">{icon}</div>
      <p className="text-sm font-semibold leading-relaxed text-slate-600">{text}</p>
    </div>
  );
}

type PendingDraftGroup = {
  key: string;
  draftIds: string[];
  maLo: string;
  kienLetters: string;
  totalSoBanh: number;
  nganLabel: string;
  caLetters: string;
  ghiChuQuetList: string[];
};

// Dồn các nháp CHƯA gửi cùng lô + pallet + loại bành + chủng loại (CSR) + bọc thành 1 dòng hiển
// thị — mỗi kiện vẫn là 1 draft riêng trong DB (không đổi cách lưu/gửi), chỉ gộp ở tầng hiển thị.
// Ca sản xuất được PHÉP khác nhau giữa các kiện cùng nhóm (đúng rule top-up), nên không nằm trong
// khóa gộp — hiển thị gộp lại dạng "A/B" nếu có nhiều giá trị.
// Giao diện Hub đơn sắc (2026-11-09): icon xám, nút Sửa/Xoá nền slate (Xoá KHÔNG đỏ); màu chỉ ở
// Quét QR (brand), Gửi tất cả (amber), chip trạng thái và Kết thúc ca (rose).
const HUB_ICON_BTN =
  "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500 transition-colors hover:bg-slate-200 hover:text-slate-700 disabled:opacity-50";
const HUB_SECONDARY_BTN =
  "flex min-w-0 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-2 py-2 text-sm font-bold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60";

// Mã ngăn chuẩn rất dài ("N23-M-ĐC-X-10/10/26-27/10/26") ⇒ chỉ hiện đoạn đầu ("N23"); mã nhập tay
// ngắn (BN, 10.2) giữ nguyên. Mã đầy đủ vẫn ở title của dòng.
function shortNganCode(code: string): string {
  const trimmed = code.trim();
  if (!trimmed) return "—";
  return trimmed.split("-")[0] || trimmed;
}

// Dòng phụ dưới mã kiện: icon xám + giá trị, xuống dòng gọn trên màn hẹp.
function HubRowMeta({ items }: { items: { icon: React.ReactNode; label: string; text: string }[] }) {
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500">
      {items.map((it, i) => (
        <span key={i} title={it.label} className="inline-flex min-w-0 items-center gap-1">
          <span className="shrink-0 text-slate-400">{it.icon}</span>
          <span className="truncate">{it.text}</span>
        </span>
      ))}
    </div>
  );
}

function groupPendingDrafts(drafts: ConfirmDraftRow[]): PendingDraftGroup[] {
  const map = new Map<
    string,
    { maLo: string; draftIds: string[]; kienSet: Set<string>; totalSoBanh: number; nganSet: Set<string>; caSet: Set<string>; noteSet: Set<string> }
  >();
  for (const d of drafts) {
    const palletKey = [...(d.pallet || [])].sort().join(",");
    const key = `${d.maLo}||${d.loaiCsr}||${d.loaiBanh}||${d.boc || ""}||${palletKey}||${d.nganId || d.nganMa || ""}||${d.nap || ""}`;
    const noteText = (d.ghiChuQuet || "").trim();
    const existing = map.get(key);
    if (existing) {
      existing.draftIds.push(d.id);
      existing.totalSoBanh += d.soBanh;
      existing.kienSet.add(d.kien);
      if (d.nganMa) existing.nganSet.add(d.nganMa);
      existing.caSet.add(d.ca);
      if (noteText) existing.noteSet.add(noteText);
    } else {
      const noteSet = new Set<string>();
      if (noteText) noteSet.add(noteText);
      map.set(key, {
        maLo: d.maLo,
        draftIds: [d.id],
        kienSet: new Set([d.kien]),
        totalSoBanh: d.soBanh,
        nganSet: new Set(d.nganMa ? [d.nganMa] : []),
        caSet: new Set([d.ca]),
        noteSet,
      });
    }
  }
  return [...map.entries()].map(([key, g]) => ({
    key,
    draftIds: g.draftIds,
    maLo: g.maLo,
    kienLetters: [...g.kienSet].sort().join(", "),
    totalSoBanh: g.totalSoBanh,
    nganLabel: g.nganSet.size > 0 ? [...g.nganSet].join(", ") : "—",
    caLetters: [...g.caSet].sort().join("/"),
    ghiChuQuetList: [...g.noteSet],
  }));
}

function DraftRows({ tt, drafts, deletingDraftId, onDeleteDraft, onEditDraft }: {
  tt: (key: string, vars?: Record<string, string | number>) => string;
  drafts: ConfirmDraftRow[];
  deletingDraftId: string | null;
  onDeleteDraft: (draftIds: string[]) => void;
  onEditDraft: (draft: ConfirmDraftRow) => void;
}) {
  const groups = useMemo(() => groupPendingDrafts(drafts), [drafts]);
  return (
    <div className="space-y-2">
      {groups.map((g) => (
        <div
          key={g.key}
          className="flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2.5 text-sm shadow-sm"
        >
          <div className="min-w-0">
            <div className="truncate font-bold text-slate-800">
              {g.maLo} · {tt("kienLabel")} {g.kienLetters}
            </div>
            <HubRowMeta
              items={[
                { icon: <Weight size={13} />, label: tt("soBanh"), text: `${g.totalSoBanh} ${tt("banhUnit")}` },
                {
                  icon: <Warehouse size={13} />,
                  label: g.nganLabel,
                  text: g.nganLabel
                    .split(", ")
                    .map((n) => shortNganCode(n))
                    .join(", "),
                },
                { icon: <Sun size={13} />, label: tt("caSanXuat"), text: tt("plCaShort", { ca: g.caLetters }) },
              ]}
            />
            {g.ghiChuQuetList.length > 0 && (
              <div className="mt-1 truncate text-[11px] font-medium text-amber-700" title={g.ghiChuQuetList.join("; ")}>
                Ghi chú: {g.ghiChuQuetList.join("; ")}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {/* Sửa chỉ khả dụng khi nhóm hiển thị đúng 1 draft gốc — 1 nhóm gộp nhiều kiện
                không có ý nghĩa 1 form sửa đơn (mỗi kiện có ngăn/số bành/ca riêng). */}
            {g.draftIds.length === 1 && (
              <button
                type="button"
                onClick={() => {
                  const draft = drafts.find((d) => d.id === g.draftIds[0]);
                  if (draft) onEditDraft(draft);
                }}
                title={tt("editEntry")}
                aria-label={tt("editEntry")}
                className={HUB_ICON_BTN}
              >
                <Pencil size={15} />
              </button>
            )}
            <button
              type="button"
              disabled={!!deletingDraftId && g.draftIds.includes(deletingDraftId)}
              onClick={() => onDeleteDraft(g.draftIds)}
              title={tt("deleteEntry")}
              aria-label={tt("deleteEntry")}
              className={HUB_ICON_BTN}
            >
              <Trash2 size={15} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function HubView({
  tt,
  caLabel,
  historyNgay,
  historyCa,
  onChangeNgay,
  onChangeCa,
  history,
  historyLoading,
  historyError,
  shiftLock,
  deleteConfirmId,
  deletingId,
  onAskDelete,
  onCancelDelete,
  onConfirmDelete,
  onEdit,
  reportGenerating,
  reportError,
  reportPreview,
  dailyPreview,
  reportDraft,
  canReportDaily,
  onReportInputsSubmit,
  onGenerateReport,
  reportLineChoice,
  onPickReportLine,
  onGenerateDailyReport,
  onScan,
  onEndShift,
  pendingDrafts,
  ovenDrafts,
  onOpenDryer,
  pendingDraftsLoading,
  pendingDraftsError,
  deletingDraftId,
  onDeleteDraft,
  onEditDraft,
  submittingBatch,
  submitBatchError,
  onSubmitAllDrafts,
  factoryId,
  kpiPrompt,
  onKpiPromptDone,
  sendBlockedReason,
  queueSlot,
  attendanceMissing,
  attendanceHref,
}: {
  /** A2 — Ca đang quét chưa điểm danh ⇒ thông báo + khoá nút quét. null = cho quét. */
  attendanceMissing: string | null;
  /** Link "Điểm danh ngay" — mở màn điểm danh đúng ngày, Ca/Tổ của người đang quét. */
  attendanceHref: string;
  sendBlockedReason: string | null;
  queueSlot: React.ReactNode;
  tt: (key: string, vars?: Record<string, string | number>) => string;
  caLabel: (c: string) => string;
  historyNgay: string;
  historyCa: string;
  onChangeNgay: (v: string) => void;
  onChangeCa: (v: string) => void;
  history: ShiftHistoryEntry[];
  historyLoading: boolean;
  historyError: string | null;
  shiftLock: ShiftLockStatus | null;
  deleteConfirmId: string | null;
  deletingId: string | null;
  onAskDelete: (id: string) => void;
  onCancelDelete: () => void;
  onConfirmDelete: (entry: ShiftHistoryEntry) => void;
  onEdit: (entry: ShiftHistoryEntry) => void;
  reportGenerating: "shift" | "daily" | null;
  reportError: string | null;
  reportPreview: ShiftReportBundle | null;
  dailyPreview: DailyReportBundle | null;
  reportDraft: DailyReportDraft | null;
  canReportDaily: boolean;
  onReportInputsSubmit: (inputs: DailyReportInputs) => void;
  onGenerateReport: () => void;
  /** F09 tách dây chuyền — ngày có cả 2 dây chuyền ⇒ hiện nút chọn. */
  reportLineChoice: string[] | null;
  onPickReportLine: (dayChuyen: string) => void;
  onGenerateDailyReport: () => void;
  onScan: () => void;
  /** null = ca này không làm Mủ nước: ẩn "Đang chờ gửi" + "Kết thúc ca" (Mủ tạp làm ở màn Lò sấy) */
  onEndShift: (() => void) | null;
  /** Nháp Mủ nước */
  pendingDrafts: ConfirmDraftRow[];
  /** Nháp Mủ tạp chưa vào lò */
  ovenDrafts: ConfirmDraftRow[];
  onOpenDryer: () => void;
  pendingDraftsLoading: boolean;
  pendingDraftsError: string | null;
  deletingDraftId: string | null;
  onDeleteDraft: (draftIds: string[]) => void;
  onEditDraft: (draft: ConfirmDraftRow) => void;
  submittingBatch: boolean;
  submitBatchError: string | null;
  onSubmitAllDrafts: () => void;
  factoryId: string | null;
  kpiPrompt: { recordId: string; recordLabel: string } | null;
  onKpiPromptDone: () => void;
}) {
  const draftRows = { tt, deletingDraftId, onDeleteDraft, onEditDraft };
  return (
    <div className="space-y-4">
      {kpiPrompt && (
        <KpiLinkPrompt
          factoryId={factoryId}
          moduleCode="product:create"
          recordId={kpiPrompt.recordId}
          recordLabel={kpiPrompt.recordLabel}
          recordUrl="/dashboard/product"
          onDone={onKpiPromptDone}
        />
      )}
      {attendanceMissing ? (
        // A2 (chốt 2026-11-26): phải điểm danh Ca trước khi quét thành phẩm (không ngoại lệ; mất mạng thì không chặn).
        <div className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 sm:flex-row sm:items-center">
          <p className="flex-1 text-sm font-semibold text-red-700">{attendanceMissing}</p>
          <a
            href={attendanceHref}
            className="shrink-0 rounded-lg bg-red-600 px-3 py-2 text-center text-sm font-bold text-white"
          >
            {tt("diemDanhNgay")}
          </a>
        </div>
      ) : null}
      <button
        type="button"
        onClick={onScan}
        disabled={!!attendanceMissing}
        className="flex w-full items-center justify-center gap-3 rounded-2xl bg-brand-600 py-6 text-lg font-extrabold text-white shadow-md transition-all hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <ScanLine size={26} />
        {tt("scanQr")}
      </button>

      {queueSlot}

      {ovenDrafts.length > 0 && (
        <section aria-label={tt("dryerWaitChip", { count: ovenDrafts.length })} className="rounded-2xl border border-orange-200 bg-orange-50/60 p-4 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-bold text-orange-900">{tt("dryerWaitChip", { count: ovenDrafts.length })}</span>
            <button type="button" onClick={onOpenDryer} className="rounded-lg border border-orange-300 bg-white px-3 py-1.5 text-xs font-bold text-orange-900 hover:bg-orange-100">
              🔥 {tt("dryerOpen")}
            </button>
          </div>
          <DraftRows drafts={ovenDrafts} {...draftRows} />
          <p className="mt-2 text-xs font-medium text-orange-800">{tt("dryerWaitHint")}</p>
        </section>
      )}

      {!onEndShift && pendingDraftsError && <p className="text-center text-xs font-semibold text-red-600">{pendingDraftsError}</p>}
      {onEndShift && <section
        aria-label={tt("pendingDraftsTitle", { count: pendingDrafts.length })}
        className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4 shadow-sm"
      >
        <div className="mb-3 flex items-center gap-2" title={tt("pendingDraftsTitle", { count: pendingDrafts.length })}>
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
            <Inbox size={16} />
          </span>
          <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">
            {tt("pendingChip", { count: pendingDrafts.length })}
          </span>
        </div>

        {pendingDraftsLoading ? (
          <p className="py-3 text-center text-xs text-amber-700">{tt("dangTai")}</p>
        ) : pendingDraftsError ? (
          <p className="py-2 text-center text-xs font-semibold text-red-600">{pendingDraftsError}</p>
        ) : pendingDrafts.length === 0 ? (
          <p className="py-3 text-center text-xs text-amber-700">{tt("noPendingDrafts")}</p>
        ) : (
          <DraftRows drafts={pendingDrafts} {...draftRows} />
        )}

        {submitBatchError && (
          <div className="mt-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-600">
            {submitBatchError}
          </div>
        )}

        <button
          type="button"
          disabled={pendingDrafts.length === 0 || submittingBatch || !!sendBlockedReason}
          onClick={onSubmitAllDrafts}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-amber-600 py-2.5 text-sm font-bold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:bg-slate-300"
        >
          {submittingBatch ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
          {submittingBatch ? tt("submittingAllDrafts") : tt("submitAllDrafts", { count: pendingDrafts.length })}
        </button>
        {sendBlockedReason && pendingDrafts.length > 0 && (
          <p className="mt-1.5 text-center text-[11px] font-semibold text-amber-800">{sendBlockedReason}</p>
        )}
      </section>}

      <section aria-label={tt("sessionLogTitle")} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center gap-2" title={tt("sessionLogTitle")}>
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
            <History size={16} />
          </span>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-700">
            {tt("sentChip", { count: history.length })}
          </span>
        </div>

        <div className="mb-3 grid grid-cols-2 gap-2">
          <label
            title={tt("ngaySanXuat")}
            className="flex min-w-0 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-2.5 focus-within:border-brand-600"
          >
            <Calendar size={15} className="shrink-0 text-slate-400" />
            <input
              type="date"
              aria-label={tt("ngaySanXuat")}
              value={historyNgay}
              onChange={(e) => onChangeNgay(e.target.value)}
              className="min-w-0 flex-1 bg-transparent py-2 text-sm font-semibold text-slate-800 outline-none"
            />
          </label>
          <label
            title={tt("caSanXuat")}
            className="flex min-w-0 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-2.5 focus-within:border-brand-600"
          >
            <Sun size={15} className="shrink-0 text-slate-400" />
            <select
              aria-label={tt("caSanXuat")}
              value={historyCa}
              onChange={(e) => onChangeCa(e.target.value)}
              className="min-w-0 flex-1 bg-transparent py-2 text-sm font-semibold text-slate-800 outline-none"
            >
              {CA_OPTS.map((c) => (
                <option key={c} value={c}>
                  {caLabel(c)}
                </option>
              ))}
            </select>
          </label>
        </div>

        {shiftLock?.isActive && (
          <div className="mb-3 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5">
            <Lock size={14} className="mt-0.5 shrink-0 text-red-500" />
            <p className="text-xs font-semibold text-red-700">
              Ca này đã được phê duyệt bởi {shiftLock.lockedByName} · {formatDMYHMS(new Date(shiftLock.lockedAt))}.
              Liên hệ quản trị viên (module Thành phẩm) để hủy phê duyệt.
            </p>
          </div>
        )}

        {historyLoading ? (
          <p className="py-4 text-center text-xs text-slate-400">{tt("dangTai")}</p>
        ) : historyError ? (
          <p className="py-2 text-center text-xs font-semibold text-red-500">{historyError}</p>
        ) : history.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-400">{tt("noLogYet")}</p>
        ) : (
          <div className="space-y-2">
            {history.map((h) => (
              <div
                key={h.transactionId}
                className="rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5 text-sm"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-bold text-slate-800">
                      {h.maLo} · {tt("kienLabel")} {h.kienLetters || "—"}
                    </div>
                    <HubRowMeta
                      items={[
                        { icon: <Weight size={13} />, label: tt("soBanh"), text: `${h.soBanh} ${tt("banhUnit")}` },
                        { icon: <User size={13} />, label: h.nguoiNhap, text: h.nguoiNhap },
                        { icon: <Clock size={13} />, label: formatHMS(h.createdAt), text: formatHMS(h.createdAt) },
                      ]}
                    />
                    {h.ghiChuQuet && (
                      <div className="mt-1 truncate text-[11px] font-medium text-amber-700" title={h.ghiChuQuet}>
                        Ghi chú: {h.ghiChuQuet}
                      </div>
                    )}
                  </div>
                  {deleteConfirmId === h.transactionId ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={deletingId === h.transactionId}
                        onClick={() => onConfirmDelete(h)}
                        className="rounded-lg bg-red-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-red-700 disabled:opacity-60"
                      >
                        {deletingId === h.transactionId ? "..." : tt("confirmAction")}
                      </button>
                      <button
                        type="button"
                        onClick={onCancelDelete}
                        className="rounded-lg border border-slate-300 px-2 py-1 text-[11px] font-bold text-slate-500 hover:bg-slate-100"
                      >
                        {tt("cancel")}
                      </button>
                    </div>
                  ) : (
                    <div className="flex shrink-0 items-center gap-1">
                      {h.canEdit && (
                        <button
                          type="button"
                          onClick={() => onEdit(h)}
                          className={HUB_ICON_BTN}
                          title={tt("editEntry")}
                          aria-label={tt("editEntry")}
                        >
                          <Pencil size={15} />
                        </button>
                      )}
                      {h.canDelete && (
                        <button
                          type="button"
                          onClick={() => onAskDelete(h.transactionId)}
                          className={HUB_ICON_BTN}
                          title={tt("deleteEntry")}
                          aria-label={tt("deleteEntry")}
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className={`mt-3 grid gap-2 ${canReportDaily ? "grid-cols-2" : "grid-cols-1"}`}>
          <button
            type="button"
            disabled={reportGenerating !== null}
            onClick={onGenerateReport}
            title={tt("viewOrRegenerateReport")}
            className={HUB_SECONDARY_BTN}
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
              {reportGenerating === "shift" ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={15} />}
            </span>
            <span className="min-w-0 leading-tight">{tt("reportShiftShort")}</span>
          </button>
          {canReportDaily && (
            <button
              type="button"
              disabled={reportGenerating !== null}
              onClick={onGenerateDailyReport}
              title={tt("dailyReportButton")}
              className={HUB_SECONDARY_BTN}
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                {reportGenerating === "daily" && !reportDraft ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <ClipboardList size={15} />
                )}
              </span>
              <span className="min-w-0 leading-tight">{tt("dailyReportShort")}</span>
            </button>
          )}
        </div>
        {reportLineChoice && reportLineChoice.length > 1 && (
          <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50 p-2">
            <p className="mb-1.5 text-center text-[11px] font-semibold text-slate-500">{tt("chooseReportLine")}</p>
            <div className="grid grid-cols-2 gap-2">
              {reportLineChoice.map((dc) => (
                <button
                  key={dc}
                  type="button"
                  disabled={reportGenerating !== null}
                  onClick={() => onPickReportLine(dc)}
                  className={HUB_SECONDARY_BTN}
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                    <FileDown size={15} />
                  </span>
                  <span className="min-w-0 leading-tight">
                    F09 · {dc === "Mủ nước" ? tt("lineMuNuoc") : dc === "Mủ tạp" ? tt("lineMuTap") : dc}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="mt-1.5 text-center text-[11px] text-slate-400" title={tt("reportCoversWholeDayHint")}>
          {tt("reportHintShort")}
        </p>
        {reportError && <p className="mt-2 text-center text-xs font-semibold text-red-500">{reportError}</p>}
        {reportDraft && !dailyPreview && (
          <div className="mt-2">
            <DailyReportInputForm
              data={reportDraft.daily}
              submitting={reportGenerating === "daily"}
              notice={reportDraft.notice}
              onSubmit={onReportInputsSubmit}
            />
          </div>
        )}
        {reportPreview && (
          <div className="mt-2">
            <ShiftReportPreviewBar {...reportPreview} />
          </div>
        )}
        {dailyPreview && (
          <div className="mt-2">
            <DailyReportPreviewBar {...dailyPreview} />
          </div>
        )}
      </section>

      {onEndShift && <div className="border-t border-dashed border-slate-300 pt-4">
        <button
          type="button"
          disabled={!!sendBlockedReason}
          onClick={onEndShift}
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-rose-300 bg-rose-50 py-3.5 text-base font-extrabold text-rose-700 transition-all hover:bg-rose-100 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400"
        >
          <Power size={18} />
          {tt("endShift")}
        </button>
        {sendBlockedReason && (
          <p className="mt-1.5 text-center text-[11px] font-semibold text-slate-500">{sendBlockedReason}</p>
        )}
      </div>}
    </div>
  );
}

// Mục 3 + 7: 3 giai đoạn — "confirm" (xác nhận ban đầu), "warning" (lô dở dang thiếu kiện, chờ
// xác nhận rõ ràng "Vẫn kết thúc ca"), "preview" (PDF đã dựng + mở tab xem trước, chờ Chia sẻ/
// Tải/Hoàn tất).
function EndShiftConfirmModal({
  tt,
  phase,
  generating,
  error,
  incomplete,
  line,
  pendingDrafts,
  reportPreview,
  onCancel,
  onConfirm,
  onSendDraftsAndContinue,
  onIgnoreDraftsAndContinue,
  onProceedAnyway,
  onFinish,
}: {
  tt: (key: string, vars?: Record<string, string | number>) => string;
  phase: "confirm" | "pendingDrafts" | "warning" | "preview";
  generating: boolean;
  error: string | null;
  incomplete: LotCompletenessWarning[];
  line: string | null;
  pendingDrafts: ConfirmDraftRow[];
  reportPreview: ShiftReportBundle | null;
  onCancel: () => void;
  onConfirm: () => void;
  onSendDraftsAndContinue: () => void;
  onIgnoreDraftsAndContinue: () => void;
  onProceedAnyway: () => void;
  onFinish: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-6">
      <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl">
        {phase === "confirm" && (
          <>
            <h3 className="text-base font-extrabold text-slate-800">{tt("confirmEndShiftTitle")}</h3>
            <p className="mt-2 text-sm text-slate-500">{tt(generating ? "endShiftGenerating" : "confirmEndShiftMessage")}</p>
            {error && (
              <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-600">
                {error}
              </div>
            )}
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={onCancel}
                disabled={generating}
                className="flex-1 rounded-xl border border-slate-300 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {tt("cancel")}
              </button>
              <button
                type="button"
                onClick={onConfirm}
                disabled={generating}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-red-600 py-2.5 text-sm font-bold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-70"
              >
                {generating && <Loader2 size={16} className="animate-spin" />}
                {generating ? tt("endShiftGenerating") : tt("confirmAction")}
              </button>
            </div>
          </>
        )}

        {phase === "pendingDrafts" && (
          <>
            <div className="flex items-start gap-2">
              <Inbox size={20} className="mt-0.5 shrink-0 text-amber-500" />
              <h3 className="text-base font-extrabold text-slate-800">
                {tt("pendingDraftsBlockingTitle", { count: pendingDrafts.length })}
              </h3>
            </div>
            <p className="mt-2 text-sm text-slate-500">{tt("pendingDraftsBlockingBody")}</p>
            <div className="mt-3 max-h-40 space-y-1 overflow-y-auto rounded-xl border border-amber-200 bg-amber-50 p-2.5">
              {pendingDrafts.map((d) => (
                <div key={d.id} className="text-xs font-semibold text-amber-800">
                  {d.maLo} — {tt("kienLabel")} {d.kien} ({d.soBanh} bành)
                </div>
              ))}
            </div>
            {error && (
              <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-600">
                {error}
              </div>
            )}
            <div className="mt-5 flex flex-col gap-2">
              <button
                type="button"
                onClick={onSendDraftsAndContinue}
                disabled={generating}
                className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-70"
              >
                {generating && <Loader2 size={16} className="animate-spin" />}
                {generating ? tt("endShiftGenerating") : tt("sendDraftsNow")}
              </button>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={onCancel}
                  disabled={generating}
                  className="flex-1 rounded-xl border border-slate-300 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {tt("cancel")}
                </button>
                <button
                  type="button"
                  onClick={onIgnoreDraftsAndContinue}
                  disabled={generating}
                  className="flex-1 rounded-xl border border-red-300 py-2.5 text-sm font-bold text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {tt("endShiftIgnorePending")}
                </button>
              </div>
            </div>
          </>
        )}

        {phase === "warning" && (
          <>
            <div className="flex items-start gap-2">
              <AlertTriangle size={20} className="mt-0.5 shrink-0 text-amber-500" />
              <h3 className="text-base font-extrabold text-slate-800">
                {line
                  ? tt("endShiftIncompleteTitleLine", {
                      count: incomplete.length,
                      line: line === "Mủ nước" ? tt("lineMuNuoc") : line === "Mủ tạp" ? tt("lineMuTap") : line,
                    })
                  : tt("endShiftIncompleteTitle", { count: incomplete.length })}
              </h3>
            </div>
            <p className="mt-2 text-sm text-slate-500">{tt("endShiftIncompleteBody")}</p>
            <div className="mt-3 max-h-40 space-y-1 overflow-y-auto rounded-xl border border-amber-200 bg-amber-50 p-2.5">
              {incomplete.map((w) => (
                <div key={w.lotId} className="text-xs font-semibold text-amber-800">
                  <span className="font-bold">{w.maLo}</span> · {formatBanhKg(w.loaiBanh)} kg ·{" "}
                  {w.loaiCsr.replace(/^(CSR|SVR)/i, "")} — {tt("kienLabel")} {w.missingKien.join(", ")}
                </div>
              ))}
            </div>
            {error && (
              <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-600">
                {error}
              </div>
            )}
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={onCancel}
                disabled={generating}
                className="flex-1 rounded-xl border border-slate-300 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {tt("cancel")}
              </button>
              <button
                type="button"
                onClick={onProceedAnyway}
                disabled={generating}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-red-600 py-2.5 text-sm font-bold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-70"
              >
                {generating && <Loader2 size={16} className="animate-spin" />}
                {generating ? tt("endShiftGenerating") : tt("endShiftProceedAnyway")}
              </button>
            </div>
          </>
        )}

        {phase === "preview" && reportPreview && (
          <>
            <div className="flex items-start gap-2">
              <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-emerald-500" />
              <h3 className="text-base font-extrabold text-slate-800">{tt("endShiftReportReady")}</h3>
            </div>
            <div className="mt-3">
              <ShiftReportPreviewBar {...reportPreview} />
            </div>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={onCancel}
                className="flex-1 rounded-xl border border-slate-300 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50"
              >
                {tt("endShiftStayHere")}
              </button>
              <button
                type="button"
                onClick={onFinish}
                className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700"
              >
                {tt("endShiftFinish")}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function EditEntryModal({
  tt,
  lang,
  caLabel,
  factoryId,
  entry,
  isAdmin,
  saving,
  error,
  onCancel,
  onSave,
}: {
  tt: (key: string, vars?: Record<string, string | number>) => string;
  lang: Lang;
  caLabel: (c: string) => string;
  factoryId: string;
  entry: ShiftHistoryEntry;
  /** Không phải admin: khoá ngày / ngăn / số bành, không hỏi lý do */
  isAdmin: boolean;
  saving: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (input: {
    nganId: string;
    ca: string;
    ngaySx: string;
    soBanh: number;
    boc: string;
    pallet: string[];
    chiThi: string;
    tham: string;
    ghiChuQuet: string;
    lyDo: string;
    nap?: string;
  }) => void;
}) {
  const [nganId, setNganId] = useState(entry.nganId || "");
  const [ca, setCa] = useState(entry.ca);
  const [ngaySx, setNgaySx] = useState(entry.ngaySx);
  const [soBanh, setSoBanh] = useState(entry.soBanh);
  const [boc, setBoc] = useState(entry.boc || "");
  const [pallet, setPallet] = useState<string[]>(entry.pallet || []);
  // GĐ3B: chỉ dòng 1 kiện mới sửa nắp ở đây (dòng nhiều kiện sửa ở trang Thành phẩm).
  const entryKiens = (["a", "b", "c", "d"] as const).filter((k) => entry.kienLetters.toLowerCase().includes(k));
  const singleKien = entryKiens.length === 1 ? entryKiens[0] : null;
  const [nap, setNap] = useState<string>(singleKien ? entry.nap?.[singleKien] || "" : "");
  const [chiThi, setChiThi] = useState(entry.chiThi || "");
  const [tham, setTham] = useState(normalizeTham(entry.tham));
  const [ghiChuQuet, setGhiChuQuet] = useState(entry.ghiChuQuet || "");
  const [lyDo, setLyDo] = useState("");
  const [reasonOpen, setReasonOpen] = useState(false);
  // Danh sách ngăn đang hoạt động để đổi ngăn nguồn — ngăn hiện tại của giao dịch (entry.nganId)
  // luôn được thêm vào đầu danh sách kể cả khi nó không còn "Chờ sản xuất/Đang sản xuất" (đã
  // chuyển "Đã sản xuất"), để không mất lựa chọn hiện tại khi mở modal.
  const [nganOptions, setNganOptions] = useState<ActiveNganOption[]>(
    entry.nganId
      ? [{ id: entry.nganId, ma_ngan: entry.nganMa || "—", ten_ngan: entry.nganTen || "", loai_nl: "" }]
      : [],
  );
  useEffect(() => {
    let alive = true;
    loadActiveNgansForFactory(factoryId)
      .then((list) => {
        if (!alive) return;
        setNganOptions((prev) => {
          const merged = [...list];
          if (entry.nganId && !merged.some((n) => n.id === entry.nganId)) {
            merged.unshift(prev[0] || { id: entry.nganId, ma_ngan: entry.nganMa || "—", ten_ngan: entry.nganTen || "", loai_nl: "" });
          }
          return merged;
        });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [factoryId]);

  const packaging = usePackaging(factoryId);
  const grade = useGradeConfig(factoryId);
  const PALLET_OPTS = useMemo(() => resolvePalletOptions(packaging), [packaging]);
  const palletComps = usePalletComponents(factoryId);
  const isTankLine = (entry.dayChuyen || dayChuyenForCsr(entry.loaiCsr)) === "Mủ nước";
  const bocOptions = useMemo(
    () => mergeWithLegacy(getBocsForLoaiCSR(entry.dayChuyen || "Mủ tạp", entry.loaiCsr, packaging), entry.boc),
    [entry.dayChuyen, entry.loaiCsr, entry.boc, packaging],
  );
  const maxPerKien = useMemo(
    () => getLoaiBanhConfig(entry.loaiCsr, entry.loaiBanh, grade).max_per_kien,
    [entry.loaiCsr, entry.loaiBanh, grade],
  );

  const canSave = !!nganId && soBanh > 0 && (soBanh <= maxPerKien || soBanh === entry.soBanh);
  const lockBanh = entry.isOven || !isAdmin;
  const save = () =>
    onSave({
      nganId,
      ca,
      ngaySx,
      soBanh,
      boc,
      pallet,
      chiThi,
      tham,
      ghiChuQuet,
      lyDo,
      ...(singleKien ? { nap: palletNeedsNap(packaging, palletComps, pallet) ? nap : "" } : {}),
    });
  const lockedCls = "disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4 py-6">
      <div className="max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
        <h3 className="text-base font-extrabold text-slate-800">
          {tt("editEntryTitle")} — {entry.maLo} {entry.kienLetters}
        </h3>

        <div className="mt-4 space-y-3">
          <Field label={tt("ngaySanXuat")} icon={<Calendar size={13} />}>
            <input
              type="date"
              value={ngaySx}
              disabled={!isAdmin}
              onChange={(e) => setNgaySx(e.target.value)}
              className={`${lockedCls} w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500`}
            />
          </Field>
          <div className="grid grid-cols-5 gap-3">
            <div className="col-span-3">
              <Field label={tt("caSanXuat")} icon={<Sun size={13} />}>
                <select
                  value={ca}
                  onChange={(e) => setCa(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
                >
                  {CA_OPTS.map((c) => (
                    <option key={c} value={c}>
                      {caLabel(c)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="col-span-2">
              <Field label={tt("chiThi")} icon={<Hash size={13} />}>
                <input
                  type="text"
                  value={chiThi}
                  onChange={(e) => setChiThi(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
                />
              </Field>
            </div>
          </div>
          <Field label={tt("soBanh")} icon={<Package size={13} />}>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={maxPerKien}
              value={soBanh}
              disabled={lockBanh}
              onChange={(e) => {
                const parsed = Math.floor(Number(e.target.value));
                if (Number.isFinite(parsed)) setSoBanh(Math.max(0, Math.min(maxPerKien, parsed)));
              }}
              className={`${lockedCls} w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500`}
            />
          </Field>
          {entry.isOven && <p className="-mt-1 text-[11px] font-semibold text-slate-500">{tt(ca !== entry.ca ? "ovenCaHint" : "ovenBanhHint")}</p>}
          <Field label={tt("boc")} icon={<Layers size={13} />}>
            <select
              value={boc}
              onChange={(e) => setBoc(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
            >
              <option value="">{tt("chonBoc")}</option>
              {bocOptions.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
              {boc && !bocOptions.includes(boc) && <option value={boc}>{boc}</option>}
            </select>
          </Field>
          <Field label={tt("loaiPallet")} icon={<Boxes size={13} />}>
            <div className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
              {mergeWithLegacy(PALLET_OPTS, pallet).map((p) => {
                const checked = pallet.length === 1 && pallet[0] === p;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPallet(checked ? [] : [p])}
                    className={`rounded-full px-3 py-1.5 text-xs font-bold transition-colors ${
                      checked ? "bg-emerald-600 text-white shadow-sm" : "bg-white text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    {palletLabel(lang, p)}
                  </button>
                );
              })}
            </div>
          </Field>
          {palletNeedsNap(packaging, palletComps, pallet) && !!singleKien && (
            <NapSelect
              components={palletComps}
              value={nap}
              onChange={setNap}
              label={tt("napPallet")}
              noneLabel={tt("khongNap")}
              hint={tt("napHint")}
            />
          )}
          <Field label={tt("tham")} icon={<Layers size={13} />}>
            <select
              value={tham}
              onChange={(e) => setTham(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
            >
              {!tham && <option value="">—</option>}
              {mergeWithLegacy(resolveThamOptions(packaging, entry.dayChuyen, entry.loaiCsr), tham).map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </Field>
          <Field label={tt("ghiChu")} icon={<Pencil size={13} />}>
            <input
              type="text"
              value={ghiChuQuet}
              onChange={(e) => setGhiChuQuet(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
            />
          </Field>
          <Field label={tUnit(lang, "nganNguon", isTankLine)} icon={<Warehouse size={13} />}>
            <select
              value={nganId}
              disabled={!isAdmin}
              onChange={(e) => setNganId(e.target.value)}
              className={`${lockedCls} w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500`}
            >
              <option value="">{tUnit(lang, "chonNgan", isTankLine)}</option>
              {nganOptions.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.ma_ngan} {n.ten_ngan ? `— ${n.ten_ngan}` : ""}
                </option>
              ))}
            </select>
          </Field>
        </div>

        {error && (
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-600">
            {error}
          </div>
        )}

        {reasonOpen ? (
          <div className="mt-5">
            <ReasonConfirmBanner
              value={lyDo}
              onChange={setLyDo}
              onConfirm={save}
              onBack={() => setReasonOpen(false)}
              saving={saving}
              labels={{
                message: tt("editReasonBanner"),
                placeholder: tt("editReasonPlaceholder"),
                confirm: tt("editReasonConfirm"),
                back: tt("editReasonBack"),
                saving: tt("editSaving"),
              }}
            />
          </div>
        ) : (
          <div className="mt-5 flex gap-3">
            <button
              type="button"
              onClick={onCancel}
              disabled={saving}
              className="flex-1 rounded-xl border border-slate-300 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {tt("cancel")}
            </button>
            <button
              type="button"
              disabled={!canSave || saving}
              onClick={() => (isAdmin ? setReasonOpen(true) : save())}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              {tt(saving ? "editSaving" : "editSave")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// Mục 4b (rule 06-module-production.md): sửa 1 nháp CHƯA gửi — mirror gần như y hệt
// EditEntryModal (giao dịch đã gửi thật), chỉ khác nguồn dữ liệu (ConfirmDraftRow thay
// ShiftHistoryEntry) và action gọi (updateDraftKien thay editShiftHistoryEntry).
function EditDraftModal({
  tt,
  lang,
  caLabel,
  factoryId,
  draft,
  saving,
  error,
  onCancel,
  onSave,
  nganOptionsOverride,
  palletCompsOverride,
  canChangeDate,
}: {
  tt: (key: string, vars?: Record<string, string | number>) => string;
  lang: Lang;
  caLabel: (c: string) => string;
  factoryId: string;
  draft: ConfirmDraftRow;
  /** Đợt 2: chỉ admin đổi được ngày SX của nháp (nhập bù). */
  canChangeDate: boolean;
  /** Danh sách ngăn có sẵn (gói tải sẵn) — có thì KHÔNG gọi server, dùng được khi mất mạng. */
  nganOptionsOverride?: ActiveNganOption[];
  /** Mất mạng: thành phần pallet từ gói tải sẵn. */
  palletCompsOverride?: PalletComponentsConfig | null;
  saving: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (input: {
    nganId: string;
    ca: string;
    ngaySx: string;
    soBanh: number;
    boc: string;
    pallet: string[];
    chiThi: string;
    nap: string;
    ghiChuQuet: string;
  }) => void;
}) {
  const [nganId, setNganId] = useState(draft.nganId || "");
  const [ca, setCa] = useState(draft.ca);
  const [ngaySx, setNgaySx] = useState(draft.ngaySx);
  const [soBanh, setSoBanh] = useState(draft.soBanh);
  const [boc, setBoc] = useState(draft.boc || "");
  const [pallet, setPallet] = useState<string[]>(draft.pallet || []);
  const [nap, setNap] = useState<string>(draft.nap || "");
  const [chiThi, setChiThi] = useState(draft.chiThi || "");
  const [ghiChuQuet, setGhiChuQuet] = useState(draft.ghiChuQuet || "");
  const [nganOptions, setNganOptions] = useState<ActiveNganOption[]>(() => {
    const current = draft.nganId
      ? [{ id: draft.nganId, ma_ngan: draft.nganMa || "—", ten_ngan: draft.nganTen || "", loai_nl: "" }]
      : [];
    if (!nganOptionsOverride) return current;
    return [...current.filter((c) => !nganOptionsOverride.some((n) => n.id === c.id)), ...nganOptionsOverride];
  });
  useEffect(() => {
    if (nganOptionsOverride) return;
    let alive = true;
    loadActiveNgansForFactory(factoryId)
      .then((list) => {
        if (!alive) return;
        setNganOptions((prev) => {
          const merged = [...list];
          if (draft.nganId && !merged.some((n) => n.id === draft.nganId)) {
            merged.unshift(prev[0] || { id: draft.nganId, ma_ngan: draft.nganMa || "—", ten_ngan: draft.nganTen || "", loai_nl: "" });
          }
          return merged;
        });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [factoryId]);

  const packaging = usePackaging(factoryId);
  const grade = useGradeConfig(factoryId);
  const PALLET_OPTS = useMemo(() => resolvePalletOptions(packaging), [packaging]);
  const palletComps = usePalletComponents(factoryId, palletCompsOverride);
  const isTankLine = (draft.dayChuyen || dayChuyenForCsr(draft.loaiCsr)) === "Mủ nước";
  const bocOptions = useMemo(
    () => mergeWithLegacy(getBocsForLoaiCSR(draft.dayChuyen || "Mủ tạp", draft.loaiCsr, packaging), draft.boc),
    [draft.dayChuyen, draft.loaiCsr, draft.boc, packaging],
  );
  const maxPerKien = useMemo(
    () => getLoaiBanhConfig(draft.loaiCsr, draft.loaiBanh, grade).max_per_kien,
    [draft.loaiCsr, draft.loaiBanh, grade],
  );

  const canSave = !!nganId && soBanh > 0 && soBanh <= maxPerKien && !!boc && pallet.length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4 py-6">
      <div className="max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
        <h3 className="text-base font-extrabold text-slate-800">
          {tt("editEntryTitle")} — {draft.maLo} {draft.kien}
        </h3>

        <div className="mt-4 space-y-3">
          <Field label={tt("ngaySanXuat")} icon={<Calendar size={13} />}>
            <input
              type="date"
              value={ngaySx}
              disabled={!canChangeDate}
              title={!canChangeDate ? tt("ngaySxKhoa") : undefined}
              onChange={(e) => setNgaySx(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500 disabled:cursor-not-allowed disabled:bg-slate-50"
            />
          </Field>
          <div className="grid grid-cols-5 gap-3">
            <div className="col-span-3">
              <Field label={tt("caSanXuat")} icon={<Sun size={13} />}>
                <select
                  value={ca}
                  onChange={(e) => setCa(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
                >
                  {CA_OPTS.map((c) => (
                    <option key={c} value={c}>
                      {caLabel(c)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="col-span-2">
              <Field label={tt("chiThi")} icon={<Hash size={13} />}>
                <input
                  type="text"
                  value={chiThi}
                  onChange={(e) => setChiThi(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
                />
              </Field>
            </div>
          </div>
          <Field label={tt("soBanh")} icon={<Package size={13} />}>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={maxPerKien}
              value={soBanh}
              onChange={(e) => {
                const parsed = Math.floor(Number(e.target.value));
                if (Number.isFinite(parsed)) setSoBanh(Math.max(0, Math.min(maxPerKien, parsed)));
              }}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
            />
          </Field>
          <Field label={tt("boc")} icon={<Layers size={13} />}>
            <select
              value={boc}
              onChange={(e) => setBoc(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
            >
              <option value="">{tt("chonBoc")}</option>
              {bocOptions.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
              {boc && !bocOptions.includes(boc) && <option value={boc}>{boc}</option>}
            </select>
          </Field>
          <Field label={tt("loaiPallet")} icon={<Boxes size={13} />}>
            <div className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
              {mergeWithLegacy(PALLET_OPTS, pallet).map((p) => {
                const checked = pallet.length === 1 && pallet[0] === p;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPallet(checked ? [] : [p])}
                    className={`rounded-full px-3 py-1.5 text-xs font-bold transition-colors ${
                      checked ? "bg-emerald-600 text-white shadow-sm" : "bg-white text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    {palletLabel(lang, p)}
                  </button>
                );
              })}
            </div>
          </Field>
          {palletNeedsNap(packaging, palletComps, pallet) && true && (
            <NapSelect
              components={palletComps}
              value={nap}
              onChange={setNap}
              label={tt("napPallet")}
              noneLabel={tt("khongNap")}
              hint={tt("napHint")}
            />
          )}
          <Field label={tUnit(lang, "nganNguon", isTankLine)} icon={<Warehouse size={13} />}>
            <select
              value={nganId}
              onChange={(e) => setNganId(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
            >
              <option value="">{tUnit(lang, "chonNgan", isTankLine)}</option>
              {nganOptions.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.ma_ngan} {n.ten_ngan ? `— ${n.ten_ngan}` : ""}
                </option>
              ))}
            </select>
          </Field>
          <Field label={tt("ghiChu")}>
            <input
              type="text"
              value={ghiChuQuet}
              onChange={(e) => setGhiChuQuet(e.target.value)}
              placeholder={tt("ghiChuPlaceholder")}
              maxLength={240}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
            />
          </Field>
        </div>

        {error && (
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-600">
            {error}
          </div>
        )}

        <div className="mt-5 flex gap-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="flex-1 rounded-xl border border-slate-300 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {tt("cancel")}
          </button>
          <button
            type="button"
            disabled={!canSave || saving}
            onClick={() =>
              onSave({
                nganId,
                ca,
                ngaySx,
                soBanh,
                boc,
                pallet,
                chiThi,
                nap: palletNeedsNap(packaging, palletComps, pallet) ? nap : "",
                ghiChuQuet,
              })
            }
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            {saving && <Loader2 size={16} className="animate-spin" />}
            {saving ? tt("editSaving") : tt("editSave")}
          </button>
        </div>
      </div>
    </div>
  );
}
