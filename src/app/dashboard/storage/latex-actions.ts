"use server"
// Hồ Mủ nước → Sản lượng: số QLCL nhập tại hồ (KL tươi + DRC QLCL) là nguồn Mủ nước của chuyến.
// Mỗi chuyến: Σ KL tươi mọi hồ ⇒ production_records.mn_tuoi; DRC QLCL bình quân gia quyền ⇒ mn_drc; mn_kho = tươi × DRC.
// Chuyến không còn ở hồ nào ⇒ mn_* = 0. Rồi writeBackToDispatch theo từng ngày (tuần tự) ⇒ Điều xe ⇒ quy khô ngày.
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { assertProductAccess } from "@/app/dashboard/product/confirm/report-access"
import { loadDispatchTripsByUids } from "@/lib/storage-detail"
import { parseVehicleCode, writeBackToDispatch } from "@/app/dashboard/output/_components/output-types"
import { resolveEffectiveQcResults, type QcResultRow } from "@/lib/quality-stats"
import { visChemCode } from "@/lib/latex/regression"
import { chemAvgKgPerTon, lp152KgFromDose, round3, type ChemicalSlotCode } from "@/lib/latex/chemicals"
import {
  DEFAULT_THRESHOLD_VERSION,
  readTscFactors,
  pickThresholdVersion,
  type ThresholdVersion,
} from "@/lib/latex/settings-version"
import {
  tankQkHoKg,
  classifyTankLotGrade,
  isCvCsr,
  summarizeF04Balances,
  tankStirRestMinutes,
  type F04BalanceRow,
  type F04ChemicalItem,
  type F04DayData,
  type F04TankData,
  type F04TroughItem,
  type F04TruckItem,
  type LatexDayApproval,
  type LatexDayApprovalLog,
} from "@/lib/latex/f04-model"
import {
  formatTroughRange,
  summarizeF14Rows,
  type F14FilterInput,
  type F14PeriodData,
  type F14TankRow,
} from "@/lib/latex/f14-model"

const SYNC_PERMISSIONS = ["storage.create", "storage.edit", "output.create", "output.edit"]
const r2 = (n: number) => Math.round(n * 100) / 100

type ProdRow = {
  id: string
  doi: number | null
  mn_tuoi: number | null
  mn_drc: number | null
  mn_kho: number | null
  mn_tu_ho?: boolean | null
  nguoi_upload?: string | null
}

/** Dòng Sản lượng do hồ ghi (mn_tu_ho). Chưa chạy migration 20261273 ⇒ suy theo nguoi_upload. */
const isFromTank = (r: ProdRow) => (typeof r.mn_tu_ho === "boolean" ? r.mn_tu_ho : (r.nguoi_upload || "") === "Hồ hỗn hợp")
/** Có số Mủ nước GỐC (file / nhập tay). */
const isGocRow = (r: ProdRow) => Number(r.mn_tuoi || 0) > 0 && !isFromTank(r)

async function hasMnTuHoColumn(admin: ReturnType<typeof getSupabaseAdmin>): Promise<boolean> {
  const { error } = await admin.from("production_records").select("mn_tu_ho").limit(1)
  return !error
}

export type LatexSyncResult = { trips: number; days: string[]; errors: string[]; skippedGoc: number }

/**
 * Hồ → Sản lượng (Sản lượng là GỐC): chuyến đã có Sản lượng gốc (file / nhập tay) ⇒ KHÔNG ghi gì. Chỉ chuyến chưa có số / số do hồ
 * ghi (mn_tu_ho) mới nhận KL + DRC QLCL theo hồ (mn_tu_ho = true); chuyến không còn ở hồ nào ⇒ về 0 (mn_tu_ho = false).
 * Ghi ngược Điều xe chỉ ngày có thay đổi.
 */
