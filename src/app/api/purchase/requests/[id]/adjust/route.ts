import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/app/api/account/_lib/security"
import { resolveIsoActor, isoActorHasPermission, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { findPendingAdjustment, insertPurchaseLog, loadEffectiveLines } from "@/lib/purchase/server"
import { checkPurchaseItemChange } from "@/lib/purchase/item-usage"
import {
  formatSoPhieuFull, isPriceDeviationExceeded, isPurchaseBuying, minIsoDate, priceDeviationPct, type PurchaseStatus,
} from "@/lib/purchase/types"

export const dynamic = "force-dynamic"

// POST — Lập PHIẾU ĐIỀU CHỈNH cho phiếu gốc đã duyệt (đổi mã vật tư / đơn giá lệch > 10% / giảm SL).
// Phiếu gốc KHÔNG bao giờ bị sửa: phiếu điều chỉnh là 1 phiếu mới (số mới, loai = 'dieu_chinh'),
// mỗi dòng trỏ dòng gốc qua parent_line_id và chụp lại thông số "trước điều chỉnh". Ký lại đủ 3 bước
// (gửi ký bằng route submit chung); duyệt xong mới được nhập kho theo thông số mới.
// Đợt 2 GĐ3: người đề nghị HOẶC admin; phiếu Đã duyệt / Đang mua / Hoàn tất / Đóng. Cho TĂNG / giảm SL
// (≥ đã nhập, ≥ phân bổ biên bản); tăng SL phiếu Đóng / Hoàn tất ⇒ duyệt xong mở lại mua tiếp. Đổi mã dòng ĐÃ nhập
// kho ⇒ duyệt xong tạo cặp phiếu điều chỉnh tồn (RPC purchase_apply_item_change) — cần đủ tồn mã cũ, kiểm ở đây
// và lúc ký bước cuối. Đổi giá ⇒ áp cho mọi lần nhập / gia công của dòng (purchase_apply_line_price).

type Body = {
  lyDo: string
  lines: { parentLineId: string; itemId: string; soLuong: number; donGia: number; ghiChu?: string | null }[]
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await resolveIsoActor(req)
    const { id } = await params
    const body = (await req.json()) as Body
    const lyDo = String(body.lyDo || "").trim()
    if (!lyDo) return NextResponse.json({ error: "Bắt buộc nhập lý do điều chỉnh" }, { status: 400 })
    if (!(await isoActorHasPermission(actor, ["purchase.create"]))) {
      return NextResponse.json({ error: "Bạn không có quyền lập đề nghị mua vật tư" }, { status: 403 })
    }

    const { data: parent } = await supabaseAdmin
      .from("purchase_requests")
      .select("id, factory_id, so, nam, loai, nguoi_de_nghi_id, nguoi_de_nghi_ten, giam_doc_user_id, ke_toan_user_id, trang_thai, loai_tien, bo_phan")
      .eq("id", id)
      .eq("factory_id", actor.factoryId)
      .maybeSingle()
    if (!parent) return NextResponse.json({ error: "Không tìm thấy phiếu" }, { status: 404 })
    if (parent.loai !== "goc") return NextResponse.json({ error: "Chỉ điều chỉnh được phiếu đề nghị gốc" }, { status: 400 })
    if (parent.nguoi_de_nghi_id !== actor.userId && !actor.isAdmin) {
      return NextResponse.json({ error: "Chỉ người đề nghị hoặc admin được lập phiếu điều chỉnh" }, { status: 403 })
    }
    const parentClosedOrDone = parent.trang_thai === "hoan_tat" || parent.trang_thai === "dong"
    if (!isPurchaseBuying(parent.trang_thai as PurchaseStatus) && !parentClosedOrDone) {
      return NextResponse.json({ error: "Chỉ điều chỉnh được phiếu đã duyệt / đang mua / hoàn tất / đóng" }, { status: 409 })
    }
    const pending = await findPendingAdjustment(id)
    if (pending) {
      return NextResponse.json({ error: `Đang có phiếu điều chỉnh ${formatSoPhieuFull(pending.so, pending.nam)} chưa duyệt — xử lý xong phiếu đó trước` }, { status: 409 })
    }

    const input = Array.isArray(body.lines) ? body.lines : []
    if (!input.length) return NextResponse.json({ error: "Chọn ít nhất 1 dòng cần điều chỉnh" }, { status: 400 })

    const effective = await loadEffectiveLines(id)
    const effById = new Map(effective.map((e) => [e.root_line_id, e]))
    // Mục đích + ảnh lấy từ dòng GỐC (parent_line_id = root_line_id) — điều chỉnh không có mục đích riêng.
    const { data: rootLines } = await supabaseAdmin
      .from("purchase_request_lines")
      .select("id, muc_dich, image_urls, mua_tai, ngay_co_hang, ngay_can_hang, maintenance_record_id")
      .eq("request_id", id)
    type RootLine = {
      id: string; muc_dich: string | null; image_urls: string[] | null
      mua_tai: string | null; ngay_co_hang: string | null; ngay_can_hang: string | null
      maintenance_record_id: string | null
    }
    const rootById = new Map(((rootLines || []) as RootLine[]).map((r) => [r.id, r]))
    // SL đã phân bổ cho biên bản bảo trì theo dòng gốc (bảng chưa có ⇒ rỗng).
    const { data: allocRows } = await supabaseAdmin
      .from("purchase_line_record_allocations").select("line_id, so_luong").eq("request_id", id)
    const allocatedByLine = new Map<string, number>()
    for (const a of (allocRows || []) as { line_id: string; so_luong: number }[]) {
      allocatedByLine.set(a.line_id, (allocatedByLine.get(a.line_id) || 0) + (Number(a.so_luong) || 0))
    }
    const itemIds = [...new Set(input.map((l) => l.itemId).filter(Boolean))]
    const { data: itemRows } = await supabaseAdmin
      .from("inventory_items").select("id, code, name, unit, la_dich_vu").eq("factory_id", actor.factoryId).in("id", itemIds.length ? itemIds : ["00000000-0000-0000-0000-000000000000"])
    const itemById = new Map(((itemRows || []) as { id: string; code: string; name: string; unit: string | null; la_dich_vu: boolean | null }[]).map((i) => [i.id, i]))
    const warnings: string[] = []

    const errors: string[] = []
    const seen = new Set<string>()
    const rows = input.map((l, i) => {
      const n = i + 1
      const eff = effById.get(l.parentLineId)
      const item = itemById.get(l.itemId)
      const soLuong = Number(l.soLuong)
      const donGia = Number(l.donGia)
      if (!eff) { errors.push(`Dòng ${n}: không thuộc phiếu gốc`); return null }
      if (seen.has(l.parentLineId)) errors.push(`Dòng ${n}: bị lặp`)
      seen.add(l.parentLineId)
      if (!item) { errors.push(`Dòng ${n}: vật tư không có trong danh mục kho`); return null }
      if (!(soLuong > 0)) errors.push(`Dòng ${n}: số lượng phải > 0`)
      if (soLuong < eff.received) errors.push(`Dòng ${n}: số lượng duyệt mới (${soLuong}) không được nhỏ hơn số đã nhập (${eff.received})`)
      const allocated = allocatedByLine.get(l.parentLineId) || 0
      if (allocated > 0 && soLuong < allocated) {
        errors.push(`Dòng ${n}: đã phân bổ ${allocated} cho biên bản bảo trì — số lượng mới không được nhỏ hơn (gỡ bớt phân bổ trước)`)
      }
      if (allocated > 0 && item.id !== eff.item_id) {
        errors.push(`Dòng ${n}: đã phân bổ cho biên bản bảo trì — không đổi mã được (gỡ phân bổ trước)`)
      }
      if (!(donGia >= 0)) errors.push(`Dòng ${n}: đơn giá không hợp lệ`)
      if (item.id === eff.item_id && soLuong === eff.so_luong && donGia === eff.don_gia) {
        errors.push(`Dòng ${n}: không có gì thay đổi`)
      }
      const pct = priceDeviationPct(donGia, eff.don_gia)
      return {
        factory_id: actor.factoryId,
        sort_order: i,
        item_id: item.id,
        item_code: item.code,
        item_name: item.name,
        unit: item.unit,
        so_luong: soLuong,
        don_gia: donGia,
        thanh_tien: Math.round(soLuong * donGia * 100) / 100,
        muc_dich: rootById.get(l.parentLineId)?.muc_dich ?? null,
        image_urls: rootById.get(l.parentLineId)?.image_urls ?? [],
        mua_tai: rootById.get(l.parentLineId)?.mua_tai ?? null,
        ngay_co_hang: rootById.get(l.parentLineId)?.ngay_co_hang ?? null,
        ngay_can_hang: rootById.get(l.parentLineId)?.ngay_can_hang ?? null,
        maintenance_record_id: rootById.get(l.parentLineId)?.maintenance_record_id ?? null,
        ghi_chu: l.ghiChu?.trim() || null,
        gia_goi_y: eff.don_gia,
        nguon_gia_goi_y: "gia_duyet_truoc",
        lech_gia_pct: pct === null ? null : Math.round(pct * 10) / 10,
        ly_do_lech_gia: isPriceDeviationExceeded(pct) ? lyDo : null,
        la_vat_tu_moi: false,
        parent_line_id: l.parentLineId,
        truoc_item_id: eff.item_id,
        truoc_item_code: eff.item_code,
        truoc_item_name: eff.item_name,
        truoc_so_luong: eff.so_luong,
        truoc_don_gia: eff.don_gia,
      }
    })
    // Đổi mã: vật tư ↔ dịch vụ bị chặn; dòng đã nhập kho cần đủ tồn mã cũ (cặp phiếu điều chỉnh khi duyệt).
    for (const [i, l] of input.entries()) {
      const eff = effById.get(l.parentLineId)
      if (!eff || !eff.item_id || eff.item_id === l.itemId || !itemById.get(l.itemId)) continue
      const chk = await checkPurchaseItemChange(actor.factoryId, l.parentLineId, eff.item_id, l.itemId)
      for (const p of chk.problems) errors.push(`Dòng ${i + 1}: ${p}`)
      for (const w of chk.warnings) warnings.push(`Dòng ${i + 1}: ${w}`)
    }
    if (errors.length) return NextResponse.json({ error: errors.join("\n") }, { status: 400 })

    // Admin lập hộ ⇒ admin đứng tên phiếu điều chỉnh (tên khớp người đề nghị).
    const { data: me } = await supabaseAdmin.from("profiles").select("full_name, username").eq("id", actor.userId).maybeSingle()
    const myName = ((me as { full_name: string | null; username: string | null } | null)?.full_name
      || (me as { username: string | null } | null)?.username || "") as string

    const ngay = getFactoryTodayISO()
    const nam = Number(ngay.slice(0, 4))
    const { data: so, error: soErr } = await supabaseAdmin.rpc("get_next_purchase_so", { p_factory_id: actor.factoryId, p_nam: nam })
    if (soErr || !so) return NextResponse.json({ error: soErr?.message || "Không cấp được số phiếu" }, { status: 500 })

    const lineRows = rows.filter(Boolean) as NonNullable<(typeof rows)[number]>[]
    const { data: created, error: insErr } = await supabaseAdmin
      .from("purchase_requests")
      .insert({
        factory_id: actor.factoryId,
        nam,
        so,
        ngay,
        loai: "dieu_chinh",
        parent_request_id: id,
        ly_do_dieu_chinh: lyDo,
        nguoi_de_nghi_id: actor.userId,
        nguoi_de_nghi_ten: myName || parent.nguoi_de_nghi_ten,
        giam_doc_user_id: parent.giam_doc_user_id,
        ke_toan_user_id: parent.ke_toan_user_id,
        loai_tien: parent.loai_tien,
        bo_phan: parent.bo_phan ?? null,
        ngay_can_hang: minIsoDate(lineRows.map((l) => l.ngay_can_hang)),
        tong_tien: lineRows.reduce((s, l) => s + l.thanh_tien, 0),
        ghi_chu: `Điều chỉnh phiếu ${formatSoPhieuFull(parent.so, parent.nam)}`,
        trang_thai: "nhap",
        created_by: actor.userId,
      })
      .select("id")
      .single()
    if (insErr || !created) return NextResponse.json({ error: insErr?.message || "Không tạo được phiếu điều chỉnh" }, { status: 400 })
    const adjId = created.id as string

    const { error: lineErr } = await supabaseAdmin
      .from("purchase_request_lines")
      .insert(lineRows.map((l) => ({ ...l, request_id: adjId })))
    if (lineErr) {
      // Không để phiếu điều chỉnh rỗng chặn các lần điều chỉnh sau — huỷ luôn (số vẫn giữ).
      await supabaseAdmin.from("purchase_requests").update({ trang_thai: "huy", ly_do_huy: `Lỗi tạo dòng: ${lineErr.message}` }).eq("id", adjId)
      return NextResponse.json({ error: lineErr.message }, { status: 400 })
    }

    await insertPurchaseLog({ requestId: adjId, factoryId: actor.factoryId, userId: actor.userId, hanhDong: "tao_dieu_chinh", noiDung: lyDo })
    await insertPurchaseLog({
      requestId: id, factoryId: actor.factoryId, userId: actor.userId, hanhDong: "lap_dieu_chinh",
      noiDung: `Phiếu điều chỉnh ${formatSoPhieuFull(so as number, nam)}${parent.nguoi_de_nghi_id !== actor.userId ? " (admin lập hộ)" : ""}: ${lyDo}`,
    })

    return NextResponse.json({ id: adjId, warnings })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Lỗi server" }, { status: isoAuthErrorStatus(err) === 500 ? 400 : isoAuthErrorStatus(err) })
  }
}
