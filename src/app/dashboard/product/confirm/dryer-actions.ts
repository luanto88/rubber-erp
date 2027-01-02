"use server";

// Màn Lò sấy, mỗi dây chuyền 1 lò chạy riêng (không truyền dây chuyền = Mủ tạp) — đọc phiên lò, chạy engine src/lib/dryer/*, ghi bằng RPC dryer_commit (migration 20261280).
// Không tin client: thao tác gửi lên chỉ là "ý định" (DryerOp), máy chủ tự tính lại trên dữ liệu mới nhất.

import { ovenBrief, type OvenBrief } from "@/lib/dryer/live";
import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { assertProductAccess, assertProductAdmin, PRODUCT_CREATE_PERMISSIONS, resolveProductActor } from "@/app/dashboard/product/confirm/report-access";
import { submitDraftsAs } from "@/app/dashboard/product/confirm/draft-submit";
import { markLotPredictionRealized } from "@/app/dashboard/product/predict/prediction-server";
import { getLoaiBanhConfig } from "@/lib/product-lot-config";
import { loadGradeConfigServer } from "@/lib/product-grade-server";
import { loadPackagingConfigServer } from "@/lib/product-packaging-server";
import { loadPalletComponentsServer } from "@/lib/pallet-components-server";
import { isNapCode, palletNeedsNap, parseNapMap } from "@/lib/pallet-nap";
import { loadLatestProcessParam } from "@/lib/process-latest";
import { getFactoryProductionDayISO } from "@/lib/date-utils";
import { fetchAllPaginated } from "@/lib/supabase-helpers";
import { buildCommit, type DryerEventKind, type DryerSnapshot } from "@/lib/dryer/commit";
import {
  DRYER_LINE, DRYER_LINES, LATEX_LINE, msOf as ms, ovenKiens, toBoxQcs, toDryerConfig, toDryerMode, toTrough, type DryerLine, type DryerMode,
} from "@/lib/dryer/config";
import { nextTrough, troughError, type DryerTrough, type TankTroughs } from "@/lib/dryer/trough";
import { dayChuyenForCsr } from "@/lib/product-lot-config";
import { canOperate, canStop, denyCa, denyOp, type DryerAccess } from "@/lib/dryer/access";
import { applyOp, type DryerOp } from "@/lib/dryer/ops";
import type { PackInput } from "@/lib/dryer/pack";
import { saveDraftKien } from "@/app/dashboard/product/confirm/actions";
import { loadNlLots } from "@/app/dashboard/product/predict/nl-server";
import { NL_BANH, NL_MAX, nlOpenKien, nlPickable, nlTotal, thuPhamOf, type NlKien } from "@/lib/ngoai-le";
import { normalizeTham } from "@/lib/product-packaging";
import { loadBoxSamples, syncSamples } from "@/lib/dryer/sample-server";
import type { BoxSample } from "@/lib/dryer/sample-plan";
import {
  autoSend, canCancelShift, checkStart, currentPushMs, DEFAULT_PUSH_MS, isLive, kiensInBox, kienState, leftInOven, lotKey, startEmptyState, startState, stripYear,
  type BoxQc, type DryerConfig, type DryerGate, type DryerKien, type DryerLeft, type DryerState,
} from "@/lib/dryer/pacing";

const MIN = 60_000;
/** Ca kết thúc sát 05:00 ⇒ ca sau vẫn thuộc ngày SX mới */
const NEXT_SHIFT_DAY_LEAD_MS = 2 * 3600_000;
/** Kiện ca sau quét trước lúc giao ca vẫn nhận */
const EARLY_SCAN_MS = 3 * 3600_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type LooseDraft = { id: string; lo: string; kien: string; banh: number; csr: string; ca: string; ngaySx: string; by: string; mine: boolean; manual: boolean };

/** `left` = mủ còn trong lò theo ca phả; `pushMs` = thời gian xích lần chạy đó */
export type DryerLast = { ca: string; keep: boolean; left?: { ca: string; n: number }[]; pushMs?: number };

export type DryerData = {
  serverNow: number;
  /** Người đang xem được thao tác gì */
  access: DryerAccess;
  cfg: DryerConfig;
  /** Chế độ sấy hiện hành (Kiểm soát quá trình) */
  mode: DryerMode;
  /** Ca A/B/C đang có người được phân công */
  cas: string[];
  assets: { id: string; ma: string; ten: string }[];
  /** Lần tắt lò gần nhất: ca chốt cuối; `keep` = đổi ca, mủ còn trong lò. null = chưa từng chạy, hoặc lò đang chạy */
  last: DryerLast | null;
  line: DryerLine;
  /** Mủ nước: mương đã cán gần đây (cũ → mới), mương của các hồ đang sản xuất, mương nên cán kế */
  latex?: { troughs: DryerTrough[]; tanks: TankTroughs[]; next: ReturnType<typeof nextTrough> };
  /** Kiện của dây chuyền này đã Lưu tạm mà chưa vào lò (lò tắt, quét cho ca khác, lô khác chưa gán được), của mọi người */
  loose: LooseDraft[];
  /** Cân ép bao gói các lô gần đây, mới nhất trước — để gợi ý số lô bọc / thảm */
  packs?: Partial<PackInput>[];
  session: null | {
    id: string;
    ngaySx: string;
    st: DryerState;
    kiens: DryerKien[];
    csr: Record<string, string>;
    /** Bọc / pallet / thảm từng kiện của ca đang chạy (kiện đã gửi, bản lưu cũ trên máy: không có thảm) */
    info: Record<string, { boc: string; pallet: string; tham?: string; chiThi?: string; nganId?: string }>;
    /** Số bành mỗi kiện của ca đang giao nhận được tối đa (36 trừ phần đã ghi chỗ khác), gồm cả kiện đã gửi */
    full?: Record<string, number>;
    qc: Record<number, BoxQc>;
    gates: DryerGate[];
    /** Lô ngoại lệ / CSR5 đã đầy mà chưa nhập cân ép (khoá lô) */
    packNeed?: string[];
    sendErrors: Record<string, string>;
    /** Mẫu nóng Po / Mo của các thùng gần đây. Bản lưu cũ trên máy không có. */
    samples?: BoxSample[];
  };
};

export type DryerResult = { ok: true; data: DryerData } | { ok: false; error: string; auth?: boolean; data?: DryerData };

type Row = Record<string, unknown>;
type DraftRow = {
  id: string; ma_lo: string; kien: DryerKien["kien"]; so_banh: number; loai_csr: string; loai_banh: number;
  ca: string; dryer_session_id: string | null; dryer_manual: boolean;
  ngay_sx: string; created_by: string | null; created_at: string; boc: string | null; pallet: string[] | null; ngan_id: string | null;
  tham: string | null; chi_thi: string | null; ghi_chu_quet: string | null;
};
const DRAFT_COLS = "id, ma_lo, kien, so_banh, loai_csr, loai_banh, ca, dryer_session_id, dryer_manual, ngay_sx, created_by, created_at, boc, pallet, ngan_id, tham, chi_thi, ghi_chu_quet";
type Ctx = {
  fid: string;
  line: DryerLine;
  userId: string;
  data: DryerData;
  version: number;
  /** Mủ phiên trước để lại (lò đang tắt) */
  left: DryerLeft[];
  drafts: Map<string, DraftRow>;
  maxPerKien: (k: DryerKien) => number;
  /** Người được phân công từng ca */
  staff: Map<string, string>;
};

class VersionError extends Error {}

/** Mủ nước: 1 kiện có thể lấy mủ 2 hồ (2 nháp cùng lô, cùng kiện) ⇒ phân biệt thêm theo hồ */
const lotOf = (d: DraftRow, line: DryerLine) => ({
  key: lotKey(d.loai_csr, d.ma_lo), lo: stripYear(d.ma_lo), kien: d.kien, banh: Number(d.so_banh), loaiBanh: Number(d.loai_banh),
  ...(line === LATEX_LINE && d.ngan_id ? { phan: d.ngan_id } : {}),
});
const num = (v: unknown) => Number(v);
const infoOf = (x: { boc: string | null; pallet: string[] | null; tham?: string | null; chi_thi?: string | null; ngan_id?: string | null }) => ({
  ...(x.ngan_id ? { nganId: x.ngan_id } : {}),
  ...(x.chi_thi ? { chiThi: x.chi_thi } : {}),
  boc: x.boc ?? "", pallet: (x.pallet ?? []).join(", "), ...(x.tham ? { tham: normalizeTham(x.tham) } : {}),
});

