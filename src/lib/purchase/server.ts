// Helper SERVER-ONLY cho module Đề nghị mua vật tư (service role). Không import vào client.
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { syncMaintenanceExtPricesSafe } from "@/lib/maintenance-ext-price"
import { computeReservedStock, type ReservedStock } from "@/lib/maintenance-kt"
import type {
  PurchaseEffectiveLine, PurchaseItemInsight, PurchaseLineRow, PurchaseRequestRow, PurchaseSigner, PurchaseStatus,
} from "./types"

/** Thông số hiệu lực + số đã nhập kho của từng dòng gốc (RPC purchase_effective_lines). */
export async function loadEffectiveLines(requestId: string): Promise<PurchaseEffectiveLine[]> {
  const { data, error } = await getSupabaseAdmin().rpc("purchase_effective_lines", { p_request_id: requestId })
  if (error) throw new Error(error.message)
  return ((data || []) as PurchaseEffectiveLine[]).map((r) => ({
    ...r,
    so_luong: Number(r.so_luong),
    don_gia: Number(r.don_gia),
    received: Number(r.received),
  }))
}

/**
 * Thông số hiệu lực của NHIỀU phiếu trong 1 lần gọi (RPC purchase_effective_lines_bulk, migration 20261237).
 * RPC chưa có (chưa chạy migration) ⇒ rơi về gọi từng phiếu. Trả Map request_id → dòng.
 */
export async function loadEffectiveLinesBulk(requestIds: string[]): Promise<Map<string, PurchaseEffectiveLine[]>> {
  const out = new Map<string, PurchaseEffectiveLine[]>()
  const ids = [...new Set(requestIds)]
  if (!ids.length) return out
  const sb = getSupabaseAdmin()
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200)
    const { data, error } = await sb.rpc("purchase_effective_lines_bulk", { p_request_ids: chunk })
    if (error) {
      for (let k = 0; k < chunk.length; k += 10) {
        const part = chunk.slice(k, k + 10)
        const res = await Promise.all(part.map((id) => loadEffectiveLines(id).catch(() => null)))
        part.forEach((id, j) => { if (res[j]) out.set(id, res[j]!) })
      }
      continue
    }
    for (const r of (data || []) as (PurchaseEffectiveLine & { request_id: string })[]) {
      const arr = out.get(r.request_id) || []
      arr.push({ ...r, so_luong: Number(r.so_luong), don_gia: Number(r.don_gia), received: Number(r.received) })
      out.set(r.request_id, arr)
    }
  }
  return out
}

/** Phiếu điều chỉnh đang chờ (nháp / đang ký / bị trả về) của 1 phiếu gốc. */
export async function findPendingAdjustment(parentId: string): Promise<{ id: string; so: number; nam: number } | null> {
  const { data } = await getSupabaseAdmin()
    .from("purchase_requests")
    .select("id, so, nam")
    .eq("parent_request_id", parentId)
    .eq("loai", "dieu_chinh")
    .in("trang_thai", ["nhap", "cho_ky", "tra_ve"])
    .limit(1)
    .maybeSingle()
  return (data as { id: string; so: number; nam: number } | null) || null
}

/** 20261243 — mã nguồn chi hợp lệ: mã phòng ban đang dùng (departments, dùng chung toàn hệ thống). */
export async function isValidNguonChi(code: string): Promise<boolean> {
  const { data } = await getSupabaseAdmin().from("departments").select("code").eq("code", code).eq("is_active", true).maybeSingle()
  return !!data
}

export async function insertPurchaseLog(params: {
  requestId: string
  factoryId: string
  userId: string | null
  hanhDong: string
  noiDung?: string | null
}) {
  const { error } = await getSupabaseAdmin().from("purchase_request_logs").insert({
    request_id: params.requestId,
    factory_id: params.factoryId,
    user_id: params.userId,
    hanh_dong: params.hanhDong,
    noi_dung: params.noiDung ?? null,
  })
  if (error) console.warn("[purchase] Không ghi được nhật ký:", error.message)
}

