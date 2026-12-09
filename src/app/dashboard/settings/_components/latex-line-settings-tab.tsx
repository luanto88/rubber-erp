"use client"
// Cài đặt → Cấu hình nhà máy → Dây chuyền Mủ nước: ngưỡng kiểm hồ + Parem cấp 1 theo phiên bản.

import { useCallback, useEffect, useMemo, useState } from "react"
import { Plus, Save, Trash2 } from "lucide-react"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { fmt2, parseDecimal, toInputText } from "@/lib/latex/num"
import type { ParemGroup, ParemVersion } from "@/lib/latex/parem"
import {
  DEFAULT_LATEX_SETTINGS,
  deleteParemVersion,
  loadLatexSettings,
  loadParemVersions,
  saveLatexSettings,
  saveParemVersion,
  type LatexLineSettings,
} from "@/lib/latex/tanks-client"

const inputCls = "h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm outline-none focus:border-mod-600 disabled:bg-slate-50"
const cellCls = "h-8 w-20 rounded-lg border border-slate-300 bg-white px-2 text-right text-sm outline-none focus:border-mod-600 disabled:bg-slate-50 disabled:text-slate-600"
const fmtDate = (v: string) => v.split("-").reverse().join("/")

type PhDraft = { nhom: ParemGroup; tu: string; den: string; v: string }
type FoDraft = { nhom: ParemGroup; tu: string; den: string; v: string }
type VersionDraft = {
  id: string; isNew: boolean; ap_dung_tu: string; ghi_chu: string
  drcL: string; drcCv: string; drcTol: string; phTol: string; tgttTol: string; foTol: string
  ph: PhDraft[]; fo: FoDraft[]
}

const toDraft = (v: ParemVersion, isNew = false): VersionDraft => ({
  id: v.id, isNew, ap_dung_tu: isNew ? getFactoryTodayISO() : v.ap_dung_tu, ghi_chu: isNew ? "" : v.ghi_chu || "",
  drcL: toInputText(v.drc_muc_tieu_l), drcCv: toInputText(v.drc_muc_tieu_cv), drcTol: toInputText(v.drc_dung_sai),
  phTol: toInputText(v.ph_dung_sai), tgttTol: toInputText(v.tgtt_dung_sai_gio), foTol: toInputText(v.formic_dung_sai, 3),
  ph: v.ph_rows.map((r) => ({ nhom: r.nhom, tu: toInputText(r.tgtt_tu), den: toInputText(r.tgtt_den), v: toInputText(r.ph_dd) })),
  fo: v.formic_rows.map((r) => ({ nhom: r.nhom, tu: toInputText(r.ph_tu), den: toInputText(r.ph_den), v: toInputText(r.c_pct, 3) })),
})

