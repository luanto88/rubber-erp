/**
 * Phiếu lò sấy: F05 (Mủ tạp) / F06 (Mủ nước) "Theo dõi cán sấy" và F13 "Kiểm tra thiết bị đo", song ngữ Khmer – Việt. CHỈ chạy ở trình duyệt.
 * jsPDF không ghép được chữ Khmer ⇒ vẽ từng trang bằng Canvas rồi ghép ảnh vào PDF (như F01 / F02).
 * 1 phiếu = 1 ngày sản xuất: 1 bảng, mỗi lần chốt ca là 1 khối có dải tên ca + tổng ca, cuối bảng là tổng ngày.
 * Dữ liệu lấy từ `dryer_shifts` (chụp lúc kết thúc ca), không tính lại.
 */
import QRCode from "qrcode"
import { FACTORY_TIME_ZONE } from "@/lib/date-utils"
import { appAbsoluteUrl, buildSnapshotVerifyUrl, drawApprovalStampCanvas, type ApprovalStamp } from "@/lib/pdf-approval-stamp"
import { DRYER_DOC_CODE, DRYER_SHEETS, dryerSheetPath, type DryerSheetForm, type SheetNgan } from "./sheet-doc"
import { hangOf, packBad, packMaxTemp, THAM_CU, type F07Lot, type PackCheck } from "./pack"
import { muongName, type F06Row } from "./trough"
import { checkCount, COM_VUA, type DryerStop, type F05Row, type F13Row } from "./pacing"

type SheetBase = {
  factoryName: string
  factoryKhmer: string | null
  /** YYYY-MM-DD */
  ngaySx: string
  approval?: ApprovalStamp | null
}
type LineRow = F05Row & Partial<Pick<F06Row, "muong">>
type SheetShift = { ca: string; lan: number; caTruong: string | null }
export type F05Model = SheetBase & {
  shifts: (SheetShift & { f05: F05Row[] })[]
  banhMacDinh: number
  /** `lots[].key` + "-" + kiện ⇒ ngăn nguồn */
  ngans: Record<string, SheetNgan>
}
export type F06Model = SheetBase & {
  shifts: (SheetShift & { f05: LineRow[]; f13: F13Row[] })[]
  mc3?: [number, number]
  /** Bành / thùng mặc định của từng loại bành */
  capByBale?: Record<string, number>
}
export type F13Model = SheetBase & {
  shifts: (SheetShift & { f13: F13Row[] })[]
  mau: { fe: string; nonfe: string; sus: string }
  mc2: [number, number]
  mc5: [number, number]
  /** Mủ nước: chỉ đo ở máy cán số 3 */
  mc3?: [number, number]
}

export type F07Model = Pick<F13Model, keyof SheetBase | "mc3"> & { f07: (F07Lot & { caTruong: string | null })[] }

