-- C6 Chốt công tháng (2026-11-28). Chạy SAU 20261225, TRƯỚC deploy.
-- Người dùng chốt: khoá CẢ NHÀ MÁY 1 lần / tháng; quyền mới attendance.close_month để chốt; MỞ LẠI chỉ admin + lý do + nhật ký.
-- Tháng đã chốt:
--   * attendance_records: mọi INSERT / UPDATE / DELETE bị chặn (chấm tay, xoá chấm, duyệt phiếu ca, xoá / bỏ phiếu ca…);
--     riêng đồng bộ có mặt tự động (cờ attendance.lock_silent) bỏ qua lặng.
--   * attendance_daily_sheets (tạo / xoá), attendance_sheet_sections, attendance_sheet_lines: chặn mọi ghi ⇒ không mở / lưu /
--     gửi / duyệt / trả về / mở lại / thu hồi / bỏ phiếu ca vào tháng đã chốt.
-- Mọi CREATE OR REPLACE attendance_sync_auto_internal về sau chép từ file này.

-- ══════════════ 1. Bảng trạng thái chốt + nhật ký ══════════════
create table if not exists public.attendance_month_closes (
  id          uuid primary key default gen_random_uuid(),
  factory_id  uuid not null references public.factories(id) on delete cascade,
  nam         integer not null check (nam between 2000 and 2100),
  thang       integer not null check (thang between 1 and 12),
  trang_thai  text not null default 'da_chot' check (trang_thai in ('da_chot', 'da_mo')),
  chot_boi    uuid references auth.users(id),
  chot_luc    timestamptz not null default now(),
  mo_boi      uuid references auth.users(id),
  mo_luc      timestamptz,
  ly_do_mo    text,
  tong_hop    jsonb not null default '{}'::jsonb
);
create unique index if not exists uniq_attendance_month_closes_active
  on public.attendance_month_closes (factory_id, nam, thang) where trang_thai = 'da_chot';
create index if not exists idx_attendance_month_closes_month on public.attendance_month_closes (factory_id, nam, thang);

create table if not exists public.attendance_month_close_logs (
  id               uuid primary key default gen_random_uuid(),
  factory_id       uuid not null references public.factories(id) on delete cascade,
  nam              integer not null,
  thang            integer not null,
  hanh_dong        text not null check (hanh_dong in ('chot', 'mo_lai')),
  ly_do            text,
  tong_hop         jsonb,
  nguoi_thuc_hien  uuid references auth.users(id),
  created_at       timestamptz not null default now()
);
create index if not exists idx_attendance_month_close_logs_month on public.attendance_month_close_logs (factory_id, nam, thang);

create or replace function public.attendance_month_close_logs_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'Nhật ký chốt công không được sửa / xoá.';
end $$;
drop trigger if exists trg_attendance_month_close_logs_immutable on public.attendance_month_close_logs;
create trigger trg_attendance_month_close_logs_immutable
  before update or delete on public.attendance_month_close_logs
  for each row execute function public.attendance_month_close_logs_immutable();

alter table public.attendance_month_closes enable row level security;
alter table public.attendance_month_close_logs enable row level security;
drop policy if exists "attendance_month_closes_select" on public.attendance_month_closes;
create policy "attendance_month_closes_select" on public.attendance_month_closes
  for select using (
    factory_id = public.current_profile_factory_id()
    and (public.current_profile_is_admin()
         or public.current_profile_has_permission('attendance.view')
         or public.current_profile_has_permission('attendance.shift_check'))
  );
drop policy if exists "attendance_month_close_logs_select" on public.attendance_month_close_logs;
create policy "attendance_month_close_logs_select" on public.attendance_month_close_logs
  for select using (
    factory_id = public.current_profile_factory_id()
    and (public.current_profile_is_admin()
         or public.current_profile_has_permission('attendance.approve')
         or public.current_profile_has_permission('attendance.mark_all')
         or public.current_profile_has_permission('attendance.close_month'))
  );

