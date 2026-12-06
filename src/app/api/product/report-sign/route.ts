import { NextRequest, NextResponse } from "next/server"
import { resolveIsoActor, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { loadProductDaySigning } from "@/lib/product-report-sign/server"
import { errorStatus, isDay, requireReportView } from "./_access"

export const dynamic = "force-dynamic"

// GET ?ngay=YYYY-MM-DD — trạng thái ký số F11 / F12 của 1 ngày (bản cứng hiện hành + yêu cầu ký). GĐ4 2026-12-06.
export async function GET(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    await requireReportView(actor)
    const ngay = req.nextUrl.searchParams.get("ngay")
    if (!isDay(ngay)) return NextResponse.json({ error: "Ngày không hợp lệ" }, { status: 400 })
    return NextResponse.json(await loadProductDaySigning(actor.factoryId, ngay))
  } catch (err) {
    const auth = isoAuthErrorStatus(err)
    return NextResponse.json({ error: err instanceof Error ? err.message : "Lỗi server" }, { status: auth !== 500 ? auth : errorStatus(err, 500) })
  }
}
