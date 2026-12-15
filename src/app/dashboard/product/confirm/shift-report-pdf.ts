// Phiếu báo thành phẩm nhập kho — tổng hợp theo 1 ngày sản xuất (gồm mọi ca có phát sinh trong
// ngày đó), bám sát nội dung/bố cục mẫu thật `cung_cap_dl/mau_ptp.pdf` + `cung_cap_dl/mau_2.pdf`
// (không thêm nội dung ngoài mẫu, ngoại trừ dấu tích xanh ở cột "Trực ca" — đã được yêu cầu bổ
// sung riêng như một điểm nhấn hiển thị). Dữ liệu nguồn luôn truy vấn lại từ DB
// (loadShiftReportData trong confirm/actions.ts, lọc theo ngay_nhap — KHÔNG theo người nhập hay
// theo ca, vì 1 ngày có thể có nhiều ca, mỗi ca có thể có nhiều người trực nối tiếp nhau), nên có
// thể tạo lại phiếu bất kỳ lúc nào sau đó, không phụ thuộc phiên làm việc.
//
// Cấu trúc phiếu (2026-07-13, thay thế bản 1-ca/1-lần cũ): mỗi ca có phát sinh trong ngày là 1
// section riêng ("Ca 1: A {tên ca}") với bảng chi tiết + dòng "Tổng" của riêng ca đó; sau tất cả
// section là 1 bảng "Tổng hợp" GỘP CHUNG CẢ NGÀY (không tách theo ca) — đã chốt với người dùng.
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { PDF_FONT_NAME, ensurePdfFont, safeName } from "@/lib/pdf-qr-shared";
import { formatDateDisplay } from "@/lib/date-utils";
import { buildSnapshotVerifyUrl, drawApprovalStampPdf, type ApprovalStamp } from "@/lib/pdf-approval-stamp";
import { EQUIPMENT_QR_DEFAULT_ORIGIN } from "@/lib/equipment-qr";
import { F09_DOC_CODE } from "@/lib/iso/generated-record-types";

/** Trang chi tiết ngày Thành phẩm — đích của dấu bảo chứng F09. */
export function buildProductDayUrl(ngay: string) {
  const origin = (process.env.NEXT_PUBLIC_APP_URL || EQUIPMENT_QR_DEFAULT_ORIGIN).replace(/\/+$/, "");
  return `${origin}/dashboard/product/day/${ngay}`;
}
import { nguonShortCode } from "@/lib/lot-source";
import { shortBocLabel } from "@/lib/sk-boc-ledger";
import type { ShiftReportCaSection, ShiftReportData } from "@/app/dashboard/product/confirm/actions";

// Tên nhà máy hard-code theo đúng mẫu — nhà máy khác PHK cần rà lại nếu tái sử dụng (giống tiền
// lệ "Nhà máy chế biến PHK" hard-code ở nhãn kiện, xem product-label-pdf.ts).
const COMPANY_LINE = "NHÀ MÁY CHẾ BIẾN CAO SU PHƯỚC HÒA KAMPONG THOM";
const TITLE_BASE = "PHIẾU BÁO THÀNH PHẨM NHẬP KHO";
// Mã tài liệu ISO của đúng mẫu giấy gốc — in cố định góc dưới bên trái mọi trang.
const DOC_CODE_LINE = `${F09_DOC_CODE} (03-01/08/2026) Có hiệu lực`;

const PAGE_LEFT = 14;
const CONTENT_WIDTH = 182; // 210mm (A4) - 14*2 lề

// QUAN TRỌNG: khác với module Kiểm nghiệm (lưu "10"/"20" thô, cần tự thêm tiền tố "CSR" khi hiển
// thị — xem src/lib/quality-stats.ts), module Thành phẩm (`lots.loai_csr`, nguồn của toàn bộ
// phiếu này) đã lưu SẴN chuỗi đầy đủ dạng "CSR10"/"CSRL"/"CSRCV50" (xem product-lot-config.ts).
// Bug đã fix 2026-07-13: cột "Loại CSR" và tiêu đề trước đây tự thêm "CSR" một lần nữa, ra
// "CSRCSR10" / "CSR CSR10" — giờ dùng thẳng giá trị gốc cho cột, chỉ tách tiền tố ra cho tiêu đề.
function loaiCsrLabel(v: string): string {
  return v || "—";
}

