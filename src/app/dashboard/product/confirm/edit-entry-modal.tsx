"use client";

// Form sửa thông tin 1 kiện ĐÃ GỬI — dùng chung cho màn quét QR (Lịch sử ca) và trang Thành phẩm.

import { useEffect, useMemo, useState } from "react";
import { Boxes, Calendar, Hash, Layers, Package, Pencil, Sun, Warehouse } from "lucide-react";
import { getFreshAuthSession } from "@/lib/auth";
import { palletNeedsNap } from "@/lib/pallet-nap";
import { dayChuyenForCsr, getBocsForLoaiCSR, getLoaiBanhConfig } from "@/lib/product-lot-config";
import { mergeWithLegacy, normalizeTham, resolvePalletOptions, resolveThamOptions } from "@/lib/product-packaging";
import { NapSelect } from "@/app/dashboard/product/_components/nap-select";
import { ReasonConfirmBanner } from "@/app/dashboard/product/_components/reason-confirm-banner";
import { scanApi } from "@/app/dashboard/product/confirm/scan-api";
import type { ActiveNganOption, EditShiftHistoryResult, ShiftHistoryEntry } from "@/app/dashboard/product/confirm/actions";
import { palletLabel, tUnit, type Lang } from "@/app/dashboard/product/confirm/i18n";
import { usePackaging } from "@/app/dashboard/product/confirm/use-packaging";
import { useGradeConfig } from "@/app/dashboard/product/confirm/use-grade";
import { usePalletComponents } from "@/app/dashboard/product/confirm/use-pallet-components";

export const CA_OPTS = ["A", "B", "C"] as const;

export type EntryEditInput = {
  nganId: string;
  ca: string;
  ngaySx: string;
  soBanh: number;
  boc: string;
  pallet: string[];
  chiThi: string;
  tham: string;
  ghiChuQuet: string;
  lyDo: string;
  nap?: string;
};

/** Lưu form sửa kiện đã gửi. Máy chủ tự kiểm quyền (editShiftHistoryEntry). */
export async function saveEntryEdit(factoryId: string, entry: ShiftHistoryEntry, input: EntryEditInput): Promise<EditShiftHistoryResult> {
  return scanApi.editShiftHistoryEntry({
    transactionId: entry.transactionId,
    factoryId,
    accessToken: (await getFreshAuthSession())?.access_token ?? null,
    nganId: input.nganId,
    ca: input.ca,
    ngaySx: input.ngaySx,
    soBanh: input.soBanh,
    boc: input.boc || null,
    pallet: input.pallet,
    chiThi: input.chiThi || null,
    tham: input.tham || null,
    ghiChuQuet: input.ghiChuQuet.trim() || null,
    lyDo: input.lyDo,
    ...(input.nap !== undefined ? { nap: input.nap || null } : {}),
  });
}

export function Field({ label, icon, children }: { label: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1 text-xs font-bold text-slate-500">
        {icon}
        {label}
      </div>
      {children}
    </div>
  );
}

