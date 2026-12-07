import { NextRequest, NextResponse } from "next/server"
import { resolveIsoActor, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { GENERATED_RECORD_TABLE, type GeneratedRecordRow } from "@/lib/iso/generated-record-types"
import {
  canSeeGeneratedRow,
  decorateGeneratedRows,
  isMissingGeneratedTable,
  resolveGeneratedAccess,
} from "./_lib"

export const dynamic = "force-dynamic"

// GET ?from=YYYY-MM-DD&to=YYYY-MM-DD&scope=all|mine&status=da_phe_duyet — Phiếu hệ thống (GĐ5) cho danh sách Thực hiện
// hồ sơ ISO / Kho của tôi. Không có ngày ⇒ 500 phiếu mới nhất. Lọc phòng ban / mã làm ở trình duyệt (danh sách gộp với hồ sơ
// upload tay). Quyền: admin | iso.forms.view_all | iso.view_library thấy cả nhà máy; lãnh đạo phòng thấy phiếu phòng mình;
// còn lại chỉ phiếu mình lập / ký. Trả kèm `viewer` (phòng ban người gọi + phòng đang lãnh đạo) cho trang danh sách.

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
    const access = await resolveGeneratedAccess(actor, scope)
    const seeAll = access.seeAll
    const viewer = { deptCode: access.deptCode, leaderDeptCode: access.leaderDeptCode, seeAll }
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
        if (access.leaderDeptCode && /^[A-Za-z0-9_]+$/.test(access.leaderDeptCode)) conds.push(`phong_ban.eq.${access.leaderDeptCode}`)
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
    return NextResponse.json({ rows: await decorateGeneratedRows(visible, actor), seeAll, viewer })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Lỗi server" }, { status: isoAuthErrorStatus(err) })
  }
}