// Chỉ dùng cho tiêu đề "...NHẬP KHO - CSR 10, 20" — tách tiền tố CSR/SVR ra khỏi từng giá trị để
// ghép thành 1 danh sách số dùng chung 1 chữ "CSR" phía trước, đúng định dạng mẫu giấy gốc.
function stripCsrPrefix(v: string): string {
  return v.replace(/^(CSR|SVR)/, "");
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// Chừa lại đủ khoảng trống trước footer (16mm) — nếu không đủ `minSpace` tính từ y hiện tại thì
// sang trang mới và trả về y đầu trang. Dùng trước khi vẽ tiêu đề "Ca N:..."/"Tổng hợp" bằng
// doc.text() thủ công (autoTable tự phân trang được cho bảng, nhưng text thủ công thì không).
function ensurePageSpace(doc: jsPDF, y: number, minSpace: number): number {
  const pageH = doc.internal.pageSize.getHeight();
  if (y + minSpace > pageH - 16) {
    doc.addPage();
    return 16;
  }
  return y;
}

function renderHeader(
  doc: jsPDF,
  meta: { ngay: string; soChiThi: string; csrList: string[]; dayChuyen?: string | null },
): number {
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setTextColor(15, 23, 42);
  doc.setFont(PDF_FONT_NAME, "bold");
  doc.setFontSize(12.5);
  doc.text(COMPANY_LINE, pageWidth / 2, 15, { align: "center", maxWidth: pageWidth - 24 });

  const titleSuffix =
    meta.csrList.length > 0 ? ` - CSR ${meta.csrList.map(stripCsrPrefix).join(", ")}` : "";
  doc.setFontSize(12);
  doc.text(`${TITLE_BASE}${titleSuffix}`, pageWidth / 2, 21.5, { align: "center", maxWidth: pageWidth - 24 });

  return renderMetaBox(doc, 26.5, {
    // 2026-12-12: F09 tách 2 phiếu Mủ tạp / Mủ nước ⇒ ghi dây chuyền ngay ô Ngày.
    ngay: `Ngày: ${formatDateDisplay(meta.ngay) || meta.ngay}${meta.dayChuyen ? `   ·   Dây chuyền: ${meta.dayChuyen}` : ""}`,
    soChiThi: `Số chỉ thị: ${meta.soChiThi}`,
  });
}

// Bảng khung 1x2 viền đen mỏng: Ngày | Số chỉ thị — Ca và Ngăn SX không còn ở header vì giờ mỗi
// ca là 1 section riêng (có thể nhiều ca/ngày) và mỗi dòng đã có cột Ngăn SX riêng.
function renderMetaBox(doc: jsPDF, y: number, cells: { ngay: string; soChiThi: string }): number {
  const col1W = 122;
  const col2W = CONTENT_WIDTH - col1W;
  const padX = 2.5;
  const lineH = 4.2;

  doc.setFont(PDF_FONT_NAME, "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);

  const left = doc.splitTextToSize(cells.ngay, col1W - padX * 2) as string[];
  const right = doc.splitTextToSize(cells.soChiThi, col2W - padX * 2) as string[];

  const rowH = Math.max(7.6, Math.max(left.length, right.length) * lineH + 3.2);

  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.25);
  doc.rect(PAGE_LEFT, y, CONTENT_WIDTH, rowH);
  doc.line(PAGE_LEFT + col1W, y, PAGE_LEFT + col1W, y + rowH);

  doc.text(left, PAGE_LEFT + padX, y + 5);
  doc.text(right, PAGE_LEFT + col1W + padX, y + 5);

  return y + rowH;
}

// Huy hiệu tích xanh vẽ bằng vector (không phụ thuộc glyph emoji của font) — đẹp và sắc nét hơn
// hẳn ký tự "✓" thuần chữ, theo đúng yêu cầu "đổi mẫu tích xanh khác đẹp hơn".
function drawCheckBadge(doc: jsPDF, cx: number, cy: number, r: number) {
  doc.setFillColor(5, 150, 105);
  doc.circle(cx, cy, r, "F");
  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(Math.max(0.32, r * 0.32));
  doc.setLineCap("round");
  doc.setLineJoin("round");
  doc.line(cx - r * 0.5, cy + r * 0.02, cx - r * 0.08, cy + r * 0.42);
  doc.line(cx - r * 0.08, cy + r * 0.42, cx + r * 0.55, cy - r * 0.4);
  doc.setLineCap("butt");
  doc.setLineJoin("miter");
}

function renderFooter(doc: jsPDF) {
  const pageCount = doc.getNumberOfPages();
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= pageCount; i += 1) {
    doc.setPage(i);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.2);
    doc.line(PAGE_LEFT, pageH - 12, pageW - PAGE_LEFT, pageH - 12);
    doc.setFont(PDF_FONT_NAME, "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(DOC_CODE_LINE, PAGE_LEFT, pageH - 8);
  }
}

type PdfWithTable = jsPDF & { lastAutoTable?: { finalY: number } };

