import { NextRequest, NextResponse } from "next/server"
import { isoAuthErrorStatus, resolveIsoActor } from "@/app/api/iso/_lib/iso-actor"
import {
  buildExcelBuffer,
  sanitizeExcelFileName,
  verifySignedExcelToken,
} from "@/lib/ai/excel-export"

export const dynamic = "force-dynamic"

/**
 * POST /api/ai/export-excel
 * Nhận `exportToken` đã ký HMAC-SHA256 từ Trợ lý AI, xác thực tài khoản + nhà máy + chữ ký,
 * sinh file `.xlsx` trong bộ nhớ bằng exceljs và trả binary về trình duyệt.
 */
export async function POST(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    if (actor.role === "customer") {
      return NextResponse.json({ error: "Tài khoản khách hàng không được sử dụng tính năng này." }, { status: 403 })
    }

    const body = (await req.json().catch(() => null)) as { exportToken?: string } | null
    const token = typeof body?.exportToken === "string" ? body.exportToken.trim() : ""
    if (!token) {
      return NextResponse.json({ error: "Thiếu exportToken." }, { status: 400 })
    }

    const verified = verifySignedExcelToken(token, actor.userId, actor.factoryId)
    if (!verified.ok) {
      return NextResponse.json({ error: verified.error }, { status: 403 })
    }

    const buffer = await buildExcelBuffer(verified.spec)
    const fileName = sanitizeExcelFileName(verified.spec.fileName)
    const asciiFallback = fileName.replace(/[^\x20-\x7E]/g, "_")

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Cache-Control": "no-store",
      },
    })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi xuất file Excel." },
      { status: isoAuthErrorStatus(err) },
    )
  }
}
