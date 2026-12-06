import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/app/api/account/_lib/security"
import { resolveIsoActor, isoActorHasPermission, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { findPendingAdjustment, insertPurchaseLog, loadEffectiveLines } from "@/lib/purchase/server"
import { checkPurchaseItemChange } from "@/lib/purchase/item-usage"
import { loadFactoryUsdRates, loadItemReferencePrices } from "@/lib/maintenance-ext-price"
import { convertWithRates } from "@/lib/currency"
import {
  formatSoPhieuFull, isPriceDeviationExceeded, isPurchaseBuying, minIsoDate, priceDeviationPct,
  type PurchaseEffectiveLine, type PurchaseStatus,
} from "@/lib/purchase/types"

export const dynamic = "force-dynamic"

// POST — Lập PHIẾU ĐIỀU CHỈNH cho phiếu gốc đã duyệt (đổi mã vật tư / tách dòng / đơn giá lệch > 10% / tăng-giảm SL).
// Phiếu gốc KHÔNG bao giờ bị sửa: phiếu điều chỉnh là 1 phiếu mới (số mới, loai = 'dieu_chinh'),
// mỗi dòng trỏ dòng gốc qua parent_line_id và chụp lại thông số "trước điều chỉnh".
// Phần 2 (2026-12-04): cho phép NHIỀU dòng trong body.lines trỏ cùng parentLineId (tách dòng / đổi mã một phần,
// vd 30 Đá cắt → 10 Đá cắt + 20 Đá mài). Kiểm tồn mã cũ theo đúng phần chuyển sang mã mới (received - keepQty).

type InputLine = { parentLineId: string; itemId: string; soLuong: number; donGia: number; ghiChu?: string | null; lyDoLechGia?: string | null }
type Body = { lyDo: string; lines: InputLine[] }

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
      .select("id, factory_id, so, nam, loai, nguoi_de_nghi_id, nguoi_de_nghi_ten, giam_doc_user_id, ke_toan_user_id, trang_thai, loai_tien, bo_phan, nguon_chi")
      .eq("id", id)
      .eq("factory_id", actor.factoryId)
      .maybeSingle()
    if (!parent) return NextResponse.json({ error: "Không tìm thấy phiếu" }, { status: 404 })
    if (parent.loai !== "goc") return NextResponse.json({ error: "Chỉ điều chỉnh được phiếu đề nghị gốc" }, { status: 400 })
    if (parent.nguon_chi && parent.nguon_chi !== "NMCB") {
      return NextResponse.json({ error: "Phiếu phòng ban chi trả không có phiếu điều chỉnh — admin mở lại về Nháp để sửa" }, { status: 409 })
    }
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
    const effGroupByRoot = new Map<string, PurchaseEffectiveLine[]>()
    for (const e of effective) {
      const arr = effGroupByRoot.get(e.root_line_id) || []
      arr.push(e)
      effGroupByRoot.set(e.root_line_id, arr)
    }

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
      .from("inventory_items").select("id, code, name, unit, la_dich_vu").eq("factory_id", actor.factoryId)
      .in("id", itemIds.length ? itemIds : ["00000000-0000-0000-0000-000000000000"])
    const itemById = new Map(((itemRows || []) as { id: string; code: string; name: string; unit: string | null; la_dich_vu: boolean | null }[]).map((i) => [i.id, i]))

    // Giá tham chiếu của MÃ MỚI (đổi mã / tách sang mã khác): lần mua đã duyệt gần nhất → giá danh mục,
    // quy về loại tiền phiếu gốc. Dòng giữ mã cũ vẫn so với giá duyệt trước.
    const rootItemIds = new Set(effective.map((e) => e.item_id).filter(Boolean) as string[])
    const newItemIds = itemIds.filter((iid) => !rootItemIds.has(iid))
    const refByItem = new Map<string, { value: number; source: "lan_mua_truoc" | "danh_muc" }>()
    if (newItemIds.length) {
      const [refs, rates] = await Promise.all([
        loadItemReferencePrices(actor.factoryId, newItemIds, { excludeRequestId: id }),
        loadFactoryUsdRates(actor.factoryId),
      ])
      const cur = parent.loai_tien || "USD"
      for (const [iid, r] of refs) {
        const v = convertWithRates(r.value, r.loaiTien, cur, rates)
        refByItem.set(iid, { value: cur === "USD" ? Math.round(v * 100) / 100 : Math.round(v), source: r.source })
      }
    }

    // Gom input theo parentLineId (hỗ trợ nhiều dòng con tách từ 1 dòng gốc).
    const inputGroups = new Map<string, { idx: number; line: InputLine }[]>()
    for (let i = 0; i < input.length; i++) {
      const l = input[i]
      const arr = inputGroups.get(l.parentLineId) || []
      arr.push({ idx: i, line: l })
      inputGroups.set(l.parentLineId, arr)
    }

    const errors: string[] = []
    const warnings: string[] = []
    type BuiltRow = {
      factory_id: string; sort_order: number; item_id: string; item_code: string | null; item_name: string
      unit: string | null; so_luong: number; don_gia: number; thanh_tien: number
      muc_dich: string | null; image_urls: string[]; mua_tai: string | null
      ngay_co_hang: string | null; ngay_can_hang: string | null; maintenance_record_id: string | null
      ghi_chu: string | null; gia_goi_y: number | null; nguon_gia_goi_y: string | null; lech_gia_pct: number | null
      ly_do_lech_gia: string | null; la_vat_tu_moi: boolean; parent_line_id: string
      truoc_item_id: string | null; truoc_item_code: string | null; truoc_item_name: string | null
      truoc_so_luong: number; truoc_don_gia: number
    }
    const builtRows: (BuiltRow | null)[] = new Array(input.length).fill(null)

    for (const [parentLineId, group] of inputGroups) {
      const effList = effGroupByRoot.get(parentLineId)
      if (!effList?.length) {
        for (const g of group) errors.push(`Dòng ${g.idx + 1}: không thuộc phiếu gốc`)
        continue
      }
      const rootMeta = rootById.get(parentLineId)
      const seenItems = new Set<string>()
      let totalNewQty = 0
      const newQtyByItem = new Map<string, number>()

      for (const { idx, line: l } of group) {
        const n = idx + 1
        const item = itemById.get(l.itemId)
        const soLuong = Number(l.soLuong)
        const donGia = Number(l.donGia)
        if (!item) { errors.push(`Dòng ${n}: vật tư không có trong danh mục kho`); continue }
        if (seenItems.has(item.id)) errors.push(`Dòng ${n}: trùng mã vật tư "${item.name}" trong cùng nhóm tách dòng`)
        seenItems.add(item.id)
        if (!(soLuong > 0)) errors.push(`Dòng ${n}: số lượng phải > 0`)
        else {
          totalNewQty += soLuong
          newQtyByItem.set(item.id, (newQtyByItem.get(item.id) || 0) + soLuong)
        }
        if (!(donGia >= 0)) errors.push(`Dòng ${n}: đơn giá không hợp lệ`)
      }

      const totalReceived = effList.reduce((s, e) => s + (Number(e.received) || 0), 0)
      if (totalNewQty + 1e-9 < totalReceived) {
        errors.push(
          `Dòng ${group[0].idx + 1}: tổng số lượng duyệt mới (${totalNewQty}) không được nhỏ hơn tổng đã nhập (${totalReceived})`,
        )
      }

      // Phân bổ biên bản bảo trì: phần giữ lại ở mã cũ phải ≥ SL đã phân bổ.
      const allocated = allocatedByLine.get(parentLineId) || 0
      if (allocated > 0) {
        const keepAllocatedOld = effList.reduce((s, e) => s + (e.item_id ? newQtyByItem.get(e.item_id) || 0 : 0), 0)
        if (keepAllocatedOld + 1e-9 < allocated) {
          errors.push(
            `Dòng ${group[0].idx + 1}: đã phân bổ ${allocated} cho biên bản bảo trì — phần giữ lại ở mã cũ (${keepAllocatedOld}) không được nhỏ hơn (gỡ bớt phân bổ trước)`,
          )
        }
      }

      // Kiểm nhóm có thực sự thay đổi không.
      const unchanged =
        group.length === effList.length &&
        effList.every((e) => {
          const match = group.find((g) => g.line.itemId === e.item_id)
          return !!match && Number(match.line.soLuong) === e.so_luong && Number(match.line.donGia) === e.don_gia
        })
      if (unchanged) {
        errors.push(`Dòng ${group[0].idx + 1}: không có gì thay đổi`)
      }

      // Tìm dòng hiệu lực nguồn khi chụp "trước điều chỉnh": cùng mã → chính nó; mã mới tách ra → dòng có SL giảm (hoặc dòng đầu).
      const decreasedSource = effList.find((e) => e.item_id && (newQtyByItem.get(e.item_id) || 0) < e.so_luong) || effList[0]

      for (const { idx, line: l } of group) {
        const item = itemById.get(l.itemId)
        if (!item) continue
        const soLuong = Number(l.soLuong)
        const donGia = Number(l.donGia)
        const sameItemEff = effList.find((e) => e.item_id === item.id)
        const srcEff = sameItemEff || decreasedSource
        const ref = sameItemEff ? null : refByItem.get(item.id) || null
        const giaGoiY = sameItemEff ? srcEff.don_gia : ref?.value ?? null
        const pct = giaGoiY ? priceDeviationPct(donGia, giaGoiY) : null
        const lyDoLech = l.lyDoLechGia?.trim() || ""
        if (!sameItemEff && isPriceDeviationExceeded(pct) && !lyDoLech) {
          errors.push(
            `Dòng ${idx + 1}: đơn giá ${donGia} lệch ${Math.round(pct! * 10) / 10}% so với giá tham chiếu ${giaGoiY} của ${item.code || item.name} — nhập lý do lệch giá`,
          )
          continue
        }
        builtRows[idx] = {
          factory_id: actor.factoryId,
          sort_order: idx,
          item_id: item.id,
          item_code: item.code,
          item_name: item.name,
          unit: item.unit,
          so_luong: soLuong,
          don_gia: donGia,
          thanh_tien: Math.round(soLuong * donGia * 100) / 100,
          muc_dich: rootMeta?.muc_dich ?? null,
          image_urls: rootMeta?.image_urls ?? [],
          mua_tai: rootMeta?.mua_tai ?? null,
          ngay_co_hang: rootMeta?.ngay_co_hang ?? null,
          ngay_can_hang: rootMeta?.ngay_can_hang ?? null,
          maintenance_record_id: rootMeta?.maintenance_record_id ?? null,
          ghi_chu: l.ghiChu?.trim() || null,
          gia_goi_y: giaGoiY ?? null,
          nguon_gia_goi_y: sameItemEff ? "gia_duyet_truoc" : ref ? ref.source : null,
          lech_gia_pct: pct === null ? null : Math.round(pct * 10) / 10,
          ly_do_lech_gia: isPriceDeviationExceeded(pct) ? lyDoLech || lyDo : null,
          la_vat_tu_moi: false,
          parent_line_id: parentLineId,
          truoc_item_id: srcEff.item_id,
          truoc_item_code: srcEff.item_code,
          truoc_item_name: srcEff.item_name,
          truoc_so_luong: srcEff.so_luong,
          truoc_don_gia: srcEff.don_gia,
        }
      }

      // Kiểm đổi mã / tách dòng cho từng mã cũ trong nhóm: chỉ yêu cầu tồn ≥ excess = max(0, received - keepQty).
      const seenProblems = new Set<string>()
      const seenWarnings = new Set<string>()
      for (const eff of effList) {
        if (!eff.item_id) continue
        const keepQty = newQtyByItem.get(eff.item_id) || 0
        const excess = Math.max(0, Math.round((eff.received - keepQty) * 10000) / 10000)
        for (const { idx, line: l } of group) {
          if (!l.itemId || l.itemId === eff.item_id || !itemById.get(l.itemId)) continue
          const chk = await checkPurchaseItemChange(actor.factoryId, parentLineId, eff.item_id, l.itemId, { transferQty: excess })
          for (const p of chk.problems) {
            const key = `${parentLineId}:${p}`
            if (seenProblems.has(key)) continue
            seenProblems.add(key)
            errors.push(`Dòng ${idx + 1}: ${p}`)
          }
          for (const w of chk.warnings) {
            const key = `${parentLineId}:${w}`
            if (seenWarnings.has(key)) continue
            seenWarnings.add(key)
            warnings.push(`Dòng ${idx + 1}: ${w}`)
          }
        }
      }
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

    const lineRows = builtRows.filter(Boolean) as BuiltRow[]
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
