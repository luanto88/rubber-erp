// GĐ5 (2026-12-07) — lõi dùng chung của các route /api/iso/generated-records/* (service role).
// Cập nhật 2026-12-15 (quy tắc thống nhất src/lib/doc-access/rules.ts):
// - Admin | Ban TỔNG giám đốc (TGĐ / Phó TGĐ) | iso.forms.view_all: xem toàn nhà máy.
//   `iso.view_library` ("xem kho tài liệu ISO") KHÔNG còn mở phiếu hệ thống của phòng khác.
// - Mọi người khác (kể cả GĐ / Phó GĐ nhà máy, Trưởng / Phó phòng): phiếu của phòng ban mình + phiếu mình lập / ký /
//   được phân phối.

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { isoActorHasPermission, type IsoActor } from "@/app/api/iso/_lib/iso-actor"
import { resolveIsoViewerScope, type IsoViewerScope } from "@/app/api/iso/_lib/iso-viewer-scope"
import { resolveIsoTemplate } from "@/lib/iso/generated-records"
import { canViewDeptRecord } from "@/lib/doc-access/rules"
import {
  GENERATED_RECORD_TABLE,
  type GeneratedRecordRow,
  type GeneratedRecordView,
} from "@/lib/iso/generated-record-types"

export async function actorSeesAllGenerated(actor: IsoActor): Promise<boolean> {
  return actor.isAdmin || (await isoActorHasPermission(actor, ["iso.forms.view_all"]))
}

export type GeneratedAccess = IsoViewerScope & {
  seeAll: boolean
  distributedIds: Set<string>
}

export async function resolveGeneratedAccess(actor: IsoActor, scope: "all" | "mine" = "all"): Promise<GeneratedAccess> {
  const sb = getSupabaseAdmin()
  const [seeAllPerm, viewer, distRes] = await Promise.all([
    actorSeesAllGenerated(actor),
    resolveIsoViewerScope(actor),
    sb
      .from("iso_distribution_recipients")
      .select("iso_generated_record_id")
      .eq("factory_id", actor.factoryId)
      .eq("recipient_user_id", actor.userId)
      .not("iso_generated_record_id", "is", null),
  ])
  const distributedIds = new Set<string>(
    ((distRes.error ? [] : distRes.data || []) as Array<{ iso_generated_record_id: string | null }>)
      .map((r) => r.iso_generated_record_id)
      .filter((v): v is string => !!v),
  )
  if (scope === "mine") {
    return { seeAll: false, deptCode: viewer.deptCode, leaderDeptCode: null, isBoardLeader: false, distributedIds }
  }
  return { seeAll: seeAllPerm || viewer.isBoardLeader, ...viewer, distributedIds }
}

export function canSeeGeneratedRow(row: GeneratedRecordRow, actor: IsoActor, access: GeneratedAccess): boolean {
  if (row.factory_id !== actor.factoryId) return false
  return canViewDeptRecord(
    {
      phong_ban: row.phong_ban,
      participantIds: [row.nguoi_lap_id, ...(row.nguoi_ky_ids || [])],
      distributed: access.distributedIds.has(row.id),
    },
    {
      userId: actor.userId,
      isAdmin: actor.isAdmin,
      deptCode: access.deptCode,
      isTopBoard: access.isBoardLeader,
      hasViewAllPerm: access.seeAll,
    },
  )
}

/**
 * Quyền chia sẻ / phân phối 1 phiếu hệ thống đã phê duyệt:
 * Admin, user có `iso.distribute`, Ban GĐ, Trưởng/Phó phòng của phiếu đó, hoặc người lập/ký phiếu.
 */
export function canDistributeGeneratedRow(
  row: GeneratedRecordRow,
  actor: IsoActor,
  access: GeneratedAccess,
  isGlobalDistributor: boolean,
): boolean {
  if (actor.isAdmin || isGlobalDistributor || access.isBoardLeader) return true
  if (access.leaderDeptCode && row.phong_ban === access.leaderDeptCode) return true
  return row.nguoi_lap_id === actor.userId || (row.nguoi_ky_ids || []).includes(actor.userId)
}

export function isMissingGeneratedTable(err: { code?: string; message?: string } | null | undefined): boolean {
  return !!err && (err.code === "42P01" || err.code === "PGRST205" || /iso_generated_records/.test(err.message || ""))
}

