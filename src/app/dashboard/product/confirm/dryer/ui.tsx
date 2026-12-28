"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Check, Ellipsis, Hourglass, PackageOpen, RefreshCw, Wrench, X, Zap, type LucideIcon } from "lucide-react";
import type { DryerStop } from "@/lib/dryer/pacing";
import { sampleValues, type BoxSample } from "@/lib/dryer/sample-plan";
import type { DryerText } from "@/app/dashboard/product/confirm/dryer/i18n";
import s from "./dryer.module.css";

export const cx = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).map((x) => s[x as string] ?? x).join(" ");

const p2 = (n: number) => String(n).padStart(2, "0");
const HM = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" });
export const hm = (ms: number) => (Number.isFinite(ms) ? HM.format(ms) : "—");
const HMS = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", second: "2-digit" });
export const hms = (ms: number) => HMS.format(ms);
export const dur = (ms: number) => {
  const sec = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(sec / 60)}:${p2(sec % 60)}`;
};
export const dec = (v: number, d = 2) => v.toFixed(d).replace(".", ",");
export const minutes = (ms: number) => String(Math.round((ms / 60_000) * 100) / 100).replace(".", ",");

const STOP_ICON: Record<string, LucideIcon> = { hu_may: Wrench, mat_dien: Zap, cho_nl: PackageOpen, cho_ca: Hourglass, doi_ca: RefreshCw, khac: Ellipsis };
export function StopIcon({ reason }: { reason: string }) {
  const I = STOP_ICON[reason];
  return I ? <I size={20} /> : null;
}
export const stopText = (x: DryerStop, t: DryerText) =>
  `${t(x.reason ?? "needReason")}${x.assetName ? ` · ${x.assetName.split(" - ")[0]}` : ""}${x.note ? `: ${x.note}` : ""}`;

/** Nút bấm giữ: chạm 1 lần = 1 bước, giữ = chạy liên tục. */
export function Hold({ onStep, disabled, className, label, children }: {
  onStep: () => void; disabled?: boolean; className?: string; label: string; children: ReactNode;
}) {
  const fn = useRef(onStep);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { fn.current = onStep; }, [onStep]);
  const end = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => end, []);
  // Nút mờ đi giữa lúc đang giữ thì trình duyệt không báo nhả tay
  useEffect(() => { if (disabled) end(); }, [disabled]);
  const loop = (wait: number) => {
    timer.current = setTimeout(() => {
      fn.current();
      loop(110);
    }, wait);
  };
  return (
    <button
      type="button" aria-label={label} disabled={disabled} className={className}
      onPointerDown={(e) => { if (e.button === 0) { fn.current(); loop(450); } }}
      onPointerUp={end} onPointerLeave={end} onPointerCancel={end}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn.current(); } }}
    >
      {children}
    </button>
  );
}

export function Stepper({ value, bad, big, disabled, noMinus, noPlus, onStep }: {
  value: ReactNode; bad?: boolean; big?: boolean; disabled?: boolean; noMinus?: boolean; noPlus?: boolean; onStep: (d: 1 | -1) => void;
}) {
  return (
    <span className={cx("stp", big && "big")}>
      <Hold label="−" disabled={disabled || noMinus} onStep={() => onStep(-1)}>−</Hold>
      <b className={cx("num", bad && "bad")}>{value}</b>
      <Hold label="+" disabled={disabled || noPlus} onStep={() => onStep(1)}>+</Hold>
    </span>
  );
}

/** Tấm trượt từ đáy — tiêu đề và nút chân tấm cố định, phần giữa cuộn. */
export function Sheet({ title, sub, onClose, footer, children }: { title: ReactNode; sub?: ReactNode; onClose: () => void; footer?: ReactNode; children: ReactNode }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <>
      <div className={cx("scrim", "on")} onClick={onClose} />
      <div className={cx("sheet", "on")} role="dialog" aria-modal="true">
        <div className={s.sh}><div><h2>{title}</h2>{sub && <p className={s.num}>{sub}</p>}</div><button type="button" className={s.x} onClick={onClose} aria-label="Đóng"><X size={18} /></button></div>
        <div className={s.sbody}>{children}</div>
        {footer && <div className={s.sfoot}>{footer}</div>}
      </div>
    </>
  );
}

/** Nhãn nhỏ có biểu tượng phía trên một khối — cùng kiểu ô nhập ở màn quét QR */
export const Label = ({ icon: I, children }: { icon?: LucideIcon; children: ReactNode }) => <div className={s.lb}>{I && <I size={13} />}{children}</div>;

/** Một mẫu nóng. `box` = nhãn thùng, bỏ trống khi đang xem đúng thùng đó. */
export const SampleRow = ({ x, box, t }: { x: BoxSample; box?: string; t: DryerText }) => (
  <div className={cx("smpRow", "num")}>
    <span><b>{box && `${box} · `}{x.lo}·{x.kien} · {t("sampleNo", { n: x.mau })}</b>
      <small>{[hm(x.at), x.by, x.duKien && t("planned"), x.ghi && t("wrote", { n: x.ghi })].filter(Boolean).join(" · ")}</small></span>
    <span>{sampleValues(x)}</span>
  </div>
);

/** Một dòng kiểm tra: biểu tượng · nhãn · giá trị. */
export function Row({ icon: I, label, note, bad, right, children }: {
  icon: LucideIcon; label: string; note?: string; bad?: boolean; right: ReactNode; children?: ReactNode;
}) {
  return (
    <div className={cx("cr", bad && "bad")}>
      <span className={s.ci}><I size={18} /></span>
      <span className={s.cl}>{label}{note && <small className={s.num}>{note}</small>}</span>
      {right}
      {children}
    </div>
  );
}
export const Mark = ({ ok }: { ok: boolean }) => <span className={ok ? s.ok1 : s.bad1}>{ok ? <Check size={18} /> : <X size={18} />}</span>;

export const QrIcon = ({ size = 30 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" />
    <path d="M14 14h3v3h-3zM20 14v.01M14 20v.01M17 17h4v4M20 20h1" />
  </svg>
);
