import { NextRequest, NextResponse } from "next/server"
import { requireAuthUser, supabaseAdmin, isSessionExpiredError } from "@/app/api/account/_lib/security"
import {
  normalizeDistRole,
  type DistDocGroup,
  type DistRecipientDetail,
} from "@/lib/documents-distribution"

export const dynamic = "force-dynamic"

async function getCallerPermissions(userId: string, role: string): Promise<Set<string>> {
  const codes = new Set<string>()
  const { data: explicitRows } = await supabaseAdmin
    .from("user_permissions")
    .select("permission_code")
    .eq("user_id", userId)
    .eq("granted", true)
  for (const r of explicitRows || []) {
    if (r.permission_code) codes.add(r.permission_code as string)
  }
  if (codes.size > 0) return codes

  const { data: roleRows } = await supabaseAdmin
    .from("role_permissions")
    .select("permission_code")
    .eq("role", role)
  for (const r of roleRows || []) {
    if (r.permission_code) codes.add(r.permission_code as string)
  }
  return codes
}

/**
 * GET /api/documents/distribute/list?factoryId=...&docId=...
 * Trả về danh sách văn bản đã phân phối kèm chi tiết người nhận (phòng ban, vai trò,
 * hạn xử lý, mốc đã xem, mốc đã tải, số lần nhắc nhở).
 */
