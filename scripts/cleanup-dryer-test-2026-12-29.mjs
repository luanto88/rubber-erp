// Dọn số liệu lò sấy chạy thử ngày 29/12/2026 (đi kèm cleanup-dryer-test-2026-12-29.sql, chạy tay trong Supabase SQL Editor).
// Script này KHÔNG xoá gì.
//   node --env-file=.env.local scripts/cleanup-dryer-test-2026-12-29.mjs            liệt kê
//   … --backup    lưu mọi dòng sẽ xoá / sửa ra ../rubber-erp-backups
//   … --verify    kiểm sau khi chạy SQL
import { createClient } from "@supabase/supabase-js"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"

const FID = "0268ab41-a564-4538-acf1-6297ac372f57"
const LOTS = ["2410cs/26", "2411cs/26", "2412cs/26", "2413cs/26", "2415cs/26"]
const DAY = "2026-12-29"
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })

async function all(table, filter, order = "id") {
  const out = []
  for (let from = 0; ; from += 1000) {
    let q = filter(db.from(table).select("*"))
    for (const c of order.split(",")) q = q.order(c)
    const { data, error } = await q.range(from, from + 999)
    if (error) throw new Error(`${table}: ${error.message}`)
    out.push(...data)
    if (data.length < 1000) return out
  }
}

async function collect() {
  const d = {}
  d.dryer_sessions = await all("dryer_sessions", (q) => q.eq("factory_id", FID).gte("opened_at", "2026-12-29T00:00:00+07:00").lt("opened_at", "2026-12-30T00:00:00+07:00"))
  const ses = d.dryer_sessions.map((x) => x.id)
  const inSes = (q) => q.in("session_id", ses)
  for (const t of ["dryer_kiens", "dryer_shifts", "dryer_gates", "dryer_events"]) d[t] = await all(t, inSes)
  d.dryer_box_qc = await all("dryer_box_qc", inSes, "session_id,box")
  d.lots = await all("lots", (q) => q.eq("factory_id", FID).in("ma_lo", LOTS))
  const lotIds = d.lots.map((x) => x.id)
  d.lot_transactions = await all("lot_transactions", (q) => q.in("lot_id", lotIds))
  d.lot_prediction_lots = await all("lot_prediction_lots", (q) => q.eq("factory_id", FID).in("ma_lo", LOTS))
  d.ngans = await all("ngans", (q) => q.in("id", [...new Set(d.lot_transactions.map((x) => x.ngan_id))]))
  d.quick_measurements = await all("quick_measurements", (q) => q.eq("factory_id", FID).eq("ma_phieu", "MT-291226/001"))
  d.quick_measurement_rows = await all("quick_measurement_rows", (q) => q.in("sheet_id", d.quick_measurements.map((x) => x.id)))
  d.process_params = (await all("process_params", (q) => q.eq("factory_id", FID).gte("ngay", "2026-12-27").eq("thoi_gian_say", 1)))
  return d
}

/** Thứ không được có: nếu có thì đây không còn là số liệu chạy thử thuần */
async function blockers(d) {
  const bad = []
  const lotIds = d.lots.map((x) => x.id)
  if (d.dryer_sessions.some((s) => s.trang_thai !== "da_dong")) bad.push("lò đang chạy")
  if (lotIds.length) {
    if ((await all("qc_results", (q) => q.in("lot_id", lotIds))).length) bad.push("lô đã có kiểm nghiệm")
    if ((await all("warehouse_lot_placements", (q) => q.in("lot_id", lotIds))).length) bad.push("lô đã xếp kho")
  }
  const orders = await all("export_orders", (q) => q.eq("factory_id", FID))
  if (orders.some((o) => (o.assignments || []).some((a) => lotIds.includes(a.lot_id) || LOTS.includes(a.ma_lo)))) bad.push("lô đã có trong đơn xuất")
  if ((await all("product_confirm_drafts", (q) => q.not("dryer_session_id", "is", null))).length) bad.push("có kiện đang ở lò")
  const txs = new Set(d.dryer_kiens.map((k) => k.transaction_id).filter(Boolean))
  const odd = d.lot_transactions.filter((t) => !txs.has(t.id) || t.ngay_nhap !== DAY)
  if (odd.length) bad.push(`${odd.length} giao dịch không thuộc lần chạy thử`)
  return bad
}

