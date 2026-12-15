"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import {
  Search,
  Plus,
  FolderOpen,
  AlertTriangle,
  FileText,
  Loader2,
  Sparkles,
  RefreshCw,
  ClipboardList,
  Eye,
  Pencil,
  Trash2,
  Download,
  Share2,
  ClipboardCheck,
  X,
  BarChart2,
  Database,
} from "lucide-react"
import { supabase } from "@/lib/supabase"
import { getActiveFactoryId, getFreshAuthSession } from "@/lib/auth"
import { IsoShell } from "../_components/iso-shell"
import { ModalShell } from "../../_components/modal-shell"
import { DistributionModal } from "../_components/distribution-modal"
import { IsoDistributionTab } from "../_components/iso-distribution-tab"
import { IsoFormsStats } from "../_components/iso-stats-views"
import {
  SystemRecordsTab,
  type SystemRecordRowWithPerm,
  type SystemRecordsInitialFilters,
} from "./_components/system-records-tab"
import { ResponsiveTableWrapper } from "../../_components/responsive-table-wrapper"
import { PageHeaderBanner } from "../../_components/page-header-banner"
import { PageBackgroundMotif } from "../../_components/page-background-motif"
import { fetchSecureUrl, openSecureFile } from "../../_components/secure-file-open"
import { authFetch } from "@/lib/auth-fetch"
import {
  canCreateIsoDocument,
  canCreateIsoForm,
  canSeeAllIsoForms,
  isFormInstanceRelated,
  readCachedIsoUser,
} from "../_components/iso-access"
import {
  fmtDate,
  FORM_INSTANCE_STATUS_LABEL,
  LOAI_TAI_LIEU_LABEL,
  stepSignerUserId,
  type IsoFormInstance,
  type IsoFormInstanceStatus,
  type TemplateSearchResult,
  type ThuTuKyStep,
} from "../_components/iso-types"
import { FormStatusBadge } from "../_components/form-status-badge"
import { SegmentedTabs } from "../../_components/doc-ui/segmented-tabs"
import { FilterBar } from "../../_components/filter-bar"
import { FilterMultiSelect } from "../../_components/filter-multi-select"
import { DocCodePill } from "../../_components/doc-ui/doc-code-pill"
import { IconAction, IconActionGroup } from "../../_components/doc-ui/icon-action"
import type { IsoDistItemType } from "@/lib/iso-distribution"

type TemplateMeta = { ma: string | null; pb: string | null }

function factoryDayOf(ts: string | null | undefined): string {
  if (!ts) return ""
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ""
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d)
}

function isApproverOfForm(inst: IsoFormInstance, uid: string | null): boolean {
  if (!uid) return false
  if (inst.phe_duyet_user_id === uid) return true
  if ((inst.so_buoc_tong ?? 0) > 0 && Array.isArray(inst.thu_tu_ky_json) && inst.thu_tu_ky_json.length > 0) {
    const last = inst.thu_tu_ky_json[inst.thu_tu_ky_json.length - 1] as ThuTuKyStep | undefined
    if (last && stepSignerUserId(last) === uid) return true
  }
  return false
}

// ─── Clone dialog ────────────────────────────────────────────────────────────
function CloneDialog({
  template,
  onClose,
  onCloned,
  factoryId,
  userId,
}: {
  template: TemplateSearchResult
  onClose: () => void
  onCloned: (instanceId: string) => void
  factoryId: string
  userId: string
}) {
  const [tieu_de, setTieuDe] = useState(template.ten_tai_lieu)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleCreate = async () => {
    if (!tieu_de.trim()) {
      setError("Vui lòng nhập tiêu đề")
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await authFetch("/api/iso/forms/clone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templateDocId: template.id, tieu_de: tieu_de.trim(), factoryId, userId }),
      })
      const json = (await res.json()) as { instanceId?: string; isPdfOnly?: boolean; error?: string }
      if (!res.ok) {
        setError(json.error ?? "Lỗi tạo hồ sơ")
        return
      }
      if (json.isPdfOnly) {
        setError("Template này chỉ có dạng PDF — bạn sẽ cần upload file Office sau khi tạo.")
      }
      if (json.instanceId) onCloned(json.instanceId)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lỗi không xác định")
    } finally {
      setSaving(false)
    }
  }

  return (
    <ModalShell
      title="Tạo bản thực hiện"
      onClose={onClose}
      maxWidth="md"
      footer={
        <>
          <button onClick={onClose} className="rounded-xl px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100">
            Hủy
          </button>
          <button
            onClick={handleCreate}
            disabled={saving || !tieu_de.trim()}
            className="flex items-center gap-2 rounded-xl bg-brand-600 px-5 py-2 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
            Tạo hồ sơ
          </button>
        </>
      }
    >
      <div className="mb-4 rounded-xl border border-brand-100 bg-brand-50 p-3 text-sm text-brand-800">
        <div className="truncate font-bold">{template.ten_tai_lieu}</div>
        <div className="mt-0.5 text-xs font-medium text-brand-700">
          {template.ma_tai_lieu} &middot; {LOAI_TAI_LIEU_LABEL[template.loai_tai_lieu ?? ""] ?? template.loai_tai_lieu} &middot; {template.phong_ban}
        </div>
      </div>

      <label className="mb-1.5 block text-xs font-bold text-slate-600">Tiêu đề hồ sơ thực hiện</label>
      <input
        className="mb-4 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500"
        value={tieu_de}
        onChange={(e) => setTieuDe(e.target.value)}
        placeholder="Nhập tiêu đề..."
        autoFocus
      />

      {error && (
        <div className="mb-3 flex items-start gap-2 rounded-xl bg-red-50 p-3 text-xs text-red-700">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </ModalShell>
  )
}

// ─── Template card ────────────────────────────────────────────────────────────
function TemplateCard({ tmpl, onSelect }: { tmpl: TemplateSearchResult; onSelect: () => void }) {
  const pct = Math.round(tmpl.similarity * 100)
  const ext = tmpl.file_ext

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition-all hover:border-brand-300 hover:shadow-md">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-sm font-bold leading-snug text-slate-800">{tmpl.ten_tai_lieu}</div>
          <div className="mt-0.5 text-xs text-slate-400">
            {tmpl.ma_tai_lieu} &middot; {tmpl.phong_ban} &middot; LBH: {tmpl.lan_ban_hanh}
          </div>
        </div>
        <span className="shrink-0 rounded-full bg-brand-100 px-2 py-0.5 text-[10px] font-extrabold text-brand-800">
          {pct}%
        </span>
      </div>
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
          <FileText size={10} />
          {ext.toUpperCase()}
        </span>
        <button
          onClick={onSelect}
          className="flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-brand-700"
        >
          <Plus size={12} />
          Tạo bản thực hiện
        </button>
      </div>
    </div>
  )
}

