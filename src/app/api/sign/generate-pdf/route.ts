import { NextRequest, NextResponse } from "next/server"
import { squareRect } from "@/lib/signing/template-layout"
import { QR_DEFAULT_PT, QR_MIN_PT } from "@/lib/signing/qr-layout"
import { createClient } from "@supabase/supabase-js"
import { PDFDocument, PDFFont, PDFPage, rgb } from "pdf-lib"
import { jwtVerify } from "jose"
import QRCode from "qrcode"
import fontkit from "@pdf-lib/fontkit"
import fs from "fs"
import path from "path"
import { randomUUID } from "crypto"
import { computeIntegrityHash } from "@/lib/signing/hash"
import { getSignatureImage } from "@/lib/signing/signature-image"
import { loadSignerNameFont, computeNameSlot, ISO_SIGNER_NAME_STYLE } from "@/lib/signing/stamp-pdf"
import { authorizeIsoSignRequest } from "@/app/api/sign/_lib/iso-sign-auth"
import { hasPadesRootCa } from "@/lib/signing/pades"
import { sealPdfWithVerifyLink, sealPdfWithVerifyLinks, type VerifyLinkGroup, type VerifyLinkTarget } from "@/lib/signing/verify-link"

// Polyfill DOMMatrix for pdfjs-dist v5 on Node.js (Vercel Node runtime lacks this Web API)
if (typeof globalThis.DOMMatrix === "undefined") {
  class DOMMatrixPolyfill {
    a = 1; b = 0; c = 0; d = 1; e = 0; f = 0
    m11 = 1; m12 = 0; m21 = 0; m22 = 1; m41 = 0; m42 = 0
    is2D = true; isIdentity = true
    constructor(init?: number[]) {
      if (Array.isArray(init) && init.length >= 6) {
        [this.a, this.b, this.c, this.d, this.e, this.f] = init
        this.m11 = init[0]; this.m12 = init[1]; this.m21 = init[2]
        this.m22 = init[3]; this.m41 = init[4]; this.m42 = init[5]
      }
    }
    multiply(o: DOMMatrixPolyfill) {
      return new DOMMatrixPolyfill([
        this.a * o.a + this.c * o.b, this.b * o.a + this.d * o.b,
        this.a * o.c + this.c * o.d, this.b * o.c + this.d * o.d,
        this.a * o.e + this.c * o.f + this.e, this.b * o.e + this.d * o.f + this.f,
      ])
    }
    inverse() {
      const det = this.a * this.d - this.b * this.c
      if (!det) return new DOMMatrixPolyfill()
      return new DOMMatrixPolyfill([
        this.d / det, -this.b / det, -this.c / det, this.a / det,
        (this.c * this.f - this.d * this.e) / det,
        (this.b * this.e - this.a * this.f) / det,
      ])
    }
    transformPoint(p: { x: number; y: number }) {
      return { x: this.a * p.x + this.c * p.y + this.e, y: this.b * p.x + this.d * p.y + this.f }
    }
    static fromMatrix(o: DOMMatrixPolyfill) {
      return new DOMMatrixPolyfill([o.a, o.b, o.c, o.d, o.e, o.f])
    }
  }
  ;(globalThis as Record<string, unknown>).DOMMatrix = DOMMatrixPolyfill
  ;(globalThis as Record<string, unknown>).DOMMatrixReadOnly = DOMMatrixPolyfill
}

// Preload pdf.worker vào globalThis để Vercel nft trace file vào Lambda bundle.
// pdfjs v5 PDFWorker._setupFakeWorkerGlobal kiểm tra globalThis.pdfjsWorker?.WorkerMessageHandler
// TRƯỚC khi gọi dynamic import — nếu đã có thì bỏ qua dynamic import hoàn toàn.
let pdfjsWorkerPreloadPromise: Promise<unknown> | null = null

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
)

const JWT_SECRET = new TextEncoder().encode(
  process.env.SIGN_JWT_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY!,
)

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://qlsxkpt.vercel.app"

type ExtraSignPlacement = {
  page: number
  x: number
  y: number
  width: number
  height: number
  showSignature?: boolean
  showSignerName?: boolean
  nameX?: number
  nameY?: number
  nameWidth?: number
  nameHeight?: number
  showChucVu?: boolean
  chucVuText?: string
  chucVuKey?: "chinh_quyen" | "kiem_nhiem" | string | null
  chucVuX?: number
  chucVuY?: number
  chucVuWidth?: number
  chucVuHeight?: number
}

type SignPlacement = ExtraSignPlacement & {
  qrPage?: number
  qrAllPages?: boolean
  qrX?: number
  qrY?: number
  qrWidth?: number
  qrHeight?: number
  extraPlacements?: ExtraSignPlacement[]
  // Hộp tiền tố ký thay (KT./TM./TL./TUQ.) — chỉ áp dụng cho bước Phê duyệt, chỉ vẽ
  // trên PDF (tách biệt khỏi tên người ký). Giá trị chữ thật (KT/TM/TL/TUQ) đọc từ
  // cột iso_documents.phe_duyet_sign_as, không lưu trong placement này.
  showPrefix?: boolean
  prefixX?: number
  prefixY?: number
  prefixWidth?: number
  prefixHeight?: number
}

type SignFileKind = "main" | "change_request" | "review_request"
type WorkflowAction = "gui_xem_xet" | "gui_phe_duyet" | "phe_duyet" | "tra_ve" | "khong_xem_xet" | "tu_choi_phe_duyet" | "gui_lai_phe_duyet" | "tra_ve_nhap"

type MetaMismatch = { found: string; expected: string }

type MetaFillResult = {
  filled: string[]
  notFound: string[]
  mismatched: MetaMismatch[]
  footerFilledPages: number[]
  error?: string
}

type PdfTextItem = {
  str: string
  transform: number[]
  width: number
  height: number
}

type SignerProfile = {
  id: string
  full_name: string | null
  username: string | null
}

const TRANG_THAI_LABEL_SERVER: Record<string, string> = {
  draft: "Nh\u00e1p",
  cho_xem_xet: "Ch\u1edd xem x\u00e9t",
  cho_phe_duyet: "Ch\u1edd ph\u00ea duy\u1ec7t",
  co_hieu_luc: "C\u00f3 hi\u1ec7u l\u1ef1c",
  het_hieu_luc: "H\u1ebft hi\u1ec7u l\u1ef1c",
  tra_ve: "Tr\u1ea3 v\u1ec1",
  bi_tu_choi_phe_duyet: "Ph\u00ea duy\u1ec7t t\u1eeb ch\u1ed1i",
}

const HEADER_VALUE_PLACEHOLDER_RE = /^[_\-\.\s/|:]*$/
const FOOTER_LABEL = "Footer mẫu"
// 4 nhãn footer — dùng để phân loại 1 dòng trong vùng footer theo đúng tinh thần của header
// (hasRealHeaderValue): còn nguyên văn nhãn placeholder nào thì đó là chỗ cần điền; không còn
// nhãn nào (đã là nội dung khác, bất kể nội dung gì) thì coi là đã điền, giữ nguyên vĩnh viễn.
const FOOTER_TAG_MA_TAI_LIEU_RE = /ma\s*(tai\s*lieu|ho\s*so)/i
const FOOTER_TAG_LAN_RE = /lan\s*(ban\s*hanh|sua\s*doi|soat\s*xet)/i
const FOOTER_TAG_NGAY_HIEU_LUC_RE = /ngay\s*hieu\s*luc/i
const FOOTER_TAG_TINH_TRANG_RE = /tinh\s*trang|trang\s*thai/i
const HEADER_FOOTER_FONT_SIZE = 11

function isLikelyFooterMismatchText(searchText: string): boolean {
  const hasDocumentCodeLabel = /ma\s*(tai\s*lieu|ho\s*so|hieu)\b/i.test(searchText)
  const hasFooterContext = /(lan\s*(ban\s*hanh|sua\s*doi|soat\s*xet)|ngay\s*(hieu\s*luc|ban\s*hanh|ap\s*dung)|tinh\s*trang|trang\s*thai|phien\s*ban)/i.test(searchText)
  const hasWrongFooterLabel = /(ma\s*ho\s*so|ma\s*hieu|phien\s*ban|ngay\s*ban\s*hanh|ngay\s*ap\s*dung|trang\s*thai)/i.test(searchText)
  return hasDocumentCodeLabel && hasFooterContext && hasWrongFooterLabel
}

