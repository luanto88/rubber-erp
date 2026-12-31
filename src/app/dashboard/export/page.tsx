"use client";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import Image from "next/image";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { prepareImageForUpload } from "@/lib/image-upload";
import { getActiveFactoryId, hasPermission, hydrateActiveSession, type SessionUser } from "@/lib/auth";
import {
  dedupeLotsByMaLo,
  normalizeLotCode,
  normalizeLotStatus,
} from "@/app/dashboard/product/shared";
import { fetchAllPaginated } from "@/lib/supabase-helpers";
import { DEFAULT_EXPORT_PALLET_TYPES, normalizePalletTypeName, type ExportPalletForm } from "@/lib/pallet-usage";
import {
  DEFAULT_PACKAGING,
  defaultBoc,
  mergeWithLegacy,
  resolveBocOptions,
  type PackagingConfig,
} from "@/lib/product-packaging";
import { loadPackagingConfig } from "@/lib/product-packaging-client";
import { gradeAllCsr, resolveFactoryPrefix, roundBanh, type GradeConfig } from "@/lib/product-grade";
import { loadGradeConfig } from "@/lib/product-grade-client";
import { banhToTan, getLoaiBanhOptions as getLoaiBanhOptionsFromConfig } from "@/lib/product-lot-config";
import { dayChuyenForCsr } from "@/lib/product-lot-config";
import {
  calcAssignmentsTan,
  formatBanhLabel,
  formatLoaiBanhSummary,
  formatLoaiBocSummary,
  kienMatchesSpecs,
  normalizeBocText,
  resolveAssignmentLoaiBanh,
  shortBocLabel,
  splitSavedLoaiBoc,
  summarizeOrderSpecs,
  type ExportSpec,
} from "@/lib/export-order-specs";
import {
  applyTxToKienPallet,
  buildLotKienBocMap,
  KIEN_KEYS,
  kienBocOf,
  kienPalletOf,
  type KienBoc,
  type KienPallet,
  type KienKey,
  type KienPalletTxRow,
} from "@/lib/lot-kien-boc";
import {
  FileOutput,
  Plus,
  X,
  Search,
  Truck,
  Package,
  Check,
  QrCode,
  UserPlus,
  AlertTriangle,
  GripVertical,
  ImagePlus,
  ArrowLeftRight,
  ShieldCheck,
  Loader2,
  Clock,
  ScanLine,
  BarChart3,
  Leaf,
} from "lucide-react";
import { OrderQrDownload } from "./_components/order-qr-download";
import { ExportStatsTab } from "./_components/export-stats-tab";
import { PageHeaderBanner } from "@/app/dashboard/_components/page-header-banner";
import { PageBackgroundMotif } from "@/app/dashboard/_components/page-background-motif";
import { FilterBar } from "@/app/dashboard/_components/filter-bar";
import { FilterMultiSelect } from "@/app/dashboard/_components/filter-multi-select";
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper";
import { ModalShell } from "@/app/dashboard/_components/modal-shell";
import { CustomerGrantModal } from "@/app/dashboard/export/_components/customer-grant-modal";
import { KpiLinkPrompt } from "@/app/dashboard/_components/kpi-link-prompt";
import { moduleThemeClass } from "@/app/dashboard/_components/doc-ui/module-theme";
import { StatCard, StatGrid } from "@/app/dashboard/_components/doc-ui/stat-card";
import { SegmentedTabs, type SegmentedTabItem } from "@/app/dashboard/_components/doc-ui/segmented-tabs";
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge";
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state";
import { RowAction } from "@/app/dashboard/_components/doc-ui/row-action";
import { IconAction, IconActionGroup } from "@/app/dashboard/_components/doc-ui/icon-action";
import {
  ExpandableRow,
  ExpandHeaderCell,
  ExpandAllToggle,
} from "@/app/dashboard/_components/doc-ui/expandable-row";

// Nhãn kiện dạng "1722csA/26" (mã lô + chữ kiện + "/năm").
const kienLabelOf = (maLo: string, kien: string) => {
  const m = String(maLo || "").trim().match(/^(.*?)\/(\d{2,4})$/);
  return m ? `${m[1]}${kien.toUpperCase()}/${m[2]}` : `${maLo} kiện ${kien.toUpperCase()}`;
};

type KienScanCandidate = {
  raw: string;
  lotId: string;
  maLo: string;
  k: KienKey;
  label: string;
  rem: number;
  onVehicle: number;
  boc: string;
  pallet: string[];
  csr: string;
  loaiBanh: number;
  vIdx: number;
};

type KienScanEntry = {
  id: string;
  vIdx: number;
  round: number;
  ok: boolean;
  label: string;
  msg?: string;
  lotId?: string;
  k?: KienKey;
  banh?: number;
  boc?: string;
  pallet?: string[];
  at: number;
  undone?: boolean;
  added?: boolean;
};

const vibrate = (pattern: number | number[]) => {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* không hỗ trợ rung */
  }
};

const QrScanner = dynamic(
  () => import("@/app/dashboard/product/confirm/qr-scanner").then((m) => m.QrScanner),
  { ssr: false },
);
import {
  fetchGrantCandidates,
  fetchFactoryGrants,
  deleteExportOrderGrant,
  getErrorMessage,
} from "@/lib/export-order-grants";

// --- Types -------------------------------------------------------------------
type Vehicle = {
  id: string;
  loai_xe: string;
  bien_truoc: string;
  bien_sau: string;
  ghi_chu: string;
  image_urls?: string[];
  // backward-compat fields from old data
  image_url_1?: string;
  image_url_2?: string;
  image_url_3?: string;
  // Đánh dấu xe đã đầy — chỉ toggle trên mobile; xe đầy bị loại khỏi danh sách gán lô nhanh
  confirmed?: boolean;
};
type Assignment = {
  lot_id: string;
  ma_lo: string;
  vehicleIdx: number;
  kien_a: number;
  kien_b: number;
  kien_c: number;
  kien_d: number;
  loai_banh?: number | null;
  boc?: string | null;
  kien_boc?: Partial<Record<KienKey, string>> | null;
};
type ChiTieuReq = { ten: string; min: string; max: string };

type ExportOrder = {
  id: string;
  factory_id: string;
  ma_don: string;
  ngay: string;
  so_thong_bao: string;
  so_hoa_don: string;
  so_hop_dong: string;
  customer_id: string | null;
  chung_loai: string;
  loai_pallet: string;
  // GĐ3B: true = nắp đi theo kiện khi xuất (mất nắp). Chỉ có nghĩa khi loại pallet xuất ≠ Rời.
  xuat_nap?: boolean | null;
  loai_banh: number;
  loai_boc: string;
  vehicles: Vehicle[];
  assignments: Assignment[];
  tong_banh: number;
  yeu_cau_chi_tieu: ChiTieuReq[];
  // Chấm công GĐ3: người trực xuất hàng (nhóm nhân sự code 'xuat_hang'), in dòng "Trực xuất hàng" F01/F02.
  nguoi_xuat_hang_ids?: string[] | null;
  // Đánh dấu đơn hàng thuộc diện EUDR (Có/Không)
  is_eudr?: boolean | null;
  files: { name: string; url: string; path?: string; size?: number }[];
  trang_thai?: string | null;
  created_by?: string | null;
  approved_by?: string | null;
  approved_at?: string | null;
  customers?: {
    ma_kh: string;
    ten_kh_en: string;
    quoc_gia: string;
    dia_chi: string;
    email: string;
    nguoi_lien_he: string;
  };
};

type LotRaw = {
  id: string;
  ma_lo: string;
  factory_id?: string | null;
  loai_csr: string;
  loai_banh: number;
  boc?: string | null;
  pallet?: string[] | null;
  kien_a: number;
  kien_b: number;
  kien_c: number;
  kien_d: number;
  tong_banh: number;
  tong_kg: number;
  trang_thai: string;
  created_at?: string | null;
  updated_at?: string | null;
};
type LotExt = LotRaw & {
  rem_a: number;
  rem_b: number;
  rem_c: number;
  rem_d: number;
  phys_rem_a: number;
  phys_rem_b: number;
  phys_rem_c: number;
  phys_rem_d: number;
};

type Customer = {
  id: string;
  ma_kh: string;
  ten_kh_en: string;
  quoc_gia: string;
  dia_chi: string;
  email: string;
  nguoi_lien_he: string;
};

type QcGrade = {
  dat: boolean;
  tb?: number;
  min?: number;
  max?: number;
  detail?: string;
};
type QcResult = {
  id: string;
  lot_id: string | null;
  ma_lo?: string | null;
  loai_csr: string;
  trang_thai: string;
  dat_hang?: string | null;
  grade: Record<string, QcGrade>;
  ngay_kn: string;
  created_at?: string;
};

// --- Constants ---------------------------------------------------------------
const LOAI_XE_OPTS = [
  "Container 20ft",
  "Container 40ft",
  "Xe tải mui bạt",
  "Khác",
];
const CSR_OPTS = ["CSR10", "CSR20", "CSR3L", "CSRL", "CSRCV50", "CSRCV60"];
const SVR_OPTS = ["SVR10", "SVR20", "SVR3L", "SVRL", "SVRCV50", "SVRCV60"];
// Danh sách mặc định khi bảng export_pallet_types chưa có (migration 20261027 chưa chạy). Nguồn thật:
// Cài đặt → Cấu hình nhà máy → Loại pallet xuất.
const PALLET_XUAT_DEFAULT = DEFAULT_EXPORT_PALLET_TYPES.filter((t) => t.ten !== "Pallet sắt đế gỗ").map((t) => t.ten);
const CHI_TIEU_LIST = [
  "Tạp chất",
  "Tro",
  "Bay hơi",
  "Nitơ",
  "Po",
  "PRI",
  "Độ nhớt",
];
const CHI_TIEU_KEY: Record<string, string> = {
  "Tạp chất": "tap_chat",
  "Tro": "tro",
  "Bay hơi": "bay_hoi",
  "Nitơ": "nito",
  "Po": "po",
  "PRI": "pri",
  "Độ nhớt": "mooney",
};
const EXPORT_DRAFT_SESSION_KEY = "export_order_draft_v1";
const EXPORT_ORDER_STATUS_PENDING = "cho_phe_duyet";
const EXPORT_ORDER_STATUS_APPROVED = "da_phe_duyet";
type ExportStatusTab = "all" | typeof EXPORT_ORDER_STATUS_PENDING | typeof EXPORT_ORDER_STATUS_APPROVED;
const EXPORT_ORDER_APPROVER_TITLES = new Set([
  "giam doc nha may",
  "pho giam doc nha may",
]);

