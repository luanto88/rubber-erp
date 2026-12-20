// Gộp mã xe THU MUA về mã theo khách hàng (kế hoạch .claude/plans/san-luong-thu-mua-2026-12-20.md, GĐ1).
//
//   node --env-file=.env.local scripts/merge-tm-vehicles.mjs                 # chỉ xem (mặc định)
//   node --env-file=.env.local scripts/merge-tm-vehicles.mjs --apply         # ghi + xoá mã cũ
//   tuỳ chọn: --factory=phuochoa_kt   --force (bỏ qua chặn định mức km)
//
// Đổi TOÀN BỘ ngày (người dùng chốt 20/12/2026). Chạy bằng service role ⇒ trigger khoá duyệt cho qua.
// Thứ tự khi --apply: sao lưu → xe đích → chuyển FK → dispatch_entries.rows (đánh lại chuyến 1,2… khi trùng)
// → dispatch_entry_rows (bảng đóng băng) → production_records (2 pha, tránh đụng unique) → hồ Mủ nước / NH3
// → xoá xe cũ (chỉ khi không còn tham chiếu). Chạy lại = 0 việc.
//
// Quy tắc mã: "TM9", "TM09", "TM 9", "TM09_1106"… = cùng khách TM09 (sai sót nhập liệu ⇒ 1 mã).
// PHẢI giữ đồng bộ với src/lib/tm-vehicle-code.ts.
import { createClient } from "@supabase/supabase-js"
import fs from "node:fs"
import path from "node:path"

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!URL_ || !KEY) {
  console.error("Thiếu NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (chạy với --env-file=.env.local)")
  process.exit(1)
}
const sb = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } })
const APPLY = process.argv.includes("--apply")
const FORCE = process.argv.includes("--force")
const FACTORY_CODE = (process.argv.find((a) => a.startsWith("--factory=")) || "--factory=phuochoa_kt").split("=")[1]

// ── Bảng gộp (ảnh người dùng gửi 20/12/2026) ──
const TARGETS = [
  { code: "TM01_CTY", tmNo: 1, name: "Thu mua công ty", oldCodes: ["3A1064", "TM1"] },
  { code: "TM09_RITHY", tmNo: 9, name: "Thu mua OCNHA RENG RITHY", oldCodes: ["TM09_1106", "TM09_3031", "TM09_4446", "TM09_RITHY"] },
  { code: "TM06_SUMLIM", tmNo: 6, name: "Thu mua SUM LIM", oldCodes: ["TM6"] },
]
const VEHICLE_TYPE = "Thuê ngoài"
const UNKNOWN = "Không xác định"

const norm = (s) => String(s ?? "").trim().toUpperCase().replace(/\s+/g, "").replace(/^0+(\d)/, "$1")
const byTmNo = new Map(TARGETS.map((t) => [t.tmNo, t]))
const legacy = new Map()
for (const t of TARGETS) for (const c of t.oldCodes) legacy.set(norm(c), t)

/**
 * Mã xe (chữ) → { target, chuyenFromCode } | { ambiguous } | null.
 * "TM12": không có khách TM12 nhưng TM1 có ⇒ có thể là TM1 chuyến 2 (cách ghi cũ) — chỉ nhận khi
 * Điều xe/biết chắc; script coi là MƠ HỒ, báo ra, không đổi.
 */
