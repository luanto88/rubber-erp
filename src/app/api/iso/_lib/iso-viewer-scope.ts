// Phạm vi xem theo phòng ban cho Thực hiện hồ sơ ISO (sửa sau test GĐ5, 2026-12-07).
// - deptCode: mã phòng ban của người gọi (departments.code, vd NMCB) — dùng làm bộ lọc Phòng ban mặc định.
// - leaderDeptCode: = deptCode khi người gọi là lãnh đạo phòng (Giám đốc / Phó GĐ / Trưởng / Phó phòng / TGĐ / Phó TGĐ),
//   khớp ĐÚNG chức danh như SQL `kpi_is_department_leader` và `src/lib/kpi-department-leaders.ts` (file đó "use client"
//   nên không import được ở route — giữ 2 danh sách đồng bộ).
// - isBoardLeader (2026-12-15): CHỈ Ban Tổng giám đốc (TGĐ / Phó TGĐ) — GĐ / Phó GĐ nhà máy là lãnh đạo phòng ban.
//   Danh sách chức danh: src/lib/doc-access/rules.ts.

import { supabaseAdmin } from "@/app/api/account/_lib/security"
import { resolveUserDeptCode } from "@/lib/documents-dept"
import type { IsoActor } from "@/app/api/iso/_lib/iso-actor"
import { isDeptLeaderTitle, isTopBoardTitle, type DocViewer } from "@/lib/doc-access/rules"

const isLeaderTitle = (t: string | null | undefined) => isDeptLeaderTitle(t)
const isBoardTitle = (t: string | null | undefined) => isTopBoardTitle(t)

export type IsoViewerScope = {
  deptCode: string | null
  leaderDeptCode: string | null
  /** Ban TỔNG giám đốc (TGĐ / Phó TGĐ) — xem toàn nhà máy. GĐ / Phó GĐ nhà máy KHÔNG thuộc nhóm này (2026-12-15). */
  isBoardLeader: boolean
}

export async function resolveIsoViewerScope(actor: IsoActor): Promise<IsoViewerScope> {
  const [{ data: profile }, { data: staffRows }] = await Promise.all([
    supabaseAdmin.from("profiles").select("department, department_id").eq("id", actor.userId).maybeSingle(),
    supabaseAdmin
      .from("maintenance_staff")
      .select("chuc_vu, chuc_vu_chinh_quyen")
      .eq("factory_id", actor.factoryId)
      .eq("profile_id", actor.userId)
      .eq("active", true),
  ])
  const deptCode = profile
    ? await resolveUserDeptCode(supabaseAdmin, {
        department: (profile.department as string | null) ?? null,
        department_id: (profile.department_id as string | null) ?? null,
      })
    : null
  const rows = staffRows || []
  const isLeader = rows.some(
    (s) => isLeaderTitle(s.chuc_vu_chinh_quyen as string | null) || isLeaderTitle(s.chuc_vu as string | null),
  )
  const isBoardLeader = rows.some(
    (s) => isBoardTitle(s.chuc_vu_chinh_quyen as string | null) || isBoardTitle(s.chuc_vu as string | null),
  )
  return { deptCode, leaderDeptCode: isLeader ? deptCode : null, isBoardLeader }
}

/** Người xem theo quy tắc thống nhất (src/lib/doc-access/rules.ts). */
export async function resolveDocViewer(actor: IsoActor, hasViewAllPerm = false): Promise<DocViewer & IsoViewerScope> {
  const scope = await resolveIsoViewerScope(actor)
  return {
    ...scope,
    userId: actor.userId,
    isAdmin: actor.isAdmin,
    isTopBoard: scope.isBoardLeader,
    hasViewAllPerm,
  }
}
