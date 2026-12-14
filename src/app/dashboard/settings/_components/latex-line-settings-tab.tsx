"use client"
// Cài đặt → Cấu hình nhà máy → Dây chuyền Mủ nước:
// 2 khối danh sách phiên bản (Ngưỡng kiểm hồ + pH đầu | Parem cấp 1) dạng bảng + dòng xổ.
// Bản hiện hành (mới nhất) sửa được, bản cũ chỉ xem, "Phiên bản mới" chép từ bản hiện hành.

import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import { Plus, Save, Trash2 } from "lucide-react"
import { ExpandableRow, ExpandHeaderCell } from "@/app/dashboard/_components/doc-ui/expandable-row"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { supabase } from "@/lib/supabase"
import { loadGradeConfig } from "@/lib/product-grade-client"
import { resolveFactoryPrefix } from "@/lib/product-grade"
import { getLoaiCSRByDayChuyen } from "@/lib/product-lot-config"
import { LINE_MU_NUOC } from "@/lib/storage-status"
import { fmt2, parseDecimal, toInputText, toFixedInputText } from "@/lib/latex/num"
import type { ParemGroup, ParemVersion } from "@/lib/latex/parem"
import {
  DEFAULT_NH3_CAP_LIT,
  DEFAULT_THRESHOLD_VERSION,
  findDuplicatePhDauCsr,
  isValidPh,
  normalizeCsrCode,
  pickTscFactor,
  TSC_GROUP_LABEL,
  TSC_GROUPS,
  type PhDauRuleRow,
  type ThresholdVersion,
  type TscFactors,
  type TscGroup,
  type TscKind,
} from "@/lib/latex/settings-version"
import type { ChemicalSlotCode, LatexChemicalConfig } from "@/lib/latex/chemicals"
import {
  deleteParemVersion,
  deleteThresholdVersion,
  loadInventoryWarehousesAndItems,
  loadLatexChemicalConfig,
  loadParemVersions,
  loadThresholdVersions,
  saveLatexChemicalConfig,
  saveParemVersion,
  saveThresholdVersion,
  type InvItemLite,
  type InvWarehouseLite,
} from "@/lib/latex/tanks-client"

const inputCls = "h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm outline-none focus:border-mod-600 disabled:bg-slate-50 disabled:text-slate-600"
const cellCls = "h-8 w-20 rounded-lg border border-slate-300 bg-white px-2 text-right text-sm outline-none focus:border-mod-600 disabled:bg-slate-50 disabled:text-slate-600"
const fmtDate = (v: string) => (v ? v.split("-").reverse().join("/") : "—")
const BASE_CSR_CODES = ["L", "3L", "5", "5S", "10L", "CV50", "CV60"]

// ─── Draft types ──────────────────────────────────────────────────────────────
type PhDauDraft = { csr_codes: string[]; phMin: string; phSauHasMin: string; allowNh3: boolean }
type ThresholdDraft = {
  id: string
  isNew: boolean
  ap_dung_tu: string
  ghi_chu: string
  drcLech: string
  heSo: string
  qkLech: string
  lpTol: string
  hasRate: string
  metaRate: string
  nh3Cap: string
  /** Hệ số TSC → DRC dạng chuỗi nhập: tsc[kind][group] */
  tsc: Record<TscKind, Record<TscGroup, string>>
  phRows: PhDauDraft[]
}

const toThresholdDraft = (v: ThresholdVersion, isNew = false): ThresholdDraft => ({
  id: isNew ? "__new__" : v.id,
  isNew,
  ap_dung_tu: isNew ? getFactoryTodayISO() : v.ap_dung_tu,
  ghi_chu: isNew ? "" : v.ghi_chu || "",
  drcLech: toInputText(v.drc_lech_max),
  heSo: toInputText(v.he_so_lit_kg, 4),
  qkLech: toInputText(v.qk_lech_pct),
  lpTol: toInputText(v.lp152_dung_sai),
  hasRate: toInputText(v.has_kg_per_tan ?? 1.5, 2),
  metaRate: toInputText(v.meta_kg_per_tan ?? 0.1, 2),
  nh3Cap: toInputText(v.nh3_cap_mac_dinh_lit ?? DEFAULT_NH3_CAP_LIT, 2),
  tsc: {
    xe: { nt: toInputText(pickTscFactor(v, "nt", "xe"), 4), tm: toInputText(pickTscFactor(v, "tm", "xe"), 4), gc: toInputText(pickTscFactor(v, "gc", "xe"), 4) },
    ho: { nt: toInputText(pickTscFactor(v, "nt", "ho"), 4), tm: toInputText(pickTscFactor(v, "tm", "ho"), 4), gc: toInputText(pickTscFactor(v, "gc", "ho"), 4) },
  },
  phRows: (v.ph_dau_rows || []).map((r) => ({
    csr_codes: r.csr_codes.map(normalizeCsrCode).filter(Boolean),
    phMin: toFixedInputText(r.ph_min, 2),
    phSauHasMin: r.ph_sau_has_min == null ? "" : toFixedInputText(r.ph_sau_has_min, 2),
    allowNh3: r.cho_bo_sung_nh3,
  })),
})

type PhDraft = { nhom: ParemGroup; tu: string; den: string; v: string }
type FoDraft = { nhom: ParemGroup; tu: string; den: string; v: string }
type ParemDraft = {
  id: string
  isNew: boolean
  ap_dung_tu: string
  ghi_chu: string
  drcL: string
  drcCv: string
  drcTol: string
  phTol: string
  tgttTol: string
  foTol: string
  ph: PhDraft[]
  fo: FoDraft[]
}

