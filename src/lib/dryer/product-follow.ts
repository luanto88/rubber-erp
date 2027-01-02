// Phiếu lò đi theo Thành phẩm: sau khi ca đã chốt mà số bành ở Thành phẩm bị sửa, dòng F05 / F06 được chia lại lúc đọc (bản chụp trong
// `dryer_shifts` giữ nguyên). CHỈ máy chủ, chỉ đọc.
import type { getSupabaseAdmin } from "@/lib/supabase-admin"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { followProduct, type DryerConfig, type F05Row } from "./pacing"

type Tx = { kien_a: number | null; kien_b: number | null; kien_c: number | null; kien_d: number | null }
type KienRow = { session_id: string; shift_idx: number; lo_key: string; lo: string; kien: "A" | "B" | "C" | "D"; lot_transactions: Tx | null }

export async function followShifts<T extends { session_id: string; shift_idx: number; f05: F05Row[] }>(
  db: ReturnType<typeof getSupabaseAdmin>, fid: string, shifts: T[], cfg: DryerConfig,
): Promise<T[]> {
  if (!shifts.length) return shifts
  const rows = await fetchAllPaginated<KienRow>((from, to) =>
    db.from("dryer_kiens").select("session_id, shift_idx, lo_key, lo, kien, lot_transactions(kien_a, kien_b, kien_c, kien_d)").eq("factory_id", fid)
      .in("session_id", [...new Set(shifts.map((x) => x.session_id))]).in("shift_idx", [...new Set(shifts.map((x) => x.shift_idx))])
      .order("id").range(from, to).then((r) => ({ data: (r.data ?? []) as unknown as KienRow[], error: r.error })))
  return shifts.map((s) => {
    const real = new Map<string, number>()
    for (const k of rows) {
      if (k.session_id !== s.session_id || k.shift_idx !== s.shift_idx || !k.lot_transactions) continue
      const id = `${k.lo_key}|${k.lo}-${k.kien}`
      real.set(id, (real.get(id) ?? 0) + Number(k.lot_transactions[`kien_${k.kien.toLowerCase()}` as keyof Tx] ?? 0))
    }
    const f05 = followProduct(s.f05, real, cfg)
    return f05 === s.f05 ? s : { ...s, f05 }
  })
}
