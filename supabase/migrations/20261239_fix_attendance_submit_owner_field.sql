-- ============================================================
-- 2026-12-04 — Hotfix attendance_submit_section:
--   `v_sec` (từ attendance_lock_section_for_edit) chỉ trả 5 cột
--   (section_id, sheet_id, factory_id, ngay, trang_thai) — không có `truc_ca_user_id`.
--   Truy cập `v_sec.truc_ca_user_id` ở 20261238 gây lỗi runtime:
--     record "v_sec" has no field "truc_ca_user_id"
--   Sửa: lấy `sec.truc_ca_user_id` trong câu `select ... into v_unit` và kiểm tra
--   an toàn khi `v_unit.truc_ca_user_id is null` ⇒ `v_owner_has_line := false`.
-- Idempotent. Chạy trên Supabase SQL Editor trước khi dùng.
-- ============================================================

create or replace function public.attendance_submit_section(p_section_id uuid)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_sec record;
  v_info record;
  v_n int;
  v_missing text;
  v_unit record;
  v_is_admin boolean := public.current_profile_is_admin();
  v_my_cas text[];
  v_ids uuid[];
  v_left int;
  v_owner_has_line boolean;
begin
  if v_uid is null then raise exception 'Chưa đăng nhập.'; end if;
  select * into v_sec from public.attendance_lock_section_for_edit(p_section_id);
  select u.khung_mac_dinh, coalesce(u.phan_ca, false) as phan_ca, coalesce(u.loai, 'ca') as loai, sec.truc_ca_user_id into v_unit
    from public.attendance_sheet_sections sec
    left join public.attendance_units u on u.factory_id = sec.factory_id and u.code = sec.ca
    where sec.id = p_section_id;
  v_my_cas := public.attendance_my_ca_codes(v_sec.factory_id);

  select coalesce(array_agg(l.id), '{}') into v_ids
    from public.attendance_sheet_lines l
    where l.section_id = p_section_id
      and (v_unit.loai <> 'to' or public.attendance_line_editable(
            l.lap_boi, l.gui_luc, l.chot_ca, l.ca_phan_cong, v_uid, v_my_cas, v_is_admin, v_sec.trang_thai, v_unit.phan_ca));
  select count(*) into v_n from public.attendance_sheet_lines where section_id = p_section_id;
  if v_n = 0 then raise exception 'Phiếu chưa có người nào — giao việc trước khi gửi.'; end if;
  if v_unit.loai = 'to' and cardinality(v_ids) = 0 and exists (
       select 1 from public.attendance_sheet_lines l where l.section_id = p_section_id and l.gui_luc is null) then
    raise exception 'Bạn không có phân công nào cần gửi — phần còn lại do người khác giao, chờ họ gửi.';
  end if;

  select string_agg(ms.ten, ', ') into v_missing
    from public.attendance_sheet_lines l join public.maintenance_staff ms on ms.id = l.staff_id
    where l.id = any(v_ids) and l.diem_danh = 'vang' and l.vang_loai is null;
  if v_missing is not null then raise exception 'Chọn có phép / không phép cho: %.', v_missing; end if;
  if v_unit.khung_mac_dinh is not null then
    select string_agg(coalesce(mt.ten, nullif(l.thay_the_ten, ''), ms.ten), ', ') into v_missing
      from public.attendance_sheet_lines l
      join public.maintenance_staff ms on ms.id = l.staff_id
      left join public.maintenance_staff mt on mt.id = l.thay_the_staff_id
      where l.id = any(v_ids)
        and coalesce(array_length(l.cong_viec_ids, 1), 0) > 0
        and (l.gio_bd is null or l.gio_kt is null);
    if v_missing is not null then raise exception 'Chưa có giờ làm cho: %.', v_missing; end if;
  end if;
  select string_agg(distinct coalesce(mt.ten, nullif(l.thay_the_ten, ''), ms.ten) || ' (' || j.ten || ')', ', ') into v_missing
    from public.attendance_sheet_lines l
    join public.maintenance_staff ms on ms.id = l.staff_id
    left join public.maintenance_staff mt on mt.id = l.thay_the_staff_id
    join public.attendance_job_types j
      on j.id = any(case when coalesce(array_length(l.cong_viec_ids, 1), 0) > 0 then l.cong_viec_ids
                         when l.cong_viec_id is not null then array[l.cong_viec_id] else '{}'::uuid[] end)
    where l.id = any(v_ids)
      and nullif(trim(coalesce(j.loai_xe, '')), '') is not null
      and l.vehicle_id is null
      and (l.diem_danh = 'co' or l.thay_the_staff_id is not null or nullif(trim(coalesce(l.thay_the_ten, '')), '') is not null);
  if v_missing is not null then raise exception 'Chưa chọn xe cho: %.', v_missing; end if;
  if v_unit.phan_ca then
    select string_agg(ms.ten, ', ') into v_missing
      from public.attendance_sheet_lines l join public.maintenance_staff ms on ms.id = l.staff_id
      where l.id = any(v_ids) and l.ca_phan_cong is null
        and (l.diem_danh = 'vang' or coalesce(array_length(l.cong_viec_ids, 1), 0) > 0);
    if v_missing is not null then raise exception 'Chưa chọn ca cho: %.', v_missing; end if;
  end if;

  -- Nếu người đang đứng tên truc_ca_user_id không hề giao dòng nào ⇒ gán lại đúng người thực gửi.
  if v_unit.truc_ca_user_id is null then
    v_owner_has_line := false;
  else
    select exists (
      select 1 from public.attendance_sheet_lines l
      where l.section_id = p_section_id and l.lap_boi = v_unit.truc_ca_user_id
    ) into v_owner_has_line;
  end if;
  if not v_owner_has_line then
    update public.attendance_sheet_sections
      set truc_ca_user_id = v_uid,
          truc_ca_staff_id = (select ms.id from public.maintenance_staff ms where ms.profile_id = v_uid and ms.factory_id = v_sec.factory_id limit 1)
      where id = p_section_id;
  end if;

  if v_unit.loai = 'to' then
    update public.attendance_sheet_lines l set
      gui_luc = now(), gui_boi = v_uid,
      chot_ca = v_unit.phan_ca and l.ca_phan_cong is not null and l.ca_phan_cong = any(v_my_cas)
      where l.id = any(v_ids);
    select count(*) into v_left
      from public.attendance_sheet_lines l
      where l.section_id = p_section_id and l.gui_luc is null
        and (l.diem_danh = 'vang' or coalesce(array_length(l.cong_viec_ids, 1), 0) > 0);
    if v_left > 0 then
      -- Còn phân công người khác chưa gửi ⇒ phiếu chưa sang văn phòng, xoá gui_luc cũ nếu có.
      update public.attendance_sheet_sections
        set trang_thai = 'dang_lam', gui_luc = null, gui_boi = null
        where id = p_section_id and (trang_thai = 'da_gui' or gui_luc is not null);
      perform public.attendance_recompute_sheet(v_sec.sheet_id);
      return 'mot_phan:' || v_left;
    end if;
  end if;

  update public.attendance_sheet_sections
    set trang_thai = 'da_gui', gui_luc = now(), gui_boi = v_uid, tra_ve_ly_do = null
    where id = p_section_id;
  perform public.attendance_recompute_sheet(v_sec.sheet_id);

  select s.ma_phieu, s.day_chuyen, sec.ca into v_info
    from public.attendance_sheet_sections sec join public.attendance_daily_sheets s on s.id = sec.sheet_id
    where sec.id = p_section_id;
  insert into public.notifications (factory_id, user_id, type, doc_id, doc_type, title, body, link)
  select v_sec.factory_id, p.id, 'diem_danh_cho_duyet', v_sec.sheet_id, 'attendance_sheet',
         'Phiếu điểm danh chờ duyệt',
         v_info.ma_phieu || ' · ' || v_info.day_chuyen || ' · Ca ' || coalesce(v_info.ca, '') || ' (' || v_n || ' người)',
         '/dashboard/attendance/sheet/' || v_sec.sheet_id
  from public.profiles p
  where p.factory_id = v_sec.factory_id and p.status = 'active' and p.id <> v_uid
    and public.attendance_user_has_permission(p.id, 'attendance.approve');
  return 'da_gui';
end $$;

revoke all on function public.attendance_submit_section(uuid) from public, anon;
grant execute on function public.attendance_submit_section(uuid) to authenticated;
