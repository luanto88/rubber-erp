/**
 * Mẫu nóng Po / Mo: 1 lô 14 mẫu, mỗi mẫu là 1 lớp 6 bành trong 1 kiện. THUẦN, dùng chung trình duyệt + máy chủ.
 * Dữ liệu gốc là lô + kiện + số mẫu; số thùng chỉ suy ra: lớp bành của mẫu nằm ở thùng nào (`locateSample`).
 * Đổi quy định lấy mẫu: sửa `FIRST` / `LAYERS` ở đây VÀ CHECK `qm_rows_mau_dung_kien` trong SQL (20261287).
 */
import { allocate, exitedCount, isLive, exitAt, lotKey, stripYear, type DryerConfig, type DryerKien, type DryerState } from "./pacing"

export type SampleKien = DryerKien["kien"]
export const SAMPLE_KIENS: SampleKien[] = ["A", "B", "C", "D"]
export const SAMPLES_PER_LOT = 14
const LAYER_BANH = 6
/** Số mẫu đầu tiên của kiện */
const FIRST: Record<SampleKien, number> = { A: 1, B: 4, C: 8, D: 11 }
/** Lớp lấy mẫu theo số bành / kiện; kiện B, D thêm lớp cuối */
const LAYERS: Record<number, { base: number[]; extra: number }> = {
  36: { base: [1, 3, 5], extra: 6 },
  60: { base: [1, 3, 6], extra: 9 },
}

/** `lop` / `tu` / `den` = null khi cỡ kiện không có trong quy định */
export type SampleSpot = { mau: number; lop: number | null; tu: number | null; den: number | null }

export function samplesOfKien(kien: SampleKien, banhMoiKien: number | null): SampleSpot[] {
  const two = kien === "B" || kien === "D"
  const plan = LAYERS[banhMoiKien ?? 0]
  const layers = plan ? (two ? [...plan.base, plan.extra] : plan.base) : null
  return Array.from({ length: two ? 4 : 3 }, (_, i) => {
    const lop = layers?.[i] ?? null
    return { mau: FIRST[kien] + i, lop, tu: lop && (lop - 1) * LAYER_BANH + 1, den: lop && lop * LAYER_BANH }
  })
}

export function checkSample(kien: SampleKien, mau: number): { ok: true } | { ok: false; error: string } {
  const all = samplesOfKien(kien, null).map((x) => x.mau)
  return all.includes(mau) ? { ok: true } : { ok: false, error: `Kiện ${kien} chỉ có mẫu ${all[0]}–${all[all.length - 1]}, không có mẫu ${mau}.` }
}

/** Một phần liền nhau của kiện trong 1 thùng, theo thứ tự bành ra lò. `so` = số thùng trong ca, `box` = số thùng liên tục của phiên lò. */
export type KienPart = { sessionId: string; box: number; so: number; ca: string; ra: number | null; banh: number; closed: boolean }
/** `chot`: mọi bành của lớp thuộc ca đã kết thúc ⇒ không đổi nữa */
export type SampleBox = { sessionId: string; box: number; so: number; ca: string; ra: number | null; chot: boolean }

/** Thùng của mẫu: lớp nằm ở 2 thùng thì lấy thùng có nhiều bành của lớp hơn, bằng nhau lấy thùng ra trước. */
export function locateSample(kien: SampleKien, mau: number, banhMoiKien: number, parts: KienPart[]): SampleBox | null {
  const spot = samplesOfKien(kien, banhMoiKien).find((x) => x.mau === mau)
  if (!spot?.tu || !spot.den) return null
  const hit = new Map<string, { n: number; best: number; part: KienPart }>()
  let at = 0
  let closed = 0
  for (const p of parts) {
    const n = Math.min(at + p.banh, spot.den) - Math.max(at, spot.tu - 1)
    at += p.banh
    if (p.closed) closed = at
    if (n <= 0) continue
    // Thùng chia đôi giữa 2 ca vẫn là 1 thùng: cộng chung, ghi theo ca giữ nhiều bành hơn
    const id = `${p.sessionId}:${p.box}`
    const h = hit.get(id)
    if (!h) hit.set(id, { n, best: n, part: p })
    else {
      h.n += n
      if (n > h.best) Object.assign(h, { best: n, part: p })
    }
  }
  let top: { n: number; part: KienPart } | null = null
  for (const h of hit.values()) if (!top || h.n > top.n) top = h
  if (!top) return null
  const { sessionId, box, so, ca, ra } = top.part
  return { sessionId, box, so, ca, ra, chot: closed >= spot.den }
}

/** Trạng thái lò đang chạy, đủ để suy thùng của kiện */
export type LiveOven = { id: string; st: DryerState; kiens: DryerKien[] }

