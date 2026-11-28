// C6 Bảng công tháng + Thi đua năm công nhân — hàm THUẦN (client + server). Rule 31 mục C6.

import { lineJobIds, linePerson, type SectionLineLike } from "./section-people"
import { monthDays, type AttendanceRecord } from "./calendar"

export type MonthClose = {
  id: string
  factory_id: string
  nam: number
  thang: number
  trang_thai: "da_chot" | "da_mo"
  chot_boi: string | null
  chot_luc: string
  mo_boi: string | null
  mo_luc: string | null
  ly_do_mo: string | null
  tong_hop: Record<string, number> | null
}

export type MonthCloseLog = {
  id: string
  nam: number
  thang: number
  hanh_dong: "chot" | "mo_lai"
  ly_do: string | null
  nguoi_thuc_hien: string | null
  created_at: string
}

export const MONTH_CLOSE_MIGRATION_HINT = "Chưa có bảng chốt công — chạy migration 20261226_attendance_c6_month_close.sql."

export function monthCloseMissing(message: string): boolean {
  return /attendance_month_close|attendance_month_locked/.test(message) && /does not exist|schema cache|Could not find/i.test(message)
}

/** Lỗi từ trigger khoá tháng ⇒ câu dễ đọc (bỏ tiền tố mã lỗi). */
export function friendlyLockError(message: string): string {
  return message.replace(/^.*ATT_MONTH_LOCKED:\s*/, "")
}

/** Ký hiệu 1 ô ngày công (Excel "Lưới ngày" — khớp Lịch công, thêm P* = dùng phép thưởng). */
export function timesheetSymbol(r: AttendanceRecord | undefined): string {
  if (!r) return ""
  if (r.trang_thai === "co_mat") return r.xep_loai === "B" ? "B" : "+"
  if (r.trang_thai === "nghi_tua") return "T"
  if (r.trang_thai === "nghi_co_phep") return r.dung_phep_thuong ? "P*" : "P"
  return "K"
}

export type TimesheetLine = SectionLineLike & { ngay: string; vehicle_id: string | null }

/** Số ngày làm theo CÔNG VIỆC của từng người (từ dòng phiếu điểm danh ĐÃ DUYỆT). Người thay nhận việc của dòng vắng. */
export function summarizeJobsMonth(lines: TimesheetLine[]): Map<string, Map<string, { days: Set<string>; vehicles: Set<string> }>> {
  const out = new Map<string, Map<string, { days: Set<string>; vehicles: Set<string> }>>()
  for (const l of lines) {
    const p = linePerson(l, () => "")
    if (!p?.staffId) continue
    const jobs = lineJobIds(l)
    if (!jobs.length) continue
    if (!out.has(p.staffId)) out.set(p.staffId, new Map())
    const byJob = out.get(p.staffId)!
    for (const j of jobs) {
      if (!byJob.has(j)) byJob.set(j, { days: new Set(), vehicles: new Set() })
      const e = byJob.get(j)!
      e.days.add(l.ngay)
      if (l.vehicle_id) e.vehicles.add(l.vehicle_id)
    }
  }
  return out
}

export function monthLabel(month: string): string {
  const [y, m] = month.split("-")
  return `${m}/${y}`
}

export function monthKeyOf(nam: number, thang: number): string {
  return `${nam}-${String(thang).padStart(2, "0")}`
}

/** Tháng đã hết (ngày cuối < hôm nay theo giờ nhà máy) — điều kiện chốt công. */
export function isMonthFinished(month: string, today: string): boolean {
  const days = monthDays(month)
  return days[days.length - 1] < today
}

// ── Thi đua năm (chỉ công nhân) ──
export type YearlyRow = {
  staffId: string
  coMat: number
  xepA: number
  xepB: number
  coPhep: number
  khongPhep: number
  chuaGhiNhan: number
  /** %A trên số ngày có mặt (0 khi chưa có mặt ngày nào). */
  pctA: number
}

/** Sắp xếp thi đua: không phép ↑ → có phép ↑ → %A ↓ → có mặt ↓. */
export function compareYearly(a: YearlyRow, b: YearlyRow): number {
  if (a.khongPhep !== b.khongPhep) return a.khongPhep - b.khongPhep
  if (a.coPhep !== b.coPhep) return a.coPhep - b.coPhep
  if (a.pctA !== b.pctA) return b.pctA - a.pctA
  return b.coMat - a.coMat
}

/** Hạng đồng hạng khi bằng nhau cả 3 tiêu chí chính. */
export function rankYearly(rows: YearlyRow[]): Array<YearlyRow & { hang: number }> {
  const sorted = [...rows].sort(compareYearly)
  let hang = 0
  return sorted.map((r, i) => {
    const prev = sorted[i - 1]
    if (!prev || prev.khongPhep !== r.khongPhep || prev.coPhep !== r.coPhep || prev.pctA !== r.pctA) hang = i + 1
    return { ...r, hang }
  })
}
