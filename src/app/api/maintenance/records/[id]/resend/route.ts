import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/app/api/account/_lib/security"
import { isoActorHasPermission, isoAuthErrorStatus, resolveIsoActor } from "@/app/api/iso/_lib/iso-actor"
import { cancelSigningRequest } from "@/lib/signing/requests"
import { isMaintenanceRecordTeam } from "@/lib/purchase/server"

export const dynamic = "force-dynamic"

// POST — "Gửi ký lại" biên bản BỊ TRẢ VỀ (GĐ6 kế hoạch khắc phục 2026-11-29).
// Huỷ yêu cầu ký đang trả về (ghi nhat_ky_ky), để client dựng PDF mới từ nội dung đã sửa rồi gọi
// /api/signing/create-request (dấu vân tay du_lieu_hash mới, ký lại từ bước 1). Bắt buộc phải huỷ trước:
// unique index uniq_yeu_cau_ky_active_business_key chặn 2 yêu cầu đang luân chuyển cho cùng biên bản, và
// signField so hash nên yêu cầu cũ không ký tiếp được sau khi đã sửa.
// Quyền: admin, hoặc người tạo / NV phụ trách (isMaintenanceRecordTeam) có maintenance.create — khớp create-request.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await resolveIsoActor(req)
    const { id } = await params
    const factoryId = actor.factoryId

    const { data: record, error: recErr } = await supabaseAdmin
      .from("maintenance_records")
      .select("id, ma_bb, trang_thai")
      .eq("id", id)
      .eq("factory_id", factoryId)
      .maybeSingle()
    if (recErr) return NextResponse.json({ error: recErr.message }, { status: 400 })
    if (!record) return NextResponse.json({ error: "Không tìm thấy biên bản" }, { status: 404 })
    if (record.trang_thai !== "cho_duyet") {
      return NextResponse.json({ error: "Chỉ gửi ký lại được biên bản đang Chờ duyệt." }, { status: 409 })
    }

    if (!actor.isAdmin) {
      const hasCreate = await isoActorHasPermission(actor, ["maintenance.create"])
      if (!hasCreate || !(await isMaintenanceRecordTeam(id, actor.userId))) {
        return NextResponse.json({ error: "Chỉ người tạo hoặc nhân viên phụ trách biên bản mới gửi ký lại được." }, { status: 403 })
      }
    }

    const { data: yeuCau, error: ycErr } = await supabaseAdmin
      .from("yeu_cau_ky")
      .select("id, tra_ve_ly_do")
      .eq("factory_id", factoryId)
      .eq("modun", "maintenance")
      .eq("ban_ghi_id", id)
      .eq("trang_thai", "dang_luan_chuyen")
      .order("tao_luc", { ascending: false })
      .limit(1)
      .maybeSingle()
    if (ycErr) return NextResponse.json({ error: ycErr.message }, { status: 400 })
    if (!yeuCau) return NextResponse.json({ ok: true, cancelled: false })
    if (!String(yeuCau.tra_ve_ly_do || "").trim()) {
      return NextResponse.json({ error: "Yêu cầu ký đang luân chuyển (chưa bị trả về) — không gửi ký lại được." }, { status: 409 })
    }

    await cancelSigningRequest({
      yeuCauId: yeuCau.id as string,
      userId: actor.userId,
      isAdmin: true,
      force: true,
      lyDo: `Gửi ký lại sau khi bị trả về: ${String(yeuCau.tra_ve_ly_do).trim()}`,
      factoryId,
      ip: req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || "",
      thietBi: req.headers.get("user-agent") || "",
    })
    return NextResponse.json({ ok: true, cancelled: true })
  } catch (err) {
    const status = isoAuthErrorStatus(err)
    return NextResponse.json({ error: err instanceof Error ? err.message : "Lỗi server" }, { status: status === 500 ? 400 : status })
  }
}
