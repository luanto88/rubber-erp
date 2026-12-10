// Domain Tools: Giai đoạn 8 — Chấm công (attendance) & Công việc / KPI (kpi).
// Tuân thủ Rule 33 & Rule 34: Zero Hallucination, Zero Raw SQL, Strict Personal vs Manager Privacy Parity, Read-Only mặc định.
// Quy tắc bảo mật cá nhân bất biến:
// - Chấm công: nếu !ctx.canAttendanceAll → CHỈ trả dữ liệu chấm công / phép của chính nhân sự gắn với ctx.actor.userId (qua maintenance_staff.profile_id), tuyệt đối không lộ bảng công hay phép người khác.
// - KPI: nếu !ctx.canKpiViewAll → chỉ giữ công việc do user tạo/tham gia hoặc điểm KPI của chính user (hoặc phòng ban do ctx.viewer.leaderDeptCode phụ trách).

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import {
  ATTENDANCE_STATUS,
  KPI_APPEAL_STATUS,
  KPI_SCORE_STATUS,
  KPI_TASK_STATUS,
  type StatusTone,
} from "@/app/dashboard/_components/doc-ui/status-registry"
import type {
  AssistantCard,
  AssistantCardItem,
  AssistantExcelAction,
} from "@/lib/ai/doc-assistant-types"
import type { ExcelColumnSpec } from "@/lib/ai/excel-export"
import {
  buildSignedExcelAction,
  fmtDateShort,
  getTodayVN,
  normalizeVi,
  resolveDepartmentFilter,
  sanitizeBool,
  sanitizeDate,
  sanitizeFileSegment,
  sanitizeStr,
  type AssistantActorContext,
  type ToolExecutionOutput,
} from "./shared"

const CHUNK = 200
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const VALID_KPI_TASK_STATUS = new Set([
  "moi_giao",
  "dang_thuc_hien",
  "cho_nghiem_thu",
  "hoan_thanh",
  "tra_ve",
  "huy",
])

export const HR_KPI_TOOL_NAMES = new Set<string>([
  "query_attendance_summary",
  "query_attendance_leave",
  "query_kpi_tasks",
  "query_kpi_scores",
])

// ─── Function Declarations ───────────────────────────────────────────────────

export function getHrKpiFunctionDeclarations(
  ctx: AssistantActorContext,
): Array<Record<string, unknown>> {
  const decls: Array<Record<string, unknown>> = []

  if (ctx.canAttendanceView) {
    decls.push({
      name: "query_attendance_summary",
      description:
        "Tra cứu, tổng hợp và xuất Excel bảng chấm công (số ngày có mặt xếp loại A/B, nghỉ tua, nghỉ có phép, nghỉ không phép, số ca đêm từ phiếu điểm danh ca, trạng thái chốt công tháng). Tôn trọng tuyệt đối quyền riêng tư: nếu người dùng không có quyền xem toàn nhà máy thì chỉ trả bảng công của chính họ.",
      parameters: {
        type: "OBJECT",
        properties: {
          from_date: { type: "STRING", description: "Ngày bắt đầu YYYY-MM-DD." },
          to_date: { type: "STRING", description: "Ngày kết thúc YYYY-MM-DD." },
          month: {
            type: "STRING",
            description: "Tháng cần tra cứu theo định dạng YYYY-MM (vd: 2026-11). Ưu tiên nếu người dùng hỏi theo tháng.",
          },
          staff_keyword: {
            type: "STRING",
            description: "Tên hoặc mã nhân sự cần tìm (chỉ áp dụng khi người dùng có quyền xem chấm công toàn nhà máy).",
          },
          unit_or_section: {
            type: "STRING",
            description: "Ca hoặc Tổ (vd: Ca A, Ca B, Ca C, Tổ cơ điện, Tổ tiếp nhận).",
          },
          only_mine: {
            type: "BOOLEAN",
            description: "True nếu người dùng hỏi bảng công của chính mình.",
          },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu người dùng muốn xuất file Excel (.xlsx).",
          },
        },
      },
    })

    decls.push({
      name: "query_attendance_leave",
      description:
        "Tra cứu sổ phép thưởng (attendance_leave_ledger: số ngày tích lũy chuỗi 3 tháng, thu hồi, điều chỉnh, đã dùng và số ngày phép thưởng còn lại) cùng lịch sử ngày nghỉ có phép / không phép trong năm. Tự động khóa phạm vi bản thân nếu không có quyền xem toàn nhà máy.",
      parameters: {
        type: "OBJECT",
        properties: {
          year: {
            type: "INTEGER",
            description: "Năm cần tra cứu (vd: 2026). Mặc định năm hiện tại.",
          },
          staff_keyword: {
            type: "STRING",
            description: "Tên hoặc mã nhân sự cần tìm (chỉ áp dụng khi có quyền xem toàn nhà máy).",
          },
          only_mine: {
            type: "BOOLEAN",
            description: "True nếu người dùng hỏi phép của chính mình.",
          },
        },
      },
    })
  }

  if (ctx.canKpiView) {
    decls.push({
      name: "query_kpi_tasks",
      description:
        "Tra cứu, đếm và xuất Excel danh sách công việc giao việc KPI (kpi_tasks, kpi_task_members) và tóm tắt chấm 5S. Hỗ trợ lọc công việc đang quá hạn, theo trạng thái, phòng ban, người phụ trách. Tự động giới hạn phạm vi cá nhân (hoặc phòng ban phụ trách với lãnh đạo) khi không có quyền kpi.view_all / kpi.evaluate.",
      parameters: {
        type: "OBJECT",
        properties: {
          from_date: { type: "STRING", description: "Ngày giao hoặc hạn hoàn thành bắt đầu YYYY-MM-DD." },
          to_date: { type: "STRING", description: "Ngày giao hoặc hạn hoàn thành kết thúc YYYY-MM-DD." },
          status: {
            type: "STRING",
            enum: ["moi_giao", "dang_thuc_hien", "cho_nghiem_thu", "hoan_thanh", "tra_ve", "huy"],
            description: "Trạng thái công việc KPI.",
          },
          department: {
            type: "STRING",
            description: "Mã hoặc tên phòng ban (vd: NMCB, KT, QLCL, TCHC).",
          },
          assignee_keyword: {
            type: "STRING",
            description: "Tên người phụ trách công việc.",
          },
          only_mine: {
            type: "BOOLEAN",
            description: "True nếu người dùng hỏi riêng công việc của mình.",
          },
          only_overdue: {
            type: "BOOLEAN",
            description: "True nếu người dùng hỏi riêng các công việc đang quá hạn.",
          },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu người dùng muốn xuất file Excel (.xlsx).",
          },
        },
      },
    })

    decls.push({
      name: "query_kpi_scores",
      description:
        "Tra cứu bảng điểm KPI tháng (kpi_monthly_scores: điểm Hoàn thành A, Đúng hạn B, 5S C, Chuyên môn D, Hệ số chuyên cần, Tổng điểm, trạng thái khóa sổ), lịch sử điều chỉnh điểm (kpi_score_adjustments), khiếu nại (kpi_appeals) và số ngày đã chấm chuyên môn (kpi_daily_evaluations). Tự động giới hạn phạm vi cá nhân / lãnh đạo phòng khi không có quyền xem toàn nhà máy.",
      parameters: {
        type: "OBJECT",
        properties: {
          month: {
            type: "STRING",
            description: "Tháng cần xem điểm theo định dạng YYYY-MM (vd: 2026-11). Mặc định tháng hiện tại.",
          },
          department: {
            type: "STRING",
            description: "Mã hoặc tên phòng ban.",
          },
          staff_keyword: {
            type: "STRING",
            description: "Tên nhân viên cần tra cứu.",
          },
          only_mine: {
            type: "BOOLEAN",
            description: "True nếu người dùng hỏi riêng điểm KPI của bản thân.",
          },
          wants_export_excel: {
            type: "BOOLEAN",
            description: "True nếu người dùng muốn xuất file Excel (.xlsx).",
          },
        },
      },
    })
  }

  return decls
}

// ─── Shared Helpers ──────────────────────────────────────────────────────────

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function monthRange(ym: string): { from: string; to: string; year: number; month: number } {
  const [yStr, mStr] = ym.split("-")
  const year = Number.parseInt(yStr, 10)
  const month = Number.parseInt(mStr, 10)
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return {
    from: `${year}-${String(month).padStart(2, "0")}-01`,
    to: `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`,
    year,
    month,
  }
}

