"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DryerOp } from "@/lib/dryer/ops";
import {
  allocate, boxLabel, canDeleteKien, capOf, editableBox, emptyBoxWarning, exitAt, exitedCount, heldKiens, kienState, needsGate, pendingGates,
  qcBad, type DryerKien, type DryerState,
} from "@/lib/dryer/pacing";
import type { Lang } from "@/app/dashboard/product/confirm/i18n";
import { dryerText } from "@/app/dashboard/product/confirm/dryer/i18n";
import { Oven } from "@/app/dashboard/product/confirm/dryer/oven";
import { AdjustSheet, BoxSheet, EndShiftSheet, GateSheet, LooseSheet, ReasonSheet, StartSheet } from "@/app/dashboard/product/confirm/dryer/sheets";
import { cx, dur, hm, minutes, QrIcon, Sheet, stopText } from "@/app/dashboard/product/confirm/dryer/ui";
import { useDryer } from "@/app/dashboard/product/confirm/dryer/use-dryer";
import s from "./dryer.module.css";

/** Việc trang quét giao cho màn lò khi quay lại (mỗi `key` chỉ làm 1 lần) */
export type DryerTask = { key: string } & ({ t: "sync" } | { t: "manual"; id: string; box: number });

type Panel = null | { t: "start" } | { t: "loose" } | { t: "adjust" } | { t: "end" } | { t: "box"; box: number } | { t: "gate"; id: string; back?: boolean } | { t: "reason"; then?: "resume" } | { t: "delete"; id: string };

type Props = {
  factoryId: string;
  userId: string;
  userName: string;
  isAdmin: boolean;
  defaultCa: string;
  lang: Lang;
  onLang: (l: Lang) => void;
  /** Đang bị che bởi màn quét / form Lưu tạm */
  hidden: boolean;
  task: DryerTask | null;
  onBack: () => void;
  /** Quét kiện cho ca `ca`; có `box` = bành lô khác vào thùng đó */
  onScan: (p: { ca: string; box?: number }) => void;
  onShiftEnded: (p: { ca: string; ngaySx: string }) => void;
};

const SHOW_KIENS = 16;

