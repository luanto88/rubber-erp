import { NextRequest, NextResponse } from "next/server"
import { requireAuthUser, supabaseAdmin } from "@/app/api/account/_lib/security"

const BUCKET = "inventory-msds"
const MAX_SIZE_BYTES = 20 * 1024 * 1024 // 20 MB
const ALLOWED_MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]
const ALLOWED_EXTS = new Set(["pdf", "png", "jpg", "jpeg", "webp", "doc", "docx"])

function sanitizeSegment(value: string) {
  return value.trim().replace(/[^a-zA-Z0-9_-]/g, "_") || "item"
}

function sanitizeFilename(name: string) {
  const cleaned = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_+/g, "_")
  return cleaned || "msds.pdf"
}

async function ensureMsdsBucket() {
  const existing = await supabaseAdmin.storage.getBucket(BUCKET)
  if (existing.error) {
    const msg = existing.error.message || ""
    if (!/not found|404/i.test(msg)) throw existing.error
    const created = await supabaseAdmin.storage.createBucket(BUCKET, {
      public: true,
      fileSizeLimit: MAX_SIZE_BYTES,
      allowedMimeTypes: ALLOWED_MIME_TYPES,
    })
    if (created.error) throw created.error
    return
  }
  const b = existing.data
  if (!b.public || (b.file_size_limit ?? 0) < MAX_SIZE_BYTES) {
    await supabaseAdmin.storage.updateBucket(BUCKET, {
      public: true,
      fileSizeLimit: MAX_SIZE_BYTES,
      allowedMimeTypes: ALLOWED_MIME_TYPES,
    })
  }
}

export async function POST(request: NextRequest) {
  try {
    const authUser = await requireAuthUser(request)
    const formData = await request.formData()
    const factoryId = String(formData.get("factoryId") || "").trim()
    const itemCode = String(formData.get("itemCode") || "msds").trim()
    const file = formData.get("file")

    if (!factoryId) {
      return NextResponse.json({ error: "Thiếu thông tin nhà máy." }, { status: 400 })
    }
    const { data: profile, error: profErr } = await supabaseAdmin
      .from("profiles")
      .select("factory_id, role, status")
      .eq("id", authUser.id)
      .single()
    if (profErr || !profile) {
      return NextResponse.json({ error: "Không tải được hồ sơ người dùng." }, { status: 403 })
    }
    if (profile.status !== "active") {
      return NextResponse.json({ error: "Tài khoản không còn hoạt động." }, { status: 403 })
    }
    if (profile.factory_id !== factoryId && profile.role !== "admin") {
      return NextResponse.json({ error: "Không được tải tệp sang nhà máy khác." }, { status: 403 })
    }
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Chưa chọn tệp MSDS." }, { status: 400 })
    }
    if (file.size <= 0 || file.size > MAX_SIZE_BYTES) {
      return NextResponse.json({ error: "Tệp MSDS phải nhỏ hơn 20 MB." }, { status: 400 })
    }

    const ext = (file.name.split(".").pop() || "").toLowerCase()
    if (!ALLOWED_EXTS.has(ext)) {
      return NextResponse.json({ error: "Chỉ hỗ trợ tệp MSDS định dạng PDF, DOCX, DOC hoặc ảnh (PNG/JPG/WEBP)." }, { status: 400 })
    }

    await ensureMsdsBucket()

    const safeName = sanitizeFilename(file.name)
    const objectPath = `${sanitizeSegment(factoryId)}/${sanitizeSegment(itemCode)}/${Date.now()}-${safeName}`
    const buffer = Buffer.from(await file.arrayBuffer())
    const contentType = file.type && ALLOWED_MIME_TYPES.includes(file.type)
      ? file.type
      : ext === "pdf"
        ? "application/pdf"
        : ext === "docx"
          ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          : ext === "doc"
            ? "application/msword"
            : "application/octet-stream"

    const { error: uploadErr } = await supabaseAdmin.storage
      .from(BUCKET)
      .upload(objectPath, buffer, { contentType, upsert: false })
    if (uploadErr) {
      return NextResponse.json({ error: `Không tải được tệp MSDS: ${uploadErr.message}` }, { status: 500 })
    }

    const { data: pub } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(objectPath)
    return NextResponse.json({
      publicUrl: pub.publicUrl,
      fileName: file.name,
    })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi tải tệp MSDS." },
      { status: 500 },
    )
  }
}