type StaffRow = {
  id: string
  ten: string
  ma_nhan_su?: string | null
  profile_id?: string | null
  department_id?: string | null
  loai_nhan_su?: string | null
  ca_mac_dinh?: string | null
  quoc_tich?: string | null
  active?: boolean | null
}

type AttendanceRecordDbRow = {
  id: string
  staff_id: string
  ngay: string
  trang_thai: "co_mat" | "nghi_tua" | "nghi_co_phep" | "nghi_khong_phep"
  nguon: string
  xep_loai: "A" | "B" | null
  ly_do: string | null
  dung_phep_thuong: boolean | null
}

type AttendanceDailySheetDbRow = {
  id: string
  ngay: string
  day_chuyen: string
  ma_phieu: string
  trang_thai: string
}

type AttendanceSectionDbRow = {
  id: string
  sheet_id: string
  loai: string
  ca: string | null
  trang_thai: string
  khung_gio?: Record<string, unknown> | null
}

type AttendanceLineDbRow = {
  id: string
  section_id: string
  sheet_id: string
  staff_id: string
  diem_danh: string
  xep_loai: string | null
  viec_theo_khung?: Record<string, unknown> | null
  ca_lam?: string[] | null
}

type AttendanceUnitDbRow = {
  code: string
  ten: string
  loai: string
}

type AttendanceLeaveLedgerDbRow = {
  id: string
  staff_id: string
  nam: number
  loai: "tich_luy" | "thu_hoi" | "dieu_chinh"
  so_ngay: number
  chuoi_key: string | null
  hieu_luc_tu: string
  ly_do: string | null
  created_at: string
}

function isNightShiftLine(line: AttendanceLineDbRow, sec: AttendanceSectionDbRow | undefined): boolean {
  if (line.diem_danh !== "co") return false
  const vtk = line.viec_theo_khung
  if (vtk && typeof vtk === "object" && Array.isArray(vtk.dem) && vtk.dem.length > 0) return true
  if (Array.isArray(line.ca_lam) && line.ca_lam.some((c) => c.toUpperCase() === "C")) return true
  if (sec) {
    if ((sec.ca || "").toUpperCase() === "C") return true
    if (sec.khung_gio && typeof sec.khung_gio === "object" && "dem" in sec.khung_gio && !("ngay" in sec.khung_gio)) {
      return true
    }
  }
  return false
}

// ─── Tool 1: query_attendance_summary ────────────────────────────────────────