/** Gắn tên người lập, cờ thiếu biểu mẫu (chạy song song tối ưu tốc độ), cờ tới lượt ký. */
export async function decorateGeneratedRows(rows: GeneratedRecordRow[], actor: IsoActor): Promise<GeneratedRecordView[]> {
  if (rows.length === 0) return []
  const sb = getSupabaseAdmin()

  const missingCodes = [...new Set(rows.filter((r) => !r.iso_document_id).map((r) => r.ma_tai_lieu))]
  const userIds = [...new Set(rows.map((r) => r.nguoi_lap_id).filter((v): v is string => !!v))]
  const ycIds = [
    ...new Set(
      rows
        .filter((r) => r.yeu_cau_ky_id && (r.trang_thai === "cho_ky" || r.trang_thai === "tra_ve"))
        .map((r) => r.yeu_cau_ky_id as string),
    ),
  ]

  // Chạy song song 3 nhóm tra cứu (trước đây tuần tự gây trễ ~3 giây)
  const [resolvedTemplates, profileChunks, kyChunks] = await Promise.all([
    Promise.all(missingCodes.map(async (ma) => ({ ma, tpl: await resolveIsoTemplate(actor.factoryId, ma) }))),
    Promise.all(
      Array.from({ length: Math.ceil(userIds.length / 200) }, (_, idx) =>
        sb
          .from("profiles")
          .select("id, full_name, username")
          .in("id", userIds.slice(idx * 200, (idx + 1) * 200)),
      ),
    ),
    Promise.all(
      Array.from({ length: Math.ceil(ycIds.length / 200) }, (_, idx) =>
        sb
          .from("nguoi_ky")
          .select("yeu_cau_id, user_id, thu_tu, trang_thai")
          .in("yeu_cau_id", ycIds.slice(idx * 200, (idx + 1) * 200)),
      ),
    ),
  ])

  // Gắn lại iso_document_id cho biểu mẫu vừa mới ban hành (chạy song song)
  await Promise.all(
    resolvedTemplates
      .filter((x): x is { ma: string; tpl: NonNullable<typeof x.tpl> } => !!x.tpl)
      .map(async ({ ma, tpl }) => {
        const ids = rows.filter((r) => !r.iso_document_id && r.ma_tai_lieu === ma).map((r) => r.id)
        if (ids.length === 0) return
        await sb.from(GENERATED_RECORD_TABLE).update({ iso_document_id: tpl.id }).in("id", ids)
        for (const r of rows) if (ids.includes(r.id)) r.iso_document_id = tpl.id
      }),
  )

  const names = new Map<string, string>()
  for (const res of profileChunks) {
    for (const p of res.data || []) names.set(p.id as string, (p.full_name || p.username || "—") as string)
  }

  const byYc = new Map<string, { user_id: string; thu_tu: number; trang_thai: string }[]>()
  for (const res of kyChunks) {
    for (const k of (res.data || []) as { yeu_cau_id: string; user_id: string; thu_tu: number; trang_thai: string }[]) {
      const arr = byYc.get(k.yeu_cau_id) || []
      arr.push(k)
      byYc.set(k.yeu_cau_id, arr)
    }
  }
  const myTurn = new Set<string>()
  for (const [yc, ks] of byYc) {
    const mine = ks.find((k) => k.user_id === actor.userId && k.trang_thai !== "da_ky")
    if (mine && !ks.some((k) => k.thu_tu < mine.thu_tu && k.trang_thai !== "da_ky")) myTurn.add(yc)
  }

  return rows.map((r) => ({
    ...r,
    nguoi_ky_ids: r.nguoi_ky_ids || [],
    nguoi_lap_ten: r.nguoi_lap_id ? names.get(r.nguoi_lap_id) || null : null,
    mau_thieu: !r.iso_document_id,
    toi_luot_ky: !!r.yeu_cau_ky_id && myTurn.has(r.yeu_cau_ky_id),
  }))
}

export async function loadGeneratedRow(id: string): Promise<GeneratedRecordRow | null> {
  const { data, error } = await getSupabaseAdmin().from(GENERATED_RECORD_TABLE).select("*").eq("id", id).maybeSingle()
  if (error) {
    if (isMissingGeneratedTable(error)) return null
    throw new Error(error.message)
  }
  return (data as GeneratedRecordRow | null) ?? null
}