/** Các phần của kiện trong ca ĐANG CHẠY (ca đã chốt lấy từ F05). Thùng chưa ra ⇒ `ra` null. */
export function liveParts(s: LiveOven, cfg: DryerConfig, key: string, kien: SampleKien, now: number): KienPart[] {
  const { st, kiens } = s
  const ex = exitedCount(st, now)
  return allocate(kiens, st, cfg).flatMap((sl, i) => (kiens[i].key === key && kiens[i].kien === kien && isLive(kiens[i], st) ? sl : []))
    .sort((a, b) => a.box - b.box)
    .map((x) => ({ sessionId: s.id, box: x.box, ...(st.pend && x.box <= st.pend.to ? { so: x.box - st.pend.base, ca: st.pend.ca } : { so: x.box - st.base, ca: st.ca }), ra: x.box <= ex ? exitAt(st, x.box, now) : null, banh: x.banh, closed: false }))
}

/** Lô cách kiện quét cuối quá mức này thì không suy nối tiếp được */
const MAX_GAP = 8
const KEY_RE = /^([^|]*)\|(\d+)([^/]*)(\/.*)?$/

function seriesOf(key: string, kien: SampleKien) {
  const m = KEY_RE.exec(key)
  return m && { csr: m[1], series: `${m[1]}|${m[3]}${m[4] ?? ""}`, tail: `${m[3]}${m[4] ?? ""}`, pos: Number(m[2]) * 4 + SAMPLE_KIENS.indexOf(kien) }
}

/**
 * Kiện CHƯA quét ở lò: thêm kiện giả vào cuối hàng rồi để engine tự xếp (chỗ giữ `due` tự nhận đúng). Các kiện ở giữa chưa quét
 * cũng được chừa chỗ. `banh` = số bành kiện còn thiếu. [] = không suy được.
 */
export function forecastKien(s: LiveOven, cfg: DryerConfig, key: string, kien: SampleKien, banh: number, banhMoiKien: number, now: number): KienPart[] {
  const { st } = s
  if (banh <= 0) return []
  const mine = s.kiens.filter((k) => isLive(k, st) && !k.manual)
  const last = mine[mine.length - 1]
  const held = Object.values(st.pins).flat().some((p) => p.due === `${key}|${kien}` || p.due?.startsWith(`${key}|${kien}|`))
  const fake = (k: string, letter: SampleKien, n: number, i: number): DryerKien => ({
    id: `du-kien-${i}`, key: k, lo: stripYear(k.split("|")[1]), kien: letter, banh: n, ca: st.ca, shiftIdx: st.shiftIdx, scanShiftIdx: st.shiftIdx, ...(loai == null ? {} : { loaiBanh: loai }),
  })
  // Lò Mủ nước: bành/thùng theo loại bành, kiện dự kiến lấy theo lô của nó hoặc kiện quét cuối
  const loai = s.kiens.find((k) => k.key === key)?.loaiBanh ?? last?.loaiBanh
  const add: DryerKien[] = []
  if (!held) {
    const a = last && seriesOf(last.key, last.kien)
    const b = seriesOf(key, kien)
    if (!a || !b || a.series !== b.series || b.pos - a.pos > MAX_GAP) return []
    const seen = new Set(s.kiens.map((k) => `${k.key}|${k.kien}`))
    for (let p = a.pos + 1; p < b.pos; p++) {
      const k = lotKey(b.csr, `${Math.floor(p / 4)}${b.tail}`)
      const letter = SAMPLE_KIENS[p % 4]
      if (!seen.has(`${k}|${letter}`)) add.push(fake(k, letter, banhMoiKien, p))
    }
  }
  add.push(fake(key, kien, banh, -1))
  return liveParts({ ...s, kiens: [...s.kiens, ...add] }, cfg, key, kien, now)
}

/** Một mẫu đã đo gắn với thùng ở màn lò */
export type BoxSample = {
  id: string; sheetId: string; box: number; lo: string; kien: string; mau: number; po: number | null; mo: number | null
  at: number; by: string
  /** Kiện chưa quét ở lò, thùng mới là dự kiến */
  duKien: boolean
  /** Số thùng người đo tự ghi (sửa tay), khác thùng app tính */
  ghi: string | null
}
const vn = (v: number | null) => (v == null ? "—" : String(v).replace(".", ","))
/** "Po 36,5 · Mo 78" */
export const sampleValues = (x: Pick<BoxSample, "po" | "mo">) => [x.po != null && `Po ${vn(x.po)}`, x.mo != null && `Mo ${vn(x.mo)}`].filter(Boolean).join(" · ") || "—"
/** Chip nhỏ trên thùng: mẫu đo sau cùng, "+1" = còn 1 mẫu nữa. `list` theo thứ tự mới đo trước (`samplesByBox`). */
export const sampleChip = (list: Pick<BoxSample, "po" | "mo">[]) => `${vn(list[0].po)}/${vn(list[0].mo)}${list.length > 1 ? ` +${list.length - 1}` : ""}`
/** Mẫu theo thùng, mới đo trước */
export function samplesByBox(list: BoxSample[] | undefined): Map<number, BoxSample[]> {
  const out = new Map<number, BoxSample[]>()
  for (const x of [...(list ?? [])].sort((a, b) => b.at - a.at)) out.set(x.box, [...(out.get(x.box) ?? []), x])
  return out
}