async function handleQueryAttendanceSummary(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canAttendanceView) {
    return {
      toolName: "query_attendance_summary",
      modelResponse: { error: "Bạn không có quyền xem phân hệ Chấm công (attendance.view)." },
      cards: [],
      quickActions: [],
    }
  }

  const todayVN = getTodayVN()
  const rawMonth = sanitizeStr(args.month, 10)
  const validMonth = MONTH_RE.test(rawMonth) ? rawMonth : ""
  let fromDate = sanitizeDate(args.from_date)
  let toDate = sanitizeDate(args.to_date)

  if (validMonth) {
    const r = monthRange(validMonth)
    fromDate = r.from
    toDate = r.to
  } else if (!fromDate && !toDate) {
    const r = monthRange(todayVN.slice(0, 7))
    fromDate = r.from
    toDate = r.to
  } else {
    if (!fromDate) fromDate = `${toDate.slice(0, 7)}-01`
    if (!toDate) toDate = todayVN
  }

  const requestedStaffKw = sanitizeStr(args.staff_keyword, 80)
  const unitFilter = sanitizeStr(args.unit_or_section, 50)
  const strictlyPersonal = !ctx.canAttendanceAll || sanitizeBool(args.only_mine)
  const wantsExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const fid = ctx.actor.factoryId

  // Bước 1: Xác định tập nhân sự được phép xem (Strict Privacy Parity)
  const staffRows = strictlyPersonal
    ? await fetchAllPaginated<StaffRow>(() =>
        sb
          .from("maintenance_staff")
          .select("*")
          .eq("factory_id", fid)
          .eq("profile_id", ctx.actor.userId)
          .order("ten", { ascending: true }),
      )
    : await fetchAllPaginated<StaffRow>(() =>
        sb
          .from("maintenance_staff")
          .select("*")
          .eq("factory_id", fid)
          .order("ten", { ascending: true }),
      )

  if (strictlyPersonal && staffRows.length === 0) {
    return {
      toolName: "query_attendance_summary",
      modelResponse: {
        scope: "personal",
        period: { from_date: fromDate, to_date: toDate },
        error: "Tài khoản của bạn chưa được liên kết với hồ sơ nhân sự (maintenance_staff.profile_id) nên chưa có dữ liệu chấm công.",
      },
      cards: [],
      quickActions: [{ type: "link", label: "Mở module Chấm công", href: "/dashboard/attendance" }],
    }
  }

  const [units, monthCloses] = await Promise.all([
    fetchAllPaginated<AttendanceUnitDbRow>(() =>
      sb.from("attendance_units").select("code, ten, loai").eq("factory_id", fid),
    ).catch(() => [] as AttendanceUnitDbRow[]),
    sb
      .from("attendance_month_closes")
      .select("nam, thang, trang_thai, chot_luc")
      .eq("factory_id", fid)
      .eq("nam", Number.parseInt(fromDate.slice(0, 4), 10))
      .eq("thang", Number.parseInt(fromDate.slice(5, 7), 10))
      .eq("trang_thai", "da_chot")
      .maybeSingle(),
  ])

  const unitLabelByCode = new Map<string, string>()
  for (const u of units) unitLabelByCode.set(u.code.toUpperCase(), u.ten)

  const staffKwNorm = !strictlyPersonal ? normalizeVi(requestedStaffKw) : ""
  const unitNorm = normalizeVi(unitFilter)

  const targetStaff = staffRows.filter((s) => {
    if (staffKwNorm) {
      const hay = normalizeVi(`${s.ten} ${s.ma_nhan_su || ""}`)
      if (!hay.includes(staffKwNorm)) return false
    }
    if (unitNorm) {
      const code = (s.ca_mac_dinh || "").toUpperCase()
      const label = unitLabelByCode.get(code) || code
      if (!normalizeVi(`${code} ${label}`).includes(unitNorm)) return false
    }
    return true
  })

  const targetStaffIds = targetStaff.map((s) => s.id)
  if (targetStaffIds.length === 0) {
    return {
      toolName: "query_attendance_summary",
      modelResponse: {
        scope: strictlyPersonal ? "personal" : "all",
        period: { from_date: fromDate, to_date: toDate },
        summary: { staff_count: 0, total_records: 0 },
        staff_summary: [],
      },
      cards: [],
      quickActions: [{ type: "link", label: "Mở module Chấm công", href: "/dashboard/attendance" }],
    }
  }

  // Bước 2: Nạp attendance_records & phiếu điểm danh ca (để đếm số ca đêm)
  const records: AttendanceRecordDbRow[] = []
  for (let i = 0; i < targetStaffIds.length; i += CHUNK) {
    const chunk = targetStaffIds.slice(i, i + CHUNK)
    const part = await fetchAllPaginated<AttendanceRecordDbRow>(() =>
      sb
        .from("attendance_records")
        .select("id, staff_id, ngay, trang_thai, nguon, xep_loai, ly_do, dung_phep_thuong")
        .eq("factory_id", fid)
        .in("staff_id", chunk)
        .gte("ngay", fromDate)
        .lte("ngay", toDate)
        .order("ngay", { ascending: true })
        .order("id", { ascending: true }),
    )
    records.push(...part)
  }

  const sheets = await fetchAllPaginated<AttendanceDailySheetDbRow>(() =>
    sb
      .from("attendance_daily_sheets")
      .select("id, ngay, day_chuyen, ma_phieu, trang_thai")
      .eq("factory_id", fid)
      .gte("ngay", fromDate)
      .lte("ngay", toDate),
  ).catch(() => [] as AttendanceDailySheetDbRow[])

  const sheetIds = sheets.map((s) => s.id)
  const sectionById = new Map<string, AttendanceSectionDbRow>()
  const nightDaysByStaff = new Map<string, Set<string>>()
  const sheetDateById = new Map<string, string>()
  for (const s of sheets) sheetDateById.set(s.id, s.ngay)

  if (sheetIds.length > 0) {
    for (let i = 0; i < sheetIds.length; i += CHUNK) {
      const sChunk = sheetIds.slice(i, i + CHUNK)
      const [secs, lines] = await Promise.all([
        fetchAllPaginated<AttendanceSectionDbRow>(() =>
          sb
            .from("attendance_sheet_sections")
            .select("*")
            .eq("factory_id", fid)
            .in("sheet_id", sChunk),
        ).catch(() => [] as AttendanceSectionDbRow[]),
        fetchAllPaginated<AttendanceLineDbRow>(() =>
          sb
            .from("attendance_sheet_lines")
            .select("*")
            .eq("factory_id", fid)
            .in("sheet_id", sChunk),
        ).catch(() => [] as AttendanceLineDbRow[]),
      ])
      for (const sec of secs) sectionById.set(sec.id, sec)
      const allowedSet = new Set(targetStaffIds)
      for (const ln of lines) {
        if (!allowedSet.has(ln.staff_id)) continue
        const sec = sectionById.get(ln.section_id)
        if (isNightShiftLine(ln, sec)) {
          const day = sheetDateById.get(ln.sheet_id) || ln.sheet_id
          const set = nightDaysByStaff.get(ln.staff_id) || new Set<string>()
          set.add(day)
          nightDaysByStaff.set(ln.staff_id, set)
        }
      }
    }
  }

  // Bước 3: Tổng hợp theo từng nhân sự
  type StaffAttendanceAgg = {
    staffId: string
    ten: string
    maNhanSu: string
    loaiNhanSu: string
    unitLabel: string
    coMat: number
    xepLoaiA: number
    xepLoaiB: number
    nghiTua: number
    nghiCoPhep: number
    dungPhepThuong: number
    nghiKhongPhep: number
    caDem: number
  }

  const aggByStaff = new Map<string, StaffAttendanceAgg>()
  for (const s of targetStaff) {
    const code = (s.ca_mac_dinh || "").toUpperCase()
    aggByStaff.set(s.id, {
      staffId: s.id,
      ten: s.ten,
      maNhanSu: (s.ma_nhan_su || "").trim(),
      loaiNhanSu: s.loai_nhan_su === "cong_nhan" ? "Công nhân" : "Nhân viên",
      unitLabel: code ? unitLabelByCode.get(code) || code : "",
      coMat: 0,
      xepLoaiA: 0,
      xepLoaiB: 0,
      nghiTua: 0,
      nghiCoPhep: 0,
      dungPhepThuong: 0,
      nghiKhongPhep: 0,
      caDem: nightDaysByStaff.get(s.id)?.size || 0,
    })
  }

  for (const r of records) {
    const a = aggByStaff.get(r.staff_id)
    if (!a) continue
    if (r.trang_thai === "co_mat") {
      a.coMat += 1
      if (r.xep_loai === "B") a.xepLoaiB += 1
      else a.xepLoaiA += 1
    } else if (r.trang_thai === "nghi_tua") {
      a.nghiTua += 1
    } else if (r.trang_thai === "nghi_co_phep") {
      a.nghiCoPhep += 1
      if (r.dung_phep_thuong) a.dungPhepThuong += 1
    } else if (r.trang_thai === "nghi_khong_phep") {
      a.nghiKhongPhep += 1
    }
  }

  const staffSummary = Array.from(aggByStaff.values())
    .filter((a) => strictlyPersonal || a.coMat + a.nghiTua + a.nghiCoPhep + a.nghiKhongPhep + a.caDem > 0)
    .sort((a, b) => b.coMat - a.coMat || a.ten.localeCompare(b.ten))

  const totals = {
    staff_count: staffSummary.length,
    total_co_mat: staffSummary.reduce((s, a) => s + a.coMat, 0),
    total_xep_loai_a: staffSummary.reduce((s, a) => s + a.xepLoaiA, 0),
    total_xep_loai_b: staffSummary.reduce((s, a) => s + a.xepLoaiB, 0),
    total_nghi_tua: staffSummary.reduce((s, a) => s + a.nghiTua, 0),
    total_nghi_co_phep: staffSummary.reduce((s, a) => s + a.nghiCoPhep, 0),
    total_dung_phep_thuong: staffSummary.reduce((s, a) => s + a.dungPhepThuong, 0),
    total_nghi_khong_phep: staffSummary.reduce((s, a) => s + a.nghiKhongPhep, 0),
    total_ca_dem: staffSummary.reduce((s, a) => s + a.caDem, 0),
    month_closed: Boolean(monthCloses.data),
  }

  const cards: AssistantCard[] = []
  if (staffSummary.length > 0) {
    const items: AssistantCardItem[] = staffSummary.slice(0, 15).map((a) => ({
      id: a.staffId,
      code: a.maNhanSu || a.unitLabel || a.loaiNhanSu,
      title: `${a.ten} — ${a.coMat} công (${a.xepLoaiA}A / ${a.xepLoaiB}B)`,
      subtitle: [
        a.caDem > 0 ? `Ca đêm: ${a.caDem}` : "",
        a.nghiTua > 0 ? `Nghỉ tua: ${a.nghiTua}` : "",
        a.nghiCoPhep > 0 ? `Nghỉ phép: ${a.nghiCoPhep}${a.dungPhepThuong > 0 ? ` (${a.dungPhepThuong} phép thưởng)` : ""}` : "",
        a.nghiKhongPhep > 0 ? `Không phép: ${a.nghiKhongPhep}` : "",
      ]
        .filter(Boolean)
        .join(" · ") || "Đi làm đủ trong kỳ",
      department: a.unitLabel || a.loaiNhanSu,
      statusLabel: totals.month_closed ? "Đã chốt công" : "Đang mở",
      statusTone: totals.month_closed ? "info" : "valid",
      href: "/dashboard/attendance",
    }))
    cards.push({
      id: "attendance-summary",
      title: strictlyPersonal ? "Bảng chấm công của tôi" : "Tổng hợp chấm công",
      kpiLabel: `${fmtDateShort(fromDate)} – ${fmtDateShort(toDate)} · ${totals.total_co_mat} công · ${totals.total_ca_dem} ca đêm`,
      totalCount: staffSummary.length,
      items,
      moreHref: "/dashboard/attendance",
      moreLabel: "Mở module Chấm công",
    })
  }

  let excelAction: AssistantExcelAction | null = null
  if (wantsExcel && staffSummary.length > 0) {
    const sumCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "ma", header: "Mã NS", width: 12, align: "center" },
      { key: "ten", header: "Họ và tên", width: 24 },
      { key: "loai", header: "Loại NS", width: 12, align: "center" },
      { key: "don_vi", header: "Ca / Tổ", width: 18 },
      { key: "co_mat", header: "Có mặt", width: 10, align: "right", numFmt: "#,##0" },
      { key: "loai_a", header: "Loại A", width: 9, align: "right", numFmt: "#,##0" },
      { key: "loai_b", header: "Loại B", width: 9, align: "right", numFmt: "#,##0" },
      { key: "ca_dem", header: "Ca đêm", width: 10, align: "right", numFmt: "#,##0" },
      { key: "nghi_tua", header: "Nghỉ tua", width: 10, align: "right", numFmt: "#,##0" },
      { key: "nghi_phep", header: "Nghỉ phép", width: 11, align: "right", numFmt: "#,##0" },
      { key: "phep_thuong", header: "Dùng phép thưởng", width: 15, align: "right", numFmt: "#,##0" },
      { key: "khong_phep", header: "Không phép", width: 12, align: "right", numFmt: "#,##0" },
    ]
    const staffNameById = new Map(targetStaff.map((s) => [s.id, s.ten]))
    const detailCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "ngay", header: "Ngày", width: 12, align: "center" },
      { key: "ten", header: "Họ và tên", width: 24 },
      { key: "trang_thai", header: "Trạng thái", width: 16, align: "center" },
      { key: "xep_loai", header: "Xếp loại", width: 10, align: "center" },
      { key: "phep_thuong", header: "Phép thưởng", width: 13, align: "center" },
      { key: "ly_do", header: "Lý do / Ghi chú", width: 28 },
    ]

    const fileSuffix = sanitizeFileSegment(`${fromDate}_${toDate}`)
    excelAction = buildSignedExcelAction(ctx, {
      label: `Xuất Excel bảng chấm công (${staffSummary.length} nhân sự)`,
      spec: {
        fileName: `Cham_cong_${fileSuffix}.xlsx`,
        sheets: [
          {
            name: "Tong hop cong",
            title: "TỔNG HỢP CHẤM CÔNG",
            subtitle: `Kỳ ${fmtDateShort(fromDate)} – ${fmtDateShort(toDate)} · ${staffSummary.length} nhân sự`,
            columns: sumCols,
            rows: staffSummary.map((a, i) => ({
              stt: i + 1,
              ma: a.maNhanSu,
              ten: a.ten,
              loai: a.loaiNhanSu,
              don_vi: a.unitLabel,
              co_mat: a.coMat,
              loai_a: a.xepLoaiA,
              loai_b: a.xepLoaiB,
              ca_dem: a.caDem,
              nghi_tua: a.nghiTua,
              nghi_phep: a.nghiCoPhep,
              phep_thuong: a.dungPhepThuong,
              khong_phep: a.nghiKhongPhep,
            })),
            totalsRow: {
              stt: "",
              ten: "TỔNG CỘNG",
              co_mat: totals.total_co_mat,
              loai_a: totals.total_xep_loai_a,
              loai_b: totals.total_xep_loai_b,
              ca_dem: totals.total_ca_dem,
              nghi_tua: totals.total_nghi_tua,
              nghi_phep: totals.total_nghi_co_phep,
              phep_thuong: totals.total_dung_phep_thuong,
              khong_phep: totals.total_nghi_khong_phep,
            },
          },
          {
            name: "Chi tiet ngay cong",
            title: "CHI TIẾT NGÀY CÔNG",
            subtitle: `${records.length} bản ghi chấm công`,
            columns: detailCols,
            rows: records.map((r, i) => ({
              stt: i + 1,
              ngay: fmtDateShort(r.ngay),
              ten: staffNameById.get(r.staff_id) || "",
              trang_thai: ATTENDANCE_STATUS[r.trang_thai]?.label || r.trang_thai,
              xep_loai: r.xep_loai || "",
              phep_thuong: r.dung_phep_thuong ? "Có" : "",
              ly_do: r.ly_do || "",
            })),
          },
        ],
      },
    })
  }

  return {
    toolName: "query_attendance_summary",
    modelResponse: {
      scope: strictlyPersonal ? "personal" : "all",
      privacy_note:
        !ctx.canAttendanceAll && requestedStaffKw
          ? "Bạn không có quyền xem chấm công toàn nhà máy nên hệ thống chỉ trả dữ liệu chấm công của chính bạn."
          : null,
      period: { from_date: fromDate, to_date: toDate },
      summary: totals,
      staff_summary: staffSummary.slice(0, 25),
      excel_exported: Boolean(excelAction),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở module Chấm công", href: "/dashboard/attendance" }],
  }
}

