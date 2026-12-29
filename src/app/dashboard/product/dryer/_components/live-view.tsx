"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, Maximize, Pause, SlidersHorizontal, X } from "lucide-react";
import { LATEX_LINE, type DryerLine } from "@/lib/dryer/config";
import { boxLabel, currentDryMs, currentPushMs, exitAt, exitedCount, heldKiens, phase, type DryerConfig, type DryerStop } from "@/lib/dryer/pacing";
import { boxDetail, dayTotals, kienQueue, liveBoxes, lotSegments, type LiveBox, type LivePart, type LiveSession } from "@/lib/dryer/live";
import { sampleChip, samplesByBox, sampleValues, type BoxSample } from "@/lib/dryer/sample-plan";
import { dryerText } from "@/app/dashboard/product/confirm/dryer/i18n";
import { dec, dur, hm, minutes } from "@/app/dashboard/product/confirm/dryer/ui";
import { createScene, placeOf, rubberColor, type Scene, type SceneModel } from "./scene";
import { useDryerLive } from "./use-dryer-live";
import s from "./live.module.css";

const QUEUE_ROWS = 5;
const t = dryerText("vi");
const stopLine = (x: DryerStop) => [t(x.reason ?? "needReason"), x.assetName?.split(" - ")[0], x.note].filter(Boolean).join(" · ");
const stopMin = (x: DryerStop, now: number) => Math.max(1, Math.round(((x.to ?? now) - x.from) / 60_000));
const partText = (p: LivePart) => (p.kind === "drop" ? `bỏ trống ${p.banh}b` : `${p.lo}·${p.kien} ${p.banh}b${p.kind === "held" ? " chờ quét lại" : ""}`);
const kindOf = (b: LiveBox) => (b.parts.length ? b.parts.map(partText) : ["chưa quét kiện"]);

