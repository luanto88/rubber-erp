"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, CircleAlert, Clock, Eye, Flame, FlaskConical, Inbox, Package, Pause, Pencil, Play, Plus, Trash2, Waves, Wrench, Zap } from "lucide-react";
import { canDelete, canOperate, canStop, NO_ACCESS } from "@/lib/dryer/access";
import type { DryerOp } from "@/lib/dryer/ops";
import {
  allocate, boxFill, boxLabel, canDeleteKien, editableBox, emptyBoxWarning, exitAt, exitedCount, heldKiens, kgPerTray, kienState, latestGates, needsGate, pendingGates,
  earlyOut, isLive, powerBack, previousShift, pushByHand, qcBad, type DryerKien, type DryerState, type KienState,
} from "@/lib/dryer/pacing";
import { hangOf } from "@/lib/dryer/pack";
import { LATEX_LINE, type DryerLine } from "@/lib/dryer/config";
import { muongName } from "@/lib/dryer/trough";
import { getFactoryProductionDayISO } from "@/lib/date-utils";
import { sampleValues } from "@/lib/dryer/sample-plan";
import type { Lang } from "@/app/dashboard/product/confirm/i18n";
import { dryerText } from "@/app/dashboard/product/confirm/dryer/i18n";
import { Oven } from "@/app/dashboard/product/confirm/dryer/oven";
import { BoxSheet, CountSheet, EarlySheet, HandSheet, GateSheet, LooseSheet, TroughSheet, PowerSheet, PushSheet, ReasonSheet, ReceiveSheet, SamplesSheet, StartSheet } from "@/app/dashboard/product/confirm/dryer/sheets";
import { KienSheet } from "@/app/dashboard/product/confirm/dryer/kien-sheet";
import { cx, dec1, dur, hm, minutes, QrIcon, Sheet, stopText } from "@/app/dashboard/product/confirm/dryer/ui";
import { useDryer } from "@/app/dashboard/product/confirm/dryer/use-dryer";
import s from "./dryer.module.css";

/** Việc trang quét giao cho màn lò khi quay lại (mỗi `key` chỉ làm 1 lần) */
export type DryerTask = { key: string } & ({ t: "sync" } | { t: "manual"; id: string; box: number });

type Panel = null | { t: "start" } | { t: "loose" } | { t: "push" } | { t: "hand"; box: number; off?: boolean } | { t: "count" } | { t: "early" } | { t: "box"; box: number } | { t: "gate"; id: string; back?: boolean; pack?: boolean } | { t: "reason"; then?: "resume" } | { t: "delete"; id: string } | { t: "receive" } | { t: "power" } | { t: "samples" } | { t: "trough" } | { t: "kien"; id: string };

type Props = {
  factoryId: string;
  /** Mỗi dây chuyền 1 lò, 1 màn riêng */
  line: DryerLine;
  userId: string;
  userName: string;
  isAdmin: boolean;
  /** Ca đang chọn ở màn quét */
  hubCa: string;
  lang: Lang;
  onLang: (l: Lang) => void;
  /** Đang bị che bởi màn quét / form Lưu tạm */
  hidden: boolean;
  task: DryerTask | null;
  onBack: () => void;
  /** Quét kiện cho ca `ca`; có `box` = bành lô khác vào thùng đó */
  onScan: (p: { ca: string; box?: number; /** Kiện trước cùng ca: lấy sẵn bọc, pallet, chỉ thị */ like?: { boc: string; pallet: string; chiThi?: string; nganId?: string } }) => void;
  onShiftEnded: (p: { ca: string; ngaySx: string }) => void;
};

const SHOW_KIENS = 16;
/** 1 thẻ kiện */
type Row = { k: DryerKien; ids: string[]; banh: number; slices: { box: number; banh: number }[]; red: boolean; state: KienState; del: boolean; exit: number; ex: number };

