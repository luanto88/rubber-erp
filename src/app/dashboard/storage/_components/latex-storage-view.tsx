"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Clock, Droplets, Factory, FlaskConical, Lock, Plus, RefreshCw, Search, Truck } from "lucide-react"
import { PageHeaderBanner } from "@/app/dashboard/_components/page-header-banner"
import { FilterBar } from "@/app/dashboard/_components/filter-bar"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { ModalShell } from "@/app/dashboard/_components/modal-shell"
import { StatCard, StatGrid } from "@/app/dashboard/_components/doc-ui/stat-card"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"
import { RowAction } from "@/app/dashboard/_components/doc-ui/row-action"
import { IconActionGroup } from "@/app/dashboard/_components/doc-ui/icon-action"
import { ExpandableRow, ExpandAllToggle, ExpandHeaderCell } from "@/app/dashboard/_components/doc-ui/expandable-row"
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs"
import { getFreshAuthSession, hasPermission, type SessionUser } from "@/lib/auth"
import { supabase } from "@/lib/supabase"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { loadGradeConfig } from "@/lib/product-grade-client"
import { resolveFactoryPrefix } from "@/lib/product-grade"
import { getLoaiCSRByDayChuyen } from "@/lib/product-lot-config"
import {
  LINE_MU_NUOC,
  STORAGE_STATUS_CLOSED,
  STORAGE_STATUS_IN_PRODUCTION,
  STORAGE_STATUS_PRODUCED,
  STORAGE_STATUS_RECEIVING,
} from "@/lib/storage-status"
import {
  closeLatexTank,
  deleteLatexTank,
  LATEX_TANK_POSITIONS,
  loadLatexTankRows,
  nguonGocLabel,
  promoteReadyLatexTanks,
  reopenLatexTank,
  type LatexTankRow,
} from "@/lib/latex/tanks-client"
import { productionStartAt } from "@/lib/latex/schedule"
import { LatexTankForm, fmtTime } from "./latex-tank-form"
import { LatexLp152Stats } from "./latex-lp152-stats"
import { syncLatexToProduction } from "../latex-actions"

const fmtDate = (iso: string | null | undefined) => {
  const v = String(iso || "").slice(0, 10)
  if (!v) return "—"
  const [y, m, d] = v.split("-")
  return `${d}/${m}/${y}`
}
const fmtTon = (kg: number | null | undefined) => (Number(kg) > 0 ? (Number(kg) / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 3 }) : "—")
const fieldCls = "h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-mod-600"
const STATUS_OPTIONS = [STORAGE_STATUS_RECEIVING, STORAGE_STATUS_CLOSED, STORAGE_STATUS_IN_PRODUCTION, STORAGE_STATUS_PRODUCED]

type Props = {
  factoryId: string
  currentUser: SessionUser | null
  /** Số chuyến Mủ nước chưa vào hồ (tái dùng unassignedSummary của trang) */
  unassignedTotal: number
}

