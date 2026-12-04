-- Chấm công — Sửa bug test thật trên main (2026-12-03). CHẠY TAY TRƯỚC deploy (sau 20261235). Idempotent.
--   1. Tổ vệ sinh-tạp vụ: khung_mac_dinh = 'hanh_chinh' (mặc định 07:30 – 17:00, sửa được trên từng người).
--   2. attendance_open_section (chép 20261222): section đang 'dang_lam' mà 0 dòng (người trước chỉ bấm mở xem)
--      ⇒ chuyển truc_ca_user_id / truc_ca_staff_id / bat_dau_luc cho người mở sau — tránh Admin/người khác lướt qua
--      khoá luôn phiếu Ca hoặc đứng tên Trực ca sai.
--   3. attendance_save_section (chép 20261223): lần lưu ĐẦU TIÊN có dòng (0 → ≥1 dòng) ⇒ cập nhật truc_ca_* theo đúng
--      người thực chấm; khi phiếu Tổ lùi từ 'da_gui' về 'dang_lam' ⇒ xoá gui_luc / gui_boi cũ.
--   4. attendance_submit_section (chép 20261229): nhánh gửi một phần (v_left > 0) xoá gui_luc / gui_boi cũ; khi chốt
--      gửi mà truc_ca_user_id cũ không có dòng nào trong phiếu ⇒ cập nhật truc_ca_* theo người thực gửi.
--   5. Dọn dữ liệu lệch (vd 02/12/2026): xoá gui_luc trên section đang 'dang_lam' và sửa truc_ca_* sai do mở xem trước.
-- ⚠️ Mọi CREATE OR REPLACE attendance_open_section / attendance_save_section / attendance_submit_section về sau CHÉP TỪ FILE NÀY.

-- ── 1. Khung giờ hành chính (07:30 – 17:00) cho Tổ vệ sinh-tạp vụ ────────────
alter table public.attendance_units drop constraint if exists attendance_units_khung_mac_dinh_check;
alter table public.attendance_units add constraint attendance_units_khung_mac_dinh_check
  check (khung_mac_dinh is null or khung_mac_dinh in ('auto', '24h', 'ngay', 'hanh_chinh'));
comment on column public.attendance_units.khung_mac_dinh is
  'NULL = tổ/ca thường; auto = theo giờ điểm danh (05–17 / 17–05); 24h = 05–05; ngay = 05–17; hanh_chinh = 07:30–17:00.';

update public.attendance_units
set khung_mac_dinh = 'hanh_chinh'
where lower(ten) like '%vệ sinh%tạp vụ%'
   or lower(ten) like '%ve sinh%tap vu%'
   or upper(code) in ('VS', 'VS_TV', 'VSTV', 'TAP_VU');

