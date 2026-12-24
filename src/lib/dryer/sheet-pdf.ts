/**
 * Phiếu lò sấy Mủ tạp: F05 "Theo dõi cán sấy" và F13 "Kiểm tra thiết bị đo", song ngữ Khmer – Việt. CHỈ chạy ở trình duyệt.
 * jsPDF không ghép được chữ Khmer ⇒ vẽ từng trang bằng Canvas rồi ghép ảnh vào PDF (như F01 / F02).
 * Dữ liệu lấy từ `dryer_shifts` (chụp lúc kết thúc ca), không tính lại.
 */
import QRCode from "qrcode"
import { FACTORY_TIME_ZONE } from "@/lib/date-utils"
import { appAbsoluteUrl, buildSnapshotVerifyUrl, drawApprovalStampCanvas, type ApprovalStamp } from "@/lib/pdf-approval-stamp"
import { type DryerGate, type DryerStop, type F05Row, type F13Row } from "./pacing"

export const DRYER_DOC_CODE = { F05: "NMCB-QT01-F05", F13: "NMCB-QT01-F13" } as const

type SheetBase = {
  factoryName: string
  factoryKhmer: string | null
  /** YYYY-MM-DD */
  ngaySx: string
  ca: string
  caTruong: string | null
  approval?: ApprovalStamp | null
}
export type F05Model = SheetBase & {
  rows: F05Row[]
  gates: DryerGate[]
  /** "2303cs-D" ⇒ ngăn nguồn + chủng loại của kiện */
  kiens: Record<string, { ngan: string; csr: string }>
}
export type F13Model = SheetBase & { rows: F13Row[]; mau: { fe: string; nonfe: string; sus: string } }

const SCALE = 3
const FONT = `"Times New Roman", Times, "NotoSansKhmer", "Khmer OS", serif`
const LINE = "#1f2937"
const RED = "#dc2626"
const GREY = "#6b7280"
const MX = 36
const BOTTOM = 54

const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: FACTORY_TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
const hm = (at: number) => timeFmt.format(at)
const dec = (v: number, n = 2) => v.toFixed(n).replace(".", ",")
const vnDate = (iso: string) => iso.split("-").reverse().join("/")
const minutes = (ms: number) => String(Math.round(ms / 6000) / 10).replace(".", ",")

let fontReady: Promise<void> | null = null
function ensureKhmerFont(): Promise<void> {
  fontReady ??= new FontFace("NotoSansKhmer", "url(/fonts/NotoSansKhmer-Regular.ttf)").load()
    .then((f) => { document.fonts.add(f) })
    .catch(() => undefined) // thiếu font ⇒ dùng font hệ thống
  return fontReady
}

type Align = "left" | "center"
type Cell = { t: string; color?: string; bold?: boolean }
type Col<R> = { w: number; km: string; vi: string; group?: { km: string; vi: string }; align?: Align; get: (r: R) => Cell | string }

class Painter {
  pages: HTMLCanvasElement[] = []
  ctx!: CanvasRenderingContext2D
  y = 0
  readonly w: number
  readonly h: number

  constructor(readonly landscape: boolean) {
    this.w = landscape ? 1123 : 794
    this.h = landscape ? 794 : 1123
    this.newPage()
  }
  get cw() { return this.w - MX * 2 }