export function EditEntryModal({
  tt,
  lang,
  caLabel,
  factoryId,
  entry,
  isAdmin,
  saving,
  error,
  onCancel,
  onSave,
}: {
  tt: (key: string, vars?: Record<string, string | number>) => string;
  lang: Lang;
  caLabel: (c: string) => string;
  factoryId: string;
  entry: ShiftHistoryEntry;
  /** Không phải admin: khoá ngày / ngăn / số bành, không hỏi lý do */
  isAdmin: boolean;
  saving: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (input: EntryEditInput) => void;
}) {
  const [nganId, setNganId] = useState(entry.nganId || "");
  const [ca, setCa] = useState(entry.ca);
  const [ngaySx, setNgaySx] = useState(entry.ngaySx);
  const [soBanh, setSoBanh] = useState(entry.soBanh);
  const [boc, setBoc] = useState(entry.boc || "");
  const [pallet, setPallet] = useState<string[]>(entry.pallet || []);
  // GĐ3B: chỉ dòng 1 kiện mới sửa nắp ở đây (dòng nhiều kiện sửa ở trang Thành phẩm).
  const entryKiens = (["a", "b", "c", "d"] as const).filter((k) => entry.kienLetters.toLowerCase().includes(k));
  const singleKien = entryKiens.length === 1 ? entryKiens[0] : null;
  const [nap, setNap] = useState<string>(singleKien ? entry.nap?.[singleKien] || "" : "");
  const [chiThi, setChiThi] = useState(entry.chiThi || "");
  const [tham, setTham] = useState(normalizeTham(entry.tham));
  const [ghiChuQuet, setGhiChuQuet] = useState(entry.ghiChuQuet || "");
  const [lyDo, setLyDo] = useState("");
  const [reasonOpen, setReasonOpen] = useState(false);
  // Danh sách ngăn đang hoạt động để đổi ngăn nguồn — ngăn hiện tại của giao dịch (entry.nganId)
  // luôn được thêm vào đầu danh sách kể cả khi nó không còn "Chờ sản xuất/Đang sản xuất" (đã
  // chuyển "Đã sản xuất"), để không mất lựa chọn hiện tại khi mở modal.
  const [nganOptions, setNganOptions] = useState<ActiveNganOption[]>(
    entry.nganId
      ? [{ id: entry.nganId, ma_ngan: entry.nganMa || "—", ten_ngan: entry.nganTen || "", loai_nl: "" }]
      : [],
  );
  useEffect(() => {
    let alive = true;
    scanApi.loadActiveNgansForFactory(factoryId)
      .then((list) => {
        if (!alive) return;
        setNganOptions((prev) => {
          const merged = [...list];
          if (entry.nganId && !merged.some((n) => n.id === entry.nganId)) {
            merged.unshift(prev[0] || { id: entry.nganId, ma_ngan: entry.nganMa || "—", ten_ngan: entry.nganTen || "", loai_nl: "" });
          }
          return merged;
        });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [factoryId]);

  const packaging = usePackaging(factoryId);
  const grade = useGradeConfig(factoryId);
  const PALLET_OPTS = useMemo(() => resolvePalletOptions(packaging), [packaging]);
  const palletComps = usePalletComponents(factoryId);
  const isTankLine = (entry.dayChuyen || dayChuyenForCsr(entry.loaiCsr)) === "Mủ nước";
  const bocOptions = useMemo(
    () => mergeWithLegacy(getBocsForLoaiCSR(entry.dayChuyen || "Mủ tạp", entry.loaiCsr, packaging), entry.boc),
    [entry.dayChuyen, entry.loaiCsr, entry.boc, packaging],
  );
  const maxPerKien = useMemo(
    () => getLoaiBanhConfig(entry.loaiCsr, entry.loaiBanh, grade).max_per_kien,
    [entry.loaiCsr, entry.loaiBanh, grade],
  );

  const canSave = !!nganId && soBanh > 0 && (soBanh <= maxPerKien || soBanh === entry.soBanh);
  const lockBanh = entry.isOven || !isAdmin;
  const save = () =>
    onSave({
      nganId,
      ca,
      ngaySx,
      soBanh,
      boc,
      pallet,
      chiThi,
      tham,
      ghiChuQuet,
      lyDo,
      ...(singleKien ? { nap: palletNeedsNap(packaging, palletComps, pallet) ? nap : "" } : {}),
    });
  const lockedCls = "disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500";

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4 py-6">
      <div className="max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
        <h3 className="text-base font-extrabold text-slate-800">
          {tt("editEntryTitle")} — {entry.maLo} {entry.kienLetters}
        </h3>

        <div className="mt-4 space-y-3">
          <Field label={tt("ngaySanXuat")} icon={<Calendar size={13} />}>
            <input
              type="date"
              value={ngaySx}
              disabled={!isAdmin}
              onChange={(e) => setNgaySx(e.target.value)}
              className={`${lockedCls} w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500`}
            />
          </Field>
          <div className="grid grid-cols-5 gap-3">
            <div className="col-span-3">
              <Field label={tt("caSanXuat")} icon={<Sun size={13} />}>
                <select
                  value={ca}
                  onChange={(e) => setCa(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
                >
                  {CA_OPTS.map((c) => (
                    <option key={c} value={c}>
                      {caLabel(c)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="col-span-2">
              <Field label={tt("chiThi")} icon={<Hash size={13} />}>
                <input
                  type="text"
                  value={chiThi}
                  onChange={(e) => setChiThi(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
                />
              </Field>
            </div>
          </div>
          <Field label={tt("soBanh")} icon={<Package size={13} />}>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={maxPerKien}
              value={soBanh}
              disabled={lockBanh}
              onChange={(e) => {
                const parsed = Math.floor(Number(e.target.value));
                if (Number.isFinite(parsed)) setSoBanh(Math.max(0, Math.min(maxPerKien, parsed)));
              }}
              className={`${lockedCls} w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500`}
            />
          </Field>
          {entry.isOven && <p className="-mt-1 text-[11px] font-semibold text-slate-500">{tt(ca !== entry.ca ? "ovenCaHint" : "ovenBanhHint")}</p>}
          <Field label={tt("boc")} icon={<Layers size={13} />}>
            <select
              value={boc}
              onChange={(e) => setBoc(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
            >
              <option value="">{tt("chonBoc")}</option>
              {bocOptions.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
              {boc && !bocOptions.includes(boc) && <option value={boc}>{boc}</option>}
            </select>
          </Field>
          <Field label={tt("loaiPallet")} icon={<Boxes size={13} />}>
            <div className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
              {mergeWithLegacy(PALLET_OPTS, pallet).map((p) => {
                const checked = pallet.length === 1 && pallet[0] === p;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPallet(checked ? [] : [p])}
                    className={`rounded-full px-3 py-1.5 text-xs font-bold transition-colors ${
                      checked ? "bg-emerald-600 text-white shadow-sm" : "bg-white text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    {palletLabel(lang, p)}
                  </button>
                );
              })}
            </div>
          </Field>
          {palletNeedsNap(packaging, palletComps, pallet) && !!singleKien && (
            <NapSelect
              components={palletComps}
              value={nap}
              onChange={setNap}
              label={tt("napPallet")}
              noneLabel={tt("khongNap")}
              hint={tt("napHint")}
            />
          )}
          <Field label={tt("tham")} icon={<Layers size={13} />}>
            <select
              value={tham}
              onChange={(e) => setTham(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
            >
              {!tham && <option value="">—</option>}
              {mergeWithLegacy(resolveThamOptions(packaging, entry.dayChuyen, entry.loaiCsr), tham).map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </Field>
          <Field label={tt("ghiChu")} icon={<Pencil size={13} />}>
            <input
              type="text"
              value={ghiChuQuet}
              onChange={(e) => setGhiChuQuet(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
            />
          </Field>
          <Field label={tUnit(lang, "nganNguon", isTankLine)} icon={<Warehouse size={13} />}>
            <select
              value={nganId}
              disabled={!isAdmin}
              onChange={(e) => setNganId(e.target.value)}
              className={`${lockedCls} w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500`}
            >
              <option value="">{tUnit(lang, "chonNgan", isTankLine)}</option>
              {nganOptions.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.ma_ngan} {n.ten_ngan ? `— ${n.ten_ngan}` : ""}
                </option>
              ))}
            </select>
          </Field>
        </div>

        {error && (
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-600">
            {error}
          </div>
        )}

        {reasonOpen ? (
          <div className="mt-5">
            <ReasonConfirmBanner
              value={lyDo}
              onChange={setLyDo}
              onConfirm={save}
              onBack={() => setReasonOpen(false)}
              saving={saving}
              labels={{
                message: tt("editReasonBanner"),
                placeholder: tt("editReasonPlaceholder"),
                confirm: tt("editReasonConfirm"),
                back: tt("editReasonBack"),
                saving: tt("editSaving"),
              }}
            />
          </div>
        ) : (
          <div className="mt-5 flex gap-3">
            <button
              type="button"
              onClick={onCancel}
              disabled={saving}
              className="flex-1 rounded-xl border border-slate-300 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {tt("cancel")}
            </button>
            <button
              type="button"
              disabled={!canSave || saving}
              onClick={() => (isAdmin ? setReasonOpen(true) : save())}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              {tt(saving ? "editSaving" : "editSave")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
