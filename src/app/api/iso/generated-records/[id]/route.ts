import { NextRequest, NextResponse } from "next/server"
import { resolveIsoActor, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { canSeeGeneratedRow, resolveGeneratedAccess, decorateGeneratedRows, loadGeneratedRow, canDistributeGeneratedRow } from "../_lib"
import { isIsoGlobalDistributor } from "@/app/api/iso/distribute/_auth"

export const dynamic = "force-dynamic"

// GET — chi tiết 1 phiếu hệ thống (GĐ5): dòng sổ + biểu mẫu ISO đang gắn + phiếu điểm danh nguồn (F01/F02).

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await resolveIsoActor(req)
    const { id } = await params
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Mã không hợp lệ" }, { status: 400 })
    const row = await loadGeneratedRow(id)
    if (!row || row.factory_id !== actor.factoryId) return NextResponse.json({ error: "Không tìm thấy phiếu" }, { status: 404 })
    const [access, isGlobalDist] = await Promise.all([
      resolveGeneratedAccess(actor),
      isIsoGlobalDistributor(actor),
    ])
    if (!canSeeGeneratedRow(row, actor, access)) {
      return NextResponse.json({ error: "Bạn không có quyền xem phiếu này" }, { status: 403 })
    }
    const [view] = await decorateGeneratedRows([row], actor)
    const sb = getSupabaseAdmin()
    let template: { id: string; ma_tai_lieu: string | null; ten_tai_lieu: string | null } | null = null
    if (view.iso_document_id) {
      const { data } = await sb.from("iso_documents").select("id, ma_tai_lieu, ten_tai_lieu").eq("id", view.iso_document_id).maybeSingle()
      template = (data as typeof template) ?? null
    }
    let sheetId: string | null = null
    if (row.nguon_table === "attendance_sheet_snapshots") {
      const { data } = await sb.from("attendance_sheet_snapshots").select("sheet_id").eq("id", row.nguon_id).maybeSingle()
      sheetId = (data?.sheet_id as string) ?? null
    }
    let fileKy = false
    if (row.yeu_cau_ky_id) {
      const { data } = await sb.from("yeu_cau_ky").select("file_hien_tai").eq("id", row.yeu_cau_ky_id).maybeSingle()
      fileKy = !!data?.file_hien_tai
    }
    const canDistribute = row.trang_thai === "da_phe_duyet" && canDistributeGeneratedRow(row, actor, access, isGlobalDist)
    return NextResponse.json({ row: view, template, sheetId, fileKy, canDistribute, isAdmin: actor.isAdmin })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Lỗi server" }, { status: isoAuthErrorStatus(err) })
  }
}