/** Người được xem 1 phiếu: người đề nghị/người tạo/GĐ/Kế toán được chọn, hoặc view_all/admin. */
export function isPurchaseParticipant(req: Pick<PurchaseRequestRow, "nguoi_de_nghi_id" | "giam_doc_user_id" | "ke_toan_user_id"> & { created_by?: string | null; lap_boi_id?: string | null }, userId: string): boolean {
  return [req.nguoi_de_nghi_id, req.giam_doc_user_id, req.ke_toan_user_id, req.created_by, req.lap_boi_id].includes(userId)
}

type RecordTeamFields = {
  created_by: string | null
  nguoi_tao: string | null
  nv_phu_trach: string | null
  phu_trach_bao_tri: string | null
}

/** Thuần — người tạo biên bản bảo trì hoặc NV phụ trách (cột tên là snapshot ⇒ so theo full_name/username). */
export function isRecordTeamMember(rec: RecordTeamFields, userId: string, myNames: string[]): boolean {
  if (rec.created_by === userId) return true
  return [rec.nguoi_tao, rec.nv_phu_trach, rec.phu_trach_bao_tri].some((n) => !!n && myNames.includes(n))
}

/**
 * "Nhóm phụ trách biên bản" của phiếu đề nghị lập từ biên bản bảo trì: người tạo + NV phụ trách.
 * Khi phiếu còn Nháp / Bị trả về, người trong nhóm (có purchase.create) thao tác ngang người đề nghị;
 * ai GỬI KÝ thì thành người đề nghị, sau đó chỉ người đó thao tác.
 */
export async function isMaintenanceRecordTeam(recordId: string | null | undefined, userId: string): Promise<boolean> {
  if (!recordId) return false
  const supabase = getSupabaseAdmin()
  const [{ data: rec }, { data: me }] = await Promise.all([
    supabase.from("maintenance_records").select("created_by, nguoi_tao, nv_phu_trach, phu_trach_bao_tri").eq("id", recordId).maybeSingle(),
    supabase.from("profiles").select("full_name, username").eq("id", userId).maybeSingle(),
  ])
  if (!rec) return false
  const myNames = [me?.full_name, me?.username].filter((v): v is string => !!v)
  return isRecordTeamMember(rec as RecordTeamFields, userId, myNames)
}

export async function loadPurchaseSigners(yeuCauId: string | null): Promise<PurchaseSigner[]> {
  if (!yeuCauId) return []
  const supabase = getSupabaseAdmin()
  const { data } = await supabase
    .from("nguoi_ky")
    .select("user_id, thu_tu, vai_tro, trang_thai, ky_luc")
    .eq("yeu_cau_id", yeuCauId)
    .order("thu_tu")
  const rows = (data || []) as { user_id: string; thu_tu: number; vai_tro: string; trang_thai: string; ky_luc: string | null }[]
  if (!rows.length) return []
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, full_name, username")
    .in("id", rows.map((r) => r.user_id))
  const nameById = new Map<string, string>()
  for (const p of (profiles || []) as { id: string; full_name: string | null; username: string | null }[]) {
    nameById.set(p.id, p.full_name || p.username || "")
  }
  return rows.map((r) => ({
    userId: r.user_id,
    thuTu: r.thu_tu,
    vaiTro: r.vai_tro,
    trangThai: r.trang_thai,
    hoTen: nameById.get(r.user_id) || "",
    kyLuc: r.ky_luc,
  }))
}

export async function loadPurchaseLines(requestId: string): Promise<PurchaseLineRow[]> {
  const { data } = await getSupabaseAdmin()
    .from("purchase_request_lines")
    .select("*")
    .eq("request_id", requestId)
    .order("sort_order")
  const lines = (data || []) as PurchaseLineRow[]
  const codes = await loadCurrentItemCodes(lines.map((l) => l.item_id))
  return lines.map((l) => ({ ...l, current_item_code: (l.item_id && codes.get(l.item_id)) ?? l.item_code }))
}

/**
 * Mã hiện hành của vật tư (`inventory_items.code`) theo id. Dòng phiếu lưu bản chụp `item_code` lúc lập —
 * mã đổi sau đó (vd PTXE-001 → mã chuẩn) thì màn hình + PDF dựng mới đọc mã hiện hành, PDF đã ký giữ nguyên.
 */
