"use client";

import { useMemo, useState } from "react";
import { ArrowRightLeft, Check, ChevronRight, Clock, Droplets, Flame, FlaskConical, History, Hourglass, Layers, Lock, Magnet, Package, Pause, Pencil, Play, Plus, Ruler, Save, Scale, Scissors, Search, Sun, Thermometer, Trash2, Waves, Wrench, X, Zap } from "lucide-react";
import { getFactoryTodayISO } from "@/lib/date-utils";
import { canOperate, NO_ACCESS } from "@/lib/dryer/access";
import { applyOp, type DryerOp } from "@/lib/dryer/ops";
import {
  allocate, boxLabel, canCancelShift, COUNT_ASK_BANH, countPlan, expectedLast, handOverEarlyMax, lastKienMax, pendKiens, currentDryMs, currentPushMs, DEFAULT_PUSH_MS, canEditQc, caPhaOf, baleOf, boxBanh, boxFill, boxRoom, capOf, defaultCap, boxCheckCount, COM_VUA, defaultQc, dueKien, editableBox, exitAt, exitedCount, gateBad, handOver, inAt,
  isStopped, kiensInBox, latestGates, maxBanh, weighTol, lateStop, powerBack, reweighOff, checkStopReason, startEmptyState, startState, stripYear,
  type BoxQc, type DryerGate, type DryerKien, type DryerState, type DryerStop, type DryerStopReason, type EarlyReason,
} from "@/lib/dryer/pacing";
import { thuPhamOf } from "@/lib/ngoai-le";
import { caoChuan, defaultCao, defaultNhiet, hangOf, PACK_MOULD, PACK_SIZE_TOL, packBad, packMaxTemp, packMissing, recentLots, THAM_CU, THAM_CU_LO, type PackInput } from "@/lib/dryer/pack";
import { muongName, raoRange, troughError, troughOfBox, type DryerTrough, type MuDong } from "@/lib/dryer/trough";
import { matchesSearchQuery } from "@/lib/text-normalize";
import type { DryerData, NlPick, StartDryerInput } from "@/app/dashboard/product/confirm/dryer-actions";
import type { Dryer } from "@/app/dashboard/product/confirm/dryer/use-dryer";
import type { DryerText } from "@/app/dashboard/product/confirm/dryer/i18n";
import { cx, dec, dec1, dur, hm, Hold, Label, Mark, minutes, QrIcon, Row, SampleRow, Sheet, Stepper, StopIcon } from "@/app/dashboard/product/confirm/dryer/ui";
import s from "./dryer.module.css";

type Session = NonNullable<DryerData["session"]>;
type Base = { data: DryerData; now: number; t: DryerText; onClose: () => void };
type WithSession = Base & { session: Session; run: (op: DryerOp) => void };
/** Mủ nước: mương đã cán (kể cả vừa bấm, chưa gửi). Không có = Mủ tạp */
type WithTroughs = { latex: DryerData["latex"] };

const nameOf = (k: DryerKien) => `${k.lo}·${k.kien}`;
const r2 = (v: number) => Math.round(v * 100) / 100;
const MIN = 60_000;
const CAS = ["A", "B", "C"];
const cycle = (ca: string) => CAS[(CAS.indexOf(ca) + 1) % 3];

/* ── Bắt đầu ─────────────────────────────────────────────────────────────── */

/** "HH:MM" giờ nhà máy ⇒ mốc gần `ref` nhất (qua nửa đêm vẫn đúng ngày) */
function parseHm(v: string, ref: number): number {
  const at = Date.parse(`${getFactoryTodayISO(new Date(ref))}T${v}:00+07:00`);
  const day = 86_400_000;
  return [at - day, at, at + day].reduce((a, b) => (Math.abs(b - ref) < Math.abs(a - ref) ? b : a));
}

/** Giờ có thể bấm −/+ hoặc chạm vào số để chọn; luôn hiện 24 giờ (ô giờ của trình duyệt có máy hiện SA/CH). */
function TimeStepper({ at, label, bad, onChange }: { at: number; label: string; bad?: boolean; onChange: (at: number) => void }) {
  return (
    <Stepper bad={bad} onStep={(d) => onChange((Math.round(at / MIN) + d) * MIN)} value={(
      <span className={s.tm}>{hm(at)}
        <input type="time" aria-label={label} value={hm(at)} onClick={(e) => { try { e.currentTarget.showPicker(); } catch { /* máy cũ: gõ thẳng */ } }}
          onChange={(e) => e.target.value && onChange(parseHm(e.target.value, at))} />
      </span>
    )} />
  );
}

/**
 * Ca lấy từ màn quét (không chọn lại ở đây). Hai mốc giờ tách riêng: lò bắt đầu chạy, thùng #01 ra lò (app tự tính, sửa được khi còn mủ).
 * Mủ nước thêm mương cán đầu: lò trống thì cán + để ráo = giờ thùng #01 vào lò.
 */
export function StartSheet({ data, now, t, onClose, ca, onStart }: Base & {
  ca: string;
  onStart: (p: StartDryerInput) => Promise<void>;
}) {
  const { cfg, latex } = data;
  const last = data.last ?? null;
  const [empty, setEmpty] = useState(!!last && !last.keep);
  /** Chỉ hỏi khi app chưa có lần chạy nào trước đó */
  const [prev, setPrev] = useState(data.cas.filter((c) => c !== ca).pop() ?? cycle(ca));
  /** null = theo giờ app tính */
  const [startAt, setStartAt] = useState<number | null>(null);
  const [outAt, setOutAt] = useState<number | null>(null);
  const [castAt, setCastAt] = useState<number | null>(null);
  const [noCast, setNoCast] = useState(false);
  const [busy, setBusy] = useState(false);

  const { dryMs } = data.mode;
  const pushMs = last?.pushMs ?? DEFAULT_PUSH_MS;
  const pitch = dryMs + pushMs;
  const lastTrough = latex?.troughs.at(-1);
  const range: [number, number] = [dryMs, Math.max(dryMs, (cfg.raoMax ?? 60) * MIN)];
  const [tr, setTr] = useState<TroughInput>({ mu: 1, mc3: lastTrough?.mc3 ?? 9, raoMs: Math.max(range[0], Math.min(range[1], lastTrough?.raoMs ?? 0)) });
  const [id] = useState(() => crypto.randomUUID());
  const next = noCast ? null : latex?.next ?? null;

  const start = startAt ?? (empty && next && castAt != null ? castAt + tr.raoMs : now);
  const out = outAt ?? start + pitch;
  const st = empty
    ? startEmptyState({ loadAt: start, dryMs, pushMs, ca }, cfg)
    : startState({ firstExit: out, dryMs, pushMs, ca, prevCa: last?.ca ?? prev, startedAt: start });
  /** Thùng mủ mới đầu tiên: lò trống = #01, còn mủ = thùng vào thay #01 */
  const newBox = empty ? 1 : cfg.soThung + 1;
  const newIn = inAt(st, cfg, newBox, now);
  const trough: DryerTrough | null = next && { id, troughId: next.troughId, ho: next.ho, muong: next.muong, at: Math.min(now, castAt ?? newIn - tr.raoMs), ...tr };
  const error = !empty && out <= start ? t("outBefore") : trough && troughError(trough, latex!.troughs, st, cfg, now);
  const raoXong = trough ? trough.at + trough.raoMs : 0;
  const ex = exitedCount(st, now);
  const lech = Math.round((out - start - pitch) / MIN);

  const left = last?.left?.length ? last.left : [{ ca: last?.ca ?? prev, n: cfg.soThung }];
  const may = canOperate(data.access ?? NO_ACCESS, ca);
  const reset = () => { setStartAt(null); setOutAt(null); setCastAt(null); };
  return (
    <Sheet
      title={t("runCa", { c: ca })} onClose={onClose}
      footer={may && (
        <>
          {error && <div className={s.warnline}><span>{error}</span></div>}
          <button
            type="button" className={cx("act", "green")} disabled={busy || !!error}
            onClick={() => {
              setBusy(true);
              void onStart({ ca, empty, prevCa: last?.ca ?? prev, at: empty ? start : out, startedAt: start, ...(trough ? { trough } : {}) }).finally(() => setBusy(false));
            }}
          ><Play size={18} />{t("runCa", { c: ca })}</button>
        </>
      )}
    >
      {!may && <div className={s.warnline}><span>{t("viewOnly", { c: ca })}</span></div>}
      <Label icon={Layers}>{t("inOven")}</Label>
      <div className={s.cas}>
        {[false, true].map((v) => <button key={String(v)} type="button" className={cx(v === empty && "sel")} onClick={() => { setEmpty(v); reset(); }}>{t(v ? "emptyOven" : "hasLeft")}</button>)}
      </div>
      {!empty && last && <div className={cx("hint", "num")}>{t("leftOf", { n: left.reduce((n, x) => n + x.n, 0), list: left.map((x) => `${x.n} ${t("ca")} ${x.ca}`).join(", ") })}</div>}
      {!empty && !last && (
        <><Label icon={Sun}>{t("prevCa")}</Label>
          <div className={s.cas}>{CAS.map((c) => <button key={c} type="button" className={cx(c === prev && "sel")} disabled={c === ca} onClick={() => setPrev(c)}>{t("ca")} {c}</button>)}</div></>
      )}
      <Label icon={Clock}>{t("moc")}</Label>
      <div className={s.group}>
        <Row icon={Flame} label={t(empty ? "startLoad" : "startAt")} note={t("startNote")} right={<TimeStepper at={start} label={t(empty ? "startLoad" : "startAt")} onChange={(v) => { setStartAt(v); setOutAt(null); }} />} />
        <Row icon={Package} label={t("firstOut")} bad={!empty && out <= start}
          note={empty ? t("outEmpty", { n: cfg.soThung }) : lech ? t(lech > 0 ? "outLate" : "outEarly", { t: hm(start + pitch), n: Math.abs(lech) }) : t("outTurn", { d: minutes(dryMs), s: Math.round(pushMs / 1000) })}
          right={empty ? <b className={cx("num", "tmv")}>{hm(exitAt(st, 1, now))}</b> : <TimeStepper at={out} label={t("firstOut")} bad={out <= start} onChange={setOutAt} />} />
      </div>
      {ex > 0 && <div className={cx("warnline", "info", "num")}><span>{t("outNow", { t: hm(now), n: ex, b: boxLabel(st, ex + 1), x: hm(exitAt(st, ex + 1, now)) })}</span></div>}
      {latex && (
        <>
          <Label icon={Waves}>{t("firstCast")}</Label>
          {!latex.next
            ? <div className={cx("warnline", "amberline")}><span>{t("troughEmpty")}</span></div>
            : <Switch on={!noCast} onChange={(v) => setNoCast(!v)}>{t("castNow", { m: muongName(latex.next) })}</Switch>}
          {trough && (
            <>
              <div className={s.group} style={{ marginTop: 8 }}>
                <Row icon={Clock} label={t("troughAt")} right={<TimeStepper at={trough.at} label={t("troughAt")} onChange={(v) => setCastAt(Math.min(now, v))} />} />
                <TroughRows cfg={cfg} t={t} range={range} v={tr} onChange={setTr} />
              </div>
              {raoXong > newIn + MIN
                ? <div className={cx("warnline", "amberline", "num")}><span>{t("raoSoon", { m: muongName(trough), t: hm(raoXong), b: boxLabel(st, newBox), x: hm(newIn) })}</span></div>
                : <div className={cx("warnline", "info", "num")}><span>{t("castFlow", { m: muongName(trough), b: boxLabel(st, newBox), x: hm(newIn), o: hm(exitAt(st, newBox, now)) })}</span></div>}
            </>
          )}
        </>
      )}
      <div className={s.hint}>{t("changeCa")}</div>
    </Sheet>
  );
}