-- ══════════════ 2. Quyền ══════════════
insert into public.permissions (code, module_name, action_name) values
  ('attendance.close_month', 'attendance', 'close_month')
on conflict (code) do nothing;
insert into public.role_permissions (role, permission_code) values ('admin', 'attendance.close_month')
on conflict do nothing;

-- Người chốt công phải XEM được ngày công toàn nhà máy (bảng công, Excel). Chép từ 20261202, thêm close_month.
create or replace function public.attendance_can_view_all()
returns boolean language sql stable security definer set search_path = public as $$
  select public.current_profile_is_admin()
      or public.current_profile_has_permission('attendance.mark_all')
      or public.current_profile_has_permission('attendance.approve')
      or public.current_profile_has_permission('attendance.close_month');
$$;

-- ══════════════ 3. Hàm kiểm + trigger khoá ══════════════
create or replace function public.attendance_month_locked(p_factory_id uuid, p_ngay date)
returns boolean
language sql stable security definer set search_path = public as $$
  select p_ngay is not null and exists (
    select 1 from public.attendance_month_closes c
     where c.factory_id = p_factory_id
       and c.nam = extract(year from p_ngay)::int
       and c.thang = extract(month from p_ngay)::int
       and c.trang_thai = 'da_chot'
  );
$$;
grant execute on function public.attendance_month_locked(uuid, date) to authenticated, service_role;

create or replace function public.attendance_month_lock_message(p_ngay date)
returns text language sql immutable as $$
  select 'ATT_MONTH_LOCKED: Tháng ' || to_char(p_ngay, 'MM/YYYY')
         || ' đã chốt công — không sửa được ngày công / phiếu điểm danh. Nhờ admin mở lại bảng công tháng.';
$$;

-- 3a. attendance_records
create or replace function public.attendance_records_month_lock()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_hit date;
begin
  if tg_op in ('UPDATE', 'DELETE') and public.attendance_month_locked(old.factory_id, old.ngay) then v_hit := old.ngay; end if;
  if v_hit is null and tg_op in ('INSERT', 'UPDATE') and public.attendance_month_locked(new.factory_id, new.ngay) then
    v_hit := new.ngay;
  end if;
  if v_hit is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if coalesce(current_setting('attendance.lock_silent', true), '') = '1' then
    return null;  -- đồng bộ tự động: bỏ qua lặng dòng này
  end if;
  raise exception '%', public.attendance_month_lock_message(v_hit) using errcode = 'P0001';
end $$;
drop trigger if exists trg_attendance_records_month_lock on public.attendance_records;
create trigger trg_attendance_records_month_lock
  before insert or update or delete on public.attendance_records
  for each row execute function public.attendance_records_month_lock();

-- 3b. attendance_daily_sheets (tạo / xoá phiếu ngày). UPDATE do attendance_recompute_sheet suy trạng thái ⇒ để yên.
create or replace function public.attendance_daily_sheets_month_lock()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_row public.attendance_daily_sheets := case when tg_op = 'DELETE' then old else new end;
begin
  if public.attendance_month_locked(v_row.factory_id, v_row.ngay) then
    raise exception '%', public.attendance_month_lock_message(v_row.ngay) using errcode = 'P0001';
  end if;
  return v_row;
end $$;
drop trigger if exists trg_attendance_daily_sheets_month_lock on public.attendance_daily_sheets;
create trigger trg_attendance_daily_sheets_month_lock
  before insert or delete on public.attendance_daily_sheets
  for each row execute function public.attendance_daily_sheets_month_lock();

-- 3c. attendance_sheet_sections (mở / lưu / gửi / duyệt / trả về / mở lại / thu hồi / bỏ phiếu ca)
create or replace function public.attendance_sheet_sections_month_lock()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_sheet uuid := case when tg_op = 'DELETE' then old.sheet_id else new.sheet_id end;
  v_ngay date;
  v_factory uuid;
begin
  select s.ngay, s.factory_id into v_ngay, v_factory from public.attendance_daily_sheets s where s.id = v_sheet;
  if v_ngay is not null and public.attendance_month_locked(v_factory, v_ngay) then
    raise exception '%', public.attendance_month_lock_message(v_ngay) using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists trg_attendance_sheet_sections_month_lock on public.attendance_sheet_sections;