export async function loadCurrentItemCodes(itemIds: (string | null | undefined)[]): Promise<Map<string, string>> {
  const ids = [...new Set(itemIds.filter((v): v is string => !!v))]
  const out = new Map<string, string>()
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await getSupabaseAdmin().from("inventory_items").select("id, code").in("id", ids.slice(i, i + 200))
    // Lỗi tra mã chỉ làm mất phần "mã hiện hành" (dùng lại bản chụp), không được chặn luồng gọi.
    if (error) { console.error("[purchase] loadCurrentItemCodes:", error.message); return out }
    for (const r of (data || []) as { id: string; code: string | null }[]) if (r.code) out.set(r.id, r.code)
  }
  return out
}

/**
 * Đồng bộ `purchase_requests.trang_thai` theo yêu cầu ký (gọi sau khi ký / trả về).
 * Không đụng phiếu đã huỷ/đóng/đang mua/hoàn tất. Lỗi chỉ log, không ném — không được làm
 * hỏng lượt ký đã thành công.
 */
export async function syncPurchaseFromSigning(yeuCauId: string): Promise<void> {
  try {
    const supabase = getSupabaseAdmin()
    const { data: yc } = await supabase
      .from("yeu_cau_ky")
      .select("id, modun, ban_ghi_id, trang_thai, tra_ve_ly_do, factory_id")
      .eq("id", yeuCauId)
      .maybeSingle()
    if (!yc || yc.modun !== "purchase" || !yc.ban_ghi_id) return

    const { data: req } = await supabase
      .from("purchase_requests")
      .select("id, trang_thai, yeu_cau_ky_id, loai, parent_request_id, so, nam")
      .eq("id", yc.ban_ghi_id)
      .maybeSingle()
    if (!req || req.yeu_cau_ky_id !== yc.id) return
    const current = req.trang_thai as PurchaseStatus
    if (current !== "cho_ky" && current !== "tra_ve") return
    const isAdjustment = req.loai === "dieu_chinh"

    let next: PurchaseStatus = current
    const patch: Record<string, unknown> = {}
    if (yc.trang_thai === "hoan_tat") {
      // Phiếu điều chỉnh duyệt xong là "đã áp dụng" — nó không tự nhập kho, việc nhập vẫn theo
      // phiếu gốc với thông số mới. Gắn 'hoan_tat' để khỏi lẫn vào danh sách "đang mua".
      next = isAdjustment ? "hoan_tat" : "da_duyet"
      patch.ngay_duyet = new Date().toISOString()
    } else if (yc.trang_thai === "dang_luan_chuyen") {
      next = yc.tra_ve_ly_do ? "tra_ve" : "cho_ky"
    }
    if (next === current) return
    patch.trang_thai = next
    patch.updated_at = new Date().toISOString()
    await supabase.from("purchase_requests").update(patch).eq("id", req.id)
    if (next === "tra_ve") {
      await insertPurchaseLog({
        requestId: req.id, factoryId: yc.factory_id as string, userId: null,
        hanhDong: "tra_ve", noiDung: (yc.tra_ve_ly_do as string) || null,
      })
    } else if (next === "da_duyet") {
      await insertPurchaseLog({ requestId: req.id, factoryId: yc.factory_id as string, userId: null, hanhDong: "da_duyet" })
    } else if (isAdjustment && next === "hoan_tat") {
      await insertPurchaseLog({ requestId: req.id, factoryId: yc.factory_id as string, userId: null, hanhDong: "da_duyet" })
      if (req.parent_request_id) {
        await insertPurchaseLog({
          requestId: req.parent_request_id as string, factoryId: yc.factory_id as string, userId: null,
          hanhDong: "dieu_chinh_duyet", noiDung: `Phiếu điều chỉnh ${String(req.so).padStart(2, "0")}/ĐNMVT (${req.nam}) đã duyệt — áp dụng thông số mới`,
        })
      }
      // Đổi mã (cặp phiếu điều chỉnh tồn) → đổi giá → đồng bộ biên bản TRƯỚC, rồi mới tính lại phiếu gốc
      // (SL duyệt giảm ⇒ hoàn tất; tăng SL trên phiếu Đóng ⇒ mở lại mua tiếp).
      await onPurchaseAdjustmentApproved(yc.factory_id as string, req.id, (req.parent_request_id as string) || null)
      if (req.parent_request_id) {
        const { error } = await supabase.rpc("purchase_recompute_request", { p_request_id: req.parent_request_id, p_reopen_closed: true })
        if (error) console.warn("[purchase] Không tính lại được phiếu gốc:", error.message)
      }
    }
  } catch (err) {
    console.error("[purchase] Lỗi đồng bộ trạng thái:", err)
  }
}