function check<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

const asLine = (v: unknown): DryerLine => (v == null ? DRYER_LINE : DRYER_LINES.find((x) => x === v) ?? fail("Dây chuyền không hợp lệ."));
function fail(message: string): never {
  throw new Error(message);
}

type SentLot = { txId: string; ma_lo: string; max: number };
/** Mỗi kiện của ca đang giao (hoặc ca chờ nhập số) nhận được tối đa bao nhiêu bành. `sent` = kiện đã gửi */
async function loadFull(fid: string, st: DryerState, kiens: DryerKien[], drafts: Map<string, DraftRow>, sent: Map<string, SentLot>, perKien: (k: DryerKien) => number): Promise<Record<string, number>> {
  const mine = kiens.filter((k) => k.shiftIdx === (st.pend ?? st).shiftIdx && !k.manual && (k.sentAt ? sent.has(k.id) : drafts.has(k.id)));
  const lots = [...new Set(mine.map((k) => (sent.get(k.id) ?? drafts.get(k.id)!).ma_lo))];
  if (!lots.length) return {};
  const db = getSupabaseAdmin();
  const [tx, dr] = await Promise.all([
    db.from("lot_transactions").select("id, kien_a, kien_b, kien_c, kien_d, lots!inner(factory_id, ma_lo, loai_csr)").eq("lots.factory_id", fid).in("lots.ma_lo", lots).limit(1000),
    db.from("product_confirm_drafts").select("id, ma_lo, loai_csr, kien, so_banh").eq("factory_id", fid).in("ma_lo", lots).limit(1000),
  ]);
  const txs = check(tx) as unknown as (Row & { lots: { ma_lo: string; loai_csr: string } })[];
  const others = check(dr) as { id: string; ma_lo: string; loai_csr: string; kien: string; so_banh: number }[];
  return Object.fromEntries(mine.map((k) => {
    const own = sent.get(k.id);
    const used = txs.reduce((n, x) => n + (x.id !== own?.txId && lotKey(x.lots.loai_csr, x.lots.ma_lo) === k.key ? Number(x[`kien_${k.kien.toLowerCase()}`] || 0) : 0), 0)
      + others.reduce((n, x) => n + (x.id !== k.id && x.kien === k.kien && lotKey(x.loai_csr, x.ma_lo) === k.key ? Number(x.so_banh) : 0), 0);
    return [k.id, Math.max(k.banh, (own?.max ?? perKien(k)) - used)];
  }));
}

/** Người đứng tên các kiện ca trước chuyển sang: người đã bấm nhận ca, chưa nhận thì người được phân công ca đó */
async function nextOwner(ctx: Ctx): Promise<string | null> {
  const s = ctx.data.session!;
  if (!s.st.wait) {
    const r = check(await getSupabaseAdmin().from("dryer_events").select("actor_id").eq("session_id", s.id).eq("kind", "receive").order("version", { ascending: false }).limit(1));
    const id = (r as { actor_id: string }[])[0]?.actor_id;
    if (id) return id;
  }
  return ctx.staff.get(s.st.ca) ?? null;
}

/** Mương đã cán gần đây + mương của các hồ đang sản xuất */
async function loadTroughs(fid: string, ses: { id: string; shiftIdx: number } | null): Promise<NonNullable<DryerData["latex"]>> {
  const db = getSupabaseAdmin();
  const [castR, tankR] = await Promise.all([
    db.from("dryer_troughs").select("*").eq("factory_id", fid).order("cast_at", { ascending: false }).limit(60),
    db.from("latex_tanks").select("ngan_id, ma_ho, ngans!inner(trang_thai), latex_tank_troughs(so_muong, ma_muong, la_bot, gio_can_du_kien, sort_order)")
      .eq("factory_id", fid).eq("ngans.trang_thai", "Đang sản xuất").limit(50),
  ]);
  const troughs = (check(castR) as Row[]).map((r) => toTrough(r, ses?.id ?? null, ses?.shiftIdx ?? null)).reverse();
  type Tank = { ngan_id: string; ma_ho: string; latex_tank_troughs: { so_muong: string; ma_muong: string | null; la_bot: boolean; gio_can_du_kien: string | null; sort_order: number }[] };
  const tanks: TankTroughs[] = (check(tankR) as unknown as Tank[]).map((x) => ({
    ho: x.ma_ho,
    muongs: [...x.latex_tank_troughs].sort((a, b) => Number(a.la_bot) - Number(b.la_bot) || a.sort_order - b.sort_order)
      .map((m) => ({ troughId: `${x.ngan_id}:${m.so_muong}`, muong: m.ma_muong || m.so_muong, duKien: ms(m.gio_can_du_kien) })),
  }));
  const from = (x: TankTroughs) => Math.min(...x.muongs.map((m) => m.duKien ?? Infinity));
  tanks.sort((a, b) => (from(a) === from(b) ? a.ho.localeCompare(b.ho) : from(a) - from(b)));
  return { troughs, tanks, next: nextTrough(tanks, troughs) };
}

