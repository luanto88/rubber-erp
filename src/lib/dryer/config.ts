// Dòng DB ⇒ kiểu của engine lò sấy. Dùng chung cho màn trực ca (dryer-actions) và màn máy tính (product/dryer/live-actions).
import { COM_VUA, DEFAULT_DRYER_CONFIG, dropKiens, type BoxQc, type DryerConfig, type DryerKien, type DryerState } from "@/lib/dryer/pacing";
import type { LatestProcessParam } from "@/lib/process-latest";

type Row = Record<string, unknown>;
const num = (v: unknown) => Number(v ?? 0);
export const msOf = (v: unknown): number | null => (v ? Math.round(Date.parse(String(v))) : null);

export const DRYER_LINE = "Mủ tạp";
const DEFAULT_DRY_MIN = 9.5;

/** Chế độ sấy hiện hành (Kiểm soát quá trình) */
export type DryerMode = { t1: number | null; t2: number | null; dryMs: number };
export const toDryerMode = (p: LatestProcessParam | null): DryerMode => ({
  t1: p?.nhiet_do_dau_1 ?? null, t2: p?.nhiet_do_dau_2 ?? null, dryMs: Math.round((p?.thoi_gian_say || DEFAULT_DRY_MIN) * 60_000),
});

/** Dòng `dryer_line_configs` ⇒ cấu hình engine; chưa có dòng ⇒ mặc định. */
export function toDryerConfig(r: Row | null): DryerConfig {
  if (!r) return DEFAULT_DRYER_CONFIG;
  return {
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
  part: !!r.part, reCa: !!r.re_ca, manual: !!r.manual,
});

/** Kiện đã gửi mà giao dịch không còn ⇒ đã bị xoá ở Thành phẩm (gửi và ghi giao dịch luôn cùng 1 lần ghi DB) */
export const isDeletedKien = (r: Row): boolean => !!r.sent_at && !r.transaction_id

/** Dòng `dryer_kiens` của phiên ⇒ các kiện còn ở lò, đã bỏ kiện bị xoá ở Thành phẩm */
export function ovenKiens(st: DryerState, rows: Row[], cfg: DryerConfig): { st: DryerState; kiens: DryerKien[] } {
  const pinned = new Set(Object.values(st.pins).flat().map((p) => p.id))
  const all = rows.map(toDryerKien).filter((k) => k.shiftIdx >= st.shiftIdx || pinned.has(k.id))
  return dropKiens(st, all, cfg, new Set(rows.filter(isDeletedKien).map((r) => String(r.id))))
}

/** Các dòng `dryer_box_qc` ⇒ theo số thùng */
export const toBoxQcs = (rows: Row[]): Record<number, BoxQc> => Object.fromEntries(rows.map((r) => [num(r.box), {
  cut: !!r.cut_ok, cutN: num(r.cut_n), kg: num(r.reweigh_kg), kgManual: !!r.reweigh_manual, fe: !!r.fe_ok, nonfe: !!r.nonfe_ok, sus: !!r.sus_ok, metN: num(r.metal_n), com: num(r.com ?? COM_VUA),
}]));
