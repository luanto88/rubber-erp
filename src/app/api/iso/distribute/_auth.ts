import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { isoActorHasPermission, type IsoActor } from "@/app/api/iso/_lib/iso-actor"
import { resolveIsoViewerScope } from "@/app/api/iso/_lib/iso-viewer-scope"
import { stepSignerUserId, type ThuTuKyStep } from "@/app/dashboard/iso/_components/iso-types"
import type { IsoDistItemType } from "@/lib/iso-distribution"

export async function isIsoGlobalDistributor(actor: IsoActor): Promise<boolean> {
  if (actor.isAdmin) return true
  return isoActorHasPermission(actor, ["iso.distribute"])
}

/**
 * Kiểm tra người dùng có phải là người phê duyệt của hồ sơ thực hiện (so_buoc_tong > 0 lấy bước cuối
 * của thu_tu_ky_json; legacy lấy phe_duyet_user_id).
 */
export function isIsoFormApprover(
  form: {
    phe_duyet_user_id?: string | null
    so_buoc_tong?: number | null
    thu_tu_ky_json?: ThuTuKyStep[] | null
  },
  userId: string,
): boolean {
  if (form.phe_duyet_user_id === userId) return true
  if ((form.so_buoc_tong ?? 0) > 0 && Array.isArray(form.thu_tu_ky_json) && form.thu_tu_ky_json.length > 0) {
    const lastStep = form.thu_tu_ky_json[form.thu_tu_ky_json.length - 1]
    if (lastStep && stepSignerUserId(lastStep) === userId) return true
  }
  return false
}

/**
 * Kiểm tra actor có quyền phân phối / quản trị phân phối cho danh sách mục cụ thể không:
 * - Admin hoặc có `iso.distribute`: luôn được (toàn nhà máy).
 * - Người phê duyệt của chính tài liệu / hồ sơ đó: được phép thao tác trên đúng mục mình phê duyệt.
 * - Với phiếu hệ thống (`system`): lãnh đạo phòng của phiếu đó, người lập hoặc người tham gia ký phiếu.
 */
export async function canActorManageIsoItems(
  actor: IsoActor,
  itemType: IsoDistItemType,
  itemIds: string[],
): Promise<{ allowed: boolean; isGlobalDistributor: boolean }> {
  const isGlobal = await isIsoGlobalDistributor(actor)
  if (isGlobal) return { allowed: true, isGlobalDistributor: true }
  if (itemIds.length === 0) return { allowed: false, isGlobalDistributor: false }

  const sb = getSupabaseAdmin()

  if (itemType === "document") {
    const { data } = await sb
      .from("iso_documents")
      .select("id, phe_duyet_user_id")
      .eq("factory_id", actor.factoryId)
      .in("id", itemIds)
    const rows = (data || []) as Array<{ id: string; phe_duyet_user_id: string | null }>
    const allowed = rows.length === itemIds.length && rows.every((r) => r.phe_duyet_user_id === actor.userId)
    return { allowed, isGlobalDistributor: false }
  }

  if (itemType === "form") {
    const { data } = await sb
      .from("iso_form_instances")
      .select("id, phe_duyet_user_id, so_buoc_tong, thu_tu_ky_json")
      .eq("factory_id", actor.factoryId)
      .in("id", itemIds)
    const rows = (data || []) as Array<{
      id: string
      phe_duyet_user_id: string | null
      so_buoc_tong: number | null
      thu_tu_ky_json: ThuTuKyStep[] | null
    }>
    const allowed = rows.length === itemIds.length && rows.every((r) => isIsoFormApprover(r, actor.userId))
    return { allowed, isGlobalDistributor: false }
  }

  // system (iso_generated_records): lãnh đạo phòng (hoặc Ban GĐ) / người lập / người ký phiếu
  const [scope, recRes] = await Promise.all([
    resolveIsoViewerScope(actor),
    sb
      .from("iso_generated_records")
      .select("id, phong_ban, nguoi_lap_id, nguoi_ky_ids")
      .eq("factory_id", actor.factoryId)
      .in("id", itemIds),
  ])
  const rows = (recRes.data || []) as Array<{
    id: string
    phong_ban: string | null
    nguoi_lap_id: string | null
    nguoi_ky_ids: string[] | null
  }>
  const allowed =
    rows.length === itemIds.length &&
    rows.every(
      (r) =>
        scope.isBoardLeader ||
        (!!scope.leaderDeptCode && r.phong_ban === scope.leaderDeptCode) ||
        r.nguoi_lap_id === actor.userId ||
        (Array.isArray(r.nguoi_ky_ids) && r.nguoi_ky_ids.includes(actor.userId)),
    )
  return { allowed, isGlobalDistributor: false }
}