export async function syncLatexToProduction(
  accessToken: string | null,
  factoryId: string,
  tripRefs: string[],
): Promise<LatexSyncResult> {
  const userId = await assertProductAccess(accessToken, factoryId, SYNC_PERMISSIONS, "đồng bộ Sản lượng từ hồ")
  const admin = getSupabaseAdmin()
  const refs = [...new Set(tripRefs.map((r) => String(r || "").trim()).filter(Boolean))]
  if (refs.length === 0) return { trips: 0, days: [], errors: [], skippedGoc: 0 }
  const withFlag = await hasMnTuHoColumn(admin)

  // KL + DRC QLCL theo chuyến, gộp mọi hồ
  const agg = new Map<string, { kg: number; dry: number; allDrc: boolean }>()
  for (let i = 0; i < refs.length; i += 200) {
    const { data, error } = await admin.from("latex_tank_trucks")
      .select("trip_ref,khoi_luong_kg,drc_qlcl_pct").eq("factory_id", factoryId).in("trip_ref", refs.slice(i, i + 200))
    if (error) throw new Error(error.message)
    for (const t of (data || []) as { trip_ref: string; khoi_luong_kg: number; drc_qlcl_pct: number | null }[]) {
      const g = agg.get(t.trip_ref) || { kg: 0, dry: 0, allDrc: true }
      const kg = Number(t.khoi_luong_kg || 0)
      g.kg += kg
      if (t.drc_qlcl_pct == null) g.allDrc = false
      else g.dry += (kg * Number(t.drc_qlcl_pct)) / 100
      agg.set(t.trip_ref, g)
    }
  }

  const trips = await loadDispatchTripsByUids(factoryId, refs, undefined, admin)
  const days = new Set<string>()
  const errors: string[] = []
  const now = new Date().toISOString()
  let skippedGoc = 0

  for (const trip of trips) {
    const ngay = trip._date
    if (!ngay || !trip.so_xe) continue
    const soXe = parseVehicleCode(trip.so_xe).base_xe
    const label = `${trip.so_xe} chuyến ${trip.chuyen} (${ngay})`
    const g = agg.get(trip.ref)
    const tuoi = g ? r2(g.kg) : 0
    const drc = g && g.allDrc && g.kg > 0 ? r2((g.dry / g.kg) * 100) : null

    const { data: recs, error } = await admin.from("production_records")
      .select("*").eq("factory_id", factoryId).eq("ngay", ngay).eq("so_xe", soXe).eq("chuyen", trip.chuyen)
    if (error) { errors.push(`${label}: ${error.message}`); continue }
    const rows = ((recs || []) as ProdRow[]).sort((a, b) => (a.doi ?? 99) - (b.doi ?? 99))
    // Sản lượng gốc ⇒ hồ không được ghi đè; dòng cũ do hồ ghi của cùng chuyến (khác đội) ⇒ về 0 để không cộng trùng
    if (rows.some(isGocRow)) {
      skippedGoc++
      const stale = rows.filter((r) => isFromTank(r) && Number(r.mn_tuoi || 0) > 0)
      for (const r of stale) {
        const { error: zErr } = await admin.from("production_records")
          .update({ mn_tuoi: 0, mn_drc: 0, mn_kho: 0, ...(withFlag ? { mn_tu_ho: false } : {}), updated_at: now }).eq("id", r.id)
        if (zErr) { errors.push(`${label}: ${zErr.message}`); break }
        days.add(ngay)
      }
      continue
    }

    const flag = (v: boolean) => (withFlag ? { mn_tu_ho: v } : {})
    const mnOf = (existing: ProdRow | null) => {
      if (tuoi <= 0) return { mn_tuoi: 0, mn_drc: 0, mn_kho: 0, ...flag(false) }
      if (drc != null) return { mn_tuoi: tuoi, mn_drc: drc, mn_kho: r2((tuoi * drc) / 100), ...flag(true) }
      const oldDrc = Number(existing?.mn_drc || 0)
      return { mn_tuoi: tuoi, mn_drc: oldDrc, mn_kho: oldDrc > 0 && oldDrc <= 100 ? r2((tuoi * oldDrc) / 100) : Number(existing?.mn_kho || 0), ...flag(true) }
    }

    let changed = false
    if (rows.length === 0) {
      if (tuoi <= 0) continue
      const doi = Array.isArray(trip.doi) && trip.doi.length > 0 ? trip.doi[0] : null
      const ghiChu = trip.ghi_chu || null
      const { error: insErr } = await admin.from("production_records").insert({
        factory_id: factoryId, ngay, doi, so_xe: soXe, chuyen: trip.chuyen, tai_xe: trip.tai_xe || null,
        ...mnOf(null),
        dispatch_entry_id: trip.dispatch_entry_id || null,
        ghi_chu: ghiChu, ma_nguon: doi === 0 || (ghiChu || "").toUpperCase().startsWith("TM") ? "m" : "cs",
        warn_codes: [], created_by: userId, nguoi_upload: "Hồ hỗn hợp", updated_at: now,
      })
      if (insErr) { errors.push(`${label}: ${insErr.message}`); continue }
      changed = true
    } else {
      for (let i = 0; i < rows.length; i++) {
        const patch = i === 0 ? mnOf(rows[0]) : { mn_tuoi: 0, mn_drc: 0, mn_kho: 0, ...flag(false) }
        const r = rows[i]
        const sameFlag = !withFlag || Boolean(r.mn_tu_ho) === Boolean((patch as { mn_tu_ho?: boolean }).mn_tu_ho)
        if (sameFlag && Number(r.mn_tuoi || 0) === patch.mn_tuoi && Number(r.mn_drc || 0) === patch.mn_drc && Number(r.mn_kho || 0) === patch.mn_kho) continue
        const { error: upErr } = await admin.from("production_records").update({ ...patch, updated_at: now }).eq("id", r.id)
        if (upErr) { errors.push(`${label}: ${upErr.message}`); break }
        changed = true
      }
    }
    if (changed) days.add(ngay)
  }

  for (const d of [...days].sort()) {
    try {
      await writeBackToDispatch(factoryId, d, admin)
    } catch (e) {
      errors.push(`Ghi ngược Điều xe ngày ${d}: ${(e as Error).message}`)
    }
  }
  return { trips: trips.length, days: [...days].sort(), errors: errors.map((m) => m.replace(/^OUTPUT_DAY_LOCKED:\s*/, "")), skippedGoc }
}

export type ProductionToLatexResult = { updatedTrucks: number; warnings: string[] }

/**
 * Sản lượng → Hồ (sau nhập file / lưu tay Sản lượng): xe trong hồ của chuyến có Sản lượng gốc nhận DRC QLCL = DRC Sản lượng;
 * KL = Sản lượng khi chuyến chỉ ở 1 hồ (chia nhiều hồ ⇒ giữ + cảnh báo lệch). Bỏ qua hồ thuộc ngày F04 đã chốt cân đối.
 */
