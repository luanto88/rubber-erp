"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle, ChevronDown, ChevronUp, Loader2, Package, Plus, Save, Search, Send, Sparkles, Trash2,
} from "lucide-react"
import { supabase } from "@/lib/supabase"
import { authFetch } from "@/lib/auth-fetch"
import { convertCurrency, CURRENCIES, setCurrencyRates } from "@/lib/currency"
import { findSimilarNames, normalizeName } from "@/lib/similar-name"
import { ModalShell } from "@/app/dashboard/_components/modal-shell"
import {
  formatMoney, formatSoPhieuFull, isPriceDeviationExceeded, isServiceItem, pickReferencePrice, priceDeviationPct,
  PRICE_DEVIATION_LIMIT_PCT, purchaseUrgency,
  type PurchaseItemInsight, type PurchaseLineInput, type PurchaseLineRow, type PurchaseRequestRow,
} from "@/lib/purchase/types"
import { BO_PHAN_LIST } from "@/lib/bo-phan"
import { addDaysISO, getFactoryTodayISO } from "@/lib/date-utils"
import { readCachedSessionUser } from "@/lib/auth"
import { fetchApprovers, readJson, type ApproversResponse } from "./purchase-client"
import { ImageLightbox, PurchaseImagePicker } from "./purchase-image-picker"
import { PurchaseInsightPanel } from "./purchase-insight-panel"

// ── Kiểu dữ liệu ─────────────────────────────────────────────────────────────

export type ItemOpt = {
  id: string
  code: string
  name: string
  unit: string | null
  category_id: string | null
  don_gia: number | null
  loai_tien: string | null
  nguon_tao: string | null
  /** Dịch vụ gia công ngoài — nguồn sự thật; xem `isServiceItem`. */
  la_dich_vu?: boolean | null
}
type CategoryOpt = { id: string; code: string; name: string }
type WarehouseOpt = { id: string; code: string; name: string }

type Insight = PurchaseItemInsight

type DraftLine = {
  key: string
  /** Id dòng đã lưu (sửa phiếu) — giữ dòng thay vì xoá-chèn lại. */
  line_id: string | null
  /** GĐ3: mua cho biên bản nào (null = dự trữ kho). */
  maintenance_record_id: string | null
  item_id: string | null
  item_code: string | null
  item_name: string
  unit: string | null
  category_id: string | null
  so_luong: string
  don_gia: string
  muc_dich: string
  ghi_chu: string
  ly_do_lech_gia: string
  la_vat_tu_moi: boolean
  image_urls: string[]
  mua_tai: string
  ngay_co_hang: string
  ngay_can_hang: string
  insight: Insight | null
  insightLoading: boolean
  showInsight: boolean
}

/**
 * `binding` = giá gợi ý dùng để tự điền + kiểm tra lệch giá ±10%. Trung vị cùng nhóm KHÔNG ràng buộc
 * (chỉ tham khảo): một nhóm gồm nhiều vật tư khác hẳn nhau về giá, vật tư mới chưa có lịch sử bị kéo về
 * giá của vật tư khác (vd "Nhông đề xe nâng" bị gợi ý 0,75$ rồi báo lệch giá khi nhập giá thật).
 */
type Suggestion = { value: number; source: "lan_mua_truoc" | "cung_nhom" | "danh_muc"; label: string; binding: boolean }

type ShortRecord = {
  recordId: string
  maBb: string | null
  items: { itemId: string; shortage: number; pendingRequested: number }[]
}

let keySeq = 0
const newKey = () => `l${Date.now()}_${keySeq++}`

/**
 * Dòng mới; `prev` có giá trị → tự lấy Mua tại / Có hàng / Cần hàng của dòng trước để khỏi nhập lại.
 * Dòng đầu tiên (không có `prev`) → Cần hàng mặc định HÔM NAY theo giờ nhà máy (GĐ2f).
 */
function emptyLine(prev?: DraftLine): DraftLine {
  return {
    key: newKey(), line_id: null, maintenance_record_id: prev?.maintenance_record_id ?? null, item_id: null, item_code: null, item_name: "", unit: null, category_id: null,
    so_luong: "", don_gia: "", muc_dich: "", ghi_chu: "", ly_do_lech_gia: "", la_vat_tu_moi: false, image_urls: [],
    mua_tai: prev?.mua_tai || "", ngay_co_hang: prev?.ngay_co_hang || "", ngay_can_hang: prev ? (prev.ngay_can_hang || "") : getFactoryTodayISO(),
    insight: null, insightLoading: false, showInsight: false,
  }
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—"
  const [y, m, d] = iso.slice(0, 10).split("-")
  return `${d}/${m}/${y}`
}

