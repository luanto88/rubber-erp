import { NextRequest, NextResponse } from "next/server"
import { requireAuthUser, assertAccountActive, isSessionExpiredError } from "@/app/api/account/_lib/security"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { mintSignedFileUrl } from "@/lib/secure-file-url"
import { resolveUserDeptCode } from "@/lib/documents-dept"
import { canViewVanBan } from "@/lib/doc-access/rules"

export const dynamic = "force-dynamic"

// Vá bảo mật 2026-09-20 — mirror `api/iso/documents/[id]/file-url/route.ts` cho module Văn bản
// nội bộ (`van_ban_documents`). Bảng này dùng CHUNG bucket `iso-documents` (không phải bucket
// riêng) nên tự động bị ảnh hưởng khi bucket chuyển private — route này thay thế mọi nơi client
// từng đọc thẳng `file_*_url` (URL public) rồi render `<a href>`/`window.open`.
//
// Quyền xem PHẢI mirror đúng 2 lớp đang thực thi thật (không suy đoán, đã đọc trực tiếp
// `supabase/migrations/20260914_van_ban_che_do_xem.sql` + `api/documents/search/route.ts`):
//   1. RLS SELECT của `van_ban_documents` (nguồn sự thật): factory khớp, và
//      `che_do_xem <> 'gioi_han'` HOẶC là người soạn thảo/phê duyệt/tạo/admin HOẶC
//      `van_ban_is_participant()` (SECURITY DEFINER — gọi qua RPC, KHÔNG tự viết lại logic
//      quét `thu_tu_ky_json` bằng tay, tránh trôi lệch với hàm SQL).
//   2. Quyền app-level `documents.view` — không nằm trong RLS, chỉ có ở tầng ứng dụng (mirror
//      `search/route.ts` dòng ~42-64).
//
// Cập nhật 2026-12-15 (quy tắc thống nhất src/lib/doc-access/rules.ts `canViewVanBan`): RLS SELECT từ 20260915/20260916
// đã giới hạn văn bản CÔNG KHAI theo phòng ban, 20261277 thêm Ban TGĐ — route này khớp đúng RLS: admin | Ban TGĐ |
// tham gia / được phân phối | (công khai ⇒ cùng phòng ban). Trước đây công khai chỉ đòi cùng nhà máy ⇒ người phòng khác
// tải được file qua UUID dù danh sách không hiện.

const BUCKET = "iso-documents"

type DocRow = {
  id: string
  factory_id: string
  che_do_xem: string
  phong_ban: string | null
  ten_van_ban: string
  ma_van_ban: string | null
  created_by: string | null
  soan_thao_user_id: string | null
  phe_duyet_user_id: string | null
  file_goc_url: string | null
  file_signed_pdf_url: string | null
  file_signed_office_url: string | null
}

/** Mirror `fetchPermissionCodesForUser()` (src/lib/auth.ts) bằng service role — không import
 * trực tiếp vì module đó kéo theo Supabase browser client. */
