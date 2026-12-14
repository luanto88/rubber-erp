// Phiếu Hồ hỗn hợp Mủ nước — A4 dọc, QR góc phải trên trỏ trang chi tiết hồ.
import jsPDF from "jspdf"
import autoTable from "jspdf-autotable"
import { PDF_FONT_NAME, addQrImage, ensurePdfFont, safeName } from "@/lib/pdf-qr-shared"
import { nguonGocLabel, type LatexTankRow } from "@/lib/latex/tanks-client"
import { isCvGrade, stirMinutes } from "@/lib/latex/schedule"

const pad = (n: number) => String(n).padStart(2, "0")
const fmtDate = (iso: string | null | undefined) => {
  const v = String(iso || "").slice(0, 10)
  if (!v) return ""
  const [y, m, d] = v.split("-")
  return `${d}/${m}/${y}`
}
const fmtTime = (iso: string | null | undefined, withDate = false) => {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return `${pad(d.getHours())}:${pad(d.getMinutes())}${withDate ? ` ${pad(d.getDate())}/${pad(d.getMonth() + 1)}` : ""}`
}
const fmtNum = (v: number | null | undefined, digits = 1) =>
  v == null || !Number.isFinite(Number(v)) ? "" : Number(v).toLocaleString("vi-VN", { maximumFractionDigits: digits })
const fmtFixed2 = (v: number | null | undefined) =>
  v == null || !Number.isFinite(Number(v))
    ? ""
    : Number(v).toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export type LatexTankPdfInput = {
  row: LatexTankRow
  factoryName: string
  qrUrl: string
  /** DRC QLCL theo trip_ref (nếu có) */
  drcQlclByRef?: Record<string, number | null>
}

export function latexTankPdfFileName(row: LatexTankRow) {
  const t = row.tank
  return `Phieu-ho-${safeName(`${t?.ma_ho || row.ngan.ten_ngan}-${fmtDate(t?.ngay_danh_dong || row.ngan.ngay_bd)}`)}.pdf`
}

