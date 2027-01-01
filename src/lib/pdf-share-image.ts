// Dùng chung (chuyển từ product/confirm/shift-report-pdf.ts, 2026-11-30): mở / tải PDF (jsPDF hoặc Blob) và
// chia sẻ PDF dưới dạng ẢNH PNG (mỗi doc = 1 ảnh dài ghép mọi trang). F09/F11/F12 và Điều xe dùng chung.
import type jsPDF from "jspdf";

// jsPDF.output("bloburl") trả về URL blob PDF sẵn có, không cần tự tạo/thu hồi qua
// URL.createObjectURL — mở trực tiếp trong tab mới bằng trình xem PDF gốc của trình duyệt.
// GĐ7b: PDF có thể là jsPDF vừa dựng HOẶC Blob của bản cứng tải về từ bucket private.
export type PdfSource = jsPDF | Blob;

function isBlobSource(source: PdfSource): source is Blob {
  return typeof Blob !== "undefined" && source instanceof Blob;
}

export function pdfSourceToBlob(source: PdfSource): Blob {
  return isBlobSource(source) ? source : (source.output("blob") as Blob);
}

/**
 * false = máy không mở được tab mới (trình duyệt trong Zalo / Telegram không có `window.open`, hoặc bị chặn). Không ném lỗi: phiếu đã
 * dựng xong, thanh xem trước vẫn có nút Tải / Chia sẻ.
 */
export function openShiftReportPdfInNewTab(doc: PdfSource): boolean {
  if (typeof window === "undefined") return false;
  const url = isBlobSource(doc)
    ? URL.createObjectURL(doc)
    : (doc.output("bloburl") as unknown as string);
  try {
    return !!window.open(url, "_blank");
  } catch {
    return false;
  }
}

export function downloadShiftReportPdfDoc(doc: PdfSource, fileName: string): void {
  if (!isBlobSource(doc)) {
    doc.save(fileName);
    return;
  }
  const url = URL.createObjectURL(doc);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Ghép toàn bộ trang PDF thành 1 ảnh PNG dài duy nhất rồi chia sẻ — thay cho chia sẻ PDF thô, vì
// nhiều app chat (Zalo/Messenger) hiển thị preview ảnh tốt hơn PDF. Rasterize bằng pdfjs-dist
// (đã là dependency sẵn có, dùng lại đúng cách render canvas PDF ở SignPlacementModal của ISO —
// worker PHẢI trỏ asset local qua import.meta.url, KHÔNG dùng CDN, để ổn định trên Vercel
// production). Nút "Tải phiếu PDF" không đổi, vẫn dùng downloadShiftReportPdfDoc ở trên.
export async function shareShiftReportImage(doc: PdfSource, fileName: string): Promise<void> {
  await shareReportImages([{ doc, fileName }]);
}

async function loadPdfjs() {
  const pdfjsLib = await import("pdfjs-dist");
  if ((globalThis as Record<string, unknown>).pdfjsWorker) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = "";
  } else {
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/build/pdf.worker.mjs",
      import.meta.url,
    ).toString();
  }
  return pdfjsLib;
}

// Rasterize MỌI trang của 1 doc rồi ghép dọc thành 1 PNG. null nếu không rasterize được.
async function rasterizeDocToPng(
  pdfjsLib: Awaited<ReturnType<typeof loadPdfjs>>,
  doc: PdfSource,
  imageFileName: string,
): Promise<File | null> {
  const blob = pdfSourceToBlob(doc);
  const pdfBytes = await blob.arrayBuffer();
  const pdfDoc = await pdfjsLib.getDocument({ data: pdfBytes }).promise;

  // Nét hơn (3 ≈ 216 dpi, sửa 2026-11-30) nhưng ảnh ghép không vượt ~16 triệu điểm ảnh / cạnh 16000 (giới hạn canvas iOS).
  let totalArea = 0;
  let totalH = 0;
  for (let i = 1; i <= pdfDoc.numPages; i++) {
    const vp1 = (await pdfDoc.getPage(i)).getViewport({ scale: 1 });
    totalArea += vp1.width * vp1.height;
    totalH += vp1.height;
  }
  const scale = Math.max(1, Math.min(3, Math.sqrt(16_000_000 / Math.max(1, totalArea)), 16_000 / Math.max(1, totalH)));
  const pageCanvases: HTMLCanvasElement[] = [];
  for (let i = 1; i <= pdfDoc.numPages; i++) {
    const page = await pdfDoc.getPage(i);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) continue;
    await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    pageCanvases.push(canvas);
  }

  return new Promise<File | null>((resolve) => {
    if (pageCanvases.length === 0) {
      resolve(null);
      return;
    }
    const gap = 6; // khoảng trắng phân cách giữa các trang để dễ nhìn ranh giới
    const width = Math.max(...pageCanvases.map((c) => c.width));
    const height =
      pageCanvases.reduce((sum, c) => sum + c.height, 0) + gap * (pageCanvases.length - 1);
    const masterCanvas = document.createElement("canvas");
    masterCanvas.width = width;
    masterCanvas.height = height;
    const ctx = masterCanvas.getContext("2d");
    if (!ctx) {
      resolve(null);
      return;
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    let offsetY = 0;
    for (const canvas of pageCanvases) {
      ctx.drawImage(canvas, 0, offsetY);
      offsetY += canvas.height + gap;
    }
    masterCanvas.toBlob((pngBlob) => {
      resolve(pngBlob ? new File([pngBlob], imageFileName, { type: "image/png" }) : null);
    }, "image/png");
  });
}

function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Chia sẻ nhiều mẫu cùng lúc, MỖI doc = 1 ảnh riêng (vd Báo cáo lô F11 + Báo cáo sản xuất hằng
// ngày F12 → 2 ảnh tách rời trong cùng 1 lần share). Doc nào không rasterize được thì tải PDF gốc.
export async function shareReportImages(items: Array<{ doc: PdfSource; fileName: string }>): Promise<void> {
  if (typeof window === "undefined" || items.length === 0) return;
  const pdfjsLib = await loadPdfjs();

  const files: File[] = [];
  for (const { doc, fileName } of items) {
    const file = await rasterizeDocToPng(pdfjsLib, doc, fileName.replace(/\.pdf$/i, ".png"));
    if (file) files.push(file);
    else downloadShiftReportPdfDoc(doc, fileName);
  }
  if (files.length === 0) return;

  if (typeof navigator !== "undefined" && navigator.share && navigator.canShare?.({ files })) {
    try {
      await navigator.share({ files, title: files[0].name });
      return;
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      // Rơi xuống tải file nếu share thất bại vì lý do khác.
    }
  }

  files.forEach((file, i) => {
    // Một số trình duyệt bỏ qua lượt tải thứ 2 nếu bắn cùng 1 tick.
    window.setTimeout(() => downloadFile(file), i * 400);
  });
}