const SCALE = 3
const FONT = `"Times New Roman", Times, "NotoSansKhmer", "Khmer OS", serif`
const LINE = "#1f2937"
const RED = "#dc2626"
const BAND = "#e2e8f0"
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
/** `full` = chữ in khi dòng này đứng đầu trang (thay cho dấu ") */
type Cell = { t: string; full?: string; color?: string; bold?: boolean; italic?: boolean }
/** `band` = các dòng chữ trong dải đầu khối, dòng 1 in đậm */
type Block<R> = { band: string[]; rows: R[] }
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
  width(t: string, size: number, bold = false, italic = false) {
    this.ctx.font = `${italic ? "italic " : ""}${bold ? "bold " : ""}${size}px ${FONT}`
    return this.ctx.measureText(t).width
  }
  /** Một dòng, tự thu chữ cho vừa `max` */
  text(t: string, x: number, y: number, size: number, o: { bold?: boolean; italic?: boolean; color?: string; align?: CanvasTextAlign; max?: number } = {}) {
    let s = size
    while (o.max && s > 6 && this.width(t, s, o.bold, o.italic) > o.max) s -= 0.5
    this.width(t, s, o.bold, o.italic)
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

function table<R>(p: Painter, cols: Col<R>[], blocks: Block<R>[]) {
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
  const row = (r: R) => {
    const cells = cols.map((c) => { const v = c.get(r); return typeof v === "string" ? { t: v } as Cell : v })
    const layout = () => cells.map((c, i) => (cols[i].align === "left" ? p.wrap(c.t, ws[i] - 8, SIZE, c.bold) : [c.t]))
    const heightOf = (ls: string[][]) => Math.max(19, Math.max(...ls.map((l) => l.length)) * 13 + 6)
    let lines = layout()
    let h = heightOf(lines)
    if (!p.fits(h)) {
      p.newPage()
      head()
      for (const c of cells) if (c.full) c.t = c.full
      lines = layout()
      h = heightOf(lines)
    }
    cells.forEach((c, i) => {
      p.rect(xs[i], p.y, ws[i], h)
      const top = p.y + h / 2 - ((lines[i].length - 1) * 13) / 2
      const left = cols[i].align === "left"
      lines[i].forEach((l, n) => p.text(l, left ? xs[i] + 4 : xs[i] + ws[i] / 2, top + n * 13, SIZE,
        { align: left ? "left" : "center", max: ws[i] - 6, bold: c.bold, italic: c.italic, color: c.color }))
    })
    p.y += h
  }
  head()
  for (const b of blocks) {
    const lines = b.band.flatMap((t, i) => p.wrap(t, p.cw - 12, 11.5, i === 0).map((l) => ({ l, bold: i === 0 })))
    const h = lines.length * 15 + 7
    if (!p.fits(h + 40)) { // không để dải tên ca đứng một mình cuối trang
      p.newPage()
      head()
    }
    p.rect(MX, p.y, p.cw, h, BAND)
    lines.forEach((x, i) => p.text(x.l, MX + 6, p.y + 11 + i * 15, 11.5, { bold: x.bold }))
    p.y += h
    b.rows.forEach(row)
  }
}

async function heading(p: Painter, m: SheetBase, form: DryerSheetForm, km: string, vi: string): Promise<string> {
  const url = appAbsoluteUrl(dryerSheetPath(m.ngaySx, form))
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

const vn = (n: number) => n.toLocaleString("vi-VN")
const shiftName = (s: SheetShift) => `វេន/ Ca ${s.ca}${s.lan ? ` (lần ${s.lan})` : ""}${s.caTruong ? ` – ${s.caTruong}` : ""}`
const sumBanh = (rows: F05Row[]) => rows.reduce((n, r) => n + r.banh, 0)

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

async function finish(p: Painter, m: SheetBase, form: DryerSheetForm, url: string, verifyToken?: string | null): Promise<Uint8Array> {
  let link: { page: number; box: { x: number; y: number; w: number; h: number } } | null = null
  if (m.approval) {
    if (!p.fits(30)) p.newPage()
    link = { page: p.pages.length, box: drawApprovalStampCanvas(p.ctx, m.approval, p.w - MX, p.y + 14, FONT, "Phiếu đã được duyệt bởi") }
  }
  p.pages.forEach((c, i) => {
    p.ctx = c.getContext("2d")!
    p.text(DRYER_DOC_CODE[DRYER_SHEETS[form].loai], MX, p.h - 28, 11)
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
  doc.setProperties({ title: `${DRYER_SHEETS[form].loai} ${vnDate(m.ngaySx)}` })
  return new Uint8Array(doc.output("arraybuffer"))
}

const REASON: Record<string, string> = { hu_may: "Hư máy", mat_dien: "Mất điện", cho_nl: "Chờ NL", cho_ca: "Chờ giao ca", doi_ca: "Đổi ca", khac: "" }
export function stopNote(s: DryerStop): string {
  const when = s.to == null ? `Ngưng từ ${hm(s.from)}` : `Ngưng ${hm(s.from)}–${hm(s.to)} (${Math.round((s.to - s.from) / 60_000)}′)`
  return `${when}: ${[REASON[s.reason ?? ""], s.assetName, s.note].filter(Boolean).join(" · ") || "—"}`
}

/** 14,5 = 1 bành vắt 2 thùng */
const bn = (n: number) => String(Math.round(n * 100) / 100).replace(".", ",")
const lech = (sec: number) => { const n = Math.abs(sec); return n < 60 ? `${n}″` : `${Math.floor(n / 60)}′${n % 60 ? `${n % 60}″` : ""}` }
/** Cùng kiện ghi nhiều lần trong 1 thùng thì gộp */
const lotsText = (r: F05Row) => {
  const by = new Map<string, number>()
  for (const l of r.lots) by.set(l.lo, (by.get(l.lo) ?? 0) + l.banh)
  return by.size === 1 ? r.lots[0].lo : [...by].map(([lo, n]) => `${lo} (${bn(n)})`).join(", ")
}
const csrText = (r: F05Row) => uniq(r.lots.map((l) => hangOf(l.key))) || "—"
const noteText = (r: F05Row) => [
  r.banh < r.banhThung ? `Thùng ${bn(r.banhThung)} bành, ca này ${bn(r.banh)}` : "",
  ...r.stops.map(stopNote),
  r.buGiay ? `Ra ${r.buGiay > 0 ? "trễ" : "sớm"} hơn app ${lech(r.buGiay)}` : "",
  r.som ? `Cho ra sớm: ${r.som.lyDo === "nhao" ? "Nhão" : r.som.lyDo === "qua_nhiet" ? "Quá nhiệt" : r.som.note || "Khác"}` : "",
].filter(Boolean).join("; ")
const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].join(", ")

const COM = ["", "Cứng", "Vừa", "Mềm"]

export async function buildF05PdfBytes(m: F05Model, verifyToken?: string | null): Promise<Uint8Array> {
  await ensureKhmerFont()
  const p = new Painter(true)
  const url = await heading(p, m, "F05", "តាមដានអនុវត្តការងារកិននឹងសម្ងួត", "THEO DÕI CÁN SẤY CSR 10, 20")
  const all = m.shifts.flatMap((x) => x.f05)
  infoRow(p, [
    ["ថ្ងៃផលិត/ Ngày SX", vnDate(m.ngaySx)],
    ["ធុង/ Tổng số thùng", vn(all.length)],
    ["ដុំ/ Tổng số bành", vn(sumBanh(all))],
  ])
  p.y += 2

  // In nghiêng = số trực ca nhập / chỉnh
  const loi = (n: number, extra = "") => ({ t: `${n} lỗi${extra}`, color: RED, italic: true })
  const band = (x: F05Model["shifts"][number]) => [
    `${shiftName(x)} · ${hm(x.f05[0].ra)}–${hm(x.f05[x.f05.length - 1].ra)} · ធុង/ Số thùng: ${x.f05.length} · ដុំ/ Số bành: ${vn(sumBanh(x.f05))}`,
  ]
  // Số bành kiểm cộng dồn trong ca; ngăn chỉ in khi khác dòng trên
  const extra = new Map(m.shifts.flatMap((x) => {
    let before = 0
    let last = ""
    return x.f05.map((r) => {
      const kiem = checkCount(before, r.banh)
      before += r.banh
      const src = r.lots.map((l) => m.ngans[l.key + l.lo.slice(l.lo.lastIndexOf("-"))]).filter(Boolean)
      // Ngắt trước ngày cho vừa cột: "N4-NT-ĐC-X-" / "21/11/26-23/11/26"
      const ngan = uniq(src.map((n) => n.ma.replace(/-(?=\d{2}\/)/, "- "))) || "—"
      const same = ngan === last && ngan !== "—"
      last = ngan
      return [r, { kiem, ngan: { t: same ? "\"" : ngan, full: ngan }, tt: uniq(src.map((n) => n.tt)) || "—" }] as const
    })
  }))
  table<F05Row>(p, [
    { w: 30, km: "ឡាំង លេខ", vi: "Thùng số", get: (r) => String(r.so).padStart(2, "0") },
    { w: 70, km: "កន្លែងរក្សាទុក", vi: "Ngăn lưu", align: "left", get: (r) => ({ ...extra.get(r)!.ngan }) },
    { w: 38, km: "ស្ថានភាពជ័រ", vi: "Tình trạng NL", get: (r) => extra.get(r)!.tt },
    { w: 38, km: "ស្ថានភាពជ័រជិញ្ច្រាំ", vi: "Tình trạng cốm", get: (r) => ({ t: COM[r.com ?? COM_VUA], italic: (r.com ?? COM_VUA) !== COM_VUA }) },
    { w: 38, km: "ម៉ោង ចូលឡ", vi: "Giờ vào lò", get: (r) => hm(r.vao) },
    { w: 38, km: "ម៉ោង ចេញឡ", vi: "Giờ ra lò", get: (r) => ({ t: hm(r.ra), italic: !!r.buGiay }) },
    { w: 40, km: "ទម្ងន់", vi: "Khối lượng /vỉ mủ", get: (r) => dec(r.kgVi, 1) },
    { w: 38, km: "ចំនួនដុំ/ធុង", vi: "SL bành/ thùng", get: (r) => ({ t: r.banh < r.banhThung ? `${bn(r.banh)}/${bn(r.banhThung)}` : bn(r.banh), italic: r.banhThung !== m.banhMacDinh }) },
    { w: 38, km: "ចំនួនពិនិត្យ", vi: "Số bành kiểm", get: (r) => String(extra.get(r)!.kiem || "—") },
    { w: 40, km: "ថ្លឹងសាថ្មី", vi: "Cân lại bành mủ", get: (r) => ({ t: dec(r.canLai), color: r.canLech ? RED : undefined, italic: !r.canDienSan }) },
    { w: 42, km: "កាត់ត្រួតពិនិត្យ", vi: "Cắt kiểm tra", get: (r) => (r.catLoi ? loi(r.catLoi) : "Đạt") },
    { w: 54, km: "រកលោហៈ", vi: "Dò kim loại", get: (r) => (r.klLoi ? loi(r.klLoi, ` (${r.klMau.join(", ")})`) : "Đạt") },
    { w: 42, km: "ប្រភេទ CSR", vi: "Loại CSR", get: csrText },
    { w: 112, km: "ឡូ", vi: "Lô TP (số bành)", align: "left", get: lotsText },
    { w: 84, km: "កំណត់សម្គាល់", vi: "Ghi chú", align: "left", get: noteText },
  ], m.shifts.map((x) => ({ band: band(x), rows: x.f05 })))
  notes(p, ["Tình trạng NL: T = Tốt, TB = Trung bình, D = Dẻo. Số bành kiểm: 10% số bành ra lò, cộng dồn trong ca. Chữ nghiêng = trực ca nhập hoặc chỉnh."])
  return finish(p, m, "F05", url, verifyToken)
}

const MU = ["", "Vừa", "Mềm", "Cháo", "Cứng"]
const kgOf = (r: F05Row) => r.kg ?? r.banh * 35

/** Mủ nước: mẫu 16 cột, thêm phần cán mương; thùng lẫn loại bành ghi "8×35 + 10×20" */
export async function buildF06PdfBytes(m: F06Model, verifyToken?: string | null): Promise<Uint8Array> {
  await ensureKhmerFont()
  const p = new Painter(true)
  const url = await heading(p, m, "F06", "តាមដានអនុវត្តការងារកិននឹងសម្ងួត", "THEO DÕI CÁN SẤY CSR L, 3L, 5, CV50, 60")
  const all = m.shifts.flatMap((x) => x.f05)
  const gates = m.shifts.flatMap((x) => x.f13)
  const seen = (get: (g: F13Row) => string) => uniq(gates.map(get)) || "—"
  infoRow(p, [
    ["ថ្ងៃផលិត/ Ngày SX", vnDate(m.ngaySx)],
    ["សីតុណ្ហភាព/ Nhiệt độ sấy", seen((g) => `${g.t1}–${g.t2}°`)],
    ["រយៈពេលសម្ងួត/ Thời gian sấy", seen((g) => `${minutes(g.dryMs)}′`)],
    ["ធុង/ Số thùng", vn(all.length)],
    ["ដុំ/ Số bành", vn(sumBanh(all))],
  ])
  p.y += 2
  const bale = (v: number) => String(v).replace(".", ",")
  const loi = (n: number) => ({ t: `${n} lỗi`, color: RED, italic: true })
  const band = (x: F06Model["shifts"][number]) => [
    `${shiftName(x)} · ${hm(x.f05[0].ra)}–${hm(x.f05[x.f05.length - 1].ra)} · ធុង/ Số thùng: ${x.f05.length} · ដុំ/ Số bành: ${vn(sumBanh(x.f05))} · ${vn(Math.round(x.f05.reduce((n, r) => n + kgOf(r), 0)))} kg`,
  ]
  // 5 cột mương chỉ in đủ ở thùng đầu của mương, các thùng sau ghi dấu "
  const again = new Set(m.shifts.flatMap((x) => x.f05.filter((r, i) => {
    const a = r.muong, b = x.f05[i - 1]?.muong
    return !!a && !!b && a.at === b.at && a.ho === b.ho && a.muong === b.muong
  })))
  const mg = (get: (g: NonNullable<LineRow["muong"]>) => Cell | string) => (r: LineRow): Cell => {
    if (!r.muong) return { t: "—" }
    const v = get(r.muong)
    const c = typeof v === "string" ? { t: v } : v
    return again.has(r) ? { ...c, t: "\"", full: c.t } : { ...c }
  }
  const banhCell = (r: LineRow): Cell => {
    if ((r.bales?.length ?? 0) > 1) return { t: r.bales!.map((b) => `${bn(b.banh)}×${bale(b.loai)}`).join(" + ") + (r.banh < r.banhThung ? ` (${bn(r.banh)})` : ""), bold: true }
    const std = m.capByBale?.[String(r.bales?.[0]?.loai ?? 35)]
    return { t: r.banh < r.banhThung ? `${bn(r.banh)}/${bn(r.banhThung)}` : bn(r.banh), italic: std != null && r.banhThung !== std }
  }
  table<LineRow>(p, [
    { w: 42, km: "ម៉ោងកិន", vi: "Giờ cán", get: mg((g) => hm(g.at)) },
    { w: 58, km: "លេខប្រឡាយ", vi: "Mương số", get: mg((g) => ({ t: muongName(g), bold: true })) },
    { w: 48, km: "ស្ថានភាព កៅស៊ូកក", vi: "Tình trạng mủ đông", get: mg((g) => MU[g.mu]) },
    { w: 48, km: "កម្រាស់ សន្លឹកកៅស៊ូ", vi: "Bề dày tờ mủ (mm)", get: mg((g) => ({ t: dec(g.mc3, 1), color: m.mc3 && (g.mc3 < m.mc3[0] || g.mc3 > m.mc3[1]) ? RED : undefined })) },
    { w: 44, km: "ស្ថានភាព ជ័រជិញ្ច្រាំ", vi: "Tình trạng cốm", get: (r) => ({ t: COM[r.com ?? COM_VUA], italic: (r.com ?? COM_VUA) !== COM_VUA }) },
    { w: 44, km: "រយៈពេល សម្រក់ទឹក", vi: "Thời gian để ráo", get: mg((g) => `${minutes(g.raoMs)}′`) },
    { w: 36, km: "ឡាំងលេខ", vi: "Thùng số", get: (r) => String(r.so).padStart(2, "0") },
    { w: 42, km: "ម៉ោង ចូលឡ", vi: "Giờ vào lò", get: (r) => hm(r.vao) },
    { w: 42, km: "ម៉ោង ចេញឡ", vi: "Giờ ra lò", get: (r) => ({ t: hm(r.ra), italic: !!r.buGiay }) },
    { w: 44, km: "ទម្ងន់", vi: "Khối lượng /vỉ mủ", get: (r) => dec(r.kgVi, 1) },
    { w: 86, km: "ចំនួនដុំ/ធុង", vi: "SL bành/ thùng", get: banhCell },
    { w: 46, km: "ថ្លឹងសាថ្មី", vi: "Cân lại bành mủ", get: (r) => ({ t: dec(r.canLai), color: r.canLech ? RED : undefined, italic: !r.canDienSan }) },
    { w: 46, km: "កាត់ ត្រួតពិនិត្យ", vi: "Cắt kiểm tra", get: (r) => (r.catLoi ? loi(r.catLoi) : "Đạt") },
    { w: 48, km: "ទំនិញ គ្រោងទុក", vi: "Hạng dự kiến CSR", get: csrText },
    { w: 108, km: "ឡូ", vi: "Lô TP", align: "left", get: lotsText },
    { w: 106, km: "កំណត់សម្គាល់", vi: "Ghi chú", align: "left", get: (r) => [r.klLoi ? `Dò kim loại: ${r.klLoi} lỗi (${r.klMau.join(", ")})` : "", noteText(r)].filter(Boolean).join("; ") },
  ], m.shifts.map((x) => ({ band: band(x), rows: x.f05 })))
  notes(p, [`Bề dày tờ mủ đo ở máy cán số 3${m.mc3 ? `: ${m.mc3.map(bale).join("–")} mm` : ""}. Dấu " = cùng mương với dòng trên. Chữ nghiêng = trực ca nhập hoặc chỉnh, chữ đỏ = ngoài mức cho phép.`])
  return finish(p, m, "F06", url, verifyToken)
}

/** 1 dòng / lô tròn trong ngày, xếp theo ca làm đầy lô. So với mẫu giấy: thêm dài × ngang, bỏ "Thùng chứa" (loại pallet từng kiện đã có ở F09, F11) */
export async function buildF07PdfBytes(m: F07Model, verifyToken?: string | null): Promise<Uint8Array> {
  await ensureKhmerFont()
  const p = new Painter(false)
  const form = m.mc3 ? "F07MN" : "F07"
  const shifts = [...new Set(m.f07.map((x) => x.ca))].map((ca) => {
    const rows = m.f07.filter((x) => x.ca === ca)
    return { ca, lan: 0, caTruong: rows[0].caTruong, rows }
  })
  const url = await heading(p, m, form, "តាមដានកិច្ចការគាបថ្លឹង វេចខ្ចប់ រៀបឡាំង", "THEO DÕI CÂN ÉP, BAO GÓI")
  infoRow(p, [["ថ្ងៃផលិត/ Ngày SX", vnDate(m.ngaySx)], ["ខ្សែសង្វាក់/ Dây chuyền", m.mc3 ? "Mủ nước" : "Mủ tạp"], ["ចំនួនឡូ/ Số lô", String(m.f07.length)]])
  p.y += 2
  const cm = (v: number) => String(v).replace(".", ",")
  /** Ô lấy từ số cân ép; chưa nhập ⇒ để trống */
  const ep = (get: (e: PackCheck, bad: ReturnType<typeof packBad>) => Cell | string) => (r: F07Lot): Cell | string => (r.ep ? get(r.ep, packBad(r.ep, r.loai, !!m.mc3)) : "")
  const hang = { km: "ទំនិញគ្រោងទុក", vi: "Hạng dự kiến" }
  const banh = { km: "ដុំជ័រ", vi: "Bành mủ" }
  const boc = { km: "ថង់ខ្ចប់", vi: "Bọc PE" }
  const tham = { km: "ថង់ទ្រាប់", vi: "Thảm lót" }
  table<F07Lot>(p, [
    { w: 40, km: "", vi: "CSR", group: hang, get: (r) => r.csr },
    { w: 58, km: "ឡូលេខ", vi: "Lô số", group: hang, get: (r) => ({ t: r.lo, bold: true }) },
    { w: 46, km: "ទម្ងន់", vi: "KL (kg)", group: banh, get: (r) => cm(r.loai) },
    { w: 62, km: "បណ្តោយ × ទទឹង", vi: "D × N (cm)", group: banh, get: ep((e, bad) => ({ t: `${cm(e.dai)} × ${cm(e.ngang)}`, color: bad.dai || bad.ngang ? RED : undefined })) },
    { w: 50, km: "កម្ពស់", vi: "Cao (cm)", group: banh, get: ep((e, bad) => ({ t: cm(e.cao), italic: !!e.caoNhap, color: bad.cao ? RED : undefined })) },
    { w: 52, km: "កម្ដៅមុនគាប", vi: "Nhiệt độ", group: banh, get: ep((e, bad) => ({ t: `${e.nhiet}°`, italic: !!e.nhietNhap, color: bad.nhiet ? RED : undefined })) },
    { w: 118, km: "ប្រភេទ", vi: "Chủng loại (mm)", group: boc, align: "left", get: (r) => r.boc || "—" },
    { w: 72, km: "ឡូលេខ", vi: "Lô số", group: boc, get: ep((e) => e.bocLo) },
    { w: 50, km: "ប្រភេទ", vi: "Loại", group: tham, get: ep((e) => (e.tham === THAM_CU ? "C" : e.tham || "—")) },
    { w: 72, km: "ឡូលេខ", vi: "Lô số", group: tham, get: ep((e) => e.thamLo) },
    { w: 102, km: "កំណត់សម្គាល់", vi: "Ghi chú khác", align: "left", get: ep((e) => e.ghiChu ?? "") },
  ], shifts.map((x) => ({ band: [`${shiftName(x)} · ចំនួនឡូ/ Số lô: ${x.rows.length}`], rows: x.rows })))
  notes(p, [`Mỗi lô đầy 1 dòng, ghi ở ca làm đầy lô.${m.f07.some((x) => !x.ep) ? " Ô trống = chưa nhập cân ép." : ""} Nhiệt độ đo trước khi ép, không quá ${packMaxTemp(!!m.mc3)}°C. Chiều cao: bành 35 và 33,33 kg 17 ± 0,5 cm, bành 20 kg 11 ± 0,5 cm. C = thảm cũ tận dụng. Chữ đỏ = ngoài mức yêu cầu.`])
  return finish(p, m, form, url, verifyToken)
}

export async function buildF13PdfBytes(m: F13Model, verifyToken?: string | null): Promise<Uint8Array> {
  await ensureKhmerFont()
  const p = new Painter(true)
  const form = m.mc3 ? "F13MN" : "F13"
  const url = await heading(p, m, form, "សៀវភៅត្រួតពិនិត្យ និងតាមដានឧបករណ៍វាស់", "SỔ KIỂM TRA THEO DÕI THIẾT BỊ ĐO")
  infoRow(p, [["ថ្ងៃផលិត/ Ngày SX", vnDate(m.ngaySx)], ["ខ្សែសង្វាក់/ Dây chuyền", m.mc3 ? "Mủ nước" : "Mủ tạp"], ["ចំនួនដង/ Tổng số lần kiểm", String(m.shifts.reduce((n, x) => n + x.f13.length, 0))]])
  p.y += 2
  const kl = { km: "តេស្តម៉ាស៊ីនរកលោហៈ", vi: "Test máy dò kim loại" }
  const mc = { km: "កម្រាស់ជ័រ", vi: "Bề dày tờ mủ (mm)" }
  const thick = (v: number | undefined, bad: boolean): Cell => (v == null ? { t: "—" } : num(dec(v, Number.isInteger(v) ? 0 : 1), bad))
  const range = ([a, b]: [number, number]) => `${a}–${b}`.replaceAll(".", ",")
  const thickCols: Col<F13Row>[] = m.mc3
    ? [{ w: 86, km: mc.km, vi: `Bề dày tờ mủ MC3 (${range(m.mc3)} mm)`, get: (r) => thick(r.mc3, !!r.bad.mc3) }]
    : [
        { w: 58, km: "", vi: `MC2 (${range(m.mc2)})`, group: mc, get: (r) => thick(r.mc2, r.bad.mc2) },
        { w: 58, km: "", vi: `MC5 (${range(m.mc5)})`, group: mc, get: (r) => thick(r.mc5, r.bad.mc5) },
      ]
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
    ...thickCols,
    { w: 100, km: "អ្នកត្រួតពិនិត្យ", vi: "Người kiểm tra", get: (r) => r.by },
  ], m.shifts.map((x) => ({ band: [`${shiftName(x)} · ចំនួនដង/ Số lần kiểm: ${x.f13.length}`], rows: x.f13 })))
  notes(p, ["ភាពញឹកញាប់/ Tần suất kiểm tra: 1 lô / 1 lần trong mỗi ca. Chữ đỏ = không đạt hoặc ngoài dung sai."])
  return finish(p, m, form, url, verifyToken)
}