async function load(fid: string, userId: string, line: DryerLine): Promise<Ctx> {
  const db = getSupabaseAdmin();
  const [cfgR, sesR, asgR, assets, grade, freeR, roleR, bossR, packR] = await Promise.all([
    db.from("dryer_line_configs").select("*").eq("factory_id", fid).eq("day_chuyen", line).maybeSingle(),
    db.from("dryer_sessions").select("id, version, state, ngay_sx, opened_at").eq("factory_id", fid).eq("day_chuyen", line)
      .eq("trang_thai", "dang_chay").maybeSingle(),
    db.from("production_shift_assignments").select("ca, assigned_user_id").eq("factory_id", fid).eq("is_active", true).in("ca", ["A", "B", "C"]),
    fetchAllPaginated<{ id: string; ma_tb: string; ten_tb: string }>((from, to) =>
      db.from("maintenance_assets").select("id, ma_tb, ten_tb").eq("factory_id", fid).eq("bo_phan", line).eq("trang_thai", "active")
        .order("ma_tb").order("id").range(from, to)),
    loadGradeConfigServer(fid),
    db.from("product_confirm_drafts").select(DRAFT_COLS).eq("factory_id", fid).eq("day_chuyen", line).is("dryer_session_id", null)
      .order("created_at", { ascending: false }).order("id").limit(200),
    db.from("profiles").select("role").eq("id", userId).maybeSingle(),
    db.rpc("product_is_plant_director", { p_factory_id: fid, p_user_id: userId }),
    db.from("dryer_gates").select("ep:data->ep").eq("factory_id", fid).not("data->ep", "is", null).order("checked_at", { ascending: false }).limit(60),
  ]);
  const asg = check(asgR) as { ca: string; assigned_user_id: string | null }[];
  const myCas = new Set(asg.filter((r) => r.assigned_user_id === userId).map((r) => r.ca));
  const cfg = toDryerConfig(check(cfgR) as Row | null, line);
  const last = check(sesR) ? null : await lastClosed(fid, line);
  const ses = check(sesR) as { id: string; version: number; state: DryerState; ngay_sx: string; opened_at: string } | null;
  const free = (check(freeR) as DraftRow[]).reverse();
  const drafts = new Map<string, DraftRow>();
  const maxPerKien = (k: DryerKien) => {
    const d = drafts.get(k.id);
    if (!d) throw new Error(`Không còn nháp của kiện ${k.lo}-${k.kien}.`);
    return getLoaiBanhConfig(d.loai_csr, Number(d.loai_banh), grade).max_per_kien;
  };
  let session: DryerData["session"] = null;
  let sentLots = new Map<string, SentLot>();

  if (ses) {
    const keepFrom = Math.min(ses.state.shiftIdx, ...ses.state.closed.map((s) => s.shiftIdx));
    const since = (ms(await lastShiftEnd(ses.id)) ?? ms(ses.opened_at)!) - EARLY_SCAN_MS;
    const [kR, qR, gR, inR, samples] = await Promise.all([
      db.from("dryer_kiens").select("*").eq("session_id", ses.id).gte("shift_idx", keepFrom).order("thu_tu").limit(1000),
      db.from("dryer_box_qc").select("*").eq("session_id", ses.id).gt("box", ses.state.originBox).limit(1000),
      db.from("dryer_gates").select("data").eq("session_id", ses.id).gte("shift_idx", ses.state.shiftIdx - 1).order("checked_at").limit(500),
      db.from("product_confirm_drafts").select(DRAFT_COLS).eq("dryer_session_id", ses.id).limit(500),
      loadBoxSamples(db, ses.id, ses.state.base - cfg.soThung),
    ]);
    const inOven = check(inR) as DraftRow[];
    for (const d of [...inOven, ...free.filter((x) => ms(x.created_at)! >= since)]) drafts.set(d.id, d);
    const kienRows = check(kR) as Row[];
    const { st, kiens } = ovenKiens(ses.state, kienRows, cfg);
    const txIds = new Map(kienRows.filter((r) => isLive({ shiftIdx: num(r.shift_idx) }, st) && r.transaction_id).map((r) => [String(r.transaction_id), String(r.id)]));
    const sentTx = txIds.size
      ? check(await db.from("lot_transactions").select("id, boc, pallet, chi_thi, ngan_id, created_by, lots!inner(ma_lo, loai_csr, loai_banh)").in("id", [...txIds.keys()].slice(-200))) as unknown as { id: string; boc: string | null; pallet: string[] | null; chi_thi: string | null; ngan_id: string | null; created_by: string | null; lots: { ma_lo: string; loai_csr: string; loai_banh: number } }[]
      : [];
    if (sentTx.some((x) => x.created_by === userId)) myCas.add(st.ca);
    session = {
      id: ses.id,
      ngaySx: ses.ngay_sx,
      st,
      kiens,
      csr: Object.fromEntries(inOven.map((d) => [d.id, d.loai_csr])),
      info: Object.fromEntries([...inOven.map((d) => [d.id, infoOf(d)] as const), ...sentTx.map((x) => [txIds.get(x.id)!, infoOf(x)] as const)]),
      qc: toBoxQcs(check(qR) as Row[]),
      gates: (check(gR) as { data: DryerGate }[]).map((g) => g.data),
      sendErrors: {},
      samples,
    };
    sentLots = new Map(sentTx.map((x) => [txIds.get(x.id)!, { txId: x.id, ma_lo: x.lots.ma_lo, max: getLoaiBanhConfig(x.lots.loai_csr, Number(x.lots.loai_banh), grade).max_per_kien }]));
    // Chỉ giữ lô đang có mặt cho gọn; kiện mới vào lò thì attachScanned tra lại lần KT cũ
    const here = new Set(session.kiens.map((k) => k.key));
    st.gated = (st.gated ?? []).filter((key) => here.has(key));
  }

  // Quét kiện cho ca nào thì coi như đang trực ca đó. Lò tắt: chỉ tính kiện của ngày sản xuất hôm nay
  const today = getFactoryProductionDayISO(new Date());
  const live = ses ? [...drafts.values()] : free.filter((d) => d.ngay_sx === today);
  for (const d of live) if (d.created_by === userId) myCas.add(d.ca);

  const owners = [...new Set(free.map((d) => d.created_by).filter((v): v is string => !!v))];
  const names = new Map(owners.length
    ? (check(await db.from("profiles").select("id, full_name, username").in("id", owners)) as Row[]).map((r) => [String(r.id), String(r.full_name || r.username || "")])
    : []);

  const left = last?.keep ? leftInOven(last.st, cfg) : [];
  const lastCsr = [...(session?.kiens ?? [])].reverse().map((k) => !k.manual && drafts.get(k.id)?.loai_csr).find(Boolean) || null;
  const [p, latex, full, packNeed] = await Promise.all([
    loadLatestProcessParam(db, fid, line, lastCsr),
    line === LATEX_LINE ? loadTroughs(fid, ses && { id: ses.id, shiftIdx: ses.state.shiftIdx }) : undefined,
    session ? loadFull(fid, session.st, session.kiens, drafts, sentLots, maxPerKien) : undefined,
    session ? loadPackNeed(fid, line, session.kiens) : undefined,
  ]);
  if (session) Object.assign(session, { full, packNeed });
  return {
    fid,
    line,
    userId,
    version: ses?.version ?? 0,
    left,
    drafts,
    maxPerKien,
    staff: new Map(asg.flatMap((r) => (r.assigned_user_id ? [[r.ca, r.assigned_user_id] as const] : []))),
    data: {
      line,
      packs: (check(packR) as unknown as { ep: PackInput }[]).map(({ ep }) => ({ boc: ep.boc, bocLo: ep.bocLo, tham: ep.tham, thamLo: ep.thamLo })),
      ...(latex ? { latex } : {}),
      serverNow: Date.now(),
      access: {
        boss: (check(roleR) as { role: string } | null)?.role === "admin" || !!check(bossR),
        cas: [...myCas].sort(),
        mine: [
          ...[...drafts.values()].filter((d) => d.created_by === userId).map((d) => d.id),
          // Kiện ca trước chuyển sang: trực ca đang chạy đều xoá được
          ...(session && myCas.has(session.st.ca) ? session.kiens.filter((k) => k.reCa && !k.sentAt).map((k) => k.id) : []),
        ],
      },
      cfg,
      mode: toDryerMode(p),
      cas: [...new Set(asg.map((r) => r.ca))].sort(),
      assets: assets.map((a) => ({ id: a.id, ma: a.ma_tb, ten: a.ten_tb })),
      last: last && {
        ca: last.ca, keep: last.keep, pushMs: currentPushMs(last.st) || DEFAULT_PUSH_MS,
        left: [...left.reduce((m, x) => m.set(x.ca, (m.get(x.ca) ?? 0) + 1), new Map<string, number>())].map(([ca, n]) => ({ ca, n })),
      },
      loose: free.map((d) => ({
        id: d.id, lo: stripYear(d.ma_lo), kien: d.kien, banh: Number(d.so_banh), csr: d.loai_csr, ca: d.ca, ngaySx: d.ngay_sx,
        by: names.get(d.created_by ?? "") ?? "", mine: d.created_by === userId, manual: d.dryer_manual,
      })),
      session,
    },
  };
}

/** Lô ngoại lệ / CSR5 có bành ở lò, đã đủ 4 kiện mà chưa nhập cân ép */
async function loadPackNeed(fid: string, line: DryerLine, kiens: DryerKien[]): Promise<string[]> {
  const keys = new Set(kiens.filter((k) => k.manual).map((k) => k.key));
  if (!keys.size) return [];
  const full = (await loadNlLots(fid, line)).filter((x) => nlTotal(x) >= NL_MAX * 4).map((x) => lotKey(x.csr, x.maLo)).filter((key) => keys.has(key));
  if (!full.length) return [];
  const done = check(await getSupabaseAdmin().from("dryer_gates").select("lo_key").eq("factory_id", fid).in("lo_key", full).not("data->ep", "is", null).limit(1000)) as { lo_key: string }[];
  const has = new Set(done.map((g) => g.lo_key));
  return full.filter((key) => !has.has(key));
}

async function lastShiftEnd(sessionId: string): Promise<string | null> {
  const r = await getSupabaseAdmin().from("dryer_shifts").select("closed_at").eq("session_id", sessionId)
    .order("shift_idx", { ascending: false }).limit(1);
  return (check(r) as { closed_at: string }[])[0]?.closed_at ?? null;
}