export function DryerLiveView({ factoryId, line, canScan }: { factoryId: string; line: DryerLine; canScan: boolean }) {
  const { data, error, now, clock, reload, stale } = useDryerLive(factoryId, line);
  const [picked, setPicked] = useState<number | null>(null);
  /** Điện thoại: khối chân trang đang mở (máy tính luôn hiện đủ 3 khối) */
  const [tab, setTab] = useState<number | null>(null);
  const pick = useCallback((box: number) => { setPicked(box); setTab(null); }, []);
  const [hover, setHover] = useState<{ box: number; x: number; y: number } | null>(null);

  const session = data?.session ?? null;
  const cfg = data?.cfg;
  const st = session?.st;
  const ex = st ? exitedCount(st, now) : 0;
  const open = st?.stops.find((x) => x.to == null) ?? null;
  const mode: SceneModel["mode"] = !session ? "empty" : open ? "stop" : "run";
  const { t1 = null, t2 = null } = data?.mode ?? {};

  const boxes = useMemo(
    () => new Map(session && cfg ? liveBoxes(session, cfg, ex - 2, ex + cfg.soThung + 3).map((b) => [b.box, b]) : []),
    [session, cfg, ex],
  );
  const samples = useMemo(() => samplesByBox(session?.samples), [session]);
  const lastSample = session?.samples?.[0];
  // Thùng đang xem đã trôi khỏi màn hình thì tự đóng
  const selected = picked != null && boxes.has(picked) ? picked : null;
  const model = useMemo((): SceneModel | null => cfg ? {
    mode, soThung: cfg.soThung, t1, t2, exited: ex, selected, boxes, sampled: new Set(samples.keys()), segments: lotSegments([...boxes.values()]),
    pos: () => (st ? phase(st, clock()) : 0),
  } : null, [cfg, mode, t1, t2, ex, selected, boxes, samples, st, clock]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setPicked(null); setTab(null); } };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);

  const next = ex + 1;
  const wait = st?.wait ?? null;
  const day = data && cfg ? dayTotals(data.day, session, cfg, now) : null;
  const pushMs = st ? currentPushMs(st) : 0;
  const dryMs = st ? currentDryMs(st) : data?.mode.dryMs;
  const left = st ? exitAt(st, next, now) - now : 0;
  const tipBox = hover ? boxes.get(hover.box) : undefined;

  return (
    <div className={`${s.app} font-doc`} data-mode={mode}>
      <header className={s.head}>
        <Link href={`/dashboard/product?dc=${encodeURIComponent(line)}`} className={s.ib} aria-label="Về Thành phẩm" title="Về Thành phẩm"><ChevronLeft size={18} /></Link>
        <span className={s.ca}>{line}{st && ` · Ca ${st.ca}`}</span>
        {data && !session && <span className={`${s.state} ${s.off}`}>Lò chưa chạy</span>}
        {wait && <span className={`${s.state} ${s.wait}`}>Chờ nhận ca {dur(now - wait.from)}</span>}
        {st && !wait && !open && <span className={`${s.state} ${s.on}`}>Đang chạy</span>}
        {st && !open && <span className={s.nextOut}>Ra {boxLabel(st, next)} sau <b>{dur(left)}</b><small>({hm(now + left)})</small></span>}
        {st && open && (
          <span className={s.stopbar}><Pause size={17} /><span>Dừng {dur(now - open.from)} · {[t(open.reason ?? "needReason"), open.assetName, open.note].filter(Boolean).join(" · ")} · kế tiếp {boxLabel(st, next)}</span></span>
        )}
        <span className={s.sp} />
        {data && (stale || error) && <span className={s.stale} title={error ?? undefined}>Số liệu lúc {hm(data.serverNow)}</span>}
        <span className={s.temp}><i>T1</i><b>{t1 ?? "—"}°</b></span>
        <span className={s.temp}><i>T2</i><b>{t2 ?? "—"}°</b></span>
        {dryMs != null && <span className={`${s.temp} ${s.dry}`}><b>{minutes(dryMs)}′{!!pushMs && ` + ${Math.round(pushMs / 1000)}″`}</b> <i>/ thùng</i></span>}
        <span className={s.clock}>{hm(now)}</span>
        {canScan && <Link href={`/dashboard/product/confirm?view=dryer${line === LATEX_LINE ? `&dc=${encodeURIComponent(line)}` : ""}`} className={s.ctl}><SlidersHorizontal size={15} /> Điều khiển</Link>}
        {/* iPhone không cho trang web phóng toàn màn hình. Phóng cả trang (không phải khung này) để khung vẫn xoay ngang được */}
        {document.fullscreenEnabled && (
          <button type="button" className={s.ib} aria-label="Toàn màn hình" title="Toàn màn hình"
            onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined)}><Maximize size={17} /></button>
        )}
      </header>

      <Stage model={model} onHover={setHover} onPick={pick} boxText={(b) => `Thùng ${b.label}, ${kindOf(b).join(", ")}, ${b.box <= ex ? "đã ra lò" : "chưa ra lò"}`} boxes={boxes}>
        {!data && <div className={s.center}>{error ? <><span>{error}</span><button type="button" onClick={() => void reload()}>Tải lại</button></> : "Đang tải lò…"}</div>}
        {hover && tipBox && st && (
          <div className={s.tip} style={{ left: `clamp(150px, ${hover.x}px, calc(100% - 150px))`, top: hover.y }}>
            <b>{tipBox.label}</b> · {kindOf(tipBox).join(", ")} · {tipBox.box <= ex ? "đã ra" : "ra"} <b>{open && tipBox.box > ex ? "—" : hm(boxDetail(session!, cfg!, tipBox, now).ra)}</b>{tipBox.bad && " · lỗi kiểm tra chất lượng"}
          </div>
        )}
        {selected != null && session && cfg && <Side session={session} cfg={cfg} box={boxes.get(selected)!} samples={samples.get(selected) ?? []} now={now} stopped={!!open} onClose={() => setPicked(null)} />}
      </Stage>

      <div className={s.foot} data-tab={tab ?? undefined}>
        <section>
          <h2>Vừa ra và sắp ra{st && lastSample && <span className={s.smp}>Mẫu gần nhất: {boxLabel(st, lastSample.box)} · {lastSample.lo}·{lastSample.kien} · mẫu {lastSample.mau} · <b>{sampleValues(lastSample)}</b> · {hm(lastSample.at)}</span>}</h2>
          {session && cfg && st && (
            <div className={s.five}>
              {[-2, -1, 0, 1, 2].map((d) => (
                <BigBox key={d} box={boxes.get(next + d)} samples={samples.get(next + d)} d={d} place={placeOf(next + d, phase(st, now), cfg.soThung)}
                  time={d < 0 ? `ra ${hm(boxes.has(next + d) ? boxDetail(session, cfg, boxes.get(next + d)!, now).ra : NaN)}` : open ? (d ? "—" : "đang dừng") : d ? hm(exitAt(st, next + d, now)) : dur(left)}
                  onPick={() => pick(next + d)} />
              ))}
            </div>
          )}
        </section>
        <Queue session={session} cfg={cfg} now={now} stopped={!!open} loading={!data} />
        <section>
          <h2>Hôm nay{data && ` · ngày SX ${data.day.ngaySx.slice(8)}/${data.day.ngaySx.slice(5, 7)}`}</h2>
          {day && (
            <>
              <div className={s.nums}>
                <div><b>{dec(day.tan, 1)}</b>tấn</div><div><b>{day.banh}</b>bành</div><div><b>{Math.floor(day.stopMs / 60_000)}′</b>ngưng</div>
              </div>
              <div className={s.stops}>
                {day.stops.slice(-3).map((x) => <div key={x.from} title={stopLine(x)}>{hm(x.from)} ngưng {stopMin(x, now)}′ · {stopLine(x)}</div>)}
                {!day.stops.length && <div className={s.mute}>Chưa ngưng lần nào</div>}
              </div>
            </>
          )}
        </section>
      </div>
      <nav className={s.tabs} aria-label="Số liệu lò">
        <span>{day && <>Hôm nay <b>{dec(day.tan, 1)}</b> tấn · <b>{day.banh}</b> bành</>}</span>
        {["Thùng", "Kiện", "Hôm nay"].map((name, i) => (
          <button key={name} type="button" aria-expanded={tab === i} onClick={() => { setTab(tab === i ? null : i); setPicked(null); }}>{name}</button>
        ))}
      </nav>
    </div>
  );
}

