// Mẫu nóng ↔ lò, phần đọc / ghi DB (chỉ máy chủ, KHÔNG phải server action). Quy tắc suy thùng ở sample-plan.ts.
import type { SupabaseClient } from "@supabase/supabase-js";
import { DRYER_LINE, isDeletedKien, LATEX_LINE, msOf, ovenKiens, toDryerConfig, type DryerLine } from "@/lib/dryer/config";
import type { DryerConfig, DryerState, F05Row } from "@/lib/dryer/pacing";
import { forecastKien, liveParts, locateSample, type BoxSample, type KienPart, type LiveOven, type SampleBox, type SampleKien } from "@/lib/dryer/sample-plan";
import { getLoaiBanhConfig } from "@/lib/product-lot-config";
import { loadGradeConfigServer } from "@/lib/product-grade-server";

type Row = Record<string, unknown>;
const DAY = 86_400_000;
/** Quá mức này vẫn chưa chốt được thì thôi tính lại */
const SYNC_DAYS = 10;
/** Kiện chưa vào lò sau từng này giờ ⇒ không dự kiến nữa (vd kiện quản trị viên gửi thẳng) */
const FORECAST_MS = 12 * 3600_000;
const CHUNK = 100;

function check<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}
const chunks = <T,>(xs: T[]): T[][] => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK));
const id2 = (key: string, kien: string) => `${key}|${kien}`;

export type OvenFacts = { cfg: DryerConfig; oven: LiveOven | null; closed: Map<string, KienPart[]>; /** Loại bành của các lô đã từng vào lò */ loai: Map<string, number> };

/** Lò đang chạy + các phần đã chốt (F05) của mọi kiện thuộc các lô `keys` */
export async function loadOvenFacts(db: SupabaseClient, fid: string, keys: string[], line: DryerLine = DRYER_LINE): Promise<OvenFacts> {
  const [cfgR, sesR, ...kR] = await Promise.all([
    db.from("dryer_line_configs").select("*").eq("factory_id", fid).eq("day_chuyen", line).maybeSingle(),
    db.from("dryer_sessions").select("id, state").eq("factory_id", fid).eq("day_chuyen", line).eq("trang_thai", "dang_chay").maybeSingle(),
    ...chunks(keys).map((x) => db.from("dryer_kiens").select("session_id, shift_idx, lo_key, kien, sent_at, transaction_id, loai_banh").eq("factory_id", fid).in("lo_key", x).limit(1000)),
  ]);
  const cfg = toDryerConfig(check(cfgR) as Row | null, line);
  const ses = check(sesR) as { id: string; state: DryerState } | null;
  const seen = kR.flatMap((r) => check(r) as { session_id: string; shift_idx: number; lo_key: string; kien: string; sent_at: string | null; transaction_id: string | null; loai_banh: number | null }[]);
  // Kiện đã xoá ở Thành phẩm vẫn còn trong F05 đã chốt, nhưng không còn là kiện thật
  const keyOf = (x: (typeof seen)[number]) => `${x.session_id}:${x.shift_idx}:${id2(x.lo_key, x.kien)}`;
  const alive = new Set(seen.filter((x) => !isDeletedKien(x)).map(keyOf));
  const deleted = new Set(seen.map(keyOf).filter((k) => !alive.has(k)));
  const wanted = new Set(seen.map((x) => `${x.session_id}:${x.shift_idx}`));
  const [shR, liveR] = await Promise.all([
    seen.length
      ? db.from("dryer_shifts").select("session_id, shift_idx, ca, closed_at, f05").in("session_id", [...new Set(seen.map((x) => x.session_id))])
        .in("shift_idx", [...new Set(seen.map((x) => x.shift_idx))]).order("closed_at").limit(1000)
      : null,
    ses ? db.from("dryer_kiens").select("*").eq("session_id", ses.id).gte("shift_idx", Math.min(ses.state.shiftIdx, ...ses.state.closed.map((x) => x.shiftIdx))).order("thu_tu").limit(1000) : null,
  ]);
  const want = new Set(keys);
  const closed: OvenFacts["closed"] = new Map();
  for (const x of (shR ? check(shR) : []) as { session_id: string; shift_idx: number; ca: string; f05: F05Row[] }[]) {
    if (!wanted.has(`${x.session_id}:${x.shift_idx}`)) continue;
    for (const r of x.f05) {
      for (const l of r.lots) {
        if (!want.has(l.key)) continue;
        const id = id2(l.key, l.lo.slice(l.lo.lastIndexOf("-") + 1));
        if (deleted.has(`${x.session_id}:${x.shift_idx}:${id}`)) continue;
        closed.set(id, [...(closed.get(id) ?? []), { sessionId: x.session_id, box: r.box, so: r.so, ca: x.ca, ra: r.ra, banh: l.banh, closed: true }]);
      }
    }
  }
  const oven = ses && { id: ses.id, ...ovenKiens(ses.state, check(liveR!) as Row[], cfg) };
  return { cfg, oven, closed, loai: new Map(seen.flatMap((x) => (x.loai_banh == null ? [] : [[x.lo_key, Number(x.loai_banh)] as const]))) };
}

