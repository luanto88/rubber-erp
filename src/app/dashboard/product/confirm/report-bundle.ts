// 2 hành động báo cáo cuối ngày ĐỘC LẬP (tách 2026-09-27), dùng chung cho 3 luồng: Hub "Xem/Tạo lại
// phiếu", modal "Kết thúc ca" (chỉ Phiếu thành phẩm) và nút ở header nhóm ngày trong module Thành phẩm.
//
//   A. Phiếu thành phẩm (F09) — quyền TẠO thành phẩm (product.create | product.confirm_scan) hoặc
//      duyệt & khóa ca. openShiftReport(). KHÔNG cần nhập dầu.
//   B. Báo cáo ngày (F11 + F12) — quyền product.report_daily.
//      prepareDailyReport() → (bản cứng) hoặc người dùng xác nhận dầu DO → buildDailyReport().
//
// GĐ7b — BẢN CỨNG (xem report-snapshots.ts, rule 06 mục 4.15): ngày đã khóa đủ mọi ca thì lần render
// đầu tiên được lưu thành PDF bất biến; các lần sau (kể cả admin) nhận lại đúng bản đó. Muốn sửa: admin
// mở khóa → khóa lại → lần render kế tiếp tạo bản mới. Lỗi lưu bản cứng KHÔNG chặn người dùng xem PDF.
//
// Server action tự kiểm quyền bằng access token của người gọi (report-access.ts) — ẩn nút ở UI chỉ
// là lớp thứ nhất.
import type jsPDF from "jspdf";
import { getFreshAuthSession } from "@/lib/auth";
import { formatFactoryDateTimeVN } from "@/lib/date-utils";
import { supabase } from "@/lib/supabase";
import { loadShiftReportData, type ShiftReportData } from "@/app/dashboard/product/confirm/actions";
import {
  loadDailyProductionReportData,
  type DailyReportData,
} from "@/app/dashboard/product/confirm/daily-report-actions";
import {
  buildDailyReportFileName,
  buildDailyReportPdf,
  buildLotAndDailyReportFileName,
  buildLotAndDailyReportPdf,
  type DailyReportInputs,
} from "@/app/dashboard/product/confirm/daily-report-pdf";
import { buildLotReportFileName, buildLotReportPdf } from "@/app/dashboard/product/confirm/lot-report-pdf";
import {
  buildShiftReportFileName,
  buildShiftReportPdf,
  openShiftReportPdfInNewTab,
  pdfSourceToBlob,
  type PdfSource,
} from "@/app/dashboard/product/confirm/shift-report-pdf";
import {
  finalizeReportSnapshot,
  getReportSnapshotUrl,
  loadDayLockState,
  prepareReportSnapshotUpload,
  type DayLockState,
  type ReportSnapshotInfo,
  type ReportSnapshotKind,
} from "@/app/dashboard/product/confirm/report-snapshots";

import { signBoxesOf } from "@/lib/system-report-sign/pdf-block";

const SNAPSHOT_BUCKET = "product-shift-reports";

export type { ReportSnapshotInfo, DayLockState };

export type ShiftReportBundle = {
  doc: PdfSource;
  fileName: string;
  hint?: string;
  warning?: string | null;
};

export type DailyReportDraft = {
  factoryId?: string;
  shift: ShiftReportData;
  daily: DailyReportData;
  /** Trạng thái khóa lúc mở form — quyết định có lưu bản cứng sau khi dựng hay không. */
  lockState?: DayLockState | null;
  /** ≠ null khi lần nhập dầu này sẽ tạo bản cứng — hiện trong DailyReportInputForm. */
  notice?: string | null;
};

export type DailyReportBundle = {
  lotDoc: PdfSource;
  lotFileName: string;
  dailyDoc: PdfSource;
  dailyFileName: string;
  lotBundleDoc: PdfSource;
  lotBundleFileName: string;
  hint?: string;
  warning?: string | null;
  /** Trang ngày (gửi ký số F11 / F12) — chỉ khi ngày đã phê duyệt đủ ca (có bản cứng). */
  /** Ngày của bản cứng F11/F12 ⇒ thanh xem trước hiện trạng thái + nút Gửi ký tại chỗ. */
  signNgay?: string | null;
};

