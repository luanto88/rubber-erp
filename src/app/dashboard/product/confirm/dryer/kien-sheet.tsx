"use client";

import { useEffect, useState } from "react";
import { Boxes, Hash, Layers, Lock, Package, Pencil, Save, User, Warehouse, Wrench } from "lucide-react";
import type { DryerLine } from "@/lib/dryer/config";
import { palletNeedsNap, napOptions } from "@/lib/pallet-nap";
import { getBocsForLoaiCSR } from "@/lib/product-lot-config";
import { mergeWithLegacy, normalizeTham, resolvePalletOptions, resolveThamOptions } from "@/lib/product-packaging";
import type { DryerKienDetail } from "@/app/dashboard/product/confirm/dryer-actions";
import type { DryerText } from "@/app/dashboard/product/confirm/dryer/i18n";
import type { Dryer } from "@/app/dashboard/product/confirm/dryer/use-dryer";
import { cx, Hold, Label, Sheet } from "@/app/dashboard/product/confirm/dryer/ui";
import { palletLabel, type Lang } from "@/app/dashboard/product/confirm/i18n";
import { usePackaging } from "@/app/dashboard/product/confirm/use-packaging";
import { usePalletComponents } from "@/app/dashboard/product/confirm/use-pallet-components";
import s from "./dryer.module.css";

type Props = {
  factoryId: string; line: DryerLine; id: string; lang: Lang; t: DryerText; online: boolean;
  load: Dryer["loadKien"]; save: Dryer["saveKien"]; onClose: () => void; onSaved: () => void;
  /** Lô đã KT thiết bị trong ca này: mở lại để sửa */
  onGate?: () => void;
};

/** Xem / sửa bành, bọc, pallet… của 1 kiện ngay trên màn lò. */
export function KienSheet({ factoryId, line, id, lang, t, online, load, save, onClose, onSaved, onGate }: Props) {
  const [old, setOld] = useState<DryerKienDetail | null>(null);
  const [k, setK] = useState<DryerKienDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [warned, setWarned] = useState(false);
  const pack = usePackaging(factoryId);
  const comps = usePalletComponents(factoryId);
  useEffect(() => {
    let alive = true;
    void load(id).then((r) => {
      if (!alive) return;
      if (!r.ok) return setError(r.error);
      const d = { ...r.kien, tham: normalizeTham(r.kien.tham) };
      setOld(d);
      setK(d);
    });
    return () => { alive = false; };
  }, [id, load]);

  if (!k || !old) return <Sheet title={t("kienInfo")} onClose={onClose}>{error ? <div className={s.warnline}><span>{error}</span></div> : <div className={s.off}>{t("loading")}</div>}</Sheet>;
  const set = (p: Partial<DryerKienDetail>) => { setK({ ...k, ...p }); setWarned(false); setError(null); };
  const dirty = JSON.stringify(k) !== JSON.stringify(old);
  const ro = !!k.locked || !online;
  const nap = palletNeedsNap(pack, comps, k.pallet);
  const submit = () => {
    setBusy(true);
    setError(null);
    void save({ id, banh: k.banh, boc: k.boc, pallet: k.pallet, nap: nap ? k.nap : null, chiThi: k.chiThi.trim(), tham: k.tham, ghiChuQuet: k.ghiChuQuet.trim() })
      .then((e) => { if (e) setError(e); else onSaved(); }).finally(() => setBusy(false));
  };
  const why = k.locked ?? (!online ? t("needNetEdit") : null);
  return (
    <Sheet
      title={t("kienInfo")} sub={`${k.csr} · ${k.nganTen}`} onClose={() => (dirty && !warned ? setWarned(true) : onClose())}
      footer={(
        <>
          {(error || warned || why) && <div className={cx("warnline", !error && !warned && "info")}><span>{error ?? (warned ? t("unsaved") : why)}</span></div>}
          {!k.locked && <button type="button" className={cx("act", "green")} disabled={ro || !dirty || busy || !k.boc || !k.pallet.length} onClick={submit}><Save size={18} />{t("save")}</button>}
        </>
      )}
    >
      <div className={cx("hero", (ro || k.sent) && "off")}>
        <div className={s.hgrid}>
          <div><div className={s.hl}>{t("soLo")}</div><b>{k.maLo}</b></div>
          <div><div className={s.hl}>{t("kien")}</div><b>{k.kien}</b></div>
        </div>
        <div className={s.hline} />
        <div className={s.hl}>{k.sent ? <Lock size={12} /> : <Package size={12} />} {t("soBanh")}</div>
        <div className={s.hstep}>
          {!k.sent && !ro && <Hold label="−" disabled={k.banh <= 1} onStep={() => set({ banh: Math.max(1, k.banh - 1) })}>−</Hold>}
          <span className={s.num}>{k.banh}</span>
          {!k.sent && !ro && <Hold label="+" disabled={k.banh >= k.maxBanh} onStep={() => set({ banh: Math.min(k.maxBanh, k.banh + 1) })}>+</Hold>}
        </div>
        <div className={s.hh}>{k.sent ? t("sentBanh") : t("capHint", { n: k.maxBanh })}</div>
      </div>
      <Label icon={Layers}>{t("boc")}</Label>
      <select className={s.field} value={k.boc} disabled={ro} onChange={(e) => set({ boc: e.target.value })}>
        {!k.boc && <option value="">—</option>}
        {mergeWithLegacy(getBocsForLoaiCSR(line, k.csr, pack), k.boc).map((x) => <option key={x} value={x}>{x}</option>)}
      </select>
      <Label icon={Boxes}>{t("pallet")}</Label>
      <div className={s.pchips}>
        {mergeWithLegacy(resolvePalletOptions(pack), k.pallet).map((x) => (
          <button key={x} type="button" disabled={ro} className={cx(k.pallet.includes(x) && "sel")} onClick={() => set({ pallet: [x] })}>{palletLabel(lang, x)}</button>
        ))}
      </div>
      {nap && (
        <>
          <Label icon={Boxes}>{t("nap")}</Label>
          <div className={s.pchips}>
            {[{ code: "", ten: t("noNap") }, ...napOptions(comps, k.nap ?? "")].map((o) => (
              <button key={o.code} type="button" disabled={ro} className={cx((k.nap ?? "") === o.code && "sel")} onClick={() => set({ nap: o.code || null })}>{o.ten}</button>
            ))}
          </div>
        </>
      )}
      <div className={s.two}>
        <div><Label icon={Hash}>{t("chiThi")}</Label><input className={s.field} value={k.chiThi} disabled={ro} onChange={(e) => set({ chiThi: e.target.value })} /></div>
        <div><Label icon={Layers}>{t("tham")}</Label>
          <select className={s.field} value={k.tham} disabled={ro} onChange={(e) => set({ tham: e.target.value })}>
            {!k.tham && <option value="">—</option>}
            {mergeWithLegacy(resolveThamOptions(pack, line, k.csr), k.tham).map((x) => <option key={x} value={x}>{x}</option>)}
          </select></div>
      </div>
      <div className={s.hint}>{t("bocHint")}</div>
      <Label icon={Pencil}>{t("note")}</Label>
      <input className={s.field} value={k.ghiChuQuet} maxLength={240} disabled={ro} onChange={(e) => set({ ghiChuQuet: e.target.value })} />
      {onGate && <button type="button" className={s.link} onClick={onGate}><Wrench size={14} style={{ display: "inline", marginRight: 6 }} />{t("gateEdit")}</button>}
      <div className={s.meta}><span><Warehouse size={13} /> {k.nganTen}</span><span><User size={13} /> {k.by}</span></div>
    </Sheet>
  );
}
