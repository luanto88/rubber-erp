"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import {
  Search, Plus, FolderOpen, AlertTriangle,
  FileText, Loader2, Sparkles, RefreshCw, ClipboardList,
  Eye, Pencil, Trash2, Download, BadgeCheck, Share2,
  ClipboardCheck, Clock, CheckCircle2, RotateCcw, X,
} from "lucide-react"
import { supabase } from "@/lib/supabase"
import { getActiveFactoryId, getFreshAuthSession } from "@/lib/auth"
import { IsoShell } from "../_components/iso-shell"
import { ModalShell } from "../../_components/modal-shell"
import { DistributionModal } from "../_components/distribution-modal"
import { ResponsiveTableWrapper } from "../../_components/responsive-table-wrapper"
import { PageHeaderBanner } from "../../_components/page-header-banner"
import { PageBackgroundMotif } from "../../_components/page-background-motif"
import { openSecureFile } from "../../_components/secure-file-open"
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
  type IsoFormInstance,
  type IsoFormInstanceStatus,
  type TemplateSearchResult,
} from "../_components/iso-types"
import { FormStatusBadge } from "../_components/form-status-badge"
import { SegmentedTabs } from "../../_components/doc-ui/segmented-tabs"
import { FilterBar } from "../../_components/filter-bar"
import { FilterMultiSelect } from "../../_components/filter-multi-select"
import { StatusBadge } from "../../_components/doc-ui/status-badge"
import { fetchSecureUrl } from "../../_components/secure-file-open"
import {
  GENERATED_SOURCE_LABEL,
  GENERATED_STATUS_LABEL,
  GENERATED_STATUS_TONE,
  formatIsoDayVN,
  generatedFileBaseName,
  type GeneratedRecordStatus,
  type GeneratedRecordView,
} from "@/lib/iso/generated-record-types"

// ─── GĐ5: danh sách gộp hồ sơ upload tay + phiếu hệ thống ──────────────────────
type TemplateMeta = { ma: string | null; pb: string | null }
type ListItem =
  | { kind: "upload"; key: string; date: string; ma: string | null; pb: string | null; status: IsoFormInstanceStatus; inst: IsoFormInstance }
  | { kind: "system"; key: string; date: string; ma: string | null; pb: string | null; status: IsoFormInstanceStatus | "het_hieu_luc"; row: GeneratedRecordView }

// Trạng thái phiếu hệ thống quy về tab trạng thái của Thực hiện hồ sơ.
const SYSTEM_TO_FORM_STATUS: Record<GeneratedRecordStatus, IsoFormInstanceStatus | "het_hieu_luc"> = {
  chua_gui_ky: "draft",
  cho_ky: "cho_phe_duyet",
  tra_ve: "tra_ve",
  da_phe_duyet: "da_phe_duyet",
  het_hieu_luc: "het_hieu_luc",
}

/** Ngày (YYYY-MM-DD) của 1 mốc thời gian theo giờ nhà máy. */
function factoryDayOf(ts: string | null | undefined): string {
  if (!ts) return ""
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ""
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" }).format(d)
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
    if (!tieu_de.trim()) { setError("Vui lòng nhập tiêu đề"); return }
    setSaving(true)
    setError(null)
    try {
      const res = await authFetch("/api/iso/forms/clone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templateDocId: template.id, tieu_de: tieu_de.trim(), factoryId, userId }),
      })
      const json = await res.json() as { instanceId?: string; isPdfOnly?: boolean; error?: string }
      if (!res.ok) { setError(json.error ?? "Lỗi tạo hồ sơ"); return }
      if (json.isPdfOnly) {
        setError("Template này chỉ có dạng PDF — bạn sẽ cần upload file Office sau khi tạo.")
        // Vẫn cho phép tạo instance không có draft file
      }
      if (json.instanceId) {
        onCloned(json.instanceId)
      }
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
          <button onClick={onClose} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">
            Hủy
          </button>
          <button
            onClick={handleCreate}
            disabled={saving || !tieu_de.trim()}
            className="flex items-center gap-2 px-5 py-2 bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-sm font-bold rounded-xl"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
            Tạo hồ sơ
          </button>
        </>
      }
    >
      <div className="mb-4 p-3 bg-brand-50 rounded-xl text-sm text-brand-800 border border-brand-100">
        <div className="font-bold truncate">{template.ten_tai_lieu}</div>
        <div className="text-xs mt-0.5 text-brand-700 font-medium">
          {template.ma_tai_lieu} &middot; {LOAI_TAI_LIEU_LABEL[template.loai_tai_lieu ?? ""] ?? template.loai_tai_lieu} &middot; {template.phong_ban}
        </div>
      </div>

      <label className="text-xs font-bold text-slate-600 block mb-1.5">Tiêu đề hồ sơ thực hiện</label>
      <input
        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 mb-4"
        value={tieu_de}
        onChange={(e) => setTieuDe(e.target.value)}
        placeholder="Nhập tiêu đề..."
        autoFocus
      />

      {error && (
        <div className="mb-3 p-3 bg-red-50 text-red-700 rounded-xl text-xs flex items-start gap-2">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </ModalShell>
  )
}

// ─── Template card ────────────────────────────────────────────────────────────
function TemplateCard({
  tmpl,
  onSelect,
}: {
  tmpl: TemplateSearchResult
  onSelect: () => void
}) {
  const pct = Math.round(tmpl.similarity * 100)
  const ext = tmpl.file_ext

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 hover:border-brand-300 hover:shadow-md transition-all">
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="flex-1 min-w-0">
          <div className="font-bold text-slate-800 text-sm leading-snug line-clamp-2">{tmpl.ten_tai_lieu}</div>
          <div className="text-xs text-slate-400 mt-0.5">{tmpl.ma_tai_lieu} &middot; {tmpl.phong_ban} &middot; LBH: {tmpl.lan_ban_hanh}</div>
        </div>
        <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-brand-100 text-brand-800">
          {pct}%
        </span>
      </div>
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-slate-100 text-slate-600 text-[10px] font-bold rounded-md">
          <FileText size={10} />
          {ext.toUpperCase()}
        </span>
        <button
          onClick={onSelect}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold rounded-lg"
        >
          <Plus size={12} />
          Tạo bản thực hiện
        </button>
      </div>
    </div>
  )
}