  newPage() {
    const c = document.createElement("canvas")
    c.width = this.w * SCALE
    c.height = this.h * SCALE
    const ctx = c.getContext("2d")
    if (!ctx) throw new Error("Trình duyệt không hỗ trợ vẽ phiếu")
    ctx.scale(SCALE, SCALE)
    ctx.fillStyle = "#fff"
    ctx.fillRect(0, 0, this.w, this.h)
    ctx.textBaseline = "middle"
    this.pages.push(c)
    this.ctx = ctx
    this.y = 32
  }
  fits(h: number) { return this.y + h <= this.h - BOTTOM }
  width(t: string, size: number, bold = false) {
    this.ctx.font = `${bold ? "bold " : ""}${size}px ${FONT}`
    return this.ctx.measureText(t).width
  }
  /** Một dòng, tự thu chữ cho vừa `max` */
  text(t: string, x: number, y: number, size: number, o: { bold?: boolean; color?: string; align?: CanvasTextAlign; max?: number } = {}) {
    let s = size
    while (o.max && s > 6 && this.width(t, s, o.bold) > o.max) s -= 0.5
    this.width(t, s, o.bold)
    this.ctx.fillStyle = o.color ?? "#000"
    this.ctx.textAlign = o.align ?? "left"
    this.ctx.fillText(t, x, y)
  }
  wrap(t: string, max: number, size: number, bold = false): string[] {
    const out: string[] = []
    for (const word of t.split(/\s+/).filter(Boolean)) {
      const last = out[out.length - 1]
      if (last != null && this.width(`${last} ${word}`, size, bold) <= max) out[out.length - 1] = `${last} ${word}`
      else out.push(word)
    }
    return out
  }
  rect(x: number, y: number, w: number, h: number, fill?: string) {
    if (fill) {
      this.ctx.fillStyle = fill
      this.ctx.fillRect(x, y, w, h)
    }
    this.ctx.strokeStyle = LINE
    this.ctx.lineWidth = 0.8
    this.ctx.strokeRect(x, y, w, h)
  }
  /** Khmer trên, Việt dưới, giữa ô */
  bi(km: string, vi: string, x: number, y: number, w: number, h: number) {
    const one = h < HEAD_H // ô thấp: mỗi thứ tiếng 1 dòng, tự thu chữ
    const a = one ? [km].filter(Boolean) : this.wrap(km, w - 6, 10)
    const b = one ? [vi] : this.wrap(vi, w - 6, 10.5, true)
    let cy = y + h / 2 - ((a.length + b.length) * 13) / 2 + 6.5
    for (const l of a) { this.text(l, x + w / 2, cy, 10, { align: "center", max: w - 4 }); cy += 13 }
    for (const l of b) { this.text(l, x + w / 2, cy, 10.5, { align: "center", bold: true, max: w - 4 }); cy += 13 }
  }
}

const HEAD_H = 66
const SIZE = 11

function table<R>(p: Painter, cols: Col<R>[], rows: R[]) {
  const total = cols.reduce((n, c) => n + c.w, 0)
  const ws = cols.map((c) => (c.w / total) * p.cw)
  const xs = ws.map((_, i) => MX + ws.slice(0, i).reduce((a, b) => a + b, 0))
  const head = () => {
    for (let i = 0; i < cols.length; i++) {
      const g = cols[i].group
      if (!g) {
        p.rect(xs[i], p.y, ws[i], HEAD_H, "#f1f5f9")
        p.bi(cols[i].km, cols[i].vi, xs[i], p.y, ws[i], HEAD_H)
        continue
      }
      if (cols[i - 1]?.group === g) continue
      let j = i
      while (cols[j + 1]?.group === g) j++
      const w = xs[j] + ws[j] - xs[i]
      p.rect(xs[i], p.y, w, HEAD_H / 2, "#f1f5f9")
      p.bi(g.km, g.vi, xs[i], p.y, w, HEAD_H / 2)
      for (let k = i; k <= j; k++) {
        p.rect(xs[k], p.y + HEAD_H / 2, ws[k], HEAD_H / 2, "#f1f5f9")
        p.bi(cols[k].km, cols[k].vi, xs[k], p.y + HEAD_H / 2, ws[k], HEAD_H / 2)
      }
    }
    p.y += HEAD_H
  }
  head()
  for (const r of rows) {
    const cells = cols.map((c) => { const v = c.get(r); return typeof v === "string" ? { t: v } as Cell : v })
    const lines = cells.map((c, i) => (cols[i].align === "left" ? p.wrap(c.t, ws[i] - 8, SIZE, c.bold) : [c.t]))
    const h = Math.max(19, Math.max(...lines.map((l) => l.length)) * 13 + 6)
    if (!p.fits(h)) {
      p.newPage()
      head()
    }
    cells.forEach((c, i) => {
      p.rect(xs[i], p.y, ws[i], h)
      const top = p.y + h / 2 - ((lines[i].length - 1) * 13) / 2
      const left = cols[i].align === "left"
      lines[i].forEach((l, n) => p.text(l, left ? xs[i] + 4 : xs[i] + ws[i] / 2, top + n * 13, SIZE,
        { align: left ? "left" : "center", max: ws[i] - 6, bold: c.bold, color: c.color }))
    })
    p.y += h
  }
}