function safeDecodeUri(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function cloneArrayBuffer(buf: ArrayBuffer): ArrayBuffer {
  return buf.slice(0)
}

function isValidStorageKey(value: string): boolean {
  return /^[\x20-\x7E]+$/.test(value) && !/[\\?#]/.test(value)
}

function getStoragePathCandidatesFromUrl(fileUrl: string | null, bucket: string): string[] {
  if (!fileUrl) return []

  const candidates: string[] = []
  const pushCandidate = (value: string | null) => {
    if (!value) return
    const trimmed = value.replace(/^\/+/, "").trim()
    if (!trimmed) return
    if (!isValidStorageKey(trimmed)) return
    if (!candidates.includes(trimmed)) candidates.push(trimmed)
  }

  const cleanUrl = fileUrl.split("?")[0]

  try {
    const parsed = new URL(cleanUrl)
    const pathname = parsed.pathname
    const marker = "/storage/v1/object/"
    const markerIndex = pathname.indexOf(marker)
    if (markerIndex >= 0) {
      const afterObject = pathname.slice(markerIndex + marker.length)
      const parts = afterObject.split("/").filter(Boolean)
      if (parts.length >= 3 && ["public", "sign", "authenticated"].includes(parts[0]) && parts[1] === bucket) {
        const rel = parts.slice(2).join("/")
        pushCandidate(rel)
        pushCandidate(safeDecodeUri(rel))
      }
      if (parts.length >= 2 && parts[0] === bucket) {
        const rel = parts.slice(1).join("/")
        pushCandidate(rel)
        pushCandidate(safeDecodeUri(rel))
      }
    }
  } catch {
    // ignore URL parse errors and fallback below
  }

  const marker = `/storage/v1/object/public/${bucket}/`
  const markerIndex = cleanUrl.indexOf(marker)
  if (markerIndex >= 0) {
    const rel = cleanUrl.slice(markerIndex + marker.length)
    pushCandidate(rel)
    pushCandidate(safeDecodeUri(rel))
  }

  const bucketMarker = `/${bucket}/`
  const bucketIndex = cleanUrl.indexOf(bucketMarker)
  if (bucketIndex >= 0) {
    const rel = cleanUrl.slice(bucketIndex + bucketMarker.length)
    pushCandidate(rel)
    pushCandidate(safeDecodeUri(rel))
  }

  if (!/^https?:\/\//i.test(cleanUrl)) {
    pushCandidate(cleanUrl)
    pushCandidate(safeDecodeUri(cleanUrl))
  }

  return candidates
}

function getStoragePathFromUrl(fileUrl: string | null, bucket: string): string | null {
  const candidates = getStoragePathCandidatesFromUrl(fileUrl, bucket)
  return candidates[0] ?? null
}

function isSkippedLabel(skipLabels: string[], label: string): boolean {
  if (skipLabels.includes(label)) return true
  const normalizedLabel = normalizeTagText(label)
  const normalizedSkips = skipLabels.map((x) => normalizeTagText(x))
  if (normalizedSkips.includes(normalizedLabel)) return true

  const revisionAliases = new Set([
    normalizeTagText("Lần ban hành"),
    normalizeTagText("Lần sửa đổi"),
    normalizeTagText("Lần soát xét"),
    normalizeTagText("Lần ban hành / Lần sửa đổi"),
  ])
  if (revisionAliases.has(normalizedLabel)) {
    return normalizedSkips.some((x) => revisionAliases.has(x))
  }
  return false
}

function isConDoc(loaiTaiLieu: string | null, phanLoaiTl: string | null): boolean {
  if (loaiTaiLieu === "F") return true
  if ((loaiTaiLieu === "PL" || loaiTaiLieu === "HD") && phanLoaiTl === "con") return true
  return false
}

/** Chuẩn hoá QR vuông tối thiểu 8 mm (QR_MIN_PT), không áp trần cứng 25 mm (2026-12-09). */
function normalizeQrSquareMin<T extends { x: number; y: number; width: number; height: number }>(r: T): T {
  const sq = squareRect(r)
  if (sq.width >= QR_MIN_PT) return sq
  const side = QR_MIN_PT
  return { ...sq, x: Math.max(0, sq.x - (side - sq.width) / 2), y: Math.max(0, sq.y - (side - sq.height) / 2), width: side, height: side }
}

/**
 * Hồ sơ con (biểu mẫu / phụ lục thuộc 1 tài liệu cha). Footer "Mã (lần BH-ngày hiệu lực) Trạng
 * thái" CHỈ áp dụng cho hồ sơ con (2026-12-06) — tài liệu cha không vẽ dòng này nữa. Xét thêm
 * `parent_doc_id` / `phan_loai_tl` vì phụ lục PL/HD có thể thiếu cờ `phan_loai_tl='con'`.
 */
function isChildIsoDoc(doc: Record<string, unknown>): boolean {
  if (doc.parent_doc_id) return true
  if (doc.phan_loai_tl === "con") return true
  return isConDoc((doc.loai_tai_lieu as string | null) ?? null, (doc.phan_loai_tl as string | null) ?? null)
}

async function getProfile(userId: string | null): Promise<SignerProfile | null> {
  if (!userId) return null
  const { data } = await supabaseAdmin
    .from("profiles")
    .select("id, full_name, username")
    .eq("id", userId)
    .single()
  return (data as SignerProfile | null) ?? null
}

function toTitleCase(str: string): string {
  if (!str) return ""
  return str
    .toLowerCase()
    .replace(/(?:^|\s)\S/g, (char) => char.toUpperCase())
}

async function getStaffChucVu(
  factoryId: string,
  userId: string | null,
  chucVuKey?: string | null,
): Promise<string> {
  if (!userId) return ""
  try {
    const { data } = await supabaseAdmin
      .from("maintenance_staff")
      .select("chuc_vu, chuc_vu_chinh_quyen, chuc_vu_kim_nhiem")
      .eq("factory_id", factoryId)
      .eq("profile_id", userId)
      .eq("active", true)
      .maybeSingle()
    if (chucVuKey === "kiem_nhiem") {
      return data?.chuc_vu_kim_nhiem || data?.chuc_vu_chinh_quyen || data?.chuc_vu || ""
    }
    return data?.chuc_vu_chinh_quyen || data?.chuc_vu || data?.chuc_vu_kim_nhiem || ""
  } catch {
    return ""
  }
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (isNaN(date.getTime())) return iso
  return `${String(date.getDate()).padStart(2, "0")}/${String(date.getMonth() + 1).padStart(2, "0")}/${date.getFullYear()}`
}

function loadViFont(): Buffer | null {
  // 2026-12-15: bản rút gọn NotoSans-VN.ttf (~170 KB, đủ chữ Việt) thay bản gốc ~1 MB — pdf-lib nhúng nguyên file.
  try {
    return fs.readFileSync(path.join(process.cwd(), "public/fonts/NotoSans-VN.ttf"))
  } catch {
    try {
      return fs.readFileSync(path.join(process.cwd(), "public/fonts/NotoSans-Regular.ttf"))
    } catch {
      return null
    }
  }
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim()
}

function normalizeTagText(value: string): string {
  return normalizeText(value)
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
}

function textOfLine(line: PdfTextItem[]): string {
  return normalizeText(line.map((item) => item.str).join(" "))
}

function getLineBounds(line: PdfTextItem[]) {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY

  for (const item of line) {
    const x = item.transform[4]
    const y = item.transform[5]
    const width = item.width ?? 0
    const height = item.height ?? 10
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x + width)
    maxY = Math.max(maxY, y + height)
  }

  return { minX, minY, maxX, maxY }
}

function hasRealHeaderValue(value: string): boolean {
  const normalized = normalizeText(value)
  if (!normalized) return false
  return !HEADER_VALUE_PLACEHOLDER_RE.test(normalized)
}

function extractHeaderValueFromAnchorText(anchorText: string, expected: string): string {
  const text = normalizeText(anchorText)
  const colonIndex = text.indexOf(":")
  if (colonIndex >= 0) return normalizeText(text.slice(colonIndex + 1))

  const normalizedAnchor = normalizeTagText(anchorText)
  const labelCandidatesByExpected: Record<string, string[]> = {
    "Mã tài liệu": ["ma tai lieu"],
    "Ngày hiệu lực": ["ngay hieu luc"],
    "Lần ban hành / Lần sửa đổi": ["lan ban hanh / lan sua doi", "lan ban hanh", "lan sua doi", "lan soat xet"],
    "Tình trạng": ["tinh trang"],
    QR: ["qr"],
  }
  const labelCandidates = labelCandidatesByExpected[expected] ?? [normalizeTagText(expected)]
  for (const label of labelCandidates) {
    if (normalizedAnchor === label) return ""
    if (normalizedAnchor.startsWith(`${label} `)) return normalizeText(normalizedAnchor.slice(label.length))
  }
  return ""
}

function inferRevisionLabel(doc: Record<string, unknown>): string {
  return doc.chon_quy_trinh === "Soát xét" ? "Lần sửa đổi" : "Lần ban hành"
}

function buildFooterValue(maTl: string, lsStr: string, dateStr: string, statusText: string): string {
  const datePart = dateStr || "Ngày hiệu lực"
  return `${maTl} (${lsStr}-${datePart}) ${statusText}`.trim()
}

function normalizeRevisionText(value: unknown): string {
  const text = String(value ?? "").trim()
  return text || "00"
}

function getTargetStatusText(action: WorkflowAction | undefined, currentStatus: string, capTl?: string): string {
  if (action === "gui_xem_xet") return capTl === "Cấp 2" ? "Chờ phê duyệt" : "Chờ xem xét"
  if (action === "gui_phe_duyet" || action === "gui_lai_phe_duyet") return "Chờ phê duyệt"
  if (action === "phe_duyet") return "Có hiệu lực"
  if (action === "tra_ve" || action === "khong_xem_xet" || action === "tra_ve_nhap") return "Trả về"
  if (action === "tu_choi_phe_duyet") return "Phê duyệt từ chối"
  return TRANG_THAI_LABEL_SERVER[currentStatus] || "Chờ phê duyệt"
}

function drawFooterOnAllPages(pdfDoc: PDFDocument, font: PDFFont, footerText: string, skipPageIndices?: Set<number>) {
  const pages = pdfDoc.getPages()
  for (let i = 0; i < pages.length; i++) {
    // Bỏ qua trang đã được fillMetadataPlaceholders vẽ footer ở vị trí gốc
    if (skipPageIndices?.has(i)) continue
    const page = pages[i]
    const fontSize = HEADER_FOOTER_FONT_SIZE
    const marginX = 30
    const y = 28
    const maxWidth = page.getWidth() - marginX * 2
    let size = fontSize
    while (size > 8 && font.widthOfTextAtSize(footerText, size) > maxWidth) size -= 0.5
    const textWidth = font.widthOfTextAtSize(footerText, size)
    // Full-width strip to cover any existing footer text at any y position (height=90 covers bottom ~10% of A4)
    page.drawRectangle({ x: 0, y: 0, width: page.getWidth(), height: 90, color: rgb(1, 1, 1) })
    page.drawText(footerText, {
      x: marginX + Math.max((maxWidth - textWidth) / 2, 0),
      y,
      size,
      font,
      color: rgb(0, 0, 0),
    })
  }
}

function sanitizeOutputName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 140) || "ISO"
}

function extractDateFromText(value: string): string | null {
  const match = value.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/)
  if (!match) return null
  return `${match[1].padStart(2, "0")}/${match[2].padStart(2, "0")}/${match[3]}`
}

function buildFooterValueForLine(lineText: string, maTl: string, lsStr: string, dateStr: string, statusText: string): string {
  return buildFooterValue(maTl, lsStr, extractDateFromText(lineText) || dateStr || "Ngày hiệu lực", statusText)
}

type FooterLineClass = "needs_fill" | "already_complete" | "not_footer"

/**
 * Phân loại 1 dòng trong vùng footer, cùng tinh thần với hasRealHeaderValue() ở header:
 * còn nguyên văn bất kỳ nhãn nào trong 4 nhãn (Mã tài liệu / Lần ban hành-Lần sửa đổi /
 * Ngày hiệu lực / Tình trạng) → dòng đó còn chỗ cần điền. Không còn nhãn nào (đã là nội dung
 * khác, bất kể nội dung gì) và có chứa đúng mã tài liệu thật của hồ sơ → coi là đã điền đầy đủ,
 * giữ nguyên vĩnh viễn, không đoán định dạng ngày/trạng thái nào cả.
 */
function classifyFooterLine(searchText: string, maTl: string): FooterLineClass {
  const hasAnyTag =
    FOOTER_TAG_MA_TAI_LIEU_RE.test(searchText) ||
    FOOTER_TAG_LAN_RE.test(searchText) ||
    FOOTER_TAG_NGAY_HIEU_LUC_RE.test(searchText) ||
    FOOTER_TAG_TINH_TRANG_RE.test(searchText)
  if (hasAnyTag) return "needs_fill"

  const normalizedMaTl = normalizeTagText(maTl)
  if (normalizedMaTl && normalizedMaTl !== "-" && searchText.includes(normalizedMaTl)) {
    return "already_complete"
  }

  return "not_footer"
}

async function drawDefaultChildQr(pdfDoc: PDFDocument, page: PDFPage, qrBuffer: Buffer) {
  const qrSize = QR_DEFAULT_PT
  const qrMargin = 18
  const qrImage = await pdfDoc.embedPng(qrBuffer)
  page.drawImage(qrImage, {
    x: page.getWidth() - qrMargin - qrSize,
    y: page.getHeight() - qrMargin - qrSize,
    width: qrSize,
    height: qrSize,
  })
}

function extractHeaderValueFromPageItems(items: PdfTextItem[], anchor: PdfTextItem): string {
  const anchorEndX = anchor.transform[4] + (anchor.width ?? 0)
  const sameRowItems = items
    .filter((item) => {
      if (Math.abs(item.transform[5] - anchor.transform[5]) >= 4) return false
      if (item.transform[4] < anchorEndX + 2) return false
      if (!normalizeText(item.str).length) return false
      // Loại trừ items bản thân là tag label (vd: "QR:" trong merged cell cùng hàng)
      const norm = normalizeTagText(item.str)
      if (/^(ma\s*tai\s*lieu|ngay\s*hieu\s*luc|tinh\s*trang|lan\s*(ban\s*hanh|sua\s*doi|soat\s*xet)|qr)\b/i.test(norm)) return false
      return true
    })
    .sort((a, b) => a.transform[4] - b.transform[4])
  return normalizeText(sameRowItems.map((item) => item.str).join(" ").replace(/^:\s*/, ""))
}

function findNearbyText(
  lines: PdfTextItem[][],
  xCenter: number,
  yBottom: number,
): boolean {
  return lines.some((line) => {
    const bounds = getLineBounds(line)
    const centerX = (bounds.minX + bounds.maxX) / 2
    const sameColumn = Math.abs(centerX - xCenter) < 95
    const nearbyY = bounds.minY >= yBottom - 22 && bounds.maxY <= yBottom + 26
    return sameColumn && nearbyY && textOfLine(line).length > 0
  })
}

function wrapPlainTextForPdf(text: string, maxChars: number): string[] {
  if (!text) return [""]
  const paragraphs = text.split(/\r?\n/)
  const wrapped: string[] = []

  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/).filter(Boolean)
    if (words.length === 0) {
      wrapped.push("")
      continue
    }

    let current = ""
    for (const word of words) {
      if (word.length > maxChars) {
        if (current) {
          wrapped.push(current)
          current = ""
        }
        for (let i = 0; i < word.length; i += maxChars) {
          wrapped.push(word.slice(i, i + maxChars))
        }
        continue
      }

      const nextLine = current ? `${current} ${word}` : word
      if (nextLine.length > maxChars && current) {
        wrapped.push(current)
        current = word
      } else {
        current = nextLine
      }
    }

    if (current) wrapped.push(current)
  }

  return wrapped.length > 0 ? wrapped : [text]
}