export async function syncProductionToLatex(
  accessToken: string | null,
  factoryId: string,
  ngays: string[],
): Promise<ProductionToLatexResult> {
  await assertProductAccess(accessToken, factoryId, SYNC_PERMISSIONS, "đồng bộ hồ từ Sản lượng")
  const admin = getSupabaseAdmin()
  const dates = [...new Set(ngays.map((d) => String(d || "").slice(0, 10)).filter(Boolean))].sort()
  const warnings: string[] = []
  if (dates.length === 0) return { updatedTrucks: 0, warnings }

  type TruckRow = { id: string; tank_id: string; trip_ref: string; ngay: string | null; so_xe: string | null; chuyen: number | null; khoi_luong_kg: number; drc_qlcl_pct: number | null }
  const trucks: TruckRow[] = []
  for (let i = 0; i < dates.length; i += 100) {
    const { data, error } = await admin.from("latex_tank_trucks")
      .select("id,tank_id,trip_ref,ngay,so_xe,chuyen,khoi_luong_kg,drc_qlcl_pct")
      .eq("factory_id", factoryId).in("ngay", dates.slice(i, i + 100))
    if (error) throw new Error(error.message)
    trucks.push(...((data || []) as TruckRow[]))
  }
  if (trucks.length === 0) return { updatedTrucks: 0, warnings }

  // Sản lượng gốc theo (ngày, xe, chuyến)
  const goc = new Map<string, { tuoi: number; kho: number; wDrc: number; tDrc: number }>()
  const staleTank: Array<{ id: string; key: string; ngay: string }> = []
  const keyOf = (ngay: string, xe: string, chuyen: number) => `${ngay}|${parseVehicleCode(xe).base_xe.toUpperCase()}|${Number(chuyen) || 1}`
  for (let i = 0; i < dates.length; i += 100) {
    const { data, error } = await admin.from("production_records").select("*").eq("factory_id", factoryId).in("ngay", dates.slice(i, i + 100))
    if (error) throw new Error(error.message)
    for (const r of (data || []) as (ProdRow & { ngay: string; so_xe: string | null; chuyen: number | null })[]) {
      if (!r.so_xe) continue
      if (isFromTank(r) && Number(r.mn_tuoi || 0) > 0) {
        staleTank.push({ id: r.id, key: keyOf(String(r.ngay).slice(0, 10), r.so_xe, Number(r.chuyen) || 1), ngay: String(r.ngay).slice(0, 10) })
        continue
      }
      if (!isGocRow(r)) continue
      const k = keyOf(String(r.ngay).slice(0, 10), r.so_xe, Number(r.chuyen) || 1)
      const g = goc.get(k) || { tuoi: 0, kho: 0, wDrc: 0, tDrc: 0 }
      const t = Number(r.mn_tuoi || 0)
      const d = Number(r.mn_drc || 0)
      g.tuoi += t
      g.kho += Number(r.mn_kho || 0)
      if (t > 0 && d > 0 && d <= 100) { g.wDrc += t * d; g.tDrc += t }
      goc.set(k, g)
    }
  }

  // Dòng cũ do hồ ghi của chuyến nay đã có Sản lượng gốc (vd file ghi đội khác) ⇒ về 0, tránh cộng trùng
  {
    const withFlag = await hasMnTuHoColumn(admin)
    const staleDays = new Set<string>()
    for (const st of staleTank) {
      if (!goc.has(st.key)) continue
      const { error } = await admin.from("production_records")
        .update({ mn_tuoi: 0, mn_drc: 0, mn_kho: 0, ...(withFlag ? { mn_tu_ho: false } : {}), updated_at: new Date().toISOString() })
        .eq("id", st.id)
      if (error) { warnings.push(`Sản lượng ${st.ngay}: ${error.message}`); continue }
      staleDays.add(st.ngay)
    }
    for (const d of [...staleDays].sort()) {
      try {
        await writeBackToDispatch(factoryId, d, admin)
      } catch (e) {
        warnings.push(`Ghi ngược Điều xe ngày ${d}: ${(e as Error).message}`)
      }
    }
  }

  // Hồ + ngày F04 đã chốt cân đối
  const tankIds = [...new Set(trucks.map((t) => t.tank_id))]
  const tankInfo = new Map<string, { ma_ho: string; ngay: string; ngan_id: string }>()
  for (let i = 0; i < tankIds.length; i += 200) {
    const { data, error } = await admin.from("latex_tanks").select("id,ma_ho,ngay_danh_dong,ngan_id").eq("factory_id", factoryId).in("id", tankIds.slice(i, i + 200))
    if (error) throw new Error(error.message)
    for (const t of (data || []) as { id: string; ma_ho: string; ngay_danh_dong: string; ngan_id: string }[]) {
      tankInfo.set(t.id, { ma_ho: t.ma_ho, ngay: String(t.ngay_danh_dong).slice(0, 10), ngan_id: t.ngan_id })
    }
  }
  const lockedDays = new Set<string>()
  {
    const tankDays = [...new Set([...tankInfo.values()].map((t) => t.ngay))]
    if (tankDays.length) {
      const { data } = await admin.from("latex_day_approvals").select("ngay,trang_thai").eq("factory_id", factoryId).in("ngay", tankDays)
      for (const a of (data || []) as { ngay: string; trang_thai: string }[]) if (a.trang_thai === "da_chot_can_doi") lockedDays.add(String(a.ngay).slice(0, 10))
    }
  }

  const byTrip = new Map<string, TruckRow[]>()
  for (const t of trucks) byTrip.set(t.trip_ref, [...(byTrip.get(t.trip_ref) || []), t])
  const touchedTanks = new Set<string>()
  const lockedTankNames = new Set<string>()
  let updatedTrucks = 0
  for (const group of byTrip.values()) {
    const f = group[0]
    if (!f.ngay || !f.so_xe) continue
    const g = goc.get(keyOf(String(f.ngay).slice(0, 10), f.so_xe, Number(f.chuyen) || 1))
    if (!g || g.tuoi <= 0) continue
    const drc = g.tDrc > 0 ? r2(g.wDrc / g.tDrc) : g.kho > 0 ? r2((g.kho / g.tuoi) * 100) : null
    const label = `${f.so_xe} c${f.chuyen} (${String(f.ngay).slice(0, 10)})`
    const sum = r2(group.reduce((s, t) => s + Number(t.khoi_luong_kg || 0), 0))
    for (const t of group) {
      const info = tankInfo.get(t.tank_id)
      if (info && lockedDays.has(info.ngay)) { lockedTankNames.add(info.ma_ho); continue }
      const patch: Record<string, number> = {}
      if (drc != null && (t.drc_qlcl_pct == null || Math.abs(Number(t.drc_qlcl_pct) - drc) > 0.001)) patch.drc_qlcl_pct = drc
      if (group.length === 1 && Math.abs(Number(t.khoi_luong_kg || 0) - r2(g.tuoi)) > 0.5) patch.khoi_luong_kg = r2(g.tuoi)
      if (Object.keys(patch).length === 0) continue
      const { error } = await admin.from("latex_tank_trucks").update(patch).eq("id", t.id)
      if (error) { warnings.push(`${label}: ${error.message}`); continue }
      updatedTrucks++
      touchedTanks.add(t.tank_id)
    }
    if (group.length > 1 && Math.abs(sum - g.tuoi) > 0.5) {
      const names = group.map((t) => tankInfo.get(t.tank_id)?.ma_ho || "?").join(" + ")
      warnings.push(`${label}: Σ hồ ${names} ${sum.toLocaleString("vi-VN")} kg ≠ Sản lượng ${r2(g.tuoi).toLocaleString("vi-VN")} kg — sửa KL ở hồ.`)
    }
  }
  if (lockedTankNames.size) warnings.push(`Không cập nhật hồ ${[...lockedTankNames].sort().join(", ")} (ngày F04 đã chốt cân đối).`)

  // Tính lại tổng KL tươi / quy khô NM của ngăn hồ
  for (const tankId of touchedTanks) {
    const info = tankInfo.get(tankId)
    if (!info) continue
    const { data, error } = await admin.from("latex_tank_trucks").select("khoi_luong_kg,drc_nha_may_pct").eq("tank_id", tankId)
    if (error) { warnings.push(`${info.ma_ho}: ${error.message}`); continue }
    let tuoi = 0
    let kho = 0
    for (const x of (data || []) as { khoi_luong_kg: number; drc_nha_may_pct: number | null }[]) {
      const kl = Number(x.khoi_luong_kg || 0)
      tuoi += kl
      kho += r2((kl * Number(x.drc_nha_may_pct || 0)) / 100)
    }
    const { error: upErr } = await admin.from("ngans").update({ tong_tuoi: r2(tuoi), tong_kho: r2(kho), updated_at: new Date().toISOString() }).eq("id", info.ngan_id)
    if (upErr) warnings.push(`${info.ma_ho}: ${upErr.message}`)
  }
  return { updatedTrucks, warnings }
}

