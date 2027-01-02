"use client";

import { useEffect, useMemo, useRef } from "react";
import {
  boxFill, boxLabel, currentPitch, currentPushMs, defaultCap, defaultQc, dueKien, exitAt, exitedCount, isStopped, kgPerTray, kiensInBox, needsGate, phase, qcBad, stepPhase, allocate,
  type DryerConfig,
} from "@/lib/dryer/pacing";
import { sampleChip, samplesByBox } from "@/lib/dryer/sample-plan";
import { Link2, Pause } from "lucide-react";
import type { DryerData } from "@/app/dashboard/product/confirm/dryer-actions";
import type { DryerText } from "@/app/dashboard/product/confirm/dryer/i18n";
import { cx, dec1, dur, hm } from "@/app/dashboard/product/confirm/dryer/ui";
import s from "./dryer.module.css";

const PITCH = 96;
/** Ngoài lò luôn thấy 2 thùng: thùng vừa ra để nguội, thùng trước đó đang ép bành; cửa lò đứng yên, hàng thùng chạy qua cửa */
const LEFT = 8 + PITCH;
const DOOR = LEFT + PITCH - 4;
const WHEEL = 20;
/** Buông tay bao lâu thì khung nhìn tự về thùng đang ra */
const RETURN_MS = 4000;

type Props = {
  session: DryerData["session"];
  cfg: DryerConfig;
  mode: DryerData["mode"];
  now: number;
  clock: () => number;
  t: DryerText;
  onBox: (box: number) => void;
  /** Không có = chỉ xem */
  onAdjust?: () => void;
};