const toParemDraft = (v: ParemVersion, isNew = false): ParemDraft => ({
  id: isNew ? "__new__" : v.id,
  isNew,
  ap_dung_tu: isNew ? getFactoryTodayISO() : v.ap_dung_tu,
  ghi_chu: isNew ? "" : v.ghi_chu || "",
  drcL: toInputText(v.drc_muc_tieu_l),
  drcCv: toInputText(v.drc_muc_tieu_cv),
  drcTol: toInputText(v.drc_dung_sai),
  phTol: toInputText(v.ph_dung_sai),
  tgttTol: toInputText(v.tgtt_dung_sai_gio),
  foTol: toInputText(v.formic_dung_sai, 3),
  ph: v.ph_rows.map((r) => ({ nhom: r.nhom, tu: toInputText(r.tgtt_tu), den: toInputText(r.tgtt_den), v: toFixedInputText(r.ph_dd, 2) })),
  fo: v.formic_rows.map((r) => ({ nhom: r.nhom, tu: toInputText(r.ph_tu), den: toInputText(r.ph_den), v: toInputText(r.c_pct, 3) })),
})

export function LatexLineSettingsTab({ factoryId, canManage, userId }: { factoryId: string; canManage: boolean; userId: string | null }) {
  const [thVersions, setThVersions] = useState<ThresholdVersion[]>([])
  const [thExpanded, setThExpanded] = useState<string | null>(null)
  const [thDraft, setThDraft] = useState<ThresholdDraft | null>(null)

  const [paVersions, setPaVersions] = useState<ParemVersion[]>([])
  const [paExpanded, setPaExpanded] = useState<string | null>(null)
  const [paDraft, setPaDraft] = useState<ParemDraft | null>(null)

  const [chemConfig, setChemConfig] = useState<LatexChemicalConfig | null>(null)
  const [chemCInputs, setChemCInputs] = useState<Record<string, string>>({})
  const [warehouses, setWarehouses] = useState<InvWarehouseLite[]>([])
  const [invItems, setInvItems] = useState<InvItemLite[]>([])

  const [csrCodes, setCsrCodes] = useState<string[]>(BASE_CSR_CODES)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [th, pa, chem, inv] = await Promise.all([
        loadThresholdVersions(factoryId),
        loadParemVersions(factoryId),
        loadLatexChemicalConfig(factoryId),
        loadInventoryWarehousesAndItems(factoryId).catch(() => ({ warehouses: [], items: [] })),
      ])
      setThVersions(th)
      setPaVersions(pa)
      setChemConfig(chem)
      const cMap: Record<string, string> = {}
      for (const s of chem.slots) cMap[s.slot_code] = s.default_c_pct == null ? "" : toInputText(s.default_c_pct)
      setChemCInputs(cMap)
      setWarehouses(inv.warehouses)
      setInvItems(inv.items)
      setThExpanded((cur) => (cur && th.some((x) => x.id === cur) ? cur : th[0]?.id ?? null))
      setPaExpanded((cur) => (cur && pa.some((x) => x.id === cur) ? cur : pa[0]?.id ?? null))
    } finally {
      setLoading(false)
    }
  }, [factoryId])
  useEffect(() => { void load() }, [load])

  useEffect(() => {
    let alive = true
    void (async () => {
      const [grade, { data: f }] = await Promise.all([
        loadGradeConfig(factoryId),
        supabase.from("factories").select("prefix,name").eq("id", factoryId).maybeSingle(),
      ])
      if (!alive) return
      const prefix = resolveFactoryPrefix((f as { prefix?: string } | null)?.prefix, (f as { name?: string } | null)?.name)
      const list = getLoaiCSRByDayChuyen(LINE_MU_NUOC, prefix, grade).map(normalizeCsrCode).filter(Boolean)
      const merged = [...new Set([...BASE_CSR_CODES, ...list])]
      setCsrCodes(merged)
    })().catch(() => {})
    return () => { alive = false }
  }, [factoryId])

  const latestThId = thVersions[0]?.id ?? null
  const latestPaId = paVersions[0]?.id ?? null

  const activeTh = useMemo(() => thVersions.find((v) => v.id === thExpanded) || null, [thVersions, thExpanded])
  useEffect(() => {
    if (thDraft?.isNew) return
    setThDraft(activeTh ? toThresholdDraft(activeTh) : null)
  }, [activeTh, thDraft?.isNew])

  const activePa = useMemo(() => paVersions.find((v) => v.id === paExpanded) || null, [paVersions, paExpanded])
  useEffect(() => {
    if (paDraft?.isNew) return
    setPaDraft(activePa ? toParemDraft(activePa) : null)
  }, [activePa, paDraft?.isNew])

  const thEditable = canManage && !!thDraft && (thDraft.isNew || thDraft.id === latestThId)
  const paEditable = canManage && !!paDraft && (paDraft.isNew || paDraft.id === latestPaId)

  // ─── Actions: Ngưỡng kiểm hồ ────────────────────────────────────────────────
  const startNewThreshold = () => {
    const base = thVersions[0] || DEFAULT_THRESHOLD_VERSION
    setThDraft(toThresholdDraft(base, true))
    setThExpanded("__new__")
    setMsg(null)
  }

  const toggleThRow = (id: string) => {
    if (thDraft?.isNew && id !== "__new__") setThDraft(null)
    setThExpanded((cur) => (cur === id ? null : id))
  }

  const saveThreshold = async () => {
    if (!thDraft) return
    const drc = parseDecimal(thDraft.drcLech)
    const heSo = parseDecimal(thDraft.heSo)
    const qk = parseDecimal(thDraft.qkLech)
    const lp = parseDecimal(thDraft.lpTol)
    const hasRate = parseDecimal(thDraft.hasRate)
    const metaRate = parseDecimal(thDraft.metaRate)
    const nh3Cap = parseDecimal(thDraft.nh3Cap)
    const tscF: TscFactors = { xe: { nt: 0, tm: 0, gc: 0 }, ho: { nt: 0, tm: 0, gc: 0 } }
    for (const kind of ["xe", "ho"] as TscKind[]) {
      for (const g of TSC_GROUPS) {
        const n = parseDecimal(thDraft.tsc[kind][g])
        if (n == null || n <= 0 || n > 2) {
          setMsg({ ok: false, text: `Hệ số TSC → DRC (${kind === "xe" ? "xe" : "hồ"} · ${TSC_GROUP_LABEL[g]}) phải lớn hơn 0 và tối đa 2.` })
          return
        }
        tscF[kind][g] = n
      }
    }
    if (nh3Cap == null || nh3Cap < 0) {
      setMsg({ ok: false, text: "NH3 cấp mặc định / xe không hợp lệ." })
      return
    }
    if (!thDraft.ap_dung_tu || drc == null || drc < 0 || heSo == null || heSo <= 0 || qk == null || qk < 0 || lp == null || lp < 0 || hasRate == null || hasRate < 0 || metaRate == null || metaRate < 0) {
      setMsg({ ok: false, text: "Kiểm tra lại ngày áp dụng và các ngưỡng kiểm hồ (số hợp lệ, hệ số > 0, HAS / Meta ≥ 0)." })
      return
    }
    const phRows: PhDauRuleRow[] = []
    for (const r of thDraft.phRows) {
      const codes = [...new Set(r.csr_codes.map(normalizeCsrCode).filter(Boolean))]
      if (codes.length === 0) {
        setMsg({ ok: false, text: "Mỗi dòng pH đầu phải chọn ít nhất 1 chủng loại (hoặc xoá dòng trống)." })
        return
      }
      const phMin = parseDecimal(r.phMin)
      const phHas = r.phSauHasMin.trim() ? parseDecimal(r.phSauHasMin) : null
      if (!isValidPh(phMin) || (r.phSauHasMin.trim() && !isValidPh(phHas))) {
        setMsg({ ok: false, text: `Giá trị pH của nhóm ${codes.join(", ")} phải trong khoảng 1 – 14.` })
        return
      }
      if (phHas != null && phMin != null && phHas > phMin + 1e-9) {
        setMsg({ ok: false, text: `Nhóm ${codes.join(", ")}: pH sau HAS (${phHas}) không được cao hơn pH đầu (${phMin}).` })
        return
      }
      phRows.push({ csr_codes: codes, ph_min: phMin as number, ph_sau_has_min: phHas, cho_bo_sung_nh3: r.allowNh3 })
    }
    const dups = findDuplicatePhDauCsr(phRows)
    if (dups.length > 0) {
      setMsg({ ok: false, text: `Chủng loại ${dups.join(", ")} đang xuất hiện ở hơn 1 dòng pH đầu — mỗi mã chỉ thuộc 1 dòng.` })
      return
    }
    setSaving(true)
    setMsg(null)
    try {
      const savedId = await saveThresholdVersion(
        factoryId,
        {
          id: thDraft.id,
          ap_dung_tu: thDraft.ap_dung_tu,
          ghi_chu: thDraft.ghi_chu.trim() || null,
          drc_lech_max: drc,
          he_so_lit_kg: heSo,
          qk_lech_pct: qk,
          lp152_dung_sai: lp,
          has_kg_per_tan: hasRate,
          meta_kg_per_tan: metaRate,
          tsc_he_so: tscF,
          nh3_cap_mac_dinh_lit: nh3Cap,
          ph_dau_rows: phRows,
        },
        thDraft.isNew,
        userId,
      )
      setThDraft(null)
      setThExpanded(savedId)
      setMsg({ ok: true, text: "Đã lưu phiên bản ngưỡng kiểm hồ." })
      await load()
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    } finally {
      setSaving(false)
    }
  }

  const removeThreshold = async (v: ThresholdVersion) => {
    if (thVersions.length <= 1) return
    if (!window.confirm(`Xoá phiên bản ngưỡng áp dụng từ ${fmtDate(v.ap_dung_tu)}?`)) return
    setSaving(true)
    setMsg(null)
    try {
      await deleteThresholdVersion(factoryId, v.id)
      setThDraft(null)
      setThExpanded(null)
      setMsg({ ok: true, text: "Đã xoá phiên bản ngưỡng." })
      await load()
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    } finally {
      setSaving(false)
    }
  }

  // ─── Actions: Parem cấp 1 ───────────────────────────────────────────────────
  const startNewParem = () => {
    if (!paVersions[0]) return
    setPaDraft(toParemDraft(paVersions[0], true))
    setPaExpanded("__new__")
    setMsg(null)
  }

  const togglePaRow = (id: string) => {
    if (paDraft?.isNew && id !== "__new__") setPaDraft(null)
    setPaExpanded((cur) => (cur === id ? null : id))
  }

  const saveParem = async () => {
    if (!paDraft) return
    const n = (v: string) => parseDecimal(v)
    const heads = [paDraft.drcL, paDraft.drcCv, paDraft.drcTol, paDraft.phTol, paDraft.tgttTol, paDraft.foTol].map(n)
    if (!paDraft.ap_dung_tu || heads.some((x) => x == null || x < 0)) {
      setMsg({ ok: false, text: "Nhập đủ ngày áp dụng và các dung sai Parem." })
      return
    }
    const ph = paDraft.ph.map((r) => ({ nhom: r.nhom, tgtt_tu: n(r.tu), tgtt_den: r.den.trim() ? n(r.den) : null, ph_dd: n(r.v) }))
    const fo = paDraft.fo.map((r) => ({ nhom: r.nhom, ph_tu: n(r.tu), ph_den: r.den.trim() ? n(r.den) : null, c_pct: n(r.v) }))
    if (
      ph.some((r) => r.tgtt_tu == null || !isValidPh(r.ph_dd) || (r.tgtt_den != null && r.tgtt_den < (r.tgtt_tu as number))) ||
      fo.some((r) => !isValidPh(r.ph_tu) || r.c_pct == null || (r.ph_den != null && (!isValidPh(r.ph_den) || r.ph_den <= (r.ph_tu as number))))
    ) {
      setMsg({ ok: false, text: "Dòng bảng Parem chưa hợp lệ (pH phải trong khoảng 1 – 14, không để khoảng ngược)." })
      return
    }
    setSaving(true)
    setMsg(null)
    try {
      const id = await saveParemVersion(
        factoryId,
        {
          id: paDraft.id,
          ap_dung_tu: paDraft.ap_dung_tu,
          ghi_chu: paDraft.ghi_chu.trim() || null,
          drc_muc_tieu_l: heads[0] as number,
          drc_muc_tieu_cv: heads[1] as number,
          drc_dung_sai: heads[2] as number,
          ph_dung_sai: heads[3] as number,
          tgtt_dung_sai_gio: heads[4] as number,
          formic_dung_sai: heads[5] as number,
          ph_rows: ph as ParemVersion["ph_rows"],
          formic_rows: fo as ParemVersion["formic_rows"],
        },
        paDraft.isNew,
        userId,
      )
      setPaDraft(null)
      setPaExpanded(id)
      setMsg({ ok: true, text: "Đã lưu Parem cấp 1." })
      await load()
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    } finally {
      setSaving(false)
    }
  }

  const removeParem = async (v: ParemVersion) => {
    if (paVersions.length <= 1) return
    if (!window.confirm(`Xoá phiên bản Parem áp dụng từ ${fmtDate(v.ap_dung_tu)}?`)) return
    setSaving(true)
    setMsg(null)
    try {
      await deleteParemVersion(factoryId, v.id)
      setPaDraft(null)
      setPaExpanded(null)
      setMsg({ ok: true, text: "Đã xoá phiên bản Parem." })
      await load()
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    } finally {
      setSaving(false)
    }
  }

  const saveChemConfig = async () => {
    if (!chemConfig) return
    const nextSlots = chemConfig.slots.map((s) => {
      const raw = (chemCInputs[s.slot_code] ?? "").trim()
      const cVal = raw ? parseDecimal(raw) : null
      return { ...s, default_c_pct: cVal }
    })
    if (nextSlots.some((s) => s.default_c_pct != null && (s.default_c_pct <= 0 || s.default_c_pct > 100))) {
      setMsg({ ok: false, text: "Nồng độ C% mặc định phải trong khoảng (0 – 100]." })
      return
    }
    setSaving(true)
    setMsg(null)
    try {
      await saveLatexChemicalConfig(factoryId, { ...chemConfig, slots: nextSlots }, userId)
      setMsg({ ok: true, text: "Đã lưu cấu hình hóa chất tổ đánh đông." })
      await load()
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    } finally {
      setSaving(false)
    }
  }

  const patchSlot = (code: ChemicalSlotCode, patch: Partial<LatexChemicalConfig["slots"][number]>) =>
    setChemConfig((cur) => (cur ? { ...cur, slots: cur.slots.map((s) => (s.slot_code === code ? { ...s, ...patch } : s)) } : cur))

  if (loading) return <p className="py-8 text-center text-sm text-slate-500">Đang tải...</p>

  // ─── Render chi tiết 1 phiên bản Ngưỡng kiểm hồ ─────────────────────────────
  const renderThresholdDetail = (d: ThresholdDraft, editable: boolean, origin: ThresholdVersion | null) => {
    const patchTh = (p: Partial<ThresholdDraft>) => setThDraft((cur) => (cur ? { ...cur, ...p } : cur))
    const usedElsewhere = (rowIdx: number) => {
      const set = new Set<string>()
      d.phRows.forEach((r, idx) => {
        if (idx !== rowIdx) r.csr_codes.forEach((c) => set.add(normalizeCsrCode(c)))
      })
      return set
    }
    const toggleCsr = (rowIdx: number, code: string) => {
      const norm = normalizeCsrCode(code)
      patchTh({
        phRows: d.phRows.map((r, i) => {
          if (i !== rowIdx) return r
          const has = r.csr_codes.includes(norm)
          return { ...r, csr_codes: has ? r.csr_codes.filter((c) => c !== norm) : [...r.csr_codes, norm] }
        }),
      })
    }
    const patchPhRow = (rowIdx: number, p: Partial<PhDauDraft>) =>
      patchTh({ phRows: d.phRows.map((r, i) => (i === rowIdx ? { ...r, ...p } : r)) })

    return (
      <div className="space-y-4">
        {!editable && <p className="text-xs text-slate-500">Phiên bản cũ chỉ xem. Muốn thay đổi từ ngày mới: bấm &quot;Phiên bản mới&quot;.</p>}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Áp dụng từ ngày</span>
            <input type="date" disabled={!editable} value={d.ap_dung_tu} onChange={(e) => patchTh({ ap_dung_tu: e.target.value })} className={inputCls} />
          </label>
          <label className="col-span-1 block md:col-span-3">
            <span className="mb-1 block text-xs font-bold text-slate-600">Ghi chú</span>
            <input disabled={!editable} value={d.ghi_chu} onChange={(e) => patchTh({ ghi_chu: e.target.value })} placeholder="VD: Điều chỉnh theo thông báo kỹ thuật..." className={inputCls} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Lệch DRC NM – QLCL tối đa (%)</span>
            <input inputMode="decimal" disabled={!editable} value={d.drcLech} onChange={(e) => patchTh({ drcLech: e.target.value })} className={inputCls} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Hệ số lít → kg (chỉ hồ cũ nhập DRC thẳng)</span>
            <input inputMode="decimal" disabled={!editable} value={d.heSo} onChange={(e) => patchTh({ heSo: e.target.value })} className={inputCls} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Lệch QK xe / QK hồ cảnh báo (%)</span>
            <input inputMode="decimal" disabled={!editable} value={d.qkLech} onChange={(e) => patchTh({ qkLech: e.target.value })} className={inputCls} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Dung sai cắt mạch (g/tấn)</span>
            <input inputMode="decimal" disabled={!editable} value={d.lpTol} onChange={(e) => patchTh({ lpTol: e.target.value })} className={inputCls} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Định mức HAS CV50/60 (kg/tấn)</span>
            <input inputMode="decimal" disabled={!editable} value={d.hasRate} onChange={(e) => patchTh({ hasRate: e.target.value })} className={inputCls} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Meta 10% (kg / tấn QK hồ)</span>
            <input inputMode="decimal" disabled={!editable} value={d.metaRate} onChange={(e) => patchTh({ metaRate: e.target.value })} className={inputCls} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">NH3 cấp mặc định / xe / ngày (lít)</span>
            <input inputMode="decimal" disabled={!editable} value={d.nh3Cap} onChange={(e) => patchTh({ nh3Cap: e.target.value })} className={inputCls} />
          </label>
        </div>

        <div>
          <p className="mb-2 text-xs font-black uppercase text-slate-500">
            Hệ số TSC → DRC
            <span className="ml-1 font-semibold normal-case text-slate-400">(DRC = gam còn lại sau đốt 10 g ÷ 10 × 100 × hệ số)</span>
          </p>
          <div className="overflow-x-auto">
            <table className="enterprise-table dense min-w-[480px]">
              <thead>
                <tr><th>Nguồn</th><th className="w-40 text-right">Xe mủ (tổ đánh đông)</th><th className="w-40 text-right">Hồ hỗn hợp</th></tr>
              </thead>
              <tbody>
                {TSC_GROUPS.map((g) => (
                  <tr key={g}>
                    <td className="font-semibold">{TSC_GROUP_LABEL[g]}</td>
                    {(["xe", "ho"] as TscKind[]).map((kind) => (
                      <td key={kind} className="text-right">
                        <input inputMode="decimal" disabled={!editable} value={d.tsc[kind][g]}
                          onChange={(e) => patchTh({ tsc: { ...d.tsc, [kind]: { ...d.tsc[kind], [g]: e.target.value } } })}
                          className="h-8 w-28 rounded-lg border border-slate-300 px-2 text-right text-sm outline-none focus:border-mod-600 disabled:bg-slate-50" />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-xs font-black uppercase text-slate-500">
              Quy định pH đầu & pH sau HAS tối thiểu theo chủng loại
              <span className="ml-1 font-semibold normal-case text-slate-400">(nhỏ hơn ⇒ cảnh báo vàng, không chặn lưu)</span>
            </p>
            {editable && (
              <button type="button" onClick={() => patchTh({ phRows: [...d.phRows, { csr_codes: [], phMin: "7,0", phSauHasMin: "", allowNh3: true }] })}
                className="flex items-center gap-1 text-xs font-bold text-brand-700 hover:underline">
                <Plus size={12} /> Thêm nhóm chủng loại
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="enterprise-table dense min-w-[680px]">
              <thead>
                <tr>
                  <th>Chủng loại (mỗi mã thuộc 1 dòng)</th>
                  <th className="w-32 text-right">pH đầu ≥</th>
                  <th className="w-36 text-right">pH sau HAS ≥</th>
                  <th className="w-40 text-center">Bổ sung NH3 10%</th>
                  {editable && <th className="w-10" />}
                </tr>
              </thead>
              <tbody>
                {d.phRows.map((r, idx) => {
                  const lockedCodes = usedElsewhere(idx)
                  const allChoices = [...new Set([...csrCodes, ...r.csr_codes])]
                  return (
                    <tr key={idx}>
                      <td>
                        <div className="flex flex-wrap gap-1.5">
                          {allChoices.map((code) => {
                            const selected = r.csr_codes.includes(code)
                            const taken = !selected && lockedCodes.has(code)
                            return (
                              <button key={code} type="button" disabled={!editable || taken}
                                onClick={() => toggleCsr(idx, code)}
                                title={taken ? `${code} đã thuộc dòng khác` : undefined}
                                className={`rounded-md border px-2 py-0.5 text-xs font-bold transition-colors ${
                                  selected
                                    ? "border-mod-600 bg-mod-600 text-white"
                                    : taken
                                      ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-300"
                                      : "border-slate-300 bg-white text-slate-600 hover:border-mod-600"
                                }`}>
                                {code}
                              </button>
                            )
                          })}
                        </div>
                      </td>
                      <td className="text-right">
                        <input inputMode="decimal" disabled={!editable} value={r.phMin} onChange={(e) => patchPhRow(idx, { phMin: e.target.value })} className={cellCls} />
                      </td>
                      <td className="text-right">
                        <input inputMode="decimal" disabled={!editable} value={r.phSauHasMin} placeholder="—" onChange={(e) => patchPhRow(idx, { phSauHasMin: e.target.value })} className={cellCls} />
                      </td>
                      <td className="text-center">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-slate-700">
                          <input type="checkbox" disabled={!editable} checked={r.allowNh3} onChange={(e) => patchPhRow(idx, { allowNh3: e.target.checked })} className="h-4 w-4 accent-brand-600" />
                          {r.allowNh3 ? "Cho phép" : "Không bổ sung"}
                        </label>
                      </td>
                      {editable && (
                        <td>
                          <button type="button" onClick={() => patchTh({ phRows: d.phRows.filter((_, i) => i !== idx) })} className="rounded p-1 text-red-600 hover:bg-red-50" title="Xoá dòng">
                            <Trash2 size={13} />
                          </button>
                        </td>
                      )}
                    </tr>
                  )
                })}
                {d.phRows.length === 0 && (
                  <tr><td colSpan={editable ? 5 : 4} className="py-3 text-center text-xs text-slate-400">Chưa có dòng quy định pH đầu.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {editable && (
          <div className="flex justify-end gap-2">
            {d.isNew && (
              <button type="button" onClick={() => { setThDraft(null); setThExpanded(thVersions[0]?.id ?? null) }}
                className="rounded-xl px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100">Huỷ</button>
            )}
            {!d.isNew && origin && thVersions.length > 1 && origin.id !== "default" && (
              <button type="button" onClick={() => void removeThreshold(origin)} disabled={saving}
                className="rounded-xl px-4 py-2 text-sm font-bold text-red-600 hover:bg-red-50">Xoá phiên bản</button>
            )}
            <button type="button" onClick={() => void saveThreshold()} disabled={saving}
              className="flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-60">
              <Save size={14} /> Lưu ngưỡng
            </button>
          </div>
        )}
      </div>
    )
  }

  // ─── Render chi tiết 1 phiên bản Parem cấp 1 ────────────────────────────────
  const renderParemDetail = (d: ParemDraft, editable: boolean, origin: ParemVersion | null) => {
    const patch = (p: Partial<ParemDraft>) => setPaDraft((cur) => (cur ? { ...cur, ...p } : cur))
    const groupTable = (kind: "ph" | "fo", nhom: ParemGroup) => {
      const list = d[kind] as (PhDraft | FoDraft)[]
      const idxs = list.map((r, i) => ({ r, i })).filter((x) => x.r.nhom === nhom)
      const setRow = (i: number, p: Partial<PhDraft>) => patch({ [kind]: list.map((r, j) => (j === i ? { ...r, ...p } : r)) } as Partial<ParemDraft>)
      return (
        <div>
          <p className="mb-1 text-xs font-bold text-slate-600">{nhom === "CV" ? "CV50 / CV60" : "L, 3L, 5, 5S"}</p>
          <table className="enterprise-table dense">
            <thead>
              <tr>
                <th>{kind === "ph" ? "TGTT từ (giờ)" : "pH từ"}</th>
                <th>{kind === "ph" ? "đến" : "đến (dưới)"}</th>
                <th className="text-right">{kind === "ph" ? "pH đđ" : "C% formic"}</th>
                {editable && <th />}
              </tr>
            </thead>
            <tbody>
              {idxs.map(({ r, i }) => (
                <tr key={i}>
                  <td><input className={cellCls} disabled={!editable} value={r.tu} onChange={(e) => setRow(i, { tu: e.target.value })} /></td>
                  <td><input className={cellCls} disabled={!editable} value={r.den} placeholder="trở lên" onChange={(e) => setRow(i, { den: e.target.value })} /></td>
                  <td className="text-right"><input className={cellCls} disabled={!editable} value={r.v} onChange={(e) => setRow(i, { v: e.target.value })} /></td>
                  {editable && (
                    <td>
                      <button type="button" onClick={() => patch({ [kind]: list.filter((_, j) => j !== i) } as Partial<ParemDraft>)} className="rounded p-1 text-red-600 hover:bg-red-50">
                        <Trash2 size={13} />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {editable && (
            <button type="button" onClick={() => patch({ [kind]: [...list, { nhom, tu: "", den: "", v: "" }] } as Partial<ParemDraft>)}
              className="mt-1 flex items-center gap-1 text-xs font-bold text-brand-700 hover:underline">
              <Plus size={12} /> Thêm dòng
            </button>
          )}
        </div>
      )
    }

    return (
      <div className="space-y-4">
        {!editable && <p className="text-xs text-slate-500">Phiên bản cũ chỉ xem. Muốn thay đổi từ ngày mới: bấm &quot;Phiên bản mới&quot;.</p>}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Áp dụng từ ngày</span>
            <input type="date" disabled={!editable} value={d.ap_dung_tu} onChange={(e) => patch({ ap_dung_tu: e.target.value })} className={inputCls} />
          </label>
          <label className="col-span-1 block md:col-span-3">
            <span className="mb-1 block text-xs font-bold text-slate-600">Ghi chú</span>
            <input disabled={!editable} value={d.ghi_chu} onChange={(e) => patch({ ghi_chu: e.target.value })} className={inputCls} />
          </label>
          {([
            ["drcL", "DRC mục tiêu L (%)"], ["drcCv", "DRC mục tiêu CV (%)"], ["drcTol", "Dung sai DRC (±)"],
            ["phTol", "Dung sai pH đđ (±)"], ["tgttTol", "Dung sai TGTT (± giờ)"], ["foTol", "Dung sai C% formic (±)"],
          ] as [keyof ParemDraft, string][]).map(([k, label]) => (
            <label key={k} className="block">
              <span className="mb-1 block text-xs font-bold text-slate-600">{label}</span>
              <input inputMode="decimal" disabled={!editable} value={String(d[k])} onChange={(e) => patch({ [k]: e.target.value } as Partial<ParemDraft>)} className={inputCls} />
            </label>
          ))}
        </div>
        <div>
          <p className="mb-2 text-xs font-black uppercase text-slate-500">Thời gian thành thục → pH đánh đông</p>
          <div className="flex flex-wrap gap-6">{groupTable("ph", "L")}{groupTable("ph", "CV")}</div>
        </div>
        <div>
          <p className="mb-2 text-xs font-black uppercase text-slate-500">
            pH hồ trước đánh đông → C% acid formic 85%
            <span className="ml-1 font-semibold normal-case text-slate-400">(CV dùng pH có HAS, nhóm L dùng pH đầu)</span>
          </p>
          <div className="flex flex-wrap gap-6">{groupTable("fo", "L")}{groupTable("fo", "CV")}</div>
        </div>
        {editable && (
          <div className="flex justify-end gap-2">
            {d.isNew && (
              <button type="button" onClick={() => { setPaDraft(null); setPaExpanded(paVersions[0]?.id ?? null) }}
                className="rounded-xl px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100">Huỷ</button>
            )}
            {!d.isNew && origin && paVersions.length > 1 && (
              <button type="button" onClick={() => void removeParem(origin)} disabled={saving}
                className="rounded-xl px-4 py-2 text-sm font-bold text-red-600 hover:bg-red-50">Xoá phiên bản</button>
            )}
            <button type="button" onClick={() => void saveParem()} disabled={saving}
              className="flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-60">
              <Save size={14} /> Lưu Parem
            </button>
          </div>
        )}
        <p className="text-[11px] text-slate-400">
          DRC mục tiêu: L {fmt2(parseDecimal(d.drcL))} · CV {fmt2(parseDecimal(d.drcCv))}. Ngoài khung chỉ cảnh báo, không chặn lưu hồ.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {msg && (
        <div className={`rounded-xl px-3 py-2 text-sm font-semibold ${msg.ok ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
          {msg.text}
        </div>
      )}

      {/* 1. Ngưỡng kiểm hồ + pH đầu theo thời gian */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-800">Ngưỡng kiểm hồ & pH đầu</h3>
            <p className="text-xs text-slate-500">Áp dụng tự động theo ngày đánh đông của hồ. Bấm dòng để xem / chỉnh sửa bản hiện hành.</p>
          </div>
          {canManage && !thDraft?.isNew && (
            <button type="button" onClick={startNewThreshold}
              className="flex items-center gap-1 rounded-xl border border-dashed border-mod-600 px-3 py-1.5 text-xs font-bold text-mod-800 hover:bg-mod-50">
              <Plus size={13} /> Phiên bản mới
            </button>
          )}
        </div>

        <ResponsiveTableWrapper>
          <table className="enterprise-table dense min-w-[760px]">
            <thead>
              <tr>
                <th className="w-36">Áp dụng từ</th>
                <th>Ghi chú</th>
                <th>Tóm tắt ngưỡng</th>
                <th className="w-28">Trạng thái</th>
                <ExpandHeaderCell />
              </tr>
            </thead>
            <tbody>
              {thDraft?.isNew && (
                <ExpandableRow colSpan={5} canExpand expanded={thExpanded === "__new__"} onToggle={() => toggleThRow("__new__")}
                  detail={renderThresholdDetail(thDraft, true, null)}>
                  <td className="font-bold text-brand-700">{fmtDate(thDraft.ap_dung_tu)}</td>
                  <td className="text-slate-600">{thDraft.ghi_chu || "Phiên bản mới (chưa lưu)"}</td>
                  <td className="text-xs text-slate-500">Chép từ bản hiện hành — chỉnh sửa rồi bấm Lưu ngưỡng</td>
                  <td><span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">Nháp mới</span></td>
                </ExpandableRow>
              )}
              {thVersions.map((v) => {
                const isLatest = v.id === latestThId
                const isOpen = thExpanded === v.id && !thDraft?.isNew
                const phSummary = v.ph_dau_rows.map((r) => `${r.csr_codes.join("/")}: ≥${fmt2(r.ph_min)}${r.ph_sau_has_min != null ? ` (HAS ≥${fmt2(r.ph_sau_has_min)})` : ""}`).join(" · ")
                return (
                  <Fragment key={v.id}>
                    <ExpandableRow colSpan={5} canExpand expanded={isOpen} onToggle={() => toggleThRow(v.id)}
                      detail={isOpen && thDraft ? renderThresholdDetail(thDraft, thEditable, v) : null}>
                      <td className="font-bold text-slate-800">{fmtDate(v.ap_dung_tu)}</td>
                      <td className="text-slate-600">{v.ghi_chu || "—"}</td>
                      <td className="text-xs text-slate-600">
                        DRC ≤ {fmt2(v.drc_lech_max)}% · Hệ số {v.he_so_lit_kg.toLocaleString("vi-VN", { minimumFractionDigits: 4 })} · QK ≤ {fmt2(v.qk_lech_pct)}% · LP ±{fmt2(v.lp152_dung_sai)}
                        {phSummary && <span className="block text-[11px] text-slate-400">pH: {phSummary}</span>}
                      </td>
                      <td>
                        {isLatest
                          ? <span className="inline-flex rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">Hiện hành</span>
                          : <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">Bản cũ</span>}
                      </td>
                    </ExpandableRow>
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </ResponsiveTableWrapper>
      </section>

      {/* 2. Parem cấp 1 theo thời gian */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-800">Parem cấp 1</h3>
            <p className="text-xs text-slate-500">Bảng tra pH đánh đông theo TGTT và C% acid formic theo pH hồ.</p>
          </div>
          {canManage && paVersions.length > 0 && !paDraft?.isNew && (
            <button type="button" onClick={startNewParem}
              className="flex items-center gap-1 rounded-xl border border-dashed border-mod-600 px-3 py-1.5 text-xs font-bold text-mod-800 hover:bg-mod-50">
              <Plus size={13} /> Phiên bản mới
            </button>
          )}
        </div>

        {paVersions.length === 0 ? (
          <p className="text-sm text-slate-500">Chưa có Parem cấp 1 — chạy migration 20261252.</p>
        ) : (
          <ResponsiveTableWrapper>
            <table className="enterprise-table dense min-w-[760px]">
              <thead>
                <tr>
                  <th className="w-36">Áp dụng từ</th>
                  <th>Ghi chú</th>
                  <th>Tóm tắt Parem</th>
                  <th className="w-28">Trạng thái</th>
                  <ExpandHeaderCell />
                </tr>
              </thead>
              <tbody>
                {paDraft?.isNew && (
                  <ExpandableRow colSpan={5} canExpand expanded={paExpanded === "__new__"} onToggle={() => togglePaRow("__new__")}
                    detail={renderParemDetail(paDraft, true, null)}>
                    <td className="font-bold text-brand-700">{fmtDate(paDraft.ap_dung_tu)}</td>
                    <td className="text-slate-600">{paDraft.ghi_chu || "Phiên bản mới (chưa lưu)"}</td>
                    <td className="text-xs text-slate-500">Chép từ bản hiện hành — chỉnh sửa rồi bấm Lưu Parem</td>
                    <td><span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">Nháp mới</span></td>
                  </ExpandableRow>
                )}
                {paVersions.map((v) => {
                  const isLatest = v.id === latestPaId
                  const isOpen = paExpanded === v.id && !paDraft?.isNew
                  return (
                    <Fragment key={v.id}>
                      <ExpandableRow colSpan={5} canExpand expanded={isOpen} onToggle={() => togglePaRow(v.id)}
                        detail={isOpen && paDraft ? renderParemDetail(paDraft, paEditable, v) : null}>
                        <td className="font-bold text-slate-800">{fmtDate(v.ap_dung_tu)}</td>
                        <td className="text-slate-600">{v.ghi_chu || "—"}</td>
                        <td className="text-xs text-slate-600">
                          DRC L {fmt2(v.drc_muc_tieu_l)} / CV {fmt2(v.drc_muc_tieu_cv)} (±{fmt2(v.drc_dung_sai)}) · pH ±{fmt2(v.ph_dung_sai)} · TGTT ±{fmt2(v.tgtt_dung_sai_gio)}h · Formic ±{fmt2(v.formic_dung_sai)}
                        </td>
                        <td>
                          {isLatest
                            ? <span className="inline-flex rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">Hiện hành</span>
                            : <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">Bản cũ</span>}
                        </td>
                      </ExpandableRow>
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </ResponsiveTableWrapper>
        )}
      </section>

      {/* 3. Hóa chất tổ đánh đông (Đợt 2B) */}
      {chemConfig && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-slate-800">Hóa chất tổ đánh đông</h3>
              <p className="text-xs text-slate-500">
                Ứng hóa chất về tổ bằng phiếu <strong>Chuyển kho</strong> (KA/KB → kho tổ). Khi lưu hồ có hóa chất, hệ thống tự lập phiếu xuất <code>X-HO</code> trừ tồn kho tổ và chặn khi hết tồn.
              </p>
            </div>
          </div>

          <div className="max-w-md">
            <label className="block">
              <span className="mb-1 block text-xs font-bold text-slate-600">Kho tổ đánh đông (vd KDD)</span>
              <select
                disabled={!canManage}
                value={chemConfig.chem_warehouse_id || ""}
                onChange={(e) => setChemConfig((c) => (c ? { ...c, chem_warehouse_id: e.target.value || null } : c))}
                className={inputCls}
              >
                <option value="">— Chưa chọn kho tổ —</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
                ))}
              </select>
            </label>
          </div>

          <ResponsiveTableWrapper>
            <table className="enterprise-table dense min-w-[780px]">
              <thead>
                <tr>
                  <th className="w-44">Khe hóa chất</th>
                  <th className="w-64">Mã vật tư mặc định (Kho)</th>
                  <th>Mã thay thế (đổi được trên từng hồ)</th>
                  <th className="w-24 text-right">C% mặc định</th>
                  <th className="w-24 text-center">Mở sẵn</th>
                </tr>
              </thead>
              <tbody>
                {chemConfig.slots.map((slot) => {
                  const itemById = new Map(invItems.map((i) => [i.id, i]))
                  return (
                    <tr key={slot.slot_code}>
                      <td>
                        <span className="font-bold text-slate-800">{slot.label}</span>
                        {slot.cv_only && <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">Chỉ CV</span>}
                      </td>
                      <td>
                        <select
                          disabled={!canManage}
                          value={slot.default_item_id || ""}
                          onChange={(e) => {
                            const val = e.target.value || null
                            patchSlot(slot.slot_code, {
                              default_item_id: val,
                              alt_item_ids: slot.alt_item_ids.filter((id) => id !== val),
                            })
                          }}
                          className={inputCls}
                        >
                          <option value="">— Chọn vật tư —</option>
                          {invItems.map((it) => (
                            <option key={it.id} value={it.id}>{it.code} — {it.name} ({it.unit})</option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {slot.alt_item_ids.map((id) => {
                            const it = itemById.get(id)
                            return (
                              <span key={id} className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-700">
                                {it ? `${it.code}` : id.slice(0, 6)}
                                {canManage && (
                                  <button type="button" onClick={() => patchSlot(slot.slot_code, { alt_item_ids: slot.alt_item_ids.filter((x) => x !== id) })}
                                    className="text-slate-400 hover:text-red-600">×</button>
                                )}
                              </span>
                            )
                          })}
                          {canManage && (
                            <select
                              value=""
                              onChange={(e) => {
                                const id = e.target.value
                                if (!id || id === slot.default_item_id || slot.alt_item_ids.includes(id)) return
                                patchSlot(slot.slot_code, { alt_item_ids: [...slot.alt_item_ids, id] })
                              }}
                              className="h-8 rounded-lg border border-dashed border-slate-300 bg-white px-2 text-xs text-slate-600 outline-none focus:border-mod-600"
                            >
                              <option value="">+ Thêm mã thay thế</option>
                              {invItems
                                .filter((it) => it.id !== slot.default_item_id && !slot.alt_item_ids.includes(it.id))
                                .map((it) => (
                                  <option key={it.id} value={it.id}>{it.code} — {it.name}</option>
                                ))}
                            </select>
                          )}
                        </div>
                      </td>
                      <td className="text-right">
                        <input
                          inputMode="decimal"
                          disabled={!canManage}
                          value={chemCInputs[slot.slot_code] ?? ""}
                          placeholder="—"
                          onChange={(e) => setChemCInputs((p) => ({ ...p, [slot.slot_code]: e.target.value }))}
                          className={cellCls}
                        />
                      </td>
                      <td className="text-center">
                        <input
                          type="checkbox"
                          disabled={!canManage}
                          checked={slot.default_open}
                          onChange={(e) => patchSlot(slot.slot_code, { default_open: e.target.checked })}
                          className="h-4 w-4 accent-brand-600"
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </ResponsiveTableWrapper>

          {canManage && (
            <div className="flex justify-end">
              <button type="button" onClick={() => void saveChemConfig()} disabled={saving}
                className="flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-60">
                <Save size={14} /> Lưu cấu hình hóa chất
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
