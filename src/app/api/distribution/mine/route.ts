import { NextRequest, NextResponse } from "next/server"
import { requireAuthUser, supabaseAdmin, isSessionExpiredError } from "@/app/api/account/_lib/security"
import { normalizeDistRole } from "@/lib/documents-distribution"
import type { MyDistItem, MyDistItemType } from "@/lib/my-distributions"

export const dynamic = "force-dynamic"

/**
 * GET /api/distribution/mine — mọi mục được phân phối cho CHÍNH người gọi (2026-12-15):
 * Tài liệu ISO, Hồ sơ thực hiện, Phiếu hệ thống, Văn bản nội bộ. Kèm người phân phối, thời điểm, ghi chú, vai trò, hạn xử lý.
 * Chỉ trả dòng của người gọi — không lộ người nhận khác. Được phân phối ⇒ luôn được xem (quy tắc doc-access/rules.ts).
 */
type IsoRec = {
  id: string
  batch_id: string
  item_type: string | null
  iso_document_id: string | null
  iso_form_instance_id: string | null
  iso_generated_record_id?: string | null
  vai_tro?: string | null
  han_xu_ly?: string | null
  first_viewed_at: string | null
  first_downloaded_at: string | null
  created_at: string
}
type VbRec = {
  id: string
  batch_id: string
  van_ban_document_id: string
  vai_tro?: string | null
  han_xu_ly?: string | null
  first_viewed_at: string | null
  first_downloaded_at: string | null
  created_at: string
}
type Batch = { id: string; distributed_by: string | null; distributed_at: string; ghi_chu: string | null }

const chunk = <T,>(arr: T[], n = 200) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, (i + 1) * n))

async function selectIn<T>(table: string, cols: string, ids: string[], factoryId: string): Promise<T[]> {
  if (ids.length === 0) return []
  const out: T[] = []
  for (const part of chunk(ids)) {
    const { data, error } = await supabaseAdmin.from(table).select(cols).eq("factory_id", factoryId).in("id", part)
    if (error) throw new Error(error.message)
    out.push(...((data || []) as unknown as T[]))
  }
  return out
}

async function selectRecipients<T>(table: string, full: string, base: string, uid: string, factoryId: string): Promise<T[]> {
  const run = async (cols: string) =>
    supabaseAdmin
      .from(table)
      .select(cols)
      .eq("factory_id", factoryId)
      .eq("recipient_user_id", uid)
      .order("created_at", { ascending: false })
      .limit(1000)
  const res = await run(full)
  if (!res.error) return (res.data || []) as unknown as T[]
  // Migration vai trò / phiếu hệ thống chưa chạy ⇒ đọc bộ cột cũ.
  const fb = await run(base)
  if (fb.error) throw new Error(fb.error.message)
  return (fb.data || []) as unknown as T[]
}

