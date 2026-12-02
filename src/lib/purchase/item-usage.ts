// SERVER-ONLY (service role): kiểm "đổi mã vật tư sau khi đã nhập kho" của phiếu điều chỉnh đề nghị mua.
// Đổi mã dòng đã nhập = CẶP PHIẾU ĐIỀU CHỈNH TỒN (Xuất mã cũ + Nhập mã mới) ở RPC purchase_apply_item_change ⇒ cần tồn
// mã cũ tại từng kho ≥ SL đã nhập tại kho đó. Thiếu ⇒ chặn lúc LẬP phiếu điều chỉnh và lúc KÝ bước cuối, kèm danh sách
// phiếu xuất / chuyển và biên bản bảo trì đã dùng mã cũ (có link) để người dùng tự xử lý — KHÔNG tự sửa / huỷ chứng từ
// đã ký / đã ghi sổ. Dùng chung cho AdjustModal (route …/adjust/check), route adjust và signField. Rule 28.

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { fetchAllPaginated } from "@/lib/supabase-helpers"

export type OldItemUsageDoc = { id: string; code: string; type: "export" | "transfer"; date: string; warehouseCode: string; quantity: number; href: string }
export type OldItemUsageRecord = { id: string; maBb: string; trangThai: string | null; ngay: string | null; soLuong: number; href: string }
export type OldItemUsage = { docs: OldItemUsageDoc[]; records: OldItemUsageRecord[] }

export type ItemChangeWarehouse = { warehouseId: string; code: string; received: number; onHand: number }
export type ItemChangeCheck = {
  ok: boolean
  /** Lỗi chặn (tiếng Việt, sẵn để hiện). */
  problems: string[]
  /** Cảnh báo không chặn (vd biên bản chờ duyệt gắn dòng vẫn dùng mã cũ). */
  warnings: string[]
  /** Kho đã nhập mã cũ theo dòng gốc — sẽ tạo cặp phiếu điều chỉnh ở mỗi kho. */
  warehouses: ItemChangeWarehouse[]
  usage: OldItemUsage
}

type ItemInfo = { id: string; code: string | null; name: string; unit: string | null; la_dich_vu: boolean | null; manages_lot: boolean | null; uses_shared_oil_stock: boolean | null }

/** Phiếu xuất / chuyển đi đã ghi sổ của mã cũ từ `fromDate` + biên bản bảo trì có vật tư mã cũ. */
export async function loadOldItemUsage(factoryId: string, itemId: string, warehouseIds: string[], fromDate: string | null): Promise<OldItemUsage> {
  const sb = getSupabaseAdmin()
  type LineRow = { quantity: number; document_id: string; inventory_documents: { id: string; document_code: string; document_type: string; document_date: string; status: string; source_warehouse_id: string | null } | null }
  const lines = await fetchAllPaginated<LineRow>((from, to) => {
    let q = sb
      .from("inventory_document_lines")
      .select("quantity, document_id, inventory_documents!inner(id, document_code, document_type, document_date, status, source_warehouse_id)")
      .eq("factory_id", factoryId)
      .eq("item_id", itemId)
      .eq("inventory_documents.status", "posted")
      .in("inventory_documents.document_type", ["export", "transfer"])
      .order("id")
      .range(from, to)
    if (warehouseIds.length) q = q.in("inventory_documents.source_warehouse_id", warehouseIds)
    if (fromDate) q = q.gte("inventory_documents.document_date", fromDate)
    return q as unknown as PromiseLike<{ data: LineRow[] | null; error: unknown }>
  })
  const whIds = [...new Set(lines.map((l) => l.inventory_documents?.source_warehouse_id).filter((v): v is string => !!v))]
  const whCode = new Map<string, string>()
  if (whIds.length) {
    const { data } = await sb.from("inventory_warehouses").select("id, code").in("id", whIds)
    for (const w of (data || []) as { id: string; code: string }[]) whCode.set(w.id, w.code)
  }
  const docMap = new Map<string, OldItemUsageDoc>()
  for (const l of lines) {
    const d = l.inventory_documents
    if (!d) continue
    const type = d.document_type === "transfer" ? "transfer" : "export"
    const cur = docMap.get(d.id) || {
      id: d.id, code: d.document_code, type, date: d.document_date,
      warehouseCode: (d.source_warehouse_id && whCode.get(d.source_warehouse_id)) || "",
      quantity: 0, href: `/dashboard/inventory/document/${type}/${d.id}`,
    } as OldItemUsageDoc
    cur.quantity += Number(l.quantity) || 0
    docMap.set(d.id, cur)
  }

  type MatRow = { record_id: string; so_luong: number | null }
  const mats = await fetchAllPaginated<MatRow>((from, to) =>
    sb.from("maintenance_materials").select("record_id, so_luong").eq("factory_id", factoryId).eq("inventory_item_id", itemId).order("id").range(from, to),
  )
  const qtyByRec = new Map<string, number>()
  for (const m of mats) qtyByRec.set(m.record_id, (qtyByRec.get(m.record_id) || 0) + (Number(m.so_luong) || 0))
  const records: OldItemUsageRecord[] = []
  const recIds = [...qtyByRec.keys()]
  for (let i = 0; i < recIds.length; i += 200) {
    let q = sb.from("maintenance_records").select("id, ma_bb, trang_thai, ngay").in("id", recIds.slice(i, i + 200)).neq("trang_thai", "huy")
    if (fromDate) q = q.gte("ngay", fromDate)
    const { data } = await q
    for (const r of (data || []) as { id: string; ma_bb: string | null; trang_thai: string | null; ngay: string | null }[]) {
      records.push({ id: r.id, maBb: r.ma_bb || "(chưa có mã)", trangThai: r.trang_thai, ngay: r.ngay, soLuong: qtyByRec.get(r.id) || 0, href: `/dashboard/maintenance/records/${r.id}` })
    }
  }
  return {
    docs: [...docMap.values()].sort((a, b) => b.date.localeCompare(a.date)),
    records: records.sort((a, b) => (b.ngay || "").localeCompare(a.ngay || "")),
  }
}