/** Ca chốt sau cùng khi lò đang tắt. Huỷ ca / đổi ca ⇒ mủ còn trong lò; chỉ "ra hết thùng" mới là lò trống. */
async function lastClosed(fid: string, line: DryerLine): Promise<{ ca: string; keep: boolean; st: DryerState } | null> {
  const db = getSupabaseAdmin();
  const row = (check(await db.from("dryer_shifts").select("ca, session_id, dryer_sessions(state)").eq("factory_id", fid).eq("day_chuyen", line)
    .order("closed_at", { ascending: false }).limit(1)) as unknown as { ca: string; session_id: string; dryer_sessions: { state: DryerState } }[])[0];
  if (!row) return null;
  const ev = (check(await db.from("dryer_events").select("detail").eq("session_id", row.session_id).eq("kind", "close").limit(1)) as { detail: { keep?: boolean } }[])[0];
  return { ca: row.ca, keep: !ev || !!ev.detail.keep, st: row.dryer_sessions.state };
}

type KienInfo = { banh: number; boc: string; pallet: string[]; nap: string | null; chiThi: string; tham: string; ghiChuQuet: string };

/** Ghi 1 bước (trước → sau) và cập nhật ctx theo kết quả. `edit` = sửa luôn nháp của kiện trong cùng giao dịch. */
async function write(
  ctx: Ctx,
  after: DryerSnapshot,
  p: Pick<Parameters<typeof buildCommit>[0], "kind" | "clientId" | "clientAt" | "detail" | "qc" | "gates" | "shift" | "close" | "free" | "owner" | "nextNgaySx" | "trough" | "troughDel">,
  edit?: { id: string; info: KienInfo },
): Promise<void> {
  const s = ctx.data.session!;
  const { commit, after: light } = buildCommit({
    before: { st: s.st, kiens: s.kiens }, after, cfg: ctx.data.cfg, ngaySx: s.ngaySx, newId: randomUUID, maxPerKien: ctx.maxPerKien, ...p,
  });
  const args = { p_session_id: s.id, p_version: ctx.version, p_actor: ctx.userId, p: commit };
  const { data, error } = edit
    ? await getSupabaseAdmin().rpc("dryer_edit_kien", { ...args, p_kien_id: edit.id, p_info: edit.info })
    : await getSupabaseAdmin().rpc("dryer_commit", args);
  if (error) {
    if (error.message.includes("DRYER_VERSION")) throw new VersionError(error.message);
    throw new Error(error.message);
  }
  const r = data as { version: number; sent: { maLo: string; lotId: string; loaiCsr: string | null; isNewLot: boolean }[] };
  ctx.version = r.version;
  Object.assign(s, { st: light.st, kiens: light.kiens, ngaySx: commit.ngaySx });
  await Promise.allSettled(r.sent.filter((x) => x.isNewLot).map((x) => markLotPredictionRealized(ctx.fid, x.maLo, x.lotId, x.loaiCsr)));
}

/** Tự gửi các kiện đã đủ điều kiện tại `at`. Kiện lỗi (vd ngăn vượt 110%) không giữ các kiện khác lại. */
async function sendReady(ctx: Ctx, at: number): Promise<void> {
  const s = ctx.data.session!;
  const ready = s.kiens.filter((_, i) => kienState(i, s.kiens, s.st, ctx.data.cfg, at) === "ready");
  if (ready.length > 1) {
    // Gửi gộp 1 lần; có kiện lỗi thì cả gói chưa ghi gì ⇒ gửi từng kiện để biết kiện nào
    try {
      await write(ctx, autoSend(s.kiens, s.st, ctx.data.cfg, at, new Set(ready.map((k) => k.id))), { kind: "auto_send", clientId: randomUUID(), clientAt: at });
      for (const k of ready) delete s.sendErrors[k.id];
      return;
    } catch (e) {
      if (e instanceof VersionError) throw e;
    }
  }
  for (const k of ready) {
    try {
      const r = autoSend(s.kiens, s.st, ctx.data.cfg, at, new Set([k.id]));
      if (r.sent.length) await write(ctx, r, { kind: "auto_send", clientId: randomUUID(), clientAt: at });
      delete s.sendErrors[k.id];
    } catch (e) {
      if (e instanceof VersionError) throw e;
      s.sendErrors[k.id] = e instanceof Error ? e.message : "Không gửi được kiện.";
    }
  }
}

/** Kiện "Lưu tạm" của ca đang chạy tự vào hàng chờ lò, theo thứ tự quét, bất kể ai quét. Nháp "Lô khác" chờ thao tác `manual`. */
async function attachScanned(ctx: Ctx): Promise<void> {
  const s = ctx.data.session!;
  const known = new Set(s.kiens.map((k) => k.id));
  /** Ca vừa giao quét bù kiện cuối của mình */
  const isPend = (d: DraftRow) => !!s.st.pend && d.ca === s.st.pend.ca && (!!s.st.pend.off || d.ca !== s.st.ca) && d.ngay_sx === (s.st.pend.ngaySx ?? s.ngaySx);
  const fresh = [...ctx.drafts.values()].filter((d) => !d.dryer_session_id && !d.dryer_manual && !known.has(d.id) && (d.ca === s.st.ca || isPend(d)));
  if (!fresh.length) return;
  const add: DryerKien[] = fresh.map((d) => {
    const own = isPend(d) ? s.st.pend! : s.st;
    return { id: d.id, ...lotOf(d, ctx.line), ca: own.ca, shiftIdx: own.shiftIdx, scanShiftIdx: own.shiftIdx };
  });
  // Lô đã KT thiết bị ở bất kỳ ca / phiên nào trước đây thì không kiểm lại
  const gated = new Set(s.st.gated);
  const ask = [...new Set(add.map((k) => k.key))].filter((key) => !gated.has(key));
  const old = ask.length
    ? check(await getSupabaseAdmin().from("dryer_gates").select("lo_key").eq("factory_id", ctx.fid).in("lo_key", ask).limit(1000)) as { lo_key: string }[]
    : [];
  const st = { ...s.st, gated: [...new Set([...gated, ...old.map((g) => g.lo_key)])] };
  // Kiện quét bù của ca trước đứng trước mọi kiện của ca đang chạy
  const old0 = [...s.kiens, ...add];
  const list = [...old0.filter((k) => k.shiftIdx !== s.st.shiftIdx), ...old0.filter((k) => k.shiftIdx === s.st.shiftIdx)];
  await write(ctx, { st, kiens: list }, { kind: "scan", clientId: randomUUID(), clientAt: Date.now() });
  for (const d of fresh) {
    d.dryer_session_id = s.id;
    s.csr[d.id] = d.loai_csr;
    s.info[d.id] = infoOf(d);
  }
}

/** Kiểm soát quá trình vừa đổi thời gian sấy ⇒ lò đổi tốc độ theo, không hỏi trực ca. */
async function followMode(ctx: Ctx): Promise<void> {
  const s = ctx.data.session!;
  const cur = [...s.st.dry].sort((a, b) => a.from - b.from).pop()!.dryMs;
  if (cur === ctx.data.mode.dryMs) return;
  const now = Date.now();
  const r = applyOp({ st: s.st, kiens: s.kiens }, { t: "change_dry", dryMs: ctx.data.mode.dryMs }, { cfg: ctx.data.cfg, qc: s.qc, gates: s.gates }, now);
  if (r.ok) await write(ctx, r.after, { kind: r.kind, clientId: randomUUID(), clientAt: now, detail: { tu: cur, sang: ctx.data.mode.dryMs } });
}

async function settle(ctx: Ctx): Promise<void> {
  if (!ctx.data.session) return;
  await attachScanned(ctx);
  await followMode(ctx);
  await sendReady(ctx, Date.now());
}

/** Lò vừa đổi (quét, đổi thùng, chốt ca…) ⇒ tính lại thùng của mẫu nóng, sau khi đã trả lời trực ca. Lỗi không ảnh hưởng lò. */
function refreshSamples(fid: string): void {
  after(() => syncSamples(getSupabaseAdmin(), fid).then(() => undefined, (e) => console.warn("[mẫu nóng] không đồng bộ được số thùng:", e)));
}