/** Thùng của 1 mẫu. `du_kien` = kiện chưa quét ở lò. */
export function findSampleBox(
  f: OvenFacts, p: { key: string; kien: SampleKien; mau: number; perKien: number; forecast: boolean }, now: number,
): { nguon: "that" | "du_kien"; at: SampleBox } | null {
  const done = f.closed.get(id2(p.key, p.kien)) ?? [];
  const parts = f.oven ? [...done, ...liveParts(f.oven, f.cfg, p.key, p.kien, now)] : done;
  const real = locateSample(p.kien, p.mau, p.perKien, parts);
  if (real) return { nguon: "that", at: real };
  if (!f.oven || !p.forecast) return null;
  const left = p.perKien - parts.reduce((n, x) => n + x.banh, 0);
  const at = locateSample(p.kien, p.mau, p.perKien, [...parts, ...forecastKien(f.oven, f.cfg, p.key, p.kien, left, p.perKien, now)]);
  return at && { nguon: "du_kien", at };
}

export async function perKienOf(fid: string): Promise<(key: string, f: OvenFacts) => number> {
  const grade = await loadGradeConfigServer(fid);
  // Lô chưa vào lò: coi như cùng loại bành với kiện quét cuối
  return (key, f) => getLoaiBanhConfig(key.split("|")[0].toUpperCase(), f.loai.get(key) ?? f.oven?.kiens.at(-1)?.loaiBanh ?? f.cfg.loaiBanh, grade).max_per_kien;
}

type SyncRow = {
  id: string; lo_key: string; kien: SampleKien; mau_so: number; do_luc: string | null; thung: string | null; ca_sx: string | null; thung_nguon: string | null;
  thung_that: string | null; thung_ra: string | null; thung_chot: boolean; dryer_session_id: string | null; dryer_box: number | null;
};
export type BoxChange = { id: string; tu: string | null; sang: string };

/**
 * Tính lại thùng của các mẫu chưa chốt. Dòng "sửa tay" giữ số thùng + ca người đo ghi, chỉ cập nhật `thung_that`;
 * `useReal` = các dòng sửa tay được đưa về thùng thật.
 */