async function heading(p: Painter, m: SheetBase, form: "F05" | "F13", km: string, vi: string): Promise<string> {
  const url = appAbsoluteUrl(`/dashboard/product/day/${m.ngaySx}?tab=${form}`)
  const qr = new Image()
  qr.src = await QRCode.toDataURL(url, { width: 300, margin: 1 })
  await qr.decode()
  p.ctx.drawImage(qr, p.w - MX - 54, 24, 54, 54)
  if (m.factoryKhmer) p.text(m.factoryKhmer, MX, p.y, 12)
  p.text(`NHÀ MÁY CHẾ BIẾN CAO SU ${m.factoryName.toUpperCase()}`, MX, p.y + 17, 12, { bold: true, max: p.cw - 70 })
  p.y += 46
  p.text(km, p.w / 2, p.y, 15, { align: "center", max: p.cw - 130 })
  p.text(vi, p.w / 2, p.y + 21, 16, { align: "center", bold: true, max: p.cw - 130 })
  p.y += 44
  if (!m.approval) {
    p.text("មិនទាន់អនុម័ត / BẢN CHƯA DUYỆT", p.w / 2, p.y - 4, 11, { align: "center", bold: true, color: RED })
    p.y += 14
  }
  return url
}

/** Các ô "nhãn: giá trị" chia đều 1 hàng */
function infoRow(p: Painter, items: [string, string][]) {
  const w = p.cw / items.length
  items.forEach(([label, value], i) => {
    const lw = p.width(`${label}: `, 12)
    p.text(`${label}: `, MX + i * w, p.y, 12)
    p.text(value, MX + i * w + lw, p.y, 12, { bold: true, max: w - lw - 8 })
  })
  p.y += 19
}

function notes(p: Painter, lines: string[]) {
  const all = lines.flatMap((l) => p.wrap(l, p.cw, 10.5))
  if (!p.fits(all.length * 14 + 8)) p.newPage()
  p.y += 12
  for (const l of all) { p.text(l, MX, p.y, 10.5); p.y += 14 }
}

async function finish(p: Painter, m: SheetBase, form: "F05" | "F13", url: string, verifyToken?: string | null): Promise<Uint8Array> {
  let link: { page: number; box: { x: number; y: number; w: number; h: number } } | null = null
  if (m.approval) {
    if (!p.fits(30)) p.newPage()
    link = { page: p.pages.length, box: drawApprovalStampCanvas(p.ctx, m.approval, p.w - MX, p.y + 14, FONT, "Phiếu đã được duyệt bởi") }
  }
  p.pages.forEach((c, i) => {
    p.ctx = c.getContext("2d")!
    p.text(DRYER_DOC_CODE[form], MX, p.h - 28, 11)
    p.text(`${i + 1}/${p.pages.length}`, p.w - MX, p.h - 28, 11, { align: "right" })
  })
  const { default: JsPDF } = await import("jspdf")
  const orientation = p.landscape ? "landscape" : "portrait"
  const doc = new JsPDF({ orientation, unit: "mm", format: "a4" })
  const [pw, ph] = p.landscape ? [297, 210] : [210, 297]
  p.pages.forEach((c, i) => {
    if (i) doc.addPage("a4", orientation)
    doc.addImage(c.toDataURL("image/jpeg", 0.8), "JPEG", 0, 0, pw, ph, undefined, "FAST")
  })
  if (link) {
    const k = pw / p.w
    doc.setPage(link.page)
    doc.link(link.box.x * k, link.box.y * k, link.box.w * k, link.box.h * k, { url: verifyToken ? buildSnapshotVerifyUrl(verifyToken) : url })
  }
  doc.setProperties({ title: `${form} ${vnDate(m.ngaySx)} Ca ${m.ca}` })
  return new Uint8Array(doc.output("arraybuffer"))
}