// ─── Tool 2: query_attendance_leave ──────────────────────────────────────────

async function handleQueryAttendanceLeave(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canAttendanceView) {
    return {
      toolName: "query_attendance_leave",
      modelResponse: { error: "Bạn không có quyền xem phân hệ Chấm công (attendance.view)." },
      cards: [],
      quickActions: [],
    }
  }

  const todayVN = getTodayVN()
  const currentYear = Number.parseInt(todayVN.slice(0, 4), 10)
  const rawYear = Number(args.year)
  const year = Number.isInteger(rawYear) && rawYear >= 2020 && rawYear <= 2100 ? rawYear : currentYear
  const requestedStaffKw = sanitizeStr(args.staff_keyword, 80)
  const strictlyPersonal = !ctx.canAttendanceAll || sanitizeBool(args.only_mine)

  const sb = getSupabaseAdmin()
  const fid = ctx.actor.factoryId

  const staffRows = strictlyPersonal
    ? await fetchAllPaginated<StaffRow>(() =>
        sb
          .from("maintenance_staff")
          .select("*")
          .eq("factory_id", fid)
          .eq("profile_id", ctx.actor.userId),
      )
    : await fetchAllPaginated<StaffRow>(() =>
        sb
          .from("maintenance_staff")
          .select("*")
          .eq("factory_id", fid)
          .order("ten", { ascending: true }),
      )

  if (strictlyPersonal && staffRows.length === 0) {
    return {
      toolName: "query_attendance_leave",
      modelResponse: {
        scope: "personal",
        year,
        error: "Tài khoản của bạn chưa được liên kết với hồ sơ nhân sự (maintenance_staff.profile_id).",
      },
      cards: [],
      quickActions: [{ type: "link", label: "Mở sổ phép thưởng", href: "/dashboard/attendance" }],
    }
  }

  const staffKwNorm = !strictlyPersonal ? normalizeVi(requestedStaffKw) : ""
  const targetStaff = staffRows.filter((s) => {
    if (!staffKwNorm) return true
    return normalizeVi(`${s.ten} ${s.ma_nhan_su || ""}`).includes(staffKwNorm)
  })
  const targetIds = targetStaff.map((s) => s.id)

  const ledgerRows: AttendanceLeaveLedgerDbRow[] = []
  const leaveRecords: AttendanceRecordDbRow[] = []

  for (let i = 0; i < targetIds.length; i += CHUNK) {
    const chunk = targetIds.slice(i, i + CHUNK)
    const [led, recs] = await Promise.all([
      fetchAllPaginated<AttendanceLeaveLedgerDbRow>(() =>
        sb
          .from("attendance_leave_ledger")
          .select("id, staff_id, nam, loai, so_ngay, chuoi_key, hieu_luc_tu, ly_do, created_at")
          .eq("factory_id", fid)
          .eq("nam", year)
          .in("staff_id", chunk)
          .order("created_at", { ascending: true }),
      ).catch(() => [] as AttendanceLeaveLedgerDbRow[]),
      fetchAllPaginated<AttendanceRecordDbRow>(() =>
        sb
          .from("attendance_records")
          .select("id, staff_id, ngay, trang_thai, nguon, xep_loai, ly_do, dung_phep_thuong")
          .eq("factory_id", fid)
          .in("staff_id", chunk)
          .in("trang_thai", ["nghi_co_phep", "nghi_khong_phep"])
          .gte("ngay", `${year}-01-01`)
          .lte("ngay", `${year}-12-31`)
          .order("ngay", { ascending: false }),
      ),
    ])
    ledgerRows.push(...led)
    leaveRecords.push(...recs)
  }

  const ledgerByStaff = new Map<string, AttendanceLeaveLedgerDbRow[]>()
  for (const l of ledgerRows) {
    const arr = ledgerByStaff.get(l.staff_id) || []
    arr.push(l)
    ledgerByStaff.set(l.staff_id, arr)
  }
  const leavesByStaff = new Map<string, AttendanceRecordDbRow[]>()
  for (const r of leaveRecords) {
    const arr = leavesByStaff.get(r.staff_id) || []
    arr.push(r)
    leavesByStaff.set(r.staff_id, arr)
  }

  const summaries = targetStaff
    .map((s) => {
      const led = ledgerByStaff.get(s.id) || []
      const lvs = leavesByStaff.get(s.id) || []
      const tichLuy = led.filter((x) => x.loai === "tich_luy").reduce((acc, x) => acc + x.so_ngay, 0)
      const thuHoi = led.filter((x) => x.loai === "thu_hoi").reduce((acc, x) => acc + x.so_ngay, 0)
      const dieuChinh = led.filter((x) => x.loai === "dieu_chinh").reduce((acc, x) => acc + x.so_ngay, 0)
      const tongPhepThuong = led.reduce((acc, x) => acc + x.so_ngay, 0)
      const daDungPhepThuong = lvs.filter((r) => Boolean(r.dung_phep_thuong)).length
      const conLai = tongPhepThuong - daDungPhepThuong
      const nghiCoPhep = lvs.filter((r) => r.trang_thai === "nghi_co_phep").length
      const nghiKhongPhep = lvs.filter((r) => r.trang_thai === "nghi_khong_phep").length

      return {
        staff_id: s.id,
        ten: s.ten,
        ma_nhan_su: s.ma_nhan_su || null,
        quoc_tich: s.quoc_tich || null,
        du_dieu_kien_phep_thuong: (s.loai_nhan_su || "nhan_vien") === "nhan_vien" && s.quoc_tich === "VN",
        phep_thuong_tich_luy: tichLuy,
        phep_thuong_thu_hoi: thuHoi,
        phep_thuong_dieu_chinh: dieuChinh,
        tong_phep_thuong: tongPhepThuong,
        da_dung_phep_thuong: daDungPhepThuong,
        phep_thuong_con_lai: conLai,
        nghi_co_phep: nghiCoPhep,
        nghi_khong_phep: nghiKhongPhep,
        lich_su_nghi_gan_nhat: lvs.slice(0, 10).map((r) => ({
          ngay: fmtDateShort(r.ngay),
          loai: ATTENDANCE_STATUS[r.trang_thai]?.label || r.trang_thai,
          dung_phep_thuong: Boolean(r.dung_phep_thuong),
          ly_do: r.ly_do || null,
        })),
      }
    })
    .filter((x) => strictlyPersonal || x.tong_phep_thuong !== 0 || x.nghi_co_phep > 0 || x.nghi_khong_phep > 0)

  const cards: AssistantCard[] = []
  if (summaries.length > 0) {
    cards.push({
      id: "attendance-leave-summary",
      title: strictlyPersonal ? `Sổ phép & lịch sử nghỉ năm ${year} (Của tôi)` : `Sổ phép thưởng & ngày nghỉ năm ${year}`,
      kpiLabel: `${summaries.length} nhân sự`,
      totalCount: summaries.length,
      items: summaries.slice(0, 15).map((x) => ({
        id: x.staff_id,
        code: x.ma_nhan_su || `Năm ${year}`,
        title: `${x.ten} — Phép thưởng còn: ${x.phep_thuong_con_lai} ngày`,
        subtitle: `Tích lũy/cấp: ${x.tong_phep_thuong} · Đã dùng PT: ${x.da_dung_phep_thuong} · Nghỉ có phép: ${x.nghi_co_phep} · Không phép: ${x.nghi_khong_phep}`,
        statusLabel: x.phep_thuong_con_lai < 0 ? "Âm phép" : `Còn ${x.phep_thuong_con_lai} ngày`,
        statusTone: x.phep_thuong_con_lai < 0 ? "danger" : x.phep_thuong_con_lai > 0 ? "valid" : "draft",
        href: "/dashboard/attendance",
      })),
      moreHref: "/dashboard/attendance",
      moreLabel: "Mở module Chấm công",
    })
  }

  return {
    toolName: "query_attendance_leave",
    modelResponse: {
      scope: strictlyPersonal ? "personal" : "all",
      year,
      privacy_note:
        !ctx.canAttendanceAll && requestedStaffKw
          ? "Bạn không có quyền xem sổ phép của người khác nên hệ thống chỉ trả thông tin của chính bạn."
          : null,
      total_staff: summaries.length,
      leave_summaries: summaries.slice(0, 25),
    },
    cards,
    quickActions: [{ type: "link", label: "Mở module Chấm công", href: "/dashboard/attendance" }],
  }
}

