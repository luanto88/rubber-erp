"use client";

// Thanh hành động sau khi mẫu báo cáo đã được mở xem trước ở tab mới — Chia sẻ/Tải xuống đều dùng
// LẠI đúng jsPDF doc đã dựng, không dựng lại PDF.
//
// Tách 2026-09-27 thành 2 thanh độc lập, khớp 2 hành động / 2 quyền (xem report-bundle.ts):
//   - ShiftReportPreviewBar: Phiếu báo thành phẩm F09 — chia sẻ 1 ảnh + tải 1 PDF.
//   - DailyReportPreviewBar: Báo cáo lô F11 + Báo cáo sản xuất hằng ngày F12 — TỪNG phiếu có Xem / Tải /
//     Chia sẻ ảnh riêng (2026-12-06), kèm nút tải bản gộp F11 (dọc) + F12 (ngang) để in nhanh.

import { useCallback, useEffect, useState } from "react";
import { Eye, FileDown, Loader2, PenLine, RefreshCw, Share2, ShieldCheck } from "lucide-react";
import { getActiveFactoryId, hasPermission, readCachedSessionUser } from "@/lib/auth";
import { rebuildSignableDaily, type DailyReportBundle } from "@/app/dashboard/product/confirm/report-bundle";
import { authFetch } from "@/lib/auth-fetch";
import { ProductReportSignDialog } from "@/app/dashboard/product/_components/report-sign-dialog";
import {
  type PdfSource,
  downloadShiftReportPdfDoc,
  openShiftReportPdfInNewTab,
  shareShiftReportImage,
} from "@/app/dashboard/product/confirm/shift-report-pdf";

function PreviewBarShell({
  hint,
  warning,
  sharing,
  onShare,
  shareLabel,
  shareTitle,
  onDownload,
  downloadLabel,
  downloadTitle,
}: {
  hint: string;
  warning?: string | null;
  sharing: boolean;
  onShare: () => void;
  shareLabel: string;
  shareTitle: string;
  onDownload: () => void;
  downloadLabel: string;
  downloadTitle: string;
}) {
  return (
    <div className="space-y-1.5">
    <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5">
      <span className="block text-xs font-semibold text-emerald-700">{hint}</span>
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={sharing}
          onClick={onShare}
          title={shareTitle}
          className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-600 px-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
        >
          {sharing ? <Loader2 size={16} className="shrink-0 animate-spin" /> : <Share2 size={16} className="shrink-0" />} {shareLabel}
        </button>
        <button
          type="button"
          onClick={onDownload}
          title={downloadTitle}
          className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-2 text-sm font-bold text-emerald-700 hover:bg-emerald-100"
        >
          <FileDown size={16} className="shrink-0" /> {downloadLabel}
        </button>
      </div>
    </div>
    {warning && (
      <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-700">
        {warning}
      </p>
    )}
    </div>
  );
}

export function ShiftReportPreviewBar({
  doc,
  fileName,
  hint = "Đã mở Phiếu báo thành phẩm ở tab mới.",
  warning,
}: {
  doc: PdfSource;
  fileName: string;
  hint?: string;
  warning?: string | null;
}) {
  const [sharing, setSharing] = useState(false);
  const handleShare = async () => {
    setSharing(true);
    try {
      await shareShiftReportImage(doc, fileName);
    } finally {
      setSharing(false);
    }
  };
  return (
    <PreviewBarShell
      hint={hint}
      warning={warning}
      sharing={sharing}
      onShare={() => void handleShare()}
      shareLabel="Chia sẻ ảnh"
      shareTitle="Chia sẻ Phiếu báo thành phẩm (ảnh)"
      onDownload={() => downloadShiftReportPdfDoc(doc, fileName)}
      downloadLabel="Tải PDF"
      downloadTitle="Tải PDF Phiếu báo thành phẩm"
    />
  );
}

type SignItem = {
  kind: "F11" | "F12";
  snapshotId: string | null;
  signable: boolean;
  request: { yeu_cau_ky_id: string; trang_thai: "cho_ky" | "tra_ve" | "da_ky" | "huy" } | null;
};

const SIGN_CHIP: Record<"cho_ky" | "tra_ve" | "da_ky", { label: string; cls: string }> = {
  cho_ky: { label: "Chờ ký", cls: "border-amber-200 bg-amber-50 text-amber-700" },
  tra_ve: { label: "Bị trả về", cls: "border-rose-200 bg-rose-50 text-rose-700" },
  da_ky: { label: "Đã ký", cls: "border-emerald-200 bg-emerald-50 text-emerald-700" },
};

/**
 * 1 phiếu trong hộp Báo cáo ngày — thẻ riêng, thoáng (2026-12-07): mã + tên phiếu, [Xem · Tải · Ảnh], rồi khu ký số
 * (nút "Gửi ký" mở hộp chọn người ký NGAY TẠI CHỖ, hoặc trạng thái yêu cầu ký đã gửi).
 */