export async function syncSamples(db: SupabaseClient, fid: string, opt: { sheetId?: string; useReal?: string[] } = {}): Promise<BoxChange[]> {
  let q = db.from("quick_measurement_rows")
    .select("id, lo_key, kien, mau_so, do_luc, thung, ca_sx, thung_nguon, thung_that, thung_ra, thung_chot, dryer_session_id, dryer_box")
    .eq("factory_id", fid).not("lo_key", "is", null);
  q = opt.sheetId ? q.eq("sheet_id", opt.sheetId) : q.eq("thung_chot", false).gte("do_luc", new Date(Date.now() - SYNC_DAYS * DAY).toISOString());
  const force = new Set(opt.useReal);
  const rows = (check(await q.order("do_luc", { ascending: false }).limit(500)) as SyncRow[])
    .filter((r) => !r.thung_chot || force.has(r.id));
  if (!rows.length) return [];
  const lineOf = (key: string): DryerLine => (/^(csr|svr)?(10|20)\|/.test(key) ? DRYER_LINE : LATEX_LINE);
  const load = (line: DryerLine) => {
    const keys = [...new Set(rows.map((r) => r.lo_key))].filter((k) => lineOf(k) === line);
    return keys.length ? loadOvenFacts(db, fid, keys, line) : null;
  };
  const [tap, nuoc, perKien] = await Promise.all([load(DRYER_LINE), load(LATEX_LINE), perKienOf(fid)]);
  const now = Date.now();
  const out: BoxChange[] = [];
  await Promise.all(rows.map(async (r) => {
    const facts = (lineOf(r.lo_key) === DRYER_LINE ? tap : nuoc)!;
    const x = findSampleBox(facts, {
      key: r.lo_key, kien: r.kien, mau: r.mau_so, perKien: perKien(r.lo_key, facts), forecast: now - (msOf(r.do_luc) ?? 0) < FORECAST_MS,
    }, now);
    // Chưa suy được: giữ số đang có, chỉ gỡ khi trước đó là thùng thật (vd huỷ ca, kiện về lại danh sách chưa vào lò)
    if (!x && r.thung_nguon !== "that") return;
    const tay = r.thung_nguon === "tay" && !(force.has(r.id) && x);
    const so = x ? String(x.at.so) : null;
    const want = {
      dryer_session_id: x?.at.sessionId ?? null, dryer_box: x?.at.box ?? null, thung_that: so, thung_chot: !!x?.at.chot && x.nguon === "that",
      ...(tay ? {} : { thung_nguon: x?.nguon ?? "du_kien", ...(x ? { thung: so, ca_sx: `Ca ${x.at.ca}` } : {}) }),
    };
    const ra = x?.at.ra ?? null;
    const same = (msOf(r.thung_ra) ?? 0) === Math.round(ra ?? 0) && Object.entries(want).every(([k, v]) => r[k as keyof SyncRow] === v);
    if (same) return;
    // Người đo vừa sửa dòng này (đổi thùng / đổi mẫu) thì bỏ qua, lượt sau tính lại
    let u = db.from("quick_measurement_rows").update({ ...want, thung_ra: ra ? new Date(ra).toISOString() : null })
      .eq("id", r.id).eq("lo_key", r.lo_key).eq("mau_so", r.mau_so);
    u = r.thung_nguon ? u.eq("thung_nguon", r.thung_nguon) : u.is("thung_nguon", null);
    const done = check(await u.select("id")) as unknown[];
    if (done.length && !tay && so && so !== r.thung) out.push({ id: r.id, tu: r.thung, sang: so });
  }));
  return out;
}

/** Mẫu gắn với các thùng gần đây của phiên lò. Chưa chạy migration 20261287 / lỗi đọc ⇒ rỗng, không được làm hỏng màn lò. */
export async function loadBoxSamples(db: SupabaseClient, sessionId: string, fromBox: number): Promise<BoxSample[]> {
  const { data, error } = await db.from("quick_measurement_rows")
    .select("id, sheet_id, dryer_box, lo, kien, mau_so, ket_qua, do_luc, nguoi_do, thung_nguon, thung, thung_that")
    .eq("dryer_session_id", sessionId).gt("dryer_box", fromBox).order("do_luc", { ascending: false }).limit(100);
  if (error) return [];
  const val = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  return (data as Row[]).map((r) => {
    const kq = (r.ket_qua ?? {}) as Row;
    return {
      id: String(r.id), sheetId: String(r.sheet_id), box: Number(r.dryer_box), lo: String(r.lo ?? ""), kien: String(r.kien), mau: Number(r.mau_so),
      po: val(kq.Po), mo: val(kq.Mo), at: msOf(r.do_luc) ?? 0, by: String(r.nguoi_do ?? ""), duKien: r.thung_nguon === "du_kien",
      ghi: r.thung_nguon === "tay" && r.thung !== r.thung_that ? String(r.thung ?? "") || null : null,
    };
  });
}