/** Người khác ghi xen vào ⇒ tải lại, tính lại. */
async function withRetry(fid: string, userId: string, line: DryerLine, fn: (ctx: Ctx) => Promise<void>): Promise<DryerData> {
  for (let i = 0; ; i++) {
    const ctx = await load(fid, userId, line);
    const version = ctx.version;
    try {
      await fn(ctx);
      if (ctx.version !== version && line === DRYER_LINE) refreshSamples(fid);
      return { ...ctx.data, loose: ctx.data.loose.filter((x) => !ctx.drafts.get(x.id)?.dryer_session_id), serverNow: Date.now() };
    } catch (e) {
      if (!(e instanceof VersionError) || i >= 3) throw e;
    }
  }
}

async function guard(token: string | null, fid: string, rawLine: unknown, fn: (userId: string, line: DryerLine) => Promise<DryerData>): Promise<DryerResult> {
  let userId: string;
  let line: DryerLine;
  try {
    line = asLine(rawLine);
    userId = await assertProductAccess(token, fid, PRODUCT_CREATE_PERMISSIONS, "vận hành lò sấy");
  } catch (e) {
    return { ok: false, auth: true, error: e instanceof Error ? e.message : "Phiên đăng nhập không hợp lệ." };
  }
  try {
    return { ok: true, data: await fn(userId, line) };
  } catch (e) {
    const error = e instanceof VersionError ? "Nhiều người đang thao tác cùng lúc, thử lại." : e instanceof Error ? e.message : "Lỗi không xác định.";
    // Trả kèm trạng thái đúng để điện thoại bỏ phần đã áp tạm
    const data = await load(fid, userId, line).then((c) => c.data).catch(() => undefined);
    return { ok: false, error, data };
  }
}

/** Đọc trạng thái lò; nhân tiện nhận kiện mới quét + tự gửi kiện đã đủ. */
export async function syncDryer(token: string | null, factoryId: string, line?: DryerLine): Promise<DryerResult> {
  return guard(token, factoryId, line, (uid, dc) => withRetry(factoryId, uid, dc, settle));
}

/** `at` = giờ #01 ra lò (còn mủ) hoặc vào lò (lò trống); `startedAt` = giờ lò bắt đầu chạy. Bản cũ trên điện thoại chỉ gửi `at`. */
export type StartDryerInput = { ca: string; empty: boolean; prevCa: string; at: number; startedAt?: number; /** Mủ nước: mương cán đầu tiên */ trough?: DryerTrough };

export async function startDryer(
  token: string | null,
  factoryId: string,
  p: StartDryerInput & { clientId: string; clientAt: number },
  line?: DryerLine,
): Promise<DryerResult> {
  const r = await guard(token, factoryId, line, async (uid, dc) => {
    if (!UUID_RE.test(p.clientId)) throw new Error("Yêu cầu không hợp lệ.");
    if (!["A", "B", "C"].includes(p.ca)) throw new Error("Chọn ca.");
    const { data, left } = await load(factoryId, uid, dc);
    if (data.session) throw new Error("Lò đang chạy.");
    if (!canOperate(data.access, p.ca)) throw new Error(denyCa(p.ca));
    if (!Number.isFinite(p.at) || Math.abs(p.at - Date.now()) > 12 * 3600_000) throw new Error("Giờ chạy lò không hợp lệ.");
    if (!p.empty && p.startedAt != null && !(p.startedAt < p.at && p.at - p.startedAt < 12 * 3600_000)) throw new Error("Thùng #01 phải ra sau giờ lò bắt đầu chạy.");
    const dryMs = data.mode.dryMs;
    const pushMs = data.last?.pushMs ?? DEFAULT_PUSH_MS;
    if (!p.empty) {
      if (!data.last && p.prevCa === p.ca) throw new Error("Ca trước phải khác ca đang chạy.");
      const c = checkStart({ firstExit: p.at });
      if (!c.ok) throw new Error(c.error);
    }
    const st = p.empty
      ? startEmptyState({ loadAt: p.at, dryMs, pushMs, ca: p.ca }, data.cfg)
      : startState({ firstExit: p.at, dryMs, pushMs, ca: p.ca, prevCa: left.length ? data.last!.ca : p.prevCa, left, startedAt: p.startedAt });
    const bad = p.trough && (data.latex ? troughError(p.trough, data.latex.troughs, st, data.cfg, Date.now()) : "Lò này không có mương.");
    if (bad) throw new Error(bad);
    const { error } = await getSupabaseAdmin().rpc("dryer_open", {
      p_factory_id: factoryId, p_day_chuyen: dc, p_actor: uid, p_state: st,
      p_ngay_sx: getFactoryProductionDayISO(new Date()), p_client_id: p.clientId, p_client_at: new Date(p.clientAt).toISOString(),
    });
    if (error) throw new Error(error.message);
    return withRetry(factoryId, uid, dc, settle);
  });
  if (!p.trough || !r.ok || !r.data.session) return r;
  const x = await runDryerOp(token, factoryId, { sessionId: r.data.session.id, clientId: randomUUID(), clientAt: Date.now(), op: { t: "trough", trough: p.trough } }, line);
  return x.ok ? x : { ...x, error: `Lò đã chạy nhưng chưa ghi được mương đầu: ${x.error}` };
}

/** Cân ép bao gói bắt buộc cùng lần KT thiết bị; loại bọc / thảm / ghi chú lấy từ kiện, không tin máy gửi lên */
function withPack(op: Extract<DryerOp, { t: "gate" }>, d: DraftRow | undefined): DryerOp {
  const ep = op.gate.ep;
  if (!ep) throw new Error("Thiếu số liệu cân ép, bao gói — tải lại trang rồi kiểm tra lại.");
  if (!d) return op;
  const ghiChu = [d.chi_thi?.trim() && `Chỉ thị ${d.chi_thi.trim()}`, d.ghi_chu_quet?.trim()].filter(Boolean).join(" · ");
  return { ...op, gate: { ...op.gate, ep: { ...ep, boc: d.boc ?? "", tham: normalizeTham(d.tham), ghiChu } } };
}