/**
 * Kiểm đổi mã của 1 dòng gốc từ `oldItemId` sang `newItemId`. Dòng chưa nhập gì ⇒ chỉ kiểm vật tư ↔ dịch vụ.
 */
export async function checkPurchaseItemChange(factoryId: string, rootLineId: string, oldItemId: string, newItemId: string): Promise<ItemChangeCheck> {
  const sb = getSupabaseAdmin()
  const out: ItemChangeCheck = { ok: true, problems: [], warnings: [], warehouses: [], usage: { docs: [], records: [] } }
  if (!oldItemId || !newItemId || oldItemId === newItemId) return out

  const { data: itemRows } = await sb
    .from("inventory_items").select("id, code, name, unit, la_dich_vu, manages_lot, uses_shared_oil_stock")
    .eq("factory_id", factoryId).in("id", [oldItemId, newItemId])
  const items = new Map(((itemRows || []) as ItemInfo[]).map((i) => [i.id, i]))
  const oldItem = items.get(oldItemId)
  const newItem = items.get(newItemId)
  if (!oldItem || !newItem) {
    out.problems.push("Vật tư không thuộc danh mục của nhà máy")
    out.ok = false
    return out
  }
  if (!!oldItem.la_dich_vu !== !!newItem.la_dich_vu) {
    out.problems.push("Không đổi giữa vật tư và dịch vụ gia công — lập phiếu đề nghị mới")
  }

  // Dòng gắn biên bản chờ duyệt ⇒ cảnh báo đổi mã tương ứng trên biên bản.
  const { data: root } = await sb.from("purchase_request_lines").select("maintenance_record_id").eq("id", rootLineId).maybeSingle()
  const recId = (root as { maintenance_record_id: string | null } | null)?.maintenance_record_id
  if (recId) {
    const { data: rec } = await sb.from("maintenance_records").select("ma_bb, trang_thai").eq("id", recId).maybeSingle()
    const r = rec as { ma_bb: string | null; trang_thai: string | null } | null
    if (r && r.trang_thai === "cho_duyet") {
      out.warnings.push(`Dòng này mua cho biên bản ${r.ma_bb || ""} (chờ duyệt) — nhớ đổi vật tư "${oldItem.name}" trên biên bản sang mã mới "${newItem.code || newItem.name}" trước khi gửi ký biên bản.`)
    }
  }

  if (!oldItem.la_dich_vu) {
    // SL đã nhập theo kho (phiếu nhập đã ghi sổ, đúng mã cũ, liên kết dòng gốc).
    type ImpRow = { quantity: number; inventory_documents: { target_warehouse_id: string | null; document_date: string; status: string; document_type: string } | null }
    const imps = await fetchAllPaginated<ImpRow>((from, to) =>
      sb.from("inventory_document_lines")
        .select("quantity, inventory_documents!inner(target_warehouse_id, document_date, status, document_type)")
        .eq("purchase_request_line_id", rootLineId)
        .eq("item_id", oldItemId)
        .eq("inventory_documents.status", "posted")
        .eq("inventory_documents.document_type", "import")
        .order("id")
        .range(from, to) as unknown as PromiseLike<{ data: ImpRow[] | null; error: unknown }>,
    )
    const byWh = new Map<string, number>()
    let fromDate: string | null = null
    for (const r of imps) {
      const d = r.inventory_documents
      if (!d?.target_warehouse_id) continue
      byWh.set(d.target_warehouse_id, (byWh.get(d.target_warehouse_id) || 0) + (Number(r.quantity) || 0))
      if (!fromDate || d.document_date < fromDate) fromDate = d.document_date
    }
    if (byWh.size) {
      if (oldItem.uses_shared_oil_stock || newItem.uses_shared_oil_stock) {
        out.problems.push("Vật tư dầu dùng chung bồn — không đổi mã sau nhập kho tự động được (xử lý bằng phiếu kho thủ công)")
      }
      if (oldItem.manages_lot || newItem.manages_lot) {
        out.problems.push("Vật tư quản lý theo lô — không đổi mã sau nhập kho tự động được (xử lý bằng phiếu kho thủ công)")
      }
      const whIds = [...byWh.keys()]
      const [{ data: whs }, { data: bals }] = await Promise.all([
        sb.from("inventory_warehouses").select("id, code").in("id", whIds),
        sb.from("inventory_stock_balances").select("warehouse_id, on_hand").eq("factory_id", factoryId).eq("item_id", oldItemId).in("warehouse_id", whIds),
      ])
      const code = new Map(((whs || []) as { id: string; code: string }[]).map((w) => [w.id, w.code]))
      const onHand = new Map(((bals || []) as { warehouse_id: string; on_hand: number }[]).map((b) => [b.warehouse_id, Number(b.on_hand) || 0]))
      const short: string[] = []
      for (const [wid, received] of byWh) {
        const w: ItemChangeWarehouse = { warehouseId: wid, code: code.get(wid) || "?", received, onHand: onHand.get(wid) || 0 }
        out.warehouses.push(w)
        if (w.onHand + 1e-9 < w.received) short.push(`kho ${w.code} còn ${w.onHand} / cần xuất điều chỉnh ${w.received}`)
      }
      if (short.length) {
        out.problems.push(
          `Không đủ tồn "${oldItem.name}" để đổi mã: ${short.join("; ")}. Hàng đã được xuất / chuyển hoặc dùng cho biên bản — xử lý các chứng từ bên dưới (huỷ phiếu xuất sai, hoặc "Hủy sau khi hoàn tất" biên bản → sửa vật tư → ký lại) hoặc nhập bù rồi lập lại.`,
        )
        out.usage = await loadOldItemUsage(factoryId, oldItemId, whIds, fromDate)
      }
    }
  }
  out.ok = out.problems.length === 0
  return out
}

