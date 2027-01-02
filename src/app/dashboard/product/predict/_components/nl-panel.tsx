"use client";

// Dự kiến lô ngoại lệ / CSR5: như các chủng loại khác nhưng không chọn ngăn / hồ; bành 35 kg cố định (ngoại lệ: bọc không nhãn).

import { useEffect, useMemo, useState } from "react";
import { formatLotNum } from "@/lib/product-lot-config";
import { NGOAI_LE_CSR } from "@/lib/product-grade";
import { defaultTham, resolveBocOptions, resolveThamOptions, type PackagingConfig } from "@/lib/product-packaging";
import { isNgoaiLe, NL_BANH, NL_MAX, nlOpenKien, nlSuffix, nlTotal, type NlLine, type NlLot } from "@/lib/ngoai-le";
import { createNlPrediction, loadNlPredictionLots } from "@/app/dashboard/product/predict/actions";

const BOX = "w-full min-h-[42px] rounded-xl border px-3 py-2 text-sm outline-none focus:border-emerald-500";
const FIXED = `${BOX} flex items-center border-slate-200 bg-slate-50 font-semibold text-slate-700`;
const UNSET = "__unset__";
const MAX_LOTS = 20;
const LO = NL_MAX * 4;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-xs font-bold text-slate-600">{label}</div>
      {children}
    </div>
  );
}

