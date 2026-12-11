import { NextRequest, NextResponse } from "next/server"
import { resolveIsoActor, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { loadReportApprovers } from "@/app/api/_lib/report-approvers"
import { requireF14ManageAccess } from "@/lib/latex/f14-sign-server"

export const dynamic = "force-dynamic"

// GET — người ký F14: Người lập (nhân viên NMCB, mặc định chính mình) + Ban giám đốc (gợi ý mặc định Giám đốc).
export async function GET(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    await requireF14ManageAccess(actor)
    const approvers = await loadReportApprovers(actor, "storage.create", { nguoiLapScope: "nmcb_staff" })
    return NextResponse.json(approvers)
  } catch (err) {
    const auth = isoAuthErrorStatus(err)
    const customStatus = (err as { status?: number })?.status
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi server" },
      { status: customStatus || (auth !== 500 ? auth : 500) },
    )
  }
}
