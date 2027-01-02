"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getFreshAuthSession } from "@/lib/auth";
import { applyOp, type DryerOp } from "@/lib/dryer/ops";
import { kienState } from "@/lib/dryer/pacing";
import { nextTrough } from "@/lib/dryer/trough";
import { DRYER_LINE, type DryerLine } from "@/lib/dryer/config";
import { loadOps, loadSnap, putOp, removeOp, saveSnap, type PendingOp } from "@/lib/dryer/queue-store";
import { scanApi } from "@/app/dashboard/product/confirm/scan-api";
import type { DryerData, DryerResult, StartDryerInput, saveDryerKien as SaveDryerKien } from "@/app/dashboard/product/confirm/dryer-actions";

/** Giao ca, nhập số, chốt ca cần mạng: màn hình chỉ đổi khi máy chủ đã ghi, không giữ trên máy gửi sau */
const ONLINE = new Set<DryerOp["t"]>(["end_shift", "handover", "undo_handover", "count", "close_wait"]);
const POLL_MS = 20_000;
const SAMPLE_WAIT_MS = 2_000;
const RETRY_MS = 5_000;
/** Bản đang hiện cũ hơn mức này (vừa mở lại máy) ⇒ chỉ xem tới khi tải được bản mới */
const STALE_MS = 60_000;
/** Chờ quá mức này coi như mất mạng, cho bấm trên bản đang có */
const STALE_WAIT_MS = 10_000;

const { addNlBanh, cancelDryer, deleteLooseDraft, loadDryerKien, loadNlKiens, runDryerOp, saveDryerKien, sendLooseDraft, startDryer, syncDryer } = scanApi;

const token = async () => (await getFreshAuthSession())?.access_token ?? null;

type Session = DryerData["session"];

/** Trạng thái đang hiện = bản máy chủ + các thao tác chưa gửi xong. */
function project(data: DryerData | null, pending: PendingOp[]): { session: Session; latex: DryerData["latex"] } {
  let latex = data?.latex;
  if (!data?.session) return { session: null, latex };
  let cur = data.session;
  for (const p of pending) {
    if (p.sessionId !== cur.id || ONLINE.has(p.op.t)) continue;
    const r = applyOp({ st: cur.st, kiens: cur.kiens }, p.op, { cfg: data.cfg, qc: cur.qc, gates: cur.gates, troughs: latex?.troughs }, p.clientAt);
    if (!r.ok) continue; // máy chủ sẽ báo lý do
    if (latex && (r.trough || r.troughDel)) {
      const id = r.trough?.id ?? r.troughDel;
      const troughs = [...latex.troughs.filter((x) => x.id !== id), ...(r.trough ? [r.trough] : [])].sort((a, b) => a.at - b.at);
      latex = { ...latex, troughs, next: nextTrough(latex.tanks, troughs) };
    }
    cur = {
      ...cur, st: r.after.st, kiens: r.after.kiens, gates: [...cur.gates, ...r.gates],
      qc: { ...cur.qc, ...Object.fromEntries(r.qc.map((q) => [q.box, q])) },
    };
  }
  return { session: cur, latex };
}

export type RunResult = { ok: true; sent: boolean } | { ok: false; error: string };

/**
 * Trạng thái lò trên điện thoại = bản máy chủ + các thao tác chưa gửi xong (áp tạm bằng cùng engine). Mất mạng vẫn bấm
 * được; có mạng lại thì gửi lần lượt theo đúng giờ đã bấm. `hidden` = đang ở màn quét / form ⇒ ngừng tự đồng bộ.
 */