// ─── KPI Shared Helpers ──────────────────────────────────────────────────────

type ProfileMini = {
  id: string
  full_name: string | null
  username: string | null
  department_id: string | null
  department: string | null
}

async function loadFactoryProfiles(factoryId: string): Promise<Map<string, ProfileMini>> {
  const sb = getSupabaseAdmin()
  const rows = await fetchAllPaginated<ProfileMini>(() =>
    sb
      .from("profiles")
      .select("id, full_name, username, department_id, department")
      .eq("factory_id", factoryId),
  )
  return new Map(rows.map((p) => [p.id, p]))
}

function getUserDeptCode(
  profile: ProfileMini | undefined,
  ctx: AssistantActorContext,
): string {
  if (!profile) return ""
  if (profile.department_id) {
    const d = ctx.departments.find((x) => x.id === profile.department_id)
    if (d) return d.code
  }
  if (profile.department) {
    return resolveDepartmentFilter(profile.department, ctx.departments) || profile.department
  }
  return ""
}

function profileDisplayName(p: ProfileMini | undefined): string {
  if (!p) return "—"
  return (p.full_name || p.username || "—").trim()
}

// ─── Tool 3: query_kpi_tasks ─────────────────────────────────────────────────

type KpiTaskDbRow = {
  id: string
  ma_cong_viec: string | null
  tieu_de: string
  mo_ta: string | null
  nguoi_giao_id: string
  ngay_giao: string
  han_hoan_thanh: string
  da_chuyen_giao: boolean | null
  trang_thai: string
}

type KpiTaskMemberDbRow = {
  task_id: string
  user_id: string
  tien_do: number
  tien_do_nghiem_thu: number | null
  da_nop_luc: string | null
  is_active: boolean
}

type Kpi5sEvalDbRow = {
  id: string
  tuan_bat_dau: string
  nguoi_don_id: string
  ket_qua: string
}