/**
 * GĐ4: việc cần làm khi 1 phiếu điều chỉnh vừa duyệt xong — áp giá mới xuống các lần nhập / gia công, rồi
 * đồng bộ giá về biên bản gắn dòng. Gọi ở CẢ signField (requests.ts — nơi thật sự chuyển phiếu sang hoàn tất
 * khi ký bước cuối) lẫn syncPurchaseFromSigning (dự phòng). Idempotent: chạy lại không đổi gì thêm.
 */
export async function onPurchaseAdjustmentApproved(
  factoryId: string,
  adjustmentId: string,
  parentId: string | null,
  actorUserId?: string | null,
): Promise<void> {
  try {
    if (parentId) await applyAdjustedItemChanges(factoryId, adjustmentId, parentId, actorUserId ?? null)
    if (parentId) await applyAdjustedPricesToActuals(factoryId, adjustmentId, parentId)
    await syncMaintenanceExtPricesForRequest(factoryId, adjustmentId)
  } catch (err) {
    console.warn("[purchase] Lỗi xử lý sau khi duyệt phiếu điều chỉnh:", err instanceof Error ? err.message : err)
  }
}

/**
 * Đợt 2 GĐ3 + Phần 2 (tách dòng): áp đổi mã / tách dòng theo từng nhóm `parent_line_id` của phiếu điều chỉnh
 * qua RPC `purchase_apply_root_line_adjustment` (cặp phiếu Xuất mã cũ + Nhập mã mới, la_dieu_chinh, idempotent).
 * Dòng gốc chưa nhập gì hoặc phần giữ lại ≥ đã nhập ⇒ RPC không tạo phiếu kho. Lỗi ghi nhật ký phiếu gốc —
 * KHÔNG làm hỏng lượt ký đã thành công.
 */
async function applyAdjustedItemChanges(factoryId: string, adjustmentId: string, parentId: string, actorUserId: string | null): Promise<void> {
  const supabase = getSupabaseAdmin()
  const { data } = await supabase
    .from("purchase_request_lines")
    .select("id, parent_line_id, item_id, truoc_item_id, item_name")
    .eq("request_id", adjustmentId)
    .order("sort_order")
  let actor = actorUserId
  if (!actor) {
    const { data: adj } = await supabase.from("purchase_requests").select("nguoi_de_nghi_id").eq("id", adjustmentId).maybeSingle()
    actor = (adj as { nguoi_de_nghi_id: string } | null)?.nguoi_de_nghi_id || null
  }
  type AdjLine = { id: string; parent_line_id: string | null; item_id: string | null; truoc_item_id: string | null; item_name: string }
  const groups = new Map<string, AdjLine[]>()
  for (const l of (data || []) as AdjLine[]) {
    if (!l.parent_line_id) continue
    const arr = groups.get(l.parent_line_id) || []
    arr.push(l)
    groups.set(l.parent_line_id, arr)
  }
  for (const [rootLineId, lines] of groups) {
    const hasSwapOrSplit = lines.length > 1 || lines.some((l) => l.item_id && l.truoc_item_id && l.item_id !== l.truoc_item_id)
    if (!hasSwapOrSplit) continue
    const { error } = await supabase.rpc("purchase_apply_root_line_adjustment", {
      p_factory_id: factoryId, p_adjustment_id: adjustmentId, p_root_line_id: rootLineId, p_actor_id: actor,
    })
    if (error) {
      console.warn("[purchase] Không đổi mã sau nhập kho được:", error.message)
      const label = lines.map((l) => l.item_name).join(" + ")
      await insertPurchaseLog({
        requestId: parentId, factoryId, userId: null, hanhDong: "doi_ma_loi",
        noiDung: `${label}: chưa tạo được cặp phiếu điều chỉnh tồn — ${error.message}`,
      })
    }
  }
}