/** Hình lò: sấy thì thùng đứng yên, xích quay thì cả hàng chạy dần qua cửa lò; kéo tay để xem trước, chạm để mở thùng. */
export function Oven({ session, cfg, mode, now, clock, t, onBox, onAdjust }: Props) {
  const st = session?.st ?? null;
  const viewRef = useRef<HTMLDivElement>(null);
  const peekRef = useRef<HTMLSpanElement>(null);
  const live = useRef({ st, clock });
  const drag = useRef<{ x: number; off: number; moved: boolean } | null>(null);
  const off = useRef(0);
  const doorRef = useRef<HTMLElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  /** Vị trí đang vẽ; lệch với vị trí thật (vừa bấm cho ra) thì chạy dần tới, không nhảy */
  const shown = useRef<number | null>(null);
  const touched = useRef(0);
  useEffect(() => { live.current = { st, clock }; }, [st, clock]);

  const ex = st ? exitedCount(st, now) : 0;
  const stopped = !!st && isStopped(st);
  const pos = st ? phase(st, now) : 0;
  /** Thùng đầu tiên cần vẽ. Lò trống đầu mùa: vị trí âm ⇒ vẽ cả các thùng trống đang bị đẩy ra */
  const from = pos < 0 ? Math.floor(pos) : Math.max(1, ex - 2);

  const cars = useMemo(() => {
    const kiens = session?.kiens ?? [];
    const cur = session?.st;
    const byId = new Map(kiens.map((k) => [k.id, k]));
    const red = new Set<number>();
    const samples = samplesByBox(session?.samples);
    if (cur) {
      const need = needsGate(kiens, cur);
      allocate(kiens, cur, cfg).forEach((sl, i) => { if (need[i] && !kiens[i].gateAt && !kiens[i].sentAt && sl.length) red.add(sl[sl.length - 1].box); });
    }
    return Array.from({ length: cfg.soThung + 4 }, (_, n) => from + n).map((box) => {
      if (box < 1) return { box, label: "—", name: "", pm: "", cls: cx("car", "void") };
      const fill = cur ? boxFill(box, kiens, cur, cfg) : null;
      const inBox = cur ? kiensInBox(box, kiens, cur, cfg) : [];
      const last = inBox.flatMap((p) => (p.id ? [byId.get(p.id)!] : [])).pop();
      const due = inBox.find((p) => p.due)?.due;
      const wait = due ? dueKien(due) : null;
      /** Kiện ca trước chưa nhập số bành */
      const pend = !!last && !!cur?.pend && last.shiftIdx === cur.pend.shiftIdx && !last.sentAt;
      return {
        box,
        label: cur ? boxLabel(cur, box) : `#${String(box).padStart(2, "0")}`,
        pm: samples.has(box) ? sampleChip(samples.get(box)!) : "",
        name: wait ? `⟳ ${wait.lo}${wait.kien}` : last ? `${pend ? "⏳" : ""}${last.lo}${last.kien}` : "",
        cls: cx("car", fill && fill.kgVi > kgPerTray(cfg, cfg.banhChuan) + 1e-6 && "over", red.has(box) && "red",
          qcBad(session?.qc[box] ?? defaultQc(box, cfg, fill?.loai), cfg, fill?.loai) && "err", !last && "nok", wait && "held", cur?.edited?.includes(box) && "edited"),
      };
    });
  }, [session, cfg, from]);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const el = viewRef.current;
      const w = el?.clientWidth ?? 0;
      if (!el || !w) return; // đang ẩn
      const { st: cur, clock: at } = live.current;
      const t1 = at();
      const aim = cur ? stepPhase(cur, t1) : 0;
      const tick = performance.now();
      const step = Math.min(200, tick - last) / 1800; // 1 thùng chạy qua cửa mất 1,8 giây
      last = tick;
      const was = shown.current;
      const p = was == null || Math.abs(aim - was) > 1.5 ? aim : was + Math.max(-step, Math.min(step, aim - was));
      shown.current = p;
      if (!drag.current && off.current !== 0 && performance.now() - touched.current > RETURN_MS) {
        off.current = Math.abs(off.current) < 1 ? 0 : off.current * 0.85;
      }
      const first = Math.max(0, Math.floor(p + 0.02)) + 1;
      if (doorRef.current) doorRef.current.style.transform = `translateX(${DOOR + off.current}px)`;
      if (railRef.current) railRef.current.style.backgroundPositionX = `${(off.current - p * PITCH) % 24}px`;
      for (const car of el.querySelectorAll<HTMLElement>("[data-box]")) {
        const box = Number(car.dataset.box);
        const x = LEFT + (box - p) * PITCH + off.current;
        car.style.transform = `translateX(${x}px)`;
        car.style.visibility = x < -PITCH || x > w + PITCH ? "hidden" : "visible";
        car.classList.toggle(s.gone, !!cur && box > 0 && box < first);
        car.classList.toggle(s.first, !!cur && box === first);
        car.classList.toggle(s.press, !!cur && box > 0 && box === first - 2);
        car.classList.toggle(s.fresh, !!cur && box < first && box === first - 1);
        for (const wheel of car.querySelectorAll<HTMLElement>("[data-wheel]")) wheel.style.transform = `rotate(${(x / (Math.PI * WHEEL)) * 360}deg)`;
      }
      const pk = peekRef.current;
      if (pk) {
        const on = off.current < -PITCH / 2;
        pk.classList.toggle(s.on, on);
        if (on) {
          const box = Math.round(p - off.current / PITCH);
          pk.textContent = `👁 ${box < 1 ? "—" : cur ? boxLabel(cur, box) : `#${box}`}`;
        }
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  const next = ex + 1;
  const left = st ? exitAt(st, next, now) - now : 0;
  const pitch = st ? currentPitch(st) : 1;

  return (
    <section className={cx("oven", stopped && "stopped")}>
      <div className={s.ohead}>
        <span className={s.nx}>{t("out")} {st ? boxLabel(st, next) : "#01"}</span>
        <span className={cx("cd", "num")}>{!st ? "" : stopped ? <Pause size={15} /> : left <= currentPushMs(st) ? `${t("pushing")} ${dur(left)}` : `${dur(left)} · ${hm(now + left)}`}</span>
        {st && !stopped && onAdjust && <button type="button" className={s.adjBtn} aria-label={t("push")} title={t("push")} onClick={onAdjust}><Link2 size={14} /> {Math.round(currentPushMs(st) / 1000)}″</button>}
        <div className={s.prog}><i style={{ width: !st ? 0 : `${Math.max(0, Math.min(100, pos >= 0 ? (pos - ex) * 100 : 100 - (left / (pitch * cfg.soThung)) * 100))}%` }} /></div>
      </div>
      <div className={s.flow}><b>T2 {mode.t2 ?? "—"}°</b><span className={s.arw}>←</span>{st && <span className={cx("capd", "num")}>{t("capDefault", { n: dec1(defaultCap(st, cfg, next, boxFill(next, session!.kiens, st, cfg).loai)) })}</span>}<span className={s.arw}>←</span><b>T1 {mode.t1 ?? "—"}°</b></div>
      <div
        ref={viewRef} className={s.view}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, off: off.current, moved: false };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          if (Math.abs(dx) > 6) d.moved = true;
          off.current = Math.max(-(cfg.soThung - 3) * PITCH, Math.min(0, d.off + dx));
          touched.current = performance.now();
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          touched.current = performance.now();
          if (!d || d.moved) return;
          const car = document.elementsFromPoint(e.clientX, e.clientY).map((n) => n.closest<HTMLElement>("[data-box]")).find(Boolean);
          if (car && st && Number(car.dataset.box) > 0) onBox(Number(car.dataset.box));
        }}
        onPointerCancel={() => { drag.current = null; }}
      >
        <div ref={railRef} className={s.rail} /><div className={cx("haze", "top")} /><div className={cx("haze", "bot")} />
        <span ref={peekRef} className={cx("peek", "num")} />
        {st && <i ref={doorRef} className={s.door}><b>{t("outSide")}</b><b>{t("inSide")}</b></i>}
        {cars.map((c) => (
          <div key={c.box} data-box={c.box} className={c.cls}>
            <span className={cx("tag", "num")}><s>✓ </s>{c.label}<u>{t("cooling")}</u><u>{t("pressing")}</u></span>
            <div className={s.bin}>
              <div className={s.cell}><i className={s.lx} /></div><div className={s.cell}><i className={s.lx} /></div>
              {c.name && <em>{c.name}</em>}
              {c.pm && <b className={cx("pm", "num")}>{c.pm}</b>}
            </div>
            <div className={s.axle}><i data-wheel /><i data-wheel /></div>
          </div>
        ))}
      </div>
    </section>
  );
}
