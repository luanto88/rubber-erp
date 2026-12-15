import { NextRequest, NextResponse } from "next/server"
import { resolveIsoActor, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { isIsoGlobalDistributor } from "@/app/api/iso/distribute/_auth"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { GENERATED_RECORD_TABLE, type GeneratedRecordRow } from "@/lib/iso/generated-record-types"
import {
  canDistributeGeneratedRow,
  canSeeGeneratedRow,
  decorateGeneratedRows,
  isMissingGeneratedTable,
  resolveGeneratedAccess,
} from "./_lib"

export const dynamic = "force-dynamic"

// GET ?from=YYYY-MM-DD&to=YYYY-MM-DD&scope=all|mine&status=da_phe_duyet — Phiếu hệ thống (GĐ5).
// Phạm vi xem công khai theo nhà máy / phòng ban:
// - admin | Ban TỔNG giám đốc | iso.forms.view_all: xem toàn nhà máy (src/lib/doc-access/rules.ts).
// - Mọi người khác: xem toàn bộ phiếu công khai thuộc phòng ban mình + phiếu lập/ký/được phân phối.

const DAY = /^\d{4}-\d{2}-\d{2}$/
const PAGE = 1000
const MAX_ROWS = 5000

export async function GET(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    const sp = req.nextUrl.searchParams
    const from = sp.get("from") || ""
    const to = sp.get("to") || ""
    const scope = sp.get("scope") === "mine" ? "mine" : "all"
    const status = sp.get("status") || ""
    const [access, isGlobalDist] = await Promise.all([
      resolveGeneratedAccess(actor, scope),
      isIsoGlobalDistributor(actor),
    ])
    const seeAll = access.seeAll
    const viewer = {
      deptCode: access.deptCode,
      leaderDeptCode: access.leaderDeptCode,
      isBoardLeader: access.isBoardLeader,
      seeAll,
      isGlobalDist,
    }
    const hasRange = DAY.test(from) || DAY.test(to)

    const sb = getSupabaseAdmin()
    const rows: GeneratedRecordRow[] = []
    for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
      let q = sb
        .from(GENERATED_RECORD_TABLE)
        .select("*")
        .eq("factory_id", actor.factoryId)
        .order("ngay", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
      if (DAY.test(from)) q = q.gte("ngay", from)
      if (DAY.test(to)) q = q.lte("ngay", to)
      if (status) q = q.eq("trang_thai", status)
      if (!seeAll) {
        const conds = [`nguoi_lap_id.eq.${actor.userId}`, `nguoi_ky_ids.cs.{${actor.userId}}`]
        if (access.deptCode && /^[A-Za-z0-9_]+$/.test(access.deptCode)) conds.push(`phong_ban.eq.${access.deptCode}`)
        if (access.leaderDeptCode && access.leaderDeptCode !== access.deptCode && /^[A-Za-z0-9_]+$/.test(access.leaderDeptCode)) {
          conds.push(`phong_ban.eq.${access.leaderDeptCode}`)
        }
        if (access.distributedIds.size > 0) {
          conds.push(`id.in.(${[...access.distributedIds].join(",")})`)
        }
        q = q.or(conds.join(","))
      }
      const limit = hasRange ? PAGE : Math.min(PAGE, 500 - rows.length)
      const { data, error } = await q.range(offset, offset + limit - 1)
      if (error) {
        if (isMissingGeneratedTable(error)) return NextResponse.json({ rows: [], unavailable: true, viewer })
        throw new Error(error.message)
      }
      rows.push(...((data || []) as GeneratedRecordRow[]))
      if (!data || data.length < limit || (!hasRange && rows.length >= 500)) break
    }
    const visible = rows.filter((r) => canSeeGeneratedRow(r, actor, access))
    const decorated = await decorateGeneratedRows(visible, actor)
    const withPerms = decorated.map((r) => ({
      ...r,
      can_distribute: r.trang_thai === "da_phe_duyet" && canDistributeGeneratedRow(r, actor, access, isGlobalDist),
    }))
    return NextResponse.json({ rows: withPerms, seeAll, viewer })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Lỗi server" }, { status: isoAuthErrorStatus(err) })
  }
}