/**
 * GĐ4 A5 + Phần 2: phiếu điều chỉnh vừa duyệt xong — dòng nào đổi đơn giá thì áp giá mới cho MỌI lần nhập kho
 * (đã ghi sổ) + xác nhận gia công của dòng gốc khớp ĐÚNG `item_id` (tránh ghi đè giá giữa các mã đã tách).
 */
async function applyAdjustedPricesToActuals(factoryId: string, adjustmentId: string, parentId: string): Promise<void> {
  const supabase = getSupabaseAdmin()
  const { data } = await supabase
    .from("purchase_request_lines")
    .select("parent_line_id, item_id, truoc_item_id, item_name, don_gia, truoc_don_gia")
    .eq("request_id", adjustmentId)
  type PriceLine = {
    parent_line_id: string | null; item_id: string | null; truoc_item_id: string | null
    item_name: string; don_gia: number | null; truoc_don_gia: number | null
  }
  for (const l of (data || []) as PriceLine[]) {
    const price = Number(l.don_gia)
    const priceChanged = price !== Number(l.truoc_don_gia)
    const itemChanged = !!l.item_id && l.item_id !== l.truoc_item_id
    if (!l.parent_line_id || !(price > 0) || (!priceChanged && !itemChanged)) continue
    const { data: n, error } = await supabase.rpc("purchase_apply_line_price", {
      p_factory_id: factoryId, p_request_id: parentId, p_line_id: l.parent_line_id, p_price: price, p_item_id: l.item_id,
    })
    if (error) { console.warn("[purchase] Không áp được giá điều chỉnh:", error.message); continue }
    if (Number(n) > 0) {
      await insertPurchaseLog({
        requestId: parentId, factoryId, userId: null, hanhDong: "sua_gia",
        noiDung: `${l.item_name}: áp giá điều chỉnh ${price} cho ${n} lần nhập / gia công đã ghi nhận`,
      })
    }
  }
}

/** Đồng bộ giá vào các biên bản có dòng của phiếu `requestId` (lỗi chỉ log). */
export async function syncMaintenanceExtPricesForRequest(factoryId: string, requestId: string): Promise<void> {
  const sb = getSupabaseAdmin()
  const [{ data }, { data: allocs }] = await Promise.all([
    sb.from("purchase_request_lines").select("maintenance_record_id").eq("request_id", requestId).not("maintenance_record_id", "is", null),
    // Bảng phân bổ chưa có (chưa chạy migration) ⇒ data null, bỏ qua.
    sb.from("purchase_line_record_allocations").select("maintenance_record_id").eq("request_id", requestId),
  ])
  await syncMaintenanceExtPricesSafe(factoryId, [
    ...((data || []) as { maintenance_record_id: string | null }[]).map((l) => l.maintenance_record_id),
    ...((allocs || []) as { maintenance_record_id: string }[]).map((l) => l.maintenance_record_id),
  ])
}

/**
 * Phân bổ dòng đề nghị cho biên bản bảo trì (bảng purchase_line_record_allocations), kèm mã biên bản.
 * Bảng chưa có ⇒ [].
 */
