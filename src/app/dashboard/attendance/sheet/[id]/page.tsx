"use client"

// Chi tiết phiếu điểm danh ngày (rule 31, C2 làm lại GĐ2): mỗi phiếu CA 1 khối, dòng = người (nhiều việc, người thay).
// Văn phòng (attendance.approve / admin — mark_all KHÔNG duyệt, 20261225) duyệt hoặc trả về TỪNG CA đã gửi. Đã duyệt ⇒ khoá (ngày công nguồn
// trực ca không sửa được, chỉ admin). Bản PDF F01/F02 để GĐ3.

import { useCallback, useEffect, useMemo, useState } from "react"
import { useParams } from "next/navigation"
import { CalendarOff, CheckCircle2, ClipboardCheck, Download, FileText, RotateCcw, Trash2, Undo2 } from "lucide-react"
import { DocViewer } from "@/app/dashboard/_components/doc-ui/doc-viewer"
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs"
import { downloadF01, resolveF01Pdf, type F01Result } from "@/lib/attendance/f01-client"
import { supabase } from "@/lib/supabase"
import { getActiveFactoryId, hasPermission, type SessionUser } from "@/lib/auth"
import { getErrorMessage } from "@/lib/error-message"
import { friendlyLockError } from "@/lib/attendance/timesheet"
import {
  LINE_SELECT,
  caPhanCongLabel,
  POSITION_KEYS,
  SECTION_SELECT,
  UNIT_SELECT,
  workHoursLabel,
  hasStoredPositions,
  jobIdsOf,
  positionLabelKey,
  sectionLabel,
  type AttendanceSection,
  type AttendanceUnit,
  type DbLine,
} from "@/lib/attendance/shift"
import { at } from "@/lib/attendance/i18n"
import { isEmptyOpenSection } from "@/lib/attendance/section-people"
import { moduleThemeClass } from "@/app/dashboard/_components/doc-ui/module-theme"
import { DetailPageHeader, HeaderButton } from "@/app/dashboard/_components/doc-ui/detail-page-header"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { ReasonConfirmDialog } from "@/app/dashboard/_components/reason-confirm-dialog"

type Sheet = { id: string; ngay: string; day_chuyen: string; ma_phieu: string; trang_thai: string }
type Named = { id: string; ten: string }
type Vehicle = { id: string; code: string | null; name: string | null }

const fmtTime = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }).format(new Date(iso)) : "—"

function readCachedUser(): SessionUser | null {
  try {
    return JSON.parse(localStorage.getItem("erp_user") || "null") as SessionUser | null
  } catch {
    return null
  }
}

