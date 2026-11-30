// Duyệt sản lượng ngày (GĐ8b, migration 20261231). Đã duyệt ⇒ CSDL khoá thêm / sửa / xoá / import sản lượng ngày đó và
// khối lượng trên phiếu điều xe của ngày đó. Duyệt: output.phe_duyet | admin, cần mọi phiếu điều xe ngày đó đã duyệt,
// không tự duyệt ngày có bản ghi do mình nhập (trừ admin). Huỷ duyệt: chỉ admin, lý do bắt buộc.

import type { SupabaseClient } from "@supabase/supabase-js"
import type { ApprovalStamp } from "@/lib/pdf-approval-stamp"

export type OutputDayApprovalMap = Map<string, ApprovalStamp>

/** Ngày đã duyệt trong khoảng [from, to] (rỗng = không giới hạn). Bảng chưa có (chưa chạy migration) ⇒ Map rỗng. */
export async function loadOutputDayApprovals(
  supabase: SupabaseClient,
  factoryId: string,
  from?: string | null,
  to?: string | null,
): Promise<OutputDayApprovalMap> {
  let q = supabase
    .from("output_day_approvals")
    .select("ngay, nguoi_duyet_ten, duyet_luc")
    .eq("factory_id", factoryId)
    .eq("trang_thai", "da_duyet")
  if (from) q = q.gte("ngay", from)
  if (to) q = q.lte("ngay", to)
  const { data, error } = await q.limit(2000)
  const map: OutputDayApprovalMap = new Map()
  if (error) {
    if (/does not exist|schema cache|relation/i.test(error.message)) return map
    throw new Error(error.message)
  }
  for (const row of (data || []) as { ngay: string; nguoi_duyet_ten: string | null; duyet_luc: string }[]) {
    map.set(String(row.ngay).slice(0, 10), { ten: row.nguoi_duyet_ten || "Người duyệt", luc: row.duyet_luc })
  }
  return map
}

export async function loadOutputDayApproval(
  supabase: SupabaseClient,
  factoryId: string,
  ngay: string,
): Promise<ApprovalStamp | null> {
  const map = await loadOutputDayApprovals(supabase, factoryId, ngay, ngay)
  return map.get(ngay) ?? null
}

/** Bỏ tiền tố mã lỗi ở câu báo của CSDL. */
export function friendlyOutputLockError(message: string): string {
  return message.replace(/^OUTPUT_DAY_LOCKED:\s*/, "")
}

export async function approveOutputDay(supabase: SupabaseClient, ngay: string): Promise<void> {
  const { error } = await supabase.rpc("output_approve_day", { p_ngay: ngay })
  if (error) throw new Error(friendlyOutputLockError(error.message))
}

export async function unapproveOutputDay(supabase: SupabaseClient, ngay: string, lyDo: string): Promise<void> {
  const { error } = await supabase.rpc("output_unapprove_day", { p_ngay: ngay, p_ly_do: lyDo })
  if (error) throw new Error(friendlyOutputLockError(error.message))
}