const REASON: Record<string, string> = { hu_may: "Hư máy", mat_dien: "Mất điện", cho_nl: "Chờ NL", doi_ca: "Đổi ca", khac: "" }
export function stopNote(s: DryerStop): string {
  const when = s.to == null ? `Ngưng từ ${hm(s.from)}` : `Ngưng ${hm(s.from)}–${hm(s.to)} (${Math.round((s.to - s.from) / 60_000)}′)`
  return `${when}: ${[REASON[s.reason ?? ""], s.assetName, s.note].filter(Boolean).join(" · ") || "—"}`
}

const lotsText = (r: F05Row) => (r.lots.length === 1 ? r.lots[0].lo : r.lots.map((l) => `${l.lo} (${l.banh})`).join(", "))
const noteText = (r: F05Row) => [
  r.banh < r.banhThung ? `Thùng ${r.banhThung} bành, ca này ${r.banh}` : "",
  ...r.stops.map(stopNote),
].filter(Boolean).join("; ")
const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].join(", ")

/**
 * `layout: "chot"` = cột đã thống nhất với người dùng (khổ ngang) · `"iso"` = đủ 15 cột của biểu mẫu giấy đang hiệu lực (khổ dọc);
 * "Tình trạng nguyên liệu" và "Tình trạng cốm" app chưa có dữ liệu ⇒ để trống, không tự điền.
 */