// ─── Status badge ─────────────────────────────────────────────────────────────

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
        const unique = [...new Set((data ?? []).map((d) => d.phong_ban as string))]
          .filter(Boolean)
          .sort()
        setPhongBanList(unique)
      } finally {
        setLoadingPb(false)
      }
    }
    void load()
  }, [factoryId])

  useEffect(() => {
    if (!phongBan) { setDocs([]); setSelectedDocId(""); setTieuDe(""); return }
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
    if (!selectedDocId || !tieuDe.trim()) { setError("Vui lòng chọn biểu mẫu và nhập tiêu đề"); return }
    setSaving(true)
    setError(null)
    try {
      const res = await authFetch("/api/iso/forms/clone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templateDocId: selectedDocId, tieu_de: tieuDe.trim(), factoryId, userId }),
      })
      const json = await res.json() as { instanceId?: string; isPdfOnly?: boolean; error?: string }
      if (!res.ok) { setError(json.error ?? "Lỗi tạo hồ sơ"); return }
      if (json.instanceId) onCreated(json.instanceId)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lỗi không xác định")
    } finally {
      setSaving(false)
    }
  }

  const footer = (
    <>
      <button onClick={onClose} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">
        Hủy
      </button>
      <button
        onClick={handleCreate}
        disabled={saving || !selectedDocId || !tieuDe.trim()}
        className="flex items-center gap-2 px-5 py-2 bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-sm font-bold rounded-xl"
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
          <label className="text-xs font-bold text-slate-600 block mb-1.5">Phòng ban</label>
          {loadingPb ? (
            <div className="flex items-center gap-2 text-sm text-slate-400 py-2">
              <Loader2 size={14} className="animate-spin" /> Đang tải...
            </div>
          ) : (
            <select
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500"
              value={phongBan}
              onChange={(e) => setPhongBan(e.target.value)}
              autoFocus
            >
              <option value="">— Chọn phòng ban —</option>
              {phongBanList.map((pb) => (
                <option key={pb} value={pb}>{pb}</option>
              ))}
            </select>
          )}
        </div>

        {phongBan && (
          <div className="mb-4">
            <label className="text-xs font-bold text-slate-600 block mb-1.5">Biểu mẫu</label>
            {loadingDocs ? (
              <div className="flex items-center gap-2 text-sm text-slate-400 py-2">
                <Loader2 size={14} className="animate-spin" /> Đang tải...
              </div>
            ) : docs.length === 0 ? (
              <p className="text-sm text-slate-400 py-2">Không có biểu mẫu đang có hiệu lực</p>
            ) : (
              <select
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500"
                value={selectedDocId}
                onChange={(e) => handleSelectDoc(e.target.value)}
              >
                <option value="">— Chọn biểu mẫu —</option>
                {docs.map((d) => (
                  <option key={d.id} value={d.id}>{d.ma_tai_lieu} — {d.ten_tai_lieu}</option>
                ))}
              </select>
            )}
          </div>
        )}

        {selectedDocId && (
          <div className="mb-4">
            <label className="text-xs font-bold text-slate-600 block mb-1.5">Tiêu đề hồ sơ</label>
            <input
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500"
              value={tieuDe}
              onChange={(e) => setTieuDe(e.target.value)}
              placeholder="Nhập tiêu đề hồ sơ..."
            />
          </div>
        )}

        {error && (
          <div className="mb-3 p-3 bg-red-50 text-red-700 rounded-xl text-xs flex items-start gap-2">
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

  // Search state
  const [searchQuery, setSearchQuery] = useState("")
  const [searchResults, setSearchResults] = useState<TemplateSearchResult[]>([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [hasSearched, setHasSearched] = useState(false)

  // Instances list
  const [instances, setInstances] = useState<IsoFormInstance[]>([])
  const [instLoading, setInstLoading] = useState(false)

  // Clone dialog
  const [cloneTemplate, setCloneTemplate] = useState<TemplateSearchResult | null>(null)

  // Tab filter
  const [filterStatus, setFilterStatus] = useState<"all" | IsoFormInstanceStatus>("all")

  // Batch re-embed
  const [reembedding, setReembedding] = useState(false)
  const [reembedMsg, setReembedMsg] = useState<string | null>(null)

  // Lập hồ sơ quick dialog
  const [lapHoSoOpen, setLapHoSoOpen] = useState(false)

  // Role & delete
  const [userRole, setUserRole] = useState("")
  // GĐ3 phân quyền: nút/khối tạo hồ sơ và phạm vi danh sách theo quyền.
  const [canLapHoSo, setCanLapHoSo] = useState(false)
  const [canReembed, setCanReembed] = useState(false)
  const [seeAllForms, setSeeAllForms] = useState(false)
  const [delConfirm, setDelConfirm] = useState<string | null>(null)
  const [distributeForm, setDistributeForm] = useState<{ id: string; title: string; code?: string } | null>(null)

  const searchInputRef = useRef<HTMLInputElement>(null)

  // GĐ5: phiếu hệ thống + bộ lọc chung + tải ZIP
  const [sysRows, setSysRows] = useState<GeneratedRecordView[]>([])
  const [sysError, setSysError] = useState<string | null>(null)
  const [templateMeta, setTemplateMeta] = useState<Record<string, TemplateMeta>>({})
  const [filterSource, setFilterSource] = useState<"all" | "upload" | "system">("all")
  const [filterPb, setFilterPb] = useState<string[]>([])
  const [filterMa, setFilterMa] = useState<string[]>([])
  const [fromDate, setFromDate] = useState("")
  const [toDate, setToDate] = useState("")
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set())
  const [zipping, setZipping] = useState<string | null>(null)
  // Sửa sau test GĐ5: ô tick chỉ hiện khi người dùng bấm "Tải ZIP" (chế độ chọn).
  const [selectMode, setSelectMode] = useState(false)
  // Phòng ban của người xem + phòng đang lãnh đạo (do API phiếu hệ thống tính ở máy chủ — 1 nguồn sự thật).
  const [viewer, setViewer] = useState<{ deptCode: string | null; leaderDeptCode: string | null } | null>(null)
  const [viewerReady, setViewerReady] = useState(false)
  const pbDefaultAppliedRef = useRef(false)

  // Bootstrap
  useEffect(() => {
    const bootstrap = async () => {
      try {
        const fid = await getActiveFactoryId()
        if (!fid) { setLoading(false); return }
        const session = await getFreshAuthSession()
        const uid = session?.user?.id
        if (!uid) { setLoading(false); return }
        const { data: prof } = await supabase.from("profiles").select("role").eq("id", uid).single()
        const accessUser = readCachedIsoUser()
        setCanLapHoSo(canCreateIsoForm(accessUser))
        setCanReembed(canCreateIsoDocument(accessUser))
        setSeeAllForms(canSeeAllIsoForms(accessUser))
        setFactoryId(fid)
        setUserId(uid)
        setUserRole(prof?.role || "")
      } finally {
        setLoading(false)
      }
    }
    void bootstrap()
  }, [])

  const loadInstances = useCallback(async (fid: string, uid: string | null, seeAll: boolean, leaderDept: string | null) => {
    setInstLoading(true)
    try {
      const baseQuery = () => supabase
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
      // GĐ3: không có iso.forms.view_all → chỉ hồ sơ mình liên quan. Lọc NGAY trong câu truy vấn
      // (lọc sau .limit(100) sẽ mất dòng). 2 truy vấn: theo cột người ký + theo bước trong
      // thu_tu_ky_json (dùng .contains để supabase-js tự mã hoá JSON, không nhét vào chuỗi .or()).
      // RLS SELECT vẫn mở toàn nhà máy — đây chỉ là chặn ở giao diện.
      if (!uid) { setInstances([]); return }
      const [byColumns, bySteps, shares, leaderTemplates] = await Promise.all([
        baseQuery().or(`nguoi_tao.eq.${uid},xem_xet_user_id.eq.${uid},phe_duyet_user_id.eq.${uid}`),
        // ⚠️ Phải truyền CHUỖI JSON: truyền mảng object thì supabase-js mã hoá thành cú pháp
        // mảng Postgres `{...}` → PostgREST lỗi 22P02 và trả data = null âm thầm.
        baseQuery().contains("thu_tu_ky_json", JSON.stringify([{ user_id: uid }])),
        // Sửa sau test GĐ5: hồ sơ được chia sẻ (phân phối) cho tôi.
        supabase
          .from("iso_distribution_recipients")
          .select("iso_form_instance_id")
          .eq("factory_id", fid)
          .eq("recipient_user_id", uid)
          .not("iso_form_instance_id", "is", null),
        // Lãnh đạo phòng ban: biểu mẫu của phòng mình ⇒ mọi hồ sơ lập từ các biểu mẫu đó.
        leaderDept
          ? supabase.from("iso_documents").select("id").eq("factory_id", fid).eq("phong_ban", leaderDept)
          : Promise.resolve({ data: [] as { id: string }[], error: null }),
      ])
      if (byColumns.error) console.error("[iso/forms] lọc theo cột lỗi:", byColumns.error.message)
      if (bySteps.error) console.error("[iso/forms] lọc theo bước ký lỗi:", bySteps.error.message)
      if (shares.error) console.error("[iso/forms] hồ sơ được chia sẻ lỗi:", shares.error.message)
      if (leaderTemplates.error) console.error("[iso/forms] biểu mẫu phòng ban lỗi:", leaderTemplates.error.message)
      const merged = new Map<string, IsoFormInstance>()
      for (const row of [...(byColumns.data ?? []), ...(bySteps.data ?? [])] as IsoFormInstance[]) {
        if (isFormInstanceRelated(row, uid)) merged.set(row.id, row)
      }
      const sharedIds = [...new Set(((shares.data ?? []) as { iso_form_instance_id: string | null }[])
        .map((r) => r.iso_form_instance_id).filter((v): v is string => !!v))]
      const templateIds = ((leaderTemplates.data ?? []) as { id: string }[]).map((r) => r.id)
      const extraChunks: Promise<{ data: unknown[] | null; error: { message: string } | null }>[] = []
      for (let i = 0; i < sharedIds.length; i += 200) {
        extraChunks.push(Promise.resolve(baseQuery().in("id", sharedIds.slice(i, i + 200))))
      }
      for (let i = 0; i < templateIds.length; i += 200) {
        extraChunks.push(Promise.resolve(baseQuery().in("template_doc_id", templateIds.slice(i, i + 200))))
      }
      for (const res of await Promise.all(extraChunks)) {
        if (res.error) { console.error("[iso/forms] tải hồ sơ chia sẻ / phòng ban lỗi:", res.error.message); continue }
        for (const row of (res.data ?? []) as IsoFormInstance[]) merged.set(row.id, row)
      }
      setInstances(
        [...merged.values()]
          .sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""))
          .slice(0, 100),
      )
    } finally {
      setInstLoading(false)
    }
  }, [])

  const leaderDeptCode = viewer?.leaderDeptCode ?? null
  useEffect(() => {
    // Không xem tất cả ⇒ chờ biết phòng đang lãnh đạo (API phiếu hệ thống) rồi mới tải.
    if (factoryId && (seeAllForms || viewerReady)) void loadInstances(factoryId, userId, seeAllForms, leaderDeptCode)
  }, [factoryId, userId, seeAllForms, viewerReady, leaderDeptCode, loadInstances])

  // GĐ5: phiếu hệ thống (F09/F11/F12/F01/F02) — phạm vi xem do máy chủ kiểm.
  const loadSystem = useCallback(async () => {
    setSysError(null)
    try {
      const qs = new URLSearchParams()
      if (fromDate) qs.set("from", fromDate)
      if (toDate) qs.set("to", toDate)
      const res = await authFetch(`/api/iso/generated-records?${qs.toString()}`)
      const json = (await res.json()) as {
        rows?: GeneratedRecordView[]
        error?: string
        viewer?: { deptCode: string | null; leaderDeptCode: string | null }
      }
      if (json.viewer) setViewer({ deptCode: json.viewer.deptCode ?? null, leaderDeptCode: json.viewer.leaderDeptCode ?? null })
      if (!res.ok) throw new Error(json.error || "Không tải được phiếu hệ thống.")
      setSysRows(json.rows || [])
    } catch (err) {
      setSysRows([])
      setSysError(err instanceof Error ? err.message : "Không tải được phiếu hệ thống.")
    } finally {
      setViewerReady(true)
    }
  }, [fromDate, toDate])

  useEffect(() => {
    if (factoryId) void loadSystem()
  }, [factoryId, loadSystem])

  // Mã + phòng ban của biểu mẫu gốc của hồ sơ upload tay (để lọc chung với phiếu hệ thống).
  useEffect(() => {
    const ids = [...new Set(instances.map((i) => i.template_doc_id).filter((v): v is string => !!v))].filter((id) => !templateMeta[id])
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

  const allItems = useMemo<ListItem[]>(() => {
    const ups: ListItem[] = instances.map((inst) => {
      const meta = inst.template_doc_id ? templateMeta[inst.template_doc_id] : undefined
      return {
        kind: "upload",
        key: `u:${inst.id}`,
        date: factoryDayOf(inst.created_at),
        ma: meta?.ma ?? null,
        pb: meta?.pb ?? null,
        status: inst.trang_thai,
        inst,
      }
    })
    const sys: ListItem[] = sysRows.map((row) => ({
      kind: "system",
      key: `s:${row.id}`,
      date: row.ngay,
      ma: row.ma_tai_lieu,
      pb: row.phong_ban,
      status: SYSTEM_TO_FORM_STATUS[row.trang_thai],
      row,
    }))
    return [...ups, ...sys].sort((a, b) => b.date.localeCompare(a.date))
  }, [instances, sysRows, templateMeta])

  // Lọc chung (trừ tab trạng thái — tab đếm trên tập này).
  const scopedItems = useMemo(
    () =>
      allItems.filter((it) => {
        if (filterSource === "upload" && it.kind !== "upload") return false
        if (filterSource === "system" && it.kind !== "system") return false
        if (filterPb.length && !(it.pb && filterPb.includes(it.pb))) return false
        if (filterMa.length && !(it.ma && filterMa.includes(it.ma))) return false
        if (fromDate && it.date && it.date < fromDate) return false
        if (toDate && it.date && it.date > toDate) return false
        return true
      }),
    [allItems, filterSource, filterPb, filterMa, fromDate, toDate],
  )
  const pbOptions = useMemo(
    () => [...new Set([...allItems.map((i) => i.pb), viewer?.deptCode].filter((v): v is string => !!v))].sort(),
    [allItems, viewer],
  )
  // Bộ lọc Phòng ban mặc định = phòng ban của người đăng nhập (đặt 1 lần; "Xóa lọc" bỏ được).
  useEffect(() => {
    if (pbDefaultAppliedRef.current || !viewer) return
    pbDefaultAppliedRef.current = true
    if (viewer.deptCode) setFilterPb([viewer.deptCode])
  }, [viewer])
  // Đổi bộ lọc / tab trạng thái ⇒ bỏ chọn (tránh tải nhầm phiếu đã khuất).
  useEffect(() => {
    setSelectedKeys(new Set())
  }, [filterSource, filterPb, filterMa, fromDate, toDate, filterStatus])
  const maOptions = useMemo(() => [...new Set(allItems.map((i) => i.ma).filter((v): v is string => !!v))].sort(), [allItems])
  const activeFilterCount = (filterSource !== "all" ? 1 : 0) + (filterPb.length ? 1 : 0) + (filterMa.length ? 1 : 0) + (fromDate ? 1 : 0) + (toDate ? 1 : 0)

  const toggleSelect = (key: string) =>
    setSelectedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  // Tải nhiều phiếu thành 1 file ZIP (đánh giá ISO lấy nhanh theo bộ lọc).
  const handleZip = async (items: ListItem[]) => {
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
        const endpoint = it.kind === "system"
          ? `/api/iso/generated-records/${it.row.id}/file-url?download=1`
          : `/api/iso/forms/${it.inst.id}/file-url?download=1`
        const r = await fetchSecureUrl(endpoint)
        const label = it.kind === "system" ? generatedFileBaseName(it.row) : (it.inst.tieu_de || "Ho so")
        if (!r.ok) { errors.push(`${label}: ${r.error}`); continue }
        try {
          const res = await fetch(r.url)
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const ext = (new URL(r.url, window.location.origin).pathname.match(/\.([a-z0-9]{2,5})$/i)?.[1] || "pdf").toLowerCase()
          let name = `${label.replace(/[\\/:*?"<>|]+/g, "-").trim()}.${ext}`
          let n = 2
          while (used.has(name)) name = `${label} (${n++}).${ext}`
          used.add(name)
          zip.file(name, await res.blob())
        } catch (err) {
          errors.push(`${label}: ${err instanceof Error ? err.message : "lỗi tải"}`)
        }
      }
      if (used.size === 0) { window.alert(`Không tải được phiếu nào.\n${errors.join("\n")}`); return }
      const blob = await zip.generateAsync({ type: "blob" })
      const a = document.createElement("a")
      a.href = URL.createObjectURL(blob)
      a.download = `Ho so ISO ${new Date().toISOString().slice(0, 10)}.zip`
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
      if (errors.length) window.alert(`Đã tải ${used.size} phiếu. Lỗi ${errors.length} phiếu:\n${errors.join("\n")}`)
      setSelectMode(false)
      setSelectedKeys(new Set())
    } finally {
      setZipping(null)
    }
  }

  const handleDeleteInst = async (instId: string) => {
    if (!factoryId || !userId) return
    await supabase.from("iso_form_instances").delete().eq("id", instId)
    setDelConfirm(null)
    void loadInstances(factoryId, userId, seeAllForms, leaderDeptCode)
  }

  const handleSearch = async () => {
    if (!searchQuery.trim() || !factoryId) return
    setSearching(true)
    setSearchError(null)
    setHasSearched(true)
    try {
      const session = await getFreshAuthSession()
      const token = session?.access_token
      if (!token) { setSearchError("Phiên đăng nhập đã hết hạn, vui lòng tải lại trang."); return }
      const res = await fetch("/api/iso/forms/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ query: searchQuery.trim() }),
      })
      const json = await res.json() as { results?: TemplateSearchResult[]; error?: string }
      if (!res.ok) { setSearchError(json.error ?? "Lỗi tìm kiếm"); return }
      setSearchResults(json.results ?? [])
    } catch (e) {
      setSearchError(e instanceof Error ? e.message : "Lỗi không xác định")
    } finally {
      setSearching(false)
    }
  }

  const handleCloned = (instanceId: string) => {
    setCloneTemplate(null)
    router.push(`/dashboard/iso/forms/${instanceId}`)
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
      const json = await res.json() as { processed?: number; failed?: number; total?: number; message?: string; error?: string }
      if (!res.ok) { setReembedMsg(`Lỗi: ${json.error ?? "Không xác định"}`); return }
      if (json.message) { setReembedMsg(json.message); return }
      setReembedMsg(`Đã cập nhật ${json.processed}/${json.total} tài liệu${json.failed ? `, ${json.failed} lỗi` : ""}`)
    } catch (e) {
      setReembedMsg(e instanceof Error ? e.message : "Lỗi không xác định")
    } finally {
      setReembedding(false)
    }
  }

  const statCounts = useMemo(() => {
    const total = scopedItems.length
    const inProgress = scopedItems.filter((i) => i.status === "draft" || i.status === "cho_xem_xet" || i.status === "cho_phe_duyet").length
    const completed = scopedItems.filter((i) => i.status === "da_phe_duyet").length
    const returned = scopedItems.filter((i) => i.status === "tra_ve").length
    return { total, inProgress, completed, returned }
  }, [scopedItems])

  const filteredItems = filterStatus === "all"
    ? scopedItems
    : scopedItems.filter((i) => i.status === filterStatus)
  const selectedItems = filteredItems.filter((i) => selectedKeys.has(i.key))

  if (loading) {
    return (
      <IsoShell>
        <div className="p-12 text-center text-slate-400">
          <Loader2 size={32} className="animate-spin mx-auto mb-3 opacity-50" />
          <p>Đang tải...</p>
        </div>
      </IsoShell>
    )
  }

  return (
    <IsoShell>
      <div className="space-y-6">

        <PageBackgroundMotif theme="rubber" />
        <PageHeaderBanner
          title="Thực hiện hồ sơ ISO"
          subtitle="Tìm biểu mẫu bằng AI, tạo bản thực hiện và gửi phê duyệt"
          theme="rubber"
          icon={ClipboardCheck}
          collapsible={true}
          storageKey="banner_collapsed_iso_forms"
          action={
            <div className="flex flex-col sm:items-end gap-1">
              <div className="flex flex-wrap items-center gap-2">
                {canReembed && (
                <button
                  onClick={handleReembed}
                  disabled={reembedding || !factoryId}
                  title="Cập nhật chỉ mục AI cho các tài liệu chưa được index"
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-white bg-white/15 hover:bg-white/25 disabled:opacity-50 rounded-xl border border-white/40 transition-all active:scale-95"
                >
                  {reembedding ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                  Cập nhật chỉ mục AI
                </button>
                )}
                {canLapHoSo && (
                <button
                  onClick={() => setLapHoSoOpen(true)}
                  disabled={!factoryId}
                  className="flex items-center gap-1.5 px-4 py-2 text-sm font-bold text-brand-800 bg-white hover:bg-brand-50 disabled:opacity-50 rounded-xl shadow-md transition-all active:scale-95"
                >
                  <ClipboardList size={15} />
                  Lập hồ sơ
                </button>
                )}
              </div>
              {reembedMsg && (
                <span className="text-[11px] text-white/80">{reembedMsg}</span>
              )}
            </div>
          }
        />

        {/* ── AI Search ── (chỉ phục vụ lập hồ sơ qua CloneDialog → gate iso.forms.create) */}
        {canLapHoSo && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
          <div className="flex items-center gap-2 mb-3">
            <Sparkles size={16} className="text-brand-600" />
            <span className="text-sm font-bold text-slate-700">Tìm kiếm biểu mẫu bằng AI</span>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              ref={searchInputRef}
              className="flex-1 min-w-0 px-4 py-2.5 border border-slate-300 rounded-xl text-sm outline-none focus:border-brand-500 transition-colors"
              placeholder="Ví dụ: biểu mẫu mục tiêu chất lượng, phiếu kiểm tra sản phẩm..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void handleSearch()}
            />
            <button
              onClick={handleSearch}
              disabled={searching || !searchQuery.trim() || !factoryId}
              className="flex items-center justify-center gap-2 w-full sm:w-auto px-5 py-2.5 bg-brand-700 hover:bg-brand-800 disabled:opacity-50 text-white text-sm font-bold rounded-xl transition-all shadow-sm"
            >
              {searching ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
              Tìm kiếm
            </button>
          </div>

          {searchError && (
            <div className="mt-3 p-3 bg-red-50 text-red-700 rounded-xl text-sm flex items-center gap-2">
              <AlertTriangle size={14} />
              {searchError}
              {searchError.includes("GEMINI_API_KEY") && (
                <span className="ml-1 text-xs text-red-500">(Chưa cấu hình GEMINI_API_KEY)</span>
              )}
            </div>
          )}

          {/* Search results */}
          {hasSearched && !searching && (
            <div className="mt-4">
              {searchResults.length === 0 ? (
                <div className="text-center py-6 text-slate-400 text-sm">
                  <FolderOpen size={32} className="mx-auto mb-2 opacity-30" />
                  <p>Không tìm thấy biểu mẫu phù hợp</p>
                  <p className="text-xs mt-1 text-slate-300">Thử từ khóa khác hoặc kiểm tra GEMINI_API_KEY</p>
                </div>
              ) : (
                <>
                  <p className="text-xs text-slate-400 mb-3">
                    Tìm thấy {searchResults.length} biểu mẫu phù hợp nhất
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                    {searchResults.map((tmpl) => (
                      <TemplateCard
                        key={tmpl.id}
                        tmpl={tmpl}
                        onSelect={() => setCloneTemplate(tmpl)}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
        )}

        {/* Thẻ trạng thái quy trình (Process Stats Cards) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-brand-50 text-brand-700 grid place-items-center shrink-0">
              <FileText size={18} />
            </span>
            <div className="min-w-0">
              <p className="text-xs text-slate-400 font-medium truncate">Tổng hồ sơ</p>
              <p className="text-lg sm:text-xl font-extrabold text-slate-800">{statCounts.total}</p>
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 grid place-items-center shrink-0">
              <Clock size={18} />
            </span>
            <div className="min-w-0">
              <p className="text-xs text-slate-400 font-medium truncate">Đang thực hiện</p>
              <p className="text-lg sm:text-xl font-extrabold text-amber-600">{statCounts.inProgress}</p>
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-brand-50 text-brand-600 grid place-items-center shrink-0">
              <CheckCircle2 size={18} />
            </span>
            <div className="min-w-0">
              <p className="text-xs text-slate-400 font-medium truncate">Đã hoàn thành</p>
              <p className="text-lg sm:text-xl font-extrabold text-brand-600">{statCounts.completed}</p>
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 grid place-items-center shrink-0">
              <RotateCcw size={18} />
            </span>
            <div className="min-w-0">
              <p className="text-xs text-slate-400 font-medium truncate">Trả về / Cần sửa</p>
              <p className="text-lg sm:text-xl font-extrabold text-rose-600">{statCounts.returned}</p>
            </div>
          </div>
        </div>

        {/* ── GĐ5: bộ lọc chung (hồ sơ upload tay + phiếu hệ thống) ── */}
        <FilterBar layout="grid" activeCount={activeFilterCount} className="!mb-0">
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-500">Nguồn</span>
            <select
              value={filterSource}
              onChange={(e) => setFilterSource(e.target.value as "all" | "upload" | "system")}
              className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-brand-500"
            >
              <option value="all">Tất cả</option>
              <option value="upload">Hồ sơ lập tay</option>
              <option value="system">Phiếu hệ thống</option>
            </select>
          </label>
          <div>
            <span className="mb-1 block text-xs font-bold text-slate-500">Phòng ban</span>
            <FilterMultiSelect fullWidth options={pbOptions} selected={filterPb} onChange={setFilterPb} placeholder="Tất cả phòng ban" searchPlaceholder="Tìm phòng ban..." />
          </div>
          <div>
            <span className="mb-1 block text-xs font-bold text-slate-500">Mã hồ sơ</span>
            <FilterMultiSelect fullWidth options={maOptions} selected={filterMa} onChange={setFilterMa} placeholder="Tất cả mã" searchPlaceholder="Tìm mã..." />
          </div>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-500">Từ ngày</span>
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-brand-500" />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-500">Đến ngày</span>
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-brand-500" />
          </label>
          <div className="flex items-end gap-2">
            <button
              type="button"
              disabled={activeFilterCount === 0}
              onClick={() => { setFilterSource("all"); setFilterPb([]); setFilterMa([]); setFromDate(""); setToDate("") }}
              className="h-10 rounded-xl px-3 text-sm font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-40"
            >
              Xóa lọc
            </button>
            <button
              type="button"
              disabled={!!zipping || (!selectMode && filteredItems.length === 0)}
              onClick={() => {
                if (selectMode) { setSelectMode(false); setSelectedKeys(new Set()) }
                else setSelectMode(true)
              }}
              title={selectMode ? "Thoát chế độ chọn" : "Chọn phiếu trong danh sách để tải thành 1 file ZIP"}
              className={`flex h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-sm font-bold disabled:opacity-50 ${
                selectMode ? "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50" : "bg-brand-700 text-white hover:bg-brand-800"
              }`}
            >
              {selectMode ? <X size={14} /> : <Download size={14} />}
              {selectMode ? "Hủy chọn" : "Tải ZIP"}
            </button>
          </div>
        </FilterBar>
        {sysError && (
          <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-800">
            <AlertTriangle size={14} /> Phiếu hệ thống: {sysError}
          </div>
        )}

        {/* ── Instances list ── */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-extrabold text-slate-700">{seeAllForms ? "Hồ sơ thực hiện" : "Hồ sơ của tôi"}</h2>
              {!seeAllForms && (
                <p className="text-[11px] text-slate-400">
                  {leaderDeptCode
                    ? `Hồ sơ của phòng ${leaderDeptCode} + hồ sơ bạn lập, có tên trong luồng ký hoặc được chia sẻ`
                    : "Đang hiển thị hồ sơ bạn lập, có tên trong luồng ký hoặc được chia sẻ"}
                </p>
              )}
            </div>
            {/* Status filter — Doc-UI SegmentedTabs */}
            <SegmentedTabs
              size="sm"
              ariaLabel="Lọc theo trạng thái"
              value={filterStatus}
              onChange={(k) => setFilterStatus(k)}
              items={(["all", "draft", "cho_xem_xet", "cho_phe_duyet", "da_phe_duyet", "tra_ve"] as const).map((s) => ({
                key: s,
                label: s === "all" ? "Tất cả" : (FORM_INSTANCE_STATUS_LABEL[s as IsoFormInstanceStatus] ?? s),
                count: s === "all" ? scopedItems.length : scopedItems.filter((x) => x.status === s).length,
              }))}
            />
          </div>

          {selectMode && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-100 bg-brand-50 px-5 py-2.5">
              <span className="text-xs font-semibold text-brand-800">
                Chọn phiếu cần tải (ô tiêu đề = chọn tất cả {filteredItems.length} phiếu đang lọc) · Đã chọn {selectedItems.length}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => { setSelectMode(false); setSelectedKeys(new Set()) }}
                  className="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-600 hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={!!zipping || selectedItems.length === 0}
                  onClick={() => void handleZip(selectedItems)}
                  className="flex h-9 items-center gap-1.5 rounded-xl bg-brand-700 px-3 text-xs font-bold text-white hover:bg-brand-800 disabled:opacity-50"
                >
                  {zipping ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                  {zipping ? `Đang tải ${zipping}` : `Tải ${selectedItems.length} phiếu (ZIP)`}
                </button>
              </div>
            </div>
          )}
          {instLoading ? (
            <div className="p-8 text-center text-slate-400 text-sm">
              <Loader2 size={24} className="animate-spin mx-auto mb-2 opacity-40" />
              Đang tải...
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="p-12 text-center text-slate-400">
              <FolderOpen size={36} className="mx-auto mb-3 opacity-30" />
              <p className="text-sm">Chưa có hồ sơ nào</p>
              {canLapHoSo && <p className="text-xs mt-1">Tìm biểu mẫu phía trên để bắt đầu</p>}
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
                        checked={filteredItems.length > 0 && filteredItems.every((i) => selectedKeys.has(i.key))}
                        onChange={(e) => setSelectedKeys(e.target.checked ? new Set(filteredItems.map((i) => i.key)) : new Set())}
                      />
                    </th>
                  )}
                  <th className="max-w-[220px]">Tiêu đề</th>
                  <th>Trạng thái</th>
                  <th>Ngày</th>
                  <th>Luồng ký</th>
                  <th className="w-32 !text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => {
                  if (item.kind === "system") {
                    const r = item.row
                    return (
                      <tr key={item.key} onClick={() => router.push(`/dashboard/iso/forms/he-thong/${r.id}`)} className="cursor-pointer">
                        {selectMode && (
                          <td className="px-2 py-3" onClick={(e) => e.stopPropagation()}>
                            <input type="checkbox" aria-label="Chọn để tải ZIP" checked={selectedKeys.has(item.key)} onChange={() => toggleSelect(item.key)} />
                          </td>
                        )}
                        <td className="px-4 py-3 max-w-[260px]">
                          <div className="font-semibold text-slate-800 truncate">{r.tieu_de}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                            <span className="font-mono">{r.ma_tai_lieu}</span>
                            <StatusBadge tone="accent" label={GENERATED_SOURCE_LABEL[r.modun]} size="xs" />
                            {r.mau_thieu && <span className="text-amber-600" title="Chưa có biểu mẫu hiệu lực trong kho ISO">⚠ chưa có biểu mẫu</span>}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge tone={GENERATED_STATUS_TONE[r.trang_thai]} label={GENERATED_STATUS_LABEL[r.trang_thai]} size="xs" />
                          {r.nguoi_phe_duyet_ten && r.trang_thai === "da_phe_duyet" && (
                            <div className="text-[10px] text-slate-400 mt-0.5 truncate">{r.nguoi_phe_duyet_ten}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-500">{formatIsoDayVN(r.ngay)}</td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                            {r.loai === "F11" || r.loai === "F12" ? "2 bước" : "Dấu duyệt"}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                            {r.toi_luot_ky && r.yeu_cau_ky_id && (
                              <button
                                type="button"
                                onClick={() => router.push(`/dashboard/ky/${r.yeu_cau_ky_id}`)}
                                className="rounded-lg bg-brand-700 px-2.5 py-1 text-xs font-bold text-white hover:bg-brand-800"
                              >
                                Ký ngay
                              </button>
                            )}
                            <button
                              title="Xem chi tiết"
                              onClick={() => router.push(`/dashboard/iso/forms/he-thong/${r.id}`)}
                              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors"
                            >
                              <Eye size={14} />
                            </button>
                            <button
                              type="button"
                              title="Tải xuống"
                              onClick={() => void openSecureFile(`/api/iso/generated-records/${r.id}/file-url?download=1`)}
                              className="p-1.5 rounded-lg hover:bg-brand-100 text-slate-400 hover:text-brand-600 transition-colors"
                            >
                              <Download size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  }
                  const inst = item.inst
                  const isAdmin = userRole === "admin"
                  const isCreator = inst.nguoi_tao === userId
                  const isDrafter = (inst.thu_tu_ky_json as Array<{ user_id?: string }>)?.[0]?.user_id === userId
                  const canEditInst = (inst.trang_thai === "draft" && (isCreator || isDrafter)) || isAdmin
                  const canDeleteInst = (inst.trang_thai === "draft" && isCreator) || isAdmin
                  const drafterName = (inst.thu_tu_ky_json as Array<{ ten?: string }>)?.[0]?.ten || inst.soan_thao || ""
                  const approverName = (inst.thu_tu_ky_json as Array<{ ten?: string }>)?.[((inst.so_buoc_tong ?? 2) - 1)]?.ten || inst.phe_duyet || ""
                  return (
                    <tr
                      key={inst.id}
                      onClick={() => router.push(`/dashboard/iso/forms/${inst.id}`)}
                      className="cursor-pointer"
                    >
                      {selectMode && (
                        <td className="px-2 py-3" onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" aria-label="Chọn để tải ZIP" checked={selectedKeys.has(item.key)} onChange={() => toggleSelect(item.key)} />
                        </td>
                      )}
                      <td className="px-4 py-3 max-w-[260px]">
                        <div className="font-semibold text-slate-800 truncate">{inst.tieu_de}</div>
                        {item.ma && <div className="font-mono text-[11px] text-slate-400 truncate">{item.ma}</div>}
                        {(drafterName || approverName) && (
                          <div className="text-[11px] text-slate-400 truncate mt-0.5">
                            {drafterName && <span>Lập: {drafterName}</span>}
                            {drafterName && approverName && <span> &middot; </span>}
                            {approverName && <span>Duyệt: {approverName}</span>}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <FormStatusBadge status={inst.trang_thai} inst={inst} />
                        {inst.trang_thai === "tra_ve" && inst.ly_do_tra_ve && (
                          <div className="text-[10px] text-rose-500 mt-0.5 line-clamp-1">{inst.ly_do_tra_ve}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">{fmtDate(inst.created_at)}</td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                          {(inst.so_buoc_tong ?? 0) > 0 ? `${inst.so_buoc_tong} bước` : inst.cap_tl || "—"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {(() => {
                          // Vá bảo mật 2026-09-20: mint Signed URL qua route xác thực thay vì
                          // build link tải từ URL public thô (bucket iso-documents sẽ private).
                          const hasFile = !!(inst.final_pdf_url || inst.final_office_url || inst.soan_thao_signed_url || inst.draft_file_url)
                          return (
                            <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                              <button
                                title="Xem chi tiết"
                                onClick={() => router.push(`/dashboard/iso/forms/${inst.id}`)}
                                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors"
                              >
                                <Eye size={14} />
                              </button>
                              {hasFile && (
                                <button
                                  type="button"
                                  title="Tải xuống nhanh"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    void openSecureFile(`/api/iso/forms/${inst.id}/file-url?download=1`)
                                  }}
                                  className="p-1.5 rounded-lg hover:bg-brand-100 text-slate-400 hover:text-brand-600 transition-colors"
                                >
                                  <Download size={14} />
                                </button>
                              )}
                              {inst.trang_thai === "da_phe_duyet" && (
                                <button
                                  title="Phân phối hồ sơ này"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setDistributeForm({
                                      id: inst.id,
                                      title: inst.tieu_de || "Hồ sơ ISO",
                                    })
                                  }}
                                  className="p-1.5 rounded-lg hover:bg-brand-100 text-slate-400 hover:text-brand-700 transition-colors"
                                >
                                  <Share2 size={14} />
                                </button>
                              )}
                              {canEditInst && (
                                <button
                                  title="Sửa"
                                  onClick={() => router.push(`/dashboard/iso/forms/${inst.id}`)}
                                  className="p-1.5 rounded-lg hover:bg-brand-100 text-slate-400 hover:text-brand-700 transition-colors"
                                >
                                  <Pencil size={14} />
                                </button>
                              )}
                              {canDeleteInst && (
                                <button
                                  title="Xóa"
                                  onClick={() => setDelConfirm(inst.id)}
                                  className="p-1.5 rounded-lg hover:bg-red-100 text-slate-400 hover:text-red-600 transition-colors"
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </div>
                          )
                        })()}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            </ResponsiveTableWrapper>
          )}
        </div>
      </div>

      {/* Clone dialog (from AI search) */}
      {cloneTemplate && factoryId && userId && (
        <CloneDialog
          template={cloneTemplate}
          factoryId={factoryId}
          userId={userId}
          onClose={() => setCloneTemplate(null)}
          onCloned={handleCloned}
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
              <span className="p-2 bg-red-100 rounded-xl"><Trash2 size={18} className="text-red-600" /></span>
              Xóa hồ sơ?
            </span>
          }
          onClose={() => setDelConfirm(null)}
          maxWidth="sm"
          footer={
            <>
              <button onClick={() => setDelConfirm(null)} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">
                Hủy
              </button>
              <button
                onClick={() => void handleDeleteInst(delConfirm)}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-bold rounded-xl"
              >
                Xóa
              </button>
            </>
          }
        >
          <p className="text-sm text-slate-600">Hành động này không thể hoàn tác. Hồ sơ và file đính kèm sẽ bị xóa vĩnh viễn.</p>
        </ModalShell>
      )}

      {/* Distribution Modal */}
      {distributeForm && factoryId && userId && (
        <DistributionModal
          factoryId={factoryId}
          userId={userId}
          initialDocIds={[distributeForm.id]}
          itemType="form"
          formTitle={distributeForm.title}
          formCode={distributeForm.code}
          onClose={() => setDistributeForm(null)}
        />
      )}
    </IsoShell>
  )
}