export function LatexStorageView({ factoryId, currentUser, unassignedTotal }: Props) {
  const isAdmin = currentUser?.role === "admin"
  const canCreate = hasPermission(currentUser, "storage.create")
  const canEdit = canCreate || hasPermission(currentUser, "storage.edit")
  const canDelete = hasPermission(currentUser, "storage.delete")
  const canLp152 = isAdmin || hasPermission(currentUser, "latex.lp152")
  const [tab, setTab] = useState<"ho" | "lp152">("ho")

  const [rows, setRows] = useState<LatexTankRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [csrOptions, setCsrOptions] = useState<string[]>([])
  const [search, setSearch] = useState("")
  const [filterStatus, setFilterStatus] = useState("")
  const [filterCsr, setFilterCsr] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [form, setForm] = useState<{ row: LatexTankRow | null } | null>(null)
  const [confirm, setConfirm] = useState<{ kind: "close" | "reopen" | "delete"; row: LatexTankRow } | null>(null)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ ok: boolean; text: string; warn?: boolean } | null>(null)
  const [syncingId, setSyncingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      await promoteReadyLatexTanks(factoryId)
      setRows(await loadLatexTankRows(factoryId))
    } catch (e) {
      setLoadError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [factoryId])
  useEffect(() => { void load() }, [load])

  useEffect(() => {
    let alive = true
    void (async () => {
      const [grade, { data: f }] = await Promise.all([
        loadGradeConfig(factoryId),
        supabase.from("factories").select("prefix,name").eq("id", factoryId).maybeSingle(),
      ])
      if (!alive) return
      const prefix = resolveFactoryPrefix((f as { prefix?: string } | null)?.prefix, (f as { name?: string } | null)?.name)
      setCsrOptions(getLoaiCSRByDayChuyen(LINE_MU_NUOC, prefix, grade))
    })().catch(() => {})
    return () => { alive = false }
  }, [factoryId])

  // ?ho=<ngan_id> (từ trang chi tiết) ⇒ mở form sửa hồ 1 lần sau khi tải xong
  const [deepLinkDone, setDeepLinkDone] = useState(false)
  useEffect(() => {
    if (deepLinkDone || loading) return
    setDeepLinkDone(true)
    const id = new URLSearchParams(window.location.search).get("ho")
    const row = id ? rows.find((r) => r.ngan.id === id && r.tank) : null
    if (row && canEdit) setForm({ row })
  }, [deepLinkDone, loading, rows, canEdit])

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), toast.warn || !toast.ok ? 9000 : 4000)
    return () => window.clearTimeout(t)
  }, [toast])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter(({ ngan, tank }) => {
      const ngay = tank?.ngay_danh_dong || ngan.ngay_bd || ""
      if (filterStatus && ngan.trang_thai !== filterStatus) return false
      if (filterCsr && tank?.csr_du_kien !== filterCsr) return false
      if (from && ngay < from) return false
      if (to && ngay > to) return false
      if (q) {
        const hay = [ngan.ma_ngan, ngan.ten_ngan, tank?.csr_du_kien, nguonGocLabel(tank?.nguon_goc)].join(" ").toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [rows, search, filterStatus, filterCsr, from, to])

  const stats = useMemo(() => {
    const tanks = rows.filter((r) => r.tank)
    const by = (s: string) => tanks.filter((r) => r.ngan.trang_thai === s)
    const inProd = by(STORAGE_STATUS_IN_PRODUCTION)
    return {
      receiving: by(STORAGE_STATUS_RECEIVING).length,
      closed: by(STORAGE_STATUS_CLOSED).length,
      inProd: inProd.length,
      inProdTon: inProd.reduce((s, r) => s + Number(r.ngan.tong_kho || 0), 0),
    }
  }, [rows])

  const suggestedPosition = useMemo(() => {
    const today = getFactoryTodayISO()
    const used = new Set(rows.filter((r) => r.tank?.ngay_danh_dong === today).map((r) => r.tank!.vi_tri.toUpperCase()))
    return LATEX_TANK_POSITIONS.find((p) => !used.has(p)) || ""
  }, [rows])

  const runConfirm = async () => {
    if (!confirm?.row.tank) return
    setBusy(true)
    try {
      const id = confirm.row.tank.id
      if (confirm.kind === "close") await closeLatexTank(id)
      else if (confirm.kind === "reopen") await reopenLatexTank(id)
      else {
        await deleteLatexTank(id)
        const refs = confirm.row.trucks.map((t) => t.trip_ref)
        if (refs.length) {
          const session = await getFreshAuthSession()
          const res = await syncLatexToProduction(session?.access_token ?? null, factoryId, refs).catch((e: Error) => ({ errors: [e.message] }))
          if (res.errors.length) {
            setToast({ ok: true, warn: true, text: `Đã xoá hồ — Sản lượng chưa cập nhật hết: ${res.errors.slice(0, 2).join("; ")}` })
            setConfirm(null)
            void load()
            return
          }
        }
      }
      setToast({ ok: true, text: confirm.kind === "close" ? "Đã đóng hồ." : confirm.kind === "reopen" ? "Đã mở lại hồ." : "Đã xoá hồ." })
      setConfirm(null)
      void load()
    } catch (e) {
      setToast({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  const resync = async (row: LatexTankRow) => {
    if (!row.tank || row.trucks.length === 0) return
    setSyncingId(row.tank.id)
    try {
      const session = await getFreshAuthSession()
      const res = await syncLatexToProduction(session?.access_token ?? null, factoryId, row.trucks.map((t) => t.trip_ref))
      setToast(res.errors.length
        ? { ok: true, warn: true, text: `Sản lượng chưa cập nhật hết: ${res.errors.slice(0, 2).join("; ")}` }
        : { ok: true, text: `Đã đồng bộ Sản lượng ${res.trips} chuyến của ${row.tank.ma_ho}.` })
    } catch (e) {
      setToast({ ok: false, text: (e as Error).message })
    } finally {
      setSyncingId(null)
    }
  }

  const activeFilters = [search, filterStatus, filterCsr, from, to].filter(Boolean).length
  const COLS = 8

  return (
    <>
      {toast && (
        <div className={`fixed left-1/2 top-4 z-50 max-w-xl -translate-x-1/2 rounded-2xl px-5 py-3 text-sm font-bold text-white shadow-2xl ${toast.warn ? "bg-amber-600" : toast.ok ? "bg-emerald-600" : "bg-red-600"}`}>{toast.text}</div>
      )}

      <PageHeaderBanner
        title="Hồ hỗn hợp"
        subtitle="Tiếp nhận mủ nước, rót mương và lịch cán"
        theme="amber"
        icon={Droplets}
        action={canCreate ? (
          <button onClick={() => setForm({ row: null })} className="flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-bold text-amber-800 shadow-sm hover:bg-white/90">
            <Plus size={16} /> Tạo hồ
          </button>
        ) : undefined}
      />

      {canLp152 && (
        <SegmentedTabs className="mb-4" value={tab} onChange={setTab}
          items={[{ key: "ho", label: "Hồ", icon: Droplets }, { key: "lp152", label: "LP152", icon: FlaskConical }]} />
      )}

      {tab === "lp152" && canLp152 ? <LatexLp152Stats factoryId={factoryId} isAdmin={isAdmin} /> : <>
      <StatGrid cols={4} className="mb-5">
        <StatCard icon={Truck} label="Xe chưa vào hồ" value={unassignedTotal} valueTone={unassignedTotal > 0 ? "warn" : "default"} />
        <StatCard icon={Droplets} label="Hồ đang nhận" value={stats.receiving} onClick={() => setFilterStatus(filterStatus === STORAGE_STATUS_RECEIVING ? "" : STORAGE_STATUS_RECEIVING)} active={filterStatus === STORAGE_STATUS_RECEIVING} />
        <StatCard icon={Lock} label="Hồ đã đóng" value={stats.closed} onClick={() => setFilterStatus(filterStatus === STORAGE_STATUS_CLOSED ? "" : STORAGE_STATUS_CLOSED)} active={filterStatus === STORAGE_STATUS_CLOSED} />
        <StatCard icon={Factory} label="Hồ đang sản xuất" value={stats.inProd} sub={stats.inProdTon > 0 ? `${fmtTon(stats.inProdTon)} tấn quy khô` : undefined} onClick={() => setFilterStatus(filterStatus === STORAGE_STATUS_IN_PRODUCTION ? "" : STORAGE_STATUS_IN_PRODUCTION)} active={filterStatus === STORAGE_STATUS_IN_PRODUCTION} />
      </StatGrid>

      <FilterBar className="mb-5" layout="grid" activeCount={activeFilters}>
        <div className="flex h-10 w-full min-w-0 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 focus-within:border-mod-600">
          <Search size={15} className="shrink-0 text-slate-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm hồ, chủng loại, nguồn gốc..." className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
        </div>
        <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className={fieldCls}>
          <option value="">Mọi trạng thái</option>
          {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select value={filterCsr} onChange={(e) => setFilterCsr(e.target.value)} className={fieldCls}>
          <option value="">Mọi chủng loại</option>
          {csrOptions.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={fieldCls} aria-label="Từ ngày" />
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={fieldCls} aria-label="Đến ngày" />
        <button onClick={() => { setSearch(""); setFilterStatus(""); setFilterCsr(""); setFrom(""); setTo("") }} disabled={activeFilters === 0}
          className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm font-bold text-slate-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-40">
          Xóa lọc
        </button>
      </FilterBar>

      <div className="mb-2 flex justify-end">
        <ExpandAllToggle
          allExpanded={filtered.length > 0 && filtered.every((r) => expanded.has(r.ngan.id))}
          onExpandAll={() => setExpanded(new Set(filtered.filter((r) => r.tank).map((r) => r.ngan.id)))}
          onCollapseAll={() => setExpanded(new Set())}
          disabled={filtered.length === 0}
        />
      </div>

      <ResponsiveTableWrapper>
        {loading ? <ListState kind="loading" />
          : loadError ? <ListState kind="error" message={loadError} onRetry={() => void load()} />
          : filtered.length === 0 ? <ListState kind="empty" message="Chưa có hồ nào" />
          : (
            <table className="enterprise-table dense min-w-[960px]">
              <thead>
                <tr>
                  <th>Hồ</th><th>Trạng thái</th><th>Chủng loại · Nguồn gốc</th>
                  <th className="text-right">Tươi (kg)</th><th className="text-right">Quy khô (tấn)</th>
                  <th>Mương · Cán M1</th><th className="text-right">Thao tác</th><ExpandHeaderCell />
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => {
                  const { ngan, tank } = row
                  const status = ngan.trang_thai
                  const editable = tank && (isAdmin || status === STORAGE_STATUS_RECEIVING) && canEdit
                  const start = productionStartAt(tank?.gio_can_du_kien_1 ?? null)
                  return (
                    <ExpandableRow
                      key={ngan.id}
                      colSpan={COLS}
                      canExpand={!!tank && row.troughs.length > 0}
                      expanded={expanded.has(ngan.id)}
                      onToggle={() => setExpanded((prev) => { const n = new Set(prev); if (n.has(ngan.id)) n.delete(ngan.id); else n.add(ngan.id); return n })}
                      endCell={
                        <IconActionGroup>
                          {tank && status === STORAGE_STATUS_RECEIVING && canEdit && (
                            <button onClick={(e) => { e.stopPropagation(); setConfirm({ kind: "close", row }) }} className="rounded-lg px-2 py-1 text-xs font-bold text-brand-700 hover:bg-brand-50">Đóng hồ</button>
                          )}
                          <RowAction kind="view" href={`/dashboard/storage/${ngan.id}`} />
                          {editable && <RowAction kind="edit" label="Sửa hồ" onClick={() => setForm({ row })} />}
                          {tank && canEdit && row.trucks.length > 0 && (
                            <button onClick={(e) => { e.stopPropagation(); void resync(row) }} disabled={syncingId === tank.id} title="Đồng bộ lại Sản lượng từ hồ"
                              className="rounded-lg p-1.5 text-teal-700 hover:bg-teal-50 disabled:opacity-50"><RefreshCw size={15} className={syncingId === tank.id ? "animate-spin" : ""} /></button>
                          )}
                          {tank && isAdmin && (status === STORAGE_STATUS_CLOSED || status === STORAGE_STATUS_PRODUCED) && (
                            <button onClick={(e) => { e.stopPropagation(); setConfirm({ kind: "reopen", row }) }} className="rounded-lg px-2 py-1 text-xs font-bold text-amber-700 hover:bg-amber-50">Mở lại</button>
                          )}
                          {tank && canDelete && (isAdmin || status === STORAGE_STATUS_RECEIVING) && <RowAction kind="delete" label="Xoá hồ" onClick={() => setConfirm({ kind: "delete", row })} />}
                        </IconActionGroup>
                      }
                      detail={
                        <table className="enterprise-table dense">
                          <thead><tr><th>Mương</th><th>Số mương</th><th>Giờ đánh đông</th><th className="text-right">KL ước tính (kg)</th><th>Cán dự kiến</th><th>Cán thực tế</th><th>pH đđ</th></tr></thead>
                          <tbody>
                            {row.troughs.map((t) => (
                              <tr key={t.so_muong}>
                                <td className="font-semibold">{t.so_muong}</td>
                                <td>{t.ma_muong || ""}</td>
                                <td className="font-code">{t.la_bot ? "" : fmtTime(t.gio_danh_dong, true)}</td>
                                <td className="text-right font-code">{t.kl_uoc_tinh_kg != null ? Number(t.kl_uoc_tinh_kg).toLocaleString("vi-VN") : ""}</td>
                                <td className="font-code">{t.la_bot ? "" : fmtTime(t.gio_can_du_kien, true)}</td>
                                <td className="font-code">{t.gio_can_thuc_te ? fmtTime(t.gio_can_thuc_te, true) : ""}</td>
                                <td>{t.ph_danh_dong ?? ""}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      }
                    >
                      <td>
                        <Link href={`/dashboard/storage/${ngan.id}`} onClick={(e) => e.stopPropagation()} className="font-bold text-slate-800 hover:text-brand-700">{tank?.ma_ho || ngan.ten_ngan}</Link>
                        <span className="block text-xs text-slate-500">{fmtDate(tank?.ngay_danh_dong || ngan.ngay_bd)}{!tank && " · Ngăn cũ"}</span>
                      </td>
                      <td>
                        <StatusBadge domain="storage" status={status} size="sm" />
                        {tank && status === STORAGE_STATUS_CLOSED && start && <span className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500"><Clock size={11} />SX lúc {fmtTime(start, true)}</span>}
                      </td>
                      <td>{tank?.csr_du_kien || "—"}<span className="block text-xs text-slate-500">{tank ? nguonGocLabel(tank.nguon_goc) : ""}</span></td>
                      <td className="text-right font-code">{Number(ngan.tong_tuoi || 0).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}</td>
                      <td className="text-right font-code">{fmtTon(ngan.tong_kho)}</td>
                      <td>{tank ? <>{tank.so_muong || "—"} mương<span className="block text-xs text-slate-500">{tank.gio_can_du_kien_1 ? `Cán ${fmtTime(tank.gio_can_du_kien_1, true)}` : ""}</span></> : "—"}</td>
                    </ExpandableRow>
                  )
                })}
              </tbody>
            </table>
          )}
      </ResponsiveTableWrapper>
      </>}

      {form && (
        <LatexTankForm
          factoryId={factoryId}
          csrOptions={csrOptions}
          initial={form.row}
          suggestedPosition={suggestedPosition}
          canLp152={canLp152}
          onClose={() => setForm(null)}
          onSaved={(_id, warning) => {
            setForm(null)
            setToast(warning ? { ok: true, warn: true, text: `Đã lưu hồ — ${warning}` } : { ok: true, text: "Đã lưu hồ, Sản lượng đã cập nhật." })
            void load()
          }}
        />
      )}

      {confirm && (
        <ModalShell
          title={confirm.kind === "close" ? `Đóng ${confirm.row.tank?.ma_ho}` : confirm.kind === "reopen" ? `Mở lại ${confirm.row.tank?.ma_ho}` : `Xoá ${confirm.row.tank?.ma_ho}`}
          onClose={() => { if (!busy) setConfirm(null) }}
          maxWidth="sm"
          footer={
            <>
              <button onClick={() => setConfirm(null)} disabled={busy} className="rounded-xl px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100">Thôi</button>
              <button onClick={() => void runConfirm()} disabled={busy}
                className={`rounded-xl px-5 py-2.5 text-sm font-bold text-white shadow-md disabled:opacity-60 ${confirm.kind === "delete" ? "bg-red-600 hover:bg-red-700" : "bg-brand-600 hover:bg-brand-700"}`}>
                {busy ? "Đang xử lý..." : confirm.kind === "close" ? "Đóng hồ" : confirm.kind === "reopen" ? "Mở lại" : "Xoá"}
              </button>
            </>
          }
        >
          <p className="text-sm text-slate-700">
            {confirm.kind === "close"
              ? `Hồ sẽ tự chuyển Đang sản xuất lúc ${fmtTime(productionStartAt(confirm.row.tank?.gio_can_du_kien_1 ?? null), true)}.`
              : confirm.kind === "reopen" ? "Hồ quay lại trạng thái trước đó để sửa." : "Xoá hồ cùng xe và mương."}
          </p>
        </ModalShell>
      )}
    </>
  )
}
