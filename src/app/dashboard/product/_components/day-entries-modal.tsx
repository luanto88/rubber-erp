"use client";

// Giám đốc / Phó giám đốc nhà máy sửa thông tin kiện đã gửi ngay ở trang Thành phẩm: cùng danh sách, cùng form, cùng RPC với
// Lịch sử ca của màn quét QR. Quản trị viên dùng form "Sửa ngày" riêng của trang.

import { useCallback, useEffect, useState } from "react";
import { Lock } from "lucide-react";
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state";
import { RowAction } from "@/app/dashboard/_components/doc-ui/row-action";
import { ModalShell } from "@/app/dashboard/_components/modal-shell";
import { loadShiftHistory, type ShiftHistoryEntry } from "@/app/dashboard/product/confirm/actions";
import { EditEntryModal, saveEntryEdit, type EntryEditInput } from "@/app/dashboard/product/confirm/edit-entry-modal";
import { t } from "@/app/dashboard/product/confirm/i18n";
import { getFreshAuthSession } from "@/lib/auth";
import { getErrorMessage } from "@/lib/error-message";

const tt = (key: string, vars?: Record<string, string | number>) => t("vi", key, vars);

type Props = {
  factoryId: string;
  date: string;
  cas: string[];
  isCaLocked: (ca: string) => boolean;
  onClose: () => void;
  /** Vừa lưu 1 kiện ⇒ trang tải lại danh sách */
  onSaved: () => void;
};

export function DayEntriesModal({ factoryId, date, cas, isCaLocked, onClose, onSaved }: Props) {
  // Chuỗi cố định cho phụ thuộc effect: trang cha dựng mảng mới mỗi lần vẽ
  const caKey = cas.join(",");
  const [rows, setRows] = useState<ShiftHistoryEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ShiftHistoryEntry | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const token = (await getFreshAuthSession())?.access_token ?? null;
      const lists = await Promise.all(caKey.split(",").map((ca) => loadShiftHistory(token, factoryId, date, ca)));
      setRows(lists.flat().filter((r) => r.isOven));
      setLoadError(null);
    } catch (err) {
      setLoadError(getErrorMessage(err, "Không tải được danh sách kiện."));
    }
  }, [caKey, date, factoryId]);
  useEffect(() => {
    const h = setTimeout(() => void load(), 0);
    return () => clearTimeout(h);
  }, [load]);

  const save = async (input: EntryEditInput) => {
    if (!editing) return;
    setSaving(true);
    setError(null);
    try {
      const r = await saveEntryEdit(factoryId, editing, input);
      if (!r.success) return setError(r.error);
      setEditing(null);
      onSaved();
      void load();
    } catch (err) {
      setError(getErrorMessage(err, "Không lưu được."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <ModalShell
        title={(
          <div>
            <h3 className="font-extrabold text-slate-800">Sửa thông tin kiện ngày {date.split("-").reverse().join("/")}</h3>
            <p className="mt-0.5 text-xs font-normal text-slate-500">Sửa được ca, bọc, pallet, nắp, chỉ thị, thảm, ghi chú của kiện đã qua lò sấy, tới khi ca được phê duyệt.</p>
          </div>
        )}
        onClose={() => { if (!editing) onClose(); }}
        maxWidth="3xl"
        bodyClassName="p-0"
      >
        {loadError ? (
          <ListState kind="error" message={loadError} onRetry={() => void load()} />
        ) : !rows ? (
          <ListState kind="loading" />
        ) : !rows.length ? (
          <ListState kind="empty" message="Ngày này chưa có kiện nào qua lò sấy." />
        ) : (
          <div className="space-y-4 p-4">
            {cas.map((ca) => {
              const list = rows.filter((r) => r.ca === ca);
              if (!list.length) return null;
              return (
                <section key={ca}>
                  <div className="mb-1.5 flex items-center gap-2 text-sm font-extrabold text-mod-800">
                    Ca {ca}
                    {isCaLocked(ca) && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-700"><Lock size={11} /> Đã phê duyệt</span>}
                  </div>
                  <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                    {list.map((r) => (
                      <li key={r.transactionId} className="flex items-center gap-3 px-3 py-2">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold text-slate-800">{r.maLo} · {r.kienLetters} <span className="font-semibold text-slate-500 tabular-nums">{r.soBanh} bành</span></div>
                          <div className="truncate text-xs text-slate-500">{[r.boc, r.pallet?.join(", "), `Quét: ${r.nguoiNhap}`].filter(Boolean).join(" · ")}</div>
                        </div>
                        {r.canEdit && <RowAction kind="edit" label={`Sửa kiện ${r.maLo} ${r.kienLetters}`} onClick={() => { setError(null); setEditing(r); }} />}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </ModalShell>
      {editing && (
        <EditEntryModal
          key={editing.transactionId} tt={tt} lang="vi" caLabel={(c) => `Ca ${c}`} factoryId={factoryId} entry={editing} isAdmin={false}
          saving={saving} error={error} onCancel={() => { if (!saving) setEditing(null); }} onSave={(input) => void save(input)}
        />
      )}
    </>
  );
}
