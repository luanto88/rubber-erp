"use server"
// Hồ Mủ nước → Sản lượng: số QLCL nhập tại hồ (KL tươi + DRC QLCL) là nguồn Mủ nước của chuyến.
// Mỗi chuyến: Σ KL tươi mọi hồ ⇒ production_records.mn_tuoi; DRC QLCL bình quân gia quyền ⇒ mn_drc; mn_kho = tươi × DRC.
// Chuyến không còn ở hồ nào ⇒ mn_* = 0. Rồi writeBackToDispatch theo từng ngày (tuần tự) ⇒ Điều xe ⇒ quy khô ngày.
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { assertProductAccess } from "@/app/dashboard/product/confirm/report-access"
import { loadDispatchTripsByUids } from "@/lib/storage-detail"
import { parseVehicleCode, writeBackToDispatch } from "@/app/dashboard/output/_components/output-types"

const SYNC_PERMISSIONS = ["storage.create", "storage.edit", "output.create", "output.edit"]
const r2 = (n: number) => Math.round(n * 100) / 100

type ProdRow = { id: string; doi: number | null; mn_tuoi: number | null; mn_drc: number | null; mn_kho: number | null }

export type LatexSyncResult = { trips: number; days: string[]; errors: string[] }

export async function syncLatexToProduction(
  accessToken: string | null,
  factoryId: string,
  tripRefs: string[],
): Promise<LatexSyncResult> {
  const userId = await assertProductAccess(accessToken, factoryId, SYNC_PERMISSIONS, "đồng bộ Sản lượng từ hồ")
  const admin = getSupabaseAdmin()
  const refs = [...new Set(tripRefs.map((r) => String(r || "").trim()).filter(Boolean))]
  if (refs.length === 0) return { trips: 0, days: [], errors: [] }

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

  for (const trip of trips) {
    const ngay = trip._date
    if (!ngay || !trip.so_xe) continue
    const soXe = parseVehicleCode(trip.so_xe).base_xe
    const label = `${trip.so_xe} chuyến ${trip.chuyen} (${ngay})`
    const g = agg.get(trip.ref)
    const tuoi = g ? r2(g.kg) : 0
    const drc = g && g.allDrc && g.kg > 0 ? r2((g.dry / g.kg) * 100) : null

    const { data: recs, error } = await admin.from("production_records")
      .select("id,doi,mn_tuoi,mn_drc,mn_kho").eq("factory_id", factoryId).eq("ngay", ngay).eq("so_xe", soXe).eq("chuyen", trip.chuyen)
    if (error) { errors.push(`${label}: ${error.message}`); continue }
    const rows = ((recs || []) as ProdRow[]).sort((a, b) => (a.doi ?? 99) - (b.doi ?? 99))

    const mnOf = (existing: ProdRow | null) => {
      if (tuoi <= 0) return { mn_tuoi: 0, mn_drc: 0, mn_kho: 0 }
      if (drc != null) return { mn_tuoi: tuoi, mn_drc: drc, mn_kho: r2((tuoi * drc) / 100) }
      const oldDrc = Number(existing?.mn_drc || 0)
      return { mn_tuoi: tuoi, mn_drc: oldDrc, mn_kho: oldDrc > 0 && oldDrc <= 100 ? r2((tuoi * oldDrc) / 100) : Number(existing?.mn_kho || 0) }
    }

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
    } else {
      for (let i = 0; i < rows.length; i++) {
        const patch = i === 0 ? mnOf(rows[0]) : { mn_tuoi: 0, mn_drc: 0, mn_kho: 0 }
        const r = rows[i]
        if (Number(r.mn_tuoi || 0) === patch.mn_tuoi && Number(r.mn_drc || 0) === patch.mn_drc && Number(r.mn_kho || 0) === patch.mn_kho) continue
        const { error: upErr } = await admin.from("production_records").update({ ...patch, updated_at: now }).eq("id", r.id)
        if (upErr) { errors.push(`${label}: ${upErr.message}`); break }
      }
    }
    days.add(ngay)
  }

  for (const d of [...days].sort()) {
    try {
      await writeBackToDispatch(factoryId, d, admin)
    } catch (e) {
      errors.push(`Ghi ngược Điều xe ngày ${d}: ${(e as Error).message}`)
    }
  }
  return { trips: trips.length, days: [...days].sort(), errors: errors.map((m) => m.replace(/^OUTPUT_DAY_LOCKED:\s*/, "")) }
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
      if (dc !== "Mủ nước" && !(kl > 0)) continue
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