/** Chạy 1 thao tác. `clientAt` = lúc bấm (đã bù lệch giờ); gửi lại cùng `clientId` không ghi 2 lần. */
export async function runDryerOp(
  token: string | null,
  factoryId: string,
  p: { sessionId: string; clientId: string; clientAt: number; op: DryerOp; shiftIdx?: number },
  line?: DryerLine,
): Promise<DryerResult> {
  return guard(token, factoryId, line, async (uid, dc) => {
    if (!UUID_RE.test(p.clientId) || !Number.isFinite(p.clientAt) || p.op.t === "edit_kien") throw new Error("Yêu cầu không hợp lệ.");
    const at = Math.min(p.clientAt, Date.now());
    if (p.clientAt > Date.now() + MIN) throw new Error("Giờ thao tác ở tương lai — kiểm tra đồng hồ thiết bị.");
    return withRetry(factoryId, uid, dc, async (ctx) => {
      const s = ctx.data.session;
      const seen = check(await getSupabaseAdmin().from("dryer_events").select("id").eq("session_id", p.sessionId).eq("client_id", p.clientId).limit(1));
      if ((seen as unknown[]).length) return settle(ctx);
      if (!s || s.id !== p.sessionId) throw new Error("Phiên lò này đã tắt.");
      if (p.shiftIdx != null && p.shiftIdx !== s.st.shiftIdx) {
        throw new Error(`Lò đã sang Ca ${s.st.ca}, thao tác vừa bấm chưa ghi. Đã tải số mới — kiểm tra rồi làm lại.`);
      }
      const denied = denyOp(ctx.data.access, s.st, p.op);
      if (denied) throw new Error(denied);

      // Kiện đã đủ điều kiện TRƯỚC lúc bấm phải gửi trước (vd rồi mới kết thúc ca)
      await attachScanned(ctx);
      await sendReady(ctx, at);
      const drafts = Object.fromEntries([...ctx.drafts.values()].filter((d) => !d.dryer_session_id)
        .map((d) => [d.id, lotOf(d, ctx.line)]));
      const op = p.op.t === "gate" ? withPack(p.op, ctx.drafts.get(p.op.kienId)) : p.op;
      const r = applyOp({ st: s.st, kiens: s.kiens }, op, { cfg: ctx.data.cfg, qc: s.qc, gates: s.gates, drafts, full: s.full, troughs: ctx.data.latex?.troughs }, at);
      if (!r.ok) throw new Error(r.error);
      const pend = s.st.pend;
      if (r.after.st.pend && !pend) r.after.st = { ...r.after.st, pend: { ...r.after.st.pend, ngaySx: s.ngaySx } };
      // Ngày SX đổi lúc lò sang ca: giao lò (kiểu mới) hoặc kết thúc ca (kiểu cũ). Nhập số sau đó không đổi ngày của ca đang chạy.
      const nextNgaySx = op.t === "undo_handover" ? pend?.ngaySx
        : op.t === "end_shift" || (op.t === "handover" && !op.off) ? getFactoryProductionDayISO(new Date(at + NEXT_SHIFT_DAY_LEAD_MS)) : undefined;
      await write(ctx, r.after, {
        kind: r.kind as DryerEventKind, clientId: p.clientId, clientAt: at, detail: { ...op, ...(r.close && pend ? { keep: pend.off === "keep" } : {}) },
        qc: r.qc, gates: r.gates, shift: r.shift, close: r.close, free: r.free, owner: op.t === "count" ? await nextOwner(ctx) : null, nextNgaySx, trough: r.trough, troughDel: r.troughDel,
      });
      if (ctx.data.latex && (r.trough || r.troughDel || r.shift)) {
        ctx.data.latex = await loadTroughs(ctx.fid, r.close ? null : { id: s.id, shiftIdx: s.st.shiftIdx });
      }
      if (r.close) {
        ctx.data.session = null;
        ctx.data.last = { ca: s.st.closed.at(-1)?.ca ?? s.st.ca, keep: pend ? pend.off === "keep" : p.op.t === "close_wait" || (p.op.t === "end_shift" && !!p.op.keep) };
        return;
      }
      // Kiện dở vừa có nháp mới, bành còn nhận được của từng kiện đã đổi ⇒ đọc lại
      if (op.t === "count" || op.t === "handover" || op.t === "close_wait") {
        const again = await load(ctx.fid, ctx.userId, ctx.line);
        Object.assign(ctx, again);
        return settle(ctx);
      }
      for (const q of r.qc) s.qc[q.box] = q;
      s.gates.push(...r.gates);
      if (p.op.t === "manual") {
        const d = ctx.drafts.get(p.op.id);
        if (d) {
          d.dryer_session_id = s.id;
          s.csr[d.id] = d.loai_csr;
          s.info[d.id] = infoOf(d);
        }
      }
      await settle(ctx);
    });
  });
}

/** Kiện ngoại lệ / CSR5 đang nhận bành */
export type NlPick = { csr: string; maLo: string; kien: NlKien; co: number; con: number };
export async function loadNlKiens(token: string | null, factoryId: string, rawLine?: DryerLine): Promise<NlPick[]> {
  await assertProductAccess(token, factoryId, PRODUCT_CREATE_PERMISSIONS, "vận hành lò sấy");
  return nlPickable(await loadNlLots(factoryId, asLine(rawLine))).map((x) => {
    const k = nlOpenKien(x)!;
    return { csr: x.csr, maLo: x.maLo, kien: k.kien, co: NL_MAX - k.con, con: k.con };
  });
}

/** Ghi bành ngoại lệ / CSR5 của 1 thùng: ngăn, chỉ thị lấy theo kiện chính của thùng; pallet theo kiện ngoại lệ đang dở. */
export async function addNlBanh(
  token: string | null,
  factoryId: string,
  p: { sessionId: string; shiftIdx: number; clientId: string; clientAt: number; box: number; csr: string; maLo: string; kien: NlKien; banh: number },
  rawLine?: DryerLine,
): Promise<DryerResult> {
  const r = await guard(token, factoryId, rawLine, async (uid, line) => {
    if (!UUID_RE.test(p.clientId) || !Number.isInteger(p.banh) || p.banh < 1) throw new Error("Yêu cầu không hợp lệ.");
    const db = getSupabaseAdmin();
    const ctx = await load(factoryId, uid, line);
    const s = ctx.data.session;
    if (!s || s.id !== p.sessionId || s.st.shiftIdx !== p.shiftIdx) throw new Error("Lò đã sang ca khác, kiểm tra rồi làm lại.");
    const denied = denyOp(ctx.data.access, s.st, { t: "manual", id: p.clientId, box: p.box });
    if (denied) throw new Error(denied);
    if (s.kiens.some((k) => k.id === p.clientId)) return ctx.data; // gửi lại sau khi mất phản hồi

    const main = kiensInBox(p.box, s.kiens, s.st, ctx.data.cfg).filter((x) => x.id && !s.kiens.find((k) => k.id === x.id)?.manual)
      .sort((a, b) => b.banh - a.banh)[0]?.id;
    if (!main) throw new Error("Thùng chưa có kiện nào. Quét kiện của thùng trước, rồi ghi bành loại khác.");
    const src = s.info[main];
    if (!src?.nganId) throw new Error("Không đọc được ngăn của kiện trong thùng, tải lại rồi thử lại.");

    const lot = (await loadNlLots(factoryId, line)).find((x) => x.maLo === p.maLo && x.csr === p.csr);
    const open = lot && nlOpenKien(lot);
    if (!lot || !open) throw new Error(`Lô ${p.maLo} đã đầy, chọn lô khác.`);
    if (open.kien !== p.kien || p.banh > open.con) throw new Error(`Kiện ${lot.maLo}-${open.kien} chỉ còn nhận ${open.con} bành. Kiểm tra rồi bấm lại.`);
    if (!thuPhamOf(lot.csr, s.csr[main] ?? s.kiens.find((k) => k.id === main)!.key.split("|")[0])) throw new Error(`Thùng này không ra ${lot.csr}: CSR5 chỉ là thứ phẩm của L và 3L.`);
    const col = `kien_${p.kien.toLowerCase()}`;
    const [dr, tx] = await Promise.all([
      db.from("product_confirm_drafts").select("pallet").eq("factory_id", factoryId).eq("loai_csr", lot.csr).eq("ma_lo", lot.maLo).eq("kien", p.kien).limit(1),
      db.from("lot_transactions").select("pallet, lots!inner(factory_id, ma_lo, loai_csr)").eq("lots.factory_id", factoryId).eq("lots.loai_csr", lot.csr).eq("lots.ma_lo", lot.maLo).gt(col, 0)
        .order("created_at", { ascending: false }).limit(1),
    ]);
    const old = [...(check(dr) as { pallet: string[] | null }[]), ...(check(tx) as unknown as { pallet: string[] | null }[])].find((x) => x.pallet?.length);
    const pallet = old?.pallet ?? src.pallet.split(", ").filter(Boolean);
    const saved = await saveDraftKien({
      factoryId, accessToken: token, draftId: p.clientId, maLo: lot.maLo, kien: p.kien, isNewLot: false, nganId: src.nganId, loaiCsr: lot.csr, loaiBanh: NL_BANH,
      dayChuyen: line, soBanh: p.banh, ngaySx: getFactoryProductionDayISO(new Date()), ca: s.st.ca, boc: lot.boc, pallet, chiThi: src.chiThi ?? null, tham: lot.tham, ghiChu: null,
      dryerManual: true,
    });
    if (!saved.success) throw new Error(saved.error);
    const done = await runDryerOp(token, factoryId, { sessionId: p.sessionId, shiftIdx: p.shiftIdx, clientId: p.clientId, clientAt: p.clientAt, op: { t: "manual", id: p.clientId, box: p.box } }, line);
    if (done.ok) {
      const key = lotKey(lot.csr, lot.maLo);
      // Bành vừa ghi làm đầy lô ⇒ nhắc nhập cân ép ngay
      if (done.data.session && nlTotal(lot) + p.banh >= NL_MAX * 4) done.data.session.packNeed = [...new Set([...(done.data.session.packNeed ?? []), key])];
      return done.data;
    }
    await db.from("product_confirm_drafts").delete().eq("id", p.clientId).eq("created_by", uid).is("dryer_session_id", null);
    throw new Error(done.error);
  });
  return r;
}

