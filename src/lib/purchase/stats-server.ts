// SERVER-ONLY: dữ liệu tab Thống kê đề nghị mua (service role). Không import vào client.
// - Chỉ phiếu GỐC (phiếu điều chỉnh đã áp vào dòng hiệu lực ⇒ không cộng trùng).
// - Dòng hiệu lực qua RPC purchase_effective_lines_bulk (dự phòng gọi từng phiếu).
// - Đã mua = received (nhập kho đã ghi sổ + xác nhận gia công); thực chi theo giá thực tế từng lần.
// - Biên bản gộp 3 nguồn: phiếu (maintenance_record_id), dòng, phân bổ purchase_line_record_allocations.
// - Ngày duyệt = lượt ký cuối (nguoi_ky.ky_luc lớn nhất), dự phòng purchase_requests.ngay_duyet.

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { buildUsdRates } from "@/lib/currency"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { loadEffectiveLinesBulk } from "./server"
import {
  formatSoPhieuFull, isPurchaseBackdated, purchaseRequestKind,
  type PurchaseRequestKind, type PurchaseStatus,
} from "./types"
import type { PurchaseStatsResponse, PurchaseStatsRow } from "./stats"

export type PurchaseStatsFilters = {
  factoryId: string
  userId: string
  scope: "all" | "mine"
  from: string | null
  to: string | null
  boPhan: string[]
  /** 20261243 — nguồn chi; rỗng = mọi nguồn. */
  nguon: string[]
  kinds: PurchaseRequestKind[]
  statuses: PurchaseStatus[]
}

type ReqRow = {
  id: string; so: number; nam: number; ngay: string; trang_thai: PurchaseStatus; bo_phan: string | null
  loai_tien: string; ngay_duyet: string | null; yeu_cau_ky_id: string | null; maintenance_record_id: string | null
  ghi_chu: string | null; created_at: string; nguon_chi: string | null
}

function chunks<T>(arr: T[], n: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n))
  return out
}