async function handleQueryKpiTasks(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canKpiView) {
    return {
      toolName: "query_kpi_tasks",
      modelResponse: { error: "Bạn không có quyền xem phân hệ Công việc & KPI (kpi.view)." },
      cards: [],
      quickActions: [],
    }
  }

  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)
  const rawStatus = sanitizeStr(args.status, 30)
  const statusFilter = VALID_KPI_TASK_STATUS.has(rawStatus) ? rawStatus : ""
  const deptRaw = sanitizeStr(args.department, 60)
  const deptCode = resolveDepartmentFilter(deptRaw, ctx.departments)
  const assigneeKw = sanitizeStr(args.assignee_keyword, 80)
  const onlyMine = sanitizeBool(args.only_mine)
  const onlyOverdue = sanitizeBool(args.only_overdue)
  const wantsExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const fid = ctx.actor.factoryId
  const uid = ctx.actor.userId
  const leaderDept = ctx.viewer.leaderDeptCode || null
  const canSeeAll = ctx.canKpiViewAll && !onlyMine

  const [profilesById, tasks, members, evals5s] = await Promise.all([
    loadFactoryProfiles(fid),
    fetchAllPaginated<KpiTaskDbRow>(() => {
      let q = sb
        .from("kpi_tasks")
        .select("id, ma_cong_viec, tieu_de, mo_ta, nguoi_giao_id, ngay_giao, han_hoan_thanh, da_chuyen_giao, trang_thai")
        .eq("factory_id", fid)
        .order("han_hoan_thanh", { ascending: true })
        .order("id", { ascending: true })
      if (statusFilter) q = q.eq("trang_thai", statusFilter)
      return q
    }),
    fetchAllPaginated<KpiTaskMemberDbRow>(() =>
      sb
        .from("kpi_task_members")
        .select("task_id, user_id, tien_do, tien_do_nghiem_thu, da_nop_luc, is_active")
        .eq("factory_id", fid)
        .eq("is_active", true),
    ),
    fromDate && toDate
      ? fetchAllPaginated<Kpi5sEvalDbRow>(() =>
          sb
            .from("kpi_5s_evaluations")
            .select("id, tuan_bat_dau, nguoi_don_id, ket_qua")
            .eq("factory_id", fid)
            .gte("tuan_bat_dau", fromDate)
            .lte("tuan_bat_dau", toDate),
        ).catch(() => [] as Kpi5sEvalDbRow[])
      : Promise.resolve([] as Kpi5sEvalDbRow[]),
  ])

  const membersByTask = new Map<string, KpiTaskMemberDbRow[]>()
  for (const m of members) {
    const arr = membersByTask.get(m.task_id) || []
    arr.push(m)
    membersByTask.set(m.task_id, arr)
  }

  const nowMs = Date.now()
  const assigneeNorm = normalizeVi(assigneeKw)

  type EnrichedTask = {
    task: KpiTaskDbRow
    members: KpiTaskMemberDbRow[]
    assignerName: string
    assigneeNames: string[]
    deptCodes: string[]
    isOverdue: boolean
    avgProgress: number
  }

  const matched: EnrichedTask[] = []
  for (const t of tasks) {
    const taskMembers = membersByTask.get(t.id) || []
    const involvedUserIds = [t.nguoi_giao_id, ...taskMembers.map((m) => m.user_id)]
    const deptCodes = [...new Set(involvedUserIds.map((id) => getUserDeptCode(profilesById.get(id), ctx)).filter(Boolean))]

    // Strict Privacy Parity
    if (!canSeeAll) {
      const isMine = t.nguoi_giao_id === uid || taskMembers.some((m) => m.user_id === uid)
      const isLeaderScope = !onlyMine && Boolean(leaderDept) && deptCodes.includes(leaderDept!)
      if (!isMine && !isLeaderScope) continue
    }

    // Lọc khoảng ngày: khớp ngay_giao HOẶC ngày của han_hoan_thanh
    const ngayGiao = (t.ngay_giao || "").slice(0, 10)
    const hanDay = (t.han_hoan_thanh || "").slice(0, 10)
    if (fromDate && ngayGiao < fromDate && hanDay < fromDate) continue
    if (toDate && ngayGiao > toDate && hanDay > toDate) continue

    const isDoneOrCancel = t.trang_thai === "hoan_thanh" || t.trang_thai === "huy"
    const hanMs = Date.parse(t.han_hoan_thanh)
    const isOverdue = !isDoneOrCancel && Number.isFinite(hanMs) && hanMs < nowMs
    if (onlyOverdue && !isOverdue) continue

    if (deptCode && !deptCodes.includes(deptCode)) continue

    const assigneeNames = taskMembers.map((m) => profileDisplayName(profilesById.get(m.user_id)))
    if (assigneeNorm) {
      const hay = normalizeVi(assigneeNames.join(" "))
      if (!hay.includes(assigneeNorm)) continue
    }

    const avgProgress =
      taskMembers.length > 0
        ? round2(
            taskMembers.reduce((s, m) => s + (m.tien_do_nghiem_thu ?? m.tien_do), 0) / taskMembers.length,
          )
        : 0

    matched.push({
      task: t,
      members: taskMembers,
      assignerName: profileDisplayName(profilesById.get(t.nguoi_giao_id)),
      assigneeNames,
      deptCodes,
      isOverdue,
      avgProgress,
    })
  }

  // Ưu tiên quá hạn lên trước
  matched.sort((a, b) => {
    const ovDiff = (b.isOverdue ? 1 : 0) - (a.isOverdue ? 1 : 0)
    if (ovDiff !== 0) return ovDiff
    return a.task.han_hoan_thanh.localeCompare(b.task.han_hoan_thanh)
  })

  const byStatus: Record<string, number> = {}
  for (const m of matched) byStatus[m.task.trang_thai] = (byStatus[m.task.trang_thai] || 0) + 1
  const overdueCount = matched.filter((m) => m.isOverdue).length

  // Tóm tắt 5S trong phạm vi quyền
  const visible5s = evals5s.filter((e) => {
    if (canSeeAll) return true
    if (e.nguoi_don_id === uid) return true
    if (!onlyMine && leaderDept && getUserDeptCode(profilesById.get(e.nguoi_don_id), ctx) === leaderDept) return true
    return false
  })

  const cards: AssistantCard[] = []
  if (matched.length > 0) {
    cards.push({
      id: "kpi-tasks",
      title: onlyOverdue ? "Công việc KPI đang quá hạn" : onlyMine || !canSeeAll ? "Công việc KPI của tôi" : "Danh sách công việc KPI",
      kpiLabel: `${matched.length} công việc${overdueCount > 0 ? ` · ${overdueCount} quá hạn` : ""}`,
      totalCount: matched.length,
      items: matched.slice(0, 15).map((m) => {
        const stMeta = KPI_TASK_STATUS[m.task.trang_thai] || { label: m.task.trang_thai, tone: "draft" as StatusTone }
        const extraBadges: Array<{ label: string; tone?: StatusTone }> = [
          { label: `${m.avgProgress}%`, tone: m.avgProgress >= 100 ? "valid" : "info" },
        ]
        if (m.isOverdue) extraBadges.push({ label: "Quá hạn", tone: "danger" })
        return {
          id: m.task.id,
          code: m.task.ma_cong_viec || fmtDateShort(m.task.ngay_giao),
          title: m.task.tieu_de,
          subtitle: `Phụ trách: ${m.assigneeNames.join(", ") || "—"} · Hạn: ${fmtDateShort(m.task.han_hoan_thanh)} · Giao: ${m.assignerName}`,
          department: m.deptCodes[0] || null,
          date: fmtDateShort(m.task.han_hoan_thanh),
          statusLabel: stMeta.label,
          statusTone: stMeta.tone,
          href: `/dashboard/kpi/tasks/${m.task.id}`,
          extraBadges,
        }
      }),
      moreHref: "/dashboard/kpi/tasks",
      moreLabel: "Mở danh sách Công việc KPI",
    })
  }

  let excelAction: AssistantExcelAction | null = null
  if (wantsExcel && matched.length > 0) {
    const taskCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "ma", header: "Mã CV", width: 14, align: "center" },
      { key: "tieu_de", header: "Tiêu đề công việc", width: 32 },
      { key: "phong_ban", header: "Phòng ban", width: 12, align: "center" },
      { key: "nguoi_giao", header: "Người giao", width: 20 },
      { key: "phu_trach", header: "Người phụ trách", width: 24 },
      { key: "ngay_giao", header: "Ngày giao", width: 12, align: "center" },
      { key: "han", header: "Hạn hoàn thành", width: 14, align: "center" },
      { key: "tien_do", header: "Tiến độ (%)", width: 12, align: "right", numFmt: "0" },
      { key: "trang_thai", header: "Trạng thái", width: 16, align: "center" },
      { key: "qua_han", header: "Quá hạn", width: 11, align: "center" },
    ]
    const memberCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "ma", header: "Mã CV", width: 14, align: "center" },
      { key: "tieu_de", header: "Tiêu đề công việc", width: 30 },
      { key: "nhan_vien", header: "Người phụ trách", width: 22 },
      { key: "tien_do", header: "Tự báo cáo (%)", width: 14, align: "right", numFmt: "0" },
      { key: "nghiem_thu", header: "Nghiệm thu (%)", width: 14, align: "right", numFmt: "0" },
      { key: "ngay_nop", header: "Ngày nộp", width: 13, align: "center" },
      { key: "han", header: "Hạn hoàn thành", width: 13, align: "center" },
    ]
    const memberRows: Array<Record<string, string | number | null>> = []
    let mIdx = 1
    for (const item of matched) {
      for (const mem of item.members) {
        memberRows.push({
          stt: mIdx++,
          ma: item.task.ma_cong_viec || "",
          tieu_de: item.task.tieu_de,
          nhan_vien: profileDisplayName(profilesById.get(mem.user_id)),
          tien_do: mem.tien_do,
          nghiem_thu: mem.tien_do_nghiem_thu,
          ngay_nop: mem.da_nop_luc ? fmtDateShort(mem.da_nop_luc) : "",
          han: fmtDateShort(item.task.han_hoan_thanh),
        })
      }
    }

    const fileSuffix = sanitizeFileSegment([fromDate, toDate, deptCode, statusFilter].filter(Boolean).join("_") || "Tat_ca")
    excelAction = buildSignedExcelAction(ctx, {
      label: `Xuất Excel công việc KPI (${matched.length} việc)`,
      spec: {
        fileName: `Cong_viec_KPI_${fileSuffix}.xlsx`,
        sheets: [
          {
            name: "Tong hop cong viec",
            title: "DANH SÁCH CÔNG VIỆC KPI",
            subtitle: `${matched.length} công việc · Quá hạn: ${overdueCount}`,
            columns: taskCols,
            rows: matched.map((m, i) => ({
              stt: i + 1,
              ma: m.task.ma_cong_viec || "",
              tieu_de: m.task.tieu_de,
              phong_ban: m.deptCodes.join(", "),
              nguoi_giao: m.assignerName,
              phu_trach: m.assigneeNames.join(", "),
              ngay_giao: fmtDateShort(m.task.ngay_giao),
              han: fmtDateShort(m.task.han_hoan_thanh),
              tien_do: m.avgProgress,
              trang_thai: KPI_TASK_STATUS[m.task.trang_thai]?.label || m.task.trang_thai,
              qua_han: m.isOverdue ? "Quá hạn" : "",
            })),
          },
          {
            name: "Chi tiet phu trach",
            title: "CHI TIẾT TIẾN ĐỘ THEO NGƯỜI PHỤ TRÁCH",
            subtitle: `${memberRows.length} lượt phân công`,
            columns: memberCols,
            rows: memberRows,
          },
        ],
      },
    })
  }

  return {
    toolName: "query_kpi_tasks",
    modelResponse: {
      scope: canSeeAll ? "all" : leaderDept && !onlyMine ? `leader:${leaderDept}` : "personal",
      filters: {
        from_date: fromDate || null,
        to_date: toDate || null,
        status: statusFilter || null,
        department: deptCode,
        assignee_keyword: assigneeKw || null,
        only_overdue: onlyOverdue,
      },
      summary: {
        total_tasks: matched.length,
        overdue_tasks: overdueCount,
        by_status: byStatus,
        ...(visible5s.length > 0
          ? {
              evals_5s_total: visible5s.length,
              evals_5s_dat: visible5s.filter((e) => e.ket_qua === "dat").length,
              evals_5s_khong_dat: visible5s.filter((e) => e.ket_qua === "khong_dat").length,
            }
          : {}),
      },
      tasks_sample: matched.slice(0, 25).map((m) => ({
        ma: m.task.ma_cong_viec,
        tieu_de: m.task.tieu_de,
        nguoi_giao: m.assignerName,
        phu_trach: m.assigneeNames,
        ngay_giao: fmtDateShort(m.task.ngay_giao),
        han_hoan_thanh: fmtDateShort(m.task.han_hoan_thanh),
        tien_do: m.avgProgress,
        trang_thai: KPI_TASK_STATUS[m.task.trang_thai]?.label || m.task.trang_thai,
        is_overdue: m.isOverdue,
      })),
      excel_exported: Boolean(excelAction),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở Công việc KPI", href: "/dashboard/kpi/tasks" }],
  }
}

