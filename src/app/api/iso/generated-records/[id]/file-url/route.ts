import { NextRequest, NextResponse } from "next/server"
import { resolveIsoActor, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { mintSignedUrlForPath, parseStorageObjectPath } from "@/lib/secure-file-url"
import { mintFileViewUrl } from "@/lib/file-view-token"
import { generatedFileBaseName } from "@/lib/iso/generated-record-types"
import { canSeeGeneratedRow, resolveGeneratedAccess, loadGeneratedRow } from "../../_lib"

export const dynamic = "force-dynamic"

// GET — đường dẫn file của 1 phiếu hệ thống (GĐ5). Có yêu cầu ký F11/F12 đã có file ⇒ file ký hiện tại (bucket
// signing-documents); ngược lại BẢN CỨNG. `?view=1` ⇒ link /api/files/view (giữ tên), `?download=1` ⇒ tải về, không tham số
// ⇒ Signed URL xem (DocViewer). Quyền: như danh sách (route [id]).

const SIGNING_BUCKET = "signing-documents"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await resolveIsoActor(req)
    const { id } = await params
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Mã không hợp lệ" }, { status: 400 })
    const row = await loadGeneratedRow(id)
    if (!row || row.factory_id !== actor.factoryId) return NextResponse.json({ error: "Không tìm thấy phiếu" }, { status: 404 })
    const access = await resolveGeneratedAccess(actor)
    if (!canSeeGeneratedRow(row, actor, access)) {
      return NextResponse.json({ error: "Bạn không có quyền xem phiếu này" }, { status: 403 })
    }

    let bucket = row.storage_bucket
    let path: string | null = row.storage_path
    if (row.yeu_cau_ky_id) {
      const { data: yc } = await getSupabaseAdmin().from("yeu_cau_ky").select("file_hien_tai").eq("id", row.yeu_cau_ky_id).maybeSingle()
      const signedPath = parseStorageObjectPath((yc?.file_hien_tai as string) || null, SIGNING_BUCKET)
      if (signedPath) {
        bucket = SIGNING_BUCKET
        path = signedPath
      }
    }
    if (!path) return NextResponse.json({ error: "Phiếu chưa có file" }, { status: 404 })

    const fileName = `${generatedFileBaseName(row)}.pdf`
    const sp = req.nextUrl.searchParams
    if (sp.get("view") === "1") {
      return NextResponse.json({ url: await mintFileViewUrl({ bucket, path, fileName }) })
    }
    const isDownload = sp.get("download") === "1"
    const url = await mintSignedUrlForPath(path, { bucket, downloadName: isDownload ? fileName : undefined })
    if (!url) return NextResponse.json({ error: "Không tạo được đường dẫn file" }, { status: 500 })

    // Tự động ghi nhận mốc đã tải (và đã xem nếu chưa có) cho người nhận phân phối phiếu hệ thống.
    if (isDownload) {
      try {
        const sb = getSupabaseAdmin()
        const { data: rec } = await sb
          .from("iso_distribution_recipients")
          .select("id, first_viewed_at, first_downloaded_at")
          .eq("iso_generated_record_id", id)
          .eq("recipient_user_id", actor.userId)
          .eq("factory_id", actor.factoryId)
          .order("created_at", { ascending: true })
          .limit(1)
          .maybeSingle()
        if (rec) {
          const now = new Date().toISOString()
          const patch: Record<string, string> = {}
          if (!rec.first_downloaded_at) patch.first_downloaded_at = now
          if (!rec.first_viewed_at) patch.first_viewed_at = now
          if (Object.keys(patch).length > 0) {
            await sb.from("iso_distribution_recipients").update(patch).eq("id", rec.id)
          }
        }
      } catch {
        /* best-effort tracking */
      }
    }

    return NextResponse.json({ url })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Lỗi server" }, { status: isoAuthErrorStatus(err) })
  }
}