create trigger trg_attendance_sheet_sections_month_lock
  before insert or update or delete on public.attendance_sheet_sections
  for each row execute function public.attendance_sheet_sections_month_lock();

-- 3d. attendance_sheet_lines
create or replace function public.attendance_sheet_lines_month_lock()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_sheet uuid := case when tg_op = 'DELETE' then old.sheet_id else new.sheet_id end;
  v_ngay date;
  v_factory uuid;
begin
  select s.ngay, s.factory_id into v_ngay, v_factory from public.attendance_daily_sheets s where s.id = v_sheet;
  if v_ngay is not null and public.attendance_month_locked(v_factory, v_ngay) then
    raise exception '%', public.attendance_month_lock_message(v_ngay) using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists trg_attendance_sheet_lines_month_lock on public.attendance_sheet_lines;
create trigger trg_attendance_sheet_lines_month_lock
  before insert or update or delete on public.attendance_sheet_lines
  for each row execute function public.attendance_sheet_lines_month_lock();

-- ══════════════ 4. Đồng bộ có mặt tự động bỏ qua tháng đã chốt (thân chép từ 20261216) ══════════════
create or replace function public.attendance_sync_auto_internal(p_factory_id uuid, p_from date, p_to date)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  v_to date := least(p_to, v_today);
  v_them integer := 0;
  v_cap_nhat integer := 0;
  v_xoa integer := 0;
begin
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Khoảng ngày không hợp lệ.'; end if;
  if p_to - p_from > 62 then raise exception 'Đồng bộ tối đa 62 ngày mỗi lần.'; end if;
  if p_from > v_to then return jsonb_build_object('them', 0, 'cap_nhat', 0, 'xoa', 0); end if;

  -- C6: trigger khoá tháng bỏ qua lặng thay vì báo lỗi (lưới an toàn — các câu dưới đã lọc ngày đã chốt).
  perform set_config('attendance.lock_silent', '1', true);

  -- Chống 2 người mở lịch cùng lúc đồng bộ chồng nhau.
  perform pg_advisory_xact_lock(hashtext('attendance_sync_auto:' || p_factory_id::text));

  create temp table if not exists _att_auto (
    staff_id uuid, ngay date, nguon text, hoat_dong jsonb
  ) on commit drop;
  truncate _att_auto;

  insert into _att_auto (staff_id, ngay, nguon, hoat_dong)
  select ms.id, a.ngay,
         case when bool_or(a.nguon = 'cham_diem_d') then 'cham_diem_d' else 'auto_app' end,
         jsonb_agg(jsonb_build_object('nguon', a.nguon, 'luc', a.luc) order by a.luc, a.nguon)
    from public.attendance_collect_activity(p_factory_id, p_from, v_to) a
    join public.maintenance_staff ms
      on ms.profile_id = a.profile_id and ms.factory_id = p_factory_id
   where coalesce(ms.loai_nhan_su, 'nhan_vien') = 'nhan_vien'
     and (ms.ngay_vao_lam is null or a.ngay >= ms.ngay_vao_lam)
     and (ms.ngay_nghi_viec is null or a.ngay <= ms.ngay_nghi_viec)
     and not public.attendance_month_locked(p_factory_id, a.ngay)
   group by ms.id, a.ngay;

  -- (a) Dòng tự động mất hết nguồn ⇒ xoá.
  with d as (
    delete from public.attendance_records r
     where r.factory_id = p_factory_id and r.ngay between p_from and v_to
       and r.nguon in ('auto_app', 'cham_diem_d')
       and not public.attendance_month_locked(p_factory_id, r.ngay)
       and not exists (select 1 from _att_auto t where t.staff_id = r.staff_id and t.ngay = r.ngay)
    returning 1
  ) select count(*) into v_xoa from d;

  -- (b) Dòng nguồn cao (truc_ca / bo_sung_tay) không còn thao tác ⇒ làm rỗng hoat_dong.
  update public.attendance_records r set hoat_dong = '[]'::jsonb
   where r.factory_id = p_factory_id and r.ngay between p_from and v_to
     and r.nguon not in ('auto_app', 'cham_diem_d')
     and r.hoat_dong <> '[]'::jsonb
     and not public.attendance_month_locked(p_factory_id, r.ngay)
     and not exists (select 1 from _att_auto t where t.staff_id = r.staff_id and t.ngay = r.ngay);

  -- (c) Dòng đã có ⇒ cập nhật hoat_dong; dòng tự động thì cập nhật cả nguồn (D ưu tiên hơn app).
  with u as (
    update public.attendance_records r
       set hoat_dong = t.hoat_dong,
           nguon = case when r.nguon in ('auto_app', 'cham_diem_d') then t.nguon else r.nguon end
      from _att_auto t
     where r.factory_id = p_factory_id and r.staff_id = t.staff_id and r.ngay = t.ngay
       and (r.hoat_dong is distinct from t.hoat_dong
            or (r.nguon in ('auto_app', 'cham_diem_d') and r.nguon <> t.nguon))
    returning 1
  ) select count(*) into v_cap_nhat from u;

  -- (d) Chưa có dòng ⇒ Có mặt, không xếp loại.
  with i as (
    insert into public.attendance_records (factory_id, staff_id, ngay, trang_thai, nguon, xep_loai, ly_do, hoat_dong, updated_by)
    select p_factory_id, t.staff_id, t.ngay, 'co_mat', t.nguon, null, null, t.hoat_dong, null
      from _att_auto t
     where not exists (select 1 from public.attendance_records r
                        where r.factory_id = p_factory_id and r.staff_id = t.staff_id and r.ngay = t.ngay)
    on conflict (factory_id, staff_id, ngay) do nothing
    returning 1
  ) select count(*) into v_them from i;

  perform set_config('attendance.lock_silent', '0', true);
  return jsonb_build_object('them', v_them, 'cap_nhat', v_cap_nhat, 'xoa', v_xoa);