function median(values: number[]): number | null {
  if (!values.length) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

function roundPrice(v: number, currency: string): number {
  return currency === "USD" ? Math.round(v * 100) / 100 : Math.round(v)
}

/** Trung vị cùng nhóm chỉ đáng tin khi đủ mẫu: ≥3 lần mua và (nếu biết phiếu) từ ≥2 phiếu khác nhau. */
const CATEGORY_MIN_SAMPLES = 3
const CATEGORY_MIN_REQUESTS = 2

/**
 * Giá gợi ý (GĐ2h): lần mua gần nhất của CHÍNH vật tư → giá danh mục của CHÍNH vật tư → trung vị cùng
 * nhóm (khi đủ mẫu). Quy đổi về tiền của phiếu. Trước đây trung vị nhóm đứng trước giá danh mục nên
 * 1-2 phiếu lẻ trong nhóm kéo giá gợi ý của cả nhóm về cùng một con số.
 */
function computeSuggestion(line: DraftLine, item: ItemOpt | undefined, currency: string): Suggestion | null {
  const ins = line.insight
  // Cùng quy tắc với biên bản bảo trì (pickReferencePrice) để 2 nơi luôn ra cùng một giá.
  const ref = pickReferencePrice(ins?.recentPurchases, item)
  if (ref) {
    return {
      value: roundPrice(convertCurrency(ref.value, ref.loaiTien, currency), currency),
      source: ref.source,
      label: ref.source === "lan_mua_truoc" ? `theo phiếu ${formatSoPhieuFull(ref.so, ref.nam)} (${fmtDate(ref.ngay)})` : "giá danh mục kho",
      binding: true,
    }
  }
  const raw = (ins?.categorySamples || []).filter((s) => convertCurrency(s.donGia, s.loaiTien, currency) > 0)
  const reqIds = new Set(raw.map((s) => s.requestId).filter(Boolean))
  // Bản chụp cũ không có requestId → chỉ xét số mẫu.
  const enoughRequests = reqIds.size === 0 || reqIds.size >= CATEGORY_MIN_REQUESTS
  if (raw.length >= CATEGORY_MIN_SAMPLES && enoughRequests) {
    const med = median(raw.map((s) => convertCurrency(s.donGia, s.loaiTien, currency)))
    if (med) return { value: roundPrice(med, currency), source: "cung_nhom", label: `trung vị ${raw.length} lần mua vật tư cùng nhóm`, binding: false }
  }
  return null
}

// ── Chọn vật tư có tìm nhanh ────────────────────────────────────────────────

export function ItemPicker({
  items, value, onSelect, onCreateNew, disabledIds, categories, serviceDefault = false,
}: {
  items: ItemOpt[]
  value: ItemOpt | null
  onSelect: (item: ItemOpt) => void
  /** categoryId = phân loại đang lọc trong dropdown ("" nếu Tất cả) — để điền sẵn khi tạo vật tư mới. */
  onCreateNew?: (name: string, categoryId: string, asService?: boolean) => void
  disabledIds: Set<string>
  /** Có truyền → hiện ô "Phân loại vật tư" trong dropdown để lọc nhanh (chỉ UI, không lưu). */
  categories?: { id: string; name: string }[]
  /** Lập phiếu gia công (`?mode=gia_cong`): dropdown mở ra lọc sẵn "Chỉ dịch vụ" (bỏ được). */
  serviceDefault?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState("")
  const [cat, setCat] = useState("")
  const [svcOnly, setSvcOnly] = useState(serviceDefault)
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const close = (e: MouseEvent | TouchEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", close)
    document.addEventListener("touchstart", close)
    return () => {
      document.removeEventListener("mousedown", close)
      document.removeEventListener("touchstart", close)
    }
  }, [])

  const filtered = useMemo(() => {
    const nq = normalizeName(q)
    const byKind = svcOnly ? items.filter((it) => isServiceItem(it)) : items
    const byCat = cat ? byKind.filter((it) => it.category_id === cat) : byKind
    const list = nq
      ? byCat.filter((it) => normalizeName(`${it.code} ${it.name}`).includes(nq))
      : byCat
    return list.slice(0, 80)
  }, [items, q, cat, svcOnly])

  return (
    <div className="relative" ref={boxRef}>
      <button
        type="button"
        onClick={() => {
          // Mở dropdown: phân loại mặc định = nhóm của vật tư đang chọn (nếu có).
          if (!open) {
            setCat(value?.category_id || "")
            // Đang chọn vật tư thường thì bỏ lọc "Chỉ dịch vụ" để thấy được chính nó.
            setSvcOnly(serviceDefault && (!value || isServiceItem(value)))
          }
          setOpen((o) => !o)
        }}
        className="w-full flex items-center gap-2 px-3 py-2 border border-slate-300 rounded-xl text-sm text-left bg-white hover:border-emerald-500"
      >
        {value ? (
          <span className="flex-1 min-w-0 truncate">
            <span className="font-mono text-xs text-slate-500 mr-1.5">{value.code}</span>
            <span className="font-semibold text-slate-800">{value.name}</span>
            {isServiceItem(value) && <span className="ml-1.5 text-[10px] font-bold text-violet-700 bg-violet-50 rounded px-1.5">Dịch vụ</span>}
          </span>
        ) : (
          <span className="flex-1 text-slate-400">— Chọn vật tư trong kho —</span>
        )}
        <ChevronDown size={14} className="text-slate-400 shrink-0" />
      </button>
      {open && (
        <div className="absolute z-40 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-2xl">
          <div className="p-2 border-b border-slate-100 flex flex-col sm:flex-row gap-2">
            {categories && categories.length > 0 && (
              <select
                value={cat}
                onChange={(e) => setCat(e.target.value)}
                title="Lọc nhanh theo phân loại vật tư — không lưu vào phiếu"
                className="sm:w-48 shrink-0 px-2 py-1.5 border border-slate-200 rounded-lg text-sm outline-none focus:border-emerald-500 bg-white"
              >
                <option value="">Tất cả phân loại</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )}
            <div className="flex-1 flex items-center gap-2 px-2 py-1.5 border border-slate-200 rounded-lg">
              <Search size={13} className="text-slate-400" />
              <input
                autoFocus
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={svcOnly ? "Tìm theo mã hoặc tên dịch vụ..." : "Tìm theo mã hoặc tên vật tư..."}
                className="flex-1 text-sm outline-none"
              />
            </div>
            <button
              type="button"
              aria-pressed={svcOnly}
              onClick={() => setSvcOnly((v) => !v)}
              title="Chỉ hiện dịch vụ gia công ngoài"
              className={`shrink-0 px-2.5 py-1.5 rounded-lg border text-xs font-bold ${svcOnly ? "bg-violet-50 border-violet-400 text-violet-800" : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"}`}
            >
              Chỉ dịch vụ
            </button>
          </div>
          <div className="max-h-64 overflow-y-auto py-1">
            {filtered.length === 0 && (
              <p className="px-3 py-3 text-xs text-slate-400 text-center">Không tìm thấy vật tư phù hợp.</p>
            )}
            {filtered.map((it) => {
              const dup = disabledIds.has(it.id)
              return (
                <button
                  key={it.id}
                  type="button"
                  disabled={dup}
                  onClick={() => { onSelect(it); setOpen(false); setQ("") }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-emerald-50 disabled:opacity-40 disabled:hover:bg-transparent"
                >
                  <span className="font-mono text-xs text-slate-500 w-20 shrink-0 truncate">{it.code}</span>
                  <span className="flex-1 min-w-0 truncate text-slate-800">{it.name}</span>
                  {isServiceItem(it) && <span className="text-[10px] font-bold text-violet-700 bg-violet-50 rounded px-1.5 shrink-0">Dịch vụ</span>}
                  <span className="text-xs text-slate-400 shrink-0">{it.unit}</span>
                  {dup && <span className="text-[10px] text-amber-600 shrink-0">đã có dòng</span>}
                </button>
              )
            })}
          </div>
          {onCreateNew && <div className="p-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => { setOpen(false); onCreateNew(q, cat, svcOnly) }}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold rounded-lg"
            >
              <Plus size={13} /> {svcOnly ? "Chưa có — tạo dịch vụ gia công mới" : "Không có trong kho — tạo vật tư mới"}{q ? ` "${q}"` : ""}
            </button>
          </div>}
        </div>
      )}
    </div>
  )
}

// ── Form chính ───────────────────────────────────────────────────────────────

export function PurchaseForm({
  factoryId,
  userId,
  existing,
  onSaved,
  onCancel,
  mode,
}: {
  factoryId: string
  userId: string
  existing?: { request: PurchaseRequestRow; lines: PurchaseLineRow[]; lineRecords?: Record<string, string | null> } | null
  onSaved: (id: string, submitAfter: boolean) => void | Promise<void>
  onCancel?: () => void
  /** "gia_cong" = lập phiếu gia công ngoài: ô chọn lọc sẵn dịch vụ, "tạo mới" mặc định là dịch vụ. */
  mode?: "gia_cong"
}) {
  const [items, setItems] = useState<ItemOpt[]>([])
  const [categories, setCategories] = useState<CategoryOpt[]>([])
  const [warehouses, setWarehouses] = useState<WarehouseOpt[]>([])
  const [approvers, setApprovers] = useState<ApproversResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [loaiTien, setLoaiTien] = useState(existing?.request.loai_tien || "USD")
  const [giamDocId, setGiamDocId] = useState<string>(existing?.request.giam_doc_user_id || "")
  const [keToanId, setKeToanId] = useState<string>(existing?.request.ke_toan_user_id || "")
  const [ghiChu, setGhiChu] = useState(existing?.request.ghi_chu || "")
  const [boPhan, setBoPhan] = useState<string>(existing?.request.bo_phan || "")
  // Ngày lập phiếu — lập bù / lùi ngày (tối đa 60 ngày, admin không giới hạn; phiếu đã có số khoá năm).
  const [ngayLap, setNgayLap] = useState<string>(existing?.request.ngay || getFactoryTodayISO())
  const [isAdmin, setIsAdmin] = useState(false)
  useEffect(() => { setIsAdmin(readCachedSessionUser()?.role === "admin") }, [])
  const [lightbox, setLightbox] = useState<string | null>(null)
  const [lines, setLines] = useState<DraftLine[]>(() =>
    existing?.lines.length
      ? existing.lines.map((l) => ({
          ...emptyLine(),
          line_id: l.id, maintenance_record_id: l.maintenance_record_id || null,
          item_id: l.item_id, item_code: l.current_item_code ?? l.item_code, item_name: l.item_name, unit: l.unit,
          so_luong: String(l.so_luong), don_gia: String(l.don_gia), muc_dich: l.muc_dich || "",
          ghi_chu: l.ghi_chu || "", ly_do_lech_gia: l.ly_do_lech_gia || "", la_vat_tu_moi: l.la_vat_tu_moi,
          image_urls: l.image_urls || [],
          mua_tai: l.mua_tai || "", ngay_co_hang: l.ngay_co_hang || "", ngay_can_hang: l.ngay_can_hang || "",
        }))
      : [{ ...emptyLine(), maintenance_record_id: existing?.request.maintenance_record_id || null }],
  )
  // GĐ3: biên bản bảo trì đang thiếu vật tư (để chọn "Cho biên bản" theo từng dòng).
  const [shortRecords, setShortRecords] = useState<ShortRecord[]>([])
  useEffect(() => {
    let alive = true
    authFetch("/api/maintenance/kt-shortages")
      .then((res) => readJson<{ records: ShortRecord[] }>(res))
      .then((r) => { if (alive) setShortRecords(r.records || []) })
      .catch(() => { /* không có quyền / lỗi: chỉ còn biên bản đã gắn sẵn + Dự trữ kho */ })
    return () => { alive = false }
  }, [])
  const recordLabels = useMemo(() => {
    const m = new Map<string, string>()
    for (const [id, ma] of Object.entries(existing?.lineRecords || {})) m.set(id, ma || "(chưa có mã)")
    for (const r of shortRecords) m.set(r.recordId, r.maBb || "(chưa có mã)")
    return m
  }, [existing, shortRecords])
  /** Biên bản chọn được cho 1 dòng: biên bản của phiếu, biên bản đang gắn, biên bản đang thiếu đúng vật tư. */
  const recordOptionsFor = (l: DraftLine): string[] => {
    const ids = new Set<string>()
    if (existing?.request.maintenance_record_id) ids.add(existing.request.maintenance_record_id)
    if (l.maintenance_record_id) ids.add(l.maintenance_record_id)
    for (const r of shortRecords) if (r.items.some((it) => it.itemId === l.item_id && it.shortage > 0)) ids.add(r.recordId)
    return [...ids]
  }
  const [saving, setSaving] = useState<"" | "save" | "submit">("")
  const [error, setError] = useState<string | null>(null)

  // Modal tạo vật tư mới
  const [newItemFor, setNewItemFor] = useState<string | null>(null)
  const [newItem, setNewItem] = useState({ code: "", name: "", unit: "", categoryId: "", warehouseId: "", specification: "", laDichVu: false })
  const [newItemConfirmed, setNewItemConfirmed] = useState(false)
  const [newItemSaving, setNewItemSaving] = useState(false)
  const [newItemError, setNewItemError] = useState<string | null>(null)

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])

  // ── Tải danh mục ──
  useEffect(() => {
    let alive = true
    const run = async () => {
      try {
        const all: ItemOpt[] = []
        for (let from = 0; ; from += 1000) {
          const { data, error: e } = await supabase
            .from("inventory_items")
            .select("id, code, name, unit, category_id, don_gia, loai_tien, nguon_tao, la_dich_vu")
            .eq("factory_id", factoryId)
            .eq("is_active", true)
            .order("code")
            .range(from, from + 999)
          if (e) throw new Error(e.message)
          all.push(...((data || []) as ItemOpt[]))
          if (!data || data.length < 1000) break
        }
        const [{ data: cats }, { data: whs }, { data: fac }, appr] = await Promise.all([
          supabase.from("inventory_item_categories").select("id, code, name").eq("factory_id", factoryId).eq("is_active", true).order("name"),
          supabase.from("inventory_warehouses").select("id, code, name").eq("factory_id", factoryId).order("code"),
          supabase.from("factories").select("ty_gia_usd_vnd, ty_gia_usd_khr").eq("id", factoryId).maybeSingle(),
          fetchApprovers(),
        ])
        if (!alive) return
        setCurrencyRates({ vnd: fac?.ty_gia_usd_vnd as number | null, khr: fac?.ty_gia_usd_khr as number | null })
        setItems(all)
        setCategories((cats || []) as CategoryOpt[])
        setWarehouses((whs || []) as WarehouseOpt[])
        setApprovers(appr)
        // Tạo mới hoặc phiếu đang sửa chưa có người ký (vd lập từ biên bản bảo trì): điền gợi ý mặc định,
        // bỏ qua nếu trùng chính người đề nghị.
        setGiamDocId((v) => v || (appr.defaultGiamDocId && appr.defaultGiamDocId !== userId ? appr.defaultGiamDocId : ""))
        setKeToanId((v) => v || (appr.defaultKeToanId && appr.defaultKeToanId !== userId ? appr.defaultKeToanId : ""))
      } catch (err) {
        if (alive) setLoadError(err instanceof Error ? err.message : "Không tải được danh mục")
      } finally {
        if (alive) setLoading(false)
      }
    }
    void run()
    return () => { alive = false }
  }, [factoryId, existing, userId])

  const patchLine = useCallback((key: string, patch: Partial<DraftLine>) => {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  }, [])

  const loadInsight = useCallback(async (key: string, itemId: string, autoPrice: boolean) => {
    patchLine(key, { insightLoading: true })
    try {
      const qs = new URLSearchParams({ itemId })
      if (existing?.request.id) qs.set("excludeRequestId", existing.request.id)
      const ins = await readJson<Insight>(await authFetch(`/api/purchase/item-insight?${qs}`))
      setLines((prev) => prev.map((l) => {
        if (l.key !== key) return l
        const next = { ...l, insight: ins, insightLoading: false }
        if (autoPrice && !l.don_gia) {
          const s = computeSuggestion(next, itemById.get(itemId), loaiTien)
          if (s?.binding) next.don_gia = String(s.value)
        }
        return next
      }))
    } catch {
      patchLine(key, { insightLoading: false })
    }
  }, [existing, itemById, loaiTien, patchLine])

  // Nạp thông tin cho các dòng đã có khi mở phiếu để sửa.
  const loadedOnce = useRef(false)
  useEffect(() => {
    if (loading || loadedOnce.current) return
    loadedOnce.current = true
    for (const l of lines) if (l.item_id) void loadInsight(l.key, l.item_id, false)
  }, [loading, lines, loadInsight])

  const selectItem = (key: string, item: ItemOpt, isNew = false) => {
    patchLine(key, {
      item_id: item.id, item_code: item.code, item_name: item.name, unit: item.unit,
      category_id: item.category_id, don_gia: "", ly_do_lech_gia: "", la_vat_tu_moi: isNew || item.nguon_tao === "de_nghi_mua",
      insight: null, showInsight: true,
    })
    void loadInsight(key, item.id, true)
  }

  // Cùng vật tư được tách dòng khi khác biên bản (hoặc 1 dòng "Dự trữ kho") — chỉ chặn trùng cùng biên bản.
  const usedIdsFor = (line: DraftLine) =>
    new Set(
      lines
        .filter((o) => o.key !== line.key && o.item_id && (o.maintenance_record_id || null) === (line.maintenance_record_id || null))
        .map((o) => o.item_id as string),
    )

  // ── Vật tư mới ──
  const similar = useMemo(
    () => (newItemFor ? findSimilarNames(newItem.name, items, (i) => i.name) : []),
    [newItemFor, newItem.name, items],
  )
  const newItemCode = newItem.code.trim().toUpperCase()
  const codeClash = newItemCode ? items.find((i) => String(i.code || "").toUpperCase() === newItemCode) || null : null

  const openNewItem = (key: string, name: string, categoryId = "", asService = false) => {
    setNewItemFor(key)
    setNewItem({ code: "", name, unit: "", categoryId, warehouseId: warehouses[0]?.id || "", specification: "", laDichVu: asService })
    setNewItemConfirmed(false)
    setNewItemError(null)
  }

  const saveNewItem = async () => {
    if (!newItemFor) return
    // 2026-11-10: mã bắt buộc nhập tay (không để hệ thống tự sinh) — server cũng chặn.
    if (!newItemCode) {
      setNewItemError(`Chưa nhập mã ${newItem.laDichVu ? "dịch vụ" : "vật tư"}.`)
      return
    }
    if (similar.length && !newItemConfirmed) {
      setNewItemError("Có vật tư tên gần giống — chọn vật tư có sẵn hoặc tick xác nhận không trùng.")
      return
    }
    if (codeClash) {
      setNewItemError(`Mã ${newItemCode} đã thuộc vật tư "${codeClash.name}" — đổi mã khác hoặc bấm "Dùng vật tư này".`)
      return
    }
    setNewItemSaving(true)
    setNewItemError(null)
    try {
      const res = await authFetch("/api/purchase/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...newItem, code: newItemCode }),
      })
      const json = (await res.json()) as { item?: ItemOpt; error?: string; existing?: ItemOpt }
      if (!res.ok || !json.item) {
        setNewItemError(json.error || "Không tạo được vật tư")
        return
      }
      const created: ItemOpt = {
        ...json.item,
        nguon_tao: json.item.nguon_tao || (newItem.laDichVu ? "bao_tri_gia_cong" : "de_nghi_mua"),
        la_dich_vu: json.item.la_dich_vu ?? newItem.laDichVu,
      }
      setItems((prev) => [...prev, created].sort((a, b) => a.code.localeCompare(b.code, "vi")))
      selectItem(newItemFor, created, true)
      setNewItemFor(null)
    } finally {
      setNewItemSaving(false)
    }
  }

  const pickExistingInstead = (item: ItemOpt) => {
    if (!newItemFor) return
    selectItem(newItemFor, item)
    setNewItemFor(null)
  }

  // ── Lưu ──
  const total = lines.reduce((s, l) => s + (Number(l.so_luong) || 0) * (Number(l.don_gia) || 0), 0)
  const today = getFactoryTodayISO()
  const backdateMin = isAdmin ? undefined : addDaysISO(today, -60)
  const lockedYear = existing?.request.nam ?? null
  const ngayMin = lockedYear ? [`${lockedYear}-01-01`, backdateMin].filter(Boolean).sort().pop() : backdateMin
  const ngayMax = lockedYear && `${lockedYear}-12-31` < today ? `${lockedYear}-12-31` : today
  const isBackdated = !!ngayLap && ngayLap < today
  const canHangMin = ngayLap || today
  const muaTaiOptions = [...new Set(lines.map((l) => l.mua_tai.trim()).filter(Boolean))]
  const applySupplyToAll = (src: DraftLine) =>
    setLines((prev) => prev.map((l) => ({ ...l, mua_tai: src.mua_tai, ngay_co_hang: src.ngay_co_hang, ngay_can_hang: src.ngay_can_hang })))

  const handleSave = async (submitAfter: boolean) => {
    setError(null)
    const errs: string[] = []
    if (!boPhan) errs.push("Chưa chọn Bộ phận")
    if (!giamDocId) errs.push("Chưa chọn Giám đốc nhà máy")
    if (!keToanId) errs.push("Chưa chọn Kế toán")
    if (giamDocId && giamDocId === keToanId) errs.push("Giám đốc và Kế toán phải là 2 người khác nhau")
    if ([giamDocId, keToanId].includes(userId)) errs.push("Người đề nghị không được đồng thời là người ký duyệt")
    if (!ngayLap) errs.push("Chưa chọn ngày lập phiếu")
    else {
      if (ngayLap > today) errs.push("Ngày lập phiếu không được sau hôm nay")
      if (backdateMin && ngayLap < backdateMin && ngayLap !== existing?.request.ngay) errs.push("Chỉ được lập phiếu lùi tối đa 60 ngày trước hôm nay")
      if (lockedYear && Number(ngayLap.slice(0, 4)) !== lockedYear) errs.push(`Phiếu đã có số năm ${lockedYear} — ngày lập phải trong năm ${lockedYear}`)
    }
    const payloadLines: PurchaseLineInput[] = []
    const seenKeys = new Set<string>()
    lines.forEach((l, i) => {
      if (!l.item_id) { errs.push(`Dòng ${i + 1}: chưa chọn vật tư`); return }
      const dupKey = `${l.item_id}:${l.maintenance_record_id || ""}`
      if (seenKeys.has(dupKey)) errs.push(`Dòng ${i + 1}: vật tư bị lặp cho cùng biên bản — gộp số lượng vào 1 dòng`)
      seenKeys.add(dupKey)
      const sl = Number(l.so_luong)
      const gia = Number(l.don_gia)
      if (!(sl > 0)) errs.push(`Dòng ${i + 1}: số lượng phải > 0`)
      if (!l.muc_dich.trim()) errs.push(`Dòng ${i + 1}: chưa nhập mục đích sử dụng`)
      if (!l.ngay_can_hang) errs.push(`Dòng ${i + 1}: chưa chọn thời gian cần hàng`)
      else if (l.ngay_can_hang < canHangMin) errs.push(`Dòng ${i + 1}: thời gian cần hàng không được trước ngày lập phiếu`)
      if (!(gia >= 0) || l.don_gia === "") errs.push(`Dòng ${i + 1}: chưa nhập đơn giá`)
      const sAll = computeSuggestion(l, itemById.get(l.item_id), loaiTien)
      const s = sAll?.binding ? sAll : null
      const pct = priceDeviationPct(gia, s?.value)
      if (isPriceDeviationExceeded(pct) && !l.ly_do_lech_gia.trim()) {
        errs.push(`Dòng ${i + 1}: đơn giá lệch ${pct!.toFixed(0)}% — cần nhập lý do`)
      }
      payloadLines.push({
        item_id: l.item_id, item_code: l.item_code, item_name: l.item_name, unit: l.unit,
        so_luong: sl, don_gia: gia, muc_dich: l.muc_dich || null, ghi_chu: l.ghi_chu || null,
        gia_goi_y: s?.value ?? null, nguon_gia_goi_y: s?.source ?? null,
        ly_do_lech_gia: l.ly_do_lech_gia || null, la_vat_tu_moi: l.la_vat_tu_moi,
        image_urls: l.image_urls,
        mua_tai: l.mua_tai.trim() || null,
        ngay_co_hang: l.ngay_co_hang || null,
        ngay_can_hang: l.ngay_can_hang || null,
        maintenance_record_id: l.maintenance_record_id,
        id: l.line_id,
      })
    })
    if (errs.length) { setError(errs.join("\n")); return }

    setSaving(submitAfter ? "submit" : "save")
    try {
      const res = await authFetch("/api/purchase/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: existing?.request.id || null,
          loaiTien, giamDocUserId: giamDocId, keToanUserId: keToanId, ghiChu, boPhan, ngay: ngayLap, lines: payloadLines,
        }),
      })
      const json = await readJson<{ id: string }>(res)
      await onSaved(json.id, submitAfter)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không lưu được phiếu")
    } finally {
      setSaving("")
    }
  }

  if (loading) {
    return <div className="p-10 text-center text-slate-400"><Loader2 className="mx-auto animate-spin mb-2" />Đang tải danh mục vật tư...</div>
  }
  if (loadError) {
    return <div className="p-6 text-center text-red-600 font-semibold">{loadError}</div>
  }

  const inputCls = "w-full px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-500"
  const labelCls = "text-xs font-bold text-slate-600 block mb-1"

  return (
    <div className="space-y-4">
      {/* Người ký */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
        <h3 className="text-sm font-extrabold text-slate-700 mb-3">Người ký duyệt (thứ tự: Người đề nghị → Giám đốc → Kế toán)</h3>
        <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-6 gap-3">
          <div>
            <label className={labelCls}>Ngày lập phiếu *</label>
            <input
              type="date" className={inputCls} value={ngayLap} min={ngayMin} max={ngayMax}
              onChange={(e) => setNgayLap(e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls}>Người đề nghị</label>
            <div className="px-3 py-2 rounded-xl bg-slate-100 text-sm text-slate-700">
              Bạn{approvers?.myChucVu ? ` — ${approvers.myChucVu}` : ""}
            </div>
          </div>
          <div>
            <label className={labelCls}>Bộ phận *</label>
            <select className={`${inputCls} ${!boPhan ? "text-slate-400" : ""}`} value={boPhan} onChange={(e) => setBoPhan(e.target.value)}>
              <option value="">— Chọn bộ phận —</option>
              {BO_PHAN_LIST.map((b) => <option key={b} value={b} className="text-slate-800">{b}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Giám đốc nhà máy *</label>
            <select className={inputCls} value={giamDocId} onChange={(e) => setGiamDocId(e.target.value)}>
              <option value="">— Chọn —</option>
              {approvers?.giamDoc.map((a) => (
                <option key={a.id} value={a.id} disabled={a.id === userId}>{a.full_name} — {a.chuc_vu}</option>
              ))}
            </select>
            {approvers?.giamDocFallback && <p className="text-[11px] text-amber-600 mt-1">Không tìm thấy lãnh đạo thuộc NMCB — đang hiện toàn nhà máy.</p>}
          </div>
          <div>
            <label className={labelCls}>Kế toán *</label>
            <select className={inputCls} value={keToanId} onChange={(e) => setKeToanId(e.target.value)}>
              <option value="">— Chọn —</option>
              {approvers?.keToan.map((a) => (
                <option key={a.id} value={a.id} disabled={a.id === userId}>{a.full_name} — {a.chuc_vu}</option>
              ))}
            </select>
            {approvers?.keToanFallback && <p className="text-[11px] text-amber-600 mt-1">Không tìm thấy nhân viên thuộc NMCB — đang hiện toàn nhà máy.</p>}
          </div>
          <div>
            <label className={labelCls}>Loại tiền</label>
            <select className={inputCls} value={loaiTien} onChange={(e) => setLoaiTien(e.target.value)}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        </div>
      </div>

      {isBackdated && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
          Đang lập phiếu lùi ngày ({ngayLap.split("-").reverse().join("/")}) — phiếu được đánh dấu &quot;Lập bù&quot;; thời gian ký số vẫn ghi nhận theo giờ ký thực tế.
        </div>
      )}

      {/* Dòng vật tư */}
      <div className="space-y-3">
        {lines.map((l, idx) => {
          const item = l.item_id ? itemById.get(l.item_id) : undefined
          const sug = l.item_id ? computeSuggestion(l, item, loaiTien) : null
          const gia = Number(l.don_gia)
          const pct = l.don_gia !== "" && sug?.binding ? priceDeviationPct(gia, sug.value) : null
          const exceeded = isPriceDeviationExceeded(pct)
          const thanhTien = (Number(l.so_luong) || 0) * (gia || 0)
          return (
            <div key={l.key} className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-extrabold text-slate-500">Dòng {idx + 1}</span>
                <div className="flex items-center gap-2">
                  {l.la_vat_tu_moi && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-100 text-violet-700">Vật tư mới</span>}
                  {lines.length > 1 && (
                    <button type="button" onClick={() => setLines((p) => p.filter((x) => x.key !== l.key))} className="p-1.5 rounded-lg text-red-600 hover:bg-red-50" title="Xoá dòng">
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-12 gap-3">
                <div className="col-span-2 md:col-span-5">
                  <label className={labelCls}>Vật tư hàng hóa *</label>
                  <ItemPicker
                    items={items}
                    categories={categories}
                    value={item || null}
                    onSelect={(it) => selectItem(l.key, it)}
                    onCreateNew={(name, cat, asService) => openNewItem(l.key, name, cat, !!asService)}
                    disabledIds={usedIdsFor(l)}
                    serviceDefault={mode === "gia_cong"}
                  />
                </div>
                <div className="md:col-span-1">
                  <label className={labelCls}>ĐVT</label>
                  <div className="px-2 py-2 rounded-xl bg-slate-100 text-sm text-slate-700 truncate">{l.unit || "—"}</div>
                </div>
                <div className="md:col-span-2">
                  <label className={labelCls}>Số lượng *</label>
                  <input type="number" min={0} step="any" className={inputCls} value={l.so_luong} onChange={(e) => patchLine(l.key, { so_luong: e.target.value })} />
                </div>
                <div className="md:col-span-2">
                  <label className={labelCls}>Đơn giá ({loaiTien}) *</label>
                  <input
                    type="number" min={0} step="any"
                    className={`${inputCls} ${exceeded ? "border-red-500 bg-red-50 focus:border-red-500" : ""}`}
                    value={l.don_gia}
                    onChange={(e) => patchLine(l.key, { don_gia: e.target.value })}
                  />
                </div>
                <div className="col-span-2 md:col-span-2">
                  <label className={labelCls}>Thành tiền</label>
                  <div className="px-3 py-2 rounded-xl bg-slate-100 text-sm font-bold text-slate-800 text-right">{formatMoney(thanhTien, loaiTien)}</div>
                </div>
              </div>

              {sug && (
                <div className={`mt-2 text-xs ${exceeded ? "text-red-600 font-semibold" : "text-slate-500"}`}>
                  {exceeded ? (
                    <span className="flex items-start gap-1">
                      <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                      Đơn giá {pct! > 0 ? "cao" : "thấp"} hơn {Math.abs(pct!).toFixed(0)}% so với giá gợi ý {formatMoney(sug.value, loaiTien)} {loaiTien} ({sug.label}) — vượt ngưỡng ±{PRICE_DEVIATION_LIMIT_PCT}%.
                    </span>
                  ) : (
                    <span className="flex items-center gap-1">
                      <Sparkles size={12} className="text-emerald-500" />
                      {sug.binding
                        ? <>Giá gợi ý {formatMoney(sug.value, loaiTien)} {loaiTien} — {sug.label}</>
                        : <>Tham khảo: {formatMoney(sug.value, loaiTien)} {loaiTien} — {sug.label} (vật tư khác nhau, không kiểm tra lệch giá)</>}
                      {l.don_gia === "" && sug.binding && (
                        <button type="button" className="ml-1 text-emerald-700 font-bold underline" onClick={() => patchLine(l.key, { don_gia: String(sug.value) })}>Dùng giá này</button>
                      )}
                    </span>
                  )}
                </div>
              )}
              {l.item_id && !sug && !l.insightLoading && (
                <p className="mt-2 text-xs text-slate-400">Chưa có lịch sử giá cho vật tư này hoặc vật tư cùng nhóm — nhập đơn giá theo báo giá.</p>
              )}
              {exceeded && (
                <div className="mt-2">
                  <label className={`${labelCls} text-red-600`}>Lý do lệch giá *</label>
                  <input className={`${inputCls} border-red-300`} value={l.ly_do_lech_gia} placeholder="VD: giá thị trường tăng, nhà cung cấp mới..." onChange={(e) => patchLine(l.key, { ly_do_lech_gia: e.target.value })} />
                </div>
              )}

              {(() => {
                const urg = purchaseUrgency(l.ngay_can_hang, today)
                const urgTitle = urg ? `${urg.label}${urg.level === "gap" || urg.level === "qua_han" ? " — nên ưu tiên duyệt" : ""}` : undefined
                const lateSupply = !!l.ngay_co_hang && !!l.ngay_can_hang && l.ngay_co_hang > l.ngay_can_hang
                // Dòng dịch vụ gia công: đổi NHÃN 3 ô (cùng cột DB mua_tai / ngay_co_hang / ngay_can_hang).
                const svc = !!l.item_id && isServiceItem(items.find((i) => i.id === l.item_id))
                return (
                  <div className="mt-3 space-y-3">
                    {(() => {
                      // Hiện cả khi dòng chưa chọn vật tư: phải đổi được biên bản / "Dự trữ kho" TRƯỚC, vì ô chọn
                      // vật tư khoá vật tư đã có dòng cùng biên bản.
                      const opts = recordOptionsFor(l)
                      if (!opts.length) return null
                      const short = shortRecords
                        .find((r) => r.recordId === l.maintenance_record_id)
                        ?.items.find((it) => it.itemId === l.item_id)
                      return (
                        <div className="flex flex-col gap-1 md:flex-row md:items-center md:gap-3">
                          <label className={`${labelCls} md:mb-0 md:w-32 shrink-0`}>Cho biên bản</label>
                          <select
                            className={`${inputCls} md:w-80`}
                            value={l.maintenance_record_id || ""}
                            onChange={(e) => patchLine(l.key, { maintenance_record_id: e.target.value || null })}
                          >
                            <option value="">Dự trữ kho (không gắn biên bản)</option>
                            {opts.map((id) => (
                              <option key={id} value={id}>{recordLabels.get(id) || "Biên bản"}</option>
                            ))}
                          </select>
                          {short && (
                            <span className="text-[11px] text-slate-500">
                              Biên bản đang thiếu {short.shortage}{short.pendingRequested > 0 ? `, đang đề nghị ${short.pendingRequested}` : ""} — hàng nhập từ dòng này giữ cho biên bản trước.
                            </span>
                          )}
                        </div>
                      )
                    })()}
                    {/* Dòng 1: Mục đích | Mua tại | Ghi chú — 3 ô bằng nhau */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label className={labelCls}>Mục đích sử dụng *</label>
                        <input className={inputCls} value={l.muc_dich} onChange={(e) => patchLine(l.key, { muc_dich: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>{svc ? "Đơn vị nhận gia công" : "Vật tư mua tại"}</label>
                        <input
                          className={inputCls}
                          list="purchase-mua-tai-options"
                          value={l.mua_tai}
                          placeholder={svc ? "Xưởng / đơn vị gia công dự kiến" : "Cửa hàng / nhà cung cấp dự kiến"}
                          onChange={(e) => patchLine(l.key, { mua_tai: e.target.value })}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Ghi chú</label>
                        <input className={inputCls} value={l.ghi_chu} onChange={(e) => patchLine(l.key, { ghi_chu: e.target.value })} />
                      </div>
                    </div>
                    {/* Dòng 2: Có hàng | Cần hàng (chip mức gấp nằm trong ô) | Ảnh đính kèm */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label className={labelCls}>{svc ? "Ngày dự kiến xong" : "Thời gian có hàng"}</label>
                        <input type="date" className={inputCls} value={l.ngay_co_hang} onChange={(e) => patchLine(l.key, { ngay_co_hang: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>{svc ? "Ngày cần hoàn thành *" : "Thời gian cần hàng *"}</label>
                        <div className="relative" title={urgTitle}>
                          <input
                            type="date" min={canHangMin}
                            className={`${inputCls} ${urg?.shortLabel ? "pr-24" : ""} ${urg && (urg.level === "gap" || urg.level === "qua_han") ? "border-red-400 bg-red-50" : ""}`}
                            value={l.ngay_can_hang}
                            onChange={(e) => patchLine(l.key, { ngay_can_hang: e.target.value })}
                          />
                          {urg?.shortLabel && (
                            <span className={`pointer-events-none absolute right-9 top-1/2 -translate-y-1/2 whitespace-nowrap px-2 py-0.5 rounded-full text-[10px] font-bold ${urg.className}`}>
                              {urg.shortLabel}
                            </span>
                          )}
                        </div>
                      </div>
                      <PurchaseImagePicker
                        variant="inline"
                        factoryId={factoryId}
                        documentType="purchase-requests"
                        label="Ảnh đính kèm"
                        title="Ảnh hiện trạng, báo giá… — chỉ lưu kèm phiếu, không in lên phiếu"
                        images={l.image_urls}
                        onChange={(urls) => patchLine(l.key, { image_urls: urls })}
                        onPreview={setLightbox}
                      />
                    </div>
                    {(lateSupply || (lines.length > 1 && (l.mua_tai || l.ngay_co_hang || l.ngay_can_hang))) && (
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {lateSupply && (
                          <span className="flex items-center gap-1 font-semibold text-amber-700" title="Kiểm tra lại ngày có hàng hoặc ghi rõ trong ghi chú">
                            <AlertTriangle size={12} /> {svc ? "Dự kiến xong sau ngày cần" : "Có hàng sau ngày cần"}
                          </span>
                        )}
                        {lines.length > 1 && (l.mua_tai || l.ngay_co_hang || l.ngay_can_hang) && (
                          <button
                            type="button" onClick={() => applySupplyToAll(l)}
                            title="Chép Mua tại, Thời gian có hàng, Thời gian cần hàng sang mọi dòng"
                            className="ml-auto font-bold text-emerald-700 underline"
                          >
                            Áp dụng cho mọi dòng
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )
              })()}

              {l.item_id && isServiceItem(items.find((i) => i.id === l.item_id)) && (
                <p className="mt-3 px-3 py-2 rounded-lg bg-violet-50 text-xs text-violet-800">
                  Dịch vụ gia công ngoài — không qua kho, không có tồn kho. Sau khi duyệt, người đề nghị bấm “Xác nhận hoàn thành” thay cho nhập kho.
                </p>
              )}
              {l.item_id && !isServiceItem(items.find((i) => i.id === l.item_id)) && (
                <div className="mt-3">
                  {/* Thanh tiêu đề panel THAM KHẢO — cố ý khác hẳn ô nhập liệu để không bị nhầm. */}
                  <button
                    type="button"
                    onClick={() => patchLine(l.key, { showInsight: !l.showInsight })}
                    aria-expanded={l.showInsight}
                    className={`w-full flex items-center gap-2 px-3 py-2 bg-sky-50 hover:bg-sky-100 border-l-4 border-sky-500 text-left text-sm font-bold text-sky-800 ${l.showInsight ? "rounded-t-lg" : "rounded-lg"}`}
                  >
                    <Package size={15} className="shrink-0" />
                    <span className="flex-1">
                      Tồn kho và lịch sử mua &amp; sử dụng
                      <span className="block text-[11px] font-medium text-sky-600">Chỉ để tham khảo — không phải ô nhập</span>
                    </span>
                    {l.showInsight ? <ChevronUp size={16} className="shrink-0" /> : <ChevronDown size={16} className="shrink-0" />}
                  </button>
                  {l.showInsight && <PurchaseInsightPanel insight={l.insight} unit={l.unit} loading={l.insightLoading} />}
                </div>
              )}
            </div>
          )
        })}
        <button type="button" onClick={() => setLines((p) => [...p, emptyLine(p[p.length - 1])])} className="flex items-center gap-1.5 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-sm font-bold rounded-xl">
          <Plus size={15} /> Thêm dòng vật tư
        </button>
        <datalist id="purchase-mua-tai-options">
          {muaTaiOptions.map((v) => <option key={v} value={v} />)}
        </datalist>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
        <div className="md:col-span-2">
          <label className={labelCls}>Ghi chú chung</label>
          <input className={inputCls} value={ghiChu} onChange={(e) => setGhiChu(e.target.value)} />
        </div>
        <div className="text-right">
          <p className="text-xs text-slate-500">Tổng cộng</p>
          <p className="text-2xl font-extrabold text-slate-800">{formatMoney(total, loaiTien)} <span className="text-sm text-slate-500">{loaiTien}</span></p>
        </div>
      </div>

      <ImageLightbox url={lightbox} onClose={() => setLightbox(null)} />

      {error && (
        <div className="whitespace-pre-line rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm font-semibold text-red-700">{error}</div>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        {onCancel && (
          <button type="button" onClick={onCancel} className="px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Huỷ</button>
        )}
        <button type="button" disabled={!!saving} onClick={() => handleSave(false)} className="flex items-center gap-1.5 px-5 py-2.5 border border-emerald-600 text-emerald-700 font-bold rounded-xl hover:bg-emerald-50 disabled:opacity-60">
          {saving === "save" ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Lưu nháp
        </button>
        <button type="button" disabled={!!saving} onClick={() => handleSave(true)} className="flex items-center gap-1.5 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-md disabled:opacity-60">
          {saving === "submit" ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />} Lưu & gửi ký
        </button>
      </div>

      {newItemFor && (
        <ModalShell
          title={newItem.laDichVu ? "Tạo dịch vụ gia công mới" : "Tạo vật tư mới vào danh mục kho"}
          onClose={() => setNewItemFor(null)}
          maxWidth="lg"
          footer={
            <>
              <button onClick={() => setNewItemFor(null)} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">Huỷ</button>
              <button onClick={saveNewItem} disabled={newItemSaving} className="flex items-center gap-1.5 px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl disabled:opacity-60">
                {newItemSaving && <Loader2 size={14} className="animate-spin" />} Tạo & chọn
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <div>
              <label className={labelCls}>Loại</label>
              <div className="grid grid-cols-2 gap-2">
                {([false, true] as const).map((dv) => (
                  <button
                    key={String(dv)}
                    type="button"
                    onClick={() => setNewItem((v) => ({ ...v, laDichVu: dv }))}
                    className={`px-3 py-2 rounded-xl border text-sm font-bold ${newItem.laDichVu === dv ? (dv ? "bg-violet-50 border-violet-400 text-violet-800" : "bg-emerald-50 border-emerald-400 text-emerald-800") : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"}`}
                  >
                    {dv ? "Dịch vụ gia công ngoài" : "Vật tư nhập kho"}
                  </button>
                ))}
              </div>
              {newItem.laDichVu && (
                <p className="mt-1 text-xs text-violet-700">Không qua kho, không có tồn kho. Sau khi phiếu duyệt, người đề nghị bấm “Xác nhận hoàn thành” thay cho nhập kho.</p>
              )}
            </div>
            <div>
              <label className={labelCls}>Tên {newItem.laDichVu ? "dịch vụ" : "vật tư"} *</label>
              <input className={inputCls} value={newItem.name} autoFocus onChange={(e) => { setNewItem((v) => ({ ...v, name: e.target.value })); setNewItemConfirmed(false) }} />
            </div>
            {similar.length > 0 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2">
                <p className="text-xs font-bold text-amber-800 flex items-center gap-1"><AlertTriangle size={13} /> Có thể trùng với vật tư đã có:</p>
                {similar.map(({ item, score }) => (
                  <div key={item.id} className="flex items-center gap-2 text-sm">
                    <span className="font-mono text-xs text-slate-500">{item.code}</span>
                    <span className="flex-1 font-semibold text-slate-800">{item.name}</span>
                    <span className="text-xs text-amber-700">{Math.round(score * 100)}%</span>
                    <button type="button" onClick={() => pickExistingInstead(item)} className="px-2 py-1 text-xs font-bold bg-white border border-amber-300 rounded-lg hover:bg-amber-100">Dùng vật tư này</button>
                  </div>
                ))}
                <label className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                  <input type="checkbox" checked={newItemConfirmed} onChange={(e) => setNewItemConfirmed(e.target.checked)} />
                  Tôi xác nhận đây là vật tư KHÁC, không trùng
                </label>
              </div>
            )}
            <div>
              <label className={labelCls}>Mã {newItem.laDichVu ? "dịch vụ" : "vật tư"} *</label>
              <input
                className={`${inputCls} font-mono uppercase`}
                value={newItem.code}
                placeholder={newItem.laDichVu ? "VD: GC-TIEN-001" : "VD: PTCB-019"}
                onChange={(e) => setNewItem((v) => ({ ...v, code: e.target.value.toUpperCase().replace(/\s+/g, "") }))}
              />
              {codeClash && (
                <div className="mt-1.5 flex items-center gap-2 text-xs">
                  <span className="flex-1 font-semibold text-red-600">Mã đã có: {codeClash.name}</span>
                  <button type="button" onClick={() => pickExistingInstead(codeClash)} className="px-2 py-1 font-bold bg-white border border-red-300 rounded-lg hover:bg-red-50">Dùng vật tư này</button>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls}>Đơn vị tính *</label>
                <input className={inputCls} value={newItem.unit} onChange={(e) => setNewItem((v) => ({ ...v, unit: e.target.value }))} />
              </div>
              <div>
                <label className={labelCls}>Phân loại *</label>
                <select className={inputCls} value={newItem.categoryId} onChange={(e) => setNewItem((v) => ({ ...v, categoryId: e.target.value }))}>
                  <option value="">— Chọn —</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              {!newItem.laDichVu && (
                <div>
                  <label className={labelCls}>Kho nhập dự kiến *</label>
                  <select className={inputCls} value={newItem.warehouseId} onChange={(e) => setNewItem((v) => ({ ...v, warehouseId: e.target.value }))}>
                    <option value="">— Chọn —</option>
                    {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label className={labelCls}>Quy cách</label>
                <input className={inputCls} value={newItem.specification} onChange={(e) => setNewItem((v) => ({ ...v, specification: e.target.value }))} />
              </div>
            </div>
            <p className="text-xs text-slate-500">Mã do người lập nhập theo quy ước mã của kho (in hoa, không dấu cách), không trùng mã đã có. Vật tư được gắn nhãn &quot;Vật tư mới&quot; để Kế toán rà khi ký.</p>
            {newItemError && <p className="text-sm font-semibold text-red-600">{newItemError}</p>}
          </div>
        </ModalShell>
      )}
    </div>
  )
}