export default function AttendanceSheetDetailPage() {
  const params = useParams<{ id: string }>()
  const sheetId = params?.id
  const [user, setUser] = useState<SessionUser | null>(null)
  const [factoryId, setFactoryId] = useState<string | null>(null)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [sections, setSections] = useState<AttendanceSection[]>([])
  const [lines, setLines] = useState<DbLine[]>([])
  const [staffNames, setStaffNames] = useState<Map<string, string>>(new Map())
  /** A4b — tên theo tài khoản (cột "Người giao"). */
  const [profileNames, setProfileNames] = useState<Map<string, string>>(new Map())
  const [jobNames, setJobNames] = useState<Map<string, string>>(new Map())
  const [vehicles, setVehicles] = useState<Map<string, string>>(new Map())
  const [units, setUnits] = useState<Map<string, AttendanceUnit>>(new Map())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [returnTarget, setReturnTarget] = useState<AttendanceSection | null>(null)
  const [approveTargets, setApproveTargets] = useState<AttendanceSection[] | null>(null)
  const [reopenTarget, setReopenTarget] = useState<AttendanceSection | null>(null)
  /** 20261235 — admin mở lại Ca/Tổ đã báo nghỉ. */
  const [reopenOffTarget, setReopenOffTarget] = useState<AttendanceSection | null>(null)
  const [recallTarget, setRecallTarget] = useState<AttendanceSection | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [viewTab, setViewTab] = useState<"content" | "pdf">("content")
  const [f01Result, setF01Result] = useState<F01Result | null>(null)
  const [tpLockedCas, setTpLockedCas] = useState<Set<string> | null>(null)
  /** C6: tháng của phiếu đã chốt công ⇒ ẩn Duyệt / Trả về / Thu hồi / Mở lại / Xoá (DB cũng chặn, migration 20261226). */
  const [monthLocked, setMonthLocked] = useState(false)

  const isAdmin = user?.role === "admin"
  const canReviewPerm = !!user && (user.role === "admin" || hasPermission(user, "attendance.approve"))
  const canReview = canReviewPerm && !monthLocked

  useEffect(() => {
    const u = readCachedUser()
    if (!hasPermission(u, "attendance.view")) {
      window.location.replace("/dashboard")
      return
    }
    setUser(u)
    void getActiveFactoryId().then(setFactoryId)
  }, [])

  const load = useCallback(async () => {
    if (!factoryId || !sheetId) return
    setLoading(true)
    setError(null)
    try {
      const { data: sh, error: e1 } = await supabase
        .from("attendance_daily_sheets")
        .select("id, ngay, day_chuyen, ma_phieu, trang_thai")
        .eq("id", sheetId)
        .eq("factory_id", factoryId)
        .maybeSingle()
      if (e1) throw e1
      if (!sh) {
        setSheet(null)
        return
      }
      void supabase
        .rpc("attendance_month_locked", { p_factory_id: factoryId, p_ngay: sh.ngay as string })
        .then(({ data, error: mlErr }) => setMonthLocked(!mlErr && data === true))
      // Ca đã "Phê duyệt" (khoá) ở Thành phẩm — phiếu ca sản xuất chỉ duyệt được sau đó (migration 20261213).
      void supabase
        .from("product_shift_locks")
        .select("ca")
        .eq("factory_id", factoryId)
        .eq("ngay_sx", sh.ngay as string)
        .eq("is_active", true)
        .then(({ data, error: lockErr }) => {
          if (!lockErr) setTpLockedCas(new Set(((data || []) as { ca: string }[]).map((r) => r.ca)))
        })
      const [secRes, lnRes, staffRes, jobRes, vehRes, unitRes, profRes] = await Promise.all([
        supabase.from("attendance_sheet_sections").select(SECTION_SELECT).eq("sheet_id", sheetId),
        supabase.from("attendance_sheet_lines").select(LINE_SELECT).eq("sheet_id", sheetId).order("stt"),
        supabase.from("maintenance_staff").select("id, ten, profile_id").eq("factory_id", factoryId),
        supabase.from("attendance_job_types").select("id, ten").eq("factory_id", factoryId),
        supabase.from("dispatch_vehicles").select("id, code, name").eq("factory_id", factoryId),
        supabase.from("attendance_units").select(UNIT_SELECT).eq("factory_id", factoryId),
        supabase.from("profiles").select("id, full_name, username").eq("factory_id", factoryId),
      ])
      for (const r of [secRes, lnRes, staffRes, jobRes, vehRes, unitRes]) if (r.error) throw r.error
      setSheet(sh as Sheet)
      const unitMap = new Map(((unitRes.data || []) as AttendanceUnit[]).map((u) => [u.code, u]))
      setUnits(unitMap)
      const order = (s: AttendanceSection) => unitMap.get(s.ca || "")?.sort_order ?? 9999
      // Phiếu ca trống (đang lập / trả về, chưa có dòng) không hiện — Ca/Tổ chỉ mở xem (migration 20261235).
      // Ca/Tổ đã "Báo nghỉ" vẫn hiện (khối riêng).
      const withLines = new Set(((lnRes.data || []) as DbLine[]).map((l) => l.section_id))
      setSections(((secRes.data || []) as AttendanceSection[]).filter((s) => !isEmptyOpenSection(s, withLines)).sort((a, b) => order(a) - order(b) || (a.ca || "").localeCompare(b.ca || "")))
      setLines((lnRes.data || []) as DbLine[])
      setStaffNames(new Map(((staffRes.data || []) as Named[]).map((r) => [r.id, r.ten])))
      const pMap = new Map<string, string>()
      if (!profRes.error && profRes.data) {
        for (const p of profRes.data as { id: string; full_name: string | null; username: string | null }[]) {
          const t = (p.full_name || p.username || "").trim()
          if (t) pMap.set(p.id, t)
        }
      }
      for (const r of (staffRes.data || []) as (Named & { profile_id: string | null })[]) {
        if (r.profile_id) pMap.set(r.profile_id, r.ten)
      }
      setProfileNames(pMap)
      setJobNames(new Map(((jobRes.data || []) as Named[]).map((r) => [r.id, r.ten])))
      setVehicles(new Map(((vehRes.data || []) as Vehicle[]).map((v) => [v.id, `${v.code || ""}${v.name ? ` · ${v.name}` : ""}`])))
    } catch (err) {
      setError(getErrorMessage(err, "Không tải được phiếu."))
    } finally {
      setLoading(false)
    }
  }, [factoryId, sheetId])

  useEffect(() => {
    void load()
  }, [load])

  const linesBySection = useMemo(() => {
    const m = new Map<string, DbLine[]>()
    for (const l of lines) m.set(l.section_id, [...(m.get(l.section_id) || []), l])
    return m
  }, [lines])
  /** Phần chờ văn phòng: đã gửi, hoặc đã báo nghỉ chưa duyệt xác nhận (20261235). */
  const pendingSections = sections.filter((s) => s.trang_thai === "da_gui" || (s.trang_thai === "nghi" && !s.duyet_luc))
  // Dựng lại phiếu khi trạng thái / thời điểm duyệt / số dòng đổi (duyệt, mở lại, trực ca sửa).
  const f01SourceKey = `${sheetId}|${sections.map((s) => `${s.id}:${s.trang_thai}:${s.duyet_luc || ""}:${s.ket_thuc_luc || ""}`).join(",")}|${lines.length}`
  const name = (id: string | null) => (id ? staffNames.get(id) || "—" : "—")

  const review = async (targets: AttendanceSection[], action: "duyet" | "tra_ve", lyDo: string) => {
    setBusy(true)
    setError(null)
    try {
      const { data, error: e } = await supabase.rpc("attendance_review_sections", {
        p_section_ids: targets.map((t) => t.id),
        p_hanh_dong: action,
        p_ly_do: lyDo || null,
      })
      if (e) throw e
      const r = (data || {}) as { sections?: number; records?: number; skipped_manual?: number }
      setNotice(
        action === "duyet"
          ? `Đã duyệt ${r.sections ?? 0} phiếu ca, ghi ${r.records ?? 0} ngày công.${r.skipped_manual ? ` ${r.skipped_manual} ngày giữ nguyên vì đã chấm tay trước đó.` : ""}`
          : `Đã trả về ${r.sections ?? 0} phiếu ca cho trực ca.`,
      )
      setReturnTarget(null)
      setApproveTargets(null)
      void load()
    } catch (err) {
      setError(getErrorMessage(err, "Không thực hiện được."))
      setReturnTarget(null)
      setApproveTargets(null)
    } finally {
      setBusy(false)
    }
  }

  // A4 — admin thu hồi phiếu TỔ đã gửi (mở khoá mọi dòng đã gửi, phiếu về "Trả về" cho tổ trưởng sửa).
  const recall = async (target: AttendanceSection, lyDo: string) => {
    setBusy(true)
    setError(null)
    try {
      const { error: e } = await supabase.rpc("attendance_recall_section", { p_section_id: target.id, p_ly_do: lyDo })
      if (e) throw e
      setNotice(`Đã thu hồi ${sectionLabel(target.loai, target.ca, sheet?.day_chuyen || "", units)} — tổ trưởng được báo trên chuông để sửa rồi gửi lại.`)
      setRecallTarget(null)
      void load()
    } catch (err) {
      setError(getErrorMessage(err, "Không thu hồi được phiếu."))
      setRecallTarget(null)
    } finally {
      setBusy(false)
    }
  }

  const reopenOff = async (target: AttendanceSection, lyDo: string) => {
    setBusy(true)
    setError(null)
    try {
      const { error: e } = await supabase.rpc("attendance_reopen_off_section", { p_section_id: target.id, p_ly_do: lyDo })
      if (e) throw e
      setNotice(`Đã mở lại ${sectionLabel(target.loai, target.ca, sheet?.day_chuyen || "", units)} — trực ca điểm danh lại được.`)
      setReopenOffTarget(null)
      void load()
    } catch (err) {
      setError(getErrorMessage(err, "Không mở lại được."))
      setReopenOffTarget(null)
    } finally {
      setBusy(false)
    }
  }

  const reopen = async (target: AttendanceSection, lyDo: string) => {
    setBusy(true)
    setError(null)
    try {
      const { data, error: e } = await supabase.rpc("attendance_reopen_section", { p_section_id: target.id, p_ly_do: lyDo })
      if (e) throw e
      const r = (data || {}) as { records_updated?: number; records_deleted?: number }
      setNotice(
        `Đã mở lại ${sectionLabel(target.loai, target.ca, sheet?.day_chuyen || "", units)} — phiếu về "Trả về" cho trực ca sửa. ` +
          `Ngày công: cập nhật ${r.records_updated ?? 0}, xoá ${r.records_deleted ?? 0} (ngày chấm tay giữ nguyên).`,
      )
      setReopenTarget(null)
      void load()
    } catch (err) {
      setError(getErrorMessage(err, "Không mở lại được phiếu ca."))
      setReopenTarget(null)
    } finally {
      setBusy(false)
    }
  }

  const deleteSheet = async (lyDo: string) => {
    if (!sheetId) return
    setBusy(true)
    setError(null)
    try {
      const { error: e } = await supabase.rpc("attendance_delete_sheet", { p_sheet_id: sheetId, p_ly_do: lyDo })
      if (e) throw e
      window.location.replace("/dashboard/attendance?tab=sheets")
    } catch (err) {
      setError(getErrorMessage(err, "Không xoá được phiếu."))
      setDeleteOpen(false)
      setBusy(false)
    }
  }

  if (loading && !sheet) return <div className={moduleThemeClass("mint")}><ListState kind="loading" /></div>
  if (error && !sheet) return <div className={moduleThemeClass("mint")}><ListState kind="error" message={error} onRetry={() => void load()} /></div>
  if (!sheet) return <div className={moduleThemeClass("mint")}><ListState kind="empty" message="Không tìm thấy phiếu điểm danh." /></div>

  const total = lines.length
  const co = lines.filter((l) => l.diem_danh === "co").length

  return (
    <div className={`${moduleThemeClass("mint")} space-y-4`}>
      <DetailPageHeader
        backHref="/dashboard/attendance?tab=sheets"
        eyebrow="Phiếu điểm danh ca"
        title={`${sheet.day_chuyen} · ${sheet.ngay.split("-").reverse().join("/")}`}
        code={sheet.ma_phieu}
        tags={
          <>
            <StatusBadge domain="attendance_sheet" status={sheet.trang_thai} />
            <StatusBadge tone="info" label={`${co}/${total} có mặt`} />
          </>
        }
        actions={
          <>
            {canReview && pendingSections.length > 0 ? (
              <HeaderButton tone="brand" icon={<CheckCircle2 size={15} />} label={`Duyệt mọi phần đã gửi (${pendingSections.length})`} onClick={() => setApproveTargets(pendingSections)} disabled={busy} />
            ) : null}
            {isAdmin && !monthLocked ? (
              <HeaderButton tone="danger" icon={<Trash2 size={15} />} label="Xoá phiếu" onClick={() => setDeleteOpen(true)} disabled={busy} />
            ) : null}
          </>
        }
      />
      {monthLocked ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700">
          Tháng {sheet.ngay.slice(5, 7)}/{sheet.ngay.slice(0, 4)} đã chốt công — phiếu chỉ xem, không duyệt / trả về / sửa / xoá được. Muốn sửa nhờ admin mở lại bảng công ở tab Bảng công.
        </div>
      ) : null}
      {error ? <div className="rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{friendlyLockError(error)}</div> : null}
      {notice ? <div className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700">{notice}</div> : null}

      <SegmentedTabs
        ariaLabel="Chọn nội dung phiếu"
        value={viewTab}
        onChange={setViewTab}
        items={[
          { key: "content", label: "Nội dung điểm danh", icon: ClipboardCheck, count: total },
          { key: "pdf", label: "Phiếu TKSX", icon: FileText },
        ]}
      />
      {viewTab === "pdf" ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {f01Result ? (
              <StatusBadge
                tone={f01Result.kind === "hard" ? "valid" : f01Result.kind === "preview" ? "draft" : "warn"}
                label={f01Result.kind === "hard" ? "Bản cứng đã lưu (có dấu duyệt)" : f01Result.kind === "preview" ? "Bản xem trước — chưa đủ duyệt" : "Đã duyệt đủ — chưa lưu bản cứng"}
              />
            ) : null}
            {f01Result?.snapshot ? (
              <span className="text-xs text-slate-500">Lưu lúc {fmtTime(f01Result.snapshot.createdAt)}</span>
            ) : null}
            <span className="ml-auto" />
            <HeaderButton
              icon={<Download size={14} />}
              label="Tải PDF"
              disabled={!f01Result}
              onClick={() => f01Result && factoryId && void downloadF01(f01Result, factoryId)}
            />
          </div>
          {f01Result?.warning ? <div className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">{f01Result.warning}</div> : null}
          {factoryId ? (
            <DocViewer
              key={`f01-${sheet.id}`}
              active
              loadBytes={async () => {
                const r = await resolveF01Pdf(factoryId, sheet.id)
                setF01Result(r)
                return r.bytes
              }}
              sourceKey={f01SourceKey}
              kind="pdf"
              fileExt="pdf"
              label={`${sheet.ma_phieu} · Phiếu triển khai sản xuất`}
            />
          ) : null}
        </div>
      ) : null}

      {viewTab === "content" && sections.length === 0 ? <ListState kind="empty" message="Phiếu chưa có phiếu ca nào." /> : null}
      {viewTab === "content" && sections.map((sec) => {
        const ls = linesBySection.get(sec.id) || []
        const secUnit = units.get(sec.ca || "")
        // A2: tổ theo khung giờ ⇒ cột "Khung"; tổ khác ⇒ cột "Giao lúc" (TKSX xếp vào Ca A/B theo giờ này).
        const khungMode = secUnit?.khung_mac_dinh || null
        const secIsTo = secUnit?.loai === "to"
        const secPhanCa = secIsTo && !!secUnit?.phan_ca
        const canRecallSec = isAdmin && !monthLocked && secIsTo && sec.trang_thai !== "da_duyet" && sec.trang_thai !== "nghi" && (sec.trang_thai === "da_gui" || ls.some((l) => !!l.gui_luc))
        if (sec.trang_thai === "nghi") {
          return (
            <section key={sec.id} className="rounded-2xl border border-slate-300 bg-slate-50 p-4 shadow-sm">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-1">
                  <h2 className="flex flex-wrap items-center gap-2 text-base font-bold text-slate-800">
                    <CalendarOff size={17} className="text-orange-600" />
                    {sectionLabel(sec.loai, sec.ca, sheet.day_chuyen, units)}
                    <StatusBadge tone={sec.duyet_luc ? "valid" : "pending"} label={sec.duyet_luc ? "Đã duyệt nghỉ" : "Báo nghỉ · chờ duyệt"} size="xs" />
                  </h2>
                  <div className="text-sm font-semibold text-slate-700">NGHỈ — Lý do: {sec.nghi_ly_do || "—"}</div>
                  <div className="flex flex-wrap gap-x-4 text-xs text-slate-500">
                    <span>Người báo: <b className="text-slate-700">{sec.nghi_boi ? profileNames.get(sec.nghi_boi) || "—" : "—"}</b></span>
                    {sec.nghi_luc ? <span>Lúc: {fmtTime(sec.nghi_luc)}</span> : null}
                    {sec.duyet_luc ? <span>Duyệt: {fmtTime(sec.duyet_luc)}</span> : null}
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {canReview && !sec.duyet_luc ? (
                    <HeaderButton tone="brand" icon={<CheckCircle2 size={14} />} label="Duyệt xác nhận nghỉ" onClick={() => setApproveTargets([sec])} disabled={busy} />
                  ) : null}
                  {isAdmin && !monthLocked ? (
                    <HeaderButton tone="danger" icon={<RotateCcw size={14} />} label="Mở lại để điểm danh" onClick={() => setReopenOffTarget(sec)} disabled={busy} />
                  ) : null}
                </div>
              </div>
            </section>
          )
        }
        // Phiếu Tổ: hiện danh sách người thực chấm từ lap_boi thay vì người chỉ bấm mở trang trước đó.
        const authorNames = Array.from(
          new Set(ls.map((l) => (l.lap_boi ? profileNames.get(l.lap_boi) || "" : "")).filter(Boolean)),
        )
        const secOwnerName =
          secIsTo && authorNames.length > 0
            ? authorNames.join(", ")
            : sec.truc_ca_staff_id
              ? name(sec.truc_ca_staff_id)
              : profileNames.get(sec.truc_ca_user_id) || "—"
        // Phiếu Tổ đang dở (dang_lam / tra_ve): gom các người còn dòng chưa gửi để báo rõ kẹt ở ai.
        const pendingByOwner = new Map<string, number>()
        if (secIsTo && (sec.trang_thai === "dang_lam" || sec.trang_thai === "tra_ve")) {
          for (const l of ls) {
            const active = l.diem_danh === "vang" || jobIdsOf(l).length > 0
            if (!active || l.gui_luc || !l.lap_boi) continue
            pendingByOwner.set(l.lap_boi, (pendingByOwner.get(l.lap_boi) || 0) + 1)
          }
        }
        const pendingText = Array.from(pendingByOwner.entries())
          .map(([uid, cnt]) => `${profileNames.get(uid) || "Người khác"} (${cnt})`)
          .join(", ")
        const showGuiLuc = !!sec.gui_luc && (sec.trang_thai === "da_gui" || sec.trang_thai === "da_duyet")
        return (
          <section key={sec.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h2 className="flex flex-wrap items-center gap-2 text-base font-bold text-slate-800">
                  <ClipboardCheck size={17} className="text-mod-600" />
                  {sectionLabel(sec.loai, sec.ca, sheet.day_chuyen, units)}
                  <StatusBadge domain="attendance_sheet" status={sec.trang_thai} size="xs" />
                  {pendingText ? (
                    <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                      Chờ {pendingText} gửi
                    </span>
                  ) : null}
                </h2>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                  <span>{secIsTo ? "Người chấm" : "Trực ca"}: <b className="text-slate-700">{secOwnerName}</b></span>
                  {hasStoredPositions(sec.vi_tri) ? (
                    POSITION_KEYS.filter((k) => sec.vi_tri?.[k]?.staff_id).map((k) => {
                      const slot = sec.vi_tri?.[k]
                      const replaced = slot?.goc_staff_id && slot.goc_staff_id !== slot.staff_id
                      return (
                        <span key={k}>
                          {at("vi", positionLabelKey(k, units.get(sec.ca || "")?.loai))}: <b className="text-slate-700">{name(slot?.staff_id || null)}</b>
                          {replaced ? <span className="text-violet-700"> (thay {name(slot?.goc_staff_id || null)})</span> : null}
                        </span>
                      )
                    })
                  ) : sec.loai === "ca_san_xuat" && !secIsTo ? (
                    <span>Ca trưởng: <b className="text-slate-700">{sec.ca_truong_ten || "—"}</b></span>
                  ) : null}
                  <span>Bắt đầu: {fmtTime(sec.bat_dau_luc)}</span>
                  {showGuiLuc ? <span>Gửi: {fmtTime(sec.gui_luc)}</span> : null}
                  {sec.duyet_luc ? <span>Duyệt: {fmtTime(sec.duyet_luc)}</span> : null}
                  {sec.ngoai_phan_cong ? <span className="font-semibold text-amber-700">Trực ngoài ca được phân công</span> : null}
                  {tpLockedCas && sec.loai === "ca_san_xuat" && (units.get(sec.ca || "")?.loai || "ca") === "ca" ? (
                    tpLockedCas.has(sec.ca || "") ? (
                      <span className="font-semibold text-emerald-700">Thành phẩm: đã phê duyệt ca</span>
                    ) : (
                      <a href={`/dashboard/product/day/${sheet.ngay}`} className="font-semibold text-amber-700 underline">
                        Thành phẩm: chưa phê duyệt ca (cần trước khi duyệt điểm danh nếu ca có kiện)
                      </a>
                    )
                  ) : null}
                </div>
                {sec.trang_thai === "tra_ve" && sec.tra_ve_ly_do ? <div className="mt-1 text-xs font-semibold text-rose-700">Trả về: {sec.tra_ve_ly_do}</div> : null}
                {sec.ghi_chu ? <div className="mt-1 text-xs text-slate-600">Ghi chú: {sec.ghi_chu}</div> : null}
              </div>
              {canReview && sec.trang_thai === "da_gui" ? (
                <div className="flex shrink-0 gap-2">
                  <HeaderButton tone="danger" icon={<Undo2 size={14} />} label="Trả về" onClick={() => setReturnTarget(sec)} disabled={busy} />
                  <HeaderButton tone="brand" icon={<CheckCircle2 size={14} />} label="Duyệt ca" onClick={() => setApproveTargets([sec])} disabled={busy} />
                </div>
              ) : null}
              {canRecallSec ? (
                <div className="flex shrink-0 gap-2">
                  <HeaderButton tone="danger" icon={<RotateCcw size={14} />} label="Thu hồi" onClick={() => setRecallTarget(sec)} disabled={busy} />
                </div>
              ) : null}
              {isAdmin && !monthLocked && sec.trang_thai === "da_duyet" ? (
                <div className="flex shrink-0 gap-2">
                  <HeaderButton tone="danger" icon={<RotateCcw size={14} />} label="Mở lại để sửa" onClick={() => setReopenTarget(sec)} disabled={busy} />
                </div>
              ) : null}
            </div>
            <ResponsiveTableWrapper className="mt-3 rounded-none border-0 shadow-none">
              <table className="enterprise-table dense min-w-[820px]">
                <thead>
                  <tr>
                    <th className="text-right">STT</th>
                    <th>Người</th>
                    <th>Công việc</th>
                    {secIsTo ? <th>{secPhanCa ? "Ca" : khungMode ? "Giờ làm" : "Giao lúc"}</th> : null}
                    <th>Xe</th>
                    <th>Điểm danh</th>
                    <th>Người thay</th>
                    <th>Ghi chú</th>
                    {secIsTo ? <th>Người giao</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {ls.length === 0 ? (
                    <ListState kind="empty" message="Chưa có dòng nào." asRow colSpan={secIsTo ? 9 : 7} />
                  ) : (
                    ls.map((l, i) => (
                      <tr key={l.id}>
                        <td className="text-right">{i + 1}</td>
                        <td className="font-semibold">
                          {name(l.staff_id)}
                          {l.la_them_ngoai ? <span className="ml-1 text-[11px] font-normal text-slate-400">(thêm)</span> : null}
                        </td>
                        <td>
                          {jobIdsOf(l).length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {jobIdsOf(l).map((j) => (
                                <span key={j} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                                  {jobNames.get(j) || "—"}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        {secIsTo ? (
                          <td className="whitespace-nowrap">
                            {secPhanCa && l.ca_phan_cong ? (
                              <span className="text-xs font-semibold text-sky-700">{caPhanCongLabel(l.ca_phan_cong, units, "Cả ngày (24h)", `Hành chính${l.gio_bd && l.gio_kt ? ` ${l.gio_bd}–${l.gio_kt}` : ""}`)}</span>
                            ) : jobIdsOf(l).length > 0 ? (
                              khungMode ? (
                                <span className={l.gio_bd ? "text-xs font-semibold text-sky-700" : "text-slate-400"}>
                                  {workHoursLabel(l.gio_bd, l.gio_kt) || "—"}
                                </span>
                              ) : (
                                <span className="text-xs text-slate-600">{l.giao_luc ? fmtTime(l.giao_luc) : "—"}</span>
                              )
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        ) : null}
                        <td>{l.vehicle_id ? vehicles.get(l.vehicle_id) || "—" : ""}</td>
                        <td>
                          {l.diem_danh === "co" ? (
                            <StatusBadge tone={l.xep_loai === "B" ? "warn" : "valid"} label={`Có mặt · ${l.xep_loai || "A"}`} size="xs" />
                          ) : (
                            <div>
                              <StatusBadge
                                tone={l.vang_loai === "khong_phep" ? "danger" : l.vang_loai ? "warn" : "draft"}
                                label={l.vang_loai === "khong_phep" ? "Vắng không phép" : l.vang_loai ? "Vắng có phép" : "Vắng (chưa chọn phép)"}
                                size="xs"
                              />
                              {l.ly_do ? <div className="text-xs text-slate-500">{l.ly_do}</div> : null}
                            </div>
                          )}
                        </td>
                        <td className="text-xs">
                          {l.thay_the_staff_id ? <span className="font-semibold text-violet-700">{name(l.thay_the_staff_id)}</span> : null}
                          {!l.thay_the_staff_id && l.thay_the_ten ? (
                            <span className="font-semibold text-violet-700">
                              {l.thay_the_ten} <span className="font-normal text-slate-400">(tạm)</span>
                            </span>
                          ) : null}
                        </td>
                        <td className="text-xs">{l.ghi_chu || ""}</td>
                        {secIsTo ? (
                          <td className="whitespace-nowrap text-xs">
                            {l.lap_boi ? profileNames.get(l.lap_boi) || "—" : "—"}
                            {l.gui_luc ? <span className="ml-1 text-[10px] font-semibold text-amber-700">· đã gửi</span> : null}
                          </td>
                        ) : null}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </ResponsiveTableWrapper>
          </section>
        )
      })}

      {returnTarget ? (
        <ReasonConfirmDialog
          title="Trả về phiếu ca"
          subtitle={`${sheet.ma_phieu} · ${sectionLabel(returnTarget.loai, returnTarget.ca, sheet.day_chuyen, units)}`}
          points={["Trực ca lập phiếu ca này sẽ được báo trên chuông và sửa rồi gửi lại.", "Chưa ghi ngày công nào cho phiếu ca này."]}
          confirmLabel="Trả về"
          busy={busy}
          onConfirm={(r) => void review([returnTarget], "tra_ve", r)}
          onCancel={() => setReturnTarget(null)}
        />
      ) : null}
      {deleteOpen ? (
        <ReasonConfirmDialog
          title="Xoá phiếu điểm danh"
          subtitle={`${sheet.ma_phieu} · ${sheet.day_chuyen} · ${sheet.ngay.split("-").reverse().join("/")}`}
          points={[
            `Xoá toàn bộ ${sections.length} phiếu ca và ${lines.length} dòng điểm danh của phiếu này — không khôi phục được.`,
            "Ngày công lấy từ phiếu này được tính lại theo phiếu ca đã duyệt khác cùng ngày; không còn ⇒ xoá ngày công đó (có ghi nhật ký).",
            "Ngày đã chấm tay giữ nguyên. Bản cứng F01/F02 đã lưu (nếu có) vẫn giữ làm lịch sử.",
          ]}
          confirmLabel="Xoá phiếu"
          busy={busy}
          onConfirm={(r) => void deleteSheet(r)}
          onCancel={() => setDeleteOpen(false)}
        />
      ) : null}
      {recallTarget ? (
        <ReasonConfirmDialog
          title="Thu hồi phiếu tổ đã gửi"
          subtitle={`${sheet.ma_phieu} · ${sectionLabel(recallTarget.loai, recallTarget.ca, sheet.day_chuyen, units)}`}
          points={[
            'Mở khoá MỌI phân công đã gửi của phiếu tổ — phiếu về "Trả về", tổ trưởng được báo trên chuông.',
            "Tổ trưởng sửa xong bấm Gửi lại; văn phòng duyệt như thường.",
          ]}
          requireReason
          confirmLabel="Thu hồi"
          busy={busy}
          onConfirm={(r) => void recall(recallTarget, r)}
          onCancel={() => setRecallTarget(null)}
        />
      ) : null}
      {reopenTarget ? (
        <ReasonConfirmDialog
          title="Mở lại phiếu ca đã duyệt"
          subtitle={`${sheet.ma_phieu} · ${sectionLabel(reopenTarget.loai, reopenTarget.ca, sheet.day_chuyen, units)}`}
          points={[
            'Phiếu ca về trạng thái "Trả về" — trực ca được báo trên chuông, sửa rồi gửi lại để duyệt lần nữa.',
            "Ngày công lấy từ phiếu ca này được tính lại theo các phiếu ca khác đã duyệt cùng ngày; không còn phiếu nào ⇒ xoá ngày công đó.",
            "Ngày đã chấm tay giữ nguyên.",
            "Bản cứng F01/F02 đã lưu (nếu có) hết hiệu lực nhưng vẫn giữ làm lịch sử; lần duyệt sau sẽ sinh bản mới.",
          ]}
          confirmLabel="Mở lại"
          busy={busy}
          onConfirm={(r) => void reopen(reopenTarget, r)}
          onCancel={() => setReopenTarget(null)}
        />
      ) : null}
      {reopenOffTarget ? (
        <ReasonConfirmDialog
          title="Mở lại Ca/Tổ đã báo nghỉ"
          subtitle={`${sheet.ma_phieu} · ${sectionLabel(reopenOffTarget.loai, reopenOffTarget.ca, sheet.day_chuyen, units)}`}
          points={["Ca/Tổ về trạng thái đang điểm danh — trực ca điểm danh và gửi lại như thường.", "Có ghi nhật ký kèm lý do."]}
          requireReason
          confirmLabel="Mở lại"
          busy={busy}
          onConfirm={(r) => void reopenOff(reopenOffTarget, r)}
          onCancel={() => setReopenOffTarget(null)}
        />
      ) : null}
      {approveTargets ? (
        <ReasonConfirmDialog
          title={approveTargets.length > 1 ? `Duyệt ${approveTargets.length} phần đã gửi` : approveTargets[0]?.trang_thai === "nghi" ? "Duyệt xác nhận nghỉ" : "Duyệt phiếu ca"}
          subtitle={approveTargets.map((t) => sectionLabel(t.loai, t.ca, sheet.day_chuyen, units)).join(" · ")}
          points={[
            "Ghi ngày công nguồn trực ca cho mọi người trong phiếu ca (có mặt + xếp loại A/B, vắng có / không phép).",
            "Phần đã báo nghỉ: chỉ xác nhận nghỉ (không ghi ngày công); muốn đổi phải nhờ admin mở lại.",
            "Người thay có trong Nhân sự được tính có mặt (A); người thay gõ tay (tạm) không ghi ngày công.",
            "Ngày đã chấm tay trước đó được giữ nguyên.",
            "Sau khi duyệt KHÔNG sửa được nữa (ở cả phiếu lẫn Lịch công) — chỉ admin sửa, có lý do.",
          ]}
          reasonLabel="Ghi chú (không bắt buộc)"
          requireReason={false}
          confirmLabel="Duyệt"
          busy={busy}
          onConfirm={(r) => void review(approveTargets, "duyet", r)}
          onCancel={() => setApproveTargets(null)}
        />
      ) : null}
    </div>
  )
}