export async function loadPurchaseStats(f: PurchaseStatsFilters): Promise<PurchaseStatsResponse> {
  const sb = getSupabaseAdmin()

  const { data: fac } = await sb.from("factories").select("*").eq("id", f.factoryId).maybeSingle()
  const facRow = (fac || {}) as { name?: string; ty_gia_usd_vnd?: number | null; ty_gia_usd_khr?: number | null }
  const rates = buildUsdRates({ vnd: facRow.ty_gia_usd_vnd, khr: facRow.ty_gia_usd_khr })

  const reqs = await fetchAllPaginated<ReqRow>((from, to) => {
    let q = sb
      .from("purchase_requests")
      .select("id, so, nam, ngay, trang_thai, bo_phan, loai_tien, ngay_duyet, yeu_cau_ky_id, maintenance_record_id, ghi_chu, created_at, nguon_chi")
      .eq("factory_id", f.factoryId)
      .eq("loai", "goc")
      .order("ngay", { ascending: true })
      .order("so", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to)
    if (f.from) q = q.gte("ngay", f.from)
    if (f.to) q = q.lte("ngay", f.to)
    if (f.statuses.length) q = q.in("trang_thai", f.statuses)
    if (f.boPhan.length) q = q.in("bo_phan", f.boPhan)
    if (f.nguon.length) q = q.in("nguon_chi", f.nguon)
    if (f.scope === "mine") {
      const u = f.userId
      q = q.or(`nguoi_de_nghi_id.eq.${u},giam_doc_user_id.eq.${u},ke_toan_user_id.eq.${u},created_by.eq.${u},lap_boi_id.eq.${u}`)
    }
    return q
  })
  if (!reqs.length) return { rows: [], rates, factoryName: facRow.name || "", scope: f.scope }
  const reqIds = reqs.map((r) => r.id)

  // Dòng gốc (ghi chú, biên bản theo dòng) + dòng hiệu lực.
  type RootLine = { id: string; request_id: string; sort_order: number; ghi_chu: string | null; maintenance_record_id: string | null }
  const rootLines: RootLine[] = []
  for (const c of chunks(reqIds, 100)) {
    rootLines.push(...(await fetchAllPaginated<RootLine>((from, to) =>
      sb.from("purchase_request_lines")
        .select("id, request_id, sort_order, ghi_chu, maintenance_record_id")
        .in("request_id", c)
        .order("request_id").order("sort_order").order("id")
        .range(from, to),
    )))
  }
  const rootById = new Map(rootLines.map((l) => [l.id, l]))
  const effByReq = await loadEffectiveLinesBulk(reqIds)
  const lineIds = rootLines.map((l) => l.id)

  // Dịch vụ gia công.
  const itemIds = [...new Set([...effByReq.values()].flat().map((e) => e.item_id).filter((v): v is string => !!v))]
  const serviceIds = new Set<string>()
  for (const c of chunks(itemIds, 200)) {
    const { data, error } = await sb.from("inventory_items").select("id").in("id", c).eq("la_dich_vu", true)
    if (error) throw new Error(error.message)
    for (const it of (data || []) as { id: string }[]) serviceIds.add(it.id)
  }

  // Thực chi: nhập kho đã ghi sổ (- xuất điều chỉnh khi tách/đổi mã) + xác nhận gia công theo (root_line_id, item_id).
  const thucChiByKey = new Map<string, number>()
  const addThucChi = (lineId: string, itemId: string | null, delta: number) => {
    const key = `${lineId}:${itemId || ""}`
    thucChiByKey.set(key, (thucChiByKey.get(key) || 0) + delta)
  }
  for (const c of chunks(lineIds, 200)) {
    type ImpRow = {
      id: string; item_id: string | null; quantity: number; don_gia: number | null; purchase_request_line_id: string
      inventory_documents: { status: string; document_type: string; la_dieu_chinh: boolean | null; purchase_adjust_line_id: string | null } | null
    }
    const imp = await fetchAllPaginated<ImpRow>((from, to) =>
      sb.from("inventory_document_lines")
        .select("id, item_id, quantity, don_gia, purchase_request_line_id, inventory_documents!inner(status, document_type, la_dieu_chinh, purchase_adjust_line_id)")
        .in("purchase_request_line_id", c)
        .eq("inventory_documents.status", "posted")
        .order("id")
        .range(from, to) as unknown as PromiseLike<{ data: ImpRow[] | null; error: unknown }>,
    )
    for (const r of imp) {
      const d = r.inventory_documents
      if (!d) continue
      const amt = Number(r.quantity || 0) * Number(r.don_gia || 0)
      if (d.document_type === "import") addThucChi(r.purchase_request_line_id, r.item_id, amt)
      else if (d.document_type === "export" && d.la_dieu_chinh && d.purchase_adjust_line_id) {
        addThucChi(r.purchase_request_line_id, r.item_id, -amt)
      }
    }
    const svc = await fetchAllPaginated<{ id: string; line_id: string; item_id: string | null; so_luong: number; don_gia: number | null }>((from, to) =>
      sb.from("purchase_service_completions").select("id, line_id, item_id, so_luong, don_gia").in("line_id", c).order("id").range(from, to),
    )
    for (const r of svc) addThucChi(r.line_id, r.item_id, Number(r.so_luong || 0) * Number(r.don_gia || 0))
  }

  // Biên bản: phân bổ (bảng có thể chưa tồn tại ⇒ bỏ qua).
  const allocRecordsByLine = new Map<string, string[]>()
  for (const c of chunks(lineIds, 200)) {
    const { data, error } = await sb.from("purchase_line_record_allocations").select("line_id, maintenance_record_id").in("line_id", c)
    if (error) break
    for (const a of (data || []) as { line_id: string; maintenance_record_id: string }[]) {
      const arr = allocRecordsByLine.get(a.line_id) || []
      arr.push(a.maintenance_record_id)
      allocRecordsByLine.set(a.line_id, arr)
    }
  }
  const recordIds = new Set<string>()
  for (const r of reqs) if (r.maintenance_record_id) recordIds.add(r.maintenance_record_id)
  for (const l of rootLines) if (l.maintenance_record_id) recordIds.add(l.maintenance_record_id)
  for (const arr of allocRecordsByLine.values()) arr.forEach((id) => recordIds.add(id))
  const maBb = new Map<string, string>()
  for (const c of chunks([...recordIds], 200)) {
    const { data } = await sb.from("maintenance_records").select("id, ma_bb").in("id", c)
    for (const r of (data || []) as { id: string; ma_bb: string | null }[]) maBb.set(r.id, r.ma_bb || "(chưa có mã)")
  }

  // Ngày duyệt = lượt ký cuối.
  const approvedAt = new Map<string, string>()
  const ycIds = reqs.map((r) => r.yeu_cau_ky_id).filter((v): v is string => !!v)
  for (const c of chunks(ycIds, 200)) {
    const { data } = await sb.from("nguoi_ky").select("yeu_cau_id, ky_luc, trang_thai").in("yeu_cau_id", c).eq("trang_thai", "da_ky")
    for (const s of (data || []) as { yeu_cau_id: string; ky_luc: string | null }[]) {
      if (!s.ky_luc) continue
      const prev = approvedAt.get(s.yeu_cau_id)
      if (!prev || s.ky_luc > prev) approvedAt.set(s.yeu_cau_id, s.ky_luc)
    }
  }
  const approvalDate = (r: ReqRow): string | null => {
    const done = ["da_duyet", "dang_mua", "hoan_tat", "dong"].includes(r.trang_thai)
    if (!done) return null
    const ts = (r.yeu_cau_ky_id && approvedAt.get(r.yeu_cau_ky_id)) || r.ngay_duyet
    return ts ? getFactoryTodayISO(new Date(ts)) : null
  }

  const out: PurchaseStatsRow[] = []
  for (const r of reqs) {
    const eff = effByReq.get(r.id) || []
    const kind = purchaseRequestKind(eff.map((e) => e.item_id), serviceIds)
    if (f.kinds.length && !f.kinds.includes(kind)) continue
    const nguonChi = r.nguon_chi || "NMCB"
    const soPhieu = formatSoPhieuFull(r.so, r.nam, nguonChi)
    // Phiếu phòng ban chi trả (không nhập kho): Hoàn tất ⇒ coi như đã mua đủ, thực chi = thành tiền.
    const deptDone = nguonChi !== "NMCB" && r.trang_thai === "hoan_tat"
    const ngayDuyet = approvalDate(r)
    const lapBu = isPurchaseBackdated(r)
    for (const e of eff) {
      const root = rootById.get(e.root_line_id)
      const recIds = new Set<string>()
      if (root?.maintenance_record_id) recIds.add(root.maintenance_record_id)
      for (const id of allocRecordsByLine.get(e.root_line_id) || []) recIds.add(id)
      if (!recIds.size && r.maintenance_record_id) recIds.add(r.maintenance_record_id)
      const soLuong = Number(e.so_luong) || 0
      const donGia = Number(e.don_gia) || 0
      out.push({
        requestId: r.id,
        so: r.so,
        nam: r.nam,
        soPhieu,
        ngay: r.ngay,
        ngayDuyet,
        trangThai: r.trang_thai,
        kind,
        boPhan: r.bo_phan,
        nguonChi,
        lineId: e.effective_line_id || `${e.root_line_id}:${e.item_id || ""}`,
        itemId: e.item_id,
        itemCode: e.item_code,
        itemName: e.item_name,
        unit: e.unit,
        laDichVu: !!e.item_id && serviceIds.has(e.item_id),
        soLuong,
        donGia,
        thanhTien: Math.round(soLuong * donGia * 100) / 100,
        loaiTien: r.loai_tien || "USD",
        daMua: deptDone ? soLuong : Number(e.received) || 0,
        thucChi: deptDone ? Math.round(soLuong * donGia * 100) / 100 : Math.round(Math.max(0, thucChiByKey.get(`${e.root_line_id}:${e.item_id || ""}`) ?? thucChiByKey.get(`${e.root_line_id}:`) ?? 0) * 100) / 100,
        bienBan: [...recIds].map((id) => ({ id, ma: maBb.get(id) || "(chưa có mã)" })),
        ghiChu: root?.ghi_chu || null,
        lapBu,
      })
    }
  }
  return { rows: out, rates, factoryName: facRow.name || "", scope: f.scope }
}
