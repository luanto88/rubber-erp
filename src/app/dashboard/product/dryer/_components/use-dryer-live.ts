"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getFreshAuthSession } from "@/lib/auth";
import { loadDryerLive } from "@/app/dashboard/product/dryer/live-actions";
import type { DryerLine } from "@/lib/dryer/config";
import type { DryerLive } from "@/lib/dryer/live-server";

const POLL_MS = 10_000;
/** Quá bấy lâu không có số liệu mới thì báo trên màn hình */
const STALE_MS = 35_000;

/** Đọc trạng thái lò 10 giây 1 lần (ngừng khi ẩn tab); giữa 2 lần, giờ máy chủ tự chạy tiếp trên máy. */
export function useDryerLive(factoryId: string, line: DryerLine) {
  const [data, setData] = useState<DryerLive | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const offset = useRef(0);
  const busy = useRef(false);
  const alive = useRef(true);

  const clock = useCallback(() => Date.now() + offset.current, []);

  const reload = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const t0 = Date.now();
    try {
      const r = await loadDryerLive((await getFreshAuthSession())?.access_token ?? null, factoryId, line);
      if (!alive.current) return;
      setError(r.ok ? null : r.error);
      if (!r.ok) return;
      // Giờ máy chủ lúc trả lời ≈ lúc nhận trừ nửa thời gian đi về; mạng chậm thì không tin
      const t1 = Date.now();
      if (t1 - t0 < 8000) offset.current = r.data.serverNow - t1 + Math.min(500, (t1 - t0) / 4);
      setData(r.data);
      setNow(clock());
    } catch {
      if (alive.current) setError("Mất kết nối tới máy chủ.");
    } finally {
      busy.current = false;
    }
  }, [clock, factoryId, line]);

  useEffect(() => {
    alive.current = true;
    const awake = () => { if (!document.hidden) void reload(); };
    const first = setTimeout(awake, 0);
    const poll = setInterval(awake, POLL_MS);
    const tick = setInterval(() => { if (!document.hidden) setNow(clock()); }, 250);
    document.addEventListener("visibilitychange", awake);
    window.addEventListener("online", awake);
    return () => {
      alive.current = false;
      clearTimeout(first);
      clearInterval(poll);
      clearInterval(tick);
      document.removeEventListener("visibilitychange", awake);
      window.removeEventListener("online", awake);
    };
  }, [clock, reload]);

  return { data, error, now, clock, reload, stale: !!data && now - data.serverNow > STALE_MS };
}