async function extractTextLinesByPage(pdfBytes: ArrayBuffer): Promise<PdfTextItem[][][]> {
  try {
    const pdfjsDoc = await openPdfjsDocument(pdfBytes)
    const result: PdfTextItem[][][] = []

    for (let pageIdx = 0; pageIdx < pdfjsDoc.numPages; pageIdx++) {
      const pdfjsPage = await pdfjsDoc.getPage(pageIdx + 1)
      const textContent = await pdfjsPage.getTextContent()
      const items = (textContent.items as unknown[]).filter((item): item is PdfTextItem => {
        if (!item || typeof item !== "object") return false
        const maybeItem = item as Partial<PdfTextItem>
        return typeof maybeItem.str === "string" && Array.isArray(maybeItem.transform)
      })

      items.sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4])
      const lines: PdfTextItem[][] = []
      for (const item of items) {
        const existing = lines.find((line) => Math.abs(line[0].transform[5] - item.transform[5]) < 3)
        if (existing) {
          existing.push(item)
          existing.sort((a, b) => a.transform[4] - b.transform[4])
        } else {
          lines.push([item])
        }
      }
      result.push(lines)
    }

    return result
  } catch {
    return []
  }
}

function getHeaderPatterns(doc: Record<string, unknown>, maTl: string, lsStr: string, dateStr: string, statusText: string) {
  return [
    {
      label: "Mã tài liệu",
      expected: "Mã tài liệu",
      pattern: /^ma\s*tai\s*lieu\b/i,
      value: (doc.ma_tai_lieu as string) || maTl,
    },
    {
      label: "Ngày hiệu lực",
      expected: "Ngày hiệu lực",
      pattern: /^ngay\s*hieu\s*luc\b/i,
      value: dateStr,
    },
    {
      label: inferRevisionLabel(doc),
      expected: "Lần ban hành / Lần sửa đổi",
      pattern: /^lan\s*(ban\s*hanh|sua\s*doi|soat\s*xet)\b/i,
      value: lsStr,
    },
    {
      label: "Tình trạng",
      expected: "Tình trạng",
      pattern: /^tinh\s*trang\b/i,
      value: statusText,
    },
    {
      label: "QR",
      expected: "QR",
      pattern: /^qr\b/i,
      value: "QR",
    },
  ] as const
}

function getMismatchPatterns(chonQuyTrinh: string | null) {
  const base = [
    { pattern: /^ma\s*ho\s*so\b/i, expected: "Mã tài liệu" },
    { pattern: /^ma\s*hieu\b/i, expected: "Mã tài liệu" },
    { pattern: /^so\s*hieu(\s*tai\s*lieu)?\b/i, expected: "Mã tài liệu" },
    { pattern: /^ngay\s*ban\s*hanh\b/i, expected: "Ngày hiệu lực" },
    { pattern: /^ngay\s*ap\s*dung\b/i, expected: "Ngày hiệu lực" },
    { pattern: /^phien\s*ban\b/i, expected: "Lần ban hành / Lần sửa đổi" },
    { pattern: /^trang\s*thai\b/i, expected: "Tình trạng" },
  ]
  // Không cảnh báo với các alias hợp lệ của revision label
  // ("Lần ban hành", "Lần sửa đổi", "Lần soát xét", "Lần ban hành / Lần sửa đổi")
  // vì hệ thống đã hỗ trợ fill cùng một giá trị cho nhóm nhãn này.
  void chonQuyTrinh
  return base
}

async function loadPdfjs() {
  if (!(globalThis as Record<string, unknown>).pdfjsWorker) {
    pdfjsWorkerPreloadPromise ||= import("pdfjs-dist/legacy/build/pdf.worker.mjs").then((workerModule) => {
      ;(globalThis as Record<string, unknown>).pdfjsWorker = workerModule
      return workerModule
    })
    await pdfjsWorkerPreloadPromise
  }
  return await import("pdfjs-dist/legacy/build/pdf.mjs")
}

async function openPdfjsDocument(pdfBytes: ArrayBuffer) {
  const pdfjsLib = await loadPdfjs()

  const baseOptions = {
    data: new Uint8Array(pdfBytes),
    disableWorker: true,
    useWorkerFetch: false,
    isEvalSupported: false,
    disableFontFace: true,
  }

  const cmapsDir = path.join(process.cwd(), "node_modules", "pdfjs-dist", "cmaps")
  const hasCMaps = fs.existsSync(cmapsDir)
  console.log("[pdfjs] cmapsDir:", cmapsDir, "exists:", hasCMaps)

  const standardFontsDir = path.join(process.cwd(), "node_modules", "pdfjs-dist", "standard_fonts")
  const hasStdFonts = fs.existsSync(standardFontsDir)
  console.log("[pdfjs] standardFontsDir:", standardFontsDir, "exists:", hasStdFonts)

  if (hasCMaps) {
    // pdfjs-dist v5: NodeBinaryDataFactory gọi fs.readFile(url) với url = cMapUrl + filename.
    // fs.readFile chấp nhận plain path string hoặc URL object, nhưng KHÔNG chấp nhận
    // "file://" string literal → ENOENT. Dùng plain path để tránh lỗi này.
    const cMapUrl = cmapsDir + "/"
    const extraOpts: Record<string, unknown> = { cMapUrl, cMapPacked: true }
    if (hasStdFonts) {
      extraOpts.standardFontDataUrl = standardFontsDir + "/"
    }
    try {
      return await pdfjsLib.getDocument({
        ...baseOptions,
        ...extraOpts,
      } as never).promise
    } catch (err) {
      console.warn("[pdfjs] getDocument with cMapUrl failed:", err instanceof Error ? err.message : String(err), "- retry without cmap")
    }
  }

  try {
    return await pdfjsLib.getDocument(baseOptions as never).promise
  } catch (err) {
    console.error("[pdfjs] getDocument fallback FAILED:", err instanceof Error ? err.message : String(err))
    throw err
  }
}

// Bước ký (`soan_thao` | `xem_xet` | `phe_duyet`) nay được xác thực tập trung trong
// `authorizeIsoSignRequest()` — hàm `getCurrentSignerKey()` cũ đã bị xoá vì nó chỉ ánh xạ
// action -> tên cột placement mà KHÔNG kiểm tra người gọi có đúng là người được giao bước
// đó hay không (xem lỗ hổng #2 mô tả trong `_lib/iso-sign-auth.ts`).