// 8 cột: Lô số | Loại CSR | Số bành | K.lượng (kg) | Bọc | Thùng chứa | Ngăn SX | Trực ca — dùng
// chung cho cả bảng chi tiết từng ca lẫn bảng "Tổng hợp" bên dưới để các bảng thẳng cột với nhau.
// Thêm cột "Ngăn SX" (2026-07-13) vì 1 lô/kiện có thể sản xuất từ nhiều ngăn khác nhau; nếu 1
// dòng gộp nhiều giao dịch dùng khác ngăn, cột này hiện đủ tất cả (cách nhau ", ").
// 2026-12-16: Loại CSR 15 → 19 mm ("CSRCV60" từng xuống dòng "CSRCV6 / 0"), tổng vẫn 182 mm.
const COLUMN_WIDTHS = [22, 19, 12, 16, 35, 20, 33, 25];
const NGAN_COL_INDEX = 6;
const TRUC_CA_COL_INDEX = 7;
const columnStyles = {
  0: { cellWidth: COLUMN_WIDTHS[0] },
  1: { cellWidth: COLUMN_WIDTHS[1] },
  2: { cellWidth: COLUMN_WIDTHS[2], halign: "right" as const },
  3: { cellWidth: COLUMN_WIDTHS[3], halign: "right" as const },
  4: { cellWidth: COLUMN_WIDTHS[4] },
  5: { cellWidth: COLUMN_WIDTHS[5] },
  6: { cellWidth: COLUMN_WIDTHS[NGAN_COL_INDEX] },
  7: { cellWidth: COLUMN_WIDTHS[TRUC_CA_COL_INDEX] },
};
const bodyStyles = {
  font: PDF_FONT_NAME,
  fontSize: 7.6,
  cellPadding: 1.8,
  valign: "middle" as const,
  lineColor: [15, 23, 42] as [number, number, number],
  lineWidth: 0.2,
  textColor: [15, 23, 42] as [number, number, number],
};
const totalsRowStyle = { fontStyle: "bold" as const, fillColor: [241, 245, 249] as [number, number, number] };

// Ký tự phân tách 2 dòng logic trong cell "Trực ca" (ngày-giờ + tên). Bug đã fix (2026-07-15):
// trước đây didParseCell set cell.text = [] (coi cell rỗng) rồi didDrawCell vẽ 2 dòng ở offset Y
// CỐ ĐỊNH — khi chuỗi ngày-giờ quá dài tự wrap thành 2 dòng con, dòng tên bị vẽ đè lên dòng giờ vì
// offset không biết line1 vừa chiếm thêm 1 dòng. Giờ đo số dòng THẬT của cả 2 phần bằng
// doc.splitTextToSize() trước, dùng đúng số dòng đó để (a) báo autoTable tính rowHeight đủ chỗ và
// (b) vẽ tuần tự từng dòng theo cursor tăng dần — không bao giờ chồng nhau dù có wrap hay không.
const LINE_SEP = "␟";
const TRUC_CA_FONT_SIZE_1 = 6.9; // dòng ngày-giờ, đậm, màu xanh
const TRUC_CA_FONT_SIZE_2 = 6.7; // dòng tên người, thường, màu xám
const TRUC_CA_LINE_HEIGHT = 2.9; // mm/dòng
const TRUC_CA_PAD_X = 1.8;
const TRUC_CA_BADGE_R = 1.7;

function trucCaMaxTextWidth(cellWidth: number): number {
  const textX = TRUC_CA_PAD_X + TRUC_CA_BADGE_R * 2 + 1.5;
  return cellWidth - textX - TRUC_CA_PAD_X;
}

// Dùng CHUNG hàm này ở cả didParseCell (đo để báo rowHeight) lẫn didDrawCell (đo lại để vẽ) với
// cùng `cellWidth` (luôn truyền COLUMN_WIDTHS[TRUC_CA_COL_INDEX], không đọc từ cell.width — tránh
// lệch kết quả wrap giữa 2 hook nếu thời điểm gọi có sai khác nhỏ về giá trị width trên cell).
function computeTrucCaLines(doc: jsPDF, raw: string, cellWidth: number): { line1: string[]; line2: string[] } {
  const [part1, part2] = raw.split(LINE_SEP);
  const maxTextWidth = trucCaMaxTextWidth(cellWidth);
  doc.setFont(PDF_FONT_NAME, "bold");
  doc.setFontSize(TRUC_CA_FONT_SIZE_1);
  const line1 = doc.splitTextToSize(part1 || "", maxTextWidth) as string[];
  doc.setFont(PDF_FONT_NAME, "normal");
  doc.setFontSize(TRUC_CA_FONT_SIZE_2);
  const line2 = doc.splitTextToSize(part2 || "", maxTextWidth) as string[];
  return { line1: line1.length ? line1 : [""], line2: line2.length ? line2 : [""] };
}

