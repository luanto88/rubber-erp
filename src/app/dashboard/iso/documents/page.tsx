"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { supabase } from "@/lib/supabase"
import { getActiveFactoryId, getFreshAuthSession, type SessionUser } from "@/lib/auth"
import { IsoShell } from "../_components/iso-shell"
import { FilterBar } from "../../_components/filter-bar"
import { ResponsiveTableWrapper } from "../../_components/responsive-table-wrapper"
import { ModalShell } from "../../_components/modal-shell"
import {
  LOAI_TAI_LIEU_OPTIONS,
  ISO_STANDARD_FALLBACK,
  FORM_INSTANCE_STATUS_LABEL,
  isoDocumentTypeFallback,
  fmtDate,
  type IsoDocument,
  type IsoDocumentTypeMaster,
  type IsoFormInstanceStatus,
  type IsoStandard,
  type IsoTrangThai,
} from "../_components/iso-types"
import { canOpenIsoFile, EXPIRED_FILE_HINT } from "../_components/iso-file-access"
import {
  Plus,
  Search,
  FileText,
  Eye,
  Pencil,
  Trash2,
  Share2,
  Download,
  FileSignature,
  ShieldCheck,
  BarChart2,
  AlertTriangle,
  ExternalLink,
  Loader2,
} from "lucide-react"
import Link from "next/link"
import { DistributionModal } from "../_components/distribution-modal"
import { IsoDistributionTab } from "../_components/iso-distribution-tab"
import { IsoDocumentsStats } from "../_components/iso-stats-views"
import { PageHeaderBanner } from "../../_components/page-header-banner"
import { PageBackgroundMotif } from "../../_components/page-background-motif"
import { fetchSecureUrl, openSecureFile } from "../../_components/secure-file-open"
import {
  canCreateIsoDocument,
  canSeeIsoDocInLibrary,
  canViewIsoLibrary,
  isIsoDocParticipant,
  readCachedIsoUser,
} from "../_components/iso-access"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { ExpandableRow, ExpandHeaderCell, ExpandAllToggle } from "@/app/dashboard/_components/doc-ui/expandable-row"
import { DocCodePill } from "@/app/dashboard/_components/doc-ui/doc-code-pill"
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs"
import { IconAction, IconActionGroup } from "@/app/dashboard/_components/doc-ui/icon-action"

type DeleteBlockInfo = {
  loading: boolean
  formInstances: { id: string; tieu_de: string; trang_thai: string }[]
  formInstanceCount: number
  distributionCount: number
}

