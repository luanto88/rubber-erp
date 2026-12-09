// Thông số kỹ thuật mới nhất (Kiểm soát quá trình) theo dây chuyền + Loại CSR.
// 2 tầng như resolveCheDoSuggestion: đúng CSR → mới nhất của dây chuyền. Dùng cho Hồ Mủ nước (chế độ sấy + công suất).
import type { SupabaseClient } from "@supabase/supabase-js"

export type LatestProcessParam = {
  id: string
  ngay: string
  loai_csr: string | null
  nhiet_do_dau_1: number | null
  nhiet_do_dau_2: number | null
  thoi_gian_say: number | null
  cong_suat_tan_gio: number | null
  /** true khi lấy đúng CSR yêu cầu */
  exactCsr: boolean
}

/** Bỏ tiền tố CSR/SVR: "CSRCV60" → "CV60" (process_params lưu loai_csr không tiền tố). */
export function bareCsr(csr: string | null | undefined): string {
  return String(csr || "").trim().toUpperCase().replace(/^(CSR|SVR)\s*/, "")
}

type Row = Omit<LatestProcessParam, "exactCsr">

export async function loadLatestProcessParam(
  supabase: SupabaseClient,
  factoryId: string,
  dayChuyen: string,
  csr: string | null | undefined,
): Promise<LatestProcessParam | null> {
  const bare = bareCsr(csr)
  // "*" để chạy cả khi chưa có cột công suất (migration 20261250)
  const base = () =>
    supabase
      .from("process_params")
      .select("*")
      .eq("factory_id", factoryId)
      .eq("day_chuyen", dayChuyen)
      .order("ngay", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(1)
  const [exact, any] = await Promise.all([
    bare ? base().eq("loai_csr", bare) : Promise.resolve({ data: null, error: null }),
    base(),
  ])
  if (exact.error) throw exact.error
  if (any.error) throw any.error
  const pick = (r: Record<string, unknown> | undefined): Row | null =>
    r
      ? {
          id: String(r.id),
          ngay: String(r.ngay),
          loai_csr: (r.loai_csr as string | null) ?? null,
          nhiet_do_dau_1: r.nhiet_do_dau_1 != null ? Number(r.nhiet_do_dau_1) : null,
          nhiet_do_dau_2: r.nhiet_do_dau_2 != null ? Number(r.nhiet_do_dau_2) : null,
          thoi_gian_say: r.thoi_gian_say != null ? Number(r.thoi_gian_say) : null,
          cong_suat_tan_gio: r.cong_suat_tan_gio != null ? Number(r.cong_suat_tan_gio) : null,
        }
      : null
  const e = pick((exact.data as Record<string, unknown>[] | null)?.[0])
  if (e) return { ...e, exactCsr: true }
  const a = pick((any.data as Record<string, unknown>[] | null)?.[0])
  return a ? { ...a, exactCsr: false } : null
}