// ─── Tool 4: query_kpi_scores ────────────────────────────────────────────────

type KpiMonthlyScoreDbRow = {
  id: string
  user_id: string
  nam: number
  thang: number
  diem_hoan_thanh: number | null
  diem_dung_han: number | null
  diem_5s: number | null
  diem_chuyen_mon: number | null
  he_so_chuyen_can: number | null
  so_ngay_co_cham: number | null
  diem_tong: number | null
  trang_thai: string
  khoa_luc: string | null
}

type KpiScoreAdjDbRow = {
  id: string
  monthly_score_id: string
  ly_do: string
  diem_truoc: number | null
  diem_sau: number | null
  created_at: string
}

type KpiAppealDbRow = {
  id: string
  monthly_score_id: string | null
  nguoi_khieu_nai_id: string
  noi_dung: string
  trang_thai: string
  phan_hoi: string | null
  created_at: string
}

async function handleQueryKpiScores(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canKpiView) {
    return {
      toolName: "query_kpi_scores",
      modelResponse: { error: "Bạn không có quyền xem phân hệ Công việc & KPI (kpi.view)." },
      cards: [],
      quickActions: [],
    }
  }

  const todayVN = getTodayVN()
  const rawMonth = sanitizeStr(args.month, 10)
  const ym = MONTH_RE.test(rawMonth) ? rawMonth : todayVN.slice(0, 7)
  const { from, to, year, month } = monthRange(ym)

  const deptCode = resolveDepartmentFilter(sanitizeStr(args.department, 60), ctx.departments)
  const staffKw = sanitizeStr(args.staff_keyword, 80)
  const onlyMine = sanitizeBool(args.only_mine)
  const wantsExcel = sanitizeBool(args.wants_export_excel)

  const uid = ctx.actor.userId
  const leaderDept = ctx.viewer.leaderDeptCode || null
  const canSeeAll = ctx.canKpiViewAll && !onlyMine

  const sb = getSupabaseAdmin()
  const fid = ctx.actor.factoryId

  const [profilesById, rawScores, dailyEvals] = await Promise.all([
    loadFactoryProfiles(fid),
    fetchAllPaginated<KpiMonthlyScoreDbRow>(() =>
      sb
        .from("kpi_monthly_scores")
        .select(
          "id, user_id, nam, thang, diem_hoan_thanh, diem_dung_han, diem_5s, diem_chuyen_mon, he_so_chuyen_can, so_ngay_co_cham, diem_tong, trang_thai, khoa_luc",
        )
        .eq("factory_id", fid)
        .eq("nam", year)
        .eq("thang", month)
        .order("diem_tong", { ascending: false }),
    ),
    fetchAllPaginated<{ user_id: string; ngay: string; loai: string }>(() =>
      sb
        .from("kpi_daily_evaluations")
        .select("user_id, ngay, loai")
        .eq("factory_id", fid)
        .gte("ngay", from)
        .lte("ngay", to),
    ).catch(() => [] as Array<{ user_id: string; ngay: string; loai: string }>),
  ])

  const kwNorm = normalizeVi(staffKw)

  const filteredScores = rawScores.filter((s) => {
    const p = profilesById.get(s.user_id)
    const uDept = getUserDeptCode(p, ctx)

    // Strict Privacy Parity
    if (!canSeeAll) {
      const isMine = s.user_id === uid
      const isLeaderScope = !onlyMine && Boolean(leaderDept) && uDept === leaderDept
      if (!isMine && !isLeaderScope) return false
    }

    if (deptCode && uDept !== deptCode) return false
    if (kwNorm && !normalizeVi(profileDisplayName(p)).includes(kwNorm)) return false
    return true
  })

  const scoreIds = filteredScores.map((s) => s.id)
  const userIds = filteredScores.map((s) => s.user_id)

  const adjustments: KpiScoreAdjDbRow[] = []
  const appeals: KpiAppealDbRow[] = []
  for (let i = 0; i < scoreIds.length; i += CHUNK) {
    const chunk = scoreIds.slice(i, i + CHUNK)
    const adjPart = await fetchAllPaginated<KpiScoreAdjDbRow>(() =>
      sb
        .from("kpi_score_adjustments")
        .select("id, monthly_score_id, ly_do, diem_truoc, diem_sau, created_at")
        .eq("factory_id", fid)
        .in("monthly_score_id", chunk)
        .order("created_at", { ascending: false }),
    ).catch(() => [] as KpiScoreAdjDbRow[])
    adjustments.push(...adjPart)
  }
  for (let i = 0; i < userIds.length; i += CHUNK) {
    const chunk = userIds.slice(i, i + CHUNK)
    const appPart = await fetchAllPaginated<KpiAppealDbRow>(() =>
      sb
        .from("kpi_appeals")
        .select("id, monthly_score_id, nguoi_khieu_nai_id, noi_dung, trang_thai, phan_hoi, created_at")
        .eq("factory_id", fid)
        .in("nguoi_khieu_nai_id", chunk)
        .gte("created_at", `${from}T00:00:00Z`)
        .lte("created_at", `${to}T23:59:59Z`)
        .order("created_at", { ascending: false }),
    ).catch(() => [] as KpiAppealDbRow[])
    appeals.push(...appPart)
  }

  const adjByScoreId = new Map<string, KpiScoreAdjDbRow[]>()
  for (const a of adjustments) {
    const arr = adjByScoreId.get(a.monthly_score_id) || []
    arr.push(a)
    adjByScoreId.set(a.monthly_score_id, arr)
  }

  const dailyDaysByUser = new Map<string, Set<string>>()
  for (const d of dailyEvals) {
    if (d.loai !== "chinh") continue
    const set = dailyDaysByUser.get(d.user_id) || new Set<string>()
    set.add(d.ngay)
    dailyDaysByUser.set(d.user_id, set)
  }

  const avgTotal =
    filteredScores.length > 0
      ? round2(filteredScores.reduce((s, r) => s + Number(r.diem_tong || 0), 0) / filteredScores.length)
      : 0

  const cards: AssistantCard[] = []
  if (filteredScores.length > 0) {
    cards.push({
      id: "kpi-monthly-scores",
      title: !canSeeAll && !leaderDept ? `Điểm KPI tháng ${month}/${year} của tôi` : `Bảng điểm KPI tháng ${month}/${year}`,
      kpiLabel: `${filteredScores.length} nhân sự · TB: ${avgTotal} điểm`,
      totalCount: filteredScores.length,
      items: filteredScores.slice(0, 15).map((s) => {
        const p = profilesById.get(s.user_id)
        const stMeta = KPI_SCORE_STATUS[s.trang_thai] || { label: s.trang_thai, tone: "draft" as StatusTone }
        const adjs = adjByScoreId.get(s.id) || []
        const extraBadges: Array<{ label: string; tone?: StatusTone }> = []
        if (adjs.length > 0) extraBadges.push({ label: `${adjs.length} điều chỉnh`, tone: "warn" })
        return {
          id: s.id,
          code: getUserDeptCode(p, ctx) || `T${month}/${year}`,
          title: `${profileDisplayName(p)} — ${s.diem_tong != null ? round2(Number(s.diem_tong)) : "—"} điểm`,
          subtitle: `HT: ${s.diem_hoan_thanh ?? "—"} · ĐH: ${s.diem_dung_han ?? "—"} · 5S: ${s.diem_5s ?? "—"} · CM: ${s.diem_chuyen_mon ?? "—"} · HSCC: ${s.he_so_chuyen_can ?? "—"} (${s.so_ngay_co_cham ?? dailyDaysByUser.get(s.user_id)?.size ?? 0} ngày)`,
          statusLabel: stMeta.label,
          statusTone: stMeta.tone,
          href: "/dashboard/kpi/scores",
          extraBadges,
        }
      }),
      moreHref: "/dashboard/kpi/scores",
      moreLabel: "Mở Bảng điểm KPI",
    })
  }

  let excelAction: AssistantExcelAction | null = null
  if (wantsExcel && filteredScores.length > 0) {
    const scoreCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "nhan_vien", header: "Họ và tên", width: 24 },
      { key: "phong_ban", header: "Phòng ban", width: 12, align: "center" },
      { key: "hoan_thanh", header: "Hoàn thành (A)", width: 14, align: "right", numFmt: "0.00" },
      { key: "dung_han", header: "Đúng hạn (B)", width: 13, align: "right", numFmt: "0.00" },
      { key: "diem_5s", header: "5S (C)", width: 10, align: "right", numFmt: "0.00" },
      { key: "chuyen_mon", header: "Chuyên môn (D)", width: 15, align: "right", numFmt: "0.00" },
      { key: "ngay_cham", header: "Ngày có chấm", width: 13, align: "right", numFmt: "#,##0" },
      { key: "he_so_cc", header: "HS chuyên cần", width: 14, align: "right", numFmt: "0.00" },
      { key: "diem_tong", header: "Tổng điểm KPI", width: 15, align: "right", numFmt: "0.00" },
      { key: "trang_thai", header: "Trạng thái", width: 13, align: "center" },
    ]
    const adjCols: ExcelColumnSpec[] = [
      { key: "stt", header: "STT", width: 6, align: "center" },
      { key: "ngay", header: "Ngày", width: 12, align: "center" },
      { key: "loai", header: "Loại", width: 14, align: "center" },
      { key: "nhan_vien", header: "Nhân sự", width: 22 },
      { key: "noi_dung", header: "Lý do / Nội dung", width: 34 },
      { key: "chi_tiet", header: "Trước → Sau / Trạng thái", width: 24 },
    ]

    const scoreOwnerById = new Map(filteredScores.map((s) => [s.id, profileDisplayName(profilesById.get(s.user_id))]))
    const logRows: Array<Record<string, string | number | null>> = []
    let lIdx = 1
    for (const a of adjustments) {
      logRows.push({
        stt: lIdx++,
        ngay: fmtDateShort(a.created_at),
        loai: "Điều chỉnh điểm",
        nhan_vien: scoreOwnerById.get(a.monthly_score_id) || "",
        noi_dung: a.ly_do,
        chi_tiet: `${a.diem_truoc ?? "—"} → ${a.diem_sau ?? "—"}`,
      })
    }
    for (const ap of appeals) {
      logRows.push({
        stt: lIdx++,
        ngay: fmtDateShort(ap.created_at),
        loai: "Khiếu nại",
        nhan_vien: profileDisplayName(profilesById.get(ap.nguoi_khieu_nai_id)),
        noi_dung: ap.noi_dung,
        chi_tiet: KPI_APPEAL_STATUS[ap.trang_thai]?.label || ap.trang_thai,
      })
    }

    excelAction = buildSignedExcelAction(ctx, {
      label: `Xuất Excel điểm KPI tháng ${month}/${year} (${filteredScores.length} người)`,
      spec: {
        fileName: `Diem_KPI_${year}_${String(month).padStart(2, "0")}.xlsx`,
        sheets: [
          {
            name: "Bang diem KPI",
            title: `BẢNG ĐIỂM KPI THÁNG ${month}/${year}`,
            subtitle: `${filteredScores.length} nhân sự · Điểm TB: ${avgTotal}`,
            columns: scoreCols,
            rows: filteredScores.map((s, i) => {
              const p = profilesById.get(s.user_id)
              return {
                stt: i + 1,
                nhan_vien: profileDisplayName(p),
                phong_ban: getUserDeptCode(p, ctx),
                hoan_thanh: s.diem_hoan_thanh != null ? round2(Number(s.diem_hoan_thanh)) : null,
                dung_han: s.diem_dung_han != null ? round2(Number(s.diem_dung_han)) : null,
                diem_5s: s.diem_5s != null ? round2(Number(s.diem_5s)) : null,
                chuyen_mon: s.diem_chuyen_mon != null ? round2(Number(s.diem_chuyen_mon)) : null,
                ngay_cham: s.so_ngay_co_cham ?? dailyDaysByUser.get(s.user_id)?.size ?? 0,
                he_so_cc: s.he_so_chuyen_can != null ? round2(Number(s.he_so_chuyen_can)) : null,
                diem_tong: s.diem_tong != null ? round2(Number(s.diem_tong)) : null,
                trang_thai: KPI_SCORE_STATUS[s.trang_thai]?.label || s.trang_thai,
              }
            }),
          },
          {
            name: "Dieu chinh va khieu nai",
            title: "LỊCH SỬ ĐIỀU CHỈNH ĐIỂM & KHIẾU NẠI",
            subtitle: `${logRows.length} bản ghi`,
            columns: adjCols,
            rows: logRows,
          },
        ],
      },
    })
  }

  return {
    toolName: "query_kpi_scores",
    modelResponse: {
      scope: canSeeAll ? "all" : leaderDept && !onlyMine ? `leader:${leaderDept}` : "personal",
      privacy_note:
        !canSeeAll && staffKw
          ? "Bạn không có quyền xem bảng điểm KPI toàn nhà máy nên hệ thống chỉ trả kết quả trong phạm vi quyền của bạn."
          : null,
      period: { month: ym, year, month_num: month },
      summary: {
        staff_count: filteredScores.length,
        avg_diem_tong: avgTotal,
        locked_count: filteredScores.filter((s) => s.trang_thai === "da_khoa").length,
        adjustments_count: adjustments.length,
        appeals_count: appeals.length,
      },
      scores: filteredScores.slice(0, 25).map((s) => {
        const p = profilesById.get(s.user_id)
        return {
          nhan_vien: profileDisplayName(p),
          phong_ban: getUserDeptCode(p, ctx) || null,
          diem_hoan_thanh: s.diem_hoan_thanh,
          diem_dung_han: s.diem_dung_han,
          diem_5s: s.diem_5s,
          diem_chuyen_mon: s.diem_chuyen_mon,
          so_ngay_co_cham: s.so_ngay_co_cham ?? dailyDaysByUser.get(s.user_id)?.size ?? 0,
          he_so_chuyen_can: s.he_so_chuyen_can,
          diem_tong: s.diem_tong,
          trang_thai: KPI_SCORE_STATUS[s.trang_thai]?.label || s.trang_thai,
          dieu_chinh_count: (adjByScoreId.get(s.id) || []).length,
        }
      }),
      excel_exported: Boolean(excelAction),
    },
    cards,
    excelAction,
    quickActions: [{ type: "link", label: "Mở Bảng điểm KPI", href: "/dashboard/kpi/scores" }],
  }
}

// ─── Dispatcher ──────────────────────────────────────────────────────────────

export async function executeHrKpiTool(
  ctx: AssistantActorContext,
  toolName: string,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  switch (toolName) {
    case "query_attendance_summary":
      return handleQueryAttendanceSummary(ctx, args)
    case "query_attendance_leave":
      return handleQueryAttendanceLeave(ctx, args)
    case "query_kpi_tasks":
      return handleQueryKpiTasks(ctx, args)
    case "query_kpi_scores":
      return handleQueryKpiScores(ctx, args)
    default:
      return {
        toolName,
        modelResponse: { error: `Công cụ Chấm công/KPI không tồn tại: ${toolName}` },
        cards: [],
        quickActions: [],
      }
  }
}