async function getAccessToken(): Promise<string | null> {
  const session = await getFreshAuthSession();
  return session?.access_token ?? null;
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message);
  return String(err);
}

// Người LƯU bản cứng (không phải người ký) — ghi rõ "bởi" để khỏi nhầm (2026-12-07).
function formatStamp(info: ReportSnapshotInfo): string {
  const at = formatFactoryDateTimeVN(new Date(info.createdAt));
  return `lưu lúc ${at} · bởi ${info.createdByName}`;
}

// ── Bản cứng: tải lên / tải về ──────────────────────────────────────────────────────────────────

/** Trạng thái khóa của ngày. Lỗi (thiếu quyền, mạng...) → null: coi như chưa khóa, render sống. */
export async function loadReportLockState(factoryId: string, ngay: string): Promise<DayLockState | null> {
  try {
    return await loadDayLockState(await getAccessToken(), factoryId, ngay);
  } catch {
    return null;
  }
}

async function saveReportSnapshot(
  factoryId: string,
  ngay: string,
  loai: ReportSnapshotKind,
  doc: PdfSource,
  fileName: string,
  inputs?: Record<string, unknown> | null,
  verifyToken?: string | null,
  dayChuyen: string | null = null,
): Promise<ReportSnapshotInfo> {
  // Khung ký F11/F12 do builder gắn kèm doc (pdf-block.ts) — lưu cùng bản cứng để gửi ký số sau này.
  const signBoxes = loai === "F11" || loai === "F12" ? signBoxesOf(doc) : null;
  const token = await getAccessToken();
  const { path, token: uploadToken } = await prepareReportSnapshotUpload(token, factoryId, ngay, loai, dayChuyen);
  const { error } = await supabase.storage
    .from(SNAPSHOT_BUCKET)
    .uploadToSignedUrl(path, uploadToken, pdfSourceToBlob(doc), { contentType: "application/pdf" });
  if (error) throw new Error(error.message);
  return finalizeReportSnapshot(
    await getAccessToken(),
    factoryId,
    ngay,
    loai,
    path,
    fileName,
    inputs ?? null,
    signBoxes,
    verifyToken ?? null,
    dayChuyen,
  );
}