/** Chuyến Mủ nước của ngày chưa vào hồ nào (để cảnh báo ở màn Hồ và trang ngày Sản lượng). */
export async function loadLatexTripsNotInTank(
  accessToken: string | null,
  factoryId: string,
  ngay: string,
): Promise<{ so_xe: string; chuyen: number }[]> {
  await assertProductAccess(accessToken, factoryId, [...SYNC_PERMISSIONS, "storage.view", "output.view"], "xem chuyến Mủ nước")
  const admin = getSupabaseAdmin()
  const { loadDispatchEntriesWithResolvedRows } = await import("@/lib/dispatch-entry-rows")
  const entries = await loadDispatchEntriesWithResolvedRows<{ day_chuyen?: string }>(admin, {
    factoryId, select: "id,ngay,day_chuyen,rows", fromDate: ngay, toDate: ngay, ascending: true,
  })
  const out: { ref: string; so_xe: string; chuyen: number }[] = []
  for (const e of entries) {
    for (const row of (Array.isArray(e.rows) ? e.rows : []) as Record<string, unknown>[]) {
      const dc = String(row.day_chuyen || e.day_chuyen || "")
      const kl = Number(row.kl_mn || 0)
      // Có dây chuyền ⇒ chỉ phiếu Mủ nước (phiếu Mủ tạp có KL mủ nước do ghi ngược không phải chuyến Mủ nước)
      if (dc ? dc !== "Mủ nước" : !(kl > 0)) continue
      const rowId = String(row.row_id || row.uid || "")
      if (!rowId || !row.so_xe) continue
      out.push({ ref: `${e.id}::${rowId}`, so_xe: String(row.so_xe), chuyen: Number(row.chuyen) || 1 })
    }
  }
  if (out.length === 0) return []
  const inTank = new Set<string>()
  const refs = out.map((o) => o.ref)
  for (let i = 0; i < refs.length; i += 200) {
    const { data, error } = await admin.from("latex_tank_trucks").select("trip_ref").eq("factory_id", factoryId).in("trip_ref", refs.slice(i, i + 200))
    if (error) return []
    for (const t of (data || []) as { trip_ref: string }[]) inTank.add(t.trip_ref)
  }
  return out.filter((o) => !inTank.has(o.ref)).map(({ so_xe, chuyen }) => ({ so_xe, chuyen }))
    .sort((a, b) => a.so_xe.localeCompare(b.so_xe, "vi", { numeric: true }) || a.chuyen - b.chuyen)
}

export type LatexTankChemicalInput = {
  slot_code: string
  item_id: string
  c_pct: number | null
  su_dung_kg: number
  do_ho_kg: number
  cap_xe_kg: number
  lo_hc: string | null
}

/** Ghi nhận hóa chất sử dụng của hồ & tự lập/ghi sổ phiếu xuất X-HO từ kho tổ KDD (chặn nếu hết tồn). */
export async function issueLatexTankChemicals(
  accessToken: string | null,
  factoryId: string,
  tankId: string,
  actorName: string,
  lines: LatexTankChemicalInput[],
): Promise<{ issueDocId: string | null }> {
  const userId = await assertProductAccess(accessToken, factoryId, ["storage.create", "storage.edit"], "ghi nhận hóa chất hồ")
  const admin = getSupabaseAdmin()
  const { data, error } = await admin.rpc("latex_tank_issue_chemicals", {
    p_factory_id: factoryId,
    p_tank_id: tankId,
    p_actor_id: userId,
    p_actor_name: actorName || "Tổ đánh đông",
    p_lines: lines,
  })
  if (error) throw new Error(error.message)
  return { issueDocId: data ? String(data) : null }
}

/** Huỷ phiếu xuất X-HO của hồ trước khi xoá hồ (hoàn tồn KDD). */
export async function cancelLatexTankChemicals(
  accessToken: string | null,
  factoryId: string,
  tankId: string,
  reason = "Xoá hồ hỗn hợp",
): Promise<void> {
  const userId = await assertProductAccess(accessToken, factoryId, ["storage.delete", "storage.edit"], "huỷ phiếu hóa chất hồ")
  const admin = getSupabaseAdmin()
  const { error } = await admin.rpc("latex_tank_cancel_chemicals", {
    p_factory_id: factoryId,
    p_tank_id: tankId,
    p_actor_id: userId,
    p_reason: reason,
  })
  if (error && !/latex_tank_cancel_chemicals/i.test(error.message)) {
    throw new Error(error.message)
  }
}

/**
 * Tải toàn bộ dữ liệu Phiếu F04 cho 1 ngày đánh đông (service_role).
 * Theo Phương án A đã chốt: F04 là hồ sơ ISO bản cứng ⇒ đọc đủ cả liều cắt mạch (PR0015/LP152)
 * cho người có quyền xem/duyệt F04 (chỉ chặn xem tab thống kê/hồi quy Hóa chất cắt mạch).
 */
