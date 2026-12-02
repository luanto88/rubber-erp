// A2 (chốt 2026-11-26): phải điểm danh Ca trước khi quét thành phẩm. Server-only (service role).
// "Đã điểm danh" = phiếu điểm danh của Ca này (ngày + dây chuyền) có ít nhất 1 dòng người.
// Chỉ áp cho mã ca là đơn vị loại "ca" trong attendance_units; bảng chưa có / lỗi ⇒ không áp (không chặn nhầm).

import { getSupabaseAdmin } from "@/lib/supabase-admin"

export type ShiftAttendanceStatus = {
  /** false = không áp điều kiện (ca không phải đơn vị Ca, hoặc chưa dùng module Chấm công). */
  applies: boolean
  /** Đã điểm danh ở ít nhất 1 dây chuyền trong danh sách hỏi (hoặc bất kỳ dây chuyền nếu không truyền). */
  taken: boolean
  /** Dây chuyền đã có điểm danh. */
  dayChuyens: string[]
  /** 20261235 — dây chuyền mà Ca này đã "Báo nghỉ" ⇒ chặn quét thành phẩm (kể cả Tổ phân ca có dòng Cả ngày). */
  offDayChuyens?: string[]
  /** Lý do báo nghỉ (phần đầu tiên). */
  offReason?: string | null
}

export async function shiftAttendanceStatus(
  factoryId: string,
  ngay: string,
  ca: string,
  dayChuyens: string[] = [],
): Promise<ShiftAttendanceStatus> {
  const none: ShiftAttendanceStatus = { applies: false, taken: true, dayChuyens: [] }
  if (!factoryId || !ngay || !ca) return none
  const sb = getSupabaseAdmin()
  const { data: unit, error: unitErr } = await sb
    .from("attendance_units")
    .select("code, loai")
    .eq("factory_id", factoryId)
    .eq("code", ca)
    .maybeSingle()
  if (unitErr || !unit || unit.loai !== "ca") return none

  let q = sb.from("attendance_daily_sheets").select("id, day_chuyen").eq("factory_id", factoryId).eq("ngay", ngay)
  if (dayChuyens.length > 0) q = q.in("day_chuyen", dayChuyens)
  const { data: sheets, error: shErr } = await q
  if (shErr) return none
  const sheetList = (sheets || []) as { id: string; day_chuyen: string }[]
  if (sheetList.length === 0) return { applies: true, taken: false, dayChuyens: [] }

  // Sửa 2026-11-29: ngoài phiếu Ca, phân công của Tổ PHÂN CA (vd Tổ cơ điện – bảo trì – xe nâng) cho đúng ca này
  // (hoặc "Cả ngày") cũng tính là đã điểm danh — chỉ cần đã chọn nhân sự & lưu, KHÔNG cần Gửi.
  const { data: phanCaUnits } = await sb
    .from("attendance_units")
    .select("code")
    .eq("factory_id", factoryId)
    .eq("loai", "to")
    .eq("phan_ca", true)
  const phanCaCodes = ((phanCaUnits || []) as { code: string }[]).map((u) => u.code)

  const { data: secs, error: secErr } = await sb
    .from("attendance_sheet_sections")
    // "*" để vẫn chạy khi migration 20261235 (nghi_ly_do) chưa chạy.
    .select("*")
    .in("sheet_id", sheetList.map((s) => s.id))
    .eq("loai", "ca_san_xuat")
    .in("ca", [ca, ...phanCaCodes])
  if (secErr) return none
  const secAll = (secs || []) as { id: string; sheet_id: string; ca: string; trang_thai: string; nghi_ly_do?: string | null }[]
  const dcOfSheet = new Map(sheetList.map((s) => [s.id, s.day_chuyen]))
  const offSecs = secAll.filter((s) => s.ca === ca && s.trang_thai === "nghi")
  const offDayChuyens = Array.from(new Set(offSecs.map((s) => dcOfSheet.get(s.sheet_id) || ""))).filter(Boolean)
  const offReason = offSecs[0]?.nghi_ly_do ?? null
  const secList = secAll.filter((s) => !offDayChuyens.includes(dcOfSheet.get(s.sheet_id) || ""))
  if (secList.length === 0) return { applies: true, taken: false, dayChuyens: [], offDayChuyens, offReason }

  const { data: lines, error: lnErr } = await sb
    .from("attendance_sheet_lines")
    .select("section_id, ca_phan_cong")
    .in("section_id", secList.map((s) => s.id))
    .limit(5000)
  if (lnErr) return none
  const caOfSec = new Map(secList.map((s) => [s.id, s.ca]))
  const withLines = new Set(
    ((lines || []) as { section_id: string; ca_phan_cong: string | null }[])
      .filter((l) => caOfSec.get(l.section_id) === ca || l.ca_phan_cong === ca || l.ca_phan_cong === "CA_NGAY")
      .map((l) => l.section_id),
  )
  const done = Array.from(new Set(secList.filter((s) => withLines.has(s.id)).map((s) => dcOfSheet.get(s.sheet_id) || ""))).filter(Boolean)
  return { applies: true, taken: done.length > 0, dayChuyens: done, offDayChuyens, offReason }
}
