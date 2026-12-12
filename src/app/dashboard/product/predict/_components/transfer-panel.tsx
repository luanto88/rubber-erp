"use client";

// Tab "Chuyển ngăn dự kiến" (đợt 2 GĐ2): chuyển 1 dải kiện DỰ KIẾN (chưa sản xuất) từ ngăn nguồn sang
// ngăn đích trong 1 lần — vd ngăn N12 dự đoán tới 2130cs nhưng thực tế chỉ đủ tới 2119cs ⇒ chuyển
// 2120cs D … 2130cs sang N11. Kiểm 110% ngăn đích và ghi nhật ký ở RPC transfer_predicted_kiens_ngan.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRightLeft, CheckCircle2, Printer, Scissors } from "lucide-react";
import { forceRefreshAuthSession, getFreshAuthSession, signOutEverywhere } from "@/lib/auth";
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge";
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state";
import {
  loadTransferSourceLots,
  loadTransferSourceNgans,
  loadTransferTargetNgans,
  transferPredictedKiens,
  type TransferKienCell,
  type TransferLotRow,
  type TransferSourceNgan,
  type TransferTargetNgan,
} from "@/app/dashboard/product/predict/actions";

type Letter = "A" | "B" | "C" | "D";
type CellKey = string; // `${ma_lo}|${letter}`

const LETTERS: Letter[] = ["A", "B", "C", "D"];

const AUTH_EXPIRED_RE = /Phiên đăng nhập (đã hết hạn|không hợp lệ)/i;

async function withFreshToken<T>(fn: (tk: string | null) => Promise<T>): Promise<T> {
  const first = (await getFreshAuthSession())?.access_token ?? null;
  try {
    return await fn(first);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!AUTH_EXPIRED_RE.test(msg)) throw err;
    const refreshed = await forceRefreshAuthSession();
    if (!refreshed?.access_token) {
      throw new Error("Phiên đăng nhập đã hết hạn hoặc bị đăng xuất ở tab khác. Vui lòng đăng nhập lại.");
    }
    return await fn(refreshed.access_token);
  }
}

async function reloginHere() {
  await signOutEverywhere().catch(() => undefined);
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.assign(`/login?next=${next}`);
}

function fmtKg(v: number) {
  return Math.round(v).toLocaleString("vi-VN");
}

function StepCard({ n, title, children, right }: { n: number; title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-mod-600 text-xs font-extrabold text-white">{n}</span>
          {title}
        </h3>
        {right}
      </div>
      {children}
    </section>
  );
}

