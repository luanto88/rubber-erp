import { NextRequest, NextResponse } from "next/server"
import { resolveIsoActor, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { loadReportApprovers } from "@/app/api/_lib/report-approvers"
import { PRODUCT_REPORT_SIGN_PERMISSION, errorStatus, requireReportSign } from "../_access"

export const dynamic = "force-dynamic"

// GET — người ký F11/F12: Người lập (nhân viên NMCB, mặc định người gửi) + Giám đốc (mặc định mac_dinh_ky).
export async function GET(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    await requireReportSign(actor)
    return NextResponse.json(await loadReportApprovers(actor, PRODUCT_REPORT_SIGN_PERMISSION, { nguoiLapScope: "nmcb_staff" }))
  } catch (err) {
    const auth = isoAuthErrorStatus(err)
    return NextResponse.json({ error: err instanceof Error ? err.message : "Lỗi server" }, { status: auth !== 500 ? auth : errorStatus(err, 500) })
  }
}