async function fetchSnapshotBlob(factoryId: string, snapshotId: string): Promise<Blob> {
  const url = await getReportSnapshotUrl(await getAccessToken(), factoryId, snapshotId);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Không tải được bản cứng (HTTP ${res.status}).`);
  return new Blob([await res.arrayBuffer()], { type: "application/pdf" });
}

/** Bytes 1 bản cứng (trang ngày nhúng F11 / F12 riêng, 2026-12-06). */
export async function loadReportSnapshotBytes(factoryId: string, snapshotId: string): Promise<Uint8Array> {
  return new Uint8Array(await (await fetchSnapshotBlob(factoryId, snapshotId)).arrayBuffer());
}

/** Mở 1 bản cứng ở tab mới (dùng cho nút "Xem" trong modal khóa ca). */
export async function openReportSnapshot(factoryId: string, snapshotId: string): Promise<void> {
  openShiftReportPdfInNewTab(await fetchSnapshotBlob(factoryId, snapshotId));
}

// ── A. Phiếu thành phẩm F09 ─────────────────────────────────────────────────────────────────────

/** `dayChuyen` null = gộp mọi dây chuyền (chỉ dùng nội bộ / F11). F09 luôn truyền dây chuyền (2026-12-12). */
export async function loadShiftReport(factoryId: string, ngay: string, dayChuyen: string | null): Promise<ShiftReportData> {
  return loadShiftReportData(factoryId, ngay, await getAccessToken(), "shift", { dayChuyen });
}

/**
 * Các phiếu F09 của 1 ngày: `lines` = dây chuyền có thành phẩm (Mủ tạp trước); `legacy` = ngày đã có bản cứng F09
 * GỘP lưu trước khi tách dây chuyền ⇒ chỉ 1 phiếu (giữ bản đó). Lỗi ⇒ ném.
 */
export async function loadShiftReportLines(factoryId: string, ngay: string): Promise<{ lines: string[]; legacy: boolean }> {
  const [lockState, data] = await Promise.all([
    loadReportLockState(factoryId, ngay),
    loadShiftReportData(factoryId, ngay, await getAccessToken(), "shift", { linesOnly: true }),
  ]);
  const legacy = !!(lockState?.fullyLocked && lockState.current.F09);
  return { lines: data.dayChuyens || [], legacy };
}

/** Dựng F09 từ dữ liệu sống (luồng "Kết thúc ca" — ca chưa khóa, không lưu bản cứng). */
export async function buildShiftReport(shift: ShiftReportData): Promise<ShiftReportBundle> {
  const doc = await buildShiftReportPdf(shift);
  openShiftReportPdfInNewTab(doc);
  return { doc, fileName: buildShiftReportFileName(shift) };
}

/**
 * Mở Phiếu thành phẩm của 1 ngày + 1 dây chuyền ở tab mới (xem `resolveShiftReport`). `null` = không có dữ liệu.
 */
export async function openShiftReport(factoryId: string, ngay: string, dayChuyen: string): Promise<ShiftReportBundle | null> {
  const bundle = await resolveShiftReport(factoryId, ngay, dayChuyen);
  if (bundle) openShiftReportPdfInNewTab(bundle.doc);
  return bundle;
}

/**
 * Lấy Phiếu thành phẩm của 1 ngày + 1 dây chuyền KHÔNG mở tab (khung xem nhúng ở trang chi tiết ngày):
 * ngày đã khóa đủ ca + có bản cứng → bản cứng (ngày cũ có bản GỘP ⇒ trả bản gộp cho mọi dây chuyền); đã khóa + chưa có
 * → dựng rồi lưu bản cứng theo dây chuyền; chưa khóa → dựng sống. `null` = dây chuyền đó không có dữ liệu.
 */
export async function resolveShiftReport(factoryId: string, ngay: string, dayChuyen: string): Promise<ShiftReportBundle | null> {
  const lockState = await loadReportLockState(factoryId, ngay);
  const legacy = lockState?.fullyLocked ? lockState.current.F09 : undefined;
  const saved = legacy || (lockState?.fullyLocked ? lockState.f09ByLine?.[dayChuyen] : undefined);
  if (saved) {
    try {
      const blob = await fetchSnapshotBlob(factoryId, saved.id);
      return {
        doc: blob,
        fileName: saved.fileName,
        hint: legacy
          ? `Bản cứng GỘP 2 dây chuyền (lưu trước khi tách phiếu) · ${formatStamp(saved)}.`
          : `Bản cứng ngày đã khoá đủ ca · ${formatStamp(saved)}.`,
      };
    } catch (err) {
      // Không đọc được bản cứng → vẫn dựng sống để người dùng có phiếu, kèm cảnh báo rõ.
      const live = await buildLiveShift(factoryId, ngay, dayChuyen);
      return live && { ...live, warning: `Không mở được bản cứng: ${errorText(err)}. Đang hiển thị bản dựng lại.` };
    }
  }

  // Khóa đủ ca + bảng bản cứng đã có ⇒ đây là lần dựng BẢN CỨNG ⇒ có dấu "Đã duyệt" (người khóa cuối).
  const willSnapshot = !!lockState?.fullyLocked && !lockState.unavailable;
  const approval =
    willSnapshot && lockState?.lastLockAt ? { ten: lockState.lastLockName || "—", luc: lockState.lastLockAt } : null;
  // Mã xác thực công khai in vào link dấu bảo chứng — sinh TRƯỚC khi dựng PDF, lưu cùng bản cứng.
  const verifyToken = willSnapshot ? crypto.randomUUID() : null;
  const live = await buildLiveShift(factoryId, ngay, dayChuyen, approval, verifyToken);
  if (!live) return null;
  if (!lockState?.fullyLocked) return live;
  if (lockState.unavailable) {
    return { ...live, warning: "Ngày đã khóa đủ ca nhưng chưa bật lưu bản cứng (chưa chạy migration 20261003)." };
  }
  try {
    const info = await saveReportSnapshot(factoryId, ngay, "F09", live.doc, live.fileName, null, verifyToken, dayChuyen);
    return { ...live, hint: `Bản cứng ngày đã khoá đủ ca · ${formatStamp(info)}.` };
  } catch (err) {
    return { ...live, warning: `Chưa lưu được bản cứng: ${errorText(err)}. Mở lại phiếu để thử lại.` };
  }
}

/** Bytes PDF của 1 bundle (cho `DocViewer loadBytes`). */
export async function shiftBundleBytes(bundle: ShiftReportBundle): Promise<Uint8Array> {
  return new Uint8Array(await pdfSourceToBlob(bundle.doc).arrayBuffer());
}

async function buildLiveShift(
  factoryId: string,
  ngay: string,
  dayChuyen: string,
  approval?: { ten: string; luc: string } | null,
  verifyToken?: string | null,
): Promise<ShiftReportBundle | null> {
  const shift = await loadShiftReport(factoryId, ngay, dayChuyen);
  if (shift.sections.length === 0) return null;
  const doc = await buildShiftReportPdf(shift, approval, verifyToken);
  return { doc, fileName: buildShiftReportFileName(shift) };
}

// ── B. Báo cáo ngày F11 + F12 ────────────────────────────────────────────────────────────────────

export async function loadDailyReportDraft(factoryId: string, ngay: string): Promise<DailyReportDraft> {
  const token = await getAccessToken();
  const [shift, daily, lockState] = await Promise.all([
    loadShiftReportData(factoryId, ngay, token, "daily"),
    loadDailyProductionReportData(factoryId, ngay, token),
    loadReportLockState(factoryId, ngay),
  ]);
  return { factoryId, shift, daily, lockState };
}

export type DailyReportPreparation =
  | { kind: "snapshot"; bundle: DailyReportBundle }
  | { kind: "draft"; draft: DailyReportDraft }
  | { kind: "empty" };

/**
 * Bước đầu của "Báo cáo ngày": đã có bản cứng → mở luôn (không hỏi dầu); ngược lại trả draft để
 * người dùng xác nhận dầu DO (draft.notice ≠ null khi lần nhập này sẽ tạo bản cứng).
 */
export async function prepareDailyReport(factoryId: string, ngay: string): Promise<DailyReportPreparation> {
  const lockState = await loadReportLockState(factoryId, ngay);
  const cur = lockState?.fullyLocked ? lockState.current : {};
  if (cur.F11 && cur.F12 && cur.F11_F12) {
    try {
      const [lotDoc, dailyDoc, lotBundleDoc] = await Promise.all([
        fetchSnapshotBlob(factoryId, cur.F11.id),
        fetchSnapshotBlob(factoryId, cur.F12.id),
        fetchSnapshotBlob(factoryId, cur.F11_F12.id),
      ]);
      openShiftReportPdfInNewTab(lotBundleDoc);
      return {
        kind: "snapshot",
        bundle: {
          lotDoc,
          lotFileName: cur.F11.fileName,
          dailyDoc,
          dailyFileName: cur.F12.fileName,
          lotBundleDoc,
          lotBundleFileName: cur.F11_F12.fileName,
          hint: `Bản cứng ngày đã khoá đủ ca · ${formatStamp(cur.F11_F12)}.`,
          signNgay: ngay,
        },
      };
    } catch {
      // Rơi xuống form: bản cứng hỏng/không đọc được thì vẫn cho dựng sống (không lưu đè được vì
      // server từ chối khi đã có bản hiện hành).
    }
  }

  const token = await getAccessToken();
  const [shift, daily] = await Promise.all([
    loadShiftReportData(factoryId, ngay, token, "daily"),
    loadDailyProductionReportData(factoryId, ngay, token),
  ]);
  if (shift.sections.length === 0) return { kind: "empty" };
  const willSnapshot = !!lockState?.fullyLocked && !lockState.unavailable && !cur.F11_F12;
  const notice = willSnapshot
    ? "Ngày này đã khóa đủ các ca: số liệu nhập lần này sẽ được lưu thành BẢN CỨNG. Muốn sửa sau, admin phải mở khóa rồi khóa lại ca."
    : null;
  return { kind: "draft", draft: { factoryId, shift, daily, lockState, notice } };
}

/**
 * "Lập lại bản cứng có khung ký" (2026-12-08): bản cứng F11 / F12 tạo trước GĐ4 không có khung ký ⇒ dựng lại từ dữ liệu
 * hiện tại, dầu DO + ghi chú lấy từ bản cũ, lưu bản mới (F11, F12, F11_F12). Bản cũ giữ làm lịch sử.
 */
export async function rebuildSignableDaily(factoryId: string, ngay: string): Promise<DailyReportBundle> {
  const draft = await loadDailyReportDraft(factoryId, ngay);
  const cur = draft.lockState?.current || {};
  const saved = (cur.F11?.inputs || cur.F12?.inputs || cur.F11_F12?.inputs || {}) as Partial<DailyReportInputs>;
  const inputs: DailyReportInputs = {
    doLit: Number(saved.doLit ?? draft.daily.doSuggestToday ?? 0) || 0,
    doGhiChu: String(saved.doGhiChu ?? ""),
  };
  const bundle = await buildDailyReport(draft, inputs, { openTab: false, force: true });
  if (bundle.warning) throw new Error(bundle.warning);
  return bundle;
}

/**
 * Bản XEM TRƯỚC F11 hoặc F12 (trang ngày, khi chưa có bản cứng — 2026-12-07): dầu DO theo gợi ý xuất kho DO750K,
 * không lưu, không mở tab. Bytes cho `DocViewer loadBytes`.
 */
export async function buildDailyPreviewBytes(draft: DailyReportDraft, kind: "F11" | "F12"): Promise<Uint8Array> {
  const doc =
    kind === "F11"
      ? await buildLotReportPdf(draft.shift)
      : await buildDailyReportPdf(draft.daily, { doLit: draft.daily.doSuggestToday || 0, doGhiChu: "" });
  return new Uint8Array(await pdfSourceToBlob(doc).arrayBuffer());
}

export async function buildDailyReport(
  draft: DailyReportDraft,
  inputs: DailyReportInputs,
  opts?: { openTab?: boolean; /** Lập lại bản cứng thiếu khung ký (server chỉ cho khi bản hiện hành chưa có khung). */ force?: boolean },
): Promise<DailyReportBundle> {
  const lotDoc = await buildLotReportPdf(draft.shift);
  const dailyDoc = await buildDailyReportPdf(draft.daily, inputs);
  const lotBundleDoc = await buildLotAndDailyReportPdf(draft.shift, draft.daily, inputs);
  if (opts?.openTab !== false) openShiftReportPdfInNewTab(lotBundleDoc);
  const bundle: DailyReportBundle = {
    lotDoc,
    lotFileName: buildLotReportFileName(draft.shift),
    dailyDoc,
    dailyFileName: buildDailyReportFileName(draft.daily),
    lotBundleDoc,
    lotBundleFileName: buildLotAndDailyReportFileName(draft.daily),
  };

  const lockState = draft.lockState;
  const factoryId = draft.factoryId;
  const force = !!opts?.force;
  if (!factoryId || !lockState?.fullyLocked || lockState.unavailable || (lockState.current.F11_F12 && !force)) return bundle;

  // Lưu F11, F12 rồi bản gộp cuối cùng — bản gộp là dấu "đủ bộ". Bỏ qua loại đã có (lần trước lưu
  // dở dang) vì server từ chối ghi đè bản hiện hành.
  const savedInputs = { doLit: inputs.doLit, doGhiChu: inputs.doGhiChu };
  const jobs: Array<[ReportSnapshotKind, jsPDF, string]> = [
    ["F11", lotDoc, bundle.lotFileName],
    ["F12", dailyDoc, bundle.dailyFileName],
    ["F11_F12", lotBundleDoc, bundle.lotBundleFileName],
  ];
  try {
    let last: ReportSnapshotInfo | null = null;
    for (const [loai, doc, fileName] of jobs) {
      const existing = lockState.current[loai];
      // Lập lại: chỉ thay F11 / F12 chưa có khung ký (bản gộp luôn dựng lại); thường: bỏ loại đã có.
      if (existing && (!force || (loai !== "F11_F12" && existing.signable))) continue;
      last = await saveReportSnapshot(factoryId, draft.daily.ngay, loai, doc, fileName, savedInputs);
    }
    if (last) bundle.hint = `Bản cứng ngày đã khoá đủ ca · ${formatStamp(last)}.`;
    bundle.signNgay = draft.daily.ngay;
  } catch (err) {
    bundle.warning = `Chưa lưu được bản cứng: ${errorText(err)}. Mở lại Báo cáo ngày để thử lại.`;
  }
  return bundle;
}