async function buildDoc({ row, factoryName, qrUrl, drcQlclByRef = {} }: LatexTankPdfInput) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" })
  await ensurePdfFont(doc)
  doc.setFont(PDF_FONT_NAME, "normal")
  const t = row.tank
  const W = 210
  const M = 12

  doc.setFontSize(10)
  doc.text(factoryName.toUpperCase(), M, 14)
  doc.setFontSize(15)
  doc.text("PHIẾU HỒ HỖN HỢP MỦ NƯỚC", M, 23)
  doc.setFontSize(11)
  doc.text(`${t?.ma_ho || row.ngan.ten_ngan} · Ngày đánh đông ${fmtDate(t?.ngay_danh_dong || row.ngan.ngay_bd)}`, M, 30)
  await addQrImage(doc, qrUrl, W - M - 22, 8, 22)

  const tongTuoi = row.trucks.reduce((s, x) => s + Number(x.khoi_luong_kg || 0), 0)
  const quyKho = row.trucks.reduce((s, x) => s + (Number(x.khoi_luong_kg || 0) * Number(x.drc_nha_may_pct || 0)) / 100, 0)
  const cv = isCvGrade(t?.csr_du_kien)
  const stir = stirMinutes(t?.the_tich_lit)
  const info: [string, string][] = [
    ["Chủng loại dự kiến", t?.csr_du_kien || ""],
    ["DRC hồ (%)", t?.tsc_ho_g != null ? `${fmtFixed2(t?.drc_ho_pct)} (TSC ${fmtFixed2(t.tsc_ho_g)} g)` : fmtFixed2(t?.drc_ho_pct)],
    ["C% acid formic", fmtNum(t?.c_formic_pct, 3)],
    ["Nguồn gốc", nguonGocLabel(t?.nguon_goc)],
    ["Trạng thái", row.ngan.trang_thai],
    ["Thể tích hồ (lít)", fmtNum(t?.the_tich_lit, 0)],
    ["Tổng KL tươi (kg)", fmtNum(tongTuoi)],
    ["DRC bình quân (%)", tongTuoi > 0 ? fmtFixed2((quyKho / tongTuoi) * 100) : ""],
    ["Quy khô Nhà máy (kg)", fmtNum(quyKho)],
    ["pH đầu", fmtFixed2(t?.ph_dau)],
    [cv ? "Thời gian khuấy (phút)" : "Thời gian lắng (phút)", fmtNum(stir)],
    ["Chế độ sấy", [t?.nhiet_do_dau_1 != null ? `${t.nhiet_do_dau_1}°` : "", t?.nhiet_do_dau_2 != null ? `${t.nhiet_do_dau_2}°` : "", t?.thoi_gian_say != null ? `${t.thoi_gian_say} ph` : ""].filter(Boolean).join(" – ")],
  ]
  if (cv) {
    info.push(["pH có HAS", fmtFixed2(t?.ph_co_has)], ["Mooney test nhanh", fmtNum(t?.mooney_test_nhanh, 1)])
  }
  const half = Math.ceil(info.length / 2)
  const infoRows = Array.from({ length: half }, (_, i) => [info[i][0], info[i][1], info[i + half]?.[0] || "", info[i + half]?.[1] || ""])

  const common = { styles: { font: PDF_FONT_NAME, fontSize: 8.5, cellPadding: 1.6 }, headStyles: { fillColor: [47, 93, 82] as [number, number, number], textColor: 255 }, margin: { left: M, right: M } }
  autoTable(doc, { ...common, startY: 36, body: infoRows, theme: "grid", columnStyles: { 0: { fontStyle: "normal", textColor: [90, 90, 90] }, 2: { textColor: [90, 90, 90] } } })

  let y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6
  doc.setFontSize(10)
  doc.text("Xe mủ", M, y)
  autoTable(doc, {
    ...common,
    startY: y + 2,
    head: [["#", "Xe · chuyến", "Nguồn gốc", "KL tươi (kg)", "TSC (g)", "DRC NM (%)", "QK NM (kg)", "DRC QLCL (%)"]],
    body: row.trucks.map((x, i) => [
      String(i + 1), `${x.so_xe || ""} · c${x.chuyen ?? ""}`, nguonGocLabel(x.nguon_goc), fmtNum(x.khoi_luong_kg),
      fmtFixed2(x.tsc_nm_g), fmtFixed2(x.drc_nha_may_pct), fmtNum((Number(x.khoi_luong_kg || 0) * Number(x.drc_nha_may_pct || 0)) / 100), fmtFixed2(drcQlclByRef[x.trip_ref]),
    ]),
    columnStyles: { 3: { halign: "right" }, 4: { halign: "right" }, 5: { halign: "right" }, 6: { halign: "right" }, 7: { halign: "right" } },
  })

  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6
  doc.text(`Rót & mương · ${fmtTime(t?.gio_bat_dau_rot, true)} → ${fmtTime(t?.gio_ket_thuc_rot, true)} · ${t?.so_muong || 0} mương`, M, y)
  autoTable(doc, {
    ...common,
    startY: y + 2,
    head: [["Mương", "Số mương", "Giờ đánh đông", "Rót (ph)", "KL ước tính (kg)", "Cán dự kiến", "Cán thực tế", "pH đđ", "Ghi chú"]],
    body: row.troughs.map((m) => [
      m.so_muong, m.ma_muong || "", m.la_bot ? "" : fmtTime(m.gio_danh_dong), fmtNum(m.thoi_luong_rot_phut), fmtNum(m.kl_uoc_tinh_kg),
      m.la_bot ? "" : fmtTime(m.gio_can_du_kien, true), fmtTime(m.gio_can_thuc_te, true), fmtFixed2(m.ph_danh_dong), m.ghi_chu || "",
    ]),
    columnStyles: { 3: { halign: "right" }, 4: { halign: "right" } },
  })

  if (t?.ghi_chu) {
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6
    doc.setFontSize(9)
    doc.text(`Ghi chú: ${t.ghi_chu}`, M, y, { maxWidth: W - 2 * M })
  }
  return doc
}

export async function buildLatexTankPdfBytes(input: LatexTankPdfInput): Promise<Uint8Array> {
  const doc = await buildDoc(input)
  return new Uint8Array(doc.output("arraybuffer"))
}

export async function downloadLatexTankPdf(input: LatexTankPdfInput) {
  const doc = await buildDoc(input)
  doc.save(latexTankPdfFileName(input.row))
}
