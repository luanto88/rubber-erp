import jsPDF from "jspdf"
import autoTable from "jspdf-autotable"
import QRCode from "qrcode"
import JSZip from "jszip"
import type { FeatureCollection, Geometry, MultiPolygon, Polygon } from "geojson"
import { sanitizeOrderCodeForFile } from "@/lib/eudr-filename"
import { serializeEudrGeoJson, EUDR_EXPORT_BLOCK_ENABLED } from "@/lib/eudr-export-gate"
import type { PlotCleanEntry } from "@/lib/eudr-feature-collection"
import { banhToTan } from "@/lib/product-lot-config"
import { calcOrderTan, resolveAssignmentLoaiBanh, type LotSpecInfo } from "@/lib/export-order-specs"
import { normalizeLotCode } from "@/app/dashboard/product/shared"

const PDF_FONT_FILE = "NotoSans-Regular.ttf"
const PDF_FONT_NAME = "NotoSans"
const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://qlsxkpt.vercel.app"
const DDS_QR_SIZE_MM = 12
let fontBase64Promise: Promise<string> | null = null

type PdfWithTable = jsPDF & {
  lastAutoTable?: {
    finalY: number
  }
}

export type FactoryProfile = {
  id: string
  full_name_en: string
  address_en: string
  contact_person: string
  contact_email: string
  website: string
  country_en: string
}

export type LotDetail = {
  id: string
  ma_lo: string
  ngay_sx: string
  loai_banh: number
  kien_a: number
  kien_b: number
  kien_c: number
  kien_d: number
  ngan_id: string
}

type OrderForDDS = {
  ma_don: string
  ngay: string
  chung_loai: string
  tong_banh: number
  loai_banh: number
  loai_pallet: string
  so_thong_bao: string
  so_hoa_don: string
  so_hop_dong: string
  public_token?: string | null
  assignments: {
    lot_id: string
    ma_lo: string
    kien_a: number
    kien_b: number
    kien_c: number
    kien_d: number
    loai_banh?: number | null
  }[]
  customers?: {
    ten_kh_en: string
    dia_chi: string
    nguoi_lien_he: string
    email: string
    quoc_gia: string
  }
}

function fallbackText(value?: string | null): string {
  return value && value.trim() ? value : "-"
}

function normalizePdfText(value?: string | null): string {
  const text = fallbackText(value).normalize("NFC")
  const replacements: Record<string, string> = {
    "Rá»i": "Rời",
    "R Ý i": "Rời",
    "PE Ä‘áº¿ gá»—": "PE đế gỗ",
    "PE đế gá»—": "PE đế gỗ",
    "PE Ä‘áº¿ nhá»±a": "PE đế nhựa",
    "Pallet sáº¯t Ä‘áº¿ gá»—": "Pallet sắt đế gỗ",
    "Pallet sắt đế gá»—": "Pallet sắt đế gỗ",
    "Pallet sáº¯t má»ng": "Pallet sắt mỏng",
    "Pallet gá»—": "Pallet gỗ",
  }
  return replacements[text] || text
}

// Bảng dịch nhanh 1 vài giá trị "loai_pallet" hay gặp sang tiếng Anh cho DDS. Chỉ dịch giá
// trị đã xác nhận với người dùng ("Rời"); các giá trị khác giữ nguyên tiếng Việt như cũ vì
// chưa có yêu cầu dịch chính thức, tránh đoán sai thuật ngữ.
function palletTypeLabelEn(value?: string | null): string {
  const text = normalizePdfText(value)
  if (text === "Rời") return "Loose (No Pallet)"
  return text
}

function fmtDate(d?: string | null): string {
  if (!d) return "-"
  const dt = new Date(d)
  if (Number.isNaN(dt.getTime())) return d
  return `${String(dt.getDate()).padStart(2, "0")}/${String(dt.getMonth() + 1).padStart(2, "0")}/${dt.getFullYear()}`
}