export type DryerKienDetail = KienInfo & {
  id: string;
  maLo: string;
  kien: string;
  csr: string;
  nganTen: string;
  /** Người quét */
  by: string;
  /** Đã gửi vào Thành phẩm ⇒ số bành khoá */
  sent: boolean;
  maxBanh: number;
  /** null = sửa được; khác null = lý do chỉ xem */
  locked: string | null;
};

type TxRow = {
  /** Thiếu / null = giao dịch cũ, đọc theo lô */
  tham?: string | null;
  id: string; lot_id: string; so_banh: number; ca: string; ngay_nhap: string; boc: string | null; pallet: string[] | null; chi_thi: string | null;
  nap: unknown; ghi_chu_quet: string | null; created_by: string | null; ngan_id: string | null;
  lots: { factory_id: string; ma_lo: string; loai_csr: string; day_chuyen: string | null; boc: string | null; tham: string | null; trang_thai: string | null };
};

const ONLY_SCANNER = "Chỉ xem: người quét kiện, Giám đốc / Phó giám đốc nhà máy hoặc quản trị viên mới sửa được.";

/** Thông tin đầy đủ 1 kiện trên màn lò (đang ở lò hoặc đã gửi) để xem / sửa. Quyền khớp RPC 20261286. */
async function readKien(fid: string, userId: string, isAdmin: boolean, id: string): Promise<DryerKienDetail & { txId: string | null; ca: string }> {
  if (!UUID_RE.test(id)) throw new Error("Yêu cầu không hợp lệ.");
  const db = getSupabaseAdmin();
  const names = async (uid: string | null, nganId: string | null) => {
    const [p, n] = await Promise.all([
      uid ? db.from("profiles").select("full_name, username").eq("id", uid).maybeSingle() : null,
      nganId ? db.from("ngans").select("ma_ngan, ten_ngan").eq("factory_id", fid).eq("id", nganId).maybeSingle() : null,
    ]);
    return { by: String(p?.data?.full_name || p?.data?.username || "—"), nganTen: [n?.data?.ma_ngan, n?.data?.ten_ngan].filter(Boolean).join(" — ") || "—" };
  };
  const [dR, kR] = await Promise.all([
    db.from("product_confirm_drafts").select(`${DRAFT_COLS}, nap`).eq("factory_id", fid).eq("id", id).maybeSingle(),
    db.from("dryer_kiens").select("kien, transaction_id").eq("factory_id", fid).eq("id", id).maybeSingle(),
  ]);
  const isDirector = async () => !!check(await db.rpc("product_is_plant_director", { p_factory_id: fid, p_user_id: userId }));
  const d = check(dR) as (DraftRow & { nap: string | null }) | null;
  if (d) {
    const col = `kien_${d.kien.toLowerCase()}`;
    const [may, grade, others, txs] = await Promise.all([
      isAdmin || d.created_by === userId || isDirector(),
      loadGradeConfigServer(fid),
      db.from("product_confirm_drafts").select("so_banh").eq("factory_id", fid).eq("ma_lo", d.ma_lo).eq("loai_csr", d.loai_csr).eq("kien", d.kien).neq("id", id),
      db.from("lot_transactions").select(`${col}, lots!inner(factory_id, ma_lo, loai_csr)`).eq("lots.factory_id", fid).eq("lots.ma_lo", d.ma_lo).eq("lots.loai_csr", d.loai_csr),
    ]);
    const used = (check(others) as { so_banh: number }[]).reduce((n, x) => n + Number(x.so_banh || 0), 0)
      + (check(txs) as unknown as Row[]).reduce((n, x) => n + Number(x[col] || 0), 0);
    return {
      id, txId: null, ca: d.ca, maLo: d.ma_lo, kien: d.kien, csr: d.loai_csr, sent: false, locked: may ? null : ONLY_SCANNER, ...(await names(d.created_by, d.ngan_id)),
      maxBanh: Math.max(1, getLoaiBanhConfig(d.loai_csr, Number(d.loai_banh), grade).max_per_kien - used),
      banh: Number(d.so_banh), boc: d.boc ?? "", pallet: d.pallet ?? [], nap: d.nap, chiThi: d.chi_thi ?? "", tham: d.tham ?? "", ghiChuQuet: d.ghi_chu_quet ?? "",
    };
  }
  const k = check(kR) as { kien: string; transaction_id: string | null } | null;
  const x = k?.transaction_id
    ? check(await db.from("lot_transactions")
      .select("*, lots!inner(factory_id, ma_lo, loai_csr, day_chuyen, boc, tham, trang_thai)")
      .eq("id", k.transaction_id).eq("lots.factory_id", fid).maybeSingle()) as unknown as TxRow | null
    : null;
  if (!k || !x) throw new Error("Không còn kiện này ở lò.");
  const [boss, closed, lock] = await Promise.all([
    isAdmin || isDirector(),
    db.from("dryer_shifts").select("id").eq("factory_id", fid).eq("ngay_sx", x.ngay_nhap).eq("ca", x.ca)
      .eq("day_chuyen", x.lots.day_chuyen || dayChuyenForCsr(x.lots.loai_csr)).limit(1),
    db.from("product_shift_locks").select("id").eq("factory_id", fid).eq("ngay_sx", x.ngay_nhap).eq("ca", x.ca).eq("is_active", true).limit(1),
  ]);
  const banh = Number(x.so_banh);
  return {
    id, txId: x.id, ca: x.ca, maLo: x.lots.ma_lo, kien: k.kien, csr: x.lots.loai_csr, sent: true, maxBanh: banh, ...(await names(x.created_by, x.ngan_id)),
    locked: isAdmin ? null
      : (check(lock) as unknown[]).length ? "Ca đã được phê duyệt — quản trị viên mới sửa được."
        : boss ? null
          : x.created_by !== userId ? ONLY_SCANNER
            : (check(closed) as unknown[]).length ? "Ca đã kết thúc — Giám đốc / Phó giám đốc nhà máy hoặc quản trị viên mới sửa được." : null,
    banh, boc: x.boc ?? x.lots.boc ?? "", pallet: x.pallet ?? [], nap: parseNapMap(x.nap)[k.kien.toLowerCase() as "a"] ?? null,
    chiThi: x.chi_thi ?? "", tham: x.tham ?? x.lots.tham ?? "", ghiChuQuet: x.ghi_chu_quet ?? "",
  };
}

