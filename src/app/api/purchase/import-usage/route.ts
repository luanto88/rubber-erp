import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/app/api/account/_lib/security"
import { resolveIsoActor, isoActorHasPermission, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { loadOldItemUsage, type OldItemUsage } from "@/lib/purchase/item-usage"

export const dynamic = "force-dynamic"

// GET ?documentId= — hộp "Hủy phiếu" ở Kho vật tư: phiếu NHẬP có dòng gắn đề nghị mua ⇒ liệt kê vật tư, tồn hiện tại và
// phiếu xuất / chuyển + biên bản bảo trì đã dùng vật tư đó từ ngày nhập (có link) để người dùng xử lý trước khi huỷ.
// Chỉ đọc. Không có dòng gắn đề nghị ⇒ { linked: false }.
export async function GET(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    if (!(await isoActorHasPermission(actor, ["inventory.view", "inventory.cancel"]))) {
      return NextResponse.json({ error: "Không có quyền" }, { status: 403 })
    }
    const documentId = req.nextUrl.searchParams.get("documentId") || ""
    const { data: doc } = await supabaseAdmin
      .from("inventory_documents")
      .select("id, document_type, document_date, target_warehouse_id, status")
      .eq("id", documentId).eq("factory_id", actor.factoryId).maybeSingle()
    const d = doc as { id: string; document_type: string; document_date: string; target_warehouse_id: string | null; status: string } | null
    if (!d || d.document_type !== "import" || !d.target_warehouse_id) return NextResponse.json({ linked: false, items: [] })
    const { data: lines } = await supabaseAdmin
      .from("inventory_document_lines")
      .select("item_id, item_code, item_name, quantity, purchase_request_line_id")
      .eq("document_id", d.id)
      .not("purchase_request_line_id", "is", null)
    const rows = (lines || []) as { item_id: string | null; item_code: string; item_name: string; quantity: number }[]
    if (!rows.length) return NextResponse.json({ linked: false, items: [] })

    const byItem = new Map<string, { itemId: string; code: string; name: string; quantity: number }>()
    for (const l of rows) {
      if (!l.item_id) continue
      const cur = byItem.get(l.item_id) || { itemId: l.item_id, code: l.item_code, name: l.item_name, quantity: 0 }
      cur.quantity += Number(l.quantity) || 0
      byItem.set(l.item_id, cur)
    }
    const { data: bals } = await supabaseAdmin
      .from("inventory_stock_balances").select("item_id, on_hand")
      .eq("factory_id", actor.factoryId).eq("warehouse_id", d.target_warehouse_id).in("item_id", [...byItem.keys()])
    const onHand = new Map(((bals || []) as { item_id: string; on_hand: number }[]).map((b) => [b.item_id, Number(b.on_hand) || 0]))
    const items: { itemId: string; code: string; name: string; quantity: number; onHand: number; usage: OldItemUsage }[] = []
    for (const it of byItem.values()) {
      const oh = onHand.get(it.itemId) || 0
      const usage = oh + 1e-9 < it.quantity
        ? await loadOldItemUsage(actor.factoryId, it.itemId, [d.target_warehouse_id], d.document_date)
        : { docs: [], records: [] }
      items.push({ ...it, onHand: oh, usage })
    }
    return NextResponse.json({ linked: true, items })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Lỗi server" }, { status: isoAuthErrorStatus(err) })
  }
}
