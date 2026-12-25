"use server";

// Dữ liệu phiếu lò sấy F05 / F13 của 1 ngày, gom theo ca. Chỉ ĐỌC bản chụp lúc kết thúc ca (`dryer_shifts`), không tính lại.

import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { assertProductAccess } from "@/app/dashboard/product/confirm/report-access";
import { resolveShiftNamesAt } from "@/app/dashboard/product/confirm/shift-names";
import { APPROVAL_SNAPSHOT_VIEW_PERMISSIONS } from "@/lib/approval-snapshots/types";
import { fetchAllPaginated } from "@/lib/supabase-helpers";
import { toDryerConfig } from "@/lib/dryer/config";
import type { DryerConfig, DryerGate, F05Row, F13Row } from "@/lib/dryer/pacing";

const DAY_MS = 86_400_000;
type GateRow = { session_id: string; shift_idx: number; data: DryerGate };

export type DryerSheet = {
  factoryName: string;
  factoryKhmer: string | null;
  ngaySx: string;
  ca: string;
  caTruong: string | null;
  f05: F05Row[];
  f13: F13Row[];
  gates: DryerGate[];
  /** "2303cs-D" ⇒ ngăn nguồn */
  ngans: Record<string, string>;
  mau: DryerConfig["mau"];
};

type ShiftRow = { session_id: string; shift_idx: number; ca: string; f05: F05Row[]; f13: F13Row[] };
type KienRow = { session_id: string; lo: string; kien: string; lot_transactions: { ngans: { ten_ngan: string | null; ma_ngan: string | null } | null } | null };

export async function loadDryerSheets(accessToken: string | null, factoryId: string, ngay: string): Promise<DryerSheet[]> {
  await assertProductAccess(accessToken, factoryId, APPROVAL_SNAPSHOT_VIEW_PERMISSIONS.dryer_f05, "xem phiếu lò sấy");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ngay)) throw new Error("Ngày không hợp lệ.");
  const db = getSupabaseAdmin();
  const { data, error } = await db.from("dryer_shifts").select("session_id, shift_idx, ca, f05, f13")
    .eq("factory_id", factoryId).eq("day_chuyen", "Mủ tạp").eq("ngay_sx", ngay).order("closed_at").order("id");
  if (error) throw new Error(error.message);
  const shifts = (data ?? []) as ShiftRow[];
  if (!shifts.length) return [];

  const sessions = [...new Set(shifts.map((s) => s.session_id))];
  const kienKeys = new Set(shifts.flatMap((s) => s.f05.flatMap((r) => r.lots.map((l) => l.lo))));
  const los = [...new Set([...kienKeys].map((k) => k.slice(0, k.lastIndexOf("-"))))];
  const day = Date.parse(`${ngay}T00:00:00+07:00`);
  const [names, fac, cfg, gates, oldGates, ...kienChunks] = await Promise.all([
    resolveShiftNamesAt(factoryId, ngay),
    db.from("factories").select("name, ten_khmer").eq("id", factoryId).maybeSingle(),
    db.from("dryer_line_configs").select("*").eq("factory_id", factoryId).eq("day_chuyen", "Mủ tạp").maybeSingle(),
    fetchAllPaginated<GateRow>((from, to) =>
      db.from("dryer_gates").select("session_id, shift_idx, data").eq("factory_id", factoryId).in("session_id", sessions)
        .order("checked_at").order("id").range(from, to)),
    // Mỗi lô KT 1 lần: lô chuyển từ ca / phiên trước mang theo lần KT cũ
    fetchAllPaginated<GateRow>((from, to) =>
      db.from("dryer_gates").select("session_id, shift_idx, data").eq("factory_id", factoryId).in("data->>lo", los.slice(0, 200))
        .gte("checked_at", new Date(day - 30 * DAY_MS).toISOString()).lt("checked_at", new Date(day + 2 * DAY_MS).toISOString())
        .order("checked_at").order("id").range(from, to)),
    ...Array.from({ length: Math.ceil(los.length / 200) }, (_, i) =>
      fetchAllPaginated<KienRow>((from, to) =>
        db.from("dryer_kiens").select("session_id, lo, kien, lot_transactions(ngans(ten_ngan, ma_ngan))").eq("factory_id", factoryId)
          .in("session_id", sessions).in("lo", los.slice(i * 200, i * 200 + 200)).order("id").range(from, to)
          .then((r) => ({ data: (r.data ?? []) as unknown as KienRow[], error: r.error })))),
  ]);
  if (fac.error) throw new Error(fac.error.message);
  if (cfg.error) throw new Error(cfg.error.message);
  const ngans: Record<string, string> = {};
  for (const k of kienChunks.flat()) {
    const n = k.lot_transactions?.ngans;
    if (n) ngans[`${k.lo}-${k.kien}`] = n.ten_ngan || n.ma_ngan || "";
  }

  return [...new Set(shifts.map((s) => s.ca))].sort().map((ca) => {
    const own = shifts.filter((s) => s.ca === ca);
    const ownGates = gates.filter((g) => own.some((s) => s.session_id === g.session_id && s.shift_idx === g.shift_idx)).map((g) => g.data);
    const lots = new Set(own.flatMap((s) => s.f05.flatMap((r) => r.lots.map((l) => l.lo.slice(0, l.lo.lastIndexOf("-"))))));
    const until = Math.max(...own.flatMap((s) => s.f05.map((r) => r.ra)));
    for (const g of oldGates) if (lots.has(g.data.lo) && g.data.at <= until && !ownGates.some((x) => x.lo === g.data.lo)) ownGates.push(g.data);
    return {
      factoryName: (fac.data?.name as string) || "",
      factoryKhmer: (fac.data?.ten_khmer as string) || null,
      ngaySx: ngay,
      ca,
      caTruong: (names as Record<string, string>)[ca] || null,
      f05: own.flatMap((s) => s.f05),
      f13: own.flatMap((s) => s.f13),
      gates: ownGates.sort((a, b) => a.at - b.at),
      ngans,
      mau: toDryerConfig(cfg.data).mau,
    };
  });
}
