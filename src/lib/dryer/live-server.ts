// Đọc trạng thái lò sấy cho màn xem và trợ lý AI — CHỈ máy chủ, CHỈ ĐỌC. Nơi gọi tự kiểm quyền.
// Không gọi syncDryer: hàm đó nhận kiện mới quét và gửi kiện vào Thành phẩm.

import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { loadLatestProcessParam } from "@/lib/process-latest";
import { getFactoryProductionDayISO } from "@/lib/date-utils";
import { DRYER_LINE, msOf, ovenKiens, toBoxQcs, toDryerConfig, toDryerMode, type DryerLine, type DryerMode } from "@/lib/dryer/config";
import { loadBoxSamples } from "@/lib/dryer/sample-server";
import { followShifts } from "@/lib/dryer/product-follow";
import { rowsLechKg, type LiveDay, type LiveSession } from "@/lib/dryer/live";
import type { DryerConfig, DryerGate, DryerState, DryerStop, F05Row } from "@/lib/dryer/pacing";

export type DryerLive = { serverNow: number; cfg: DryerConfig; mode: DryerMode; session: LiveSession | null; day: LiveDay };

type Row = Record<string, unknown>;

function check<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

/** Trạng thái lò của 1 dây chuyền ngay lúc này */
export async function readDryerLive(fid: string, line: DryerLine = DRYER_LINE): Promise<DryerLive> {
  const db = getSupabaseAdmin();
  const [cfgR, sesR] = await Promise.all([
    db.from("dryer_line_configs").select("*").eq("factory_id", fid).eq("day_chuyen", line).maybeSingle(),
    db.from("dryer_sessions").select("id, state, ngay_sx").eq("factory_id", fid).eq("day_chuyen", line).eq("trang_thai", "dang_chay").maybeSingle(),
  ]);
  const cfg = toDryerConfig(check(cfgR) as Row | null, line);
  const ses = check(sesR) as { id: string; state: DryerState; ngay_sx: string } | null;
  const ngaySx = ses?.ngay_sx ?? getFactoryProductionDayISO(new Date());

  const [dayR, open] = await Promise.all([
    db.from("dryer_shifts").select("session_id, shift_idx, ca, f05, closed_at").eq("factory_id", fid).eq("day_chuyen", line).eq("ngay_sx", ngaySx).order("closed_at").limit(20),
    ses ? readSession(fid, ses, cfg) : null,
  ]);
  const shifts = await followShifts(db, fid, check(dayR) as { session_id: string; shift_idx: number; ca: string; f05: F05Row[]; closed_at: string }[], cfg);
  const p = await loadLatestProcessParam(db, fid, line, open?.csr ?? null);

  return {
    serverNow: Date.now(),
    cfg,
    mode: toDryerMode(p),
    session: open?.session ?? null,
    day: {
      ngaySx,
      banh: shifts.flatMap((x) => x.f05).reduce((n, r) => n + r.banh, 0),
      lechKg: rowsLechKg(shifts.flatMap((x) => x.f05), cfg),
      // Chốt ca lúc lò đang dừng ⇒ bản chụp chưa có giờ chạy lại: tính tới lúc chốt
      shifts: shifts.map((x) => ({ ca: x.ca, thung: x.f05.length, banh: x.f05.reduce((n, r) => n + r.banh, 0) })),
      stops: [...new Map(shifts.flatMap((x) => x.f05.flatMap((r) => r.stops.map((v): [number, DryerStop] => [v.from, { ...v, to: v.to ?? msOf(x.closed_at) }])))).values()],
    },
  };
}

async function readSession(fid: string, ses: { id: string; state: DryerState; ngay_sx: string }, cfg: DryerConfig): Promise<{ session: LiveSession; csr: string | null }> {
  const db = getSupabaseAdmin();
  const saved = ses.state;
  const [kR, qR, prevR, csrR, samples] = await Promise.all([
    db.from("dryer_kiens").select("*").eq("session_id", ses.id).gte("shift_idx", Math.min(saved.shiftIdx, ...saved.closed.map((x) => x.shiftIdx))).order("thu_tu").limit(1000),
    db.from("dryer_box_qc").select("*").eq("session_id", ses.id).gt("box", saved.originBox).limit(1000),
    db.from("dryer_shifts").select("f05").eq("session_id", ses.id).order("shift_idx", { ascending: false }).limit(1),
    db.from("product_confirm_drafts").select("loai_csr").eq("dryer_session_id", ses.id).eq("dryer_manual", false).order("created_at", { ascending: false }).limit(1),
    loadBoxSamples(db, ses.id, saved.base - 40),
  ]);
  const { st, kiens } = ovenKiens(saved, check(kR) as Row[], cfg);
  // Chỉ vài thùng cuối của ca trước còn nằm trong khung nhìn
  const prev = ((check(prevR) as { f05: F05Row[] }[])[0]?.f05 ?? []).filter((r) => r.box > st.lockTo - 6);
  const keys = [...new Set([...kiens.map((k) => k.key), ...prev.flatMap((r) => r.lots.map((l) => l.key))])];
  const gates = keys.length
    ? check(await db.from("dryer_gates").select("lo_key, data").eq("factory_id", fid).in("lo_key", keys).order("checked_at").limit(500)) as { lo_key: string; data: DryerGate }[]
    : [];
  return {
    csr: (check(csrR) as { loai_csr: string }[])[0]?.loai_csr ?? null,
    session: {
      id: ses.id, ngaySx: ses.ngay_sx, st, kiens, prev, qc: toBoxQcs(check(qR) as Row[]), samples,
      gates: Object.fromEntries(gates.filter((g) => !g.data.packOnly).map((g) => [g.lo_key, g.data])),
    },
  };
}