/**
 * Kiểm mọi dòng ĐỔI MÃ của 1 phiếu điều chỉnh (gọi trước khi đóng dấu bước ký cuối). Dòng đổi mã mà dòng gốc đã nhập
 * kho cần đủ tồn mã cũ. Trả message gộp để chặn ký.
 */
export async function checkAdjustmentItemChanges(factoryId: string, adjustmentId: string): Promise<{ ok: boolean; message: string }> {
  const sb = getSupabaseAdmin()
  const { data: req } = await sb.from("purchase_requests").select("loai").eq("id", adjustmentId).maybeSingle()
  if ((req as { loai: string } | null)?.loai !== "dieu_chinh") return { ok: true, message: "" }
  const { data } = await sb
    .from("purchase_request_lines").select("parent_line_id, item_id, truoc_item_id, item_name").eq("request_id", adjustmentId)
  const problems: string[] = []
  for (const l of (data || []) as { parent_line_id: string | null; item_id: string | null; truoc_item_id: string | null; item_name: string }[]) {
    if (!l.parent_line_id || !l.item_id || !l.truoc_item_id || l.item_id === l.truoc_item_id) continue
    const c = await checkPurchaseItemChange(factoryId, l.parent_line_id, l.truoc_item_id, l.item_id)
    if (!c.ok) problems.push(`${l.item_name}: ${c.problems.join(" ")}`)
  }
  return { ok: problems.length === 0, message: problems.join("\n") }
}