export async function loadRequestAllocations(factoryId: string, requestId: string) {
  const sb = getSupabaseAdmin()
  const { data, error } = await sb
    .from("purchase_line_record_allocations")
    .select("id, line_id, maintenance_record_id, so_luong, created_at")
    .eq("factory_id", factoryId)
    .eq("request_id", requestId)
    .order("created_at")
  if (error) return []
  const rows = (data || []) as { id: string; line_id: string; maintenance_record_id: string; so_luong: number; created_at: string }[]
  const recIds = Array.from(new Set(rows.map((r) => r.maintenance_record_id)))
  const recs = new Map<string, { ma_bb: string | null; trang_thai: string | null }>()
  if (recIds.length) {
    const { data: rr } = await sb.from("maintenance_records").select("id, ma_bb, trang_thai").in("id", recIds)
    for (const r of (rr || []) as { id: string; ma_bb: string | null; trang_thai: string | null }[]) recs.set(r.id, r)
  }
  return rows.map((r) => ({
    id: r.id,
    lineId: r.line_id,
    recordId: r.maintenance_record_id,
    maBb: recs.get(r.maintenance_record_id)?.ma_bb || null,
    recordTrangThai: recs.get(r.maintenance_record_id)?.trang_thai || null,
    qty: Number(r.so_luong) || 0,
  }))
}

export type PurchaseLineAllocationView = Awaited<ReturnType<typeof loadRequestAllocations>>[number]

// ── Thông tin hỗ trợ chọn vật tư / bằng chứng cho người duyệt ────────────────
// Dùng chung cho GET /api/purchase/item-insight (form) và bước chụp số liệu lúc gửi ký
// (POST /api/purchase/requests/[id]/insight-snapshot). Không gọi HTTP nội bộ.

const INSIGHT_APPROVED = ["da_duyet", "dang_mua", "hoan_tat"]
const INSIGHT_OPEN = ["nhap", "cho_ky", "tra_ve", "da_duyet", "dang_mua"]

type InsightLineJoin = {
  item_id: string | null
  so_luong: number
  don_gia: number
  request_id: string
  purchase_requests: { id: string; ngay: string; so: number; nam: number; loai_tien: string; trang_thai: string; factory_id: string; loai: string | null } | null
}

export type PurchaseItemInsightResult = PurchaseItemInsight & { item: Record<string, unknown> | null }

/**
 * Tồn thực tế theo kho (dầu dùng chung bồn đọc pool của kho), 5 lần đề nghị đã duyệt gần nhất,
 * phiếu khác còn mở, 3 lần nhập/xuất gần nhất, tiêu hao 90 ngày, giá mẫu cùng nhóm.
 * Trả null nếu itemId không thuộc nhà máy.
 */
