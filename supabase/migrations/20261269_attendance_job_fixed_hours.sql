-- 2026-12-12 — Việc GIỜ CỐ ĐỊNH ở tổ phân ca (Tổ cơ điện): "Bảo dưỡng máy móc định kỳ" 07:30 – 17:00 (1 ngày / tuần ngưng máy).
-- CHẠY TAY TRƯỚC deploy (sau 20261268). Idempotent.
--   1. attendance_job_types.gio_co_dinh_bd / gio_co_dinh_kt (HH:MM). Seed việc "Bảo dưỡng máy móc định kỳ" = 07:30 – 17:00.
--   2. Tổ phân ca nhận thêm mã ca giả 'HANH_CHINH' (ngoài Ca A/B/C, CA_NGAY): dòng chỉ chứa việc giờ cố định, gio_bd/gio_kt
--      lấy theo việc. Cùng người được giao thêm Ca A/B/C (vd tối trực Ca B 17:00–05:00) — KHÔNG chặn. Chặn: 2 dòng HANH_CHINH
--      cùng người; HANH_CHINH + CA_NGAY (cả ngày 24h). Ai mở được phiếu tổ đều giao được HANH_CHINH (không bị "chỉ ca mình").
--   3. attendance_save_section CHÉP TỪ 20261238 (chỉ sửa 4 chỗ trên). ⚠️ Mọi CREATE OR REPLACE attendance_save_section về sau
--      CHÉP TỪ FILE NÀY. Submit / open / lock không đổi (20261239 / 20261238 / 20261222).