async function fetchPermissionCodesServerSide(
  admin: ReturnType<typeof getSupabaseAdmin>,
  userId: string,
  role: string,
): Promise<Set<string>> {
  const codes = new Set<string>()

  const { data: directRows, error: directErr } = await admin
    .from("user_permissions")
    .select("permission_code")
    .eq("user_id", userId)
    .eq("granted", true)
  if (directErr) throw directErr
  for (const row of directRows || []) {
    if (row.permission_code) codes.add(row.permission_code as string)
  }
  if (codes.size > 0) return codes

  const { data: roleRows, error: roleErr } = await admin
    .from("role_permissions")
    .select("permission_code")
    .eq("role", role)
  if (roleErr) throw roleErr
  for (const row of roleRows || []) {
    if (row.permission_code) codes.add(row.permission_code as string)
  }
  return codes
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
      .from("van_ban_documents")
      .select("id, factory_id, che_do_xem, phong_ban, ten_van_ban, ma_van_ban, created_by, soan_thao_user_id, phe_duyet_user_id, file_goc_url, file_signed_pdf_url, file_signed_office_url")
      .eq("id", id)
      .maybeSingle()
    if (error) {
      return NextResponse.json({ error: "Không đọc được văn bản" }, { status: 500 })
    }
    const doc = data as DocRow | null
    if (!doc) {
      return NextResponse.json({ error: "Không tìm thấy văn bản này" }, { status: 404 })
    }
    if (doc.factory_id !== profile.factory_id) {
      return NextResponse.json({ error: "Không có quyền xem văn bản này" }, { status: 403 })
    }

    const isAdmin = profile.role === "admin"
    const permCodes = isAdmin ? new Set<string>() : await fetchPermissionCodesServerSide(admin, authUser.id, profile.role)
    if (!isAdmin && !permCodes.has("documents.view")) {
      return NextResponse.json({ error: "Bạn không có quyền xem văn bản nội bộ" }, { status: 403 })
    }

    if (!isAdmin) {
      const isDirectOwner =
        doc.created_by === authUser.id ||
        doc.soan_thao_user_id === authUser.id ||
        doc.phe_duyet_user_id === authUser.id
      const [partRes, topRes, profRes] = await Promise.all([
        isDirectOwner
          ? Promise.resolve({ data: true })
          : admin.rpc("van_ban_is_participant", { p_doc_id: id, p_user_id: authUser.id }),
        admin.rpc("doc_viewer_is_top_board", { p_user_id: authUser.id }),
        admin.from("profiles").select("department, department_id").eq("id", authUser.id).maybeSingle(),
      ])
      const deptCode = profRes.data
        ? await resolveUserDeptCode(admin, {
            department: (profRes.data.department as string | null) ?? null,
            department_id: (profRes.data.department_id as string | null) ?? null,
          })
        : null
      const allowed = canViewVanBan(
        {
          che_do_xem: doc.che_do_xem,
          phong_ban: doc.phong_ban,
          // van_ban_is_participant() gồm cả người được phân phối.
          distributed: partRes.data === true,
        },
        { userId: authUser.id, isAdmin, deptCode, isTopBoard: topRes.data === true },
      )
      if (!allowed) {
        return NextResponse.json(
          {
            error:
              doc.che_do_xem === "gioi_han"
                ? "Văn bản này ở chế độ giới hạn — bạn không thuộc danh sách được xem"
                : "Văn bản thuộc phòng ban khác và chưa được phân phối cho bạn",
          },
          { status: 403 },
        )
      }
    }

    const sourceUrl = doc.file_signed_pdf_url || doc.file_signed_office_url || doc.file_goc_url
    if (!sourceUrl) {
      return NextResponse.json({ error: "Văn bản chưa có file" }, { status: 404 })
    }

    const isDownload = req.nextUrl.searchParams.get("download") === "1"
    const downloadName = isDownload
      ? (doc.ma_van_ban ? `${doc.ma_van_ban} ${doc.ten_van_ban}` : doc.ten_van_ban)
      : undefined

    const url = await mintSignedFileUrl(sourceUrl, { bucket: BUCKET, downloadName })
    if (!url) {
      return NextResponse.json({ error: "Không tạo được đường dẫn file — file có thể đã bị xoá khỏi kho lưu trữ" }, { status: 500 })
    }

    // Tự động ghi nhận mốc Đã tải (và Đã xem nếu chưa có) cho người nhận phân phối — không để lỗi tracking chặn tải file.
    if (isDownload) {
      try {
        const { data: recRows } = await admin
          .from("van_ban_distribution_recipients")
          .select("id, first_viewed_at, first_downloaded_at")
          .eq("van_ban_document_id", id)
          .eq("recipient_user_id", authUser.id)
        const now = new Date().toISOString()
        for (const r of (recRows || []) as Array<{ id: string; first_viewed_at: string | null; first_downloaded_at: string | null }>) {
          const patch: Record<string, string> = {}
          if (!r.first_viewed_at) patch.first_viewed_at = now
          if (!r.first_downloaded_at) patch.first_downloaded_at = now
          if (Object.keys(patch).length > 0) {
            await admin.from("van_ban_distribution_recipients").update(patch).eq("id", r.id)
          }
        }
      } catch { /* ignore tracking failure */ }
    }

    return NextResponse.json({ url })
  } catch (err) {
    const status = isSessionExpiredError(err) ? 401 : 500
    return NextResponse.json({ error: err instanceof Error ? err.message : "Lỗi server" }, { status })
  }
}
