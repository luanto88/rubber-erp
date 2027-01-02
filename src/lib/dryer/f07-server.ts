// Phiếu F07: các lô TRÒN trong ngày (cùng danh sách với F11), kèm số cân ép trực ca đã nhập ở lò. CHỈ máy chủ, chỉ đọc.
import type { getSupabaseAdmin } from "@/lib/supabase-admin"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { dayChuyenOfLot } from "@/lib/product-lot-config"
import type { GradeConfig } from "@/lib/product-grade"
import { normalizeLotStatus } from "@/app/dashboard/product/shared"
import { lotKey, stripYear } from "./pacing"
import { hangOf, type F07Lot, type PackCheck } from "./pack"

type LotRow = { id: string; ma_lo: string; num: number | null; loai_csr: string | null; loai_banh: number | null; boc: string | null; trang_thai: string | null; day_chuyen: string | null }
type TxRow = { id: string; lot_id: string; ca: string | null; quet_luc: string | null; created_at: string | null }

/** Lô ghi ở ca làm đầy lô. Ngày chưa có lô nào nhập cân ép (trước 02/01/2027) ⇒ rỗng = không có phiếu F07. */
export async function loadF07Lots(db: ReturnType<typeof getSupabaseAdmin>, fid: string, ngay: string, line: string, grade: GradeConfig | null): Promise<F07Lot[]> {
  const all = await fetchAllPaginated<LotRow>((from, to) =>
    db.from("lots").select("id, ma_lo, num, loai_csr, loai_banh, boc, trang_thai, day_chuyen").eq("factory_id", fid).eq("ngay_ht", ngay).order("num").order("id").range(from, to))
  const lots = all.filter((l) => l.ma_lo && normalizeLotStatus(l.trang_thai) !== "Dở dang" && dayChuyenOfLot(l, grade) === line)
  if (!lots.length) return []
  const ids = lots.map((l) => l.id), keys = lots.map((l) => lotKey(l.loai_csr || "", l.ma_lo))
  const chunk = <T,>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / 200) }, (_, i) => xs.slice(i * 200, i * 200 + 200))
  const [txs, gates] = await Promise.all([
    Promise.all(chunk(ids).map((c) => fetchAllPaginated<TxRow>((from, to) =>
      db.from("lot_transactions").select("id, lot_id, ca, quet_luc, created_at").in("lot_id", c).order("id").range(from, to)))),
    Promise.all(chunk(keys).map((c) => fetchAllPaginated<{ id: string; lo_key: string; ep: PackCheck }>((from, to) =>
      db.from("dryer_gates").select("id, lo_key, ep:data->ep").eq("factory_id", fid).in("lo_key", c).not("data->ep", "is", null).order("checked_at").order("id").range(from, to)
        .then((r) => ({ data: (r.data ?? []) as unknown as { id: string; lo_key: string; ep: PackCheck }[], error: r.error }))))),
  ])
  const last = new Map<string, { at: string; ca: string }>()
  for (const t of txs.flat()) {
    const at = t.quet_luc ?? t.created_at ?? ""
    const o = last.get(t.lot_id)
    if (!o || Date.parse(at) >= Date.parse(o.at)) last.set(t.lot_id, { at, ca: t.ca ?? "" })
  }
  const ep = new Map(gates.flat().map((g) => [g.lo_key, g.ep])) // lần ghi sau đè lần trước
  if (!ep.size) return []
  return lots.map((l, i) => ({
    lo: stripYear(l.ma_lo), csr: hangOf(keys[i]), loai: Number(l.loai_banh) || 35, boc: ep.get(keys[i])?.boc || l.boc || "",
    ca: last.get(l.id)?.ca ?? "", at: Date.parse(last.get(l.id)?.at ?? "") || 0, ep: ep.get(keys[i]) ?? null,
  })).sort((a, b) => a.at - b.at)
}