export function DryerView({ factoryId, line, userId, userName, isAdmin, hubCa, lang, onLang, hidden, task, onBack, onScan, onShiftEnded }: Props) {
  const d = useDryer(factoryId, userId, line, hidden);
  const isLatex = line === LATEX_LINE;
  const t = useMemo(() => dryerText(lang, isLatex), [lang, isLatex]);
  const [panel, setPanel] = useState<Panel>(null);
  const [toast, setToast] = useState<{ text: string; bad?: boolean } | null>(null);
  const { data, session, latex, now, run, sync, start } = d;
  const st = session?.st ?? null;
  const cfg = data?.cfg;
  const close = useCallback(() => setPanel(null), []);
  /** Kiện đã KT thiết bị trong ca này của cùng lô (để mở lại sửa) */
  const gatedKien = (id: string) => {
    const key = session?.kiens.find((k) => k.id === id)?.key;
    const g = session && latestGates(session.gates).find((x) => x.key === key && isLive(x, session.st));
    return g && session.kiens.find((k) => k.key === key && k.kien === g.kien)?.id;
  };

  useEffect(() => {
    if (!toast) return;
    const h = setTimeout(() => setToast(null), toast.bad ? 5000 : 2200);
    return () => clearTimeout(h);
  }, [toast]);

  /** false = bị từ chối; "local" = mất mạng, đã giữ trên máy */
  const act = useCallback(async (op: DryerOp): Promise<false | "sent" | "local"> => {
    const r = await run(op);
    if (!r.ok) {
      setToast({ text: r.error, bad: true });
      setPanel((p) => (p?.t === "reason" ? null : p)); // lần dừng không còn thì tấm lý do cũng vậy
      return false;
    }
    if (!r.sent) setToast({ text: t("savedLocal") });
    return r.sent ? "sent" : "local";
  }, [run, t]);

  // Việc từ trang quét. Chờ có phiên lò rồi mới làm (vừa mở trang, dữ liệu chưa về).
  const doneTask = useRef<string | null>(null);
  const hasSession = !!session;
  useEffect(() => {
    if (!task || doneTask.current === task.key || (task.t !== "sync" && !hasSession)) return;
    doneTask.current = task.key;
    void (async () => {
      if (task.t === "sync") await sync();
      else if (await act({ t: "manual", id: task.id, box: task.box })) setPanel({ t: "box", box: task.box });
    })();
  }, [task, hasSession, sync, act]);

  // Rung 1 lần cho mỗi thùng mới ra lò mà chưa có kiện
  const warn = useMemo(() => (session && cfg ? emptyBoxWarning(session.kiens, session.st, cfg, now) : null), [session, cfg, now]);
  const buzzed = useRef(0);
  const emptyTo = warn?.kind === "out" ? warn.to : 0;
  useEffect(() => {
    if (emptyTo > buzzed.current) navigator.vibrate?.([200, 100, 200]);
    buzzed.current = Math.max(buzzed.current, emptyTo);
  }, [emptyTo]);

  // Có điện lại mà thùng chưa đủ giờ: rung đúng lúc phải bấm tay cho ra
  const byHand = st ? pushByHand(st, now) : null;
  const handBox = useRef<number | null>(null);
  useEffect(() => {
    if (handBox.current != null && byHand == null && st && exitedCount(st, now) >= handBox.current) navigator.vibrate?.([400, 150, 400, 150, 400]);
    handBox.current = byHand;
  }, [byHand, st, now]);

  const list = useMemo(() => {
    if (!session || !cfg) return [];
    const { kiens, st: cur } = session;
    const need = needsGate(kiens, cur);
    const ex = exitedCount(cur, now);
    return allocate(kiens, cur, cfg).map((slices, i) => {
      const k = kiens[i];
      const done = slices.reduce((n, x) => n + x.banh, 0) >= k.banh;
      return {
        k, ids: [k.id], banh: k.banh, slices, red: need[i] && !k.gateAt && !k.sentAt, state: kienState(i, kiens, cur, cfg, now), del: canDeleteKien(i, kiens, cur, cfg, now),
        exit: k.sentExit ?? (done ? exitAt(cur, slices[slices.length - 1].box, now) : NaN), ex,
      };
    }).filter((x) => isLive(x.k, cur) || slicesLive(x.slices, cur.lockTo)).reverse()
      // Ngoại lệ / CSR5: mỗi lần ghi ở 1 thùng là 1 phần riêng ⇒ gộp thành 1 thẻ / kiện, thẻ nằm theo phần mới nhất
      .reduce<Row[]>((xs, x) => {
        const o = x.k.manual ? xs.find((y) => y.k.manual && y.k.key === x.k.key && y.k.kien === x.k.kien && y.k.shiftIdx === x.k.shiftIdx) : undefined;
        if (!o) return [...xs, x];
        o.ids.push(x.k.id);
        o.banh += x.banh;
        for (const c of x.slices) {
          const same = o.slices.find((y) => y.box === c.box);
          if (same) same.banh += c.banh;
          else o.slices.push({ ...c });
        }
        o.slices.sort((a, b) => a.box - b.box);
        if (o.state === "sent") o.state = x.state;
        o.exit = Math.max(o.exit, x.exit);
        o.del = false; // nhiều phần: bớt bành ở từng thùng
        return xs;
      }, []).slice(0, SHOW_KIENS);
  }, [session, cfg, now]);

  if (!data || !cfg) {
    return (
      <div className={s.root} hidden={hidden}><div className={s.wrap}>
        <div className={s.top}><button type="button" className={s.ib} onClick={onBack} aria-label={t("back")}><ChevronLeft size={18} /></button></div>
        <div className={s.off}>{d.error ?? (d.connected ? t("loading") : t("offline"))}</div>
        {(d.error || !d.connected) && <button type="button" className={cx("act", "ghost")} onClick={() => void sync()}>{t("retry")}</button>}
      </div></div>
    );
  }

  const waiting = session ? session.kiens.filter((k) => !k.sentAt && !k.manual).length : 0;
  const openStop = st?.stops.find((x) => x.to == null) ?? null;
  const held = session ? heldKiens(session.kiens, session.st, cfg) : [];
  const gates = session ? pendingGates(session.kiens, session.st) : [];
  const gateNow = session ? gates.find((i) => kienState(i, session.kiens, session.st, cfg, now) === "gate") : undefined;
  /** Lô ngoại lệ / CSR5 đã đầy, chưa nhập cân ép */
  const packs = (session?.packNeed ?? []).flatMap((key) => {
    const k = [...session!.kiens].reverse().find((x) => x.manual && x.key === key);
    return k && !session!.gates.some((g) => g.key === key && g.ep) ? [k] : [];
  });
  const sample = session?.samples?.[0];
  const message = toast ?? (d.error ? { text: d.error, bad: true } : null);

  /** Ca trước đã chốt, ca này chưa nhận lò: mọi thao tác dồn về nút Nhận ca */
  const wait = st?.wait ?? null;
  const access = d.stale ? NO_ACCESS : data.access ?? NO_ACCESS;
  const mayRun = !!st && canOperate(access, st.ca);
  const mayStop = !!st && canStop(access, st);
  const lastCa = st && previousShift(st)?.ca;
  const mayReceive = !!wait && !st?.pend?.off && (access.boss || access.cas.some((c) => c !== lastCa));
  /** Ca trước đã giao lò, chưa nhập kiện cuối + số bành */
  const pend = st?.pend ?? null;
  const mayCount = !!pend && canOperate(access, pend.ca);
  const ex0 = st ? exitedCount(st, now) : 0;
  const lastEarly = st && mayRun && !wait && earlyOut(st, ex0) && editableBox(ex0, session!.kiens, st, cfg, now);
  const openBox = (box: number) => setPanel(mayReceive && !(mayCount && box <= pend!.to) ? { t: "receive" } : { t: "box", box });
  const pb = st ? powerBack(st, now) : null;
  const cancelCa = async () => {
    if (!session) return;
    const error = await d.cancel(session.id);
    setToast(error ? { text: error, bad: true } : { text: t("canceled") });
    if (!error) close();
  };
  // Lò đang tắt: kiện mình vừa Lưu tạm hôm nay quyết định ca sẽ chạy, chưa có thì theo ca ở màn quét
  const today = getFactoryProductionDayISO(new Date(now));
  const loose = data.loose ?? [];
  const saved = session ? undefined : [...loose].reverse().find((x) => x.mine && !x.manual && x.ngaySx === today);
  const startCa = saved?.ca ?? hubCa;
  const others = saved ? loose.filter((x) => x !== saved && !x.manual && x.ca === saved.ca && x.ngaySx === today).length : 0;
  const savedName = saved && `${saved.lo}·${saved.kien}`;
  const viewOnly = (ca: string) => <div className={s.viewOnly}><Eye size={18} /><span>{t("viewOnly", { c: ca })}</span></div>;
  const main = () => {
    if (d.stale) return <button type="button" className={cx("main", "go")} disabled>{t("updating")}</button>;
    if (!session || !st) return !canOperate(access, startCa) ? viewOnly(startCa) : <button type="button" className={cx("main", "go")} onClick={() => setPanel({ t: "start" })}><Play size={20} />{t("runCa", { c: startCa })}</button>;
    if (mayCount && (pend!.off || (wait ? !mayReceive || access.boss : !mayRun))) return <button type="button" className={cx("main", "check")} onClick={() => setPanel({ t: "count" })}><Pencil size={20} />{t("countOf", { c: pend!.ca })}</button>;
    if (pend?.off) return viewOnly(pend.ca);
    if (wait && !mayReceive) return viewOnly(st.ca);
    if (wait) return <button type="button" className={cx("main", "go")} onClick={() => setPanel({ t: "receive" })}><Play size={20} />{t("receive", { c: st.ca })}</button>;
    if (!mayRun) return viewOnly(st.ca);
    if (gateNow != null) {
      const k = session.kiens[gateNow];
      return <button type="button" className={cx("main", "check")} onClick={() => setPanel({ t: "gate", id: k.id })}><Wrench size={20} />{t("check")} {k.lo}·{k.kien}<span className={cx("badge", "num")}>{gates.length}</span></button>;
    }
    if (openStop) return <button type="button" className={cx("main", "go")} onClick={() => (!openStop.reason ? setPanel({ t: "reason", then: "resume" }) : pb ? setPanel({ t: "power" }) : void act({ t: "resume" }))}><Play size={20} />{t("resume")}</button>;
    return <button type="button" className={cx("main", "stop")} onClick={() => { void act({ t: "stop" }); setPanel({ t: "reason" }); }}><Pause size={20} />{t("stop")}</button>;
  };

  return (
    <div className={s.root} hidden={hidden}>
      <div className={s.wrap}>
        <div className={s.top}>
          <button type="button" className={s.ib} onClick={onBack} aria-label={t("back")}><ChevronLeft size={18} /></button>
          {st && <button type="button" className={s.pill} disabled={!(wait ? mayReceive : mayRun && !pend)} onClick={() => setPanel(wait ? { t: "receive" } : { t: "hand", box: ex0 })}>{t("ca")} {st.ca} <ChevronDown size={14} /></button>}
          <span className={cx("pill", "fire", "num")}><Flame size={14} /><span>{data.mode.t1 ?? "—"}°/{data.mode.t2 ?? "—"}° · {minutes(data.mode.dryMs)}′</span></span>
          <span className={s.sp} />
          <span className={cx("clock", "num")}>{hm(now)}</span>
          <button type="button" className={s.ib} onClick={() => onLang(lang === "vi" ? "km" : "vi")}>{lang === "vi" ? "KM" : "VI"}</button>
        </div>
        <div className={cx("lineName", isLatex && "nuoc")}>{t(isLatex ? "lineNuoc" : "lineTap")}</div>
        {st?.startedAt != null && !st.closed.length && <div className={cx("since", "num")}>{t("since", { s: hm(st.startedAt), o: hm(exitAt(st, 1, now)) })}</div>}
        {d.stale && <div className={s.net}>{t("updating")}</div>}
        {(!d.connected || d.pending > 0) && (
          <div className={s.net}>{[!d.connected && t("offline"), d.pending > 0 && t("queued", { n: d.pending })].filter(Boolean).join(" · ")}</div>
        )}

        <Oven session={session} cfg={cfg} mode={data.mode} now={now} clock={d.clock} t={t} onBox={openBox} onAdjust={wait ? (mayReceive ? () => setPanel({ t: "receive" }) : undefined) : mayRun ? () => setPanel({ t: "push" }) : undefined} />
        {st && !openStop && !d.stale && (wait ? mayStop : mayRun) && (
          <div className={s.nowRow}>
            <button type="button" onClick={() => void act({ t: "just_out" }).then((ok) => ok && setToast({ text: t("justOk") }))}>{t("justOut")}</button>
            <button type="button" disabled={!!wait} onClick={() => setPanel({ t: "early" })}>{t("early")}</button>
          </div>
        )}
        {lastEarly && <button type="button" className={cx("undoNow", "num")} onClick={() => void act({ t: "undo_push", box: ex0 })}>{t("undoEarly", { n: boxLabel(st, ex0) })}</button>}
        {pend && st && (
          <div className={s.pendCard}>
            <CircleAlert size={22} />
            <div><b>{t("pendTitle", { c: pend.ca })}</b><span>{t(pend.off ? "pendOff" : "pendSub", { c: pend.ca })}</span></div>
            {mayCount && <button type="button" onClick={() => setPanel({ t: "count" })}>{t("countBtn")}</button>}
          </div>
        )}
        {st && latex && (
          <button type="button" className={cx("muong", !latex.troughs.length && "none")} onClick={() => setPanel({ t: "trough" })}>
            <Waves size={20} />
            <span><small>{t("troughNow")}</small><b className={s.num}>{latex.troughs.length ? `${muongName(latex.troughs.at(-1)!)} · ${hm(latex.troughs.at(-1)!.at)}` : t("troughNone")}</b></span>
            {mayRun && !wait ? <span className={s.mb}><Plus size={16} /> {t("trough")}</span> : <ChevronDown size={14} />}
          </button>
        )}
        {st && sample && (
          <button type="button" className={cx("smp", "num")} onClick={() => setPanel({ t: "samples" })}>
            <FlaskConical size={16} /><span>{t("lastSample")}: {boxLabel(st, sample.box)} · {sample.lo}·{sample.kien} · {t("sampleNo", { n: sample.mau })} · <b>{sampleValues(sample)}</b></span><ChevronDown size={14} />
          </button>
        )}
        {wait && st && !pend?.off && (
          <div className={s.waitCard}>
            <Clock size={20} />
            <div><b>{t("waiting", { c: st.ca })} · <span className={s.num}>{dur(now - wait.from)}</span></b>
              <span className={s.num}>{openStop ? t("waitStop") : t("waitRun", { n: Math.max(0, exitedCount(st, now) - st.lockTo) })}</span></div>
          </div>
        )}
        {st && pb && pb.box > 0 && pb.left <= 0 && <div className={cx("owarn", "on", "amber")} style={{ marginInline: 0 }}><Zap size={15} /> {t("pwNow", { n: boxLabel(st, pb.box) })}</div>}
        {st && byHand != null && <div className={cx("owarn", "on", "num", "amber")} style={{ marginInline: 0 }}><Zap size={15} /> {t("pwHand", { n: boxLabel(st, byHand) })} {dur(exitAt(st, byHand, now) - now)}</div>}
        {warn && st && !wait && !pend && (
          <div className={cx("owarn", "on", "num", warn.kind === "out" ? "red" : "amber")} style={{ marginInline: 0 }}>
            {warn.kind === "out"
              ? t("emptyOut", { n: warn.from === warn.to ? boxLabel(st, warn.to) : `${boxLabel(st, warn.from)}–${boxLabel(st, warn.to)}` })
              : `${t("emptySoon", { n: boxLabel(st, warn.box) })} · ${dur(warn.inMs)}`}
          </div>
        )}

        {st && !wait && held.map((h) => (
          <button key={h.due} type="button" className={s.heldBtn} disabled={d.stale || waiting >= cfg.maxCho} onClick={() => onScan({ ca: st.ca })}>
            <QrIcon size={20} /> <span>{t("held", { k: `${h.lo}·${h.kien}`, n: h.banh })} · {h.boxes.map((b) => boxLabel(st, b)).join(" ")}</span>
          </button>
        ))}
        {packs.map((k) => (
          <div key={k.key} className={s.pendCard}>
            <Package size={22} />
            <div><b>{t("packFull", { k: `${k.lo} (${hangOf(k.key)})` })}</b><span>{t("packAsk")}</span></div>
            {(mayRun || mayCount) && <button type="button" onClick={() => setPanel({ t: "gate", id: k.id, pack: true })}>{t("countBtn")}</button>}
          </div>
        ))}
        {data.loose?.length > 0 && <button type="button" className={s.looseBtn} onClick={() => setPanel({ t: "loose" })}><Inbox size={16} /> <span>{savedName ? t("savedRun", { k: others ? t("more", { k: savedName, n: others }) : savedName }) : t("loose", { n: data.loose.length })}</span> <ChevronDown size={14} /></button>}
        {session && <div className={s.qh}><span><Package size={15} /> {t("kien")}</span><span className={s.num}>{waiting}/{cfg.maxCho}</span></div>}
        {session && !list.length && <div className={s["empty-q"]}><QrIcon /></div>}
        {session && st && list.map(({ k, ids, banh, slices, red, state, del, exit, ex }) => (
          <div key={k.id} className={cx("kien", red && "red", state === "sent" && "sent")}>
            <div className={s.krow}>
              <button type="button" className={s.kcode} title={t("kienInfo")} onClick={() => setPanel({ t: "kien", id: k.id })}>{k.lo}·{k.kien} <Pencil size={13} /></button>
              {k.shiftIdx !== st.shiftIdx && <span className={s.kb}>{t("ca")} {k.ca}</span>}
              <span className={cx("kb", "num")}>{isLatex && k.loaiBanh != null ? `${banh}×${String(k.loaiBanh).replace(".", ",")} kg` : `${banh}b`}</span>
              {k.manual && <span className={cx("bdg", "vio")}>{hangOf(k.key)}</span>}
              {state === "sent" ? <span className={cx("bdg", "ok")} title={t("sent")}>✓</span> : red && <span className={cx("bdg", "red")}>{t("gate")}</span>}
              <span className={cx("kt", "num")}>{hm(exit)}</span>
              {del && canDelete(access, k.id) && <button type="button" className={s.del} aria-label={t("del")} onClick={() => setPanel({ t: "delete", id: k.id })}><Trash2 size={15} /></button>}
            </div>
            {session.info[k.id] && <button type="button" className={s.kinfo} onClick={() => setPanel({ t: "kien", id: k.id })}>{[session.info[k.id].boc, session.info[k.id].pallet].filter(Boolean).join(" · ") || "—"}</button>}
            {ids.map((id) => session.sendErrors[id] && <div key={id} className={s.kerr}><CircleAlert size={14} /> {session.sendErrors[id]}</div>)}
            <div className={s.chips}>
              {slices.map((x) => {
                const grace = x.box === ex && editableBox(x.box, session.kiens, st, cfg, now);
                const fill = boxFill(x.box, session.kiens, st, cfg);
                const bad = !!session.qc[x.box] && qcBad(session.qc[x.box], cfg, fill.loai);
                return (
                  <button key={x.box} type="button" onClick={() => openBox(x.box)}
                    className={cx("chip", "num", fill.kgVi > kgPerTray(cfg, cfg.banhChuan) + 1e-6 && "over", x.box <= ex && !grace && "out", bad && "err", grace && "fresh", st.edited?.includes(x.box) && "edited")}>
                    {chipLabel(st, k, x.box)}:{dec1(x.banh)}b{bad && <CircleAlert size={13} />}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className={s.dock}><div className={s.in}>
        {openStop && (
          <button type="button" className={cx("stopinfo", "num", !openStop.reason && "need")} disabled={!mayStop || !!pend?.off} onClick={() => setPanel({ t: "reason" })}>
            <Pause size={14} /> {hm(openStop.from)} · {dur(now - openStop.from)} · {openStop.reason ? stopText(openStop, t) : t("needReason")}
          </button>
        )}
        {main()}
        {st && wait && !openStop && mayStop && <button type="button" className={cx("scan", "halt")} aria-label={t("stop")} onClick={() => { void act({ t: "stop" }); setPanel({ t: "reason" }); }}><Pause size={24} /></button>}
        {st && !wait && (
          <button type="button" className={cx("scan", warn?.kind === "out" && "pulse")} aria-label="QR" disabled={d.stale || waiting >= cfg.maxCho} onClick={() => onScan({ ca: st.ca })}><QrIcon /></button>
        )}
      </div></div>

      {panel?.t === "start" && !session && (
        <StartSheet data={data} now={now} t={t} onClose={close} ca={startCa} onStart={async (p) => {
          const error = await start(p);
          if (error) setToast({ text: error, bad: true });
          else close();
        }} />
      )}
      {panel?.t === "loose" && data.loose?.length > 0 && <LooseSheet data={data} t={t} online={d.connected} isAdmin={isAdmin} onClose={close} onAct={d.loose} />}
      {session && st && panel?.t === "box" && (
        <BoxSheet key={panel.box} latex={latex} data={data} session={session} now={now} t={t} box={panel.box} online={d.connected} viewOnly={!mayRun || !!wait} onClose={close}
          qcToo={mayCount && panel.box <= pend!.to} onHand={mayRun && !wait && !pend && panel.box > st.lockTo && panel.box <= ex0 + 1 ? () => setPanel({ t: "hand", box: panel.box }) : undefined}
          save={async (op) => !!(await act(op))}
          run={(op) => {
            void act(op);
            if (op.t === "late_stop") setPanel({ t: "reason" });
          }}
          onKien={(id) => setPanel({ t: "kien", id })} nl={d}
          onOther={(main) => { close(); onScan({ ca: st.ca, box: panel.box, like: main ? session.info[main] : undefined }); }} />
      )}
      {session && st?.wait && panel?.t === "receive" && (
        <ReceiveSheet data={data} session={session} now={now} t={t} online={d.connected} onClose={close} onOff={async (box, ca) => {
          if (box > st.lockTo) {
            if (await act({ t: "receive", ca, halt: null, run: false })) setPanel({ t: "hand", box, off: true });
          } else if (await act({ t: "close_wait", keep: true })) setPanel(mayCount ? { t: "count" } : null);
        }} run={(op) => {
          void act(op).then((ok) => ok && op.t === "receive" && setToast({ text: t("received", { c: op.ca }) }));
        }} />
      )}
      {session && panel?.t === "kien" && (
        <KienSheet key={panel.id} factoryId={factoryId} line={line} id={panel.id} lang={lang} t={t} online={d.connected} load={d.loadKien} save={d.saveKien} onClose={close}
          onGate={mayRun && !wait && gatedKien(panel.id) ? () => setPanel({ t: "gate", id: gatedKien(panel.id)!, pack: !!session.kiens.find((k) => k.id === panel.id)?.manual }) : undefined}
          onSaved={() => { close(); setToast({ text: t("kienSaved") }); }} />
      )}
      {session && panel?.t === "power" && <PowerSheet session={session} now={now} t={t} onClose={close} onResume={() => { close(); void act({ t: "resume" }); }} />}
      {session && st && latex && panel?.t === "trough" && (
        <TroughSheet data={data} session={session} latex={latex} now={now} t={t} viewOnly={!mayRun || !!wait} onClose={close}
          run={(op) => void act(op).then((ok) => ok === "sent" && op.t === "trough" && setToast({ text: t("troughSaved", { n: muongName(op.trough) }) }))} />
      )}
      {session && panel?.t === "samples" && <SamplesSheet session={session} t={t} onClose={close} />}
      {session && panel?.t === "push" && <PushSheet data={data} session={session} now={now} t={t} onClose={close} run={(op) => void act(op)} />}
      {session && panel?.t === "gate" && <GateSheet key={panel.id} latex={latex} data={data} session={session} now={now} t={t} kienId={panel.id} by={userName} packOnly={panel.pack} onClose={() => setPanel(panel.back ? { t: "count" } : null)} run={(op) => void act(op)} />}
      {session && panel?.t === "reason" && openStop && (
        <ReasonSheet key={openStop.from} data={data} session={session} now={now} t={t} stop={openStop} onClose={close} onSave={(op) => {
          const resume = panel.then === "resume";
          if (resume && op.reason === "mat_dien") {
            setPanel({ t: "power" });
            return void act(op);
          }
          setPanel(null);
          void act(op).then((ok) => (ok && resume ? act({ t: "resume" }) : undefined));
        }} />
      )}
      {session && panel?.t === "early" && <EarlySheet session={session} now={now} t={t} onClose={close} run={(op) => void act(op)} />}
      {session && st && panel?.t === "hand" && !pend && (
        <HandSheet key={st.shiftIdx} box={panel.box} off={panel.off} online={d.connected} data={data} session={session} now={now} t={t} onClose={close} onCancel={cancelCa}
          onHand={async (op) => { if (await act(op)) close(); }} />
      )}
      {session && st && pend && (panel?.t === "count" || (panel?.t === "gate" && panel.back)) && (
        <CountSheet key={pend.shiftIdx} hidden={panel.t !== "count"} cfg={cfg} session={session} now={now} t={t} online={d.connected} onClose={close}
          onGate={(id) => setPanel({ t: "gate", id, back: true })}
          onScan={(like) => onScan({ ca: pend.ca, ...(like && session.info[like] ? { like: session.info[like] } : {}) })}
          onUndo={wait && !session.kiens.some((k) => k.shiftIdx === st.shiftIdx) ? async () => { if (await act({ t: "undo_handover" })) { close(); setToast({ text: t("undone", { c: pend.ca }) }); } } : undefined}
          onCount={async (op) => {
            const ended = { ca: pend.ca, ngaySx: pend.ngaySx ?? session.ngaySx };
            if (!(await act(op))) return;
            close();
            onShiftEnded(ended);
          }} />
      )}
      {session && panel?.t === "delete" && (
        <Sheet title={t("del")} sub={kienName(session.kiens.find((k) => k.id === panel.id))} onClose={close}>
          <div className={s.warnline}><span>{t("delQ")}</span></div>
          <button type="button" className={cx("act", "red")} onClick={() => { void act({ t: "delete_kien", id: panel.id }); close(); }}><Trash2 size={18} />{t("del")}</button>
        </Sheet>
      )}
      {message && <div className={cx("toast", "on")} role="status" style={message.bad ? { background: "#dc2626" } : undefined} onClick={() => { setToast(null); d.clearError(); }}>{message.text}</div>}
    </div>
  );
}

/** Phần của ca vừa đóng trong thùng chia đôi mang số thùng của ca đó: "A#04" */
function chipLabel(st: DryerState, k: DryerKien, box: number): string {
  const own = st.closed.find((x) => x.shiftIdx === k.shiftIdx);
  return own && k.shiftIdx !== st.pend?.shiftIdx && box > st.base ? `${own.ca}#${String(box - own.base).padStart(2, "0")}` : boxLabel(st, box);
}
/** Kiện ca trước còn dính thùng chia đôi thì vẫn hiện để đối chiếu */
const slicesLive = (slices: { box: number }[], lockTo: number) => slices.some((x) => x.box === lockTo);
const kienName = (k?: { lo: string; kien: string }) => (k ? `${k.lo}·${k.kien}` : "");