export function NlPanel({ factoryId, line, csr5, packaging, suffixes, years, year, token, onCreated }: {
  factoryId: string;
  line: NlLine;
  /** Mủ nước: tên chủng loại CSR5 */
  csr5?: string;
  packaging: PackagingConfig;
  suffixes: { code: string; name: string }[];
  years: { value: string; label: string }[];
  year: string;
  token: <T>(fn: (t: string | null) => Promise<T>) => Promise<T>;
  onCreated: (batchId: string) => void;
}) {
  const [lots, setLots] = useState<NlLot[] | null>(null);
  const [csr, setCsr] = useState<string>(NGOAI_LE_CSR);
  const nl = isNgoaiLe(csr);
  const [suffix, setSuffix] = useState<string | null>(null);
  const [nam, setNam] = useState(year);
  const [tham, setTham] = useState(() => defaultTham(packaging));
  const [bocPick, setBocPick] = useState("");
  const [start, setStart] = useState<number | "" | null>(null);
  const [count, setCount] = useState(2);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    token((t) => loadNlPredictionLots(t, factoryId, line)).then(
      (x) => alive && setLots(x),
      (e) => alive && setError(e instanceof Error ? e.message : "Không tải được các lô ngoại lệ."),
    );
    return () => { alive = false; };
  }, [factoryId, line, token]);

  const bocs = useMemo(() => resolveBocOptions(packaging, line, csr), [packaging, line, csr]);
  const boc = bocs.includes(bocPick) ? bocPick : bocs[0] ?? "";
  const withTag = (base: string) => (nl ? nlSuffix(base, line) : base);
  const full = withTag(suffix ?? "");
  const mine = (lots ?? []).filter((x) => isNgoaiLe(x.csr) === nl);
  const row = mine.filter((x) => x.suffix.toLowerCase() === full.toLowerCase() && x.year === nam);
  const next = Math.max(0, ...row.map((x) => x.num)) + 1;
  const from = start === null ? next : Number(start);
  const names = Array.from({ length: count }, (_, i) => `${formatLotNum(from + i)}${full}/${nam}`);
  const clash = names.find((n) => row.some((x) => `${formatLotNum(x.num)}${full}/${nam}` === n));
  const open = mine.filter(nlOpenKien);
  const ready = !!lots && suffix !== null && !!boc && from > 0 && !clash && !busy;

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await token((t) => createNlPrediction(t, factoryId, { line, csr, suffix: suffix ?? "", year: nam, start: from, count, boc, tham }));
      if (r.ok) onCreated(r.batchId);
      else setError(r.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không tạo được.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lg:grid lg:grid-cols-[65fr_35fr] lg:items-start lg:gap-5">
      <div className="grid grid-cols-2 gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <Field label="Loại CSR">
          {csr5 ? (
            <select value={csr} onChange={(e) => { setCsr(e.target.value); setStart(null); }} className={`${BOX} border-slate-300`}>
              <option value={NGOAI_LE_CSR}>{NGOAI_LE_CSR} (NL)</option>
              <option value={csr5}>{csr5}</option>
            </select>
          ) : <div className={FIXED}>{NGOAI_LE_CSR} (NL)</div>}
        </Field>
        <Field label="Loại bành"><div className={FIXED}>{NL_BANH} kg</div></Field>
        <Field label="Loại bọc">
          {bocs.length > 1 ? (
            <select value={boc} onChange={(e) => setBocPick(e.target.value)} className={`${BOX} border-slate-300`}>
              {bocs.map((b) => <option key={b}>{b}</option>)}
            </select>
          ) : <div className={FIXED}>{boc || (nl ? "Chưa có bọc không nhãn" : "Chưa có bọc cho loại này")}</div>}
        </Field>
        <Field label="Thảm">
          <select value={tham} onChange={(e) => setTham(e.target.value)} className={`${BOX} border-slate-300`}>
            {resolveThamOptions(packaging).map((x) => <option key={x}>{x}</option>)}
          </select>
        </Field>
        <Field label="Hậu tố nguồn *">
          <select
            value={suffix ?? UNSET}
            onChange={(e) => { setSuffix(e.target.value === UNSET ? null : e.target.value); setStart(null); }}
            className={`${BOX} ${suffix === null ? "border-amber-400" : "border-slate-300"}`}
          >
            <option value={UNSET} disabled>-- Chọn hậu tố --</option>
            <option value="">Trống{nl && ` · ${withTag("")}`}</option>
            {suffixes.filter((x) => x.code).map((x) => <option key={x.code} value={x.code}>{nl ? `${x.code} · ${withTag(x.code)}` : x.code} ({x.name})</option>)}
          </select>
        </Field>
        <Field label="Năm lô">
          <select value={nam} onChange={(e) => { setNam(e.target.value); setStart(null); }} className={`${BOX} border-slate-300`}>
            {years.map((y) => <option key={y.value} value={y.value}>{y.label}</option>)}
          </select>
        </Field>
        <Field label="Số lô bắt đầu">
          <input
            type="number" min={1} value={start === null ? (lots ? next : "") : start}
            onChange={(e) => setStart(e.target.value === "" ? "" : Math.floor(Number(e.target.value)))}
            className={`${BOX} ${clash || from <= 0 ? "border-red-400" : "border-slate-300"}`}
          />
          {clash && <p className="mt-1 text-xs font-bold text-red-600">Lô {clash} đã có</p>}
        </Field>
        <Field label="Số lô cần in tem">
          <div className="flex items-center gap-2">
            {[-1, 1].map((d) => (
              <button
                key={d} type="button" aria-label={d < 0 ? "Bớt 1 lô" : "Thêm 1 lô"} disabled={count + d < 1 || count + d > MAX_LOTS}
                onClick={() => setCount((n) => n + d)}
                className={`h-[42px] w-12 rounded-xl border border-slate-300 text-lg font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40 ${d > 0 ? "order-3" : ""}`}
              >{d < 0 ? "−" : "+"}</button>
            ))}
            <b className="order-2 min-w-8 text-center text-lg tabular-nums">{count}</b>
          </div>
        </Field>
      </div>

      <div className="mt-4 space-y-4 rounded-2xl border border-mod-200 bg-white p-4 shadow-sm sm:p-5 lg:sticky lg:top-4 lg:mt-0">
        <div>
          <div className="text-sm font-bold text-slate-800">Tem sẽ in</div>
          {suffix === null ? <p className="mt-1 text-sm font-semibold text-amber-700">Chọn hậu tố nguồn trước.</p> : (
            <>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {names.map((n) => <span key={n} className="rounded-lg bg-violet-100 px-2 py-1 font-mono text-xs font-bold text-violet-800">{n}</span>)}
              </div>
              <p className="mt-2 text-xs text-slate-500">{count} lô × 4 kiện (A, B, C, D), mỗi kiện {NL_MAX} bành.</p>
            </>
          )}
        </div>
        <div>
          <div className="text-sm font-bold text-slate-800">Lô {nl ? "ngoại lệ" : csr} chưa đầy</div>
          {!lots ? <p className="mt-1 text-sm text-slate-400">{error ? "—" : "Đang tải..."}</p> : open.length === 0 ? <p className="mt-1 text-sm text-slate-400">Chưa có lô nào.</p> : (
            <ul className="mt-2 max-h-56 space-y-2 overflow-y-auto">
              {open.map((x) => (
                <li key={x.maLo}>
                  <div className="flex justify-between text-xs"><span className="font-mono font-bold">{x.maLo}</span><span className="tabular-nums text-slate-600">{nlTotal(x)}/{LO} bành</span></div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-violet-500" style={{ width: `${(nlTotal(x) / LO) * 100}%` }} /></div>
                </li>
              ))}
            </ul>
          )}
        </div>
        {error && <div className="rounded-xl bg-red-50 p-3 text-sm font-bold text-red-600">{error}</div>}
        <button
          type="button" disabled={!ready} onClick={() => void create()}
          className="min-h-[46px] w-full rounded-xl bg-emerald-600 py-3 font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300"
        >{busy ? "Đang tạo..." : `Tạo ${count} lô`}</button>
      </div>
    </div>
  );
}
