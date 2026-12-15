import { NextRequest, NextResponse } from "next/server"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { isoActorHasPermission, isoAuthErrorStatus, resolveIsoActor } from "@/app/api/iso/_lib/iso-actor"
import { canViewDeptRecord, type DocViewer } from "@/lib/doc-access/rules"
import { resolveIsoViewerScope } from "@/app/api/iso/_lib/iso-viewer-scope"
import { isIsoFormApprover, isIsoGlobalDistributor } from "@/app/api/iso/distribute/_auth"
import {
  normalizeDistRole,
  type IsoDistGroup,
  type IsoDistItemType,
  type IsoDistRecipientDetail,
} from "@/lib/iso-distribution"
import { stepSignerUserId, type ThuTuKyStep } from "@/app/dashboard/iso/_components/iso-types"
import { GENERATED_RECORD_TABLE } from "@/lib/iso/generated-record-types"

export const dynamic = "force-dynamic"

/**
 * GET /api/iso/distribute/list?factoryId=...&scope=document|form|all&docId=...&singleItemType=document|form|system
 * Trả về danh sách tài liệu ISO / hồ sơ thực hiện / phiếu hệ thống đã phân phối kèm chi tiết người nhận
 * (phòng ban, vai trò, hạn xử lý, mốc đã xem, mốc đã tải, số lần nhắc nhở) và cờ quyền thao tác `canManage`.
 */