function Stage({ model, boxes, boxText, onHover, onPick, children }: {
  model: SceneModel | null; boxes: Map<number, LiveBox>; boxText: (b: LiveBox) => string; onHover: (h: { box: number; x: number; y: number } | null) => void; onPick: (box: number) => void; children: React.ReactNode;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<Scene | null>(null);
  const latest = useRef(model);
  const ready = !!model;

  useEffect(() => {
    latest.current = model;
    if (model) scene.current?.set(model);
  }, [model]);
  useEffect(() => {
    if (!ready || !stage.current || !svg.current || !canvas.current) return;
    const x = createScene(stage.current, svg.current, canvas.current, latest.current!, { onHover, onPick });
    scene.current = x;
    return () => {
      x.dispose();
      scene.current = null;
    };
  }, [ready, onHover, onPick]);

  // Bàn phím: Tab vào hình lò 1 lần, ← → chuyển thùng, Esc đóng (nghe ở window)
  const keys = [...boxes.keys()];
  const [min, max] = [Math.min(...keys), Math.max(...keys)];
  const cur = model?.selected ?? null;
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const first = Math.min(max, (model?.exited ?? 0) + 1);
    if (!keys.length || (!step && e.key !== "Enter")) return;
    e.preventDefault();
    onPick(cur == null ? first : Math.max(min, Math.min(max, cur + (step ?? 0))));
  };

  return (
    <div ref={stage} className={s.stage}>
      <svg ref={svg} className={s.svg} onKeyDown={onKeyDown} {...(keys.length
        ? { tabIndex: 0, role: "slider", "aria-label": "Chọn thùng trong lò sấy", "aria-valuemin": min, "aria-valuemax": max, "aria-valuenow": cur ?? min, "aria-valuetext": cur == null ? "Chưa chọn thùng" : boxText(boxes.get(cur)!) }
        : { role: "img", "aria-label": "Lò sấy, thùng chạy từ phải sang trái" })} />
      <canvas ref={canvas} />
      {children}
    </div>
  );
}

