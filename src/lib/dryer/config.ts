// Dòng DB ⇒ kiểu của engine lò sấy. Dùng chung cho màn trực ca (dryer-actions) và màn máy tính (product/dryer/live-actions).
import { COM_VUA, DEFAULT_DRYER_CONFIG, dropKiens, isLive, type BoxQc, type DryerConfig, type DryerKien, type DryerState } from "@/lib/dryer/pacing";
import type { DryerTrough, MuDong } from "@/lib/dryer/trough";
import type { LatestProcessParam } from "@/lib/process-latest";

type Row = Record<string, unknown>;
const num = (v: unknown) => Number(v ?? 0);
export const msOf = (v: unknown): number | null => (v ? Math.round(Date.parse(String(v))) : null);

export const DRYER_LINE = "Mủ tạp";
export const LATEX_LINE = "Mủ nước";
export const DRYER_LINES = [DRYER_LINE, LATEX_LINE] as const;
export type DryerLine = (typeof DRYER_LINES)[number];
const DEFAULT_DRY_MIN = 9.5;

/** Lò Mủ nước 18 thùng; cân lại bành 35 và 33,33 kg ±20 g, bành 20 kg ±10 g; bề dày chỉ đo ở máy cán số 3; để ráo tối đa 60 phút */
const LATEX_DRYER_CONFIG: DryerConfig = {
  ...DEFAULT_DRYER_CONFIG, soThung: 18, capByBale: { 35: 14, 33.33: 15, 20: 24 }, tolByBale: { 20: 0.01 }, mc3: [7.5, 10.5], raoMax: 60,
};
export const defaultDryerConfig = (line: DryerLine): DryerConfig => (line === LATEX_LINE ? LATEX_DRYER_CONFIG : DEFAULT_DRYER_CONFIG);

/** Chế độ sấy hiện hành (Kiểm soát quá trình) */
export type DryerMode = { t1: number | null; t2: number | null; dryMs: number };
export const toDryerMode = (p: LatestProcessParam | null): DryerMode => ({
  t1: p?.nhiet_do_dau_1 ?? null, t2: p?.nhiet_do_dau_2 ?? null, dryMs: Math.round((p?.thoi_gian_say || DEFAULT_DRY_MIN) * 60_000),
});

/** Dòng `dryer_line_configs` ⇒ cấu hình engine; chưa có dòng ⇒ mặc định. */
export function toDryerConfig(r: Row | null, line: DryerLine = DRYER_LINE): DryerConfig {
  if (!r) return defaultDryerConfig(line);
  const pair = (a: unknown, b: unknown): [number, number] | undefined => (a == null || b == null ? undefined : [num(a), num(b)]);
  const mc3 = pair(r.mc3_min, r.mc3_max);
  return {
    ...(r.banh_theo_loai ? { capByBale: r.banh_theo_loai as Record<string, number> } : {}),
    ...(r.dung_sai_theo_loai ? { tolByBale: r.dung_sai_theo_loai as Record<string, number> } : {}),
    ...(mc3 ? { mc3 } : {}), ...(r.rao_max == null ? {} : { raoMax: num(r.rao_max) }),
    soThung: num(r.so_thung), banhMacDinh: num(r.banh_mac_dinh), banhChuan: num(r.banh_chuan), banhMax: num(r.banh_max),
    maxCho: num(r.max_cho), soHoc: num(r.so_hoc), loaiBanh: num(r.loai_banh), bocKg: num(r.boc_kg),
    canDungSai: num(r.can_dung_sai), tempTol: num(r.temp_tol),
    mc2: [num(r.mc2_min), num(r.mc2_max)], mc5: [num(r.mc5_min), num(r.mc5_max)],
    mau: r.metal_samples as DryerConfig["mau"],
  };
}

/** Dòng `dryer_kiens` */
export const toDryerKien = (r: Row): DryerKien => ({
  id: String(r.id), key: String(r.lo_key), lo: String(r.lo), kien: r.kien as DryerKien["kien"], banh: num(r.banh), ca: String(r.ca),
  shiftIdx: num(r.shift_idx), scanShiftIdx: num(r.scan_shift_idx),
  gateAt: msOf(r.gate_at), sentAt: msOf(r.sent_at), sentExit: msOf(r.sent_exit),
  ...(r.loai_banh == null ? {} : { loaiBanh: num(r.loai_banh) }), ...(r.phan ? { phan: String(r.phan) } : {}),
  part: !!r.part, reCa: !!r.re_ca, manual: !!r.manual,
});

/** Kiện đã gửi mà giao dịch không còn ⇒ đã bị xoá ở Thành phẩm (gửi và ghi giao dịch luôn cùng 1 lần ghi DB) */
export const isDeletedKien = (r: Row): boolean => !!r.sent_at && !r.transaction_id

/** Dòng `dryer_kiens` của phiên ⇒ các kiện còn ở lò, đã bỏ kiện bị xoá ở Thành phẩm */
export function ovenKiens(st: DryerState, rows: Row[], cfg: DryerConfig): { st: DryerState; kiens: DryerKien[] } {
  const pinned = new Set(Object.values(st.pins).flat().map((p) => p.id))
  const all = rows.map(toDryerKien).filter((k) => k.shiftIdx >= st.shiftIdx || isLive(k, st) || pinned.has(k.id))
  return dropKiens(st, all, cfg, new Set(rows.filter(isDeletedKien).map((r) => String(r.id))))
}

/** Dòng `dryer_troughs`; sửa được khi ghi trong ca đang chạy của phiên này */
export const toTrough = (r: Row, sessionId: string | null, shiftIdx: number | null): DryerTrough => ({
  id: String(r.id), troughId: `${r.ngan_id}:${r.so_muong}`, ho: String(r.ho), muong: String(r.muong), at: msOf(r.cast_at)!, mu: num(r.mu) as MuDong,
  mc3: num(r.mc3), raoMs: num(r.rao_phut) * 60_000, khoa: r.session_id !== sessionId || num(r.shift_idx) !== shiftIdx,
});

/** Các dòng `dryer_box_qc` ⇒ theo số thùng */
export const toBoxQcs = (rows: Row[]): Record<number, BoxQc> => Object.fromEntries(rows.map((r) => [num(r.box), {
  cut: !!r.cut_ok, cutN: num(r.cut_n), kg: num(r.reweigh_kg), kgManual: !!r.reweigh_manual, fe: !!r.fe_ok, nonfe: !!r.nonfe_ok, sus: !!r.sus_ok, metN: num(r.metal_n), com: num(r.com ?? COM_VUA),
}]));