export function TransferPanel({
  factoryId,
  dayChuyen = "Mủ tạp",
  onPrintBatches,
  onDone,
}: {
  factoryId: string;
  dayChuyen?: "Mủ tạp" | "Mủ nước";
  onPrintBatches: (batchIds: string[], size: "small" | "large") => Promise<void>;
  onDone: () => void;
}) {
  const isLatex = dayChuyen === "Mủ nước";
  const unit = isLatex ? "Hồ" : "Ngăn";
  const unitLower = unit.toLowerCase();
  const capPct = isLatex ? 100 : 110;
  const [sources, setSources] = useState<TransferSourceNgan[] | null>(null);
  const [sourcesError, setSourcesError] = useState<string | null>(null);
  const [sourceId, setSourceId] = useState("");
  const [lots, setLots] = useState<TransferLotRow[] | null>(null);
  const [lotsError, setLotsError] = useState<string | null>(null);
  const [targets, setTargets] = useState<TransferTargetNgan[]>([]);
  const [targetId, setTargetId] = useState("");
  const [selected, setSelected] = useState<Set<CellKey>>(new Set());
  const [moveDrafts, setMoveDrafts] = useState(false);
  const [closeSource, setCloseSource] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ moved: number; movedDrafts: number; pct: number; batchIds: string[]; targetMa: string } | null>(null);
  const anchorRef = useRef<number | null>(null);

  const loadSources = useCallback(async () => {
    setSourcesError(null);
    try {
      setSources(await withFreshToken((tk) => loadTransferSourceNgans(tk, factoryId)));
    } catch (err) {
      setSourcesError(err instanceof Error ? err.message : "Không tải được danh sách ngăn.");
      setSources([]);
    }
  }, [factoryId]);

  useEffect(() => {
    void loadSources();
  }, [loadSources]);

  const filteredSources = useMemo(() => {
    if (sources === null) return null;
    return sources.filter((s) => {
      const nl = (s.loai_nl || "").toLowerCase();
      const sLatex = nl.includes("nước") || nl.includes("nuoc");
      return isLatex ? sLatex : !sLatex;
    });
  }, [sources, isLatex]);

  useEffect(() => {
    setSourceId("");
    setLots(null);
    setTargets([]);
    setTargetId("");
    setSelected(new Set());
  }, [dayChuyen]);

  const loadSource = useCallback(
    async (id: string) => {
      setLots(null);
      setLotsError(null);
      setTargets([]);
      setTargetId("");
      setSelected(new Set());
      anchorRef.current = null;
      if (!id) return;
      try {
        const [rows, tg] = await withFreshToken((tk) =>
          Promise.all([loadTransferSourceLots(tk, factoryId, id), loadTransferTargetNgans(tk, factoryId, id)]),
        );
        setLots(rows);
        setTargets(tg);
      } catch (err) {
        setLotsError(err instanceof Error ? err.message : "Không tải được lô của ngăn.");
        setLots([]);
      }
    },
    [factoryId],
  );

  useEffect(() => {
    void loadSource(sourceId);
  }, [sourceId, loadSource]);

  // Trạng thái hiển thị của 1 ô: kiện kế hoạch ở ngăn khác ⇒ "khác ngăn".
  const cellState = useCallback(
    (c: TransferKienCell) => {
      if ((c.state === "movable" || c.state === "drafted") && c.nganId !== sourceId) return "elsewhere" as const;
      return c.state;
    },
    [sourceId],
  );
  const selectable = useCallback(
    (c: TransferKienCell) => {
      const st = cellState(c);
      return st === "movable" || (st === "drafted" && moveDrafts);
    },
    [cellState, moveDrafts],
  );

  // Thứ tự sản xuất: số lô tăng dần, A→D.
  const order = useMemo(() => {
    const out: Array<{ key: CellKey; lot: TransferLotRow; cell: TransferKienCell }> = [];
    for (const lot of lots || []) for (const cell of lot.kiens) out.push({ key: `${lot.ma_lo}|${cell.letter}`, lot, cell });
    return out;
  }, [lots]);
  const orderIndex = useMemo(() => new Map(order.map((o, i) => [o.key, i])), [order]);

  // Bỏ tick "chuyển luôn nháp" ⇒ gỡ các ô có nháp khỏi lựa chọn.
  useEffect(() => {
    if (moveDrafts) return;
    setSelected((prev) => {
      const next = new Set([...prev].filter((k) => order.find((o) => o.key === k && cellState(o.cell) !== "drafted")));
      return next.size === prev.size ? prev : next;
    });
  }, [moveDrafts, order, cellState]);

  const toggleCell = (key: CellKey, shift: boolean) => {
    const idx = orderIndex.get(key);
    if (idx === undefined) return;
    setSelected((prev) => {
      const next = new Set(prev);
      if (shift && anchorRef.current !== null) {
        const [a, b] = [Math.min(anchorRef.current, idx), Math.max(anchorRef.current, idx)];
        for (let i = a; i <= b; i++) if (selectable(order[i].cell)) next.add(order[i].key);
      } else if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    anchorRef.current = idx;
  };

  const selectFrom = (key: CellKey) => {
    const idx = orderIndex.get(key);
    if (idx === undefined) return;
    const next = new Set<CellKey>();
    for (let i = idx; i < order.length; i++) if (selectable(order[i].cell)) next.add(order[i].key);
    setSelected(next);
  };

  const target = targets.find((t) => t.id === targetId) || null;
  const selectedWeight = useMemo(
    () => order.filter((o) => selected.has(o.key)).reduce((s, o) => s + o.lot.kien_weight_kg, 0),
    [order, selected],
  );
  const pctBefore = target && target.tong_kho > 0 ? (target.usedKg / target.tong_kho) * 100 : 0;
  const pctAfter = target && target.tong_kho > 0 ? ((target.usedKg + selectedWeight) / target.tong_kho) * 100 : 0;
  const overCap = !!target && pctAfter > capPct + 0.05;
  const draftedSelected = order.filter((o) => selected.has(o.key) && cellState(o.cell) === "drafted");

  // Gợi ý điểm cắt: chọn K kiện CUỐI dãy vừa đủ ≤ trần ngăn/hồ đích (Mủ nước 100%, Mủ tạp 110%).
  const suggestCut = () => {
    if (!target) return;
    const avail = Math.max(0, target.tong_kho * (capPct / 100) - target.usedKg);
    const cands = order.filter((o) => selectable(o.cell));
    const next = new Set<CellKey>();
    let sum = 0;
    for (let i = cands.length - 1; i >= 0; i--) {
      const w = cands[i].lot.kien_weight_kg;
      if (sum + w > avail + 0.5) break;
      sum += w;
      next.add(cands[i].key);
    }
    setSelected(next);
  };

  const canSubmit = !!sourceId && !!target && selected.size > 0 && !overCap && reason.trim().length > 0 && !busy;

  const submit = async () => {
    if (!canSubmit || !target) return;
    const src = sources?.find((s) => s.id === sourceId);
    if (!window.confirm(`Chuyển ${selected.size} kiện từ ngăn ${src?.ma_ngan || "?"} sang ngăn ${target.ma_ngan}?`)) return;
    setBusy(true);
    setError(null);
    try {
      const items = order
        .filter((o) => selected.has(o.key))
        .map((o) => ({ ma_lo: o.lot.ma_lo, kien: o.cell.letter as Letter }));
      const res = await withFreshToken(async (tk) => {
        const r = await transferPredictedKiens(tk, {
          factoryId,
          sourceNganId: sourceId,
          targetNganId: target.id,
          items,
          moveDrafts,
          closeSource,
          reason,
        });
        if (!r.ok && AUTH_EXPIRED_RE.test(r.message)) throw new Error(r.message);
        return r;
      });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setResult({
        moved: res.moved,
        movedDrafts: res.movedDrafts,
        pct: res.tongKho > 0 ? (res.usedKg / res.tongKho) * 100 : 0,
        batchIds: res.batchIds,
        targetMa: target.ma_ngan,
      });
      onDone();
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setResult(null);
    setReason("");
    setCloseSource(false);
    setMoveDrafts(false);
    void loadSources();
    void loadSource(sourceId);
  };

  if (result) {
    return (
      <div className="mx-auto max-w-xl space-y-4 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <CheckCircle2 size={40} className="mx-auto text-emerald-600" />
        <div className="text-lg font-bold text-slate-800">
          Đã chuyển {result.moved} kiện sang ngăn {result.targetMa}
        </div>
        <div className="text-sm text-slate-600">
          Ngăn {result.targetMa} sau khi chuyển: ~{result.pct.toFixed(1)}%
          {result.movedDrafts > 0 ? ` · ${result.movedDrafts} nháp chuyển theo` : ""}
        </div>
        <p className="text-xs text-slate-500">Tem giấy cũ vẫn ghi ngăn cũ — quét vẫn ra ngăn mới. In lại tem nếu cần dán lại.</p>
        <div className="flex flex-col justify-center gap-2 sm:flex-row">
          <button
            onClick={() => void onPrintBatches(result.batchIds, "small")}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white hover:bg-brand-700"
          >
            <Printer size={15} /> In lại tem nhỏ
          </button>
          <button
            onClick={() => void onPrintBatches(result.batchIds, "large")}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"
          >
            <Printer size={15} /> In lại tem lớn
          </button>
          <button onClick={reset} className="min-h-[42px] rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50">
            Chuyển tiếp
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[65fr_35fr] lg:items-start">
      <div className="min-w-0 space-y-4">
        <StepCard n={1} title={`Chọn ${unitLower} nguồn`}>
          {filteredSources === null ? (
            <ListState kind="loading" />
          ) : sourcesError ? (
            <div className="space-y-2">
              <ListState kind="error" message={sourcesError} onRetry={() => void loadSources()} />
              {AUTH_EXPIRED_RE.test(sourcesError) ? (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => void reloginHere()}
                    className="rounded-xl bg-mod-600 px-4 py-2 text-xs font-bold text-white hover:bg-mod-700"
                  >
                    Đăng nhập lại
                  </button>
                </div>
              ) : null}
            </div>
          ) : filteredSources.length === 0 ? (
            <ListState kind="empty" message={`Không có ${unitLower} nào thuộc dây chuyền ${dayChuyen} còn kiện dự kiến chưa sản xuất.`} />
          ) : (
            <div className="space-y-1.5">
              <select
                value={sourceId}
                onChange={(e) => setSourceId(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-mod-600"
              >
                <option value="">-- Chọn {unitLower} đang có kiện dự kiến --</option>
                {filteredSources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.ma_ngan} — {s.ten_ngan} · {s.trang_thai} · {s.movableCount} kiện dự kiến
                    {s.draftedCount > 0 ? ` · ${s.draftedCount} đang có nháp` : ""}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500">
                Hiển thị mọi {unitLower} dây chuyền {dayChuyen} còn ít nhất 1 kiện dự kiến chưa sản xuất. {unit} đã sản xuất đủ 100% kiện dự kiến sẽ không hiện ở đây.
              </p>
            </div>
          )}
        </StepCard>

        {sourceId && (
          <StepCard
            n={2}
            title="Chọn kiện cần chuyển"
            right={
              <div className="flex flex-wrap gap-2 text-xs">
                <button
                  type="button"
                  onClick={suggestCut}
                  disabled={!target}
                  title={target ? "Chọn các kiện cuối dãy vừa đủ ≤ 110% ngăn đích" : "Chọn ngăn đích trước"}
                  className="inline-flex items-center gap-1 rounded-lg border border-mod-200 bg-mod-50 px-2.5 py-1 font-bold text-mod-800 disabled:opacity-40"
                >
                  <Scissors size={13} /> Gợi ý điểm cắt
                </button>
                <button type="button" onClick={() => setSelected(new Set())} className="rounded-lg border border-slate-200 px-2.5 py-1 font-bold text-slate-600">
                  Bỏ chọn
                </button>
              </div>
            }
          >
            <p className="mb-2 text-xs text-slate-500">
              Bấm 1 ô để chọn / bỏ; Shift + bấm để chọn cả dải; bấm số lô để chọn từ lô đó tới hết.
            </p>
            <div className="mb-2 flex flex-wrap gap-3 text-[11px] text-slate-600">
              <span className="flex items-center gap-1"><i className="h-3 w-3 rounded border border-emerald-300 bg-white" /> Dự kiến (chuyển được)</span>
              <span className="flex items-center gap-1"><i className="h-3 w-3 rounded bg-mod-600" /> Sẽ chuyển</span>
              <span className="flex items-center gap-1"><i className="h-3 w-3 rounded bg-amber-200" /> Có nháp chưa gửi</span>
              <span className="flex items-center gap-1"><i className="h-3 w-3 rounded bg-slate-300" /> Đã sản xuất</span>
              <span className="flex items-center gap-1"><i className="h-3 w-3 rounded bg-slate-100" /> Ngăn khác / không gán</span>
            </div>
            {lots === null ? (
              <ListState kind="loading" />
            ) : lotsError ? (
              <ListState kind="error" message={lotsError} onRetry={() => void loadSource(sourceId)} />
            ) : lots.length === 0 ? (
              <ListState kind="empty" message="Ngăn này không còn lô dự kiến." />
            ) : (
              <div className="max-h-[480px] overflow-auto rounded-xl border border-slate-200">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-slate-50 text-xs font-bold text-slate-500">
                    <tr>
                      <th className="px-3 py-2 text-left">Lô</th>
                      {LETTERS.map((L) => (
                        <th key={L} className="px-2 py-2 text-center">{L}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {lots.map((lot) => (
                      <tr key={lot.id} className="border-t border-slate-100">
                        <td className="px-3 py-1.5">
                          <button
                            type="button"
                            onClick={() => selectFrom(`${lot.ma_lo}|A`)}
                            title="Chọn từ lô này tới hết"
                            className="font-mono font-bold text-slate-800 hover:text-mod-800 hover:underline"
                          >
                            {lot.ma_lo}
                          </button>
                          <div className="text-[11px] text-slate-400">{lot.loai_csr} · {lot.loai_banh} kg</div>
                        </td>
                        {lot.kiens.map((c) => {
                          const key = `${lot.ma_lo}|${c.letter}`;
                          const st = cellState(c);
                          const sel = selected.has(key);
                          const can = selectable(c);
                          const cls = sel
                            ? "bg-mod-600 text-white border-mod-600"
                            : st === "movable"
                              ? "bg-white border-emerald-300 text-emerald-800 hover:bg-emerald-50"
                              : st === "drafted"
                                ? "bg-amber-100 border-amber-300 text-amber-800"
                                : st === "produced" || st === "locked"
                                  ? "bg-slate-300 border-slate-300 text-slate-600"
                                  : "bg-slate-100 border-slate-200 text-slate-400";
                          const title =
                            st === "produced" ? `Đã sản xuất ${c.realBanh} bành`
                              : st === "locked" ? "Đã có sản lượng thật từ trước"
                              : st === "drafted" ? `Nháp ${c.draftBanh} bành (${c.draftBy.join(", ")})${moveDrafts ? "" : " — tick \"Chuyển luôn nháp\" để chọn"}`
                              : st === "elsewhere" ? "Kiện thuộc ngăn khác"
                              : st === "none" ? "Chưa gán ngăn"
                              : "Bấm để chọn";
                          return (
                            <td key={c.letter} className="px-1 py-1 text-center">
                              <button
                                type="button"
                                disabled={!can}
                                title={title}
                                onClick={(e) => toggleCell(key, e.shiftKey)}
                                className={`h-8 w-full min-w-[40px] rounded-lg border text-xs font-bold ${cls} disabled:cursor-not-allowed`}
                              >
                                {st === "produced" ? c.realBanh : st === "drafted" ? `N${c.draftBanh}` : c.letter}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </StepCard>
        )}
      </div>

      {sourceId && (
        <aside className="space-y-4 lg:sticky lg:top-4">
          <StepCard n={3} title="Ngăn đích & xác nhận">
            <select
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              className="mb-3 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-mod-600"
            >
              <option value="">-- Chọn ngăn đích (cùng dây chuyền) --</option>
              {targets.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.ma_ngan} — {t.ten_ngan} · {t.tong_kho > 0 ? ((t.usedKg / t.tong_kho) * 100).toFixed(0) : 0}% · còn ~{fmtKg(Math.max(0, t.availableKg))} kg
                  {t.closed ? " · đã đóng dự kiến" : ""}
                </option>
              ))}
            </select>

            <div className="space-y-1.5 rounded-xl bg-slate-50 p-3 text-sm">
              <div className="flex justify-between"><span className="text-slate-500">Kiện đã chọn</span><b>{selected.size}</b></div>
              <div className="flex justify-between"><span className="text-slate-500">Khối lượng</span><b>~{fmtKg(selectedWeight)} kg</b></div>
              {target && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Ngăn {target.ma_ngan}</span>
                  <b className={overCap ? "text-red-600" : "text-slate-800"}>
                    {pctBefore.toFixed(1)}% → {pctAfter.toFixed(1)}%
                  </b>
                </div>
              )}
              {overCap && <div className="text-xs font-bold text-red-600">Vượt 110% — bỏ bớt kiện hoặc bấm &quot;Gợi ý điểm cắt&quot;.</div>}
              {draftedSelected.length > 0 && (
                <div className="text-xs font-semibold text-amber-700">{draftedSelected.length} kiện có nháp chưa gửi sẽ chuyển theo.</div>
              )}
            </div>

            <label className="mt-3 block text-xs font-bold text-slate-600">Lý do chuyển *</label>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              placeholder="Vd: Ngăn N12 thực tế hết nguyên liệu ở lô 2119cs"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-mod-600"
            />
            <label className="mt-3 flex items-start gap-2 text-xs font-semibold text-slate-600">
              <input type="checkbox" checked={moveDrafts} onChange={(e) => setMoveDrafts(e.target.checked)} className="mt-0.5 h-4 w-4" />
              Chuyển luôn nháp chưa gửi của các kiện đã chọn (mặc định: kiện có nháp không chuyển được)
            </label>
            <label className="mt-2 flex items-start gap-2 text-xs font-semibold text-slate-600">
              <input type="checkbox" checked={closeSource} onChange={(e) => setCloseSource(e.target.checked)} className="mt-0.5 h-4 w-4" />
              Đánh dấu ngăn nguồn đã dự kiến xong (không gợi ý lại)
            </label>
            {error && <div className="mt-3 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-600">{error}</div>}
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => void submit()}
              className="mt-3 inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-brand-600 py-3 font-bold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              <ArrowRightLeft size={16} /> {busy ? "Đang chuyển..." : `Chuyển ${selected.size} kiện`}
            </button>
            {!reason.trim() && selected.size > 0 && (
              <div className="mt-2"><StatusBadge tone="warn" label="Cần nhập lý do" size="xs" /></div>
            )}
          </StepCard>
        </aside>
      )}
    </div>
  );
}
