import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/app/api/account/_lib/security"
import { resolveIsoActor, isoActorHasPermission, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { insertPurchaseLog, isMaintenanceRecordTeam } from "@/lib/purchase/server"
import { syncMaintenanceExtPricesSafe } from "@/lib/maintenance-ext-price"
import { formatSoPhieu, isFactoryFunding } from "@/lib/purchase/types"

export const dynamic = "force-dynamic"

// 20261243 — Phiếu đề nghị do PHÒNG BAN KHÁC Nhà máy chi trả (nguon_chi ≠ NMCB): không ký số, không nhập kho.
// POST { action: "complete" }            — Nháp → Hoàn tất (người đề nghị / nhóm phụ trách biên bản có purchase.create, admin).
// POST { action: "reopen", lyDo }         — Hoàn tất → Nháp (chỉ admin, lý do bắt buộc); chặn khi biên bản gắn phiếu đã gửi ký.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await resolveIsoActor(req)
    const { id } = await params
    const body = (await req.json().catch(() => ({}))) as { action?: string; lyDo?: string }
    const { data: row } = await supabaseAdmin
      .from("purchase_requests")
      .select("id, so, nam, trang_thai, nguon_chi, loai, nguoi_de_nghi_id, maintenance_record_id")
      .eq("id", id)
      .eq("factory_id", actor.factoryId)
      .maybeSingle()
    if (!row) return NextResponse.json({ error: "Không tìm thấy phiếu" }, { status: 404 })
    const r = row as {
      id: string; so: number; nam: number; trang_thai: string; nguon_chi: string | null; loai: string
      nguoi_de_nghi_id: string; maintenance_record_id: string | null
    }
    if (isFactoryFunding(r.nguon_chi)) {
      return NextResponse.json({ error: "Phiếu Nhà máy đi qua ký duyệt — không hoàn tất trực tiếp được" }, { status: 409 })
    }
    const so = formatSoPhieu(r.so, r.nguon_chi)
    const { data: lines } = await supabaseAdmin
      .from("purchase_request_lines")
      .select("id, maintenance_record_id, don_gia")
      .eq("request_id", id)
    const lineRows = (lines || []) as { id: string; maintenance_record_id: string | null; don_gia: number | null }[]

    if (body.action === "complete") {
      const isOwner = r.nguoi_de_nghi_id === actor.userId
      const isTeam = !isOwner && (await isMaintenanceRecordTeam(r.maintenance_record_id, actor.userId))
      const hasCreate = await isoActorHasPermission(actor, ["purchase.create"])
      if (!actor.isAdmin && !((isOwner || isTeam) && hasCreate)) {
        return NextResponse.json({ error: "Chỉ người đề nghị, nhóm phụ trách biên bản hoặc admin được hoàn tất phiếu" }, { status: 403 })
      }
      if (r.trang_thai !== "nhap") return NextResponse.json({ error: `Phiếu ${so} không ở trạng thái Nháp` }, { status: 409 })
      if (!lineRows.length) return NextResponse.json({ error: "Phiếu chưa có dòng vật tư" }, { status: 400 })
      if (lineRows.some((l) => !(Number(l.don_gia) > 0))) {
        return NextResponse.json({ error: "Còn dòng chưa có đơn giá — sửa phiếu nhập đơn giá trước khi hoàn tất" }, { status: 400 })
      }
      const { data: upd, error } = await supabaseAdmin
        .from("purchase_requests")
        .update({ trang_thai: "hoan_tat", ngay_duyet: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq("id", id)
        .eq("trang_thai", "nhap")
        .select("id")
      if (error) return NextResponse.json({ error: error.message }, { status: 400 })
      if (!upd?.length) return NextResponse.json({ error: "Phiếu vừa đổi trạng thái — tải lại trang" }, { status: 409 })
      await insertPurchaseLog({ requestId: id, factoryId: actor.factoryId, userId: actor.userId, hanhDong: "hoan_tat_phong_ban", noiDung: `Hoàn tất phiếu ${so} (không ký số)` })
      await syncMaintenanceExtPricesSafe(actor.factoryId, [r.maintenance_record_id, ...lineRows.map((l) => l.maintenance_record_id)])
      return NextResponse.json({ ok: true })
    }

    if (body.action === "reopen") {
      if (!actor.isAdmin) return NextResponse.json({ error: "Chỉ admin được mở lại phiếu đã hoàn tất" }, { status: 403 })
      const lyDo = String(body.lyDo || "").trim()
      if (!lyDo) return NextResponse.json({ error: "Nhập lý do mở lại" }, { status: 400 })
      if (r.trang_thai !== "hoan_tat") return NextResponse.json({ error: `Phiếu ${so} chưa hoàn tất` }, { status: 409 })
      // Biên bản đã dùng phiếu này mà đang / đã gửi ký ⇒ không mở lại (số liệu biên bản đã chốt theo phiếu).
      const { data: allocs } = await supabaseAdmin
        .from("purchase_line_record_allocations")
        .select("maintenance_record_id")
        .eq("request_id", id)
      const recIds = [
        ...new Set(
          [
            r.maintenance_record_id,
            ...lineRows.map((l) => l.maintenance_record_id),
            ...((allocs || []) as { maintenance_record_id: string }[]).map((a) => a.maintenance_record_id),
          ].filter((v): v is string => !!v),
        ),
      ]
      if (recIds.length) {
        const { data: yc } = await supabaseAdmin
          .from("yeu_cau_ky")
          .select("ma_ho_so")
          .eq("factory_id", actor.factoryId)
          .eq("modun", "maintenance")
          .in("ban_ghi_id", recIds)
          .in("trang_thai", ["dang_luan_chuyen", "hoan_tat"])
        if (yc?.length) {
          return NextResponse.json(
            { error: `Biên bản ${(yc as { ma_ho_so: string | null }[]).map((y) => y.ma_ho_so || "?").join(", ")} đã gửi ký theo phiếu này — huỷ yêu cầu ký biên bản trước` },
            { status: 409 },
          )
        }
      }
      const { error } = await supabaseAdmin
        .from("purchase_requests")
        .update({ trang_thai: "nhap", ngay_duyet: null, updated_at: new Date().toISOString() })
        .eq("id", id)
        .eq("trang_thai", "hoan_tat")
      if (error) return NextResponse.json({ error: error.message }, { status: 400 })
      await insertPurchaseLog({ requestId: id, factoryId: actor.factoryId, userId: actor.userId, hanhDong: "mo_lai_phong_ban", noiDung: `Mở lại về Nháp: ${lyDo}` })
      await syncMaintenanceExtPricesSafe(actor.factoryId, recIds)
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: "Thao tác không hợp lệ" }, { status: 400 })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Lỗi server" }, { status: isoAuthErrorStatus(err) })
  }
}