export async function buildF05PdfBytes(m: F05Model, layout: "chot" | "iso", verifyToken?: string | null): Promise<Uint8Array> {
  await ensureKhmerFont()
  const p = new Painter(layout === "chot")
  const url = await heading(p, m, "F05", "តាមដានអនុវត្តការងារកិននឹងសម្ងួត", "THEO DÕI CÁN SẤY CSR 10, 20")
  const info = (r: F05Row, key: "ngan" | "csr") => uniq(r.lots.map((l) => m.kiens[l.lo]?.[key] ?? ""))
  const first = m.gates[0]
  infoRow(p, [
    ["ថ្ងៃផលិត/ Ngày SX", vnDate(m.ngaySx)],
    ["វេន/ Ca", `${m.ca}${m.caTruong ? ` (${m.caTruong})` : ""}`],
    ["កម្ដៅសម្ងួត/ Nhiệt độ sấy", first ? `T1: ${first.t1}° · T2: ${first.t2}°` : "—"],
  ])
  infoRow(p, [
    ["ពេលវេលាសម្ងួត/ Thời gian sấy", first ? `${minutes(first.dryMs)} phút/thùng` : "—"],
    ["ធុង/ Số thùng", String(m.rows.length)],
    ["ដុំ/ Số bành", m.rows.reduce((n, r) => n + r.banh, 0).toLocaleString("vi-VN")],
  ])
  if (layout === "chot") {
    infoRow(p, [["កន្លែងរក្សាផ្ទុក/ Ngăn lưu", uniq(m.rows.flatMap((r) => r.lots.map((l) => m.kiens[l.lo]?.ngan ?? ""))) || "—"]])
    const mc = m.gates.map((g) => `${g.lo}-${g.kien}: ${g.mc2} · ${g.mc5}`).join("   |   ")
    for (const l of p.wrap(`កម្រាសជ័រ/ Bề dày tờ mủ MC2 · MC5 (mm):  ${mc || "—"}`, p.cw, 12)) { p.text(l, MX, p.y, 12); p.y += 17 }
  }
  p.y += 2

  // Lần KT thiết bị nằm ở thùng đầu tiên của kiện được kiểm
  const gateOf = new Map<number, DryerGate>()
  for (const g of m.gates) {
    const r = m.rows.find((x) => x.lots.some((l) => l.lo === `${g.lo}-${g.kien}`))
    if (r) gateOf.set(r.box, g)
  }
  const kg: Col<F05Row>["get"] = (r) => ({ t: dec(r.canLai), color: r.canLech ? RED : r.canDienSan ? GREY : "#000", bold: !r.canDienSan })
  const C = {
    so: { w: 30, km: "ឡាំង លេខ", vi: "Thùng số", get: (r) => String(r.so).padStart(2, "0") },
    vao: { w: 38, km: "ម៉ោង ចូលឡ", vi: "Giờ vào lò", get: (r) => hm(r.vao) },
    ra: { w: 38, km: "ម៉ោង ចេញឡ", vi: "Giờ ra lò", get: (r) => ({ t: hm(r.ra), bold: true }) },
    kgVi: { w: 40, km: "ទម្ងន់", vi: "Khối lượng /vỉ mủ", get: (r) => dec(r.kgVi, 1) },
    banh: { w: 38, km: "ចំនួនដុំ/ធុង", vi: "SL bành/ thùng", get: (r) => (r.banh < r.banhThung ? `${r.banh}/${r.banhThung}` : String(r.banh)) },
    can: { w: 40, km: "ថ្លឹងសាថ្មី", vi: "Cân lại bành mủ", get: kg },
    lo: { w: 92, km: "ឡូ", vi: "Lô TP", align: "left", get: lotsText },
    note: { w: 150, km: "កំណត់សម្គាល់", vi: "Ghi chú", align: "left", get: noteText },
  } satisfies Record<string, Col<F05Row>>
  const loi = (n: number, extra = "") => ({ t: `${n} lỗi${extra}`, color: RED, bold: true })
  const doKl = (r: F05Row) => (r.klLoi ? loi(r.klLoi, ` (${r.klMau.join(", ")})`) : "Đạt")

  if (layout === "chot") {
    table(p, [
      C.so, C.vao, C.ra, C.kgVi, C.banh,
      { w: 38, km: "ចំនួនពិនិត្យ", vi: "Số bành kiểm", get: (r) => String(r.soKiem) },
      C.can,
      { w: 42, km: "កាត់ត្រួតពិនិត្យ", vi: "Cắt kiểm tra", get: (r) => (r.catLoi ? loi(r.catLoi) : "Đạt") },
      { w: 62, km: "រកលោហៈ", vi: "Dò kim loại", get: doKl },
      { ...C.lo, w: 100 }, C.note,
    ], m.rows)
    notes(p, ["Cân lại: số IN ĐẬM là số trực ca nhập; số màu xám là số điền sẵn (trực ca không ghi nhận sai lệch); đỏ = ngoài dung sai."])
  } else {
    const day = { km: "កម្រាសជ័រម៉ាស៊ីនកិនទី", vi: "Bề dày tờ mủ" }
    const hang = { km: "ទំនិញគ្រោងទុក", vi: "Hạng dự kiến" }
    table(p, [
      { w: 46, km: "កន្លែងរក្សាផ្ទុក", vi: "Ngăn lưu", get: (r) => info(r, "ngan") },
      { w: 36, km: "ស្ថានភាពជ័រ", vi: "Tình trạng NL", get: () => "" },
      { w: 28, km: "", vi: "MC2", group: day, get: (r) => String(gateOf.get(r.box)?.mc2 ?? "") },
      { w: 28, km: "", vi: "MC5", group: day, get: (r) => String(gateOf.get(r.box)?.mc5 ?? "") },
      { w: 34, km: "ស្ថានភាពជ័រជិញ្ច្រាំ", vi: "Tình trạng cốm", get: () => "" },
      C.so, C.vao, C.ra, C.kgVi, C.banh, C.can,
      { w: 40, km: "កាត់ត្រួតពិនិត្យ", vi: "Cắt kiểm tra", get: (r) => (r.catLoi ? loi(r.catLoi) : "1") },
      { w: 40, km: "", vi: "CSR", group: hang, get: (r) => info(r, "csr") },
      { ...C.lo, km: "", w: 76, group: hang },
      { ...C.note, w: 104, get: (r) => [r.klLoi ? `Dò KL ${r.klLoi} bành (${r.klMau.join(", ")})` : "", noteText(r)].filter(Boolean).join("; ") },
    ], m.rows)
    notes(p, [
      "- ស្ថានភាពជ័រ/ Tình trạng nguyên liệu: Tốt (T) / Trung bình (TB) / Dẻo (D)   - ស្ថានភាពជ័រជិញ្ច្រាំ/ Tình trạng cốm: 1 cứng, 2 vừa, 3 mềm",
      "- កាត់ត្រួតពិនិត្យ/ Cắt bành mủ kiểm tra: 1 không sống, không tạp chất; 2 sống móc được, không tạp chất; 3 sống nhiều, không nhiễm tạp chất; 4 sống nhiều hoặc có nhiễm tạp chất (tách riêng)",
      "- Cân lại: số IN ĐẬM là số trực ca nhập; số màu xám là số điền sẵn; đỏ = ngoài dung sai.",
    ])
  }
  return finish(p, m, "F05", url, verifyToken)
}