async function fillMetadataPlaceholders(
  pdfDoc: PDFDocument,
  pdfBytes: ArrayBuffer,
  doc: Record<string, unknown>,
  font: PDFFont,
  qrBuffer: Buffer,
  manualQrPlacement: { x: number; y: number; width: number; height: number; page?: number; allPages?: boolean } | null,
  maTl: string,
  lsStr: string,
  dateStr: string,
  statusText: string,
  skipLabels: string[] = [],
  chonQuyTrinh: string | null = null,
  signFileKind: SignFileKind = "main",
  includeAuxBodyValues = true,
): Promise<MetaFillResult> {
  const filled = new Set<string>()
  const found = new Set<string>()
  const footerFilledPages = new Set<number>()
  const mismatched: MetaMismatch[] = []
  let autoQrPosition: { x: number; y: number; width: number; height: number } | null = null
  const headerPatterns = getHeaderPatterns(doc, maTl, lsStr, dateStr, statusText)
  const mismatchPatterns = getMismatchPatterns(chonQuyTrinh)
  const isAuxReviewFileMeta = signFileKind === "change_request" || signFileKind === "review_request"
  const shouldDrawDefaultChildQr = !isAuxReviewFileMeta && isChildIsoDoc(doc)
  // Footer mã-lần BH-ngày hiệu lực-trạng thái: chỉ file chính của HỒ SƠ CON.
  const shouldTouchFooter = signFileKind === "main" && isChildIsoDoc(doc)

  try {
    const pdfjsDoc = await openPdfjsDocument(pdfBytes)
    console.log("[pdf-meta] pdfjs doc opened ok, numPages:", pdfjsDoc.numPages)
    const pages = pdfDoc.getPages()

    for (let pageIdx = 0; pageIdx < Math.min(pdfjsDoc.numPages, pages.length); pageIdx++) {
      const pdfjsPage = await pdfjsDoc.getPage(pageIdx + 1)
      const viewport = pdfjsPage.getViewport({ scale: 1 })
      if (pageIdx === 0) console.log("[pdf-meta] pg0 viewport:", Math.round(viewport.width), "x", Math.round(viewport.height))
      const textContent = await pdfjsPage.getTextContent()
      if (pageIdx === 0) console.log("[pdf-meta] pg0 getTextContent ok, items:", textContent.items.length)
      const page = pages[pageIdx]

      const items = (textContent.items as unknown[]).filter((item): item is PdfTextItem => {
        if (!item || typeof item !== "object") return false
        const maybeItem = item as Partial<PdfTextItem>
        return typeof maybeItem.str === "string" && Array.isArray(maybeItem.transform)
      })

      items.sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4])

      const lines: PdfTextItem[][] = []
      for (const item of items) {
        const existing = lines.find((line) => Math.abs(line[0].transform[5] - item.transform[5]) < 3)
        if (existing) {
          existing.push(item)
          existing.sort((a, b) => a.transform[4] - b.transform[4])
        } else {
          lines.push([item])
        }
      }

      const headerThreshold = viewport.height * 0.6
      const footerThreshold = viewport.height * 0.15
      const pageFound = new Set<string>()

      const headerItems = items.filter((item) => item.transform[5] > headerThreshold)
      const headerLines = lines.filter((line) => line[0].transform[5] > headerThreshold)

      // Debug log — xác nhận text items trên Vercel
      if (pageIdx === 0) {
        const dbgHeaderItems = headerItems.slice(0, 10)
        console.log("[pdf-meta] pg0 threshold:", Math.round(headerThreshold), "totalItems:", items.length, "headerItems:", JSON.stringify(dbgHeaderItems.map((it) => ({ s: it.str, y: Math.round(it.transform[5]) }))))
        if (items.length === 0) {
          console.warn("[pdf-meta] pg0 NO text items found — PDF may have non-extractable text or encoding issue")
        } else if (headerItems.length === 0) {
          console.warn("[pdf-meta] pg0 no header items above threshold — ALL items sample:", JSON.stringify(items.slice(0, 8).map((it) => ({ s: it.str, y: Math.round(it.transform[5]) }))))
        }
      }

      // Mismatch detection (per-item để giữ `found: item.str` trong báo lỗi)
      for (const item of headerItems) {
        const normalizedItem = normalizeTagText(item.str)
        if (!normalizedItem) continue
        for (const { pattern, expected } of mismatchPatterns) {
          if (isSkippedLabel(skipLabels, expected)) continue
          if (pattern.test(normalizedItem) && !mismatched.some((entry) => entry.expected === expected && entry.found === item.str)) {
            mismatched.push({ found: item.str, expected })
          }
        }
      }

      // Header fill — per-LINE matching để xử lý pdfjs text fragmentation.
      // Trên Vercel, pdfjs có thể tách "Mã tài liệu" thành nhiều item riêng
      // ("Mã", " tài", " liệu", ":"). Per-item matching bỏ sót; per-line dùng
      // textOfLine() gom tất cả item cùng dòng trước khi so khớp pattern.
      for (const line of headerLines) {
        const lineText = textOfLine(line)
        const normalizedLineText = normalizeTagText(lineText)
        if (!normalizedLineText) continue

        // Bỏ qua dòng bị phát hiện là mismatch
        let lineHasMismatch = false
        for (const { pattern, expected } of mismatchPatterns) {
          if (isSkippedLabel(skipLabels, expected)) continue
          if (pattern.test(normalizedLineText)) { lineHasMismatch = true; break }
        }
        if (lineHasMismatch) continue

        for (const header of headerPatterns) {
          // Kiểm tra line khớp pattern: ưu tiên match trên toàn lineText (thường xuyên).
          // Fallback per-item khi pdfjs gom text từ các cell lân cận vào cùng line do
          // Y-coordinate gần nhau (ví dụ: "PHƯỚC HÒA KAMPONG THOM" ≈ 3px cách "Ngày hiệu lực:").
          // Pattern dùng ^-anchor nên fail khi lineText bắt đầu bằng text khác; per-item
          // check tìm đúng item có label → directMatchItem vẫn trỏ đúng vị trí để vẽ.
          const lineMatchesPattern =
            header.pattern.test(normalizedLineText) ||
            line.some((it) => header.pattern.test(normalizeTagText(it.str)))
          if (
            pageFound.has(header.expected) ||
            isSkippedLabel(skipLabels, header.expected) ||
            !header.value ||
            !lineMatchesPattern
          ) {
            continue
          }

          found.add(header.expected)
          pageFound.add(header.expected)

          // Tìm item khớp trực tiếp (non-fragmented) → dùng vị trí của item đó.
          // Nếu không tìm được (fragmented) → dùng edge phải nhất của cả dòng.
          const directMatchItem = line.find((it) => header.pattern.test(normalizeTagText(it.str)))
          const lineRightX = Math.max(...line.map((it) => it.transform[4] + (it.width ?? 0)))

          // Kiểm tra giá trị đã có: ưu tiên dùng full lineText để tránh nhầm label fragment là value.
          // Với non-fragmented case (directMatchItem tìm được), bổ sung check per-item để bắt
          // các value nằm trên cùng dòng nhưng bị tách Y nhẹ (ngoài window < 3px).
          const existingValue = normalizeText([
            extractHeaderValueFromAnchorText(lineText, header.expected),
            directMatchItem ? extractHeaderValueFromPageItems(headerItems, directMatchItem) : "",
          ].filter(Boolean).join(" "))
          if (hasRealHeaderValue(existingValue)) break

          const drawX = directMatchItem
            ? directMatchItem.transform[4] + (directMatchItem.width ?? 0) + 4
            : lineRightX + 4
          const anchorItem = directMatchItem ?? line[0]

          if (header.label === "QR") {
            const isQrTargetPage = manualQrPlacement?.allPages || (pageIdx === ((manualQrPlacement?.page ?? 1) - 1))
            if (manualQrPlacement) {
              if (isQrTargetPage) {
                const qrImage = await pdfDoc.embedPng(qrBuffer)
                page.drawImage(qrImage, {
                  x: manualQrPlacement.x,
                  y: manualQrPlacement.y,
                  width: manualQrPlacement.width,
                  height: manualQrPlacement.height,
                })
                filled.add(header.expected)
              }
            } else {
              const qrImage = await pdfDoc.embedPng(qrBuffer)
              const qrSize = Math.max((anchorItem.height ?? 10) * 2.64, 26)
              const maxWidth = Math.max(viewport.width - drawX - 12, 18)
              const drawSize = Math.min(qrSize, maxWidth)
              if (drawSize > 18) {
                const qrPos = {
                  x: drawX,
                  y: anchorItem.transform[5] - drawSize + (anchorItem.height ?? 10),
                  width: drawSize,
                  height: drawSize,
                }
                page.drawImage(qrImage, qrPos)
                if (!autoQrPosition) autoQrPosition = qrPos
                filled.add(header.expected)
              }
            }
            break
          }

          const hasColon = lineText.includes(":")
          const fontSize = HEADER_FOOTER_FONT_SIZE
          page.drawText(`${hasColon ? "" : ":"} ${String(header.value)}`, {
            x: drawX,
            y: anchorItem.transform[5],
            size: fontSize,
            font,
            color: rgb(0, 0, 0),
          })
          filled.add(header.expected)
          break
        }
      }

      // Draw manual QR on target page(s) (nếu template chọn "mọi trang" thì vẽ tất cả các trang, nếu chọn trang chỉ định thì chỉ vẽ đúng trang đó)
      const isTargetQrPage = manualQrPlacement?.allPages || (pageIdx === ((manualQrPlacement?.page ?? 1) - 1))
      if (manualQrPlacement && isTargetQrPage && !pageFound.has("QR")) {
        const qrImage = await pdfDoc.embedPng(qrBuffer)
        page.drawImage(qrImage, {
          x: manualQrPlacement.x,
          y: manualQrPlacement.y,
          width: manualQrPlacement.width,
          height: manualQrPlacement.height,
        })
        pageFound.add("QR")
        filled.add("QR")
        found.add("QR")
      }

      // Vẽ QR từ vị trí auto-detected (khi header QR tag chỉ có ở trang 1)
      if (!pageFound.has("QR") && !manualQrPlacement && autoQrPosition) {
        const qrImgAuto = await pdfDoc.embedPng(qrBuffer)
        page.drawImage(qrImgAuto, autoQrPosition)
        pageFound.add("QR")
        filled.add("QR")
        found.add("QR")
      }

      if (shouldDrawDefaultChildQr && pageIdx === 0 && !manualQrPlacement && !pageFound.has("QR")) {
        await drawDefaultChildQr(pdfDoc, page, qrBuffer)
        pageFound.add("QR")
        found.add("QR")
      }

      for (const line of lines) {
        const lineText = textOfLine(line)
        if (!lineText) continue
        const searchText = normalizeTagText(lineText)

        const bounds = getLineBounds(line)
        const isHeader = line[0].transform[5] > headerThreshold
        const isFooter = bounds.maxY < footerThreshold

        if (isHeader) {
          for (const { pattern, expected } of mismatchPatterns) {
            if (isSkippedLabel(skipLabels, expected)) continue
            if (pattern.test(searchText) && !mismatched.some((entry) => entry.expected === expected && entry.found === lineText)) {
              mismatched.push({ found: lineText, expected })
            }
          }
        }

        if (isFooter && shouldTouchFooter) {
          const footerClass = classifyFooterLine(searchText, maTl)

          if (footerClass === "needs_fill") {
            found.add(FOOTER_LABEL)
            pageFound.add(FOOTER_LABEL)
            if (isSkippedLabel(skipLabels, FOOTER_LABEL)) continue

            page.drawRectangle({
              x: Math.max(bounds.minX - 2, 0),
              y: Math.max(bounds.minY - 2, 0),
              width: bounds.maxX - bounds.minX + 8,
              height: bounds.maxY - bounds.minY + 6,
              color: rgb(1, 1, 1),
            })

            const fontSize = HEADER_FOOTER_FONT_SIZE
            page.drawText(buildFooterValueForLine(lineText, maTl, lsStr, dateStr, statusText), {
              x: bounds.minX,
              y: line[0].transform[5],
              size: fontSize,
              font,
              color: rgb(0, 0, 0),
            })
            filled.add(FOOTER_LABEL)
            footerFilledPages.add(pageIdx)
            continue
          }

          if (footerClass === "already_complete") {
            // Footer đã có đủ nội dung thật (không còn nhãn placeholder nào) — giữ nguyên
            // vĩnh viễn, không vẽ/whitewash gì cả; chỉ đánh dấu để drawFooterOnAllPages() bỏ
            // qua trang này (không bị ghi đè bởi fallback canh giữa).
            found.add(FOOTER_LABEL)
            pageFound.add(FOOTER_LABEL)
            footerFilledPages.add(pageIdx)
            continue
          }

          if (
            !isSkippedLabel(skipLabels, FOOTER_LABEL) &&
            isLikelyFooterMismatchText(searchText) &&
            !mismatched.some((entry) => entry.expected === FOOTER_LABEL && entry.found === lineText)
          ) {
            mismatched.push({ found: lineText, expected: FOOTER_LABEL })
          }
        }
      }

      // Fill body labels cho change_request và review_request: Lý do soát xét / Nội dung soát xét (và alias)
      if (includeAuxBodyValues && (signFileKind === "change_request" || signFileKind === "review_request")) {
        const lyDoValue = ((doc.ly_do_soat_xet as string) || "").trim()
        const noiDungValue = ((doc.noi_dung_soat_xet as string) || "").trim()
        const extraLabels: Array<{ normalized: string; value: string }> = [
          { normalized: "ly do soat xet", value: lyDoValue },
          { normalized: "noi dung soat xet", value: noiDungValue },
          { normalized: "ly do thay doi", value: lyDoValue },
          { normalized: "noi dung thay doi", value: noiDungValue },
        ]
        for (const extra of extraLabels) {
          if (!extra.value) continue
          // Dùng line-based matching để tránh pdfjs fragmentation (label bị tách nhiều item)
          for (const line of lines) {
            const lineNorm = normalizeTagText(textOfLine(line))
            if (!lineNorm.startsWith(extra.normalized)) continue
            const item = line[0]
            // Kiểm tra xem dòng đó đã có giá trị thật bên phải label chưa
            const rowY = item.transform[5]
            const rowItems = items.filter(
              (ri) => !line.includes(ri) && Math.abs(ri.transform[5] - rowY) < 4,
            )
            const alreadyHasValue = rowItems.some(
              (ri) =>
                ri.transform[4] > item.transform[4] &&
                normalizeTagText(ri.str).length > 2 &&
                !HEADER_VALUE_PLACEHOLDER_RE.test(ri.str.trim()),
            )
            if (alreadyHasValue) break
            // labelEndX = rightmost position của toàn bộ items trong line (handle fragmented label)
            const labelEndX = Math.max(...line.map((it) => it.transform[4] + (it.width ?? 0)))
            const colonOffset = lineNorm.trimEnd().endsWith(":") ? 4 : 12
            const valueStartX = labelEndX + colonOffset
            const pageWidth = page.getWidth()
            const maxInlineWidth = pageWidth - valueStartX - 20
            const valueWidth = font.widthOfTextAtSize(extra.value, HEADER_FOOTER_FONT_SIZE)
            if (valueWidth <= maxInlineWidth) {
              page.drawText(extra.value, {
                x: valueStartX,
                y: item.transform[5],
                font,
                size: HEADER_FOOTER_FONT_SIZE,
                color: rgb(0, 0, 0),
              })
            } else {
              // Vẽ value xuống dòng tiếp theo, căn trái từ vị trí label, với word-wrap
              const leftX = item.transform[4]
              const maxLineWidth = pageWidth - leftX - 20
              const lineHeight = HEADER_FOOTER_FONT_SIZE * 1.5
              const wrappedLines = wrapPlainTextForPdf(extra.value, 45)
              let currentY = item.transform[5] - lineHeight
              for (const wrappedLine of wrappedLines) {
                const lineText = wrappedLine || " "
                page.drawText(lineText, { x: leftX, y: currentY, font, size: HEADER_FOOTER_FONT_SIZE, color: rgb(0, 0, 0), maxWidth: maxLineWidth })
                currentY -= lineHeight
              }
            }
            filled.add(extra.normalized)
            break
          }
        }
      }

      void pageFound
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err)
    const errStack = err instanceof Error ? (err.stack?.split("\n").slice(0, 3).join(" | ") ?? "") : ""
    console.warn("[generate-pdf] fillMetadataPlaceholders error:", errMsg, "| stack:", errStack)
    const notFoundOnError = [
      ...headerPatterns
        .map((entry) => entry.expected)
        .filter((label, index, all) => all.indexOf(label) === index)
        .filter((label) => !found.has(label) && !isSkippedLabel(skipLabels, label)),
      ...(found.has(FOOTER_LABEL) || isSkippedLabel(skipLabels, FOOTER_LABEL) ? [] : [FOOTER_LABEL]),
    ]
    return { filled: [...filled], notFound: notFoundOnError, mismatched, footerFilledPages: [...footerFilledPages], error: errMsg }
  }

  const notFound = [
    ...headerPatterns
      .map((entry) => entry.expected)
      .filter((label, index, all) => all.indexOf(label) === index)
      .filter((label) => !found.has(label) && !isSkippedLabel(skipLabels, label)),
    ...(found.has(FOOTER_LABEL) || isSkippedLabel(skipLabels, FOOTER_LABEL) ? [] : [FOOTER_LABEL]),
  ]

  return { filled: [...filled], notFound, mismatched, footerFilledPages: [...footerFilledPages] }
}

async function embedViFont(pdfDoc: PDFDocument, fontBytes: Buffer): Promise<PDFFont> {
  pdfDoc.registerFontkit(fontkit)
  return await pdfDoc.embedFont(fontBytes)
}

