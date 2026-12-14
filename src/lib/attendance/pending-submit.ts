// Đọc danh sách phiếu chấm công đang chấm dở (`dang_lam` / `tra_ve`) của chính người đăng nhập chưa gửi văn phòng.
// Dùng chung cho màn /dashboard/attendance, /dashboard/attendance/shift và thẻ Chấm công trên ModuleLauncherFallback.

import { hasPermission, type SessionUser } from "@/lib/auth"
import { getFactoryTodayISO } from "@/lib/date-utils"
import { supabase } from "@/lib/supabase"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { canEditLine } from "@/lib/attendance/shift"

export type UnsentAttendanceItem = {
  sectionId: string
  sheetId: string
  ngay: string
  dayChuyen: string
  unitCode: string
  unitName: string
  unitNameKhmer: string | null
  unitLoai: "ca" | "to"
  status: "dang_lam" | "tra_ve"
  pendingCount: number
  maPhieu: string
}

export type UnsentAttendanceSummary = {
  items: UnsentAttendanceItem[]
  hasRecentSubmitted: boolean
}

type SheetRow = {
  id: string
  ngay: string
  day_chuyen: string
  ma_phieu: string
}

type UnitRow = {
  code: string
  ten: string
  ten_khmer: string | null
  loai: "ca" | "to"
  phan_ca: boolean | null
  sort_order: number
  is_active: boolean
}

type SectionRow = {
  id: string
  sheet_id: string
  loai: string
  ca: string | null
  trang_thai: string
  truc_ca_user_id: string | null
  gui_luc: string | null
  gui_boi: string | null
}

type LineRow = {
  section_id: string
  diem_danh: string | null
  cong_viec_id: string | null
  cong_viec_ids: string[] | null
  lap_boi: string | null
  gui_luc: string | null
  gui_boi: string | null
  chot_ca: boolean | null
  ca_phan_cong: string | null
}

function addDaysISO(iso: string, delta: number): string {
  const [y, m, d] = iso.split("-").map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + delta))
  return dt.toISOString().slice(0, 10)
}

function isActiveLine(l: Pick<LineRow, "diem_danh" | "cong_viec_id" | "cong_viec_ids">): boolean {
  if (l.diem_danh === "vang") return true
  if (Array.isArray(l.cong_viec_ids) && l.cong_viec_ids.length > 0) return true
  return !!l.cong_viec_id
}

/** Kiểm tra user có quyền chấm công / điểm danh ca hay không. */
export function canUserCheckAttendance(user: SessionUser | null): boolean {
  if (!user) return false
  if (user.role === "admin") return true
  return (
    hasPermission(user, "attendance.shift_check") ||
    hasPermission(user, "attendance.mark") ||
    hasPermission(user, "attendance.mark_all")
  )
}

/**
 * Quét cửa sổ `[today - lookbackDays, today + 1]` để tìm các phiếu Ca/Tổ của chính người đăng nhập
 * đang có dữ liệu chấm dở (`dang_lam` hoặc `tra_ve`) nhưng chưa gửi văn phòng.
 */
