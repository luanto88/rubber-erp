import { NextRequest, NextResponse } from "next/server"
import { resolveIsoActor, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { mintSignedUrlForPath, parseStorageObjectPath } from "@/lib/secure-file-url"
import {
  F14_SNAPSHOT_TABLE,
  requireF14ViewAccess,
  type F14SnapshotRow,
} from "@/lib/latex/f14-sign-server"

export const dynamic = "force-dynamic"

const SIGNING_BUCKET = "signing-documents"

// GET — Lấy signed URL xem / tải PDF bản cứng F14 (ưu tiên file đã ký trong `signing-documents` nếu có).
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await resolveIsoActor(req)
    await requireF14ViewAccess(actor)
    const { id } = await params
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      return NextResponse.json({ error: "Mã bản cứng không hợp lệ." }, { status: 400 })
    }

    const sb = getSupabaseAdmin()
    const { data, error } = await sb
      .from(F14_SNAPSHOT_TABLE)
      .select("*")
      .eq("id", id)
      .eq("factory_id", actor.factoryId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    const snap = data as F14SnapshotRow | null
    if (!snap) return NextResponse.json({ error: "Không tìm thấy bản cứng F14." }, { status: 404 })

    let bucket = snap.storage_bucket || "iso-documents"
    let path: string | null = snap.storage_path
    if (snap.yeu_cau_ky_id) {
      const { data: yc } = await sb
        .from("yeu_cau_ky")
        .select("file_hien_tai")
        .eq("id", snap.yeu_cau_ky_id)
        .maybeSingle()
      const signedPath = parseStorageObjectPath((yc?.file_hien_tai as string) || null, SIGNING_BUCKET)
      if (signedPath) {
        bucket = SIGNING_BUCKET
        path = signedPath
      }
    }

    if (!path) return NextResponse.json({ error: "Bản cứng chưa có file PDF." }, { status: 404 })
    const isDownload = req.nextUrl.searchParams.get("download") === "1"
    const url = await mintSignedUrlForPath(path, {
      bucket,
      downloadName: isDownload ? snap.file_name : undefined,
    })
    if (!url) return NextResponse.json({ error: "Không tạo được đường dẫn tải file." }, { status: 500 })

    return NextResponse.json({ url, fileName: snap.file_name })
  } catch (err) {
    const auth = isoAuthErrorStatus(err)
    const customStatus = (err as { status?: number })?.status
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi server" },
      { status: customStatus || (auth !== 500 ? auth : 500) },
    )
  }
}
