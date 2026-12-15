import { NextRequest, NextResponse } from "next/server"
import { requireAuthUser, assertAccountActive, isSessionExpiredError } from "@/app/api/account/_lib/security"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { mintSignedFileUrl } from "@/lib/secure-file-url"
import {
  canActorViewFormInstance,
  FORM_INSTANCE_ACCESS_COLS,
  type FormInstanceAccessRow,
} from "@/app/api/iso/_lib/form-instance-access"

export const dynamic = "force-dynamic"

// Vá bảo mật 2026-09-20 — mirror `api/iso/documents/[id]/file-url/route.ts` cho module "Thực
// hiện hồ sơ ISO" (`iso_form_instances`). Bucket `iso-documents` dùng chung, sẽ chuyển private.
//
// Khác `iso_documents`: module này KHÔNG có khái niệm `het_hieu_luc`/quyền xem riêng — RLS
// SELECT (`20260908_iso_form_instances_rls_hardening.sql`) và toàn bộ UI hiện hành
// (`iso/forms/page.tsx`, `iso/forms/[id]/page.tsx`) đều KHÔNG có bất kỳ `hasPermission()` nào
// gate việc xem — chỉ cần cùng `factory_id`. Route này giữ đúng phạm vi đó, không tự thêm
// permission mới (sẽ là thay đổi hành vi ngoài phạm vi vá lỗ hổng URL).
//
// `draft_file_url` luôn được ghi đồng bộ vào DB ngay trong `handleUpload()` (không có bước
// "Lưu" tách rời như `iso_documents`) — nên KHÔNG có race condition "vừa upload nhưng DB chưa
// kịp cập nhật" như ở route kia, route này không cần bước "persist trước khi mint".

const BUCKET = "iso-documents"

type InstanceRow = {
  id: string
  factory_id: string
  trang_thai: string
  tieu_de: string
  draft_file_url: string | null
  draft_file_type: string | null
  final_pdf_url: string | null
  final_office_url: string | null
  soan_thao_signed_url: string | null
}

/** Mirror đúng biến `fileUrl` tính trong `iso/forms/[id]/page.tsx`. */
function resolveSourceUrl(inst: InstanceRow): string | null {
  const isEditable = inst.trang_thai === "draft" || inst.trang_thai === "tra_ve"
  if (isEditable) return inst.draft_file_url
  return inst.final_pdf_url || inst.final_office_url || inst.soan_thao_signed_url || inst.draft_file_url
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const authUser = await requireAuthUser(req)
    await assertAccountActive(authUser.id)

    const admin = getSupabaseAdmin()

    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("factory_id, role")
      .eq("id", authUser.id)
      .maybeSingle()
    if (profileError || !profile?.factory_id) {
      return NextResponse.json({ error: "Tài khoản chưa gắn nhà máy" }, { status: 403 })
    }

    const { id } = await params

    const { data, error } = await admin
      .from("iso_form_instances")
      .select(`trang_thai, tieu_de, draft_file_url, draft_file_type, final_pdf_url, final_office_url, soan_thao_signed_url, ${FORM_INSTANCE_ACCESS_COLS}`)
      .eq("id", id)
      .maybeSingle()
    if (error) {
      return NextResponse.json({ error: "Không đọc được hồ sơ" }, { status: 500 })
    }
    const inst = data as (InstanceRow & { template_doc_id?: string | null }) | null
    if (!inst) {
      return NextResponse.json({ error: "Không tìm thấy hồ sơ này" }, { status: 404 })
    }
    // Quy tắc thống nhất (2026-12-15): tham gia | cùng phòng | được phân phối | toàn nhà máy.
    const actor = {
      userId: authUser.id,
      factoryId: profile.factory_id as string,
      role: (profile.role as string) || "",
      isAdmin: profile.role === "admin",
    }
    if (!(await canActorViewFormInstance(actor, inst as unknown as FormInstanceAccessRow))) {
      return NextResponse.json({ error: "Không có quyền xem hồ sơ này" }, { status: 403 })
    }

    const sourceUrl = resolveSourceUrl(inst)
    if (!sourceUrl) {
      return NextResponse.json({ error: "Hồ sơ chưa có file" }, { status: 404 })
    }

    let docCode: string | null = null
    if (inst.template_doc_id) {
      const { data: docData } = await admin
        .from("iso_documents")
        .select("ma_tai_lieu")
        .eq("id", inst.template_doc_id)
        .maybeSingle()
      docCode = docData?.ma_tai_lieu ?? null
    }

    const fileTitle = (inst.tieu_de || "ho_so").trim()
    const fullBaseName = docCode ? `${docCode} - ${fileTitle}` : fileTitle
    const isDownload = req.nextUrl.searchParams.get("download") === "1"
    const downloadName = isDownload ? fullBaseName : undefined

    const url = await mintSignedFileUrl(sourceUrl, { bucket: BUCKET, downloadName })
    if (!url) {
      return NextResponse.json({ error: "Không tạo được đường dẫn file — file có thể đã bị xoá khỏi kho lưu trữ" }, { status: 500 })
    }

    // Tự động ghi nhận mốc đã tải (và đã xem nếu chưa có) cho người nhận phân phối hồ sơ ISO.
    if (isDownload) {
      try {
        const { data: rec } = await admin
          .from("iso_distribution_recipients")
          .select("id, first_viewed_at, first_downloaded_at")
          .eq("iso_form_instance_id", id)
          .eq("recipient_user_id", authUser.id)
          .eq("factory_id", profile.factory_id)
          .order("created_at", { ascending: true })
          .limit(1)
          .maybeSingle()
        if (rec) {
          const now = new Date().toISOString()
          const patch: Record<string, string> = {}
          if (!rec.first_downloaded_at) patch.first_downloaded_at = now
          if (!rec.first_viewed_at) patch.first_viewed_at = now
          if (Object.keys(patch).length > 0) {
            await admin.from("iso_distribution_recipients").update(patch).eq("id", rec.id)
          }
        }
      } catch {
        /* best-effort tracking */
      }
    }

    return NextResponse.json({ url })
  } catch (err) {
    const status = isSessionExpiredError(err) ? 401 : 500
    return NextResponse.json({ error: err instanceof Error ? err.message : "Lỗi server" }, { status })
  }
}
