// Quyền xem 1 hồ sơ thực hiện ISO (lập tay) theo quy tắc thống nhất src/lib/doc-access/rules.ts (2026-12-15):
// toàn nhà máy (admin | iso.forms.view_all | Ban TGĐ) | tham gia | cùng phòng ban với biểu mẫu gốc | được phân phối.
// Service role — chỉ gọi từ route server.

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { isoActorHasPermission, type IsoActor } from "@/app/api/iso/_lib/iso-actor"
import { resolveIsoViewerScope } from "@/app/api/iso/_lib/iso-viewer-scope"
import { canViewDeptRecord } from "@/lib/doc-access/rules"
import { stepSignerUserId, type ThuTuKyStep } from "@/app/dashboard/iso/_components/iso-types"

export type FormInstanceAccessRow = {
  id: string
  factory_id: string
  template_doc_id?: string | null
  nguoi_tao?: string | null
  xem_xet_user_id?: string | null
  phe_duyet_user_id?: string | null
  thu_tu_ky_json?: ThuTuKyStep[] | null
}

export const FORM_INSTANCE_ACCESS_COLS =
  "id, factory_id, template_doc_id, nguoi_tao, xem_xet_user_id, phe_duyet_user_id, thu_tu_ky_json"

export async function canActorViewFormInstance(actor: IsoActor, inst: FormInstanceAccessRow): Promise<boolean> {
  if (inst.factory_id !== actor.factoryId) return false
  if (actor.isAdmin) return true
  const sb = getSupabaseAdmin()
  const steps = Array.isArray(inst.thu_tu_ky_json) ? inst.thu_tu_ky_json : []
  const participantIds = [
    inst.nguoi_tao,
    inst.xem_xet_user_id,
    inst.phe_duyet_user_id,
    ...steps.map((s) => (s && typeof s === "object" ? stepSignerUserId(s) : null)),
  ]
  if (participantIds.some((id) => !!id && id === actor.userId)) return true

  const [viewAll, scope, tmplRes, distRes] = await Promise.all([
    isoActorHasPermission(actor, ["iso.forms.view_all"]),
    resolveIsoViewerScope(actor),
    inst.template_doc_id
      ? sb.from("iso_documents").select("phong_ban").eq("id", inst.template_doc_id).maybeSingle()
      : Promise.resolve({ data: null }),
    sb
      .from("iso_distribution_recipients")
      .select("id")
      .eq("factory_id", actor.factoryId)
      .eq("recipient_user_id", actor.userId)
      .eq("iso_form_instance_id", inst.id)
      .limit(1),
  ])
  return canViewDeptRecord(
    {
      phong_ban: (tmplRes.data as { phong_ban?: string | null } | null)?.phong_ban ?? null,
      participantIds,
      distributed: ((distRes as { data: unknown[] | null }).data || []).length > 0,
    },
    {
      userId: actor.userId,
      isAdmin: actor.isAdmin,
      deptCode: scope.deptCode,
      isTopBoard: scope.isBoardLeader,
      hasViewAllPerm: viewAll,
    },
  )
}
