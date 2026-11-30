-- GĐ8b sửa lỗi (2026-11-30) — "Duyệt sản lượng ngày" báo `column e.ma_dx does not exist`.
-- ma_dx KHÔNG phải cột của dispatch_entries (chỉ tính ở màn Điều xe: DX-ddmmyy/<thứ tự theo created_at trong ngày>).
-- CHẠY TAY SAU 20261231. Chỉ thay output_approve_day. Mọi CREATE OR REPLACE output_approve_day về sau chép từ file này.

create or replace function public.output_approve_day(p_ngay date)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_fid uuid := public.current_profile_factory_id();
  v_admin boolean := public.current_profile_is_admin();
  v_pending text;
  v_name text;
begin
  if v_uid is null or v_fid is null then raise exception 'Chưa đăng nhập.'; end if;
  if p_ngay is null then raise exception 'Thiếu ngày.'; end if;
  if not (v_admin or public.current_profile_has_permission('output.phe_duyet')) then
    raise exception 'Bạn không có quyền duyệt sản lượng.';
  end if;
  perform pg_advisory_xact_lock(hashtext('output_day:' || v_fid::text || ':' || p_ngay::text));
  if public.output_day_locked(v_fid, p_ngay) then raise exception 'Sản lượng ngày này đã được duyệt.'; end if;
  if not exists (select 1 from public.production_records where factory_id = v_fid and ngay = p_ngay) then
    raise exception 'Ngày % chưa có bản ghi sản lượng.', to_char(p_ngay, 'DD/MM/YYYY');
  end if;
  if not v_admin and exists (
    select 1 from public.production_records where factory_id = v_fid and ngay = p_ngay and created_by = v_uid
  ) then
    raise exception 'Không tự duyệt ngày sản lượng có bản ghi do chính mình nhập.';
  end if;
  -- ma_dx KHÔNG phải cột DB (chỉ tính ở màn Điều xe: DX-ddmmyy/<thứ tự theo created_at trong ngày>) ⇒ tính lại y hệt.
  with d as (
    select coalesce(e.trang_thai_duyet, 'nhap') as st,
           row_number() over (order by e.created_at nulls first, e.id) as seq
    from public.dispatch_entries e
    where e.factory_id = v_fid and public.dispatch_entry_iso_date(e.ngay) = p_ngay
  )
  select string_agg('DX-' || to_char(p_ngay, 'DDMMYY') || '/' || d.seq, ', ' order by d.seq) into v_pending
  from d where d.st <> 'da_duyet';
  if v_pending is not null then
    raise exception 'Còn phiếu điều xe ngày % chưa duyệt: %', to_char(p_ngay, 'DD/MM/YYYY'), v_pending;
  end if;
  select coalesce(nullif(trim(full_name), ''), username) into v_name from public.profiles where id = v_uid;
  insert into public.output_day_approvals (factory_id, ngay, nguoi_duyet_id, nguoi_duyet_ten)
    values (v_fid, p_ngay, v_uid, coalesce(v_name, 'Người duyệt'));
  insert into public.output_day_approval_logs (factory_id, ngay, hanh_dong, nguoi_thuc_hien)
    values (v_fid, p_ngay, 'duyet', v_uid);
  insert into public.notifications (factory_id, user_id, type, doc_type, title, body, link)
  select distinct v_fid, r.created_by, 'san_luong_da_duyet', 'output_day',
         'Sản lượng ngày đã được duyệt', 'Sản lượng ngày ' || to_char(p_ngay, 'DD/MM/YYYY') || ' đã khoá.',
         '/dashboard/output/day/' || p_ngay::text
  from public.production_records r
  where r.factory_id = v_fid and r.ngay = p_ngay and r.created_by is not null and r.created_by <> v_uid;
  return 'da_duyet';
end $$;

revoke all on function public.output_approve_day(date) from public, anon;
grant execute on function public.output_approve_day(date) to authenticated;