export async function fetchMyUnsentSections(
  factoryId: string,
  user: SessionUser | null,
  lookbackDays = 14,
): Promise<UnsentAttendanceSummary> {
  if (!factoryId || !user?.id || !canUserCheckAttendance(user)) {
    return { items: [], hasRecentSubmitted: false }
  }

  const today = getFactoryTodayISO()
  const fromDate = addDaysISO(today, -Math.max(1, lookbackDays))
  const toDate = addDaysISO(today, 1)

  const [sheets, unitRes, assignRes, staffRes] = await Promise.all([
    fetchAllPaginated<SheetRow>((a, b) =>
      supabase
        .from("attendance_daily_sheets")
        .select("id, ngay, day_chuyen, ma_phieu")
        .eq("factory_id", factoryId)
        .gte("ngay", fromDate)
        .lte("ngay", toDate)
        .order("ngay", { ascending: false })
        .order("id")
        .range(a, b),
    ),
    supabase
      .from("attendance_units")
      .select("code, ten, ten_khmer, loai, phan_ca, sort_order, is_active")
      .eq("factory_id", factoryId),
    supabase
      .from("production_shift_assignments")
      .select("ca")
      .eq("factory_id", factoryId)
      .eq("assigned_user_id", user.id)
      .eq("is_active", true),
    supabase
      .from("maintenance_staff")
      .select("ca_mac_dinh")
      .eq("factory_id", factoryId)
      .eq("profile_id", user.id)
      .limit(1),
  ])

  if (unitRes.error) throw unitRes.error
  if (sheets.length === 0) return { items: [], hasRecentSubmitted: false }

  const unitByCode = new Map<string, UnitRow>()
  for (const u of (unitRes.data || []) as UnitRow[]) {
    unitByCode.set(u.code, u)
  }

  const assignedCodes = Array.from(
    new Set(((assignRes.data || []) as Array<{ ca: string | null }>).map((r) => r.ca || "").filter(Boolean)),
  )
  const myCaCodes = assignedCodes.filter((c) => unitByCode.get(c)?.loai === "ca")
  const defaultCaMacDinh = ((staffRes.data?.[0] as { ca_mac_dinh?: string | null } | undefined)?.ca_mac_dinh || "").trim()
  const myCas =
    myCaCodes.length > 0
      ? myCaCodes
      : defaultCaMacDinh && unitByCode.get(defaultCaMacDinh)?.loai === "ca"
        ? [defaultCaMacDinh]
        : []

  const sheetById = new Map<string, SheetRow>(sheets.map((s) => [s.id, s]))
  const sheetIds = sheets.map((s) => s.id)

  const sections: SectionRow[] = []
  for (let i = 0; i < sheetIds.length; i += 200) {
    const chunk = sheetIds.slice(i, i + 200)
    const { data, error } = await supabase
      .from("attendance_sheet_sections")
      .select("id, sheet_id, loai, ca, trang_thai, truc_ca_user_id, gui_luc, gui_boi")
      .in("sheet_id", chunk)
      .eq("loai", "ca_san_xuat")
    if (error) throw error
    sections.push(...((data || []) as SectionRow[]))
  }

  if (sections.length === 0) return { items: [], hasRecentSubmitted: false }

  let hasRecentSubmitted = sections.some(
    (sec) =>
      (sec.trang_thai === "da_gui" || sec.trang_thai === "da_duyet") &&
      (sec.gui_boi === user.id || sec.truc_ca_user_id === user.id),
  )

  const candidateSections = sections.filter(
    (sec) => sec.trang_thai === "dang_lam" || sec.trang_thai === "tra_ve",
  )

  // Cần đọc thêm lines của các section Tổ đang `da_gui` nếu chưa xác định được `hasRecentSubmitted`,
  // hoặc đọc tất cả lines của `candidateSections` + các section `da_gui` thuộc user nếu cần.
  const sectionsToFetchLines = candidateSections.map((s) => s.id)
  if (!hasRecentSubmitted) {
    for (const sec of sections) {
      if (sec.trang_thai === "da_gui" || sec.trang_thai === "da_duyet") {
        sectionsToFetchLines.push(sec.id)
      }
    }
  }

  const linesBySection = new Map<string, LineRow[]>()
  for (let i = 0; i < sectionsToFetchLines.length; i += 200) {
    const chunk = sectionsToFetchLines.slice(i, i + 200)
    const rows = await fetchAllPaginated<LineRow>((a, b) =>
      supabase
        .from("attendance_sheet_lines")
        .select("section_id, diem_danh, cong_viec_id, cong_viec_ids, lap_boi, gui_luc, gui_boi, chot_ca, ca_phan_cong")
        .in("section_id", chunk)
        .order("id")
        .range(a, b),
    )
    for (const r of rows) {
      const arr = linesBySection.get(r.section_id) || []
      arr.push(r)
      linesBySection.set(r.section_id, arr)
      if (!hasRecentSubmitted && r.gui_luc && (r.gui_boi === user.id || r.lap_boi === user.id)) {
        hasRecentSubmitted = true
      }
    }
  }

  const canEditAny =
    user.role === "admin" ||
    hasPermission(user, "attendance.mark") ||
    hasPermission(user, "attendance.mark_all")

  const items: UnsentAttendanceItem[] = []
  for (const sec of candidateSections) {
    const sheet = sheetById.get(sec.sheet_id)
    if (!sheet) continue
    const unitCode = sec.ca || ""
    const unit = unitByCode.get(unitCode)
    const unitLoai: "ca" | "to" = unit?.loai === "to" ? "to" : "ca"
    const allLines = linesBySection.get(sec.id) || []
    const activeLines = allLines.filter(isActiveLine)
    if (activeLines.length === 0) continue

    if (unitLoai === "to") {
      // Cố ý dùng isAdmin: false để chỉ cảnh báo phần chính người đăng nhập đang chấm dở,
      // không báo nhầm phiếu nháp của tổ trưởng/người khác cho admin.
      const myPending = activeLines.filter(
        (l) =>
          (!l.gui_luc || sec.trang_thai === "tra_ve") &&
          canEditLine(
            {
              lap_boi: l.lap_boi || "",
              gui_luc: l.gui_luc || "",
              chot_ca: !!l.chot_ca,
              ca_phan_cong: l.ca_phan_cong || "",
            },
            {
              isTo: true,
              phanCa: !!unit?.phan_ca,
              userId: user.id,
              myCas,
              isAdmin: false,
              sectionStatus: sec.trang_thai,
            },
          ),
      )
      if (myPending.length === 0) continue
      items.push({
        sectionId: sec.id,
        sheetId: sec.sheet_id,
        ngay: sheet.ngay,
        dayChuyen: sheet.day_chuyen,
        unitCode,
        unitName: unit?.ten || (unitCode ? `Tổ ${unitCode}` : "Tổ"),
        unitNameKhmer: unit?.ten_khmer || null,
        unitLoai: "to",
        status: sec.trang_thai === "tra_ve" ? "tra_ve" : "dang_lam",
        pendingCount: myPending.length,
        maPhieu: sheet.ma_phieu,
      })
      continue
    }

    // Phiếu Ca: chỉ cảnh báo khi chính người dùng đang giữ phiếu, có dòng tự lập,
    // hoặc là trực ca được phân công đúng ca đó (người toàn nhà máy `canEditAny` chỉ cảnh báo phiếu mình giữ/lập).
    const ownsByOwner = sec.truc_ca_user_id === user.id
    const ownsByLines = activeLines.some((l) => l.lap_boi === user.id)
    const ownsByAssignment = !canEditAny && !!unitCode && assignedCodes.includes(unitCode)
    if (!ownsByOwner && !ownsByLines && !ownsByAssignment) continue

    items.push({
      sectionId: sec.id,
      sheetId: sec.sheet_id,
      ngay: sheet.ngay,
      dayChuyen: sheet.day_chuyen,
      unitCode,
      unitName: unit?.ten || (unitCode ? `Ca ${unitCode}` : "Ca"),
      unitNameKhmer: unit?.ten_khmer || null,
      unitLoai: "ca",
      status: sec.trang_thai === "tra_ve" ? "tra_ve" : "dang_lam",
      pendingCount: activeLines.length,
      maPhieu: sheet.ma_phieu,
    })
  }

  items.sort((a, b) => {
    if (a.ngay !== b.ngay) return b.ngay.localeCompare(a.ngay)
    const oa = unitByCode.get(a.unitCode)?.sort_order ?? 9999
    const ob = unitByCode.get(b.unitCode)?.sort_order ?? 9999
    if (oa !== ob) return oa - ob
    return a.dayChuyen.localeCompare(b.dayChuyen, "vi")
  })

  return { items, hasRecentSubmitted }
}
