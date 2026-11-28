// C8 B2 — Phân tích thao tác (hàm THUẦN): dồn cuối tháng, nhập trễ. Chỉ CẢNH BÁO, không trừ điểm. Rule 31 mục C8.
// Dữ liệu từ RPC attendance_activity_analysis (migration 20261227): 1 dòng / (người, ngày thao tác, nguồn).

import { monthDays } from "./calendar"

export type ActivityAggRow = {
  profile_id: string
  ho_ten: string
  staff_id: string | null
  loai_nhan_su: string
  department_id: string | null
  ngay: string
  nguon: string
  so_thao_tac: number
  so_co_ngay_nv: number
  tre_1: number
  tre_3: number
  tong_tre: number
}

/** Số ngày cuối tháng xét "dồn việc". */
export const LAST_DAYS_WINDOW = 5
/** Cảnh báo khi ≥ 40% thao tác rơi vào 5 ngày cuối tháng (chỉ xét người có ≥ 10 thao tác trong tháng). */
export const LAST_DAYS_WARN_PCT = 40
export const LAST_DAYS_MIN_ACTIONS = 10
/** Cảnh báo khi ≥ 10% chứng từ nhập trễ ≥ 3 ngày (chỉ xét người có ≥ 5 chứng từ có ngày nghiệp vụ). */
export const LATE3_WARN_PCT = 10
export const LATE_MIN_DOCS = 5

export type SourceStat = { nguon: string; soThaoTac: number; coNgayNv: number; tre1: number; tre3: number; tongTre: number }

export type PersonActivity = {
  profileId: string
  hoTen: string
  staffId: string | null
  loai: string
  departmentId: string | null
  soThaoTac: number
  soNgay: number
  cuoiThang: number
  /** % thao tác trong 5 ngày cuối tháng — null khi tháng chưa hết. */
  pctCuoiThang: number | null
  coNgayNv: number
  tre1: number
  tre3: number
  tongTre: number
  /** Trễ trung bình (ngày) trên chứng từ có ngày nghiệp vụ. */
  treTb: number | null
  /** % chứng từ trễ ≥ 3 ngày. */
  pctTre3: number | null
  nguonChinh: string | null
  bySource: SourceStat[]
  byDay: Map<string, number>
  warnCuoiThang: boolean
  warnTre: boolean
}

export function isMonthOver(month: string, today: string): boolean {
  const days = monthDays(month)
  return days[days.length - 1] < today
}

export function summarizeActivity(rows: ActivityAggRow[], month: string, today: string): PersonActivity[] {
  const days = monthDays(month)
  const lastDays = new Set(days.slice(-LAST_DAYS_WINDOW))
  const over = isMonthOver(month, today)
  const by = new Map<string, ActivityAggRow[]>()
  for (const r of rows) {
    const list = by.get(r.profile_id)
    if (list) list.push(r)
    else by.set(r.profile_id, [r])
  }
  const out: PersonActivity[] = []
  for (const [profileId, list] of by) {
    const src = new Map<string, SourceStat>()
    const byDay = new Map<string, number>()
    let soThaoTac = 0, cuoiThang = 0, coNgayNv = 0, tre1 = 0, tre3 = 0, tongTre = 0
    for (const r of list) {
      soThaoTac += r.so_thao_tac
      coNgayNv += r.so_co_ngay_nv
      tre1 += r.tre_1
      tre3 += r.tre_3
      tongTre += r.tong_tre
      if (lastDays.has(r.ngay)) cuoiThang += r.so_thao_tac
      byDay.set(r.ngay, (byDay.get(r.ngay) ?? 0) + r.so_thao_tac)
      const s = src.get(r.nguon) ?? { nguon: r.nguon, soThaoTac: 0, coNgayNv: 0, tre1: 0, tre3: 0, tongTre: 0 }
      s.soThaoTac += r.so_thao_tac
      s.coNgayNv += r.so_co_ngay_nv
      s.tre1 += r.tre_1
      s.tre3 += r.tre_3
      s.tongTre += r.tong_tre
      src.set(r.nguon, s)
    }
    const bySource = [...src.values()].sort((a, b) => b.soThaoTac - a.soThaoTac)
    const pctCuoiThang = over && soThaoTac > 0 ? (cuoiThang / soThaoTac) * 100 : null
    const pctTre3 = coNgayNv > 0 ? (tre3 / coNgayNv) * 100 : null
    out.push({
      profileId,
      hoTen: list[0].ho_ten,
      staffId: list[0].staff_id,
      loai: list[0].loai_nhan_su,
      departmentId: list[0].department_id,
      soThaoTac,
      soNgay: byDay.size,
      cuoiThang,
      pctCuoiThang,
      coNgayNv,
      tre1,
      tre3,
      tongTre,
      treTb: coNgayNv > 0 ? tongTre / coNgayNv : null,
      pctTre3,
      nguonChinh: bySource[0]?.nguon ?? null,
      bySource,
      byDay,
      warnCuoiThang: pctCuoiThang !== null && soThaoTac >= LAST_DAYS_MIN_ACTIONS && pctCuoiThang >= LAST_DAYS_WARN_PCT,
      warnTre: pctTre3 !== null && coNgayNv >= LATE_MIN_DOCS && pctTre3 >= LATE3_WARN_PCT,
    })
  }
  return out.sort((a, b) => Number(b.warnCuoiThang || b.warnTre) - Number(a.warnCuoiThang || a.warnTre) || b.soThaoTac - a.soThaoTac)
}

export function fmtPct(v: number | null): string {
  return v === null ? "—" : `${Math.round(v)}%`
}

export function fmtDays(v: number | null): string {
  return v === null ? "—" : v.toFixed(1).replace(".", ",")
}
