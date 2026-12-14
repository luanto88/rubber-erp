"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { AlertTriangle, FlaskConical, Plus, RefreshCw, Trash2, Truck, X } from "lucide-react"
import { ModalShell } from "@/app/dashboard/_components/modal-shell"
import { RequiredNoteSelect } from "@/app/dashboard/_components/required-note-select"
import { getFreshAuthSession } from "@/lib/auth"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { parseVehicleCode } from "@/app/dashboard/output/_components/output-types"
import { isCvGrade, stirMinutes, troughSchedule } from "@/lib/latex/schedule"
import { fmt2, fmtHours, parseDecimal, round2, toFixedInputText, toInputText } from "@/lib/latex/num"
import { calcMetaKg, tankQkHoKg } from "@/lib/latex/f04-model"
import { outOfTol, paremDrcTarget, paremFormic, paremGroup, paremPh, pickParemVersion, type ParemVersion } from "@/lib/latex/parem"
import {
  calcHasKgFromRate,
  checkPhDau,
  checkPhSauHas,
  isValidPh,
  pickThresholdVersion,
  pickTscFactor,
  tscGroupOf,
  tscToDrc,
  validatePhPair,
  type ThresholdVersion,
} from "@/lib/latex/settings-version"
import {
  chemAvgKgPerTon,
  findChemicalShortages,
  lp152GramFromDose,
  lp152KgFromDose,
  round3,
  type ChemicalSlotCode,
  type LatexChemicalConfig,
  type TankChemicalRow,
} from "@/lib/latex/chemicals"
import { visChemCode } from "@/lib/latex/regression"
import { STORAGE_STATUS_RECEIVING } from "@/lib/storage-status"
import { summarizeMissing, tankMissingFields } from "@/lib/latex/tank-completeness"
import {
  closeLatexTank,
  loadAvailableLatexTrips,
  loadLatexTankOccupancy,
  busyTroughOwner,
  latexTripBusinessKey,
  loadInventoryWarehousesAndItems,
  loadKddLotBalances,
  loadKddStockBalances,
  loadLatexChemicalConfig,
  loadNh3XeBalances,
  loadNh3XePools,
  loadParemVersions,
  loadProductionMnForDate,
  loadTankChemicals,
  loadTankLp152,
  loadTankProcessParam,
  loadThresholdVersions,
  nguonGocLabel,
  nguonGroup,
  saveLatexTank,
  saveTankLp152,
  suggestLp152,
  LATEX_TANK_POSITIONS,
  type LatexTankOccupancy,
  type AvailableTrip,
  type InvItemLite,
  type KddLotStock,
  type LatexTankRow,
  type LatexTankTrough,
  type LatexTankTruck,
  type Lp152Suggestion,
  type Nh3XeBalance,
  type Nh3XePool,
} from "@/lib/latex/tanks-client"
import type { LatestProcessParam } from "@/lib/process-latest"
import { issueLatexTankChemicals, syncLatexToProduction, type LatexTankChemicalInput } from "../latex-actions"
import { useArrowNav } from "./use-arrow-nav"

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
const DEFAULT_ROT_START = "13:00"
const ROT_MINUTES_PER_TROUGH = 5
/** Cộng phút vào chuỗi datetime-local "YYYY-MM-DDTHH:mm" (tính theo UTC thuần để không lệch múi giờ). */
function addMinutesLocal(v: string, minutes: number): string {
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/)
  if (!m) return v
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) + minutes * 60_000)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}
const fmtKg = (v: number) => v.toLocaleString("vi-VN", { maximumFractionDigits: 2 })
const fmtKg3 = (v: number) => v.toLocaleString("vi-VN", { maximumFractionDigits: 3 })
const fmtDateShort = (v: string | null | undefined) => (v ? v.split("-").reverse().join("/") : "")

function formatLpSuggestHint(s: Lp152Suggestion): string {
  const val = fmt2(s.lp152)
  if (s.nguonGoiY === "lich_su") return `Gợi ý ${val} (lịch sử ${s.maHo}${s.ngay ? ` ${fmtDateShort(s.ngay)}` : ""})`
  if (s.nguonGoiY === "tham_khao") return `Gợi ý ${val} (${s.maHo}, Mooney ${s.mooney})`
  if (s.nguonGoiY === "hoi_quy") return `Gợi ý ${val} (${s.maHo}${s.r2 != null ? `, R²=${s.r2.toFixed(2)}` : ""})`
  return `Gợi ý ${val} (gần nhất: Mooney ${s.mooney}, ${s.maHo}${s.ngay ? ` ${fmtDateShort(s.ngay)}` : ""})`
}

type TruckDraft = LatexTankTruck & {
  freshKg: number
  usedKg: number
  nh3CapRaw: number
  nh3CPct: number
  nh3Cap10Kg: number
  nh3UsedOtherKg: number
  klText: string
  /** Gam còn lại sau khi đốt 10 g mủ (TSC) — DRC NM tự tính. Rỗng + nmText có số = dữ liệu cũ nhập thẳng DRC. */
  tscText: string
  nmText: string
  qcText: string
  nh3Text: string
}
/** phManual: người dùng đã tự gõ / xoá pH đđ ⇒ không tự điền Parem nữa. */
type TroughExtra = { ma: string; ph: string; thucTe: string; ghiChu: string; phManual?: boolean }
type ChemDraft = {
  itemId: string
  cText: string
  /** Với NH3: là lượng Đổ hồ (bổ sung); với khe khác: là lượng Sử dụng (kg) */
  qtyText: string
  loHc: string
  /** Riêng LP152: true nếu người dùng sửa tay lượng kg thay vì để tự tính từ g/tấn × QK */
  manualKg?: boolean
}

type Props = {
  factoryId: string
  csrOptions: string[]
  chungNhanOptions?: string[]
  initial: LatexTankRow | null
  /** Vị trí hồ gợi ý khi tạo mới (H11…) */
  suggestedPosition: string
  /** Có quyền latex.lp152 (xem / nhập LP152) */
  canLp152: boolean
  /** Tên người thao tác (ghi lên phiếu xuất X-HO) */
  actorName?: string
  onClose: () => void
  /** warning: lưu xong nhưng việc phụ chưa xong (đồng bộ Sản lượng / LP152) */
  onSaved: (tankId: string, warning?: string) => void
}

const inputCls = "h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-mod-600 disabled:bg-slate-50"
const warnInput = "border-amber-400 bg-amber-50 focus:border-amber-500"
const badInput = "border-red-400 bg-red-50 focus:border-red-500"
const labelCls = "mb-1 block text-xs font-bold text-slate-600"
const cellInput = "h-8 rounded-lg border border-slate-300 px-2 text-right text-sm outline-none focus:border-mod-600"

function NumField({ label, value, onChange, digits = 2, fixed = false, compact = false, hint, warn, tone, extraAction }: {
  label: string
  value: string
  onChange: (v: string) => void
  digits?: number
  fixed?: boolean
  /** Gợi ý chữ 10px, tối đa 2 dòng (hàng thông số hồ). */
  compact?: boolean
  hint?: string | null
  warn?: string | null
  tone?: "warn" | "bad"
  extraAction?: { label: string; onClick: () => void } | null
}) {
  return (
    <label className="block">
      <span className={labelCls}>{label}</span>
      <input data-nav-seq="" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)}
        onBlur={() => { const n = parseDecimal(value); if (n != null) onChange(fixed ? toFixedInputText(n, digits) : toInputText(n, digits)) }}
        className={`${inputCls} ${tone === "bad" ? badInput : tone === "warn" ? warnInput : ""}`} />
      {warn ? (
        <span className={`mt-0.5 block ${compact ? "line-clamp-2 text-[10px] leading-tight" : "text-[11px]"} font-semibold ${tone === "bad" ? "text-red-600" : "text-amber-700"}`} title={compact ? warn : undefined}>
          {warn}
          {extraAction && (
            <button type="button" onClick={extraAction.onClick} className="ml-1.5 font-bold text-brand-700 underline">
              {extraAction.label}
            </button>
          )}
        </span>
      ) : hint ? (
        <span className={`mt-0.5 block ${compact ? "line-clamp-2 text-[10px] leading-tight" : "text-[11px]"} text-slate-500`} title={compact ? hint : undefined}>
          {hint}
          {extraAction && (
            <button type="button" onClick={extraAction.onClick} className="ml-1.5 font-bold text-brand-700 underline">
              {extraAction.label}
            </button>
          )}
        </span>
      ) : null}
    </label>
  )
}

function pickDefaultCv60(options: string[]): string {
  return options.find((c) => c.toUpperCase().endsWith("CV60")) || options[0] || ""
}

