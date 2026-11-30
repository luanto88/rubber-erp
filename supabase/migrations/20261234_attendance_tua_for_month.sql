-- ============================================================
-- GĐ7 kế hoạch khắc phục (2026-11-30): cột "Chuẩn" Lịch công / Bảng công theo TUA CHUẨN THÁNG giống KPI.
-- Trước đây client luôn dùng 6 vì bảng kpi_attendance_month_config / kpi_score_weights chỉ đọc được với kpi.view.
--
-- RPC trả tua chuẩn của tháng: 1 dòng group_id NULL (người không có nhóm chính) + 1 dòng / nhóm nhân sự.
-- Thứ tự tra Y HỆT kpi_attendance_summary_internal (20261224, CTE `w`):
--   tháng của nhóm → tháng chung → trọng số nhóm → trọng số chung → 6.
-- Công chuẩn ở client = greatest(1, số ngày lịch − tua_chuan) (khớp cong_chuan của SQL KPI).
--
-- CHẠY TAY trong Supabase SQL Editor TRƯỚC khi deploy code (chưa chạy ⇒ client dùng 6 như cũ). Idempotent.
-- ============================================================

create or replace function public.attendance_tua_for_month(p_factory_id uuid, p_nam int, p_thang int)
returns table (group_id uuid, tua_chuan int, nguon text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_m0 date := make_date(p_nam, p_thang, 1);
begin
  if p_factory_id is distinct from public.current_profile_factory_id() then
    raise exception 'Không đúng nhà máy';
  end if;
  if not (public.current_profile_is_admin()
          or public.current_profile_has_permission('attendance.view')
          or public.current_profile_has_permission('attendance.mark')
          or public.current_profile_has_permission('attendance.mark_all')
          or public.current_profile_has_permission('attendance.approve')
          or public.current_profile_has_permission('attendance.close_month')) then
    raise exception 'Không có quyền xem chấm công';
  end if;

  return query
  with grp as (
    select null::uuid as gid
    union all
    select pg.id from public.personnel_groups pg where pg.factory_id = p_factory_id
  )
  select grp.gid,
    coalesce(mg.so_ngay_nghi_tua_chuan, mc.so_ngay_nghi_tua_chuan,
             wg.so_ngay_nghi_tua_chuan, wd.so_ngay_nghi_tua_chuan, 6)::int,
    case
      when mg.id is not null then 'thang_nhom'
      when mc.id is not null then 'thang_chung'
      when wg.so_ngay_nghi_tua_chuan is not null then 'trong_so_nhom'
      when wd.so_ngay_nghi_tua_chuan is not null then 'trong_so_chung'
      else 'mac_dinh' end
  from grp
  left join public.kpi_score_weights wg
    on grp.gid is not null and wg.factory_id = p_factory_id and wg.group_id = grp.gid
  left join public.kpi_score_weights wd on wd.factory_id = p_factory_id and wd.group_id is null
  left join public.kpi_attendance_month_config mg
    on grp.gid is not null and mg.factory_id = p_factory_id and mg.group_id = grp.gid and mg.thang = v_m0
  left join public.kpi_attendance_month_config mc
    on mc.factory_id = p_factory_id and mc.group_id is null and mc.thang = v_m0;
end;
$$;

revoke all on function public.attendance_tua_for_month(uuid, int, int) from public;
grant execute on function public.attendance_tua_for_month(uuid, int, int) to authenticated;

-- Kiểm tra: select * from public.attendance_tua_for_month('<factory_id>', 2026, 11);