export function DryerView({ factoryId, userId, userName, isAdmin, defaultCa, lang, onLang, hidden, task, onBack, onScan, onShiftEnded }: Props) {
  const d = useDryer(factoryId, userId, hidden);
  const t = useMemo(() => dryerText(lang), [lang]);
  const [panel, setPanel] = useState<Panel>(null);
  const [toast, setToast] = useState<{ text: string; bad?: boolean } | null>(null);
  const { data, session, now, run, sync, start } = d;
  const st = session?.st ?? null;
  const cfg = data?.cfg;
  const close = useCallback(() => setPanel(null), []);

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

  const list = useMemo(() => {
    if (!session || !cfg) return [];
    const { kiens, st: cur } = session;
    const need = needsGate(kiens, cur);
    const ex = exitedCount(cur, now);
    return allocate(kiens, cur, cfg).map((slices, i) => {
      const k = kiens[i];
      const done = slices.reduce((n, x) => n + x.banh, 0) >= k.banh;
      return {
        k, slices, red: need[i] && !k.gateAt && !k.sentAt, state: kienState(i, kiens, cur, cfg, now), del: canDeleteKien(i, kiens, cur, cfg, now),
        exit: k.sentExit ?? (done ? exitAt(cur, slices[slices.length - 1].box, now) : NaN), ex,
      };
    }).filter((x) => x.k.shiftIdx === cur.shiftIdx || slicesLive(x.slices, cur.lockTo)).reverse().slice(0, SHOW_KIENS);
  }, [session, cfg, now]);

  if (!data || !cfg) {
    return (
      <div className={s.root} hidden={hidden}><div className={s.wrap}>
        <div className={s.top}><button type="button" className={s.ib} onClick={onBack} aria-label={t("back")}>‹</button></div>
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
  const message = toast ?? (d.error ? { text: d.error, bad: true } : null);

  const main = () => {
    if (!session || !st) return <button type="button" className={cx("main", "go")} onClick={() => setPanel({ t: "start" })}>{t("run")}</button>;
    if (gateNow != null) {
      const k = session.kiens[gateNow];
      return <button type="button" className={cx("main", "check")} onClick={() => setPanel({ t: "gate", id: k.id })}>{t("check")} {k.lo}·{k.kien}<span className={cx("badge", "num")}>{gates.length}</span></button>;
    }
    if (openStop) return <button type="button" className={cx("main", "go")} onClick={() => (openStop.reason ? void act({ t: "resume" }) : setPanel({ t: "reason", then: "resume" }))}>{t("resume")}</button>;
    return <button type="button" className={cx("main", "stop")} onClick={() => { void act({ t: "stop" }); setPanel({ t: "reason" }); }}>{t("stop")}</button>;
  };

  return (
    <div className={s.root} hidden={hidden}>
      <div className={s.wrap}>
        <div className={s.top}>
          <button type="button" className={s.ib} onClick={onBack} aria-label={t("back")}>‹</button>
          {st && <button type="button" className={s.pill} onClick={() => setPanel({ t: "end" })}>{t("ca")} {st.ca} ▾</button>}
          <span className={cx("pill", "fire", "num")}>🔥 {data.mode.t1 ?? "—"}°/{data.mode.t2 ?? "—"}° · {minutes(data.mode.dryMs)}′</span>
          <span className={s.sp} />
          <span className={cx("clock", "num")}>{hm(now)}</span>
          <button type="button" className={s.ib} onClick={() => onLang(lang === "vi" ? "km" : "vi")}>{lang === "vi" ? "KM" : "VI"}</button>
        </div>
        {(!d.connected || d.pending > 0) && (
          <div className={s.net}>{[!d.connected && `⚠ ${t("offline")}`, d.pending > 0 && t("queued", { n: d.pending })].filter(Boolean).join(" · ")}</div>
        )}

        <Oven session={session} cfg={cfg} mode={data.mode} now={now} clock={d.clock} t={t} onBox={(box) => setPanel({ t: "box", box })} onAdjust={() => setPanel({ t: "adjust" })} />
        {warn && st && (
          <div className={cx("owarn", "on", "num", warn.kind === "out" ? "red" : "amber")} style={{ marginInline: 0 }}>
            {warn.kind === "out"
              ? t("emptyOut", { n: warn.from === warn.to ? boxLabel(st, warn.to) : `${boxLabel(st, warn.from)}–${boxLabel(st, warn.to)}` })
              : `${t("emptySoon", { n: boxLabel(st, warn.box) })} · ${dur(warn.inMs)}`}
          </div>
        )}

        {st && held.map((h) => (
          <button key={h.due} type="button" className={s.heldBtn} disabled={waiting >= cfg.maxCho} onClick={() => onScan({ ca: st.ca })}>
            <QrIcon size={20} /> <span>{t("held", { k: `${h.lo}·${h.kien}`, n: h.banh })} · {h.boxes.map((b) => boxLabel(st, b)).join(" ")}</span>
          </button>
        ))}
        {data.loose?.length > 0 && <button type="button" className={s.looseBtn} onClick={() => setPanel({ t: "loose" })}>📋 {t("loose", { n: data.loose.length })} ▾</button>}
        {session && <div className={s.qh}><span>📦</span><span className={s.num}>{waiting}/{cfg.maxCho}</span></div>}
        {session && !list.length && <div className={s["empty-q"]}><QrIcon /></div>}
        {session && st && list.map(({ k, slices, red, state, del, exit, ex }) => (
          <div key={k.id} className={cx("kien", red && "red", state === "sent" && "sent")}>
            <div className={s.krow}>
              <span className={s.kcode}>{k.lo}·{k.kien}</span>
              {k.shiftIdx !== st.shiftIdx && <span className={s.kb}>{t("ca")} {k.ca}</span>}
              <span className={cx("kb", "num")}>{k.banh}b</span>
              {k.manual && <span className={cx("bdg", "vio")}>{session.csr[k.id] ?? t("other")}</span>}
              {state === "sent" ? <span className={cx("bdg", "ok")} title={t("sent")}>✓</span> : red && <span className={cx("bdg", "red")}>{t("gate")}</span>}
              <span className={cx("kt", "num")}>{hm(exit)}</span>
              {del && <button type="button" className={s.del} aria-label={t("del")} onClick={() => setPanel({ t: "delete", id: k.id })}>🗑</button>}
            </div>
            {session.sendErrors[k.id] && <div className={s.kerr}>⚠ {session.sendErrors[k.id]}</div>}
            <div className={s.chips}>
              {slices.map((x) => {
                const grace = x.box === ex && editableBox(x.box, session.kiens, st, cfg, now);
                const bad = !!session.qc[x.box] && qcBad(session.qc[x.box], cfg);
                return (
                  <button key={x.box} type="button" onClick={() => setPanel({ t: "box", box: x.box })}
                    className={cx("chip", "num", capOf(st, cfg, x.box) > cfg.banhChuan && "over", x.box <= ex && !grace && "out", bad && "err", grace && "fresh")}>
                    {chipLabel(st, k, x.box)}:{x.banh}b{bad ? " ⚠" : ""}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className={s.dock}><div className={s.in}>
        {openStop && (
          <button type="button" className={cx("stopinfo", "num", !openStop.reason && "need")} onClick={() => setPanel({ t: "reason" })}>
            ⏸ {hm(openStop.from)} · {dur(now - openStop.from)} · {openStop.reason ? stopText(openStop, t) : t("needReason")}
          </button>
        )}
        {main()}
        {st && (
          <button type="button" className={cx("scan", warn?.kind === "out" && "pulse")} aria-label="QR" disabled={waiting >= cfg.maxCho} onClick={() => onScan({ ca: st.ca })}><QrIcon /></button>
        )}
      </div></div>

      {panel?.t === "start" && !session && (
        <StartSheet data={data} now={now} t={t} onClose={close} defaultCa={defaultCa} onStart={async (p) => {
          const error = await start(p);
          if (error) setToast({ text: error, bad: true });
          else close();
        }} />
      )}
      {panel?.t === "loose" && data.loose?.length > 0 && <LooseSheet data={data} t={t} online={d.connected} isAdmin={isAdmin} onClose={close} onAct={d.loose} />}
      {session && st && panel?.t === "box" && (
        <BoxSheet key={panel.box} data={data} session={session} now={now} t={t} box={panel.box} online={d.connected} onClose={close}
          run={(op) => {
            void act(op);
            if (op.t === "late_stop") setPanel({ t: "reason" });
          }}
          onOther={() => { close(); onScan({ ca: st.ca, box: panel.box }); }} />
      )}
      {session && panel?.t === "adjust" && <AdjustSheet data={data} session={session} now={now} t={t} onClose={close} run={(op) => void act(op)} />}
      {session && panel?.t === "gate" && <GateSheet key={panel.id} data={data} session={session} now={now} t={t} kienId={panel.id} by={userName} onClose={() => setPanel(panel.back ? { t: "end" } : null)} run={(op) => void act(op)} />}
      {session && panel?.t === "reason" && openStop && (
        <ReasonSheet key={openStop.from} data={data} session={session} now={now} t={t} stop={openStop} onClose={close} onSave={(op) => {
          const resume = panel.then === "resume" && op.reason !== "doi_ca";
          setPanel(op.reason === "doi_ca" ? { t: "end" } : null);
          void act(op).then((ok) => (ok && resume ? act({ t: "resume" }) : undefined));
        }} />
      )}
      {session && st && (panel?.t === "end" || (panel?.t === "gate" && panel.back)) && (
        <EndShiftSheet key={st.shiftIdx} hidden={panel.t !== "end"} onGate={(id) => setPanel({ t: "gate", id, back: true })} online={d.connected} data={data} session={session} now={now} t={t} onClose={close} onCancel={async () => {
          const error = await d.cancel(session.id);
          setToast(error ? { text: error, bad: true } : { text: t("canceled") });
          if (!error) close();
        }} onEnd={async (op) => {
          const ended = { ca: st.ca, ngaySx: session.ngaySx };
          if (!(await act(op))) return;
          close();
          onShiftEnded(ended);
        }} />
      )}
      {session && panel?.t === "delete" && (
        <Sheet title={`🗑 ${kienName(session.kiens.find((k) => k.id === panel.id))}`} onClose={close}>
          <div className={s.warnline}><span>{t("delQ")}</span></div>
          <button type="button" className={cx("act", "red")} onClick={() => { void act({ t: "delete_kien", id: panel.id }); close(); }}>🗑 {t("del")}</button>
        </Sheet>
      )}
      {message && <div className={cx("toast", "on")} role="status" style={message.bad ? { background: "#dc2626" } : undefined} onClick={() => { setToast(null); d.clearError(); }}>{message.text}</div>}
    </div>
  );
}

/** Phần của ca vừa đóng trong thùng chia đôi mang số thùng của ca đó: "A#04" */
function chipLabel(st: DryerState, k: DryerKien, box: number): string {
  const own = st.closed.find((x) => x.shiftIdx === k.shiftIdx);
  return own && box > st.base ? `${own.ca}#${String(box - own.base).padStart(2, "0")}` : boxLabel(st, box);
}
/** Kiện ca trước còn dính thùng chia đôi thì vẫn hiện để đối chiếu */
const slicesLive = (slices: { box: number }[], lockTo: number) => slices.some((x) => x.box === lockTo);
const kienName = (k?: { lo: string; kien: string }) => (k ? `${k.lo}·${k.kien}` : "");
