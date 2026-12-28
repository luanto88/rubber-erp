"use server";

// Dữ liệu phiếu lò sấy F05 / F13 của 1 ngày sản xuất: 1 phiếu gom mọi lần chốt ca theo thứ tự. Chỉ ĐỌC bản chụp lúc kết thúc ca (`dryer_shifts`), không tính lại.

import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { assertProductAccess } from "@/app/dashboard/product/confirm/report-access";
import { resolveShiftNamesAt } from "@/app/dashboard/product/confirm/shift-names";
import { APPROVAL_SNAPSHOT_VIEW_PERMISSIONS } from "@/lib/approval-snapshots/types";
import { fetchAllPaginated } from "@/lib/supabase-helpers";
import { toDryerConfig } from "@/lib/dryer/config";
import type { DryerConfig, DryerGate, F05Row, F13Row } from "@/lib/dryer/pacing";

type GateRow = { session_id: string; shift_idx: number; data: DryerGate };

/** 1 lần chốt ca ở lò */
export type DryerSheetShift = {
  ca: string;
  /** Ca chốt mấy lần trong ngày thì lần thứ mấy; 0 = chỉ 1 lần */
  lan: number;
  caTruong: string | null;
  f05: F05Row[];
  f13: F13Row[];
  gates: DryerGate[];
};

export type DryerSheet = {
  factoryName: string;
  factoryKhmer: string | null;
  ngaySx: string;
  shifts: DryerSheetShift[];
  /** `lots[].key` + "-" + kiện ⇒ ngăn nguồn */
  ngans: Record<string, string>;
  mau: DryerConfig["mau"];
  banhMacDinh: number;
};

type ShiftRow = { session_id: string; shift_idx: number; ca: string; f05: F05Row[]; f13: F13Row[] };
type KienRow = { session_id: string; lo_key: string; kien: string; lot_transactions: { ngans: { ten_ngan: string | null; ma_ngan: string | null } | null } | null };

export async function loadDryerSheet(accessToken: string | null, factoryId: string, ngay: string): Promise<DryerSheet | null> {
  await assertProductAccess(accessToken, factoryId, APPROVAL_SNAPSHOT_VIEW_PERMISSIONS.dryer_f05, "xem phiếu lò sấy");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ngay)) throw new Error("Ngày không hợp lệ.");
  const db = getSupabaseAdmin();
  const { data, error } = await db.from("dryer_shifts").select("session_id, shift_idx, ca, f05, f13")
    .eq("factory_id", factoryId).eq("day_chuyen", "Mủ tạp").eq("ngay_sx", ngay).order("closed_at").order("id");
  if (error) throw new Error(error.message);
  const shifts = (data ?? []) as ShiftRow[];
  if (!shifts.length) return null;

  const sessions = [...new Set(shifts.map((s) => s.session_id))];
  const lotKeys = [...new Set(shifts.flatMap((s) => s.f05.flatMap((r) => r.lots.map((l) => l.key))))];
  const [names, fac, cfg, gates, oldGates, ...kienChunks] = await Promise.all([
    resolveShiftNamesAt(factoryId, ngay),
    db.from("factories").select("name, ten_khmer").eq("id", factoryId).maybeSingle(),
    db.from("dryer_line_configs").select("*").eq("factory_id", factoryId).eq("day_chuyen", "Mủ tạp").maybeSingle(),
    fetchAllPaginated<GateRow>((from, to) =>
      db.from("dryer_gates").select("session_id, shift_idx, data").eq("factory_id", factoryId).in("session_id", sessions)
        .order("checked_at").order("id").range(from, to)),
    // Mỗi lô KT 1 lần: lô chuyển từ ca / phiên trước mang theo lần KT cũ
    fetchAllPaginated<GateRow>((from, to) =>
      db.from("dryer_gates").select("session_id, shift_idx, data").eq("factory_id", factoryId).in("lo_key", lotKeys.slice(0, 200))
        .order("checked_at").order("id").range(from, to)),
    ...Array.from({ length: Math.ceil(lotKeys.length / 200) }, (_, i) =>
      fetchAllPaginated<KienRow>((from, to) =>
        db.from("dryer_kiens").select("session_id, lo_key, kien, lot_transactions(ngans(ten_ngan, ma_ngan))").eq("factory_id", factoryId)
          .in("session_id", sessions).in("lo_key", lotKeys.slice(i * 200, i * 200 + 200)).order("id").range(from, to)
          .then((r) => ({ data: (r.data ?? []) as unknown as KienRow[], error: r.error })))),
  ]);
  if (fac.error) throw new Error(fac.error.message);
  if (cfg.error) throw new Error(cfg.error.message);
  const ngans: Record<string, string> = {};
  for (const k of kienChunks.flat()) {
    const n = k.lot_transactions?.ngans;
    if (n) ngans[`${k.lo_key}-${k.kien}`] = n.ten_ngan || n.ma_ngan || "";
  }

  const line = toDryerConfig(cfg.data);
  return {
    factoryName: (fac.data?.name as string) || "",
    factoryKhmer: (fac.data?.ten_khmer as string) || null,
    ngaySx: ngay,
    shifts: shifts.map((x, i) => {
      const own = gates.filter((g) => x.session_id === g.session_id && x.shift_idx === g.shift_idx).map((g) => g.data);
      const lots = new Set(x.f05.flatMap((r) => r.lots.map((l) => l.key)));
      const until = Math.max(...x.f05.map((r) => r.ra));
      for (const g of oldGates) if (lots.has(g.data.key) && g.data.at <= until && !own.some((o) => o.key === g.data.key)) own.push(g.data);
      const same = shifts.filter((o) => o.ca === x.ca).length > 1;
      return {
        ca: x.ca,
        lan: same ? shifts.slice(0, i + 1).filter((o) => o.ca === x.ca).length : 0,
        caTruong: (names as Record<string, string>)[x.ca] || null,
        f05: x.f05,
        f13: x.f13,
        gates: own.sort((a, b) => a.at - b.at),
      };
    }),
    ngans,
    mau: line.mau,
    banhMacDinh: line.banhMacDinh,
  };
}
