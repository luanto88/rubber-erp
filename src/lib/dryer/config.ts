import { DEFAULT_DRYER_CONFIG, type DryerConfig } from "@/lib/dryer/pacing";

const num = (v: unknown) => Number(v ?? 0);

/** Dòng `dryer_line_configs` ⇒ cấu hình engine; chưa có dòng ⇒ mặc định. */
export function toDryerConfig(r: Record<string, unknown> | null): DryerConfig {
  if (!r) return DEFAULT_DRYER_CONFIG;
  return {
    soThung: num(r.so_thung), banhMacDinh: num(r.banh_mac_dinh), banhChuan: num(r.banh_chuan), banhMax: num(r.banh_max),
    maxCho: num(r.max_cho), soHoc: num(r.so_hoc), loaiBanh: num(r.loai_banh), bocKg: num(r.boc_kg),
    canDungSai: num(r.can_dung_sai), tempTol: num(r.temp_tol),
    mc2: [num(r.mc2_min), num(r.mc2_max)], mc5: [num(r.mc5_min), num(r.mc5_max)],
    mau: r.metal_samples as DryerConfig["mau"],
  };
}
