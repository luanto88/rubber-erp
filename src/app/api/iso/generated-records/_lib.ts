// GĐ5 (2026-12-07) — lõi dùng chung của các route /api/iso/generated-records/* (service role).
// Quyền xem: admin | iso.forms.view_all | iso.view_library | người lập | người ký (như RLS 20261248) + lãnh đạo phòng ban
// thấy mọi phiếu của PHÒNG MÌNH (sửa sau test GĐ5 — chỉ ở API service role, RLS không đổi).

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { isoActorHasPermission, type IsoActor } from "@/app/api/iso/_lib/iso-actor"
import { resolveIsoViewerScope, type IsoViewerScope } from "@/app/api/iso/_lib/iso-viewer-scope"
import { resolveIsoTemplate } from "@/lib/iso/generated-records"
import {
  GENERATED_RECORD_TABLE,
  type GeneratedRecordRow,
  type GeneratedRecordView,
} from "@/lib/iso/generated-record-types"

export async function actorSeesAllGenerated(actor: IsoActor): Promise<boolean> {
  return actor.isAdmin || (await isoActorHasPermission(actor, ["iso.forms.view_all", "iso.view_library"]))
}

export type GeneratedAccess = IsoViewerScope & { seeAll: boolean }

export async function resolveGeneratedAccess(actor: IsoActor, scope: "all" | "mine" = "all"): Promise<GeneratedAccess> {
  const [seeAllPerm, viewer] = await Promise.all([actorSeesAllGenerated(actor), resolveIsoViewerScope(actor)])
  if (scope === "mine") return { seeAll: false, deptCode: viewer.deptCode, leaderDeptCode: null }
  return { seeAll: seeAllPerm, ...viewer }
}

export function canSeeGeneratedRow(row: GeneratedRecordRow, actor: IsoActor, access: GeneratedAccess): boolean {
  if (row.factory_id !== actor.factoryId) return false
  if (access.seeAll) return true
  if (access.leaderDeptCode && row.phong_ban === access.leaderDeptCode) return true
  return row.nguoi_lap_id === actor.userId || (row.nguoi_ky_ids || []).includes(actor.userId)
}

export function isMissingGeneratedTable(err: { code?: string; message?: string } | null | undefined): boolean {
  return !!err && (err.code === "42P01" || err.code === "PGRST205" || /iso_generated_records/.test(err.message || ""))
}

/** Gắn tên người lập, cờ thiếu biểu mẫu (tự gắn lại khi kho ISO đã có), cờ tới lượt ký. */
export async function decorateGeneratedRows(rows: GeneratedRecordRow[], actor: IsoActor): Promise<GeneratedRecordView[]> {
  const sb = getSupabaseAdmin()

  // Biểu mẫu thiếu ⇒ thử gắn lại theo mã (biểu mẫu có thể được ban hành sau khi phiếu đã đẩy sang).
  const missingCodes = [...new Set(rows.filter((r) => !r.iso_document_id).map((r) => r.ma_tai_lieu))]
  for (const ma of missingCodes) {
    const tpl = await resolveIsoTemplate(actor.factoryId, ma)
    if (!tpl) continue
    const ids = rows.filter((r) => !r.iso_document_id && r.ma_tai_lieu === ma).map((r) => r.id)
    if (ids.length === 0) continue
    await sb.from(GENERATED_RECORD_TABLE).update({ iso_document_id: tpl.id }).in("id", ids)
    for (const r of rows) if (ids.includes(r.id)) r.iso_document_id = tpl.id
  }

  const userIds = [...new Set(rows.map((r) => r.nguoi_lap_id).filter((v): v is string => !!v))]
  const names = new Map<string, string>()
  for (let i = 0; i < userIds.length; i += 200) {
    const { data } = await sb.from("profiles").select("id, full_name, username").in("id", userIds.slice(i, i + 200))
    for (const p of data || []) names.set(p.id as string, (p.full_name || p.username || "—") as string)
  }

  // Tới lượt ký: bước của tôi đang "cho" và mọi bước trước đã ký (mirror guard signField).
  const ycIds = [...new Set(rows.filter((r) => r.yeu_cau_ky_id && (r.trang_thai === "cho_ky" || r.trang_thai === "tra_ve")).map((r) => r.yeu_cau_ky_id as string))]
  const myTurn = new Set<string>()
  for (let i = 0; i < ycIds.length; i += 200) {
    const { data } = await sb
      .from("nguoi_ky")
      .select("yeu_cau_id, user_id, thu_tu, trang_thai")
      .in("yeu_cau_id", ycIds.slice(i, i + 200))
    const byYc = new Map<string, { user_id: string; thu_tu: number; trang_thai: string }[]>()
    for (const k of (data || []) as { yeu_cau_id: string; user_id: string; thu_tu: number; trang_thai: string }[]) {
      const arr = byYc.get(k.yeu_cau_id) || []
      arr.push(k)
      byYc.set(k.yeu_cau_id, arr)
    }
    for (const [yc, ks] of byYc) {
      const mine = ks.find((k) => k.user_id === actor.userId && k.trang_thai !== "da_ky")
      if (mine && !ks.some((k) => k.thu_tu < mine.thu_tu && k.trang_thai !== "da_ky")) myTurn.add(yc)
    }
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
