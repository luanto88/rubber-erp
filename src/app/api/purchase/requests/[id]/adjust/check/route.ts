import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/app/api/account/_lib/security"
import { resolveIsoActor, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { loadEffectiveLines } from "@/lib/purchase/server"
import { checkPurchaseItemChange } from "@/lib/purchase/item-usage"

export const dynamic = "force-dynamic"

// GET ?lineId=<dòng gốc>&itemId=<mã mới>[&transferQty=<SL chuyển>][&oldItemId=<mã cũ>]
// Kiểm trước khi lập phiếu điều chỉnh ĐỔI MÃ / TÁCH DÒNG (AdjustModal):
// vật tư ↔ dịch vụ, dầu bồn / quản lý lô, đủ tồn mã cũ theo SL chuyển (hoặc 100% nếu không truyền transferQty)
// + danh sách chứng từ đã dùng mã cũ.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await resolveIsoActor(req)
    const { id } = await params
    const lineId = req.nextUrl.searchParams.get("lineId") || ""
    const itemId = req.nextUrl.searchParams.get("itemId") || ""
    const oldItemIdParam = req.nextUrl.searchParams.get("oldItemId") || ""
    const transferQtyParam = req.nextUrl.searchParams.get("transferQty")

    const { data: parent } = await supabaseAdmin
      .from("purchase_requests").select("id, nguoi_de_nghi_id").eq("id", id).eq("factory_id", actor.factoryId).maybeSingle()
    if (!parent) return NextResponse.json({ error: "Không tìm thấy phiếu" }, { status: 404 })
    if (parent.nguoi_de_nghi_id !== actor.userId && !actor.isAdmin) {
      return NextResponse.json({ error: "Chỉ người đề nghị hoặc admin" }, { status: 403 })
    }
    const effs = (await loadEffectiveLines(id)).filter((e) => e.root_line_id === lineId)
    if (!effs.length) return NextResponse.json({ error: "Dòng không thuộc phiếu" }, { status: 400 })
    const eff = (oldItemIdParam ? effs.find((e) => e.item_id === oldItemIdParam) : null) || effs[0]
    const parsedTransfer = transferQtyParam !== null && transferQtyParam !== "" ? Number(transferQtyParam) : undefined
    const opts = parsedTransfer !== undefined && Number.isFinite(parsedTransfer) && parsedTransfer >= 0
      ? { transferQty: parsedTransfer }
      : undefined
    const result = await checkPurchaseItemChange(actor.factoryId, lineId, eff.item_id || "", itemId, opts)
    return NextResponse.json(result)
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Lỗi server" }, { status: isoAuthErrorStatus(err) })
  }
}