function mapCode(raw) {
  const s = norm(raw)
  if (!s) return null
  if (legacy.has(s)) return { target: legacy.get(s) }
  const m = /^TM0*(\d{1,3})(?:[_\-(].*)?$/.exec(s)
  if (!m) return null
  const n = parseInt(m[1], 10)
  if (byTmNo.has(n)) return { target: byTmNo.get(n) }
  const head = Math.floor(n / 10)
  if (n >= 10 && byTmNo.has(head)) return { ambiguous: true, hint: `${byTmNo.get(head).code} chuyến ${n % 10}?` }
  return { unknownTm: true }
}

async function fetchAll(table, select, apply) {
  const out = []
  for (let from = 0; ; from += 1000) {
    let q = sb.from(table).select(select).order("id").range(from, from + 999)
    if (apply) q = apply(q)
    const { data, error } = await q
    if (error) throw new Error(`${table}: ${error.message}`)
    out.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return out
}
const isoOf = (ngay) => {
  const s = String(ngay || "")
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s)
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : s.slice(0, 10)
}

async function main() {
  const { data: fac, error: fErr } = await sb.from("factories").select("id, code, name").eq("code", FACTORY_CODE).single()
  if (fErr || !fac) throw new Error(`Không thấy nhà máy ${FACTORY_CODE}`)
  const fid = fac.id
  console.log(`\n=== Gộp mã xe thu mua — ${fac.name} (${APPLY ? "GHI THẬT" : "CHỈ XEM"}) ===\n`)

  // ── 1. Xe trong danh mục ──
  const vehicles = await fetchAll("dispatch_vehicles", "id, code, name, vehicle_type, plate_number, is_active", (q) => q.eq("factory_id", fid))
  const plan = [] // { target, keep: vehicle|null, merge: vehicle[] }
  const blockers = []
  for (const t of TARGETS) {
    const olds = vehicles.filter((v) => t.oldCodes.map(norm).includes(norm(v.code)) || norm(v.code) === norm(t.code))
    const keep = olds.find((v) => norm(v.code) === norm(t.code)) || olds[0] || null
    plan.push({ target: t, keep, merge: olds.filter((v) => v !== keep) })
  }
  const otherTm = vehicles.filter((v) => /^TM/i.test(v.code) && !plan.some((p) => p.keep === v || p.merge.includes(v)))
  console.log("1) Danh mục xe:")
  for (const p of plan) {
    console.log(`   ${p.target.code}: giữ ${p.keep ? `${p.keep.code} (${p.keep.id.slice(0, 8)})` : "— (tạo mới)"}` +
      `${p.merge.length ? ` · gộp + xoá: ${p.merge.map((v) => v.code).join(", ")}` : ""}`)
  }
  if (otherTm.length) console.log(`   ⚠ Mã TM khác chưa có trong bảng gộp (không đụng): ${otherTm.map((v) => v.code).join(", ")}`)

  // ── 2. Định mức km: mã cũ có loại xe thuộc chỉ tiêu vận chuyển? ──
  const normItems = await fetchAll("tech_norm_items", "id, code, vehicle_types", (q) => q.eq("factory_id", fid))
  const normTypes = new Set(normItems.flatMap((i) => i.vehicle_types || []).map((s) => String(s).trim()))
  for (const p of plan) for (const v of [p.keep, ...p.merge].filter(Boolean)) {
    if (v.vehicle_type && normTypes.has(v.vehicle_type.trim())) {
      blockers.push(`Xe ${v.code} loại "${v.vehicle_type}" đang tính km định mức — đổi sang "${VEHICLE_TYPE}" làm đổi báo cáo 8A cũ (thêm --force nếu chấp nhận)`)
    }
  }

  // ── 3. Tham chiếu FK tới xe sẽ xoá ──
  const mergeIds = plan.flatMap((p) => p.merge.map((v) => v.id))
  const fkTables = [
    ["maintenance_record_lines", "dispatch_vehicle_id", "chuyển"],
    ["attendance_sheet_lines", "vehicle_id", "chuyển"],
    ["dispatch_vehicle_driver_assignments", "vehicle_id", "xoá theo xe"],
    ["dispatch_vehicle_secondary_drivers", "vehicle_id", "xoá theo xe"],
    ["equipment_qr_tokens", "dispatch_vehicle_id", "xoá theo xe"],
  ]
  const fkRefs = {}
  console.log("\n2) Tham chiếu tới xe sẽ xoá:")
  for (const [table, col, action] of fkTables) {
    if (!mergeIds.length) { fkRefs[table] = []; continue }
    const { data, error } = await sb.from(table).select(`id, ${col}`).in(col, mergeIds)
    if (error) { console.log(`   ${table}: không đọc được (${error.message}) — bỏ qua`); fkRefs[table] = []; continue }
    fkRefs[table] = data || []
    console.log(`   ${table}: ${data?.length || 0} dòng (${action})`)
  }

  // ── 4. Phiếu Điều xe (JSONB rows = nguồn thật) ──
  const entries = await fetchAll("dispatch_entries", "id, ngay, chung_nhan, day_chuyen, rows, trang_thai_duyet", (q) => q.eq("factory_id", fid))
  const entryPatches = [] // { entry, rows, changes }
  const chuyenMap = new Map() // `${iso}|${oldBase}|${oldChuyen}` → { code, chuyen }
  const byTarget = new Map() // `${iso}|@${mã đích}|${chuyến cũ}` → đích, null = nhiều chuyến khớp
  const ambiguous = []
  for (const e of entries) {
    const rows = Array.isArray(e.rows) ? e.rows.map((r) => ({ ...r })) : []
    let changed = false
    const changes = []
    rows.forEach((r) => {
      const m = mapCode(r.so_xe)
      if (!m) return
      if (m.ambiguous || m.unknownTm) { ambiguous.push(`ĐX ${isoOf(e.ngay)} xe "${r.so_xe}" ch${r.chuyen} ${m.hint || "(mã TM chưa có khách)"}`); return }
      r.__old = { xe: r.so_xe, chuyen: Number(r.chuyen) || 1 }
      if (norm(r.so_xe) !== norm(m.target.code)) { r.so_xe = m.target.code; changed = true }
    })
    // Đánh lại chuyến 1,2,… theo thứ tự dòng cho mã đích khi có trùng (cùng phiếu).
    for (const t of TARGETS) {
      const idx = rows.map((r, i) => (norm(r.so_xe) === norm(t.code) ? i : -1)).filter((i) => i >= 0)
      const chs = idx.map((i) => Number(rows[i].chuyen) || 1)
      if (new Set(chs).size !== chs.length) {
        idx.forEach((i, k) => { if ((Number(rows[i].chuyen) || 1) !== k + 1) { rows[i].chuyen = k + 1; changed = true } })
      }
    }
    rows.forEach((r) => {
      if (!r.__old) return
      const iso = isoOf(e.ngay)
      const key = `${iso}|${norm(r.__old.xe)}|${r.__old.chuyen}`
      chuyenMap.set(key, { code: r.so_xe, chuyen: Number(r.chuyen) || 1, entryId: e.id })
      // Dự phòng: sản lượng ghi mã khác cách (TM9 ↔ TM09_1106) ⇒ tra theo (ngày, mã ĐÍCH, chuyến cũ).
      const k2 = `${iso}|@${norm(r.so_xe)}|${r.__old.chuyen}`
      byTarget.set(k2, byTarget.has(k2) ? null : { code: r.so_xe, chuyen: Number(r.chuyen) || 1 })
      if (norm(r.__old.xe) !== norm(r.so_xe) || r.__old.chuyen !== (Number(r.chuyen) || 1)) {
        changes.push(`${r.__old.xe} ch${r.__old.chuyen} → ${r.so_xe} ch${r.chuyen}`)
      }
      delete r.__old
    })
    if (changed) entryPatches.push({ entry: e, rows, changes })
  }
  const approvedEntries = entryPatches.filter((p) => p.entry.trang_thai_duyet === "da_duyet")
  const notKhong = entryPatches.filter((p) => (p.entry.chung_nhan || "").trim() !== "Không")
  console.log(`\n3) Phiếu Điều xe cần sửa: ${entryPatches.length} phiếu / ${entryPatches.reduce((s, p) => s + p.changes.length, 0)} chuyến` +
    ` (đã duyệt: ${approvedEntries.length}; chứng nhận khác "Không": ${notKhong.length})`)
  for (const p of entryPatches.slice(0, 40)) console.log(`   ${isoOf(p.entry.ngay)} [${p.entry.chung_nhan || "?"}] ${p.changes.join("; ")}`)
  if (entryPatches.length > 40) console.log(`   … và ${entryPatches.length - 40} phiếu nữa`)

  // ── 5. Sản lượng ──
  const prods = await fetchAll("production_records", "id, ngay, doi, so_xe, chuyen, ma_nguon, ghi_chu", (q) => q.eq("factory_id", fid))
  const prodPatches = []
  for (const r of prods) {
    const m = mapCode(r.so_xe)
    // Thu mua lưu thống nhất ĐỘI 0 (form tay / đối soát cũ ghi NULL ⇒ khoá chống trùng không chặn).
    const thuMua = r.ma_nguon === "m" || String(r.ghi_chu || "").trim().toUpperCase() === "TM" || !!m?.target
    const nextDoi = thuMua && (r.doi === null || r.doi === undefined) ? 0 : r.doi
    if (m && (m.ambiguous || m.unknownTm)) { ambiguous.push(`SL ${r.ngay} xe "${r.so_xe}" ch${r.chuyen} ${m.hint || "(mã TM chưa có khách)"}`) }
    const target = m?.target
    const hit = target
      ? chuyenMap.get(`${r.ngay}|${norm(r.so_xe)}|${Number(r.chuyen) || 1}`) || byTarget.get(`${r.ngay}|@${norm(target.code)}|${Number(r.chuyen) || 1}`)
      : null
    const next = { so_xe: target ? target.code : r.so_xe, chuyen: hit ? hit.chuyen : Number(r.chuyen) || 1, doi: nextDoi }
    if (norm(r.so_xe) !== norm(next.so_xe) || (Number(r.chuyen) || 1) !== next.chuyen || r.doi !== next.doi) {
      prodPatches.push({ r, next, viaDispatch: !!hit })
    }
  }
  // Kiểm trùng khoá (ngày, xe, chuyến, đội — đội NULL coi như 0) sau đổi.
  const keyOf = (ngay, xe, ch, doi) => `${ngay}|${norm(xe)}|${ch}|${doi ?? 0}`
  const patchedIds = new Set(prodPatches.map((p) => p.r.id))
  const finalKeys = new Map()
  for (const r of prods) {
    if (patchedIds.has(r.id)) continue
    finalKeys.set(keyOf(r.ngay, r.so_xe, Number(r.chuyen) || 1, r.doi), r.id)
  }
  const collisions = []
  for (const p of prodPatches) {
    const k = keyOf(p.r.ngay, p.next.so_xe, p.next.chuyen, p.next.doi)
    if (finalKeys.has(k)) collisions.push(`${p.r.ngay} ${p.r.so_xe} ch${p.r.chuyen} đội ${p.r.doi ?? "trống"} → ${p.next.so_xe} ch${p.next.chuyen} đội ${p.next.doi ?? "trống"} TRÙNG bản ghi khác`)
    else finalKeys.set(k, p.r.id)
  }
  console.log(`\n4) Sản lượng cần sửa: ${prodPatches.length} dòng (ghép theo Điều xe: ${prodPatches.filter((p) => p.viaDispatch).length})`)
  for (const p of prodPatches.slice(0, 40)) {
    console.log(`   ${p.r.ngay} ${p.r.so_xe} ch${p.r.chuyen} đội ${p.r.doi ?? "trống"} → ${p.next.so_xe} ch${p.next.chuyen} đội ${p.next.doi ?? "trống"}` +
      `${p.viaDispatch || norm(p.r.so_xe) === norm(p.next.so_xe) ? "" : " (không có chuyến ĐX — giữ số chuyến)"}`)
  }
  if (prodPatches.length > 40) console.log(`   … và ${prodPatches.length - 40} dòng nữa`)
  if (collisions.length) { console.log("   ✖ TRÙNG KHOÁ:"); collisions.forEach((c) => console.log(`     ${c}`)) }

  // ── 6. Ngày sản lượng đã duyệt ──
  const days = [...new Set(prodPatches.map((p) => p.r.ngay))]
  let lockedDays = []
  if (days.length) {
    const { data } = await sb.from("output_day_approvals").select("ngay, trang_thai").eq("factory_id", fid).in("ngay", days).eq("trang_thai", "da_duyet")
    lockedDays = (data || []).map((d) => d.ngay)
  }
  console.log(`\n5) Ngày sản lượng đang ĐÃ DUYỆT bị đổi: ${lockedDays.length ? lockedDays.join(", ") : "không có"}`)

  // ── 7. Hồ Mủ nước / NH3 + bảng đóng băng ──
  const tankTrucks = (await fetchAll("latex_tank_trucks", "id, so_xe, chuyen, ngay", (q) => q.eq("factory_id", fid)))
    .filter((r) => mapCode(r.so_xe)?.target && norm(r.so_xe) !== norm(mapCode(r.so_xe).target.code))
  let nh3 = []
  try {
    nh3 = (await fetchAll("latex_nh3_returns", "id, so_xe", (q) => q.eq("factory_id", fid)))
      .filter((r) => mapCode(r.so_xe)?.target && norm(r.so_xe) !== norm(mapCode(r.so_xe).target.code))
  } catch { /* bảng chưa có */ }
  const frozen = (await fetchAll("dispatch_entry_rows", "id, dispatch_entry_id, ngay, so_xe, chuyen", (q) => q.eq("factory_id", fid)))
    .filter((r) => mapCode(r.so_xe)?.target)
  console.log(`\n6) Hồ Mủ nước (xe): ${tankTrucks.length} · NH3 trả: ${nh3.length} · bảng đóng băng dispatch_entry_rows: ${frozen.length}`)

  // ── Tài xế "Không xác định" cho xe đích ──
  const { data: unknownDrivers } = await sb.from("dispatch_drivers").select("id, name").eq("factory_id", fid).ilike("name", UNKNOWN)
  const unknownDriver = (unknownDrivers || [])[0] || null
  console.log(`\n7) Tài xế "${UNKNOWN}": ${unknownDriver ? "có — sẽ gán làm tài xế chính của 3 xe đích" : "CHƯA CÓ — sẽ tạo"}`)

  if (ambiguous.length) {
    console.log(`\n⚠ Mã MƠ HỒ / chưa có khách — KHÔNG đổi, cần xem tay (${ambiguous.length}):`)
    ambiguous.slice(0, 60).forEach((a) => console.log(`   ${a}`))
  }
  if (blockers.length) { console.log("\n✖ CHẶN:"); blockers.forEach((b) => console.log(`   ${b}`)) }

  if (!APPLY) { console.log("\n(Chỉ xem — thêm --apply để ghi.)\n"); return }
  if (collisions.length) throw new Error("Dừng: có trùng khoá sản lượng, không ghi gì.")
  if (blockers.length && !FORCE) throw new Error("Dừng: có mục CHẶN (thêm --force nếu chấp nhận).")

  // ── Sao lưu ──
  const dir = path.join(process.cwd(), "..", "rubber-erp-backups")
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `merge-tm-vehicles-${new Date().toISOString().replace(/[:.]/g, "-")}.json`)
  fs.writeFileSync(file, JSON.stringify({
    factory: fac, plan: plan.map((p) => ({ target: p.target.code, keep: p.keep, merge: p.merge })),
    fkRefs, entries: entryPatches.map((p) => ({ id: p.entry.id, rows: p.entry.rows })),
    prods: prodPatches.map((p) => p.r), tankTrucks, nh3, frozen,
  }, null, 2))
  console.log(`\nĐã sao lưu: ${file}`)

  // ── Xe đích ──
  const targetId = new Map()
  for (const p of plan) {
    const payload = { code: p.target.code, name: p.target.name, vehicle_type: VEHICLE_TYPE, plate_number: UNKNOWN, is_active: true, updated_at: new Date().toISOString() }
    if (p.keep) {
      const { error } = await sb.from("dispatch_vehicles").update(payload).eq("id", p.keep.id)
      if (error) throw new Error(`Cập nhật xe ${p.target.code}: ${error.message}`)
      targetId.set(p.target.code, p.keep.id)
    } else {
      const { data, error } = await sb.from("dispatch_vehicles").insert({ ...payload, factory_id: fid }).select("id").single()
      if (error) throw new Error(`Tạo xe ${p.target.code}: ${error.message}`)
      targetId.set(p.target.code, data.id)
    }
  }
  // ── Tài xế chính "Không xác định" ──
  let driverId = unknownDriver?.id
  if (!driverId) {
    const { data, error } = await sb.from("dispatch_drivers").insert({ factory_id: fid, name: UNKNOWN, is_active: true }).select("id").single()
    if (error) throw new Error(`Tạo tài xế ${UNKNOWN}: ${error.message}`)
    driverId = data.id
  }
  const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)
  for (const [, vid] of targetId) {
    const { data: cur } = await sb.from("dispatch_vehicle_driver_assignments").select("id, driver_id").eq("vehicle_id", vid).eq("is_current", true)
    if ((cur || []).some((c) => c.driver_id === driverId)) continue
    for (const c of cur || []) {
      await sb.from("dispatch_vehicle_driver_assignments").update({ is_current: false, effective_to: today }).eq("id", c.id)
    }
    const { error } = await sb.from("dispatch_vehicle_driver_assignments")
      .insert({ factory_id: fid, vehicle_id: vid, driver_id: driverId, effective_from: today, is_current: true, note: "Gộp mã xe thu mua theo khách hàng" })
    if (error) throw new Error(`Gán tài xế: ${error.message}`)
  }
  // ── Chuyển FK (bảo trì, điểm danh) sang xe đích ──
  for (const p of plan) for (const v of p.merge) {
    const to = targetId.get(p.target.code)
    for (const [table, col, action] of fkTables) {
      if (action !== "chuyển") continue
      const { error } = await sb.from(table).update({ [col]: to }).eq(col, v.id)
      if (error) throw new Error(`${table}: ${error.message}`)
    }
  }
  // ── Phiếu Điều xe ──
  for (const p of entryPatches) {
    const { error } = await sb.from("dispatch_entries").update({ rows: p.rows, updated_at: new Date().toISOString() }).eq("id", p.entry.id)
    if (error) throw new Error(`ĐX ${p.entry.id}: ${error.message}`)
  }
  // ── Bảng đóng băng: theo (phiếu, xe cũ, chuyến cũ) ──
  for (const r of frozen) {
    const hit = chuyenMap.get(`${r.ngay}|${norm(r.so_xe)}|${Number(r.chuyen) || 1}`)
    const code = mapCode(r.so_xe).target.code
    const { error } = await sb.from("dispatch_entry_rows").update({ so_xe: code, chuyen: hit ? hit.chuyen : r.chuyen }).eq("id", r.id)
    if (error) console.log(`   (bỏ qua dispatch_entry_rows ${r.id}: ${error.message})`)
  }
  // ── Sản lượng 2 pha (tránh đụng unique khi hoán đổi chuyến) ──
  for (const p of prodPatches) {
    const { error } = await sb.from("production_records").update({ so_xe: `__tmp_${p.r.id.slice(0, 8)}` }).eq("id", p.r.id)
    if (error) throw new Error(`SL pha 1 ${p.r.id}: ${error.message}`)
  }
  for (const p of prodPatches) {
    const { error } = await sb.from("production_records").update({ so_xe: p.next.so_xe, chuyen: p.next.chuyen, doi: p.next.doi }).eq("id", p.r.id)
    if (error) throw new Error(`SL pha 2 ${p.r.id}: ${error.message}`)
  }
  // ── Hồ / NH3 ──
  for (const r of tankTrucks) {
    const hit = chuyenMap.get(`${r.ngay}|${norm(r.so_xe)}|${Number(r.chuyen) || 1}`)
    const { error } = await sb.from("latex_tank_trucks").update({ so_xe: mapCode(r.so_xe).target.code, ...(hit ? { chuyen: hit.chuyen } : {}) }).eq("id", r.id)
    if (error) throw new Error(`latex_tank_trucks: ${error.message}`)
  }
  for (const r of nh3) {
    const { error } = await sb.from("latex_nh3_returns").update({ so_xe: mapCode(r.so_xe).target.code }).eq("id", r.id)
    if (error) throw new Error(`latex_nh3_returns: ${error.message}`)
  }
  // ── Xoá xe cũ ──
  for (const p of plan) for (const v of p.merge) {
    const { error } = await sb.from("dispatch_vehicles").delete().eq("id", v.id)
    console.log(error ? `   ✖ Không xoá được ${v.code}: ${error.message}` : `   Đã xoá xe ${v.code}`)
  }
  console.log("\nXong. Chạy lại không có --apply để kiểm: phải còn 0 việc.\n")
}

main().catch((e) => { console.error(`\n✖ ${e.message}\n`); process.exit(1) })
