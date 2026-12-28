"use server";

// Màn Lò sấy trên máy tính — CHỈ ĐỌC. Không gọi syncDryer: hàm đó nhận kiện mới quét và gửi kiện vào Thành phẩm.

import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { assertProductAccess } from "@/app/dashboard/product/confirm/report-access";
import { loadLatestProcessParam } from "@/lib/process-latest";
import { getFactoryProductionDayISO } from "@/lib/date-utils";
import { DRYER_LINE, msOf, toBoxQcs, toDryerConfig, toDryerKien, toDryerMode, type DryerMode } from "@/lib/dryer/config";
import { loadBoxSamples } from "@/lib/dryer/sample-server";
import type { LiveDay, LiveSession } from "@/lib/dryer/live";
import type { DryerConfig, DryerGate, DryerState, DryerStop, F05Row } from "@/lib/dryer/pacing";

export type DryerLive = { serverNow: number; cfg: DryerConfig; mode: DryerMode; session: LiveSession | null; day: LiveDay };
export type DryerLiveResult = { ok: true; data: DryerLive } | { ok: false; error: string };

type Row = Record<string, unknown>;

function check<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

export async function loadDryerLive(token: string | null, factoryId: string): Promise<DryerLiveResult> {
  try {
    await assertProductAccess(token, factoryId, ["product.view"], "xem lò sấy");
    return { ok: true, data: await read(factoryId) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Không tải được lò sấy." };
  }
}

async function read(fid: string): Promise<DryerLive> {
  const db = getSupabaseAdmin();
  const [cfgR, sesR] = await Promise.all([
    db.from("dryer_line_configs").select("*").eq("factory_id", fid).eq("day_chuyen", DRYER_LINE).maybeSingle(),
    db.from("dryer_sessions").select("id, state, ngay_sx").eq("factory_id", fid).eq("day_chuyen", DRYER_LINE).eq("trang_thai", "dang_chay").maybeSingle(),
  ]);
  const cfg = toDryerConfig(check(cfgR) as Row | null);
  const ses = check(sesR) as { id: string; state: DryerState; ngay_sx: string } | null;
  const ngaySx = ses?.ngay_sx ?? getFactoryProductionDayISO(new Date());

  const [dayR, open] = await Promise.all([
    db.from("dryer_shifts").select("f05, closed_at").eq("factory_id", fid).eq("day_chuyen", DRYER_LINE).eq("ngay_sx", ngaySx).order("closed_at").limit(20),
    ses ? readSession(fid, ses) : null,
  ]);
  const shifts = check(dayR) as { f05: F05Row[]; closed_at: string }[];
  const p = await loadLatestProcessParam(db, fid, DRYER_LINE, open?.csr ?? null);

  return {
    serverNow: Date.now(),
    cfg,
    mode: toDryerMode(p),
    session: open?.session ?? null,
    day: {
      ngaySx,
      banh: shifts.flatMap((x) => x.f05).reduce((n, r) => n + r.banh, 0),
      // Chốt ca lúc lò đang dừng ⇒ bản chụp chưa có giờ chạy lại: tính tới lúc chốt
      stops: [...new Map(shifts.flatMap((x) => x.f05.flatMap((r) => r.stops.map((v): [number, DryerStop] => [v.from, { ...v, to: v.to ?? msOf(x.closed_at) }])))).values()],
    },
  };
}

async function readSession(fid: string, ses: { id: string; state: DryerState; ngay_sx: string }): Promise<{ session: LiveSession; csr: string | null }> {
  const db = getSupabaseAdmin();
  const st = ses.state;
  const pinned = new Set(Object.values(st.pins).flat().map((p) => p.id));
  const [kR, qR, prevR, csrR, samples] = await Promise.all([
    db.from("dryer_kiens").select("*").eq("session_id", ses.id).gte("shift_idx", Math.min(st.shiftIdx, ...st.closed.map((x) => x.shiftIdx))).order("thu_tu").limit(1000),
    db.from("dryer_box_qc").select("*").eq("session_id", ses.id).gt("box", st.originBox).limit(1000),
    db.from("dryer_shifts").select("f05").eq("session_id", ses.id).order("shift_idx", { ascending: false }).limit(1),
    db.from("product_confirm_drafts").select("loai_csr").eq("dryer_session_id", ses.id).eq("dryer_manual", false).order("created_at", { ascending: false }).limit(1),
    loadBoxSamples(db, ses.id, st.base - 40),
  ]);
  const kiens = (check(kR) as Row[]).map(toDryerKien).filter((k) => k.shiftIdx >= st.shiftIdx || pinned.has(k.id));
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
      gates: Object.fromEntries(gates.map((g) => [g.lo_key, g.data])),
    },
  };
}