alter table public.attendance_job_types add column if not exists gio_co_dinh_bd text null;
alter table public.attendance_job_types add column if not exists gio_co_dinh_kt text null;
alter table public.attendance_job_types drop constraint if exists attendance_job_types_gio_co_dinh_check;
alter table public.attendance_job_types add constraint attendance_job_types_gio_co_dinh_check check (
  (gio_co_dinh_bd is null and gio_co_dinh_kt is null)
  or (gio_co_dinh_bd ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and gio_co_dinh_kt ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);
comment on column public.attendance_job_types.gio_co_dinh_bd is
  'Giờ bắt đầu cố định (HH:MM) — việc làm giờ hành chính ở tổ phân ca (vd Bảo dưỡng máy móc định kỳ 07:30). NULL = theo ca.';
comment on column public.attendance_job_types.gio_co_dinh_kt is 'Giờ kết thúc cố định (HH:MM), vd 17:00.';

update public.attendance_job_types
set gio_co_dinh_bd = '07:30', gio_co_dinh_kt = '17:00'
where gio_co_dinh_bd is null
  and (lower(ten) like '%bảo dưỡng máy móc định kỳ%' or lower(ten) like '%bao duong may moc dinh ky%');

comment on column public.attendance_sheet_lines.ca_phan_cong is
  'Tổ phân ca: mã đơn vị loại ca (A/B/C), CA_NGAY (cả ngày 24h) hoặc HANH_CHINH (việc giờ cố định). NULL ở đơn vị không phân ca.';

-- ── attendance_save_section (chép 20261238 + HANH_CHINH) ──
create or replace function public.attendance_save_section(p_section_id uuid, p_header jsonb, p_lines jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_sec record;
  v_line jsonb;
  v_staff record;
  v_staff_id uuid;
  v_jobs uuid[];
  v_diem text;
  v_vang text;
  v_xep text;
  v_ly_do_id uuid;
  v_ly_do text;
  v_thay_id uuid;
  v_thay_ten text;
  v_count int := 0;
  v_vt jsonb;
  v_kv record;
  v_pid uuid;
  v_gid uuid;
  v_truong uuid;
  v_khung_mode text;
  v_old_by_id jsonb;
  v_line_id uuid;
  v_giao timestamptz;
  v_bd text;
  v_kt text;
  v_unit record;
  v_is_admin boolean := public.current_profile_is_admin();
  v_is_to boolean;
  v_create_all boolean;
  v_my_cas text[];
  v_ca_valid text[];
  v_ca text;
  v_old public.attendance_sheet_lines%rowtype;
  v_owner uuid;
  v_gui timestamptz;
  v_gui_boi uuid;
  v_chot boolean;
  v_incoming_ids uuid[] := '{}';
  v_vehicle uuid;
  v_dup text;
  v_had_lines boolean := false;
  v_fixed_n int;
  v_jobs_n int;
  v_fixed_bd text;
  v_fixed_kt text;
begin
  if v_uid is null then raise exception 'Chưa đăng nhập.'; end if;
  select * into v_sec from public.attendance_lock_section_for_edit(p_section_id);
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' then raise exception 'Dữ liệu dòng không hợp lệ.'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) > 300 then raise exception 'Tối đa 300 người mỗi phiếu.'; end if;

  select sec.ca, sec.truc_ca_user_id, u.khung_mac_dinh, coalesce(u.loai, 'ca') as loai, coalesce(u.phan_ca, false) as phan_ca
    into v_unit
    from public.attendance_sheet_sections sec
    left join public.attendance_units u on u.factory_id = sec.factory_id and u.code = sec.ca
    where sec.id = p_section_id;
  v_khung_mode := v_unit.khung_mac_dinh;
  v_is_to := v_unit.loai = 'to';
  v_create_all := not v_is_to or v_is_admin
               or public.attendance_can_edit_any_section()
               or v_unit.truc_ca_user_id = v_uid
               or public.attendance_assigned_to(v_sec.factory_id, v_unit.ca);
  v_my_cas := public.attendance_my_ca_codes(v_sec.factory_id);
  if v_unit.phan_ca then
    select coalesce(array_agg(u.code), '{}') || array['CA_NGAY', 'HANH_CHINH'] into v_ca_valid
      from public.attendance_units u where u.factory_id = v_sec.factory_id and u.loai = 'ca' and u.is_active;
  end if;

  update public.attendance_sheet_sections set
    ghi_chu = nullif(btrim(coalesce(p_header ->> 'ghi_chu', '')), '')
  where id = p_section_id;

  if jsonb_typeof(p_header -> 'vi_tri') = 'object' and v_create_all then
    v_vt := '{}'::jsonb;
    for v_kv in select key, value from jsonb_each(p_header -> 'vi_tri') loop
      if v_kv.key not in ('truong', 'pho') then raise exception 'Vị trí không hợp lệ (%).', v_kv.key; end if;
      if jsonb_typeof(v_kv.value) <> 'object' then continue; end if;
      v_pid := nullif(v_kv.value ->> 'staff_id', '')::uuid;
      v_gid := nullif(v_kv.value ->> 'goc_staff_id', '')::uuid;
      if v_pid is not null and not exists (select 1 from public.maintenance_staff ms where ms.id = v_pid and ms.factory_id = v_sec.factory_id) then
        raise exception 'Người giữ vị trí không thuộc nhà máy.';
      end if;
      if v_gid is not null and not exists (select 1 from public.maintenance_staff ms where ms.id = v_gid and ms.factory_id = v_sec.factory_id) then
        raise exception 'Người mặc định của vị trí không thuộc nhà máy.';
      end if;
      v_vt := v_vt || jsonb_build_object(v_kv.key, jsonb_build_object('staff_id', v_pid, 'goc_staff_id', v_gid));
    end loop;
    v_truong := nullif(v_vt -> 'truong' ->> 'staff_id', '')::uuid;
    update public.attendance_sheet_sections set
      vi_tri = v_vt,
      to_truong_staff_id = v_truong,
      to_pho_staff_id = nullif(v_vt -> 'pho' ->> 'staff_id', '')::uuid,
      ca_truong_ten = coalesce((select ms.ten from public.maintenance_staff ms where ms.id = v_truong), ca_truong_ten)
    where id = p_section_id;
  end if;

  drop table if exists _att_old_lines;
  create temp table _att_old_lines on commit drop as
    select * from public.attendance_sheet_lines where section_id = p_section_id;
  select exists (select 1 from _att_old_lines) into v_had_lines;
  select coalesce(jsonb_object_agg(l.id::text, l.giao_luc) filter (where l.giao_luc is not null), '{}'::jsonb)
    into v_old_by_id from _att_old_lines l;

  delete from public.attendance_sheet_lines where section_id = p_section_id;

  for v_line in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    v_staff_id := nullif(v_line ->> 'staff_id', '')::uuid;
    if v_staff_id is null then continue; end if;
    select ms.id, ms.ten, ms.ngay_vao_lam, ms.ngay_nghi_viec into v_staff
      from public.maintenance_staff ms where ms.id = v_staff_id and ms.factory_id = v_sec.factory_id;
    if not found then raise exception 'Nhân sự không thuộc nhà máy.'; end if;

    v_line_id := coalesce(nullif(v_line ->> 'id', '')::uuid, gen_random_uuid());
    v_old := null;
    select o.* into v_old from _att_old_lines o where o.id = v_line_id;

    select coalesce(array_agg(distinct x::uuid), '{}') into v_jobs
      from jsonb_array_elements_text(case when jsonb_typeof(v_line -> 'cong_viec_ids') = 'array' then v_line -> 'cong_viec_ids' else '[]'::jsonb end) x;
    v_vehicle := nullif(v_line ->> 'vehicle_id', '')::uuid;

    v_ca := null;
    if v_unit.phan_ca then
      v_ca := nullif(btrim(coalesce(v_line ->> 'ca_phan_cong', '')), '');
      if v_ca is not null and not (v_ca = any(v_ca_valid)) then raise exception 'Ca của % không hợp lệ (%).', v_staff.ten, v_ca; end if;
    end if;

    v_owner := coalesce(v_old.lap_boi, v_uid);
    v_gui := v_old.gui_luc;
    v_gui_boi := v_old.gui_boi;
    v_chot := coalesce(v_old.chot_ca, false);
    if v_is_to then
      if v_old.id is not null and not public.attendance_line_editable(
           v_old.lap_boi, v_old.gui_luc, v_old.chot_ca, v_old.ca_phan_cong, v_uid, v_my_cas, v_is_admin, v_sec.trang_thai, v_unit.phan_ca) then
        continue;
      end if;
      if v_unit.phan_ca and v_ca is not null and v_ca <> 'HANH_CHINH' and not v_create_all
         and (v_old.id is null or coalesce(v_old.ca_phan_cong, '') <> v_ca) and not (v_ca = any(v_my_cas)) then
        raise exception 'Bạn chỉ phân công được cho ca mình (%) — chọn đúng ca cho %.', array_to_string(v_my_cas, ', '), v_staff.ten;
      end if;
    end if;

    if (v_staff.ngay_vao_lam is not null and v_sec.ngay < v_staff.ngay_vao_lam)
       or (v_staff.ngay_nghi_viec is not null and v_sec.ngay > v_staff.ngay_nghi_viec) then
      raise exception '% không làm việc ngày % (ngoài khoảng ngày vào làm – nghỉ việc).', v_staff.ten, to_char(v_sec.ngay, 'DD/MM/YYYY');
    end if;

    v_bd := null; v_kt := null;
    -- 2026-12-12: việc GIỜ CỐ ĐỊNH (vd "Bảo dưỡng máy móc định kỳ" 07:30–17:00) ở tổ phân ca ⇒ dòng ca 'HANH_CHINH' riêng,
    -- giờ làm lấy theo việc. Cùng người vẫn được giao thêm Ca A/B/C (chỉ chặn trùng HANH_CHINH và Cả ngày — xem dưới).
    if v_unit.phan_ca and cardinality(v_jobs) > 0 then
      select count(*) filter (where j.gio_co_dinh_bd is not null and j.gio_co_dinh_kt is not null), count(*),
             min(j.gio_co_dinh_bd), max(j.gio_co_dinh_kt)
        into v_fixed_n, v_jobs_n, v_fixed_bd, v_fixed_kt
        from public.attendance_job_types j where j.id = any(v_jobs);
      if v_fixed_n > 0 and (v_ca is distinct from 'HANH_CHINH' or v_fixed_n < v_jobs_n) then
        raise exception 'Việc giờ cố định của % phải là phân công "Hành chính" riêng (không chung với việc theo ca).', v_staff.ten;
      end if;
      if v_ca = 'HANH_CHINH' and v_fixed_n = 0 then
        raise exception 'Phân công "Hành chính" của % chỉ nhận việc có giờ cố định.', v_staff.ten;
      end if;
      if v_ca = 'HANH_CHINH' then v_bd := v_fixed_bd; v_kt := v_fixed_kt; end if;
    end if;
    if v_bd is null and v_khung_mode is not null and cardinality(v_jobs) > 0 then
      v_bd := nullif(btrim(coalesce(v_line ->> 'gio_bd', '')), '');
      v_kt := nullif(btrim(coalesce(v_line ->> 'gio_kt', '')), '');
      if (v_bd is not null and v_bd !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
         or (v_kt is not null and v_kt !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') then
        raise exception 'Giờ làm của % phải dạng HH:MM.', v_staff.ten;
      end if;
    end if;

    v_diem := coalesce(nullif(v_line ->> 'diem_danh', ''), 'co');
    if v_diem not in ('co', 'vang') then raise exception 'Điểm danh không hợp lệ (%).', v_staff.ten; end if;
    v_thay_id := null; v_thay_ten := null; v_vang := null; v_ly_do_id := null; v_ly_do := null; v_xep := null;
    if v_diem = 'co' then
      v_xep := coalesce(nullif(v_line ->> 'xep_loai', ''), 'A');
      if v_xep not in ('A', 'B') then raise exception 'Xếp loại chỉ A hoặc B (%).', v_staff.ten; end if;
    else
      v_vang := nullif(v_line ->> 'vang_loai', '');
      if v_vang is not null and v_vang not in ('co_phep', 'khong_phep') then raise exception 'Loại vắng không hợp lệ (%).', v_staff.ten; end if;
      v_thay_id := nullif(v_line ->> 'thay_the_staff_id', '')::uuid;
      v_thay_ten := nullif(btrim(coalesce(v_line ->> 'thay_the_ten', '')), '');
      if v_thay_id is not null then
        v_thay_ten := null;
        if v_thay_id = v_staff_id then raise exception '% không thể tự thay cho chính mình.', v_staff.ten; end if;
        if not exists (select 1 from public.maintenance_staff ms where ms.id = v_thay_id and ms.factory_id = v_sec.factory_id) then
          raise exception 'Người thay của % không thuộc nhà máy.', v_staff.ten;
        end if;
      end if;
      if v_vang = 'khong_phep' then
        v_ly_do_id := nullif(v_line ->> 'ly_do_id', '')::uuid;
        v_ly_do := nullif(btrim(coalesce(v_line ->> 'ly_do', '')), '');
        if v_ly_do_id is not null then
          select r.ten into v_ly_do from public.attendance_absence_reasons r where r.id = v_ly_do_id and r.factory_id = v_sec.factory_id;
        end if;
        if v_ly_do is null then raise exception '% vắng không phép — bắt buộc chọn lý do.', v_staff.ten; end if;
      end if;
    end if;

    if v_old.id is not null and v_gui is not null and (
         v_old.staff_id <> v_staff_id
         or coalesce(v_old.ca_phan_cong, '') <> coalesce(v_ca, '')
         or coalesce(v_old.vehicle_id::text, '') <> coalesce(v_vehicle::text, '')
         or not (v_old.cong_viec_ids @> v_jobs and v_jobs @> v_old.cong_viec_ids)
         or coalesce(v_old.xep_loai, '') <> coalesce(v_xep, '')
         or v_old.diem_danh <> v_diem
         or coalesce(v_old.vang_loai, '') <> coalesce(v_vang, '')
         or coalesce(v_old.ly_do, '') <> coalesce(v_ly_do, '')
         or coalesce(v_old.thay_the_staff_id::text, '') <> coalesce(v_thay_id::text, '')
         or coalesce(v_old.thay_the_ten, '') <> coalesce(v_thay_ten, '')
         or coalesce(v_old.gio_bd, '') <> coalesce(v_bd, '')
         or coalesce(v_old.gio_kt, '') <> coalesce(v_kt, '')) then
      v_gui := null; v_gui_boi := null; v_chot := false;
    end if;

    v_giao := null;
    if cardinality(v_jobs) > 0 then
      v_giao := coalesce((v_old_by_id ->> v_line_id::text)::timestamptz, now());
    end if;

    insert into public.attendance_sheet_lines (id, section_id, sheet_id, factory_id, stt, staff_id, cong_viec_id, cong_viec_ids,
      vehicle_id, xep_loai, diem_danh, vang_loai, ly_do_id, ly_do, thay_the_staff_id, thay_the_ten, ghi_chu, la_them_ngoai,
      giao_luc, gio_bd, gio_kt, ca_phan_cong, gui_luc, lap_boi, gui_boi, chot_ca)
    values (
      v_line_id, p_section_id, v_sec.sheet_id, v_sec.factory_id,
      coalesce((v_line ->> 'stt')::int, v_count + 1), v_staff_id, v_jobs[1], v_jobs,
      v_vehicle, v_xep, v_diem, v_vang, v_ly_do_id, v_ly_do, v_thay_id, v_thay_ten,
      nullif(btrim(coalesce(v_line ->> 'ghi_chu', '')), ''),
      coalesce((v_line ->> 'la_them_ngoai')::boolean, false),
      v_giao, v_bd, v_kt, v_ca, v_gui, v_owner, v_gui_boi, v_chot);
    v_incoming_ids := v_incoming_ids || v_line_id;
    v_count := v_count + 1;
  end loop;

  if v_is_to then
    insert into public.attendance_sheet_lines
    select o.* from _att_old_lines o
    where not exists (select 1 from public.attendance_sheet_lines n where n.id = o.id)
      and not public.attendance_line_editable(o.lap_boi, o.gui_luc, o.chot_ca, o.ca_phan_cong, v_uid, v_my_cas, v_is_admin, v_sec.trang_thai, v_unit.phan_ca);
  end if;

  select string_agg(distinct ms.ten, ', ') into v_dup
    from (
      select l.staff_id from public.attendance_sheet_lines l
      where l.section_id = p_section_id
      group by l.staff_id,
        case when not v_is_to then '' when v_unit.phan_ca then coalesce(l.ca_phan_cong, '') else coalesce(l.lap_boi::text, '') end
      having count(*) > 1
    ) d join public.maintenance_staff ms on ms.id = d.staff_id;
  if v_dup is not null then
    raise exception '% có 2 phân công trùng (%).', v_dup,
      case when not v_is_to then 'cùng phiếu' when v_unit.phan_ca then 'cùng ca' else 'cùng người giao' end;
  end if;

  if v_unit.phan_ca then
    select string_agg(distinct ms.ten, ', ') into v_dup
      from public.attendance_sheet_lines a join public.maintenance_staff ms on ms.id = a.staff_id
      where a.section_id = p_section_id and a.ca_phan_cong = 'CA_NGAY'
        and exists (select 1 from public.attendance_sheet_lines b where b.section_id = p_section_id
                      and b.staff_id = a.staff_id and coalesce(b.ca_phan_cong, '') <> 'CA_NGAY');
    if v_dup is not null then raise exception '% đã làm cả ngày — không phân thêm ca khác.', v_dup; end if;
  end if;

  -- Lần lưu ĐẦU TIÊN có dòng (từ 0 → ≥1 dòng) ⇒ cập nhật người thực chấm & giờ bắt đầu thật.
  if not v_had_lines and exists (select 1 from public.attendance_sheet_lines l where l.section_id = p_section_id) then
    update public.attendance_sheet_sections
      set truc_ca_user_id = v_uid,
          truc_ca_staff_id = (select ms.id from public.maintenance_staff ms where ms.profile_id = v_uid and ms.factory_id = v_sec.factory_id limit 1),
          bat_dau_luc = now()
      where id = p_section_id;
  end if;

  -- Phiếu tổ đang "Đã gửi" mà có dòng chưa gửi ⇒ về "Đang lập" + xoá gui_luc cũ (tránh hiện giờ gửi giả).
  if v_is_to and v_sec.trang_thai = 'da_gui' and exists (
       select 1 from public.attendance_sheet_lines l where l.section_id = p_section_id and l.gui_luc is null
         and (l.diem_danh = 'vang' or coalesce(array_length(l.cong_viec_ids, 1), 0) > 0)) then
    update public.attendance_sheet_sections
      set trang_thai = 'dang_lam', gui_luc = null, gui_boi = null
      where id = p_section_id;
    perform public.attendance_recompute_sheet(v_sec.sheet_id);
  end if;
  return v_count;
end $$;

revoke all on function public.attendance_save_section(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.attendance_save_section(uuid, jsonb, jsonb) to authenticated;
