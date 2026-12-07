"use client";

// Thanh hành động sau khi mẫu báo cáo đã được mở xem trước ở tab mới — Chia sẻ/Tải xuống đều dùng
// LẠI đúng jsPDF doc đã dựng, không dựng lại PDF.
//
// Tách 2026-09-27 thành 2 thanh độc lập, khớp 2 hành động / 2 quyền (xem report-bundle.ts):
//   - ShiftReportPreviewBar: Phiếu báo thành phẩm F09 — chia sẻ 1 ảnh + tải 1 PDF.
//   - DailyReportPreviewBar: Báo cáo lô F11 + Báo cáo sản xuất hằng ngày F12 — TỪNG phiếu có Xem / Tải /
//     Chia sẻ ảnh riêng (2026-12-06), kèm nút tải bản gộp F11 (dọc) + F12 (ngang) để in nhanh.

import { useState } from "react";
import { Eye, FileDown, Loader2, PenLine, Share2 } from "lucide-react";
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
  downloadTitle,
}: {
  hint: string;
  warning?: string | null;
  sharing: boolean;
  onShare: () => void;
  shareLabel: string;
  shareTitle: string;
  onDownload: () => void;
  downloadTitle: string;
}) {
  return (
    <div className="space-y-1.5">
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5">
      <span className="text-xs font-semibold text-emerald-700">{hint}</span>
      <div className="ml-auto flex items-center gap-2">
        <button
          type="button"
          disabled={sharing}
          onClick={onShare}
          title={shareTitle}
          className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
        >
          {sharing ? <Loader2 size={13} className="animate-spin" /> : <Share2 size={13} />} {shareLabel}
        </button>
        <button
          type="button"
          onClick={onDownload}
          title={downloadTitle}
          aria-label={downloadTitle}
          className="flex items-center rounded-lg border border-emerald-300 bg-white p-1.5 text-emerald-700 hover:bg-emerald-100"
        >
          <FileDown size={15} />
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
      downloadTitle="Tải PDF Phiếu báo thành phẩm"
    />
  );
}

/** 1 phiếu trong thanh Báo cáo ngày: [Xem] [Tải] [Chia sẻ ảnh] (tách F11 / F12, 2026-12-06). */
function ReportPartRow({ label, doc, fileName }: { label: string; doc: PdfSource; fileName: string }) {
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
    "inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-300 bg-white px-2 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100 disabled:opacity-60";
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="min-w-0 flex-1 text-xs font-bold text-slate-700">{label}</span>
      <button type="button" className={btn} onClick={() => openShiftReportPdfInNewTab(doc)} title={`Xem ${label}`}>
        <Eye size={13} /> Xem
      </button>
      <button type="button" className={btn} onClick={() => downloadShiftReportPdfDoc(doc, fileName)} title={`Tải PDF ${label}`}>
        <FileDown size={13} /> Tải
      </button>
      <button type="button" className={btn} disabled={sharing} onClick={() => void share()} title={`Chia sẻ ảnh ${label}`}>
        {sharing ? <Loader2 size={13} className="animate-spin" /> : <Share2 size={13} />} Ảnh
      </button>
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
  signHref,
}: {
  lotDoc: PdfSource;
  lotFileName: string;
  dailyDoc: PdfSource;
  dailyFileName: string;
  lotBundleDoc: PdfSource;
  lotBundleFileName: string;
  hint?: string;
  warning?: string | null;
  /** Trang ngày (gửi ký số F11 / F12). */
  signHref?: string | null;
}) {
  return (
    <div className="space-y-1.5">
      <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-emerald-700">{hint}</span>
          <button
            type="button"
            onClick={() => downloadShiftReportPdfDoc(lotBundleDoc, lotBundleFileName)}
            className="ml-auto inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
            title="Tải 1 file gộp F11 + F12 để in nhanh"
          >
            <FileDown size={13} /> Tải bản gộp
          </button>
        </div>
        <ReportPartRow label="F11 · Báo cáo lô sản xuất" doc={lotDoc} fileName={lotFileName} />
        <ReportPartRow label="F12 · Báo cáo sản xuất hằng ngày" doc={dailyDoc} fileName={dailyFileName} />
        {signHref && (
          <div className="grid grid-cols-2 gap-1.5">
            {(["F11", "F12"] as const).map((k) => (
              <a
                key={k}
                href={`${signHref}?tab=${k}`}
                className="inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-brand-700 px-2 text-xs font-bold text-white hover:bg-brand-800"
              >
                <PenLine size={13} /> Gửi ký {k}
              </a>
            ))}
          </div>
        )}
      </div>
      {warning && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-700">
          {warning}
        </p>
      )}
    </div>
  );
}
