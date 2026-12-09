"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { AlertTriangle, Plus, Trash2, Truck, X } from "lucide-react"
import { ModalShell } from "@/app/dashboard/_components/modal-shell"
import { RequiredNoteSelect } from "@/app/dashboard/_components/required-note-select"
import { getFreshAuthSession } from "@/lib/auth"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { isCvGrade, stirMinutes, troughSchedule } from "@/lib/latex/schedule"
import { fmt2, fmtHours, parseDecimal, round2, toInputText } from "@/lib/latex/num"
import { outOfTol, paremDrcTarget, paremFormic, paremGroup, paremPh, pickParemVersion, type ParemVersion } from "@/lib/latex/parem"
import {
  DEFAULT_LATEX_SETTINGS,
  loadAvailableLatexTrips,
  loadLatexSettings,
  loadParemVersions,
  loadTankLp152,
  loadTankProcessParam,
  nguonGocLabel,
  nguonGroup,
  saveLatexTank,
  saveTankLp152,
  suggestLp152,
  LATEX_TANK_POSITIONS,
  type AvailableTrip,
  type LatexLineSettings,
  type LatexTankRow,
  type LatexTankTrough,
  type LatexTankTruck,
  type Lp152Suggestion,
} from "@/lib/latex/tanks-client"
import type { LatestProcessParam } from "@/lib/process-latest"
import { syncLatexToProduction } from "../latex-actions"

const pad = (n: number) => String(n).padStart(2, "0")
/** ISO → giá trị ô datetime-local (giờ máy = giờ nhà máy). */
export function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
function localInputToIso(v: string): string | null {
  if (!v) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}