end $$;

revoke all on function public.attendance_sync_auto_internal(uuid, date, date) from public, anon, authenticated;
grant execute on function public.attendance_sync_auto_internal(uuid, date, date) to service_role;

-- ══════════════ 5. RPC chốt / mở lại ══════════════
create or replace function public.attendance_month_close(p_factory_id uuid, p_nam integer, p_thang integer)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_start date;
  v_end date;
  v_today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  v_pending text;
  v_tong jsonb;
begin
  if v_uid is null then raise exception 'Chưa đăng nhập.'; end if;
  if p_factory_id is distinct from public.current_profile_factory_id() then raise exception 'Sai nhà máy.'; end if;
  if not (public.current_profile_is_admin() or public.current_profile_has_permission('attendance.close_month')) then
    raise exception 'Không có quyền chốt công tháng.';
  end if;
  if p_nam is null or p_thang is null or p_thang not between 1 and 12 or p_nam not between 2000 and 2100 then
    raise exception 'Tháng không hợp lệ.';
  end if;
  v_start := make_date(p_nam, p_thang, 1);
  v_end := (v_start + interval '1 month' - interval '1 day')::date;
  if v_end >= v_today then raise exception 'Tháng %/% chưa kết thúc — chỉ chốt được sau ngày cuối tháng.', lpad(p_thang::text, 2, '0'), p_nam; end if;

  perform pg_advisory_xact_lock(hashtext('attendance_month_close:' || p_factory_id::text || ':' || p_nam || ':' || p_thang));

  if exists (select 1 from public.attendance_month_closes c
              where c.factory_id = p_factory_id and c.nam = p_nam and c.thang = p_thang and c.trang_thai = 'da_chot') then
    raise exception 'Tháng %/% đã chốt công.', lpad(p_thang::text, 2, '0'), p_nam;
  end if;

  -- Phiếu ca có người mà chưa duyệt ⇒ chặn (duyệt sau khi chốt sẽ bị khoá).
  select string_agg(distinct d.ma_phieu, ', ' order by d.ma_phieu) into v_pending
    from public.attendance_sheet_sections sec
    join public.attendance_daily_sheets d on d.id = sec.sheet_id
   where d.factory_id = p_factory_id and d.ngay between v_start and v_end
     and sec.trang_thai <> 'da_duyet'
     and exists (select 1 from public.attendance_sheet_lines l where l.section_id = sec.id);
  if v_pending is not null then
    raise exception 'Còn phiếu điểm danh chưa duyệt: % — duyệt (hoặc bỏ phiếu ca) trước khi chốt công.', v_pending;
  end if;

  -- Đồng bộ có mặt tự động + xét lại sổ phép trước khi khoá.
  perform public.attendance_sync_auto_internal(p_factory_id, v_start, v_end);
  perform public.attendance_leave_recompute_internal(p_factory_id, p_nam, null, v_uid);

  select jsonb_build_object(
           'so_nguoi', count(distinct r.staff_id),
           'co_mat', count(*) filter (where r.trang_thai = 'co_mat'),
           'xep_b', count(*) filter (where r.trang_thai = 'co_mat' and r.xep_loai = 'B'),
           'nghi_tua', count(*) filter (where r.trang_thai = 'nghi_tua'),
           'nghi_co_phep', count(*) filter (where r.trang_thai = 'nghi_co_phep'),
           'phep_thuong', count(*) filter (where r.trang_thai = 'nghi_co_phep' and r.dung_phep_thuong),
           'nghi_khong_phep', count(*) filter (where r.trang_thai = 'nghi_khong_phep'))
    into v_tong
    from public.attendance_records r
   where r.factory_id = p_factory_id and r.ngay between v_start and v_end;

  insert into public.attendance_month_closes (factory_id, nam, thang, trang_thai, chot_boi, tong_hop)
  values (p_factory_id, p_nam, p_thang, 'da_chot', v_uid, coalesce(v_tong, '{}'::jsonb));
  insert into public.attendance_month_close_logs (factory_id, nam, thang, hanh_dong, tong_hop, nguoi_thuc_hien)
  values (p_factory_id, p_nam, p_thang, 'chot', v_tong, v_uid);

  return coalesce(v_tong, '{}'::jsonb);