/** Thẻ thùng phóng to. `d` = cách thùng sắp ra mấy thùng (âm = đã ra). */
function BigBox({ box, samples, d, place, time, onPick }: { box?: LiveBox; samples?: BoxSample[]; d: number; place: number; time: string; onPick: () => void }) {
  const lines = !box ? [] : !box.parts.length ? [{ text: "chưa quét kiện", warn: true }]
    : box.parts.map((p) => (p.kind === "held" ? { text: `⟳ ${p.lo}·${p.kien} ${p.banh}b`, warn: true } : { text: partText(p), warn: false }));
  return (
    <button type="button" className={`${s.big} ${d === 0 ? s.now : d < 0 ? s.gone : ""}`} disabled={!box} onClick={onPick}>
      <div className={s.n}>{box?.label ?? "—"}</div>
      <div className={s.g}>{box ? time : ""}</div>
      {samples && <span className={s.pm} title="Po / Mo mẫu nóng">{sampleChip(samples)}</span>}
      <svg viewBox="0 0 100 44" preserveAspectRatio="none" aria-hidden="true">
        <path d="M8 2V37q0 5 6 5H86q6 0 6-5V2" fill="#0b1220" stroke={d === 0 ? "#4ade80" : box?.gate ? "#ef4444" : box?.bad ? "#a78bfa" : "#94a3b8"} strokeWidth="3" vectorEffect="non-scaling-stroke" />
        {box && <rect x="11" y="13" width="78" height="27" fill={rubberColor(place)} />}
        <path d="M50 4V42" stroke="#94a3b8" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      {[0, 1].map((i) => (
        <div key={i} className={`${s.l} ${lines[i]?.warn ? s.warn : ""}`}>{i === 1 && lines.length > 2 ? `+${lines.length - 1} kiện khác` : lines[i]?.text}</div>
      ))}
    </button>
  );
}

function Queue({ session, cfg, now, stopped, loading }: { session: LiveSession | null; cfg?: DryerConfig; now: number; stopped: boolean; loading: boolean }) {
  if (!session || !cfg) return <section><h2>Kiện ở lò</h2>{!loading && <div className={`${s.r} ${s.mute}`}>Chưa có kiện. Bật lò ở màn điện thoại.</div>}</section>;
  const rows = kienQueue(session, cfg, now);
  const held = heldKiens(session.kiens, session.st, cfg);
  const gates = rows.filter((x) => x.red).length;
  const room = Math.max(1, QUEUE_ROWS - held.length);
  const shown = rows.length > room ? room - 1 : room;
  return (
    <section>
      <h2>Kiện ở lò{gates > 0 && ` · ${gates} lô chờ KT thiết bị`}</h2>
      <div className={s.rows}>
        {held.map((h) => <div key={h.due} className={`${s.r} ${s.held}`}><b>{h.lo}·{h.kien}</b> còn {h.banh} bành, chờ quét lại tem</div>)}
        {rows.slice(0, shown).map((x) => (
          <div key={x.id} className={s.r}>
            <b>{x.name}</b><span className={s.bar}><i style={{ width: `${Math.min(1, x.done) * 100}%` }} /></span>
            {x.red && <span className={s.kt}>chờ KT</span>}<span className={s.e}>{stopped && x.exit > now ? "—" : hm(x.exit)}</span>
          </div>
        ))}
        {rows.length > shown && <div className={`${s.r} ${s.mute}`}>+{rows.length - shown} kiện nữa</div>}
        {!rows.length && !held.length && <div className={`${s.r} ${s.mute}`}>Chưa quét kiện nào.</div>}
      </div>
    </section>
  );
}

