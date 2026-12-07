// GĐ5 (2026-12-07) — Nạp bản cứng ĐÃ CÓ vào sổ "phiếu hệ thống" (iso_generated_records) để hiện trong Thực hiện hồ sơ ISO.
// Chạy SAU migration 20261248. Mặc định CHỈ XEM; thêm --apply để ghi (upsert theo nguồn, chạy lại an toàn).
//   node --env-file=.env.local scripts/backfill-iso-generated-records.mjs [--factory=phuochoa_kt] [--apply]
//
// Thành phẩm: bản cứng F09/F11/F12 HIỆN HÀNH (lock_ids trùng bộ khoá ca đang hiệu lực của ngày) + F11/F12 đã ký xong của bản cũ.
//   F09 ⇒ Đã phê duyệt (người khoá ca cuối); F11/F12 ⇒ theo product_report_sign_requests (chưa gửi / đang ký / trả về / đã ký).
// Chấm công: bản cứng F01/F02 mới nhất của mỗi phiếu ngày ⇒ Đã phê duyệt (người duyệt ghi trên bản cứng).
// ⚠️ Mã tài liệu + tiêu đề phải khớp src/lib/iso/generated-record-types.ts (script không import được TS).
import { createClient } from "@supabase/supabase-js"

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || "").split("=")[1] || d
const FACTORY_CODE = arg("factory", "phuochoa_kt")
const APPLY = process.argv.includes("--apply")
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

const CODE = { F09: "NMCB-QT01-F09", F11: "NMCB-QT01-F11", F12: "NMCB-QT01-F12", F01: "NMCB-QT01-F01", F02: "NMCB-QT01-F02" }
const NAME = {
  F09: "Phiếu báo thành phẩm",
  F11: "Báo cáo lô sản xuất",
  F12: "Báo cáo sản xuất hằng ngày",
  F01: "Thống kê sản xuất Mủ tạp (TKSXMT)",
  F02: "Thống kê sản xuất Mủ nước (TKSXMN)",
}
const dayVN = (iso) => iso.split("-").reverse().join("/")
const title = (loai, ngay, dc) => `${NAME[loai]} ngày ${dayVN(ngay)}${dc && (loai === "F01" || loai === "F02") ? ` · ${dc}` : ""}`