export async function buildF13PdfBytes(m: F13Model, verifyToken?: string | null): Promise<Uint8Array> {
  await ensureKhmerFont()
  const p = new Painter(true)
  const url = await heading(p, m, "F13", "សៀវភៅត្រួតពិនិត្យ និងតាមដានឧបករណ៍វាស់", "SỔ KIỂM TRA THEO DÕI THIẾT BỊ ĐO")
  infoRow(p, [["ថ្ងៃផលិត/ Ngày SX", vnDate(m.ngaySx)], ["វេន/ Ca", `${m.ca}${m.caTruong ? ` (${m.caTruong})` : ""}`], ["ចំនួនដង/ Số lần kiểm", String(m.rows.length)]])
  p.y += 2
  const kl = { km: "តេស្តម៉ាស៊ីនរកលោហៈ", vi: "Test máy dò kim loại" }
  const ts = { km: "ត្រួតពិនិត្យប៉ារ៉ាម៉ែត្របច្ចេកទេស", vi: "Kiểm tra thông số kỹ thuật" }
  const ok = (v: boolean): Cell => (v ? { t: "Đạt" } : { t: "Không đạt", color: RED, bold: true })
  const num = (t: string, bad: boolean): Cell => (bad ? { t, color: RED, bold: true } : { t })
  table<F13Row>(p, [
    { w: 74, km: "ថ្ងៃ ម៉ោង", vi: "Ngày, giờ", get: (r) => `${vnDate(new Intl.DateTimeFormat("en-CA", { timeZone: FACTORY_TIME_ZONE }).format(r.at)).slice(0, 5)} ${hm(r.at)}` },
    { w: 70, km: "លេខឡូ", vi: "Số lô", get: (r) => ({ t: r.lo, bold: true }) },
    { w: 56, km: "", vi: `Fe ${m.mau.fe} mm`, group: kl, get: (r) => ok(r.fe) },
    { w: 66, km: "", vi: `Non-Fe ${m.mau.nonfe} mm`, group: kl, get: (r) => ok(r.nonfe) },
    { w: 66, km: "", vi: `SUS304 ${m.mau.sus} mm`, group: kl, get: (r) => ok(r.sus) },
    { w: 60, km: "ត្រួតពិនិត្យជញ្ជីង", vi: "Kiểm tra cân (kg)", get: (r) => num(dec(r.kg), r.bad.scale) },
    { w: 56, km: "សីតុណ្ហភាព", vi: "T1", group: ts, get: (r) => num(`${r.t1}°`, r.bad.t1) },
    { w: 56, km: "សីតុណ្ហភាព", vi: "T2", group: ts, get: (r) => num(`${r.t2}°`, r.bad.t2) },
    { w: 70, km: "រយៈពេលសម្ងួត", vi: "Thời gian sấy", group: ts, get: (r) => `${minutes(r.dryMs)}′` },
    { w: 110, km: "អ្នកត្រួតពិនិត្យ", vi: "Người kiểm tra", get: (r) => r.by },
  ], m.rows)
  notes(p, ["ភាពញឹកញាប់/ Tần suất kiểm tra: 1 lô / 1 lần trong mỗi ca. Chữ đỏ = không đạt hoặc ngoài dung sai."])
  return finish(p, m, "F13", url, verifyToken)
}