export async function GET(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    const { searchParams } = new URL(req.url)
    const reqFactoryId = searchParams.get("factoryId")
    if (reqFactoryId && reqFactoryId !== actor.factoryId) {
      return NextResponse.json({ error: "Không đúng nhà máy của bạn" }, { status: 403 })
    }
    const factoryId = actor.factoryId
    const scope = (searchParams.get("scope") || "document") as "document" | "form" | "all"
    const docId = searchParams.get("docId") || null
    const singleItemType = (searchParams.get("singleItemType") || null) as IsoDistItemType | null

    const sb = getSupabaseAdmin()
    const [isGlobal, viewerScope, hasFormsViewAll] = await Promise.all([
      isIsoGlobalDistributor(actor),
      resolveIsoViewerScope(actor),
      isoActorHasPermission(actor, ["iso.forms.view_all"]),
    ])
    const docViewer: DocViewer = {
      userId: actor.userId,
      isAdmin: actor.isAdmin,
      deptCode: viewerScope.deptCode,
      isTopBoard: viewerScope.isBoardLeader,
      hasViewAllPerm: hasFormsViewAll,
    }

    const fullCols =
      "id, batch_id, iso_document_id, iso_form_instance_id, iso_generated_record_id, item_type, recipient_user_id, vai_tro, han_xu_ly, first_viewed_at, first_downloaded_at, last_reminded_at, remind_count, created_at"
    const baseCols =
      "id, batch_id, iso_document_id, iso_form_instance_id, item_type, recipient_user_id, first_viewed_at, first_downloaded_at, created_at"

    const buildQuery = (cols: string) => {
      let q = sb
        .from("iso_distribution_recipients")
        .select(cols)
        .eq("factory_id", factoryId)
        .order("created_at", { ascending: false })
      if (docId && singleItemType) {
        if (singleItemType === "form") q = q.eq("iso_form_instance_id", docId)
        else if (singleItemType === "system") q = q.eq("iso_generated_record_id", docId)
        else q = q.eq("iso_document_id", docId)
      } else if (docId) {
        if (scope === "form") q = q.eq("iso_form_instance_id", docId)
        else q = q.eq("iso_document_id", docId)
      } else if (scope === "document") {
        q = q.eq("item_type", "document")
      } else if (scope === "form") {
        q = q.in("item_type", ["form", "system"])
      }
      return q
    }

    type RawRec = {
      id: string
      batch_id: string
      iso_document_id: string | null
      iso_form_instance_id: string | null
      iso_generated_record_id?: string | null
      item_type: string | null
      recipient_user_id: string
      vai_tro?: string | null
      han_xu_ly?: string | null
      first_viewed_at: string | null
      first_downloaded_at: string | null
      last_reminded_at?: string | null
      remind_count?: number | null
      created_at: string
    }

    let rawRecs: RawRec[] = []
    const fullRes = await buildQuery(fullCols)
    if (!fullRes.error) {
      rawRecs = ((fullRes.data || []) as unknown) as RawRec[]
    } else {
      // Fallback an toàn nếu migration 20261254 chưa chạy trên DB
      let fbQ = sb
        .from("iso_distribution_recipients")
        .select(baseCols)
        .eq("factory_id", factoryId)
        .order("created_at", { ascending: false })
      if (docId) {
        fbQ = scope === "form" ? fbQ.eq("iso_form_instance_id", docId) : fbQ.eq("iso_document_id", docId)
      } else if (scope === "document") {
        fbQ = fbQ.eq("item_type", "document")
      } else if (scope === "form") {
        fbQ = fbQ.eq("item_type", "form")
      }
      const fbRes = await fbQ
      if (fbRes.error) return NextResponse.json({ error: fbRes.error.message }, { status: 500 })
      rawRecs = ((fbRes.data || []) as unknown) as RawRec[]
    }

    const deptsRes = await sb.from("departments").select("id, code, name").eq("is_active", true).order("name")
    const depts = (deptsRes.data || []) as Array<{ id: string; code: string; name: string }>

    if (rawRecs.length === 0) {
      return NextResponse.json({ groups: [], departments: depts, isGlobalDistributor: isGlobal })
    }

    const resolveItem = (r: RawRec): { key: string; itemId: string; itemType: IsoDistItemType } | null => {
      if (r.item_type === "system" || r.iso_generated_record_id) {
        if (!r.iso_generated_record_id) return null
        return { key: `system:${r.iso_generated_record_id}`, itemId: r.iso_generated_record_id, itemType: "system" }
      }
      if (r.item_type === "form" || (r.iso_form_instance_id && !r.iso_document_id)) {
        if (!r.iso_form_instance_id) return null
        return { key: `form:${r.iso_form_instance_id}`, itemId: r.iso_form_instance_id, itemType: "form" }
      }
      if (!r.iso_document_id) return null
      return { key: `document:${r.iso_document_id}`, itemId: r.iso_document_id, itemType: "document" }
    }

    const docIds = new Set<string>()
    const formIds = new Set<string>()
    const sysIds = new Set<string>()
    const batchIds = new Set<string>()
    const groupedRaw = new Map<string, { itemId: string; itemType: IsoDistItemType; rows: RawRec[] }>()

    for (const r of rawRecs) {
      const info = resolveItem(r)
      if (!info) continue
      batchIds.add(r.batch_id)
      if (info.itemType === "document") docIds.add(info.itemId)
      else if (info.itemType === "form") formIds.add(info.itemId)
      else sysIds.add(info.itemId)
      const g = groupedRaw.get(info.key)
      if (g) g.rows.push(r)
      else groupedRaw.set(info.key, { itemId: info.itemId, itemType: info.itemType, rows: [r] })
    }

    const [docsRes, formsRes, sysRes, batchesRes, activeDocsRes] = await Promise.all([
      docIds.size > 0
        ? sb
            .from("iso_documents")
            .select(
              "id, ma_tai_lieu, ten_tai_lieu, loai_tai_lieu, phong_ban, trang_thai, ngay_hieu_luc, created_by, soan_thao_user_id, xem_xet_user_id, phe_duyet_user_id",
            )
            .eq("factory_id", factoryId)
            .in("id", [...docIds])
        : Promise.resolve({ data: [] }),
      formIds.size > 0
        ? sb
            .from("iso_form_instances")
            .select(
              "id, tieu_de, trang_thai, template_doc_id, ky_phe_duyet_at, nguoi_tao, xem_xet_user_id, phe_duyet_user_id, so_buoc_tong, thu_tu_ky_json",
            )
            .eq("factory_id", factoryId)
            .in("id", [...formIds])
        : Promise.resolve({ data: [] }),
      sysIds.size > 0
        ? sb
            .from(GENERATED_RECORD_TABLE)
            .select("id, ma_tai_lieu, tieu_de, phong_ban, modun, loai, ngay, trang_thai, phe_duyet_luc, nguoi_lap_id, nguoi_ky_ids")
            .eq("factory_id", factoryId)
            .in("id", [...sysIds])
        : Promise.resolve({ data: [] }),
      batchIds.size > 0
        ? sb
            .from("iso_distribution_batches")
            .select("id, distributed_by, distributed_at, ghi_chu")
            .eq("factory_id", factoryId)
            .in("id", [...batchIds])
        : Promise.resolve({ data: [] }),
      docIds.size > 0
        ? sb
            .from("iso_documents")
            .select("id, ma_tai_lieu, lan_ban_hanh")
            .eq("factory_id", factoryId)
            .eq("trang_thai", "co_hieu_luc")
        : Promise.resolve({ data: [] }),
    ])

    type IsoDocMeta = {
      id: string
      ma_tai_lieu: string | null
      ten_tai_lieu: string
      loai_tai_lieu: string | null
      phong_ban: string | null
      trang_thai: string
      ngay_hieu_luc: string | null
      created_by: string | null
      soan_thao_user_id: string | null
      xem_xet_user_id: string | null
      phe_duyet_user_id: string | null
    }
    type IsoFormMeta = {
      id: string
      tieu_de: string | null
      trang_thai: string
      template_doc_id: string | null
      ky_phe_duyet_at: string | null
      nguoi_tao: string | null
      xem_xet_user_id: string | null
      phe_duyet_user_id: string | null
      so_buoc_tong: number | null
      thu_tu_ky_json: ThuTuKyStep[] | null
    }
    type SysMeta = {
      id: string
      ma_tai_lieu: string
      tieu_de: string
      phong_ban: string | null
      modun: string
      loai: string
      ngay: string
      trang_thai: string
      phe_duyet_luc: string | null
      nguoi_lap_id: string | null
      nguoi_ky_ids: string[] | null
    }

    const docsMap = new Map(((docsRes.data || []) as IsoDocMeta[]).map((d) => [d.id, d]))
    const formsList = (formsRes.data || []) as IsoFormMeta[]
    const formsMap = new Map(formsList.map((f) => [f.id, f]))
    const sysMap = new Map(((sysRes.data || []) as SysMeta[]).map((s) => [s.id, s]))

    const tmplIds = [...new Set(formsList.map((f) => f.template_doc_id).filter((v): v is string => !!v))]
    const tmplRes = tmplIds.length
      ? await sb.from("iso_documents").select("id, ma_tai_lieu, ten_tai_lieu, phong_ban").in("id", tmplIds)
      : { data: [] }
    const tmplMap = new Map(
      ((tmplRes.data || []) as Array<{ id: string; ma_tai_lieu: string | null; ten_tai_lieu: string | null; phong_ban: string | null }>).map(
        (t) => [t.id, t],
      ),
    )

    const activeByCode = new Map<string, { id: string; lan_ban_hanh: string | null }>()
    for (const ad of (activeDocsRes.data || []) as Array<{ id: string; ma_tai_lieu: string | null; lan_ban_hanh: string | null }>) {
      if (ad.ma_tai_lieu) activeByCode.set(ad.ma_tai_lieu.trim().toLowerCase(), { id: ad.id, lan_ban_hanh: ad.lan_ban_hanh })
    }

    const batchesMap = new Map(
      ((batchesRes.data || []) as Array<{ id: string; distributed_by: string | null; distributed_at: string; ghi_chu: string | null }>).map(
        (b) => [b.id, b],
      ),
    )

    const userIds = Array.from(
      new Set([
        ...rawRecs.map((r) => r.recipient_user_id),
        ...Array.from(batchesMap.values()).map((b) => b.distributed_by).filter((x): x is string => !!x),
      ]),
    )
    const { data: profilesData } = userIds.length
      ? await sb.from("profiles").select("id, full_name, username, department, department_id").in("id", userIds)
      : { data: [] }

    const deptById = new Map(depts.map((d) => [d.id, d]))
    const deptByCode = new Map(depts.map((d) => [d.code.toUpperCase(), d]))
    const deptByName = new Map(depts.map((d) => [d.name.trim().toLowerCase(), d]))

    const profileMap = new Map<string, { full_name: string; username: string; department: string; department_code: string }>()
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

    const uid = actor.userId
    const groups: IsoDistGroup[] = []

    for (const { itemId, itemType, rows } of groupedRaw.values()) {
      const isMyReceipt = rows.some((r) => r.recipient_user_id === uid)
      const isDistributorOfAny = rows.some((r) => batchesMap.get(r.batch_id)?.distributed_by === uid)

      let canSee = isGlobal || isMyReceipt || isDistributorOfAny
      let canManage = isGlobal

      let ma: string | null = null
      let ten = ""
      let loai: string | null = null
      let pb: string | null = null
      let trangThai = ""
      let ngayHL: string | null = null
      let newDocId: string | null = null
      let newDocMa: string | null = null
      let sysModun: string | null = null

      if (itemType === "document") {
        const doc = docsMap.get(itemId)
        if (!doc) continue
        if (
          doc.created_by === uid ||
          doc.soan_thao_user_id === uid ||
          doc.xem_xet_user_id === uid ||
          doc.phe_duyet_user_id === uid
        ) {
          canSee = true
        }
        if (doc.phe_duyet_user_id === uid) canManage = true
        ma = doc.ma_tai_lieu
        ten = doc.ten_tai_lieu
        loai = doc.loai_tai_lieu
        pb = doc.phong_ban
        trangThai = doc.trang_thai
        ngayHL = doc.ngay_hieu_luc
        if (doc.trang_thai === "het_hieu_luc" && doc.ma_tai_lieu) {
          const activeMatch = activeByCode.get(doc.ma_tai_lieu.trim().toLowerCase())
          if (activeMatch && activeMatch.id !== doc.id) {
            newDocId = activeMatch.id
            newDocMa = activeMatch.lan_ban_hanh
          }
        }
      } else if (itemType === "form") {
        const form = formsMap.get(itemId)
        if (!form) continue
        const steps = Array.isArray(form.thu_tu_ky_json) ? form.thu_tu_ky_json : []
        const inSteps = steps.some((s) => s && stepSignerUserId(s) === uid)
        const tmpl = form.template_doc_id ? tmplMap.get(form.template_doc_id) : null
        if (
          form.nguoi_tao === uid ||
          form.xem_xet_user_id === uid ||
          form.phe_duyet_user_id === uid ||
          inSteps ||
          canViewDeptRecord({ phong_ban: tmpl?.phong_ban }, docViewer)
        ) {
          canSee = true
        }
        if (isIsoFormApprover(form, uid)) canManage = true
        ma = tmpl?.ma_tai_lieu || "Biểu mẫu"
        ten = form.tieu_de || tmpl?.ten_tai_lieu || "Hồ sơ thực hiện"
        loai = "Hồ sơ thực hiện"
        pb = tmpl?.phong_ban || null
        trangThai = form.trang_thai
        ngayHL = form.ky_phe_duyet_at
      } else {
        const sys = sysMap.get(itemId)
        if (!sys) continue
        const isSysParticipant =
          sys.nguoi_lap_id === uid || (Array.isArray(sys.nguoi_ky_ids) && sys.nguoi_ky_ids.includes(uid))
        const isLeader =
          viewerScope.isBoardLeader || (!!viewerScope.leaderDeptCode && sys.phong_ban === viewerScope.leaderDeptCode)
        if (canViewDeptRecord({ phong_ban: sys.phong_ban, participantIds: [sys.nguoi_lap_id, ...(sys.nguoi_ky_ids || [])] }, docViewer)) {
          canSee = true
        }
        if (isLeader || isSysParticipant) canManage = true
        ma = sys.ma_tai_lieu
        ten = sys.tieu_de
        loai = "Tài liệu hệ thống"
        pb = sys.phong_ban
        trangThai = sys.trang_thai
        ngayHL = sys.phe_duyet_luc || sys.ngay
        sysModun = sys.modun
      }

      if (!canSee) continue

      // Người không quản lý phân phối: chỉ thấy lượt giao cho CHÍNH mình hoặc lượt do mình phân phối —
      // không lộ danh sách người nhận khác (2026-12-15).
      const visibleRows = canManage
        ? rows
        : rows.filter((r) => r.recipient_user_id === uid || batchesMap.get(r.batch_id)?.distributed_by === uid)
      if (visibleRows.length === 0) continue

      const recipients: IsoDistRecipientDetail[] = visibleRows.map((r) => {
        const prof = profileMap.get(r.recipient_user_id)
        const batch = batchesMap.get(r.batch_id)
        const distByProf = batch?.distributed_by ? profileMap.get(batch.distributed_by) : null
        return {
          id: r.id,
          batch_id: r.batch_id,
          item_id: itemId,
          item_type: itemType,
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
        itemId,
        itemType,
        ma_tai_lieu: ma,
        ten_tai_lieu: ten,
        loai_tai_lieu: loai,
        phong_ban: pb,
        trang_thai: trangThai,
        ngay_hieu_luc: ngayHL,
        latest_distributed_at: recipients[0]?.created_at || "",
        canManage,
        isMyReceipt,
        new_doc_id: newDocId,
        new_doc_ma: newDocMa,
        system_modun: sysModun,
        recipients,
      })
    }

    groups.sort((a, b) => b.latest_distributed_at.localeCompare(a.latest_distributed_at))

    return NextResponse.json({ groups, departments: depts, isGlobalDistributor: isGlobal })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi server" },
      { status: isoAuthErrorStatus(err) },
    )
  }
}
