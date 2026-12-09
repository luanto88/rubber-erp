// CHỈ ĐỌC — liệt kê bản ghi Sản lượng có DRC (%) ngoài (0, 100] (vd "34,5" từng bị đọc thành 345 khi nhập file).
// node --env-file=.env.local scripts/check-mn-drc.mjs [--factory=phuochoa_kt]
// Không tự sửa dữ liệu — mở /dashboard/output, sửa tay từng dòng (hoặc nhập lại file sau bản sửa nhập file).
import { createClient } from "@supabase/supabase-js"

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || "").split("=")[1] || d
const factoryCode = arg("factory", "phuochoa_kt")
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const { data: fac, error: fErr } = await sb.from("factories").select("id").eq("code", factoryCode).single()
if (fErr || !fac) throw new Error("Không thấy nhà máy " + factoryCode)

const COLS = ["mn", "ct", "dct", "dkt", "dt"]
const rows = []
for (let from = 0; ; from += 1000) {
  const { data, error } = await sb.from("production_records")
    .select("id,ngay,doi,so_xe,chuyen," + COLS.flatMap((c) => [`${c}_tuoi`, `${c}_drc`, `${c}_kho`]).join(","))
    .eq("factory_id", fac.id).order("ngay").order("id").range(from, from + 999)
  if (error) throw error
  rows.push(...(data || []))
  if (!data || data.length < 1000) break
}
const bad = []
for (const r of rows) {
  for (const c of COLS) {
    const d = Number(r[`${c}_drc`] || 0)
    if (d < 0 || d > 100) bad.push({ ngay: r.ngay, doi: r.doi, xe: r.so_xe, chuyen: r.chuyen, loai: c, tuoi: r[`${c}_tuoi`], drc: d, kho: r[`${c}_kho`] })
  }
}
console.log(`Đã quét ${rows.length} bản ghi — ${bad.length} ô DRC ngoài (0, 100]:`)
for (const b of bad) {
  const goiY = b.tuoi > 0 && b.kho > 0 ? (b.kho / b.tuoi * 100).toFixed(2) : (b.drc / 10).toFixed(2)
  console.log(`  ${b.ngay} · đội ${b.doi} · xe ${b.xe} c${b.chuyen} · ${b.loai}: tươi ${b.tuoi}, DRC ${b.drc} ⇒ gợi ý ${goiY}`)
}