export function fmtTime(iso: string | null | undefined, withDate = false): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  const t = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  return withDate ? `${t} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}` : t
}
/** Ngày ISO + n ngày (lịch, không lệch múi giờ). */
function addDaysIso(ngay: string, n: number): string {
  const [y, m, d] = ngay.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
/** Dời ngày của ô datetime-local khi đổi ngày đánh đông. */
function shiftLocal(v: string, days: number): string {
  if (!v || !days) return v
  return `${addDaysIso(v.slice(0, 10), days)}${v.slice(10)}`
}
function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
}
const nowClock = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}` }
const fmtKg = (v: number) => v.toLocaleString("vi-VN", { maximumFractionDigits: 1 })

type TruckDraft = LatexTankTruck & { freshKg: number; usedKg: number; klText: string; nmText: string; qcText: string }
type TroughExtra = { ma: string; ph: string; thucTe: string; ghiChu: string }

type Props = {
  factoryId: string
  csrOptions: string[]
  initial: LatexTankRow | null
  /** Vị trí hồ gợi ý khi tạo mới (H11…) */
  suggestedPosition: string
  /** Có quyền latex.lp152 (xem / nhập LP152) */
  canLp152: boolean
  onClose: () => void
  /** warning: lưu xong nhưng việc phụ chưa xong (đồng bộ Sản lượng / LP152) */
  onSaved: (tankId: string, warning?: string) => void
}

const inputCls = "h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-mod-600 disabled:bg-slate-50"
const warnInput = "border-amber-400 bg-amber-50 focus:border-amber-500"
const badInput = "border-red-400 bg-red-50 focus:border-red-500"
const labelCls = "mb-1 block text-xs font-bold text-slate-600"
const cellInput = "h-8 rounded-lg border border-slate-300 px-2 text-right text-sm outline-none focus:border-mod-600"

function NumField({ label, value, onChange, digits = 2, hint, warn, tone }: {
  label: string; value: string; onChange: (v: string) => void; digits?: number; hint?: string | null; warn?: string | null; tone?: "warn" | "bad"
}) {
  return (
    <label className="block">
      <span className={labelCls}>{label}</span>
      <input inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)}
        onBlur={() => { const n = parseDecimal(value); if (n != null) onChange(toInputText(n, digits)) }}
        className={`${inputCls} ${tone === "bad" ? badInput : tone === "warn" ? warnInput : ""}`} />
      {warn ? <span className="mt-0.5 block text-[11px] font-semibold text-amber-700">{warn}</span>
        : hint ? <span className="mt-0.5 block text-[11px] text-slate-500">{hint}</span> : null}
    </label>
  )
}

export function LatexTankForm({ factoryId, csrOptions, initial, suggestedPosition, canLp152, onClose, onSaved }: Props) {
  const tank = initial?.tank || null
  const initNgay = tank?.ngay_danh_dong || getFactoryTodayISO()
  const [ngay, setNgay] = useState(initNgay)
  const [viTri, setViTri] = useState(tank?.vi_tri || suggestedPosition)
  const [csr, setCsr] = useState(tank?.csr_du_kien || "")
  const [nguon, setNguon] = useState(tank?.nguon_goc || "")
  const [theTich, setTheTich] = useState(toInputText(tank?.the_tich_lit, 0))
  const [drcHo, setDrcHo] = useState(toInputText(tank?.drc_ho_pct))
  const [cFormic, setCFormic] = useState(toInputText(tank?.c_formic_pct, 3))
  const [phDau, setPhDau] = useState(toInputText(tank?.ph_dau))
  const [phHas, setPhHas] = useState(toInputText(tank?.ph_co_has))
  const [mooney, setMooney] = useState(toInputText(tank?.mooney_test_nhanh, 1))
  const [lp152, setLp152] = useState("")
  const [lp152Loaded, setLp152Loaded] = useState<number | null>(null)
  const [lpSuggest, setLpSuggest] = useState<Lp152Suggestion | null>(null)
  const [ghiChu, setGhiChu] = useState(tank?.ghi_chu || "")
  // Mặc định: rót = ngày đánh đông + giờ hiện tại; cán mương 1 = ngày đánh đông + 1, 05:00
  const [batDau, setBatDau] = useState(tank ? isoToLocalInput(tank.gio_bat_dau_rot) : `${initNgay}T${nowClock()}`)
  const [ketThuc, setKetThuc] = useState(isoToLocalInput(tank?.gio_ket_thuc_rot))
  const [soMuong, setSoMuong] = useState(tank?.so_muong ? String(tank.so_muong) : "")
  const [gioCan1, setGioCan1] = useState(tank ? isoToLocalInput(tank.gio_can_du_kien_1) : `${addDaysIso(initNgay, 1)}T05:00`)
  const [trucks, setTrucks] = useState<TruckDraft[]>(() =>
    (initial?.trucks || []).map((t) => ({
      ...t, freshKg: 0, usedKg: 0,
      klText: toInputText(Number(t.khoi_luong_kg), 2), nmText: toInputText(t.drc_nha_may_pct), qcText: toInputText(t.drc_qlcl_pct),
    })),
  )
  const [troughExtras, setTroughExtras] = useState<Record<string, TroughExtra>>(() => {
    const out: Record<string, TroughExtra> = {}
    for (const t of initial?.troughs || []) {
      out[t.so_muong] = { ma: t.ma_muong || "", ph: toInputText(t.ph_danh_dong), thucTe: isoToLocalInput(t.gio_can_thuc_te), ghiChu: t.ghi_chu || "" }
    }
    return out
  })
  const [showActual, setShowActual] = useState(() => (initial?.troughs || []).some((t) => t.gio_can_thuc_te))
  const [process, setProcess] = useState<LatestProcessParam | null>(null)
  const [settings, setSettings] = useState<LatexLineSettings>(DEFAULT_LATEX_SETTINGS)
  const [paremVersions, setParemVersions] = useState<ParemVersion[]>([])
  const [trips, setTrips] = useState<AvailableTrip[]>([])
  const [tripsLoading, setTripsLoading] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const isCv = isCvGrade(csr)
  const group = paremGroup(csr)
  const parem = useMemo(() => pickParemVersion(paremVersions, ngay), [paremVersions, ngay])

  useEffect(() => {
    let alive = true
    void loadLatexSettings(factoryId).then((s) => { if (alive) setSettings(s) })
    void loadParemVersions(factoryId).then((v) => { if (alive) setParemVersions(v) })
    return () => { alive = false }
  }, [factoryId])

  // LP152 đã nhập (bảng riêng — chỉ người có quyền đọc được)
  useEffect(() => {
    if (!canLp152 || !tank?.id) return
    let alive = true
    void loadTankLp152(tank.id).then((r) => {
      if (!alive || !r) return
      setLp152Loaded(r.lp152_g_per_tan)
      setLp152(toInputText(r.lp152_g_per_tan, 2))
    })
    return () => { alive = false }
  }, [canLp152, tank?.id])

  const mooneyVal = parseDecimal(mooney)
  useEffect(() => {
    if (!canLp152 || !isCv || mooneyVal == null) { setLpSuggest(null); return }
    let alive = true
    const t = setTimeout(() => { void suggestLp152(mooneyVal, tank?.id).then((s) => { if (alive) setLpSuggest(s) }) }, 300)
    return () => { alive = false; clearTimeout(t) }
  }, [canLp152, isCv, mooneyVal, tank?.id])

  // Chế độ sấy + công suất mới nhất theo CSR (công suất chỉ dùng để tính, không hiện)
  useEffect(() => {
    let alive = true
    loadTankProcessParam(factoryId, csr || null).then((p) => { if (alive) setProcess(p) }).catch(() => { if (alive) setProcess(null) })
    return () => { alive = false }
  }, [factoryId, csr])

  const loadTrips = useCallback(async () => {
    setTripsLoading(true)
    try {
      const list = await loadAvailableLatexTrips(factoryId, ngay, tank?.id)
      setTrips(list)
      setTrucks((prev) => prev.map((t) => {
        const a = list.find((x) => x.trip.ref === t.trip_ref)
        return a ? { ...t, freshKg: a.freshKg, usedKg: a.usedKg } : t
      }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setTripsLoading(false)
    }
  }, [factoryId, ngay, tank?.id])
  useEffect(() => { void loadTrips() }, [loadTrips])

  const changeNgay = (v: string) => {
    if (!v) { setNgay(v); return }
    const diff = ngay ? dayDiff(ngay, v) : 0
    setNgay(v)
    if (diff) {
      setBatDau((x) => shiftLocal(x, diff))
      setKetThuc((x) => shiftLocal(x, diff))
      setGioCan1((x) => shiftLocal(x, diff))
    }
  }

  // ─── Xe ───
  const truckNums = trucks.map((t) => {
    const kl = parseDecimal(t.klText) ?? 0
    const nm = parseDecimal(t.nmText)
    const qc = parseDecimal(t.qcText)
    const lech = nm != null && qc != null ? round2(nm - qc) : null
    return { kl, nm, qc, lech, qkNm: nm != null ? (kl * nm) / 100 : 0, qkQc: qc != null ? (kl * qc) / 100 : 0 }
  })
  const tongTuoi = truckNums.reduce((s, t) => s + t.kl, 0)
  const quyKho = truckNums.reduce((s, t) => s + t.qkNm, 0)
  const quyKhoQc = truckNums.reduce((s, t) => s + t.qkQc, 0)
  const tuoiQc = truckNums.reduce((s, t) => s + (t.qc != null ? t.kl : 0), 0)
  const drcBq = tongTuoi > 0 ? (quyKho / tongTuoi) * 100 : null
  const drcBqQc = tuoiQc > 0 ? (quyKhoQc / tuoiQc) * 100 : null
  const theTichVal = parseDecimal(theTich)
  const stir = stirMinutes(theTichVal)

  // ─── Hồ: QK hồ, DRC mục tiêu, C% formic, LP152 ───
  const drcHoVal = parseDecimal(drcHo)
  const qkHo = theTichVal != null && drcHoVal != null ? (theTichVal * drcHoVal / 100) * settings.he_so_lit_kg : null
  const qkLechPct = qkHo && qkHo > 0 && quyKho > 0 ? ((quyKho - qkHo) / qkHo) * 100 : null
  const qkWarn = qkLechPct != null && Math.abs(qkLechPct) > settings.qk_lech_pct
  const drcTarget = paremDrcTarget(parem, group)
  const drcHoWarn = !!(drcTarget && outOfTol(drcHoVal, drcTarget.target, drcTarget.tol))
  const phForFormic = group === "CV" ? parseDecimal(phHas) : parseDecimal(phDau)
  const formicExpected = paremFormic(parem, phForFormic, group)
  const cFormicVal = parseDecimal(cFormic)
  const formicWarn = !!(parem && outOfTol(cFormicVal, formicExpected, parem.formic_dung_sai))
  const lp152Val = parseDecimal(lp152)
  const lpWarn = !!(lpSuggest && lp152Val != null && Math.abs(lp152Val - lpSuggest.lp152) > settings.lp152_dung_sai + 1e-9)

  const schedule = useMemo(() => troughSchedule({
    batDauRot: localInputToIso(batDau),
    ketThucRot: localInputToIso(ketThuc),
    soMuong: Number(soMuong) || 0,
    quyKhoKg: quyKho,
    gioCan1: localInputToIso(gioCan1),
    congSuatTanGio: process?.cong_suat_tan_gio ?? tank?.cong_suat_tan_gio ?? null,
  }), [batDau, ketThuc, soMuong, quyKho, gioCan1, process, tank?.cong_suat_tan_gio])

  const pickedRefs = new Set(trucks.map((t) => t.trip_ref))
  const addTrip = (a: AvailableTrip) => {
    if (pickedRefs.has(a.trip.ref)) return
    const remain = a.freshKg > 0 ? Math.max(0, a.freshKg - a.usedKg) : 0
    setTrucks((prev) => [...prev, {
      trip_ref: a.trip.ref, ngay: a.trip._date || ngay, so_xe: a.trip.so_xe, chuyen: a.trip.chuyen,
      nguon_goc: a.trip.ghi_chu || "", khoi_luong_kg: round2(remain), drc_nha_may_pct: null, drc_qlcl_pct: null,
      freshKg: a.freshKg, usedKg: a.usedKg,
      klText: remain > 0 ? toInputText(remain, 2) : "", nmText: "",
      qcText: a.usedKg === 0 && a.drcQlcl != null ? toInputText(a.drcQlcl) : "",
    }])
    if (trucks.length === 0 && !tank) setNguon(a.trip.ghi_chu || "")
  }
  const patchTruck = (ref: string, patch: Partial<TruckDraft>) =>
    setTrucks((prev) => prev.map((t) => (t.trip_ref === ref ? { ...t, ...patch } : t)))
  const blurTruck = (ref: string, key: "nmText" | "qcText" | "klText") =>
    setTrucks((prev) => prev.map((t) => {
      if (t.trip_ref !== ref) return t
      const n = parseDecimal(t[key])
      return n == null ? t : { ...t, [key]: toInputText(n, 2) }
    }))

  const truckProblems = trucks.map((t, i) => {
    const n = truckNums[i]
    if (nguonGroup(t.nguon_goc) !== nguonGroup(nguon)) return "Khác nguồn gốc với hồ"
    if (t.nmText.trim() && (n.nm == null || n.nm <= 0 || n.nm > 100)) return "DRC NM không hợp lệ"
    if (t.qcText.trim() && (n.qc == null || n.qc <= 0 || n.qc > 100)) return "DRC QLCL không hợp lệ"
    if (n.lech != null && Math.abs(n.lech) > settings.drc_lech_max + 1e-9) return `Lệch DRC ${fmt2(Math.abs(n.lech))} > ${fmt2(settings.drc_lech_max)}`
    return null
  })

  // Chuyến Mủ nước của ngày chưa vào hồ nào
  const notInTank = trips.filter((a) => !pickedRefs.has(a.trip.ref) && a.usedKg === 0)

  const batDauIso = localInputToIso(batDau)
  const ketThucIso = localInputToIso(ketThuc)
  const gioCan1Iso = localInputToIso(gioCan1)
  const rotTimeInvalid = !!(batDauIso && ketThucIso && new Date(ketThucIso).getTime() < new Date(batDauIso).getTime())
  const rotEndIso = ketThucIso || batDauIso
  const canTimeInvalid = !!(gioCan1Iso && rotEndIso && new Date(gioCan1Iso).getTime() <= new Date(rotEndIso).getTime())

  const troughMa = (so: string) => (troughExtras[so]?.ma || "").trim().toUpperCase()
  const dupMa = new Set<string>()
  {
    const seen = new Set<string>()
    for (const r of schedule) {
      if (r.la_bot) continue
      const m = troughMa(r.so_muong)
      if (!m) continue
      if (seen.has(m)) dupMa.add(m)
      seen.add(m)
    }
  }
  const fillSequential = () => {
    const first = parseInt(troughMa("M1"), 10)
    if (!Number.isFinite(first)) return
    setTroughExtras((prev) => {
      const next = { ...prev }
      schedule.filter((r) => !r.la_bot).forEach((r, i) => {
        const ex = next[r.so_muong] || { ma: "", ph: "", thucTe: "", ghiChu: "" }
        if (i === 0 || !ex.ma.trim()) next[r.so_muong] = { ...ex, ma: String(first + i) }
      })
      return next
    })
  }

  const handleSave = async () => {
    setError(null)
    if (!ngay) return setError("Chọn ngày đánh đông.")
    const pos = viTri.trim().toUpperCase()
    if (!pos || pos.length > 10) return setError("Nhập vị trí hồ (vd H11).")
    if (theTichVal !== null && theTichVal <= 0) return setError("Thể tích hồ phải lớn hơn 0.")
    if (drcHo.trim() && (drcHoVal == null || drcHoVal <= 0 || drcHoVal > 100)) return setError("DRC hồ phải lớn hơn 0 và tối đa 100%.")
    const soMuongVal = Number(soMuong) || 0
    if (soMuongVal < 0 || soMuongVal > 60) return setError("Số mương phải từ 0 đến 60.")
    if (rotTimeInvalid) return setError("Giờ kết thúc rót phải sau hoặc bằng giờ bắt đầu rót (kiểm tra lại ngày nếu rót qua 00:00).")
    if (canTimeInvalid) return setError("Giờ cán mương 1 phải sau giờ rót mương (thường là sáng hôm sau).")
    const bad = truckProblems.findIndex(Boolean)
    if (bad >= 0) return setError(`Xe ${trucks[bad].so_xe} c${trucks[bad].chuyen}: ${truckProblems[bad]} — sửa trước khi lưu.`)
    if (truckNums.some((t) => !(t.kl > 0))) return setError("KL tươi của xe phải lớn hơn 0.")
    const missingMa = schedule.find((r) => !r.la_bot && !troughMa(r.so_muong))
    if (missingMa) return setError(`Nhập số mương thực tế cho ${missingMa.so_muong}.`)
    if (dupMa.size > 0) return setError(`Số mương ${[...dupMa].join(", ")} bị trùng trong hồ.`)
    setSaving(true)
    try {
      const troughs: LatexTankTrough[] = schedule.map((r) => {
        const ex = troughExtras[r.so_muong]
        return {
          so_muong: r.so_muong, ma_muong: r.la_bot ? (ex?.ma?.trim().toUpperCase() || null) : troughMa(r.so_muong),
          la_bot: r.la_bot, thoi_luong_rot_phut: r.thoi_luong_rot_phut,
          gio_danh_dong: r.gio_danh_dong, kl_uoc_tinh_kg: r.kl_uoc_tinh_kg, gio_can_du_kien: r.gio_can_du_kien,
          ph_danh_dong: ex ? parseDecimal(ex.ph) : null, gio_can_thuc_te: ex ? localInputToIso(ex.thucTe) : null, ghi_chu: ex?.ghiChu?.trim() || null,
        }
      })
      const id = await saveLatexTank({
        id: tank?.id ?? null,
        ngay_danh_dong: ngay, vi_tri: pos,
        csr_du_kien: csr || null, nguon_goc: nguon.trim(),
        the_tich_lit: theTichVal, drc_ho_pct: drcHoVal, c_formic_pct: cFormicVal,
        ph_dau: parseDecimal(phDau),
        ph_co_has: isCv ? parseDecimal(phHas) : null, mooney_test_nhanh: isCv ? mooneyVal : null,
        process_param_id: process?.id ?? tank?.process_param_id ?? null,
        nhiet_do_dau_1: process?.nhiet_do_dau_1 ?? tank?.nhiet_do_dau_1 ?? null,
        nhiet_do_dau_2: process?.nhiet_do_dau_2 ?? tank?.nhiet_do_dau_2 ?? null,
        thoi_gian_say: process?.thoi_gian_say ?? tank?.thoi_gian_say ?? null,
        cong_suat_tan_gio: process?.cong_suat_tan_gio ?? tank?.cong_suat_tan_gio ?? null,
        gio_bat_dau_rot: batDauIso, gio_ket_thuc_rot: ketThucIso,
        so_muong: soMuongVal, gio_can_du_kien_1: gioCan1Iso,
        ghi_chu: ghiChu.trim() || null,
        trucks: trucks.map((t, i) => ({
          trip_ref: t.trip_ref, ngay: t.ngay, so_xe: t.so_xe, chuyen: t.chuyen, nguon_goc: t.nguon_goc,
          khoi_luong_kg: round2(truckNums[i].kl),
          drc_nha_may_pct: truckNums[i].nm != null ? round2(truckNums[i].nm as number) : null,
          drc_qlcl_pct: truckNums[i].qc != null ? round2(truckNums[i].qc as number) : null,
        })),
        troughs,
      })

      const warnings: string[] = []
      if (canLp152 && isCv && (lp152Val ?? null) !== lp152Loaded) {
        try { await saveTankLp152(id, lp152Val) } catch (e) { warnings.push(`Chưa lưu LP152: ${(e as Error).message}`) }
      }
      // Trả KL tươi + DRC QLCL về Sản lượng (gồm cả chuyến vừa bỏ khỏi hồ)
      const refs = [...new Set([...trucks.map((t) => t.trip_ref), ...(initial?.trucks || []).map((t) => t.trip_ref)])]
      if (refs.length > 0) {
        try {
          const session = await getFreshAuthSession()
          const res = await syncLatexToProduction(session?.access_token ?? null, factoryId, refs)
          if (res.errors.length) warnings.push(`Sản lượng chưa cập nhật hết: ${res.errors.slice(0, 3).join("; ")}`)
        } catch (e) {
          warnings.push(`Chưa đồng bộ Sản lượng: ${(e as Error).message}`)
        }
      }
      onSaved(id, warnings.length ? warnings.join(" · ") : undefined)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const maHo = viTri.trim().toUpperCase() || "Hồ mới"
  const freeTrips = trips.filter((a) => !pickedRefs.has(a.trip.ref))
  const sayText = process
    ? [process.nhiet_do_dau_1 != null ? `${process.nhiet_do_dau_1}°` : null, process.nhiet_do_dau_2 != null ? `${process.nhiet_do_dau_2}°` : null, process.thoi_gian_say != null ? `${process.thoi_gian_say} ph` : null].filter(Boolean).join(" – ")
    : null
  const firstMaNumeric = Number.isFinite(parseInt(troughMa("M1"), 10))

  return (
    <ModalShell
      title={tank ? `Sửa ${tank.ma_ho}` : "Tạo hồ hỗn hợp"}
      onClose={() => { if (!saving) onClose() }}
      maxWidth="5xl"
      footer={
        <>
          <button onClick={onClose} disabled={saving} className="rounded-xl px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-60">Huỷ</button>
          <button onClick={() => void handleSave()} disabled={saving} className="rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-bold text-white shadow-md hover:bg-brand-700 disabled:opacity-60">
            {saving ? "Đang lưu..." : "Lưu hồ"}
          </button>
        </>
      }
    >
      <div className="space-y-5">
        {error && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</div>}

        {/* 1. Hồ */}
        <section className="space-y-3">
          <h3 className="text-sm font-black text-slate-800">{maHo}</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <label className="block"><span className={labelCls}>Ngày đánh đông</span>
              <input type="date" value={ngay} onChange={(e) => changeNgay(e.target.value)} className={inputCls} /></label>
            <label className="block"><span className={labelCls}>Vị trí hồ</span>
              <input list="latex-tank-positions" maxLength={10} value={viTri} onChange={(e) => setViTri(e.target.value.toUpperCase())} className={inputCls} />
              <datalist id="latex-tank-positions">{LATEX_TANK_POSITIONS.map((p) => <option key={p} value={p} />)}</datalist></label>
            <div><span className={labelCls}>Nguồn gốc</span>
              <RequiredNoteSelect factoryId={factoryId} value={nguon} onChange={setNguon} emptyLabel="Nông trường" placeholder="Nông trường" showQuickAdd={false} /></div>
          </div>
          <div>
            <span className={labelCls}>Chủng loại dự kiến</span>
            <div className="flex flex-wrap gap-2">
              {csrOptions.map((c) => (
                <button key={c} type="button" onClick={() => setCsr(csr === c ? "" : c)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${csr === c ? "border-mod-600 bg-mod-600 text-white" : "border-slate-300 bg-white text-slate-600 hover:border-mod-600"}`}>
                  {c}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <NumField label="Thể tích hồ (lít)" value={theTich} onChange={setTheTich} digits={0} />
            <NumField label="DRC hồ (%)" value={drcHo} onChange={setDrcHo}
              hint={drcTarget ? `Mục tiêu ${fmt2(drcTarget.target)} ± ${fmt2(drcTarget.tol)}` : null}
              warn={drcHoWarn && drcTarget ? `Ngoài mục tiêu ${fmt2(drcTarget.target)} ± ${fmt2(drcTarget.tol)}` : null}
              tone={drcHoWarn ? "warn" : undefined} />
            <NumField label="pH đầu" value={phDau} onChange={setPhDau} />
            {isCv && <NumField label="pH có HAS" value={phHas} onChange={setPhHas} />}
            <NumField label="C% acid formic" value={cFormic} onChange={setCFormic} digits={3}
              hint={formicExpected != null ? `Parem: ${fmt2(formicExpected)}%` : null}
              warn={formicWarn && formicExpected != null ? `Parem ${fmt2(formicExpected)}% ± ${fmt2(parem?.formic_dung_sai ?? 0)}` : null}
              tone={formicWarn ? "warn" : undefined} />
            {isCv && <NumField label="Mooney test nhanh" value={mooney} onChange={setMooney} digits={1} />}
            {isCv && canLp152 && (
              <NumField label="LP152 (g/tấn)" value={lp152} onChange={setLp152}
                hint={lpSuggest ? `Gợi ý ${fmt2(lpSuggest.lp152)} (Mooney ${lpSuggest.mooney}, ${lpSuggest.maHo} ${lpSuggest.ngay.split("-").reverse().join("/")})` : null}
                warn={lpWarn && lpSuggest ? `Lệch gợi ý ${fmt2(lpSuggest.lp152)} quá ± ${fmt2(settings.lp152_dung_sai)}` : null}
                tone={lpWarn ? "warn" : undefined} />
            )}
          </div>
          <dl className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-sm sm:grid-cols-5">
            <div><dt className="text-xs text-slate-500">DRC BQ NM · QLCL</dt><dd className="font-bold text-slate-800">{drcBq != null ? fmt2(drcBq) : "—"} · {drcBqQc != null ? fmt2(drcBqQc) : "—"}</dd></div>
            <div><dt className="text-xs text-slate-500">QK NM (kg)</dt><dd className="font-bold text-slate-800">{quyKho > 0 ? fmtKg(quyKho) : "—"}</dd></div>
            <div><dt className="text-xs text-slate-500">QK hồ (kg)</dt><dd className={`font-bold ${qkWarn ? "text-amber-700" : "text-slate-800"}`}>
              {qkHo != null ? fmtKg(qkHo) : "—"}{qkLechPct != null && <span className="ml-1 text-xs">({qkLechPct > 0 ? "+" : ""}{qkLechPct.toFixed(1)}%)</span>}
            </dd></div>
            <div><dt className="text-xs text-slate-500">{csr && !isCv ? "Thời gian lắng" : "Thời gian khuấy"}</dt><dd className="font-bold text-slate-800">{stir != null ? `${stir} phút` : "—"}</dd></div>
            <div><dt className="text-xs text-slate-500">Chế độ sấy</dt><dd className="font-bold text-slate-800">{sayText || "—"}</dd></div>
          </dl>
          {qkWarn && (
            <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-700">
              <AlertTriangle size={13} className="shrink-0" /> Σ QK NM các xe lệch QK hồ quá {settings.qk_lech_pct}% — kiểm tra lại DRC / thể tích.
            </p>
          )}
        </section>

        {/* 2. Xe mủ */}
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-black text-slate-800">Xe mủ <span className="font-semibold text-slate-400">· {trucks.length} xe · {fmtKg(tongTuoi)} kg tươi</span></h3>
            <button type="button" onClick={() => setPickerOpen((v) => !v)}
              className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:border-mod-600">
              {pickerOpen ? <X size={14} /> : <Plus size={14} />} {pickerOpen ? "Đóng" : "Chọn xe"}
            </button>
          </div>
          {notInTank.length > 0 && !pickerOpen && (
            <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-700">
              <AlertTriangle size={13} className="shrink-0" /> Còn {notInTank.length} chuyến Mủ nước ngày này chưa vào hồ nào: {notInTank.slice(0, 6).map((a) => `${a.trip.so_xe} c${a.trip.chuyen}`).join(", ")}{notInTank.length > 6 ? "…" : ""}
            </p>
          )}
          {pickerOpen && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
              {tripsLoading ? <p className="px-2 py-3 text-sm text-slate-500">Đang tải chuyến...</p>
                : freeTrips.length === 0 ? (
                  <p className="px-2 py-3 text-sm text-slate-500">
                    Không còn chuyến Mủ nước trong ngày.{" "}
                    <Link href="/dashboard/dispatch" className="font-bold text-brand-700 underline">Mở Điều xe</Link>
                  </p>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {freeTrips.map((a) => {
                      const mismatch = trucks.length > 0 && nguonGroup(a.trip.ghi_chu) !== nguonGroup(nguon)
                      const sub = a.usedKg > 0 ? `đã đổ ${fmtKg(a.usedKg)} kg vào hồ khác`
                        : a.freshKg > 0 ? `Sản lượng ${fmtKg(a.freshKg)} kg` : "chưa có KL"
                      return (
                        <button key={a.trip.ref} type="button" disabled={mismatch} onClick={() => addTrip(a)}
                          className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-sm hover:border-mod-600 disabled:opacity-40">
                          <Truck size={15} className="shrink-0 text-slate-400" />
                          <span className="min-w-0 flex-1">
                            <span className="block font-bold text-slate-800">{a.trip.so_xe} · chuyến {a.trip.chuyen}</span>
                            <span className="block text-xs text-slate-500">{nguonGocLabel(a.trip.ghi_chu)} · {sub}</span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
            </div>
          )}
          {trucks.length > 0 && (
            <div className="overflow-x-auto">
              <table className="enterprise-table dense min-w-[860px]">
                <thead><tr><th>Xe</th><th>Nguồn gốc</th><th className="text-right">KL tươi (kg)</th><th className="text-right">DRC NM</th><th className="text-right">DRC QLCL</th><th className="text-right">Lệch</th><th className="text-right">QK NM</th><th className="text-right">QK QLCL</th><th /></tr></thead>
                <tbody>
                  {trucks.map((t, i) => {
                    const n = truckNums[i]
                    const over = n.lech != null && Math.abs(n.lech) > settings.drc_lech_max + 1e-9
                    return (
                      <tr key={t.trip_ref} className={truckProblems[i] ? "bg-red-50" : undefined}>
                        <td className="whitespace-nowrap font-semibold">{t.so_xe} · c{t.chuyen}{truckProblems[i] && <span className="block text-xs font-bold text-red-600">{truckProblems[i]}</span>}</td>
                        <td>{nguonGocLabel(t.nguon_goc)}</td>
                        <td className="text-right"><input inputMode="decimal" value={t.klText} onChange={(e) => patchTruck(t.trip_ref, { klText: e.target.value })} onBlur={() => blurTruck(t.trip_ref, "klText")} className={`${cellInput} w-28`} /></td>
                        <td className="text-right"><input inputMode="decimal" value={t.nmText} onChange={(e) => patchTruck(t.trip_ref, { nmText: e.target.value })} onBlur={() => blurTruck(t.trip_ref, "nmText")} className={`${cellInput} w-20 ${over ? badInput : ""}`} /></td>
                        <td className="text-right"><input inputMode="decimal" value={t.qcText} onChange={(e) => patchTruck(t.trip_ref, { qcText: e.target.value })} onBlur={() => blurTruck(t.trip_ref, "qcText")} className={`${cellInput} w-20 ${over ? badInput : ""}`} /></td>
                        <td className={`text-right font-code ${over ? "font-bold text-red-600" : "text-slate-500"}`}>{n.lech != null ? fmt2(n.lech) : "—"}</td>
                        <td className="text-right font-code">{n.nm != null ? fmtKg(n.qkNm) : "—"}</td>
                        <td className="text-right font-code">{n.qc != null ? fmtKg(n.qkQc) : "—"}</td>
                        <td className="text-right"><button type="button" onClick={() => setTrucks((prev) => prev.filter((x) => x.trip_ref !== t.trip_ref))} className="rounded-lg p-1.5 text-red-600 hover:bg-red-50" title="Bỏ xe"><Trash2 size={14} /></button></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 3. Rót & mương */}
        <section className="space-y-2">
          <h3 className="text-sm font-black text-slate-800">Rót & mương</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="block"><span className={labelCls}>Bắt đầu rót</span>
              <input type="datetime-local" value={batDau} onChange={(e) => setBatDau(e.target.value)} className={inputCls} /></label>
            <label className="block"><span className={labelCls}>Kết thúc rót</span>
              <input type="datetime-local" value={ketThuc} onChange={(e) => setKetThuc(e.target.value)} className={`${inputCls} ${rotTimeInvalid ? badInput : ""}`} /></label>
            <label className="block"><span className={labelCls}>Số mương</span>
              <input type="number" min={0} max={60} value={soMuong} onChange={(e) => setSoMuong(e.target.value)} className={inputCls} /></label>
            <label className="block"><span className={labelCls}>Giờ cán mương 1</span>
              <input type="datetime-local" value={gioCan1} onChange={(e) => setGioCan1(e.target.value)} className={`${inputCls} ${canTimeInvalid ? badInput : ""}`} /></label>
          </div>
          {rotTimeInvalid && <p className="text-xs font-semibold text-red-600">Giờ kết thúc rót đang nhỏ hơn giờ bắt đầu rót — nếu rót qua 00:00 hãy tăng sang ngày hôm sau.</p>}
          {canTimeInvalid && <p className="text-xs font-semibold text-red-600">Giờ cán mương 1 phải sau giờ rót — kiểm tra lại ngày (thường là sáng hôm sau).</p>}
          {schedule.length > 0 && (
            <>
              <div className="flex items-center justify-end gap-3">
                {firstMaNumeric && <button type="button" onClick={fillSequential} className="text-xs font-bold text-brand-700 hover:underline">Điền số mương liên tiếp từ M1</button>}
                <button type="button" onClick={() => setShowActual((v) => !v)} className="text-xs font-bold text-brand-700 hover:underline">
                  {showActual ? "Ẩn giờ cán thực tế" : "Ghi giờ cán thực tế"}
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="enterprise-table dense min-w-[900px]">
                  <thead><tr><th>Mương</th><th>Số mương</th><th>Giờ đánh đông</th><th className="text-right">Rót (ph)</th><th className="text-right">KL ước tính (kg)</th><th>Cán dự kiến</th><th className="text-right">Thành thục</th><th className="text-right">pH đđ Parem</th><th>pH đđ</th>{showActual && <th>Cán thực tế</th>}</tr></thead>
                  <tbody>
                    {schedule.map((r) => {
                      const ex = troughExtras[r.so_muong] || { ma: "", ph: "", thucTe: "", ghiChu: "" }
                      const setEx = (patch: Partial<TroughExtra>) => setTroughExtras((prev) => ({ ...prev, [r.so_muong]: { ...(prev[r.so_muong] || ex), ...patch } }))
                      const tgtt = r.tg_thanh_thuc_gio
                      const phExpected = r.la_bot ? null : paremPh(parem, tgtt, group)
                      const phWarn = !!(parem && outOfTol(parseDecimal(ex.ph), phExpected, parem.ph_dung_sai))
                      const thucTeIso = localInputToIso(ex.thucTe)
                      const tgttTt = thucTeIso && r.gio_danh_dong ? (new Date(thucTeIso).getTime() - new Date(r.gio_danh_dong).getTime()) / 3_600_000 : null
                      const tgttWarn = !!(parem && tgtt != null && tgttTt != null && Math.abs(tgttTt - tgtt) > parem.tgtt_dung_sai_gio + 1e-9)
                      const ma = troughMa(r.so_muong)
                      const maBad = !r.la_bot && (!ma || dupMa.has(ma))
                      return (
                        <tr key={r.so_muong} className={r.la_bot ? "bg-slate-50" : undefined}>
                          <td className="font-semibold">{r.so_muong}</td>
                          <td><input value={ex.ma} onChange={(e) => setEx({ ma: e.target.value.toUpperCase() })} maxLength={8}
                            className={`h-8 w-20 rounded-lg border px-2 text-sm outline-none focus:border-mod-600 ${maBad ? badInput : "border-slate-300"}`} /></td>
                          <td className="font-code">{r.la_bot ? "" : fmtTime(r.gio_danh_dong)}</td>
                          <td className="text-right font-code">{r.thoi_luong_rot_phut ?? ""}</td>
                          <td className="text-right font-code">{r.kl_uoc_tinh_kg != null ? fmtKg(r.kl_uoc_tinh_kg) : ""}</td>
                          <td className="font-code">{r.la_bot ? "" : fmtTime(r.gio_can_du_kien, true)}</td>
                          <td className={`whitespace-nowrap text-right font-code ${tgtt != null && tgtt < 0 ? "font-bold text-red-600" : ""}`}>{r.la_bot ? "" : fmtHours(tgtt)}</td>
                          <td className="text-right font-code text-slate-500">{phExpected != null ? fmt2(phExpected) : ""}</td>
                          <td><input inputMode="decimal" value={ex.ph} onChange={(e) => setEx({ ph: e.target.value })}
                            onBlur={() => { const n = parseDecimal(ex.ph); if (n != null) setEx({ ph: toInputText(n, 2) }) }}
                            title={phWarn && phExpected != null ? `Lệch Parem ${fmt2(phExpected)} quá ± ${fmt2(parem?.ph_dung_sai ?? 0)}` : undefined}
                            className={`h-8 w-20 rounded-lg border px-2 text-sm outline-none focus:border-mod-600 ${phWarn ? warnInput : "border-slate-300"}`} /></td>
                          {showActual && <td>{!r.la_bot && (
                            <div>
                              <input type="datetime-local" value={ex.thucTe} onChange={(e) => setEx({ thucTe: e.target.value })} className={`h-8 rounded-lg border px-2 text-sm ${tgttWarn ? warnInput : "border-slate-300"}`} />
                              {tgttTt != null && <span className={`block text-[11px] ${tgttWarn ? "font-semibold text-amber-700" : "text-slate-500"}`}>Thành thục thực tế {fmtHours(tgttTt)}</span>}
                            </div>
                          )}</td>}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <label className="block"><span className={labelCls}>Ghi chú</span>
            <textarea rows={2} value={ghiChu} onChange={(e) => setGhiChu(e.target.value)} className="w-full resize-none rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-mod-600" /></label>
        </section>
      </div>
    </ModalShell>
  )
}