export async function GET(req: NextRequest) {
  try {
    const authUser = await requireAuthUser(req)
    const { data: profile, error: pErr } = await supabaseAdmin
      .from("profiles")
      .select("role, factory_id")
      .eq("id", authUser.id)
      .single()
    if (pErr || !profile?.factory_id) {
      return NextResponse.json({ error: "Không tìm thấy hồ sơ người dùng" }, { status: 403 })
    }

    const callerFactoryId = profile.factory_id as string
    const isAdmin = profile.role === "admin"
    const perms = isAdmin ? new Set<string>() : await getCallerPermissions(authUser.id, (profile.role as string) || "")
    const canView = isAdmin || perms.has("documents.view")
    const canDistribute = isAdmin || perms.has("documents.distribute")

    if (!canView) {
      return NextResponse.json({ error: "Bạn không có quyền xem văn bản nội bộ" }, { status: 403 })
    }

    const { searchParams } = new URL(req.url)
    const factoryId = searchParams.get("factoryId") || callerFactoryId
    const docId = searchParams.get("docId") || null

    if (factoryId !== callerFactoryId) {
      return NextResponse.json({ error: "Không đúng nhà máy của bạn" }, { status: 403 })
    }

    let recQuery = supabaseAdmin
      .from("van_ban_distribution_recipients")
      .select(
        "id, batch_id, van_ban_document_id, recipient_user_id, vai_tro, han_xu_ly, first_viewed_at, first_downloaded_at, last_reminded_at, remind_count, created_at",
      )
      .eq("factory_id", factoryId)
      .order("created_at", { ascending: false })

    if (docId) {
      recQuery = recQuery.eq("van_ban_document_id", docId)
    }

    const { data: recRows, error: recErr } = await recQuery
    if (recErr) {
      return NextResponse.json({ error: recErr.message }, { status: 500 })
    }

    type RawRec = {
      id: string
      batch_id: string
      van_ban_document_id: string
      recipient_user_id: string
      vai_tro?: string | null
      han_xu_ly?: string | null
      first_viewed_at: string | null
      first_downloaded_at: string | null
      last_reminded_at?: string | null
      remind_count?: number | null
      created_at: string
    }

    const rawRecs = (recRows || []) as RawRec[]
    if (rawRecs.length === 0) {
      const { data: deptsData } = await supabaseAdmin
        .from("departments")
        .select("id, code, name")
        .eq("is_active", true)
        .order("name")
      return NextResponse.json({ groups: [], departments: deptsData || [] })
    }

    const docIds = Array.from(new Set(rawRecs.map((r) => r.van_ban_document_id)))
    const batchIds = Array.from(new Set(rawRecs.map((r) => r.batch_id)))

    const [docsRes, batchesRes, deptsRes] = await Promise.all([
      supabaseAdmin
        .from("van_ban_documents")
        .select(
          "id, ma_van_ban, ten_van_ban, loai_van_ban, phong_ban, ngay_phe_duyet, trang_thai, che_do_xem, soan_thao_user_id, created_by, phe_duyet_user_id, thu_tu_ky_json",
        )
        .eq("factory_id", factoryId)
        .in("id", docIds),
      supabaseAdmin
        .from("van_ban_distribution_batches")
        .select("id, distributed_by, distributed_at, ghi_chu")
        .eq("factory_id", factoryId)
        .in("id", batchIds),
      supabaseAdmin
        .from("departments")
        .select("id, code, name")
        .eq("is_active", true)
        .order("name"),
    ])

    type DocMeta = {
      id: string
      ma_van_ban: string | null
      ten_van_ban: string
      loai_van_ban: string | null
      phong_ban: string | null
      ngay_phe_duyet: string | null
      trang_thai: string
      che_do_xem: string
      soan_thao_user_id: string | null
      created_by: string | null
      phe_duyet_user_id: string | null
      thu_tu_ky_json: Array<{ user_id?: string; mat_recipient_user_id?: string }> | null
    }

    const docsMap = new Map<string, DocMeta>()
    for (const d of (docsRes.data || []) as DocMeta[]) {
      docsMap.set(d.id, d)
    }

    const batchesMap = new Map<string, { distributed_by: string | null; distributed_at: string; ghi_chu: string | null }>()
    for (const b of (batchesRes.data || []) as Array<{ id: string; distributed_by: string | null; distributed_at: string; ghi_chu: string | null }>) {
      batchesMap.set(b.id, b)
    }

    const userIds = Array.from(
      new Set([
        ...rawRecs.map((r) => r.recipient_user_id),
        ...Array.from(batchesMap.values()).map((b) => b.distributed_by).filter((x): x is string => !!x),
      ]),
    )

    const { data: profilesData } = userIds.length
      ? await supabaseAdmin
          .from("profiles")
          .select("id, full_name, username, department, department_id")
          .in("id", userIds)
      : { data: [] }

    const depts = (deptsRes.data || []) as Array<{ id: string; code: string; name: string }>
    const deptById = new Map(depts.map((d) => [d.id, d]))
    const deptByCode = new Map(depts.map((d) => [d.code.toUpperCase(), d]))
    const deptByName = new Map(depts.map((d) => [d.name.trim().toLowerCase(), d]))

    const profileMap = new Map<
      string,
      { full_name: string; username: string; department: string; department_code: string }
    >()
    for (const p of (profilesData || []) as Array<{
      id: string
      full_name: string | null
      username: string | null
      department: string | null
      department_id: string | null
    }>) {
      const rawDept = (p.department || "").trim()
      const matched =
        (p.department_id ? deptById.get(p.department_id) : undefined) ||
        (rawDept ? deptByName.get(rawDept.toLowerCase()) : undefined) ||
        (rawDept ? deptByCode.get(rawDept.toUpperCase()) : undefined)
      profileMap.set(p.id, {
        full_name: p.full_name || p.username || p.id,
        username: p.username || "",
        department: matched?.name || rawDept || "",
        department_code: matched?.code || rawDept || "",
      })
    }

    // Lọc phạm vi xem: admin hoặc có `documents.distribute` xem được tất cả phân phối trong nhà máy;
    // người dùng thường chỉ thấy văn bản mình là người liên quan / người nhận.
    const canSeeDoc = (docMeta: DocMeta | undefined, recList: RawRec[]): boolean => {
      if (!docMeta) return false
      if (isAdmin || canDistribute) return true
      if (
        docMeta.soan_thao_user_id === authUser.id ||
        docMeta.created_by === authUser.id ||
        docMeta.phe_duyet_user_id === authUser.id
      ) {
        return true
      }
      if (
        Array.isArray(docMeta.thu_tu_ky_json) &&
        docMeta.thu_tu_ky_json.some(
          (s) => s.user_id === authUser.id || s.mat_recipient_user_id === authUser.id,
        )
      ) {
        return true
      }
      if (recList.some((r) => r.recipient_user_id === authUser.id)) return true
      return false
    }

    const groupedRaw = new Map<string, RawRec[]>()
    for (const r of rawRecs) {
      const arr = groupedRaw.get(r.van_ban_document_id) || []
      arr.push(r)
      groupedRaw.set(r.van_ban_document_id, arr)
    }

    const groups: DistDocGroup[] = []
    for (const [dId, list] of groupedRaw.entries()) {
      const docMeta = docsMap.get(dId)
      if (!canSeeDoc(docMeta, list)) continue
      const canManage = isAdmin || canDistribute || docMeta!.phe_duyet_user_id === authUser.id
      // Người không quản lý phân phối: chỉ thấy lượt giao cho CHÍNH mình / do mình phân phối (2026-12-15).
      const visibleList = canManage
        ? list
        : list.filter((r) => r.recipient_user_id === authUser.id || batchesMap.get(r.batch_id)?.distributed_by === authUser.id)
      if (visibleList.length === 0) continue
      const recipients: DistRecipientDetail[] = visibleList.map((r) => {
        const prof = profileMap.get(r.recipient_user_id)
        const batch = batchesMap.get(r.batch_id)
        const distByProf = batch?.distributed_by ? profileMap.get(batch.distributed_by) : null
        return {
          id: r.id,
          batch_id: r.batch_id,
          van_ban_document_id: r.van_ban_document_id,
          recipient_user_id: r.recipient_user_id,
          full_name: prof?.full_name || r.recipient_user_id,
          username: prof?.username || "",
          department: prof?.department || "",
          department_code: prof?.department_code || "",
          vai_tro: normalizeDistRole(r.vai_tro),
          han_xu_ly: r.han_xu_ly ?? null,
          first_viewed_at: r.first_viewed_at,
          first_downloaded_at: r.first_downloaded_at,
          last_reminded_at: r.last_reminded_at ?? null,
          remind_count: typeof r.remind_count === "number" ? r.remind_count : 0,
          created_at: r.created_at,
          distributed_by: batch?.distributed_by ?? null,
          distributed_by_name: distByProf?.full_name || "",
          batch_ghi_chu: batch?.ghi_chu ?? null,
        }
      })

      groups.push({
        docId: dId,
        ma_van_ban: docMeta!.ma_van_ban,
        ten_van_ban: docMeta!.ten_van_ban,
        loai_van_ban: docMeta!.loai_van_ban,
        phong_ban: docMeta!.phong_ban,
        ngay_phe_duyet: docMeta!.ngay_phe_duyet,
        trang_thai: docMeta!.trang_thai,
        che_do_xem: docMeta!.che_do_xem,
        latest_distributed_at: recipients[0]?.created_at || "",
        canManage,
        isMyReceipt: list.some((r) => r.recipient_user_id === authUser.id),
        recipients,
      })
    }

    groups.sort((a, b) => b.latest_distributed_at.localeCompare(a.latest_distributed_at))

    return NextResponse.json({ groups, departments: depts })
  } catch (err) {
    const status = isSessionExpiredError(err) ? 401 : 500
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi server" },
      { status },
    )
  }
}