export async function loadLatexF04DayData(
  accessToken: string | null,
  factoryId: string,
  ngay: string,
): Promise<F04DayData> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ngay)) throw new Error("Ngày đánh đông không hợp lệ.")
  await assertProductAccess(
    accessToken,
    factoryId,
    ["storage.view", "storage.create", "storage.edit", "storage.latex_f04_approve", "iso.view_library", "iso.forms.view_all"],
    "xem phiếu F04",
  )
  const admin = getSupabaseAdmin()

  const [{ data: factoryRow }, { data: tankRows, error: tankErr }, apprRes, logRes] = await Promise.all([
    admin.from("factories").select("name").eq("id", factoryId).maybeSingle(),
    admin.from("latex_tanks").select("*").eq("factory_id", factoryId).eq("ngay_danh_dong", ngay).order("vi_tri", { ascending: true }),
    admin.from("latex_day_approvals").select("*").eq("factory_id", factoryId).eq("ngay", ngay).maybeSingle(),
    admin.from("latex_day_approval_logs").select("id,ngay,hanh_dong,actor_ten,ly_do,created_at").eq("factory_id", factoryId).eq("ngay", ngay).order("created_at", { ascending: false }).limit(50),
  ])
  if (tankErr) throw new Error(tankErr.message)

  const factoryName = String((factoryRow as { name?: string } | null)?.name || "Nhà máy chế biến")
  const rawTanks = (tankRows || []) as Record<string, unknown>[]
  const approval = !apprRes.error && apprRes.data ? (apprRes.data as LatexDayApproval) : null
  const logs = !logRes.error && logRes.data ? (logRes.data as LatexDayApprovalLog[]) : []

  if (rawTanks.length === 0) {
    return {
      ngay,
      factoryName,
      tanks: [],
      balances: [],
      totals: summarizeF04Balances([]),
      approval,
      logs,
      allClosed: false,
      allProduced: false,
    }
  }

  const tankIds = rawTanks.map((t) => String(t.id))
  const nganIds = rawTanks.map((t) => String(t.ngan_id))

  const [nganRes, truckRes, troughRes, chemRes, lpRes, txRes, threshRes] = await Promise.all([
    admin.from("ngans").select("id,ma_ngan,ten_ngan,trang_thai,chung_nhan,tong_tuoi,tong_kho").in("id", nganIds),
    admin.from("latex_tank_trucks").select("*").in("tank_id", tankIds).order("sort_order", { ascending: true }),
    admin.from("latex_tank_troughs").select("*").in("tank_id", tankIds).order("sort_order", { ascending: true }),
    admin.from("latex_tank_chemicals").select("*").in("tank_id", tankIds).order("sort_order", { ascending: true }),
    admin.from("latex_tank_lp152").select("tank_id,chem_code,lp152_g_per_tan").in("tank_id", tankIds),
    admin
      .from("lot_transactions")
      .select("ngan_id,so_kg,lots!inner(id,ma_lo,loai_csr,ghi_chu,trang_thai)")
      .in("ngan_id", nganIds)
      .eq("lots.factory_id", factoryId),
    admin
      .from("latex_threshold_versions")
      .select("*")
      .eq("factory_id", factoryId)
      .order("ap_dung_tu", { ascending: false }),
  ])

  const thresholdVersions: ThresholdVersion[] = ((threshRes.error ? [] : threshRes.data) || []).map((v) => ({
    id: String(v.id),
    ap_dung_tu: String(v.ap_dung_tu),
    ghi_chu: (v.ghi_chu as string) || null,
    drc_lech_max: Number(v.drc_lech_max ?? DEFAULT_THRESHOLD_VERSION.drc_lech_max),
    he_so_lit_kg: Number(v.he_so_lit_kg ?? DEFAULT_THRESHOLD_VERSION.he_so_lit_kg),
    qk_lech_pct: Number(v.qk_lech_pct ?? DEFAULT_THRESHOLD_VERSION.qk_lech_pct),
    lp152_dung_sai: Number(v.lp152_dung_sai ?? DEFAULT_THRESHOLD_VERSION.lp152_dung_sai),
    has_kg_per_tan: Number(v.has_kg_per_tan ?? DEFAULT_THRESHOLD_VERSION.has_kg_per_tan),
    meta_kg_per_tan: Number(v.meta_kg_per_tan ?? DEFAULT_THRESHOLD_VERSION.meta_kg_per_tan),
    tsc_he_so: readTscFactors(v as Record<string, unknown>),
    nh3_cap_mac_dinh_lit: Number(v.nh3_cap_mac_dinh_lit ?? DEFAULT_THRESHOLD_VERSION.nh3_cap_mac_dinh_lit),
    ph_dau_rows: [],
  }))
  const activeThreshold = pickThresholdVersion(thresholdVersions, ngay)
  const heSoLitKg = activeThreshold.he_so_lit_kg || DEFAULT_THRESHOLD_VERSION.he_so_lit_kg

  const nganMap = new Map<string, { trang_thai: string; chung_nhan: string | null }>()
  for (const n of (nganRes.data || []) as { id: string; trang_thai: string; chung_nhan: string | null }[]) {
    nganMap.set(n.id, { trang_thai: n.trang_thai || "Đang nhận", chung_nhan: n.chung_nhan || null })
  }

  // Lấy thông tin mã/tên vật tư cho hóa chất
  const rawChems = (chemRes.data || []) as Record<string, unknown>[]
  const itemIds = [...new Set(rawChems.map((c) => String(c.item_id || "")).filter(Boolean))]
  const itemMap = new Map<string, { code: string; name: string }>()
  for (let i = 0; i < itemIds.length; i += 200) {
    const { data } = await admin.from("inventory_items").select("id,code,name").in("id", itemIds.slice(i, i + 200))
    for (const it of (data || []) as { id: string; code: string; name: string }[]) itemMap.set(it.id, it)
  }

  const lpMap = new Map<string, { chem_code: "LP152" | "PR0015"; dose: number }>()
  for (const r of (lpRes.data || []) as { tank_id: string; chem_code?: string | null; lp152_g_per_tan: number }[]) {
    lpMap.set(r.tank_id, { chem_code: visChemCode(r.chem_code), dose: Number(r.lp152_g_per_tan) })
  }

  // KQKN hiệu lực mới nhất cho các lô thành phẩm gắn vào các hồ ngày này
  type TxRow = {
    ngan_id: string
    so_kg: number | null
    lots:
      | { id: string; ma_lo: string; loai_csr: string | null; ghi_chu: string | null; trang_thai: string | null }
      | { id: string; ma_lo: string; loai_csr: string | null; ghi_chu: string | null; trang_thai: string | null }[]
      | null
  }
  const txRows = (txRes.data || []) as unknown as TxRow[]
  const lotIds = [
    ...new Set(
      txRows
        .map((r) => (Array.isArray(r.lots) ? r.lots[0]?.id : r.lots?.id))
        .filter((v): v is string => !!v),
    ),
  ]
  const qcRows: QcResultRow[] = []
  for (let i = 0; i < lotIds.length; i += 200) {
    const { data } = await admin
      .from("qc_results")
      .select("id,lot_id,ma_lo,lan,dat_hang,trang_thai,created_at,ngay_kiem_nghiem")
      .eq("factory_id", factoryId)
      .in("lot_id", lotIds.slice(i, i + 200))
    if (data) qcRows.push(...(data as unknown as QcResultRow[]))
  }
  const effectiveQc = resolveEffectiveQcResults(qcRows)
  const qcByLotId = new Map<string, QcResultRow>()
  for (const q of effectiveQc) {
    if (q.lot_id) qcByLotId.set(q.lot_id, q)
  }

  const rawTrucks = (truckRes.data || []) as Record<string, unknown>[]
  const rawTroughs = (troughRes.data || []) as Record<string, unknown>[]

  // Tải số Đội (doi) của từng chuyến xe từ Điều xe để cột Nguồn gốc xe trên F04 in đúng số Đội / TM / GCTBK
  const tripRefs = [...new Set(rawTrucks.map((x) => String(x.trip_ref || "").trim()).filter(Boolean))]
  const dispatchTrips = tripRefs.length > 0 ? await loadDispatchTripsByUids(factoryId, tripRefs, undefined, admin) : []
  const tripDoiByRef = new Map<string, number[]>()
  const tripNoteByRef = new Map<string, string>()
  for (const dt of dispatchTrips) {
    if (dt.ref) {
      tripDoiByRef.set(dt.ref, Array.isArray(dt.doi) ? dt.doi : [])
      if (dt.ghi_chu) tripNoteByRef.set(dt.ref, dt.ghi_chu)
    }
  }

  const tanks: F04TankData[] = []
  const balances: F04BalanceRow[] = []

  for (const t of rawTanks) {
    const tankId = String(t.id)
    const nganId = String(t.ngan_id)
    const ngan = nganMap.get(nganId)
    const trangThai = ngan?.trang_thai || "Đang nhận"
    const csr = (t.csr_du_kien as string) || null
    const nguonGoc = String(t.nguon_goc || "")
    const theTich = t.the_tich_lit == null ? null : Number(t.the_tich_lit)
    const stir = tankStirRestMinutes(csr, theTich)

    const trucks: F04TruckItem[] = rawTrucks
      .filter((x) => String(x.tank_id) === tankId)
      .map((x) => {
        const kl = Number(x.khoi_luong_kg || 0)
        const drcNm = x.drc_nha_may_pct == null ? null : Number(x.drc_nha_may_pct)
        const drcQc = x.drc_qlcl_pct == null ? null : Number(x.drc_qlcl_pct)
        const ref = String(x.trip_ref || "").trim()
        const truckNguon = String(x.nguon_goc || "").trim() || (ref ? tripNoteByRef.get(ref) || "" : "")
        return {
          so_xe: String(x.so_xe || ""),
          chuyen: Number(x.chuyen || 1),
          nguon_goc: truckNguon,
          doi: ref ? tripDoiByRef.get(ref) || [] : [],
          khoi_luong_kg: r2(kl),
          tsc_nm_g: x.tsc_nm_g == null ? null : Number(x.tsc_nm_g),
          drc_nha_may_pct: drcNm,
          drc_qlcl_pct: drcQc,
          quy_kho_nm_kg: drcNm != null ? r2((kl * drcNm) / 100) : 0,
          quy_kho_qlcl_kg: drcQc != null ? r2((kl * drcQc) / 100) : 0,
          nh3_cap_xe_kg: round3(Number(x.nh3_cap_xe_kg || 0)),
        }
      })

    const tongTuoi = r2(trucks.reduce((s, x) => s + x.khoi_luong_kg, 0))
    const qkNm = r2(trucks.reduce((s, x) => s + x.quy_kho_nm_kg, 0))
    const qkQc = r2(trucks.reduce((s, x) => s + x.quy_kho_qlcl_kg, 0))
    const tuoiWithQc = trucks.reduce((s, x) => s + (x.drc_qlcl_pct != null ? x.khoi_luong_kg : 0), 0)
    const drcNmBq = tongTuoi > 0 && qkNm > 0 ? r2((qkNm / tongTuoi) * 100) : null
    const drcQcBq = tuoiWithQc > 0 && qkQc > 0 ? r2((qkQc / tuoiWithQc) * 100) : null

    const troughs: F04TroughItem[] = rawTroughs
      .filter((x) => String(x.tank_id) === tankId)
      .map((x) => {
        const gioDd = (x.gio_danh_dong as string) || null
        const gioCan = (x.gio_can_du_kien as string) || null
        let tgTt: number | null = null
        if (gioDd && gioCan) {
          const h = (Date.parse(gioCan) - Date.parse(gioDd)) / 3_600_000
          if (Number.isFinite(h)) tgTt = Math.round(h * 10) / 10
        }
        return {
          so_muong: String(x.so_muong || ""),
          ma_muong: (x.ma_muong as string) || null,
          la_bot: Boolean(x.la_bot),
          ph_danh_dong: x.ph_danh_dong == null ? null : Number(x.ph_danh_dong),
          gio_danh_dong: gioDd,
          tg_thanh_thuc_gio: tgTt,
          gio_can_du_kien: gioCan,
          gio_can_thuc_te: (x.gio_can_thuc_te as string) || null,
          kl_uoc_tinh_kg: x.kl_uoc_tinh_kg == null ? null : Number(x.kl_uoc_tinh_kg),
          ghi_chu: (x.ghi_chu as string) || null,
        }
      })

    const chemicals: F04ChemicalItem[] = rawChems
      .filter((x) => String(x.tank_id) === tankId)
      .map((x) => {
        const it = itemMap.get(String(x.item_id || ""))
        const suDung = round3(Number(x.su_dung_kg || 0))
        return {
          slot_code: x.slot_code as ChemicalSlotCode,
          item_code: it?.code || "—",
          item_name: it?.name || "—",
          c_pct: x.c_pct == null ? null : Number(x.c_pct),
          cap_xe_kg: round3(Number(x.cap_xe_kg || 0)),
          do_ho_kg: round3(Number(x.do_ho_kg || 0)),
          su_dung_kg: suDung,
          lo_hc: (x.lo_hc as string) || null,
          bq_kg_per_tan: chemAvgKgPerTon(suDung, qkNm),
        }
      })

    const lp = lpMap.get(tankId)
    const lpChemLine = chemicals.find((c) => c.slot_code === "lp152")
    const catMachCode = lp?.chem_code || visChemCode(lpChemLine?.item_code)
    const drcHoPct = t.drc_ho_pct == null ? null : Number(t.drc_ho_pct)
    const qkHoKg = tankQkHoKg({ theTichLit: theTich, tscHoG: t.tsc_ho_g == null ? null : Number(t.tsc_ho_g), drcHoPct, heSoLitKg }) ?? r2(qkNm)

    tanks.push({
      tank_id: tankId,
      ngan_id: nganId,
      ma_ho: String(t.ma_ho || t.vi_tri || ""),
      vi_tri: String(t.vi_tri || ""),
      ngay_danh_dong: String(t.ngay_danh_dong || ngay),
      trang_thai: trangThai,
      csr_du_kien: csr,
      nguon_goc: nguonGoc,
      chung_nhan: ngan?.chung_nhan || null,
      the_tich_lit: theTich,
      tsc_ho_g: t.tsc_ho_g == null ? null : Number(t.tsc_ho_g),
      drc_ho_pct: drcHoPct,
      c_formic_pct: t.c_formic_pct == null ? null : Number(t.c_formic_pct),
      ph_dau: t.ph_dau == null ? null : Number(t.ph_dau),
      ph_co_has: t.ph_co_has == null ? null : Number(t.ph_co_has),
      tg_khuay_phut: stir.khuay,
      tg_lang_phut: stir.lang,
      mooney_test_nhanh: t.mooney_test_nhanh == null ? null : Number(t.mooney_test_nhanh),
      cat_mach_code: catMachCode,
      cat_mach_g_per_tan: lp?.dose ?? null,
      nhiet_do_dau_1: t.nhiet_do_dau_1 == null ? null : Number(t.nhiet_do_dau_1),
      nhiet_do_dau_2: t.nhiet_do_dau_2 == null ? null : Number(t.nhiet_do_dau_2),
      thoi_gian_say_phut: t.thoi_gian_say == null ? null : Number(t.thoi_gian_say),
      ghi_chu: (t.ghi_chu as string) || null,
      he_so_lit_kg: heSoLitKg,
      quy_kho_ho_kg: qkHoKg,
      tong_tuoi_kg: tongTuoi,
      quy_kho_nm_kg: qkNm,
      quy_kho_qlcl_kg: qkQc,
      drc_nm_bq: drcNmBq,
      drc_qlcl_bq: drcQcBq,
      trucks,
      troughs,
      chemicals,
    })

    // Cân đối thành phẩm cho hồ này
    let chinhPham = 0
    let haCap = 0
    const lotCodes = new Set<string>()
    for (const tx of txRows) {
      if (tx.ngan_id !== nganId) continue
      const lot = Array.isArray(tx.lots) ? tx.lots[0] : tx.lots
      if (!lot || lot.trang_thai === "Hủy") continue
      const kg = Number(tx.so_kg || 0)
      if (kg <= 0) continue
      if (lot.ma_lo) lotCodes.add(lot.ma_lo)
      const qc = qcByLotId.get(lot.id)
      const kind = classifyTankLotGrade({
        csrDuKien: csr,
        lotCsr: lot.loai_csr,
        lotGhiChu: lot.ghi_chu,
        qcDatHang: qc?.dat_hang ?? null,
        qcTrangThai: qc?.trang_thai ?? null,
      })
      if (kind === "ha_cap") haCap += kg
      else chinhPham += kg
    }
    chinhPham = r2(chinhPham)
    haCap = r2(haCap)
    const tpTong = r2(chinhPham + haCap)
    balances.push({
      tank_id: tankId,
      ngan_id: nganId,
      ma_ho: String(t.ma_ho || t.vi_tri || ""),
      csr_du_kien: csr,
      nguon_goc: nguonGoc,
      chung_nhan: ngan?.chung_nhan || null,
      trang_thai: trangThai,
      qk_nm_kg: qkNm,
      qk_qlcl_kg: qkQc,
      drc_nm_bq: drcNmBq,
      drc_qlcl_bq: drcQcBq,
      chenh_drc: drcNmBq != null && drcQcBq != null ? r2(drcNmBq - drcQcBq) : null,
      tp_chinh_pham_kg: chinhPham,
      tp_ha_cap_kg: haCap,
      tp_tong_kg: tpTong,
      thu_hoi_nm_pct: qkNm > 0 && tpTong > 0 ? r2((tpTong / qkNm) * 100) : null,
      thu_hoi_qlcl_pct: qkQc > 0 && tpTong > 0 ? r2((tpTong / qkQc) * 100) : null,
      cho_ra_lo: trangThai !== "Đã sản xuất",
      lot_codes: [...lotCodes].sort((a, b) => a.localeCompare(b, "vi", { numeric: true })),
    })
  }

  return {
    ngay,
    factoryName,
    tanks,
    balances,
    totals: summarizeF04Balances(balances),
    approval,
    logs,
    allClosed: tanks.length > 0 && tanks.every((t) => t.trang_thai !== "Đang nhận"),
    allProduced: tanks.length > 0 && tanks.every((t) => t.trang_thai === "Đã sản xuất"),
  }
}