export function useDryer(factoryId: string, userId: string, line: DryerLine, hidden: boolean) {
  // Mỗi lò 1 hàng đợi mất mạng riêng; Mủ tạp giữ khoá cũ để thao tác đang chờ trên máy không bị bỏ
  const owner = `${factoryId}:${userId}${line === DRYER_LINE ? "" : `:${line}`}`;
  const [data, setData] = useState<DryerData | null>(null);
  const [pending, setPending] = useState<PendingOp[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(true);
  const [fresh, setFresh] = useState(false);
  const freshAt = useRef(0);
  const [now, setNow] = useState(() => Date.now());
  const offset = useRef(0);
  const pendingRef = useRef<PendingOp[]>([]);
  const dataRef = useRef<DryerData | null>(null);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const alive = useRef(true);

  const clock = useCallback(() => Date.now() + offset.current, []);
  const setQueue = useCallback((q: PendingOp[]) => {
    pendingRef.current = q;
    setPending(q);
  }, []);

  /** null = không tới được máy chủ */
  const call = useCallback(async (fn: () => Promise<DryerResult>): Promise<DryerResult | null> => {
    const t0 = Date.now();
    try {
      if (!navigator.onLine) throw new Error("offline");
      const r = await fn();
      if (!alive.current) return null;
      setConnected(true);
      if (r.data) {
        // Giờ máy chủ lúc trả lời ≈ lúc nhận trừ nửa thời gian đi về; mạng chậm thì không tin
        const t1 = Date.now();
        if (t1 - t0 < 8000) offset.current = r.data.serverNow - t1 + Math.min(500, (t1 - t0) / 4);
        dataRef.current = r.data;
        setData(r.data);
        freshAt.current = Date.now();
        setFresh(true);
        void saveSnap(owner, r.data);
      }
      return r;
    } catch {
      if (alive.current) setConnected(false);
      return null;
    }
  }, [owner]);

  /** Mọi lượt gọi máy chủ xếp hàng, không chạy chồng nhau. */
  const serial = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.current.then(fn, fn);
    chain.current = next.catch(() => undefined);
    return next;
  }, []);

  // Máy chủ tính lại thùng của mẫu nóng SAU khi trả lời ⇒ lò có mẫu thì lấy thêm 1 bản, không đợi vòng 20 giây
  const sampleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const refreshSamples = useCallback(() => {
    clearTimeout(sampleTimer.current);
    if (!dataRef.current?.session?.samples?.length) return;
    sampleTimer.current = setTimeout(() => {
      if (alive.current && !pendingRef.current.length) void serial(() => call(async () => syncDryer(await token(), factoryId, line)));
    }, SAMPLE_WAIT_MS);
  }, [call, factoryId, line, serial]);
  useEffect(() => () => clearTimeout(sampleTimer.current), []);

  /** Gửi lần lượt các thao tác đang chờ. Trả lỗi nghiệp vụ theo id thao tác. */
  const flush = useCallback(() => serial(async () => {
    const failed: Record<string, string> = {};
    while (pendingRef.current.length) {
      const x = pendingRef.current[0];
      const r = await call(async () => runDryerOp(await token(), factoryId, { sessionId: x.sessionId, shiftIdx: x.shiftIdx, clientId: x.id, clientAt: x.clientAt, op: x.op }, line));
      if (!r) break; // mất mạng: giữ nguyên hàng đợi
      if (!r.ok) {
        setError(r.error);
        if (r.auth) break;
        failed[x.id] = r.error;
      }
      setQueue(pendingRef.current.filter((p) => p.id !== x.id));
      await removeOp(x.id);
      refreshSamples();
    }
    return failed;
  }), [call, factoryId, line, refreshSamples, serial, setQueue]);

  const sync = useCallback(async () => {
    if (pendingRef.current.length) {
      await flush();
      return;
    }
    await serial(async () => {
      const r = await call(async () => syncDryer(await token(), factoryId, line));
      if (r) setError(r.ok ? null : r.error);
    });
  }, [call, factoryId, flush, line, serial]);

  useEffect(() => {
    alive.current = true;
    void (async () => {
      const [ops, snap] = await Promise.all([loadOps(owner), loadSnap<DryerData>(owner)]);
      if (!alive.current) return;
      if (snap && !dataRef.current) {
        dataRef.current = snap;
        setData(snap);
      }
      if (ops.length) setQueue(ops);
      await sync();
    })();
    return () => { alive.current = false; };
  }, [owner, setQueue, sync]);

  // Vừa mở lại màn lò ⇒ lấy bản mới nhất
  const wasHidden = useRef(hidden);
  useEffect(() => {
    if (wasHidden.current && !hidden) {
      if (Date.now() - freshAt.current > STALE_MS) setFresh(false);
      void sync();
    }
    wasHidden.current = hidden;
  }, [hidden, sync]);

  useEffect(() => {
    const offline = () => setConnected(false);
    if (!navigator.onLine) offline();
    window.addEventListener("offline", offline);
    return () => window.removeEventListener("offline", offline);
  }, []);

  useEffect(() => {
    const tick = setInterval(() => setNow(clock()), 500);
    const poll = setInterval(() => { if (!document.hidden && !hidden) void sync(); }, POLL_MS);
    const retry = setInterval(() => { if (pendingRef.current.length) void flush(); }, RETRY_MS);
    const wake = () => {
      if (document.hidden || hidden) return;
      if (Date.now() - freshAt.current > STALE_MS) setFresh(false);
      void sync();
    };
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
      clearInterval(retry);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [clock, flush, sync, hidden]);

  // Có mạng mà chưa có bản mới ⇒ chỉ xem. Mất mạng thì vẫn thao tác trên bản đang có.
  const stale = !fresh && connected;
  useEffect(() => {
    if (!stale || !data) return;
    const h = setTimeout(() => setConnected(false), STALE_WAIT_MS);
    return () => clearTimeout(h);
  }, [stale, data]);

  const { session, latex } = useMemo(() => project(data, pending), [data, pending]);

  // Kiện vừa đủ điều kiện ⇒ nhờ máy chủ gửi ngay, không đợi vòng 20 giây
  const readyKey = useMemo(
    () => (session && data ? session.kiens.filter((k, i) => !session.sendErrors[k.id] && kienState(i, session.kiens, session.st, data.cfg, now) === "ready").map((k) => k.id).join() : ""),
    [session, data, now],
  );
  useEffect(() => {
    if (readyKey && !hidden) void sync();
  }, [readyKey, hidden, sync]);

  /** Áp ngay trên máy rồi gửi. `sent: false` = đang mất mạng, đã giữ trên máy. */
  const run = useCallback(async (op: DryerOp): Promise<RunResult> => {
    // Đọc thẳng bản mới nhất: 2 thao tác nối nhau (lý do dừng → chạy tiếp) không chờ màn hình vẽ lại
    const cur = dataRef.current;
    const { session, latex } = project(cur, pendingRef.current);
    if (!session || !cur) return { ok: false, error: "Lò chưa chạy." };
    const at = clock();
    if (op.t !== "manual") { // lô khác vừa quét: chỉ máy chủ có nháp
      const r = applyOp({ st: session.st, kiens: session.kiens }, op, { cfg: cur.cfg, qc: session.qc, gates: session.gates, troughs: latex?.troughs, full: session.full }, at);
      if (!r.ok) return r;
    }
    const item: PendingOp = { id: crypto.randomUUID(), owner, sessionId: session.id, shiftIdx: session.st.shiftIdx, clientAt: at, op };
    setError(null);
    setQueue([...pendingRef.current, item]);
    const online = ONLINE.has(op.t);
    if (!online) await putOp(item);
    const error = (await flush())[item.id];
    if (error) return { ok: false, error };
    const sent = !pendingRef.current.some((p) => p.id === item.id);
    if (!sent && online) {
      setQueue(pendingRef.current.filter((p) => p.id !== item.id));
      return { ok: false, error: "Mất mạng — giao ca và nhập số cần có mạng, thử lại. Lò trên máy vẫn đếm." };
    }
    return { ok: true, sent };
  }, [clock, flush, owner, setQueue]);

  const start = useCallback(async (p: StartDryerInput): Promise<string | null> => {
    const r = await serial(() => call(async () => startDryer(await token(), factoryId, { ...p, clientId: crypto.randomUUID(), clientAt: clock() }, line)));
    if (!r) return "Mất mạng — bắt đầu lò cần có mạng.";
    return r.ok ? null : r.error;
  }, [call, clock, factoryId, line, serial]);

  /** Huỷ ca bật nhầm. Trả câu lỗi hoặc null. */
  const cancel = useCallback(async (sessionId: string): Promise<string | null> => {
    await flush();
    if (pendingRef.current.length) return "Mất mạng — huỷ ca cần có mạng.";
    const r = await serial(() => call(async () => cancelDryer(await token(), factoryId, { sessionId, clientId: crypto.randomUUID(), clientAt: clock() }, line)));
    if (!r) return "Mất mạng — huỷ ca cần có mạng.";
    return r.ok ? null : r.error;
  }, [call, clock, factoryId, flush, line, serial]);

  /** Kiện chưa vào lò: xoá / gửi thẳng. Trả câu lỗi hoặc null. */
  const loose = useCallback(async (act: "delete" | "send", id: string): Promise<string | null> => {
    const fn = act === "delete" ? deleteLooseDraft : sendLooseDraft;
    const r = await serial(() => call(async () => fn(await token(), factoryId, id, line)));
    if (!r) return "Mất mạng — thử lại khi có mạng.";
    return r.ok ? null : r.error;
  }, [call, factoryId, line, serial]);

  const loadKien = useCallback(async (id: string) => {
    try {
      return await loadDryerKien(await token(), factoryId, id);
    } catch {
      return { ok: false as const, error: "Mất mạng — thử lại khi có mạng." };
    }
  }, [factoryId]);

  /** Sửa thông tin kiện. Trả câu lỗi hoặc null. */
  const saveKien = useCallback(async (p: Omit<Parameters<typeof SaveDryerKien>[2], "clientId" | "clientAt">): Promise<string | null> => {
    await flush();
    const r = await serial(() => call(async () => saveDryerKien(await token(), factoryId, { ...p, clientId: crypto.randomUUID(), clientAt: clock() }, line)));
    if (!r) return "Mất mạng — thử lại khi có mạng.";
    refreshSamples();
    return r.ok ? null : r.error;
  }, [call, clock, factoryId, flush, line, refreshSamples, serial]);

  /** Các kiện ngoại lệ đang nhận bành; ném lỗi khi mất mạng */
  const nlKiens = useCallback(async () => loadNlKiens(await token(), factoryId, line), [factoryId, line]);
  /** Ghi bành ngoại lệ / CSR5 của 1 thùng; `id` giữ nguyên khi bấm lại sau lúc mất mạng để không ghi 2 lần. Trả câu lỗi hoặc null. */
  const addNl = useCallback(async (box: number, k: { csr: string; maLo: string; kien: "A" | "B" | "C" | "D" }, banh: number, id: string): Promise<string | null> => {
    await flush();
    const s = dataRef.current?.session;
    if (!s || pendingRef.current.length) return "Mất mạng — bành ngoại lệ cần có mạng.";
    const p = { sessionId: s.id, shiftIdx: s.st.shiftIdx, clientId: id, clientAt: clock(), box, csr: k.csr, maLo: k.maLo, kien: k.kien, banh };
    const r = await serial(() => call(async () => addNlBanh(await token(), factoryId, p, line)));
    if (!r) return "Mất mạng — kiểm tra thùng rồi thử lại.";
    return r.ok ? null : r.error;
  }, [call, clock, factoryId, flush, line, serial]);

  return { loadKien, saveKien, nlKiens, addNl, data, stale, session, latex, now, clock, pending: pending.length, connected, error, clearError: useCallback(() => setError(null), []), run, start, cancel, sync, loose };
}

export type Dryer = ReturnType<typeof useDryer>;
