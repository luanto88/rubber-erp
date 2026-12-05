import { NextRequest, NextResponse } from "next/server"
import { requireAuthUser, supabaseAdmin } from "@/app/api/account/_lib/security"
import {
  OPERATION_NOTE_FILES_BUCKET,
  OPERATION_NOTE_MAX_FILE_BYTES,
  buildOperationNoteFilePath,
  validateOperationNoteFile,
} from "@/lib/operation-notes-shared"

const NOTE_FILES_BUCKET_CONFIG = {
  public: true,
  fileSizeLimit: OPERATION_NOTE_MAX_FILE_BYTES,
} as const

function isBucketNotFound(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || "")
  return /bucket.*not found|404/i.test(message)
}

async function ensureNoteFilesBucket() {
  const existing = await supabaseAdmin.storage.getBucket(OPERATION_NOTE_FILES_BUCKET)
  if (existing.error) {
    if (!isBucketNotFound(existing.error)) throw existing.error
    const created = await supabaseAdmin.storage.createBucket(
      OPERATION_NOTE_FILES_BUCKET,
      NOTE_FILES_BUCKET_CONFIG,
    )
    if (created.error) throw created.error
    return
  }

  const bucketData = existing.data
  const shouldUpdate =
    bucketData.public !== NOTE_FILES_BUCKET_CONFIG.public ||
    bucketData.file_size_limit !== NOTE_FILES_BUCKET_CONFIG.fileSizeLimit

  if (!shouldUpdate) return

  const updated = await supabaseAdmin.storage.updateBucket(
    OPERATION_NOTE_FILES_BUCKET,
    NOTE_FILES_BUCKET_CONFIG,
  )
  if (updated.error) throw updated.error
}

async function hasNoteWritePermission(userId: string, role: string): Promise<boolean> {
  if (role === "admin") return true

  const codes = ["notes.create", "notes.edit"]
  const [userPermRes, rolePermRes] = await Promise.all([
    supabaseAdmin
      .from("user_permissions")
      .select("permission_code, granted")
      .eq("user_id", userId)
      .in("permission_code", codes),
    supabaseAdmin
      .from("role_permissions")
      .select("permission_code")
      .eq("role", role)
      .in("permission_code", codes),
  ])

  const userRows = (userPermRes.data || []) as { permission_code: string; granted: boolean }[]
  const roleCodes = new Set(
    ((rolePermRes.data || []) as { permission_code: string }[]).map((r) => r.permission_code),
  )

  for (const code of codes) {
    const override = userRows.find((r) => r.permission_code === code)
    if (override) {
      if (override.granted) return true
    } else if (roleCodes.has(code)) {
      return true
    }
  }
  return false
}

// Route dự phòng khi client không upload trực tiếp lên bucket `note-files` được
// (ví dụ bucket chưa được tạo trong môi trường mới hoặc policy lệch).
// Đường chính vẫn là client upload thẳng lên Supabase Storage để hỗ trợ file tới 20MB
// mà không bị chạm trần body ~4.5MB của Vercel Serverless Function.
export async function POST(req: NextRequest) {
  try {
    const authUser = await requireAuthUser(req)
    const formData = await req.formData()

    const requestedFactoryId = String(formData.get("factoryId") || "").trim()
    const fileEntry = formData.get("file")

    if (!(fileEntry instanceof File)) {
      return NextResponse.json({ error: "Không tìm thấy tệp đính kèm." }, { status: 400 })
    }

    const validationError = validateOperationNoteFile(fileEntry)
    if (validationError) {
      return NextResponse.json({ error: validationError }, { status: 400 })
    }

    const { data: profile, error: profileError } = await supabaseAdmin
      .from("profiles")
      .select("factory_id, status, role")
      .eq("id", authUser.id)
      .single()

    if (profileError || !profile) {
      return NextResponse.json({ error: "Không tải được hồ sơ người dùng." }, { status: 403 })
    }

    if (profile.status !== "active") {
      return NextResponse.json({ error: "Tài khoản không còn hoạt động." }, { status: 403 })
    }

    const factoryId = String(profile.factory_id || "")
    if (!factoryId || (requestedFactoryId && requestedFactoryId !== factoryId)) {
      return NextResponse.json({ error: "Không đúng nhà máy tải tệp." }, { status: 403 })
    }

    const canWrite = await hasNoteWritePermission(authUser.id, String(profile.role || ""))
    if (!canWrite) {
      return NextResponse.json({ error: "Bạn không có quyền đính kèm tệp vào ghi chú." }, { status: 403 })
    }

    await ensureNoteFilesBucket()

    const storagePath = buildOperationNoteFilePath(factoryId, fileEntry.name)
    const fileBuffer = Buffer.from(await fileEntry.arrayBuffer())
    const uploadResult = await supabaseAdmin.storage
      .from(OPERATION_NOTE_FILES_BUCKET)
      .upload(storagePath, fileBuffer, {
        upsert: false,
        contentType: fileEntry.type || "application/octet-stream",
      })

    if (uploadResult.error) {
      throw uploadResult.error
    }

    const { data: publicData } = supabaseAdmin.storage
      .from(OPERATION_NOTE_FILES_BUCKET)
      .getPublicUrl(storagePath)

    return NextResponse.json({
      attachment: {
        url: publicData.publicUrl,
        path: storagePath,
        name: fileEntry.name,
        size: fileEntry.size,
        type: fileEntry.type || undefined,
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Không tải được tệp đính kèm."
    const status = /phiên đăng nhập/i.test(message) ? 401 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