export function LatexTankForm({ factoryId, csrOptions, chungNhanOptions, initial, suggestedPosition, canLp152, actorName, onClose, onSaved }: Props) {
  const onArrowKeyDown = useArrowNav()
  const tank = initial?.tank || null
  const initNgay = tank?.ngay_danh_dong || getFactoryTodayISO()
  const certOptions = useMemo(() => {
    const base = chungNhanOptions && chungNhanOptions.length > 0 ? chungNhanOptions : ["PEFC CS", "Không"]
    const saved = initial?.ngan.chung_nhan?.trim()
    return saved && !base.includes(saved) ? [saved, ...base] : base
  }, [chungNhanOptions, initial?.ngan.chung_nhan])
  const [ngay, setNgay] = useState(initNgay)
  const [viTri, setViTri] = useState(tank?.vi_tri || suggestedPosition)
  const [csr, setCsr] = useState(() => tank?.csr_du_kien || pickDefaultCv60(csrOptions))
  const [nguon, setNguon] = useState(tank?.nguon_goc || "")
  const [chungNhan, setChungNhan] = useState(() => initial?.ngan.chung_nhan || "PEFC CS")
  const [theTich, setTheTich] = useState(toInputText(tank?.the_tich_lit, 0))
  // TSC hồ (g còn lại sau đốt 10 g) ⇒ DRC hồ tự tính; hồ cũ chỉ có DRC thẳng giữ ở drcHoLegacy
  const [tscHo, setTscHo] = useState(toFixedInputText(tank?.tsc_ho_g, 2))
  const drcHoLegacy = tank && tank.tsc_ho_g == null ? (tank.drc_ho_pct ?? null) : null
  const [cFormic, setCFormic] = useState(toFixedInputText(tank?.c_formic_pct, 2))
  const [phDau, setPhDau] = useState(toFixedInputText(tank?.ph_dau, 2))
  const [phHas, setPhHas] = useState(toFixedInputText(tank?.ph_co_has, 2))
  const [mooney, setMooney] = useState(toInputText(tank?.mooney_test_nhanh, 1))
  const [lp152, setLp152] = useState("")
  const [lp152Loaded, setLp152Loaded] = useState<number | null>(null)
  const [lp152Edited, setLp152Edited] = useState(false)
  const [lpSuggest, setLpSuggest] = useState<Lp152Suggestion | null>(null)
  const [ghiChu, setGhiChu] = useState(tank?.ghi_chu || "")
  // Mặc định (2026-12-12): bắt đầu rót = ngày đánh đông 13:00; kết thúc rót = bắt đầu + số mương × 5 phút
  // (tự tính tới khi người dùng sửa tay ô kết thúc); cán mương 1 = ngày đánh đông + 1, 05:00
  const [batDau, setBatDau] = useState(tank ? isoToLocalInput(tank.gio_bat_dau_rot) : `${initNgay}T${DEFAULT_ROT_START}`)
  const [ketThuc, setKetThuc] = useState(isoToLocalInput(tank?.gio_ket_thuc_rot))
  const [ketThucAuto, setKetThucAuto] = useState(!tank?.gio_ket_thuc_rot)
  const [soMuong, setSoMuong] = useState(tank?.so_muong ? String(tank.so_muong) : "")
  const [gioCan1, setGioCan1] = useState(tank ? isoToLocalInput(tank.gio_can_du_kien_1) : `${addDaysIso(initNgay, 1)}T05:00`)
  const [trucks, setTrucks] = useState<TruckDraft[]>(() =>
    (initial?.trucks || []).map((t) => ({
      ...t,
      freshKg: 0,
      usedKg: 0,
      nh3CapRaw: 0,
      nh3CPct: 10,
      nh3Cap10Kg: 0,
      nh3UsedOtherKg: 0,
      klText: toInputText(Number(t.khoi_luong_kg), 2),
      tscText: toFixedInputText(t.tsc_nm_g, 2),
      nmText: t.tsc_nm_g == null ? toFixedInputText(t.drc_nha_may_pct, 2) : "",
      qcText: toFixedInputText(t.drc_qlcl_pct, 2),
      nh3Text: Number(t.nh3_cap_xe_kg || 0) > 0 ? toInputText(Number(t.nh3_cap_xe_kg), 2) : "",
    })),
  )
  const [pullingRef, setPullingRef] = useState<string | null>(null)
  const [pullNote, setPullNote] = useState<string | null>(null)
  const [troughExtras, setTroughExtras] = useState<Record<string, TroughExtra>>(() => {
    const out: Record<string, TroughExtra> = {}
    for (const t of initial?.troughs || []) {
      out[t.so_muong] = { ma: t.ma_muong || "", ph: toFixedInputText(t.ph_danh_dong, 2), thucTe: isoToLocalInput(t.gio_can_thuc_te), ghiChu: t.ghi_chu || "", phManual: t.ph_danh_dong != null }
    }
    return out
  })
  const [showActual, setShowActual] = useState(() => (initial?.troughs || []).some((t) => t.gio_can_thuc_te))
  const [process, setProcess] = useState<LatestProcessParam | null>(null)
  const [thresholdVersions, setThresholdVersions] = useState<ThresholdVersion[]>([])
  const [paremVersions, setParemVersions] = useState<ParemVersion[]>([])
  const [trips, setTrips] = useState<AvailableTrip[]>([])
  const [tripsLoading, setTripsLoading] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  /** NH3 dư mang sang (quy 10%) theo "NGÀY|XE" — bể NH3 của xe trong ngày = Σ cấp ngày đó + dư mang sang. */
  const [nh3Bal, setNh3Bal] = useState<Map<string, Nh3XeBalance>>(new Map())
  /** Bể NH3 theo "NGÀY|XE" đúng công thức máy chủ (20261274); null = chưa có RPC ⇒ dùng cách tính cũ. */
  const [nh3Pools, setNh3Pools] = useState<Map<string, Nh3XePool> | null>(null)
  /** Khoá dữ liệu đã tải xong (chuyến theo ngày + hồ; bể NH3 theo danh sách xe) — chưa khớp ⇒ chưa đánh giá giới hạn. */
  const [tripsReadyKey, setTripsReadyKey] = useState<string | null>(null)
  const [nh3ReadyKey, setNh3ReadyKey] = useState<string | null>(null)
  /** Mã hồ + mương của các hồ khác — chặn trùng ngay khi nhập. */
  const [occupancy, setOccupancy] = useState<LatexTankOccupancy | null>(null)

  // Hóa chất tổ đánh đông (Đợt 2B)
  const [chemConfig, setChemConfig] = useState<LatexChemicalConfig | null>(null)
  const [invItems, setInvItems] = useState<InvItemLite[]>([])
  const [kddBalances, setKddBalances] = useState<Map<string, number>>(new Map())
  const [kddLots, setKddLots] = useState<Map<string, KddLotStock[]>>(new Map())
  const [savedChems, setSavedChems] = useState<TankChemicalRow[]>([])
  const [openSlots, setOpenSlots] = useState<ChemicalSlotCode[]>([])
  const [chemDrafts, setChemDrafts] = useState<Partial<Record<ChemicalSlotCode, ChemDraft>>>({})
  const nh3HydratedRefs = useRef<Set<string>>(new Set())

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const isCv = isCvGrade(csr)
  const group = paremGroup(csr)
  // Khi tạo hồ mới và danh sách CSR tải xong bất đồng bộ ⇒ mặc định chọn CV60
  useEffect(() => {
    if (tank || csr || csrOptions.length === 0) return
    const def = pickDefaultCv60(csrOptions)
    if (def) setCsr(def)
  }, [tank, csr, csrOptions])
  const settings = useMemo(() => pickThresholdVersion(thresholdVersions, ngay), [thresholdVersions, ngay])
  const parem = useMemo(() => pickParemVersion(paremVersions, ngay), [paremVersions, ngay])
  const invItemMap = useMemo(() => new Map(invItems.map((i) => [i.id, i])), [invItems])

  // Hóa chất ổn định độ nhớt đang chọn (PR0015 hoặc LP152 — 2 bảng tham khảo & gợi ý riêng)
  const visSlot = chemConfig?.slots.find((s) => s.slot_code === "lp152")
  const visItemId = chemDrafts.lp152?.itemId || visSlot?.default_item_id || ""
  const visItem = visItemId ? invItemMap.get(visItemId) : null
  const visChem = visChemCode(visItem?.code)
  const visDoseLabel = visItem ? `${visItem.code} (g/tấn)` : "LP152 (g/tấn)"

  useEffect(() => {
    let alive = true
    void loadThresholdVersions(factoryId).then((v) => { if (alive) setThresholdVersions(v) })
    void loadParemVersions(factoryId).then((v) => { if (alive) setParemVersions(v) })
    void (async () => {
      const [cfg, inv, existing] = await Promise.all([
        loadLatexChemicalConfig(factoryId),
        loadInventoryWarehousesAndItems(factoryId).catch(() => ({ warehouses: [], items: [] })),
        tank?.id ? loadTankChemicals(tank.id).catch(() => []) : Promise.resolve([]),
      ])
      const [bal, lots] = await Promise.all([
        loadKddStockBalances(factoryId, cfg.chem_warehouse_id).catch(() => new Map<string, number>()),
        loadKddLotBalances(factoryId, cfg.chem_warehouse_id).catch(() => new Map<string, KddLotStock[]>()),
      ])
      if (!alive) return
      setChemConfig(cfg)
      setInvItems(inv.items)
      setKddBalances(bal)
      setKddLots(lots)
      setSavedChems(existing)

      // Khởi tạo các khe mở sẵn (luôn mở Acid formic vì ô C% acid nằm trong bảng này) + các khe đã có dữ liệu + tự gợi ý số lô đang có tại KDD
      const savedBySlot = new Map(existing.map((c) => [c.slot_code, c]))
      const initialOpen: ChemicalSlotCode[] = ["acid_formic"]
      const drafts: Partial<Record<ChemicalSlotCode, ChemDraft>> = {}
      for (const s of cfg.slots) {
        const ex = savedBySlot.get(s.slot_code)
        const itemId = ex?.item_id || s.default_item_id || ""
        const defaultLot = itemId ? (lots.get(itemId)?.[0]?.lot_no || "") : ""
        if (ex) {
          if (!initialOpen.includes(s.slot_code)) initialOpen.push(s.slot_code)
          drafts[s.slot_code] = {
            itemId,
            cText: ex.c_pct != null ? toInputText(ex.c_pct, 2) : s.default_c_pct != null ? toInputText(s.default_c_pct, 2) : "",
            qtyText: s.slot_code === "nh3_10"
              ? (ex.do_ho_kg > 0 ? toInputText(ex.do_ho_kg, 3) : "")
              : (ex.su_dung_kg > 0 ? toInputText(ex.su_dung_kg, 3) : ""),
            loHc: ex.lo_hc || defaultLot,
            manualKg: s.slot_code === "lp152" || s.slot_code === "has" || s.slot_code === "meta_10" ? true : undefined,
          }
        } else {
          if (s.default_open && !initialOpen.includes(s.slot_code)) initialOpen.push(s.slot_code)
          drafts[s.slot_code] = {
            itemId,
            cText: s.default_c_pct != null ? toInputText(s.default_c_pct, 2) : "",
            qtyText: "",
            loHc: defaultLot,
          }
        }
      }
      setOpenSlots(initialOpen)
      setChemDrafts(drafts)
    })()
    return () => { alive = false }
  }, [factoryId, tank?.id])

  useEffect(() => {
    let alive = true
    void loadLatexTankOccupancy(factoryId, tank?.id).then((o) => { if (alive) setOccupancy(o) }).catch(() => { /* server vẫn chặn */ })
    return () => { alive = false }
  }, [factoryId, tank?.id])

  // LP152 / PR0015 đã nhập (bảng riêng — chỉ người có quyền đọc được)
  useEffect(() => {
    if (!canLp152 || !tank?.id) return
    let alive = true
    void loadTankLp152(tank.id).then((r) => {
      if (!alive || !r) return
      setLp152Loaded(r.lp152_g_per_tan)
      setLp152(toInputText(r.lp152_g_per_tan, 2))
      setLp152Edited(true)
    })
    return () => { alive = false }
  }, [canLp152, tank?.id])

  const mooneyVal = parseDecimal(mooney)
  useEffect(() => {
    if (!canLp152 || !isCv || mooneyVal == null) { setLpSuggest(null); return }
    let alive = true
    const t = setTimeout(() => {
      void suggestLp152(csr, nguon, mooneyVal, tank?.id, visChem).then((s) => {
        if (!alive) return
        setLpSuggest(s)
        // Điền ngay gợi ý vào ô nhập nếu người dùng chưa sửa tay
        if (s && !lp152Edited) {
          setLp152(toInputText(s.lp152, 2))
        }
      })
    }, 250)
    return () => { alive = false; clearTimeout(t) }
  }, [canLp152, isCv, csr, nguon, mooneyVal, tank?.id, visChem, lp152Edited])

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
        if (!a) return t
        const nh3Remain = Math.max(0, round3(a.nh3Cap10Kg - a.nh3UsedOtherKg))
        // Lần nạp đầu: nếu xe chưa có số NH3 dùng mà Điều xe đã cấp ⇒ điền sẵn số max (vd 15) vào ô nhập
        let nextNh3Text = t.nh3Text
        if (!nh3HydratedRefs.current.has(t.trip_ref)) {
          nh3HydratedRefs.current.add(t.trip_ref)
          if (!nextNh3Text.trim() && nh3Remain > 0) {
            nextNh3Text = toInputText(nh3Remain, 2)
          }
        }
        return {
          ...t,
          freshKg: a.freshKg,
          usedKg: a.usedKg,
          nh3CapRaw: a.nh3CapRaw,
          nh3CPct: a.nh3CPct,
          nh3Cap10Kg: a.nh3Cap10Kg,
          nh3UsedOtherKg: a.nh3UsedOtherKg,
          nh3Text: nextNh3Text,
        }
      }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setTripsLoading(false)
      setTripsReadyKey(`${ngay}|${tank?.id ?? ""}`)
    }
  }, [factoryId, ngay, tank?.id])
  useEffect(() => { void loadTrips() }, [loadTrips])

  // Dư NH3 mang sang của mọi xe có chuyến Mủ nước trong ngày (tải trước để gợi ý ngay khi chọn xe)
  const nh3XeList = useMemo(() => {
    const byDay = new Map<string, Set<string>>()
    const add = (day: string | null | undefined, xe: string | null | undefined) => {
      const d = String(day || ngay).slice(0, 10)
      const x = String(xe || "").trim().toUpperCase()
      if (!d || !x) return
      if (!byDay.has(d)) byDay.set(d, new Set())
      byDay.get(d)!.add(x)
    }
    for (const a of trips) add(a.trip._date || ngay, a.trip.so_xe)
    for (const t of trucks) add(t.ngay, t.so_xe)
    return [...byDay.entries()].map(([d, xs]) => `${d}=${[...xs].sort().join(",")}`).sort().join(";")
  }, [trips, trucks, ngay])
  useEffect(() => {
    const readyKey = `${nh3XeList}|${tank?.id ?? ""}`
    if (!nh3XeList) { setNh3Bal(new Map()); setNh3Pools(new Map()); setNh3ReadyKey(readyKey); return }
    let alive = true
    void (async () => {
      const next = new Map<string, Nh3XeBalance>()
      let pools: Map<string, Nh3XePool> | null = new Map()
      try {
        for (const part of nh3XeList.split(";")) {
          const [d, xs] = part.split("=")
          const xeArr = (xs || "").split(",")
          const m = await loadNh3XeBalances(d, xeArr)
          for (const [xe, b] of m) next.set(`${d}|${xe}`, b)
          const pm = await loadNh3XePools(d, xeArr, tank?.id)
          if (pm == null) pools = null
          else if (pools) for (const [xe, v] of pm) pools.set(`${d}|${xe}`, v)
        }
      } catch (e) {
        if (alive) setError((e as Error).message)
      }
      if (alive) { setNh3Bal(next); setNh3Pools(pools); setNh3ReadyKey(readyKey) }
    })()
    return () => { alive = false }
  }, [nh3XeList, tank?.id])

  // Kết thúc rót tự tính = bắt đầu + số mương × 5 phút (khi chưa sửa tay)
  useEffect(() => {
    if (!ketThucAuto) return
    const n = Number(soMuong) || 0
    const next = batDau && n > 0 ? addMinutesLocal(batDau, n * ROT_MINUTES_PER_TROUGH) : ""
    setKetThuc((prev) => (prev === next ? prev : next))
  }, [ketThucAuto, batDau, soMuong])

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
  const tscGroup = tscGroupOf(nguon)
  const heSoXe = pickTscFactor(settings, tscGroup, "xe")
  const heSoHo = pickTscFactor(settings, tscGroup, "ho")
  const xeDayKey = (day: string | null | undefined, xe: string | null | undefined) =>
    `${String(day || ngay).slice(0, 10)}|${String(xe || "").trim().toUpperCase()}`
  // Bể NH3 (quy 10%) của xe trong ngày: Σ (cấp − đã dùng ở hồ khác) các chuyến Mủ nước của xe trong ngày + dư mang sang
  const nh3PoolByXeDay = useMemo(() => {
    const m = new Map<string, number>()
    // Có RPC 20261274: đúng công thức máy chủ (cấp trong ngày + dư − đã dùng ở hồ khác, theo xe/ngày, không cắt âm từng chuyến)
    if (nh3Pools) {
      for (const [k, v] of nh3Pools) m.set(k, Math.max(0, round3(v.cap10 + v.du_quy10 - v.used_other)))
      return m
    }
    for (const a of trips) {
      const k = xeDayKey(a.trip._date || ngay, a.trip.so_xe)
      m.set(k, round3((m.get(k) || 0) + Math.max(0, a.nh3Cap10Kg - a.nh3UsedOtherKg)))
    }
    for (const [k, b] of nh3Bal) m.set(k, round3((m.get(k) || 0) + b.du_quy10))
    return m
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trips, nh3Bal, nh3Pools, ngay])
  /** Diễn giải bể NH3 của xe/ngày (tooltip). */
  const nh3PoolText = (k: string) => {
    const v = nh3Pools?.get(k)
    if (!v) return undefined
    return `Cấp trong ngày ${fmtKg(v.cap10)} + dư mang sang ${fmtKg(v.du_quy10)} − đã dùng ở hồ khác ${fmtKg(v.used_other)} (kg quy 10%)`
  }
  const truckNums = trucks.map((t) => {
    const kl = parseDecimal(t.klText) ?? 0
    const tsc = parseDecimal(t.tscText)
    const nmLegacy = t.tscText.trim() ? null : parseDecimal(t.nmText)
    const nm = tsc != null ? tscToDrc(tsc, heSoXe) : nmLegacy
    const qc = parseDecimal(t.qcText)
    const nh3 = parseDecimal(t.nh3Text) ?? 0
    return { kl, tsc, nm, nmLegacy, qc, nh3, lech: nm != null && qc != null ? round2(nm - qc) : null, qkNm: nm != null ? (kl * nm) / 100 : 0, qkQc: qc != null ? (kl * qc) / 100 : 0 }
  })
  // Chỉ đánh giá giới hạn KL / NH3 khi chuyến + bể NH3 đã tải xong đúng khoá hiện tại (tránh chớp "≤ 0" lúc mở form)
  const tripsReady = tripsReadyKey === `${ngay}|${tank?.id ?? ""}`
  const nh3Ready = tripsReady && nh3ReadyKey === `${nh3XeList}|${tank?.id ?? ""}`
  const limitsReady = trucks.length === 0 || (tripsReady && nh3Ready)
  /** NH3 tối đa cho dòng i = bể của xe/ngày − NH3 các dòng khác cùng xe/ngày trong form. */
  const nh3MaxAt = (i: number) => {
    const t = trucks[i]
    const k = xeDayKey(t.ngay, t.so_xe)
    const pool = nh3PoolByXeDay.get(k) || 0
    const others = trucks.reduce((s, x, j) => (j !== i && xeDayKey(x.ngay, x.so_xe) === k ? s + Math.max(0, truckNums[j].nh3) : s), 0)
    return Math.max(0, round3(pool - others))
  }
  // Sản lượng là gốc: chuyến có Sản lượng gốc ⇒ KL ≤ Sản lượng − đã đổ hồ khác, DRC QLCL theo Sản lượng (server ghi đè)
  const availByRef = new Map(trips.map((a) => [a.trip.ref, a]))
  const lockAt = (i: number): AvailableTrip | null => {
    if (!tripsReady) return null
    const a = availByRef.get(trucks[i]?.trip_ref)
    return a && a.prodLocked ? a : null
  }
  const klLimitAt = (i: number): number | null => {
    const a = lockAt(i)
    return a ? Math.max(0, round2(a.freshKg - a.usedKg)) : null
  }
  const tongTuoi = truckNums.reduce((s, t) => s + t.kl, 0)
  const quyKho = truckNums.reduce((s, t) => s + t.qkNm, 0)
  const quyKhoQc = truckNums.reduce((s, t) => s + t.qkQc, 0)
  const tuoiQc = truckNums.reduce((s, t) => s + (t.qc != null ? t.kl : 0), 0)
  const drcBq = tongTuoi > 0 ? (quyKho / tongTuoi) * 100 : null
  const drcBqQc = tuoiQc > 0 ? (quyKhoQc / tuoiQc) * 100 : null
  const totalNh3CapXe = round3(truckNums.reduce((s, t) => s + Math.max(0, t.nh3), 0))
  const theTichVal = parseDecimal(theTich)
  const stir = stirMinutes(theTichVal)

  // ─── Hồ: QK hồ, DRC mục tiêu, pH đầu / pH sau HAS (1–14 & pH sau ≤ pH đầu), C% formic, LP152 ───
  const tscHoVal = parseDecimal(tscHo)
  const drcHoVal = tscHoVal != null ? tscToDrc(tscHoVal, heSoHo) : drcHoLegacy
  // QK hồ: có TSC ⇒ lít × DRC (DRC đã nhân hệ số hồ); hồ cũ nhập DRC thẳng ⇒ × hệ số lít → kg
  const qkHo = tankQkHoKg({ theTichLit: theTichVal, tscHoG: tscHoVal, drcHoPct: drcHoVal, heSoLitKg: settings.he_so_lit_kg })
  const tscHoBad = tscHo.trim() !== "" && (tscHoVal == null || drcHoVal == null)
  const qkLechPct = qkHo && qkHo > 0 && quyKho > 0 ? ((quyKho - qkHo) / qkHo) * 100 : null
  const qkWarn = qkLechPct != null && Math.abs(qkLechPct) > settings.qk_lech_pct
  const drcTarget = paremDrcTarget(parem, group)
  const drcHoWarn = !!(drcTarget && outOfTol(drcHoVal, drcTarget.target, drcTarget.tol))

  const phDauVal = parseDecimal(phDau)
  const phHasVal = parseDecimal(phHas)
  const phDauBad = phDau.trim() !== "" && !isValidPh(phDauVal)
  const phHasRangeBad = isCv && phHas.trim() !== "" && !isValidPh(phHasVal)
  const phHasHigherBad = isCv && phDauVal != null && phHasVal != null && phHasVal > phDauVal + 1e-9
  const phPairErr = validatePhPair(phDauVal, isCv ? phHasVal : null)

  const phDauCheck = checkPhDau(settings, csr, phDauVal)
  const phHasCheck = isCv ? checkPhSauHas(settings, csr, phHasVal) : { rule: null, min: null, warn: false, hint: null, message: null }
  const phForFormic = group === "CV" ? phHasVal : phDauVal
  const formicExpected = paremFormic(parem, phForFormic, group)
  const cFormicVal = parseDecimal(cFormic)
  const formicWarn = !!(parem && outOfTol(cFormicVal, formicExpected, parem.formic_dung_sai))
  const lp152Val = parseDecimal(lp152)
  const lpWarn = !!(lpSuggest && lp152Val != null && Math.abs(lp152Val - lpSuggest.lp152) > settings.lp152_dung_sai + 1e-9)

  // Tự mở khe LP152 trong khối Hóa chất khi có liều LP152 > 0 & tự tính lượng kg (nếu chưa sửa tay)
  const autoLp152Kg = isCv ? lp152KgFromDose(lp152Val, quyKho) : 0
  const autoLp152Gram = isCv ? lp152GramFromDose(lp152Val, quyKho) : 0
  // Định mức HAS cho CV50/CV60 (mặc định 1,5 kg/tấn, đổi được theo mùa ở Ngưỡng kiểm hồ)
  const hasBaseQkKg = quyKho > 0 ? quyKho : (qkHo ?? 0)
  const autoHasKg = isCv ? calcHasKgFromRate(settings.has_kg_per_tan, hasBaseQkKg) : 0
  // Định mức Meta 10% (mọi chủng loại, mặc định 0,1 kg/tấn QK hồ; thiếu QK hồ ⇒ Σ QK NM xe)
  const metaBaseQkKg = qkHo != null && qkHo > 0 ? qkHo : quyKho
  const autoMetaKg = calcMetaKg(settings.meta_kg_per_tan, metaBaseQkKg)

  const schedule = useMemo(() => troughSchedule({
    batDauRot: localInputToIso(batDau),
    ketThucRot: localInputToIso(ketThuc),
    soMuong: Number(soMuong) || 0,
    quyKhoKg: quyKho,
    gioCan1: localInputToIso(gioCan1),
    congSuatTanGio: process?.cong_suat_tan_gio ?? tank?.cong_suat_tan_gio ?? null,
  }), [batDau, ketThuc, soMuong, quyKho, gioCan1, process, tank?.cong_suat_tan_gio])

  /** pH đđ hiệu lực của mương: người dùng đã gõ / xoá ⇒ đúng ô; chưa động vào ⇒ tự điền pH dự kiến Parem. */
  const phTextOf = (soMuong: string, expected: number | null): string => {
    const ex = troughExtras[soMuong]
    if (ex?.phManual) return ex.ph
    if (ex?.ph?.trim()) return ex.ph
    return expected != null ? toFixedInputText(expected, 2) : ""
  }
  const phExpectedOf = (r: (typeof schedule)[number]) => (r.la_bot ? null : paremPh(parem, r.tg_thanh_thuc_gio, group))

  const pickedRefs = new Set(trucks.map((t) => t.trip_ref))
  // 1 chuyến (ngày + xe + chuyến) chỉ được chọn 1 lần dù có ở 2 phiếu Điều xe
  const tripKeyOf = (a: AvailableTrip) => latexTripBusinessKey(a.trip._date || ngay, a.trip.so_xe, a.trip.chuyen)
  const pickedKeys = new Set(trucks.map((t) => latexTripBusinessKey(t.ngay || ngay, t.so_xe, t.chuyen)))
  const addTrip = (a: AvailableTrip) => {
    if (pickedRefs.has(a.trip.ref)) return
    if (pickedKeys.has(tripKeyOf(a))) {
      setError(`Xe ${a.trip.so_xe} chuyến ${a.trip.chuyen} đã có trong hồ — mỗi chuyến chỉ chọn 1 lần.`)
      return
    }
    const remain = a.freshKg > 0 ? Math.max(0, a.freshKg - a.usedKg) : 0
    // NH3 gợi ý = phần còn lại trong bể của xe/ngày (cấp các chuyến trong ngày + dư mang sang) trừ dòng khác cùng xe trong form
    const k = xeDayKey(a.trip._date || ngay, a.trip.so_xe)
    const usedInForm = trucks.reduce((sum, x, j) => (xeDayKey(x.ngay, x.so_xe) === k ? sum + Math.max(0, truckNums[j].nh3) : sum), 0)
    const nh3Remain = Math.max(0, round3((nh3PoolByXeDay.get(k) || 0) - usedInForm))
    setTrucks((prev) => [...prev, {
      trip_ref: a.trip.ref, ngay: a.trip._date || ngay, so_xe: a.trip.so_xe, chuyen: a.trip.chuyen,
      nguon_goc: a.trip.ghi_chu || "", khoi_luong_kg: round2(remain), drc_nha_may_pct: null, drc_qlcl_pct: a.drcQlcl,
      nh3_cap_xe_kg: nh3Remain,
      freshKg: a.freshKg, usedKg: a.usedKg,
      nh3CapRaw: a.nh3CapRaw, nh3CPct: a.nh3CPct, nh3Cap10Kg: a.nh3Cap10Kg, nh3UsedOtherKg: a.nh3UsedOtherKg,
      klText: remain > 0 ? toInputText(remain, 2) : "", tscText: "", nmText: "",
      // Mất mạng: kể cả chuyến đã chia hồ khác vẫn kéo DRC QLCL từ Sản lượng
      qcText: a.drcQlcl != null ? toFixedInputText(a.drcQlcl, 2) : "",
      // Tự gợi ý lượng NH3 quy 10% còn lại từ Điều xe
      nh3Text: nh3Remain > 0 ? toInputText(nh3Remain, 2) : "",
    }])
    if (trucks.length === 0 && !tank) setNguon(a.trip.ghi_chu || "")
  }
  const patchTruck = (ref: string, patch: Partial<TruckDraft>) =>
    setTrucks((prev) => prev.map((t) => (t.trip_ref === ref ? { ...t, ...patch } : t)))
  const blurTruck = (ref: string, key: "tscText" | "nmText" | "qcText" | "klText" | "nh3Text") =>
    setTrucks((prev) => prev.map((t) => {
      if (t.trip_ref !== ref) return t
      const n = parseDecimal(t[key])
      if (n == null) return t
      const fixedKeys = key === "tscText" || key === "nmText" || key === "qcText"
      return { ...t, [key]: fixedKeys ? toFixedInputText(n, 2) : toInputText(n, 2) }
    }))

  /** Mất mạng: lấy lại KL tươi + DRC QLCL từ Sản lượng cho 1 xe của hồ. */
  const pullTruckFromProduction = async (t: TruckDraft) => {
    const tripDate = t.ngay || ngay
    if (!tripDate || !t.so_xe) return
    setPullingRef(t.trip_ref)
    setPullNote(null)
    try {
      const prodMap = await loadProductionMnForDate(factoryId, tripDate)
      const pk = `${parseVehicleCode(t.so_xe).base_xe.toUpperCase()}|${Number(t.chuyen) || 1}`
      const prod = prodMap.get(pk)
      const avail = trips.find((x) => x.trip.ref === t.trip_ref)
      const freshKg = prod && prod.mnTuoi > 0 ? prod.mnTuoi : avail?.freshKg || 0
      const drcQlcl = prod?.mnDrc ?? avail?.drcQlcl ?? null
      const usedOther = avail?.usedKg ?? t.usedKg ?? 0
      if (freshKg <= 0 && drcQlcl == null) {
        setPullNote(`Chưa có số Sản lượng cho ${t.so_xe} c${t.chuyen} ngày ${fmtDateShort(tripDate)}.`)
        return
      }
      const nextPatch: Partial<TruckDraft> = { freshKg, usedKg: usedOther }
      if (freshKg > 0) {
        const remain = Math.max(0, round2(freshKg - usedOther))
        nextPatch.klText = remain > 0 ? toInputText(remain, 2) : toInputText(freshKg, 2)
      }
      if (drcQlcl != null) {
        nextPatch.qcText = toFixedInputText(drcQlcl, 2)
        nextPatch.drc_qlcl_pct = drcQlcl
      }
      patchTruck(t.trip_ref, nextPatch)
      setPullNote(`Đã lấy từ Sản lượng cho ${t.so_xe} c${t.chuyen}${freshKg > 0 ? ` · tươi ${fmtKg(freshKg)} kg` : ""}${drcQlcl != null ? ` · DRC QLCL ${fmt2(drcQlcl)}%` : ""}.`)
    } catch (e) {
      setPullNote(`Không lấy được từ Sản lượng: ${(e as Error).message}`)
    } finally {
      setPullingRef(null)
    }
  }

  const truckProblems = trucks.map((t, i) => {
    const n = truckNums[i]
    if (nguonGroup(t.nguon_goc) !== nguonGroup(nguon)) return "Khác mã nguồn gốc với hồ"
    if (t.tscText.trim() && n.nm == null) return "TSC phải lớn hơn 0 và tối đa 10 g"
    if (!t.tscText.trim() && t.nmText.trim() && (n.nm == null || n.nm <= 0 || n.nm > 100)) return "DRC NM không hợp lệ"
    if (t.qcText.trim() && (n.qc == null || n.qc <= 0 || n.qc > 100)) return "DRC QLCL không hợp lệ"
    if (n.lech != null && Math.abs(n.lech) > settings.drc_lech_max + 1e-9) return `Lệch DRC ${fmt2(Math.abs(n.lech))} > ${fmt2(settings.drc_lech_max)}`
    const lim = klLimitAt(i)
    if (lim != null && n.kl > lim + 0.5) return `KL vượt Sản lượng còn lại (≤ ${fmtKg(lim)} kg)`
    return null
  })
  // DRC QLCL của xe có Sản lượng gốc luôn theo Sản lượng (chỉ đọc)
  useEffect(() => {
    if (trips.length === 0) return
    setTrucks((prev) => {
      let changed = false
      const next = prev.map((t) => {
        const a = trips.find((x) => x.trip.ref === t.trip_ref)
        if (!a || !a.prodLocked || a.drcQlcl == null) return t
        const txt = toFixedInputText(a.drcQlcl, 2)
        if (t.qcText === txt) return t
        changed = true
        return { ...t, qcText: txt, drc_qlcl_pct: a.drcQlcl }
      })
      return changed ? next : prev
    })
  }, [trips])
  // Lỗi chặn lưu (hiện ở chân form)
  const blockers: string[] = []
  if (tscHoBad) blockers.push("TSC hồ ≤ 10 g")
  truckProblems.forEach((p, i) => { if (p) blockers.push(`${trucks[i].so_xe} c${trucks[i].chuyen}: ${p}`) })
  truckNums.forEach((t, i) => { if (nh3Ready && t.nh3 > 0 && t.nh3 > nh3MaxAt(i) + 0.001) blockers.push(`${trucks[i].so_xe} c${trucks[i].chuyen}: NH3 vượt`) })

  // ─── Hóa chất tổ đánh đông: tính tồn khả dụng (KDD + hoàn lại phiếu X-HO cũ của chính hồ) ───
  const availableKdd = useMemo(() => {
    const m = new Map(kddBalances)
    for (const c of savedChems) {
      m.set(c.item_id, round3((m.get(c.item_id) || 0) + Number(c.su_dung_kg || 0)))
    }
    return m
  }, [kddBalances, savedChems])

  /** Số lô khả dụng tại KDD theo từng item_id (gồm cả lô đã lưu của chính hồ nếu đang sửa). */
  const availableLotsByItem = useMemo(() => {
    const out = new Map<string, KddLotStock[]>()
    for (const [itemId, list] of kddLots.entries()) {
      out.set(itemId, list.map((x) => ({ ...x })))
    }
    for (const c of savedChems) {
      const lot = (c.lo_hc || "").trim()
      if (!lot) continue
      const list = out.get(c.item_id) || []
      const existing = list.find((x) => x.lot_no === lot)
      if (existing) {
        existing.on_hand = round3(existing.on_hand + Number(c.su_dung_kg || 0))
      } else {
        list.push({ lot_no: lot, expiry_date: null, on_hand: round3(Number(c.su_dung_kg || 0)) })
      }
      out.set(c.item_id, list)
    }
    return out
  }, [kddLots, savedChems])

  const visibleSlots = useMemo(() => {
    if (!chemConfig) return []
    const set = new Set<ChemicalSlotCode>(openSlots)
    set.add("acid_formic")
    if (totalNh3CapXe > 0) set.add("nh3_10")
    if (isCv && autoLp152Kg > 0) set.add("lp152")
    return chemConfig.slots.filter((s) => (!s.cv_only || isCv) && set.has(s.slot_code))
  }, [chemConfig, openSlots, totalNh3CapXe, isCv, autoLp152Kg])

  const closedSlots = useMemo(() => {
    if (!chemConfig) return []
    const vis = new Set(visibleSlots.map((s) => s.slot_code))
    return chemConfig.slots.filter((s) => (!s.cv_only || isCv) && !vis.has(s.slot_code))
  }, [chemConfig, visibleSlots, isCv])

  const computedChemLines = useMemo<LatexTankChemicalInput[]>(() => {
    return visibleSlots.map((slot) => {
      const d = chemDrafts[slot.slot_code] || { itemId: slot.default_item_id || "", cText: "", qtyText: "", loHc: "" }
      const itemId = d.itemId || slot.default_item_id || ""
      const defaultLot = itemId ? (availableLotsByItem.get(itemId)?.[0]?.lot_no || null) : null
      const resolvedLot = d.loHc.trim() || defaultLot
      // Acid formic đồng bộ 1 nguồn duy nhất với ô C% acid formic ở phần thông số phía trên
      const cVal = slot.slot_code === "acid_formic" ? cFormicVal : (parseDecimal(d.cText) ?? slot.default_c_pct)
      if (slot.slot_code === "nh3_10") {
        const doHo = Math.max(0, parseDecimal(d.qtyText) ?? 0)
        const suDung = round3(totalNh3CapXe + doHo)
        return {
          slot_code: slot.slot_code,
          item_id: itemId,
          c_pct: cVal,
          cap_xe_kg: totalNh3CapXe,
          do_ho_kg: round3(doHo),
          su_dung_kg: suDung,
          lo_hc: resolvedLot,
        }
      }
      if (slot.slot_code === "has" || slot.slot_code === "meta_10") {
        const manualVal = d.manualKg ? parseDecimal(d.qtyText) : null
        const suDung = round3(Math.max(0, manualVal ?? (slot.slot_code === "has" ? autoHasKg : autoMetaKg)))
        return {
          slot_code: slot.slot_code,
          item_id: itemId,
          c_pct: cVal,
          cap_xe_kg: 0,
          do_ho_kg: suDung,
          su_dung_kg: suDung,
          lo_hc: resolvedLot,
        }
      }
      if (slot.slot_code === "lp152") {
        const manualVal = d.manualKg ? parseDecimal(d.qtyText) : null
        const suDung = round3(Math.max(0, manualVal ?? autoLp152Kg))
        return {
          slot_code: slot.slot_code,
          item_id: itemId,
          c_pct: cVal,
          cap_xe_kg: 0,
          do_ho_kg: suDung,
          su_dung_kg: suDung,
          lo_hc: resolvedLot,
        }
      }
      const suDung = round3(Math.max(0, parseDecimal(d.qtyText) ?? 0))
      return {
        slot_code: slot.slot_code,
        item_id: itemId,
        c_pct: cVal,
        cap_xe_kg: 0,
        do_ho_kg: suDung,
        su_dung_kg: suDung,
        lo_hc: resolvedLot,
      }
    })
  }, [visibleSlots, chemDrafts, availableLotsByItem, cFormicVal, totalNh3CapXe, autoLp152Kg, autoHasKg, autoMetaKg])

  const positiveChemLines = useMemo(() => computedChemLines.filter((l) => l.su_dung_kg > 0), [computedChemLines])
  const chemShortages = useMemo(() => findChemicalShortages(positiveChemLines, availableKdd), [positiveChemLines, availableKdd])
  const shortageItemSet = useMemo(() => new Set(chemShortages.map((s) => s.item_id)), [chemShortages])

  // "Đã điền đủ thông tin hồ" — điều kiện để Đóng hồ (vẫn cho lưu khi chưa đủ)
  const missingFields = tankMissingFields({
    csr, isCv,
    trucks: trucks.map((t, i) => ({ so_xe: t.so_xe || "", chuyen: Number(t.chuyen) || 1, kl: truckNums[i].kl, nm: truckNums[i].nm, qc: truckNums[i].qc })),
    tscHoMissing: tscHoVal == null && drcHoLegacy == null,
    batDauRot: localInputToIso(batDau), soMuong: Number(soMuong) || 0, gioCan1: localInputToIso(gioCan1),
    theTich: theTichVal, drcHo: drcHoVal, phDau: phDauVal, phHas: phHasVal, mooney: mooneyVal, cFormic: cFormicVal,
    troughs: schedule.map((r) => ({ so_muong: r.so_muong, ma: troughExtras[r.so_muong]?.ma, la_bot: r.la_bot, ph: parseDecimal(phTextOf(r.so_muong, phExpectedOf(r))) })),
    chemKg: {
      acid_formic: computedChemLines.find((l) => l.slot_code === "acid_formic")?.su_dung_kg || 0,
      has: computedChemLines.find((l) => l.slot_code === "has")?.su_dung_kg || 0,
    },
  })
  const isComplete = missingFields.length === 0
  const canCloseHere = !initial?.ngan.trang_thai || initial.ngan.trang_thai === STORAGE_STATUS_RECEIVING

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
  // Mương còn bận ở hồ khác (cùng ngày, hoặc hồ đó chưa "Đã sản xuất") — chặn cứng
  const busyOf = (so: string) => busyTroughOwner(occupancy, troughMa(so), ngay)
  const busyTroughs = schedule.filter((r) => !r.la_bot && troughMa(r.so_muong) && busyOf(r.so_muong))
  const posKey = viTri.trim().toUpperCase()
  const dupTank = !!(occupancy && posKey && ngay && occupancy.tankKeys.has(`${ngay}|${posKey}`))
  if (dupTank) blockers.unshift(`${posKey} ngày ${fmtDateShort(ngay)} đã có`)
  for (const r of busyTroughs) blockers.push(`Mương ${troughMa(r.so_muong)} còn bận (${busyOf(r.so_muong)!.maHo})`)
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

  const patchChem = (code: ChemicalSlotCode, patch: Partial<ChemDraft>) =>
    setChemDrafts((prev) => {
      const slot = chemConfig?.slots.find((s) => s.slot_code === code)
      const base: ChemDraft = prev[code] || { itemId: slot?.default_item_id || "", cText: slot?.default_c_pct != null ? toInputText(slot.default_c_pct, 2) : "", qtyText: "", loHc: "" }
      return { ...prev, [code]: { ...base, ...patch } }
    })

  const handleSave = async (closeAfter = false) => {
    setError(null)
    if (closeAfter && !isComplete) return setError(`Chưa đủ thông tin để đóng hồ: ${summarizeMissing(missingFields)}.`)
    if (!ngay) return setError("Chọn ngày đánh đông.")
    const pos = viTri.trim().toUpperCase()
    if (!pos || pos.length > 10) return setError("Nhập vị trí hồ (vd H11).")
    if (dupTank) return setError(`${pos} ngày ${fmtDateShort(ngay)} đã có — chọn mã hồ khác.`)
    if (theTichVal !== null && theTichVal <= 0) return setError("Thể tích hồ phải lớn hơn 0.")
    if (tscHo.trim() && tscHoVal != null && drcHoVal == null) return setError("TSC hồ phải lớn hơn 0 và tối đa 10 g.")
    if (tscHo.trim() && tscHoVal == null) return setError("TSC hồ không hợp lệ.")
    if (phDauBad) return setError("pH đầu phải trong khoảng 1 – 14.")
    if (phPairErr) return setError(phPairErr)
    const soMuongVal = Number(soMuong) || 0
    if (soMuongVal < 0 || soMuongVal > 60) return setError("Số mương phải từ 0 đến 60.")
    if (rotTimeInvalid) return setError("Giờ kết thúc rót phải sau hoặc bằng giờ bắt đầu rót (kiểm tra lại ngày nếu rót qua 00:00).")
    if (canTimeInvalid) return setError("Giờ cán mương 1 phải sau giờ rót mương (thường là sáng hôm sau).")
    {
      const seen = new Set<string>()
      for (const t of trucks) {
        const k = latexTripBusinessKey(t.ngay || ngay, t.so_xe, t.chuyen)
        if (seen.has(k)) return setError(`Xe ${t.so_xe} chuyến ${t.chuyen} bị chọn 2 lần — bỏ bớt 1 dòng trước khi lưu.`)
        seen.add(k)
      }
    }
    if (!limitsReady) return setError("Đang tải giới hạn Sản lượng / NH3 — chờ vài giây rồi lưu lại.")
    const bad = truckProblems.findIndex(Boolean)
    if (bad >= 0) return setError(`Xe ${trucks[bad].so_xe} c${trucks[bad].chuyen}: ${truckProblems[bad]} — sửa trước khi lưu.`)
    const badNh3Idx = truckNums.findIndex((t, i) => t.nh3 < 0 || (t.nh3 > 0 && t.nh3 > nh3MaxAt(i) + 0.001))
    if (badNh3Idx >= 0) {
      const tr = trucks[badNh3Idx]
      const tn = truckNums[badNh3Idx]
      return setError(
        tn.nh3 < 0
          ? `Xe ${tr.so_xe} c${tr.chuyen}: NH3 dùng không được âm.`
          : `Xe ${tr.so_xe} c${tr.chuyen}: NH3 dùng phải ≤ ${fmtKg(nh3MaxAt(badNh3Idx))} (quy 10%, gồm dư mang sang).`,
      )
    }
    if (truckNums.some((t) => !(t.kl > 0))) return setError("KL tươi của xe phải lớn hơn 0.")
    const missingMa = schedule.find((r) => !r.la_bot && !troughMa(r.so_muong))
    if (missingMa) return setError(`Nhập số mương thực tế cho ${missingMa.so_muong}.`)
    if (dupMa.size > 0) return setError(`Số mương ${[...dupMa].join(", ")} bị trùng trong hồ.`)
    if (busyTroughs.length > 0) {
      const b = busyOf(busyTroughs[0].so_muong)!
      return setError(`Mương ${troughMa(busyTroughs[0].so_muong)} còn bận: đang chứa mủ của ${b.maHo} ngày ${fmtDateShort(b.ngay)} (${b.trangThai}) — chưa cán xong.`)
    }
    for (const r of schedule) {
      const phT = phTextOf(r.so_muong, phExpectedOf(r))
      if (phT.trim() && !isValidPh(parseDecimal(phT))) {
        return setError(`pH đánh đông của ${r.so_muong} phải trong khoảng 1 – 14.`)
      }
    }

    // Tiền kiểm hóa chất tổ đánh đông (chặn trước khi lưu nếu có hóa chất > 0 mà thiếu kho / thiếu tồn)
    if (positiveChemLines.length > 0) {
      if (!chemConfig?.chem_warehouse_id) {
        return setError("Chưa chọn kho tổ đánh đông (KDD) trong Cài đặt → Dây chuyền Mủ nước → Hóa chất tổ đánh đông.")
      }
      const missingItem = positiveChemLines.find((l) => !l.item_id)
      if (missingItem) {
        const lbl = chemConfig.slots.find((s) => s.slot_code === missingItem.slot_code)?.label || missingItem.slot_code
        return setError(`Chọn mã vật tư Kho cho hóa chất "${lbl}" trước khi lưu.`)
      }
      if (chemShortages.length > 0) {
        const s = chemShortages[0]
        const it = invItemMap.get(s.item_id)
        return setError(
          `Vật tư "${it?.name || s.item_id}" (${it?.code || ""}) chỉ còn ${fmtKg3(s.available)} kg tại kho tổ (cần ${fmtKg3(s.need)} kg) — lập phiếu chuyển kho từ Kho B.`,
        )
      }
    }

    setSaving(true)
    try {
      const troughs: LatexTankTrough[] = schedule.map((r) => {
        const ex = troughExtras[r.so_muong]
        return {
          so_muong: r.so_muong, ma_muong: r.la_bot ? (ex?.ma?.trim().toUpperCase() || null) : troughMa(r.so_muong),
          la_bot: r.la_bot, thoi_luong_rot_phut: r.thoi_luong_rot_phut,
          gio_danh_dong: r.gio_danh_dong, kl_uoc_tinh_kg: r.kl_uoc_tinh_kg, gio_can_du_kien: r.gio_can_du_kien,
          ph_danh_dong: parseDecimal(phTextOf(r.so_muong, phExpectedOf(r))), gio_can_thuc_te: ex ? localInputToIso(ex.thucTe) : null, ghi_chu: ex?.ghiChu?.trim() || null,
        }
      })
      const id = await saveLatexTank({
        id: tank?.id ?? null,
        ngay_danh_dong: ngay, vi_tri: pos,
        csr_du_kien: csr || null, nguon_goc: nguon.trim(), chung_nhan: chungNhan,
        the_tich_lit: theTichVal, tsc_ho_g: tscHoVal, drc_ho_pct: drcHoVal, c_formic_pct: cFormicVal,
        ph_dau: phDauVal,
        ph_co_has: isCv ? phHasVal : null, mooney_test_nhanh: isCv ? mooneyVal : null,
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
          tsc_nm_g: truckNums[i].tsc,
          drc_nha_may_pct: truckNums[i].nm != null ? round2(truckNums[i].nm as number) : null,
          drc_qlcl_pct: truckNums[i].qc != null ? round2(truckNums[i].qc as number) : null,
          nh3_cap_xe_kg: round3(Math.max(0, truckNums[i].nh3)),
        })),
        troughs,
      })

      const session = await getFreshAuthSession()
      // Xuất / cập nhật phiếu X-HO trừ tồn KDD (nếu hết tồn ở server ⇒ giữ form mở để báo lỗi rõ)
      if (positiveChemLines.length > 0 || savedChems.length > 0) {
        await issueLatexTankChemicals(session?.access_token ?? null, factoryId, id, actorName || "Tổ đánh đông", positiveChemLines)
      }

      const warnings: string[] = []
      if (canLp152 && isCv && (lp152Val ?? null) !== lp152Loaded) {
        try { await saveTankLp152(id, lp152Val, visChem) } catch (e) { warnings.push(`Chưa lưu ${visChem}: ${(e as Error).message}`) }
      }
      // Trả KL tươi + DRC QLCL về Sản lượng (gồm cả chuyến vừa bỏ khỏi hồ)
      const refs = [...new Set([...trucks.map((t) => t.trip_ref), ...(initial?.trucks || []).map((t) => t.trip_ref)])]
      if (refs.length > 0) {
        try {
          const res = await syncLatexToProduction(session?.access_token ?? null, factoryId, refs)
          if (res.errors.length) warnings.push(`Sản lượng chưa cập nhật hết: ${res.errors.slice(0, 3).join("; ")}`)
        } catch (e) {
          warnings.push(`Chưa đồng bộ Sản lượng: ${(e as Error).message}`)
        }
      }
      if (closeAfter) {
        try { await closeLatexTank(id) } catch (e) { warnings.push(`Đã lưu nhưng chưa đóng hồ: ${(e as Error).message}`) }
      }
      onSaved(id, warnings.length ? warnings.join(" · ") : undefined)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const maHo = viTri.trim().toUpperCase() || "Hồ mới"
  // Chuyến có Sản lượng gốc đã đổ hết vào hồ khác ⇒ ẩn
  const freeTrips = trips.filter((a) => !pickedRefs.has(a.trip.ref) && !pickedKeys.has(tripKeyOf(a))
    && !(a.prodLocked && a.freshKg > 0 && a.usedKg >= a.freshKg - 0.5))
  const sayText = process
    ? [process.nhiet_do_dau_1 != null ? `${process.nhiet_do_dau_1}°` : null, process.nhiet_do_dau_2 != null ? `${process.nhiet_do_dau_2}°` : null, process.thoi_gian_say != null ? `${process.thoi_gian_say} ph` : null].filter(Boolean).join(" – ")
    : null
  const firstMaNumeric = Number.isFinite(parseInt(troughMa("M1"), 10))
  const lpDiffFromSuggest = lpSuggest && (lp152Val == null || Math.abs(lp152Val - lpSuggest.lp152) > 0.001)

  return (
    <ModalShell
      title={tank ? `Sửa ${tank.ma_ho}` : "Tạo hồ hỗn hợp"}
      onClose={() => { if (!saving) onClose() }}
      maxWidth="5xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          <div className="mr-auto min-w-0 flex-1 basis-full text-xs font-semibold sm:basis-auto">
            {!limitsReady ? (
              <span className="inline-flex items-center gap-1.5 text-slate-500"><RefreshCw size={12} className="animate-spin" /> Đang tải giới hạn Sản lượng / NH3…</span>
            ) : blockers.length > 0 ? (
              <span className="text-red-600" title={blockers.join("\n")}>Còn lỗi: {blockers.slice(0, 2).join(" · ")}{blockers.length > 2 ? ` (+${blockers.length - 2})` : ""}</span>
            ) : isComplete ? (
              <span className="text-emerald-700">✓ Đã điền đủ thông tin hồ</span>
            ) : (
              <span className="text-amber-700" title={missingFields.join(", ")}>Còn thiếu: {summarizeMissing(missingFields)}</span>
            )}
          </div>
          <button onClick={onClose} disabled={saving} className="rounded-xl px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-60">Huỷ</button>
          <button onClick={() => void handleSave()} disabled={saving || !limitsReady || blockers.length > 0} className={canCloseHere && isComplete
            ? "rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            : "rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-bold text-white shadow-md hover:bg-brand-700 disabled:opacity-60"}>
            {saving ? "Đang lưu..." : "Lưu hồ"}
          </button>
          {canCloseHere && (
            <button onClick={() => void handleSave(true)} disabled={saving || !limitsReady || !isComplete || blockers.length > 0}
              title={isComplete ? "Lưu rồi đóng hồ (không thêm xe được nữa)" : `Chưa đủ thông tin: ${summarizeMissing(missingFields)}`}
              className="rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-bold text-white shadow-md hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50">
              Lưu & đóng hồ
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-5" onKeyDown={onArrowKeyDown}>
        {error && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</div>}

        {/* 1. Hồ */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-black text-slate-800">{maHo}</h3>
            <span className="text-[11px] text-slate-400">Phím ↓ / ↑ chuyển ô / dòng · Tab giữ nguyên</span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="block"><span className={labelCls}>Ngày đánh đông</span>
              <input type="date" value={ngay} onChange={(e) => changeNgay(e.target.value)} className={inputCls} /></label>
            <label className="block"><span className={labelCls}>Vị trí hồ</span>
              <input list="latex-tank-positions" maxLength={10} value={viTri} onChange={(e) => setViTri(e.target.value.toUpperCase())} className={`${inputCls} ${dupTank ? badInput : ""}`} />
              <datalist id="latex-tank-positions">{(occupancy?.positions || [...LATEX_TANK_POSITIONS]).map((p) => <option key={p} value={p} />)}</datalist>
              {dupTank && <span className="mt-0.5 block text-[11px] font-bold text-red-600">{posKey} ngày {fmtDateShort(ngay)} đã có — chọn mã khác</span>}</label>
            <div><span className={labelCls}>Mã nguồn gốc</span>
              <RequiredNoteSelect factoryId={factoryId} value={nguon} onChange={setNguon} emptyLabel="Nông trường" placeholder="Nông trường" showQuickAdd={false} className={inputCls} /></div>
            <label className="block"><span className={labelCls}>Chứng nhận</span>
              <select value={chungNhan} onChange={(e) => setChungNhan(e.target.value)} className={`${inputCls} font-semibold text-emerald-700`}>
                {certOptions.map((c) => <option key={c} value={c}>{c}</option>)}
              </select></label>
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
        </section>

        {/* 2. Xe mủ */}
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-black text-slate-800">Xe mủ <span className="font-semibold text-slate-400">· {trucks.length} xe · {fmtKg(tongTuoi)} kg tươi{totalNh3CapXe > 0 ? ` · NH3 xe ${fmtKg(totalNh3CapXe)} (10%)` : ""}</span></h3>
            <button type="button" onClick={() => setPickerOpen((v) => !v)}
              className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:border-mod-600">
              {pickerOpen ? <X size={14} /> : <Plus size={14} />} {pickerOpen ? "Đóng" : "Chọn xe"}
            </button>
          </div>
          {pullNote && <p className="rounded-lg bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800">{pullNote}</p>}
          {tripsReady && notInTank.length > 0 && !pickerOpen && (
            <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-700">
              <AlertTriangle size={13} className="shrink-0" /> Còn {notInTank.length} chuyến Mủ nước ngày này chưa vào hồ nào: {notInTank.slice(0, 6).map((a) => `${a.trip.so_xe} c${a.trip.chuyen}`).join(", ")}{notInTank.length > 6 ? "…" : ""}
            </p>
          )}
          {pickerOpen && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
              {tripsLoading || !tripsReady ? <p className="px-2 py-3 text-sm text-slate-500">Đang tải chuyến...</p>
                : freeTrips.length === 0 ? (
                  <p className="px-2 py-3 text-sm text-slate-500">
                    Không còn chuyến Mủ nước trong ngày.{" "}
                    <Link href="/dashboard/dispatch" className="font-bold text-brand-700 underline">Mở Điều xe</Link>
                  </p>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {freeTrips.map((a) => {
                      const mismatch = trucks.length > 0 && nguonGroup(a.trip.ghi_chu) !== nguonGroup(nguon)
                      const parts: string[] = []
                      if (a.usedKg > 0) {
                        if (a.freshKg > 0) parts.push(`còn ${fmtKg(Math.max(0, a.freshKg - a.usedKg))} kg`)
                        parts.push(`đã đổ ${fmtKg(a.usedKg)} kg vào ${a.usedTanks.length ? a.usedTanks.join(", ") : "hồ khác"}`)
                      } else if (a.freshKg > 0) parts.push(`Sản lượng ${fmtKg(a.freshKg)} kg`)
                      else parts.push("chưa có KL")
                      if (a.drcQlcl != null) parts.push(`DRC ${fmt2(a.drcQlcl)}%`)
                      if (a.nh3Cap10Kg > 0) parts.push(`NH3 ${fmtKg(a.nh3Cap10Kg)} (10%)`)
                      return (
                        <button key={a.trip.ref} type="button" disabled={mismatch} onClick={() => addTrip(a)}
                          className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-sm hover:border-mod-600 disabled:opacity-40">
                          <Truck size={15} className="shrink-0 text-slate-400" />
                          <span className="min-w-0 flex-1">
                            <span className="block font-bold text-slate-800">{a.trip.so_xe} · chuyến {a.trip.chuyen}</span>
                            <span className="block text-xs text-slate-500">{nguonGocLabel(a.trip.ghi_chu)} · {parts.join(" · ")}</span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
            </div>
          )}
          {trucks.length > 0 && (
            <div className="overflow-x-auto md:overflow-visible">
              <table className="enterprise-table dense min-w-[720px] md:min-w-0">
                <thead><tr><th>Xe</th><th className="text-right">KL tươi (kg)</th><th className="text-right" title={`Gam còn lại sau khi đốt 10 g mủ · hệ số ${String(heSoXe).replace(".", ",")}`}>TSC (g)</th><th className="text-right">DRC NM</th><th className="text-right">DRC QLCL</th><th className="text-right">Lệch</th><th className="text-right">QK NM · QLCL</th><th className="text-right">NH3 (10%)</th><th className="text-right" /></tr></thead>
                <tbody>
                  {trucks.map((t, i) => {
                    const n = truckNums[i]
                    const over = n.lech != null && Math.abs(n.lech) > settings.drc_lech_max + 1e-9
                    const nh3Max = nh3MaxAt(i)
                    const nh3Over = nh3Ready && n.nh3 > 0 && n.nh3 > nh3Max + 0.001
                    const rowLoading = !tripsReady && !!t.trip_ref
                    const tscBad = t.tscText.trim() !== "" && n.nm == null
                    const lim = klLimitAt(i)
                    const klOver = lim != null && n.kl > lim + 0.5
                    return (
                      <tr key={t.trip_ref} className={truckProblems[i] ? "bg-red-50" : undefined}>
                        <td className="whitespace-nowrap">
                          <span className="font-semibold">{t.so_xe} · c{t.chuyen}</span>
                          <span className="block text-[11px] text-slate-500">{nguonGocLabel(t.nguon_goc)}</span>
                          {truckProblems[i] && <span className="block whitespace-normal text-[11px] font-bold text-red-600">{truckProblems[i]}</span>}
                        </td>
                        <td className="text-right">
                          <input data-nav-grid="trucks" data-nav-row={i} data-nav-col="kl" inputMode="decimal" value={t.klText} onChange={(e) => patchTruck(t.trip_ref, { klText: e.target.value })} onBlur={() => blurTruck(t.trip_ref, "klText")} className={`${cellInput} w-20 ${klOver ? badInput : ""}`} />
                          {rowLoading ? <span className="block text-[10px] text-slate-400">đang tải…</span>
                            : lim != null && <span className={`block text-[10px] ${klOver ? "font-bold text-red-600" : "text-slate-500"}`}>≤ {fmtKg(lim)}</span>}
                        </td>
                        <td className="text-right">
                          <input data-nav-grid="trucks" data-nav-row={i} data-nav-col="tsc" inputMode="decimal" value={t.tscText} placeholder={n.nmLegacy != null ? "nhập" : ""} onChange={(e) => patchTruck(t.trip_ref, { tscText: e.target.value })} onBlur={() => blurTruck(t.trip_ref, "tscText")} className={`${cellInput} w-16 ${over || tscBad ? badInput : ""}`} />
                          {tscBad && <span className="block text-[10px] font-bold text-red-600">≤ 10 g</span>}
                        </td>
                        <td className={`text-right font-code ${over ? "font-bold text-red-600" : "font-semibold text-slate-800"}`}
                          title={n.tsc == null && n.nmLegacy != null ? "DRC nhập thẳng (dữ liệu cũ) — nhập TSC để tính lại" : undefined}>
                          {n.tsc != null ? (n.nm != null ? fmt2(n.nm) : "—") : n.nmLegacy != null ? <span className="text-slate-400">{fmt2(n.nmLegacy)}</span> : ""}
                        </td>
                        <td className="text-right">
                          {rowLoading ? (
                            <span className="inline-block h-7 w-16 animate-pulse rounded-lg bg-slate-100 px-2 text-right font-code text-sm leading-7 text-slate-400">{t.qcText}</span>
                          ) : lockAt(i) ? (
                            <span className="inline-block text-right" title="DRC QLCL lấy từ Sản lượng (Sản lượng là gốc) — sửa ở module Sản lượng">
                              <span className={`font-code font-semibold ${over ? "text-red-600" : "text-slate-800"}`}>{n.qc != null ? fmt2(n.qc) : "—"}</span>
                              <span className="block text-[10px] text-teal-700">Sản lượng</span>
                            </span>
                          ) : (
                            <input data-nav-grid="trucks" data-nav-row={i} data-nav-col="qc" inputMode="decimal" value={t.qcText} onChange={(e) => patchTruck(t.trip_ref, { qcText: e.target.value })} onBlur={() => blurTruck(t.trip_ref, "qcText")} className={`${cellInput} w-16 ${over ? badInput : ""}`} />
                          )}
                        </td>
                        <td className={`text-right font-code ${over ? "font-bold text-red-600" : "text-slate-500"}`}>{n.lech != null ? fmt2(n.lech) : "—"}</td>
                        <td className="whitespace-nowrap text-right font-code">
                          <span className="block">{n.nm != null ? fmtKg(n.qkNm) : "—"}</span>
                          <span className="block text-[11px] text-slate-500">{n.qc != null ? fmtKg(n.qkQc) : "—"}</span>
                        </td>
                        <td className="text-right">
                          <input data-nav-grid="trucks" data-nav-row={i} data-nav-col="nh3" inputMode="decimal" value={t.nh3Text}
                            onChange={(e) => patchTruck(t.trip_ref, { nh3Text: e.target.value })}
                            onBlur={() => blurTruck(t.trip_ref, "nh3Text")}
                            placeholder="0"
                            title={nh3PoolText(xeDayKey(t.ngay, t.so_xe))}
                            className={`${cellInput} w-16 ${nh3Over ? badInput : ""}`} />
                          {!nh3Ready && t.so_xe ? <span className="block text-[10px] text-slate-400">đang tải…</span>
                            : nh3Over && <span className="block text-[10px] font-bold text-red-600">≤ {fmtKg(nh3Max)}</span>}
                        </td>
                        <td className="whitespace-nowrap text-right">
                          <button type="button" onClick={() => void pullTruckFromProduction(t)} disabled={pullingRef === t.trip_ref}
                            className="rounded-lg p-1 text-teal-700 hover:bg-teal-50 disabled:opacity-50" title="Lấy lại KL tươi & DRC QLCL từ Sản lượng">
                            <RefreshCw size={14} className={pullingRef === t.trip_ref ? "animate-spin" : ""} />
                          </button>
                          <button type="button" onClick={() => setTrucks((prev) => prev.filter((x) => x.trip_ref !== t.trip_ref))}
                            className="rounded-lg p-1 text-red-600 hover:bg-red-50" title="Bỏ xe">
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 3. Thông số hồ */}
        <section className="space-y-3">
          <h3 className="text-sm font-black text-slate-800">Thông số hồ</h3>
          <div className={`grid grid-cols-2 gap-3 sm:grid-cols-4 ${!isCv ? "lg:grid-cols-[1.3fr_repeat(3,1fr)]" : canLp152 ? "lg:grid-cols-[1.3fr_repeat(6,1fr)]" : "lg:grid-cols-[1.3fr_repeat(5,1fr)]"}`}>
            <NumField compact label="Thể tích hồ (lít)" value={theTich} onChange={setTheTich} digits={0} />
            <NumField compact label="TSC hồ (g)" value={tscHo} onChange={setTscHo} digits={2} fixed
              warn={tscHoBad ? "≤ 10 g" : null} tone={tscHoBad ? "bad" : undefined}
              hint={tscHoVal == null && drcHoLegacy != null ? `Dữ liệu cũ: DRC ${fmt2(drcHoLegacy)}% — nhập TSC để tính lại` : `Sau đốt 10 g · hệ số ${String(heSoHo).replace(".", ",")}`} />
            <div>
              <span className={labelCls}>DRC hồ (%)</span>
              <div className={`flex h-10 items-center rounded-xl border px-3 text-sm font-bold ${drcHoWarn ? "border-amber-400 bg-amber-50 text-amber-800" : "border-slate-200 bg-slate-50 text-slate-800"}`}>
                {drcHoVal != null ? fmt2(drcHoVal) : "—"}
              </div>
              {drcTarget && (
                <span className={`mt-0.5 block line-clamp-2 text-[10px] leading-tight ${drcHoWarn ? "font-semibold text-amber-700" : "text-slate-500"}`}>
                  {drcHoWarn ? "Ngoài mục tiêu" : "Mục tiêu"} {fmt2(drcTarget.target)} ± {fmt2(drcTarget.tol)}
                </span>
              )}
            </div>
            <NumField compact label="pH đầu" value={phDau} onChange={setPhDau} digits={2} fixed
              hint={phDauCheck.hint}
              warn={phDauBad ? "pH phải trong khoảng 1 – 14" : phDauCheck.message}
              tone={phDauBad ? "bad" : phDauCheck.warn ? "warn" : undefined} />
            {isCv && (
              <NumField compact label="pH có HAS" value={phHas} onChange={setPhHas} digits={2} fixed
                hint={phHasCheck.hint}
                warn={phHasRangeBad ? "pH phải trong khoảng 1 – 14" : phHasHigherBad ? "pH có HAS không được cao hơn pH đầu" : phHasCheck.message}
                tone={phHasRangeBad || phHasHigherBad ? "bad" : phHasCheck.warn ? "warn" : undefined} />
            )}
            {isCv && <NumField compact label="Mooney test nhanh" value={mooney} onChange={setMooney} digits={1} />}
            {isCv && canLp152 && (
              <NumField compact label={visDoseLabel} value={lp152}
                onChange={(v) => { setLp152(v); setLp152Edited(v.trim() !== "") }}
                hint={lpSuggest ? formatLpSuggestHint(lpSuggest) : null}
                warn={lpWarn && lpSuggest ? `Lệch gợi ý ${fmt2(lpSuggest.lp152)} quá ± ${fmt2(settings.lp152_dung_sai)}` : null}
                tone={lpWarn ? "warn" : undefined}
                extraAction={lpDiffFromSuggest && lpSuggest ? {
                  label: `Dùng gợi ý ${fmt2(lpSuggest.lp152)}`,
                  onClick: () => { setLp152(toInputText(lpSuggest.lp152, 2)); setLp152Edited(false) },
                } : null}
              />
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

        {/* 4. Rót & mương */}
        <section className="space-y-2">
          <h3 className="text-sm font-black text-slate-800">Rót & mương</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="block"><span className={labelCls}>Bắt đầu rót</span>
              <input type="datetime-local" value={batDau} onChange={(e) => setBatDau(e.target.value)} className={inputCls} /></label>
            <label className="block"><span className={labelCls}>Kết thúc rót</span>
              <input type="datetime-local" value={ketThuc} onChange={(e) => { setKetThucAuto(false); setKetThuc(e.target.value) }} className={`${inputCls} ${rotTimeInvalid ? badInput : ""}`} />
              {ketThucAuto ? (
                <span className="mt-0.5 block text-[10px] font-semibold text-slate-500">= bắt đầu + {Number(soMuong) || 0} mương × {ROT_MINUTES_PER_TROUGH} phút</span>
              ) : (
                <button type="button" onClick={() => setKetThucAuto(true)} className="mt-0.5 block text-[10px] font-bold text-brand-700 hover:underline">tự tính lại</button>
              )}
            </label>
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
                  <thead><tr><th>Mương</th><th>Số mương</th><th>Giờ đánh đông</th><th className="text-right">KL ước tính (kg)</th><th>Cán dự kiến</th><th className="text-right">Thành thục</th><th>pH đđ</th>{showActual && <th>Cán thực tế</th>}</tr></thead>
                  <tbody>
                    {schedule.map((r, rowIdx) => {
                      const ex = troughExtras[r.so_muong] || { ma: "", ph: "", thucTe: "", ghiChu: "" }
                      const setEx = (patch: Partial<TroughExtra>) => setTroughExtras((prev) => ({ ...prev, [r.so_muong]: { ...(prev[r.so_muong] || ex), ...patch } }))
                      const tgtt = r.tg_thanh_thuc_gio
                      const phExpected = phExpectedOf(r)
                      const phText = phTextOf(r.so_muong, phExpected)
                      const phNum = parseDecimal(phText)
                      const phBad = phText.trim() !== "" && !isValidPh(phNum)
                      const phMissing = !r.la_bot && phText.trim() === ""
                      const phWarn = !phBad && !!(parem && outOfTol(phNum, phExpected, parem.ph_dung_sai))
                      const thucTeIso = localInputToIso(ex.thucTe)
                      const tgttTt = thucTeIso && r.gio_danh_dong ? (new Date(thucTeIso).getTime() - new Date(r.gio_danh_dong).getTime()) / 3_600_000 : null
                      const tgttWarn = !!(parem && tgtt != null && tgttTt != null && Math.abs(tgttTt - tgtt) > parem.tgtt_dung_sai_gio + 1e-9)
                      const ma = troughMa(r.so_muong)
                      const busy = !r.la_bot && ma ? busyOf(r.so_muong) : null
                      const maBad = !r.la_bot && (!ma || dupMa.has(ma) || !!busy)
                      return (
                        <tr key={r.so_muong} className={r.la_bot ? "bg-slate-50" : undefined}>
                          <td className="font-semibold">{r.so_muong}</td>
                          <td><input data-nav-grid="troughs" data-nav-row={rowIdx} data-nav-col="ma" value={ex.ma} onChange={(e) => setEx({ ma: e.target.value.toUpperCase() })} maxLength={8}
                            title={busy ? `Mương ${ma} còn bận: ${busy.maHo} ngày ${fmtDateShort(busy.ngay)} (${busy.trangThai}) — chưa cán xong` : undefined}
                            className={`h-8 w-20 rounded-lg border px-2 text-sm outline-none focus:border-mod-600 ${maBad ? badInput : "border-slate-300"}`} />
                            {busy && <span className="block whitespace-nowrap text-[10px] font-bold text-red-600">Bận: {busy.maHo} {fmtDateShort(busy.ngay).slice(0, 5)}</span>}</td>
                          <td className="font-code">{r.la_bot ? "" : fmtTime(r.gio_danh_dong)}</td>
                          <td className="text-right font-code">{r.kl_uoc_tinh_kg != null ? fmtKg(r.kl_uoc_tinh_kg) : ""}</td>
                          <td className="font-code">{r.la_bot ? "" : fmtTime(r.gio_can_du_kien, true)}</td>
                          <td className={`whitespace-nowrap text-right font-code ${tgtt != null && tgtt < 0 ? "font-bold text-red-600" : ""}`}>{r.la_bot ? "" : fmtHours(tgtt)}</td>
                          <td>{!r.la_bot && (
                            <input data-nav-grid="troughs" data-nav-row={rowIdx} data-nav-col="ph" inputMode="decimal" value={phText}
                              onChange={(e) => setEx({ ph: e.target.value, phManual: true })}
                              onBlur={() => { if (!ex.phManual) return; const n = parseDecimal(phText); if (n != null) setEx({ ph: toFixedInputText(n, 2) }) }}
                              title={phBad ? "pH phải trong khoảng 1 – 14" : phWarn && phExpected != null ? `Lệch Parem ${fmt2(phExpected)} quá ± ${fmt2(parem?.ph_dung_sai ?? 0)}` : phMissing ? "Chưa nhập pH đđ" : phExpected != null && !ex.phManual ? `Tự điền theo Parem ${fmt2(phExpected)}` : undefined}
                              className={`h-8 w-20 rounded-lg border px-2 text-sm outline-none focus:border-mod-600 ${phBad || phMissing ? badInput : phWarn ? warnInput : "border-slate-300"}`} />
                          )}
                          {!r.la_bot && phWarn && phExpected != null && (
                            <span className="block whitespace-nowrap text-[10px] font-bold text-amber-700">
                              Lệch Parem {fmt2(phExpected)} ± {String(parem?.ph_dung_sai ?? 0).replace(".", ",")}
                            </span>
                          )}
                          {!r.la_bot && phBad && <span className="block whitespace-nowrap text-[10px] font-bold text-red-600">pH 1 – 14</span>}</td>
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

        {/* 5. Hóa chất tổ đánh đông (Đợt 2B) */}
        {chemConfig && (
          <section className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <FlaskConical size={15} className="text-amber-700" />
                <h3 className="text-sm font-black text-slate-800">Hóa chất sử dụng (trừ kho tổ KDD)</h3>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {closedSlots.map((s) => {
                  const defIt = s.default_item_id ? invItemMap.get(s.default_item_id) : null
                  return (
                    <button key={s.slot_code} type="button"
                      onClick={() => setOpenSlots((prev) => (prev.includes(s.slot_code) ? prev : [...prev, s.slot_code]))}
                      className="flex items-center gap-1 rounded-lg border border-dashed border-mod-600 bg-white px-2.5 py-1 text-xs font-bold text-mod-800 hover:bg-mod-50">
                      <Plus size={12} /> {defIt ? defIt.name : s.label}
                    </button>
                  )
                })}
              </div>
            </div>
            {!chemConfig.chem_warehouse_id && (
              <p className="text-xs font-semibold text-amber-700">
                Chưa chọn kho tổ đánh đông (KDD) ở{" "}
                <Link href="/dashboard/settings" className="underline">Cài đặt → Dây chuyền Mủ nước</Link>. Hồ chưa nhập hóa chất vẫn lưu bình thường.
              </p>
            )}
            {visibleSlots.length > 0 && (
              <div className="overflow-x-auto">
                <table className="enterprise-table dense min-w-[860px] bg-white">
                  <thead>
                    <tr>
                      <th className="w-56">Hóa chất</th>
                      <th className="w-20 text-right">C%</th>
                      <th className="w-64 text-right">Lượng sử dụng (kg)</th>
                      <th className="w-40">Số lô (KDD)</th>
                      <th className="w-24 text-right">BQ kg/t QK</th>
                      <th className="w-28 text-right">Tồn KDD</th>
                      <th className="w-8" />
                    </tr>
                  </thead>
                  <tbody>
                    {visibleSlots.map((slot, rowIdx) => {
                      const d = chemDrafts[slot.slot_code] || { itemId: slot.default_item_id || "", cText: "", qtyText: "", loHc: "" }
                      const line = computedChemLines.find((l) => l.slot_code === slot.slot_code)!
                      const allowedIds = [...new Set([slot.default_item_id, ...slot.alt_item_ids].filter((v): v is string => !!v))]
                      const itemChoices = allowedIds.length > 0
                        ? allowedIds.map((id) => invItemMap.get(id)).filter((v): v is InvItemLite => !!v)
                        : invItems
                      const avail = line.item_id ? (availableKdd.get(line.item_id) || 0) : null
                      const lotChoices = line.item_id ? (availableLotsByItem.get(line.item_id) || []) : []
                      const isShort = !!line.item_id && shortageItemSet.has(line.item_id)
                      const bq = chemAvgKgPerTon(line.su_dung_kg, quyKho)
                      const isNh3 = slot.slot_code === "nh3_10"
                      const isHas = slot.slot_code === "has" || slot.slot_code === "meta_10"
                      const autoRuleKg = slot.slot_code === "has" ? autoHasKg : autoMetaKg
                      const ruleRate = slot.slot_code === "has" ? settings.has_kg_per_tan : settings.meta_kg_per_tan
                      const ruleBaseKg = slot.slot_code === "has" ? hasBaseQkKg : metaBaseQkKg
                      const isLp = slot.slot_code === "lp152"
                      const isFormic = slot.slot_code === "acid_formic"
                      const currentLotVal = d.loHc || (lotChoices[0]?.lot_no ?? "")
                      const hasExtraLot = Boolean(currentLotVal && lotChoices.length > 0 && !lotChoices.some((l) => l.lot_no === currentLotVal))
                      return (
                        <tr key={slot.slot_code} className={isShort ? "bg-red-50" : undefined}>
                          <td>
                            <select
                              value={line.item_id}
                              onChange={(e) => {
                                const nextId = e.target.value
                                const nextLots = nextId ? (availableLotsByItem.get(nextId) || []) : []
                                patchChem(slot.slot_code, { itemId: nextId, loHc: nextLots[0]?.lot_no || "" })
                                // Đổi giữa PR0015 và LP152 ⇒ tự gọi lại gợi ý đúng hóa chất mới
                                if (isLp) setLp152Edited(false)
                              }}
                              aria-label={slot.label}
                              className="h-8 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-800 outline-none focus:border-mod-600"
                            >
                              <option value="">— {slot.label} —</option>
                              {itemChoices.map((it) => (
                                <option key={it.id} value={it.id}>{it.code} — {it.name}</option>
                              ))}
                            </select>
                          </td>
                          <td className="text-right">
                            {isFormic ? (
                              <div>
                                <input
                                  data-nav-grid="chems" data-nav-row={rowIdx} data-nav-col="c"
                                  inputMode="decimal"
                                  value={cFormic}
                                  placeholder={formicExpected != null ? fmt2(formicExpected) : "—"}
                                  title={formicExpected != null ? `Parem: ${fmt2(formicExpected)}% ± ${fmt2(parem?.formic_dung_sai ?? 0)}%` : "Nồng độ acid formic (%)"}
                                  onChange={(e) => setCFormic(e.target.value)}
                                  onBlur={() => { const n = parseDecimal(cFormic); if (n != null) setCFormic(toFixedInputText(n, 2)) }}
                                  className={`${cellInput} w-16 ${formicWarn ? warnInput : ""}`}
                                />
                                {formicExpected != null && (
                                  <span className={`mt-0.5 block whitespace-nowrap text-[10px] ${formicWarn ? "font-bold text-amber-700" : "text-slate-500"}`}>
                                    Parem {fmt2(formicExpected)}%
                                  </span>
                                )}
                              </div>
                            ) : (
                              <input
                                data-nav-grid="chems" data-nav-row={rowIdx} data-nav-col="c"
                                inputMode="decimal"
                                value={d.cText}
                                placeholder="—"
                                onChange={(e) => patchChem(slot.slot_code, { cText: e.target.value })}
                                className={`${cellInput} w-16`}
                              />
                            )}
                          </td>
                          <td className="text-right">
                            {isNh3 ? (
                              <div className="flex items-center justify-end gap-1.5 text-xs">
                                <span className="whitespace-nowrap font-code text-slate-600" title="Tổng NH3 (10%) từ các xe trong hồ">
                                  Xe {fmtKg3(totalNh3CapXe)} +
                                </span>
                                <input
                                  data-nav-grid="chems" data-nav-row={rowIdx} data-nav-col="qty"
                                  inputMode="decimal"
                                  value={d.qtyText}
                                  placeholder="Đổ hồ"
                                  title="Lượng NH3 10% đổ bổ sung trực tiếp vào hồ (kg)"
                                  onChange={(e) => patchChem(slot.slot_code, { qtyText: e.target.value })}
                                  className={`${cellInput} w-20`}
                                />
                                <span className="whitespace-nowrap font-bold font-code text-slate-900">
                                  = {fmtKg3(line.su_dung_kg)}
                                </span>
                              </div>
                            ) : isHas ? (
                              <div className="text-right">
                                <input
                                  data-nav-grid="chems" data-nav-row={rowIdx} data-nav-col="qty"
                                  inputMode="decimal"
                                  value={d.manualKg ? d.qtyText : (autoRuleKg > 0 ? toInputText(autoRuleKg, 3) : "")}
                                  placeholder="Nhập kg"
                                  onChange={(e) => patchChem(slot.slot_code, { qtyText: e.target.value, manualKg: e.target.value.trim() !== "" })}
                                  className={`${cellInput} w-28`}
                                />
                                {autoRuleKg > 0 && (
                                  <span className="block text-[10px] text-slate-500">
                                    {fmt2(ruleRate)} kg/t × {fmtKg3(ruleBaseKg / 1000)} t
                                    {d.manualKg && (
                                      <button type="button" onClick={() => patchChem(slot.slot_code, { manualKg: false, qtyText: "" })} className="ml-1 text-brand-700 underline">tự tính</button>
                                    )}
                                  </span>
                                )}
                              </div>
                            ) : isLp ? (
                              <div className="text-right">
                                <input
                                  data-nav-grid="chems" data-nav-row={rowIdx} data-nav-col="qty"
                                  inputMode="decimal"
                                  value={d.manualKg ? d.qtyText : (autoLp152Kg > 0 ? toInputText(autoLp152Kg, 3) : "")}
                                  placeholder="Nhập kg"
                                  onChange={(e) => patchChem(slot.slot_code, { qtyText: e.target.value, manualKg: e.target.value.trim() !== "" })}
                                  className={`${cellInput} w-28`}
                                />
                                {autoLp152Gram > 0 && (
                                  <span className="block text-[10px] text-slate-500">
                                    = {autoLp152Gram.toLocaleString("vi-VN")} g
                                    {d.manualKg && (
                                      <button type="button" onClick={() => patchChem("lp152", { manualKg: false, qtyText: "" })} className="ml-1 text-brand-700 underline">tự tính</button>
                                    )}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <input
                                data-nav-grid="chems" data-nav-row={rowIdx} data-nav-col="qty"
                                inputMode="decimal"
                                value={d.qtyText}
                                placeholder="Nhập kg"
                                onChange={(e) => patchChem(slot.slot_code, { qtyText: e.target.value })}
                                className={`${cellInput} w-28`}
                              />
                            )}
                          </td>
                          <td>
                            {lotChoices.length > 0 ? (
                              <select
                                value={currentLotVal}
                                onChange={(e) => patchChem(slot.slot_code, { loHc: e.target.value })}
                                className="h-8 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs outline-none focus:border-mod-600"
                              >
                                {hasExtraLot && <option value={currentLotVal}>{currentLotVal}</option>}
                                {lotChoices.map((l) => (
                                  <option key={l.lot_no} value={l.lot_no}>
                                    {l.lot_no} ({fmtKg3(l.on_hand)} kg)
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                data-nav-grid="chems" data-nav-row={rowIdx} data-nav-col="lo"
                                value={d.loHc}
                                placeholder="Số lô HC"
                                onChange={(e) => patchChem(slot.slot_code, { loHc: e.target.value })}
                                className="h-8 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs outline-none focus:border-mod-600"
                              />
                            )}
                          </td>
                          <td className="text-right font-code text-slate-600">{bq != null ? fmtKg3(bq) : "—"}</td>
                          <td className={`text-right font-code text-xs ${isShort ? "font-bold text-red-600" : "text-emerald-700"}`}>
                            {avail == null ? "—" : `${fmtKg3(avail)} kg`}
                            {isShort && <span className="block text-[10px]">Thiếu tồn!</span>}
                          </td>
                          <td className="text-right">
                            {!isFormic && !(isNh3 && totalNh3CapXe > 0) && (
                              <button type="button"
                                onClick={() => {
                                  patchChem(slot.slot_code, { qtyText: "", manualKg: false })
                                  setOpenSlots((prev) => prev.filter((c) => c !== slot.slot_code))
                                }}
                                className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600" title="Ẩn / xoá dòng hóa chất này">
                                <X size={13} />
                              </button>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>
    </ModalShell>
  )
}
