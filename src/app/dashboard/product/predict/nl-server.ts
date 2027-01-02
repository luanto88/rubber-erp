// Lô ngoại lệ (NL): đọc các lô đã dự kiến + tạo đợt dự kiến. KHÔNG phải server action — nơi gọi tự xác thực.

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { loadPackagingConfigServer } from "@/lib/product-packaging-server"
import { resolveBocOptions } from "@/lib/product-packaging"
import { buildMaLo } from "@/lib/product-lot-config"
import { NGOAI_LE_CSR } from "@/lib/product-grade"
import { NL_BANH, NL_MAX, nlLineOf, nlSuffix, type NlKien, type NlLine, type NlLot } from "@/lib/ngoai-le"

/** Mọi lô ngoại lệ còn hiệu lực của dây chuyền, kèm số bành đã có từng kiện (đã gửi + nháp, mọi người) */
export async function loadNlLots(factoryId: string, line: NlLine): Promise<NlLot[]> {
  const db = getSupabaseAdmin()
  type Pred = { id: string; ma_lo: string; num: number; year: string; suffix: string; boc: string | null; tham: string | null }
  type Real = { id: string; ma_lo: string; num: number; year: string; suffix: string | null; boc: string | null; tham: string | null; kien_a: number; kien_b: number; kien_c: number; kien_d: number }
  const [preds, reals, drafts] = await Promise.all([
    fetchAllPaginated<Pred>((a, b) => db.from("lot_prediction_lots").select("id, ma_lo, num, year, suffix, boc, tham")
      .eq("factory_id", factoryId).eq("loai_csr", NGOAI_LE_CSR).neq("trang_thai", "Hủy").order("id").range(a, b)),
    fetchAllPaginated<Real>((a, b) => db.from("lots").select("id, ma_lo, num, year, suffix, boc, tham, kien_a, kien_b, kien_c, kien_d")
      .eq("factory_id", factoryId).eq("loai_csr", NGOAI_LE_CSR).order("id").range(a, b)),
    fetchAllPaginated<{ id: string; ma_lo: string; kien: NlKien; so_banh: number }>((a, b) => db.from("product_confirm_drafts").select("id, ma_lo, kien, so_banh")
      .eq("factory_id", factoryId).eq("loai_csr", NGOAI_LE_CSR).order("id").range(a, b)),
  ])
  const out = new Map<string, NlLot>()
  for (const x of [...preds, ...reals]) {
    const key = x.ma_lo.toLowerCase()
    if (nlLineOf(x.ma_lo) !== line) continue
    const cur = out.get(key)
    out.set(key, {
      maLo: cur?.maLo ?? x.ma_lo, num: x.num, year: x.year, suffix: x.suffix ?? "", boc: x.boc || cur?.boc || "", tham: x.tham || cur?.tham || "",
      so: "kien_a" in x ? { A: Number(x.kien_a || 0), B: Number(x.kien_b || 0), C: Number(x.kien_c || 0), D: Number(x.kien_d || 0) } : { A: 0, B: 0, C: 0, D: 0 },
    })
  }
  for (const d of drafts) {
    const x = out.get(d.ma_lo.toLowerCase())
    if (x) x.so[d.kien] += Number(d.so_banh || 0)
  }
  return [...out.values()].sort((a, b) => a.year.localeCompare(b.year) || a.num - b.num || a.suffix.localeCompare(b.suffix))
}

export type NlBatchInput = { line: NlLine; /** Hậu tố nguồn, chưa kèm NLT / NLN */ suffix: string; year: string; start: number; count: number; boc: string; tham: string }
export const NL_BATCH_MAX = 20

/** Không gắn ngăn: bành ngoại lệ lấy ngăn của thùng lúc ghi ở lò. */
export async function createNlBatch(factoryId: string, userId: string, p: NlBatchInput): Promise<string> {
  const db = getSupabaseAdmin()
  const line = (["Mủ tạp", "Mủ nước"] as const).find((x) => x === p.line)
  const nums = Number.isInteger(p.start) && p.start > 0 && Number.isInteger(p.count) && p.count > 0 && p.count <= NL_BATCH_MAX
  if (!line || !nums || !/^\d{2}$/.test(p.year)) throw new Error("Số lô, số lượng hoặc năm không hợp lệ.")
  const base = p.suffix.trim()
  const [{ data: sfx, error: sfxErr }, packaging] = await Promise.all([
    db.from("suffixes").select("code").eq("factory_id", factoryId),
    loadPackagingConfigServer(factoryId),
  ])
  if (sfxErr) throw new Error(sfxErr.message)
  if (base && !(sfx ?? []).some((x) => x.code === base)) throw new Error("Hậu tố không có trong danh mục.")
  if (!resolveBocOptions(packaging, line, NGOAI_LE_CSR).includes(p.boc)) throw new Error("Lô ngoại lệ dùng bọc không nhãn.")
  const suffix = nlSuffix(base, line)
  const maLos = Array.from({ length: p.count }, (_, i) => buildMaLo(p.start + i, suffix, p.year))
  const has = new Set((await loadNlLots(factoryId, line)).map((x) => x.maLo.toLowerCase()))
  const dup = maLos.find((x) => has.has(x.toLowerCase()))
  if (dup) throw new Error(`Lô ${dup} đã có, chọn số khác.`)

  const common = { factory_id: factoryId, loai_csr: NGOAI_LE_CSR, loai_banh: NL_BANH, boc: p.boc, tham: p.tham, suffix, year: p.year, created_by: userId }
  const { data: batch, error } = await db.from("lot_prediction_batches")
    .insert({ ...common, ngan_id: null, day_chuyen: line, requested_lot_count: p.count, suggested_lot_count: p.count }).select("id").single()
  if (error) throw new Error(/ngan_id/.test(error.message) ? "Chưa chạy migration 20261298_ngoai_le.sql." : error.message)
  const id = batch.id as string
  const { error: lotErr } = await db.from("lot_prediction_lots").insert(maLos.map((ma_lo, i) => ({
    ...common, ma_lo, num: p.start + i, kien_weight_kg: NL_BANH * NL_MAX, max_per_kien: NL_MAX, origin_batch_id: id, last_batch_id: id,
    kien_a_batch_id: id, kien_b_batch_id: id, kien_c_batch_id: id, kien_d_batch_id: id,
  })))
  if (lotErr) {
    await db.from("lot_prediction_batches").delete().eq("id", id)
    throw new Error(lotErr.code === "23505" ? "Số lô vừa có người khác dùng, tải lại để lấy số mới." : lotErr.message)
  }
  return id
}