const emptyVehicle = (): Vehicle => ({
  id: `v_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
  loai_xe: "Container 40ft",
  bien_truoc: "",
  bien_sau: "",
  ghi_chu: "",
  image_urls: [],
});

const emptyCustomerForm = () => ({
  ma_kh: "",
  ten_kh_en: "",
  quoc_gia: "",
  dia_chi: "",
  email: "",
  nguoi_lien_he: "",
});

const emptyForm = (prefix: "CSR" | "SVR" = "CSR", defaultSpec?: Partial<ExportSpec>) => ({
  ma_don: "",
  ngay: new Date().toISOString().slice(0, 10),
  so_thong_bao: "",
  so_hoa_don: "",
  so_hop_dong: "",
  customer_id: "",
  chung_loai: `${prefix}10`,
  loai_pallet: "Rời",
  xuat_nap: false,
  specs: [
    {
      loai_banh: Number(defaultSpec?.loai_banh) > 0 ? roundBanh(Number(defaultSpec!.loai_banh)) : 35,
      loai_boc: defaultSpec?.loai_boc ?? defaultBoc(DEFAULT_PACKAGING, "Mủ tạp", `${prefix}10`),
    },
  ] as ExportSpec[],
  vehicles: [emptyVehicle()] as Vehicle[],
  assignments: [] as Assignment[],
  yeu_cau_chi_tieu: [] as ChiTieuReq[],
  nguoi_xuat_hang_ids: [] as string[],
  is_eudr: false,
});
type ExportForm = ReturnType<typeof emptyForm>;

function isDefaultEudrCustomer(customer?: { ma_kh?: string | null; ten_kh_en?: string | null } | null): boolean {
  if (!customer) return false;
  const code = (customer.ma_kh || "").toUpperCase();
  const name = (customer.ten_kh_en || "").toUpperCase();
  return (
    code.includes("KUMHO") ||
    name.includes("KUMHO") ||
    code.includes("PHR") ||
    name.includes("PHUOC HOA") ||
    code.includes("NBS") ||
    name.includes("NEWBUSTAR")
  );
}
type PendingRetestAttach = {
  lotId: string;
  maLo: string;
  vehicleIdx: number;
  passed: boolean;
};
type ExportDraftSnapshot = {
  editId: string | null;
  form: ExportForm;
  pendingRetest: Omit<PendingRetestAttach, "passed">;
};

type SessionUserLite = {
  id: string;
  role?: string | null;
  full_name?: string | null;
  username?: string | null;
};

type MaintenanceStaffApproverRow = {
  ten: string | null;
  chuc_vu_chinh_quyen: string | null;
};

// --- Helpers -----------------------------------------------------------------
// Loại bành theo cấu hình nhà máy (product_grade_types, GĐ2); chưa có ⇒ quy tắc cũ.
function getLoaiBanhOptions(chung_loai: string, grade?: GradeConfig | null, current?: number | null): number[] {
  return getLoaiBanhOptionsFromConfig(chung_loai, grade, current);
}

// Bọc theo cấu hình nhà máy (bảng product_packaging_types); dây chuyền suy từ CSR.
function getBocOpts(chung_loai: string, cfg: PackagingConfig, grade?: GradeConfig | null): string[] {
  return resolveBocOptions(cfg, dayChuyenForCsr(chung_loai, grade), chung_loai);
}

function ddmmyy(dateStr: string) {
  const d = new Date(dateStr);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yy = String(d.getFullYear()).slice(2);
  return `${dd}${mm}${yy}`;
}

function normalizeText(value?: string | null) {
  return (value || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase();
}

// Đơn nhập CSV cũ ghi "CSR 10" trong khi lô là "CSR10" → so khớp phải bỏ khoảng trắng, nếu không ô chọn
// lô trống (bug XH-NBS-14-060326/1, 2026-09-29). Dữ liệu cũ đã chuẩn hoá bằng scripts/repair-export-orders.mjs.
function normalizeCsrCode(value?: string | null) {
  return (value || "").replace(/\s+/g, "").toUpperCase();
}

// Bí danh bọc của đơn cũ → tên chuẩn đang dùng ở lô.
function normalizeBocAlias(value: string | null | undefined, csr: string): string | null {
  const n = normalizeText(value).replace(/\s+/g, " ");
  if (!n) return null;
  if (/khong nhan|tron/.test(n)) return "Bọc trơn 0,04";
  if (/^boc (nhan )?0,04 vrg/.test(n)) return `Bọc nhãn 0,04 VRG ${csr}`;
  return value || null;
}

function getExportOrderStatus(order?: Pick<ExportOrder, "trang_thai"> | null) {
  return order?.trang_thai || EXPORT_ORDER_STATUS_APPROVED;
}

function getQcMetricValue(grade?: QcGrade | null) {
  if (!grade) return null;
  if (typeof grade.tb === "number" && !Number.isNaN(grade.tb)) return grade.tb;
  if (typeof grade.min === "number" && !Number.isNaN(grade.min)) return grade.min;
  if (typeof grade.max === "number" && !Number.isNaN(grade.max)) return grade.max;
  return null;
}

function getOrderAssignedCount(order: { assignments?: Assignment[] }, lotId: string) {
  return (order.assignments || [])
    .filter((a) => a.lot_id === lotId)
    .reduce(
      (sum, a) =>
        sum +
        Number(a.kien_a || 0) +
        Number(a.kien_b || 0) +
        Number(a.kien_c || 0) +
        Number(a.kien_d || 0),
      0,
    );
}

// --- Main --------------------------------------------------------------------
export default function ExportPage() {
  const searchParams = useSearchParams();
  const [orders, setOrders] = useState<ExportOrder[]>([]);
  const [lotsRaw, setLotsRaw] = useState<LotRaw[]>([]);
  // Toàn bộ dòng gán của MỌI đơn trong nhà máy (không theo bộ lọc danh sách, có phân trang) — nguồn
  // để tính phần còn lại của lô. `orders` chỉ là danh sách đang hiển thị nên không dùng được.
  const [allOrderAssignments, setAllOrderAssignments] = useState<
    { id: string; ma_don?: string | null; assignments: Assignment[] | null }[]
  >([]);
  // Trạng thái MỌI lô (kể cả chưa hoàn thành) theo mã lô chuẩn hoá — để báo lỗi rõ khi quét nhãn kiện.
  const [lotStatusByCode, setLotStatusByCode] = useState<Map<string, string>>(() => new Map());
  // Pallet theo từng kiện (hiển thị khi quét QR kiện).
  const [kienPalletMap, setKienPalletMap] = useState<Map<string, KienPallet>>(() => new Map());
  // Bọc theo từng kiện (lots.boc chỉ là bản chụp giao dịch cuối).
  const [kienBocMap, setKienBocMap] = useState<Map<string, KienBoc>>(() => new Map());
  const [qcResults, setQcResults] = useState<QcResult[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [factoryId, setFactoryId] = useState<string | null>(null);
  // Quy cách đóng gói (bọc) theo nhà máy — Cài đặt → Cấu hình nhà máy → Quy cách đóng gói.
  const [packaging, setPackaging] = useState<PackagingConfig>(DEFAULT_PACKAGING);
  const [factory, setFactory] = useState<{ id: string; name: string; prefix?: string | null } | null>(
    null,
  );
  const [currentUser, setCurrentUser] = useState<SessionUser | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      return JSON.parse(localStorage.getItem("erp_user") || "null") as SessionUser | null;
    } catch {
      return null;
    }
  });
  const canGrantCustomer = currentUser?.role === "admin";
  const [canApproveOrders, setCanApproveOrders] = useState(false);
  const [grantModalOrder, setGrantModalOrder] = useState<ExportOrder | null>(null);
  const [grantsByOrderId, setGrantsByOrderId] = useState<
    Record<string, Array<{ id: string; userId: string; userName: string }>>
  >({});
  const [revokingGrantId, setRevokingGrantId] = useState<string | null>(null);
  const [grade, setGrade] = useState<GradeConfig | null>(null);
  // Tiền tố chủng loại theo factories.prefix (thiếu ⇒ suy từ tên nhà máy).
  const isNMCP = useMemo(
    () => (factory ? resolveFactoryPrefix(factory.prefix, factory.name) === "SVR" : false),
    [factory],
  );
  const csrOpts = useMemo(
    () => (grade?.fromDb ? gradeAllCsr(grade) : isNMCP ? SVR_OPTS : CSR_OPTS),
    [grade, isNMCP],
  );

  // Chấm công GĐ3: người trực xuất hàng = thành viên nhóm nhân sự code 'xuat_hang'.
  const [exportGroupIds, setExportGroupIds] = useState<string[]>([]);
  const [staffNameById, setStaffNameById] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    if (!factoryId) return;
    let alive = true;
    void (async () => {
      try {
        const [{ data: grp, error: gErr }, staffRows] = await Promise.all([
          supabase.from("personnel_groups").select("id").eq("factory_id", factoryId).eq("code", "xuat_hang").eq("is_active", true),
          fetchAllPaginated<{ id: string; ten: string }>((from, to) =>
            supabase.from("maintenance_staff").select("id, ten").eq("factory_id", factoryId).order("ten").order("id").range(from, to),
          ),
        ]);
        if (gErr) throw gErr;
        const gids = ((grp || []) as { id: string }[]).map((g) => g.id);
        let memberIds: string[] = [];
        if (gids.length > 0) {
          const { data: mem, error: mErr } = await supabase
            .from("personnel_group_members")
            .select("staff_id")
            .eq("factory_id", factoryId)
            .in("group_id", gids);
          if (mErr) throw mErr;
          memberIds = Array.from(new Set(((mem || []) as { staff_id: string }[]).map((m) => m.staff_id)));
        }
        if (!alive) return;
        setExportGroupIds(memberIds);
        setStaffNameById(new Map(staffRows.map((s) => [s.id, s.ten])));
      } catch (err) {
        console.warn("Không tải được nhóm Xuất hàng:", err);
      }
    })();
    return () => {
      alive = false;
    };
  }, [factoryId]);

  // Pallet xuất: base list + custom options added at runtime
  const [palletTypes, setPalletTypes] = useState<string[]>(PALLET_XUAT_DEFAULT);
  const [palletTypesFromDb, setPalletTypesFromDb] = useState(false);
  const [palletExtra, setPalletExtra] = useState<string[]>([]);
  const [newPalletInput, setNewPalletInput] = useState("");
  const palletOpts = useMemo(
    () => [...palletTypes, ...palletExtra.filter((p) => !palletTypes.includes(p))],
    [palletTypes, palletExtra],
  );
  // GĐ3B: hình thức theo tên loại pallet xuất (bảng export_pallet_types) — để biết loại nào là "Rời".
  const [palletFormByName, setPalletFormByName] = useState<Record<string, ExportPalletForm>>(() =>
    Object.fromEntries(DEFAULT_EXPORT_PALLET_TYPES.map((t) => [normalizePalletTypeName(t.ten), t.hinh_thuc])),
  );
  const isRoiPallet = useCallback(
    (name: string | null | undefined) => {
      const k = normalizePalletTypeName(name);
      if (!k) return true;
      return (palletFormByName[k] ?? (k === "rời" ? "roi" : "kien")) === "roi";
    },
    [palletFormByName],
  );

  // Filters (list view)
  const [search, setSearch] = useState("");
  const [filterLoai, setFilterLoai] = useState("");
  const [filterFrom, setFilterFrom] = useState("");
  const [filterTo, setFilterTo] = useState("");
  const [filterEudr, setFilterEudr] = useState<"" | "yes" | "no">("");

  // Views
  const [view, setView] = useState<"list" | "add">("list");
  const [listMode, setListMode] = useState<"orders" | "stats">("orders");
  const [statsRefreshKey, setStatsRefreshKey] = useState(0);
  const [form, setForm] = useState<ExportForm>(emptyForm());
  // Thành viên nhóm Xuất hàng + người đã chọn trên đơn đang sửa (kể cả đã rời nhóm).
  const exportStaffOptions = useMemo(() => {
    const ids = Array.from(new Set([...exportGroupIds, ...form.nguoi_xuat_hang_ids]));
    return ids
      .map((id) => ({ id, ten: (staffNameById.get(id) || "?") + (exportGroupIds.includes(id) ? "" : " (ngoài nhóm)") }))
      .sort((a, b) => a.ten.localeCompare(b.ten, "vi"));
  }, [exportGroupIds, form.nguoi_xuat_hang_ids, staffNameById]);
  const [editId, setEditId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // GĐ3 — bấm Lưu khi chưa chọn người trực xuất hàng: ghi khoá form (view + đơn) để chỉ tô đỏ đúng form đó.
  const [dutyMissingKey, setDutyMissingKey] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [statusTab, setStatusTab] = useState<ExportStatusTab>("all");
  const [scanning, setScanning] = useState(false);
  // Quét QR nhãn kiện trong form: xe đang quét + thông báo kết quả lần quét gần nhất.
  const [kienScanVehicleIdx, setKienScanVehicleIdx] = useState<number | null>(null);
  const [kienScanKey, setKienScanKey] = useState(0);
  // Danh sách kiện đã quét (chỉ hiển thị, không lưu vào đơn) — chia theo lượt mỗi lần mở máy quét.
  const [kienScanEntries, setKienScanEntries] = useState<KienScanEntry[]>([]);
  const [kienScanRoundByVehicle, setKienScanRoundByVehicle] = useState<Record<number, number>>({});
  const [kienScanPending, setKienScanPending] = useState<KienScanCandidate | null>(null);
  const [kienScanPendingBanh, setKienScanPendingBanh] = useState(0);
  const [kienQuickConfirm, setKienQuickConfirm] = useState(false);
  const [kienScanOpenRounds, setKienScanOpenRounds] = useState<Set<number>>(() => new Set());
  const lastKienScanRef = useRef<{ text: string; at: number } | null>(null);
  const [zoomImg, setZoomImg] = useState<string | null>(null);
  const [delConfirm, setDelConfirm] = useState<string | null>(null);
  const [pendingRetestAttach, setPendingRetestAttach] =
    useState<PendingRetestAttach | null>(null);

  // Drag state
  const [draggingLotId, setDraggingLotId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<number | null>(null); // vehicleIdx

  // Vehicle image upload
  const [uploadingVehicleIdx, setUploadingVehicleIdx] = useState<number | null>(null);
  const [ocrLoadingVehicleIdx, setOcrLoadingVehicleIdx] = useState<number | null>(null);

  // Lot search + lọc nhanh theo quy cách bành/bọc (chỉ lọc hiển thị bên phải)
  const [lotSearch, setLotSearch] = useState("");
  const [lotSpecFilterIdx, setLotSpecFilterIdx] = useState<number | null>(null);

  // Customer modal
  const [custModal, setCustModal] = useState(false);
  const [custForm, setCustForm] = useState(emptyCustomerForm());
  const [custSaving, setCustSaving] = useState(false);
  const [custError, setCustError] = useState<string | null>(null);

  // Toast
  const [toast, setToast] = useState<{
    msg: string;
    type: "success" | "error";
  } | null>(null);
  const showToast = (msg: string, type: "success" | "error" = "success") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3000);
  };

  // "Gắn bản ghi tại chỗ" — gợi ý gắn đơn xuất hàng MỚI TẠO vào công việc KPI đang mở.
  const [kpiPrompt, setKpiPrompt] = useState<{ recordId: string; recordLabel: string } | null>(null);

  const persistExportDraft = useCallback(
    (pendingRetest: ExportDraftSnapshot["pendingRetest"]) => {
      if (typeof window === "undefined") return;
      const snapshot: ExportDraftSnapshot = {
        editId,
        form,
        pendingRetest,
      };
      window.sessionStorage.setItem(
        EXPORT_DRAFT_SESSION_KEY,
        JSON.stringify(snapshot),
      );
    },
    [editId, form],
  );

  // -- Load ------------------------------------------------------------------
  const loadData = useCallback(
    async (fid: string) => {
      setLoading(true);
      try {
        let q = supabase
          .from("export_orders")
          .select(
            "*, customers(ma_kh,ten_kh_en,quoc_gia,dia_chi,email,nguoi_lien_he)",
          )
          .eq("factory_id", fid)
          .order("ngay", { ascending: false });
        if (filterLoai) q = q.eq("chung_loai", filterLoai);
        if (filterFrom) q = q.gte("ngay", filterFrom);
        if (filterTo) q = q.lte("ngay", filterTo);
        const { data } = await q;
        setOrders(data || []);
      } finally {
        setLoading(false);
      }
    },
    [filterLoai, filterFrom, filterTo],
  );

  const loadLots = useCallback(async (fid: string) => {
    const data = await fetchAllPaginated<LotRaw>((from, to) =>
      supabase
        .from("lots")
        .select(
          "id,factory_id,ma_lo,loai_csr,loai_banh,boc,pallet,kien_a,kien_b,kien_c,kien_d,tong_banh,tong_kg,trang_thai,created_at,updated_at",
        )
        .eq("factory_id", fid)
        .order("num", { ascending: false })
        .range(from, to),
    );
    const filteredLots = (data || []).filter((lot) => {
      const status = normalizeLotStatus(lot.trang_thai);
      return status === "Hoàn thành" || status === "Xuất hàng";
    });
    const [assignRows, txRows] = await Promise.all([
      fetchAllPaginated<{ id: string; ma_don?: string | null; assignments: Assignment[] | null }>((from, to) =>
        supabase
          .from("export_orders")
          .select("id,ma_don,assignments")
          .eq("factory_id", fid)
          .order("id", { ascending: true })
          .range(from, to),
      ),
      fetchAllPaginated<KienPalletTxRow & { id: string }>((from, to) =>
        supabase
          .from("lot_transactions")
          .select("id,lot_id,boc,pallet,kien_a,kien_b,kien_c,kien_d,lots!inner(factory_id)")
          .eq("lots.factory_id", fid)
          .not("boc", "is", null)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      ),
    ]);
    setLotsRaw(filteredLots);
    setAllOrderAssignments(assignRows);
    setKienBocMap(buildLotKienBocMap(txRows));
    const palletMap = new Map<string, KienPallet>();
    for (const tx of txRows) applyTxToKienPallet(palletMap, tx);
    setKienPalletMap(palletMap);
    setLotStatusByCode(
      new Map((data || []).map((lot) => [normalizeLotCode(lot.ma_lo), normalizeLotStatus(lot.trang_thai)] as const)),
    );
  }, []);

  const loadQcResults = useCallback(async (fid: string) => {
    const data = await fetchAllPaginated<QcResult>((from, to) =>
      supabase
        .from("qc_results")
        .select("id,lot_id,ma_lo,loai_csr,trang_thai,dat_hang,grade,ngay_kn,created_at")
        .eq("factory_id", fid)
        .order("ngay_kn", { ascending: false })
        .order("created_at", { ascending: false })
        .range(from, to),
    );
    setQcResults(data || []);
  }, []);

  const loadPalletTypes = useCallback(async (fid: string) => {
    const { data, error } = await supabase
      .from("export_pallet_types")
      .select("ten, hinh_thuc, is_active")
      .eq("factory_id", fid)
      .order("sort_order")
      .order("ten");
    if (error) return; // bảng chưa có ⇒ giữ danh sách mặc định
    setPalletTypesFromDb(true);
    setPalletTypes((data || []).filter((r) => r.is_active !== false).map((r) => r.ten as string));
    // Kể cả loại đã tắt — đơn cũ vẫn ghi tên đó.
    setPalletFormByName(
      Object.fromEntries((data || []).map((r) => [normalizePalletTypeName(r.ten as string), r.hinh_thuc as ExportPalletForm])),
    );
  }, []);

  // Nút "+" thêm loại pallet xuất ⇒ ghi về Cài đặt (mặc định "xuất khẩu dạng kiện", sửa lại ở Cài đặt).
  const addPalletType = async (raw: string) => {
    const v = raw.trim();
    if (!v) return;
    setForm((p) => ({ ...p, loai_pallet: v }));
    setNewPalletInput("");
    if (palletOpts.includes(v)) return;
    if (palletTypesFromDb && factoryId) {
      const { error } = await supabase
        .from("export_pallet_types")
        .insert({ factory_id: factoryId, ten: v, hinh_thuc: "kien", sort_order: 100 });
      if (!error) {
        void loadPalletTypes(factoryId);
        showToast(`Đã thêm "${v}" vào Cài đặt → Loại pallet xuất (hình thức mặc định: xuất khẩu dạng kiện).`, "success");
        return;
      }
      showToast(`Không lưu được loại pallet mới: ${error.message}`, "error");
    }
    setPalletExtra((p) => [...p, v]);
  };

  const loadCustomers = useCallback(async (fid: string) => {
    const { data } = await supabase
      .from("customers")
      .select("id,ma_kh,ten_kh_en,quoc_gia,dia_chi,email,nguoi_lien_he")
      .eq("factory_id", fid)
      .order("ten_kh_en");
    setCustomers(data || []);
  }, []);

  const loadGrants = useCallback(async (fid: string) => {
    try {
      const grantItems = await fetchFactoryGrants(fid);
      const map: Record<
        string,
        Array<{ id: string; userId: string; userName: string }>
      > = {};
      grantItems.forEach((g) => {
        if (!map[g.orderId]) map[g.orderId] = [];
        map[g.orderId].push({
          id: g.id,
          userId: g.userId,
          userName: g.userName || "Khách hàng",
        });
      });
      setGrantsByOrderId(map);
    } catch (err) {
      console.error("Lỗi nạp cấp quyền KH:", err);
    }
  }, []);

  const handleRevokeGrant = useCallback(
    async (orderId: string, grantId: string, userName: string) => {
      if (!confirm(`Thu hồi quyền xem đơn hàng của ${userName}?`)) return;
      setRevokingGrantId(grantId);
      try {
        await deleteExportOrderGrant(grantId, factoryId || undefined);
        setGrantsByOrderId((prev) => ({
          ...prev,
          [orderId]: (prev[orderId] || []).filter((g) => g.id !== grantId),
        }));
        showToast(`Đã thu hồi quyền của ${userName}`);
      } catch (err) {
        showToast(getErrorMessage(err, "Không thu hồi được quyền."), "error");
      } finally {
        setRevokingGrantId(null);
      }
    },
    [factoryId],
  );

  // Bootstrap: lấy session user và factoryId
  useEffect(() => {
    const bootstrap = async () => {
      const authState = await hydrateActiveSession().catch(() => ({
        session: null,
        user: null,
      }));
      const user =
        authState.user ||
        (typeof window !== "undefined"
          ? (JSON.parse(localStorage.getItem("erp_user") || "null") as SessionUser | null)
          : null);

      if (!hasPermission(user, "export.view")) {
        setLoading(false);
        window.location.replace("/dashboard");
        return;
      }
      if (user) {
        setCurrentUser(user);
      }

      const fid = await getActiveFactoryId();
      if (!fid) {
        setLoading(false);
        return;
      }
      setFactoryId(fid);

      if (user?.role === "admin") {
        setCanApproveOrders(true);
      } else if (user?.id) {
        const fullName = user.full_name?.trim() || "";
        const [staffByProfileRes, staffByNameRes] = await Promise.all([
          supabase
            .from("maintenance_staff")
            .select("ten,chuc_vu_chinh_quyen")
            .eq("factory_id", fid)
            .eq("active", true)
            .eq("profile_id", user.id)
            .maybeSingle(),
          fullName
            ? supabase
                .from("maintenance_staff")
                .select("ten,chuc_vu_chinh_quyen")
                .eq("factory_id", fid)
                .eq("active", true)
                .eq("ten", fullName)
                .maybeSingle()
            : Promise.resolve({ data: null, error: null }),
        ]);
        const staffRow =
          (staffByProfileRes.data as MaintenanceStaffApproverRow | null) ||
          (staffByNameRes.data as MaintenanceStaffApproverRow | null);
        setCanApproveOrders(
          EXPORT_ORDER_APPROVER_TITLES.has(
            normalizeText(staffRow?.chuc_vu_chinh_quyen),
          ),
        );
      } else {
        setCanApproveOrders(false);
      }
      supabase
        .from("factories")
        .select("id,name,prefix")
        .eq("id", fid)
        .single()
        .then(({ data }) => {
          if (data) setFactory(data);
        });
    };
    void bootstrap();
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (searchParams.get("draft") !== "restore") return;

    const raw = window.sessionStorage.getItem(EXPORT_DRAFT_SESSION_KEY);
    if (!raw) return;

    try {
      const snapshot = JSON.parse(raw) as ExportDraftSnapshot & {
        form: ExportForm & { loai_banh?: number; loai_boc?: string };
      };
      const legacySpecs: ExportSpec[] =
        Array.isArray(snapshot.form.specs) && snapshot.form.specs.length > 0
          ? snapshot.form.specs
          : [
              {
                loai_banh: Number(snapshot.form.loai_banh) > 0 ? roundBanh(Number(snapshot.form.loai_banh)) : 35,
                loai_boc: snapshot.form.loai_boc || "",
              },
            ];
      setForm({
        ...snapshot.form,
        specs: legacySpecs,
        nguoi_xuat_hang_ids: snapshot.form.nguoi_xuat_hang_ids || [],
        is_eudr: snapshot.form.is_eudr === true,
      });
      setEditId(snapshot.editId);
      setLotSpecFilterIdx(null);
      setView("add");
      setKienScanEntries([]);
      // palletOpts tự bỏ trùng với danh sách Cài đặt ⇒ thêm thẳng vào extra
      if (snapshot.form.loai_pallet) {
        setPalletExtra((prev) =>
          prev.includes(snapshot.form.loai_pallet)
            ? prev
            : [...prev, snapshot.form.loai_pallet],
        );
      }
      setPendingRetestAttach({
        ...snapshot.pendingRetest,
        passed: searchParams.get("retestPassed") === "1",
      });
    } catch {
      window.sessionStorage.removeItem(EXPORT_DRAFT_SESSION_KEY);
    }

    const nextUrl = window.location.pathname;
    window.history.replaceState({}, "", nextUrl);
  }, [searchParams]);

  useEffect(() => {
    const s = searchParams.get("search") || searchParams.get("lot");
    if (s) {
      setSearch(s);
    }
  }, [searchParams]);

  // Reload khi factoryId hoặc filter thay đổi
  useEffect(() => {
    if (!factoryId) return;
    void loadData(factoryId);
    void loadLots(factoryId);
    void loadQcResults(factoryId);
    void loadCustomers(factoryId);
    void loadGrants(factoryId);
    void loadPalletTypes(factoryId);
    void loadPackagingConfig(factoryId).then(setPackaging);
    void loadGradeConfig(factoryId).then(setGrade);
  }, [factoryId, loadData, loadLots, loadQcResults, loadCustomers, loadGrants, loadPalletTypes]);

  // -- Compute remaining per lot --------------------------------------------
  const lotById = useMemo(
    () => new Map(lotsRaw.map((lot) => [lot.id, lot] as const)),
    [lotsRaw],
  );

  const canonicalLotByCode = useMemo(
    () =>
      new Map(
        dedupeLotsByMaLo(lotsRaw).map(
          (lot) => [normalizeLotCode(lot.ma_lo), lot] as const,
        ),
      ),
    [lotsRaw],
  );

  const resolveAssignmentLot = useCallback(
    (assignment: Pick<Assignment, "lot_id" | "ma_lo">) =>
      canonicalLotByCode.get(normalizeLotCode(assignment.ma_lo)) ||
      lotById.get(assignment.lot_id) ||
      null,
    [canonicalLotByCode, lotById],
  );

  // Kiện (lot_id|kien) đơn đang sửa đã gán sẵn — vẫn cho giữ dù bọc kiện khác bọc đơn (dữ liệu cũ).
  const editOriginalKien = useMemo(() => {
    const set = new Set<string>();
    const original = allOrderAssignments.find((o) => o.id === editId);
    for (const a of original?.assignments || []) {
      const lot = resolveAssignmentLot(a);
      if (!lot) continue;
      for (const k of KIEN_KEYS) if ((Number(a[`kien_${k}`]) || 0) > 0) set.add(`${lot.id}|${k}`);
    }
    return set;
  }, [allOrderAssignments, editId, resolveAssignmentLot]);

  // Tồn vật lý của TẤT CẢ lô (không lọc theo form.specs) — dùng cho maxVal khi sửa số bành
  // của lô ĐÃ GÁN trên xe, để đổi/bớt bộ lọc quy cách không làm rụng maxVal về 0.
  const allLotsWithPhys = useMemo<LotExt[]>(() => {
    const kienOk = (lot: LotRaw, k: (typeof KIEN_KEYS)[number]) =>
      kienMatchesSpecs(Number(lot.loai_banh), kienBocOf(kienBocMap, lot.id, k, lot.boc), form.specs) ||
      editOriginalKien.has(`${lot.id}|${k}`);
    const pastAssignments = allOrderAssignments
      .filter((o) => o.id !== editId)
      .flatMap((o) =>
        (o.assignments || []).map((assignment) => {
          const resolvedLot = resolveAssignmentLot(assignment);
          return resolvedLot ? { ...assignment, lot_id: resolvedLot.id } : assignment;
        }),
      );
    return dedupeLotsByMaLo(lotsRaw).map((lot) => {
      const expA = pastAssignments
        .filter((a) => a.lot_id === lot.id)
        .reduce((s, a) => s + (a.kien_a || 0), 0);
      const expB = pastAssignments
        .filter((a) => a.lot_id === lot.id)
        .reduce((s, a) => s + (a.kien_b || 0), 0);
      const expC = pastAssignments
        .filter((a) => a.lot_id === lot.id)
        .reduce((s, a) => s + (a.kien_c || 0), 0);
      const expD = pastAssignments
        .filter((a) => a.lot_id === lot.id)
        .reduce((s, a) => s + (a.kien_d || 0), 0);
      const phys_rem_a = lot.kien_a - expA;
      const phys_rem_b = lot.kien_b - expB;
      const phys_rem_c = lot.kien_c - expC;
      const phys_rem_d = lot.kien_d - expD;
      return {
        ...lot,
        phys_rem_a,
        phys_rem_b,
        phys_rem_c,
        phys_rem_d,
        rem_a: kienOk(lot, "a") ? phys_rem_a : 0,
        rem_b: kienOk(lot, "b") ? phys_rem_b : 0,
        rem_c: kienOk(lot, "c") ? phys_rem_c : 0,
        rem_d: kienOk(lot, "d") ? phys_rem_d : 0,
      };
    });
  }, [lotsRaw, allOrderAssignments, editId, resolveAssignmentLot, form.specs, kienBocMap, editOriginalKien]);

  const allLotsPhysById = useMemo(
    () => new Map(allLotsWithPhys.map((l) => [l.id, l] as const)),
    [allLotsWithPhys],
  );

  const lotsExt = useMemo<LotExt[]>(
    () => allLotsWithPhys.filter((l) => l.rem_a + l.rem_b + l.rem_c + l.rem_d > 0),
    [allLotsWithPhys],
  );

  const latestQcByLotId = useMemo(() => {
    const byId = new Map<string, QcResult>();
    const byCode = new Map<string, QcResult>();

    qcResults.forEach((result) => {
      if (result.lot_id && !byId.has(result.lot_id)) {
        byId.set(result.lot_id, result);
      }
      const lotCode = normalizeLotCode(result.ma_lo);
      if (lotCode && !byCode.has(lotCode)) {
        byCode.set(lotCode, result);
      }
    });

    const resolved = new Map<string, QcResult>();
    lotsRaw.forEach((lot) => {
      const exact = byId.get(lot.id);
      if (exact) {
        resolved.set(lot.id, exact);
        return;
      }
      const fallback = byCode.get(normalizeLotCode(lot.ma_lo));
      if (fallback) {
        resolved.set(lot.id, fallback);
      }
    });

    return resolved;
  }, [lotsRaw, qcResults]);

  // -- Vehicle history suggestions ------------------------------------------
  const vehicleSuggestions = useMemo(() => {
    const seen = new Set<string>();
    return orders
      .flatMap((o) => o.vehicles ?? [])
      .filter((v) => {
        if (!v.bien_truoc || seen.has(v.bien_truoc)) return false;
        seen.add(v.bien_truoc);
        return true;
      });
  }, [orders]);

  // -- Filter lots for picker -----------------------------------------------
  const availLotsAllSpecs = useMemo(() => {
    let base = lotsExt.filter((l) => {
      if (normalizeCsrCode(l.loai_csr) !== normalizeCsrCode(form.chung_loai)) return false;
      // Loại bành & bọc đã lọc theo từng kiện trong allLotsWithPhys (form.specs).
      return latestQcByLotId.has(l.id);
    });
    if (lotSearch)
      base = base.filter((l) =>
        l.ma_lo.toLowerCase().includes(lotSearch.toLowerCase()),
      );
    if (form.yeu_cau_chi_tieu.length === 0) return base;
    // Filter by QC requirements
    return base.filter((lot) => {
      const latestQc = latestQcByLotId.get(lot.id);
      if (!latestQc) return false;
      return form.yeu_cau_chi_tieu.every((req) => {
        const key = CHI_TIEU_KEY[req.ten];
        if (!key) return true;
        const g = latestQc.grade?.[key];
        if (!g) return false;
        const metric = getQcMetricValue(g);
        if (metric === null) return false;
        if (req.min !== "" && !Number.isNaN(+req.min) && metric < +req.min) {
          return false;
        }
        if (req.max !== "" && !Number.isNaN(+req.max) && metric > +req.max) {
          return false;
        }
        return true;
      });
    });
  }, [
    lotsExt,
    form.chung_loai,
    form.yeu_cau_chi_tieu,
    lotSearch,
    latestQcByLotId,
  ]);

  const activeSpecFilter =
    lotSpecFilterIdx !== null && form.specs[lotSpecFilterIdx] ? form.specs[lotSpecFilterIdx] : null;

  const specMatchCount = useMemo(
    () =>
      form.specs.map(
        (spec) =>
          availLotsAllSpecs.filter((l) =>
            KIEN_KEYS.some(
              (k) =>
                l[`rem_${k}`] > 0 &&
                kienMatchesSpecs(Number(l.loai_banh), kienBocOf(kienBocMap, l.id, k, l.boc), [spec]),
            ),
          ).length,
      ),
    [availLotsAllSpecs, form.specs, kienBocMap],
  );

  const availLots = useMemo(() => {
    if (!activeSpecFilter) return availLotsAllSpecs;
    return availLotsAllSpecs.filter((l) =>
      KIEN_KEYS.some(
        (k) =>
          l[`rem_${k}`] > 0 &&
          kienMatchesSpecs(Number(l.loai_banh), kienBocOf(kienBocMap, l.id, k, l.boc), [activeSpecFilter]),
      ),
    );
  }, [availLotsAllSpecs, activeSpecFilter, kienBocMap]);

  // -- Ma don auto -----------------------------------------------------------
  useEffect(() => {
    if (editId) return; // don't recalculate in edit mode
    if (form.customer_id && form.so_thong_bao && form.ngay) {
      const kh = customers.find((c) => c.id === form.customer_id)?.ma_kh ?? "";
      const d = ddmmyy(form.ngay);

      // Tìm các đơn xuất của cùng khách hàng trong cùng ngày
      const sameDayCustomerOrders = orders.filter(
        (o) =>
          o.customer_id === form.customer_id && o.ngay?.startsWith(form.ngay),
      );

      // Tìm số thứ tự lớn nhất hiện tại
      let maxStt = 0;
      sameDayCustomerOrders.forEach((o) => {
        if (o.ma_don && o.ma_don.includes("/")) {
          const parts = o.ma_don.split("/");
          const num = parseInt(parts[parts.length - 1], 10);
          if (!isNaN(num) && num > maxStt) {
            maxStt = num;
          }
        }
      });
      // Fallback nếu có đơn cũ chưa có định dạng dấu /
      if (maxStt === 0 && sameDayCustomerOrders.length > 0) {
        maxStt = sameDayCustomerOrders.length;
      }

      const stt = maxStt + 1;
      setForm((p) => ({
        ...p,
        ma_don: `XH-${kh}-${form.so_thong_bao}-${d}/${stt}`,
      }));
    } else {
      setForm((p) => ({ ...p, ma_don: "" }));
    }
  }, [
    form.customer_id,
    form.so_thong_bao,
    form.ngay,
    customers,
    editId,
    orders,
  ]);

  // -- Stats -----------------------------------------------------------------
  const stats = {
    total: orders.length,
    tongBanh: orders.reduce((s, o) => s + (o.tong_banh || 0), 0),
    tongXe: orders.reduce((s, o) => s + (o.vehicles?.length || 0), 0),
    pending: orders.filter((o) => getExportOrderStatus(o) === EXPORT_ORDER_STATUS_PENDING).length,
  };

  const canEditOrder = useCallback(
    (order: ExportOrder) =>
      currentUser?.role === "admin" ||
      (Boolean(currentUser?.id) &&
        order.created_by === currentUser?.id &&
        getExportOrderStatus(order) === EXPORT_ORDER_STATUS_PENDING),
    [currentUser],
  );

  const canDeleteOrder = useCallback(
    (order: ExportOrder) => {
      void order;
      return currentUser?.role === "admin";
    },
    [currentUser],
  );

  // -- Open Edit -------------------------------------------------------------
  const openEdit = (order: ExportOrder) => {
    if (!canEditOrder(order)) {
      showToast("Bạn không có quyền sửa đơn này.", "error");
      return;
    }
    const editAssignments = order.assignments?.length
      ? order.assignments.map((assignment) => {
          const resolvedLot = resolveAssignmentLot(assignment);
          return resolvedLot
            ? { ...assignment, lot_id: resolvedLot.id, ma_lo: resolvedLot.ma_lo }
            : { ...assignment };
        })
      : [];
    // CSR khớp đúng chuỗi của lô (đơn cũ có thể ghi "CSR 10").
    const rawCsr = order.chung_loai || (isNMCP ? "SVR10" : "CSR10");
    const editCsr =
      lotsRaw.find((l) => normalizeCsrCode(l.loai_csr) === normalizeCsrCode(rawCsr))?.loai_csr || rawCsr;
    // Quy cách bành & bọc: suy tất cả các cặp (loai_banh, boc) thực tế từ các kiện đã gán;
    // nếu đơn trống lô thì tách order.loai_boc (ngăn cách "; ").
    const fallbackOrderBoc =
      normalizeBocAlias(splitSavedLoaiBoc(order.loai_boc)[0], editCsr) ||
      defaultBoc(packaging, dayChuyenForCsr(editCsr, grade), editCsr) ||
      getBocOpts(editCsr, packaging, grade)[0] ||
      "";
    const editSpecs: ExportSpec[] = [];
    const seenSpec = new Set<string>();
    const pushSpec = (loaiBanhRaw: number, loaiBocRaw: string) => {
      const lb = Number(loaiBanhRaw) > 0 ? roundBanh(Number(loaiBanhRaw)) : 35;
      const b = String(loaiBocRaw ?? "").trim();
      const key = `${lb}||${normalizeBocText(b)}`;
      if (seenSpec.has(key)) return;
      seenSpec.add(key);
      editSpecs.push({ loai_banh: lb, loai_boc: b });
    };
    for (const a of editAssignments) {
      const lot = resolveAssignmentLot(a);
      const lb = Number(lot?.loai_banh) || Number(a.loai_banh) || Number(order.loai_banh) || 35;
      for (const k of KIEN_KEYS) {
        if ((Number(a[`kien_${k}`]) || 0) <= 0) continue;
        const fromTxOrKien =
          kienBocOf(kienBocMap, lot?.id || a.lot_id, k, lot?.boc) ||
          String(a.kien_boc?.[k] ?? "").trim();
        if (fromTxOrKien) {
          pushSpec(lb, fromTxOrKien);
          continue;
        }
        const fromAssignBoc = splitSavedLoaiBoc(a.boc);
        if (fromAssignBoc.length > 0) {
          for (const b of fromAssignBoc) pushSpec(lb, b);
        } else {
          pushSpec(lb, fallbackOrderBoc);
        }
      }
    }
    if (editSpecs.length === 0) {
      const fallbackLb = Number(order.loai_banh) || getLoaiBanhOptions(editCsr, grade)[0] || 35;
      const savedBocs = splitSavedLoaiBoc(order.loai_boc)
        .map((b) => normalizeBocAlias(b, editCsr) || b)
        .filter(Boolean);
      if (savedBocs.length > 0) {
        for (const b of savedBocs) pushSpec(fallbackLb, b);
      } else {
        pushSpec(fallbackLb, fallbackOrderBoc);
      }
    }
    setForm({
      ma_don: order.ma_don || "",
      ngay: order.ngay?.slice(0, 10) || new Date().toISOString().slice(0, 10),
      so_thong_bao: order.so_thong_bao || "",
      so_hoa_don: order.so_hoa_don || "",
      so_hop_dong: order.so_hop_dong || "",
      customer_id: order.customer_id || "",
      chung_loai: editCsr,
      loai_pallet: order.loai_pallet || "Rời",
      xuat_nap: order.xuat_nap === true,
      specs: editSpecs,
      vehicles: order.vehicles?.length
        ? order.vehicles.map((v) => ({
            ...v,
            image_urls: v.image_urls ?? [v.image_url_1, v.image_url_2, v.image_url_3].filter(Boolean) as string[],
          }))
        : [emptyVehicle()],
      assignments: editAssignments,
      yeu_cau_chi_tieu: order.yeu_cau_chi_tieu || [],
      nguoi_xuat_hang_ids: order.nguoi_xuat_hang_ids || [],
      is_eudr: order.is_eudr === true,
    });
    // Nếu loai_pallet của đơn cũ không có trong base list thì thêm vào palletExtra
    if (order.loai_pallet && !palletTypes.includes(order.loai_pallet)) {
      setPalletExtra((prev) =>
        prev.includes(order.loai_pallet) ? prev : [...prev, order.loai_pallet],
      );
    }
    setLotSpecFilterIdx(null);
    setEditId(order.id);
    setView("add");
    setKienScanEntries([]);
  };

  // -- Assignment helpers ----------------------------------------------------
  const updateAssignment = (
    lot_id: string,
    vehicleIdx: number,
    field: keyof Assignment,
    val: number,
  ) => {
    setForm((prev) => ({
      ...prev,
      assignments: prev.assignments.map((a) =>
        a.lot_id === lot_id && a.vehicleIdx === vehicleIdx
          ? { ...a, [field]: val }
          : a,
      ),
    }));
  };

  const removeAssignment = (lot_id: string, vehicleIdx: number) => {
    setForm((prev) => ({
      ...prev,
      assignments: prev.assignments.filter(
        (a) => !(a.lot_id === lot_id && a.vehicleIdx === vehicleIdx),
      ),
    }));
  };

  // remaining after current form assignments
  const getFormRemaining = (lot: LotExt) => {
    const cur = form.assignments.filter((a) => a.lot_id === lot.id);
    const usedA = cur.reduce((s, a) => s + (a.kien_a || 0), 0);
    const usedB = cur.reduce((s, a) => s + (a.kien_b || 0), 0);
    const usedC = cur.reduce((s, a) => s + (a.kien_c || 0), 0);
    const usedD = cur.reduce((s, a) => s + (a.kien_d || 0), 0);
    return {
      a: lot.rem_a - usedA,
      b: lot.rem_b - usedB,
      c: lot.rem_c - usedC,
      d: lot.rem_d - usedD,
    };
  };

  const totalBanh = form.assignments.reduce(
    (s, a) =>
      s + (a.kien_a || 0) + (a.kien_b || 0) + (a.kien_c || 0) + (a.kien_d || 0),
    0,
  );

  const orderSpecSummary = useMemo(
    () =>
      summarizeOrderSpecs(form.assignments, {
        lotById,
        canonicalLotByCode,
        kienBocMap,
        fallbackLoaiBanh: form.specs[0]?.loai_banh ?? 35,
      }),
    [form.assignments, lotById, canonicalLotByCode, kienBocMap, form.specs],
  );
  const totalTan = orderSpecSummary.totalTan;

  const vehicleStats = useMemo(
    () =>
      form.vehicles.map((_, idx) => {
        const assigns = form.assignments.filter((a) => a.vehicleIdx === idx);
        const banh = assigns.reduce(
          (s, a) => s + (a.kien_a || 0) + (a.kien_b || 0) + (a.kien_c || 0) + (a.kien_d || 0),
          0,
        );
        const lo = new Set(assigns.map((a) => a.lot_id)).size;
        const tan = calcAssignmentsTan(assigns, {
          lotById,
          canonicalLotByCode,
          fallbackLoaiBanh: form.specs[0]?.loai_banh ?? 35,
        });
        return { banh, lo, tan };
      }),
    [form.vehicles, form.assignments, lotById, canonicalLotByCode, form.specs],
  );

  useEffect(() => {
    if (!pendingRetestAttach) return;

    if (!pendingRetestAttach.passed) {
      showToast(
        `Lô ${pendingRetestAttach.maLo} vẫn chưa đạt hạng, giữ nguyên form xuất để bạn xử lý tiếp.`,
        "error",
      );
      if (typeof window !== "undefined") {
        window.sessionStorage.removeItem(EXPORT_DRAFT_SESSION_KEY);
      }
      setPendingRetestAttach(null);
      return;
    }

    const lot = lotsExt.find((entry) => entry.id === pendingRetestAttach.lotId);
    const latestQc = latestQcByLotId.get(pendingRetestAttach.lotId);
    const isFailedQc =
      latestQc?.dat_hang?.endsWith("RH") || latestQc?.trang_thai === "khong_dat";
    if (!lot || !latestQc || isFailedQc) return;

    setForm((prev) => {
      const exists = prev.assignments.some(
        (assignment) =>
          assignment.lot_id === pendingRetestAttach.lotId &&
          assignment.vehicleIdx === pendingRetestAttach.vehicleIdx,
      );
      if (exists) return prev;

      const currentAssignments = prev.assignments.filter(
        (assignment) => assignment.lot_id === pendingRetestAttach.lotId,
      );
      const usedA = currentAssignments.reduce((sum, item) => sum + (item.kien_a || 0), 0);
      const usedB = currentAssignments.reduce((sum, item) => sum + (item.kien_b || 0), 0);
      const usedC = currentAssignments.reduce((sum, item) => sum + (item.kien_c || 0), 0);
      const usedD = currentAssignments.reduce((sum, item) => sum + (item.kien_d || 0), 0);

      const kienA = Math.max(0, lot.rem_a - usedA);
      const kienB = Math.max(0, lot.rem_b - usedB);
      const kienC = Math.max(0, lot.rem_c - usedC);
      const kienD = Math.max(0, lot.rem_d - usedD);
      const kienBocSnap: Partial<Record<KienKey, string>> = {};
      for (const [k, cnt] of [
        ["a", kienA],
        ["b", kienB],
        ["c", kienC],
        ["d", kienD],
      ] as const) {
        if (cnt > 0) {
          const b = kienBocOf(kienBocMap, lot.id, k, lot.boc);
          if (b) kienBocSnap[k] = b;
        }
      }
      const bocSnap = formatLoaiBocSummary(Object.values(kienBocSnap));

      return {
        ...prev,
        assignments: [
          ...prev.assignments,
          {
            lot_id: lot.id,
            ma_lo: lot.ma_lo,
            vehicleIdx: pendingRetestAttach.vehicleIdx,
            kien_a: kienA,
            kien_b: kienB,
            kien_c: kienC,
            kien_d: kienD,
            loai_banh: roundBanh(Number(lot.loai_banh) || 35),
            ...(bocSnap ? { boc: bocSnap } : {}),
            ...(Object.keys(kienBocSnap).length > 0 ? { kien_boc: kienBocSnap } : {}),
          },
        ],
      };
    });

    showToast(
      `Lô ${pendingRetestAttach.maLo} đã đạt kiểm nghiệm lại và nằm sẵn trên xe ${pendingRetestAttach.vehicleIdx + 1}.`,
    );
    if (typeof window !== "undefined") {
      window.sessionStorage.removeItem(EXPORT_DRAFT_SESSION_KEY);
    }
    setPendingRetestAttach(null);
  }, [latestQcByLotId, lotsExt, pendingRetestAttach, kienBocMap]);

  // -- Drag & Drop -----------------------------------------------------------
  const handleDragStart = (e: React.DragEvent, lotId: string) => {
    e.dataTransfer.setData("lot_id", lotId);
    setDraggingLotId(lotId);
  };
  const handleDragEnd = () => {
    setDraggingLotId(null);
    setDropTarget(null);
  };
  const handleDragOver = (e: React.DragEvent, vIdx: number) => {
    e.preventDefault();
    setDropTarget(vIdx);
  };
  // Gán 1 lô vào 1 xe — dùng chung cho kéo-thả (desktop) và chọn nhanh (mobile)
  // Trả về true nếu đã thêm assignment mới (dùng để hiện toast xác nhận trên mobile)
  const assignLotToVehicle = (lotId: string, vIdx: number): boolean => {
    const lot = lotsExt.find((l) => l.id === lotId);
    if (!lot) return false;
    const latestQc = latestQcByLotId.get(lot.id);
    const isFailedQc =
      latestQc?.dat_hang?.endsWith("RH") || latestQc?.trang_thai === "khong_dat";
    if (isFailedQc) {
      persistExportDraft({
        lotId: lot.id,
        maLo: lot.ma_lo,
        vehicleIdx: vIdx,
      });
      const shouldRetest = window.confirm(
        `Lô ${lot.ma_lo} rớt hạng, cần kiểm nghiệm lại. Bấm OK để chuyển sang form kiểm nghiệm lại.`,
      );
      if (shouldRetest) {
        const params = new URLSearchParams({
          mode: "retest",
          lotId: lot.id,
          maLo: lot.ma_lo,
          chungLoai: lot.loai_csr.replace(/^(CSR|SVR)/, ""),
          ngaySx: form.ngay,
          returnTo: "/dashboard/export",
        });
        window.location.assign(`/dashboard/quality?${params.toString()}`);
        return false;
      }
      if (typeof window !== "undefined") {
        window.sessionStorage.removeItem(EXPORT_DRAFT_SESSION_KEY);
      }
      return false;
    }
    const alreadyInVehicle = form.assignments.some(
      (a) => a.lot_id === lotId && a.vehicleIdx === vIdx,
    );
    if (alreadyInVehicle) return false;
    const rem = getFormRemaining(lot);
    const kienA = Math.max(0, rem.a);
    const kienB = Math.max(0, rem.b);
    const kienC = Math.max(0, rem.c);
    const kienD = Math.max(0, rem.d);
    const kienBocSnap: Partial<Record<KienKey, string>> = {};
    for (const [k, cnt] of [
      ["a", kienA],
      ["b", kienB],
      ["c", kienC],
      ["d", kienD],
    ] as const) {
      if (cnt > 0) {
        const b = kienBocOf(kienBocMap, lot.id, k, lot.boc);
        if (b) kienBocSnap[k] = b;
      }
    }
    const bocSnap = formatLoaiBocSummary(Object.values(kienBocSnap));
    setForm((prev) => ({
      ...prev,
      assignments: [
        ...prev.assignments,
        {
          lot_id: lot.id,
          ma_lo: lot.ma_lo,
          vehicleIdx: vIdx,
          kien_a: kienA,
          kien_b: kienB,
          kien_c: kienC,
          kien_d: kienD,
          loai_banh: roundBanh(Number(lot.loai_banh) || 35),
          ...(bocSnap ? { boc: bocSnap } : {}),
          ...(Object.keys(kienBocSnap).length > 0 ? { kien_boc: kienBocSnap } : {}),
        },
      ],
    }));
    return true;
  };

  // -- Quét QR nhãn kiện để gán thẳng lên xe ---------------------------------
  // QR nhãn = `/product-label?f=<factoryId>&lo=<ma_lo>&kien=A|B|C|D` (nhãn dự đoán).
  // Chỉ nhận kiện đã xác nhận sản xuất (lô Hoàn thành), có KN mới nhất đạt hạng,
  // khớp CSR / loại bành / bọc / yêu cầu chỉ tiêu của đơn và còn bành chưa xuất.
  const qcRequirementFailure = (lotId: string): string | null => {
    if (form.yeu_cau_chi_tieu.length === 0) return null;
    const latestQc = latestQcByLotId.get(lotId);
    if (!latestQc) return "chưa có kết quả kiểm nghiệm";
    for (const req of form.yeu_cau_chi_tieu) {
      const key = CHI_TIEU_KEY[req.ten];
      if (!key) continue;
      const g = latestQc.grade?.[key];
      const metric = g ? getQcMetricValue(g) : null;
      if (metric === null) return `thiếu chỉ tiêu ${req.ten}`;
      if (req.min !== "" && !Number.isNaN(+req.min) && metric < +req.min) {
        return `${req.ten} = ${metric} thấp hơn yêu cầu ${req.min}`;
      }
      if (req.max !== "" && !Number.isNaN(+req.max) && metric > +req.max) {
        return `${req.ten} = ${metric} cao hơn yêu cầu ${req.max}`;
      }
    }
    return null;
  };

  const formatBanhKg = (v: number | string) =>
    String(v ?? "").replace(".", ",");

  // Kiểm tra 1 mã QR nhãn kiện: trả lỗi rõ ràng hoặc thông tin kiện để xác nhận.
  const validateScannedKien = (
    raw: string,
    vIdx: number,
  ): { ok: false; label: string; msg: string } | { ok: true; cand: KienScanCandidate } => {
    const text = (raw || "").trim();
    let f: string | null = null;
    let lo: string | null = null;
    let kienRaw: string | null = null;
    try {
      const url = new URL(text, window.location.origin);
      f = url.searchParams.get("f");
      lo = url.searchParams.get("lo");
      kienRaw = url.searchParams.get("kien");
    } catch {
      /* không phải URL */
    }
    if (!text || !lo || !kienRaw) {
      return { ok: false, label: "Mã không hợp lệ", msg: "Đây không phải QR nhãn kiện thành phẩm." };
    }
    const k = kienRaw.trim().toLowerCase() as KienKey;
    if (!KIEN_KEYS.includes(k)) {
      return { ok: false, label: lo, msg: `Kiện "${kienRaw}" không hợp lệ (chỉ A, B, C, D).` };
    }
    const label = kienLabelOf(lo, k);
    if (f && factoryId && f !== factoryId) {
      return { ok: false, label, msg: `Kiện ${label} thuộc nhà máy khác.` };
    }
    const code = normalizeLotCode(lo);
    const rawLot = dedupeLotsByMaLo(lotsRaw).find((l) => normalizeLotCode(l.ma_lo) === code);
    if (!rawLot) {
      const status = lotStatusByCode.get(code);
      return status
        ? { ok: false, label, msg: `Lô ${lo} chưa hoàn thành (${status}) — chưa xuất được.` }
        : { ok: false, label, msg: `Kiện ${label} chưa sản xuất.` };
    }
    if (!form.chung_loai) {
      return { ok: false, label, msg: "Chọn chủng loại (CSR) của đơn trước khi quét." };
    }
    if (normalizeCsrCode(rawLot.loai_csr) !== normalizeCsrCode(form.chung_loai)) {
      return {
        ok: false,
        label,
        msg: `Lô ${rawLot.ma_lo} khác chủng loại: ${rawLot.loai_csr}, đơn cần ${form.chung_loai}.`,
      };
    }
    if (Number(rawLot[`kien_${k}`] || 0) <= 0) {
      return { ok: false, label, msg: `Kiện ${label} chưa sản xuất.` };
    }
    const latestQc = latestQcByLotId.get(rawLot.id);
    if (!latestQc) {
      return { ok: false, label, msg: `Lô ${rawLot.ma_lo} chưa có kết quả kiểm nghiệm.` };
    }
    if (latestQc.dat_hang?.endsWith("RH") || latestQc.trang_thai === "khong_dat") {
      return {
        ok: false,
        label,
        msg: `Lô ${rawLot.ma_lo} rớt hạng — cần kiểm nghiệm lại trước khi xuất.`,
      };
    }
    const qcFail = qcRequirementFailure(rawLot.id);
    if (qcFail) {
      return { ok: false, label, msg: `Lô ${rawLot.ma_lo} không đạt chỉ tiêu: ${qcFail}.` };
    }
    const boc = kienBocOf(kienBocMap, rawLot.id, k, rawLot.boc) || "";
    const lotLoaiBanh = roundBanh(Number(rawLot.loai_banh) || 35);
    if (
      !kienMatchesSpecs(lotLoaiBanh, boc, form.specs) &&
      !editOriginalKien.has(`${rawLot.id}|${k}`)
    ) {
      const allowedWeights = [...new Set(form.specs.map((s) => roundBanh(Number(s.loai_banh) || 0)))];
      if (!allowedWeights.includes(lotLoaiBanh)) {
        return {
          ok: false,
          label,
          msg: `Lô ${rawLot.ma_lo} bành ${formatBanhKg(lotLoaiBanh)} kg — đơn chỉ chọn bành ${allowedWeights.map((w) => `${formatBanhKg(w)} kg`).join(", ")}.`,
        };
      }
      return {
        ok: false,
        label,
        msg: `Kiện ${label} (${formatBanhKg(lotLoaiBanh)} kg · ${boc || "—"}) không thuộc quy cách bành/bọc đã chọn của đơn.`,
      };
    }
    const field = `kien_${k}` as const;
    const onVehicle = form.assignments
      .filter((a) => a.lot_id === rawLot.id && a.vehicleIdx === vIdx)
      .reduce((s, a) => s + (Number(a[field]) || 0), 0);
    const lot = lotsExt.find((l) => l.id === rawLot.id);
    const rem = lot ? getFormRemaining(lot)[k] : 0;
    if (rem <= 0) {
      if (onVehicle > 0) {
        const last = [...kienScanEntries]
          .reverse()
          .find((e) => e.ok && !e.undone && e.vIdx === vIdx && e.lotId === rawLot.id && e.k === k);
        return {
          ok: false,
          label,
          msg: last
            ? `Kiện ${label} đã được chọn trên xe ${vIdx + 1} (lượt ${last.round}).`
            : `Kiện ${label} đã có đủ trên xe ${vIdx + 1}.`,
        };
      }
      const otherVehicle = form.assignments.find(
        (a) => a.lot_id === rawLot.id && a.vehicleIdx !== vIdx && (Number(a[field]) || 0) > 0,
      );
      if (otherVehicle) {
        return {
          ok: false,
          label,
          msg: `Kiện ${label} đang ở xe ${otherVehicle.vehicleIdx + 1} của đơn này.`,
        };
      }
      const otherOrders = allOrderAssignments.filter(
        (o) =>
          o.id !== editId &&
          (o.assignments || []).some((a) => {
            const resolved = resolveAssignmentLot(a);
            return resolved?.id === rawLot.id && (Number(a[field]) || 0) > 0;
          }),
      );
      if (otherOrders.length > 0) {
        const first = otherOrders[0].ma_don || "khác";
        const more = otherOrders.length > 1 ? ` và ${otherOrders.length - 1} đơn khác` : "";
        return { ok: false, label, msg: `Kiện ${label} đã xuất hết ở đơn ${first}${more}.` };
      }
      return { ok: false, label, msg: `Kiện ${label} đã hết bành để xuất.` };
    }
    return {
      ok: true,
      cand: {
        raw: text,
        lotId: rawLot.id,
        maLo: rawLot.ma_lo,
        k,
        label,
        rem,
        onVehicle,
        boc,
        pallet: kienPalletOf(kienPalletMap, rawLot.id, k, rawLot.pallet || []),
        csr: rawLot.loai_csr,
        loaiBanh: Number(rawLot.loai_banh),
        vIdx,
      },
    };
  };

  const pushKienScanEntry = (entry: Omit<KienScanEntry, "id" | "at" | "round">) => {
    const round = kienScanRoundByVehicle[entry.vIdx] || 1;
    setKienScanEntries((prev) => [
      ...prev,
      { ...entry, round, id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, at: Date.now() },
    ]);
  };

  const commitKienAssign = (cand: KienScanCandidate, banhInput: number) => {
    const banh = Math.max(1, Math.min(cand.rem, Math.round(banhInput) || 0));
    const field = `kien_${cand.k}` as const;
    setForm((prev) => {
      const existing = prev.assignments.find(
        (a) => a.lot_id === cand.lotId && a.vehicleIdx === cand.vIdx,
      );
      if (existing) {
        return {
          ...prev,
          assignments: prev.assignments.map((a) => {
            if (a !== existing) return a;
            const nextKienBoc = {
              ...(a.kien_boc || {}),
              ...(cand.boc ? { [cand.k]: cand.boc } : {}),
            };
            const nextBoc = formatLoaiBocSummary([
              ...splitSavedLoaiBoc(a.boc),
              ...Object.values(nextKienBoc),
            ]);
            return {
              ...a,
              [field]: (a[field] || 0) + banh,
              loai_banh: roundBanh(Number(cand.loaiBanh) || Number(a.loai_banh) || 35),
              ...(nextBoc ? { boc: nextBoc } : {}),
              ...(Object.keys(nextKienBoc).length > 0 ? { kien_boc: nextKienBoc } : {}),
            };
          }),
        };
      }
      return {
        ...prev,
        assignments: [
          ...prev.assignments,
          {
            lot_id: cand.lotId,
            ma_lo: cand.maLo,
            vehicleIdx: cand.vIdx,
            kien_a: 0,
            kien_b: 0,
            kien_c: 0,
            kien_d: 0,
            [field]: banh,
            loai_banh: roundBanh(Number(cand.loaiBanh) || 35),
            ...(cand.boc ? { boc: cand.boc, kien_boc: { [cand.k]: cand.boc } } : {}),
          },
        ],
      };
    });
    pushKienScanEntry({
      vIdx: cand.vIdx,
      ok: true,
      label: cand.label,
      lotId: cand.lotId,
      k: cand.k,
      banh,
      boc: cand.boc,
      pallet: cand.pallet,
      added: cand.onVehicle > 0,
    });
    vibrate(60);
  };

  const undoKienScan = (entry: KienScanEntry) => {
    if (!entry.ok || entry.undone || !entry.lotId || !entry.k || !entry.banh) return;
    const field = `kien_${entry.k}` as const;
    const banh = entry.banh;
    setForm((prev) => ({
      ...prev,
      assignments: prev.assignments
        .map((a) =>
          a.lot_id === entry.lotId && a.vehicleIdx === entry.vIdx
            ? { ...a, [field]: Math.max(0, (a[field] || 0) - banh) }
            : a,
        )
        .filter(
          (a) =>
            !(a.lot_id === entry.lotId && a.vehicleIdx === entry.vIdx) ||
            (a.kien_a || 0) + (a.kien_b || 0) + (a.kien_c || 0) + (a.kien_d || 0) > 0,
        ),
    }));
    setKienScanEntries((prev) => prev.map((e) => (e.id === entry.id ? { ...e, undone: true } : e)));
  };

  const restartKienScanner = (delay = 0) => {
    if (delay > 0) window.setTimeout(() => setKienScanKey((key) => key + 1), delay);
    else setKienScanKey((key) => key + 1);
  };

  const handleKienScanDecoded = (text: string) => {
    if (kienScanVehicleIdx === null) return;
    const trimmed = (text || "").trim();
    const now = Date.now();
    const last = lastKienScanRef.current;
    // Camera đọc lại cùng nhãn trong 3 giây → bỏ qua, không ghi lỗi trùng.
    if (last && last.text === trimmed && now - last.at < 3000) {
      lastKienScanRef.current = { text: trimmed, at: now };
      restartKienScanner(1200);
      return;
    }
    lastKienScanRef.current = { text: trimmed, at: now };
    const result = validateScannedKien(trimmed, kienScanVehicleIdx);
    if (!result.ok) {
      pushKienScanEntry({ vIdx: kienScanVehicleIdx, ok: false, label: result.label, msg: result.msg });
      vibrate([80, 60, 80]);
      restartKienScanner();
      return;
    }
    if (kienQuickConfirm) {
      commitKienAssign(result.cand, result.cand.rem);
      restartKienScanner();
      return;
    }
    setKienScanPending(result.cand);
    setKienScanPendingBanh(result.cand.rem);
  };

  const closeKienScanPending = (confirm: boolean) => {
    if (!kienScanPending) return;
    if (confirm) commitKienAssign(kienScanPending, kienScanPendingBanh);
    lastKienScanRef.current = { text: kienScanPending.raw, at: Date.now() };
    setKienScanPending(null);
    restartKienScanner();
  };

  const openKienScanner = (idx: number) => {
    setKienScanRoundByVehicle((prev) => ({ ...prev, [idx]: (prev[idx] || 0) + 1 }));
    setKienScanPending(null);
    setKienScanOpenRounds(new Set());
    lastKienScanRef.current = null;
    setKienScanVehicleIdx(idx);
    setKienScanKey((key) => key + 1);
  };

  const renderKienScanOverlay = (idx: number, bienTruoc: string) => {
    const round = kienScanRoundByVehicle[idx] || 1;
    const vehicleEntries = kienScanEntries.filter((e) => e.vIdx === idx);
    const timeOf = (at: number) =>
      new Date(at).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    // Tổng trên xe theo (lô, kiện).
    const onVehicle = new Map<string, { lotId: string; k: KienKey; banh: number }>();
    for (const a of form.assignments.filter((x) => x.vehicleIdx === idx)) {
      for (const k of KIEN_KEYS) {
        const n = Number(a[`kien_${k}`]) || 0;
        if (n <= 0) continue;
        const key = `${a.lot_id}|${k}`;
        const cur = onVehicle.get(key);
        onVehicle.set(key, { lotId: a.lot_id, k, banh: (cur?.banh || 0) + n });
      }
    }
    const totalKien = onVehicle.size;
    const totalBanhOnVehicle = [...onVehicle.values()].reduce((s, x) => s + x.banh, 0);
    // Phần đã có trên xe trước đó = trên xe − bành quét được (chưa hoàn tác) ở các lượt.
    const scannedBanh = new Map<string, number>();
    for (const e of vehicleEntries) {
      if (!e.ok || e.undone || !e.lotId || !e.k) continue;
      const key = `${e.lotId}|${e.k}`;
      scannedBanh.set(key, (scannedBanh.get(key) || 0) + (e.banh || 0));
    }
    const preExisting = [...onVehicle.entries()]
      .map(([key, x]) => ({ ...x, banh: x.banh - (scannedBanh.get(key) || 0) }))
      .filter((x) => x.banh > 0);
    const currentEntries = vehicleEntries.filter((e) => e.round === round).reverse();
    const currentOk = currentEntries.filter((e) => e.ok && !e.undone);
    const pastRounds = [...new Set(vehicleEntries.map((e) => e.round))]
      .filter((r) => r !== round)
      .sort((a, b) => b - a);
    const lotCodeOf = (lotId: string) => lotsRaw.find((l) => l.id === lotId)?.ma_lo || "";

    const renderEntry = (e: KienScanEntry) =>
      e.ok ? (
        <li
          key={e.id}
          className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2 ${e.undone ? "border-slate-200 bg-slate-50 opacity-60" : "border-emerald-200 bg-emerald-50"}`}
        >
          <div className="min-w-0 text-xs text-slate-600">
            <div className={`text-sm font-extrabold text-slate-800 ${e.undone ? "line-through" : ""}`}>
              {e.label}
              {e.added && !e.undone && (
                <span className="ml-1.5 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-700">
                  cộng thêm
                </span>
              )}
            </div>
            <div>
              {e.banh} bành · {e.boc || "—"}
              {e.pallet && e.pallet.length > 0 ? ` · ${e.pallet.join(", ")}` : ""}
            </div>
            <div className="text-[11px] text-slate-400">
              {timeOf(e.at)}
              {e.undone ? " · đã hoàn tác" : ""}
            </div>
          </div>
          {!e.undone && (
            <button
              type="button"
              onClick={() => undoKienScan(e)}
              className="shrink-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-600 hover:bg-slate-100"
            >
              Hoàn tác
            </button>
          )}
        </li>
      ) : (
        <li key={e.id} className="rounded-lg border border-red-200 bg-red-50 px-3 py-2">
          <div className="text-xs font-bold text-red-700">{e.msg}</div>
          <div className="text-[11px] text-red-400">{timeOf(e.at)}</div>
        </li>
      );

    return (
      <div className="fixed inset-0 z-[90] overflow-y-auto bg-slate-100">
        <div className="sticky top-0 z-10 bg-slate-900 px-4 py-3 text-white">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 text-sm font-bold">
              Xe {idx + 1}
              {bienTruoc ? ` · ${bienTruoc}` : ""} · lượt {round}: {currentOk.length} kiện
              <div className="text-xs font-semibold text-slate-300">
                Tổng trên xe: {totalKien} kiện / {totalBanhOnVehicle} bành
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setKienScanPending(null);
                setKienScanVehicleIdx(null);
              }}
              className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-brand-700"
            >
              Xong
            </button>
          </div>
          <label className="mt-2 flex items-center gap-2 text-xs font-semibold text-slate-200">
            <input
              type="checkbox"
              checked={kienQuickConfirm}
              onChange={(e) => setKienQuickConfirm(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
            Xác nhận nhanh (gán đủ số bành còn lại, không hỏi lại)
          </label>
        </div>

        <div className="bg-black">
          {kienScanPending ? (
            <div className="flex h-40 items-center justify-center text-sm font-semibold text-slate-300">
              Đã tạm dừng quét — xác nhận kiện bên dưới
            </div>
          ) : (
            <QrScanner
              key={kienScanKey}
              onDecoded={handleKienScanDecoded}
              onCancel={() => setKienScanVehicleIdx(null)}
              hintText="Đưa mã QR trên nhãn kiện thành phẩm vào khung"
              cancelText="Đóng"
              cameraErrorText="Không mở được camera. Hãy cấp quyền camera hoặc tải ảnh chứa QR."
              uploadButtonText="Tải ảnh chứa QR"
              uploadScanningText="Đang xử lý ảnh..."
              uploadNotFoundText="Không tìm thấy mã QR trong ảnh."
              orDividerText="hoặc"
              scanError={null}
            />
          )}
        </div>

        <div className="space-y-4 p-4 pb-40">
          <section>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">
              Lượt {round} (đang quét)
            </h3>
            {currentEntries.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-300 bg-white px-3 py-4 text-center text-xs text-slate-400">
                Chưa quét kiện nào trong lượt này.
              </p>
            ) : (
              <ul className="space-y-2">{currentEntries.map(renderEntry)}</ul>
            )}
          </section>

          {pastRounds.map((r) => {
            const entries = vehicleEntries.filter((e) => e.round === r).reverse();
            const ok = entries.filter((e) => e.ok && !e.undone);
            const open = kienScanOpenRounds.has(r);
            return (
              <section key={r} className="rounded-xl border border-slate-200 bg-white">
                <button
                  type="button"
                  onClick={() =>
                    setKienScanOpenRounds((prev) => {
                      const next = new Set(prev);
                      if (next.has(r)) next.delete(r);
                      else next.add(r);
                      return next;
                    })
                  }
                  className="flex w-full items-center justify-between px-3 py-2.5 text-left text-sm font-bold text-slate-700"
                >
                  <span>
                    Lượt {r} · {ok.length} kiện · {ok.reduce((s, e) => s + (e.banh || 0), 0)} bành
                  </span>
                  <span className="text-xs text-slate-400">{open ? "Thu gọn" : "Xem"}</span>
                </button>
                {open && <ul className="space-y-2 px-3 pb-3">{entries.map(renderEntry)}</ul>}
              </section>
            );
          })}

          {preExisting.length > 0 && (
            <section className="rounded-xl border border-slate-200 bg-white p-3">
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">
                Đã có trên xe trước đó
              </h3>
              <ul className="space-y-1 text-xs text-slate-600">
                {preExisting.map((x) => (
                  <li key={`${x.lotId}|${x.k}`} className="flex justify-between gap-3">
                    <span className="font-bold text-slate-700">{kienLabelOf(lotCodeOf(x.lotId), x.k)}</span>
                    <span>{x.banh} bành</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        {kienScanPending && (
          <div className="fixed inset-x-0 bottom-0 z-20 rounded-t-2xl bg-white p-4 shadow-2xl">
            <div className="mx-auto max-w-md space-y-3">
              <div>
                <div className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  {kienScanPending.onVehicle > 0 ? "Cộng thêm vào xe" : "Xác nhận kiện"} {kienScanPending.vIdx + 1}
                </div>
                <div className="text-xl font-extrabold text-slate-800">{kienScanPending.label}</div>
                <div className="mt-1 text-xs text-slate-600">
                  {kienScanPending.csr} · bành {formatBanhKg(kienScanPending.loaiBanh)} kg · {kienScanPending.boc || "—"}
                  {kienScanPending.pallet.length > 0 ? ` · ${kienScanPending.pallet.join(", ")}` : ""}
                </div>
                <div className="text-xs text-slate-600">
                  Còn lại: <b>{kienScanPending.rem} bành</b>
                  {kienScanPending.onVehicle > 0 ? ` · đã có ${kienScanPending.onVehicle} bành trên xe` : ""}
                </div>
              </div>
              <div className="flex items-center justify-center gap-4">
                <button
                  type="button"
                  onClick={() => setKienScanPendingBanh((n) => Math.max(1, n - 1))}
                  className="h-12 w-12 rounded-xl border border-slate-300 text-2xl font-bold text-slate-700 hover:bg-slate-100"
                >
                  −
                </button>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={kienScanPending.rem}
                  value={kienScanPendingBanh}
                  onChange={(e) => {
                    const n = Number(e.target.value) || 0;
                    setKienScanPendingBanh(Math.max(1, Math.min(kienScanPending.rem, n)));
                  }}
                  className="h-12 w-24 rounded-xl border border-slate-300 text-center text-xl font-extrabold outline-none focus:border-brand-600"
                />
                <button
                  type="button"
                  onClick={() => setKienScanPendingBanh((n) => Math.min(kienScanPending.rem, n + 1))}
                  className="h-12 w-12 rounded-xl border border-slate-300 text-2xl font-bold text-slate-700 hover:bg-slate-100"
                >
                  +
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => closeKienScanPending(false)}
                  className="rounded-xl border border-slate-300 px-4 py-3 text-sm font-bold text-slate-600 hover:bg-slate-100"
                >
                  Bỏ qua
                </button>
                <button
                  type="button"
                  onClick={() => closeKienScanPending(true)}
                  className="rounded-xl bg-brand-600 px-4 py-3 text-sm font-bold text-white hover:bg-brand-700"
                >
                  Xác nhận
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  const handleDrop = (e: React.DragEvent, vIdx: number) => {
    e.preventDefault();
    setDropTarget(null);
    const lotId = e.dataTransfer.getData("lot_id");
    assignLotToVehicle(lotId, vIdx);
  };

  // Chọn nhanh gán lô vào xe trên mobile (thay thế kéo-thả không hoạt động trên cảm ứng)
  const handleMobileAssign = (lot: LotExt, vIdx: number) => {
    if (assignLotToVehicle(lot.id, vIdx)) {
      showToast(`Đã gán lô ${lot.ma_lo} vào xe ${vIdx + 1}`);
    }
  };

  const reconcileLotStatuses = useCallback(
    async (
      affectedLotIds: string[],
      orderSnapshot: Array<{
        id?: string;
        assignments?: Assignment[];
        trang_thai?: string | null;
      }>,
    ) => {
      const uniqueLotIds = [...new Set(affectedLotIds)].filter(Boolean);
      if (uniqueLotIds.length === 0 || !factoryId) return;

      const { data: affectedLots, error: lotsError } = await supabase
        .from("lots")
        .select("id,tong_banh,trang_thai")
        .eq("factory_id", factoryId)
        .in("id", uniqueLotIds);

      if (lotsError) throw new Error(lotsError.message);

      for (const lot of affectedLots || []) {
        const lotId = lot.id;
        const assigned = orderSnapshot.reduce(
          (sum, order) =>
            getExportOrderStatus({ trang_thai: order.trang_thai }) ===
            EXPORT_ORDER_STATUS_APPROVED
              ? sum + getOrderAssignedCount(order, lotId)
              : sum,
          0,
        );
        const nextStatus =
          assigned > 0 && assigned >= Number(lot.tong_banh || 0)
            ? "Xuất hàng"
            : "Hoàn thành";

        if (normalizeLotStatus(lot.trang_thai) === normalizeLotStatus(nextStatus)) {
          continue;
        }

        const { error: updateError } = await supabase
          .from("lots")
          .update({ trang_thai: nextStatus })
          .eq("id", lotId);

        if (updateError) throw new Error(updateError.message);
      }
    },
    [factoryId],
  );

  // -- Vehicle image upload --------------------------------------------------
  const handleVehicleImageUpload = async (
    vehicleIdx: number,
    files: FileList | null,
  ) => {
    if (!files || !factoryId) return;
    const vehicle = form.vehicles[vehicleIdx];
    const currentUrls = vehicle.image_urls ?? [];
    const remaining = 6 - currentUrls.length;
    if (remaining <= 0) return;
    const toUpload = Array.from(files).slice(0, remaining);
    setUploadingVehicleIdx(vehicleIdx);
    try {
      const uploaded: string[] = [];
      const uploadErrors: string[] = [];
      for (const rawFile of toUpload) {
        // Chuẩn hóa theo nội dung thật (chuyển HEIC sang JPEG) trước khi upload — ảnh xe được
        // nhúng vào PDF biên bản xuất hàng, file HEIC sẽ không nhúng được. Xem
        // src/lib/image-format.ts.
        const prepared = await prepareImageForUpload(rawFile);
        if (!prepared.ok) {
          uploadErrors.push(`${rawFile.name}: ${prepared.reason}`);
          continue;
        }
        const file = prepared.file;
        const ext = file.name.split(".").pop() ?? "jpg";
        const path = `${factoryId}/vehicles/${Date.now()}_${Math.random().toString(36).slice(2, 6)}.${ext}`;
        const { error } = await supabase.storage
          .from("order-files")
          .upload(path, file, { upsert: true, contentType: file.type });
        if (error) continue;
        const { data: urlData } = supabase.storage
          .from("order-files")
          .getPublicUrl(path);
        uploaded.push(urlData.publicUrl);
      }
      if (uploadErrors.length > 0) {
        showToast(`Một số ảnh không tải được:\n${uploadErrors.join("\n")}`, "error");
      }
      if (uploaded.length > 0) {
        setForm((p) => ({
          ...p,
          vehicles: p.vehicles.map((v, i) =>
            i === vehicleIdx
              ? { ...v, image_urls: [...(v.image_urls ?? []), ...uploaded] }
              : v,
          ),
        }));
        // OCR tất cả ảnh vừa upload (tối đa 6), khử trùng và tự gán vào 2 ô
        // theo quy tắc: biển có số đầu nhỏ hơn -> Biển trước, số đầu lớn hơn -> Biển sau
        setOcrLoadingVehicleIdx(vehicleIdx);
        void Promise.all(
          uploaded.map((imageUrl) =>
            fetch("/api/export/ocr-plate", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ imageUrl }),
            })
              .then((r) => r.json() as Promise<{ plate?: string | null }>)
              .then((d) => d.plate ?? null)
              .catch(() => null),
          ),
        )
          .then((results) => {
            const detected = results.filter((p): p is string => !!p);
            if (detected.length === 0) {
              showToast("Không đọc được biển số từ ảnh", "error");
              return;
            }
            // Đếm tần suất từng biển số (nhiều ảnh có thể chụp trùng 1 biển),
            // chỉ giữ lại tối đa 2 giá trị khác nhau xuất hiện nhiều nhất — loại nhiễu OCR
            const order: string[] = [];
            const freq = new Map<string, number>();
            for (const plate of detected) {
              if (!freq.has(plate)) order.push(plate);
              freq.set(plate, (freq.get(plate) ?? 0) + 1);
            }
            const distinct = order
              .slice()
              .sort(
                (a, b) =>
                  (freq.get(b) ?? 0) - (freq.get(a) ?? 0) ||
                  order.indexOf(a) - order.indexOf(b),
              )
              .slice(0, 2);

            const leadingDigits = (plate: string) => {
              const m = plate.match(/^\d+/);
              return m ? parseInt(m[0], 10) : Number.MAX_SAFE_INTEGER;
            };

            const fill: { bien_truoc?: string; bien_sau?: string } = {};

            if (distinct.length === 1) {
              // Chỉ nhận diện được 1 biển số — điền vào ô trống đầu tiên
              if (!vehicle.bien_truoc) fill.bien_truoc = distinct[0];
              else if (!vehicle.bien_sau) fill.bien_sau = distinct[0];
            } else {
              const [a, b] = distinct;
              const front = leadingDigits(a) <= leadingDigits(b) ? a : b;
              const back = front === a ? b : a;
              if (!vehicle.bien_truoc) fill.bien_truoc = front;
              if (!vehicle.bien_sau) fill.bien_sau = back;
            }

            if (fill.bien_truoc || fill.bien_sau) {
              setForm((p) => ({
                ...p,
                vehicles: p.vehicles.map((v, i) =>
                  i === vehicleIdx ? { ...v, ...fill } : v,
                ),
              }));
              const parts = [
                fill.bien_truoc && `trước ${fill.bien_truoc}`,
                fill.bien_sau && `sau ${fill.bien_sau}`,
              ].filter(Boolean);
              showToast(`Đã tự điền biển số: ${parts.join(", ")}`, "success");
            } else {
              showToast(
                `Đã nhận diện biển số: ${distinct.join(", ")} (Biển trước/sau đã có dữ liệu)`,
                "error",
              );
            }
          })
          .finally(() => {
            setOcrLoadingVehicleIdx(null);
          });
      }
    } finally {
      setUploadingVehicleIdx(null);
    }
  };

  // -- Yeu cau chi tieu ------------------------------------------------------
  const toggleChiTieu = (ten: string) => {
    setForm((prev) => {
      const exists = prev.yeu_cau_chi_tieu.find((r) => r.ten === ten);
      if (exists)
        return {
          ...prev,
          yeu_cau_chi_tieu: prev.yeu_cau_chi_tieu.filter((r) => r.ten !== ten),
        };
      return {
        ...prev,
        yeu_cau_chi_tieu: [...prev.yeu_cau_chi_tieu, { ten, min: "", max: "" }],
      };
    });
  };
  const updateChiTieu = (ten: string, field: "min" | "max", val: string) => {
    setForm((prev) => ({
      ...prev,
      yeu_cau_chi_tieu: prev.yeu_cau_chi_tieu.map((r) =>
        r.ten === ten ? { ...r, [field]: val } : r,
      ),
    }));
  };

  // -- Save ------------------------------------------------------------------
  const handleSave = async () => {
    if (!factoryId) return;
    if (!form.ma_don) {
      showToast("Chưa có mã đơn - cần chọn KH + số thông báo + ngày", "error");
      return;
    }
    // GĐ3 (2026-11-30): người trực xuất hàng BẮT BUỘC (tạo mới + sửa; server chặn khi tạo mới — migration 20261229).
    if (form.nguoi_xuat_hang_ids.length === 0) {
      setDutyMissingKey(`${view}:${editId ?? ""}`);
      showToast("Chọn người trực xuất hàng", "error");
      return;
    }
    setSaving(true);
    try {
      // Loại bỏ các dòng assignment có tổng 4 kiện = 0 trước khi validate & lưu DB
      const activeAssignments = form.assignments.filter(
        (a) =>
          (Number(a.kien_a) || 0) +
            (Number(a.kien_b) || 0) +
            (Number(a.kien_c) || 0) +
            (Number(a.kien_d) || 0) >
          0,
      );

      // Server-side validation: ngăn over-commit khi nhiều đơn cùng assign một lô
      if (activeAssignments.length > 0) {
        const { error: validErr } = await supabase.rpc("validate_export_assignments", {
          p_factory_id: factoryId,
          p_exclude_order_id: editId ?? null,
          p_assignments: activeAssignments,
        });
        if (validErr) {
          showToast(validErr.message, "error");
          return;
        }
      }

      // Enrich từng dòng assignment với loại bành và bọc thật của từng kiện (snapshot JSONB)
      // để PDF/Thống kê/EUDR không bao giờ bị lệch khi lô đổi bọc hoặc đơn có nhiều quy cách.
      // Dựng object sạch (không spread ...a) để không giữ lại boc/kien_boc cũ khi kiện hạ về 0.
      const enrichedAssignments: Assignment[] = activeAssignments.map((a) => {
        const lot = resolveAssignmentLot(a);
        const actualLoaiBanh = resolveAssignmentLoaiBanh(a, {
          lotById,
          canonicalLotByCode,
          fallbackLoaiBanh: form.specs[0]?.loai_banh ?? 35,
        });
        const kienBocSnap: Partial<Record<KienKey, string>> = {};
        for (const k of KIEN_KEYS) {
          if ((Number(a[`kien_${k}`]) || 0) <= 0) continue;
          const b = lot
            ? kienBocOf(kienBocMap, lot.id, k, lot.boc) ||
              String(a.kien_boc?.[k] ?? "").trim() ||
              String(a.boc ?? "").trim()
            : String(a.kien_boc?.[k] ?? "").trim() || String(a.boc ?? "").trim();
          if (b) kienBocSnap[k] = b;
        }
        const bocSummary = formatLoaiBocSummary(Object.values(kienBocSnap));
        return {
          lot_id: a.lot_id,
          ma_lo: lot?.ma_lo || a.ma_lo,
          vehicleIdx: a.vehicleIdx,
          kien_a: Number(a.kien_a) || 0,
          kien_b: Number(a.kien_b) || 0,
          kien_c: Number(a.kien_c) || 0,
          kien_d: Number(a.kien_d) || 0,
          loai_banh: actualLoaiBanh,
          ...(bocSummary ? { boc: bocSummary } : {}),
          ...(Object.keys(kienBocSnap).length > 0 ? { kien_boc: kienBocSnap } : {}),
        };
      });

      const savedSummary = summarizeOrderSpecs(enrichedAssignments, {
        lotById,
        canonicalLotByCode,
        kienBocMap,
        fallbackLoaiBanh: form.specs[0]?.loai_banh ?? 35,
      });

      // Cột tóm tắt export_orders.loai_banh = loại bành có tổng bành lớn nhất (hoặc dòng đầu)
      const banhByWeight = new Map<number, number>();
      for (const row of savedSummary.bySpec) {
        banhByWeight.set(row.loai_banh, (banhByWeight.get(row.loai_banh) || 0) + row.banh);
      }
      let primaryLoaiBanh = form.specs[0]?.loai_banh ?? 35;
      let maxBanhForWeight = -1;
      for (const [w, b] of banhByWeight.entries()) {
        if (b > maxBanhForWeight) {
          maxBanhForWeight = b;
          primaryLoaiBanh = w;
        }
      }
      // Cột tóm tắt export_orders.loai_boc = các bọc không trùng nối "; " (tránh đứt ở dấu phẩy "0,04")
      const summaryLoaiBoc =
        savedSummary.distinctBoc.length > 0
          ? formatLoaiBocSummary(savedSummary.distinctBoc)
          : formatLoaiBocSummary(form.specs.map((s) => s.loai_boc));

      const basePayload = {
        factory_id: factoryId,
        ma_don: form.ma_don,
        ngay: form.ngay,
        so_thong_bao: form.so_thong_bao,
        so_hoa_don: form.so_hoa_don,
        so_hop_dong: form.so_hop_dong,
        customer_id: form.customer_id || null,
        chung_loai: form.chung_loai,
        loai_pallet: form.loai_pallet,
        // GĐ3B (cột của migration 20261118): Rời luôn false.
        xuat_nap: !isRoiPallet(form.loai_pallet) && form.xuat_nap === true,
        vehicles: form.vehicles,
        assignments: enrichedAssignments,
        yeu_cau_chi_tieu: form.yeu_cau_chi_tieu,
        nguoi_xuat_hang_ids: form.nguoi_xuat_hang_ids,
        is_eudr: form.is_eudr === true,
        tong_banh: totalBanh,
      };
      const payload = {
        ...basePayload,
        loai_banh: primaryLoaiBanh,
        loai_boc: summaryLoaiBoc,
      };
      const newLotIds = [...new Set(enrichedAssignments.map((a) => a.lot_id))];
      if (editId) {
        const oldOrder = orders.find((o) => o.id === editId);
        if (!oldOrder || !canEditOrder(oldOrder)) {
          showToast("Bạn không có quyền sửa đơn này.", "error");
          return;
        }
        const oldLotIds = oldOrder?.assignments?.length
          ? [...new Set(oldOrder.assignments.map((a: Assignment) => a.lot_id))]
          : [];
        const metaFields = {
          trang_thai: getExportOrderStatus(oldOrder),
          created_by: oldOrder.created_by || currentUser?.id || null,
          approved_by: oldOrder.approved_by || null,
          approved_at: oldOrder.approved_at || null,
        };
        let { error } = await supabase
          .from("export_orders")
          .update({ ...payload, ...metaFields })
          .eq("id", editId);
        if (error && (error.code === "42703" || /loai_banh|loai_boc/i.test(error.message || ""))) {
          ({ error } = await supabase
            .from("export_orders")
            .update({ ...basePayload, ...metaFields })
            .eq("id", editId));
        }
        if (error) {
          showToast(
            /is_eudr|column/i.test(error.message || "")
              ? "Cần chạy migration 20261279_export_orders_is_eudr.sql trước khi lưu trường Hàng EUDR."
              : error.message,
            "error",
          );
          return;
        }
        const { data: latestOrders, error: snapshotError } = await supabase
          .from("export_orders")
          .select("id,assignments,trang_thai")
          .eq("factory_id", factoryId);
        if (snapshotError) {
          showToast(snapshotError.message, "error");
          return;
        }
        await reconcileLotStatuses(
          [...oldLotIds, ...newLotIds],
          (latestOrders || []) as Array<{ id?: string; assignments?: Assignment[] }>,
        );
        showToast("Đã cập nhật đơn xuất hàng");
      } else {
        const metaFields = {
          trang_thai: EXPORT_ORDER_STATUS_PENDING,
          created_by: currentUser?.id || null,
          approved_by: null,
          approved_at: null,
        };
        let { data: insertedOrder, error } = await supabase
          .from("export_orders")
          .insert({ ...payload, ...metaFields })
          .select("id")
          .single();
        if (error && (error.code === "42703" || /loai_banh|loai_boc/i.test(error.message || ""))) {
          ({ data: insertedOrder, error } = await supabase
            .from("export_orders")
            .insert({ ...basePayload, ...metaFields })
            .select("id")
            .single());
        }
        if (error || !insertedOrder) {
          showToast(
            error && /is_eudr|column/i.test(error.message || "")
              ? "Cần chạy migration 20261279_export_orders_is_eudr.sql trước khi lưu trường Hàng EUDR."
              : error?.message || "Không tạo được đơn xuất hàng",
            "error",
          );
          return;
        }
        const { data: latestOrders, error: snapshotError } = await supabase
          .from("export_orders")
          .select("id,assignments,trang_thai")
          .eq("factory_id", factoryId);
        if (snapshotError) {
          showToast(snapshotError.message, "error");
          return;
        }
        await reconcileLotStatuses(
          newLotIds,
          (latestOrders || []) as Array<{ id?: string; assignments?: Assignment[] }>,
        );
        showToast("Đã tạo đơn xuất hàng mới");
        setKpiPrompt({ recordId: insertedOrder.id, recordLabel: form.ma_don });
      }
      setView("list");
      setEditId(null);
      setLotSpecFilterIdx(null);
      setForm(emptyForm(isNMCP ? "SVR" : "CSR"));
      void loadData(factoryId);
      void loadLots(factoryId);
      void loadQcResults(factoryId);
      setStatsRefreshKey((k) => k + 1);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Lỗi không xác định",
        "error",
      );
    } finally {
      setSaving(false);
    }
  };

  // -- Delete ----------------------------------------------------------------
  const handleDelete = async (id: string) => {
    if (!factoryId) return;
    const order = orders.find((o) => o.id === id);
    if (!order) return;
    if (!canDeleteOrder(order)) {
      showToast("Bạn không có quyền xóa đơn này.", "error");
      return;
    }
    // Lấy assignments fresh từ DB trước khi xóa — tránh trường hợp state stale
    // khiến affectedLotIds = [] và reconcileLotStatuses không chạy, lô kẹt "Xuất hàng"
    const { data: freshOrder } = await supabase
      .from("export_orders")
      .select("id, assignments")
      .eq("id", id)
      .single();
    const affectedLotIds = freshOrder?.assignments?.length
      ? [
          ...new Set(
            (freshOrder.assignments as Assignment[])
              .map((a) => a.lot_id)
              .filter(Boolean),
          ),
        ]
      : [];

    const { error } = await supabase
      .from("export_orders")
      .delete()
      .eq("id", id);

    if (error) {
      showToast(error.message, "error");
      return;
    }

    if (affectedLotIds.length > 0) {
      const { data: latestOrders, error: snapshotError } = await supabase
        .from("export_orders")
        .select("id,assignments,trang_thai")
        .eq("factory_id", factoryId);
      if (snapshotError) {
        showToast(snapshotError.message, "error");
        return;
      }
      await reconcileLotStatuses(affectedLotIds, latestOrders ?? []);
    }

    setDelConfirm(null);
    showToast("Đã xóa đơn xuất hàng");
    void loadData(factoryId);
    void loadLots(factoryId);
    void loadQcResults(factoryId);
  };

  const handleApproveOrder = async (order: ExportOrder) => {
    if (!factoryId || !currentUser?.id) return;
    if (!canApproveOrders) {
      showToast("Bạn không có quyền phê duyệt đơn này.", "error");
      return;
    }
    if (getExportOrderStatus(order) !== EXPORT_ORDER_STATUS_PENDING) {
      showToast("Đơn này đã được phê duyệt.", "error");
      return;
    }

    const approvePayload = {
      trang_thai: EXPORT_ORDER_STATUS_APPROVED,
      approved_by: currentUser.id,
      approved_at: new Date().toISOString(),
    };
    // Tên người duyệt in trên dấu bảo chứng (migration 20261249). Chưa có cột ⇒ ghi như cũ.
    let { error } = await supabase
      .from("export_orders")
      .update({ ...approvePayload, approved_by_name: currentUser.full_name || currentUser.username || null })
      .eq("id", order.id);
    if (error && (error.code === "42703" || /approved_by_name/.test(error.message || ""))) {
      ({ error } = await supabase.from("export_orders").update(approvePayload).eq("id", order.id));
    }

    if (error) {
      showToast(error.message, "error");
      return;
    }

    const affectedLotIds = order.assignments?.length
      ? [...new Set(order.assignments.map((assignment) => assignment.lot_id))]
      : [];
    if (affectedLotIds.length > 0) {
      const { data: latestOrders, error: snapshotError } = await supabase
        .from("export_orders")
        .select("id,assignments,trang_thai")
        .eq("factory_id", factoryId);
      if (snapshotError) {
        showToast(snapshotError.message, "error");
        return;
      }
      await reconcileLotStatuses(
        affectedLotIds,
        (latestOrders || []) as Array<{
          id?: string;
          assignments?: Assignment[];
          trang_thai?: string | null;
        }>,
      );
    }

    showToast("Đã phê duyệt đơn xuất hàng");
    void loadData(factoryId);
    void loadLots(factoryId);
    void loadQcResults(factoryId);
  };

  // -- Create customer inline ------------------------------------------------
  const handleCreateCustomer = async () => {
    if (!factoryId) return;
    if (!custForm.ma_kh || !custForm.ten_kh_en) {
      setCustError("Cần điền Mã KH và Tên KH");
      return;
    }
    setCustSaving(true);
    setCustError(null);
    try {
      const { data, error } = await supabase
        .from("customers")
        .insert({ ...custForm, factory_id: factoryId })
        .select("id,ma_kh,ten_kh_en,quoc_gia,dia_chi,email,nguoi_lien_he")
        .single();
      if (error) {
        setCustError(error.message);
        return;
      }
      setCustomers((prev) => [...prev, data]);
      setForm((p) => ({ ...p, customer_id: data.id }));
      setCustModal(false);
      setCustForm(emptyCustomerForm());
      showToast(`Đã tạo khách hàng ${data.ten_kh_en}`);
    } catch (err) {
      setCustError(err instanceof Error ? err.message : "Lỗi không xác định");
    } finally {
      setCustSaving(false);
    }
  };

  // -- Filtered orders -------------------------------------------------------
  const filtered = useMemo(() => {
    const byStatus =
      statusTab === "all" ? orders : orders.filter((o) => getExportOrderStatus(o) === statusTab);
    const byEudr =
      filterEudr === ""
        ? byStatus
        : filterEudr === "yes"
          ? byStatus.filter((o) => o.is_eudr === true)
          : byStatus.filter((o) => o.is_eudr !== true);
    if (!search.trim()) return byEudr;
    const query = search.trim().toLowerCase();
    const normQuery = normalizeLotCode(query);

    return byEudr.filter((o) => {
      if (o.ma_don?.toLowerCase().includes(query)) return true;
      if (
        o.customers?.ten_kh_en?.toLowerCase().includes(query) ||
        o.customers?.ma_kh?.toLowerCase().includes(query)
      ) {
        return true;
      }
      if (
        o.so_hop_dong?.toLowerCase().includes(query) ||
        o.so_thong_bao?.toLowerCase().includes(query) ||
        o.so_hoa_don?.toLowerCase().includes(query)
      ) {
        return true;
      }
      const hasLot = (o.assignments || []).some((a) => {
        if (!a.ma_lo) return false;
        const lotLower = a.ma_lo.toLowerCase();
        if (lotLower.includes(query)) return true;
        if (normQuery && normalizeLotCode(a.ma_lo).includes(normQuery)) return true;
        return false;
      });
      if (hasLot) return true;
      const hasVehicle = (o.vehicles || []).some(
        (v) =>
          v.bien_truoc?.toLowerCase().includes(query) ||
          v.bien_sau?.toLowerCase().includes(query),
      );
      if (hasVehicle) return true;
      return false;
    });
  }, [orders, search, statusTab, filterEudr]);

  // -- Quét QR biên bản xuất hàng -------------------------------------------
  // QR in trên biên bản = `${origin}/dashboard/eudr?order=${ma_don}`.
  const handleScanDecoded = useCallback(
    (text: string) => {
      setScanning(false);
      const raw = (text || "").trim();
      if (!raw) return;
      let code: string | null = null;
      try {
        const url = new URL(raw);
        code = url.searchParams.get("order");
      } catch {
        /* không phải URL */
      }
      if (!code) {
        const m = raw.match(/XH-[^\s?&#]+/i);
        if (m) code = m[0];
      }
      if (code) {
        const found = orders.find(
          (o) => (o.ma_don || "").toLowerCase() === code!.toLowerCase(),
        );
        setStatusTab("all");
        setSearch(found?.ma_don || code);
        if (found) setExpandedIds((prev) => new Set(prev).add(found.id));
        return;
      }
      setSearch(raw);
    },
    [orders],
  );

  // -- RENDER: Toast ---------------------------------------------------------
  const Toast = () =>
    toast ? (
      <div
        className={`fixed bottom-6 right-6 z-50 flex items-center gap-2 px-5 py-3 rounded-xl shadow-lg text-white text-sm font-bold ${toast.type === "error" ? "bg-red-600" : "bg-emerald-600"}`}
      >
        {toast.type === "error" ? (
          <AlertTriangle size={16} />
        ) : (
          <Check size={16} />
        )}{" "}
        {toast.msg}
      </div>
    ) : null;

  // -- RENDER: LIST ----------------------------------------------------------
  if (view === "list") {
    const canCreateOrder = hasPermission(currentUser, "export.create");
    const searchTrim = search.trim();
    const searchNorm = normalizeLotCode(searchTrim);
    const LIST_COLS = 8;
    const allExpanded =
      filtered.length > 0 && filtered.every((o) => expandedIds.has(o.id));
    const statusTabs: SegmentedTabItem<ExportStatusTab>[] = [
      { key: "all", label: "Tất cả đơn", icon: FileOutput, count: stats.total },
      { key: EXPORT_ORDER_STATUS_PENDING, label: "Chờ phê duyệt", icon: Clock, count: stats.pending },
      { key: EXPORT_ORDER_STATUS_APPROVED, label: "Đã phê duyệt", icon: Check, count: stats.total - stats.pending },
    ];
    const toggleExpanded = (id: string) =>
      setExpandedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });

    return (
      <div className={moduleThemeClass("ocean")}>
        <PageBackgroundMotif theme="ocean"/>
        <Toast />
        {kpiPrompt && (
          <KpiLinkPrompt
            factoryId={factoryId}
            moduleCode="export:create"
            recordId={kpiPrompt.recordId}
            recordLabel={kpiPrompt.recordLabel}
            recordUrl="/dashboard/export"
            onDone={() => setKpiPrompt(null)}
          />
        )}
        <PageHeaderBanner
          title="Xuất hàng"
          subtitle="Quản lý đơn xuất hàng"
          theme="ocean"
          icon={FileOutput}
          action={
            canCreateOrder ? (
              <button
                onClick={() => {
                  const prefix: "CSR" | "SVR" = isNMCP ? "SVR" : "CSR";
                  const initCsr = csrOpts[0] || `${prefix}10`;
                  const initBanh = getLoaiBanhOptions(initCsr, grade)[0] ?? 35;
                  const initBoc =
                    defaultBoc(packaging, dayChuyenForCsr(initCsr, grade), initCsr) ||
                    getBocOpts(initCsr, packaging, grade)[0] ||
                    "";
                  setForm({
                    ...emptyForm(prefix, { loai_banh: initBanh, loai_boc: initBoc }),
                    chung_loai: initCsr,
                  });
                  setEditId(null);
                  setLotSpecFilterIdx(null);
                  setView("add");
                  setKienScanEntries([]);
                }}
                className="flex items-center gap-2 px-5 py-2.5 bg-white hover:bg-slate-50 text-brand-700 font-bold rounded-xl shadow-md transition-all"
              >
                <Plus size={16} /> Tạo đơn xuất
              </button>
            ) : undefined
          }
        />

        <SegmentedTabs
          items={[
            { key: "orders", label: "Danh sách đơn", icon: FileOutput, count: stats.total },
            { key: "stats", label: "Thống kê", icon: BarChart3 },
          ]}
          value={listMode}
          onChange={setListMode}
          className="mb-4"
          ariaLabel="Chọn chế độ xem Xuất hàng"
        />

        {listMode === "stats" ? (
          factoryId ? <ExportStatsTab factoryId={factoryId} refreshKey={statsRefreshKey} /> : null
        ) : (
        <>
        <StatGrid cols={4} className="mb-4">
          <StatCard icon={FileOutput} label="Tổng đơn xuất" value={stats.total.toLocaleString("vi-VN")} loading={loading} />
          <StatCard
            icon={Clock}
            label="Chờ phê duyệt"
            value={stats.pending.toLocaleString("vi-VN")}
            valueTone={stats.pending > 0 ? "warn" : "default"}
            loading={loading}
          />
          <StatCard
            icon={Package}
            label="Tổng bành xuất"
            value={stats.tongBanh.toLocaleString("vi-VN")}
            valueTone="good"
            loading={loading}
          />
          <StatCard icon={Truck} label="Tổng xe vận chuyển" value={stats.tongXe.toLocaleString("vi-VN")} loading={loading} />
        </StatGrid>

        <SegmentedTabs
          items={statusTabs}
          value={statusTab}
          onChange={setStatusTab}
          className="mb-4"
          ariaLabel="Lọc theo trạng thái phê duyệt"
        />

        <FilterBar
          layout="grid"
          activeCount={[search, filterLoai, filterFrom, filterTo, filterEudr].filter(Boolean).length}
        >
          <div className="flex h-10 w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 focus-within:border-mod-600 sm:col-span-2 lg:col-span-4 xl:col-span-2">
            <Search size={15} className="shrink-0 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm mã đơn, khách hàng, số lô..."
              className="min-w-0 flex-1 bg-transparent text-sm outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="shrink-0 text-slate-400 hover:text-slate-600"
                aria-label="Xóa ô tìm"
              >
                <X size={14} />
              </button>
            )}
            <button
              type="button"
              onClick={() => setScanning(true)}
              className="flex h-7 shrink-0 items-center gap-1 rounded-lg bg-mod-50 px-2 text-xs font-bold text-mod-800 hover:bg-mod-200"
              title="Quét QR biên bản xuất hàng"
            >
              <ScanLine size={14} /> Quét QR
            </button>
          </div>
          <select
            value={filterLoai}
            onChange={(e) => setFilterLoai(e.target.value)}
            className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-mod-600"
          >
            <option value="">Tất cả loại CSR</option>
            {csrOpts.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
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
            value={filterEudr}
            onChange={(e) => setFilterEudr(e.target.value as "" | "yes" | "no")}
            title="Hàng EUDR"
            className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-emerald-600"
          >
            <option value="">Tất cả EUDR</option>
            <option value="yes">Có EUDR</option>
            <option value="no">Không EUDR</option>
          </select>
          {(() => {
            const hasFilter = !!(search || filterLoai || filterFrom || filterTo || filterEudr);
            return (
            <button
              type="button"
              disabled={!hasFilter}
              onClick={() => {
                setSearch("");
                setFilterLoai("");
                setFilterFrom("");
                setFilterTo("");
                setFilterEudr("");
              }}
              className="flex h-10 w-full items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-600 hover:border-red-300 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-slate-200 disabled:hover:text-slate-600"
            >
              <X size={14} /> Xóa lọc
            </button>
            );
          })()}
        </FilterBar>

        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs text-slate-500">
            {loading ? "" : `${filtered.length.toLocaleString("vi-VN")} đơn`}
          </span>
          <ExpandAllToggle
            allExpanded={allExpanded}
            disabled={filtered.length === 0}
            onExpandAll={() => setExpandedIds(new Set(filtered.map((o) => o.id)))}
            onCollapseAll={() => setExpandedIds(new Set())}
          />
        </div>

        <ResponsiveTableWrapper>
          <table className="enterprise-table dense min-w-[980px]">
            <thead>
              <tr>
                <th>Mã đơn</th>
                <th>Ngày</th>
                <th>Khách hàng</th>
                <th>Loại / Trạng thái</th>
                <th className="text-right">Xe</th>
                <th className="text-right">Tổng bành</th>
                <th>Hợp đồng</th>
                <ExpandHeaderCell>Thao tác</ExpandHeaderCell>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <ListState kind="loading" asRow colSpan={LIST_COLS} />
              ) : filtered.length === 0 ? (
                <ListState
                  kind="empty"
                  message="Không có đơn xuất hàng nào phù hợp"
                  asRow
                  colSpan={LIST_COLS}
                />
              ) : (
                filtered.map((order) => {
                  const orderStatus = getExportOrderStatus(order);
                  const allowEdit = canEditOrder(order);
                  const allowDelete = canDeleteOrder(order);
                  const allowApprove =
                    canApproveOrders && orderStatus === EXPORT_ORDER_STATUS_PENDING;
                  const orderGrants = grantsByOrderId[order.id] || [];

                  const orderSpecInfo = summarizeOrderSpecs(order.assignments, {
                    lotById,
                    canonicalLotByCode,
                    kienBocMap,
                    fallbackLoaiBanh: order.loai_banh,
                    fallbackLoaiBoc: order.loai_boc,
                    fallbackTongBanh: order.tong_banh,
                  });

                  const detail = (
                    <div className="grid grid-cols-1 gap-4 text-xs lg:grid-cols-3">
                      {/* Khách hàng & hợp đồng */}
                      <div className="space-y-1">
                        <div className="mb-2 font-bold text-slate-600">Khách hàng &amp; hợp đồng</div>
                        <div className="text-sm font-bold text-slate-800">
                          {order.customers?.ten_kh_en || "-"}
                        </div>
                        {order.customers?.dia_chi && (
                          <div className="whitespace-pre-line text-slate-500">{order.customers.dia_chi}</div>
                        )}
                        {order.customers?.nguoi_lien_he && (
                          <div className="text-slate-500">Liên hệ: {order.customers.nguoi_lien_he}</div>
                        )}
                        {order.customers?.email && <div className="text-slate-500">{order.customers.email}</div>}
                        {order.customers?.quoc_gia && <div className="text-slate-500">{order.customers.quoc_gia}</div>}
                        <div className="mt-2 space-y-1 border-t border-slate-200 pt-2">
                          <div className="flex items-center gap-2">
                            <span className="w-24 text-slate-400">Trạng thái:</span>
                            <StatusBadge domain="export" status={orderStatus} size="xs" />
                          </div>
                          <div className="flex gap-2">
                            <span className="w-24 text-slate-400">Số thông báo:</span>
                            <span className="font-semibold">{order.so_thong_bao || "-"}</span>
                          </div>
                          <div className="flex gap-2">
                            <span className="w-24 text-slate-400">Số hóa đơn:</span>
                            <span className="font-semibold">{order.so_hoa_don || "-"}</span>
                          </div>
                          <div className="flex gap-2">
                            <span className="w-24 text-slate-400">Số hợp đồng:</span>
                            <span className="font-semibold">{order.so_hop_dong || "-"}</span>
                          </div>
                          <div className="flex gap-2">
                            <span className="w-24 text-slate-400">Loại pallet:</span>
                            <span className="font-semibold">{order.loai_pallet || "-"}</span>
                          </div>
                          {!isRoiPallet(order.loai_pallet) && (
                            <div className="flex gap-2">
                              <span className="w-24 text-slate-400">Kèm nắp:</span>
                              <span className="font-semibold">{order.xuat_nap ? "Có" : "Không"}</span>
                            </div>
                          )}
                          <div className="flex gap-2">
                            <span className="w-24 text-slate-400">Loại bành:</span>
                            <span className="font-semibold">
                              {formatLoaiBanhSummary(orderSpecInfo.distinctLoaiBanh, order.loai_banh)}
                            </span>
                          </div>
                          <div className="flex gap-2">
                            <span className="w-24 text-slate-400">Tổng tấn:</span>
                            <span className="font-bold text-emerald-700">
                              {orderSpecInfo.totalTan.toLocaleString("vi-VN", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 3,
                              })}{" "}
                              tấn
                            </span>
                          </div>
                          <div className="flex gap-2">
                            <span className="w-24 text-slate-400">Hàng EUDR:</span>
                            <span className={`font-bold ${order.is_eudr ? "text-emerald-700" : "text-slate-600"}`}>
                              {order.is_eudr ? "Có" : "Không"}
                            </span>
                          </div>
                        </div>
                        {orderSpecInfo.bySpec.length > 0 && (
                          <div className="mt-2 rounded-lg border border-sky-200 bg-sky-50/70 p-2">
                            <div className="mb-1 font-bold text-sky-800">Quy cách bành &amp; bọc</div>
                            <div className="space-y-1">
                              {orderSpecInfo.bySpec.map((sp) => (
                                <div key={`${sp.loai_banh}|${sp.boc}`} className="flex items-start justify-between gap-2 text-[11px] text-sky-900">
                                  <span className="min-w-0">
                                    <b>{formatBanhLabel(sp.loai_banh)} kg</b> · {sp.boc || "—"}
                                  </span>
                                  <span className="shrink-0 font-semibold">
                                    {sp.banh.toLocaleString("vi-VN")} bành ({sp.tan.toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 3 })} t)
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                        {(order.yeu_cau_chi_tieu || []).length > 0 && (
                          <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2">
                            <div className="mb-1 font-bold text-amber-700">Yêu cầu chỉ tiêu</div>
                            {(order.yeu_cau_chi_tieu || []).map((r) => (
                              <div key={r.ten} className="text-amber-700">
                                {r.ten}: {r.min ? `Min ${r.min}` : ""}
                                {r.min && r.max ? " - " : ""}
                                {r.max ? `Max ${r.max}` : ""}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Xe + lô */}
                      <div className="space-y-3">
                        <div className="font-bold text-slate-600">Xe vận chuyển ({order.vehicles?.length || 0})</div>
                        {(order.vehicles || []).map((v, i) => {
                          const vAssignments = (order.assignments || []).filter((a) => a.vehicleIdx === i);
                          const totalLots = new Set(vAssignments.map((a) => a.lot_id)).size;
                          const totalBanh = vAssignments.reduce(
                            (s, a) => s + (a.kien_a || 0) + (a.kien_b || 0) + (a.kien_c || 0) + (a.kien_d || 0),
                            0,
                          );
                          const totalTan = calcAssignmentsTan(vAssignments, {
                            lotById,
                            canonicalLotByCode,
                            fallbackLoaiBanh: order.loai_banh,
                          });
                          const imgs = [
                            ...(v.image_urls ?? []),
                            ...(!v.image_urls?.length
                              ? ([v.image_url_1, v.image_url_2, v.image_url_3].filter(Boolean) as string[])
                              : []),
                          ];
                          return (
                            <div key={v.id} className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <Truck size={14} className="text-slate-400" />
                                <span className="font-semibold text-slate-700">Xe {i + 1} · {v.loai_xe}</span>
                                <span className="text-slate-500">{v.bien_truoc}</span>
                                {v.bien_sau && (
                                  <>
                                    <span className="text-slate-300">/</span>
                                    <span className="text-slate-500">{v.bien_sau}</span>
                                  </>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded-lg bg-slate-100 px-2 py-0.5 font-bold text-slate-700">{totalLots} lô</span>
                                <span className="rounded-lg bg-slate-100 px-2 py-0.5 font-bold text-slate-700">
                                  {totalBanh.toLocaleString("vi-VN")} bành
                                </span>
                                <span className="rounded-lg bg-slate-100 px-2 py-0.5 font-bold text-slate-700">
                                  {totalTan.toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 3 })} tấn
                                </span>
                              </div>
                              {imgs.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                  {imgs.map((url, imgIdx) => (
                                    <button
                                      key={imgIdx}
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setZoomImg(url);
                                      }}
                                      title="Xem ảnh lớn"
                                      className="block h-14 w-14 overflow-hidden rounded-lg border border-slate-200 transition-all hover:ring-2 hover:ring-mod-600"
                                    >
                                      <Image src={url} alt="" width={56} height={56} unoptimized className="h-full w-full object-cover" />
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                        {(order.assignments || []).length > 0 && (
                          <div>
                            <div className="mb-1 font-bold text-slate-600">Lô hàng</div>
                            <table className="enterprise-table dense">
                              <thead>
                                <tr>
                                  <th>Mã lô</th>
                                  <th>Xe</th>
                                  <th className="text-right">Bành</th>
                                  <th className="text-right">A</th>
                                  <th className="text-right">B</th>
                                  <th className="text-right">C</th>
                                  <th className="text-right">D</th>
                                  <th className="text-right">Tổng</th>
                                  <th className="text-right">Tấn</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(order.assignments || []).map((a, aIdx) => {
                                  const isMatchedLot =
                                    Boolean(searchTrim) &&
                                    (a.ma_lo?.toLowerCase().includes(searchTrim.toLowerCase()) ||
                                      (Boolean(searchNorm) && normalizeLotCode(a.ma_lo).includes(searchNorm)));
                                  const tong = (a.kien_a || 0) + (a.kien_b || 0) + (a.kien_c || 0) + (a.kien_d || 0);
                                  const lotLb = resolveAssignmentLoaiBanh(a, {
                                    lotById,
                                    canonicalLotByCode,
                                    fallbackLoaiBanh: order.loai_banh,
                                  });
                                  const rowTan = banhToTan(tong, lotLb);
                                  return (
                                    <tr key={`${a.lot_id}-${a.vehicleIdx}-${aIdx}`} className={isMatchedLot ? "bg-amber-50" : undefined}>
                                      <td className={isMatchedLot ? "font-bold text-amber-900" : "font-semibold"}>{a.ma_lo}</td>
                                      <td>Xe {a.vehicleIdx + 1}</td>
                                      <td className="text-right whitespace-nowrap text-slate-500">{formatBanhLabel(lotLb)} kg</td>
                                      <td className="text-right">{a.kien_a || ""}</td>
                                      <td className="text-right">{a.kien_b || ""}</td>
                                      <td className="text-right">{a.kien_c || ""}</td>
                                      <td className="text-right">{a.kien_d || ""}</td>
                                      <td className="text-right font-semibold">{tong.toLocaleString("vi-VN")}</td>
                                      <td className="text-right whitespace-nowrap text-slate-600">{rowTan.toFixed(3)}</td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>

                      {/* QR EUDR + quyền khách hàng */}
                      <div className="flex flex-col items-start gap-2">
                        <div className="font-bold text-slate-600">Mã QR EUDR</div>
                        <OrderQrDownload
                          value={`https://qlsxkpt.vercel.app/dashboard/eudr?order=${order.ma_don}`}
                          code={order.ma_don}
                        />
                        <a
                          href={`/dashboard/eudr?order=${encodeURIComponent(order.ma_don)}`}
                          onClick={(e) => e.stopPropagation()}
                          className="flex items-center gap-1 text-xs font-bold text-brand-700 hover:underline"
                        >
                          <QrCode size={11} /> Xem EUDR
                        </a>
                        <div className="mt-1 w-full border-t border-slate-200 pt-2">
                          <div className="mb-1.5 flex items-center gap-1 text-[11px] font-bold text-slate-600">
                            <ShieldCheck size={12} className="text-violet-600" />
                            <span>Đã cấp quyền KH ({orderGrants.length}):</span>
                          </div>
                          {orderGrants.length === 0 ? (
                            <div className="text-[11px] italic text-slate-400">Chưa cấp quyền KH</div>
                          ) : (
                            <div className="flex w-full max-w-[220px] flex-col gap-1">
                              {orderGrants.map((g) => (
                                <div
                                  key={g.id}
                                  className="flex items-center justify-between gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2 py-1 text-violet-800"
                                >
                                  <span className="truncate text-[11px] font-medium" title={g.userName}>{g.userName}</span>
                                  {canGrantCustomer && (
                                    <button
                                      type="button"
                                      disabled={revokingGrantId === g.id}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleRevokeGrant(order.id, g.id, g.userName);
                                      }}
                                      className="shrink-0 rounded p-0.5 text-violet-400 transition-colors hover:bg-violet-100 hover:text-red-600 disabled:opacity-50"
                                      title={`Xóa quyền của ${g.userName}`}
                                    >
                                      {revokingGrantId === g.id ? (
                                        <Loader2 size={11} className="animate-spin" />
                                      ) : (
                                        <X size={11} />
                                      )}
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );

                  return (
                    <ExpandableRow
                      key={order.id}
                      expanded={expandedIds.has(order.id)}
                      onToggle={() => toggleExpanded(order.id)}
                      colSpan={LIST_COLS}
                      detail={detail}
                      label="Xem chi tiết đơn"
                      endCell={
                        <IconActionGroup>
                          {allowApprove && (
                            <RowAction
                              kind="approve"
                              variant="text"
                              label="Duyệt"
                              onClick={() => void handleApproveOrder(order)}
                            />
                          )}
                          <RowAction
                            kind="view"
                            label="Xem chi tiết đơn"
                            href={`/dashboard/export/${order.id}`}
                          />
                          <RowAction
                            kind="print"
                            label="Tải PDF biên bản"
                            href={`/dashboard/export/print?id=${order.id}`}
                            target="_blank"
                          />
                          {canGrantCustomer && (
                            <IconAction
                              icon={UserPlus}
                              label="Cấp quyền khách hàng"
                              tone="sky"
                              onClick={() => setGrantModalOrder(order)}
                            />
                          )}
                          {allowEdit && (
                            <RowAction kind="edit" label="Sửa đơn" onClick={() => openEdit(order)} />
                          )}
                          {allowDelete && (
                            <RowAction kind="delete" label="Xóa đơn" onClick={() => setDelConfirm(order.id)} />
                          )}
                        </IconActionGroup>
                      }
                    >
                      <td className="font-bold text-brand-700">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>{order.ma_don}</span>
                          {orderGrants.length > 0 && (
                            <span
                              className="inline-flex items-center gap-0.5 rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-bold text-violet-700"
                              title={`Đã cấp quyền cho ${orderGrants.length} tài khoản khách hàng`}
                            >
                              <ShieldCheck size={10} /> {orderGrants.length}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap text-slate-600">
                        {order.ngay ? new Date(order.ngay).toLocaleDateString("vi-VN") : "-"}
                      </td>
                      <td>
                        <div className="font-semibold text-slate-700">{order.customers?.ten_kh_en || "-"}</div>
                        <div className="text-xs text-slate-400">{order.customers?.ma_kh}</div>
                      </td>
                      <td>
                        <div className="flex flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="w-fit rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700">
                              {order.chung_loai}
                            </span>
                            {order.is_eudr && (
                              <span className="inline-flex items-center gap-0.5 rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                                <Leaf size={10} /> EUDR
                              </span>
                            )}
                          </div>
                          <StatusBadge domain="export" status={orderStatus} size="xs" />
                        </div>
                      </td>
                      <td className="text-right text-slate-600">{order.vehicles?.length || 0}</td>
                      <td className="text-right font-semibold text-slate-700">
                        {(order.tong_banh || 0).toLocaleString("vi-VN")}
                      </td>
                      <td className="text-xs text-slate-500">{order.so_hop_dong || "-"}</td>
                    </ExpandableRow>
                  );
                })
              )}
            </tbody>
          </table>
        </ResponsiveTableWrapper>
        </>
        )}

        {/* Delete confirm */}
        {delConfirm && (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl p-6 max-w-sm w-full">
              <h3 className="font-extrabold text-slate-800 mb-2">
                Xác nhận xóa?
              </h3>
              <p className="text-sm text-slate-500 mb-5">
                Đơn xuất hàng này sẽ bị xóa vĩnh viễn.
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => setDelConfirm(null)}
                  className="flex-1 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
                >
                  Hủy
                </button>
                <button
                  onClick={() => handleDelete(delConfirm)}
                  className="flex-1 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-bold rounded-xl shadow-md"
                >
                  Xóa
                </button>
              </div>
            </div>
          </div>
        )}

        {zoomImg && (
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4"
            onClick={() => setZoomImg(null)}
          >
            <button
              type="button"
              onClick={() => setZoomImg(null)}
              className="absolute right-4 top-4 rounded-full bg-white/15 p-2 text-white hover:bg-white/25"
              aria-label="Đóng ảnh"
            >
              <X size={20} />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={zoomImg}
              alt=""
              className="max-h-[90vh] max-w-[95vw] rounded-xl object-contain"
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        )}

        {scanning &&
          typeof document !== "undefined" &&
          createPortal(
            <div className="fixed inset-0 z-[90] overflow-y-auto bg-black">
              <QrScanner
                onDecoded={handleScanDecoded}
                onCancel={() => setScanning(false)}
                hintText="Đưa mã QR trên biên bản xuất hàng vào khung"
                cancelText="Hủy quét"
                cameraErrorText="Không mở được camera. Hãy cấp quyền camera hoặc tải ảnh chứa QR."
                uploadButtonText="Tải ảnh chứa QR"
                uploadScanningText="Đang xử lý ảnh..."
                uploadNotFoundText="Không tìm thấy mã QR trong ảnh."
                orDividerText="hoặc"
                scanError={null}
              />
            </div>,
            document.body,
          )}

        {grantModalOrder && factoryId && currentUser?.id && (
          <CustomerGrantModal
            orderId={grantModalOrder.id}
            orderCode={grantModalOrder.ma_don}
            factoryId={factoryId}
            actorId={currentUser.id}
            onClose={() => setGrantModalOrder(null)}
            onSaved={() => {
              void loadGrants(factoryId);
            }}
          />
        )}
      </div>
    );
  }

  // -- RENDER: ADD / EDIT ----------------------------------------------------
  const selCust = customers.find((c) => c.id === form.customer_id);

  // Dùng chung cho cả 2 vị trí hiển thị: ngay dưới phần "Xe" trên mobile
  // (để không phải kéo hết danh sách lô mới thấy), và ở cuối trang trên desktop
  // (giữ nguyên vị trí cũ, dưới cả 2 cột).
  const summarySaveBlock = (
    <div className="space-y-4">
      {/* Summary */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm px-5 py-4">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-xs text-slate-500">Tổng bành</div>
            <div className="text-2xl font-extrabold text-emerald-600">
              {totalBanh.toLocaleString()}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Tổng tấn</div>
            <div className="text-2xl font-extrabold text-emerald-700">
              {totalTan.toFixed(3)}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Tổng lô</div>
            <div className="text-2xl font-extrabold text-slate-700">
              {[...new Set(form.assignments.map((a) => a.lot_id))].length}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Tổng xe</div>
            <div className="text-2xl font-extrabold text-slate-700">
              {form.vehicles.length}
            </div>
          </div>
        </div>
        {orderSpecSummary.bySpec.length > 1 && (
          <div className="mt-3 border-t border-slate-100 pt-3">
            <div className="text-xs font-bold text-slate-500 mb-2">Phân bổ theo quy cách</div>
            <ResponsiveTableWrapper>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-slate-400">
                    <th className="text-left pb-1 font-medium">Quy cách</th>
                    <th className="text-right pb-1 font-medium">Lô</th>
                    <th className="text-right pb-1 font-medium">Bành</th>
                    <th className="text-right pb-1 font-medium">Tấn</th>
                  </tr>
                </thead>
                <tbody>
                  {orderSpecSummary.bySpec.map((sp) => (
                    <tr key={`${sp.loai_banh}|${sp.boc}`} className="border-t border-slate-50">
                      <td className="py-1 text-slate-700 font-medium">
                        <span className="font-bold">{formatBanhLabel(sp.loai_banh)} kg</span>
                        {sp.boc ? <span className="text-slate-500"> · {sp.boc}</span> : null}
                      </td>
                      <td className="text-right text-slate-700">{sp.lotCount}</td>
                      <td className="text-right text-slate-700">{sp.banh.toLocaleString("vi-VN")}</td>
                      <td className="text-right font-semibold text-emerald-700">{sp.tan.toFixed(3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ResponsiveTableWrapper>
          </div>
        )}
        {form.vehicles.length > 0 && form.assignments.length > 0 && (
          <div className="mt-3 border-t border-slate-100 pt-3">
            <div className="text-xs font-bold text-slate-500 mb-2">Chi tiết theo xe</div>
            <ResponsiveTableWrapper>
              <table className="w-full text-xs">
              <thead>
                <tr className="text-slate-400">
                  <th className="text-left pb-1 font-medium">Xe</th>
                  <th className="text-right pb-1 font-medium">Bành</th>
                  <th className="text-right pb-1 font-medium">Tấn</th>
                  <th className="text-right pb-1 font-medium">Lô</th>
                </tr>
              </thead>
              <tbody>
                {form.vehicles.map((v, idx) => (
                  <tr key={v.id} className="border-t border-slate-50">
                    <td className="py-0.5 text-slate-600 font-medium">
                      {v.bien_truoc || `Xe ${idx + 1}`}
                    </td>
                    <td className="text-right text-slate-700">
                      {vehicleStats[idx].banh.toLocaleString()}
                    </td>
                    <td className="text-right text-slate-700">
                      {vehicleStats[idx].tan.toFixed(3)}
                    </td>
                    <td className="text-right text-slate-700">
                      {vehicleStats[idx].lo}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
              </ResponsiveTableWrapper>
          </div>
        )}
      </div>

      {/* Save bar */}
      <div className="flex flex-col-reverse gap-3 border-t border-slate-200 bg-white pt-4 sm:flex-row sm:justify-end">
        <button
          onClick={() => {
            setView("list");
            setEditId(null);
          }}
          className="w-full px-5 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl sm:w-auto"
        >
          Hủy
        </button>
        <button
          onClick={handleSave}
          disabled={saving}
          className="w-full px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-xl shadow-md disabled:opacity-50 sm:w-auto"
        >
          {saving
            ? "Đang lưu..."
            : editId
              ? "Lưu thay đổi"
              : `Lưu đơn xuất (${totalBanh.toLocaleString()} bành)`}
        </button>
      </div>
    </div>
  );

  return (
    <div>
      <Toast />

      {/* Customer creation modal */}
      {custModal && (
        <ModalShell
          title={
            <span className="flex items-center gap-2">
              <UserPlus size={18} /> Tạo khách hàng mới
            </span>
          }
          onClose={() => {
            setCustModal(false);
            setCustError(null);
          }}
          maxWidth="md"
          footer={
            <>
              <button
                onClick={() => {
                  setCustModal(false);
                  setCustError(null);
                }}
                className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
              >
                Hủy
              </button>
              <button
                onClick={handleCreateCustomer}
                disabled={custSaving}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-xl shadow-md disabled:opacity-50"
              >
                {custSaving ? "Đang lưu..." : "Tạo khách hàng"}
              </button>
            </>
          }
        >
            <div className="space-y-3">
              {custError && (
                <div className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2 flex items-center gap-2">
                  <AlertTriangle size={14} />
                  {custError}
                </div>
              )}
              {[
                { label: "Mã KH *", field: "ma_kh", placeholder: "KUMHO" },
                {
                  label: "Tên KH *",
                  field: "ten_kh_en",
                  placeholder: "Kumho Petrochemical Co., Ltd.",
                },
                { label: "Quốc gia", field: "quoc_gia", placeholder: "Korea" },
                {
                  label: "Địa chỉ",
                  field: "dia_chi",
                  placeholder: "Economic Zone, Room 303...",
                },
                {
                  label: "Email",
                  field: "email",
                  placeholder: "purchasing@kumho.com",
                },
                {
                  label: "Người liên hệ",
                  field: "nguoi_lien_he",
                  placeholder: "Nguyễn Văn A",
                },
              ].map((f) => (
                <div key={f.field}>
                  <label className="text-xs font-bold text-slate-600 block mb-1">
                    {f.label}
                  </label>
                  {f.field === "dia_chi" ? (
                    <textarea
                      rows={2}
                      value={custForm[f.field as keyof typeof custForm]}
                      onChange={(e) =>
                        setCustForm((p) => ({
                          ...p,
                          [f.field]: e.target.value,
                        }))
                      }
                      placeholder={f.placeholder}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500 resize-none"
                    />
                  ) : (
                    <input
                      value={custForm[f.field as keyof typeof custForm]}
                      onChange={(e) =>
                        setCustForm((p) => ({
                          ...p,
                          [f.field]: e.target.value,
                        }))
                      }
                      placeholder={f.placeholder}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                    />
                  )}
                </div>
              ))}
            </div>
        </ModalShell>
      )}

      <div className="flex items-center gap-3 mb-4">
        <button
          onClick={() => {
            setView("list");
            setEditId(null);
          }}
          className="p-2 hover:bg-slate-100 rounded-xl"
        >
          <X size={18} />
        </button>
        <div>
          <h1 className="text-2xl font-extrabold text-slate-800">
            {editId ? "Sửa đơn xuất hàng" : "Tạo đơn xuất hàng"}
          </h1>
        </div>
      </div>

      <div className="flex flex-col gap-4 lg:flex-row lg:h-[calc(100vh-200px)]">
        {/* --- LEFT PANEL ------------------------------------------------- */}
        <div className="w-full space-y-4 lg:w-1/2 lg:overflow-y-auto lg:pr-2">
          {/* Thông tin đơn */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
            <h3 className="font-bold text-slate-700 mb-4">Thông tin đơn</h3>
            <div className="space-y-3">
              {/* Khách hàng */}
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">
                  Khách hàng
                </label>
                <div className="flex gap-2">
                  <select
                    value={form.customer_id}
                    onChange={(e) => {
                      const cid = e.target.value;
                      const picked = customers.find((c) => c.id === cid);
                      setForm((p) => ({
                        ...p,
                        customer_id: cid,
                        is_eudr: !editId && picked ? isDefaultEudrCustomer(picked) : p.is_eudr,
                      }));
                    }}
                    className="flex-1 min-w-0 px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                  >
                    <option value="">-- Chọn khách hàng --</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.ten_kh_en} ({c.ma_kh})
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={() => setCustModal(true)}
                    className="flex items-center gap-1 px-3 py-2 bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 text-slate-600 text-xs font-bold rounded-xl border border-slate-200 transition-all whitespace-nowrap"
                  >
                    <UserPlus size={13} /> Tạo mới
                  </button>
                </div>
                {selCust && (
                  <div className="mt-2 text-xs text-slate-500 bg-slate-50 rounded-lg px-3 py-2 space-y-0.5">
                    {selCust.dia_chi && <div>{selCust.dia_chi}</div>}
                    {selCust.nguoi_lien_he && (
                      <div>Liên hệ: {selCust.nguoi_lien_he}</div>
                    )}
                    {selCust.email && <div>{selCust.email}</div>}
                    {selCust.quoc_gia && <div>{selCust.quoc_gia}</div>}
                  </div>
                )}
              </div>

              {/* Mã đơn */}
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">
                  Mã đơn (tự động)
                </label>
                <input
                  readOnly
                  value={form.ma_don}
                  placeholder="Chọn KH + điền số thông báo + ngày để tạo tự động"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm bg-slate-50 text-slate-600 font-mono cursor-default"
                />
              </div>

              {/* Ngày xuất - Số thông báo (tỷ lệ 7:3) */}
              <div className="grid grid-cols-10 gap-3">
                <div className="col-span-7">
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">
                    Ngày xuất
                  </label>
                  <input
                    type="date"
                    value={form.ngay}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, ngay: e.target.value }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="col-span-3">
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">
                    Số thông báo *
                  </label>
                  <input
                    value={form.so_thong_bao}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, so_thong_bao: e.target.value }))
                    }
                    placeholder="VD: TB-001-2026"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Loại CSR - Loại pallet xuất (tỷ lệ 5:5) */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">
                    Loại CSR
                  </label>
                  <select
                    value={form.chung_loai}
                    onChange={(e) => {
                      const cl = e.target.value;
                      const bOpts = getBocOpts(cl, packaging, grade);
                      const initBanh = getLoaiBanhOptions(cl, grade)[0] ?? 35;
                      const initBoc = defaultBoc(packaging, dayChuyenForCsr(cl, grade), cl) || bOpts[0] || "";
                      setLotSpecFilterIdx(null);
                      setForm((p) => ({
                        ...p,
                        chung_loai: cl,
                        specs: [{ loai_banh: initBanh, loai_boc: initBoc }],
                        assignments: [],
                      }));
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                  >
                    {csrOpts.map((l) => (
                      <option key={l}>{l}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1.5">
                    Loại pallet xuất
                  </label>
                  <select
                    value={form.loai_pallet}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, loai_pallet: e.target.value }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                  >
                    {palletOpts.map((l) => (
                      <option key={l}>{l}</option>
                    ))}
                  </select>
                  {!isRoiPallet(form.loai_pallet) && (
                    <label className="mt-1.5 flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs text-sky-800">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={form.xuat_nap === true}
                        onChange={(e) => setForm((p) => ({ ...p, xuat_nap: e.target.checked }))}
                      />
                      <span>
                        <strong>Xuất kèm nắp</strong> — nắp của kiện đi theo hàng (mất nắp). Không tick: nắp trả về kho.
                      </span>
                    </label>
                  )}
                  <div className="flex gap-1.5 mt-1.5">
                    <input
                      value={newPalletInput}
                      onChange={(e) => setNewPalletInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && newPalletInput.trim()) {
                          void addPalletType(newPalletInput);
                        }
                      }}
                      placeholder="Thêm loại khác..."
                      className="flex-1 min-w-0 px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs outline-none focus:border-emerald-400"
                    />
                    <button
                      type="button"
                      onClick={() => void addPalletType(newPalletInput)}
                      className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg text-xs font-bold transition-colors"
                    >
                      <Plus size={12} />
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">
                  Người trực xuất hàng <span className="text-red-500">*</span>
                </label>
                <div className={dutyMissingKey === `${view}:${editId ?? ""}` && form.nguoi_xuat_hang_ids.length === 0 ? "rounded-xl ring-2 ring-rose-300" : undefined}>
                <FilterMultiSelect
                  fullWidth
                  options={exportStaffOptions.map((s) => s.id)}
                  labels={Object.fromEntries(exportStaffOptions.map((s) => [s.id, s.ten]))}
                  selected={form.nguoi_xuat_hang_ids}
                  onChange={(next) => setForm((p) => ({ ...p, nguoi_xuat_hang_ids: next }))}
                  placeholder={exportStaffOptions.length ? "Chọn người trực xuất hàng" : "Nhóm “Xuất hàng” chưa có thành viên"}
                  searchPlaceholder="Tìm người..."
                />
                </div>
                {dutyMissingKey === `${view}:${editId ?? ""}` && form.nguoi_xuat_hang_ids.length === 0 ? (
                  <p className="mt-1 text-[11px] font-semibold text-rose-600">
                    {exportStaffOptions.length
                      ? "Bắt buộc chọn người trực xuất hàng."
                      : "Bắt buộc — nhóm “Xuất hàng” chưa có thành viên: thêm ở Cài đặt → Nhân sự rồi chọn lại."}
                  </p>
                ) : null}
                <p className="mt-1 text-[11px] text-slate-400">
                  Lấy từ nhóm nhân sự “Xuất hàng” (Cài đặt → Nhân sự). In vào dòng “Trực xuất hàng” của phiếu điểm danh F01/F02 cùng ngày.
                </p>
              </div>

              {/* Số hóa đơn - Số hợp đồng: mỗi trường 1 dòng riêng */}
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">
                  Số hóa đơn
                </label>
                <input
                  value={form.so_hoa_don}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, so_hoa_don: e.target.value }))
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">
                  Số hợp đồng
                </label>
                <input
                  value={form.so_hop_dong}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, so_hop_dong: e.target.value }))
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
                />
              </div>

              {/* Quy cách bành & bọc (hỗ trợ nhiều cặp trong cùng 1 đơn CSR) */}
              {(() => {
                const banhOpts = getLoaiBanhOptions(form.chung_loai, grade);
                const bocOpts = getBocOpts(form.chung_loai, packaging, grade);
                const specKey = (w: number, b: string) => `${roundBanh(w)}||${normalizeBocText(b)}`;
                const usedKeys = new Set(form.specs.map((s) => specKey(s.loai_banh, s.loai_boc)));
                const findNextUnusedSpec = (): ExportSpec | null => {
                  const preferredBanh = form.specs[form.specs.length - 1]?.loai_banh ?? banhOpts[0] ?? 35;
                  const orderedBanh = [
                    preferredBanh,
                    ...banhOpts.filter((w) => roundBanh(w) !== roundBanh(preferredBanh)),
                  ];
                  for (const w of orderedBanh) {
                    for (const b of bocOpts) {
                      if (!usedKeys.has(specKey(w, b))) {
                        return { loai_banh: w, loai_boc: b };
                      }
                    }
                  }
                  return null;
                };
                const nextSpec = findNextUnusedSpec();
                return (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <label className="text-xs font-bold text-slate-700">
                        Quy cách bành &amp; bọc ({form.specs.length})
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          const candidate =
                            nextSpec ?? {
                              loai_banh: banhOpts[0] ?? 35,
                              loai_boc: bocOpts[0] ?? "",
                            };
                          setForm((p) => ({
                            ...p,
                            specs: [...p.specs, candidate],
                          }));
                        }}
                        disabled={!nextSpec}
                        title={
                          nextSpec
                            ? "Thêm một quy cách bành & bọc khác"
                            : "Đã thêm đủ các tổ hợp bành/bọc khả dụng"
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                      >
                        <Plus size={12} /> Thêm quy cách
                      </button>
                    </div>
                    <div className="space-y-2">
                      {form.specs.map((spec, sIdx) => {
                        const rowBanhOpts = getLoaiBanhOptions(form.chung_loai, grade, spec.loai_banh);
                        const rowBocOpts = mergeWithLegacy(bocOpts, spec.loai_boc);
                        return (
                          <div
                            key={sIdx}
                            className="flex flex-col gap-1.5 rounded-lg border border-slate-200 bg-white p-2 sm:flex-row sm:items-center"
                          >
                            <select
                              value={spec.loai_banh}
                              aria-label={`Loại bành quy cách ${sIdx + 1}`}
                              onChange={(e) => {
                                const nextW = Number(e.target.value);
                                const nextKey = specKey(nextW, spec.loai_boc);
                                if (
                                  form.specs.some(
                                    (it, i) => i !== sIdx && specKey(it.loai_banh, it.loai_boc) === nextKey,
                                  )
                                ) {
                                  showToast("Quy cách này đã có trong danh sách", "error");
                                  return;
                                }
                                setForm((p) => ({
                                  ...p,
                                  specs: p.specs.map((it, i) =>
                                    i === sIdx ? { ...it, loai_banh: nextW } : it,
                                  ),
                                }));
                              }}
                              className="w-full sm:w-28 shrink-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-emerald-700 outline-none focus:border-emerald-500"
                            >
                              {rowBanhOpts.map((opt) => (
                                <option key={opt} value={opt}>
                                  {formatBanhLabel(opt)} kg
                                </option>
                              ))}
                            </select>
                            <select
                              value={spec.loai_boc}
                              aria-label={`Loại bọc quy cách ${sIdx + 1}`}
                              onChange={(e) => {
                                const nextB = e.target.value;
                                const nextKey = specKey(spec.loai_banh, nextB);
                                if (
                                  form.specs.some(
                                    (it, i) => i !== sIdx && specKey(it.loai_banh, it.loai_boc) === nextKey,
                                  )
                                ) {
                                  showToast("Quy cách này đã có trong danh sách", "error");
                                  return;
                                }
                                setForm((p) => ({
                                  ...p,
                                  specs: p.specs.map((it, i) =>
                                    i === sIdx ? { ...it, loai_boc: nextB } : it,
                                  ),
                                }));
                              }}
                              className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-emerald-500"
                            >
                              {spec.loai_boc === "" && (
                                <option value="">Tất cả loại bọc</option>
                              )}
                              {rowBocOpts.map((b) => (
                                <option key={b} value={b}>
                                  {b}
                                </option>
                              ))}
                            </select>
                            {form.specs.length > 1 && (
                              <button
                                type="button"
                                title="Xóa quy cách này"
                                onClick={() => {
                                  setLotSpecFilterIdx((cur) => {
                                    if (cur === null) return null;
                                    if (cur === sIdx) return null;
                                    return cur > sIdx ? cur - 1 : cur;
                                  });
                                  setForm((p) => ({
                                    ...p,
                                    specs: p.specs.filter((_, i) => i !== sIdx),
                                  }));
                                }}
                                className="self-end sm:self-center shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-500 transition-colors"
                              >
                                <X size={13} />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <p className="mt-2 text-[11px] text-slate-500">
                      Có thể thêm nhiều cặp loại bành và loại bọc trong cùng đơn {form.chung_loai}. Khối lượng luôn tính theo loại bành thực tế của từng lô.
                    </p>
                  </div>
                );
              })()}

              {/* Hàng EUDR (Có / Không) */}
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">
                  Hàng EUDR
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, is_eudr: true }))}
                    className={`flex flex-1 items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold border-2 transition-all ${
                      form.is_eudr
                        ? "border-emerald-500 bg-emerald-50 text-emerald-700"
                        : "border-slate-200 bg-white text-slate-500 hover:border-slate-300"
                    }`}
                  >
                    <Leaf size={14} /> Có (EUDR)
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, is_eudr: false }))}
                    className={`flex flex-1 items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold border-2 transition-all ${
                      !form.is_eudr
                        ? "border-slate-600 bg-slate-100 text-slate-800"
                        : "border-slate-200 bg-white text-slate-500 hover:border-slate-300"
                    }`}
                  >
                    Không
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  Mặc định bật “Có” khi chọn khách Kumho, PHR hoặc NBS (có thể thay đổi thủ công).
                </p>
              </div>
            </div>
          </div>

          {/* Yêu cầu chỉ tiêu */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
            <h3 className="font-bold text-slate-700 mb-3">
              Yêu cầu chỉ tiêu KN
            </h3>
            <div className="flex flex-wrap gap-2 mb-3">
              <span
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border-2 cursor-pointer transition-all ${form.yeu_cau_chi_tieu.length === 0 ? "border-emerald-500 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-white text-slate-500 hover:border-slate-300"}`}
                onClick={() => setForm((p) => ({ ...p, yeu_cau_chi_tieu: [] }))}
              >
                Không
              </span>
              {CHI_TIEU_LIST.map((ct) => {
                const active = !!form.yeu_cau_chi_tieu.find(
                  (r) => r.ten === ct,
                );
                return (
                  <span
                    key={ct}
                    onClick={() => toggleChiTieu(ct)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border-2 cursor-pointer transition-all ${active ? "border-amber-400 bg-amber-50 text-amber-700" : "border-slate-200 bg-white text-slate-500 hover:border-slate-300"}`}
                  >
                    {ct}
                  </span>
                );
              })}
            </div>
            {form.yeu_cau_chi_tieu.length > 0 && (
              <div className="space-y-2">
                {form.yeu_cau_chi_tieu.map((req) => (
                  <div
                    key={req.ten}
                    className="flex flex-wrap items-center gap-2 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2"
                  >
                    <span className="text-xs font-bold text-amber-700 shrink-0">
                      {req.ten}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <label className="text-xs text-slate-500">Min</label>
                      <input
                        type="number"
                        value={req.min}
                        onChange={(e) =>
                          updateChiTieu(req.ten, "min", e.target.value)
                        }
                        placeholder="-"
                        className="w-16 px-2 py-1 border border-amber-200 rounded-lg text-xs outline-none focus:border-amber-400 text-center"
                      />
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <label className="text-xs text-slate-500">Max</label>
                      <input
                        type="number"
                        value={req.max}
                        onChange={(e) =>
                          updateChiTieu(req.ten, "max", e.target.value)
                        }
                        placeholder="-"
                        className="w-16 px-2 py-1 border border-amber-200 rounded-lg text-xs outline-none focus:border-amber-400 text-center"
                      />
                    </div>
                    <button
                      onClick={() => toggleChiTieu(req.ten)}
                      className="text-amber-400 hover:text-red-500 ml-auto shrink-0"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Xe */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-slate-700">
                Xe ({form.vehicles.length})
              </h3>
              <button
                onClick={() =>
                  setForm((p) => ({
                    ...p,
                    vehicles: [...p.vehicles, emptyVehicle()],
                  }))
                }
                className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold rounded-lg"
              >
                <Plus size={13} /> Thêm xe
              </button>
            </div>
            <div className="space-y-3">
              {form.vehicles.map((v, idx) => {
                const vAssigns = form.assignments.filter(
                  (a) => a.vehicleIdx === idx,
                );
                return (
                  <div
                    key={v.id}
                    className={`rounded-xl border-2 transition-all ${dropTarget === idx ? "border-emerald-400 bg-emerald-50 ring-2 ring-emerald-300" : "border-slate-200 bg-slate-50"}`}
                    onDragOver={(e) => !v.confirmed && handleDragOver(e, idx)}
                    onDragLeave={() => setDropTarget(null)}
                    onDrop={(e) => !v.confirmed && handleDrop(e, idx)}
                  >
                    {/* Vehicle header */}
                    <div className="grid grid-cols-2 gap-2 items-end p-3 sm:grid-cols-12">
                      <div className="col-span-2 sm:col-span-3">
                        <label className="text-xs text-slate-500 block mb-1">
                          Xe {idx + 1}
                        </label>
                        <select
                          value={v.loai_xe}
                          onChange={(e) =>
                            setForm((p) => ({
                              ...p,
                              vehicles: p.vehicles.map((vv, i) =>
                                i === idx
                                  ? { ...vv, loai_xe: e.target.value }
                                  : vv,
                              ),
                            }))
                          }
                          className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-400"
                        >
                          {LOAI_XE_OPTS.map((o) => (
                            <option key={o}>{o}</option>
                          ))}
                        </select>
                      </div>
                      <div className="relative col-span-2 sm:col-span-4 grid grid-cols-2 gap-2">
                        <div className="relative">
                          <label className="text-xs text-slate-500 block mb-1">
                            Biển trước
                          </label>
                          <input
                            value={v.bien_truoc}
                            placeholder="3E2358"
                            onChange={(e) =>
                              setForm((p) => ({
                                ...p,
                                vehicles: p.vehicles.map((vv, i) =>
                                  i === idx
                                    ? { ...vv, bien_truoc: e.target.value }
                                    : vv,
                                ),
                              }))
                            }
                            list={`sug-truoc-${idx}`}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-400"
                          />
                          <datalist id={`sug-truoc-${idx}`}>
                            {vehicleSuggestions.map((vs, si) => (
                              <option key={si} value={vs.bien_truoc} />
                            ))}
                          </datalist>
                        </div>
                        <button
                          type="button"
                          title="Hoán đổi Biển trước / Biển sau"
                          onClick={() =>
                            setForm((p) => ({
                              ...p,
                              vehicles: p.vehicles.map((vv, i) =>
                                i === idx
                                  ? {
                                      ...vv,
                                      bien_truoc: vv.bien_sau,
                                      bien_sau: vv.bien_truoc,
                                    }
                                  : vv,
                              ),
                            }))
                          }
                          className="absolute left-1/2 top-[26px] -translate-x-1/2 z-10 flex h-5 w-5 items-center justify-center rounded-full border border-slate-300 bg-white text-slate-400 shadow-sm transition-colors hover:border-emerald-400 hover:text-emerald-600"
                        >
                          <ArrowLeftRight size={11} />
                        </button>
                        <div className="relative">
                          <label className="text-xs text-slate-500 block mb-1">
                            Biển sau
                          </label>
                          <input
                            value={v.bien_sau}
                            placeholder="4A9639"
                            onChange={(e) =>
                              setForm((p) => ({
                                ...p,
                                vehicles: p.vehicles.map((vv, i) =>
                                  i === idx
                                    ? { ...vv, bien_sau: e.target.value }
                                    : vv,
                                ),
                              }))
                            }
                            list={`sug-sau-${idx}`}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-400"
                          />
                          <datalist id={`sug-sau-${idx}`}>
                            {vehicleSuggestions.map((vs, si) => (
                              <option key={si} value={vs.bien_sau} />
                            ))}
                          </datalist>
                        </div>
                      </div>
                      <div className="col-span-2 sm:col-span-4">
                        <label className="text-xs text-slate-500 block mb-1">
                          Ghi chú
                        </label>
                        <input
                          value={v.ghi_chu}
                          onChange={(e) =>
                            setForm((p) => ({
                              ...p,
                              vehicles: p.vehicles.map((vv, i) =>
                                i === idx
                                  ? { ...vv, ghi_chu: e.target.value }
                                  : vv,
                              ),
                            }))
                          }
                          className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-400"
                        />
                      </div>
                      <button
                        onClick={() =>
                          setForm((p) => ({
                            ...p,
                            vehicles: p.vehicles.filter((_, i) => i !== idx),
                            assignments: p.assignments
                              .filter((a) => a.vehicleIdx !== idx)
                              .map((a) =>
                                a.vehicleIdx > idx
                                  ? { ...a, vehicleIdx: a.vehicleIdx - 1 }
                                  : a,
                              ),
                          }))
                        }
                        className="col-span-2 justify-self-end p-1.5 text-red-400 hover:bg-red-50 rounded-lg self-end sm:col-span-1"
                      >
                        <X size={14} />
                      </button>
                    </div>

                    {/* Xác nhận đầy xe — chỉ hiện trên mobile; xe đã đầy bị loại khỏi danh sách gán lô nhanh */}
                    <button
                      type="button"
                      onClick={() =>
                        setForm((p) => ({
                          ...p,
                          vehicles: p.vehicles.map((vv, i) =>
                            i === idx ? { ...vv, confirmed: !vv.confirmed } : vv,
                          ),
                        }))
                      }
                      className={`mx-3 mb-2 flex w-[calc(100%-1.5rem)] items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors lg:hidden ${
                        v.confirmed
                          ? "border-emerald-600 bg-emerald-600 text-white"
                          : "border-slate-300 bg-white text-slate-500 hover:border-emerald-400 hover:text-emerald-600"
                      }`}
                    >
                      <Check size={13} />
                      {v.confirmed ? "Đã đầy xe" : "Xác nhận đầy xe"}
                    </button>

                    {/* Per-vehicle stats */}
                    {vehicleStats[idx]?.banh > 0 && (
                      <div className="mx-3 mb-2 flex items-center gap-4 px-3 py-2 bg-emerald-50 border border-emerald-100 rounded-lg text-xs">
                        <span className="text-slate-500">Bành:</span>
                        <span className="font-bold text-emerald-700">{vehicleStats[idx].banh.toLocaleString()}</span>
                        <span className="text-slate-300">|</span>
                        <span className="text-slate-500">Tấn:</span>
                        <span className="font-bold text-emerald-700">{vehicleStats[idx].tan.toFixed(3)}</span>
                        <span className="text-slate-300">|</span>
                        <span className="text-slate-500">Lô:</span>
                        <span className="font-bold text-emerald-700">{vehicleStats[idx].lo}</span>
                      </div>
                    )}

                    {/* Ảnh xe */}
                    <div className="px-3 pb-3">
                      <input
                        type="file"
                        multiple
                        accept="image/*"
                        id={`veh-img-${idx}`}
                        className="hidden"
                        onChange={(e) =>
                          handleVehicleImageUpload(idx, e.target.files)
                        }
                      />
                      {(v.image_urls ?? []).length > 0 && (
                        <div className="flex flex-wrap gap-1.5 mb-2">
                          {(v.image_urls ?? []).map((url, imgIdx) => (
                            <div
                              key={imgIdx}
                              className="relative group w-14 h-14"
                            >
                              <a
                                href={url}
                                target="_blank"
                                rel="noreferrer"
                                className="block w-full h-full"
                              >
                                <Image
                                  src={url}
                                  alt=""
                                  fill
                                  className="object-cover rounded-lg"
                                  unoptimized
                                />
                              </a>
                              <button
                                type="button"
                                onClick={() =>
                                  setForm((p) => ({
                                    ...p,
                                    vehicles: p.vehicles.map((vv, i) =>
                                      i === idx
                                        ? {
                                            ...vv,
                                            image_urls: (
                                              vv.image_urls ?? []
                                            ).filter((_, j) => j !== imgIdx),
                                          }
                                        : vv,
                                    ),
                                  }))
                                }
                                className="absolute -top-1 -right-1 bg-red-500 text-white rounded-full w-4 h-4 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                              >
                                <X size={10} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      <label
                        htmlFor={`veh-img-${idx}`}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                          (v.image_urls ?? []).length >= 6
                            ? "bg-slate-100 text-slate-400 cursor-not-allowed"
                            : "bg-slate-100 hover:bg-slate-200 text-slate-600"
                        }`}
                        onClick={(e) => {
                          if ((v.image_urls ?? []).length >= 6)
                            e.preventDefault();
                        }}
                      >
                        {uploadingVehicleIdx === idx ? (
                          <span>Đang tải...</span>
                        ) : ocrLoadingVehicleIdx === idx ? (
                          <span className="text-violet-500">Đang đọc biển số...</span>
                        ) : (
                          <>
                            <ImagePlus size={13} />
                            {(v.image_urls ?? []).length > 0
                              ? `${(v.image_urls ?? []).length}/6 ảnh • Click ảnh để xem full`
                              : "Thêm ảnh xe"}
                          </>
                        )}
                      </label>
                      {!v.confirmed && (
                        <button
                          type="button"
                          onClick={() => openKienScanner(idx)}
                          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-brand-600 px-3 py-2 text-xs font-bold text-white hover:bg-brand-700"
                        >
                          <QrCode size={13} /> Quét QR kiện lên xe này
                        </button>
                      )}
                      {kienScanVehicleIdx === idx &&
                        typeof document !== "undefined" &&
                        createPortal(renderKienScanOverlay(idx, v.bien_truoc || ""), document.body)}
                    </div>

                    {/* Drop hint or assigned lots */}
                    {vAssigns.length === 0 ? (
                      <div
                        className={`mx-3 mb-3 border-2 border-dashed rounded-xl p-3 text-center text-xs transition-all ${dropTarget === idx ? "border-emerald-400 text-emerald-600 bg-emerald-50" : "border-slate-300 text-slate-400"}`}
                      >
                        <GripVertical
                          size={14}
                          className="mx-auto mb-1 opacity-50 hidden lg:block"
                        />
                        <span className="hidden lg:inline">Kéo lô hàng vào đây hoặc quét QR kiện</span>
                        <span className="lg:hidden">
                          Quét QR kiện hoặc chọn xe ở lô bên dưới để gán
                        </span>
                      </div>
                    ) : (
                      <div className="mx-3 mb-3 space-y-1.5">
                        {vAssigns.map((a) => {
                          const resolvedLot = resolveAssignmentLot(a);
                          const physLot =
                            (resolvedLot && allLotsPhysById.get(resolvedLot.id)) ||
                            allLotsPhysById.get(a.lot_id) ||
                            null;
                          const lotLoaiBanh = resolveAssignmentLoaiBanh(a, {
                            lotById,
                            canonicalLotByCode,
                            fallbackLoaiBanh: form.specs[0]?.loai_banh ?? 35,
                          });
                          const rowBanh =
                            (a.kien_a || 0) + (a.kien_b || 0) + (a.kien_c || 0) + (a.kien_d || 0);
                          const rowTan = banhToTan(rowBanh, lotLoaiBanh);
                          const activeKienBocs = physLot
                            ? [
                                ...new Set(
                                  KIEN_KEYS.filter((k) => (Number(a[`kien_${k}`]) || 0) > 0)
                                    .map((k) => kienBocOf(kienBocMap, physLot.id, k, physLot.boc))
                                    .filter(Boolean),
                                ),
                              ]
                            : splitSavedLoaiBoc(a.boc);
                          const outsideSpec = physLot
                            ? KIEN_KEYS.some(
                                (k) =>
                                  (Number(a[`kien_${k}`]) || 0) > 0 &&
                                  !kienMatchesSpecs(
                                    lotLoaiBanh,
                                    kienBocOf(kienBocMap, physLot.id, k, physLot.boc),
                                    form.specs,
                                  ) &&
                                  !editOriginalKien.has(`${physLot.id}|${k}`),
                              )
                            : false;
                          return (
                            <div
                              key={a.lot_id}
                              className={`text-xs border rounded-lg px-3 py-2 ${
                                outsideSpec
                                  ? "bg-amber-50 border-amber-300"
                                  : "bg-emerald-50 border-emerald-200"
                              }`}
                            >
                              <div className="sm:grid sm:grid-cols-[16px_minmax(84px,1fr)_repeat(4,minmax(78px,92px))_16px] sm:items-center sm:gap-2">
                                <div className="flex items-center justify-between gap-2 sm:contents">
                                  <div className="flex items-center gap-2 min-w-0 flex-1 sm:contents">
                                    <Package
                                      size={12}
                                      className={`shrink-0 ${outsideSpec ? "text-amber-500" : "text-emerald-500"}`}
                                    />
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className={`font-bold truncate ${outsideSpec ? "text-amber-800" : "text-emerald-700"}`}>
                                          {a.ma_lo}
                                        </span>
                                      </div>
                                      <div className="text-[10px] text-slate-500 leading-tight mt-0.5 truncate">
                                        <span className={`font-semibold ${roundBanh(lotLoaiBanh) !== 35 ? "text-indigo-700" : "text-slate-600"}`}>
                                          {formatBanhLabel(lotLoaiBanh)} kg
                                        </span>
                                        {" · "}
                                        <span className="font-semibold text-emerald-700">{rowTan.toFixed(3)} tấn</span>
                                        {activeKienBocs.length > 0 && (
                                          <span> · {activeKienBocs.map((b) => shortBocLabel(b, form.chung_loai)).join(", ")}</span>
                                        )}
                                        {outsideSpec && (
                                          <span className="ml-1 inline-block rounded bg-amber-200/80 px-1 py-0 text-[9px] font-bold text-amber-900">
                                            Ngoài quy cách lọc
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                  <button
                                    onClick={() => removeAssignment(a.lot_id, idx)}
                                    className="text-red-400 hover:text-red-600 sm:hidden"
                                  >
                                    <X size={11} />
                                  </button>
                                </div>
                                <div className="mt-1.5 grid grid-cols-4 gap-1.5 sm:contents sm:mt-0">
                                  {(
                                    [
                                      "kien_a",
                                      "kien_b",
                                      "kien_c",
                                      "kien_d",
                                    ] as const
                                  ).map((k, ki) => {
                                    const kk = KIEN_KEYS[ki];
                                    const usedOtherVehicles = form.assignments
                                      .filter((other) => other.lot_id === a.lot_id && other.vehicleIdx !== idx)
                                      .reduce((s, other) => s + (Number(other[k]) || 0), 0);
                                    const physRem = physLot
                                      ? physLot[`phys_rem_${kk}`]
                                      : 0;
                                    const kMatches = physLot
                                      ? kienMatchesSpecs(
                                          lotLoaiBanh,
                                          kienBocOf(kienBocMap, physLot.id, kk, physLot.boc),
                                          form.specs,
                                        ) || editOriginalKien.has(`${physLot.id}|${kk}`)
                                      : false;
                                    const maxVal = kMatches
                                      ? Math.max(0, physRem - usedOtherVehicles)
                                      : Math.max(Number(a[k]) || 0, 0);
                                    return (
                                      <div
                                        key={k}
                                        className="flex items-center justify-end gap-0.5"
                                      >
                                        <span className="text-slate-400">
                                          {["A", "B", "C", "D"][ki]}:
                                        </span>
                                        <input
                                          type="number"
                                          value={a[k]}
                                          min={0}
                                          max={maxVal}
                                          onChange={(e) =>
                                            updateAssignment(
                                              a.lot_id,
                                              idx,
                                              k,
                                              Math.min(
                                                maxVal,
                                                Math.max(0, +e.target.value),
                                              ),
                                            )
                                          }
                                          className="w-[3.75rem] px-1.5 py-1 border border-emerald-200 rounded text-center font-mono text-xs outline-none focus:border-emerald-400"
                                        />
                                      </div>
                                    );
                                  })}
                                </div>
                                <button
                                  onClick={() => removeAssignment(a.lot_id, idx)}
                                  className="hidden text-red-400 hover:text-red-600 sm:block sm:justify-self-end"
                                >
                                  <X size={11} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                        {/* Still show drop zone hint */}
                        {dropTarget === idx && (
                          <div className="border-2 border-dashed border-emerald-400 rounded-xl p-2 text-center text-xs text-emerald-600 bg-emerald-50">
                            + Thả thêm lô
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Tổng hợp + Lưu đơn (mobile) — ngay dưới phần Xe, trước khi kéo tới danh sách lô */}
          <div className="lg:hidden">{summarySaveBlock}</div>
        </div>

        {/* --- RIGHT PANEL: Lot picker ------------------------------------ */}
        <div className="w-full space-y-4 lg:w-1/2 lg:overflow-y-auto lg:pl-2">
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 lg:sticky lg:top-0 lg:z-10">
            <h3 className="font-bold text-slate-700 mb-1">
              Lô hàng - {form.chung_loai}
              <span className="ml-2 text-xs text-slate-400 font-normal">
                {availLots.length} lô có sẵn
                {form.yeu_cau_chi_tieu.length > 0 && (
                  <span className="ml-1 text-amber-500">
                    · đang lọc theo chỉ tiêu
                  </span>
                )}
              </span>
            </h3>
            <input
              value={lotSearch}
              onChange={(e) => setLotSearch(e.target.value)}
              placeholder="Tìm mã lô..."
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm outline-none focus:border-emerald-400"
            />
            {form.specs.length > 1 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setLotSpecFilterIdx(null)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-bold border transition-colors ${
                    lotSpecFilterIdx === null
                      ? "border-emerald-600 bg-emerald-600 text-white"
                      : "border-slate-200 bg-slate-50 text-slate-600 hover:border-emerald-300"
                  }`}
                >
                  Tất cả ({availLotsAllSpecs.length})
                </button>
                {form.specs.map((spec, sIdx) => (
                  <button
                    key={sIdx}
                    type="button"
                    onClick={() => setLotSpecFilterIdx(sIdx)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-bold border transition-colors ${
                      lotSpecFilterIdx === sIdx
                        ? "border-emerald-600 bg-emerald-600 text-white"
                        : "border-slate-200 bg-slate-50 text-slate-600 hover:border-emerald-300"
                    }`}
                  >
                    {formatBanhLabel(spec.loai_banh)}kg · {shortBocLabel(spec.loai_boc, form.chung_loai)} ({specMatchCount[sIdx] ?? 0})
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Pill cards grid */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-2">
            {availLots.length === 0 ? (
              <div className="col-span-2 p-8 text-center text-slate-400">
                <Package size={32} className="mx-auto mb-2 opacity-30" />
                <p className="text-sm">Không có lô {form.chung_loai} nào</p>
                {form.yeu_cau_chi_tieu.length > 0 && (
                  <p className="text-xs mt-1">
                    Thử bỏ yêu cầu chỉ tiêu để xem thêm lô
                  </p>
                )}
              </div>
            ) : (
              availLots.map((lot) => {
                const rem = getFormRemaining(lot);
                const totalRem = rem.a + rem.b + rem.c + rem.d;
                const assignedVehicles = form.assignments.filter(
                  (a) => a.lot_id === lot.id,
                );
                const latestQc = latestQcByLotId.get(lot.id);
                const isFailedQc =
                  latestQc?.dat_hang?.endsWith("RH") ||
                  latestQc?.trang_thai === "khong_dat";
                const isPartial = assignedVehicles.length > 0 && totalRem > 0;
                const isFullyAssigned =
                  assignedVehicles.length > 0 && totalRem <= 0;
                const isDragging = draggingLotId === lot.id;

                return (
                  <div
                    key={lot.id}
                    draggable
                    onDragStart={(e) => handleDragStart(e, lot.id)}
                    onDragEnd={handleDragEnd}
                    className={`rounded-2xl border-2 p-3 cursor-grab active:cursor-grabbing select-none transition-all duration-150 ${
                      isDragging
                        ? "shadow-2xl scale-105 border-emerald-400 bg-emerald-50 opacity-80"
                        : isFullyAssigned
                          ? "border-slate-200 bg-slate-50 opacity-50"
                          : isFailedQc
                            ? "border-slate-200 bg-slate-100 opacity-55"
                          : isPartial
                            ? "border-amber-300 bg-amber-50"
                            : "border-slate-200 bg-white hover:border-emerald-300 hover:shadow-md"
                    }`}
                  >
                    {/* Lot name */}
                    <div className="text-center font-extrabold text-slate-800 mb-1 text-sm">
                      {lot.ma_lo}
                    </div>

                    {/* Quy cách lô (bành + bọc + tấn còn lại) */}
                    {(() => {
                      const lotW = roundBanh(Number(lot.loai_banh) || 35);
                      const isSpecialW = lotW !== 35;
                      const lotBocs = [
                        ...new Set(
                          KIEN_KEYS.filter((k) => lot[`rem_${k}`] > 0)
                            .map((k) => kienBocOf(kienBocMap, lot.id, k, lot.boc))
                            .filter(Boolean),
                        ),
                      ];
                      const remTan = banhToTan(totalRem, lotW);
                      return (
                        <div className="mb-2 flex flex-col items-center gap-1">
                          <div className="flex flex-wrap items-center justify-center gap-1">
                            <span
                              className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                                isSpecialW
                                  ? "bg-indigo-100 text-indigo-700 border border-indigo-200"
                                  : "bg-slate-100 text-slate-600 border border-slate-200"
                              }`}
                            >
                              {formatBanhLabel(lotW)} kg
                            </span>
                            {totalRem > 0 && (
                              <span className="rounded-full bg-teal-50 border border-teal-200 px-1.5 py-0.5 text-[10px] font-bold text-teal-700">
                                {remTan.toFixed(3)} t
                              </span>
                            )}
                          </div>
                          {lotBocs.length > 0 && (
                            <div className="text-center text-[10px] font-medium text-slate-500 leading-tight">
                              {lotBocs.map((b) => shortBocLabel(b, form.chung_loai)).join(" · ")}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    <div
                      className={`mb-2 text-center text-[10px] font-bold rounded-full px-2 py-0.5 ${
                        isFailedQc
                          ? "bg-slate-200 text-slate-600"
                          : "bg-emerald-100 text-emerald-700"
                      }`}
                    >
                      {isFailedQc
                        ? `Rớt hạng${latestQc?.dat_hang ? ` · ${latestQc.dat_hang}` : ""}`
                        : `Đạt hạng${latestQc?.dat_hang ? ` · ${latestQc.dat_hang}` : ""}`}
                    </div>

                    {/* Kiện remaining */}
                    <div className="grid grid-cols-2 gap-1 text-[11px]">
                      {[
                        { k: "A", v: rem.a },
                        { k: "B", v: rem.b },
                        { k: "C", v: rem.c },
                        { k: "D", v: rem.d },
                      ].map(({ k, v }) => (
                        <div
                          key={k}
                          className={`flex items-center justify-between px-2 py-0.5 rounded-lg ${v > 0 ? "bg-slate-100 text-slate-700" : "bg-slate-50 text-slate-300"}`}
                        >
                          <span className="font-bold">{k}</span>
                          <span className="font-mono">{v}</span>
                        </div>
                      ))}
                    </div>

                    {/* Status label */}
                    {assignedVehicles.length > 0 && (
                      <div
                        className={`mt-2 text-center text-[10px] font-bold rounded-full px-2 py-0.5 ${isFullyAssigned ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}
                      >
                        {isFullyAssigned
                          ? "✓ Đã phân đủ"
                          : `Xe ${assignedVehicles.map((a) => `${a.vehicleIdx + 1}`).join(",")}`}
                      </div>
                    )}

                    {/* Chọn nhanh gán vào xe — chỉ hiện trên mobile, thay thế kéo-thả; xe đã xác nhận đầy bị loại khỏi danh sách */}
                    {!isFullyAssigned && !isFailedQc && form.vehicles.some((v) => !v.confirmed) && (
                      <select
                        value=""
                        disabled={totalRem <= 0}
                        onChange={(e) => {
                          const vIdx = Number(e.target.value);
                          if (!Number.isNaN(vIdx)) handleMobileAssign(lot, vIdx);
                          e.target.value = "";
                        }}
                        className="mt-2 w-full rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1.5 text-[11px] font-bold text-emerald-700 outline-none disabled:opacity-40 lg:hidden"
                      >
                        <option value="">+ Gán vào xe...</option>
                        {form.vehicles.map((v, i) =>
                          v.confirmed ? null : (
                            <option key={v.id} value={i}>
                              {`Xe ${i + 1}${v.bien_truoc ? ` · ${v.bien_truoc}` : ""}`}
                            </option>
                          ),
                        )}
                      </select>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Instructions */}
          <div className="text-xs text-slate-400 text-center py-2">
            <GripVertical size={14} className="mr-1 hidden lg:inline" />
            <span className="hidden lg:inline">
              Kéo thả pill vào vùng xe bên trái để phân lô
            </span>
            <span className="lg:hidden">
              Bấm &quot;+ Gán vào xe...&quot; trên mỗi lô để phân vào xe
            </span>
          </div>
        </div>
      </div>

      {/* Tổng hợp + Lưu đơn (desktop) — giữ nguyên vị trí cũ, dưới cả 2 cột */}
      <div className="hidden lg:block mt-4">{summarySaveBlock}</div>
    </div>
  );
}