const mode = process.argv[2]
if (mode === "--verify") {
  const ok = (name, pass, got) => { console.log(`${pass ? "ĐẠT " : "SAI "} ${name}${pass ? "" : ` — ${got}`}`); if (!pass) process.exitCode = 1 }
  const d = await collect()
  for (const t of ["dryer_sessions", "lots", "lot_transactions", "quick_measurements", "process_params"]) ok(`${t}: hết số liệu thử`, !d[t].length, d[t].length)
  for (const t of ["dryer_kiens", "dryer_shifts", "dryer_gates", "dryer_events"]) {
    const n = (await all(t, (q) => q.eq("factory_id", FID).lt(t === "dryer_events" ? "server_at" : t === "dryer_shifts" ? "closed_at" : t === "dryer_gates" ? "checked_at" : "sent_at", "2026-12-30T00:00:00+07:00"))).length
    ok(`${t}: hết dòng ngày 29/12`, !n, n)
  }
  ok("5 lô dự đoán về Dự kiến", d.lot_prediction_lots.length === 5 && d.lot_prediction_lots.every((p) => p.trang_thai === "Dự kiến" && !p.real_lot_id), JSON.stringify(d.lot_prediction_lots.map((p) => [p.ma_lo, p.trang_thai])))
  const file = process.argv[3]
  if (file) {
    const old = JSON.parse(readFileSync(file, "utf8"))
    const ng = await all("ngans", (q) => q.in("id", old.data.ngans.map((n) => n.id)))
    ok("2 ngăn về Chờ sản xuất", ng.every((n) => n.trang_thai === "Chờ sản xuất"), ng.map((n) => `${n.ma_ngan}: ${n.trang_thai}`).join(", "))
    ok("sản lượng 25–26/12 không đổi", (await dayTotal()) === old.banh2526, await dayTotal())
  } else console.log("(thêm đường dẫn file sao lưu để so ngăn + sản lượng 25–26/12)")
} else {
  const d = await collect()
  for (const [t, rows] of Object.entries(d)) console.log(`${t}: ${rows.length}`)
  for (const t of d.lot_transactions) console.log("  ", t.id, d.lots.find((l) => l.id === t.lot_id).ma_lo, `Ca ${t.ca}`, t.ngay_nhap, `${t.so_banh} bành`)
  console.log("Tổng bành:", d.lot_transactions.reduce((n, t) => n + Number(t.so_banh), 0))
  for (const p of d.process_params) console.log("   thông số:", p.id, p.ngay, p.thoi_gian_say, p.ghi_chu)
  const bad = await blockers(d)
  console.log(bad.length ? `KHÔNG ĐƯỢC XOÁ: ${bad.join("; ")}` : "Không có gì cản trở việc xoá.")
  if (mode === "--backup") {
    const dir = resolve("../rubber-erp-backups")
    mkdirSync(dir, { recursive: true })
    const file = `${dir}/dryer-test-2026-12-29-${new Date().toISOString().replace(/[:.]/g, "-")}.json`
    writeFileSync(file, JSON.stringify({ luc: new Date().toISOString(), banh2526: await dayTotal(), data: d }, null, 1))
    const back = JSON.parse(readFileSync(file, "utf8"))
    for (const [t, rows] of Object.entries(d)) if (back.data[t].length !== rows.length) throw new Error(`Sao lưu thiếu ${t}`)
    console.log("Đã sao lưu:", file)
  }
  if (bad.length) process.exitCode = 1
}

async function dayTotal() {
  const { data, error } = await db.from("lot_transactions").select("so_banh, lots!inner(factory_id)").eq("lots.factory_id", FID).in("ngay_nhap", ["2026-12-25", "2026-12-26"]).limit(1000)
  if (error) throw new Error(error.message)
  return data.reduce((n, t) => n + Number(t.so_banh), 0)
}