async function convertOfficeUrlToPdfDocument(fileUrl: string | null): Promise<PDFDocument> {
  const cleanUrl = fileUrl?.split("?")[0] || ""
  const ext = cleanUrl.split(".").pop()?.toLowerCase()
  if (ext !== "docx" && ext !== "xlsx") {
    throw new Error("File Office da xu ly khong phai DOCX/XLSX")
  }
  if (!fileUrl) throw new Error("Thieu URL file Office da xu ly")
  const apiKey = process.env.CLOUDCONVERT_API_KEY
  if (!apiKey) throw new Error("Thieu CLOUDCONVERT_API_KEY de convert DOCX/XLSX sang PDF")

  const createRes = await fetch("https://api.cloudconvert.com/v2/jobs", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      tasks: {
        "import-office": {
          operation: "import/url",
          url: fileUrl,
        },
        "convert-office": {
          operation: "convert",
          input: "import-office",
          input_format: ext,
          output_format: "pdf",
          engine: "office",
        },
        "export-pdf": {
          operation: "export/url",
          input: "convert-office",
        },
      },
    }),
  })
  const createJson = await createRes.json().catch(() => ({}))
  if (!createRes.ok) {
    throw new Error(`CloudConvert tao job that bai: ${createJson.message || createRes.status}`)
  }
  const jobId = createJson.data?.id as string | undefined
  if (!jobId) throw new Error("CloudConvert khong tra ve job id")

  const MAX_WAIT_MS = 90_000
  const POLL_INTERVAL_MS = 2_000
  const deadline = Date.now() + MAX_WAIT_MS
  type CCTask = { name?: string; operation?: string; status?: string; message?: string; code?: string; result?: { files?: Array<{ url?: string }> } }
  type CCJobData = { status?: string; tasks?: CCTask[] }
  type CCPollJson = { data?: CCJobData; message?: string }
  let waitJson: CCPollJson = {}
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS))
    const pollRes = await fetch(`https://api.cloudconvert.com/v2/jobs/${jobId}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    })
    waitJson = await pollRes.json().catch(() => ({})) as CCPollJson
    const status = waitJson.data?.status
    if (status === "finished") break
    if (status === "error") {
      const errTask = waitJson.data?.tasks?.find((t) => t.status === "error")
      throw new Error(`CloudConvert convert that bai: ${errTask?.message || "unknown error"}`)
    }
  }
  if (waitJson.data?.status !== "finished") {
    throw new Error(`CloudConvert timeout sau ${MAX_WAIT_MS / 1000}s - job ${jobId} chua hoan thanh`)
  }
  const exportTask = waitJson.data.tasks?.find((task) => task.name === "export-pdf" || task.operation === "export/url")
  const pdfUrl = exportTask?.result?.files?.[0]?.url
  if (!pdfUrl) throw new Error("CloudConvert khong tra ve URL PDF")

  const pdfRes = await fetch(pdfUrl, { cache: "no-store" })
  if (!pdfRes.ok) throw new Error(`Khong tai duoc PDF tu CloudConvert: HTTP ${pdfRes.status}`)
  return await PDFDocument.load(await pdfRes.arrayBuffer())
}

async function convertOfficeUrlToPdfDocumentWithRetry(fileUrl: string | null): Promise<PDFDocument> {
  try {
    return await convertOfficeUrlToPdfDocument(fileUrl)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (msg.includes("429") || msg.toLowerCase().includes("too many")) {
      await new Promise((r) => setTimeout(r, 3_000))
      return await convertOfficeUrlToPdfDocument(fileUrl)
    }
    throw err
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const {
      token,
      docId,
      docType,
      fileKind,
      action,
      signaturePlacement,
      skipTagLabels,
    }: {
      token: string
      docId: string
      docType: string
      fileKind?: SignFileKind
      action?: WorkflowAction
      signaturePlacement?: SignPlacement
      skipTagLabels?: string[]
    } = body

    console.log("[generate-pdf] called - docId:", docId, "docType:", docType, "hasPlacement:", !!signaturePlacement)

    if (!token || !docId || !docType) {
      console.error("[generate-pdf] missing params - token:", !!token, "docId:", !!docId, "docType:", !!docType)
      return NextResponse.json({ error: "Thiếu tham số" }, { status: 400 })
    }

    let payload: Record<string, unknown>
    try {
      const { payload: verifiedPayload } = await jwtVerify(token, JWT_SECRET)
      payload = verifiedPayload as Record<string, unknown>
    } catch {
      return NextResponse.json({ error: "Token không hợp lệ hoặc đã hết hạn" }, { status: 401 })
    }

    const userId = String(payload.userId || "")
    if (!userId) {
      return NextResponse.json({ error: "Token không hợp lệ" }, { status: 401 })
    }
    const signFileKind: SignFileKind = fileKind ?? "main"

    const { data: profileData } = await supabaseAdmin
      .from("profiles")
      .select("factory_id, auth_email")
      .eq("id", userId)
      .single()
    const factoryId = profileData?.factory_id ?? ""
    if (!factoryId) return NextResponse.json({ error: "Không xác định được nhà máy" }, { status: 400 })

    const { data: docData, error: docErr } = await supabaseAdmin
      .from("iso_documents")
      .select("*")
      .eq("id", docId)
      .eq("factory_id", factoryId)
      .single()
    if (docErr || !docData) {
      return NextResponse.json({ error: "Không tìm thấy tài liệu" }, { status: 404 })
    }

    const doc = docData as Record<string, unknown>

    // Vá bảo mật 2026-09-08: đối chiếu token với ĐÚNG tài liệu đang đóng dấu (hoặc tài
    // liệu cùng bộ cha-con) và xác thực người gọi đúng là người được giao bước ký này.
    // Trước bản vá, route này không kiểm tra gì ngoài chữ ký JWT còn hợp lệ.
    const signAuth = await authorizeIsoSignRequest({
      admin: supabaseAdmin,
      tokenPayload: payload,
      docId,
      docType,
      factoryId,
      doc,
      action,
    })
    if (!signAuth.ok) {
      return NextResponse.json({ error: signAuth.error }, { status: signAuth.status })
    }

    const maTl = (doc.ma_tai_lieu as string) || "-"
    const lsStr = normalizeRevisionText(doc.lan_ban_hanh)
    const trangThai = doc.trang_thai as string
    const statusText = getTargetStatusText(action, trangThai, doc.cap_tl as string | undefined)
    const docIsConVal = isChildIsoDoc(doc)
    const effectiveDate = action === "phe_duyet"
      ? ((doc.ngay_hieu_luc as string) || new Date().toISOString())
      : ((doc.ngay_hieu_luc as string) || "")
    const dateStr = effectiveDate ? fmtDate(effectiveDate) : ""
    const currentSignerKey = `${signAuth.step}_placement`
    // Tiền tố ký thay (KT./TM./TL./TUQ.) — chỉ có giá trị khi doc đã lưu
    // phe_duyet_sign_as (ghi bởi doTransition ngay trước khi gọi route này khi
    // action === "phe_duyet"). Áp dụng cho MỌI placement có showPrefix === true
    // (main lẫn file phụ change_request/review_request của cùng docId), không cần
    // phân biệt theo signFileKind vì đây là thuộc tính của tài liệu, không phải file.
    const pheDuyetSignAsRaw = doc.phe_duyet_sign_as
    const prefixText = typeof pheDuyetSignAsRaw === "string" && pheDuyetSignAsRaw && pheDuyetSignAsRaw !== "none"
      ? `${pheDuyetSignAsRaw}.`
      : null

    if (signFileKind === "main" && currentSignerKey && signaturePlacement) {
      const { error: placementSaveErr } = await supabaseAdmin
        .from("iso_documents")
        .update({ [currentSignerKey]: signaturePlacement })
        .eq("id", docId)
        .eq("factory_id", factoryId)
      if (placementSaveErr) {
        console.warn("[generate-pdf] placement save error (migration 20260524 chưa chạy?):", placementSaveErr.message)
      }
    }

    // Khi soạn thảo ký lại (resubmit từ draft/tra_ve): xóa placement cũ của xem xét và phê duyệt
    // để chữ ký vòng trước không bị embed lại vào PDF mới.
    if (signFileKind === "main" && currentSignerKey === "soan_thao_placement") {
      await supabaseAdmin
        .from("iso_documents")
        .update({ xem_xet_placement: null, phe_duyet_placement: null })
        .eq("id", docId)
        .eq("factory_id", factoryId)
    }

    const { data: docPlacements, error: placementLoadErr } = await supabaseAdmin
      .from("iso_documents")
      .select("soan_thao_placement, xem_xet_placement, phe_duyet_placement, soan_thao_user_id, xem_xet_user_id, phe_duyet_user_id")
      .eq("id", docId)
      .single()
    if (placementLoadErr) {
      return NextResponse.json(
        { error: "Không load được placements - migration 20260524_iso_signature_placement.sql chưa chạy: " + placementLoadErr.message },
        { status: 500 },
      )
    }

    const soanCreatedAt = (doc.ky_soan_thao_at || doc.created_at) as string | undefined
    const xemCreatedAt = (doc.ky_xem_xet_at) as string | undefined
    const pheCreatedAt = (doc.ky_phe_duyet_at || doc.ngay_hieu_luc || new Date().toISOString()) as string

    const allPlacements: Array<{ signerUserId: string | null; placement: SignPlacement | null; createdAt?: string }> = [
      {
        signerUserId: (docPlacements?.soan_thao_user_id ?? null) as string | null,
        placement: (docPlacements?.soan_thao_placement ?? null) as SignPlacement | null,
        createdAt: soanCreatedAt,
      },
      {
        signerUserId: (docPlacements?.xem_xet_user_id ?? null) as string | null,
        placement: (docPlacements?.xem_xet_placement ?? null) as SignPlacement | null,
        createdAt: xemCreatedAt,
      },
      {
        signerUserId: (docPlacements?.phe_duyet_user_id ?? null) as string | null,
        placement: (docPlacements?.phe_duyet_placement ?? null) as SignPlacement | null,
        createdAt: pheCreatedAt,
      },
    ]

    if (signFileKind === "main" && currentSignerKey && signaturePlacement) {
      const keyToIndex: Record<string, number> = {
        soan_thao_placement: 0,
        xem_xet_placement: 1,
        phe_duyet_placement: 2,
      }
      const index = keyToIndex[currentSignerKey]
      if (index !== undefined) {
        allPlacements[index] = { ...allPlacements[index], signerUserId: userId, placement: signaturePlacement }
      }
    }
    if (signFileKind !== "main" && signaturePlacement) {
      // File phụ với placement cụ thể: chỉ nhúng chữ ký tại vị trí đó
      allPlacements.splice(0, allPlacements.length, { signerUserId: userId, placement: signaturePlacement })
    } else if (signFileKind !== "main") {
      // File phụ không có placement (Approach B auto-process): chỉ fill metadata, không nhúng chữ ký
      allPlacements.splice(0, allPlacements.length)
    }

    const shouldStampQr =
      signFileKind === "main" || currentSignerKey === "soan_thao_placement"
    const shouldFillAuxBodyValues =
      (signFileKind === "change_request" || signFileKind === "review_request") && currentSignerKey === "soan_thao_placement"
    const effectiveSkipTagLabels = shouldStampQr
      ? (skipTagLabels ?? [])
      : [...(skipTagLabels ?? []), "QR"]

    const soanPlacement = allPlacements[0]?.placement
    const manualQrPlacement = (
      shouldStampQr &&
      soanPlacement &&
      typeof soanPlacement.qrX === "number" &&
      typeof soanPlacement.qrY === "number" &&
      typeof soanPlacement.qrWidth === "number" &&
      typeof soanPlacement.qrHeight === "number"
    )
      ? normalizeQrSquareMin({
          x: soanPlacement.qrX,
          y: soanPlacement.qrY,
          width: soanPlacement.qrWidth,
          height: soanPlacement.qrHeight,
          page: soanPlacement.qrPage || 1,
          allPages: Boolean(soanPlacement.qrAllPages),
        })
      : null

    const [pSoan, pXem, pPhe] = await Promise.all([
      getProfile(doc.soan_thao_user_id as string | null),
      getProfile(doc.xem_xet_user_id as string | null),
      getProfile(doc.phe_duyet_user_id as string | null),
    ])

    const docNameByUserId = new Map<string, string>()
    const soanUid = doc.soan_thao_user_id as string | null
    const xemUid = doc.xem_xet_user_id as string | null
    const pheUid = doc.phe_duyet_user_id as string | null
    if (soanUid && typeof doc.soan_thao === "string" && doc.soan_thao.trim()) docNameByUserId.set(soanUid, doc.soan_thao.trim())
    if (xemUid && typeof doc.xem_xet === "string" && doc.xem_xet.trim()) docNameByUserId.set(xemUid, doc.xem_xet.trim())
    if (pheUid && typeof doc.phe_duyet === "string" && doc.phe_duyet.trim()) docNameByUserId.set(pheUid, doc.phe_duyet.trim())

    const signerNames = new Map<string, string>()
    for (const profile of [pSoan, pXem, pPhe]) {
      if (!profile?.id) continue
      const snapshotName = docNameByUserId.get(profile.id)
      signerNames.set(profile.id, snapshotName || profile.full_name || profile.username || "")
    }

    const qrUrl = `${APP_URL}/dashboard/iso/documents/${docId}`
    const qrBuffer = await QRCode.toBuffer(qrUrl, { width: 120, margin: 1 })
    const viFontBytes = loadViFont()
    const signerNameFontBytes = loadSignerNameFont()
    if (!viFontBytes) {
      return NextResponse.json({ error: "Thiếu font tiếng Việt hợp lệ trong public/fonts." }, { status: 500 })
    }

    const sigImgNullFor: string[] = []
    // Vị trí ký nằm ngoài số trang PDF (mẫu cũ / file đổi) — báo ra thay vì bỏ qua im lặng.
    const pageOutOfRangeFor: string[] = []
    const sigEmbedErrors: Array<{ userId: string; error: string }> = []
    let originalPages: PDFDocument | null = null
    let metaResult: MetaFillResult = { filled: [], notFound: [], mismatched: [], footerFilledPages: [] }
    let linesByPage: PdfTextItem[][][] = []
    let didApplyStamping = false
    let originalPdfBytesForTextScan: ArrayBuffer | null = null

    const fileGocUrl = (
      signFileKind === "change_request"
        ? (doc.file_phieu_yeu_cau_thay_doi_signed_url || doc.file_phieu_yeu_cau_thay_doi_url)
        : signFileKind === "review_request"
          ? (doc.file_de_nghi_soat_xet_signed_url || doc.file_de_nghi_soat_xet_url || doc.file_soat_xet_url)
          : doc.file_goc_url
    ) as string | null
    console.log("[generate-pdf] file_goc_url:", fileGocUrl)

    // Non-PDF files: always skip - user must pre-convert via /api/sign/convert-office
    if (fileGocUrl && !originalPages) {
      const cleanUrl = fileGocUrl.split("?")[0]
      const ext = cleanUrl.split(".").pop()?.toLowerCase()
      if (ext !== "pdf") {
        console.log("[generate-pdf] non-PDF file, ext:", ext, "- skipping")
        return NextResponse.json({ ok: true, skipped: true, reason: "non-pdf" })
      }
    }

    const resolvedStoragePath = getStoragePathFromUrl(fileGocUrl, "iso-documents")
    const downloadErrors: string[] = []
    let downloadedByteLength = 0
    let pdfLoadError = ""

    if (fileGocUrl && !originalPages) {
      const storagePathCandidates = getStoragePathCandidatesFromUrl(fileGocUrl, "iso-documents")
      console.log("[generate-pdf] storagePath candidates:", storagePathCandidates)
      if (storagePathCandidates.length > 0) {
        let pdfData: Blob | null = null
        let downloadOkPath: string | null = null

        for (const candidate of storagePathCandidates) {
          const { data, error } = await supabaseAdmin.storage
            .from("iso-documents")
            .download(candidate)
          if (error || !data) {
            downloadErrors.push(`${candidate}: ${error?.message || "empty data"}`)
            continue
          }
          pdfData = data
          downloadOkPath = candidate
          break
        }

        if (!pdfData) {
          console.error("[generate-pdf] download file_goc failed all candidates:", downloadErrors)
        } else {
          console.log("[generate-pdf] resolved storagePath:", downloadOkPath)
          const pdfBytes = await pdfData.arrayBuffer()
          downloadedByteLength = pdfBytes.byteLength
          console.log("[generate-pdf] downloaded file_goc bytes:", pdfBytes.byteLength)
          const bytesForTextScan = cloneArrayBuffer(pdfBytes)
          const bytesForPdfLib = cloneArrayBuffer(pdfBytes)
          originalPdfBytesForTextScan = cloneArrayBuffer(pdfBytes)
          linesByPage = await extractTextLinesByPage(bytesForTextScan)

          try {
            originalPages = await PDFDocument.load(bytesForPdfLib)
            console.log("[generate-pdf] original page count:", originalPages.getPageCount())
          } catch (loadErr) {
            pdfLoadError = loadErr instanceof Error ? loadErr.message : String(loadErr)
            console.warn("[generate-pdf] PDFDocument.load failed:", pdfLoadError)
            originalPages = null
          }

          if (originalPages) {
            let stampFont: PDFFont
            let signerNameFont: PDFFont
            try {
              if (signerNameFontBytes) {
                stampFont = await embedViFont(originalPages, signerNameFontBytes)
                signerNameFont = stampFont
              } else {
                stampFont = await embedViFont(originalPages, viFontBytes)
                signerNameFont = stampFont
              }
            } catch (fontErr) {
              return NextResponse.json(
                { error: "Font tiếng Việt không hợp lệ: " + (fontErr instanceof Error ? fontErr.message : String(fontErr)) },
                { status: 500 },
              )
            }

            metaResult = await fillMetadataPlaceholders(
              originalPages,
              pdfBytes,
              doc,
              stampFont,
              qrBuffer,
              manualQrPlacement,
              maTl,
              lsStr,
              dateStr,
              statusText,
              effectiveSkipTagLabels,
              (doc.chon_quy_trinh as string | null) ?? null,
              signFileKind,
              shouldFillAuxBodyValues,
            )
            // Vẽ footer cho tất cả trang của main file.
            // Bỏ qua trang đã được fillMetadataPlaceholders điền footer (giữ vị trí gốc trong template).
            // Khi fillMetadataPlaceholders lỗi, vẫn vẽ footer để đảm bảo footer luôn có mặt.
            if (signFileKind === "main" && docIsConVal) {
              drawFooterOnAllPages(
                originalPages,
                stampFont,
                buildFooterValue(maTl, lsStr, dateStr || "Ngày hiệu lực", statusText),
                metaResult.error ? undefined : new Set(metaResult.footerFilledPages),
              )
            }
            // Fallback: nếu QR chưa được vẽ bởi fillMetadataPlaceholders (vd: không đọc được text PDF
            // để dò tag "QR:" trong header), vẽ QR tại vị trí manual placement — đúng trang người dùng
            // đã kéo QR tới (placement.page), không hard-code trang đầu tiên.
            if (shouldStampQr && manualQrPlacement && !metaResult.filled.includes("QR")) {
              try {
                const qrImgFallback = await originalPages.embedPng(qrBuffer)
                if (manualQrPlacement.allPages) {
                  for (let pIdx = 0; pIdx < originalPages.getPageCount(); pIdx++) {
                    originalPages.getPage(pIdx).drawImage(qrImgFallback, {
                      x: manualQrPlacement.x,
                      y: manualQrPlacement.y,
                      width: manualQrPlacement.width,
                      height: manualQrPlacement.height,
                    })
                  }
                } else {
                  const qrPageIndex = (manualQrPlacement.page ?? 1) - 1
                  if (qrPageIndex >= 0 && qrPageIndex < originalPages.getPageCount()) {
                    originalPages.getPage(qrPageIndex).drawImage(qrImgFallback, {
                      x: manualQrPlacement.x,
                      y: manualQrPlacement.y,
                      width: manualQrPlacement.width,
                      height: manualQrPlacement.height,
                    })
                  }
                }
              } catch { /* bỏ qua nếu embed thất bại */ }
            }

            for (const { signerUserId, placement } of allPlacements) {
              if (!signerUserId || !placement) continue
              // Hồ sơ chỉ đóng QR/footer (không vẽ chữ ký/tên/chức vụ/bản sao) ⇒ bỏ qua, không báo thiếu ảnh chữ ký giả.
              if (
                placement.showSignature === false &&
                placement.showSignerName === false &&
                placement.showChucVu !== true &&
                !placement.extraPlacements?.length
              ) {
                continue
              }
              const pageIndex = placement.page - 1
              if (pageIndex < 0 || pageIndex >= originalPages.getPageCount()) {
                pageOutOfRangeFor.push(signerUserId)
                continue
              }

              const sigImg = await getSignatureImage(factoryId, signerUserId)
              if (!sigImg) {
                sigImgNullFor.push(signerUserId)
                continue
              }

              try {
                if (placement.showSignature !== false) {
                  const embedded = await originalPages.embedPng(sigImg).catch(() => originalPages!.embedJpg(sigImg))
                  originalPages.getPage(pageIndex).drawImage(embedded, {
                    x: placement.x,
                    y: placement.y,
                    width: placement.width,
                    height: placement.height,
                    opacity: 0.92,
                  })
                }

                const signerName = signerNames.get(signerUserId)?.trim()
                if (signerName && placement.showSignerName !== false) {
                  const pageLines = linesByPage[pageIndex] ?? []
                  const signerSlot = computeNameSlot(placement, ISO_SIGNER_NAME_STYLE)
                  const hasExistingName = findNearbyText(pageLines, signerSlot.xCenter, signerSlot.y)
                  if (!hasExistingName || (typeof placement.nameX === "number" && typeof placement.nameY === "number")) {
                    const formattedName = toTitleCase(signerName)
                    const nameFontSize = 13
                    const nameWidth = signerNameFont.widthOfTextAtSize(formattedName, nameFontSize)
                    originalPages.getPage(pageIndex).drawText(formattedName, {
                      x: signerSlot.xCenter - nameWidth / 2,
                      y: signerSlot.y,
                      size: nameFontSize,
                      font: signerNameFont,
                      color: rgb(0, 0, 0),
                    })
                  }
                }

                if (placement.showChucVu === true) {
                  const chucVuText = placement.chucVuText || await getStaffChucVu(factoryId, signerUserId, placement.chucVuKey)
                  if (chucVuText && chucVuText.trim()) {
                    const cvFontSize = 13
                    const cvWidth = signerNameFont.widthOfTextAtSize(chucVuText.trim(), cvFontSize)
                    const cvXCenter = typeof placement.chucVuX === "number"
                      ? placement.chucVuX + (placement.chucVuWidth ?? 100) / 2
                      : (typeof placement.nameX === "number" ? placement.nameX + (placement.nameWidth ?? 100) / 2 : placement.x + placement.width / 2)
                    const cvY = typeof placement.chucVuY === "number"
                      ? placement.chucVuY
                      : (typeof placement.nameY === "number" ? placement.nameY + (placement.nameHeight ?? 20) + 2 : Math.max(0, placement.y - 36))

                    originalPages.getPage(pageIndex).drawText(chucVuText.trim(), {
                      x: cvXCenter - cvWidth / 2,
                      y: cvY,
                      size: cvFontSize,
                      font: signerNameFont,
                      color: rgb(0, 0, 0),
                    })
                  }
                }

                if (prefixText && placement.showPrefix && typeof placement.prefixX === "number" && typeof placement.prefixY === "number") {
                  originalPages.getPage(pageIndex).drawText(prefixText, {
                    x: placement.prefixX,
                    y: placement.prefixY,
                    size: 10,
                    font: signerNameFont,
                    color: rgb(0, 0, 0),
                  })
                }

                // Nhúng các bản sao chữ ký (clone) của signer này nếu có
                if (placement.extraPlacements?.length) {
                  const extraSignerName = signerNames.get(signerUserId)?.trim()
                  for (const extraP of placement.extraPlacements) {
                    const extraPageIndex = (extraP.page ?? 1) - 1
                    if (extraPageIndex < 0 || extraPageIndex >= originalPages.getPageCount()) continue
                    try {
                      if (sigImg && extraP.showSignature !== false) {
                        const embedded = await originalPages.embedPng(sigImg).catch(() => originalPages!.embedJpg(sigImg))
                        originalPages.getPage(extraPageIndex).drawImage(embedded, {
                          x: extraP.x,
                          y: extraP.y,
                          width: extraP.width,
                          height: extraP.height,
                          opacity: 0.92,
                        })
                      }
                      if (extraSignerName && extraP.showSignerName !== false) {
                        const extraSlot = computeNameSlot(extraP as SignPlacement, ISO_SIGNER_NAME_STYLE)
                        const formattedExtraName = toTitleCase(extraSignerName)
                        const nameFontSize = 13
                        const nameWidth = signerNameFont.widthOfTextAtSize(formattedExtraName, nameFontSize)
                        originalPages.getPage(extraPageIndex).drawText(formattedExtraName, {
                          x: extraSlot.xCenter - nameWidth / 2,
                          y: extraSlot.y,
                          size: nameFontSize,
                          font: signerNameFont,
                          color: rgb(0, 0, 0),
                        })
                      }
                      if (extraP.showChucVu === true) {
                        const extraCvText = extraP.chucVuText || await getStaffChucVu(factoryId, signerUserId, extraP.chucVuKey)
                        if (extraCvText && extraCvText.trim()) {
                          const cvFontSize = 13
                          const cvWidth = signerNameFont.widthOfTextAtSize(extraCvText.trim(), cvFontSize)
                          const cvXCenter = typeof extraP.chucVuX === "number"
                            ? extraP.chucVuX + (extraP.chucVuWidth ?? 100) / 2
                            : (typeof extraP.nameX === "number" ? extraP.nameX + (extraP.nameWidth ?? 100) / 2 : extraP.x + extraP.width / 2)
                          const cvY = typeof extraP.chucVuY === "number"
                            ? extraP.chucVuY
                            : (typeof extraP.nameY === "number" ? extraP.nameY + (extraP.nameHeight ?? 20) + 2 : Math.max(0, extraP.y - 36))

                          originalPages.getPage(extraPageIndex).drawText(extraCvText.trim(), {
                            x: cvXCenter - cvWidth / 2,
                            y: cvY,
                            size: cvFontSize,
                            font: signerNameFont,
                            color: rgb(0, 0, 0),
                          })
                        }
                      }
                    } catch (extraErr) {
                      sigEmbedErrors.push({ userId: signerUserId, error: extraErr instanceof Error ? extraErr.message : String(extraErr) })
                    }
                  }
                }
              } catch (err) {
                sigEmbedErrors.push({ userId: signerUserId, error: err instanceof Error ? err.message : String(err) })
              }
            }

            didApplyStamping = true
          }
        }
      } else {
        console.error("[generate-pdf] cannot resolve storagePath from file_goc_url:", fileGocUrl)
      }
    }

    if (!originalPages && fileGocUrl) {
      try {
        const fallbackRes = await fetch(fileGocUrl, { cache: "no-store" })
        if (!fallbackRes.ok) {
          downloadErrors.push(`fetch(fileGocUrl): HTTP ${fallbackRes.status}`)
        } else {
          const fallbackBytes = await fallbackRes.arrayBuffer()
          downloadedByteLength = fallbackBytes.byteLength
          const fallbackForTextScan = cloneArrayBuffer(fallbackBytes)
          const fallbackForPdfLib = cloneArrayBuffer(fallbackBytes)
          originalPdfBytesForTextScan = cloneArrayBuffer(fallbackBytes)
          linesByPage = await extractTextLinesByPage(fallbackForTextScan)
          try {
            originalPages = await PDFDocument.load(fallbackForPdfLib)
            console.log("[generate-pdf] fallback load page count:", originalPages.getPageCount())
          } catch (fallbackLoadErr) {
            const fallbackMsg = fallbackLoadErr instanceof Error ? fallbackLoadErr.message : String(fallbackLoadErr)
            if (!pdfLoadError) pdfLoadError = fallbackMsg
            console.warn("[generate-pdf] fallback PDFDocument.load failed:", fallbackMsg)
          }
        }
      } catch (fallbackErr) {
        downloadErrors.push(`fetch(fileGocUrl): ${fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr)}`)
      }
    }

    if (originalPages && !didApplyStamping) {
      let stampFont: PDFFont
      let signerNameFont: PDFFont
      try {
        if (signerNameFontBytes) {
          stampFont = await embedViFont(originalPages, signerNameFontBytes)
          signerNameFont = stampFont
        } else {
          stampFont = await embedViFont(originalPages, viFontBytes)
          signerNameFont = stampFont
        }
      } catch (fontErr) {
        return NextResponse.json(
          { error: "Font tiếng Việt không hợp lệ: " + (fontErr instanceof Error ? fontErr.message : String(fontErr)) },
          { status: 500 },
        )
      }

      metaResult = await fillMetadataPlaceholders(
        originalPages,
        originalPdfBytesForTextScan ?? new ArrayBuffer(0),
        doc,
        stampFont,
        qrBuffer,
        manualQrPlacement,
        maTl,
        lsStr,
        dateStr,
        statusText,
        effectiveSkipTagLabels,
        (doc.chon_quy_trinh as string | null) ?? null,
        signFileKind,
        shouldFillAuxBodyValues,
      )
      // Vẽ footer fallback, bỏ qua trang đã được fillMetadataPlaceholders xử lý
      if (!metaResult.error && signFileKind === "main" && docIsConVal) {
        drawFooterOnAllPages(
          originalPages,
          stampFont,
          buildFooterValue(maTl, lsStr, dateStr || "Ngày hiệu lực", statusText),
          new Set(metaResult.footerFilledPages),
        )
      }
      if (shouldStampQr && manualQrPlacement && !metaResult.filled.includes("QR")) {
        try {
          const qrImgFallback = await originalPages.embedPng(qrBuffer)
          if (manualQrPlacement.allPages) {
            for (let pIdx = 0; pIdx < originalPages.getPageCount(); pIdx++) {
              originalPages.getPage(pIdx).drawImage(qrImgFallback, {
                x: manualQrPlacement.x,
                y: manualQrPlacement.y,
                width: manualQrPlacement.width,
                height: manualQrPlacement.height,
              })
            }
          } else {
            const qrPageIndex = (manualQrPlacement.page ?? 1) - 1
            if (qrPageIndex >= 0 && qrPageIndex < originalPages.getPageCount()) {
              originalPages.getPage(qrPageIndex).drawImage(qrImgFallback, {
                x: manualQrPlacement.x,
                y: manualQrPlacement.y,
                width: manualQrPlacement.width,
                height: manualQrPlacement.height,
              })
            }
          }
        } catch { /* bỏ qua nếu embed thất bại */ }
      }

      for (const { signerUserId, placement } of allPlacements) {
        if (!signerUserId || !placement) continue
        // Hồ sơ chỉ đóng QR/footer (không vẽ chữ ký/tên/chức vụ/bản sao) ⇒ bỏ qua, không báo thiếu ảnh chữ ký giả.
        if (
          placement.showSignature === false &&
          placement.showSignerName === false &&
          placement.showChucVu !== true &&
          !placement.extraPlacements?.length
        ) {
          continue
        }
        const pageIndex = placement.page - 1
        if (pageIndex < 0 || pageIndex >= originalPages.getPageCount()) {
          pageOutOfRangeFor.push(signerUserId)
          continue
        }

        const sigImg = await getSignatureImage(factoryId, signerUserId)
        if (!sigImg) {
          sigImgNullFor.push(signerUserId)
          continue
        }

        try {
          if (placement.showSignature !== false) {
            const embedded = await originalPages.embedPng(sigImg).catch(() => originalPages!.embedJpg(sigImg))
            originalPages.getPage(pageIndex).drawImage(embedded, {
              x: placement.x,
              y: placement.y,
              width: placement.width,
              height: placement.height,
              opacity: 0.92,
            })
          }

          const signerName = signerNames.get(signerUserId)?.trim()
          if (signerName && placement.showSignerName !== false) {
            const pageLines = linesByPage[pageIndex] ?? []
            const signerSlot = computeNameSlot(placement, ISO_SIGNER_NAME_STYLE)
            const hasExistingName = findNearbyText(pageLines, signerSlot.xCenter, signerSlot.y)
            if (!hasExistingName || (typeof placement.nameX === "number" && typeof placement.nameY === "number")) {
              const formattedName = toTitleCase(signerName)
              const nameFontSize = 13
              const nameWidth = signerNameFont.widthOfTextAtSize(formattedName, nameFontSize)
              originalPages.getPage(pageIndex).drawText(formattedName, {
                x: signerSlot.xCenter - nameWidth / 2,
                y: signerSlot.y,
                size: nameFontSize,
                font: signerNameFont,
                color: rgb(0, 0, 0),
              })
            }
          }

          if (placement.showChucVu === true) {
            const chucVuText = placement.chucVuText || await getStaffChucVu(factoryId, signerUserId, placement.chucVuKey)
            if (chucVuText && chucVuText.trim()) {
              const cvFontSize = 13
              const cvWidth = signerNameFont.widthOfTextAtSize(chucVuText.trim(), cvFontSize)
              const cvXCenter = typeof placement.chucVuX === "number"
                ? placement.chucVuX + (placement.chucVuWidth ?? 100) / 2
                : (typeof placement.nameX === "number" ? placement.nameX + (placement.nameWidth ?? 100) / 2 : placement.x + placement.width / 2)
              const cvY = typeof placement.chucVuY === "number"
                ? placement.chucVuY
                : (typeof placement.nameY === "number" ? placement.nameY + (placement.nameHeight ?? 20) + 2 : Math.max(0, placement.y - 36))

              originalPages.getPage(pageIndex).drawText(chucVuText.trim(), {
                x: cvXCenter - cvWidth / 2,
                y: cvY,
                size: cvFontSize,
                font: signerNameFont,
                color: rgb(0, 0, 0),
              })
            }
          }

          if (prefixText && placement.showPrefix && typeof placement.prefixX === "number" && typeof placement.prefixY === "number") {
            originalPages.getPage(pageIndex).drawText(prefixText, {
              x: placement.prefixX,
              y: placement.prefixY,
              size: 10,
              font: signerNameFont,
              color: rgb(0, 0, 0),
            })
          }

          if (placement?.extraPlacements?.length) {
            const extraSignerName = signerNames.get(signerUserId)?.trim()
            for (const extraP of placement.extraPlacements) {
              const extraPageIndex = extraP.page - 1
              if (extraPageIndex < 0 || extraPageIndex >= originalPages.getPageCount()) continue
              try {
                if (sigImg && extraP.showSignature !== false) {
                  const embedded = await originalPages.embedPng(sigImg).catch(() => originalPages!.embedJpg(sigImg))
                  originalPages.getPage(extraPageIndex).drawImage(embedded, {
                    x: extraP.x,
                    y: extraP.y,
                    width: extraP.width,
                    height: extraP.height,
                    opacity: 0.92,
                  })
                }
                if (extraSignerName && extraP.showSignerName !== false) {
                  const extraSlot = computeNameSlot(extraP as SignPlacement, ISO_SIGNER_NAME_STYLE)
                  const formattedExtraName = toTitleCase(extraSignerName)
                  const nameFontSize = 13
                  const nameWidth = signerNameFont.widthOfTextAtSize(formattedExtraName, nameFontSize)
                  originalPages.getPage(extraPageIndex).drawText(formattedExtraName, {
                    x: extraSlot.xCenter - nameWidth / 2,
                    y: extraSlot.y,
                    size: nameFontSize,
                    font: signerNameFont,
                    color: rgb(0, 0, 0),
                  })
                }
                if (extraP.showChucVu === true) {
                  const extraCvText = extraP.chucVuText || await getStaffChucVu(factoryId, signerUserId, extraP.chucVuKey)
                  if (extraCvText && extraCvText.trim()) {
                    const cvFontSize = 13
                    const cvWidth = signerNameFont.widthOfTextAtSize(extraCvText.trim(), cvFontSize)
                    const cvXCenter = typeof extraP.chucVuX === "number"
                      ? extraP.chucVuX + (extraP.chucVuWidth ?? 100) / 2
                      : (typeof extraP.nameX === "number" ? extraP.nameX + (extraP.nameWidth ?? 100) / 2 : extraP.x + extraP.width / 2)
                    const cvY = typeof extraP.chucVuY === "number"
                      ? extraP.chucVuY
                      : (typeof extraP.nameY === "number" ? extraP.nameY + (extraP.nameHeight ?? 20) + 2 : Math.max(0, extraP.y - 36))

                    originalPages.getPage(extraPageIndex).drawText(extraCvText.trim(), {
                      x: cvXCenter - cvWidth / 2,
                      y: cvY,
                      size: cvFontSize,
                      font: signerNameFont,
                      color: rgb(0, 0, 0),
                    })
                  }
                }
              } catch { /* bỏ qua lỗi embed bản sao */ }
            }
          }
        } catch (err) {
          sigEmbedErrors.push({ userId: signerUserId, error: err instanceof Error ? err.message : String(err) })
        }
      }
      didApplyStamping = true
    }

    if (!originalPages || originalPages.getPageCount() === 0) {
      console.error("[generate-pdf] original PDF not loaded; aborting to avoid uploading blank PDF", {
        docId,
        hasFileGocUrl: !!fileGocUrl,
      })
      return NextResponse.json(
        {
          error: "Không tải được file PDF gốc để tạo PDF ký. Kiểm tra file_goc_url/storagePath trong log server.",
          diagnostics: {
            fileGocUrl,
            fileGocLoaded: false,
            resolvedStoragePath,
            downloadErrors,
            downloadedByteLength,
            pdfLoadError,
          },
        },
        { status: 500 },
      )
    }

    const finalDoc = await PDFDocument.create()

    const copiedOriginalPages = await finalDoc.copyPages(originalPages, originalPages.getPageIndices())
    copiedOriginalPages.forEach((copiedPage) => finalDoc.addPage(copiedPage))

    let signedPdfBytes: Buffer = Buffer.from(await finalDoc.save())

    // ── Niêm phong chữ ký số PAdES (Giai đoạn 2, 2026-09-08) ──
    // Sinh sẵn id dòng nhật ký TRƯỚC khi ký: link "xem bằng chứng xác minh" phủ trên con dấu phải
    // trỏ đúng trang xác thực, mà annotation đó lại phải nằm trong phần nội dung được PAdES ký —
    // không thể chờ insert log xong mới biết id.
    const logId = randomUUID()
    let padesSigIndex: number | null = null
    let padesError: string | null = null

    type StepLogEntry = {
      logId: string
      userId: string
      stepIndex: number
      action: string
      padesSigIndex?: number | null
      createdAt?: string
    }
    const stepLogs: StepLogEntry[] = []

    // CHỈ niêm phong ở bước PHÊ DUYỆT của FILE CHÍNH — 1 niêm phong duy nhất cho cả tài liệu:
    //  - Route này dựng lại file từ `file_goc_url` và vẽ lại chữ ký của cả 3 bước mỗi lượt ký,
    //    kết thúc bằng `create()` + `copyPages()` + `save()` — thao tác phẳng hoá file, xoá sạch
    //    mọi annotation/chữ ký số của lượt trước. Nhúng ở bước soạn thảo/xem xét là vô nghĩa vì
    //    lượt sau sẽ xoá mất, đồng thời làm người xác thực hiểu nhầm chữ ký "biến mất".
    //  - File phụ soát xét (Phiếu yêu cầu thay đổi / Đề nghị soát xét) là tài liệu bổ trợ, không
    //    phải bản có hiệu lực. Quan trọng hơn: chúng lưu ở CỘT URL KHÁC, trong khi trang xác thực
    //    tra theo `doc_id` rồi tải `file_signed_pdf_url` — niêm phong file phụ sẽ tạo dòng log
    //    trỏ nhầm sang file chính khi xác thực.
    const shouldSealPades = action === "phe_duyet" && signFileKind === "main"

    if (shouldSealPades) {
      if (!hasPadesRootCa()) {
        padesError =
          "Chưa cấu hình SIGN_PADES_ROOT_CA_CERT_PEM / SIGN_PADES_ROOT_CA_KEY_PEM trên môi trường này"
      } else {
        try {
          const linkGroups: VerifyLinkGroup[] = []
          const pageCount = finalDoc.getPageCount()

          allPlacements.forEach((entry, idx) => {
            if (!entry.signerUserId || !entry.placement) return
            const isFinalStep = idx === allPlacements.length - 1
            const stepLogId = isFinalStep ? logId : randomUUID()
            const actionName = isFinalStep ? "phe_duyet" : (idx === 0 ? "soan_thao" : "xem_xet")
            stepLogs.push({
              logId: stepLogId,
              userId: entry.signerUserId,
              stepIndex: idx + 1,
              action: actionName,
              padesSigIndex: isFinalStep ? 0 : null,
              createdAt: entry.createdAt,
            })

            const targets: VerifyLinkTarget[] = []
            const p = entry.placement
            const pageIdx = p.page - 1
            if (pageIdx >= 0 && pageIdx < pageCount) {
              targets.push({
                pageIndex: pageIdx,
                x: p.x,
                y: p.y,
                width: p.width,
                height: p.height,
              })
            }
            for (const extra of p.extraPlacements ?? []) {
              const extraIdx = (extra.page ?? 1) - 1
              if (extraIdx >= 0 && extraIdx < pageCount) {
                targets.push({
                  pageIndex: extraIdx,
                  x: extra.x,
                  y: extra.y,
                  width: extra.width,
                  height: extra.height,
                })
              }
            }
            if (targets.length > 0) {
              linkGroups.push({
                targets,
                url: `${APP_URL}/van-ban-verify/${stepLogId}`,
              })
            }
          })

          // Tên trên chứng thư = người phê duyệt (người đang gọi route ở bước này).
          // Email: dùng ĐÚNG email nội bộ dạng `username@auth...` (chắc chắn ASCII, hợp chuẩn
          // IA5String của attribute `emailAddress`) — không đưa mã/tên tài liệu có dấu tiếng Việt
          // vào chứng thư, xem cảnh báo trong `issueLeafCertificate` của pades.ts.
          const sealSignerName = signerNames.get(userId)?.trim() || "Nguoi phe duyet"
          signedPdfBytes = await sealPdfWithVerifyLinks(
            signedPdfBytes,
            linkGroups,
            sealSignerName,
            (profileData?.auth_email as string) || "",
          )
          // File được dựng lại từ đầu mỗi lượt ⇒ luôn có đúng 1 chữ ký PAdES, index luôn là 0.
          padesSigIndex = 0
        } catch (err) {
          // Best-effort tuyệt đối: mất lớp chữ ký số KHÔNG được chặn luồng phê duyệt nghiệp vụ.
          padesSigIndex = null
          padesError = err instanceof Error ? err.message : "Lỗi không xác định khi nhúng chữ ký số"
        }
      }
    }

    // Vá bảo mật 2026-08-27 (Giai đoạn 0 mục 2): hash tính NGAY sau khi ký, TRƯỚC khi upload —
    // chứng minh nội dung file lúc lưu vào doc_approval_log khớp đúng file thật đã ký, không
    // phải file có thể bị thay đổi giữa lúc ký và lúc audit.
    const signedContentHash = computeIntegrityHash(signedPdfBytes)
    const namePrefix = sanitizeOutputName(`${maTl} ${String(doc.ten_tai_lieu || "tai_lieu")}`)
    const outputPath = `${factoryId}/iso/signed/${namePrefix}_${signFileKind}_signed_${Date.now()}.pdf`
    const { error: uploadErr } = await supabaseAdmin.storage
      .from("iso-documents")
      .upload(outputPath, signedPdfBytes, { contentType: "application/pdf", upsert: true })

    if (uploadErr) {
      console.error("[generate-pdf] upload failed:", uploadErr.message)
      return NextResponse.json({ error: "Upload PDF lỗi: " + uploadErr.message }, { status: 500 })
    }

    const { data: urlData } = supabaseAdmin.storage
      .from("iso-documents")
      .getPublicUrl(outputPath)

    console.log("[generate-pdf] upload OK - public URL:", urlData.publicUrl)

    // Lưu file phụ soát xét vào cột _signed_ để giữ nguyên URL gốc (tránh tích lũy QR)
    const updateUrlPayload =
      signFileKind === "change_request"
        ? { file_phieu_yeu_cau_thay_doi_signed_url: urlData.publicUrl }
        : signFileKind === "review_request"
          ? { file_de_nghi_soat_xet_signed_url: urlData.publicUrl }
          : { file_signed_pdf_url: urlData.publicUrl }

    const { error: updateUrlErr } = await supabaseAdmin
      .from("iso_documents")
      .update(updateUrlPayload)
      .eq("id", docId)
    if (updateUrlErr) {
      console.error("[generate-pdf] DB update file_signed_pdf_url failed:", updateUrlErr.message)
      return NextResponse.json({ error: "Lưu URL PDF thất bại: " + updateUrlErr.message }, { status: 500 })
    }
    console.log("[generate-pdf] DB update OK - docId:", docId)

    // Ghi nhận nhật ký phê duyệt cho từng bước ký
    if (stepLogs.length > 0) {
      for (const sLog of stepLogs) {
        const row = {
          id: sLog.logId,
          factory_id: factoryId,
          doc_id: docId,
          doc_type: docType,
          user_id: sLog.userId,
          action: sLog.action,
          buoc_ky: sLog.stepIndex,
          content_hash: signedContentHash,
          created_at: sLog.createdAt || new Date().toISOString(),
          ip_address: req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || "",
          user_agent: req.headers.get("user-agent") || "",
        }
        const { error: logErr } = await supabaseAdmin
          .from("doc_approval_log")
          .insert({ ...row, pades_sig_index: sLog.padesSigIndex, pades_error: sLog.padesSigIndex !== null ? padesError : null })
        if (logErr) {
          await supabaseAdmin.from("doc_approval_log").insert(row)
        }
      }
    } else {
      const baseLogRow = {
        id: logId,
        factory_id: factoryId,
        doc_id: docId,
        doc_type: docType,
        user_id: userId,
        action: "generate_pdf",
        content_hash: signedContentHash,
        ip_address: req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || "",
        user_agent: req.headers.get("user-agent") || "",
      }
      const { error: logErr } = await supabaseAdmin
        .from("doc_approval_log")
        .insert({ ...baseLogRow, pades_sig_index: padesSigIndex, pades_error: padesError })
      if (logErr) {
        await supabaseAdmin.from("doc_approval_log").insert(baseLogRow)
      }
    }

    const bodySignaturesEmbedded = allPlacements.filter((entry) => entry.signerUserId && entry.placement).length
    const signerNameResolved = allPlacements
      .filter((entry) => !!entry.signerUserId)
      .map((entry) => ({
        userId: entry.signerUserId as string,
        name: signerNames.get(entry.signerUserId as string) || "",
      }))
    const signerImagePath = allPlacements
      .filter((entry) => !!entry.signerUserId)
      .map((entry) => ({
        userId: entry.signerUserId as string,
        storagePath: `signatures/${factoryId}/${entry.signerUserId as string}/chu_ky.png`,
      }))

    return NextResponse.json({
      ok: true,
      signedPdfUrl: urlData.publicUrl,
      storagePath: outputPath,
      metaFilled: metaResult.filled,
      metaNotFound: metaResult.notFound,
      metaMismatched: metaResult.mismatched,
      diagnostics: {
        fileGocLoaded: !!originalPages,
        placementSaved: !!(signFileKind === "main" && currentSignerKey && signaturePlacement),
        fileKind: signFileKind,
        placementColumnsExist: !placementLoadErr,
        bodySignaturesEmbedded,
        allPlacementsRaw: allPlacements.map((entry) => ({
          userId: entry.signerUserId,
          hasPlacement: !!entry.placement,
        })),
        signerNameResolved,
        signerImagePath,
        sigImgLoadFailed: sigImgNullFor,
        sigImgMissingNames: [...new Set(sigImgNullFor)].map((id) => signerNames.get(id) || id),
        pageOutOfRangeNames: [...new Set(pageOutOfRangeFor)].map((id) => signerNames.get(id) || id),
        sigEmbedErrors,
        metaFillError: metaResult.error ?? null,
      },
    })
  } catch (err) {
    console.error("[generate-pdf] unhandled error:", err instanceof Error ? err.message : err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi server" },
      { status: 500 },
    )
  }
}
