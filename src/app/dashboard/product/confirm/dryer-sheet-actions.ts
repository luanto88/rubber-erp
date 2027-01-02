"use server";

// Dữ liệu phiếu lò sấy (F05 / F06, F13) của 1 dây chuyền trong 1 ngày sản xuất: 1 phiếu gom mọi lần chốt ca theo thứ tự. Chỉ ĐỌC bản chụp lúc kết thúc ca (`dryer_shifts`), không tính lại.

import { loadF07Lots } from "@/lib/dryer/f07-server";
import type { F07Lot } from "@/lib/dryer/pack";
import { followShifts } from "@/lib/dryer/product-follow";
import { loadGradeConfigServer } from "@/lib/product-grade-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { assertProductAccess } from "@/app/dashboard/product/confirm/report-access";
import { resolveShiftNamesAt } from "@/app/dashboard/product/confirm/shift-names";
import { APPROVAL_SNAPSHOT_VIEW_PERMISSIONS } from "@/lib/approval-snapshots/types";
import { fetchAllPaginated } from "@/lib/supabase-helpers";
import { DRYER_LINE, LATEX_LINE, toDryerConfig, type DryerLine } from "@/lib/dryer/config";
import type { DryerConfig, DryerGate, F05Row, F13Row } from "@/lib/dryer/pacing";
import type { F06Row } from "@/lib/dryer/trough";
import type { SheetNgan } from "@/lib/dryer/sheet-doc";

type GateRow = { session_id: string; shift_idx: number; data: DryerGate };

/** 1 lần chốt ca ở lò */
export type DryerSheetShift = {
  ca: string;
  /** Ca chốt mấy lần trong ngày thì lần thứ mấy; 0 = chỉ 1 lần */
  lan: number;
  caTruong: string | null;
  /** Mủ nước: dòng F06, có thêm mương */
  f05: (F05Row & Partial<Pick<F06Row, "muong">>)[];
  f13: F13Row[];
};

export type DryerSheet = {
  line: DryerLine;
  factoryName: string;
  factoryKhmer: string | null;
  ngaySx: string;
  shifts: DryerSheetShift[];
  /** F07: các lô tròn trong ngày */
  f07: (F07Lot & { caTruong: string | null })[];
  /** `lots[].key` + "-" + kiện ⇒ ngăn nguồn */
  ngans: Record<string, SheetNgan>;
  mau: DryerConfig["mau"];
  mc2: DryerConfig["mc2"];
  mc5: DryerConfig["mc5"];
  mc3: DryerConfig["mc3"];
  capByBale: DryerConfig["capByBale"];
  banhMacDinh: number;
};

type ShiftRow = { session_id: string; shift_idx: number; ca: string; f05: DryerSheetShift["f05"]; f13: F13Row[] };
type KienRow = { session_id: string; lo_key: string; kien: string; lot_transactions: { ngan_id: string | null } | null };
type NganRow = { id: string; ma_ngan: string | null; ten_ngan: string | null; tinh_trang_nl?: SheetNgan["tt"] };

