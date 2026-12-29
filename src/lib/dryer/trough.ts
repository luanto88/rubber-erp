/**
 * Mương mủ nước ↔ thùng lò sấy (phiếu F06). THUẦN.
 * Trực ca chỉ ghi lúc bắt đầu cán từng mương; app suy ra thùng nào là mủ của mương nào: mủ cán ra để ráo `raoMs` rồi mới vào lò, nên
 * thùng vào lò lúc T là mủ của mương cán gần nhất trước T − thời gian để ráo.
 */
import { inAt, type DryerConfig, type DryerState, type F05Row } from "./pacing"

/** Tình trạng mủ đông: 1 vừa, 2 mềm, 3 cháo, 4 cứng (ghi chú trên phiếu F06) */
export type MuDong = 1 | 2 | 3 | 4

export type DryerTrough = {
  id: string
  /** "<ngan_id hồ>:<so_muong>" — id dòng mương đổi mỗi lần lưu lại hồ nên không dùng được */
  troughId: string
  ho: string
  /** Số mương thực tế, "Bọt" = mương bọt */
  muong: string
  /** Giờ bắt đầu cán */
  at: number
  mu: MuDong
  /** Bề dày tờ mủ sau máy cán số 3 (mm) */
  mc3: number
  raoMs: number
  /** Ghi ở ca đã chốt ⇒ chỉ xem */
  khoa?: boolean
}

const byTime = (a: DryerTrough, b: DryerTrough) => a.at - b.at

const LUI_MS = 12 * 3600_000

/** Kiểm 1 lần ghi mương (mới hoặc sửa, cùng `id`); null = được ghi. */
export function troughError(x: DryerTrough, list: DryerTrough[], cfg: DryerConfig, now: number): string | null {
  const old = list.find((t) => t.id === x.id)
  if (old?.khoa) return "Ca đã chốt, không sửa được mương này."
  const dup = list.find((t) => t.id !== x.id && t.troughId === x.troughId)
  if (dup) return `Mương ${dup.ho}·${dup.muong} đã ghi cán.`
  if (![1, 2, 3, 4].includes(x.mu)) return "Chọn tình trạng mủ đông."
  if (!(x.mc3 > 0 && x.mc3 < 100)) return "Bề dày tờ mủ không hợp lệ."
  const [min, max] = cfg.rao ?? [0, 24 * 60]
  if (!(x.raoMs >= min * 60_000 && x.raoMs <= max * 60_000)) return `Thời gian để ráo từ ${min} đến ${max} phút.`
  if (!(x.at <= now)) return "Giờ cán ở tương lai."
  return x.at >= now - LUI_MS || x.at === old?.at ? null : "Giờ cán quá 12 giờ trước."
}

/** Mương của thùng vào lò lúc `vao`; null = trước mương đầu tiên đã ghi. */
export function troughAt(list: DryerTrough[], vao: number): DryerTrough | null {
  return [...list].sort(byTime).filter((x) => x.at + x.raoMs <= vao).pop() ?? null
}

export const troughOfBox = (st: DryerState, cfg: DryerConfig, list: DryerTrough[], box: number, now: number): DryerTrough | null =>
  troughAt(list, inAt(st, cfg, box, now))

/** Mương đang cán = mương ghi sau cùng */
export const currentTrough = (list: DryerTrough[]): DryerTrough | null => [...list].sort(byTime).pop() ?? null

/** 1 hồ đang sản xuất và các mương của hồ theo thứ tự cán (mương bọt sau cùng) */
export type TankTroughs = { ho: string; muongs: { troughId: string; muong: string; duKien: number | null }[] }

/** Mương kế nên cán: mương chưa ghi sau mương vừa cán trong cùng hồ, hết thì sang hồ kế. Hồ xếp theo giờ cán dự kiến. */
export function nextTrough(tanks: TankTroughs[], list: DryerTrough[]): (TankTroughs["muongs"][number] & { ho: string }) | null {
  const done = new Set(list.map((x) => x.troughId))
  const cur = currentTrough(list)
  const all = tanks.flatMap((t) => t.muongs.map((m) => ({ ...m, ho: t.ho })))
  const from = cur ? all.findIndex((m) => m.troughId === cur.troughId) + 1 : 0
  return [...all.slice(from), ...all.slice(0, from)].find((m) => !done.has(m.troughId)) ?? null
}

/** Dòng phiếu F06 = dòng F05 + phần mương. `muong` null = chưa ghi mương. */
export type F06Row = F05Row & { muong: Pick<DryerTrough, "ho" | "muong" | "at" | "mu" | "mc3" | "raoMs"> | null }

export const f06Rows = (rows: F05Row[], list: DryerTrough[]): F06Row[] => rows.map((r) => {
  const m = troughAt(list, r.vao)
  return { ...r, muong: m && { ho: m.ho, muong: m.muong, at: m.at, mu: m.mu, mc3: m.mc3, raoMs: m.raoMs } }
})