export async function loadPurchaseItemInsight(
  factoryId: string,
  opts: { itemId?: string | null; categoryId?: string | null; excludeRequestId?: string | null; includeCategorySamples?: boolean; reserved?: ReservedStock },
): Promise<PurchaseItemInsightResult | null> {
  const supabase = getSupabaseAdmin()
  const itemId = opts.itemId || null
  let categoryId = opts.categoryId || null
  const excludeRequestId = opts.excludeRequestId || null

  let item: Record<string, unknown> | null = null
  if (itemId) {
    const { data } = await supabase
      .from("inventory_items")
      .select("id, code, name, unit, category_id, don_gia, loai_tien, default_warehouse_ids, uses_shared_oil_stock, min_stock, max_stock, nguon_tao")
      .eq("id", itemId)
      .eq("factory_id", factoryId)
      .maybeSingle()
    if (!data) return null
    item = data
    categoryId = (data.category_id as string) || categoryId
  }

  // ── Tồn kho ──
  const stock: PurchaseItemInsight["stock"] = []
  if (item) {
    const { data: whs } = await supabase.from("inventory_warehouses").select("id, code, name").eq("factory_id", factoryId)
    const whMap = new Map(((whs || []) as { id: string; code: string; name: string }[]).map((w) => [w.id, w]))
    if (item.uses_shared_oil_stock) {
      const whIds = ((item.default_warehouse_ids as string[] | null) || []).filter(Boolean)
      if (whIds.length) {
        const { data: pools } = await supabase
          .from("inventory_oil_stock_pools")
          .select("warehouse_id, on_hand")
          .eq("factory_id", factoryId)
          .in("warehouse_id", whIds)
        for (const p of (pools || []) as { warehouse_id: string; on_hand: number }[]) {
          const w = whMap.get(p.warehouse_id)
          stock.push({ warehouseId: p.warehouse_id, code: w?.code || "", name: w?.name || "", onHand: Number(p.on_hand || 0) })
        }
      }
    } else {
      const { data: bals } = await supabase
        .from("inventory_stock_balances")
        .select("warehouse_id, on_hand")
        .eq("factory_id", factoryId)
        .eq("item_id", itemId!)
      for (const b of (bals || []) as { warehouse_id: string; on_hand: number }[]) {
        const w = whMap.get(b.warehouse_id)
        stock.push({ warehouseId: b.warehouse_id, code: w?.code || "", name: w?.name || "", onHand: Number(b.on_hand || 0) })
      }
    }
  }

  // ── Phần tồn đang giữ cho biên bản bảo trì chưa duyệt (GĐ3) ⇒ "Tồn còn nhiều" tính trên tồn TRỐNG ──
  // Dầu dùng chung bồn bỏ qua (tồn theo bồn, không theo mã). `opts.reserved` truyền sẵn khi chụp nhiều dòng.
  let reservedStock = 0
  const reservedRecords: { maBb: string | null; qty: number }[] = []
  if (item && itemId && !item.uses_shared_oil_stock && stock.length) {
    const reserved = opts.reserved ?? (await computeReservedStock(factoryId))
    const byRecord = new Map<string, { maBb: string | null; qty: number }>()
    for (const s of stock) {
      const entry = reserved.get(`${s.warehouseId}:${itemId}`)
      if (!entry) continue
      reservedStock += Math.min(Math.max(0, s.onHand), entry.total)
      for (const r of entry.records) {
        const cur = byRecord.get(r.recordId) || { maBb: r.maBb, qty: 0 }
        cur.qty += r.qty
        byRecord.set(r.recordId, cur)
      }
    }
    reservedRecords.push(...Array.from(byRecord.values()).sort((a, b) => (a.maBb || "").localeCompare(b.maBb || "")))
  }

  // ── Lịch sử đề nghị đã duyệt + phiếu còn mở ──
  const recentPurchases: PurchaseItemInsight["recentPurchases"] = []
  const openRequests: PurchaseItemInsight["openRequests"] = []
  if (itemId) {
    const { data: lines } = await supabase
      .from("purchase_request_lines")
      .select("item_id, so_luong, don_gia, request_id, purchase_requests!inner(id, ngay, so, nam, loai_tien, trang_thai, factory_id, loai)")
      .eq("factory_id", factoryId)
      .eq("item_id", itemId)
      .order("created_at", { ascending: false })
      .limit(60)
    const openCandidates = new Map<string, { so: number; nam: number; trangThai: string }>()
    for (const l of (lines || []) as unknown as InsightLineJoin[]) {
      const r = l.purchase_requests
      if (!r) continue
      if (INSIGHT_APPROVED.includes(r.trang_thai)) {
        recentPurchases.push({ ngay: r.ngay, so: r.so, nam: r.nam, soLuong: Number(l.so_luong), donGia: Number(l.don_gia), loaiTien: r.loai_tien })
      }
      // Phiếu điều chỉnh không tính riêng — đã phản ánh vào SL hiệu lực của phiếu gốc.
      if (INSIGHT_OPEN.includes(r.trang_thai) && r.id !== excludeRequestId && (r.loai || "goc") === "goc") {
        openCandidates.set(r.id, { so: r.so, nam: r.nam, trangThai: r.trang_thai })
      }
    }
    // Gom THEO PHIẾU (phiếu nhiều dòng cùng vật tư chỉ hiện 1 lần), SL = SL hiệu lực − đã nhận;
    // phiếu đã nhận đủ vật tư này thì không còn "đang có trong phiếu khác".
    const candidateIds = Array.from(openCandidates.keys())
    for (let i = 0; i < candidateIds.length; i += 10) {
      const batch = candidateIds.slice(i, i + 10)
      const results = await Promise.all(batch.map((id) => supabase.rpc("purchase_effective_lines", { p_request_id: id })))
      results.forEach(({ data, error }, idx) => {
        if (error) throw new Error(error.message)
        const rest = ((data || []) as { item_id: string | null; so_luong: number; received: number }[])
          .filter((e) => e.item_id === itemId)
          .reduce((s, e) => s + Math.max(0, (Number(e.so_luong) || 0) - (Number(e.received) || 0)), 0)
        if (rest <= 0) return
        const id = batch[idx]
        const c = openCandidates.get(id)!
        openRequests.push({ id, so: c.so, nam: c.nam, trangThai: c.trangThai, soLuong: rest })
      })
    }
    openRequests.sort((a, b) => a.nam - b.nam || a.so - b.so)
    recentPurchases.sort((a, b) => b.ngay.localeCompare(a.ngay))
    recentPurchases.splice(5)
  }

  // ── Nhập / xuất kho ──
  // inventory_cancel_document XOÁ hẳn movement của phiếu bị huỷ ⇒ không cần lọc phiếu huỷ. Dầu
  // dùng chung bồn vẫn lấy lịch sử theo đúng mã vật tư (không gộp các mã cùng bồn).
  let recentImports: { ngay: string; soLuong: number }[] = []
  let recentExports: { ngay: string; soLuong: number }[] = []
  let export90 = 0
  if (itemId) {
    const since = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10)
    const [imp, exp, sum] = await Promise.all([
      supabase.from("inventory_stock_movements").select("movement_date, quantity_in, quantity_out")
        .eq("factory_id", factoryId).eq("item_id", itemId).eq("movement_type", "import")
        .order("movement_date", { ascending: false }).order("created_at", { ascending: false }).limit(3),
      supabase.from("inventory_stock_movements").select("movement_date, quantity_in, quantity_out")
        .eq("factory_id", factoryId).eq("item_id", itemId).eq("movement_type", "export")
        .order("movement_date", { ascending: false }).order("created_at", { ascending: false }).limit(3),
      supabase.from("inventory_stock_movements").select("quantity_out")
        .eq("factory_id", factoryId).eq("item_id", itemId).eq("movement_type", "export")
        .gte("movement_date", since).limit(1000),
    ])
    type Mv = { movement_date: string; quantity_in: number | null; quantity_out: number | null }
    recentImports = ((imp.data || []) as Mv[]).map((m) => ({ ngay: m.movement_date, soLuong: Number(m.quantity_in || 0) }))
    recentExports = ((exp.data || []) as Mv[]).map((m) => ({ ngay: m.movement_date, soLuong: Number(m.quantity_out || 0) }))
    export90 = ((sum.data || []) as { quantity_out: number }[]).reduce((s, r) => s + Number(r.quantity_out || 0), 0)
  }

  // ── Giá mẫu cùng nhóm (đề nghị đã duyệt 365 ngày gần nhất) ──
  const categorySamples: { donGia: number; loaiTien: string; requestId: string }[] = []
  if (categoryId && opts.includeCategorySamples !== false) {
    const since = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10)
    const { data: catLines } = await supabase
      .from("purchase_request_lines")
      .select("don_gia, item_id, request_id, inventory_items!inner(category_id), purchase_requests!inner(loai_tien, trang_thai, ngay)")
      .eq("factory_id", factoryId)
      .eq("inventory_items.category_id", categoryId)
      .in("purchase_requests.trang_thai", INSIGHT_APPROVED)
      .gte("purchase_requests.ngay", since)
      .limit(200)
    for (const l of (catLines || []) as unknown as { don_gia: number; item_id: string; request_id: string; purchase_requests: { loai_tien: string } | null }[]) {
      if (l.item_id === itemId || !l.purchase_requests || !(Number(l.don_gia) > 0)) continue
      categorySamples.push({ donGia: Number(l.don_gia), loaiTien: l.purchase_requests.loai_tien, requestId: l.request_id })
    }
  }

  return {
    item,
    stock,
    totalStock: stock.reduce((s, r) => s + r.onHand, 0),
    recentPurchases,
    openRequests,
    lastImportDate: recentImports[0]?.ngay || null,
    lastExportDate: recentExports[0]?.ngay || null,
    recentImports,
    recentExports,
    export90,
    categorySamples,
    reservedStock,
    reservedRecords,
  }
}