async function fetchAll(build) {
  const out = []
  for (let off = 0; ; off += 1000) {
    const { data, error } = await build().range(off, off + 999)
    if (error) throw error
    out.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return out
}
async function inChunks(ids, fn) {
  const out = []
  for (let i = 0; i < ids.length; i += 200) out.push(...(await fn(ids.slice(i, i + 200))))
  return out
}
const sameSet = (a, b) => {
  const x = [...(a || [])].sort(), y = [...(b || [])].sort()
  return x.length === y.length && x.every((v, i) => v === y[i])
}

const { data: fac, error: fErr } = await sb.from("factories").select("id, name").eq("code", FACTORY_CODE).single()
if (fErr) throw fErr
console.log(`Nhà máy ${fac.name} — ${APPLY ? "GHI THẬT" : "chỉ xem (thêm --apply để ghi)"}\n`)

const { error: tErr } = await sb.from("iso_generated_records").select("id", { head: true, count: "exact" }).limit(1)
if (tErr) throw new Error(`Chưa có bảng iso_generated_records (chạy migration 20261248 trước): ${tErr.message}`)

// Biểu mẫu ISO đang hiệu lực theo mã.
const docs = await fetchAll(() =>
  sb.from("iso_documents").select("id, ma_tai_lieu, ma_tai_lieu_moi").eq("factory_id", fac.id).eq("trang_thai", "co_hieu_luc").order("id"),
)
const tplOf = (ma) => docs.find((d) => d.ma_tai_lieu === ma || d.ma_tai_lieu_moi === ma)?.id ?? null

const profiles = new Map()
async function nameOf(id) {
  if (!id) return null
  if (!profiles.has(id)) {
    const { data } = await sb.from("profiles").select("full_name, username").eq("id", id).maybeSingle()
    profiles.set(id, data?.full_name || data?.username || null)
  }
  return profiles.get(id)
}

const records = []

// ── Thành phẩm ──
const snaps = await fetchAll(() =>
  sb.from("product_shift_report_snapshots")
    .select("id, ngay_sx, loai, lock_ids, storage_path, file_name, sha256, verify_token, created_by, created_at")
    .eq("factory_id", fac.id).in("loai", ["F09", "F11", "F12"]).order("created_at", { ascending: true }).order("id"),
)
const days = [...new Set(snaps.map((s) => s.ngay_sx))]
const locks = await inChunks(days, (chunk) =>
  fetchAll(() => sb.from("product_shift_locks").select("id, ngay_sx, locked_by, locked_at").eq("factory_id", fac.id).eq("is_active", true).in("ngay_sx", chunk).order("id")),
)
const locksByDay = new Map()
for (const l of locks) locksByDay.set(l.ngay_sx, [...(locksByDay.get(l.ngay_sx) || []), l])
let signReqs = []
{
  const { data, error } = await sb.from("product_report_sign_requests").select("snapshot_id, yeu_cau_ky_id, trang_thai, nguoi_lap_id, giam_doc_id, gui_ky_luc").eq("factory_id", fac.id)
  if (!error) signReqs = data || []
}
// Bản hiện hành = mới nhất mỗi (ngày, loại) có lock_ids trùng bộ khoá đang hiệu lực.
const currentKey = new Map()
for (const s of snaps) {
  const active = (locksByDay.get(s.ngay_sx) || []).map((l) => l.id)
  if (active.length && sameSet(s.lock_ids, active)) currentKey.set(`${s.ngay_sx}|${s.loai}`, s.id)
}
for (const s of snaps) {
  const isCurrent = currentKey.get(`${s.ngay_sx}|${s.loai}`) === s.id
  const req = signReqs.filter((r) => r.snapshot_id === s.id && r.trang_thai !== "huy").sort((a, b) => (b.gui_ky_luc || "").localeCompare(a.gui_ky_luc || ""))[0]
  if (!isCurrent && !(req && req.trang_thai === "da_ky")) continue
  let trang_thai = "da_phe_duyet", ten = null, luc = null, yc = null, kyIds = s.created_by ? [s.created_by] : []
  if (s.loai === "F09") {
    const last = [...(locksByDay.get(s.ngay_sx) || [])].sort((a, b) => (b.locked_at || "").localeCompare(a.locked_at || ""))[0]
    ten = await nameOf(last?.locked_by)
    luc = last?.locked_at || null
  } else if (!req) {
    trang_thai = "chua_gui_ky"
  } else {
    yc = req.yeu_cau_ky_id
    kyIds = [...new Set([s.created_by, req.nguoi_lap_id, req.giam_doc_id].filter(Boolean))]
    trang_thai = req.trang_thai === "da_ky" ? "da_phe_duyet" : req.trang_thai === "tra_ve" ? "tra_ve" : "cho_ky"
    if (trang_thai === "da_phe_duyet") {
      const { data: kys } = await sb.from("nguoi_ky").select("user_id, ky_luc, thu_tu").eq("yeu_cau_id", yc).order("thu_tu", { ascending: false }).limit(1)
      ten = await nameOf(kys?.[0]?.user_id)
      luc = kys?.[0]?.ky_luc || null
    }
  }
  records.push({
    factory_id: fac.id, ma_tai_lieu: CODE[s.loai], iso_document_id: tplOf(CODE[s.loai]), phong_ban: "NMCB",
    tieu_de: title(s.loai, s.ngay_sx), modun: "product", loai: s.loai, ngay: s.ngay_sx, day_chuyen: null,
    nguon_table: "product_shift_report_snapshots", nguon_id: s.id, storage_bucket: "product-shift-reports",
    storage_path: s.storage_path, file_name: s.file_name, sha256: s.sha256, verify_token: s.verify_token || null,
    yeu_cau_ky_id: yc, trang_thai, nguoi_lap_id: s.created_by, nguoi_ky_ids: kyIds,
    nguoi_phe_duyet_ten: ten, phe_duyet_luc: luc,
  })
}

// ── Chấm công F01 / F02 ──
const att = await fetchAll(() =>
  sb.from("attendance_sheet_snapshots")
    .select("id, sheet_id, storage_path, file_name, sha256, verify_token, duyet_ten, duyet_luc, created_by, created_at")
    .eq("factory_id", fac.id).order("created_at", { ascending: false }).order("id"),
)
const latestBySheet = new Map()
for (const a of att) if (!latestBySheet.has(a.sheet_id)) latestBySheet.set(a.sheet_id, a)
const sheets = await inChunks([...latestBySheet.keys()], (chunk) =>
  fetchAll(() => sb.from("attendance_daily_sheets").select("id, ngay, day_chuyen").in("id", chunk).order("id")),
)
for (const sh of sheets) {
  const a = latestBySheet.get(sh.id)
  const loai = sh.day_chuyen === "Mủ nước" ? "F02" : "F01"
  records.push({
    factory_id: fac.id, ma_tai_lieu: CODE[loai], iso_document_id: tplOf(CODE[loai]), phong_ban: "NMCB",
    tieu_de: title(loai, sh.ngay, sh.day_chuyen), modun: "attendance", loai, ngay: sh.ngay, day_chuyen: sh.day_chuyen || null,
    nguon_table: "attendance_sheet_snapshots", nguon_id: a.id, storage_bucket: "attendance-sheet-reports",
    storage_path: a.storage_path, file_name: a.file_name, sha256: a.sha256, verify_token: a.verify_token || null,
    yeu_cau_ky_id: null, trang_thai: "da_phe_duyet", nguoi_lap_id: a.created_by, nguoi_ky_ids: a.created_by ? [a.created_by] : [],
    nguoi_phe_duyet_ten: a.duyet_ten, phe_duyet_luc: a.duyet_luc,
  })
}

const byLoai = {}
for (const r of records) byLoai[`${r.loai} · ${r.trang_thai}`] = (byLoai[`${r.loai} · ${r.trang_thai}`] || 0) + 1
console.log("Sẽ nạp:", records.length, "phiếu")
console.table(byLoai)
const noTpl = [...new Set(records.filter((r) => !r.iso_document_id).map((r) => r.ma_tai_lieu))]
if (noTpl.length) console.log("⚠ Chưa có biểu mẫu hiệu lực trong kho ISO:", noTpl.join(", "))

if (APPLY) {
  for (let i = 0; i < records.length; i += 200) {
    const { error } = await sb.from("iso_generated_records").upsert(records.slice(i, i + 200), { onConflict: "nguon_table,nguon_id" })
    if (error) throw error
  }
  const { count } = await sb.from("iso_generated_records").select("id", { head: true, count: "exact" }).eq("factory_id", fac.id)
  console.log(`Đã ghi. Sổ hiện có ${count} phiếu của nhà máy.`)
}