export function LatexLineSettingsTab({ factoryId, canManage, userId }: { factoryId: string; canManage: boolean; userId: string | null }) {
  const [settings, setSettings] = useState<Record<keyof LatexLineSettings, string>>({ drc_lech_max: "", he_so_lit_kg: "", qk_lech_pct: "", lp152_dung_sai: "" })
  const [versions, setVersions] = useState<ParemVersion[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [draft, setDraft] = useState<VersionDraft | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [s, v] = await Promise.all([loadLatexSettings(factoryId), loadParemVersions(factoryId)])
      setSettings({
        drc_lech_max: toInputText(s.drc_lech_max), he_so_lit_kg: toInputText(s.he_so_lit_kg, 4),
        qk_lech_pct: toInputText(s.qk_lech_pct), lp152_dung_sai: toInputText(s.lp152_dung_sai),
      })
      setVersions(v)
      setSelected((cur) => cur && v.some((x) => x.id === cur) ? cur : v[0]?.id ?? null)
    } finally {
      setLoading(false)
    }
  }, [factoryId])
  useEffect(() => { void load() }, [load])

  const latestId = versions[0]?.id ?? null
  const current = useMemo(() => versions.find((v) => v.id === selected) || null, [versions, selected])
  useEffect(() => { setDraft(current ? toDraft(current) : null) }, [current])
  const editable = canManage && !!draft && (draft.isNew || draft.id === latestId)

  const saveSettings = async () => {
    const vals = {} as LatexLineSettings
    for (const k of Object.keys(DEFAULT_LATEX_SETTINGS) as (keyof LatexLineSettings)[]) {
      const n = parseDecimal(settings[k])
      if (n == null || n < 0 || (k === "he_so_lit_kg" && n <= 0)) { setMsg({ ok: false, text: "Kiểm tra lại các ngưỡng (số không âm)." }); return }
      vals[k] = n
    }
    setSaving(true); setMsg(null)
    try { await saveLatexSettings(factoryId, vals, userId); setMsg({ ok: true, text: "Đã lưu ngưỡng." }) }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }) }
    finally { setSaving(false) }
  }

  const saveVersion = async () => {
    if (!draft) return
    const n = (v: string) => parseDecimal(v)
    const heads = [draft.drcL, draft.drcCv, draft.drcTol, draft.phTol, draft.tgttTol, draft.foTol].map(n)
    if (!draft.ap_dung_tu || heads.some((x) => x == null || x < 0)) { setMsg({ ok: false, text: "Nhập đủ ngày áp dụng và các dung sai." }); return }
    const ph = draft.ph.map((r) => ({ nhom: r.nhom, tgtt_tu: n(r.tu), tgtt_den: r.den.trim() ? n(r.den) : null, ph_dd: n(r.v) }))
    const fo = draft.fo.map((r) => ({ nhom: r.nhom, ph_tu: n(r.tu), ph_den: r.den.trim() ? n(r.den) : null, c_pct: n(r.v) }))
    if (ph.some((r) => r.tgtt_tu == null || r.ph_dd == null || (r.tgtt_den != null && r.tgtt_den < (r.tgtt_tu as number)))
      || fo.some((r) => r.ph_tu == null || r.c_pct == null || (r.ph_den != null && r.ph_den <= (r.ph_tu as number)))) {
      setMsg({ ok: false, text: "Dòng bảng Parem chưa hợp lệ (thiếu số hoặc khoảng ngược)." }); return
    }
    setSaving(true); setMsg(null)
    try {
      const id = await saveParemVersion(factoryId, {
        id: draft.id, ap_dung_tu: draft.ap_dung_tu, ghi_chu: draft.ghi_chu.trim() || null,
        drc_muc_tieu_l: heads[0] as number, drc_muc_tieu_cv: heads[1] as number, drc_dung_sai: heads[2] as number,
        ph_dung_sai: heads[3] as number, tgtt_dung_sai_gio: heads[4] as number, formic_dung_sai: heads[5] as number,
        ph_rows: ph as ParemVersion["ph_rows"], formic_rows: fo as ParemVersion["formic_rows"],
      }, draft.isNew, userId)
      setSelected(id)
      setMsg({ ok: true, text: "Đã lưu Parem cấp 1." })
      await load()
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }) }
    finally { setSaving(false) }
  }

  const removeVersion = async () => {
    if (!draft || draft.isNew || versions.length <= 1) return
    if (!window.confirm(`Xoá phiên bản áp dụng từ ${fmtDate(draft.ap_dung_tu)}?`)) return
    setSaving(true)
    try { await deleteParemVersion(factoryId, draft.id); setSelected(null); await load() }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }) }
    finally { setSaving(false) }
  }

  if (loading) return <p className="py-8 text-center text-sm text-slate-500">Đang tải...</p>

  const patch = (p: Partial<VersionDraft>) => setDraft((d) => (d ? { ...d, ...p } : d))
  const groupTable = (kind: "ph" | "fo", nhom: ParemGroup) => {
    const list = draft ? (draft[kind] as (PhDraft | FoDraft)[]) : []
    const idxs = list.map((r, i) => ({ r, i })).filter((x) => x.r.nhom === nhom)
    const setRow = (i: number, p: Partial<PhDraft>) => patch({ [kind]: list.map((r, j) => (j === i ? { ...r, ...p } : r)) } as Partial<VersionDraft>)
    return (
      <div>
        <p className="mb-1 text-xs font-bold text-slate-600">{nhom === "CV" ? "CV50 / CV60" : "L, 3L, 5, 5S"}</p>
        <table className="enterprise-table dense">
          <thead><tr><th>{kind === "ph" ? "TGTT từ (giờ)" : "pH từ"}</th><th>{kind === "ph" ? "đến" : "đến (dưới)"}</th><th className="text-right">{kind === "ph" ? "pH đđ" : "C% formic"}</th>{editable && <th />}</tr></thead>
          <tbody>
            {idxs.map(({ r, i }) => (
              <tr key={i}>
                <td><input className={cellCls} disabled={!editable} value={r.tu} onChange={(e) => setRow(i, { tu: e.target.value })} /></td>
                <td><input className={cellCls} disabled={!editable} value={r.den} placeholder="trở lên" onChange={(e) => setRow(i, { den: e.target.value })} /></td>
                <td className="text-right"><input className={cellCls} disabled={!editable} value={r.v} onChange={(e) => setRow(i, { v: e.target.value })} /></td>
                {editable && <td><button type="button" onClick={() => patch({ [kind]: list.filter((_, j) => j !== i) } as Partial<VersionDraft>)} className="rounded p-1 text-red-600 hover:bg-red-50"><Trash2 size={13} /></button></td>}
              </tr>
            ))}
          </tbody>
        </table>
        {editable && <button type="button" onClick={() => patch({ [kind]: [...list, { nhom, tu: "", den: "", v: "" }] } as Partial<VersionDraft>)}
          className="mt-1 flex items-center gap-1 text-xs font-bold text-brand-700 hover:underline"><Plus size={12} /> Thêm dòng</button>}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {msg && <div className={`rounded-xl px-3 py-2 text-sm font-semibold ${msg.ok ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>{msg.text}</div>}

      <section className="rounded-2xl border border-slate-200 p-4">
        <h3 className="mb-3 text-sm font-black text-slate-800">Ngưỡng kiểm hồ</h3>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {([
            ["drc_lech_max", "Lệch DRC NM – QLCL tối đa (%)"],
            ["he_so_lit_kg", "Hệ số lít → kg (QK hồ)"],
            ["qk_lech_pct", "Lệch QK xe / QK hồ cảnh báo (%)"],
            ["lp152_dung_sai", "Dung sai LP152 (g/tấn)"],
          ] as [keyof LatexLineSettings, string][]).map(([k, label]) => (
            <label key={k} className="block"><span className="mb-1 block text-xs font-bold text-slate-600">{label}</span>
              <input inputMode="decimal" disabled={!canManage} value={settings[k]} onChange={(e) => setSettings((s) => ({ ...s, [k]: e.target.value }))} className={inputCls} /></label>
          ))}
        </div>
        {canManage && <div className="mt-3 flex justify-end"><button onClick={() => void saveSettings()} disabled={saving}
          className="flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-60"><Save size={14} /> Lưu ngưỡng</button></div>}
      </section>

      <section className="rounded-2xl border border-slate-200 p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h3 className="mr-auto text-sm font-black text-slate-800">Parem cấp 1</h3>
          {versions.map((v) => (
            <button key={v.id} onClick={() => setSelected(v.id)}
              className={`rounded-lg border px-3 py-1 text-xs font-bold ${selected === v.id && !draft?.isNew ? "border-mod-600 bg-mod-600 text-white" : "border-slate-300 text-slate-600"}`}>
              Từ {fmtDate(v.ap_dung_tu)}{v.id === latestId ? " · hiện hành" : ""}
            </button>
          ))}
          {canManage && current && !draft?.isNew && (
            <button onClick={() => setDraft(toDraft(versions[0], true))} className="flex items-center gap-1 rounded-lg border border-dashed border-mod-600 px-3 py-1 text-xs font-bold text-mod-800"><Plus size={12} /> Phiên bản mới</button>
          )}
        </div>
        {!draft ? <p className="text-sm text-slate-500">Chưa có Parem cấp 1 — chạy migration 20261252.</p> : (
          <div className="space-y-4">
            {!editable && <p className="text-xs text-slate-500">Bản cũ chỉ xem. Muốn thay đổi: tạo phiên bản mới (chép từ bản hiện hành).</p>}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <label className="block"><span className="mb-1 block text-xs font-bold text-slate-600">Áp dụng từ ngày</span>
                <input type="date" disabled={!editable} value={draft.ap_dung_tu} onChange={(e) => patch({ ap_dung_tu: e.target.value })} className={inputCls} /></label>
              <label className="col-span-1 block md:col-span-3"><span className="mb-1 block text-xs font-bold text-slate-600">Ghi chú</span>
                <input disabled={!editable} value={draft.ghi_chu} onChange={(e) => patch({ ghi_chu: e.target.value })} className={inputCls} /></label>
              {([
                ["drcL", "DRC mục tiêu L (%)"], ["drcCv", "DRC mục tiêu CV (%)"], ["drcTol", "Dung sai DRC (±)"],
                ["phTol", "Dung sai pH đđ (±)"], ["tgttTol", "Dung sai TGTT (± giờ)"], ["foTol", "Dung sai C% formic (±)"],
              ] as [keyof VersionDraft, string][]).map(([k, label]) => (
                <label key={k} className="block"><span className="mb-1 block text-xs font-bold text-slate-600">{label}</span>
                  <input inputMode="decimal" disabled={!editable} value={String(draft[k])} onChange={(e) => patch({ [k]: e.target.value } as Partial<VersionDraft>)} className={inputCls} /></label>
              ))}
            </div>
            <div>
              <p className="mb-2 text-xs font-black uppercase text-slate-500">Thời gian thành thục → pH đánh đông</p>
              <div className="flex flex-wrap gap-6">{groupTable("ph", "L")}{groupTable("ph", "CV")}</div>
            </div>
            <div>
              <p className="mb-2 text-xs font-black uppercase text-slate-500">pH hồ trước đánh đông → C% acid formic 85% <span className="font-semibold normal-case text-slate-400">(CV dùng pH có HAS, nhóm L dùng pH đầu)</span></p>
              <div className="flex flex-wrap gap-6">{groupTable("fo", "L")}{groupTable("fo", "CV")}</div>
            </div>
            {editable && (
              <div className="flex justify-end gap-2">
                {draft.isNew && <button onClick={() => setDraft(current ? toDraft(current) : null)} className="rounded-xl px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100">Huỷ</button>}
                {!draft.isNew && versions.length > 1 && <button onClick={() => void removeVersion()} disabled={saving} className="rounded-xl px-4 py-2 text-sm font-bold text-red-600 hover:bg-red-50">Xoá phiên bản</button>}
                <button onClick={() => void saveVersion()} disabled={saving}
                  className="flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-60"><Save size={14} /> Lưu Parem</button>
              </div>
            )}
            <p className="text-[11px] text-slate-400">DRC mục tiêu hiện hành: L {fmt2(parseDecimal(draft.drcL))} · CV {fmt2(parseDecimal(draft.drcCv))}. Ngoài khung chỉ cảnh báo, không chặn lưu hồ.</p>
          </div>
        )}
      </section>
    </div>
  )
}