export async function GET(req: NextRequest) {
  try {
    const authUser = await requireAuthUser(req)
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("factory_id, status")
      .eq("id", authUser.id)
      .maybeSingle()
    if (!profile?.factory_id || profile.status !== "active") {
      return NextResponse.json({ error: "Tài khoản chưa được kích hoạt hoặc chưa gắn nhà máy" }, { status: 403 })
    }
    const factoryId = profile.factory_id as string
    const uid = authUser.id

    const [isoRecs, vbRecs] = await Promise.all([
      selectRecipients<IsoRec>(
        "iso_distribution_recipients",
        "id, batch_id, item_type, iso_document_id, iso_form_instance_id, iso_generated_record_id, vai_tro, han_xu_ly, first_viewed_at, first_downloaded_at, created_at",
        "id, batch_id, item_type, iso_document_id, iso_form_instance_id, first_viewed_at, first_downloaded_at, created_at",
        uid,
        factoryId,
      ),
      selectRecipients<VbRec>(
        "van_ban_distribution_recipients",
        "id, batch_id, van_ban_document_id, vai_tro, han_xu_ly, first_viewed_at, first_downloaded_at, created_at",
        "id, batch_id, van_ban_document_id, first_viewed_at, first_downloaded_at, created_at",
        uid,
        factoryId,
      ),
    ])

    const docIds = new Set<string>()
    const formIds = new Set<string>()
    const sysIds = new Set<string>()
    for (const r of isoRecs) {
      if (r.iso_generated_record_id) sysIds.add(r.iso_generated_record_id)
      else if (r.iso_form_instance_id && r.item_type !== "document") formIds.add(r.iso_form_instance_id)
      else if (r.iso_document_id) docIds.add(r.iso_document_id)
    }
    const vbIds = [...new Set(vbRecs.map((r) => r.van_ban_document_id))]

    const [docs, forms, systems, vbs, isoBatches, vbBatches] = await Promise.all([
      selectIn<{ id: string; ma_tai_lieu: string | null; ten_tai_lieu: string; phong_ban: string | null; trang_thai: string }>(
        "iso_documents", "id, ma_tai_lieu, ten_tai_lieu, phong_ban, trang_thai", [...docIds], factoryId),
      selectIn<{ id: string; tieu_de: string | null; trang_thai: string; template_doc_id: string | null }>(
        "iso_form_instances", "id, tieu_de, trang_thai, template_doc_id", [...formIds], factoryId),
      selectIn<{ id: string; ma_tai_lieu: string; tieu_de: string; phong_ban: string | null; trang_thai: string }>(
        "iso_generated_records", "id, ma_tai_lieu, tieu_de, phong_ban, trang_thai", [...sysIds], factoryId).catch(() => []),
      selectIn<{ id: string; ma_van_ban: string | null; ten_van_ban: string; phong_ban: string | null; trang_thai: string }>(
        "van_ban_documents", "id, ma_van_ban, ten_van_ban, phong_ban, trang_thai", vbIds, factoryId),
      selectIn<Batch>("iso_distribution_batches", "id, distributed_by, distributed_at, ghi_chu",
        [...new Set(isoRecs.map((r) => r.batch_id))], factoryId),
      selectIn<Batch>("van_ban_distribution_batches", "id, distributed_by, distributed_at, ghi_chu",
        [...new Set(vbRecs.map((r) => r.batch_id))], factoryId),
    ])

    const tmplIds = [...new Set(forms.map((f) => f.template_doc_id).filter((v): v is string => !!v))]
    const tmpls = await selectIn<{ id: string; ma_tai_lieu: string | null; ten_tai_lieu: string; phong_ban: string | null }>(
      "iso_documents", "id, ma_tai_lieu, ten_tai_lieu, phong_ban", tmplIds, factoryId)

    const batchMap = new Map<string, Batch>([...isoBatches, ...vbBatches].map((b) => [b.id, b]))
    const distributorIds = [...new Set([...batchMap.values()].map((b) => b.distributed_by).filter((v): v is string => !!v))]
    const names = new Map<string, string>()
    for (const part of chunk(distributorIds)) {
      const { data } = await supabaseAdmin.from("profiles").select("id, full_name, username").in("id", part)
      for (const p of data || []) names.set(p.id as string, ((p.full_name || p.username) as string) || "—")
    }

    const docMap = new Map(docs.map((d) => [d.id, d]))
    const formMap = new Map(forms.map((f) => [f.id, f]))
    const sysMap = new Map(systems.map((s) => [s.id, s]))
    const vbMap = new Map(vbs.map((v) => [v.id, v]))
    const tmplMap = new Map(tmpls.map((t) => [t.id, t]))

    const base = (r: IsoRec | VbRec) => {
      const b = batchMap.get(r.batch_id)
      return {
        id: r.id,
        distributed_by_name: (b?.distributed_by && names.get(b.distributed_by)) || "Hệ thống",
        distributed_at: b?.distributed_at || r.created_at,
        ghi_chu: b?.ghi_chu ?? null,
        vai_tro: normalizeDistRole(r.vai_tro),
        han_xu_ly: r.han_xu_ly ?? null,
        first_viewed_at: r.first_viewed_at,
        first_downloaded_at: r.first_downloaded_at,
      }
    }

    const items: MyDistItem[] = []
    for (const r of isoRecs) {
      let itemType: MyDistItemType
      let meta: { ma: string | null; ten: string; phong_ban: string | null; trang_thai: string | null; link: string; itemId: string } | null = null
      if (r.iso_generated_record_id) {
        itemType = "iso_system"
        const s = sysMap.get(r.iso_generated_record_id)
        if (s) meta = { itemId: s.id, ma: s.ma_tai_lieu, ten: s.tieu_de, phong_ban: s.phong_ban, trang_thai: s.trang_thai, link: `/dashboard/iso/forms/he-thong/${s.id}` }
      } else if (r.iso_form_instance_id && r.item_type !== "document") {
        itemType = "iso_form"
        const f = formMap.get(r.iso_form_instance_id)
        const t = f?.template_doc_id ? tmplMap.get(f.template_doc_id) : null
        if (f) meta = { itemId: f.id, ma: t?.ma_tai_lieu ?? null, ten: f.tieu_de || t?.ten_tai_lieu || "Hồ sơ thực hiện", phong_ban: t?.phong_ban ?? null, trang_thai: f.trang_thai, link: `/dashboard/iso/forms/${f.id}` }
      } else {
        itemType = "iso_document"
        const d = r.iso_document_id ? docMap.get(r.iso_document_id) : null
        if (d) meta = { itemId: d.id, ma: d.ma_tai_lieu, ten: d.ten_tai_lieu, phong_ban: d.phong_ban, trang_thai: d.trang_thai, link: `/dashboard/iso/documents/${d.id}` }
      }
      if (!meta) continue
      items.push({ ...base(r), itemType, ...meta })
    }
    for (const r of vbRecs) {
      const v = vbMap.get(r.van_ban_document_id)
      if (!v) continue
      items.push({
        ...base(r),
        itemType: "van_ban",
        itemId: v.id,
        ma: v.ma_van_ban,
        ten: v.ten_van_ban,
        phong_ban: v.phong_ban,
        trang_thai: v.trang_thai,
        link: `/dashboard/documents/${v.id}`,
      })
    }
    items.sort((a, b) => b.distributed_at.localeCompare(a.distributed_at))
    return NextResponse.json({ items })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi server" },
      { status: isSessionExpiredError(err) ? 401 : 500 },
    )
  }
}
