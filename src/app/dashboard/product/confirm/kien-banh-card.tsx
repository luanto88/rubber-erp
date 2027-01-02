import { Layers, Minus, Package, Plus } from "lucide-react";

/** Thẻ Số lô + Kiện + Số bành ở màn quét; số bành bấm +/- hoặc gõ thẳng. */
export function KienBanhCard({ maLo, kien, banh, max, onChange, labels }: {
  maLo: string;
  kien: string;
  banh: number;
  max: number;
  onChange: (banh: number) => void;
  labels: { lo: string; kien: string; banh: string; hint: string };
}) {
  const set = (n: number) => onChange(Math.max(0, Math.min(max, Math.floor(n))));
  const step = "flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/70 text-emerald-900 shadow-sm active:scale-95 hover:bg-white disabled:opacity-40";
  return (
    <div className="overflow-hidden rounded-2xl shadow-md">
      <div className="grid grid-cols-[3fr_2fr] divide-x divide-white/40 bg-emerald-700 py-3 text-white">
        {[{ icon: Layers, label: labels.lo, value: maLo }, { icon: Package, label: labels.kien, value: kien }].map(({ icon: Icon, label, value }) => (
          <div key={label} className="min-w-0 px-4">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-emerald-50">
              <Icon size={15} className="shrink-0" /> {label}
            </div>
            <div className={`break-words font-extrabold leading-tight ${value.length > 9 ? "text-[21px]" : "text-[28px]"}`}>{value}</div>
          </div>
        ))}
      </div>
      <div className="bg-[#fde68a] px-4 pb-2.5 pt-3 text-emerald-950">
        <div className="flex items-center justify-center gap-4">
          <button type="button" aria-label="−1" disabled={banh <= 0} onClick={() => set(banh - 1)} className={step}>
            <Minus size={22} strokeWidth={3} />
          </button>
          <input
            type="number"
            inputMode="numeric"
            aria-label={labels.banh}
            min={0}
            max={max}
            value={banh === 0 ? "" : banh}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n)) set(n);
            }}
            className="h-14 w-28 rounded-2xl border-2 border-transparent bg-white text-center text-4xl font-extrabold text-emerald-900 shadow-sm outline-none focus:border-emerald-600 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
          <button type="button" aria-label="+1" disabled={banh >= max} onClick={() => set(banh + 1)} className={step}>
            <Plus size={22} strokeWidth={3} />
          </button>
        </div>
        <div className="mt-1.5 text-center text-[13px] font-medium"><b>{labels.banh}</b> · {labels.hint}</div>
      </div>
    </div>
  );
}