end $$;
revoke all on function public.attendance_month_close(uuid, integer, integer) from public, anon;
grant execute on function public.attendance_month_close(uuid, integer, integer) to authenticated, service_role;

create or replace function public.attendance_month_reopen(p_factory_id uuid, p_nam integer, p_thang integer, p_ly_do text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_ly_do text := nullif(btrim(coalesce(p_ly_do, '')), '');
  v_id uuid;
begin
  if v_uid is null then raise exception 'Chưa đăng nhập.'; end if;
  if p_factory_id is distinct from public.current_profile_factory_id() then raise exception 'Sai nhà máy.'; end if;
  if not public.current_profile_is_admin() then raise exception 'Chỉ quản trị viên được mở lại bảng công đã chốt.'; end if;
  if v_ly_do is null then raise exception 'Mở lại bảng công phải nhập lý do.'; end if;

  select c.id into v_id from public.attendance_month_closes c
   where c.factory_id = p_factory_id and c.nam = p_nam and c.thang = p_thang and c.trang_thai = 'da_chot'
   for update;
  if v_id is null then raise exception 'Tháng này chưa chốt công.'; end if;

  update public.attendance_month_closes
     set trang_thai = 'da_mo', mo_boi = v_uid, mo_luc = now(), ly_do_mo = v_ly_do
   where id = v_id;
  insert into public.attendance_month_close_logs (factory_id, nam, thang, hanh_dong, ly_do, nguoi_thuc_hien)
  values (p_factory_id, p_nam, p_thang, 'mo_lai', v_ly_do, v_uid);
end $$;
revoke all on function public.attendance_month_reopen(uuid, integer, integer, text) from public, anon;
grant execute on function public.attendance_month_reopen(uuid, integer, integer, text) to authenticated, service_role;