function drawTrucCaCell(doc: jsPDF, cell: { x: number; y: number; width: number; height: number; raw: unknown }) {
  const raw = String(cell.raw ?? "");
  const { x, y, height } = cell;
  const { line1, line2 } = computeTrucCaLines(doc, raw, COLUMN_WIDTHS[TRUC_CA_COL_INDEX]);

  const badgeCx = x + TRUC_CA_PAD_X + TRUC_CA_BADGE_R;
  const badgeCy = y + height / 2;
  drawCheckBadge(doc, badgeCx, badgeCy, TRUC_CA_BADGE_R);

  const textX = badgeCx + TRUC_CA_BADGE_R + 1.5;
  const totalLines = line1.length + line2.length;
  let cursorY = y + (height - totalLines * TRUC_CA_LINE_HEIGHT) / 2 + TRUC_CA_LINE_HEIGHT * 0.75;

  doc.setFont(PDF_FONT_NAME, "bold");
  doc.setFontSize(TRUC_CA_FONT_SIZE_1);
  doc.setTextColor(5, 150, 105);
  for (const ln of line1) {
    doc.text(ln, textX, cursorY);
    cursorY += TRUC_CA_LINE_HEIGHT;
  }

  doc.setFont(PDF_FONT_NAME, "normal");
  doc.setFontSize(TRUC_CA_FONT_SIZE_2);
  doc.setTextColor(71, 85, 105);
  for (const ln of line2) {
    doc.text(ln, textX, cursorY);
    cursorY += TRUC_CA_LINE_HEIGHT;
  }
  doc.setTextColor(15, 23, 42);
}

// Vẽ 1 section ca: tiêu đề "Ca N (Ca ngày/đêm) — Ca X – {ca trưởng}" + bảng chi tiết + dòng "Tổng" của riêng ca đó.
// Trả về finalY để section/bảng tiếp theo nối tiếp đúng vị trí.
// Nhãn bọc trên F09: mã vật tư bọc (bocCodes) → nhãn rút gọn → "Không bọc". Dùng chung bảng tổng hợp + tổng ca.
function bocLabelOf(bocCodes: Record<string, string> | undefined, loaiCsr: string, boc: string): string {
  return bocCodes?.[`${loaiCsr}||${boc}`] || (boc ? shortBocLabel(boc) : "Không bọc");
}

const NGUON_RANK = ["NT", "TM", "GC", "TL"];

// Cỡ chữ lớn nhất (≤ base, ≥ min) để `text` vừa 1 dòng trong bề rộng `maxWidth` (mm).
function fitFontSize(doc: jsPDF, text: string, maxWidth: number, base: number, min: number, bold = false): number {
  doc.setFont(PDF_FONT_NAME, bold ? "bold" : "normal");
  doc.setFontSize(base);
  const w = doc.getTextWidth(text);
  if (w <= maxWidth || w <= 0) return base;
  return Math.max(min, Math.floor(((base * maxWidth) / w) * 10) / 10);
}

// Tổng ca theo tổ hợp CSR · mã bọc · bành · nguồn (thứ tự CSR → bọc → bành → nguồn).
function sumCaByCombo(
  rows: ShiftReportCaSection["rows"],
  bocCodes: Record<string, string> | undefined,
): { label: string; soBanh: number; soKg: number }[] {
  const m = new Map<string, { label: string; sortKey: string; soBanh: number; soKg: number }>();
  for (const r of rows) {
    const bocLabel = bocLabelOf(bocCodes, r.loaiCsr, r.boc);
    const nguon = r.nguon || "—";
    const k = `${r.loaiCsr}||${bocLabel}||${r.loaiBanh}||${nguon}`;
    const rank = NGUON_RANK.includes(nguon) ? NGUON_RANK.indexOf(nguon) : NGUON_RANK.length;
    const acc = m.get(k) || {
      label: `${loaiCsrLabel(r.loaiCsr)} · ${bocLabel} · ${r.loaiBanh || "—"} kg · ${nguon}`,
      sortKey: `${r.loaiCsr}||${bocLabel}||${String(r.loaiBanh).padStart(6, "0")}||${rank}${nguon}`,
      soBanh: 0,
      soKg: 0,
    };
    acc.soBanh += r.soBanh;
    acc.soKg += r.soKg;
    m.set(k, acc);
  }
  return [...m.values()]
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey, "vi"))
    .map((x) => ({ label: x.label, soBanh: x.soBanh, soKg: Math.round(x.soKg * 100) / 100 }));
}