export async function loadDryerSheet(accessToken: string | null, factoryId: string, ngay: string, rawLine: DryerLine): Promise<DryerSheet | null> {
  const line: DryerLine = rawLine === LATEX_LINE ? LATEX_LINE : DRYER_LINE;
  await assertProductAccess(accessToken, factoryId, APPROVAL_SNAPSHOT_VIEW_PERMISSIONS.dryer_f05, "xem phiếu lò sấy");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ngay)) throw new Error("Ngày không hợp lệ.");
  const db = getSupabaseAdmin();
  const { data, error } = await db.from("dryer_shifts").select("session_id, shift_idx, ca, f05, f13")
    .eq("factory_id", factoryId).eq("day_chuyen", line).eq("ngay_sx", ngay).order("closed_at").order("id");
  if (error) throw new Error(error.message);
  const shifts = (data ?? []) as ShiftRow[];
  if (!shifts.length) return null;

  const sessions = [...new Set(shifts.map((s) => s.session_id))];
  const lotKeys = [...new Set(shifts.flatMap((s) => s.f05.flatMap((r) => r.lots.map((l) => l.key))))];
  const [names, fac, cfg, gates, f07, ...kienChunks] = await Promise.all([
    resolveShiftNamesAt(factoryId, ngay),
    db.from("factories").select("name, ten_khmer").eq("id", factoryId).maybeSingle(),
    db.from("dryer_line_configs").select("*").eq("factory_id", factoryId).eq("day_chuyen", line).maybeSingle(),
    fetchAllPaginated<GateRow>((from, to) =>
      db.from("dryer_gates").select("session_id, shift_idx, data").eq("factory_id", factoryId).in("session_id", sessions)
        .order("checked_at").order("id").range(from, to)),
    loadGradeConfigServer(factoryId).then((grade) => loadF07Lots(db, factoryId, ngay, line, grade)),
    ...Array.from({ length: Math.ceil(lotKeys.length / 200) }, (_, i) =>
      fetchAllPaginated<KienRow>((from, to) =>
        db.from("dryer_kiens").select("session_id, lo_key, kien, lot_transactions(ngan_id)").eq("factory_id", factoryId)
          .in("session_id", sessions).in("lo_key", lotKeys.slice(i * 200, i * 200 + 200)).order("id").range(from, to)
          .then((r) => ({ data: (r.data ?? []) as unknown as KienRow[], error: r.error })))),
  ]);
  if (fac.error) throw new Error(fac.error.message);
  if (cfg.error) throw new Error(cfg.error.message);
  const kiens = kienChunks.flat().filter((k) => k.lot_transactions?.ngan_id);
  const nganIds = [...new Set(kiens.map((k) => k.lot_transactions!.ngan_id!))];
  const nganR = nganIds.length ? await db.from("ngans").select("id, ma_ngan, ten_ngan, tinh_trang_nl").eq("factory_id", factoryId).in("id", nganIds.slice(0, 200)) : null;
  if (nganR?.error) throw new Error(nganR.error.message);
  const byId = new Map(((nganR?.data ?? []) as NganRow[]).map((n) => [n.id, n]));
  const ngans: Record<string, SheetNgan> = {};
  for (const k of kiens) {
    const n = byId.get(k.lot_transactions!.ngan_id!);
    if (n) ngans[`${k.lo_key}-${k.kien}`] = { ma: n.ma_ngan || n.ten_ngan || "", tt: n.tinh_trang_nl ?? "T" };
  }

  const c = toDryerConfig(cfg.data, line);
  const real = await followShifts(db, factoryId, shifts, c);
  return {
    line,
    factoryName: (fac.data?.name as string) || "",
    factoryKhmer: (fac.data?.ten_khmer as string) || null,
    ngaySx: ngay,
    shifts: real.map((x, i) => {
      const own = gates.filter((g) => x.session_id === g.session_id && x.shift_idx === g.shift_idx).map((g) => g.data);
      const same = shifts.filter((o) => o.ca === x.ca).length > 1;
      return {
        ca: x.ca,
        lan: same ? shifts.slice(0, i + 1).filter((o) => o.ca === x.ca).length : 0,
        caTruong: (names as Record<string, string>)[x.ca] || null,
        f05: x.f05,
        // Ca chốt trước khi F13 có cột bề dày tờ mủ: lấy lại từ lần KT gốc
        f13: x.f13.map((r) => {
          const g = r.mc2 == null && line === DRYER_LINE ? own.find((y) => y.at === r.at && `${y.lo}-${y.kien}` === r.lo) : undefined;
          return g ? { ...r, mc2: g.mc2, mc5: g.mc5 } : r;
        }),
      };
    }),
    f07: f07.map((x) => ({ ...x, caTruong: (names as Record<string, string>)[x.ca] || null })),
    ngans,
    mau: c.mau,
    mc2: c.mc2,
    mc5: c.mc5,
    mc3: c.mc3,
    capByBale: c.capByBale,
    banhMacDinh: c.banhMacDinh,
  };
}