function ReportPartCard({
  code,
  title,
  doc,
  fileName,
  sign,
  signLoading,
  onSend,
}: {
  code: "F11" | "F12";
  title: string;
  doc: PdfSource;
  fileName: string;
  sign: SignItem | null | undefined;
  signLoading: boolean;
  onSend: (() => void) | null;
}) {
  const [sharing, setSharing] = useState(false);
  const share = async () => {
    setSharing(true);
    try {
      await shareShiftReportImage(doc, fileName);
    } finally {
      setSharing(false);
    }
  };
  const btn =
    "inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60";
  const req = sign?.request && sign.request.trang_thai !== "huy" ? sign.request : null;
  const chip = req ? SIGN_CHIP[req.trang_thai as "cho_ky" | "tra_ve" | "da_ky"] : null;
  return (
    <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 shrink-0 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[11px] font-extrabold text-emerald-700">{code}</span>
        <span className="min-w-0 flex-1 text-sm font-bold leading-snug text-slate-800">{title}</span>
        {chip && <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-bold ${chip.cls}`}>{chip.label}</span>}
      </div>
      <div className="grid grid-cols-3 gap-2">
        <button type="button" className={btn} onClick={() => { if (!openShiftReportPdfInNewTab(doc)) downloadShiftReportPdfDoc(doc, fileName); }} title={`Xem ${code}`}>
          <Eye size={14} /> Xem
        </button>
        <button type="button" className={btn} onClick={() => downloadShiftReportPdfDoc(doc, fileName)} title={`Tải PDF ${code}`}>
          <FileDown size={14} /> Tải
        </button>
        <button type="button" className={btn} disabled={sharing} onClick={() => void share()} title={`Chia sẻ ảnh ${code}`}>
          {sharing ? <Loader2 size={14} className="animate-spin" /> : <Share2 size={14} />} Ảnh
        </button>
      </div>
      {signLoading ? (
        <p className="text-[11px] text-slate-400">Đang tải trạng thái ký…</p>
      ) : req ? (
        <a
          href={`/dashboard/ky/${req.yeu_cau_ky_id}`}
          className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-brand-200 bg-brand-50 text-xs font-bold text-brand-800 hover:bg-brand-100"
        >
          <PenLine size={14} /> {req.trang_thai === "da_ky" ? `Xem file đã ký ${code}` : `Mở màn ký ${code}`}
        </a>
      ) : onSend ? (
        <button
          type="button"
          onClick={onSend}
          className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-brand-700 text-xs font-bold text-white hover:bg-brand-800"
        >
          <PenLine size={14} /> Gửi ký {code}
        </button>
      ) : sign && !sign.signable ? (
        <p className="text-[11px] text-slate-400">Bản cứng tạo trước khi có ký số — chưa có khung ký.</p>
      ) : null}
    </div>
  );
}

export function DailyReportPreviewBar({
  lotDoc,
  lotFileName,
  dailyDoc,
  dailyFileName,
  lotBundleDoc,
  lotBundleFileName,
  hint = "Đã mở Báo cáo lô + Báo cáo sản xuất hằng ngày ở tab mới.",
  warning,
  signNgay,
}: {
  lotDoc: PdfSource;
  lotFileName: string;
  dailyDoc: PdfSource;
  dailyFileName: string;
  lotBundleDoc: PdfSource;
  lotBundleFileName: string;
  hint?: string;
  warning?: string | null;
  /** Ngày của bản cứng F11 / F12 ⇒ hiện trạng thái ký + nút Gửi ký tại chỗ. */
  signNgay?: string | null;
}) {
  const [signItems, setSignItems] = useState<SignItem[] | null>(null);
  const [signLoading, setSignLoading] = useState(false);
  const [dialog, setDialog] = useState<"F11" | "F12" | null>(null);
  const [sentMsg, setSentMsg] = useState<string | null>(null);
  // Bản cứng sau khi "Lập lại bản cứng có khung ký" (2026-12-08) — thay bản đang hiện, không cần nơi gọi cập nhật.
  const [rebuilt, setRebuilt] = useState<DailyReportBundle | null>(null);
  const [confirmRebuild, setConfirmRebuild] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [rebuildError, setRebuildError] = useState<string | null>(null);
  const cur = {
    lotDoc: rebuilt?.lotDoc ?? lotDoc,
    lotFileName: rebuilt?.lotFileName ?? lotFileName,
    dailyDoc: rebuilt?.dailyDoc ?? dailyDoc,
    dailyFileName: rebuilt?.dailyFileName ?? dailyFileName,
    lotBundleDoc: rebuilt?.lotBundleDoc ?? lotBundleDoc,
    lotBundleFileName: rebuilt?.lotBundleFileName ?? lotBundleFileName,
    hint: rebuilt?.hint ?? hint,
  };

  const loadSigning = useCallback(async () => {
    if (!signNgay) return;
    setSignLoading(true);
    try {
      const res = await authFetch(`/api/product/report-sign?ngay=${signNgay}`);
      if (!res.ok) return;
      const json = (await res.json()) as { items?: SignItem[] };
      setSignItems(json.items || []);
    } catch {
      /* bỏ qua — vẫn cho Gửi ký, máy chủ kiểm lại */
    } finally {
      setSignLoading(false);
    }
  }, [signNgay]);

  useEffect(() => {
    void loadSigning();
  }, [loadSigning]);

  const itemOf = (k: "F11" | "F12") => signItems?.find((i) => i.kind === k);
  const sendOf = (k: "F11" | "F12") => {
    if (!signNgay) return null;
    const it = itemOf(k);
    if (it && (!it.snapshotId || !it.signable)) return null;
    return () => setDialog(k);
  };
  const ngayLabel = signNgay ? signNgay.split("-").reverse().join("/") : "";
  const user = typeof window !== "undefined" ? readCachedSessionUser() : null;
  const canRebuild = !!user && (user.role === "admin" || hasPermission(user, "product.report_daily"));
  const needsRebuild = !!signNgay && !!signItems?.some((i) => !!i.snapshotId && !i.signable);

  const runRebuild = async () => {
    if (!signNgay) return;
    setRebuilding(true);
    setRebuildError(null);
    try {
      const fid = await getActiveFactoryId();
      if (!fid) throw new Error("Không xác định được nhà máy.");
      setRebuilt(await rebuildSignableDaily(fid, signNgay));
      setConfirmRebuild(false);
      setSentMsg("Đã lập lại bản cứng có khung ký — có thể Gửi ký F11 / F12.");
      await loadSigning();
    } catch (err) {
      setRebuildError(err instanceof Error ? err.message : "Không lập lại được bản cứng.");
    } finally {
      setRebuilding(false);
    }
  };

  return (
    <div className="space-y-3">
      {cur.hint && (
        <p className="flex items-start gap-1.5 text-xs leading-relaxed text-slate-500">
          <ShieldCheck size={14} className="mt-0.5 shrink-0 text-emerald-600" />
          <span>{cur.hint}</span>
        </p>
      )}
      <ReportPartCard
        code="F11"
        title="Báo cáo lô sản xuất"
        doc={cur.lotDoc}
        fileName={cur.lotFileName}
        sign={itemOf("F11")}
        signLoading={signLoading && !signItems}
        onSend={sendOf("F11")}
      />
      <ReportPartCard
        code="F12"
        title="Báo cáo sản xuất hằng ngày"
        doc={cur.dailyDoc}
        fileName={cur.dailyFileName}
        sign={itemOf("F12")}
        signLoading={signLoading && !signItems}
        onSend={sendOf("F12")}
      />
      {needsRebuild && canRebuild && (
        <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-3">
          {!confirmRebuild ? (
            <>
              <p className="text-xs leading-relaxed text-amber-800">
                Bản cứng ngày này tạo trước khi có ký số nên chưa có khung ký. Lập lại bản cứng mới để gửi ký.
              </p>
              <button
                type="button"
                onClick={() => setConfirmRebuild(true)}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-amber-600 text-xs font-bold text-white hover:bg-amber-700"
              >
                <RefreshCw size={14} /> Lập lại bản cứng có khung ký
              </button>
            </>
          ) : (
            <>
              <p className="text-xs leading-relaxed text-amber-800">
                Số liệu F11 / F12 được dựng lại từ dữ liệu hiện tại, dầu DO + ghi chú giữ như bản cũ. Bản cũ vẫn lưu làm lịch sử.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={rebuilding}
                  onClick={() => setConfirmRebuild(false)}
                  className="h-9 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                >
                  Để sau
                </button>
                <button
                  type="button"
                  disabled={rebuilding}
                  onClick={() => void runRebuild()}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-amber-600 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-60"
                >
                  {rebuilding ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Xác nhận lập lại
                </button>
              </div>
            </>
          )}
          {rebuildError && <p className="text-xs font-semibold text-red-700">{rebuildError}</p>}
        </div>
      )}
      <button
        type="button"
        onClick={() => downloadShiftReportPdfDoc(cur.lotBundleDoc, cur.lotBundleFileName)}
        className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 text-xs font-bold text-slate-600 hover:bg-slate-50"
        title="Tải 1 file gộp F11 + F12 để in nhanh"
      >
        <FileDown size={14} /> Tải bản gộp F11 + F12 (in nhanh)
      </button>
      {sentMsg && (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">{sentMsg}</p>
      )}
      {warning && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-700">{warning}</p>
      )}
      {dialog && signNgay && (
        <ProductReportSignDialog
          ngay={signNgay}
          kind={dialog}
          title={`${dialog} ngày ${ngayLabel}`}
          zIndexClassName="z-[60]"
          onClose={() => setDialog(null)}
          onDone={(yeuCauId) => {
            setDialog(null);
            window.location.assign(`/dashboard/ky/${yeuCauId}`);
          }}
        />
      )}
    </div>
  );
}