function renderCaSection(
  doc: jsPDF,
  startY: number,
  section: ShiftReportCaSection,
  bocCodes?: Record<string, string>,
): number {
  const y = ensurePageSpace(doc, startY, 26);
  doc.setFont(PDF_FONT_NAME, "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  // GĐ5: "Ca 1/Ca 2" = ca Ngày/ca Đêm (thứ tự theo giờ quét trong ngày); "Ca A/B/C" = ca theo
  // ca trưởng — in phụ nhỏ hơn ngay cạnh, tên lấy theo ngày hiệu lực (production_shift_names).
  const dayNight = section.caLabel === "Ca 1" ? " (Ca ngày)" : section.caLabel === "Ca 2" ? " (Ca đêm)" : "";
  const heading = `${section.caLabel}${dayNight}`;
  doc.text(heading, PAGE_LEFT, y + 6);
  const headingWidth = doc.getTextWidth(heading);
  doc.setFont(PDF_FONT_NAME, "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`—  Ca ${section.ca}${section.caName ? ` – ${section.caName}` : ""}`, PAGE_LEFT + headingWidth + 3, y + 6);
  doc.setTextColor(15, 23, 42);

  const body = section.rows.map((r) => [
    `${r.maLo}${r.kienLetters ? ` ${r.kienLetters}` : ""}`,
    loaiCsrLabel(r.loaiCsr),
    String(r.soBanh),
    r.soKg.toLocaleString("vi-VN"),
    r.boc || "—",
    r.pallet || "—",
    r.nganMa || "—",
    `${formatDateTime(r.hoanThanhAt)}${LINE_SEP}${r.nguoiNhap || "—"}`,
  ]);
  // Ca chỉ 1 tổ hợp CSR · mã bọc · bành · nguồn ⇒ dòng Tổng ghi luôn tổ hợp ("Tổng CSR10 · B004VRC10 · 35 kg · TM");
  // ≥ 2 tổ hợp ⇒ "Tổng" + mỗi tổ hợp 1 dòng ngay dưới. Nhãn trải 2 cột "Lô số" + "Loại CSR" (colSpan), co chữ để 1 dòng.
  const combos = sumCaByCombo(section.rows, bocCodes);
  if (combos.length === 1) {
    body.push([
      { content: `Tổng ${combos[0].label}`, colSpan: 2 } as unknown as string,
      String(section.tongBanh),
      section.tongKg.toLocaleString("vi-VN"),
      "",
      "",
      "",
      "",
    ]);
  } else {
    body.push(["Tổng", "", String(section.tongBanh), section.tongKg.toLocaleString("vi-VN"), "", "", "", ""]);
  }
  const tongRowIndex = body.length - 1;
  const comboLabelWidth = COLUMN_WIDTHS[0] + COLUMN_WIDTHS[1] - bodyStyles.cellPadding * 2 - 0.4;
  const bocWidth = COLUMN_WIDTHS[4] - bodyStyles.cellPadding * 2 - 0.4;
  if (combos.length > 1) {
    for (const c of combos) {
      body.push([
        { content: c.label, colSpan: 2 } as unknown as string,
        String(c.soBanh),
        c.soKg.toLocaleString("vi-VN"),
        "",
        "",
        "",
        "",
      ]);
    }
  }

  autoTable(doc, {
    startY: y + 9,
    margin: { left: PAGE_LEFT, right: PAGE_LEFT },
    head: [["Lô số", "Loại CSR", "Số bành", "K.lượng (kg)", "Bọc", "Thùng chứa", "Ngăn SX", "Trực ca"]],
    body,
    theme: "grid",
    styles: bodyStyles,
    headStyles: { fillColor: [255, 255, 255], textColor: [15, 23, 42], fontStyle: "bold", fontSize: 8, lineColor: [15, 23, 42], lineWidth: 0.25 },
    columnStyles,
    didParseCell: (hookData) => {
      if (hookData.section !== "body") return;
      const fitOneLine = (maxWidth: number, bold: boolean) => {
        const text = String((hookData.cell.raw as { content?: unknown } | null)?.content ?? hookData.cell.raw ?? "");
        hookData.cell.styles.fontSize = fitFontSize(doc, text, maxWidth, bodyStyles.fontSize, 5, bold);
        hookData.cell.styles.overflow = "visible";
        hookData.cell.text = [text];
      };
      if (hookData.row.index === tongRowIndex) {
        hookData.cell.styles.fontStyle = totalsRowStyle.fontStyle;
        hookData.cell.styles.fillColor = totalsRowStyle.fillColor;
        if (combos.length === 1 && hookData.column.index === 0) fitOneLine(comboLabelWidth, true);
        return;
      }
      if (hookData.row.index > tongRowIndex) {
        hookData.cell.styles.fillColor = [248, 250, 252];
        hookData.cell.styles.textColor = [51, 65, 85];
        if (hookData.column.index === 0) fitOneLine(comboLabelWidth, false);
        return;
      }
      if (hookData.column.index === 4) {
        fitOneLine(bocWidth, false);
        return;
      }
      // Lô số + Loại CSR luôn 1 dòng (co chữ theo bề rộng ô, trừ đệm 2 bên).
      if (hookData.column.index === 0 || hookData.column.index === 1) {
        fitOneLine(COLUMN_WIDTHS[hookData.column.index] - bodyStyles.cellPadding * 2, false);
        return;
      }
      if (hookData.column.index === TRUC_CA_COL_INDEX) {
        // Đo đúng số dòng THẬT (ngày-giờ + tên, có thể wrap thêm) để autoTable tính rowHeight đủ
        // chỗ, nhưng KHÔNG được gán thẳng nội dung thật vào cell.text — autoTable vẫn tự vẽ mặc
        // định bất kỳ text nào còn lại trong cell.text (bằng font/màu mặc định của bodyStyles)
        // TRƯỚC KHI didDrawCell chạy, nên nếu gán content thật ở đây sẽ bị vẽ 2 lần chồng nhau
        // (1 lần mặc định màu đen + 1 lần màu xanh/xám tự vẽ bên dưới). Dùng placeholder rỗng
        // đúng SỐ LƯỢNG dòng cần thiết — giữ đúng rowHeight, không render nội dung nhìn thấy được.
        const raw = String(hookData.cell.raw ?? "");
        const { line1, line2 } = computeTrucCaLines(doc, raw, COLUMN_WIDTHS[TRUC_CA_COL_INDEX]);
        hookData.cell.text = Array(line1.length + line2.length).fill(" ");
      }
    },
    didDrawCell: (hookData) => {
      if (hookData.section !== "body" || hookData.row.index >= tongRowIndex) return;
      if (hookData.column.index !== TRUC_CA_COL_INDEX) return;
      drawTrucCaCell(doc, hookData.cell);
    },
  });

  return (doc as PdfWithTable).lastAutoTable?.finalY ?? y + 20;
}

export async function buildShiftReportPdf(
  data: ShiftReportData,
  approval?: ApprovalStamp | null,
  verifyToken?: string | null,
): Promise<jsPDF> {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  await ensurePdfFont(doc);

  const csrList = [...new Set(data.sections.flatMap((s) => s.rows.map((r) => r.loaiCsr)).filter(Boolean))].sort();
  let y = renderHeader(doc, { ngay: data.ngay, soChiThi: data.soChiThi, csrList, dayChuyen: data.dayChuyen });

  for (const section of data.sections) {
    y = renderCaSection(doc, y + 4, section, data.bocCodes);
  }

  // GĐ5 (2026-11-30): bảng tổng hợp theo mẫu cung_cap_dl/tp.png (Chế biến trong ngày / Lũy kế tháng / Lũy kế năm, tách
  // nguồn NT / TM, GC / TL chỉ khi có) thay khối "Tổng hợp" + "Lũy kế" cũ. Không tính được lũy kế ⇒ giữ bảng "Tổng hợp" cũ.
  const endY =
    data.cumulative && data.cumulative.length > 0 ? renderSummaryTable(doc, y, data) : renderLegacyGroupTable(doc, y, data);

  // Dấu "Đã duyệt" (chỉ khi dựng bản cứng ngày đã khóa đủ ca): góc phải cuối trang cuối, trên chân trang.
  if (approval) {
    const pageH = doc.internal.pageSize.getHeight();
    const stampY = pageH - 16;
    if (endY > stampY - 6) doc.addPage();
    doc.setPage(doc.getNumberOfPages());
    doc.setFont(PDF_FONT_NAME, "normal");
    // Dấu xác nhận BẢO CHỨNG (2026-12-06): F09 không ký số — dấu này là xác nhận nhập kho; bấm vào mở trang ngày.
    const box = drawApprovalStampPdf(doc, approval, PAGE_LEFT + CONTENT_WIDTH, stampY, "Phiếu được xác nhận nhập kho bởi");
    // Có mã xác thực ⇒ trang xác thực CÔNG KHAI (như /sign-verify); không có (bảng chưa có cột) ⇒ trang ngày.
    doc.link(box.x, box.y, box.w, box.h, { url: verifyToken ? buildSnapshotVerifyUrl(verifyToken) : buildProductDayUrl(data.ngay) });
  }

  renderFooter(doc);
  return doc;
}

// Bảng "Tổng hợp" cũ (theo CSR / bành / bọc / pallet) — chỉ dùng khi không tính được lũy kế.
function renderLegacyGroupTable(doc: jsPDF, startY: number, data: ShiftReportData): number {
  const y = ensurePageSpace(doc, startY, 20);
  doc.setFont(PDF_FONT_NAME, "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text("Tổng hợp", PAGE_LEFT, y + 6);

  const groupBody = data.byGroup.map((g) => [
    "",
    loaiCsrLabel(g.loaiCsr),
    String(g.soBanh),
    g.soKg.toLocaleString("vi-VN"),
    g.boc || "—",
    g.pallet || "—",
    "",
    "",
  ]);
  groupBody.push(["Tổng", "", String(data.tongBanh), data.tongKg.toLocaleString("vi-VN"), "", "", "", ""]);
  const tongRowIndex = groupBody.length - 1;

  autoTable(doc, {
    startY: y + 9,
    margin: { left: PAGE_LEFT, right: PAGE_LEFT },
    body: groupBody,
    theme: "grid",
    styles: bodyStyles,
    columnStyles,
    didParseCell: (hookData) => {
      if (hookData.section === "body" && hookData.row.index === tongRowIndex) {
        hookData.cell.styles.fontStyle = totalsRowStyle.fontStyle;
        hookData.cell.styles.fillColor = totalsRowStyle.fillColor;
      }
    },
  });

  return (doc as PdfWithTable).lastAutoTable?.finalY ?? y + 20;

}

// ── GĐ5: bảng tổng hợp theo mẫu cung_cap_dl/tp.png ───────────────────────────
// Nguồn số: data.cumulative (loadProductionCumulative — bọc LÚC SẢN XUẤT, cùng nguồn cột Nhập F12). "Chế biến" ⇒ NT;
// dòng Tồn ĐK được tick cộng vào NT của Lũy kế năm, đánh dấu "*". Ô trống khi cả nhóm kỳ đó không có số.
const SUM_NGUON_ORDER = ["NT", "TM", "GC", "TL"];
const fmtKgEn = (kg: number) => Math.round(kg).toLocaleString("en-US");

type SumAcc = {
  label: string;
  sortKey: string;
  day: Map<string, number>;
  month: Map<string, number>;
  year: Map<string, number>;
  opening: boolean;
};

function renderSummaryTable(doc: jsPDF, startY: number, data: ShiftReportData): number {
  const groups = new Map<string, SumAcc>();
  const used = new Set<string>();
  for (const r of data.cumulative || []) {
    const code = r.isOpening ? "NT" : nguonShortCode(r.nguon);
    const bocLabel = bocLabelOf(data.bocCodes, r.loaiCsr, r.boc);
    const k = `${r.loaiCsr}||${r.boc}||${r.loaiBanh}`;
    const g: SumAcc = groups.get(k) || {
      label: `${loaiCsrLabel(r.loaiCsr)} - ${bocLabel} - ${r.loaiBanh || "—"}kg`,
      sortKey: `${r.loaiCsr}||${bocLabel}||${String(r.loaiBanh).padStart(6, "0")}`,
      day: new Map(),
      month: new Map(),
      year: new Map(),
      opening: false,
    };
    const add = (m: Map<string, number>, v: number) => m.set(code, (m.get(code) || 0) + v);
    add(g.day, r.ngayKg);
    add(g.month, r.thangKg);
    add(g.year, r.namKg);
    if (r.isOpening && r.namKg) g.opening = true;
    for (const v of [r.ngayKg, r.thangKg, r.namKg]) if (v) used.add(code);
    groups.set(k, g);
  }
  const list = [...groups.values()]
    .filter((g) => [...g.day.values(), ...g.month.values(), ...g.year.values()].some((v) => v))
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey, "vi"));
  if (list.length === 0) return renderLegacyGroupTable(doc, startY, data);

  // Cột nguồn: NT, TM luôn có; GC / TL / nguồn lạ chỉ khi có số.
  const rank = (c: string) => (SUM_NGUON_ORDER.includes(c) ? SUM_NGUON_ORDER.indexOf(c) : SUM_NGUON_ORDER.length);
  const extra = [...used].filter((c) => c !== "NT" && c !== "TM").sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, "vi"));
  const cols = ["NT", "TM", ...extra];
  const per = cols.length + 1;

  const cellsOf = (m: Map<string, number>, star: boolean): string[] => {
    if (!cols.some((c) => m.get(c))) return Array(per).fill("");
    const total = cols.reduce((s, c) => s + (m.get(c) || 0), 0);
    return [...cols.map((c) => fmtKgEn(m.get(c) || 0) + (star && c === "NT" ? "*" : "")), fmtKgEn(total)];
  };
  const sumMaps = (pick: (g: SumAcc) => Map<string, number>) => {
    const out = new Map<string, number>();
    for (const g of list) for (const [c, v] of pick(g)) out.set(c, (out.get(c) || 0) + v);
    return out;
  };
  const body: string[][] = list.map((g) => [g.label, ...cellsOf(g.day, false), ...cellsOf(g.month, false), ...cellsOf(g.year, g.opening)]);
  body.push([
    "Tổng",
    ...cellsOf(sumMaps((g) => g.day), false),
    ...cellsOf(sumMaps((g) => g.month), false),
    ...cellsOf(sumMaps((g) => g.year), list.some((g) => g.opening)),
  ]);
  const tongRowIndex = body.length - 1;

  const labelW = 40;
  const numW = (CONTENT_WIDTH - labelW) / (per * 3);
  const colStyles: Record<number, { cellWidth: number; halign: "left" | "right" }> = { 0: { cellWidth: labelW, halign: "left" } };
  for (let i = 1; i <= per * 3; i++) colStyles[i] = { cellWidth: numW, halign: "right" };

  const y = ensurePageSpace(doc, startY, 24 + body.length * 6);
  autoTable(doc, {
    startY: y + 5,
    margin: { left: PAGE_LEFT, right: PAGE_LEFT },
    head: [
      [
        { content: "Loại thành phẩm", rowSpan: 2, styles: { halign: "left", valign: "middle" } },
        { content: "Chế biến trong ngày", colSpan: per, styles: { halign: "center" } },
        { content: "Lũy kế tháng", colSpan: per, styles: { halign: "center" } },
        { content: "Lũy kế năm", colSpan: per, styles: { halign: "center" } },
      ],
      [...cols, "Tổng", ...cols, "Tổng", ...cols, "Tổng"].map((c) => ({ content: c, styles: { halign: "right" as const } })),
    ],
    body,
    theme: "plain",
    styles: {
      font: PDF_FONT_NAME,
      fontSize: 7,
      cellPadding: { top: 1.3, bottom: 1.3, left: 1.2, right: 1.2 },
      textColor: [15, 23, 42],
      overflow: "linebreak",
    },
    headStyles: { font: PDF_FONT_NAME, fontStyle: "normal", fontSize: 7.4, textColor: [71, 85, 105], fillColor: [241, 245, 249] },
    columnStyles: colStyles,
    didParseCell: (hookData) => {
      if (hookData.section !== "body") return;
      if (hookData.row.index === tongRowIndex) hookData.cell.styles.fontStyle = "bold";
    },
    didDrawCell: (hookData) => {
      // Kẻ mảnh dưới mỗi dòng; dòng "Tổng" có vạch đậm phía trên (như mẫu).
      if (hookData.section !== "body") return;
      const { x, y: cy, width, height } = hookData.cell;
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.15);
      doc.line(x, cy + height, x + width, cy + height);
      if (hookData.row.index === tongRowIndex) {
        doc.setDrawColor(15, 23, 42);
        doc.setLineWidth(0.35);
        doc.line(x, cy, x + width, cy);
      }
    },
  });
  let endY = (doc as PdfWithTable).lastAutoTable?.finalY ?? y + 20;

  // Chân bảng: ghi chú (Thay bọc trong năm, Tồn ĐK *) bên trái, "Tính đến hết ngày" bên phải.
  doc.setFont(PDF_FONT_NAME, "normal");
  doc.setFontSize(6.9);
  const right = PAGE_LEFT + CONTENT_WIDTH;
  const until = `Tính đến hết ngày ${formatDateDisplay(data.ngay)}`;
  const noteW = CONTENT_WIDTH - doc.getTextWidth(until) - 6;
  const noteLines = (data.cumulativeNotes || []).flatMap((n) => doc.splitTextToSize(n.text, noteW) as string[]);
  endY = ensurePageSpace(doc, endY, 4 + Math.max(1, noteLines.length) * 3.2) + 3.6;
  doc.setTextColor(71, 85, 105);
  doc.text(until, right, endY, { align: "right" });
  noteLines.forEach((line, i) => doc.text(line, PAGE_LEFT, endY + i * 3.2));
  doc.setTextColor(15, 23, 42);
  return endY + Math.max(0, noteLines.length - 1) * 3.2;
}