export async function loadDryerKien(
  token: string | null, factoryId: string, id: string,
): Promise<{ ok: true; kien: DryerKienDetail } | { ok: false; error: string }> {
  try {
    const uid = await assertProductAccess(token, factoryId, PRODUCT_CREATE_PERMISSIONS, "xem kiện ở lò sấy");
    const { isAdmin } = await resolveProductActor(token, factoryId);
    return { ok: true, kien: await readKien(factoryId, uid, isAdmin, id) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Không tải được kiện." };
  }
}

/** Sửa thông tin kiện ngay trên màn lò: đang ở lò ⇒ sửa nháp + xếp lại thùng; đã gửi ⇒ sửa giao dịch (số bành khoá). */
export async function saveDryerKien(
  token: string | null, factoryId: string, p: { clientId: string; clientAt: number; id: string } & KienInfo,
  line?: DryerLine,
): Promise<DryerResult> {
  return guard(token, factoryId, line, async (uid, dc) => {
    if (!UUID_RE.test(p.clientId) || !Number.isFinite(p.clientAt)) throw new Error("Yêu cầu không hợp lệ.");
    if (!p.boc) throw new Error("Chưa chọn bọc.");
    if (!p.pallet?.length) throw new Error("Chưa chọn loại pallet.");
    const [{ isAdmin }, pack, comps] = await Promise.all([
      resolveProductActor(token, factoryId), loadPackagingConfigServer(factoryId), loadPalletComponentsServer(factoryId),
    ]);
    const nap = p.nap && palletNeedsNap(pack, comps, p.pallet) ? p.nap : null;
    if (nap && !isNapCode(comps, nap)) throw new Error("Mã nắp không hợp lệ — tải lại trang.");
    const cur = await readKien(factoryId, uid, isAdmin, p.id);
    if (cur.locked) throw new Error(cur.locked);
    if (cur.sent) {
      if (p.banh !== cur.banh) throw new Error("Kiện vừa ra lò và đã gửi, không sửa được số bành nữa.");
      const { error } = await getSupabaseAdmin().rpc("shift_update_lot_transaction_info", {
        p_tx_id: cur.txId, p_actor_id: uid, p_ca: cur.ca, p_boc: p.boc, p_pallet: p.pallet, p_chi_thi: p.chiThi, p_tham: p.tham || null,
        p_ghi_chu_quet: p.ghiChuQuet, p_nap: nap ? { [cur.kien.toLowerCase()]: nap } : {}, p_ly_do: "Sửa ở màn Lò sấy",
      });
      if (error) throw new Error(error.message);
      return withRetry(factoryId, uid, dc, settle);
    }
    if (!Number.isInteger(p.banh) || p.banh < 1 || p.banh > cur.maxBanh) throw new Error(`Số bành phải từ 1 đến ${cur.maxBanh}.`);
    return withRetry(factoryId, uid, dc, async (ctx) => {
      const s = ctx.data.session;
      const now = Date.now();
      if (!s?.kiens.some((k) => k.id === p.id)) throw new Error("Kiện không còn ở lò.");
      const r = applyOp({ st: s.st, kiens: s.kiens }, { t: "edit_kien", id: p.id, banh: p.banh }, { cfg: ctx.data.cfg, qc: s.qc, gates: s.gates }, now);
      if (!r.ok) throw new Error(r.error);
      const info: KienInfo = { banh: p.banh, boc: p.boc, pallet: p.pallet, nap, chiThi: p.chiThi, tham: p.tham, ghiChuQuet: p.ghiChuQuet };
      await write(ctx, r.after, { kind: r.kind, clientId: p.clientId, clientAt: Math.min(p.clientAt, now), detail: { id: p.id, truoc: cur, sau: info } }, { id: p.id, info });
      // Bọc lan cả lô: đọc lại cho đúng
      ctx.data.session!.info = (await load(factoryId, uid, dc)).data.session?.info ?? s.info;
      await settle(ctx);
    });
  });
}

/** Huỷ ca bật nhầm: tắt lò, kiện đã quét trở lại danh sách chưa vào lò. Đã có thùng ra lò ⇒ xem `canCancelShift`. */
export async function cancelDryer(
  token: string | null, factoryId: string, p: { sessionId: string; clientId: string; clientAt: number }, line?: DryerLine,
): Promise<DryerResult> {
  return guard(token, factoryId, line, async (uid, dc) => {
    if (!UUID_RE.test(p.clientId) || !Number.isFinite(p.clientAt)) throw new Error("Yêu cầu không hợp lệ.");
    const { data, version } = await load(factoryId, uid, dc);
    const s = data.session;
    if (s?.id === p.sessionId) {
      if (!canStop(data.access, s.st)) throw new Error(denyCa(s.st.ca));
      const c = canCancelShift(s.kiens, s.st, Date.now(), data.access.boss);
      if (!c.ok) throw new Error(c.error);
      const { error } = await getSupabaseAdmin().rpc("dryer_cancel", {
        p_session_id: s.id, p_version: version, p_actor: uid, p_client_id: p.clientId, p_client_at: new Date(p.clientAt).toISOString(),
      });
      if (error) throw error.message.includes("DRYER_VERSION") ? new VersionError(error.message) : new Error(error.message);
      if (dc === DRYER_LINE) refreshSamples(factoryId);
    }
    return (await load(factoryId, uid, dc)).data;
  });
}

/** Xoá kiện chưa vào lò: của mình, hoặc admin xoá của mọi người. */
export async function deleteLooseDraft(token: string | null, factoryId: string, id: string, line?: DryerLine): Promise<DryerResult> {
  return guard(token, factoryId, line, async (uid, dc) => {
    const { isAdmin } = await resolveProductActor(token, factoryId);
    let q = getSupabaseAdmin().from("product_confirm_drafts").delete()
      .eq("id", id).eq("factory_id", factoryId).eq("day_chuyen", dc).is("dryer_session_id", null);
    if (!isAdmin) q = q.eq("created_by", uid);
    if (!(check(await q.select("id")) as unknown[]).length) throw new Error("Kiện đã vào lò, đã gửi hoặc không phải kiện của bạn.");
    return withRetry(factoryId, uid, dc, settle);
  });
}

/** Admin nhập bù: gửi thẳng vào Thành phẩm, không qua lò, đứng tên người quét. */
export async function sendLooseDraft(token: string | null, factoryId: string, id: string, line?: DryerLine): Promise<DryerResult> {
  return guard(token, factoryId, line, async (uid, dc) => {
    await assertProductAdmin(token, factoryId, "gửi thẳng kiện");
    const d = check(await getSupabaseAdmin().from("product_confirm_drafts").select("created_by").eq("id", id)
      .eq("factory_id", factoryId).eq("day_chuyen", dc).is("dryer_session_id", null).maybeSingle()) as { created_by: string } | null;
    if (!d) throw new Error("Kiện đã vào lò hoặc đã gửi.");
    const r = await submitDraftsAs(factoryId, d.created_by, [id]);
    if (!r.success) throw new Error(r.error);
    return withRetry(factoryId, uid, dc, settle);
  });
}

/** Hub: lò có đang chạy không, ca nào, đang có kiện nào; `staffLine` = dây chuyền mặc định trong hồ sơ Nhân sự. */
export async function loadDryerBrief(
  token: string | null, factoryId: string, rawLine?: DryerLine,
): Promise<{ running: OvenBrief | null; latexOnly: boolean; staffLine: string | null }> {
  const line = asLine(rawLine);
  const uid = await assertProductAccess(token, factoryId, PRODUCT_CREATE_PERMISSIONS, "xem lò sấy");
  const db = getSupabaseAdmin();
  const [r, cfgR, staff] = await Promise.all([
    db.from("dryer_sessions").select("id, state, ngay_sx").eq("factory_id", factoryId).eq("day_chuyen", line).eq("trang_thai", "dang_chay").maybeSingle(),
    db.from("dryer_line_configs").select("*").eq("factory_id", factoryId).eq("day_chuyen", line).maybeSingle(),
    db.from("maintenance_staff").select("day_chuyen_mac_dinh").eq("factory_id", factoryId).eq("profile_id", uid).eq("active", true).limit(1),
  ]);
  const s = check(r) as { id: string; state: DryerState; ngay_sx: string } | null;
  const staffLine = (staff.data?.[0]?.day_chuyen_mac_dinh as string | null | undefined) ?? null;
  let running: OvenBrief | null = null;
  if (s) {
    const cfg = toDryerConfig(check(cfgR) as Row | null, line);
    const keepFrom = Math.min(s.state.shiftIdx, ...s.state.closed.map((x) => x.shiftIdx));
    const rows = check(await db.from("dryer_kiens").select("*").eq("session_id", s.id).gte("shift_idx", keepFrom).order("thu_tu").limit(1000)) as Row[];
    running = ovenBrief({ ngaySx: s.ngay_sx, ...ovenKiens(s.state, rows, cfg) }, cfg);
  }
  return { running, latexOnly: staffLine === "Mủ nước", staffLine };
}