-- ── 2. Mở phiếu con (chép 20261222; chuyển chủ khi phiếu đang lập còn 0 dòng) ─
create or replace function public.attendance_open_section(
  p_factory_id uuid, p_ngay date, p_day_chuyen text, p_loai text, p_ca text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  v_ca text := nullif(btrim(coalesce(p_ca, '')), '');
  v_unit record;
  v_sheet_id uuid;
  v_section_id uuid;
  v_sec_status text;
  v_sec_owner uuid;
  v_ca_truong text;
  v_staff_id uuid;
begin
  if v_uid is null then raise exception 'Chưa đăng nhập.'; end if;
  if p_factory_id is distinct from public.current_profile_factory_id() then raise exception 'Sai nhà máy.'; end if;
  if not public.attendance_can_shift() then raise exception 'Bạn không có quyền điểm danh.'; end if;
  if p_day_chuyen not in ('Mủ tạp', 'Mủ nước') then raise exception 'Dây chuyền không hợp lệ.'; end if;
  if coalesce(p_loai, 'ca_san_xuat') <> 'ca_san_xuat' then raise exception 'Phiếu con không hợp lệ.'; end if;
  select u.code, u.ten, u.loai, u.is_active, u.day_chuyen, coalesce(u.phan_ca, false) as phan_ca into v_unit
    from public.attendance_units u where u.factory_id = p_factory_id and u.code = v_ca;
  if not found or not v_unit.is_active then raise exception 'Ca/Tổ không hợp lệ hoặc đã ngừng dùng.'; end if;
  if v_unit.day_chuyen is not null and v_unit.day_chuyen <> p_day_chuyen then
    raise exception '% chỉ thuộc dây chuyền %.', v_unit.ten, v_unit.day_chuyen;
  end if;
  if p_ngay is null then raise exception 'Thiếu ngày điểm danh.'; end if;
  if v_unit.loai = 'to' then
    if p_ngay > v_today + 1 then raise exception 'Tổ chỉ phân công trước 1 ngày (tới ngày mai).'; end if;
  elsif p_ngay > v_today then
    raise exception 'Không điểm danh cho ngày chưa tới.';
  end if;
  if not public.attendance_can_edit_any_section() then
    if p_ngay < v_today - 1 then
      raise exception 'Trực ca chỉ điểm danh hôm nay hoặc hôm qua (ca đêm). Ngày cũ hơn nhờ người chấm công.';
    end if;
    if not public.attendance_assigned_to(p_factory_id, v_ca)
       and not (v_unit.phan_ca and cardinality(public.attendance_my_ca_codes(p_factory_id)) > 0) then
      raise exception 'Bạn chưa được phân công điểm danh %.', v_unit.ten;
    end if;
  end if;

  select ms.id into v_staff_id from public.maintenance_staff ms
    where ms.profile_id = v_uid and ms.factory_id = p_factory_id limit 1;

  insert into public.attendance_daily_sheets (factory_id, ngay, day_chuyen, ma_phieu, created_by)
  values (p_factory_id, p_ngay, p_day_chuyen,
          (case when p_day_chuyen = 'Mủ tạp' then 'TKSXMT' else 'TKSXMN' end) || '-' || to_char(p_ngay, 'DDMMYY'), v_uid)
  on conflict (factory_id, ngay, day_chuyen) do nothing;
  select s.id into v_sheet_id from public.attendance_daily_sheets s
    where s.factory_id = p_factory_id and s.ngay = p_ngay and s.day_chuyen = p_day_chuyen;

  select sec.id, sec.trang_thai, sec.truc_ca_user_id into v_section_id, v_sec_status, v_sec_owner
    from public.attendance_sheet_sections sec
    where sec.sheet_id = v_sheet_id and sec.loai = 'ca_san_xuat' and sec.ca = v_ca;
  if v_section_id is not null then
    -- Phiếu đang lập mà chưa có dòng nào (người trước chỉ lướt qua xem) ⇒ giao lại cho người mở hiện tại.
    if v_sec_status = 'dang_lam' and v_sec_owner is distinct from v_uid
       and not exists (select 1 from public.attendance_sheet_lines l where l.section_id = v_section_id) then
      update public.attendance_sheet_sections
        set truc_ca_user_id = v_uid, truc_ca_staff_id = v_staff_id, bat_dau_luc = now()
        where id = v_section_id;
    end if;
    return v_section_id;
  end if;

  if v_unit.loai = 'ca' then
    select n.ca_truong into v_ca_truong from public.production_shift_names n
      where n.factory_id = p_factory_id and n.ca = v_ca and n.hieu_luc_tu <= p_ngay
      order by n.hieu_luc_tu desc limit 1;
  end if;

  insert into public.attendance_sheet_sections (sheet_id, factory_id, loai, ca, ca_truong_ten, truc_ca_user_id, truc_ca_staff_id, ngoai_phan_cong)
  values (v_sheet_id, p_factory_id, 'ca_san_xuat', v_ca, v_ca_truong, v_uid, v_staff_id, false)
  on conflict do nothing
  returning id into v_section_id;
  if v_section_id is null then
    select sec.id into v_section_id from public.attendance_sheet_sections sec
      where sec.sheet_id = v_sheet_id and sec.loai = 'ca_san_xuat' and sec.ca = v_ca;
  end if;
  perform public.attendance_recompute_sheet(v_sheet_id);
  return v_section_id;
end $$;

revoke all on function public.attendance_open_section(uuid, date, text, text, text) from public, anon;
grant execute on function public.attendance_open_section(uuid, date, text, text, text) to authenticated;

-- ── 3. Lưu phiếu con (chép 20261223; đồng bộ người thực chấm + xoá gui_luc khi lùi trạng thái) ──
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
    select coalesce(array_agg(u.code), '{}') || array['CA_NGAY'] into v_ca_valid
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
      if v_unit.phan_ca and v_ca is not null and not v_create_all
         and (v_old.id is null or coalesce(v_old.ca_phan_cong, '') <> v_ca) and not (v_ca = any(v_my_cas)) then
        raise exception 'Bạn chỉ phân công được cho ca mình (%) — chọn đúng ca cho %.', array_to_string(v_my_cas, ', '), v_staff.ten;
      end if;
    end if;

    if (v_staff.ngay_vao_lam is not null and v_sec.ngay < v_staff.ngay_vao_lam)
       or (v_staff.ngay_nghi_viec is not null and v_sec.ngay > v_staff.ngay_nghi_viec) then
      raise exception '% không làm việc ngày % (ngoài khoảng ngày vào làm – nghỉ việc).', v_staff.ten, to_char(v_sec.ngay, 'DD/MM/YYYY');
    end if;

    v_bd := null; v_kt := null;
    if v_khung_mode is not null and cardinality(v_jobs) > 0 then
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

-- ── 4. Gửi phiếu con (chép 20261229; xoá gui_luc khi gửi 1 phần + đồng bộ người thực gửi) ──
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
  select u.khung_mac_dinh, coalesce(u.phan_ca, false) as phan_ca, coalesce(u.loai, 'ca') as loai into v_unit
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
  select exists (
    select 1 from public.attendance_sheet_lines l
    where l.section_id = p_section_id and l.lap_boi = v_sec.truc_ca_user_id
  ) into v_owner_has_line;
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

-- ── 5. Dọn dữ liệu lệch hiện có (an toàn, chỉ sửa phần sai do bug cũ) ────────
-- 5a. Phiếu đang 'dang_lam' nhưng vẫn còn dính gui_luc từ lần gửi trước.
update public.attendance_sheet_sections
set gui_luc = null, gui_boi = null
where trang_thai = 'dang_lam' and gui_luc is not null;

-- 5b. Phiếu mà truc_ca_user_id không hề giao dòng nào ⇒ gán lại theo người giao thực tế đầu tiên.
with real_owner as (
  select distinct on (l.section_id)
    l.section_id,
    l.lap_boi as real_uid,
    (select ms.id from public.maintenance_staff ms
      where ms.profile_id = l.lap_boi and ms.factory_id = l.factory_id limit 1) as real_staff_id
  from public.attendance_sheet_lines l
  where l.lap_boi is not null
  order by l.section_id, l.gui_luc desc nulls last, l.stt asc
)
update public.attendance_sheet_sections s
set truc_ca_user_id = ro.real_uid,
    truc_ca_staff_id = ro.real_staff_id
from real_owner ro
where s.id = ro.section_id
  and not exists (
    select 1 from public.attendance_sheet_lines l2
    where l2.section_id = s.id and l2.lap_boi = s.truc_ca_user_id
  );

-- Kiểm chứng sau khi chạy:
--   SELECT code, ten, khung_mac_dinh FROM public.attendance_units ORDER BY sort_order;
--   SELECT s.ca, s.trang_thai, s.gui_luc, ms.ten AS truc_ca
--     FROM public.attendance_sheet_sections s
--     JOIN public.attendance_daily_sheets d ON d.id = s.sheet_id
--     LEFT JOIN public.maintenance_staff ms ON ms.id = s.truc_ca_staff_id
--    WHERE d.ngay = '2026-12-02' ORDER BY s.ca;
