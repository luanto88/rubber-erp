// Kiểm tra logic hóa chất tổ đánh đông + quy đổi NH3 cấp xe (src/lib/latex/chemicals.ts)
// và (nếu truyền --env-file=.env.local) đối chiếu dữ liệu thật trên DB (chỉ đọc): Σ dùng tại hồ = Σ xuất X-HO KDD, tồn KDD ≥ 0.
// Chạy: node --experimental-strip-types scripts/check-latex-chemicals.mjs
// Hoặc: node --env-file=.env.local --experimental-strip-types scripts/check-latex-chemicals.mjs
import {
  chemAvgKgPerTon,
  convertNh3FromStandard,
  convertNh3ToStandard,
  findChemicalShortages,
  lp152GramFromDose,
  lp152KgFromDose,
} from "../src/lib/latex/chemicals.ts"

let fail = 0
const ok = (cond, msg) => { console.log(`${cond ? "PASS" : "FAIL"} ${msg}`); if (!cond) fail++ }

// 1. Quy đổi NH3 cấp xe
ok(convertNh3ToStandard(20, 5, 10) === 10, "Xe 17A cấp 20 (5%) ⇒ quy chuẩn 10% = 10")
ok(convertNh3ToStandard(10, 10, 10) === 10, "Cấp 10 (10%) ⇒ quy chuẩn 10% = 10")
ok(convertNh3ToStandard(15, 4, 10) === 6, "Cấp 15 (4%) ⇒ quy chuẩn 10% = 6")
ok(convertNh3ToStandard(0, 5, 10) === 0, "Cấp 0 ⇒ 0")
ok(convertNh3FromStandard(2, 5, 10) === 4, "Dư 2 (10%) quy ngược nồng độ 5% ⇒ trả lại 4 (5%)")
ok(convertNh3FromStandard(1.5, 10, 10) === 1.5, "Dư 1,5 (10%) ở nồng độ 10% ⇒ trả lại 1,5")

// 2. Quy đổi LP152 / PR005 (g/tấn × QK kg → kg & g)
ok(lp152GramFromDose(100, 10_000) === 1000, "LP152 100 g/tấn × 10 tấn QK ⇒ 1.000 g")
ok(lp152KgFromDose(100, 10_000) === 1, "LP152 100 g/tấn × 10 tấn QK ⇒ 1 kg (ĐVT kho)")
ok(lp152KgFromDose(151.3, 8_500) === 1.286, "LP152 151,3 g/tấn × 8,5 tấn QK ⇒ 1,286 kg")

// 3. Bình quân kg/tấn QK
ok(chemAvgKgPerTon(60, 10_000) === 6, "60 kg / 10 tấn QK ⇒ 6 kg/tấn")
ok(chemAvgKgPerTon(0, 10_000) === null && chemAvgKgPerTon(10, 0) === null, "thiếu QK hoặc dùng 0 ⇒ null")

// 4. Kiểm tồn KDD cộng dồn nhiều dòng cùng mã
const avail = new Map([["it1", 10], ["it2", 2.5]])
const sh1 = findChemicalShortages([{ item_id: "it1", su_dung_kg: 6 }, { item_id: "it1", su_dung_kg: 4 }], avail)
ok(sh1.length === 0, "cộng dồn 6 + 4 = 10 ≤ tồn 10 ⇒ đủ tồn")
const sh2 = findChemicalShortages([{ item_id: "it1", su_dung_kg: 6 }, { item_id: "it1", su_dung_kg: 4.5 }], avail)
ok(sh2.length === 1 && sh2[0].need === 10.5 && sh2[0].available === 10, "cộng dồn 6 + 4,5 > tồn 10 ⇒ chặn thiếu tồn")

// 5. Đối chiếu chỉ đọc trên DB nếu có env Supabase
const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (url && key) {
  const { createClient } = await import("@supabase/supabase-js")
  const sb = createClient(url, key, { auth: { persistSession: false } })
  const { data: cfgs, error: cfgErr } = await sb.from("latex_chemical_config").select("factory_id,chem_warehouse_id")
  if (cfgErr) {
    console.log(`SKIP kiểm DB (chưa chạy migration 20261256?): ${cfgErr.message}`)
  } else {
    for (const c of cfgs || []) {
      if (!c.chem_warehouse_id) continue
      const { data: bals } = await sb.from("inventory_stock_balances").select("item_id,on_hand").eq("factory_id", c.factory_id).eq("warehouse_id", c.chem_warehouse_id)
      const neg = (bals || []).filter((b) => Number(b.on_hand || 0) < -0.0001)
      ok(neg.length === 0, `Kho tổ ${c.chem_warehouse_id}: không có tồn âm (${(bals || []).length} mặt hàng)`)

      const { data: chems } = await sb.from("latex_tank_chemicals").select("su_dung_kg,issue_doc_id").eq("factory_id", c.factory_id)
      const sumTank = Math.round((chems || []).reduce((s, r) => s + Number(r.su_dung_kg || 0), 0) * 1000) / 1000
      const { data: docs } = await sb.from("inventory_documents").select("id").eq("factory_id", c.factory_id).eq("source_warehouse_id", c.chem_warehouse_id).eq("status", "posted").like("document_code", "X-HO-%")
      const docIds = (docs || []).map((d) => d.id)
      let sumIssued = 0
      for (let i = 0; i < docIds.length; i += 200) {
        const { data: lines } = await sb.from("inventory_document_lines").select("quantity").in("document_id", docIds.slice(i, i + 200))
        sumIssued += (lines || []).reduce((s, l) => s + Number(l.quantity || 0), 0)
      }
      sumIssued = Math.round(sumIssued * 1000) / 1000
      ok(Math.abs(sumTank - sumIssued) < 0.01, `Σ dùng tại hồ (${sumTank} kg) = Σ xuất X-HO KDD (${sumIssued} kg)`)
    }
  }
}

console.log(fail ? `\n${fail} lỗi` : "\nTất cả PASS")
process.exit(fail ? 1 : 0)