function Side({ session, cfg, box, samples, now, stopped, onClose }: { session: LiveSession; cfg: DryerConfig; box: LiveBox; samples: BoxSample[]; now: number; stopped: boolean; onClose: () => void }) {
  const d = boxDetail(session, cfg, box, now);
  const { qc } = d;
  return (
    <aside className={s.side} aria-label={`Chi tiết thùng ${box.label}`}>
      <div className={s.sideHead}><span>Thùng {box.label}</span><button type="button" className={s.x} aria-label="Đóng" onClick={onClose}><X size={18} /></button></div>
      <div>{qc ? "Đã ra lò" : "Đang trong lò"}{box.gate && <> · <b className={s.no}>chờ KT thiết bị</b></>}</div>

      <div className={s.sec}>Kiện trong thùng · {box.cap} bành</div>
      <dl>
        {box.parts.map((p, i) => (
          <Row key={i} k={p.kind === "drop" ? "Bỏ trống" : `${p.lo}·${p.kien}${p.kind === "held" ? " (chờ quét lại)" : ""}`}>{p.banh} bành</Row>
        ))}
        {!box.parts.length && <Row k="Chưa quét kiện">{null}</Row>}
        <Row k="KL/vỉ">{dec(d.kgVi)} kg</Row>
      </dl>

      <div className={s.sec}>Thời gian</div>
      <dl>
        <Row k="Vào lò">{hm(d.vao)}</Row>
        <Row k="Ra lò">{stopped && !qc ? "—" : hm(d.ra)}</Row>
        <Row k="Ca phả">Ca {d.caPha}</Row>
        {d.buGiay !== 0 && <Row k="Bù giờ">{d.buGiay > 0 ? "+" : "−"}{Math.abs(d.buGiay)}″</Row>}
        {d.stops.map((x) => <Row key={x.from} k={`Ngưng ${hm(x.from)}`}>{stopMin(x, now)}′ · {stopLine(x)}</Row>)}
      </dl>

      {samples.length > 0 && (
        <>
          <div className={s.sec}>Mẫu nóng</div>
          <dl>
            {samples.map((x) => (
              <Row key={x.id} k={[`${x.lo}·${x.kien} mẫu ${x.mau}`, hm(x.at), x.duKien && "thùng dự kiến", x.ghi && `người đo ghi #${x.ghi}`].filter(Boolean).join(" · ")}>{sampleValues(x)}</Row>
            ))}
          </dl>
        </>
      )}

      {qc && (
        <>
          <div className={s.sec}>Kiểm tra chất lượng</div>
          <dl>
            <Row k="Cắt kiểm tra" bad={!!qc.cutBad} ok={!qc.cutBad}>{qc.cutBad ? `${qc.cutBad} bành lỗi` : "Đạt"}</Row>
            <Row k={qc.kgAuto ? "Cân lại (điền sẵn)" : "Cân lại"} bad={qc.kgBad}>{dec(qc.kg)} kg</Row>
            <Row k="Dò kim loại" bad={!!qc.metal.length} ok={!qc.metal.length}>{qc.metal.length ? `${qc.metal.join(", ")} · ${qc.metalN} bành` : "Đạt"}</Row>
          </dl>
        </>
      )}
      {d.gates.map(({ lo, gate }) => {
        const metal = gate && [!gate.fe && "Fe", !gate.nonfe && "Non-Fe", !gate.sus && "SUS"].filter(Boolean).join(", ");
        return (
          <div key={lo}>
            <div className={s.sec}>KT thiết bị lô {lo}</div>
            <dl>
              {gate ? (
                <>
                  <Row k={`${hm(gate.at)} · ${gate.by}`} ok={!metal} bad={!!metal}>{metal ? `Máy dò sai ${metal}` : "Máy dò đạt"}</Row>
                  <Row k="T1 · T2">{gate.t1}° · {gate.t2}°</Row>
                  {gate.mc3 == null ? <Row k="MC2 · MC5">{gate.mc2} · {gate.mc5}</Row> : <Row k="MC3">{dec(gate.mc3, 1)} mm</Row>}
                </>
              ) : <Row k="Chưa kiểm">{null}</Row>}
            </dl>
          </div>
        );
      })}
    </aside>
  );
}
const Row = ({ k, ok, bad, children }: { k: string; ok?: boolean; bad?: boolean; children: React.ReactNode }) => (
  <><dt>{k}</dt><dd className={bad ? s.no : ok ? s.ok : undefined}>{children}</dd></>
);