export function buildShiftReportFileName(data: ShiftReportData): string {
  const day = data.ngay.replace(/-/g, "");
  const line = data.dayChuyen === "Mủ nước" ? "mu-nuoc-" : data.dayChuyen === "Mủ tạp" ? "mu-tap-" : "";
  return `phieu-bao-thanh-pham-${line}${safeName(day)}.pdf`;
}

// Mục 7 (2026-07-15): tách "xem trước" khỏi "chia sẻ/tải xuống" — trước đây bấm 1 nút là share/
// download thẳng, không có bước xem nội dung trước. Giờ luồng chuẩn là:
//   1. buildShiftReportPdf(data) — dựng PDF 1 lần duy nhất
//   2. openShiftReportPdfInNewTab(doc) — mở tab mới xem trước ngay (trình duyệt PDF viewer có sẵn)
//   3. Người dùng chủ động bấm "Chia sẻ" hoặc "Tải xuống" — dùng LẠI đúng doc đã dựng ở bước 1,
//      không dựng lại PDF lần nữa.
// Áp dụng đồng bộ cho cả confirm/page.tsx (Hub "Xem/Tạo lại phiếu" + "Kết thúc ca") lẫn nút "Xem
// phiếu PDF" mới ở header nhóm ngày trong product/page.tsx.

// Mở / tải / chia sẻ ảnh dùng chung — chuyển sang src/lib/pdf-share-image.ts (re-export giữ nơi gọi cũ).
export {
  type PdfSource,
  pdfSourceToBlob,
  openShiftReportPdfInNewTab,
  downloadShiftReportPdfDoc,
  shareShiftReportImage,
  shareReportImages,
} from "@/lib/pdf-share-image";