async function loadPdfFontBase64() {
  if (!fontBase64Promise) {
    fontBase64Promise = fetch(`/fonts/${PDF_FONT_FILE}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`Không tải được font PDF: ${PDF_FONT_FILE}`)
        const buffer = await res.arrayBuffer()
        const bytes = new Uint8Array(buffer)
        let binary = ""
        const chunkSize = 0x8000
        for (let i = 0; i < bytes.length; i += chunkSize) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
        }
        return btoa(binary)
      })
      .catch((error) => {
        fontBase64Promise = null
        throw error
      })
  }

  return fontBase64Promise
}

async function ensurePdfFont(doc: jsPDF) {
  const base64 = await loadPdfFontBase64()
  doc.addFileToVFS(PDF_FONT_FILE, base64)
  doc.addFont(PDF_FONT_FILE, PDF_FONT_NAME, "normal")
  doc.addFont(PDF_FONT_FILE, PDF_FONT_NAME, "bold")
  doc.setFont(PDF_FONT_NAME, "normal")
}

function polygonCentroid(geometry: Geometry): { lat: number; lon: number } {
  try {
    let coords: number[][]
    if (geometry.type === "MultiPolygon") {
      coords = (geometry as MultiPolygon).coordinates[0][0]
    } else if (geometry.type === "Polygon") {
      coords = (geometry as Polygon).coordinates[0]
    } else {
      return { lat: 0, lon: 0 }
    }
    const lon = coords.reduce((sum: number, c: number[]) => sum + c[0], 0) / coords.length
    const lat = coords.reduce((sum: number, c: number[]) => sum + c[1], 0) / coords.length
    return { lat, lon }
  } catch {
    return { lat: 0, lon: 0 }
  }
}

function computeOrderCert(
  assignments: OrderForDDS["assignments"],
  lotCertMap: Record<string, string>,
): string {
  const values = assignments.map((a) => lotCertMap[a.lot_id]).filter(Boolean)
  if (!values.length) return "-"
  const freq: Record<string, number> = {}
  values.forEach((value) => {
    freq[value] = (freq[value] || 0) + 1
  })
  return Object.entries(freq).sort((a, b) => b[1] - a[1])[0][0]
}

// Khi đơn đã có public_token (mọi đơn mới đều có, xem migration 20260818): QR trỏ THẲNG
// tới trang công khai /eudr-order — không cần đăng nhập, không đi qua bất kỳ tài khoản
// nào, chỉ hiển thị đúng dữ liệu/file của MỘT đơn hàng này. Đây là điểm mấu chốt để chặn
// lỗ hổng "quét 1 QR bất kỳ là xem được toàn bộ đơn hàng của tài khoản" — vì trang này độc
// lập hoàn toàn với export_order_customer_grants/tài khoản đăng nhập.
//
// Khi KHÔNG có token (dữ liệu rất cũ, sinh trước migration) mới fallback về hành vi cũ:
// trang trung gian /dashboard/eudr/lookup tự xác định vai trò người quét (nhân viên vào
// thẳng /dashboard/eudr; khách hàng phải đăng nhập rồi vào Customer Portal).
function buildOrderLookupUrl(orderCode: string, token?: string | null) {
  if (token) {
    return `${APP_URL}/eudr-order?token=${encodeURIComponent(token)}`
  }
  return `${APP_URL}/dashboard/eudr/lookup?order=${encodeURIComponent(orderCode)}`
}

async function addOrderQr(doc: jsPDF, orderCode: string, token?: string | null) {
  const pageW = doc.internal.pageSize.getWidth()
  const x = pageW - 14 - DDS_QR_SIZE_MM
  const y = 12
  const qrDataUrl = await QRCode.toDataURL(buildOrderLookupUrl(orderCode, token), {
    width: 240,
    margin: 1,
  })
  doc.addImage(qrDataUrl, "PNG", x, y, DDS_QR_SIZE_MM, DDS_QR_SIZE_MM)
}

function buildDDSHeader(
  doc: jsPDF,
  title: string,
  order: OrderForDDS,
  factory: FactoryProfile,
  lotDetails?: LotDetail[],
): number {
  const cust = order.customers
  const pdf = doc as PdfWithTable
  const pageW = doc.internal.pageSize.getWidth()
  let y = 14

  doc.setFont(PDF_FONT_NAME, "bold")
  doc.setFontSize(13)
  doc.text("DUE DILIGENCE STATEMENT (DDS)", pageW / 2, y, { align: "center" })
  y += 6
  doc.setFontSize(10)
  doc.text(title, pageW / 2, y, { align: "center" })
  y += 8

  autoTable(doc, {
    startY: y,
    head: [["SELLER INFORMATION", "BUYER INFORMATION"]],
    body: [
      [normalizePdfText(factory.full_name_en), normalizePdfText(cust?.ten_kh_en)],
      [normalizePdfText(factory.address_en), normalizePdfText(cust?.dia_chi)],
      [`Contact: ${normalizePdfText(factory.contact_person)}`, `Contact: ${normalizePdfText(cust?.nguoi_lien_he)}`],
      [`Email: ${normalizePdfText(factory.contact_email)}`, `Email: ${normalizePdfText(cust?.email)}`],
      [`Website: ${normalizePdfText(factory.website)}`, `Country: ${normalizePdfText(cust?.quoc_gia)}`],
      [`Country: ${normalizePdfText(factory.country_en)}`, ""],
    ],
    theme: "grid",
    headStyles: { fillColor: [30, 80, 50], textColor: 255, fontStyle: "bold", fontSize: 8, font: PDF_FONT_NAME },
    bodyStyles: { fontSize: 7.5, cellPadding: 2, font: PDF_FONT_NAME },
    columnStyles: { 0: { cellWidth: (pageW - 28) / 2 }, 1: { cellWidth: (pageW - 28) / 2 } },
    margin: { left: 14, right: 14 },
  })
  y = (pdf.lastAutoTable?.finalY ?? y) + 4

  const lotById = new Map<string, LotSpecInfo>((lotDetails || []).map((l) => [l.id, l] as const))
  const lotByCode = new Map<string, LotSpecInfo>(
    (lotDetails || []).filter((l) => l.ma_lo).map((l) => [normalizeLotCode(l.ma_lo), l] as const),
  )
  const quantityTon = calcOrderTan(order, { lotById, canonicalLotByCode: lotByCode }).toFixed(3)
  autoTable(doc, {
    startY: y,
    head: [["Date", "Contract No.", "Invoice No.", "Delivery Notice", "Product", "Quantity (tons)"]],
    body: [[
      fmtDate(order.ngay),
      normalizePdfText(order.so_hop_dong),
      normalizePdfText(order.so_hoa_don),
      normalizePdfText(order.so_thong_bao),
      normalizePdfText(order.chung_loai),
      quantityTon,
    ]],
    theme: "grid",
    headStyles: { fillColor: [30, 80, 50], textColor: 255, fontStyle: "bold", fontSize: 8, font: PDF_FONT_NAME },
    bodyStyles: { fontSize: 8, cellPadding: 2, font: PDF_FONT_NAME },
    margin: { left: 14, right: 14 },
  })

  return (pdf.lastAutoTable?.finalY ?? y) + 6
}

export async function generateDDS1(
  order: OrderForDDS,
  geoData: FeatureCollection | null,
  factory: FactoryProfile,
  lotCertMap: Record<string, string>,
  lotDetails?: LotDetail[],
): Promise<Blob> {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" })
  await ensurePdfFont(doc)
  await addOrderQr(doc, order.ma_don, order.public_token)

  const startY = buildDDSHeader(doc, "RUBBER PLANTATION LOCATION DECLARATION", order, factory, lotDetails)
  const orderCert = normalizePdfText(computeOrderCert(order.assignments, lotCertMap))

  const rows = (geoData?.features || []).map((feature) => {
    const centroid = polygonCentroid(feature.geometry)
    const props = feature.properties || {}
    return [
      normalizePdfText(props.Ten || props.Ma_lo_2026 || props.Ma_lo),
      centroid.lat !== 0 ? centroid.lat.toFixed(6) : "-",
      centroid.lon !== 0 ? centroid.lon.toFixed(6) : "-",
      props.Dtich2026_ha ?? "-",
      props.Nam_trong ?? "-",
      normalizePdfText(props.Giong),
      orderCert,
    ]
  })

  autoTable(doc, {
    startY,
    head: [["Plot ID", "Latitude", "Longitude", "Area (ha)", "Year of Planting", "Clone / Variety", "Certification"]],
    body: rows.length ? rows : [["No plantation data found", "", "", "", "", "", ""]],
    theme: "striped",
    headStyles: { fillColor: [16, 100, 60], textColor: 255, fontStyle: "bold", fontSize: 8, font: PDF_FONT_NAME },
    bodyStyles: { fontSize: 7.5, cellPadding: 1.8, font: PDF_FONT_NAME },
    alternateRowStyles: { fillColor: [240, 255, 245] },
    margin: { left: 14, right: 14 },
  })

  const pdf = doc as PdfWithTable
  const finalY = (pdf.lastAutoTable?.finalY ?? startY) + 8
  const pageH = doc.internal.pageSize.getHeight()
  const pageW = doc.internal.pageSize.getWidth()
  if (finalY < pageH - 30) {
    doc.setFont(PDF_FONT_NAME, "normal")
    doc.setFontSize(8)
    doc.setTextColor(100)
    doc.text(
      `Total plots: ${rows.length}     Generated: ${fmtDate(new Date().toISOString())}     Order: ${order.ma_don}`,
      pageW / 2,
      finalY,
      { align: "center" },
    )
  }

  return new Blob([doc.output("arraybuffer")], { type: "application/pdf" })
}

export type EudrZipAttachment = {
  name: string
  url: string
}

// Tái xuất từ module nhẹ dùng chung (xem lib/eudr-filename.ts để biết lý do đầy đủ) — để
// các nơi đang import từ dds-generator.ts (order-client.tsx, eudr-order-public-client.tsx)
// không phải sửa lại đường import.
export { sanitizeOrderCodeForFile }

// Đặt tên file không trùng nhau trong 1 lần build ZIP — nếu 2 tệp đính kèm trùng tên,
// tự thêm hậu tố " (2)", " (3)"... thay vì để JSZip ghi 2 entry cùng tên (phần mềm giải
// nén xử lý entry trùng tên không nhất quán, dễ mất dữ liệu âm thầm). Cũng sanitize luôn
// "/" trong chính tên entry — bảo vệ luôn tệp đính kèm nếu tên file gốc lỡ có ký tự này.
export function getUniqueZipEntryName(name: string, usedNames: Set<string>): string {
  const trimmed = sanitizeOrderCodeForFile(name).trim() || "attachment"
  if (!usedNames.has(trimmed)) {
    usedNames.add(trimmed)
    return trimmed
  }

  const dotIndex = trimmed.lastIndexOf(".")
  const base = dotIndex > 0 ? trimmed.slice(0, dotIndex) : trimmed
  const ext = dotIndex > 0 ? trimmed.slice(dotIndex) : ""

  let index = 2
  let candidate = `${base} (${index})${ext}`
  while (usedNames.has(candidate)) {
    index += 1
    candidate = `${base} (${index})${ext}`
  }
  usedNames.add(candidate)
  return candidate
}

// Gói 2 file DDS + GeoJSON + tệp đính kèm vào 1 file ZIP DUY NHẤT — mọi file nằm thẳng ở
// gốc ZIP, KHÔNG bọc thêm thư mục con nào bên trong. Phần mềm giải nén (Explorer/macOS
// Archive Utility...) tự tạo đúng 1 thư mục theo tên file zip khi giải nén; nếu zip còn tự
// bọc thêm 1 thư mục con nữa bên trong (như bản cũ của EudrClient.tsx dùng zip.folder(...))
// thì người dùng phải mở lồng 2 cấp thư mục mới thấy file — đây chính là điều cần tránh.
// Dùng chung cho Customer Portal (order-client.tsx) và trang public /eudr-order
// (eudr-order-public-client.tsx) — 2 nơi trước đây có cùng 1 đoạn code lặp lại y hệt nhau.
export async function buildEudrOrderZipBlob(
  order: OrderForDDS,
  geoData: FeatureCollection | null,
  factory: FactoryProfile,
  lotDetails: LotDetail[],
  extractionDates: Record<string, string>,
  lotCertMap: Record<string, string>,
  files: EudrZipAttachment[],
  /** Nhật ký làm sạch/nở mảnh (GĐ 3) — truyền qua cổng serializeEudrGeoJson, chỉ để quan sát. */
  cleanLog?: PlotCleanEntry[],
): Promise<Blob> {
  const [dds1Blob, dds2Blob] = await Promise.all([
    generateDDS1(order, geoData, factory, lotCertMap, lotDetails),
    generateDDS2(order, lotDetails, extractionDates, factory),
  ])

  const zip = new JSZip()
  const usedNames = new Set<string>()
  zip.file(getUniqueZipEntryName(`${order.ma_don}_Plantation.pdf`, usedNames), dds1Blob)
  zip.file(getUniqueZipEntryName(`${order.ma_don}_Shipment.pdf`, usedNames), dds2Blob)
  if (geoData) {
    zip.file(
      getUniqueZipEntryName(`${order.ma_don}_supply_chain.geojson`, usedNames),
      serializeEudrGeoJson(geoData, { cleanLog, block: EUDR_EXPORT_BLOCK_ENABLED }).json,
    )
    // CSV đối chiếu số thứ tự, mã lô, nông trường, đội, diện tích, năm trồng (Phần D.3)
    const csvRows = [
      ["STT", "Ma_lo_2026", "Ten", "Nong_truong", "Doi_2026", "Dtich_ha", "Nam_trong"],
      ...geoData.features.map((f, i) => {
        const p = (f.properties || {}) as Record<string, unknown>
        return [
          i + 1,
          p.Ma_lo_2026 || p.Ma_lo || "",
          p.Ten || "",
          p.Nong_truong || "",
          p.Doi_2026 || "",
          p.Area ?? p.Dtich2026_ha ?? "",
          p.Nam_trong || "",
        ]
      }),
    ]
    const csvContent =
      "\uFEFF" +
      csvRows
        .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(","))
        .join("\r\n")
    zip.file(getUniqueZipEntryName(`${order.ma_don}_doi_chieu_lo.csv`, usedNames), csvContent)

    // Nhật ký làm sạch hình học (GĐ 4) — song ngữ Việt-Anh vì file đi kèm hồ sơ gửi khách nước
    // ngoài. Liệt kê TOÀN BỘ lô trong cleanLog, kể cả lô sạch — đúng triết lý "luôn ghi rõ,
    // không bỏ âm thầm" xuyên suốt dự án (không chỉ liệt kê lô có vấn đề).
    if (cleanLog && cleanLog.length > 0) {
      const cleanRows = [
        [
          "Ma_lo / Plot code",
          "So_manh_xuat / Feature count",
          "Dien_tich_manh_vun_bo_ha / Dropped area (ha)",
          "Cac_sua_loi / Fixes applied",
          "Mat_sach_hinh_hoc / Lost all geometry",
        ],
        ...cleanLog.map((e) => [
          e.plotCode,
          e.featureCount,
          e.droppedHa.toFixed(6),
          e.fixes.join(" | "),
          e.lostAllGeometry ? "CO / YES" : "",
        ]),
      ]
      const cleanCsv =
        "﻿" +
        cleanRows
          .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(","))
          .join("\r\n")
      zip.file(getUniqueZipEntryName(`${order.ma_don}_nhat_ky_lam_sach.csv`, usedNames), cleanCsv)
    }
  }

  for (const f of files) {
    try {
      const res = await fetch(f.url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      zip.file(getUniqueZipEntryName(f.name, usedNames), blob)
    } catch {
      // bỏ qua tệp đính kèm lỗi, tiếp tục với các tệp còn lại
    }
  }

  return zip.generateAsync({ type: "blob" })
}

export async function generateDDS2(
  order: OrderForDDS,
  lotDetails: LotDetail[],
  extractionDates: Record<string, string>,
  factory: FactoryProfile,
): Promise<Blob> {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" })
  await ensurePdfFont(doc)
  await addOrderQr(doc, order.ma_don, order.public_token)

  const startY = buildDDSHeader(doc, "SHIPMENT LOT DECLARATION", order, factory, lotDetails)

  const lotById = new Map<string, LotSpecInfo>(lotDetails.map((l) => [l.id, l] as const))
  const lotByCode = new Map<string, LotSpecInfo>(
    lotDetails.filter((l) => l.ma_lo).map((l) => [normalizeLotCode(l.ma_lo), l] as const),
  )

  const rows = order.assignments.map((assignment, index) => {
    const lot =
      lotDetails.find((item) => item.id === assignment.lot_id) ||
      lotDetails.find((item) => item.ma_lo && normalizeLotCode(item.ma_lo) === normalizeLotCode(assignment.ma_lo))
    const banh = assignment.kien_a + assignment.kien_b + assignment.kien_c + assignment.kien_d
    const loaiBanh = resolveAssignmentLoaiBanh(assignment, {
      lotById,
      canonicalLotByCode: lotByCode,
      fallbackLoaiBanh: order.loai_banh,
    })
    const weightTon = banhToTan(banh, loaiBanh).toFixed(4)

    return [
      String(index + 1),
      normalizePdfText(assignment.ma_lo),
      weightTon,
      palletTypeLabelEn(order.loai_pallet),
      fmtDate(extractionDates[assignment.lot_id]),
      fmtDate(lot?.ngay_sx),
      normalizePdfText(factory.full_name_en),
    ]
  })

  autoTable(doc, {
    startY,
    head: [["No.", "Lot Number", "Weight (tons)", "Pallet", "Extraction Date", "Production Date", "Factory Name"]],
    body: rows.length ? rows : [["No lot data", "", "", "", "", "", ""]],
    theme: "striped",
    headStyles: { fillColor: [16, 100, 60], textColor: 255, fontStyle: "bold", fontSize: 8, font: PDF_FONT_NAME },
    bodyStyles: { fontSize: 8, cellPadding: 2, font: PDF_FONT_NAME },
    alternateRowStyles: { fillColor: [240, 255, 245] },
    columnStyles: { 0: { cellWidth: 10 }, 1: { cellWidth: 28 }, 2: { cellWidth: 26 } },
    margin: { left: 14, right: 14 },
  })

  const pdf = doc as PdfWithTable
  const finalY = (pdf.lastAutoTable?.finalY ?? startY) + 8
  const pageW = doc.internal.pageSize.getWidth()
  const pageH = doc.internal.pageSize.getHeight()
  const showPalletNote = order.loai_pallet === "Rời"
  if (finalY < pageH - (showPalletNote ? 36 : 30)) {
    let noteY = finalY
    if (showPalletNote) {
      doc.setFont(PDF_FONT_NAME, "normal")
      doc.setFontSize(7)
      doc.setTextColor(100)
      doc.text(
        "* Loose (No Pallet): rubber bales (35kg rectangular blocks) loaded onto the truck individually, without being stacked on pallets.",
        pageW / 2,
        noteY,
        { align: "center", maxWidth: pageW - 28 },
      )
      noteY += 5
    }
    doc.setFont(PDF_FONT_NAME, "normal")
    doc.setFontSize(8)
    doc.setTextColor(100)
    doc.text(
      `Total lots: ${rows.length}     Generated: ${fmtDate(new Date().toISOString())}     Order: ${order.ma_don}`,
      pageW / 2,
      noteY,
      { align: "center" },
    )
  }

  return new Blob([doc.output("arraybuffer")], { type: "application/pdf" })
}