/**
 * Tải dữ liệu Sổ theo dõi hóa chất đánh đông (NMCB-QT01-F14) theo kỳ (service_role).
 * Đọc đầy đủ cả liều & lượng hóa chất cắt mạch (PR0015 / LP152) cho bản cứng ISO & ký số 2 cấp.
 */
export async function loadLatexF14PeriodData(
  accessToken: string | null,
  factoryId: string,
  filter: F14FilterInput,
): Promise<F14PeriodData> {
  const from = String(filter.from || "").slice(0, 10)
  const to = String(filter.to || "").slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    throw new Error("Khoảng ngày báo cáo F14 không hợp lệ.")
  }
  if (to < from) throw new Error("Đến ngày không được nhỏ hơn Từ ngày.")

  await assertProductAccess(
    accessToken,
    factoryId,
    ["storage.view", "storage.create", "storage.edit", "storage.latex_f04_approve", "iso.view_library", "iso.forms.view_all"],
    "xem sổ theo dõi hóa chất đánh đông F14",
  )

  const admin = getSupabaseAdmin()
  const [{ data: factoryRow }, { data: tankRows, error: tankErr }] = await Promise.all([
    admin.from("factories").select("name").eq("id", factoryId).maybeSingle(),
    admin
      .from("latex_tanks")
      .select("*")
      .eq("factory_id", factoryId)
      .gte("ngay_danh_dong", from)
      .lte("ngay_danh_dong", to)
      .order("ngay_danh_dong", { ascending: true })
      .order("vi_tri", { ascending: true }),
  ])
  if (tankErr) throw new Error(tankErr.message)

  const factoryName = String((factoryRow as { name?: string } | null)?.name || "Nhà máy chế biến")
  const rawTanks = (tankRows || []) as Record<string, unknown>[]

  const csrList = (filter.csrList || []).map((s) => s.trim()).filter(Boolean)
  const nguonList = (filter.nguonList || []).map((s) => s.trim())
  const chungNhanList = (filter.chungNhanList || []).map((s) => s.trim()).filter(Boolean)
  const search = String(filter.search || "").trim()

  if (rawTanks.length === 0) {
    return {
      factoryName,
      from,
      to,
      filters: { csrList, nguonList, chungNhanList, search },
      rows: [],
      summary: summarizeF14Rows([]),
      filterOptions: { csr: [], nguon: [], chungNhan: [] },
    }
  }

  const tankIds = rawTanks.map((t) => String(t.id))
  const nganIds = rawTanks.map((t) => String(t.ngan_id))

  const fetchChunks = async <T,>(
    table: string,
    select: string,
    col: string,
    ids: string[],
    orderCol?: string,
  ): Promise<T[]> => {
    const out: T[] = []
    for (let i = 0; i < ids.length; i += 200) {
      let q = admin.from(table).select(select).in(col, ids.slice(i, i + 200))
      if (orderCol) q = q.order(orderCol, { ascending: true })
      const { data, error } = await q
      if (error) throw new Error(error.message)
      if (data) out.push(...(data as unknown as T[]))
    }
    return out
  }

  const [nganRows, rawTrucks, rawTroughs, rawChems, lpRows] = await Promise.all([
    fetchChunks<{ id: string; chung_nhan: string | null; tong_kho: number | null }>(
      "ngans",
      "id,chung_nhan,tong_kho",
      "id",
      nganIds,
    ),
    fetchChunks<Record<string, unknown>>(
      "latex_tank_trucks",
      "tank_id,khoi_luong_kg,drc_nha_may_pct,nh3_cap_xe_kg",
      "tank_id",
      tankIds,
    ),
    fetchChunks<Record<string, unknown>>(
      "latex_tank_troughs",
      "tank_id,so_muong,ma_muong,la_bot,ph_danh_dong,sort_order",
      "tank_id",
      tankIds,
      "sort_order",
    ),
    fetchChunks<Record<string, unknown>>(
      "latex_tank_chemicals",
      "tank_id,slot_code,item_id,su_dung_kg,do_ho_kg,cap_xe_kg",
      "tank_id",
      tankIds,
    ),
    fetchChunks<{ tank_id: string; chem_code?: string | null; lp152_g_per_tan: number }>(
      "latex_tank_lp152",
      "tank_id,chem_code,lp152_g_per_tan",
      "tank_id",
      tankIds,
    ),
  ])

  const itemIds = [...new Set(rawChems.map((c) => String(c.item_id || "")).filter(Boolean))]
  const itemRows = itemIds.length > 0
    ? await fetchChunks<{ id: string; code: string }>("inventory_items", "id,code", "id", itemIds)
    : []
  const itemCodeById = new Map<string, string>()
  for (const it of itemRows) itemCodeById.set(it.id, it.code)

  const nganMap = new Map<string, { chung_nhan: string | null; tong_kho: number }>()
  for (const n of nganRows) nganMap.set(n.id, { chung_nhan: n.chung_nhan || null, tong_kho: Number(n.tong_kho || 0) })

  const lpMap = new Map<string, { chem_code: "LP152" | "PR0015"; dose: number }>()
  for (const r of lpRows) {
    lpMap.set(r.tank_id, { chem_code: visChemCode(r.chem_code), dose: Number(r.lp152_g_per_tan) })
  }

  const trucksByTank = new Map<string, Record<string, unknown>[]>()
  for (const tr of rawTrucks) {
    const tid = String(tr.tank_id)
    const arr = trucksByTank.get(tid) || []
    arr.push(tr)
    trucksByTank.set(tid, arr)
  }

  const troughsByTank = new Map<string, Record<string, unknown>[]>()
  for (const tg of rawTroughs) {
    const tid = String(tg.tank_id)
    const arr = troughsByTank.get(tid) || []
    arr.push(tg)
    troughsByTank.set(tid, arr)
  }

  const chemsByTank = new Map<string, Map<ChemicalSlotCode, Record<string, unknown>>>()
  for (const c of rawChems) {
    const tid = String(c.tank_id)
    const map = chemsByTank.get(tid) || new Map<ChemicalSlotCode, Record<string, unknown>>()
    map.set(c.slot_code as ChemicalSlotCode, c)
    chemsByTank.set(tid, map)
  }

  const allRows: F14TankRow[] = []
  const optCsr = new Set<string>()
  const optNguon = new Set<string>()
  const optChungNhan = new Set<string>()

  for (const t of rawTanks) {
    const tankId = String(t.id)
    const nganId = String(t.ngan_id)
    const ngan = nganMap.get(nganId)
    const csr = (t.csr_du_kien as string) || null
    const nguonGoc = String(t.nguon_goc || "").trim()
    const chungNhan = ngan?.chung_nhan || null

    if (csr) optCsr.add(csr)
    optNguon.add(nguonGoc)
    if (chungNhan) optChungNhan.add(chungNhan)

    const trList = trucksByTank.get(tankId) || []
    const qkNmFromTrucks = r2(
      trList.reduce((sum, x) => {
        const kl = Number(x.khoi_luong_kg || 0)
        const drc = x.drc_nha_may_pct == null ? null : Number(x.drc_nha_may_pct)
        return sum + (drc != null ? (kl * drc) / 100 : 0)
      }, 0),
    )
    const quyKhoKg = qkNmFromTrucks > 0 ? qkNmFromTrucks : r2(ngan?.tong_kho || 0)
    const truckNh3Sum = round3(trList.reduce((s, x) => s + Number(x.nh3_cap_xe_kg || 0), 0))

    const tgList = troughsByTank.get(tankId) || []
    const muongLabel = formatTroughRange(
      tgList.map((m) => ({
        so_muong: (m.so_muong as string) || null,
        ma_muong: (m.ma_muong as string) || null,
        la_bot: Boolean(m.la_bot),
      })),
    )
    const normalPhVals = tgList
      .filter((m) => !m.la_bot && m.ph_danh_dong != null && Number.isFinite(Number(m.ph_danh_dong)))
      .map((m) => Number(m.ph_danh_dong))
    const phDd = normalPhVals.length > 0
      ? r2(normalPhVals.reduce((s, v) => s + v, 0) / normalPhVals.length)
      : null

    const phDau = t.ph_dau == null ? null : Number(t.ph_dau)
    const phCoHas = t.ph_co_has == null ? null : Number(t.ph_co_has)
    const phSau = phCoHas != null ? phCoHas : phDau
    const doNhot = t.mooney_test_nhanh == null ? null : Number(t.mooney_test_nhanh)

    const cMap = chemsByTank.get(tankId) || new Map<ChemicalSlotCode, Record<string, unknown>>()
    const acidRow = cMap.get("acid_formic")
    const nh3Row = cMap.get("nh3_10")
    const metaRow = cMap.get("meta_10")
    const hasRow = cMap.get("has")
    const lpChemRow = cMap.get("lp152")

    const lp = lpMap.get(tankId)
    const lpChemCode = lpChemRow?.item_id ? itemCodeById.get(String(lpChemRow.item_id)) : null
    const resolvedCutCode = lp?.chem_code || (lpChemCode ? visChemCode(lpChemCode) : null)
    const dose = lp?.dose ?? null
    const rawCutKg = lpChemRow ? round3(Number(lpChemRow.su_dung_kg || 0)) : lp152KgFromDose(dose, quyKhoKg)
    const usesCut = isCvCsr(csr) || (dose != null && dose > 0) || rawCutKg > 0

    let nh3CapXe = nh3Row ? round3(Number(nh3Row.cap_xe_kg || 0)) : truckNh3Sum
    let nh3DoHo = nh3Row ? round3(Number(nh3Row.do_ho_kg || 0)) : 0
    if (nh3Row && nh3CapXe === 0 && nh3DoHo === 0) {
      const totalNh3 = round3(Number(nh3Row.su_dung_kg || 0))
      if (totalNh3 > 0) nh3DoHo = totalNh3
    }
    if (!nh3Row && truckNh3Sum > 0) nh3CapXe = truckNh3Sum

    allRows.push({
      tank_id: tankId,
      ngan_id: nganId,
      ngay: String(t.ngay_danh_dong || "").slice(0, 10),
      ma_ho: String(t.ma_ho || t.vi_tri || ""),
      vi_tri: String(t.vi_tri || ""),
      nguon_goc: nguonGoc,
      chung_nhan: chungNhan,
      loai_csr: csr,
      quy_kho_kg: quyKhoKg,
      muong_label: muongLabel,
      ph_dau: phDau,
      ph_co_has: phCoHas,
      ph_sau: phSau,
      ph_dd: phDd,
      do_nhot: doNhot,
      cat_mach_code: usesCut ? (resolvedCutCode || "PR0015") : null,
      cat_mach_g_per_tan: usesCut ? dose : null,
      cat_mach_kg: usesCut ? rawCutKg : 0,
      has_kg: hasRow ? round3(Number(hasRow.su_dung_kg || 0)) : 0,
      acid_formic_kg: acidRow ? round3(Number(acidRow.su_dung_kg || 0)) : 0,
      nh3_cap_xe_kg: nh3CapXe,
      nh3_do_ho_kg: nh3DoHo,
      meta_kg: metaRow ? round3(Number(metaRow.su_dung_kg || 0)) : 0,
    })
  }

  const qLower = search.toLowerCase()
  const filteredRows = allRows.filter((r) => {
    if (csrList.length > 0 && !csrList.includes(r.loai_csr || "")) return false
    if (nguonList.length > 0 && !nguonList.includes(r.nguon_goc)) return false
    if (chungNhanList.length > 0 && !chungNhanList.includes(r.chung_nhan || "")) return false
    if (qLower) {
      const hay = [r.ma_ho, r.vi_tri, r.loai_csr, r.nguon_goc || "nông trường", r.chung_nhan, r.muong_label]
        .join(" ")
        .toLowerCase()
      if (!hay.includes(qLower)) return false
    }
    return true
  })

  return {
    factoryName,
    from,
    to,
    filters: { csrList, nguonList, chungNhanList, search },
    rows: filteredRows,
    summary: summarizeF14Rows(filteredRows),
    filterOptions: {
      csr: [...optCsr].sort((a, b) => a.localeCompare(b, "vi")),
      nguon: [...optNguon].sort((a, b) => a.localeCompare(b, "vi")),
      chungNhan: [...optChungNhan].sort((a, b) => a.localeCompare(b, "vi")),
    },
  }
}
