// Phạm vi xem chấm công theo quyền (GĐ2, 2026-11-30) — phải khớp SQL `attendance_can_view_all` / `attendance_can_view_staff`
// (migration 20261228): admin | approve | close_month ⇒ toàn nhà máy; mark | mark_all ⇒ chỉ đơn vị (phòng ban) của mình.

import { hasPermission, type SessionUser } from "@/lib/auth"

/** Xem toàn nhà máy (Bảng công, Thi đua năm, Sổ phép mọi người). */
export function attendanceViewsAllFactory(user: SessionUser | null): boolean {
  if (!user) return false
  return user.role === "admin" || hasPermission(user, "attendance.approve") || hasPermission(user, "attendance.close_month")
}

/** Xem được bảng tổng hợp (Bảng công / Thi đua năm): toàn nhà máy hoặc người chấm công cả đơn vị. */
export function attendanceCanSeeUnitReports(user: SessionUser | null): boolean {
  return attendanceViewsAllFactory(user) || (!!user && hasPermission(user, "attendance.mark_all"))
}

/**
 * Phòng ban giới hạn danh sách: `undefined` = không giới hạn (toàn nhà máy); `null` = người dùng chưa có phòng ban
 * (không thấy ai); chuỗi = id phòng ban của hồ sơ nhân sự liên kết tài khoản.
 */
export function attendanceScopeDepartment(
  user: SessionUser | null,
  staff: ReadonlyArray<{ profile_id: string | null; department_id: string | null }>,
): string | null | undefined {
  if (attendanceViewsAllFactory(user)) return undefined
  const me = user ? staff.find((s) => s.profile_id === user.id && s.department_id) : undefined
  return me?.department_id ?? null
}