function Switch({ on, onChange, children, light }: { on: boolean; onChange: (v: boolean) => void; children: React.ReactNode; light?: boolean }) {
  return <button type="button" role="switch" aria-checked={on} className={cx("sw", light && "light", on && "on")} onClick={() => onChange(!on)}><span>{children}</span><i /></button>;
}

/* ── Thùng ───────────────────────────────────────────────────────────────── */

const COLORS = ["#6ee7b7", "#7dd3fc", "#fcd34d", "#fda4af"];
/** Mỗi lô khác trong thùng một sắc tím riêng */
const VIOLETS = ["#c4b5fd", "#f0abfc", "#a5b4fc", "#d8b4fe"];

export function BoxSheet({ data, session, now, t, box, onClose, run, save: saveOp, onOther, onKien, online, viewOnly, qcToo, onHand, latex, nl }: WithSession & WithTroughs & {
  /** Không phải người trực ca: xem được, không sửa được */
  viewOnly: boolean;
  /** Ca vừa giao lò: vẫn sửa được kết quả kiểm tra thùng của mình */
  qcToo?: boolean;
  /** Giao ca tại thùng này; không có = không giao được */
  onHand?: () => void;
  /** Ghi thùng; false = bị từ chối */
  save: (op: DryerOp) => Promise<boolean>;
  /** Bành ngoại lệ, CSR5 */
  nl: Pick<Dryer, "nlKiens" | "addNl">;
  /** `main` = kiện chính trong thùng */
  box: number; onOther: (main?: string) => void; onKien: (id: string) => void; online: boolean;
}) {
  const { cfg } = data;
  const { st, kiens } = session;
  const ex = exitedCount(st, now);
  const out = box <= ex;
  const samples = (session.samples ?? []).filter((x) => x.box === box);
  const canCap = !viewOnly && editableBox(box, kiens, st, cfg, now);
  const canQc = (!viewOnly || !!qcToo) && canEditQc(box, st, now);
  const canKien = !viewOnly && box > st.lockTo;
  const cap0 = boxBanh(box, kiens, st, cfg);

  const [cap, setCapValue] = useState<number | null>(null);
  /** Áp số bành này cho cả các thùng sau */
  const [rest, setRest] = useState(false);
  const [parts, setParts] = useState<{ id: string; banh: number }[] | null>(null);
  const [qc, setQc] = useState<BoxQc | null>(null);
  const [warned, setWarned] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [nlDraft, setNl] = useState<NlDraft | null>(null);
  const [busy, setBusy] = useState(false);

  const ctx = { cfg, qc: session.qc, gates: session.gates };
  /** Xem trước bằng chính engine: phần chưa chỉ định tự xếp kiện như khi lưu */
  const preview = (c: number, p: typeof parts) =>
    applyOp({ st, kiens }, { t: "box", box, ...(c !== cap0 ? { cap: c } : {}), ...(p ? { parts: p } : {}) }, ctx, now);
  const capNow = canCap ? cap ?? cap0 : cap0;
  const shown = preview(capNow, parts);
  const after = shown.ok ? shown.after : { st, kiens };
  const fill = boxFill(box, after.kiens, after.st, cfg);
  /** Số bành thật của thùng: lẫn 2 loại bành thì đổi 1 bành 35 kg được hơn 1 bành 20 kg */
  const n = shown.ok ? fill.banh : capNow;
  const mixed = fill.bales.length > 1;
  const hi = Math.max(...fill.bales.map((x) => maxBanh(cfg, x.loai)), maxBanh(cfg, fill.loai));
  const tol = weighTol(cfg, fill.loai);
  const q = qc ?? session.qc[box] ?? defaultQc(box, cfg, fill.loai);
  const byId = new Map(kiens.map((k, i) => [k.id, { k, i }]));
  const list = kiensInBox(box, after.kiens, after.st, cfg)
    .reduce<{ id: string; banh: number }[]>((xs, p) => {
      if (p.id == null) return xs;
      const same = xs.find((x) => x.id === p.id);
      if (same) same.banh += p.banh;
      else xs.push({ id: p.id, banh: p.banh });
      return xs;
    }, []);
  const held = kiensInBox(box, after.kiens, after.st, cfg).filter((p) => p.due);
  const heldN = held.reduce((a, x) => a + x.banh, 0);
  const free = n - list.reduce((a, x) => a + x.banh, 0);
  const isManual = (id: string) => !!byId.get(id)?.k.manual;
  const others = list.filter((x) => isManual(x.id));
  const color = (id: string) => (isManual(id) ? VIOLETS[others.findIndex((x) => x.id === id) % VIOLETS.length] : COLORS[(byId.get(id)?.i ?? 0) % 4]);
  const loaiOf = (id: string) => { const k = byId.get(id)?.k; return k ? baleOf(k, cfg) : cfg.loaiBanh; };
  /** Thùng còn chỗ cho bao nhiêu bành loại `loai` khi đã có `xs` */
  const roomFor = (loai: number, xs: { id: string; banh: number }[]) =>
    boxRoom(after.st, cfg, box, xs.filter((x) => x.banh > 0).map((x) => ({ banh: x.banh, loai: loaiOf(x.id) })), loai);
  const dirtyBox = (canCap && (capNow !== cap0 || rest)) || parts != null || (canQc && qc != null);
  const dirty = dirtyBox || !!nlDraft?.pick;

  const touch = () => { setWarned(false); setMsg(null); };
  const apply = (c: number, p: typeof parts) => {
    touch();
    const r = preview(c, p);
    if (!r.ok) return setMsg(r.error);
    setCapValue(c);
    setParts(p);
  };
  const setCap = (v: number) => {
    const c = Math.max(1, Math.min(hi, v));
    if (!parts) return apply(c, null);
    // Bớt bành: bớt từ kiện thường ở cuối; thêm bành: engine tự xếp phần còn trống
    let over = parts.reduce((a, x) => a + x.banh, 0) - c;
    const next = [...parts].reverse().map((x) => {
      const d = isManual(x.id) ? 0 : Math.max(0, Math.min(x.banh, over));
      over -= d;
      return { ...x, banh: x.banh - d };
    }).reverse().filter((x) => x.banh > 0);
    apply(c, next);
  };
  /** Thêm / bớt 1 bành của kiện `id`, bù trừ với kiện khác trong thùng (kiện thường trước, lô khác sau). null = không đổi được gì. */
  const moved = (id: string, d: 1 | -1): { id: string; banh: number }[] | null => {
    const next = list.map((x) => ({ ...x }));
    const me = next.find((x) => x.id === id)!;
    const others = next.filter((x) => x !== me).sort((a, b) => Number(isManual(a.id)) - Number(isManual(b.id)) || b.banh - a.banh);
    me.banh = Math.max(0, me.banh + d);
    while (d > 0 && roomFor(loaiOf(id), others) < me.banh) {
      // Bành cuối của lô khác chỉ bỏ ở chính dòng đó, tránh mất vì bấm nhầm kiện bên cạnh
      const from = others.find((x) => x.banh > (isManual(x.id) ? 1 : 0));
      if (!from) return null;
      from.banh = Math.max(0, from.banh - 1);
    }
    if (d < 0) {
      const to = others.find((x) => x.banh < byId.get(x.id)!.k.banh);
      if (to && roomFor(loaiOf(to.id), next.filter((x) => x !== to)) > to.banh) to.banh++;
    }
    const parts = next.filter((x) => x.banh > 0);
    const r = preview(capNow, parts);
    if (!r.ok) return null;
    const now2 = new Map<string | null, number>();
    for (const x of kiensInBox(box, r.after.kiens, r.after.st, cfg)) now2.set(x.id, (now2.get(x.id) ?? 0) + x.banh);
    return (now2.get(id) ?? 0) === me.banh ? parts : null;
  };
  /** Thêm kiện `k` vào cùng thùng để chia bành (không xoá kiện cũ). Thùng đầy ⇒ bớt 1 bành từ kiện lớn nhất. */
  const addKien = (k: DryerKien) => {
    const next = list.map((x) => ({ ...x }));
    const loai = baleOf(k, cfg);
    const take = Math.min(roomFor(loai, next) || 1, k.banh);
    while (roomFor(loai, next) < take) {
      const from = [...next]
        .sort((a, b) => Number(isManual(a.id)) - Number(isManual(b.id)) || Number(b.banh >= 2) - Number(a.banh >= 2) || b.banh - a.banh)
        .find((x) => x.banh > (isManual(x.id) ? 1 : 0));
      if (!from) return setMsg(t("noOtherKien"));
      from.banh = Math.max(0, from.banh - 1);
    }
    const merged = [...next.filter((x) => x.banh > 0), { id: k.id, banh: take }];
    const r = preview(capNow, merged);
    if (!r.ok) return setMsg(r.error);
    apply(capNow, merged);
    setPicking(false);
  };
  const whole = (k: DryerKien) => {
    const keep = list.filter((x) => isManual(x.id));
    apply(capNow, [...keep, { id: k.id, banh: Math.min(roomFor(baleOf(k, cfg), keep), k.banh) }]);
    setPicking(false);
  };
  const candidates = kiens.filter((k) => k.shiftIdx === st.shiftIdx && !k.manual && !list.some((x) => x.id === k.id));

  const close = () => {
    if (dirty && !warned) return setWarned(true);
    onClose();
  };
  const save = async () => {
    const op: DryerOp = {
      t: "box", box, ...(canCap && (capNow !== cap0 || rest) ? { cap: capNow, ...(rest ? { rest } : {}) } : {}), ...(parts ? { parts } : {}), ...(canQc && qc ? { qc } : {}),
    };
    const pick = nlDraft?.pick;
    if (!pick) {
      if (dirtyBox) void saveOp(op);
      return onClose();
    }
    // Có bành loại khác: ghi xong thật sự mới đóng, lỗi thì ở lại và nói rõ
    setBusy(true);
    setMsg(null);
    if (dirtyBox) {
      if (!(await saveOp(op))) return setBusy(false);
      setCapValue(null);
      setRest(false);
      setParts(null);
      setQc(null);
    }
    const error = await nl.addNl(box, pick, nlDraft.banh, nlDraft.id);
    setBusy(false);
    if (error) return setMsg(error);
    onClose();
  };
  const mainKien = [...list].filter((x) => !isManual(x.id)).sort((a, b) => b.banh - a.banh)[0]?.id;
  const mainCsr = mainKien ? session.csr[mainKien] ?? byId.get(mainKien)!.k.key.split("|")[0] : "";
  const nlHas5 = !!latex && thuPhamOf("CSR5", mainCsr);
  const toggleNl = async () => {
    touch();
    if (nlDraft) return setNl(null);
    if (!mainKien) return setMsg(t("nlNoMain"));
    const id = crypto.randomUUID();
    setNl({ list: null, pick: null, banh: 1, id });
    const same = (f: (v: NlDraft) => NlDraft | null) => setNl((v) => (v?.id === id ? f(v) : v));
    try {
      const xs = (await nl.nlKiens()).filter((x) => thuPhamOf(x.csr, mainCsr));
      same((v) => ({ ...v, list: xs, pick: xs[0] ?? null }));
    } catch (e) {
      same(() => null);
      setMsg(e instanceof Error && !(e instanceof TypeError) ? e.message : t("nlNet"));
    }
  };
  const changeNl = (p: { pick?: NlPick; banh?: number }) => {
    touch();
    setNl((v) => {
      const pick = p.pick ?? v!.pick;
      return { ...v!, pick, banh: Math.max(1, Math.min(p.banh ?? v!.banh, pick?.con ?? 1, Math.ceil(n))), id: crypto.randomUUID() };
    });
  };
  const trough = latex && troughOfBox(st, cfg, latex.troughs, box, now);
  const edit = (p: Partial<BoxQc>) => { touch(); setQc({ ...q, ...p }); };
  const metOk = q.fe && q.nonfe && q.sus;
  const canBack = canKien && out && !isStopped(st) && lateStop(st, kiens, cfg, box, now).ok;
  const count = (key: "cutN" | "metN", label: string) => (
    <span className={cx("cl", "full")} style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>{label}
      <Stepper bad value={`${q[key]}b`} disabled={!canQc} onStep={(d) => edit({ [key]: Math.max(1, Math.min(n, q[key] + d)) })} /></span>
  );

  return (
    <Sheet
      title={<>{t("box")} {boxLabel(st, box)}{!canCap && <Lock size={15} />}{st.edited?.includes(box) && <span className={s.tagEd}>{t("edited")}</span>}</>}
      sub={<>{hm(inAt(st, cfg, box, now))} → {hm(exitAt(st, box, now))} · {t("caPha")} {t("ca")} {caPhaOf(st, cfg, box)} · {t("kg")} {dec(fill.kgVi, 1)} kg{latex && <> · {t("muong")} {trough ? muongName(trough) : "—"}</>}</>}
      onClose={close}
      footer={(canCap || canQc || canKien || canBack || onHand || msg || warned) ? (
        <>
          {(msg || warned) && <div className={s.warnline}><span>{msg ?? t("unsaved")}</span></div>}
          {onHand && <button type="button" className={s.act} style={{ marginBottom: 6 }} onClick={() => (dirty && !warned ? setWarned(true) : onHand())}><ArrowRightLeft size={18} />{t("handAt", { n: boxLabel(st, box) })}</button>}
          <div className={s.frow}>
            {canBack && <button type="button" className={cx("act", "stopBtn")} onClick={() => { onClose(); run({ t: "late_stop", box }); }}><Pause size={16} />{t("stopHere")}</button>}
            {(canCap || canQc || canKien) && <button type="button" className={cx("act", "green")} disabled={busy || (!!nlDraft && !nlDraft.list)} onClick={() => void save()}><Save size={18} />{busy ? "…" : nlDraft?.pick ? <span>{t("save")} <small className={s.num}>+{nlDraft.banh} {nlName(nlDraft.pick)}</small></span> : t("save")}</button>}
          </div>
        </>
      ) : viewOnly ? <div className={cx("warnline", "info")}><span>{t("viewOnly", { c: st.ca })}</span></div> : undefined}
    >
      <div className={cx("hero", !canCap && "off")}>
        <div className={s.hl}><Package size={12} /> {t("soBanh")}</div>
        <div className={s.hstep}>
          {canCap && <Hold label="−" onStep={() => setCap(n - 0.5)} disabled={n <= 1}>−</Hold>}
          <span className={s.num}>{dec1(n)}</span>
          {canCap && <Hold label="+" onStep={() => setCap(n + 0.5)} disabled={n >= hi}>+</Hold>}
        </div>
        {mixed && <div className={cx("mixed", "num")}>{fill.bales.map((x) => `${dec1(x.banh)} × ${String(x.loai).replace(".", ",")} kg`).join(" + ")} = {Math.round(fill.kgVi * cfg.soHoc)} kg</div>}
        {!Number.isInteger(n) && <div className={s.hh}>{t("halfHint")}</div>}
        {canCap && (
          <>
            <div className={cx("hh", "num")}>{!mixed && t("capHint", { n: hi })}{out && !isStopped(st) && ` · ${t("lockIn", { n: Math.max(0, Math.ceil((exitAt(st, ex + 1, now) - now) / 60_000)) })}`}</div>
            {!mixed && (rest || n !== defaultCap(st, cfg, box + 1, fill.loai)) && <Switch light on={rest} onChange={(v) => { touch(); setRest(v); }}>{t("capRest", { n: dec1(n) })}</Switch>}
          </>
        )}
      </div>
      <Label icon={Layers}>{t("kienIn")}</Label>
      <div className={s.kbox}>
        <div className={s.kbar}>
          {list.flatMap((x) => Array.from({ length: Math.ceil(x.banh) }, (_, i) => <i key={`${x.id}${i}`} style={{ background: color(x.id), flex: Math.min(1, x.banh - i) / capOf(st, cfg, box, loaiOf(x.id)) }} />))}
          {Array.from({ length: Math.ceil(Math.max(0, free)) }, (_, i) => <i key={i} className={s.free} style={{ flex: Math.min(1, free - i) / capOf(st, cfg, box, fill.loai) }} />)}
        </div>
        {list.map((x) => {
          const k = byId.get(x.id)!.k;
          const canMove = canKien && (list.length > 1 || free > 0);
          const less = canMove ? moved(x.id, -1) : null;
          const more = canMove ? moved(x.id, 1) : null;
          return (
            <div key={x.id} className={s.kr}>
              <span className={s.dot} style={{ background: color(x.id) }} />
              <button type="button" className={s.nmBtn} title={t("kienInfo")} onClick={() => (dirty && !warned ? setWarned(true) : onKien(x.id))}>{nameOf(k)} <Pencil size={13} /></button>
              {(latex || mixed) && <span className={s.bale}>{String(loaiOf(x.id)).replace(".", ",")} kg</span>}
              {k.manual && <span className={s.csr}>{hangOf(k.key)}</span>}
              {canMove
                ? <Stepper value={`${dec1(x.banh)}b`} noMinus={!less} noPlus={!more} onStep={(d) => { const p = d > 0 ? more : less; if (p) apply(capNow, p); }} />
                : <b className={s.num} style={{ marginLeft: "auto" }}>{dec1(x.banh)}b</b>}
            </div>
          );
        })}
        {held.map((p) => (
          <div key={p.due} className={s.kr}><span className={s.dot} style={{ background: "#fde68a" }} /><b className={s.nm}>{dueKien(p.due!).lo}·{dueKien(p.due!).kien}</b>
            <span className={s.wait}>{t("waitScan")}</span><b className={s.num} style={{ marginLeft: "auto" }}>{dec1(p.banh)}b</b></div>
        ))}
        {free > heldN && <div className={cx("kr", "zero")}><span className={s.dot} style={{ background: "#e2e8f0" }} /><b className={s.nm}>{t("free")}</b>
          <b className={s.num} style={{ marginLeft: "auto" }}>{dec1(free - heldN)}b</b></div>}
        {canKien && (
          <>
            <div className={s.kadd}>
              <button type="button" className={cx(picking && "on")} onClick={() => setPicking((v) => !v)}><Plus size={16} /> {t("pickKien")}</button>
              <button type="button" className={s.qr} disabled={!online} style={online ? undefined : { opacity: 0.4 }}
                onClick={() => (dirty && !warned ? setWarned(true) : onOther(mainKien))}><QrIcon size={18} /> {t("other")}</button>
              <NlAdd max={Math.ceil(n)} t={t} v={nlDraft} label={t(nlHas5 ? "nlAdd5" : "nlAdd")} disabled={!online || busy} onToggle={() => void toggleNl()} onChange={changeNl} />
            </div>
            {picking && (
              <div className={s.kpick}>
                {candidates.length === 0 ? (
                  <div className={s.kpickEmpty}>{t("noOtherKien")}</div>
                ) : candidates.map((k) => (
                  <div key={k.id} className={s.kpickRow}>
                    <button type="button" className={s.kpickMain} onClick={() => addKien(k)}>
                      <span>+ {nameOf(k)}</span>
                      <small className={s.num}>{k.banh}b</small>
                    </button>
                    <button type="button" className={s.kpickWhole} onClick={() => whole(k)}>{t("wholeBox")}</button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      {out && (
        <>
          <Label icon={Scissors}>{t("qcTitle")}</Label>
          <div className={s.group}>
            <Row icon={Layers} label={t("com")} right={null}>
              <div className={cx("chk3", "pick3", "full")}>
                {([1, 2, 3] as const).map((v) => (
                  <button key={v} type="button" disabled={!canQc} aria-pressed={(q.com ?? COM_VUA) === v} className={cx((q.com ?? COM_VUA) !== v && "dim")} onClick={() => edit({ com: v })}><b>{t(`com${v}`)}</b></button>
                ))}
              </div>
            </Row>
            <Row icon={Scissors} label={t("cut")} note={`${boxCheckCount(st, cfg, box, n, kiens)}/${dec1(n)} ${t("banh")}`} bad={!q.cut} right={(
              <button type="button" disabled={!canQc} className={cx("pill2", !q.cut && "bad")} onClick={() => edit({ cut: !q.cut })}>{t(q.cut ? "ok" : "loi")}</button>
            )}>{!q.cut && count("cutN", t("loi"))}</Row>
            <Row icon={Scale} label={t("reweigh")} note={`${dec(fill.loai + cfg.bocKg)} ±${dec(tol)} kg`} bad={reweighOff(q.kg, cfg, fill.loai)} right={(
              <Stepper value={dec(q.kg)} bad={reweighOff(q.kg, cfg, fill.loai)} disabled={!canQc} onStep={(d) => edit({ kg: r2(q.kg + d * tol), kgManual: true })} />
            )} />
            <Row icon={Magnet} label={t("metalBox")} bad={!metOk} right={<Mark ok={metOk} />}>
              <div className={cx("chk3", "full")}>
                {([["fe", "Fe"], ["nonfe", "Non-Fe"], ["sus", "SUS"]] as const).map(([key, name]) => (
                  <button key={key} type="button" disabled={!canQc} aria-pressed={q[key]} className={cx(!q[key] && "bad")} onClick={() => edit({ [key]: !q[key] })}><b>{q[key] ? "✓" : "✗"} {name}</b></button>
                ))}
              </div>
              {!metOk && count("metN", t("metalBanh"))}
            </Row>
          </div>
        </>
      )}
      {samples.length > 0 && <><Label icon={FlaskConical}>{t("samples")}</Label>{samples.map((x) => <SampleRow key={x.id} x={x} t={t} />)}</>}
    </Sheet>
  );
}

/** Khối "Bành ngoại lệ" đang mở: đang tìm lô, hoặc đã chọn lô + số bành (bấm Lưu mới ghi) */
type NlDraft = { list: NlPick[] | null; pick: NlPick | null; banh: number; id: string };
const nlName = (k: Pick<NlPick, "maLo" | "kien">) => `${stripYear(k.maLo)}·${k.kien}`;

function NlAdd({ max, t, v, label, disabled, onToggle, onChange }: {
  max: number; t: DryerText; v: NlDraft | null; label: string; disabled: boolean; onToggle: () => void; onChange: (p: { pick?: NlPick; banh?: number }) => void;
}) {
  const top = Math.min(max, v?.pick?.con ?? max);
  return (
    <>
      <button type="button" className={cx("nl", !!v && "on")} disabled={disabled} aria-expanded={!!v} onClick={onToggle}>{v ? <X size={16} /> : <Plus size={16} />} {label}</button>
      {v && (
        <div className={cx("kpick", "nlBox")}>
          {!v.list ? <div className={s.kpickEmpty}>{t("nlLoad")}</div> : v.list.length === 0 ? <div className={s.kpickEmpty}>{t("nlNone")}</div> : (
            <>
              <div className={s.nlNum}><span>{t("nlBanh")}</span><Stepper big value={String(v.banh)} noMinus={v.banh <= 1} noPlus={v.banh >= top} onStep={(d) => onChange({ banh: v.banh + d })} /></div>
              {v.list.map((k) => {
                const on = k === v.pick;
                return (
                  <button key={`${k.csr}${k.maLo}`} type="button" role="radio" aria-checked={on} className={cx("nlKien", on && "on")} onClick={() => onChange({ pick: k })}>
                    <i>{on && <Check size={14} />}</i>
                    <b>{nlName(k)}</b>
                    <em>{hangOf(k.csr)}</em>
                    <small className={s.num}>{k.co}/{k.co + k.con} {t("banh")}</small>
                  </button>
                );
              })}
            </>
          )}
        </div>
      )}
    </>
  );
}

/** Các mẫu nóng của ca đang chạy, mới đo trước */
export function SamplesSheet({ session, t, onClose }: Pick<WithSession, "session" | "t" | "onClose">) {
  const list = (session.samples ?? []).filter((x) => x.box > session.st.base);
  return (
    <Sheet title={t("samples")} sub={`${t("ca")} ${session.st.ca}`} onClose={onClose}>
      {list.map((x) => <SampleRow key={x.id} x={x} box={boxLabel(session.st, x.box)} t={t} />)}
      {!list.length && <div className={s.kpickEmpty}>{t("noSample")}</div>}
    </Sheet>
  );
}

/* ── Thời gian xích ──────────────────────────────────────────────────────────────── */

const PUSH_CHIPS = [20, 25, 30, 35, 40, 45];

/** Thời gian xích quay đẩy thùng: đặt 1 số, đổi khi thùng nặng / mủ chảy nhão. */
export function PushSheet({ session, now, t, onClose, run }: WithSession) {
  const { st } = session;
  const ex = exitedCount(st, now);
  const cur = Math.round(currentPushMs(st) / 1000);
  const [sec, setSec] = useState(cur);
  const send = (op: DryerOp) => { run(op); onClose(); };
  return (
    <Sheet
      title={t("push")} sub={t("pushFrom", { n: boxLabel(st, ex + 1), d: minutes(currentDryMs(st)), s: sec })} onClose={onClose}
      footer={<button type="button" className={cx("act", "green")} disabled={sec === cur} onClick={() => send({ t: "push", ms: sec * 1000 })}><Save size={18} />{t("save")}</button>}
    >
      <div className={cx("adjBtns", "num")}>
        {PUSH_CHIPS.map((v) => <button key={v} type="button" className={cx(v === sec && "sel")} aria-pressed={v === sec} onClick={() => setSec(v)}>{v}</button>)}
      </div>
      <div className={s.pushVal}><Stepper big value={`${sec}″`} noMinus={sec <= 0} noPlus={sec >= 90} onStep={(d) => setSec((v) => Math.max(0, Math.min(90, v + d)))} /></div>
    </Sheet>
  );
}

/* ── Cán mương (Mủ nước) ─────────────────────────────────────────────────── */

/** Trực ca ghi lúc bắt đầu cán 1 mương; app suy ra thùng nào là mủ của mương nào cho phiếu F06. */
/** Tình trạng mủ, bề dày, để ráo của 1 mương — dùng chung ở tấm Chạy lò và tấm Cán mương */
type TroughInput = Pick<DryerTrough, "mu" | "mc3" | "raoMs">;
function TroughRows({ cfg, t, range: [min, max], v, onChange }: { cfg: DryerData["cfg"]; t: DryerText; range: [number, number]; v: TroughInput; onChange: (v: TroughInput) => void }) {
  const mcBad = !!cfg.mc3 && (v.mc3 < cfg.mc3[0] || v.mc3 > cfg.mc3[1]);
  return (
    <>
      <Row icon={Hourglass} label={t("rao")} note={t("raoRange", { a: minutes(min), b: minutes(max) })}
        right={<Stepper value={`${minutes(v.raoMs)}′`} noMinus={v.raoMs <= min} noPlus={v.raoMs >= max}
          onStep={(d) => onChange({ ...v, raoMs: Math.max(min, Math.min(max, (d > 0 ? Math.floor(v.raoMs / MIN) + 1 : Math.ceil(v.raoMs / MIN) - 1) * MIN)) })} />} />
      <Row icon={Droplets} label={t("mu")} right={null}>
        <div className={cx("chk3", "pick3", "pick4", "full")}>
          {([1, 2, 3, 4] as const).map((x) => <button key={x} type="button" aria-pressed={v.mu === x} className={cx(v.mu !== x && "dim")} onClick={() => onChange({ ...v, mu: x })}><b>{x} {t(`mu${x}`)}</b></button>)}
        </div>
      </Row>
      <Row icon={Ruler} label="MC3 (mm)" note={cfg.mc3?.map((x) => String(x).replace(".", ",")).join("–")} bad={mcBad}
        right={<Stepper value={dec(v.mc3, 1)} bad={mcBad} onStep={(d) => onChange({ ...v, mc3: Math.max(0.1, r2(v.mc3 + d * 0.1)) })} />} />
    </>
  );
}

export function TroughSheet({ data, session, now, t, latex, onClose, run, viewOnly }: WithSession & { latex: NonNullable<DryerData["latex"]>; viewOnly: boolean }) {
  const { cfg } = data;
  const { st, kiens } = session;
  const { troughs, tanks } = latex;
  const last = troughs.at(-1);
  const [rMin, rMax] = raoRange(st, cfg);
  const clamp = (v: number) => Math.max(rMin, Math.min(rMax, v));
  /** null = đang ghi mương mới */
  const [old, setOld] = useState<DryerTrough | null>(null);
  const [id, setId] = useState<string>(() => crypto.randomUUID());
  const [pick, setPick] = useState<string | null>(null);
  /** null = bây giờ */
  const [at, setAt] = useState<number | null>(null);
  const [mu, setMu] = useState<MuDong>(1);
  const [mc3, setMc3] = useState(last?.mc3 ?? 9);
  const [raoMs, setRao] = useState(clamp(last?.raoMs ?? rMin));
  const [asking, setAsking] = useState(false);

  const done = new Set(troughs.filter((x) => x.id !== old?.id).map((x) => x.troughId));
  const all = tanks.flatMap((x) => x.muongs.map((m) => ({ troughId: m.troughId, muong: m.muong, ho: x.ho })));
  // Hồ đã sản xuất xong không còn trong danh sách nhưng mương đang sửa vẫn phải chọn lại được
  if (old && !all.some((x) => x.troughId === old.troughId)) all.unshift(old);
  const open = all.filter((x) => !done.has(x.troughId));
  const sel = open.find((x) => x.troughId === (pick ?? old?.troughId ?? latex.next?.troughId)) ?? open[0];
  const x: DryerTrough | null = sel ? { id, troughId: sel.troughId, ho: sel.ho, muong: sel.muong, at: at ?? now, mu, mc3, raoMs } : null;
  const error = x && troughError(x, troughs, st, cfg, now);
  const ex = exitedCount(st, now);
  const from = x ? Array.from({ length: ex + cfg.soThung * 3 }, (_, i) => 1 + i).find((b) => inAt(st, cfg, b, now) >= x.at + x.raoMs) : undefined;

  const reset = (o: DryerTrough | null) => {
    setOld(o);
    setId(o?.id ?? crypto.randomUUID());
    setPick(null);
    setAt(o?.at ?? null);
    setMu(o?.mu ?? 1);
    setMc3((o ?? last)?.mc3 ?? 9);
    setRao(o ? o.raoMs : clamp(last?.raoMs ?? rMin));
    setAsking(false);
  };
  return (
    <Sheet
      title={t(old ? "troughEdit" : "trough")} sub={kiens.length ? session.csr[kiens[kiens.length - 1].id] : undefined} onClose={() => (old ? reset(null) : onClose())}
      footer={!viewOnly && x && (
        <>
          {error && <div className={s.warnline}><span>{error}</span></div>}
          <button type="button" className={cx("act", "green")} disabled={!!error} onClick={() => { run({ t: "trough", trough: x }); onClose(); }}><Save size={18} />{t("save")}</button>
          {old && <button type="button" className={cx("link", asking && "hot")} onClick={() => { if (!asking) return setAsking(true); run({ t: "trough_del", id: old.id }); onClose(); }}>{asking ? t("again", { x: t("troughDel") }) : t("troughDel")}</button>}
        </>
      )}
    >
      {viewOnly && <div className={cx("warnline", "info")}><span>{t("viewOnly", { c: st.ca })}</span></div>}
      {!viewOnly && !x && <div className={cx("warnline", "amberline")}><span>{t("troughEmpty")}</span></div>}
      {!viewOnly && x && sel && (
        <>
          <div className={s.hero}>
            <div className={s.hl}><Waves size={12} /> {t(old ? "muong" : "troughNext")}</div>
            <div className={cx("mbig", "num")}>{muongName(sel)}</div>
            <div className={cx("mpick", "num")}>
              {open.map((m) => <button key={m.troughId} type="button" aria-pressed={m === sel} className={cx(m === sel && "sel")} onClick={() => setPick(m.troughId)}>{muongName(m)}</button>)}
            </div>
          </div>
          <div className={s.group} style={{ marginTop: 12 }}>
            <Row icon={Clock} label={t("troughAt")} right={<Stepper value={hm(x.at)} noPlus={x.at + MIN > now} onStep={(d) => setAt((v) => Math.min(now, (v ?? now) + d * MIN))} />} />
            <TroughRows cfg={cfg} t={t} range={[rMin, rMax]} v={{ mu, mc3, raoMs }} onChange={(v) => { setMu(v.mu); setMc3(v.mc3); setRao(v.raoMs); }} />
          </div>
          {from != null && <div className={cx("warnline", "info", "num")}><span>{t("troughFrom", { n: boxLabel(st, from), t: hm(inAt(st, cfg, from, now)) })}</span></div>}
        </>
      )}
      {troughs.length > 0 && !old && (
        <>
          <Label icon={History}>{t("troughDone")}</Label>
          <div className={s.group}>
            {[...troughs].reverse().slice(0, 12).map((m) => (
              <button key={m.id} type="button" className={cx("old", "num")} disabled={viewOnly || m.khoa} onClick={() => reset(m)}>
                <b>{muongName(m)}</b><span>{hm(m.at)} · {t(`mu${m.mu}`)} · {dec(m.mc3, 1)} · {minutes(m.raoMs)}′</span>{!viewOnly && !m.khoa && <Pencil size={14} />}
              </button>
            ))}
          </div>
        </>
      )}
    </Sheet>
  );
}

/* ── KT thiết bị ─────────────────────────────────────────────────────────── */

export function GateSheet({ data, session, t, kienId, by, onClose, run, latex, packOnly }: WithSession & WithTroughs & {
  kienId: string; by: string;
  /** Lô ngoại lệ / CSR5 vừa đầy: chỉ nhập cân ép */
  packOnly?: boolean;
}) {
  const { cfg, mode } = data;
  const k = session.kiens.find((x) => x.id === kienId);
  /** Lô đã kiểm trong ca này ⇒ đang sửa lại lần kiểm đó */
  const old = k && latestGates(session.gates).find((x) => x.key === k.key && (packOnly ? !!x.packOnly : x.shiftIdx === k.shiftIdx));
  const prev = [...session.gates].reverse().find((x) => !x.packOnly);
  const dryMs = [...session.st.dry].sort((a, b) => b.from - a.from)[0].dryMs;
  const [dirty, setDirty] = useState(false);
  const [warned, setWarned] = useState(false);
  const [tab, setTab] = useState<"tb" | "ep">(old || packOnly ? "ep" : "tb");
  const info = session.info[kienId];
  const recent = useMemo(() => [...[...session.gates].reverse().flatMap((x) => (x.ep ? [x.ep] : [])), ...(data.packs ?? [])], [session.gates, data.packs]);
  const [ep, setEp] = useState<PackInput>(() => {
    const boc = info?.boc ?? "", tham = info?.tham ?? old?.ep?.tham ?? "";
    const thamLo = tham === THAM_CU ? THAM_CU_LO : recentLots(recent, "tham", tham)[0] ?? "";
    // Đổi loại thảm sau khi đã cân ép ⇒ số lô cũ không còn đúng
    if (old?.ep) return { ...old.ep, boc: boc || old.ep.boc, tham, ...(tham === old.ep.tham ? {} : { thamLo }) };
    return {
      boc, bocLo: recentLots(recent, "boc", boc)[0] ?? "", tham, thamLo,
      ...PACK_MOULD, cao: k ? defaultCao(k.key, baleOf(k, cfg)) : 0, nhiet: k ? defaultNhiet(k.key, !!cfg.mc3) : 0,
    };
  });
  const [g, setGate] = useState<Omit<DryerGate, "key" | "lo" | "kien" | "shiftIdx" | "at" | "ep" | "fix">>(() => {
    if (old) {
      const { by, fe, nonfe, sus, kg, t1, t2, refT1, refT2, mc2, mc5, mc3, loai, dryMs } = old;
      return { by, fe, nonfe, sus, kg, t1, t2, refT1, refT2, mc2, mc5, mc3, loai, dryMs };
    }
    const refT1 = mode.t1 ?? prev?.t1 ?? 115;
    const refT2 = mode.t2 ?? prev?.t2 ?? 112;
    const base = { by, fe: true, nonfe: true, sus: true, kg: cfg.loaiBanh, t1: refT1, t2: refT2, refT1, refT2, dryMs };
    if (cfg.mc3) {
      const loai = k ? baleOf(k, cfg) : cfg.loaiBanh;
      return { ...base, kg: loai, loai, mc3: latex?.troughs.at(-1)?.mc3 ?? prev?.mc3 ?? (cfg.mc3[0] + cfg.mc3[1]) / 2 };
    }
    return {
      ...base,
      mc2: prev?.mc2 ?? Math.round((cfg.mc2[0] + cfg.mc2[1]) / 2), mc5: prev?.mc5 ?? Math.round((cfg.mc5[0] + cfg.mc5[1]) / 2),
    };
  });
  if (!k) return null;
  const setG = (f: (x: typeof g) => typeof g) => { setGate(f); setDirty(true); setWarned(false); };
  const setP = (p: Partial<PackInput>) => { setEp((x) => ({ ...x, ...p })); setDirty(true); setWarned(false); };
  const loaiBanh = baleOf(k, cfg);
  const epBad = packBad(ep, loaiBanh, !!cfg.mc3);
  const missing = packMissing(ep);
  const size = (key: "dai" | "ngang" | "cao", by1: number) => (d: 1 | -1) => setP({ [key]: r2(Math.max(1, ep[key] + d * by1)), ...(key === "cao" ? { caoNhap: true } : {}) });
  const cm = (v: number) => String(v).replace(".", ",");
  const lot = (kind: "boc" | "tham", field: "bocLo" | "thamLo") => {
    const others = recentLots(recent, kind, ep[kind]).filter((x) => x !== ep[field].trim());
    return (
    <>
      <Label icon={Layers}>{t(field)}</Label>
      <div className={s.hint} style={{ margin: "0 0 6px" }}>{ep[kind] || t("noKind")}</div>
      <input className={cx("field", !ep[field].trim() && "req")} value={ep[field]} maxLength={30} autoCapitalize="characters" autoComplete="off" placeholder={t("lotReq")}
        aria-label={t(field)} onChange={(e) => setP({ [field]: e.target.value })} />
      {others.length > 0 && <div className={s.pchips} style={{ marginTop: 6 }}>{others.map((x) => <button key={x} type="button" onClick={() => setP({ [field]: x })}>{x}</button>)}</div>}
    </>
    );
  };
  const bad = gateBad(g, cfg);
  const step = (key: "kg" | "t1" | "t2" | "mc2" | "mc5" | "mc3", by1: number) => (d: 1 | -1) => setG((x) => ({ ...x, [key]: r2((x[key] ?? 0) + d * by1) }));
  const pair = (a: "t1" | "mc2", b: "t2" | "mc5", unit: string) => (
    <div className={cx("pair", "full")}>
      {[a, b].map((key) => <div key={key}><span className={s.k}>{key.toUpperCase()}</span><Stepper value={`${g[key]}${unit}`} bad={bad[key]} onStep={step(key, 1)} /></div>)}
    </div>
  );
  return (
    <Sheet
      title={t(packOnly ? "packLot" : old ? "gateEdit" : "gate")} sub={packOnly ? `${k.lo} · ${hangOf(k.key)}` : nameOf(k)} onClose={() => (dirty && !warned ? setWarned(true) : onClose())}
      footer={(
        <>
          {warned && <div className={s.warnline}><span>{t("unsaved")}</span></div>}
          {tab === "tb"
            ? <button type="button" className={cx("act", "green")} onClick={() => setTab("ep")}>{t("toPack")}<ChevronRight size={18} /></button>
            : (
              <>
                {missing && <div className={cx("warnline", "amberline")}><span>{t(`miss_${missing}`)}</span></div>}
                <button type="button" className={cx("act", !packOnly && Object.values(bad).some(Boolean) ? "red" : "green")} disabled={!!missing}
                  onClick={() => { run(packOnly ? { t: "pack", kienId, by, ep } : { t: "gate", kienId, gate: { ...g, ep }, ...(old ? { fix: true } : {}) }); onClose(); }}><Save size={18} />{t("save")}</button>
              </>
            )}
        </>
      )}
    >
      {!packOnly && <div className={cx("chk3", "pick3", "pick2")} style={{ marginBottom: 12 }}>
        {([["tb", "tabTb"], ["ep", "tabEp"]] as const).map(([key, name]) => (
          <button key={key} type="button" aria-pressed={tab === key} className={cx(tab !== key && "dim")} onClick={() => setTab(key)}><b>{t(name)}{key === "ep" && missing ? " •" : ""}</b></button>
        ))}
      </div>}
      {tab === "ep" && (
        <>
          <div className={s.group}>
            <Row icon={Thermometer} label={t("nhietEp")} note={t("maxTemp", { n: packMaxTemp(!!cfg.mc3) })} bad={epBad.nhiet}
              right={<Stepper value={`${ep.nhiet}°`} bad={epBad.nhiet} onStep={(d) => setP({ nhiet: Math.max(10, ep.nhiet + d), nhietNhap: true })} />} />
            <Row icon={Ruler} label={t("cao")} note={t("caoNote", { n: caoChuan(loaiBanh) })} bad={epBad.cao} right={<Stepper value={cm(ep.cao)} bad={epBad.cao} onStep={size("cao", 0.5)} />} />
            <Row icon={Ruler} label={t("daiNgang")} note={`${PACK_MOULD.dai} × ${PACK_MOULD.ngang} ±${PACK_SIZE_TOL} cm`} bad={epBad.dai || epBad.ngang} right={null}>
              <div className={cx("pair", "full")}>
                {(["dai", "ngang"] as const).map((key) => <div key={key}><span className={s.k}>{t(key)}</span><Stepper value={cm(ep[key])} bad={epBad[key]} onStep={size(key, 0.5)} /></div>)}
              </div>
            </Row>
          </div>
          {lot("boc", "bocLo")}
          {lot("tham", "thamLo")}
        </>
      )}
      <div className={s.group} style={tab === "tb" ? undefined : { display: "none" }}>
      <Row icon={Magnet} label={t("metal")} note={t("mauChuan")} bad={bad.metal} right={<Mark ok={!bad.metal} />}>
        <div className={cx("chk3", "full")}>
          {([["fe", "Fe"], ["nonfe", "Non-Fe"], ["sus", "SUS304"]] as const).map(([key, name]) => (
            <button key={key} type="button" className={cx(!g[key] && "bad")} onClick={() => setG((x) => ({ ...x, [key]: !x[key] }))}><b>{g[key] ? "✓" : "✗"} {name}</b><small>{cfg.mau[key]} mm</small></button>
          ))}
        </div>
      </Row>
      <Row icon={Scale} label={t("scale")} note={`${dec(g.loai ?? cfg.loaiBanh)} ±${dec(weighTol(cfg, g.loai))}`} bad={bad.scale} right={<Stepper value={dec(g.kg)} bad={bad.scale} onStep={step("kg", weighTol(cfg, g.loai))} />} />
      <Row icon={Thermometer} label={t("dry")} note={`${g.refT1}° · ${g.refT2}° · ${minutes(dryMs)}′ · ±${cfg.tempTol}°`} bad={bad.t1 || bad.t2} right={<Mark ok={!bad.t1 && !bad.t2} />}>{pair("t1", "t2", "°")}</Row>
      {cfg.mc3
        ? <Row icon={Ruler} label="MC3 (mm)" note={cfg.mc3.map((v) => String(v).replace(".", ",")).join("–")} bad={bad.mc3} right={<Stepper value={dec(g.mc3 ?? 0, 1)} bad={bad.mc3} onStep={step("mc3", 0.1)} />} />
        : <Row icon={Ruler} label="MC2 · MC5" note={`${cfg.mc2.join("–")} · ${cfg.mc5.join("–")}`} bad={bad.mc2 || bad.mc5} right={<Mark ok={!bad.mc2 && !bad.mc5} />}>{pair("mc2", "mc5", "")}</Row>}
      </div>
    </Sheet>
  );
}

/* ── Kiện chưa vào lò ────────────────────────────────────────────────────── */

export function LooseSheet({ data, t, online, isAdmin, onClose, onAct }: Omit<Base, "now"> & {
  online: boolean; isAdmin: boolean; onAct: (act: "delete" | "send", id: string) => Promise<string | null>;
}) {
  const [ask, setAsk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const press = (act: "delete" | "send", id: string) => {
    if (ask !== act + id) return setAsk(act + id);
    setBusy(true);
    setMsg(null);
    void onAct(act, id).then(setMsg).finally(() => { setBusy(false); setAsk(null); });
  };
  return (
    <Sheet title={t("loose", { n: data.loose.length })} onClose={onClose}>
      <div className={s.hint}>{t("looseHint")}</div>
      {msg && <div className={s.warnline}><span>{msg}</span></div>}
      {data.loose.map((x) => (
        <div key={x.id} className={s.loose}>
          <div className={s.krow} style={{ margin: 0 }}>
            <span className={s.kcode}>{x.lo}·{x.kien}</span>
            <span className={cx("kb", "num")}>{x.banh}b</span>
            <span className={s.kb}>{t("ca")} {x.ca} · {x.ngaySx.slice(8)}/{x.ngaySx.slice(5, 7)}</span>
            {x.manual && <span className={cx("bdg", "vio")}>{x.csr}</span>}
            <span className={s.kt}>{x.by}</span>
          </div>
          {(x.mine || isAdmin) && (
            <div className={s.looseAct}>
              <button type="button" disabled={!online || busy} className={cx(ask === `delete${x.id}` && "hot")} onClick={() => press("delete", x.id)}>
                <Trash2 size={14} /> {t(ask === `delete${x.id}` ? "delQ2" : "del")}</button>
              {isAdmin && <button type="button" disabled={!online || busy} className={cx(ask === `send${x.id}` && "hot")} onClick={() => press("send", x.id)}>
                {t(ask === `send${x.id}` ? "sendQ" : "sendNow")}</button>}
            </div>
          )}
        </div>
      ))}
    </Sheet>
  );
}

/* ── Lý do dừng ──────────────────────────────────────────────────────────── */

export function ReasonSheet({ data, session, t, stop, onClose, onSave }: Omit<WithSession, "run"> & {
  stop: DryerStop; onSave: (op: Extract<DryerOp, { t: "stop_reason" }>) => void;
}) {
  const [reason, setReason] = useState<DryerStopReason | null>(stop.reason);
  const [assetId, setAssetId] = useState<string | null>(stop.assetId ?? null);
  const [note, setNote] = useState(stop.note ?? "");
  const [query, setQuery] = useState("");
  const ok = checkStopReason({ reason, assetId, note }).ok;
  const rows = data.assets.filter((a) => matchesSearchQuery(query, [a.ma, a.ten]));
  return (
    <Sheet
      title={t("why")} sub={<>{hm(stop.from)}{stop.atBox ? ` · ${boxLabel(session.st, stop.atBox)}` : ""}</>}
      onClose={onClose}
      footer={(
        <button type="button" className={cx("act", "green")} disabled={!ok} onClick={() => {
          const a = data.assets.find((x) => x.id === assetId);
          if (reason) onSave({ t: "stop_reason", reason, assetId, assetName: a ? `${a.ma} - ${a.ten}` : stop.assetId === assetId ? stop.assetName ?? null : null, note });
        }}><Save size={18} />{t("save")}</button>
      )}
    >
      <div className={s.opts}>
        {(["hu_may", "mat_dien", "cho_nl", "khac"] as const).map((r) => (
          <button key={r} type="button" className={cx("opt", r === reason && "sel")} style={{ flexBasis: "45%" }}
            onClick={() => { setReason(r); if (r !== "hu_may") setAssetId(null); }}><StopIcon reason={r} />{t(r)}</button>
        ))}
      </div>
      {reason === "hu_may" && (
        <>
          <Label icon={Search}>{t("pickTb")}</Label>
          <input className={s.field} placeholder={t("findTb")} value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className={s.tbl}>
            {rows.map((a) => <button key={a.id} type="button" className={cx(a.id === assetId && "sel")} onClick={() => setAssetId(a.id)}><b>{a.ma}</b><span>{a.ten}</span></button>)}
            {!rows.length && <div className={s.none}>{t("noTb")}</div>}
          </div>
        </>
      )}
      {reason && <textarea className={cx("note", reason === "khac" && !note.trim() && "req")} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t(reason === "khac" ? "noteReq" : "note")} />}
    </Sheet>
  );
}

/* ── Có điện lại ─────────────────────────────────────────────────────────── */

/** Chạy tiếp sau cúp điện: mủ vẫn chín trong lúc chờ, bộ đếm của máy về 0 ⇒ báo thùng đã đủ giờ chưa để trực ca bấm tay. */
export function PowerSheet({ session, now, t, onClose, onResume }: Omit<WithSession, "run" | "data"> & { onResume: () => void }) {
  const pb = powerBack(session.st, now);
  if (!pb) return null;
  const n = pb.box < 1 ? t("voidBox") : boxLabel(session.st, pb.box);
  const ready = pb.left <= 0;
  return (
    <Sheet
      title={<><Zap size={18} /> {t("power")}</>} onClose={onClose}
      footer={<button type="button" className={cx("act", "green")} onClick={onResume}><Play size={18} />{ready ? t("pwDone", { n }) : t("resume")}</button>}
    >
      <div className={cx("pwBox", "num", ready && "ready")}>
        <b>{n}</b>
        <div><span>{t("pwRan")}</span><strong>{dur(pb.dried)}</strong></div>
        <i>+</i>
        <div><span>{t("pwOff")}</span><strong>{dur(pb.paused)}</strong></div>
        <i>=</i>
        <div><span>{t("pwSum")}</span><strong>{dur(pb.dried + pb.paused)}</strong><small>/ {dur(pb.need)}</small></div>
      </div>
      <div className={cx("warnline", ready ? "amberline" : "info")}><span>{ready ? t("pwReady", { n }) : t("pwLeft", { n, t: dur(pb.left) })}</span></div>
    </Sheet>
  );
}

/* ── Giao ca ─────────────────────────────────────────────────────────────── */

/** Các thùng đã ra gần đây của ca, mới → cũ */
const lastBoxes = (lo: number, ex: number) => Array.from({ length: Math.min(12, ex - lo + 1) }, (_, i) => ex - i);
function BoxStrip({ st, now, boxes, value, onPick }: { st: DryerState; now: number; boxes: number[]; value: number | null; onPick: (box: number) => void }) {
  return <div className={s.bstrip}>{boxes.map((b) => <button key={b} type="button" aria-pressed={b === value} className={cx("short", b === value && "sel")} onClick={() => onPick(b)}><b className={s.num}>{boxLabel(st, b)}</b><span className={s.num}>{hm(exitAt(st, b, now))}</span></button>)}</div>;
}

const HAND_MODES = ["run", "stop", "keep", "empty"] as const;

/** Giao lò tại một thùng, kèm kiện cuối + số bành (bắt buộc khi ca đã quét kiện). Còn việc phải hỏi thì sang `CountSheet`. */
export function HandSheet({ data, session, now, t, online, box: first, off: offFirst, onClose, onHand, onCancel }: Omit<WithSession, "run"> & {
  online: boolean;
  box: number;
  /** Mở sẵn ở lựa chọn tắt lò */
  off?: boolean;
  onHand: (op: Extract<DryerOp, { t: "handover" }>) => Promise<void>;
  onCancel: () => Promise<void>;
}) {
  const { cfg } = data;
  const { st, kiens } = session;
  const ex = exitedCount(st, now);
  const lo = st.lockTo + 1;
  const [box, setBox] = useState(first);
  /** Đã xác nhận lò thật đẩy thùng kế ra rồi */
  const [out, setOut] = useState(false);
  const [next, setNext] = useState(() => {
    // 2 ca/ngày luân phiên: ca vừa đóng trước đó là ca sẽ nhận
    const last = st.closed[st.closed.length - 1]?.ca ?? st.prevCa;
    if (last && last !== st.ca && data.cas.includes(last)) return last;
    const c = cycle(st.ca);
    return data.cas.length < 2 || data.cas.includes(c) ? c : cycle(c);
  });
  const [mode, setMode] = useState<(typeof HAND_MODES)[number]>(offFirst ? "keep" : "run");
  const [voiding, setVoiding] = useState(false);
  const [busy, setBusy] = useState(false);
  const wrap = (p: Promise<void>) => { setBusy(true); void p.finally(() => setBusy(false)); };

  const cancel = (ok: boolean, label: string, sure: string) => online && ok && (
    <button type="button" className={cx("link", voiding && "hot")} disabled={busy} onClick={() => (voiding ? wrap(onCancel()) : setVoiding(true))}>{voiding ? sure : label}</button>
  );
  if (ex < lo && box <= ex) {
    const ok = canCancelShift(kiens, st, now).ok;
    return (
      <Sheet title={t("hand")} onClose={onClose} footer={ok ? cancel(ok, `${t("cancelCa")} · ${t("swap")}`, t("cancelCa2", { c: st.ca })) : undefined}>
        <div className={s.off}>{t("noBox")}</div>
        {ok && <div className={s.hint}>{t("cancelHint")}</div>}
      </Sheet>
    );
  }
  // Thùng vừa ra trong lúc đang hỏi thì khỏi hỏi nữa
  const ask = box > ex && !out;
  const early = exitAt(st, box, now) - now;
  const near = early <= handOverEarlyMax(st) && !isStopped(st);
  const off = mode === "keep" || mode === "empty";
  const label = boxLabel(st, box);
  const op: Extract<DryerOp, { t: "handover" }> = {
    t: "handover", cut: box, nextCa: next, ...(box > ex ? { out: true } : {}), ...(mode === "stop" ? { stop: true } : {}), ...(off ? { off: mode } : {}),
  };
  // Giao ngay, không hỏi số bành: kiện cuối + số bành nhập sau ở thẻ vàng (người dùng chốt 2027-01-02)
  const after = ask ? null : handOver(st, kiens, cfg, { ...op, now });
  return (
    <Sheet
      title={<><ArrowRightLeft size={18} /> {t(off ? "offAt" : "handAt", { n: label })}</>} sub={box > ex ? undefined : t("outAt", { t: hm(exitAt(st, box, now)) })} onClose={onClose}
      footer={!ask && (
        <>
          {!online && <div className={s.warnline}><span>{t("needNet")}</span></div>}
          <button type="button" className={cx("act", "green", "num", "handBtn")} disabled={!online || busy || !after?.ok} onClick={() => wrap(onHand(op))}>
            {off ? t(mode === "keep" ? "swap" : "closeOven") : t("handTo", { c: next })}
            <small>{t("handLater")}</small>
          </button>
        </>
      )}
    >
      {ask ? (
        <>
          <div className={cx("warnline", "amberline", "num")}><span>{t("outAsk", { n: label, t: dur(early) })}</span></div>
          {ex >= lo && <button type="button" className={cx("act", "green")} onClick={() => setBox(ex)}>{t("outNo", { n: boxLabel(st, ex) })}</button>}
          <button type="button" className={cx("act", "ghost")} disabled={!near} onClick={() => setOut(true)}>{t("outYes", { n: label })}</button>
          {!near && <div className={s.hint}>{t("outFar", { n: label, m: Math.ceil(early / MIN) })}</div>}
        </>
      ) : (
        <>
          <Label>{t("ovenThen")}</Label>
          <div className={s.opt2}>
            {HAND_MODES.map((m) => (
              <button key={m} type="button" aria-pressed={m === mode} className={cx(m === mode && "sel")} onClick={() => setMode(m)}>{t(m === "run" ? "keepRun" : m === "stop" ? "stopWait" : m === "keep" ? "swap" : "closeOven")}</button>
            ))}
          </div>
          {!off ? <><Label>{t("nextCa")}</Label>
          <div className={s.cas}>{CAS.map((c) => <button key={c} type="button" className={cx(c === next && "sel")} disabled={c === st.ca} onClick={() => setNext(c)}>{t("ca")} {c}</button>)}</div></>
            : ex > lo && <><Label>{t("realStop")}</Label><BoxStrip st={st} now={now} boxes={lastBoxes(lo, ex)} value={box} onPick={setBox} /></>}
          <div className={cx("warnline", "num", off && box < ex ? "amberline" : "info")}><span>{off && box < ex ? t("lateOff", { a: boxLabel(st, ex), b: label, n: ex - box }) : off ? t(mode === "keep" ? "swapHint" : "closeHint", { b: label, n: cfg.soThung }) : t("handHint", { n: label, c: next })}</span></div>
          {after && !after.ok && <div className={s.warnline}><span>{after.error}</span></div>}
          {cancel(canCancelShift(kiens, st, now, !!data.access?.boss).ok, t("cancelOut"), t("cancelOut2", { n: ex - st.lockTo }))}
        </>
      )}
    </Sheet>
  );
}

type LastKien = { id: string; banh: number };

/** Kiện cuối ca đang chọn + số bành đang gõ, trên trạng thái lò ĐÃ giao (`st.pend`) */
function lastKien(st: DryerState, kiens: DryerKien[], cfg: DryerData["cfg"], v: Partial<LastKien>, full?: Record<string, number>) {
  const p = st.pend!;
  const list = pendKiens(st, kiens);
  const A = allocate(kiens, st, cfg);
  const dem = (k: DryerKien) => A[kiens.indexOf(k)].reduce((n, x) => n + (x.box <= p.to ? x.banh : 0), 0);
  const sel = list.find((k) => k.id === (v.id ?? expectedLast(st, kiens, cfg)?.id)) ?? list[0];
  const max = lastKienMax(st, kiens, cfg, full);
  const parts = sel ? A[kiens.indexOf(sel)].filter((x) => x.box <= p.to && x.banh > 0) : [];
  // Điền sẵn số lò đếm; trực ca xoá trống (0) thì phải nhập lại
  const auto = sel ? Math.min(max.get(sel.id) ?? 0, Math.round(dem(sel))) : 0;
  const n = v.banh ?? auto;
  const typed = n > 0;
  const r = typed && sel ? countPlan(st, kiens, cfg, { id: sel.id, banh: n, full }) : null;
  const plan = r?.ok ? r.plan : null;
  return { list, dem, max, sel, parts, auto, n, typed, plan, error: r && !r.ok ? r.error : null, big: !!plan && Math.abs(plan.lech) > COUNT_ASK_BANH };
}

/** "#15 đến #27" */
const boxRange = (st: DryerState, t: DryerText, boxes: number[]) => {
  const [a, b] = [Math.min(...boxes), Math.max(...boxes)];
  return a === b ? boxLabel(st, a) : t("boxTo", { a: boxLabel(st, a), b: boxLabel(st, b) });
};

/** Nói rõ số vừa nhập lệch ở đâu, app sẽ làm gì: 1 dòng đậm + mỗi việc 1 dòng */
function CountNote({ st, c, t }: { st: DryerState; c: ReturnType<typeof lastKien>; t: DryerText }) {
  const { sel, n, plan, list, parts } = c;
  if (!plan || !sel) return null;
  const k = nameOf(sel);
  const dem = c.dem(sel);
  const d = Math.abs(n - dem) < 1 ? 0 : n - dem;
  const free = plan.free.reduce((x, f) => x + f.banh, 0);
  // Kiện cuối đã đủ mà thùng còn chỗ ⇒ còn kiện kế tiếp chưa quét, hoặc thùng thật ít bành hơn
  const notScanned = free >= 1 && sel === list[list.length - 1] && n >= sel.banh;
  const lines: string[] = [];
  if (notScanned) lines.push(t("freeMore", { x: dec1(free) }));
  if (plan.moved.length) {
    const most = Math.ceil(Math.max(...plan.moved.map((x) => Math.abs(x.by))));
    const text = t(plan.moved[0].by > 0 ? "movedAdd" : "movedCut", { b: boxRange(st, t, plan.moved.map((x) => x.box)), n: most > 1 ? `1–${most}` : 1 });
    lines.push(notScanned ? t("freeNone", { x: text }) : text);
  }
  if (plan.next.length) lines.push(t("goNext", { c: st.ca, k: plan.next.map((x) => `${x.name} (${dec1(x.banh)})`).join(", ") }));
  if (plan.back.length) lines.push(t("goBack", { k: plan.back.join(", ") }));
  const title = d ? t(d > 0 ? "kienMore" : "kienLess", { k, n, d: dec1(dem), x: dec1(Math.abs(d)) })
    : notScanned ? t("freeTitle", { k, n, b: boxRange(st, t, plan.free.map((f) => f.box)), x: dec1(free) }) : t("kienSame", { k, n });
  return (
    <div className={cx("warnline", "num", "cntNote", d || notScanned ? "amberline" : "info")}>
      <b>{title}</b>
      {d < 0 && parts.length > 1 && <span>{t("wholeKien", { k })}</span>}
      {lines.map((x) => <span key={x}>{x}</span>)}
    </div>
  );
}

/** Chọn kiện cuối + số bành (điền sẵn số lò đếm, bắt buộc): dùng chung ở tấm Giao ca và tấm Nhập số sau */
function LastKienFields({ st, c, t, online, onPick, onBanh, onScan }: {
  st: DryerState; c: ReturnType<typeof lastKien>; t: DryerText; online: boolean;
  onPick: (id: string) => void; onBanh: (banh: number | undefined) => void; onScan: () => void;
}) {
  const { list, dem, max, sel, n, typed, parts, auto } = c;
  const ca = st.pend!.ca;
  return (
    <>
      <Label icon={Package}>{t("lastKien", { c: ca })}</Label>
      {list.length > 0 && <div className={s.cntKien}>
        {[...list].reverse().map((k) => (
          <button key={k.id} type="button" aria-pressed={k === sel} disabled={!max.get(k.id)} className={cx("num", k === sel && "sel")} onClick={() => onPick(k.id)}>{nameOf(k)}<small>{dem(k) ? t("ovenB", { n: dec1(dem(k)) }) : t("notOut")}</small></button>
        ))}
      </div>}
      {sel && (
        <>
          <Label icon={Layers}>{t("banhOf", { k: nameOf(sel), c: ca })}</Label>
          {parts.length > 0 && <div className={cx("cntParts", "num")}>{t("ovenCount")} {parts.map((x) => `${boxLabel(st, x.box)}: ${dec1(x.banh)}`).join(" + ")} = <b>{dec1(dem(sel))}</b></div>}
          <input className={cx("cntNum", "num", !typed && "need")} required aria-invalid={!typed} inputMode="numeric" pattern="[0-9]*" autoComplete="off" aria-label={t("soBanh")} placeholder="?" value={typed ? String(n) : ""}
            onFocus={(e) => e.currentTarget.select()} onChange={(e) => onBanh(Number(e.target.value.replace(/\D/g, "").slice(0, 3)))} />
          {!typed && <div className={s.warnline}><span>{t("needBanh", { k: nameOf(sel) })}</span></div>}
          {auto > 0 && n !== auto && <button type="button" className={cx("link", "num")} onClick={() => onBanh(undefined)}>{t("useOven", { n: auto })}</button>}
        </>
      )}
      {!list.length && <div className={cx("warnline", "amberline")}><span>{t("noKienCount")}</span></div>}
      <CountNote st={st} c={c} t={t} />
      <button type="button" className={cx("act", list.length ? "ghost" : "green")} disabled={!online} onClick={onScan}><QrIcon size={18} />{t(list.length ? "scanOther" : "scanLast")}</button>
    </>
  );
}

/** Nhập kiện cuối + số bành khi lúc giao lò chưa nhập, hoặc còn việc phải hỏi. Phần còn lại app tự xử lý (rải thùng, chuyển kiện dở sang ca sau). */
export function CountSheet({ session, now, t, online, hidden, cfg, onGate, onScan, onClose, onUndo, onCount }: {
  session: Session; now: number; t: DryerText; cfg: DryerData["cfg"]; online: boolean;
  /** Số đã nhập ở tấm Giao ca */
  /** Đang mở tấm KT thiết bị từ đây: ẩn đi nhưng giữ số đã nhập */
  hidden: boolean;
  onGate: (kienId: string) => void;
  /** Quét tem kiện cuối chưa quét; `like` = kiện trước, để lấy sẵn bọc / pallet */
  onScan: (like?: string) => void;
  onClose: () => void;
  /** Không có = ca sau đã nhận lò, không hoàn tác được */
  onUndo?: () => Promise<void>;
  onCount: (op: Extract<DryerOp, { t: "count" }>) => Promise<void>;
}) {
  const { st, kiens } = session;
  const p = st.pend!;
  const [v, setV] = useState<Partial<LastKien>>({});
  const [scanFrom, setScanFrom] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [busy, setBusy] = useState(false);
  if (hidden) return null;
  const own = pendKiens(st, kiens);
  const scanned = v.id == null && scanFrom != null && own.length > scanFrom ? own[own.length - 1].id : undefined;
  const c = lastKien(st, kiens, cfg, { ...v, ...(scanned ? { id: scanned } : {}) }, session.full);
  const { sel, n, plan, big } = c;
  const none = !own.length;
  const wrap = (x: Promise<void>) => { setBusy(true); void x.finally(() => setBusy(false)); };
  const save = () => {
    if (big && !asking) return setAsking(true);
    wrap(onCount({ t: "count", id: sel?.id ?? null, banh: n, ...(big ? { ok: true } : {}) }));
  };
  const diff = plan?.rows.filter((x) => x.dem !== x.nhap) ?? [];
  const title = t("countTitle", { c: p.ca });
  const sub = t("countSub", { n: boxLabel(st, p.to), m: p.to - p.base });
  if (asking && plan) {
    return (
      <Sheet title={title} sub={sub} onClose={() => setAsking(false)} footer={(
        <div className={s.frow}>
          <button type="button" className={cx("act", "green")} onClick={() => setAsking(false)}>{t("fixIt")}</button>
          <button type="button" className={cx("act", "ghost")} disabled={busy || !online} onClick={save}>{t("rightSave")}</button>
        </div>
      )}>
        <CountNote st={st} c={c} t={t} />
        <table className={cx("lech", "num")}>
          <thead><tr><th>{t("kien")}</th><th>{t("ovenSays")}</th><th>{t("youSay")}</th><th>{t("lech")}</th></tr></thead>
          <tbody>{diff.map((x) => (
            <tr key={x.id ?? "-"}><td>{x.name || t("freeRow", { b: boxRange(st, t, plan.free.map((f) => f.box)) })}</td><td>{dec1(x.dem)}</td><td>{x.nhap}</td><td className={cx(x.nhap > x.dem ? "plus" : "minus")}>{x.nhap > x.dem ? "+" : "−"}{dec1(Math.abs(x.nhap - x.dem))}</td></tr>
          ))}</tbody>
        </table>
      </Sheet>
    );
  }
  return (
    <Sheet
      title={title} sub={sub} onClose={onClose}
      footer={(
        <>
          {!online && <div className={s.warnline}><span>{t("needNet")}</span></div>}
          {c.error && <div className={s.warnline}><span>{c.error}</span></div>}
          {plan?.gate.map((id) => <button key={id} type="button" className={cx("act", "red")} style={{ marginBottom: 6 }} onClick={() => onGate(id)}><Wrench size={18} />{t("checkFirst", { k: nameOf(kiens.find((k) => k.id === id)!) })}</button>)}
          {none
            ? <button type="button" className={cx("act", "ghost")} disabled={!online || busy} onClick={save}>{t("noKienOk")}</button>
            : <button type="button" className={cx("act", "green")} disabled={!online || busy || !plan || plan.gate.length > 0} onClick={save}><Check size={18} />{t("done")}</button>}
          {onUndo && <button type="button" className={cx("link", undoing && "hot")} disabled={busy || !online} onClick={() => (undoing ? wrap(onUndo()) : setUndoing(true))}>{undoing ? t("again", { x: t("undoHand") }) : t("undoHand")}</button>}
        </>
      )}
    >
      <LastKienFields st={st} c={c} t={t} online={online}
        onPick={(id) => { setV({ id }); setAsking(false); }} onBanh={(banh) => { setV((x) => ({ ...x, banh })); setAsking(false); }}
        onScan={() => { setV({}); setScanFrom(own.length); onScan(own[own.length - 1]?.id); }} />
      <div className={s.hint}>{t("closeLater", { t: dur(now - p.at) })}</div>
    </Sheet>
  );
}

/** Mủ nhão / quá nhiệt: cho thùng kế ra trước giờ, mỗi lần bấm 1 thùng */
export function EarlySheet({ session, now, t, onClose, run }: Omit<WithSession, "data">) {
  const { st } = session;
  const [lyDo, setLyDo] = useState<EarlyReason | null>(null);
  const [note, setNote] = useState("");
  const ex = exitedCount(st, now);
  const wait = now - exitAt(st, ex, now) < 1500;
  const ok = lyDo != null && (lyDo !== "khac" || note.trim() !== "") && !isStopped(st) && !wait;
  return (
    <Sheet
      title={t("early")} sub={t("earlySub", { n: boxLabel(st, ex + 1), t: dur(exitAt(st, ex + 1, now) - now) })} onClose={onClose}
      footer={<button type="button" className={cx("act", "red", "num")} disabled={!ok} onClick={() => run({ t: "push_out", lyDo: lyDo!, ...(note.trim() ? { note: note.trim() } : {}) })}>{t("earlyGo", { n: boxLabel(st, ex + 1) })}</button>}
    >
      <div className={cx("chk3", "pick3")}>
        {(["nhao", "qua_nhiet", "khac"] as const).map((x) => <button key={x} type="button" aria-pressed={x === lyDo} className={cx(x !== lyDo && "dim")} onClick={() => setLyDo(x)}><b>{t(x === "khac" ? "khac" : x)}</b></button>)}
      </div>
      {lyDo === "khac" && <textarea className={cx("note", !note.trim() && "req")} placeholder={t("noteReq")} value={note} onChange={(e) => setNote(e.target.value)} />}
      <div className={s.hint} style={{ marginTop: 10 }}>{t("earlyHint")}</div>
    </Sheet>
  );
}

/* ── Nhận ca ─────────────────────────────────────────────────────────────── */

/** Ca sau kiểm tra máy móc, điểm danh xong mới nhận lò; khai luôn lò có ngưng trong lúc chờ không. */
export function ReceiveSheet({ data, session, now, t, online, onClose, run, onOff }: WithSession & {
  online: boolean;
  /** Ca sau nghỉ, tắt lò: lò thật ngưng sau thùng `box` (thùng cuối ca trước = ca sau chưa ra thùng nào) */
  onOff: (box: number, ca: string) => Promise<void>;
}) {
  const [rest, setRest] = useState(false);
  const [busy, setBusy] = useState(false);
  const { st, kiens } = session;
  const last = st.closed[st.closed.length - 1]?.ca;
  const locked = kiens.some((k) => k.shiftIdx === st.shiftIdx);
  const off = (c: string) => c === last || (locked && c !== st.ca) || !canOperate(data.access ?? NO_ACCESS, c);
  const [ca, setCa] = useState(off(st.ca) ? CAS.find((c) => !off(c)) ?? st.ca : st.ca);
  const [halt, setHalt] = useState<"all" | number | null>(null);
  const stopped = isStopped(st);
  const ex = exitedCount(st, now);
  const boxes = Array.from({ length: Math.max(0, Math.min(12, ex - st.lockTo)) }, (_, i) => st.lockTo + 1 + i);
  /** Cúp điện: nhận ca trước, rồi Chạy tiếp để app tính thùng đã đủ giờ chưa */
  const power = powerBack(st, now) != null;
  const op = (go: boolean): DryerOp => ({ t: "receive", ca, halt, run: go });
  const r = applyOp({ st, kiens }, op(true), { cfg: data.cfg, qc: session.qc, gates: session.gates }, now);
  const send = (go: boolean) => { run(op(go)); onClose(); };
  const [stopBox, setStopBox] = useState(ex);
  const choose = (
    <div className={s.opt2}>
      <button type="button" aria-pressed={!rest} className={cx(!rest && "sel")} onClick={() => setRest(false)}>{t("takeRun")}</button>
      <button type="button" aria-pressed={rest} className={cx(rest && "sel")} onClick={() => setRest(true)}>{t("takeOff", { c: ca })}</button>
    </div>
  );
  if (rest) {
    const mine = stopBox > st.lockTo;
    const stuck = mine && !!st.pend;
    return (
      <Sheet title={t("takeOff", { c: ca })} sub={stopped ? t("waitStop") : t("waitRun", { n: boxes.length })} onClose={onClose} footer={(
        <>
          {!online && <div className={s.warnline}><span>{t("needNet")}</span></div>}
          {stuck && <div className={s.warnline}><span>{t("offStuck", { c: st.pend!.ca, a: ca })}</span></div>}
          <button type="button" className={cx("act", "red")} disabled={!online || busy || stuck} onClick={() => { setBusy(true); void onOff(stopBox, ca).finally(() => setBusy(false)); }}>{t(mine ? "offCount" : "offNow", { c: ca })}</button>
        </>
      )}>
        {choose}
        <Label icon={Clock}>{t("realStop")}</Label>
        <BoxStrip st={st} now={now} boxes={[st.lockTo, ...boxes]} value={stopBox} onPick={setStopBox} />
        <div className={cx("warnline", "info", "num")}><span>{mine ? t("offMine", { n: stopBox - st.lockTo, c: ca }) : t("offNone", { c: ca })}</span></div>
      </Sheet>
    );
  }
  return (
    <Sheet
      title={t("receive", { c: ca })} sub={stopped ? t("waitStop") : t("waitRun", { n: boxes.length })} onClose={onClose}
      footer={(
        <>
          {!r.ok && <div className={s.warnline}><span>{r.error}</span></div>}
          {!power && <button type="button" className={cx("act", "green")} disabled={!r.ok} onClick={() => send(true)}><Play size={18} />{stopped || halt != null ? t("receiveRun") : t("receive", { c: ca })}</button>}
          {(stopped || halt != null) && <button type="button" className={cx("act", power ? "green" : "ghost")} disabled={!r.ok} onClick={() => send(false)}>{t("receiveOnly")}</button>}
        </>
      )}
    >
      {choose}
      <div className={cx("warnline", "info")}><span>{t("receiveHint")}</span></div>
      <Label icon={Sun}>{t("receiver")}</Label>
      <div className={s.cas}>{CAS.map((c) => <button key={c} type="button" className={cx(c === ca && "sel")} disabled={off(c)} onClick={() => setCa(c)}>{t("ca")} {c}</button>)}</div>
      {!stopped && (
        <>
          <Label icon={Clock}>{t("halted")}</Label>
          <div className={s.cas}>
            <button type="button" className={cx(halt == null && "sel")} onClick={() => setHalt(null)}>{t("ranAll")}</button>
            <button type="button" className={cx(halt === "all" && "sel")} onClick={() => setHalt("all")}>{t("haltAll")}</button>
          </div>
          {boxes.length > 0 && (
            <>
              <Label>{t("haltFrom")}</Label>
              <div className={s.bstrip}>{boxes.map((b) => <button key={b} type="button" className={cx("short", b === halt && "sel")} onClick={() => setHalt(b === halt ? null : b)}><b className={s.num}>{boxLabel(st, b)}</b><span className={s.num}>{hm(exitAt(st, b, now))}</span></button>)}</div>
            </>
          )}
          <div className={s.hint}>{t("haltHint")}</div>
          {halt != null && r.ok && <div className={cx("warnline", "info", "num")}><span>{t("haltNext", { n: boxLabel(st, exitedCount(r.after.st, now) + 1), t: hm(exitAt(r.after.st, exitedCount(r.after.st, now) + 1, now)) })}</span></div>}
        </>
      )}
    </Sheet>
  );
}
