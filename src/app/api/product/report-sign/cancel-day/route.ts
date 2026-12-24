import { NextRequest, NextResponse } from "next/server"
import { resolveIsoActor, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { cancelProductReportSigningForDay } from "@/lib/product-report-sign/server"
import { isDay } from "../_access"
import { expireProductDayRecords } from "@/lib/iso/generated-records"

export const dynamic = "force-dynamic"

// POST {ngay, ca, lyDo} — gọi sau khi admin HỦY PHÊ DUYỆT ca (bản cứng hết hiệu lực): huỷ yêu cầu ký F11/F12 đang chạy
// của ngày đó. Chỉ admin (hủy phê duyệt ca vốn chỉ admin).
export async function POST(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    if (!actor.isAdmin) return NextResponse.json({ error: "Chỉ admin." }, { status: 403 })
    const body = (await req.json()) as { ngay?: string; ca?: string; lyDo?: string }
    if (!isDay(body.ngay)) return NextResponse.json({ error: "Ngày không hợp lệ" }, { status: 400 })
    const lyDo = String(body.lyDo || "").trim() || "Hủy phê duyệt ca"
    const res = await cancelProductReportSigningForDay({
      factoryId: actor.factoryId,
      ngay: body.ngay,
      userId: actor.userId,
      isAdmin: true,
      lyDo: `Hủy phê duyệt ca: ${lyDo}`,
    })
    // GĐ5: phiếu hệ thống của ngày (F09, F11/F12 chưa ký xong; F05/F13 của đúng ca) hết hiệu lực bên Thực hiện hồ sơ ISO.
    await expireProductDayRecords(actor.factoryId, body.ngay, body.ca)
    return NextResponse.json(res)
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Lỗi server" }, { status: isoAuthErrorStatus(err) })
  }
}