export default function IsoDocumentsPage() {
  const router = useRouter()

  const goToMauViTri = async (targetId: string, loaiTaiLieu: string, fallbackLoai?: string | null) => {
    const result = await fetchSecureUrl(`/api/iso/documents/${targetId}/file-url?variant=main`)
    if (!result.ok) {
      alert(result.error)
      return
    }
    const isExempt = ["F", "HD", "PL"].includes((fallbackLoai || "").toUpperCase())
    const skipFallback = isExempt && loaiTaiLieu.includes("-")
    const fallbackParam = !skipFallback && fallbackLoai && fallbackLoai !== loaiTaiLieu
      ? `&fallbackLoai=${encodeURIComponent(fallbackLoai)}`
      : ""
    router.push(
      `/dashboard/ky/mau-vi-tri?modun=iso&docId=${targetId}&loaiTaiLieu=${encodeURIComponent(loaiTaiLieu)}${fallbackParam}&pdfUrl=${encodeURIComponent(result.url)}&returnTo=${encodeURIComponent("/dashboard/iso/documents")}`,
    )
  }

  const [factoryId, setFactoryId] = useState<string | null>(null)
  const [userId, setUserId] = useState<string | null>(null)
  const [userRole, setUserRole] = useState("")
  const [user, setUser] = useState<SessionUser | null>(null)
  const [hasLibraryPerm, setHasLibraryPerm] = useState(true)
  const [loading, setLoading] = useState(true)
  const [docs, setDocs] = useState<IsoDocument[]>([])
  const [delConfirm, setDelConfirm] = useState<IsoDocument | null>(null)
  const [delBlockInfo, setDelBlockInfo] = useState<DeleteBlockInfo | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [delError, setDelError] = useState<string | null>(null)
  const delCheckSeqRef = useRef(0)
  const [standards, setStandards] = useState<IsoStandard[]>(ISO_STANDARD_FALLBACK)
  const [docTypes, setDocTypes] = useState<IsoDocumentTypeMaster[]>(isoDocumentTypeFallback())
  const [expandedParents, setExpandedParents] = useState<Record<string, boolean>>({})
  const [canDistribute, setCanDistribute] = useState(false)
  const [canCreate, setCanCreate] = useState(false)

  // Tab cấp 2 đồng bộ chuẩn Văn bản: Danh sách | Phân phối | Thống kê
  const [activeTab, setActiveTab] = useState<"list" | "distribution" | "stats">("list")
  const [statusTab, setStatusTab] = useState<"all" | "cho_ban" | "dang_xu_ly" | "co_hieu_luc" | "het_hieu_luc" | "tra_ve">("all")
  const [initialOnlyMine, setInitialOnlyMine] = useState(false)
  const [distRefreshKey, setDistRefreshKey] = useState(0)
  const [distToast, setDistToast] = useState<string | null>(null)
  const [distributeTarget, setDistributeTarget] = useState<{
    docIds?: string[]
    code?: string | null
    title?: string
  } | null>(null)

  // Bộ lọc
  const [search, setSearch] = useState("")
  const [filterQuyTrinh, setFilterQuyTrinh] = useState("")
  const [filterLoai, setFilterLoai] = useState("")
  const [filterTrangThai, setFilterTrangThai] = useState<IsoTrangThai | "">("")
  const [filterCap, setFilterCap] = useState("")
  const [filterStandard, setFilterStandard] = useState("")
  const [filterPhongBan, setFilterPhongBan] = useState("")

  const loadData = useCallback(async (fid: string) => {
    setLoading(true)
    try {
      const [docRes, standardRes, typeRes] = await Promise.all([
        supabase
          .from("iso_documents")
          .select(
            "id, ma_tai_lieu, ten_tai_lieu, loai_tai_lieu, phong_ban, cap_tl, chon_quy_trinh, loai_vb, lan_ban_hanh, trang_thai, soan_thao, soan_thao_user_id, created_by, xem_xet_user_id, phe_duyet_user_id, phe_duyet, ngay_hieu_luc, phan_loai_tl, parent_doc_id, updated_at, created_at, file_signed_pdf_url, file_signed_office_url, file_goc_url",
          )
          .eq("factory_id", fid)
          .order("updated_at", { ascending: false }),
        supabase
          .from("iso_standards")
          .select("id, tieu_chuan, ten_tieu_chuan, is_active, sort_order")
          .eq("is_active", true)
          .order("sort_order"),
        supabase
          .from("iso_document_types")
          .select("code, name, can_parent, can_child, force_child, allowed_departments, is_active, sort_order")
          .eq("is_active", true)
          .order("sort_order"),
      ])

      const allRows = (docRes.data || []) as IsoDocument[]
      const viewer = readCachedIsoUser()
      const session = await getFreshAuthSession()
      const viewerId = session?.user?.id ?? null
      const participantDocIds = new Set(allRows.filter((d) => isIsoDocParticipant(d, viewerId)).map((d) => d.id))
      const rows = allRows.filter((d) => canSeeIsoDocInLibrary(d, viewer, viewerId, participantDocIds))
      const standardList =
        !standardRes.error && standardRes.data?.length
          ? (standardRes.data as IsoStandard[])
          : ISO_STANDARD_FALLBACK
      if (!standardRes.error && standardRes.data?.length) setStandards(standardList)
      if (!typeRes.error && typeRes.data?.length) setDocTypes(typeRes.data as IsoDocumentTypeMaster[])

      const ids = rows.map((d) => d.id)
      const { data: links } =
        ids.length > 0
          ? await supabase.from("iso_document_standards").select("doc_id, standard_id").in("doc_id", ids).eq("factory_id", fid)
          : { data: [] as { doc_id: string; standard_id: number }[] }
      const standardById = new Map(standardList.map((s) => [s.id, s]))
      const standardsByDoc = new Map<string, IsoStandard[]>()
      for (const link of (links || []) as { doc_id: string; standard_id: number }[]) {
        const standard = standardById.get(link.standard_id)
        if (!standard) continue
        standardsByDoc.set(link.doc_id, [...(standardsByDoc.get(link.doc_id) || []), standard])
      }
      setDocs(rows.map((row) => ({ ...row, standards: standardsByDoc.get(row.id) || [] })))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const bootstrap = async () => {
      const accessUser = readCachedIsoUser()
      const canLibrary = canViewIsoLibrary(accessUser)
      setHasLibraryPerm(canLibrary)
      setCanCreate(canCreateIsoDocument(accessUser))

      // Đọc query string (?tab=distribution&mine=1 hoặc deep-link bộ lọc ?pb=NMCB&status=het_hieu_luc&loai=QT&cap=...&q=...)
      const applyIsoDocQuery = (searchStr: string) => {
        const sp = new URLSearchParams(searchStr)
        const tabParam = sp.get("tab")
        if (tabParam === "distribution" || tabParam === "stats" || tabParam === "list") {
          setActiveTab(canLibrary ? tabParam : "distribution")
        } else if (!canLibrary) {
          setActiveTab("distribution")
        } else if (sp.get("pb") || sp.get("status") || sp.get("loai") || sp.get("cap") || sp.get("q")) {
          setActiveTab("list")
        }
        if (sp.get("mine") === "1" || !canLibrary) {
          setInitialOnlyMine(true)
        }
        const pb = sp.get("pb")
        if (pb) setFilterPhongBan(pb)
        const qt = sp.get("qt") || sp.get("quy_trinh")
        if (qt === "Soạn thảo" || qt === "Soát xét") setFilterQuyTrinh(qt)
        const loai = sp.get("loai")
        if (loai) setFilterLoai(loai)
        const cap = sp.get("cap")
        if (cap) setFilterCap(cap)
        const q = sp.get("q")
        if (q) setSearch(q)
        const st = sp.get("status")
        if (st === "cho_ban" || st === "dang_xu_ly" || st === "co_hieu_luc" || st === "het_hieu_luc" || st === "tra_ve") {
          setStatusTab(st)
          setFilterTrangThai("")
        } else if (st === "draft" || st === "cho_xem_xet" || st === "cho_phe_duyet" || st === "bi_tu_choi_phe_duyet") {
          setStatusTab("all")
          setFilterTrangThai(st)
        }
      }

      if (typeof window !== "undefined") {
        applyIsoDocQuery(window.location.search)
      } else if (!canLibrary) {
        setActiveTab("distribution")
        setInitialOnlyMine(true)
      }

      const fid = await getActiveFactoryId()
      if (!fid) {
        setLoading(false)
        return
      }
      const session = await getFreshAuthSession()
      const uid = session?.user?.id
      if (uid) {
        setUserId(uid)
        const cachedUser = JSON.parse(localStorage.getItem("erp_user") || "{}") as SessionUser
        setUser(cachedUser)
        const profRes = await supabase.from("profiles").select("role").eq("id", uid).single()
        if (profRes.data) setUserRole(profRes.data.role || "")
        setCanDistribute(
          profRes.data?.role === "admin" ||
            (Array.isArray(cachedUser.permissions) && cachedUser.permissions.includes("iso.distribute")),
        )
      }
      setFactoryId(fid)
    }
    void bootstrap()

    const onAiQuery = (ev: Event) => {
      const detail = (ev as CustomEvent<{ href?: string }>).detail
      if (!detail?.href) return
      const u = new URL(detail.href, window.location.origin)
      if (u.pathname !== window.location.pathname) return
      const sp = u.searchParams
      const tabParam = sp.get("tab")
      if (tabParam === "distribution" || tabParam === "stats" || tabParam === "list") setActiveTab(tabParam)
      else setActiveTab("list")
      setFilterPhongBan(sp.get("pb") || "")
      const qt = sp.get("qt") || sp.get("quy_trinh") || ""
      setFilterQuyTrinh(qt === "Soạn thảo" || qt === "Soát xét" ? qt : "")
      setFilterLoai(sp.get("loai") || "")
      setFilterCap(sp.get("cap") || "")
      setSearch(sp.get("q") || "")
      const st = sp.get("status")
      if (st === "cho_ban" || st === "dang_xu_ly" || st === "co_hieu_luc" || st === "het_hieu_luc" || st === "tra_ve") {
        setStatusTab(st)
        setFilterTrangThai("")
      } else if (st === "draft" || st === "cho_xem_xet" || st === "cho_phe_duyet" || st === "bi_tu_choi_phe_duyet") {
        setStatusTab("all")
        setFilterTrangThai(st)
      } else {
        setStatusTab("all")
        setFilterTrangThai("")
      }
    }
    window.addEventListener("doc-ai:apply-query", onAiQuery)
    return () => {
      window.removeEventListener("doc-ai:apply-query", onAiQuery)
    }
  }, [])

  useEffect(() => {
    if (factoryId && hasLibraryPerm) void loadData(factoryId)
    else if (factoryId && !hasLibraryPerm) setLoading(false)
  }, [factoryId, hasLibraryPerm, loadData])

  const closeDeleteModal = () => {
    if (deleting) return
    delCheckSeqRef.current += 1
    setDelConfirm(null)
    setDelBlockInfo(null)
    setDelError(null)
  }

  const openDeleteConfirm = async (doc: IsoDocument) => {
    const seq = ++delCheckSeqRef.current
    setDelConfirm(doc)
    setDelError(null)
    setDeleting(false)

    if (!factoryId) {
      setDelBlockInfo({ loading: false, formInstances: [], formInstanceCount: 0, distributionCount: 0 })
      return
    }

    setDelBlockInfo({ loading: true, formInstances: [], formInstanceCount: 0, distributionCount: 0 })

    const [instRes, distRes] = await Promise.all([
      supabase
        .from("iso_form_instances")
        .select("id, tieu_de, trang_thai", { count: "exact" })
        .eq("factory_id", factoryId)
        .eq("template_doc_id", doc.id)
        .order("created_at", { ascending: false })
        .limit(5),
      supabase
        .from("iso_distribution_recipients")
        .select("id", { count: "exact", head: true })
        .eq("factory_id", factoryId)
        .eq("iso_document_id", doc.id),
    ])

    if (delCheckSeqRef.current !== seq) return

    const formInstances = (instRes.data || []) as { id: string; tieu_de: string; trang_thai: string }[]
    setDelBlockInfo({
      loading: false,
      formInstances,
      formInstanceCount: instRes.count ?? formInstances.length,
      distributionCount: distRes.count ?? 0,
    })
  }

  const handleDeleteDoc = async (docId: string) => {
    if (!factoryId) return
    setDeleting(true)
    setDelError(null)
    try {
      const { data, error } = await supabase.from("iso_documents").delete().eq("id", docId).select("id")
      if (error) {
        if (error.code === "23503") {
          const detail = `${error.message || ""} ${error.details || ""}`
          if (detail.includes("iso_form_instances")) {
            setDelError(
              "Không thể xóa vì tài liệu này đang có hồ sơ thực hiện liên quan. Vui lòng vào mục Thực hiện hồ sơ ISO để xóa các hồ sơ đó trước (lịch sử thao tác của từng hồ sơ sẽ tự động xóa theo), sau đó quay lại xóa tài liệu.",
            )
          } else if (detail.includes("iso_distribution_recipients")) {
            setDelError(
              "Không thể xóa vì tài liệu này đang có lượt phân phối. Vui lòng vào tab Phân phối để thu hồi toàn bộ lượt phân phối trước, sau đó quay lại xóa tài liệu.",
            )
          } else {
            setDelError(`Không thể xóa vì tài liệu đang có dữ liệu liên quan trong hệ thống (${error.message}).`)
          }
        } else {
          setDelError(`Xóa tài liệu thất bại: ${error.message}`)
        }
        return
      }
      if (!data || data.length === 0) {
        setDelError(
          "Không thể xóa tài liệu: bạn không có quyền xóa tài liệu ở trạng thái này hoặc tài liệu thuộc nhà máy khác.",
        )
        return
      }
      delCheckSeqRef.current += 1
      setDelConfirm(null)
      setDelBlockInfo(null)
      setDelError(null)
      void loadData(factoryId)
    } finally {
      setDeleting(false)
    }
  }

  const isMyTurnToAct = useCallback(
    (d: IsoDocument): boolean => {
      if (!userId) return false
      if (d.trang_thai === "cho_xem_xet" && d.xem_xet_user_id === userId) return true
      if (d.trang_thai === "cho_phe_duyet" && d.phe_duyet_user_id === userId) return true
      if (d.trang_thai === "bi_tu_choi_phe_duyet" && d.xem_xet_user_id === userId) return true
      return false
    },
    [userId],
  )

  const statusCounts = useMemo(() => {
    return {
      all: docs.length,
      cho_ban: docs.filter((d) => isMyTurnToAct(d)).length,
      dang_xu_ly: docs.filter((d) => d.trang_thai === "cho_xem_xet" || d.trang_thai === "cho_phe_duyet").length,
      co_hieu_luc: docs.filter((d) => d.trang_thai === "co_hieu_luc").length,
      het_hieu_luc: docs.filter((d) => d.trang_thai === "het_hieu_luc").length,
      tra_ve: docs.filter((d) => d.trang_thai === "tra_ve" || d.trang_thai === "bi_tu_choi_phe_duyet").length,
    }
  }, [docs, isMyTurnToAct])

  const filtered = useMemo(() => {
    return docs.filter((d) => {
      if (statusTab === "cho_ban" && !isMyTurnToAct(d)) return false
      if (statusTab === "dang_xu_ly" && d.trang_thai !== "cho_xem_xet" && d.trang_thai !== "cho_phe_duyet") return false
      if (statusTab === "co_hieu_luc" && d.trang_thai !== "co_hieu_luc") return false
      if (statusTab === "het_hieu_luc" && d.trang_thai !== "het_hieu_luc") return false
      if (statusTab === "tra_ve" && d.trang_thai !== "tra_ve" && d.trang_thai !== "bi_tu_choi_phe_duyet") return false

      const q = search.toLowerCase()
      if (q && !d.ma_tai_lieu?.toLowerCase().includes(q) && !d.ten_tai_lieu.toLowerCase().includes(q)) return false
      if (filterQuyTrinh && d.chon_quy_trinh !== filterQuyTrinh) return false
      if (filterStandard && !(d.standards || []).some((s) => String(s.id) === filterStandard)) return false
      if (filterLoai && d.loai_tai_lieu !== filterLoai) return false
      if (filterTrangThai && d.trang_thai !== filterTrangThai) return false
      if (filterCap && d.cap_tl !== filterCap) return false
      if (filterPhongBan && d.phong_ban !== filterPhongBan) return false
      return true
    })
  }, [docs, statusTab, isMyTurnToAct, search, filterQuyTrinh, filterStandard, filterLoai, filterTrangThai, filterCap, filterPhongBan])

  const phongBanOptions = useMemo(
    () => [...new Set(docs.map((d) => d.phong_ban).filter((pb): pb is string => !!pb))].sort(),
    [docs],
  )
  const isChildDoc = (item: IsoDocument) => item.phan_loai_tl === "con" || !!item.parent_doc_id
  const docById = filtered.reduce<Record<string, IsoDocument>>((acc, item) => {
    acc[item.id] = item
    return acc
  }, {})
  const inferParentCode = (ma: string, loai: string | null | undefined): string | null => {
    if (!ma || !loai) return null
    const maCha = ma.replace(new RegExp(`-${loai}\\d+$`, "i"), "")
    return maCha !== ma ? maCha : null
  }
  const resolveParentId = (item: IsoDocument): string | null => {
    if (item.parent_doc_id) return docById[item.parent_doc_id] ? item.parent_doc_id : null
    const maCha = inferParentCode(item.ma_tai_lieu || "", item.loai_tai_lieu)
    if (!maCha) return null
    return filtered.find((d) => d.ma_tai_lieu === maCha && !isChildDoc(d))?.id ?? null
  }
  const shouldNestChild = (item: IsoDocument) => (!isChildDoc(item) ? false : !!resolveParentId(item))
  const parentRows = filtered.filter((item) => !isChildDoc(item) || !shouldNestChild(item))
  const childrenByParent = filtered
    .filter((item) => shouldNestChild(item))
    .reduce<Record<string, IsoDocument[]>>((acc, item) => {
      const parentId = resolveParentId(item)
      if (parentId) acc[parentId] = [...(acc[parentId] || []), item]
      return acc
    }, {})

  const renderCapBadge = (cap: string | null | undefined) => {
    if (!cap) return <span className="text-slate-300">—</span>
    if (cap === "Cấp 1") {
      return (
        <span className="inline-flex rounded-full border border-amber-200/80 bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-700">
          Cấp 1
        </span>
      )
    }
    return (
      <span className="inline-flex rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700">
        {cap}
      </span>
    )
  }

  const renderLoaiBadge = (loai: string | null | undefined) => {
    if (!loai) return <span className="text-slate-300">—</span>
    const u = loai.toUpperCase()
    if (u === "F" || u === "BM" || u.includes("BIỂU MẪU")) {
      return (
        <span className="inline-flex rounded-md border border-brand-200/80 bg-brand-50 px-2 py-0.5 text-xs font-bold text-brand-700">
          {loai}
        </span>
      )
    }
    if (u === "HD" || u.includes("HƯỚNG DẪN")) {
      return (
        <span className="inline-flex rounded-md border border-brand-200/80 bg-brand-50 px-2 py-0.5 text-xs font-bold text-brand-800">
          {loai}
        </span>
      )
    }
    return (
      <span className="inline-flex rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700">
        {loai}
      </span>
    )
  }

  const renderQuyTrinhBadge = (qt: string | null | undefined) => {
    if (!qt) return null
    if (qt === "Soát xét") {
      return (
        <span className="rounded border border-amber-200/70 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
          Soát xét
        </span>
      )
    }
    return (
      <span className="rounded border border-emerald-200/70 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
        Soạn thảo
      </span>
    )
  }

  const trangThaiOptions: { value: IsoTrangThai | ""; label: string }[] = [
    { value: "", label: "Tất cả trạng thái" },
    { value: "draft", label: "Nháp" },
    { value: "cho_xem_xet", label: "Chờ xem xét" },
    { value: "cho_phe_duyet", label: "Chờ phê duyệt" },
    { value: "co_hieu_luc", label: "Có hiệu lực" },
    { value: "het_hieu_luc", label: "Hết hiệu lực" },
    { value: "tra_ve", label: "Trả về" },
    { value: "bi_tu_choi_phe_duyet", label: "Phê duyệt từ chối" },
  ]
  const typeOptions = docTypes.length > 0 ? docTypes.map((type) => type.code) : [...LOAI_TAI_LIEU_OPTIONS]
  const isAdmin = userRole === "admin"

  const topTabs = hasLibraryPerm
    ? [
        { key: "list" as const, label: "Danh sách", icon: FileText },
        { key: "distribution" as const, label: "Phân phối", icon: Share2 },
        { key: "stats" as const, label: "Thống kê", icon: BarChart2 },
      ]
    : [{ key: "distribution" as const, label: "Phân phối", icon: Share2 }]

  return (
    <IsoShell>
      <div className="space-y-4">
        <PageBackgroundMotif theme="rubber" />
        <PageHeaderBanner
          title="Tài liệu ISO"
          subtitle="Quy trình, hướng dẫn, biểu mẫu và tiêu chuẩn"
          theme="rubber"
          icon={ShieldCheck}
          collapsible={true}
          storageKey="banner_collapsed_iso_documents"
          action={
            <>
              {canDistribute && (
                <button
                  onClick={() => setDistributeTarget({})}
                  className="flex items-center gap-2 rounded-xl border border-white/40 bg-white/15 px-4 py-2.5 font-bold text-white transition-all hover:bg-white/25 active:scale-95"
                >
                  <Share2 size={15} /> Phân phối
                </button>
              )}
              {canCreate && (
                <Link
                  href="/dashboard/iso/documents/new-doc"
                  className="flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 font-bold text-brand-800 shadow-md transition-all hover:bg-brand-50 active:scale-95"
                >
                  <Plus size={16} /> Tạo tài liệu
                </Link>
              )}
            </>
          }
        />

        {/* Tab cấp 2 (Danh sách / Phân phối / Thống kê) + lọc nhanh trạng thái — đồng bộ Văn bản */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedTabs
            ariaLabel="Chế độ xem tài liệu ISO"
            value={activeTab}
            onChange={(k) => setActiveTab(k)}
            items={topTabs}
          />
          {activeTab === "list" && hasLibraryPerm && (
            <SegmentedTabs
              size="sm"
              ariaLabel="Lọc nhanh theo trạng thái"
              value={statusTab}
              onChange={(k) => setStatusTab(k)}
              items={[
                { key: "all", label: "Tất cả", count: statusCounts.all },
                { key: "cho_ban", label: "Chờ bạn duyệt", count: statusCounts.cho_ban, alertCount: true },
                { key: "dang_xu_ly", label: "Đang xử lý", count: statusCounts.dang_xu_ly },
                { key: "co_hieu_luc", label: "Có hiệu lực", count: statusCounts.co_hieu_luc },
                { key: "het_hieu_luc", label: "Hết hiệu lực", count: statusCounts.het_hieu_luc },
                { key: "tra_ve", label: "Trả về", count: statusCounts.tra_ve },
              ]}
            />
          )}
        </div>

        {distToast && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-800">
            {distToast}
          </div>
        )}

        {/* Tab Phân phối & Theo dõi */}
        {activeTab === "distribution" && factoryId && (
          <IsoDistributionTab
            factoryId={factoryId}
            scope="document"
            canDistribute={canDistribute}
            isAdmin={isAdmin}
            refreshKey={distRefreshKey}
            initialOnlyMine={initialOnlyMine}
            onOpenDistribute={(item) =>
              setDistributeTarget({
                docIds: [item.id],
                code: item.ma_tai_lieu,
                title: item.ten_tai_lieu,
              })
            }
          />
        )}

        {/* Tab Thống kê */}
        {activeTab === "stats" && hasLibraryPerm && <IsoDocumentsStats docs={docs} loading={loading} />}

        {/* Tab Danh sách */}
        {activeTab === "list" && hasLibraryPerm && (
          <>
            {(() => {
              const activeFilterCount = [search, filterQuyTrinh, filterStandard, filterLoai, filterTrangThai, filterCap, filterPhongBan].filter(Boolean).length
              const hasActiveFilters = activeFilterCount > 0
              const selectCls = "h-10 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-[13px] text-slate-700 outline-none focus:border-brand-500 2xl:px-3 2xl:text-sm"
              return (
                <FilterBar layout="grid" gridCols="md:grid-cols-3 lg:grid-cols-6" activeCount={activeFilterCount}>
                  <div className="col-span-full flex items-center gap-3">
                    <div className="relative flex-1">
                      <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        placeholder="Tìm mã, tên tài liệu..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="h-10 w-full rounded-xl border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-brand-500"
                      />
                    </div>
                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearch("")
                          setFilterQuyTrinh("")
                          setFilterStandard("")
                          setFilterLoai("")
                          setFilterTrangThai("")
                          setFilterCap("")
                          setFilterPhongBan("")
                        }}
                        className="h-10 shrink-0 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm font-bold text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-800"
                      >
                        Xóa lọc
                      </button>
                    )}
                  </div>
                  <select
                    aria-label="Lọc theo quy trình"
                    value={filterQuyTrinh}
                    onChange={(e) => setFilterQuyTrinh(e.target.value)}
                    className={selectCls}
                  >
                    <option value="">Tất cả quy trình</option>
                    <option value="Soạn thảo">Soạn thảo</option>
                    <option value="Soát xét">Soát xét</option>
                  </select>
                  <select
                    aria-label="Lọc theo tiêu chuẩn"
                    value={filterStandard}
                    onChange={(e) => setFilterStandard(e.target.value)}
                    className={selectCls}
                  >
                    <option value="">Tất cả tiêu chuẩn</option>
                    {standards.map((standard) => (
                      <option key={standard.id} value={standard.id}>
                        {standard.tieu_chuan}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Lọc theo loại tài liệu"
                    value={filterLoai}
                    onChange={(e) => setFilterLoai(e.target.value)}
                    className={selectCls}
                  >
                    <option value="">Tất cả loại</option>
                    {typeOptions.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Lọc theo trạng thái"
                    value={filterTrangThai}
                    onChange={(e) => setFilterTrangThai(e.target.value as IsoTrangThai | "")}
                    className={selectCls}
                  >
                    {trangThaiOptions.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Lọc theo cấp tài liệu"
                    value={filterCap}
                    onChange={(e) => setFilterCap(e.target.value)}
                    className={selectCls}
                  >
                    <option value="">Tất cả cấp</option>
                    <option value="Cấp 1">Cấp 1</option>
                    <option value="Cấp 2">Cấp 2</option>
                  </select>
                  <select
                    aria-label="Lọc theo phòng ban"
                    value={filterPhongBan}
                    onChange={(e) => setFilterPhongBan(e.target.value)}
                    className={selectCls}
                  >
                    <option value="">Tất cả phòng ban</option>
                    {phongBanOptions.map((pb) => (
                      <option key={pb} value={pb}>
                        {pb}
                      </option>
                    ))}
                  </select>
                </FilterBar>
              )
            })()}

            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              {loading ? (
                <div className="p-10 text-center text-sm text-slate-400">Đang tải...</div>
              ) : filtered.length === 0 ? (
                <div className="p-10 text-center">
                  <FileText size={36} className="mx-auto mb-2 text-slate-300" />
                  <p className="text-sm text-slate-400">
                    {docs.length === 0 ? "Chưa có tài liệu nào" : "Không có kết quả phù hợp"}
                  </p>
                </div>
              ) : (
                <ResponsiveTableWrapper className="rounded-none border-0 shadow-none">
                  {(() => {
                    const ids = parentRows.filter((d) => (childrenByParent[d.id] || []).length > 0).map((d) => d.id)
                    const allExpanded = ids.length > 0 && ids.every((id) => expandedParents[id])
                    return (
                      <div className="flex justify-end border-b border-slate-100 px-3 py-2">
                        <ExpandAllToggle
                          allExpanded={allExpanded}
                          disabled={ids.length === 0}
                          onExpandAll={() => setExpandedParents(Object.fromEntries(ids.map((id) => [id, true])))}
                          onCollapseAll={() => setExpandedParents({})}
                        />
                      </div>
                    )
                  })()}
                  <table className="enterprise-table">
                    <thead>
                      <tr>
                        <th className="px-4 py-3 text-left font-semibold">Mã tài liệu</th>
                        <th className="px-4 py-3 text-left font-semibold">Tên tài liệu</th>
                        <th className="hidden px-4 py-3 text-left font-semibold sm:table-cell">Loại</th>
                        <th className="hidden px-4 py-3 text-left font-semibold md:table-cell">Phòng ban</th>
                        <th className="hidden px-4 py-3 text-left font-semibold lg:table-cell">Lần BH</th>
                        <th className="hidden px-4 py-3 text-left font-semibold lg:table-cell">Cấp</th>
                        <th className="px-4 py-3 text-left font-semibold">Trạng thái</th>
                        <th className="hidden px-4 py-3 text-left font-semibold xl:table-cell">Ngày HLực</th>
                        <ExpandHeaderCell>Thao tác</ExpandHeaderCell>
                      </tr>
                    </thead>
                    <tbody>
                      {parentRows.map((doc) => {
                        const childRows = childrenByParent[doc.id] || []
                        const isExpanded = !!expandedParents[doc.id]
                        const renderDocActions = (d: IsoDocument, isChild: boolean) => {
                          const canEditDoc =
                            (d.trang_thai === "draft" && (d.soan_thao_user_id === userId || d.created_by === userId)) || isAdmin
                          const canDeleteDoc =
                            (d.trang_thai === "draft" && (d.soan_thao_user_id === userId || d.created_by === userId)) || isAdmin
                          const canOpenDocFile = canOpenIsoFile(d.trang_thai, user, d, userId)
                          const hasDocFile = !!(d.file_signed_pdf_url || d.file_signed_office_url || d.file_goc_url)
                          const canDistributeRow = !isChild && d.trang_thai === "co_hieu_luc" && (canDistribute || d.phe_duyet_user_id === userId)
                          const needsMySign = !isChild && isMyTurnToAct(d)

                          return (
                            <IconActionGroup>
                              {needsMySign && (
                                <Link
                                  href={`/dashboard/iso/documents/${d.id}`}
                                  onClick={(e) => e.stopPropagation()}
                                  title="Đến lượt bạn ký duyệt — bấm để xử lý ngay"
                                  className="mr-1 inline-flex items-center gap-1 rounded-lg bg-gradient-to-br from-brand-600 to-brand-800 px-2.5 py-1 text-xs font-bold text-white shadow-sm transition-all hover:from-brand-700 hover:to-brand-900 active:scale-95"
                                >
                                  <FileSignature size={12} />
                                  <span>Ký ngay</span>
                                </Link>
                              )}
                              <IconAction icon={Eye} label="Xem chi tiết tài liệu" href={`/dashboard/iso/documents/${d.id}`} />
                              {canDistributeRow && (
                                <IconAction
                                  icon={Share2}
                                  label="Phân phối tài liệu"
                                  tone="sky"
                                  onClick={() =>
                                    setDistributeTarget({
                                      docIds: [d.id],
                                      code: d.ma_tai_lieu,
                                      title: d.ten_tai_lieu,
                                    })
                                  }
                                />
                              )}
                              {!canOpenDocFile ? (
                                <span title={EXPIRED_FILE_HINT} className="cursor-not-allowed rounded-lg p-1.5 text-slate-200">
                                  <Download size={14} />
                                </span>
                              ) : hasDocFile ? (
                                <IconAction
                                  icon={Download}
                                  label="Tải tài liệu về máy"
                                  onClick={() =>
                                    void openSecureFile(`/api/iso/documents/${d.id}/file-url?variant=main&download=1`)
                                  }
                                />
                              ) : (
                                <IconAction icon={Download} label="Mở tài liệu" href={`/dashboard/iso/documents/${d.id}`} />
                              )}
                              {canEditDoc && (
                                <IconAction icon={Pencil} label="Sửa tài liệu" tone="amber" href={`/dashboard/iso/documents/${d.id}`} />
                              )}
                              {hasDocFile && canEditDoc && (
                                <IconAction
                                  icon={FileSignature}
                                  label="Cài đặt mẫu vị trí ký"
                                  tone="brand"
                                  onClick={() => void goToMauViTri(d.id, d.ma_tai_lieu || d.loai_tai_lieu || "", d.loai_tai_lieu)}
                                />
                              )}
                              {canDeleteDoc && (
                                <IconAction icon={Trash2} label="Xóa tài liệu" tone="danger" onClick={() => void openDeleteConfirm(d)} />
                              )}
                            </IconActionGroup>
                          )
                        }

                        const childTable = (
                          <table className="enterprise-table dense">
                            <thead>
                              <tr>
                                <th>Mã hồ sơ</th>
                                <th>Tên hồ sơ</th>
                                <th className="hidden sm:table-cell">Loại</th>
                                <th className="hidden lg:table-cell">Lần BH</th>
                                <th>Trạng thái</th>
                                <th className="hidden md:table-cell">Ngày HLực</th>
                                <th className="text-right">Thao tác</th>
                              </tr>
                            </thead>
                            <tbody>
                              {childRows.map((child) => (
                                <tr key={child.id}>
                                  <td onClick={(e) => e.stopPropagation()}>
                                    <Link href={`/dashboard/iso/documents/${child.id}`} className="hover:opacity-80">
                                      <DocCodePill code={child.ma_tai_lieu} muted />
                                    </Link>
                                  </td>
                                  <td>
                                    <div className="line-clamp-1 font-medium text-slate-700">{child.ten_tai_lieu}</div>
                                    {child.chon_quy_trinh && (
                                      <div className="mt-1 flex flex-wrap gap-1">
                                        {renderQuyTrinhBadge(child.chon_quy_trinh)}
                                      </div>
                                    )}
                                  </td>
                                  <td className="hidden sm:table-cell">{renderLoaiBadge(child.loai_tai_lieu)}</td>
                                  <td className="hidden text-center font-mono text-xs text-slate-600 lg:table-cell">
                                    {child.lan_ban_hanh}
                                  </td>
                                  <td>
                                    <StatusBadge domain="iso" status={child.trang_thai} />
                                  </td>
                                  <td className="hidden text-xs text-slate-500 md:table-cell">{fmtDate(child.ngay_hieu_luc)}</td>
                                  <td className="text-right">{renderDocActions(child, true)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )

                        return (
                          <ExpandableRow
                            key={doc.id}
                            expanded={isExpanded}
                            onToggle={() => setExpandedParents((prev) => ({ ...prev, [doc.id]: !prev[doc.id] }))}
                            canExpand={childRows.length > 0}
                            colSpan={9}
                            label={`Xem ${childRows.length} hồ sơ trong bộ`}
                            endCell={renderDocActions(doc, false)}
                            detail={childTable}
                          >
                            <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                              <div className="flex items-center gap-2">
                                <Link href={`/dashboard/iso/documents/${doc.id}`} className="hover:opacity-80">
                                  <DocCodePill code={doc.ma_tai_lieu} />
                                </Link>
                                {childRows.length > 0 && (
                                  <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-slate-500">
                                    {childRows.length} hồ sơ
                                  </span>
                                )}
                              </div>
                              {doc.loai_vb === "Mật" && (
                                <span className="ml-1 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-600">
                                  Mật
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <Link
                                href={`/dashboard/iso/documents/${doc.id}`}
                                onClick={(e) => e.stopPropagation()}
                                className="line-clamp-1 font-medium text-slate-700 hover:text-brand-700"
                              >
                                {doc.ten_tai_lieu}
                              </Link>
                              {doc.soan_thao && <div className="mt-0.5 text-xs text-slate-400">ST: {doc.soan_thao}</div>}
                              {(doc.chon_quy_trinh || (doc.standards || []).length > 0) && (
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {renderQuyTrinhBadge(doc.chon_quy_trinh)}
                                  {(doc.standards || []).map((standard) => (
                                    <span
                                      key={standard.id}
                                      className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500"
                                    >
                                      {standard.tieu_chuan}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="hidden px-4 py-3 sm:table-cell">{renderLoaiBadge(doc.loai_tai_lieu)}</td>
                            <td className="hidden px-4 py-3 text-xs text-slate-500 md:table-cell">{doc.phong_ban || "—"}</td>
                            <td className="hidden px-4 py-3 text-center font-mono text-xs text-slate-600 lg:table-cell">
                              {doc.lan_ban_hanh}
                            </td>
                            <td className="hidden px-4 py-3 text-xs text-slate-500 lg:table-cell">
                              {renderCapBadge(doc.cap_tl)}
                            </td>
                            <td className="px-4 py-3">
                              {isMyTurnToAct(doc) ? (
                                <StatusBadge tone="pending" label="Chờ bạn duyệt" />
                              ) : (
                                <StatusBadge domain="iso" status={doc.trang_thai} />
                              )}
                            </td>
                            <td className="hidden px-4 py-3 text-xs text-slate-500 xl:table-cell">
                              {fmtDate(doc.ngay_hieu_luc)}
                            </td>
                          </ExpandableRow>
                        )
                      })}
                    </tbody>
                  </table>
                </ResponsiveTableWrapper>
              )}
              {filtered.length > 0 && (
                <div className="border-t border-slate-100 px-4 py-2.5 text-right text-xs text-slate-400">
                  Hiển thị {filtered.length} / {docs.length} tài liệu
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Delete confirm dialog */}
      {delConfirm && (() => {
        const hasBlockers =
          !!delBlockInfo &&
          !delBlockInfo.loading &&
          (delBlockInfo.formInstanceCount > 0 || delBlockInfo.distributionCount > 0)

        return (
          <ModalShell
            title={
              <span className="flex items-center gap-3">
                <span className={`rounded-xl p-2 ${hasBlockers ? "bg-amber-100" : "bg-red-100"}`}>
                  {hasBlockers ? (
                    <AlertTriangle size={18} className="text-amber-600" />
                  ) : (
                    <Trash2 size={18} className="text-red-600" />
                  )}
                </span>
                {hasBlockers ? "Không thể xóa tài liệu" : "Xóa tài liệu?"}
              </span>
            }
            onClose={closeDeleteModal}
            maxWidth={hasBlockers ? "md" : "sm"}
            footer={
              <>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={closeDeleteModal}
                  className="rounded-xl px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                >
                  {hasBlockers ? "Đóng" : "Hủy"}
                </button>
                <button
                  type="button"
                  disabled={deleting || delBlockInfo?.loading || hasBlockers}
                  onClick={() => void handleDeleteDoc(delConfirm.id)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {deleting && <Loader2 size={14} className="animate-spin" />}
                  {deleting ? "Đang xóa..." : "Xóa"}
                </button>
              </>
            }
          >
            <div className="space-y-3">
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                {delConfirm.ma_tai_lieu && (
                  <span className="mr-1.5 font-mono font-bold text-slate-900">{delConfirm.ma_tai_lieu}</span>
                )}
                <span className="font-semibold">{delConfirm.ten_tai_lieu}</span>
              </div>

              {delBlockInfo?.loading ? (
                <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-medium text-slate-600">
                  <Loader2 size={14} className="animate-spin text-slate-500" />
                  Đang kiểm tra dữ liệu liên quan...
                </div>
              ) : hasBlockers && delBlockInfo ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900">
                  <p className="font-bold">
                    Tài liệu này đang có dữ liệu liên quan trong hệ thống. Vui lòng xóa theo thứ tự sau:
                  </p>
                  <ol className="mt-2 list-decimal space-y-2.5 pl-4 text-xs leading-relaxed">
                    {delBlockInfo.formInstanceCount > 0 && (
                      <li>
                        <div>
                          Xóa{" "}
                          <span className="font-bold">{delBlockInfo.formInstanceCount}</span>{" "}
                          hồ sơ thực hiện đang sử dụng biểu mẫu này trong mục{" "}
                          <span className="font-bold">Thực hiện hồ sơ ISO</span> (lịch sử thao tác của từng hồ sơ sẽ tự động xóa theo).
                        </div>
                        {delBlockInfo.formInstances.length > 0 && (
                          <ul className="mt-1.5 space-y-1 rounded-lg border border-amber-200/80 bg-white/70 p-2">
                            {delBlockInfo.formInstances.map((inst) => (
                              <li key={inst.id} className="flex items-center justify-between gap-2 text-[11px]">
                                <Link
                                  href={`/dashboard/iso/forms/${inst.id}`}
                                  onClick={closeDeleteModal}
                                  className="truncate font-semibold text-amber-950 underline decoration-amber-400 underline-offset-2 hover:text-brand-700"
                                >
                                  {inst.tieu_de}
                                </Link>
                                <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                  {FORM_INSTANCE_STATUS_LABEL[inst.trang_thai as IsoFormInstanceStatus] ?? inst.trang_thai}
                                </span>
                              </li>
                            ))}
                            {delBlockInfo.formInstanceCount > delBlockInfo.formInstances.length && (
                              <li className="text-[11px] font-medium text-amber-800">
                                … và {delBlockInfo.formInstanceCount - delBlockInfo.formInstances.length} hồ sơ khác
                              </li>
                            )}
                          </ul>
                        )}
                        <Link
                          href="/dashboard/iso/forms"
                          onClick={closeDeleteModal}
                          className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                        >
                          Mở mục Thực hiện hồ sơ ISO
                          <ExternalLink size={12} />
                        </Link>
                      </li>
                    )}

                    {delBlockInfo.distributionCount > 0 && (
                      <li>
                        <div>
                          Thu hồi toàn bộ{" "}
                          <span className="font-bold">{delBlockInfo.distributionCount}</span>{" "}
                          lượt phân phối của tài liệu này tại tab <span className="font-bold">Phân phối</span>.
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            closeDeleteModal()
                            setActiveTab("distribution")
                          }}
                          className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                        >
                          Mở tab Phân phối
                        </button>
                      </li>
                    )}

                    <li>
                      Quay lại danh sách <span className="font-bold">Tài liệu ISO</span> và bấm{" "}
                      <span className="font-bold">Xóa</span> tài liệu này.
                    </li>
                  </ol>
                </div>
              ) : (
                <p className="text-sm text-slate-600">
                  Hành động này không thể hoàn tác. Tài liệu và file liên quan sẽ bị xóa vĩnh viễn.
                </p>
              )}

              {delError && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
                  {delError}
                </div>
              )}
            </div>
          </ModalShell>
        )
      })()}

      {/* Distribution modal chuẩn eOffice */}
      {distributeTarget && factoryId && (
        <DistributionModal
          factoryId={factoryId}
          userId={userId || undefined}
          initialDocIds={distributeTarget.docIds}
          formCode={distributeTarget.code || undefined}
          formTitle={distributeTarget.title || undefined}
          onClose={() => setDistributeTarget(null)}
          onSuccess={(distributed, skipped) => {
            setDistRefreshKey((k) => k + 1)
            const msg =
              distributed > 0
                ? `Đã phân phối tài liệu đến ${distributed} lượt nhận${skipped > 0 ? ` (bỏ qua ${skipped} người đã nhận trước đó)` : ""}.`
                : "Tất cả người được chọn đã nhận phân phối tài liệu này trước đó."
            setDistToast(msg)
            setTimeout(() => setDistToast(null), 4000)
          }}
        />
      )}
    </IsoShell>
  )
}