// ─── Lập hồ sơ quick dialog ──────────────────────────────────────────────────
interface QuickDoc {
  id: string
  ma_tai_lieu: string
  ten_tai_lieu: string
}

function LapHoSoDialog({
  factoryId,
  userId,
  onClose,
  onCreated,
}: {
  factoryId: string
  userId: string
  onClose: () => void
  onCreated: (instanceId: string) => void
}) {
  const [phongBanList, setPhongBanList] = useState<string[]>([])
  const [phongBan, setPhongBan] = useState("")
  const [docs, setDocs] = useState<QuickDoc[]>([])
  const [selectedDocId, setSelectedDocId] = useState("")
  const [tieuDe, setTieuDe] = useState("")
  const [loadingPb, setLoadingPb] = useState(true)
  const [loadingDocs, setLoadingDocs] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const load = async () => {
      setLoadingPb(true)
      try {
        const { data } = await supabase
          .from("iso_documents")
          .select("phong_ban")
          .eq("factory_id", factoryId)
          .eq("trang_thai", "co_hieu_luc")
          .eq("phan_loai_tl", "con")
          .not("phong_ban", "is", null)
        const unique = [...new Set((data ?? []).map((d) => d.phong_ban as string))].filter(Boolean).sort()
        setPhongBanList(unique)
      } finally {
        setLoadingPb(false)
      }
    }
    void load()
  }, [factoryId])

  useEffect(() => {
    if (!phongBan) {
      setDocs([])
      setSelectedDocId("")
      setTieuDe("")
      return
    }
    const load = async () => {
      setLoadingDocs(true)
      setSelectedDocId("")
      setTieuDe("")
      try {
        const { data } = await supabase
          .from("iso_documents")
          .select("id, ma_tai_lieu, ten_tai_lieu")
          .eq("factory_id", factoryId)
          .eq("trang_thai", "co_hieu_luc")
          .eq("phan_loai_tl", "con")
          .eq("phong_ban", phongBan)
          .order("ma_tai_lieu", { ascending: true })
        setDocs((data ?? []) as QuickDoc[])
      } finally {
        setLoadingDocs(false)
      }
    }
    void load()
  }, [factoryId, phongBan])

  const handleSelectDoc = (docId: string) => {
    setSelectedDocId(docId)
    const doc = docs.find((d) => d.id === docId)
    if (doc && !tieuDe) setTieuDe(doc.ten_tai_lieu)
  }

  const handleCreate = async () => {
    if (!selectedDocId || !tieuDe.trim()) {
      setError("Vui lòng chọn biểu mẫu và nhập tiêu đề")
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await authFetch("/api/iso/forms/clone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templateDocId: selectedDocId, tieu_de: tieuDe.trim(), factoryId, userId }),
      })
      const json = (await res.json()) as { instanceId?: string; error?: string }
      if (!res.ok) {
        setError(json.error ?? "Lỗi tạo hồ sơ")
        return
      }
      if (json.instanceId) onCreated(json.instanceId)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lỗi không xác định")
    } finally {
      setSaving(false)
    }
  }

  const footer = (
    <>
      <button onClick={onClose} className="rounded-xl px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100">
        Hủy
      </button>
      <button
        onClick={handleCreate}
        disabled={saving || !selectedDocId || !tieuDe.trim()}
        className="flex items-center gap-2 rounded-xl bg-brand-600 px-5 py-2 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-50"
      >
        {saving ? <Loader2 size={14} className="animate-spin" /> : <ClipboardList size={14} />}
        Lập hồ sơ ngay
      </button>
    </>
  )

  return (
    <ModalShell
      title={
        <span className="flex items-center gap-2">
          <ClipboardList size={18} className="text-brand-600" />
          Lập hồ sơ
        </span>
      }
      onClose={onClose}
      maxWidth="md"
      footer={footer}
    >
      <div className="mb-4">
        <label className="mb-1.5 block text-xs font-bold text-slate-600">Phòng ban</label>
        {loadingPb ? (
          <div className="flex items-center gap-2 py-2 text-sm text-slate-400">
            <Loader2 size={14} className="animate-spin" /> Đang tải...
          </div>
        ) : (
          <select
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500"
            value={phongBan}
            onChange={(e) => setPhongBan(e.target.value)}
            autoFocus
          >
            <option value="">— Chọn phòng ban —</option>
            {phongBanList.map((pb) => (
              <option key={pb} value={pb}>
                {pb}
              </option>
            ))}
          </select>
        )}
      </div>

      {phongBan && (
        <div className="mb-4">
          <label className="mb-1.5 block text-xs font-bold text-slate-600">Biểu mẫu</label>
          {loadingDocs ? (
            <div className="flex items-center gap-2 py-2 text-sm text-slate-400">
              <Loader2 size={14} className="animate-spin" /> Đang tải...
            </div>
          ) : docs.length === 0 ? (
            <p className="py-2 text-sm text-slate-400">Không có biểu mẫu đang có hiệu lực</p>
          ) : (
            <select
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500"
              value={selectedDocId}
              onChange={(e) => handleSelectDoc(e.target.value)}
            >
              <option value="">— Chọn biểu mẫu —</option>
              {docs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.ma_tai_lieu} — {d.ten_tai_lieu}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {selectedDocId && (
        <div className="mb-4">
          <label className="mb-1.5 block text-xs font-bold text-slate-600">Tiêu đề hồ sơ</label>
          <input
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500"
            value={tieuDe}
            onChange={(e) => setTieuDe(e.target.value)}
            placeholder="Nhập tiêu đề hồ sơ..."
          />
        </div>
      )}

      {error && (
        <div className="mb-3 flex items-start gap-2 rounded-xl bg-red-50 p-3 text-xs text-red-700">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </ModalShell>
  )
}

// ─── Main page ────────────────────────────────────────────────────────────────
export default function IsoFormsPage() {
  const router = useRouter()
  const [factoryId, setFactoryId] = useState<string | null>(null)
  const [userId, setUserId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  // 4 tab con tách bạch: Hồ sơ thực hiện | Tài liệu hệ thống | Phân phối | Thống kê
  const [activeTab, setActiveTab] = useState<"forms" | "system" | "distribution" | "stats">("forms")

  // Search AI state
  const [searchQuery, setSearchQuery] = useState("")
  const [searchResults, setSearchResults] = useState<TemplateSearchResult[]>([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [hasSearched, setHasSearched] = useState(false)

  // Hồ sơ lập tay (iso_form_instances) — hoàn toàn tách biệt khỏi phiếu hệ thống
  const [instances, setInstances] = useState<IsoFormInstance[]>([])
  const [instLoading, setInstLoading] = useState(false)
  const [templateMeta, setTemplateMeta] = useState<Record<string, TemplateMeta>>({})
  const [filterStatus, setFilterStatus] = useState<"all" | IsoFormInstanceStatus>("all")
  const [formSearch, setFormSearch] = useState("")
  const [filterPb, setFilterPb] = useState<string[]>([])
  const [filterMa, setFilterMa] = useState<string[]>([])
  const [fromDate, setFromDate] = useState("")
  const [toDate, setToDate] = useState("")
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [zipping, setZipping] = useState<string | null>(null)

  // Tài liệu hệ thống (iso_generated_records) — tab con riêng, không làm giật bảng Hồ sơ thực hiện
  const [sysRows, setSysRows] = useState<SystemRecordRowWithPerm[]>([])
  const [sysLoading, setSysLoading] = useState(false)
  const [sysLoaded, setSysLoaded] = useState(false)
  const [sysError, setSysError] = useState<string | null>(null)
  const [sysFromDate, setSysFromDate] = useState("")
  const [sysToDate, setSysToDate] = useState("")
  const [sysInitialFilters, setSysInitialFilters] = useState<SystemRecordsInitialFilters | null>(null)
  const [viewer, setViewer] = useState<{ deptCode: string | null; leaderDeptCode: string | null; isBoardLeader: boolean } | null>(null)
  const [viewerReady, setViewerReady] = useState(false)

  // Dialogs & permissions
  const [cloneTemplate, setCloneTemplate] = useState<TemplateSearchResult | null>(null)
  const [reembedding, setReembedding] = useState(false)
  const [reembedMsg, setReembedMsg] = useState<string | null>(null)
  const [lapHoSoOpen, setLapHoSoOpen] = useState(false)
  const [userRole, setUserRole] = useState("")
  const [canLapHoSo, setCanLapHoSo] = useState(false)
  const [canReembed, setCanReembed] = useState(false)
  const [canDistributeGlobal, setCanDistributeGlobal] = useState(false)
  const [seeAllForms, setSeeAllForms] = useState(false)
  const [delConfirm, setDelConfirm] = useState<string | null>(null)
  const [deletingInst, setDeletingInst] = useState(false)
  const [delInstError, setDelInstError] = useState<string | null>(null)

  // Distribution modal + toast (dùng chung cho cả Hồ sơ thực hiện & Tài liệu hệ thống)
  const [distributeTarget, setDistributeTarget] = useState<{
    id: string
    itemType: IsoDistItemType
    title: string
    code?: string
  } | null>(null)
  const [distRefreshKey, setDistRefreshKey] = useState(0)
  const [distToast, setDistToast] = useState<string | null>(null)

  const searchInputRef = useRef<HTMLInputElement>(null)
  const instancesLoadedOnceRef = useRef(false)

  const applyUrlQueryParams = useCallback((searchStr: string) => {
    const sp = new URLSearchParams(searchStr)
    const tabParam = sp.get("tab")
    if (tabParam === "forms" || tabParam === "system" || tabParam === "distribution" || tabParam === "stats") {
      setActiveTab(tabParam)
    }
    const ma = sp.get("ma") || ""
    const pb = sp.get("pb") || ""
    const from = sp.get("from") || ""
    const to = sp.get("to") || ""
    const status = sp.get("status") || ""
    const modun = sp.get("modun") || ""
    const q = sp.get("q") || ""

    if (tabParam === "system") {
      if (from) setSysFromDate(from)
      if (to) setSysToDate(to)
      if (ma || pb || status || modun || q) {
        setSysInitialFilters({ ma, pb, status, modun, q, nonce: Date.now() })
      }
    } else if (tabParam === "forms" || (!tabParam && (ma || pb || from || to || status || q))) {
      if (from) setFromDate(from)
      if (to) setToDate(to)
      if (pb) setFilterPb([pb])
      if (ma) setFilterMa([ma])
      if (q) setFormSearch(q)
      if (
        status === "draft" ||
        status === "cho_xem_xet" ||
        status === "cho_phe_duyet" ||
        status === "da_phe_duyet" ||
        status === "tra_ve" ||
        status === "tu_choi"
      ) {
        setFilterStatus(status)
      }
    }
  }, [])

  // Bootstrap
  useEffect(() => {
    if (typeof window !== "undefined") {
      applyUrlQueryParams(window.location.search)
    }
    const onAiQuery = (ev: Event) => {
      const detail = (ev as CustomEvent<{ href?: string }>).detail
      if (!detail?.href) return
      const u = new URL(detail.href, window.location.origin)
      if (u.pathname === window.location.pathname) applyUrlQueryParams(u.search)
    }
    window.addEventListener("doc-ai:apply-query", onAiQuery)

    const bootstrap = async () => {
      try {
        const fid = await getActiveFactoryId()
        if (!fid) {
          setLoading(false)
          return
        }
        const session = await getFreshAuthSession()
        const uid = session?.user?.id
        if (!uid) {
          setLoading(false)
          return
        }
        const { data: prof } = await supabase.from("profiles").select("role").eq("id", uid).single()
        const accessUser = readCachedIsoUser()
        const role = prof?.role || ""
        setCanLapHoSo(canCreateIsoForm(accessUser))
        setCanReembed(canCreateIsoDocument(accessUser))
        setSeeAllForms(canSeeAllIsoForms(accessUser))
        setCanDistributeGlobal(
          role === "admin" || (Array.isArray(accessUser?.permissions) && accessUser.permissions.includes("iso.distribute")),
        )
        setFactoryId(fid)
        setUserId(uid)
        setUserRole(role)
      } finally {
        setLoading(false)
      }
    }
    void bootstrap()
    return () => {
      window.removeEventListener("doc-ai:apply-query", onAiQuery)
    }
  }, [applyUrlQueryParams])

  // Quy tắc thống nhất (src/lib/doc-access/rules.ts): hồ sơ của phòng ban mình (theo phòng ban biểu mẫu gốc) | tham gia |
  // được phân phối; toàn nhà máy khi có iso.forms.view_all / admin / Ban TGĐ.
  const loadInstances = useCallback(async (fid: string, uid: string | null, seeAll: boolean, deptScope: string | null) => {
    setInstLoading(true)
    try {
      const baseQuery = () =>
        supabase
          .from("iso_form_instances")
          .select("*")
          .eq("factory_id", fid)
          .order("created_at", { ascending: false })
          .limit(100)
      if (seeAll) {
        const { data } = await baseQuery()
        setInstances((data ?? []) as IsoFormInstance[])
        return
      }
      if (!uid) {
        setInstances([])
        return
      }
      const [byColumns, bySteps, shares, leaderTemplates] = await Promise.all([
        baseQuery().or(`nguoi_tao.eq.${uid},xem_xet_user_id.eq.${uid},phe_duyet_user_id.eq.${uid}`),
        baseQuery().contains("thu_tu_ky_json", JSON.stringify([{ user_id: uid }])),
        supabase
          .from("iso_distribution_recipients")
          .select("iso_form_instance_id")
          .eq("factory_id", fid)
          .eq("recipient_user_id", uid)
          .not("iso_form_instance_id", "is", null),
        deptScope
          ? supabase.from("iso_documents").select("id").eq("factory_id", fid).eq("phong_ban", deptScope)
          : Promise.resolve({ data: [] as { id: string }[], error: null }),
      ])
      const merged = new Map<string, IsoFormInstance>()
      for (const row of [...(byColumns.data ?? []), ...(bySteps.data ?? [])] as IsoFormInstance[]) {
        if (isFormInstanceRelated(row, uid)) merged.set(row.id, row)
      }
      const sharedIds = [
        ...new Set(
          ((shares.data ?? []) as { iso_form_instance_id: string | null }[])
            .map((r) => r.iso_form_instance_id)
            .filter((v): v is string => !!v),
        ),
      ]
      const templateIds = ((leaderTemplates.data ?? []) as { id: string }[]).map((r) => r.id)
      const extraChunks: Promise<{ data: unknown[] | null; error: { message: string } | null }>[] = []
      for (let i = 0; i < sharedIds.length; i += 200) {
        extraChunks.push(Promise.resolve(baseQuery().in("id", sharedIds.slice(i, i + 200))))
      }
      for (let i = 0; i < templateIds.length; i += 200) {
        extraChunks.push(Promise.resolve(baseQuery().in("template_doc_id", templateIds.slice(i, i + 200))))
      }
      for (const res of await Promise.all(extraChunks)) {
        if (res.error) continue
        for (const row of (res.data ?? []) as IsoFormInstance[]) merged.set(row.id, row)
      }
      setInstances(
        [...merged.values()].sort((a, b) => (b.created_at || "").localeCompare(a.created_at || "")).slice(0, 100),
      )
    } finally {
      setInstLoading(false)
    }
  }, [])

  const deptScopeCode = viewer?.deptCode ?? null
  const seeAllFormsEff = seeAllForms || !!viewer?.isBoardLeader

  // Sửa dứt điểm lỗi reload 2 lần sau 3 giây:
  // Khi seeAllForms = true, tải Hồ sơ thực hiện ĐÚNG 1 LẦN, KHÔNG chờ và KHÔNG phụ thuộc viewerReady/leaderDeptCode.
  useEffect(() => {
    if (!factoryId) return
    if (seeAllFormsEff) {
      if (instancesLoadedOnceRef.current) return
      instancesLoadedOnceRef.current = true
      void loadInstances(factoryId, userId, true, null)
      return
    }
    if (viewerReady) {
      void loadInstances(factoryId, userId, false, deptScopeCode)
    }
  }, [factoryId, userId, seeAllFormsEff, viewerReady, deptScopeCode, loadInstances])

  // Tải Tài liệu hệ thống độc lập — không ảnh hưởng state của tab Hồ sơ thực hiện
  const loadSystem = useCallback(async () => {
    setSysLoading(true)
    setSysError(null)
    try {
      const qs = new URLSearchParams()
      if (sysFromDate) qs.set("from", sysFromDate)
      if (sysToDate) qs.set("to", sysToDate)
      const res = await authFetch(`/api/iso/generated-records?${qs.toString()}`)
      const json = (await res.json()) as {
        rows?: SystemRecordRowWithPerm[]
        error?: string
        viewer?: { deptCode: string | null; leaderDeptCode: string | null; isBoardLeader?: boolean }
      }
      if (json.viewer) {
        setViewer({
          deptCode: json.viewer.deptCode ?? null,
          leaderDeptCode: json.viewer.leaderDeptCode ?? null,
          isBoardLeader: !!json.viewer.isBoardLeader,
        })
      }
      if (!res.ok) throw new Error(json.error || "Không tải được tài liệu hệ thống.")
      setSysRows(json.rows || [])
      setSysLoaded(true)
    } catch (err) {
      setSysRows([])
      setSysError(err instanceof Error ? err.message : "Không tải được tài liệu hệ thống.")
    } finally {
      setSysLoading(false)
      setViewerReady(true)
    }
  }, [sysFromDate, sysToDate])

  // Chỉ chạy loadSystem khi cần (đang ở tab system/stats, hoặc user không có seeAllForms cần biết leaderDeptCode, hoặc tải ngầm nhẹ lấy count)
  useEffect(() => {
    if (!factoryId) return
    void loadSystem()
  }, [factoryId, loadSystem])

  // Mã + phòng ban của biểu mẫu gốc cho hồ sơ lập tay
  useEffect(() => {
    const ids = [...new Set(instances.map((i) => i.template_doc_id).filter((v): v is string => !!v))].filter(
      (id) => !templateMeta[id],
    )
    if (!ids.length) return
    let alive = true
    void (async () => {
      const next: Record<string, TemplateMeta> = {}
      for (let i = 0; i < ids.length; i += 200) {
        const { data } = await supabase.from("iso_documents").select("id, ma_tai_lieu, phong_ban").in("id", ids.slice(i, i + 200))
        for (const d of (data ?? []) as { id: string; ma_tai_lieu: string | null; phong_ban: string | null }[]) {
          next[d.id] = { ma: d.ma_tai_lieu, pb: d.phong_ban }
        }
      }
      if (alive) setTemplateMeta((prev) => ({ ...prev, ...next }))
    })()
    return () => {
      alive = false
    }
  }, [instances, templateMeta])

  const enrichedForms = useMemo(
    () =>
      instances.map((inst) => {
        const meta = inst.template_doc_id ? templateMeta[inst.template_doc_id] : undefined
        return {
          inst,
          date: factoryDayOf(inst.created_at),
          ma: meta?.ma ?? null,
          pb: meta?.pb ?? null,
        }
      }),
    [instances, templateMeta],
  )

  const pbOptions = useMemo(
    () => [...new Set(enrichedForms.map((i) => i.pb).filter((v): v is string => !!v))].sort(),
    [enrichedForms],
  )
  const maOptions = useMemo(
    () => [...new Set(enrichedForms.map((i) => i.ma).filter((v): v is string => !!v))].sort(),
    [enrichedForms],
  )

  const scopedForms = useMemo(() => {
    const q = formSearch.trim().toLowerCase()
    return enrichedForms.filter((it) => {
      if (filterPb.length && !(it.pb && filterPb.includes(it.pb))) return false
      if (filterMa.length && !(it.ma && filterMa.includes(it.ma))) return false
      if (fromDate && it.date && it.date < fromDate) return false
      if (toDate && it.date && it.date > toDate) return false
      if (q) {
        const hay = `${it.ma || ""} ${it.inst.tieu_de || ""} ${it.pb || ""}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [enrichedForms, filterPb, filterMa, fromDate, toDate, formSearch])

  const filteredForms = useMemo(
    () => (filterStatus === "all" ? scopedForms : scopedForms.filter((i) => i.inst.trang_thai === filterStatus)),
    [scopedForms, filterStatus],
  )

  useEffect(() => {
    setSelectedIds(new Set())
  }, [filterPb, filterMa, fromDate, toDate, formSearch, filterStatus])

  const selectedForms = useMemo(
    () => filteredForms.filter((f) => selectedIds.has(f.inst.id)),
    [filteredForms, selectedIds],
  )

  const activeFormFilterCount =
    (formSearch ? 1 : 0) + (filterPb.length ? 1 : 0) + (filterMa.length ? 1 : 0) + (fromDate ? 1 : 0) + (toDate ? 1 : 0)

  const toggleSelectForm = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const handleZipForms = async (items: typeof filteredForms) => {
    if (!items.length) return
    setZipping(`0/${items.length}`)
    try {
      const { default: JSZip } = await import("jszip")
      const zip = new JSZip()
      const used = new Set<string>()
      const errors: string[] = []
      for (let i = 0; i < items.length; i++) {
        const it = items[i]
        setZipping(`${i + 1}/${items.length}`)
        const r = await fetchSecureUrl(`/api/iso/forms/${it.inst.id}/file-url?download=1`)
        const label = (it.inst.tieu_de || "Ho so").replace(/[\\/:*?"<>|]+/g, "-").trim()
        if (!r.ok) {
          errors.push(`${label}: ${r.error}`)
          continue
        }
        try {
          const res = await fetch(r.url)
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const ext = (new URL(r.url, window.location.origin).pathname.match(/\.([a-z0-9]{2,5})$/i)?.[1] || "pdf").toLowerCase()
          const folder = (it.ma || "Ho_so").replace(/[\\/:*?"<>|]+/g, "-").trim()
          let name = `${folder}/${label}.${ext}`
          let n = 2
          while (used.has(name)) name = `${folder}/${label} (${n++}).${ext}`
          used.add(name)
          zip.file(name, await res.blob())
        } catch (err) {
          errors.push(`${label}: ${err instanceof Error ? err.message : "lỗi tải"}`)
        }
      }
      if (used.size === 0) {
        window.alert(`Không tải được hồ sơ nào.\n${errors.join("\n")}`)
        return
      }
      const blob = await zip.generateAsync({ type: "blob" })
      const a = document.createElement("a")
      a.href = URL.createObjectURL(blob)
      a.download = `Ho_so_thuc_hien_ISO_${new Date().toISOString().slice(0, 10)}.zip`
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
      if (errors.length) window.alert(`Đã tải ${used.size} hồ sơ. Lỗi ${errors.length} hồ sơ:\n${errors.join("\n")}`)
      setSelectMode(false)
      setSelectedIds(new Set())
    } finally {
      setZipping(null)
    }
  }

  const handleDeleteInst = async (instId: string) => {
    if (!factoryId || !userId) return
    setDeletingInst(true)
    setDelInstError(null)
    try {
      const { data, error } = await supabase
        .from("iso_form_instances")
        .delete()
        .eq("id", instId)
        .select("id")
      if (error) {
        if (error.code === "23503") {
          setDelInstError(
            `Không thể xóa hồ sơ vì đang có dữ liệu liên quan trong hệ thống (${error.message}).`,
          )
        } else {
          setDelInstError(`Xóa hồ sơ thất bại: ${error.message}`)
        }
        return
      }
      if (!data || data.length === 0) {
        setDelInstError(
          "Không thể xóa hồ sơ: chỉ người tạo hồ sơ ở trạng thái Nháp hoặc Admin cùng nhà máy mới có quyền xóa.",
        )
        return
      }
      setDelConfirm(null)
      setDelInstError(null)
      void loadInstances(factoryId, userId, seeAllFormsEff, deptScopeCode)
    } finally {
      setDeletingInst(false)
    }
  }

  const handleSearch = async () => {
    if (!searchQuery.trim() || !factoryId) return
    setSearching(true)
    setSearchError(null)
    setHasSearched(true)
    try {
      const session = await getFreshAuthSession()
      const token = session?.access_token
      if (!token) {
        setSearchError("Phiên đăng nhập đã hết hạn, vui lòng tải lại trang.")
        return
      }
      const res = await fetch("/api/iso/forms/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ query: searchQuery.trim() }),
      })
      const json = (await res.json()) as { results?: TemplateSearchResult[]; error?: string }
      if (!res.ok) {
        setSearchError(json.error ?? "Lỗi tìm kiếm")
        return
      }
      setSearchResults(json.results ?? [])
    } catch (e) {
      setSearchError(e instanceof Error ? e.message : "Lỗi không xác định")
    } finally {
      setSearching(false)
    }
  }

  const handleReembed = async () => {
    if (!factoryId) return
    setReembedding(true)
    setReembedMsg(null)
    try {
      const res = await fetch("/api/iso/forms/batch-embed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ factoryId }),
      })
      const json = (await res.json()) as { processed?: number; failed?: number; total?: number; message?: string; error?: string }
      if (!res.ok) {
        setReembedMsg(`Lỗi: ${json.error ?? "Không xác định"}`)
        return
      }
      if (json.message) {
        setReembedMsg(json.message)
        return
      }
      setReembedMsg(`Đã cập nhật ${json.processed}/${json.total} tài liệu${json.failed ? `, ${json.failed} lỗi` : ""}`)
    } catch (e) {
      setReembedMsg(e instanceof Error ? e.message : "Lỗi không xác định")
    } finally {
      setReembedding(false)
    }
  }

  const isAdmin = userRole === "admin"

  if (loading) {
    return (
      <IsoShell>
        <div className="p-12 text-center text-slate-400">
          <Loader2 size={32} className="mx-auto mb-3 animate-spin opacity-50" />
          <p>Đang tải...</p>
        </div>
      </IsoShell>
    )
  }

  return (
    <IsoShell>
      <div className="space-y-4">
        <PageBackgroundMotif theme="rubber" />
        <PageHeaderBanner
          title="Thực hiện hồ sơ ISO"
          subtitle="Hồ sơ lập từ biểu mẫu, tài liệu hệ thống vận hành, phân phối và thống kê"
          theme="rubber"
          icon={ClipboardCheck}
          collapsible={true}
          storageKey="banner_collapsed_iso_forms"
          action={
            <div className="flex flex-col gap-1 sm:items-end">
              <div className="flex flex-wrap items-center gap-2">
                {canReembed && (
                  <button
                    onClick={handleReembed}
                    disabled={reembedding || !factoryId}
                    title="Cập nhật chỉ mục AI cho các tài liệu chưa được index"
                    className="flex items-center gap-1.5 rounded-xl border border-white/40 bg-white/15 px-3 py-2 text-xs font-bold text-white transition-all hover:bg-white/25 active:scale-95 disabled:opacity-50"
                  >
                    {reembedding ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                    Cập nhật chỉ mục AI
                  </button>
                )}
                {canLapHoSo && (
                  <button
                    onClick={() => setLapHoSoOpen(true)}
                    disabled={!factoryId}
                    className="flex items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-sm font-bold text-brand-800 shadow-md transition-all hover:bg-brand-50 active:scale-95 disabled:opacity-50"
                  >
                    <ClipboardList size={15} />
                    Lập hồ sơ
                  </button>
                )}
              </div>
              {reembedMsg && <span className="text-[11px] text-white/80">{reembedMsg}</span>}
            </div>
          }
        />

        {/* 4 tab con chuẩn hóa đồng bộ với Văn bản & Tài liệu ISO */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedTabs
            ariaLabel="Chế độ xem Thực hiện hồ sơ ISO"
            value={activeTab}
            onChange={(k) => setActiveTab(k)}
            items={[
              { key: "forms", label: "Hồ sơ thực hiện", icon: FileText, count: instances.length },
              { key: "system", label: "Tài liệu hệ thống", icon: Database, count: sysLoaded ? sysRows.length : undefined },
              { key: "distribution", label: "Phân phối", icon: Share2 },
              { key: "stats", label: "Thống kê", icon: BarChart2 },
            ]}
          />
          {activeTab === "forms" && (
            <SegmentedTabs
              size="sm"
              ariaLabel="Lọc theo trạng thái"
              value={filterStatus}
              onChange={(k) => setFilterStatus(k)}
              items={(["all", "draft", "cho_xem_xet", "cho_phe_duyet", "da_phe_duyet", "tra_ve"] as const).map((s) => ({
                key: s,
                label: s === "all" ? "Tất cả" : (FORM_INSTANCE_STATUS_LABEL[s as IsoFormInstanceStatus] ?? s),
                count: s === "all" ? scopedForms.length : scopedForms.filter((x) => x.inst.trang_thai === s).length,
              }))}
            />
          )}
        </div>

        {distToast && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-800">
            {distToast}
          </div>
        )}

        {/* TAB 2: Tài liệu hệ thống (riêng biệt — tối ưu đánh giá ISO) */}
        {activeTab === "system" && (
          <SystemRecordsTab
            rows={sysRows}
            loading={sysLoading && !sysLoaded}
            error={sysError}
            fromDate={sysFromDate}
            toDate={sysToDate}
            onFromDateChange={setSysFromDate}
            onToDateChange={setSysToDate}
            onRefresh={() => void loadSystem()}
            viewerDeptCode={viewer?.deptCode ?? null}
            initialFilters={sysInitialFilters}
            onDistribute={(row) =>
              setDistributeTarget({
                id: row.id,
                itemType: "system",
                code: row.ma_tai_lieu,
                title: row.tieu_de,
              })
            }
          />
        )}

        {/* TAB 3: Phân phối & Theo dõi (hồ sơ thực hiện + tài liệu hệ thống) */}
        {activeTab === "distribution" && factoryId && (
          <IsoDistributionTab
            factoryId={factoryId}
            scope="form"
            canDistribute={canDistributeGlobal}
            isAdmin={isAdmin}
            refreshKey={distRefreshKey}
            onOpenDistribute={(item) =>
              setDistributeTarget({
                id: item.id,
                itemType: item.itemType,
                code: item.ma_tai_lieu || undefined,
                title: item.ten_tai_lieu,
              })
            }
          />
        )}

        {/* TAB 4: Thống kê */}
        {activeTab === "stats" && (
          <IsoFormsStats
            instances={instances}
            sysRows={sysRows}
            templateMeta={templateMeta}
            loading={instLoading && !sysLoaded}
          />
        )}

        {/* TAB 1: Hồ sơ thực hiện (lập tay từ biểu mẫu ISO — không bị trộn hay reload sau 3s) */}
        {activeTab === "forms" && (
          <div className="space-y-4">
            {canLapHoSo && (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="mb-2.5 flex items-center gap-2">
                  <Sparkles size={15} className="text-brand-600" />
                  <span className="text-sm font-bold text-slate-700">Tìm kiếm biểu mẫu bằng AI</span>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    ref={searchInputRef}
                    className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-sm outline-none transition-colors focus:border-brand-500"
                    placeholder="Ví dụ: biểu mẫu mục tiêu chất lượng, phiếu kiểm tra sản phẩm..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && void handleSearch()}
                  />
                  <button
                    onClick={handleSearch}
                    disabled={searching || !searchQuery.trim() || !factoryId}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-700 px-5 py-2 text-sm font-bold text-white shadow-sm transition-all hover:bg-brand-800 disabled:opacity-50 sm:w-auto"
                  >
                    {searching ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
                    Tìm kiếm
                  </button>
                </div>

                {searchError && (
                  <div className="mt-3 flex items-center gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-700">
                    <AlertTriangle size={14} />
                    {searchError}
                  </div>
                )}

                {hasSearched && !searching && (
                  <div className="mt-4">
                    {searchResults.length === 0 ? (
                      <div className="py-5 text-center text-sm text-slate-400">
                        <FolderOpen size={28} className="mx-auto mb-1.5 opacity-30" />
                        <p>Không tìm thấy biểu mẫu phù hợp</p>
                      </div>
                    ) : (
                      <>
                        <p className="mb-2.5 text-xs text-slate-400">Tìm thấy {searchResults.length} biểu mẫu phù hợp nhất</p>
                        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                          {searchResults.map((tmpl) => (
                            <TemplateCard key={tmpl.id} tmpl={tmpl} onSelect={() => setCloneTemplate(tmpl)} />
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            <FilterBar layout="grid" activeCount={activeFormFilterCount} className="!mb-0">
              <div className="block">
                <span className="mb-1 block text-xs font-bold text-slate-500">Tìm kiếm</span>
                <div className="relative">
                  <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    value={formSearch}
                    onChange={(e) => setFormSearch(e.target.value)}
                    placeholder="Tên hồ sơ, mã biểu mẫu..."
                    className="h-10 w-full rounded-xl border border-slate-300 pl-8 pr-3 text-sm outline-none focus:border-brand-500"
                  />
                </div>
              </div>
              <div>
                <span className="mb-1 block text-xs font-bold text-slate-500">Phòng ban</span>
                <FilterMultiSelect
                  fullWidth
                  options={pbOptions}
                  selected={filterPb}
                  onChange={setFilterPb}
                  placeholder="Tất cả phòng ban"
                  searchPlaceholder="Tìm phòng ban..."
                />
              </div>
              <div>
                <span className="mb-1 block text-xs font-bold text-slate-500">Mã biểu mẫu</span>
                <FilterMultiSelect
                  fullWidth
                  options={maOptions}
                  selected={filterMa}
                  onChange={setFilterMa}
                  placeholder="Tất cả mã"
                  searchPlaceholder="Tìm mã..."
                />
              </div>
              <label className="block">
                <span className="mb-1 block text-xs font-bold text-slate-500">Từ ngày</span>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-brand-500"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-bold text-slate-500">Đến ngày</span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-brand-500"
                />
              </label>
              <div className="flex items-end gap-2">
                <button
                  type="button"
                  disabled={activeFormFilterCount === 0}
                  onClick={() => {
                    setFormSearch("")
                    setFilterPb([])
                    setFilterMa([])
                    setFromDate("")
                    setToDate("")
                  }}
                  className="h-10 rounded-xl px-3 text-sm font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                >
                  Xóa lọc
                </button>
                <button
                  type="button"
                  disabled={!!zipping || (!selectMode && filteredForms.length === 0)}
                  onClick={() => {
                    if (selectMode) {
                      setSelectMode(false)
                      setSelectedIds(new Set())
                    } else {
                      setSelectMode(true)
                    }
                  }}
                  className={`flex h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-sm font-bold disabled:opacity-50 ${
                    selectMode
                      ? "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                      : "bg-brand-700 text-white hover:bg-brand-800"
                  }`}
                >
                  {selectMode ? <X size={14} /> : <Download size={14} />}
                  {selectMode ? "Hủy chọn" : "Tải ZIP"}
                </button>
              </div>
            </FilterBar>

            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              {selectMode && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-100 bg-brand-50 px-5 py-2.5">
                  <span className="text-xs font-semibold text-brand-800">
                    Chọn hồ sơ cần tải (ô tiêu đề = chọn tất cả {filteredForms.length}) · Đã chọn {selectedForms.length}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectMode(false)
                        setSelectedIds(new Set())
                      }}
                      className="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-600 hover:bg-slate-50"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      disabled={!!zipping || selectedForms.length === 0}
                      onClick={() => void handleZipForms(selectedForms)}
                      className="flex h-9 items-center gap-1.5 rounded-xl bg-brand-700 px-3 text-xs font-bold text-white hover:bg-brand-800 disabled:opacity-50"
                    >
                      {zipping ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                      {zipping ? `Đang tải ${zipping}` : `Tải ${selectedForms.length} hồ sơ (ZIP)`}
                    </button>
                  </div>
                </div>
              )}

              {instLoading ? (
                <div className="p-10 text-center text-sm text-slate-400">
                  <Loader2 size={24} className="mx-auto mb-2 animate-spin opacity-40" />
                  Đang tải hồ sơ thực hiện...
                </div>
              ) : filteredForms.length === 0 ? (
                <div className="p-12 text-center text-slate-400">
                  <FolderOpen size={36} className="mx-auto mb-3 opacity-30" />
                  <p className="text-sm">Chưa có hồ sơ thực hiện nào</p>
                  {canLapHoSo && <p className="mt-1 text-xs">Tìm biểu mẫu phía trên hoặc bấm “Lập hồ sơ” để bắt đầu</p>}
                </div>
              ) : (
                <ResponsiveTableWrapper className="rounded-none border-0 shadow-none">
                  <table className="enterprise-table">
                    <thead>
                      <tr>
                        {selectMode && (
                          <th className="w-8">
                            <input
                              type="checkbox"
                              aria-label="Chọn tất cả để tải ZIP"
                              checked={filteredForms.length > 0 && filteredForms.every((f) => selectedIds.has(f.inst.id))}
                              onChange={(e) =>
                                setSelectedIds(e.target.checked ? new Set(filteredForms.map((f) => f.inst.id)) : new Set())
                              }
                            />
                          </th>
                        )}
                        <th>Mã biểu mẫu</th>
                        <th>Tiêu đề hồ sơ</th>
                        <th>Trạng thái</th>
                        <th>Ngày lập</th>
                        <th className="hidden md:table-cell">Luồng ký</th>
                        <th className="!text-right">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredForms.map(({ inst, ma }) => {
                        const isCreator = inst.nguoi_tao === userId
                        const isDrafter = (inst.thu_tu_ky_json as Array<{ user_id?: string }>)?.[0]?.user_id === userId
                        const canEditInst = (inst.trang_thai === "draft" && (isCreator || isDrafter)) || isAdmin
                        const canDeleteInst = (inst.trang_thai === "draft" && isCreator) || isAdmin
                        const canDistributeRow =
                          inst.trang_thai === "da_phe_duyet" && (canDistributeGlobal || isApproverOfForm(inst, userId))
                        const drafterName = (inst.thu_tu_ky_json as Array<{ ten?: string }>)?.[0]?.ten || inst.soan_thao || ""
                        const approverName =
                          (inst.thu_tu_ky_json as Array<{ ten?: string }>)?.[(inst.so_buoc_tong ?? 2) - 1]?.ten || inst.phe_duyet || ""
                        const hasFile = !!(
                          inst.final_pdf_url ||
                          inst.final_office_url ||
                          inst.soan_thao_signed_url ||
                          inst.draft_file_url
                        )

                        return (
                          <tr
                            key={inst.id}
                            onClick={() => router.push(`/dashboard/iso/forms/${inst.id}`)}
                            className="cursor-pointer"
                          >
                            {selectMode && (
                              <td className="px-2 py-3" onClick={(e) => e.stopPropagation()}>
                                <input
                                  type="checkbox"
                                  aria-label="Chọn để tải ZIP"
                                  checked={selectedIds.has(inst.id)}
                                  onChange={() => toggleSelectForm(inst.id)}
                                />
                              </td>
                            )}
                            <td className="whitespace-nowrap px-4 py-3">
                              <DocCodePill code={ma || "—"} muted={!ma} />
                            </td>
                            <td className="max-w-[280px] px-4 py-3">
                              <div className="truncate font-semibold text-slate-800">{inst.tieu_de}</div>
                              {(drafterName || approverName) && (
                                <div className="mt-0.5 truncate text-[11px] text-slate-400">
                                  {drafterName && <span>Lập: {drafterName}</span>}
                                  {drafterName && approverName && <span> &middot; </span>}
                                  {approverName && <span>Duyệt: {approverName}</span>}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <FormStatusBadge status={inst.trang_thai} inst={inst} />
                              {inst.trang_thai === "tra_ve" && inst.ly_do_tra_ve && (
                                <div className="mt-0.5 line-clamp-1 text-[10px] text-rose-500">{inst.ly_do_tra_ve}</div>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">{fmtDate(inst.created_at)}</td>
                            <td className="hidden whitespace-nowrap px-4 py-3 md:table-cell">
                              <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                                {(inst.so_buoc_tong ?? 0) > 0 ? `${inst.so_buoc_tong} bước` : inst.cap_tl || "—"}
                              </span>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                              <IconActionGroup>
                                <IconAction icon={Eye} label="Xem chi tiết hồ sơ" href={`/dashboard/iso/forms/${inst.id}`} />
                                {canDistributeRow && (
                                  <IconAction
                                    icon={Share2}
                                    label="Phân phối hồ sơ"
                                    tone="sky"
                                    onClick={() =>
                                      setDistributeTarget({
                                        id: inst.id,
                                        itemType: "form",
                                        code: ma || undefined,
                                        title: inst.tieu_de || "Hồ sơ ISO",
                                      })
                                    }
                                  />
                                )}
                                {hasFile && (
                                  <IconAction
                                    icon={Download}
                                    label="Tải hồ sơ về máy"
                                    onClick={() => void openSecureFile(`/api/iso/forms/${inst.id}/file-url?download=1`)}
                                  />
                                )}
                                {canEditInst && (
                                  <IconAction icon={Pencil} label="Sửa hồ sơ" tone="amber" href={`/dashboard/iso/forms/${inst.id}`} />
                                )}
                                {canDeleteInst && (
                                  <IconAction
                                    icon={Trash2}
                                    label="Xóa hồ sơ"
                                    tone="danger"
                                    onClick={() => {
                                      setDelInstError(null)
                                      setDelConfirm(inst.id)
                                    }}
                                  />
                                )}
                              </IconActionGroup>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </ResponsiveTableWrapper>
              )}
              {filteredForms.length > 0 && (
                <div className="border-t border-slate-100 px-4 py-2.5 text-right text-xs text-slate-400">
                  Hiển thị {filteredForms.length} / {instances.length} hồ sơ thực hiện
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Clone dialog (from AI search) */}
      {cloneTemplate && factoryId && userId && (
        <CloneDialog
          template={cloneTemplate}
          factoryId={factoryId}
          userId={userId}
          onClose={() => setCloneTemplate(null)}
          onCloned={(instanceId) => {
            setCloneTemplate(null)
            router.push(`/dashboard/iso/forms/${instanceId}`)
          }}
        />
      )}

      {/* Lập hồ sơ quick dialog */}
      {lapHoSoOpen && factoryId && userId && (
        <LapHoSoDialog
          factoryId={factoryId}
          userId={userId}
          onClose={() => setLapHoSoOpen(false)}
          onCreated={(instanceId) => {
            setLapHoSoOpen(false)
            router.push(`/dashboard/iso/forms/${instanceId}`)
          }}
        />
      )}

      {/* Delete confirm dialog */}
      {delConfirm && (
        <ModalShell
          title={
            <span className="flex items-center gap-3">
              <span className="rounded-xl bg-red-100 p-2">
                <Trash2 size={18} className="text-red-600" />
              </span>
              Xóa hồ sơ?
            </span>
          }
          onClose={() => {
            if (deletingInst) return
            setDelConfirm(null)
            setDelInstError(null)
          }}
          maxWidth="sm"
          footer={
            <>
              <button
                type="button"
                disabled={deletingInst}
                onClick={() => {
                  setDelConfirm(null)
                  setDelInstError(null)
                }}
                className="rounded-xl px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deletingInst}
                onClick={() => void handleDeleteInst(delConfirm)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deletingInst && <Loader2 size={14} className="animate-spin" />}
                {deletingInst ? "Đang xóa..." : "Xóa"}
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <p className="text-sm text-slate-600">
              Hành động này không thể hoàn tác. Hồ sơ, lịch sử thao tác và file đính kèm sẽ bị xóa vĩnh viễn.
            </p>
            {delInstError && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
                {delInstError}
              </div>
            )}
          </div>
        </ModalShell>
      )}

      {/* Distribution Modal chuẩn eOffice (dùng chung cho Hồ sơ thực hiện & Tài liệu hệ thống) */}
      {distributeTarget && factoryId && (
        <DistributionModal
          factoryId={factoryId}
          userId={userId || undefined}
          initialDocIds={[distributeTarget.id]}
          itemType={distributeTarget.itemType}
          formTitle={distributeTarget.title}
          formCode={distributeTarget.code}
          onClose={() => setDistributeTarget(null)}
          onSuccess={(distributed, skipped) => {
            setDistRefreshKey((k) => k + 1)
            const msg =
              distributed > 0
                ? `Đã phân phối đến ${distributed} lượt nhận${skipped > 0 ? ` (bỏ qua ${skipped} người đã nhận trước đó)` : ""}.`
                : "Tất cả người được chọn đã nhận phân phối trước đó."
            setDistToast(msg)
            setTimeout(() => setDistToast(null), 4000)
          }}
        />
      )}
    </IsoShell>
  )
}
